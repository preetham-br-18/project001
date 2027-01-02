import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  LayoutDashboard,
  CheckSquare,
  BarChart3,
  Package,
  Briefcase,
  Bell,
  Clock,
  BookOpen,
  FileText,
  Lock,
  CheckCircle2,
  ExternalLink,
  Youtube,
  Linkedin,
  Github,
  Globe,
  Send,
  AlertCircle,
  AlertTriangle,
  RefreshCw,
  Award,
  ArrowRight,
  ShoppingBag,
  Download,
  Trophy,
  Calendar,
  MapPin,
  X,
  Check,
  ShieldCheck,
} from 'lucide-react';
import {
  AppNotification,
  DomainItem,
  DomainLeaderboardEntry,
  InternshipRecord,
  IssuedDocumentRecord,
  JobApplication,
  PaidProduct,
  ProjectTask,
  PurchaseRecord,
  RecruitmentOpportunity,
  ShortlistRecord,
  TaskSubmission,
} from '../types';
import { useAuth } from '../contexts/AuthContext';
import { dataService, isSameDomain } from '../services/dataService';
import { generateStudentTasks } from '../services/domainProjectsService';
import { youtubeService, SubscriptionVerificationResult } from '../services/youtubeService';
import { YOUTUBE_CONFIG } from '../firebase/config';
import { DynamicIcon } from './IconHelper';
import { CertificateModal, OfferLetterModal, TasksGuideModal } from './OfferLetterAndGuideModals';
import { CareerKitUnlockModal } from './CareerKitUnlockModal';
import { MyStudyMaterialsSection } from './MyStudyMaterialsSection';
import { validateTaskSubmissionInput } from '../utils/submissionValidation';
import {
  type AssignmentSubmissionConfig,
  type SubmissionFieldKey,
  type UploadedSubmissionFileMeta,
  extractLegacyUrlFields,
  resolveAssignmentSubmissionConfig,
  validateDomainSubmission,
} from '../utils/domainSubmissionConfig';
import { DomainSmartSubmissionForm } from './DomainSmartSubmissionForm';
import { downloadVirInternDocumentPdf } from '../utils/documentPdfGenerator';
import { getDocumentTypeLabel } from '../utils/documentSecurity';
import {
  TaskScheduleEntry,
  buildServerTaskSchedule,
  evaluateTaskDeadlineStatus,
  getTaskDeadlineDays,
  isCareerKitProduct,
  isCareerKitUnlockedFromRecords,
} from '../utils/taskDeadlines';
import { formatCurrency, isProductAvailableForPurchase } from '../utils/pricingUtils';
import {
  clearPendingRazorpayVerification,
  getPublicRazorpayKeyId,
  loadRazorpaySdk,
  savePendingRazorpayVerification,
} from '../utils/razorpayClient';
import { UserAvatar } from './UserAvatar';
import { RubricEvaluationBreakdown } from './RubricEvaluationBreakdown';
import {
  SUBMISSION_SUCCESS_MESSAGE,
  computePercentage,
  getEvaluationSourceBadge,
  getEvaluationStatusMeta,
  isEvaluationPublished,
  resolveEvaluationSource,
} from '../utils/manualEvaluation';
import { VirInternLogo } from './VirInternLogo';
import { AnimatedCounter, VIRINTERN_EASE } from './MotionPrimitives';
import { LazyBoundary, lazyWithRetry } from './ResilientLazy';

const LazySection3DShowcase = lazyWithRetry(() => import('./3d/Section3DShowcase'));

type DashboardTab =
  | 'overview'
  | 'tasks'
  | 'performance'
  | 'career_kit'
  | 'study_materials'
  | 'opportunities'
  | 'notifications';

interface StudentDashboardProps {
  onNavigateDomains?: () => void;
  onNavigateCareer?: () => void;
  onNavigateStore?: () => void;
  onNavigateOpportunities?: (view?: 'browse' | 'applications') => void;
}

interface ServerCareerKitStatus {
  unlocked: boolean;
  completedCount: number;
  task5Approved: boolean;
  task5SubmittedOnly: boolean;
  reason: string;
  popupSeen: boolean;
  popupSeenAt: string | null;
  taskSchedule?: Record<1 | 2 | 3 | 4 | 5, TaskScheduleEntry>;
}

const DASHBOARD_NAV: Array<{ id: DashboardTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'tasks', label: 'Tasks', icon: CheckSquare },
  { id: 'performance', label: 'Performance', icon: BarChart3 },
  { id: 'career_kit', label: 'Career Kit', icon: Package },
  { id: 'study_materials', label: 'My Study Materials', icon: BookOpen },
  { id: 'opportunities', label: 'Opportunities', icon: Briefcase },
  { id: 'notifications', label: 'Notifications', icon: Bell },
];

const CAREER_KIT_BENEFITS = [
  'Verified Completion & Appreciation Certificates with QR verification',
  'Interview preparation pack, resume checklists, and project guides',
  'Priority recruiter visibility across VirIntern partner listings',
  'Instant lifetime access secured via Razorpay verification',
];

const LEVEL_SUMMARIES: Record<number, { weekLabel: string; shortTitle: string; unlockAfter: string }> = {
  1: { weekLabel: 'Level 1', shortTitle: 'Onboarding & Verification', unlockAfter: 'Start' },
  2: { weekLabel: 'Level 2', shortTitle: 'Core Architecture', unlockAfter: 'Task 1' },
  3: { weekLabel: 'Level 3', shortTitle: 'Dynamic Integrations', unlockAfter: 'Task 2' },
  4: { weekLabel: 'Level 4', shortTitle: 'Security & Testing', unlockAfter: 'Task 3' },
  5: { weekLabel: 'Capstone', shortTitle: 'Enterprise Capstone', unlockAfter: 'Task 4' },
};

