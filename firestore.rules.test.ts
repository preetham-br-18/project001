import { after, before, beforeEach, describe, it } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  setLogLevel,
} from 'firebase/firestore';

const PROJECT_ID = 'virintern-a327c';
const ADMIN_UID = 'fEzJGHdgeASWWwE86wkUqhJ2Vs92';
const ADMIN_ALT_UID = 'admin-allowlist-uid-2';
const ADMIN_DELEGATED_UID = '5zMyE0jJrHM55OVfCYCShOOS1hx1';
const INTERN_A_UID = 'intern-user-a-001';
const INTERN_B_UID = 'intern-user-b-002';
const SPOOFER_UID = 'spoofer-unverified-003';
const NOW_ISO = '2026-11-24T10:00:00.000Z';

let testEnv: RulesTestEnvironment;

function unauthDb() {
  return testEnv.unauthenticatedContext().firestore();
}

function internADb() {
  return testEnv
    .authenticatedContext(INTERN_A_UID, {
      email: 'intern.a@example.com',
      email_verified: true,
      firebase: { sign_in_provider: 'password' },
    })
    .firestore();
}

function internBDb() {
  return testEnv
    .authenticatedContext(INTERN_B_UID, {
      email: 'intern.b@example.com',
      email_verified: true,
      firebase: { sign_in_provider: 'google.com' },
    })
    .firestore();
}

function spooferDb() {
  return testEnv
    .authenticatedContext(SPOOFER_UID, {
      email: 'preethamirl@gmail.com',
      email_verified: false,
      firebase: { sign_in_provider: 'password' },
    })
    .firestore();
}

function anonymousDb() {
  return testEnv
    .authenticatedContext('anon-user-999', {
      firebase: { sign_in_provider: 'anonymous' },
    })
    .firestore();
}

function adminDb() {
  return testEnv
    .authenticatedContext(ADMIN_UID, {
      email: 'preethamirl@gmail.com',
      email_verified: true,
      firebase: { sign_in_provider: 'google.com' },
    })
    .firestore();
}

function allowlistAdminDb() {
  return testEnv
    .authenticatedContext(ADMIN_ALT_UID, {
      email: 'ops.admin@virintern.org',
      email_verified: true,
      firebase: { sign_in_provider: 'google.com' },
    })
    .firestore();
}

function delegatedAdminDb() {
  return testEnv
    .authenticatedContext(ADMIN_DELEGATED_UID, {
      email: 'admin@virintern.org',
      email_verified: true,
      firebase: { sign_in_provider: 'password' },
    })
    .firestore();
}

function customClaimAdminDb() {
  return testEnv
    .authenticatedContext('custom-claim-admin-009', {
      email: 'claims.admin@virintern.org',
      email_verified: true,
      admin: true,
      role: 'admin',
      firebase: { sign_in_provider: 'google.com' },
    })
    .firestore();
}

