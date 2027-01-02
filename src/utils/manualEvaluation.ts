export const SUBMISSION_SUCCESS_MESSAGE =
  'Submission Successful — Your work has been submitted for manual review by the VirIntern evaluation team.';

export type EvaluationSource = 'manual' | 'legacy_ai' | 'none';

export type ManualEvaluationAction =
  | 'draft'
  | 'under_review'
  | 'pending_review'
  | 'approved'
  | 'revision_required'
  | 'rejected';

export interface EvaluationHistoryEntry {
  id: string;
  evaluatorId: string;
  evaluatorName: string;
  evaluatorEmail?: string;
  action: ManualEvaluationAction;
  status: string;
  isPublished: boolean;
  previousScore?: number | null;
  newScore?: number | null;
  maxMarks?: number;
  percentage?: number | null;
  feedback?: string;
  revisionInstructions?: string;
  reason?: string;
  hasPrivateNotes?: boolean;
  timestamp: string;
}

export interface MarksValidationResult {
  valid: boolean;
  marks?: number;
  maxMarks?: number;
  percentage?: number;
  error?: string;
}

export function roundMarks(value: number): number {
  return Math.round(value * 100) / 100;
}

export function computePercentage(marks: number, maxMarks: number): number {
  if (!Number.isFinite(marks) || !Number.isFinite(maxMarks) || maxMarks <= 0) {
    return 0;
  }
  const raw = (marks / maxMarks) * 100;
  const clamped = Math.max(0, Math.min(100, raw));
  return Math.round(clamped * 10) / 10;
}

export function validateMaxMarks(rawMaxMarks: unknown): { valid: boolean; maxMarks?: number; error?: string } {
  if (rawMaxMarks === undefined || rawMaxMarks === null || String(rawMaxMarks).trim() === '') {
    return { valid: true, maxMarks: 100 };
  }
  const parsed = Number(rawMaxMarks);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return { valid: false, error: 'Maximum marks must be a positive number greater than 0.' };
  }
  if (parsed > 1000) {
    return { valid: false, error: 'Maximum marks cannot exceed 1000.' };
  }
  return { valid: true, maxMarks: roundMarks(parsed) };
}

export function validateManualMarks(
  rawMarks: unknown,
  rawMaxMarks: unknown = 100
): MarksValidationResult {
  const maxCheck = validateMaxMarks(rawMaxMarks);
  if (!maxCheck.valid || !maxCheck.maxMarks) {
    return { valid: false, error: maxCheck.error || 'Invalid maximum marks.' };
  }
  const maxMarks = maxCheck.maxMarks;

  if (rawMarks === undefined || rawMarks === null || String(rawMarks).trim() === '') {
    return { valid: false, error: 'Marks awarded must be entered as a valid number.' };
  }
  const parsed = Number(rawMarks);
  if (!Number.isFinite(parsed)) {
    return { valid: false, error: 'Marks awarded must be a valid finite number.' };
  }
  if (parsed < 0) {
    return { valid: false, error: 'Marks awarded cannot be negative.' };
  }
  if (parsed > maxMarks) {
    return {
      valid: false,
      error: `Marks awarded (${roundMarks(parsed)}) cannot exceed maximum marks (${maxMarks}).`,
    };
  }
  const marks = roundMarks(parsed);
  return {
    valid: true,
    marks,
    maxMarks,
    percentage: computePercentage(marks, maxMarks),
  };
}

const UNPUBLISHED_STATUSES = new Set([
  'draft',
  'submitted',
  'pending_review',
  'under_review',
]);

const PUBLISHED_STATUSES = new Set([
  'approved',
  'passed',
  'revision_required',
  'rejected',
  'evaluated',
]);

export function isEvaluationPublished(sub: Record<string, any> | null | undefined): boolean {
  if (!sub) return false;
  const status = String(sub.status || '').toLowerCase();
  if (UNPUBLISHED_STATUSES.has(status)) return false;
  if (sub.isPublished === false) return false;
  if (sub.isPublished === true) return true;
  // Backward compatibility for historical already-published records
  return PUBLISHED_STATUSES.has(status);
}

export function resolveEvaluationSource(
  sub: Record<string, any> | null | undefined,
  evalRec?: Record<string, any> | null
): EvaluationSource {
  if (sub?.evaluationSource === 'manual') return 'manual';
  if (sub?.evaluationSource === 'legacy_ai') return 'legacy_ai';

  if (
    sub?.isManuallyVerified === true ||
    evalRec?.evaluatorType === 'MANUAL' ||
    evalRec?.evaluatorType === 'ADMIN_OVERRIDE' ||
    Boolean(sub?.verifiedByAdminId)
  ) {
    return 'manual';
  }

  if (
    evalRec?.evaluatorType === 'AI' ||
    Boolean(sub?.aiFeedback) ||
    Boolean(sub?.geminiEvaluation) ||
    (sub?.evaluationId && String(sub.evaluationId).startsWith('eval_ai_'))
  ) {
    return 'legacy_ai';
  }

  return 'none';
}