function formatShortDateTime(iso?: string): string {
  if (!iso) return '';
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return '';
  return new Date(parsed).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getSubmissionStatusMeta(status?: string): { label: string; className: string } {
  const meta = getEvaluationStatusMeta(status);
  return { label: meta.label, className: meta.badgeClass };
}

export const StudentDashboard: React.FC<StudentDashboardProps> = ({
  onNavigateDomains,
  onNavigateCareer,
  onNavigateStore,
  onNavigateOpportunities,
}) => {
  const { user, refreshUser, updateLocalUser } = useAuth();
  const [activeTab, setActiveTab] = useState<DashboardTab>('overview');
  const [domains, setDomains] = useState<DomainItem[]>([]);
  const [internship, setInternship] = useState<InternshipRecord | null>(null);
  const [submissions, setSubmissions] = useState<TaskSubmission[]>([]);
  const [cohortLeaderboard, setCohortLeaderboard] = useState<DomainLeaderboardEntry[]>([]);
  const [issuedDocs, setIssuedDocs] = useState<IssuedDocumentRecord[]>([]);
  const [studentShortlists, setStudentShortlists] = useState<ShortlistRecord[]>([]);
  const [opportunities, setOpportunities] = useState<RecruitmentOpportunity[]>([]);
  const [applications, setApplications] = useState<JobApplication[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [paidProducts, setPaidProducts] = useState<PaidProduct[]>([]);
  const [purchases, setPurchases] = useState<PurchaseRecord[]>([]);

  const [previewDocModal, setPreviewDocModal] = useState<IssuedDocumentRecord | null>(null);
  const [selectedTaskNum, setSelectedTaskNum] = useState<number>(1);
  const [showOfferModal, setShowOfferModal] = useState(false);
  const [showGuideModal, setShowGuideModal] = useState(false);

  // Server clock & Career Kit status (never trust student device clock)
  const [serverOffsetMs, setServerOffsetMs] = useState<number>(0);
  const [serverNowMs, setServerNowMs] = useState<number>(() => Date.now());
  const [serverStatus, setServerStatus] = useState<ServerCareerKitStatus | null>(null);
  const [popupDismissedLocally, setPopupDismissedLocally] = useState(false);
  const [careerKitCheckoutBusy, setCareerKitCheckoutBusy] = useState(false);
  const [careerKitCheckoutError, setCareerKitCheckoutError] = useState('');
  const [careerKitCheckoutSuccess, setCareerKitCheckoutSuccess] = useState('');
  const [dismissedDerivedIds, setDismissedDerivedIds] = useState<string[]>([]);

  // E-Agreement state
  const [agreeChecked, setAgreeChecked] = useState(false);
  const [savingAgreement, setSavingAgreement] = useState(false);
  const [startingDomainId, setStartingDomainId] = useState<string | null>(null);

  // Submission form state
  const [githubUrl, setGithubUrl] = useState('');
  const [projectUrl, setProjectUrl] = useState('');
  const [driveUrl, setDriveUrl] = useState('');
  const [notes, setNotes] = useState('');
  const [linkedinUrl, setLinkedinUrl] = useState('');
  const [ytHandle, setYtHandle] = useState('');
  const [ytVerified, setYtVerified] = useState<SubscriptionVerificationResult | null>(null);
  const [verifyingYt, setVerifyingYt] = useState(false);
  const [submittingTask, setSubmittingTask] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [submitSuccess, setSubmitSuccess] = useState('');
  const [smartLinks, setSmartLinks] = useState<Record<string, string>>({});
  const [smartFiles, setSmartFiles] = useState<UploadedSubmissionFileMeta[]>([]);
  const [smartFieldErrors, setSmartFieldErrors] = useState<Record<string, string>>({});
  const [smartConfig, setSmartConfig] = useState<AssignmentSubmissionConfig | null>(null);
  const formDirtyRef = useRef(false);
  const hydratedKeyRef = useRef('');

  // Keep a live server-adjusted timestamp ticking every 30s for countdowns
  useEffect(() => {
    const id = window.setInterval(() => {
      setServerNowMs(Date.now() + serverOffsetMs);
    }, 30_000);
    return () => window.clearInterval(id);
  }, [serverOffsetMs]);

  const syncServerClockAndCareerKit = useCallback(async () => {
    try {
      if (user?.uid) {
        const headers = await dataService.getAuthHeaders();
        const res = await fetch('/api/career-kit/status', { headers });
        if (res.ok) {
          const data = await res.json();
          if (typeof data.serverTimeMs === 'number' && Number.isFinite(data.serverTimeMs)) {
            const offset = data.serverTimeMs - Date.now();
            setServerOffsetMs(offset);
            setServerNowMs(Date.now() + offset);
          }
          setServerStatus({
            unlocked: Boolean(data.unlocked),
            completedCount: Number(data.completedCount || 0),
            task5Approved: Boolean(data.task5Approved),
            task5SubmittedOnly: Boolean(data.task5SubmittedOnly),
            reason: String(data.reason || 'Complete all 5 internship tasks to unlock your Career Kit.'),
            popupSeen: Boolean(data.popupSeen),
            popupSeenAt: data.popupSeenAt || null,
            taskSchedule: data.taskSchedule,
          });
          return;
        }
      }
    } catch {
      // Fallback to unauthenticated server-time endpoint below
    }
    try {
      const res = await fetch('/api/server-time');
      if (res.ok) {
        const data = await res.json();
        if (typeof data.serverTimeMs === 'number' && Number.isFinite(data.serverTimeMs)) {
          const offset = data.serverTimeMs - Date.now();
          setServerOffsetMs(offset);
          setServerNowMs(Date.now() + offset);
        }
      }
    } catch {
      // Leave current offset unchanged if offline
    }
  }, [user?.uid]);

  useEffect(() => {
    void syncServerClockAndCareerKit();
  }, [syncServerClockAndCareerKit, internship?.completedTasks?.join(','), submissions.length]);

  useEffect(() => {
    const unsubDoms = dataService.subscribeDomains(setDomains);
    const unsubOpps = dataService.subscribeOpportunities(setOpportunities, { approvedOnly: true });
    const unsubProducts = dataService.subscribePaidProducts(setPaidProducts, false);
    if (!user?.uid) {
      return () => {
        unsubDoms();
        unsubOpps();
        unsubProducts();
      };
    }

    const unsubInt = dataService.subscribeInternship(user.uid, (rec) => {
      setInternship(rec);
      if (rec?.currentTask) {
        setSelectedTaskNum(rec.currentTask);
      }
    });
    const unsubSubs = dataService.subscribeSubmissions(user.uid, setSubmissions);
    const unsubApps = dataService.subscribeApplications(setApplications, { studentId: user.uid });
    const unsubNotifs = dataService.subscribeNotifications(user.uid, setNotifications, {
      role: user.role === 'admin' ? 'admin' : user.role === 'company' ? 'company' : 'student',
    });
    const unsubPurchases = dataService.subscribePurchases(setPurchases, 'own', user.uid);
    const unsubShortlists =
      user.role !== 'company'
        ? dataService.subscribeStudentShortlists(user.uid, setStudentShortlists)
        : () => {};

    return () => {
      unsubDoms();
      unsubOpps();
      unsubProducts();
      unsubInt();
      unsubSubs();
      unsubApps();
      unsubNotifs();
      unsubPurchases();
      unsubShortlists();
    };
  }, [user?.uid, user?.role]);

  useEffect(() => {
    if (!internship?.domainId || !user?.uid) return;
    const unsubLb = dataService.subscribeDomainLeaderboard(
      internship.domainId,
      user.uid,
      setCohortLeaderboard
    );
    dataService
      .ensureOfferLetterForInternship(user, internship)
      .then(() => dataService.getUserIssuedDocuments(user.uid))
      .then(setIssuedDocs)
      .catch(() => {});
    return () => unsubLb();
  }, [internship?.domainId, user?.uid]);

  const tasks: ProjectTask[] = useMemo(() => {
    if (!internship) return [];
    return generateStudentTasks(internship.domainId, internship.domainName, user?.uid);
  }, [internship?.domainId, internship?.domainName, user?.uid]);

  const activeTask = useMemo(() => {
    return tasks.find((t) => t.taskNumber === selectedTaskNum) || tasks[0];
  }, [tasks, selectedTaskNum]);

  const getTaskSubmission = useCallback(
    (taskNum: number): TaskSubmission | undefined => {
      if (!internship) return undefined;
      return submissions.find(
        (s) =>
          Number(s.taskNumber) === taskNum &&
          isSameDomain(s.domainId, internship.domainId, s.domainName, internship.domainName)
      );
    },
    [internship, submissions]
  );

  const completedTasks = internship?.completedTasks || [];
  const isTaskUnlocked = useCallback(
    (taskNum: number) => {
      if (taskNum === 1) return true;
      return completedTasks.includes(taskNum - 1) || completedTasks.includes(taskNum);
    },
    [completedTasks]
  );

  // Build server-aligned per-task schedule (Task 1 = 2 days, Tasks 2–5 = 7 days each)
  const taskSchedule = useMemo(() => {
    const approvedAtMap: Record<string, string> = { ...(internship?.taskApprovedAt || {}) };
    for (const s of submissions) {
      const st = String(s.status || '').toLowerCase();
      if ((st === 'approved' || st === 'passed') && s.reviewedAt && !approvedAtMap[String(s.taskNumber)]) {
        approvedAtMap[String(s.taskNumber)] = s.reviewedAt;
      }
    }
    const localSchedule = buildServerTaskSchedule({
      internshipStartDate: internship?.startDate,
      completedTasks: internship?.completedTasks,
      taskAssignedAt: internship?.taskAssignedAt,
      taskDueAt: internship?.taskDueAt,
      taskApprovedAt: approvedAtMap,
      nowIso: new Date(serverNowMs).toISOString(),
    });
    if (serverStatus?.taskSchedule) {
      return {
        1: serverStatus.taskSchedule[1] || localSchedule[1],
        2: serverStatus.taskSchedule[2] || localSchedule[2],
        3: serverStatus.taskSchedule[3] || localSchedule[3],
        4: serverStatus.taskSchedule[4] || localSchedule[4],
        5: serverStatus.taskSchedule[5] || localSchedule[5],
      };
    }
    return localSchedule;
  }, [internship, submissions, serverNowMs, serverStatus?.taskSchedule]);

  const taskDeadlines = useMemo(() => {
    const result = {} as Record<1 | 2 | 3 | 4 | 5, ReturnType<typeof evaluateTaskDeadlineStatus>>;
    for (const num of [1, 2, 3, 4, 5] as const) {
      const sub = getTaskSubmission(num);
      const st = String(sub?.status || '').toLowerCase();
      const isCompleted = completedTasks.includes(num) || st === 'approved' || st === 'passed';
      const isSubmitted =
        !isCompleted &&
        (st === 'submitted' || st === 'pending' || st === 'pending_review' || st === 'under_review');
      result[num] = evaluateTaskDeadlineStatus({
        entry: taskSchedule[num],
        serverNowMs,
        isCompleted,
        isSubmitted,
        isUnlocked: isTaskUnlocked(num),
      });
    }
    return result;
  }, [taskSchedule, serverNowMs, completedTasks, getTaskSubmission, isTaskUnlocked]);

  const careerKitUnlock = useMemo(() => {
    const localUnlock = isCareerKitUnlockedFromRecords({
      internship,
      submissions,
      user,
    });
    if (serverStatus && (serverStatus.unlocked || localUnlock.unlocked)) {
      const unlocked = Boolean(serverStatus.unlocked || localUnlock.unlocked);
      return {
        unlocked,
        completedCount: unlocked ? 5 : Math.max(serverStatus.completedCount, localUnlock.completedCount),
        task5Approved: unlocked,
        task5SubmittedOnly: unlocked ? false : Boolean(serverStatus.task5SubmittedOnly || localUnlock.task5SubmittedOnly),
        reason: unlocked
          ? 'All 5 internship tasks are verified and completed.'
          : serverStatus.reason || localUnlock.reason,
      };
    }
    return localUnlock;
  }, [internship, submissions, user, serverStatus]);

  const careerKitProduct = useMemo(() => {
    const available = paidProducts.filter((p) => isProductAvailableForPurchase(p));
    return (
      available.find((p) => isCareerKitProduct(p)) ||
      paidProducts.find((p) => isCareerKitProduct(p) && !p.isDeleted) ||
      null
    );
  }, [paidProducts]);

  const careerKitPurchase = useMemo(() => {
    if (!careerKitProduct) {
      return (
        purchases.find(
          (p) =>
            p.status === 'successful' &&
            p.accessStatus === 'granted' &&
            (p.catalogScopeSnapshot === 'career_kit' ||
              String(p.productName || '').toLowerCase().includes('career kit'))
        ) || null
      );
    }
    return (
      purchases.find(
        (p) =>
          p.productId === careerKitProduct.id &&
          p.status === 'successful' &&
          p.accessStatus === 'granted'
      ) || null
    );
  }, [purchases, careerKitProduct]);

  const careerKitPriceInr = careerKitProduct?.sellingPrice ?? 99;
  const popupAlreadySeen = Boolean(
    popupDismissedLocally || user?.careerKitPopupSeen || serverStatus?.popupSeen
  );
  const showCareerKitUnlockPopup = Boolean(
    user &&
      user.role !== 'admin' &&
      careerKitUnlock.unlocked &&
      !popupAlreadySeen &&
      !careerKitPurchase
  );

  const activeStudentShortlists = useMemo(
    () =>
      studentShortlists.filter(
        (s) => String(s.status || '').toLowerCase() !== 'rejected'
      ),
    [studentShortlists]
  );

  const profileCompletion = useMemo(() => {
    if (!user) return { percent: 0, missing: [] as string[] };
    const checks = [
      { label: 'Full name', done: Boolean(user.name?.trim()) },
      { label: 'Bio', done: Boolean(user.bio?.trim()) },
      { label: 'Skills', done: Boolean(user.skills && user.skills.length > 0) },
      { label: 'GitHub URL', done: Boolean(user.githubProfileUrl?.trim()) },
      { label: 'LinkedIn URL', done: Boolean(user.linkedinProfileUrl?.trim()) },
      { label: 'Resume', done: Boolean(user.resumeUrl?.trim()) },
    ];
    const doneCount = checks.filter((c) => c.done).length;
    return {
      percent: Math.round((doneCount / checks.length) * 100),
      missing: checks.filter((c) => !c.done).map((c) => c.label),
    };
  }, [user]);

  const performanceStats = useMemo(() => {
    const domainSubs = internship
      ? submissions.filter((s) =>
          isSameDomain(s.domainId, internship.domainId, s.domainName, internship.domainName)
        )
      : submissions;
    const graded = domainSubs.filter(
      (s) => isEvaluationPublished(s) && typeof (s.percentage ?? s.rubricScore) === 'number'
    );
    const avgScore = graded.length
      ? Math.round(
          graded.reduce((acc, s) => acc + Number(s.percentage ?? s.rubricScore ?? 0), 0) /
            graded.length
        )
      : 0;
    const totalPoints = graded.reduce(
      (acc, s) => acc + Number(s.percentage ?? s.rubricScore ?? 0),
      0
    );
    const onTimeCount = domainSubs.filter((s) => s.wasLateSubmission === false).length;
    const myRankEntry = cohortLeaderboard.find((e) => e.isCurrentUser);
    return {
      avgScore,
      totalPoints: myRankEntry?.totalScore ?? totalPoints,
      rank: myRankEntry?.rank ?? null,
      levelBadge: myRankEntry?.levelBadge || (completedTasks.length >= 5 ? 'Capstone Finisher' : 'Active Intern'),
      onTimeCount,
      gradedCount: graded.length,
    };
  }, [internship, submissions, cohortLeaderboard, completedTasks.length]);

  const achievementBadges = useMemo(() => {
    return [
      {
        id: 'onboarder',
        title: 'Verified Onboarder',
        detail: 'Completed Task 1 verification',
        earned: completedTasks.includes(1),
      },
      {
        id: 'builder',
        title: 'Momentum Builder',
        detail: '3 or more tasks verified',
        earned: completedTasks.length >= 3,
      },
      {
        id: 'high_scorer',
        title: 'Quality Engineer',
        detail: 'Average evaluation score 80+',
        earned: performanceStats.gradedCount > 0 && performanceStats.avgScore >= 80,
      },
      {
        id: 'capstone',
        title: 'Capstone Graduate',
        detail: 'All 5 internship tasks verified',
        earned: careerKitUnlock.unlocked,
      },
      {
        id: 'shortlisted',
        title: 'Recruiter Notice',
        detail: 'Shortlisted by a partner company',
        earned: activeStudentShortlists.length > 0,
      },
    ];
  }, [completedTasks, performanceStats, careerKitUnlock.unlocked, activeStudentShortlists.length]);

  const derivedAlerts = useMemo(() => {
    if (!internship) return [];
    const alerts: Array<{ id: string; title: string; message: string; severity: 'warning' | 'danger' | 'success'; createdAt: string }> = [];
    for (const num of [1, 2, 3, 4, 5] as const) {
      const ev = taskDeadlines[num];
      if (ev.status === 'overdue') {
        alerts.push({
          id: `derived_overdue_${num}`,
          title: `Task ${num} Deadline Overdue`,
          message: `${ev.remainingLabel}. Submit your Task ${num} deliverables to stay on track (due ${ev.dueDateLabel}).`,
          severity: 'danger',
          createdAt: ev.dueAt || new Date(serverNowMs).toISOString(),
        });
      } else if (ev.status === 'due_soon') {
        alerts.push({
          id: `derived_duesoon_${num}`,
          title: `Task ${num} Deadline Approaching`,
          message: `${ev.remainingLabel} — due on ${ev.dueDateLabel}.`,
          severity: 'warning',
          createdAt: ev.dueAt || new Date(serverNowMs).toISOString(),
        });
      }
    }
    if (careerKitUnlock.unlocked && !careerKitPurchase) {
      alerts.push({
        id: 'derived_career_kit_unlocked',
        title: 'Career Kit Unlocked',
        message: `All 5 tasks are verified! Unlock your Career Kit for ₹${careerKitPriceInr}.`,
        severity: 'success',
        createdAt:
          user?.careerKitUnlockedAt ||
          internship.careerKitUnlockedAt ||
          new Date(serverNowMs).toISOString(),
      });
    }
    return alerts.filter((a) => !dismissedDerivedIds.includes(a.id));
  }, [
    internship,
    taskDeadlines,
    serverNowMs,
    careerKitUnlock.unlocked,
    careerKitPurchase,
    careerKitPriceInr,
    user?.careerKitUnlockedAt,
    dismissedDerivedIds,
  ]);

  const unreadNotifCount = useMemo(() => {
    const unreadPersisted = notifications.filter((n) => !n.isRead && !n.isDismissed).length;
    return unreadPersisted + derivedAlerts.length;
  }, [notifications, derivedAlerts.length]);

  const daysLeft = useMemo(() => {
    if (!internship?.endDate) return 30;
    const diff = new Date(internship.endDate).getTime() - serverNowMs;
    return Math.max(0, Math.ceil(diff / (1000 * 60 * 60 * 24)));
  }, [internship?.endDate, serverNowMs]);

  const nextActiveDeadline = useMemo(() => {
    for (const num of [1, 2, 3, 4, 5] as const) {
      const ev = taskDeadlines[num];
      if (ev.status === 'overdue' || ev.status === 'due_soon' || ev.status === 'active') {
        return ev;
      }
    }
    return null;
  }, [taskDeadlines]);

  const applySubmissionToForm = useCallback(
    (existing: TaskSubmission | undefined, taskNum: number) => {
      setGithubUrl(existing?.githubUrl || existing?.repositoryURL || '');
      setProjectUrl(existing?.projectUrl || existing?.demoURL || '');
      setDriveUrl(existing?.driveURL || '');
      setNotes(existing?.content || existing?.notes || '');
      setLinkedinUrl(existing?.socialProofUrl || existing?.linkedinProofUrl || '');
      const hydratedLinks: Record<string, string> = {};
      if (existing?.submittedLinks && typeof existing.submittedLinks === 'object') {
        Object.assign(hydratedLinks, existing.submittedLinks);
      } else if (taskNum >= 2) {
        if (existing?.githubUrl || existing?.repositoryURL) {
          hydratedLinks.github_repo = existing.githubUrl || existing.repositoryURL || '';
        }
        if (existing?.projectUrl || existing?.demoURL) {
          hydratedLinks.live_url = existing.projectUrl || existing.demoURL || '';
        }
        if (existing?.driveURL) {
          hydratedLinks.documentation_url = existing.driveURL;
        }
      }
      setSmartLinks(hydratedLinks);
      setSmartFiles(Array.isArray(existing?.uploadedFiles) ? existing.uploadedFiles : []);
      setSmartFieldErrors({});
      const savedYtHandle = existing?.youtubeProofText || existing?.youtubeSubscribeProof || '';
      setYtHandle(savedYtHandle);
      if (taskNum === 1 && existing?.youtubeSubscribedVerified) {
        setYtVerified({
          verified: true,
          status: 'verified',
          method: 'youtube_oauth_subscriptions_api',
          subscriberName: savedYtHandle || user?.name || undefined,
          message: savedYtHandle
            ? `YouTube subscription verified for ${savedYtHandle}.`
            : 'YouTube community subscription verified.',
        });
      } else if (taskNum === 1 && savedYtHandle) {
        setYtVerified({
          verified: false,
          status: 'manual_review_required',
          method: 'manual_review',
          subscriberName: savedYtHandle,
          message: `YouTube handle "${savedYtHandle}" submitted — awaiting OAuth verification or admin manual review.`,
        });
      } else {
        setYtVerified(null);
      }
    },
    [user?.name]
  );

  useEffect(() => {
    formDirtyRef.current = false;
    hydratedKeyRef.current = '';
    setSubmitError('');
    setSubmitSuccess('');
    const existing = getTaskSubmission(selectedTaskNum);
    applySubmissionToForm(existing, selectedTaskNum);
    if (existing) {
      hydratedKeyRef.current = `${selectedTaskNum}:${existing.id}:${existing.updatedAt || existing.submittedAt || ''}`;
    }
  }, [selectedTaskNum, internship?.domainId]);

  // Resolve effective domain-specific submission config for Tasks 2–5 (instant preset fallback + server override)
  useEffect(() => {
    if (!internship?.domainId || selectedTaskNum < 2) {
      setSmartConfig(null);
      return;
    }
    const fallback = resolveAssignmentSubmissionConfig(
      internship.domainId,
      internship.domainName,
      selectedTaskNum
    );
    setSmartConfig(fallback);
    let cancelled = false;
    const params = new URLSearchParams({
      domainId: internship.domainId,
      domainName: internship.domainName || '',
      taskNumber: String(selectedTaskNum),
      assignmentId: `${internship.id}_t${selectedTaskNum}`,
    });
    fetch(`/api/submission-configs/resolve?${params.toString()}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data?.config) {
          setSmartConfig(data.config as AssignmentSubmissionConfig);
        }
      })
      .catch(() => {
        // Preset fallback already applied
      });
    return () => {
      cancelled = true;
    };
  }, [internship?.id, internship?.domainId, internship?.domainName, selectedTaskNum]);

  useEffect(() => {
    if (formDirtyRef.current) return;
    const existing = getTaskSubmission(selectedTaskNum);
    const nextKey = existing
      ? `${selectedTaskNum}:${existing.id}:${existing.updatedAt || existing.submittedAt || ''}`
      : `${selectedTaskNum}:none`;
    if (nextKey === hydratedKeyRef.current) return;
    hydratedKeyRef.current = nextKey;
    applySubmissionToForm(existing, selectedTaskNum);
  }, [selectedTaskNum, submissions, internship?.domainId, getTaskSubmission, applySubmissionToForm]);

  const markCareerKitPopupSeen = useCallback(async () => {
    setPopupDismissedLocally(true);
    const seenAt = new Date().toISOString();
    if (user) {
      updateLocalUser({
        ...user,
        careerKitPopupSeen: true,
        careerKitPopupSeenAt: seenAt,
        updatedAt: seenAt,
      });
    }
    try {
      const headers = await dataService.getAuthHeaders();
      await fetch('/api/career-kit/popup-seen', { method: 'POST', headers });
    } catch {
      // Best effort server sync; local user update still persisted below
    }
    if (user) {
      try {
        await dataService.saveUser({
          ...user,
          careerKitPopupSeen: true,
          careerKitPopupSeenAt: seenAt,
          updatedAt: seenAt,
        });
      } catch {
        // Ignore if rules/offline briefly block write
      }
    }
  }, [user, updateLocalUser]);

  const handleBuyCareerKit = async () => {
    if (!user) return;
    setCareerKitCheckoutError('');
    setCareerKitCheckoutSuccess('');

    if (!careerKitUnlock.unlocked) {
      setCareerKitCheckoutError('Complete all 5 internship tasks to unlock your Career Kit.');
      return;
    }

    if (!careerKitProduct) {
      if (onNavigateCareer) {
        await markCareerKitPopupSeen();
        onNavigateCareer();
        return;
      }
      setCareerKitCheckoutError(
        'The Career Kit product is currently being updated. Please check Certificates & Career Kit shortly.'
      );
      return;
    }

    setCareerKitCheckoutBusy(true);
    try {
      const orderRes = await dataService.createRazorpayOrder({
        productId: careerKitProduct.id,
        userName: user.name,
        customerEmail: user.email,
      });

      const loaded = await loadRazorpaySdk();
      if (!loaded || !window.Razorpay) {
        await dataService.recordRazorpayFailure(
          orderRes.purchaseId,
          'Razorpay Standard Checkout SDK could not be loaded.',
          { orderId: orderRes.orderId }
        );
        setCareerKitCheckoutError('Unable to load Razorpay Checkout. Please check your connection and retry.');
        return;
      }

      let settled = false;
      const rzp = new window.Razorpay({
        key: getPublicRazorpayKeyId(orderRes.keyId),
        amount: orderRes.amount,
        currency: orderRes.currency || 'INR',
        name: 'VirIntern',
        description: careerKitProduct.name,
        order_id: orderRes.orderId,
        prefill: {
          name: user.name || '',
          email: user.email || '',
        },
        notes: {
          purchaseId: orderRes.purchaseId,
          productId: careerKitProduct.id,
        },
        theme: { color: '#0A66C2' },
        handler: async (response) => {
          settled = true;
          const payload = {
            purchaseId: orderRes.purchaseId,
            razorpay_order_id: response.razorpay_order_id,
            razorpay_payment_id: response.razorpay_payment_id,
            razorpay_signature: response.razorpay_signature,
            productName: careerKitProduct.name,
            customerEmail: user.email,
          };
          savePendingRazorpayVerification(payload);
          try {
            const verifyRes = await dataService.verifyRazorpayPayment({
              purchaseId: payload.purchaseId,
              razorpay_order_id: payload.razorpay_order_id,
              razorpay_payment_id: payload.razorpay_payment_id,
              razorpay_signature: payload.razorpay_signature,
            });
            clearPendingRazorpayVerification();
            if (verifyRes.status === 'successful') {
              await markCareerKitPopupSeen();
              setCareerKitCheckoutSuccess(
                `Payment verified (${formatCurrency(verifyRes.purchase.finalAmount, verifyRes.purchase.currency)}). Your Career Kit is now unlocked!`
              );
              await refreshUser();
            } else {
              setCareerKitCheckoutError(verifyRes.message || 'Payment verification is pending.');
            }
          } catch (err: any) {
            setCareerKitCheckoutError(err?.message || 'Payment verification could not be completed.');
          }
        },
        modal: {
          ondismiss: async () => {
            if (settled) return;
            settled = true;
            await dataService.recordRazorpayFailure(
              orderRes.purchaseId,
              'Checkout closed before completing Razorpay payment.',
              { orderId: orderRes.orderId }
            );
            setCareerKitCheckoutError('Checkout was closed before payment completed.');
          },
        },
      });
      rzp.on('payment.failed', async (failEvent) => {
        if (settled) return;
        settled = true;
        const reason =
          failEvent?.error?.description ||
          failEvent?.error?.reason ||
          'Razorpay payment was declined or failed.';
        await dataService.recordRazorpayFailure(orderRes.purchaseId, reason, {
          orderId: orderRes.orderId,
        });
        setCareerKitCheckoutError(reason);
      });
      rzp.open();
    } catch (err: any) {
      setCareerKitCheckoutError(
        err?.message || 'Unable to start Career Kit checkout right now.'
      );
    } finally {
      setCareerKitCheckoutBusy(false);
    }
  };

  const handleAcceptAgreement = async () => {
    if (!user || !agreeChecked) return;
    setSavingAgreement(true);
    try {
      await dataService.saveEAgreement({
        userId: user.uid,
        userName: user.name,
        userEmail: user.email,
      });
      const updated = {
        ...user,
        agreementAccepted: true,
        agreementAcceptedAt: new Date().toISOString(),
        agreementVersion: 'v1.0-2026',
        updatedAt: new Date().toISOString(),
      };
      await dataService.saveUser(updated);
      updateLocalUser(updated);
    } finally {
      setSavingAgreement(false);
    }
  };

  const handleStartDomain = async (domain: DomainItem) => {
    if (!user) return;
    setStartingDomainId(domain.id);
    try {
      const rec = await dataService.startInternship(user, domain);
      setInternship(rec);
      await refreshUser();
      await syncServerClockAndCareerKit();
    } finally {
      setStartingDomainId(null);
    }
  };

  const handleVerifyYouTube = async () => {
    setVerifyingYt(true);
    try {
      const res = await youtubeService.autoVerifySubscription(
        ytHandle.trim() || user?.name || user?.email
      );
      setYtVerified(res);
      if (!ytHandle.trim() && res.subscriberName) {
        setYtHandle(res.subscriberName);
      }
      formDirtyRef.current = true;
    } finally {
      setVerifyingYt(false);
    }
  };

  const handleSubmitTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingTask || !internship || !activeTask) return;

    setSubmitError('');
    setSubmitSuccess('');

    if (!user?.uid) {
      setSubmitError('Your session is not ready yet. Please sign in again and retry.');
      return;
    }

    const existing = getTaskSubmission(activeTask.taskNumber);
    if (existing?.status === 'approved' || existing?.status === 'passed') {
      setSubmitError(`Task ${activeTask.taskNumber} is already approved.`);
      return;
    }

    const isTask1 = activeTask.taskNumber === 1;
    let payloadGithubUrl = '';
    let payloadProjectUrl = '';
    let payloadDriveUrl = '';
    let payloadNotes = notes.trim();
    let payloadLinkedinUrl = '';
    let ytProofValue: string | undefined = undefined;
    let payloadSubmittedLinks: Record<string, string> | undefined = undefined;
    let payloadUploadedFiles: UploadedSubmissionFileMeta[] | undefined = undefined;
    let payloadMandatoryFields: string[] | undefined = undefined;
    let payloadOptionalFields: string[] | undefined = undefined;

    if (isTask1) {
      const validation = validateTaskSubmissionInput({
        taskNumber: activeTask.taskNumber,
        ytHandle,
        ytVerified: Boolean(ytVerified?.verified),
        existingYtVerified: Boolean(
          existing?.youtubeSubscribedVerified || existing?.youtubeProofText || existing?.youtubeSubscribeProof
        ),
        existingOfferLetter: Boolean(existing?.offerLetterFileName || existing?.offerLetterVerified),
        linkedinUrl,
        githubUrl,
        projectUrl,
        driveUrl,
        notes,
      });

      if (!validation.valid) {
        setSubmitError(validation.error || 'Please complete all required submission fields.');
        return;
      }

      const { cleaned } = validation;
      payloadGithubUrl = cleaned.githubUrl || '';
      payloadProjectUrl = cleaned.projectUrl || '';
      payloadDriveUrl = cleaned.driveUrl || '';
      payloadNotes = cleaned.notes || '';
      payloadLinkedinUrl = cleaned.linkedinUrl || '';
      ytProofValue =
        cleaned.ytHandle ||
        existing?.youtubeProofText ||
        existing?.youtubeSubscribeProof ||
        ytVerified?.subscriberName ||
        undefined;
    } else {
      const activeConfig =
        smartConfig ||
        resolveAssignmentSubmissionConfig(
          internship.domainId,
          internship.domainName,
          activeTask.taskNumber
        );
      const domainValidation = validateDomainSubmission({
        config: activeConfig,
        submittedLinks: smartLinks,
        uploadedFiles: smartFiles,
        notes,
      });
      setSmartFieldErrors(domainValidation.errors);
      if (!domainValidation.valid) {
        setSubmitError(
          domainValidation.summaryError || 'Please complete all required submission fields for your domain.'
        );
        return;
      }
      const legacy = extractLegacyUrlFields(domainValidation.cleanedLinks);
      payloadGithubUrl = legacy.githubUrl || '';
      payloadProjectUrl = legacy.projectUrl || '';
      payloadDriveUrl = legacy.driveURL || '';
      payloadSubmittedLinks = domainValidation.cleanedLinks;
      payloadUploadedFiles = smartFiles;
      payloadMandatoryFields = [...activeConfig.mandatoryFields];
      payloadOptionalFields = [...activeConfig.optionalFields];
    }

    setSubmittingTask(true);
    try {
      await dataService.submitTask(
        {
          submissionId: existing?.id,
          assignmentId: `${internship.id}_t${activeTask.taskNumber}`,
          userId: user.uid,
          studentId: user.uid,
          userEmail: user.email,
          userName: user.name,
          domainId: internship.domainId,
          domainName: internship.domainName,
          taskId: activeTask.id,
          taskNumber: activeTask.taskNumber,
          projectId: activeTask.id,
          projectTitle: activeTask.title,
          level: activeTask.difficulty === 'Beginner' ? 'Easy' : (activeTask.difficulty as any),
          attemptNumber: (existing?.attemptNumber || 0) + 1,
          submissionType: activeTask.submissionType,
          content: payloadNotes,
          textResponse: payloadNotes,
          githubUrl: payloadGithubUrl || undefined,
          repositoryURL: payloadGithubUrl || undefined,
          projectUrl: payloadProjectUrl || undefined,
          demoURL: payloadProjectUrl || undefined,
          driveURL: payloadDriveUrl || undefined,
          notes: payloadNotes || undefined,
          mandatoryFields: payloadMandatoryFields,
          optionalFields: payloadOptionalFields,
          submittedLinks: payloadSubmittedLinks,
          uploadedFiles: payloadUploadedFiles,
          offerLetterFileName: isTask1
            ? existing?.offerLetterFileName || 'VirIntern_Official_Offer_Letter.pdf'
            : undefined,
          offerLetterVerified: isTask1 ? true : undefined,
          socialProofUrl: payloadLinkedinUrl || undefined,
          socialShareVerified: isTask1 ? Boolean(existing?.socialShareVerified) : undefined,
          youtubeProofText: ytProofValue,
          youtubeSubscribeProof: ytProofValue,
          youtubeSubscribedVerified: isTask1
            ? Boolean(ytVerified?.verified || existing?.youtubeSubscribedVerified)
            : undefined,
        },
        activeTask
      );
      formDirtyRef.current = false;
      setSmartFieldErrors({});
      setSubmitSuccess(SUBMISSION_SUCCESS_MESSAGE);
      void syncServerClockAndCareerKit();
    } catch (err: any) {
      setSubmitError(err?.message || 'Submission could not be saved.');
    } finally {
      setSubmittingTask(false);
    }
  };

  if (!user) return null;

  // 1. E-Agreement Gate
  if (!user.agreementAccepted) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10 animate-fadeIn">
        <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="flex items-center gap-3.5">
            <VirInternLogo variant="icon" size="lg" alt="VirIntern" />
            <div>
              <h1 className="text-xl font-bold text-slate-900 tracking-tight">
                Virtual Internship E-Agreement & Honor Code
              </h1>
              <p className="text-xs text-slate-600 mt-0.5">
                Review and accept the VirIntern program terms before selecting your internship domain
              </p>
            </div>
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded-xl p-5 space-y-3 text-xs sm:text-sm text-slate-700 leading-relaxed max-h-64 overflow-y-auto">
            <p className="font-bold text-slate-900">1. Sequential 5-Milestone Program Structure</p>
            <p>
              Each VirIntern virtual internship consists of 5 sequential milestones (20% progress per
              approved task). Task 1 has a 2-day deadline and Tasks 2–5 each have a 7-day deadline
              measured from their individual assignment date.
            </p>
            <p className="font-bold text-slate-900">2. Originality & Evidence Standards</p>
            <p>
              All submitted repositories, deployments, and documentation must represent your own
              original engineering effort. Submissions are reviewed against task rubrics (minimum
              passing score: 70/100).
            </p>
            <p className="font-bold text-slate-900">3. Verifiable Credentials & Career Kit</p>
            <p>
              Official Completion & Appreciation Certificates and the ₹99 Career Kit unlock strictly
              upon verified completion of all 5 milestones.
            </p>
          </div>

          <label className="flex items-start gap-3 cursor-pointer text-sm text-slate-900">
            <input
              type="checkbox"
              checked={agreeChecked}
              onChange={(e) => setAgreeChecked(e.target.checked)}
              className="mt-1 w-4 h-4 accent-[#0A66C2]"
            />
            <span>
              I have read and agree to the VirIntern Virtual Internship E-Agreement and Sequential
              Milestone Code of Conduct.
            </span>
          </label>

          <button
            type="button"
            disabled={!agreeChecked || savingAgreement}
            onClick={handleAcceptAgreement}
            className="min-h-[44px] px-6 py-2.5 rounded-xl bg-[#0A66C2] hover:bg-[#004182] disabled:opacity-50 text-white font-semibold text-sm transition-colors cursor-pointer"
          >
            {savingAgreement ? 'Saving Agreement...' : 'Accept & Continue to Domain Selection'}
          </button>
        </div>
      </div>
    );
  }

  const renderShortlistsBlock = () => {
    if (activeStudentShortlists.length === 0) return null;
    return (
      <section className="bg-white border border-blue-200 rounded-xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-semibold text-sm text-slate-900 flex items-center gap-2">
              <Briefcase className="w-4 h-4 text-[#0A66C2]" />
              Shortlisted by Partner Companies
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Verified recruiters who shortlisted your profile or applications
            </p>
          </div>
          {onNavigateOpportunities && (
            <button
              type="button"
              onClick={() => onNavigateOpportunities('applications')}
              className="min-h-[36px] inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-[#0A66C2] text-xs font-semibold cursor-pointer"
            >
              View Pipeline <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        <div className="divide-y divide-slate-100">
          {activeStudentShortlists.map((s) => {
            const rawStatus = String(s.status || 'Shortlisted').toLowerCase();
            const displayStatus =
              rawStatus === 'shortlisted'
                ? 'Shortlisted'
                : rawStatus === 'under_review'
                ? 'Under Review'
                : rawStatus === 'contacted'
                ? 'Contacted'
                : rawStatus === 'hired'
                ? 'Hired'
                : s.status;
            const sourceLabel =
              s.source === 'leaderboard'
                ? 'Leaderboard'
                : s.source === 'application'
                ? 'Application'
                : 'Talent Discovery';
            return (
              <div
                key={s.id}
                className="py-3 first:pt-1 last:pb-1 flex items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-sm text-slate-900 truncate">
                    {s.opportunityTitle || s.roleOrOpportunityTitle}
                  </p>
                  <p className="text-slate-600 mt-0.5 truncate tabular-nums">
                    <span className="font-medium text-[#0A66C2]">{s.companyName}</span>
                    {' · '}
                    {sourceLabel}
                    {' · '}
                    {new Date(s.updatedAt || s.createdAt).toLocaleDateString('en-IN')}
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-md border border-blue-200 bg-blue-50 text-[#0A66C2] text-[11px] font-semibold whitespace-nowrap shrink-0">
                  {displayStatus}
                </span>
              </div>
            );
          })}
        </div>
      </section>
    );
  };

  // 2. Domain Picker if no internship started yet
  if (!internship) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6 animate-fadeIn">
        {renderShortlistsBlock()}
        <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <p className="text-xs font-semibold text-[#0A66C2]">Step 2 · Choose Your Track</p>
            <h1 className="text-2xl font-bold text-slate-900 tracking-tight mt-1">
              Select Your Virtual Internship Domain
            </h1>
            <p className="text-sm text-slate-600 mt-1">
              Each student receives a structured 5-milestone project track, individual task deadlines,
              and an official offer letter.
            </p>
          </div>
          {onNavigateDomains && (
            <button
              type="button"
              onClick={onNavigateDomains}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#0A66C2] hover:underline shrink-0 cursor-pointer"
            >
              Browse Full Catalog <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {domains
            .filter((d) => d.isActive)
            .map((dom) => (
              <div
                key={dom.id}
                className="bg-white border border-slate-200 hover:border-blue-300 rounded-xl p-5 flex flex-col justify-between gap-4 transition-colors"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div
                      className={`w-10 h-10 rounded-lg bg-gradient-to-br ${dom.color} text-white flex items-center justify-center`}
                    >
                      <DynamicIcon name={dom.icon} className="w-5 h-5" />
                    </div>
                    <span className="text-xs font-medium text-slate-500 tabular-nums">
                      {dom.durationDays} Days · 5 Tasks
                    </span>
                  </div>
                  <div>
                    <h3 className="font-semibold text-base text-slate-900">{dom.name}</h3>
                    <p className="text-xs text-slate-600 mt-1 line-clamp-3 leading-relaxed">
                      {dom.description}
                    </p>
                  </div>
                  {dom.tags && dom.tags.length > 0 && (
                    <p className="text-[11px] text-slate-500">
                      {dom.tags.slice(0, 4).join(' · ')}
                    </p>
                  )}
                </div>

                <button
                  type="button"
                  disabled={startingDomainId === dom.id}
                  onClick={() => handleStartDomain(dom)}
                  className="w-full min-h-[40px] py-2 rounded-lg bg-[#0A66C2] hover:bg-[#004182] disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer"
                >
                  {startingDomainId === dom.id ? 'Enrolling...' : 'Start Virtual Internship'}
                </button>
              </div>
            ))}
        </div>
      </div>
    );
  }

  const clampedProgress = Math.max(0, Math.min(100, internship.progress || 0));
  const pendingTasksCount = Math.max(0, 5 - completedTasks.length);
  const activeSub = activeTask ? getTaskSubmission(activeTask.taskNumber) : undefined;
  const activeUnlocked = activeTask ? isTaskUnlocked(activeTask.taskNumber) : false;
  const activeDeadline = activeTask
    ? taskDeadlines[activeTask.taskNumber as 1 | 2 | 3 | 4 | 5]
    : null;
  const currentMilestoneSub = getTaskSubmission(internship.currentTask);
  const currentMilestoneTask = tasks.find((t) => t.taskNumber === internship.currentTask);

  let nextStepGuidance = `Complete Task ${internship.currentTask} (${currentMilestoneTask?.title || 'Next Milestone'}) to reach ${Math.min(100, (internship.currentTask) * 20)}% progress.`;
  if (clampedProgress >= 100 || careerKitUnlock.unlocked) {
    nextStepGuidance = careerKitPurchase
      ? 'All 5 milestones verified and Career Kit unlocked. Download your credentials anytime.'
      : `All 5 milestones verified! Your ₹${careerKitPriceInr} Career Kit is now unlocked.`;
  } else if (
    currentMilestoneSub?.status === 'submitted' ||
    currentMilestoneSub?.status === 'pending_review' ||
    currentMilestoneSub?.status === 'under_review'
  ) {
    nextStepGuidance = `Task ${internship.currentTask} is awaiting Admin verification. Deadlines pause while your work is reviewed.`;
  } else if (
    currentMilestoneSub?.status === 'revision_required' ||
    currentMilestoneSub?.status === 'rejected'
  ) {
    nextStepGuidance = `Revision requested on Task ${internship.currentTask}. Review feedback and resubmit your updated deliverable.`;
  }

  const ringRadius = 24;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringDashOffset = ringCircumference * (1 - clampedProgress / 100);

  const openTaskWorkspace = (taskNum: number) => {
    setSelectedTaskNum(taskNum);
    setActiveTab('tasks');
  };

  const renderDeadlineBadge = (evalStatus: ReturnType<typeof evaluateTaskDeadlineStatus>) => {
    if (evalStatus.status === 'completed') {
      return (
        <span className="text-xs font-semibold text-emerald-700 inline-flex items-center gap-1">
          <CheckCircle2 className="w-3.5 h-3.5" /> Verified
        </span>
      );
    }
    if (evalStatus.status === 'submitted') {
      return (
        <span className="text-xs font-semibold text-[#0A66C2] inline-flex items-center gap-1">
          <Clock className="w-3.5 h-3.5" /> {evalStatus.remainingLabel}
        </span>
      );
    }
    if (evalStatus.status === 'overdue') {
      return (
        <span className="text-xs font-semibold text-red-700 inline-flex items-center gap-1 tabular-nums">
          <AlertTriangle className="w-3.5 h-3.5" /> {evalStatus.remainingLabel}
        </span>
      );
    }
    if (evalStatus.status === 'due_soon') {
      return (
        <span className="text-xs font-semibold text-amber-700 inline-flex items-center gap-1 tabular-nums">
          <AlertCircle className="w-3.5 h-3.5" /> {evalStatus.remainingLabel}
        </span>
      );
    }
    if (evalStatus.status === 'locked') {
      return (
        <span className="text-xs font-medium text-slate-500 inline-flex items-center gap-1">
          <Lock className="w-3.5 h-3.5" /> Locked
        </span>
      );
    }
    return (
      <span className="text-xs font-medium text-slate-700 inline-flex items-center gap-1 tabular-nums">
        <Clock className="w-3.5 h-3.5 text-[#0A66C2]" /> {evalStatus.remainingLabel}
      </span>
    );
  };

  const renderCareerKitCard = (compact = false) => {
    const unlocked = careerKitUnlock.unlocked;
    const progressPct = Math.round((careerKitUnlock.completedCount / 5) * 100);

    return (
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <p className="text-xs font-semibold text-[#0A66C2]">
              {unlocked ? 'Unlocked Reward' : 'Milestone Reward'}
            </p>
            <h3 className="text-base sm:text-lg font-bold text-slate-900 flex items-center gap-2">
              {!unlocked && <Lock className="w-4 h-4 text-slate-500 shrink-0" />}
              <span>VirIntern Career Kit</span>
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed max-w-xl">
              {careerKitPurchase
                ? 'Your Career Kit purchase is verified and active inside your account.'
                : unlocked
                ? 'All 5 internship tasks are verified. Claim your official certificates and career preparation kit.'
                : 'Complete all 5 internship tasks to unlock your Career Kit.'}
            </p>
          </div>
          <div className="text-right shrink-0">
            <p className="text-xs text-slate-500">{careerKitPurchase ? 'Status' : 'One-time fee'}</p>
            <p className="text-2xl font-bold text-slate-900 tabular-nums">
              {careerKitPurchase ? 'Active' : `₹${careerKitPriceInr}`}
            </p>
          </div>
        </div>

        {!unlocked && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-600 tabular-nums">
              <span>{careerKitUnlock.completedCount} / 5 tasks verified</span>
              <span className="font-semibold text-slate-900">{progressPct}%</span>
            </div>
            <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
              <div
                className="h-full rounded-full bg-[#0A66C2] transition-all duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            {careerKitUnlock.task5SubmittedOnly && (
              <p className="text-xs text-amber-700 font-medium">
                Task 5 is submitted and pending verification. The Career Kit unlocks once an admin approves it.
              </p>
            )}
          </div>
        )}

        {!compact && (
          <ul className="space-y-2 pt-1 border-t border-slate-100">
            {CAREER_KIT_BENEFITS.map((benefit) => (
              <li key={benefit} className="flex items-start gap-2.5 text-xs text-slate-700">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <span>{benefit}</span>
              </li>
            ))}
          </ul>
        )}

        {careerKitCheckoutError && (
          <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
            {careerKitCheckoutError}
          </div>
        )}
        {careerKitCheckoutSuccess && (
          <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-medium">
            {careerKitCheckoutSuccess}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          {careerKitPurchase ? (
            <button
              type="button"
              onClick={onNavigateCareer}
              className="min-h-[40px] px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4" />
              Open Certificates & Kit
            </button>
          ) : unlocked ? (
            <button
              type="button"
              disabled={careerKitCheckoutBusy}
              onClick={handleBuyCareerKit}
              className="min-h-[40px] px-5 py-2 rounded-lg bg-[#0A66C2] hover:bg-[#004182] disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Package className="w-4 h-4" />
              {careerKitCheckoutBusy ? 'Opening Razorpay...' : `Buy Career Kit — ₹${careerKitPriceInr}`}
            </button>
          ) : (
            <button
              type="button"
              disabled
              className="min-h-[40px] px-4 py-2 rounded-lg bg-slate-100 border border-slate-200 text-slate-500 text-xs font-semibold inline-flex items-center gap-1.5 cursor-not-allowed"
            >
              <Lock className="w-3.5 h-3.5" />
              Locked Until Task 5 Verified
            </button>
          )}

          {compact && (
            <button
              type="button"
              onClick={() => setActiveTab('career_kit')}
              className="min-h-[40px] px-3 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              Details <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}

          {!compact && onNavigateCareer && (
            <button
              type="button"
              onClick={onNavigateCareer}
              className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Award className="w-3.5 h-3.5 text-[#0A66C2]" />
              Certificates Page
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-slate-50/70">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 flex flex-col lg:flex-row gap-6">
        {/* Desktop Sidebar Navigation */}
        <aside className="hidden lg:flex lg:flex-col w-60 shrink-0 gap-5">
          <div className="sticky top-20 space-y-5">
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="flex items-center gap-3 min-w-0">
                <UserAvatar name={user.name} photoURL={user.photoURL} size="md" shape="circle" />
                <div className="min-w-0">
                  <p className="text-sm font-bold text-slate-900 truncate">{user.name}</p>
                  <p className="text-xs text-[#0A66C2] font-medium truncate">
                    {internship.domainName}
                  </p>
                </div>
              </div>
              <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600 tabular-nums">
                <span>Progress</span>
                <span className="font-bold text-slate-900">{clampedProgress}%</span>
              </div>
              <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${
                    clampedProgress >= 100 ? 'bg-emerald-600' : 'bg-[#0A66C2]'
                  }`}
                  style={{ width: `${clampedProgress}%` }}
                />
              </div>
            </div>

            <nav aria-label="Student dashboard sections" className="bg-white border border-slate-200 rounded-xl p-2 space-y-0.5">
              {DASHBOARD_NAV.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                const count =
                  item.id === 'notifications'
                    ? unreadNotifCount
                    : item.id === 'tasks'
                    ? pendingTasksCount
                    : item.id === 'opportunities'
                    ? opportunities.length
                    : 0;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className={`w-full min-h-[40px] px-3 py-2 rounded-lg flex items-center justify-between text-sm font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#F0F7FF] text-[#0A66C2] font-semibold'
                        : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 whitespace-nowrap">
                      <Icon className="w-4 h-4 shrink-0" />
                      {item.label}
                    </span>
                    {count > 0 && (
                      <span
                        className={`text-[11px] font-semibold tabular-nums ${
                          item.id === 'notifications' && active
                            ? 'text-[#0A66C2]'
                            : item.id === 'notifications'
                            ? 'text-red-600'
                            : 'text-slate-500'
                        }`}
                      >
                        {count}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            <div className="bg-white border border-slate-200 rounded-xl p-2 space-y-0.5">
              <p className="px-3 pt-1.5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Resources
              </p>
              <button
                type="button"
                onClick={() => setShowOfferModal(true)}
                className="w-full min-h-[38px] px-3 py-1.5 rounded-lg flex items-center gap-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <FileText className="w-4 h-4 text-[#0A66C2]" />
                Offer Letter
              </button>
              <button
                type="button"
                onClick={() => setShowGuideModal(true)}
                className="w-full min-h-[38px] px-3 py-1.5 rounded-lg flex items-center gap-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <BookOpen className="w-4 h-4 text-emerald-600" />
                Tasks Guide (PDF)
              </button>
              {onNavigateStore && (
                <button
                  type="button"
                  onClick={onNavigateStore}
                  className="w-full min-h-[38px] px-3 py-1.5 rounded-lg flex items-center gap-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <ShoppingBag className="w-4 h-4 text-sky-600" />
                  VirIntern Store
                </button>
              )}
            </div>
          </div>
        </aside>

        {/* Main Content Column */}
        <div className="flex-1 min-w-0 space-y-5">
          {/* Mobile / Tablet Navigation Strip */}
          <div className="lg:hidden bg-white border border-slate-200 rounded-xl p-1.5 overflow-x-auto">
            <div className="flex items-center gap-1 min-w-max">
              {DASHBOARD_NAV.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                const badge = item.id === 'notifications' ? unreadNotifCount : 0;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className={`min-h-[44px] px-3.5 py-2 rounded-lg flex items-center gap-2 text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#F0F7FF] text-[#0A66C2]'
                        : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                    {badge > 0 && (
                      <span className="text-[11px] font-bold text-red-600 tabular-nums">
                        {badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: VIRINTERN_EASE }}
              className="space-y-5"
            >
              {/* ================= OVERVIEW ================= */}
              {activeTab === 'overview' && (
                <>
                  <header className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div className="space-y-1 min-w-0">
                      <p className="text-xs font-semibold text-[#0A66C2]">
                        {internship.domainName} Virtual Internship
                      </p>
                      <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
                        Welcome back, {user.name.split(' ')[0]}
                      </h1>
                      <p className="text-xs sm:text-sm text-slate-600">
                        {nextStepGuidance}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setShowOfferModal(true)}
                        className="min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <FileText className="w-3.5 h-3.5 text-[#0A66C2]" />
                        Offer Letter
                      </button>
                      <button
                        type="button"
                        onClick={() => openTaskWorkspace(internship.currentTask || 1)}
                        className="min-h-[40px] px-4 py-2 rounded-lg bg-[#0A66C2] hover:bg-[#004182] text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        Go to Task {internship.currentTask || 1}
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </header>

                  {/* 4-column flat tabular KPI row */}
                  <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                    <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
                      <p className="text-xs font-medium text-slate-500">Tasks Completed</p>
                      <p className="text-2xl font-bold text-slate-900 tabular-nums">
                        {completedTasks.length} / 5
                      </p>
                      <p className="text-[11px] text-slate-500 tabular-nums">
                        {pendingTasksCount} pending
                      </p>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
                      <p className="text-xs font-medium text-slate-500">Overall Progress</p>
                      <p className="text-2xl font-bold text-slate-900 tabular-nums">
                        <AnimatedCounter value={clampedProgress} suffix="%" />
                      </p>
                      <p className="text-[11px] text-slate-500 tabular-nums">
                        {daysLeft} days left in program
                      </p>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
                      <p className="text-xs font-medium text-slate-500">Next Deadline</p>
                      <p
                        className={`text-sm sm:text-base font-bold tabular-nums leading-snug ${
                          nextActiveDeadline?.isOverdue
                            ? 'text-red-700'
                            : nextActiveDeadline?.isApproaching
                            ? 'text-amber-700'
                            : 'text-slate-900'
                        }`}
                      >
                        {nextActiveDeadline
                          ? nextActiveDeadline.remainingLabel
                          : careerKitUnlock.unlocked
                          ? 'All complete'
                          : 'On schedule'}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {nextActiveDeadline
                          ? `Task ${nextActiveDeadline.taskNumber} · ${nextActiveDeadline.dueDateLabel}`
                          : 'No pending due dates'}
                      </p>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
                      <p className="text-xs font-medium text-slate-500">Performance Score</p>
                      <p className="text-2xl font-bold text-slate-900 tabular-nums">
                        {performanceStats.totalPoints}
                      </p>
                      <p className="text-[11px] text-slate-500 tabular-nums">
                        {performanceStats.rank
                          ? `Cohort Rank #${performanceStats.rank}`
                          : `Avg ${performanceStats.avgScore}/100`}
                      </p>
                    </div>
                  </section>

                  {/* Progress Stepper + Profile Completion */}
                  <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
                    <section className="xl:col-span-2 bg-white border border-slate-200 rounded-xl p-5 space-y-5">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-3.5">
                          <div className="relative w-14 h-14 shrink-0 flex items-center justify-center">
                            <svg className="w-14 h-14 -rotate-90" viewBox="0 0 60 60" aria-hidden="true">
                              <circle
                                cx="30"
                                cy="30"
                                r={ringRadius}
                                fill="none"
                                stroke="#e2e8f0"
                                strokeWidth="5"
                              />
                              <motion.circle
                                cx="30"
                                cy="30"
                                r={ringRadius}
                                fill="none"
                                stroke={clampedProgress >= 100 ? '#057642' : '#0A66C2'}
                                strokeWidth="5"
                                strokeLinecap="round"
                                strokeDasharray={ringCircumference}
                                initial={{ strokeDashoffset: ringCircumference }}
                                animate={{ strokeDashoffset: ringDashOffset }}
                                transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
                              />
                            </svg>
                            <span className="absolute text-xs font-bold text-slate-900 tabular-nums">
                              {clampedProgress}%
                            </span>
                          </div>
                          <div>
                            <h2 className="font-semibold text-sm text-slate-900">
                              Internship Milestones
                            </h2>
                            <p className="text-xs text-slate-500 mt-0.5">
                              Task 1 has a 2-day window · Tasks 2–5 have 7 days each
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setActiveTab('tasks')}
                          className="text-xs font-semibold text-[#0A66C2] hover:underline cursor-pointer"
                        >
                          View All Tasks
                        </button>
                      </div>

                      <div className="grid grid-cols-5 gap-2 text-center pt-1">
                        {[1, 2, 3, 4, 5].map((num) => {
                          const ev = taskDeadlines[num as 1 | 2 | 3 | 4 | 5];
                          const done = ev.status === 'completed';
                          const overdue = ev.status === 'overdue';
                          const current = !done && internship.currentTask === num;
                          return (
                            <button
                              key={num}
                              type="button"
                              onClick={() => openTaskWorkspace(num)}
                              className="flex flex-col items-center gap-1.5 group cursor-pointer"
                            >
                              <div
                                className={`w-9 h-9 rounded-full flex items-center justify-center text-xs font-bold border-2 transition-colors ${
                                  done
                                    ? 'bg-emerald-600 border-emerald-600 text-white'
                                    : overdue
                                    ? 'bg-red-50 border-red-500 text-red-700'
                                    : current
                                    ? 'bg-[#0A66C2] border-[#0A66C2] text-white'
                                    : 'bg-white border-slate-300 text-slate-500 group-hover:border-[#0A66C2]'
                                }`}
                              >
                                {done ? <Check className="w-4 h-4" /> : num}
                              </div>
                              <span className="text-[11px] font-medium text-slate-700 tabular-nums">
                                Task {num}
                              </span>
                              <span className="text-[10px] text-slate-400 tabular-nums">
                                {getTaskDeadlineDays(num)}d
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </section>

                    <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4">
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between">
                          <h2 className="font-semibold text-sm text-slate-900">Profile Completion</h2>
                          <span className="text-sm font-bold text-[#0A66C2] tabular-nums">
                            {profileCompletion.percent}%
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[#0A66C2] transition-all duration-300"
                            style={{ width: `${profileCompletion.percent}%` }}
                          />
                        </div>
                        <p className="text-xs text-slate-600 leading-relaxed">
                          {profileCompletion.missing.length === 0
                            ? 'Your student talent profile is complete and recruiter-ready.'
                            : `Missing: ${profileCompletion.missing.slice(0, 3).join(', ')}${
                                profileCompletion.missing.length > 3 ? '...' : ''
                              }`}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onNavigateOpportunities?.('browse')}
                        className="min-h-[38px] w-full px-3 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
                      >
                        Explore Opportunities
                      </button>
                    </section>
                  </div>

                  {/* Career Kit quick status card */}
                  {renderCareerKitCard(true)}

                  {/* Active Shortlists */}
                  {renderShortlistsBlock()}

                  {/* 3D Credential Milestone Card upon 100% Completion */}
                  {clampedProgress >= 100 && (
                    <section className="rounded-xl vi-navy-stage border border-sky-400/20 p-5 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-5 items-center text-white">
                      <div className="lg:col-span-6 space-y-3">
                        <p className="text-xs font-semibold text-sky-300 inline-flex items-center gap-1.5">
                          <Award className="w-4 h-4" /> Verified Credential Ready
                        </p>
                        <h2 className="text-xl font-bold tracking-tight">
                          Your Official {internship.domainName} Credential is Ready
                        </h2>
                        <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                          All 5 milestones are verified. View and download your Completion &
                          Appreciation Certificates anytime.
                        </p>
                        {onNavigateCareer && (
                          <button
                            type="button"
                            onClick={onNavigateCareer}
                            className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#06B6D4] hover:bg-cyan-400 text-slate-950 font-bold text-xs cursor-pointer"
                          >
                            Open Certificates & Career Kit <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      <div className="lg:col-span-6">
                        <LazyBoundary
                          fallback={
                            <div className="h-[220px] rounded-xl vi-navy-glass border border-sky-400/20 flex items-center justify-center text-xs text-sky-200">
                              Loading credential preview...
                            </div>
                          }
                          errorFallback={
                            <div className="h-[220px] rounded-xl vi-navy-glass border border-sky-400/20 flex flex-col items-center justify-center text-center p-6">
                              <Award className="w-8 h-8 text-sky-400 mb-2" />
                              <p className="text-sm font-bold text-white">{user.name}</p>
                              <p className="text-xs text-sky-200 mt-1">
                                {internship.domainName} · Verified Credential Ready
                              </p>
                            </div>
                          }
                        >
                          <LazySection3DShowcase
                            kind="certificate"
                            ariaLabel={`3D verified internship certificate preview for ${user.name}`}
                            className="h-[220px]"
                            certificateMeta={{
                              recipient: user.name,
                              domain: internship.domainName,
                              certId: 'VERIFIED-100',
                            }}
                          />
                        </LazyBoundary>
                      </div>
                    </section>
                  )}

                  {/* Quick Previews: Deadlines / Alerts + Opportunities */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                      <div className="flex items-center justify-between">
                        <h2 className="font-semibold text-sm text-slate-900">
                          Recent Notifications
                        </h2>
                        <button
                          type="button"
                          onClick={() => setActiveTab('notifications')}
                          className="text-xs font-semibold text-[#0A66C2] hover:underline cursor-pointer"
                        >
                          View All
                        </button>
                      </div>
                      {derivedAlerts.length === 0 && notifications.length === 0 ? (
                        <p className="text-xs text-slate-500 py-4 text-center">
                          No new notifications right now.
                        </p>
                      ) : (
                        <div className="divide-y divide-slate-100">
                          {derivedAlerts.slice(0, 2).map((alert) => (
                            <div key={alert.id} className="py-2.5 text-xs space-y-0.5">
                              <p
                                className={`font-semibold ${
                                  alert.severity === 'danger'
                                    ? 'text-red-700'
                                    : alert.severity === 'warning'
                                    ? 'text-amber-800'
                                    : 'text-emerald-700'
                                }`}
                              >
                                {alert.title}
                              </p>
                              <p className="text-slate-600">{alert.message}</p>
                            </div>
                          ))}
                          {notifications
                            .filter((n) => !n.isDismissed)
                            .slice(0, 3)
                            .map((n) => (
                              <div key={n.id} className="py-2.5 text-xs space-y-0.5">
                                <p className="font-semibold text-slate-900">{n.title}</p>
                                <p className="text-slate-600 line-clamp-2">{n.message}</p>
                              </div>
                            ))}
                        </div>
                      )}
                    </section>

                    <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                      <div className="flex items-center justify-between">
                        <h2 className="font-semibold text-sm text-slate-900">
                          Open Partner Opportunities
                        </h2>
                        <button
                          type="button"
                          onClick={() => setActiveTab('opportunities')}
                          className="text-xs font-semibold text-[#0A66C2] hover:underline cursor-pointer"
                        >
                          See All
                        </button>
                      </div>
                      {opportunities.length === 0 ? (
                        <p className="text-xs text-slate-500 py-4 text-center">
                          New partner internships and jobs will appear here.
                        </p>
                      ) : (
                        <div className="divide-y divide-slate-100">
                          {opportunities.slice(0, 3).map((opp) => (
                            <div key={opp.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                              <div className="min-w-0">
                                <p className="font-semibold text-slate-900 truncate">{opp.title}</p>
                                <p className="text-slate-500 truncate">
                                  {opp.companyName} · {opp.locationType}
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() => onNavigateOpportunities?.('browse')}
                                className="shrink-0 text-xs font-semibold text-[#0A66C2] hover:underline cursor-pointer"
                              >
                                View
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  </div>
                </>
              )}

              {/* ================= TASKS ================= */}
              {activeTab === 'tasks' && (
                <>
                  <header className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h1 className="text-xl font-bold text-slate-900 tracking-tight">
                        Internship Tasks & Deadlines
                      </h1>
                      <p className="text-xs text-slate-600 mt-1">
                        Deadlines use server timestamps: Task 1 is due in 2 days, Tasks 2–5 in 7 days
                        each from unlock. Incomplete tasks are never auto-completed.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowGuideModal(true)}
                      className="min-h-[38px] px-3.5 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                    >
                      <BookOpen className="w-3.5 h-3.5 text-emerald-600" />
                      Tasks Guide (PDF)
                    </button>
                  </header>

                  {/* 5 Task Cards */}
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
                    {tasks.map((task) => {
                      const num = task.taskNumber as 1 | 2 | 3 | 4 | 5;
                      const ev = taskDeadlines[num];
                      const sub = getTaskSubmission(num);
                      const statusMeta = getSubmissionStatusMeta(sub?.status);
                      const selected = selectedTaskNum === num;
                      const meta = LEVEL_SUMMARIES[num];

                      return (
                        <button
                          key={num}
                          type="button"
                          onClick={() => setSelectedTaskNum(num)}
                          className={`text-left rounded-xl border p-4 space-y-3 transition-colors cursor-pointer ${
                            selected
                              ? 'bg-[#F0F7FF]/60 border-[#0A66C2] ring-1 ring-[#0A66C2]'
                              : ev.isOverdue
                              ? 'bg-white border-red-200 hover:border-red-300'
                              : ev.isApproaching
                              ? 'bg-white border-amber-200 hover:border-amber-300'
                              : 'bg-white border-slate-200 hover:border-blue-300'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#0A66C2] tabular-nums">
                              Task {num} · {meta?.weekLabel}
                            </span>
                            <span
                              className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${statusMeta.className}`}
                            >
                              {ev.status === 'locked' ? 'Locked' : statusMeta.label}
                            </span>
                          </div>

                          <div>
                            <h3 className="font-semibold text-sm text-slate-900 line-clamp-1">
                              {task.title}
                            </h3>
                            <p className="text-xs text-slate-500 mt-0.5 line-clamp-1">
                              {meta?.shortTitle} · {ev.durationDays}-day window
                            </p>
                          </div>

                          <div className="pt-2.5 border-t border-slate-100 space-y-1.5 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-slate-500">Countdown</span>
                              {renderDeadlineBadge(ev)}
                            </div>
                            <div className="flex items-center justify-between gap-2 tabular-nums">
                              <span className="text-slate-500">Due date</span>
                              <span className="text-slate-700 font-medium">{ev.dueDateLabel}</span>
                            </div>
                            {sub?.submittedAt && (
                              <div className="flex items-center justify-between gap-2 tabular-nums">
                                <span className="text-slate-500">Submitted</span>
                                <span className="text-slate-700">
                                  {formatShortDateTime(sub.submittedAt)}
                                </span>
                              </div>
                            )}
                            {isEvaluationPublished(sub) &&
                            typeof (sub?.marksAwarded ?? sub?.rubricScore) === 'number' ? (
                              <div className="flex items-center justify-between gap-2 tabular-nums">
                                <span className="text-slate-500">Marks</span>
                                <span className="font-semibold text-emerald-700">
                                  {sub?.marksAwarded ?? sub?.rubricScore}/{sub?.maxMarks || 100}
                                </span>
                              </div>
                            ) : sub?.submittedAt ? (
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-slate-500">Evaluation</span>
                                <span className="text-slate-600 font-medium">Pending Manual Review</span>
                              </div>
                            ) : null}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Selected Task Submission Workspace */}
                  {activeTask && activeDeadline && (
                    <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
                      <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-100">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-semibold text-[#0A66C2] tabular-nums">
                              Task {activeTask.taskNumber} of 5
                            </span>
                            <span className="text-slate-300">·</span>
                            <span className="text-slate-600">{activeTask.difficulty}</span>
                            <span className="text-slate-300">·</span>
                            <span className="text-slate-600 tabular-nums">
                              {activeDeadline.durationDays}-day deadline
                            </span>
                          </div>
                          <h2 className="text-lg sm:text-xl font-bold text-slate-900">
                            {activeTask.title}
                          </h2>
                          <p className="text-sm text-slate-600">{activeTask.objective}</p>
                        </div>

                        <div className="text-left sm:text-right space-y-1 shrink-0">
                          <div>{renderDeadlineBadge(activeDeadline)}</div>
                          <p className="text-[11px] text-slate-500 tabular-nums">
                            Due: {activeDeadline.dueDateLabel}
                          </p>
                          {activeSub?.submittedAt && (
                            <p className="text-[11px] text-slate-500 tabular-nums">
                              Recorded: {formatShortDateTime(activeSub.submittedAt)}
                            </p>
                          )}
                        </div>
                      </div>

                      {activeDeadline.isOverdue && (
                        <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 flex items-start gap-2">
                          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                          <span>
                            <strong>Overdue:</strong> This task passed its due date ({activeDeadline.dueDateLabel}).
                            Please submit your completed work as soon as possible for mentor review.
                          </span>
                        </div>
                      )}
                      {activeDeadline.isApproaching && (
                        <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800 flex items-start gap-2">
                          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                          <span>
                            <strong>Deadline approaching:</strong> {activeDeadline.remainingLabel} (due {activeDeadline.dueDateLabel}).
                          </span>
                        </div>
                      )}

                      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
                        <div className="lg:col-span-2 space-y-4">
                          <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-3">
                            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                              Task Instructions
                            </h3>
                            <ul className="space-y-2">
                              {activeTask.instructions.map((step, i) => (
                                <li key={i} className="text-xs text-slate-700 flex items-start gap-2">
                                  <span className="w-5 h-5 rounded-full bg-blue-100 text-[#0A66C2] font-bold text-[10px] flex items-center justify-center shrink-0">
                                    {i + 1}
                                  </span>
                                  <span>{step}</span>
                                </li>
                              ))}
                            </ul>
                            <div className="pt-2.5 border-t border-slate-200 text-xs text-slate-600">
                              <span className="font-semibold text-slate-900">Expected Output: </span>
                              {activeTask.expectedOutput}
                            </div>
                          </div>

                          {activeSub && isEvaluationPublished(activeSub) ? (
                            <div className="rounded-xl border border-blue-200 bg-[#F0F7FF] p-4 space-y-2.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <p className="text-xs font-bold text-slate-900">
                                  Evaluation Result
                                </p>
                                {(() => {
                                  const badge = getEvaluationSourceBadge(
                                    resolveEvaluationSource(activeSub)
                                  );
                                  return badge ? (
                                    <span
                                      className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${badge.badgeClass}`}
                                    >
                                      {badge.label}
                                    </span>
                                  ) : null;
                                })()}
                              </div>

                              <div className="grid grid-cols-2 gap-2 text-xs">
                                <div className="rounded-lg bg-white border border-blue-100 p-2">
                                  <span className="block text-[10px] text-slate-500">Status</span>
                                  <span className="font-bold text-slate-900">
                                    {getSubmissionStatusMeta(activeSub.status).label}
                                  </span>
                                </div>
                                {typeof (activeSub.marksAwarded ?? activeSub.rubricScore) === 'number' && (
                                  <div className="rounded-lg bg-white border border-blue-100 p-2 tabular-nums">
                                    <span className="block text-[10px] text-slate-500">Marks Awarded</span>
                                    <span className="font-bold text-[#0A66C2]">
                                      {activeSub.marksAwarded ?? activeSub.rubricScore} /{' '}
                                      {activeSub.maxMarks || 100} (
                                      {typeof activeSub.percentage === 'number'
                                        ? activeSub.percentage
                                        : computePercentage(
                                            Number(activeSub.marksAwarded ?? activeSub.rubricScore ?? 0),
                                            Number(activeSub.maxMarks || 100)
                                          )}
                                      %)
                                    </span>
                                  </div>
                                )}
                              </div>

                              {activeSub.adminFeedback && (
                                <div className="text-xs text-slate-700 leading-relaxed">
                                  <span className="font-bold text-slate-900">Admin Feedback: </span>
                                  {activeSub.adminFeedback}
                                </div>
                              )}

                              {activeSub.status === 'revision_required' &&
                                activeSub.revisionInstructions && (
                                  <div className="rounded-lg bg-amber-50 border border-amber-200 p-2.5 text-xs text-amber-900">
                                    <span className="font-bold block mb-0.5">
                                      Revision Instructions
                                    </span>
                                    {activeSub.revisionInstructions}
                                  </div>
                                )}

                              {activeSub.reviewedBy && (
                                <p className="text-[11px] text-slate-500">
                                  Evaluated by {activeSub.reviewedBy}
                                  {activeSub.reviewedAt
                                    ? ` · ${formatShortDateTime(activeSub.reviewedAt)}`
                                    : ''}
                                </p>
                              )}
                            </div>
                          ) : activeSub?.submittedAt ? (
                            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600 space-y-1">
                              <p className="font-bold text-slate-800">
                                Pending Manual Review
                              </p>
                              <p>
                                Your work has been submitted for manual review by the VirIntern evaluation team. Marks and feedback will appear here once published.
                              </p>
                            </div>
                          ) : null}

                          {activeSub && isEvaluationPublished(activeSub) && (
                            <RubricEvaluationBreakdown
                              submissionId={activeSub.submissionId || activeSub.id}
                              fallbackCriteria={activeSub.rubricEvaluations}
                              fallbackFeedback={activeSub.rubricFeedback}
                              fallbackScore={activeSub.rubricScore}
                              maxMarks={activeSub.maxMarks || 100}
                              isPublished={true}
                            />
                          )}
                        </div>

                        <div className="lg:col-span-3">
                          {!activeUnlocked ? (
                            <div className="rounded-xl border border-slate-200 bg-slate-50 p-8 text-center space-y-2">
                              <Lock className="w-7 h-7 text-slate-400 mx-auto" />
                              <p className="font-semibold text-sm text-slate-900">
                                Task {activeTask.taskNumber} is Currently Locked
                              </p>
                              <p className="text-xs text-slate-600">
                                Complete and receive approval on Task {activeTask.taskNumber - 1} to
                                unlock this milestone and start its {activeDeadline.durationDays}-day timer.
                              </p>
                            </div>
                          ) : (
                            <form onSubmit={handleSubmitTask} className="space-y-4">
                              {submitError && (
                                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 flex items-start gap-2">
                                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                                  <span>{submitError}</span>
                                </div>
                              )}
                              {submitSuccess && (
                                <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-start gap-2">
                                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                                  <span>{submitSuccess}</span>
                                </div>
                              )}

                              {activeTask.taskNumber === 1 ? (
                                <>
                                  <div className="rounded-xl border border-blue-200 bg-[#F0F7FF]/60 p-4 space-y-1.5">
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="text-xs font-semibold text-slate-900">
                                        1. Official Internship Offer Letter
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => setShowOfferModal(true)}
                                        className="text-xs font-semibold text-[#0A66C2] hover:underline cursor-pointer"
                                      >
                                        Preview Offer Letter
                                      </button>
                                    </div>
                                    <p className="text-xs text-slate-600">
                                      Your personalized offer letter is automatically linked to your submission.
                                    </p>
                                  </div>

                                  <div className="rounded-xl border border-slate-200 p-4 space-y-3">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <span className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                                        <Youtube className="w-4 h-4 text-red-600" />
                                        2. Official YouTube Community ({YOUTUBE_CONFIG.channelHandle})
                                      </span>
                                      <a
                                        href={YOUTUBE_CONFIG.channelUrl}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="inline-flex items-center gap-1 text-xs font-semibold text-red-600 hover:underline"
                                      >
                                        Open Channel <ExternalLink className="w-3 h-3" />
                                      </a>
                                    </div>
                                    <div className="flex flex-col sm:flex-row gap-2">
                                      <input
                                        type="text"
                                        value={ytHandle}
                                        onChange={(e) => {
                                          formDirtyRef.current = true;
                                          setYtHandle(e.target.value);
                                        }}
                                        placeholder="Your YouTube handle or channel name (e.g. @yourname)"
                                        className="flex-1 min-h-[40px] px-3 py-2 rounded-lg border border-slate-200 text-xs focus:outline-none focus:border-[#0A66C2]"
                                      />
                                      <button
                                        type="button"
                                        disabled={verifyingYt}
                                        onClick={handleVerifyYouTube}
                                        className="min-h-[40px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                                      >
                                        <RefreshCw className={`w-3.5 h-3.5 ${verifyingYt ? 'animate-spin' : ''}`} />
                                        {verifyingYt ? 'Checking...' : 'Verify with Google'}
                                      </button>
                                    </div>
                                    {ytVerified && (
                                      <p
                                        className={`text-xs font-medium ${
                                          ytVerified.verified
                                            ? 'text-emerald-700'
                                            : ytVerified.status === 'not_subscribed'
                                            ? 'text-rose-700'
                                            : 'text-amber-700'
                                        }`}
                                      >
                                        {ytVerified.message}
                                      </p>
                                    )}
                                  </div>

                                  <div>
                                    <label className="text-xs font-semibold text-slate-900 mb-1 flex items-center gap-1.5">
                                      <Linkedin className="w-4 h-4 text-[#0A66C2]" />
                                      3. LinkedIn Commencement Announcement Post URL *
                                    </label>
                                    <input
                                      type="url"
                                      value={linkedinUrl}
                                      onChange={(e) => {
                                        formDirtyRef.current = true;
                                        setLinkedinUrl(e.target.value);
                                      }}
                                      placeholder="https://www.linkedin.com/posts/..."
                                      className="w-full min-h-[40px] px-3 py-2 rounded-lg border border-slate-200 text-xs focus:outline-none focus:border-[#0A66C2]"
                                    />
                                  </div>
                                </>
                              ) : (
                                <DomainSmartSubmissionForm
                                  config={
                                    smartConfig ||
                                    resolveAssignmentSubmissionConfig(
                                      internship.domainId,
                                      internship.domainName,
                                      activeTask.taskNumber
                                    )
                                  }
                                  domainName={internship.domainName}
                                  taskNumber={activeTask.taskNumber}
                                  deadlineLabel={
                                    activeDeadline?.dueAt
                                      ? `Due ${new Date(activeDeadline.dueAt).toLocaleDateString()}`
                                      : undefined
                                  }
                                  submittedLinks={smartLinks}
                                  uploadedFiles={smartFiles}
                                  fieldErrors={smartFieldErrors}
                                  disabled={
                                    submittingTask ||
                                    activeSub?.status === 'approved' ||
                                    activeSub?.status === 'passed'
                                  }
                                  onChangeLink={(fieldKey: SubmissionFieldKey, val: string) => {
                                    formDirtyRef.current = true;
                                    setSmartLinks((prev) => ({ ...prev, [fieldKey]: val }));
                                    setSmartFieldErrors((prev) => {
                                      if (!prev[fieldKey]) return prev;
                                      const next = { ...prev };
                                      delete next[fieldKey];
                                      return next;
                                    });
                                  }}
                                  onAddFile={(file) => {
                                    formDirtyRef.current = true;
                                    setSmartFiles((prev) => [...prev, file]);
                                    setSmartFieldErrors((prev) => {
                                      const next = { ...prev };
                                      delete next[file.fieldKey];
                                      return next;
                                    });
                                  }}
                                  onRemoveFile={(fileId) => {
                                    formDirtyRef.current = true;
                                    setSmartFiles((prev) => prev.filter((f) => f.fileId !== fileId));
                                  }}
                                />
                              )}

                              <div>
                                <label className="block text-xs font-semibold text-slate-900 mb-1">
                                  Implementation Notes & Summary
                                </label>
                                <textarea
                                  rows={3}
                                  value={notes}
                                  onChange={(e) => {
                                    formDirtyRef.current = true;
                                    setNotes(e.target.value);
                                  }}
                                  placeholder="Summarize what you built, architecture decisions, and how to test..."
                                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs focus:outline-none focus:border-[#0A66C2]"
                                />
                              </div>

                              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                                <button
                                  type="submit"
                                  disabled={
                                    submittingTask ||
                                    activeSub?.status === 'approved' ||
                                    activeSub?.status === 'passed'
                                  }
                                  className="min-h-[42px] inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#0A66C2] hover:bg-[#004182] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                                >
                                  <Send className="w-3.5 h-3.5" />
                                  {activeSub?.status === 'approved' || activeSub?.status === 'passed'
                                    ? 'Already Verified'
                                    : submittingTask
                                    ? 'Submitting...'
                                    : activeSub
                                    ? `Resubmit Task ${activeTask.taskNumber}`
                                    : `Submit Task ${activeTask.taskNumber} for Verification`}
                                </button>
                              </div>
                            </form>
                          )}
                        </div>
                      </div>
                    </section>
                  )}
                </>
              )}

              {/* ================= PERFORMANCE ================= */}
              {activeTab === 'performance' && (
                <>
                  <header className="bg-white border border-slate-200 rounded-xl p-5">
                    <h1 className="text-xl font-bold text-slate-900 tracking-tight">
                      Performance & Standings
                    </h1>
                    <p className="text-xs text-slate-600 mt-1">
                      Track your verified milestone scores, cohort leaderboard ranking, earned
                      badges, and official documents.
                    </p>
                  </header>

                  <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                    <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
                      <p className="text-xs text-slate-500">Average Score</p>
                      <p className="text-2xl font-bold text-slate-900 tabular-nums">
                        {performanceStats.gradedCount > 0 ? `${performanceStats.avgScore}%` : '—'}
                      </p>
                    </div>
                    <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
                      <p className="text-xs text-slate-500">Total Points</p>
                      <p className="text-2xl font-bold text-[#0A66C2] tabular-nums">
                        {performanceStats.totalPoints}
                      </p>
                    </div>
                    <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
                      <p className="text-xs text-slate-500">Cohort Rank</p>
                      <p className="text-2xl font-bold text-slate-900 tabular-nums">
                        {performanceStats.rank ? `#${performanceStats.rank}` : '—'}
                      </p>
                    </div>
                    <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
                      <p className="text-xs text-slate-500">On-Time Submissions</p>
                      <p className="text-2xl font-bold text-emerald-700 tabular-nums">
                        {performanceStats.onTimeCount}
                      </p>
                    </div>
                  </section>

                  {/* Skill / Milestone Progress Tracker */}
                  <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                    <h2 className="font-semibold text-sm text-slate-900">
                      Milestone Completion Tracker
                    </h2>
                    <div className="space-y-3">
                      {tasks.map((task) => {
                        const sub = getTaskSubmission(task.taskNumber);
                        const ev = taskDeadlines[task.taskNumber as 1 | 2 | 3 | 4 | 5];
                        const published = isEvaluationPublished(sub);
                        const pct =
                          ev.status === 'completed'
                            ? published && typeof (sub?.percentage ?? sub?.rubricScore) === 'number'
                              ? Number(sub?.percentage ?? sub?.rubricScore ?? 0)
                              : 100
                            : ev.status === 'submitted'
                            ? 60
                            : 0;
                        return (
                          <div key={task.taskNumber} className="space-y-1.5">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="font-medium text-slate-900 truncate">
                                Task {task.taskNumber}: {task.title}
                              </span>
                              <span className="text-slate-600 tabular-nums shrink-0">
                                {ev.status === 'completed'
                                  ? published &&
                                    typeof (sub?.marksAwarded ?? sub?.rubricScore) === 'number'
                                    ? `${sub?.marksAwarded ?? sub?.rubricScore}/${sub?.maxMarks || 100}`
                                    : 'Approved'
                                  : ev.status === 'submitted'
                                  ? 'Pending Manual Review'
                                  : ev.status === 'overdue'
                                  ? 'Overdue'
                                  : ev.status === 'locked'
                                  ? 'Locked'
                                  : 'Pending'}
                              </span>
                            </div>
                            <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all duration-300 ${
                                  ev.status === 'completed'
                                    ? 'bg-emerald-600'
                                    : ev.status === 'overdue'
                                    ? 'bg-red-500'
                                    : 'bg-[#0A66C2]'
                                }`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>

                  {/* Achievement Badges */}
                  <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                    <h2 className="font-semibold text-sm text-slate-900 flex items-center gap-2">
                      <Trophy className="w-4 h-4 text-[#0A66C2]" />
                      Achievement Badges
                    </h2>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      {achievementBadges.map((badge) => (
                        <div
                          key={badge.id}
                          className={`rounded-lg border p-3.5 flex items-start gap-3 ${
                            badge.earned
                              ? 'border-blue-200 bg-[#F0F7FF]/60'
                              : 'border-slate-200 bg-slate-50/70 opacity-75'
                          }`}
                        >
                          <div
                            className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                              badge.earned
                                ? 'bg-[#0A66C2] text-white'
                                : 'bg-slate-200 text-slate-500'
                            }`}
                          >
                            <Award className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-900">{badge.title}</p>
                            <p className="text-[11px] text-slate-600 mt-0.5">{badge.detail}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>

                  {/* Cohort Leaderboard */}
                  {cohortLeaderboard.length > 0 && (
                    <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <h2 className="font-semibold text-sm text-slate-900">
                          {internship.domainName} Cohort Leaderboard
                        </h2>
                        <span className="text-xs text-slate-500 tabular-nums">
                          {cohortLeaderboard.length} peers
                        </span>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs text-left">
                          <thead className="border-b border-slate-200 text-slate-500">
                            <tr>
                              <th className="py-2 pr-3 font-medium">Rank</th>
                              <th className="py-2 pr-3 font-medium">Student</th>
                              <th className="py-2 pr-3 font-medium hidden sm:table-cell">Level</th>
                              <th className="py-2 pr-3 font-medium text-right">Tasks</th>
                              <th className="py-2 font-medium text-right">Score</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {cohortLeaderboard.slice(0, 10).map((entry) => (
                              <tr
                                key={entry.userId}
                                className={entry.isCurrentUser ? 'bg-[#F0F7FF] font-semibold' : ''}
                              >
                                <td className="py-2.5 pr-3 tabular-nums text-slate-600">
                                  #{entry.rank}
                                </td>
                                <td className="py-2.5 pr-3">
                                  <div className="flex items-center gap-2 min-w-0">
                                    <UserAvatar
                                      name={entry.userName}
                                      photoURL={
                                        entry.isCurrentUser
                                          ? user.photoURL || entry.userPhoto
                                          : entry.userPhoto
                                      }
                                      size="xs"
                                      shape="circle"
                                    />
                                    <span className="text-slate-900 truncate">{entry.userName}</span>
                                  </div>
                                </td>
                                <td className="py-2.5 pr-3 text-slate-500 hidden sm:table-cell">
                                  {entry.levelBadge}
                                </td>
                                <td className="py-2.5 pr-3 text-right text-slate-700 tabular-nums">
                                  {entry.completedTasksCount}/5
                                </td>
                                <td className="py-2.5 text-right font-semibold text-[#0A66C2] tabular-nums">
                                  {entry.totalScore} pts
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </section>
                  )}

                  {/* Official Document History */}
                  {issuedDocs.length > 0 && (
                    <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                      <div className="flex items-center justify-between">
                        <h2 className="font-semibold text-sm text-slate-900">
                          Official Document History
                        </h2>
                        <span className="text-xs text-slate-500 tabular-nums">
                          {issuedDocs.length} issued
                        </span>
                      </div>
                      <div className="divide-y divide-slate-100">
                        {issuedDocs.map((docItem) => (
                          <div
                            key={docItem.documentId}
                            className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                          >
                            <div>
                              <p className="font-semibold text-slate-900">
                                {getDocumentTypeLabel(docItem.documentType)} ·{' '}
                                <span className="text-[#0A66C2]">{docItem.domainName}</span>
                              </p>
                              <p className="font-mono text-[11px] text-slate-500 mt-0.5 tabular-nums">
                                {docItem.documentId} · Issued {docItem.issueDate} ·{' '}
                                {docItem.status.toUpperCase()}
                              </p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => setPreviewDocModal(docItem)}
                                className="min-h-[34px] px-3 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 font-semibold text-slate-700 cursor-pointer"
                              >
                                Preview
                              </button>
                              <button
                                type="button"
                                onClick={() => downloadVirInternDocumentPdf(docItem)}
                                className="min-h-[34px] inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-[#0A66C2] hover:bg-[#004182] text-white font-semibold cursor-pointer"
                              >
                                <Download className="w-3 h-3" />
                                PDF
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}
                </>
              )}

              {/* ================= CAREER KIT ================= */}
              {activeTab === 'career_kit' && (
                <>
                  <header className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h1 className="text-xl font-bold text-slate-900 tracking-tight">
                        Career Kit (₹{careerKitPriceInr})
                      </h1>
                      <p className="text-xs text-slate-600 mt-1">
                        Unlocked automatically after Task 5 is verified and approved by the VirIntern
                        Admin team.
                      </p>
                    </div>
                    {onNavigateStore && (
                      <button
                        type="button"
                        onClick={onNavigateStore}
                        className="min-h-[38px] px-3.5 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <ShoppingBag className="w-3.5 h-3.5 text-[#0A66C2]" />
                        Visit VirIntern Store
                      </button>
                    )}
                  </header>

                  {renderCareerKitCard(false)}

                  <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                    <h2 className="font-semibold text-sm text-slate-900">
                      Unlock Requirements
                    </h2>
                    <div className="divide-y divide-slate-100">
                      {tasks.map((task) => {
                        const ev = taskDeadlines[task.taskNumber as 1 | 2 | 3 | 4 | 5];
                        const done = ev.status === 'completed';
                        return (
                          <div
                            key={task.taskNumber}
                            className="py-2.5 flex items-center justify-between gap-3 text-xs"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              {done ? (
                                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                              ) : (
                                <Clock className="w-4 h-4 text-slate-400 shrink-0" />
                              )}
                              <span className="text-slate-800 truncate">
                                Task {task.taskNumber}: {task.title}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => openTaskWorkspace(task.taskNumber)}
                              className="text-xs font-semibold text-[#0A66C2] hover:underline shrink-0 cursor-pointer"
                            >
                              {done ? 'Verified' : 'Open Task'}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                </>
              )}

              {/* ================= OPPORTUNITIES ================= */}
              {activeTab === 'opportunities' && (
                <>
                  <header className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h1 className="text-xl font-bold text-slate-900 tracking-tight">
                        Opportunities & Applications
                      </h1>
                      <p className="text-xs text-slate-600 mt-1">
                        Partner internships, jobs, active applications, and recruiter shortlists.
                      </p>
                    </div>
                    {onNavigateOpportunities && (
                      <button
                        type="button"
                        onClick={() => onNavigateOpportunities('browse')}
                        className="min-h-[38px] px-4 py-2 rounded-lg bg-[#0A66C2] hover:bg-[#004182] text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        Browse All Roles <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </header>

                  {renderShortlistsBlock()}

                  {applications.length > 0 && (
                    <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                      <div className="flex items-center justify-between">
                        <h2 className="font-semibold text-sm text-slate-900">
                          My Applications ({applications.length})
                        </h2>
                        {onNavigateOpportunities && (
                          <button
                            type="button"
                            onClick={() => onNavigateOpportunities('applications')}
                            className="text-xs font-semibold text-[#0A66C2] hover:underline cursor-pointer"
                          >
                            Manage Applications
                          </button>
                        )}
                      </div>
                      <div className="divide-y divide-slate-100">
                        {applications.map((app) => (
                          <div
                            key={app.id}
                            className="py-3 flex items-center justify-between gap-3 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="font-semibold text-sm text-slate-900 truncate">
                                {app.opportunityTitle}
                              </p>
                              <p className="text-slate-600 mt-0.5 tabular-nums">
                                {app.companyName} · Applied{' '}
                                {new Date(app.appliedAt || app.updatedAt).toLocaleDateString('en-IN')}
                              </p>
                            </div>
                            <span className="px-2.5 py-1 rounded-md border border-slate-200 bg-slate-50 text-slate-700 text-[11px] font-semibold capitalize shrink-0">
                              {String(app.status || 'submitted').replace('_', ' ')}
                            </span>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}

                  <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                    <h2 className="font-semibold text-sm text-slate-900">
                      Live Partner Listings ({opportunities.length})
                    </h2>
                    {opportunities.length === 0 ? (
                      <p className="text-xs text-slate-500 py-8 text-center">
                        No open partner opportunities are listed right now. Check back soon.
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                        {opportunities.map((opp) => {
                          const alreadyApplied = applications.some(
                            (a) => a.opportunityId === opp.id
                          );
                          return (
                            <div
                              key={opp.id}
                              className="rounded-xl border border-slate-200 p-4 flex flex-col justify-between gap-3"
                            >
                              <div className="space-y-1.5">
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <h3 className="font-semibold text-sm text-slate-900 truncate">
                                      {opp.title}
                                    </h3>
                                    <p className="text-xs font-medium text-[#0A66C2] truncate">
                                      {opp.companyName}
                                    </p>
                                  </div>
                                  {opp.stipendOrSalary && (
                                    <span className="text-xs font-semibold text-emerald-700 tabular-nums shrink-0">
                                      {opp.stipendOrSalary}
                                    </span>
                                  )}
                                </div>
                                <p className="text-xs text-slate-500 flex items-center gap-1.5">
                                  <MapPin className="w-3.5 h-3.5 shrink-0" />
                                  <span>
                                    {opp.locationType}
                                    {opp.location ? ` · ${opp.location}` : ''}
                                    {opp.duration ? ` · ${opp.duration}` : ''}
                                  </span>
                                </p>
                                <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                                  {opp.description}
                                </p>
                              </div>
                              <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                                <button
                                  type="button"
                                  onClick={() =>
                                    onNavigateOpportunities?.(
                                      alreadyApplied ? 'applications' : 'browse'
                                    )
                                  }
                                  className={`min-h-[36px] flex-1 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                                    alreadyApplied
                                      ? 'border border-emerald-200 bg-emerald-50 text-emerald-700'
                                      : 'bg-[#0A66C2] hover:bg-[#004182] text-white'
                                  }`}
                                >
                                  {alreadyApplied ? 'Applied — View Status' : 'View & Apply'}
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                </>
              )}

              {/* ================= MY STUDY MATERIALS (VTU) ================= */}
              {activeTab === 'study_materials' && (
                <MyStudyMaterialsSection
                  onBrowseVtuStore={() => {
                    if (typeof window !== 'undefined') {
                      const nextUrl = `${window.location.pathname}?view=vtu`;
                      window.history.pushState({}, '', nextUrl);
                    }
                    onNavigateStore?.();
                  }}
                />
              )}

              {/* ================= NOTIFICATIONS ================= */}
              {activeTab === 'notifications' && (
                <>
                  <header className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h1 className="text-xl font-bold text-slate-900 tracking-tight">
                        Notifications & Reminders
                      </h1>
                      <p className="text-xs text-slate-600 mt-1">
                        Task evaluations, deadline alerts, shortlist updates, and Career Kit unlock
                        messages.
                      </p>
                    </div>
                    <span className="text-xs font-semibold text-slate-500 tabular-nums">
                      {unreadNotifCount} unread
                    </span>
                  </header>

                  <section className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
                    {derivedAlerts.map((alert) => (
                      <div key={alert.id} className="p-4 flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <div
                            className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                              alert.severity === 'danger'
                                ? 'bg-red-50 text-red-600'
                                : alert.severity === 'warning'
                                ? 'bg-amber-50 text-amber-700'
                                : 'bg-emerald-50 text-emerald-700'
                            }`}
                          >
                            {alert.severity === 'success' ? (
                              <Package className="w-4 h-4" />
                            ) : (
                              <Calendar className="w-4 h-4" />
                            )}
                          </div>
                          <div className="min-w-0 space-y-0.5">
                            <p className="text-sm font-semibold text-slate-900">{alert.title}</p>
                            <p className="text-xs text-slate-600">{alert.message}</p>
                            {alert.id === 'derived_career_kit_unlocked' && (
                              <button
                                type="button"
                                onClick={() => setActiveTab('career_kit')}
                                className="mt-1 text-xs font-semibold text-[#0A66C2] hover:underline cursor-pointer"
                              >
                                Open Career Kit
                              </button>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setDismissedDerivedIds((prev) => [...prev, alert.id])}
                          aria-label={`Dismiss ${alert.title}`}
                          className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 shrink-0 cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    ))}

                    {notifications
                      .filter((n) => !n.isDismissed)
                      .map((n) => (
                        <div
                          key={n.id}
                          className={`p-4 flex items-start justify-between gap-3 ${
                            !n.isRead ? 'bg-[#F0F7FF]/40' : ''
                          }`}
                        >
                          <div className="min-w-0 space-y-0.5">
                            <p className="text-sm font-semibold text-slate-900">{n.title}</p>
                            <p className="text-xs text-slate-600 leading-relaxed">{n.message}</p>
                            <p className="text-[11px] text-slate-400 tabular-nums pt-0.5">
                              {formatShortDateTime(n.createdAt)}
                              {n.isRead ? ' · Read' : ' · Unread'}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {!n.isRead && (
                              <button
                                type="button"
                                onClick={() => void dataService.markNotificationAsRead(n.id, user.uid)}
                                className="min-h-[32px] px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-white text-[11px] font-semibold text-slate-700 cursor-pointer"
                              >
                                Mark read
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void dataService.dismissNotification(n.id, user.uid)}
                              aria-label={`Dismiss ${n.title}`}
                              className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      ))}

                    {derivedAlerts.length === 0 &&
                      notifications.filter((n) => !n.isDismissed).length === 0 && (
                        <div className="p-10 text-center space-y-1.5">
                          <Bell className="w-7 h-7 text-slate-300 mx-auto" />
                          <p className="text-sm font-semibold text-slate-700">You are all caught up</p>
                          <p className="text-xs text-slate-500">
                            Task updates, evaluations, deadlines, and shortlist alerts appear here.
                          </p>
                        </div>
                      )}
                  </section>
                </>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>

      {/* Modals */}
      <CareerKitUnlockModal
        open={showCareerKitUnlockPopup}
        priceInr={careerKitPriceInr}
        purchasing={careerKitCheckoutBusy}
        error={careerKitCheckoutError}
        onClose={() => {
          void markCareerKitPopupSeen();
        }}
        onBuyNow={() => {
          void handleBuyCareerKit();
        }}
      />
      <OfferLetterModal
        isOpen={showOfferModal}
        onClose={() => setShowOfferModal(false)}
        user={user}
        internship={internship}
      />
      <TasksGuideModal
        isOpen={showGuideModal}
        onClose={() => setShowGuideModal(false)}
        domainName={internship.domainName}
        tasks={tasks}
      />
      {previewDocModal?.documentType === 'offer_letter' && (
        <OfferLetterModal
          isOpen
          onClose={() => setPreviewDocModal(null)}
          user={user}
          internship={internship}
          preloadedDocument={previewDocModal}
        />
      )}
      {previewDocModal && previewDocModal.documentType !== 'offer_letter' && (
        <CertificateModal
          certificate={null}
          issuedDocument={previewDocModal}
          onClose={() => setPreviewDocModal(null)}
        />
      )}
    </div>
  );
};