describe('VirIntern Production Firestore Security Rules', () => {
  before(async () => {
    setLogLevel('error');
    const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules,
        host: '127.0.0.1',
        port: 8080,
      },
    });
  });

  after(async () => {
    await testEnv.cleanup();
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'adminUsers', ADMIN_ALT_UID), {
        uid: ADMIN_ALT_UID,
        email: 'ops.admin@virintern.org',
        name: 'Ops Admin',
        active: true,
        grantedBy: ADMIN_UID,
        createdAt: NOW_ISO,
      });

      await setDoc(doc(db, 'adminUsers', ADMIN_DELEGATED_UID), {
        uid: ADMIN_DELEGATED_UID,
        email: 'admin@virintern.org',
        name: 'VirIntern Admin',
        role: 'admin',
        status: 'active',
        active: true,
        permissions: [
          'manage_students',
          'manage_roster',
          'manage_programs',
          'manage_projects',
          'manage_tasks',
          'manage_submissions',
          'manage_evaluations',
          'manage_verification_queue',
          'manage_certificates',
          'manage_leaderboard',
          'manage_settings',
          'manage_companies',
          'view_admin_dashboard',
          'view_audit_logs',
        ],
        grantedBy: ADMIN_UID,
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      });

      await setDoc(doc(db, 'domains', 'web-dev'), {
        id: 'web-dev',
        name: 'Full-Stack Web Development',
        slug: 'web-dev',
        isActive: true,
        durationDays: 30,
        createdAt: NOW_ISO,
      });

      await setDoc(doc(db, 'users', INTERN_A_UID), {
        uid: INTERN_A_UID,
        name: 'Intern Alpha',
        email: 'intern.a@example.com',
        role: 'student',
        internshipStatus: 'active',
        progress: 20,
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      });

      await setDoc(doc(db, 'users', INTERN_B_UID), {
        uid: INTERN_B_UID,
        name: 'Intern Beta',
        email: 'intern.b@example.com',
        role: 'student',
        internshipStatus: 'active',
        progress: 0,
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      });

      await setDoc(doc(db, 'internships', INTERN_A_UID), {
        id: `${INTERN_A_UID}_web-dev`,
        userId: INTERN_A_UID,
        domainId: 'web-dev',
        domainName: 'Full-Stack Web Development',
        startDate: NOW_ISO,
        endDate: '2026-12-24T10:00:00.000Z',
        status: 'active',
        progress: 20,
        currentTask: 2,
        completedTasks: [1],
        task1VerificationCompleted: true,
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      });

      await setDoc(doc(db, 'submissions', 'sub_approved_1'), {
        id: 'sub_approved_1',
        userId: INTERN_A_UID,
        taskNumber: 1,
        domainId: 'web-dev',
        status: 'approved',
        isManuallyVerified: true,
        rubricScore: 92,
        adminFeedback: 'Verified milestone 1',
        reviewedBy: ADMIN_UID,
        reviewedAt: NOW_ISO,
        submittedAt: NOW_ISO,
      });

      await setDoc(doc(db, 'submissions', 'sub_pending_2'), {
        id: 'sub_pending_2',
        userId: INTERN_A_UID,
        taskNumber: 2,
        domainId: 'web-dev',
        status: 'submitted',
        isManuallyVerified: false,
        githubUrl: 'https://github.com/intern-a/task-2',
        submittedAt: NOW_ISO,
      });

      await setDoc(doc(db, 'leaderboard', INTERN_A_UID), {
        userId: INTERN_A_UID,
        userName: 'Intern Alpha',
        domainId: 'web-dev',
        totalPoints: 138,
        tasksCompleted: 1,
        averageScore: 92,
        rank: 1,
        updatedAt: NOW_ISO,
      });

      await setDoc(doc(db, 'auditLogs', 'audit_init_1'), {
        id: 'audit_init_1',
        adminId: ADMIN_UID,
        action: 'SYSTEM_INIT',
        targetType: 'SUBMISSION',
        targetId: 'sub_approved_1',
        timestamp: NOW_ISO,
      });
    });
  });

  // =========================================================================
  // 1. UNAUTHENTICATED & ANONYMOUS ACCESS LOCKDOWN
  // =========================================================================
  it('denies all unauthenticated reads and writes across protected collections', async () => {
    const db = unauthDb();
    await assertFails(getDoc(doc(db, 'domains', 'web-dev')));
    await assertFails(getDocs(collection(db, 'domains')));
    await assertFails(getDocs(collection(db, 'leaderboard')));
    await assertFails(getDoc(doc(db, 'users', INTERN_A_UID)));
    await assertFails(getDoc(doc(db, 'submissions', 'sub_pending_2')));
    await assertFails(getDoc(doc(db, 'certificates', 'cert_1')));
    await assertFails(getDoc(doc(db, 'auditLogs', 'audit_init_1')));

    await assertFails(
      setDoc(doc(db, 'submissions', 'sub_unauth_hack'), {
        id: 'sub_unauth_hack',
        userId: INTERN_A_UID,
        taskNumber: 2,
        status: 'submitted',
        submittedAt: NOW_ISO,
      })
    );
  });

  it('denies anonymous Firebase auth sessions', async () => {
    const db = anonymousDb();
    await assertFails(getDoc(doc(db, 'domains', 'web-dev')));
    await assertFails(getDocs(collection(db, 'leaderboard')));
  });

  // =========================================================================
  // 2. ADMIN AUTHORIZATION & SPOOFING PROTECTION
  // =========================================================================
  it('blocks unverified email spoofing even when email matches admin email', async () => {
    const db = spooferDb();
    await assertFails(getDocs(collection(db, 'users')));
    await assertFails(getDocs(collection(db, 'submissions')));
    await assertFails(getDocs(collection(db, 'auditLogs')));
    await assertFails(
      updateDoc(doc(db, 'submissions', 'sub_pending_2'), {
        status: 'approved',
        rubricScore: 100,
        isManuallyVerified: true,
      })
    );
  });

  it('blocks interns from escalating users.role or self-adding to adminUsers', async () => {
    const db = internADb();
    await assertFails(
      updateDoc(doc(db, 'users', INTERN_A_UID), {
        role: 'admin',
      })
    );
    await assertFails(
      updateDoc(doc(db, 'users', INTERN_A_UID), {
        isSuspended: true,
      })
    );
    await assertFails(
      updateDoc(doc(db, 'users', INTERN_A_UID), {
        hasPaidPackage: true,
      })
    );
    await assertFails(
      setDoc(doc(db, 'users', INTERN_A_UID), {
        uid: INTERN_A_UID,
        name: 'Intern Alpha',
        email: 'intern.a@example.com',
        role: 'student',
        hasPaidPackage: true,
      })
    );
    await assertFails(
      setDoc(doc(db, 'adminUsers', INTERN_A_UID), {
        uid: INTERN_A_UID,
        email: 'intern.a@example.com',
        active: true,
      })
    );
    await assertFails(getDocs(collection(db, 'adminUsers')));
  });

  it('allows verified /adminUsers/{uid} allowlist admin, custom-claim admin, and primary admin UID full review access', async () => {
    for (const db of [adminDb(), allowlistAdminDb(), delegatedAdminDb(), customClaimAdminDb()]) {
      await assertSucceeds(getDocs(collection(db, 'users')));
      await assertSucceeds(getDocs(collection(db, 'submissions')));
      await assertSucceeds(getDocs(collection(db, 'auditLogs')));
    }
    await assertSucceeds(getDoc(doc(delegatedAdminDb(), 'adminUsers', ADMIN_DELEGATED_UID)));
  });

  // =========================================================================
  // 3. SUBMISSIONS, EVALUATIONS & INTERNSHIPS INTEGRITY
  // =========================================================================
  it('allows intern to check/read non-existent own deterministic submission, create Task 1, and resubmit proof fields', async () => {
    const db = internADb();
    const task1Id = `sub_${INTERN_A_UID}_web-dev_t1`;

    // Pre-create getDoc on non-existent own submission must succeed (no resource==null error)
    const preSnap = await assertSucceeds(getDoc(doc(db, 'submissions', task1Id)));
    if (preSnap.exists()) {
      throw new Error('Expected Task 1 doc to not exist yet');
    }

    // Create first-time Task 1 onboarding submission
    await assertSucceeds(
      setDoc(doc(db, 'submissions', task1Id), {
        id: task1Id,
        submissionId: task1Id,
        userId: INTERN_A_UID,
        taskNumber: 1,
        domainId: 'web-dev',
        status: 'submitted',
        isManuallyVerified: false,
        offerLetterFileName: 'VirIntern_Official_Offer_Letter.pdf',
        offerLetterVerified: true,
        youtubeProofText: '@internA',
        youtubeSubscribeProof: '@internA',
        youtubeSubscribedVerified: true,
        socialProofUrl: 'https://www.linkedin.com/posts/intern-a-commencement',
        socialShareVerified: true,
        content: 'Commenced Virtual Internship!',
        notes: 'Commenced Virtual Internship!',
        attemptNumber: 1,
        submittedAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
    );

    // Resubmit Task 1 updating proof fields without admin review fields
    await assertSucceeds(
      updateDoc(doc(db, 'submissions', task1Id), {
        youtubeProofText: '@internA_updated',
        youtubeSubscribeProof: '@internA_updated',
        youtubeSubscribedVerified: true,
        socialProofUrl: 'https://www.linkedin.com/posts/intern-a-updated',
        socialShareVerified: true,
        offerLetterFileName: 'VirIntern_Official_Offer_Letter.pdf',
        offerLetterVerified: true,
        content: 'Updated commencement announcement notes',
        notes: 'Updated commencement announcement notes',
        status: 'submitted',
        attemptNumber: 2,
        submittedAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
    );
  });

  it('allows intern to create and update their own pending submission without review fields', async () => {
    const db = internADb();
    await assertSucceeds(
      setDoc(doc(db, 'submissions', 'sub_new_task_3'), {
        id: 'sub_new_task_3',
        userId: INTERN_A_UID,
        taskNumber: 3,
        domainId: 'web-dev',
        status: 'submitted',
        isManuallyVerified: false,
        githubUrl: 'https://github.com/intern-a/task-3',
        submittedAt: NOW_ISO,
      })
    );

    await assertSucceeds(
      updateDoc(doc(db, 'submissions', 'sub_pending_2'), {
        githubUrl: 'https://github.com/intern-a/task-2-revised',
        submittedAt: NOW_ISO,
      })
    );
  });

  it('denies intern from setting marks, approval status, review metadata, or editing approved work', async () => {
    const db = internADb();

    // Self-approval / marks on create
    await assertFails(
      setDoc(doc(db, 'submissions', 'sub_forged_1'), {
        id: 'sub_forged_1',
        userId: INTERN_A_UID,
        taskNumber: 3,
        status: 'approved',
        isManuallyVerified: true,
        rubricScore: 99,
        submittedAt: NOW_ISO,
      })
    );

    // Adding rubricScore on pending submission update
    await assertFails(
      updateDoc(doc(db, 'submissions', 'sub_pending_2'), {
        rubricScore: 100,
        adminFeedback: 'Self approved',
      })
    );

    // Injecting ghost/unknown field
    await assertFails(
      updateDoc(doc(db, 'submissions', 'sub_pending_2'), {
        shadowBypass: true,
      })
    );

    // Modifying already-approved submission
    await assertFails(
      updateDoc(doc(db, 'submissions', 'sub_approved_1'), {
        githubUrl: 'https://github.com/intern-a/tampered',
      })
    );

    // Cross-tenant access to Intern A submission from Intern B
    const bDb = internBDb();
    await assertFails(getDoc(doc(bDb, 'submissions', 'sub_pending_2')));
    await assertFails(
      updateDoc(doc(bDb, 'submissions', 'sub_pending_2'), {
        notes: 'Hijack attempt',
      })
    );
  });

  it('prevents interns from altering internship progress or writing evaluations/leaderboard/tasks', async () => {
    const db = internADb();

    await assertFails(
      updateDoc(doc(db, 'internships', INTERN_A_UID), {
        progress: 100,
        completedTasks: [1, 2, 3, 4, 5],
        certificateEligible: true,
        status: 'completed',
      })
    );

    await assertFails(
      setDoc(doc(db, 'evaluations', 'eval_fake_1'), {
        evaluationId: 'eval_fake_1',
        submissionId: 'sub_pending_2',
        userId: INTERN_A_UID,
        taskId: 'task-2',
        totalScore: 100,
        status: 'passed',
        evaluatedAt: NOW_ISO,
      })
    );

    await assertFails(
      setDoc(doc(db, 'leaderboard', INTERN_A_UID), {
        userId: INTERN_A_UID,
        userName: 'Intern Alpha',
        totalPoints: 9999,
        tasksCompleted: 5,
        averageScore: 100,
        rank: 1,
        updatedAt: NOW_ISO,
      })
    );

    await assertFails(
      setDoc(doc(db, 'domains', 'hacked-domain'), {
        id: 'hacked-domain',
        name: 'Hacked',
        slug: 'hacked',
        isActive: true,
      })
    );
  });

  it('allows authorized admin to approve submission, assign marks, update progress, and write audit log', async () => {
    const db = adminDb();

    await assertSucceeds(
      updateDoc(doc(db, 'submissions', 'sub_pending_2'), {
        status: 'approved',
        rubricScore: 95,
        adminFeedback: 'Excellent architecture',
        reviewedBy: ADMIN_UID,
        reviewedAt: NOW_ISO,
        isManuallyVerified: true,
        evaluationId: 'eval_sub_pending_2',
      })
    );

    await assertSucceeds(
      setDoc(doc(db, 'evaluations', 'eval_sub_pending_2'), {
        evaluationId: 'eval_sub_pending_2',
        submissionId: 'sub_pending_2',
        userId: INTERN_A_UID,
        taskId: 'task-2',
        totalScore: 95,
        status: 'passed',
        evaluatorType: 'ADMIN_OVERRIDE',
        earnedPoints: 143,
        evaluatedAt: NOW_ISO,
      })
    );

    await assertSucceeds(
      updateDoc(doc(db, 'internships', INTERN_A_UID), {
        progress: 40,
        currentTask: 3,
        completedTasks: [1, 2],
        updatedAt: NOW_ISO,
      })
    );

    await assertSucceeds(
      setDoc(doc(db, 'leaderboard', INTERN_A_UID), {
        userId: INTERN_A_UID,
        userName: 'Intern Alpha',
        domainId: 'web-dev',
        totalPoints: 281,
        tasksCompleted: 2,
        averageScore: 94,
        rank: 1,
        updatedAt: NOW_ISO,
      })
    );

    await assertSucceeds(
      setDoc(doc(db, 'auditLogs', 'audit_verify_2'), {
        id: 'audit_verify_2',
        adminId: ADMIN_UID,
        action: 'ADMIN_MANUAL_VERIFICATION',
        targetType: 'SUBMISSION',
        targetId: 'sub_pending_2',
        newScore: 95,
        timestamp: NOW_ISO,
      })
    );
  });

  // =========================================================================
  // 4. CERTIFICATES, NOTIFICATIONS & IMMUTABLE AUDIT LOGS
  // =========================================================================
  it('blocks premature self-issued certificates and allows 100%-completed graduates or admins', async () => {
    const db = internADb();

    // Denied while progress is 20%
    await assertFails(
      setDoc(doc(db, 'certificates', 'cert_premature_1'), {
        certificateId: 'cert_premature_1',
        userId: INTERN_A_UID,
        studentName: 'Intern Alpha',
        internshipDomain: 'Full-Stack Web Development',
        type: 'Completion',
        status: 'valid',
      })
    );

    // Admin advances internship to 100%
    await assertSucceeds(
      updateDoc(doc(adminDb(), 'internships', INTERN_A_UID), {
        progress: 100,
        status: 'completed',
        completedTasks: [1, 2, 3, 4, 5],
        certificateEligible: true,
        updatedAt: NOW_ISO,
      })
    );

    // Allowed after verified 100% completion
    await assertSucceeds(
      setDoc(doc(db, 'certificates', 'cert_valid_1'), {
        certificateId: 'cert_valid_1',
        userId: INTERN_A_UID,
        studentName: 'Intern Alpha',
        internshipDomain: 'Full-Stack Web Development',
        type: 'Completion',
        status: 'valid',
      })
    );
  });

  it('scopes notifications to owner and keeps auditLogs strictly append-only/immutable', async () => {
    const aDb = internADb();
    const bDb = internBDb();

    await assertSucceeds(
      setDoc(doc(aDb, 'notifications', 'notif_a_1'), {
        id: 'notif_a_1',
        userId: INTERN_A_UID,
        title: 'Task Update',
        message: 'Check dashboard',
        type: 'task_unlocked',
        isRead: false,
        createdAt: NOW_ISO,
      })
    );

    await assertSucceeds(updateDoc(doc(aDb, 'notifications', 'notif_a_1'), { isRead: true, readAt: NOW_ISO, updatedAt: NOW_ISO }));
    await assertSucceeds(updateDoc(doc(aDb, 'notifications', 'notif_a_1'), { isDismissed: true, dismissedAt: NOW_ISO, updatedAt: NOW_ISO }));
    await assertFails(updateDoc(doc(aDb, 'notifications', 'notif_a_1'), { message: 'Tampered' }));
    await assertFails(getDoc(doc(bDb, 'notifications', 'notif_a_1')));

    // Audit log immutability even for Admin
    await assertFails(updateDoc(doc(adminDb(), 'auditLogs', 'audit_init_1'), { action: 'ALTERED' }));
    await assertFails(deleteDoc(doc(adminDb(), 'auditLogs', 'audit_init_1')));
  });

  // =========================================================================
  // 5. DYNAMIC PRICING, OFFERS & PURCHASES SECURITY
  // =========================================================================
  it('enforces admin-only writes and valid pricing bounds on paidProducts and offers', async () => {
    const aDb = internADb();
    const admDb = adminDb();

    await assertSucceeds(
      setDoc(doc(admDb, 'paidProducts', 'prod_career_kit'), {
        id: 'prod_career_kit',
        name: 'Career Accelerator Kit',
        category: 'Career Kit',
        originalPrice: 999,
        sellingPrice: 199,
        discountPercentage: 80,
        isActive: true,
        isVisible: true,
        displayOrder: 1,
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
    );

    // Invalid pricing (sellingPrice > originalPrice or negative) must fail even for admin
    await assertFails(
      setDoc(doc(admDb, 'paidProducts', 'prod_invalid_price'), {
        id: 'prod_invalid_price',
        name: 'Invalid Product',
        category: 'Course',
        originalPrice: 100,
        sellingPrice: 200,
        isActive: true,
        isVisible: true,
      })
    );

    // Student cannot create or tamper with paidProducts or offers
    await assertFails(
      updateDoc(doc(aDb, 'paidProducts', 'prod_career_kit'), { sellingPrice: 1 })
    );
    await assertFails(
      setDoc(doc(aDb, 'offers', 'offer_free'), {
        id: 'offer_free',
        title: 'Hacked 100%',
        discountType: 'percentage',
        discountValue: 100,
        couponCode: 'FREE100',
        isActive: true,
      })
    );

    // Admin creates valid offer and hidden product
    await assertSucceeds(
      setDoc(doc(admDb, 'offers', 'offer_launch20'), {
        id: 'offer_launch20',
        title: 'Launch 20% Off',
        discountType: 'percentage',
        discountValue: 20,
        couponCode: 'LAUNCH20',
        minPurchaseAmount: 99,
        usedCount: 0,
        isActive: true,
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
    );

    // Active product readable by authenticated student
    await assertSucceeds(getDoc(doc(aDb, 'paidProducts', 'prod_career_kit')));
    await assertSucceeds(getDoc(doc(aDb, 'offers', 'offer_launch20')));
  });

  it('prevents students from forging successful purchases or reading other students purchases', async () => {
    const aDb = internADb();
    const bDb = internBDb();
    const admDb = adminDb();

    // Student cannot self-create a successful purchase or granted access
    await assertFails(
      setDoc(doc(aDb, 'purchases', `pur_${INTERN_A_UID}_fake`), {
        id: `pur_${INTERN_A_UID}_fake`,
        orderId: 'ord_fake_1',
        userId: INTERN_A_UID,
        productId: 'prod_career_kit',
        productName: 'Career Accelerator Kit',
        originalPrice: 999,
        sellingPriceAtPurchase: 199,
        finalAmount: 0,
        status: 'successful',
        accessStatus: 'granted',
        createdAt: NOW_ISO,
      })
    );

    // Student can create pending purchase only
    await assertSucceeds(
      setDoc(doc(aDb, 'purchases', `pur_${INTERN_A_UID}_1`), {
        id: `pur_${INTERN_A_UID}_1`,
        orderId: 'ord_1',
        userId: INTERN_A_UID,
        productId: 'prod_career_kit',
        productName: 'Career Accelerator Kit',
        originalPrice: 999,
        sellingPriceAtPurchase: 199,
        finalAmount: 199,
        status: 'pending',
        accessStatus: 'none',
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
    );

    // Student cannot self-approve pending -> successful
    await assertFails(
      updateDoc(doc(aDb, 'purchases', `pur_${INTERN_A_UID}_1`), {
        status: 'successful',
        accessStatus: 'granted',
      })
    );

    // Intern B cannot read Intern A's purchase
    await assertFails(getDoc(doc(bDb, 'purchases', `pur_${INTERN_A_UID}_1`)));

    // Admin can verify/grant purchase access
    await assertSucceeds(
      updateDoc(doc(admDb, 'purchases', `pur_${INTERN_A_UID}_1`), {
        status: 'successful',
        accessStatus: 'granted',
        verifiedAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
    );

    // Student can create pending Razorpay purchase without verified payment signature/access
    await assertSucceeds(
      setDoc(doc(aDb, 'purchases', `pur_${INTERN_A_UID}_rzp_1`), {
        id: `pur_${INTERN_A_UID}_rzp_1`,
        orderId: 'order_RzpTest001',
        razorpayOrderId: 'order_RzpTest001',
        paymentGateway: 'razorpay',
        userId: INTERN_A_UID,
        productId: 'prod_career_kit',
        productName: 'Career Accelerator Kit',
        originalPrice: 999,
        sellingPriceAtPurchase: 199,
        finalAmount: 199,
        currency: 'INR',
        status: 'pending',
        accessStatus: 'none',
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
    );

    // Student cannot spoof razorpayPaymentId or razorpaySignature on create or update
    await assertFails(
      setDoc(doc(aDb, 'purchases', `pur_${INTERN_A_UID}_rzp_spoof`), {
        id: `pur_${INTERN_A_UID}_rzp_spoof`,
        orderId: 'order_RzpSpoof',
        razorpayOrderId: 'order_RzpSpoof',
        razorpayPaymentId: 'pay_Spoofed',
        razorpaySignature: 'abc123',
        paymentGateway: 'razorpay',
        userId: INTERN_A_UID,
        productId: 'prod_career_kit',
        productName: 'Career Accelerator Kit',
        originalPrice: 999,
        sellingPriceAtPurchase: 199,
        finalAmount: 199,
        status: 'pending',
        accessStatus: 'none',
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
    );

    // Admin can publish a VirIntern Store digital product with chapters, FAQ & private deliverable metadata
    await assertSucceeds(
      setDoc(doc(admDb, 'paidProducts', 'store_ebook_interview_1'), {
        id: 'store_ebook_interview_1',
        name: 'System Design Interview Playbook',
        subtitle: 'Architecture patterns, trade-offs, and 25 real case studies',
        description: 'Practical interview mastery guide for engineering students.',
        fullDetails: 'Covers distributed caches, sharding, queues, and API design.',
        category: 'Interview Preparation',
        catalogScope: 'store',
        productType: 'ebook',
        originalPrice: 799,
        sellingPrice: 299,
        discountPercentage: 62.58,
        discountAmount: 500,
        features: ['Lifetime access', 'Downloadable PDF edition'],
        whatYouWillLearn: ['Load balancing & caching', 'Database scaling'],
        chapters: ['Chapter 1: Latency vs Throughput', 'Chapter 2: Caching'],
        whoShouldBuy: ['Final-year CS students', 'Backend internship applicants'],
        faq: [{ question: 'Is lifetime access included?', answer: 'Yes.' }],
        digitalFileId: 'asset_private_sysdesign_pdf',
        digitalFileName: 'system-design-playbook.pdf',
        digitalFormat: 'PDF • 180 Pages',
        pageCount: 180,
        accessDuration: 'Lifetime',
        currency: 'INR',
        status: 'published',
        published: true,
        isActive: true,
        active: true,
        isVisible: true,
        visibleToStudents: true,
        isFeatured: true,
        isBestSeller: true,
        isNewArrival: false,
        displayOrder: 2,
        isDeleted: false,
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
    );

    // Non-boolean active / published values rejected by rules
    await assertFails(
      updateDoc(doc(admDb, 'paidProducts', 'store_ebook_interview_1'), {
        active: 'true',
      })
    );

    // Delegated /adminUsers allowlist admin can create, read draft, update, publish, unpublish, soft-delete, and hard-delete paidProducts
    const opsDb = allowlistAdminDb();
    await assertSucceeds(
      setDoc(doc(opsDb, 'paidProducts', 'store_draft_guide_1'), {
        id: 'store_draft_guide_1',
        slug: 'draft-guide-1',
        name: 'Cloud Architecture Notes',
        description: 'Draft handbook for cloud engineers.',
        fullDetails: 'Full cloud architecture handbook.',
        category: 'Programming and Technical Skills',
        catalogScope: 'store',
        productType: 'ebook',
        originalPrice: 599,
        sellingPrice: 249,
        discountPercentage: 58,
        discountAmount: 350,
        status: 'draft',
        published: false,
        isActive: false,
        active: false,
        isVisible: false,
        visibleToStudents: false,
        googleDriveUrl: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWx/view',
        googleDriveFileId: '1AbCdEfGhIjKlMnOpQrStUvWx',
        hasGoogleDriveDelivery: true,
        isDeleted: false,
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
    );

    // Admin can read drafts; students and unauthenticated users cannot
    await assertSucceeds(getDoc(doc(opsDb, 'paidProducts', 'store_draft_guide_1')));
    await assertFails(getDoc(doc(aDb, 'paidProducts', 'store_draft_guide_1')));
    await assertFails(getDoc(doc(unauthDb(), 'paidProducts', 'store_draft_guide_1')));

    // Publish -> visible to authenticated students
    await assertSucceeds(
      updateDoc(doc(opsDb, 'paidProducts', 'store_draft_guide_1'), {
        status: 'published',
        published: true,
        isActive: true,
        active: true,
        isVisible: true,
        visibleToStudents: true,
        updatedAt: NOW_ISO,
      })
    );
    await assertSucceeds(getDoc(doc(aDb, 'paidProducts', 'store_draft_guide_1')));

    // Unpublish -> denied for students again
    await assertSucceeds(
      updateDoc(doc(opsDb, 'paidProducts', 'store_draft_guide_1'), {
        status: 'unpublished',
        published: false,
        isActive: true,
        active: true,
        isVisible: false,
        visibleToStudents: false,
        updatedAt: NOW_ISO,
      })
    );
    await assertFails(getDoc(doc(aDb, 'paidProducts', 'store_draft_guide_1')));

    // Student, unauthenticated user, and unverified-email spoofer cannot create, update, or delete paidProducts
    await assertFails(deleteDoc(doc(aDb, 'paidProducts', 'store_draft_guide_1')));
    await assertFails(
      setDoc(doc(spooferDb(), 'paidProducts', 'store_spoofed_1'), {
        id: 'store_spoofed_1',
        name: 'Spoofed Product',
        category: 'Career Kit',
        originalPrice: 100,
        sellingPrice: 10,
        isActive: true,
        isVisible: true,
      })
    );
    await assertFails(
      setDoc(doc(unauthDb(), 'paidProducts', 'store_unauth_1'), {
        id: 'store_unauth_1',
        name: 'Unauth Product',
        category: 'Career Kit',
        originalPrice: 100,
        sellingPrice: 10,
        isActive: true,
        isVisible: true,
      })
    );

    // Admin soft-delete and hard-delete succeed
    await assertSucceeds(
      updateDoc(doc(opsDb, 'paidProducts', 'store_draft_guide_1'), {
        isDeleted: true,
        status: 'draft',
        published: false,
        isActive: false,
        active: false,
        isVisible: false,
        visibleToStudents: false,
        updatedAt: NOW_ISO,
      })
    );
    await assertFails(getDoc(doc(aDb, 'paidProducts', 'store_draft_guide_1')));
    await assertSucceeds(deleteDoc(doc(opsDb, 'paidProducts', 'store_draft_guide_1')));

    // Student cannot forge verified product reviews directly in Firestore
    await assertFails(
      setDoc(doc(aDb, 'productReviews', 'rev_forged_1'), {
        id: 'rev_forged_1',
        productId: 'store_ebook_interview_1',
        userId: INTERN_A_UID,
        userName: 'Intern Alpha',
        rating: 5,
        comment: 'Forged five star review',
        verifiedPurchase: true,
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
    );

    // Admin/server-approved verified review succeeds and is readable by authenticated students
    await assertSucceeds(
      setDoc(doc(admDb, 'productReviews', 'rev_verified_1'), {
        id: 'rev_verified_1',
        productId: 'store_ebook_interview_1',
        userId: INTERN_A_UID,
        userName: 'Intern Alpha',
        rating: 5,
        comment: 'Clear real-world architecture diagrams and practical trade-offs.',
        verifiedPurchase: true,
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
    );
    await assertSucceeds(getDoc(doc(bDb, 'productReviews', 'rev_verified_1')));
  });

  // =========================================================================
  // 6. COMPANY REGISTRATION & ADMIN VERIFICATION SECURITY
  // =========================================================================
  it('allows pending company registration and blocks self-approval or admin field tampering', async () => {
    const COMPANY_UID = 'company_acme_uid_1';
    const OTHER_COMPANY_UID = 'company_other_uid_2';
    const companyDb = testEnv.authenticatedContext(COMPANY_UID, { email: 'hr@acme.test', email_verified: true }).firestore();
    const otherDb = testEnv.authenticatedContext(OTHER_COMPANY_UID, { email: 'hr@other.test', email_verified: true }).firestore();
    const admDb = adminDb();

    // Company cannot self-create with approved status or talentDiscoveryEnabled: true
    await assertFails(
      setDoc(doc(companyDb, 'companies', COMPANY_UID), {
        id: COMPANY_UID,
        userId: COMPANY_UID,
        name: 'Acme Corp',
        officialEmail: 'hr@acme.test',
        verificationStatus: 'approved',
        talentDiscoveryEnabled: true,
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
    );

    // Company cannot create under another ID (prevents duplicate records per account)
    await assertFails(
      setDoc(doc(companyDb, 'companies', 'duplicate_company_id'), {
        id: 'duplicate_company_id',
        userId: COMPANY_UID,
        name: 'Acme Duplicate',
        officialEmail: 'hr@acme.test',
        verificationStatus: 'pending',
        talentDiscoveryEnabled: false,
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
    );

    // Valid company registration with verificationStatus: 'pending' succeeds
    await assertSucceeds(
      setDoc(doc(companyDb, 'companies', COMPANY_UID), {
        id: COMPANY_UID,
        userId: COMPANY_UID,
        name: 'Acme Corp',
        officialEmail: 'hr@acme.test',
        contactPerson: 'Jordan Lee',
        contactPhone: '+91 9876543210',
        designation: 'Talent Lead',
        industry: 'Software & Technology',
        location: 'Bengaluru, India',
        registrationNumber: 'CIN-U72900KA2024',
        description: 'Engineering internships and full-time roles.',
        verificationStatus: 'pending',
        talentDiscoveryEnabled: false,
        submittedAt: NOW_ISO,
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
    );

    // Pending company cannot read another pending company
    await assertFails(getDoc(doc(otherDb, 'companies', COMPANY_UID)));

    // Pending company cannot self-approve via update or post opportunities
    await assertFails(
      updateDoc(doc(companyDb, 'companies', COMPANY_UID), {
        verificationStatus: 'approved',
        talentDiscoveryEnabled: true,
      })
    );
    await assertFails(
      setDoc(doc(companyDb, 'opportunities', 'opp_unverified_1'), {
        id: 'opp_unverified_1',
        companyId: COMPANY_UID,
        companyName: 'Acme Corp',
        title: 'Bypass Intern',
        approvalStatus: 'pending',
      })
    );

    // Admin can reject with rejectionReason
    await assertSucceeds(
      updateDoc(doc(admDb, 'companies', COMPANY_UID), {
        verificationStatus: 'rejected',
        talentDiscoveryEnabled: false,
        rejectionReason: 'Incomplete CIN registration proof',
        reviewedBy: 'Admin User',
        reviewedByUid: ADMIN_UID,
        reviewedAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
    );

    // Company cannot modify rejectionReason directly
    await assertFails(
      updateDoc(doc(companyDb, 'companies', COMPANY_UID), {
        rejectionReason: 'Cleared by self',
      })
    );

    // Rejected company can resubmit -> pending (never approved)
    await assertSucceeds(
      updateDoc(doc(companyDb, 'companies', COMPANY_UID), {
        registrationNumber: 'CIN-U72900KA2024PTC123456',
        verificationStatus: 'pending',
        talentDiscoveryEnabled: false,
        submittedAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
    );

    // Admin approves company
    await assertSucceeds(
      updateDoc(doc(admDb, 'companies', COMPANY_UID), {
        verificationStatus: 'approved',
        talentDiscoveryEnabled: true,
        reviewedBy: 'Admin User',
        reviewedByUid: ADMIN_UID,
        reviewedAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
    );

    // Approved company can now post pending opportunities (not self-approved)
    await assertSucceeds(
      setDoc(doc(companyDb, 'opportunities', 'opp_verified_1'), {
        id: 'opp_verified_1',
        companyId: COMPANY_UID,
        companyName: 'Acme Corp',
        title: 'Software Intern',
        description: 'Build production React and TypeScript features.',
        locationType: 'Remote',
        deadline: '2027-01-31',
        approvalStatus: 'pending',
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
    );
  });

  // =========================================================================
  // 7. PUBLIC VERIFICATIONS (ZERO-PII) & DOMAIN-KEYED CERTIFICATES
  // =========================================================================
  it('allows zero-PII publicVerifications get while blocking list, PII tampering, premature certs, and student revocation overrides', async () => {
    const dbA = internADb();
    const dbB = internBDb();
    const pubDb = unauthDb();
    const admDb = adminDb();
    const domainId = 'ai-ml';
    const internshipKey = `${INTERN_A_UID}_${domainId}`;
    const offerId = 'VI-OFF-2026-AIML-100201';
    const certId = 'VI-CERT-2026-AIML-100202';

    // Seed domain-keyed internship at 40% progress
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'internships', internshipKey), {
        id: internshipKey,
        userId: INTERN_A_UID,
        domainId,
        domainName: 'AI & ML',
        status: 'active',
        progress: 40,
        completedTasks: [1, 2],
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      });
    });

    // Intern cannot write publicVerifications before issuedDocuments exists
    await assertFails(
      setDoc(doc(dbA, 'publicVerifications', offerId), {
        documentId: offerId,
        documentType: 'offer_letter',
        documentTypeLabel: 'Official Internship Offer Letter',
        studentName: 'Intern A',
        studentIdentifier: 'VI-INT-2026-INTERN',
        domainId,
        domainName: 'AI & ML',
        roleTitle: 'AI Research Intern',
        issueDate: 'Dec 16, 2026',
        durationLabel: '30 Days (1 Month)',
        issuingOrganization: 'VirIntern',
        status: 'valid',
        templateVersion: 1,
        authenticityVerified: true,
      })
    );

    // Intern creates valid offer_letter in issuedDocuments
    await assertSucceeds(
      setDoc(doc(dbA, 'issuedDocuments', offerId), {
        id: offerId,
        documentId: offerId,
        documentType: 'offer_letter',
        userId: INTERN_A_UID,
        studentName: 'Intern A',
        studentIdentifier: 'VI-INT-2026-INTERN',
        internshipId: internshipKey,
        domainId,
        domainName: 'AI & ML',
        roleTitle: 'AI Research Intern',
        templateId: 'ai-ml__offer_letter',
        templateVersion: 1,
        templateSnapshot: { headline: 'Official Offer Letter' },
        issueDate: 'Dec 16, 2026',
        status: 'valid',
      })
    );

    // Intern cannot add PII (userId / userEmail) to publicVerifications
    await assertFails(
      setDoc(doc(dbA, 'publicVerifications', offerId), {
        documentId: offerId,
        documentType: 'offer_letter',
        documentTypeLabel: 'Official Internship Offer Letter',
        studentName: 'Intern A',
        studentIdentifier: 'VI-INT-2026-INTERN',
        userId: INTERN_A_UID,
        domainId,
        domainName: 'AI & ML',
        roleTitle: 'AI Research Intern',
        issueDate: 'Dec 16, 2026',
        durationLabel: '30 Days (1 Month)',
        issuingOrganization: 'VirIntern',
        status: 'valid',
        templateVersion: 1,
        authenticityVerified: true,
      })
    );

    // Other student (Intern B) cannot claim Intern A's publicVerification
    await assertFails(
      setDoc(doc(dbB, 'publicVerifications', offerId), {
        documentId: offerId,
        documentType: 'offer_letter',
        documentTypeLabel: 'Official Internship Offer Letter',
        studentName: 'Intern A',
        studentIdentifier: 'VI-INT-2026-INTERN',
        domainId,
        domainName: 'AI & ML',
        roleTitle: 'AI Research Intern',
        issueDate: 'Dec 16, 2026',
        durationLabel: '30 Days (1 Month)',
        issuingOrganization: 'VirIntern',
        status: 'valid',
        templateVersion: 1,
        authenticityVerified: true,
      })
    );

    // Owner creates clean zero-PII publicVerifications entry
    await assertSucceeds(
      setDoc(doc(dbA, 'publicVerifications', offerId), {
        documentId: offerId,
        documentType: 'offer_letter',
        documentTypeLabel: 'Official Internship Offer Letter',
        studentName: 'Intern A',
        studentIdentifier: 'VI-INT-2026-INTERN',
        domainId,
        domainName: 'AI & ML',
        roleTitle: 'AI Research Intern',
        issueDate: 'Dec 16, 2026',
        durationLabel: '30 Days (1 Month)',
        issuingOrganization: 'VirIntern',
        status: 'valid',
        templateVersion: 1,
        authenticityVerified: true,
      })
    );

    // Unauthenticated public visitor can get a single document ID, but NEVER list or read private collections
    await assertSucceeds(getDoc(doc(pubDb, 'publicVerifications', offerId)));
    await assertFails(getDocs(collection(pubDb, 'publicVerifications')));
    await assertFails(getDoc(doc(pubDb, 'issuedDocuments', offerId)));

    // Certificate creation rejected while progress < 100
    await assertFails(
      setDoc(doc(dbA, 'certificates', certId), {
        certificateId: certId,
        documentId: certId,
        userId: INTERN_A_UID,
        studentName: 'Intern A',
        domainId,
        type: 'Completion',
        status: 'valid',
      })
    );

    // Once domain-keyed internship hits 100%, cert + issuedDocument + publicVerifications succeed
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), 'internships', internshipKey), {
        progress: 100,
        status: 'completed',
      });
    });

    await assertSucceeds(
      setDoc(doc(dbA, 'certificates', certId), {
        certificateId: certId,
        documentId: certId,
        userId: INTERN_A_UID,
        studentName: 'Intern A',
        domainId,
        internshipDomain: 'AI & ML',
        type: 'Completion',
        status: 'valid',
      })
    );

    await assertSucceeds(
      setDoc(doc(dbA, 'issuedDocuments', certId), {
        id: certId,
        documentId: certId,
        documentType: 'certificate',
        userId: INTERN_A_UID,
        studentName: 'Intern A',
        studentIdentifier: 'VI-INT-2026-INTERN',
        internshipId: internshipKey,
        domainId,
        domainName: 'AI & ML',
        roleTitle: 'AI Research Intern',
        templateId: 'ai-ml__certificate',
        templateVersion: 1,
        templateSnapshot: { headline: 'Certificate of Internship Completion' },
        issueDate: 'Dec 16, 2026',
        status: 'valid',
      })
    );

    await assertSucceeds(
      setDoc(doc(dbA, 'publicVerifications', certId), {
        documentId: certId,
        documentType: 'certificate',
        documentTypeLabel: 'Certificate of Internship Completion',
        studentName: 'Intern A',
        studentIdentifier: 'VI-INT-2026-INTERN',
        domainId,
        domainName: 'AI & ML',
        roleTitle: 'AI Research Intern',
        issueDate: 'Dec 16, 2026',
        durationLabel: '30 Days (1 Month)',
        issuingOrganization: 'VirIntern',
        status: 'valid',
        templateVersion: 1,
        authenticityVerified: true,
      })
    );

    // Student cannot mutate or delete publicVerifications
    await assertFails(
      updateDoc(doc(dbA, 'publicVerifications', certId), {
        studentName: 'Tampered Name',
      })
    );

    // Admin can revoke publicVerifications, and inconsistency (revoked + authenticityVerified: true) fails
    await assertFails(
      updateDoc(doc(admDb, 'publicVerifications', certId), {
        status: 'revoked',
        authenticityVerified: true,
      })
    );
    await assertSucceeds(
      updateDoc(doc(admDb, 'publicVerifications', certId), {
        status: 'revoked',
        authenticityVerified: false,
        revokedReason: 'Integrity audit',
        updatedAt: NOW_ISO,
      })
    );

    // Other authenticated students CANNOT read another student's private certificates doc directly
    await assertFails(getDoc(doc(dbB, 'certificates', certId)));
    await assertSucceeds(getDoc(doc(dbA, 'certificates', certId)));
  });

  // =========================================================================
  // 8. SHORTLIST PRIVACY & REFERRAL REWARD INTEGRITY
  // =========================================================================
  it('isolates company shortlists (privateNotes) from students and locks referral reward tampering', async () => {
    const COMPANY_UID = 'company_shortlist_1';
    const UNAPPROVED_COMPANY_UID = 'company_unapproved_2';
    const compDb = testEnv.authenticatedContext(COMPANY_UID, { email: 'talent@acme.test', email_verified: true }).firestore();
    const unapprovedDb = testEnv.authenticatedContext(UNAPPROVED_COMPANY_UID, { email: 'fake@unapproved.test', email_verified: true }).firestore();
    const dbA = internADb();

    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'companies', COMPANY_UID), {
        id: COMPANY_UID,
        userId: COMPANY_UID,
        name: 'Acme Talent Corp',
        officialEmail: 'talent@acme.test',
        verificationStatus: 'approved',
        talentDiscoveryEnabled: true,
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      });
    });

    const shortlistId = `shortlist_${COMPANY_UID}_${INTERN_A_UID}`;
    await assertFails(
      setDoc(doc(unapprovedDb, 'shortlists', `shortlist_${UNAPPROVED_COMPANY_UID}_${INTERN_A_UID}`), {
        id: `shortlist_${UNAPPROVED_COMPANY_UID}_${INTERN_A_UID}`,
        companyId: UNAPPROVED_COMPANY_UID,
        companyName: 'Unapproved Org',
        studentId: INTERN_A_UID,
        studentName: 'Intern Alpha',
        roleOrOpportunityTitle: 'Frontend Intern',
        status: 'shortlisted',
        privateNotes: 'Internal salary expectation note',
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
    );

    // /shortlists MUST reject privateNotes or studentEmail so student-readable records stay safe
    await assertFails(
      setDoc(doc(compDb, 'shortlists', shortlistId), {
        id: shortlistId,
        companyId: COMPANY_UID,
        companyName: 'Acme Talent Corp',
        studentId: INTERN_A_UID,
        studentName: 'Intern Alpha',
        roleOrOpportunityTitle: 'Frontend Intern',
        status: 'shortlisted',
        privateNotes: 'Should be rejected on /shortlists',
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
    );

    await assertSucceeds(
      setDoc(doc(compDb, 'shortlists', shortlistId), {
        id: shortlistId,
        companyId: COMPANY_UID,
        companyName: 'Acme Talent Corp',
        studentId: INTERN_A_UID,
        studentName: 'Intern Alpha',
        roleOrOpportunityTitle: 'Frontend Intern',
        source: 'leaderboard',
        status: 'shortlisted',
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
    );

    await assertSucceeds(
      setDoc(doc(compDb, 'shortlistNotes', shortlistId), {
        id: shortlistId,
        shortlistId,
        companyId: COMPANY_UID,
        studentId: INTERN_A_UID,
        privateNotes: 'Strong TypeScript architecture in Task 3',
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
    );

    // Shortlisted student CAN read their own shortlist status, CANNOT read private notes or another student's shortlist
    await assertSucceeds(getDoc(doc(dbA, 'shortlists', shortlistId)));
    await assertFails(getDoc(doc(internBDb(), 'shortlists', shortlistId)));
    await assertFails(getDoc(doc(dbA, 'shortlistNotes', shortlistId)));

    // Student CANNOT forge referral with rewardAmount > 0 or status: 'purchased'
    await assertFails(
      setDoc(doc(dbA, 'referrals', 'ref_forged_1'), {
        id: 'ref_forged_1',
        referrerUid: INTERN_B_UID,
        referrerCode: 'VIRBETA',
        referredUid: INTERN_A_UID,
        status: 'purchased',
        rewardAmount: 999,
        rewardPaid: true,
        createdAt: NOW_ISO,
      })
    );

    await assertSucceeds(
      setDoc(doc(dbA, 'referrals', 'ref_valid_1'), {
        id: 'ref_valid_1',
        referrerUid: INTERN_B_UID,
        referrerCode: 'VIRBETA',
        referredUid: INTERN_A_UID,
        status: 'signed_up',
        rewardAmount: 0,
        rewardPaid: false,
        createdAt: NOW_ISO,
      })
    );
  });
});
