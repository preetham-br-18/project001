import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Award,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Gift,
  GraduationCap,
  LayoutDashboard,
  Megaphone,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Star,
  Trophy,
  Users,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { ambassadorService } from '../services/ambassadorService';
import type {
  AmbassadorCertificate,
  AmbassadorDashboardPayload,
  AmbassadorLeaderboardEntry,
  AmbassadorProgramSettings,
} from '../types';
import {
  CERTIFICATE_TYPE_META,
  DEFAULT_AMBASSADOR_SETTINGS,
  RECOGNITION_TIER_META,
  getMonthKey,
  validateAmbassadorApplication,
} from '../utils/ambassadorUtils';
import { AmbassadorPortalDashboard } from './AmbassadorPortalDashboard';

interface AmbassadorPageProps {
  onOpenAuth: (mode?: 'login' | 'register') => void;
}

type AmbassadorViewTab = 'overview' | 'leaderboard' | 'portal' | 'verify';

const BENEFITS = [
  {
    icon: Gift,
    title: '10% Commission on Eligible Sales',
    description:
      'Earn server-verified commission solely on completed, Razorpay-verified Store and VTU Store purchases through your link.',
  },
  {
    icon: Trophy,
    title: 'Monthly Cash Prizes & Competitions',
    description:
      'Top-performing ambassadors ranked by eligible purchase revenue win bonus cash prizes, free ebooks, and digital rewards.',
  },
  {
    icon: Award,
    title: 'Official Digital Certificate',
    description:
      'Unlock a uniquely numbered, verifiable VirIntern Student Ambassador Certificate once you meet the verified referral milestone.',
  },
  {
    icon: Sparkles,
    title: 'Leadership & Career Edge',
    description:
      'Build real community-building credentials for your resume and LinkedIn while helping peers access internships and exam prep.',
  },
];

const RESPONSIBILITIES = [
  'Represent VirIntern authentically across your college, department, and student communities.',
  'Share your unique referral link with classmates looking for structured internships and VTU study materials.',
  'Guide new students honestly with no spam, fake signups, self-referrals, or misleading claims.',
  'Stay responsive to official program updates and uphold VirIntern community standards.',
];

const ELIGIBILITY = [
  'Currently enrolled in an undergraduate or postgraduate degree program at a recognized college or university.',
  'Active in campus clubs, student groups, class communities, or peer networks.',
  'Good communication skills and a genuine interest in helping fellow students grow their careers.',
  'A valid VirIntern account and LinkedIn profile URL for verification.',
];

const HOW_IT_WORKS = [
  {
    step: '01',
    title: 'Submit Application',
    description: 'Complete the short form below with your college, department, LinkedIn profile, and motivation.',
  },
  {
    step: '02',
    title: 'Admin Review & Approval',
    description: 'Our team reviews applications and assigns approved leaders a unique Ambassador ID and referral code.',
  },
  {
    step: '03',
    title: 'Share Your Referral Link',
    description: 'Students who purchase eligible Store or VTU products via your link are automatically attributed to your wallet.',
  },
  {
    step: '04',
    title: 'Track Commission & Withdraw',
    description: 'Earn 10% on verified paid orders and request UPI or bank payouts once your available balance reaches ₹500.',
  },
];

const FAQS = [
  {
    q: 'Do ambassadors earn cash for student registrations?',
    a: 'No. There is no cash reward for student registrations, free downloads, failed payments, or unpaid orders. Verified signups count toward recognition badges and certificate eligibility only.',
  },
  {
    q: 'How do purchase-based commissions work?',
    a: 'When a referred student completes a verified Razorpay payment for an eligible VirIntern Store or VTU Store product, you earn the configured commission percentage (default 10%) automatically in your Ambassador Wallet. Refunds, cancellations, or disputed orders reverse the commission.',
  },
  {
    q: 'What is the minimum withdrawal amount?',
    a: 'You can request a withdrawal once your available wallet balance reaches ₹500 via UPI or bank transfer. Administrators review each request, and your balance is deducted only when the payout is marked Paid.',
  },
  {
    q: 'How are cash prizes and digital rewards awarded?',
    a: 'Cash prizes are awarded exclusively through purchase-based performance competitions set by VirIntern admins. Top ambassadors on the sales leaderboard may also receive free ebooks and digital rewards.',
  },
  {
    q: 'What prevents self-referrals or duplicate payouts?',
    a: 'All commission calculations happen strictly on the server with idempotent Razorpay webhook checks, self-referral blocking, fraud review, an auditable wallet ledger, and single active withdrawal request enforcement.',
  },
];

