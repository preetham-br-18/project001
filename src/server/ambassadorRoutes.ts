import type express from 'express';
import crypto from 'crypto';
import type {
  AmbassadorActivityRecord,
  AmbassadorActivityStatus,
  AmbassadorActivityType,
  AmbassadorApplication,
  AmbassadorAuditLogEntry,
  AmbassadorCertificate,
  AmbassadorCertificateType,
  AmbassadorCommissionRecord,
  AmbassadorCompetition,
  AmbassadorCompletionStatus,
  AmbassadorDesignation,
  AmbassadorDocumentRecord,
  AmbassadorDocumentType,
  AmbassadorLeaderboardEntry,
  AmbassadorLedgerEntry,
  AmbassadorLedgerEntryType,
  AmbassadorMonthlySaleRow,
  AmbassadorPayoutMethod,
  AmbassadorPointActionType,
  AmbassadorPointEntry,
  AmbassadorProgramSettings,
  AmbassadorPublicVerificationPayload,
  AmbassadorRecord,
  AmbassadorReferralRecord,
  AmbassadorRewardAward,
  AmbassadorRewardType,
  AmbassadorWalletSummary,
  AmbassadorWithdrawalRecord,
} from '../types.ts';
import {
  CERTIFICATE_TYPE_META,
  DEFAULT_AMBASSADOR_SETTINGS,
  RECOGNITION_TIER_META,
  buildPublicAmbassadorLeaderboard,
  buildPublicVerificationProjection,
  checkReferralFraudGuard,
  computeAchievementLevel,
  computeAmbassadorAchievements,
  computeAmbassadorBadges,
  computeAmbassadorWallet,
  computeIdVerificationStatus,
  computePurchaseCommission,
  computeRecognitionTier,
  generateAmbassadorCode,
  generateAmbassadorId,
  generateAmbassadorIdVerifyUrl,
  generateCertificateVerificationUrl,
  getActivityPoints,
  getMonthKey,
  maskEmailForPrivacy,
  maskNameForPrivacy,
  maskPayoutDetails,
  roundInr,
  sanitizeReferralCode,
  validateActivitySubmission,
  validateAmbassadorApplication,
  validateWithdrawalRequest,
} from '../utils/ambassadorUtils.ts';

export interface AmbassadorAuthUser {
  uid: string;
  email?: string;
  displayName?: string;
  emailVerified?: boolean;
}

export interface FirestoreOpResult {
  ok: boolean;
  status?: number;
  error?: string;
}

export interface FirestoreListResult<T> extends FirestoreOpResult {
  docs: Array<{ id: string; data: T }>;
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
    getDocument: <T>(
      collection: string,
      docId: string,
      opts?: { bearerToken?: string }
    ) => Promise<T | null>;
    getPublicDocument?: <T>(collection: string, docId: string) => Promise<T | null>;
    saveDocument: (
      collection: string,
      docId: string,
      data: Record<string, any>,
      opts?: { bearerToken?: string }
    ) => Promise<boolean>;
    saveDocumentWithResult?: (
      collection: string,
      docId: string,
      data: Record<string, any>,
      opts?: { bearerToken?: string }
    ) => Promise<FirestoreOpResult>;
    deleteDocument?: (
      collection: string,
      docId: string,
      opts?: { bearerToken?: string }
    ) => Promise<boolean>;
    deleteDocumentWithResult?: (
      collection: string,
      docId: string,
      opts?: { bearerToken?: string }
    ) => Promise<FirestoreOpResult>;
    listDocuments?: <T>(
      collection: string,
      opts?: { bearerToken?: string; pageSize?: number; maxDocs?: number }
    ) => Promise<FirestoreListResult<T>>;
    queryByField?: <T>(
      collection: string,
      fieldPath: string,
      value: string | number | boolean,
      opts?: { bearerToken?: string; limit?: number }
    ) => Promise<FirestoreListResult<T>>;
  };
  dispatchNotification?: (input: {
    userId: string;
    title: string;
    message: string;
    type?: string;
    eventKey: string;
    link?: string;
  }) => void;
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

export interface AmbassadorStorageStatus {
  mode: 'firestore_service_account' | 'firestore_user_token' | 'local_ephemeral';
  firestoreConfigured: boolean;
  lastSyncOk: boolean;
  lastSyncAt: string | null;
  lastSyncError: string | null;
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

function normalizePublicVerificationDocId(raw?: string | null): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

function extractBearerToken(req: express.Request): string | undefined {
  const raw = String(req.headers?.authorization || '').trim();
  if (!raw.toLowerCase().startsWith('bearer ')) return undefined;
  const token = raw.slice(7).trim();
  return token || undefined;
}

function sanitizeReferralForAmbassador(r: AmbassadorReferralRecord): AmbassadorReferralRecord {
  const { referredEmail, referredName, ...rest } = r;
  return {
    ...rest,
    referredEmailMasked: r.referredEmailMasked || maskEmailForPrivacy(referredEmail),
    referredNameMasked: r.referredNameMasked || maskNameForPrivacy(referredName, referredEmail),
    emailVerified: Boolean(
      r.emailVerified || r.status === 'verified' || r.status === 'converted'
    ),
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

function parseIsoMs(iso?: string | null): number {
  if (!iso) return 0;
  const ms = Date.parse(String(iso));
  return Number.isFinite(ms) ? ms : 0;
}

function recordFreshnessMs(rec: Record<string, any> | undefined | null): number {
  if (!rec) return 0;
  return Math.max(
    parseIsoMs(rec.updatedAt),
    parseIsoMs(rec.reviewedAt),
    parseIsoMs(rec.paidAt),
    parseIsoMs(rec.convertedAt),
    parseIsoMs(rec.awardedAt),
    parseIsoMs(rec.issuedAt),
    parseIsoMs(rec.createdAt)
  );
}

function normalizeSettings(
  raw: Partial<AmbassadorProgramSettings> & Record<string, any>
): AmbassadorProgramSettings {
  const numOr = (val: any, fallback: number, min = 0, max = 100000) => {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.floor(n)));
  };
  // Intentionally strip any legacy registration cash reward field (e.g. rewardPerVerifiedInr)
  return {
    id: 'default',
    programName:
      typeof raw.programName === 'string' && raw.programName.trim()
        ? raw.programName.trim().slice(0, 140)
        : DEFAULT_AMBASSADOR_SETTINGS.programName,
    programModel:
      typeof raw.programModel === 'string' && raw.programModel.trim()
        ? raw.programModel.trim().slice(0, 60)
        : DEFAULT_AMBASSADOR_SETTINGS.programModel,
    cohortName:
      typeof raw.cohortName === 'string' && raw.cohortName.trim()
        ? raw.cohortName.trim().slice(0, 100)
        : DEFAULT_AMBASSADOR_SETTINGS.cohortName,
    cohortStartDate:
      typeof raw.cohortStartDate === 'string' && !Number.isNaN(Date.parse(raw.cohortStartDate))
        ? raw.cohortStartDate.slice(0, 10)
        : DEFAULT_AMBASSADOR_SETTINGS.cohortStartDate,
    cohortEndDate:
      typeof raw.cohortEndDate === 'string' && !Number.isNaN(Date.parse(raw.cohortEndDate))
        ? raw.cohortEndDate.slice(0, 10)
        : DEFAULT_AMBASSADOR_SETTINGS.cohortEndDate,
    durationMonths: numOr(raw.durationMonths, 3, 1, 24),
    programAnnouncement:
      typeof raw.programAnnouncement === 'string'
        ? raw.programAnnouncement.trim().slice(0, 600)
        : DEFAULT_AMBASSADOR_SETTINGS.programAnnouncement,
    incentiveEligibilityNote:
      typeof raw.incentiveEligibilityNote === 'string'
        ? raw.incentiveEligibilityNote.trim().slice(0, 600)
        : DEFAULT_AMBASSADOR_SETTINGS.incentiveEligibilityNote,
    authorizedSignatoryName:
      typeof raw.authorizedSignatoryName === 'string'
        ? raw.authorizedSignatoryName.trim().slice(0, 120)
        : DEFAULT_AMBASSADOR_SETTINGS.authorizedSignatoryName,
    authorizedSignatoryTitle:
      typeof raw.authorizedSignatoryTitle === 'string'
        ? raw.authorizedSignatoryTitle.trim().slice(0, 160)
        : DEFAULT_AMBASSADOR_SETTINGS.authorizedSignatoryTitle,
    authorizedSignatoryNote:
      typeof raw.authorizedSignatoryNote === 'string'
        ? raw.authorizedSignatoryNote.trim().slice(0, 300)
        : DEFAULT_AMBASSADOR_SETTINGS.authorizedSignatoryNote,
    programOpen:
      typeof raw.programOpen === 'boolean'
        ? raw.programOpen
        : DEFAULT_AMBASSADOR_SETTINGS.programOpen,
    leaderboardPublic:
      typeof raw.leaderboardPublic === 'boolean'
        ? raw.leaderboardPublic
        : DEFAULT_AMBASSADOR_SETTINGS.leaderboardPublic,
    minVerifiedBronze: numOr(raw.minVerifiedBronze, DEFAULT_AMBASSADOR_SETTINGS.minVerifiedBronze, 1),
    minVerifiedSilver: numOr(raw.minVerifiedSilver, DEFAULT_AMBASSADOR_SETTINGS.minVerifiedSilver, 1),
    minVerifiedGold: numOr(raw.minVerifiedGold, DEFAULT_AMBASSADOR_SETTINGS.minVerifiedGold, 1),
    minVerifiedPlatinum: numOr(raw.minVerifiedPlatinum, DEFAULT_AMBASSADOR_SETTINGS.minVerifiedPlatinum, 1),
    commissionPercent: Math.min(
      50,
      Math.max(0, Number(raw.commissionPercent ?? DEFAULT_AMBASSADOR_SETTINGS.commissionPercent) || 0)
    ),
    minWithdrawalInr: numOr(raw.minWithdrawalInr, DEFAULT_AMBASSADOR_SETTINGS.minWithdrawalInr, 1),
    commissionHoldDays: numOr(raw.commissionHoldDays, DEFAULT_AMBASSADOR_SETTINGS.commissionHoldDays, 0, 90),
    certificateThreshold: numOr(raw.certificateThreshold, DEFAULT_AMBASSADOR_SETTINGS.certificateThreshold, 1),
    pointsVerifiedRegistration: numOr(raw.pointsVerifiedRegistration, 5, 0, 500),
    pointsProfileComplete: numOr(raw.pointsProfileComplete, 5, 0, 500),
    pointsEligibleProject: numOr(raw.pointsEligibleProject, 10, 0, 500),
    pointsAwarenessActivity: numOr(raw.pointsAwarenessActivity, 15, 0, 500),
    pointsCampusEvent: numOr(raw.pointsCampusEvent, 20, 0, 500),
    pointsQualityFeedback: numOr(raw.pointsQualityFeedback, 10, 0, 500),
    tierActiveMinPoints: numOr(raw.tierActiveMinPoints, 20, 1, 100000),
    tierOutstandingMinPoints: numOr(raw.tierOutstandingMinPoints, 75, 1, 100000),
    tierStarMinPoints: numOr(raw.tierStarMinPoints, 150, 1, 100000),
    completionMinPoints: numOr(raw.completionMinPoints, 60, 1, 100000),
    completionMinActivities: numOr(raw.completionMinActivities, 2, 0, 1000),
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
  };
}

function stripUndefined<T extends Record<string, any>>(obj: T): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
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
  const activitiesStore = new Map<string, AmbassadorActivityRecord>(
    Object.entries(
      deps.loadJsonFile<Record<string, AmbassadorActivityRecord>>('ambassador_activities.json', {})
    )
  );
  const pointsStore = new Map<string, AmbassadorPointEntry>(
    Object.entries(deps.loadJsonFile<Record<string, AmbassadorPointEntry>>('ambassador_points.json', {}))
  );
  const auditLogsStore = new Map<string, AmbassadorAuditLogEntry>(
    Object.entries(
      deps.loadJsonFile<Record<string, AmbassadorAuditLogEntry>>('ambassador_audit_logs.json', {})
    )
  );
  const documentsStore = new Map<string, AmbassadorDocumentRecord>(
    Object.entries(
      deps.loadJsonFile<Record<string, AmbassadorDocumentRecord>>('ambassador_documents.json', {})
    )
  );

  let settings: AmbassadorProgramSettings = normalizeSettings(
    deps.loadJsonFile<Partial<AmbassadorProgramSettings>>('ambassador_settings.json', {})
  );

  const storageState: AmbassadorStorageStatus = {
    mode: deps.firestoreAdapter.isConfigured() ? 'firestore_service_account' : 'local_ephemeral',
    firestoreConfigured: deps.firestoreAdapter.isConfigured(),
    lastSyncOk: false,
    lastSyncAt: null,
    lastSyncError: null,
  };

  const getCurrentStorageStatus = (bearerToken?: string): AmbassadorStorageStatus => {
    const hasSa = deps.firestoreAdapter.isConfigured();
    const mode: AmbassadorStorageStatus['mode'] = hasSa
      ? 'firestore_service_account'
      : bearerToken
      ? 'firestore_user_token'
      : 'local_ephemeral';
    return {
      ...storageState,
      mode,
      firestoreConfigured: hasSa,
    };
  };

  const canAttemptFirestore = (bearerToken?: string): boolean =>
    deps.firestoreAdapter.isConfigured() || Boolean(bearerToken);

  const mirror = async (
    col: string,
    id: string,
    data: Record<string, any>,
    bearerToken?: string
  ): Promise<FirestoreOpResult> => {
    if (!canAttemptFirestore(bearerToken)) {
      return {
        ok: false,
        error: 'Firestore credentials unavailable (saved to local cache only).',
      };
    }
    const cleanData = stripUndefined(data);
    let result: FirestoreOpResult;
    if (typeof deps.firestoreAdapter.saveDocumentWithResult === 'function') {
      result = await deps.firestoreAdapter.saveDocumentWithResult(col, id, cleanData, {
        bearerToken,
      });
    } else {
      const ok = await deps.firestoreAdapter
        .saveDocument(col, id, cleanData, { bearerToken })
        .catch(() => false);
      result = ok ? { ok: true } : { ok: false, error: `Firestore write failed for ${col}/${id}` };
    }
    if (!result.ok) {
      storageState.lastSyncOk = false;
      storageState.lastSyncError = result.error || `Failed writing ${col}/${id}`;
      console.warn(`[Ambassador][Firestore] Write failed for ${col}/${id}: ${storageState.lastSyncError}`);
    }
    return result;
  };

  const mirrorDelete = async (
    col: string,
    id: string,
    bearerToken?: string
  ): Promise<FirestoreOpResult> => {
    if (!canAttemptFirestore(bearerToken)) {
      return { ok: false, error: 'Firestore credentials unavailable.' };
    }
    if (typeof deps.firestoreAdapter.deleteDocumentWithResult === 'function') {
      const res = await deps.firestoreAdapter.deleteDocumentWithResult(col, id, { bearerToken });
      if (!res.ok) {
        console.warn(`[Ambassador][Firestore] Delete failed for ${col}/${id}: ${res.error}`);
      }
      return res;
    }
    if (typeof deps.firestoreAdapter.deleteDocument === 'function') {
      const ok = await deps.firestoreAdapter
        .deleteDocument(col, id, { bearerToken })
        .catch(() => false);
      return ok ? { ok: true } : { ok: false, error: `Firestore delete failed for ${col}/${id}` };
    }
    return { ok: false, error: 'Firestore delete not supported by adapter.' };
  };

  const mergeRemoteDocs = <T extends Record<string, any>>(
    store: Map<string, T>,
    docs: Array<{ id: string; data: T }>,
    filename: string
  ): boolean => {
    let changed = false;
    for (const { id, data } of docs) {
      if (!id || !data) continue;
      const docRecord = { ...data, id } as T;
      const existing = store.get(id);
      if (!existing || recordFreshnessMs(docRecord) >= recordFreshnessMs(existing)) {
        store.set(id, docRecord);
        changed = true;
      }
    }
    if (changed) {
      deps.saveJsonFile(filename, Object.fromEntries(store));
    }
    return changed;
  };

  const syncCollectionFromFirestore = async <T extends Record<string, any>>(
    col: string,
    store: Map<string, T>,
    filename: string,
    bearerToken?: string
  ): Promise<FirestoreOpResult> => {
    if (!canAttemptFirestore(bearerToken) || typeof deps.firestoreAdapter.listDocuments !== 'function') {
      return { ok: false, error: 'Firestore list sync unavailable.' };
    }
    const res = await deps.firestoreAdapter.listDocuments<T>(col, { bearerToken });
    if (!res.ok) {
      const colError = `[${col}] ${res.error || `Failed listing ${col}`}`;
      storageState.lastSyncOk = false;
      storageState.lastSyncError = colError;
      console.warn(`[Ambassador][Firestore] List failed for ${col}: ${res.error || res.status}`);
      return { ok: false, status: res.status, error: colError };
    }
    mergeRemoteDocs(store, res.docs, filename);
    return { ok: true };
  };

  const syncSettingsFromFirestore = async (bearerToken?: string): Promise<FirestoreOpResult> => {
    if (!canAttemptFirestore(bearerToken)) {
      return { ok: false, error: 'Firestore credentials unavailable.' };
    }
    try {
      const remote = await deps.firestoreAdapter.getDocument<Partial<AmbassadorProgramSettings>>(
        'ambassador_settings',
        'default',
        { bearerToken }
      );
      if (remote && recordFreshnessMs(remote) >= recordFreshnessMs(settings)) {
        settings = normalizeSettings(remote);
        deps.saveJsonFile('ambassador_settings.json', settings);
      }
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Failed loading ambassador settings.' };
    }
  };

  const syncAllFromFirestore = async (bearerToken?: string): Promise<AmbassadorStorageStatus> => {
    if (!canAttemptFirestore(bearerToken)) {
      storageState.firestoreConfigured = deps.firestoreAdapter.isConfigured();
      storageState.mode = 'local_ephemeral';
      return getCurrentStorageStatus(bearerToken);
    }

    const results = await Promise.all([
      syncCollectionFromFirestore(
        'ambassador_applications',
        applicationsStore,
        'ambassador_applications.json',
        bearerToken
      ),
      syncCollectionFromFirestore('ambassadors', ambassadorsStore, 'ambassadors.json', bearerToken),
      syncCollectionFromFirestore(
        'ambassador_referrals',
        referralsStore,
        'ambassador_referrals.json',
        bearerToken
      ),
      syncCollectionFromFirestore(
        'ambassador_certificates',
        certificatesStore,
        'ambassador_certificates.json',
        bearerToken
      ),
      syncCollectionFromFirestore(
        'ambassador_commissions',
        commissionsStore,
        'ambassador_commissions.json',
        bearerToken
      ),
      syncCollectionFromFirestore(
        'ambassador_withdrawals',
        withdrawalsStore,
        'ambassador_withdrawals.json',
        bearerToken
      ),
      syncCollectionFromFirestore(
        'ambassador_ledger',
        ledgerStore,
        'ambassador_ledger.json',
        bearerToken
      ),
      syncCollectionFromFirestore(
        'ambassador_competitions',
        competitionsStore,
        'ambassador_competitions.json',
        bearerToken
      ),
      syncCollectionFromFirestore(
        'ambassador_rewards',
        rewardsStore,
        'ambassador_rewards.json',
        bearerToken
      ),
      syncCollectionFromFirestore(
        'ambassador_activities',
        activitiesStore,
        'ambassador_activities.json',
        bearerToken
      ),
      syncCollectionFromFirestore(
        'ambassador_points',
        pointsStore,
        'ambassador_points.json',
        bearerToken
      ),
      syncCollectionFromFirestore(
        'ambassador_audit_logs',
        auditLogsStore,
        'ambassador_audit_logs.json',
        bearerToken
      ),
      syncCollectionFromFirestore(
        'ambassador_documents',
        documentsStore,
        'ambassador_documents.json',
        bearerToken
      ),
      syncSettingsFromFirestore(bearerToken),
    ]);

    const firstFailure = results.find((r) => !r.ok);
    storageState.firestoreConfigured = deps.firestoreAdapter.isConfigured();
    storageState.lastSyncAt = new Date().toISOString();
    if (firstFailure) {
      const failedSummary = results
        .filter((r) => !r.ok && r.error)
        .slice(0, 3)
        .map((r) => r.error)
        .join(' | ');
      storageState.lastSyncOk = false;
      storageState.lastSyncError =
        failedSummary || firstFailure.error || 'One or more collections failed to sync.';
    } else {
      storageState.lastSyncOk = true;
      storageState.lastSyncError = null;
    }
    return getCurrentStorageStatus(bearerToken);
  };

