import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Award,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Gift,
  IdCard,
  Link2,
  Loader2,
  Megaphone,
  Printer,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Star,
  TrendingUp,
  Trophy,
  Users,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import type {
  AmbassadorActivityType,
  AmbassadorCertificate,
  AmbassadorCommissionStatus,
  AmbassadorDashboardPayload,
  AmbassadorDocumentRecord,
  AmbassadorPayoutMethod,
  AmbassadorReferralStatus,
  AmbassadorWithdrawalStatus,
} from '../types';
import {
  ACHIEVEMENT_LEVEL_META,
  ACTIVITY_TYPE_META,
  CERTIFICATE_TYPE_META,
  RECOGNITION_TIER_META,
  buildReferralLink,
  computeProgramTimelineStages,
  computeRecognitionTier,
  getActivityPoints,
  getNextAchievementTarget,
  getNextRecognitionTierTarget,
  validateActivitySubmission,
  validateWithdrawalRequest,
} from '../utils/ambassadorUtils';
import { ambassadorService } from '../services/ambassadorService';
import { getSafeExternalHref } from '../utils/urlValidation';
import { AmbassadorCertificateModal } from './AmbassadorCertificateModal';
import { AmbassadorIdCardModal } from './AmbassadorIdCardModal';
import { AmbassadorAppointmentLetterModal } from './AmbassadorAppointmentLetterModal';
import {
  downloadAppointmentLetterPdf,
  downloadIdCardPdf,
  downloadIdCardPng,
} from '../utils/ambassadorDocumentExport';
import { formatDocumentDisplayDate } from '../utils/ambassadorUtils';

interface AmbassadorPortalDashboardProps {
  dashboard: AmbassadorDashboardPayload;
  onRefresh: () => void;
  onBackToApply: () => void;
}

const REFERRAL_STATUS_LABEL: Record<
  AmbassadorReferralStatus,
  { label: string; className: string }
> = {
  pending_verification: { label: 'Pending Verification', className: 'text-amber-700' },
  verified: { label: 'Verified Signup (No Cash Reward)', className: 'text-sky-700' },
  converted: { label: 'Converted Customer', className: 'text-emerald-700' },
  flagged_fraud: { label: 'Flagged', className: 'text-rose-700' },
};

const COMMISSION_STATUS_LABEL: Record<
  AmbassadorCommissionStatus,
  { label: string; className: string }
> = {
  pending: { label: 'Pending', className: 'text-amber-700' },
  available: { label: 'Available', className: 'text-emerald-700' },
  reversed: { label: 'Reversed', className: 'text-rose-700' },
};

const WITHDRAWAL_STATUS_LABEL: Record<
  AmbassadorWithdrawalStatus,
  { label: string; className: string }
> = {
  pending: { label: 'Pending', className: 'text-amber-700' },
  approved: { label: 'Approved', className: 'text-sky-700' },
  paid: { label: 'Paid', className: 'text-emerald-700' },
  rejected: { label: 'Rejected', className: 'text-rose-700' },
};

