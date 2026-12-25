import type { InternshipRecord, PaidProduct, TaskSubmission, UserProfile } from '../types.ts';

/**
 * Authoritative per-task deadline windows (in days from each task's own assignment/start date):
 * - Task 1: 2 days
 * - Tasks 2–5: 7 days each
 */
export const TASK_DEADLINE_DAYS: Record<1 | 2 | 3 | 4 | 5, number> = {
  1: 2,
  2: 7,
  3: 7,
  4: 7,
  5: 7,
};

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

export function getTaskDeadlineDays(taskNumber: number): number {
  const n = Math.min(5, Math.max(1, Math.round(Number(taskNumber) || 1))) as 1 | 2 | 3 | 4 | 5;
  return TASK_DEADLINE_DAYS[n];
}

export function computeTaskDueDateIso(taskNumber: number, assignedAtIso: string): string {
  const parsed = Date.parse(assignedAtIso);
  const baseMs = Number.isFinite(parsed) ? parsed : Date.now();
  const days = getTaskDeadlineDays(taskNumber);
  return new Date(baseMs + days * DAY_MS).toISOString();
}

export interface TaskScheduleEntry {
  taskNumber: 1 | 2 | 3 | 4 | 5;
  durationDays: number;
  assignedAt: string | null;
  dueAt: string | null;
}

export interface TaskDeadlineEvaluation {
  taskNumber: 1 | 2 | 3 | 4 | 5;
  durationDays: number;
  assignedAt: string | null;
  dueAt: string | null;
  dueDateLabel: string;
  remainingMs: number;
  remainingLabel: string;
  status: 'completed' | 'submitted' | 'overdue' | 'due_soon' | 'active' | 'locked';
  isOverdue: boolean;
  isApproaching: boolean;
  isLocked: boolean;
}

/**
 * Builds an independent per-task schedule using server-persisted assignment/due dates.
 * Task 1 starts at internship startDate; Tasks 2-5 start when the prior task is verified/approved.
 * Incomplete tasks are never automatically marked completed.
 */
export function buildServerTaskSchedule(params: {
  internshipStartDate?: string;
  completedTasks?: number[];
  taskAssignedAt?: Record<string, string>;
  taskDueAt?: Record<string, string>;
  taskApprovedAt?: Record<string, string>;
  nowIso?: string;
}): Record<1 | 2 | 3 | 4 | 5, TaskScheduleEntry> {
  const completedSet = new Set((params.completedTasks || []).map((n) => Number(n)));
  const fallbackNow = params.nowIso || new Date().toISOString();
  const assignedMap = params.taskAssignedAt || {};
  const dueMap = params.taskDueAt || {};
  const approvedMap = params.taskApprovedAt || {};

  const schedule = {} as Record<1 | 2 | 3 | 4 | 5, TaskScheduleEntry>;

  for (const num of [1, 2, 3, 4, 5] as const) {
    const key = String(num);
    const prevKey = String(num - 1);
    const durationDays = TASK_DEADLINE_DAYS[num];

    let assignedAt: string | null = null;
    if (assignedMap[key] && Number.isFinite(Date.parse(assignedMap[key]))) {
      assignedAt = new Date(Date.parse(assignedMap[key])).toISOString();
    } else if (num === 1) {
      const startParsed = params.internshipStartDate ? Date.parse(params.internshipStartDate) : NaN;
      assignedAt = Number.isFinite(startParsed)
        ? new Date(startParsed).toISOString()
        : fallbackNow;
    } else if (approvedMap[prevKey] && Number.isFinite(Date.parse(approvedMap[prevKey]))) {
      assignedAt = new Date(Date.parse(approvedMap[prevKey])).toISOString();
    } else if (completedSet.has(num - 1) || completedSet.has(num)) {
      // Unlocked legacy record without stored approval timestamp: derive deterministically from prior task's start or now
      const priorStart = schedule[(num - 1) as 1 | 2 | 3 | 4]?.assignedAt;
      if (priorStart && Number.isFinite(Date.parse(priorStart))) {
        assignedAt = new Date(
          Date.parse(priorStart) + TASK_DEADLINE_DAYS[(num - 1) as 1 | 2 | 3 | 4] * DAY_MS
        ).toISOString();
      } else {
        assignedAt = fallbackNow;
      }
    }

    let dueAt: string | null = null;
    if (dueMap[key] && Number.isFinite(Date.parse(dueMap[key]))) {
      dueAt = new Date(Date.parse(dueMap[key])).toISOString();
    } else if (assignedAt) {
      dueAt = computeTaskDueDateIso(num, assignedAt);
    }

    schedule[num] = {
      taskNumber: num,
      durationDays,
      assignedAt,
      dueAt,
    };
  }

  return schedule;
}

