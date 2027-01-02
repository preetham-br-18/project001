import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut,
  updateProfile,
  reload,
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
import { ambassadorService } from '../services/ambassadorService';
import {
  clearPendingReferralCode,
  readPendingReferralCode,
} from '../utils/ambassadorUtils';

interface AuthContextValue {
  user: UserProfile | null;
  firebaseUser: FirebaseUser | null;
  adminRecord: AdminUserRecord | null;
  loading: boolean;
  authError: string | null;
  clearAuthError: () => void;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  isFirebaseReady: boolean;
  hasAdminPermission: (permission: AdminPermission) => boolean;
  loginWithEmail: (email: string, password: string) => Promise<UserProfile>;
  registerWithEmail: (params: {
    name: string;
    email: string;
    password: string;
    role?: UserRole;
    referralCode?: string;
  }) => Promise<UserProfile>;
  resetPassword: (email: string) => Promise<void>;
  loginWithGoogle: (role?: UserRole, referralCode?: string) => Promise<UserProfile | null>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  updateLocalUser: (updated: UserProfile) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const SESSION_STORAGE_KEY = 'virintern_active_session_user';
const PENDING_GOOGLE_ROLE_KEY = 'virintern_pending_google_role';

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [adminRecord, setAdminRecord] = useState<AdminUserRecord | null>(null);
  const [hasAdminCustomClaim, setHasAdminCustomClaim] = useState(false);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  // Prevent race conditions between explicit login/signup/redirect calls and onAuthStateChanged
  const inFlightResolutionRef = useRef<Map<string, Promise<UserProfile>>>(new Map());
  const inFlightAttributionRef = useRef<Set<string>>(new Set());
  const pendingOverridesRef = useRef<Partial<UserProfile> | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const clearAuthError = useCallback(() => setAuthError(null), []);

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

  const attemptReferralAttribution = useCallback(
    async (
      fbUser: FirebaseUser,
      profile: UserProfile,
      referralCode: string,
      attributionSource: 'link' | 'manual_entry' | 'google' | 'google_redirect' | 'email_register',
      isNewUser: boolean
    ) => {
      const cleanCode = referralCode.trim().toUpperCase();
      if (!cleanCode) return;
      const lockKey = `${fbUser.uid}:${cleanCode}`;
      if (inFlightAttributionRef.current.has(lockKey)) return;
      inFlightAttributionRef.current.add(lockKey);

      try {
        console.info('[REFERRAL] Attempting server-side attribution', {
          uid: fbUser.uid,
          referralCode: cleanCode,
          attributionSource,
          isNewUser,
        });
        const res = await ambassadorService.attributeReferral(cleanCode, {
          referredName: profile.name,
          attributionSource,
          isNewUser,
          accountCreatedAt: fbUser.metadata?.creationTime || profile.createdAt,
        });

        const permanentRejectCodes = new Set([
          'self_referral',
          'duplicate',
          'invalid',
          'inactive',
          'existing_account',
        ]);

        if (res.attributed) {
          console.info('[REFERRAL] Attribution succeeded', {
            uid: fbUser.uid,
            referralCode: cleanCode,
            status: res.status,
            firestoreSynced: res.firestoreSynced,
          });
          clearPendingReferralCode();
        } else if (res.code && permanentRejectCodes.has(res.code)) {
          console.warn('[REFERRAL] Attribution permanently skipped', {
            uid: fbUser.uid,
            referralCode: cleanCode,
            code: res.code,
            error: res.error,
          });
          clearPendingReferralCode();
        } else {
          // Keep pending referral code in storage for automatic retry on next load/session sync
          console.warn('[REFERRAL] Attribution deferred due to transient error; retaining pending code', {
            uid: fbUser.uid,
            referralCode: cleanCode,
            code: res.code,
            error: res.error,
          });
        }
      } catch (err) {
        console.error('[REFERRAL] Unexpected attribution error; retaining pending code', {
          uid: fbUser.uid,
          referralCode: cleanCode,
          message: err instanceof Error ? err.message : String(err),
        });
      } finally {
        inFlightAttributionRef.current.delete(lockKey);
      }
    },
    []
  );

