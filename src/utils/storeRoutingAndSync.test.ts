import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildOfficialStorePath,
  findStoreProductBySlugOrId,
  parseOfficialRoute,
  resolveStoreProductSlug,
} from './storeRouting';
import {
  decodeFirestoreDocument,
  normalizeOfferFromFirestoreDoc,
  normalizePaidProductFromFirestoreDoc,
  normalizePurchaseFromFirestoreDoc,
} from './firestoreRest';
import { isProductAvailableForPurchase, isStoreProduct } from './pricingUtils';
import type { PaidProduct } from '../types';

const sampleStoreProducts: PaidProduct[] = [
  {
    id: 'prod_1000_iq',
    slug: '1000-interview-questions',
    name: '1000+ Interview Questions Playbook',
    description: 'Comprehensive technical interview preparation guide',
    fullDetails: 'Full system design and DSA interview workbook',
    category: 'Interview Preparation',
    catalogScope: 'store',
    thumbnailUrl: 'https://cdn.example.com/interview-cover.png',
    originalPrice: 999,
    sellingPrice: 299,
    discountPercentage: 70,
    features: ['DSA + System Design', 'Google Drive PDF'],
    accessDuration: 'Lifetime',
    currency: 'INR',
    status: 'published',
    published: true,
    isActive: true,
    active: true,
    isVisible: true,
    visibleToStudents: true,
    isFeatured: true,
    displayOrder: 2,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-02T00:00:00.000Z',
  },
  {
    id: 'prod_resume_kit',
    slug: '',
    name: 'ATS Engineering Resume Kit',
    description: 'Editable engineering resume templates',
    fullDetails: 'Templates and bullet formulas',
    category: 'Resume & Career Kit',
    catalogScope: 'store',
    originalPrice: 499,
    sellingPrice: 149,
    discountPercentage: 70,
    features: ['ATS Ready'],
    accessDuration: 'Lifetime',
    currency: 'INR',
    status: 'published',
    published: true,
    isActive: true,
    active: true,
    isVisible: true,
    visibleToStudents: true,
    isFeatured: false,
    displayOrder: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-02T00:00:00.000Z',
  },
];

describe('Official VirIntern Store Routing', () => {
  it('parses /store, /store/product/:slug, /product/:slug, and payment return query params cleanly', () => {
    const storeRoot = parseOfficialRoute('/store', '');
    assert.equal(storeRoot.tab, 'store');
    assert.equal(storeRoot.storeSection, 'catalog');
    assert.equal(storeRoot.productSlug, null);

    const officialPdp = parseOfficialRoute('/store/product/1000-interview-questions', '');
    assert.equal(officialPdp.tab, 'store');
    assert.equal(officialPdp.storeSection, 'catalog');
    assert.equal(officialPdp.productSlug, '1000-interview-questions');

    const shortPdp = parseOfficialRoute('/product/1000-interview-questions', '');
    assert.equal(shortPdp.tab, 'store');
    assert.equal(shortPdp.productSlug, '1000-interview-questions');

    const queryPdp = parseOfficialRoute('/', '?tab=store&product=1000-interview-questions');
    assert.equal(queryPdp.tab, 'store');
    assert.equal(queryPdp.productSlug, '1000-interview-questions');

    const cashfreeReturn = parseOfficialRoute(
      '/',
      '?tab=store&payment_status=verify&order_id=VIR_ORDER_123'
    );
    assert.equal(cashfreeReturn.tab, 'store');
    assert.equal(cashfreeReturn.storeSection, 'my-purchases');
    assert.equal(cashfreeReturn.hasPaymentReturn, true);

    assert.equal(
      buildOfficialStorePath({ section: 'catalog', productSlug: '1000-interview-questions' }),
      '/store/product/1000-interview-questions'
    );
    assert.equal(buildOfficialStorePath({ section: 'my-purchases' }), '/store/purchases');
    assert.equal(buildOfficialStorePath({ section: 'retrieve-order' }), '/store/retrieve');
    assert.equal(buildOfficialStorePath(), '/store');
  });

  it('resolves products by explicit slug, derived slug, and document ID', () => {
    assert.equal(
      findStoreProductBySlugOrId(sampleStoreProducts, '1000-interview-questions')?.id,
      'prod_1000_iq'
    );
    assert.equal(
      findStoreProductBySlugOrId(sampleStoreProducts, 'prod_1000_iq')?.id,
      'prod_1000_iq'
    );
    const derivedSlug = resolveStoreProductSlug(sampleStoreProducts[1]);
    assert.equal(derivedSlug, 'ats-engineering-resume-kit');
    assert.equal(
      findStoreProductBySlugOrId(sampleStoreProducts, derivedSlug)?.id,
      'prod_resume_kit'
    );
    assert.equal(findStoreProductBySlugOrId(sampleStoreProducts, 'nonexistent-item'), null);
  });
});

