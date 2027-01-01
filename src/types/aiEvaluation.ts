/**
 * Shared types for the VirIntern Multi-Provider AI Evaluation Infrastructure
 * and Configurable Rubric-Based Marking Engine.
 * Zero secrets ever enter these types.
 */

export type AiProviderId =
  | 'gemini'
  | 'groq'
  | 'openai'
  | 'openrouter'
  | 'omnirouter';

export const AI_PROVIDER_IDS: readonly AiProviderId[] = [
  'gemini',
  'groq',
  'openai',
  'openrouter',
  'omnirouter',
] as const;

export type AiEvaluationTrackType = 'programming' | 'written';

export type RubricDifficultyLevel = 'Easy' | 'Intermediate' | 'Advanced' | 'Expert';

export const RUBRIC_DIFFICULTY_LEVELS: readonly RubricDifficultyLevel[] = [
  'Easy',
  'Intermediate',
  'Advanced',
  'Expert',
] as const;

export type RubricEvidenceStatus = 'verified' | 'partial' | 'missing' | 'unable_to_verify';

export type AiQueueJobStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'COMPLETED'
  | 'RETRY'
  | 'PAUSED'
  | 'MANUAL_REVIEW'
  | 'FAILED';

export type AiCircuitState = 'closed' | 'open' | 'half_open';

export type AiErrorCategory =
  | 'RATE_LIMITED'
  | 'QUOTA_EXHAUSTED'
  | 'TIMEOUT'
  | 'NETWORK'
  | 'AUTH'
  | 'MODEL_BLOCKED'
  | 'MODEL_INCOMPATIBLE'
  | 'SCHEMA_INVALID'
  | 'PROVIDER_DISABLED'
  | 'UPSTREAM_ERROR'
  | 'INVALID_CONFIG';

export interface AiCriterionKeyWeights {
  functionality: number;
  requirements: number;
  quality: number;
  documentation: number;
  errorHandling: number;
  originality: number;
}

/**
 * Full admin-editable rubric criterion definition.
 * Every assignment criterion defines what is evaluated, expected evidence,
 * maximum marks, and scoring guidelines.
 */
export interface RubricCriterionDefinition {
  criterionId: string;
  name: string;
  maxMarks: number;
  weightPercent: number; // Derived or configured percentage of totalMaxMarks
  description: string;
  expectedEvidence: string;
  scoringGuidelines: string;
}

/**
 * Persisted configurable rubric template or assignment-specific override.
 */
export interface ConfigurableRubric {
  rubricId: string; // e.g. 'default_programming', 'default_written', or 'task_<taskId>'
  scope: 'default' | 'assignment';
  taskId?: string;
  domainId?: string;
  title: string;
  trackType: AiEvaluationTrackType;
  difficulty: RubricDifficultyLevel;
  rubricVersion: string; // Incremented on every admin edit, e.g. 'prog-rubric-v2.0.0'
  versionNumber: number;
  totalMaxMarks: number; // Exact sum of criteria[].maxMarks
  passingScore: number; // Passing marks threshold (<= totalMaxMarks)
  criteria: RubricCriterionDefinition[];
  question?: string; // Optional written prompt/question context
  learningOutcomes?: string[]; // Optional expected learning outcomes
  referenceAnswer?: string; // Optional reference answer for written evaluations
  createdAt: string;
  updatedAt: string;
  updatedBy?: string;
}

/**
 * Runtime resolved rubric attached to an evaluation prompt & validator.
 */
export interface AiRubricDefinition {
  rubricId: string;
  rubricVersion: string;
  rubricVersionNumber: number;
  trackType: AiEvaluationTrackType;
  difficulty: RubricDifficultyLevel;
  title: string;
  totalMaxMarks: number;
  passingScore: number;
  criteria: RubricCriterionDefinition[];
  weights: AiCriterionKeyWeights; // Backwards-compatible summary projection
  requirements: string[];
  guidanceNotes: string[];
  question?: string;
  learningOutcomes?: string[];
  referenceAnswer?: string;
}

/**
 * Independently evaluated parameter-wise score produced for EVERY criterion.
 */
