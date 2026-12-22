import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut,
  updateProfile,
  reload,
  applyActionCode,
  User as FirebaseUser,
} from 'firebase/auth';
import { auth, googleProvider } from '../firebase/firebase';
import {
  firebaseConfig,
  isAuthorizedAdmin,
  isBootstrapAdminEmail,
  isFirebaseConfigured,
} from '../firebase/config';
import {
  extractFirebaseErrorCode,
  getFriendlyAuthErrorMessage,
} from '../firebase/authErrors';
import { AdminPermission, AdminUserRecord, UserProfile, UserRole } from '../types';
import {
  dataService,
  FULL_ADMIN_PERMISSIONS,
  isActiveAdminRecord,
} from '../services/dataService';
import {
  EMAIL_NOT_VERIFIED_LOGIN_MESSAGE,
  RegisterVerificationResult,
  consumePendingSignupMetadata,
  createEmailVerificationError,
  executeResendVerificationEmail,
  executeVerifiedEmailLogin,
  executeVerifiedEmailRegistration,
  isEmailNotVerifiedError,
  sendVerificationWithDomainFallback,
} from '../utils/emailVerification';

export interface ResendVerificationResult {
  status: 'sent' | 'already_verified';
  message: string;
  user?: UserProfile;
}

export interface VerificationStatusCheckResult {
  verified: boolean;
  message: string;
  user?: UserProfile;
}

export interface VerifyEmailActionResult {
  status: 'verified' | 'already_verified';
  message: string;
}

interface AuthContextValue {
  user: UserProfile | null;
  firebaseUser: FirebaseUser | null;
  adminRecord: AdminUserRecord | null;
  loading: boolean;
  authError: string | null;
  clearAuthError: () => void;
  isAdmin: boolean;
  isEmailVerified: boolean;
  pendingVerificationEmail: string | null;
  clearPendingVerification: () => void;
  isFirebaseReady: boolean;
  hasAdminPermission: (permission: AdminPermission) => boolean;
  loginWithEmail: (email: string, password: string) => Promise<UserProfile>;
  registerWithEmail: (params: {
    name: string;
    email: string;
    password: string;
    role?: UserRole;
    referralCode?: string;
  }) => Promise<RegisterVerificationResult>;
  resendVerificationEmail: (email: string, password?: string) => Promise<ResendVerificationResult>;
  checkEmailVerificationStatus: (
    email?: string,
    password?: string
  ) => Promise<VerificationStatusCheckResult>;
  verifyEmailActionCode: (oobCode: string) => Promise<VerifyEmailActionResult>;
  resetPassword: (email: string) => Promise<void>;
  loginWithGoogle: (role?: UserRole) => Promise<UserProfile | null>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  updateLocalUser: (updated: UserProfile) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const SESSION_STORAGE_KEY = 'virintern_active_session_user';
const PENDING_GOOGLE_ROLE_KEY = 'virintern_pending_google_role';

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Do not hydrate unverified cached sessions before Firebase Auth confirms emailVerified === true
  const [user, setUser] = useState<UserProfile | null>(null);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [adminRecord, setAdminRecord] = useState<AdminUserRecord | null>(null);
  const [hasAdminCustomClaim, setHasAdminCustomClaim] = useState(false);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [pendingVerificationEmail, setPendingVerificationEmail] = useState<string | null>(null);

  // Prevent race conditions between explicit login/signup/redirect calls and onAuthStateChanged
  const inFlightResolutionRef = useRef<Map<string, Promise<UserProfile>>>(new Map());
  const pendingOverridesRef = useRef<Partial<UserProfile> | null>(null);
  // Holds credentials strictly in React memory during active confirmation/blocked-login modal interaction
  const pendingCredentialsRef = useRef<{ email: string; password: string } | null>(null);
  const suppressUnverifiedSignOutRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  const clearPendingVerification = useCallback(() => {
    pendingCredentialsRef.current = null;
    if (mountedRef.current) {
      setPendingVerificationEmail(null);
    }
  }, []);

