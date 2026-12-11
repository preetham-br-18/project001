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

export default function App() {
  const { user, loading, isAdmin, authError, clearAuthError, refreshUser } = useAuth();
  const initialParams =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const initialVerifyParam = initialParams?.get('verify');
  const initialTabParam = initialParams?.get('tab');
  const [activeTab, setActiveTab] = useState<ActiveTab>(
    initialVerifyParam || initialTabParam === 'verify'
      ? 'verify'
      : initialTabParam === 'store'
      ? 'store'
      : 'home'
  );
  const [storeInitialSection, setStoreInitialSection] = useState<'catalog' | 'my-purchases'>('catalog');
  const [opportunitiesInitialView, setOpportunitiesInitialView] = useState<'browse' | 'applications'>('browse');
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const prevUserUidRef = useRef<string | null>(null);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [activeTab]);

  const navigateToDashboardForUser = (targetUser: UserProfile, adminFlag: boolean) => {
    const params =
      typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    const requestedTab = params?.get('tab');
    const verifyParam = params?.get('verify');
    const hasPaymentReturn = Boolean(
      params?.get('order_id') && params?.get('payment_status') === 'verify'
    );
    const destination: ActiveTab =
      verifyParam || requestedTab === 'verify'
        ? 'verify'
        : requestedTab === 'store'
        ? 'store'
        : requestedTab === 'career' || hasPaymentReturn
        ? 'career'
        : adminFlag || targetUser.role === 'admin'
        ? 'admin'
        : targetUser.role === 'company'
        ? 'company'
        : 'dashboard';
    if (destination === 'store' && hasPaymentReturn) {
      setStoreInitialSection('my-purchases');
    }
    console.info('[AUTH] Dashboard navigation started', {
      uid: targetUser.uid,
      destination,
      role: targetUser.role,
    });
    setActiveTab(destination);
  };

  useEffect(() => {
    if (loading) return;
    if (user) {
      const justSignedIn = prevUserUidRef.current !== user.uid;
      prevUserUidRef.current = user.uid;

      if (justSignedIn || activeTab === 'home') {
        if (justSignedIn) setAuthModalOpen(false);
        if (activeTab !== 'verify') {
          navigateToDashboardForUser(user, isAdmin);
        }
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
      }
    }
  }, [user, isAdmin, loading, activeTab]);

  const openAuth = (mode: 'login' | 'register' = 'login') => {
    setAuthMode(mode);
    setAuthModalOpen(true);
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
      setActiveTab('dashboard');
      return;
    }
    await dataService.startInternship(user, domain);
    await refreshUser();
    setActiveTab('dashboard');
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-slate-900">
      <ScrollProgressBar />
      <Navbar
        activeTab={activeTab}
        onSelectTab={(tab) => {
          if (tab === 'store') setStoreInitialSection('catalog');
          setActiveTab(tab);
        }}
        onOpenStorePurchases={() => {
          setStoreInitialSection('my-purchases');
          setActiveTab('store');
        }}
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
                  onExploreDomains={() => setActiveTab('domains')}
                  onVerifyId={() => setActiveTab('verify')}
                />
              )}
              {activeTab === 'domains' && (
                <DomainsCatalogView onStartTrack={handleStartTrack} />
              )}
              {activeTab === 'leaderboard' && <LeaderboardView />}
              {activeTab === 'verify' && <CertificateVerifyView />}
              {activeTab === 'dashboard' && user && (
                <StudentDashboard
                  onNavigateDomains={() => setActiveTab('domains')}
                  onNavigateCareer={() => setActiveTab('career')}
                  onNavigateStore={() => {
                    setStoreInitialSection('catalog');
                    setActiveTab('store');
                  }}
                  onNavigateOpportunities={(view = 'browse') => {
                    setOpportunitiesInitialView(view);
                    setActiveTab('opportunities');
                  }}
                />
              )}
              {activeTab === 'career' && user && <CareerKitAndCerts />}
              {activeTab === 'store' && (
                <VirInternStoreView
                  initialSection={storeInitialSection}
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
              onClick={() => setActiveTab('domains')}
              className="hover:text-[#0A66C2] transition-colors cursor-pointer whitespace-nowrap"
            >
              Tracks
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('leaderboard')}
              className="hover:text-[#0A66C2] transition-colors cursor-pointer whitespace-nowrap"
            >
              Leaderboard
            </button>
            <button
              type="button"
              onClick={() => {
                setStoreInitialSection('catalog');
                setActiveTab('store');
              }}
              className="hover:text-[#0A66C2] transition-colors cursor-pointer whitespace-nowrap"
            >
              VirIntern Store
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('verify')}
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
