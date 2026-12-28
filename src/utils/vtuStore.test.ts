import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { VtuProduct, VtuPurchase } from '../types.ts';
import {
  buildDefaultVtuTaxonomy,
  computeVtuDiscountPercent,
  computeVtuSalesAnalytics,
  filterAndSortVtuProducts,
  isVtuProductVisibleToStudents,
  resolveVtuProductState,
  sanitizePublicVtuProduct,
  validateVtuProductDraft,
} from './vtuStoreUtils.ts';
import { createVtuAccessToken, verifyVtuAccessToken } from '../server/vtuStoreRoutes.ts';

function makeSampleProduct(overrides: Partial<VtuProduct> = {}): VtuProduct {
  return {
    id: 'vtu-prod-1',
    title: 'BCS401 ADA Important Questions',
    description: 'Module-wise exam questions and repeated question analysis.',
    category: 'important_questions',
    productType: 'important_questions',
    scope: 'subject',
    schemeId: 'scheme-2022',
    schemeCode: '2022',
    branchId: 'branch-cse',
    branchCode: 'CSE',
    branchName: 'Computer Science & Engineering',
    semesterNumber: 4,
    subjectId: 'sub-bcs401',
    subjectName: 'Analysis & Design of Algorithms',
    subjectCode: 'BCS401',
    originalPrice: 199,
    sellingPrice: 99,
    discountPercentage: 50,
    currency: 'INR',
    deliveryUrl: 'https://drive.google.com/file/d/SECRET_PRIVATE_ID/view',
    hasDeliveryConfigured: true,
    contents: ['Module 1–5 important questions'],
    includesAnswers: true,
    includesDiagrams: false,
    includesNumericals: true,
    includesRepeatedAnalysis: true,
    includesPreparationStrategy: false,
    includesQuickRevision: true,
    isActive: true,
    isVisible: true,
    isArchived: false,
    status: 'published',
    displayOrder: 1,
    createdAt: '2026-01-10T10:00:00.000Z',
    updatedAt: '2026-01-10T10:00:00.000Z',
    ...overrides,
  };
}

test('resolveVtuProductState keeps toggle transitions canonical and deterministic', () => {
  assert.deepEqual(resolveVtuProductState({ isActive: true, isVisible: true }), {
    isActive: true,
    isVisible: true,
    status: 'published',
    isArchived: false,
  });

  // Active but hidden stays unpublished (never snaps back to published)
  assert.deepEqual(resolveVtuProductState({ isActive: true, isVisible: false }), {
    isActive: true,
    isVisible: false,
    status: 'unpublished',
    isArchived: false,
  });

  // Disabled forces hidden and draft
  assert.deepEqual(resolveVtuProductState({ isActive: false, isVisible: true }), {
    isActive: false,
    isVisible: false,
    status: 'draft',
    isArchived: false,
  });

  // Archived forces disabled, hidden, draft
  assert.deepEqual(resolveVtuProductState({ isActive: true, isVisible: true, isArchived: true }), {
    isActive: false,
    isVisible: false,
    status: 'draft',
    isArchived: true,
  });
});

test('sanitizePublicVtuProduct strictly strips private deliveryUrl while preserving configured flag', () => {
  const pub = sanitizePublicVtuProduct(makeSampleProduct());
  assert.equal('deliveryUrl' in pub, false);
  assert.equal(pub.hasDeliveryConfigured, true);
  assert.equal(isVtuProductVisibleToStudents(pub), true);
  assert.equal(isVtuProductVisibleToStudents({ ...pub, isActive: false }), false);
  assert.equal(isVtuProductVisibleToStudents({ ...pub, isVisible: false }), false);
  assert.equal(isVtuProductVisibleToStudents({ ...pub, status: 'draft' }), false);
  assert.equal(isVtuProductVisibleToStudents({ ...pub, isArchived: true }), false);
});

