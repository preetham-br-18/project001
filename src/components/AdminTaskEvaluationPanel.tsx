import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Flag,
  History,
  Lock,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  XCircle,
} from 'lucide-react';
import type { AuditLogRecord, DomainItem, TaskSubmission } from '../types';
import { dataService } from '../services/dataService';
import { generateStudentTasks } from '../services/domainProjectsService';
import { getSafeExternalHref } from '../utils/urlValidation';
import { formatSubmittedLinksForDisplay } from '../utils/domainSubmissionConfig';
import {
  downloadAuthenticatedSubmissionFile,
  formatFileSize,
} from '../utils/submissionFileClient';
import {
  computePercentage,
  getEvaluationSourceBadge,
  getEvaluationStatusMeta,
  isEvaluationPublished,
  resolveEvaluationSource,
  validateManualMarks,
} from '../utils/manualEvaluation';

interface AdminTaskEvaluationPanelProps {
  submissions: TaskSubmission[];
  domains: DomainItem[];
  adminName: string;
  onRefresh: () => Promise<void>;
  onFlagSuspicious: (sub: TaskSubmission) => Promise<void>;
  onSubmissionUpdated: (updated: TaskSubmission) => void;
}

type FilterKey =
  | 'all'
  | 'pending_review'
  | 'under_review'
  | 'approved'
  | 'rejected'
  | 'revision_required';

