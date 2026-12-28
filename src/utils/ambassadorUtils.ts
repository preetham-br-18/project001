import type {
  AmbassadorAchievementLevel,
  AmbassadorApplication,
  AmbassadorBadge,
  AmbassadorCommissionRecord,
  AmbassadorLeaderboardEntry,
  AmbassadorPayoutMethod,
  AmbassadorProgramSettings,
  AmbassadorRecord,
  AmbassadorRewardAward,
  AmbassadorWalletSummary,
  AmbassadorWithdrawalRecord,
} from '../types.ts';

export const AMBASSADOR_REFERRAL_STORAGE_KEY = 'virintern_pending_ambassador_ref';

export const DEFAULT_AMBASSADOR_SETTINGS: AmbassadorProgramSettings = {
  id: 'default',
  programOpen: true,
  leaderboardPublic: true,
  minVerifiedBronze: 5,
  minVerifiedSilver: 15,
  minVerifiedGold: 30,
  minVerifiedPlatinum: 60,
  commissionPercent: 10,
  minWithdrawalInr: 500,
  commissionHoldDays: 0,
  certificateThreshold: 10,
  updatedAt: '2026-01-01T00:00:00.000Z',
};

export const ACHIEVEMENT_LEVEL_META: Record<
  AmbassadorAchievementLevel,
  {
    label: string;
    shortLabel: string;
    textClass: string;
    bgClass: string;
    borderClass: string;
  }
> = {
  starter: {
    label: 'Campus Starter',
    shortLabel: 'Starter',
    textClass: 'text-slate-700',
    bgClass: 'bg-slate-50',
    borderClass: 'border-slate-200',
  },
  bronze: {
    label: 'Bronze Ambassador',
    shortLabel: 'Bronze',
    textClass: 'text-amber-800',
    bgClass: 'bg-amber-50',
    borderClass: 'border-amber-200',
  },
  silver: {
    label: 'Silver Ambassador',
    shortLabel: 'Silver',
    textClass: 'text-sky-800',
    bgClass: 'bg-sky-50',
    borderClass: 'border-sky-200',
  },
  gold: {
    label: 'Gold Ambassador',
    shortLabel: 'Gold',
    textClass: 'text-[#0A66C2]',
    bgClass: 'bg-[#F0F7FF]',
    borderClass: 'border-[#BFDBFE]',
  },
  platinum: {
    label: 'Platinum Ambassador',
    shortLabel: 'Platinum',
    textClass: 'text-indigo-800',
    bgClass: 'bg-indigo-50',
    borderClass: 'border-indigo-200',
  },
};

export function sanitizeReferralCode(raw?: string | null): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 32);
}

export function generateAmbassadorId(sequenceNumber: number, year = new Date().getFullYear()): string {
  const padded = String(Math.max(1, Math.floor(sequenceNumber))).padStart(4, '0');
  return `VA-${year}-${padded}`;
}

export function generateAmbassadorCode(name: string, sequenceNumber: number): string {
  const letters = String(name || 'VIR')
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
    .slice(0, 4)
    .padEnd(3, 'V');
  const suffix = String(Math.max(1, Math.floor(sequenceNumber))).padStart(2, '0');
  const rand = Math.random().toString(36).slice(2, 4).toUpperCase();
  return `AMB-${letters}${suffix}${rand}`;
}

export function maskEmailForPrivacy(email?: string | null): string {
  const raw = String(email || '').trim().toLowerCase();
  const [local, domain] = raw.split('@');
  if (!local || !domain) return 'student@***';
  const visible = local.length <= 2 ? local[0] || '*' : local.slice(0, 2);
  return `${visible}***@${domain}`;
}

