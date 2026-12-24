import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, CheckCircle2, X } from 'lucide-react';
import { useAuth } from './contexts/AuthContext';
import { ActiveTab, Navbar } from './components/Navbar';
import { AuthModal } from './components/AuthModal';
import { StudentDashboard } from './components/StudentDashboard';
import { AdminPortal } from './components/AdminPortal';
import { CompanyPortal } from './components/CompanyPortal';
import { LeaderboardView } from './components/LeaderboardView';
import { CareerKitAndCerts } from './components/CareerKitAndCerts';
import { VirInternStoreView } from './components/VirInternStoreView';
import { DashboardSkeleton } from './components/SkeletonLoaders';
import {
  CertificateVerifyView,
  DomainsCatalogView,
  LandingView,
  OpportunitiesView,
  ProfileSettingsView,
} from './components/PublicViews';
import { Footer } from './components/Footer';
import { VirInternLogo } from './components/VirInternLogo';
import {
  PrivacyPolicyPage,
  RefundPolicyPage,
  TermsConditionsPage,
} from './components/LegalPages';
import { DomainItem, UserProfile } from './types';
import { dataService } from './services/dataService';
import { ScrollProgressBar, VIRINTERN_EASE } from './components/MotionPrimitives';
import {
  buildOfficialStorePath,
  isLegalAppTab,
  isProtectedAppTab,
  parseOfficialRoute,
  StoreSectionMode,
} from './utils/storeRouting';
import { applyRouteSeo } from './utils/seo';
import {
  EMAIL_NOT_VERIFIED_LOGIN_MESSAGE,
  parseEmailVerificationUrlParams,
} from './utils/emailVerification';

