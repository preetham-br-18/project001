import type express from 'express';
import crypto from 'crypto';
import type {
  AmbassadorApplication,
  AmbassadorCertificate,
  AmbassadorCommissionRecord,
  AmbassadorCompetition,
  AmbassadorLedgerEntry,
  AmbassadorLedgerEntryType,
  AmbassadorMonthlySaleRow,
  AmbassadorPayoutMethod,
  AmbassadorProgramSettings,
  AmbassadorRecord,
  AmbassadorReferralRecord,
  AmbassadorRewardAward,
  AmbassadorRewardType,
  AmbassadorWalletSummary,
  AmbassadorWithdrawalRecord,
} from '../types.ts';
import {
  DEFAULT_AMBASSADOR_SETTINGS,
  buildPublicAmbassadorLeaderboard,
  checkReferralFraudGuard,
  computeAchievementLevel,
  computeAmbassadorBadges,
  computeAmbassadorWallet,
  computePurchaseCommission,
  generateAmbassadorCode,
  generateAmbassadorId,
  getMonthKey,
  maskEmailForPrivacy,
  maskPayoutDetails,
  roundInr,
  sanitizeReferralCode,
  validateAmbassadorApplication,
  validateWithdrawalRequest,
} from '../utils/ambassadorUtils.ts';

export interface AmbassadorAuthUser {
  uid: string;
  email?: string;
  displayName?: string;
  emailVerified?: boolean;
}

export interface AmbassadorRoutesDeps {
  loadJsonFile: <T>(filename: string, fallback: T) => T;
  saveJsonFile: (filename: string, data: any) => void;
  verifyFirebaseAuthRequest: (req: express.Request) => Promise<AmbassadorAuthUser | null>;
  isServerAuthorizedAdminForRequest: (
    req: express.Request,
    authUser: AmbassadorAuthUser | null
  ) => Promise<boolean>;
  lookupRateLimiter: express.RequestHandler;
  paymentRateLimiter: express.RequestHandler;
  firestoreAdapter: {
    isConfigured: () => boolean;
    getDocument: <T>(collection: string, docId: string) => Promise<T | null>;
    saveDocument: (collection: string, docId: string, data: Record<string, any>) => Promise<boolean>;
  };
}

export interface AmbassadorPaymentHooks {
  recordPaidConversion: (params: {
    userId: string;
    purchaseId: string;
    source: 'store' | 'vtu';
    amountInr: number;
    razorpayOrderId?: string;
    razorpayPaymentId?: string;
  }) => Promise<AmbassadorReferralRecord | null>;
  revokePaidConversion: (params: {
    purchaseId: string;
    reason?: string;
  }) => Promise<AmbassadorReferralRecord | null>;
}

function sanitizeDocId(raw?: string | null, prefix = 'amb'): string {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100);
  if (cleaned && /^[a-z0-9_-]{1,100}$/.test(cleaned)) return cleaned;
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function sanitizeReferralForAmbassador(r: AmbassadorReferralRecord): AmbassadorReferralRecord {
  const { referredEmail, ...rest } = r;
  return {
    ...rest,
    referredEmailMasked: r.referredEmailMasked || maskEmailForPrivacy(referredEmail),
  };
}

function sanitizeWithdrawalForAmbassador(w: AmbassadorWithdrawalRecord): AmbassadorWithdrawalRecord {
  return {
    ...w,
    bankAccountNumber: undefined,
    upiId: undefined,
    bankIfsc: undefined,
  };
}

function normalizeSettings(raw: Partial<AmbassadorProgramSettings> & Record<string, any>): AmbassadorProgramSettings {
  // Intentionally strip any legacy registration cash reward field (e.g. rewardPerVerifiedInr)
  return {
    id: 'default',
    programOpen: typeof raw.programOpen === 'boolean' ? raw.programOpen : DEFAULT_AMBASSADOR_SETTINGS.programOpen,
    leaderboardPublic:
      typeof raw.leaderboardPublic === 'boolean'
        ? raw.leaderboardPublic
        : DEFAULT_AMBASSADOR_SETTINGS.leaderboardPublic,
    minVerifiedBronze: Math.max(1, Number(raw.minVerifiedBronze ?? DEFAULT_AMBASSADOR_SETTINGS.minVerifiedBronze) || 5),
    minVerifiedSilver: Math.max(1, Number(raw.minVerifiedSilver ?? DEFAULT_AMBASSADOR_SETTINGS.minVerifiedSilver) || 15),
    minVerifiedGold: Math.max(1, Number(raw.minVerifiedGold ?? DEFAULT_AMBASSADOR_SETTINGS.minVerifiedGold) || 30),
    minVerifiedPlatinum: Math.max(
      1,
      Number(raw.minVerifiedPlatinum ?? DEFAULT_AMBASSADOR_SETTINGS.minVerifiedPlatinum) || 60
    ),
    commissionPercent: Math.min(
      50,
      Math.max(0, Number(raw.commissionPercent ?? DEFAULT_AMBASSADOR_SETTINGS.commissionPercent) || 0)
    ),
    minWithdrawalInr: Math.max(
      1,
      Number(raw.minWithdrawalInr ?? DEFAULT_AMBASSADOR_SETTINGS.minWithdrawalInr) || 500
    ),
    commissionHoldDays: Math.min(
      90,
      Math.max(0, Math.floor(Number(raw.commissionHoldDays ?? DEFAULT_AMBASSADOR_SETTINGS.commissionHoldDays) || 0))
    ),
    certificateThreshold: Math.max(
      1,
      Number(raw.certificateThreshold ?? DEFAULT_AMBASSADOR_SETTINGS.certificateThreshold) || 10
    ),
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
  };
}

