import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Award,
  Ban,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Flag,
  Gift,
  History,
  IdCard,
  Megaphone,
  RefreshCw,
  Save,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trophy,
  Users,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { ambassadorService } from '../services/ambassadorService';
import type {
  AmbassadorActivityRecord,
  AmbassadorActivityStatus,
  AmbassadorApplication,
  AmbassadorAuditLogEntry,
  AmbassadorCertificate,
  AmbassadorCertificateType,
  AmbassadorCommissionRecord,
  AmbassadorCompetition,
  AmbassadorDocumentRecord,
  AmbassadorMonthlySaleRow,
  AmbassadorProgramSettings,
  AmbassadorRecord,
  AmbassadorReferralRecord,
  AmbassadorRewardAward,
  AmbassadorRewardType,
  AmbassadorWithdrawalRecord,
} from '../types';
import {
  ACHIEVEMENT_LEVEL_META,
  ACTIVITY_TYPE_META,
  CERTIFICATE_TYPE_META,
  DEFAULT_AMBASSADOR_SETTINGS,
  RECOGNITION_TIER_META,
  computeIdVerificationStatus,
  formatDocumentDisplayDate,
  getMonthKey,
} from '../utils/ambassadorUtils';
import { exportToCsv } from '../utils/adminUtils';
import { getSafeExternalHref } from '../utils/urlValidation';
import { AmbassadorManageModal } from './AmbassadorManageModal';
import { AmbassadorCertificateModal } from './AmbassadorCertificateModal';
import { AmbassadorIdCardModal } from './AmbassadorIdCardModal';
import { AmbassadorAppointmentLetterModal } from './AmbassadorAppointmentLetterModal';

type PanelSubTab =
  | 'overview'
  | 'applications'
  | 'ambassadors'
  | 'activities'
  | 'commissions'
  | 'withdrawals'
  | 'competitions'
  | 'referrals'
  | 'certificates'
  | 'audit';