  const syncUserScopeFromFirestore = async (
    authUser: AmbassadorAuthUser,
    bearerToken?: string
  ): Promise<void> => {
    if (!canAttemptFirestore(bearerToken)) return;
    if (deps.firestoreAdapter.isConfigured()) {
      await syncAllFromFirestore(bearerToken);
      return;
    }
    if (typeof deps.firestoreAdapter.queryByField !== 'function' || !bearerToken) return;

    const uid = authUser.uid;
    const [appsRes, ambRes, refRes, commRes, wdRes, ledRes, rwdRes, certRes, actRes, ptsRes, docRes, compRes] =
      await Promise.all([
        deps.firestoreAdapter.queryByField<AmbassadorApplication>(
          'ambassador_applications',
          'applicantUid',
          uid,
          { bearerToken }
        ),
        deps.firestoreAdapter.queryByField<AmbassadorRecord>('ambassadors', 'userId', uid, {
          bearerToken,
        }),
        deps.firestoreAdapter.queryByField<AmbassadorReferralRecord>(
          'ambassador_referrals',
          'ambassadorUid',
          uid,
          { bearerToken }
        ),
        deps.firestoreAdapter.queryByField<AmbassadorCommissionRecord>(
          'ambassador_commissions',
          'ambassadorUid',
          uid,
          { bearerToken }
        ),
        deps.firestoreAdapter.queryByField<AmbassadorWithdrawalRecord>(
          'ambassador_withdrawals',
          'ambassadorUid',
          uid,
          { bearerToken }
        ),
        deps.firestoreAdapter.queryByField<AmbassadorLedgerEntry>(
          'ambassador_ledger',
          'ambassadorUid',
          uid,
          { bearerToken }
        ),
        deps.firestoreAdapter.queryByField<AmbassadorRewardAward>(
          'ambassador_rewards',
          'ambassadorUid',
          uid,
          { bearerToken }
        ),
        deps.firestoreAdapter.queryByField<AmbassadorCertificate>(
          'ambassador_certificates',
          'userId',
          uid,
          { bearerToken }
        ),
        deps.firestoreAdapter.queryByField<AmbassadorActivityRecord>(
          'ambassador_activities',
          'ambassadorUid',
          uid,
          { bearerToken }
        ),
        deps.firestoreAdapter.queryByField<AmbassadorPointEntry>(
          'ambassador_points',
          'ambassadorUid',
          uid,
          { bearerToken }
        ),
        deps.firestoreAdapter.queryByField<AmbassadorDocumentRecord>(
          'ambassador_documents',
          'userId',
          uid,
          { bearerToken }
        ),
        typeof deps.firestoreAdapter.listDocuments === 'function'
          ? deps.firestoreAdapter.listDocuments<AmbassadorCompetition>('ambassador_competitions', {
              bearerToken,
            })
          : Promise.resolve({ ok: false, docs: [] }),
        syncSettingsFromFirestore(bearerToken),
      ]);

    if (appsRes.ok) mergeRemoteDocs(applicationsStore, appsRes.docs, 'ambassador_applications.json');
    if (ambRes.ok) mergeRemoteDocs(ambassadorsStore, ambRes.docs, 'ambassadors.json');
    if (refRes.ok) mergeRemoteDocs(referralsStore, refRes.docs, 'ambassador_referrals.json');
    if (commRes.ok) mergeRemoteDocs(commissionsStore, commRes.docs, 'ambassador_commissions.json');
    if (wdRes.ok) mergeRemoteDocs(withdrawalsStore, wdRes.docs, 'ambassador_withdrawals.json');
    if (ledRes.ok) mergeRemoteDocs(ledgerStore, ledRes.docs, 'ambassador_ledger.json');
    if (rwdRes.ok) mergeRemoteDocs(rewardsStore, rwdRes.docs, 'ambassador_rewards.json');
    if (certRes.ok) mergeRemoteDocs(certificatesStore, certRes.docs, 'ambassador_certificates.json');
    if (actRes.ok) mergeRemoteDocs(activitiesStore, actRes.docs, 'ambassador_activities.json');
    if (ptsRes.ok) mergeRemoteDocs(pointsStore, ptsRes.docs, 'ambassador_points.json');
    if (docRes.ok) mergeRemoteDocs(documentsStore, docRes.docs, 'ambassador_documents.json');
    if (compRes.ok) mergeRemoteDocs(competitionsStore, compRes.docs, 'ambassador_competitions.json');
  };

  const persistAll = () => {
    deps.saveJsonFile('ambassador_applications.json', Object.fromEntries(applicationsStore));
    deps.saveJsonFile('ambassadors.json', Object.fromEntries(ambassadorsStore));
    deps.saveJsonFile('ambassador_referrals.json', Object.fromEntries(referralsStore));
    deps.saveJsonFile('ambassador_certificates.json', Object.fromEntries(certificatesStore));
    deps.saveJsonFile('ambassador_documents.json', Object.fromEntries(documentsStore));
    deps.saveJsonFile('ambassador_commissions.json', Object.fromEntries(commissionsStore));
    deps.saveJsonFile('ambassador_withdrawals.json', Object.fromEntries(withdrawalsStore));
    deps.saveJsonFile('ambassador_ledger.json', Object.fromEntries(ledgerStore));
    deps.saveJsonFile('ambassador_competitions.json', Object.fromEntries(competitionsStore));
    deps.saveJsonFile('ambassador_rewards.json', Object.fromEntries(rewardsStore));
    deps.saveJsonFile('ambassador_activities.json', Object.fromEntries(activitiesStore));
    deps.saveJsonFile('ambassador_points.json', Object.fromEntries(pointsStore));
    deps.saveJsonFile('ambassador_audit_logs.json', Object.fromEntries(auditLogsStore));
    deps.saveJsonFile('ambassador_settings.json', settings);
  };

  const notifyAmbassador = (params: {
    userId?: string | null;
    eventKey: string;
    title: string;
    message: string;
    type?: string;
    link?: string;
  }) => {
    const uid = String(params.userId || '').trim();
    if (!uid || typeof deps.dispatchNotification !== 'function') return;
    try {
      deps.dispatchNotification({
        userId: uid,
        eventKey: params.eventKey,
        title: params.title,
        message: params.message,
        type: params.type || 'reward',
        link: params.link || '/ambassador',
      });
    } catch (err: any) {
      console.warn('[Ambassador][Notify] Dispatch failed:', err?.message || err);
    }
  };