export default function App() {
  const {
    user,
    firebaseUser,
    loading,
    isAdmin,
    isEmailVerified,
    pendingVerificationEmail,
    authError,
    clearAuthError,
    refreshUser,
    verifyEmailActionCode,
  } = useAuth();

  const initialRoute =
    typeof window !== 'undefined'
      ? parseOfficialRoute(window.location.pathname, window.location.search)
      : {
          tab: 'home' as ActiveTab,
          storeSection: 'catalog' as StoreSectionMode,
          productSlug: null,
          hasPaymentReturn: false,
          verifyCredentialId: null,
        };

  const [activeTab, setActiveTab] = useState<ActiveTab>(
    isProtectedAppTab(initialRoute.tab) ? 'home' : initialRoute.tab
  );
  const [storeInitialSection, setStoreInitialSection] = useState<StoreSectionMode>(
    initialRoute.storeSection
  );
  const [storeProductSlug, setStoreProductSlug] = useState<string | null>(
    initialRoute.productSlug
  );
  const [opportunitiesInitialView, setOpportunitiesInitialView] = useState<'browse' | 'applications'>('browse');
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [verificationBanner, setVerificationBanner] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const prevUserUidRef = useRef<string | null>(null);
  const requestedProtectedRouteRef = useRef<boolean>(isProtectedAppTab(initialRoute.tab));
  const processedActionCodeRef = useRef(false);

  const isVerifiedSession = Boolean(user && firebaseUser?.emailVerified && isEmailVerified);

  const syncOfficialUrl = (
    tab: ActiveTab,
    options?: { section?: StoreSectionMode; productSlug?: string | null; replace?: boolean }
  ) => {
    if (typeof window === 'undefined') return;
    const currentParams = new URLSearchParams(window.location.search);
    if (currentParams.get('payment_status') === 'verify' && tab === 'store') {
      return;
    }

    let targetPath = '/';
    if (tab === 'store') {
      targetPath = buildOfficialStorePath({
        section: options?.section ?? 'catalog',
        productSlug: options?.productSlug ?? null,
      });
    } else if (tab === 'domains') {
      targetPath = '/domains';
    } else if (tab === 'leaderboard') {
      targetPath = '/leaderboard';
    } else if (tab === 'verify') {
      const verifyId = currentParams.get('verify');
      targetPath = verifyId ? `/verify?verify=${encodeURIComponent(verifyId)}` : '/verify';
    } else if (tab === 'privacy-policy') {
      targetPath = '/privacy-policy';
    } else if (tab === 'terms-and-conditions') {
      targetPath = '/terms-and-conditions';
    } else if (tab === 'refund-policy') {
      targetPath = '/refund-policy';
    }

    const currentFull = `${window.location.pathname}${window.location.search}`;
    if (currentFull === targetPath) return;

    try {
      if (options?.replace) {
        window.history.replaceState({}, document.title, targetPath);
      } else {
        window.history.pushState({}, document.title, targetPath);
      }
    } catch {}
  };

  // Handle Firebase email verification links (?mode=verifyEmail&oobCode=...) or return redirects (?emailVerified=1)
  useEffect(() => {
    if (typeof window === 'undefined' || processedActionCodeRef.current) return;
    const action = parseEmailVerificationUrlParams(window.location.search);
    if (!action.isVerifyEmailAction && !action.hasVerifiedRedirectFlag) return;
    processedActionCodeRef.current = true;

    const cleanVerificationParamsFromUrl = () => {
      try {
        const url = new URL(window.location.href);
        url.searchParams.delete('mode');
        url.searchParams.delete('oobCode');
        url.searchParams.delete('apiKey');
        url.searchParams.delete('lang');
        url.searchParams.delete('continueUrl');
        url.searchParams.delete('emailVerified');
        const nextUrl = `${url.pathname}${url.search ? url.search : ''}`;
        window.history.replaceState({}, document.title, nextUrl || '/');
      } catch {}
    };

    if (action.isVerifyEmailAction && action.oobCode) {
      verifyEmailActionCode(action.oobCode)
        .then((res) => {
          cleanVerificationParamsFromUrl();
          setVerificationBanner({ type: 'success', message: res.message });
          setAuthNotice(res.message);
          setAuthMode('login');
          setAuthModalOpen(true);
        })
        .catch((err: any) => {
          cleanVerificationParamsFromUrl();
          const message =
            err?.message ||
            'This verification link could not be validated or has expired. Please sign in or request a new verification email.';
          setVerificationBanner({ type: 'error', message });
          setAuthMode('login');
          setAuthModalOpen(true);
        });
      return;
    }

    if (action.hasVerifiedRedirectFlag) {
      cleanVerificationParamsFromUrl();
      const message =
        'Your email address has been verified! Sign in below to access your VirIntern dashboard.';
      setVerificationBanner({ type: 'success', message });
      setAuthNotice(message);
      setAuthMode('login');
      setAuthModalOpen(true);
    }
  }, [verifyEmailActionCode]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlePopState = () => {
      const parsed = parseOfficialRoute(window.location.pathname, window.location.search);
      if (isProtectedAppTab(parsed.tab) && !isVerifiedSession) {
        setActiveTab('home');
        setAuthMode('login');
        setAuthNotice(
          pendingVerificationEmail
            ? EMAIL_NOT_VERIFIED_LOGIN_MESSAGE
            : 'Please verify your email and sign in to access that page.'
        );
        setAuthModalOpen(true);
        syncOfficialUrl('home', { replace: true });
        return;
      }
      setActiveTab(parsed.tab);
      setStoreInitialSection(parsed.storeSection);
      setStoreProductSlug(parsed.productSlug);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [isVerifiedSession, pendingVerificationEmail]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    const customPath =
      activeTab === 'store'
        ? buildOfficialStorePath({ section: storeInitialSection, productSlug: storeProductSlug })
        : undefined;
    applyRouteSeo(activeTab, customPath);
  }, [activeTab, storeInitialSection, storeProductSlug]);

  const navigateToDashboardForUser = (targetUser: UserProfile, adminFlag: boolean) => {
    const parsed =
      typeof window !== 'undefined'
        ? parseOfficialRoute(window.location.pathname, window.location.search)
        : initialRoute;

    if (parsed.tab === 'verify') {
      setActiveTab('verify');
      return;
    }

    if (isLegalAppTab(parsed.tab) || isLegalAppTab(activeTab)) {
      setActiveTab(isLegalAppTab(parsed.tab) ? parsed.tab : activeTab);
      return;
    }

    if (parsed.tab === 'store' || activeTab === 'store') {
      setActiveTab('store');
      if (parsed.hasPaymentReturn) {
        setStoreInitialSection('my-purchases');
      }
      return;
    }

    const params =
      typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    const requestedTab = params?.get('tab');
    const destination: ActiveTab =
      requestedTab === 'career' || parsed.hasPaymentReturn
        ? 'career'
        : adminFlag || targetUser.role === 'admin'
        ? 'admin'
        : targetUser.role === 'company'
        ? 'company'
        : 'dashboard';
    setActiveTab(destination);
  };

  useEffect(() => {
    if (loading) return;
    if (isVerifiedSession && user) {
      const justSignedIn = prevUserUidRef.current !== user.uid;
      prevUserUidRef.current = user.uid;

      if (justSignedIn) {
        requestedProtectedRouteRef.current = false;
        setAuthModalOpen(false);
        setVerificationBanner(null);
        setAuthNotice(null);
        if (activeTab !== 'verify' && activeTab !== 'store' && !isLegalAppTab(activeTab)) {
          navigateToDashboardForUser(user, isAdmin);
        }
      } else if (activeTab === 'home') {
        navigateToDashboardForUser(user, isAdmin);
      } else if (activeTab === 'admin' && !isAdmin) {
        setActiveTab(user.role === 'company' ? 'company' : 'dashboard');
      } else if (activeTab === 'company' && user.role !== 'company' && !isAdmin) {
        setActiveTab('dashboard');
      }
    } else {
      prevUserUidRef.current = null;
      if (isProtectedAppTab(activeTab) || requestedProtectedRouteRef.current) {
        const hadProtectedRequest = requestedProtectedRouteRef.current || isProtectedAppTab(activeTab);
        requestedProtectedRouteRef.current = false;
        if (isProtectedAppTab(activeTab)) {
          setActiveTab('home');
        }
        syncOfficialUrl('home', { replace: true });
        if (hadProtectedRequest) {
          setAuthMode('login');
          setAuthNotice(
            pendingVerificationEmail
              ? EMAIL_NOT_VERIFIED_LOGIN_MESSAGE
              : 'Please sign in with a verified email address to access your VirIntern dashboard.'
          );
          setAuthModalOpen(true);
        }
      }
    }
  }, [user, isVerifiedSession, isAdmin, loading, activeTab, pendingVerificationEmail]);

  const openAuth = (mode: 'login' | 'register' = 'login') => {
    setAuthMode(mode);
    setAuthModalOpen(true);
  };

  const openStoreRoute = (options?: {
    section?: StoreSectionMode;
    productSlug?: string | null;
  }) => {
    const nextSection = options?.section ?? 'catalog';
    const nextSlug = options?.productSlug ?? null;
    setStoreInitialSection(nextSection);
    setStoreProductSlug(nextSlug);
    setActiveTab('store');
    syncOfficialUrl('store', { section: nextSection, productSlug: nextSlug });
  };

  const handleSelectTab = (tab: ActiveTab) => {
    if (isProtectedAppTab(tab) && !isVerifiedSession) {
      setAuthNotice(
        pendingVerificationEmail
          ? EMAIL_NOT_VERIFIED_LOGIN_MESSAGE
          : 'Please sign in with a verified email address to continue.'
      );
      openAuth('login');
      return;
    }
    if (tab === 'store') {
      openStoreRoute({ section: 'catalog', productSlug: null });
      return;
    }
    setStoreProductSlug(null);
    setActiveTab(tab);
    syncOfficialUrl(tab);
  };

  const handleAuthSuccess = (profile?: UserProfile) => {
    if (profile) {
      prevUserUidRef.current = profile.uid;
      navigateToDashboardForUser(profile, profile.role === 'admin' || isAdmin);
    }
  };

  const handleStartTrack = async (domain: DomainItem) => {
    if (!isVerifiedSession || !user) {
      openAuth('register');
      return;
    }
    if (!user.agreementAccepted) {
      handleSelectTab('dashboard');
      return;
    }
    await dataService.startInternship(user, domain);
    await refreshUser();
    handleSelectTab('dashboard');
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-slate-900">
      <ScrollProgressBar />
      <Navbar
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        onOpenStorePurchases={() => openStoreRoute({ section: 'my-purchases', productSlug: null })}
        onOpenAuth={openAuth}
      />

      {verificationBanner && !authModalOpen && (
        <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 pt-4 no-print">
          <div
            className={`p-3.5 rounded-xl border flex items-start justify-between gap-3 text-xs shadow-2xs ${
              verificationBanner.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            <div className="flex items-start gap-2">
              {verificationBanner.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              )}
              <span>{verificationBanner.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setVerificationBanner(null)}
              className="p-1 rounded hover:bg-black/5 cursor-pointer"
              aria-label="Dismiss verification notification"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {authError && !authModalOpen && (
        <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 pt-4 no-print">
          <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 flex items-start justify-between gap-3 text-xs text-red-800 shadow-2xs">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              <span>{authError}</span>
            </div>
            <button
              type="button"
              onClick={clearAuthError}
              className="p-1 rounded hover:bg-red-100 text-red-600 cursor-pointer"
              aria-label="Dismiss authentication alert"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      <main className={isLegalAppTab(activeTab) ? 'flex-1' : 'flex-1 pb-16'}>
        {loading ? (
          <div className="space-y-2 pt-8">
            <div className="flex flex-col items-center justify-center gap-2.5 pb-2" role="status" aria-live="polite">
              <VirInternLogo variant="stacked" size="md" alt="VirIntern" className="animate-pulse" />
              <span className="text-xs font-medium text-slate-500">Loading VirIntern...</span>
            </div>
            <DashboardSkeleton />
          </div>
        ) : (
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2, ease: VIRINTERN_EASE }}
            >
              {activeTab === 'home' && (
                <LandingView
                  onOpenAuth={openAuth}
                  onExploreDomains={() => handleSelectTab('domains')}
                  onVerifyId={() => handleSelectTab('verify')}
                  onOpenStore={() => openStoreRoute({ section: 'catalog', productSlug: null })}
                  onOpenStoreProduct={(productSlug) =>
                    openStoreRoute({ section: 'catalog', productSlug })
                  }
                />
              )}
              {activeTab === 'domains' && (
                <DomainsCatalogView onStartTrack={handleStartTrack} />
              )}
              {activeTab === 'leaderboard' && <LeaderboardView />}
              {activeTab === 'verify' && <CertificateVerifyView />}
              {activeTab === 'dashboard' && isVerifiedSession && user && (
                <StudentDashboard
                  onNavigateDomains={() => handleSelectTab('domains')}
                  onNavigateCareer={() => handleSelectTab('career')}
                  onNavigateStore={() => openStoreRoute({ section: 'catalog', productSlug: null })}
                  onNavigateOpportunities={(view = 'browse') => {
                    setOpportunitiesInitialView(view);
                    handleSelectTab('opportunities');
                  }}
                />
              )}
              {activeTab === 'career' && isVerifiedSession && user && <CareerKitAndCerts />}
              {activeTab === 'store' && (
                <VirInternStoreView
                  initialSection={storeInitialSection}
                  requestedProductSlug={storeProductSlug}
                  onProductRouteChange={(slug) => {
                    setStoreProductSlug(slug);
                    if (slug) {
                      setStoreInitialSection('catalog');
                      syncOfficialUrl('store', { section: 'catalog', productSlug: slug });
                    } else {
                      syncOfficialUrl('store', { section: storeInitialSection, productSlug: null });
                    }
                  }}
                  onSectionRouteChange={(section) => {
                    setStoreInitialSection(section);
                    setStoreProductSlug(null);
                    syncOfficialUrl('store', { section, productSlug: null });
                  }}
                  onOpenAuth={openAuth}
                />
              )}
              {activeTab === 'opportunities' && isVerifiedSession && user && (
                <OpportunitiesView initialView={opportunitiesInitialView} />
              )}
              {activeTab === 'profile' && isVerifiedSession && user && <ProfileSettingsView />}
              {activeTab === 'admin' && isVerifiedSession && isAdmin && <AdminPortal />}
              {activeTab === 'company' && isVerifiedSession && user?.role === 'company' && (
                <CompanyPortal />
              )}
              {activeTab === 'privacy-policy' && (
                <PrivacyPolicyPage
                  onBack={() =>
                    handleSelectTab(
                      isVerifiedSession && user
                        ? isAdmin
                          ? 'admin'
                          : user.role === 'company'
                          ? 'company'
                          : 'dashboard'
                        : 'home'
                    )
                  }
                  onSelectTab={handleSelectTab}
                />
              )}
              {activeTab === 'terms-and-conditions' && (
                <TermsConditionsPage
                  onBack={() =>
                    handleSelectTab(
                      isVerifiedSession && user
                        ? isAdmin
                          ? 'admin'
                          : user.role === 'company'
                          ? 'company'
                          : 'dashboard'
                        : 'home'
                    )
                  }
                  onSelectTab={handleSelectTab}
                />
              )}
              {activeTab === 'refund-policy' && (
                <RefundPolicyPage
                  onBack={() =>
                    handleSelectTab(
                      isVerifiedSession && user
                        ? isAdmin
                          ? 'admin'
                          : user.role === 'company'
                          ? 'company'
                          : 'dashboard'
                        : 'home'
                    )
                  }
                  onSelectTab={handleSelectTab}
                />
              )}
            </motion.div>
          </AnimatePresence>
        )}
      </main>

      <Footer
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        onOpenStore={() => openStoreRoute({ section: 'catalog', productSlug: null })}
      />

      <AuthModal
        isOpen={authModalOpen}
        initialMode={authMode}
        initialNotice={authNotice}
        onClearNotice={() => setAuthNotice(null)}
        onClose={() => setAuthModalOpen(false)}
        onSuccess={handleAuthSuccess}
      />
    </div>
  );
}