export const AdminTaskEvaluationPanel: React.FC<AdminTaskEvaluationPanelProps> = ({
  submissions,
  domains,
  adminName,
  onRefresh,
  onFlagSuspicious,
  onSubmissionUpdated,
}) => {
  const [filter, setFilter] = useState<FilterKey>('all');
  const [search, setSearch] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Evaluation form state
  const [marksInput, setMarksInput] = useState<string>('');
  const [maxMarksInput, setMaxMarksInput] = useState<string>('100');
  const [feedbackInput, setFeedbackInput] = useState<string>('');
  const [revisionInput, setRevisionInput] = useState<string>('');
  const [privateNotesInput, setPrivateNotesInput] = useState<string>('');

  const [submittingAction, setSubmittingAction] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  // Audit history state
  const [historyLoading, setHistoryLoading] = useState(false);
  const [auditHistory, setAuditHistory] = useState<NonNullable<TaskSubmission['evaluationHistory']>>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);

  const selectedSub = useMemo(
    () => submissions.find((s) => (s.id || s.submissionId) === selectedId) || null,
    [submissions, selectedId]
  );

  // Counts by status
  const counts = useMemo(() => {
    const out = {
      all: submissions.length,
      pending_review: 0,
      under_review: 0,
      approved: 0,
      rejected: 0,
      revision_required: 0,
    };
    for (const s of submissions) {
      const st = String(s.status || 'submitted').toLowerCase();
      if (st === 'submitted' || st === 'pending_review' || st === 'draft') {
        out.pending_review++;
      } else if (st === 'under_review') {
        out.under_review++;
      } else if (st === 'approved' || st === 'passed') {
        out.approved++;
      } else if (st === 'rejected') {
        out.rejected++;
      } else if (st === 'revision_required') {
        out.revision_required++;
      }
    }
    return out;
  }, [submissions]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return submissions.filter((s) => {
      const st = String(s.status || 'submitted').toLowerCase();
      if (filter === 'pending_review') {
        if (!['submitted', 'pending_review', 'draft'].includes(st)) return false;
      } else if (filter === 'under_review') {
        if (st !== 'under_review') return false;
      } else if (filter === 'approved') {
        if (st !== 'approved' && st !== 'passed') return false;
      } else if (filter === 'rejected') {
        if (st !== 'rejected') return false;
      } else if (filter === 'revision_required') {
        if (st !== 'revision_required') return false;
      }

      if (!q) return true;
      return (
        String(s.userName || '').toLowerCase().includes(q) ||
        String(s.userId || '').toLowerCase().includes(q) ||
        String(s.userEmail || '').toLowerCase().includes(q) ||
        String(s.projectTitle || '').toLowerCase().includes(q) ||
        String(s.domainName || '').toLowerCase().includes(q) ||
        String(s.taskNumber || '').includes(q)
      );
    });
  }, [submissions, filter, search]);

  // Populate form when selecting a submission
  const handleSelectSubmission = (sub: TaskSubmission) => {
    const id = sub.id || sub.submissionId || '';
    setSelectedId(id);
    setFormError(null);
    setFormSuccess(null);

    const maxM =
      typeof sub.draftMaxMarks === 'number' && sub.draftMaxMarks > 0
        ? sub.draftMaxMarks
        : typeof sub.maxMarks === 'number' && sub.maxMarks > 0
        ? sub.maxMarks
        : 100;
    setMaxMarksInput(String(maxM));

    if (typeof sub.draftMarks === 'number') {
      setMarksInput(String(sub.draftMarks));
    } else if (typeof sub.marksAwarded === 'number') {
      setMarksInput(String(sub.marksAwarded));
    } else if (typeof sub.rubricScore === 'number' && isEvaluationPublished(sub)) {
      setMarksInput(String(sub.rubricScore));
    } else {
      setMarksInput('');
    }

    setFeedbackInput(sub.draftFeedback ?? sub.adminFeedback ?? '');
    setRevisionInput(sub.draftRevisionInstructions ?? sub.revisionInstructions ?? '');
    setPrivateNotesInput(sub.privateAdminNotes ?? '');
  };

  useEffect(() => {
    if (!selectedId) {
      setAuditHistory([]);
      setAuditLogs([]);
      return;
    }
    let active = true;
    setHistoryLoading(true);
    dataService
      .getSubmissionAuditHistory(selectedId)
      .then((res) => {
        if (!active) return;
        setAuditHistory(res.history);
        setAuditLogs(res.auditLogs);
      })
      .catch(() => {
        if (!active) return;
        setAuditHistory(selectedSub?.evaluationHistory || []);
        setAuditLogs([]);
      })
      .finally(() => {
        if (active) setHistoryLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedId]);

  // Look up original task description & requirements for the selected submission
  const taskDefinition = useMemo(() => {
    if (!selectedSub) return null;
    try {
      const domainMatch = domains.find(
        (d) =>
          d.id === selectedSub.domainId ||
          d.name?.toLowerCase() === String(selectedSub.domainName || '').toLowerCase()
      );
      const tasks = generateStudentTasks(
        selectedSub.domainId || selectedSub.domainName || 'general',
        domainMatch?.name || selectedSub.domainName || 'Virtual Internship'
      );
      return tasks.find((t) => t.taskNumber === Number(selectedSub.taskNumber || 1)) || null;
    } catch {
      return null;
    }
  }, [selectedSub, domains]);

  // Live mark validation
  const liveValidation = useMemo(() => {
    if (marksInput.trim() === '') return null;
    return validateManualMarks(marksInput, maxMarksInput);
  }, [marksInput, maxMarksInput]);

  const handleSync = async () => {
    setSyncing(true);
    setFormError(null);
    try {
      await onRefresh();
    } catch (err: any) {
      setFormError(err?.message || 'Could not refresh submissions.');
    } finally {
      setSyncing(false);
    }
  };

  const handleEvaluate = async (
    action: 'draft' | 'under_review' | 'approved' | 'revision_required' | 'rejected'
  ) => {
    if (!selectedSub) return;
    setFormError(null);
    setFormSuccess(null);

    const requiresPublishedMarks =
      action === 'approved' || action === 'revision_required' || action === 'rejected';

    if (requiresPublishedMarks || marksInput.trim() !== '') {
      const check = validateManualMarks(marksInput, maxMarksInput);
      if (!check.valid) {
        setFormError(check.error || 'Please enter valid marks within the maximum limit.');
        return;
      }
    }

    if (action === 'revision_required' && !revisionInput.trim() && !feedbackInput.trim()) {
      setFormError('Please provide revision instructions or evaluation feedback before requesting a revision.');
      return;
    }

    setSubmittingAction(action);
    try {
      const maxNum = Number(maxMarksInput) > 0 ? Number(maxMarksInput) : 100;
      const res = await dataService.evaluateSubmissionManually({
        submission: selectedSub,
        action,
        marksAwarded: marksInput.trim() !== '' ? Number(marksInput) : undefined,
        maxMarks: maxNum,
        feedback: feedbackInput.trim(),
        revisionInstructions: revisionInput.trim(),
        privateAdminNotes: privateNotesInput.trim(),
        adminName,
        publish: requiresPublishedMarks,
      });

      onSubmissionUpdated(res.submission);

      const actionLabel =
        action === 'draft'
          ? 'Evaluation saved as unpublished draft (hidden from student & leaderboard).'
          : action === 'under_review'
          ? 'Submission marked as Under Review (unpublished).'
          : action === 'approved'
          ? 'Evaluation published & submission approved. Leaderboard and student notifications updated.'
          : action === 'revision_required'
          ? 'Revision requested and student notified.'
          : 'Submission rejected and student notified.';

      setFormSuccess(actionLabel);

      // Reload audit history immediately
      const subId = res.submission.id || res.submission.submissionId || '';
      if (subId) {
        dataService
          .getSubmissionAuditHistory(subId)
          .then((h) => {
            setAuditHistory(h.history);
            setAuditLogs(h.auditLogs);
          })
          .catch(() => {});
      }
    } catch (err: any) {
      setFormError(err?.message || 'Failed to save manual evaluation.');
    } finally {
      setSubmittingAction(null);
    }
  };

  const [downloadingFileId, setDownloadingFileId] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const getQuickActionLabel = (fieldKey: string, fallback: string) => {
    if (fieldKey === 'github_repo') return 'Open Repository';
    if (fieldKey === 'live_url') return 'Visit Live Website';
    if (fieldKey === 'figma_url') return 'Open Figma Design';
    if (fieldKey === 'colab_notebook') return 'Open Notebook';
    if (fieldKey === 'demo_video' || fieldKey === 'pitch_video') return 'Watch Video';
    return fallback;
  };

  const renderLinks = (sub: TaskSubmission) => {
    const links: { label: string; href: string }[] = [];
    const seen = new Set<string>();
    const pushUnique = (label: string, raw?: string) => {
      const safe = getSafeExternalHref(raw);
      if (!safe) return;
      const norm = safe.replace(/\/+$/, '').toLowerCase();
      if (seen.has(norm)) return;
      seen.add(norm);
      links.push({ label, href: safe });
    };

    for (const item of formatSubmittedLinksForDisplay(sub.submittedLinks)) {
      pushUnique(`${getQuickActionLabel(item.fieldKey, item.label)}`, item.url);
    }

    const candidates: Array<[string, string | undefined]> = [
      ['Open Repository', sub.githubUrl || sub.repositoryURL],
      ['Visit Live Website', sub.projectUrl || sub.demoURL],
      ['Google Drive', sub.driveURL],
      ['LinkedIn / Social Proof', sub.socialProofUrl || sub.linkedinProofUrl],
      ['Offer Letter File', sub.offerLetterFileUrl || sub.offerLetterUrl || sub.letterFileUrl],
      ['PDF Deliverable', sub.pdfUrl],
      ['Image Deliverable', sub.imageUrl],
    ];
    for (const [label, raw] of candidates) {
      pushUnique(label, raw);
    }
    if (Array.isArray(sub.fileUrls)) {
      sub.fileUrls.forEach((u, idx) => {
        pushUnique(`Attachment ${idx + 1}`, u);
      });
    }
    return links;
  };

  const filterTabs: Array<{ key: FilterKey; label: string; count: number }> = [
    { key: 'all', label: 'All submissions', count: counts.all },
    { key: 'pending_review', label: 'Pending review', count: counts.pending_review },
    { key: 'under_review', label: 'Under review', count: counts.under_review },
    { key: 'approved', label: 'Approved', count: counts.approved },
    { key: 'rejected', label: 'Rejected', count: counts.rejected },
    { key: 'revision_required', label: 'Revision requested', count: counts.revision_required },
  ];

  return (
    <div className="space-y-5">
      {/* Section Header */}
      <div className="vi-card rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <ClipboardCheck className="w-5 h-5 text-[#0A66C2]" />
            <h2 className="text-base sm:text-lg font-extrabold tracking-tight text-slate-900">
              TASK SUBMISSION EVALUATION
            </h2>
          </div>
          <p className="text-xs text-slate-600">
            Review student deliverables manually, assign marks within the task maximum, save private drafts, and publish official evaluations.
          </p>
        </div>

        <button
          type="button"
          onClick={handleSync}
          disabled={syncing}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-slate-200 bg-white text-xs font-semibold text-slate-900 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
          {syncing ? 'Syncing...' : 'Sync Live'}
        </button>
      </div>

      {/* Filters + Search */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-7 vi-card rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap gap-1.5">
            {filterTabs.map((t) => {
              const active = filter === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setFilter(t.key)}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#0A66C2] text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {t.label} ({t.count})
                </button>
              );
            })}
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by student name, student ID, email, domain, or task..."
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 bg-white text-xs focus:outline-none focus:border-[#0A66C2]"
            />
          </div>

          {filtered.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500 border border-dashed border-slate-200 rounded-xl">
              No submissions match the selected filter.
            </div>
          ) : (
            <div className="space-y-3 max-h-[720px] overflow-y-auto pr-1">
              {filtered.map((sub) => {
                const subId = sub.id || sub.submissionId || '';
                const isSelected = subId === selectedId;
                const statusMeta = getEvaluationStatusMeta(sub.status);
                const source = resolveEvaluationSource(sub);
                const sourceBadge = getEvaluationSourceBadge(source);
                const published = isEvaluationPublished(sub);
                const hasDraft = typeof sub.draftMarks === 'number' || Boolean(sub.draftFeedback);
                const linksCount = renderLinks(sub).length;

                return (
                  <button
                    key={subId}
                    type="button"
                    onClick={() => handleSelectSubmission(sub)}
                    className={`w-full text-left rounded-xl border p-4 transition-all space-y-2.5 cursor-pointer ${
                      isSelected
                        ? 'border-[#0A66C2] bg-blue-50/40 ring-2 ring-blue-100'
                        : 'border-[#E0DFDC] bg-white hover:border-[#0A66C2]/60'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-sm text-slate-900 truncate">
                            {sub.userName || 'Intern'}
                          </span>
                          <span className="text-[11px] font-mono text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">
                            ID: {String(sub.userId || '').slice(0, 12)}
                          </span>
                          {sub.isSuspicious && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-100 text-red-700">
                              <Flag className="w-3 h-3" /> Flagged
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-600 truncate">
                          {sub.userEmail || 'No email'} · {sub.domainName || 'General Domain'}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${statusMeta.badgeClass}`}
                        >
                          {statusMeta.label}
                        </span>
                        {sourceBadge && (
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${sourceBadge.badgeClass}`}
                          >
                            {sourceBadge.label}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="font-semibold text-slate-900">
                        Task {sub.taskNumber}: {sub.projectTitle || `Task ${sub.taskNumber}`}
                      </div>
                      <div className="flex items-center gap-2 tabular-nums">
                        {published && typeof (sub.marksAwarded ?? sub.rubricScore) === 'number' ? (
                          <span className="font-bold text-emerald-700">
                            {sub.marksAwarded ?? sub.rubricScore} / {sub.maxMarks || 100}
                            {typeof sub.percentage === 'number' ? ` (${sub.percentage}%)` : ''}
                          </span>
                        ) : hasDraft ? (
                          <span className="text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                            Draft saved
                          </span>
                        ) : (
                          <span className="text-[11px] text-slate-500">Awaiting review</span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 pt-1 border-t border-slate-100">
                      <span className="inline-flex items-center gap-1 tabular-nums">
                        <Clock className="w-3 h-3" />
                        {sub.submittedAt ? new Date(sub.submittedAt).toLocaleString() : '—'}
                      </span>
                      <span className="inline-flex items-center gap-2">
                        <span>{linksCount} link{linksCount === 1 ? '' : 's'}</span>
                        {(sub.content || sub.notes || sub.textResponse) && <span>· Explanation attached</span>}
                        {sub.privateAdminNotes && (
                          <span className="inline-flex items-center gap-0.5 text-slate-600 font-medium">
                            <Lock className="w-3 h-3" /> Notes
                          </span>
                        )}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Marking Drawer / Right Column */}
        <div className="xl:col-span-5 vi-card rounded-2xl p-5 space-y-5 xl:sticky xl:top-20">
          {!selectedSub ? (
            <div className="py-16 text-center space-y-2 text-slate-500">
              <Eye className="w-8 h-8 mx-auto text-slate-300" />
              <p className="text-sm font-semibold text-slate-700">Select a submission to evaluate</p>
              <p className="text-xs max-w-xs mx-auto">
                Click any submission on the left to inspect task requirements, links, attachments, enter marks, and publish official feedback.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Student & Status Header */}
              <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-[#0A66C2]">
                      Manual Evaluation Panel · Task {selectedSub.taskNumber}
                    </span>
                    {(selectedSub.domainName || selectedSub.domainId) && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#F0F7FF] text-[#0A66C2] border border-blue-200">
                        {selectedSub.domainName || selectedSub.domainId}
                      </span>
                    )}
                  </div>
                  <h3 className="text-base font-bold text-slate-900">
                    {selectedSub.projectTitle || `Task ${selectedSub.taskNumber}`}
                  </h3>
                  <p className="text-xs text-slate-600">
                    <span className="font-semibold text-slate-800">{selectedSub.userName}</span> ·{' '}
                    <span className="font-mono text-[11px]">{selectedSub.userId}</span>
                  </p>
                  <p className="text-[11px] text-slate-500 tabular-nums">
                    Submitted: {selectedSub.submittedAt ? new Date(selectedSub.submittedAt).toLocaleString() : '—'}
                    {selectedSub.wasLateSubmission && (
                      <span className="ml-2 text-red-600 font-semibold">(Late submission)</span>
                    )}
                  </p>
                </div>

                <div className="flex flex-col items-end gap-1 shrink-0">
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                      getEvaluationStatusMeta(selectedSub.status).badgeClass
                    }`}
                  >
                    {getEvaluationStatusMeta(selectedSub.status).label}
                  </span>
                  {(() => {
                    const b = getEvaluationSourceBadge(resolveEvaluationSource(selectedSub));
                    return b ? (
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${b.badgeClass}`}>
                        {b.label}
                      </span>
                    ) : null;
                  })()}
                </div>
              </div>

              {/* Legacy AI Notice */}
              {resolveEvaluationSource(selectedSub) === 'legacy_ai' && (
                <div className="rounded-xl bg-violet-50 border border-violet-200 p-3 text-xs text-violet-900 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-violet-600" />
                  <span>
                    This submission contains a preserved <strong>legacy AI evaluation</strong> record. Saving a new manual evaluation will supersede it and record your evaluator ID in the audit log.
                  </span>
                </div>
              )}

              {/* Task Instructions & Original Requirements */}
              {taskDefinition && (
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-2">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-[#0A66C2]" />
                    Original Task Instructions & Requirements
                  </div>
                  <p className="text-xs text-slate-700">{taskDefinition.objective}</p>
                  <ul className="space-y-1 text-xs text-slate-700 list-disc list-inside">
                    {taskDefinition.instructions.map((step, i) => (
                      <li key={i}>{step}</li>
                    ))}
                  </ul>
                  {taskDefinition.expectedOutput && (
                    <p className="text-[11px] text-slate-600 pt-1 border-t border-slate-200">
                      <strong className="text-slate-800">Expected Output:</strong>{' '}
                      {taskDefinition.expectedOutput}
                    </p>
                  )}
                </div>
              )}

              {/* Student Submitted Work */}
              <div className="rounded-xl border border-slate-200 p-3.5 space-y-2.5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                  Submitted Evidence & Links
                </div>

                {renderLinks(selectedSub).length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {renderLinks(selectedSub).map((link, i) => (
                      <a
                        key={i}
                        href={link.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-blue-50 border border-blue-200 text-[#0A66C2] text-xs font-semibold hover:bg-blue-100"
                      >
                        <ExternalLink className="w-3 h-3" />
                        {link.label}
                      </a>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 italic">No external URLs attached.</p>
                )}

                {Array.isArray(selectedSub.uploadedFiles) && selectedSub.uploadedFiles.length > 0 && (
                  <div className="space-y-2 pt-2 border-t border-slate-100">
                    <div className="text-[10px] font-semibold uppercase text-slate-500">
                      Uploaded Attachments ({selectedSub.uploadedFiles.length})
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {selectedSub.uploadedFiles.map((file) => (
                        <button
                          key={file.fileId}
                          type="button"
                          disabled={downloadingFileId === file.fileId}
                          onClick={async () => {
                            setDownloadError(null);
                            setDownloadingFileId(file.fileId);
                            try {
                              await downloadAuthenticatedSubmissionFile(file);
                            } catch (err: any) {
                              setDownloadError(err?.message || 'Failed to download attachment.');
                            } finally {
                              setDownloadingFileId(null);
                            }
                          }}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-800 text-xs font-semibold hover:bg-slate-100 cursor-pointer disabled:opacity-50"
                        >
                          <Download className="w-3.5 h-3.5 text-[#0A66C2]" />
                          <span className="max-w-[200px] truncate">{file.fileName}</span>
                          <span className="text-[10px] font-normal text-slate-500 tabular-nums">
                            {formatFileSize(file.sizeBytes)}
                          </span>
                        </button>
                      ))}
                    </div>
                    {downloadError && (
                      <p className="text-[11px] text-red-600">{downloadError}</p>
                    )}
                  </div>
                )}

                {(selectedSub.content || selectedSub.textResponse || selectedSub.notes) && (
                  <div className="rounded-lg bg-slate-50 border border-slate-100 p-2.5 space-y-1">
                    <div className="text-[10px] font-semibold uppercase text-slate-500">
                      Written Explanation / Notes
                    </div>
                    <p className="text-xs text-slate-800 whitespace-pre-wrap break-words max-h-40 overflow-y-auto">
                      {selectedSub.content || selectedSub.textResponse || selectedSub.notes}
                    </p>
                  </div>
                )}

                {(selectedSub.offerLetterFileName ||
                  selectedSub.youtubeProofText ||
                  selectedSub.youtubeSubscribeProof) && (
                  <div className="text-xs text-slate-700 space-y-1 pt-1 border-t border-slate-100">
                    {selectedSub.offerLetterFileName && (
                      <p>
                        <strong>Offer Letter:</strong> {selectedSub.offerLetterFileName}
                      </p>
                    )}
                    {(selectedSub.youtubeProofText || selectedSub.youtubeSubscribeProof) && (
                      <p>
                        <strong>YouTube Proof:</strong>{' '}
                        {selectedSub.youtubeProofText || selectedSub.youtubeSubscribeProof}
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Manual Evaluation Form */}
              <div className="space-y-3 pt-1 border-t border-slate-200">
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Marks Awarded
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      min={0}
                      max={Number(maxMarksInput) || 100}
                      value={marksInput}
                      onChange={(e) => setMarksInput(e.target.value)}
                      placeholder="0–100"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-bold text-slate-900 focus:outline-none focus:border-[#0A66C2] tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Maximum Marks
                    </label>
                    <input
                      type="number"
                      step="1"
                      min={1}
                      max={1000}
                      value={maxMarksInput}
                      onChange={(e) => setMaxMarksInput(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-semibold text-slate-700 focus:outline-none focus:border-[#0A66C2] tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Percentage
                    </label>
                    <div className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-sm font-extrabold text-[#0A66C2] tabular-nums">
                      {liveValidation?.valid
                        ? `${liveValidation.percentage}%`
                        : marksInput.trim() !== '' && Number(maxMarksInput) > 0
                        ? `${computePercentage(Number(marksInput), Number(maxMarksInput))}%`
                        : '—'}
                    </div>
                  </div>
                </div>

                {liveValidation && !liveValidation.valid && (
                  <p className="text-xs text-red-600 font-medium">{liveValidation.error}</p>
                )}

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Evaluation Feedback (visible to student after publishing)
                  </label>
                  <textarea
                    rows={3}
                    value={feedbackInput}
                    onChange={(e) => setFeedbackInput(e.target.value)}
                    placeholder="Write constructive feedback on strengths, quality, and deliverables..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:outline-none focus:border-[#0A66C2]"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Revision Instructions (shown if requesting revision)
                  </label>
                  <textarea
                    rows={2}
                    value={revisionInput}
                    onChange={(e) => setRevisionInput(e.target.value)}
                    placeholder="Specify what the student needs to fix or add before resubmitting..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs focus:outline-none focus:border-[#0A66C2]"
                  />
                </div>

                <div>
                  <label className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 mb-1">
                    <Lock className="w-3 h-3 text-slate-500" />
                    Private Administrative Notes (never shown to students)
                  </label>
                  <textarea
                    rows={2}
                    value={privateNotesInput}
                    onChange={(e) => setPrivateNotesInput(e.target.value)}
                    placeholder="Internal evaluator remarks, plagiarism checks, follow-up notes..."
                    className="w-full px-3 py-2 rounded-lg border border-amber-200 bg-amber-50/40 text-xs focus:outline-none focus:border-amber-400"
                  />
                </div>

                {formError && (
                  <div className="rounded-lg bg-red-50 border border-red-200 p-2.5 text-xs text-red-700">
                    {formError}
                  </div>
                )}
                {formSuccess && (
                  <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-2.5 text-xs text-emerald-800">
                    {formSuccess}
                  </div>
                )}

                {/* Draft / Status Buttons */}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={Boolean(submittingAction)}
                    onClick={() => handleEvaluate('draft')}
                    className="py-2 px-3 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {submittingAction === 'draft' ? 'Saving...' : 'Save as Draft'}
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(submittingAction)}
                    onClick={() => handleEvaluate('under_review')}
                    className="py-2 px-3 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                  >
                    <Clock className="w-3.5 h-3.5" />
                    {submittingAction === 'under_review' ? 'Updating...' : 'Mark Under Review'}
                  </button>
                </div>

                {/* Official Publishing Actions */}
                <div className="space-y-2 pt-1">
                  <button
                    type="button"
                    disabled={Boolean(submittingAction)}
                    onClick={() => handleEvaluate('approved')}
                    className="w-full py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    {submittingAction === 'approved' ? 'Publishing...' : 'Approve & Publish Evaluation'}
                  </button>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={Boolean(submittingAction)}
                      onClick={() => handleEvaluate('revision_required')}
                      className="py-2 px-3 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      {submittingAction === 'revision_required' ? 'Sending...' : 'Request Revision'}
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(submittingAction)}
                      onClick={() => handleEvaluate('rejected')}
                      className="py-2 px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      {submittingAction === 'rejected' ? 'Rejecting...' : 'Reject Submission'}
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => onFlagSuspicious(selectedSub)}
                    className="w-full py-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Flag className="w-3.5 h-3.5" /> Flag Suspicious
                  </button>
                </div>
              </div>

              {/* Immutable Mark Change Audit History */}
              <div className="pt-3 border-t border-slate-200 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                    <History className="w-3.5 h-3.5 text-[#0A66C2]" />
                    Mark Change Audit History
                  </div>
                  {historyLoading && <span className="text-[10px] text-slate-400">Loading...</span>}
                </div>

                {auditHistory.length === 0 && auditLogs.length === 0 ? (
                  <p className="text-[11px] text-slate-500">No evaluation changes recorded yet.</p>
                ) : (
                  <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                    {auditHistory.map((h) => (
                      <div
                        key={h.id}
                        className="rounded-lg bg-slate-50 border border-slate-200 p-2.5 text-[11px] space-y-0.5"
                      >
                        <div className="flex items-center justify-between gap-2 font-semibold text-slate-800">
                          <span>
                            {h.action.replace(/_/g, ' ')}
                            {h.isPublished ? ' (Published)' : ' (Draft / Internal)'}
                          </span>
                          <span className="tabular-nums text-slate-500">
                            {new Date(h.timestamp).toLocaleString()}
                          </span>
                        </div>
                        <p className="text-slate-600">
                          Evaluator: <strong>{h.evaluatorName}</strong>
                          {typeof h.newScore === 'number'
                            ? ` · Marks: ${h.previousScore ?? '—'} → ${h.newScore}/${h.maxMarks || 100}`
                            : ''}
                        </p>
                        {h.reason && <p className="text-slate-500">{h.reason}</p>}
                      </div>
                    ))}
                    {auditHistory.length === 0 &&
                      auditLogs.map((log) => (
                        <div
                          key={log.id}
                          className="rounded-lg bg-slate-50 border border-slate-200 p-2.5 text-[11px] space-y-0.5"
                        >
                          <div className="flex items-center justify-between gap-2 font-semibold text-slate-800">
                            <span>{log.action.replace(/_/g, ' ')}</span>
                            <span className="tabular-nums text-slate-500">
                              {new Date(log.timestamp).toLocaleString()}
                            </span>
                          </div>
                          <p className="text-slate-600">
                            {log.reason}
                            {typeof log.newScore === 'number' ? ` · Score: ${log.newScore}` : ''}
                          </p>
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
  );
};
