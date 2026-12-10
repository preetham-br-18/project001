import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {
  applyProductStatusFlags,
  deriveProductStatus,
  validateProductDraftFields,
} from './pricingUtils';
import {
  validateClientStoreFile,
  STORE_ASSET_LIMITS_BYTES,
} from './storeUploadValidation';
import {
  canUserAccessPurchaseDeliverable,
  collectAssetIdsFromProduct,
  isAssetReferencedByPurchases,
  validateBinaryAssetPayload,
} from './storeAssetSecurity';
import {
  StoreStorageAdapter,
  buildStoreMetaObjectKey,
  buildSupabaseAuthHeaders,
  getSupabaseConfig,
  resolveStorageStatus,
} from './storageProvider';
import { determineCashfreeOrderOutcome } from './cashfreeUtils';
import type { PaidProduct } from '../types';

function makeStoreDraft(overrides: Partial<PaidProduct> = {}): Partial<PaidProduct> {
  return {
    id: 'sys-design-guide',
    name: 'System Design Interview Guide',
    category: 'Interview Preparation',
    catalogScope: 'store',
    productType: 'ebook',
    description: 'Complete guide for backend system design interviews.',
    sellingPrice: 299,
    originalPrice: 299,
    status: 'draft',
    version: '1.0',
    ...overrides,
  };
}

