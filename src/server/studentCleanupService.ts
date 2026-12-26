import fs from 'node:fs';
import path from 'node:path';
import {
  applicationDefault,
  cert,
  getApps,
  initializeApp,
  type App,
  type ServiceAccount,
} from 'firebase-admin/app';
import { getAuth, type Auth, type UserRecord } from 'firebase-admin/auth';
import {
  getFirestore,
  type DocumentReference,
  type Firestore,
} from 'firebase-admin/firestore';

export const STUDENT_CLEANUP_PROJECT_ID = 'virintern-a327c';
export const STUDENT_CLEANUP_CONFIRMATION_PHRASE = 'DELETE_ALL_STUDENTS_VIRINTERN_A327C';

const ADMIN_APP_NAME = 'virintern-admin-cleanup';
const FIRESTORE_BATCH_LIMIT = 400;
const AUTH_PAGE_SIZE = 1000;
const AUTH_DELETE_CHUNK_SIZE = 1000;

const PROTECTED_ROLES = new Set([
  'admin',
  'super_admin',
  'ceo',
  'team',
  'staff',
  'recruiter',
  'company',
  'hr',
  'mentor',
]);

export const PRESERVED_COLLECTIONS = [
  'adminUsers',
  'companies',
  'opportunities',
  'domains',
  'projects',
  'tasks',
  'packages',
  'packageBenefits',
  'paidProducts',
  'offers',
  'settings',
  'resources',
  'interviewQuestions',
  'documentTemplates',
  'auditLogs',
  'emailLogs',
  'veieAuditLogs',
  'veieAssessments_private',
  'veieHiddenCommitments',
  'veieKeyring',
  'razorpayWebhookEvents',
  'purchases (financial ledger preserved intact)',
] as const;

export const STUDENT_SCOPED_COLLECTIONS = [
  'users',
  'e_agreements',
  'internships',
  'assignments',
  'capstones',
  'submissions',
  'evaluations',
  'leaderboard',
  'certificates',
  'issuedDocuments',
  'publicVerifications',
  'notifications',
  'applications',
  'shortlists',
  'shortlistNotes',
  'referrals',
  'productReviews',
  'veieCredentials',
  'veieEvidenceBundles',
  'veiePublicVerifications',
] as const;

export type AdminCredentialMode =
  | 'service_account_env'
  | 'service_account_file'
  | 'application_default_credentials';

export interface AdminContext {
  app: App;
  auth: Auth;
  db: Firestore;
  projectId: string;
  databaseId: string;
  credentialMode: AdminCredentialMode;
}

export interface StudentCleanupOptions {
  includeOrphans?: boolean;
  revokeCareerKitAccess?: boolean;
  bootstrapAdminUids?: readonly string[];
  databaseId?: string;
}

export interface StudentCleanupScanResult {
  projectId: string;
  databaseId: string;
  credentialMode: AdminCredentialMode;
  generatedAt: string;
  includeOrphans: boolean;
  revokeCareerKitAccess: boolean;
  authUsersTotal: number;
  protectedAccountsCount: number;
  studentAuthAccountsToDelete: number;
  studentProfilesToDelete: number;
  unknownRoleAuthAccountsSkipped: number;
  unknownRoleUserDocsSkipped: number;
  collections: Record<string, number>;
  careerKitPurchasesMatched: number;
  careerKitPurchasesToRevoke: number;
  careerKitPurchasesAction:
    | 'preserved_intact'
    | 'revoke_access_only_preserve_transaction_record';
  totalFirestoreDocsToDelete: number;
  preservedCollections: readonly string[];
}

export interface StudentCleanupExecutionResult {
  status: 'completed' | 'completed_with_errors';
  projectId: string;
  databaseId: string;
  credentialMode: AdminCredentialMode;
  executedAt: string;
  executedByUid: string;
  executedByEmail: string;
  dryRunBeforeDeletion: StudentCleanupScanResult;
  deleted: {
    authStudentAccounts: number;
    authDeleteFailures: number;
    authDeleteErrorsSample: string[];
    firestoreDocs: number;
    careerKitPurchasesRevoked: number;
    deletedStudentUidCount: number;
  };
  verification: {
    verifiedAt: string;
    remainingAuthUsersTotal: number;
    remainingStudentAuthAccounts: number;
    remainingStudentProfiles: number;
    remainingProtectedAccountsCount: number;
    remainingAdminUsersDocs: number;
    remainingCompaniesDocs: number;
    remainingOpportunitiesDocs: number;
    zeroStudentsConfirmed: boolean;
  };
  deletedStudentUids: string[];
}

