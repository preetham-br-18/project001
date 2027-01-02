import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Award,
  Ban,
  CheckCircle2,
  ClipboardCheck,
  ExternalLink,
  FileText,
  History,
  IdCard,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Wallet,
  X,
} from 'lucide-react';
import { ambassadorService } from '../services/ambassadorService';
import type {
  AmbassadorActivityRecord,
  AmbassadorApplication,
  AmbassadorAuditLogEntry,
  AmbassadorCertificate,
  AmbassadorCertificateType,
  AmbassadorCommissionRecord,
  AmbassadorCompletionStatus,
  AmbassadorDesignation,
  AmbassadorDocumentRecord,
  AmbassadorLedgerEntry,
  AmbassadorPointEntry,
  AmbassadorRecord,
  AmbassadorReferralRecord,
  AmbassadorRewardAward,
  AmbassadorVerificationStatus,
  AmbassadorWalletSummary,
  AmbassadorWithdrawalRecord,
} from '../types';
import {
  ACHIEVEMENT_LEVEL_META,
  ACTIVITY_TYPE_META,
  CERTIFICATE_TYPE_META,
  RECOGNITION_TIER_META,
  formatDocumentDisplayDate,
} from '../utils/ambassadorUtils';
import { getSafeExternalHref } from '../utils/urlValidation';
import { AmbassadorCertificateModal } from './AmbassadorCertificateModal';
import { AmbassadorIdCardModal } from './AmbassadorIdCardModal';
import { AmbassadorAppointmentLetterModal } from './AmbassadorAppointmentLetterModal';

type ManageModalTab = 'profile' | 'points' | 'referrals' | 'commissions' | 'wallet' | 'certificates';

interface AmbassadorManageModalProps {
  ambassador: AmbassadorRecord;
  onClose: () => void;
  onUpdated: (message: string) => Promise<void> | void;
}