export interface CriterionScoreResult {
  criterionId: string;
  name: string;
  maxMarks: number;
  description: string;
  expectedEvidence: string;
  scoringGuidelines: string;
  awardedMarks: number; // Strict integer/half-step clamped [0, maxMarks]; forced 0 if unverifiable
  evidenceStatus: RubricEvidenceStatus;
  requiresManualReview: boolean;
  observedEvidence: string;
  explanation: string; // Mandatory non-empty justification for awarded marks
}

export type EvidenceClassification =
  | 'verified_failure'
  | 'missing_evidence'
  | 'external_service_unavailable'
  | 'inconclusive_evidence';

export interface AiRequirementResult {
  requirement: string;
  status:
    | 'verified'
    | 'unmet'
    | 'unable_to_verify'
    | 'implemented'
    | 'partially_implemented'
    | 'missing'
    | 'unverifiable';
  feedback: string;
}

/**
 * Immutable audit record created whenever an admin corrects/reviews a
 * previously published evaluation result.
 */
export interface AiEvaluationRevision {
  revisionId: string;
  evaluationId: string;
  submissionId: string;
  revisionNumber: number;
  previousEvaluationVersion: string;
  newEvaluationVersion: string;
  previousTotalScore: number;
  newTotalScore: number;
  maxTotalMarks: number;
  previousStatus: 'passed' | 'revision_required';
  newStatus: 'passed' | 'revision_required';
  previousCriterionScores: CriterionScoreResult[];
  newCriterionScores: CriterionScoreResult[];
  previousFeedback: string;
  newFeedback: string;
  reason: string;
  editedBy: string;
  editedByUid?: string;
  editedAt: string;
}

export interface GitHubEvidenceFile {
  path: string;
  size: number;
  excerpt: string;
}

export type GitHubRepositoryStatus =
  | 'accessible'
  | 'generic_homepage'
  | 'invalid_url'
  | 'not_found'
  | 'private_or_rate_limited'
  | 'empty'
  | 'error';

export interface GitHubCommitSummary {
  sha: string;
  message: string;
  author?: string;
  date?: string;
}

export interface GitHubRepositoryEvidence {
  accessible: boolean;
  repositoryStatus?: GitHubRepositoryStatus;
  classification?: EvidenceClassification;
  repoUrl: string;
  owner?: string;
  repo?: string;
  defaultBranch?: string;
  primaryLanguage?: string;
  fileTreeSample: string[];
  hasTests: boolean;
  commitCount?: number;
  commits?: GitHubCommitSummary[];
  isEmpty?: boolean;
  isGenericHomepage?: boolean;
  readmeExcerpt?: string;
  sourceFiles: GitHubEvidenceFile[];
  unavailableReason?: string;
  fetchedAt: string;
}

export type DemoEvidenceStatus =
  | 'verified'
  | 'not_provided'
  | 'invalid_url'
  | 'generic_website'
  | 'blocked_ssrf'
  | 'service_unavailable'
  | 'unreachable';

export interface LiveDemoEvidence {
  url: string;
  finalUrl?: string;
  accessible: boolean;
  status: DemoEvidenceStatus;
  classification?: EvidenceClassification;
  httpStatus?: number;
  title?: string;
  metaDescription?: string;
  textExcerpt?: string;
  matchesProject?: boolean;
  unavailableReason?: string;
  fetchedAt: string;
}

export interface Task1SocialVerificationSnapshot {
  linkedin: {
    status: string;
    verified: boolean;
    canonicalUrl?: string;
    screenshotRequired: boolean;
    manualReviewRequired: boolean;
    relevanceAssessment?: string;
    reason: string;
    checkedAt: string;
  };
  youtube: {
    status: string;
    verified: boolean;
    targetChannelId: string;
    channelTitle?: string;
    pagesChecked: number;
    manualReviewRequired: boolean;
    reason: string;
    checkedAt: string;
  };
  overallStatus: 'verified' | 'manual_review_required' | 'action_required';
  overallVerified: boolean;
  summary: string;
}

