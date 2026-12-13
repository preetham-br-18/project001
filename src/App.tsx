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
import { DashboardSkeleton } from './components/SkeletonLoaders';
import {
  CertificateVerifyView,
  DomainsCatalogView,
  LandingView,
  OpportunitiesView,
  ProfileSettingsView,
} from './components/PublicViews';
import { DomainItem, UserProfile } from './types';
import { dataService } from './services/dataService';
import { ScrollProgressBar, VIRINTERN_EASE } from './components/MotionPrimitives';
import {
  buildOfficialStorePath,
  parseOfficialRoute,
  StoreSectionMode,
} from './utils/storeRouting';

export default function App() {
  const { user, loading, isAdmin, authError, clearAuthError, refreshUser } = useAuth();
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

  const [activeTab, setActiveTab] = useState<ActiveTab>(initialRoute.tab);
  const [storeInitialSection, setStoreInitialSection] = useState<StoreSectionMode>(
    initialRoute.storeSection
  );
  const [storeProductSlug, setStoreProductSlug] = useState<string | null>(
    initialRoute.productSlug
  );
  const [opportunitiesInitialView, setOpportunitiesInitialView] = useState<'browse' | 'applications'>('browse');
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const prevUserUidRef = useRef<string | null>(null);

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
    const handlePopState = () => {
      const parsed = parseOfficialRoute(window.location.pathname, window.location.search);
      setActiveTab(parsed.tab);
      setStoreInitialSection(parsed.storeSection);
      setStoreProductSlug(parsed.productSlug);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [activeTab]);

  const navigateToDashboardForUser = (targetUser: UserProfile, adminFlag: boolean) => {
    const parsed =
      typeof window !== 'undefined'
        ? parseOfficialRoute(window.location.pathname, window.location.search)
        : initialRoute;

    if (parsed.tab === 'verify') {
      setActiveTab('verify');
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
    if (user) {
      const justSignedIn = prevUserUidRef.current !== user.uid;
      prevUserUidRef.current = user.uid;

      if (justSignedIn) {
        setAuthModalOpen(false);
        if (activeTab !== 'verify' && activeTab !== 'store') {
          navigateToDashboardForUser(user, isAdmin);
        }
      } else if (activeTab === 'home') {
        navigateToDashboardForUser(user, isAdmin);
      } else if (activeTab === 'admin' && !isAdmin) {
        setActiveTab(user.role === 'company' ? 'company' : 'dashboard');
      }
    } else {
      prevUserUidRef.current = null;
      if (
        activeTab === 'dashboard' ||
        activeTab === 'admin' ||
        activeTab === 'company' ||
        activeTab === 'career' ||
        activeTab === 'profile' ||
        activeTab === 'opportunities'
      ) {
        setActiveTab('home');
        syncOfficialUrl('home', { replace: true });
      }
    }
  }, [user, isAdmin, loading, activeTab]);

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
    if (!user) {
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

      <main className="flex-1 pb-16">
        {loading ? (
          <DashboardSkeleton />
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
              {activeTab === 'dashboard' && user && (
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
              {activeTab === 'career' && user && <CareerKitAndCerts />}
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
              {activeTab === 'opportunities' && user && (
                <OpportunitiesView initialView={opportunitiesInitialView} />
              )}
              {activeTab === 'profile' && user && <ProfileSettingsView />}
              {activeTab === 'admin' && isAdmin && <AdminPortal />}
              {activeTab === 'company' && user?.role === 'company' && <CompanyPortal />}
            </motion.div>
          </AnimatePresence>
        )}
      </main>

      <footer className="bg-white border-t border-slate-200/80 py-7 no-print">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-[#0A66C2] text-white font-extrabold text-[11px] flex items-center justify-center">
              VI
            </div>
            <p className="font-semibold text-slate-900">
              VirIntern <span className="font-normal text-slate-500">— Structured Virtual Internships & Talent Discovery</span>
            </p>
          </div>
          <div className="flex items-center gap-5 font-medium">
            <button
              type="button"
              onClick={() => handleSelectTab('domains')}
              className="hover:text-[#0A66C2] transition-colors cursor-pointer whitespace-nowrap"
            >
              Tracks
            </button>
            <button
              type="button"
              onClick={() => handleSelectTab('leaderboard')}
              className="hover:text-[#0A66C2] transition-colors cursor-pointer whitespace-nowrap"
            >
              Leaderboard
            </button>
            <button
              type="button"
              onClick={() => openStoreRoute({ section: 'catalog', productSlug: null })}
              className="hover:text-[#0A66C2] transition-colors cursor-pointer whitespace-nowrap"
            >
              VirIntern Store
            </button>
            <button
              type="button"
              onClick={() => handleSelectTab('verify')}
              className="hover:text-[#0A66C2] transition-colors cursor-pointer whitespace-nowrap"
            >
              Verify Certificate
            </button>
          </div>
        </div>
      </footer>

      <AuthModal
        isOpen={authModalOpen}
        initialMode={authMode}
        onClose={() => setAuthModalOpen(false)}
        onSuccess={handleAuthSuccess}
      />
    </div>
  );
}