export const AdminAmbassadorPanel: React.FC = () => {
  const [subTab, setSubTab] = useState<PanelSubTab>('overview');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [applications, setApplications] = useState<AmbassadorApplication[]>([]);
  const [ambassadors, setAmbassadors] = useState<AmbassadorRecord[]>([]);
  const [referrals, setReferrals] = useState<AmbassadorReferralRecord[]>([]);
  const [certificates, setCertificates] = useState<AmbassadorCertificate[]>([]);
  const [documents, setDocuments] = useState<AmbassadorDocumentRecord[]>([]);
  const [commissions, setCommissions] = useState<AmbassadorCommissionRecord[]>([]);
  const [withdrawals, setWithdrawals] = useState<AmbassadorWithdrawalRecord[]>([]);
  const [competitions, setCompetitions] = useState<AmbassadorCompetition[]>([]);
  const [rewards, setRewards] = useState<AmbassadorRewardAward[]>([]);
  const [activities, setActivities] = useState<AmbassadorActivityRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AmbassadorAuditLogEntry[]>([]);
  const [monthlySales, setMonthlySales] = useState<AmbassadorMonthlySaleRow[]>([]);
  const [draftSettings, setDraftSettings] = useState<AmbassadorProgramSettings>(
    DEFAULT_AMBASSADOR_SETTINGS
  );
  const [storageStatus, setStorageStatus] = useState<{
    mode: 'firestore_service_account' | 'firestore_user_token' | 'local_ephemeral';
    firestoreConfigured: boolean;
    lastSyncOk: boolean;
    lastSyncAt: string | null;
    lastSyncError: string | null;
  } | null>(null);

  // Filters
  const [appStatusFilter, setAppStatusFilter] = useState('all');
  const [appCollegeQuery, setAppCollegeQuery] = useState('');
  const [ambStatusFilter, setAmbStatusFilter] = useState('all');
  const [ambCollegeQuery, setAmbCollegeQuery] = useState('');
  const [activityStatusFilter, setActivityStatusFilter] = useState('all');
  const [commStatusFilter, setCommStatusFilter] = useState('all');
  const [wdStatusFilter, setWdStatusFilter] = useState('all');
  const [refStatusFilter, setRefStatusFilter] = useState('all');
  const [auditQuery, setAuditQuery] = useState('');

  // Modals
  const [reviewApp, setReviewApp] = useState<AmbassadorApplication | null>(null);
  const [reviewDecision, setReviewDecision] = useState<'approve' | 'reject'>('approve');
  const [reviewCustomId, setReviewCustomId] = useState('');
  const [reviewCustomCode, setReviewCustomCode] = useState('');
  const [reviewNote, setReviewNote] = useState('');
  const [reviewError, setReviewError] = useState<string | null>(null);

  const [selectedAmbassador, setSelectedAmbassador] = useState<AmbassadorRecord | null>(null);
  const [previewCert, setPreviewCert] = useState<AmbassadorCertificate | null>(null);
  const [previewIdCard, setPreviewIdCard] = useState<AmbassadorDocumentRecord | null>(null);
  const [previewLetter, setPreviewLetter] = useState<AmbassadorDocumentRecord | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<AmbassadorRecord | null>(null);
  const [revokeReason, setRevokeReason] = useState('');

  const [activityTarget, setActivityTarget] = useState<AmbassadorActivityRecord | null>(null);
  const [activityDecision, setActivityDecision] =
    useState<Exclude<AmbassadorActivityStatus, 'pending_review'>>('approved');
  const [activityFeedback, setActivityFeedback] = useState('');
  const [activityPointsOverride, setActivityPointsOverride] = useState('');

  const [issueCertAmbId, setIssueCertAmbId] = useState('');
  const [issueCertType, setIssueCertType] = useState<AmbassadorCertificateType>('completion');

  const [fraudTarget, setFraudTarget] = useState<AmbassadorReferralRecord | null>(null);
  const [fraudReason, setFraudReason] = useState('');

  const [reverseTarget, setReverseTarget] = useState<AmbassadorCommissionRecord | null>(null);
  const [reverseReason, setReverseReason] = useState('');

  const [payTarget, setPayTarget] = useState<AmbassadorWithdrawalRecord | null>(null);
  const [payRef, setPayRef] = useState('');
  const [payNote, setPayNote] = useState('');

  const [rejectWdTarget, setRejectWdTarget] = useState<AmbassadorWithdrawalRecord | null>(null);
  const [rejectWdNote, setRejectWdNote] = useState('');

  // New competition form
  const [compTitle, setCompTitle] = useState('');
  const [compMonth, setCompMonth] = useState(getMonthKey());
  const [compTargetRev, setCompTargetRev] = useState('10000');
  const [compTargetSales, setCompTargetSales] = useState('20');
  const [compPrizePool, setCompPrizePool] = useState('2500');
  const [compNote, setCompNote] = useState('');
  const [compPayoutTimeline, setCompPayoutTimeline] = useState('');
  const [compApprovedForDisplay, setCompApprovedForDisplay] = useState(true);

  // Award reward form
  const [rewardAmbId, setRewardAmbId] = useState('');
  const [rewardType, setRewardType] = useState<AmbassadorRewardType>('cash_prize');
  const [rewardTitle, setRewardTitle] = useState('');
  const [rewardAmount, setRewardAmount] = useState('500');
  const [rewardUrl, setRewardUrl] = useState('');
  const [rewardDesc, setRewardDesc] = useState('');
  const [rewardCompId, setRewardCompId] = useState('');

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await ambassadorService.getAdminOverview();
      setApplications(data.applications || []);
      setAmbassadors(data.ambassadors || []);
      setReferrals(data.referrals || []);
      setCertificates(data.certificates || []);
      setDocuments(data.documents || []);
      setCommissions(data.commissions || []);
      setWithdrawals(data.withdrawals || []);
      setCompetitions(data.competitions || []);
      setRewards(data.rewards || []);
      setActivities(data.activities || []);
      setAuditLogs(data.auditLogs || []);
      setMonthlySales(data.monthlySales || []);
      setDraftSettings({ ...DEFAULT_AMBASSADOR_SETTINGS, ...(data.settings || {}) });
      setStorageStatus(data.storageStatus || null);
      if (data.ambassadors?.length) {
        setRewardAmbId((prev) => prev || data.ambassadors[0].id);
        setIssueCertAmbId((prev) => prev || data.ambassadors[0].id);
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load Student Ambassador data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const showToast = (msg: string) => {
    setNotice(msg);
    setError(null);
    window.setTimeout(() => setNotice((prev) => (prev === msg ? null : prev)), 4000);
  };

  const getDocsForAmb = useCallback(
    (ambDocId: string) => {
      const list = documents
        .filter((d) => d.ambassadorDocId === ambDocId)
        .sort((a, b) => (a.version !== b.version ? b.version - a.version : Date.parse(b.issuedAt) - Date.parse(a.issuedAt)));
      const idCard =
        list.find((d) => d.type === 'id_card' && d.status === 'active') ||
        list.find((d) => d.type === 'id_card' && d.status === 'revoked') ||
        null;
      const letter =
        list.find((d) => d.type === 'appointment_letter' && d.status === 'active') ||
        list.find((d) => d.type === 'appointment_letter' && d.status === 'revoked') ||
        null;
      return { idCard, letter, all: list };
    },
    [documents]
  );

  const handleConfirmRevokeAppointment = async () => {
    if (!revokeTarget) return;
    const reason = revokeReason.trim() || 'Appointment revoked by VirIntern administrator.';
    setBusyId(revokeTarget.id);
    setError(null);
    try {
      const res = await ambassadorService.revokeAmbassadorAppointment(revokeTarget.id, reason);
      setRevokeTarget(null);
      setRevokeReason('');
      await loadOverview();
      if (res.storageWarning) {
        setError(`Appointment revoked locally, but Firestore sync failed: ${res.storageWarning}`);
      } else {
        showToast(
          `Revoked ${res.ambassador.name} (${res.ambassador.ambassadorId}) — public verification now shows REVOKED.`
        );
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to revoke ambassador appointment.');
    } finally {
      setBusyId(null);
    }
  };

  const handleQuickRegenerateDocs = async (amb: AmbassadorRecord) => {
    setBusyId(amb.id);
    setError(null);
    try {
      await ambassadorService.regenerateAmbassadorDocuments(amb.id, {
        type: 'both',
        action: 'regenerate',
        reason: 'Regenerated from Admin Ambassadors overview',
      });
      await loadOverview();
      showToast(`Regenerated Joining Letter & Digital ID Card for ${amb.ambassadorId}.`);
    } catch (err: any) {
      setError(err?.message || 'Failed to regenerate documents.');
    } finally {
      setBusyId(null);
    }
  };

  const pendingAppsCount = applications.filter((a) => a.status === 'pending').length;
  const pendingActivitiesCount = activities.filter((a) => a.status === 'pending_review').length;
  const pendingWdCount = withdrawals.filter((w) => w.status === 'pending' || w.status === 'approved').length;
  const activeAmbassadorsCount = ambassadors.filter((a) => a.status === 'active').length;
  const leadAmbassadorsCount = ambassadors.filter((a) => a.designation === 'Lead Campus Ambassador').length;
  const totalPerformancePoints = ambassadors.reduce((sum, a) => sum + (Number(a.performancePoints) || 0), 0);
  const totalRevenue = commissions
    .filter((c) => c.status !== 'reversed')
    .reduce((sum, c) => sum + (c.purchaseAmountInr || 0), 0);
  const totalCommissionEarned = commissions
    .filter((c) => c.status === 'available')
    .reduce((sum, c) => sum + (c.commissionAmountInr || 0), 0);
  const totalCommissionPending = commissions
    .filter((c) => c.status === 'pending')
    .reduce((sum, c) => sum + (c.commissionAmountInr || 0), 0);
  const totalPaidOut = withdrawals
    .filter((w) => w.status === 'paid')
    .reduce((sum, w) => sum + (w.amountInr || 0), 0);

  const filteredApplications = useMemo(() => {
    const q = appCollegeQuery.trim().toLowerCase();
    return applications.filter((a) => {
      if (appStatusFilter !== 'all' && a.status !== appStatusFilter) return false;
      if (q && !`${a.college} ${a.university} ${a.fullName} ${a.email}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [applications, appStatusFilter, appCollegeQuery]);

  const filteredAmbassadors = useMemo(() => {
    const q = ambCollegeQuery.trim().toLowerCase();
    return ambassadors.filter((a) => {
      if (ambStatusFilter !== 'all' && a.status !== ambStatusFilter) return false;
      if (
        q &&
        !`${a.college} ${a.name} ${a.ambassadorId} ${a.referralCode} ${a.cohortName || ''} ${a.designation || ''}`
          .toLowerCase()
          .includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [ambassadors, ambStatusFilter, ambCollegeQuery]);

  const filteredActivities = useMemo(
    () => activities.filter((a) => activityStatusFilter === 'all' || a.status === activityStatusFilter),
    [activities, activityStatusFilter]
  );

  const filteredAuditLogs = useMemo(() => {
    const q = auditQuery.trim().toLowerCase();
    if (!q) return auditLogs;
    return auditLogs.filter((l) =>
      `${l.action} ${l.actorEmail || ''} ${l.summary} ${l.reason || ''} ${l.targetId || ''}`
        .toLowerCase()
        .includes(q)
    );
  }, [auditLogs, auditQuery]);

  const filteredCommissions = useMemo(
    () => commissions.filter((c) => commStatusFilter === 'all' || c.status === commStatusFilter),
    [commissions, commStatusFilter]
  );

  const filteredWithdrawals = useMemo(
    () => withdrawals.filter((w) => wdStatusFilter === 'all' || w.status === wdStatusFilter),
    [withdrawals, wdStatusFilter]
  );

  const filteredReferrals = useMemo(
    () => referrals.filter((r) => refStatusFilter === 'all' || r.status === refStatusFilter),
    [referrals, refStatusFilter]
  );

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyId('settings');
    setError(null);
    try {
      const res = await ambassadorService.updateSettings(draftSettings);
      setDraftSettings(res.settings);
      showToast('Commission rate, minimum withdrawal, and program rules updated.');
    } catch (err: any) {
      setError(err?.message || 'Failed to save settings.');
    } finally {
      setBusyId(null);
    }
  };

  const openReviewModal = (app: AmbassadorApplication, decision: 'approve' | 'reject') => {
    setReviewApp(app);
    setReviewDecision(decision);
    setReviewCustomId('');
    setReviewCustomCode('');
    setReviewNote('');
    setReviewError(null);
  };

  const handleConfirmReview = async () => {
    if (!reviewApp) return;
    setBusyId(reviewApp.id);
    setReviewError(null);
    try {
      const res = await ambassadorService.reviewApplication(reviewApp.id, {
        decision: reviewDecision,
        adminNote: reviewNote.trim() || undefined,
        customAmbassadorId: reviewDecision === 'approve' ? reviewCustomId.trim() || undefined : undefined,
        customReferralCode: reviewDecision === 'approve' ? reviewCustomCode.trim() || undefined : undefined,
      });
      setReviewApp(null);
      await loadOverview();
      if (res.storageWarning) {
        setError(`Saved locally, but Firestore sync failed: ${res.storageWarning}`);
      } else {
        showToast(
          reviewDecision === 'approve'
            ? res.alreadyApproved
              ? `${reviewApp.fullName} is already an approved ambassador (${res.ambassador?.ambassadorId || ''}).`
              : `Approved ${reviewApp.fullName} as a VirIntern Student Ambassador.`
            : `Rejected application for ${reviewApp.fullName}.`
        );
      }
    } catch (err: any) {
      setReviewError(err?.message || 'Application review failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleAmbassadorStatus = async (amb: AmbassadorRecord) => {
    const nextStatus = amb.status === 'active' ? 'suspended' : 'active';
    setBusyId(amb.id);
    try {
      const res = await ambassadorService.updateAmbassadorStatus(amb.id, { status: nextStatus });
      await loadOverview();
      if (res.storageWarning) {
        setError(`Status updated locally, but Firestore sync failed: ${res.storageWarning}`);
      } else {
        showToast(`${amb.name} is now ${nextStatus}.`);
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to update status.');
    } finally {
      setBusyId(null);
    }
  };

  const handleCommissionAction = async (
    commId: string,
    action: 'release' | 'hold' | 'reverse',
    reason?: string
  ) => {
    setBusyId(commId);
    try {
      await ambassadorService.updateCommissionStatus(commId, action, reason);
      setReverseTarget(null);
      setReverseReason('');
      await loadOverview();
      showToast(`Commission updated (${action}).`);
    } catch (err: any) {
      setError(err?.message || 'Failed to update commission.');
    } finally {
      setBusyId(null);
    }
  };

  const handleWithdrawalAction = async (
    wdId: string,
    action: 'approve' | 'reject' | 'mark_paid',
    transactionReference?: string,
    adminNote?: string
  ) => {
    setBusyId(wdId);
    try {
      await ambassadorService.reviewWithdrawal(wdId, { action, transactionReference, adminNote });
      setPayTarget(null);
      setPayRef('');
      setPayNote('');
      await loadOverview();
      showToast(
        action === 'mark_paid'
          ? 'Payout marked Paid and wallet balance deducted.'
          : `Withdrawal ${action}d.`
      );
    } catch (err: any) {
      setError(err?.message || 'Withdrawal update failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateCompetition = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyId('comp');
    try {
      await ambassadorService.createCompetition({
        title: compTitle.trim(),
        monthKey: compMonth.trim(),
        targetRevenueInr: Number(compTargetRev) || 0,
        targetSalesCount: Number(compTargetSales) || 0,
        prizePoolInr: Number(compPrizePool) || 0,
        eligibilityNote: compNote.trim(),
        payoutTimeline: compPayoutTimeline.trim() || undefined,
        approvedForDisplay: compApprovedForDisplay,
        status: 'active',
      });
      setCompTitle('');
      setCompNote('');
      setCompPayoutTimeline('');
      await loadOverview();
      showToast('Monthly performance competition created.');
    } catch (err: any) {
      setError(err?.message || 'Failed to create competition.');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleCompetitionDisplay = async (comp: AmbassadorCompetition) => {
    setBusyId(comp.id);
    try {
      await ambassadorService.updateCompetition(comp.id, {
        approvedForDisplay: comp.approvedForDisplay === false,
      });
      await loadOverview();
      showToast(
        comp.approvedForDisplay === false
          ? 'Competition published to Ambassador Portal.'
          : 'Competition hidden from Ambassador Portal.'
      );
    } catch (err: any) {
      setError(err?.message || 'Failed to update competition visibility.');
    } finally {
      setBusyId(null);
    }
  };

  const handleReviewActivity = async () => {
    if (!activityTarget) return;
    setBusyId(activityTarget.id);
    try {
      const overrideVal =
        activityDecision === 'approved' && activityPointsOverride.trim() !== ''
          ? Math.max(0, Math.floor(Number(activityPointsOverride) || 0))
          : undefined;
      await ambassadorService.reviewActivity(activityTarget.id, {
        decision: activityDecision,
        adminFeedback: activityFeedback.trim() || undefined,
        pointsOverride: overrideVal,
      });
      setActivityTarget(null);
      setActivityFeedback('');
      setActivityPointsOverride('');
      await loadOverview();
      showToast(`Activity marked ${activityDecision.replace('_', ' ')}.`);
    } catch (err: any) {
      setError(err?.message || 'Failed to review activity.');
    } finally {
      setBusyId(null);
    }
  };

  const handleAwardReward = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyId('award');
    try {
      await ambassadorService.awardReward({
        ambassadorDocId: rewardAmbId,
        competitionId: rewardCompId || undefined,
        type: rewardType,
        title: rewardTitle.trim(),
        description: rewardDesc.trim(),
        amountInr: rewardType === 'cash_prize' ? Number(rewardAmount) || 0 : 0,
        resourceUrl: rewardUrl.trim() || undefined,
      });
      setRewardTitle('');
      setRewardDesc('');
      setRewardUrl('');
      await loadOverview();
      showToast('Reward awarded successfully.');
    } catch (err: any) {
      setError(err?.message || 'Failed to award reward.');
    } finally {
      setBusyId(null);
    }
  };

  const handleVerifyReferral = async (
    ref: AmbassadorReferralRecord,
    action: 'verify' | 'flag_fraud',
    reason?: string
  ) => {
    setBusyId(ref.id);
    try {
      await ambassadorService.verifyReferral(ref.id, action, reason);
      setFraudTarget(null);
      setFraudReason('');
      await loadOverview();
      showToast(
        action === 'verify'
          ? 'Referral verified (no cash reward for registrations).'
          : 'Referral flagged for fraud and linked commissions reversed.'
      );
    } catch (err: any) {
      setError(err?.message || 'Failed to update referral.');
    } finally {
      setBusyId(null);
    }
  };

  const handleCertificateAction = async (
    ambassadorDocId: string,
    action: 'issue' | 'revoke',
    reason?: string,
    certificateType?: AmbassadorCertificateType,
    certificateId?: string
  ) => {
    setBusyId(certificateId || ambassadorDocId);
    try {
      const res = await ambassadorService.manageCertificate(
        ambassadorDocId,
        action,
        reason,
        certificateType,
        certificateId
      );
      await loadOverview();
      if (selectedAmbassador && selectedAmbassador.id === ambassadorDocId && res.ambassador) {
        setSelectedAmbassador(res.ambassador);
      }
      showToast(
        action === 'issue'
          ? res.alreadyIssued
            ? `Active certificate already exists (${res.certificate?.certificateId || ''}).`
            : `Issued certificate ${res.certificate?.certificateId || ''}.`
          : 'Ambassador certificate revoked.'
      );
    } catch (err: any) {
      setError(err?.message || 'Certificate action failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleExportCommissionsCsv = () => {
    exportToCsv(
      'virintern-ambassador-commissions',
      [
        'Commission ID',
        'Month',
        'Ambassador ID',
        'Referral Code',
        'Source',
        'Purchase ID',
        'Eligible Purchase (INR)',
        'Commission %',
        'Commission (INR)',
        'Status',
        'Razorpay Payment ID',
        'Reversal Reason',
        'Created At',
      ],
      commissions.map((c) => [
        c.id,
        c.monthKey,
        c.ambassadorId,
        c.referralCode,
        c.purchaseSource,
        c.purchaseId,
        c.purchaseAmountInr,
        c.commissionPercent,
        c.commissionAmountInr,
        c.status,
        c.razorpayPaymentId || '',
        c.reversalReason || '',
        c.createdAt,
      ])
    );
  };

  const handleExportPayoutsCsv = () => {
    exportToCsv(
      'virintern-ambassador-payouts',
      [
        'Withdrawal ID',
        'Ambassador ID',
        'Name',
        'Email',
        'Amount (INR)',
        'Method',
        'Payout Summary',
        'Status',
        'Transaction Ref / UTR',
        'Admin Note',
        'Requested At',
        'Paid At',
      ],
      withdrawals.map((w) => [
        w.id,
        w.ambassadorId,
        w.ambassadorName,
        w.ambassadorEmail,
        w.amountInr,
        w.payoutMethod,
        w.payoutDetailsMasked,
        w.status,
        w.transactionReference || '',
        w.adminNote || '',
        w.createdAt,
        w.paidAt || '',
      ])
    );
  };

  const handleExportAmbassadorsCsv = () => {
    exportToCsv(
      'virintern-student-ambassadors',
      [
        'Ambassador ID',
        'Name',
        'Email',
        'College',
        'Referral Code',
        'Status',
        'Verified Signups',
        'Eligible Sales',
        'Eligible Revenue (INR)',
        'Lifetime Earnings (INR)',
        'Available Balance (INR)',
        'Pending Commission (INR)',
        'Total Withdrawn (INR)',
      ],
      filteredAmbassadors.map((a) => [
        a.ambassadorId,
        a.name,
        a.email,
        a.college,
        a.referralCode,
        a.status,
        a.verifiedRegistrations,
        a.successfulPaidConversions,
        a.totalConversionRevenue,
        a.wallet?.totalLifetimeEarnings ?? a.rewardsEarned,
        a.wallet?.availableBalance ?? 0,
        a.wallet?.pendingCommission ?? 0,
        a.wallet?.totalWithdrawn ?? 0,
      ])
    );
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white rounded-2xl border border-[#E0DFDC] p-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#F0F7FF] border border-sky-200 text-[#0A66C2] flex items-center justify-center shrink-0">
              <Megaphone className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-extrabold text-[#0B1F3A]">
                {draftSettings.programName || 'Student Ambassador Management'}
              </h2>
              <p className="text-xs text-slate-500">
                {draftSettings.cohortName} · {draftSettings.programModel} ({draftSettings.durationMonths} mo) ·{' '}
                {draftSettings.commissionPercent}% commission · Min withdrawal ₹{draftSettings.minWithdrawalInr}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportCommissionsCsv}
              className="px-3 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Commissions CSV
            </button>
            <button
              type="button"
              onClick={handleExportPayoutsCsv}
              className="px-3 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Payouts CSV
            </button>
            <button
              type="button"
              onClick={() => void loadOverview()}
              className="px-3.5 py-2 rounded-lg bg-[#0A66C2] hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {/* Sub-Tabs */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
          {(
            [
              ['overview', 'Overview & Settings'],
              [
                'applications',
                pendingAppsCount > 0 ? `Applications · ${pendingAppsCount} Pending` : `Applications (${applications.length})`,
              ],
              ['ambassadors', `Ambassadors (${ambassadors.length})`],
              [
                'activities',
                pendingActivitiesCount > 0
                  ? `Activities · ${pendingActivitiesCount} Pending`
                  : `Activities (${activities.length})`,
              ],
              ['commissions', `Commissions (${commissions.length})`],
              [
                'withdrawals',
                pendingWdCount > 0 ? `Withdrawals · ${pendingWdCount} Active` : `Withdrawals (${withdrawals.length})`,
              ],
              ['competitions', 'Prizes & Monthly Sales'],
              ['referrals', `Referrals (${referrals.length})`],
              ['certificates', `Certificates (${certificates.length})`],
              ['audit', `Audit Log (${auditLogs.length})`],
            ] as [PanelSubTab, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubTab(id)}
              className={`px-3 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                subTab === id
                  ? 'bg-[#0B1F3A] text-white'
                  : (id === 'applications' && pendingAppsCount > 0) ||
                    (id === 'withdrawals' && pendingWdCount > 0) ||
                    (id === 'activities' && pendingActivitiesCount > 0)
                  ? 'bg-amber-100 text-amber-900 hover:bg-amber-200'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {storageStatus && (!storageStatus.lastSyncOk || storageStatus.mode === 'local_ephemeral') && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-xs text-amber-900 flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
          <div className="space-y-1">
            <p className="font-bold">
              {storageStatus.mode === 'local_ephemeral'
                ? 'Local Storage Mode — Firestore Not Connected'
                : 'Firestore Sync Warning'}
            </p>
            <p className="text-amber-800 break-words">
              {storageStatus.lastSyncError ||
                'Add FIREBASE_SERVICE_ACCOUNT_JSON on the server for full background Firestore sync (admin actions still attempt direct Firestore access with your signed-in admin token).'}
            </p>
            <p className="text-[11px] text-amber-700/90">
              Tip: Ensure updated <span className="font-mono">firestore.rules</span> (including{' '}
              <span className="font-mono">ambassador_verification_public</span>) are deployed to
              Firebase, your signed-in account is an active admin, and{' '}
              <span className="font-mono">FIREBASE_SERVICE_ACCOUNT_JSON</span> is set in production.
            </p>
          </div>
        </div>
      )}
      {error && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm text-rose-700 flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm text-emerald-800 flex items-start gap-2.5">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
          <span>{notice}</span>
        </div>
      )}

      {/* TAB: Overview & Settings */}
      {subTab === 'overview' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5">
            <div className="bg-white rounded-2xl border border-[#E0DFDC] p-4">
              <p className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-[#0A66C2]" />
                Active Ambassadors
              </p>
              <p className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
                {activeAmbassadorsCount}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">{pendingAppsCount} pending apps</p>
            </div>
            <div className="bg-white rounded-2xl border border-[#E0DFDC] p-4">
              <p className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                Eligible Paid Revenue
              </p>
              <p className="text-2xl font-extrabold text-[#0A66C2] mt-1 tabular-nums">
                ₹{Math.round(totalRevenue).toLocaleString('en-IN')}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {commissions.filter((c) => c.status !== 'reversed').length} eligible sales
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-[#E0DFDC] p-4">
              <p className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
                <Gift className="w-3.5 h-3.5 text-amber-600" />
                Commissions Earned
              </p>
              <p className="text-2xl font-extrabold text-emerald-700 mt-1 tabular-nums">
                ₹{Math.round(totalCommissionEarned).toLocaleString('en-IN')}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                ₹{Math.round(totalCommissionPending).toLocaleString('en-IN')} pending hold
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-[#E0DFDC] p-4">
              <p className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
                <Wallet className="w-3.5 h-3.5 text-[#0A66C2]" />
                Total Paid Out
              </p>
              <p className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
                ₹{Math.round(totalPaidOut).toLocaleString('en-IN')}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {pendingWdCount} active withdrawal req(s)
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-[#E0DFDC] p-4 col-span-2 lg:col-span-1">
              <p className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[#0A66C2]" />
                Performance Points
              </p>
              <p className="text-2xl font-extrabold text-[#0B1F3A] mt-1 tabular-nums">
                {totalPerformancePoints.toLocaleString('en-IN')}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {pendingActivitiesCount} pending · {leadAmbassadorsCount} Lead(s)
              </p>
            </div>
          </div>

          <form
            onSubmit={handleSaveSettings}
            className="bg-white rounded-2xl border border-[#E0DFDC] p-6 space-y-6"
          >
            <div className="flex items-center gap-2 font-bold text-[#0B1F3A]">
              <Settings className="w-5 h-5 text-[#0A66C2]" />
              2027 Program Configuration, Points System, Tiers &amp; Payout Policy
            </div>
            <p className="text-xs text-slate-600 bg-sky-50/70 border border-sky-200/80 rounded-xl px-4 py-2.5">
              Policy enforced server-side: verified student registrations earn <strong>₹0</strong> cash
              reward (points &amp; recognition only). Only completed, Razorpay-verified paid Store &amp;
              VTU Store orders earn commission.
            </p>

            {/* Cohort Metadata */}
            <div className="space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Program &amp; Cohort Identity
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <label className="block space-y-1 sm:col-span-2">
                  <span className="text-xs font-semibold text-slate-700">Program Name</span>
                  <input
                    type="text"
                    value={draftSettings.programName || ''}
                    onChange={(e) => setDraftSettings((s) => ({ ...s, programName: e.target.value }))}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-700">Program Model</span>
                  <input
                    type="text"
                    value={draftSettings.programModel || ''}
                    onChange={(e) => setDraftSettings((s) => ({ ...s, programModel: e.target.value }))}
                    placeholder="Hybrid"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-700">Cohort Name</span>
                  <input
                    type="text"
                    value={draftSettings.cohortName || ''}
                    onChange={(e) => setDraftSettings((s) => ({ ...s, cohortName: e.target.value }))}
                    placeholder="January–March 2027"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-700">Start Date</span>
                  <input
                    type="date"
                    value={(draftSettings.cohortStartDate || '').slice(0, 10)}
                    onChange={(e) => setDraftSettings((s) => ({ ...s, cohortStartDate: e.target.value }))}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-700">End Date</span>
                  <input
                    type="date"
                    value={(draftSettings.cohortEndDate || '').slice(0, 10)}
                    onChange={(e) => setDraftSettings((s) => ({ ...s, cohortEndDate: e.target.value }))}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-700">Duration (Months)</span>
                  <input
                    type="number"
                    min={1}
                    max={24}
                    value={draftSettings.durationMonths ?? 3}
                    onChange={(e) =>
                      setDraftSettings((s) => ({ ...s, durationMonths: Math.max(1, Number(e.target.value) || 3) }))
                    }
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </label>
                <label className="block space-y-1 sm:col-span-2">
                  <span className="text-xs font-semibold text-slate-700">Public Program Announcement (optional)</span>
                  <input
                    type="text"
                    value={draftSettings.programAnnouncement || ''}
                    onChange={(e) => setDraftSettings((s) => ({ ...s, programAnnouncement: e.target.value }))}
                    placeholder="e.g. Applications for January–March 2027 close on Dec 28."
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </label>
                <label className="block space-y-1 sm:col-span-3">
                  <span className="text-xs font-semibold text-slate-700">Incentive &amp; Competition Eligibility Note</span>
                  <input
                    type="text"
                    value={draftSettings.incentiveEligibilityNote || ''}
                    onChange={(e) => setDraftSettings((s) => ({ ...s, incentiveEligibilityNote: e.target.value }))}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-700">Appointment Letter Signatory Name</span>
                  <input
                    type="text"
                    value={draftSettings.authorizedSignatoryName || ''}
                    onChange={(e) => setDraftSettings((s) => ({ ...s, authorizedSignatoryName: e.target.value }))}
                    placeholder="Preetham B R"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-700">Signatory Title</span>
                  <input
                    type="text"
                    value={draftSettings.authorizedSignatoryTitle || ''}
                    onChange={(e) => setDraftSettings((s) => ({ ...s, authorizedSignatoryTitle: e.target.value }))}
                    placeholder="CEO & Founder, VirIntern"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-700">Optional Signature Note</span>
                  <input
                    type="text"
                    value={draftSettings.authorizedSignatoryNote || ''}
                    onChange={(e) => setDraftSettings((s) => ({ ...s, authorizedSignatoryNote: e.target.value }))}
                    placeholder="Leave blank for clean signature line"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </label>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-4 cursor-pointer">
                <div>
                  <p className="text-sm font-bold text-slate-900">Accepting Applications</p>
                  <p className="text-xs text-slate-500">Allow new ambassador applications.</p>
                </div>
                <input
                  type="checkbox"
                  checked={draftSettings.programOpen}
                  onChange={(e) => setDraftSettings((s) => ({ ...s, programOpen: e.target.checked }))}
                  className="w-5 h-5 accent-[#0A66C2]"
                />
              </label>

              <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-4 cursor-pointer">
                <div>
                  <p className="text-sm font-bold text-slate-900">Public Leaderboard</p>
                  <p className="text-xs text-slate-500">Show points &amp; sales rankings publicly.</p>
                </div>
                <input
                  type="checkbox"
                  checked={draftSettings.leaderboardPublic}
                  onChange={(e) =>
                    setDraftSettings((s) => ({ ...s, leaderboardPublic: e.target.checked }))
                  }
                  className="w-5 h-5 accent-[#0A66C2]"
                />
              </label>
            </div>

            {/* Commission & Payout */}
            <div className="space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Commission, Withdrawal &amp; Legacy Milestone Rules
              </h4>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-700">Purchase Commission (%)</span>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    step="0.5"
                    value={draftSettings.commissionPercent}
                    onChange={(e) =>
                      setDraftSettings((s) => ({
                        ...s,
                        commissionPercent: Number(e.target.value) || 0,
                      }))
                    }
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-700">Min Withdrawal (₹)</span>
                  <input
                    type="number"
                    min={1}
                    value={draftSettings.minWithdrawalInr}
                    onChange={(e) =>
                      setDraftSettings((s) => ({
                        ...s,
                        minWithdrawalInr: Math.max(1, Number(e.target.value) || 500),
                      }))
                    }
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-700">Commission Hold (Days)</span>
                  <input
                    type="number"
                    min={0}
                    max={90}
                    value={draftSettings.commissionHoldDays}
                    onChange={(e) =>
                      setDraftSettings((s) => ({
                        ...s,
                        commissionHoldDays: Math.max(0, Number(e.target.value) || 0),
                      }))
                    }
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-700">Certificate Threshold</span>
                  <input
                    type="number"
                    min={1}
                    value={draftSettings.certificateThreshold}
                    onChange={(e) =>
                      setDraftSettings((s) => ({
                        ...s,
                        certificateThreshold: Number(e.target.value) || 1,
                      }))
                    }
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-700">Bronze Tier (Signups)</span>
                  <input
                    type="number"
                    min={1}
                    value={draftSettings.minVerifiedBronze}
                    onChange={(e) =>
                      setDraftSettings((s) => ({ ...s, minVerifiedBronze: Number(e.target.value) || 1 }))
                    }
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-700">Silver Tier (Signups)</span>
                  <input
                    type="number"
                    min={1}
                    value={draftSettings.minVerifiedSilver}
                    onChange={(e) =>
                      setDraftSettings((s) => ({ ...s, minVerifiedSilver: Number(e.target.value) || 1 }))
                    }
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-700">Gold Tier (Signups)</span>
                  <input
                    type="number"
                    min={1}
                    value={draftSettings.minVerifiedGold}
                    onChange={(e) =>
                      setDraftSettings((s) => ({ ...s, minVerifiedGold: Number(e.target.value) || 1 }))
                    }
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-700">Platinum Tier (Signups)</span>
                  <input
                    type="number"
                    min={1}
                    value={draftSettings.minVerifiedPlatinum}
                    onChange={(e) =>
                      setDraftSettings((s) => ({
                        ...s,
                        minVerifiedPlatinum: Number(e.target.value) || 1,
                      }))
                    }
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </label>
              </div>
            </div>

            {/* 2027 Performance Points & Recognition Tiers */}
            <div className="space-y-3 pt-2 border-t border-slate-100">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Performance Point Rules (Non-Cash)
              </h4>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-slate-700">Verified Reg</span>
                  <input
                    type="number"
                    min={0}
                    value={draftSettings.pointsVerifiedRegistration ?? 5}
                    onChange={(e) =>
                      setDraftSettings((s) => ({ ...s, pointsVerifiedRegistration: Math.max(0, Number(e.target.value) || 0) }))
                    }
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-slate-700">Profile Done</span>
                  <input
                    type="number"
                    min={0}
                    value={draftSettings.pointsProfileComplete ?? 5}
                    onChange={(e) =>
                      setDraftSettings((s) => ({ ...s, pointsProfileComplete: Math.max(0, Number(e.target.value) || 0) }))
                    }
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-slate-700">Project Done</span>
                  <input
                    type="number"
                    min={0}
                    value={draftSettings.pointsEligibleProject ?? 10}
                    onChange={(e) =>
                      setDraftSettings((s) => ({ ...s, pointsEligibleProject: Math.max(0, Number(e.target.value) || 0) }))
                    }
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-slate-700">Awareness Act.</span>
                  <input
                    type="number"
                    min={0}
                    value={draftSettings.pointsAwarenessActivity ?? 15}
                    onChange={(e) =>
                      setDraftSettings((s) => ({ ...s, pointsAwarenessActivity: Math.max(0, Number(e.target.value) || 0) }))
                    }
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-slate-700">Campus Event</span>
                  <input
                    type="number"
                    min={0}
                    value={draftSettings.pointsCampusEvent ?? 20}
                    onChange={(e) =>
                      setDraftSettings((s) => ({ ...s, pointsCampusEvent: Math.max(0, Number(e.target.value) || 0) }))
                    }
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-slate-700">Quality Feedback</span>
                  <input
                    type="number"
                    min={0}
                    value={draftSettings.pointsQualityFeedback ?? 10}
                    onChange={(e) =>
                      setDraftSettings((s) => ({ ...s, pointsQualityFeedback: Math.max(0, Number(e.target.value) || 0) }))
                    }
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </label>
              </div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 pt-2">
                Recognition Tier &amp; 3-Month Completion Thresholds
              </h4>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-slate-700">Active (Pts)</span>
                  <input
                    type="number"
                    min={0}
                    value={draftSettings.tierActiveMinPoints ?? 20}
                    onChange={(e) =>
                      setDraftSettings((s) => ({ ...s, tierActiveMinPoints: Math.max(0, Number(e.target.value) || 0) }))
                    }
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-slate-700">Outstanding (Pts)</span>
                  <input
                    type="number"
                    min={0}
                    value={draftSettings.tierOutstandingMinPoints ?? 75}
                    onChange={(e) =>
                      setDraftSettings((s) => ({ ...s, tierOutstandingMinPoints: Math.max(0, Number(e.target.value) || 0) }))
                    }
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-slate-700">Star (Pts)</span>
                  <input
                    type="number"
                    min={0}
                    value={draftSettings.tierStarMinPoints ?? 150}
                    onChange={(e) =>
                      setDraftSettings((s) => ({ ...s, tierStarMinPoints: Math.max(0, Number(e.target.value) || 0) }))
                    }
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-slate-700">Completion (Pts)</span>
                  <input
                    type="number"
                    min={0}
                    value={draftSettings.completionMinPoints ?? 60}
                    onChange={(e) =>
                      setDraftSettings((s) => ({ ...s, completionMinPoints: Math.max(0, Number(e.target.value) || 0) }))
                    }
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-slate-700">Completion (Acts)</span>
                  <input
                    type="number"
                    min={0}
                    value={draftSettings.completionMinActivities ?? 2}
                    onChange={(e) =>
                      setDraftSettings((s) => ({ ...s, completionMinActivities: Math.max(0, Number(e.target.value) || 0) }))
                    }
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </label>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={busyId === 'settings'}
                className="px-5 py-2.5 rounded-lg bg-[#0A66C2] hover:bg-blue-700 disabled:bg-slate-400 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Save className="w-4 h-4" />
                {busyId === 'settings' ? 'Saving...' : 'Save Program Settings'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* TAB: Purchase-Wise Commissions */}
      {subTab === 'commissions' && (
        <div className="bg-white rounded-2xl border border-[#E0DFDC] overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <select
              value={commStatusFilter}
              onChange={(e) => setCommStatusFilter(e.target.value)}
              className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700"
            >
              <option value="all">All statuses</option>
              <option value="pending">Pending Hold</option>
              <option value="available">Available</option>
              <option value="reversed">Reversed</option>
            </select>
            <button
              type="button"
              onClick={handleExportCommissionsCsv}
              className="px-3 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export Commissions CSV
            </button>
          </div>
          {filteredCommissions.length === 0 ? (
            <p className="p-8 text-center text-sm text-slate-500">No purchase commission records yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-100">
                  <tr>
                    <th className="px-4 py-3">Order / Month</th>
                    <th className="px-4 py-3">Ambassador</th>
                    <th className="px-4 py-3">Calculation</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredCommissions.map((c) => (
                    <tr key={c.id}>
                      <td className="px-4 py-3 font-mono">
                        <p className="font-bold text-slate-800">{c.purchaseId}</p>
                        <p className="text-[11px] text-slate-500 uppercase">
                          {c.purchaseSource} · {c.monthKey}
                        </p>
                      </td>
                      <td className="px-4 py-3 font-mono">
                        <p className="font-bold text-[#0A66C2]">{c.referralCode}</p>
                        <p className="text-[11px] text-slate-500">{c.ambassadorId}</p>
                      </td>
                      <td className="px-4 py-3 font-mono">
                        ₹{c.purchaseAmountInr} × {c.commissionPercent}% ={' '}
                        <strong>₹{c.commissionAmountInr}</strong>
                        {c.reversalReason && (
                          <p className="font-sans text-[11px] text-rose-600">{c.reversalReason}</p>
                        )}
                      </td>
                      <td
                        className={`px-4 py-3 font-bold uppercase ${
                          c.status === 'available'
                            ? 'text-emerald-700'
                            : c.status === 'pending'
                            ? 'text-amber-700'
                            : 'text-rose-700'
                        }`}
                      >
                        {c.status}
                      </td>
                      <td className="px-4 py-3 text-right space-x-1.5 whitespace-nowrap">
                        {c.status === 'pending' && (
                          <button
                            type="button"
                            disabled={busyId === c.id}
                            onClick={() => void handleCommissionAction(c.id, 'release')}
                            className="px-2.5 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 font-semibold cursor-pointer"
                          >
                            Release
                          </button>
                        )}
                        {c.status === 'available' && (
                          <button
                            type="button"
                            disabled={busyId === c.id}
                            onClick={() => void handleCommissionAction(c.id, 'hold')}
                            className="px-2.5 py-1.5 rounded-lg bg-amber-50 text-amber-800 hover:bg-amber-100 font-semibold cursor-pointer"
                          >
                            Hold
                          </button>
                        )}
                        {c.status !== 'reversed' && (
                          <button
                            type="button"
                            disabled={busyId === c.id}
                            onClick={() => {
                              setReverseTarget(c);
                              setReverseReason('');
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-rose-50 text-rose-700 hover:bg-rose-100 font-semibold cursor-pointer"
                          >
                            Reverse
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB: Withdrawals */}
      {subTab === 'withdrawals' && (
        <div className="bg-white rounded-2xl border border-[#E0DFDC] overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <select
              value={wdStatusFilter}
              onChange={(e) => setWdStatusFilter(e.target.value)}
              className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700"
            >
              <option value="all">All statuses</option>
              <option value="pending">Pending</option>
              <option value="approved">Approved</option>
              <option value="paid">Paid</option>
              <option value="rejected">Rejected</option>
            </select>
            <button
              type="button"
              onClick={handleExportPayoutsCsv}
              className="px-3 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export Payouts CSV
            </button>
          </div>
          {filteredWithdrawals.length === 0 ? (
            <p className="p-8 text-center text-sm text-slate-500">No withdrawal requests yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-100">
                  <tr>
                    <th className="px-4 py-3">Ambassador</th>
                    <th className="px-4 py-3">Payout Details (Admin Only)</th>
                    <th className="px-4 py-3 text-right">Amount</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredWithdrawals.map((w) => (
                    <tr key={w.id}>
                      <td className="px-4 py-3">
                        <p className="font-bold text-slate-900">{w.ambassadorName}</p>
                        <p className="text-[11px] font-mono text-slate-500">{w.ambassadorId}</p>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-slate-700">
                        {w.payoutMethod === 'upi' ? (
                          <span>UPI: {w.upiId || w.payoutDetailsMasked}</span>
                        ) : (
                          <div>
                            <p>
                              {w.bankAccountHolder} · {w.bankName}
                            </p>
                            <p>
                              A/C: {w.bankAccountNumber || '—'} · IFSC: {w.bankIfsc || '—'}
                            </p>
                          </div>
                        )}
                        {w.transactionReference && (
                          <p className="text-emerald-700 font-bold mt-0.5">
                            UTR: {w.transactionReference}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-extrabold text-slate-900 tabular-nums">
                        ₹{w.amountInr.toLocaleString('en-IN')}
                      </td>
                      <td
                        className={`px-4 py-3 font-bold uppercase ${
                          w.status === 'paid'
                            ? 'text-emerald-700'
                            : w.status === 'approved'
                            ? 'text-sky-700'
                            : w.status === 'rejected'
                            ? 'text-rose-700'
                            : 'text-amber-700'
                        }`}
                      >
                        {w.status}
                      </td>
                      <td className="px-4 py-3 text-right space-x-1.5 whitespace-nowrap">
                        {w.status === 'pending' && (
                          <button
                            type="button"
                            disabled={busyId === w.id}
                            onClick={() => void handleWithdrawalAction(w.id, 'approve')}
                            className="px-2.5 py-1.5 rounded-lg bg-sky-50 text-sky-700 hover:bg-sky-100 font-semibold cursor-pointer"
                          >
                            Approve
                          </button>
                        )}
                        {(w.status === 'pending' || w.status === 'approved') && (
                          <>
                            <button
                              type="button"
                              disabled={busyId === w.id}
                              onClick={() => {
                                setPayTarget(w);
                                setPayRef('');
                                setPayNote('');
                              }}
                              className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 font-semibold cursor-pointer"
                            >
                              Mark Paid
                            </button>
                            <button
                              type="button"
                              disabled={busyId === w.id}
                              onClick={() => {
                                setRejectWdTarget(w);
                                setRejectWdNote('');
                              }}
                              className="px-2.5 py-1.5 rounded-lg bg-rose-50 text-rose-700 hover:bg-rose-100 font-semibold cursor-pointer"
                            >
                              Reject
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB: Competitions, Monthly Sales & Rewards */}
      {subTab === 'competitions' && (
        <div className="space-y-5">
          {/* Monthly Sales */}
          <div className="bg-white rounded-2xl border border-[#E0DFDC] overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100">
              <h3 className="text-sm font-bold text-slate-900">Monthly Ambassador Sales Tracker</h3>
            </div>
            {monthlySales.length === 0 ? (
              <p className="p-6 text-center text-xs text-slate-500">No monthly sales recorded yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-100">
                    <tr>
                      <th className="px-4 py-3">Month</th>
                      <th className="px-4 py-3">Ambassador</th>
                      <th className="px-4 py-3">College</th>
                      <th className="px-4 py-3 text-right">Verified Sales</th>
                      <th className="px-4 py-3 text-right">Revenue</th>
                      <th className="px-4 py-3 text-right">Commission</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {monthlySales.map((m) => (
                      <tr key={`${m.monthKey}-${m.ambassadorDocId}`}>
                        <td className="px-4 py-2.5 font-mono font-semibold">{m.monthKey}</td>
                        <td className="px-4 py-2.5 font-bold text-slate-900">{m.ambassadorName}</td>
                        <td className="px-4 py-2.5 text-slate-600">{m.college}</td>
                        <td className="px-4 py-2.5 text-right font-bold tabular-nums">{m.salesCount}</td>
                        <td className="px-4 py-2.5 text-right font-bold text-[#0A66C2] tabular-nums">
                          ₹{m.revenueInr.toLocaleString('en-IN')}
                        </td>
                        <td className="px-4 py-2.5 text-right font-bold text-emerald-700 tabular-nums">
                          ₹{m.commissionInr.toLocaleString('en-IN')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Create Monthly Competition */}
            <form
              onSubmit={handleCreateCompetition}
              className="bg-white rounded-2xl border border-[#E0DFDC] p-5 space-y-4"
            >
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Trophy className="w-4 h-4 text-amber-500" />
                Create Monthly Cash Prize Competition
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  value={compTitle}
                  onChange={(e) => setCompTitle(e.target.value)}
                  placeholder="Title (e.g. January Top Seller Challenge)"
                  className="sm:col-span-2 rounded-lg border border-slate-200 px-3 py-2 text-xs"
                />
                <label className="space-y-1 text-xs">
                  <span className="font-semibold text-slate-600">Month (YYYY-MM)</span>
                  <input
                    type="text"
                    required
                    value={compMonth}
                    onChange={(e) => setCompMonth(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-semibold text-slate-600">Prize Pool (₹)</span>
                  <input
                    type="number"
                    min={0}
                    value={compPrizePool}
                    onChange={(e) => setCompPrizePool(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-semibold text-slate-600">Revenue Target (₹)</span>
                  <input
                    type="number"
                    min={0}
                    value={compTargetRev}
                    onChange={(e) => setCompTargetRev(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-semibold text-slate-600">Sales Count Target</span>
                  <input
                    type="number"
                    min={0}
                    value={compTargetSales}
                    onChange={(e) => setCompTargetSales(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2"
                  />
                </label>
              </div>
              <input
                type="text"
                value={compPayoutTimeline}
                onChange={(e) => setCompPayoutTimeline(e.target.value)}
                placeholder="Payout timeline (e.g. Disbursed within 7 business days after month-end verification)"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
              />
              <textarea
                rows={2}
                value={compNote}
                onChange={(e) => setCompNote(e.target.value)}
                placeholder="Eligibility rules (e.g. verified paid orders only, zero refunds)"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
              />
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={compApprovedForDisplay}
                  onChange={(e) => setCompApprovedForDisplay(e.target.checked)}
                  className="w-4 h-4 accent-[#0A66C2]"
                />
                Approved &amp; published for display in Ambassador Portal
              </label>
              <button
                type="submit"
                disabled={busyId === 'comp'}
                className="px-4 py-2 rounded-lg bg-[#0A66C2] hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
              >
                Create Competition
              </button>

              {competitions.length > 0 && (
                <div className="pt-3 border-t border-slate-100 space-y-2">
                  {competitions.map((c) => (
                    <div key={c.id} className="rounded-lg bg-slate-50 p-3 text-xs flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-bold text-slate-900">{c.title}</p>
                        <p className="text-slate-600">
                          {c.monthKey} · Pool ₹{c.prizePoolInr} · Target ₹{c.targetRevenueInr} / {c.targetSalesCount} sales
                        </p>
                        {c.payoutTimeline && (
                          <p className="text-[11px] text-slate-500 mt-0.5">Payout: {c.payoutTimeline}</p>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={busyId === c.id}
                          onClick={() => void handleToggleCompetitionDisplay(c)}
                          className={`px-2 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                            c.approvedForDisplay === false
                              ? 'bg-slate-200 text-slate-700'
                              : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {c.approvedForDisplay === false ? 'Hidden' : 'Published'}
                        </button>
                        <span className="font-bold uppercase text-[#0A66C2]">{c.status}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </form>

            {/* Award Cash Prize / Free Ebook / Digital Reward */}
            <form
              onSubmit={handleAwardReward}
              className="bg-white rounded-2xl border border-[#E0DFDC] p-5 space-y-4"
            >
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-emerald-600" />
                Award Cash Prize, Free Ebook or Digital Reward
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1 text-xs">
                  <span className="font-semibold text-slate-600">Ambassador</span>
                  <select
                    required
                    value={rewardAmbId}
                    onChange={(e) => setRewardAmbId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2"
                  >
                    <option value="">Select ambassador...</option>
                    {ambassadors.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({a.ambassadorId})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-semibold text-slate-600">Reward Type</span>
                  <select
                    value={rewardType}
                    onChange={(e) => setRewardType(e.target.value as AmbassadorRewardType)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2"
                  >
                    <option value="cash_prize">Cash Prize (Credits Wallet)</option>
                    <option value="free_ebook">Free Ebook</option>
                    <option value="digital_reward">Digital Reward / Kit</option>
                    <option value="certificate_bonus">Certificate Bonus</option>
                  </select>
                </label>
                <input
                  type="text"
                  required
                  value={rewardTitle}
                  onChange={(e) => setRewardTitle(e.target.value)}
                  placeholder="Reward title (e.g. Top Seller Prize / Free DSA Ebook)"
                  className="sm:col-span-2 rounded-lg border border-slate-200 px-3 py-2 text-xs"
                />
                {rewardType === 'cash_prize' && (
                  <label className="space-y-1 text-xs">
                    <span className="font-semibold text-slate-600">Cash Amount (₹)</span>
                    <input
                      type="number"
                      min={1}
                      required
                      value={rewardAmount}
                      onChange={(e) => setRewardAmount(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 px-3 py-2"
                    />
                  </label>
                )}
                {competitions.length > 0 && (
                  <label className="space-y-1 text-xs">
                    <span className="font-semibold text-slate-600">Link Competition (optional)</span>
                    <select
                      value={rewardCompId}
                      onChange={(e) => setRewardCompId(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 px-3 py-2"
                    >
                      <option value="">None</option>
                      {competitions.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.title}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {rewardType !== 'cash_prize' && (
                  <input
                    type="url"
                    value={rewardUrl}
                    onChange={(e) => setRewardUrl(e.target.value)}
                    placeholder="Optional download / resource link (https://...)"
                    className="sm:col-span-2 rounded-lg border border-slate-200 px-3 py-2 text-xs"
                  />
                )}
              </div>
              <textarea
                rows={2}
                value={rewardDesc}
                onChange={(e) => setRewardDesc(e.target.value)}
                placeholder="Notes or reason for award"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
              />
              <button
                type="submit"
                disabled={busyId === 'award' || !rewardAmbId}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-400 text-white text-xs font-bold cursor-pointer"
              >
                Award Reward
              </button>

              {rewards.length > 0 && (
                <div className="pt-3 border-t border-slate-100 space-y-2 max-h-48 overflow-y-auto">
                  {rewards.map((rw) => (
                    <div key={rw.id} className="rounded-lg bg-slate-50 p-2.5 text-xs flex justify-between gap-2">
                      <div>
                        <p className="font-bold text-slate-900">{rw.title}</p>
                        <p className="text-slate-500">{rw.ambassadorName}</p>
                      </div>
                      <span className="font-bold text-emerald-700">
                        {rw.type === 'cash_prize' ? `₹${rw.amountInr}` : rw.type.replace('_', ' ')}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </form>
          </div>
        </div>
      )}

      {/* TAB: Applications */}
      {subTab === 'applications' && (
        <div className="bg-white rounded-2xl border border-[#E0DFDC] overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={appCollegeQuery}
                onChange={(e) => setAppCollegeQuery(e.target.value)}
                placeholder="Search by student, email, college..."
                className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 text-xs"
              />
            </div>
            <select
              value={appStatusFilter}
              onChange={(e) => setAppStatusFilter(e.target.value)}
              className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700"
            >
              <option value="all">All statuses</option>
              <option value="pending">Pending</option>
              <option value="approved">Approved</option>
              <option value="rejected">Rejected</option>
            </select>
          </div>
          {filteredApplications.length === 0 ? (
            <p className="p-8 text-center text-sm text-slate-500">No applications match your filter.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {filteredApplications.map((app) => {
                const safeLinkedin = getSafeExternalHref(app.linkedinUrl);
                return (
                  <div key={app.id} className="p-5 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-extrabold text-slate-900">{app.fullName}</h3>
                          <span
                            className={`text-[11px] font-bold uppercase ${
                              app.status === 'approved'
                                ? 'text-emerald-700'
                                : app.status === 'rejected'
                                ? 'text-rose-700'
                                : 'text-amber-700'
                            }`}
                          >
                            {app.status}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 mt-0.5">
                          {app.email} · {app.phone}
                        </p>
                        <p className="text-xs text-slate-700 font-medium mt-0.5">
                          {app.college} · {app.university} · {app.department} ({app.yearSemester})
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {safeLinkedin && (
                          <a
                            href={safeLinkedin}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-3 py-1.5 rounded-lg border border-sky-200 text-xs font-semibold text-[#0A66C2] hover:bg-sky-50 inline-flex items-center gap-1"
                          >
                            LinkedIn
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                        {app.status === 'pending' && (
                          <>
                            <button
                              type="button"
                              onClick={() => openReviewModal(app, 'approve')}
                              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Approve
                            </button>
                            <button
                              type="button"
                              onClick={() => openReviewModal(app, 'reject')}
                              className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              Reject
                            </button>
                          </>
                        )}
                        {app.status === 'approved' && (
                          <button
                            type="button"
                            onClick={() => {
                              const linkedAmb =
                                ambassadors.find((a) => a.applicationId === app.id) ||
                                ambassadors.find(
                                  (a) =>
                                    (app.applicantUid && a.userId === app.applicantUid) ||
                                    a.email.toLowerCase() === app.email.toLowerCase() ||
                                    (app.assignedAmbassadorId &&
                                      a.ambassadorId === app.assignedAmbassadorId)
                                );
                              if (linkedAmb) {
                                setSelectedAmbassador(linkedAmb);
                              } else {
                                setError(
                                  `Could not locate ambassador profile for ${app.fullName}. Click Refresh and try again.`
                                );
                              }
                            }}
                            className="px-3 py-1.5 rounded-lg border border-sky-200 bg-[#F0F7FF] text-xs font-semibold text-[#0A66C2] hover:bg-sky-100 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Manage Ambassador
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200/70 rounded-xl p-3">
                      {app.motivation}
                    </p>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500 font-mono">
                      <span>App ID: {app.id}</span>
                      <span>Applied: {new Date(app.createdAt).toLocaleDateString('en-IN')}</span>
                      {app.assignedAmbassadorId && (
                        <span className="text-[#0A66C2] font-semibold">
                          Ambassador ID: {app.assignedAmbassadorId}
                        </span>
                      )}
                      {app.assignedReferralCode && (
                        <span className="text-emerald-700 font-semibold">
                          Code: {app.assignedReferralCode}
                        </span>
                      )}
                      {app.adminNote && (
                        <span className="font-sans text-slate-600">
                          Note: <strong>{app.adminNote}</strong>
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB: Ambassadors */}
      {subTab === 'ambassadors' && (
        <div className="bg-white rounded-2xl border border-[#E0DFDC] overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={ambCollegeQuery}
                onChange={(e) => setAmbCollegeQuery(e.target.value)}
                placeholder="Filter by college, name, Ambassador ID, code..."
                className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 text-xs"
              />
            </div>
            <select
              value={ambStatusFilter}
              onChange={(e) => setAmbStatusFilter(e.target.value)}
              className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700"
            >
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
            </select>
            <button
              type="button"
              onClick={handleExportAmbassadorsCsv}
              className="px-3 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export Ambassadors CSV
            </button>
          </div>
          {filteredAmbassadors.length === 0 ? (
            <p className="p-8 text-center text-sm text-slate-500">No ambassadors match your filter.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-100">
                  <tr>
                    <th className="px-4 py-3">Ambassador</th>
                    <th className="px-4 py-3">ID / Approval Date</th>
                    <th className="px-4 py-3">Documents &amp; QR Verification</th>
                    <th className="px-4 py-3 text-right">Refs / Pts</th>
                    <th className="px-4 py-3 text-right">Wallet / Sales</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredAmbassadors.map((amb) => {
                    const tierMeta =
                      RECOGNITION_TIER_META[amb.recognitionTier || 'member'] || RECOGNITION_TIER_META.member;
                    const joinStr = formatDocumentDisplayDate(amb.joiningDate || amb.programStartDate || amb.createdAt);
                    const endStr = formatDocumentDisplayDate(amb.programEndDate || draftSettings.cohortEndDate);
                    const isLead = amb.designation === 'Lead Campus Ambassador';
                    const docs = getDocsForAmb(amb.id);
                    const verStatus = computeIdVerificationStatus(amb, docs.idCard);
                    const verLabel = verStatus === 'VALID' ? 'VERIFIED' : verStatus;
                    const letterStatus = docs.letter ? docs.letter.status.toUpperCase() : 'MISSING';
                    const qrStatus = docs.idCard
                      ? docs.idCard.status === 'active'
                        ? 'ACTIVE'
                        : docs.idCard.status.toUpperCase()
                      : 'MISSING';
                    return (
                      <tr key={amb.id} className="hover:bg-sky-50/30">
                        <td className="px-4 py-3">
                          <p className="font-bold text-slate-900">{amb.name}</p>
                          <p className="text-[11px] text-slate-500">
                            {amb.college} · {amb.cohortName || draftSettings.cohortName}
                          </p>
                          <span className={`inline-block text-[10px] font-bold mt-0.5 ${tierMeta.textClass}`}>
                            {tierMeta.shortLabel}
                            {isLead ? ' · Lead Ambassador' : ''}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-mono">
                          <p className="font-bold text-[#0A66C2]">{amb.ambassadorId}</p>
                          <p className="text-[11px] text-slate-500">{amb.referralCode}</p>
                          <p className="text-[10px] text-slate-400 font-sans mt-0.5">
                            Approved: {joinStr}
                          </p>
                          <p className="text-[10px] text-slate-400 font-sans">
                            Valid until: {endStr}
                          </p>
                        </td>
                        <td className="px-4 py-3 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold">
                            <span
                              className={`px-1.5 py-0.5 rounded uppercase ${
                                verStatus === 'VALID'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : verStatus === 'REVOKED'
                                  ? 'bg-red-100 text-red-800'
                                  : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              Verify: {verLabel}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded uppercase ${
                                qrStatus === 'ACTIVE'
                                  ? 'bg-sky-100 text-sky-800'
                                  : qrStatus === 'REVOKED'
                                  ? 'bg-red-50 text-red-700'
                                  : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              QR: {qrStatus}
                            </span>
                          </div>
                          <p className="text-[10px] text-slate-500 font-semibold">
                            Letter:{' '}
                            <span
                              className={
                                letterStatus === 'ACTIVE'
                                  ? 'text-emerald-700'
                                  : letterStatus === 'REVOKED'
                                  ? 'text-red-700'
                                  : 'text-amber-700'
                              }
                            >
                              {letterStatus}
                            </span>
                          </p>
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          <p className="font-extrabold text-[#0B1F3A]">
                            {amb.performancePoints || 0} pts
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {amb.verifiedRegistrations} reg · {amb.verifiedActivitiesCount || 0} acts
                          </p>
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          <p className="font-bold text-emerald-700">
                            ₹{Math.round(amb.wallet?.availableBalance ?? 0).toLocaleString('en-IN')}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {amb.successfulPaidConversions} sales (₹{Math.round(amb.totalConversionRevenue || 0).toLocaleString('en-IN')})
                          </p>
                        </td>
                        <td
                          className={`px-4 py-3 font-bold uppercase ${
                            amb.status === 'active' ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {verStatus === 'REVOKED' ? 'REVOKED' : amb.status}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex flex-wrap justify-end gap-1">
                            {docs.letter ? (
                              <button
                                type="button"
                                onClick={() => setPreviewLetter(docs.letter)}
                                title="View / Download Joining Letter"
                                className="px-2 py-1.5 rounded-lg border border-slate-200 text-[#0B1F3A] hover:bg-slate-50 font-semibold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <FileText className="w-3 h-3 text-[#0A66C2]" />
                                Letter
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={busyId === amb.id}
                                onClick={() => void handleQuickRegenerateDocs(amb)}
                                title="Generate Letter & ID Card"
                                className="px-2 py-1.5 rounded-lg border border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100 font-semibold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <RefreshCw className="w-3 h-3" />
                                Generate
                              </button>
                            )}
                            {docs.idCard && (
                              <button
                                type="button"
                                onClick={() => setPreviewIdCard(docs.idCard)}
                                title="View / Download CR80 ID Card & QR"
                                className="px-2 py-1.5 rounded-lg border border-slate-200 text-[#0B1F3A] hover:bg-slate-50 font-semibold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <IdCard className="w-3 h-3 text-[#C9A227]" />
                                ID
                              </button>
                            )}
                            <a
                              href={`/verify-ambassador/${encodeURIComponent(amb.ambassadorId)}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="Open Public Verification Page"
                              className="px-2 py-1.5 rounded-lg border border-[#BFDBFE] bg-[#F0F7FF] text-[#0A66C2] hover:bg-sky-100 font-semibold inline-flex items-center gap-1"
                            >
                              <ExternalLink className="w-3 h-3" />
                              Verify
                            </a>
                            <button
                              type="button"
                              onClick={() => setSelectedAmbassador(amb)}
                              className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Eye className="w-3 h-3" />
                              Manage
                            </button>
                            {amb.status === 'active' && verStatus !== 'REVOKED' ? (
                              <button
                                type="button"
                                disabled={busyId === amb.id}
                                onClick={() => {
                                  setRevokeTarget(amb);
                                  setRevokeReason('');
                                }}
                                className="px-2 py-1.5 rounded-lg bg-red-50 text-red-700 hover:bg-red-100 font-semibold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <ShieldAlert className="w-3 h-3" />
                                Revoke
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={busyId === amb.id}
                                onClick={() => void handleToggleAmbassadorStatus(amb)}
                                className="px-2 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 font-semibold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Ban className="w-3 h-3" />
                                Reactivate
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB: Campus Activities Review */}
      {subTab === 'activities' && (
        <div className="bg-white rounded-2xl border border-[#E0DFDC] overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-sm font-bold text-[#0B1F3A]">
              <ClipboardCheck className="w-4 h-4 text-[#0A66C2]" />
              Campus Activity Submissions &amp; Verification
            </div>
            <select
              value={activityStatusFilter}
              onChange={(e) => setActivityStatusFilter(e.target.value)}
              className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700"
            >
              <option value="all">All statuses</option>
              <option value="pending_review">Pending Review</option>
              <option value="approved">Approved</option>
              <option value="needs_info">Needs Info</option>
              <option value="rejected">Rejected</option>
            </select>
          </div>
          {filteredActivities.length === 0 ? (
            <p className="p-8 text-center text-sm text-slate-500">
              No ambassador activity submissions match this filter.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-100">
                  <tr>
                    <th className="px-4 py-3">Ambassador</th>
                    <th className="px-4 py-3">Activity</th>
                    <th className="px-4 py-3">Date / Reach</th>
                    <th className="px-4 py-3">Evidence</th>
                    <th className="px-4 py-3">Status / Points</th>
                    <th className="px-4 py-3 text-right">Review</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredActivities.map((act) => {
                    const safeUrl = act.evidenceUrl ? getSafeExternalHref(act.evidenceUrl) : null;
                    const typeMeta = ACTIVITY_TYPE_META[act.type];
                    return (
                      <tr key={act.id} className="hover:bg-sky-50/30 align-top">
                        <td className="px-4 py-3">
                          <p className="font-bold text-slate-900">{act.ambassadorName}</p>
                          <p className="text-[11px] font-mono text-slate-500">{act.ambassadorId}</p>
                        </td>
                        <td className="px-4 py-3 max-w-xs">
                          <p className="font-bold text-slate-900">{act.title}</p>
                          <p className="text-[11px] text-[#0A66C2] font-semibold">
                            {typeMeta?.shortLabel || act.type}
                          </p>
                          <p className="text-[11px] text-slate-600 mt-1 line-clamp-2">
                            {act.description}
                          </p>
                          {act.adminFeedback && (
                            <p className="text-[11px] text-slate-500 italic mt-1">
                              Feedback: {act.adminFeedback}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <p className="font-semibold text-slate-800">{act.activityDate}</p>
                          <p className="text-[11px] text-slate-500">
                            {act.studentsReached || 0} reached
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          {safeUrl ? (
                            <a
                              href={safeUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[#0A66C2] font-semibold hover:underline"
                            >
                              Open <ExternalLink className="w-3 h-3" />
                            </a>
                          ) : (
                            <span className="text-slate-400">None</span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`font-bold uppercase ${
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
                          </span>
                          <p className="text-[11px] text-slate-600 mt-0.5 tabular-nums">
                            {act.pointsAwarded ? `+${act.pointsAwarded} pts` : '0 pts'}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap space-x-1">
                          <button
                            type="button"
                            disabled={busyId === act.id}
                            onClick={() => {
                              setActivityTarget(act);
                              setActivityDecision('approved');
                              setActivityFeedback(act.adminFeedback || '');
                              setActivityPointsOverride('');
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 font-semibold cursor-pointer"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            disabled={busyId === act.id}
                            onClick={() => {
                              setActivityTarget(act);
                              setActivityDecision('needs_info');
                              setActivityFeedback(act.adminFeedback || '');
                              setActivityPointsOverride('');
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-sky-50 text-sky-700 hover:bg-sky-100 font-semibold cursor-pointer"
                          >
                            Info
                          </button>
                          <button
                            type="button"
                            disabled={busyId === act.id}
                            onClick={() => {
                              setActivityTarget(act);
                              setActivityDecision('rejected');
                              setActivityFeedback(act.adminFeedback || '');
                              setActivityPointsOverride('');
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-rose-50 text-rose-700 hover:bg-rose-100 font-semibold cursor-pointer"
                          >
                            Reject
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB: Referrals */}
      {subTab === 'referrals' && (
        <div className="bg-white rounded-2xl border border-[#E0DFDC] overflow-hidden">
          <div className="p-4 border-b border-slate-100">
            <select
              value={refStatusFilter}
              onChange={(e) => setRefStatusFilter(e.target.value)}
              className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700"
            >
              <option value="all">All referral statuses</option>
              <option value="pending_verification">Pending Verification</option>
              <option value="verified">Verified Signup</option>
              <option value="converted">Converted Customer</option>
              <option value="flagged_fraud">Flagged Fraud</option>
            </select>
          </div>
          {filteredReferrals.length === 0 ? (
            <p className="p-8 text-center text-sm text-slate-500">No referrals recorded yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-100">
                  <tr>
                    <th className="px-4 py-3">Ambassador</th>
                    <th className="px-4 py-3">Referred Student</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredReferrals.map((r) => (
                    <tr key={r.id}>
                      <td className="px-4 py-3 font-mono">
                        <p className="font-bold text-[#0A66C2]">{r.referralCode}</p>
                        <p className="text-[11px] text-slate-500">{r.ambassadorId}</p>
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-700">
                        {r.referredEmailMasked || 'student@***'}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`font-bold uppercase ${
                            r.status === 'converted'
                              ? 'text-emerald-700'
                              : r.status === 'verified'
                              ? 'text-sky-700'
                              : r.status === 'flagged_fraud'
                              ? 'text-rose-700'
                              : 'text-amber-700'
                          }`}
                        >
                          {r.status.replace('_', ' ')}
                        </span>
                        {r.fraudReason && (
                          <p className="text-[11px] text-rose-600 mt-0.5">{r.fraudReason}</p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right space-x-1.5">
                        {r.status !== 'verified' && r.status !== 'converted' && (
                          <button
                            type="button"
                            disabled={busyId === r.id}
                            onClick={() => void handleVerifyReferral(r, 'verify')}
                            className="px-2.5 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 font-semibold cursor-pointer"
                          >
                            Verify
                          </button>
                        )}
                        {r.status !== 'flagged_fraud' && (
                          <button
                            type="button"
                            disabled={busyId === r.id}
                            onClick={() => {
                              setFraudTarget(r);
                              setFraudReason('');
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-rose-50 text-rose-700 hover:bg-rose-100 font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Flag className="w-3 h-3" />
                            Flag
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB: Certificates */}
      {subTab === 'certificates' && (
        <div className="space-y-5">
          <div className="bg-white rounded-2xl border border-[#E0DFDC] p-5 flex flex-wrap items-end gap-3">
            <label className="space-y-1 text-xs flex-1 min-w-[200px]">
              <span className="font-semibold text-slate-700">Issue Certificate to Ambassador</span>
              <select
                value={issueCertAmbId}
                onChange={(e) => setIssueCertAmbId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2"
              >
                {ambassadors.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.ambassadorId})
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-xs min-w-[200px]">
              <span className="font-semibold text-slate-700">Certificate Type</span>
              <select
                value={issueCertType}
                onChange={(e) => setIssueCertType(e.target.value as AmbassadorCertificateType)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2"
              >
                {(Object.keys(CERTIFICATE_TYPE_META) as AmbassadorCertificateType[]).map((t) => (
                  <option key={t} value={t}>
                    {CERTIFICATE_TYPE_META[t].title}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              disabled={!issueCertAmbId || busyId === issueCertAmbId}
              onClick={() => void handleCertificateAction(issueCertAmbId, 'issue', undefined, issueCertType)}
              className="px-4 py-2 rounded-lg bg-[#0A66C2] hover:bg-blue-700 disabled:bg-slate-400 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Award className="w-4 h-4" />
              Issue Certificate
            </button>
          </div>

          <div className="bg-white rounded-2xl border border-[#E0DFDC] overflow-hidden">
            {certificates.length === 0 ? (
              <p className="p-8 text-center text-sm text-slate-500">
                No ambassador certificates issued yet.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-100">
                    <tr>
                      <th className="px-4 py-3">Certificate Serial</th>
                      <th className="px-4 py-3">Type</th>
                      <th className="px-4 py-3">Ambassador</th>
                      <th className="px-4 py-3">Tier / Points</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {certificates.map((cert) => {
                      const cType = cert.certificateType || 'appointment';
                      return (
                        <tr key={cert.id}>
                          <td className="px-4 py-3 font-mono font-bold text-[#0A66C2]">
                            {cert.certificateId}
                          </td>
                          <td className="px-4 py-3 font-semibold text-slate-800">
                            {CERTIFICATE_TYPE_META[cType]?.shortLabel || cType}
                          </td>
                          <td className="px-4 py-3">
                            <p className="font-bold text-slate-900">{cert.name}</p>
                            <p className="text-[11px] text-slate-500">
                              {cert.college} · {cert.cohortName || draftSettings.cohortName}
                            </p>
                          </td>
                          <td className="px-4 py-3">
                            <p className="font-semibold uppercase text-slate-700">
                              {cert.recognitionTier || cert.achievementLevel}
                            </p>
                            {typeof cert.performancePoints === 'number' && (
                              <p className="text-[11px] text-slate-500">{cert.performancePoints} pts</p>
                            )}
                          </td>
                          <td
                            className={`px-4 py-3 font-bold uppercase ${
                              cert.status === 'active' ? 'text-emerald-700' : 'text-rose-700'
                            }`}
                          >
                            {cert.status}
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                            <button
                              type="button"
                              onClick={() => setPreviewCert(cert)}
                              className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 font-semibold cursor-pointer"
                            >
                              Preview QR
                            </button>
                            {cert.status === 'active' && (
                              <button
                                type="button"
                                disabled={busyId === cert.certificateId || busyId === cert.ambassadorDocId}
                                onClick={() =>
                                  void handleCertificateAction(
                                    cert.ambassadorDocId,
                                    'revoke',
                                    'Revoked by administrator',
                                    cType,
                                    cert.certificateId
                                  )
                                }
                                className="px-3 py-1.5 rounded-lg bg-rose-50 text-rose-700 hover:bg-rose-100 font-semibold cursor-pointer"
                              >
                                Revoke
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB: Audit Log */}
      {subTab === 'audit' && (
        <div className="bg-white rounded-2xl border border-[#E0DFDC] overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-sm font-bold text-[#0B1F3A]">
              <History className="w-4 h-4 text-[#0A66C2]" />
              Ambassador Program Security &amp; Admin Audit Log
            </div>
            <div className="relative min-w-[220px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={auditQuery}
                onChange={(e) => setAuditQuery(e.target.value)}
                placeholder="Search action, actor, reason..."
                className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 text-xs"
              />
            </div>
          </div>
          {filteredAuditLogs.length === 0 ? (
            <p className="p-8 text-center text-sm text-slate-500">No audit log entries found.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-100">
                  <tr>
                    <th className="px-4 py-3">Timestamp</th>
                    <th className="px-4 py-3">Action</th>
                    <th className="px-4 py-3">Actor</th>
                    <th className="px-4 py-3">Summary</th>
                    <th className="px-4 py-3">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredAuditLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50/60">
                      <td className="px-4 py-2.5 text-slate-500 whitespace-nowrap">
                        {new Date(log.createdAt).toLocaleString('en-IN')}
                      </td>
                      <td className="px-4 py-2.5 font-mono font-semibold text-[#0A66C2] whitespace-nowrap">
                        {log.action}
                      </td>
                      <td className="px-4 py-2.5 text-slate-700">{log.actorEmail || log.actorId}</td>
                      <td className="px-4 py-2.5 text-slate-800">{log.summary}</td>
                      <td className="px-4 py-2.5 text-slate-500">{log.reason || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Review Application Modal */}
      {reviewApp && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          onClick={() => setReviewApp(null)}
        >
          <div
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 p-6 space-y-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {reviewDecision === 'approve' ? 'Approve Ambassador' : 'Reject Application'}
              </h3>
              <button type="button" onClick={() => setReviewApp(null)} className="p-1 text-slate-500 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Applicant: <strong>{reviewApp.fullName}</strong> ({reviewApp.college})
            </p>
            {reviewDecision === 'approve' && (
              <div className="space-y-3">
                <input
                  type="text"
                  value={reviewCustomId}
                  onChange={(e) => setReviewCustomId(e.target.value)}
                  placeholder="Custom Ambassador ID (optional)"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono"
                />
                <input
                  type="text"
                  value={reviewCustomCode}
                  onChange={(e) => setReviewCustomCode(e.target.value)}
                  placeholder="Custom Referral Code (optional)"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono"
                />
              </div>
            )}
            <textarea
              rows={3}
              value={reviewNote}
              onChange={(e) => setReviewNote(e.target.value)}
              placeholder={
                reviewDecision === 'reject'
                  ? 'Rejection reason (visible to student)'
                  : 'Optional note'
              }
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
            />
            {reviewError && (
              <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-700 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{reviewError}</span>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setReviewApp(null)} className="px-4 py-2 text-xs font-semibold text-slate-600 cursor-pointer">
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === reviewApp.id}
                onClick={() => void handleConfirmReview()}
                className={`px-4 py-2 rounded-lg text-white text-xs font-bold cursor-pointer ${
                  reviewDecision === 'approve' ? 'bg-emerald-600' : 'bg-rose-600'
                }`}
              >
                {busyId === reviewApp.id ? 'Processing...' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Individual Ambassador Management Modal */}
      {selectedAmbassador && (
        <AmbassadorManageModal
          ambassador={selectedAmbassador}
          onClose={() => setSelectedAmbassador(null)}
          onUpdated={async (msg) => {
            await loadOverview();
            showToast(msg);
          }}
        />
      )}

      {/* Reject Withdrawal Modal */}
      {rejectWdTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          onClick={() => setRejectWdTarget(null)}
        >
          <div
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 p-6 space-y-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-slate-900">
              Reject Withdrawal of ₹{rejectWdTarget.amountInr}
            </h3>
            <p className="text-xs text-slate-600">
              Rejecting this request for <strong>{rejectWdTarget.ambassadorName}</strong> keeps
              their available balance unchanged and logs an audit entry.
            </p>
            <textarea
              rows={3}
              value={rejectWdNote}
              onChange={(e) => setRejectWdNote(e.target.value)}
              placeholder="Reason for rejection (visible to ambassador)"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectWdTarget(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === rejectWdTarget.id}
                onClick={async () => {
                  const id = rejectWdTarget.id;
                  const note = rejectWdNote.trim() || 'Rejected by administrator';
                  setRejectWdTarget(null);
                  setRejectWdNote('');
                  await handleWithdrawalAction(id, 'reject', undefined, note);
                }}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:bg-slate-400 text-white text-xs font-bold cursor-pointer"
              >
                Confirm Rejection
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mark Withdrawal Paid Modal */}
      {payTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          onClick={() => setPayTarget(null)}
        >
          <div
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 p-6 space-y-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-slate-900">
              Confirm Payout of ₹{payTarget.amountInr}
            </h3>
            <p className="text-xs text-slate-600">
              Marking this withdrawal as Paid deducts ₹{payTarget.amountInr} from{' '}
              <strong>{payTarget.ambassadorName}</strong>&apos;s wallet and records an immutable ledger
              entry.
            </p>
            <input
              type="text"
              required
              value={payRef}
              onChange={(e) => setPayRef(e.target.value)}
              placeholder="UPI / Bank UTR Transaction Reference *"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono"
            />
            <textarea
              rows={2}
              value={payNote}
              onChange={(e) => setPayNote(e.target.value)}
              placeholder="Optional admin note"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setPayTarget(null)} className="px-4 py-2 text-xs font-semibold text-slate-600 cursor-pointer">
                Cancel
              </button>
              <button
                type="button"
                disabled={!payRef.trim() || busyId === payTarget.id}
                onClick={() =>
                  void handleWithdrawalAction(payTarget.id, 'mark_paid', payRef.trim(), payNote.trim())
                }
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-400 text-white text-xs font-bold cursor-pointer"
              >
                Confirm Paid
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reverse Commission Modal */}
      {reverseTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          onClick={() => setReverseTarget(null)}
        >
          <div
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 p-6 space-y-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-slate-900">Reverse Commission</h3>
            <p className="text-xs text-slate-600">
              Reverse ₹{reverseTarget.commissionAmountInr} commission for order{' '}
              <span className="font-mono">{reverseTarget.purchaseId}</span>.
            </p>
            <textarea
              rows={3}
              value={reverseReason}
              onChange={(e) => setReverseReason(e.target.value)}
              placeholder="Reason (e.g. refund, chargeback, disputed payment)"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setReverseTarget(null)} className="px-4 py-2 text-xs font-semibold text-slate-600 cursor-pointer">
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === reverseTarget.id}
                onClick={() =>
                  void handleCommissionAction(
                    reverseTarget.id,
                    'reverse',
                    reverseReason.trim() || 'Reversed by administrator'
                  )
                }
                className="px-4 py-2 rounded-lg bg-rose-600 text-white text-xs font-bold cursor-pointer"
              >
                Confirm Reversal
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Fraud Flag Modal */}
      {fraudTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          onClick={() => setFraudTarget(null)}
        >
          <div
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 p-6 space-y-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-slate-900">Flag Referral for Fraud</h3>
            <p className="text-xs text-slate-600">
              Flagging excludes this referral and reverses any commissions linked to it.
            </p>
            <textarea
              rows={3}
              value={fraudReason}
              onChange={(e) => setFraudReason(e.target.value)}
              placeholder="Reason for fraud flag"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setFraudTarget(null)} className="px-4 py-2 text-xs font-semibold text-slate-600 cursor-pointer">
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === fraudTarget.id}
                onClick={() =>
                  void handleVerifyReferral(
                    fraudTarget,
                    'flag_fraud',
                    fraudReason.trim() || 'Flagged by administrator'
                  )
                }
                className="px-4 py-2 rounded-lg bg-rose-600 text-white text-xs font-bold cursor-pointer"
              >
                Flag as Fraud
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Activity Review Modal */}
      {activityTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          onClick={() => setActivityTarget(null)}
        >
          <div
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 p-6 space-y-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#0B1F3A]">
                {activityDecision === 'approved'
                  ? 'Approve Activity & Award Points'
                  : activityDecision === 'needs_info'
                  ? 'Request More Information'
                  : 'Reject Activity'}
              </h3>
              <button
                type="button"
                onClick={() => setActivityTarget(null)}
                className="p-1 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="rounded-lg bg-slate-50 p-3 text-xs space-y-1">
              <p className="font-bold text-slate-900">{activityTarget.title}</p>
              <p className="text-slate-600">
                {activityTarget.ambassadorName} · {ACTIVITY_TYPE_META[activityTarget.type]?.shortLabel}
              </p>
              <p className="text-slate-500">{activityTarget.description}</p>
            </div>
            {activityDecision === 'approved' && (
              <label className="block space-y-1 text-xs">
                <span className="font-semibold text-slate-700">
                  Custom Points Override (optional, leave blank for default)
                </span>
                <input
                  type="number"
                  min={0}
                  max={200}
                  value={activityPointsOverride}
                  onChange={(e) => setActivityPointsOverride(e.target.value)}
                  placeholder="Default configured points"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2"
                />
              </label>
            )}
            <textarea
              rows={3}
              value={activityFeedback}
              onChange={(e) => setActivityFeedback(e.target.value)}
              placeholder="Reviewer feedback (visible to ambassador)"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setActivityTarget(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === activityTarget.id}
                onClick={() => void handleReviewActivity()}
                className={`px-4 py-2 rounded-lg text-white text-xs font-bold cursor-pointer ${
                  activityDecision === 'approved'
                    ? 'bg-emerald-600'
                    : activityDecision === 'needs_info'
                    ? 'bg-[#0A66C2]'
                    : 'bg-rose-600'
                }`}
              >
                Confirm
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Certificate QR Preview Modal */}
      {previewCert && (
        <AmbassadorCertificateModal
          certificate={previewCert}
          onClose={() => setPreviewCert(null)}
        />
      )}

      {/* Quick Digital ID Card Preview Modal */}
      {previewIdCard && (
        <AmbassadorIdCardModal
          doc={previewIdCard}
          onClose={() => setPreviewIdCard(null)}
        />
      )}

      {/* Quick Executive Appointment Letter Preview Modal */}
      {previewLetter && (
        <AmbassadorAppointmentLetterModal
          doc={previewLetter}
          settings={draftSettings}
          onClose={() => setPreviewLetter(null)}
        />
      )}

      {/* Revoke Ambassador Appointment Confirmation Modal */}
      {revokeTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs"
          onClick={() => setRevokeTarget(null)}
        >
          <div
            className="w-full max-w-md bg-white rounded-2xl border border-red-200 shadow-2xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-red-100 text-red-700 flex items-center justify-center shrink-0">
                  <ShieldAlert className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900">
                    Revoke Ambassador Appointment
                  </h3>
                  <p className="text-xs text-slate-500">
                    {revokeTarget.name} · <span className="font-mono">{revokeTarget.ambassadorId}</span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRevokeTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Close revoke dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-700 leading-relaxed">
              This will immediately suspend the ambassador profile, revoke their active Joining
              Letter and Digital ID Card, and flip the public QR verification page to{' '}
              <strong className="text-red-700">REVOKED</strong>. All actions are logged for audit.
            </p>
            <label className="block space-y-1 text-xs">
              <span className="font-semibold text-slate-700">Revocation Reason</span>
              <textarea
                rows={3}
                value={revokeReason}
                onChange={(e) => setRevokeReason(e.target.value)}
                placeholder="e.g. Policy violation, misrepresentation, or withdrawal from cohort"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
              />
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRevokeTarget(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === revokeTarget.id}
                onClick={() => void handleConfirmRevokeAppointment()}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
              >
                {busyId === revokeTarget.id ? 'Revoking…' : 'Confirm Revoke'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
