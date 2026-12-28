import type {
  VtuBranch,
  VtuProduct,
  VtuProductCategory,
  VtuProductStatus,
  VtuPurchase,
  VtuSalesAnalytics,
  VtuScheme,
  VtuSemester,
  VtuSubject,
} from '../types.ts';

export const VTU_PRODUCT_CATEGORY_META: Record<
  VtuProductCategory,
  {
    label: string;
    shortLabel: string;
    description: string;
    accentText: string;
    accentBg: string;
    accentBorder: string;
  }
> = {
  important_questions: {
    label: 'Subject-Wise Important Questions',
    shortLabel: 'Important Questions',
    description:
      'Module-wise important questions, repeated VTU exam questions, key diagrams, numericals, and exam-ready answers.',
    accentText: 'text-[#0A66C2]',
    accentBg: 'bg-[#F0F7FF]',
    accentBorder: 'border-[#BFDBFE]',
  },
  passing_package: {
    label: 'VTU Passing Package',
    shortLabel: 'Passing Package',
    description:
      'High-priority questions, short & long answer banks, module-wise strategy, last-minute revision notes, and exam writing tips.',
    accentText: 'text-[#0369A1]',
    accentBg: 'bg-[#F0F9FF]',
    accentBorder: 'border-[#BAE6FD]',
  },
  backlog_preparation: {
    label: 'VTU Backlog Preparation',
    shortLabel: 'Backlog Preparation',
    description:
      'Focused backlog subject packs with previous-year repeated question analysis, simplified answers, numericals, and quick revision.',
    accentText: 'text-[#1D4ED8]',
    accentBg: 'bg-[#EFF6FF]',
    accentBorder: 'border-[#BFDBFE]',
  },
};

export const VTU_EXAM_DISCLAIMER =
  'Study aid prepared for structured VTU exam revision. VirIntern does not guarantee passing marks or claim specific questions will appear in exams.';

