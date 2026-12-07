import React, { useEffect, useState } from 'react';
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
} from 'lucide-react';
import {
  AuditLogRecord,
  CompanyProfile,
  DomainItem,
  RecruitmentOpportunity,
  TaskSubmission,
  UserProfile,
} from '../types';
import { useAuth } from '../contexts/AuthContext';
import { dataService } from '../services/dataService';
import { exportToCsv } from '../utils/adminUtils';
import { AdminPricingMonetization } from './AdminPricingMonetization';

type AdminSubTab = 'queue' | 'roster' | 'domains' | 'companies' | 'monetization' | 'audit';

export const AdminPortal: React.FC = () => {
  const { user, isAdmin, loading, adminRecord } = useAuth();
  const [subTab, setSubTab] = useState<AdminSubTab>('queue');
  const [submissions, setSubmissions] = useState<TaskSubmission[]>([]);
  const [queueError, setQueueError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [domains, setDomains] = useState<DomainItem[]>([]);
  const [companies, setCompanies] = useState<CompanyProfile[]>([]);
  const [opportunities, setOpportunities] = useState<RecruitmentOpportunity[]>([]);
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

  const [syncingQueue, setSyncingQueue] = useState(false);

  useEffect(() => {
    if (loading || !user || !isAdmin) return;

    const onLoadErr = (e: any) => {
      const detail = e?.detail;
      const opText = detail?.operation ? ` [${detail.operation}]` : '';
      setQueueError(
        `Database queue error (${detail?.code || 'unknown'})${opText}: ${
          detail?.message || 'Permission or connectivity failure'
        }`
      );
    };
    const onLoaded = () => setQueueError(null);
    window.addEventListener('virintern_submissions_load_error', onLoadErr);
    window.addEventListener('virintern_submissions_loaded', onLoaded);

    const unsubSubs = dataService.subscribeSubmissions(undefined, setSubmissions);
    const unsubUsers = dataService.subscribeAllUsers(setUsers);
    const unsubDoms = dataService.subscribeDomains(setDomains);
    const unsubComps = dataService.subscribeCompanies(setCompanies);
    const unsubOpps = dataService.subscribeOpportunities(setOpportunities);
    const unsubAudit = dataService.subscribeAuditLogs(setAuditLogs);

    return () => {
      window.removeEventListener('virintern_submissions_load_error', onLoadErr);
      window.removeEventListener('virintern_submissions_loaded', onLoaded);
      unsubSubs();
      unsubUsers();
      unsubDoms();
      unsubComps();
      unsubOpps();
      unsubAudit();
    };
  }, [loading, user?.uid, isAdmin]);

  const filteredSubmissions = submissions.filter((s) => {
    if (statusFilter === 'all') return true;
    if (statusFilter === 'pending') {
      return s.status === 'submitted' || s.status === 'pending_review' || s.status === 'under_review';
    }
    return s.status === statusFilter;
  });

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

  const pendingCount = submissions.filter(
    (s) => s.status === 'submitted' || s.status === 'pending_review' || s.status === 'under_review'
  ).length;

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

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6 animate-fadeIn">
      {/* Header */}
      <div className="bg-white rounded-2xl border border-[#E0DFDC] p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-indigo-50 border border-indigo-200 flex items-center justify-center text-indigo-700">
            <Shield className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-xl sm:text-2xl font-extrabold text-[#191919]">
                Admin Verification & Operations Portal
              </h1>
              <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-[#057642] text-[10px] font-bold uppercase">
                {adminRecord?.status || 'active'} admin
              </span>
            </div>
            <p className="text-xs text-[#666666]">
              Signed in as {user?.email || user?.uid} • {pendingCount} pending submissions • {users.length} total users
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ['queue', `Verification Queue (${submissions.length})`],
              ['roster', `Student Roster (${users.length})`],
              ['domains', `Domains (${domains.length})`],
              ['companies', `Companies (${companies.length})`],
              ['monetization', 'Pricing & Monetization'],
              ['audit', `Audit Logs (${auditLogs.length})`],
            ] as [AdminSubTab, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubTab(id)}
              className={`px-3.5 py-2 rounded-full text-xs font-semibold transition-colors cursor-pointer ${
                subTab === id
                  ? 'bg-[#0A66C2] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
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
          <div className="lg:col-span-2 bg-white rounded-2xl border border-[#E0DFDC] p-5 space-y-4">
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
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full border border-[#E0DFDC] text-xs font-semibold text-[#191919] hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingQueue ? 'animate-spin' : ''}`} />
                {syncingQueue ? 'Syncing...' : 'Sync Live'}
              </button>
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
            {!selectedSub ? (
              <p className="text-xs text-[#666666]">
                Select any submission from the queue to inspect deliverables, assign a score, and
                approve or request revision.
              </p>
            ) : (
              <div className="space-y-4 text-xs">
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
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: STUDENT ROSTER */}
      {subTab === 'roster' && (
        <div className="bg-white rounded-2xl border border-[#E0DFDC] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-bold text-[#191919]">
              <Users className="w-5 h-5 text-[#0A66C2]" />
              Registered Users ({users.length})
            </div>
            <button
              type="button"
              onClick={handleExportStudents}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-slate-900 text-white text-xs font-semibold cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> Export CSV
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-[#E0DFDC] bg-slate-50 text-slate-500 uppercase">
                  <th className="py-3 px-3">Name</th>
                  <th className="py-3 px-3">Email</th>
                  <th className="py-3 px-3">Role</th>
                  <th className="py-3 px-3">Domain</th>
                  <th className="py-3 px-3">Progress</th>
                  <th className="py-3 px-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => (
                  <tr key={u.uid}>
                    <td className="py-3 px-3 font-semibold text-[#191919]">{u.name}</td>
                    <td className="py-3 px-3 text-[#666666]">{u.email}</td>
                    <td className="py-3 px-3 capitalize">{u.role}</td>
                    <td className="py-3 px-3">{u.selectedDomain || '—'}</td>
                    <td className="py-3 px-3 font-bold text-[#0A66C2]">{u.progress ?? 0}%</td>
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
                  <button
                    type="button"
                    onClick={() => dataService.deleteDomain(d.id)}
                    className="text-red-600 hover:underline cursor-pointer"
                  >
                    Remove
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 4: COMPANIES & OPPORTUNITIES */}
      {subTab === 'companies' && (
        <div className="space-y-6">
          <div className="bg-white rounded-2xl border border-[#E0DFDC] p-5 space-y-4">
            <h2 className="font-bold text-base text-[#191919] flex items-center gap-2">
              <Building2 className="w-5 h-5 text-[#0A66C2]" /> Registered Corporate Partners
            </h2>
            {companies.length === 0 ? (
              <p className="text-xs text-slate-500">No corporate partner registrations yet.</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {companies.map((c) => (
                  <div
                    key={c.id}
                    className="rounded-xl border border-[#E0DFDC] p-4 space-y-2 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-sm text-[#191919]">{c.name}</span>
                      <span className="px-2 py-0.5 rounded-full bg-slate-100 font-semibold uppercase text-[10px]">
                        {c.verificationStatus}
                      </span>
                    </div>
                    <p className="text-[#666666]">
                      {c.industry} • {c.officialEmail}
                    </p>
                    <div className="flex gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => dataService.verifyCompany(c.id, 'approved')}
                        className="px-3 py-1 rounded-full bg-[#057642] text-white font-semibold cursor-pointer"
                      >
                        Approve Partner
                      </button>
                      <button
                        type="button"
                        onClick={() => dataService.verifyCompany(c.id, 'rejected')}
                        className="px-3 py-1 rounded-full bg-red-600 text-white font-semibold cursor-pointer"
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white rounded-2xl border border-[#E0DFDC] p-5 space-y-4">
            <h2 className="font-bold text-base text-[#191919]">
              Recruitment Opportunities Moderation
            </h2>
            {opportunities.length === 0 ? (
              <p className="text-xs text-slate-500">No job postings submitted yet.</p>
            ) : (
              <div className="space-y-3">
                {opportunities.map((opp) => (
                  <div
                    key={opp.id}
                    className="rounded-xl border border-[#E0DFDC] p-4 flex flex-wrap items-center justify-between gap-3 text-xs"
                  >
                    <div>
                      <p className="font-bold text-sm text-[#191919]">
                        {opp.title} — {opp.companyName}
                      </p>
                      <p className="text-[#666666]">{opp.description}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded-full bg-slate-100 uppercase font-bold text-[10px]">
                        {opp.approvalStatus}
                      </span>
                      <button
                        type="button"
                        onClick={() => dataService.reviewOpportunity(opp.id, 'approved')}
                        className="px-3 py-1 rounded-full bg-[#057642] text-white font-semibold cursor-pointer"
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => dataService.reviewOpportunity(opp.id, 'rejected')}
                        className="px-3 py-1 rounded-full bg-red-600 text-white font-semibold cursor-pointer"
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: PRICING & MONETIZATION */}
      {subTab === 'monetization' && (
        <AdminPricingMonetization users={users} />
      )}

      {/* TAB 6: AUDIT LOGS */}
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
