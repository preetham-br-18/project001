import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  User as FirebaseUser,
} from 'firebase/auth';
import { auth, googleProvider } from '../firebase/firebase';
import { isAuthorizedAdmin } from '../firebase/config';
import { UserProfile, UserRole } from '../types';
import { dataService } from '../services/dataService';

interface AuthContextValue {
  user: UserProfile | null;
  firebaseUser: FirebaseUser | null;
  loading: boolean;
  isAdmin: boolean;
  loginWithEmail: (email: string, password: string) => Promise<UserProfile>;
  registerWithEmail: (params: {
    name: string;
    email: string;
    password: string;
    role?: UserRole;
    referralCode?: string;
  }) => Promise<UserProfile>;
  loginWithGoogle: (role?: UserRole) => Promise<UserProfile>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  updateLocalUser: (updated: UserProfile) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const SESSION_STORAGE_KEY = 'virintern_active_session_user';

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

  const buildProfileFromFirebase = async (
    fbUser: FirebaseUser,
    overrides?: Partial<UserProfile>
  ): Promise<UserProfile> => {
    const email = (fbUser.email || overrides?.email || '').toLowerCase().trim();
    const existing = await dataService.getUserProfile(fbUser.uid);
    const adminCheck = isAuthorizedAdmin(fbUser.uid, email);
    const resolvedRole: UserRole = adminCheck
      ? 'admin'
      : overrides?.role || existing?.role || 'student';

    const resolvedName =
      overrides?.name ||
      fbUser.displayName ||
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
    let unsubProfile: (() => void) | null = null;
    const unsubAuth = onAuthStateChanged(auth, async (fbUser) => {
      setFirebaseUser(fbUser);
      if (unsubProfile) {
        unsubProfile();
        unsubProfile = null;
      }

      if (fbUser) {
        try {
          const profile = await buildProfileFromFirebase(fbUser);
          persistSessionUser(profile);
          unsubProfile = dataService.subscribeUserProfile(fbUser.uid, (fresh) => {
            if (fresh) {
              const adminRole = isAuthorizedAdmin(fresh.uid, fresh.email)
                ? 'admin'
                : fresh.role;
              persistSessionUser({ ...fresh, role: adminRole });
            }
          });
        } catch (err) {
          console.warn('Auth profile sync error:', err);
        }
      }
      setLoading(false);
    });

    return () => {
      unsubAuth();
      if (unsubProfile) unsubProfile();
    };
  }, []);

  const loginWithEmail = async (email: string, password: string): Promise<UserProfile> => {
    const cleanEmail = email.trim().toLowerCase();
    try {
      const cred = await signInWithEmailAndPassword(auth, cleanEmail, password);
      const profile = await buildProfileFromFirebase(cred.user);
      persistSessionUser(profile);
      return profile;
    } catch (fbErr: any) {
      // Fallback to Express auth endpoint if Firebase Auth fails or account exists only in local server store
      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: cleanEmail, password }),
        });
        const data = await res.json();
        if (res.ok && data.user) {
          const role: UserRole = isAuthorizedAdmin(data.user.uid, data.user.email)
            ? 'admin'
            : data.user.role || 'student';
          const prof = { ...data.user, role } as UserProfile;
          persistSessionUser(prof);
          return prof;
        }
      } catch {}
      throw new Error(fbErr?.message || 'Sign in failed. Please check your credentials.');
    }
  };

  const registerWithEmail = async (params: {
    name: string;
    email: string;
    password: string;
    role?: UserRole;
    referralCode?: string;
  }): Promise<UserProfile> => {
    const cleanEmail = params.email.trim().toLowerCase();
    const cleanName = params.name.trim() || cleanEmail.split('@')[0];

    try {
      const cred = await createUserWithEmailAndPassword(auth, cleanEmail, params.password);
      await updateProfile(cred.user, { displayName: cleanName }).catch(() => {});
      const profile = await buildProfileFromFirebase(cred.user, {
        name: cleanName,
        role: params.role || 'student',
        referredBy: params.referralCode?.trim() || undefined,
      });

      if (params.referralCode?.trim()) {
        await dataService.trackReferralSignup(params.referralCode.trim(), profile).catch(() => {});
      }
      persistSessionUser(profile);
      return profile;
    } catch (fbErr: any) {
      // If Firebase rejects (e.g. email-already-in-use or restricted preview), try Express register if appropriate
      if (fbErr?.code === 'auth/email-already-in-use') {
        throw new Error('This email is already registered. Please sign in instead.');
      }
      try {
        const res = await fetch('/api/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: cleanName,
            email: cleanEmail,
            password: params.password,
            role: params.role || 'student',
            referredBy: params.referralCode?.trim() || undefined,
          }),
        });
        const data = await res.json();
        if (res.ok && data.user) {
          persistSessionUser(data.user);
          return data.user as UserProfile;
        }
      } catch {}
      throw new Error(fbErr?.message || 'Registration failed.');
    }
  };

  const loginWithGoogle = async (role: UserRole = 'student'): Promise<UserProfile> => {
    const cred = await signInWithPopup(auth, googleProvider);
    const profile = await buildProfileFromFirebase(cred.user, { role });
    persistSessionUser(profile);
    return profile;
  };

  const logout = async () => {
    try {
      await signOut(auth);
    } catch {}
    dataService.clearSession();
    persistSessionUser(null);
  };

  const refreshUser = async () => {
    if (!user?.uid) return;
    const fresh = await dataService.getUserProfile(user.uid);
    if (fresh) {
      persistSessionUser({
        ...fresh,
        role: isAuthorizedAdmin(fresh.uid, fresh.email) ? 'admin' : fresh.role,
      });
    }
  };

  const updateLocalUser = (updated: UserProfile) => {
    persistSessionUser(updated);
  };

  const isAdmin = Boolean(
    user && (user.role === 'admin' || isAuthorizedAdmin(user.uid, user.email))
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        firebaseUser,
        loading,
        isAdmin,
        loginWithEmail,
        registerWithEmail,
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
