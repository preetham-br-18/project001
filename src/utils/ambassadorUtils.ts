import type {
  AmbassadorAchievementItem,
  AmbassadorAchievementLevel,
  AmbassadorActivityRecord,
  AmbassadorActivityType,
  AmbassadorApplication,
  AmbassadorBadge,
  AmbassadorCertificate,
  AmbassadorCertificateType,
  AmbassadorCommissionRecord,
  AmbassadorDocumentRecord,
  AmbassadorLeaderboardEntry,
  AmbassadorPayoutMethod,
  AmbassadorProgramSettings,
  AmbassadorRecognitionTier,
  AmbassadorRecord,
  AmbassadorRewardAward,
  AmbassadorVerificationStatus,
  AmbassadorWalletSummary,
  AmbassadorWithdrawalRecord,
} from '../types.ts';

export const AMBASSADOR_REFERRAL_STORAGE_KEY = 'virintern_pending_ambassador_ref';

export const DEFAULT_AMBASSADOR_SETTINGS: AmbassadorProgramSettings = {
  id: 'default',
  programName: 'VirIntern Student Ambassador Program 2027',
  programModel: 'Hybrid',
  cohortName: 'January–March 2027',
  cohortStartDate: '2027-01-01',
  cohortEndDate: '2027-03-31',
  durationMonths: 3,
  programAnnouncement: '',
  incentiveEligibilityNote:
    'Monthly incentives and prizes are awarded strictly for verified performance competitions published and approved by VirIntern administrators.',
  authorizedSignatoryName: 'Preetham B R',
  authorizedSignatoryTitle: 'CEO & Founder, VirIntern',
  authorizedSignatoryNote: '',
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
  pointsVerifiedRegistration: 5,
  pointsProfileComplete: 5,
  pointsEligibleProject: 10,
  pointsAwarenessActivity: 15,
  pointsCampusEvent: 20,
  pointsQualityFeedback: 10,
  tierActiveMinPoints: 20,
  tierOutstandingMinPoints: 75,
  tierStarMinPoints: 150,
  completionMinPoints: 60,
  completionMinActivities: 2,
  updatedAt: '2027-01-01T00:00:00.000Z',
};

export const RECOGNITION_TIER_META: Record<
  AmbassadorRecognitionTier,
  {
    label: string;
    shortLabel: string;
    description: string;
    textClass: string;
    bgClass: string;
    borderClass: string;
  }
> = {
  member: {
    label: 'Student Ambassador',
    shortLabel: 'Ambassador',
    description: 'Approved member of the VirIntern campus network.',
    textClass: 'text-slate-700',
    bgClass: 'bg-slate-50',
    borderClass: 'border-slate-200',
  },
  active: {
    label: 'Active Ambassador',
    shortLabel: 'Active',
    description: 'Consistent participation and fulfilling program responsibilities.',
    textClass: 'text-sky-800',
    bgClass: 'bg-sky-50',
    borderClass: 'border-sky-200',
  },
  outstanding: {
    label: 'Outstanding Ambassador',
    shortLabel: 'Outstanding',
    description: 'Strong performance and meaningful campus student engagement.',
    textClass: 'text-[#0A66C2]',
    bgClass: 'bg-[#F0F7FF]',
    borderClass: 'border-[#BFDBFE]',
  },
  star: {
    label: 'Star Campus Ambassador',
    shortLabel: 'Star',
    description: 'Exceptional contributions, verified outreach, and leadership.',
    textClass: 'text-amber-800',
    bgClass: 'bg-amber-50',
    borderClass: 'border-amber-200',
  },
};

export const ACTIVITY_TYPE_META: Record<
  AmbassadorActivityType,
  { label: string; shortLabel: string; pointSettingKey: keyof AmbassadorProgramSettings; defaultPoints: number }
> = {
  awareness_campaign: {
    label: 'Campus Awareness Campaign',
    shortLabel: 'Awareness',
    pointSettingKey: 'pointsAwarenessActivity',
    defaultPoints: 15,
  },
  student_intro: {
    label: 'Student Introduction Session',
    shortLabel: 'Intro Session',
    pointSettingKey: 'pointsAwarenessActivity',
    defaultPoints: 15,
  },
  promotional_activity: {
    label: 'Approved Promotional Activity',
    shortLabel: 'Promotion',
    pointSettingKey: 'pointsAwarenessActivity',
    defaultPoints: 15,
  },
  community_event: {
    label: 'College Community Event',
    shortLabel: 'Campus Event',
    pointSettingKey: 'pointsCampusEvent',
    defaultPoints: 20,
  },
  feedback_report: {
    label: 'Quality Feedback Report',
    shortLabel: 'Feedback Report',
    pointSettingKey: 'pointsQualityFeedback',
    defaultPoints: 10,
  },
};