export function formatRemainingCountdown(diffMs: number): string {
  const abs = Math.abs(diffMs);
  const days = Math.floor(abs / DAY_MS);
  const hours = Math.floor((abs % DAY_MS) / HOUR_MS);
  const minutes = Math.floor((abs % HOUR_MS) / MINUTE_MS);

  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (days > 0 || hours > 0) parts.push(`${hours}h`);
  parts.push(`${minutes}m`);

  const text = parts.slice(0, 3).join(' ');
  return diffMs < 0 ? `Overdue by ${text}` : `${text} left`;
}

export function formatDueDateLabel(dueAtIso: string | null): string {
  if (!dueAtIso) return 'Unlocks after previous task';
  const parsed = Date.parse(dueAtIso);
  if (!Number.isFinite(parsed)) return 'Pending schedule';
  return new Date(parsed).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function evaluateTaskDeadlineStatus(params: {
  entry: TaskScheduleEntry;
  serverNowMs: number;
  isCompleted: boolean;
  isSubmitted: boolean;
  isUnlocked: boolean;
}): TaskDeadlineEvaluation {
  const { entry, serverNowMs, isCompleted, isSubmitted, isUnlocked } = params;
  const dueMs = entry.dueAt ? Date.parse(entry.dueAt) : NaN;
  const hasDue = Number.isFinite(dueMs);
  const remainingMs = hasDue ? dueMs - serverNowMs : 0;
  const approachingWindowMs = entry.taskNumber === 1 ? 24 * HOUR_MS : 48 * HOUR_MS;

  if (isCompleted) {
    return {
      taskNumber: entry.taskNumber,
      durationDays: entry.durationDays,
      assignedAt: entry.assignedAt,
      dueAt: entry.dueAt,
      dueDateLabel: formatDueDateLabel(entry.dueAt),
      remainingMs: 0,
      remainingLabel: 'Completed',
      status: 'completed',
      isOverdue: false,
      isApproaching: false,
      isLocked: false,
    };
  }

  if (!isUnlocked) {
    return {
      taskNumber: entry.taskNumber,
      durationDays: entry.durationDays,
      assignedAt: entry.assignedAt,
      dueAt: entry.dueAt,
      dueDateLabel: `Due ${entry.durationDays} days after unlock`,
      remainingMs: 0,
      remainingLabel: 'Locked',
      status: 'locked',
      isOverdue: false,
      isApproaching: false,
      isLocked: true,
    };
  }

  if (isSubmitted) {
    const overdueWhileReview = hasDue && remainingMs < 0;
    return {
      taskNumber: entry.taskNumber,
      durationDays: entry.durationDays,
      assignedAt: entry.assignedAt,
      dueAt: entry.dueAt,
      dueDateLabel: formatDueDateLabel(entry.dueAt),
      remainingMs,
      remainingLabel: overdueWhileReview ? 'Submitted (under review)' : 'Submitted for review',
      status: 'submitted',
      isOverdue: false,
      isApproaching: false,
      isLocked: false,
    };
  }

  if (hasDue && remainingMs < 0) {
    return {
      taskNumber: entry.taskNumber,
      durationDays: entry.durationDays,
      assignedAt: entry.assignedAt,
      dueAt: entry.dueAt,
      dueDateLabel: formatDueDateLabel(entry.dueAt),
      remainingMs,
      remainingLabel: formatRemainingCountdown(remainingMs),
      status: 'overdue',
      isOverdue: true,
      isApproaching: false,
      isLocked: false,
    };
  }

  const isApproaching = hasDue && remainingMs <= approachingWindowMs;
  return {
    taskNumber: entry.taskNumber,
    durationDays: entry.durationDays,
    assignedAt: entry.assignedAt,
    dueAt: entry.dueAt,
    dueDateLabel: formatDueDateLabel(entry.dueAt),
    remainingMs,
    remainingLabel: hasDue ? formatRemainingCountdown(remainingMs) : `${entry.durationDays}d window`,
    status: isApproaching ? 'due_soon' : 'active',
    isOverdue: false,
    isApproaching,
    isLocked: false,
  };
}

/**
 * Authoritative Career Kit unlock check:
 * NEVER unlocks merely because Task 5 is submitted!
 * Unlocks strictly after Task 5 is verified/approved (completed).
 */
export function isCareerKitUnlockedFromRecords(params: {
  internship?: (Omit<Partial<InternshipRecord>, 'status'> & { status?: string; careerKitUnlocked?: boolean }) | null;
  submissions?: Array<{ taskNumber?: number; status?: string }>;
  user?: (Omit<Partial<UserProfile>, 'internshipStatus'> & { internshipStatus?: string; careerKitUnlocked?: boolean }) | null;
}): {
  unlocked: boolean;
  completedCount: number;
  task5Approved: boolean;
  task5SubmittedOnly: boolean;
  reason: string;
} {
  const completedSet = new Set<number>(
    (params.internship?.completedTasks || []).map((n) => Number(n)).filter((n) => n >= 1 && n <= 5)
  );

  let task5SubmittedOnly = false;
  for (const sub of params.submissions || []) {
    const num = Number(sub.taskNumber);
    const st = String(sub.status || '').toLowerCase();
    if (st === 'approved' || st === 'passed') {
      if (num >= 1 && num <= 5) completedSet.add(num);
    } else if (
      num === 5 &&
      (st === 'submitted' || st === 'pending' || st === 'under_review' || st === 'pending_review')
    ) {
      task5SubmittedOnly = true;
    }
  }

  const task5Approved =
    completedSet.has(5) &&
    (completedSet.size >= 5 || Number(params.internship?.progress || 0) >= 100);
  const explicitServerUnlock = Boolean(
    (params.user as any)?.careerKitUnlocked === true ||
      (params.internship as any)?.careerKitUnlocked === true
  );
  const unlocked = explicitServerUnlock || task5Approved;
  const completedCount = unlocked ? 5 : Math.min(5, completedSet.size);

  if (unlocked) {
    return {
      unlocked: true,
      completedCount,
      task5Approved: true,
      task5SubmittedOnly: false,
      reason: 'All 5 internship tasks are verified and completed.',
    };
  }

  if (task5SubmittedOnly) {
    return {
      unlocked: false,
      completedCount: Math.min(4, completedSet.size),
      task5Approved: false,
      task5SubmittedOnly: true,
      reason:
        'Task 5 has been submitted and is awaiting verification. Complete all 5 internship tasks to unlock your Career Kit.',
    };
  }

  return {
    unlocked: false,
    completedCount,
    task5Approved: false,
    task5SubmittedOnly: false,
    reason: 'Complete all 5 internship tasks to unlock your Career Kit.',
  };
}

/**
 * Identifies the ₹99 Internship Career Kit package (distinct from VirIntern Store products).
 */
export function isCareerKitProduct(
  product?: (Omit<Partial<PaidProduct>, 'productType'> & { productType?: string }) | null
): boolean {
  if (!product) return false;
  if (product.catalogScope === 'store') return false;
  if (product.catalogScope === 'career_kit') return true;
  const haystack = `${product.id || ''} ${product.slug || ''} ${product.name || ''} ${product.category || ''}`.toLowerCase();
  return (
    haystack.includes('career kit') ||
    haystack.includes('career-kit') ||
    haystack.includes('career_kit') ||
    haystack.includes('career_package') ||
    haystack.includes('certificate package')
  );
}
