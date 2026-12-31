import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Shield,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Users,
  Download,
  RefreshCw,
  Building2,
  ClipboardList,
  Globe,
  ExternalLink,
  Flag,
  Eye,
  Clock,
  X,
  Briefcase,
  Ban,
  Trash2,
  Search,
  Settings,
} from 'lucide-react';
import {
  AuditLogRecord,
  CompanyProfile,
  CompanyVerificationStatus,
  DomainItem,
  JobApplication,
  RecruitmentOpportunity,
  SystemSettings,
  TaskSubmission,
  UserProfile,
} from '../types';
import { useAuth } from '../contexts/AuthContext';
import { DEFAULT_SETTINGS, dataService } from '../services/dataService';
import { VirInternLogo } from './VirInternLogo';
import { exportToCsv } from '../utils/adminUtils';
import { getSafeExternalHref } from '../utils/urlValidation';
import { AdminPricingMonetization } from './AdminPricingMonetization';
import { AdminDocumentTemplates } from './AdminDocumentTemplates';
import { VeieAdminPanel } from './VeieAdminPanel';
import { AdminUsersPanel } from './AdminUsersPanel';
import { AdminVtuStorePanel } from './AdminVtuStorePanel';
import { AdminAmbassadorPanel } from './AdminAmbassadorPanel';
import { AdminAiControlCenter } from './AdminAiControlCenter';
import { AdminRubricManager } from './AdminRubricManager';
import { UserAvatar } from './UserAvatar';
import { AnimatedCounter, VIRINTERN_EASE } from './MotionPrimitives';

type AdminSubTab = 'queue' | 'roster' | 'domains' | 'templates' | 'companies' | 'monetization' | 'vtu_store' | 'ambassadors' | 'veie' | 'ai_control' | 'rubrics' | 'admins' | 'settings' | 'audit';

