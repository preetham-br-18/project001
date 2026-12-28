import crypto from 'crypto';
import type express from 'express';
import Razorpay from 'razorpay';
import {
  buildRazorpayReceipt,
  convertInrToPaise,
  determineRazorpayPaymentOutcome,
  extractRazorpayApiErrorDetails,
  getRazorpayConfig,
  verifyRazorpayPaymentSignature,
} from '../utils/razorpayUtils.ts';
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

const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

function getAccessTokenSecret(): string {
  return (
    process.env.VTU_ACCESS_TOKEN_SECRET ||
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

export function registerVtuStoreRoutes(app: express.Express, deps: VtuRoutesDeps): void {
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
  // RAZORPAY CHECKOUT REUSE FOR VTU STORE
  // =========================================================================
  app.post('/api/vtu/razorpay/create-order', deps.paymentRateLimiter, async (req, res) => {
    try {
      const authUser = await deps.verifyFirebaseAuthRequest(req);
      if (!authUser) {
        return res.status(401).json({ error: 'Please sign in to purchase VTU study materials.' });
      }
      const { productId, userName, customerEmail } = req.body || {};
      const cleanProductId = String(productId || '').trim();
      let product = productsStore.get(cleanProductId);
      if (!product && deps.firestoreAdapter.isConfigured()) {
        product = (await deps.firestoreAdapter.getDocument<VtuProduct>('vtu_products', cleanProductId)) || undefined;
      }
      if (!product) {
        return res.status(404).json({ error: 'Selected VTU product was not found.' });
      }
      if (!isVtuProductVisibleToStudents(product)) {
        return res.status(400).json({ error: 'This VTU study material is currently unavailable.' });
      }

      const email = String(customerEmail || authUser.email || '').trim().toLowerCase();
      if (!email || !email.includes('@')) {
        return res.status(400).json({ error: 'A valid email address is required.' });
      }

      // Duplicate purchase prevention
      const existingOwned = Array.from(purchasesStore.values()).find(
        (p) =>
          p.userId === authUser.uid &&
          p.productId === product!.id &&
          p.paymentStatus === 'successful' &&
          p.accessStatus === 'granted'
      );
      if (existingOwned) {
        return res.status(409).json({
          error: `You already own "${product.title}". Open it from My Study Materials.`,
          purchase: existingOwned,
        });
      }

      const amountPaise = convertInrToPaise(product.sellingPrice);
      if (amountPaise < 100) {
        return res.status(400).json({ error: 'Minimum payable amount for Razorpay checkout is ₹1.00.' });
      }

      const rzp = getRazorpayConfig();
      if (!rzp.configured) {
        return res.status(503).json({
          gatewayConfigured: false,
          error: 'Razorpay Payment Gateway is not configured on the server yet.',
        });
      }

      const now = new Date().toISOString();
      const purchaseId = `vtu_pur_${authUser.uid}_${Date.now()}`;
      const orderRecId = `vtu_ord_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const receipt = buildRazorpayReceipt(purchaseId);

      const razorpayClient = new Razorpay({ key_id: rzp.keyId, key_secret: rzp.keySecret });
      let razorpayOrder: any;
      try {
        razorpayOrder = await razorpayClient.orders.create({
          amount: amountPaise,
          currency: 'INR',
          receipt,
          notes: {
            source: 'vtu_store',
            purchaseId,
            productId: product.id,
            subjectCode: product.subjectCode,
            userId: authUser.uid,
            customerEmail: email,
          },
        });
      } catch (apiErr: any) {
        const info = extractRazorpayApiErrorDetails(apiErr);
        return res.status(info.httpStatus === 401 ? 401 : 502).json({ error: info.clientMessage });
      }

      const effectiveName = String(userName || authUser.displayName || email.split('@')[0]).trim().slice(0, 100);
      const orderRecord: VtuOrder = {
        id: orderRecId,
        purchaseId,
        razorpayOrderId: razorpayOrder.id,
        userId: authUser.uid,
        userEmail: email,
        userName: effectiveName,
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
      const purchaseRecord: VtuPurchase = {
        id: purchaseId,
        orderId: orderRecId,
        razorpayOrderId: razorpayOrder.id,
        userId: authUser.uid,
        userEmail: email,
        userName: effectiveName,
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

      ordersStore.set(orderRecId, orderRecord);
      purchasesStore.set(purchaseId, purchaseRecord);
      deps.saveJsonFile('vtu_orders.json', Object.fromEntries(ordersStore));
      deps.saveJsonFile('vtu_purchases.json', Object.fromEntries(purchasesStore));
      await Promise.all([
        mirrorToFirestore('vtu_orders', orderRecId, orderRecord),
        mirrorToFirestore('vtu_purchases', purchaseId, purchaseRecord),
      ]);

      return res.json({
        keyId: rzp.keyId,
        razorpayOrderId: razorpayOrder.id,
        amount: amountPaise,
        currency: 'INR',
        purchaseId,
        orderId: orderRecId,
        productTitle: product.title,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Unable to start Razorpay checkout.' });
    }
  });

  app.post('/api/vtu/razorpay/verify-payment', deps.paymentRateLimiter, async (req, res) => {
    try {
      const authUser = await deps.verifyFirebaseAuthRequest(req);
      if (!authUser) {
        return res.status(401).json({ error: 'Authentication required to verify payment.' });
      }
      const { razorpay_payment_id, razorpay_order_id, razorpay_signature, purchaseId } = req.body || {};
      const cleanPaymentId = String(razorpay_payment_id || '').trim();
      const cleanOrderId = String(razorpay_order_id || '').trim();
      const cleanSignature = String(razorpay_signature || '').trim();
      const cleanPurchaseId = String(purchaseId || '').trim();
      if (!cleanPaymentId || !cleanOrderId || !cleanSignature || !cleanPurchaseId) {
        return res.status(400).json({ error: 'Missing required Razorpay verification fields.' });
      }

      const rzp = getRazorpayConfig();
      if (!rzp.configured) {
        return res.status(503).json({ error: 'Razorpay credentials are not configured on the server.' });
      }

      const isAdmin = await deps.isServerAuthorizedAdminForRequest(req, authUser);
      const purchase = purchasesStore.get(cleanPurchaseId);
      if (!purchase) return res.status(404).json({ error: 'VTU purchase record not found.' });
      if (purchase.userId !== authUser.uid && !isAdmin) {
        return res.status(403).json({ error: 'Not authorized to verify another student\'s payment.' });
      }
      if (purchase.razorpayOrderId !== cleanOrderId) {
        return res.status(400).json({ error: 'Razorpay order ID mismatch.' });
      }

      const validSig = verifyRazorpayPaymentSignature({
        orderId: cleanOrderId,
        paymentId: cleanPaymentId,
        signature: cleanSignature,
        keySecret: rzp.keySecret,
      });
      if (!validSig) {
        return res.status(400).json({ error: 'Invalid Razorpay payment signature.' });
      }

      if (purchase.paymentStatus === 'successful' && purchase.accessStatus === 'granted') {
        return res.json({ success: true, alreadyVerified: true, status: 'successful', purchase });
      }

      const razorpayClient = new Razorpay({ key_id: rzp.keyId, key_secret: rzp.keySecret });
      const expectedPaise = convertInrToPaise(purchase.finalAmount);
      let paymentDetails = await razorpayClient.payments.fetch(cleanPaymentId);
      let outcome = determineRazorpayPaymentOutcome(paymentDetails, cleanOrderId, expectedPaise);

      if (outcome.outcome === 'paid' && outcome.needsCapture) {
        const captured = await razorpayClient.payments.capture(cleanPaymentId, expectedPaise, 'INR');
        outcome = determineRazorpayPaymentOutcome(captured, cleanOrderId, expectedPaise);
      }

      const now = new Date().toISOString();
      const orderRec = ordersStore.get(purchase.orderId);

      if (outcome.outcome === 'paid') {
        const updatedPurchase: VtuPurchase = {
          ...purchase,
          razorpayPaymentId: cleanPaymentId,
          paymentStatus: 'successful',
          accessStatus: 'granted',
          updatedAt: now,
        };
        purchasesStore.set(purchase.id, updatedPurchase);
        if (orderRec) {
          const updatedOrder: VtuOrder = { ...orderRec, status: 'successful', updatedAt: now };
          ordersStore.set(orderRec.id, updatedOrder);
          deps.saveJsonFile('vtu_orders.json', Object.fromEntries(ordersStore));
          await mirrorToFirestore('vtu_orders', orderRec.id, updatedOrder);
        }
        deps.saveJsonFile('vtu_purchases.json', Object.fromEntries(purchasesStore));
        await mirrorToFirestore('vtu_purchases', purchase.id, updatedPurchase);
        return res.json({
          success: true,
          status: 'successful',
          message: 'Payment verified! Material unlocked in My Study Materials.',
          purchase: updatedPurchase,
        });
      }

      if (outcome.outcome === 'pending') {
        return res.json({
          success: false,
          status: 'pending',
          message: 'Payment is still being confirmed by Razorpay. Please retry shortly.',
          purchase,
        });
      }

      // Failed: explicitly keep access locked
      const failedPurchase: VtuPurchase = {
        ...purchase,
        razorpayPaymentId: cleanPaymentId,
        paymentStatus: 'failed',
        accessStatus: 'locked',
        failureReason: outcome.reason || 'Payment failed verification.',
        updatedAt: now,
      };
      purchasesStore.set(purchase.id, failedPurchase);
      if (orderRec) {
        const failedOrder: VtuOrder = { ...orderRec, status: 'failed', updatedAt: now };
        ordersStore.set(orderRec.id, failedOrder);
        deps.saveJsonFile('vtu_orders.json', Object.fromEntries(ordersStore));
        await mirrorToFirestore('vtu_orders', orderRec.id, failedOrder);
      }
      deps.saveJsonFile('vtu_purchases.json', Object.fromEntries(purchasesStore));
      await mirrorToFirestore('vtu_purchases', purchase.id, failedPurchase);
      return res.json({
        success: false,
        status: 'failed',
        message: outcome.reason || 'Payment failed. Material remains locked.',
        purchase: failedPurchase,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Unable to verify Razorpay payment.' });
    }
  });

  app.post('/api/vtu/razorpay/fail', deps.paymentRateLimiter, async (req, res) => {
    try {
      const authUser = await deps.verifyFirebaseAuthRequest(req);
      if (!authUser) return res.status(401).json({ error: 'Authentication required.' });
      const { purchaseId, reason } = req.body || {};
      const purchase = purchasesStore.get(String(purchaseId || '').trim());
      if (!purchase || purchase.userId !== authUser.uid) {
        return res.status(404).json({ error: 'Purchase record not found.' });
      }
      if (purchase.paymentStatus === 'successful' && purchase.accessStatus === 'granted') {
        return res.json({ success: true, purchase });
      }
      const now = new Date().toISOString();
      const updated: VtuPurchase = {
        ...purchase,
        paymentStatus: 'failed',
        accessStatus: 'locked',
        failureReason: String(reason || 'Payment cancelled or failed during checkout.').slice(0, 300),
        updatedAt: now,
      };
      purchasesStore.set(purchase.id, updated);
      const orderRec = ordersStore.get(purchase.orderId);
      if (orderRec) {
        const updatedOrder: VtuOrder = { ...orderRec, status: 'failed', updatedAt: now };
        ordersStore.set(orderRec.id, updatedOrder);
        deps.saveJsonFile('vtu_orders.json', Object.fromEntries(ordersStore));
        await mirrorToFirestore('vtu_orders', orderRec.id, updatedOrder);
      }
      deps.saveJsonFile('vtu_purchases.json', Object.fromEntries(purchasesStore));
      await mirrorToFirestore('vtu_purchases', purchase.id, updated);
      return res.json({ success: true, purchase: updated });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to record payment status.' });
    }
  });
}
