import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  BadgeCheck,
  Check,
  Copy,
  ExternalLink,
  Mail,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { ActiveTab } from './Navbar';
import { VirInternLogo } from './VirInternLogo';
import { DEFAULT_SETTINGS, dataService } from '../services/dataService';
import type { SystemSettings } from '../types';

export const VIRINTERN_SUPPORT_EMAIL = 'VirIntern.in@gmail.com';
export const VIRINTERN_WEBSITE_URL = 'https://virintern.in';
export const VIRINTERN_MSME_VERIFY_URL = 'https://udyamregistration.gov.in/Udyam_Verify.aspx';

interface FooterProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  onOpenStore: () => void;
}

export const Footer: React.FC<FooterProps> = ({
  activeTab,
  onSelectTab,
  onOpenStore,
}) => {
  const [infoModal, setInfoModal] = useState<'about' | 'contact' | null>(null);
  const [copiedEmail, setCopiedEmail] = useState(false);
  const [siteSettings, setSiteSettings] = useState<SystemSettings>(DEFAULT_SETTINGS);

  const currentYear = new Date().getFullYear();

  useEffect(() => {
    const unsub = dataService.subscribeSettings((settings) => {
      setSiteSettings(settings);
    });
    return () => unsub();
  }, []);

  const msmeRegistrationNumber = String(siteSettings.msmeRegistrationNumber ?? '').trim();
  const showMsmeBadge = siteSettings.msmeEnabled !== false && msmeRegistrationNumber.length > 0;

  useEffect(() => {
    if (!infoModal) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setInfoModal(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [infoModal]);

  const handleLinkClick = (
    event: React.MouseEvent<HTMLAnchorElement>,
    tab: ActiveTab
  ) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
      return;
    }
    event.preventDefault();
    onSelectTab(tab);
  };

  const handleStoreClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
      return;
    }
    event.preventDefault();
    onOpenStore();
  };

  const handleAboutClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    if (activeTab === 'home' && typeof document !== 'undefined') {
      const target = document.getElementById('about-virintern');
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
    }
    setInfoModal('about');
  };

  const handleCopyEmail = async () => {
    try {
      await navigator.clipboard.writeText(VIRINTERN_SUPPORT_EMAIL);
      setCopiedEmail(true);
      window.setTimeout(() => setCopiedEmail(false), 2200);
    } catch {
      setCopiedEmail(false);
    }
  };

  const linkClass =
    'inline-flex items-center text-sm text-slate-600 hover:text-[#0A66C2] transition-colors rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A66C2]/40 py-1';

  return (
    <>
      <footer
        className="bg-gradient-to-b from-sky-50/80 via-white to-white border-t border-sky-200/80 text-slate-700 no-print"
        aria-label="Site footer"
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-12 pb-8">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-10 lg:gap-8">
            {/* Brand */}
            <div className="sm:col-span-2 lg:col-span-4 space-y-4">
              <a
                href="/"
                onClick={(e) => handleLinkClick(e, 'home')}
                aria-label="VirIntern home"
                className="inline-flex items-center text-left group rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A66C2]/40"
              >
                <VirInternLogo
                  variant="horizontal"
                  size="md"
                  className="group-hover:opacity-95 transition-opacity"
                />
              </a>

              <p className="text-sm text-slate-600 leading-relaxed max-w-sm">
                Structured virtual internships, milestone-verified credentials, career playbooks,
                and recruiter discovery built for ambitious students and hiring teams.
              </p>

              <p className="text-xs text-slate-500 leading-relaxed">
                Official website:{' '}
                <a
                  href={VIRINTERN_WEBSITE_URL}
                  className="font-medium text-[#0A66C2] hover:underline whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A66C2]/40 rounded-sm"
                >
                  https://virintern.in
                </a>
              </p>

              {showMsmeBadge && (
                <div className="pt-1">
                  <div className="inline-flex max-w-full items-center gap-3 rounded-xl bg-white border border-sky-200/90 shadow-xs px-3 py-2.5">
                    <div className="shrink-0 rounded-lg bg-sky-50/90 border border-sky-100 px-2 py-1.5 flex items-center justify-center">
                      <img
                        src="/assets/msme-logo.png"
                        alt="Official MSME logo — Ministry of Micro, Small and Medium Enterprises"
                        className="h-9 w-auto object-contain select-none"
                        loading="lazy"
                      />
                    </div>
                    <div className="min-w-0 space-y-0.5 leading-tight">
                      <p className="text-[11px] font-bold text-slate-900 flex items-center gap-1">
                        <BadgeCheck className="w-3.5 h-3.5 text-[#0A66C2] shrink-0" />
                        <span>MSME Registered Enterprise</span>
                      </p>
                      <p className="text-[11px] text-slate-600 flex flex-wrap items-baseline gap-x-1">
                        <span>Udyam Registration Number:</span>
                        <span className="font-mono font-semibold text-slate-800 whitespace-nowrap">
                          {msmeRegistrationNumber}
                        </span>
                      </p>
                      <a
                        href={VIRINTERN_MSME_VERIFY_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0A66C2] hover:text-blue-800 hover:underline pt-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A66C2]/40 rounded-sm"
                      >
                        <span>Verify Registration</span>
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Company */}
            <div className="lg:col-span-2 space-y-3">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-900">
                Company
              </h2>
              <ul className="space-y-1.5">
                <li>
                  <button
                    type="button"
                    onClick={handleAboutClick}
                    className={`${linkClass} cursor-pointer text-left`}
                  >
                    About Us
                  </button>
                </li>
                <li>
                  <a
                    href="/domains"
                    onClick={(e) => handleLinkClick(e, 'domains')}
                    className={linkClass}
                  >
                    Explore Internships
                  </a>
                </li>
                <li>
                  <a
                    href="/ambassador"
                    onClick={(e) => handleLinkClick(e, 'ambassador')}
                    className={linkClass}
                  >
                    Campus Ambassador
                  </a>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => setInfoModal('contact')}
                    className={`${linkClass} cursor-pointer text-left`}
                  >
                    Contact Us
                  </button>
                </li>
              </ul>
            </div>

            {/* Legal */}
            <div className="lg:col-span-3 space-y-3">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-900">
                Legal
              </h2>
              <ul className="space-y-1.5">
                <li>
                  <a
                    href="/privacy-policy"
                    onClick={(e) => handleLinkClick(e, 'privacy-policy')}
                    aria-current={activeTab === 'privacy-policy' ? 'page' : undefined}
                    className={`${linkClass} ${
                      activeTab === 'privacy-policy' ? 'font-semibold text-[#0A66C2]' : ''
                    }`}
                  >
                    Privacy Policy
                  </a>
                </li>
                <li>
                  <a
                    href="/terms-and-conditions"
                    onClick={(e) => handleLinkClick(e, 'terms-and-conditions')}
                    aria-current={activeTab === 'terms-and-conditions' ? 'page' : undefined}
                    className={`${linkClass} ${
                      activeTab === 'terms-and-conditions' ? 'font-semibold text-[#0A66C2]' : ''
                    }`}
                  >
                    Terms &amp; Conditions
                  </a>
                </li>
                <li>
                  <a
                    href="/refund-policy"
                    onClick={(e) => handleLinkClick(e, 'refund-policy')}
                    aria-current={activeTab === 'refund-policy' ? 'page' : undefined}
                    className={`${linkClass} ${
                      activeTab === 'refund-policy' ? 'font-semibold text-[#0A66C2]' : ''
                    }`}
                  >
                    Refund &amp; Cancellation Policy
                  </a>
                </li>
              </ul>
            </div>

            {/* Support */}
            <div className="lg:col-span-3 space-y-3">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-900">
                Support
              </h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                Questions about internships, certificates, accounts, or payments? Reach our team
                directly by email.
              </p>
              <div className="rounded-xl bg-sky-50/80 border border-sky-200/80 p-3.5 space-y-2.5">
                <a
                  href={`mailto:${VIRINTERN_SUPPORT_EMAIL}`}
                  className="inline-flex items-center gap-2 text-sm font-semibold text-[#0A66C2] hover:text-blue-800 transition-colors break-all rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A66C2]/40"
                >
                  <Mail className="w-4 h-4 shrink-0" />
                  <span>{VIRINTERN_SUPPORT_EMAIL}</span>
                </a>
                <div className="flex items-center gap-3 pt-0.5 text-xs">
                  <a
                    href={`mailto:${VIRINTERN_SUPPORT_EMAIL}`}
                    className="font-semibold text-slate-700 hover:text-[#0A66C2] transition-colors inline-flex items-center gap-1"
                  >
                    Send Email
                    <ArrowRight className="w-3 h-3" />
                  </a>
                  <span className="text-sky-300" aria-hidden="true">
                    ·
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyEmail}
                    className="inline-flex items-center gap-1 font-medium text-slate-600 hover:text-[#0A66C2] transition-colors cursor-pointer"
                  >
                    {copiedEmail ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        <span className="text-emerald-700">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy email</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Bottom bar */}
          <div className="mt-10 pt-6 border-t border-sky-100 flex flex-col md:flex-row items-center justify-between gap-4 text-xs text-slate-500">
            <p className="text-center md:text-left">
              &copy; {currentYear} VirIntern. All rights reserved.
            </p>

            <nav
              aria-label="Platform quick links"
              className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 font-medium text-slate-600"
            >
              <a
                href="/domains"
                onClick={(e) => handleLinkClick(e, 'domains')}
                className="hover:text-[#0A66C2] transition-colors whitespace-nowrap"
              >
                Tracks
              </a>
              <a
                href="/leaderboard"
                onClick={(e) => handleLinkClick(e, 'leaderboard')}
                className="hover:text-[#0A66C2] transition-colors whitespace-nowrap"
              >
                Leaderboard
              </a>
              <a
                href="/store"
                onClick={handleStoreClick}
                className="hover:text-[#0A66C2] transition-colors whitespace-nowrap"
              >
                VirIntern Store
              </a>
              <a
                href="/ambassador"
                onClick={(e) => handleLinkClick(e, 'ambassador')}
                className="hover:text-[#0A66C2] transition-colors whitespace-nowrap"
              >
                Ambassadors
              </a>
              <a
                href="/verify"
                onClick={(e) => handleLinkClick(e, 'verify')}
                className="hover:text-[#0A66C2] transition-colors whitespace-nowrap inline-flex items-center gap-1"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-[#0A66C2]" />
                Verify Certificate
              </a>
            </nav>
          </div>
        </div>
      </footer>

      {/* Lightweight About / Contact Dialog */}
      {infoModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs no-print"
          role="dialog"
          aria-modal="true"
          aria-labelledby="footer-modal-title"
          onClick={() => setInfoModal(null)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-white border border-sky-200/80 shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 bg-gradient-to-r from-sky-50 to-white border-b border-sky-100 flex items-center justify-between gap-4">
              <div className="flex items-center gap-2.5">
                <VirInternLogo variant="icon" size="sm" alt="VirIntern" />
                <h3
                  id="footer-modal-title"
                  className="text-base font-bold text-slate-900"
                >
                  {infoModal === 'about' ? 'About VirIntern' : 'Contact VirIntern'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setInfoModal(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-sky-100/70 transition-colors cursor-pointer"
                aria-label="Close dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {infoModal === 'about' ? (
              <div className="p-6 space-y-4 text-sm text-slate-600 leading-relaxed">
                <p>
                  <strong className="text-slate-900">VirIntern</strong> is a virtual internship
                  and talent discovery platform designed to help students build practical project
                  experience through structured, milestone-based tracks.
                </p>
                <p>
                  Learners complete hands-on assignments, submit work for review, earn uniquely
                  numbered verifiable certificates, and showcase their skills on the talent
                  leaderboard for approved corporate partners and recruiters.
                </p>
                <div className="rounded-xl bg-sky-50/70 border border-sky-200/70 p-4 text-xs text-slate-600">
                  <p className="font-semibold text-slate-900 mb-1">Need assistance?</p>
                  <p>
                    Email{' '}
                    <a
                      href={`mailto:${VIRINTERN_SUPPORT_EMAIL}`}
                      className="font-semibold text-[#0A66C2] hover:underline"
                    >
                      {VIRINTERN_SUPPORT_EMAIL}
                    </a>{' '}
                    for support, partnerships, or privacy inquiries.
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => setInfoModal(null)}
                    className="px-4 py-2 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setInfoModal(null);
                      onSelectTab('domains');
                    }}
                    className="px-4 py-2 rounded-lg bg-[#0A66C2] hover:bg-blue-700 text-white text-xs font-semibold transition-colors cursor-pointer inline-flex items-center gap-1.5"
                  >
                    Explore Internships
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ) : (
              <div className="p-6 space-y-4 text-sm text-slate-600 leading-relaxed">
                <p>
                  Reach out to the VirIntern support team for help with student accounts, email
                  verification, internship submissions, certificate verification, recruiter
                  partnerships, Razorpay payments, or privacy requests.
                </p>
                <div className="rounded-xl bg-sky-50/80 border border-sky-200/80 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <a
                      href={`mailto:${VIRINTERN_SUPPORT_EMAIL}`}
                      className="inline-flex items-center gap-2 text-sm font-bold text-[#0A66C2] hover:underline break-all"
                    >
                      <Mail className="w-4 h-4 shrink-0" />
                      {VIRINTERN_SUPPORT_EMAIL}
                    </a>
                    <button
                      type="button"
                      onClick={handleCopyEmail}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-sky-200 text-xs font-semibold text-slate-700 hover:text-[#0A66C2] hover:border-[#0A66C2]/40 transition-colors cursor-pointer"
                    >
                      {copiedEmail ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                          <span className="text-emerald-700">Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>
                  <p className="text-xs text-slate-500">
                    For payment or refund questions, please include your registered email address,
                    Order ID, and Razorpay Payment ID so we can locate your transaction faster.
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs">
                  <div className="flex flex-wrap items-center gap-3 text-slate-500">
                    <a
                      href="/privacy-policy"
                      onClick={(e) => {
                        setInfoModal(null);
                        handleLinkClick(e, 'privacy-policy');
                      }}
                      className="hover:text-[#0A66C2] font-medium"
                    >
                      Privacy Policy
                    </a>
                    <span aria-hidden="true">·</span>
                    <a
                      href="/refund-policy"
                      onClick={(e) => {
                        setInfoModal(null);
                        handleLinkClick(e, 'refund-policy');
                      }}
                      className="hover:text-[#0A66C2] font-medium"
                    >
                      Refund Policy
                    </a>
                  </div>
                  <a
                    href={`mailto:${VIRINTERN_SUPPORT_EMAIL}`}
                    className="px-4 py-2 rounded-lg bg-[#0A66C2] hover:bg-blue-700 text-white font-semibold transition-colors inline-flex items-center gap-1.5"
                  >
                    Open Email App
                    <ArrowRight className="w-3.5 h-3.5" />
                  </a>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
};