export const CERTIFICATE_TYPE_META: Record<
  AmbassadorCertificateType,
  {
    title: string;
    shortLabel: string;
    subtitle: string;
    serialCode: string;
    description: string;
  }
> = {
  appointment: {
    title: 'Student Ambassador Appointment Certificate',
    shortLabel: 'Appointment',
    subtitle: 'Official Appointment Credential',
    serialCode: 'APPT',
    description: 'Issued upon official approval into the VirIntern Student Ambassador Program.',
  },
  outstanding: {
    title: 'Outstanding Ambassador Recognition Certificate',
    shortLabel: 'Outstanding',
    subtitle: 'Certificate of Excellence',
    serialCode: 'OUT',
    description: 'Awarded for strong performance and meaningful student engagement.',
  },
  star: {
    title: 'Star Campus Ambassador Certificate',
    shortLabel: 'Star Ambassador',
    subtitle: 'Certificate of Distinction',
    serialCode: 'STAR',
    description: 'Awarded for exceptional contributions and verified campus leadership.',
  },
  completion: {
    title: 'Three-Month Program Completion Certificate',
    shortLabel: 'Completion',
    subtitle: 'Certificate of Completion',
    serialCode: 'COMP',
    description: 'Awarded after successfully completing the three-month campus leadership cohort.',
  },
  lead: {
    title: 'Lead Campus Ambassador Recognition Certificate',
    shortLabel: 'Lead Ambassador',
    subtitle: 'Leadership Recognition',
    serialCode: 'LEAD',
    description: 'Awarded by VirIntern administrators to selected Lead Campus Ambassadors.',
  },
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

/** Formats a referred student's name without unnecessarily exposing full personal details. */
export function maskNameForPrivacy(name?: string | null, email?: string | null): string {
  const clean = String(name || '').trim().replace(/\s+/g, ' ');
  if (clean && clean.toLowerCase() !== 'student' && clean.toLowerCase() !== 'intern') {
    const parts = clean.split(' ');
    const first = parts[0].slice(0, 20);
    if (parts.length >= 2 && parts[parts.length - 1]) {
      return `${first} ${parts[parts.length - 1][0].toUpperCase()}.`;
    }
    return first;
  }
  return maskEmailForPrivacy(email);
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
 * Computes recognition tier strictly from verified performance points.
 * Never auto-assigns Lead Campus Ambassador (admin-only designation).
 */
export function computeRecognitionTier(
  performancePoints: number,
  settings: Partial<AmbassadorProgramSettings> = DEFAULT_AMBASSADOR_SETTINGS
): AmbassadorRecognitionTier {
  const pts = Math.max(0, Number(performancePoints) || 0);
  const starMin = Number(settings.tierStarMinPoints ?? DEFAULT_AMBASSADOR_SETTINGS.tierStarMinPoints ?? 150);
  const outstandingMin = Number(
    settings.tierOutstandingMinPoints ?? DEFAULT_AMBASSADOR_SETTINGS.tierOutstandingMinPoints ?? 75
  );
  const activeMin = Number(settings.tierActiveMinPoints ?? DEFAULT_AMBASSADOR_SETTINGS.tierActiveMinPoints ?? 20);
  if (pts >= starMin) return 'star';
  if (pts >= outstandingMin) return 'outstanding';
  if (pts >= activeMin) return 'active';
  return 'member';
}

export function getNextRecognitionTierTarget(
  performancePoints: number,
  settings: Partial<AmbassadorProgramSettings> = DEFAULT_AMBASSADOR_SETTINGS
): { nextLabel: string; targetPoints: number; remaining: number; percent: number } | null {
  const pts = Math.max(0, Number(performancePoints) || 0);
  const tiers = [
    {
      label: 'Active Ambassador',
      min: Number(settings.tierActiveMinPoints ?? DEFAULT_AMBASSADOR_SETTINGS.tierActiveMinPoints ?? 20),
    },
    {
      label: 'Outstanding Ambassador',
      min: Number(
        settings.tierOutstandingMinPoints ?? DEFAULT_AMBASSADOR_SETTINGS.tierOutstandingMinPoints ?? 75
      ),
    },
    {
      label: 'Star Campus Ambassador',
      min: Number(settings.tierStarMinPoints ?? DEFAULT_AMBASSADOR_SETTINGS.tierStarMinPoints ?? 150),
    },
  ];
  for (const tier of tiers) {
    if (pts < tier.min) {
      return {
        nextLabel: tier.label,
        targetPoints: tier.min,
        remaining: tier.min - pts,
        percent: Math.min(100, Math.round((pts / Math.max(1, tier.min)) * 100)),
      };
    }
  }
  return null;
}

export function getActivityPoints(
  type: AmbassadorActivityType,
  settings: Partial<AmbassadorProgramSettings> = DEFAULT_AMBASSADOR_SETTINGS
): number {
  const meta = ACTIVITY_TYPE_META[type];
  if (!meta) return 0;
  const configured = Number(settings[meta.pointSettingKey]);
  return Number.isFinite(configured) && configured >= 0 ? Math.floor(configured) : meta.defaultPoints;
}

export function validateActivitySubmission(input: {
  title?: string;
  type?: string;
  description?: string;
  activityDate?: string;
  studentsReached?: number | string;
  evidenceUrl?: string;
}): string | null {
  const title = String(input.title || '').trim();
  if (title.length < 4 || title.length > 160) {
    return 'Please enter a descriptive activity title (4–160 characters).';
  }
  const allowedTypes = Object.keys(ACTIVITY_TYPE_META);
  if (!input.type || !allowedTypes.includes(input.type)) {
    return 'Please select a valid activity type.';
  }
  const desc = String(input.description || '').trim();
  if (desc.length < 20 || desc.length > 2000) {
    return 'Please describe your activity (20–2,000 characters).';
  }
  const dateStr = String(input.activityDate || '').trim();
  if (!dateStr || Number.isNaN(Date.parse(dateStr))) {
    return 'Please select a valid activity date.';
  }
  if (input.studentsReached !== undefined && input.studentsReached !== '') {
    const count = Number(input.studentsReached);
    if (!Number.isFinite(count) || count < 0 || count > 50000) {
      return 'Students reached must be a valid number between 0 and 50,000.';
    }
  }
  const url = String(input.evidenceUrl || '').trim();
  if (url) {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        return 'Supporting evidence URL must start with https:// or http://.';
      }
    } catch {
      return 'Please enter a valid supporting evidence URL (https://...).';
    }
  }
  return null;
}

