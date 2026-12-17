import type { ActionCodeSettings, User as FirebaseUser } from 'firebase/auth';
import type { UserProfile, UserRole } from '../types.ts';
import { extractFirebaseErrorCode } from '../firebase/authErrors.ts';

export const EMAIL_VERIFICATION_SENT_MESSAGE =
  'Verification email sent! Please check your inbox and verify your email address to activate your VirIntern account.';

export const EMAIL_NOT_VERIFIED_LOGIN_MESSAGE =
  'Your email address is not verified. Please verify your email before logging in.';

export const RESEND_COOLDOWN_SECONDS = 60;

const PENDING_SIGNUP_STORAGE_PREFIX = 'virintern_pending_signup_';

export interface PendingSignupMetadata {
  name?: string;
  role?: UserRole;
  referredBy?: string;
  createdAt?: string;
}

export interface EmailVerificationUrlAction {
  mode: string | null;
  oobCode: string | null;
  isVerifyEmailAction: boolean;
  hasVerifiedRedirectFlag: boolean;
}

export function createEmailVerificationError(
  message: string = EMAIL_NOT_VERIFIED_LOGIN_MESSAGE,
  code: string = 'auth/email-not-verified'
): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

export function isEmailNotVerifiedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = extractFirebaseErrorCode(err);
  if (code === 'auth/email-not-verified') return true;
  const msg = err instanceof Error ? err.message : String((err as any).message || '');
  return msg.includes(EMAIL_NOT_VERIFIED_LOGIN_MESSAGE);
}

export function buildVerificationActionCodeSettings(
  originInput?: string
): ActionCodeSettings | undefined {
  const origin =
    originInput ||
    (typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '');
  if (!origin || !/^https?:\/\//i.test(origin)) {
    return undefined;
  }
  return {
    url: `${origin.replace(/\/+$/, '')}/?emailVerified=1`,
    handleCodeInApp: false,
  };
}

export function parseEmailVerificationUrlParams(searchInput: string): EmailVerificationUrlAction {
  const params = new URLSearchParams(searchInput || '');
  const mode = params.get('mode')?.trim() || null;
  const oobCode = params.get('oobCode')?.trim() || null;
  const emailVerifiedParam = params.get('emailVerified')?.trim() || null;
  return {
    mode,
    oobCode,
    isVerifyEmailAction: Boolean(mode === 'verifyEmail' && oobCode),
    hasVerifiedRedirectFlag: emailVerifiedParam === '1' || emailVerifiedParam === 'true',
  };
}

export function savePendingSignupMetadata(uid: string, data: PendingSignupMetadata): void {
  if (!uid || typeof localStorage === 'undefined') return;
  try {
    const sanitized: PendingSignupMetadata = {
      name: data.name?.trim() || undefined,
      role: data.role === 'company' ? 'company' : 'student',
      referredBy: data.referredBy?.trim() || undefined,
      createdAt: data.createdAt || new Date().toISOString(),
    };
    localStorage.setItem(`${PENDING_SIGNUP_STORAGE_PREFIX}${uid}`, JSON.stringify(sanitized));
  } catch {
    // Ignore storage quota / privacy mode failures
  }
}

