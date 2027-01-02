import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import QRCode from 'qrcode';
import {
  DEFAULT_AMBASSADOR_SETTINGS,
  buildPublicAmbassadorLeaderboard,
  buildPublicVerificationProjection,
  buildReferralLink,
  checkReferralFraudGuard,
  computeAchievementLevel,
  computeAmbassadorBadges,
  computeAmbassadorWallet,
  computeIdVerificationStatus,
  computeProgramTimelineStages,
  computePurchaseCommission,
  computeRecognitionTier,
  generateAmbassadorCode,
  generateAmbassadorId,
  generateAmbassadorIdVerifyUrl,
  generateCertificateVerificationUrl,
  getActivityPoints,
  getNextAchievementTarget,
  getNextRecognitionTierTarget,
  maskEmailForPrivacy,
  maskPayoutDetails,
  sanitizeReferralCode,
  validateActivitySubmission,
  validateAmbassadorApplication,
  validateWithdrawalRequest,
} from './ambassadorUtils.ts';
import type {
  AmbassadorCommissionRecord,
  AmbassadorRecord,
  AmbassadorRewardAward,
  AmbassadorWithdrawalRecord,
} from '../types.ts';

function makeAmbassador(overrides: Partial<AmbassadorRecord> = {}): AmbassadorRecord {
  const now = new Date().toISOString();
  return {
    id: 'amb-1',
    ambassadorId: 'VA-2026-0001',
    userId: 'uid-amb-1',
    name: 'Ananya Rao',
    email: 'ananya.secret@example.com',
    phone: '+919999999999',
    college: 'RVCE',
    university: 'VTU',
    department: 'CSE',
    yearSemester: '6th Sem',
    linkedinUrl: 'https://www.linkedin.com/in/ananya',
    referralCode: 'AMB-ANAN01AB',
    status: 'active',
    totalReferrals: 10,
    verifiedRegistrations: 8,
    successfulPaidConversions: 3,
    totalConversionRevenue: 1200,
    rewardsEarned: 120,
    achievementLevel: 'bronze',
    badges: [],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeCommission(overrides: Partial<AmbassadorCommissionRecord> = {}): AmbassadorCommissionRecord {
  const now = new Date().toISOString();
  return {
    id: 'comm_1',
    ambassadorDocId: 'amb-1',
    ambassadorId: 'VA-2026-0001',
    referralCode: 'AMB-ANAN01AB',
    referredUserId: 'stu-1',
    referredEmailMasked: 'st***@college.edu',
    purchaseId: 'pur_1',
    purchaseSource: 'store',
    purchaseAmountInr: 1000,
    commissionPercent: 10,
    commissionAmountInr: 100,
    status: 'available',
    monthKey: '2026-12',
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

test('settings enforce 10% commission, ₹500 min withdrawal, and zero registration reward field', () => {
  assert.equal(DEFAULT_AMBASSADOR_SETTINGS.commissionPercent, 10);
  assert.equal(DEFAULT_AMBASSADOR_SETTINGS.minWithdrawalInr, 500);
  assert.equal('rewardPerVerifiedInr' in DEFAULT_AMBASSADOR_SETTINGS, false);
});

test('computePurchaseCommission calculates 10% only for positive eligible paid orders', () => {
  assert.equal(computePurchaseCommission(499, 10), 49.9);
  assert.equal(computePurchaseCommission(1000, 10), 100);
  assert.equal(computePurchaseCommission(0, 10), 0); // Free downloads earn ₹0
  assert.equal(computePurchaseCommission(-200, 10), 0);
  assert.equal(computePurchaseCommission(500, 0), 0);
});

test('computeAmbassadorWallet excludes reversed commissions and deducts only Paid withdrawals', () => {
  const now = new Date().toISOString();
  const commissions: AmbassadorCommissionRecord[] = [
    makeCommission({ id: 'c1', commissionAmountInr: 300, status: 'available' }),
    makeCommission({ id: 'c2', commissionAmountInr: 150, status: 'pending' }),
    makeCommission({ id: 'c3', commissionAmountInr: 200, status: 'reversed' }),
  ];
  const rewards: AmbassadorRewardAward[] = [
    {
      id: 'r1',
      ambassadorDocId: 'amb-1',
      ambassadorId: 'VA-2026-0001',
      ambassadorName: 'Ananya',
      type: 'cash_prize',
      title: 'Monthly Winner',
      description: '',
      amountInr: 500,
      awardedBy: 'admin',
      awardedAt: now,
    },
    {
      id: 'r2',
      ambassadorDocId: 'amb-1',
      ambassadorId: 'VA-2026-0001',
      ambassadorName: 'Ananya',
      type: 'free_ebook',
      title: 'DSA Ebook',
      description: '',
      amountInr: 0,
      awardedBy: 'admin',
      awardedAt: now,
    },
  ];
  const withdrawals: AmbassadorWithdrawalRecord[] = [
    {
      id: 'w1',
      ambassadorDocId: 'amb-1',
      ambassadorId: 'VA-2026-0001',
      ambassadorName: 'Ananya',
      ambassadorEmail: 'a@b.com',
      amountInr: 200,
      payoutMethod: 'upi',
      payoutDetailsMasked: 'UPI an***@oksbi',
      status: 'paid',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'w2',
      ambassadorDocId: 'amb-1',
      ambassadorId: 'VA-2026-0001',
      ambassadorName: 'Ananya',
      ambassadorEmail: 'a@b.com',
      amountInr: 500,
      payoutMethod: 'upi',
      payoutDetailsMasked: 'UPI an***@oksbi',
      status: 'approved', // NOT yet deducted until marked paid!
      createdAt: now,
      updatedAt: now,
    },
  ];

  const wallet = computeAmbassadorWallet({ commissions, rewards, withdrawals });
  assert.equal(wallet.commissionEarnings, 300);
  assert.equal(wallet.pendingCommission, 150);
  assert.equal(wallet.cashPrizesEarned, 500);
  assert.equal(wallet.totalLifetimeEarnings, 800);
  assert.equal(wallet.totalWithdrawn, 200);
  assert.equal(wallet.availableBalance, 600);
  assert.equal(wallet.hasActiveWithdrawalRequest, true);
});

test('validateWithdrawalRequest enforces ₹500 minimum, balance cap, duplicate lock, and UPI/Bank rules', () => {
  assert.notEqual(
    validateWithdrawalRequest({
      amountInr: 499,
      availableBalance: 1000,
      minWithdrawalInr: 500,
      hasActiveRequest: false,
      payoutMethod: 'upi',
      upiId: 'ananya@oksbi',
    }),
    null
  );
  assert.notEqual(
    validateWithdrawalRequest({
      amountInr: 600,
      availableBalance: 550,
      minWithdrawalInr: 500,
      hasActiveRequest: false,
      payoutMethod: 'upi',
      upiId: 'ananya@oksbi',
    }),
    null
  );
  assert.notEqual(
    validateWithdrawalRequest({
      amountInr: 500,
      availableBalance: 1000,
      minWithdrawalInr: 500,
      hasActiveRequest: true,
      payoutMethod: 'upi',
      upiId: 'ananya@oksbi',
    }),
    null
  );
  assert.equal(
    validateWithdrawalRequest({
      amountInr: 500,
      availableBalance: 1000,
      minWithdrawalInr: 500,
      hasActiveRequest: false,
      payoutMethod: 'upi',
      upiId: 'ananya@oksbi',
    }),
    null
  );
  assert.equal(
    validateWithdrawalRequest({
      amountInr: 500,
      availableBalance: 1000,
      minWithdrawalInr: 500,
      hasActiveRequest: false,
      payoutMethod: 'bank_transfer',
      bankAccountHolder: 'Ananya Rao',
      bankAccountNumber: '123456789012',
      bankIfsc: 'SBIN0001234',
      bankName: 'SBI',
    }),
    null
  );
  assert.equal(
    maskPayoutDetails({ payoutMethod: 'bank_transfer', bankAccountNumber: '123456789012', bankName: 'SBI' }),
    'SBI •••• 9012'
  );
});

test('buildPublicAmbassadorLeaderboard ranks by eligible completed purchase revenue and strips PII', () => {
  const list = buildPublicAmbassadorLeaderboard([
    makeAmbassador({ id: 'a1', ambassadorId: 'VA-1', name: 'ManySignupsNoSales', verifiedRegistrations: 100, totalConversionRevenue: 0, successfulPaidConversions: 0 }),
    makeAmbassador({ id: 'a2', ambassadorId: 'VA-2', name: 'TopSeller', verifiedRegistrations: 4, totalConversionRevenue: 2500, successfulPaidConversions: 5 }),
    makeAmbassador({ id: 'a3', ambassadorId: 'VA-3', name: 'Suspended', verifiedRegistrations: 50, totalConversionRevenue: 99999, status: 'suspended' }),
  ]);

  assert.equal(list.length, 2);
  assert.equal(list[0].ambassadorId, 'VA-2');
  assert.equal(list[0].rank, 1);
  assert.equal(list[0].totalConversionRevenue, 2500);
  assert.equal('email' in list[0], false);
  assert.equal('phone' in list[0], false);
  assert.equal('upiId' in list[0], false);
});

test('validateAmbassadorApplication, fraud guard, levels, and code helpers work', () => {
  assert.equal(
    validateAmbassadorApplication({
      fullName: 'Rohan Kulkarni',
      email: 'rohan@college.edu',
      phone: '+91 9876543210',
      college: 'BMSCE',
      university: 'VTU',
      department: 'ISE',
      yearSemester: '5th Semester',
      linkedinUrl: 'https://www.linkedin.com/in/rohan-k',
      motivation: 'I lead the coding club and want to guide juniors toward real virtual internships.',
    }),
    null
  );
  assert.equal(
    checkReferralFraudGuard({
      ambassador: makeAmbassador(),
      referredUserId: 'uid-amb-1',
      referredEmail: 'other@college.edu',
      existingReferredUserIds: new Set(),
    }).allowed,
    false
  );
  assert.equal(computeAchievementLevel(0, DEFAULT_AMBASSADOR_SETTINGS), 'starter');
  assert.ok(getNextAchievementTarget(1, DEFAULT_AMBASSADOR_SETTINGS));
  assert.ok(computeAmbassadorBadges({ verifiedRegistrations: 10, successfulPaidConversions: 2 }, DEFAULT_AMBASSADOR_SETTINGS).length >= 2);
  assert.equal(sanitizeReferralCode('  amb-test 01! '), 'AMB-TEST01');
  assert.equal(generateAmbassadorId(7, 2026), 'VA-2026-0007');
  assert.match(generateAmbassadorCode('Priya', 3), /^AMB-PRIY03[A-Z0-9]{2}$/);
  assert.equal(maskEmailForPrivacy('student.name@example.com'), 'st***@example.com');
  assert.equal(
    buildReferralLink('AMB-TEST01', 'https://virintern.in'),
    'https://virintern.in/?ref=AMB-TEST01'
  );
});

test('firestore.rules is balanced and secures all ambassador wallet, commission, ledger, and reward collections', () => {
  const rules = fs.readFileSync('firestore.rules', 'utf8');
  let depth = 0;
  for (const ch of rules) {
    if (ch === '{') depth++;
    if (ch === '}') depth--;
    assert.ok(depth >= 0, 'Unmatched closing brace in firestore.rules');
  }
  assert.equal(depth, 0, 'Unbalanced braces in firestore.rules');

  for (const col of [
    'ambassador_applications',
    'ambassadors',
    'ambassador_referrals',
    'ambassador_leaderboard_public',
    'ambassador_settings',
    'ambassador_certificates',
    'ambassador_commissions',
    'ambassador_withdrawals',
    'ambassador_ledger',
    'ambassador_competitions',
    'ambassador_rewards',
    'ambassador_activities',
    'ambassador_points',
    'ambassador_audit_logs',
    'ambassador_documents',
    'ambassador_verification_public',
  ]) {
    assert.ok(rules.includes(`match /${col}/`), `Missing rule block for ${col}`);
  }
  const pubBlockMatch = rules.match(/match \/ambassador_verification_public\/\{ambassadorId\}\s*\{[\s\S]*?\}/);
  assert.ok(pubBlockMatch, 'Expected ambassador_verification_public match block');
  const pubBlock = pubBlockMatch[0];
  assert.ok(pubBlock.includes('allow list: if false;'), 'Public verification collection must disallow listing');
  assert.ok(pubBlock.includes("!('email' in incoming())"), 'Public verification writes must reject email');
  assert.ok(pubBlock.includes("!('phone' in incoming())"), 'Public verification writes must reject phone');
  assert.ok(pubBlock.includes("!('referralCode' in incoming())"), 'Public verification writes must reject referralCode');
});

test('2027 helpers: recognition tiers, activity validation, points, timeline & cert verification URL', () => {
  assert.equal(computeRecognitionTier(0, DEFAULT_AMBASSADOR_SETTINGS), 'member');
  assert.equal(computeRecognitionTier(20, DEFAULT_AMBASSADOR_SETTINGS), 'active');
  assert.equal(computeRecognitionTier(75, DEFAULT_AMBASSADOR_SETTINGS), 'outstanding');
  assert.equal(computeRecognitionTier(150, DEFAULT_AMBASSADOR_SETTINGS), 'star');
  assert.equal(getNextRecognitionTierTarget(10, DEFAULT_AMBASSADOR_SETTINGS)?.nextLabel, 'Active Ambassador');
  assert.equal(getNextRecognitionTierTarget(200, DEFAULT_AMBASSADOR_SETTINGS), null);

  assert.equal(getActivityPoints('awareness_campaign', DEFAULT_AMBASSADOR_SETTINGS), 15);
  assert.equal(getActivityPoints('community_event', DEFAULT_AMBASSADOR_SETTINGS), 20);
  assert.equal(getActivityPoints('feedback_report', DEFAULT_AMBASSADOR_SETTINGS), 10);

  assert.equal(
    validateActivitySubmission({
      title: 'VTU Campus Orientation',
      type: 'community_event',
      description: 'Hosted an interactive orientation session for 60 students covering internships and learning paths.',
      activityDate: '2027-01-15',
      studentsReached: 60,
      evidenceUrl: 'https://linkedin.com/posts/virintern-campus',
    }),
    null
  );
  assert.notEqual(
    validateActivitySubmission({
      title: 'Bad URL Activity',
      type: 'awareness_campaign',
      description: 'Attempted to attach a javascript protocol link which must be rejected.',
      activityDate: '2027-01-15',
      evidenceUrl: 'javascript:alert(1)',
    }),
    null
  );

  const stages = computeProgramTimelineStages('2027-01-01', '2027-03-31', Date.parse('2027-02-15T00:00:00Z'));
  assert.equal(stages.length, 3);
  assert.equal(stages[0].status, 'completed');
  assert.equal(stages[1].status, 'active');
  assert.equal(stages[2].status, 'upcoming');

  assert.equal(
    generateCertificateVerificationUrl('vir-amb-appt-2027-abc123', 'https://virintern.in'),
    'https://virintern.in/ambassador?verifyCert=VIR-AMB-APPT-2027-ABC123'
  );
});

test('no ₹25 registration reward or rewardPerVerifiedInr remains in ambassador code', () => {
  const files = [
    'src/types.ts',
    'src/utils/ambassadorUtils.ts',
    'src/server/ambassadorRoutes.ts',
    'src/services/ambassadorService.ts',
    'src/components/AmbassadorPage.tsx',
    'src/components/AmbassadorPortalDashboard.tsx',
    'src/components/AdminAmbassadorPanel.tsx',
  ];
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    assert.equal(content.includes('₹25'), false, `${file} must not display ₹25`);
    const codeWithoutComments = content.replace(/\/\/.*$/gm, '');
    assert.equal(
      codeWithoutComments.includes('rewardPerVerifiedInr'),
      false,
      `${file} must not reference rewardPerVerifiedInr`
    );
  }
});

test('E2E Scenarios A–L: full Ambassador lifecycle, Firestore sync, ID resolution, idempotency, commissions & withdrawals', async () => {
  const expressMod = await import('express');
  const http = await import('node:http');
  const { registerAmbassadorRoutes } = await import('../server/ambassadorRoutes.ts');

  // Simulated remote Firestore database (pre-seeded to verify cold-start sync!)
  const remoteDb = new Map<string, Map<string, Record<string, any>>>();
  const getCol = (name: string) => {
    if (!remoteDb.has(name)) remoteDb.set(name, new Map());
    return remoteDb.get(name)!;
  };

  // Seed a legacy pre-existing Firestore application & ambassador whose local JSON cache is EMPTY
  const seededAppId = 'amb_app_seeded_1';
  getCol('ambassador_applications').set(seededAppId, {
    id: seededAppId,
    applicantUid: 'uid-legacy-1',
    fullName: 'Legacy Student',
    email: 'legacy@college.edu',
    phone: '+919000000001',
    college: 'MSRIT',
    university: 'VTU',
    department: 'CSE',
    yearSemester: '7th Sem',
    linkedinUrl: 'https://www.linkedin.com/in/legacy-student',
    motivation: 'Excited to lead VirIntern campus workshops and mentor juniors.',
    status: 'pending',
    createdAt: '2026-11-01T10:00:00.000Z',
    updatedAt: '2026-11-01T10:00:00.000Z',
  });

  const localFiles = new Map<string, any>();
  const app = expressMod.default();
  app.use(expressMod.default.json());

  const tokens: Record<string, { uid: string; email: string; emailVerified: boolean; admin?: boolean }> = {
    'tok-admin': { uid: 'uid-admin', email: 'admin@virintern.in', emailVerified: true, admin: true },
    'tok-student': { uid: 'uid-student-a', email: 'aarav@college.edu', emailVerified: true },
    'tok-buyer': { uid: 'uid-buyer-1', email: 'buyer1@college.edu', emailVerified: true },
    'tok-buyer-2': { uid: 'uid-buyer-2', email: 'buyer2@college.edu', emailVerified: true },
  };

  const dispatchedNotifications: Array<{ userId?: string; title?: string; message?: string; eventKey?: string }> = [];
  const hooks = registerAmbassadorRoutes(app, {
    loadJsonFile: (_name, fallback) => fallback,
    saveJsonFile: (name, data) => localFiles.set(name, structuredClone(data)),
    verifyFirebaseAuthRequest: async (req) => {
      const auth = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
      return tokens[auth] || null;
    },
    isServerAuthorizedAdminForRequest: async (_req, user) => Boolean(user && (user as any).admin),
    lookupRateLimiter: (_req, _res, next) => next(),
    paymentRateLimiter: (_req, _res, next) => next(),
    dispatchNotification: async (params) => {
      dispatchedNotifications.push({
        userId: params.userId,
        title: params.title,
        message: params.message,
        eventKey: params.eventKey,
      });
    },
    firestoreAdapter: {
      isConfigured: () => true,
      getDocument: async (col, id) => {
        const doc = getCol(col).get(id);
        return doc ? (structuredClone(doc) as any) : null;
      },
      saveDocument: async (col, id, data) => {
        getCol(col).set(id, structuredClone(data));
        return true;
      },
      saveDocumentWithResult: async (col, id, data) => {
        getCol(col).set(id, structuredClone(data));
        return { ok: true, status: 200 };
      },
      deleteDocument: async (col, id) => {
        getCol(col).delete(id);
        return true;
      },
      deleteDocumentWithResult: async (col, id) => {
        getCol(col).delete(id);
        return { ok: true, status: 200 };
      },
      listDocuments: async (col) => ({
        ok: true,
        docs: Array.from(getCol(col).entries()).map(([id, data]) => ({
          id,
          data: structuredClone(data) as any,
        })),
      }),
      queryByField: async (col, fieldPath, value) => ({
        ok: true,
        docs: Array.from(getCol(col).entries())
          .filter(([, data]) => data[fieldPath] === value)
          .map(([id, data]) => ({ id, data: structuredClone(data) as any })),
      }),
    },
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const reqJson = async (path: string, opts: RequestInit = {}) => {
    const res = await fetch(`${baseUrl}${path}`, {
      ...opts,
      headers: {
        'Content-Type': 'application/json',
        ...(opts.headers || {}),
      },
    });
    const body: any = await res.json().catch(() => ({}));
    return { status: res.status, body };
  };

  try {
    // Non-admin blocked from admin endpoints (Security check)
    const unauthAdmin = await reqJson('/api/ambassador/admin/overview', {
      headers: { Authorization: 'Bearer tok-student' },
    });
    assert.equal(unauthAdmin.status, 403);

    // Scenario A: Student submits application
    const applyRes = await reqJson('/api/ambassador/apply', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-student' },
      body: JSON.stringify({
        fullName: 'Aarav Sharma',
        email: 'aarav@college.edu',
        phone: '+919876543210',
        college: 'RVCE',
        university: 'VTU',
        department: 'CSE',
        yearSemester: '6th Sem',
        linkedinUrl: 'https://www.linkedin.com/in/aarav-sharma',
        motivation: 'I run the developer club at RVCE and want to help peers grow with VirIntern.',
      }),
    });
    assert.equal(applyRes.status, 201);
    const appId = applyRes.body.application.id;
    assert.equal(applyRes.body.firestoreSynced, true);

    // Scenario B: Both seeded Firestore app AND new student app appear in admin overview
    const overview1 = await reqJson('/api/ambassador/admin/overview', {
      headers: { Authorization: 'Bearer tok-admin' },
    });
    assert.equal(overview1.status, 200);
    assert.equal(overview1.body.applications.length, 2);
    assert.equal(overview1.body.storageStatus.lastSyncOk, true);
    assert.ok(overview1.body.applications.some((a: any) => a.id === seededAppId));
    assert.ok(overview1.body.applications.some((a: any) => a.id === appId));

    // Reject seeded app and verify rejection reason saved
    const rejectRes = await reqJson(`/api/ambassador/admin/applications/${seededAppId}/review`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin' },
      body: JSON.stringify({ decision: 'reject', adminNote: 'Incomplete LinkedIn details.' }),
    });
    assert.equal(rejectRes.status, 200);
    assert.equal(rejectRes.body.application.status, 'rejected');
    assert.equal(rejectRes.body.application.adminNote, 'Incomplete LinkedIn details.');

    // Scenario C & D: Admin approves application → ambassador profile created with stable ID
    const approve1 = await reqJson(`/api/ambassador/admin/applications/${appId}/review`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin' },
      body: JSON.stringify({ decision: 'approve', adminNote: 'Great campus reach!' }),
    });
    assert.equal(approve1.status, 200);
    const amb = approve1.body.ambassador;
    assert.equal(amb.id, 'uid-student-a'); // stable independent ID (not custom code)
    assert.equal(amb.applicationId, appId);
    assert.equal(amb.status, 'active');
    assert.ok(amb.referralCode);
    assert.ok(amb.ambassadorId.startsWith('VA-'));

    // Duplicate approve click is strictly idempotent (no duplicate profile, same codes!)
    const approve2 = await reqJson(`/api/ambassador/admin/applications/${appId}/review`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin' },
      body: JSON.stringify({ decision: 'approve' }),
    });
    assert.equal(approve2.status, 200);
    assert.equal(approve2.body.alreadyApproved, true);
    assert.equal(approve2.body.ambassador.id, amb.id);
    assert.equal(approve2.body.ambassador.ambassadorId, amb.ambassadorId);
    assert.equal(approve2.body.ambassador.referralCode, amb.referralCode);
    assert.equal(getCol('ambassadors').size, 1);

    // Scenario E: Manage lookup works via doc ID, custom ambassadorId, AND Firebase Auth UID
    for (const lookupId of [amb.id, amb.ambassadorId, amb.userId]) {
      const detail = await reqJson(`/api/ambassador/admin/ambassadors/${encodeURIComponent(lookupId)}`, {
        headers: { Authorization: 'Bearer tok-admin' },
      });
      assert.equal(detail.status, 200, `Expected lookup to succeed for ${lookupId}`);
      assert.equal(detail.body.ambassador.id, amb.id);
      assert.equal(detail.body.application.id, appId);
    }

    // Edit ambassador profile details
    const editRes = await reqJson(`/api/ambassador/admin/ambassadors/${encodeURIComponent(amb.ambassadorId)}`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer tok-admin' },
      body: JSON.stringify({ college: 'RV College of Engineering', department: 'AI & ML' }),
    });
    assert.equal(editRes.status, 200);
    assert.equal(editRes.body.ambassador.college, 'RV College of Engineering');
    assert.equal(editRes.body.ambassador.id, amb.id); // Doc ID immutable!

    // Scenario F: Suspend ambassador removes them from public leaderboard & blocks code
    const suspendRes = await reqJson(`/api/ambassador/admin/ambassadors/${amb.id}/status`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer tok-admin' },
      body: JSON.stringify({ status: 'suspended' }),
    });
    assert.equal(suspendRes.status, 200);
    assert.equal(suspendRes.body.ambassador.status, 'suspended');
    assert.equal(getCol('ambassador_leaderboard_public').size, 0);

    const suspendedCode = await reqJson(`/api/ambassador/validate-code/${amb.referralCode}`);
    assert.equal(suspendedCode.body.valid, false);

    // Scenario G: Reactivate ambassador restores code & leaderboard
    const reactivateRes = await reqJson(`/api/ambassador/admin/ambassadors/${amb.ambassadorId}/status`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer tok-admin' },
      body: JSON.stringify({ status: 'active' }),
    });
    assert.equal(reactivateRes.status, 200);
    assert.equal(reactivateRes.body.ambassador.status, 'active');

    // Scenario H: Self-referral blocked; valid student referral attributed (₹0 cash reward)
    const selfRef = await reqJson('/api/ambassador/referrals/attribute', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-student' },
      body: JSON.stringify({ referralCode: amb.referralCode }),
    });
    assert.equal(selfRef.status, 400);
    assert.equal(selfRef.body.code, 'self_referral');

    const buyerRef = await reqJson('/api/ambassador/referrals/attribute', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-buyer' },
      body: JSON.stringify({ referralCode: amb.referralCode }),
    });
    assert.equal(buyerRef.status, 200);
    assert.equal(buyerRef.body.attributed, true);
    assert.equal(buyerRef.body.referral.rewardAmount, 0);

    // Scenario I: Zero-value/free order creates 0 commission; qualifying paid order creates EXACTLY 1 (10%) commission
    await hooks.recordPaidConversion({
      userId: 'uid-buyer-1',
      purchaseId: 'free_order_1',
      source: 'store',
      amountInr: 0,
    });
    assert.equal(getCol('ambassador_commissions').size, 0);

    await hooks.recordPaidConversion({
      userId: 'uid-buyer-1',
      purchaseId: 'pur_paid_6000',
      source: 'store',
      amountInr: 6000,
      razorpayOrderId: 'order_123',
      razorpayPaymentId: 'pay_123',
    });
    // Duplicate webhook replay with same payment ID must NOT create a second commission
    await hooks.recordPaidConversion({
      userId: 'uid-buyer-1',
      purchaseId: 'pur_paid_6000_dup',
      source: 'store',
      amountInr: 6000,
      razorpayOrderId: 'order_123',
      razorpayPaymentId: 'pay_123',
    });
    assert.equal(getCol('ambassador_commissions').size, 1);
    const commDoc = Array.from(getCol('ambassador_commissions').values())[0];
    assert.equal(commDoc.commissionAmountInr, 600);
    assert.equal(commDoc.commissionPercent, 10);

    // Scenario J: Ambassador requests withdrawal of ₹500 (available: ₹600)
    const wdRes = await reqJson('/api/ambassador/withdrawals/request', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-student' },
      body: JSON.stringify({
        amountInr: 500,
        payoutMethod: 'upi',
        upiId: 'aarav@oksbi',
      }),
    });
    assert.equal(wdRes.status, 201);
    assert.equal(wdRes.body.wallet.availableBalance, 600); // Not deducted yet!
    const wdId = wdRes.body.withdrawal.id;

    // Duplicate withdrawal request blocked while active
    const dupWd = await reqJson('/api/ambassador/withdrawals/request', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-student' },
      body: JSON.stringify({ amountInr: 100, payoutMethod: 'upi', upiId: 'aarav@oksbi' }),
    });
    assert.equal(dupWd.status, 409);

    // Scenario K: Admin approves then marks Paid with UTR; wallet deducts cleanly to ₹100
    const wdApprove = await reqJson(`/api/ambassador/admin/withdrawals/${wdId}/review`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin' },
      body: JSON.stringify({ action: 'approve' }),
    });
    assert.equal(wdApprove.status, 200);
    assert.equal(wdApprove.body.withdrawal.status, 'approved');

    const wdPay = await reqJson(`/api/ambassador/admin/withdrawals/${wdId}/review`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin' },
      body: JSON.stringify({ action: 'mark_paid', transactionReference: 'UTR2026123456' }),
    });
    assert.equal(wdPay.status, 200);
    assert.equal(wdPay.body.withdrawal.status, 'paid');
    assert.equal(wdPay.body.ambassador.wallet.availableBalance, 100);
    assert.equal(wdPay.body.ambassador.wallet.totalWithdrawn, 500);

    // Duplicate payout blocked
    const wdPayDup = await reqJson(`/api/ambassador/admin/withdrawals/${wdId}/review`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin' },
      body: JSON.stringify({ action: 'mark_paid', transactionReference: 'UTR999' }),
    });
    assert.equal(wdPayDup.status, 409);

    // Scenario L: Admin dashboard overview counts are 100% accurate from real records
    const overviewFinal = await reqJson('/api/ambassador/admin/overview', {
      headers: { Authorization: 'Bearer tok-admin' },
    });
    assert.equal(overviewFinal.body.applications.length, 2);
    assert.equal(overviewFinal.body.ambassadors.length, 1);
    assert.equal(overviewFinal.body.referrals.length, 1);
    assert.equal(overviewFinal.body.commissions.length, 1);
    assert.equal(overviewFinal.body.withdrawals.length, 1);
    assert.equal(overviewFinal.body.monthlySales.length, 1);
    assert.equal(overviewFinal.body.monthlySales[0].revenueInr, 6000);
    assert.equal(overviewFinal.body.monthlySales[0].commissionInr, 600);
    assert.equal(overviewFinal.body.ledger.length >= 2, true);

    // Scenario M (2027): Auto-issued appointment certificate exists & Lead is NEVER auto-assigned
    assert.equal(overviewFinal.body.ambassadors[0].designation, 'Student Ambassador');
    const apptCert = overviewFinal.body.certificates.find((c: any) => c.certificateType === 'appointment');
    assert.ok(apptCert, 'Expected appointment certificate auto-issued on approval');
    const verifyAppt = await reqJson(`/api/ambassador/certificates/verify/${apptCert.certificateId}`);
    assert.equal(verifyAppt.status, 200);
    assert.equal(verifyAppt.body.valid, true);

    // Scenario N (2027): Unapproved user blocked from submitting activities (403)
    const unapprovedAct = await reqJson('/api/ambassador/activities', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-buyer-2' },
      body: JSON.stringify({
        title: 'Unauthorized Session',
        type: 'awareness_campaign',
        description: 'Attempting to log a campus activity without being an approved ambassador.',
        activityDate: '2027-01-20',
      }),
    });
    assert.equal(unapprovedAct.status, 403);

    // Scenario O (2027): Approved ambassador submits activity, duplicate blocked (409)
    const actPayload = {
      title: 'RVCE AI Workshop Intro',
      type: 'community_event',
      description: 'Introduced 80 engineering students to VirIntern structured internships and projects.',
      activityDate: '2027-01-22',
      studentsReached: 80,
      evidenceUrl: 'https://www.linkedin.com/posts/rvce-virintern',
    };
    const actRes = await reqJson('/api/ambassador/activities', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-student' },
      body: JSON.stringify(actPayload),
    });
    assert.equal(actRes.status, 201);
    const actId = actRes.body.activity.id;

    const dupAct = await reqJson('/api/ambassador/activities', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-student' },
      body: JSON.stringify(actPayload),
    });
    assert.equal(dupAct.status, 409);

    // Scenario P (2027): Admin approves activity → points awarded ONCE (20 pts), idempotent on repeat
    const actApprove1 = await reqJson(`/api/ambassador/admin/activities/${actId}/review`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin' },
      body: JSON.stringify({ decision: 'approved', adminFeedback: 'Great turnout!' }),
    });
    assert.equal(actApprove1.status, 200);
    assert.equal(actApprove1.body.ambassador.performancePoints, 20);
    assert.equal(actApprove1.body.ambassador.verifiedActivitiesCount, 1);
    assert.equal(actApprove1.body.ambassador.recognitionTier, 'active');

    const actApprove2 = await reqJson(`/api/ambassador/admin/activities/${actId}/review`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin' },
      body: JSON.stringify({ decision: 'approved' }),
    });
    assert.equal(actApprove2.status, 200);
    assert.equal(actApprove2.body.ambassador.performancePoints, 20); // No double award!

    // Scenario Q (2027): Manual points requires reason; valid manual adjustment adds audited points
    const badPts = await reqJson(`/api/ambassador/admin/ambassadors/${amb.id}/points`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin' },
      body: JSON.stringify({ points: 10, reason: '' }),
    });
    assert.equal(badPts.status, 400);

    const adjPts = await reqJson(`/api/ambassador/admin/ambassadors/${amb.id}/points`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin' },
      body: JSON.stringify({ points: 55, reason: 'Exceptional campus meetup coordination' }),
    });
    assert.equal(adjPts.status, 201);
    assert.equal(adjPts.body.ambassador.performancePoints, 75);
    assert.equal(adjPts.body.ambassador.recognitionTier, 'outstanding');

    // Scenario R (2027): Referral verification + milestones award idempotent points
    const refId = overviewFinal.body.referrals[0].id;
    const verRef = await reqJson(`/api/ambassador/admin/referrals/${refId}/verify`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin' },
      body: JSON.stringify({ action: 'verify' }),
    });
    assert.equal(verRef.status, 200);
    assert.equal(verRef.body.ambassador.performancePoints, 80); // +5 verified reg

    const msProfile = await reqJson(`/api/ambassador/admin/referrals/${refId}/milestone`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin' },
      body: JSON.stringify({ milestone: 'profile_complete' }),
    });
    assert.equal(msProfile.status, 200);
    assert.equal(msProfile.body.ambassador.performancePoints, 85); // +5
    assert.equal(msProfile.body.ambassador.activeReferredStudents, 1);

    const msProject = await reqJson(`/api/ambassador/admin/referrals/${refId}/milestone`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin' },
      body: JSON.stringify({ milestone: 'project_completed' }),
    });
    assert.equal(msProject.status, 200);
    assert.equal(msProject.body.ambassador.performancePoints, 95); // +10
    assert.equal(msProject.body.ambassador.completedProjectsCount, 1);

    // Scenario S (2027): Admin Lead promotion, multi-type cert issuance, unique serials, revoke check
    const promoteRes = await reqJson(`/api/ambassador/admin/ambassadors/${amb.id}`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer tok-admin' },
      body: JSON.stringify({
        designation: 'Lead Campus Ambassador',
        designationNote: 'Consistent mentorship and leadership.',
      }),
    });
    assert.equal(promoteRes.status, 200);
    assert.equal(promoteRes.body.ambassador.designation, 'Lead Campus Ambassador');

    const leadCert = await reqJson(`/api/ambassador/admin/ambassadors/${amb.id}/certificate`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin' },
      body: JSON.stringify({ action: 'issue', certificateType: 'lead' }),
    });
    assert.equal(leadCert.status, 200);
    assert.notEqual(leadCert.body.certificate.certificateId, apptCert.certificateId);

    const revokeLead = await reqJson(`/api/ambassador/admin/ambassadors/${amb.id}/certificate`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin' },
      body: JSON.stringify({
        action: 'revoke',
        certificateType: 'lead',
        certificateId: leadCert.body.certificate.certificateId,
        reason: 'Issued for review test',
      }),
    });
    assert.equal(revokeLead.status, 200);
    const verifyRevoked = await reqJson(
      `/api/ambassador/certificates/verify/${leadCert.body.certificate.certificateId}`
    );
    assert.equal(verifyRevoked.body.valid, false);

    // Scenario T (2027): Filtered leaderboard, hidden draft competition, portal payload, notifications & audit logs
    const compHidden = await reqJson('/api/ambassador/admin/competitions', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin' },
      body: JSON.stringify({
        title: 'Internal Draft Challenge',
        monthKey: '2027-01',
        targetRevenueInr: 10000,
        targetSalesCount: 10,
        prizePoolInr: 3000,
        eligibilityNote: 'Pending approval',
        approvedForDisplay: false,
        status: 'active',
      }),
    });
    assert.equal(compHidden.status, 201);

    const portalRes = await reqJson('/api/ambassador/me', {
      headers: { Authorization: 'Bearer tok-student' },
    });
    assert.equal(portalRes.status, 200);
    assert.equal(portalRes.body.activities.length, 1);
    assert.ok(portalRes.body.pointsHistory.length >= 5);
    assert.ok(portalRes.body.certificates.length >= 2);
    assert.ok(portalRes.body.achievements.length >= 1);
    assert.equal(
      portalRes.body.competitions.some((c: any) => c.title === 'Internal Draft Challenge'),
      false
    );

    const lbCohort = await reqJson('/api/ambassador/leaderboard?scope=cohort&cohort=January%E2%80%93March%202027');
    assert.equal(lbCohort.status, 200);
    assert.equal(lbCohort.body.entries.length, 1);
    assert.equal(lbCohort.body.entries[0].performancePoints, 95);
    assert.equal(lbCohort.body.entries[0].designation, 'Lead Campus Ambassador');
    assert.equal('email' in lbCohort.body.entries[0], false);

    assert.ok(dispatchedNotifications.length >= 6, 'Expected notifications dispatched for key lifecycle events');
    assert.ok(getCol('ambassador_audit_logs').size >= 5, 'Expected audit logs recorded for admin actions');

    // Suspended ambassador blocked from submitting new activities
    await reqJson(`/api/ambassador/admin/ambassadors/${amb.id}/status`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer tok-admin' },
      body: JSON.stringify({ status: 'suspended' }),
    });
    const suspendedAct = await reqJson('/api/ambassador/activities', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-student' },
      body: JSON.stringify({
        title: 'Blocked Activity After Suspend',
        type: 'feedback_report',
        description: 'This activity must be rejected because the ambassador account is suspended.',
        activityDate: '2027-02-01',
      }),
    });
    assert.equal(suspendedAct.status, 403);

    // Scenario U (ID Card & Letter): Suspended ambassador verifies as SUSPENDED (never VALID) and zero PII exposed
    const verifySuspended = await reqJson(`/api/ambassador/verify/${amb.ambassadorId}`);
    assert.equal(verifySuspended.status, 200);
    assert.equal(verifySuspended.body.status, 'SUSPENDED');
    assert.equal(verifySuspended.body.verified, false);
    assert.equal('email' in verifySuspended.body, false);
    assert.equal('phone' in verifySuspended.body, false);
    assert.equal('referralCode' in verifySuspended.body, false);
    assert.equal('rewardsEarned' in verifySuspended.body, false);

    // Reactivate ambassador for remaining ID Card & Appointment Letter verification tests
    await reqJson(`/api/ambassador/admin/ambassadors/${amb.id}/status`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer tok-admin' },
      body: JSON.stringify({ status: 'active' }),
    });

    // Scenario V (ID Card & Letter): Auto-generated docs exist, no duplicates on retry, owner & admin can access
    const idCardDoc = portalRes.body.idCard;
    const letterDoc = portalRes.body.appointmentLetter;
    assert.ok(idCardDoc, 'Expected Digital ID Card auto-generated on approval');
    assert.ok(letterDoc, 'Expected Official Appointment Letter auto-generated on approval');
    assert.match(idCardDoc.serialNumber, /^VIR-ID-\d{4}-/);
    assert.match(letterDoc.serialNumber, /^VIR-LTR-\d{4}-/);
    assert.equal(idCardDoc.status, 'active');
    assert.equal(letterDoc.status, 'active');
    assert.equal(
      idCardDoc.verificationUrl,
      `https://virintern.in/verify-ambassador/${encodeURIComponent(amb.ambassadorId)}`
    );

    const docsReadyNotif = dispatchedNotifications.filter((n) =>
      String(n.eventKey || '').startsWith(`amb_docs_ready_${amb.id}`)
    );
    assert.equal(docsReadyNotif.length, 1, 'Expected idempotent documents-ready notification');

    // Repeat approve retry must NOT create duplicate ID cards or appointment letters
    const appIdToRetry = overviewFinal.body.applications.find((a: any) => a.status === 'approved').id;
    const retryApprove = await reqJson(`/api/ambassador/admin/applications/${appIdToRetry}/review`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin' },
      body: JSON.stringify({ decision: 'approve' }),
    });
    assert.equal(retryApprove.status, 200);
    assert.equal(retryApprove.body.alreadyApproved, true);
    assert.equal(retryApprove.body.documents.length, 2, 'Retry must NOT duplicate generated documents');

    // Scenario W (ID Card & Letter): Cross-ambassador / unauthorized document access blocked (403)
    const crossAccess = await reqJson(`/api/ambassador/documents/${idCardDoc.id}`, {
      headers: { Authorization: 'Bearer tok-buyer-2' },
    });
    assert.equal(crossAccess.status, 403);

    const ownerAccess = await reqJson(`/api/ambassador/documents/${idCardDoc.id}`, {
      headers: { Authorization: 'Bearer tok-student' },
    });
    assert.equal(ownerAccess.status, 200);
    assert.equal(ownerAccess.body.document.serialNumber, idCardDoc.serialNumber);

    const adminAccess = await reqJson(`/api/ambassador/documents/${letterDoc.id}`, {
      headers: { Authorization: 'Bearer tok-admin' },
    });
    assert.equal(adminAccess.status, 200);

    // Scenario X (ID Card & Letter): Public verification VALID (zero PII) & invalid ID NOT_FOUND (404)
    const verifyValid = await reqJson(`/api/ambassador/verify/${amb.ambassadorId}`);
    assert.equal(verifyValid.status, 200);
    assert.equal(verifyValid.body.status, 'VALID');
    assert.equal(verifyValid.body.verified, true);
    assert.equal(verifyValid.body.ambassadorId, amb.ambassadorId);
    assert.equal('email' in verifyValid.body, false);
    assert.equal('phone' in verifyValid.body, false);
    assert.equal('referralCode' in verifyValid.body, false);

    const verifyMissing = await reqJson('/api/ambassador/verify/VA-2027-9999');
    assert.equal(verifyMissing.status, 404);
    assert.equal(verifyMissing.body.status, 'NOT_FOUND');
    assert.equal(verifyMissing.body.verified, false);

    // Scenario Y (ID Card & Letter): Non-admin blocked from revoke/regenerate; admin revoke requires reason
    const nonAdminRegen = await reqJson(`/api/ambassador/admin/ambassadors/${amb.id}/documents/regenerate`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-student' },
      body: JSON.stringify({ type: 'both' }),
    });
    assert.equal(nonAdminRegen.status, 403);

    const badRevoke = await reqJson(`/api/ambassador/admin/ambassadors/${amb.id}/documents/revoke`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin' },
      body: JSON.stringify({ type: 'id_card', reason: '' }),
    });
    assert.equal(badRevoke.status, 400);

    const okRevoke = await reqJson(`/api/ambassador/admin/ambassadors/${amb.id}/documents/revoke`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin' },
      body: JSON.stringify({ type: 'id_card', reason: 'Name spelling correction requested' }),
    });
    assert.equal(okRevoke.status, 200);
    assert.equal(okRevoke.body.verificationStatus, 'REVOKED');

    const verifyAfterRevoke = await reqJson(`/api/ambassador/verify/${amb.ambassadorId}`);
    assert.equal(verifyAfterRevoke.status, 200);
    assert.equal(verifyAfterRevoke.body.status, 'REVOKED');
    assert.equal(verifyAfterRevoke.body.verified, false);

    // Scenario Z (ID Card & Letter): Admin reissue supersedes old version, issues v2, restores VALID
    const reissueRes = await reqJson(`/api/ambassador/admin/ambassadors/${amb.id}/documents/regenerate`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-admin' },
      body: JSON.stringify({
        type: 'id_card',
        action: 'reissue',
        reason: 'Corrected college details',
      }),
    });
    assert.equal(reissueRes.status, 200);
    assert.equal(reissueRes.body.idCard.version, 2);
    assert.equal(reissueRes.body.idCard.status, 'active');
    assert.notEqual(reissueRes.body.idCard.serialNumber, idCardDoc.serialNumber);
    assert.equal(reissueRes.body.verificationStatus, 'VALID');

    const verifyRestored = await reqJson(`/api/ambassador/verify/${amb.ambassadorId}`);
    assert.equal(verifyRestored.body.status, 'VALID');
    assert.equal(verifyRestored.body.verified, true);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('ID card verification helpers handle VALID, EXPIRED, SUSPENDED, REVOKED, NOT_FOUND precedence', () => {
  assert.equal(generateAmbassadorIdVerifyUrl('va-2027-0001'), 'https://virintern.in/verify-ambassador/VA-2027-0001');
  assert.equal(computeIdVerificationStatus(null, null), 'NOT_FOUND');
  assert.equal(
    computeIdVerificationStatus(
      { status: 'active', programEndDate: '2027-03-31' },
      { status: 'active', validUntil: '2027-03-31' },
      Date.parse('2027-02-15T12:00:00.000Z')
    ),
    'VALID'
  );
  assert.equal(
    computeIdVerificationStatus(
      { status: 'active', programEndDate: '2027-03-31' },
      { status: 'active', validUntil: '2027-03-31' },
      Date.parse('2027-04-02T00:00:00.000Z')
    ),
    'EXPIRED'
  );
  assert.equal(
    computeIdVerificationStatus(
      { status: 'suspended', programEndDate: '2027-03-31' },
      { status: 'active', validUntil: '2027-03-31' },
      Date.parse('2027-02-15T12:00:00.000Z')
    ),
    'SUSPENDED'
  );
  assert.equal(
    computeIdVerificationStatus(
      { status: 'suspended', programEndDate: '2027-03-31' },
      { status: 'revoked', validUntil: '2027-03-31' },
      Date.parse('2027-02-15T12:00:00.000Z')
    ),
    'REVOKED'
  );
});

