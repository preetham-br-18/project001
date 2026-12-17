import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  EMAIL_NOT_VERIFIED_LOGIN_MESSAGE,
  EMAIL_VERIFICATION_SENT_MESSAGE,
  buildVerificationActionCodeSettings,
  consumePendingSignupMetadata,
  executeResendVerificationEmail,
  executeVerifiedEmailLogin,
  executeVerifiedEmailRegistration,
  isEmailNotVerifiedError,
  parseEmailVerificationUrlParams,
  savePendingSignupMetadata,
} from './emailVerification.ts';
import { isProtectedAppTab, parseOfficialRoute } from './storeRouting.ts';
import { getFriendlyAuthErrorMessage } from '../firebase/authErrors.ts';

interface MockFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  displayName: string | null;
}

function createMockFirebaseSdk(initialUsers: MockFirebaseUser[] = []) {
  const usersByEmail = new Map<string, MockFirebaseUser>();
  const passwordsByEmail = new Map<string, string>();
  const verifiedStatusStore = new Map<string, boolean>();
  let currentUser: MockFirebaseUser | null = null;
  let sentVerificationCalls: Array<{ uid: string; email: string; url?: string }> = [];
  let signOutCount = 0;
  let reloadCount = 0;
  let simulateUnauthorizedDomainCount = 0;
  let simulateTooManyRequestsOnSend = false;

  for (const u of initialUsers) {
    usersByEmail.set(u.email.toLowerCase(), { ...u });
    passwordsByEmail.set(u.email.toLowerCase(), 'StrongPass123!');
    verifiedStatusStore.set(u.uid, u.emailVerified);
  }

  // Mock global localStorage for Node.js tests
  const storageMap = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (k: string) => (storageMap.has(k) ? storageMap.get(k)! : null),
    setItem: (k: string, v: string) => {
      storageMap.set(k, String(v));
    },
    removeItem: (k: string) => {
      storageMap.delete(k);
    },
  };

  return {
    getCurrentUser: () => currentUser,
    getSignOutCount: () => signOutCount,
    getReloadCount: () => reloadCount,
    getSentVerifications: () => sentVerificationCalls,
    setServerVerified: (email: string, verified: boolean) => {
      const user = usersByEmail.get(email.toLowerCase());
      if (user) {
        verifiedStatusStore.set(user.uid, verified);
      }
    },
    setUnauthorizedDomainOnce: () => {
      simulateUnauthorizedDomainCount = 1;
    },
    setTooManyRequestsOnSend: (val: boolean) => {
      simulateTooManyRequestsOnSend = val;
    },
    sdk: {
      createUserWithEmailAndPassword: async (email: string, password: string) => {
        const clean = email.toLowerCase().trim();
        if (usersByEmail.has(clean)) {
          const err = new Error('auth/email-already-in-use') as Error & { code: string };
          err.code = 'auth/email-already-in-use';
          throw err;
        }
        const user: MockFirebaseUser = {
          uid: `uid_${usersByEmail.size + 1}`,
          email: clean,
          emailVerified: false,
          displayName: null,
        };
        usersByEmail.set(clean, user);
        passwordsByEmail.set(clean, password);
        verifiedStatusStore.set(user.uid, false);
        currentUser = user;
        return { user };
      },
      signInWithEmailAndPassword: async (email: string, password: string) => {
        const clean = email.toLowerCase().trim();
        const stored = usersByEmail.get(clean);
        if (!stored || passwordsByEmail.get(clean) !== password) {
          const err = new Error('auth/invalid-credential') as Error & { code: string };
          err.code = 'auth/invalid-credential';
          throw err;
        }
        // Snapshot emailVerified before reload() just like Firebase SDK does
        const sessionUser: MockFirebaseUser = { ...stored };
        currentUser = sessionUser;
        return { user: sessionUser };
      },
      updateProfile: async (user: MockFirebaseUser, profile: { displayName?: string }) => {
        user.displayName = profile.displayName ?? user.displayName;
        const stored = usersByEmail.get(user.email);
        if (stored) stored.displayName = user.displayName;
      },
      sendEmailVerification: async (user: MockFirebaseUser, settings?: { url?: string }) => {
        if (simulateTooManyRequestsOnSend) {
          const err = new Error('Too many requests') as Error & { code: string };
          err.code = 'auth/too-many-requests';
          throw err;
        }
        if (settings?.url && simulateUnauthorizedDomainCount > 0) {
          simulateUnauthorizedDomainCount -= 1;
          const err = new Error('Domain not authorized') as Error & { code: string };
          err.code = 'auth/unauthorized-domain';
          throw err;
        }
        sentVerificationCalls.push({
          uid: user.uid,
          email: user.email,
          url: settings?.url,
        });
      },
      reload: async (user: MockFirebaseUser) => {
        reloadCount += 1;
        const latestVerified = verifiedStatusStore.get(user.uid) ?? false;
        user.emailVerified = latestVerified;
        const stored = usersByEmail.get(user.email);
        if (stored) stored.emailVerified = latestVerified;
      },
      signOut: async () => {
        signOutCount += 1;
        currentUser = null;
      },
      getCurrentUser: () => currentUser,
    },
  };
}