export interface EvaluationEvidenceSnapshot {
  github?: GitHubRepositoryEvidence | null;
  demo?: LiveDemoEvidence | null;
  social?: Task1SocialVerificationSnapshot | null;
  evidenceClassification?: EvidenceClassification;
  documentationSummary?: {
    hasReadme: boolean;
    hasDriveOrReportUrl: boolean;
    hasNotes: boolean;
    notesLength: number;
  };
  collectedAt: string;
}

export interface AiProviderModelConfig {
  modelId: string;
  label: string;
  verifiedFree: boolean;
  supportsJsonOutput: boolean;
  supportsProgramming: boolean;
  supportsWritten: boolean;
  maxContextTokens?: number;
  notes?: string;
}

export interface AiProviderConfig {
  providerId: AiProviderId;
  displayName: string;
  priority: number;
  enabled: boolean;
  hardDisabled: boolean;
  requiresEndpointConfig: boolean;
  configuredBaseUrl?: string;
  authMode?: 'bearer' | 'x-api-key' | 'none' | 'sdk';
  defaultModel: string;
  allowedFreeModels: string[];
  modelsCatalog: AiProviderModelConfig[];
  dailyRequestLimit: number;
  rpmLimit: number;
  dailyTokenLimit: number;
  timeoutMs: number;
  supportsJsonSchema: boolean;
  supportsProgramming: boolean;
  supportsWritten: boolean;
  secretEnvName: string;
  updatedAt: string;
  updatedBy?: string;
}

export interface AiProviderAdminView extends AiProviderConfig {
  secretConfigured: boolean;
  baseUrlConfigured: boolean;
  effectiveEligible: boolean;
  ineligibleReason?: string;
  health: AiProviderHealth;
  todayUsage: AiQuotaCounter;
}

export interface AiProviderHealth {
  providerId: AiProviderId;
  circuitState: AiCircuitState;
  consecutiveFailures: number;
  lastSuccessAt?: string;
  lastFailureAt?: string;
  lastErrorCategory?: AiErrorCategory;
  lastErrorMessage?: string;
  cooldownUntil?: string;
  avgLatencyMs: number;
  sampleCount: number;
  lastHealthCheckAt?: string;
  lastHealthCheckOk?: boolean;
  lastHealthCheckStatus?:
    | 'healthy'
    | 'missing_key'
    | 'disabled_policy'
    | 'unconfigured'
    | 'quota_exhausted'
    | 'rate_limited'
    | 'auth_failed'
    | 'timeout'
    | 'error';
  lastHealthCheckHttpStatus?: number;
  lastHealthCheckLatencyMs?: number;
  lastHealthCheckMessage?: string;
  updatedAt: string;
}

export interface AiQuotaCounter {
  id: string;
  dateKey: string;
  providerId: AiProviderId;
  requestsTotal: number;
  requestsSucceeded: number;
  requestsFailed: number;
  rateLimitHits: number;
  quotaExhaustedHits: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  minuteBucket?: string;
  minuteRequestCount?: number;
  updatedAt: string;
}

export interface AiSystemSettings {
  id: 'global';
  globalAiEnabled: boolean;
  strictFreeOnlyMode: boolean;
  sandboxExecutionEnabled: boolean;
  queuePaused: boolean;
  queuePausedReason?: string;
  queueResumeAt?: string;
  maxAttemptsPerJob: number;
  baseBackoffMs: number;
  maxBackoffMs: number;
  leaseDurationMs: number;
  circuitFailureThreshold: number;
  circuitCooldownMs: number;
  minConfidenceForAutoAdvisory: number;
  updatedAt: string;
  updatedBy?: string;
}

export interface AiEvaluationTaskSnapshot {
  taskId: string;
  taskNumber: number;
  title: string;
  objective?: string;
  description?: string;
  domainId: string;
  domainName: string;
  difficulty: string;
  passingScore: number;
  requirements: string[];
  learningOutcomes?: string[];
  referenceAnswer?: string;
  question?: string;
  rubricId?: string;
  evaluationRubric?: Partial<AiCriterionKeyWeights> | Record<string, number>;
  rubricCriteria?: Array<{
    criterionId?: string;
    criterion: string;
    maxMarks: number;
    description?: string;
    expectedEvidence?: string;
    scoringGuidelines?: string;
  }>;
  submissionMode?: 'programming' | 'written' | 'auto';
}

