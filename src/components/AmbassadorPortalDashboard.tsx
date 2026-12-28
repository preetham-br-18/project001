import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Award,
  BookOpen,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Gift,
  Link2,
  Printer,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Trophy,
  Users,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import type {
  AmbassadorCommissionStatus,
  AmbassadorDashboardPayload,
  AmbassadorPayoutMethod,
  AmbassadorReferralStatus,
  AmbassadorWithdrawalStatus,
} from '../types';
import {
  ACHIEVEMENT_LEVEL_META,
  buildReferralLink,
  getNextAchievementTarget,
  validateWithdrawalRequest,
} from '../utils/ambassadorUtils';
import { ambassadorService } from '../services/ambassadorService';
import { getSafeExternalHref } from '../utils/urlValidation';
import { VirInternLogo } from './VirInternLogo';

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
    leaderboardRank,
    totalActiveAmbassadors,
    certificate,
    settings,
  } = dashboard;

  const [copiedField, setCopiedField] = useState<'code' | 'link' | 'id' | null>(null);
  const [showCertificateModal, setShowCertificateModal] = useState(false);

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
      : 'https://virintern.vercel.app';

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
  const nextTarget = getNextAchievementTarget(ambassador.verifiedRegistrations, settings);
  const certEligible = ambassador.verifiedRegistrations >= settings.certificateThreshold;
  const certPct = Math.min(
    100,
    Math.round(
      (ambassador.verifiedRegistrations / Math.max(1, settings.certificateThreshold)) * 100
    )
  );
  const activeCompetitions = competitions.filter((c) => c.status === 'active');

  return (
    <div className="space-y-6">
      {ambassador.status === 'suspended' && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3.5 flex items-start gap-3 text-sm text-rose-800">
          <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5 text-rose-600" />
          <div>
            <p className="font-bold">Ambassador Account Suspended</p>
            <p className="text-rose-700 mt-0.5">
              Your referral code is paused and excluded from commissions, leaderboard rankings, and
              new withdrawal requests.
            </p>
          </div>
        </div>
      )}

      {/* Identity & Referral Sharing Card */}
      <section className="rounded-2xl bg-gradient-to-br from-[#0A66C2] to-[#084c92] text-white p-6 sm:p-7 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-sky-200">
              VirIntern Student Ambassador Portal
            </p>
            <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
              {ambassador.name}
            </h2>
            <p className="text-sm text-sky-100">
              {ambassador.college} · {ambassador.department} · {levelMeta.label}
            </p>
            <div className="pt-1 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-sky-100">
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
              <span>
                Commission: <strong className="text-white">{settings.commissionPercent}% on eligible paid orders</strong>
              </span>
              {leaderboardRank && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    Sales Rank <strong className="text-white">#{leaderboardRank}</strong> of{' '}
                    {totalActiveAmbassadors}
                  </span>
                </>
              )}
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

      {/* KPI Metrics */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-4">
        <div className="bg-white border border-sky-200/80 rounded-2xl p-4 sm:p-5">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
            <Users className="w-4 h-4 text-[#0A66C2]" />
            <span>Total Referrals</span>
          </div>
          <p className="text-2xl sm:text-3xl font-extrabold text-slate-900 mt-1.5 tabular-nums">
            {ambassador.totalReferrals}
          </p>
          <p className="text-xs text-slate-500 mt-1">No cash reward for signups</p>
        </div>

        <div className="bg-white border border-sky-200/80 rounded-2xl p-4 sm:p-5">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
            <ShieldCheck className="w-4 h-4 text-sky-600" />
            <span>Verified Registrations</span>
          </div>
          <p className="text-2xl sm:text-3xl font-extrabold text-[#0A66C2] mt-1.5 tabular-nums">
            {ambassador.verifiedRegistrations}
          </p>
          <p className="text-xs text-slate-500 mt-1">Counts toward badges &amp; certificate</p>
        </div>

        <div className="bg-white border border-sky-200/80 rounded-2xl p-4 sm:p-5">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
            <TrendingUp className="w-4 h-4 text-emerald-600" />
            <span>Eligible Paid Sales</span>
          </div>
          <p className="text-2xl sm:text-3xl font-extrabold text-emerald-700 mt-1.5 tabular-nums">
            {ambassador.successfulPaidConversions}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            ₹{Math.round(ambassador.totalConversionRevenue || 0).toLocaleString('en-IN')} revenue
          </p>
        </div>

        <div className="bg-white border border-sky-200/80 rounded-2xl p-4 sm:p-5">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
            <Trophy className="w-4 h-4 text-amber-600" />
            <span>Sales Leaderboard Rank</span>
          </div>
          <p className="text-2xl sm:text-3xl font-extrabold text-slate-900 mt-1.5 tabular-nums">
            {leaderboardRank ? `#${leaderboardRank}` : '—'}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {totalActiveAmbassadors > 0
              ? `Out of ${totalActiveAmbassadors} active`
              : 'Ranked by verified sales'}
          </p>
        </div>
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
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Award className="w-4 h-4 text-[#0A66C2]" />
                Digital Certificate
              </h3>
              {certificate?.status === 'active' && (
                <span className="text-xs font-bold text-emerald-700">Issued</span>
              )}
            </div>

            {certificate && certificate.status === 'active' ? (
              <div className="space-y-3">
                <div className="rounded-xl bg-[#F0F7FF] border border-sky-200 p-4 space-y-1.5 text-xs">
                  <p className="font-bold text-slate-900 text-sm">
                    Official VirIntern Ambassador Certificate
                  </p>
                  <p className="font-mono text-[#0A66C2] font-semibold">
                    {certificate.certificateId}
                  </p>
                  <p className="text-slate-600">
                    Issued on {new Date(certificate.issuedAt).toLocaleDateString('en-IN')} ·{' '}
                    {ACHIEVEMENT_LEVEL_META[certificate.achievementLevel]?.shortLabel || 'Starter'}{' '}
                    tier
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCertificateModal(true)}
                  className="w-full px-4 py-2.5 rounded-lg bg-[#0A66C2] hover:bg-blue-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer min-h-[42px]"
                >
                  <Printer className="w-4 h-4" />
                  View &amp; Print Certificate
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs text-slate-600 leading-relaxed">
                  {certEligible
                    ? 'You have met the verified referral milestone for an Ambassador Certificate.'
                    : `Reach ${settings.certificateThreshold} verified registrations to qualify for an official VirIntern Student Ambassador Certificate.`}
                </p>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-700">
                    <span>Certificate eligibility</span>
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
                  <th className="px-5 py-3">Student (Masked)</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3">Source</th>
                  <th className="px-5 py-3 text-right">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {referrals.map((ref) => {
                  const st =
                    REFERRAL_STATUS_LABEL[ref.status] || REFERRAL_STATUS_LABEL.pending_verification;
                  return (
                    <tr key={ref.id} className="hover:bg-sky-50/30">
                      <td className="px-5 py-3 font-mono text-slate-800">
                        {ref.referredEmailMasked || 'student@***'}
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

      {/* Printable Certificate Modal */}
      {showCertificateModal && certificate && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ambassador-cert-title"
          onClick={() => setShowCertificateModal(false)}
        >
          <div
            className="w-full max-w-2xl bg-white rounded-2xl border border-sky-200 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 bg-sky-50 border-b border-sky-100 flex items-center justify-between no-print">
              <h4 id="ambassador-cert-title" className="text-sm font-bold text-slate-900">
                Ambassador Certificate Preview
              </h4>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-3 py-1.5 rounded-lg bg-[#0A66C2] hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print / Save PDF
                </button>
                <button
                  type="button"
                  onClick={() => setShowCertificateModal(false)}
                  className="p-1.5 rounded-lg text-slate-500 hover:bg-sky-100 cursor-pointer"
                  aria-label="Close certificate preview"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-8 sm:p-10 text-center bg-gradient-to-br from-white via-[#F0F7FF]/50 to-white border-[6px] border-double border-[#0A66C2]/30 m-4 rounded-xl space-y-5">
              <div className="flex justify-center">
                <VirInternLogo variant="horizontal" size="md" />
              </div>
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#0A66C2]">
                Certificate of Campus Leadership
              </p>
              <p className="text-sm text-slate-600">This certifies that</p>
              <h3 className="text-3xl font-extrabold text-slate-900 tracking-tight">
                {certificate.name}
              </h3>
              <p className="text-sm text-slate-700 max-w-lg mx-auto leading-relaxed">
                of <strong>{certificate.college}</strong> ({certificate.university}) has served with
                distinction as an official <strong>VirIntern Student Ambassador</strong>, reaching{' '}
                <strong>{certificate.verifiedRegistrations} verified student referrals</strong> and
                achieving{' '}
                <strong>
                  {ACHIEVEMENT_LEVEL_META[certificate.achievementLevel]?.label || 'Ambassador'}
                </strong>{' '}
                recognition.
              </p>
              <div className="pt-4 border-t border-sky-200/80 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
                <div className="text-left">
                  <p className="font-semibold text-slate-900">Credential ID</p>
                  <p className="font-mono text-[#0A66C2]">{certificate.certificateId}</p>
                </div>
                <div className="text-center">
                  <p className="font-semibold text-slate-900">Ambassador ID</p>
                  <p className="font-mono">{certificate.ambassadorId}</p>
                </div>
                <div className="text-right">
                  <p className="font-semibold text-slate-900">Issued On</p>
                  <p>{new Date(certificate.issuedAt).toLocaleDateString('en-IN')}</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
