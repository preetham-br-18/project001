import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildGoogleDriveAccessUrl,
  buildGoogleDrivePreviewUrl,
  extractGoogleDriveFileId,
  isValidCustomerEmail,
  parseGoogleDriveProductUrl,
  sanitizeProductSlug,
} from './googleDriveUtils';
import {
  applyProductStatusFlags,
  isProductAvailableForPurchase,
  validateProductDraft,
} from './pricingUtils';
import { determineRazorpayPaymentOutcome } from './razorpayUtils';
import { canUserAccessPurchaseDeliverable } from './storeAssetSecurity';
import { PaidProduct } from '../types';

function makeStoreProduct(overrides: Partial<PaidProduct> = {}): PaidProduct {
  return {
    id: 'prod-drive-1',
    slug: 'system-design-playbook',
    name: 'System Design Playbook',
    description: 'Comprehensive guide to scalable architectures.',
    fullDetails: 'Covers caching, sharding, queues, and consensus.',
    category: 'Interview Preparation',
    catalogScope: 'store',
    productType: 'ebook',
    status: 'published',
    googleDriveUrl: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/view?usp=sharing',
    googleDriveFileId: '1AbCdEfGhIjKlMnOpQrStUvWxYz123456',
    hasGoogleDriveDelivery: true,
    originalPrice: 999,
    sellingPrice: 499,
    discountPercentage: 50,
    features: ['300+ Diagrams'],
    accessDuration: 'Lifetime',
    currency: 'INR',
    isActive: true,
    isVisible: true,
    isFeatured: false,
    displayOrder: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('VirIntern Store Google Drive Download URL Delivery', () => {
  it('1. parses valid Google Drive sharing URLs, rejects invalid URLs, and gates Store publishing on Drive URL', () => {
    const fileUrl =
      'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/view?usp=sharing';
    const parsedFile = parseGoogleDriveProductUrl(fileUrl);
    assert.equal(parsedFile.ok, true);
    if (parsedFile.ok) {
      assert.equal(parsedFile.fileId, '1AbCdEfGhIjKlMnOpQrStUvWxYz123456');
      assert.equal(parsedFile.isFolder, false);
      assert.equal(
        parsedFile.accessUrl,
        'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/view'
      );
      assert.equal(
        parsedFile.previewUrl,
        'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/preview'
      );
    }

    const folderExtracted = extractGoogleDriveFileId(
      'https://drive.google.com/drive/folders/1FolderIdAbCdEfGhIjKlMnOp9876?usp=drive_link'
    );
    assert.equal(folderExtracted.isFolder, true);
    assert.equal(folderExtracted.fileId, '1FolderIdAbCdEfGhIjKlMnOp9876');
    assert.equal(
      buildGoogleDriveAccessUrl('1FolderIdAbCdEfGhIjKlMnOp9876', { isFolder: true }),
      'https://drive.google.com/drive/folders/1FolderIdAbCdEfGhIjKlMnOp9876'
    );
    assert.equal(
      buildGoogleDrivePreviewUrl('1FolderIdAbCdEfGhIjKlMnOp9876', { isFolder: true }),
      'https://drive.google.com/drive/folders/1FolderIdAbCdEfGhIjKlMnOp9876'
    );

    const openExtracted = extractGoogleDriveFileId(
      'https://drive.google.com/open?id=1OpenIdAbCdEfGhIjKlMnOpQrSt'
    );
    assert.equal(openExtracted.fileId, '1OpenIdAbCdEfGhIjKlMnOpQrSt');

    const docsExtracted = extractGoogleDriveFileId(
      'https://docs.google.com/document/d/1DocsIdAbCdEfGhIjKlMnOpQrSt/edit'
    );
    assert.equal(docsExtracted.fileId, '1DocsIdAbCdEfGhIjKlMnOpQrSt');

    // Reject HTTP & non-Drive URLs
    assert.equal(parseGoogleDriveProductUrl('http://drive.google.com/file/d/123456789012/view').ok, false);
    assert.equal(parseGoogleDriveProductUrl('https://dropbox.com/s/123456789012/book.pdf').ok, false);
    assert.equal(parseGoogleDriveProductUrl('https://drive.google.com/drive/my-drive').ok, false);

    // Slug & email validation
    assert.equal(sanitizeProductSlug('', '1000+ Interview Questions & Answers!'), '1000-interview-questions-answers');
    assert.equal(isValidCustomerEmail('student@gmail.com'), true);
    assert.equal(isValidCustomerEmail('not-an-email'), false);

    // Draft vs Published validation: draft can omit Drive URL, published Store product requires Google Drive Download URL
    const draftProduct = makeStoreProduct({
      ...applyProductStatusFlags('draft'),
      googleDriveUrl: '',
      googleDriveFileId: '',
    });
    assert.equal(validateProductDraft(draftProduct), null);

    const publishedWithoutDrive = makeStoreProduct({
      ...applyProductStatusFlags('published'),
      googleDriveUrl: '',
      googleDriveFileId: '',
    });
    assert.ok(validateProductDraft(publishedWithoutDrive)?.includes('Google Drive Download URL'));
  });

  it('2. blocks draft and unpublished products from customer catalog & checkout', () => {
    const published = makeStoreProduct(applyProductStatusFlags('published'));
    const draft = makeStoreProduct(applyProductStatusFlags('draft'));
    const unpublished = makeStoreProduct(applyProductStatusFlags('unpublished'));
    const deleted = makeStoreProduct({ ...applyProductStatusFlags('published'), isDeleted: true });

    assert.equal(isProductAvailableForPurchase(published), true);
    assert.equal(isProductAvailableForPurchase(draft), false);
    assert.equal(isProductAvailableForPurchase(unpublished), false);
    assert.equal(isProductAvailableForPurchase(deleted), false);
  });

  it('3. never unlocks Google Drive download link for pending, failed, cancelled, or refunded payments', () => {
    const pendingOutcome = determineRazorpayPaymentOutcome(
      { order_id: 'order_rzp_1', status: 'created', currency: 'INR', amount: 49900 },
      'order_rzp_1',
      49900
    );
    assert.equal(pendingOutcome.outcome, 'pending');

    const cancelledOutcome = determineRazorpayPaymentOutcome(
      {
        id: 'pay_rzp_fail1',
        order_id: 'order_rzp_1',
        status: 'failed',
        error_description: 'Payment cancelled by customer',
        currency: 'INR',
        amount: 49900,
      },
      'order_rzp_1',
      49900
    );
    assert.equal(cancelledOutcome.outcome, 'failed');

    const amountMismatchOutcome = determineRazorpayPaymentOutcome(
      {
        id: 'pay_rzp_fail2',
        order_id: 'order_rzp_1',
        status: 'captured',
        currency: 'INR',
        amount: 100,
      },
      'order_rzp_1',
      49900
    );
    assert.equal(amountMismatchOutcome.outcome, 'failed');

    // Deliverable access gate strictly requires status=successful & accessStatus=granted
    assert.equal(
      canUserAccessPurchaseDeliverable(
        { userId: 'student-1', status: 'pending', accessStatus: 'none' },
        'student-1',
        false
      ).allowed,
      false
    );
    assert.equal(
      canUserAccessPurchaseDeliverable(
        { userId: 'student-1', status: 'failed', accessStatus: 'none' },
        'student-1',
        false
      ).allowed,
      false
    );
    assert.equal(
      canUserAccessPurchaseDeliverable(
        { userId: 'student-1', status: 'refunded', accessStatus: 'revoked' },
        'student-1',
        false
      ).allowed,
      false
    );
    assert.equal(
      canUserAccessPurchaseDeliverable(
        { userId: 'student-1', status: 'successful', accessStatus: 'revoked' },
        'student-1',
        false
      ).allowed,
      false
    );
  });

  it('4. grants download access strictly to verified buyer or authorized admin after successful Razorpay payment', () => {
    const paidOutcome = determineRazorpayPaymentOutcome(
      {
        id: 'pay_rzp_999',
        order_id: 'order_rzp_1',
        status: 'captured',
        currency: 'INR',
        amount: 49900,
      },
      'order_rzp_1',
      49900
    );
    assert.equal(paidOutcome.outcome, 'paid');

    assert.equal(
      canUserAccessPurchaseDeliverable(
        { userId: 'buyer-uid-1', status: 'successful', accessStatus: 'granted' },
        'buyer-uid-1',
        false
      ).allowed,
      true
    );

    assert.equal(
      canUserAccessPurchaseDeliverable(
        { userId: 'buyer-uid-1', status: 'successful', accessStatus: 'granted' },
        'attacker-uid-2',
        false
      ).allowed,
      false
    );

    assert.equal(
      canUserAccessPurchaseDeliverable(
        { userId: 'buyer-uid-1', status: 'successful', accessStatus: 'granted' },
        'admin-uid',
        true
      ).allowed,
      true
    );
  });

  it('5. confirms Google Drive API / Service Account dependencies are completely removed from codebase', () => {
    const rootDir = process.cwd();
    assert.equal(fs.existsSync(path.join(rootDir, 'src/utils/googleDriveServer.ts')), false);

    const envExample = fs.readFileSync(path.join(rootDir, '.env.example'), 'utf8');
    assert.equal(envExample.includes('GOOGLE_DRIVE_SERVICE_ACCOUNT_EMAIL'), false);
    assert.equal(envExample.includes('GOOGLE_DRIVE_PRIVATE_KEY'), false);
    assert.equal(envExample.includes('GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON'), false);

    const serverCode = fs.readFileSync(path.join(rootDir, 'server.ts'), 'utf8');
    assert.equal(serverCode.includes('googleDriveServer'), false);
    assert.equal(serverCode.includes('GOOGLE_DRIVE_SERVICE_ACCOUNT'), false);
    assert.equal(serverCode.includes('/api/admin/store/drive-status'), false);
    assert.equal(serverCode.includes('/drive-access'), false);
  });
});
