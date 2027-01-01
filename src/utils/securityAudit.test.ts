import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

// Isolate server data directory and disable auto-listen before importing server.ts
const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'virintern-sec-audit-'));
process.env.VIRINTERN_TEST_NO_LISTEN = '1';
process.env.VIRINTERN_DATA_DIR = tempDataDir;
process.env.RAZORPAY_ENV = 'test';
process.env.RAZORPAY_KEY_ID = 'rzp_test_audit00000000';
process.env.RAZORPAY_KEY_SECRET = 'audit_test_rzp_secret_key_value_1234';
process.env.RAZORPAY_WEBHOOK_SECRET = 'audit_test_webhook_secret_value_5678';

function makeJwt(payload: Record<string, any>): string {
  const encode = (obj: Record<string, any>) =>
    Buffer.from(JSON.stringify(obj), 'utf8')
      .toString('base64')
      .replace(/=/g, '')
      .replace(/\+/g, '-')
      .replace(/\//g, '_');
  const nowSec = Math.floor(Date.now() / 1000);
  const fullPayload = { iat: nowSec - 60, aud: 'virintern-a327c', ...payload };
  return `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode(fullPayload)}.test_sig`;
}

interface MockIdentity {
  localId: string;
  email: string;
  emailVerified: boolean;
  displayName: string;
  disabled?: boolean;
  customAttributes?: string;
}

const IDENTITIES: Record<string, MockIdentity> = {};

const STUDENT_A_UID = 'sec_student_a_uid';
const STUDENT_B_UID = 'sec_student_b_uid';
const COMPANY_PENDING_UID = 'sec_company_pending_uid';
const COMPANY_APPROVED_UID = 'sec_company_approved_uid';
const COMPANY_OTHER_UID = 'sec_company_other_uid';
const CLAIMS_ADMIN_UID = 'sec_claims_admin_uid';

const futureExp = Math.floor(Date.now() / 1000) + 3600;
const pastExp = Math.floor(Date.now() / 1000) - 600;

const TOKEN_STUDENT_A = makeJwt({ sub: STUDENT_A_UID, exp: futureExp, firebase: { sign_in_provider: 'password' } });
const TOKEN_STUDENT_B = makeJwt({ sub: STUDENT_B_UID, exp: futureExp, firebase: { sign_in_provider: 'google.com' } });
const TOKEN_COMPANY_PENDING = makeJwt({ sub: COMPANY_PENDING_UID, exp: futureExp, firebase: { sign_in_provider: 'password' } });
const TOKEN_COMPANY_APPROVED = makeJwt({ sub: COMPANY_APPROVED_UID, exp: futureExp, firebase: { sign_in_provider: 'password' } });
const TOKEN_COMPANY_OTHER = makeJwt({ sub: COMPANY_OTHER_UID, exp: futureExp, firebase: { sign_in_provider: 'password' } });
const TOKEN_CLAIMS_ADMIN = makeJwt({ sub: CLAIMS_ADMIN_UID, exp: futureExp, admin: true, role: 'admin', firebase: { sign_in_provider: 'google.com' } });
const TOKEN_EXPIRED = makeJwt({ sub: STUDENT_A_UID, exp: pastExp, firebase: { sign_in_provider: 'password' } });
const TOKEN_ANON = makeJwt({ sub: 'anon_999', exp: futureExp, firebase: { sign_in_provider: 'anonymous' } });
const TOKEN_UNVERIFIED = makeJwt({ sub: 'unverified_uid_999', exp: futureExp, email_verified: false, firebase: { sign_in_provider: 'password' } });

IDENTITIES[TOKEN_STUDENT_A] = {
  localId: STUDENT_A_UID,
  email: 'student.a@example.com',
  emailVerified: true,
  displayName: 'Student Alpha',
};
IDENTITIES[TOKEN_STUDENT_B] = {
  localId: STUDENT_B_UID,
  email: 'student.b@example.com',
  emailVerified: true,
  displayName: 'Student Beta',
};
IDENTITIES[TOKEN_COMPANY_PENDING] = {
  localId: COMPANY_PENDING_UID,
  email: 'hr@pendingco.example.com',
  emailVerified: true,
  displayName: 'Pending Co',
};
IDENTITIES[TOKEN_COMPANY_APPROVED] = {
  localId: COMPANY_APPROVED_UID,
  email: 'talent@approvedco.example.com',
  emailVerified: true,
  displayName: 'Approved Co',
};
IDENTITIES[TOKEN_COMPANY_OTHER] = {
  localId: COMPANY_OTHER_UID,
  email: 'talent@otherco.example.com',
  emailVerified: true,
  displayName: 'Other Approved Co',
};
IDENTITIES[TOKEN_CLAIMS_ADMIN] = {
  localId: CLAIMS_ADMIN_UID,
  email: 'claims.admin@virintern.org',
  emailVerified: true,
  displayName: 'Claims Admin',
  customAttributes: JSON.stringify({ admin: true, role: 'admin' }),
};
IDENTITIES[TOKEN_UNVERIFIED] = {
  localId: 'unverified_uid_999',
  email: 'unverified@example.com',
  emailVerified: false,
  displayName: 'Unverified User',
};

// Seed test product & legacy user with passwordHash in tempDataDir before importing server.ts
fs.writeFileSync(
  path.join(tempDataDir, 'paid_products.json'),
  JSON.stringify({
    prod_kit_1: {
      id: 'prod_kit_1',
      slug: 'system-design-kit',
      name: 'System Design Interview Kit',
      category: 'Career Kits',
      originalPrice: 999,
      sellingPrice: 499,
      isActive: true,
      isVisible: true,
      active: true,
      visibleToStudents: true,
      published: true,
      isDeleted: false,
      googleDriveUrl: 'https://drive.google.com/file/d/SecretDriveFileId12345/view',
      googleDriveFileId: 'SecretDriveFileId12345',
      hasGoogleDriveDelivery: true,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    },
  }),
  'utf8'
);

fs.writeFileSync(
  path.join(tempDataDir, 'users.json'),
  JSON.stringify({
    [STUDENT_A_UID]: {
      uid: STUDENT_A_UID,
      name: 'Student Alpha',
      email: 'student.a@example.com',
      role: 'student',
      password: 'legacy_plaintext_should_be_stripped',
      passwordHash: 'legacy_hash_should_be_stripped',
      createdAt: '2026-12-01T00:00:00.000Z',
    },
  }),
  'utf8'
);

const require = createRequire(import.meta.url);
const rzpAxios = require('axios').default;
const originalAxiosAdapter = rzpAxios.defaults.adapter;

const originalFetch = globalThis.fetch;
let capturedRazorpayOrderPayload: any = null;
const mockRzpPayments: Record<string, any> = {};

rzpAxios.defaults.adapter = async (config: any) => {
  const fullUrl = `${config.baseURL || ''}${config.url || ''}`;
  if (fullUrl.includes('/v1/orders')) {
    capturedRazorpayOrderPayload = typeof config.data === 'string' ? JSON.parse(config.data) : (config.data || {});
    return {
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
      data: {
        id: 'order_rzp_audit_001',
        entity: 'order',
        amount: capturedRazorpayOrderPayload.amount,
        currency: capturedRazorpayOrderPayload.currency || 'INR',
        receipt: capturedRazorpayOrderPayload.receipt,
        status: 'created',
      },
    };
  }
  if (fullUrl.includes('/v1/payments/')) {
    const id = String(config.url || '').split('/').pop() || '';
    const payment = mockRzpPayments[id] || {
      id,
      order_id: 'order_rzp_audit_001',
      status: 'captured',
      amount: 49900,
      currency: 'INR',
    };
    return {
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
      data: payment,
    };
  }
  return originalAxiosAdapter(config);
};

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

  if (url.startsWith('https://identitytoolkit.googleapis.com/v1/accounts:lookup')) {
    const body = JSON.parse(String(init?.body || '{}'));
    const acct = IDENTITIES[body.idToken];
    if (!acct) {
      return new Response(JSON.stringify({ error: { message: 'INVALID_ID_TOKEN' } }), { status: 400 });
    }
    return new Response(JSON.stringify({ users: [acct] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (url.startsWith('https://firestore.googleapis.com/')) {
    return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
  }

  return originalFetch(input as any, init);
}) as typeof fetch;

let server: http.Server;
let baseUrl = '';

async function reqJson(
  method: string,
  route: string,
  options?: { token?: string; body?: any; rawBody?: string; headers?: Record<string, string> }
): Promise<{ status: number; headers: Headers; data: any }> {
  const headers: Record<string, string> = { ...(options?.headers || {}) };
  if (options?.token) headers['Authorization'] = `Bearer ${options.token}`;
  let payload: string | undefined;
  if (options?.rawBody !== undefined) {
    payload = options.rawBody;
    if (!headers['Content-Type']) headers['Content-Type'] = 'application/json';
  } else if (options?.body !== undefined) {
    payload = JSON.stringify(options.body);
    headers['Content-Type'] = 'application/json';
  }
  const res = await originalFetch(`${baseUrl}${route}`, {
    method,
    headers,
    body: payload,
  });
  const text = await res.text();
  let data: any = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, headers: res.headers, data };
}

describe('VirIntern Enterprise Security Audit Suite', () => {
  before(async () => {
    const mod = await import('../../server.ts');
    const app = mod.default;
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    globalThis.fetch = originalFetch;
    rzpAxios.defaults.adapter = originalAxiosAdapter;
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    fs.rmSync(tempDataDir, { recursive: true, force: true });
  });

  it('1. Rejects unauthenticated, expired, and anonymous requests & disables legacy password auth', async () => {
    const protectedGets = [
      '/api/users',
      '/api/admin/users',
      '/api/admin/submissions',
      '/api/admin/audit-logs',
      '/api/submissions',
      '/api/internships',
      '/api/evaluations',
      `/api/performance/${STUDENT_A_UID}`,
      '/api/candidates',
      '/api/shortlists',
      '/api/purchases',
      '/api/live-events',
    ];
    for (const ep of protectedGets) {
      const res = await reqJson('GET', ep);
      assert.equal(res.status, 401, `Expected 401 for unauthenticated GET ${ep}, got ${res.status}`);
    }

    const expiredRes = await reqJson('GET', `/api/users/${STUDENT_A_UID}`, { token: TOKEN_EXPIRED });
    assert.equal(expiredRes.status, 401);

    const anonRes = await reqJson('GET', `/api/users/${STUDENT_A_UID}`, { token: TOKEN_ANON });
    assert.equal(anonRes.status, 401);

    const legacyReg = await reqJson('POST', '/api/auth/register', { body: { email: 'a@b.com', password: 'pw' } });
    assert.equal(legacyReg.status, 410);

    const legacyLogin = await reqJson('POST', '/api/auth/login', { body: { email: 'a@b.com', password: 'pw' } });
    assert.equal(legacyLogin.status, 410);

    const userRes = await reqJson('GET', `/api/users/${STUDENT_A_UID}`, { token: TOKEN_STUDENT_A });
    assert.equal(userRes.status, 200);
    assert.equal(userRes.data.user.password, undefined);
    assert.equal(userRes.data.user.passwordHash, undefined);
  });

  it('2. Blocks cross-user IDOR and privilege escalation while honoring custom-claim admins', async () => {
    // Student B cannot read Student A's profile or performance
    const crossUserGet = await reqJson('GET', `/api/users/${STUDENT_A_UID}`, { token: TOKEN_STUDENT_B });
    assert.equal(crossUserGet.status, 403);

    const crossPerf = await reqJson('GET', `/api/performance/${STUDENT_A_UID}`, { token: TOKEN_STUDENT_B });
    assert.equal(crossPerf.status, 403);

    // Student B cannot self-assign admin role, paid package, or suspended flags
    const selfAdmin = await reqJson('POST', '/api/users', {
      token: TOKEN_STUDENT_B,
      body: { uid: STUDENT_B_UID, name: 'Student Beta', role: 'admin' },
    });
    assert.equal(selfAdmin.status, 403);

    const selfPaid = await reqJson('POST', '/api/users', {
      token: TOKEN_STUDENT_B,
      body: { uid: STUDENT_B_UID, name: 'Student Beta', role: 'student', hasPaidPackage: true, progress: 100 },
    });
    assert.equal(selfPaid.status, 200);
    assert.notEqual(selfPaid.data.user.hasPaidPackage, true);
    assert.notEqual(selfPaid.data.user.role, 'admin');
    assert.notEqual(selfPaid.data.user.progress, 100);

    // Student B cannot create an internship pre-completed at 100%
    const forgedInternship = await reqJson('POST', '/api/internships', {
      token: TOKEN_STUDENT_B,
      body: {
        id: `${STUDENT_B_UID}_web-dev`,
        userId: STUDENT_B_UID,
        domainId: 'web-dev',
        status: 'completed',
        progress: 100,
        completedTasks: [1, 2, 3, 4, 5],
      },
    });
    assert.equal(forgedInternship.status, 200);
    assert.equal(forgedInternship.data.internship.progress, 0);
    assert.notEqual(forgedInternship.data.internship.status, 'completed');

    // Student B cannot self-assign approved status OR forge rubricScore / isManuallyVerified
    const forgedApprovedSub = await reqJson('POST', '/api/submissions', {
      token: TOKEN_STUDENT_B,
      body: {
        submissionId: `sub_${STUDENT_B_UID}_t1`,
        userId: STUDENT_B_UID,
        taskId: 'task-1',
        taskNumber: 1,
        status: 'approved',
        rubricScore: 100,
        isManuallyVerified: true,
      },
    });
    assert.equal(forgedApprovedSub.status, 403);

    const forgedSub = await reqJson('POST', '/api/submissions', {
      token: TOKEN_STUDENT_B,
      body: {
        submissionId: `sub_${STUDENT_B_UID}_t1`,
        userId: STUDENT_B_UID,
        taskId: 'task-1',
        taskNumber: 1,
        status: 'submitted',
        rubricScore: 100,
        isManuallyVerified: true,
      },
    });
    assert.equal(forgedSub.status, 200);
    assert.equal(forgedSub.data.submission.status, 'submitted');
    assert.equal(forgedSub.data.submission.rubricScore, undefined);
    assert.equal(forgedSub.data.submission.isManuallyVerified, false);

    // Student A cannot read Student B's submission
    const crossSubRead = await reqJson('GET', `/api/submissions?userId=${STUDENT_B_UID}`, {
      token: TOKEN_STUDENT_A,
    });
    assert.equal(crossSubRead.status, 403);

    // Regular student cannot call admin endpoints; custom-claim admin CAN
    const studentAdminAudit = await reqJson('GET', '/api/admin/audit-logs', { token: TOKEN_STUDENT_A });
    assert.equal(studentAdminAudit.status, 403);

    const claimsAdminAudit = await reqJson('GET', '/api/admin/audit-logs', { token: TOKEN_CLAIMS_ADMIN });
    assert.equal(claimsAdminAudit.status, 200);

    // AI evaluate-task is strictly admin-only; students cannot trigger preliminary AI evaluations
    const evalStudentBlocked = await reqJson('POST', '/api/gemini/evaluate-task', {
      token: TOKEN_STUDENT_A,
      body: {
        task: { id: 't1', title: 'Build API', description: 'Build a secure API', requirements: ['Auth check'] },
        submission: { userId: STUDENT_A_UID, githubUrl: 'https://github.com/test/repo', notes: 'Detailed architecture notes covering validation and auth' },
      },
    });
    assert.equal(evalStudentBlocked.status, 403);

    const evalCrossBlocked = await reqJson('POST', '/api/gemini/evaluate-task', {
      token: TOKEN_STUDENT_A,
      body: {
        task: { id: 't1', title: 'Build API', description: 'Build a secure API', requirements: ['Auth check'] },
        submission: { userId: STUDENT_B_UID, githubUrl: 'https://github.com/test/repo', notes: 'Detailed architecture notes' },
      },
    });
    assert.equal(evalCrossBlocked.status, 403);

    const evalAdminAllowed = await reqJson('POST', '/api/gemini/evaluate-task', {
      token: TOKEN_CLAIMS_ADMIN,
      body: {
        task: { id: 't1', title: 'Build API', description: 'Build a secure API', requirements: ['Auth check'] },
        submission: { userId: STUDENT_A_UID, githubUrl: 'https://github.com/test/repo', notes: 'Detailed architecture notes covering validation and auth' },
      },
    });
    assert.equal(evalAdminAllowed.status, 200);
    assert.equal(evalAdminAllowed.data.adminOnly, true);
    const evalsAfterPreview = await reqJson('GET', `/api/evaluations/user/${STUDENT_A_UID}`, { token: TOKEN_STUDENT_A });
    assert.equal(evalsAfterPreview.data.evaluations.length, 0);
  });

  it('3. Enforces approved company verification gate and cross-company shortlist isolation', async () => {
    // Register pending company via /api/companies/register & attempt self-approval
    const regPending = await reqJson('POST', '/api/companies/register', {
      token: TOKEN_COMPANY_PENDING,
      body: {
        name: 'Pending Co',
        officialEmail: 'hr@pendingco.example.com',
        verificationStatus: 'approved', // attempt self-approval
        talentDiscoveryEnabled: true,
      },
    });
    assert.equal(regPending.status, 200);
    assert.equal(regPending.data.company.verificationStatus, 'pending');
    assert.equal(regPending.data.company.talentDiscoveryEnabled, false);

    // Pending company blocked from candidates, shortlists, opportunities, applications
    assert.equal((await reqJson('GET', '/api/candidates', { token: TOKEN_COMPANY_PENDING })).status, 403);
    assert.equal((await reqJson('GET', '/api/shortlists', { token: TOKEN_COMPANY_PENDING })).status, 403);
    assert.equal(
      (
        await reqJson('POST', '/api/opportunities', {
          token: TOKEN_COMPANY_PENDING,
          body: { companyId: COMPANY_PENDING_UID, title: 'Bypass Role', description: 'Desc' },
        })
      ).status,
      403
    );
    assert.equal(
      (await reqJson('GET', `/api/applications?companyId=${COMPANY_PENDING_UID}`, { token: TOKEN_COMPANY_PENDING })).status,
      403
    );

    // Approve two companies via admin
    for (const [uid, name, email] of [
      [COMPANY_APPROVED_UID, 'Approved Co', 'talent@approvedco.example.com'],
      [COMPANY_OTHER_UID, 'Other Approved Co', 'talent@otherco.example.com'],
    ] as const) {
      const rev = await reqJson('POST', `/api/admin/companies/${uid}/verify`, {
        token: TOKEN_CLAIMS_ADMIN,
        body: {
          status: 'approved',
          companySnapshot: { id: uid, userId: uid, name, officialEmail: email },
        },
      });
      assert.equal(rev.status, 200);
    }

    // Approved company can browse candidates (zero email exposed) and shortlist a student
    const candRes = await reqJson('GET', '/api/candidates', { token: TOKEN_COMPANY_APPROVED });
    assert.equal(candRes.status, 200);
    assert.ok(Array.isArray(candRes.data.candidates));
    for (const c of candRes.data.candidates) {
      assert.equal((c as any).email, undefined);
      assert.equal((c as any).userEmail, undefined);
    }

    const createShortlist = await reqJson('POST', '/api/shortlists', {
      token: TOKEN_COMPANY_APPROVED,
      body: {
        id: `shortlist_${COMPANY_APPROVED_UID}_${STUDENT_A_UID}`,
        companyId: COMPANY_APPROVED_UID,
        companyName: 'Approved Co',
        studentId: STUDENT_A_UID,
        studentName: 'Student Alpha',
        privateNotes: 'Confidential interview feedback',
      },
    });
    assert.equal(createShortlist.status, 200);

    // Another approved company cannot read, update, or delete Company 1's shortlist
    assert.equal(
      (
        await reqJson('GET', `/api/shortlists?companyId=${COMPANY_APPROVED_UID}`, {
          token: TOKEN_COMPANY_OTHER,
        })
      ).status,
      403
    );
    assert.equal(
      (
        await reqJson('PUT', `/api/shortlists/shortlist_${COMPANY_APPROVED_UID}_${STUDENT_A_UID}`, {
          token: TOKEN_COMPANY_OTHER,
          body: { status: 'rejected' },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await reqJson('DELETE', `/api/shortlists/shortlist_${COMPANY_APPROVED_UID}_${STUDENT_A_UID}`, {
          token: TOKEN_COMPANY_OTHER,
        })
      ).status,
      403
    );
  });

  it('4. Verifies server-authoritative Razorpay pricing, tampered signature rejection, webhook HMAC & replay idempotency', async () => {
    const gwRes = await reqJson('GET', '/api/payments/gateway-status');
    assert.equal(gwRes.status, 200);
    assert.equal(gwRes.data.gateway, 'razorpay');
    assert.equal(gwRes.data.cashfree, undefined);
    const cfRemovedRes = await reqJson('POST', '/api/payments/cashfree/create-order', {
      token: TOKEN_STUDENT_A,
      body: { productId: 'prod_kit_1' },
    });
    assert.equal(cfRemovedRes.status, 404);

    // Catalog never leaks googleDriveUrl
    const catalogRes = await reqJson('GET', '/api/paid-products');
    assert.equal(catalogRes.status, 200);
    const prod = catalogRes.data.products.find((p: any) => p.id === 'prod_kit_1');
    assert.ok(prod);
    assert.equal(prod.googleDriveUrl, undefined);
    assert.equal(prod.googleDriveFileId, undefined);

    // Create order computes 499 INR (49900 paise) server-side regardless of forged amount
    const orderRes = await reqJson('POST', '/api/razorpay/create-order', {
      token: TOKEN_STUDENT_A,
      body: {
        productId: 'prod_kit_1',
        amount: 1, // forged amount attempt
        customerName: 'Student Alpha',
        customerEmail: 'student.a@example.com',
        customerPhone: '9876543210',
      },
    });
    assert.equal(orderRes.status, 200);
    assert.equal(orderRes.data.amount, 49900);
    assert.equal(orderRes.data.purchase.finalAmount, 499);
    assert.equal(orderRes.data.purchase.googleDriveUrlSnapshot, undefined);

    const purchaseId = orderRes.data.purchase.id;
    const orderId = orderRes.data.order_id;

    // Student B cannot access Student A's purchase
    const crossAccess = await reqJson('GET', `/api/store/purchases/${purchaseId}/access`, {
      token: TOKEN_STUDENT_B,
    });
    assert.equal(crossAccess.status, 403);

    // Student A cannot download before payment completes
    const unpaidDownload = await reqJson('GET', `/api/store/purchases/${purchaseId}/download`, {
      token: TOKEN_STUDENT_A,
    });
    assert.equal(unpaidDownload.status, 403);

    // Tampered Razorpay payment signature rejected
    const badVerify = await reqJson('POST', '/api/razorpay/verify-payment', {
      token: TOKEN_STUDENT_A,
      body: {
        purchaseId,
        razorpay_order_id: orderId,
        razorpay_payment_id: 'pay_tampered_1',
        razorpay_signature: '0'.repeat(64),
      },
    });
    assert.equal(badVerify.status, 400);

    // Tampered/missing Razorpay webhook signature rejected with 401
    const whBodyObj = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_wh_captured_1',
            order_id: orderId,
            amount: 49900,
            currency: 'INR',
          },
        },
      },
    };
    const whRaw = JSON.stringify(whBodyObj);

    const noSigWh = await reqJson('POST', '/api/razorpay/webhook', { rawBody: whRaw });
    assert.equal(noSigWh.status, 401);

    const badSigWh = await reqJson('POST', '/api/razorpay/webhook', {
      rawBody: whRaw,
      headers: { 'x-razorpay-signature': 'f'.repeat(64) },
    });
    assert.equal(badSigWh.status, 401);

    // Valid webhook unlocks purchase access
    const validSig = crypto
      .createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET!)
      .update(whRaw)
      .digest('hex');

    const goodWh = await reqJson('POST', '/api/razorpay/webhook', {
      rawBody: whRaw,
      headers: {
        'x-razorpay-signature': validSig,
        'x-razorpay-event-id': 'evt_audit_capture_1',
      },
    });
    assert.equal(goodWh.status, 200);
    assert.equal(goodWh.data.received, true);

    // Replay with same event ID returns duplicate: true
    const replayWh = await reqJson('POST', '/api/razorpay/webhook', {
      rawBody: whRaw,
      headers: {
        'x-razorpay-signature': validSig,
        'x-razorpay-event-id': 'evt_audit_capture_1',
      },
    });
    assert.equal(replayWh.status, 200);
    assert.equal(replayWh.data.duplicate, true);

    // Student A now has Drive access unlocked
    const grantedAccess = await reqJson('GET', `/api/store/purchases/${purchaseId}/access`, {
      token: TOKEN_STUDENT_A,
    });
    assert.equal(grantedAccess.status, 200);
    assert.ok(String(grantedAccess.data.googleDriveAccessUrl || '').includes('drive.google.com'));

    // Refund webhook revokes access
    const refundRaw = JSON.stringify({
      event: 'refund.processed',
      payload: {
        refund: {
          entity: {
            id: 'rfnd_audit_1',
            payment_id: 'pay_wh_captured_1',
            amount: 49900,
          },
        },
      },
    });
    const refundSig = crypto
      .createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET!)
      .update(refundRaw)
      .digest('hex');
    const refundRes = await reqJson('POST', '/api/razorpay/webhook', {
      rawBody: refundRaw,
      headers: {
        'x-razorpay-signature': refundSig,
        'x-razorpay-event-id': 'evt_audit_refund_1',
      },
    });
    assert.equal(refundRes.status, 200);

    const revokedAccess = await reqJson('GET', `/api/store/purchases/${purchaseId}/access`, {
      token: TOKEN_STUDENT_A,
    });
    assert.equal(revokedAccess.status, 403);
  });

  it('5. Enforces zero-PII public credentials/leaderboards, revocation integrity, CSPRNG IDs, and rate limiting', async () => {
    const { generateUniqueDocumentId } = await import('./documentSecurity.ts');
    const generatedIds = new Set<string>();
    for (let i = 0; i < 20; i++) {
      const id = generateUniqueDocumentId('certificate', 'webdev', 2026);
      assert.match(id, /^VI-CERT-2026-WEBDE-\d{6}$/);
      generatedIds.add(id);
    }
    assert.equal(generatedIds.size, 20);

    // Issue and revoke a certificate and verify public endpoint strips PII & reports revocation
    const certId = 'VI-CERT-2026-WEBDEV-AUDIT1';
    const regCert = await reqJson('POST', '/api/certificates', {
      token: TOKEN_CLAIMS_ADMIN,
      body: {
        certificateId: certId,
        userId: STUDENT_A_UID,
        studentName: 'Student Alpha',
        userEmail: 'student.a@example.com',
        domainId: 'web-dev',
        internshipDomain: 'Web Development',
        type: 'Completion',
        status: 'revoked',
      },
    });
    assert.equal(regCert.status, 200);

    const pubCert = await reqJson('GET', `/api/certificates/${certId}`);
    assert.equal(pubCert.status, 200);
    assert.equal(pubCert.data.certificate.userEmail, undefined);
    assert.equal(pubCert.data.certificate.userId, '');
    assert.equal(pubCert.data.certificate.status, 'revoked');

    const lb = await reqJson('GET', '/api/leaderboard');
    assert.equal(lb.status, 200);
    for (const row of lb.data.leaderboard || []) {
      assert.equal(row.userEmail, undefined);
      assert.equal(row.email, undefined);
    }

    // Burst past lookupRateLimiter limit (30/min) -> triggers HTTP 429 + Retry-After
    let hit429 = false;
    for (let i = 0; i < 35; i++) {
      const res = await reqJson('GET', `/api/documents/verify/NONEXISTENT-${i}`);
      if (res.status === 429) {
        hit429 = true;
        assert.ok(res.headers.get('retry-after'));
        break;
      }
    }
    assert.equal(hit429, true, 'Expected rate limiter to trigger HTTP 429 after burst');

    // Unverified non-anonymous Firebase ID token is now allowed (no mandatory email verification),
    // while owner-based RBAC still prevents reading another user's profile.
    const ownProfileRes = await reqJson('GET', '/api/users/unverified_uid_999', {
      token: TOKEN_UNVERIFIED,
    });
    assert.notEqual(ownProfileRes.status, 401);
    const otherProfileRes = await reqJson('GET', '/api/users/student_uid_123', {
      token: TOKEN_UNVERIFIED,
    });
    assert.equal(otherProfileRes.status, 403);
  });
});