export class AdminSdkConfigError extends Error {
  statusCode: number;
  code: string;

  constructor(message: string, statusCode = 503, code = 'ADMIN_SDK_UNAVAILABLE') {
    super(message);
    this.name = 'AdminSdkConfigError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

let cachedContext: AdminContext | null = null;

function normalizeRole(value: unknown): string {
  return String(value || '').trim().toLowerCase();
}

function isProtectedCustomClaims(claims: Record<string, unknown> | undefined): boolean {
  if (!claims || typeof claims !== 'object') return false;
  if (claims.admin === true || claims.superAdmin === true) return true;
  return PROTECTED_ROLES.has(normalizeRole(claims.role));
}

function isCareerKitPurchaseDoc(data: Record<string, unknown>): boolean {
  if (!data || typeof data !== 'object') return false;
  if (data.catalogScopeSnapshot === 'career_kit') return true;
  const hay = `${data.productId || ''} ${data.productName || ''} ${data.productCategory || ''}`.toLowerCase();
  return hay.includes('career kit') || hay.includes('career_kit') || hay.includes('career-kit');
}

function resolveDatabaseId(explicit?: string): string {
  const raw = (explicit ?? process.env.VITE_FIREBASE_DATABASE_ID ?? '(default)').trim();
  return raw || '(default)';
}

function parseAndValidateServiceAccountJson(raw: string, sourceLabel: string): ServiceAccount & { project_id?: string } {
  let parsed: any;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new AdminSdkConfigError(
      `Invalid JSON in ${sourceLabel}. Unable to initialize Firebase Admin SDK.`,
      503,
      'INVALID_SERVICE_ACCOUNT_JSON'
    );
  }
  const projectId = String(parsed?.project_id || '').trim();
  if (!projectId) {
    throw new AdminSdkConfigError(
      `${sourceLabel} is missing "project_id". Refusing to initialize Firebase Admin SDK.`,
      503,
      'MISSING_PROJECT_ID'
    );
  }
  if (projectId !== STUDENT_CLEANUP_PROJECT_ID) {
    throw new AdminSdkConfigError(
      `Refusing to connect: ${sourceLabel} targets "${projectId}", not production project "${STUDENT_CLEANUP_PROJECT_ID}".`,
      403,
      'PROJECT_MISMATCH'
    );
  }
  return parsed;
}

export function getFirebaseAdminContext(explicitDatabaseId?: string): AdminContext {
  const databaseId = resolveDatabaseId(explicitDatabaseId);
  if (cachedContext && cachedContext.databaseId === databaseId) {
    return cachedContext;
  }

  let credentialMode: AdminCredentialMode = 'application_default_credentials';
  let serviceAccountObj: (ServiceAccount & { project_id?: string }) | null = null;

  const inlineJson =
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_SERVICE_ACCOUNT_JSON || '';
  if (inlineJson.trim()) {
    serviceAccountObj = parseAndValidateServiceAccountJson(
      inlineJson,
      'FIREBASE_SERVICE_ACCOUNT_JSON'
    );
    credentialMode = 'service_account_env';
  } else if (process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim()) {
    const resolvedPath = path.resolve(process.env.GOOGLE_APPLICATION_CREDENTIALS.trim());
    if (!fs.existsSync(resolvedPath)) {
      throw new AdminSdkConfigError(
        'GOOGLE_APPLICATION_CREDENTIALS file path does not exist on the server.',
        503,
        'CREDENTIAL_FILE_NOT_FOUND'
      );
    }
    const fileContent = fs.readFileSync(resolvedPath, 'utf8');
    serviceAccountObj = parseAndValidateServiceAccountJson(
      fileContent,
      'GOOGLE_APPLICATION_CREDENTIALS'
    );
    credentialMode = 'service_account_file';
  }

  const existing = getApps().find((a) => a.name === ADMIN_APP_NAME);
  let app: App;
  if (existing) {
    app = existing;
    if (app.options.projectId && app.options.projectId !== STUDENT_CLEANUP_PROJECT_ID) {
      throw new AdminSdkConfigError(
        `Initialized Admin app targets "${app.options.projectId}", not "${STUDENT_CLEANUP_PROJECT_ID}".`,
        403,
        'PROJECT_MISMATCH'
      );
    }
  } else if (serviceAccountObj) {
    app = initializeApp(
      {
        credential: cert(serviceAccountObj),
        projectId: STUDENT_CLEANUP_PROJECT_ID,
      },
      ADMIN_APP_NAME
    );
  } else {
    app = initializeApp(
      {
        credential: applicationDefault(),
        projectId: STUDENT_CLEANUP_PROJECT_ID,
      },
      ADMIN_APP_NAME
    );
  }

  const auth = getAuth(app);
  const db =
    databaseId && databaseId !== '(default)'
      ? getFirestore(app, databaseId)
      : getFirestore(app);

  cachedContext = {
    app,
    auth,
    db,
    projectId: STUDENT_CLEANUP_PROJECT_ID,
    databaseId,
    credentialMode,
  };
  return cachedContext;
}

export function classifyAdminSdkError(err: unknown): {
  statusCode: number;
  code: string;
  message: string;
  requiredRoles?: string[];
} {
  if (err instanceof AdminSdkConfigError) {
    return { statusCode: err.statusCode, code: err.code, message: err.message };
  }
  const msg = String((err as any)?.message || err || 'Unknown Firebase Admin error');
  const rawCode = String((err as any)?.code || '');
  const lower = `${rawCode} ${msg}`.toLowerCase();

  if (
    lower.includes('permission_denied') ||
    lower.includes('permission denied') ||
    lower.includes('insufficient permission') ||
    lower.includes('insufficient authentication scopes') ||
    rawCode === '7'
  ) {
    return {
      statusCode: 503,
      code: 'IAM_PERMISSION_DENIED',
      message:
        `Server runtime identity lacks IAM permission on Firebase project "${STUDENT_CLEANUP_PROJECT_ID}". ` +
        'Grant the runtime service account least-privilege roles "roles/datastore.user" and "roles/firebaseauth.admin", or deploy with FIREBASE_SERVICE_ACCOUNT_JSON configured in production.',
      requiredRoles: ['roles/datastore.user', 'roles/firebaseauth.admin'],
    };
  }

  if (
    lower.includes('could not load the default credentials') ||
    lower.includes('credential') ||
    lower.includes('unauthenticated') ||
    rawCode === '16'
  ) {
    return {
      statusCode: 503,
      code: 'ADMIN_CREDENTIALS_MISSING',
      message:
        `Firebase Admin SDK could not authenticate to "${STUDENT_CLEANUP_PROJECT_ID}". ` +
        'Configure FIREBASE_SERVICE_ACCOUNT_JSON on your backend deployment (e.g., Vercel) or attach IAM credentials with roles/datastore.user and roles/firebaseauth.admin.',
      requiredRoles: ['roles/datastore.user', 'roles/firebaseauth.admin'],
    };
  }

  return {
    statusCode: 500,
    code: rawCode || 'ADMIN_OPERATION_FAILED',
    message: msg,
  };
}

async function listAllAuthUsers(auth: Auth): Promise<UserRecord[]> {
  const users: UserRecord[] = [];
  let pageToken: string | undefined = undefined;
  do {
    const page = await auth.listUsers(AUTH_PAGE_SIZE, pageToken);
    users.push(...page.users);
    pageToken = page.pageToken;
  } while (pageToken);
  return users;
}

type BatchOp =
  | { type: 'delete'; ref: DocumentReference }
  | { type: 'update'; ref: DocumentReference; data: Record<string, unknown> };

async function commitBatchOpsInChunks(db: Firestore, ops: BatchOp[]): Promise<number> {
  let committed = 0;
  for (let i = 0; i < ops.length; i += FIRESTORE_BATCH_LIMIT) {
    const slice = ops.slice(i, i + FIRESTORE_BATCH_LIMIT);
    const batch = db.batch();
    for (const op of slice) {
      if (op.type === 'delete') {
        batch.delete(op.ref);
      } else {
        batch.update(op.ref, op.data);
      }
    }
    await batch.commit();
    committed += slice.length;
  }
  return committed;
}

export async function probeFirebaseAdminAccess(explicitDatabaseId?: string) {
  const ctx = getFirebaseAdminContext(explicitDatabaseId);
  const result = {
    projectId: ctx.projectId,
    databaseId: ctx.databaseId,
    credentialMode: ctx.credentialMode,
    authReachable: false,
    firestoreReachable: false,
    authSampleCount: 0,
    adminUsersCount: 0,
    companiesCount: 0,
    opportunitiesCount: 0,
    errors: {} as Record<string, string>,
  };

  try {
    const page = await ctx.auth.listUsers(1);
    result.authReachable = true;
    result.authSampleCount = page.users.length;
  } catch (err) {
    result.errors.auth = classifyAdminSdkError(err).message;
  }

  try {
    const [adminUsersSnap, companiesSnap, oppsSnap] = await Promise.all([
      ctx.db.collection('adminUsers').count().get(),
      ctx.db.collection('companies').count().get(),
      ctx.db.collection('opportunities').count().get(),
    ]);
    result.firestoreReachable = true;
    result.adminUsersCount = adminUsersSnap.data().count;
    result.companiesCount = companiesSnap.data().count;
    result.opportunitiesCount = oppsSnap.data().count;
  } catch (err) {
    result.errors.firestore = classifyAdminSdkError(err).message;
  }

  return result;
}

interface InternalCleanupPlan {
  ctx: AdminContext;
  summary: StudentCleanupScanResult;
  deleteOps: BatchOp[];
  updateOps: BatchOp[];
  authUidsToDelete: string[];
  studentUids: string[];
}

async function buildStudentCleanupPlan(
  options: StudentCleanupOptions = {}
): Promise<InternalCleanupPlan> {
  const includeOrphans = options.includeOrphans !== false;
  const revokeCareerKitAccess = Boolean(options.revokeCareerKitAccess);
  const ctx = getFirebaseAdminContext(options.databaseId);
  const { auth, db, projectId, databaseId, credentialMode } = ctx;

  // 1. Load authoritative protected registries and all Auth users (paginated)
  const [adminUsersSnap, companiesSnap, usersSnap, authUsers] = await Promise.all([
    db.collection('adminUsers').get(),
    db.collection('companies').get(),
    db.collection('users').get(),
    listAllAuthUsers(auth),
  ]);

  const protectedUids = new Set<string>(options.bootstrapAdminUids || []);
  for (const doc of adminUsersSnap.docs) {
    protectedUids.add(doc.id);
    const data = doc.data() || {};
    if (data.uid) protectedUids.add(String(data.uid));
  }
  for (const doc of companiesSnap.docs) {
    const data = doc.data() || {};
    if (data.userId) protectedUids.add(String(data.userId));
  }

  const authByUid = new Map<string, UserRecord>();
  for (const u of authUsers) {
    authByUid.set(u.uid, u);
    if (isProtectedCustomClaims(u.customClaims as Record<string, unknown> | undefined)) {
      protectedUids.add(u.uid);
    }
  }

  const usersByUid = new Map<string, { ref: DocumentReference; data: Record<string, unknown> }>();
  for (const doc of usersSnap.docs) {
    const data = (doc.data() || {}) as Record<string, unknown>;
    usersByUid.set(doc.id, { ref: doc.ref, data });
    if (PROTECTED_ROLES.has(normalizeRole(data.role))) {
      protectedUids.add(doc.id);
    }
  }

  // 2. Identify student accounts strictly by role === 'student' (never by email pattern)
  const studentUids = new Set<string>();
  const authUidsToDelete = new Set<string>();
  let unknownRoleUserDocsSkipped = 0;
  let unknownRoleAuthAccountsSkipped = 0;

  for (const [uid, rec] of usersByUid.entries()) {
    if (protectedUids.has(uid)) continue;
    const role = normalizeRole(rec.data.role);
    if (role === 'student') {
      studentUids.add(uid);
      if (authByUid.has(uid)) {
        authUidsToDelete.add(uid);
      }
    } else if (!PROTECTED_ROLES.has(role)) {
      unknownRoleUserDocsSkipped += 1;
    }
  }

  for (const u of authUsers) {
    if (protectedUids.has(u.uid)) continue;
    const claimRole = normalizeRole(u.customClaims?.role);
    if (claimRole === 'student') {
      studentUids.add(u.uid);
      authUidsToDelete.add(u.uid);
    } else if (!usersByUid.has(u.uid)) {
      unknownRoleAuthAccountsSkipped += 1;
    }
  }

  // Hard invariant: zero intersection between protected accounts and deletion targets
  for (const uid of protectedUids) {
    studentUids.delete(uid);
    authUidsToDelete.delete(uid);
  }

  const knownNonStudentUids = new Set<string>(protectedUids);
  for (const u of authUsers) {
    if (!authUidsToDelete.has(u.uid)) knownNonStudentUids.add(u.uid);
  }

  const isTargetStudentUid = (uid: unknown): boolean => {
    if (!uid || typeof uid !== 'string') return false;
    if (protectedUids.has(uid)) return false;
    if (studentUids.has(uid)) return true;
    return includeOrphans && !knownNonStudentUids.has(uid);
  };

  // 3. Scan strictly student-scoped collections (never drop whole mixed collections)
  const deleteOps: BatchOp[] = [];
  const updateOps: BatchOp[] = [];
  const collections: Record<string, number> = {};

  let studentProfilesToDelete = 0;
  for (const uid of studentUids) {
    const rec = usersByUid.get(uid);
    if (rec && normalizeRole(rec.data.role) === 'student' && !protectedUids.has(uid)) {
      deleteOps.push({ type: 'delete', ref: rec.ref });
      studentProfilesToDelete += 1;
    }
  }
  collections.users = studentProfilesToDelete;

  const deletedDocumentIds = new Set<string>();
  const deletedShortlistIds = new Set<string>();
  const deletedVeieCredentialIds = new Set<string>();

  const scanCollection = async (
    name: string,
    matcher: (docId: string, data: Record<string, unknown>) => boolean,
    onMatch?: (docId: string, data: Record<string, unknown>) => void
  ) => {
    const snap = await db.collection(name).get();
    let count = 0;
    for (const doc of snap.docs) {
      const data = (doc.data() || {}) as Record<string, unknown>;
      if (matcher(doc.id, data)) {
        deleteOps.push({ type: 'delete', ref: doc.ref });
        if (onMatch) onMatch(doc.id, data);
        count += 1;
      }
    }
    collections[name] = count;
  };

  await scanCollection('e_agreements', (id, d) => isTargetStudentUid(d.userId || id));
  await scanCollection('internships', (id, d) => isTargetStudentUid(d.userId || id));
  await scanCollection('assignments', (_id, d) => isTargetStudentUid(d.studentId || d.userId));
  await scanCollection('capstones', (_id, d) => isTargetStudentUid(d.studentId || d.userId));
  await scanCollection('submissions', (_id, d) => isTargetStudentUid(d.userId));
  await scanCollection('evaluations', (_id, d) => isTargetStudentUid(d.studentId || d.userId));
  await scanCollection('leaderboard', (id, d) => isTargetStudentUid(d.userId || id));
  await scanCollection(
    'certificates',
    (_id, d) => isTargetStudentUid(d.userId),
    (id, d) => {
      deletedDocumentIds.add(id);
      if (d.documentId) deletedDocumentIds.add(String(d.documentId));
      if (d.certificateId) deletedDocumentIds.add(String(d.certificateId));
    }
  );
  await scanCollection(
    'issuedDocuments',
    (_id, d) => isTargetStudentUid(d.userId),
    (id, d) => {
      deletedDocumentIds.add(id);
      if (d.documentId) deletedDocumentIds.add(String(d.documentId));
    }
  );
  await scanCollection(
    'publicVerifications',
    (id, d) =>
      deletedDocumentIds.has(id) ||
      Boolean(d.documentId && deletedDocumentIds.has(String(d.documentId)))
  );
  await scanCollection('notifications', (_id, d) => {
    const role = normalizeRole(d.recipientRole);
    if (role === 'admin' || role === 'company') return false;
    return isTargetStudentUid(d.userId);
  });
  await scanCollection('applications', (_id, d) => isTargetStudentUid(d.studentId));
  await scanCollection(
    'shortlists',
    (_id, d) => isTargetStudentUid(d.studentId),
    (id) => deletedShortlistIds.add(id)
  );
  await scanCollection(
    'shortlistNotes',
    (_id, d) =>
      isTargetStudentUid(d.studentId) ||
      Boolean(d.shortlistId && deletedShortlistIds.has(String(d.shortlistId)))
  );
  await scanCollection(
    'referrals',
    (_id, d) =>
      isTargetStudentUid(d.referrerUid || d.referrerId) ||
      isTargetStudentUid(d.referredUid || d.referredUserId)
  );
  await scanCollection('productReviews', (_id, d) => isTargetStudentUid(d.userId));
  await scanCollection(
    'veieCredentials',
    (_id, d) => isTargetStudentUid(d.studentId || d.userId),
    (id, d) => {
      deletedVeieCredentialIds.add(id);
      if (d.credentialId) deletedVeieCredentialIds.add(String(d.credentialId));
    }
  );
  await scanCollection('veieEvidenceBundles', (_id, d) =>
    isTargetStudentUid(d.studentId || d.userId)
  );
  await scanCollection(
    'veiePublicVerifications',
    (id, d) =>
      deletedVeieCredentialIds.has(id) ||
      Boolean(d.credentialId && deletedVeieCredentialIds.has(String(d.credentialId)))
  );

  // Financial transaction ledger ("purchases") is strictly preserved.
  // Report matched Career Kit records and optionally revoke accessStatus only.
  const purchasesSnap = await db.collection('purchases').get();
  const nowIso = new Date().toISOString();
  let careerKitPurchasesMatched = 0;
  for (const doc of purchasesSnap.docs) {
    const data = (doc.data() || {}) as Record<string, unknown>;
    if (isTargetStudentUid(data.userId) && isCareerKitPurchaseDoc(data)) {
      careerKitPurchasesMatched += 1;
      if (revokeCareerKitAccess && data.accessStatus !== 'revoked') {
        updateOps.push({
          type: 'update',
          ref: doc.ref,
          data: {
            accessStatus: 'revoked',
            revokedReason: 'Pre-launch student account cleanup',
            updatedAt: nowIso,
          },
        });
      }
    }
  }

  return {
    ctx,
    deleteOps,
    updateOps,
    authUidsToDelete: Array.from(authUidsToDelete),
    studentUids: Array.from(studentUids),
    summary: {
      projectId,
      databaseId,
      credentialMode,
      generatedAt: nowIso,
      includeOrphans,
      revokeCareerKitAccess,
      authUsersTotal: authUsers.length,
      protectedAccountsCount: protectedUids.size,
      studentAuthAccountsToDelete: authUidsToDelete.size,
      studentProfilesToDelete,
      unknownRoleAuthAccountsSkipped,
      unknownRoleUserDocsSkipped,
      collections,
      careerKitPurchasesMatched,
      careerKitPurchasesToRevoke: updateOps.length,
      careerKitPurchasesAction: revokeCareerKitAccess
        ? 'revoke_access_only_preserve_transaction_record'
        : 'preserved_intact',
      totalFirestoreDocsToDelete: deleteOps.length,
      preservedCollections: PRESERVED_COLLECTIONS,
    },
  };
}

export async function runStudentCleanupDryRun(
  options: StudentCleanupOptions = {}
): Promise<StudentCleanupScanResult> {
  const plan = await buildStudentCleanupPlan(options);
  return plan.summary;
}

export async function executeStudentCleanup(
  options: StudentCleanupOptions & {
    executedByUid: string;
    executedByEmail: string;
  }
): Promise<StudentCleanupExecutionResult> {
  const plan = await buildStudentCleanupPlan(options);
  const { ctx, deleteOps, updateOps, authUidsToDelete, studentUids, summary } = plan;
  const { auth, db, projectId, databaseId, credentialMode } = ctx;

  // 1. Delete Firestore student-scoped docs in chunks of 400
  const deletedFirestoreDocs = await commitBatchOpsInChunks(db, deleteOps);

  // 2. Optionally revoke Career Kit access without deleting financial ledger docs
  const careerKitPurchasesRevoked =
    updateOps.length > 0 ? await commitBatchOpsInChunks(db, updateOps) : 0;

  // 3. Delete Firebase Auth student accounts in batches of 1000
  let authStudentAccountsDeleted = 0;
  let authDeleteFailures = 0;
  const authDeleteErrorsSample: string[] = [];

  for (let i = 0; i < authUidsToDelete.length; i += AUTH_DELETE_CHUNK_SIZE) {
    const chunk = authUidsToDelete.slice(i, i + AUTH_DELETE_CHUNK_SIZE);
    const res = await auth.deleteUsers(chunk);
    authStudentAccountsDeleted += res.successCount;
    authDeleteFailures += res.failureCount;
    for (const err of res.errors) {
      if (authDeleteErrorsSample.length < 10) {
        authDeleteErrorsSample.push(`index=${err.index}: ${err.error.message}`);
      }
    }
  }

  // 4. Post-cleanup verification directly against production Firebase Auth & Firestore
  const [remainingAuthUsers, remainingUsersSnap, remainingAdminSnap, remainingCompaniesSnap, remainingOppsSnap] =
    await Promise.all([
      listAllAuthUsers(auth),
      db.collection('users').get(),
      db.collection('adminUsers').get(),
      db.collection('companies').get(),
      db.collection('opportunities').get(),
    ]);

  const protectedAfter = new Set<string>(options.bootstrapAdminUids || []);
  for (const doc of remainingAdminSnap.docs) {
    protectedAfter.add(doc.id);
    const data = doc.data() || {};
    if (data.uid) protectedAfter.add(String(data.uid));
  }
  for (const doc of remainingCompaniesSnap.docs) {
    const data = doc.data() || {};
    if (data.userId) protectedAfter.add(String(data.userId));
  }

  let remainingStudentProfiles = 0;
  const remainingStudentProfileUids = new Set<string>();
  for (const doc of remainingUsersSnap.docs) {
    const data = doc.data() || {};
    const role = normalizeRole(data.role);
    if (PROTECTED_ROLES.has(role)) {
      protectedAfter.add(doc.id);
    } else if (role === 'student' && !protectedAfter.has(doc.id)) {
      remainingStudentProfiles += 1;
      remainingStudentProfileUids.add(doc.id);
    }
  }

  let remainingStudentAuthAccounts = 0;
  for (const u of remainingAuthUsers) {
    if (isProtectedCustomClaims(u.customClaims as Record<string, unknown> | undefined)) {
      protectedAfter.add(u.uid);
      continue;
    }
    if (protectedAfter.has(u.uid)) continue;
    const claimRole = normalizeRole(u.customClaims?.role);
    if (claimRole === 'student' || remainingStudentProfileUids.has(u.uid)) {
      remainingStudentAuthAccounts += 1;
    }
  }

  const executedAt = new Date().toISOString();
  const verification = {
    verifiedAt: executedAt,
    remainingAuthUsersTotal: remainingAuthUsers.length,
    remainingStudentAuthAccounts,
    remainingStudentProfiles,
    remainingProtectedAccountsCount: protectedAfter.size,
    remainingAdminUsersDocs: remainingAdminSnap.size,
    remainingCompaniesDocs: remainingCompaniesSnap.size,
    remainingOpportunitiesDocs: remainingOppsSnap.size,
    zeroStudentsConfirmed:
      remainingStudentAuthAccounts === 0 && remainingStudentProfiles === 0,
  };

  // 5. Record immutable audit log entry (summary counts only, no student PII)
  try {
    const auditId = `student_cleanup_${Date.now()}`;
    await db.collection('auditLogs').doc(auditId).set({
      id: auditId,
      adminId: options.executedByUid,
      adminEmail: options.executedByEmail,
      action: 'pre_launch_student_cleanup',
      targetType: 'project',
      targetId: projectId,
      reason: 'Admin-confirmed permanent student account and data cleanup',
      metadata: {
        authStudentAccountsDeleted,
        authDeleteFailures,
        firestoreDocsDeleted: deletedFirestoreDocs,
        careerKitPurchasesRevoked,
        zeroStudentsConfirmed: verification.zeroStudentsConfirmed,
        remainingAdminUsersDocs: verification.remainingAdminUsersDocs,
        remainingCompaniesDocs: verification.remainingCompaniesDocs,
        remainingOpportunitiesDocs: verification.remainingOpportunitiesDocs,
      },
      timestamp: executedAt,
    });
  } catch (err) {
    console.warn('[StudentCleanup] Failed to append audit log:', (err as any)?.message || err);
  }

  return {
    status:
      authDeleteFailures === 0 && verification.zeroStudentsConfirmed
        ? 'completed'
        : 'completed_with_errors',
    projectId,
    databaseId,
    credentialMode,
    executedAt,
    executedByUid: options.executedByUid,
    executedByEmail: options.executedByEmail,
    dryRunBeforeDeletion: summary,
    deleted: {
      authStudentAccounts: authStudentAccountsDeleted,
      authDeleteFailures,
      authDeleteErrorsSample,
      firestoreDocs: deletedFirestoreDocs,
      careerKitPurchasesRevoked,
      deletedStudentUidCount: studentUids.length,
    },
    verification,
    deletedStudentUids: studentUids,
  };
}
