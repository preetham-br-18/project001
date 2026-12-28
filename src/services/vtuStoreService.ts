import { auth, db, canQueryFirestoreWithAuth } from '../firebase/firebase';
import {
  collection,
  doc,
  getDocs,
  setDoc,
  query,
  where,
} from 'firebase/firestore';
import type {
  VtuBranch,
  VtuCatalogPayload,
  VtuOrder,
  VtuProduct,
  VtuPurchase,
  VtuSalesAnalytics,
  VtuScheme,
  VtuSemester,
  VtuSubject,
} from '../types';
import {
  buildDefaultVtuTaxonomy,
  computeVtuSalesAnalytics,
  isVtuProductVisibleToStudents,
  resolveVtuProductState,
  sanitizePublicVtuProduct,
  sanitizeVtuId,
} from '../utils/vtuStoreUtils';

async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  try {
    const token = await auth?.currentUser?.getIdToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  } catch {}
  return headers;
}

function stripUndefined<T extends Record<string, any>>(obj: T): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    out[k] = v;
  }
  return out;
}

function mergeByUpdatedAt<T extends { id: string; updatedAt?: string; displayOrder?: number }>(
  primary: T[],
  secondary: T[]
): T[] {
  const map = new Map<string, T>();
  const toMs = (x?: { updatedAt?: string }) => {
    const ms = Date.parse(x?.updatedAt || '');
    return Number.isFinite(ms) ? ms : 0;
  };
  for (const item of secondary) map.set(item.id, item);
  for (const item of primary) {
    const prev = map.get(item.id);
    if (!prev || toMs(item) >= toMs(prev)) {
      map.set(item.id, item);
    }
  }
  return Array.from(map.values()).sort((a, b) => (a.displayOrder ?? 999) - (b.displayOrder ?? 999));
}