export function registerAmbassadorRoutes(
  app: express.Express,
  deps: AmbassadorRoutesDeps
): AmbassadorPaymentHooks {
  const applicationsStore = new Map<string, AmbassadorApplication>(
    Object.entries(
      deps.loadJsonFile<Record<string, AmbassadorApplication>>('ambassador_applications.json', {})
    )
  );
  const ambassadorsStore = new Map<string, AmbassadorRecord>(
    Object.entries(deps.loadJsonFile<Record<string, AmbassadorRecord>>('ambassadors.json', {}))
  );
  const referralsStore = new Map<string, AmbassadorReferralRecord>(
    Object.entries(
      deps.loadJsonFile<Record<string, AmbassadorReferralRecord>>('ambassador_referrals.json', {})
    )
  );
  const certificatesStore = new Map<string, AmbassadorCertificate>(
    Object.entries(
      deps.loadJsonFile<Record<string, AmbassadorCertificate>>('ambassador_certificates.json', {})
    )
  );
  const commissionsStore = new Map<string, AmbassadorCommissionRecord>(
    Object.entries(
      deps.loadJsonFile<Record<string, AmbassadorCommissionRecord>>('ambassador_commissions.json', {})
    )
  );
  const withdrawalsStore = new Map<string, AmbassadorWithdrawalRecord>(
    Object.entries(
      deps.loadJsonFile<Record<string, AmbassadorWithdrawalRecord>>('ambassador_withdrawals.json', {})
    )
  );
  const ledgerStore = new Map<string, AmbassadorLedgerEntry>(
    Object.entries(deps.loadJsonFile<Record<string, AmbassadorLedgerEntry>>('ambassador_ledger.json', {}))
  );
  const competitionsStore = new Map<string, AmbassadorCompetition>(
    Object.entries(
      deps.loadJsonFile<Record<string, AmbassadorCompetition>>('ambassador_competitions.json', {})
    )
  );
  const rewardsStore = new Map<string, AmbassadorRewardAward>(
    Object.entries(deps.loadJsonFile<Record<string, AmbassadorRewardAward>>('ambassador_rewards.json', {}))
  );

  let settings: AmbassadorProgramSettings = normalizeSettings(
    deps.loadJsonFile<Partial<AmbassadorProgramSettings>>('ambassador_settings.json', {})
  );

  const mirror = async (col: string, id: string, data: Record<string, any>) => {
    if (!deps.firestoreAdapter.isConfigured()) return;
    await deps.firestoreAdapter.saveDocument(col, id, data).catch(() => {});
  };

  const persistAll = () => {
    deps.saveJsonFile('ambassador_applications.json', Object.fromEntries(applicationsStore));
    deps.saveJsonFile('ambassadors.json', Object.fromEntries(ambassadorsStore));
    deps.saveJsonFile('ambassador_referrals.json', Object.fromEntries(referralsStore));
    deps.saveJsonFile('ambassador_certificates.json', Object.fromEntries(certificatesStore));
    deps.saveJsonFile('ambassador_commissions.json', Object.fromEntries(commissionsStore));
    deps.saveJsonFile('ambassador_withdrawals.json', Object.fromEntries(withdrawalsStore));
    deps.saveJsonFile('ambassador_ledger.json', Object.fromEntries(ledgerStore));
    deps.saveJsonFile('ambassador_competitions.json', Object.fromEntries(competitionsStore));
    deps.saveJsonFile('ambassador_rewards.json', Object.fromEntries(rewardsStore));
    deps.saveJsonFile('ambassador_settings.json', settings);
  };

  const getWalletForAmbassador = (ambassadorDocId: string): AmbassadorWalletSummary => {
    const comms = Array.from(commissionsStore.values()).filter(
      (c) => c.ambassadorDocId === ambassadorDocId
    );
    const rews = Array.from(rewardsStore.values()).filter(
      (r) => r.ambassadorDocId === ambassadorDocId
    );
    const wds = Array.from(withdrawalsStore.values()).filter(
      (w) => w.ambassadorDocId === ambassadorDocId
    );
    return computeAmbassadorWallet({ commissions: comms, rewards: rews, withdrawals: wds });
  };

  const appendLedger = async (params: {
    ambassador: AmbassadorRecord;
    type: AmbassadorLedgerEntryType;
    amountInr: number;
    referenceId?: string;
    description: string;
    createdBy: string;
  }): Promise<AmbassadorLedgerEntry> => {
    const wallet = getWalletForAmbassador(params.ambassador.id);
    const id = `led_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const entry: AmbassadorLedgerEntry = {
      id,
      ambassadorDocId: params.ambassador.id,
      ambassadorId: params.ambassador.ambassadorId,
      ambassadorUid: params.ambassador.userId,
      type: params.type,
      amountInr: roundInr(params.amountInr),
      balanceAfterInr: wallet.availableBalance,
      referenceId: params.referenceId,
      description: params.description.slice(0, 400),
      createdBy: params.createdBy,
      createdAt: new Date().toISOString(),
    };
    ledgerStore.set(id, entry);
    deps.saveJsonFile('ambassador_ledger.json', Object.fromEntries(ledgerStore));
    await mirror('ambassador_ledger', id, entry);
    return entry;
  };

  const releaseMaturedCommissions = async (ambassadorDocId?: string) => {
    const nowMs = Date.now();
    let changed = false;
    for (const comm of commissionsStore.values()) {
      if (ambassadorDocId && comm.ambassadorDocId !== ambassadorDocId) continue;
      if (comm.status !== 'pending' || !comm.releaseAt) continue;
      if (Date.parse(comm.releaseAt) <= nowMs) {
        const now = new Date().toISOString();
        const updated: AmbassadorCommissionRecord = {
          ...comm,
          status: 'available',
          updatedAt: now,
        };
        commissionsStore.set(comm.id, updated);
        changed = true;
        await mirror('ambassador_commissions', updated.id, updated);
        const amb = ambassadorsStore.get(updated.ambassadorDocId);
        if (amb) {
          await appendLedger({
            ambassador: amb,
            type: 'commission_released',
            amountInr: updated.commissionAmountInr,
            referenceId: updated.purchaseId,
            description: `Commission released to available balance for order ${updated.purchaseId}.`,
            createdBy: 'system',
          });
        }
      }
    }
    if (changed) {
      deps.saveJsonFile('ambassador_commissions.json', Object.fromEntries(commissionsStore));
    }
  };

  const recomputeAmbassadorStats = async (ambassadorDocId: string): Promise<AmbassadorRecord | null> => {
    const amb = ambassadorsStore.get(ambassadorDocId);
    if (!amb) return null;

    await releaseMaturedCommissions(ambassadorDocId);

    const refs = Array.from(referralsStore.values()).filter(
      (r) => r.ambassadorDocId === ambassadorDocId
    );
    const eligibleRefs = refs.filter((r) => r.status !== 'flagged_fraud');
    const verifiedRefs = eligibleRefs.filter(
      (r) => r.status === 'verified' || r.status === 'converted'
    );

    const comms = Array.from(commissionsStore.values()).filter(
      (c) => c.ambassadorDocId === ambassadorDocId
    );
    const eligibleComms = comms.filter((c) => c.status !== 'reversed');
    const conversionRevenue = roundInr(
      eligibleComms.reduce((sum, c) => sum + (Number(c.purchaseAmountInr) || 0), 0)
    );
    const wallet = getWalletForAmbassador(ambassadorDocId);

    // Strictly purchase-based commissions + awarded cash prizes (ZERO registration rewards)
    const totalRewards = roundInr(wallet.totalLifetimeEarnings);
    const achievementLevel = computeAchievementLevel(verifiedRefs.length, settings);

    const updated: AmbassadorRecord = {
      ...amb,
      totalReferrals: eligibleRefs.length,
      verifiedRegistrations: verifiedRefs.length,
      successfulPaidConversions: eligibleComms.length,
      totalConversionRevenue: conversionRevenue,
      rewardsEarned: totalRewards,
      wallet,
      achievementLevel,
      badges: computeAmbassadorBadges(
        {
          verifiedRegistrations: verifiedRefs.length,
          successfulPaidConversions: eligibleComms.length,
          certificateId: amb.certificateId,
        },
        settings
      ),
      updatedAt: new Date().toISOString(),
    };

    ambassadorsStore.set(amb.id, updated);
    deps.saveJsonFile('ambassadors.json', Object.fromEntries(ambassadorsStore));
    await mirror('ambassadors', updated.id, updated);

    const board = buildPublicAmbassadorLeaderboard(Array.from(ambassadorsStore.values()), settings);
    const entry = board.find((b) => b.ambassadorId === updated.ambassadorId);
    if (entry && updated.status === 'active') {
      await mirror('ambassador_leaderboard_public', sanitizeDocId(updated.ambassadorId, 'lb'), entry);
    }
    return updated;
  };

  // One-time idempotent migration: preserve existing converted referrals as commission records
  // and recompute all existing ambassador balances under the revised zero-registration-reward policy.
  (() => {
    let migrated = false;
    for (const ref of referralsStore.values()) {
      if (
        ref.status === 'converted' &&
        ref.purchaseId &&
        Number(ref.conversionAmount) > 0
      ) {
        const commId = `comm_${sanitizeDocId(ref.purchaseId, 'pur')}`;
        if (!commissionsStore.has(commId)) {
          const pct = settings.commissionPercent;
          const commAmt = computePurchaseCommission(Number(ref.conversionAmount), pct);
          const created = ref.convertedAt || ref.createdAt || new Date().toISOString();
          commissionsStore.set(commId, {
            id: commId,
            ambassadorDocId: ref.ambassadorDocId,
            ambassadorId: ref.ambassadorId,
            ambassadorUid: ref.ambassadorUid,
            referralId: ref.id,
            referralCode: ref.referralCode,
            referredUserId: ref.referredUserId,
            referredEmailMasked: ref.referredEmailMasked || maskEmailForPrivacy(ref.referredEmail),
            purchaseId: ref.purchaseId,
            purchaseSource: ref.purchaseSource || 'store',
            purchaseAmountInr: roundInr(Number(ref.conversionAmount)),
            commissionPercent: pct,
            commissionAmountInr: commAmt,
            status: 'available',
            monthKey: getMonthKey(created),
            razorpayOrderId: ref.razorpayOrderId,
            razorpayPaymentId: ref.razorpayPaymentId,
            createdAt: created,
            updatedAt: new Date().toISOString(),
          });
          migrated = true;
        }
      }
    }
    // Strip legacy rewardPerVerifiedInr from saved settings file immediately
    deps.saveJsonFile('ambassador_settings.json', settings);
    if (migrated) {
      deps.saveJsonFile('ambassador_commissions.json', Object.fromEntries(commissionsStore));
    }
    // Recompute existing ambassador stats without legacy registration cash rewards
    for (const amb of ambassadorsStore.values()) {
      const refs = Array.from(referralsStore.values()).filter(
        (r) => r.ambassadorDocId === amb.id && r.status !== 'flagged_fraud'
      );
      const verifiedCount = refs.filter((r) => r.status === 'verified' || r.status === 'converted').length;
      const comms = Array.from(commissionsStore.values()).filter((c) => c.ambassadorDocId === amb.id);
      const eligibleComms = comms.filter((c) => c.status !== 'reversed');
      const wallet = getWalletForAmbassador(amb.id);
      ambassadorsStore.set(amb.id, {
        ...amb,
        totalReferrals: refs.length,
        verifiedRegistrations: verifiedCount,
        successfulPaidConversions: eligibleComms.length,
        totalConversionRevenue: roundInr(
          eligibleComms.reduce((s, c) => s + (Number(c.purchaseAmountInr) || 0), 0)
        ),
        rewardsEarned: wallet.totalLifetimeEarnings,
        wallet,
        achievementLevel: computeAchievementLevel(verifiedCount, settings),
      });
    }
    deps.saveJsonFile('ambassadors.json', Object.fromEntries(ambassadorsStore));
  })();

  const findAmbassadorByCode = (code: string): AmbassadorRecord | undefined => {
    const clean = sanitizeReferralCode(code);
    if (!clean) return undefined;
    return Array.from(ambassadorsStore.values()).find(
      (a) => sanitizeReferralCode(a.referralCode) === clean
    );
  };

  const buildMonthlySalesReport = (): AmbassadorMonthlySaleRow[] => {
    const grouped = new Map<string, AmbassadorMonthlySaleRow>();
    for (const comm of commissionsStore.values()) {
      if (comm.status === 'reversed') continue;
      const key = `${comm.monthKey}::${comm.ambassadorDocId}`;
      const amb = ambassadorsStore.get(comm.ambassadorDocId);
      const existing = grouped.get(key) || {
        monthKey: comm.monthKey,
        ambassadorDocId: comm.ambassadorDocId,
        ambassadorId: comm.ambassadorId,
        ambassadorName: amb?.name || comm.ambassadorId,
        college: amb?.college || '',
        salesCount: 0,
        revenueInr: 0,
        commissionInr: 0,
      };
      existing.salesCount += 1;
      existing.revenueInr = roundInr(existing.revenueInr + (Number(comm.purchaseAmountInr) || 0));
      existing.commissionInr = roundInr(existing.commissionInr + (Number(comm.commissionAmountInr) || 0));
      grouped.set(key, existing);
    }
    return Array.from(grouped.values()).sort((a, b) => {
      if (b.monthKey !== a.monthKey) return b.monthKey.localeCompare(a.monthKey);
      return b.revenueInr - a.revenueInr;
    });
  };

  // =========================================================================
  // PUBLIC ENDPOINTS
  // =========================================================================
  app.get('/api/ambassador/public-info', (_req, res) => {
    const leaderboard = settings.leaderboardPublic
      ? buildPublicAmbassadorLeaderboard(Array.from(ambassadorsStore.values()), settings)
      : [];
    const activeCompetitions = Array.from(competitionsStore.values())
      .filter((c) => c.status === 'active')
      .sort((a, b) => b.monthKey.localeCompare(a.monthKey));
    return res.json({
      settings,
      totalActiveAmbassadors: Array.from(ambassadorsStore.values()).filter((a) => a.status === 'active').length,
      leaderboard,
      competitions: activeCompetitions,
    });
  });

  app.get('/api/ambassador/leaderboard', async (req, res) => {
    const authUser = await deps.verifyFirebaseAuthRequest(req);
    const isAdmin = authUser ? await deps.isServerAuthorizedAdminForRequest(req, authUser) : false;
    if (!settings.leaderboardPublic && !isAdmin) {
      return res.json({
        leaderboardPublic: false,
        entries: [],
        message: 'The ambassador leaderboard is currently hidden by administrators.',
      });
    }
    const entries = buildPublicAmbassadorLeaderboard(Array.from(ambassadorsStore.values()), settings);
    return res.json({
      leaderboardPublic: settings.leaderboardPublic,
      entries,
    });
  });

  app.get('/api/ambassador/validate-code/:code', deps.lookupRateLimiter, (req, res) => {
    const amb = findAmbassadorByCode(String(req.params.code || ''));
    if (!amb || amb.status !== 'active') {
      return res.json({ valid: false });
    }
    return res.json({
      valid: true,
      referralCode: amb.referralCode,
      ambassadorName: amb.name,
      college: amb.college,
    });
  });

  app.get('/api/ambassador/certificates/verify/:certificateId', deps.lookupRateLimiter, (req, res) => {
    const certId = String(req.params.certificateId || '').trim().toUpperCase();
    const cert = Array.from(certificatesStore.values()).find(
      (c) => c.certificateId.toUpperCase() === certId
    );
    if (!cert) {
      return res.status(404).json({ valid: false, error: 'Ambassador certificate not found.' });
    }
    return res.json({
      valid: cert.status === 'active',
      certificate: cert,
    });
  });

  app.post('/api/ambassador/apply', deps.lookupRateLimiter, async (req, res) => {
    try {
      if (!settings.programOpen) {
        return res.status(403).json({
          error: 'Ambassador applications are currently closed. Please check back soon.',
        });
      }
      const authUser = await deps.verifyFirebaseAuthRequest(req);
      const body = req.body || {};
      const email = String(body.email || authUser?.email || '').trim().toLowerCase();
      const draft: Partial<AmbassadorApplication> = {
        fullName: String(body.fullName || '').trim().slice(0, 140),
        email,
        phone: String(body.phone || '').trim().slice(0, 30),
        college: String(body.college || '').trim().slice(0, 200),
        university: String(body.university || '').trim().slice(0, 200),
        department: String(body.department || '').trim().slice(0, 140),
        yearSemester: String(body.yearSemester || '').trim().slice(0, 80),
        linkedinUrl: String(body.linkedinUrl || '').trim().slice(0, 300),
        motivation: String(body.motivation || '').trim().slice(0, 2000),
      };

      const validationError = validateAmbassadorApplication(draft);
      if (validationError) {
        return res.status(400).json({ error: validationError });
      }

      const duplicate = Array.from(applicationsStore.values()).find(
        (a) =>
          (a.email.toLowerCase() === email ||
            (authUser?.uid && a.applicantUid && a.applicantUid === authUser.uid)) &&
          (a.status === 'pending' || a.status === 'approved')
      );
      if (duplicate) {
        return res.status(409).json({
          error:
            duplicate.status === 'approved'
              ? 'You are already an approved VirIntern Student Ambassador.'
              : 'An application with this email is already pending review.',
          application: duplicate,
        });
      }

      const now = new Date().toISOString();
      const appId = `amb_app_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
      const record: AmbassadorApplication = {
        id: appId,
        applicantUid: authUser?.uid || undefined,
        fullName: draft.fullName!,
        email: draft.email!,
        phone: draft.phone!,
        college: draft.college!,
        university: draft.university!,
        department: draft.department!,
        yearSemester: draft.yearSemester!,
        linkedinUrl: draft.linkedinUrl || '',
        motivation: draft.motivation!,
        status: 'pending',
        createdAt: now,
        updatedAt: now,
      };

      applicationsStore.set(appId, record);
      deps.saveJsonFile('ambassador_applications.json', Object.fromEntries(applicationsStore));
      await mirror('ambassador_applications', appId, record);

      return res.status(201).json({
        success: true,
        message: 'Application submitted! Our team will review it and notify you once approved.',
        application: record,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Unable to submit application.' });
    }
  });

  // =========================================================================
  // AUTHENTICATED AMBASSADOR PORTAL, REFERRALS & WITHDRAWALS
  // =========================================================================
  app.get('/api/ambassador/me', async (req, res) => {
    const authUser = await deps.verifyFirebaseAuthRequest(req);
    if (!authUser) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    const email = String(authUser.email || '').trim().toLowerCase();

    const application =
      Array.from(applicationsStore.values())
        .filter(
          (a) =>
            (a.applicantUid && a.applicantUid === authUser.uid) ||
            (email && a.email.toLowerCase() === email)
        )
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0] || null;

    let ambassador =
      Array.from(ambassadorsStore.values()).find(
        (a) => (a.userId && a.userId === authUser.uid) || (email && a.email.toLowerCase() === email)
      ) || null;

    if (ambassador && !ambassador.userId) {
      ambassador = { ...ambassador, userId: authUser.uid, updatedAt: new Date().toISOString() };
      ambassadorsStore.set(ambassador.id, ambassador);
      deps.saveJsonFile('ambassadors.json', Object.fromEntries(ambassadorsStore));
      await mirror('ambassadors', ambassador.id, ambassador);
    }

    if (ambassador) {
      ambassador = await recomputeAmbassadorStats(ambassador.id);
    }

    const referrals = ambassador
      ? Array.from(referralsStore.values())
          .filter((r) => r.ambassadorDocId === ambassador!.id)
          .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
          .map(sanitizeReferralForAmbassador)
      : [];

    const commissions = ambassador
      ? Array.from(commissionsStore.values())
          .filter((c) => c.ambassadorDocId === ambassador!.id)
          .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      : [];

    const withdrawals = ambassador
      ? Array.from(withdrawalsStore.values())
          .filter((w) => w.ambassadorDocId === ambassador!.id)
          .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
          .map(sanitizeWithdrawalForAmbassador)
      : [];

    const ledger = ambassador
      ? Array.from(ledgerStore.values())
          .filter((l) => l.ambassadorDocId === ambassador!.id)
          .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      : [];

    const rewards = ambassador
      ? Array.from(rewardsStore.values())
          .filter((r) => r.ambassadorDocId === ambassador!.id)
          .sort((a, b) => Date.parse(b.awardedAt) - Date.parse(a.awardedAt))
      : [];

    const competitions = Array.from(competitionsStore.values())
      .filter((c) => c.status === 'active' || c.status === 'completed')
      .sort((a, b) => b.monthKey.localeCompare(a.monthKey));

    const wallet = ambassador ? getWalletForAmbassador(ambassador.id) : null;

    const board = buildPublicAmbassadorLeaderboard(Array.from(ambassadorsStore.values()), settings);
    const rankEntry = ambassador
      ? board.find((b) => b.ambassadorId === ambassador!.ambassadorId)
      : undefined;

    const certificate = ambassador?.certificateId
      ? Array.from(certificatesStore.values()).find((c) => c.certificateId === ambassador!.certificateId) || null
      : null;

    return res.json({
      application,
      ambassador,
      referrals,
      commissions,
      wallet,
      withdrawals,
      ledger,
      rewards,
      competitions,
      leaderboardRank: rankEntry?.rank ?? null,
      totalActiveAmbassadors: board.length,
      certificate,
      settings,
    });
  });

  app.post('/api/ambassador/referrals/attribute', deps.paymentRateLimiter, async (req, res) => {
    try {
      const authUser = await deps.verifyFirebaseAuthRequest(req);
      if (!authUser) {
        return res.status(401).json({ error: 'Authentication required to attribute referral.' });
      }
      const cleanCode = sanitizeReferralCode(req.body?.referralCode);
      if (!cleanCode) {
        return res.status(400).json({ error: 'Referral code is required.' });
      }
      const amb = findAmbassadorByCode(cleanCode);
      if (!amb) {
        return res.status(404).json({ error: 'Referral code does not match an active ambassador.' });
      }

      const existingIds = new Set(Array.from(referralsStore.values()).map((r) => r.referredUserId));
      const guard = checkReferralFraudGuard({
        ambassador: amb,
        referredUserId: authUser.uid,
        referredEmail: authUser.email,
        existingReferredUserIds: existingIds,
      });

      if (!guard.allowed) {
        const blocked = guard as {
          allowed: false;
          reason: string;
          code: 'inactive' | 'self_referral' | 'duplicate';
        };
        return res.status(blocked.code === 'duplicate' ? 409 : 400).json({
          attributed: false,
          code: blocked.code,
          error: blocked.reason,
        });
      }

      const now = new Date().toISOString();
      const refId = `ref_${sanitizeDocId(authUser.uid, 'u')}`;
      const isVerifiedEmail = Boolean(authUser.emailVerified);
      const referral: AmbassadorReferralRecord = {
        id: refId,
        ambassadorId: amb.ambassadorId,
        ambassadorDocId: amb.id,
        ambassadorUid: amb.userId,
        referralCode: amb.referralCode,
        referredUserId: authUser.uid,
        referredEmail: String(authUser.email || '').trim().toLowerCase(),
        referredEmailMasked: maskEmailForPrivacy(authUser.email),
        status: isVerifiedEmail ? 'verified' : 'pending_verification',
        verifiedAt: isVerifiedEmail ? now : undefined,
        rewardAmount: 0, // Zero cash reward for registrations
        createdAt: now,
        updatedAt: now,
      };

      referralsStore.set(refId, referral);
      deps.saveJsonFile('ambassador_referrals.json', Object.fromEntries(referralsStore));
      await mirror('ambassador_referrals', refId, referral);
      await recomputeAmbassadorStats(amb.id);

      return res.json({
        attributed: true,
        status: referral.status,
        ambassadorName: amb.name,
        referral: sanitizeReferralForAmbassador(referral),
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Unable to attribute referral.' });
    }
  });

  app.post('/api/ambassador/withdrawals/request', deps.paymentRateLimiter, async (req, res) => {
    try {
      const authUser = await deps.verifyFirebaseAuthRequest(req);
      if (!authUser) {
        return res.status(401).json({ error: 'Authentication required.' });
      }
      const email = String(authUser.email || '').trim().toLowerCase();
      const amb = Array.from(ambassadorsStore.values()).find(
        (a) => (a.userId && a.userId === authUser.uid) || (email && a.email.toLowerCase() === email)
      );
      if (!amb) {
        return res.status(404).json({ error: 'Ambassador account not found.' });
      }
      if (amb.status !== 'active') {
        return res.status(403).json({
          error: 'Suspended ambassadors cannot submit withdrawal requests.',
        });
      }

      await recomputeAmbassadorStats(amb.id);
      const wallet = getWalletForAmbassador(amb.id);
      const body = req.body || {};
      const payoutMethod: AmbassadorPayoutMethod =
        body.payoutMethod === 'bank_transfer' ? 'bank_transfer' : 'upi';
      const amountInr = roundInr(Number(body.amountInr));

      const validationError = validateWithdrawalRequest({
        amountInr,
        availableBalance: wallet.availableBalance,
        minWithdrawalInr: settings.minWithdrawalInr,
        hasActiveRequest: wallet.hasActiveWithdrawalRequest,
        payoutMethod,
        upiId: body.upiId,
        bankAccountHolder: body.bankAccountHolder,
        bankAccountNumber: body.bankAccountNumber,
        bankIfsc: body.bankIfsc,
        bankName: body.bankName,
      });
      if (validationError) {
        return res.status(wallet.hasActiveWithdrawalRequest ? 409 : 400).json({
          error: validationError,
        });
      }

      const now = new Date().toISOString();
      const id = `wd_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
      const record: AmbassadorWithdrawalRecord = {
        id,
        ambassadorDocId: amb.id,
        ambassadorId: amb.ambassadorId,
        ambassadorUid: amb.userId || authUser.uid,
        ambassadorName: amb.name,
        ambassadorEmail: amb.email,
        amountInr,
        payoutMethod,
        payoutDetailsMasked: maskPayoutDetails({
          payoutMethod,
          upiId: body.upiId,
          bankAccountNumber: body.bankAccountNumber,
          bankName: body.bankName,
        }),
        upiId: payoutMethod === 'upi' ? String(body.upiId || '').trim().slice(0, 120) : undefined,
        bankAccountHolder:
          payoutMethod === 'bank_transfer'
            ? String(body.bankAccountHolder || '').trim().slice(0, 120)
            : undefined,
        bankAccountNumber:
          payoutMethod === 'bank_transfer'
            ? String(body.bankAccountNumber || '').replace(/\s+/g, '').slice(0, 24)
            : undefined,
        bankIfsc:
          payoutMethod === 'bank_transfer'
            ? String(body.bankIfsc || '').trim().toUpperCase().slice(0, 16)
            : undefined,
        bankName:
          payoutMethod === 'bank_transfer'
            ? String(body.bankName || '').trim().slice(0, 120)
            : undefined,
        status: 'pending',
        createdAt: now,
        updatedAt: now,
      };

      withdrawalsStore.set(id, record);
      deps.saveJsonFile('ambassador_withdrawals.json', Object.fromEntries(withdrawalsStore));
      await mirror('ambassador_withdrawals', id, record);

      return res.status(201).json({
        success: true,
        message: `Withdrawal request for ₹${amountInr} submitted for admin review. Balance will be deducted once paid.`,
        withdrawal: sanitizeWithdrawalForAmbassador(record),
        wallet: getWalletForAmbassador(amb.id),
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Unable to submit withdrawal request.' });
    }
  });

  // =========================================================================
  // ADMIN MANAGEMENT ENDPOINTS (Authorized Admins Only)
  // =========================================================================
  const requireAdmin = async (
    req: express.Request,
    res: express.Response
  ): Promise<AmbassadorAuthUser | null> => {
    const authUser = await deps.verifyFirebaseAuthRequest(req);
    if (!authUser || !(await deps.isServerAuthorizedAdminForRequest(req, authUser))) {
      res.status(403).json({ error: 'Authorized administrator access required.' });
      return null;
    }
    return authUser;
  };

  app.get('/api/ambassador/admin/overview', async (req, res) => {
    if (!(await requireAdmin(req, res))) return;
    await releaseMaturedCommissions();

    const applications = Array.from(applicationsStore.values()).sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
    );
    const ambassadors = Array.from(ambassadorsStore.values())
      .map((a) => ({ ...a, wallet: getWalletForAmbassador(a.id) }))
      .sort((a, b) => (b.totalConversionRevenue || 0) - (a.totalConversionRevenue || 0));
    const referrals = Array.from(referralsStore.values()).sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
    );
    const certificates = Array.from(certificatesStore.values()).sort(
      (a, b) => Date.parse(b.issuedAt) - Date.parse(a.issuedAt)
    );
    const commissions = Array.from(commissionsStore.values()).sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
    );
    const withdrawals = Array.from(withdrawalsStore.values()).sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
    );
    const ledger = Array.from(ledgerStore.values()).sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
    );
    const competitions = Array.from(competitionsStore.values()).sort((a, b) =>
      b.monthKey.localeCompare(a.monthKey)
    );
    const rewards = Array.from(rewardsStore.values()).sort(
      (a, b) => Date.parse(b.awardedAt) - Date.parse(a.awardedAt)
    );
    const monthlySales = buildMonthlySalesReport();

    return res.json({
      applications,
      ambassadors,
      referrals,
      certificates,
      commissions,
      withdrawals,
      ledger,
      competitions,
      rewards,
      monthlySales,
      settings,
      leaderboard: buildPublicAmbassadorLeaderboard(ambassadors, settings),
    });
  });

  app.post('/api/ambassador/admin/applications/:id/review', async (req, res) => {
    const admin = await requireAdmin(req, res);
    if (!admin) return;
    const appId = String(req.params.id || '').trim();
    const application = applicationsStore.get(appId);
    if (!application) return res.status(404).json({ error: 'Application not found.' });
    const { decision, adminNote, customAmbassadorId, customReferralCode } = req.body || {};
    if (decision !== 'approve' && decision !== 'reject') {
      return res.status(400).json({ error: 'Decision must be "approve" or "reject".' });
    }
    const now = new Date().toISOString();

    if (decision === 'reject') {
      const updatedApp: AmbassadorApplication = {
        ...application,
        status: 'rejected',
        adminNote: String(adminNote || '').trim().slice(0, 500) || undefined,
        reviewedBy: admin.email || admin.uid,
        reviewedAt: now,
        updatedAt: now,
      };
      applicationsStore.set(appId, updatedApp);
      persistAll();
      await mirror('ambassador_applications', appId, updatedApp);
      return res.json({ success: true, application: updatedApp });
    }

    const seq = ambassadorsStore.size + 1;
    const requestedId = String(customAmbassadorId || '').trim().toUpperCase();
    const ambassadorId = requestedId || generateAmbassadorId(seq);
    const duplicateId = Array.from(ambassadorsStore.values()).find(
      (a) => a.ambassadorId.toUpperCase() === ambassadorId && a.applicationId !== appId
    );
    if (duplicateId) {
      return res.status(409).json({ error: `Ambassador ID "${ambassadorId}" is already assigned.` });
    }

    const requestedCode = sanitizeReferralCode(customReferralCode);
    let referralCode = requestedCode || generateAmbassadorCode(application.fullName, seq);
    while (findAmbassadorByCode(referralCode)) {
      referralCode = generateAmbassadorCode(
        application.fullName,
        seq + Math.floor(Math.random() * 89 + 10)
      );
    }

    const docId = sanitizeDocId(application.applicantUid || `amb-${ambassadorId}`, 'amb');
    const existingAmb = ambassadorsStore.get(docId);
    const ambassador: AmbassadorRecord = existingAmb
      ? {
          ...existingAmb,
          ambassadorId,
          referralCode: requestedCode || existingAmb.referralCode,
          status: 'active',
          updatedAt: now,
        }
      : {
          id: docId,
          ambassadorId,
          userId: application.applicantUid,
          applicationId: application.id,
          name: application.fullName,
          email: application.email,
          phone: application.phone,
          college: application.college,
          university: application.university,
          department: application.department,
          yearSemester: application.yearSemester,
          linkedinUrl: application.linkedinUrl,
          referralCode,
          status: 'active',
          totalReferrals: 0,
          verifiedRegistrations: 0,
          successfulPaidConversions: 0,
          totalConversionRevenue: 0,
          rewardsEarned: 0,
          achievementLevel: 'starter',
          badges: [],
          createdAt: now,
          updatedAt: now,
        };

    const updatedApp: AmbassadorApplication = {
      ...application,
      status: 'approved',
      assignedAmbassadorId: ambassador.ambassadorId,
      assignedReferralCode: ambassador.referralCode,
      adminNote: String(adminNote || '').trim().slice(0, 500) || undefined,
      reviewedBy: admin.email || admin.uid,
      reviewedAt: now,
      updatedAt: now,
    };

    applicationsStore.set(appId, updatedApp);
    ambassadorsStore.set(ambassador.id, ambassador);
    persistAll();
    await Promise.all([
      mirror('ambassador_applications', appId, updatedApp),
      mirror('ambassadors', ambassador.id, ambassador),
    ]);
    await recomputeAmbassadorStats(ambassador.id);

    return res.json({
      success: true,
      application: updatedApp,
      ambassador: ambassadorsStore.get(ambassador.id),
    });
  });

  app.patch('/api/ambassador/admin/ambassadors/:id/status', async (req, res) => {
    if (!(await requireAdmin(req, res))) return;
    const id = String(req.params.id || '').trim();
    const amb = ambassadorsStore.get(id);
    if (!amb) return res.status(404).json({ error: 'Ambassador not found.' });

    const { status, ambassadorId } = req.body || {};
    const nextStatus =
      status === 'suspended' ? 'suspended' : status === 'active' ? 'active' : amb.status;
    let nextAmbId = amb.ambassadorId;
    if (typeof ambassadorId === 'string' && ambassadorId.trim()) {
      const candidate = ambassadorId.trim().toUpperCase();
      const conflict = Array.from(ambassadorsStore.values()).find(
        (a) => a.id !== amb.id && a.ambassadorId.toUpperCase() === candidate
      );
      if (conflict) {
        return res.status(409).json({ error: `Ambassador ID "${candidate}" is already in use.` });
      }
      nextAmbId = candidate;
    }

    const updated: AmbassadorRecord = {
      ...amb,
      status: nextStatus,
      ambassadorId: nextAmbId,
      updatedAt: new Date().toISOString(),
    };
    ambassadorsStore.set(id, updated);
    deps.saveJsonFile('ambassadors.json', Object.fromEntries(ambassadorsStore));
    await mirror('ambassadors', id, updated);
    return res.json({ success: true, ambassador: updated });
  });

  app.post('/api/ambassador/admin/referrals/:id/verify', async (req, res) => {
    if (!(await requireAdmin(req, res))) return;
    const refId = String(req.params.id || '').trim();
    const referral = referralsStore.get(refId);
    if (!referral) return res.status(404).json({ error: 'Referral record not found.' });

    const { action, fraudReason } = req.body || {};
    const now = new Date().toISOString();
    let updated: AmbassadorReferralRecord = { ...referral, updatedAt: now };

    if (action === 'verify') {
      updated.status = referral.status === 'converted' ? 'converted' : 'verified';
      updated.verifiedAt = referral.verifiedAt || now;
      updated.fraudReason = undefined;
    } else if (action === 'flag_fraud') {
      updated.status = 'flagged_fraud';
      updated.fraudReason = String(fraudReason || 'Flagged by administrator review.').slice(0, 300);
      // Reverse any associated commissions linked to this fraudulent referral
      for (const comm of commissionsStore.values()) {
        if (comm.referralId === referral.id && comm.status !== 'reversed') {
          const reversed: AmbassadorCommissionRecord = {
            ...comm,
            status: 'reversed',
            reversalReason: updated.fraudReason,
            reversedAt: now,
            updatedAt: now,
          };
          commissionsStore.set(comm.id, reversed);
          await mirror('ambassador_commissions', reversed.id, reversed);
          const amb = ambassadorsStore.get(comm.ambassadorDocId);
          if (amb) {
            await appendLedger({
              ambassador: amb,
              type: 'commission_reversed',
              amountInr: -comm.commissionAmountInr,
              referenceId: comm.purchaseId,
              description: `Commission reversed due to fraud flag: ${updated.fraudReason}`,
              createdBy: 'admin',
            });
          }
        }
      }
      deps.saveJsonFile('ambassador_commissions.json', Object.fromEntries(commissionsStore));
    } else {
      return res.status(400).json({ error: 'Action must be "verify" or "flag_fraud".' });
    }

    referralsStore.set(refId, updated);
    deps.saveJsonFile('ambassador_referrals.json', Object.fromEntries(referralsStore));
    await mirror('ambassador_referrals', refId, updated);
    const updatedAmbassador = await recomputeAmbassadorStats(referral.ambassadorDocId);
    return res.json({ success: true, referral: updated, ambassador: updatedAmbassador });
  });

  app.post('/api/ambassador/admin/commissions/:id/action', async (req, res) => {
    const admin = await requireAdmin(req, res);
    if (!admin) return;
    const commId = String(req.params.id || '').trim();
    const comm = commissionsStore.get(commId);
    if (!comm) return res.status(404).json({ error: 'Commission record not found.' });

    const { action, reason } = req.body || {};
    const now = new Date().toISOString();
    const amb = ambassadorsStore.get(comm.ambassadorDocId);
    let updated: AmbassadorCommissionRecord = { ...comm, updatedAt: now };

    if (action === 'release' && comm.status === 'pending') {
      updated.status = 'available';
      updated.releaseAt = undefined;
      commissionsStore.set(commId, updated);
      if (amb) {
        await appendLedger({
          ambassador: amb,
          type: 'commission_released',
          amountInr: comm.commissionAmountInr,
          referenceId: comm.purchaseId,
          description: `Admin released pending commission for order ${comm.purchaseId}.`,
          createdBy: admin.email || admin.uid,
        });
      }
    } else if (action === 'hold' && comm.status === 'available') {
      updated.status = 'pending';
      commissionsStore.set(commId, updated);
    } else if (action === 'reverse' && comm.status !== 'reversed') {
      updated.status = 'reversed';
      updated.reversalReason = String(reason || 'Reversed by administrator').slice(0, 300);
      updated.reversedAt = now;
      commissionsStore.set(commId, updated);
      if (amb) {
        await appendLedger({
          ambassador: amb,
          type: 'commission_reversed',
          amountInr: -comm.commissionAmountInr,
          referenceId: comm.purchaseId,
          description: `Commission reversed (${updated.reversalReason}) for order ${comm.purchaseId}.`,
          createdBy: admin.email || admin.uid,
        });
      }
    } else {
      return res.status(400).json({ error: 'Invalid commission action for current status.' });
    }

    deps.saveJsonFile('ambassador_commissions.json', Object.fromEntries(commissionsStore));
    await mirror('ambassador_commissions', commId, updated);
    const updatedAmb = await recomputeAmbassadorStats(comm.ambassadorDocId);
    return res.json({ success: true, commission: updated, ambassador: updatedAmb });
  });

  app.post('/api/ambassador/admin/withdrawals/:id/review', async (req, res) => {
    const admin = await requireAdmin(req, res);
    if (!admin) return;
    const wdId = String(req.params.id || '').trim();
    const wd = withdrawalsStore.get(wdId);
    if (!wd) return res.status(404).json({ error: 'Withdrawal request not found.' });

    const { action, adminNote, transactionReference } = req.body || {};
    const now = new Date().toISOString();
    const amb = ambassadorsStore.get(wd.ambassadorDocId);
    const walletBefore = getWalletForAmbassador(wd.ambassadorDocId);

    if (wd.status === 'paid') {
      return res.status(409).json({ error: 'This withdrawal has already been marked as paid.' });
    }
    if (wd.status === 'rejected') {
      return res.status(409).json({ error: 'Rejected withdrawal requests cannot be modified.' });
    }

    let updated: AmbassadorWithdrawalRecord = {
      ...wd,
      adminNote: String(adminNote || wd.adminNote || '').trim().slice(0, 400) || undefined,
      reviewedBy: admin.email || admin.uid,
      reviewedAt: now,
      updatedAt: now,
    };

    if (action === 'approve') {
      if (wd.status !== 'pending') {
        return res.status(400).json({ error: 'Only pending requests can be approved.' });
      }
      if (wd.amountInr > walletBefore.availableBalance) {
        return res.status(400).json({
          error: `Insufficient available balance (₹${walletBefore.availableBalance}) to approve ₹${wd.amountInr}.`,
        });
      }
      updated.status = 'approved';
      withdrawalsStore.set(wdId, updated);
    } else if (action === 'reject') {
      updated.status = 'rejected';
      withdrawalsStore.set(wdId, updated);
      if (amb) {
        await appendLedger({
          ambassador: amb,
          type: 'withdrawal_rejected',
          amountInr: 0,
          referenceId: wdId,
          description: `Withdrawal request of ₹${wd.amountInr} rejected. ${updated.adminNote || ''}`.trim(),
          createdBy: admin.email || admin.uid,
        });
      }
    } else if (action === 'mark_paid') {
      if (wd.status !== 'approved' && wd.status !== 'pending') {
        return res.status(400).json({ error: 'Only pending or approved requests can be marked paid.' });
      }
      const cleanRef = String(transactionReference || '').trim().slice(0, 120);
      if (!cleanRef) {
        return res.status(400).json({
          error: 'Transaction reference / UTR is required to mark a withdrawal as paid.',
        });
      }
      if (wd.amountInr > walletBefore.availableBalance) {
        return res.status(400).json({
          error: `Insufficient available balance (₹${walletBefore.availableBalance}) to disburse ₹${wd.amountInr}.`,
        });
      }
      updated.status = 'paid';
      updated.transactionReference = cleanRef;
      updated.paidAt = now;
      withdrawalsStore.set(wdId, updated);
      if (amb) {
        await appendLedger({
          ambassador: amb,
          type: 'withdrawal_paid',
          amountInr: -wd.amountInr,
          referenceId: wdId,
          description: `Payout disbursed via ${wd.payoutMethod.toUpperCase()} (${wd.payoutDetailsMasked}) · Ref: ${cleanRef}`,
          createdBy: admin.email || admin.uid,
        });
      }
    } else {
      return res.status(400).json({ error: 'Action must be "approve", "reject", or "mark_paid".' });
    }

    deps.saveJsonFile('ambassador_withdrawals.json', Object.fromEntries(withdrawalsStore));
    await mirror('ambassador_withdrawals', wdId, updated);
    const updatedAmb = await recomputeAmbassadorStats(wd.ambassadorDocId);
    return res.json({ success: true, withdrawal: updated, ambassador: updatedAmb });
  });

  app.post('/api/ambassador/admin/competitions', async (req, res) => {
    if (!(await requireAdmin(req, res))) return;
    const body = req.body || {};
    const title = String(body.title || '').trim().slice(0, 140);
    if (title.length < 3) {
      return res.status(400).json({ error: 'Competition title is required.' });
    }
    const now = new Date().toISOString();
    const id = `comp_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
    const record: AmbassadorCompetition = {
      id,
      title,
      monthKey: /^\d{4}-\d{2}$/.test(String(body.monthKey || ''))
        ? String(body.monthKey)
        : getMonthKey(now),
      targetRevenueInr: Math.max(0, roundInr(Number(body.targetRevenueInr) || 0)),
      targetSalesCount: Math.max(0, Math.floor(Number(body.targetSalesCount) || 0)),
      prizePoolInr: Math.max(0, roundInr(Number(body.prizePoolInr) || 0)),
      eligibilityNote: String(body.eligibilityNote || '').trim().slice(0, 500),
      status: body.status === 'draft' || body.status === 'completed' ? body.status : 'active',
      createdAt: now,
      updatedAt: now,
    };
    competitionsStore.set(id, record);
    deps.saveJsonFile('ambassador_competitions.json', Object.fromEntries(competitionsStore));
    await mirror('ambassador_competitions', id, record);
    return res.status(201).json({ success: true, competition: record });
  });

  app.patch('/api/ambassador/admin/competitions/:id', async (req, res) => {
    if (!(await requireAdmin(req, res))) return;
    const id = String(req.params.id || '').trim();
    const existing = competitionsStore.get(id);
    if (!existing) return res.status(404).json({ error: 'Competition not found.' });
    const body = req.body || {};
    const updated: AmbassadorCompetition = {
      ...existing,
      title: typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 140) : existing.title,
      targetRevenueInr:
        body.targetRevenueInr !== undefined
          ? Math.max(0, roundInr(Number(body.targetRevenueInr) || 0))
          : existing.targetRevenueInr,
      targetSalesCount:
        body.targetSalesCount !== undefined
          ? Math.max(0, Math.floor(Number(body.targetSalesCount) || 0))
          : existing.targetSalesCount,
      prizePoolInr:
        body.prizePoolInr !== undefined
          ? Math.max(0, roundInr(Number(body.prizePoolInr) || 0))
          : existing.prizePoolInr,
      eligibilityNote:
        typeof body.eligibilityNote === 'string'
          ? body.eligibilityNote.trim().slice(0, 500)
          : existing.eligibilityNote,
      status:
        body.status === 'draft' || body.status === 'active' || body.status === 'completed'
          ? body.status
          : existing.status,
      updatedAt: new Date().toISOString(),
    };
    competitionsStore.set(id, updated);
    deps.saveJsonFile('ambassador_competitions.json', Object.fromEntries(competitionsStore));
    await mirror('ambassador_competitions', id, updated);
    return res.json({ success: true, competition: updated });
  });

  app.post('/api/ambassador/admin/rewards/award', async (req, res) => {
    const admin = await requireAdmin(req, res);
    if (!admin) return;
    const body = req.body || {};
    const amb = ambassadorsStore.get(String(body.ambassadorDocId || '').trim());
    if (!amb) return res.status(404).json({ error: 'Ambassador not found.' });

    const allowedTypes: AmbassadorRewardType[] = [
      'cash_prize',
      'free_ebook',
      'digital_reward',
      'certificate_bonus',
    ];
    const type: AmbassadorRewardType = allowedTypes.includes(body.type)
      ? body.type
      : 'digital_reward';
    const title = String(body.title || '').trim().slice(0, 140);
    if (!title) return res.status(400).json({ error: 'Reward title is required.' });
    const amountInr = type === 'cash_prize' ? Math.max(0, roundInr(Number(body.amountInr) || 0)) : 0;
    if (type === 'cash_prize' && amountInr <= 0) {
      return res.status(400).json({ error: 'Cash prize amount must be greater than ₹0.' });
    }

    const now = new Date().toISOString();
    const id = `rwd_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const award: AmbassadorRewardAward = {
      id,
      ambassadorDocId: amb.id,
      ambassadorId: amb.ambassadorId,
      ambassadorUid: amb.userId,
      ambassadorName: amb.name,
      competitionId: body.competitionId ? String(body.competitionId).trim() : undefined,
      type,
      title,
      description: String(body.description || '').trim().slice(0, 500),
      amountInr,
      resourceUrl: body.resourceUrl ? String(body.resourceUrl).trim().slice(0, 500) : undefined,
      awardedBy: admin.email || admin.uid,
      awardedAt: now,
    };

    rewardsStore.set(id, award);
    deps.saveJsonFile('ambassador_rewards.json', Object.fromEntries(rewardsStore));
    await mirror('ambassador_rewards', id, award);

    if (type === 'cash_prize' && amountInr > 0) {
      await appendLedger({
        ambassador: amb,
        type: 'prize_awarded',
        amountInr,
        referenceId: id,
        description: `Performance cash prize awarded: ${title}`,
        createdBy: admin.email || admin.uid,
      });
    }

    const updatedAmb = await recomputeAmbassadorStats(amb.id);
    return res.status(201).json({ success: true, reward: award, ambassador: updatedAmb });
  });

  app.post('/api/ambassador/admin/ambassadors/:id/certificate', async (req, res) => {
    const admin = await requireAdmin(req, res);
    if (!admin) return;
    const id = String(req.params.id || '').trim();
    const amb = ambassadorsStore.get(id);
    if (!amb) return res.status(404).json({ error: 'Ambassador not found.' });

    const { action, reason } = req.body || {};
    const now = new Date().toISOString();

    if (action === 'revoke') {
      if (!amb.certificateId) return res.status(400).json({ error: 'No certificate issued yet.' });
      const certKey = Array.from(certificatesStore.values()).find(
        (c) => c.certificateId === amb.certificateId
      );
      if (certKey) {
        const revoked: AmbassadorCertificate = {
          ...certKey,
          status: 'revoked',
          revokedReason: String(reason || 'Revoked by administrator').slice(0, 300),
          updatedAt: now,
        };
        certificatesStore.set(certKey.id, revoked);
        await mirror('ambassador_certificates', certKey.id, revoked);
      }
      deps.saveJsonFile('ambassador_certificates.json', Object.fromEntries(certificatesStore));
      return res.json({ success: true, revoked: true });
    }

    const certId =
      amb.certificateId ||
      `VIR-AMB-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const certDocId = sanitizeDocId(certId, 'cert');
    const cert: AmbassadorCertificate = {
      id: certDocId,
      certificateId: certId,
      ambassadorId: amb.ambassadorId,
      ambassadorDocId: amb.id,
      userId: amb.userId,
      name: amb.name,
      college: amb.college,
      university: amb.university,
      achievementLevel: amb.achievementLevel,
      verifiedRegistrations: amb.verifiedRegistrations,
      status: 'active',
      issuedBy: admin.email || admin.uid,
      issuedAt: now,
      updatedAt: now,
    };

    const updatedAmb: AmbassadorRecord = {
      ...amb,
      certificateId: certId,
      certificateIssuedAt: now,
      updatedAt: now,
    };
    certificatesStore.set(certDocId, cert);
    ambassadorsStore.set(amb.id, updatedAmb);
    persistAll();
    await Promise.all([
      mirror('ambassador_certificates', certDocId, cert),
      mirror('ambassadors', amb.id, updatedAmb),
    ]);
    await recomputeAmbassadorStats(amb.id);

    return res.json({
      success: true,
      certificate: cert,
      ambassador: ambassadorsStore.get(amb.id),
    });
  });

  app.put('/api/ambassador/admin/settings', async (req, res) => {
    if (!(await requireAdmin(req, res))) return;
    const body = req.body || {};
    settings = normalizeSettings({
      ...settings,
      ...body,
      updatedAt: new Date().toISOString(),
    });
    deps.saveJsonFile('ambassador_settings.json', settings);
    await mirror('ambassador_settings', 'default', settings);

    for (const ambId of ambassadorsStore.keys()) {
      await recomputeAmbassadorStats(ambId);
    }

    return res.json({ success: true, settings });
  });

  // =========================================================================
  // INTERNAL RAZORPAY CONVERSION HOOKS (Reuses existing server.ts endpoints)
  // =========================================================================
  const recordPaidConversion: AmbassadorPaymentHooks['recordPaidConversion'] = async ({
    userId,
    purchaseId,
    source,
    amountInr,
    razorpayOrderId,
    razorpayPaymentId,
  }) => {
    const cleanPurchaseAmount = roundInr(Number(amountInr) || 0);
    // Zero commission on free downloads, zero-value orders, or invalid amounts
    if (cleanPurchaseAmount <= 0 || !purchaseId) return null;

    const referral = Array.from(referralsStore.values()).find(
      (r) => r.referredUserId === userId && r.status !== 'flagged_fraud'
    );
    if (!referral) return null;

    const amb = ambassadorsStore.get(referral.ambassadorDocId);
    if (!amb || amb.status !== 'active') return null;

    // Self-referral protection at conversion time too
    if (
      (amb.userId && amb.userId === userId) ||
      (amb.email && referral.referredEmail && amb.email.toLowerCase() === referral.referredEmail.toLowerCase())
    ) {
      return null;
    }

    // Strict idempotency against duplicate Razorpay verify/webhook events
    const commId = `comm_${sanitizeDocId(purchaseId, 'pur')}`;
    if (commissionsStore.has(commId)) {
      return referral;
    }

    const commissionPercent = Math.min(50, Math.max(0, Number(settings.commissionPercent) || 0));
    const commissionAmountInr = computePurchaseCommission(cleanPurchaseAmount, commissionPercent);
    if (commissionAmountInr <= 0) return referral;

    const now = new Date().toISOString();
    const holdDays = Math.max(0, Number(settings.commissionHoldDays) || 0);
    const releaseAt =
      holdDays > 0 ? new Date(Date.now() + holdDays * 24 * 60 * 60 * 1000).toISOString() : undefined;
    const status: AmbassadorCommissionRecord['status'] = holdDays > 0 ? 'pending' : 'available';

    const commission: AmbassadorCommissionRecord = {
      id: commId,
      ambassadorDocId: amb.id,
      ambassadorId: amb.ambassadorId,
      ambassadorUid: amb.userId,
      referralId: referral.id,
      referralCode: referral.referralCode,
      referredUserId: referral.referredUserId,
      referredEmailMasked: referral.referredEmailMasked || maskEmailForPrivacy(referral.referredEmail),
      purchaseId,
      purchaseSource: source,
      purchaseAmountInr: cleanPurchaseAmount,
      commissionPercent,
      commissionAmountInr,
      status,
      monthKey: getMonthKey(now),
      razorpayOrderId,
      razorpayPaymentId,
      releaseAt,
      createdAt: now,
      updatedAt: now,
    };

    commissionsStore.set(commId, commission);
    deps.saveJsonFile('ambassador_commissions.json', Object.fromEntries(commissionsStore));
    await mirror('ambassador_commissions', commId, commission);

    // Update referral snapshot to reflect conversion history
    const updatedRef: AmbassadorReferralRecord = {
      ...referral,
      status: 'converted',
      purchaseId,
      purchaseSource: source,
      conversionAmount: cleanPurchaseAmount,
      rewardAmount: commissionAmountInr,
      razorpayOrderId,
      razorpayPaymentId,
      verifiedAt: referral.verifiedAt || now,
      convertedAt: referral.convertedAt || now,
      updatedAt: now,
    };
    referralsStore.set(referral.id, updatedRef);
    deps.saveJsonFile('ambassador_referrals.json', Object.fromEntries(referralsStore));
    await mirror('ambassador_referrals', referral.id, updatedRef);

    await appendLedger({
      ambassador: amb,
      type: status === 'pending' ? 'commission_pending' : 'commission_earned',
      amountInr: status === 'pending' ? 0 : commissionAmountInr,
      referenceId: purchaseId,
      description: `${commissionPercent}% commission on verified ${source.toUpperCase()} purchase ₹${cleanPurchaseAmount} (${purchaseId})${status === 'pending' ? ' — pending hold release' : ''}.`,
      createdBy: 'razorpay_verified',
    });

    await recomputeAmbassadorStats(amb.id);
    return updatedRef;
  };

  const revokePaidConversion: AmbassadorPaymentHooks['revokePaidConversion'] = async ({
    purchaseId,
    reason,
  }) => {
    const cleanPurchaseId = String(purchaseId || '').trim();
    if (!cleanPurchaseId) return null;
    const now = new Date().toISOString();
    const reversalReason = reason ? String(reason).slice(0, 260) : 'Refunded / cancelled / disputed order';

    const comm = Array.from(commissionsStore.values()).find((c) => c.purchaseId === cleanPurchaseId);
    if (comm && comm.status !== 'reversed') {
      const reversed: AmbassadorCommissionRecord = {
        ...comm,
        status: 'reversed',
        reversalReason,
        reversedAt: now,
        updatedAt: now,
      };
      commissionsStore.set(comm.id, reversed);
      deps.saveJsonFile('ambassador_commissions.json', Object.fromEntries(commissionsStore));
      await mirror('ambassador_commissions', comm.id, reversed);

      const amb = ambassadorsStore.get(comm.ambassadorDocId);
      if (amb) {
        await appendLedger({
          ambassador: amb,
          type: 'commission_reversed',
          amountInr: comm.status === 'available' ? -comm.commissionAmountInr : 0,
          referenceId: cleanPurchaseId,
          description: `Commission reversed for ${cleanPurchaseId}: ${reversalReason}`,
          createdBy: 'razorpay_webhook',
        });
        await recomputeAmbassadorStats(amb.id);
      }
    }

    const referral = Array.from(referralsStore.values()).find((r) => r.purchaseId === cleanPurchaseId);
    if (!referral) return null;

    const updatedRef: AmbassadorReferralRecord = {
      ...referral,
      status: 'verified',
      conversionAmount: 0,
      rewardAmount: 0,
      fraudReason: `Reversed: ${reversalReason}`.slice(0, 200),
      updatedAt: now,
    };
    referralsStore.set(referral.id, updatedRef);
    deps.saveJsonFile('ambassador_referrals.json', Object.fromEntries(referralsStore));
    await mirror('ambassador_referrals', referral.id, updatedRef);
    await recomputeAmbassadorStats(referral.ambassadorDocId);
    return updatedRef;
  };

  return { recordPaidConversion, revokePaidConversion };
}