export interface AiEvaluationSubmissionSnapshot {
  submissionId: string;
  userId: string;
  userName?: string;
  userEmail?: string;
  attemptNumber: number;
  content: string;
  githubUrl: string;
  projectUrl: string;
  driveUrl: string;
  fileUrls: string[];
  notes: string;
  codeSnippet?: string;
  offerLetterFileName?: string;
  youtubeProofText?: string;
  socialProofUrl?: string;
  submittedAt: string;
}

export interface AiEvaluationJob {
  jobId: string;
  idempotencyKey: string;
  submissionId: string;
  userId: string;
  domainId: string;
  taskId: string;
  taskNumber: number;
  attemptNumber: number;
  trackType: AiEvaluationTrackType;
  rubricVersion: string;
  rubricId?: string;
  status: AiQueueJobStatus;
  attempts: number;
  maxAttempts: number;
  nextAttemptAt: string;
  leaseOwner?: string | null;
  leaseExpiresAt?: string | null;
  lastProviderId?: AiProviderId | null;
  lastModelUsed?: string | null;
  lastErrorCategory?: AiErrorCategory | null;
  lastErrorMessage?: string | null;
  resultId?: string | null;
  providerChainAttempted: Array<{
    providerId: AiProviderId;
    modelId: string;
    outcome: 'success' | 'error' | 'skipped';
    errorCategory?: AiErrorCategory;
    latencyMs?: number;
    timestamp: string;
  }>;
  contentHash: string;
  sandboxEvidenceId?: string | null;
  evidenceSnapshot?: EvaluationEvidenceSnapshot | null;
  taskSnapshot: AiEvaluationTaskSnapshot;
  submissionSnapshot: AiEvaluationSubmissionSnapshot;
  createdAt: string;
  updatedAt: string;
  completedAt?: string | null;
}

export interface StandardEvaluationResult {
  evaluationId: string;
  evaluationVersion: string; // e.g. 'eval-v1', 'eval-v2' (incremented on admin revision)
  revisionNumber: number; // 0 for initial AI eval, 1+ for audited admin corrections
  jobId?: string;
  submissionId: string;
  userId: string;
  taskId: string;
  taskNumber: number;
  taskTitle: string;
  domainId: string;
  domainName: string;
  difficulty: string;
  trackType: AiEvaluationTrackType;
  rubricId: string;
  rubricVersion: string;
  rubricWeights: AiCriterionKeyWeights; // Backwards-compatible summary
  maxTotalMarks: number; // Exact sum of criterion maxMarks
  totalScore: number; // Exact sum of criterionScores[].awardedMarks (<= maxTotalMarks)
  criteriaScores: AiCriterionKeyWeights; // Backwards-compatible summary
  criterionScores: CriterionScoreResult[]; // Canonical parameter-wise breakdown
  requirementResults: AiRequirementResult[];
  strengths: string[];
  weaknesses: string[];
  improvementAreas: string[];
  detailedFeedback: string;
  detectedIssues: string[];
  improvementSuggestions: string[];
  confidence: number;
  status: 'passed' | 'revision_required';
  requiresManualReview: boolean; // True if any criterion is unverifiable or confidence low
  unverifiableCriteriaCount: number;
  published: boolean;
  advisoryOnly: true;
  evaluatorType: 'AI' | 'DETERMINISTIC_PREFILTER' | 'ADMIN_REVIEW';
  providerUsed: AiProviderId | 'deterministic' | 'admin';
  modelUsed: string;
  fallbackUsed: boolean;
  githubEvidenceFetched: boolean;
  sandboxEvidenceAttached: boolean;
  evidenceSnapshot?: EvaluationEvidenceSnapshot | null;
  evidenceClassification?: EvidenceClassification;
  missingRequirements?: string[];
  potentialInconsistencies?: string[];
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
  validationWarnings: string[];
  evaluatedAt: string;
  lastRevisedAt?: string;
  lastRevisedBy?: string;
}

