import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  DEFAULT_AMBASSADOR_SETTINGS,
  buildPublicAmbassadorLeaderboard,
  buildReferralLink,
  checkReferralFraudGuard,
  computeAchievementLevel,
  computeAmbassadorBadges,
  computeAmbassadorWallet,
  computePurchaseCommission,
  generateAmbassadorCode,
  generateAmbassadorId,
  getNextAchievementTarget,
  maskEmailForPrivacy,
  maskPayoutDetails,
  sanitizeReferralCode,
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
    buildReferralLink('AMB-TEST01', 'https://virintern.vercel.app'),
    'https://virintern.vercel.app/?ref=AMB-TEST01'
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
  ]) {
    assert.ok(rules.includes(`match /${col}/`), `Missing rule block for ${col}`);
  }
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
