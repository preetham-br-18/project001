import type { PaidProduct } from '../types.ts';
import { sanitizeProductSlug } from './googleDriveUtils.ts';

export type OfficialAppTab =
  | 'home'
  | 'dashboard'
  | 'domains'
  | 'leaderboard'
  | 'career'
  | 'store'
  | 'verify'
  | 'opportunities'
  | 'ambassador'
  | 'verify-ambassador'
  | 'admin'
  | 'company'
  | 'profile'
  | 'privacy-policy'
  | 'terms-and-conditions'
  | 'refund-policy';

export type StoreSectionMode = 'catalog' | 'my-purchases' | 'retrieve-order';

export interface ParsedOfficialRoute {
  tab: OfficialAppTab;
  storeSection: StoreSectionMode;
  productSlug: string | null;
  hasPaymentReturn: boolean;
  verifyCredentialId: string | null;
  verifyAmbassadorId?: string | null;
}

const PROTECTED_APP_TABS: ReadonlySet<OfficialAppTab> = new Set([
  'dashboard',
  'career',
  'opportunities',
  'admin',
  'company',
  'profile',
]);

export function isProtectedAppTab(tab: OfficialAppTab): boolean {
  return PROTECTED_APP_TABS.has(tab);
}

const LEGAL_APP_TABS: ReadonlySet<OfficialAppTab> = new Set([
  'privacy-policy',
  'terms-and-conditions',
  'refund-policy',
]);

export function isLegalAppTab(tab: OfficialAppTab): boolean {
  return LEGAL_APP_TABS.has(tab);
}

const VALID_QUERY_TABS: OfficialAppTab[] = [
  'home',
  'dashboard',
  'domains',
  'leaderboard',
  'career',
  'store',
  'verify',
  'opportunities',
  'ambassador',
  'verify-ambassador',
  'admin',
  'company',
  'profile',
  'privacy-policy',
  'terms-and-conditions',
  'refund-policy',
];

export function resolveStoreProductSlug(product: Pick<PaidProduct, 'id' | 'slug' | 'name'>): string {
  const fromSlug = sanitizeProductSlug(product.slug, product.name);
  if (fromSlug) return fromSlug;
  return String(product.id || '').trim();
}

export function findStoreProductBySlugOrId(
  products: PaidProduct[],
  slugOrId?: string | null
): PaidProduct | null {
  const raw = String(slugOrId || '').trim();
  if (!raw) return null;
  const decoded = (() => {
    try {
      return decodeURIComponent(raw).trim();
    } catch {
      return raw;
    }
  })();
  const lower = decoded.toLowerCase();
  const normalizedTarget = sanitizeProductSlug(decoded);

  return (
    products.find((p) => p.id === decoded || p.id.toLowerCase() === lower) ||
    products.find((p) => (p.slug || '').trim().toLowerCase() === lower) ||
    (normalizedTarget
      ? products.find((p) => resolveStoreProductSlug(p).toLowerCase() === normalizedTarget)
      : undefined) ||
    null
  );
}