export interface AiEvaluationAuditEvent {
  eventId: string;
  jobId?: string;
  submissionId?: string;
  action:
    | 'JOB_ENQUEUED'
    | 'JOB_DUPLICATE_SKIPPED'
    | 'JOB_CLAIMED'
    | 'PROVIDER_ATTEMPT'
    | 'PROVIDER_FAILOVER'
    | 'JOB_COMPLETED'
    | 'JOB_RETRY_SCHEDULED'
    | 'JOB_PAUSED'
    | 'JOB_MANUAL_REVIEW'
    | 'JOB_FAILED'
    | 'CACHE_HIT'
    | 'PREFILTER_COMPLETED'
    | 'ADMIN_RETRY'
    | 'ADMIN_PAUSE'
    | 'ADMIN_RESUME'
    | 'ADMIN_ESCALATE'
    | 'ADMIN_CONFIG_UPDATED'
    | 'ADMIN_GLOBAL_SWITCH'
    | 'RUBRIC_CREATED'
    | 'RUBRIC_UPDATED'
    | 'EVALUATION_REVISED'
    | 'EVALUATION_PUBLISHED'
    | 'PROVIDER_HEALTH_CHECK';
  actorType: 'system' | 'worker' | 'admin';
  actorId?: string;
  providerId?: AiProviderId;
  modelId?: string;
  details: string;
  metadata?: Record<string, string | number | boolean | null>;
  timestamp: string;
}

export interface AiProviderErrorLog {
  errorId: string;
  providerId: AiProviderId;
  modelId?: string;
  jobId?: string;
  submissionId?: string;
  category: AiErrorCategory;
  httpStatus?: number;
  message: string;
  retryable: boolean;
  timestamp: string;
}

export interface AiQueueSummaryCounts {
  PENDING: number;
  PROCESSING: number;
  COMPLETED: number;
  RETRY: number;
  PAUSED: number;
  MANUAL_REVIEW: number;
  FAILED: number;
  total: number;
}

export interface ProviderHealthCheckResult {
  providerId: AiProviderId;
  ok: boolean;
  status:
    | 'healthy'
    | 'missing_key'
    | 'disabled_policy'
    | 'unconfigured'
    | 'quota_exhausted'
    | 'rate_limited'
    | 'auth_failed'
    | 'timeout'
    | 'error';
  modelId?: string;
  httpStatus?: number;
  errorCategory?: AiErrorCategory;
  latencyMs: number;
  message: string;
  checkedAt: string;
}

export interface FirestoreHealthCheckResult {
  ok: boolean;
  mode: 'firestore_rest' | 'local_ephemeral' | 'firestore_unavailable';
  projectId: string;
  databaseId: string;
  httpStatus?: number;
  latencyMs: number;
  error?: string;
  checkedAt: string;
}

export interface AiControlCenterDiagnostics {
  storageBackend: 'firestore_rest' | 'local_ephemeral' | 'firestore_unavailable';
  serviceAccountConfigured: boolean;
  serviceAccountError?: string | null;
  productionPersistenceRequired: boolean;
  productionPersistenceBlocked: boolean;
  projectId: string;
  databaseId: string;
  firestoreHealth?: FirestoreHealthCheckResult | null;
  backgroundWorkerActive: boolean;
  vercelServerless: boolean;
  geminiKeyConfigured: boolean;
  groqKeyConfigured: boolean;
  openrouterKeyConfigured: boolean;
  missingEnvVars: string[];
}

export interface AiControlCenterOverview {
  settings: AiSystemSettings;
  providers: AiProviderAdminView[];
  queueCounts: AiQueueSummaryCounts;
  recentJobs: AiEvaluationJob[];
  recentErrors: AiProviderErrorLog[];
  recentAudit: AiEvaluationAuditEvent[];
  storageBackend: 'firestore_rest' | 'local_ephemeral' | 'firestore_unavailable';
  storageError?: string | null;
  sandboxAdapterStatus: 'disabled_policy' | 'ready_unconfigured' | 'configured';
  diagnostics?: AiControlCenterDiagnostics;
  generatedAt: string;
}

export interface IsolatedSandboxExecutionSummary {
  evidenceId: string;
  executedInIsolatedService: true;
  commitSha?: string;
  testsPassed: number;
  testsTotal: number;
  exitCode: number;
  runtimeMs: number;
  summary: string;
  verifiedAt: string;
}