export function normalizeSubmissionMarks(sub: Record<string, any>): {
  marksAwarded?: number;
  maxMarks: number;
  percentage?: number;
} {
  const maxRaw = Number(sub.maxMarks);
  const maxMarks = Number.isFinite(maxRaw) && maxRaw > 0 ? roundMarks(maxRaw) : 100;
  const rawAwarded =
    typeof sub.marksAwarded === 'number' && Number.isFinite(sub.marksAwarded)
      ? sub.marksAwarded
      : typeof sub.rubricScore === 'number' && Number.isFinite(sub.rubricScore)
      ? maxMarks === 100
        ? sub.rubricScore
        : roundMarks((sub.rubricScore / 100) * maxMarks)
      : undefined;

  if (rawAwarded === undefined) {
    return { maxMarks };
  }
  const marksAwarded = Math.max(0, Math.min(maxMarks, roundMarks(rawAwarded)));
  const percentage =
    typeof sub.percentage === 'number' && Number.isFinite(sub.percentage)
      ? Math.max(0, Math.min(100, Math.round(sub.percentage * 10) / 10))
      : computePercentage(marksAwarded, maxMarks);

  return { marksAwarded, maxMarks, percentage };
}

/**
 * Strips all private administrator fields and unpublished draft evaluation values
 * before returning a submission object to any student-facing API or UI.
 */
export function sanitizeSubmissionForStudent<T extends Record<string, any>>(
  sub: T,
  evalRec?: Record<string, any> | null
): Record<string, any> {
  const published = isEvaluationPublished(sub);
  const evaluationSource = resolveEvaluationSource(sub, evalRec);

  const clone: Record<string, any> = { ...sub };

  // Never expose private admin notes or unpublished draft fields to students
  delete clone.privateAdminNotes;
  delete clone.internalNotes;
  delete clone.draftMarks;
  delete clone.draftMaxMarks;
  delete clone.draftPercentage;
  delete clone.draftFeedback;
  delete clone.draftRevisionInstructions;
  delete clone.draftUpdatedAt;
  delete clone.draftUpdatedBy;
  delete clone.draftDecision;
  delete clone.evaluationHistory;

  clone.isPublished = published;
  clone.evaluationSource = evaluationSource;

  if (!published) {
    delete clone.rubricScore;
    delete clone.marksAwarded;
    delete clone.percentage;
    delete clone.adminFeedback;
    delete clone.rubricFeedback;
    delete clone.rubricEvaluations;
    delete clone.decisionReason;
    delete clone.revisionInstructions;
    delete clone.publishedAt;
    delete clone.geminiEvaluation;
    delete clone.aiFeedback;
  } else {
    const normalized = normalizeSubmissionMarks(clone);
    clone.maxMarks = normalized.maxMarks;
    if (normalized.marksAwarded !== undefined) {
      clone.marksAwarded = normalized.marksAwarded;
      clone.percentage = normalized.percentage;
      // Preserve 0-100 rubricScore for legacy views
      clone.rubricScore =
        typeof clone.rubricScore === 'number'
          ? clone.rubricScore
          : Math.round(normalized.percentage ?? 0);
    }
  }

  return clone;
}

export function getEvaluationStatusMeta(status?: string): {
  label: string;
  badgeClass: string;
} {
  switch (String(status || '').toLowerCase()) {
    case 'approved':
    case 'passed':
      return {
        label: 'Approved',
        badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      };
    case 'evaluated':
      return {
        label: 'Evaluated',
        badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      };
    case 'revision_required':
      return {
        label: 'Revision Requested',
        badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
      };
    case 'rejected':
      return {
        label: 'Rejected',
        badgeClass: 'bg-red-50 text-red-700 border-red-200',
      };
    case 'under_review':
      return {
        label: 'Under Review',
        badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200',
      };
    case 'pending_review':
      return {
        label: 'Pending Review',
        badgeClass: 'bg-amber-50 text-amber-700 border-amber-200',
      };
    case 'submitted':
      return {
        label: 'Submitted',
        badgeClass: 'bg-blue-50 text-[#0A66C2] border-blue-200',
      };
    case 'draft':
      return {
        label: 'Draft',
        badgeClass: 'bg-slate-100 text-slate-600 border-slate-200',
      };
    default:
      return {
        label: 'Not Submitted',
        badgeClass: 'bg-slate-100 text-slate-600 border-slate-200',
      };
  }
}

export function getEvaluationSourceBadge(source?: EvaluationSource): {
  label: string;
  badgeClass: string;
} | null {
  if (source === 'manual') {
    return {
      label: 'Manually Evaluated',
      badgeClass: 'bg-blue-50 text-[#0A66C2] border-blue-200',
    };
  }
  if (source === 'legacy_ai') {
    return {
      label: 'Legacy AI Evaluation',
      badgeClass: 'bg-violet-50 text-violet-700 border-violet-200',
    };
  }
  return null;
}

export function isEligibleForLeaderboard(
  sub: Record<string, any> | null | undefined,
  evalRec?: Record<string, any> | null
): boolean {
  const status = String(sub?.status || evalRec?.status || '').toLowerCase();
  if (status !== 'approved' && status !== 'passed') return false;
  if (sub && sub.isPublished === false) return false;
  if (evalRec && (evalRec.isPublished === false || evalRec.status !== 'passed')) return false;
  // Never let draft/under_review/pending_review/rejected/revision_required contribute
  if (
    sub &&
    ['draft', 'submitted', 'pending_review', 'under_review', 'rejected', 'revision_required'].includes(
      String(sub.status || '').toLowerCase()
    )
  ) {
    return false;
  }
  return true;
}