export function readPendingSignupMetadata(uid: string): PendingSignupMetadata | null {
  if (!uid || typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(`${PENDING_SIGNUP_STORAGE_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingSignupMetadata;
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch {
    return null;
  }
}

export function consumePendingSignupMetadata(uid: string): Partial<UserProfile> | null {
  const pending = readPendingSignupMetadata(uid);
  if (!pending) return null;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(`${PENDING_SIGNUP_STORAGE_PREFIX}${uid}`);
    }
  } catch {}
  return {
    ...(pending.name ? { name: pending.name } : {}),
    ...(pending.role ? { role: pending.role === 'company' ? 'company' : 'student' } : {}),
    ...(pending.referredBy ? { referredBy: pending.referredBy } : {}),
  };
}

export async function sendVerificationWithDomainFallback<U extends Pick<FirebaseUser, 'email'>>(
  user: U,
  sendFn: (u: U, settings?: ActionCodeSettings) => Promise<void>,
  originInput?: string
): Promise<void> {
  const settings = buildVerificationActionCodeSettings(originInput);
  if (!settings) {
    await sendFn(user);
    return;
  }
  try {
    await sendFn(user, settings);
  } catch (err) {
    const code = extractFirebaseErrorCode(err);
    if (
      code === 'auth/unauthorized-domain' ||
      code === 'auth/invalid-continue-uri' ||
      code === 'auth/missing-continue-uri'
    ) {
      await sendFn(user);
      return;
    }
    throw err;
  }
}

export interface EmailVerificationSdkAdapter<U extends Pick<FirebaseUser, 'uid' | 'email' | 'emailVerified' | 'displayName'>> {
  createUserWithEmailAndPassword: (email: string, password: string) => Promise<{ user: U }>;
  signInWithEmailAndPassword: (email: string, password: string) => Promise<{ user: U }>;
  updateProfile: (user: U, profile: { displayName?: string }) => Promise<void>;
  sendEmailVerification: (user: U, settings?: ActionCodeSettings) => Promise<void>;
  reload: (user: U) => Promise<void>;
  signOut: () => Promise<void>;
  applyActionCode?: (oobCode: string) => Promise<void>;
  getCurrentUser?: () => U | null;
}

export interface RegisterVerificationResult {
  requiresEmailVerification: true;
  email: string;
  uid: string;
  message: string;
}

export async function executeVerifiedEmailRegistration<
  U extends Pick<FirebaseUser, 'uid' | 'email' | 'emailVerified' | 'displayName'>
>(
  params: {
    name: string;
    email: string;
    password: string;
    role?: UserRole;
    referralCode?: string;
    origin?: string;
  },
  sdk: Pick<
    EmailVerificationSdkAdapter<U>,
    'createUserWithEmailAndPassword' | 'updateProfile' | 'sendEmailVerification' | 'signOut'
  >
): Promise<RegisterVerificationResult> {
  const cleanEmail = params.email.trim().toLowerCase();
  const cleanName = params.name.trim() || cleanEmail.split('@')[0];
  const requestedRole: UserRole = params.role === 'company' ? 'company' : 'student';

  if (!cleanEmail || !cleanEmail.includes('@')) {
    throw new Error('Please enter a valid email address.');
  }
  if (!params.password || params.password.length < 6) {
    throw new Error('Password must be at least 6 characters long.');
  }

  const cred = await sdk.createUserWithEmailAndPassword(cleanEmail, params.password);
  try {
    await sdk.updateProfile(cred.user, { displayName: cleanName }).catch(() => {});
    savePendingSignupMetadata(cred.user.uid, {
      name: cleanName,
      role: requestedRole,
      referredBy: params.referralCode?.trim() || undefined,
    });
    await sendVerificationWithDomainFallback(cred.user, sdk.sendEmailVerification, params.origin);
  } finally {
    // Unverified newly-created users MUST NOT remain signed in or access the dashboard
    await sdk.signOut().catch(() => {});
  }

  return {
    requiresEmailVerification: true,
    email: cleanEmail,
    uid: cred.user.uid,
    message: EMAIL_VERIFICATION_SENT_MESSAGE,
  };
}

export async function executeVerifiedEmailLogin<
  U extends Pick<FirebaseUser, 'uid' | 'email' | 'emailVerified' | 'displayName'>
>(
  params: {
    email: string;
    password: string;
  },
  sdk: Pick<
    EmailVerificationSdkAdapter<U>,
    'signInWithEmailAndPassword' | 'reload' | 'signOut'
  >
): Promise<U> {
  const cleanEmail = params.email.trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes('@')) {
    throw new Error('Please enter a valid email address.');
  }
  if (!params.password) {
    throw new Error('Please enter your password.');
  }

  const cred = await sdk.signInWithEmailAndPassword(cleanEmail, params.password);
  await sdk.reload(cred.user);

  if (!cred.user.emailVerified) {
    await sdk.signOut().catch(() => {});
    throw createEmailVerificationError(EMAIL_NOT_VERIFIED_LOGIN_MESSAGE, 'auth/email-not-verified');
  }

  return cred.user;
}

export interface ResendVerificationOutcome<U> {
  status: 'sent' | 'already_verified';
  email: string;
  message: string;
  user?: U;
}

export async function executeResendVerificationEmail<
  U extends Pick<FirebaseUser, 'uid' | 'email' | 'emailVerified' | 'displayName'>
>(
  params: {
    email: string;
    password?: string;
    origin?: string;
  },
  sdk: Pick<
    EmailVerificationSdkAdapter<U>,
    'signInWithEmailAndPassword' | 'sendEmailVerification' | 'reload' | 'signOut' | 'getCurrentUser'
  >
): Promise<ResendVerificationOutcome<U>> {
  const cleanEmail = params.email.trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes('@')) {
    throw new Error('Please enter your registered email address.');
  }

  const activeCurrent = sdk.getCurrentUser?.() ?? null;
  if (activeCurrent && (activeCurrent.email || '').toLowerCase().trim() === cleanEmail) {
    await sdk.reload(activeCurrent);
    if (activeCurrent.emailVerified) {
      return {
        status: 'already_verified',
        email: cleanEmail,
        message: 'Your email address is already verified! Signing you in now.',
        user: activeCurrent,
      };
    }
    try {
      await sendVerificationWithDomainFallback(activeCurrent, sdk.sendEmailVerification, params.origin);
    } finally {
      await sdk.signOut().catch(() => {});
    }
    return {
      status: 'sent',
      email: cleanEmail,
      message: `A new verification link has been sent to ${cleanEmail}. Please check your inbox and spam folder.`,
    };
  }

  if (!params.password) {
    throw createEmailVerificationError(
      'Enter your password on the Sign In screen and submit again to resend the verification email.',
      'auth/password-required-for-resend'
    );
  }

  const cred = await sdk.signInWithEmailAndPassword(cleanEmail, params.password);
  await sdk.reload(cred.user);

  if (cred.user.emailVerified) {
    return {
      status: 'already_verified',
      email: cleanEmail,
      message: 'Your email address is already verified! Signing you in now.',
      user: cred.user,
    };
  }

  try {
    await sendVerificationWithDomainFallback(cred.user, sdk.sendEmailVerification, params.origin);
  } finally {
    await sdk.signOut().catch(() => {});
  }

  return {
    status: 'sent',
    email: cleanEmail,
    message: `A new verification link has been sent to ${cleanEmail}. Please check your inbox and spam folder.`,
  };
}