export interface ProgramTimelineStage {
  monthNumber: 1 | 2 | 3;
  title: string;
  subtitle: string;
  items: string[];
  status: 'completed' | 'active' | 'upcoming';
  startDateLabel: string;
  endDateLabel: string;
}

export function computeProgramTimelineStages(
  startIso?: string,
  endIso?: string,
  nowMs = Date.now()
): ProgramTimelineStage[] {
  const start = startIso && !Number.isNaN(Date.parse(startIso)) ? new Date(startIso) : new Date('2027-01-01T00:00:00.000Z');
  const end = endIso && !Number.isNaN(Date.parse(endIso)) ? new Date(endIso) : new Date('2027-03-31T23:59:59.000Z');
  const startMs = start.getTime();
  const totalMs = Math.max(3 * 86400_000, end.getTime() - startMs);
  const seg = totalMs / 3;

  const fmt = (ms: number) =>
    new Date(ms).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

  const defs: Array<{ monthNumber: 1 | 2 | 3; title: string; subtitle: string; items: string[] }> = [
    {
      monthNumber: 1,
      title: 'MONTH 1 — FOUNDATION',
      subtitle: 'Setup & Campus Launch',
      items: ['Orientation', 'Campus introduction', 'Student awareness', 'Community building'],
    },
    {
      monthNumber: 2,
      title: 'MONTH 2 — GROWTH',
      subtitle: 'Outreach & Participation',
      items: ['Campus outreach', 'Student engagement', 'Project participation awareness', 'Feedback collection'],
    },
    {
      monthNumber: 3,
      title: 'MONTH 3 — LEADERSHIP',
      subtitle: 'Assessment & Certification',
      items: ['Final performance evaluation', 'Leadership assessment', 'Completion review', 'Certificate issuance'],
    },
  ];

  return defs.map((def, idx) => {
    const segStart = startMs + idx * seg;
    const segEnd = idx === 2 ? end.getTime() : startMs + (idx + 1) * seg;
    let status: ProgramTimelineStage['status'] = 'upcoming';
    if (nowMs >= segEnd) status = 'completed';
    else if (nowMs >= segStart) status = 'active';
    return {
      ...def,
      status,
      startDateLabel: fmt(segStart),
      endDateLabel: fmt(segEnd),
    };
  });
}