export const AmbassadorManageModal: React.FC<AmbassadorManageModalProps> = ({
  ambassador: initialAmb,
  onClose,
  onUpdated,
}) => {
  const [tab, setTab] = useState<ManageModalTab>('profile');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [ambassador, setAmbassador] = useState<AmbassadorRecord>(initialAmb);
  const [application, setApplication] = useState<AmbassadorApplication | null>(null);
  const [referrals, setReferrals] = useState<AmbassadorReferralRecord[]>([]);
  const [commissions, setCommissions] = useState<AmbassadorCommissionRecord[]>([]);
  const [withdrawals, setWithdrawals] = useState<AmbassadorWithdrawalRecord[]>([]);
  const [ledger, setLedger] = useState<AmbassadorLedgerEntry[]>([]);
  const [rewards, setRewards] = useState<AmbassadorRewardAward[]>([]);
  const [activities, setActivities] = useState<AmbassadorActivityRecord[]>([]);
  const [pointsHistory, setPointsHistory] = useState<AmbassadorPointEntry[]>([]);
  const [certificates, setCertificates] = useState<AmbassadorCertificate[]>([]);
  const [documents, setDocuments] = useState<AmbassadorDocumentRecord[]>([]);
  const [idCard, setIdCard] = useState<AmbassadorDocumentRecord | null>(null);
  const [appointmentLetter, setAppointmentLetter] = useState<AmbassadorDocumentRecord | null>(null);
  const [verificationStatus, setVerificationStatus] =
    useState<AmbassadorVerificationStatus | null>(null);
  const [auditLogs, setAuditLogs] = useState<AmbassadorAuditLogEntry[]>([]);
  const [wallet, setWallet] = useState<AmbassadorWalletSummary | null>(initialAmb.wallet || null);
  const [previewCert, setPreviewCert] = useState<AmbassadorCertificate | null>(null);
  const [previewIdCard, setPreviewIdCard] = useState<AmbassadorDocumentRecord | null>(null);
  const [previewLetter, setPreviewLetter] = useState<AmbassadorDocumentRecord | null>(null);
  const [docReason, setDocReason] = useState('');
  const [docTypeTarget, setDocTypeTarget] = useState<'both' | 'id_card' | 'appointment_letter'>('both');

  // Editable profile fields
  const [name, setName] = useState(initialAmb.name || '');
  const [phone, setPhone] = useState(initialAmb.phone || '');
  const [college, setCollege] = useState(initialAmb.college || '');
  const [university, setUniversity] = useState(initialAmb.university || '');
  const [department, setDepartment] = useState(initialAmb.department || '');
  const [yearSemester, setYearSemester] = useState(initialAmb.yearSemester || '');
  const [linkedinUrl, setLinkedinUrl] = useState(initialAmb.linkedinUrl || '');
  const [ambassadorId, setAmbassadorId] = useState(initialAmb.ambassadorId || '');
  const [referralCode, setReferralCode] = useState(initialAmb.referralCode || '');
  const [cohortName, setCohortName] = useState(initialAmb.cohortName || 'January–March 2027');
  const [programStartDate, setProgramStartDate] = useState(initialAmb.programStartDate || '2027-01-01');
  const [programEndDate, setProgramEndDate] = useState(initialAmb.programEndDate || '2027-03-31');
  const [designation, setDesignation] = useState<AmbassadorDesignation>(
    initialAmb.designation || 'Student Ambassador'
  );
  const [designationNote, setDesignationNote] = useState(initialAmb.designationNote || '');
  const [completionStatus, setCompletionStatus] = useState<AmbassadorCompletionStatus>(
    initialAmb.completionStatus || 'in_progress'
  );
  const [statusAuditReason, setStatusAuditReason] = useState('');

  // Manual points adjustment
  const [pointDelta, setPointDelta] = useState('');
  const [pointReason, setPointReason] = useState('');

  // Issue certificate selection
  const [certTypeToIssue, setCertTypeToIssue] = useState<AmbassadorCertificateType>('completion');

  const syncForm = (amb: AmbassadorRecord) => {
    setName(amb.name || '');
    setPhone(amb.phone || '');
    setCollege(amb.college || '');
    setUniversity(amb.university || '');
    setDepartment(amb.department || '');
    setYearSemester(amb.yearSemester || '');
    setLinkedinUrl(amb.linkedinUrl || '');
    setAmbassadorId(amb.ambassadorId || '');
    setReferralCode(amb.referralCode || '');
    setCohortName(amb.cohortName || 'January–March 2027');
    setProgramStartDate(amb.programStartDate || '2027-01-01');
    setProgramEndDate(amb.programEndDate || '2027-03-31');
    setDesignation(amb.designation || 'Student Ambassador');
    setDesignationNote(amb.designationNote || '');
    setCompletionStatus(amb.completionStatus || 'in_progress');
  };

  const loadDetail = async (idToFetch: string) => {
    setLoading(true);
    setError(null);
    try {
      const detail = await ambassadorService.getAdminAmbassadorDetail(idToFetch);
      setAmbassador(detail.ambassador);
      setApplication(detail.application);
      setReferrals(detail.referrals || []);
      setCommissions(detail.commissions || []);
      setWithdrawals(detail.withdrawals || []);
      setLedger(detail.ledger || []);
      setRewards(detail.rewards || []);
      setActivities(detail.activities || []);
      setPointsHistory(detail.pointsHistory || []);
      setCertificates(detail.certificates || (detail.certificate ? [detail.certificate] : []));
      setDocuments(detail.documents || []);
      setIdCard(detail.idCard || null);
      setAppointmentLetter(detail.appointmentLetter || null);
      setVerificationStatus(detail.verificationStatus || null);
      setAuditLogs(detail.auditLogs || []);
      setWallet(detail.wallet || detail.ambassador.wallet || null);
      syncForm(detail.ambassador);
    } catch (err: any) {
      setError(err?.message || 'Ambassador not found.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDetail(initialAmb.id || initialAmb.ambassadorId);
  }, [initialAmb.id, initialAmb.ambassadorId]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await ambassadorService.updateAmbassadorProfile(ambassador.id, {
        name: name.trim(),
        phone: phone.trim(),
        college: college.trim(),
        university: university.trim(),
        department: department.trim(),
        yearSemester: yearSemester.trim(),
        linkedinUrl: linkedinUrl.trim(),
        ambassadorId: ambassadorId.trim(),
        referralCode: referralCode.trim(),
        cohortName: cohortName.trim(),
        programStartDate,
        programEndDate,
        designation,
        designationNote: designationNote.trim(),
        completionStatus,
      });
      await loadDetail(res.ambassador.id);
      setNotice(
        res.storageWarning
          ? `Saved locally with Firestore warning: ${res.storageWarning}`
          : 'Ambassador profile, cohort & designation updated.'
      );
      await onUpdated(`Updated ambassador profile for ${res.ambassador.name}.`);
    } catch (err: any) {
      setError(err?.message || 'Failed to update ambassador profile.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async () => {
    const nextStatus = ambassador.status === 'active' ? 'suspended' : 'active';
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await ambassadorService.updateAmbassadorProfile(ambassador.id, {
        status: nextStatus,
        statusAuditReason: statusAuditReason.trim() || `${nextStatus === 'suspended' ? 'Suspended' : 'Reactivated'} by administrator`,
      });
      setStatusAuditReason('');
      await loadDetail(res.ambassador.id);
      setNotice(`Ambassador status changed to ${nextStatus.toUpperCase()} (recorded in audit log).`);
      await onUpdated(`${res.ambassador.name} is now ${nextStatus}.`);
    } catch (err: any) {
      setError(err?.message || 'Failed to change ambassador status.');
    } finally {
      setSaving(false);
    }
  };

  const handleAdjustPoints = async (e: React.FormEvent) => {
    e.preventDefault();
    const delta = Math.round(Number(pointDelta));
    if (!Number.isFinite(delta) || delta === 0) {
      setError('Enter a non-zero integer point adjustment (e.g. 10 or -5).');
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await ambassadorService.adjustPoints(ambassador.id, {
        points: delta,
        reason: pointReason.trim(),
      });
      setPointDelta('');
      setPointReason('');
      await loadDetail(ambassador.id);
      const msg = `Adjusted points by ${delta > 0 ? `+${delta}` : delta} for ${ambassador.name}.`;
      setNotice(msg);
      await onUpdated(msg);
    } catch (err: any) {
      setError(err?.message || 'Unable to adjust points.');
    } finally {
      setSaving(false);
    }
  };

  const handleReviewActivity = async (
    act: AmbassadorActivityRecord,
    decision: 'approved' | 'rejected' | 'needs_info'
  ) => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await ambassadorService.reviewActivity(act.id, {
        decision,
        adminFeedback:
          decision === 'approved'
            ? 'Verified and approved by administrator.'
            : decision === 'needs_info'
            ? 'Please provide clearer supporting evidence.'
            : 'Submission did not meet verification requirements.',
      });
      await loadDetail(ambassador.id);
      const msg = `Activity "${act.title}" marked ${decision.replace('_', ' ')}.`;
      setNotice(msg);
      await onUpdated(msg);
    } catch (err: any) {
      setError(err?.message || 'Failed to update activity.');
    } finally {
      setSaving(false);
    }
  };

  const handleReferralMilestone = async (
    ref: AmbassadorReferralRecord,
    milestone: 'profile_complete' | 'project_completed'
  ) => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await ambassadorService.markReferralMilestone(ref.id, milestone);
      await loadDetail(ambassador.id);
      const msg = `Recorded ${milestone.replace('_', ' ')} milestone points.`;
      setNotice(msg);
      await onUpdated(msg);
    } catch (err: any) {
      setError(err?.message || 'Unable to record milestone.');
    } finally {
      setSaving(false);
    }
  };

  const handleIssueCertificate = async () => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await ambassadorService.manageCertificate(
        ambassador.id,
        'issue',
        undefined,
        certTypeToIssue
      );
      await loadDetail(ambassador.id);
      const msg = res.alreadyIssued
        ? `${CERTIFICATE_TYPE_META[certTypeToIssue].shortLabel} certificate already active (${res.certificate?.certificateId}).`
        : `Issued ${CERTIFICATE_TYPE_META[certTypeToIssue].title} (${res.certificate?.certificateId}).`;
      setNotice(msg);
      await onUpdated(msg);
    } catch (err: any) {
      setError(err?.message || 'Certificate issuance failed.');
    } finally {
      setSaving(false);
    }
  };

  const handleRevokeCert = async (cert: AmbassadorCertificate) => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await ambassadorService.manageCertificate(
        ambassador.id,
        'revoke',
        'Revoked by administrator review',
        cert.certificateType,
        cert.certificateId
      );
      await loadDetail(ambassador.id);
      const msg = `Revoked certificate ${cert.certificateId}.`;
      setNotice(msg);
      await onUpdated(msg);
    } catch (err: any) {
      setError(err?.message || 'Certificate revocation failed.');
    } finally {
      setSaving(false);
    }
  };

  const tierMeta =
    RECOGNITION_TIER_META[ambassador.recognitionTier || 'member'] || RECOGNITION_TIER_META.member;
  const legacyMeta =
    ACHIEVEMENT_LEVEL_META[ambassador.achievementLevel] || ACHIEVEMENT_LEVEL_META.starter;
  const effectiveWallet = wallet || {
    totalLifetimeEarnings: ambassador.rewardsEarned || 0,
    pendingCommission: 0,
    availableBalance: 0,
    totalWithdrawn: 0,
    cashPrizesEarned: 0,
    commissionEarnings: 0,
    hasActiveWithdrawalRequest: false,
  };
  const safeLinkedin = getSafeExternalHref(ambassador.linkedinUrl);

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-slate-900/60 backdrop-blur-xs"
        role="dialog"
        aria-modal="true"
        aria-label={`Manage ambassador ${ambassador.name}`}
        onClick={onClose}
      >
        <div
          className="w-full max-w-4xl max-h-[92vh] bg-white rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 flex items-start justify-between gap-3 bg-gradient-to-r from-[#0B1F3A] to-[#0A66C2] text-white">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base sm:text-lg font-extrabold truncate">{ambassador.name}</h3>
                <span
                  className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                    ambassador.status === 'active'
                      ? 'bg-emerald-500/20 text-emerald-100 border border-emerald-400/30'
                      : 'bg-rose-500/25 text-rose-100 border border-rose-400/40'
                  }`}
                >
                  {ambassador.status}
                </span>
                {ambassador.designation === 'Lead Campus Ambassador' && (
                  <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-amber-400/25 text-amber-100 border border-amber-300/40">
                    Lead Campus Ambassador
                  </span>
                )}
              </div>
              <p className="text-xs text-sky-100 mt-0.5 truncate">
                {ambassador.email} · {ambassador.college} · {tierMeta.label}
              </p>
              <p className="text-[11px] font-mono text-sky-200/90 mt-0.5">
                ID: {ambassador.ambassadorId} · Code: {ambassador.referralCode} · Cohort:{' '}
                {ambassador.cohortName || 'January–March 2027'}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-sky-100 hover:bg-white/15 cursor-pointer shrink-0"
              aria-label="Close modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Summary KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 px-4 sm:px-5 py-2.5 bg-sky-50/50 border-b border-slate-100 text-xs">
            <div className="rounded-lg bg-white border border-slate-200/70 p-2">
              <p className="text-[10px] text-slate-500">Points</p>
              <p className="font-extrabold text-[#0A66C2] tabular-nums">
                {ambassador.performancePoints ?? 0}
              </p>
            </div>
            <div className="rounded-lg bg-white border border-slate-200/70 p-2">
              <p className="text-[10px] text-slate-500">Activities</p>
              <p className="font-extrabold text-slate-900 tabular-nums">
                {ambassador.verifiedActivitiesCount ?? 0} / {activities.length}
              </p>
            </div>
            <div className="rounded-lg bg-white border border-slate-200/70 p-2">
              <p className="text-[10px] text-slate-500">Refs / Verified</p>
              <p className="font-extrabold text-slate-900 tabular-nums">
                {ambassador.totalReferrals} / {ambassador.verifiedRegistrations}
              </p>
            </div>
            <div className="rounded-lg bg-white border border-slate-200/70 p-2">
              <p className="text-[10px] text-slate-500">Sales / Rev</p>
              <p className="font-extrabold text-slate-900 tabular-nums">
                {ambassador.successfulPaidConversions} · ₹
                {Math.round(ambassador.totalConversionRevenue || 0).toLocaleString('en-IN')}
              </p>
            </div>
            <div className="rounded-lg bg-white border border-emerald-200/70 p-2 col-span-2 sm:col-span-1">
              <p className="text-[10px] text-emerald-700">Wallet Avail.</p>
              <p className="font-extrabold text-emerald-700 tabular-nums">
                ₹{effectiveWallet.availableBalance.toLocaleString('en-IN')}
              </p>
            </div>
          </div>

          {/* Modal Tabs */}
          <div className="px-4 sm:px-5 pt-2.5 flex flex-wrap gap-1.5 border-b border-slate-200 bg-white">
            {(
              [
                ['profile', 'Profile & Leadership'],
                ['points', `Points & Activities (${activities.length})`],
                ['referrals', `Referrals (${referrals.length})`],
                ['commissions', `Commissions (${commissions.length})`],
                ['wallet', `Withdrawals (${withdrawals.length})`],
                ['certificates', `Certificates & Audit (${certificates.length})`],
              ] as [ManageModalTab, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`px-3 py-2 text-xs font-bold rounded-t-lg border-b-2 transition-colors cursor-pointer ${
                  tab === id
                    ? 'border-[#0A66C2] text-[#0A66C2] bg-sky-50/50'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Body */}
          <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-4">
            {error && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-700 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}
            {notice && (
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-800 flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{notice}</span>
              </div>
            )}

            {loading ? (
              <p className="py-10 text-center text-sm text-slate-500">
                Loading ambassador profile from database...
              </p>
            ) : tab === 'profile' ? (
              <form onSubmit={handleSaveProfile} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
                  <label className="block space-y-1">
                    <span className="font-semibold text-slate-700">Full Name</span>
                    <input
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="font-semibold text-slate-700">Email (read-only)</span>
                    <input
                      type="email"
                      readOnly
                      value={ambassador.email}
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="font-semibold text-slate-700">Ambassador ID</span>
                    <input
                      type="text"
                      value={ambassadorId}
                      onChange={(e) => setAmbassadorId(e.target.value.toUpperCase())}
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono uppercase"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="font-semibold text-slate-700">Referral Code</span>
                    <input
                      type="text"
                      value={referralCode}
                      onChange={(e) => setReferralCode(e.target.value.toUpperCase())}
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono uppercase"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="font-semibold text-slate-700">Official Designation (Admin Only)</span>
                    <select
                      value={designation}
                      onChange={(e) => setDesignation(e.target.value as AmbassadorDesignation)}
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-[#0B1F3A]"
                    >
                      <option value="Student Ambassador">Student Ambassador</option>
                      <option value="Lead Campus Ambassador">Lead Campus Ambassador</option>
                    </select>
                  </label>
                  <label className="block space-y-1">
                    <span className="font-semibold text-slate-700">Program Completion Status</span>
                    <select
                      value={completionStatus}
                      onChange={(e) =>
                        setCompletionStatus(e.target.value as AmbassadorCompletionStatus)
                      }
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold"
                    >
                      <option value="in_progress">In Progress</option>
                      <option value="eligible">Eligible for Completion</option>
                      <option value="completed">Completed</option>
                      <option value="incomplete">Incomplete</option>
                    </select>
                  </label>
                  <label className="block space-y-1 sm:col-span-2">
                    <span className="font-semibold text-slate-700">Leadership Designation Note</span>
                    <input
                      type="text"
                      value={designationNote}
                      onChange={(e) => setDesignationNote(e.target.value)}
                      placeholder="Optional citation for Lead Campus Ambassador promotion..."
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="font-semibold text-slate-700">Cohort</span>
                    <input
                      type="text"
                      value={cohortName}
                      onChange={(e) => setCohortName(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
                    />
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block space-y-1">
                      <span className="font-semibold text-slate-700">Start Date</span>
                      <input
                        type="date"
                        value={programStartDate}
                        onChange={(e) => setProgramStartDate(e.target.value)}
                        className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="font-semibold text-slate-700">End Date</span>
                      <input
                        type="date"
                        value={programEndDate}
                        onChange={(e) => setProgramEndDate(e.target.value)}
                        className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
                      />
                    </label>
                  </div>
                  <label className="block space-y-1">
                    <span className="font-semibold text-slate-700">Phone</span>
                    <input
                      type="text"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="font-semibold text-slate-700">College</span>
                    <input
                      type="text"
                      required
                      value={college}
                      onChange={(e) => setCollege(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="font-semibold text-slate-700">University</span>
                    <input
                      type="text"
                      value={university}
                      onChange={(e) => setUniversity(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="font-semibold text-slate-700">Department</span>
                    <input
                      type="text"
                      value={department}
                      onChange={(e) => setDepartment(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="font-semibold text-slate-700">Year / Semester</span>
                    <input
                      type="text"
                      value={yearSemester}
                      onChange={(e) => setYearSemester(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="font-semibold text-slate-700 flex items-center justify-between">
                      <span>LinkedIn URL</span>
                      {safeLinkedin && (
                        <a
                          href={safeLinkedin}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[#0A66C2] inline-flex items-center gap-0.5 hover:underline"
                        >
                          Open <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </span>
                    <input
                      type="url"
                      value={linkedinUrl}
                      onChange={(e) => setLinkedinUrl(e.target.value)}
                      placeholder="https://linkedin.com/in/..."
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
                    />
                  </label>
                </div>

                {/* Metadata */}
                <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3 text-[11px] text-slate-600 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  <p>
                    <strong>Firestore Doc ID:</strong> <span className="font-mono">{ambassador.id}</span>
                  </p>
                  <p>
                    <strong>Firebase UID:</strong>{' '}
                    <span className="font-mono">{ambassador.userId || 'Not linked yet'}</span>
                  </p>
                  <p>
                    <strong>Application ID:</strong>{' '}
                    <span className="font-mono">{application?.id || ambassador.applicationId || '—'}</span>
                  </p>
                  <p>
                    <strong>Badge Tier:</strong> {legacyMeta.label} · <strong>Points Tier:</strong> {tierMeta.label}
                  </p>
                  <p>
                    <strong>Joined:</strong>{' '}
                    {new Date(ambassador.joiningDate || ambassador.createdAt).toLocaleDateString('en-IN')}
                  </p>
                  <p>
                    <strong>Latest Certificate:</strong>{' '}
                    <span className="font-mono">{ambassador.certificateId || 'Not issued'}</span>
                  </p>
                </div>

                {/* Suspend/Reactivate Audit Reason + Action Bar */}
                <div className="rounded-xl border border-slate-200 p-3 space-y-2.5">
                  <label className="block space-y-1 text-xs">
                    <span className="font-semibold text-slate-700">
                      Audit Reason (for Suspend / Reactivate)
                    </span>
                    <input
                      type="text"
                      value={statusAuditReason}
                      onChange={(e) => setStatusAuditReason(e.target.value)}
                      placeholder="e.g. Policy violation review completed, account restored"
                      className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs"
                    />
                  </label>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleToggleStatus()}
                      className={`px-3 py-2 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
                        ambassador.status === 'active'
                          ? 'bg-rose-50 text-rose-700 hover:bg-rose-100'
                          : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                      }`}
                    >
                      {ambassador.status === 'active' ? (
                        <>
                          <Ban className="w-3.5 h-3.5" /> Suspend Account
                        </>
                      ) : (
                        <>
                          <UserCheck className="w-3.5 h-3.5" /> Reactivate Account
                        </>
                      )}
                    </button>

                    <button
                      type="submit"
                      disabled={saving}
                      className="px-4 py-2 rounded-lg bg-[#0A66C2] hover:bg-blue-700 disabled:bg-slate-400 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" />
                      {saving ? 'Saving...' : 'Save Changes'}
                    </button>
                  </div>
                </div>
              </form>
            ) : tab === 'points' ? (
              <div className="space-y-4 text-xs">
                {/* Manual Points Adjustment */}
                <form
                  onSubmit={handleAdjustPoints}
                  className="rounded-xl bg-[#F0F7FF] border border-sky-200 p-3.5 space-y-2.5"
                >
                  <p className="font-bold text-slate-900 flex items-center gap-1.5">
                    <Sparkles className="w-4 h-4 text-[#0A66C2]" />
                    Manual Performance Point Adjustment (Audited)
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                    <input
                      type="number"
                      min={-500}
                      max={500}
                      required
                      value={pointDelta}
                      onChange={(e) => setPointDelta(e.target.value)}
                      placeholder="+15 or -10"
                      className="sm:col-span-3 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-mono"
                    />
                    <input
                      type="text"
                      required
                      value={pointReason}
                      onChange={(e) => setPointReason(e.target.value)}
                      placeholder="Required reason (e.g. Verified offline seminar hosted)"
                      className="sm:col-span-6 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                    />
                    <button
                      type="submit"
                      disabled={saving}
                      className="sm:col-span-3 rounded-lg bg-[#0A66C2] hover:bg-blue-700 text-white font-bold px-3 py-2 cursor-pointer"
                    >
                      Apply Points
                    </button>
                  </div>
                </form>

                {/* Activity Submissions */}
                <div className="space-y-2">
                  <h4 className="font-bold text-slate-900 flex items-center gap-1.5">
                    <ClipboardCheck className="w-4 h-4 text-[#0A66C2]" />
                    Submitted Campus Activities ({activities.length})
                  </h4>
                  {activities.length === 0 ? (
                    <p className="text-slate-500 py-3">No activities submitted yet.</p>
                  ) : (
                    <div className="space-y-2">
                      {activities.map((act) => {
                        const evUrl = act.evidenceUrl ? getSafeExternalHref(act.evidenceUrl) : null;
                        return (
                          <div
                            key={act.id}
                            className="rounded-xl border border-slate-200 p-3 space-y-2 bg-white"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div>
                                <p className="font-bold text-slate-900">{act.title}</p>
                                <p className="text-[11px] text-slate-500">
                                  {ACTIVITY_TYPE_META[act.type]?.label || act.type} ·{' '}
                                  {act.activityDate}
                                  {act.studentsReached ? ` · ${act.studentsReached} students reached` : ''}
                                </p>
                              </div>
                              <span
                                className={`font-bold uppercase text-[10px] ${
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
                                {act.pointsAwarded > 0 ? ` (+${act.pointsAwarded} pts)` : ''}
                              </span>
                            </div>
                            <p className="text-slate-700">{act.description}</p>
                            {evUrl && (
                              <a
                                href={evUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[#0A66C2] font-semibold hover:underline"
                              >
                                View Supporting Evidence <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                            <div className="flex flex-wrap gap-1.5 pt-1">
                              {act.status !== 'approved' && (
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() => void handleReviewActivity(act, 'approved')}
                                  className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 font-bold cursor-pointer"
                                >
                                  Approve &amp; Award Pts
                                </button>
                              )}
                              {act.status === 'pending_review' && (
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() => void handleReviewActivity(act, 'needs_info')}
                                  className="px-2.5 py-1 rounded-lg bg-sky-50 text-sky-700 hover:bg-sky-100 font-semibold cursor-pointer"
                                >
                                  Needs Info
                                </button>
                              )}
                              {act.status !== 'rejected' && (
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() => void handleReviewActivity(act, 'rejected')}
                                  className="px-2.5 py-1 rounded-lg bg-rose-50 text-rose-700 hover:bg-rose-100 font-semibold cursor-pointer"
                                >
                                  Reject
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Points History */}
                <div className="space-y-2">
                  <h4 className="font-bold text-slate-900">Points History ({pointsHistory.length})</h4>
                  {pointsHistory.length === 0 ? (
                    <p className="text-slate-500">No point transactions yet.</p>
                  ) : (
                    <div className="overflow-x-auto border border-slate-200 rounded-xl">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-100">
                          <tr>
                            <th className="px-3 py-2">Date</th>
                            <th className="px-3 py-2">Action</th>
                            <th className="px-3 py-2">Description</th>
                            <th className="px-3 py-2 text-right">Points</th>
                            <th className="px-3 py-2 text-right">Total</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {pointsHistory.map((p) => (
                            <tr key={p.id}>
                              <td className="px-3 py-2 whitespace-nowrap text-slate-500">
                                {new Date(p.createdAt).toLocaleDateString('en-IN')}
                              </td>
                              <td className="px-3 py-2 uppercase font-semibold text-slate-700">
                                {p.actionType.replace(/_/g, ' ')}
                              </td>
                              <td className="px-3 py-2 text-slate-600">{p.description}</td>
                              <td
                                className={`px-3 py-2 text-right font-bold tabular-nums ${
                                  p.points >= 0 ? 'text-emerald-700' : 'text-rose-700'
                                }`}
                              >
                                {p.points > 0 ? `+${p.points}` : p.points}
                              </td>
                              <td className="px-3 py-2 text-right font-mono font-bold tabular-nums">
                                {p.balanceAfter}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            ) : tab === 'referrals' ? (
              referrals.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-500">No referred students yet.</p>
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-100">
                      <tr>
                        <th className="px-3 py-2.5">Student</th>
                        <th className="px-3 py-2.5">Status</th>
                        <th className="px-3 py-2.5">Milestones (Points)</th>
                        <th className="px-3 py-2.5 text-right">Date</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {referrals.map((r) => (
                        <tr key={r.id}>
                          <td className="px-3 py-2.5 font-mono text-slate-800">
                            {r.referredEmailMasked || r.referredEmail || 'student@***'}
                          </td>
                          <td className="px-3 py-2.5 font-bold uppercase text-slate-700">
                            {r.status.replace('_', ' ')}
                          </td>
                          <td className="px-3 py-2.5 space-x-1.5">
                            {r.status !== 'flagged_fraud' && (
                              <>
                                <button
                                  type="button"
                                  disabled={saving || r.profileCompleted}
                                  onClick={() => void handleReferralMilestone(r, 'profile_complete')}
                                  className={`px-2 py-1 rounded text-[10px] font-bold cursor-pointer ${
                                    r.profileCompleted
                                      ? 'bg-emerald-50 text-emerald-700'
                                      : 'bg-sky-50 text-[#0A66C2] hover:bg-sky-100'
                                  }`}
                                >
                                  {r.profileCompleted ? '✓ Profile Done' : '+ Profile Done'}
                                </button>
                                <button
                                  type="button"
                                  disabled={saving || r.projectCompleted}
                                  onClick={() => void handleReferralMilestone(r, 'project_completed')}
                                  className={`px-2 py-1 rounded text-[10px] font-bold cursor-pointer ${
                                    r.projectCompleted
                                      ? 'bg-emerald-50 text-emerald-700'
                                      : 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
                                  }`}
                                >
                                  {r.projectCompleted ? '✓ Project Done' : '+ Project Done'}
                                </button>
                              </>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-right text-slate-500">
                            {new Date(r.createdAt).toLocaleDateString('en-IN')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            ) : tab === 'commissions' ? (
              <div className="space-y-4">
                {commissions.length === 0 ? (
                  <p className="py-6 text-center text-sm text-slate-500">No commissions recorded yet.</p>
                ) : (
                  <div className="overflow-x-auto border border-slate-200 rounded-xl">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-100">
                        <tr>
                          <th className="px-3 py-2.5">Date</th>
                          <th className="px-3 py-2.5">Order / Source</th>
                          <th className="px-3 py-2.5 text-right">Order Amt</th>
                          <th className="px-3 py-2.5 text-right">Comm.</th>
                          <th className="px-3 py-2.5">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {commissions.map((c) => (
                          <tr key={c.id}>
                            <td className="px-3 py-2.5 text-slate-500 whitespace-nowrap">
                              {new Date(c.createdAt).toLocaleDateString('en-IN')}
                            </td>
                            <td className="px-3 py-2.5 font-mono text-slate-800">
                              {c.purchaseId} ({c.purchaseSource.toUpperCase()})
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums">
                              ₹{c.purchaseAmountInr.toLocaleString('en-IN')}
                            </td>
                            <td className="px-3 py-2.5 text-right font-bold text-emerald-700 tabular-nums">
                              ₹{c.commissionAmountInr.toLocaleString('en-IN')}
                            </td>
                            <td className="px-3 py-2.5 font-bold uppercase text-slate-700">{c.status}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {rewards.length > 0 && (
                  <div className="space-y-2">
                    <h4 className="text-xs font-bold text-slate-700">Awarded Rewards &amp; Prizes</h4>
                    {rewards.map((rw) => (
                      <div
                        key={rw.id}
                        className="rounded-xl border border-slate-200 p-3 flex items-center justify-between text-xs"
                      >
                        <div>
                          <p className="font-bold text-slate-900">{rw.title}</p>
                          <p className="text-slate-500">{rw.description}</p>
                        </div>
                        <span className="font-bold text-emerald-700">
                          {rw.type === 'cash_prize' ? `₹${rw.amountInr}` : rw.type.replace('_', ' ')}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : tab === 'wallet' ? (
              <div className="space-y-4">
                <div className="rounded-xl bg-sky-50/70 border border-sky-200/80 p-3 flex flex-wrap items-center gap-4 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-bold text-slate-800">
                    <Wallet className="w-4 h-4 text-[#0A66C2]" />
                    Lifetime: ₹{effectiveWallet.totalLifetimeEarnings.toLocaleString('en-IN')}
                  </span>
                  <span className="text-emerald-700 font-semibold">
                    Available: ₹{effectiveWallet.availableBalance.toLocaleString('en-IN')}
                  </span>
                  <span className="text-amber-700 font-semibold">
                    Pending Comm: ₹{effectiveWallet.pendingCommission.toLocaleString('en-IN')}
                  </span>
                  <span className="text-slate-700 font-semibold">
                    Withdrawn: ₹{effectiveWallet.totalWithdrawn.toLocaleString('en-IN')}
                  </span>
                </div>

                {withdrawals.length === 0 ? (
                  <p className="py-4 text-center text-xs text-slate-500">No withdrawal requests yet.</p>
                ) : (
                  <div className="overflow-x-auto border border-slate-200 rounded-xl">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-100">
                        <tr>
                          <th className="px-3 py-2">Date</th>
                          <th className="px-3 py-2">Method</th>
                          <th className="px-3 py-2 text-right">Amount</th>
                          <th className="px-3 py-2">Status</th>
                          <th className="px-3 py-2">UTR / Note</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {withdrawals.map((w) => (
                          <tr key={w.id}>
                            <td className="px-3 py-2 text-slate-500">
                              {new Date(w.createdAt).toLocaleDateString('en-IN')}
                            </td>
                            <td className="px-3 py-2 font-mono">{w.payoutDetailsMasked}</td>
                            <td className="px-3 py-2 text-right font-bold tabular-nums">
                              ₹{w.amountInr.toLocaleString('en-IN')}
                            </td>
                            <td className="px-3 py-2 font-bold uppercase text-slate-700">{w.status}</td>
                            <td className="px-3 py-2 font-mono text-slate-600">
                              {w.transactionReference || w.adminNote || '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {ledger.length > 0 && (
                  <div className="space-y-1.5">
                    <h4 className="text-xs font-bold text-slate-700">Wallet Ledger Audit Trail</h4>
                    <div className="overflow-x-auto border border-slate-200 rounded-xl">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-100">
                          <tr>
                            <th className="px-3 py-2">Date</th>
                            <th className="px-3 py-2">Event</th>
                            <th className="px-3 py-2 text-right">Amount</th>
                            <th className="px-3 py-2 text-right">Bal After</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {ledger.map((l) => (
                            <tr key={l.id}>
                              <td className="px-3 py-2 text-slate-500 whitespace-nowrap">
                                {new Date(l.createdAt).toLocaleDateString('en-IN')}
                              </td>
                              <td className="px-3 py-2 text-slate-700">{l.description}</td>
                              <td
                                className={`px-3 py-2 text-right font-bold tabular-nums ${
                                  l.amountInr >= 0 ? 'text-emerald-700' : 'text-rose-700'
                                }`}
                              >
                                {l.amountInr > 0 ? `+₹${l.amountInr}` : `₹${l.amountInr}`}
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums">
                                ₹{l.balanceAfterInr}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-5 text-xs">
                {/* Official Digital ID Card & Appointment Letter Controls */}
                <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-bold text-slate-900 flex items-center gap-1.5 text-sm">
                        <IdCard className="w-4 h-4 text-[#0A66C2]" />
                        Official Digital ID Card &amp; Appointment Letter
                      </p>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Preview, regenerate, reissue corrected documents, or revoke with a mandatory
                        audit reason.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {verificationStatus && (
                        <span
                          className={`text-[10px] font-bold uppercase px-2.5 py-1 rounded-full ${
                            verificationStatus === 'VALID' || verificationStatus === 'VERIFIED'
                              ? 'bg-emerald-100 text-emerald-800'
                              : verificationStatus === 'REVOKED'
                              ? 'bg-red-100 text-red-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          Verify:{' '}
                          {verificationStatus === 'VALID' ? 'VERIFIED' : verificationStatus}
                        </span>
                      )}
                      <a
                        href={`/verify-ambassador/${encodeURIComponent(ambassador.ambassadorId)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0A66C2] hover:underline"
                      >
                        Verify Link
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  </div>

                  {/* Active Document Tiles */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-bold text-slate-900">Digital ID Card (CR80)</p>
                        {idCard ? (
                          <p className="font-mono text-[11px] text-slate-600 truncate">
                            {idCard.serialNumber} · v{idCard.version} · {idCard.status.toUpperCase()}
                          </p>
                        ) : (
                          <p className="text-[11px] text-slate-500">Not generated yet</p>
                        )}
                      </div>
                      {idCard && (
                        <button
                          type="button"
                          onClick={() => setPreviewIdCard(idCard)}
                          className="px-2.5 py-1.5 rounded-lg bg-[#0B1F3A] text-white font-semibold cursor-pointer shrink-0"
                        >
                          Preview
                        </button>
                      )}
                    </div>

                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-bold text-slate-900">Appointment Letter (A4)</p>
                        {appointmentLetter ? (
                          <p className="font-mono text-[11px] text-slate-600 truncate">
                            {appointmentLetter.serialNumber} · v{appointmentLetter.version} ·{' '}
                            {appointmentLetter.status.toUpperCase()}
                          </p>
                        ) : (
                          <p className="text-[11px] text-slate-500">Not generated yet</p>
                        )}
                      </div>
                      {appointmentLetter && (
                        <button
                          type="button"
                          onClick={() => setPreviewLetter(appointmentLetter)}
                          className="px-2.5 py-1.5 rounded-lg bg-[#0A66C2] text-white font-semibold cursor-pointer shrink-0"
                        >
                          Preview
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Regenerate / Reissue / Revoke Controls */}
                  <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 space-y-2.5">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <select
                        value={docTypeTarget}
                        onChange={(e) =>
                          setDocTypeTarget(e.target.value as 'both' | 'id_card' | 'appointment_letter')
                        }
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold"
                      >
                        <option value="both">Both ID Card &amp; Letter</option>
                        <option value="id_card">Digital ID Card Only</option>
                        <option value="appointment_letter">Appointment Letter Only</option>
                      </select>
                      <input
                        type="text"
                        value={docReason}
                        onChange={(e) => setDocReason(e.target.value)}
                        placeholder="Reason (required for revocation)"
                        className="sm:col-span-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                      />
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={async () => {
                          setSaving(true);
                          setError(null);
                          setNotice(null);
                          try {
                            const res = await ambassadorService.regenerateAmbassadorDocuments(
                              ambassador.id,
                              {
                                type: docTypeTarget,
                                action: 'regenerate',
                                reason: docReason.trim() || undefined,
                              }
                            );
                            setIdCard(res.idCard);
                            setAppointmentLetter(res.appointmentLetter);
                            setDocuments(res.documents);
                            setVerificationStatus(res.verificationStatus);
                            setDocReason('');
                            setNotice('Official document(s) regenerated successfully.');
                            await onUpdated('Document(s) regenerated.');
                          } catch (err: any) {
                            setError(err?.message || 'Failed to regenerate documents.');
                          } finally {
                            setSaving(false);
                          }
                        }}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-100 font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        Regenerate
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={async () => {
                          setSaving(true);
                          setError(null);
                          setNotice(null);
                          try {
                            const res = await ambassadorService.regenerateAmbassadorDocuments(
                              ambassador.id,
                              {
                                type: docTypeTarget,
                                action: 'reissue',
                                reason: docReason.trim() || 'Reissued with updated details',
                              }
                            );
                            setIdCard(res.idCard);
                            setAppointmentLetter(res.appointmentLetter);
                            setDocuments(res.documents);
                            setVerificationStatus(res.verificationStatus);
                            setDocReason('');
                            setNotice('Corrected document(s) reissued successfully.');
                            await onUpdated('Document(s) reissued.');
                          } catch (err: any) {
                            setError(err?.message || 'Failed to reissue documents.');
                          } finally {
                            setSaving(false);
                          }
                        }}
                        className="px-3 py-1.5 rounded-lg bg-[#0A66C2] text-white hover:bg-[#084c92] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        Reissue Corrected
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={async () => {
                          if (docReason.trim().length < 4) {
                            setError('Please enter a revocation reason (minimum 4 characters).');
                            return;
                          }
                          setSaving(true);
                          setError(null);
                          setNotice(null);
                          try {
                            const res = await ambassadorService.revokeAmbassadorDocuments(
                              ambassador.id,
                              {
                                type: docTypeTarget,
                                reason: docReason.trim(),
                              }
                            );
                            setIdCard(res.idCard);
                            setAppointmentLetter(res.appointmentLetter);
                            setDocuments(res.documents);
                            setVerificationStatus(res.verificationStatus);
                            setDocReason('');
                            setNotice(`Revoked ${res.revokedCount} active document(s).`);
                            await onUpdated('Document(s) revoked.');
                          } catch (err: any) {
                            setError(err?.message || 'Failed to revoke documents.');
                          } finally {
                            setSaving(false);
                          }
                        }}
                        className="px-3 py-1.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <ShieldAlert className="w-3.5 h-3.5" />
                        Revoke
                      </button>
                    </div>
                  </div>

                  {/* Generation History */}
                  {documents.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                        Document History ({documents.length})
                      </p>
                      <div className="max-h-40 overflow-y-auto divide-y divide-slate-100 rounded-lg border border-slate-200">
                        {documents.map((d) => (
                          <div
                            key={d.id}
                            className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] bg-white"
                          >
                            <div className="min-w-0">
                              <span className="font-semibold text-slate-900">
                                {d.type === 'id_card' ? 'ID Card' : 'Appointment Letter'} v{d.version}
                              </span>{' '}
                              <span className="font-mono text-slate-500">{d.serialNumber}</span>
                              <span className="text-slate-400">
                                {' '}
                                · {formatDocumentDisplayDate(d.issuedAt)}
                              </span>
                              {d.revokedReason && (
                                <span className="text-rose-600"> · Revoked: {d.revokedReason}</span>
                              )}
                              {d.reissueReason && !d.revokedReason && (
                                <span className="text-slate-500"> · {d.reissueReason}</span>
                              )}
                            </div>
                            <span
                              className={`font-bold uppercase text-[10px] ${
                                d.status === 'active'
                                  ? 'text-emerald-700'
                                  : d.status === 'revoked'
                                  ? 'text-rose-700'
                                  : 'text-slate-500'
                              }`}
                            >
                              {d.status}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Issue Multi-Type Certificate */}
                <div className="rounded-xl bg-[#F0F7FF] border border-sky-200 p-4 space-y-2.5">
                  <p className="font-bold text-slate-900 flex items-center gap-1.5">
                    <Award className="w-4 h-4 text-[#0A66C2]" />
                    Issue Digital Certificate
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <select
                      value={certTypeToIssue}
                      onChange={(e) => setCertTypeToIssue(e.target.value as AmbassadorCertificateType)}
                      className="flex-1 min-w-[220px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold"
                    >
                      {(Object.keys(CERTIFICATE_TYPE_META) as AmbassadorCertificateType[]).map((t) => (
                        <option key={t} value={t}>
                          {CERTIFICATE_TYPE_META[t].title}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleIssueCertificate()}
                      className="px-4 py-2 rounded-lg bg-[#0A66C2] hover:bg-blue-700 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      Issue Certificate
                    </button>
                  </div>
                </div>

                {/* Issued Certificates */}
                <div className="space-y-2">
                  <h4 className="font-bold text-slate-900">
                    Issued Certificates ({certificates.length})
                  </h4>
                  {certificates.length === 0 ? (
                    <p className="text-slate-500">No certificates issued yet.</p>
                  ) : (
                    <div className="space-y-2">
                      {certificates.map((cert) => {
                        const cType = cert.certificateType || 'appointment';
                        return (
                          <div
                            key={cert.id}
                            className="rounded-xl border border-slate-200 p-3 flex flex-wrap items-center justify-between gap-2"
                          >
                            <div>
                              <p className="font-bold text-slate-900">
                                {CERTIFICATE_TYPE_META[cType]?.title || 'Ambassador Certificate'}
                              </p>
                              <p className="font-mono text-[11px] text-[#0A66C2]">
                                {cert.certificateId} ·{' '}
                                {new Date(cert.issuedAt).toLocaleDateString('en-IN')}
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              <span
                                className={`font-bold uppercase text-[10px] ${
                                  cert.status === 'active' ? 'text-emerald-700' : 'text-rose-700'
                                }`}
                              >
                                {cert.status}
                              </span>
                              <button
                                type="button"
                                onClick={() => setPreviewCert(cert)}
                                className="px-2.5 py-1 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 font-semibold cursor-pointer"
                              >
                                Preview / QR
                              </button>
                              {cert.status === 'active' && (
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() => void handleRevokeCert(cert)}
                                  className="px-2.5 py-1 rounded-lg bg-rose-50 text-rose-700 hover:bg-rose-100 font-semibold cursor-pointer"
                                >
                                  Revoke
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Admin Audit Log */}
                <div className="space-y-2">
                  <h4 className="font-bold text-slate-900 flex items-center gap-1.5">
                    <History className="w-4 h-4 text-slate-600" />
                    Ambassador Audit Trail ({auditLogs.length})
                  </h4>
                  {auditLogs.length === 0 ? (
                    <p className="text-slate-500">No audit logs recorded yet.</p>
                  ) : (
                    <div className="space-y-1.5 max-h-60 overflow-y-auto">
                      {auditLogs.map((log) => (
                        <div
                          key={log.id}
                          className="rounded-lg bg-slate-50 border border-slate-200/80 px-3 py-2 text-[11px]"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-slate-800 uppercase">
                              {log.action.replace(/_/g, ' ')}
                            </span>
                            <span className="text-slate-500">
                              {new Date(log.createdAt).toLocaleString('en-IN')}
                            </span>
                          </div>
                          <p className="text-slate-700 mt-0.5">{log.summary}</p>
                          {log.reason && (
                            <p className="text-slate-500 italic mt-0.5">Reason: {log.reason}</p>
                          )}
                          <p className="text-slate-400 mt-0.5">By: {log.actorEmail || log.actorId}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {previewCert && (
        <AmbassadorCertificateModal
          certificate={previewCert}
          onClose={() => setPreviewCert(null)}
        />
      )}

      {previewIdCard && (
        <AmbassadorIdCardModal
          doc={previewIdCard}
          photoUrlOverride={ambassador.photoUrl}
          onClose={() => setPreviewIdCard(null)}
        />
      )}

      {previewLetter && (
        <AmbassadorAppointmentLetterModal
          doc={previewLetter}
          onClose={() => setPreviewLetter(null)}
        />
      )}
    </>
  );
};