describe('Firestore REST PaidProduct, Offer & Purchase Sync Decoders', () => {
  it('decodes Firestore paidProducts document fields including image, prices, category, displayOrder, and Google Drive URL', () => {
    const product = normalizePaidProductFromFirestoreDoc({
      name: 'projects/virintern-a327c/databases/(default)/documents/paidProducts/prod-dsa-guide',
      createTime: '2026-12-01T10:00:00.000Z',
      updateTime: '2026-12-10T11:30:00.000Z',
      fields: {
        name: { stringValue: 'System Design & DSA Handbook' },
        slug: { stringValue: 'system-design-dsa-handbook' },
        description: { stringValue: 'Real engineering interview handbook' },
        category: { stringValue: 'Interview Preparation' },
        catalogScope: { stringValue: 'store' },
        thumbnailUrl: { stringValue: 'https://images.example.com/dsa-cover.jpg' },
        originalPrice: { integerValue: '999' },
        sellingPrice: { doubleValue: 249 },
        displayOrder: { integerValue: '3' },
        status: { stringValue: 'published' },
        published: { booleanValue: true },
        isActive: { booleanValue: true },
        active: { booleanValue: true },
        isVisible: { booleanValue: true },
        visibleToStudents: { booleanValue: true },
        googleDriveUrl: {
          stringValue: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view?usp=sharing',
        },
        features: {
          arrayValue: {
            values: [{ stringValue: 'Case Studies' }, { stringValue: 'PDF Guide' }],
          },
        },
      },
    });

    assert.ok(product);
    assert.equal(product.id, 'prod-dsa-guide');
    assert.equal(product.slug, 'system-design-dsa-handbook');
    assert.equal(product.thumbnailUrl, 'https://images.example.com/dsa-cover.jpg');
    assert.equal(product.originalPrice, 999);
    assert.equal(product.sellingPrice, 249);
    assert.equal(product.displayOrder, 3);
    assert.equal(product.googleDriveFileId, '1AbCdEfGhIjKlMnOpQrStUvWxYz');
    assert.equal(product.hasGoogleDriveDelivery, true);
    assert.equal(isStoreProduct(product), true);
    assert.equal(isProductAvailableForPurchase(product), true);
  });

  it('keeps draft or inactive Firestore products hidden from public Store visibility', () => {
    const draftProduct = normalizePaidProductFromFirestoreDoc({
      name: 'projects/virintern-a327c/databases/(default)/documents/paidProducts/prod-draft',
      fields: {
        name: { stringValue: 'Upcoming Draft Guide' },
        category: { stringValue: 'Ebooks & Guides' },
        catalogScope: { stringValue: 'store' },
        originalPrice: { integerValue: '500' },
        sellingPrice: { integerValue: '199' },
        isActive: { booleanValue: false },
        isVisible: { booleanValue: false },
        published: { booleanValue: false },
        status: { stringValue: 'draft' },
      },
    });

    assert.ok(draftProduct);
    assert.equal(isProductAvailableForPurchase(draftProduct), false);
  });

  it('decodes Firestore offers and purchases accurately', () => {
    const offer = normalizeOfferFromFirestoreDoc({
      name: 'projects/virintern-a327c/databases/(default)/documents/offers/offer-launch',
      fields: {
        title: { stringValue: 'Launch Offer' },
        discountType: { stringValue: 'percentage' },
        discountValue: { integerValue: 25 },
        couponCode: { stringValue: 'launch25' },
        isActive: { booleanValue: true },
        validFrom: { stringValue: '2026-01-01' },
        validTo: { stringValue: '2026-12-31' },
      },
    });
    assert.ok(offer);
    assert.equal(offer.couponCode, 'LAUNCH25');
    assert.equal(offer.discountValue, 25);

    const purchase = normalizePurchaseFromFirestoreDoc({
      name: 'projects/virintern-a327c/databases/(default)/documents/purchases/pur-1',
      fields: {
        orderId: { stringValue: 'VIR_ORD_1' },
        userId: { stringValue: 'uid_student_1' },
        userEmail: { stringValue: 'Student@Example.com' },
        productId: { stringValue: 'prod-dsa-guide' },
        productName: { stringValue: 'System Design Handbook' },
        status: { stringValue: 'successful' },
        accessStatus: { stringValue: 'granted' },
        finalAmount: { integerValue: 249 },
      },
    });
    assert.ok(purchase);
    assert.equal(purchase.userEmail, 'student@example.com');
    assert.equal(purchase.status, 'successful');
    assert.equal(purchase.accessStatus, 'granted');

    const decodedRaw = decodeFirestoreDocument({
      name: 'projects/p/databases/(default)/documents/misc/item1',
      fields: { count: { integerValue: '42' } },
    });
    assert.equal(decodedRaw?.count, 42);
  });

  it('contains zero external redirects to virinternstore.vercel.app across application code', () => {
    const repoRoot = path.resolve(import.meta.dirname, '..', '..');
    const filesToCheck: string[] = [
      path.join(repoRoot, 'server.ts'),
      path.join(repoRoot, 'index.html'),
    ];
    const walkSrc = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walkSrc(full);
        } else if (/\.(ts|tsx|js|jsx|html)$/i.test(entry.name) && !entry.name.endsWith('.test.ts')) {
          filesToCheck.push(full);
        }
      }
    };
    walkSrc(path.join(repoRoot, 'src'));

    for (const filePath of filesToCheck) {
      const content = fs.readFileSync(filePath, 'utf8');
      assert.equal(
        /virinternstore\.vercel\.app/i.test(content),
        false,
        `Unexpected external store URL found in ${filePath}`
      );
    }
  });
});