export function parseOfficialRoute(
  pathnameInput: string,
  searchInput: string
): ParsedOfficialRoute {
  const pathname = (pathnameInput || '/').replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(searchInput || '');

  const verifyCredentialId = params.get('verify')?.trim() || null;
  const requestedTab = params.get('tab')?.trim() as OfficialAppTab | undefined;
  const paymentStatus = params.get('payment_status')?.trim();
  const orderId = params.get('order_id')?.trim();
  const purchaseId = params.get('purchase_id')?.trim();
  const hasPaymentReturn = Boolean(paymentStatus === 'verify' && (orderId || purchaseId));

  const queryProduct = params.get('product')?.trim() || null;
  const querySection = params.get('section')?.trim();

  // Match /store/product/:slug or /product/:slug directly on the official domain
  const storeProductMatch = pathname.match(/^\/(?:store\/)?product\/([^/?#]+)$/i);
  if (storeProductMatch?.[1]) {
    let decodedSlug = storeProductMatch[1];
    try {
      decodedSlug = decodeURIComponent(storeProductMatch[1]);
    } catch {}
    return {
      tab: 'store',
      storeSection: 'catalog',
      productSlug: decodedSlug.trim() || null,
      hasPaymentReturn,
      verifyCredentialId,
    };
  }

  if (/^\/store\/purchases$/i.test(pathname)) {
    return {
      tab: 'store',
      storeSection: 'my-purchases',
      productSlug: null,
      hasPaymentReturn,
      verifyCredentialId,
    };
  }

  if (/^\/store\/retrieve$/i.test(pathname)) {
    return {
      tab: 'store',
      storeSection: 'retrieve-order',
      productSlug: null,
      hasPaymentReturn,
      verifyCredentialId,
    };
  }

  if (/^\/store$/i.test(pathname) || requestedTab === 'store') {
    const resolvedSection: StoreSectionMode =
      hasPaymentReturn
        ? 'my-purchases'
        : querySection === 'my-purchases'
        ? 'my-purchases'
        : querySection === 'retrieve-order'
        ? 'retrieve-order'
        : 'catalog';
    return {
      tab: 'store',
      storeSection: resolvedSection,
      productSlug: queryProduct,
      hasPaymentReturn,
      verifyCredentialId,
    };
  }

  if (verifyCredentialId || requestedTab === 'verify' || /^\/verify$/i.test(pathname)) {
    return {
      tab: 'verify',
      storeSection: 'catalog',
      productSlug: null,
      hasPaymentReturn,
      verifyCredentialId,
    };
  }

  if (requestedTab && VALID_QUERY_TABS.includes(requestedTab)) {
    return {
      tab: requestedTab,
      storeSection: 'catalog',
      productSlug: null,
      hasPaymentReturn,
      verifyCredentialId,
    };
  }

  if (/^\/(?:dashboard|student)$/i.test(pathname)) {
    return {
      tab: 'dashboard',
      storeSection: 'catalog',
      productSlug: null,
      hasPaymentReturn,
      verifyCredentialId,
    };
  }

  if (/^\/admin$/i.test(pathname)) {
    return {
      tab: 'admin',
      storeSection: 'catalog',
      productSlug: null,
      hasPaymentReturn,
      verifyCredentialId,
    };
  }

  if (/^\/company$/i.test(pathname)) {
    return {
      tab: 'company',
      storeSection: 'catalog',
      productSlug: null,
      hasPaymentReturn,
      verifyCredentialId,
    };
  }

  if (/^\/career$/i.test(pathname)) {
    return {
      tab: 'career',
      storeSection: 'catalog',
      productSlug: null,
      hasPaymentReturn,
      verifyCredentialId,
    };
  }

  if (/^\/opportunities$/i.test(pathname)) {
    return {
      tab: 'opportunities',
      storeSection: 'catalog',
      productSlug: null,
      hasPaymentReturn,
      verifyCredentialId,
    };
  }

  if (/^\/profile$/i.test(pathname)) {
    return {
      tab: 'profile',
      storeSection: 'catalog',
      productSlug: null,
      hasPaymentReturn,
      verifyCredentialId,
    };
  }

  if (/^\/domains$/i.test(pathname)) {
    return {
      tab: 'domains',
      storeSection: 'catalog',
      productSlug: null,
      hasPaymentReturn,
      verifyCredentialId,
    };
  }

  if (/^\/leaderboard$/i.test(pathname)) {
    return {
      tab: 'leaderboard',
      storeSection: 'catalog',
      productSlug: null,
      hasPaymentReturn,
      verifyCredentialId,
    };
  }

  const verifyAmbassadorMatch = pathname.match(/^\/verify-ambassador(?:\/([^/?#]+))?$/i);
  if (verifyAmbassadorMatch) {
    let decodedId: string | null = verifyAmbassadorMatch[1] || null;
    if (decodedId) {
      try {
        decodedId = decodeURIComponent(decodedId).trim().toUpperCase();
      } catch {
        decodedId = decodedId.trim().toUpperCase();
      }
    }
    return {
      tab: 'verify-ambassador',
      storeSection: 'catalog',
      productSlug: null,
      hasPaymentReturn,
      verifyCredentialId,
      verifyAmbassadorId: decodedId,
    };
  }

  if (/^\/ambassador(?:\/.*)?$/i.test(pathname)) {
    return {
      tab: 'ambassador',
      storeSection: 'catalog',
      productSlug: null,
      hasPaymentReturn,
      verifyCredentialId,
    };
  }

  if (/^\/privacy-policy$/i.test(pathname)) {
    return {
      tab: 'privacy-policy',
      storeSection: 'catalog',
      productSlug: null,
      hasPaymentReturn,
      verifyCredentialId,
    };
  }

  if (/^\/terms-and-conditions$/i.test(pathname)) {
    return {
      tab: 'terms-and-conditions',
      storeSection: 'catalog',
      productSlug: null,
      hasPaymentReturn,
      verifyCredentialId,
    };
  }

  if (/^\/refund-policy$/i.test(pathname)) {
    return {
      tab: 'refund-policy',
      storeSection: 'catalog',
      productSlug: null,
      hasPaymentReturn,
      verifyCredentialId,
    };
  }

  return {
    tab: 'home',
    storeSection: 'catalog',
    productSlug: null,
    hasPaymentReturn,
    verifyCredentialId,
  };
}

export function buildOfficialStorePath(options?: {
  section?: StoreSectionMode;
  productSlug?: string | null;
}): string {
  const productSlug = options?.productSlug?.trim();
  if (productSlug) {
    return `/store/product/${encodeURIComponent(productSlug)}`;
  }
  if (options?.section === 'my-purchases') {
    return '/store/purchases';
  }
  if (options?.section === 'retrieve-order') {
    return '/store/retrieve';
  }
  return '/store';
}