export function computeAmbassadorAchievements(
  ambassador: AmbassadorRecord,
  activities: AmbassadorActivityRecord[] = [],
  certificates: AmbassadorCertificate[] = [],
  settings: Partial<AmbassadorProgramSettings> = DEFAULT_AMBASSADOR_SETTINGS
): AmbassadorAchievementItem[] {
  const items: AmbassadorAchievementItem[] = [];
  const tier = ambassador.recognitionTier || computeRecognitionTier(ambassador.performancePoints || 0, settings);
  if (tier === 'active' || tier === 'outstanding' || tier === 'star') {
    items.push({
      id: 'tier_active',
      name: 'Active Ambassador',
      description: RECOGNITION_TIER_META.active.description,
      dateEarned: ambassador.updatedAt || ambassador.createdAt,
      status: 'verified',
      category: 'tier',
    });
  }
  if (tier === 'outstanding' || tier === 'star') {
    items.push({
      id: 'tier_outstanding',
      name: 'Outstanding Ambassador',
      description: RECOGNITION_TIER_META.outstanding.description,
      dateEarned: ambassador.updatedAt || ambassador.createdAt,
      status: 'verified',
      category: 'tier',
    });
  }
  if (tier === 'star') {
    items.push({
      id: 'tier_star',
      name: 'Star Campus Ambassador',
      description: RECOGNITION_TIER_META.star.description,
      dateEarned: ambassador.updatedAt || ambassador.createdAt,
      status: 'verified',
      category: 'tier',
    });
  }
  if (ambassador.designation === 'Lead Campus Ambassador') {
    items.push({
      id: 'designation_lead',
      name: 'Lead Campus Ambassador',
      description:
        ambassador.designationNote ||
        'Leadership designation awarded by VirIntern administrators for consistency and leadership.',
      dateEarned: ambassador.designationAwardedAt || ambassador.updatedAt,
      status: 'awarded',
      category: 'designation',
    });
  }
  for (const badge of ambassador.badges || []) {
    items.push({
      id: `badge_${badge.id}`,
      name: badge.label,
      description: badge.description,
      dateEarned: badge.earnedAt || ambassador.updatedAt || ambassador.createdAt,
      status: 'verified',
      category: 'milestone',
    });
  }
  const approvedActs = activities.filter((a) => a.status === 'approved');
  if (approvedActs.length > 0) {
    items.push({
      id: 'first_verified_activity',
      name: `${approvedActs.length} Verified Campus Activit${approvedActs.length === 1 ? 'y' : 'ies'}`,
      description: 'Submitted campus activities reviewed and approved by VirIntern admins.',
      dateEarned: approvedActs[0].reviewedAt || approvedActs[0].updatedAt,
      status: 'verified',
      category: 'activity',
    });
  }
  for (const cert of certificates.filter((c) => c.status === 'active')) {
    const cType = cert.certificateType || 'appointment';
    items.push({
      id: `cert_${cert.certificateId}`,
      name: CERTIFICATE_TYPE_META[cType]?.title || 'Ambassador Certificate',
      description: `Serial: ${cert.certificateId} · Verified official VirIntern credential.`,
      dateEarned: cert.issuedAt,
      status: 'verified',
      category: 'certificate',
    });
  }
  return items;
}

/**
 * Produces a privacy-safe public leaderboard projection ranked by verified
 * performance points, then eligible completed purchase revenue, then sales count.
 * Never exposes email, phone, bank/UPI, or referred student data.
 */