export function computeAchievementLevel(
  verifiedRegistrations: number,
  settings: Partial<AmbassadorProgramSettings> = DEFAULT_AMBASSADOR_SETTINGS
): AmbassadorAchievementLevel {
  const count = Math.max(0, Number(verifiedRegistrations) || 0);
  const plat = Number(settings.minVerifiedPlatinum ?? DEFAULT_AMBASSADOR_SETTINGS.minVerifiedPlatinum);
  const gold = Number(settings.minVerifiedGold ?? DEFAULT_AMBASSADOR_SETTINGS.minVerifiedGold);
  const silver = Number(settings.minVerifiedSilver ?? DEFAULT_AMBASSADOR_SETTINGS.minVerifiedSilver);
  const bronze = Number(settings.minVerifiedBronze ?? DEFAULT_AMBASSADOR_SETTINGS.minVerifiedBronze);

  if (count >= plat) return 'platinum';
  if (count >= gold) return 'gold';
  if (count >= silver) return 'silver';
  if (count >= bronze) return 'bronze';
  return 'starter';
}

export function getNextAchievementTarget(
  verifiedRegistrations: number,
  settings: Partial<AmbassadorProgramSettings> = DEFAULT_AMBASSADOR_SETTINGS
): { nextLabel: string; targetCount: number; remaining: number; percent: number } | null {
  const count = Math.max(0, Number(verifiedRegistrations) || 0);
  const tiers: Array<{ label: string; min: number }> = [
    { label: 'Bronze', min: Number(settings.minVerifiedBronze ?? DEFAULT_AMBASSADOR_SETTINGS.minVerifiedBronze) },
    { label: 'Silver', min: Number(settings.minVerifiedSilver ?? DEFAULT_AMBASSADOR_SETTINGS.minVerifiedSilver) },
    { label: 'Gold', min: Number(settings.minVerifiedGold ?? DEFAULT_AMBASSADOR_SETTINGS.minVerifiedGold) },
    { label: 'Platinum', min: Number(settings.minVerifiedPlatinum ?? DEFAULT_AMBASSADOR_SETTINGS.minVerifiedPlatinum) },
  ];
  for (const tier of tiers) {
    if (count < tier.min) {
      return {
        nextLabel: tier.label,
        targetCount: tier.min,
        remaining: tier.min - count,
        percent: Math.min(100, Math.round((count / Math.max(1, tier.min)) * 100)),
      };
    }
  }
  return null;
}

export function computeAmbassadorBadges(
  record: Pick<AmbassadorRecord, 'verifiedRegistrations' | 'successfulPaidConversions' | 'certificateId'>,
  settings: Partial<AmbassadorProgramSettings> = DEFAULT_AMBASSADOR_SETTINGS
): AmbassadorBadge[] {
  const badges: AmbassadorBadge[] = [];
  const verified = Math.max(0, Number(record.verifiedRegistrations) || 0);
  const conversions = Math.max(0, Number(record.successfulPaidConversions) || 0);
  const certMin = Number(settings.certificateThreshold ?? DEFAULT_AMBASSADOR_SETTINGS.certificateThreshold);

  if (verified >= 1) {
    badges.push({
      id: 'first_referral',
      label: 'First Verified Referral',
      description: 'Brought your first verified student to VirIntern.',
    });
  }
  if (verified >= Number(settings.minVerifiedBronze ?? DEFAULT_AMBASSADOR_SETTINGS.minVerifiedBronze)) {
    badges.push({
      id: 'bronze_leader',
      label: 'Campus Connector',
      description: `Reached ${settings.minVerifiedBronze ?? DEFAULT_AMBASSADOR_SETTINGS.minVerifiedBronze}+ verified registrations.`,
    });
  }
  if (verified >= Number(settings.minVerifiedSilver ?? DEFAULT_AMBASSADOR_SETTINGS.minVerifiedSilver)) {
    badges.push({
      id: 'silver_catalyst',
      label: 'Growth Catalyst',
      description: `Reached ${settings.minVerifiedSilver ?? DEFAULT_AMBASSADOR_SETTINGS.minVerifiedSilver}+ verified registrations.`,
    });
  }
  if (verified >= Number(settings.minVerifiedGold ?? DEFAULT_AMBASSADOR_SETTINGS.minVerifiedGold)) {
    badges.push({
      id: 'gold_champion',
      label: 'Campus Champion',
      description: `Reached ${settings.minVerifiedGold ?? DEFAULT_AMBASSADOR_SETTINGS.minVerifiedGold}+ verified registrations.`,
    });
  }
  if (conversions >= 1) {
    badges.push({
      id: 'first_conversion',
      label: 'Conversion Driver',
      description: 'Attributed your first verified Razorpay purchase.',
    });
  }
  if (conversions >= 5) {
    badges.push({
      id: 'top_converter',
      label: 'Revenue Partner',
      description: 'Generated 5+ verified paid student conversions.',
    });
  }
  if (verified >= certMin || record.certificateId) {
    badges.push({
      id: 'certified_ambassador',
      label: 'Certified Ambassador',
      description: 'Qualified for an official VirIntern Campus Ambassador certificate.',
    });
  }
  return badges;
}