export const AdminPortal: React.FC = () => {
  const { user, isAdmin, isSuperAdmin, loading, adminRecord } = useAuth();
  const [subTab, setSubTab] = useState<AdminSubTab>('queue');
  const [queueSearch, setQueueSearch] = useState('');
  const [rosterSearch, setRosterSearch] = useState('');
  const [rosterLimit, setRosterLimit] = useState(25);
  const [submissions, setSubmissions] = useState<TaskSubmission[]>([]);
  const [queueError, setQueueError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [domains, setDomains] = useState<DomainItem[]>([]);
  const [companies, setCompanies] = useState<CompanyProfile[]>([]);
  const [opportunities, setOpportunities] = useState<RecruitmentOpportunity[]>([]);
  const [applications, setApplications] = useState<JobApplication[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);

  // Review state per submission
  const [selectedSub, setSelectedSub] = useState<TaskSubmission | null>(null);
  const [reviewScore, setReviewScore] = useState<number>(90);
  const [reviewFeedback, setReviewFeedback] = useState<string>('');
  const [reviewing, setReviewing] = useState(false);
  const [actionMsg, setActionMsg] = useState('');

  // New Domain form
  const [newDomainName, setNewDomainName] = useState('');
  const [newDomainDesc, setNewDomainDesc] = useState('');
  const [templateFocusDomainId, setTemplateFocusDomainId] = useState<string | undefined>(undefined);

  const [syncingQueue, setSyncingQueue] = useState(false);

  // Company verification queue state
  const [companiesLoading, setCompaniesLoading] = useState(true);
  const [companyQueueError, setCompanyQueueError] = useState<string | null>(null);
  const [companyFilter, setCompanyFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all');
  const [selectedCompanyDetail, setSelectedCompanyDetail] = useState<CompanyProfile | null>(null);
  const [rejectTargetCompany, setRejectTargetCompany] = useState<CompanyProfile | null>(null);
  const [rejectionReasonInput, setRejectionReasonInput] = useState('');
  const [verifyingCompanyId, setVerifyingCompanyId] = useState<string | null>(null);
  const [syncingCompanies, setSyncingCompanies] = useState(false);

  // Recruitment opportunities moderation queue state
  const [oppQueueError, setOppQueueError] = useState<string | null>(null);
  const [oppFilter, setOppFilter] = useState<'all' | 'pending' | 'approved' | 'rejected' | 'suspended'>('all');
  const [moderatingOppId, setModeratingOppId] = useState<string | null>(null);
  const [syncingOpps, setSyncingOpps] = useState(false);
  const [deleteTargetOpp, setDeleteTargetOpp] = useState<RecruitmentOpportunity | null>(null);
  const [deleteReasonInput, setDeleteReasonInput] = useState('');

  // Website settings (MSME registration config)
  const [websiteSettings, setWebsiteSettings] = useState<SystemSettings>(DEFAULT_SETTINGS);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsMsg, setSettingsMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (loading || !user || !isAdmin) return;
    let active = true;

    const onLoadErr = (e: any) => {
      if (!active) return;
      const detail = e?.detail;
      const opText = detail?.operation ? ` [${detail.operation}]` : '';
      setQueueError(
        `Database queue error (${detail?.code || 'unknown'})${opText}: ${
          detail?.message || 'Permission or connectivity failure'
        }`
      );
    };
    const onLoaded = () => {
      if (active) setQueueError(null);
    };
    window.addEventListener('virintern_submissions_load_error', onLoadErr);
    window.addEventListener('virintern_submissions_loaded', onLoaded);

    setCompaniesLoading(true);
    const unsubSubs = dataService.subscribeSubmissions(undefined, (list) => {
      if (active) setSubmissions(list);
    });
    const unsubUsers = dataService.subscribeAllUsers((list) => {
      if (active) setUsers(list);
    });
    const unsubDoms = dataService.subscribeDomains((list) => {
      if (active) setDomains(list);
    });
    const unsubComps = dataService.subscribeCompanies(
      (list, meta) => {
        if (!active) return;
        setCompanies(list);
        setCompaniesLoading(false);
        if (meta?.fromFirestore) {
          setCompanyQueueError(null);
        }
      },
      (err) => {
        if (!active) return;
        setCompanyQueueError(err?.message || 'Unable to load company verification queue.');
        setCompaniesLoading(false);
      },
      isAdmin
    );
    const unsubOpps = dataService.subscribeOpportunities(
      (list) => {
        if (!active) return;
        setOpportunities(list);
        setOppQueueError(null);
      },
      {
        forceAdmin: isAdmin,
        onError: (err) => {
          if (active) {
            setOppQueueError(err?.message || 'Unable to load recruitment opportunities queue.');
          }
        },
      }
    );
    const unsubAudit = dataService.subscribeAuditLogs((list) => {
      if (active) setAuditLogs(list);
    });
    const unsubSettings = dataService.subscribeSettings((val) => {
      if (active) setWebsiteSettings(val);
    });
    const unsubApps = dataService.subscribeApplications(
      (list) => {
        if (active) setApplications(list);
      },
      { forceAdmin: isAdmin }
    );

    return () => {
      active = false;
      window.removeEventListener('virintern_submissions_load_error', onLoadErr);
      window.removeEventListener('virintern_submissions_loaded', onLoaded);
      unsubSubs();
      unsubUsers();
      unsubDoms();
      unsubComps();
      unsubOpps();
      unsubAudit();
      unsubSettings();
      unsubApps();
    };
  }, [loading, user?.uid, isAdmin]);

  const filteredSubmissions = useMemo(() => {
    const q = queueSearch.trim().toLowerCase();
    return submissions.filter((s) => {
      if (statusFilter === 'pending') {
        if (s.status !== 'submitted' && s.status !== 'pending_review' && s.status !== 'under_review') {
          return false;
        }
      } else if (statusFilter !== 'all' && s.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        (s.userName || '').toLowerCase().includes(q) ||
        (s.userEmail || '').toLowerCase().includes(q) ||
        (s.domainName || s.domainId || '').toLowerCase().includes(q) ||
        (s.projectTitle || '').toLowerCase().includes(q)
      );
    });
  }, [submissions, statusFilter, queueSearch]);

  const filteredRosterUsers = useMemo(() => {
    const q = rosterSearch.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        (u.name || '').toLowerCase().includes(q) ||
        (u.email || '').toLowerCase().includes(q) ||
        (u.role || '').toLowerCase().includes(q) ||
        (u.selectedDomain || '').toLowerCase().includes(q)
    );
  }, [users, rosterSearch]);

  const handleReviewDecision = async (decision: 'approved' | 'revision_required' | 'rejected') => {
    if (!selectedSub) return;
    setReviewing(true);
    setActionMsg('');
    try {
      await dataService.reviewSubmission(
        selectedSub.id,
        decision,
        reviewScore,
        reviewFeedback ||
          (decision === 'approved'
            ? 'Verified and approved by administrator.'
            : 'Please revise and resubmit based on rubric requirements.'),
        undefined,
        user?.name || 'VirIntern Admin'
      );
      setActionMsg(
        `Submission ${selectedSub.id} marked as ${decision.toUpperCase()} (${reviewScore}/100).`
      );
      setSelectedSub(null);
    } catch (err: any) {
      setActionMsg(err?.message || 'Verification action failed.');
    } finally {
      setReviewing(false);
    }
  };

  const handleFlag = async (sub: TaskSubmission) => {
    if (!user) return;
    await dataService.flagSubmission(user.uid, sub.id, 'Flagged for manual integrity audit');
    setActionMsg(`Submission ${sub.id} flagged.`);
  };

  const handleCreateDomain = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDomainName.trim()) return;
    const slug = newDomainName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-');
    await dataService.saveDomain({
      id: slug,
      name: newDomainName.trim(),
      slug,
      description: newDomainDesc.trim() || `Virtual internship track in ${newDomainName.trim()}.`,
      icon: 'Code2',
      color: 'from-blue-600 to-indigo-600',
      isActive: true,
      durationDays: 30,
      createdAt: new Date().toISOString(),
    });
    setTemplateFocusDomainId(slug);
    setActionMsg(`Added "${newDomainName.trim()}" and initialized Offer Letter & Certificate templates.`);
    setNewDomainName('');
    setNewDomainDesc('');
  };

  const handleExportStudents = () => {
    exportToCsv(
      'virintern-students.csv',
      ['UID', 'Name', 'Email', 'Role', 'Domain', 'Progress', 'Paid Package'],
      users.map((u) => [
        u.uid,
        u.name,
        u.email,
        u.role,
        u.selectedDomain || '',
        u.progress,
        u.hasPaidPackage ? 'Yes' : 'No',
      ])
    );
  };

  const handleVerifyCompanyAction = async (
    company: CompanyProfile,
    status: CompanyVerificationStatus,
    reason?: string
  ) => {
    setVerifyingCompanyId(company.id);
    setActionMsg('');
    setCompanyQueueError(null);
    try {
      const updated = await dataService.verifyCompany(
        company.id,
        status,
        reason,
        user?.name || user?.email || 'VirIntern Admin'
      );
      setActionMsg(
        `Company "${updated.name}" marked as ${status.toUpperCase()}.${
          status === 'approved' ? ' Recruiter portal tools are now unlocked.' : ''
        }`
      );
      if (selectedCompanyDetail?.id === updated.id) {
        setSelectedCompanyDetail(updated);
      }
      setRejectTargetCompany(null);
      setRejectionReasonInput('');
    } catch (err: any) {
      setCompanyQueueError(err?.message || 'Could not update company verification status.');
    } finally {
      setVerifyingCompanyId(null);
    }
  };

  const pendingCount = submissions.filter(
    (s) => s.status === 'submitted' || s.status === 'pending_review' || s.status === 'under_review'
  ).length;
  const pendingCompaniesCount = companies.filter(
    (c) => c.verificationStatus === 'pending' || c.verificationStatus === 'pending_verification'
  ).length;
  const approvedCompaniesCount = companies.filter(
    (c) => c.verificationStatus === 'approved'
  ).length;
  const rejectedCompaniesCount = companies.filter(
    (c) => c.verificationStatus === 'rejected' || c.verificationStatus === 'suspended'
  ).length;

  const filteredCompanies = companies
    .filter((c) => {
      if (companyFilter === 'pending') {
        return c.verificationStatus === 'pending' || c.verificationStatus === 'pending_verification';
      }
      if (companyFilter === 'approved') return c.verificationStatus === 'approved';
      if (companyFilter === 'rejected') {
        return c.verificationStatus === 'rejected' || c.verificationStatus === 'suspended';
      }
      return true;
    })
    .sort((a, b) => {
      const aPending =
        a.verificationStatus === 'pending' || a.verificationStatus === 'pending_verification'
          ? 0
          : 1;
      const bPending =
        b.verificationStatus === 'pending' || b.verificationStatus === 'pending_verification'
          ? 0
          : 1;
      if (aPending !== bPending) return aPending - bPending;
      return (
        (Date.parse(b.submittedAt || b.createdAt || '') || 0) -
        (Date.parse(a.submittedAt || a.createdAt || '') || 0)
      );
    });

  const handleModerateOpportunity = async (
    opp: RecruitmentOpportunity,
    status: 'approved' | 'rejected' | 'suspended'
  ) => {
    setModeratingOppId(opp.id);
    setActionMsg('');
    setOppQueueError(null);
    try {
      const updated = await dataService.reviewOpportunity(
        opp.id,
        status,
        status === 'approved'
          ? 'Approved for public VirIntern partner opportunities listing.'
          : status === 'suspended'
          ? 'Suspended by VirIntern administrator pending policy or quality review.'
          : 'Rejected by VirIntern administrator during moderation review.',
        user?.name || user?.email || 'VirIntern Admin'
      );
      setActionMsg(
        `Opportunity "${updated.title}" (${updated.companyName}) marked as ${status.toUpperCase()}.`
      );
    } catch (err: any) {
      setOppQueueError(err?.message || 'Could not update opportunity moderation status.');
    } finally {
      setModeratingOppId(null);
    }
  };

  const handleConfirmDeleteOpportunity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleteTargetOpp) return;
    setModeratingOppId(deleteTargetOpp.id);
    setActionMsg('');
    setOppQueueError(null);
    try {
      await dataService.deleteOpportunity(
        deleteTargetOpp.id,
        deleteReasonInput.trim() || `Removed opportunity "${deleteTargetOpp.title}" by administrator.`
      );
      setActionMsg(`Removed opportunity "${deleteTargetOpp.title}" (${deleteTargetOpp.companyName}).`);
      setDeleteTargetOpp(null);
      setDeleteReasonInput('');
    } catch (err: any) {
      setOppQueueError(err?.message || 'Could not delete opportunity posting.');
    } finally {
      setModeratingOppId(null);
    }
  };

  const pendingOppsCount = opportunities.filter((o) => o.approvalStatus === 'pending').length;
  const approvedOppsCount = opportunities.filter((o) => o.approvalStatus === 'approved').length;
  const rejectedOppsCount = opportunities.filter((o) => o.approvalStatus === 'rejected').length;
  const suspendedOppsCount = opportunities.filter((o) => o.approvalStatus === 'suspended').length;

  const applicationsByOppId = applications.reduce<Record<string, number>>((acc, item) => {
    acc[item.opportunityId] = (acc[item.opportunityId] || 0) + 1;
    return acc;
  }, {});

  const filteredOpportunities = opportunities
    .filter((o) => {
      if (oppFilter === 'all') return true;
      return o.approvalStatus === oppFilter;
    })
    .sort((a, b) => {
      const aPending = a.approvalStatus === 'pending' ? 0 : 1;
      const bPending = b.approvalStatus === 'pending' ? 0 : 1;
      if (aPending !== bPending) return aPending - bPending;
      return (
        (Date.parse(b.updatedAt || b.createdAt || '') || 0) -
        (Date.parse(a.updatedAt || a.createdAt || '') || 0)
      );
    });

  if (!loading && (!user || !isAdmin)) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16">
        <div className="bg-white rounded-2xl border border-[#E0DFDC] p-6 text-center space-y-2">
          <AlertTriangle className="w-8 h-8 text-amber-600 mx-auto" />
          <h2 className="text-lg font-bold text-[#191919]">Administrator Access Required</h2>
          <p className="text-xs text-[#666666]">
            Your account does not currently have an active administrator authorization record.
          </p>
        </div>
      </div>
    );
  }

  const approvedSubCount = submissions.filter((s) => s.status === 'approved' || s.status === 'passed').length;
  const revisionSubCount = submissions.filter(
    (s) => s.status === 'revision_required' || s.status === 'rejected'
  ).length;
  const totalSubCount = submissions.length;
  const studentUsersCount = users.filter((u) => u.role === 'student').length;
  const completedStudentsCount = users.filter((u) => u.role === 'student' && (u.progress ?? 0) >= 100).length;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6 animate-fadeIn">
      {/* Header */}
      <div className="vi-card rounded-2xl p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <UserAvatar
            name={user?.name || 'Admin'}
            photoURL={user?.photoURL}
            size="md"
            shape="circle"
          />
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <VirInternLogo variant="icon" size="xs" alt="VirIntern" />
              <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-tight">
                Admin Verification & Operations Portal
              </h1>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-[#057642] text-[10px] font-bold uppercase">
                <Shield className="w-3 h-3" /> {adminRecord?.status || 'active'} admin
              </span>
            </div>
            <p className="text-xs text-slate-600 tabular-nums mt-1">
              Signed in as {user?.email || user?.uid} · {pendingCount} pending submissions · {users.length} total users
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ['queue', `Verification Queue (${submissions.length})`],
              ['roster', `Student Roster (${users.length})`],
              ['domains', `Domains (${domains.length})`],
              ['templates', 'Doc Templates & Certs'],
              [
                'companies',
                pendingCompaniesCount + pendingOppsCount > 0
                  ? `Companies (${companies.length}) · ${pendingCompaniesCount + pendingOppsCount} Pending`
                  : `Companies (${companies.length})`,
              ],
              ['monetization', 'Pricing & Monetization'],
              ['vtu_store', 'VTU Store Management'],
              ['ambassadors', 'Student Ambassadors'],
              ['veie', 'VEIE Integrity'],
              ['ai_control', 'AI Control Center'],
              ['rubrics', 'Rubrics & Marking'],
              ...(isSuperAdmin ? ([['admins', 'Admins']] as [AdminSubTab, string][]) : []),
              ['settings', 'Website Settings'],
              ['audit', `Audit Logs (${auditLogs.length})`],
            ] as [AdminSubTab, string][]
          ).map(([id, label]) => {
            const active = subTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setSubTab(id)}
                className={`relative px-3.5 py-2 rounded-full text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'text-white'
                    : id === 'companies' && pendingCompaniesCount + pendingOppsCount > 0
                    ? 'bg-amber-100 text-amber-900 hover:bg-amber-200'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="admin-portal-tab"
                    transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                    className="absolute inset-0 rounded-full bg-[#0A66C2]"
                    aria-hidden="true"
                  />
                )}
                <span className="relative z-10">{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Real-Data Operations Overview Bar */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="vi-card rounded-2xl p-4">
          <p className="text-[11px] font-semibold text-slate-500">Submission Review Queue</p>
          <p className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
            <AnimatedCounter value={pendingCount} />{' '}
            <span className="text-xs font-semibold text-slate-500">/ {totalSubCount} total</span>
          </p>
          {totalSubCount > 0 && (
            <svg className="w-full h-2 mt-2.5 rounded-full overflow-hidden" viewBox="0 0 100 6" preserveAspectRatio="none" aria-label="Submission review distribution">
              <motion.rect
                x="0"
                y="0"
                initial={{ width: 0 }}
                animate={{ width: (approvedSubCount / totalSubCount) * 100 }}
                transition={{ duration: 0.5, ease: VIRINTERN_EASE }}
                height="6"
                fill="#057642"
              />
              <motion.rect
                initial={{ x: 0, width: 0 }}
                animate={{
                  x: (approvedSubCount / totalSubCount) * 100,
                  width: (pendingCount / totalSubCount) * 100,
                }}
                transition={{ duration: 0.5, ease: VIRINTERN_EASE }}
                y="0"
                height="6"
                fill="#0A66C2"
              />
              <motion.rect
                initial={{ x: 0, width: 0 }}
                animate={{
                  x: ((approvedSubCount + pendingCount) / totalSubCount) * 100,
                  width: (revisionSubCount / totalSubCount) * 100,
                }}
                transition={{ duration: 0.5, ease: VIRINTERN_EASE }}
                y="0"
                height="6"
                fill="#f59e0b"
              />
            </svg>
          )}
        </div>
        <div className="vi-card rounded-2xl p-4">
          <p className="text-[11px] font-semibold text-slate-500">Registered Students</p>
          <p className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
            <AnimatedCounter value={studentUsersCount} />
          </p>
          <p className="text-[11px] text-[#057642] font-semibold mt-1 tabular-nums">
            <AnimatedCounter value={completedStudentsCount} suffix=" reached 100% completion" />
          </p>
        </div>
        <div className="vi-card rounded-2xl p-4">
          <p className="text-[11px] font-semibold text-slate-500">Corporate Partners</p>
          <p className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
            <AnimatedCounter value={approvedCompaniesCount} />{' '}
            <span className="text-xs font-semibold text-slate-500">verified</span>
          </p>
          <p className="text-[11px] text-amber-700 font-semibold mt-1 tabular-nums">
            <AnimatedCounter value={pendingCompaniesCount} suffix=" awaiting approval" />
          </p>
        </div>
        <div className="vi-card rounded-2xl p-4">
          <p className="text-[11px] font-semibold text-slate-500">Opportunities & Applications</p>
          <p className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
            <AnimatedCounter value={approvedOppsCount} />
          </p>
          <p className="text-[11px] text-[#0A66C2] font-semibold mt-1 tabular-nums">
            {applications.length} student applications · {pendingOppsCount} jobs pending
          </p>
        </div>
      </div>

      {queueError && (
        <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800 flex items-start gap-2.5">
          <AlertTriangle className="w-5 h-5 shrink-0 text-red-600" />
          <div>
            <p className="font-bold">Firestore Queue Read Error</p>
            <p className="mt-0.5">{queueError}</p>
          </div>
        </div>
      )}

      {actionMsg && (
        <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-xs font-semibold text-[#0A66C2]">
          {actionMsg}
        </div>
      )}

      {/* TAB 1: VERIFICATION QUEUE */}
      {subTab === 'queue' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 vi-card rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                {['all', 'pending', 'approved', 'revision_required', 'rejected'].map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`px-3 py-1 rounded-full text-xs font-semibold capitalize cursor-pointer ${
                      statusFilter === st
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {st.replace('_', ' ')}
                  </button>
                ))}
              </div>
              <button
                type="button"
                disabled={syncingQueue}
                onClick={async () => {
                  setSyncingQueue(true);
                  try {
                    const fresh = await dataService.getSubmissions();
                    setSubmissions(fresh);
                  } catch (err: any) {
                    setQueueError(err?.message || 'Could not refresh verification queue.');
                  } finally {
                    setSyncingQueue(false);
                  }
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full border border-slate-200 text-xs font-semibold text-slate-900 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingQueue ? 'animate-spin' : ''}`} />
                {syncingQueue ? 'Syncing...' : 'Sync Live'}
              </button>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={queueSearch}
                onChange={(e) => setQueueSearch(e.target.value)}
                placeholder="Search submissions by student name, email, domain, or task title..."
                className="w-full pl-9 pr-3 py-2 rounded-full border border-slate-200 bg-white text-xs focus:outline-none focus:border-[#0A66C2]"
              />
            </div>

            {filteredSubmissions.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                No submissions match this filter.
              </div>
            ) : (
              <div className="space-y-3">
                {filteredSubmissions.map((sub) => (
                  <div
                    key={sub.id}
                    onClick={() => {
                      setSelectedSub(sub);
                      setReviewScore(sub.rubricScore ?? 90);
                      setReviewFeedback(sub.adminFeedback || '');
                    }}
                    className={`rounded-xl border p-4 cursor-pointer transition-all ${
                      selectedSub?.id === sub.id
                        ? 'border-[#0A66C2] bg-blue-50/30 ring-2 ring-blue-100'
                        : 'border-[#E0DFDC] hover:border-[#0A66C2]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-bold text-sm text-[#191919]">
                          {sub.userName || 'Intern'} • Task {sub.taskNumber}
                        </p>
                        <p className="text-xs text-[#666666]">
                          {sub.userEmail} • {sub.domainName || sub.domainId}
                        </p>
                      </div>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase ${
                          sub.status === 'approved'
                            ? 'bg-emerald-100 text-[#057642]'
                            : sub.status === 'revision_required' || sub.status === 'rejected'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-blue-100 text-[#0A66C2]'
                        }`}
                      >
                        {sub.status.replace('_', ' ')}
                      </span>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-3 text-xs text-slate-600">
                      {(sub.githubUrl || sub.repositoryURL) && (
                        <a
                          href={sub.githubUrl || sub.repositoryURL}
                          target="_blank"
                          rel="noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="text-[#0A66C2] hover:underline inline-flex items-center gap-1"
                        >
                          GitHub <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                      {(sub.projectUrl || sub.demoURL) && (
                        <a
                          href={sub.projectUrl || sub.demoURL}
                          target="_blank"
                          rel="noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="text-[#0A66C2] hover:underline inline-flex items-center gap-1"
                        >
                          Live Demo <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                      {sub.socialProofUrl && (
                        <a
                          href={sub.socialProofUrl}
                          target="_blank"
                          rel="noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="text-[#0A66C2] hover:underline inline-flex items-center gap-1"
                        >
                          LinkedIn Proof <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                      {sub.youtubeProofText && (
                        <span>YT: {sub.youtubeProofText}</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Review Panel */}
          <div className="bg-white rounded-2xl border border-[#E0DFDC] p-5 space-y-4 h-fit sticky top-20">
            <h2 className="font-bold text-base text-[#191919]">Manual Verification Panel</h2>
            <AnimatePresence mode="wait">
              {!selectedSub ? (
                <motion.p
                  key="empty-review"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className="text-xs text-[#666666]"
                >
                  Select any submission from the queue to inspect deliverables, assign a score, and
                  approve or request revision.
                </motion.p>
              ) : (
                <motion.div
                  key={selectedSub.id}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.2, ease: VIRINTERN_EASE }}
                  className="space-y-4 text-xs"
                >
                <div className="p-3 rounded-xl bg-slate-50 border border-[#E0DFDC] space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-bold text-sm text-[#191919]">{selectedSub.userName}</p>
                    {selectedSub.attemptNumber && (
                      <span className="px-2 py-0.5 rounded-full bg-slate-200 text-slate-700 text-[10px] font-bold">
                        Attempt #{selectedSub.attemptNumber}
                      </span>
                    )}
                  </div>
                  <p className="text-[#666666]">
                    Task {selectedSub.taskNumber} — {selectedSub.projectTitle}
                  </p>
                  {selectedSub.offerLetterFileName && (
                    <p className="text-[11px] text-emerald-700 font-semibold">
                      Offer Letter: {selectedSub.offerLetterFileName}
                    </p>
                  )}
                  {selectedSub.youtubeProofText && (
                    <p className="text-[11px] text-slate-700">
                      <span className="font-semibold">YouTube Handle:</span>{' '}
                      {selectedSub.youtubeProofText}
                    </p>
                  )}
                  {selectedSub.socialProofUrl && (
                    <a
                      href={selectedSub.socialProofUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[11px] text-[#0A66C2] hover:underline inline-flex items-center gap-1 break-all"
                    >
                      LinkedIn Commencement Post <ExternalLink className="w-3 h-3 shrink-0" />
                    </a>
                  )}
                  {selectedSub.content && (
                    <p className="pt-1.5 border-t border-slate-200 text-slate-700 whitespace-pre-wrap">
                      {selectedSub.content}
                    </p>
                  )}
                </div>

                <div>
                  <label className="block font-bold text-[#191919] mb-1">
                    Rubric Score (0 - 100)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={reviewScore}
                    onChange={(e) => setReviewScore(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC] text-sm font-bold"
                  />
                </div>

                <div>
                  <label className="block font-bold text-[#191919] mb-1">
                    Mentor Feedback
                  </label>
                  <textarea
                    rows={3}
                    value={reviewFeedback}
                    onChange={(e) => setReviewFeedback(e.target.value)}
                    placeholder="Write constructive feedback..."
                    className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC] text-xs"
                  />
                </div>

                <div className="grid grid-cols-1 gap-2">
                  <button
                    type="button"
                    disabled={reviewing}
                    onClick={() => handleReviewDecision('approved')}
                    className="w-full py-2.5 rounded-full bg-[#057642] hover:bg-emerald-800 text-white font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4" /> Approve (+20% Progress)
                  </button>
                  <button
                    type="button"
                    disabled={reviewing}
                    onClick={() => handleReviewDecision('revision_required')}
                    className="w-full py-2 rounded-full bg-amber-500 hover:bg-amber-600 text-white font-semibold cursor-pointer"
                  >
                    Request Revision
                  </button>
                  <button
                    type="button"
                    disabled={reviewing}
                    onClick={() => handleReviewDecision('rejected')}
                    className="w-full py-2 rounded-full bg-red-600 hover:bg-red-700 text-white font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <XCircle className="w-4 h-4" /> Reject
                  </button>
                  <button
                    type="button"
                    onClick={() => handleFlag(selectedSub)}
                    className="w-full py-2 rounded-full border border-[#E0DFDC] text-slate-600 hover:bg-slate-50 font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Flag className="w-3.5 h-3.5" /> Flag Suspicious
                  </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      )}

      {/* TAB 2: STUDENT ROSTER */}
      {subTab === 'roster' && (
        <div className="vi-card rounded-2xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2 font-bold text-slate-900">
              <Users className="w-5 h-5 text-[#0A66C2]" />
              Registered Users ({filteredRosterUsers.length})
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={rosterSearch}
                  onChange={(e) => {
                    setRosterSearch(e.target.value);
                    setRosterLimit(25);
                  }}
                  placeholder="Search user name, email, role..."
                  className="pl-8 pr-3 py-1.5 rounded-full border border-slate-200 bg-white text-xs focus:outline-none focus:border-[#0A66C2]"
                />
              </div>
              <button
                type="button"
                onClick={handleExportStudents}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" /> Export CSV
              </button>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 uppercase">
                  <th className="py-3 px-3">User</th>
                  <th className="py-3 px-3">Email</th>
                  <th className="py-3 px-3">Role</th>
                  <th className="py-3 px-3">Domain</th>
                  <th className="py-3 px-3">Progress</th>
                  <th className="py-3 px-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRosterUsers.slice(0, rosterLimit).map((u) => (
                  <tr key={u.uid} className="hover:bg-slate-50/60">
                    <td className="py-3 px-3">
                      <div className="flex items-center gap-2.5">
                        <UserAvatar name={u.name} photoURL={u.photoURL} size="xs" shape="circle" />
                        <span className="font-semibold text-slate-900">{u.name}</span>
                      </div>
                    </td>
                    <td className="py-3 px-3 text-slate-600">{u.email}</td>
                    <td className="py-3 px-3 capitalize">{u.role}</td>
                    <td className="py-3 px-3">{u.selectedDomain || '—'}</td>
                    <td className="py-3 px-3 font-bold text-[#0A66C2] tabular-nums">{u.progress ?? 0}%</td>
                    <td className="py-3 px-3">
                      <button
                        type="button"
                        onClick={() => dataService.toggleUserSuspension(u.uid)}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-semibold cursor-pointer ${
                          u.isSuspended
                            ? 'bg-red-100 text-red-700'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        {u.isSuspended ? 'Suspended (Restore)' : 'Suspend'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {filteredRosterUsers.length > rosterLimit && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                onClick={() => setRosterLimit((n) => n + 25)}
                className="px-4 py-2 rounded-full border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer tabular-nums"
              >
                Show More ({filteredRosterUsers.length - rosterLimit} remaining)
              </button>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: DOMAINS */}
      {subTab === 'domains' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <form
            onSubmit={handleCreateDomain}
            className="bg-white rounded-2xl border border-[#E0DFDC] p-5 space-y-3 h-fit"
          >
            <h2 className="font-bold text-base text-[#191919] flex items-center gap-2">
              <Globe className="w-4 h-4 text-[#0A66C2]" /> Add New Domain
            </h2>
            <input
              type="text"
              required
              value={newDomainName}
              onChange={(e) => setNewDomainName(e.target.value)}
              placeholder="Domain Title (e.g. Robotics Engineering)"
              className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC] text-xs"
            />
            <textarea
              rows={3}
              value={newDomainDesc}
              onChange={(e) => setNewDomainDesc(e.target.value)}
              placeholder="Track description..."
              className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC] text-xs"
            />
            <button
              type="submit"
              className="w-full py-2 rounded-full bg-[#0A66C2] text-white text-xs font-semibold cursor-pointer"
            >
              Save Domain Track
            </button>
          </form>

          <div className="lg:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-3">
            {domains.map((d) => (
              <div
                key={d.id}
                className="bg-white rounded-xl border border-[#E0DFDC] p-4 flex flex-col justify-between gap-2"
              >
                <div>
                  <p className="font-bold text-sm text-[#191919]">{d.name}</p>
                  <p className="text-xs text-[#666666] mt-1 line-clamp-2">{d.description}</p>
                </div>
                <div className="flex items-center justify-between pt-2 text-xs">
                  <span className="text-slate-500">{d.durationDays} days</span>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setTemplateFocusDomainId(d.id);
                        setSubTab('templates');
                      }}
                      className="text-[#0A66C2] font-semibold hover:underline cursor-pointer"
                    >
                      Edit Doc Templates
                    </button>
                    <button
                      type="button"
                      onClick={() => dataService.deleteDomain(d.id)}
                      className="text-red-600 hover:underline cursor-pointer"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 3B: DOCUMENT TEMPLATES & ISSUED CREDENTIALS */}
      {subTab === 'templates' && (
        <AdminDocumentTemplates
          domains={domains}
          initialDomainId={templateFocusDomainId}
        />
      )}

      {/* TAB 4: COMPANIES & OPPORTUNITIES */}
      {subTab === 'companies' && (
        <div className="space-y-6">
          <div className="bg-white rounded-2xl border border-[#E0DFDC] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-bold text-base text-[#191919] flex items-center gap-2">
                  <Building2 className="w-5 h-5 text-[#0A66C2]" />
                  Company Verification Queue
                </h2>
                <p className="text-xs text-[#666666] mt-0.5">
                  {pendingCompaniesCount} pending review • {approvedCompaniesCount} approved •{' '}
                  {rejectedCompaniesCount} rejected/suspended
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      ['all', `All (${companies.length})`],
                      ['pending', `Pending (${pendingCompaniesCount})`],
                      ['approved', `Approved (${approvedCompaniesCount})`],
                      ['rejected', `Rejected (${rejectedCompaniesCount})`],
                    ] as const
                  ).map(([filterKey, filterLabel]) => (
                    <button
                      key={filterKey}
                      type="button"
                      onClick={() => setCompanyFilter(filterKey)}
                      className={`px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer ${
                        companyFilter === filterKey
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {filterLabel}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={syncingCompanies}
                  onClick={async () => {
                    setSyncingCompanies(true);
                    setCompanyQueueError(null);
                    try {
                      const fresh = await dataService.getCompanies(isAdmin, (fsErr) => {
                        setCompanyQueueError(fsErr.message);
                      });
                      setCompanies(fresh);
                    } catch (err: any) {
                      setCompanyQueueError(err?.message || 'Unable to refresh company registrations.');
                    } finally {
                      setSyncingCompanies(false);
                    }
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full border border-[#E0DFDC] text-xs font-semibold text-[#191919] hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingCompanies ? 'animate-spin' : ''}`} />
                  {syncingCompanies ? 'Syncing...' : 'Sync Live'}
                </button>
              </div>
            </div>

            {companyQueueError && (
              <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                <span>{companyQueueError}</span>
              </div>
            )}

            {companiesLoading && companies.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500">
                Loading company verification requests...
              </div>
            ) : filteredCompanies.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500 border border-dashed border-[#E0DFDC] rounded-xl">
                {companies.length === 0
                  ? 'No corporate partner registrations submitted yet.'
                  : 'No companies match the selected verification status filter.'}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {filteredCompanies.map((c) => {
                  const isPending =
                    c.verificationStatus === 'pending' ||
                    c.verificationStatus === 'pending_verification';
                  const isApproved = c.verificationStatus === 'approved';
                  const isBusy = verifyingCompanyId === c.id;

                  return (
                    <div
                      key={c.id}
                      className={`rounded-xl border p-4 space-y-3 text-xs ${
                        isPending
                          ? 'border-amber-300 bg-amber-50/30'
                          : isApproved
                          ? 'border-emerald-200 bg-white'
                          : 'border-red-200 bg-red-50/20'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <span className="font-bold text-sm text-[#191919]">{c.name}</span>
                          <p className="text-[#666666] mt-0.5">
                            {c.industry}
                            {c.location ? ` • ${c.location}` : ''}
                          </p>
                        </div>
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-bold uppercase text-[10px] shrink-0 ${
                            isApproved
                              ? 'bg-emerald-100 text-[#057642]'
                              : isPending
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-red-100 text-red-700'
                          }`}
                        >
                          {isApproved ? (
                            <CheckCircle2 className="w-3 h-3" />
                          ) : isPending ? (
                            <Clock className="w-3 h-3" />
                          ) : (
                            <XCircle className="w-3 h-3" />
                          )}
                          {c.verificationStatus.replace('_', ' ')}
                        </span>
                      </div>

                      <div className="space-y-1 text-[#444444] bg-white/80 rounded-lg border border-[#E0DFDC] p-2.5">
                        <p>
                          <strong>Official Email:</strong> {c.officialEmail}
                        </p>
                        <p>
                          <strong>Contact:</strong> {c.contactPerson || '—'}
                          {c.designation ? ` (${c.designation})` : ''}
                          {c.contactPhone ? ` • ${c.contactPhone}` : ''}
                        </p>
                        <p>
                          <strong>Reg. Number:</strong> {c.registrationNumber || 'Not provided'}
                          {c.companySize ? ` • Size: ${c.companySize}` : ''}
                        </p>
                        <p>
                          <strong>Submitted:</strong>{' '}
                          {new Date(c.submittedAt || c.createdAt).toLocaleString()}
                        </p>
                      </div>

                      {c.description && (
                        <p className="text-[#666666] line-clamp-2">{c.description}</p>
                      )}

                      {(c.rejectionReason || c.verificationNotes) && (
                        <div className="p-2 rounded-lg bg-slate-100 text-slate-700 text-[11px]">
                          <strong>Admin Note:</strong> {c.rejectionReason || c.verificationNotes}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setSelectedCompanyDetail(c)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full border border-[#E0DFDC] bg-white hover:bg-slate-50 text-[#191919] font-semibold cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" /> View Details
                        </button>
                        {!isApproved && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleVerifyCompanyAction(c, 'approved')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#057642] hover:bg-[#045c34] disabled:opacity-50 text-white font-semibold cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            {isBusy ? 'Saving...' : 'Approve Partner'}
                          </button>
                        )}
                        {c.verificationStatus !== 'rejected' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setRejectTargetCompany(c);
                              setRejectionReasonInput(c.rejectionReason || '');
                            }}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white font-semibold cursor-pointer"
                          >
                            <XCircle className="w-3.5 h-3.5" />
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

          <div className="bg-white rounded-2xl border border-[#E0DFDC] p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-bold text-base text-[#191919] flex items-center gap-2">
                  <Briefcase className="w-5 h-5 text-[#0A66C2]" />
                  Recruitment Opportunities Moderation
                </h2>
                <p className="text-xs text-[#666666] mt-0.5">
                  Review job postings submitted by verified partners before publishing them to students.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex flex-wrap gap-1">
                  {(
                    [
                      ['all', `All (${opportunities.length})`],
                      ['pending', `Pending (${pendingOppsCount})`],
                      ['approved', `Approved (${approvedOppsCount})`],
                      ['rejected', `Rejected (${rejectedOppsCount})`],
                      ['suspended', `Suspended (${suspendedOppsCount})`],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setOppFilter(key)}
                      className={`px-3 py-1 rounded-full text-xs font-semibold cursor-pointer ${
                        oppFilter === key
                          ? 'bg-[#0A66C2] text-white'
                          : key === 'pending' && pendingOppsCount > 0
                          ? 'bg-amber-100 text-amber-900 hover:bg-amber-200'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={syncingOpps}
                  onClick={async () => {
                    setSyncingOpps(true);
                    setOppQueueError(null);
                    try {
                      const [list, appList] = await Promise.all([
                        dataService.getOpportunities(undefined, false, isAdmin, (err) =>
                          setOppQueueError(err.message)
                        ),
                        dataService.getApplications({ forceAdmin: isAdmin }),
                      ]);
                      setOpportunities(list);
                      setApplications(appList);
                    } catch (err: any) {
                      setOppQueueError(err?.message || 'Failed to sync opportunities.');
                    } finally {
                      setSyncingOpps(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[#E0DFDC] bg-white hover:bg-slate-50 text-xs font-semibold text-[#191919] cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingOpps ? 'animate-spin' : ''}`} />
                  {syncingOpps ? 'Syncing...' : 'Sync Live'}
                </button>
              </div>
            </div>

            {oppQueueError && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{oppQueueError}</span>
              </div>
            )}

            {filteredOpportunities.length === 0 ? (
              <p className="text-xs text-slate-500">
                {oppFilter === 'all'
                  ? 'No job postings submitted yet.'
                  : `No ${oppFilter} job postings found.`}
              </p>
            ) : (
              <div className="space-y-3">
                {filteredOpportunities.map((opp) => {
                  const isBusy = moderatingOppId === opp.id;
                  const statusColor =
                    opp.approvalStatus === 'approved'
                      ? 'bg-emerald-100 text-[#057642]'
                      : opp.approvalStatus === 'rejected' || opp.approvalStatus === 'suspended'
                      ? 'bg-red-100 text-red-700'
                      : 'bg-amber-100 text-amber-800';
                  const appCount = applicationsByOppId[opp.id] || 0;
                  const safeExtHref = getSafeExternalHref(opp.externalApplicationUrl);
                  return (
                    <div
                      key={opp.id}
                      className="rounded-xl border border-[#E0DFDC] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs"
                    >
                      <div className="space-y-1 max-w-2xl">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-bold text-sm text-[#191919]">
                            {opp.title} — {opp.companyName}
                          </p>
                          <span className="px-2 py-0.5 rounded-full bg-blue-50 text-[#0A66C2] font-bold text-[10px] tabular-nums">
                            {appCount} {appCount === 1 ? 'Application' : 'Applications'}
                          </span>
                        </div>
                        <p className="text-[#666666] line-clamp-2">{opp.description}</p>
                        <p className="text-slate-500">
                          {opp.employmentType || 'Internship'} • {opp.locationType}
                          {opp.location ? ` (${opp.location})` : ''}
                          {opp.stipendOrSalary ? ` • ${opp.stipendOrSalary}` : ''}
                          {opp.deadline ? ` • Deadline: ${opp.deadline}` : ''}
                          {opp.createdAt ? ` • Submitted: ${new Date(opp.createdAt).toLocaleString()}` : ''}
                        </p>
                        {safeExtHref && (
                          <a
                            href={safeExtHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[#0A66C2] hover:underline font-semibold"
                          >
                            External URL: {safeExtHref} <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`px-2.5 py-0.5 rounded-full uppercase font-bold text-[10px] ${statusColor}`}>
                          {opp.approvalStatus}
                        </span>
                        {opp.approvalStatus !== 'approved' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleModerateOpportunity(opp, 'approved')}
                            className="px-3 py-1.5 rounded-full bg-[#057642] hover:bg-[#045c34] disabled:opacity-50 text-white font-semibold cursor-pointer"
                          >
                            {isBusy ? 'Saving...' : opp.approvalStatus === 'suspended' ? 'Reactivate' : 'Approve'}
                          </button>
                        )}
                        {opp.approvalStatus === 'pending' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleModerateOpportunity(opp, 'rejected')}
                            className="px-3 py-1.5 rounded-full bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white font-semibold cursor-pointer"
                          >
                            Reject
                          </button>
                        )}
                        {opp.approvalStatus === 'approved' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleModerateOpportunity(opp, 'suspended')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-semibold cursor-pointer"
                          >
                            <Ban className="w-3 h-3" /> Suspend
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setDeleteTargetOpp(opp);
                            setDeleteReasonInput('');
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full border border-red-200 text-red-700 hover:bg-red-50 disabled:opacity-50 font-semibold cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" /> Remove
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Company Full Details Modal */}
      {selectedCompanyDetail && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl border border-[#E0DFDC] shadow-2xl w-full max-w-xl overflow-hidden my-auto max-h-[90dvh] flex flex-col">
            <div className="px-5 sm:px-6 py-4 border-b border-[#E0DFDC] flex items-center justify-between gap-2 bg-slate-50 shrink-0">
              <div className="min-w-0">
                <h3 className="font-bold text-base text-[#191919] truncate">
                  {selectedCompanyDetail.name}
                </h3>
                <p className="text-xs text-[#666666] truncate">
                  Company UID: <code>{selectedCompanyDetail.id}</code>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedCompanyDetail(null)}
                className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 sm:p-6 space-y-4 text-xs overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 border border-[#E0DFDC] rounded-xl p-4">
                <div>
                  <span className="text-slate-500 block">Verification Status</span>
                  <strong className="uppercase text-[#191919]">
                    {selectedCompanyDetail.verificationStatus.replace('_', ' ')}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Official Email</span>
                  <strong className="text-[#191919]">{selectedCompanyDetail.officialEmail}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Industry</span>
                  <strong className="text-[#191919]">{selectedCompanyDetail.industry}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Location</span>
                  <strong className="text-[#191919]">
                    {selectedCompanyDetail.location || 'Not provided'}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Registration / CIN / GSTIN</span>
                  <strong className="text-[#191919]">
                    {selectedCompanyDetail.registrationNumber || 'Not provided'}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Company Size</span>
                  <strong className="text-[#191919]">
                    {selectedCompanyDetail.companySize || 'Not specified'}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Contact Person</span>
                  <strong className="text-[#191919]">
                    {selectedCompanyDetail.contactPerson} ({selectedCompanyDetail.designation})
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Contact Phone</span>
                  <strong className="text-[#191919]">
                    {selectedCompanyDetail.contactPhone || 'Not provided'}
                  </strong>
                </div>
              </div>

              {getSafeExternalHref(selectedCompanyDetail.website) && (
                <div>
                  <span className="text-slate-500 block mb-1">Website</span>
                  <a
                    href={getSafeExternalHref(selectedCompanyDetail.website)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[#0A66C2] hover:underline inline-flex items-center gap-1 break-all"
                  >
                    {selectedCompanyDetail.website} <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              )}

              {getSafeExternalHref(selectedCompanyDetail.verificationDocumentUrl) && (
                <div>
                  <span className="text-slate-500 block mb-1">Supporting Document / LinkedIn</span>
                  <a
                    href={getSafeExternalHref(selectedCompanyDetail.verificationDocumentUrl)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[#0A66C2] hover:underline inline-flex items-center gap-1 break-all"
                  >
                    {selectedCompanyDetail.verificationDocumentUrl}{' '}
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              )}

              <div>
                <span className="text-slate-500 block mb-1">Company Overview & Hiring Goals</span>
                <p className="text-[#191919] bg-slate-50 border border-[#E0DFDC] rounded-xl p-3">
                  {selectedCompanyDetail.description || 'No description provided.'}
                </p>
              </div>

              {(selectedCompanyDetail.rejectionReason || selectedCompanyDetail.verificationNotes) && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-950">
                  <strong>Latest Review Note:</strong>{' '}
                  {selectedCompanyDetail.rejectionReason || selectedCompanyDetail.verificationNotes}
                </div>
              )}

              <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-[#E0DFDC]">
                {selectedCompanyDetail.verificationStatus !== 'approved' && (
                  <button
                    type="button"
                    disabled={verifyingCompanyId === selectedCompanyDetail.id}
                    onClick={() => handleVerifyCompanyAction(selectedCompanyDetail, 'approved')}
                    className="px-4 py-2 rounded-full bg-[#057642] text-white font-semibold cursor-pointer disabled:opacity-50"
                  >
                    Approve Company
                  </button>
                )}
                {selectedCompanyDetail.verificationStatus !== 'rejected' && (
                  <button
                    type="button"
                    disabled={verifyingCompanyId === selectedCompanyDetail.id}
                    onClick={() => {
                      const target = selectedCompanyDetail;
                      setSelectedCompanyDetail(null);
                      setRejectTargetCompany(target);
                      setRejectionReasonInput(target.rejectionReason || '');
                    }}
                    className="px-4 py-2 rounded-full bg-red-600 text-white font-semibold cursor-pointer disabled:opacity-50"
                  >
                    Reject with Reason
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Company Rejection Reason Modal */}
      {rejectTargetCompany && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl border border-[#E0DFDC] shadow-2xl w-full max-w-md overflow-hidden my-auto max-h-[90dvh] overflow-y-auto">
            <div className="px-6 py-4 border-b border-[#E0DFDC] flex items-center justify-between bg-red-50">
              <h3 className="font-bold text-sm text-red-900">
                Reject Verification: {rejectTargetCompany.name}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setRejectTargetCompany(null);
                  setRejectionReasonInput('');
                }}
                className="p-1 rounded-lg text-red-700 hover:bg-red-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!rejectionReasonInput.trim()) return;
                handleVerifyCompanyAction(
                  rejectTargetCompany,
                  'rejected',
                  rejectionReasonInput.trim()
                );
              }}
              className="p-6 space-y-4 text-xs"
            >
              <p className="text-[#666666]">
                Provide a clear rejection reason so the company representative knows what to correct
                and resubmit.
              </p>
              <textarea
                rows={3}
                required
                value={rejectionReasonInput}
                onChange={(e) => setRejectionReasonInput(e.target.value)}
                placeholder="e.g. Official work domain email does not match company website, or registration number could not be verified."
                className="w-full px-3 py-2.5 rounded-xl border border-[#E0DFDC]"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setRejectTargetCompany(null);
                    setRejectionReasonInput('');
                  }}
                  className="px-4 py-2 rounded-full border border-[#E0DFDC] font-semibold text-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!rejectionReasonInput.trim() || verifyingCompanyId === rejectTargetCompany.id}
                  className="px-4 py-2 rounded-full bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white font-semibold cursor-pointer"
                >
                  {verifyingCompanyId === rejectTargetCompany.id
                    ? 'Rejecting...'
                    : 'Confirm Rejection'}
                </button>
                </div>
              </form>
            </div>
          </div>
      )}

      {/* Opportunity Delete Confirmation Modal */}
      {deleteTargetOpp && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl border border-[#E0DFDC] shadow-2xl w-full max-w-md overflow-hidden my-auto max-h-[90dvh] overflow-y-auto">
            <div className="px-6 py-4 border-b border-[#E0DFDC] flex items-center justify-between bg-red-50">
              <h3 className="font-bold text-sm text-red-900">
                Remove Opportunity: {deleteTargetOpp.title}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setDeleteTargetOpp(null);
                  setDeleteReasonInput('');
                }}
                className="p-1 rounded-lg text-red-700 hover:bg-red-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleConfirmDeleteOpportunity} className="p-6 space-y-4 text-xs">
              <p className="text-[#666666]">
                Removing this opportunity permanently deletes the listing from public discovery. Existing audit records will log this action.
              </p>
              <textarea
                rows={3}
                value={deleteReasonInput}
                onChange={(e) => setDeleteReasonInput(e.target.value)}
                placeholder="Optional audit reason (e.g. Duplicate posting, misleading terms, expired role)"
                className="w-full px-3 py-2.5 rounded-xl border border-[#E0DFDC]"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setDeleteTargetOpp(null);
                    setDeleteReasonInput('');
                  }}
                  className="px-4 py-2 rounded-full border border-[#E0DFDC] font-semibold text-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={moderatingOppId === deleteTargetOpp.id}
                  className="px-4 py-2 rounded-full bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white font-semibold cursor-pointer"
                >
                  {moderatingOppId === deleteTargetOpp.id ? 'Removing...' : 'Confirm Remove'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* TAB 5: PRICING & MONETIZATION */}
      {subTab === 'monetization' && (
        <AdminPricingMonetization users={users} />
      )}

      {/* TAB 5b: VTU EXAM PREPARATION STORE MANAGEMENT */}
      {subTab === 'vtu_store' && <AdminVtuStorePanel />}

      {/* TAB 5c: STUDENT AMBASSADORS MANAGEMENT */}
      {subTab === 'ambassadors' && <AdminAmbassadorPanel />}

      {/* TAB 6: VEIE CRYPTOGRAPHIC EVIDENCE & BENCHMARKS */}
      {subTab === 'veie' && <VeieAdminPanel />}

      {/* TAB 6a: MULTI-PROVIDER AI EVALUATION CONTROL CENTER */}
      {subTab === 'ai_control' && <AdminAiControlCenter />}

      {/* TAB 6a2: CONFIGURABLE RUBRIC MARKING ENGINE */}
      {subTab === 'rubrics' && <AdminRubricManager />}

      {/* TAB 6b: SUPER ADMIN MANAGEMENT */}
      {subTab === 'admins' && <AdminUsersPanel />}

      {/* TAB 6c: WEBSITE SETTINGS */}
      {subTab === 'settings' && (
        <div className="bg-white rounded-2xl border border-[#E0DFDC] p-5 sm:p-6 space-y-5 max-w-2xl">
          <div className="space-y-1">
            <div className="flex items-center gap-2 font-bold text-[#191919]">
              <Settings className="w-5 h-5 text-[#0A66C2]" />
              Website Settings — MSME Registration
            </div>
            <p className="text-xs text-slate-500">
              Configure the MSME / Udyam Registration badge displayed in the VirIntern website footer.
              Leave the registration number blank or toggle display off to hide the section.
            </p>
          </div>

          <form
            className="space-y-4"
            onSubmit={async (e) => {
              e.preventDefault();
              setSavingSettings(true);
              setSettingsMsg(null);
              try {
                await dataService.saveSettings({
                  ...websiteSettings,
                  msmeEnabled: websiteSettings.msmeEnabled !== false,
                  msmeRegistrationNumber: String(websiteSettings.msmeRegistrationNumber ?? '').trim().toUpperCase(),
                  msmeEnterpriseType: String(websiteSettings.msmeEnterpriseType ?? '').trim(),
                });
                setSettingsMsg({ type: 'success', text: 'Website settings saved successfully.' });
              } catch (err: any) {
                setSettingsMsg({
                  type: 'error',
                  text: err?.message || 'Unable to save website settings. Confirm admin permissions in Firestore rules.',
                });
              } finally {
                setSavingSettings(false);
              }
            }}
          >
            <label className="flex items-center gap-2.5 text-sm font-medium text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={websiteSettings.msmeEnabled !== false}
                onChange={(e) =>
                  setWebsiteSettings((prev) => ({ ...prev, msmeEnabled: e.target.checked }))
                }
                className="rounded border-slate-300 text-[#0A66C2] focus:ring-[#0A66C2]"
              />
              <span>Show MSME Registration badge in website footer</span>
            </label>

            <div className="space-y-1.5">
              <label
                htmlFor="msme-udyam-number"
                className="block text-xs font-semibold text-slate-700"
              >
                Udyam Registration Number
              </label>
              <input
                id="msme-udyam-number"
                type="text"
                value={websiteSettings.msmeRegistrationNumber ?? ''}
                onChange={(e) =>
                  setWebsiteSettings((prev) => ({
                    ...prev,
                    msmeRegistrationNumber: e.target.value,
                  }))
                }
                placeholder="Enter official Udyam Registration Number"
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0A66C2]/30 focus:border-[#0A66C2]"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="msme-enterprise-type"
                className="block text-xs font-semibold text-slate-700"
              >
                Enterprise Type (optional)
              </label>
              <input
                id="msme-enterprise-type"
                type="text"
                value={websiteSettings.msmeEnterpriseType ?? ''}
                onChange={(e) =>
                  setWebsiteSettings((prev) => ({
                    ...prev,
                    msmeEnterpriseType: e.target.value,
                  }))
                }
                placeholder="e.g. Micro, Small, or Medium"
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0A66C2]/30 focus:border-[#0A66C2]"
              />
            </div>

            {settingsMsg && (
              <div
                className={`rounded-xl px-3.5 py-2.5 text-xs font-medium border ${
                  settingsMsg.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-rose-50 border-rose-200 text-rose-800'
                }`}
              >
                {settingsMsg.text}
              </div>
            )}

            <div className="flex items-center gap-3 pt-1">
              <button
                type="submit"
                disabled={savingSettings}
                className="px-4 py-2 rounded-xl bg-[#0A66C2] hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                {savingSettings ? 'Saving...' : 'Save Website Settings'}
              </button>
              <a
                href="https://udyamregistration.gov.in/Udyam_Verify.aspx"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#0A66C2] hover:underline"
              >
                <span>Open Udyam Verification Portal</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </form>
        </div>
      )}

      {/* TAB 7: AUDIT LOGS */}
      {subTab === 'audit' && (
        <div className="bg-white rounded-2xl border border-[#E0DFDC] p-5 space-y-3">
          <div className="flex items-center gap-2 font-bold text-[#191919]">
            <ClipboardList className="w-5 h-5 text-[#0A66C2]" />
            Immutable Admin Audit Logs
          </div>
          {auditLogs.length === 0 ? (
            <p className="text-xs text-slate-500">No audit entries recorded yet.</p>
          ) : (
            <div className="divide-y divide-slate-100 text-xs">
              {auditLogs.map((log) => (
                <div key={log.id} className="py-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-bold text-[#191919]">{log.action}</span>
                    <span className="text-slate-500"> • Target: {log.targetId}</span>
                    {log.reason && <p className="text-[#666666] mt-0.5">{log.reason}</p>}
                  </div>
                  <span className="text-slate-400">
                    {new Date(log.timestamp).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
