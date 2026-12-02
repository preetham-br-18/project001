import React, { useEffect, useState } from 'react';
import { useAuth } from './contexts/AuthContext';
import { ActiveTab, Navbar } from './components/Navbar';
import { AuthModal } from './components/AuthModal';
import { StudentDashboard } from './components/StudentDashboard';
import { AdminPortal } from './components/AdminPortal';
import { CompanyPortal } from './components/CompanyPortal';
import { LeaderboardView } from './components/LeaderboardView';
import { CareerKitAndCerts } from './components/CareerKitAndCerts';
import {
  CertificateVerifyView,
  DomainsCatalogView,
  LandingView,
  OpportunitiesView,
  ProfileSettingsView,
} from './components/PublicViews';
import { DomainItem } from './types';
import { dataService } from './services/dataService';

export default function App() {
  const { user, loading, isAdmin, refreshUser } = useAuth();
  const [activeTab, setActiveTab] = useState<ActiveTab>('home');
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');

  useEffect(() => {
    if (loading) return;
    if (user) {
      if (activeTab === 'home') {
        if (isAdmin) setActiveTab('admin');
        else if (user.role === 'company') setActiveTab('company');
        else setActiveTab('dashboard');
      } else if (activeTab === 'admin' && !isAdmin) {
        setActiveTab(user.role === 'company' ? 'company' : 'dashboard');
      }
    } else if (
      activeTab === 'dashboard' ||
      activeTab === 'admin' ||
      activeTab === 'company' ||
      activeTab === 'career' ||
      activeTab === 'profile' ||
      activeTab === 'opportunities'
    ) {
      setActiveTab('home');
    }
  }, [user, isAdmin, loading, activeTab]);

  const openAuth = (mode: 'login' | 'register' = 'login') => {
    setAuthMode(mode);
    setAuthModalOpen(true);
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
    <div className="min-h-screen flex flex-col bg-[#F4F2EE] text-[#191919]">
      <Navbar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onOpenAuth={openAuth}
      />

      <main className="flex-1 pb-12">
        {loading ? (
          <div className="max-w-5xl mx-auto px-4 py-16 text-center text-sm text-[#666666]">
            Loading VirIntern workspace...
          </div>
        ) : (
          <>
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
              />
            )}
            {activeTab === 'career' && user && <CareerKitAndCerts />}
            {activeTab === 'opportunities' && user && <OpportunitiesView />}
            {activeTab === 'profile' && user && <ProfileSettingsView />}
            {activeTab === 'admin' && isAdmin && <AdminPortal />}
            {activeTab === 'company' && user?.role === 'company' && <CompanyPortal />}
          </>
        )}
      </main>

      <footer className="bg-white border-t border-[#E0DFDC] py-6 no-print">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[#666666]">
          <p className="font-semibold text-[#191919]">
            VirIntern — Virtual Internship & Credentialing Platform
          </p>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => setActiveTab('domains')}
              className="hover:text-[#0A66C2] cursor-pointer"
            >
              Tracks
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('leaderboard')}
              className="hover:text-[#0A66C2] cursor-pointer"
            >
              Leaderboard
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('verify')}
              className="hover:text-[#0A66C2] cursor-pointer"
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
      />
    </div>
  );
}
