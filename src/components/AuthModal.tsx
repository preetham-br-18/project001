import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  X,
  Mail,
  Lock,
  User,
  Gift,
  Building2,
  GraduationCap,
  AlertCircle,
  CheckCircle2,
  ArrowLeft,
  Copy,
  Check,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { firebaseConfig } from '../firebase/config';
import { UserProfile, UserRole } from '../types';
import { VirInternLogo } from './VirInternLogo';
import {
  readPendingReferralCode,
  readPendingReferralMeta,
  storePendingReferralCode,
} from '../utils/ambassadorUtils';

interface AuthModalProps {
  isOpen: boolean;
  initialMode?: 'login' | 'register';
  initialNotice?: string | null;
  onClearNotice?: () => void;
  onClose: () => void;
  onSuccess?: (profile?: UserProfile) => void;
}

type AuthModalMode = 'login' | 'register' | 'reset';

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  initialMode = 'login',
  initialNotice = null,
  onClearNotice,
  onClose,
  onSuccess,
}) => {
  const {
    loginWithEmail,
    registerWithEmail,
    resetPassword,
    loginWithGoogle,
    isFirebaseReady,
    authError,
    clearAuthError,
  } = useAuth();

  const [mode, setMode] = useState<AuthModalMode>(initialMode);
  const [role, setRole] = useState<UserRole>('student');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [referralCode, setReferralCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [infoMessage, setInfoMessage] = useState('');
  const [copiedDomain, setCopiedDomain] = useState(false);

  useEffect(() => {
    setSubmitting(false);
    if (isOpen) {
      setMode(initialMode);
      setError('');
      setInfoMessage(initialNotice || '');
      clearAuthError();
      const pendingRef = readPendingReferralCode();
      if (pendingRef) {
        setReferralCode((prev) => prev || pendingRef);
      }
    }
  }, [isOpen, initialMode, initialNotice, clearAuthError]);

  useEffect(() => {
    if (isOpen && authError && !error) {
      setError(authError);
    }
  }, [isOpen, authError, error]);

  const switchMode = (nextMode: AuthModalMode) => {
    setMode(nextMode);
    setSubmitting(false);
    setError('');
    setInfoMessage('');
    onClearNotice?.();
    clearAuthError();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError('');
    setInfoMessage('');
    onClearNotice?.();
    clearAuthError();
    setSubmitting(true);
    try {
      if (mode === 'reset') {
        await resetPassword(email);
        setInfoMessage(
          `Password reset link sent to ${email.trim().toLowerCase()}. Please check your inbox and spam folder.`
        );
        return;
      }

      if (mode === 'login') {
        const profile = await loginWithEmail(email, password);
        onSuccess?.(profile);
        onClose();
        return;
      }

      if (mode === 'register') {
        const profile = await registerWithEmail({
          name,
          email,
          password,
          role,
          referralCode,
        });
        onSuccess?.(profile);
        onClose();
      }
    } catch (err: any) {
      setError(err?.message || 'Authentication failed. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogle = async () => {
    if (submitting) return;
    setError('');
    setInfoMessage('');
    onClearNotice?.();
    clearAuthError();
    setSubmitting(true);
    try {
      const effectiveRef = referralCode.trim() || readPendingReferralCode() || undefined;
      if (effectiveRef) {
        storePendingReferralCode(effectiveRef, { source: 'google' });
      }
      const profile = await loginWithGoogle(role, effectiveRef);
      if (profile) {
        onSuccess?.(profile);
        onClose();
      }
    } catch (err: any) {
      setError(
        err?.message ||
          'Google sign-in could not complete. Please verify your popup permissions or use Email & Password.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-xs flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md overflow-hidden my-auto max-h-[90dvh] flex flex-col"
          >
            <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/70 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <VirInternLogo variant="icon" size="md" alt="VirIntern" />
                <div className="min-w-0">
                  <h2 className="font-bold text-base sm:text-lg text-slate-900 truncate">
                    {mode === 'login'
                      ? 'Sign In to VirIntern'
                      : mode === 'register'
                      ? 'Create Your Account'
                      : 'Reset Your Password'}
                  </h2>
                  <p className="text-xs text-slate-500 truncate">
                    Virtual Internship, Verification & Career Platform
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 cursor-pointer shrink-0"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 sm:p-6 space-y-4 overflow-y-auto">
              {!isFirebaseReady && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2 text-xs text-amber-900">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                  <span>
                    Firebase project <strong>{firebaseConfig.projectId}</strong> requires Web SDK keys (
                    <code>VITE_FIREBASE_API_KEY</code> and <code>VITE_FIREBASE_APP_ID</code>) in{' '}
                    <code>.env.local</code> or <code>firebase-applet-config.json</code>.
                  </span>
                </div>
              )}

              {mode === 'register' && (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setRole('student')}
                      className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border text-xs font-semibold transition-all cursor-pointer ${
                        role === 'student'
                          ? 'border-[#0A66C2] bg-blue-50/70 text-[#0A66C2]'
                          : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <GraduationCap className="w-4 h-4" />
                      Intern / Student
                    </button>
                    <button
                      type="button"
                      onClick={() => setRole('company')}
                      className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border text-xs font-semibold transition-all cursor-pointer ${
                        role === 'company'
                          ? 'border-[#0A66C2] bg-blue-50/70 text-[#0A66C2]'
                          : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <Building2 className="w-4 h-4" />
                      Company / Recruiter
                    </button>
                  </div>
                  {role === 'company' && (
                    <p className="text-[11px] text-[#0A66C2] bg-blue-50/70 border border-blue-200 rounded-xl px-3 py-2 leading-relaxed">
                      Company accounts require administrator verification. After creating your
                      account, submit your company details to unlock talent discovery and job postings.
                    </p>
                  )}
                </div>
              )}

              {error && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 flex items-start gap-2 text-xs text-red-700">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div className="space-y-2 flex-1">
                    <p>{error}</p>
                    {error.includes('Authorized domains') &&
                      typeof window !== 'undefined' &&
                      window.location?.hostname && (
                        <div className="flex items-center justify-between gap-2 bg-white/80 border border-red-200 rounded-lg px-2.5 py-1.5">
                          <code className="text-[11px] font-mono text-red-900 break-all">
                            {window.location.hostname}
                          </code>
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard
                                ?.writeText(window.location.hostname)
                                .then(() => {
                                  setCopiedDomain(true);
                                  setTimeout(() => setCopiedDomain(false), 2000);
                                })
                                .catch(() => {});
                            }}
                            className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded bg-red-100 hover:bg-red-200 text-red-800 font-semibold text-[11px] cursor-pointer"
                          >
                            {copiedDomain ? (
                              <>
                                <Check className="w-3 h-3" /> Copied
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" /> Copy Domain
                              </>
                            )}
                          </button>
                        </div>
                      )}
                  </div>
                </div>
              )}

              {infoMessage && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 flex items-start gap-2 text-xs text-emerald-800">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
                  <span>{infoMessage}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-3.5">
                {mode === 'register' && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {role === 'company' ? 'Representative / Contact Name' : 'Full Name'}
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                      <input
                        type="text"
                        required
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder={
                          role === 'company'
                            ? 'Your full name (company representative)'
                            : 'Enter your full legal name'
                        }
                        className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:border-[#0A66C2]"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Email Address
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                    <input
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:border-[#0A66C2]"
                    />
                  </div>
                </div>

                {mode !== 'reset' && (
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-semibold text-slate-700">
                        Password
                      </label>
                      {mode === 'login' && (
                        <button
                          type="button"
                          onClick={() => switchMode('reset')}
                          className="text-xs font-semibold text-[#0A66C2] hover:underline cursor-pointer"
                        >
                          Forgot password?
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                      <input
                        type="password"
                        required
                        minLength={6}
                        autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••"
                        className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:border-[#0A66C2]"
                      />
                    </div>
                  </div>
                )}

                {mode === 'register' && role === 'student' && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Referral Code (Optional)
                    </label>
                    <div className="relative">
                      <Gift className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                      <input
                        type="text"
                        value={referralCode}
                        onChange={(e) => setReferralCode(e.target.value.toUpperCase())}
                        placeholder="e.g. AMB-STYL010Z"
                        className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:border-[#0A66C2]"
                      />
                    </div>
                    {(() => {
                      const meta = readPendingReferralMeta();
                      const shownCode = referralCode.trim().toUpperCase();
                      if (!shownCode || !meta || meta.code !== shownCode) return null;
                      return (
                        <p className="mt-1.5 text-[11px] font-medium text-emerald-700 flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            Referral code <strong>{shownCode}</strong> applied
                            {meta.ambassadorName ? ` (${meta.ambassadorName})` : ''}.
                          </span>
                        </p>
                      );
                    })()}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 rounded-full bg-[#0A66C2] hover:bg-[#004182] disabled:opacity-60 text-white font-semibold text-sm transition-colors cursor-pointer"
                >
                  {submitting
                    ? 'Please wait...'
                    : mode === 'login'
                    ? 'Sign In'
                    : mode === 'register'
                    ? 'Create Account'
                    : 'Send Reset Email'}
                </button>
              </form>

              {mode !== 'reset' && (
                <>
                  <div className="relative flex py-1 items-center">
                    <div className="grow border-t border-slate-200" />
                    <span className="shrink mx-3 text-xs text-slate-400 uppercase">or</span>
                    <div className="grow border-t border-slate-200" />
                  </div>

                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleGoogle}
                    className="w-full py-2.5 px-4 rounded-full border border-slate-200 hover:bg-slate-50 text-sm font-semibold text-slate-900 flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <svg className="w-4 h-4" viewBox="0 0 24 24">
                      <path
                        fill="#4285F4"
                        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                      />
                    </svg>
                    Continue with Google
                  </button>
                </>
              )}

              <div className="text-center text-xs text-slate-600 pt-1">
                {mode === 'login' ? (
                  <>
                    New to VirIntern?{' '}
                    <button
                      type="button"
                      onClick={() => switchMode('register')}
                      className="font-semibold text-[#0A66C2] hover:underline cursor-pointer"
                    >
                      Create free account
                    </button>
                  </>
                ) : mode === 'register' ? (
                  <>
                    Already have an account?{' '}
                    <button
                      type="button"
                      onClick={() => switchMode('login')}
                      className="font-semibold text-[#0A66C2] hover:underline cursor-pointer"
                    >
                      Sign in
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => switchMode('login')}
                    className="inline-flex items-center gap-1 font-semibold text-[#0A66C2] hover:underline cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Back to Sign In
                  </button>
                )}
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