test('buildPublicVerificationProjection strips all PII and preserves required public fields', () => {
  const amb = makeAmbassador({
    ambassadorId: 'VA-2027-0001',
    name: 'Style and Shelves',
    college: 'Bangalore Institute of Technology',
    email: 'private.student@example.com',
    phone: '+919876500000',
    referralCode: 'AMB-PRIVATE01',
    programStartDate: '2027-01-01',
    programEndDate: '2027-03-31',
    status: 'active',
  });
  const proj = buildPublicVerificationProjection({
    ambassador: amb,
    settings: DEFAULT_AMBASSADOR_SETTINGS,
    nowIso: '2027-01-05T00:00:00.000Z',
  });

  assert.equal(proj.ambassadorId, 'VA-2027-0001');
  assert.equal(proj.name, 'Style and Shelves');
  assert.equal(proj.college, 'Bangalore Institute of Technology');
  assert.equal(proj.programName, 'VirIntern Student Ambassador Program 2027');
  assert.equal(proj.programDuration, '3 Months');
  assert.equal(proj.appointmentStatus, 'Approved & Active');
  assert.equal(proj.status, 'VALID');
  assert.ok(proj.issuedAt);

  // Zero PII contract
  for (const forbidden of ['email', 'phone', 'referralCode', 'rewardsEarned', 'wallet', 'userId', 'upiId']) {
    assert.equal(forbidden in proj, false, `Public projection must NEVER contain ${forbidden}`);
  }
});