  const appendAuditLog = async (params: {
    action: string;
    actor: AmbassadorAuthUser | { uid: string; email?: string };
    targetType: AmbassadorAuditLogEntry['targetType'];
    targetId: string;
    ambassadorDocId?: string;
    ambassadorId?: string;
    summary: string;
    reason?: string;
    bearerToken?: string;
  }): Promise<AmbassadorAuditLogEntry> => {
    const id = `aud_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const entry: AmbassadorAuditLogEntry = {
      id,
      action: params.action,
      actorId: params.actor.uid,
      actorEmail: params.actor.email,
      targetType: params.targetType,
      targetId: params.targetId,
      ambassadorDocId: params.ambassadorDocId,
      ambassadorId: params.ambassadorId,
      summary: params.summary.slice(0, 500),
      reason: params.reason ? String(params.reason).trim().slice(0, 300) : undefined,
      createdAt: new Date().toISOString(),
    };
    auditLogsStore.set(id, entry);
    deps.saveJsonFile('ambassador_audit_logs.json', Object.fromEntries(auditLogsStore));
    await mirror('ambassador_audit_logs', id, entry, params.bearerToken);
    return entry;
  };

  const getPointsBalance = (ambassadorDocId: string): number => {
    let total = 0;
    for (const entry of pointsStore.values()) {
      if (entry.ambassadorDocId === ambassadorDocId) {
        total += Number(entry.points) || 0;
      }
    }
    return Math.max(0, Math.round(total));
  };

  const awardPointsIdempotent = async (params: {
    ambassador: AmbassadorRecord;
    pointKey: string;
    actionType: AmbassadorPointActionType;
    points: number;
    referenceId?: string;
    description: string;
    createdBy: string;
    monthKey?: string;
    bearerToken?: string;
    skipNotification?: boolean;
  }): Promise<{ entry: AmbassadorPointEntry; created: boolean }> => {
    const cleanKey = String(params.pointKey || '').trim();
    const existing = Array.from(pointsStore.values()).find(
      (p) => p.pointKey && p.pointKey === cleanKey
    );
    if (existing) {
      return { entry: existing, created: false };
    }
    const pts = Math.round(Number(params.points) || 0);
    const now = new Date().toISOString();
    const id = `pts_${sanitizeDocId(cleanKey, 'p')}_${crypto.randomBytes(2).toString('hex')}`;
    const balanceAfter = Math.max(0, getPointsBalance(params.ambassador.id) + pts);
    const entry: AmbassadorPointEntry = {
      id,
      pointKey: cleanKey,
      ambassadorDocId: params.ambassador.id,
      ambassadorId: params.ambassador.ambassadorId,
      ambassadorUid: params.ambassador.userId,
      actionType: params.actionType,
      points: pts,
      balanceAfter,
      referenceId: params.referenceId,
      description: params.description.slice(0, 400),
      monthKey: params.monthKey || getMonthKey(now),
      cohortName: params.ambassador.cohortName || settings.cohortName,
      createdBy: params.createdBy,
      createdAt: now,
    };
    pointsStore.set(id, entry);
    deps.saveJsonFile('ambassador_points.json', Object.fromEntries(pointsStore));
    await mirror('ambassador_points', id, entry, params.bearerToken);

    if (!params.skipNotification && pts > 0 && params.ambassador.userId) {
      notifyAmbassador({
        userId: params.ambassador.userId,
        eventKey: `amb_pts_${cleanKey}`,
        title: `+${pts} Ambassador Points Awarded`,
        message: `${params.description} Your total is now ${balanceAfter} points.`,
        type: 'reward',
        link: '/ambassador',
      });
    }
    return { entry, created: true };
  };

  const issueCertificateRecord = async (params: {
    ambassador: AmbassadorRecord;
    certificateType: AmbassadorCertificateType;
    issuedBy: string;
    bearerToken?: string;
    origin?: string;
  }): Promise<{ certificate: AmbassadorCertificate; created: boolean; writeOk: boolean }> => {
    const existingActive = Array.from(certificatesStore.values()).find(
      (c) =>
        c.ambassadorDocId === params.ambassador.id &&
        (c.certificateType || 'appointment') === params.certificateType &&
        c.status === 'active'
    );
    if (existingActive) {
      return { certificate: existingActive, created: false, writeOk: true };
    }
    const now = new Date().toISOString();
    const year = new Date().getFullYear();
    const meta = CERTIFICATE_TYPE_META[params.certificateType] || CERTIFICATE_TYPE_META.appointment;
    let serial = `VIR-AMB-${meta.serialCode}-${year}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const existingSerials = new Set(
      Array.from(certificatesStore.values()).map((c) => c.certificateId.toUpperCase())
    );
    while (existingSerials.has(serial.toUpperCase())) {
      serial = `VIR-AMB-${meta.serialCode}-${year}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    }
    const certDocId = sanitizeDocId(serial, 'cert');
    const currentPoints = getPointsBalance(params.ambassador.id);
    const currentTier = computeRecognitionTier(currentPoints, settings);
    const cert: AmbassadorCertificate = {
      id: certDocId,
      certificateId: serial,
      certificateType: params.certificateType,
      ambassadorId: params.ambassador.ambassadorId,
      ambassadorDocId: params.ambassador.id,
      userId: params.ambassador.userId,
      name: params.ambassador.name,
      college: params.ambassador.college,
      university: params.ambassador.university,
      cohortName: params.ambassador.cohortName || settings.cohortName,
      designation: params.ambassador.designation || 'Student Ambassador',
      performancePoints: currentPoints,
      achievementLevel: params.ambassador.achievementLevel,
      recognitionTier: currentTier,
      verifiedRegistrations: params.ambassador.verifiedRegistrations,
      verificationUrl: generateCertificateVerificationUrl(serial, params.origin || 'https://virintern.in'),
      issuerName: 'VirIntern Program Office',
      issuerTitle: 'Authorized Signatory · VirIntern',
      status: 'active',
      issuedBy: params.issuedBy,
      issuedAt: now,
      updatedAt: now,
    };

    certificatesStore.set(certDocId, cert);
    deps.saveJsonFile('ambassador_certificates.json', Object.fromEntries(certificatesStore));
    const writeCert = await mirror('ambassador_certificates', certDocId, cert, params.bearerToken);

    const updatedAmb: AmbassadorRecord = {
      ...params.ambassador,
      certificateId: cert.certificateId,
      certificateIssuedAt: now,
      updatedAt: now,
    };
    ambassadorsStore.set(params.ambassador.id, updatedAmb);
    deps.saveJsonFile('ambassadors.json', Object.fromEntries(ambassadorsStore));
    const writeAmb = await mirror('ambassadors', updatedAmb.id, updatedAmb, params.bearerToken);

    notifyAmbassador({
      userId: params.ambassador.userId,
      eventKey: `amb_cert_${cert.certificateId}`,
      title: `Certificate Issued: ${meta.shortLabel}`,
      message: `Your ${meta.title} (${cert.certificateId}) is now ready to view, download, and verify.`,
      type: 'certificate',
      link: `/ambassador?verifyCert=${encodeURIComponent(cert.certificateId)}`,
    });

    return { certificate: cert, created: true, writeOk: writeCert.ok && writeAmb.ok };
  };

  const resolveAmbassadorByAnyId = (
    rawId?: string | null
  ): { ambassador: AmbassadorRecord; matchedBy: string } | null => {
    const clean = String(rawId || '').trim();
    if (!clean) return null;

    // 1. Exact Firestore doc ID / store key
    const direct = ambassadorsStore.get(clean);
    if (direct) return { ambassador: direct, matchedBy: 'docId' };

    const lower = clean.toLowerCase();
    const upper = clean.toUpperCase();
    const all = Array.from(ambassadorsStore.values());

    // 2. Case-insensitive doc ID match
    const byDocIdLower = all.find((a) => String(a.id || '').toLowerCase() === lower);
    if (byDocIdLower) return { ambassador: byDocIdLower, matchedBy: 'docId_ci' };

    // 3. Custom Ambassador ID (e.g. VA-2026-0001)
    const byCustomId = all.find((a) => String(a.ambassadorId || '').toUpperCase() === upper);
    if (byCustomId) return { ambassador: byCustomId, matchedBy: 'ambassadorId' };

    // 4. Firebase Auth UID (userId)
    const byUid = all.find((a) => a.userId && a.userId === clean);
    if (byUid) return { ambassador: byUid, matchedBy: 'userId' };

    // 5. Linked application ID
    const byAppId = all.find((a) => a.applicationId && a.applicationId === clean);
    if (byAppId) return { ambassador: byAppId, matchedBy: 'applicationId' };

    // 6. Referral code match
    const code = sanitizeReferralCode(clean);
    if (code) {
      const byCode = all.find((a) => sanitizeReferralCode(a.referralCode) === code);
      if (byCode) return { ambassador: byCode, matchedBy: 'referralCode' };
    }

    return null;
  };

  const findApplicationByAnyId = (rawId?: string | null): AmbassadorApplication | undefined => {
    const clean = String(rawId || '').trim();
    if (!clean) return undefined;
    const direct = applicationsStore.get(clean);
    if (direct) return direct;
    const lower = clean.toLowerCase();
    return Array.from(applicationsStore.values()).find(
      (a) => String(a.id || '').toLowerCase() === lower
    );
  };

  const findExistingAmbassadorForApplication = (
    app: AmbassadorApplication
  ): AmbassadorRecord | undefined => {
    const emailLower = String(app.email || '').trim().toLowerCase();
    const all = Array.from(ambassadorsStore.values());
    return (
      all.find((a) => a.applicationId && a.applicationId === app.id) ||
      all.find((a) => app.applicantUid && a.userId && a.userId === app.applicantUid) ||
      all.find((a) => emailLower && String(a.email || '').trim().toLowerCase() === emailLower)
    );
  };

  // In-process async mutex ensuring concurrent approvals never assign duplicate Ambassador IDs
  let approvalMutex: Promise<void> = Promise.resolve();
  const withApprovalLock = async <T>(fn: () => Promise<T>): Promise<T> => {
    const prev = approvalMutex;
    let release!: () => void;
    approvalMutex = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  };

  const generateNextAmbassadorId = (): string => {
    const year = new Date().getFullYear();
    const pattern = new RegExp(`^VA-${year}-(\\d+)$`, 'i');
    let maxSeq = 0;
    const existingIds = new Set<string>();

    for (const amb of ambassadorsStore.values()) {
      const idStr = String(amb.ambassadorId || '').trim().toUpperCase();
      if (idStr) existingIds.add(idStr);
      const m = idStr.match(pattern);
      if (m) {
        const n = Number(m[1]);
        if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
      }
    }
    // Also inspect approved applications & existing documents so sequence never moves backwards
    for (const app of applicationsStore.values()) {
      const idStr = String(app.assignedAmbassadorId || '').trim().toUpperCase();
      if (idStr) existingIds.add(idStr);
      const m = idStr.match(pattern);
      if (m) {
        const n = Number(m[1]);
        if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
      }
    }
    for (const doc of documentsStore.values()) {
      const idStr = String(doc.ambassadorId || '').trim().toUpperCase();
      if (idStr) existingIds.add(idStr);
      const m = idStr.match(pattern);
      if (m) {
        const n = Number(m[1]);
        if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
      }
    }

    let nextSeq = Math.max(maxSeq + 1, 1);
    let candidate = generateAmbassadorId(nextSeq, year);
    while (existingIds.has(candidate.toUpperCase())) {
      nextSeq += 1;
      candidate = generateAmbassadorId(nextSeq, year);
    }
    return candidate;
  };

  const findAmbassadorByCode = (
    code: string,
    excludeDocId?: string
  ): AmbassadorRecord | undefined => {
    const clean = sanitizeReferralCode(code);
    if (!clean) return undefined;
    return Array.from(ambassadorsStore.values()).find(
      (a) => a.id !== excludeDocId && sanitizeReferralCode(a.referralCode) === clean
    );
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
    bearerToken?: string;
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
    await mirror('ambassador_ledger', id, entry, params.bearerToken);
    return entry;
  };

  const syncLeaderboardEntry = async (
    amb: AmbassadorRecord,
    bearerToken?: string
  ): Promise<void> => {
    const lbDocId = sanitizeDocId(amb.id, 'lb');
    const legacyLbDocId = sanitizeDocId(amb.ambassadorId, 'lb');
    if (amb.status !== 'active') {
      await mirrorDelete('ambassador_leaderboard_public', lbDocId, bearerToken);
      if (legacyLbDocId !== lbDocId) {
        await mirrorDelete('ambassador_leaderboard_public', legacyLbDocId, bearerToken);
      }
      return;
    }
    const board = buildPublicAmbassadorLeaderboard(Array.from(ambassadorsStore.values()), settings);
    const entry = board.find((b) => b.ambassadorId === amb.ambassadorId);
    if (entry) {
      await mirror('ambassador_leaderboard_public', lbDocId, entry, bearerToken);
      if (legacyLbDocId !== lbDocId) {
        await mirrorDelete('ambassador_leaderboard_public', legacyLbDocId, bearerToken);
      }
    }
  };

  /**
   * Synchronizes the sanitized zero-PII public verification projection stored in
   * /ambassador_verification_public/{ambassadorId}. Allows QR scans & public verification
   * to work independently of login state and without opening private collections.
   */
  const syncPublicVerificationRecord = async (
    amb: AmbassadorRecord,
    bearerToken?: string,
    previousAmbassadorId?: string
  ): Promise<FirestoreOpResult> => {
    const cleanId = normalizePublicVerificationDocId(amb.ambassadorId);
    if (!cleanId) return { ok: false, error: 'Missing ambassadorId for public verification sync.' };
    if (previousAmbassadorId) {
      const prevClean = normalizePublicVerificationDocId(previousAmbassadorId);
      if (prevClean && prevClean !== cleanId) {
        await mirrorDelete('ambassador_verification_public', prevClean, bearerToken);
      }
    }
    const { idCard, appointmentLetter } = getDocumentsForAmbassador(amb.id);
    const projection = buildPublicVerificationProjection({
      ambassador: amb,
      idCard,
      appointmentLetter,
      settings,
    });
    return mirror('ambassador_verification_public', cleanId, projection, bearerToken);
  };

  // Public privacy-safe referral-code lookup projection (ZERO email/phone/wallet/PII)
  // Allows referral link validation and attribution lookup even without service account listing.
  const syncReferralCodeLookupRecord = async (
    amb: AmbassadorRecord,
    bearerToken?: string,
    previousCode?: string
  ): Promise<FirestoreOpResult> => {
    const cleanCode = sanitizeReferralCode(amb.referralCode);
    if (!cleanCode) return { ok: false, error: 'Missing referralCode for lookup sync.' };
    if (previousCode) {
      const prevClean = sanitizeReferralCode(previousCode);
      if (prevClean && prevClean !== cleanCode) {
        await mirrorDelete('ambassador_referral_codes_public', prevClean, bearerToken);
      }
    }
    const payload = {
      referralCode: cleanCode,
      ambassadorDocId: amb.id,
      ambassadorId: String(amb.ambassadorId || '').trim().toUpperCase(),
      ambassadorUid: amb.userId || '',
      ambassadorName: String(amb.name || '').trim(),
      college: String(amb.college || '').trim(),
      status: amb.status,
      updatedAt: new Date().toISOString(),
    };
    return mirror('ambassador_referral_codes_public', cleanCode, payload, bearerToken);
  };

  // Serializes referral creation/status updates so concurrent callbacks cannot double-count
  let referralMutex: Promise<void> = Promise.resolve();
  const withReferralLock = async <T>(fn: () => Promise<T>): Promise<T> => {
    const prev = referralMutex;
    let release!: () => void;
    referralMutex = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  };

  // Matches referrals belonging to an ambassador across canonical doc ID, Auth UID, Ambassador ID, or Referral Code
  // and deduplicates strictly by referredUserId so no referral is hidden or double-counted.
  const findAllReferralsForAmbassador = (amb: AmbassadorRecord): AmbassadorReferralRecord[] => {
    const cleanCode = sanitizeReferralCode(amb.referralCode);
    const cleanAmbId = String(amb.ambassadorId || '').trim().toUpperCase();
    const seen = new Set<string>();
    const out: AmbassadorReferralRecord[] = [];
    const candidates = Array.from(referralsStore.values()).sort(
      (a, b) => Date.parse(b.updatedAt || b.createdAt || '0') - Date.parse(a.updatedAt || a.createdAt || '0')
    );
    for (const r of candidates) {
      const matches =
        (r.ambassadorDocId && r.ambassadorDocId === amb.id) ||
        (amb.userId && r.ambassadorUid && r.ambassadorUid === amb.userId) ||
        (cleanAmbId && String(r.ambassadorId || '').trim().toUpperCase() === cleanAmbId) ||
        (cleanCode && sanitizeReferralCode(r.referralCode) === cleanCode);
      if (!matches) continue;
      const dedupeKey = r.referredUserId || r.id;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      out.push(r);
    }
    return out.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  };

  const releaseMaturedCommissions = async (ambassadorDocId?: string, bearerToken?: string) => {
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
        await mirror('ambassador_commissions', updated.id, updated, bearerToken);
        const amb = ambassadorsStore.get(updated.ambassadorDocId);
        if (amb) {
          await appendLedger({
            ambassador: amb,
            type: 'commission_released',
            amountInr: updated.commissionAmountInr,
            referenceId: updated.purchaseId,
            description: `Commission released to available balance for order ${updated.purchaseId}.`,
            createdBy: 'system',
            bearerToken,
          });
        }
      }
    }
    if (changed) {
      deps.saveJsonFile('ambassador_commissions.json', Object.fromEntries(commissionsStore));
    }
  };

  const recomputeAmbassadorStats = async (
    ambassadorDocId: string,
    bearerToken?: string
  ): Promise<AmbassadorRecord | null> => {
    const amb = ambassadorsStore.get(ambassadorDocId);
    if (!amb) return null;

    await releaseMaturedCommissions(ambassadorDocId, bearerToken);

    const refs = findAllReferralsForAmbassador(amb);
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
    const approvedActsCount = Array.from(activitiesStore.values()).filter(
      (a) => a.ambassadorDocId === ambassadorDocId && a.status === 'approved'
    ).length;
    const completedProjectsCount = verifiedRefs.filter((r) => Boolean(r.projectCompleted)).length;
    const activeReferredStudents = verifiedRefs.filter(
      (r) => Boolean(r.profileCompleted) || Boolean(r.projectCompleted) || r.status === 'converted'
    ).length;
    const performancePoints = getPointsBalance(ambassadorDocId);
    const prevTier = amb.recognitionTier || 'member';
    const recognitionTier = computeRecognitionTier(performancePoints, settings);
    const minPts = Number(settings.completionMinPoints ?? 60);
    const minActs = Number(settings.completionMinActivities ?? 2);
    const computedCompletion: AmbassadorCompletionStatus =
      amb.completionStatus === 'completed' || amb.completionStatus === 'incomplete'
        ? amb.completionStatus
        : performancePoints >= minPts && approvedActsCount >= minActs
        ? 'eligible'
        : 'in_progress';

    const updated: AmbassadorRecord = {
      ...amb,
      cohortName: amb.cohortName || settings.cohortName,
      joiningDate: amb.joiningDate || amb.createdAt,
      programStartDate: amb.programStartDate || settings.cohortStartDate,
      programEndDate: amb.programEndDate || settings.cohortEndDate,
      designation: amb.designation || 'Student Ambassador',
      completionStatus: computedCompletion,
      recognitionTier,
      totalReferrals: eligibleRefs.length,
      verifiedRegistrations: verifiedRefs.length,
      activeReferredStudents,
      completedProjectsCount,
      verifiedActivitiesCount: approvedActsCount,
      performancePoints,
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

    const tierRank: Record<string, number> = { member: 0, active: 1, outstanding: 2, star: 3 };
    if ((tierRank[recognitionTier] || 0) > (tierRank[prevTier] || 0) && updated.userId) {
      notifyAmbassador({
        userId: updated.userId,
        eventKey: `amb_tier_${updated.id}_${recognitionTier}`,
        title: `Recognition Tier Achieved: ${RECOGNITION_TIER_META[recognitionTier].label}`,
        message: `Congratulations! With ${performancePoints} verified points, you have unlocked the ${RECOGNITION_TIER_META[recognitionTier].label} tier.`,
        type: 'reward',
        link: '/ambassador',
      });
    }

    ambassadorsStore.set(amb.id, updated);
    deps.saveJsonFile('ambassadors.json', Object.fromEntries(ambassadorsStore));
    await mirror('ambassadors', updated.id, updated, bearerToken);
    await syncLeaderboardEntry(updated, bearerToken);
    return updated;
  };

  // Backfill UID linkage on child records when an ambassador signs in later
  const propagateAmbassadorUid = async (
    amb: AmbassadorRecord,
    uid: string,
    bearerToken?: string
  ) => {
    const writes: Promise<any>[] = [];
    for (const r of referralsStore.values()) {
      if (r.ambassadorDocId === amb.id && !r.ambassadorUid) {
        const updated = { ...r, ambassadorUid: uid, updatedAt: new Date().toISOString() };
        referralsStore.set(r.id, updated);
        writes.push(mirror('ambassador_referrals', r.id, updated, bearerToken));
      }
    }
    for (const c of commissionsStore.values()) {
      if (c.ambassadorDocId === amb.id && !c.ambassadorUid) {
        const updated = { ...c, ambassadorUid: uid, updatedAt: new Date().toISOString() };
        commissionsStore.set(c.id, updated);
        writes.push(mirror('ambassador_commissions', c.id, updated, bearerToken));
      }
    }
    for (const w of withdrawalsStore.values()) {
      if (w.ambassadorDocId === amb.id && !w.ambassadorUid) {
        const updated = { ...w, ambassadorUid: uid, updatedAt: new Date().toISOString() };
        withdrawalsStore.set(w.id, updated);
        writes.push(mirror('ambassador_withdrawals', w.id, updated, bearerToken));
      }
    }
    for (const l of ledgerStore.values()) {
      if (l.ambassadorDocId === amb.id && !l.ambassadorUid) {
        const updated = { ...l, ambassadorUid: uid };
        ledgerStore.set(l.id, updated);
        writes.push(mirror('ambassador_ledger', l.id, updated, bearerToken));
      }
    }
    for (const rw of rewardsStore.values()) {
      if (rw.ambassadorDocId === amb.id && !rw.ambassadorUid) {
        const updated = { ...rw, ambassadorUid: uid };
        rewardsStore.set(rw.id, updated);
        writes.push(mirror('ambassador_rewards', rw.id, updated, bearerToken));
      }
    }
    for (const act of activitiesStore.values()) {
      if (act.ambassadorDocId === amb.id && !act.ambassadorUid) {
        const updated = { ...act, ambassadorUid: uid };
        activitiesStore.set(act.id, updated);
        writes.push(mirror('ambassador_activities', act.id, updated, bearerToken));
      }
    }
    for (const pt of pointsStore.values()) {
      if (pt.ambassadorDocId === amb.id && !pt.ambassadorUid) {
        const updated = { ...pt, ambassadorUid: uid };
        pointsStore.set(pt.id, updated);
        writes.push(mirror('ambassador_points', pt.id, updated, bearerToken));
      }
    }
    for (const doc of documentsStore.values()) {
      if (doc.ambassadorDocId === amb.id && !doc.userId) {
        const updated = { ...doc, userId: uid, updatedAt: new Date().toISOString() };
        documentsStore.set(doc.id, updated);
        writes.push(mirror('ambassador_documents', doc.id, updated, bearerToken));
      }
    }
    if (writes.length > 0) {
      persistAll();
      await Promise.all(writes);
    }
  };

  // =========================================================================
  // OFFICIAL DIGITAL AMBASSADOR ID CARD & APPOINTMENT LETTER ENGINE
  // =========================================================================
  const generateUniqueDocumentSerial = (type: AmbassadorDocumentType, year = 2027): string => {
    const prefix = type === 'id_card' ? `VIR-ID-${year}-` : `VIR-LTR-${year}-`;
    let serial = '';
    for (let i = 0; i < 20; i += 1) {
      const code = crypto.randomBytes(3).toString('hex').toUpperCase();
      const candidate = `${prefix}${code}`;
      const exists = Array.from(documentsStore.values()).some(
        (d) => d.serialNumber.toUpperCase() === candidate
      );
      if (!exists) {
        serial = candidate;
        break;
      }
    }
    return serial || `${prefix}${Date.now().toString(36).toUpperCase().slice(-6)}`;
  };

  const getDocumentsForAmbassador = (ambassadorDocId: string) => {
    const list = Array.from(documentsStore.values())
      .filter((d) => d.ambassadorDocId === ambassadorDocId)
      .sort((a, b) => {
        if (a.version !== b.version) return b.version - a.version;
        return Date.parse(b.issuedAt) - Date.parse(a.issuedAt);
      });
    const activeIdCard =
      list.find((d) => d.type === 'id_card' && d.status === 'active') ||
      list.find((d) => d.type === 'id_card' && d.status === 'revoked') ||
      null;
    const activeLetter =
      list.find((d) => d.type === 'appointment_letter' && d.status === 'active') ||
      list.find((d) => d.type === 'appointment_letter' && d.status === 'revoked') ||
      null;
    return {
      documents: list,
      idCard: activeIdCard,
      appointmentLetter: activeLetter,
    };
  };

  const ensureAmbassadorDocuments = async (params: {
    ambassador: AmbassadorRecord;
    actor?: AmbassadorAuthUser | { uid: string; email?: string };
    issuedBy: string;
    bearerToken?: string;
    types?: AmbassadorDocumentType[];
    forceRegenerate?: boolean;
    action?: 'generate' | 'regenerate' | 'reissue';
    reason?: string;
    notifyOnInitial?: boolean;
  }): Promise<{
    idCard: AmbassadorDocumentRecord | null;
    appointmentLetter: AmbassadorDocumentRecord | null;
    createdTypes: AmbassadorDocumentType[];
    documents: AmbassadorDocumentRecord[];
  }> => {
    const {
      ambassador,
      actor,
      issuedBy,
      bearerToken,
      forceRegenerate = false,
      action = 'generate',
      reason,
      notifyOnInitial = true,
    } = params;
    const targetTypes: AmbassadorDocumentType[] =
      params.types && params.types.length > 0
        ? params.types
        : ['id_card', 'appointment_letter'];
    const now = new Date().toISOString();
    const cohortName =
      ambassador.cohortName || settings.cohortName || DEFAULT_AMBASSADOR_SETTINGS.cohortName || 'January–March 2027';
    const validFrom =
      ambassador.programStartDate ||
      settings.cohortStartDate ||
      DEFAULT_AMBASSADOR_SETTINGS.cohortStartDate ||
      '2027-01-01';
    const validUntil =
      ambassador.programEndDate ||
      settings.cohortEndDate ||
      DEFAULT_AMBASSADOR_SETTINGS.cohortEndDate ||
      '2027-03-31';
    const yearMatch = validFrom.match(/^(\d{4})/);
    const serialYear = yearMatch ? Number(yearMatch[1]) : 2027;
    const verificationUrl = generateAmbassadorIdVerifyUrl(ambassador.ambassadorId);
    const createdTypes: AmbassadorDocumentType[] = [];
    const writes: Array<Promise<FirestoreOpResult>> = [];

    for (const docType of targetTypes) {
      const existingForType = Array.from(documentsStore.values())
        .filter((d) => d.ambassadorDocId === ambassador.id && d.type === docType)
        .sort((a, b) => b.version - a.version);
      const currentActive = existingForType.find((d) => d.status === 'active');

      // Strictly idempotent when not forcing regeneration (do not overwrite revoked docs either unless admin reissues)
      if (!forceRegenerate && (currentActive || existingForType.some((d) => d.status === 'revoked'))) {
        continue;
      }

      const maxVersion = existingForType.reduce((m, d) => Math.max(m, d.version || 1), 0);
      const nextVersion = maxVersion + 1;
      const supersededDoc = currentActive || existingForType[0] || undefined;

      if (currentActive) {
        const superseded: AmbassadorDocumentRecord = {
          ...currentActive,
          status: 'superseded',
          updatedAt: now,
        };
        documentsStore.set(superseded.id, superseded);
        writes.push(mirror('ambassador_documents', superseded.id, superseded, bearerToken));
      }

      const serialNumber = generateUniqueDocumentSerial(docType, serialYear);
      const docId = sanitizeDocId(
        `${docType === 'id_card' ? 'ambdoc_id' : 'ambdoc_ltr'}_${ambassador.id}_v${nextVersion}_${crypto
          .randomBytes(2)
          .toString('hex')}`,
        'ambdoc'
      );

      const newDoc: AmbassadorDocumentRecord = {
        id: docId,
        serialNumber,
        type: docType,
        ambassadorDocId: ambassador.id,
        ambassadorId: ambassador.ambassadorId,
        userId: ambassador.userId,
        version: nextVersion,
        status: 'active',
        cohortName,
        validFrom,
        validUntil,
        issuedAt: now,
        issuedBy,
        regeneratedFromId: supersededDoc?.id,
        reissueReason: reason ? String(reason).trim().slice(0, 300) : undefined,
        verificationUrl,
        name: ambassador.name,
        college: ambassador.college,
        university: ambassador.university,
        department: ambassador.department,
        yearSemester: ambassador.yearSemester,
        designation: ambassador.designation || 'Campus Ambassador',
        referralCode: ambassador.referralCode,
        photoUrl: ambassador.photoUrl,
        signatoryName:
          docType === 'appointment_letter'
            ? settings.authorizedSignatoryName || DEFAULT_AMBASSADOR_SETTINGS.authorizedSignatoryName
            : undefined,
        signatoryTitle:
          docType === 'appointment_letter'
            ? settings.authorizedSignatoryTitle || DEFAULT_AMBASSADOR_SETTINGS.authorizedSignatoryTitle
            : undefined,
        signatoryNote:
          docType === 'appointment_letter' ? settings.authorizedSignatoryNote || '' : undefined,
        createdAt: now,
        updatedAt: now,
      };

      documentsStore.set(docId, newDoc);
      writes.push(mirror('ambassador_documents', docId, newDoc, bearerToken));
      createdTypes.push(docType);

      if (actor) {
        const actionName =
          action === 'reissue'
            ? 'document_reissued'
            : action === 'regenerate'
            ? 'document_regenerated'
            : 'document_generated';
        const label =
          docType === 'id_card' ? 'Digital Ambassador ID Card' : 'Official Appointment Letter';
        await appendAuditLog({
          action: actionName,
          actor,
          targetType: 'document',
          targetId: serialNumber,
          ambassadorDocId: ambassador.id,
          ambassadorId: ambassador.ambassadorId,
          summary: `${action === 'reissue' ? 'Reissued' : action === 'regenerate' ? 'Regenerated' : 'Generated'} ${label} (${serialNumber}, v${nextVersion}) for ${ambassador.name} (${ambassador.ambassadorId}).`,
          reason: reason ? String(reason).trim().slice(0, 300) : undefined,
          bearerToken,
        });
      }
    }

    if (writes.length > 0) {
      deps.saveJsonFile('ambassador_documents.json', Object.fromEntries(documentsStore));
      await Promise.all(writes);
    }

    // Keep public QR verification projection updated whenever documents change
    await syncPublicVerificationRecord(ambassador, bearerToken);

    if (createdTypes.length > 0 && notifyOnInitial && action === 'generate') {
      notifyAmbassador({
        userId: ambassador.userId,
        eventKey: `amb_docs_ready_${ambassador.id}`,
        title: 'Your Digital ID Card & Appointment Letter Are Ready',
        message: `Official VirIntern Student Ambassador documents for ${ambassador.ambassadorId} (${cohortName}) have been generated and are available to view and download in your Ambassador Dashboard.`,
        type: 'reward',
        link: '/ambassador',
      });
    } else if (createdTypes.length > 0 && (action === 'regenerate' || action === 'reissue')) {
      notifyAmbassador({
        userId: ambassador.userId,
        eventKey: `amb_docs_${action}_${ambassador.id}_${Date.now().toString(36)}`,
        title:
          action === 'reissue'
            ? 'Updated Ambassador Document Reissued'
            : 'Ambassador Document Regenerated',
        message: `Your updated official VirIntern document(s) for ${ambassador.ambassadorId} are now ready in your Ambassador Dashboard.`,
        type: 'status',
        link: '/ambassador',
      });
    }

    return {
      ...getDocumentsForAmbassador(ambassador.id),
      createdTypes,
    };
  };

  // One-time idempotent migration: preserve existing converted referrals as commission records
  // and recompute all existing ambassador balances under the revised zero-registration-reward policy.
  (() => {
    let migrated = false;
    for (const ref of referralsStore.values()) {
      if (ref.status === 'converted' && ref.purchaseId && Number(ref.conversionAmount) > 0) {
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
    deps.saveJsonFile('ambassador_settings.json', settings);
    if (migrated) {
      deps.saveJsonFile('ambassador_commissions.json', Object.fromEntries(commissionsStore));
    }
    for (const amb of ambassadorsStore.values()) {
      const refs = Array.from(referralsStore.values()).filter(
        (r) => r.ambassadorDocId === amb.id && r.status !== 'flagged_fraud'
      );
      const verifiedCount = refs.filter(
        (r) => r.status === 'verified' || r.status === 'converted'
      ).length;
      const comms = Array.from(commissionsStore.values()).filter(
        (c) => c.ambassadorDocId === amb.id
      );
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

  const buildMonthlySalesReport = (): AmbassadorMonthlySaleRow[] => {
    const grouped = new Map<string, AmbassadorMonthlySaleRow>();
    for (const comm of commissionsStore.values()) {
      if (comm.status === 'reversed') continue;
      const key = `${comm.monthKey}::${comm.ambassadorDocId}`;
      const amb = ambassadorsStore.get(comm.ambassadorDocId);
      const existing = grouped.get(key) || {
        monthKey: comm.monthKey,
        ambassadorDocId: comm.ambassadorDocId,
        ambassadorId: amb?.ambassadorId || comm.ambassadorId,
        ambassadorName: amb?.name || comm.ambassadorId,
        college: amb?.college || '',
        salesCount: 0,
        revenueInr: 0,
        commissionInr: 0,
      };
      existing.salesCount += 1;
      existing.revenueInr = roundInr(existing.revenueInr + (Number(comm.purchaseAmountInr) || 0));
      existing.commissionInr = roundInr(
        existing.commissionInr + (Number(comm.commissionAmountInr) || 0)
      );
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
  app.get('/api/ambassador/public-info', async (_req, res) => {
    if (deps.firestoreAdapter.isConfigured()) {
      await Promise.all([
        syncCollectionFromFirestore('ambassadors', ambassadorsStore, 'ambassadors.json'),
        syncCollectionFromFirestore(
          'ambassador_competitions',
          competitionsStore,
          'ambassador_competitions.json'
        ),
        syncSettingsFromFirestore(),
      ]);
    }
    const leaderboard = settings.leaderboardPublic
      ? buildPublicAmbassadorLeaderboard(Array.from(ambassadorsStore.values()), settings)
      : [];
    const activeCompetitions = Array.from(competitionsStore.values())
      .filter((c) => c.status === 'active')
      .sort((a, b) => b.monthKey.localeCompare(a.monthKey));
    return res.json({
      settings,
      totalActiveAmbassadors: Array.from(ambassadorsStore.values()).filter(
        (a) => a.status === 'active'
      ).length,
      leaderboard,
      competitions: activeCompetitions,
    });
  });

  app.get('/api/ambassador/leaderboard', async (req, res) => {
    const authUser = await deps.verifyFirebaseAuthRequest(req);
    const isAdmin = authUser
      ? await deps.isServerAuthorizedAdminForRequest(req, authUser)
      : false;
    const bearerToken = extractBearerToken(req);

    if (deps.firestoreAdapter.isConfigured()) {
      await Promise.all([
        syncCollectionFromFirestore('ambassadors', ambassadorsStore, 'ambassadors.json'),
        syncCollectionFromFirestore('ambassador_points', pointsStore, 'ambassador_points.json'),
        syncCollectionFromFirestore('ambassador_activities', activitiesStore, 'ambassador_activities.json'),
        syncCollectionFromFirestore('ambassador_commissions', commissionsStore, 'ambassador_commissions.json'),
        syncSettingsFromFirestore(),
      ]);
    } else if (typeof deps.firestoreAdapter.listDocuments === 'function' && isAdmin && bearerToken) {
      await Promise.all([
        syncCollectionFromFirestore('ambassadors', ambassadorsStore, 'ambassadors.json', bearerToken),
        syncCollectionFromFirestore('ambassador_points', pointsStore, 'ambassador_points.json', bearerToken),
        syncCollectionFromFirestore('ambassador_activities', activitiesStore, 'ambassador_activities.json', bearerToken),
        syncCollectionFromFirestore('ambassador_commissions', commissionsStore, 'ambassador_commissions.json', bearerToken),
        syncSettingsFromFirestore(bearerToken),
      ]);
    }

    if (!settings.leaderboardPublic && !isAdmin) {
      return res.json({
        leaderboardPublic: false,
        entries: [],
        availableColleges: [],
        availableCohorts: [],
        message: 'The ambassador leaderboard is currently hidden by administrators.',
      });
    }

    const scope = String(req.query.scope || 'overall').toLowerCase();
    const monthFilter = /^\d{4}-\d{2}$/.test(String(req.query.month || ''))
      ? String(req.query.month)
      : getMonthKey();
    const collegeFilter = String(req.query.college || '').trim().toLowerCase();
    const cohortFilter = String(req.query.cohort || '').trim().toLowerCase();

    const activeAll = Array.from(ambassadorsStore.values()).filter((a) => a.status === 'active');
    const availableColleges = Array.from(
      new Set(activeAll.map((a) => String(a.college || '').trim()).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b));
    const availableCohorts = Array.from(
      new Set(
        activeAll
          .map((a) => String(a.cohortName || settings.cohortName || '').trim())
          .filter(Boolean)
      )
    ).sort((a, b) => b.localeCompare(a));

    let entries: AmbassadorLeaderboardEntry[];
    if (scope === 'monthly') {
      const monthRows = activeAll.map((a) => {
        const monthPts = Array.from(pointsStore.values())
          .filter((p) => p.ambassadorDocId === a.id && p.monthKey === monthFilter)
          .reduce((s, p) => s + (Number(p.points) || 0), 0);
        const monthActs = Array.from(activitiesStore.values()).filter(
          (act) => act.ambassadorDocId === a.id && act.status === 'approved' && act.monthKey === monthFilter
        ).length;
        const monthComms = Array.from(commissionsStore.values()).filter(
          (c) => c.ambassadorDocId === a.id && c.status !== 'reversed' && c.monthKey === monthFilter
        );
        const monthRev = roundInr(
          monthComms.reduce((s, c) => s + (Number(c.purchaseAmountInr) || 0), 0)
        );
        return {
          ...a,
          performancePoints: Math.max(0, Math.round(monthPts)),
          verifiedActivitiesCount: monthActs,
          successfulPaidConversions: monthComms.length,
          totalConversionRevenue: monthRev,
        };
      });
      entries = buildPublicAmbassadorLeaderboard(monthRows, settings);
    } else {
      entries = buildPublicAmbassadorLeaderboard(activeAll, settings);
    }

    if (scope === 'college' && collegeFilter) {
      entries = entries.filter((e) => e.college.toLowerCase().includes(collegeFilter));
    } else if (collegeFilter) {
      entries = entries.filter((e) => e.college.toLowerCase().includes(collegeFilter));
    }
    if (scope === 'cohort' && cohortFilter) {
      entries = entries.filter((e) => (e.cohortName || '').toLowerCase() === cohortFilter);
    } else if (cohortFilter) {
      entries = entries.filter((e) => (e.cohortName || '').toLowerCase() === cohortFilter);
    }

    entries = entries.map((e, idx) => ({ ...e, rank: idx + 1 }));

    return res.json({
      leaderboardPublic: settings.leaderboardPublic,
      scope,
      monthKey: scope === 'monthly' ? monthFilter : undefined,
      availableColleges,
      availableCohorts,
      entries,
    });
  });

  app.get('/api/ambassador/validate-code/:code', deps.lookupRateLimiter, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const cleanCode = sanitizeReferralCode(String(req.params.code || ''));
    if (!cleanCode) {
      return res.json({ valid: false, reason: 'not_found' });
    }
    if (deps.firestoreAdapter.isConfigured()) {
      await syncCollectionFromFirestore('ambassadors', ambassadorsStore, 'ambassadors.json');
    }
    const amb = findAmbassadorByCode(cleanCode);
    if (amb) {
      if (amb.status !== 'active') {
        console.warn('[Ambassador][Referral] Inactive code lookup:', { code: cleanCode, status: amb.status });
        return res.json({ valid: false, reason: 'inactive' });
      }
      return res.json({
        valid: true,
        referralCode: amb.referralCode,
        ambassadorName: amb.name,
        college: amb.college,
        status: 'active',
      });
    }

    // Fallback: exact-ID lookup on privacy-safe public referral code projection (works without service account)
    if (typeof deps.firestoreAdapter.getDocument === 'function') {
      try {
        const pub = await deps.firestoreAdapter.getDocument<{
          referralCode?: string;
          ambassadorName?: string;
          college?: string;
          status?: string;
        }>('ambassador_referral_codes_public', cleanCode);
        if (pub) {
          if (pub.status !== 'active') {
            return res.json({ valid: false, reason: 'inactive' });
          }
          return res.json({
            valid: true,
            referralCode: pub.referralCode || cleanCode,
            ambassadorName: pub.ambassadorName || 'VirIntern Ambassador',
            college: pub.college || '',
            status: 'active',
          });
        }
      } catch (err: any) {
        console.warn('[Ambassador][Referral] Public code lookup fallback error:', err?.message || err);
      }
    }

    console.warn('[Ambassador][Referral] Code not found:', { code: cleanCode });
    return res.json({ valid: false, reason: 'not_found' });
  });

  app.get(
    '/api/ambassador/certificates/verify/:certificateId',
    deps.lookupRateLimiter,
    async (req, res) => {
      const certId = String(req.params.certificateId || '').trim().toUpperCase();
      let cert = Array.from(certificatesStore.values()).find(
        (c) => c.certificateId.toUpperCase() === certId
      );
      if (!cert && deps.firestoreAdapter.isConfigured()) {
        await syncCollectionFromFirestore(
          'ambassador_certificates',
          certificatesStore,
          'ambassador_certificates.json'
        );
        cert = Array.from(certificatesStore.values()).find(
          (c) => c.certificateId.toUpperCase() === certId
        );
      }
      if (!cert) {
        return res.status(404).json({ valid: false, error: 'Ambassador certificate not found.' });
      }
      return res.json({
        valid: cert.status === 'active',
        certificate: cert,
      });
    }
  );

  // Public QR Verification endpoint for Digital Ambassador ID Cards (ZERO sensitive PII exposed)
  app.get('/api/ambassador/verify/:ambassadorId', deps.lookupRateLimiter, async (req, res) => {
    const rawId = String(req.params.ambassadorId || '').trim().toUpperCase();
    const verifiedAt = new Date().toISOString();
    const disclaimer =
      'Official digital identification issued exclusively for the VirIntern Student Ambassador Program. This is not a government-issued identity card.';

    if (!rawId || rawId.length < 3 || rawId.length > 64) {
      const payload: AmbassadorPublicVerificationPayload = {
        status: 'NOT_FOUND',
        verified: false,
        verifiedAt,
        disclaimer,
        message: 'Invalid Ambassador ID format.',
      };
      return res.status(404).json(payload);
    }

    if (deps.firestoreAdapter.isConfigured()) {
      await Promise.all([
        syncCollectionFromFirestore('ambassadors', ambassadorsStore, 'ambassadors.json'),
        syncCollectionFromFirestore(
          'ambassador_documents',
          documentsStore,
          'ambassador_documents.json'
        ),
      ]);
    }

    const ambassador = Array.from(ambassadorsStore.values()).find(
      (a) => String(a.ambassadorId || '').trim().toUpperCase() === rawId
    );
    if (!ambassador) {
      // Fallback: read sanitized public verification projection directly from Firestore
      // so QR scans work even when FIREBASE_SERVICE_ACCOUNT_JSON is unset in serverless/dev containers.
      const docKey = normalizePublicVerificationDocId(rawId);
      const publicProj =
        typeof deps.firestoreAdapter.getPublicDocument === 'function'
          ? await deps.firestoreAdapter.getPublicDocument<Record<string, any>>(
              'ambassador_verification_public',
              docKey
            )
          : null;

      if (publicProj && publicProj.ambassadorId) {
        const projStatus = String(publicProj.status || 'VALID').toUpperCase() as AmbassadorPublicVerificationPayload['status'];
        const isVerified = projStatus === 'VALID' || projStatus === 'VERIFIED';
        const payload: AmbassadorPublicVerificationPayload = {
          status: projStatus,
          verified: isVerified,
          ambassadorId: String(publicProj.ambassadorId).toUpperCase(),
          name: String(publicProj.name || ''),
          college: String(publicProj.college || ''),
          programName: String(
            publicProj.programName ||
              settings.programName ||
              DEFAULT_AMBASSADOR_SETTINGS.programName ||
              'VirIntern Student Ambassador Program 2027'
          ),
          programDuration: String(publicProj.programDuration || `${settings.durationMonths || 3} Months`),
          appointmentStatus: String(
            publicProj.appointmentStatus ||
              (isVerified
                ? 'Approved & Active'
                : projStatus === 'REVOKED'
                ? 'Revoked'
                : projStatus === 'SUSPENDED'
                ? 'Suspended'
                : 'Completed / Expired')
          ),
          issuedAt: publicProj.issuedAt ? String(publicProj.issuedAt) : undefined,
          designation: String(publicProj.designation || 'Student Ambassador'),
          cohortName: String(
            publicProj.cohortName ||
              settings.cohortName ||
              DEFAULT_AMBASSADOR_SETTINGS.cohortName
          ),
          validFrom: publicProj.validFrom ? String(publicProj.validFrom) : undefined,
          validUntil: publicProj.validUntil ? String(publicProj.validUntil) : undefined,
          idCardSerial: publicProj.idCardSerial ? String(publicProj.idCardSerial) : undefined,
          idCardStatus: publicProj.idCardStatus,
          revokedReason:
            projStatus === 'REVOKED'
              ? String(publicProj.revokedReason || 'Appointment revoked by VirIntern.')
              : undefined,
          verifiedAt,
          disclaimer,
          message: isVerified
            ? 'Verified active VirIntern Student Ambassador.'
            : projStatus === 'REVOKED'
            ? 'This Ambassador appointment / ID card has been revoked by VirIntern.'
            : projStatus === 'SUSPENDED'
            ? 'This Ambassador account is currently suspended.'
            : 'This Ambassador program validity period has expired.',
        };
        return res.json(payload);
      }

      const payload: AmbassadorPublicVerificationPayload = {
        status: 'NOT_FOUND',
        verified: false,
        ambassadorId: rawId,
        verifiedAt,
        disclaimer,
        message: 'No VirIntern Student Ambassador record found for this ID.',
      };
      return res.status(404).json(payload);
    }

    const { idCard, appointmentLetter } = getDocumentsForAmbassador(ambassador.id);
    const proj = buildPublicVerificationProjection({
      ambassador,
      idCard,
      appointmentLetter,
      settings,
      nowIso: verifiedAt,
    });
    const isVerified = proj.status === 'VALID' || proj.status === 'VERIFIED';

    const payload: AmbassadorPublicVerificationPayload = {
      status: proj.status,
      verified: isVerified,
      ambassadorId: proj.ambassadorId,
      name: proj.name,
      college: proj.college,
      programName: proj.programName,
      programDuration: proj.programDuration,
      appointmentStatus: proj.appointmentStatus,
      issuedAt: proj.issuedAt,
      designation: proj.designation,
      cohortName: proj.cohortName,
      validFrom: proj.validFrom,
      validUntil: proj.validUntil,
      idCardSerial: proj.idCardSerial,
      idCardStatus: proj.idCardStatus,
      revokedReason: proj.revokedReason,
      verifiedAt,
      disclaimer,
      message: isVerified
        ? 'Verified active VirIntern Student Ambassador.'
        : proj.status === 'REVOKED'
        ? 'This Ambassador appointment / ID card has been revoked by VirIntern.'
        : proj.status === 'SUSPENDED'
        ? 'This Ambassador account is currently suspended.'
        : 'This Ambassador program validity period has expired.',
    };

    return res.json(payload);
  });

  // Protected document lookup — strictly owner OR admin (prevents cross-ambassador document access)
  app.get('/api/ambassador/documents/:docId', async (req, res) => {
    const authUser = await deps.verifyFirebaseAuthRequest(req);
    if (!authUser) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    const bearerToken = extractBearerToken(req);
    const isAdmin = await deps.isServerAuthorizedAdminForRequest(req, authUser);

    if (deps.firestoreAdapter.isConfigured()) {
      await syncCollectionFromFirestore(
        'ambassador_documents',
        documentsStore,
        'ambassador_documents.json',
        bearerToken
      );
    } else if (bearerToken) {
      await syncUserScopeFromFirestore(authUser, bearerToken);
    }

    const reqId = String(req.params.docId || '').trim();
    const doc =
      documentsStore.get(reqId) ||
      Array.from(documentsStore.values()).find(
        (d) => d.serialNumber.toUpperCase() === reqId.toUpperCase()
      );
    if (!doc) {
      return res.status(404).json({ error: 'Document not found.' });
    }

    const amb = ambassadorsStore.get(doc.ambassadorDocId);
    const isOwner =
      (doc.userId && doc.userId === authUser.uid) ||
      (amb?.userId && amb.userId === authUser.uid) ||
      (amb?.email &&
        authUser.email &&
        amb.email.toLowerCase() === String(authUser.email).toLowerCase());

    if (!isOwner && !isAdmin) {
      return res.status(403).json({ error: 'You do not have permission to access this document.' });
    }

    return res.json({ document: doc });
  });

  app.post('/api/ambassador/apply', deps.lookupRateLimiter, async (req, res) => {
    try {
      const authUser = await deps.verifyFirebaseAuthRequest(req);
      const bearerToken = extractBearerToken(req);

      if (deps.firestoreAdapter.isConfigured()) {
        await Promise.all([
          syncSettingsFromFirestore(),
          syncCollectionFromFirestore(
            'ambassador_applications',
            applicationsStore,
            'ambassador_applications.json'
          ),
        ]);
      } else if (authUser && bearerToken && typeof deps.firestoreAdapter.queryByField === 'function') {
        const ownApps = await deps.firestoreAdapter.queryByField<AmbassadorApplication>(
          'ambassador_applications',
          'applicantUid',
          authUser.uid,
          { bearerToken }
        );
        if (ownApps.ok) {
          mergeRemoteDocs(applicationsStore, ownApps.docs, 'ambassador_applications.json');
        }
        await syncSettingsFromFirestore(bearerToken);
      }

      if (!settings.programOpen) {
        return res.status(403).json({
          error: 'Ambassador applications are currently closed. Please check back soon.',
        });
      }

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
        cohortName: settings.cohortName || DEFAULT_AMBASSADOR_SETTINGS.cohortName,
        status: 'pending',
        createdAt: now,
        updatedAt: now,
      };

      applicationsStore.set(appId, record);
      deps.saveJsonFile('ambassador_applications.json', Object.fromEntries(applicationsStore));

      // Write to Firestore using service account OR signed-in applicant's token (matches firestore.rules)
      const writeResult = await mirror('ambassador_applications', appId, record, bearerToken);

      return res.status(201).json({
        success: true,
        firestoreSynced: writeResult.ok,
        storageWarning: writeResult.ok
          ? undefined
          : 'Application saved locally, but Firestore sync did not complete. Please sign in and ensure server Firestore credentials are configured.',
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
    const bearerToken = extractBearerToken(req);
    await syncUserScopeFromFirestore(authUser, bearerToken);

    const email = String(authUser.email || '').trim().toLowerCase();

    let application =
      Array.from(applicationsStore.values())
        .filter(
          (a) =>
            (a.applicantUid && a.applicantUid === authUser.uid) ||
            (email && a.email.toLowerCase() === email)
        )
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0] || null;

    if (application && !application.applicantUid && deps.firestoreAdapter.isConfigured()) {
      application = {
        ...application,
        applicantUid: authUser.uid,
        updatedAt: new Date().toISOString(),
      };
      applicationsStore.set(application.id, application);
      deps.saveJsonFile('ambassador_applications.json', Object.fromEntries(applicationsStore));
      await mirror('ambassador_applications', application.id, application);
    }

    let ambassador =
      Array.from(ambassadorsStore.values()).find(
        (a) => (a.userId && a.userId === authUser.uid) || (email && a.email.toLowerCase() === email)
      ) || null;

    if (ambassador && !ambassador.userId && deps.firestoreAdapter.isConfigured()) {
      ambassador = { ...ambassador, userId: authUser.uid, updatedAt: new Date().toISOString() };
      ambassadorsStore.set(ambassador.id, ambassador);
      deps.saveJsonFile('ambassadors.json', Object.fromEntries(ambassadorsStore));
      await mirror('ambassadors', ambassador.id, ambassador);
      await propagateAmbassadorUid(ambassador, authUser.uid);
    }

    if (ambassador) {
      ambassador = await recomputeAmbassadorStats(
        ambassador.id,
        deps.firestoreAdapter.isConfigured() ? undefined : bearerToken
      );
      if (ambassador) {
        void syncReferralCodeLookupRecord(ambassador, bearerToken).catch(() => {});
      }
    }

    const referrals = ambassador
      ? findAllReferralsForAmbassador(ambassador).map(sanitizeReferralForAmbassador)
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
      .filter((c) => (c.status === 'active' || c.status === 'completed') && c.approvedForDisplay !== false)
      .sort((a, b) => b.monthKey.localeCompare(a.monthKey));

    const activities = ambassador
      ? Array.from(activitiesStore.values())
          .filter((a) => a.ambassadorDocId === ambassador!.id)
          .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      : [];

    const pointsHistory = ambassador
      ? Array.from(pointsStore.values())
          .filter((p) => p.ambassadorDocId === ambassador!.id)
          .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      : [];

    const certificates = ambassador
      ? Array.from(certificatesStore.values())
          .filter((c) => c.ambassadorDocId === ambassador!.id)
          .sort((a, b) => Date.parse(b.issuedAt) - Date.parse(a.issuedAt))
      : [];

    // Backward-compatible auto-generation for approved ambassadors missing official documents (strictly idempotent)
    let docBundle: {
      documents: AmbassadorDocumentRecord[];
      idCard: AmbassadorDocumentRecord | null;
      appointmentLetter: AmbassadorDocumentRecord | null;
    } = { documents: [], idCard: null, appointmentLetter: null };
    if (ambassador && ambassador.status === 'active') {
      const existingBundle = getDocumentsForAmbassador(ambassador.id);
      if (!existingBundle.idCard || !existingBundle.appointmentLetter) {
        await ensureAmbassadorDocuments({
          ambassador,
          issuedBy: 'system_auto_approval',
          bearerToken,
          notifyOnInitial: false,
        });
      }
      docBundle = getDocumentsForAmbassador(ambassador.id);
    } else if (ambassador) {
      docBundle = getDocumentsForAmbassador(ambassador.id);
    }

    const achievements = ambassador
      ? computeAmbassadorAchievements(ambassador, activities, certificates, settings)
      : [];

    const wallet = ambassador ? getWalletForAmbassador(ambassador.id) : null;

    const board = buildPublicAmbassadorLeaderboard(
      Array.from(ambassadorsStore.values()),
      settings
    );
    const rankEntry = ambassador
      ? board.find((b) => b.ambassadorId === ambassador!.ambassadorId)
      : undefined;

    const certificate =
      certificates.find((c) => c.status === 'active') ||
      (ambassador?.certificateId
        ? Array.from(certificatesStore.values()).find(
            (c) => c.certificateId === ambassador!.certificateId
          ) || null
        : null);

    // Program ending soon notification (idempotent, triggers once within 14 days of cohort end)
    if (ambassador && ambassador.status === 'active' && ambassador.userId && ambassador.programEndDate) {
      const endMs = Date.parse(ambassador.programEndDate);
      const diffDays = (endMs - Date.now()) / 86400_000;
      if (Number.isFinite(diffDays) && diffDays >= 0 && diffDays <= 14) {
        notifyAmbassador({
          userId: ambassador.userId,
          eventKey: `amb_ending_${ambassador.id}_${ambassador.programEndDate}`,
          title: 'Program Ending Soon',
          message: `Your ${ambassador.cohortName || settings.cohortName} cohort wraps up on ${new Date(
            ambassador.programEndDate
          ).toLocaleDateString('en-IN')}. Submit remaining campus activities before final review.`,
          type: 'reminder',
          link: '/ambassador',
        });
      }
    }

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
      activities,
      pointsHistory,
      certificates,
      documents: docBundle.documents,
      idCard: docBundle.idCard,
      appointmentLetter: docBundle.appointmentLetter,
      achievements,
      leaderboardRank: rankEntry?.rank ?? null,
      totalActiveAmbassadors: board.length,
      certificate,
      settings,
    });
  });

  // Ambassador Activity Submission endpoints
  app.get('/api/ambassador/activities', async (req, res) => {
    const authUser = await deps.verifyFirebaseAuthRequest(req);
    if (!authUser) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    const bearerToken = extractBearerToken(req);
    await syncUserScopeFromFirestore(authUser, bearerToken);
    const email = String(authUser.email || '').trim().toLowerCase();
    const amb = Array.from(ambassadorsStore.values()).find(
      (a) => (a.userId && a.userId === authUser.uid) || (email && a.email.toLowerCase() === email)
    );
    if (!amb) {
      return res.status(403).json({ error: 'Approved ambassador account required.' });
    }
    const list = Array.from(activitiesStore.values())
      .filter((a) => a.ambassadorDocId === amb.id)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return res.json({ activities: list });
  });

  app.post('/api/ambassador/activities', deps.paymentRateLimiter, async (req, res) => {
    try {
      const authUser = await deps.verifyFirebaseAuthRequest(req);
      if (!authUser) {
        return res.status(401).json({ error: 'Authentication required.' });
      }
      const bearerToken = extractBearerToken(req);
      await syncUserScopeFromFirestore(authUser, bearerToken);

      const email = String(authUser.email || '').trim().toLowerCase();
      const amb = Array.from(ambassadorsStore.values()).find(
        (a) => (a.userId && a.userId === authUser.uid) || (email && a.email.toLowerCase() === email)
      );
      if (!amb) {
        return res.status(403).json({ error: 'Only approved student ambassadors can submit activities.' });
      }
      if (amb.status !== 'active') {
        return res.status(403).json({ error: 'Suspended ambassadors cannot submit activities.' });
      }

      const body = req.body || {};
      const validationError = validateActivitySubmission({
        title: body.title,
        type: body.type,
        description: body.description,
        activityDate: body.activityDate,
        studentsReached: body.studentsReached,
        evidenceUrl: body.evidenceUrl,
      });
      if (validationError) {
        return res.status(400).json({ error: validationError });
      }

      const cleanTitle = String(body.title).trim().slice(0, 160);
      const cleanType = body.type as AmbassadorActivityType;
      const cleanDate = String(body.activityDate).trim().slice(0, 10);
      const fingerprint = crypto
        .createHash('sha256')
        .update(`${amb.id}|${cleanType}|${cleanTitle.toLowerCase()}|${cleanDate}`)
        .digest('hex')
        .slice(0, 24);

      const duplicate = Array.from(activitiesStore.values()).find(
        (a) =>
          a.ambassadorDocId === amb.id &&
          a.fingerprint === fingerprint &&
          a.status !== 'rejected'
      );
      if (duplicate) {
        return res.status(409).json({
          error: 'An identical activity submission for this date already exists and cannot be submitted twice.',
          activity: duplicate,
        });
      }

      const now = new Date().toISOString();
      const id = `act_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
      const record: AmbassadorActivityRecord = {
        id,
        ambassadorDocId: amb.id,
        ambassadorId: amb.ambassadorId,
        ambassadorUid: amb.userId || authUser.uid,
        ambassadorName: amb.name,
        college: amb.college,
        cohortName: amb.cohortName || settings.cohortName,
        title: cleanTitle,
        type: cleanType,
        description: String(body.description).trim().slice(0, 2000),
        activityDate: cleanDate,
        studentsReached:
          body.studentsReached !== undefined && body.studentsReached !== ''
            ? Math.max(0, Math.floor(Number(body.studentsReached) || 0))
            : undefined,
        evidenceUrl: String(body.evidenceUrl || '').trim().slice(0, 500) || undefined,
        notes: String(body.notes || '').trim().slice(0, 500) || undefined,
        status: 'pending_review',
        pointsAwarded: 0,
        fingerprint,
        monthKey: getMonthKey(cleanDate),
        createdAt: now,
        updatedAt: now,
      };

      activitiesStore.set(id, record);
      deps.saveJsonFile('ambassador_activities.json', Object.fromEntries(activitiesStore));
      const writeRes = await mirror('ambassador_activities', id, record);

      return res.status(201).json({
        success: true,
        firestoreSynced: writeRes.ok,
        storageWarning: writeRes.ok ? undefined : writeRes.error,
        message: 'Activity submitted for administrator review. Points are awarded once verified.',
        activity: record,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Unable to submit activity.' });
    }
  });

  app.post('/api/ambassador/referrals/attribute', deps.paymentRateLimiter, async (req, res) => {
    try {
      const authUser = await deps.verifyFirebaseAuthRequest(req);
      if (!authUser) {
        return res.status(401).json({
          attributed: false,
          code: 'auth_required',
          error: 'Authentication required to attribute referral.',
        });
      }
      const bearerToken = extractBearerToken(req);

      return await withReferralLock(async () => {
        if (deps.firestoreAdapter.isConfigured()) {
          await Promise.all([
            syncCollectionFromFirestore('ambassadors', ambassadorsStore, 'ambassadors.json'),
            syncCollectionFromFirestore(
              'ambassador_referrals',
              referralsStore,
              'ambassador_referrals.json'
            ),
          ]);
        }

        const cleanCode = sanitizeReferralCode(req.body?.referralCode);
        if (!cleanCode) {
          return res.status(400).json({
            attributed: false,
            code: 'invalid',
            error: 'Referral code is required.',
          });
        }

        let amb = findAmbassadorByCode(cleanCode);
        // Fallback: resolve ambassador metadata from exact-ID public lookup when SA listing isn't available
        if (!amb && typeof deps.firestoreAdapter.getDocument === 'function') {
          try {
            const pub = await deps.firestoreAdapter.getDocument<{
              referralCode?: string;
              ambassadorDocId?: string;
              ambassadorId?: string;
              ambassadorUid?: string;
              ambassadorName?: string;
              college?: string;
              status?: string;
            }>('ambassador_referral_codes_public', cleanCode, { bearerToken });
            if (pub && pub.ambassadorDocId) {
              if (pub.status !== 'active') {
                return res.status(400).json({
                  attributed: false,
                  code: 'inactive',
                  error: 'This ambassador referral code is currently suspended or inactive.',
                });
              }
              amb = ambassadorsStore.get(pub.ambassadorDocId) || {
                id: pub.ambassadorDocId,
                ambassadorId: pub.ambassadorId || pub.ambassadorDocId,
                userId: pub.ambassadorUid || '',
                name: pub.ambassadorName || 'VirIntern Ambassador',
                email: '',
                college: pub.college || '',
                referralCode: pub.referralCode || cleanCode,
                status: 'active',
                totalReferrals: 0,
                verifiedRegistrations: 0,
                successfulPaidConversions: 0,
                totalConversionRevenue: 0,
                rewardsEarned: 0,
                achievementLevel: 'starter',
                badges: [],
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              } as AmbassadorRecord;
              ambassadorsStore.set(amb.id, amb);
            }
          } catch (lookupErr: any) {
            console.warn('[Ambassador][Referral] Fallback lookup error:', lookupErr?.message || lookupErr);
          }
        }

        if (!amb) {
          console.warn('[Ambassador][Referral] Invalid code rejected:', {
            uid: authUser.uid,
            referralCode: cleanCode,
          });
          return res.status(404).json({
            attributed: false,
            code: 'invalid',
            error: 'Referral code does not match an active ambassador.',
          });
        }

        // Prevent existing accounts from retroactively claiming referrals (>24h old accounts)
        const accountCreatedAt = req.body?.accountCreatedAt ? Date.parse(String(req.body.accountCreatedAt)) : NaN;
        const isExistingOldAccount =
          req.body?.isNewUser === false &&
          Number.isFinite(accountCreatedAt) &&
          Date.now() - accountCreatedAt > 24 * 60 * 60 * 1000;
        if (isExistingOldAccount) {
          console.warn('[Ambassador][Referral] Existing account rejected:', {
            uid: authUser.uid,
            referralCode: cleanCode,
          });
          return res.status(409).json({
            attributed: false,
            code: 'existing_account',
            error: 'Existing registered accounts cannot be attributed as new referrals.',
          });
        }

        const refId = `ref_${sanitizeDocId(authUser.uid, 'u')}`;
        // Double-check Firestore for an existing referral record for this UID
        if (!referralsStore.has(refId) && deps.firestoreAdapter.isConfigured() && typeof deps.firestoreAdapter.getDocument === 'function') {
          try {
            const remoteExisting = await deps.firestoreAdapter.getDocument<AmbassadorReferralRecord>(
              'ambassador_referrals',
              refId
            );
            if (remoteExisting?.referredUserId) {
              referralsStore.set(refId, { ...remoteExisting, id: refId });
            }
          } catch {}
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
          console.warn('[Ambassador][Referral] Fraud guard blocked attribution:', {
            uid: authUser.uid,
            referralCode: cleanCode,
            code: blocked.code,
            reason: blocked.reason,
          });
          return res.status(blocked.code === 'duplicate' ? 409 : 400).json({
            attributed: false,
            code: blocked.code,
            error: blocked.reason,
          });
        }

        const now = new Date().toISOString();
        const isVerifiedEmail = Boolean(authUser.emailVerified);
        const rawReferredName =
          String(req.body?.referredName || authUser.displayName || '').trim().slice(0, 120) || undefined;
        const allowedSources = new Set([
          'link',
          'manual_entry',
          'google',
          'google_redirect',
          'email_register',
        ]);
        const rawSource = String(req.body?.attributionSource || 'link');
        const attributionSource = allowedSources.has(rawSource)
          ? (rawSource as AmbassadorReferralRecord['attributionSource'])
          : 'link';

        const referral: AmbassadorReferralRecord = {
          id: refId,
          ambassadorId: amb.ambassadorId,
          ambassadorDocId: amb.id,
          ambassadorUid: amb.userId,
          referralCode: amb.referralCode,
          referredUserId: authUser.uid,
          referredEmail: String(authUser.email || '').trim().toLowerCase(),
          referredEmailMasked: maskEmailForPrivacy(authUser.email),
          referredName: rawReferredName,
          referredNameMasked: maskNameForPrivacy(rawReferredName, authUser.email),
          emailVerified: isVerifiedEmail,
          attributionSource,
          status: isVerifiedEmail ? 'verified' : 'pending_verification',
          verifiedAt: isVerifiedEmail ? now : undefined,
          rewardAmount: 0, // Zero cash reward for registrations
          createdAt: now,
          updatedAt: now,
        };

        referralsStore.set(refId, referral);
        deps.saveJsonFile('ambassador_referrals.json', Object.fromEntries(referralsStore));
        const writeRes = await mirror('ambassador_referrals', refId, referral);
        await recomputeAmbassadorStats(amb.id);

        if (!writeRes.ok) {
          console.warn('[Ambassador][Referral] Saved locally but Firestore write failed:', {
            refId,
            referralCode: amb.referralCode,
            error: writeRes.error,
          });
        } else {
          console.info('[Ambassador][Referral] Attribution saved and synced:', {
            refId,
            ambassadorId: amb.ambassadorId,
            referralCode: amb.referralCode,
            status: referral.status,
          });
        }

        notifyAmbassador({
          userId: amb.userId,
          eventKey: `amb_ref_signup_${refId}`,
          title: 'New Referral Registered',
          message: `${referral.referredNameMasked || 'A new student'} registered using your referral code ${amb.referralCode}.`,
          type: 'reward',
          link: '/ambassador',
        });

        return res.json({
          attributed: true,
          firestoreSynced: writeRes.ok,
          storageWarning: writeRes.ok ? undefined : writeRes.error,
          status: referral.status,
          ambassadorName: amb.name,
          referral: sanitizeReferralForAmbassador(referral),
        });
      });
    } catch (err: any) {
      console.error('[Ambassador][Referral] Attribution error:', err?.message || err);
      return res.status(500).json({
        attributed: false,
        code: 'server_error',
        error: err?.message || 'Unable to attribute referral.',
      });
    }
  });

  // Syncs the authenticated referred student's own verification / profile / project milestones idempotently.
  // Never allows changing ambassador attribution, referral code, or commission amounts.
  app.post('/api/ambassador/referrals/sync-status', deps.paymentRateLimiter, async (req, res) => {
    try {
      const authUser = await deps.verifyFirebaseAuthRequest(req);
      if (!authUser) {
        return res.status(401).json({ error: 'Authentication required.' });
      }
      return await withReferralLock(async () => {
        if (deps.firestoreAdapter.isConfigured()) {
          await Promise.all([
            syncCollectionFromFirestore('ambassadors', ambassadorsStore, 'ambassadors.json'),
            syncCollectionFromFirestore(
              'ambassador_referrals',
              referralsStore,
              'ambassador_referrals.json'
            ),
          ]);
        }

        const refId = `ref_${sanitizeDocId(authUser.uid, 'u')}`;
        const existing = referralsStore.get(refId);
        if (!existing || existing.referredUserId !== authUser.uid) {
          return res.json({ synced: false, reason: 'no_referral' });
        }

        const now = new Date().toISOString();
        let changed = false;
        const next: AmbassadorReferralRecord = { ...existing };

        if (authUser.emailVerified && !next.emailVerified) {
          next.emailVerified = true;
          next.verifiedAt = next.verifiedAt || now;
          if (next.status === 'pending_verification') {
            next.status = 'verified';
          }
          changed = true;
        }
        if (req.body?.profileCompleted === true && !next.profileCompleted) {
          next.profileCompleted = true;
          next.profileCompletedAt = now;
          changed = true;
        }
        if (req.body?.projectCompleted === true && !next.projectCompleted) {
          next.projectCompleted = true;
          next.projectCompletedAt = now;
          changed = true;
        }

        if (!changed) {
          return res.json({ synced: false, status: next.status });
        }

        next.updatedAt = now;
        referralsStore.set(refId, next);
        deps.saveJsonFile('ambassador_referrals.json', Object.fromEntries(referralsStore));
        const writeRes = await mirror('ambassador_referrals', refId, next);
        await recomputeAmbassadorStats(next.ambassadorDocId);

        return res.json({
          synced: true,
          firestoreSynced: writeRes.ok,
          status: next.status,
          emailVerified: next.emailVerified,
          profileCompleted: next.profileCompleted,
          projectCompleted: next.projectCompleted,
        });
      });
    } catch (err: any) {
      console.error('[Ambassador][Referral] sync-status error:', err?.message || err);
      return res.status(500).json({ error: err?.message || 'Unable to sync referral status.' });
    }
  });

  app.post('/api/ambassador/withdrawals/request', deps.paymentRateLimiter, async (req, res) => {
    try {
      const authUser = await deps.verifyFirebaseAuthRequest(req);
      if (!authUser) {
        return res.status(401).json({ error: 'Authentication required.' });
      }
      const bearerToken = extractBearerToken(req);
      await syncUserScopeFromFirestore(authUser, bearerToken);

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
      const writeRes = await mirror('ambassador_withdrawals', id, record);

      return res.status(201).json({
        success: true,
        firestoreSynced: writeRes.ok,
        storageWarning: writeRes.ok
          ? undefined
          : 'Withdrawal request saved locally, but Firestore sync failed. Ensure FIREBASE_SERVICE_ACCOUNT_JSON is configured.',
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
  ): Promise<{ user: AmbassadorAuthUser; bearerToken?: string } | null> => {
    const authUser = await deps.verifyFirebaseAuthRequest(req);
    if (!authUser || !(await deps.isServerAuthorizedAdminForRequest(req, authUser))) {
      res.status(403).json({ error: 'Authorized administrator access required.' });
      return null;
    }
    return { user: authUser, bearerToken: extractBearerToken(req) };
  };

  app.get('/api/ambassador/admin/overview', async (req, res) => {
    const adminCtx = await requireAdmin(req, res);
    if (!adminCtx) return;

    const storageStatus = await syncAllFromFirestore(adminCtx.bearerToken);
    await releaseMaturedCommissions(undefined, adminCtx.bearerToken);

    // Backfill sanitized public verification projections for approved ambassadors (idempotent, best-effort)
    if (canAttemptFirestore(adminCtx.bearerToken)) {
      await Promise.all(
        Array.from(ambassadorsStore.values()).map((a) =>
          syncPublicVerificationRecord(a, adminCtx.bearerToken).catch(() => ({ ok: false }))
        )
      );
    }

    const applications = Array.from(applicationsStore.values()).sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
    );
    const ambassadors = Array.from(ambassadorsStore.values())
      .map((a) => {
        const wallet = getWalletForAmbassador(a.id);
        const refs = Array.from(referralsStore.values()).filter(
          (r) => r.ambassadorDocId === a.id && r.status !== 'flagged_fraud'
        );
        const verifiedRefs = refs.filter((r) => r.status === 'verified' || r.status === 'converted');
        const eligibleComms = Array.from(commissionsStore.values()).filter(
          (c) => c.ambassadorDocId === a.id && c.status !== 'reversed'
        );
        const conversionRevenue = roundInr(
          eligibleComms.reduce((sum, c) => sum + (Number(c.purchaseAmountInr) || 0), 0)
        );
        return {
          ...a,
          totalReferrals: refs.length,
          verifiedRegistrations: verifiedRefs.length,
          successfulPaidConversions: eligibleComms.length,
          totalConversionRevenue: conversionRevenue,
          rewardsEarned: wallet.totalLifetimeEarnings,
          wallet,
          achievementLevel: computeAchievementLevel(verifiedRefs.length, settings),
        };
      })
      .sort((a, b) => (b.totalConversionRevenue || 0) - (a.totalConversionRevenue || 0));

    const referrals = Array.from(referralsStore.values()).sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
    );
    const certificates = Array.from(certificatesStore.values()).sort(
      (a, b) => Date.parse(b.issuedAt) - Date.parse(a.issuedAt)
    );
    const documents = Array.from(documentsStore.values()).sort(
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
    const activities = Array.from(activitiesStore.values()).sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
    );
    const pointsHistory = Array.from(pointsStore.values()).sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
    );
    const auditLogs = Array.from(auditLogsStore.values())
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .slice(0, 300);
    const monthlySales = buildMonthlySalesReport();

    return res.json({
      applications,
      ambassadors,
      referrals,
      certificates,
      documents,
      commissions,
      withdrawals,
      ledger,
      competitions,
      rewards,
      activities,
      pointsHistory,
      auditLogs,
      monthlySales,
      settings,
      leaderboard: buildPublicAmbassadorLeaderboard(ambassadors, settings),
      storageStatus,
    });
  });

  app.get('/api/ambassador/admin/ambassadors/:id', async (req, res) => {
    const adminCtx = await requireAdmin(req, res);
    if (!adminCtx) return;

    const storageStatus = await syncAllFromFirestore(adminCtx.bearerToken);
    const requestedId = String(req.params.id || '').trim();
    const resolved = resolveAmbassadorByAnyId(requestedId);
    if (!resolved) {
      return res.status(404).json({
        error: `Ambassador not found for identifier "${requestedId}".`,
        storageStatus,
      });
    }

    const ambId = resolved.ambassador.id;
    const ambassador = (await recomputeAmbassadorStats(ambId, adminCtx.bearerToken)) || resolved.ambassador;

    const application =
      (ambassador.applicationId && applicationsStore.get(ambassador.applicationId)) ||
      Array.from(applicationsStore.values()).find(
        (a) =>
          (ambassador.userId && a.applicantUid === ambassador.userId) ||
          (ambassador.email && a.email.toLowerCase() === ambassador.email.toLowerCase())
      ) ||
      null;

    const referrals = Array.from(referralsStore.values())
      .filter((r) => r.ambassadorDocId === ambId)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

    const commissions = Array.from(commissionsStore.values())
      .filter((c) => c.ambassadorDocId === ambId)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

    const withdrawals = Array.from(withdrawalsStore.values())
      .filter((w) => w.ambassadorDocId === ambId)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

    const ledger = Array.from(ledgerStore.values())
      .filter((l) => l.ambassadorDocId === ambId)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

    const rewards = Array.from(rewardsStore.values())
      .filter((r) => r.ambassadorDocId === ambId)
      .sort((a, b) => Date.parse(b.awardedAt) - Date.parse(a.awardedAt));

    const activities = Array.from(activitiesStore.values())
      .filter((a) => a.ambassadorDocId === ambId)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

    const pointsHistory = Array.from(pointsStore.values())
      .filter((p) => p.ambassadorDocId === ambId)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

    const certificates = Array.from(certificatesStore.values())
      .filter((c) => c.ambassadorDocId === ambId)
      .sort((a, b) => Date.parse(b.issuedAt) - Date.parse(a.issuedAt));

    const existingDocBundle = getDocumentsForAmbassador(ambId);
    if (
      ambassador.status === 'active' &&
      (!existingDocBundle.idCard || !existingDocBundle.appointmentLetter)
    ) {
      await ensureAmbassadorDocuments({
        ambassador,
        actor: adminCtx.user,
        issuedBy: adminCtx.user.email || adminCtx.user.uid,
        bearerToken: adminCtx.bearerToken,
        notifyOnInitial: false,
      });
    }
    const docBundle = getDocumentsForAmbassador(ambId);
    const verificationStatus = computeIdVerificationStatus(ambassador, docBundle.idCard);

    const auditLogs = Array.from(auditLogsStore.values())
      .filter((l) => l.ambassadorDocId === ambId || l.targetId === ambId)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

    const certificate =
      certificates.find((c) => c.status === 'active') ||
      (ambassador.certificateId
        ? Array.from(certificatesStore.values()).find(
            (c) => c.certificateId === ambassador.certificateId
          ) || null
        : null);

    return res.json({
      ambassador: { ...ambassador, wallet: getWalletForAmbassador(ambId) },
      application,
      referrals,
      commissions,
      wallet: getWalletForAmbassador(ambId),
      withdrawals,
      ledger,
      rewards,
      activities,
      pointsHistory,
      certificates,
      documents: docBundle.documents,
      idCard: docBundle.idCard,
      appointmentLetter: docBundle.appointmentLetter,
      verificationStatus,
      auditLogs,
      certificate,
      matchedBy: resolved.matchedBy,
      storageStatus,
    });
  });

  app.post('/api/ambassador/admin/applications/:id/review', async (req, res) => {
    const adminCtx = await requireAdmin(req, res);
    if (!adminCtx) return;
    const { user: admin, bearerToken } = adminCtx;

    await Promise.all([
      syncCollectionFromFirestore(
        'ambassador_applications',
        applicationsStore,
        'ambassador_applications.json',
        bearerToken
      ),
      syncCollectionFromFirestore('ambassadors', ambassadorsStore, 'ambassadors.json', bearerToken),
    ]);

    const appId = String(req.params.id || '').trim();
    const application = findApplicationByAnyId(appId);
    if (!application) {
      return res.status(404).json({ error: `Application "${appId}" not found.` });
    }

    const { decision, adminNote, customAmbassadorId, customReferralCode } = req.body || {};
    if (decision !== 'approve' && decision !== 'reject') {
      return res.status(400).json({ error: 'Decision must be "approve" or "reject".' });
    }
    const now = new Date().toISOString();

    if (decision === 'reject') {
      if (application.status === 'approved') {
        return res.status(409).json({
          error:
            'This application is already approved. Suspend the ambassador profile instead of rejecting the application.',
        });
      }
      const updatedApp: AmbassadorApplication = {
        ...application,
        status: 'rejected',
        adminNote: String(adminNote || '').trim().slice(0, 500) || undefined,
        reviewedBy: admin.email || admin.uid,
        reviewedAt: now,
        updatedAt: now,
      };
      applicationsStore.set(application.id, updatedApp);
      persistAll();
      const writeApp = await mirror('ambassador_applications', application.id, updatedApp, bearerToken);
      await appendAuditLog({
        action: 'application_rejected',
        actor: admin,
        targetType: 'application',
        targetId: application.id,
        summary: `Rejected ambassador application for ${application.fullName} (${application.email}).`,
        reason: updatedApp.adminNote,
        bearerToken,
      });
      notifyAmbassador({
        userId: application.applicantUid,
        eventKey: `amb_app_rejected_${application.id}`,
        title: 'Ambassador Application Update',
        message: `Thank you for applying to ${settings.programName}. Your application was not approved this cycle.${updatedApp.adminNote ? ` Note: ${updatedApp.adminNote}` : ''}`,
        type: 'status',
        link: '/ambassador',
      });
      return res.json({
        success: true,
        firestoreSynced: writeApp.ok,
        storageWarning: writeApp.ok ? undefined : writeApp.error,
        application: updatedApp,
      });
    }

    // APPROVE — strictly serialized via in-process mutex & idempotent to prevent duplicate IDs/profiles
    return withApprovalLock(async () => {
    const existingAmb = findExistingAmbassadorForApplication(application);
    if (existingAmb) {
      const linkedToDifferentApp =
        existingAmb.applicationId && existingAmb.applicationId !== application.id;
      if (linkedToDifferentApp) {
        return res.status(409).json({
          error: `An ambassador profile (${existingAmb.ambassadorId}) already exists for this student account.`,
          ambassador: existingAmb,
        });
      }
      // Already approved for this application — preserve existing ID, code & stats without duplicating
      const updatedApp: AmbassadorApplication = {
        ...application,
        status: 'approved',
        assignedAmbassadorId: existingAmb.ambassadorId,
        assignedReferralCode: existingAmb.referralCode,
        adminNote: String(adminNote || application.adminNote || '').trim().slice(0, 500) || undefined,
        reviewedBy: application.reviewedBy || admin.email || admin.uid,
        reviewedAt: application.reviewedAt || now,
        updatedAt: now,
      };
      applicationsStore.set(application.id, updatedApp);
      persistAll();
      await mirror('ambassador_applications', application.id, updatedApp, bearerToken);
      const docBundle = await ensureAmbassadorDocuments({
        ambassador: existingAmb,
        actor: admin,
        issuedBy: admin.email || admin.uid,
        bearerToken,
        notifyOnInitial: true,
      });
      await syncPublicVerificationRecord(existingAmb, bearerToken);
      const freshAmb = (await recomputeAmbassadorStats(existingAmb.id, bearerToken)) || existingAmb;
      return res.json({
        success: true,
        alreadyApproved: true,
        application: updatedApp,
        ambassador: freshAmb,
        idCard: docBundle.idCard,
        appointmentLetter: docBundle.appointmentLetter,
        documents: docBundle.documents,
      });
    }

    const requestedId = String(customAmbassadorId || '').trim().toUpperCase();
    const ambassadorId = requestedId || generateNextAmbassadorId();
    const duplicateId = Array.from(ambassadorsStore.values()).find(
      (a) => a.ambassadorId.toUpperCase() === ambassadorId
    );
    if (duplicateId) {
      return res.status(409).json({
        error: `Ambassador ID "${ambassadorId}" is already assigned to another ambassador.`,
      });
    }

    const requestedCode = sanitizeReferralCode(customReferralCode);
    if (requestedCode && findAmbassadorByCode(requestedCode)) {
      return res.status(409).json({
        error: `Referral code "${requestedCode}" is already assigned to another ambassador.`,
      });
    }

    const nextSeq = ambassadorsStore.size + 1;
    let referralCode = requestedCode || generateAmbassadorCode(application.fullName, nextSeq);
    let attempts = 0;
    while (findAmbassadorByCode(referralCode) && attempts < 25) {
      referralCode = generateAmbassadorCode(
        application.fullName,
        nextSeq + Math.floor(Math.random() * 89 + 10)
      );
      attempts += 1;
    }

    // Stable Firestore document ID — NEVER derived from mutable custom Ambassador ID
    const docId = application.applicantUid
      ? sanitizeDocId(application.applicantUid, 'amb')
      : sanitizeDocId(`amb_app_${application.id}`, 'amb');

    const ambassador: AmbassadorRecord = {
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
      cohortName: application.cohortName || settings.cohortName || DEFAULT_AMBASSADOR_SETTINGS.cohortName,
      joiningDate: now,
      programStartDate: settings.cohortStartDate || DEFAULT_AMBASSADOR_SETTINGS.cohortStartDate,
      programEndDate: settings.cohortEndDate || DEFAULT_AMBASSADOR_SETTINGS.cohortEndDate,
      completionStatus: 'in_progress',
      recognitionTier: 'member',
      designation: 'Student Ambassador',
      totalReferrals: 0,
      verifiedRegistrations: 0,
      activeReferredStudents: 0,
      completedProjectsCount: 0,
      verifiedActivitiesCount: 0,
      performancePoints: 0,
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

    applicationsStore.set(application.id, updatedApp);
    ambassadorsStore.set(ambassador.id, ambassador);
    persistAll();

    const [writeApp, writeAmb] = await Promise.all([
      mirror('ambassador_applications', application.id, updatedApp, bearerToken),
      mirror('ambassadors', ambassador.id, ambassador, bearerToken),
      syncReferralCodeLookupRecord(ambassador, bearerToken),
    ]);

    // Auto-issue Appointment Certificate (idempotent — never duplicates)
    await issueCertificateRecord({
      ambassador,
      certificateType: 'appointment',
      issuedBy: admin.email || admin.uid,
      bearerToken,
    });

    // Auto-generate official Digital Ambassador ID Card & Appointment Letter (idempotent)
    const docBundle = await ensureAmbassadorDocuments({
      ambassador,
      actor: admin,
      issuedBy: admin.email || admin.uid,
      bearerToken,
      notifyOnInitial: true,
    });

    await appendAuditLog({
      action: 'application_approved',
      actor: admin,
      targetType: 'application',
      targetId: application.id,
      ambassadorDocId: ambassador.id,
      ambassadorId: ambassador.ambassadorId,
      summary: `Approved ${ambassador.name} as ${ambassador.ambassadorId} (code: ${ambassador.referralCode}) for cohort ${ambassador.cohortName}.`,
      reason: updatedApp.adminNote,
      bearerToken,
    });

    notifyAmbassador({
      userId: ambassador.userId,
      eventKey: `amb_app_approved_${application.id}`,
      title: `Welcome to ${settings.programName || 'VirIntern Student Ambassador Program 2027'}!`,
      message: `Your application is approved for the ${ambassador.cohortName} cohort. Ambassador ID: ${ambassador.ambassadorId} · Referral Code: ${ambassador.referralCode}. Your Digital ID Card and Appointment Letter are ready.`,
      type: 'status',
      link: '/ambassador',
    });

    const finalAmb = (await recomputeAmbassadorStats(ambassador.id, bearerToken)) || ambassador;

    return res.json({
      success: true,
      firestoreSynced: writeApp.ok && writeAmb.ok,
      storageWarning:
        writeApp.ok && writeAmb.ok ? undefined : writeAmb.error || writeApp.error,
      application: updatedApp,
      ambassador: finalAmb,
      idCard: docBundle.idCard,
      appointmentLetter: docBundle.appointmentLetter,
      documents: docBundle.documents,
    });
    }); // end withApprovalLock
  });

  const handleUpdateAmbassador = async (req: express.Request, res: express.Response) => {
    const adminCtx = await requireAdmin(req, res);
    if (!adminCtx) return;
    const { bearerToken } = adminCtx;

    await syncCollectionFromFirestore('ambassadors', ambassadorsStore, 'ambassadors.json', bearerToken);

    const requestedId = String(req.params.id || '').trim();
    const resolved = resolveAmbassadorByAnyId(requestedId);
    if (!resolved) {
      return res.status(404).json({
        error: `Ambassador not found for identifier "${requestedId}".`,
      });
    }
    const amb = resolved.ambassador;
    const body = req.body || {};

    const nextStatus =
      body.status === 'suspended' ? 'suspended' : body.status === 'active' ? 'active' : amb.status;

    let nextAmbId = amb.ambassadorId;
    if (typeof body.ambassadorId === 'string' && body.ambassadorId.trim()) {
      const candidate = body.ambassadorId.trim().toUpperCase();
      const conflict = Array.from(ambassadorsStore.values()).find(
        (a) => a.id !== amb.id && a.ambassadorId.toUpperCase() === candidate
      );
      if (conflict) {
        return res.status(409).json({ error: `Ambassador ID "${candidate}" is already in use.` });
      }
      nextAmbId = candidate;
    }

    let nextReferralCode = amb.referralCode;
    if (typeof body.referralCode === 'string' && body.referralCode.trim()) {
      const candidateCode = sanitizeReferralCode(body.referralCode);
      if (!candidateCode || candidateCode.length < 4) {
        return res.status(400).json({ error: 'Referral code must be at least 4 alphanumeric characters.' });
      }
      const conflict = findAmbassadorByCode(candidateCode, amb.id);
      if (conflict) {
        return res.status(409).json({ error: `Referral code "${candidateCode}" is already in use.` });
      }
      nextReferralCode = candidateCode;
    }

    let nextLinkedin = amb.linkedinUrl;
    if (typeof body.linkedinUrl === 'string') {
      const rawUrl = body.linkedinUrl.trim().slice(0, 300);
      if (rawUrl) {
        try {
          const parsed = new URL(rawUrl);
          if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
            return res.status(400).json({ error: 'LinkedIn URL must start with https:// or http://.' });
          }
        } catch {
          return res.status(400).json({ error: 'Please enter a valid LinkedIn URL.' });
        }
      }
      nextLinkedin = rawUrl;
    }

    const nextDesignation: AmbassadorDesignation =
      body.designation === 'Lead Campus Ambassador'
        ? 'Lead Campus Ambassador'
        : body.designation === 'Student Ambassador'
        ? 'Student Ambassador'
        : amb.designation || 'Student Ambassador';
    const designationChanged = nextDesignation !== (amb.designation || 'Student Ambassador');

    const allowedCompletion: AmbassadorCompletionStatus[] = [
      'in_progress',
      'eligible',
      'completed',
      'incomplete',
    ];
    const nextCompletion: AmbassadorCompletionStatus = allowedCompletion.includes(body.completionStatus)
      ? body.completionStatus
      : amb.completionStatus || 'in_progress';

    const statusAuditReason =
      typeof body.statusAuditReason === 'string' && body.statusAuditReason.trim()
        ? body.statusAuditReason.trim().slice(0, 300)
        : amb.statusAuditReason;

    const nowIso = new Date().toISOString();
    const updated: AmbassadorRecord = {
      ...amb,
      id: amb.id, // Never mutate stable document ID
      ambassadorId: nextAmbId,
      referralCode: nextReferralCode,
      status: nextStatus,
      statusAuditReason: nextStatus !== amb.status ? statusAuditReason : amb.statusAuditReason,
      cohortName:
        typeof body.cohortName === 'string' && body.cohortName.trim()
          ? body.cohortName.trim().slice(0, 100)
          : amb.cohortName || settings.cohortName,
      programStartDate:
        typeof body.programStartDate === 'string' && !Number.isNaN(Date.parse(body.programStartDate))
          ? body.programStartDate.slice(0, 10)
          : amb.programStartDate || settings.cohortStartDate,
      programEndDate:
        typeof body.programEndDate === 'string' && !Number.isNaN(Date.parse(body.programEndDate))
          ? body.programEndDate.slice(0, 10)
          : amb.programEndDate || settings.cohortEndDate,
      completionStatus: nextCompletion,
      designation: nextDesignation,
      designationAwardedBy: designationChanged ? adminCtx.user.email || adminCtx.user.uid : amb.designationAwardedBy,
      designationAwardedAt: designationChanged ? nowIso : amb.designationAwardedAt,
      designationNote:
        typeof body.designationNote === 'string'
          ? body.designationNote.trim().slice(0, 300)
          : amb.designationNote,
      name:
        typeof body.name === 'string' && body.name.trim().length >= 2
          ? body.name.trim().slice(0, 140)
          : amb.name,
      phone:
        typeof body.phone === 'string' && body.phone.trim()
          ? body.phone.trim().slice(0, 30)
          : amb.phone,
      college:
        typeof body.college === 'string' && body.college.trim().length >= 2
          ? body.college.trim().slice(0, 200)
          : amb.college,
      university:
        typeof body.university === 'string' && body.university.trim()
          ? body.university.trim().slice(0, 200)
          : amb.university,
      department:
        typeof body.department === 'string' && body.department.trim()
          ? body.department.trim().slice(0, 140)
          : amb.department,
      yearSemester:
        typeof body.yearSemester === 'string' && body.yearSemester.trim()
          ? body.yearSemester.trim().slice(0, 80)
          : amb.yearSemester,
      linkedinUrl: nextLinkedin,
      updatedAt: nowIso,
    };

    ambassadorsStore.set(amb.id, updated);
    deps.saveJsonFile('ambassadors.json', Object.fromEntries(ambassadorsStore));
    const writeRes = await mirror('ambassadors', amb.id, updated, bearerToken);
    await syncLeaderboardEntry(updated, bearerToken);
    await syncPublicVerificationRecord(
      updated,
      bearerToken,
      nextAmbId !== amb.ambassadorId ? amb.ambassadorId : undefined
    );
    await syncReferralCodeLookupRecord(
      updated,
      bearerToken,
      nextReferralCode !== amb.referralCode ? amb.referralCode : undefined
    );

    const changeNotes: string[] = [];
    if (nextStatus !== amb.status) changeNotes.push(`status: ${amb.status} → ${nextStatus}`);
    if (designationChanged) changeNotes.push(`designation: ${nextDesignation}`);
    if (nextAmbId !== amb.ambassadorId) changeNotes.push(`ID: ${amb.ambassadorId} → ${nextAmbId}`);
    if (nextReferralCode !== amb.referralCode) changeNotes.push(`code: ${amb.referralCode} → ${nextReferralCode}`);
    if (nextCompletion !== (amb.completionStatus || 'in_progress')) {
      changeNotes.push(`completion: ${nextCompletion}`);
    }

    await appendAuditLog({
      action:
        nextStatus !== amb.status
          ? nextStatus === 'suspended'
            ? 'ambassador_suspended'
            : 'ambassador_reactivated'
          : designationChanged
          ? 'designation_updated'
          : 'ambassador_updated',
      actor: adminCtx.user,
      targetType: 'ambassador',
      targetId: amb.id,
      ambassadorDocId: amb.id,
      ambassadorId: updated.ambassadorId,
      summary: `Updated ${updated.name} (${changeNotes.join(', ') || 'profile details'}).`,
      reason: statusAuditReason || updated.designationNote,
      bearerToken,
    });

    if (designationChanged && nextDesignation === 'Lead Campus Ambassador') {
      notifyAmbassador({
        userId: updated.userId,
        eventKey: `amb_lead_${updated.id}_${nowIso.slice(0, 10)}`,
        title: 'Promoted to Lead Campus Ambassador!',
        message: `Congratulations! VirIntern administrators have awarded you the Lead Campus Ambassador designation.`,
        type: 'reward',
        link: '/ambassador',
      });
    }
    if (nextAmbId !== amb.ambassadorId) {
      notifyAmbassador({
        userId: updated.userId,
        eventKey: `amb_id_changed_${updated.id}_${nextAmbId}`,
        title: 'Ambassador ID Updated',
        message: `Your official VirIntern Ambassador ID is now ${nextAmbId}.`,
        type: 'status',
        link: '/ambassador',
      });
    }
    if (nextReferralCode !== amb.referralCode) {
      notifyAmbassador({
        userId: updated.userId,
        eventKey: `amb_code_changed_${updated.id}_${nextReferralCode}`,
        title: 'Referral Code Updated',
        message: `Your unique VirIntern referral code is now ${nextReferralCode}.`,
        type: 'status',
        link: '/ambassador',
      });
    }

    // Keep linked application display codes consistent
    if (amb.applicationId && (nextAmbId !== amb.ambassadorId || nextReferralCode !== amb.referralCode)) {
      const linkedApp = applicationsStore.get(amb.applicationId);
      if (linkedApp) {
        const updatedApp: AmbassadorApplication = {
          ...linkedApp,
          assignedAmbassadorId: nextAmbId,
          assignedReferralCode: nextReferralCode,
          updatedAt: updated.updatedAt,
        };
        applicationsStore.set(linkedApp.id, updatedApp);
        deps.saveJsonFile('ambassador_applications.json', Object.fromEntries(applicationsStore));
        await mirror('ambassador_applications', linkedApp.id, updatedApp, bearerToken);
      }
    }

    return res.json({
      success: true,
      firestoreSynced: writeRes.ok,
      storageWarning: writeRes.ok ? undefined : writeRes.error,
      ambassador: { ...updated, wallet: getWalletForAmbassador(amb.id) },
    });
  };

  app.patch('/api/ambassador/admin/ambassadors/:id', handleUpdateAmbassador);
  app.patch('/api/ambassador/admin/ambassadors/:id/status', handleUpdateAmbassador);

  // Admin: Review Ambassador Activity Submission (idempotent point award)
  app.post('/api/ambassador/admin/activities/:id/review', async (req, res) => {
    const adminCtx = await requireAdmin(req, res);
    if (!adminCtx) return;
    const { user: admin, bearerToken } = adminCtx;

    await Promise.all([
      syncCollectionFromFirestore(
        'ambassador_activities',
        activitiesStore,
        'ambassador_activities.json',
        bearerToken
      ),
      syncCollectionFromFirestore('ambassadors', ambassadorsStore, 'ambassadors.json', bearerToken),
      syncCollectionFromFirestore('ambassador_points', pointsStore, 'ambassador_points.json', bearerToken),
      syncSettingsFromFirestore(bearerToken),
    ]);

    const actId = String(req.params.id || '').trim();
    const activity = activitiesStore.get(actId);
    if (!activity) return res.status(404).json({ error: 'Activity submission not found.' });

    const { decision, adminFeedback, pointsOverride } = req.body || {};
    const allowed: AmbassadorActivityStatus[] = ['approved', 'rejected', 'needs_info'];
    const nextStatus = allowed.includes(decision) ? (decision as AmbassadorActivityStatus) : null;
    if (!nextStatus) {
      return res.status(400).json({ error: 'Decision must be "approved", "rejected", or "needs_info".' });
    }

    const now = new Date().toISOString();
    const amb = ambassadorsStore.get(activity.ambassadorDocId);
    let pointsAwarded = activity.pointsAwarded || 0;
    let pointCreated = false;

    if (nextStatus === 'approved' && amb) {
      const defaultPts = getActivityPoints(activity.type, settings);
      const ptsToAward =
        pointsOverride !== undefined && pointsOverride !== ''
          ? Math.max(0, Math.min(200, Math.floor(Number(pointsOverride) || 0)))
          : defaultPts;
      const pointResult = await awardPointsIdempotent({
        ambassador: amb,
        pointKey: `act_${activity.id}`,
        actionType:
          activity.type === 'community_event'
            ? 'campus_event'
            : activity.type === 'feedback_report'
            ? 'feedback_report'
            : 'awareness_activity',
        points: ptsToAward,
        referenceId: activity.id,
        description: `Approved activity: ${activity.title}`,
        createdBy: admin.email || admin.uid,
        monthKey: activity.monthKey,
        bearerToken,
      });
      pointsAwarded = pointResult.entry.points;
      pointCreated = pointResult.created;
    } else if (nextStatus === 'rejected' && activity.status === 'approved' && activity.pointsAwarded > 0 && amb) {
      await awardPointsIdempotent({
        ambassador: amb,
        pointKey: `act_rev_${activity.id}`,
        actionType: 'reversal',
        points: -Math.abs(activity.pointsAwarded),
        referenceId: activity.id,
        description: `Reversed points for rejected activity: ${activity.title}`,
        createdBy: admin.email || admin.uid,
        monthKey: activity.monthKey,
        bearerToken,
        skipNotification: true,
      });
      pointsAwarded = 0;
    }

    const updated: AmbassadorActivityRecord = {
      ...activity,
      status: nextStatus,
      pointsAwarded,
      adminFeedback: String(adminFeedback || '').trim().slice(0, 600) || undefined,
      reviewedBy: admin.email || admin.uid,
      reviewedAt: now,
      updatedAt: now,
    };
    activitiesStore.set(activity.id, updated);
    deps.saveJsonFile('ambassador_activities.json', Object.fromEntries(activitiesStore));
    const writeRes = await mirror('ambassador_activities', activity.id, updated, bearerToken);

    await appendAuditLog({
      action: `activity_${nextStatus}`,
      actor: admin,
      targetType: 'activity',
      targetId: activity.id,
      ambassadorDocId: activity.ambassadorDocId,
      ambassadorId: activity.ambassadorId,
      summary: `Activity "${activity.title}" marked ${nextStatus} (${pointsAwarded} pts).`,
      reason: updated.adminFeedback,
      bearerToken,
    });

    notifyAmbassador({
      userId: activity.ambassadorUid,
      eventKey: `amb_act_${activity.id}_${nextStatus}`,
      title:
        nextStatus === 'approved'
          ? `Activity Approved (+${pointsAwarded} pts)`
          : nextStatus === 'needs_info'
          ? 'Activity Needs More Information'
          : 'Activity Submission Not Approved',
      message: `Your activity "${activity.title}" is now ${nextStatus.replace('_', ' ')}.${updated.adminFeedback ? ` Feedback: ${updated.adminFeedback}` : ''}`,
      type: 'status',
      link: '/ambassador',
    });

    const updatedAmb = amb ? await recomputeAmbassadorStats(amb.id, bearerToken) : null;
    return res.json({
      success: true,
      pointAwardedNow: pointCreated,
      firestoreSynced: writeRes.ok,
      storageWarning: writeRes.ok ? undefined : writeRes.error,
      activity: updated,
      ambassador: updatedAmb,
    });
  });

  // Admin: Manual performance point adjustment (audited)
  app.post('/api/ambassador/admin/ambassadors/:id/points', async (req, res) => {
    const adminCtx = await requireAdmin(req, res);
    if (!adminCtx) return;
    const { user: admin, bearerToken } = adminCtx;

    await Promise.all([
      syncCollectionFromFirestore('ambassadors', ambassadorsStore, 'ambassadors.json', bearerToken),
      syncCollectionFromFirestore('ambassador_points', pointsStore, 'ambassador_points.json', bearerToken),
    ]);

    const resolved = resolveAmbassadorByAnyId(String(req.params.id || ''));
    if (!resolved) return res.status(404).json({ error: 'Ambassador not found.' });
    const amb = resolved.ambassador;

    const { points, reason } = req.body || {};
    const delta = Math.round(Number(points) || 0);
    const cleanReason = String(reason || '').trim().slice(0, 300);
    if (delta === 0 || Math.abs(delta) > 500) {
      return res.status(400).json({ error: 'Points adjustment must be a non-zero integer between -500 and +500.' });
    }
    if (cleanReason.length < 5) {
      return res.status(400).json({ error: 'A clear reason (at least 5 characters) is required for manual point adjustments.' });
    }

    const pointKey = `manual_${amb.id}_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
    const { entry } = await awardPointsIdempotent({
      ambassador: amb,
      pointKey,
      actionType: delta > 0 ? 'manual_adjustment' : 'reversal',
      points: delta,
      referenceId: pointKey,
      description: `Admin adjustment: ${cleanReason}`,
      createdBy: admin.email || admin.uid,
      bearerToken,
    });

    await appendAuditLog({
      action: 'points_manual_adjustment',
      actor: admin,
      targetType: 'points',
      targetId: entry.id,
      ambassadorDocId: amb.id,
      ambassadorId: amb.ambassadorId,
      summary: `Adjusted points by ${delta > 0 ? `+${delta}` : delta} for ${amb.name}.`,
      reason: cleanReason,
      bearerToken,
    });

    const updatedAmb = await recomputeAmbassadorStats(amb.id, bearerToken);
    return res.status(201).json({
      success: true,
      entry,
      ambassador: updatedAmb,
    });
  });

  app.post('/api/ambassador/admin/referrals/:id/verify', async (req, res) => {
    const adminCtx = await requireAdmin(req, res);
    if (!adminCtx) return;
    const { user: admin, bearerToken } = adminCtx;

    await Promise.all([
      syncCollectionFromFirestore(
        'ambassador_referrals',
        referralsStore,
        'ambassador_referrals.json',
        bearerToken
      ),
      syncCollectionFromFirestore(
        'ambassador_commissions',
        commissionsStore,
        'ambassador_commissions.json',
        bearerToken
      ),
      syncCollectionFromFirestore('ambassadors', ambassadorsStore, 'ambassadors.json', bearerToken),
    ]);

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
          const wasAvailable = comm.status === 'available';
          const reversed: AmbassadorCommissionRecord = {
            ...comm,
            status: 'reversed',
            reversalReason: updated.fraudReason,
            reversedAt: now,
            updatedAt: now,
          };
          commissionsStore.set(comm.id, reversed);
          await mirror('ambassador_commissions', reversed.id, reversed, bearerToken);
          const amb = ambassadorsStore.get(comm.ambassadorDocId);
          if (amb) {
            await appendLedger({
              ambassador: amb,
              type: 'commission_reversed',
              amountInr: wasAvailable ? -comm.commissionAmountInr : 0,
              referenceId: comm.purchaseId,
              description: `Commission reversed due to fraud flag: ${updated.fraudReason}`,
              createdBy: admin.email || admin.uid,
              bearerToken,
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
    const writeRes = await mirror('ambassador_referrals', refId, updated, bearerToken);

    if (action === 'verify') {
      const amb = ambassadorsStore.get(referral.ambassadorDocId);
      const pts = Number(settings.pointsVerifiedRegistration ?? 5);
      if (amb && pts > 0) {
        await awardPointsIdempotent({
          ambassador: amb,
          pointKey: `reg_${referral.id}`,
          actionType: 'verified_registration',
          points: pts,
          referenceId: referral.id,
          description: `Verified student registration (${referral.referredEmailMasked || 'referred student'})`,
          createdBy: admin.email || admin.uid,
          bearerToken,
        });
      }
    }

    const updatedAmbassador = await recomputeAmbassadorStats(referral.ambassadorDocId, bearerToken);
    return res.json({
      success: true,
      firestoreSynced: writeRes.ok,
      storageWarning: writeRes.ok ? undefined : writeRes.error,
      referral: updated,
      ambassador: updatedAmbassador,
    });
  });

  // Admin: Mark referral milestone (profile complete or eligible project complete) — idempotent points
  app.post('/api/ambassador/admin/referrals/:id/milestone', async (req, res) => {
    const adminCtx = await requireAdmin(req, res);
    if (!adminCtx) return;
    const { user: admin, bearerToken } = adminCtx;

    await Promise.all([
      syncCollectionFromFirestore('ambassador_referrals', referralsStore, 'ambassador_referrals.json', bearerToken),
      syncCollectionFromFirestore('ambassadors', ambassadorsStore, 'ambassadors.json', bearerToken),
      syncCollectionFromFirestore('ambassador_points', pointsStore, 'ambassador_points.json', bearerToken),
    ]);

    const refId = String(req.params.id || '').trim();
    const referral = referralsStore.get(refId);
    if (!referral) return res.status(404).json({ error: 'Referral record not found.' });
    if (referral.status === 'flagged_fraud') {
      return res.status(400).json({ error: 'Flagged referrals cannot receive milestone points.' });
    }

    const { milestone } = req.body || {};
    if (milestone !== 'profile_complete' && milestone !== 'project_completed') {
      return res.status(400).json({ error: 'Milestone must be "profile_complete" or "project_completed".' });
    }

    const now = new Date().toISOString();
    const updated: AmbassadorReferralRecord = {
      ...referral,
      ...(milestone === 'profile_complete'
        ? { profileCompleted: true, profileCompletedAt: referral.profileCompletedAt || now }
        : { projectCompleted: true, projectCompletedAt: referral.projectCompletedAt || now }),
      updatedAt: now,
    };
    referralsStore.set(refId, updated);
    deps.saveJsonFile('ambassador_referrals.json', Object.fromEntries(referralsStore));
    await mirror('ambassador_referrals', refId, updated, bearerToken);

    const amb = ambassadorsStore.get(referral.ambassadorDocId);
    if (amb) {
      const pts =
        milestone === 'profile_complete'
          ? Number(settings.pointsProfileComplete ?? 5)
          : Number(settings.pointsEligibleProject ?? 10);
      if (pts > 0) {
        await awardPointsIdempotent({
          ambassador: amb,
          pointKey: `ms_${milestone}_${referral.id}`,
          actionType: milestone,
          points: pts,
          referenceId: referral.id,
          description:
            milestone === 'profile_complete'
              ? 'Referred student completed profile'
              : 'Referred student completed an eligible project task',
          createdBy: admin.email || admin.uid,
          bearerToken,
        });
      }
      await appendAuditLog({
        action: `referral_milestone_${milestone}`,
        actor: admin,
        targetType: 'referral',
        targetId: referral.id,
        ambassadorDocId: amb.id,
        ambassadorId: amb.ambassadorId,
        summary: `Recorded ${milestone.replace('_', ' ')} for referral ${referral.id}.`,
        bearerToken,
      });
    }

    const updatedAmb = await recomputeAmbassadorStats(referral.ambassadorDocId, bearerToken);
    return res.json({ success: true, referral: updated, ambassador: updatedAmb });
  });

  app.post('/api/ambassador/admin/commissions/:id/action', async (req, res) => {
    const adminCtx = await requireAdmin(req, res);
    if (!adminCtx) return;
    const { user: admin, bearerToken } = adminCtx;

    await Promise.all([
      syncCollectionFromFirestore(
        'ambassador_commissions',
        commissionsStore,
        'ambassador_commissions.json',
        bearerToken
      ),
      syncCollectionFromFirestore('ambassadors', ambassadorsStore, 'ambassadors.json', bearerToken),
    ]);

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
          bearerToken,
        });
      }
    } else if (action === 'hold' && comm.status === 'available') {
      updated.status = 'pending';
      commissionsStore.set(commId, updated);
      if (amb) {
        await appendLedger({
          ambassador: amb,
          type: 'commission_pending',
          amountInr: -comm.commissionAmountInr,
          referenceId: comm.purchaseId,
          description: `Admin placed available commission on hold for order ${comm.purchaseId}.`,
          createdBy: admin.email || admin.uid,
          bearerToken,
        });
      }
    } else if (action === 'reverse' && comm.status !== 'reversed') {
      const wasAvailable = comm.status === 'available';
      updated.status = 'reversed';
      updated.reversalReason = String(reason || 'Reversed by administrator').slice(0, 300);
      updated.reversedAt = now;
      commissionsStore.set(commId, updated);
      if (amb) {
        await appendLedger({
          ambassador: amb,
          type: 'commission_reversed',
          amountInr: wasAvailable ? -comm.commissionAmountInr : 0,
          referenceId: comm.purchaseId,
          description: `Commission reversed (${updated.reversalReason}) for order ${comm.purchaseId}.`,
          createdBy: admin.email || admin.uid,
          bearerToken,
        });
      }
    } else {
      return res.status(400).json({ error: 'Invalid commission action for current status.' });
    }

    deps.saveJsonFile('ambassador_commissions.json', Object.fromEntries(commissionsStore));
    const writeRes = await mirror('ambassador_commissions', commId, updated, bearerToken);
    const updatedAmb = await recomputeAmbassadorStats(comm.ambassadorDocId, bearerToken);
    return res.json({
      success: true,
      firestoreSynced: writeRes.ok,
      storageWarning: writeRes.ok ? undefined : writeRes.error,
      commission: updated,
      ambassador: updatedAmb,
    });
  });

  app.post('/api/ambassador/admin/withdrawals/:id/review', async (req, res) => {
    const adminCtx = await requireAdmin(req, res);
    if (!adminCtx) return;
    const { user: admin, bearerToken } = adminCtx;

    await Promise.all([
      syncCollectionFromFirestore(
        'ambassador_withdrawals',
        withdrawalsStore,
        'ambassador_withdrawals.json',
        bearerToken
      ),
      syncCollectionFromFirestore(
        'ambassador_commissions',
        commissionsStore,
        'ambassador_commissions.json',
        bearerToken
      ),
      syncCollectionFromFirestore(
        'ambassador_rewards',
        rewardsStore,
        'ambassador_rewards.json',
        bearerToken
      ),
      syncCollectionFromFirestore('ambassadors', ambassadorsStore, 'ambassadors.json', bearerToken),
    ]);

    const wdId = String(req.params.id || '').trim();
    const wd = withdrawalsStore.get(wdId);
    if (!wd) return res.status(404).json({ error: 'Withdrawal request not found.' });

    const { action, adminNote, transactionReference } = req.body || {};
    const now = new Date().toISOString();
    await releaseMaturedCommissions(wd.ambassadorDocId, bearerToken);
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
          bearerToken,
        });
      }
    } else if (action === 'mark_paid') {
      if (wd.status !== 'approved' && wd.status !== 'pending') {
        return res
          .status(400)
          .json({ error: 'Only pending or approved requests can be marked paid.' });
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
          bearerToken,
        });
      }
    } else {
      return res.status(400).json({ error: 'Action must be "approve", "reject", or "mark_paid".' });
    }

    deps.saveJsonFile('ambassador_withdrawals.json', Object.fromEntries(withdrawalsStore));
    const writeRes = await mirror('ambassador_withdrawals', wdId, updated, bearerToken);
    await appendAuditLog({
      action: `withdrawal_${updated.status}`,
      actor: admin,
      targetType: 'withdrawal',
      targetId: wdId,
      ambassadorDocId: wd.ambassadorDocId,
      ambassadorId: wd.ambassadorId,
      summary: `Withdrawal ₹${wd.amountInr} marked ${updated.status}${updated.transactionReference ? ` (UTR: ${updated.transactionReference})` : ''}.`,
      reason: updated.adminNote,
      bearerToken,
    });
    notifyAmbassador({
      userId: wd.ambassadorUid,
      eventKey: `amb_wd_${wdId}_${updated.status}`,
      title: `Withdrawal ${updated.status === 'paid' ? 'Paid' : updated.status.charAt(0).toUpperCase() + updated.status.slice(1)}`,
      message: `Your withdrawal request of ₹${wd.amountInr} is now ${updated.status}.${updated.transactionReference ? ` Ref/UTR: ${updated.transactionReference}.` : updated.adminNote ? ` Note: ${updated.adminNote}` : ''}`,
      type: 'payment',
      link: '/ambassador',
    });
    const updatedAmb = await recomputeAmbassadorStats(wd.ambassadorDocId, bearerToken);
    return res.json({
      success: true,
      firestoreSynced: writeRes.ok,
      storageWarning: writeRes.ok ? undefined : writeRes.error,
      withdrawal: updated,
      ambassador: updatedAmb,
    });
  });

  app.post('/api/ambassador/admin/competitions', async (req, res) => {
    const adminCtx = await requireAdmin(req, res);
    if (!adminCtx) return;
    const { bearerToken } = adminCtx;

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
      payoutTimeline: String(body.payoutTimeline || '').trim().slice(0, 200),
      approvedForDisplay: body.approvedForDisplay === undefined ? true : Boolean(body.approvedForDisplay),
      status: body.status === 'draft' || body.status === 'completed' ? body.status : 'active',
      createdAt: now,
      updatedAt: now,
    };
    competitionsStore.set(id, record);
    deps.saveJsonFile('ambassador_competitions.json', Object.fromEntries(competitionsStore));
    const writeRes = await mirror('ambassador_competitions', id, record, bearerToken);
    return res.status(201).json({
      success: true,
      firestoreSynced: writeRes.ok,
      storageWarning: writeRes.ok ? undefined : writeRes.error,
      competition: record,
    });
  });

  app.patch('/api/ambassador/admin/competitions/:id', async (req, res) => {
    const adminCtx = await requireAdmin(req, res);
    if (!adminCtx) return;
    const { bearerToken } = adminCtx;

    const id = String(req.params.id || '').trim();
    const existing = competitionsStore.get(id);
    if (!existing) return res.status(404).json({ error: 'Competition not found.' });
    const body = req.body || {};
    const updated: AmbassadorCompetition = {
      ...existing,
      title:
        typeof body.title === 'string' && body.title.trim()
          ? body.title.trim().slice(0, 140)
          : existing.title,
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
      payoutTimeline:
        typeof body.payoutTimeline === 'string'
          ? body.payoutTimeline.trim().slice(0, 200)
          : existing.payoutTimeline,
      approvedForDisplay:
        body.approvedForDisplay !== undefined
          ? Boolean(body.approvedForDisplay)
          : existing.approvedForDisplay,
      status:
        body.status === 'draft' || body.status === 'active' || body.status === 'completed'
          ? body.status
          : existing.status,
      updatedAt: new Date().toISOString(),
    };
    competitionsStore.set(id, updated);
    deps.saveJsonFile('ambassador_competitions.json', Object.fromEntries(competitionsStore));
    const writeRes = await mirror('ambassador_competitions', id, updated, bearerToken);
    return res.json({
      success: true,
      firestoreSynced: writeRes.ok,
      storageWarning: writeRes.ok ? undefined : writeRes.error,
      competition: updated,
    });
  });

  app.post('/api/ambassador/admin/rewards/award', async (req, res) => {
    const adminCtx = await requireAdmin(req, res);
    if (!adminCtx) return;
    const { user: admin, bearerToken } = adminCtx;

    await syncCollectionFromFirestore('ambassadors', ambassadorsStore, 'ambassadors.json', bearerToken);

    const body = req.body || {};
    const resolved = resolveAmbassadorByAnyId(String(body.ambassadorDocId || body.ambassadorId || ''));
    if (!resolved) return res.status(404).json({ error: 'Ambassador not found.' });
    const amb = resolved.ambassador;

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
    const writeRes = await mirror('ambassador_rewards', id, award, bearerToken);

    if (type === 'cash_prize' && amountInr > 0) {
      await appendLedger({
        ambassador: amb,
        type: 'prize_awarded',
        amountInr,
        referenceId: id,
        description: `Performance cash prize awarded: ${title}`,
        createdBy: admin.email || admin.uid,
        bearerToken,
      });
    }

    const updatedAmb = await recomputeAmbassadorStats(amb.id, bearerToken);
    return res.status(201).json({
      success: true,
      firestoreSynced: writeRes.ok,
      storageWarning: writeRes.ok ? undefined : writeRes.error,
      reward: award,
      ambassador: updatedAmb,
    });
  });

  app.post('/api/ambassador/admin/ambassadors/:id/certificate', async (req, res) => {
    const adminCtx = await requireAdmin(req, res);
    if (!adminCtx) return;
    const { user: admin, bearerToken } = adminCtx;

    await Promise.all([
      syncCollectionFromFirestore('ambassadors', ambassadorsStore, 'ambassadors.json', bearerToken),
      syncCollectionFromFirestore(
        'ambassador_certificates',
        certificatesStore,
        'ambassador_certificates.json',
        bearerToken
      ),
    ]);

    const id = String(req.params.id || '').trim();
    const resolved = resolveAmbassadorByAnyId(id);
    if (!resolved) return res.status(404).json({ error: `Ambassador not found for identifier "${id}".` });
    const amb = resolved.ambassador;

    const { action, reason, certificateType, certificateId: targetCertId } = req.body || {};
    const now = new Date().toISOString();

    if (action === 'revoke') {
      const serialToRevoke = String(targetCertId || amb.certificateId || '').trim().toUpperCase();
      if (!serialToRevoke) return res.status(400).json({ error: 'No certificate specified to revoke.' });
      const certKey = Array.from(certificatesStore.values()).find(
        (c) => c.certificateId.toUpperCase() === serialToRevoke
      );
      if (!certKey) return res.status(404).json({ error: `Certificate "${serialToRevoke}" not found.` });
      const revoked: AmbassadorCertificate = {
        ...certKey,
        status: 'revoked',
        revokedReason: String(reason || 'Revoked by administrator').slice(0, 300),
        updatedAt: now,
      };
      certificatesStore.set(certKey.id, revoked);
      deps.saveJsonFile('ambassador_certificates.json', Object.fromEntries(certificatesStore));
      await mirror('ambassador_certificates', certKey.id, revoked, bearerToken);
      await appendAuditLog({
        action: 'certificate_revoked',
        actor: admin,
        targetType: 'certificate',
        targetId: certKey.certificateId,
        ambassadorDocId: amb.id,
        ambassadorId: amb.ambassadorId,
        summary: `Revoked certificate ${certKey.certificateId} (${certKey.certificateType || 'appointment'}).`,
        reason: revoked.revokedReason,
        bearerToken,
      });
      return res.json({ success: true, revoked: true, certificate: revoked, ambassador: amb });
    }

    const allowedCertTypes: AmbassadorCertificateType[] = [
      'appointment',
      'outstanding',
      'star',
      'completion',
      'lead',
    ];
    const resolvedType: AmbassadorCertificateType = allowedCertTypes.includes(certificateType)
      ? certificateType
      : 'completion';

    const { certificate, created, writeOk } = await issueCertificateRecord({
      ambassador: amb,
      certificateType: resolvedType,
      issuedBy: admin.email || admin.uid,
      bearerToken,
    });

    if (created) {
      await appendAuditLog({
        action: 'certificate_issued',
        actor: admin,
        targetType: 'certificate',
        targetId: certificate.certificateId,
        ambassadorDocId: amb.id,
        ambassadorId: amb.ambassadorId,
        summary: `Issued ${CERTIFICATE_TYPE_META[resolvedType].title} (${certificate.certificateId}) to ${amb.name}.`,
        bearerToken,
      });
    }

    await recomputeAmbassadorStats(amb.id, bearerToken);

    return res.json({
      success: true,
      alreadyIssued: !created,
      firestoreSynced: writeOk,
      certificate,
      ambassador: ambassadorsStore.get(amb.id),
    });
  });

  // Admin: Regenerate or Reissue official Digital ID Card / Appointment Letter
  app.post('/api/ambassador/admin/ambassadors/:id/documents/regenerate', async (req, res) => {
    const adminCtx = await requireAdmin(req, res);
    if (!adminCtx) return;
    const { user: admin, bearerToken } = adminCtx;

    await Promise.all([
      syncCollectionFromFirestore('ambassadors', ambassadorsStore, 'ambassadors.json', bearerToken),
      syncCollectionFromFirestore(
        'ambassador_documents',
        documentsStore,
        'ambassador_documents.json',
        bearerToken
      ),
      syncSettingsFromFirestore(bearerToken),
    ]);

    const requestedId = String(req.params.id || '').trim();
    const resolved = resolveAmbassadorByAnyId(requestedId);
    if (!resolved) {
      return res.status(404).json({ error: `Ambassador not found for "${requestedId}".` });
    }
    const amb = resolved.ambassador;

    const { type, reason, action } = req.body || {};
    const targetTypes: AmbassadorDocumentType[] =
      type === 'id_card'
        ? ['id_card']
        : type === 'appointment_letter'
        ? ['appointment_letter']
        : ['id_card', 'appointment_letter'];
    const resolvedAction = action === 'reissue' ? 'reissue' : 'regenerate';

    const result = await ensureAmbassadorDocuments({
      ambassador: amb,
      actor: admin,
      issuedBy: admin.email || admin.uid,
      bearerToken,
      types: targetTypes,
      forceRegenerate: true,
      action: resolvedAction,
      reason: String(reason || '').trim().slice(0, 300) || undefined,
    });

    return res.json({
      success: true,
      idCard: result.idCard,
      appointmentLetter: result.appointmentLetter,
      documents: result.documents,
      verificationStatus: computeIdVerificationStatus(amb, result.idCard),
    });
  });

  // Admin: Revoke Digital ID Card / Appointment Letter (mandatory reason)
  app.post('/api/ambassador/admin/ambassadors/:id/documents/revoke', async (req, res) => {
    const adminCtx = await requireAdmin(req, res);
    if (!adminCtx) return;
    const { user: admin, bearerToken } = adminCtx;

    await Promise.all([
      syncCollectionFromFirestore('ambassadors', ambassadorsStore, 'ambassadors.json', bearerToken),
      syncCollectionFromFirestore(
        'ambassador_documents',
        documentsStore,
        'ambassador_documents.json',
        bearerToken
      ),
    ]);

    const requestedId = String(req.params.id || '').trim();
    const resolved = resolveAmbassadorByAnyId(requestedId);
    if (!resolved) {
      return res.status(404).json({ error: `Ambassador not found for "${requestedId}".` });
    }
    const amb = resolved.ambassador;

    const { type, documentId, reason } = req.body || {};
    const cleanReason = String(reason || '').trim().slice(0, 300);
    if (cleanReason.length < 4) {
      return res.status(400).json({
        error: 'A revocation reason (at least 4 characters) is required.',
      });
    }

    const now = new Date().toISOString();
    const writes: Array<Promise<FirestoreOpResult>> = [];
    const revokedDocs: AmbassadorDocumentRecord[] = [];

    const toRevoke = Array.from(documentsStore.values()).filter((d) => {
      if (d.ambassadorDocId !== amb.id) return false;
      if (d.status !== 'active') return false;
      if (documentId) return d.id === documentId || d.serialNumber === documentId;
      if (type === 'id_card') return d.type === 'id_card';
      if (type === 'appointment_letter') return d.type === 'appointment_letter';
      return true;
    });

    if (toRevoke.length === 0) {
      return res.status(404).json({ error: 'No active matching document found to revoke.' });
    }

    for (const doc of toRevoke) {
      const revoked: AmbassadorDocumentRecord = {
        ...doc,
        status: 'revoked',
        revokedAt: now,
        revokedBy: admin.email || admin.uid,
        revokedReason: cleanReason,
        updatedAt: now,
      };
      documentsStore.set(doc.id, revoked);
      writes.push(mirror('ambassador_documents', doc.id, revoked, bearerToken));
      revokedDocs.push(revoked);

      const label =
        doc.type === 'id_card' ? 'Digital Ambassador ID Card' : 'Official Appointment Letter';
      await appendAuditLog({
        action: 'document_revoked',
        actor: admin,
        targetType: 'document',
        targetId: doc.serialNumber,
        ambassadorDocId: amb.id,
        ambassadorId: amb.ambassadorId,
        summary: `Revoked ${label} (${doc.serialNumber}) for ${amb.name} (${amb.ambassadorId}).`,
        reason: cleanReason,
        bearerToken,
      });
    }

    deps.saveJsonFile('ambassador_documents.json', Object.fromEntries(documentsStore));
    await Promise.all(writes);
    await syncPublicVerificationRecord(amb, bearerToken);

    const bundle = getDocumentsForAmbassador(amb.id);
    notifyAmbassador({
      userId: amb.userId,
      eventKey: `amb_doc_revoked_${amb.id}_${Date.now().toString(36)}`,
      title: 'Official Ambassador Document Revoked',
      message: `Your VirIntern Ambassador document(s) for ${amb.ambassadorId} were revoked. Reason: ${cleanReason}.`,
      type: 'status',
      link: '/ambassador',
    });

    return res.json({
      success: true,
      revokedCount: revokedDocs.length,
      idCard: bundle.idCard,
      appointmentLetter: bundle.appointmentLetter,
      documents: bundle.documents,
      verificationStatus: computeIdVerificationStatus(amb, bundle.idCard),
    });
  });

  // Admin: One-step revoke ambassador appointment (suspends profile, revokes active documents & flips public QR to REVOKED)
  app.post('/api/ambassador/admin/ambassadors/:id/revoke', async (req, res) => {
    const adminCtx = await requireAdmin(req, res);
    if (!adminCtx) return;
    const { user: admin, bearerToken } = adminCtx;

    await Promise.all([
      syncCollectionFromFirestore('ambassadors', ambassadorsStore, 'ambassadors.json', bearerToken),
      syncCollectionFromFirestore(
        'ambassador_documents',
        documentsStore,
        'ambassador_documents.json',
        bearerToken
      ),
    ]);

    const requestedId = String(req.params.id || '').trim();
    const resolved = resolveAmbassadorByAnyId(requestedId);
    if (!resolved) {
      return res.status(404).json({ error: `Ambassador not found for "${requestedId}".` });
    }
    const amb = resolved.ambassador;
    const cleanReason =
      String(req.body?.reason || '').trim().slice(0, 300) ||
      'Appointment revoked by VirIntern administrator.';
    const now = new Date().toISOString();

    const updatedAmb: AmbassadorRecord = {
      ...amb,
      status: 'suspended',
      statusAuditReason: cleanReason,
      updatedAt: now,
    };
    ambassadorsStore.set(amb.id, updatedAmb);
    deps.saveJsonFile('ambassadors.json', Object.fromEntries(ambassadorsStore));

    const writes: Array<Promise<FirestoreOpResult>> = [
      mirror('ambassadors', amb.id, updatedAmb, bearerToken),
    ];

    const activeDocs = Array.from(documentsStore.values()).filter(
      (d) => d.ambassadorDocId === amb.id && d.status === 'active'
    );
    for (const doc of activeDocs) {
      const revoked: AmbassadorDocumentRecord = {
        ...doc,
        status: 'revoked',
        revokedAt: now,
        revokedBy: admin.email || admin.uid,
        revokedReason: cleanReason,
        updatedAt: now,
      };
      documentsStore.set(doc.id, revoked);
      writes.push(mirror('ambassador_documents', doc.id, revoked, bearerToken));
    }

    if (activeDocs.length > 0) {
      deps.saveJsonFile('ambassador_documents.json', Object.fromEntries(documentsStore));
    }
    await Promise.all(writes);
    await syncLeaderboardEntry(updatedAmb, bearerToken);
    const pubSync = await syncPublicVerificationRecord(updatedAmb, bearerToken);

    await appendAuditLog({
      action: 'document_revoked',
      actor: admin,
      targetType: 'ambassador',
      targetId: amb.ambassadorId,
      ambassadorDocId: amb.id,
      ambassadorId: amb.ambassadorId,
      summary: `Revoked Student Ambassador appointment for ${amb.name} (${amb.ambassadorId}) and invalidated ${activeDocs.length} active document(s).`,
      reason: cleanReason,
      bearerToken,
    });

    notifyAmbassador({
      userId: amb.userId,
      eventKey: `amb_appt_revoked_${amb.id}_${Date.now().toString(36)}`,
      title: 'Student Ambassador Appointment Revoked',
      message: `Your VirIntern Student Ambassador appointment (${amb.ambassadorId}) has been revoked. Reason: ${cleanReason}.`,
      type: 'status',
      link: '/ambassador',
    });

    const bundle = getDocumentsForAmbassador(amb.id);
    return res.json({
      success: true,
      firestoreSynced: pubSync.ok,
      storageWarning: pubSync.ok ? undefined : pubSync.error,
      ambassador: updatedAmb,
      revokedDocumentsCount: activeDocs.length,
      idCard: bundle.idCard,
      appointmentLetter: bundle.appointmentLetter,
      documents: bundle.documents,
      verificationStatus: computeIdVerificationStatus(updatedAmb, bundle.idCard),
    });
  });

  app.put('/api/ambassador/admin/settings', async (req, res) => {
    const adminCtx = await requireAdmin(req, res);
    if (!adminCtx) return;
    const { user: admin, bearerToken } = adminCtx;

    const body = req.body || {};
    settings = normalizeSettings({
      ...settings,
      ...body,
      updatedAt: new Date().toISOString(),
    });
    deps.saveJsonFile('ambassador_settings.json', settings);
    const writeRes = await mirror('ambassador_settings', 'default', settings, bearerToken);
    await appendAuditLog({
      action: 'settings_updated',
      actor: admin,
      targetType: 'settings',
      targetId: 'default',
      summary: `Updated program settings (${settings.programName} · ${settings.cohortName} · ${settings.commissionPercent}% comm · min ₹${settings.minWithdrawalInr}).`,
      bearerToken,
    });

    for (const ambId of ambassadorsStore.keys()) {
      await recomputeAmbassadorStats(ambId, bearerToken);
    }

    return res.json({
      success: true,
      firestoreSynced: writeRes.ok,
      storageWarning: writeRes.ok ? undefined : writeRes.error,
      settings,
    });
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
    if (cleanPurchaseAmount <= 0 || !purchaseId || !userId) return null;

    if (deps.firestoreAdapter.isConfigured()) {
      await Promise.all([
        syncCollectionFromFirestore(
          'ambassador_referrals',
          referralsStore,
          'ambassador_referrals.json'
        ),
        syncCollectionFromFirestore('ambassadors', ambassadorsStore, 'ambassadors.json'),
        syncCollectionFromFirestore(
          'ambassador_commissions',
          commissionsStore,
          'ambassador_commissions.json'
        ),
        syncSettingsFromFirestore(),
      ]);
    }

    const referral = Array.from(referralsStore.values()).find(
      (r) => r.referredUserId === userId && r.status !== 'flagged_fraud'
    );
    if (!referral) return null;

    const resolvedAmb = resolveAmbassadorByAnyId(referral.ambassadorDocId || referral.ambassadorId);
    const amb = resolvedAmb?.ambassador;
    if (!amb || amb.status !== 'active') return null;

    // Self-referral protection at conversion time too
    if (
      (amb.userId && amb.userId === userId) ||
      (amb.email &&
        referral.referredEmail &&
        amb.email.toLowerCase() === referral.referredEmail.toLowerCase())
    ) {
      return null;
    }

    // Strict idempotency against duplicate Razorpay verify/webhook events
    const commId = `comm_${sanitizeDocId(purchaseId, 'pur')}`;
    const existingComm =
      commissionsStore.get(commId) ||
      Array.from(commissionsStore.values()).find(
        (c) =>
          c.purchaseId === purchaseId ||
          (razorpayPaymentId && c.razorpayPaymentId === razorpayPaymentId)
      );
    if (existingComm) {
      return referral;
    }

    const commissionPercent = Math.min(50, Math.max(0, Number(settings.commissionPercent) || 0));
    const commissionAmountInr = computePurchaseCommission(cleanPurchaseAmount, commissionPercent);
    if (commissionAmountInr <= 0) return referral;

    const now = new Date().toISOString();
    const holdDays = Math.max(0, Number(settings.commissionHoldDays) || 0);
    const releaseAt =
      holdDays > 0
        ? new Date(Date.now() + holdDays * 24 * 60 * 60 * 1000).toISOString()
        : undefined;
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

    notifyAmbassador({
      userId: amb.userId,
      eventKey: `amb_comm_${commId}`,
      title: `Commission Credited: ₹${commissionAmountInr}`,
      message: `You earned ₹${commissionAmountInr} (${commissionPercent}%) on a verified ${source.toUpperCase()} order (${status === 'pending' ? 'pending release' : 'available in wallet'}).`,
      type: 'payment',
      link: '/ambassador',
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

    if (deps.firestoreAdapter.isConfigured()) {
      await Promise.all([
        syncCollectionFromFirestore(
          'ambassador_commissions',
          commissionsStore,
          'ambassador_commissions.json'
        ),
        syncCollectionFromFirestore(
          'ambassador_referrals',
          referralsStore,
          'ambassador_referrals.json'
        ),
        syncCollectionFromFirestore('ambassadors', ambassadorsStore, 'ambassadors.json'),
      ]);
    }

    const now = new Date().toISOString();
    const reversalReason = reason
      ? String(reason).slice(0, 260)
      : 'Refunded / cancelled / disputed order';

    const comm = Array.from(commissionsStore.values()).find(
      (c) => c.purchaseId === cleanPurchaseId
    );
    if (comm && comm.status !== 'reversed') {
      const wasAvailable = comm.status === 'available';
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
          amountInr: wasAvailable ? -comm.commissionAmountInr : 0,
          referenceId: cleanPurchaseId,
          description: `Commission reversed for ${cleanPurchaseId}: ${reversalReason}`,
          createdBy: 'razorpay_webhook',
        });
        await recomputeAmbassadorStats(amb.id);
      }
    }

    const referral = Array.from(referralsStore.values()).find(
      (r) => r.purchaseId === cleanPurchaseId || (comm?.referralId && r.id === comm.referralId)
    );
    if (!referral) return null;

    // Keep referral as 'converted' if the student still has another active non-reversed purchase commission
    const hasOtherActiveComm = Array.from(commissionsStore.values()).some(
      (c) => c.referralId === referral.id && c.status !== 'reversed'
    );

    const updatedRef: AmbassadorReferralRecord = hasOtherActiveComm
      ? { ...referral, updatedAt: now }
      : {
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