export function buildPublicAmbassadorLeaderboard(
  ambassadors: AmbassadorRecord[],
  settings: Partial<AmbassadorProgramSettings> = DEFAULT_AMBASSADOR_SETTINGS
): AmbassadorLeaderboardEntry[] {
  const active = ambassadors
    .filter((a) => a.status === 'active')
    .sort((a, b) => {
      const ptsDiff = (Number(b.performancePoints) || 0) - (Number(a.performancePoints) || 0);
      if (ptsDiff !== 0) return ptsDiff;
      const revDiff = (Number(b.totalConversionRevenue) || 0) - (Number(a.totalConversionRevenue) || 0);
      if (revDiff !== 0) return revDiff;
      const salesDiff =
        (Number(b.successfulPaidConversions) || 0) - (Number(a.successfulPaidConversions) || 0);
      if (salesDiff !== 0) return salesDiff;
      const regDiff = (Number(b.verifiedRegistrations) || 0) - (Number(a.verifiedRegistrations) || 0);
      if (regDiff !== 0) return regDiff;
      return Date.parse(a.createdAt || '') - Date.parse(b.createdAt || '');
    });

  return active.map((a, idx) => {
    const pts = Math.max(0, Number(a.performancePoints) || 0);
    return {
      rank: idx + 1,
      ambassadorId: a.ambassadorId,
      name: a.name,
      college: a.college,
      cohortName: a.cohortName || settings.cohortName || DEFAULT_AMBASSADOR_SETTINGS.cohortName,
      verifiedRegistrations: Number(a.verifiedRegistrations) || 0,
      verifiedActivitiesCount: Number(a.verifiedActivitiesCount) || 0,
      performancePoints: pts,
      successfulPaidConversions: Number(a.successfulPaidConversions) || 0,
      totalConversionRevenue: roundInr(Number(a.totalConversionRevenue) || 0),
      achievementLevel: computeAchievementLevel(a.verifiedRegistrations, settings),
      recognitionTier: a.recognitionTier || computeRecognitionTier(pts, settings),
      designation: a.designation || 'Student Ambassador',
      badgesCount: Array.isArray(a.badges) ? a.badges.length : 0,
    };
  });
}

export function generateCertificateVerificationUrl(
  certificateId: string,
  origin = 'https://virintern.in'
): string {
  const safeOrigin = String(origin || 'https://virintern.in').replace(/\/+$/, '');
  return `${safeOrigin}/ambassador?verifyCert=${encodeURIComponent(String(certificateId || '').trim().toUpperCase())}`;
}

export function generateAmbassadorIdVerifyUrl(
  ambassadorId: string,
  origin = 'https://virintern.in'
): string {
  const safeOrigin = String(origin || 'https://virintern.in').replace(/\/+$/, '');
  const cleanId = String(ambassadorId || '').trim().toUpperCase();
  return `${safeOrigin}/verify-ambassador/${encodeURIComponent(cleanId)}`;
}

/**
 * Authoritative status check for public QR verification of an Ambassador Digital ID Card.
 * Precedence: NOT_FOUND -> REVOKED -> SUSPENDED -> EXPIRED -> VALID.
 */
export function computeIdVerificationStatus(
  ambassador: Pick<AmbassadorRecord, 'status' | 'programEndDate'> | null | undefined,
  idCardDoc: Pick<AmbassadorDocumentRecord, 'status' | 'validUntil'> | null | undefined,
  nowMs = Date.now()
): AmbassadorVerificationStatus {
  if (!ambassador) return 'NOT_FOUND';
  if (idCardDoc && idCardDoc.status === 'revoked') return 'REVOKED';
  if ((ambassador.status as string) === 'revoked') return 'REVOKED';
  if (ambassador.status === 'suspended') return 'SUSPENDED';

  const endRaw = String(idCardDoc?.validUntil || ambassador.programEndDate || '').trim();
  if (endRaw) {
    // Treat YYYY-MM-DD as valid through end of day UTC
    const normalized = /^\d{4}-\d{2}-\d{2}$/.test(endRaw)
      ? `${endRaw}T23:59:59.999Z`
      : endRaw;
    const endMs = Date.parse(normalized);
    if (Number.isFinite(endMs) && nowMs > endMs) {
      return 'EXPIRED';
    }
  }

  return 'VALID';
}

export interface AmbassadorPublicVerificationProjection {
  ambassadorId: string;
  name: string;
  college: string;
  programName: string;
  programDuration: string;
  cohortName: string;
  designation: string;
  status: Exclude<AmbassadorVerificationStatus, 'NOT_FOUND'>;
  appointmentStatus: string;
  validFrom: string;
  validUntil: string;
  issuedAt: string;
  idCardSerial?: string;
  idCardStatus?: AmbassadorDocumentRecord['status'];
  revokedReason?: string;
  updatedAt: string;
}

