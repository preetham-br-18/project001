#!/usr/bin/env node
/**
 * VirIntern Pre-Launch Student Account & Data Cleanup Script
 *
 * SAFETY:
 *  - DRY-RUN BY DEFAULT. Will NOT delete anything unless BOTH flags are passed:
 *      --execute --confirm=DELETE_ALL_STUDENTS_VIRINTERN_A327C
 *  - Uses Firebase Admin SDK strictly server-side with credentials from env:
 *      FIREBASE_SERVICE_ACCOUNT_JSON  (raw JSON string) OR
 *      GOOGLE_APPLICATION_CREDENTIALS (path to local service-account JSON file)
 *  - Enforces target project ID === "virintern-a327c".
 *  - Identifies students strictly by actual role field ("student"), NEVER by email pattern.
 *  - Strictly preserves admin, CEO/team, recruiter, company accounts, job postings,
 *    security rules, configuration, paidProducts, and payment transaction records.
 *  - Optional flag --revoke-career-kit-access revokes student accessStatus on Career Kit
 *    purchases WITHOUT deleting any financial transaction records.
 *
 * Usage:
 *   # 1. Install firebase-admin temporarily (or in a separate tools dir):
 *   npm install --no-save firebase-admin
 *
 *   # 2. Run DRY-RUN report first (no deletions):
 *   GOOGLE_APPLICATION_CREDENTIALS=/path/to/serviceAccount.json node scripts/cleanup-students.mjs
 *
 *   # 3. After reviewing and confirming the report, run permanent cleanup:
 *   GOOGLE_APPLICATION_CREDENTIALS=/path/to/serviceAccount.json \
 *     node scripts/cleanup-students.mjs --execute --confirm=DELETE_ALL_STUDENTS_VIRINTERN_A327C
 *
 *   # Optional: also revoke Career Kit access flags while keeping payment ledger records:
 *   ... --execute --confirm=DELETE_ALL_STUDENTS_VIRINTERN_A327C --revoke-career-kit-access
 */

import fs from 'node:fs';
import path from 'node:path';

const EXPECTED_PROJECT_ID = 'virintern-a327c';
const REQUIRED_CONFIRM_TOKEN = 'DELETE_ALL_STUDENTS_VIRINTERN_A327C';
const BATCH_LIMIT = 400;

const BOOTSTRAP_ADMIN_UIDS = new Set([
  'fEzJGHdgeASWWwE86wkUqhJ2Vs92',
  '5zMyE0jJrHM55OVfCYCShOOS1hx1',
]);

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

const args = new Set(process.argv.slice(2));
const isExecute = args.has('--execute');
const revokeCareerKitAccess = args.has('--revoke-career-kit-access');
const confirmArg = process.argv.find((a) => a.startsWith('--confirm='));
const confirmValue = confirmArg ? confirmArg.slice('--confirm='.length).trim() : '';
const includeOrphans = !args.has('--no-orphans');

if (isExecute && confirmValue !== REQUIRED_CONFIRM_TOKEN) {
  console.error(
    `[ABORT] Permanent deletion requires exact confirmation flag: --confirm=${REQUIRED_CONFIRM_TOKEN}`
  );
  process.exit(1);
}

