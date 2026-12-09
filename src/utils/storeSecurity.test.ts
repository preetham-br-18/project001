import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  buildDynamicStoreSections,
  isStoreProduct,
} from './pricingUtils';
import {
  canUserAccessPurchaseDeliverable,
  MAX_STORE_ASSET_BYTES,
  resolveContainedAssetPath,
  sanitizeUploadFileName,
  validateStoreAssetUpload,
} from './storeAssetSecurity';
import { PaidProduct } from '../types';

function makeProduct(overrides: Partial<PaidProduct>): PaidProduct {
  return {
    id: 'prod-default',
    name: 'Default Product',
    description: 'Description',
    fullDetails: 'Details',
    category: 'Interview Preparation',
    originalPrice: 999,
    sellingPrice: 499,
    discountPercentage: 50,
    features: ['Structured modules'],
    accessDuration: 'Lifetime',
    currency: 'INR',
    isActive: true,
    isVisible: true,
    isFeatured: false,
    displayOrder: 10,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('VirIntern Store Dynamic Showcase & Asset Security', () => {
  it('isolates Career Kit products from Store catalog and renders only non-empty dynamic sections', () => {
    const careerKit = makeProduct({
      id: 'virintern-completion-package',
      category: 'Career Kit',
      catalogScope: 'career_kit',
      isFeatured: true,
    });
    const storeFeatured = makeProduct({
      id: 'dsa-playbook',
      name: 'DSA & System Design Playbook',
      category: 'Interview Preparation',
      catalogScope: 'store',
      isFeatured: true,
      isBestSeller: true,
      displayOrder: 2,
    });
    const storeAi = makeProduct({
      id: 'llm-engineering-kit',
      name: 'Applied LLM Engineering Handbook',
      category: 'AI and Machine Learning',
      catalogScope: 'store',
      isNewArrival: true,
      displayOrder: 1,
    });

    assert.equal(isStoreProduct(careerKit), false);
    assert.equal(isStoreProduct(storeFeatured), true);
    assert.equal(isStoreProduct(storeAi), true);

    const storeItems = [careerKit, storeFeatured, storeAi].filter(isStoreProduct);
    const sections = buildDynamicStoreSections(storeItems);
    const ids = sections.map((s) => s.id);

    assert.deepEqual(ids, [
      'featured',
      'best-sellers',
      'new-arrivals',
      'cat-interview-preparation',
      'cat-ai-and-machine-learning',
    ]);
    // Empty categories like Placement Preparation and Career Development are omitted
    assert.equal(ids.includes('cat-placement-preparation'), false);
    assert.equal(ids.includes('cat-career-development'), false);
    // Ordering respects displayOrder
    assert.equal(sections.find((s) => s.id === 'featured')?.items[0].id, 'dsa-playbook');
    assert.equal(sections.find((s) => s.id === 'new-arrivals')?.items[0].id, 'llm-engineering-kit');
  });

  it('validates uploaded store assets, sanitizes filenames, and rejects SVG XSS vectors and oversized payloads', () => {
    const validPng = validateStoreAssetUpload({
      kind: 'cover',
      fileName: '../../cover art!.png',
      mimeType: 'image/png',
      base64Data: `data:image/png;base64,${Buffer.from('fake-png-bytes').toString('base64')}`,
    });
    assert.equal(validPng.ok, true);
    if (validPng.ok) {
      assert.equal(validPng.fileName, 'cover_art_.png');
      assert.equal(validPng.kind, 'cover');
    }

    const validPdf = validateStoreAssetUpload({
      kind: 'deliverable',
      fileName: 'System Design Workbook.pdf',
      mimeType: 'application/pdf',
      base64Data: Buffer.from('%PDF-1.4\n...').toString('base64'),
    });
    assert.equal(validPdf.ok, true);

    const svgReject = validateStoreAssetUpload({
      kind: 'cover',
      fileName: 'xss.svg',
      mimeType: 'image/svg+xml',
      base64Data: Buffer.from('<svg onload=alert(1)></svg>').toString('base64'),
    });
    assert.equal(svgReject.ok, false);

    const emptyReject = validateStoreAssetUpload({
      kind: 'deliverable',
      fileName: 'empty.pdf',
      mimeType: 'application/pdf',
      base64Data: '',
    });
    assert.equal(emptyReject.ok, false);

    const oversizedBuffer = Buffer.alloc(MAX_STORE_ASSET_BYTES + 8, 65);
    const sizeReject = validateStoreAssetUpload({
      kind: 'deliverable',
      fileName: 'huge.pdf',
      mimeType: 'application/pdf',
      base64Data: oversizedBuffer.toString('base64'),
    });
    assert.equal(sizeReject.ok, false);

    assert.equal(sanitizeUploadFileName('../../../etc/passwd'), 'passwd');
  });

  it('prevents path traversal when resolving stored asset paths on disk', () => {
    const rootDir = path.resolve('/tmp/virintern-store-assets');
    assert.equal(resolveContainedAssetPath(rootDir, '..'), null);
    assert.equal(resolveContainedAssetPath(rootDir, '.'), null);
    const safeResolved = resolveContainedAssetPath(rootDir, 'dlv_12345_abc.pdf');
    assert.ok(safeResolved && safeResolved.startsWith(rootDir + path.sep));
    const neutralized = resolveContainedAssetPath(rootDir, '../../etc/passwd');
    assert.ok(neutralized && neutralized.startsWith(rootDir + path.sep));
  });

  it('enforces verified-purchase ownership before granting reader or download access', () => {
    const grantedPurchase = {
      userId: 'student_1',
      status: 'successful',
      accessStatus: 'granted',
    };
    const pendingPurchase = {
      userId: 'student_1',
      status: 'pending',
      accessStatus: 'none',
    };
    const revokedPurchase = {
      userId: 'student_1',
      status: 'refunded',
      accessStatus: 'revoked',
    };

    assert.equal(canUserAccessPurchaseDeliverable(null, 'student_1', false).allowed, false);
    assert.equal(canUserAccessPurchaseDeliverable(grantedPurchase, null, false).allowed, false);
    assert.equal(
      canUserAccessPurchaseDeliverable(grantedPurchase, 'other_student', false).allowed,
      false
    );
    assert.equal(canUserAccessPurchaseDeliverable(pendingPurchase, 'student_1', false).allowed, false);
    assert.equal(canUserAccessPurchaseDeliverable(revokedPurchase, 'student_1', false).allowed, false);

    assert.equal(canUserAccessPurchaseDeliverable(grantedPurchase, 'student_1', false).allowed, true);
    assert.equal(canUserAccessPurchaseDeliverable(pendingPurchase, 'admin_uid', true).allowed, true);
  });
});