/**
 * Builds the strictly sanitized public QR verification projection stored in
 * /ambassador_verification_public/{ambassadorId}.
 * Guarantees ZERO PII (no email, phone, referralCode, earnings, wallet, bank/UPI, or auth UID).
 */
export function buildPublicVerificationProjection(params: {
  ambassador: AmbassadorRecord;
  idCard?: AmbassadorDocumentRecord | null;
  appointmentLetter?: AmbassadorDocumentRecord | null;
  settings?: Partial<AmbassadorProgramSettings>;
  nowIso?: string;
}): AmbassadorPublicVerificationProjection {
  const { ambassador, idCard, appointmentLetter, settings } = params;
  const nowIso = params.nowIso || new Date().toISOString();
  const status = computeIdVerificationStatus(ambassador, idCard);
  const durationMonths = Number(settings?.durationMonths ?? DEFAULT_AMBASSADOR_SETTINGS.durationMonths ?? 3);
  const programDuration = `${durationMonths} Month${durationMonths === 1 ? '' : 's'}`;
  const programName =
    settings?.programName ||
    DEFAULT_AMBASSADOR_SETTINGS.programName ||
    'VirIntern Student Ambassador Program 2027';

  const appointmentStatus =
    status === 'REVOKED'
      ? 'Revoked'
      : status === 'SUSPENDED'
      ? 'Suspended'
      : status === 'EXPIRED'
      ? 'Completed / Expired'
      : 'Approved & Active';

  const out: AmbassadorPublicVerificationProjection = {
    ambassadorId: String(ambassador.ambassadorId || '').trim().toUpperCase(),
    name: String(ambassador.name || '').trim(),
    college: String(ambassador.college || '').trim(),
    programName,
    programDuration,
    cohortName:
      idCard?.cohortName ||
      ambassador.cohortName ||
      settings?.cohortName ||
      DEFAULT_AMBASSADOR_SETTINGS.cohortName ||
      'January–March 2027',
    designation: idCard?.designation || ambassador.designation || 'Student Ambassador',
    status: status === 'NOT_FOUND' ? 'REVOKED' : status,
    appointmentStatus,
    validFrom:
      idCard?.validFrom ||
      ambassador.programStartDate ||
      settings?.cohortStartDate ||
      DEFAULT_AMBASSADOR_SETTINGS.cohortStartDate ||
      '2027-01-01',
    validUntil:
      idCard?.validUntil ||
      ambassador.programEndDate ||
      settings?.cohortEndDate ||
      DEFAULT_AMBASSADOR_SETTINGS.cohortEndDate ||
      '2027-03-31',
    issuedAt:
      appointmentLetter?.issuedAt ||
      idCard?.issuedAt ||
      ambassador.joiningDate ||
      ambassador.createdAt ||
      nowIso,
    updatedAt: nowIso,
  };

  if (idCard?.serialNumber) out.idCardSerial = idCard.serialNumber;
  if (idCard?.status) out.idCardStatus = idCard.status;
  if (status === 'REVOKED') {
    out.revokedReason =
      idCard?.revokedReason ||
      ambassador.statusAuditReason ||
      'Appointment revoked by VirIntern administrator.';
  }

  return out;
}

export function formatDocumentDisplayDate(raw?: string | null): string {
  const s = String(raw || '').trim();
  if (!s) return '—';
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00.000Z` : s;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return s;
  return d.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function buildReferralLink(code: string, origin = 'https://virintern.in'): string {
  const safeOrigin = String(origin || 'https://virintern.in').replace(/\/+$/, '');
  const cleanCode = sanitizeReferralCode(code);
  return `${safeOrigin}/?ref=${encodeURIComponent(cleanCode)}`;
}

export interface PendingReferralMeta {
  code: string;
  capturedAt: string;
  source?: string;
  validated?: boolean;
  ambassadorName?: string;
}

const REFERRAL_COOKIE_NAME = 'virintern_ref';
const REFERRAL_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function readReferralCookie(): string | null {
  if (typeof document === 'undefined' || !document.cookie) return null;
  try {
    const parts = document.cookie.split(';');
    for (const part of parts) {
      const [rawKey, ...rest] = part.trim().split('=');
      if (rawKey === REFERRAL_COOKIE_NAME) {
        return decodeURIComponent(rest.join('='));
      }
    }
  } catch {}
  return null;
}

function writeReferralCookie(code: string): void {
  if (typeof document === 'undefined') return;
  try {
    const secure = typeof window !== 'undefined' && window.location?.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${REFERRAL_COOKIE_NAME}=${encodeURIComponent(code)}; Path=/; Max-Age=2592000; SameSite=Lax${secure}`;
  } catch {}
}

