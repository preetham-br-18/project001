import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'virintern-sync-test-'));
process.env.VIRINTERN_TEST_NO_LISTEN = '1';
process.env.VIRINTERN_DATA_DIR = tempDataDir;
process.env.RAZORPAY_ENV = 'test';
process.env.RAZORPAY_KEY_ID = 'rzp_test_sync00000000';
process.env.RAZORPAY_KEY_SECRET = 'sync_test_rzp_secret_key_value_1234';

function makeJwt(payload: Record<string, any>): string {
  const encode = (obj: Record<string, any>) =>
    Buffer.from(JSON.stringify(obj), 'utf8')
      .toString('base64')
      .replace(/=/g, '')
      .replace(/\+/g, '-')
      .replace(/\//g, '_');
  return `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode(payload)}.test_sig`;
}

const STUDENT_A_UID = 'sync_student_a_uid';
const STUDENT_B_UID = 'sync_student_b_uid';
const COMPANY_APPROVED_UID = 'sync_company_approved_uid';
const COMPANY_PENDING_UID = 'sync_company_pending_uid';
const ADMIN_UID = 'sync_claims_admin_uid';

const issuedAt = Math.floor(Date.now() / 1000) - 60;
const futureExp = issuedAt + 3660;
const TOKEN_STUDENT_A = makeJwt({ sub: STUDENT_A_UID, aud: 'virintern-a327c', iat: issuedAt, exp: futureExp, firebase: { sign_in_provider: 'password' } });
const TOKEN_STUDENT_B = makeJwt({ sub: STUDENT_B_UID, aud: 'virintern-a327c', iat: issuedAt, exp: futureExp, firebase: { sign_in_provider: 'google.com' } });
const TOKEN_COMPANY_APPROVED = makeJwt({ sub: COMPANY_APPROVED_UID, aud: 'virintern-a327c', iat: issuedAt, exp: futureExp, firebase: { sign_in_provider: 'password' } });
const TOKEN_COMPANY_PENDING = makeJwt({ sub: COMPANY_PENDING_UID, aud: 'virintern-a327c', iat: issuedAt, exp: futureExp, firebase: { sign_in_provider: 'password' } });
const TOKEN_ADMIN = makeJwt({ sub: ADMIN_UID, aud: 'virintern-a327c', iat: issuedAt, exp: futureExp, admin: true, role: 'admin', firebase: { sign_in_provider: 'google.com' } });

const IDENTITIES: Record<string, any> = {
  [TOKEN_STUDENT_A]: {
    localId: STUDENT_A_UID,
    email: 'student.a@virintern.test',
    emailVerified: true,
    displayName: 'Student Alpha',
  },
  [TOKEN_STUDENT_B]: {
    localId: STUDENT_B_UID,
    email: 'student.b@virintern.test',
    emailVerified: true,
    displayName: 'Student Beta',
  },
  [TOKEN_COMPANY_APPROVED]: {
    localId: COMPANY_APPROVED_UID,
    email: 'hr@approved.virintern.test',
    emailVerified: true,
    displayName: 'Verified Tech Corp',
  },
  [TOKEN_COMPANY_PENDING]: {
    localId: COMPANY_PENDING_UID,
    email: 'hr@pending.virintern.test',
    emailVerified: true,
    displayName: 'Pending Startup',
  },
  [TOKEN_ADMIN]: {
    localId: ADMIN_UID,
    email: 'admin@virintern.org',
    emailVerified: true,
    displayName: 'Platform Admin',
    customAttributes: JSON.stringify({ admin: true, role: 'admin' }),
  },
};

fs.writeFileSync(
  path.join(tempDataDir, 'users.json'),
  JSON.stringify({
    [STUDENT_A_UID]: {
      uid: STUDENT_A_UID,
      name: 'Student Alpha',
      email: 'student.a@virintern.test',
      role: 'student',
      selectedDomain: 'Full-Stack Web Development',
      internshipStatus: 'active',
      progress: 80,
      skills: ['TypeScript', 'React', 'Node.js'],
      bio: 'Full-stack intern building production systems.',
    },
    [STUDENT_B_UID]: {
      uid: STUDENT_B_UID,
      name: 'Student Beta',
      email: 'student.b@virintern.test',
      role: 'student',
      selectedDomain: 'AI & ML',
      internshipStatus: 'active',
      progress: 40,
    },
    [COMPANY_APPROVED_UID]: {
      uid: COMPANY_APPROVED_UID,
      name: 'Verified Tech Corp',
      email: 'hr@approved.virintern.test',
      role: 'company',
      companyId: COMPANY_APPROVED_UID,
    },
    [COMPANY_PENDING_UID]: {
      uid: COMPANY_PENDING_UID,
      name: 'Pending Startup',
      email: 'hr@pending.virintern.test',
      role: 'company',
      companyId: COMPANY_PENDING_UID,
    },
  }),
  'utf8'
);

fs.writeFileSync(
  path.join(tempDataDir, 'companies.json'),
  JSON.stringify({
    [COMPANY_APPROVED_UID]: {
      id: COMPANY_APPROVED_UID,
      userId: COMPANY_APPROVED_UID,
      name: 'Verified Tech Corp',
      officialEmail: 'hr@approved.virintern.test',
      verificationStatus: 'approved',
      talentDiscoveryEnabled: true,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    },
    [COMPANY_PENDING_UID]: {
      id: COMPANY_PENDING_UID,
      userId: COMPANY_PENDING_UID,
      name: 'Pending Startup',
      officialEmail: 'hr@pending.virintern.test',
      verificationStatus: 'pending',
      talentDiscoveryEnabled: false,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    },
  }),
  'utf8'
);

fs.writeFileSync(
  path.join(tempDataDir, 'opportunities.json'),
  JSON.stringify({
    opp_frontend_1: {
      id: 'opp_frontend_1',
      companyId: COMPANY_APPROVED_UID,
      companyName: 'Verified Tech Corp',
      title: 'Frontend Engineering Intern',
      description: 'Build production UI components in React & TypeScript.',
      locationType: 'Remote',
      deadline: '2027-12-31',
      approvalStatus: 'approved',
      isActive: true,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    },
  }),
  'utf8'
);

const originalFetch = globalThis.fetch;
let server: http.Server;
let baseUrl = '';

async function reqJson(
  method: string,
  routePath: string,
  opts: { token?: string; body?: any } = {}
): Promise<{ status: number; data: any }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  const res = await originalFetch(`${baseUrl}${routePath}`, {
    method,
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let data: any = {};
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data };
}

describe('Shortlist Sync, Leaderboard Shortlisting, Notification Persistence & Mobile Audit', () => {
  before(async () => {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('identitytoolkit.googleapis.com/v1/accounts:lookup')) {
        const parsed = JSON.parse(String(init?.body || '{}'));
        const user = IDENTITIES[parsed.idToken];
        if (!user) {
          return new Response(JSON.stringify({ error: { message: 'INVALID_ID_TOKEN' } }), { status: 400 });
        }
        return new Response(JSON.stringify({ users: [user] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    const mod = await import('../../server.js');
    const app = mod.default;
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    globalThis.fetch = originalFetch;
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    fs.rmSync(tempDataDir, { recursive: true, force: true });
  });

  it('1. Enforces verified-company leaderboard shortlisting, prevents duplicates, creates no fake applications, and syncs student view without privateNotes', async () => {
    // Unapproved company cannot shortlist from leaderboard
    const blockedRes = await reqJson('POST', '/api/shortlists', {
      token: TOKEN_COMPANY_PENDING,
      body: {
        companyId: COMPANY_PENDING_UID,
        companyName: 'Pending Startup',
        studentId: STUDENT_A_UID,
        studentName: 'Student Alpha',
        source: 'leaderboard',
      },
    });
    assert.equal(blockedRes.status, 403);

    // Approved company shortlists Student Alpha directly from Leaderboard for Frontend Engineering Intern
    const createRes = await reqJson('POST', '/api/shortlists', {
      token: TOKEN_COMPANY_APPROVED,
      body: {
        companyId: COMPANY_APPROVED_UID,
        companyName: 'Verified Tech Corp',
        studentId: STUDENT_A_UID,
        studentName: 'Student Alpha',
        studentEmail: 'student.a@virintern.test',
        studentDomain: 'Full-Stack Web Development',
        opportunityId: 'opp_frontend_1',
        opportunityTitle: 'Frontend Engineering Intern',
        roleOrOpportunityTitle: 'Frontend Engineering Intern',
        source: 'leaderboard',
        privateNotes: 'Top 1% on leaderboard; invite for technical round',
        preventDuplicate: true,
      },
    });
    assert.equal(createRes.status, 200);
    assert.equal(createRes.data.shortlist.source, 'leaderboard');
    assert.equal(createRes.data.shortlist.status, 'shortlisted');
    const shortlistId = createRes.data.shortlist.id;

    // Duplicate shortlist for same company + student + opportunity is blocked (409)
    const dupRes = await reqJson('POST', '/api/shortlists', {
      token: TOKEN_COMPANY_APPROVED,
      body: {
        companyId: COMPANY_APPROVED_UID,
        companyName: 'Verified Tech Corp',
        studentId: STUDENT_A_UID,
        studentName: 'Student Alpha',
        opportunityId: 'opp_frontend_1',
        opportunityTitle: 'Frontend Engineering Intern',
        source: 'leaderboard',
        preventDuplicate: true,
      },
    });
    assert.equal(dupRes.status, 409);

    // No fake application record created when shortlisting from leaderboard
    const appsRes = await reqJson('GET', `/api/applications?studentId=${STUDENT_A_UID}`, {
      token: TOKEN_STUDENT_A,
    });
    assert.equal(appsRes.status, 200);
    assert.equal(appsRes.data.applications.length, 0);

    // Student portal (/api/shortlists/mine) receives shortlist immediately WITHOUT privateNotes or studentEmail
    const studentMineRes = await reqJson('GET', '/api/shortlists/mine', {
      token: TOKEN_STUDENT_A,
    });
    assert.equal(studentMineRes.status, 200);
    assert.equal(studentMineRes.data.shortlists.length, 1);
    const stuShortlist = studentMineRes.data.shortlists[0];
    assert.equal(stuShortlist.id, shortlistId);
    assert.equal(stuShortlist.companyName, 'Verified Tech Corp');
    assert.equal(stuShortlist.opportunityTitle, 'Frontend Engineering Intern');
    assert.equal(stuShortlist.source, 'leaderboard');
    assert.equal(stuShortlist.status, 'shortlisted');
    assert.equal(stuShortlist.privateNotes, undefined);
    assert.equal(stuShortlist.studentEmail, undefined);

    // Student B sees zero shortlists
    const studentBMine = await reqJson('GET', '/api/shortlists/mine', { token: TOKEN_STUDENT_B });
    assert.equal(studentBMine.status, 200);
    assert.equal(studentBMine.data.shortlists.length, 0);

    // Company retains full shortlist including privateNotes
    const compListRes = await reqJson('GET', `/api/shortlists?companyId=${COMPANY_APPROVED_UID}`, {
      token: TOKEN_COMPANY_APPROVED,
    });
    assert.equal(compListRes.status, 200);
    assert.equal(
      compListRes.data.shortlists.find((s: any) => s.id === shortlistId)?.privateNotes,
      'Top 1% on leaderboard; invite for technical round'
    );
  });

  it('2. Synchronizes /api/applications status changes (Shortlisted <-> Rejected) with /api/shortlists and student notifications', async () => {
    const applyRes = await reqJson('POST', '/api/applications', {
      token: TOKEN_STUDENT_B,
      body: {
        opportunityId: 'opp_frontend_1',
        studentName: 'Student Beta',
        studentEmail: 'student.b@virintern.test',
        coverMessage: 'Excited to contribute to frontend architecture.',
      },
    });
    assert.equal(applyRes.status, 200);
    const appId = applyRes.data.application.id;

    // Recruiter moves application to Shortlisted -> creates synced shortlist
    const shortlistStatusRes = await reqJson('POST', `/api/applications/${appId}/status`, {
      token: TOKEN_COMPANY_APPROVED,
      body: { status: 'Shortlisted', companyNotes: 'Great portfolio' },
    });
    assert.equal(shortlistStatusRes.status, 200);

    const stuBMine1 = await reqJson('GET', '/api/shortlists/mine', { token: TOKEN_STUDENT_B });
    assert.equal(stuBMine1.status, 200);
    assert.ok(stuBMine1.data.shortlists.some((s: any) => s.opportunityId === 'opp_frontend_1' && s.status === 'shortlisted'));

    // Recruiter later rejects application -> synced shortlist transitions to 'rejected' (no longer active Shortlisted)
    const rejectStatusRes = await reqJson('POST', `/api/applications/${appId}/status`, {
      token: TOKEN_COMPANY_APPROVED,
      body: { status: 'Rejected' },
    });
    assert.equal(rejectStatusRes.status, 200);

    const stuBMine2 = await reqJson('GET', '/api/shortlists/mine', { token: TOKEN_STUDENT_B });
    const syncedAfterReject = stuBMine2.data.shortlists.find((s: any) => s.opportunityId === 'opp_frontend_1');
    assert.equal(syncedAfterReject?.status, 'rejected');
  });

  it('3. Never fabricates welcome notifications on read, persists read/dismissal permanently, prevents eventKey resurrection, and isolates roles/users', async () => {
    // Fresh user fetch must NOT fabricate a welcome notification
    const initialStuA = await reqJson('GET', '/api/notifications?role=student', {
      token: TOKEN_STUDENT_A,
    });
    assert.equal(initialStuA.status, 200);
    // Should only have the shortlist notification created in Test 1, NO welcome notification
    assert.ok(!initialStuA.data.notifications.some((n: any) => n.type === 'welcome'));
    assert.ok(initialStuA.data.notifications.some((n: any) => n.type === 'shortlisted'));

    // Create deterministic notification with eventKey for Student A
    const createNotif = await reqJson('POST', '/api/notifications', {
      token: TOKEN_STUDENT_A,
      body: {
        userId: STUDENT_A_UID,
        recipientRole: 'student',
        type: 'welcome',
        title: 'Welcome to VirIntern',
        message: 'Choose a domain to begin.',
        eventKey: `welcome_${STUDENT_A_UID}`,
        link: 'dashboard',
      },
    });
    assert.equal(createNotif.status, 200);
    const welcomeId = createNotif.data.notification.id;

    // Duplicate eventKey write returns existing record without creating a second notification
    const dupNotif = await reqJson('POST', '/api/notifications', {
      token: TOKEN_STUDENT_A,
      body: {
        userId: STUDENT_A_UID,
        recipientRole: 'student',
        type: 'welcome',
        title: 'Welcome to VirIntern (Duplicate)',
        message: 'Should not duplicate.',
        eventKey: `welcome_${STUDENT_A_UID}`,
      },
    });
    assert.equal(dupNotif.status, 200);
    assert.equal(dupNotif.data.notification.id, welcomeId);

    // Role isolation: company role notifications vs student role notifications for same user
    await reqJson('POST', '/api/notifications', {
      token: TOKEN_STUDENT_A,
      body: {
        userId: STUDENT_A_UID,
        recipientRole: 'company',
        type: 'new_application',
        title: 'Recruiter Only Alert',
        message: 'Company role alert',
        eventKey: `comp_only_${STUDENT_A_UID}`,
      },
    });

    const studentFiltered = await reqJson('GET', '/api/notifications?role=student', {
      token: TOKEN_STUDENT_A,
    });
    assert.ok(!studentFiltered.data.notifications.some((n: any) => n.recipientRole === 'company'));

    // Student B cannot mark or dismiss Student A's notification
    const hijackRead = await reqJson('PATCH', `/api/notifications/${welcomeId}/read`, {
      token: TOKEN_STUDENT_B,
    });
    assert.equal(hijackRead.status, 403);

    // Student A marks read, then dismisses
    const markReadRes = await reqJson('PATCH', `/api/notifications/${welcomeId}/read`, {
      token: TOKEN_STUDENT_A,
    });
    assert.equal(markReadRes.status, 200);
    assert.equal(markReadRes.data.notification.isRead, true);
    assert.ok(markReadRes.data.notification.readAt);

    const dismissRes = await reqJson('PATCH', `/api/notifications/${welcomeId}/dismiss`, {
      token: TOKEN_STUDENT_A,
    });
    assert.equal(dismissRes.status, 200);
    assert.equal(dismissRes.data.notification.isDismissed, true);
    assert.ok(dismissRes.data.notification.dismissedAt);

    // Subsequent fetch (like page reload) excludes dismissed notification
    const afterDismiss = await reqJson('GET', '/api/notifications?role=student', {
      token: TOKEN_STUDENT_A,
    });
    assert.ok(!afterDismiss.data.notifications.some((n: any) => n.id === welcomeId));

    // Re-triggering same eventKey does NOT resurrect the dismissed notification
    await reqJson('POST', '/api/notifications', {
      token: TOKEN_STUDENT_A,
      body: {
        userId: STUDENT_A_UID,
        recipientRole: 'student',
        type: 'welcome',
        title: 'Welcome Back',
        message: 'Should stay dismissed.',
        eventKey: `welcome_${STUDENT_A_UID}`,
      },
    });
    const afterRetry = await reqJson('GET', '/api/notifications?role=student', {
      token: TOKEN_STUDENT_A,
    });
    assert.ok(!afterRetry.data.notifications.some((n: any) => n.id === welcomeId));
  });

  it('4. Confirms mobile viewport-safe classes across popovers, modals, and toasts', () => {
    const navbarSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/Navbar.tsx'), 'utf8');
    assert.match(navbarSrc, /fixed left-2 right-2 top-\[4\.25rem\] sm:absolute/);
    assert.match(navbarSrc, /max-h-\[calc\(100dvh-5rem\)\]/);
    assert.match(navbarSrc, /min-w-\[44px\] min-h-\[44px\]/);

    const toastSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/ToastProvider.tsx'), 'utf8');
    assert.match(toastSrc, /left-3 right-3 sm:left-auto sm:right-4/);

    for (const file of [
      'src/components/AuthModal.tsx',
      'src/components/LeaderboardView.tsx',
      'src/components/CompanyPortal.tsx',
      'src/components/OfferLetterAndGuideModals.tsx',
      'src/components/AdminPortal.tsx',
      'src/components/AdminDocumentTemplates.tsx',
      'src/components/AdminPricingMonetization.tsx',
      'src/components/VirInternStoreView.tsx',
    ]) {
      const content = fs.readFileSync(path.resolve(process.cwd(), file), 'utf8');
      assert.ok(content.includes('items-start sm:items-center'), `${file} missing mobile top-safe modal alignment`);
      assert.ok(content.includes('max-h-[90dvh]'), `${file} missing max-h-[90dvh] constraint`);
    }
  });
});