export const AmbassadorPage: React.FC<AmbassadorPageProps> = ({ onOpenAuth }) => {
  const { user, firebaseUser } = useAuth();
  const isSignedIn = Boolean(user && firebaseUser);

  const [viewTab, setViewTab] = useState<AmbassadorViewTab>('overview');
  const [settings, setSettings] = useState<AmbassadorProgramSettings>(DEFAULT_AMBASSADOR_SETTINGS);
  const [totalActiveAmbassadors, setTotalActiveAmbassadors] = useState(0);
  const [leaderboard, setLeaderboard] = useState<AmbassadorLeaderboardEntry[]>([]);
  const [leaderboardPublic, setLeaderboardPublic] = useState(true);
  const [lbScope, setLbScope] = useState<'overall' | 'monthly' | 'college' | 'cohort'>('overall');
  const [lbMonth, setLbMonth] = useState(getMonthKey());
  const [lbCollege, setLbCollege] = useState('');
  const [lbCohort, setLbCohort] = useState('');
  const [availableColleges, setAvailableColleges] = useState<string[]>([]);
  const [availableCohorts, setAvailableCohorts] = useState<string[]>([]);
  const [lbLoading, setLbLoading] = useState(false);

  // Public Certificate Verification
  const [verifySerial, setVerifySerial] = useState('');
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyResult, setVerifyResult] = useState<{
    checked: boolean;
    valid: boolean;
    certificate?: AmbassadorCertificate;
    error?: string;
  } | null>(null);

  const [dashboard, setDashboard] = useState<AmbassadorDashboardPayload | null>(null);
  const [loadingPortal, setLoadingPortal] = useState(false);
  const [portalError, setPortalError] = useState<string | null>(null);
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  // Application form state
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [college, setCollege] = useState('');
  const [university, setUniversity] = useState('');
  const [department, setDepartment] = useState('');
  const [yearSemester, setYearSemester] = useState('');
  const [linkedinUrl, setLinkedinUrl] = useState('');
  const [motivation, setMotivation] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (user) {
      setFullName((prev) => prev || user.name || '');
      setEmail((prev) => prev || user.email || '');
    }
  }, [user]);

  const loadLeaderboard = useCallback(
    async (params?: {
      scope?: 'overall' | 'monthly' | 'college' | 'cohort';
      month?: string;
      college?: string;
      cohort?: string;
    }) => {
      setLbLoading(true);
      try {
        const lb = await ambassadorService.getLeaderboard({
          scope: params?.scope ?? lbScope,
          month: params?.month ?? lbMonth,
          college: params?.college ?? lbCollege,
          cohort: params?.cohort ?? lbCohort,
        });
        setLeaderboardPublic(lb.leaderboardPublic);
        setLeaderboard(lb.entries || []);
        if (lb.availableColleges) setAvailableColleges(lb.availableColleges);
        if (lb.availableCohorts) setAvailableCohorts(lb.availableCohorts);
      } catch {
        // Keep previous state
      } finally {
        setLbLoading(false);
      }
    },
    [lbScope, lbMonth, lbCollege, lbCohort]
  );

  const runCertificateLookup = useCallback(async (serial: string) => {
    const clean = serial.trim().toUpperCase();
    if (!clean) return;
    setVerifyBusy(true);
    try {
      const res = await ambassadorService.verifyCertificate(clean);
      setVerifyResult({
        checked: true,
        valid: Boolean(res.valid),
        certificate: res.certificate,
        error: res.error,
      });
    } catch {
      setVerifyResult({
        checked: true,
        valid: false,
        error: 'Unable to verify certificate right now.',
      });
    } finally {
      setVerifyBusy(false);
    }
  }, []);

  const loadPublicData = useCallback(async () => {
    try {
      const pub = await ambassadorService.getPublicInfo();
      setSettings({ ...DEFAULT_AMBASSADOR_SETTINGS, ...(pub.settings || {}) });
      setTotalActiveAmbassadors(pub.totalActiveAmbassadors);
    } catch {
      // Keep safe defaults
    }
    await loadLeaderboard({ scope: 'overall', month: getMonthKey(), college: '', cohort: '' });
  }, [loadLeaderboard]);

  const loadPortalData = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!isSignedIn) {
        setDashboard(null);
        setPortalError(null);
        return;
      }
      if (!options?.silent) {
        setLoadingPortal(true);
        setPortalError(null);
      }
      try {
        const data = await ambassadorService.getMyDashboard();
        setDashboard(data);
        setSettings({ ...DEFAULT_AMBASSADOR_SETTINGS, ...(data.settings || {}) });
        setPortalError(null);
      } catch (err: any) {
        if (!options?.silent) {
          setDashboard(null);
          setPortalError(err?.message || 'Unable to load your Ambassador status right now.');
        }
      } finally {
        if (!options?.silent) {
          setLoadingPortal(false);
        }
      }
    },
    [isSignedIn]
  );

  useEffect(() => {
    void loadPublicData();
  }, [loadPublicData]);

  useEffect(() => {
    void loadPortalData();
  }, [loadPortalData]);

  // Automatically refresh referral counts and history when Ambassador Portal is active
  useEffect(() => {
    if (!isSignedIn || viewTab !== 'portal' || typeof window === 'undefined') return;
    const refreshSilently = () => {
      if (document.visibilityState === 'visible') {
        void loadPortalData({ silent: true });
      }
    };
    const intervalId = window.setInterval(refreshSilently, 15000);
    window.addEventListener('focus', refreshSilently);
    document.addEventListener('visibilitychange', refreshSilently);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', refreshSilently);
      document.removeEventListener('visibilitychange', refreshSilently);
    };
  }, [isSignedIn, viewTab, loadPortalData]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const certParam = params.get('verifyCert');
    if (certParam) {
      setVerifySerial(certParam.toUpperCase());
      setViewTab('verify');
      void runCertificateLookup(certParam);
    }
  }, [runCertificateLookup]);

  const scrollToApplyForm = () => {
    setViewTab('overview');
    window.setTimeout(() => {
      document.getElementById('ambassador-apply-form')?.scrollIntoView({ behavior: 'smooth' });
    }, 60);
  };

  const handleApplySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFormSuccess(null);

    const payload = {
      fullName: fullName.trim(),
      email: email.trim(),
      phone: phone.trim(),
      college: college.trim(),
      university: university.trim(),
      department: department.trim(),
      yearSemester: yearSemester.trim(),
      linkedinUrl: linkedinUrl.trim(),
      motivation: motivation.trim(),
    };

    const validationError = validateAmbassadorApplication(payload);
    if (validationError) {
      setFormError(validationError);
      return;
    }

    setSubmitting(true);
    try {
      const res = await ambassadorService.submitApplication(payload);
      setFormSuccess(
        res.message || 'Your Student Ambassador application has been submitted for review!'
      );
      setMotivation('');
      if (isSignedIn) {
        await loadPortalData();
      }
    } catch (err: any) {
      setFormError(err?.message || 'Unable to submit application right now.');
    } finally {
      setSubmitting(false);
    }
  };

  const hasExistingRecord = Boolean(dashboard?.ambassador || dashboard?.application);

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-8">
      {/* Top Sub-Navigation */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-sky-200/80 pb-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#F0F7FF] border border-sky-200 text-[#0A66C2] flex items-center justify-center shrink-0">
            <Megaphone className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg sm:text-xl font-extrabold text-[#0B1F3A]">
              {settings.programName || 'VirIntern Student Ambassador Program 2027'}
            </h1>
            <p className="text-xs text-slate-500">
              {settings.programModel || 'Hybrid'} · {settings.durationMonths || 3} Months ({settings.cohortName || 'January–March 2027'})
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setViewTab('overview')}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer min-h-[40px] ${
              viewTab === 'overview'
                ? 'bg-[#0B1F3A] text-white'
                : 'bg-sky-50 text-slate-700 hover:bg-sky-100'
            }`}
          >
            Program &amp; Apply
          </button>
          <button
            type="button"
            onClick={() => {
              setViewTab('leaderboard');
              void loadLeaderboard();
            }}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors inline-flex items-center gap-1.5 cursor-pointer min-h-[40px] ${
              viewTab === 'leaderboard'
                ? 'bg-[#0B1F3A] text-white'
                : 'bg-sky-50 text-slate-700 hover:bg-sky-100'
            }`}
          >
            <Trophy className="w-3.5 h-3.5" />
            Leaderboard
          </button>
          <button
            type="button"
            onClick={() => setViewTab('verify')}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors inline-flex items-center gap-1.5 cursor-pointer min-h-[40px] ${
              viewTab === 'verify'
                ? 'bg-[#0B1F3A] text-white'
                : 'bg-sky-50 text-slate-700 hover:bg-sky-100'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            Verify Certificate
          </button>
          <button
            type="button"
            onClick={() => {
              if (!isSignedIn) {
                onOpenAuth('login');
                return;
              }
              setViewTab('portal');
              void loadPortalData();
            }}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors inline-flex items-center gap-1.5 cursor-pointer min-h-[40px] ${
              viewTab === 'portal'
                ? 'bg-[#0A66C2] text-white'
                : 'bg-sky-50 text-slate-700 hover:bg-sky-100'
            }`}
          >
            <LayoutDashboard className="w-3.5 h-3.5" />
            {dashboard?.ambassador ? 'My Ambassador Portal' : 'Application Status'}
          </button>
        </div>
      </div>

      {settings.programAnnouncement && (
        <div className="rounded-xl border border-sky-200 bg-[#F0F7FF] px-4 py-3 text-sm text-[#0B1F3A] flex items-start gap-2.5">
          <Megaphone className="w-4 h-4 shrink-0 mt-0.5 text-[#0A66C2]" />
          <span>{settings.programAnnouncement}</span>
        </div>
      )}

      {/* VIEW: Ambassador Portal */}
      {viewTab === 'portal' && isSignedIn && (
        loadingPortal && !dashboard ? (
          <div className="bg-white border border-sky-200/80 rounded-2xl p-10 text-center text-sm text-slate-500">
            Loading your Ambassador Portal...
          </div>
        ) : dashboard ? (
          <AmbassadorPortalDashboard
            dashboard={dashboard}
            onRefresh={() => void loadPortalData()}
            onBackToApply={scrollToApplyForm}
          />
        ) : (
          <div className="bg-white border border-rose-200 rounded-2xl p-8 text-center space-y-3">
            <p className="text-sm font-semibold text-rose-700">
              {portalError || 'Unable to load your Ambassador status right now. Please try again.'}
            </p>
            <button
              type="button"
              onClick={() => void loadPortalData()}
              className="px-4 py-2 rounded-lg bg-[#0A66C2] hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
            >
              Retry
            </button>
          </div>
        )
      )}

      {/* VIEW: Public Certificate Verification */}
      {viewTab === 'verify' && (
        <section className="bg-white border border-sky-200/80 rounded-2xl p-6 sm:p-8 space-y-5 shadow-xs max-w-2xl mx-auto">
          <div className="space-y-1">
            <h2 className="text-xl font-extrabold text-[#0B1F3A] flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-[#0A66C2]" />
              Verify Ambassador Certificate
            </h2>
            <p className="text-xs text-slate-600">
              Enter the certificate serial number printed on any VirIntern Student Ambassador
              certificate (or scan its QR code) to confirm authenticity.
            </p>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runCertificateLookup(verifySerial);
            }}
            className="flex flex-col sm:flex-row gap-2.5"
          >
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                required
                value={verifySerial}
                onChange={(e) => setVerifySerial(e.target.value.toUpperCase())}
                placeholder="e.g. VIR-AMB-APPT-2027-A1B2C3"
                className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-200 text-sm font-mono uppercase focus:outline-none focus:ring-2 focus:ring-[#0A66C2]/40"
              />
            </div>
            <button
              type="submit"
              disabled={verifyBusy || !verifySerial.trim()}
              className="px-5 py-2.5 rounded-xl bg-[#0B1F3A] hover:bg-[#0A66C2] disabled:bg-slate-400 text-white text-sm font-bold cursor-pointer"
            >
              {verifyBusy ? 'Verifying...' : 'Verify'}
            </button>
          </form>

          {verifyResult?.checked && verifyResult.valid && verifyResult.certificate && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-5 space-y-3 text-xs">
              <div className="flex items-center gap-2 text-emerald-800 font-bold text-sm">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                Verified Authentic Credential
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-slate-700">
                <p>
                  <span className="font-semibold text-slate-500">Certificate Type:</span>{' '}
                  <strong>
                    {CERTIFICATE_TYPE_META[verifyResult.certificate.certificateType || 'appointment']?.title}
                  </strong>
                </p>
                <p>
                  <span className="font-semibold text-slate-500">Serial Number:</span>{' '}
                  <span className="font-mono font-bold text-[#0A66C2]">
                    {verifyResult.certificate.certificateId}
                  </span>
                </p>
                <p>
                  <span className="font-semibold text-slate-500">Recipient:</span>{' '}
                  <strong>{verifyResult.certificate.name}</strong>
                </p>
                <p>
                  <span className="font-semibold text-slate-500">Ambassador ID:</span>{' '}
                  <span className="font-mono">{verifyResult.certificate.ambassadorId}</span>
                </p>
                <p>
                  <span className="font-semibold text-slate-500">College:</span>{' '}
                  {verifyResult.certificate.college}
                </p>
                <p>
                  <span className="font-semibold text-slate-500">Cohort:</span>{' '}
                  {verifyResult.certificate.cohortName || settings.cohortName}
                </p>
                <p>
                  <span className="font-semibold text-slate-500">Issued On:</span>{' '}
                  {new Date(verifyResult.certificate.issuedAt).toLocaleDateString('en-IN')}
                </p>
                <p>
                  <span className="font-semibold text-slate-500">Status:</span>{' '}
                  <span className="font-bold uppercase text-emerald-700">
                    {verifyResult.certificate.status}
                  </span>
                </p>
              </div>
            </div>
          )}

          {verifyResult?.checked && !verifyResult.valid && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 flex items-start gap-2.5 text-xs text-rose-800">
              <ShieldAlert className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold text-sm">Certificate Not Valid</p>
                <p className="mt-0.5">
                  {verifyResult.error ||
                    'No active certificate matched this serial number. It may have been revoked or mistyped.'}
                </p>
              </div>
            </div>
          )}
        </section>
      )}

      {/* VIEW: Leaderboard */}
      {viewTab === 'leaderboard' && (
        <section className="bg-white border border-sky-200/80 rounded-2xl overflow-hidden shadow-xs">
          <div className="px-6 py-5 border-b border-sky-100 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-extrabold text-[#0B1F3A] flex items-center gap-2">
                  <Trophy className="w-5 h-5 text-amber-500" />
                  Ambassador Performance Leaderboard
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Ranked by verified performance points, eligible completed purchase revenue, and
                  verified sales. Zero private student or payout data is displayed.
                </p>
              </div>
              <span className="text-xs font-semibold text-[#0A66C2]">
                {totalActiveAmbassadors} active ambassador{totalActiveAmbassadors === 1 ? '' : 's'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  ['overall', 'Overall'],
                  ['monthly', 'Monthly'],
                  ['college', 'College'],
                  ['cohort', 'Cohort'],
                ] as const
              ).map(([s, label]) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => {
                    setLbScope(s);
                    void loadLeaderboard({ scope: s });
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    lbScope === s
                      ? 'bg-[#0B1F3A] text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}

              {lbScope === 'monthly' && (
                <input
                  type="month"
                  value={lbMonth}
                  onChange={(e) => {
                    setLbMonth(e.target.value);
                    void loadLeaderboard({ scope: 'monthly', month: e.target.value });
                  }}
                  className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-mono"
                />
              )}

              {lbScope === 'college' && (
                <select
                  value={lbCollege}
                  onChange={(e) => {
                    setLbCollege(e.target.value);
                    void loadLeaderboard({ scope: 'college', college: e.target.value });
                  }}
                  className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                >
                  <option value="">All colleges</option>
                  {availableColleges.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              )}

              {lbScope === 'cohort' && (
                <select
                  value={lbCohort}
                  onChange={(e) => {
                    setLbCohort(e.target.value);
                    void loadLeaderboard({ scope: 'cohort', cohort: e.target.value });
                  }}
                  className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                >
                  <option value="">All cohorts</option>
                  {availableCohorts.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          {lbLoading ? (
            <div className="p-10 text-center text-sm text-slate-500">Loading rankings...</div>
          ) : !leaderboardPublic && leaderboard.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              The public leaderboard is currently hidden by administrators.
            </div>
          ) : leaderboard.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No active ambassadors match this filter yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-sky-50/80 text-xs font-semibold text-slate-600 border-b border-sky-100">
                  <tr>
                    <th className="px-5 py-3.5 w-16">Rank</th>
                    <th className="px-5 py-3.5">Ambassador</th>
                    <th className="px-5 py-3.5">College</th>
                    <th className="px-5 py-3.5 text-right">Points</th>
                    <th className="px-5 py-3.5 text-right">Verified Acts</th>
                    <th className="px-5 py-3.5 text-right">Sales / Revenue</th>
                    <th className="px-5 py-3.5 text-right">Tier</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {leaderboard.map((entry) => {
                    const tierMeta =
                      RECOGNITION_TIER_META[entry.recognitionTier || 'member'] ||
                      RECOGNITION_TIER_META.member;
                    return (
                      <tr key={entry.ambassadorId} className="hover:bg-sky-50/35">
                        <td className="px-5 py-3.5 font-extrabold text-[#0B1F3A] tabular-nums">
                          #{entry.rank}
                        </td>
                        <td className="px-5 py-3.5">
                          <p className="font-bold text-slate-900">{entry.name}</p>
                          <p className="text-[11px] font-mono text-slate-500 flex items-center gap-1.5">
                            <span>{entry.ambassadorId}</span>
                            {entry.designation === 'Lead Campus Ambassador' && (
                              <span className="font-sans font-bold text-[#0B1F3A] inline-flex items-center gap-0.5">
                                <Star className="w-3 h-3 text-amber-500" /> Lead
                              </span>
                            )}
                          </p>
                        </td>
                        <td className="px-5 py-3.5 text-slate-700 text-xs">{entry.college}</td>
                        <td className="px-5 py-3.5 text-right font-extrabold text-[#0B1F3A] tabular-nums">
                          {entry.performancePoints || 0}
                        </td>
                        <td className="px-5 py-3.5 text-right font-semibold text-slate-700 tabular-nums">
                          {entry.verifiedActivitiesCount || 0}
                        </td>
                        <td className="px-5 py-3.5 text-right tabular-nums">
                          <p className="font-bold text-[#0A66C2]">
                            ₹{Math.round(entry.totalConversionRevenue || 0).toLocaleString('en-IN')}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {entry.successfulPaidConversions} sales
                          </p>
                        </td>
                        <td className={`px-5 py-3.5 text-right text-xs font-bold ${tierMeta.textClass}`}>
                          {tierMeta.shortLabel}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* VIEW: Public Program Landing & Application Form */}
      {viewTab === 'overview' && (
        <div className="space-y-12">
          {/* Hero */}
          <section className="rounded-3xl bg-gradient-to-br from-[#F0F7FF] via-white to-sky-50/70 border border-sky-200/80 p-7 sm:p-10 lg:p-12">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
              <div className="lg:col-span-7 space-y-5">
                <p className="text-xs font-bold uppercase tracking-widest text-[#0A66C2]">
                  {settings.programModel || 'Hybrid'} · {settings.cohortName || 'January–March 2027'} ·{' '}
                  {settings.programOpen ? 'Applications Open' : 'Applications Paused'}
                </p>
                <h2 className="text-3xl sm:text-4xl font-extrabold text-[#0B1F3A] tracking-tight leading-tight">
                  {settings.programName || 'VirIntern Student Ambassador Program 2027'}
                </h2>
                <p className="text-base text-slate-600 leading-relaxed max-w-2xl">
                  Join a selective network of college ambassadors connecting students with
                  structured virtual internships, verified certificates, and VTU exam preparation
                  resources—while earning rewards, leaderboard recognition, and official leadership
                  credentials.
                </p>
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  {dashboard?.ambassador ? (
                    <button
                      type="button"
                      onClick={() => setViewTab('portal')}
                      className="px-6 py-3 rounded-xl bg-[#0A66C2] hover:bg-blue-700 text-white text-sm font-bold inline-flex items-center gap-2 transition-colors cursor-pointer min-h-[44px]"
                    >
                      Open My Ambassador Portal
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={scrollToApplyForm}
                      disabled={!settings.programOpen}
                      className="px-6 py-3 rounded-xl bg-[#0A66C2] hover:bg-blue-700 disabled:bg-slate-400 text-white text-sm font-bold inline-flex items-center gap-2 transition-colors cursor-pointer min-h-[44px]"
                    >
                      Apply Now
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setViewTab('leaderboard')}
                    className="px-5 py-3 rounded-xl bg-white border border-sky-200 hover:border-[#0A66C2]/50 text-[#0A66C2] text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer min-h-[44px]"
                  >
                    <Trophy className="w-4 h-4" />
                    View Leaderboard
                  </button>
                </div>
              </div>

              <div className="lg:col-span-5 grid grid-cols-2 gap-3.5">
                <div className="rounded-2xl bg-white border border-sky-200/80 p-4 sm:p-5">
                  <p className="text-2xl font-extrabold text-[#0A66C2] tabular-nums">
                    {settings.commissionPercent}%
                  </p>
                  <p className="text-xs font-medium text-slate-600 mt-1">
                    Commission on eligible paid orders
                  </p>
                </div>
                <div className="rounded-2xl bg-white border border-sky-200/80 p-4 sm:p-5">
                  <p className="text-2xl font-extrabold text-emerald-700 tabular-nums">
                    ₹{settings.minWithdrawalInr}
                  </p>
                  <p className="text-xs font-medium text-slate-600 mt-1">
                    Minimum wallet withdrawal
                  </p>
                </div>
                <div className="rounded-2xl bg-white border border-sky-200/80 p-4 sm:p-5">
                  <p className="text-2xl font-extrabold text-slate-900 tabular-nums">
                    {settings.certificateThreshold}+
                  </p>
                  <p className="text-xs font-medium text-slate-600 mt-1">
                    Verified referrals for certificate
                  </p>
                </div>
                <div className="rounded-2xl bg-white border border-sky-200/80 p-4 sm:p-5">
                  <p className="text-2xl font-extrabold text-slate-900 tabular-nums">
                    {totalActiveAmbassadors}
                  </p>
                  <p className="text-xs font-medium text-slate-600 mt-1">
                    Active campus ambassadors
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* Benefits */}
          <section className="space-y-5">
            <div>
              <h2 className="text-2xl font-extrabold text-slate-900">Program Benefits</h2>
              <p className="text-sm text-slate-600 mt-1">
                Everything you gain as an approved VirIntern Student Ambassador.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              {BENEFITS.map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.title}
                    className="bg-white border border-sky-200/80 rounded-2xl p-5 space-y-3"
                  >
                    <div className="w-10 h-10 rounded-xl bg-[#F0F7FF] text-[#0A66C2] flex items-center justify-center border border-sky-100">
                      <Icon className="w-5 h-5" />
                    </div>
                    <h3 className="text-sm font-bold text-slate-900">{item.title}</h3>
                    <p className="text-xs text-slate-600 leading-relaxed">{item.description}</p>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Responsibilities & Eligibility */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white border border-sky-200/80 rounded-2xl p-6 space-y-4">
              <div className="flex items-center gap-2.5">
                <Users className="w-5 h-5 text-[#0A66C2]" />
                <h2 className="text-lg font-extrabold text-slate-900">Key Responsibilities</h2>
              </div>
              <ul className="space-y-3 text-sm text-slate-700">
                {RESPONSIBILITIES.map((item) => (
                  <li key={item} className="flex items-start gap-2.5">
                    <CheckCircle2 className="w-4 h-4 text-[#0A66C2] shrink-0 mt-0.5" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="bg-white border border-sky-200/80 rounded-2xl p-6 space-y-4">
              <div className="flex items-center gap-2.5">
                <GraduationCap className="w-5 h-5 text-emerald-600" />
                <h2 className="text-lg font-extrabold text-slate-900">Eligibility Criteria</h2>
              </div>
              <ul className="space-y-3 text-sm text-slate-700">
                {ELIGIBILITY.map((item) => (
                  <li key={item} className="flex items-start gap-2.5">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          </section>

          {/* How It Works */}
          <section className="space-y-5">
            <div>
              <h2 className="text-2xl font-extrabold text-slate-900">How It Works</h2>
              <p className="text-sm text-slate-600 mt-1">
                Four simple steps from application to campus leadership rewards.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {HOW_IT_WORKS.map((item) => (
                <div
                  key={item.step}
                  className="bg-white border border-sky-200/80 rounded-2xl p-5 space-y-2"
                >
                  <p className="text-xs font-extrabold font-mono text-[#0A66C2]">
                    STEP {item.step}
                  </p>
                  <h3 className="text-sm font-bold text-slate-900">{item.title}</h3>
                  <p className="text-xs text-slate-600 leading-relaxed">{item.description}</p>
                </div>
              ))}
            </div>
          </section>

          {/* Application Form */}
          <section
            id="ambassador-apply-form"
            className="bg-white border border-sky-200 rounded-3xl p-6 sm:p-8 lg:p-10 shadow-xs space-y-6"
          >
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-sky-100 pb-4">
              <div>
                <h2 className="text-2xl font-extrabold text-slate-900">
                  Apply to Become an Ambassador
                </h2>
                <p className="text-sm text-slate-600 mt-1">
                  Applications are stored securely and reviewed by the VirIntern team.
                </p>
              </div>
              {hasExistingRecord && (
                <button
                  type="button"
                  onClick={() => setViewTab('portal')}
                  className="px-4 py-2 rounded-lg bg-[#F0F7FF] border border-sky-200 text-xs font-bold text-[#0A66C2] hover:bg-sky-100 transition-colors cursor-pointer min-h-[40px]"
                >
                  View My Status
                </button>
              )}
            </div>

            {!settings.programOpen && (
              <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-800 flex items-center gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0" />
                Applications are currently closed. Please check back for the next cohort.
              </div>
            )}

            {!isSignedIn && (
              <div className="rounded-xl bg-[#F0F7FF] border border-sky-200 px-4 py-3 text-xs text-slate-700 flex flex-wrap items-center justify-between gap-3">
                <span>
                  Tip: Sign in before applying so your application links directly to your
                  Ambassador Portal once approved.
                </span>
                <button
                  type="button"
                  onClick={() => onOpenAuth('login')}
                  className="font-bold text-[#0A66C2] hover:underline cursor-pointer"
                >
                  Sign In / Register
                </button>
              </div>
            )}

            {formError && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm text-rose-700 flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{formError}</span>
              </div>
            )}

            {formSuccess && (
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3.5 text-sm text-emerald-800 flex items-start gap-2.5">
                <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5 text-emerald-600" />
                <div>
                  <p className="font-bold">Application Submitted!</p>
                  <p className="mt-0.5">{formSuccess}</p>
                </div>
              </div>
            )}

            <form onSubmit={handleApplySubmit} className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">Full Name *</span>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="e.g. Aarav Sharma"
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0A66C2]/40 focus:border-[#0A66C2]"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">Email Address *</span>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@college.edu"
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0A66C2]/40 focus:border-[#0A66C2]"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">Phone Number *</span>
                  <input
                    type="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+91 98765 43210"
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0A66C2]/40 focus:border-[#0A66C2]"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">College Name *</span>
                  <input
                    type="text"
                    required
                    value={college}
                    onChange={(e) => setCollege(e.target.value)}
                    placeholder="e.g. RV College of Engineering"
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0A66C2]/40 focus:border-[#0A66C2]"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">University *</span>
                  <input
                    type="text"
                    required
                    value={university}
                    onChange={(e) => setUniversity(e.target.value)}
                    placeholder="e.g. Visvesvaraya Technological University (VTU)"
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0A66C2]/40 focus:border-[#0A66C2]"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">Department / Branch *</span>
                  <input
                    type="text"
                    required
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    placeholder="e.g. Computer Science & Engineering"
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0A66C2]/40 focus:border-[#0A66C2]"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">
                    Current Year / Semester *
                  </span>
                  <input
                    type="text"
                    required
                    value={yearSemester}
                    onChange={(e) => setYearSemester(e.target.value)}
                    placeholder="e.g. 3rd Year / 6th Semester"
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0A66C2]/40 focus:border-[#0A66C2]"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">
                    LinkedIn Profile URL *
                  </span>
                  <input
                    type="url"
                    required
                    value={linkedinUrl}
                    onChange={(e) => setLinkedinUrl(e.target.value)}
                    placeholder="https://www.linkedin.com/in/yourprofile"
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0A66C2]/40 focus:border-[#0A66C2]"
                  />
                </label>
              </div>

              <label className="block space-y-1.5">
                <span className="text-xs font-semibold text-slate-700">
                  Why do you want to become a VirIntern Ambassador? *
                </span>
                <textarea
                  required
                  rows={4}
                  value={motivation}
                  onChange={(e) => setMotivation(e.target.value)}
                  placeholder="Tell us about your campus involvement and how you plan to help fellow students discover VirIntern (at least 20 characters)."
                  className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0A66C2]/40 focus:border-[#0A66C2]"
                />
              </label>

              <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
                <p className="text-xs text-slate-500">
                  By applying, you agree to represent VirIntern honestly with zero spam referrals.
                </p>
                <button
                  type="submit"
                  disabled={submitting || !settings.programOpen}
                  className="px-6 py-3 rounded-xl bg-[#0A66C2] hover:bg-blue-700 disabled:bg-slate-400 text-white text-sm font-bold transition-colors cursor-pointer min-h-[44px]"
                >
                  {submitting ? 'Submitting Application...' : 'Submit Ambassador Application'}
                </button>
              </div>
            </form>
          </section>

          {/* FAQ Accordion */}
          <section className="space-y-4">
            <h2 className="text-2xl font-extrabold text-slate-900">Frequently Asked Questions</h2>
            <div className="divide-y divide-sky-100 bg-white border border-sky-200/80 rounded-2xl overflow-hidden">
              {FAQS.map((item, idx) => {
                const isOpen = openFaq === idx;
                return (
                  <div key={item.q}>
                    <button
                      type="button"
                      onClick={() => setOpenFaq(isOpen ? null : idx)}
                      aria-expanded={isOpen}
                      className="w-full px-5 py-4 flex items-center justify-between gap-4 text-left hover:bg-sky-50/40 transition-colors cursor-pointer min-h-[48px]"
                    >
                      <span className="text-sm font-bold text-slate-900">{item.q}</span>
                      {isOpen ? (
                        <ChevronUp className="w-4 h-4 text-[#0A66C2] shrink-0" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                      )}
                    </button>
                    {isOpen && (
                      <div className="px-5 pb-4 text-sm text-slate-600 leading-relaxed">
                        {item.a}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