test('createVtuAccessToken and verifyVtuAccessToken validate signature and reject tampering/expiry', () => {
  const issued = createVtuAccessToken(
    { purchaseId: 'vp-123', productId: 'vtu-prod-1', userId: 'uid-abc' },
    300
  );
  const ok = verifyVtuAccessToken(issued.token);
  assert.equal(ok.valid, true);
  assert.equal(ok.purchaseId, 'vp-123');
  assert.equal(ok.productId, 'vtu-prod-1');
  assert.equal(ok.userId, 'uid-abc');

  // Tamper signature
  const tampered = `${issued.token}x`;
  assert.equal(verifyVtuAccessToken(tampered).valid, false);

  // Tamper payload
  const [, sig] = issued.token.split('.');
  const fakeBody = Buffer.from(
    JSON.stringify({ purchaseId: 'vp-999', productId: 'vtu-prod-1', userId: 'uid-evil', exp: Math.floor(Date.now() / 1000) + 600 })
  ).toString('base64url');
  assert.equal(verifyVtuAccessToken(`${fakeBody}.${sig}`).valid, false);

  // Expired token
  const expired = createVtuAccessToken(
    { purchaseId: 'vp-123', productId: 'vtu-prod-1', userId: 'uid-abc' },
    -10
  );
  assert.equal(verifyVtuAccessToken(expired.token).valid, false);
});

test('filterAndSortVtuProducts supports cascading scheme/branch/semester/subject/category/price/search/sort', () => {
  const products: VtuProduct[] = [
    makeSampleProduct({ id: 'p1', title: 'BCS401 ADA Pack', category: 'important_questions', schemeId: 'scheme-2022', branchId: 'branch-cse', semesterNumber: 4, subjectCode: 'BCS401', subjectName: 'Algorithms', sellingPrice: 99, displayOrder: 2, createdAt: '2026-01-01T00:00:00.000Z' }),
    makeSampleProduct({ id: 'p2', title: 'BEC302 DSD Pack', category: 'passing_package', schemeId: 'scheme-2022', branchId: 'branch-ece', semesterNumber: 3, subjectCode: 'BEC302', subjectName: 'Digital System Design', sellingPrice: 149, displayOrder: 1, createdAt: '2026-02-01T00:00:00.000Z' }),
    makeSampleProduct({ id: 'p3', title: 'BCS405 Discrete Math Pack', category: 'backlog_preparation', schemeId: 'scheme-2025', branchId: 'branch-cse', semesterNumber: 4, subjectCode: 'BCS405', subjectName: 'Discrete Math', sellingPrice: 79, displayOrder: 3, createdAt: '2026-03-01T00:00:00.000Z' }),
    makeSampleProduct({ id: 'p4', title: 'Hidden Pack', category: 'important_questions', isVisible: false, status: 'unpublished' }),
  ];

  assert.equal(filterAndSortVtuProducts(products, {}).length, 3);
  assert.deepEqual(
    filterAndSortVtuProducts(products, { category: 'backlog_preparation' }).map((p) => p.id),
    ['p3']
  );
  assert.deepEqual(
    filterAndSortVtuProducts(products, { schemeId: 'scheme-2022', branchId: 'branch-cse' }).map((p) => p.id),
    ['p1']
  );
  assert.deepEqual(
    filterAndSortVtuProducts(products, { semesterNumber: 3 }).map((p) => p.id),
    ['p2']
  );
  assert.deepEqual(
    filterAndSortVtuProducts(products, { maxPrice: 99, sortBy: 'price_asc' }).map((p) => p.id),
    ['p3', 'p1']
  );
  assert.deepEqual(
    filterAndSortVtuProducts(products, { searchQuery: 'bcs401' }).map((p) => p.id),
    ['p1']
  );
  assert.deepEqual(
    filterAndSortVtuProducts(products, { sortBy: 'newest' }).map((p) => p.id),
    ['p3', 'p2', 'p1']
  );
  assert.deepEqual(
    filterAndSortVtuProducts(products, { sortBy: 'price_desc' }).map((p) => p.id),
    ['p2', 'p1', 'p3']
  );
});