export const vtuStoreService = {
  async getPublicCatalog(): Promise<VtuCatalogPayload> {
    const defaultTax = buildDefaultVtuTaxonomy();
    let schemes: VtuScheme[] = defaultTax.schemes;
    let branches: VtuBranch[] = defaultTax.branches;
    let semesters: VtuSemester[] = defaultTax.semesters;
    let subjects: VtuSubject[] = [];
    let products: VtuProduct[] = [];

    try {
      const res = await fetch('/api/vtu/catalog', { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as Partial<VtuCatalogPayload>;
        if (Array.isArray(data.schemes) && data.schemes.length > 0) schemes = data.schemes;
        if (Array.isArray(data.branches) && data.branches.length > 0) branches = data.branches;
        if (Array.isArray(data.semesters) && data.semesters.length > 0) semesters = data.semesters;
        if (Array.isArray(data.subjects)) subjects = data.subjects;
        if (Array.isArray(data.products)) products = data.products.map(sanitizePublicVtuProduct);
      }
    } catch {}

    // Reconcile with Firestore when reachable so Vercel cold starts never miss live admin updates
    try {
      const [fsSchemes, fsBranches, fsSemesters, fsSubjects, fsProducts] = await Promise.all([
        getDocs(collection(db, 'vtu_schemes')).catch(() => null),
        getDocs(collection(db, 'vtu_branches')).catch(() => null),
        getDocs(collection(db, 'vtu_semesters')).catch(() => null),
        getDocs(collection(db, 'vtu_subjects')).catch(() => null),
        getDocs(
          query(
            collection(db, 'vtu_products'),
            where('isActive', '==', true),
            where('isVisible', '==', true),
            where('status', '==', 'published')
          )
        ).catch(() => null),
      ]);
      if (fsSchemes && !fsSchemes.empty) {
        schemes = mergeByUpdatedAt(
          fsSchemes.docs.map((d) => d.data() as VtuScheme),
          schemes
        ).filter((s) => s.isEnabled);
      }
      if (fsBranches && !fsBranches.empty) {
        branches = mergeByUpdatedAt(
          fsBranches.docs.map((d) => d.data() as VtuBranch),
          branches
        ).filter((b) => b.isEnabled);
      }
      if (fsSemesters && !fsSemesters.empty) {
        semesters = mergeByUpdatedAt(
          fsSemesters.docs.map((d) => d.data() as VtuSemester),
          semesters
        ).filter((s) => s.isEnabled);
      }
      if (fsSubjects && !fsSubjects.empty) {
        subjects = mergeByUpdatedAt(
          fsSubjects.docs.map((d) => d.data() as VtuSubject),
          subjects
        ).filter((s) => s.isEnabled && !s.isArchived);
      }
      if (fsProducts && !fsProducts.empty) {
        products = mergeByUpdatedAt(
          fsProducts.docs.map((d) => sanitizePublicVtuProduct(d.data() as VtuProduct)),
          products
        ).filter(isVtuProductVisibleToStudents);
      }
    } catch {}

    return {
      schemes: schemes.filter((s) => s.isEnabled),
      branches: branches.filter((b) => b.isEnabled),
      semesters: semesters.filter((s) => s.isEnabled),
      subjects: subjects.filter((s) => s.isEnabled && !s.isArchived),
      products: products.filter(isVtuProductVisibleToStudents).map(sanitizePublicVtuProduct),
    };
  },

  async getAdminCatalog(): Promise<VtuCatalogPayload> {
    const headers = await getAuthHeaders();
    const defaultTax = buildDefaultVtuTaxonomy();
    let schemes: VtuScheme[] = defaultTax.schemes;
    let branches: VtuBranch[] = defaultTax.branches;
    let semesters: VtuSemester[] = defaultTax.semesters;
    let subjects: VtuSubject[] = [];
    let products: VtuProduct[] = [];

    try {
      const res = await fetch('/api/vtu/admin/catalog', { headers, cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as Partial<VtuCatalogPayload>;
        if (Array.isArray(data.schemes) && data.schemes.length > 0) schemes = data.schemes;
        if (Array.isArray(data.branches) && data.branches.length > 0) branches = data.branches;
        if (Array.isArray(data.semesters) && data.semesters.length > 0) semesters = data.semesters;
        if (Array.isArray(data.subjects)) subjects = data.subjects;
        if (Array.isArray(data.products)) products = data.products;
      }
    } catch {}

    if (await canQueryFirestoreWithAuth()) {
      const [fsSchemes, fsBranches, fsSemesters, fsSubjects, fsProducts, fsSecrets] = await Promise.all([
        getDocs(collection(db, 'vtu_schemes')).catch(() => null),
        getDocs(collection(db, 'vtu_branches')).catch(() => null),
        getDocs(collection(db, 'vtu_semesters')).catch(() => null),
        getDocs(collection(db, 'vtu_subjects')).catch(() => null),
        getDocs(collection(db, 'vtu_products')).catch(() => null),
        getDocs(collection(db, 'vtu_product_secrets')).catch(() => null),
      ]);
      if (fsSchemes && !fsSchemes.empty) {
        schemes = mergeByUpdatedAt(
          fsSchemes.docs.map((d) => d.data() as VtuScheme),
          schemes
        );
      }
      if (fsBranches && !fsBranches.empty) {
        branches = mergeByUpdatedAt(
          fsBranches.docs.map((d) => d.data() as VtuBranch),
          branches
        );
      }
      if (fsSemesters && !fsSemesters.empty) {
        semesters = mergeByUpdatedAt(
          fsSemesters.docs.map((d) => d.data() as VtuSemester),
          semesters
        );
      }
      if (fsSubjects && !fsSubjects.empty) {
        subjects = mergeByUpdatedAt(
          fsSubjects.docs.map((d) => d.data() as VtuSubject),
          subjects
        );
      }
      if (fsProducts && !fsProducts.empty) {
        const secretMap = new Map<string, string>();
        if (fsSecrets && !fsSecrets.empty) {
          fsSecrets.docs.forEach((d) => {
            const url = (d.data() as any)?.deliveryUrl;
            if (typeof url === 'string' && url.trim()) secretMap.set(d.id, url.trim());
          });
        }
        products = mergeByUpdatedAt(
          fsProducts.docs.map((d) => {
            const raw = d.data() as VtuProduct;
            const sec = secretMap.get(raw.id);
            return sec ? { ...raw, deliveryUrl: sec, hasDeliveryConfigured: true } : raw;
          }),
          products
        );
      }
    }

    return { schemes, branches, semesters, subjects, products };
  },

  async saveScheme(input: Partial<VtuScheme>): Promise<VtuScheme> {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/vtu/admin/schemes', {
      method: 'POST',
      headers,
      body: JSON.stringify(input),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Failed to save scheme.');
    const scheme = data.scheme as VtuScheme;
    if (await canQueryFirestoreWithAuth()) {
      await setDoc(doc(db, 'vtu_schemes', scheme.id), stripUndefined(scheme)).catch(() => {});
    }
    return scheme;
  },

  async saveBranch(input: Partial<VtuBranch>): Promise<VtuBranch> {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/vtu/admin/branches', {
      method: 'POST',
      headers,
      body: JSON.stringify(input),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Failed to save branch.');
    const branch = data.branch as VtuBranch;
    if (await canQueryFirestoreWithAuth()) {
      await setDoc(doc(db, 'vtu_branches', branch.id), stripUndefined(branch)).catch(() => {});
    }
    return branch;
  },

  async saveSemester(input: Partial<VtuSemester>): Promise<VtuSemester> {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/vtu/admin/semesters', {
      method: 'POST',
      headers,
      body: JSON.stringify(input),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Failed to save semester.');
    const semester = data.semester as VtuSemester;
    if (await canQueryFirestoreWithAuth()) {
      await setDoc(doc(db, 'vtu_semesters', semester.id), stripUndefined(semester)).catch(() => {});
    }
    return semester;
  },

  async saveSubject(input: Partial<VtuSubject>): Promise<VtuSubject> {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/vtu/admin/subjects', {
      method: 'POST',
      headers,
      body: JSON.stringify(input),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Failed to save subject.');
    const subject = data.subject as VtuSubject;
    if (await canQueryFirestoreWithAuth()) {
      await setDoc(doc(db, 'vtu_subjects', subject.id), stripUndefined(subject)).catch(() => {});
    }
    return subject;
  },

  async archiveSubject(id: string): Promise<VtuSubject> {
    const headers = await getAuthHeaders();
    const res = await fetch(`/api/vtu/admin/subjects/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Failed to archive subject.');
    const subject = data.subject as VtuSubject;
    if (await canQueryFirestoreWithAuth()) {
      await setDoc(doc(db, 'vtu_subjects', subject.id), stripUndefined(subject)).catch(() => {});
    }
    return subject;
  },

  async saveProduct(input: Partial<VtuProduct>): Promise<VtuProduct> {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/vtu/admin/products', {
      method: 'POST',
      headers,
      body: JSON.stringify(input),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Failed to save VTU product.');
    const product = data.product as VtuProduct;
    if (await canQueryFirestoreWithAuth()) {
      const publicDoc = sanitizePublicVtuProduct(product);
      const id = sanitizeVtuId(publicDoc.id);
      await setDoc(doc(db, 'vtu_products', id), stripUndefined(publicDoc));
      if (typeof input.deliveryUrl === 'string' && input.deliveryUrl.trim()) {
        await setDoc(doc(db, 'vtu_product_secrets', id), {
          productId: id,
          deliveryUrl: input.deliveryUrl.trim(),
          updatedAt: product.updatedAt,
        });
      }
    }
    return product;
  },

  async toggleProduct(
    product: VtuProduct,
    patch: { isActive?: boolean; isVisible?: boolean; isArchived?: boolean }
  ): Promise<VtuProduct> {
    const headers = await getAuthHeaders();
    const nextState = resolveVtuProductState({
      isActive: typeof patch.isActive === 'boolean' ? patch.isActive : product.isActive,
      isVisible: typeof patch.isVisible === 'boolean' ? patch.isVisible : product.isVisible,
      isArchived: typeof patch.isArchived === 'boolean' ? patch.isArchived : product.isArchived,
    });
    const res = await fetch(`/api/vtu/admin/products/${encodeURIComponent(product.id)}/toggle`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify(nextState),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Failed to update product availability.');
    const updated = data.product as VtuProduct;
    if (await canQueryFirestoreWithAuth()) {
      const publicDoc = sanitizePublicVtuProduct(updated);
      await setDoc(doc(db, 'vtu_products', publicDoc.id), stripUndefined(publicDoc));
    }
    return updated;
  },

  async archiveProduct(id: string): Promise<VtuProduct> {
    const headers = await getAuthHeaders();
    const res = await fetch(`/api/vtu/admin/products/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Failed to archive product.');
    const updated = data.product as VtuProduct;
    if (await canQueryFirestoreWithAuth()) {
      const publicDoc = sanitizePublicVtuProduct(updated);
      await setDoc(doc(db, 'vtu_products', publicDoc.id), stripUndefined(publicDoc));
    }
    return updated;
  },

  async getAdminSales(): Promise<{ analytics: VtuSalesAnalytics; orders: VtuOrder[] }> {
    const headers = await getAuthHeaders();
    let purchases: VtuPurchase[] = [];
    let orders: VtuOrder[] = [];
    try {
      const res = await fetch('/api/vtu/admin/sales', { headers, cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (data?.analytics?.recentPurchases) purchases = data.analytics.recentPurchases;
        if (Array.isArray(data?.orders)) orders = data.orders;
      }
    } catch {}

    if (await canQueryFirestoreWithAuth()) {
      const [fsPur, fsOrd] = await Promise.all([
        getDocs(collection(db, 'vtu_purchases')).catch(() => null),
        getDocs(collection(db, 'vtu_orders')).catch(() => null),
      ]);
      if (fsPur && !fsPur.empty) {
        purchases = mergeByUpdatedAt(
          fsPur.docs.map((d) => d.data() as VtuPurchase),
          purchases
        );
      }
      if (fsOrd && !fsOrd.empty) {
        orders = mergeByUpdatedAt(
          fsOrd.docs.map((d) => d.data() as VtuOrder),
          orders
        );
      }
    }
    return {
      analytics: computeVtuSalesAnalytics(purchases),
      orders,
    };
  },

  async getMyPurchases(): Promise<VtuPurchase[]> {
    if (!auth?.currentUser) return [];
    const headers = await getAuthHeaders();
    let list: VtuPurchase[] = [];
    try {
      const res = await fetch('/api/vtu/purchases/mine', { headers, cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.purchases)) list = data.purchases;
      }
    } catch {}

    try {
      if (await canQueryFirestoreWithAuth()) {
        const snap = await getDocs(
          query(collection(db, 'vtu_purchases'), where('userId', '==', auth.currentUser.uid))
        );
        if (!snap.empty) {
          list = mergeByUpdatedAt(
            snap.docs.map((d) => d.data() as VtuPurchase),
            list
          );
        }
      }
    } catch {}

    return list.sort((a, b) => Date.parse(b.purchasedAt || '') - Date.parse(a.purchasedAt || ''));
  },

  async getAuthorizedMaterialLink(purchaseId: string): Promise<{
    accessUrl: string;
    expiresAt: string;
    productTitle: string;
    subjectCode: string;
  }> {
    const headers = await getAuthHeaders();
    const res = await fetch(`/api/vtu/purchases/${encodeURIComponent(purchaseId)}/access`, {
      headers,
      cache: 'no-store',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Could not generate authorized access link.');
    return data;
  },

  async createRazorpayOrder(params: {
    productId: string;
    userName?: string;
    customerEmail?: string;
  }): Promise<{
    keyId: string;
    razorpayOrderId: string;
    amount: number;
    currency: string;
    purchaseId: string;
    orderId: string;
    productTitle: string;
  }> {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/vtu/razorpay/create-order', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Unable to start Razorpay checkout.');
    return data;
  },

  async verifyRazorpayPayment(params: {
    razorpay_payment_id: string;
    razorpay_order_id: string;
    razorpay_signature: string;
    purchaseId: string;
  }): Promise<{
    success: boolean;
    status: 'successful' | 'pending' | 'failed';
    message: string;
    purchase: VtuPurchase;
  }> {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/vtu/razorpay/verify-payment', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Unable to verify payment.');
    return data;
  },

  async recordFailedCheckout(purchaseId: string, reason?: string): Promise<void> {
    const headers = await getAuthHeaders();
    await fetch('/api/vtu/razorpay/fail', {
      method: 'POST',
      headers,
      body: JSON.stringify({ purchaseId, reason }),
    }).catch(() => {});
  },
};
