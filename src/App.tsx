import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, X } from 'lucide-react';
import { useAuth } from './contexts/AuthContext';
import { ActiveTab, Navbar } from './components/Navbar';
import { AuthModal } from './components/AuthModal';
import { StudentDashboard } from './components/StudentDashboard';
import { AdminPortal } from './components/AdminPortal';
import { CompanyPortal } from './components/CompanyPortal';
import { LeaderboardView } from './components/LeaderboardView';
import { CareerKitAndCerts } from './components/CareerKitAndCerts';
import { VirInternStoreView } from './components/VirInternStoreView';
import { AmbassadorPage } from './components/AmbassadorPage';
import { AmbassadorVerifyPage } from './components/AmbassadorVerifyPage';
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
  clearPendingReferralCode,
  readPendingReferralCode,
  storePendingReferralCode,
} from './utils/ambassadorUtils';
import { ambassadorService } from './services/ambassadorService';

export default function App() {
  const {
    user,
    firebaseUser,
    loading,
    isAdmin,
    authError,
    clearAuthError,
    refreshUser,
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
  const [verifyAmbassadorId, setVerifyAmbassadorId] = useState<string | null>(
    initialRoute.verifyAmbassadorId ?? null
  );
  const [opportunitiesInitialView, setOpportunitiesInitialView] = useState<'browse' | 'applications'>('browse');
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const prevUserUidRef = useRef<string | null>(null);
  const requestedProtectedRouteRef = useRef<boolean>(isProtectedAppTab(initialRoute.tab));

  const isAuthenticatedSession = Boolean(user && firebaseUser);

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
    } else if (tab === 'ambassador') {
      targetPath = '/ambassador';
    } else if (tab === 'verify-ambassador') {
      targetPath = verifyAmbassadorId
        ? `/verify-ambassador/${encodeURIComponent(verifyAmbassadorId)}`
        : '/verify-ambassador';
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

    const activeRefParam = currentParams.get('ref') || currentParams.get('referral');
    if (activeRefParam && !targetPath.includes('ref=') && !isAuthenticatedSession) {
      const sep = targetPath.includes('?') ? '&' : '?';
      targetPath = `${targetPath}${sep}ref=${encodeURIComponent(activeRefParam.trim().toUpperCase())}`;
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

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const refParam = params.get('ref') || params.get('referral');
    const storedCode = refParam
      ? storePendingReferralCode(refParam, { source: 'link' })
      : readPendingReferralCode();

    if (!storedCode) return;
    if (refParam) {
      console.info('[REFERRAL] Captured referral code from URL', {
        urlCode: refParam.trim().toUpperCase(),
        effectiveCode: storedCode,
      });
    }

    let cancelled = false;
    void ambassadorService
      .validateCode(storedCode)
      .then((result) => {
        if (cancelled) return;
        if (result?.valid) {
          storePendingReferralCode(result.referralCode || storedCode, {
            force: true,
            source: refParam ? 'link' : 'persisted',
            validated: true,
            ambassadorName: result.ambassadorName,
          });
          console.info('[REFERRAL] Referral code validated', {
            code: result.referralCode || storedCode,
            ambassadorName: result.ambassadorName,
          });
        } else if (result?.reason === 'inactive' || result?.reason === 'not_found') {
          console.warn('[REFERRAL] Referral code is invalid or inactive', {
            code: storedCode,
            reason: result.reason,
          });
          // Only clear if the user explicitly passed a fresh invalid code or server confirms inactive/missing
          clearPendingReferralCode();
        }
      })
      .catch((err) => {
        console.warn('[REFERRAL] Referral validation deferred (network issue)', {
          code: storedCode,
          message: err instanceof Error ? err.message : String(err),
        });
      });

    return () => {
      cancelled = true;
    };
  }, [activeTab]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlePopState = () => {
      const parsed = parseOfficialRoute(window.location.pathname, window.location.search);
      if (isProtectedAppTab(parsed.tab) && !isAuthenticatedSession) {
        setActiveTab('home');
        setAuthMode('login');
        setAuthNotice('Please sign in to access that page.');
        setAuthModalOpen(true);
        syncOfficialUrl('home', { replace: true });
        return;
      }
      setActiveTab(parsed.tab);
      setStoreInitialSection(parsed.storeSection);
      setStoreProductSlug(parsed.productSlug);
      setVerifyAmbassadorId(parsed.verifyAmbassadorId ?? null);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [isAuthenticatedSession]);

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

    if (parsed.tab === 'verify-ambassador') {
      setActiveTab('verify-ambassador');
      setVerifyAmbassadorId(parsed.verifyAmbassadorId ?? null);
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
    if (isAuthenticatedSession && user) {
      const justSignedIn = prevUserUidRef.current !== user.uid;
      prevUserUidRef.current = user.uid;

      if (justSignedIn) {
        requestedProtectedRouteRef.current = false;
        setAuthModalOpen(false);
        setAuthNotice(null);
        if (
          activeTab !== 'verify' &&
          activeTab !== 'verify-ambassador' &&
          activeTab !== 'store' &&
          activeTab !== 'ambassador' &&
          !isLegalAppTab(activeTab)
        ) {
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
          setAuthNotice('Please sign in to access your VirIntern dashboard.');
          setAuthModalOpen(true);
        }
      }
    }
  }, [user, isAuthenticatedSession, isAdmin, loading, activeTab]);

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
    if (isProtectedAppTab(tab) && !isAuthenticatedSession) {
      setAuthNotice('Please sign in to continue.');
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
    if (!isAuthenticatedSession || !user) {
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
              {activeTab === 'ambassador' && (
                <AmbassadorPage onOpenAuth={openAuth} />
              )}
              {activeTab === 'verify-ambassador' && (
                <AmbassadorVerifyPage
                  ambassadorId={verifyAmbassadorId}
                  onNavigateId={(nextId) => {
                    setVerifyAmbassadorId(nextId);
                    try {
                      window.history.pushState(
                        {},
                        document.title,
                        `/verify-ambassador/${encodeURIComponent(nextId)}`
                      );
                    } catch {}
                  }}
                  onBackHome={() => handleSelectTab('home')}
                />
              )}
              {activeTab === 'verify' && <CertificateVerifyView />}
              {activeTab === 'dashboard' && isAuthenticatedSession && user && (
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
              {activeTab === 'career' && isAuthenticatedSession && user && <CareerKitAndCerts />}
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
              {activeTab === 'opportunities' && isAuthenticatedSession && user && (
                <OpportunitiesView initialView={opportunitiesInitialView} />
              )}
              {activeTab === 'profile' && isAuthenticatedSession && user && <ProfileSettingsView />}
              {activeTab === 'admin' && isAuthenticatedSession && isAdmin && <AdminPortal />}
              {activeTab === 'company' && isAuthenticatedSession && user?.role === 'company' && (
                <CompanyPortal />
              )}
              {activeTab === 'privacy-policy' && (
                <PrivacyPolicyPage
                  onBack={() =>
                    handleSelectTab(
                      isAuthenticatedSession && user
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
                      isAuthenticatedSession && user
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
                      isAuthenticatedSession && user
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
