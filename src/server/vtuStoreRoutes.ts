import crypto from 'crypto';
import type express from 'express';
import {
  buildDefaultVtuTaxonomy,
  computeVtuDiscountPercent,
  computeVtuSalesAnalytics,
  isVtuProductVisibleToStudents,
  resolveVtuProductState,
  sanitizePublicVtuProduct,
  sanitizeVtuId,
  validateVtuProductDraft,
} from '../utils/vtuStoreUtils.ts';
import type {
  VtuBranch,
  VtuOrder,
  VtuProduct,
  VtuProductCategory,
  VtuPurchase,
  VtuScheme,
  VtuSemester,
  VtuSubject,
} from '../types.ts';

export interface VtuAuthUser {
  uid: string;
  email?: string;
  displayName?: string;
  emailVerified?: boolean;
}

export interface VtuRoutesDeps {
  loadJsonFile: <T>(filename: string, fallback: T) => T;
  saveJsonFile: (filename: string, data: any) => void;
  verifyFirebaseAuthRequest: (req: express.Request) => Promise<VtuAuthUser | null>;
  isServerAuthorizedAdminForRequest: (
    req: express.Request,
    authUser: VtuAuthUser | null
  ) => Promise<boolean>;
  paymentRateLimiter: express.RequestHandler;
  lookupRateLimiter: express.RequestHandler;
  firestoreAdapter: {
    isConfigured: () => boolean;
    getDocument: <T>(collection: string, docId: string) => Promise<T | null>;
    saveDocument: (collection: string, docId: string, data: Record<string, any>) => Promise<boolean>;
  };
}

interface VtuSecretRecord {
  productId: string;
  deliveryUrl: string;
  updatedAt: string;
}

export interface VtuPaymentHooks {
  resolveProduct: (productId: string) => Promise<VtuProduct | undefined>;
  findActivePurchase: (userId: string, productId: string) => VtuPurchase | undefined;
  createPendingOrderAndPurchase: (params: {
    authUser: VtuAuthUser;
    product: VtuProduct;
    userName: string;
    customerEmail: string;
    razorpayOrderId: string;
    purchaseId: string;
  }) => Promise<{ order: VtuOrder; purchase: VtuPurchase }>;
  findPurchase: (lookup: {
    purchaseId?: string;
    razorpayOrderId?: string;
    razorpayPaymentId?: string;
  }) => Promise<VtuPurchase | undefined>;
  finalizePaidPurchase: (params: {
    purchase: VtuPurchase;
    razorpayOrderId?: string;
    razorpayPaymentId?: string;
  }) => Promise<{ purchase: VtuPurchase; newlyFinalized: boolean }>;
  markFailedPurchase: (params: {
    purchase: VtuPurchase;
    razorpayPaymentId?: string;
    reason?: string;
  }) => Promise<VtuPurchase>;
  markRefundedPurchase: (params: {
    purchase: VtuPurchase;
    reason?: string;
  }) => Promise<VtuPurchase>;
}

const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

function getAccessTokenSecret(): string {
  // Reuse existing server secret (zero additional env vars required)
  return (
    process.env.RAZORPAY_KEY_SECRET ||
    process.env.SESSION_SECRET ||
    EPHEMERAL_FALLBACK_SECRET
  );
}

export function createVtuAccessToken(
  payload: { purchaseId: string; productId: string; userId: string },
  ttlSeconds = 900
): { token: string; expiresAt: string } {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const body = Buffer.from(
    JSON.stringify({
      purchaseId: payload.purchaseId,
      productId: payload.productId,
      userId: payload.userId,
      exp,
    })
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getAccessTokenSecret())
    .update(body)
    .digest('base64url');
  return {
    token: `${body}.${sig}`,
    expiresAt: new Date(exp * 1000).toISOString(),
  };
}

export function verifyVtuAccessToken(token: string): {
  valid: boolean;
  purchaseId?: string;
  productId?: string;
  userId?: string;
  reason?: string;
} {
  if (!token || typeof token !== 'string' || !token.includes('.')) {
    return { valid: false, reason: 'Malformed access token.' };
  }
  const [body, sig] = token.split('.');
  if (!body || !sig) {
    return { valid: false, reason: 'Incomplete access token.' };
  }
  const expectedSig = crypto
    .createHmac('sha256', getAccessTokenSecret())
    .update(body)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false, reason: 'Invalid access token signature.' };
  }
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!parsed?.exp || Math.floor(Date.now() / 1000) > Number(parsed.exp)) {
      return { valid: false, reason: 'Access link expired. Please click Download / View Material again.' };
    }
    return {
      valid: true,
      purchaseId: String(parsed.purchaseId || ''),
      productId: String(parsed.productId || ''),
      userId: String(parsed.userId || ''),
    };
  } catch {
    return { valid: false, reason: 'Invalid access token payload.' };
  }
}