export function validateAmbassadorApplication(
  input: Partial<AmbassadorApplication>
): string | null {
  if (!input.fullName || input.fullName.trim().length < 2) {
    return 'Please enter your full name (at least 2 characters).';
  }
  const email = String(input.email || '').trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return 'Please enter a valid email address.';
  }
  const phoneDigits = String(input.phone || '').replace(/\D/g, '');
  if (phoneDigits.length < 10 || phoneDigits.length > 15) {
    return 'Please enter a valid phone number (10–15 digits).';
  }
  if (!input.college || input.college.trim().length < 2) {
    return 'Please enter your college name.';
  }
  if (!input.university || input.university.trim().length < 2) {
    return 'Please enter your university name.';
  }
  if (!input.department || input.department.trim().length < 2) {
    return 'Please enter your department / branch.';
  }
  if (!input.yearSemester || input.yearSemester.trim().length < 2) {
    return 'Please specify your current year or semester.';
  }
  const linkedin = String(input.linkedinUrl || '').trim();
  if (linkedin) {
    try {
      const parsed = new URL(linkedin);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        return 'LinkedIn profile URL must start with https:// or http://.';
      }
      if (!/linkedin\.com/i.test(parsed.hostname)) {
        return 'Please enter a valid LinkedIn profile URL (linkedin.com).';
      }
    } catch {
      return 'Please enter a valid LinkedIn profile URL.';
    }
  }
  if (!input.motivation || input.motivation.trim().length < 20) {
    return 'Please share why you want to become a VirIntern Ambassador (at least 20 characters).';
  }
  if (input.motivation.trim().length > 2000) {
    return 'Motivation statement must be under 2,000 characters.';
  }
  return null;
}

export function checkReferralFraudGuard(params: {
  ambassador: Pick<AmbassadorRecord, 'userId' | 'email' | 'status'>;
  referredUserId: string;
  referredEmail?: string | null;
  existingReferredUserIds: ReadonlySet<string>;
}): { allowed: true } | { allowed: false; reason: string; code: 'inactive' | 'self_referral' | 'duplicate' } {
  if (params.ambassador.status !== 'active') {
    return {
      allowed: false,
      code: 'inactive',
      reason: 'This ambassador referral code is currently suspended or inactive.',
    };
  }
  const cleanUid = String(params.referredUserId || '').trim();
  const cleanRefEmail = String(params.referredEmail || '').trim().toLowerCase();
  const ambEmail = String(params.ambassador.email || '').trim().toLowerCase();

  if (
    (params.ambassador.userId && params.ambassador.userId === cleanUid) ||
    (ambEmail && cleanRefEmail && ambEmail === cleanRefEmail)
  ) {
    return {
      allowed: false,
      code: 'self_referral',
      reason: 'Self-referrals are not eligible for ambassador attribution.',
    };
  }
  if (params.existingReferredUserIds.has(cleanUid)) {
    return {
      allowed: false,
      code: 'duplicate',
      reason: 'This account has already been attributed to a referral.',
    };
  }
  return { allowed: true };
}

/**
 * Rounds INR currency cleanly to 2 decimal places.
 */