test('computeVtuSalesAnalytics accurately counts successful/pending/failed, revenue, subject and semester totals', () => {
  const base: Omit<VtuPurchase, 'id' | 'paymentStatus' | 'accessStatus' | 'finalAmount' | 'subjectCode' | 'subjectName' | 'semesterNumber' | 'productId' | 'productTitle'> = {
    orderId: 'vo-1',
    userId: 'u1',
    userEmail: 'student@example.com',
    userName: 'Test Student',
    category: 'important_questions',
    schemeCode: '2022',
    branchCode: 'CSE',
    branchName: 'Computer Science & Engineering',
    originalPrice: 199,
    currency: 'INR',
    purchasedAt: '2026-04-01T10:00:00.000Z',
    updatedAt: '2026-04-01T10:00:00.000Z',
  };

  const purchases: VtuPurchase[] = [
    { ...base, id: '1', productId: 'p1', productTitle: 'ADA Pack', subjectCode: 'BCS401', subjectName: 'ADA', semesterNumber: 4, finalAmount: 99, paymentStatus: 'successful', accessStatus: 'granted' },
    { ...base, id: '2', productId: 'p1', productTitle: 'ADA Pack', subjectCode: 'BCS401', subjectName: 'ADA', semesterNumber: 4, finalAmount: 99, paymentStatus: 'successful', accessStatus: 'granted' },
    { ...base, id: '3', productId: 'p2', productTitle: 'DSD Pack', subjectCode: 'BEC302', subjectName: 'DSD', semesterNumber: 3, finalAmount: 149, paymentStatus: 'successful', accessStatus: 'granted' },
    { ...base, id: '4', productId: 'p2', productTitle: 'DSD Pack', subjectCode: 'BEC302', subjectName: 'DSD', semesterNumber: 3, finalAmount: 149, paymentStatus: 'pending', accessStatus: 'locked' },
    { ...base, id: '5', productId: 'p3', productTitle: 'Math Pack', subjectCode: 'BCS301', subjectName: 'Math', semesterNumber: 3, finalAmount: 79, paymentStatus: 'failed', accessStatus: 'locked' },
  ];

  const stats = computeVtuSalesAnalytics(purchases);
  assert.equal(stats.totalProductsSold, 3);
  assert.equal(stats.totalSuccessfulOrders, 3);
  assert.equal(stats.pendingPayments, 1);
  assert.equal(stats.failedPayments, 1);
  assert.equal(stats.totalRevenue, 347);
  assert.equal(stats.bestSellingProducts[0].productId, 'p1');
  assert.equal(stats.bestSellingProducts[0].soldCount, 2);
  assert.equal(stats.subjectWiseSales.find((s) => s.subjectCode === 'BCS401')?.revenue, 198);
  assert.equal(stats.semesterWiseSales.find((s) => s.semesterNumber === 4)?.soldCount, 2);
});

test('validateVtuProductDraft and taxonomy seed enforce business rules', () => {
  const tax = buildDefaultVtuTaxonomy();
  assert.equal(tax.schemes.length >= 2, true);
  assert.equal(tax.branches.length >= 7, true);
  assert.equal(tax.semesters.length, 8);
  assert.equal(computeVtuDiscountPercent(200, 100), 50);

  assert.equal(validateVtuProductDraft(makeSampleProduct()), null);
  assert.match(
    validateVtuProductDraft(makeSampleProduct({ originalPrice: 100, sellingPrice: 150 })) || '',
    /Selling price cannot exceed/i
  );
  assert.match(
    validateVtuProductDraft(makeSampleProduct({ deliveryUrl: 'ftp://invalid.example.com' })) || '',
    /https:\/\//i
  );
  assert.match(
    validateVtuProductDraft(makeSampleProduct({ semesterNumber: 9 })) || '',
    /1 and 8/i
  );
});

test('firestore.rules contains balanced braces and all 8 vtu_* collections with secret isolation', () => {
  const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
  const content = fs.readFileSync(rulesPath, 'utf8');

  // Verify brace balance
  let depth = 0;
  for (const ch of content) {
    if (ch === '{') depth++;
    if (ch === '}') depth--;
    assert.equal(depth >= 0, true, 'Unexpected closing brace in firestore.rules');
  }
  assert.equal(depth, 0, 'Unbalanced braces in firestore.rules');

  for (const col of [
    'vtu_schemes',
    'vtu_branches',
    'vtu_semesters',
    'vtu_subjects',
    'vtu_products',
    'vtu_product_secrets',
    'vtu_orders',
    'vtu_purchases',
  ]) {
    assert.equal(
      content.includes(`match /${col}/`),
      true,
      `Missing Firestore rules for ${col}`
    );
  }
  assert.equal(content.includes("!('deliveryUrl' in incoming())"), true);
});
