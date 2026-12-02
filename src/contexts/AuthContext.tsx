import React, { createContext, useContext, useEffect, useState } from 'react';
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
  User as FirebaseUser,
} from 'firebase/auth';
import { auth, googleProvider } from '../firebase/firebase';
import {
  firebaseConfig,
  isAuthorizedAdmin,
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

interface AuthContextValue {
  user: UserProfile | null;
  firebaseUser: FirebaseUser | null;
  adminRecord: AdminUserRecord | null;
  loading: boolean;
  isAdmin: boolean;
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
  loginWithGoogle: (role?: UserRole) => Promise<UserProfile | null>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  updateLocalUser: (updated: UserProfile) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const SESSION_STORAGE_KEY = 'virintern_active_session_user';
const PENDING_GOOGLE_ROLE_KEY = 'virintern_pending_google_role';

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<UserProfile | null>(() => {
    try {
      const raw = localStorage.getItem(SESSION_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as UserProfile) : null;
    } catch {
      return null;
    }
  });
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [adminRecord, setAdminRecord] = useState<AdminUserRecord | null>(null);
  const [loading, setLoading] = useState(true);

  const persistSessionUser = (profile: UserProfile | null) => {
    setUser(profile);
    try {
      if (profile) {
        localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(profile));
      } else {
        localStorage.removeItem(SESSION_STORAGE_KEY);
      }
    } catch {}
  };

  const assertFirebaseAuthReady = () => {
    if (!isFirebaseConfigured || !auth) {
      throw new Error(
        `Firebase Web SDK credentials for project "${firebaseConfig.projectId}" are missing. Add VITE_FIREBASE_API_KEY, VITE_FIREBASE_MESSAGING_SENDER_ID, and VITE_FIREBASE_APP_ID to .env.local (or firebase-applet-config.json) and restart the server.`
      );
    }
    return auth;
  };

  const buildProfileFromFirebase = async (
    fbUser: FirebaseUser,
    overrides?: Partial<UserProfile>
  ): Promise<UserProfile> => {
    const email = (fbUser.email || overrides?.email || '').toLowerCase().trim();
    const [existing, adminDoc] = await Promise.all([
      dataService.getUserProfile(fbUser.uid),
      dataService.getAdminUserRecord(fbUser.uid),
    ]);
    setAdminRecord(adminDoc);

    const isBootstrapAdmin = isAuthorizedAdmin(fbUser.uid, email);
    const isAllowlistAdmin = isActiveAdminRecord(adminDoc);
    const adminCheck = isBootstrapAdmin || isAllowlistAdmin;

    const fallbackNonAdminRole: UserRole =
      overrides?.role && overrides.role !== 'admin'
        ? overrides.role
        : existing?.role && existing.role !== 'admin'
        ? existing.role
        : 'student';

    const resolvedRole: UserRole = adminCheck ? 'admin' : fallbackNonAdminRole;

    const resolvedName =
      overrides?.name ||
      fbUser.displayName ||
      adminDoc?.name ||
      (existing?.name &&
      existing.name.toLowerCase() !== 'student' &&
      existing.name.toLowerCase() !== 'intern'
        ? existing.name
        : email.split('@')[0] || 'Student');

    const now = new Date().toISOString();
    const profile: UserProfile = {
      uid: fbUser.uid,
      name: resolvedName,
      email,
      photoURL: fbUser.photoURL || existing?.photoURL,
      role: resolvedRole,
      selectedDomain: existing?.selectedDomain,
      referralCode:
        existing?.referralCode || `VIR${Math.floor(1000 + Math.random() * 9000)}`,
      referredBy: overrides?.referredBy || existing?.referredBy,
      internshipStatus: existing?.internshipStatus || 'none',
      internshipStartDate: existing?.internshipStartDate,
      internshipEndDate: existing?.internshipEndDate,
      progress: existing?.progress ?? 0,
      agreementAccepted: existing?.agreementAccepted ?? false,
      agreementAcceptedAt: existing?.agreementAcceptedAt,
      agreementVersion: existing?.agreementVersion,
      hasPaidPackage: existing?.hasPaidPackage ?? false,
      paidPackageAt: existing?.paidPackageAt,
      isSuspended: existing?.isSuspended ?? false,
      skills: existing?.skills,
      bio: existing?.bio,
      resumeUrl: existing?.resumeUrl,
      githubProfileUrl: existing?.githubProfileUrl,
      linkedinProfileUrl: existing?.linkedinProfileUrl,
      consentShareProfile: existing?.consentShareProfile ?? true,
      consentShareResume: existing?.consentShareResume ?? true,
      companyId: existing?.companyId,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    await dataService.saveUser(profile);
    return profile;
  };

  useEffect(() => {
    if (!isFirebaseConfigured || !auth) {
      setFirebaseUser(null);
      setAdminRecord(null);
      persistSessionUser(null);
      setLoading(false);
      return;
    }

    let unsubProfile: (() => void) | null = null;
    let unsubAdminDoc: (() => void) | null = null;
    let latestAdminDoc: AdminUserRecord | null = null;

    // Complete any pending Google redirect sign-in if popup was blocked
    getRedirectResult(auth)
      .then(async (redirectCred) => {
        if (redirectCred?.user) {
          let pendingRole: UserRole = 'student';
          try {
            const rawRole = sessionStorage.getItem(PENDING_GOOGLE_ROLE_KEY);
            if (rawRole === 'company') pendingRole = 'company';
            sessionStorage.removeItem(PENDING_GOOGLE_ROLE_KEY);
          } catch {}
          const profile = await buildProfileFromFirebase(redirectCred.user, {
            role: pendingRole,
          });
          persistSessionUser(profile);
        }
      })
      .catch((err) => {
        console.warn('Google redirect completion note:', getFriendlyAuthErrorMessage(err));
      });

    const unsubAuth = onAuthStateChanged(auth, async (fbUser) => {
      setFirebaseUser(fbUser);
      if (unsubProfile) {
        unsubProfile();
        unsubProfile = null;
      }
      if (unsubAdminDoc) {
        unsubAdminDoc();
        unsubAdminDoc = null;
      }

      if (fbUser) {
        try {
          const profile = await buildProfileFromFirebase(fbUser);
          persistSessionUser(profile);

          unsubAdminDoc = dataService.subscribeAdminUserRecord(fbUser.uid, (freshAdmin) => {
            latestAdminDoc = freshAdmin;
            setAdminRecord(freshAdmin);
            setUser((prev) => {
              if (!prev || prev.uid !== fbUser.uid) return prev;
              const verifiedAdmin =
                isAuthorizedAdmin(prev.uid, prev.email) || isActiveAdminRecord(freshAdmin);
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
            if (fresh) {
              const verifiedAdmin =
                isAuthorizedAdmin(fresh.uid, fresh.email) || isActiveAdminRecord(latestAdminDoc);
              const safeRole: UserRole = verifiedAdmin
                ? 'admin'
                : fresh.role === 'company'
                ? 'company'
                : 'student';
              persistSessionUser({ ...fresh, role: safeRole });
            }
          });
        } catch (err) {
          console.warn('Auth profile sync error:', err);
        }
      } else {
        setAdminRecord(null);
        persistSessionUser(null);
      }
      setLoading(false);
    });

    return () => {
      unsubAuth();
      if (unsubProfile) unsubProfile();
      if (unsubAdminDoc) unsubAdminDoc();
    };
  }, []);

  const loginWithEmail = async (email: string, password: string): Promise<UserProfile> => {
    const firebaseAuth = assertFirebaseAuthReady();
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      throw new Error('Please enter a valid email address.');
    }
    if (!password) {
      throw new Error('Please enter your password.');
    }

    try {
      const cred = await signInWithEmailAndPassword(firebaseAuth, cleanEmail, password);
      const profile = await buildProfileFromFirebase(cred.user);
      persistSessionUser(profile);
      return profile;
    } catch (fbErr: unknown) {
      throw new Error(getFriendlyAuthErrorMessage(fbErr));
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

    try {
      const cred = await createUserWithEmailAndPassword(
        firebaseAuth,
        cleanEmail,
        params.password
      );
      await updateProfile(cred.user, { displayName: cleanName }).catch(() => {});
      const profile = await buildProfileFromFirebase(cred.user, {
        name: cleanName,
        role: requestedRole,
        referredBy: params.referralCode?.trim() || undefined,
      });

      if (params.referralCode?.trim()) {
        await dataService
          .trackReferralSignup(params.referralCode.trim(), profile)
          .catch(() => {});
      }
      persistSessionUser(profile);
      return profile;
    } catch (fbErr: unknown) {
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
      throw new Error(getFriendlyAuthErrorMessage(fbErr));
    }
  };

  const loginWithGoogle = async (role: UserRole = 'student'): Promise<UserProfile | null> => {
    const firebaseAuth = assertFirebaseAuthReady();
    const requestedRole: UserRole = role === 'company' ? 'company' : 'student';

    try {
      const cred = await signInWithPopup(firebaseAuth, googleProvider);
      const profile = await buildProfileFromFirebase(cred.user, { role: requestedRole });
      persistSessionUser(profile);
      return profile;
    } catch (fbErr: unknown) {
      const code = extractFirebaseErrorCode(fbErr);
      if (code === 'auth/popup-blocked') {
        try {
          sessionStorage.setItem(PENDING_GOOGLE_ROLE_KEY, requestedRole);
        } catch {}
        await signInWithRedirect(firebaseAuth, googleProvider);
        return null;
      }
      throw new Error(getFriendlyAuthErrorMessage(fbErr));
    }
  };

  const logout = async () => {
    if (auth) {
      try {
        await signOut(auth);
      } catch {}
    }
    dataService.clearSession();
    setAdminRecord(null);
    persistSessionUser(null);
  };

  const refreshUser = async () => {
    const targetUid = firebaseUser?.uid || user?.uid;
    if (!targetUid) return;
    const [fresh, freshAdmin] = await Promise.all([
      dataService.getUserProfile(targetUid),
      dataService.getAdminUserRecord(targetUid),
    ]);
    setAdminRecord(freshAdmin);
    if (fresh) {
      const verifiedAdmin =
        isAuthorizedAdmin(fresh.uid, fresh.email) || isActiveAdminRecord(freshAdmin);
      persistSessionUser({
        ...fresh,
        role: verifiedAdmin
          ? 'admin'
          : fresh.role === 'company'
          ? 'company'
          : 'student',
      });
    }
  };

  const updateLocalUser = (updated: UserProfile) => {
    persistSessionUser(updated);
  };

  const isAdmin = Boolean(
    user &&
      firebaseUser &&
      (isAuthorizedAdmin(user.uid, user.email) || isActiveAdminRecord(adminRecord))
  );

  const hasAdminPermission = (permission: AdminPermission): boolean => {
    if (!isAdmin) return false;
    if (isAuthorizedAdmin(user?.uid, user?.email)) return true;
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
        isAdmin,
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