export function roundInr(value: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

/**
 * Computes purchase-based commission amount strictly from eligible paid purchase amount.
 * Registrations, free downloads (amount <= 0), and invalid rates always return 0.
 */
export function computePurchaseCommission(
  purchaseAmountInr: number,
  commissionPercent: number
): number {
  const amt = Number(purchaseAmountInr);
  const pct = Math.min(50, Math.max(0, Number(commissionPercent) || 0));
  if (!Number.isFinite(amt) || amt <= 0 || pct <= 0) return 0;
  return roundInr((amt * pct) / 100);
}

/**
 * Computes authoritative wallet summary for an ambassador strictly from
 * commission records, awarded cash prizes, and withdrawal requests.
 * Registration counts NEVER contribute to monetary balances.
 */
export function computeAmbassadorWallet(params: {
  commissions: AmbassadorCommissionRecord[];
  rewards: AmbassadorRewardAward[];
  withdrawals: AmbassadorWithdrawalRecord[];
}): AmbassadorWalletSummary {
  const commissionEarnings = roundInr(
    params.commissions
      .filter((c) => c.status === 'available')
      .reduce((sum, c) => sum + (Number(c.commissionAmountInr) || 0), 0)
  );
  const pendingCommission = roundInr(
    params.commissions
      .filter((c) => c.status === 'pending')
      .reduce((sum, c) => sum + (Number(c.commissionAmountInr) || 0), 0)
  );
  const cashPrizesEarned = roundInr(
    params.rewards
      .filter((r) => r.type === 'cash_prize')
      .reduce((sum, r) => sum + (Number(r.amountInr) || 0), 0)
  );
  const totalWithdrawn = roundInr(
    params.withdrawals
      .filter((w) => w.status === 'paid')
      .reduce((sum, w) => sum + (Number(w.amountInr) || 0), 0)
  );
  const totalLifetimeEarnings = roundInr(commissionEarnings + cashPrizesEarned);
  const availableBalance = roundInr(Math.max(0, totalLifetimeEarnings - totalWithdrawn));
  const hasActiveWithdrawalRequest = params.withdrawals.some(
    (w) => w.status === 'pending' || w.status === 'approved'
  );

  return {
    totalLifetimeEarnings,
    pendingCommission,
    availableBalance,
    totalWithdrawn,
    cashPrizesEarned,
    commissionEarnings,
    hasActiveWithdrawalRequest,
  };
}

export function maskPayoutDetails(params: {
  payoutMethod: AmbassadorPayoutMethod;
  upiId?: string;
  bankAccountNumber?: string;
  bankName?: string;
}): string {
  if (params.payoutMethod === 'upi') {
    const raw = String(params.upiId || '').trim();
    const [handle, provider] = raw.split('@');
    if (!handle || !provider) return 'UPI ••••';
    const vis = handle.length <= 2 ? handle[0] || '*' : handle.slice(0, 2);
    return `UPI ${vis}***@${provider}`;
  }
  const acct = String(params.bankAccountNumber || '').replace(/\s+/g, '');
  const last4 = acct.length >= 4 ? acct.slice(-4) : acct;
  const bank = String(params.bankName || 'Bank').trim();
  return `${bank} •••• ${last4}`;
}

export function validateWithdrawalRequest(params: {
  amountInr: number;
  availableBalance: number;
  minWithdrawalInr: number;
  hasActiveRequest: boolean;
  payoutMethod: AmbassadorPayoutMethod;
  upiId?: string;
  bankAccountHolder?: string;
  bankAccountNumber?: string;
  bankIfsc?: string;
  bankName?: string;
}): string | null {
  const minAmt = Math.max(1, Number(params.minWithdrawalInr) || DEFAULT_AMBASSADOR_SETTINGS.minWithdrawalInr);
  const amt = roundInr(Number(params.amountInr));
  if (params.hasActiveRequest) {
    return 'You already have an active withdrawal request under review or approved for payout.';
  }
  if (!Number.isFinite(amt) || amt <= 0) {
    return 'Please enter a valid withdrawal amount.';
  }
  if (amt < minAmt) {
    return `Minimum withdrawal amount is ₹${minAmt}.`;
  }
  if (amt > roundInr(params.availableBalance)) {
    return 'Withdrawal amount exceeds your available wallet balance.';
  }
  if (params.payoutMethod === 'upi') {
    const upi = String(params.upiId || '').trim();
    if (!/^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9.-]{1,64}$/.test(upi)) {
      return 'Please enter a valid UPI ID (e.g. name@oksbi).';
    }
  } else if (params.payoutMethod === 'bank_transfer') {
    if (!params.bankAccountHolder || params.bankAccountHolder.trim().length < 2) {
      return 'Please enter the bank account holder name.';
    }
    const acct = String(params.bankAccountNumber || '').replace(/\D/g, '');
    if (acct.length < 8 || acct.length > 20) {
      return 'Please enter a valid bank account number (8–20 digits).';
    }
    const ifsc = String(params.bankIfsc || '').trim().toUpperCase();
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) {
      return 'Please enter a valid 11-character IFSC code (e.g. SBIN0001234).';
    }
    if (!params.bankName || params.bankName.trim().length < 2) {
      return 'Please enter the bank name.';
    }
  } else {
    return 'Please select a valid payout method.';
  }
  return null;
}