  const resolveAuthenticatedSession = useCallback(
    async (
      fbUser: FirebaseUser,
      options?: {
        source?: 'login' | 'register' | 'google' | 'redirect' | 'auth-state-change';
        overrides?: Partial<UserProfile>;
      }
    ): Promise<UserProfile> => {
      const uid = fbUser.uid;
      const existingInFlight = inFlightResolutionRef.current.get(uid);
      if (existingInFlight) {
        return existingInFlight;
      }

      const mergedOverrides: Partial<UserProfile> | undefined =
        options?.overrides || pendingOverridesRef.current || undefined;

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

        // Preserve strict Admin RBAC:
        // - Hardcoded Admin UIDs, custom claims, and active /adminUsers/{uid} records always work.
        // - Email-string-only bootstrap admin matching still requires Firebase emailVerified=true to prevent spoofing.
        const emailVerified = Boolean(fbUser.emailVerified);
        const hasAdminClaim = Boolean(
          tokenResult?.claims?.admin === true ||
            tokenResult?.claims?.super_admin === true ||
            tokenResult?.claims?.role === 'admin' ||
            tokenResult?.claims?.role === 'super_admin'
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
          });

          const denialMessage = isExplicitlyDisabledAdmin
            ? 'Administrator access denied: your admin account is currently inactive or suspended. Please contact a super administrator.'
            : isUnverifiedAdminEmail
            ? `Administrator access requires Google Sign-In or an active adminUsers/${uid} record for ${email}.`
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
          // Preserve existing user profile data without overwriting Firestore fields on login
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

          if (profileLookup.fromFirestore) {
            dataService.syncUserLocalAndServer(resolvedProfile);
          } else {
            dataService.syncUserLocalAndServer(resolvedProfile);
            void dataService.saveUser(resolvedProfile);
          }

          // Retry attribution ONLY for newly created accounts (<24h old) where onAuthStateChanged
          // won the race or a previous network call failed transiently. Existing older accounts are ignored.
          const pendingAmbassadorRef = readPendingReferralCode();
          const retryRefCode = mergedOverrides?.referredBy || pendingAmbassadorRef || undefined;
          const creationMs = fbUser.metadata?.creationTime
            ? Date.parse(fbUser.metadata.creationTime)
            : NaN;
          const isRecentAccount =
            Number.isFinite(creationMs) && Date.now() - creationMs < 24 * 60 * 60 * 1000;
          if (retryRefCode && isRecentAccount && options?.source !== 'login') {
            const attrSource =
              options?.source === 'redirect'
                ? 'google_redirect'
                : options?.source === 'google'
                ? 'google'
                : options?.source === 'register'
                ? 'email_register'
                : 'link';
            void attemptReferralAttribution(fbUser, resolvedProfile, retryRefCode, attrSource, false);
          } else if (fbUser.emailVerified) {
            void ambassadorService
              .syncMyReferralStatus({
                profileCompleted: Boolean(
                  resolvedProfile.agreementAccepted && resolvedProfile.selectedDomain
                ),
              })
              .catch(() => {});
          }
        } else {
          // First login/signup: construct and persist initial user profile safely
          const now = new Date().toISOString();
          const resolvedName =
            mergedOverrides?.name ||
            fbUser.displayName ||
            adminDoc?.name ||
            (email ? email.split('@')[0] : 'Student');

          const pendingAmbassadorRef = readPendingReferralCode();
          const effectiveReferredBy = mergedOverrides?.referredBy || pendingAmbassadorRef || undefined;

          resolvedProfile = {
            uid,
            name: resolvedName,
            email,
            photoURL: fbUser.photoURL || undefined,
            role: resolvedRole,
            referralCode: `VIR${Math.floor(1000 + Math.random() * 9000)}`,
            referredBy: effectiveReferredBy,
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

          if (effectiveReferredBy) {
            const attrSource =
              options?.source === 'redirect'
                ? 'google_redirect'
                : options?.source === 'google'
                ? 'google'
                : mergedOverrides?.referredBy && !pendingAmbassadorRef
                ? 'manual_entry'
                : options?.source === 'register'
                ? 'email_register'
                : 'link';
            void dataService
              .trackReferralSignup(effectiveReferredBy, resolvedProfile)
              .catch(() => {});
            void attemptReferralAttribution(
              fbUser,
              resolvedProfile,
              effectiveReferredBy,
              attrSource,
              true
            );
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
    [attemptReferralAttribution, persistSessionUser]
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

        let pendingRole: UserRole = 'student';
        try {
          const rawRole = sessionStorage.getItem(PENDING_GOOGLE_ROLE_KEY);
          if (rawRole === 'company') pendingRole = 'company';
          sessionStorage.removeItem(PENDING_GOOGLE_ROLE_KEY);
        } catch {}
        const pendingRefFromRedirect = readPendingReferralCode() || undefined;
        pendingOverridesRef.current = {
          role: pendingRole,
          referredBy: pendingRefFromRedirect,
        };
        try {
          await resolveAuthenticatedSession(redirectCred.user, {
            source: 'redirect',
            overrides: { role: pendingRole, referredBy: pendingRefFromRedirect },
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

    if (!cleanEmail || !cleanEmail.includes('@')) {
      throw new Error('Please enter a valid email address.');
    }
    if (!password) {
      throw new Error('Please enter your password.');
    }

    setAuthError(null);
    console.info('[AUTH] Login started', { method: 'email' });

    try {
      const cred = await signInWithEmailAndPassword(firebaseAuth, cleanEmail, password);
      console.info('[AUTH] Firebase authentication successful', { method: 'email' });
      console.info('[AUTH] User UID retrieved', { uid: cred.user.uid });

      const profile = await resolveAuthenticatedSession(cred.user, {
        source: 'login',
      });
      console.info('[AUTH] Login completed', { uid: profile.uid, role: profile.role });
      return profile;
    } catch (fbErr: unknown) {
      const code = extractFirebaseErrorCode(fbErr) || (fbErr as any)?.code || 'login-error';
      const friendly = getFriendlyAuthErrorMessage(fbErr);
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
      pendingOverridesRef.current = null;
    }
  };

  const registerWithEmail = async (params: {
    name: string;
    email: string;
    password: string;
    role?: UserRole;
    referralCode?: string;
  }): Promise<UserProfile> => {
    const firebaseAuth = assertFirebaseAuthReady();
    const cleanEmail = params.email.trim().toLowerCase();
    const cleanName = params.name.trim() || cleanEmail.split('@')[0];
    const requestedRole: UserRole = params.role === 'company' ? 'company' : 'student';

    if (!cleanEmail || !cleanEmail.includes('@')) {
      throw new Error('Please enter a valid email address.');
    }
    if (!params.password || params.password.length < 6) {
      throw new Error('Password must be at least 6 characters long.');
    }

    setAuthError(null);
    console.info('[AUTH] Signup started', { method: 'email-register' });

    const overrides: Partial<UserProfile> = {
      name: cleanName,
      role: requestedRole,
      referredBy: params.referralCode?.trim() || undefined,
    };
    pendingOverridesRef.current = overrides;

    try {
      const cred = await createUserWithEmailAndPassword(firebaseAuth, cleanEmail, params.password);
      await updateProfile(cred.user, { displayName: cleanName }).catch(() => {});

      const profile = await resolveAuthenticatedSession(cred.user, {
        source: 'register',
        overrides,
      });

      console.info('[AUTH] Registration completed with immediate access', {
        uid: profile.uid,
        role: profile.role,
      });
      return profile;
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
      pendingOverridesRef.current = null;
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

  const loginWithGoogle = async (
    role: UserRole = 'student',
    referralCode?: string
  ): Promise<UserProfile | null> => {
    const firebaseAuth = assertFirebaseAuthReady();
    const requestedRole: UserRole = role === 'company' ? 'company' : 'student';
    const effectiveRef = referralCode?.trim().toUpperCase() || readPendingReferralCode() || undefined;

    setAuthError(null);
    console.info('[AUTH] Login started', { method: 'google', hasReferral: Boolean(effectiveRef) });

    const overrides: Partial<UserProfile> = {
      role: requestedRole,
      referredBy: effectiveRef,
    };
    pendingOverridesRef.current = overrides;

    try {
      const cred = await signInWithPopup(firebaseAuth, googleProvider);
      await reload(cred.user).catch(() => {});
      console.info('[AUTH] Firebase authentication successful', { method: 'google' });
      console.info('[AUTH] User UID retrieved', { uid: cred.user.uid });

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
      pendingOverridesRef.current = null;
    }
  };

  const logout = async () => {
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
      if (mountedRef.current) {
        setFirebaseUser(activeFbUser);
      }
    }

    const targetUid = activeFbUser?.uid || user?.uid;
    if (!targetUid || !activeFbUser) return;

    const [profileLookup, adminLookup, tokenResult] = await Promise.all([
      dataService.getUserProfileWithStatus(targetUid),
      dataService.getAdminUserRecordWithStatus(targetUid),
      activeFbUser?.getIdTokenResult().catch(() => null) ?? Promise.resolve(null),
    ]);
    const hasAdminClaim = Boolean(
      tokenResult?.claims?.admin === true ||
        tokenResult?.claims?.super_admin === true ||
        tokenResult?.claims?.role === 'admin' ||
        tokenResult?.claims?.role === 'super_admin'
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
      if (activeFbUser.emailVerified || (profileLookup.user.agreementAccepted && profileLookup.user.selectedDomain)) {
        void ambassadorService
          .syncMyReferralStatus({
            profileCompleted: Boolean(
              profileLookup.user.agreementAccepted && profileLookup.user.selectedDomain
            ),
          })
          .catch(() => {});
      }
    }
  };

  const updateLocalUser = (updated: UserProfile) => {
    if (!firebaseUser) return;
    persistSessionUser(updated);
  };

  const isAdmin = Boolean(
    user &&
      firebaseUser &&
      (isAuthorizedAdmin(user.uid, user.email, Boolean(firebaseUser.emailVerified)) ||
        isActiveAdminRecord(adminRecord) ||
        hasAdminCustomClaim)
  );

  const isSuperAdmin = Boolean(
    isAdmin &&
      (isAuthorizedAdmin(user?.uid, user?.email, Boolean(firebaseUser?.emailVerified)) ||
        (isActiveAdminRecord(adminRecord) && adminRecord?.role === 'super_admin') ||
        hasAdminCustomClaim)
  );

  const hasAdminPermission = (permission: AdminPermission): boolean => {
    if (!isAdmin) return false;
    if (isSuperAdmin) return true;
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
        isSuperAdmin,
        isFirebaseReady: isFirebaseConfigured,
        hasAdminPermission,
        loginWithEmail,
        registerWithEmail,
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