export function sanitizeVtuId(raw?: string | null, fallbackPrefix = 'vtu'): string {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100);
  if (cleaned && /^[a-z0-9_-]{1,100}$/.test(cleaned)) return cleaned;
  return `${fallbackPrefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function computeVtuDiscountPercent(originalPrice: number, sellingPrice: number): number {
  const orig = Number(originalPrice);
  const sell = Number(sellingPrice);
  if (!Number.isFinite(orig) || orig <= 0 || !Number.isFinite(sell) || sell < 0 || sell >= orig) {
    return 0;
  }
  return Math.min(100, Math.max(0, Math.round(((orig - sell) / orig) * 100)));
}

export function isVtuProductVisibleToStudents(product: Partial<VtuProduct>): boolean {
  if (!product || product.isArchived) return false;
  if (product.isActive !== true || product.isVisible !== true) return false;
  if (product.status !== 'published') return false;
  if (Number(product.originalPrice) < 0 || Number(product.sellingPrice) < 0) return false;
  if (Number(product.sellingPrice) > Number(product.originalPrice)) return false;
  return true;
}

/**
 * Resolves canonical publish state consistently so toggling Enable/Disable or
 * Visible/Hidden never reverts unexpectedly on save or reload.
 */
export function resolveVtuProductState(input: {
  isActive?: boolean;
  isVisible?: boolean;
  status?: VtuProductStatus;
  isArchived?: boolean;
}): { isActive: boolean; isVisible: boolean; status: VtuProductStatus; isArchived: boolean } {
  const isArchived = Boolean(input.isArchived);
  if (isArchived) {
    return { isActive: false, isVisible: false, status: 'draft', isArchived: true };
  }
  const hasIsActive = typeof input.isActive === 'boolean';
  const hasIsVisible = typeof input.isVisible === 'boolean';
  let isActive = hasIsActive ? Boolean(input.isActive) : input.status === 'published' || input.status === 'unpublished';
  let isVisible = hasIsVisible ? Boolean(input.isVisible) : input.status === 'published';
  let status: VtuProductStatus;
  if (isActive && isVisible) {
    status = 'published';
  } else if (isActive) {
    status = 'unpublished';
  } else {
    status = 'draft';
    isVisible = false;
  }
  return { isActive, isVisible, status, isArchived: false };
}

/**
 * Strips any private delivery URL before returning products to public store clients.
 */
export function sanitizePublicVtuProduct(product: VtuProduct): VtuProduct {
  const { deliveryUrl, ...rest } = product;
  return {
    ...rest,
    hasDeliveryConfigured: Boolean(product.hasDeliveryConfigured || (deliveryUrl && deliveryUrl.trim())),
  };
}

export interface VtuFilterCriteria {
  category?: VtuProductCategory | 'all';
  schemeId?: string;
  branchId?: string;
  semesterNumber?: number | 'all';
  subjectId?: string;
  maxPrice?: number | null;
  searchQuery?: string;
  sortBy?: 'featured' | 'price_asc' | 'price_desc' | 'newest';
}

export function filterAndSortVtuProducts(
  products: VtuProduct[],
  criteria: VtuFilterCriteria
): VtuProduct[] {
  const q = String(criteria.searchQuery || '').trim().toLowerCase();
  const filtered = products.filter((p) => {
    if (!isVtuProductVisibleToStudents(p)) return false;
    if (criteria.category && criteria.category !== 'all' && p.category !== criteria.category) return false;
    if (criteria.schemeId && criteria.schemeId !== 'all' && p.schemeId !== criteria.schemeId) return false;
    if (criteria.branchId && criteria.branchId !== 'all' && p.branchId !== criteria.branchId) return false;
    if (
      criteria.semesterNumber &&
      criteria.semesterNumber !== 'all' &&
      Number(p.semesterNumber) !== Number(criteria.semesterNumber)
    ) {
      return false;
    }
    if (criteria.subjectId && criteria.subjectId !== 'all' && p.subjectId !== criteria.subjectId) return false;
    if (
      criteria.maxPrice !== undefined &&
      criteria.maxPrice !== null &&
      Number.isFinite(criteria.maxPrice) &&
      p.sellingPrice > criteria.maxPrice
    ) {
      return false;
    }
    if (q) {
      const hay = [
        p.title,
        p.subjectName,
        p.subjectCode,
        p.branchCode,
        p.branchName,
        p.schemeCode,
        p.description,
        `sem ${p.semesterNumber}`,
        `semester ${p.semesterNumber}`,
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const sorted = [...filtered];
  const sortBy = criteria.sortBy || 'featured';
  if (sortBy === 'price_asc') {
    sorted.sort((a, b) => a.sellingPrice - b.sellingPrice || a.displayOrder - b.displayOrder);
  } else if (sortBy === 'price_desc') {
    sorted.sort((a, b) => b.sellingPrice - a.sellingPrice || a.displayOrder - b.displayOrder);
  } else if (sortBy === 'newest') {
    sorted.sort((a, b) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''));
  } else {
    sorted.sort((a, b) => (a.displayOrder ?? 999) - (b.displayOrder ?? 999));
  }
  return sorted;
}

export function computeVtuSalesAnalytics(purchases: VtuPurchase[]): VtuSalesAnalytics {
  const successful = purchases.filter((p) => p.paymentStatus === 'successful');
  const pending = purchases.filter((p) => p.paymentStatus === 'pending');
  const failed = purchases.filter((p) => p.paymentStatus === 'failed');
  const totalRevenue = Math.round(successful.reduce((acc, p) => acc + (Number(p.finalAmount) || 0), 0) * 100) / 100;

  const productMap = new Map<
    string,
    {
      productId: string;
      productTitle: string;
      subjectCode: string;
      category: VtuProductCategory;
      soldCount: number;
      revenue: number;
    }
  >();
  const subjectMap = new Map<
    string,
    { subjectCode: string; subjectName: string; soldCount: number; revenue: number }
  >();
  const semMap = new Map<number, { semesterNumber: number; soldCount: number; revenue: number }>();

  for (const p of successful) {
    const amt = Number(p.finalAmount) || 0;
    const prevProd = productMap.get(p.productId) || {
      productId: p.productId,
      productTitle: p.productTitle,
      subjectCode: p.subjectCode,
      category: p.category,
      soldCount: 0,
      revenue: 0,
    };
    prevProd.soldCount += 1;
    prevProd.revenue = Math.round((prevProd.revenue + amt) * 100) / 100;
    productMap.set(p.productId, prevProd);

    const subjKey = (p.subjectCode || p.subjectName || 'GENERAL').toUpperCase();
    const prevSubj = subjectMap.get(subjKey) || {
      subjectCode: subjKey,
      subjectName: p.subjectName || subjKey,
      soldCount: 0,
      revenue: 0,
    };
    prevSubj.soldCount += 1;
    prevSubj.revenue = Math.round((prevSubj.revenue + amt) * 100) / 100;
    subjectMap.set(subjKey, prevSubj);

    const semNum = Number(p.semesterNumber) || 1;
    const prevSem = semMap.get(semNum) || { semesterNumber: semNum, soldCount: 0, revenue: 0 };
    prevSem.soldCount += 1;
    prevSem.revenue = Math.round((prevSem.revenue + amt) * 100) / 100;
    semMap.set(semNum, prevSem);
  }

  return {
    totalProductsSold: successful.length,
    totalRevenue,
    totalSuccessfulOrders: successful.length,
    pendingPayments: pending.length,
    failedPayments: failed.length,
    bestSellingProducts: Array.from(productMap.values())
      .sort((a, b) => b.soldCount - a.soldCount || b.revenue - a.revenue)
      .slice(0, 10),
    subjectWiseSales: Array.from(subjectMap.values()).sort(
      (a, b) => b.revenue - a.revenue || b.soldCount - a.soldCount
    ),
    semesterWiseSales: Array.from(semMap.values()).sort((a, b) => a.semesterNumber - b.semesterNumber),
    recentPurchases: [...purchases]
      .sort((a, b) => Date.parse(b.purchasedAt || b.updatedAt || '') - Date.parse(a.purchasedAt || a.updatedAt || ''))
      .slice(0, 50),
  };
}

/**
 * Default seed taxonomy (schemes, branches, semesters 1–8) used only to bootstrap
 * an empty store so admin can immediately add subjects and products or edit taxonomy.
 */
export function buildDefaultVtuTaxonomy(nowIso = new Date().toISOString()): {
  schemes: VtuScheme[];
  branches: VtuBranch[];
  semesters: VtuSemester[];
  subjects: VtuSubject[];
} {
  const schemes: VtuScheme[] = [
    {
      id: 'scheme-2022',
      name: '2022 Scheme (CBCS)',
      code: '2022',
      description: 'VTU 2022 Choice Based Credit System curriculum.',
      isEnabled: true,
      displayOrder: 1,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'scheme-2025',
      name: '2025 Scheme',
      code: '2025',
      description: 'VTU 2025 updated engineering curriculum.',
      isEnabled: true,
      displayOrder: 2,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];

  const branches: VtuBranch[] = [
    { id: 'branch-cse', name: 'Computer Science & Engineering', code: 'CSE', isEnabled: true, displayOrder: 1, createdAt: nowIso, updatedAt: nowIso },
    { id: 'branch-aiml', name: 'CSE (AI & ML)', code: 'AIML', isEnabled: true, displayOrder: 2, createdAt: nowIso, updatedAt: nowIso },
    { id: 'branch-ise', name: 'Information Science & Engineering', code: 'ISE', isEnabled: true, displayOrder: 3, createdAt: nowIso, updatedAt: nowIso },
    { id: 'branch-ece', name: 'Electronics & Communication Engineering', code: 'ECE', isEnabled: true, displayOrder: 4, createdAt: nowIso, updatedAt: nowIso },
    { id: 'branch-eee', name: 'Electrical & Electronics Engineering', code: 'EEE', isEnabled: true, displayOrder: 5, createdAt: nowIso, updatedAt: nowIso },
    { id: 'branch-me', name: 'Mechanical Engineering', code: 'ME', isEnabled: true, displayOrder: 6, createdAt: nowIso, updatedAt: nowIso },
    { id: 'branch-cv', name: 'Civil Engineering', code: 'CV', isEnabled: true, displayOrder: 7, createdAt: nowIso, updatedAt: nowIso },
  ];

  const semesters: VtuSemester[] = Array.from({ length: 8 }, (_, i) => {
    const num = i + 1;
    const parity = num % 2 === 1 ? 'odd' : 'even';
    const suffix = num === 1 ? 'st' : num === 2 ? 'nd' : num === 3 ? 'rd' : 'th';
    return {
      id: `sem-${num}`,
      number: num,
      label: `${num}${suffix} Semester (${parity === 'odd' ? 'Odd' : 'Even'})`,
      parity,
      isEnabled: true,
      displayOrder: num,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  });

  return { schemes, branches, semesters, subjects: [] };
}

export function validateVtuProductDraft(input: Partial<VtuProduct>): string | null {
  if (!input.title || !input.title.trim()) return 'Product title is required.';
  if (!input.category || !['important_questions', 'passing_package', 'backlog_preparation'].includes(input.category)) {
    return 'Select a valid VTU product category.';
  }
  if (!input.schemeId?.trim()) return 'Select a VTU scheme.';
  if (!input.branchId?.trim()) return 'Select an engineering branch.';
  const sem = Number(input.semesterNumber);
  if (!Number.isInteger(sem) || sem < 1 || sem > 8) return 'Semester must be between 1 and 8.';
  if (!input.subjectName?.trim() && input.scope !== 'semester') return 'Subject name is required.';
  if (!input.subjectCode?.trim() && input.scope !== 'semester') return 'Subject code is required.';
  const orig = Number(input.originalPrice);
  const sell = Number(input.sellingPrice);
  if (!Number.isFinite(orig) || orig < 0) return 'Original price must be a non-negative number.';
  if (!Number.isFinite(sell) || sell < 0) return 'Selling price must be a non-negative number.';
  if (sell > orig) return 'Selling price cannot exceed original price.';
  if (input.thumbnailUrl && input.thumbnailUrl.trim() && !/^https?:\/\//i.test(input.thumbnailUrl.trim())) {
    return 'Thumbnail URL must start with http:// or https://.';
  }
  if (input.previewPdfUrl && input.previewPdfUrl.trim() && !/^https?:\/\//i.test(input.previewPdfUrl.trim())) {
    return 'Preview PDF URL must start with http:// or https://.';
  }
  if (input.deliveryUrl && input.deliveryUrl.trim() && !/^https?:\/\//i.test(input.deliveryUrl.trim())) {
    return 'Secure PDF / Google Drive delivery URL must start with http:// or https://.';
  }
  return null;
}