describe('VirIntern Store Admin Workflow, Upload Reliability & Storage Layer', () => {
  it('supports draft/unpublished/published lifecycle, optional originalPrice, and blocks publishing Store products without verified deliverable', () => {
    // Draft allowed without file and with optional originalPrice omitted
    const draftNoPriceOrFile = makeStoreDraft({
      originalPrice: undefined,
      status: 'draft',
      digitalFileId: '',
    });
    const draftErrors = validateProductDraftFields(draftNoPriceOrFile);
    assert.equal(Object.keys(draftErrors).length, 0);

    // Publishing Store product WITHOUT digitalFileId is blocked with field error
    const publishMissingFile = makeStoreDraft({
      status: 'published',
      digitalFileId: '',
    });
    const missingFileErrors = validateProductDraftFields(publishMissingFile);
    assert.ok(missingFileErrors.digitalFileId);
    assert.match(missingFileErrors.digitalFileId!, /verified downloadable digital file/i);

    // Publishing Store product with failed upload is blocked
    const publishFailedUpload = makeStoreDraft({
      status: 'published',
      digitalFileId: 'dlv_123',
      uploadStatus: 'failed',
    });
    const failedErr = validateProductDraftFields(publishFailedUpload);
    assert.match(failedErr.digitalFileId || '', /upload failed/i);

    // Publishing succeeds once verified deliverable is attached
    const publishReady = makeStoreDraft({
      status: 'published',
      digitalFileId: 'dlv_123456',
      uploadStatus: 'ready',
    });
    assert.equal(Object.keys(validateProductDraftFields(publishReady)).length, 0);

    // Flag synchronization
    assert.deepEqual(applyProductStatusFlags('draft'), {
      status: 'draft',
      isActive: false,
      isVisible: false,
    });
    assert.deepEqual(applyProductStatusFlags('unpublished'), {
      status: 'unpublished',
      isActive: true,
      isVisible: false,
    });
    assert.deepEqual(applyProductStatusFlags('published'), {
      status: 'published',
      isActive: true,
      isVisible: true,
    });
    assert.equal(deriveProductStatus({ isActive: false, isVisible: false }), 'draft');
    assert.equal(deriveProductStatus({ isActive: true, isVisible: false }), 'unpublished');
    assert.equal(deriveProductStatus({ isActive: true, isVisible: true }), 'published');
  });

  it('validates client and binary payloads and rejects spoofed PDFs, executables, XSS, and oversized files', () => {
    // Valid PDF
    const okClientPdf = validateClientStoreFile(
      { name: 'handbook.pdf', size: 1024 * 500, type: 'application/pdf' },
      'deliverable'
    );
    assert.equal(okClientPdf.ok, true);

    // Blocked executable extension
    const badExt = validateClientStoreFile(
      { name: 'installer.exe', size: 2048, type: 'application/octet-stream' },
      'deliverable'
    );
    assert.equal(badExt.ok, false);

    // Blocked oversized cover
    const hugeCover = validateClientStoreFile(
      { name: 'cover.png', size: STORE_ASSET_LIMITS_BYTES.cover + 100, type: 'image/png' },
      'cover'
    );
    assert.equal(hugeCover.ok, false);

    // Spoofed PDF header rejected server-side
    const spoofedPdf = validateBinaryAssetPayload({
      kind: 'deliverable',
      fileName: 'fake.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('MZ\x90\x00This is an EXE disguised as PDF'),
    });
    assert.equal(spoofedPdf.ok, false);

    // Valid binary PDF accepted
    const validBinaryPdf = validateBinaryAssetPayload({
      kind: 'deliverable',
      fileName: 'real.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n'),
    });
    assert.equal(validBinaryPdf.ok, true);

    // Script inside txt rejected
    const htmlScript = validateBinaryAssetPayload({
      kind: 'preview',
      fileName: 'sample.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('<script>alert(1)</script>'),
    });
    assert.equal(htmlScript.ok, false);
  });

  it('resolves Supabase Storage exclusively for cloud storage, supports modern sb_secret_ headers, and detects missing credentials on serverless', () => {
    const vercelUnconfigured = resolveStorageStatus({
      VERCEL: '1',
      STORE_STORAGE_PROVIDER: 'auto',
    } as NodeJS.ProcessEnv);
    assert.equal(vercelUnconfigured.configured, false);
    assert.equal(vercelUnconfigured.persistent, false);
    assert.match(vercelUnconfigured.warning || '', /Supabase Storage/i);
    assert.ok(!JSON.stringify(vercelUnconfigured).includes('R2_'));

    const supaStatusDefaultBucket = resolveStorageStatus({
      VERCEL: '1',
      STORE_STORAGE_PROVIDER: 'auto',
      SUPABASE_URL: 'https://demo.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_demo_key_never_expose',
    } as NodeJS.ProcessEnv);
    assert.equal(supaStatusDefaultBucket.provider, 'supabase');
    assert.equal(supaStatusDefaultBucket.configured, true);
    assert.equal(supaStatusDefaultBucket.persistent, true);
    assert.equal(supaStatusDefaultBucket.directUploadSupported, true);
    assert.equal(supaStatusDefaultBucket.bucketName, 'VirIntern');
    assert.ok(!JSON.stringify(supaStatusDefaultBucket).includes('sb_secret_demo_key_never_expose'));

    const supaCfg = getSupabaseConfig({
      SUPABASE_URL: 'https://demo.supabase.co/',
      SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_demo_123',
      SUPABASE_STORAGE_BUCKET: 'VirIntern',
    } as NodeJS.ProcessEnv);
    assert.equal(supaCfg.ready, true);
    assert.equal(supaCfg.bucket, 'VirIntern');
    assert.equal(supaCfg.url, 'https://demo.supabase.co');

    // Modern sb_secret_ key uses apikey header only (never Authorization: Bearer)
    const modernHeaders = buildSupabaseAuthHeaders('sb_secret_demo_123');
    assert.equal(modernHeaders.apikey, 'sb_secret_demo_123');
    assert.equal(modernHeaders.Authorization, undefined);

    // Legacy JWT service_role key sends both apikey and Bearer
    const legacyHeaders = buildSupabaseAuthHeaders('eyJhbGci.eyJyb2xlIjoi.sig');
    assert.equal(legacyHeaders.apikey, 'eyJhbGci.eyJyb2xlIjoi.sig');
    assert.equal(legacyHeaders.Authorization, 'Bearer eyJhbGci.eyJyb2xlIjoi.sig');
  });

  it('uploads, verifies via HEAD, creates short-lived signed download URLs, replaces, and deletes in Supabase VirIntern private bucket', async () => {
    const objects = new Map<string, { body: Buffer; mimeType: string }>();
    const receivedAuthHeaders: Array<{ path: string; apikey?: string; authorization?: string }> = [];

    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = reqUrl.pathname;
      receivedAuthHeaders.push({
        path: pathname,
        apikey: typeof req.headers.apikey === 'string' ? req.headers.apikey : undefined,
        authorization: typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined,
      });

      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(Buffer.from(c)));
      req.on('end', () => {
        const bodyBuf = Buffer.concat(chunks);

        if (req.method === 'GET' && pathname === '/storage/v1/bucket/VirIntern') {
          if (req.headers.apikey !== 'sb_secret_test_private_key') {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ message: 'Invalid API key' }));
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ id: 'VirIntern', name: 'VirIntern', public: false }));
          return;
        }

        if (req.method === 'GET' && pathname.startsWith('/storage/v1/bucket/')) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ statusCode: '404', error: 'Bucket not found', message: 'Bucket not found' }));
          return;
        }

        if (req.method === 'POST' && pathname.startsWith('/storage/v1/object/upload/sign/VirIntern/')) {
          if (req.headers.apikey !== 'sb_secret_test_private_key') {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ message: 'Invalid API key' }));
            return;
          }
          const key = decodeURIComponent(pathname.replace('/storage/v1/object/upload/sign/VirIntern/', ''));
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ url: `/object/upload/sign/VirIntern/${key}?token=upload_tok_123` }));
          return;
        }

        if (req.method === 'POST' && pathname.startsWith('/storage/v1/object/sign/VirIntern/')) {
          const key = decodeURIComponent(pathname.replace('/storage/v1/object/sign/VirIntern/', ''));
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ signedURL: `/object/sign/VirIntern/${key}?token=dl_tok_short_120s` }));
          return;
        }

        if (req.method === 'POST' && pathname.startsWith('/storage/v1/object/VirIntern/')) {
          const key = decodeURIComponent(pathname.replace('/storage/v1/object/VirIntern/', ''));
          objects.set(key, {
            body: bodyBuf,
            mimeType: String(req.headers['content-type'] || 'application/octet-stream'),
          });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ Key: `VirIntern/${key}` }));
          return;
        }

        if (req.method === 'GET' && pathname.startsWith('/storage/v1/object/info/authenticated/VirIntern/')) {
          const key = decodeURIComponent(pathname.replace('/storage/v1/object/info/authenticated/VirIntern/', ''));
          const found = objects.get(key);
          if (!found) {
            res.writeHead(404);
            res.end();
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ size: found.body.length, metadata: { size: found.body.length, mimetype: found.mimeType } }));
          return;
        }

        if (req.method === 'GET' && pathname.startsWith('/storage/v1/object/authenticated/VirIntern/')) {
          const key = decodeURIComponent(pathname.replace('/storage/v1/object/authenticated/VirIntern/', ''));
          const found = objects.get(key);
          if (!found) {
            res.writeHead(404);
            res.end();
            return;
          }
          res.writeHead(200, { 'Content-Type': found.mimeType });
          res.end(found.body);
          return;
        }

        if (req.method === 'DELETE' && pathname.startsWith('/storage/v1/object/VirIntern/')) {
          const key = decodeURIComponent(pathname.replace('/storage/v1/object/VirIntern/', ''));
          objects.delete(key);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ message: 'deleted' }));
          return;
        }

        res.writeHead(404);
        res.end();
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const baseUrl = `http://127.0.0.1:${port}`;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'virintern-supa-test-'));

    try {
      const adapter = new StoreStorageAdapter(tmpDir, {
        STORE_STORAGE_PROVIDER: 'supabase',
        SUPABASE_URL: baseUrl,
        SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_test_private_key',
        SUPABASE_STORAGE_BUCKET: 'VirIntern',
      } as NodeJS.ProcessEnv);

      // 1. Verify Supabase connection check succeeds for private VirIntern bucket
      const connOk = await adapter.verifySupabaseConnection();
      assert.equal(connOk.ok, true);
      assert.equal(connOk.bucket, 'VirIntern');
      assert.equal(connOk.isPublic, false);

      // 2. Verify diagnostic failures (missing env, wrong credentials, missing bucket)
      const missingAdapter = new StoreStorageAdapter(tmpDir, {
        STORE_STORAGE_PROVIDER: 'supabase',
      } as NodeJS.ProcessEnv);
      const connMissing = await missingAdapter.verifySupabaseConnection();
      assert.equal(connMissing.ok, false);
      assert.equal(connMissing.code, 'MISSING_SUPABASE_ENV');
      assert.match(connMissing.error || '', /SUPABASE_URL/);

      const badAuthAdapter = new StoreStorageAdapter(tmpDir, {
        STORE_STORAGE_PROVIDER: 'supabase',
        SUPABASE_URL: baseUrl,
        SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_wrong_key',
        SUPABASE_STORAGE_BUCKET: 'VirIntern',
      } as NodeJS.ProcessEnv);
      const connBadAuth = await badAuthAdapter.verifySupabaseConnection();
      assert.equal(connBadAuth.ok, false);
      assert.equal(connBadAuth.code, 'SUPABASE_AUTH_FAILED');
      assert.ok(!(connBadAuth.error || '').includes('sb_secret_wrong_key'));

      const wrongBucketAdapter = new StoreStorageAdapter(tmpDir, {
        STORE_STORAGE_PROVIDER: 'supabase',
        SUPABASE_URL: baseUrl,
        SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_test_private_key',
        SUPABASE_STORAGE_BUCKET: 'WrongBucket',
      } as NodeJS.ProcessEnv);
      const connWrongBucket = await wrongBucketAdapter.verifySupabaseConnection();
      assert.equal(connWrongBucket.ok, false);
      assert.equal(connWrongBucket.code, 'SUPABASE_BUCKET_NOT_FOUND');
      assert.match(connWrongBucket.error || '', /WrongBucket/);

      // 3. Cover image upload initialization + storage in private VirIntern bucket
      const coverTarget = await adapter.createDirectUploadTarget({
        assetId: 'cov_supa_1',
        kind: 'cover',
        storedFileName: 'cov_supa_1.png',
        mimeType: 'image/png',
      });
      assert.equal(coverTarget.provider, 'supabase');
      assert.equal(coverTarget.mode, 'direct_put');
      assert.equal(coverTarget.headers['Content-Type'], 'image/png');
      assert.equal(coverTarget.headers['x-upsert'], undefined);
      assert.ok(coverTarget.uploadUrl.startsWith(`${baseUrl}/storage/v1/object/upload/sign/VirIntern/store/cover/`));

      const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
      const storedCover = await adapter.putObject({
        kind: 'cover',
        storedFileName: 'cov_supa_1.png',
        mimeType: 'image/png',
        buffer: pngBytes,
      });
      assert.equal(storedCover.storageKey, 'store/cover/cov_supa_1.png');

      // 4. Deliverable PDF upload initialization + storage + replacement
      const directTarget = await adapter.createDirectUploadTarget({
        assetId: 'dlv_supa_1',
        kind: 'deliverable',
        storedFileName: 'dlv_supa_1.pdf',
        mimeType: 'application/pdf',
      });
      assert.equal(directTarget.provider, 'supabase');
      assert.equal(directTarget.mode, 'direct_put');
      assert.ok(directTarget.uploadUrl.startsWith(`${baseUrl}/storage/v1/object/upload/sign/VirIntern/store/deliverable/`));
      assert.ok(!directTarget.uploadUrl.includes('sb_secret_test_private_key'));

      const pdfBytes = Buffer.from('%PDF-1.7\nVirIntern Supabase Ebook\n');
      const stored = await adapter.putObject({
        kind: 'deliverable',
        storedFileName: 'dlv_supa_1.pdf',
        mimeType: 'application/pdf',
        buffer: pdfBytes,
      });
      assert.equal(stored.provider, 'supabase');
      assert.equal(stored.storageKey, 'store/deliverable/dlv_supa_1.pdf');

      const head = await adapter.headObject({
        provider: 'supabase',
        storageKey: stored.storageKey,
        storedFileName: 'dlv_supa_1.pdf',
      });
      assert.equal(head.exists, true);
      assert.equal(head.sizeBytes, pdfBytes.length);

      const signed = await adapter.createSignedDownloadUrl({
        provider: 'supabase',
        storageKey: stored.storageKey,
        storedFileName: 'dlv_supa_1.pdf',
        expiresSeconds: 120,
        downloadFileName: 'system-design-guide.pdf',
      });
      assert.ok(signed);
      assert.equal(signed!.expiresInSeconds, 120);
      assert.ok(signed!.signedUrl.includes('/object/sign/VirIntern/store/deliverable/dlv_supa_1.pdf'));
      assert.ok(!signed!.signedUrl.includes('sb_secret_test_private_key'));

      const downloaded = await adapter.getObjectBuffer({
        provider: 'supabase',
        storageKey: stored.storageKey,
        storedFileName: 'dlv_supa_1.pdf',
      });
      assert.ok(downloaded);
      assert.equal(downloaded!.buffer.toString('utf8'), pdfBytes.toString('utf8'));

      const deleted = await adapter.deleteObject({
        provider: 'supabase',
        storageKey: stored.storageKey,
        storedFileName: 'dlv_supa_1.pdf',
      });
      assert.equal(deleted, true);

      const headAfterDelete = await adapter.headObject({
        provider: 'supabase',
        storageKey: stored.storageKey,
        storedFileName: 'dlv_supa_1.pdf',
      });
      assert.equal(headAfterDelete.exists, false);

      // Verify modern sb_secret_ key was sent solely via `apikey`, never `Authorization: Bearer`
      const validKeyCalls = receivedAuthHeaders.filter((h) => h.apikey === 'sb_secret_test_private_key');
      assert.ok(validKeyCalls.length >= 6);
      for (const h of receivedAuthHeaders) {
        assert.equal(h.authorization, undefined);
      }
    } finally {
      server.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('stores, verifies accessibility via HEAD, retrieves, and cleans up objects cleanly via local adapter', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'virintern-store-test-'));
    try {
      const adapter = new StoreStorageAdapter(tmpDir, {} as NodeJS.ProcessEnv);
      const pdfBytes = Buffer.from('%PDF-1.5\nVerified Store Ebook Content\n');
      const stored = await adapter.putObject({
        kind: 'deliverable',
        storedFileName: 'dlv_test_999.pdf',
        mimeType: 'application/pdf',
        buffer: pdfBytes,
      });
      assert.equal(stored.provider, 'local');
      assert.equal(stored.sizeBytes, pdfBytes.length);

      const head = await adapter.headObject({
        provider: 'local',
        storageKey: stored.storageKey,
        storedFileName: 'dlv_test_999.pdf',
      });
      assert.equal(head.exists, true);
      assert.equal(head.sizeBytes, pdfBytes.length);

      const readBack = await adapter.getObjectBuffer({
        provider: 'local',
        storageKey: stored.storageKey,
        storedFileName: 'dlv_test_999.pdf',
      });
      assert.ok(readBack);
      assert.equal(readBack!.buffer.toString('utf8'), pdfBytes.toString('utf8'));

      const deleted = await adapter.deleteObject({
        provider: 'local',
        storageKey: stored.storageKey,
        storedFileName: 'dlv_test_999.pdf',
      });
      assert.equal(deleted, true);

      const headAfter = await adapter.headObject({
        provider: 'local',
        storageKey: stored.storageKey,
        storedFileName: 'dlv_test_999.pdf',
      });
      assert.equal(headAfter.exists, false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('protects assets referenced by customer purchases from obsolete asset cleanup & verifies Cashfree download access', () => {
    const prodAssets = collectAssetIdsFromProduct({
      thumbnailUrl: '/api/store/assets/public/cov_old_1',
      previewFileUrl: '/api/store/assets/public/prv_old_2',
      digitalFileId: 'dlv_purchased_1',
    });
    assert.deepEqual(prodAssets.sort(), ['cov_old_1', 'dlv_purchased_1', 'prv_old_2']);

    const purchases = [{ digitalFileIdSnapshot: 'dlv_purchased_1' }];
    assert.equal(isAssetReferencedByPurchases('dlv_purchased_1', purchases), true);
    assert.equal(isAssetReferencedByPurchases('dlv_unused_99', purchases), false);

    // Cashfree payment outcome mapping + protected download checks
    const paidOutcome = determineCashfreeOrderOutcome(
      { order_status: 'PAID', cf_order_id: 'cf_ord_100', order_amount: 299 },
      [{ payment_status: 'SUCCESS', cf_payment_id: 'cf_pay_999' }],
      299
    );
    assert.equal(paidOutcome.outcome, 'paid');
    assert.equal(paidOutcome.cfPaymentId, 'cf_pay_999');

    const failedOutcome = determineCashfreeOrderOutcome(
      { order_status: 'TERMINATED', cf_order_id: 'cf_ord_101', order_amount: 299 },
      [],
      299
    );
    assert.equal(failedOutcome.outcome, 'failed');

    const mapOutcomeToPurchaseState = (
      outcome: 'paid' | 'failed' | 'pending'
    ): { status: 'successful' | 'failed' | 'pending'; accessStatus: 'granted' | 'none' } => ({
      status: outcome === 'paid' ? 'successful' : outcome,
      accessStatus: outcome === 'paid' ? 'granted' : 'none',
    });

    const paidMapped = mapOutcomeToPurchaseState(paidOutcome.outcome);
    const failedMapped = mapOutcomeToPurchaseState(failedOutcome.outcome);

    // Authorized student allowed; unauthorized user & failed payment blocked
    assert.equal(
      canUserAccessPurchaseDeliverable(
        { userId: 'student_a', status: paidMapped.status, accessStatus: paidMapped.accessStatus },
        'student_a',
        false
      ).allowed,
      true
    );
    assert.equal(
      canUserAccessPurchaseDeliverable(
        { userId: 'student_a', status: paidMapped.status, accessStatus: paidMapped.accessStatus },
        'student_b',
        false
      ).allowed,
      false
    );
    assert.equal(
      canUserAccessPurchaseDeliverable(
        { userId: 'student_a', status: failedMapped.status, accessStatus: failedMapped.accessStatus },
        'student_a',
        false
      ).allowed,
      false
    );
  });

  it('persists and retrieves stateless JSON asset metadata in Supabase VirIntern bucket across cold Lambdas', async () => {
    const remoteJsonObjects = new Map<string, string>();
    const originalFetch = globalThis.fetch;

    globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
      const urlStr = String(input);
      const method = (init?.method || 'GET').toUpperCase();
      if (urlStr.includes('/storage/v1/object/VirIntern/') && method === 'POST') {
        const key = urlStr.split('/storage/v1/object/VirIntern/')[1];
        remoteJsonObjects.set(decodeURIComponent(key), String(init?.body || ''));
        return new Response(JSON.stringify({ Key: key }), { status: 200 });
      }
      if (urlStr.includes('/storage/v1/object/authenticated/VirIntern/') && method === 'GET') {
        const key = decodeURIComponent(urlStr.split('/storage/v1/object/authenticated/VirIntern/')[1]);
        const stored = remoteJsonObjects.get(key);
        if (!stored) {
          return new Response(JSON.stringify({ error: 'not_found' }), { status: 404 });
        }
        return new Response(stored, {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (urlStr.includes('/storage/v1/object/VirIntern/') && method === 'DELETE') {
        const key = decodeURIComponent(urlStr.split('/storage/v1/object/VirIntern/')[1]);
        remoteJsonObjects.delete(key);
        return new Response(JSON.stringify({ message: 'deleted' }), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    try {
      const envConfig = {
        STORE_STORAGE_PROVIDER: 'supabase',
        SUPABASE_URL: 'https://demo-proj.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_unit_test_key',
        SUPABASE_STORAGE_BUCKET: 'VirIntern',
      };
      const lambdaA = new StoreStorageAdapter(os.tmpdir(), envConfig);
      const lambdaB = new StoreStorageAdapter(os.tmpdir(), envConfig);
      const metaKey = buildStoreMetaObjectKey('dlv_cold_lambda_1');

      const saved = await lambdaA.putJsonObject(metaKey, {
        assetId: 'dlv_cold_lambda_1',
        kind: 'deliverable',
        originalFileName: 'handbook.pdf',
        verified: true,
      });
      assert.equal(saved, true);

      const loadedFromB = await lambdaB.getJsonObject<{ assetId: string; verified: boolean }>(metaKey);
      assert.equal(loadedFromB?.assetId, 'dlv_cold_lambda_1');
      assert.equal(loadedFromB?.verified, true);

      const deleted = await lambdaB.deleteJsonObject(metaKey);
      assert.equal(deleted, true);
      assert.equal(await lambdaA.getJsonObject(metaKey), null);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('routes Vercel /api/* requests through api/index.ts serverless Express handler with JSON responses', async () => {
    const repoRoot = process.cwd();
    const vercelJsonPath = path.join(repoRoot, 'vercel.json');
    const apiEntryPath = path.join(repoRoot, 'api', 'index.ts');

    assert.equal(fs.existsSync(vercelJsonPath), true);
    assert.equal(fs.existsSync(apiEntryPath), true);

    const vercelConfig = JSON.parse(fs.readFileSync(vercelJsonPath, 'utf8'));
    const apiRewrite = vercelConfig.rewrites?.find((r: any) => r.source === '/api/(.*)');
    assert.equal(apiRewrite?.destination, '/api/index');

    const prevVercel = process.env.VERCEL;
    process.env.VERCEL = '1';
    try {
      const mod = await import('../../api/index.ts');
      const handler = mod.default;
      assert.equal(typeof handler, 'function');

      const server = http.createServer((req, res) => handler(req, res));
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
      const addr = server.address();
      assert.ok(addr && typeof addr === 'object');
      const baseUrl = `http://127.0.0.1:${addr.port}`;

      try {
        const healthRes = await fetch(`${baseUrl}/api/health`);
        assert.equal(healthRes.status, 200);
        const healthJson = await healthRes.json();
        assert.equal(healthJson.status, 'ok');

        const uploadInitRes = await fetch(`${baseUrl}/api/admin/store/upload-init`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            kind: 'cover',
            fileName: 'cover.png',
            mimeType: 'image/png',
            sizeBytes: 1024,
          }),
        });
        assert.equal(uploadInitRes.status, 401);
        assert.match(uploadInitRes.headers.get('content-type') || '', /application\/json/i);
        const uploadInitJson = await uploadInitRes.json();
        assert.equal(uploadInitJson.code, 'AUTH_REQUIRED');

        const missingApiRes = await fetch(`${baseUrl}/api/nonexistent-store-route`);
        assert.equal(missingApiRes.status, 404);
        assert.match(missingApiRes.headers.get('content-type') || '', /application\/json/i);
        const missingApiJson = await missingApiRes.json();
        assert.equal(missingApiJson.code, 'API_ROUTE_NOT_FOUND');

        const dlRes = await fetch(`${baseUrl}/api/store/purchases/pur_missing/signed-url`);
        assert.equal(dlRes.status, 401);
        assert.match(dlRes.headers.get('content-type') || '', /application\/json/i);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    } finally {
      if (prevVercel === undefined) delete process.env.VERCEL;
      else process.env.VERCEL = prevVercel;
    }
  });
});