function eraseReferralCookie(): void {
  if (typeof document === 'undefined') return;
  try {
    document.cookie = `${REFERRAL_COOKIE_NAME}=; Path=/; Max-Age=0; SameSite=Lax`;
  } catch {}
}

function writePendingPayloadAllLayers(payload: PendingReferralMeta): void {
  const serialized = JSON.stringify(payload);
  try {
    window.localStorage.setItem(AMBASSADOR_REFERRAL_STORAGE_KEY, serialized);
  } catch {}
  try {
    window.sessionStorage.setItem(AMBASSADOR_REFERRAL_STORAGE_KEY, serialized);
  } catch {}
  writeReferralCookie(payload.code);
}

export function readPendingReferralMeta(): PendingReferralMeta | null {
  if (typeof window === 'undefined') return null;

  const parseRaw = (raw: string | null): PendingReferralMeta | null => {
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as Partial<PendingReferralMeta>;
      const code = sanitizeReferralCode(parsed?.code);
      if (!code) return null;
      const capturedAt = parsed?.capturedAt || new Date().toISOString();
      const ageMs = Date.now() - Date.parse(capturedAt);
      if (Number.isFinite(ageMs) && ageMs > REFERRAL_TTL_MS) {
        clearPendingReferralCode();
        return null;
      }
      return {
        code,
        capturedAt,
        source: parsed?.source,
        validated: parsed?.validated,
        ambassadorName: parsed?.ambassadorName,
      };
    } catch {
      return null;
    }
  };

  let fromLocal: PendingReferralMeta | null = null;
  let fromSession: PendingReferralMeta | null = null;
  try {
    fromLocal = parseRaw(window.localStorage.getItem(AMBASSADOR_REFERRAL_STORAGE_KEY));
  } catch {}
  try {
    fromSession = parseRaw(window.sessionStorage.getItem(AMBASSADOR_REFERRAL_STORAGE_KEY));
  } catch {}

  const found = fromLocal || fromSession;
  if (found) {
    // Re-hydrate any cleared storage layer automatically
    writePendingPayloadAllLayers(found);
    return found;
  }

  const cookieCode = sanitizeReferralCode(readReferralCookie());
  if (cookieCode) {
    const recovered: PendingReferralMeta = {
      code: cookieCode,
      capturedAt: new Date().toISOString(),
      source: 'cookie',
    };
    writePendingPayloadAllLayers(recovered);
    return recovered;
  }

  return null;
}

// Client-side referral code persistence across navigation, refreshes, redirects & mobile browsers
export function storePendingReferralCode(
  code?: string | null,
  options?: { force?: boolean; source?: string; validated?: boolean; ambassadorName?: string }
): string | null {
  if (typeof window === 'undefined') return null;
  const clean = sanitizeReferralCode(code);
  if (!clean) return null;

  // Preserve original valid referral attribution during the registration journey unless forced
  if (!options?.force) {
    const existing = readPendingReferralMeta();
    if (existing && existing.code && existing.code !== clean) {
      return existing.code;
    }
    if (existing && existing.code === clean) {
      const merged: PendingReferralMeta = {
        ...existing,
        validated: options?.validated ?? existing.validated,
        ambassadorName: options?.ambassadorName ?? existing.ambassadorName,
      };
      writePendingPayloadAllLayers(merged);
      return merged.code;
    }
  }

  const payload: PendingReferralMeta = {
    code: clean,
    capturedAt: new Date().toISOString(),
    source: options?.source || 'link',
    validated: options?.validated,
    ambassadorName: options?.ambassadorName,
  };
  writePendingPayloadAllLayers(payload);
  return clean;
}

export function readPendingReferralCode(): string | null {
  return readPendingReferralMeta()?.code || null;
}

export function clearPendingReferralCode(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(AMBASSADOR_REFERRAL_STORAGE_KEY);
  } catch {}
  try {
    window.sessionStorage.removeItem(AMBASSADOR_REFERRAL_STORAGE_KEY);
  } catch {}
  eraseReferralCookie();
}