export function getMonthKey(isoDate?: string): string {
  const d = isoDate ? new Date(isoDate) : new Date();
  if (Number.isNaN(d.getTime())) {
    const now = new Date();
    return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  }
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * Produces a privacy-safe public leaderboard projection ranked by eligible
 * completed purchase revenue, then verified paid sales count.
 * Never exposes email, phone, bank/UPI, or referred student data.
 */
export function buildPublicAmbassadorLeaderboard(
  ambassadors: AmbassadorRecord[],
  settings: Partial<AmbassadorProgramSettings> = DEFAULT_AMBASSADOR_SETTINGS
): AmbassadorLeaderboardEntry[] {
  const active = ambassadors
    .filter((a) => a.status === 'active')
    .sort((a, b) => {
      const revDiff = (Number(b.totalConversionRevenue) || 0) - (Number(a.totalConversionRevenue) || 0);
      if (revDiff !== 0) return revDiff;
      const salesDiff =
        (Number(b.successfulPaidConversions) || 0) - (Number(a.successfulPaidConversions) || 0);
      if (salesDiff !== 0) return salesDiff;
      const regDiff = (Number(b.verifiedRegistrations) || 0) - (Number(a.verifiedRegistrations) || 0);
      if (regDiff !== 0) return regDiff;
      return Date.parse(a.createdAt || '') - Date.parse(b.createdAt || '');
    });

  return active.map((a, idx) => ({
    rank: idx + 1,
    ambassadorId: a.ambassadorId,
    name: a.name,
    college: a.college,
    verifiedRegistrations: Number(a.verifiedRegistrations) || 0,
    successfulPaidConversions: Number(a.successfulPaidConversions) || 0,
    totalConversionRevenue: roundInr(Number(a.totalConversionRevenue) || 0),
    achievementLevel: computeAchievementLevel(a.verifiedRegistrations, settings),
    badgesCount: Array.isArray(a.badges) ? a.badges.length : 0,
  }));
}

export function buildReferralLink(code: string, origin = 'https://virintern.vercel.app'): string {
  const safeOrigin = String(origin || 'https://virintern.vercel.app').replace(/\/+$/, '');
  const cleanCode = sanitizeReferralCode(code);
  return `${safeOrigin}/?ref=${encodeURIComponent(cleanCode)}`;
}

// Client-side referral code persistence across navigation, signup & auth modal
export function storePendingReferralCode(code?: string | null): void {
  if (typeof window === 'undefined') return;
  const clean = sanitizeReferralCode(code);
  if (!clean) return;
  try {
    window.localStorage.setItem(
      AMBASSADOR_REFERRAL_STORAGE_KEY,
      JSON.stringify({ code: clean, capturedAt: new Date().toISOString() })
    );
  } catch {}
}

export function readPendingReferralCode(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(AMBASSADOR_REFERRAL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { code?: string; capturedAt?: string };
    const code = sanitizeReferralCode(parsed?.code);
    if (!code) return null;
    const ageMs = Date.now() - Date.parse(parsed?.capturedAt || '');
    // Keep attribution valid for 30 days
    if (Number.isFinite(ageMs) && ageMs > 30 * 24 * 60 * 60 * 1000) {
      window.localStorage.removeItem(AMBASSADOR_REFERRAL_STORAGE_KEY);
      return null;
    }
    return code;
  } catch {
    return null;
  }
}

export function clearPendingReferralCode(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(AMBASSADOR_REFERRAL_STORAGE_KEY);
  } catch {}
}