test('Public verification works WITHOUT service account via sanitized ambassador_verification_public projection and handles revoke', async () => {
  const expressMod = await import('express');
  const http = await import('node:http');
  const { registerAmbassadorRoutes } = await import('../server/ambassadorRoutes.ts');

  const publicDocs = new Map<string, Record<string, any>>();
  publicDocs.set('VA-2027-0001', {
    ambassadorId: 'VA-2027-0001',
    name: 'Style and Shelves',
    college: 'Test Engineering College',
    programName: 'VirIntern Student Ambassador Program 2027',
    programDuration: '3 Months',
    cohortName: 'January–March 2027',
    designation: 'Student Ambassador',
    status: 'VALID',
    appointmentStatus: 'Approved & Active',
    validFrom: '2027-01-01',
    validUntil: '2027-03-31',
    issuedAt: '2027-01-02T00:00:00.000Z',
    updatedAt: '2027-01-02T00:00:00.000Z',
  });

  const app = expressMod.default();
  app.use(expressMod.default.json());
  registerAmbassadorRoutes(app, {
    loadJsonFile: (_name, fallback) => fallback, // Cold empty local cache!
    saveJsonFile: () => {},
    verifyFirebaseAuthRequest: async (req) => {
      const tok = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
      return tok === 'admin-tok' ? { uid: 'admin-1', email: 'admin@virintern.in', emailVerified: true } : null;
    },
    isServerAuthorizedAdminForRequest: async (_req, user) => Boolean(user && user.uid === 'admin-1'),
    lookupRateLimiter: (_req, _res, next) => next(),
    paymentRateLimiter: (_req, _res, next) => next(),
    firestoreAdapter: {
      isConfigured: () => false, // Simulate missing FIREBASE_SERVICE_ACCOUNT_JSON!
      getDocument: async () => null,
      getPublicDocument: async <T>(col: string, id: string): Promise<T | null> =>
        col === 'ambassador_verification_public' ? ((publicDocs.get(id) as T) || null) : null,
      saveDocument: async (col, id, data) => {
        if (col === 'ambassador_verification_public') publicDocs.set(id, structuredClone(data));
        return true;
      },
      saveDocumentWithResult: async (col, id, data) => {
        if (col === 'ambassador_verification_public') publicDocs.set(id, structuredClone(data));
        return { ok: true, status: 200 };
      },
    },
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Unauthenticated QR verification finds VA-2027-0001 from public projection even with empty local cache & no service account
    const okRes = await fetch(`${baseUrl}/api/ambassador/verify/va-2027-0001`);
    assert.equal(okRes.status, 200);
    const okBody: any = await okRes.json();
    assert.equal(okBody.status, 'VALID');
    assert.equal(okBody.verified, true);
    assert.equal(okBody.ambassadorId, 'VA-2027-0001');
    assert.equal(okBody.name, 'Style and Shelves');
    assert.equal(okBody.programName, 'VirIntern Student Ambassador Program 2027');
    assert.equal(okBody.programDuration, '3 Months');
    assert.equal(okBody.appointmentStatus, 'Approved & Active');
    assert.equal('email' in okBody, false);
    assert.equal('phone' in okBody, false);
    assert.equal('referralCode' in okBody, false);

    // 2. Non-existent ID returns NOT_FOUND
    const missRes = await fetch(`${baseUrl}/api/ambassador/verify/VA-2027-9999`);
    assert.equal(missRes.status, 404);
    const missBody: any = await missRes.json();
    assert.equal(missBody.status, 'NOT_FOUND');

    // 3. Real QR code generation encodes exact verification URL
    const verifyUrl = generateAmbassadorIdVerifyUrl('VA-2027-0001');
    assert.equal(verifyUrl, 'https://virintern.in/verify-ambassador/VA-2027-0001');
    const qrDataUrl = await QRCode.toDataURL(verifyUrl, { errorCorrectionLevel: 'H', width: 240 });
    assert.ok(qrDataUrl.startsWith('data:image/png;base64,'), 'QR code must render as a valid PNG data URL');
    assert.ok(qrDataUrl.length > 500, 'QR PNG payload must be non-trivial');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('One-step revoke endpoint revokes profile, documents, and public verification record', async () => {
  const expressMod = await import('express');
  const http = await import('node:http');
  const { registerAmbassadorRoutes } = await import('../server/ambassadorRoutes.ts');

  const remote = new Map<string, Map<string, Record<string, any>>>();
  const col = (name: string) => {
    if (!remote.has(name)) remote.set(name, new Map());
    return remote.get(name)!;
  };
  const now = new Date().toISOString();
  col('ambassador_applications').set('app-1', {
    id: 'app-1',
    applicantUid: 'stu-1',
    fullName: 'Priya Nair',
    email: 'priya@college.edu',
    phone: '+919876543210',
    college: 'NITK Surathkal',
    university: 'NITK',
    department: 'ECE',
    yearSemester: '6th Sem',
    motivation: 'Looking forward to leading student awareness activities on our campus.',
    status: 'pending',
    createdAt: now,
    updatedAt: now,
  });

  const app = expressMod.default();
  app.use(expressMod.default.json());
  registerAmbassadorRoutes(app, {
    loadJsonFile: (_name, fallback) => fallback,
    saveJsonFile: () => {},
    verifyFirebaseAuthRequest: async (req) => {
      const tok = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
      return tok === 'admin-tok' ? { uid: 'admin-1', email: 'admin@virintern.in', emailVerified: true } : null;
    },
    isServerAuthorizedAdminForRequest: async (_req, user) => Boolean(user && user.uid === 'admin-1'),
    lookupRateLimiter: (_req, _res, next) => next(),
    paymentRateLimiter: (_req, _res, next) => next(),
    firestoreAdapter: {
      isConfigured: () => true,
      getDocument: async (c, id) => (col(c).get(id) as any) || null,
      getPublicDocument: async (c, id) => (col(c).get(id) as any) || null,
      saveDocument: async (c, id, data) => { col(c).set(id, structuredClone(data)); return true; },
      saveDocumentWithResult: async (c, id, data) => { col(c).set(id, structuredClone(data)); return { ok: true, status: 200 }; },
      deleteDocumentWithResult: async (c, id) => { col(c).delete(id); return { ok: true, status: 200 }; },
      listDocuments: async (c) => ({
        ok: true,
        docs: Array.from(col(c).entries()).map(([id, data]) => ({ id, data: structuredClone(data) as any })),
      }),
    },
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Approve application -> auto generates VA-2027-0001 + documents + public verification projection
    const appRes = await fetch(`${baseUrl}/api/ambassador/admin/applications/app-1/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer admin-tok' },
      body: JSON.stringify({ decision: 'approve' }),
    });
    assert.equal(appRes.status, 200);
    const appBody: any = await appRes.json();
    const ambId = appBody.ambassador.ambassadorId;
    assert.match(ambId, /^VA-\d{4}-0001$/);
    assert.ok(col('ambassador_verification_public').has(ambId), 'Public verification doc must be synced on approval');
    const syncedPub = col('ambassador_verification_public').get(ambId)!;
    assert.equal(syncedPub.status, 'VALID');
    assert.equal('email' in syncedPub, false);
    assert.equal('referralCode' in syncedPub, false);

    // One-step revoke appointment
    const revRes = await fetch(`${baseUrl}/api/ambassador/admin/ambassadors/${encodeURIComponent(ambId)}/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer admin-tok' },
      body: JSON.stringify({ reason: 'Completed audit test revocation' }),
    });
    assert.equal(revRes.status, 200);
    const revBody: any = await revRes.json();
    assert.equal(revBody.verificationStatus, 'REVOKED');
    assert.equal(revBody.revokedDocumentsCount, 2);

    // Public verification record immediately shows REVOKED
    assert.equal(col('ambassador_verification_public').get(ambId)?.status, 'REVOKED');
    const verRes = await fetch(`${baseUrl}/api/ambassador/verify/${encodeURIComponent(ambId)}`);
    const verBody: any = await verRes.json();
    assert.equal(verBody.status, 'REVOKED');
    assert.equal(verBody.verified, false);
    assert.equal(verBody.appointmentStatus, 'Revoked');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Appointment Letter PDF generates exact A4 portrait (210x297mm) with zero clipping, crisp QR, all sections & clean Page 2 overflow', async () => {
  const zlib = await import('node:zlib');
  const { buildAppointmentLetterPdfWithMetrics } = await import('./ambassadorDocumentExport.ts');

  const extractPdfText = (buf: Buffer): string => {
    const chunks: string[] = [];
    const raw = buf.toString('latin1');
    const re = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(raw))) {
      try {
        const dec = zlib.inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1');
        const tj = dec.match(/\(((?:\\.|[^\\()])*)\)\s*Tj/g);
        if (tj) {
          chunks.push(
            tj
              .map((x) => x.replace(/^\(/, '').replace(/\)\s*Tj$/, '').replace(/\\([()\\])/g, '$1'))
              .join(' ')
          );
        }
      } catch {
        // non-zlib stream (e.g., image)
      }
    }
    return chunks.join(' ');
  };

  const baseDoc = {
    id: 'doc-pdf-1',
    type: 'appointment_letter' as const,
    ambassadorDocId: 'amb-pdf-1',
    ambassadorId: 'VA-2027-0001',
    name: 'Ananya Deshmukh',
    college: 'B.M.S. College of Engineering, Bengaluru',
    university: 'Visvesvaraya Technological University',
    department: 'Computer Science & Engineering',
    designation: 'Student Ambassador',
    cohortName: 'January–March 2027',
    referralCode: 'ANANYA27',
    serialNumber: 'VIR-APPT-2027-0001',
    version: 1,
    status: 'active' as const,
    validFrom: '2027-01-01',
    validUntil: '2027-03-31',
    issuedAt: '2027-01-02T00:00:00.000Z',
    issuedBy: 'admin-1',
    createdAt: '2027-01-02T00:00:00.000Z',
    updatedAt: '2027-01-02T00:00:00.000Z',
    verificationUrl: 'https://virintern.in/verify-ambassador/VA-2027-0001',
    signatoryName: 'Preetham B R',
    signatoryTitle: 'CEO of VirIntern',
  };

  // 1. Standard approved appointment letter -> fits cleanly on 1 A4 page above footer
  const std = await buildAppointmentLetterPdfWithMetrics(baseDoc, DEFAULT_AMBASSADOR_SETTINGS);
  const stdBuf = Buffer.from(std.pdf.output('arraybuffer'));
  const stdText = extractPdfText(stdBuf);
  assert.equal(std.metrics.pageCount, 1);
  assert.equal(std.metrics.pageWidthMm, 210);
  assert.equal(std.metrics.pageHeightMm, 297);
  assert.equal(std.metrics.allSectionsWithinPrintableArea, true);
  assert.ok(std.metrics.sections[std.metrics.sections.length - 1].bottomY <= std.metrics.contentMaxY);
  for (const required of [
    'VIRINTERN',
    'OFFICIAL APPOINTMENT LETTER',
    'Ananya Deshmukh',
    'B.M.S. College of Engineering',
    'Computer Science & Engineering',
    'VIR-APPT-2027-0001',
    'VA-2027-0001',
    '3 Months',
    'Hybrid',
    'ANANYA27',
    'ROLES & RESPONSIBILITIES',
    'RECOGNITION & INCENTIVES',
    'EXPECTATIONS & CODE OF CONDUCT',
    'Preetham B R',
    'CEO of VirIntern',
    'DIGITAL SEAL',
    'SCAN TO VERIFY',
    'Verify online: https://virintern.in/verify-ambassador/VA-2027-0001',
  ]) {
    assert.ok(stdText.includes(required), `Standard PDF missing required content: ${required}`);
  }
  // Exact A4 MediaBox (595.28 x 841.89 pt) & embedded 480x480 crisp QR PNG
  assert.match(stdBuf.toString('latin1'), /\/MediaBox\s*\[\s*0 0 595\.2[78]\d* 841\.8[89]\d*\s*\]/);
  assert.match(stdBuf.toString('latin1'), /\/Width\s+480\b/);
  assert.match(stdBuf.toString('latin1'), /\/Height\s+480\b/);

  // 2. Revoked appointment letter with detailed reason & signatory note -> zero clipping
  const rev = await buildAppointmentLetterPdfWithMetrics(
    {
      ...baseDoc,
      ambassadorId: 'VA-2027-0002',
      serialNumber: 'VIR-APPT-2027-0002',
      verificationUrl: 'https://virintern.in/verify-ambassador/VA-2027-0002',
      status: 'revoked',
      revokedReason:
        'Violation of program guidelines including unauthorized promotional claims and repeated unverified outreach submissions.',
      signatoryNote: 'Digitally issued record · Revoked after compliance review.',
    },
    DEFAULT_AMBASSADOR_SETTINGS
  );
  const revText = extractPdfText(Buffer.from(rev.pdf.output('arraybuffer')));
  assert.equal(rev.metrics.allSectionsWithinPrintableArea, true);
  assert.ok(revText.includes('REVOKED'));
  assert.ok(revText.includes('Preetham B R'));
  assert.ok(revText.includes('Verify online: https://virintern.in/verify-ambassador/VA-2027-0002'));

  // 3. Extreme multi-line content -> cleanly flows onto Page 2 with NO clipping or truncation
  const ext = await buildAppointmentLetterPdfWithMetrics(
    {
      ...baseDoc,
      ambassadorId: 'VA-2027-0003-LONG',
      serialNumber: 'VIR-APPT-2027-0003-LONG',
      verificationUrl: 'https://virintern.in/verify-ambassador/VA-2027-0003-LONG',
      name: 'Sri Lakshmi Narayana Venkata Subramanyam Reddy',
      college:
        'International Institute of Engineering, Applied Sciences, Research, Innovation and Campus Technology Development Studies, Autonomous Campus, Bengaluru, Karnataka',
      department:
        'Department of Artificial Intelligence, Machine Learning, Distributed Systems, Robotics and Cloud Infrastructure Engineering (Honors Program)',
      university: 'State Technological & Applied Research University, South Zone Campus, Bengaluru',
      status: 'revoked',
      revokedReason: 'Extended compliance notice verifying multi-page overflow handling without clipping. '.repeat(4),
      signatoryNote: 'Extended signatory authorization note verifying graceful wrapping above footer. '.repeat(3),
    },
    DEFAULT_AMBASSADOR_SETTINGS
  );
  const extBuf = Buffer.from(ext.pdf.output('arraybuffer'));
  const extText = extractPdfText(extBuf);
  assert.equal(ext.metrics.pageCount, 2, 'Extreme content must cleanly flow to Page 2');
  assert.equal(ext.metrics.overflowedToMultiplePages, true);
  assert.equal(ext.metrics.allSectionsWithinPrintableArea, true);
  assert.ok(extText.includes('Page 1 of 2'));
  assert.ok(extText.includes('Page 2 of 2'));
  assert.ok(extText.includes('OFFICIAL APPOINTMENT LETTER (CONTINUED)'));
  assert.ok(extText.includes('Preetham B R'));
  assert.ok(extText.includes('Verify online: https://virintern.in/verify-ambassador/VA-2027-0003-LONG'));
});