function loadServiceAccount() {
  const inlineJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (inlineJson && inlineJson.trim().startsWith('{')) {
    return JSON.parse(inlineJson);
  }
  const credPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (credPath) {
    const resolved = path.resolve(credPath);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Service account file not found at: ${resolved}`);
    }
    return JSON.parse(fs.readFileSync(resolved, 'utf8'));
  }
  throw new Error(
    'Missing Firebase Admin credentials. Set FIREBASE_SERVICE_ACCOUNT_JSON or GOOGLE_APPLICATION_CREDENTIALS.'
  );
}

async function loadFirebaseAdmin() {
  try {
    const mod = await import('firebase-admin');
    return mod.default || mod;
  } catch {
    console.error(
      '[ERROR] firebase-admin is not installed. Run: npm install --no-save firebase-admin'
    );
    process.exit(1);
  }
}

async function listAllAuthUsers(auth) {
  const users = [];
  let pageToken = undefined;
  do {
    const page = await auth.listUsers(1000, pageToken);
    users.push(...page.users);
    pageToken = page.pageToken;
  } while (pageToken);
  return users;
}

async function commitInChunks(db, ops) {
  let processed = 0;
  for (let i = 0; i < ops.length; i += BATCH_LIMIT) {
    const slice = ops.slice(i, i + BATCH_LIMIT);
    const batch = db.batch();
    for (const op of slice) {
      if (op.type === 'delete') {
        batch.delete(op.ref);
      } else if (op.type === 'update') {
        batch.update(op.ref, op.data);
      }
    }
    await batch.commit();
    processed += slice.length;
  }
  return processed;
}

function getNormalizedRole(value) {
  return String(value || '').trim().toLowerCase();
}

function isProtectedCustomClaims(claims) {
  if (!claims || typeof claims !== 'object') return false;
  if (claims.admin === true || claims.superAdmin === true) return true;
  const role = getNormalizedRole(claims.role);
  return PROTECTED_ROLES.has(role);
}

function isCareerKitPurchaseDoc(data) {
  if (!data || typeof data !== 'object') return false;
  if (data.catalogScopeSnapshot === 'career_kit') return true;
  const hay = `${data.productId || ''} ${data.productName || ''} ${data.productCategory || ''}`.toLowerCase();
  return hay.includes('career kit') || hay.includes('career_kit') || hay.includes('career-kit');
}

async function run() {
  const serviceAccount = loadServiceAccount();
  if (serviceAccount.project_id !== EXPECTED_PROJECT_ID) {
    throw new Error(
      `Refusing to run: credential project_id "${serviceAccount.project_id}" does not match "${EXPECTED_PROJECT_ID}".`
    );
  }

  const admin = await loadFirebaseAdmin();
  if (!admin.apps || admin.apps.length === 0) {
    admin.initializeApp({
      credential: admin.credential.cert(serviceAccount),
      projectId: EXPECTED_PROJECT_ID,
    });
  }

  const auth = admin.auth();
  const db = admin.firestore();

  console.log(`\n=== VirIntern Student Cleanup (${isExecute ? 'LIVE EXECUTION' : 'DRY-RUN REPORT'}) ===`);
  console.log(`Target Project: ${EXPECTED_PROJECT_ID}`);
  console.log(`Include Orphaned Student Records: ${includeOrphans}`);
  console.log(`Career Kit Purchase Access Revocation: ${revokeCareerKitAccess}\n`);

  // 1. Load authoritative protected registries
  const [adminUsersSnap, companiesSnap, usersSnap, authUsers] = await Promise.all([
    db.collection('adminUsers').get(),
    db.collection('companies').get(),
    db.collection('users').get(),
    listAllAuthUsers(auth),
  ]);

  const protectedUids = new Set(BOOTSTRAP_ADMIN_UIDS);
  for (const doc of adminUsersSnap.docs) {
    protectedUids.add(doc.id);
    const data = doc.data();
    if (data?.uid) protectedUids.add(String(data.uid));
  }
  for (const doc of companiesSnap.docs) {
    const data = doc.data();
    if (data?.userId) protectedUids.add(String(data.userId));
  }

  const authByUid = new Map();
  for (const u of authUsers) {
    authByUid.set(u.uid, u);
    if (isProtectedCustomClaims(u.customClaims)) {
      protectedUids.add(u.uid);
    }
  }

  const usersByUid = new Map();
  for (const doc of usersSnap.docs) {
    usersByUid.set(doc.id, { ref: doc.ref, data: doc.data() });
    const role = getNormalizedRole(doc.data()?.role);
    if (PROTECTED_ROLES.has(role)) {
      protectedUids.add(doc.id);
    }
  }

  // 2. Identify student accounts strictly by role === 'student' (never by email pattern)
  const studentUids = new Set();
  const authUidsToDelete = new Set();
  const unknownRoleAuthUids = [];

  for (const [uid, rec] of usersByUid.entries()) {
    if (protectedUids.has(uid)) continue;
    const role = getNormalizedRole(rec.data?.role);
    if (role === 'student') {
      studentUids.add(uid);
      if (authByUid.has(uid)) {
        authUidsToDelete.add(uid);
      }
    }
  }

  // Auth accounts with explicit customClaims.role === 'student' (even if Firestore profile is missing)
  for (const u of authUsers) {
    if (protectedUids.has(u.uid)) continue;
    const claimRole = getNormalizedRole(u.customClaims?.role);
    if (claimRole === 'student') {
      studentUids.add(u.uid);
      authUidsToDelete.add(u.uid);
    } else if (!usersByUid.has(u.uid)) {
      unknownRoleAuthUids.push(u.uid);
    }
  }

  // Safety check: guarantee zero intersection between protectedUids and studentUids
  for (const uid of protectedUids) {
    studentUids.delete(uid);
    authUidsToDelete.delete(uid);
  }

  // Valid non-student UIDs (used to detect orphaned student-only records if enabled)
  const knownNonStudentUids = new Set(protectedUids);
  for (const u of authUsers) {
    if (!authUidsToDelete.has(u.uid)) knownNonStudentUids.add(u.uid);
  }

  const isTargetStudentUid = (uid) => {
    if (!uid || typeof uid !== 'string') return false;
    if (protectedUids.has(uid)) return false;
    if (studentUids.has(uid)) return true;
    return includeOrphans && !knownNonStudentUids.has(uid);
  };

  // 3. Scan strictly student-scoped collections (NEVER delete whole collections)
  const deleteOps = [];
  const updateOps = [];
  const report = {
    projectId: EXPECTED_PROJECT_ID,
    mode: isExecute ? 'execute' : 'dry-run',
    generatedAt: new Date().toISOString(),
    authUsersTotal: authUsers.length,
    protectedAccountsCount: protectedUids.size,
    studentAuthAccountsToDelete: authUidsToDelete.size,
    studentProfilesToDelete: 0,
    unknownRoleAuthAccountsSkipped: unknownRoleAuthUids.length,
    collections: {},
    careerKitPurchasesMatched: 0,
    careerKitPurchasesAction: revokeCareerKitAccess
      ? 'revoke_access_only_preserve_transaction_record'
      : 'preserved_intact',
  };

  // users/{uid}
  for (const uid of studentUids) {
    const rec = usersByUid.get(uid);
    if (rec && getNormalizedRole(rec.data?.role) === 'student' && !protectedUids.has(uid)) {
      deleteOps.push({ type: 'delete', ref: rec.ref, collection: 'users' });
      report.studentProfilesToDelete += 1;
    }
  }
  report.collections.users = report.studentProfilesToDelete;

  const deletedDocumentIds = new Set();
  const deletedShortlistIds = new Set();
  const deletedVeieCredentialIds = new Set();

  const scanCollection = async (name, matcher, onMatch) => {
    const snap = await db.collection(name).get();
    let count = 0;
    for (const doc of snap.docs) {
      const data = doc.data() || {};
      if (matcher(doc.id, data)) {
        deleteOps.push({ type: 'delete', ref: doc.ref, collection: name });
        if (onMatch) onMatch(doc.id, data);
        count += 1;
      }
    }
    report.collections[name] = count;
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
    (id, d) => deletedDocumentIds.has(id) || (d.documentId && deletedDocumentIds.has(String(d.documentId)))
  );
  await scanCollection('notifications', (_id, d) => {
    const role = getNormalizedRole(d.recipientRole);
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
      (d.shortlistId && deletedShortlistIds.has(String(d.shortlistId)))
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
  await scanCollection('veieEvidenceBundles', (_id, d) => isTargetStudentUid(d.studentId || d.userId));
  await scanCollection(
    'veiePublicVerifications',
    (id, d) =>
      deletedVeieCredentialIds.has(id) ||
      (d.credentialId && deletedVeieCredentialIds.has(String(d.credentialId)))
  );

  // Career Kit purchases: NEVER delete financial transaction records.
  // Report count and optionally revoke accessStatus only if --revoke-career-kit-access is passed.
  const purchasesSnap = await db.collection('purchases').get();
  const nowIso = new Date().toISOString();
  for (const doc of purchasesSnap.docs) {
    const data = doc.data() || {};
    if (isTargetStudentUid(data.userId) && isCareerKitPurchaseDoc(data)) {
      report.careerKitPurchasesMatched += 1;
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

  report.totalFirestoreDocsToDelete = deleteOps.length;
  report.totalFirestoreDocsToRevoke = updateOps.length;

  console.log(JSON.stringify(report, null, 2));

  if (!isExecute) {
    console.log('\n[DRY-RUN COMPLETE] No accounts or records were modified or deleted.');
    console.log(
      `To permanently execute after verifying the counts above, rerun with:\n  --execute --confirm=${REQUIRED_CONFIRM_TOKEN}`
    );
    return;
  }

  // 4. Execute Firestore deletions & optional access revocations
  console.log(`\nDeleting ${deleteOps.length} Firestore documents in batches of ${BATCH_LIMIT}...`);
  await commitInChunks(db, deleteOps);

  if (updateOps.length > 0) {
    console.log(`Revoking access on ${updateOps.length} Career Kit purchase records (keeping transactions)...`);
    await commitInChunks(db, updateOps);
  }

  // 5. Delete Firebase Auth student accounts in batches of 1000
  const authIds = Array.from(authUidsToDelete);
  let deletedAuthCount = 0;
  let failedAuthCount = 0;
  for (let i = 0; i < authIds.length; i += 1000) {
    const chunk = authIds.slice(i, i + 1000);
    const res = await auth.deleteUsers(chunk);
    deletedAuthCount += res.successCount;
    failedAuthCount += res.failureCount;
    if (res.errors.length > 0) {
      for (const err of res.errors.slice(0, 10)) {
        console.error(`[AUTH DELETE ERROR] index=${err.index}: ${err.error.message}`);
      }
    }
  }

  // 6. Post-cleanup verification: ensure protected accounts still exist
  const remainingAuthUsers = await listAllAuthUsers(auth);
  const remainingAdminDocs = await db.collection('adminUsers').get();
  const remainingCompanies = await db.collection('companies').get();
  const remainingOpportunities = await db.collection('opportunities').get();

  console.log('\n=== Cleanup Execution Summary ===');
  console.log(`Auth student accounts deleted: ${deletedAuthCount} (failed: ${failedAuthCount})`);
  console.log(`Firestore student docs deleted: ${deleteOps.length}`);
  console.log(`Career Kit purchase records revoked (preserved): ${updateOps.length}`);
  console.log(`Remaining Auth accounts: ${remainingAuthUsers.length}`);
  console.log(`Remaining adminUsers docs: ${remainingAdminDocs.size}`);
  console.log(`Remaining companies docs: ${remainingCompanies.size}`);
  console.log(`Remaining opportunities docs: ${remainingOpportunities.size}`);
  console.log('Preserved collections untouched: adminUsers, companies, opportunities, domains, projects, tasks, paidProducts, offers, settings, resources, interviewQuestions, documentTemplates, auditLogs, emailLogs, razorpayWebhookEvents.');
}

run().catch((err) => {
  console.error('[FATAL]', err?.message || err);
  process.exit(1);
});
