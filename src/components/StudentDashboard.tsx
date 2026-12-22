import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Clock,
  BookOpen,
  FileText,
  Sparkles,
  Layers,
  Lock,
  CheckCircle2,
  ExternalLink,
  Youtube,
  Linkedin,
  Github,
  Globe,
  Send,
  AlertCircle,
  ShieldCheck,
  RefreshCw,
  Award,
  Briefcase,
  ArrowRight,
  ShoppingBag,
  Download,
} from 'lucide-react';
import {
  DomainItem,
  DomainLeaderboardEntry,
  InternshipRecord,
  IssuedDocumentRecord,
  ProjectTask,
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
import { validateTaskSubmissionInput } from '../utils/submissionValidation';
import { downloadVirInternDocumentPdf } from '../utils/documentPdfGenerator';
import { getDocumentTypeLabel } from '../utils/documentSecurity';
import { UserAvatar } from './UserAvatar';
import {
  AnimatedCounter,
  StaggerGrid,
  StaggerItem,
  TiltCard3D,
  VIRINTERN_EASE,
} from './MotionPrimitives';

import { LazyBoundary, lazyWithRetry } from './ResilientLazy';

const LazySection3DShowcase = lazyWithRetry(() => import('./3d/Section3DShowcase'));

interface StudentDashboardProps {
  onNavigateDomains?: () => void;
  onNavigateCareer?: () => void;
  onNavigateStore?: () => void;
  onNavigateOpportunities?: (view?: 'browse' | 'applications') => void;
}

export const StudentDashboard: React.FC<StudentDashboardProps> = ({
  onNavigateDomains,
  onNavigateCareer,
  onNavigateStore,
  onNavigateOpportunities,
}) => {
  const { user, refreshUser, updateLocalUser } = useAuth();
  const [domains, setDomains] = useState<DomainItem[]>([]);
  const [internship, setInternship] = useState<InternshipRecord | null>(null);
  const [submissions, setSubmissions] = useState<TaskSubmission[]>([]);
  const [cohortLeaderboard, setCohortLeaderboard] = useState<DomainLeaderboardEntry[]>([]);
  const [issuedDocs, setIssuedDocs] = useState<IssuedDocumentRecord[]>([]);
  const [studentShortlists, setStudentShortlists] = useState<ShortlistRecord[]>([]);
  const [previewDocModal, setPreviewDocModal] = useState<IssuedDocumentRecord | null>(null);
  const [selectedTaskNum, setSelectedTaskNum] = useState<number>(1);
  const [showOfferModal, setShowOfferModal] = useState(false);
  const [showGuideModal, setShowGuideModal] = useState(false);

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
  const [aiPreview, setAiPreview] = useState<any>(null);
  const [runningAiCheck, setRunningAiCheck] = useState(false);
  const formDirtyRef = useRef(false);
  const hydratedKeyRef = useRef('');

  useEffect(() => {
    const unsubDoms = dataService.subscribeDomains(setDomains);
    if (!user?.uid) return () => unsubDoms();

    const unsubInt = dataService.subscribeInternship(user.uid, (rec) => {
      setInternship(rec);
      if (rec?.currentTask) {
        setSelectedTaskNum(rec.currentTask);
      }
    });
    const unsubSubs = dataService.subscribeSubmissions(user.uid, setSubmissions);
    const unsubShortlists =
      user.role !== 'company'
        ? dataService.subscribeStudentShortlists(user.uid, setStudentShortlists)
        : () => {};

    return () => {
      unsubDoms();
      unsubInt();
      unsubSubs();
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

  const getTaskSubmission = (taskNum: number): TaskSubmission | undefined => {
    if (!internship) return undefined;
    return submissions.find(
      (s) =>
        Number(s.taskNumber) === taskNum &&
        isSameDomain(s.domainId, internship.domainId, s.domainName, internship.domainName)
    );
  };

  const completedTasks = internship?.completedTasks || [];
  const isTaskUnlocked = (taskNum: number) => {
    if (taskNum === 1) return true;
    return completedTasks.includes(taskNum - 1) || completedTasks.includes(taskNum);
  };

  const daysLeft = useMemo(() => {
    if (!internship?.endDate) return 30;
    const diff = new Date(internship.endDate).getTime() - Date.now();
    return Math.max(0, Math.ceil(diff / (1000 * 60 * 60 * 24)));
  }, [internship?.endDate]);

  const applySubmissionToForm = (existing: TaskSubmission | undefined, taskNum: number) => {
    setGithubUrl(existing?.githubUrl || existing?.repositoryURL || '');
    setProjectUrl(existing?.projectUrl || existing?.demoURL || '');
    setDriveUrl(existing?.driveURL || '');
    setNotes(existing?.content || existing?.notes || '');
    setLinkedinUrl(existing?.socialProofUrl || existing?.linkedinProofUrl || '');
    const savedYtHandle = existing?.youtubeProofText || existing?.youtubeSubscribeProof || '';
    setYtHandle(savedYtHandle);
    if (taskNum === 1 && (existing?.youtubeSubscribedVerified || savedYtHandle)) {
      setYtVerified({
        verified: true,
        method: 'proof',
        subscriberName: savedYtHandle || user?.name || undefined,
        message: savedYtHandle
          ? `YouTube subscription verified for ${savedYtHandle}.`
          : 'YouTube community subscription verified.',
      });
    } else {
      setYtVerified(null);
    }
  };

  // Reset transient feedback only when switching selected task or domain
  useEffect(() => {
    formDirtyRef.current = false;
    hydratedKeyRef.current = '';
    setSubmitError('');
    setSubmitSuccess('');
    setAiPreview(null);
    const existing = getTaskSubmission(selectedTaskNum);
    applySubmissionToForm(existing, selectedTaskNum);
    if (existing) {
      hydratedKeyRef.current = `${selectedTaskNum}:${existing.id}:${existing.updatedAt || existing.submittedAt || ''}`;
    }
  }, [selectedTaskNum, internship?.domainId]);

  // Hydrate form when submissions load asynchronously without wiping active edits or submitSuccess
  useEffect(() => {
    if (formDirtyRef.current) return;
    const existing = getTaskSubmission(selectedTaskNum);
    const nextKey = existing
      ? `${selectedTaskNum}:${existing.id}:${existing.updatedAt || existing.submittedAt || ''}`
      : `${selectedTaskNum}:none`;
    if (nextKey === hydratedKeyRef.current) return;
    hydratedKeyRef.current = nextKey;
    applySubmissionToForm(existing, selectedTaskNum);
  }, [selectedTaskNum, submissions, internship?.domainId]);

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

  const handleAiSelfCheck = async () => {
    if (!activeTask || !user || !internship) return;
    setRunningAiCheck(true);
    setAiPreview(null);
    try {
      const headers = await dataService.getAuthHeaders();
      const res = await fetch('/api/gemini/evaluate-task', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          task: activeTask,
          submission: {
            userId: user.uid,
            userName: user.name,
            userEmail: user.email,
            domainId: internship.domainId,
            domainName: internship.domainName,
            taskNumber: activeTask.taskNumber,
            content: notes,
            githubUrl,
            projectUrl,
            driveURL: driveUrl,
            youtubeProofText: ytHandle,
            socialProofUrl: linkedinUrl,
          },
        }),
      });
      const data = await res.json();
      if (res.ok && data.evaluation) {
        setAiPreview(data.evaluation);
      }
    } catch {
      // ignore optional preview error
    } finally {
      setRunningAiCheck(false);
    }
  };

  const handleSubmitTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingTask) return;
    if (!internship || !activeTask) return;

    setSubmitError('');
    setSubmitSuccess('');

    console.info('[SUBMISSION] Task submission started', {
      taskNumber: activeTask.taskNumber,
      domainId: internship.domainId,
    });

    if (!user?.uid) {
      setSubmitError('Your session is not ready yet. Please sign in again and retry.');
      return;
    }
    console.info('[SUBMISSION] User UID verified', {
      uid: user.uid,
      taskNumber: activeTask.taskNumber,
    });

    const existing = getTaskSubmission(activeTask.taskNumber);
    if (existing?.status === 'approved' || existing?.status === 'passed') {
      setSubmitError(`Task ${activeTask.taskNumber} is already approved.`);
      return;
    }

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

    if (activeTask.taskNumber === 1) {
      console.info('[SUBMISSION] YouTube verification confirmed', {
        taskNumber: 1,
        verified: true,
      });
    }
    console.info('[SUBMISSION] Form validation completed', {
      taskNumber: activeTask.taskNumber,
      isResubmission: Boolean(existing),
    });

    const { cleaned } = validation;
    const isTask1 = activeTask.taskNumber === 1;
    const ytProofValue =
      cleaned.ytHandle ||
      existing?.youtubeProofText ||
      existing?.youtubeSubscribeProof ||
      ytVerified?.subscriberName ||
      undefined;

    setSubmittingTask(true);
    try {
      await dataService.submitTask(
        {
          submissionId: existing?.id,
          assignmentId: `${internship.id}_t${activeTask.taskNumber}`,
          userId: user.uid,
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
          content: cleaned.notes,
          textResponse: cleaned.notes,
          githubUrl: cleaned.githubUrl || undefined,
          repositoryURL: cleaned.githubUrl || undefined,
          projectUrl: cleaned.projectUrl || undefined,
          demoURL: cleaned.projectUrl || undefined,
          driveURL: cleaned.driveUrl || undefined,
          notes: cleaned.notes || undefined,
          offerLetterFileName: isTask1
            ? existing?.offerLetterFileName || 'VirIntern_Official_Offer_Letter.pdf'
            : undefined,
          offerLetterVerified: isTask1 ? true : undefined,
          socialProofUrl: cleaned.linkedinUrl || undefined,
          socialShareVerified: isTask1 ? Boolean(cleaned.linkedinUrl) : undefined,
          youtubeProofText: ytProofValue,
          youtubeSubscribeProof: ytProofValue,
          youtubeSubscribedVerified: isTask1 ? true : undefined,
        },
        activeTask
      );
      formDirtyRef.current = false;
      setSubmitSuccess(
        `Task ${activeTask.taskNumber} submitted and queued for manual verification by the VirIntern Admin team.`
      );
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
        <div className="vi-card rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-blue-50 border border-blue-200/80 text-[#0A66C2] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl font-extrabold text-slate-900 tracking-tight">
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
              Each VirIntern virtual internship spans 30 days and consists of 5 sequential milestones
              (20% progress per approved task). Task 1 covers official onboarding verification; Tasks
              2–5 cover progressive engineering deliverables culminating in a Capstone project.
            </p>
            <p className="font-bold text-slate-900">2. Originality & Evidence Standards</p>
            <p>
              All submitted repositories, deployments, and documentation must represent your own
              original engineering effort. Submissions are reviewed against task rubrics (minimum
              passing score: 70/100).
            </p>
            <p className="font-bold text-slate-900">3. Verifiable Credentials</p>
            <p>
              Official Completion & Appreciation Certificates are issued strictly upon 100% verified
              completion across all 5 milestones.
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
            className="px-6 py-2.5 rounded-full bg-[#0A66C2] hover:bg-[#004182] disabled:opacity-50 text-white font-semibold text-sm transition-colors cursor-pointer"
          >
            {savingAgreement ? 'Saving Agreement...' : 'Accept & Continue to Domain Selection'}
          </button>
        </div>
      </div>
    );
  }

  const activeStudentShortlists = useMemo(
    () =>
      studentShortlists.filter(
        (s) => String(s.status || '').toLowerCase() !== 'rejected'
      ),
    [studentShortlists]
  );

  const renderShortlistsCard = () => {
    if (activeStudentShortlists.length === 0) return null;
    return (
      <div className="vi-card rounded-2xl border border-[#B8D4F1] p-5 sm:p-6 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-bold text-sm sm:text-base text-slate-900 flex items-center gap-2">
              <Briefcase className="w-4 h-4 text-[#0A66C2]" />
              Shortlisted by Companies
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Verified partner recruiters who shortlisted your profile or applications
            </p>
          </div>
          {onNavigateOpportunities && (
            <button
              type="button"
              onClick={() => onNavigateOpportunities('applications')}
              className="min-h-[36px] inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-blue-50 hover:bg-blue-100 text-[#0A66C2] text-xs font-semibold cursor-pointer"
            >
              View Pipeline <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {activeStudentShortlists.map((s) => {
            const rawStatus = String(s.status || 'Shortlisted');
            const displayStatus =
              rawStatus === 'shortlisted'
                ? 'Shortlisted'
                : rawStatus === 'under_review'
                ? 'Under Review'
                : rawStatus === 'contacted'
                ? 'Contacted'
                : rawStatus === 'hired'
                ? 'Hired'
                : rawStatus;
            const sourceLabel =
              s.source === 'leaderboard'
                ? 'Leaderboard'
                : s.source === 'application'
                ? 'Application'
                : 'Talent Discovery';
            return (
              <div
                key={s.id}
                className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 flex items-start justify-between gap-3 text-xs"
              >
                <div className="min-w-0 space-y-1">
                  <p className="font-bold text-sm text-slate-900 truncate">
                    {s.opportunityTitle || s.roleOrOpportunityTitle}
                  </p>
                  <p className="font-semibold text-[#0A66C2] truncate">{s.companyName}</p>
                  <p className="text-[11px] text-slate-500 tabular-nums">
                    {sourceLabel} · {new Date(s.updatedAt || s.createdAt).toLocaleDateString()}
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-full bg-blue-100 text-[#0A66C2] text-[10px] font-bold uppercase whitespace-nowrap shrink-0">
                  {displayStatus}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  // 2. Domain Picker if no internship started yet
  if (!internship) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6 animate-fadeIn">
        {renderShortlistsCard()}
        <div className="vi-card rounded-2xl p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#0A66C2] flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5" /> Step 2 · Choose Your Track
            </p>
            <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight mt-1.5">
              Select Your 1-Month Virtual Internship Domain
            </h1>
            <p className="text-sm text-slate-600 mt-1">
              Each student receives a dedicated real-world project track with 5 structured milestones
              and official offer letter.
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
                className="vi-card-interactive rounded-2xl p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div
                      className={`w-10 h-10 rounded-xl bg-gradient-to-br ${dom.color} text-white flex items-center justify-center shadow-xs`}
                    >
                      <DynamicIcon name={dom.icon} className="w-5 h-5" />
                    </div>
                    <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
                      {dom.durationDays} Days · 5 Tasks
                    </span>
                  </div>
                  <div>
                    <h3 className="font-bold text-base text-slate-900">{dom.name}</h3>
                    <p className="text-xs text-slate-600 mt-1 line-clamp-3 leading-relaxed">
                      {dom.description}
                    </p>
                  </div>
                  {dom.tags && (
                    <div className="flex flex-wrap gap-1.5">
                      {dom.tags.slice(0, 4).map((tag) => (
                        <span
                          key={tag}
                          className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[10px] font-medium"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  disabled={startingDomainId === dom.id}
                  onClick={() => handleStartDomain(dom)}
                  className="w-full py-2.5 rounded-full bg-[#0A66C2] hover:bg-[#004182] disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer"
                >
                  {startingDomainId === dom.id ? 'Enrolling...' : 'Start Virtual Internship'}
                </button>
              </div>
            ))}
        </div>
      </div>
    );
  }

  // 3. Active Intern Dashboard (Matching Screenshot_20261025-053854_b32e9ad8.png)
  const levelCards = [
    {
      taskNum: 1,
      weekLabel: 'WEEK 1: LEVEL 1',
      title: 'Onboarding & Verification',
      subtitle: 'Offer Letter + YouTube & LinkedIn...',
      unlockLabel: 'Ready to Work',
    },
    {
      taskNum: 2,
      weekLabel: 'WEEK 2: LEVEL 2',
      title: 'Core Architecture',
      subtitle: 'Development - Dynamic...',
      unlockLabel: 'Task 1',
    },
    {
      taskNum: 3,
      weekLabel: 'WEEK 3: LEVEL 3',
      title: 'Dynamic Integrations',
      subtitle: 'Advanced - Performance,...',
      unlockLabel: 'Task 2',
    },
    {
      taskNum: 4,
      weekLabel: 'WEEK 4: LEVEL 4',
      title: 'Security & Testing',
      subtitle: 'Production - CI/CD, Testing &...',
      unlockLabel: 'Task 3',
    },
    {
      taskNum: 5,
      weekLabel: 'CAPSTONE: LEVEL 5',
      title: 'Enterprise Capstone',
      subtitle: 'Production Deployment & Demo...',
      unlockLabel: 'Task 4',
    },
  ];

  const activeSub = activeTask ? getTaskSubmission(activeTask.taskNumber) : undefined;
  const activeUnlocked = activeTask ? isTaskUnlocked(activeTask.taskNumber) : false;
  const currentMilestoneSub = getTaskSubmission(internship.currentTask);
  const currentMilestoneTask = tasks.find((t) => t.taskNumber === internship.currentTask);

  const ringRadius = 22;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const clampedProgress = Math.max(0, Math.min(100, internship.progress || 0));
  const ringDashOffset = ringCircumference * (1 - clampedProgress / 100);

  let nextStepGuidance = `Complete Milestone ${internship.currentTask} (${currentMilestoneTask?.title || 'Next Task'}) to earn +20% verified progress.`;
  if (clampedProgress >= 100) {
    nextStepGuidance = 'All 5 milestones verified & completed — claim your Official Certificates and Career Kit.';
  } else if (
    currentMilestoneSub?.status === 'submitted' ||
    currentMilestoneSub?.status === 'pending_review' ||
    currentMilestoneSub?.status === 'under_review'
  ) {
    nextStepGuidance = `Milestone ${internship.currentTask} is queued for VirIntern Admin verification. Review feedback updates here automatically.`;
  } else if (
    currentMilestoneSub?.status === 'revision_required' ||
    currentMilestoneSub?.status === 'rejected'
  ) {
    nextStepGuidance = `Revision requested on Milestone ${internship.currentTask}. Review mentor notes and resubmit updated deliverables.`;
  }

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 space-y-6 animate-fadeIn">
      {/* Top Profile & Progress Card */}
      <div className="vi-card rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center gap-4">
          <div className="flex items-center gap-4 shrink-0">
            <UserAvatar
              name={user.name}
              photoURL={user.photoURL}
              size="lg"
              shape="circle"
            />
          </div>

          <div className="flex-1 min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-tight truncate">
                {user.name}
              </h1>
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#0A66C2] px-2 py-0.5 rounded-md bg-blue-50 border border-blue-200/70">
                Intern
              </span>
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border border-emerald-200 bg-emerald-50 text-[#057642] text-xs font-semibold tabular-nums">
                <Clock className="w-3.5 h-3.5" />
                <AnimatedCounter value={daysLeft} suffix=" Days Left" />
              </span>
            </div>

            <p className="text-sm sm:text-base font-bold text-[#0A66C2]">
              {internship.domainName} Virtual Internship
            </p>
            <p className="text-xs text-slate-500">1-Month Structured Virtual Program · 5 Sequential Milestones</p>

            <div className="flex flex-wrap items-center gap-2 pt-1.5">
              <button
                type="button"
                onClick={() => setShowGuideModal(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-[#057642] text-xs font-semibold transition-colors cursor-pointer"
              >
                <BookOpen className="w-3.5 h-3.5" />
                Tasks Guide (PDF)
              </button>
              <button
                type="button"
                onClick={() => setShowOfferModal(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#B8D4F1] bg-[#F0F7FF] hover:bg-blue-100 text-[#0A66C2] text-xs font-semibold transition-colors cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                Official Offer Letter
              </button>
              {onNavigateCareer && (
                <button
                  type="button"
                  onClick={onNavigateCareer}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    internship.progress >= 100
                      ? 'bg-[#057642] hover:bg-emerald-800 text-white'
                      : 'border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700'
                  }`}
                >
                  <Award className="w-3.5 h-3.5" />
                  {internship.progress >= 100 ? 'Claim Certificate & Kit' : 'Paid Packages & Career Kit'}
                </button>
              )}
              {onNavigateStore && (
                <button
                  type="button"
                  onClick={onNavigateStore}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-[#0A66C2] text-xs font-semibold transition-colors cursor-pointer"
                >
                  <ShoppingBag className="w-3.5 h-3.5" />
                  VirIntern Store
                </button>
              )}
              {onNavigateOpportunities && (
                <button
                  type="button"
                  onClick={() => onNavigateOpportunities('applications')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-900 text-xs font-semibold transition-colors cursor-pointer"
                >
                  <Briefcase className="w-3.5 h-3.5 text-[#0A66C2]" />
                  Jobs & My Applications
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Internship Progress Sub-Card with Animated SVG Ring & Live Guidance */}
        <div className="rounded-xl border border-slate-200/90 bg-slate-50/80 p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3.5">
              <div className="relative w-14 h-14 shrink-0 flex items-center justify-center">
                <svg className="w-14 h-14 -rotate-90" viewBox="0 0 56 56" aria-hidden="true">
                  <circle
                    cx="28"
                    cy="28"
                    r={ringRadius}
                    fill="none"
                    stroke="#e2e8f0"
                    strokeWidth="5"
                  />
                  <motion.circle
                    cx="28"
                    cy="28"
                    r={ringRadius}
                    fill="none"
                    stroke={clampedProgress >= 100 ? '#057642' : '#0A66C2'}
                    strokeWidth="5"
                    strokeLinecap="round"
                    strokeDasharray={ringCircumference}
                    initial={{ strokeDashoffset: ringCircumference }}
                    animate={{ strokeDashoffset: ringDashOffset }}
                    transition={{ duration: 0.65, ease: [0.16, 1, 0.3, 1] }}
                  />
                </svg>
                <span className="absolute text-[11px] font-extrabold text-slate-900 tabular-nums">
                  <AnimatedCounter value={clampedProgress} suffix="%" />
                </span>
              </div>
              <div>
                <h2 className="font-bold text-sm text-slate-900">Internship Progress</h2>
                <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">{nextStepGuidance}</p>
              </div>
            </div>
            <span className="px-3.5 py-1 rounded-full bg-indigo-600 text-white text-xs font-bold tabular-nums shrink-0">
              <AnimatedCounter value={clampedProgress} suffix="% Completed" />
            </span>
          </div>

          {renderShortlistsCard()}

          {/* 5-node stepper */}
          <div className="relative pt-2">
            <div className="grid grid-cols-5 gap-1 text-center">
              {[1, 2, 3, 4, 5].map((num) => {
                const done = completedTasks.includes(num);
                const current = !done && internship.currentTask === num;
                return (
                  <button
                    key={num}
                    type="button"
                    onClick={() => setSelectedTaskNum(num)}
                    className="flex flex-col items-center gap-1.5 cursor-pointer group"
                  >
                    <div
                      className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold border-2 transition-all ${
                        done
                          ? 'bg-[#057642] border-[#057642] text-white'
                          : current
                          ? 'bg-[#0A66C2] border-[#0A66C2] text-white ring-4 ring-blue-100'
                          : 'bg-white border-slate-300 text-slate-500 group-hover:border-[#0A66C2]'
                      }`}
                    >
                      {done ? '✓' : num}
                    </div>
                    <span className="text-[11px] font-medium text-slate-600 tabular-nums">
                      T{num} ({num * 20}%)
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Interactive 3D Credential Milestone Card upon 100% Completion */}
      {clampedProgress >= 100 && (
        <div className="rounded-2xl vi-navy-stage border border-sky-400/20 p-5 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-5 items-center text-white">
          <div className="lg:col-span-6 space-y-3">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-sky-300">
              <Award className="w-3.5 h-3.5" /> 100% Verified Milestone Unlocked
            </span>
            <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight">
              Your Official {internship.domainName} Credential is Ready
            </h2>
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
              Every project milestone and verification check is approved. Generate and inspect your
              official Completion & Appreciation Certificates or unlock your Career Kit deliverables.
            </p>
            {onNavigateCareer && (
              <button
                type="button"
                onClick={onNavigateCareer}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#06B6D4] hover:bg-cyan-400 text-slate-950 font-bold text-xs transition-colors cursor-pointer"
              >
                Open Certificates & Career Kit <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <div className="lg:col-span-6">
            <LazyBoundary
              fallback={
                <div className="h-[220px] rounded-2xl vi-navy-glass border border-sky-400/20 flex items-center justify-center text-xs text-sky-200">
                  Loading 3D credential preview...
                </div>
              }
              errorFallback={
                <div className="h-[220px] sm:h-[240px] rounded-2xl vi-navy-glass border border-sky-400/20 flex flex-col items-center justify-center text-center p-6">
                  <Award className="w-8 h-8 text-sky-400 mb-2" />
                  <p className="text-sm font-bold text-white">{user.name}</p>
                  <p className="text-xs text-sky-200 mt-1">{internship.domainName} · Verified Credential Ready</p>
                </div>
              }
            >
              <LazySection3DShowcase
                kind="certificate"
                ariaLabel={`3D verified internship certificate preview for ${user.name}`}
                className="h-[220px] sm:h-[240px]"
                certificateMeta={{
                  recipient: user.name,
                  domain: internship.domainName,
                  certId: 'VERIFIED-100',
                }}
              />
            </LazyBoundary>
          </div>
        </div>
      )}

      {/* Progression & Level Milestones Grid */}
      <div className="vi-card rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-extrabold uppercase tracking-wide text-slate-900">
              <Layers className="w-4 h-4 text-[#0A66C2]" />
              <span>Internship Progression & Level Milestones</span>
            </div>
            <p className="text-xs text-slate-600">
              Four sequential competency levels + Final Capstone project in {internship.domainName}
            </p>
          </div>
          <span className="inline-flex items-center px-3 py-1 rounded-full border border-[#B8D4F1] bg-[#F0F7FF] text-[#0A66C2] text-xs font-semibold shrink-0 tabular-nums">
            Active: Task {internship.currentTask} ({internship.progress >= 100 ? 'Completed' : 'In Progress'})
          </span>
        </div>

        <StaggerGrid className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {levelCards.map((card) => {
            const done = completedTasks.includes(card.taskNum);
            const unlocked = isTaskUnlocked(card.taskNum);
            const selected = selectedTaskNum === card.taskNum;
            const sub = getTaskSubmission(card.taskNum);

            return (
              <StaggerItem key={card.taskNum}>
                <TiltCard3D maxTilt={2.5} className="h-full rounded-2xl">
                  <button
                    type="button"
                    onClick={() => setSelectedTaskNum(card.taskNum)}
                    className={`w-full h-full text-left rounded-2xl border p-4 space-y-3 transition-all cursor-pointer ${
                      selected
                        ? 'border-[#0A66C2] bg-blue-50/35 ring-2 ring-blue-100 shadow-xs'
                        : unlocked
                        ? 'vi-card-interactive'
                        : 'border-slate-200 bg-slate-50/60 opacity-80'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-[#0A66C2]">
                        {card.weekLabel}
                      </span>
                      {done ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-100 text-[#057642] text-[11px] font-bold">
                          <CheckCircle2 className="w-3 h-3" /> Verified
                        </span>
                      ) : unlocked ? (
                        <span className="px-2.5 py-0.5 rounded-full bg-blue-100 text-[#0A66C2] text-[11px] font-bold">
                          {sub?.status === 'submitted' ? 'In Review' : 'Ready'}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-200/70 text-slate-600 text-[11px] font-semibold">
                          <Lock className="w-3 h-3" /> Locked
                        </span>
                      )}
                    </div>

                    <div>
                      <h3 className="font-bold text-sm text-slate-900">{card.title}</h3>
                      <p className="text-xs text-slate-600 truncate mt-0.5">{card.subtitle}</p>
                    </div>

                    <div className="pt-1 border-t border-slate-100 flex items-center justify-between text-xs">
                      <span className="text-slate-500">{unlocked ? 'Status:' : 'Unlocks after:'}</span>
                      <span className="font-bold text-slate-900">
                        {done ? 'Approved' : card.unlockLabel}
                      </span>
                    </div>

                    <div className="w-full h-1.5 rounded-full bg-slate-200 overflow-hidden">
                      <motion.div
                        initial={{ scaleX: 0 }}
                        animate={{ scaleX: done ? 1 : unlocked ? 0.34 : 0 }}
                        transition={{ duration: 0.45, ease: VIRINTERN_EASE }}
                        style={{ originX: 0 }}
                        className={`h-full w-full rounded-full ${
                          done ? 'bg-[#057642]' : unlocked ? 'bg-[#0A66C2]' : 'bg-transparent'
                        }`}
                      />
                    </div>
                  </button>
                </TiltCard3D>
              </StaggerItem>
            );
          })}
        </StaggerGrid>
      </div>

      {/* Active Task Workspace */}
      <AnimatePresence mode="wait">
        {activeTask && (
          <motion.div
            key={activeTask.taskNumber}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.22, ease: VIRINTERN_EASE }}
            className="vi-card rounded-2xl p-5 sm:p-6 space-y-5"
          >
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-md bg-blue-50 text-[#0A66C2] text-xs font-bold tabular-nums">
                  Milestone {activeTask.taskNumber} of 5
                </span>
                <span className="text-xs font-semibold text-slate-500">
                  · {activeTask.difficulty}
                </span>
                {activeSub && (
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-xs font-bold capitalize tabular-nums ${
                      activeSub.status === 'approved'
                        ? 'bg-emerald-100 text-[#057642]'
                        : activeSub.status === 'revision_required' ||
                          activeSub.status === 'rejected'
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-blue-100 text-[#0A66C2]'
                    }`}
                  >
                    Status: {activeSub.status.replace('_', ' ')}
                    {activeSub.rubricScore !== undefined
                      ? ` (${activeSub.rubricScore}/100)`
                      : ''}
                  </span>
                )}
              </div>
              <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 mt-2">
                {activeTask.title}
              </h2>
              <p className="text-sm text-slate-600 mt-1">{activeTask.objective}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
            {/* Instructions & Rubric */}
            <div className="lg:col-span-2 space-y-4">
              <div className="rounded-xl bg-slate-50 border border-[#E0DFDC] p-4 space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                  Task Instructions
                </h3>
                <ul className="space-y-2">
                  {activeTask.instructions.map((step, i) => (
                    <li key={i} className="text-xs text-slate-700 flex items-start gap-2">
                      <span className="w-4 h-4 rounded-full bg-blue-100 text-[#0A66C2] font-bold text-[10px] flex items-center justify-center shrink-0 mt-0.5">
                        {i + 1}
                      </span>
                      <span>{step}</span>
                    </li>
                  ))}
                </ul>
                <div className="pt-2 border-t border-[#E0DFDC] text-xs text-slate-600">
                  <span className="font-bold text-[#191919]">Expected Output: </span>
                  {activeTask.expectedOutput}
                </div>
              </div>

              {activeSub?.adminFeedback && (
                <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-4 space-y-1">
                  <p className="text-xs font-bold text-indigo-900">
                    Mentor Verification Feedback
                  </p>
                  <p className="text-xs text-indigo-800">{activeSub.adminFeedback}</p>
                  {activeSub.reviewedBy && (
                    <p className="text-[11px] text-indigo-600">
                      Reviewed by {activeSub.reviewedBy}
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* Submission Form */}
            <div className="lg:col-span-3">
              {!activeUnlocked ? (
                <div className="rounded-xl border border-[#E0DFDC] bg-slate-50 p-8 text-center space-y-2">
                  <Lock className="w-8 h-8 text-slate-400 mx-auto" />
                  <p className="font-bold text-sm text-[#191919]">
                    Task {activeTask.taskNumber} is Currently Locked
                  </p>
                  <p className="text-xs text-[#666666]">
                    Complete and receive approval on Task {activeTask.taskNumber - 1} to unlock
                    this milestone.
                  </p>
                </div>
              ) : (
                <form onSubmit={handleSubmitTask} className="space-y-4">
                  {submitError && (
                    <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{submitError}</span>
                    </div>
                  )}
                  {submitSuccess && (
                    <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{submitSuccess}</span>
                    </div>
                  )}

                  {activeTask.taskNumber === 1 ? (
                    <>
                      {/* Task 1 Special Onboarding Verification */}
                      <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-4 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-[#191919]">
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
                        <p className="text-xs text-[#666666]">
                          Your personalized offer letter is pre-attached to your profile.
                        </p>
                      </div>

                      <div className="rounded-xl border border-[#E0DFDC] p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-bold text-[#191919] flex items-center gap-1.5">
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
                            className="flex-1 px-3 py-2 rounded-xl border border-[#E0DFDC] text-xs focus:outline-none focus:border-[#0A66C2]"
                          />
                          <button
                            type="button"
                            disabled={verifyingYt}
                            onClick={handleVerifyYouTube}
                            className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 ${verifyingYt ? 'animate-spin' : ''}`} />
                            {verifyingYt ? 'Checking...' : 'Auto-Verify Subscription'}
                          </button>
                        </div>
                        {ytVerified && (
                          <p className="text-xs font-medium text-[#057642]">
                            {ytVerified.message}
                          </p>
                        )}
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-[#191919] mb-1 flex items-center gap-1.5">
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
                          className="w-full px-3 py-2.5 rounded-xl border border-[#E0DFDC] text-xs focus:outline-none focus:border-[#0A66C2]"
                        />
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-bold text-[#191919] mb-1 flex items-center gap-1.5">
                            <Github className="w-3.5 h-3.5" /> GitHub Repository URL
                          </label>
                          <input
                            type="url"
                            value={githubUrl}
                            onChange={(e) => {
                              formDirtyRef.current = true;
                              setGithubUrl(e.target.value);
                            }}
                            placeholder="https://github.com/username/project"
                            className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC] text-xs focus:outline-none focus:border-[#0A66C2]"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-bold text-[#191919] mb-1 flex items-center gap-1.5">
                            <Globe className="w-3.5 h-3.5" /> Live Demo / Deployment URL
                          </label>
                          <input
                            type="url"
                            value={projectUrl}
                            onChange={(e) => {
                              formDirtyRef.current = true;
                              setProjectUrl(e.target.value);
                            }}
                            placeholder="https://your-demo.vercel.app"
                            className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC] text-xs focus:outline-none focus:border-[#0A66C2]"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-[#191919] mb-1">
                          Documentation / Video Walkthrough / Drive URL (Optional)
                        </label>
                        <input
                          type="url"
                          value={driveUrl}
                          onChange={(e) => {
                            formDirtyRef.current = true;
                            setDriveUrl(e.target.value);
                          }}
                          placeholder="https://drive.google.com/... or Loom link"
                          className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC] text-xs focus:outline-none focus:border-[#0A66C2]"
                        />
                      </div>
                    </>
                  )}

                  <div>
                    <label className="block text-xs font-bold text-[#191919] mb-1">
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
                      className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC] text-xs focus:outline-none focus:border-[#0A66C2]"
                    />
                  </div>

                  {aiPreview && (
                    <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-4 space-y-2 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-indigo-900">
                          AI Pre-Check Score: {aiPreview.totalScore ?? aiPreview.score}/100
                        </span>
                        <span className="font-semibold text-indigo-700">{aiPreview.grade}</span>
                      </div>
                      {Array.isArray(aiPreview.improvementSuggestions) &&
                        aiPreview.improvementSuggestions.length > 0 && (
                          <ul className="list-disc pl-4 text-indigo-800 space-y-0.5">
                            {aiPreview.improvementSuggestions.slice(0, 3).map((s: string, i: number) => (
                              <li key={i}>{s}</li>
                            ))}
                          </ul>
                        )}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="submit"
                      disabled={submittingTask || activeSub?.status === 'approved'}
                      className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#0A66C2] hover:bg-[#004182] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                      {activeSub?.status === 'approved'
                        ? 'Already Approved'
                        : submittingTask
                        ? 'Submitting...'
                        : activeSub
                        ? `Resubmit Task ${activeTask.taskNumber}`
                        : `Submit Task ${activeTask.taskNumber} for Verification`}
                    </button>

                    {activeTask.taskNumber > 1 && (
                      <button
                        type="button"
                        disabled={runningAiCheck}
                        onClick={handleAiSelfCheck}
                        className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full border border-[#E0DFDC] hover:bg-slate-50 text-xs font-semibold text-[#191919] cursor-pointer"
                      >
                        <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                        {runningAiCheck ? 'Evaluating...' : 'Run AI Pre-Check'}
                      </button>
                    )}
                  </div>
                </form>
              )}
            </div>
          </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Domain Cohort Standing */}
      {cohortLeaderboard.length > 0 && (
        <div className="vi-card rounded-2xl p-5 sm:p-6 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-bold text-sm text-slate-900">
              {internship.domainName} Cohort Standings
            </h3>
            <span className="text-[11px] font-medium text-slate-500">Top 5 in track</span>
          </div>
          <div className="divide-y divide-slate-100">
            {cohortLeaderboard.slice(0, 5).map((entry) => (
              <div
                key={entry.userId}
                className={`py-2.5 px-2.5 flex items-center justify-between text-xs rounded-xl ${
                  entry.isCurrentUser ? 'bg-blue-50/60 font-semibold' : ''
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="font-bold text-slate-500 w-6 tabular-nums">#{entry.rank}</span>
                  <UserAvatar
                    name={entry.userName}
                    photoURL={entry.isCurrentUser ? user.photoURL || entry.userPhoto : entry.userPhoto}
                    size="xs"
                    shape="circle"
                  />
                  <span className="text-slate-900 truncate">{entry.userName}</span>
                  <span className="text-slate-400 hidden sm:inline">{entry.levelBadge}</span>
                </div>
                <div className="flex items-center gap-3 shrink-0 tabular-nums">
                  <span className="text-slate-600">{entry.completedTasksCount}/5 tasks</span>
                  <span className="font-bold text-[#0A66C2]">{entry.totalScore} pts</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Official Document History (Offer Letters & Certificates) */}
      {issuedDocs.length > 0 && (
        <div className="vi-card rounded-2xl p-5 sm:p-6 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="font-bold text-sm text-slate-900">
                Official Document History
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Domain-specific Offer Letters and Certificates issued under your account
              </p>
            </div>
            <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
              {issuedDocs.length} Issued
            </span>
          </div>
          <div className="divide-y divide-slate-100">
            {issuedDocs.map((docItem) => (
              <div
                key={docItem.documentId}
                className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-slate-900">
                      {getDocumentTypeLabel(docItem.documentType)}
                    </span>
                    <span className="text-slate-400">·</span>
                    <span className="font-semibold text-[#0A66C2]">{docItem.domainName}</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        docItem.status === 'valid'
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-red-50 text-red-700'
                      }`}
                    >
                      {docItem.status.toUpperCase()}
                    </span>
                  </div>
                  <p className="font-mono text-[11px] text-slate-500 mt-0.5 tabular-nums">
                    {docItem.documentId} · Issued {docItem.issueDate} · v{docItem.templateVersion}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setPreviewDocModal(docItem)}
                    className="px-3 py-1 rounded-full border border-slate-200 hover:bg-slate-50 font-semibold text-slate-700 cursor-pointer"
                  >
                    Preview
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadVirInternDocumentPdf(docItem)}
                    className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#0A66C2] hover:bg-[#004182] text-white font-semibold cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    PDF
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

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