describe('Firebase Email Verification System (All 7 Scenarios)', () => {
  beforeEach(() => {
    delete (globalThis as any).localStorage;
  });

  it('Scenario 1: New user signup creates account, sends verification email, stores signup role safely, and signs user out', async () => {
    const env = createMockFirebaseSdk();
    const res = await executeVerifiedEmailRegistration(
      {
        name: 'Ananya Sharma',
        email: 'Ananya.Sharma@Example.com',
        password: 'Password123!',
        role: 'company',
        referralCode: 'VIR9001',
        origin: 'https://virintern.org',
      },
      env.sdk
    );

    assert.equal(res.requiresEmailVerification, true);
    assert.equal(res.email, 'ananya.sharma@example.com');
    assert.equal(res.message, EMAIL_VERIFICATION_SENT_MESSAGE);
    assert.equal(env.getSentVerifications().length, 1);
    assert.equal(
      env.getSentVerifications()[0].url,
      'https://virintern.org/?emailVerified=1'
    );
    // Critical: newly signed up unverified user MUST NOT stay signed in
    assert.equal(env.getCurrentUser(), null);
    assert.equal(env.getSignOutCount(), 1);

    // Verify role/referral metadata is preserved without storing password
    const pendingMeta = consumePendingSignupMetadata(res.uid);
    assert.equal(pendingMeta?.role, 'company');
    assert.equal(pendingMeta?.referredBy, 'VIR9001');
    assert.equal(pendingMeta?.name, 'Ananya Sharma');
    assert.equal((pendingMeta as any)?.password, undefined);

    // Fallback check when custom action domain is not yet allowlisted in Firebase Console
    env.setUnauthorizedDomainOnce();
    const res2 = await executeVerifiedEmailRegistration(
      {
        name: 'Rohan Patel',
        email: 'rohan@example.com',
        password: 'Password123!',
        origin: 'https://preview-unlisted.run.app',
      },
      env.sdk
    );
    assert.equal(res2.requiresEmailVerification, true);
    assert.equal(env.getSentVerifications().length, 2);
    assert.equal(env.getSentVerifications()[1].url, undefined);
    assert.equal(env.getCurrentUser(), null);
  });

  it('Scenario 2: Unverified user tries to log in -> reload() checks emailVerified=false -> immediately signed out with exact error', async () => {
    const env = createMockFirebaseSdk([
      {
        uid: 'uid_unverified_1',
        email: 'unverified@virintern.org',
        emailVerified: false,
        displayName: 'Unverified Intern',
      },
    ]);

    await assert.rejects(
      async () =>
        executeVerifiedEmailLogin(
          { email: 'unverified@virintern.org', password: 'StrongPass123!' },
          env.sdk
        ),
      (err: any) => {
        assert.equal(err.message, EMAIL_NOT_VERIFIED_LOGIN_MESSAGE);
        assert.equal(isEmailNotVerifiedError(err), true);
        return true;
      }
    );

    assert.equal(env.getReloadCount(), 1);
    assert.equal(env.getSignOutCount(), 1);
    assert.equal(env.getCurrentUser(), null);
  });

  it('Scenario 3: User clicks Resend Verification Email -> sends new link cleanly and handles auth/too-many-requests', async () => {
    const env = createMockFirebaseSdk([
      {
        uid: 'uid_unverified_2',
        email: 'resend@virintern.org',
        emailVerified: false,
        displayName: 'Resend Tester',
      },
    ]);

    const resendRes = await executeResendVerificationEmail(
      {
        email: 'resend@virintern.org',
        password: 'StrongPass123!',
        origin: 'https://virintern.org',
      },
      env.sdk
    );

    assert.equal(resendRes.status, 'sent');
    assert.equal(env.getSentVerifications().length, 1);
    assert.equal(env.getCurrentUser(), null);
    assert.equal(env.getSignOutCount(), 1);

    // Simulate Firebase rate limit on rapid resend
    env.setTooManyRequestsOnSend(true);
    await assert.rejects(
      async () =>
        executeResendVerificationEmail(
          { email: 'resend@virintern.org', password: 'StrongPass123!' },
          env.sdk
        ),
      (err: any) => {
        assert.equal(err.code, 'auth/too-many-requests');
        assert.ok(getFriendlyAuthErrorMessage(err).toLowerCase().includes('wait'));
        return true;
      }
    );
    // Still must not leave unverified user signed in!
    assert.equal(env.getCurrentUser(), null);
  });

  it('Scenario 4 & 5: User verifies email (including verification URL action parsing) and logs in successfully', async () => {
    const env = createMockFirebaseSdk([
      {
        uid: 'uid_verify_flow',
        email: 'freshlyverified@virintern.org',
        emailVerified: false,
        displayName: 'Freshly Verified',
      },
    ]);

    // Step 4a: Firebase verifyEmail action URL parsing
    const parsedAction = parseEmailVerificationUrlParams('?mode=verifyEmail&oobCode=OOB_12345&lang=en');
    assert.equal(parsedAction.isVerifyEmailAction, true);
    assert.equal(parsedAction.oobCode, 'OOB_12345');

    const parsedRedirect = parseEmailVerificationUrlParams('?emailVerified=1');
    assert.equal(parsedRedirect.hasVerifiedRedirectFlag, true);

    // Expired/invalid link friendly messages
    assert.ok(
      getFriendlyAuthErrorMessage({ code: 'auth/expired-action-code' })
        .toLowerCase()
        .includes('expired')
    );
    assert.ok(
      getFriendlyAuthErrorMessage({ code: 'auth/invalid-action-code' })
        .toLowerCase()
        .includes('invalid')
    );

    // Step 4b: Server marks user emailVerified=true -> reload() picks it up and login succeeds
    env.setServerVerified('freshlyverified@virintern.org', true);
    const loggedInUser = await executeVerifiedEmailLogin(
      { email: 'freshlyverified@virintern.org', password: 'StrongPass123!' },
      env.sdk
    );
    assert.equal(loggedInUser.uid, 'uid_verify_flow');
    assert.equal(loggedInUser.emailVerified, true);
    assert.equal(env.getCurrentUser()?.uid, 'uid_verify_flow');
    assert.equal(env.getSignOutCount(), 0);
  });

  it('Scenario 6: ActionCodeSettings and Google Sign-In verified flow', () => {
    const settings = buildVerificationActionCodeSettings('https://virintern.vercel.app/');
    assert.deepEqual(settings, {
      url: 'https://virintern.vercel.app/?emailVerified=1',
      handleCodeInApp: false,
    });
    assert.equal(buildVerificationActionCodeSettings(''), undefined);

    // Verify AuthContext preserves Google Sign-In without sending unnecessary verification emails for verified Google accounts
    const authCtxSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/contexts/AuthContext.tsx'),
      'utf8'
    );
    assert.match(authCtxSource, /signInWithPopup\(firebaseAuth, googleProvider\)/);
    assert.match(authCtxSource, /getRedirectResult\(auth\)/);
    assert.match(authCtxSource, /if \(!cred\.user\.emailVerified\)/);
  });

  it('Scenario 7: Direct protected route access & Firestore rules block unverified users', () => {
    // Direct URL parsing marks /dashboard, /admin, /company, /career, /opportunities, /profile and ?tab=career as protected
    assert.equal(isProtectedAppTab(parseOfficialRoute('/dashboard', '').tab), true);
    assert.equal(isProtectedAppTab(parseOfficialRoute('/admin', '').tab), true);
    assert.equal(isProtectedAppTab(parseOfficialRoute('/company', '').tab), true);
    assert.equal(isProtectedAppTab(parseOfficialRoute('/', '?tab=career').tab), true);
    assert.equal(isProtectedAppTab(parseOfficialRoute('/', '?tab=opportunities').tab), true);
    assert.equal(isProtectedAppTab(parseOfficialRoute('/domains', '').tab), false);
    assert.equal(isProtectedAppTab(parseOfficialRoute('/store', '').tab), false);

    // Static verification that Firestore rules require email_verified == true in isAuthenticated()
    const rulesSource = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    assert.match(
      rulesSource,
      /function isAuthenticated\(\)\s*\{\s*return request\.auth != null &&[\s\S]*?request\.auth\.token\.email_verified == true;\s*\}/
    );

    // Verify AuthContext guards session resolution and Firestore helper checks emailVerified
    const authCtxSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/contexts/AuthContext.tsx'),
      'utf8'
    );
    assert.match(authCtxSource, /if \(!fbUser\.emailVerified\)/);
    const fbSource = fs.readFileSync(path.resolve(process.cwd(), 'src/firebase/firebase.ts'), 'utf8');
    assert.match(fbSource, /auth\.currentUser\.emailVerified/);

    // Verify savePendingSignupMetadata does not write passwords
    createMockFirebaseSdk();
    savePendingSignupMetadata('uid_safe', {
      name: 'Safe User',
      role: 'student',
      referredBy: 'VIR1111',
    });
    const consumed = consumePendingSignupMetadata('uid_safe');
    assert.equal(consumed?.role, 'student');
    assert.equal(consumed?.referredBy, 'VIR1111');
    assert.equal(consumePendingSignupMetadata('uid_safe'), null);
  });
});