export const AmbassadorPortalDashboard: React.FC<AmbassadorPortalDashboardProps> = ({
  dashboard,
  onRefresh,
  onBackToApply,
}) => {
  const {
    application,
    ambassador,
    referrals,
    commissions = [],
    wallet,
    withdrawals = [],
    ledger = [],
    rewards = [],
    competitions = [],
    activities = [],
    pointsHistory = [],
    certificates = [],
    idCard = null,
    appointmentLetter = null,
    achievements = [],
    leaderboardRank,
    totalActiveAmbassadors,
    certificate,
    settings,
  } = dashboard;

  const [copiedField, setCopiedField] = useState<'code' | 'link' | 'id' | null>(null);
  const [selectedCert, setSelectedCert] = useState<AmbassadorCertificate | null>(null);
  const [showIdCardModal, setShowIdCardModal] = useState(false);
  const [showLetterModal, setShowLetterModal] = useState(false);
  const [downloadingDoc, setDownloadingDoc] = useState<'id_png' | 'id_pdf' | 'letter_pdf' | null>(
    null
  );

  // Activity submission state
  const [actTitle, setActTitle] = useState('');
  const [actType, setActType] = useState<AmbassadorActivityType>('awareness_campaign');
  const [actDate, setActDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [actStudents, setActStudents] = useState('20');
  const [actEvidence, setActEvidence] = useState('');
  const [actDesc, setActDesc] = useState('');
  const [actNotes, setActNotes] = useState('');
  const [actSubmitting, setActSubmitting] = useState(false);
  const [actError, setActError] = useState<string | null>(null);
  const [actSuccess, setActSuccess] = useState<string | null>(null);

  // Withdrawal form state
  const [showWithdrawForm, setShowWithdrawForm] = useState(false);
  const [wdAmount, setWdAmount] = useState('');
  const [wdMethod, setWdMethod] = useState<AmbassadorPayoutMethod>('upi');
  const [wdUpiId, setWdUpiId] = useState('');
  const [wdHolder, setWdHolder] = useState('');
  const [wdAcctNum, setWdAcctNum] = useState('');
  const [wdIfsc, setWdIfsc] = useState('');
  const [wdBankName, setWdBankName] = useState('');
  const [wdSubmitting, setWdSubmitting] = useState(false);
  const [wdError, setWdError] = useState<string | null>(null);
  const [wdSuccess, setWdSuccess] = useState<string | null>(null);

  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://virintern.in';

  const referralLink = ambassador ? buildReferralLink(ambassador.referralCode, origin) : '';

  const copyValue = async (value: string, field: 'code' | 'link' | 'id') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField(null), 2000);
    } catch {
      setCopiedField(null);
    }
  };

  const handleShareLink = async () => {
    if (!referralLink || !ambassador) return;
    const shareText = `Join me on VirIntern for structured virtual internships, verified certificates, and VTU exam prep materials. Use my Ambassador referral link: ${referralLink}`;
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: 'Join VirIntern', text: shareText, url: referralLink });
        return;
      } catch {}
    }
    await copyValue(referralLink, 'link');
  };

  const funnelBars = useMemo(() => {
    if (!ambassador) return [];
    const total = Math.max(ambassador.totalReferrals, 0);
    const verified = Math.max(ambassador.verifiedRegistrations, 0);
    const converted = Math.max(ambassador.successfulPaidConversions, 0);
    const maxVal = Math.max(1, total, verified, converted);
    return [
      { label: 'Total Referrals', value: total, pct: Math.round((total / maxVal) * 100), color: '#64748B' },
      { label: 'Verified Signups', value: verified, pct: Math.round((verified / maxVal) * 100), color: '#0A66C2' },
      { label: 'Eligible Paid Sales', value: converted, pct: Math.round((converted / maxVal) * 100), color: '#059669' },
    ];
  }, [ambassador]);

  const effectiveWallet = wallet || {
    totalLifetimeEarnings: ambassador?.rewardsEarned || 0,
    pendingCommission: 0,
    availableBalance: ambassador?.rewardsEarned || 0,
    totalWithdrawn: 0,
    cashPrizesEarned: 0,
    commissionEarnings: ambassador?.rewardsEarned || 0,
    hasActiveWithdrawalRequest: withdrawals.some(
      (w) => w.status === 'pending' || w.status === 'approved'
    ),
  };

  const minWithdrawal = Math.max(1, Number(settings.minWithdrawalInr) || 500);
  const canRequestWithdrawal =
    ambassador?.status === 'active' &&
    effectiveWallet.availableBalance >= minWithdrawal &&
    !effectiveWallet.hasActiveWithdrawalRequest;

  const handleWithdrawalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setWdError(null);
    setWdSuccess(null);

    const amountNum = Number(wdAmount);
    const err = validateWithdrawalRequest({
      amountInr: amountNum,
      availableBalance: effectiveWallet.availableBalance,
      minWithdrawalInr: minWithdrawal,
      hasActiveRequest: effectiveWallet.hasActiveWithdrawalRequest,
      payoutMethod: wdMethod,
      upiId: wdUpiId,
      bankAccountHolder: wdHolder,
      bankAccountNumber: wdAcctNum,
      bankIfsc: wdIfsc,
      bankName: wdBankName,
    });
    if (err) {
      setWdError(err);
      return;
    }

    setWdSubmitting(true);
    try {
      const res = await ambassadorService.requestWithdrawal({
        amountInr: amountNum,
        payoutMethod: wdMethod,
        upiId: wdMethod === 'upi' ? wdUpiId.trim() : undefined,
        bankAccountHolder: wdMethod === 'bank_transfer' ? wdHolder.trim() : undefined,
        bankAccountNumber: wdMethod === 'bank_transfer' ? wdAcctNum.trim() : undefined,
        bankIfsc: wdMethod === 'bank_transfer' ? wdIfsc.trim().toUpperCase() : undefined,
        bankName: wdMethod === 'bank_transfer' ? wdBankName.trim() : undefined,
      });
      setWdSuccess(res.message);
      setWdAmount('');
      setWdUpiId('');
      setWdAcctNum('');
      setShowWithdrawForm(false);
      onRefresh();
    } catch (submitErr: any) {
      setWdError(submitErr?.message || 'Unable to submit withdrawal request.');
    } finally {
      setWdSubmitting(false);
    }
  };

  const handleActivitySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setActError(null);
    setActSuccess(null);
    const err = validateActivitySubmission({
      title: actTitle,
      type: actType,
      description: actDesc,
      activityDate: actDate,
      studentsReached: actStudents,
      evidenceUrl: actEvidence,
    });
    if (err) {
      setActError(err);
      return;
    }
    setActSubmitting(true);
    try {
      const res = await ambassadorService.submitActivity({
        title: actTitle.trim(),
        type: actType,
        description: actDesc.trim(),
        activityDate: actDate,
        studentsReached: Number(actStudents) || 0,
        evidenceUrl: actEvidence.trim() || undefined,
        notes: actNotes.trim() || undefined,
      });
      setActSuccess(res.message || 'Activity submitted for admin verification.');
      setActTitle('');
      setActEvidence('');
      setActDesc('');
      setActNotes('');
      onRefresh();
    } catch (submitErr: any) {
      setActError(submitErr?.message || 'Unable to submit campus activity.');
    } finally {
      setActSubmitting(false);
    }
  };

  if (!ambassador) {
    if (application) {
      const isPending = application.status === 'pending';
      const isRejected = application.status === 'rejected';
      return (
        <div className="bg-white border border-sky-200/80 rounded-2xl p-6 sm:p-8 space-y-5 shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div
                className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 ${
                  isPending
                    ? 'bg-amber-50 text-amber-700 border border-amber-200'
                    : 'bg-rose-50 text-rose-700 border border-rose-200'
                }`}
              >
                {isPending ? <Clock className="w-6 h-6" /> : <XCircle className="w-6 h-6" />}
              </div>
              <div>
                <h2 className="text-xl font-bold text-slate-900">
                  {isPending
                    ? 'Application Under Review'
                    : 'Application Not Approved This Cycle'}
                </h2>
                <p className="text-sm text-slate-600 mt-1">
                  Submitted for <span className="font-semibold text-slate-800">{application.college}</span>{' '}
                  · {application.department} · {application.yearSemester}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onRefresh}
              className="px-4 py-2.5 rounded-lg border border-sky-200 text-sm font-semibold text-[#0A66C2] hover:bg-sky-50 transition-colors cursor-pointer min-h-[42px]"
            >
              Refresh Status
            </button>
          </div>
          <div className="rounded-xl bg-[#F0F7FF] border border-sky-200/70 p-4 text-sm text-slate-700 space-y-2">
            <p>
              <span className="font-semibold text-slate-900">Current status:</span>{' '}
              <span className={isPending ? 'text-amber-700 font-semibold' : 'text-rose-700 font-semibold'}>
                {application.status.toUpperCase()}
              </span>{' '}
              · Applied on {new Date(application.createdAt).toLocaleDateString('en-IN')}
            </p>
            {isPending && (
              <p className="text-slate-600">
                Once approved, your Ambassador ID, referral link, {settings.commissionPercent}%
                purchase-based commission wallet, and analytics dashboard will unlock here.
              </p>
            )}
            {isRejected && application.adminNote && (
              <p className="text-slate-700">
                <span className="font-semibold">Reviewer note:</span> {application.adminNote}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onBackToApply}
            className="px-4 py-2.5 rounded-lg bg-[#0A66C2] hover:bg-blue-700 text-white text-sm font-semibold transition-colors cursor-pointer min-h-[42px]"
          >
            View Program Details
          </button>
        </div>
      );
    }

    return (
      <div className="bg-white border border-sky-200/80 rounded-2xl p-8 text-center space-y-4">
        <div className="w-14 h-14 mx-auto rounded-2xl bg-[#F0F7FF] text-[#0A66C2] flex items-center justify-center border border-sky-200">
          <Award className="w-7 h-7" />
        </div>
        <h2 className="text-xl font-bold text-slate-900">
          You have not joined the Ambassador Program yet
        </h2>
        <p className="text-sm text-slate-600 max-w-md mx-auto">
          Apply to earn {settings.commissionPercent}% commission on eligible completed VirIntern
          Store purchases referred through your link, plus performance prizes and certificates.
        </p>
        <button
          type="button"
          onClick={onBackToApply}
          className="px-5 py-2.5 rounded-lg bg-[#0A66C2] hover:bg-blue-700 text-white text-sm font-semibold transition-colors cursor-pointer min-h-[42px]"
        >
          Apply to Become an Ambassador
        </button>
      </div>
    );
  }

  const levelMeta = ACHIEVEMENT_LEVEL_META[ambassador.achievementLevel] || ACHIEVEMENT_LEVEL_META.starter;
  const perfPoints = Math.max(0, Number(ambassador.performancePoints) || 0);
  const recognitionTier = ambassador.recognitionTier || computeRecognitionTier(perfPoints, settings);
  const tierMeta = RECOGNITION_TIER_META[recognitionTier] || RECOGNITION_TIER_META.member;
  const nextTierTarget = getNextRecognitionTierTarget(perfPoints, settings);
  const nextTarget = getNextAchievementTarget(ambassador.verifiedRegistrations, settings);
  const certEligible = ambassador.verifiedRegistrations >= settings.certificateThreshold;
  const certPct = Math.min(
    100,
    Math.round(
      (ambassador.verifiedRegistrations / Math.max(1, settings.certificateThreshold)) * 100
    )
  );
  const activeCompetitions = competitions.filter(
    (c) => c.status === 'active' && c.approvedForDisplay !== false
  );
  const allCertificates = certificates.length > 0 ? certificates : certificate ? [certificate] : [];
  const timelineStages = computeProgramTimelineStages(
    ambassador.programStartDate || settings.cohortStartDate,
    ambassador.programEndDate || settings.cohortEndDate
  );
  const initials = (ambassador.name || 'VA')
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');
  const joinLabel = (ambassador.joiningDate || ambassador.programStartDate || ambassador.createdAt || '').slice(0, 10);
  const endLabel = (ambassador.programEndDate || settings.cohortEndDate || '').slice(0, 10);
  const isLead = ambassador.designation === 'Lead Campus Ambassador';

  return (
    <div className="space-y-6">
      {settings.programAnnouncement && (
        <div className="rounded-xl border border-sky-200 bg-[#F0F7FF] px-4 py-3 text-sm text-[#0B1F3A] flex items-start gap-2.5">
          <Megaphone className="w-4 h-4 shrink-0 mt-0.5 text-[#0A66C2]" />
          <span>{settings.programAnnouncement}</span>
        </div>
      )}

      {ambassador.status === 'suspended' && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3.5 flex items-start gap-3 text-sm text-rose-800">
          <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5 text-rose-600" />
          <div>
            <p className="font-bold">Ambassador Account Suspended</p>
            <p className="text-rose-700 mt-0.5">
              Your referral code is paused and excluded from commissions, activity submissions,
              leaderboard rankings, and new withdrawal requests.
            </p>
          </div>
        </div>
      )}

      {/* Identity & Referral Sharing Card (Navy / Electric Blue) */}
      <section className="rounded-2xl bg-gradient-to-br from-[#0B1F3A] via-[#0F2D59] to-[#0A66C2] text-white p-6 sm:p-7 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="flex items-start gap-4">
            <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-white/15 border border-white/25 flex items-center justify-center text-xl font-extrabold text-white shrink-0">
              {initials || 'VA'}
            </div>
            <div className="space-y-2 min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold uppercase tracking-wider">
                <span className="text-sky-200">
                  {settings.programName || 'VirIntern Student Ambassador Program 2027'}
                </span>
                <span aria-hidden="true" className="text-sky-300/60">·</span>
                <span className="text-emerald-300">{ambassador.status}</span>
                {isLead && (
                  <>
                    <span aria-hidden="true" className="text-sky-300/60">·</span>
                    <span className="text-amber-300 inline-flex items-center gap-1">
                      <Star className="w-3 h-3" /> Lead Campus Ambassador
                    </span>
                  </>
                )}
              </div>
              <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
                {ambassador.name}
              </h2>
              <p className="text-sm text-sky-100">
                {ambassador.college} · {ambassador.department} ·{' '}
                <strong className="text-white">{tierMeta.label}</strong>
              </p>
              <div className="pt-1 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-sky-100">
                <button
                  type="button"
                  onClick={() => copyValue(ambassador.ambassadorId, 'id')}
                  className="inline-flex items-center gap-1.5 font-mono font-semibold text-white hover:text-sky-200 transition-colors cursor-pointer"
                >
                  ID: {ambassador.ambassadorId}
                  {copiedField === 'id' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-300" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
                <span aria-hidden="true">·</span>
                <span>Cohort: <strong className="text-white">{ambassador.cohortName || settings.cohortName}</strong></span>
                <span aria-hidden="true">·</span>
                <span>
                  <Calendar className="w-3 h-3 inline mr-1 -mt-0.5" />
                  {joinLabel} → {endLabel}
                </span>
                {leaderboardRank && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      Rank <strong className="text-white">#{leaderboardRank}</strong> of {totalActiveAmbassadors}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="w-full lg:w-auto lg:min-w-[360px] rounded-xl bg-white/10 backdrop-blur-xs border border-white/20 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-sky-200">
                  Unique Referral Code
                </p>
                <p className="text-xl font-extrabold font-mono tracking-wide text-white mt-0.5">
                  {ambassador.referralCode}
                </p>
              </div>
              <button
                type="button"
                onClick={() => copyValue(ambassador.referralCode, 'code')}
                className="px-3.5 py-2 rounded-lg bg-white text-[#0A66C2] hover:bg-sky-50 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer min-h-[40px]"
              >
                {copiedField === 'code' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copy Code
                  </>
                )}
              </button>
            </div>

            <div className="pt-2 border-t border-white/15 space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-sky-200">
                Personal Referral Link
              </p>
              <div className="flex items-center gap-2 bg-slate-900/25 rounded-lg px-3 py-2">
                <Link2 className="w-4 h-4 text-sky-200 shrink-0" />
                <span className="text-xs text-white font-mono truncate flex-1">{referralLink}</span>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => copyValue(referralLink, 'link')}
                  className="flex-1 px-3.5 py-2 rounded-lg bg-white/15 hover:bg-white/25 border border-white/25 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer min-h-[40px]"
                >
                  {copiedField === 'link' ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-300" />
                      Link Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Copy Link
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleShareLink}
                  className="flex-1 px-3.5 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer min-h-[40px]"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  Share Link
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* OFFICIAL DIGITAL ID CARD & APPOINTMENT LETTER */}
      {(idCard || appointmentLetter) && (
        <section className="bg-white border border-sky-200 rounded-2xl p-5 sm:p-6 shadow-xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
                <IdCard className="w-5 h-5 text-[#0A66C2]" />
                Official Digital Credentials
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                Auto-generated upon program approval. Share your QR verification link or download
                print-ready CR80 ID Card and A4 Appointment Letter.
              </p>
            </div>
            <a
              href={`/verify-ambassador/${encodeURIComponent(ambassador.ambassadorId)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#BFDBFE] bg-[#F0F7FF] px-3 py-1.5 text-xs font-semibold text-[#0A66C2] hover:bg-sky-100 self-start sm:self-center"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              Public QR Verify Page
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Digital ID Card Tile */}
            {idCard && (
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 flex flex-col justify-between gap-4">
                <div className="flex items-start gap-3.5">
                  <div className="w-12 h-12 rounded-xl bg-[#0B1F3A] text-sky-300 flex items-center justify-center shrink-0">
                    <IdCard className="w-6 h-6" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h4 className="font-bold text-slate-900 text-sm">
                        Digital Ambassador ID Card
                      </h4>
                      <span
                        className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                          idCard.status === 'active'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-red-100 text-red-800'
                        }`}
                      >
                        {idCard.status}
                      </span>
                    </div>
                    <p className="text-xs font-mono text-slate-600 mt-0.5">
                      {idCard.serialNumber} · CR80 (85.6 × 54 mm)
                    </p>
                    <p className="text-[11px] text-slate-500 mt-1">
                      Cohort: {idCard.cohortName} · Valid until{' '}
                      {formatDocumentDisplayDate(idCard.validUntil)}
                    </p>
                    {idCard.status === 'revoked' && idCard.revokedReason && (
                      <p className="text-[11px] font-semibold text-red-700 mt-1">
                        Revoked: {idCard.revokedReason}
                      </p>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setShowIdCardModal(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B1F3A] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#102d52] cursor-pointer"
                  >
                    <IdCard className="w-3.5 h-3.5" />
                    View ID Card
                  </button>
                  <button
                    type="button"
                    disabled={downloadingDoc !== null}
                    onClick={async () => {
                      setDownloadingDoc('id_png');
                      try {
                        await downloadIdCardPng(idCard, ambassador.photoUrl);
                      } finally {
                        setDownloadingDoc(null);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60 cursor-pointer"
                  >
                    {downloadingDoc === 'id_png' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    PNG
                  </button>
                  <button
                    type="button"
                    disabled={downloadingDoc !== null}
                    onClick={async () => {
                      setDownloadingDoc('id_pdf');
                      try {
                        await downloadIdCardPdf(idCard, ambassador.photoUrl);
                      } finally {
                        setDownloadingDoc(null);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0A66C2] px-3 py-2 text-xs font-semibold text-white hover:bg-[#084c92] disabled:opacity-60 cursor-pointer"
                  >
                    {downloadingDoc === 'id_pdf' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <FileText className="w-3.5 h-3.5" />
                    )}
                    PDF
                  </button>
                </div>
              </div>
            )}

            {/* Official Appointment Letter Tile */}
            {appointmentLetter && (
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 flex flex-col justify-between gap-4">
                <div className="flex items-start gap-3.5">
                  <div className="w-12 h-12 rounded-xl bg-[#0A66C2] text-white flex items-center justify-center shrink-0">
                    <FileText className="w-6 h-6" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h4 className="font-bold text-slate-900 text-sm">
                        Official Appointment Letter
                      </h4>
                      <span
                        className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                          appointmentLetter.status === 'active'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-red-100 text-red-800'
                        }`}
                      >
                        {appointmentLetter.status}
                      </span>
                    </div>
                    <p className="text-xs font-mono text-slate-600 mt-0.5">
                      {appointmentLetter.serialNumber} · A4 Corporate Format
                    </p>
                    <p className="text-[11px] text-slate-500 mt-1">
                      Issued {formatDocumentDisplayDate(appointmentLetter.issuedAt)} · Designation:{' '}
                      {appointmentLetter.designation}
                    </p>
                    {appointmentLetter.status === 'revoked' && appointmentLetter.revokedReason && (
                      <p className="text-[11px] font-semibold text-red-700 mt-1">
                        Revoked: {appointmentLetter.revokedReason}
                      </p>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setShowLetterModal(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B1F3A] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#102d52] cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    View Letter
                  </button>
                  <button
                    type="button"
                    disabled={downloadingDoc !== null}
                    onClick={async () => {
                      setDownloadingDoc('letter_pdf');
                      try {
                        await downloadAppointmentLetterPdf(appointmentLetter, settings);
                      } finally {
                        setDownloadingDoc(null);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0A66C2] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#084c92] disabled:opacity-60 cursor-pointer"
                  >
                    {downloadingDoc === 'letter_pdf' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    Download PDF
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {/* AMBASSADOR WALLET */}
      <section className="bg-white border border-sky-200 rounded-2xl p-5 sm:p-6 space-y-5 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
              <Wallet className="w-5 h-5 text-[#0A66C2]" />
              Ambassador Wallet
            </h3>
            <p className="text-xs text-slate-600 mt-0.5">
              Earnings come solely from verified {settings.commissionPercent}% Store &amp; VTU Store
              purchase commissions and performance cash prizes. Registrations carry no cash reward.
            </p>
          </div>
          <button
            type="button"
            disabled={!canRequestWithdrawal}
            onClick={() => {
              setWdError(null);
              setWdSuccess(null);
              setWdAmount(String(effectiveWallet.availableBalance));
              setShowWithdrawForm((v) => !v);
            }}
            className="px-4 py-2.5 rounded-xl bg-[#0A66C2] hover:bg-blue-700 disabled:bg-slate-300 disabled:text-slate-600 text-white text-xs font-bold transition-colors cursor-pointer min-h-[42px] shrink-0"
          >
            {effectiveWallet.hasActiveWithdrawalRequest
              ? 'Withdrawal In Progress'
              : effectiveWallet.availableBalance < minWithdrawal
              ? `Min ₹${minWithdrawal} to Withdraw`
              : 'Request Withdrawal'}
          </button>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-4">
            <p className="text-xs font-semibold text-slate-500">Total Lifetime Earnings</p>
            <p className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
              ₹{effectiveWallet.totalLifetimeEarnings.toLocaleString('en-IN')}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Commissions ₹{effectiveWallet.commissionEarnings.toLocaleString('en-IN')} · Prizes ₹
              {effectiveWallet.cashPrizesEarned.toLocaleString('en-IN')}
            </p>
          </div>
          <div className="rounded-xl bg-amber-50/70 border border-amber-200/80 p-4">
            <p className="text-xs font-semibold text-amber-800">Pending Commission</p>
            <p className="text-2xl font-extrabold text-amber-700 mt-1 tabular-nums">
              ₹{effectiveWallet.pendingCommission.toLocaleString('en-IN')}
            </p>
            <p className="text-[11px] text-amber-700/80 mt-0.5">Awaiting release / hold window</p>
          </div>
          <div className="rounded-xl bg-emerald-50/70 border border-emerald-200/80 p-4">
            <p className="text-xs font-semibold text-emerald-800">Available Balance</p>
            <p className="text-2xl font-extrabold text-emerald-700 mt-1 tabular-nums">
              ₹{effectiveWallet.availableBalance.toLocaleString('en-IN')}
            </p>
            <p className="text-[11px] text-emerald-700/80 mt-0.5">
              Min withdrawal: ₹{minWithdrawal}
            </p>
          </div>
          <div className="rounded-xl bg-[#F0F7FF] border border-sky-200/80 p-4">
            <p className="text-xs font-semibold text-[#0A66C2]">Total Withdrawn</p>
            <p className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
              ₹{effectiveWallet.totalWithdrawn.toLocaleString('en-IN')}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">Deducted once marked Paid</p>
          </div>
        </div>

        {wdSuccess && (
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm text-emerald-800 flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
            <span>{wdSuccess}</span>
          </div>
        )}
        {wdError && (
          <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm text-rose-700 flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{wdError}</span>
          </div>
        )}

        {/* Withdrawal Request Form */}
        {showWithdrawForm && (
          <form
            onSubmit={handleWithdrawalSubmit}
            className="rounded-2xl bg-[#F0F7FF] border border-sky-200 p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900">Submit Withdrawal Request</h4>
              <button
                type="button"
                onClick={() => setShowWithdrawForm(false)}
                className="p-1 text-slate-500 hover:bg-sky-100 rounded-lg cursor-pointer"
                aria-label="Close withdrawal form"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Minimum payout is <strong>₹{minWithdrawal}</strong>. Requests are reviewed by VirIntern
              administrators, and your wallet balance is deducted only when the payout is marked Paid.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">Withdrawal Amount (₹) *</span>
                <input
                  type="number"
                  min={minWithdrawal}
                  max={effectiveWallet.availableBalance}
                  step="0.01"
                  required
                  value={wdAmount}
                  onChange={(e) => setWdAmount(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">Payout Method *</span>
                <select
                  value={wdMethod}
                  onChange={(e) => setWdMethod(e.target.value as AmbassadorPayoutMethod)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
                >
                  <option value="upi">UPI Transfer</option>
                  <option value="bank_transfer">Bank Account (NEFT / IMPS)</option>
                </select>
              </label>
            </div>

            {wdMethod === 'upi' ? (
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">UPI ID *</span>
                <input
                  type="text"
                  required
                  value={wdUpiId}
                  onChange={(e) => setWdUpiId(e.target.value)}
                  placeholder="yourname@oksbi"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-mono"
                />
              </label>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-700">Account Holder Name *</span>
                  <input
                    type="text"
                    required
                    value={wdHolder}
                    onChange={(e) => setWdHolder(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-700">Bank Name *</span>
                  <input
                    type="text"
                    required
                    value={wdBankName}
                    onChange={(e) => setWdBankName(e.target.value)}
                    placeholder="e.g. State Bank of India"
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-700">Account Number *</span>
                  <input
                    type="text"
                    required
                    value={wdAcctNum}
                    onChange={(e) => setWdAcctNum(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-mono"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-700">IFSC Code *</span>
                  <input
                    type="text"
                    required
                    value={wdIfsc}
                    onChange={(e) => setWdIfsc(e.target.value.toUpperCase())}
                    placeholder="SBIN0001234"
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-mono uppercase"
                  />
                </label>
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowWithdrawForm(false)}
                className="px-4 py-2 rounded-lg text-xs font-semibold text-slate-600 hover:bg-sky-100 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={wdSubmitting}
                className="px-5 py-2 rounded-lg bg-[#0A66C2] hover:bg-blue-700 disabled:bg-slate-400 text-white text-xs font-bold cursor-pointer"
              >
                {wdSubmitting ? 'Submitting...' : 'Submit Withdrawal Request'}
              </button>
            </div>
          </form>
        )}

        {/* Withdrawal History */}
        <div className="pt-2 border-t border-slate-100 space-y-2.5">
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Withdrawal History
          </h4>
          {withdrawals.length === 0 ? (
            <p className="text-xs text-slate-500">
              No withdrawal requests yet. Once your available balance reaches ₹{minWithdrawal}, you
              can request a payout via UPI or bank transfer.
            </p>
          ) : (
            <div className="overflow-x-auto border border-slate-200/80 rounded-xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-100">
                  <tr>
                    <th className="px-4 py-2.5">Date</th>
                    <th className="px-4 py-2.5">Payout Method</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Reference / Note</th>
                    <th className="px-4 py-2.5 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {withdrawals.map((w) => {
                    const st = WITHDRAWAL_STATUS_LABEL[w.status] || WITHDRAWAL_STATUS_LABEL.pending;
                    return (
                      <tr key={w.id}>
                        <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap">
                          {new Date(w.createdAt).toLocaleDateString('en-IN')}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-slate-800">
                          {w.payoutDetailsMasked}
                        </td>
                        <td className={`px-4 py-2.5 font-bold uppercase ${st.className}`}>
                          {st.label}
                        </td>
                        <td className="px-4 py-2.5 text-slate-600">
                          {w.transactionReference ? (
                            <span className="font-mono text-slate-800">UTR: {w.transactionReference}</span>
                          ) : w.adminNote ? (
                            w.adminNote
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right font-bold text-slate-900 tabular-nums">
                          ₹{w.amountInr.toLocaleString('en-IN')}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* 9-Metric Real Performance Stats */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-extrabold text-[#0B1F3A]">Performance Overview</h3>
          <span className="text-xs font-semibold text-slate-500">
            Completion Status:{' '}
            <strong className="uppercase text-[#0A66C2]">
              {(ambassador.completionStatus || 'in_progress').replace('_', ' ')}
            </strong>
          </span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <div className="bg-white border border-sky-200/80 rounded-2xl p-4">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-500">
              <Users className="w-3.5 h-3.5 text-[#0A66C2]" />
              <span>Total Referrals</span>
            </div>
            <p className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
              {ambassador.totalReferrals}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">Attributed signups</p>
          </div>

          <div className="bg-white border border-sky-200/80 rounded-2xl p-4">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-500">
              <ShieldCheck className="w-3.5 h-3.5 text-sky-600" />
              <span>Verified Signups</span>
            </div>
            <p className="text-2xl font-extrabold text-[#0A66C2] mt-1 tabular-nums">
              {ambassador.verifiedRegistrations}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">Non-cash points eligible</p>
          </div>

          <div className="bg-white border border-sky-200/80 rounded-2xl p-4">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-500">
              <CheckCircle2 className="w-3.5 h-3.5 text-indigo-600" />
              <span>Active Students</span>
            </div>
            <p className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
              {ambassador.activeReferredStudents || 0}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">Completed profiles</p>
          </div>

          <div className="bg-white border border-sky-200/80 rounded-2xl p-4">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-500">
              <Award className="w-3.5 h-3.5 text-teal-600" />
              <span>Projects Done</span>
            </div>
            <p className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
              {ambassador.completedProjectsCount || 0}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">Referred participants</p>
          </div>

          <div className="bg-white border border-sky-200/80 rounded-2xl p-4">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-500">
              <ClipboardCheck className="w-3.5 h-3.5 text-[#0A66C2]" />
              <span>Verified Activities</span>
            </div>
            <p className="text-2xl font-extrabold text-[#0B1F3A] mt-1 tabular-nums">
              {ambassador.verifiedActivitiesCount || 0}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">Approved by admins</p>
          </div>

          <div className="bg-white border border-[#BFDBFE] rounded-2xl p-4 bg-[#F0F7FF]/40">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0A66C2]">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Performance Points</span>
            </div>
            <p className="text-2xl font-extrabold text-[#0B1F3A] mt-1 tabular-nums">
              {perfPoints}
            </p>
            <p className="text-[11px] text-slate-600 mt-0.5">{tierMeta.shortLabel} tier</p>
          </div>

          <div className="bg-white border border-sky-200/80 rounded-2xl p-4">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-500">
              <Trophy className="w-3.5 h-3.5 text-amber-600" />
              <span>Leaderboard Rank</span>
            </div>
            <p className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
              {leaderboardRank ? `#${leaderboardRank}` : '—'}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {totalActiveAmbassadors > 0 ? `of ${totalActiveAmbassadors} active` : 'Pending rank'}
            </p>
          </div>

          <div className="bg-white border border-sky-200/80 rounded-2xl p-4">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-500">
              <TrendingUp className="w-3.5 h-3.5 text-emerald-600" />
              <span>Eligible Commission</span>
            </div>
            <p className="text-2xl font-extrabold text-emerald-700 mt-1 tabular-nums">
              ₹{Math.round(effectiveWallet.commissionEarnings).toLocaleString('en-IN')}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {ambassador.successfulPaidConversions} paid sale(s)
            </p>
          </div>

          <div className="bg-white border border-emerald-200/80 rounded-2xl p-4 col-span-2 sm:col-span-1 lg:col-span-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-800">
              <Wallet className="w-3.5 h-3.5 text-emerald-600" />
              <span>Available Wallet Balance</span>
            </div>
            <p className="text-2xl font-extrabold text-emerald-700 mt-1 tabular-nums">
              ₹{Math.round(effectiveWallet.availableBalance).toLocaleString('en-IN')}
            </p>
            <p className="text-[11px] text-emerald-700/80 mt-0.5">
              Min withdrawal ₹{minWithdrawal} · Pending ₹{Math.round(effectiveWallet.pendingCommission).toLocaleString('en-IN')}
            </p>
          </div>
        </div>
      </section>

      {/* Three-Month Program Timeline */}
      <section className="bg-white border border-sky-200/80 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-extrabold text-[#0B1F3A] flex items-center gap-2">
              <Calendar className="w-4 h-4 text-[#0A66C2]" />
              Three-Month Leadership Timeline ({ambassador.cohortName || settings.cohortName})
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Structured roadmap across foundation, growth, and leadership milestones.
            </p>
          </div>
          {nextTierTarget && (
            <span className="text-xs font-semibold text-[#0A66C2]">
              {nextTierTarget.remaining} pts to {nextTierTarget.nextLabel}
            </span>
          )}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {timelineStages.map((stage) => (
            <div
              key={stage.monthNumber}
              className={`rounded-xl border p-4 space-y-2 ${
                stage.status === 'active'
                  ? 'border-[#0A66C2] bg-[#F0F7FF]'
                  : stage.status === 'completed'
                  ? 'border-emerald-200 bg-emerald-50/40'
                  : 'border-slate-200 bg-slate-50/60'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-extrabold text-[#0B1F3A]">{stage.title}</span>
                <span
                  className={`text-[10px] font-bold uppercase ${
                    stage.status === 'active'
                      ? 'text-[#0A66C2]'
                      : stage.status === 'completed'
                      ? 'text-emerald-700'
                      : 'text-slate-500'
                  }`}
                >
                  {stage.status}
                </span>
              </div>
              <p className="text-xs font-semibold text-slate-700">{stage.subtitle}</p>
              <p className="text-[11px] text-slate-500">
                {stage.startDateLabel} – {stage.endDateLabel}
              </p>
              <ul className="space-y-1 text-xs text-slate-600 pt-1">
                {stage.items.map((item) => (
                  <li key={item} className="flex items-center gap-1.5">
                    <CheckCircle2 className="w-3 h-3 text-[#0A66C2] shrink-0" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>

      {/* Campus Activity Submission & Verification Log */}
      <section className="bg-white border border-sky-200/80 rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-extrabold text-[#0B1F3A] flex items-center gap-2">
              <ClipboardCheck className="w-4 h-4 text-[#0A66C2]" />
              Campus Activity Submissions
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Log campus awareness sessions, events, or feedback reports. Admin-verified activities
              earn non-cash performance points toward recognition tiers and certificates.
            </p>
          </div>
          <span className="text-xs font-semibold text-slate-500">
            {activities.length} submitted
          </span>
        </div>

        <form
          onSubmit={handleActivitySubmit}
          className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-3"
        >
          {actError && (
            <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-700 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{actError}</span>
            </div>
          )}
          {actSuccess && (
            <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-800 flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
              <span>{actSuccess}</span>
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <label className="block space-y-1 text-xs sm:col-span-2">
              <span className="font-semibold text-slate-700">Activity Title *</span>
              <input
                type="text"
                required
                disabled={ambassador.status !== 'active'}
                value={actTitle}
                onChange={(e) => setActTitle(e.target.value)}
                placeholder="e.g. CSE 6th Sem VirIntern Intro Session"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2"
              />
            </label>
            <label className="block space-y-1 text-xs">
              <span className="font-semibold text-slate-700">
                Type (+{getActivityPoints(actType, settings)} pts)
              </span>
              <select
                disabled={ambassador.status !== 'active'}
                value={actType}
                onChange={(e) => setActType(e.target.value as AmbassadorActivityType)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2"
              >
                {(Object.keys(ACTIVITY_TYPE_META) as AmbassadorActivityType[]).map((t) => (
                  <option key={t} value={t}>
                    {ACTIVITY_TYPE_META[t].label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1 text-xs">
              <span className="font-semibold text-slate-700">Activity Date *</span>
              <input
                type="date"
                required
                disabled={ambassador.status !== 'active'}
                value={actDate}
                onChange={(e) => setActDate(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2"
              />
            </label>
            <label className="block space-y-1 text-xs">
              <span className="font-semibold text-slate-700">Students Reached</span>
              <input
                type="number"
                min={0}
                max={50000}
                disabled={ambassador.status !== 'active'}
                value={actStudents}
                onChange={(e) => setActStudents(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2"
              />
            </label>
            <label className="block space-y-1 text-xs sm:col-span-3">
              <span className="font-semibold text-slate-700">Evidence URL (optional, https://)</span>
              <input
                type="url"
                disabled={ambassador.status !== 'active'}
                value={actEvidence}
                onChange={(e) => setActEvidence(e.target.value)}
                placeholder="https://drive.google.com/... or LinkedIn post link"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2"
              />
            </label>
          </div>
          <textarea
            rows={2}
            required
            disabled={ambassador.status !== 'active'}
            value={actDesc}
            onChange={(e) => setActDesc(e.target.value)}
            placeholder="Describe what you conducted, student response, and outcomes (min 20 characters)..."
            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <input
              type="text"
              disabled={ambassador.status !== 'active'}
              value={actNotes}
              onChange={(e) => setActNotes(e.target.value)}
              placeholder="Optional notes for reviewer"
              className="flex-1 min-w-[200px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
            />
            <button
              type="submit"
              disabled={actSubmitting || ambassador.status !== 'active'}
              className="px-4 py-2 rounded-lg bg-[#0A66C2] hover:bg-blue-700 disabled:bg-slate-400 text-white text-xs font-bold cursor-pointer"
            >
              {actSubmitting ? 'Submitting...' : 'Submit Activity for Review'}
            </button>
          </div>
        </form>

        {activities.length === 0 ? (
          <p className="text-xs text-slate-500">
            No activities submitted yet. Log your first campus awareness session above!
          </p>
        ) : (
          <div className="overflow-x-auto border border-slate-200/80 rounded-xl">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-100">
                <tr>
                  <th className="px-4 py-2.5">Date</th>
                  <th className="px-4 py-2.5">Activity</th>
                  <th className="px-4 py-2.5">Reach</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Admin Feedback</th>
                  <th className="px-4 py-2.5 text-right">Points</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {activities.map((act) => (
                  <tr key={act.id}>
                    <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap">{act.activityDate}</td>
                    <td className="px-4 py-2.5">
                      <p className="font-bold text-slate-900">{act.title}</p>
                      <p className="text-[11px] text-slate-500">
                        {ACTIVITY_TYPE_META[act.type]?.shortLabel || act.type}
                      </p>
                    </td>
                    <td className="px-4 py-2.5 tabular-nums text-slate-700">{act.studentsReached || 0}</td>
                    <td
                      className={`px-4 py-2.5 font-bold uppercase ${
                        act.status === 'approved'
                          ? 'text-emerald-700'
                          : act.status === 'rejected'
                          ? 'text-rose-700'
                          : act.status === 'needs_info'
                          ? 'text-sky-700'
                          : 'text-amber-700'
                      }`}
                    >
                      {act.status.replace('_', ' ')}
                    </td>
                    <td className="px-4 py-2.5 text-slate-600">{act.adminFeedback || '—'}</td>
                    <td className="px-4 py-2.5 text-right font-bold text-[#0B1F3A] tabular-nums">
                      {act.pointsAwarded ? `+${act.pointsAwarded}` : '0'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Purchase-Wise Commission Breakdown */}
      <section className="bg-white border border-sky-200/80 rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-sky-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-slate-900">Purchase-Based Commission Records</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Calculated server-side at {settings.commissionPercent}% on verified Razorpay Store &amp;
              VTU Store orders. Free downloads, unpaid orders, and refunded/disputed orders earn ₹0.
            </p>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            className="text-xs font-semibold text-[#0A66C2] hover:underline self-start sm:self-auto cursor-pointer"
          >
            Refresh
          </button>
        </div>

        {commissions.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No eligible paid conversions yet. Share your link{' '}
            <span className="font-mono font-semibold text-slate-700">{ambassador.referralCode}</span>{' '}
            to earn {settings.commissionPercent}% commission on verified Store purchases.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-sky-50/70 text-slate-600 font-semibold border-b border-sky-100">
                <tr>
                  <th className="px-5 py-3">Date</th>
                  <th className="px-5 py-3">Source / Buyer</th>
                  <th className="px-5 py-3">Eligible Calculation</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Commission</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {commissions.map((c) => {
                  const st = COMMISSION_STATUS_LABEL[c.status] || COMMISSION_STATUS_LABEL.available;
                  return (
                    <tr key={c.id} className="hover:bg-sky-50/30">
                      <td className="px-5 py-3 text-slate-600 whitespace-nowrap">
                        {new Date(c.createdAt).toLocaleDateString('en-IN')}
                      </td>
                      <td className="px-5 py-3">
                        <p className="font-semibold text-slate-800 uppercase">
                          {c.purchaseSource} Store
                        </p>
                        <p className="font-mono text-[11px] text-slate-500">
                          {c.referredEmailMasked}
                        </p>
                      </td>
                      <td className="px-5 py-3 text-slate-700 font-mono">
                        ₹{c.purchaseAmountInr.toLocaleString('en-IN')} × {c.commissionPercent}% = ₹
                        {c.commissionAmountInr.toLocaleString('en-IN')}
                        {c.reversalReason && (
                          <p className="font-sans text-[11px] text-rose-600 mt-0.5">
                            {c.reversalReason}
                          </p>
                        )}
                      </td>
                      <td className={`px-5 py-3 font-bold uppercase ${st.className}`}>{st.label}</td>
                      <td
                        className={`px-5 py-3 text-right font-bold tabular-nums ${
                          c.status === 'reversed' ? 'text-rose-500 line-through' : 'text-emerald-700'
                        }`}
                      >
                        ₹{c.commissionAmountInr.toLocaleString('en-IN')}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Progress, Funnel, Rewards & Competitions */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-white border border-sky-200/80 rounded-2xl p-5 sm:p-6 space-y-6">
          <div>
            <div className="flex items-center justify-between gap-2 mb-2">
              <h3 className="text-base font-bold text-slate-900">Achievement Level</h3>
              <span className={`text-xs font-bold ${levelMeta.textClass}`}>{levelMeta.label}</span>
            </div>
            {nextTarget ? (
              <div className="space-y-2">
                <div className="w-full h-3 rounded-full bg-sky-100 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[#0A66C2] transition-all duration-500"
                    style={{ width: `${nextTarget.percent}%` }}
                  />
                </div>
                <p className="text-xs text-slate-600">
                  {nextTarget.remaining} more verified registration
                  {nextTarget.remaining === 1 ? '' : 's'} to reach{' '}
                  <strong className="text-slate-900">{nextTarget.nextLabel}</strong> (recognition
                  tier &amp; badge milestone, non-cash).
                </p>
              </div>
            ) : (
              <div className="rounded-xl bg-indigo-50 border border-indigo-200 px-4 py-3 text-xs font-semibold text-indigo-800">
                Top recognition tier unlocked: Platinum Ambassador.
              </div>
            )}
          </div>

          <div className="pt-4 border-t border-slate-100 space-y-3">
            <h3 className="text-base font-bold text-slate-900">Conversion Funnel</h3>
            <div className="space-y-3" role="img" aria-label="Referral conversion funnel chart">
              {funnelBars.map((bar) => (
                <div key={bar.label} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-700">{bar.label}</span>
                    <span className="font-bold text-slate-900 tabular-nums">{bar.value}</span>
                  </div>
                  <div className="w-full h-3.5 rounded-full bg-slate-100 overflow-hidden">
                    <svg className="w-full h-full" viewBox="0 0 100 10" preserveAspectRatio="none">
                      <rect
                        x="0"
                        y="0"
                        width={bar.value > 0 ? Math.max(4, bar.pct) : 0}
                        height="10"
                        rx="4"
                        fill={bar.color}
                      />
                    </svg>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="pt-4 border-t border-slate-100 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-[#0A66C2]" />
                Achievement Badges
              </h3>
              <span className="text-xs font-semibold text-slate-500">
                {ambassador.badges.length} earned
              </span>
            </div>
            {ambassador.badges.length === 0 ? (
              <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-xl p-4">
                Share your referral link with classmates to unlock Ambassador recognition badges.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {ambassador.badges.map((badge) => (
                  <div
                    key={badge.id}
                    className="rounded-xl bg-[#F0F7FF] border border-sky-200/80 p-3.5 flex items-start gap-3"
                  >
                    <div className="w-9 h-9 rounded-lg bg-white border border-sky-200 text-[#0A66C2] flex items-center justify-center shrink-0">
                      <Award className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-slate-900">{badge.label}</p>
                      <p className="text-xs text-slate-600 mt-0.5">{badge.description}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Prizes, Free Ebooks & Certificate */}
        <div className="lg:col-span-5 space-y-5">
          {activeCompetitions.length > 0 && (
            <div className="bg-white border border-sky-200/80 rounded-2xl p-5 space-y-3">
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Trophy className="w-4 h-4 text-amber-500" />
                Monthly Performance Competitions
              </h3>
              <div className="space-y-2.5">
                {activeCompetitions.map((comp) => (
                  <div
                    key={comp.id}
                    className="rounded-xl bg-amber-50/60 border border-amber-200/80 p-3.5 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900">{comp.title}</span>
                      <span className="font-bold text-emerald-700">
                        ₹{comp.prizePoolInr.toLocaleString('en-IN')} Pool
                      </span>
                    </div>
                    <p className="text-slate-700">
                      Month: {comp.monthKey} · Target: ₹{comp.targetRevenueInr.toLocaleString('en-IN')} revenue / {comp.targetSalesCount} sales
                    </p>
                    {comp.eligibilityNote && (
                      <p className="text-slate-600">{comp.eligibilityNote}</p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="bg-white border border-sky-200/80 rounded-2xl p-5 space-y-3">
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Gift className="w-4 h-4 text-emerald-600" />
              Cash Prizes &amp; Digital Rewards
            </h3>
            {rewards.length === 0 ? (
              <p className="text-xs text-slate-500">
                Top sales performers can win monthly cash prizes, free ebooks, and bonus digital
                rewards configured by administrators.
              </p>
            ) : (
              <div className="space-y-2.5">
                {rewards.map((rw) => {
                  const safeUrl = rw.resourceUrl ? getSafeExternalHref(rw.resourceUrl) : null;
                  return (
                    <div
                      key={rw.id}
                      className="rounded-xl bg-[#F0F7FF] border border-sky-200/80 p-3.5 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-900 inline-flex items-center gap-1.5">
                          <BookOpen className="w-3.5 h-3.5 text-[#0A66C2]" />
                          {rw.title}
                        </span>
                        {rw.type === 'cash_prize' ? (
                          <span className="font-bold text-emerald-700">
                            +₹{rw.amountInr.toLocaleString('en-IN')}
                          </span>
                        ) : (
                          <span className="font-semibold text-[#0A66C2] uppercase">
                            {rw.type.replace('_', ' ')}
                          </span>
                        )}
                      </div>
                      {rw.description && <p className="text-slate-600">{rw.description}</p>}
                      {safeUrl && (
                        <a
                          href={safeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-bold text-[#0A66C2] hover:underline pt-0.5"
                        >
                          Open Reward
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="bg-white border border-sky-200/80 rounded-2xl p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#0B1F3A] flex items-center gap-2">
                <Award className="w-4 h-4 text-[#0A66C2]" />
                Digital Certificates ({allCertificates.filter((c) => c.status === 'active').length})
              </h3>
            </div>

            {allCertificates.length > 0 ? (
              <div className="space-y-3">
                {allCertificates.map((cert) => {
                  const cType = cert.certificateType || 'appointment';
                  const cMeta = CERTIFICATE_TYPE_META[cType] || CERTIFICATE_TYPE_META.appointment;
                  return (
                    <div
                      key={cert.certificateId}
                      className={`rounded-xl border p-3.5 space-y-2 text-xs ${
                        cert.status === 'active'
                          ? 'bg-[#F0F7FF] border-sky-200'
                          : 'bg-rose-50/60 border-rose-200'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-bold text-[#0B1F3A]">{cMeta.title}</p>
                          <p className="font-mono text-[#0A66C2] font-semibold mt-0.5">
                            {cert.certificateId}
                          </p>
                        </div>
                        <span
                          className={`text-[10px] font-bold uppercase ${
                            cert.status === 'active' ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {cert.status}
                        </span>
                      </div>
                      <p className="text-slate-600">
                        Issued {new Date(cert.issuedAt).toLocaleDateString('en-IN')} ·{' '}
                        {cert.cohortName || settings.cohortName}
                      </p>
                      <button
                        type="button"
                        onClick={() => setSelectedCert(cert)}
                        className="w-full px-3 py-2 rounded-lg bg-[#0B1F3A] hover:bg-[#0A66C2] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        View QR Certificate / Save PDF
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs text-slate-600 leading-relaxed">
                  {certEligible
                    ? 'You have met the verified referral milestone for an Ambassador Certificate.'
                    : `Reach ${settings.certificateThreshold} verified registrations or complete the 3-month program to unlock official VirIntern certificates.`}
                </p>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-700">
                    <span>Legacy referral milestone</span>
                    <span>
                      {ambassador.verifiedRegistrations}/{settings.certificateThreshold}
                    </span>
                  </div>
                  <div className="w-full h-2.5 rounded-full bg-sky-100 overflow-hidden">
                    <div className="h-full rounded-full bg-[#0A66C2]" style={{ width: `${certPct}%` }} />
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* My Achievements & Points History */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-5 bg-white border border-sky-200/80 rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-[#0B1F3A] flex items-center gap-2">
              <Star className="w-4 h-4 text-amber-500" />
              My Achievements
            </h3>
            <span className="text-xs font-semibold text-slate-500">{achievements.length} earned</span>
          </div>
          {achievements.length === 0 ? (
            <p className="text-xs text-slate-500">
              Complete activities, reach verified milestones, and climb recognition tiers to build your record.
            </p>
          ) : (
            <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
              {achievements.map((item) => (
                <div
                  key={item.id}
                  className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[#0B1F3A]">{item.name}</span>
                    <span className="text-[10px] font-bold uppercase text-[#0A66C2]">
                      {item.status}
                    </span>
                  </div>
                  <p className="text-slate-600">{item.description}</p>
                  <p className="text-[10px] text-slate-400">
                    {new Date(item.dateEarned).toLocaleDateString('en-IN')}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="lg:col-span-7 bg-white border border-sky-200/80 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-sky-100 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-[#0B1F3A]">Performance Points History</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Server-verified, auditable ledger of non-cash performance points.
              </p>
            </div>
            <span className="text-sm font-extrabold text-[#0A66C2] tabular-nums">
              {perfPoints} pts
            </span>
          </div>
          {pointsHistory.length === 0 ? (
            <p className="p-6 text-center text-xs text-slate-500">
              No points awarded yet. Submit a campus activity or refer classmates to begin earning points.
            </p>
          ) : (
            <div className="overflow-x-auto max-h-72">
              <table className="w-full text-left text-xs">
                <thead className="bg-sky-50/70 text-slate-600 font-semibold border-b border-sky-100">
                  <tr>
                    <th className="px-4 py-2.5">Date</th>
                    <th className="px-4 py-2.5">Action</th>
                    <th className="px-4 py-2.5">Description</th>
                    <th className="px-4 py-2.5 text-right">Points</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pointsHistory.map((pt) => (
                    <tr key={pt.id}>
                      <td className="px-4 py-2.5 text-slate-500 whitespace-nowrap">
                        {new Date(pt.createdAt).toLocaleDateString('en-IN')}
                      </td>
                      <td className="px-4 py-2.5 font-semibold uppercase text-slate-700">
                        {pt.actionType.replace(/_/g, ' ')}
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">{pt.description}</td>
                      <td
                        className={`px-4 py-2.5 text-right font-bold tabular-nums ${
                          pt.points >= 0 ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {pt.points >= 0 ? `+${pt.points}` : pt.points}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* Auditable Transaction Ledger */}
      <section className="bg-white border border-sky-200/80 rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-sky-100">
          <h3 className="text-base font-bold text-slate-900">Wallet Transaction Ledger</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Complete auditable history of commissions, reversals, cash prizes, and payouts.
          </p>
        </div>
        {ledger.length === 0 ? (
          <p className="p-6 text-center text-xs text-slate-500">No wallet ledger entries yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-sky-50/70 text-slate-600 font-semibold border-b border-sky-100">
                <tr>
                  <th className="px-5 py-3">Date</th>
                  <th className="px-5 py-3">Event</th>
                  <th className="px-5 py-3">Description</th>
                  <th className="px-5 py-3 text-right">Amount</th>
                  <th className="px-5 py-3 text-right">Balance After</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ledger.map((l) => (
                  <tr key={l.id}>
                    <td className="px-5 py-2.5 text-slate-500 whitespace-nowrap">
                      {new Date(l.createdAt).toLocaleDateString('en-IN')}
                    </td>
                    <td className="px-5 py-2.5 font-semibold uppercase text-slate-700">
                      {l.type.replace(/_/g, ' ')}
                    </td>
                    <td className="px-5 py-2.5 text-slate-600">{l.description}</td>
                    <td
                      className={`px-5 py-2.5 text-right font-bold tabular-nums ${
                        l.amountInr > 0
                          ? 'text-emerald-700'
                          : l.amountInr < 0
                          ? 'text-rose-700'
                          : 'text-slate-500'
                      }`}
                    >
                      {l.amountInr > 0 ? '+' : ''}₹{l.amountInr.toLocaleString('en-IN')}
                    </td>
                    <td className="px-5 py-2.5 text-right font-mono text-slate-800 tabular-nums">
                      ₹{l.balanceAfterInr.toLocaleString('en-IN')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Privacy-Masked Referral Activity */}
      <section className="bg-white border border-sky-200/80 rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-sky-100">
          <h3 className="text-base font-bold text-slate-900">Referred Students Activity</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Student emails are masked. Signups earn badges and recognition only — cash commissions
            apply solely to verified paid Store &amp; VTU orders.
          </p>
        </div>

        {referrals.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">No referred signups yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-sky-50/70 text-slate-600 font-semibold border-b border-sky-100">
                <tr>
                  <th className="px-5 py-3">Student</th>
                  <th className="px-5 py-3">Verification Status</th>
                  <th className="px-5 py-3">Referral Status</th>
                  <th className="px-5 py-3">Source</th>
                  <th className="px-5 py-3 text-right">Registration Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {referrals.map((ref) => {
                  const st =
                    REFERRAL_STATUS_LABEL[ref.status] || REFERRAL_STATUS_LABEL.pending_verification;
                  const isEmailVerified = Boolean(
                    ref.emailVerified || ref.status === 'verified' || ref.status === 'converted'
                  );
                  const displayName = ref.referredNameMasked || ref.referredEmailMasked || 'student@***';
                  const showSubEmail =
                    Boolean(ref.referredNameMasked) &&
                    Boolean(ref.referredEmailMasked) &&
                    ref.referredNameMasked !== ref.referredEmailMasked;
                  return (
                    <tr key={ref.id} className="hover:bg-sky-50/30">
                      <td className="px-5 py-3">
                        <p className="font-semibold text-slate-800">{displayName}</p>
                        {showSubEmail && (
                          <p className="font-mono text-[11px] text-slate-500">
                            {ref.referredEmailMasked}
                          </p>
                        )}
                      </td>
                      <td className="px-5 py-3">
                        <span
                          className={`font-semibold ${
                            isEmailVerified ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                        >
                          {isEmailVerified ? 'Email Verified' : 'Pending Verification'}
                        </span>
                      </td>
                      <td className={`px-5 py-3 font-semibold ${st.className}`}>{st.label}</td>
                      <td className="px-5 py-3 text-slate-600 uppercase">
                        {ref.purchaseSource ? `${ref.purchaseSource} Store` : 'Registration'}
                      </td>
                      <td className="px-5 py-3 text-slate-500 text-right whitespace-nowrap">
                        {new Date(ref.createdAt).toLocaleDateString('en-IN')}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* QR-Verified Digital Certificate Modal */}
      {selectedCert && (
        <AmbassadorCertificateModal
          certificate={selectedCert}
          onClose={() => setSelectedCert(null)}
        />
      )}

      {/* Digital Ambassador ID Card Preview Modal */}
      {showIdCardModal && idCard && (
        <AmbassadorIdCardModal
          doc={idCard as AmbassadorDocumentRecord}
          photoUrlOverride={ambassador.photoUrl}
          onClose={() => setShowIdCardModal(false)}
        />
      )}

      {/* Official Appointment Letter Preview Modal */}
      {showLetterModal && appointmentLetter && (
        <AmbassadorAppointmentLetterModal
          doc={appointmentLetter as AmbassadorDocumentRecord}
          settings={settings}
          onClose={() => setShowLetterModal(false)}
        />
      )}
    </div>
  );
};