function isSafeHttpUrl(raw?: string): boolean {
  if (!raw || !raw.trim()) return false;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function mapToArray<T extends { displayOrder?: number }>(m: Map<string, T>): T[] {
  return Array.from(m.values()).sort((a, b) => (a.displayOrder ?? 999) - (b.displayOrder ?? 999));
}

export function registerVtuStoreRoutes(app: express.Express, deps: VtuRoutesDeps): VtuPaymentHooks {
  const defaultTax = buildDefaultVtuTaxonomy();

  const schemesStore = new Map<string, VtuScheme>(
    Object.entries(
      deps.loadJsonFile<Record<string, VtuScheme>>(
        'vtu_schemes.json',
        Object.fromEntries(defaultTax.schemes.map((s) => [s.id, s]))
      )
    )
  );
  const branchesStore = new Map<string, VtuBranch>(
    Object.entries(
      deps.loadJsonFile<Record<string, VtuBranch>>(
        'vtu_branches.json',
        Object.fromEntries(defaultTax.branches.map((b) => [b.id, b]))
      )
    )
  );
  const semestersStore = new Map<string, VtuSemester>(
    Object.entries(
      deps.loadJsonFile<Record<string, VtuSemester>>(
        'vtu_semesters.json',
        Object.fromEntries(defaultTax.semesters.map((s) => [s.id, s]))
      )
    )
  );
  const subjectsStore = new Map<string, VtuSubject>(
    Object.entries(deps.loadJsonFile<Record<string, VtuSubject>>('vtu_subjects.json', {}))
  );
  const productsStore = new Map<string, VtuProduct>(
    Object.entries(deps.loadJsonFile<Record<string, VtuProduct>>('vtu_products.json', {}))
  );
  const productSecretsStore = new Map<string, VtuSecretRecord>(
    Object.entries(deps.loadJsonFile<Record<string, VtuSecretRecord>>('vtu_product_secrets.json', {}))
  );
  const ordersStore = new Map<string, VtuOrder>(
    Object.entries(deps.loadJsonFile<Record<string, VtuOrder>>('vtu_orders.json', {}))
  );
  const purchasesStore = new Map<string, VtuPurchase>(
    Object.entries(deps.loadJsonFile<Record<string, VtuPurchase>>('vtu_purchases.json', {}))
  );

  // Seed default taxonomy on disk once if empty
  if (schemesStore.size === 0) {
    for (const s of defaultTax.schemes) schemesStore.set(s.id, s);
    deps.saveJsonFile('vtu_schemes.json', Object.fromEntries(schemesStore));
  }
  if (branchesStore.size === 0) {
    for (const b of defaultTax.branches) branchesStore.set(b.id, b);
    deps.saveJsonFile('vtu_branches.json', Object.fromEntries(branchesStore));
  }
  if (semestersStore.size === 0) {
    for (const s of defaultTax.semesters) semestersStore.set(s.id, s);
    deps.saveJsonFile('vtu_semesters.json', Object.fromEntries(semestersStore));
  }

  const mirrorToFirestore = async (collection: string, docId: string, data: Record<string, any>) => {
    if (!deps.firestoreAdapter.isConfigured()) return;
    await deps.firestoreAdapter.saveDocument(collection, docId, data).catch(() => false);
  };

  // Helper: fetch secret deliveryUrl safely (never called for public listings)
  const getDeliveryUrlForProduct = async (productId: string): Promise<string | null> => {
    const local = productSecretsStore.get(productId);
    if (local?.deliveryUrl && isSafeHttpUrl(local.deliveryUrl)) {
      return local.deliveryUrl;
    }
    if (deps.firestoreAdapter.isConfigured()) {
      const remote = await deps.firestoreAdapter
        .getDocument<VtuSecretRecord>('vtu_product_secrets', productId)
        .catch(() => null);
      if (remote?.deliveryUrl && isSafeHttpUrl(remote.deliveryUrl)) {
        productSecretsStore.set(productId, remote);
        return remote.deliveryUrl;
      }
    }
    return null;
  };

  // Helper: strictly guarantee public product shape never leaks deliveryUrl
  const toPublicCatalog = () => ({
    schemes: mapToArray(schemesStore).filter((s) => s.isEnabled),
    branches: mapToArray(branchesStore).filter((b) => b.isEnabled),
    semesters: mapToArray(semestersStore).filter((s) => s.isEnabled),
    subjects: mapToArray(subjectsStore).filter((s) => s.isEnabled && !s.isArchived),
    products: mapToArray(productsStore)
      .filter((p) => isVtuProductVisibleToStudents(p))
      .map((p) => sanitizePublicVtuProduct(p)),
  });

  // =========================================================================
  // PUBLIC CATALOG
  // =========================================================================
  app.get('/api/vtu/catalog', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    return res.json(toPublicCatalog());
  });

  // =========================================================================
  // ADMIN CATALOG & TAXONOMY MANAGEMENT
  // =========================================================================
  const requireAdmin = async (req: express.Request, res: express.Response): Promise<VtuAuthUser | null> => {
    const authUser = await deps.verifyFirebaseAuthRequest(req);
    if (!authUser || !(await deps.isServerAuthorizedAdminForRequest(req, authUser))) {
      res.status(403).json({ error: 'Authorized administrator access required.' });
      return null;
    }
    return authUser;
  };

  app.get('/api/vtu/admin/catalog', async (req, res) => {
    if (!(await requireAdmin(req, res))) return;
    res.setHeader('Cache-Control', 'no-store');
    const adminProducts = mapToArray(productsStore).map((p) => ({
      ...p,
      deliveryUrl: productSecretsStore.get(p.id)?.deliveryUrl || '',
      hasDeliveryConfigured: Boolean(
        p.hasDeliveryConfigured || productSecretsStore.get(p.id)?.deliveryUrl
      ),
    }));
    return res.json({
      schemes: mapToArray(schemesStore),
      branches: mapToArray(branchesStore),
      semesters: mapToArray(semestersStore),
      subjects: mapToArray(subjectsStore),
      products: adminProducts,
    });
  });

  app.post('/api/vtu/admin/schemes', async (req, res) => {
    if (!(await requireAdmin(req, res))) return;
    const body = req.body || {};
    const name = String(body.name || '').trim().slice(0, 100);
    const code = String(body.code || name).trim().slice(0, 32);
    if (!name || !code) return res.status(400).json({ error: 'Scheme name and code are required.' });
    const id = sanitizeVtuId(body.id || `scheme-${code}`, 'scheme');
    const existing = schemesStore.get(id);
    const now = new Date().toISOString();
    const record: VtuScheme = {
      id,
      name,
      code,
      description: String(body.description || '').trim().slice(0, 300) || undefined,
      isEnabled: typeof body.isEnabled === 'boolean' ? body.isEnabled : existing?.isEnabled ?? true,
      displayOrder: Number.isFinite(Number(body.displayOrder))
        ? Math.max(0, Math.round(Number(body.displayOrder)))
        : existing?.displayOrder ?? schemesStore.size + 1,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };
    schemesStore.set(id, record);
    deps.saveJsonFile('vtu_schemes.json', Object.fromEntries(schemesStore));
    await mirrorToFirestore('vtu_schemes', id, record);
    return res.json({ scheme: record });
  });

  app.delete('/api/vtu/admin/schemes/:id', async (req, res) => {
    if (!(await requireAdmin(req, res))) return;
    const id = String(req.params.id || '').trim();
    const existing = schemesStore.get(id);
    if (!existing) return res.status(404).json({ error: 'Scheme not found.' });
    const updated: VtuScheme = { ...existing, isEnabled: false, updatedAt: new Date().toISOString() };
    schemesStore.set(id, updated);
    deps.saveJsonFile('vtu_schemes.json', Object.fromEntries(schemesStore));
    await mirrorToFirestore('vtu_schemes', id, updated);
    return res.json({ success: true, scheme: updated });
  });

  app.post('/api/vtu/admin/branches', async (req, res) => {
    if (!(await requireAdmin(req, res))) return;
    const body = req.body || {};
    const name = String(body.name || '').trim().slice(0, 120);
    const code = String(body.code || '').trim().toUpperCase().slice(0, 20);
    if (!name || !code) return res.status(400).json({ error: 'Branch name and code are required.' });
    const id = sanitizeVtuId(body.id || `branch-${code}`, 'branch');
    const existing = branchesStore.get(id);
    const now = new Date().toISOString();
    const record: VtuBranch = {
      id,
      name,
      code,
      description: String(body.description || '').trim().slice(0, 300) || undefined,
      isEnabled: typeof body.isEnabled === 'boolean' ? body.isEnabled : existing?.isEnabled ?? true,
      displayOrder: Number.isFinite(Number(body.displayOrder))
        ? Math.max(0, Math.round(Number(body.displayOrder)))
        : existing?.displayOrder ?? branchesStore.size + 1,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };
    branchesStore.set(id, record);
    deps.saveJsonFile('vtu_branches.json', Object.fromEntries(branchesStore));
    await mirrorToFirestore('vtu_branches', id, record);
    return res.json({ branch: record });
  });

  app.delete('/api/vtu/admin/branches/:id', async (req, res) => {
    if (!(await requireAdmin(req, res))) return;
    const id = String(req.params.id || '').trim();
    const existing = branchesStore.get(id);
    if (!existing) return res.status(404).json({ error: 'Branch not found.' });
    const updated: VtuBranch = { ...existing, isEnabled: false, updatedAt: new Date().toISOString() };
    branchesStore.set(id, updated);
    deps.saveJsonFile('vtu_branches.json', Object.fromEntries(branchesStore));
    await mirrorToFirestore('vtu_branches', id, updated);
    return res.json({ success: true, branch: updated });
  });

  app.post('/api/vtu/admin/semesters', async (req, res) => {
    if (!(await requireAdmin(req, res))) return;
    const body = req.body || {};
    const num = Number(body.number);
    if (!Number.isInteger(num) || num < 1 || num > 8) {
      return res.status(400).json({ error: 'Semester number must be an integer between 1 and 8.' });
    }
    const id = sanitizeVtuId(body.id || `sem-${num}`, 'sem');
    const existing = semestersStore.get(id);
    const parity = num % 2 === 1 ? 'odd' : 'even';
    const suffix = num === 1 ? 'st' : num === 2 ? 'nd' : num === 3 ? 'rd' : 'th';
    const now = new Date().toISOString();
    const record: VtuSemester = {
      id,
      number: num,
      label: String(body.label || `${num}${suffix} Semester (${parity === 'odd' ? 'Odd' : 'Even'})`).trim(),
      parity,
      isEnabled: typeof body.isEnabled === 'boolean' ? body.isEnabled : existing?.isEnabled ?? true,
      displayOrder: Number.isFinite(Number(body.displayOrder))
        ? Math.max(0, Math.round(Number(body.displayOrder)))
        : existing?.displayOrder ?? num,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };
    semestersStore.set(id, record);
    deps.saveJsonFile('vtu_semesters.json', Object.fromEntries(semestersStore));
    await mirrorToFirestore('vtu_semesters', id, record);
    return res.json({ semester: record });
  });

  app.post('/api/vtu/admin/subjects', async (req, res) => {
    if (!(await requireAdmin(req, res))) return;
    const body = req.body || {};
    const name = String(body.name || '').trim().slice(0, 160);
    const code = String(body.code || '').trim().toUpperCase().slice(0, 32);
    const schemeId = String(body.schemeId || '').trim();
    const branchId = String(body.branchId || '').trim();
    const semesterNumber = Number(body.semesterNumber);
    if (!name || !code || !schemeId || !branchId || !Number.isInteger(semesterNumber) || semesterNumber < 1 || semesterNumber > 8) {
      return res.status(400).json({
        error: 'Subject name, code, schemeId, branchId, and semesterNumber (1–8) are required.',
      });
    }
    const id = sanitizeVtuId(body.id || `subj-${schemeId}-${branchId}-s${semesterNumber}-${code}`, 'subj');
    const existing = subjectsStore.get(id);
    const now = new Date().toISOString();
    const parity = body.parity === 'odd' || body.parity === 'even'
      ? body.parity
      : semesterNumber % 2 === 1
      ? 'odd'
      : 'even';
    const record: VtuSubject = {
      id,
      name,
      code,
      schemeId,
      branchId,
      semesterNumber,
      parity,
      description: String(body.description || '').trim().slice(0, 400) || undefined,
      isEnabled: typeof body.isEnabled === 'boolean' ? body.isEnabled : existing?.isEnabled ?? true,
      isArchived: typeof body.isArchived === 'boolean' ? body.isArchived : existing?.isArchived ?? false,
      displayOrder: Number.isFinite(Number(body.displayOrder))
        ? Math.max(0, Math.round(Number(body.displayOrder)))
        : existing?.displayOrder ?? subjectsStore.size + 1,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };
    subjectsStore.set(id, record);
    deps.saveJsonFile('vtu_subjects.json', Object.fromEntries(subjectsStore));
    await mirrorToFirestore('vtu_subjects', id, record);
    return res.json({ subject: record });
  });

  app.delete('/api/vtu/admin/subjects/:id', async (req, res) => {
    if (!(await requireAdmin(req, res))) return;
    const id = String(req.params.id || '').trim();
    const existing = subjectsStore.get(id);
    if (!existing) return res.status(404).json({ error: 'Subject not found.' });
    const updated: VtuSubject = {
      ...existing,
      isArchived: true,
      isEnabled: false,
      updatedAt: new Date().toISOString(),
    };
    subjectsStore.set(id, updated);
    deps.saveJsonFile('vtu_subjects.json', Object.fromEntries(subjectsStore));
    await mirrorToFirestore('vtu_subjects', id, updated);
    return res.json({ success: true, subject: updated });
  });

  // =========================================================================
  // ADMIN PRODUCT MANAGEMENT (STRICT SECRET ISOLATION + MONOTONIC TIMESTAMPS)
  // =========================================================================
  app.post('/api/vtu/admin/products', async (req, res) => {
    if (!(await requireAdmin(req, res))) return;
    const body = req.body as Partial<VtuProduct>;
    const errMsg = validateVtuProductDraft(body);
    if (errMsg) return res.status(400).json({ error: errMsg });

    const id = sanitizeVtuId(body.id || `vtu-${body.subjectCode || body.category}-${body.title}`, 'vtu-prod');
    const existing = productsStore.get(id);
    const prevMs = existing ? Date.parse(existing.updatedAt || '') || 0 : 0;
    const now = new Date(Math.max(Date.now(), prevMs + 1)).toISOString();

    const scheme = schemesStore.get(String(body.schemeId));
    const branch = branchesStore.get(String(body.branchId));

    const orig = Math.round(Number(body.originalPrice) * 100) / 100;
    const sell = Math.round(Number(body.sellingPrice) * 100) / 100;

    const resolvedState = resolveVtuProductState({
      isActive: typeof body.isActive === 'boolean' ? body.isActive : existing?.isActive,
      isVisible: typeof body.isVisible === 'boolean' ? body.isVisible : existing?.isVisible,
      status: body.status || existing?.status,
      isArchived: typeof body.isArchived === 'boolean' ? body.isArchived : existing?.isArchived,
    });

    const rawDeliveryUrl = typeof body.deliveryUrl === 'string' ? body.deliveryUrl.trim() : undefined;
    let hasDeliveryConfigured = Boolean(productSecretsStore.get(id)?.deliveryUrl);
    if (rawDeliveryUrl !== undefined) {
      if (rawDeliveryUrl) {
        if (!isSafeHttpUrl(rawDeliveryUrl)) {
          return res.status(400).json({ error: 'Delivery URL must be a valid HTTP or HTTPS link.' });
        }
        const secretRec: VtuSecretRecord = { productId: id, deliveryUrl: rawDeliveryUrl, updatedAt: now };
        productSecretsStore.set(id, secretRec);
        deps.saveJsonFile('vtu_product_secrets.json', Object.fromEntries(productSecretsStore));
        await mirrorToFirestore('vtu_product_secrets', id, secretRec);
        hasDeliveryConfigured = true;
      } else {
        productSecretsStore.delete(id);
        deps.saveJsonFile('vtu_product_secrets.json', Object.fromEntries(productSecretsStore));
        hasDeliveryConfigured = false;
      }
    }

    const record: VtuProduct = {
      id,
      slug: sanitizeVtuId(body.slug || `${body.subjectCode || ''}-${body.title}`, id),
      title: String(body.title).trim().slice(0, 240),
      description: String(body.description || '').trim().slice(0, 4000),
      category: body.category as VtuProductCategory,
      productType: (body.productType || body.category) as VtuProductCategory,
      scope: body.scope === 'semester' ? 'semester' : 'subject',
      schemeId: String(body.schemeId).trim(),
      schemeCode: String(body.schemeCode || scheme?.code || body.schemeId).trim().slice(0, 32),
      branchId: String(body.branchId).trim(),
      branchCode: String(body.branchCode || branch?.code || body.branchId).trim().slice(0, 20),
      branchName: String(body.branchName || branch?.name || body.branchCode || '').trim().slice(0, 120),
      semesterNumber: Number(body.semesterNumber),
      subjectId: body.subjectId ? String(body.subjectId).trim() : undefined,
      subjectName: String(body.subjectName || 'Complete Semester Bundle').trim().slice(0, 160),
      subjectCode: String(body.subjectCode || `SEM-${body.semesterNumber}`).trim().toUpperCase().slice(0, 32),
      thumbnailUrl: body.thumbnailUrl?.trim() ? String(body.thumbnailUrl).trim().slice(0, 2048) : undefined,
      previewPdfUrl: body.previewPdfUrl?.trim() ? String(body.previewPdfUrl).trim().slice(0, 2048) : undefined,
      previewSampleText: body.previewSampleText?.trim() ? String(body.previewSampleText).trim().slice(0, 12000) : undefined,
      hasDeliveryConfigured,
      originalPrice: orig,
      sellingPrice: sell,
      discountPercentage: computeVtuDiscountPercent(orig, sell),
      currency: String(body.currency || 'INR').toUpperCase().slice(0, 8),
      contents: Array.isArray(body.contents)
        ? body.contents.map((c) => String(c || '').trim()).filter(Boolean).slice(0, 40)
        : [],
      modules: Array.isArray(body.modules) ? body.modules.slice(0, 10) : [],
      includesAnswers: Boolean(body.includesAnswers),
      includesDiagrams: Boolean(body.includesDiagrams),
      includesNumericals: Boolean(body.includesNumericals),
      includesRepeatedAnalysis: Boolean(body.includesRepeatedAnalysis),
      includesPreparationStrategy: Boolean(body.includesPreparationStrategy),
      includesQuickRevision: Boolean(body.includesQuickRevision),
      examDisclaimer: body.examDisclaimer?.trim() || undefined,
      displayOrder: Number.isFinite(Number(body.displayOrder))
        ? Math.max(0, Math.round(Number(body.displayOrder)))
        : existing?.displayOrder ?? productsStore.size + 1,
      isActive: resolvedState.isActive,
      isVisible: resolvedState.isVisible,
      status: resolvedState.status,
      isArchived: resolvedState.isArchived,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    // Never persist deliveryUrl into the public product document
    productsStore.set(id, record);
    deps.saveJsonFile('vtu_products.json', Object.fromEntries(productsStore));
    await mirrorToFirestore('vtu_products', id, record);

    return res.json({
      product: {
        ...record,
        deliveryUrl: productSecretsStore.get(id)?.deliveryUrl || '',
      },
    });
  });

  app.patch('/api/vtu/admin/products/:id/toggle', async (req, res) => {
    if (!(await requireAdmin(req, res))) return;
    const id = String(req.params.id || '').trim();
    const existing = productsStore.get(id);
    if (!existing) return res.status(404).json({ error: 'VTU product not found.' });

    const prevMs = Date.parse(existing.updatedAt || '') || 0;
    const now = new Date(Math.max(Date.now(), prevMs + 1)).toISOString();
    const body = req.body || {};
    const nextState = resolveVtuProductState({
      isActive: typeof body.isActive === 'boolean' ? body.isActive : existing.isActive,
      isVisible: typeof body.isVisible === 'boolean' ? body.isVisible : existing.isVisible,
      isArchived: typeof body.isArchived === 'boolean' ? body.isArchived : existing.isArchived,
    });
    const updated: VtuProduct = {
      ...existing,
      isActive: nextState.isActive,
      isVisible: nextState.isVisible,
      status: nextState.status,
      isArchived: nextState.isArchived,
      updatedAt: now,
    };
    productsStore.set(id, updated);
    deps.saveJsonFile('vtu_products.json', Object.fromEntries(productsStore));
    await mirrorToFirestore('vtu_products', id, updated);

    return res.json({
      product: {
        ...updated,
        deliveryUrl: productSecretsStore.get(id)?.deliveryUrl || '',
      },
    });
  });

  app.delete('/api/vtu/admin/products/:id', async (req, res) => {
    if (!(await requireAdmin(req, res))) return;
    const id = String(req.params.id || '').trim();
    const existing = productsStore.get(id);
    if (!existing) return res.status(404).json({ error: 'VTU product not found.' });
    const updated: VtuProduct = {
      ...existing,
      isActive: false,
      isVisible: false,
      status: 'draft',
      isArchived: true,
      updatedAt: new Date().toISOString(),
    };
    productsStore.set(id, updated);
    deps.saveJsonFile('vtu_products.json', Object.fromEntries(productsStore));
    await mirrorToFirestore('vtu_products', id, updated);
    return res.json({ success: true, product: updated });
  });

  app.get('/api/vtu/admin/sales', async (req, res) => {
    if (!(await requireAdmin(req, res))) return;
    res.setHeader('Cache-Control', 'no-store');
    const allPurchases = Array.from(purchasesStore.values());
    return res.json({
      analytics: computeVtuSalesAnalytics(allPurchases),
      orders: Array.from(ordersStore.values()).sort(
        (a, b) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || '')
      ),
    });
  });

  // =========================================================================
  // STUDENT PURCHASES & SECURE SHORT-LIVED DELIVERY ACCESS
  // =========================================================================
  app.get('/api/vtu/purchases/mine', async (req, res) => {
    const authUser = await deps.verifyFirebaseAuthRequest(req);
    if (!authUser) {
      return res.status(401).json({ error: 'Authentication required to view My Study Materials.' });
    }
    res.setHeader('Cache-Control', 'no-store');
    const mine = Array.from(purchasesStore.values())
      .filter((p) => p.userId === authUser.uid)
      .sort((a, b) => Date.parse(b.purchasedAt || '') - Date.parse(a.purchasedAt || ''));
    return res.json({ purchases: mine });
  });

  app.get('/api/vtu/purchases/:purchaseId/access', deps.lookupRateLimiter, async (req, res) => {
    const authUser = await deps.verifyFirebaseAuthRequest(req);
    if (!authUser) {
      return res.status(401).json({ error: 'Sign in required to access purchased study material.' });
    }
    const purchaseId = String(req.params.purchaseId || '').trim();
    const isAdmin = await deps.isServerAuthorizedAdminForRequest(req, authUser);
    let purchase = purchasesStore.get(purchaseId);
    if (!purchase && deps.firestoreAdapter.isConfigured()) {
      purchase = (await deps.firestoreAdapter.getDocument<VtuPurchase>('vtu_purchases', purchaseId)) || undefined;
    }
    if (!purchase) {
      return res.status(404).json({ error: 'Purchase record not found.' });
    }
    if (purchase.userId !== authUser.uid && !isAdmin) {
      return res.status(403).json({ error: 'You cannot access another student\'s purchased material.' });
    }
    if (purchase.paymentStatus !== 'successful' || purchase.accessStatus !== 'granted') {
      return res.status(403).json({ error: 'Payment has not been verified for this material yet.' });
    }
    const deliveryUrl = await getDeliveryUrlForProduct(purchase.productId);
    if (!deliveryUrl) {
      return res.status(404).json({
        error: 'Material delivery file is being prepared by the admin. Please check back shortly.',
      });
    }
    const { token, expiresAt } = createVtuAccessToken(
      { purchaseId: purchase.id, productId: purchase.productId, userId: purchase.userId },
      900
    );
    return res.json({
      accessUrl: `/api/vtu/access/open?token=${encodeURIComponent(token)}`,
      expiresAt,
      productTitle: purchase.productTitle,
      subjectCode: purchase.subjectCode,
    });
  });

  app.get('/api/vtu/access/open', async (req, res) => {
    const token = String(req.query.token || '').trim();
    const verified = verifyVtuAccessToken(token);
    if (!verified.valid || !verified.purchaseId || !verified.productId) {
      return res.status(403).json({ error: verified.reason || 'Access link invalid or expired.' });
    }
    const purchase = purchasesStore.get(verified.purchaseId);
    if (
      purchase &&
      (purchase.paymentStatus !== 'successful' || purchase.accessStatus !== 'granted')
    ) {
      return res.status(403).json({ error: 'Access revoked or payment not completed.' });
    }
    const deliveryUrl = await getDeliveryUrlForProduct(verified.productId);
    if (!deliveryUrl || !isSafeHttpUrl(deliveryUrl)) {
      return res.status(404).json({ error: 'Material delivery link is unavailable.' });
    }
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    return res.redirect(302, deliveryUrl);
  });

  // =========================================================================
  // INTERNAL PAYMENT HOOKS FOR EXISTING /api/razorpay/* & WEBHOOK ENDPOINTS
  // (No duplicate Razorpay gateway, credentials, or checkout routes)
  // =========================================================================
  const resolveProduct = async (productId: string): Promise<VtuProduct | undefined> => {
    const cleanId = String(productId || '').trim();
    if (!cleanId) return undefined;
    let product = productsStore.get(cleanId);
    if (!product && deps.firestoreAdapter.isConfigured()) {
      const remote = await deps.firestoreAdapter.getDocument<VtuProduct>('vtu_products', cleanId);
      if (remote) {
        product = remote;
        productsStore.set(remote.id, remote);
      }
    }
    return product;
  };

  const findActivePurchase = (userId: string, productId: string): VtuPurchase | undefined => {
    return Array.from(purchasesStore.values()).find(
      (p) =>
        p.userId === userId &&
        p.productId === productId &&
        p.paymentStatus === 'successful' &&
        p.accessStatus === 'granted'
    );
  };

  const createPendingOrderAndPurchase: VtuPaymentHooks['createPendingOrderAndPurchase'] = async ({
    authUser,
    product,
    userName,
    customerEmail,
    razorpayOrderId,
    purchaseId,
  }) => {
    const now = new Date().toISOString();
    const orderRecId = `vtu_ord_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const order: VtuOrder = {
      id: orderRecId,
      purchaseId,
      razorpayOrderId,
      userId: authUser.uid,
      userEmail: customerEmail,
      userName,
      productId: product.id,
      productTitle: product.title,
      subjectCode: product.subjectCode,
      schemeCode: product.schemeCode,
      branchCode: product.branchCode,
      semesterNumber: product.semesterNumber,
      category: product.category,
      originalPrice: product.originalPrice,
      finalAmount: product.sellingPrice,
      currency: product.currency || 'INR',
      status: 'pending',
      createdAt: now,
      updatedAt: now,
    };
    const purchase: VtuPurchase = {
      id: purchaseId,
      orderId: orderRecId,
      razorpayOrderId,
      userId: authUser.uid,
      userEmail: customerEmail,
      userName,
      productId: product.id,
      productTitle: product.title,
      subjectName: product.subjectName,
      subjectCode: product.subjectCode,
      schemeCode: product.schemeCode,
      branchCode: product.branchCode,
      branchName: product.branchName,
      semesterNumber: product.semesterNumber,
      category: product.category,
      originalPrice: product.originalPrice,
      finalAmount: product.sellingPrice,
      currency: product.currency || 'INR',
      paymentStatus: 'pending',
      accessStatus: 'locked',
      purchasedAt: now,
      updatedAt: now,
    };
    ordersStore.set(orderRecId, order);
    purchasesStore.set(purchaseId, purchase);
    deps.saveJsonFile('vtu_orders.json', Object.fromEntries(ordersStore));
    deps.saveJsonFile('vtu_purchases.json', Object.fromEntries(purchasesStore));
    await Promise.all([
      mirrorToFirestore('vtu_orders', orderRecId, order),
      mirrorToFirestore('vtu_purchases', purchaseId, purchase),
    ]);
    return { order, purchase };
  };

  const findPurchase: VtuPaymentHooks['findPurchase'] = async ({
    purchaseId,
    razorpayOrderId,
    razorpayPaymentId,
  }) => {
    let found = purchaseId ? purchasesStore.get(purchaseId) : undefined;
    if (!found && razorpayOrderId) {
      found = Array.from(purchasesStore.values()).find(
        (p) => p.razorpayOrderId === razorpayOrderId || p.orderId === razorpayOrderId
      );
    }
    if (!found && razorpayPaymentId) {
      found = Array.from(purchasesStore.values()).find(
        (p) => p.razorpayPaymentId === razorpayPaymentId
      );
    }
    if (!found && purchaseId && deps.firestoreAdapter.isConfigured()) {
      const remote = await deps.firestoreAdapter.getDocument<VtuPurchase>('vtu_purchases', purchaseId);
      if (remote) {
        found = remote;
        purchasesStore.set(remote.id, remote);
      }
    }
    return found;
  };

  const finalizePaidPurchase: VtuPaymentHooks['finalizePaidPurchase'] = async ({
    purchase,
    razorpayOrderId,
    razorpayPaymentId,
  }) => {
    if (purchase.paymentStatus === 'successful' && purchase.accessStatus === 'granted') {
      return { purchase, newlyFinalized: false };
    }
    if (purchase.paymentStatus === 'refunded') {
      return { purchase, newlyFinalized: false };
    }
    const now = new Date().toISOString();
    const updatedPurchase: VtuPurchase = {
      ...purchase,
      razorpayOrderId: razorpayOrderId || purchase.razorpayOrderId,
      razorpayPaymentId: razorpayPaymentId || purchase.razorpayPaymentId,
      paymentStatus: 'successful',
      accessStatus: 'granted',
      updatedAt: now,
    };
    purchasesStore.set(purchase.id, updatedPurchase);
    deps.saveJsonFile('vtu_purchases.json', Object.fromEntries(purchasesStore));
    const orderRec = ordersStore.get(purchase.orderId);
    if (orderRec) {
      const updatedOrder: VtuOrder = { ...orderRec, status: 'successful', updatedAt: now };
      ordersStore.set(orderRec.id, updatedOrder);
      deps.saveJsonFile('vtu_orders.json', Object.fromEntries(ordersStore));
      await mirrorToFirestore('vtu_orders', orderRec.id, updatedOrder);
    }
    await mirrorToFirestore('vtu_purchases', purchase.id, updatedPurchase);
    return { purchase: updatedPurchase, newlyFinalized: true };
  };

  const markFailedPurchase: VtuPaymentHooks['markFailedPurchase'] = async ({
    purchase,
    razorpayPaymentId,
    reason,
  }) => {
    if (purchase.paymentStatus === 'successful' && purchase.accessStatus === 'granted') {
      return purchase;
    }
    const now = new Date().toISOString();
    const failedPurchase: VtuPurchase = {
      ...purchase,
      razorpayPaymentId: razorpayPaymentId || purchase.razorpayPaymentId,
      paymentStatus: 'failed',
      accessStatus: 'locked',
      failureReason: String(reason || 'Payment failed or cancelled. Access remains locked.').slice(0, 500),
      updatedAt: now,
    };
    purchasesStore.set(purchase.id, failedPurchase);
    deps.saveJsonFile('vtu_purchases.json', Object.fromEntries(purchasesStore));
    const orderRec = ordersStore.get(purchase.orderId);
    if (orderRec) {
      const failedOrder: VtuOrder = { ...orderRec, status: 'failed', updatedAt: now };
      ordersStore.set(orderRec.id, failedOrder);
      deps.saveJsonFile('vtu_orders.json', Object.fromEntries(ordersStore));
      await mirrorToFirestore('vtu_orders', orderRec.id, failedOrder);
    }
    await mirrorToFirestore('vtu_purchases', purchase.id, failedPurchase);
    return failedPurchase;
  };

  const markRefundedPurchase: VtuPaymentHooks['markRefundedPurchase'] = async ({
    purchase,
    reason,
  }) => {
    const now = new Date().toISOString();
    const refundedPurchase: VtuPurchase = {
      ...purchase,
      paymentStatus: 'refunded',
      accessStatus: 'revoked',
      failureReason: String(reason || 'Refund processed by Razorpay').slice(0, 300),
      updatedAt: now,
    };
    purchasesStore.set(purchase.id, refundedPurchase);
    deps.saveJsonFile('vtu_purchases.json', Object.fromEntries(purchasesStore));
    await mirrorToFirestore('vtu_purchases', purchase.id, refundedPurchase);
    return refundedPurchase;
  };

  return {
    resolveProduct,
    findActivePurchase,
    createPendingOrderAndPurchase,
    findPurchase,
    finalizePaidPurchase,
    markFailedPurchase,
    markRefundedPurchase,
  };
}