  const persistSessionUser = useCallback((profile: UserProfile | null) => {
    if (!mountedRef.current) return;
    setUser(profile);
    try {
      if (profile) {
        localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(profile));
      } else {
        localStorage.removeItem(SESSION_STORAGE_KEY);
      }
    } catch {}
  }, []);

  const assertFirebaseAuthReady = () => {
    if (!isFirebaseConfigured || !auth) {
      throw new Error(
        `Firebase Web SDK credentials for project "${firebaseConfig.projectId}" are missing. Add VITE_FIREBASE_API_KEY, VITE_FIREBASE_MESSAGING_SENDER_ID, and VITE_FIREBASE_APP_ID to .env.local (or firebase-applet-config.json) and restart the server.`
      );
    }
    return auth;
  };

  const resolveAuthenticatedSession = useCallback(
    async (
      fbUser: FirebaseUser,
      options?: {
        source?: 'login' | 'register' | 'google' | 'redirect' | 'auth-state-change';
        overrides?: Partial<UserProfile>;
      }
    ): Promise<UserProfile> => {
      if (!fbUser.emailVerified) {
        if (auth) {
          await signOut(auth).catch(() => {});
        }
        dataService.clearSession();
        if (mountedRef.current) {
          setFirebaseUser(null);
          setAdminRecord(null);
          setHasAdminCustomClaim(false);
          persistSessionUser(null);
        }
        throw createEmailVerificationError(
          EMAIL_NOT_VERIFIED_LOGIN_MESSAGE,
          'auth/email-not-verified'
        );
      }

      const uid = fbUser.uid;
      const existingInFlight = inFlightResolutionRef.current.get(uid);
      if (existingInFlight) {
        return existingInFlight;
      }

      const consumedSignupOverrides = consumePendingSignupMetadata(uid) || undefined;
      const mergedOverrides: Partial<UserProfile> | undefined =
        options?.overrides || pendingOverridesRef.current || consumedSignupOverrides || undefined;

      const task = (async (): Promise<UserProfile> => {
        const email = (fbUser.email || mergedOverrides?.email || '').toLowerCase().trim();

        console.info('[AUTH] User profile fetching started', {
          uid,
          source: options?.source || 'session',
        });

        const [profileLookup, adminLookup, tokenResult] = await Promise.all([
          dataService.getUserProfileWithStatus(uid),
          dataService.getAdminUserRecordWithStatus(uid),
          fbUser.getIdTokenResult().catch(() => null),
        ]);

        if (profileLookup.errorCode) {
          console.warn('[AUTH] Firestore profile fetch note', {
            operation: 'getUserProfile',
            code: profileLookup.errorCode,
            uid,
          });
        }

        const existing = profileLookup.user;
        const adminDoc = adminLookup.record;

        console.info('[AUTH] User role verification started', { uid });

        if (adminLookup.errorCode && adminLookup.errorCode !== 'not-found') {
          console.warn('[AUTH] Admin record lookup note', {
            operation: 'getAdminUserRecord',
            code: adminLookup.errorCode,
            uid,
          });
        }

        const emailVerified = Boolean(fbUser.emailVerified);
        const hasAdminClaim = Boolean(
          tokenResult?.claims?.admin === true || tokenResult?.claims?.role === 'admin'
        );
        const isBootstrapAdmin = isAuthorizedAdmin(uid, email, emailVerified);
        const isAllowlistAdmin = isActiveAdminRecord(adminDoc) || hasAdminClaim;
        const matchesBootstrapEmail = isBootstrapAdminEmail(email);
        const isExplicitlyDisabledAdmin = Boolean(
          adminDoc && !isActiveAdminRecord(adminDoc) && !hasAdminClaim && !isBootstrapAdmin
        );
        const isUnverifiedAdminEmail = Boolean(
          matchesBootstrapEmail && !isBootstrapAdmin && !isAllowlistAdmin
        );
        const profileClaimedAdmin =
          existing?.role === 'admin' && !isBootstrapAdmin && !isAllowlistAdmin;

        if (isExplicitlyDisabledAdmin || isUnverifiedAdminEmail || profileClaimedAdmin) {
          const denialCode =
            adminLookup.errorCode ||
            (isExplicitlyDisabledAdmin
              ? 'admin-inactive'
              : isUnverifiedAdminEmail
              ? 'admin-email-unverified'
              : 'admin-record-missing');
          console.error('[AUTH] Admin/student verification completed (admin access denied)', {
            operation: 'verifyAdminRole',
            code: denialCode,
            uid,
            emailVerified,
          });

          const denialMessage = isExplicitlyDisabledAdmin
            ? 'Administrator access denied: your admin account is currently inactive or suspended. Please contact a super administrator.'
            : isUnverifiedAdminEmail
            ? `Administrator access requires a verified email address in Firebase Auth (email_verified=true) or an active adminUsers/${uid} record. Sign in with Google or verify ${email} before accessing the Admin Portal.`
            : adminLookup.errorCode === 'permission-denied'
            ? 'Administrator verification failed due to Firestore permissions (permission-denied). Please ensure Firestore rules are deployed for adminUsers.'
            : 'Administrator authorization failed: no active admin record was found in adminUsers for this account.';

          dataService.setVerifiedAdminUid(uid, false);
          if (auth) {
            await signOut(auth).catch(() => {});
          }
          if (mountedRef.current) {
            setFirebaseUser(null);
            setAdminRecord(null);
            setHasAdminCustomClaim(false);
            persistSessionUser(null);
            setAuthError(denialMessage);
          }
          const denialErr = new Error(denialMessage) as Error & { code?: string };
          denialErr.code = denialCode;
          throw denialErr;
        }

        const adminCheck = isBootstrapAdmin || isAllowlistAdmin;
        dataService.setVerifiedAdminUid(uid, adminCheck);
        const fallbackNonAdminRole: UserRole =
          mergedOverrides?.role && mergedOverrides.role !== 'admin'
            ? mergedOverrides.role
            : existing?.role && existing.role !== 'admin'
            ? existing.role
            : 'student';

        const resolvedRole: UserRole = adminCheck ? 'admin' : fallbackNonAdminRole;

        console.info('[AUTH] Admin/student verification completed', {
          uid,
          role: resolvedRole,
          isAdmin: adminCheck,
          profileFound: Boolean(existing),
          fromFirestore: profileLookup.fromFirestore,
        });

        let resolvedProfile: UserProfile;

        if (existing) {
          // Preserve existing student/user profile data without overwriting Firestore fields on login
          const existingValidName =
            existing.name &&
            existing.name.toLowerCase() !== 'student' &&
            existing.name.toLowerCase() !== 'intern'
              ? existing.name
              : undefined;

          const resolvedPhotoUrl =
            existing.photoURL !== undefined
              ? existing.photoURL || undefined
              : fbUser.photoURL || undefined;

          resolvedProfile = {
            ...existing,
            uid,
            email: email || existing.email || '',
            name:
              mergedOverrides?.name ||
              existingValidName ||
              fbUser.displayName ||
              adminDoc?.name ||
              (email ? email.split('@')[0] : 'Student'),
            photoURL: resolvedPhotoUrl,
            role: resolvedRole,
          };

          // Always sync local cache & Express store non-blockingly; backfill Firestore only if missing remotely
          if (profileLookup.fromFirestore) {
            dataService.syncUserLocalAndServer(resolvedProfile);
          } else {
            dataService.syncUserLocalAndServer(resolvedProfile);
            void dataService.saveUser(resolvedProfile);
          }
        } else {
          // First verified login: construct and persist initial user profile safely without altering existing UID
          const now = new Date().toISOString();
          const resolvedName =
            mergedOverrides?.name ||
            fbUser.displayName ||
            adminDoc?.name ||
            (email ? email.split('@')[0] : 'Student');

          resolvedProfile = {
            uid,
            name: resolvedName,
            email,
            photoURL: fbUser.photoURL || undefined,
            role: resolvedRole,
            referralCode: `VIR${Math.floor(1000 + Math.random() * 9000)}`,
            referredBy: mergedOverrides?.referredBy,
            internshipStatus: 'none',
            progress: 0,
            agreementAccepted: false,
            hasPaidPackage: false,
            isSuspended: false,
            consentShareProfile: true,
            consentShareResume: true,
            createdAt: now,
            updatedAt: now,
          };

          await dataService.saveUser(resolvedProfile);

          void dataService
            .addNotification({
              userId: uid,
              title: 'Welcome to VirIntern! 🎉',
              message:
                resolvedRole === 'company'
                  ? 'Your company account is active. Complete company verification in the Recruiter Portal to unlock Talent Discovery, Job Postings, and Leaderboard Shortlisting.'
                  : 'Your VirIntern portal is active. Explore domain milestones, submit verified projects, and track opportunities from one place.',
              type: 'system',
              recipientRole: resolvedRole,
              eventKey: `welcome_${uid}`,
              link: resolvedRole === 'company' ? 'company' : resolvedRole === 'admin' ? 'admin' : 'dashboard',
            })
            .catch(() => {});

          if (mergedOverrides?.referredBy) {
            void dataService
              .trackReferralSignup(mergedOverrides.referredBy, resolvedProfile)
              .catch(() => {});
          }
        }

        let effectiveAdminDoc: AdminUserRecord | null = adminDoc;
        if (isBootstrapAdmin && !effectiveAdminDoc) {
          const bootstrapAdminRecord: AdminUserRecord = {
            uid,
            email: email || 'preethamirl@gmail.com',
            name: resolvedProfile.name || 'VirIntern Administrator',
            role: 'super_admin',
            status: 'active',
            active: true,
            permissions: FULL_ADMIN_PERMISSIONS,
            grantedBy: uid,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
          effectiveAdminDoc = bootstrapAdminRecord;
          void dataService.saveAdminUserRecord(bootstrapAdminRecord).catch((err) => {
            console.warn('[AUTH] Unable to backfill bootstrap adminUsers record', {
              uid,
              email,
              message: err instanceof Error ? err.message : String(err),
            });
          });
        }

        if (mountedRef.current) {
          setFirebaseUser(fbUser);
          setAdminRecord(effectiveAdminDoc);
          setHasAdminCustomClaim(hasAdminClaim);
          setPendingVerificationEmail(null);
          pendingCredentialsRef.current = null;
          setAuthError(null);
          persistSessionUser(resolvedProfile);
        }
        dataService.ensureLiveEvents(true);

        return resolvedProfile;
      })();

      inFlightResolutionRef.current.set(uid, task);
      try {
        return await task;
      } finally {
        inFlightResolutionRef.current.delete(uid);
      }
    },
    [persistSessionUser]
  );

  useEffect(() => {
    if (!isFirebaseConfigured || !auth) {
      setFirebaseUser(null);
      setAdminRecord(null);
      persistSessionUser(null);
      setLoading(false);
      return;
    }

    let isActive = true;
    let unsubProfile: (() => void) | null = null;
    let unsubAdminDoc: (() => void) | null = null;
    let latestAdminDoc: AdminUserRecord | null = null;

    // Complete any pending Google redirect sign-in if popup was blocked
    getRedirectResult(auth)
      .then(async (redirectCred) => {
        if (!isActive || !redirectCred?.user) return;
        await reload(redirectCred.user).catch(() => {});
        console.info('[AUTH] Firebase authentication successful', { method: 'google-redirect' });
        console.info('[AUTH] User UID retrieved', { uid: redirectCred.user.uid });

        if (!redirectCred.user.emailVerified) {
          await signOut(auth).catch(() => {});
          dataService.clearSession();
          persistSessionUser(null);
          setPendingVerificationEmail((redirectCred.user.email || '').toLowerCase().trim() || null);
          setAuthError(EMAIL_NOT_VERIFIED_LOGIN_MESSAGE);
          return;
        }

        let pendingRole: UserRole = 'student';
        try {
          const rawRole = sessionStorage.getItem(PENDING_GOOGLE_ROLE_KEY);
          if (rawRole === 'company') pendingRole = 'company';
          sessionStorage.removeItem(PENDING_GOOGLE_ROLE_KEY);
        } catch {}
        pendingOverridesRef.current = { role: pendingRole };
        try {
          await resolveAuthenticatedSession(redirectCred.user, {
            source: 'redirect',
            overrides: { role: pendingRole },
          });
          console.info('[AUTH] Login completed', {
            uid: redirectCred.user.uid,
            method: 'google-redirect',
          });
        } finally {
          pendingOverridesRef.current = null;
        }
      })
      .catch((err) => {
        const code = extractFirebaseErrorCode(err) || 'redirect-error';
        console.warn('[AUTH] Google redirect note', {
          operation: 'getRedirectResult',
          code,
          message: getFriendlyAuthErrorMessage(err),
        });
      });

    const unsubAuth = onAuthStateChanged(auth, async (fbUser) => {
      if (!isActive) return;

      if (unsubProfile) {
        unsubProfile();
        unsubProfile = null;
      }
      if (unsubAdminDoc) {
        unsubAdminDoc();
        unsubAdminDoc = null;
      }

      if (fbUser) {
        // Guard against transient unverified states during signup / resend / blocked login
        if (!fbUser.emailVerified && suppressUnverifiedSignOutRef.current) {
          setFirebaseUser(null);
          setAdminRecord(null);
          setHasAdminCustomClaim(false);
          persistSessionUser(null);
          if (isActive) setLoading(false);
          return;
        }

        if (!fbUser.emailVerified) {
          // Reload in case user just returned after clicking verification link in another tab
          await reload(fbUser).catch(() => {});
          if (!isActive) return;
        }

        if (!fbUser.emailVerified) {
          console.warn('[AUTH] Blocking unverified user session on auth state sync', {
            uid: fbUser.uid,
          });
          await signOut(auth).catch(() => {});
          if (!isActive) return;
          setFirebaseUser(null);
          setAdminRecord(null);
          setHasAdminCustomClaim(false);
          dataService.clearSession();
          persistSessionUser(null);
          setPendingVerificationEmail((fbUser.email || '').toLowerCase().trim() || null);
          setAuthError(EMAIL_NOT_VERIFIED_LOGIN_MESSAGE);
          setLoading(false);
          return;
        }

        setFirebaseUser(fbUser);

        try {
          const profile = await resolveAuthenticatedSession(fbUser, {
            source: 'auth-state-change',
          });
          if (!isActive) return;

          unsubAdminDoc = dataService.subscribeAdminUserRecord(fbUser.uid, (freshAdmin) => {
            if (!isActive) return;
            latestAdminDoc = freshAdmin;
            setAdminRecord(freshAdmin);
            const verifiedAdmin =
              isAuthorizedAdmin(fbUser.uid, fbUser.email, Boolean(fbUser.emailVerified)) ||
              isActiveAdminRecord(freshAdmin) ||
              hasAdminCustomClaim;
            dataService.setVerifiedAdminUid(fbUser.uid, verifiedAdmin);
            setUser((prev) => {
              if (!prev || prev.uid !== fbUser.uid) return prev;
              const nextRole: UserRole = verifiedAdmin
                ? 'admin'
                : prev.role === 'company'
                ? 'company'
                : 'student';
              if (nextRole === prev.role) return prev;
              const nextUser = { ...prev, role: nextRole };
              try {
                localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(nextUser));
              } catch {}
              return nextUser;
            });
          });

          unsubProfile = dataService.subscribeUserProfile(fbUser.uid, (fresh) => {
            if (!isActive || !fresh) return;
            const verifiedAdmin =
              isAuthorizedAdmin(fresh.uid, fresh.email, Boolean(fbUser.emailVerified)) ||
              isActiveAdminRecord(latestAdminDoc) ||
              hasAdminCustomClaim;
            const safeRole: UserRole = verifiedAdmin
              ? 'admin'
              : fresh.role === 'company'
              ? 'company'
              : 'student';
            persistSessionUser({ ...fresh, role: safeRole });
          });

          if (profile) {
            setAuthError(null);
          }
        } catch (err: any) {
          const code = extractFirebaseErrorCode(err) || err?.code || 'auth-state-sync-error';
          console.error('[AUTH] Auth state session sync error', {
            operation: 'onAuthStateChanged',
            code,
            message: err?.message || String(err),
          });
          if (isActive) {
            setAuthError(err?.message || getFriendlyAuthErrorMessage(err));
          }
        } finally {
          if (isActive) setLoading(false);
        }
      } else {
        setFirebaseUser(null);
        setAdminRecord(null);
        setHasAdminCustomClaim(false);
        dataService.clearSession();
        persistSessionUser(null);
        if (isActive) setLoading(false);
      }
    });

    return () => {
      isActive = false;
      unsubAuth();
      if (unsubProfile) unsubProfile();
      if (unsubAdminDoc) unsubAdminDoc();
    };
  }, [persistSessionUser, resolveAuthenticatedSession]);

  const loginWithEmail = async (email: string, password: string): Promise<UserProfile> => {
    const firebaseAuth = assertFirebaseAuthReady();
    const cleanEmail = email.trim().toLowerCase();

    setAuthError(null);
    console.info('[AUTH] Login started', { method: 'email' });
    suppressUnverifiedSignOutRef.current = true;

    try {
      const fbUser = await executeVerifiedEmailLogin(
        { email: cleanEmail, password },
        {
          signInWithEmailAndPassword: (e, p) => signInWithEmailAndPassword(firebaseAuth, e, p),
          reload: (u) => reload(u),
          signOut: () => signOut(firebaseAuth),
        }
      );

      console.info('[AUTH] Firebase authentication successful', { method: 'email' });
      console.info('[AUTH] User UID retrieved', { uid: fbUser.uid });

      pendingCredentialsRef.current = null;
      if (mountedRef.current) setPendingVerificationEmail(null);

      const pendingOverrides = consumePendingSignupMetadata(fbUser.uid) || undefined;
      if (pendingOverrides) {
        pendingOverridesRef.current = pendingOverrides;
      }

      const profile = await resolveAuthenticatedSession(fbUser, {
        source: 'login',
        overrides: pendingOverrides,
      });
      console.info('[AUTH] Login completed', { uid: profile.uid, role: profile.role });
      return profile;
    } catch (fbErr: unknown) {
      const code = extractFirebaseErrorCode(fbErr) || (fbErr as any)?.code || 'login-error';
      const friendly = getFriendlyAuthErrorMessage(fbErr);

      if (isEmailNotVerifiedError(fbErr)) {
        pendingCredentialsRef.current = { email: cleanEmail, password };
        if (mountedRef.current) {
          setPendingVerificationEmail(cleanEmail);
          setFirebaseUser(null);
          setAdminRecord(null);
          setHasAdminCustomClaim(false);
          setAuthError(EMAIL_NOT_VERIFIED_LOGIN_MESSAGE);
        }
        dataService.clearSession();
        persistSessionUser(null);
        throw createEmailVerificationError(EMAIL_NOT_VERIFIED_LOGIN_MESSAGE, 'auth/email-not-verified');
      }

      const isExpectedUserOrDomainError = [
        'auth/invalid-credential',
        'auth/invalid-login-credentials',
        'auth/wrong-password',
        'auth/user-not-found',
        'auth/too-many-requests',
        'auth/unauthorized-domain',
      ].includes(code);
      const logFn = isExpectedUserOrDomainError ? console.warn : console.error;
      logFn('[AUTH] Login error', {
        operation: 'loginWithEmail',
        code,
        message: fbErr instanceof Error ? fbErr.message : String(fbErr),
      });
      if (mountedRef.current) setAuthError(friendly);
      throw new Error(friendly);
    } finally {
      suppressUnverifiedSignOutRef.current = false;
      pendingOverridesRef.current = null;
    }
  };

  const registerWithEmail = async (params: {
    name: string;
    email: string;
    password: string;
    role?: UserRole;
    referralCode?: string;
  }): Promise<RegisterVerificationResult> => {
    const firebaseAuth = assertFirebaseAuthReady();
    const cleanEmail = params.email.trim().toLowerCase();

    setAuthError(null);
    console.info('[AUTH] Signup started', { method: 'email-register' });
    suppressUnverifiedSignOutRef.current = true;

    try {
      const result = await executeVerifiedEmailRegistration(
        {
          ...params,
          origin: typeof window !== 'undefined' ? window.location.origin : undefined,
        },
        {
          createUserWithEmailAndPassword: (e, p) =>
            createUserWithEmailAndPassword(firebaseAuth, e, p),
          updateProfile: (u, p) => updateProfile(u, p),
          sendEmailVerification: (u, settings) => sendEmailVerification(u, settings),
          signOut: () => signOut(firebaseAuth),
        }
      );

      pendingCredentialsRef.current = { email: cleanEmail, password: params.password };
      dataService.clearSession();
      persistSessionUser(null);
      if (mountedRef.current) {
        setFirebaseUser(null);
        setAdminRecord(null);
        setHasAdminCustomClaim(false);
        setPendingVerificationEmail(result.email);
        setAuthError(null);
      }

      console.info('[AUTH] Verification email sent; pending user verification', {
        uid: result.uid,
      });
      return result;
    } catch (fbErr: unknown) {
      const code = extractFirebaseErrorCode(fbErr) || (fbErr as any)?.code || 'register-error';
      const friendly = getFriendlyAuthErrorMessage(fbErr);
      const isExpected = [
        'auth/email-already-in-use',
        'auth/weak-password',
        'auth/invalid-email',
        'auth/unauthorized-domain',
        'auth/too-many-requests',
      ].includes(code);
      const logFn = isExpected ? console.warn : console.error;
      logFn('[AUTH] Registration error', {
        operation: 'registerWithEmail',
        code,
        message: fbErr instanceof Error ? fbErr.message : String(fbErr),
      });
      if (mountedRef.current) setAuthError(friendly);
      throw new Error(friendly);
    } finally {
      suppressUnverifiedSignOutRef.current = false;
      pendingOverridesRef.current = null;
    }
  };

  const resendVerificationEmail = async (
    emailInput: string,
    passwordInput?: string
  ): Promise<ResendVerificationResult> => {
    const firebaseAuth = assertFirebaseAuthReady();
    const cleanEmail = (emailInput || pendingVerificationEmail || '').trim().toLowerCase();
    const effectivePassword =
      passwordInput ||
      (pendingCredentialsRef.current?.email === cleanEmail
        ? pendingCredentialsRef.current.password
        : undefined);

    setAuthError(null);
    suppressUnverifiedSignOutRef.current = true;

    try {
      const outcome = await executeResendVerificationEmail(
        {
          email: cleanEmail,
          password: effectivePassword,
          origin: typeof window !== 'undefined' ? window.location.origin : undefined,
        },
        {
          signInWithEmailAndPassword: (e, p) => signInWithEmailAndPassword(firebaseAuth, e, p),
          sendEmailVerification: (u, settings) => sendEmailVerification(u, settings),
          reload: (u) => reload(u),
          signOut: () => signOut(firebaseAuth),
          getCurrentUser: () => firebaseAuth.currentUser,
        }
      );

      if (outcome.status === 'already_verified' && outcome.user) {
        const pendingOverrides = consumePendingSignupMetadata(outcome.user.uid) || undefined;
        const profile = await resolveAuthenticatedSession(outcome.user, {
          source: 'login',
          overrides: pendingOverrides,
        });
        return {
          status: 'already_verified',
          message: outcome.message,
          user: profile,
        };
      }

      if (mountedRef.current) {
        setPendingVerificationEmail(cleanEmail);
      }
      if (effectivePassword) {
        pendingCredentialsRef.current = { email: cleanEmail, password: effectivePassword };
      }

      return {
        status: 'sent',
        message: outcome.message,
      };
    } catch (fbErr: unknown) {
      const code = extractFirebaseErrorCode(fbErr) || (fbErr as any)?.code || 'resend-error';
      if (code === 'auth/too-many-requests') {
        throw new Error(
          'Too many verification emails requested recently. Please wait 1–2 minutes and check your inbox/spam folder before resending.'
        );
      }
      const friendly = getFriendlyAuthErrorMessage(fbErr);
      throw new Error(friendly);
    } finally {
      suppressUnverifiedSignOutRef.current = false;
    }
  };

  const checkEmailVerificationStatus = async (
    emailInput?: string,
    passwordInput?: string
  ): Promise<VerificationStatusCheckResult> => {
    const firebaseAuth = assertFirebaseAuthReady();
    const cleanEmail = (emailInput || pendingVerificationEmail || '').trim().toLowerCase();
    const effectivePassword =
      passwordInput ||
      (pendingCredentialsRef.current?.email === cleanEmail
        ? pendingCredentialsRef.current.password
        : undefined);

    suppressUnverifiedSignOutRef.current = true;
    try {
      const current = firebaseAuth.currentUser;
      if (current && (!cleanEmail || (current.email || '').toLowerCase().trim() === cleanEmail)) {
        await reload(current);
        if (current.emailVerified) {
          const pendingOverrides = consumePendingSignupMetadata(current.uid) || undefined;
          const profile = await resolveAuthenticatedSession(current, {
            source: 'login',
            overrides: pendingOverrides,
          });
          return {
            verified: true,
            message: 'Your email has been verified! Welcome to VirIntern.',
            user: profile,
          };
        }
        await signOut(firebaseAuth).catch(() => {});
        return {
          verified: false,
          message:
            'Your email address is not verified yet. Please click the verification link in your inbox and try again.',
        };
      }

      if (!cleanEmail || !effectivePassword) {
        return {
          verified: false,
          message: 'Please sign in with your email and password after clicking the verification link.',
        };
      }

      const cred = await signInWithEmailAndPassword(firebaseAuth, cleanEmail, effectivePassword);
      await reload(cred.user);

      if (cred.user.emailVerified) {
        const pendingOverrides = consumePendingSignupMetadata(cred.user.uid) || undefined;
        const profile = await resolveAuthenticatedSession(cred.user, {
          source: 'login',
          overrides: pendingOverrides,
        });
        return {
          verified: true,
          message: 'Your email has been verified! Welcome to VirIntern.',
          user: profile,
        };
      }

      await signOut(firebaseAuth).catch(() => {});
      return {
        verified: false,
        message:
          'Your email address is not verified yet. Please click the link we sent to your inbox (and check your spam folder).',
      };
    } catch (fbErr: unknown) {
      await signOut(firebaseAuth).catch(() => {});
      throw new Error(getFriendlyAuthErrorMessage(fbErr));
    } finally {
      suppressUnverifiedSignOutRef.current = false;
    }
  };

  const verifyEmailActionCode = async (oobCode: string): Promise<VerifyEmailActionResult> => {
    const firebaseAuth = assertFirebaseAuthReady();
    const trimmed = oobCode.trim();
    if (!trimmed) {
      throw createEmailVerificationError(
        'Missing verification code. Please open the link directly from your email.',
        'auth/invalid-action-code'
      );
    }

    try {
      await applyActionCode(firebaseAuth, trimmed);
      if (firebaseAuth.currentUser) {
        await reload(firebaseAuth.currentUser).catch(() => {});
        if (firebaseAuth.currentUser.emailVerified) {
          await resolveAuthenticatedSession(firebaseAuth.currentUser, {
            source: 'auth-state-change',
          }).catch(() => {});
        }
      }
      if (mountedRef.current) {
        setPendingVerificationEmail(null);
        setAuthError(null);
      }
      return {
        status: 'verified',
        message:
          'Your email address has been verified! You can now sign in to access your VirIntern dashboard.',
      };
    } catch (fbErr: unknown) {
      const code = extractFirebaseErrorCode(fbErr);
      if (firebaseAuth.currentUser) {
        await reload(firebaseAuth.currentUser).catch(() => {});
        if (firebaseAuth.currentUser.emailVerified) {
          await resolveAuthenticatedSession(firebaseAuth.currentUser, {
            source: 'auth-state-change',
          }).catch(() => {});
          return {
            status: 'already_verified',
            message: 'Your email address is already verified. You can continue into VirIntern.',
          };
        }
      }
      if (code === 'auth/expired-action-code' || code === 'auth/invalid-action-code') {
        throw new Error(getFriendlyAuthErrorMessage(fbErr));
      }
      throw new Error(getFriendlyAuthErrorMessage(fbErr));
    }
  };

  const resetPassword = async (email: string): Promise<void> => {
    const firebaseAuth = assertFirebaseAuthReady();
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      throw new Error('Please enter the email address associated with your account.');
    }

    try {
      await sendPasswordResetEmail(firebaseAuth, cleanEmail);
    } catch (fbErr: unknown) {
      const code = extractFirebaseErrorCode(fbErr) || 'reset-password-error';
      console.warn('[AUTH] Password reset error', {
        operation: 'resetPassword',
        code,
        message: fbErr instanceof Error ? fbErr.message : String(fbErr),
      });
      throw new Error(getFriendlyAuthErrorMessage(fbErr));
    }
  };

  const loginWithGoogle = async (role: UserRole = 'student'): Promise<UserProfile | null> => {
    const firebaseAuth = assertFirebaseAuthReady();
    const requestedRole: UserRole = role === 'company' ? 'company' : 'student';

    setAuthError(null);
    console.info('[AUTH] Login started', { method: 'google' });

    const overrides: Partial<UserProfile> = { role: requestedRole };
    pendingOverridesRef.current = overrides;
    suppressUnverifiedSignOutRef.current = true;

    try {
      const cred = await signInWithPopup(firebaseAuth, googleProvider);
      await reload(cred.user).catch(() => {});
      console.info('[AUTH] Firebase authentication successful', { method: 'google' });
      console.info('[AUTH] User UID retrieved', { uid: cred.user.uid });

      // Google accounts are verified by provider; only block if provider returned unverified email
      if (!cred.user.emailVerified) {
        await sendVerificationWithDomainFallback(
          cred.user,
          (u, settings) => sendEmailVerification(u, settings),
          typeof window !== 'undefined' ? window.location.origin : undefined
        ).catch(() => {});
        await signOut(firebaseAuth).catch(() => {});
        dataService.clearSession();
        persistSessionUser(null);
        const unverifiedEmail = (cred.user.email || '').toLowerCase().trim() || null;
        if (mountedRef.current) {
          setFirebaseUser(null);
          setPendingVerificationEmail(unverifiedEmail);
          setAuthError(EMAIL_NOT_VERIFIED_LOGIN_MESSAGE);
        }
        throw createEmailVerificationError(
          EMAIL_NOT_VERIFIED_LOGIN_MESSAGE,
          'auth/email-not-verified'
        );
      }

      const profile = await resolveAuthenticatedSession(cred.user, {
        source: 'google',
        overrides,
      });
      console.info('[AUTH] Login completed', { uid: profile.uid, role: profile.role });
      return profile;
    } catch (fbErr: unknown) {
      const code = extractFirebaseErrorCode(fbErr) || (fbErr as any)?.code || 'google-login-error';
      if (code === 'auth/popup-blocked') {
        console.warn('[AUTH] Google popup blocked, switching to redirect', {
          operation: 'loginWithGoogle',
          code,
        });
        try {
          sessionStorage.setItem(PENDING_GOOGLE_ROLE_KEY, requestedRole);
        } catch {}
        await signInWithRedirect(firebaseAuth, googleProvider);
        return null;
      }
      if (isEmailNotVerifiedError(fbErr)) {
        throw fbErr;
      }
      const friendly = getFriendlyAuthErrorMessage(fbErr);
      const isExpected = [
        'auth/unauthorized-domain',
        'auth/popup-closed-by-user',
        'auth/cancelled-popup-request',
        'auth/account-exists-with-different-credential',
      ].includes(code);
      const logFn = isExpected ? console.warn : console.error;
      logFn('[AUTH] Google login error', {
        operation: 'loginWithGoogle',
        code,
        hostname: typeof window !== 'undefined' ? window.location?.hostname : undefined,
        message: fbErr instanceof Error ? fbErr.message : String(fbErr),
      });
      if (mountedRef.current) setAuthError(friendly);
      throw new Error(friendly);
    } finally {
      suppressUnverifiedSignOutRef.current = false;
      pendingOverridesRef.current = null;
    }
  };

  const logout = async () => {
    pendingCredentialsRef.current = null;
    if (mountedRef.current) {
      setPendingVerificationEmail(null);
    }
    if (auth) {
      try {
        await signOut(auth);
      } catch {}
    }
    dataService.clearSession();
    setFirebaseUser(null);
    setAdminRecord(null);
    setHasAdminCustomClaim(false);
    setAuthError(null);
    persistSessionUser(null);
  };

  const refreshUser = async () => {
    const activeFbUser = auth?.currentUser || firebaseUser;
    if (activeFbUser) {
      await reload(activeFbUser).catch(() => {});
      if (!activeFbUser.emailVerified) {
        if (auth) await signOut(auth).catch(() => {});
        dataService.clearSession();
        setFirebaseUser(null);
        setAdminRecord(null);
        setHasAdminCustomClaim(false);
        persistSessionUser(null);
        return;
      }
      if (mountedRef.current) {
        setFirebaseUser(activeFbUser);
      }
    }

    const targetUid = activeFbUser?.uid || user?.uid;
    if (!targetUid || !activeFbUser?.emailVerified) return;

    const [profileLookup, adminLookup, tokenResult] = await Promise.all([
      dataService.getUserProfileWithStatus(targetUid),
      dataService.getAdminUserRecordWithStatus(targetUid),
      activeFbUser?.getIdTokenResult().catch(() => null) ?? Promise.resolve(null),
    ]);
    const hasAdminClaim = Boolean(
      tokenResult?.claims?.admin === true || tokenResult?.claims?.role === 'admin'
    );
    setHasAdminCustomClaim(hasAdminClaim);
    setAdminRecord(adminLookup.record);
    if (profileLookup.user) {
      const verifiedAdmin =
        isAuthorizedAdmin(
          profileLookup.user.uid,
          profileLookup.user.email,
          Boolean(activeFbUser?.emailVerified)
        ) ||
        isActiveAdminRecord(adminLookup.record) ||
        hasAdminClaim;
      dataService.setVerifiedAdminUid(targetUid, verifiedAdmin);
      persistSessionUser({
        ...profileLookup.user,
        role: verifiedAdmin
          ? 'admin'
          : profileLookup.user.role === 'company'
          ? 'company'
          : 'student',
      });
    }
  };

  const updateLocalUser = (updated: UserProfile) => {
    if (!firebaseUser?.emailVerified) return;
    persistSessionUser(updated);
  };

  const isEmailVerified = Boolean(user && firebaseUser?.emailVerified);

  const isAdmin = Boolean(
    user &&
      firebaseUser &&
      firebaseUser.emailVerified &&
      (isAuthorizedAdmin(user.uid, user.email, Boolean(firebaseUser.emailVerified)) ||
        isActiveAdminRecord(adminRecord) ||
        hasAdminCustomClaim)
  );

  const hasAdminPermission = (permission: AdminPermission): boolean => {
    if (!isAdmin) return false;
    if (
      isAuthorizedAdmin(user?.uid, user?.email, Boolean(firebaseUser?.emailVerified)) ||
      hasAdminCustomClaim
    ) {
      return true;
    }
    const perms = adminRecord?.permissions;
    if (!perms || perms.length === 0) return true;
    return perms.includes(permission) || FULL_ADMIN_PERMISSIONS.every((p) => perms.includes(p));
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        firebaseUser,
        adminRecord,
        loading,
        authError,
        clearAuthError,
        isAdmin,
        isEmailVerified,
        pendingVerificationEmail,
        clearPendingVerification,
        isFirebaseReady: isFirebaseConfigured,
        hasAdminPermission,
        loginWithEmail,
        registerWithEmail,
        resendVerificationEmail,
        checkEmailVerificationStatus,
        verifyEmailActionCode,
        resetPassword,
        loginWithGoogle,
        logout,
        refreshUser,
        updateLocalUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
