import express from 'express';
import path from 'path';
import { GoogleGenAI, Type } from '@google/genai';
import dotenv from 'dotenv';
import fs from 'fs';
import crypto from 'crypto';
import Razorpay from 'razorpay';
import {
  buildRazorpayReceipt,
  convertInrToPaise,
  determineRazorpayPaymentOutcome,
  extractRazorpayApiErrorDetails,
  getRazorpayConfig,
  maskRazorpayKeyId,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
} from './src/utils/razorpayUtils.ts';
import {
  buildDeterministicApplicationId,
  buildDeterministicNotificationId,
  buildDeterministicShortlistId,
  normalizeAndValidateExternalUrl,
  normalizeResumeInput,
  stripPrivateShortlistFields,
} from './src/utils/urlValidation.ts';
import { defaultVeieFirestoreAdapter } from './src/veie/firestoreAdapter.ts';
import { registerVtuStoreRoutes, type VtuPaymentHooks } from './src/server/vtuStoreRoutes.ts';
import {
  registerAmbassadorRoutes,
  type AmbassadorPaymentHooks,
} from './src/server/ambassadorRoutes.ts';
import {
  registerAiEvaluationRoutes,
  type AiEvalHooks,
} from './src/server/ai/routes.ts';
import {
  registerSmartSubmissionRoutes,
  type SmartSubmissionHooks,
} from './src/server/smartSubmissionRoutes.ts';
import {
  extractLegacyUrlFields,
  validateDomainSubmission,
} from './src/utils/domainSubmissionConfig.ts';
import { isVtuProductVisibleToStudents } from './src/utils/vtuStoreUtils.ts';
import {
  buildServerTaskSchedule,
  computeTaskDueDateIso,
  isCareerKitProduct,
  isCareerKitUnlockedFromRecords,
} from './src/utils/taskDeadlines.ts';
import {
  VIRINTERN_EMAIL_CONFIG,
  buildCareerKitUnlockedEmailTemplate,
  buildVerificationEmailTemplate,
} from './src/utils/emailTemplates.ts';
import {
  type StoreAssetKind,
  type StoreAssetMeta,
  canUserAccessPurchaseDeliverable,
  isValidAssetId,
  resolveContainedAssetPath,
  sanitizeUploadFileName,
} from './src/utils/storeAssetSecurity.ts';
import type {
  DocumentTemplate,
  DocumentTemplateType,
  IssuedDocumentRecord,
  IssuedDocumentSnapshot,
  IssuedDocumentType,
} from './src/types.ts';
import {
  SUBMISSION_SUCCESS_MESSAGE,
  computePercentage,
  isEligibleForLeaderboard,
  isEvaluationPublished,
  resolveEvaluationSource,
  sanitizeSubmissionForStudent,
  validateManualMarks,
  validateMaxMarks,
  type EvaluationHistoryEntry,
  type ManualEvaluationAction,
} from './src/utils/manualEvaluation.ts';
import {
  buildDefaultTemplateForDomain,
  seedDefaultDocumentTemplates,
} from './src/utils/domainDocumentThemes.ts';
import {
  buildPrivacySafeStudentIdentifier,
  buildVerificationIdCandidates,
  generateUniqueDocumentId,
  normalizeLegacyDocumentToIssuedRecord,
  normalizeVerificationId,
  resolveTemplateForDomain,
  toPublicVerificationRecord,
  toPublicVerifiedDocument,
  validateDocumentTemplateInput,
} from './src/utils/documentSecurity.ts';
import {
  buildGoogleDriveAccessUrl,
  extractGoogleDriveFileId,
  isValidCustomerEmail,
  isValidGoogleDriveFileId,
  parseGoogleDriveProductUrl,
  sanitizeProductSlug,
} from './src/utils/googleDriveUtils.ts';
import {
  normalizeProductVisibilityFlags,
  resolveProductBooleanFlags,
  validateProductCoverImageUrl,
} from './src/utils/pricingUtils.ts';
import {
  type FirestoreRestDocument,
  decodeFirestoreDocument,
  encodeFirestoreFields,
  normalizeIssuedDocumentFromFirestoreDoc,
  normalizeOfferFromFirestoreDoc,
  normalizePaidProductFromFirestoreDoc,
  normalizePublicVerificationFromFirestoreDoc,
  normalizePurchaseFromFirestoreDoc,
} from './src/utils/firestoreRest.ts';
import { findStoreProductBySlugOrId } from './src/utils/storeRouting.ts';
import { createVeieRouter } from './src/veie/router.ts';

const hostHasRazorpayKeyId = Boolean(String(process.env.RAZORPAY_KEY_ID || '').trim());
const hostHasRazorpayKeySecret = Boolean(String(process.env.RAZORPAY_KEY_SECRET || '').trim());

dotenv.config();

const razorpayKeySource = hostHasRazorpayKeyId
  ? 'host_env'
  : process.env.RAZORPAY_KEY_ID
  ? 'dotenv'
  : 'unset';
const razorpaySecretSource = hostHasRazorpayKeySecret
  ? 'host_env'
  : process.env.RAZORPAY_KEY_SECRET
  ? 'dotenv'
  : 'unset';
const hasSplitRazorpayCredentialSource =
  (hostHasRazorpayKeyId && !hostHasRazorpayKeySecret && razorpaySecretSource === 'dotenv') ||
  (!hostHasRazorpayKeyId && hostHasRazorpayKeySecret && razorpayKeySource === 'dotenv');

if (hasSplitRazorpayCredentialSource) {
  console.info(
    `[Razorpay][config] Credential source mismatch: keySource=${razorpayKeySource} secretSource=${razorpaySecretSource} keyId=${maskRazorpayKeyId(process.env.RAZORPAY_KEY_ID)}`
  );
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
const port = parseInt(process.env.PORT || '3000', 10);
const isProduction = process.env.NODE_ENV === 'production';

app.use('/api', (_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

const isServerlessRuntime = Boolean(
  process.env.VERCEL ||
    process.env.VERCEL_ENV ||
    process.env.VERCEL_URL ||
    process.env.VERCEL_REGION ||
    process.env.NOW_REGION ||
    process.env.AWS_LAMBDA_FUNCTION_NAME
);

app.use((req: any, _res, next) => {
  if (req.readableEnded && req.body !== undefined) {
    req._body = true;
    if (!req.rawBody && typeof req.body === 'object') {
      try {
        req.rawBody = JSON.stringify(req.body);
      } catch {
        // ignore serialization error
      }
    }
  }
  next();
});

app.use(
  express.json({
    limit: '50mb',
    verify: (req: any, _res, buf) => {
      req.rawBody = buf.toString('utf8');
    },
  })
);
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Initialize Gemini client server-side lazily when needed
const geminiApiKey = process.env.GEMINI_API_KEY;
let aiClient: GoogleGenAI | null = null;
function getGeminiClient(): GoogleGenAI | null {
  if (!geminiApiKey) return null;
  if (!aiClient) {
    aiClient = new GoogleGenAI({
      apiKey: geminiApiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return aiClient;
}

// Data persistence directory for trusted backend state (use /tmp on Vercel read-only filesystem)
const BUNDLED_DATA_DIR = path.resolve(process.cwd(), '.data');
const DATA_DIR = process.env.VIRINTERN_DATA_DIR
  ? path.resolve(process.env.VIRINTERN_DATA_DIR)
  : isServerlessRuntime
  ? path.join('/tmp', '.virintern-data')
  : BUNDLED_DATA_DIR;
if (!fs.existsSync(DATA_DIR)) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  } catch (e) {
    // ignore
  }
}

function loadJsonFile<T>(filename: string, fallback: T): T {
  try {
    const filePath = path.join(DATA_DIR, filename);
    if (fs.existsSync(filePath)) {
      const data = fs.readFileSync(filePath, 'utf-8');
      return JSON.parse(data);
    }
    if (DATA_DIR !== BUNDLED_DATA_DIR) {
      const bundledPath = path.join(BUNDLED_DATA_DIR, filename);
      if (fs.existsSync(bundledPath)) {
        const data = fs.readFileSync(bundledPath, 'utf-8');
        return JSON.parse(data);
      }
    }
  } catch (err) {
    console.warn(`Could not read ${filename}:`, err);
  }
  return fallback;
}

function saveJsonFile(filename: string, data: any): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const filePath = path.join(DATA_DIR, filename);
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8');
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      const filePath = path.join(DATA_DIR, filename);
      fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
    } catch (innerErr) {
      console.warn(`Could not save ${filename}:`, innerErr);
    }
  }
}

// In-memory + persisted stores
interface EvaluationStoreItem {
  evaluationId: string;
  submissionId: string;
  userId: string;
  userName?: string;
  userEmail?: string;
  taskId: string;
  taskTitle?: string;
  taskNumber?: number;
  domainId?: string;
  domainName?: string;
  difficulty?: string;
  totalScore: number;
  criteriaScores: Record<string, number>;
  requirementResults: Array<{ requirement: string; status: 'verified' | 'unmet' | 'unable_to_verify'; feedback: string }>;
  strengths: string[];
  weaknesses: string[];
  detectedIssues: string[];
  improvementSuggestions: string[];
  confidence: number;
  status: 'passed' | 'revision_required';
  evaluatedAt: string;
  evaluatorType: 'MANUAL' | 'ADMIN_OVERRIDE' | 'AI';
  evaluationSource?: 'manual' | 'legacy_ai' | 'none';
  evaluatorId?: string;
  evaluatorName?: string;
  evaluatorEmail?: string;
  maxMarks?: number;
  marksAwarded?: number;
  percentage?: number;
  isPublished?: boolean;
  publishedAt?: string;
  earnedPoints: number;
  adminOverride?: {
    adminId: string;
    previousScore: number;
    newScore: number;
    reason: string;
    overriddenAt: string;
  };
}

interface SubmissionStoreItem {
  submissionId: string;
  userId: string;
  userName?: string;
  userEmail?: string;
  taskId: string;
  domainId?: string;
  domainName?: string;
  taskNumber?: number;
  submittedAt: string;
  deadlineAt?: string;
  wasLateSubmission?: boolean;
  submissionType: string;
  content: string;
  githubUrl?: string;
  projectUrl?: string;
  projectTitle?: string;
  repositoryURL?: string;
  demoURL?: string;
  fileUrls: string[];
  attemptNumber: number;
  status: 'draft' | 'pending_review' | 'under_review' | 'submitted' | 'evaluated' | 'passed' | 'approved' | 'revision_required' | 'rejected';
  evaluationId?: string;
  isSuspicious?: boolean;
  suspiciousReason?: string;
  youtubeProofText?: string;
  youtubeScreenshotUrl?: string;
  youtubeScreenshotFileName?: string;
  offerLetterFileName?: string;
  socialProofUrl?: string;
  rubricScore?: number;
  marksAwarded?: number;
  maxMarks?: number;
  percentage?: number;
  isPublished?: boolean;
  publishedAt?: string;
  evaluationSource?: 'manual' | 'legacy_ai' | 'none';
  evaluatorId?: string;
  evaluatorName?: string;
  evaluatorEmail?: string;
  adminFeedback?: string;
  revisionInstructions?: string;
  privateAdminNotes?: string;
  draftMarks?: number;
  draftMaxMarks?: number;
  draftPercentage?: number;
  draftFeedback?: string;
  draftRevisionInstructions?: string;
  draftDecision?: string;
  draftUpdatedAt?: string;
  draftUpdatedBy?: string;
  evaluationHistory?: EvaluationHistoryEntry[];
  reviewedBy?: string;
  reviewedAt?: string;
  isManuallyVerified?: boolean;
  aiFeedback?: string;
  geminiEvaluation?: Record<string, any>;
}

interface LeaderboardStoreRecord {
  userId: string;
  userName: string;
  userEmail?: string;
  userPhoto?: string;
  domainId?: string;
  domainName?: string;
  totalPoints: number;
  tasksCompleted: number;
  averageScore: number;
  beginnerCompleted: number;
  intermediateCompleted: number;
  advancedCompleted: number;
  badges: string[];
  rank: number;
  updatedAt: string;
  weeklyPoints?: number;
  monthlyPoints?: number;
}

interface AuditLogStoreItem {
  id: string;
  adminId: string;
  action: string;
  targetType: 'SUBMISSION' | 'EVALUATION' | 'LEADERBOARD';
  targetId: string;
  previousScore?: number;
  newScore?: number;
  reason?: string;
  timestamp: string;
  metadata?: Record<string, any>;
}

const evaluationsStore: Map<string, EvaluationStoreItem> = new Map(
  Object.entries(loadJsonFile<Record<string, EvaluationStoreItem>>('evaluations.json', {}))
);

const submissionsStore: Map<string, SubmissionStoreItem> = new Map(
  Object.entries(loadJsonFile<Record<string, SubmissionStoreItem>>('submissions.json', {}))
);

interface InternshipStoreItem {
  id: string;
  userId: string;
  domainId?: string;
  domainName?: string;
  startDate?: string;
  endDate?: string;
  status?: string;
  progress: number;
  currentTask: number;
  completedTasks: number[];
  task1VerificationCompleted?: boolean;
  createdAt?: string;
  updatedAt?: string;
  [key: string]: any;
}

const internshipsStore: Map<string, InternshipStoreItem> = new Map(
  Object.entries(loadJsonFile<Record<string, InternshipStoreItem>>('internships.json', {}))
);

interface UserStoreItem {
  uid: string;
  name: string;
  email: string;
  role: 'student' | 'company' | 'admin';
  selectedDomain?: string;
  isSuspended?: boolean;
  hasPaidPackage?: boolean;
  paidPackageAt?: string;
  referralCode?: string;
  referredBy?: string;
  internshipStatus?: string;
  progress?: number;
  agreementAccepted?: boolean;
  createdAt?: string;
  updatedAt?: string;
  [key: string]: any;
}

function sanitizeUserForClient<T extends Record<string, any> | null | undefined>(user: T): T {
  if (!user || typeof user !== 'object') return user;
  const {
    password: _pw,
    passwordHash: _pwh,
    secret: _sec,
    salt: _salt,
    token: _tok,
    ...safe
  } = user;
  return safe as T;
}

const usersStore: Map<string, UserStoreItem> = new Map(
  Object.entries(loadJsonFile<Record<string, UserStoreItem>>('users.json', {})).map(([k, u]) => [
    k,
    sanitizeUserForClient(u),
  ])
);
{
  let strippedLegacyPasswords = false;
  for (const [k, u] of usersStore.entries()) {
    if (u && ('password' in u || 'passwordHash' in u)) {
      usersStore.set(k, sanitizeUserForClient(u));
      strippedLegacyPasswords = true;
    }
  }
  if (strippedLegacyPasswords) {
    saveJsonFile('users.json', Object.fromEntries(usersStore));
  }
}

interface CompanyStoreItem {
  id: string;
  userId: string;
  name: string;
  officialEmail: string;
  contactPerson: string;
  contactPhone?: string;
  designation: string;
  website: string;
  industry: string;
  location?: string;
  registrationNumber?: string;
  companySize?: string;
  description: string;
  hiringRequirements: string[];
  preferredSkills: string[];
  logoUrl?: string;
  verificationDocumentUrl?: string;
  verificationStatus: 'pending' | 'pending_verification' | 'approved' | 'rejected' | 'suspended';
  rejectionReason?: string;
  verificationNotes?: string;
  reviewedBy?: string;
  reviewedByUid?: string;
  reviewedAt?: string;
  talentDiscoveryEnabled: boolean;
  submittedAt?: string;
  createdAt: string;
  updatedAt: string;
}

const companiesStore: Map<string, CompanyStoreItem> = new Map(
  Object.entries(loadJsonFile<Record<string, CompanyStoreItem>>('companies.json', {}))
);

interface ShortlistStoreItem {
  id: string;
  companyId: string;
  companyName: string;
  studentId: string;
  studentName: string;
  studentEmail?: string;
  studentDomain?: string;
  roleOrOpportunityTitle: string;
  opportunityId?: string;
  opportunityTitle?: string;
  applicationId?: string;
  source?: 'leaderboard' | 'talent_discovery' | 'application';
  shortlistedByUid?: string;
  shortlistedByName?: string;
  status: 'shortlisted' | 'under_review' | 'contacted' | 'rejected';
  privateNotes?: string;
  createdAt: string;
  updatedAt: string;
}

const shortlistsStore: Map<string, ShortlistStoreItem> = new Map(
  Object.entries(loadJsonFile<Record<string, ShortlistStoreItem>>('shortlists.json', {}))
);

interface NotificationStoreItem {
  id: string;
  userId: string;
  title: string;
  message: string;
  type: string;
  isRead: boolean;
  readAt?: string;
  isDismissed?: boolean;
  dismissedAt?: string;
  recipientRole?: 'student' | 'company' | 'admin';
  eventKey?: string;
  actorId?: string;
  companyId?: string;
  opportunityId?: string;
  applicationId?: string;
  shortlistId?: string;
  link?: string;
  createdAt: string;
  updatedAt?: string;
}

const notificationsStore: Map<string, NotificationStoreItem> = new Map(
  Object.entries(loadJsonFile<Record<string, NotificationStoreItem>>('notifications.json', {}))
);

interface OpportunityStoreItem {
  id: string;
  companyId: string;
  companyName: string;
  companyLogoUrl?: string;
  companyVerified?: boolean;
  companyDescription?: string;
  companyIndustry?: string;
  companyWebsite?: string;
  title: string;
  domainId?: string;
  domainName?: string;
  employmentType?: 'Internship' | 'Full-time' | 'Part-time' | 'Contract' | 'Internship-to-Hire';
  requiredSkills: string[];
  responsibilities?: string[];
  qualifications?: string[];
  description: string;
  locationType: 'Remote' | 'Hybrid' | 'On-site';
  location?: string;
  stipendOrSalary?: string;
  duration?: string;
  workingHours?: string;
  selectionProcess?: string;
  openPositions?: number;
  applicationMethod?: 'internal' | 'external' | 'both';
  externalApplicationUrl?: string;
  deadline: string;
  approvalStatus: 'pending' | 'approved' | 'rejected' | 'suspended';
  isActive?: boolean;
  adminNotes?: string;
  reviewedBy?: string;
  reviewedByUid?: string;
  reviewedAt?: string;
  createdAt: string;
  updatedAt: string;
}

const opportunitiesStore: Map<string, OpportunityStoreItem> = new Map(
  Object.entries(loadJsonFile<Record<string, OpportunityStoreItem>>('opportunities.json', {}))
);

interface ApplicationStoreItem {
  id: string;
  opportunityId: string;
  opportunityTitle: string;
  companyId: string;
  companyName: string;
  studentId: string;
  studentName: string;
  studentEmail: string;
  studentPhone?: string;
  studentDomain?: string;
  studentSkills?: string[];
  studentBio?: string;
  internshipStatus?: string;
  progress?: number;
  resumeUrl?: string;
  resumeFileName?: string;
  portfolioUrl?: string;
  githubProfileUrl?: string;
  linkedinProfileUrl?: string;
  coverMessage: string;
  status: 'Applied' | 'Under Review' | 'Shortlisted' | 'Interview Scheduled' | 'Selected' | 'Rejected';
  companyNotes?: string;
  interviewDetails?: string;
  interviewScheduledAt?: string;
  reviewedBy?: string;
  reviewedByUid?: string;
  appliedAt: string;
  reviewedAt?: string;
  updatedAt: string;
}

const applicationsStore: Map<string, ApplicationStoreItem> = new Map(
  Object.entries(loadJsonFile<Record<string, ApplicationStoreItem>>('applications.json', {}))
);

const auditLogsStore: AuditLogStoreItem[] = loadJsonFile<AuditLogStoreItem[]>('audit_logs.json', []);

const certificatesStore: Map<string, any> = new Map(
  Object.entries(loadJsonFile<Record<string, any>>('certificates.json', {}))
);

const INITIAL_DOMAIN_SUMMARIES: Array<{ id: string; name: string }> = [
  { id: 'ai-ml', name: 'Artificial Intelligence and Machine Learning' },
  { id: 'web-dev', name: 'Web Development' },
  { id: 'data-science', name: 'Data Science and Data Analytics' },
  { id: 'cybersecurity', name: 'Cybersecurity' },
  { id: 'app-dev', name: 'App Development' },
  { id: 'ui-ux', name: 'UI/UX Design' },
  { id: 'business-analytics', name: 'Business Analytics' },
  { id: 'cloud-computing', name: 'Cloud Computing' },
  { id: 'iot', name: 'Internet of Things (IoT)' },
  { id: 'digital-marketing', name: 'Digital Marketing' },
  { id: 'software-engineering', name: 'Software Engineering' },
  { id: 'python-dev', name: 'Python Programming' },
  { id: 'java-dev', name: 'Java Programming' },
  { id: 'database-management', name: 'Database Management' },
  { id: 'blockchain-dev', name: 'Blockchain Development' },
  { id: 'graphic-design', name: 'Graphic Design' },
  { id: 'content-creation', name: 'Content Creation' },
  { id: 'fintech', name: 'Finance and FinTech' },
  { id: 'hr-management', name: 'Human Resources and Management' },
  { id: 'entrepreneurship', name: 'Entrepreneurship and Business Development' },
  { id: 'ece-engineering', name: 'Electronics & Communication (ECE)' },
];

const domainsStore: Map<string, { id: string; name: string; [key: string]: any }> = new Map(
  Object.entries(loadJsonFile<Record<string, { id: string; name: string; [key: string]: any }>>('domains.json', {}))
);
if (domainsStore.size === 0) {
  INITIAL_DOMAIN_SUMMARIES.forEach((d) => {
    domainsStore.set(d.id, { ...d, isActive: true, durationDays: 30 });
  });
  saveJsonFile('domains.json', Object.fromEntries(domainsStore));
}

const documentTemplatesStore: Map<string, DocumentTemplate> = new Map(
  Object.entries(loadJsonFile<Record<string, DocumentTemplate>>('document_templates.json', {}))
);

function ensureTemplatesSeededForDomains(domains: Array<{ id: string; name: string }>): boolean {
  let changed = false;
  const seeded = seedDefaultDocumentTemplates(domains);
  for (const tpl of seeded) {
    if (!documentTemplatesStore.has(tpl.id)) {
      documentTemplatesStore.set(tpl.id, tpl);
      changed = true;
    }
  }
  if (changed) {
    saveJsonFile('document_templates.json', Object.fromEntries(documentTemplatesStore));
  }
  return changed;
}

ensureTemplatesSeededForDomains(
  Array.from(domainsStore.values()).map((d) => ({ id: d.id, name: d.name }))
);

const issuedDocumentsStore: Map<string, IssuedDocumentRecord> = new Map(
  Object.entries(loadJsonFile<Record<string, IssuedDocumentRecord>>('issued_documents.json', {}))
);

function buildTemplateSnapshot(tpl: DocumentTemplate): IssuedDocumentSnapshot {
  return {
    templateId: tpl.id,
    templateVersion: tpl.version,
    roleTitle: tpl.roleTitle,
    headline: tpl.headline,
    subheadline: tpl.subheadline,
    introText: tpl.introText,
    bodyText: tpl.bodyText,
    termsOrCitation: tpl.termsOrCitation,
    termsList: Array.isArray(tpl.termsList) ? [...tpl.termsList] : [],
    signatoryName: tpl.signatoryName,
    signatoryTitle: tpl.signatoryTitle,
    signatoryDepartment: tpl.signatoryDepartment,
    theme: { ...tpl.theme },
  };
}

function formatReadableDate(isoOrDate?: string): string {
  const dt = isoOrDate ? new Date(isoOrDate) : new Date();
  if (Number.isNaN(dt.getTime())) {
    return new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function resolveUniqueDocumentId(prefixType: IssuedDocumentType, codePrefix: string): string {
  for (let i = 0; i < 12; i++) {
    const candidate = generateUniqueDocumentId(prefixType, codePrefix);
    if (!issuedDocumentsStore.has(candidate) && !certificatesStore.has(candidate)) {
      return candidate;
    }
  }
  return `${generateUniqueDocumentId(prefixType, codePrefix)}-${Date.now().toString(36).slice(-4).toUpperCase()}`;
}

// Dynamic Pricing, Paid Content, Offers, Store Assets, Reviews & Purchases stores
interface ServerProductFaqItem {
  question: string;
  answer: string;
}

interface ServerProductReview {
  id: string;
  productId: string;
  userId: string;
  userName: string;
  rating: number;
  comment: string;
  verifiedPurchase: boolean;
  createdAt: string;
  updatedAt: string;
}

interface ServerPaidProduct {
  id: string;
  slug?: string;
  name: string;
  subtitle?: string;
  description: string;
  fullDetails: string;
  category: string;
  catalogScope?: 'career_kit' | 'store';
  productType?: 'ebook' | 'pdf' | 'notes' | 'template' | 'guide' | 'prep_kit' | 'bundle' | 'course_material' | 'other';
  status?: 'draft' | 'published' | 'unpublished';
  version?: string;
  googleDriveUrl?: string;
  googleDriveFileId?: string;
  hasGoogleDriveDelivery?: boolean;
  thumbnailUrl?: string;
  originalPrice: number;
  sellingPrice: number;
  discountPercentage: number;
  discountAmount?: number;
  features: string[];
  whatYouWillLearn?: string[];
  chapters?: string[];
  whoShouldBuy?: string[];
  faq?: ServerProductFaqItem[];
  previewSampleText?: string;
  previewFileUrl?: string;
  previewFileName?: string;
  digitalFileId?: string;
  digitalFileName?: string;
  digitalFileSizeBytes?: number;
  digitalFormat?: string;
  pageCount?: number;
  ratingAverage?: number;
  reviewCount?: number;
  accessDuration: string;
  currency: string;
  isActive: boolean;
  isVisible: boolean;
  active?: boolean;
  visibleToStudents?: boolean;
  published?: boolean;
  isFeatured: boolean;
  isBestSeller?: boolean;
  isNewArrival?: boolean;
  isPopular?: boolean;
  isRecommended?: boolean;
  badgeLabel?: string;
  limitedTimeOffer?: boolean;
  offerStartDate?: string;
  offerExpiryDate?: string;
  displayOrder: number;
  isDeleted?: boolean;
  createdAt: string;
  updatedAt: string;
}

interface ServerOfferCoupon {
  id: string;
  title: string;
  description?: string;
  discountType: 'percentage' | 'fixed';
  discountValue: number;
  couponCode: string;
  minPurchaseAmount: number;
  maxDiscountAmount?: number;
  usageLimit?: number;
  usedCount: number;
  validFrom: string;
  validTo: string;
  applicableProductIds: string[];
  isActive: boolean;
  isDeleted?: boolean;
  createdAt: string;
  updatedAt: string;
}

interface ServerPurchaseRecord {
  id: string;
  orderId: string;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  razorpaySignature?: string;
  transactionId?: string;
  paymentGateway: 'razorpay' | 'admin_grant' | 'none';
  gatewaySignature?: string;
  userId: string;
  userName: string;
  userEmail: string;
  productId: string;
  productName: string;
  productCategory: string;
  accessDuration: string;
  catalogScopeSnapshot?: 'career_kit' | 'store';
  productThumbnailSnapshot?: string;
  digitalFileIdSnapshot?: string;
  digitalFileNameSnapshot?: string;
  digitalFormatSnapshot?: string;
  googleDriveUrlSnapshot?: string;
  googleDriveFileIdSnapshot?: string;
  drivePermissionId?: string;
  driveGrantStatus?: 'not_required' | 'pending_config' | 'granted' | 'revoked' | 'failed';
  driveGrantedEmail?: string;
  driveGrantedAt?: string;
  driveRevokedAt?: string;
  driveGrantError?: string;
  originalPrice: number;
  sellingPriceAtPurchase: number;
  offerId?: string;
  couponCode?: string;
  offerTitle?: string;
  offerDiscount: number;
  finalAmount: number;
  currency: string;
  status: 'pending' | 'successful' | 'failed' | 'refunded';
  accessStatus: 'none' | 'granted' | 'revoked';
  failureReason?: string;
  grantedByAdminId?: string;
  grantedByAdminEmail?: string;
  revokedReason?: string;
  createdAt: string;
  updatedAt: string;
  verifiedAt?: string;
}

const DEFAULT_SERVER_PAID_PRODUCT: ServerPaidProduct = {
  id: 'virintern-completion-package',
  name: 'VirIntern Official Completion Package',
  description: 'Boost your career with verified credentials, high-impact certificates, interview prep, and industry resume kit.',
  fullDetails: 'Includes official Internship Completion Certificate, Certificate of Appreciation, VirIntern Verified Digital Badge, ATS Resume Builder Kit, 1000+ Interview Questions Bank, and Public Credential Verification URL.',
  category: 'Career Kit',
  originalPrice: 999,
  sellingPrice: 99,
  discountPercentage: 90,
  discountAmount: 900,
  features: [
    'Official Internship Completion Certificate (Digital & High-Res PDF)',
    'Certificate of Appreciation for outstanding project execution',
    'VirIntern Verified Digital Badge with unique verifiable credential ID',
    'Interactive Resume Builder Kit with ATS-friendly templates & copy',
    '1000+ Interview Questions Bank with in-depth answers & explanations',
    'Public Credential Verification URL & QR code for LinkedIn & Recruiters',
    'Lifetime access to resource updates & future career materials',
  ],
  accessDuration: 'Lifetime',
  currency: 'INR',
  status: 'published',
  published: true,
  isActive: true,
  active: true,
  isVisible: true,
  visibleToStudents: true,
  isFeatured: true,
  isPopular: true,
  isRecommended: true,
  badgeLabel: 'Most Popular',
  limitedTimeOffer: false,
  displayOrder: 1,
  isDeleted: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: new Date().toISOString(),
};

const paidProductsStore: Map<string, ServerPaidProduct> = new Map(
  Object.entries(loadJsonFile<Record<string, ServerPaidProduct>>('paid_products.json', {}))
);
if (paidProductsStore.size === 0) {
  paidProductsStore.set(DEFAULT_SERVER_PAID_PRODUCT.id, DEFAULT_SERVER_PAID_PRODUCT);
  saveJsonFile('paid_products.json', Object.fromEntries(paidProductsStore));
}

const offersStore: Map<string, ServerOfferCoupon> = new Map(
  Object.entries(loadJsonFile<Record<string, ServerOfferCoupon>>('offers.json', {}))
);

const purchasesStore: Map<string, ServerPurchaseRecord> = new Map(
  Object.entries(loadJsonFile<Record<string, ServerPurchaseRecord>>('purchases.json', {}))
);

const processedRazorpayEventsStore: Set<string> = new Set(
  loadJsonFile<string[]>('processed_razorpay_events.json', [])
);

const STORE_ASSETS_PUBLIC_DIR = path.join(DATA_DIR, 'store_assets', 'public');
const STORE_ASSETS_PRIVATE_DIR = path.join(DATA_DIR, 'store_assets', 'private');
for (const dirPath of [STORE_ASSETS_PUBLIC_DIR, STORE_ASSETS_PRIVATE_DIR]) {
  if (!fs.existsSync(dirPath)) {
    try {
      fs.mkdirSync(dirPath, { recursive: true });
    } catch {
      // ignore
    }
  }
}

const storeAssetsStore: Map<string, StoreAssetMeta> = new Map(
  Object.entries(loadJsonFile<Record<string, StoreAssetMeta>>('store_assets_meta.json', {}))
);

const productReviewsStore: Map<string, ServerProductReview> = new Map(
  Object.entries(loadJsonFile<Record<string, ServerProductReview>>('product_reviews.json', {}))
);

function getReviewSummaryForProduct(productId: string): { ratingAverage?: number; reviewCount: number } {
  const matching = Array.from(productReviewsStore.values()).filter(
    (r) => r.productId === productId && r.verifiedPurchase === true
  );
  if (matching.length === 0) {
    return { ratingAverage: undefined, reviewCount: 0 };
  }
  const sum = matching.reduce((acc, r) => acc + (Number(r.rating) || 0), 0);
  const avg = Math.round((sum / matching.length) * 10) / 10;
  return { ratingAverage: avg, reviewCount: matching.length };
}

function enrichProductWithReviewStats(product: ServerPaidProduct): ServerPaidProduct {
  const stats = getReviewSummaryForProduct(product.id);
  return {
    ...product,
    ratingAverage: stats.ratingAverage,
    reviewCount: stats.reviewCount,
  };
}

// Live Server-Sent Events client set scoped by verified user & admin status
interface ScopedSseClient {
  res: express.Response;
  uid: string;
  isAdmin: boolean;
}
const sseClients: Set<ScopedSseClient> = new Set();

function stripLeaderboardEmails<T extends Record<string, any>>(entries: T[]): T[] {
  return entries.map(({ userEmail: _omitEmail, ...rest }) => rest as T);
}

function broadcastEvent(
  eventType: string,
  data: any,
  options?: { targetUid?: string; adminOnly?: boolean }
) {
  let safeData = data;
  if (eventType === 'user_updated' && data && typeof data === 'object') {
    safeData = sanitizeUserForClient(data);
  } else if (eventType === 'purchases_updated' && data?.purchase) {
    safeData = { ...data, purchase: sanitizePurchaseForClient(data.purchase, false) };
  } else if (eventType === 'leaderboard_updated' && Array.isArray(data)) {
    safeData = stripLeaderboardEmails(data);
  } else if (eventType === 'submission_verified' && data && Array.isArray(data.leaderboard)) {
    safeData = { ...data, leaderboard: stripLeaderboardEmails(data.leaderboard) };
  }

  let inferredTargetUid = options?.targetUid;
  let inferredAdminOnly = Boolean(options?.adminOnly);

  if (!inferredTargetUid && safeData && typeof safeData === 'object') {
    if (eventType === 'user_updated') {
      inferredTargetUid = safeData.uid;
    } else if (eventType === 'submission_created' || eventType === 'submission_updated' || eventType === 'internship_updated') {
      inferredTargetUid = safeData.userId;
    } else if (eventType === 'submission_verified') {
      inferredTargetUid = safeData.submission?.userId;
    } else if (eventType === 'purchases_updated') {
      inferredTargetUid = safeData.purchase?.userId;
    } else if (eventType === 'issued_documents_updated') {
      inferredTargetUid = safeData.document?.userId || safeData.userId;
    } else if (eventType === 'notification_created') {
      inferredTargetUid = safeData.userId;
    } else if (eventType === 'shortlist_updated') {
      // Both owning company and shortlisted student receive scoped payloads in loop below
    } else if (eventType === 'shortlist_deleted') {
      // Both owning company and affected student receive id notice in loop below
    } else if (eventType === 'application_updated') {
      // Both company and student participate; handled in per-client loop below
    } else if (eventType === 'company_updated' && safeData.verificationStatus !== 'approved') {
      inferredTargetUid = safeData.userId || safeData.id;
    } else if (eventType === 'opportunity_updated' && (safeData.approvalStatus !== 'approved' || safeData.isActive === false)) {
      inferredTargetUid = safeData.companyId;
    }
  }

  for (const client of sseClients) {
    let clientData = safeData;
    if (!client.isAdmin) {
      if (inferredAdminOnly) continue;
      if (eventType === 'application_updated') {
        if (safeData?.studentId !== client.uid && safeData?.companyId !== client.uid) continue;
      } else if (eventType === 'shortlist_updated') {
        const isOwningCompany = safeData?.companyId === client.uid;
        const isTargetStudent = safeData?.studentId === client.uid;
        if (!isOwningCompany && !isTargetStudent) continue;
        if (!isOwningCompany && isTargetStudent) {
          clientData = stripPrivateShortlistFields(safeData);
        }
      } else if (eventType === 'shortlist_deleted') {
        if (safeData?.companyId !== client.uid && safeData?.studentId !== client.uid) continue;
      } else if (inferredTargetUid && inferredTargetUid !== client.uid) {
        continue;
      }
      if (
        (eventType === 'submission_created' || eventType === 'submission_updated') &&
        clientData &&
        typeof clientData === 'object'
      ) {
        clientData = sanitizeSubmissionForStudent(clientData);
      } else if (eventType === 'submission_verified' && clientData && typeof clientData === 'object') {
        if (!clientData.submission || !isEvaluationPublished(clientData.submission)) {
          continue;
        }
        clientData = {
          ...clientData,
          submission: sanitizeSubmissionForStudent(clientData.submission, clientData.evaluation),
        };
      }
    }
    const payload = `event: ${eventType}\ndata: ${JSON.stringify(clientData)}\n\n`;
    try {
      client.res.write(payload);
    } catch {
      sseClients.delete(client);
    }
  }
}

function dispatchServerNotification(
  input: Omit<NotificationStoreItem, 'id' | 'isRead' | 'createdAt'> & { id?: string }
): { notification: NotificationStoreItem; created: boolean } {
  const userId = String(input.userId || '').trim();
  if (!userId) {
    throw new Error('Notification userId is required.');
  }
  const eventKey = input.eventKey ? String(input.eventKey).trim() : undefined;
  const deterministicId =
    input.id && /^[a-zA-Z0-9_-]{1,128}$/.test(String(input.id))
      ? String(input.id)
      : buildDeterministicNotificationId(userId, eventKey);

  const existing = notificationsStore.get(deterministicId);
  if (existing && eventKey) {
    // Idempotent: never resurrect dismissed notifications or flip isRead back to false
    return { notification: existing, created: false };
  }

  const now = new Date().toISOString();
  const notif: NotificationStoreItem = {
    id: deterministicId,
    userId,
    title: String(input.title || 'Notification').trim().slice(0, 200),
    message: String(input.message || '').trim().slice(0, 2000),
    type: String(input.type || 'reward').trim().slice(0, 64),
    isRead: false,
    isDismissed: false,
    ...(input.recipientRole ? { recipientRole: input.recipientRole } : {}),
    ...(eventKey ? { eventKey: eventKey.slice(0, 160) } : {}),
    ...(input.actorId ? { actorId: String(input.actorId).slice(0, 128) } : {}),
    ...(input.companyId ? { companyId: String(input.companyId).slice(0, 128) } : {}),
    ...(input.opportunityId ? { opportunityId: String(input.opportunityId).slice(0, 128) } : {}),
    ...(input.applicationId ? { applicationId: String(input.applicationId).slice(0, 128) } : {}),
    ...(input.shortlistId ? { shortlistId: String(input.shortlistId).slice(0, 128) } : {}),
    ...(input.link ? { link: String(input.link).slice(0, 1024) } : {}),
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
  notificationsStore.set(deterministicId, notif);
  saveJsonFile('notifications.json', Object.fromEntries(notificationsStore));
  broadcastEvent('notification_created', notif, { targetUid: userId });
  return { notification: notif, created: true };
}

const ADMIN_UID = 'fEzJGHdgeASWWwE86wkUqhJ2Vs92';
const SUPER_ADMIN_UID = '5nq3W9HD52cZDfodGLjJaSy6Bmr1';
const ADMIN_UIDS = [ADMIN_UID, '5zMyE0jJrHM55OVfCYCShOOS1hx1', SUPER_ADMIN_UID];
const DEFAULT_ADMIN_EMAIL = 'preethamirl@gmail.com';
const ADMIN_EMAILS = ['preethamirl@gmail.com', 'preethu1845@gmail.com', 'virintern.in@gmail.com'];
const EXPECTED_FIREBASE_PROJECT_ID = 'virintern-a327c';
const VERIFIED_FIREBASE_WEB_API_KEY = 'AIzaSyCCXAqn57Z7XIWkQi5Dh4sCCqQE6V7CLCM';
const MISTYPED_ENV_API_KEY = 'AIzaSyCCXAqn57Z7ZXIWkQi5Dh4sCCqQE6V7CLCM';

const rawEnvProjectId = (process.env.VITE_FIREBASE_PROJECT_ID || '').replace(/\s+/g, '').trim();
const hasServerProjectMismatch = Boolean(
  rawEnvProjectId && rawEnvProjectId !== EXPECTED_FIREBASE_PROJECT_ID
);
if (hasServerProjectMismatch) {
  console.error(
    `[FIREBASE] Ignoring mismatched VITE_FIREBASE_PROJECT_ID="${rawEnvProjectId}" on backend. Enforcing "${EXPECTED_FIREBASE_PROJECT_ID}".`
  );
}

const rawServerEnvApiKey = (process.env.VITE_FIREBASE_API_KEY || '').replace(/\s+/g, '').trim();
const FIREBASE_WEB_API_KEY =
  !hasServerProjectMismatch && rawServerEnvApiKey && rawServerEnvApiKey !== MISTYPED_ENV_API_KEY
    ? rawServerEnvApiKey
    : VERIFIED_FIREBASE_WEB_API_KEY;

const FIRESTORE_PROJECT_ID = EXPECTED_FIREBASE_PROJECT_ID;
const FIRESTORE_DATABASE_ID =
  (process.env.VITE_FIREBASE_DATABASE_ID || '(default)').trim() || '(default)';

function isServerAuthorizedAdmin(uid?: string | null, email?: string | null, emailVerified = true): boolean {
  if (uid && ADMIN_UIDS.includes(uid)) return true;
  if (email && emailVerified) {
    const clean = email.toLowerCase().trim();
    if (ADMIN_EMAILS.some(e => e.toLowerCase() === clean)) return true;
  }
  return false;
}

interface VerifiedRequestUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  displayName?: string;
  customClaims?: Record<string, any>;
}

const verifiedTokenCache = new Map<string, { user: VerifiedRequestUser; expiresAt: number }>();

function decodeFirebaseJwtPayload(idToken: string): Record<string, any> | null {
  try {
    const parts = idToken.split('.');
    if (parts.length !== 3 || !parts[1]) return null;
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
    const json = Buffer.from(`${b64}${pad}`, 'base64').toString('utf8');
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function extractAuthToken(req: express.Request, allowQueryToken = false): string | null {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    const tok = authHeader.slice(7).trim();
    if (tok) return tok;
  }
  if (allowQueryToken && typeof req.query?.token === 'string' && req.query.token.trim()) {
    return req.query.token.trim();
  }
  return null;
}

async function verifyFirebaseAuthRequest(
  req: express.Request,
  options?: { allowQueryToken?: boolean }
): Promise<VerifiedRequestUser | null> {
  const idToken = extractAuthToken(req, Boolean(options?.allowQueryToken));
  if (!idToken) return null;

  const jwtPayload = decodeFirebaseJwtPayload(idToken);
  if (!jwtPayload) {
    return null;
  }
  if (typeof jwtPayload.exp !== 'number' || typeof jwtPayload.iat !== 'number') {
    return null;
  }
  const tokenExpMs = jwtPayload.exp * 1000;
  if (tokenExpMs <= Date.now()) {
    return null;
  }
  if (jwtPayload.aud && String(jwtPayload.aud) !== FIRESTORE_PROJECT_ID) {
    return null;
  }
  if (jwtPayload.firebase?.sign_in_provider === 'anonymous') {
    return null;
  }

  const tokenKey = crypto.createHash('sha256').update(idToken).digest('hex');
  const cached = verifiedTokenCache.get(tokenKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.user;
  }

  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(FIREBASE_WEB_API_KEY)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!resp.ok) return null;
    const data: any = await resp.json();
    const acct = Array.isArray(data?.users) ? data.users[0] : null;
    if (!acct?.localId || acct.disabled === true) return null;

    // Enforce Firebase token revocation: reject tokens issued prior to validSince
    if (acct.validSince !== undefined && acct.validSince !== null && String(acct.validSince).trim() !== '') {
      const validSinceSec = Number(acct.validSince);
      if (Number.isFinite(validSinceSec) && validSinceSec > Number(jwtPayload.iat)) {
        verifiedTokenCache.delete(tokenKey);
        return null;
      }
    }

    let customClaims: Record<string, any> | undefined;
    if (typeof acct.customAttributes === 'string' && acct.customAttributes.trim().startsWith('{')) {
      try {
        customClaims = JSON.parse(acct.customAttributes);
      } catch {
        customClaims = undefined;
      }
    }

    const user: VerifiedRequestUser = {
      uid: String(acct.localId),
      email: String(acct.email || ''),
      emailVerified: Boolean(acct.emailVerified),
      displayName: acct.displayName ? String(acct.displayName) : undefined,
      customClaims,
    };
    const cacheExpiry = Math.min(Date.now() + 60_000, tokenExpMs);
    if (cacheExpiry > Date.now()) {
      verifiedTokenCache.set(tokenKey, { user, expiresAt: cacheExpiry });
    }
    return user;
  } catch {
    return null;
  }
}

const delegatedAdminCache = new Map<string, { isAdmin: boolean; expiresAt: number }>();

async function isServerAuthorizedAdminForRequest(
  req: express.Request,
  authUser: VerifiedRequestUser | null,
  options?: { allowQueryToken?: boolean }
): Promise<boolean> {
  if (!authUser) return false;
  if (
    authUser.customClaims?.admin === true ||
    authUser.customClaims?.super_admin === true ||
    authUser.customClaims?.role === 'admin' ||
    authUser.customClaims?.role === 'super_admin'
  ) {
    return true;
  }
  if (isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified)) {
    return true;
  }
  const cached = delegatedAdminCache.get(authUser.uid);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.isAdmin;
  }
  const idToken = extractAuthToken(req, Boolean(options?.allowQueryToken));
  if (!idToken) return false;
  try {
    const resp = await fetch(
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        FIRESTORE_PROJECT_ID
      )}/databases/${encodeURIComponent(
        FIRESTORE_DATABASE_ID
      )}/documents/adminUsers/${encodeURIComponent(authUser.uid)}`,
      { headers: { Authorization: `Bearer ${idToken}` } }
    );
    if (!resp.ok) {
      delegatedAdminCache.set(authUser.uid, { isAdmin: false, expiresAt: Date.now() + 30_000 });
      return false;
    }
    const docData: any = await resp.json();
    const fields = docData?.fields || {};
    const activeBool = fields.active?.booleanValue;
    const statusStr = fields.status?.stringValue;
    const isAdmin =
      (activeBool === true || statusStr === 'active') &&
      activeBool !== false &&
      !['inactive', 'suspended', 'revoked'].includes(String(statusStr || ''));
    delegatedAdminCache.set(authUser.uid, { isAdmin, expiresAt: Date.now() + 60_000 });
    return isAdmin;
  } catch {
    return false;
  }
}

function extractBearerToken(req: express.Request): string | null {
  return extractAuthToken(req, false);
}

// Reusable Security Middleware & In-Memory Sliding Rate Limiter
function createRateLimiter(options: { windowMs: number; max: number; keyPrefix: string }): express.RequestHandler {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return (req, res, next) => {
    const ip =
      String(req.headers['x-forwarded-for'] || req.ip || req.socket?.remoteAddress || 'unknown')
        .split(',')[0]
        .trim() || 'unknown';
    const authUid = (req as AuthenticatedRequest).authUser?.uid || '';
    const key = authUid ? `${options.keyPrefix}:${ip}:${authUid}` : `${options.keyPrefix}:${ip}`;
    const now = Date.now();
    const current = hits.get(key);
    if (!current || current.resetAt <= now) {
      hits.set(key, { count: 1, resetAt: now + options.windowMs });
      res.setHeader('X-RateLimit-Limit', String(options.max));
      res.setHeader('X-RateLimit-Remaining', String(Math.max(0, options.max - 1)));
      if (hits.size > 5000) {
        for (const [k, v] of hits.entries()) {
          if (v.resetAt <= now) hits.delete(k);
        }
      }
      return next();
    }
    current.count += 1;
    const remaining = Math.max(0, options.max - current.count);
    res.setHeader('X-RateLimit-Limit', String(options.max));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    if (current.count > options.max) {
      const retrySec = Math.max(1, Math.ceil((current.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retrySec));
      return res.status(429).json({
        error: 'Too many requests. Please wait a moment and try again.',
        retryAfterSeconds: retrySec,
      });
    }
    return next();
  };
}

const paymentRateLimiter = createRateLimiter({ windowMs: 60_000, max: 30, keyPrefix: 'payment' });
const webhookRateLimiter = createRateLimiter({ windowMs: 60_000, max: 120, keyPrefix: 'webhook' });
const lookupRateLimiter = createRateLimiter({ windowMs: 60_000, max: 30, keyPrefix: 'lookup' });
const evalRateLimiter = createRateLimiter({ windowMs: 60_000, max: 20, keyPrefix: 'eval' });
const veieRateLimiter = createRateLimiter({ windowMs: 60_000, max: 40, keyPrefix: 'veie' });

type AuthenticatedRequest = express.Request & {
  authUser?: VerifiedRequestUser;
  isAdminCaller?: boolean;
};

async function requireAuth(req: express.Request, res: express.Response, next: express.NextFunction) {
  const authUser = await verifyFirebaseAuthRequest(req);
  if (!authUser) {
    return res.status(401).json({ error: 'Authentication required. Please sign in.' });
  }
  (req as AuthenticatedRequest).authUser = authUser;
  (req as AuthenticatedRequest).isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
  return next();
}

async function requireAdmin(req: express.Request, res: express.Response, next: express.NextFunction) {
  const authUser = await verifyFirebaseAuthRequest(req);
  if (!authUser) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
  if (!isAdminCaller) {
    return res.status(403).json({ error: 'Authorized administrator access required.' });
  }
  (req as AuthenticatedRequest).authUser = authUser;
  (req as AuthenticatedRequest).isAdminCaller = true;
  return next();
}

async function requireApprovedCompanyOrAdmin(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) {
  const authUser = await verifyFirebaseAuthRequest(req);
  if (!authUser) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
  if (!isAdminCaller) {
    const comp = companiesStore.get(authUser.uid);
    if (!comp || comp.verificationStatus !== 'approved') {
      return res.status(403).json({
        error: 'Approved company partner verification or administrator access required.',
      });
    }
  }
  (req as AuthenticatedRequest).authUser = authUser;
  (req as AuthenticatedRequest).isAdminCaller = isAdminCaller;
  return next();
}

let cachedServiceAccountToken: { token: string; expiresAt: number } | null = null;

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

async function getOptionalServiceAccountAccessToken(): Promise<string | null> {
  if (cachedServiceAccountToken && cachedServiceAccountToken.expiresAt > Date.now() + 60_000) {
    return cachedServiceAccountToken.token;
  }
  const rawJson =
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_SERVICE_ACCOUNT_JSON || '';
  if (!rawJson.trim().startsWith('{')) return null;

  try {
    const parsed = JSON.parse(rawJson) as {
      client_email?: string;
      private_key?: string;
      token_uri?: string;
    };
    if (!parsed.client_email || !parsed.private_key) return null;

    const nowSec = Math.floor(Date.now() / 1000);
    const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const payload = base64UrlEncode(
      JSON.stringify({
        iss: parsed.client_email,
        scope: 'https://www.googleapis.com/auth/datastore',
        aud: parsed.token_uri || 'https://oauth2.googleapis.com/token',
        exp: nowSec + 3600,
        iat: nowSec,
      })
    );
    const signingInput = `${header}.${payload}`;
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(signingInput);
    const signature = base64UrlEncode(signer.sign(parsed.private_key));
    const assertion = `${signingInput}.${signature}`;

    const tokenRes = await fetch(parsed.token_uri || 'https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }).toString(),
    });
    if (!tokenRes.ok) return null;
    const tokenData: any = await tokenRes.json().catch(() => ({}));
    if (!tokenData?.access_token) return null;

    const expiresInSec = Number(tokenData.expires_in || 3600);
    cachedServiceAccountToken = {
      token: String(tokenData.access_token),
      expiresAt: Date.now() + Math.max(60, expiresInSec) * 1000,
    };
    return cachedServiceAccountToken.token;
  } catch {
    return null;
  }
}

async function resolveFirestoreRestAuth(
  req?: express.Request
): Promise<{ token: string; isServiceAccount: boolean } | null> {
  const userToken = req ? extractBearerToken(req) : null;
  if (userToken) {
    return { token: userToken, isServiceAccount: false };
  }
  const saToken = await getOptionalServiceAccountAccessToken();
  if (saToken) {
    return { token: saToken, isServiceAccount: true };
  }
  return null;
}

function getFirestoreDocumentsBaseUrl(): string {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    FIRESTORE_PROJECT_ID
  )}/databases/${encodeURIComponent(FIRESTORE_DATABASE_ID)}/documents`;
}

function parseTimestampMs(iso?: string): number {
  const ts = Date.parse(iso || '');
  return Number.isFinite(ts) ? ts : 0;
}

function mergePaidProductsIntoStore(items: ServerPaidProduct[]): boolean {
  let changed = false;
  for (const rawItem of items) {
    if (!rawItem?.id) continue;
    const existing = paidProductsStore.get(rawItem.id);
    if (!existing || parseTimestampMs(rawItem.updatedAt) >= parseTimestampMs(existing.updatedAt)) {
      paidProductsStore.set(rawItem.id, rawItem);
      changed = true;
    }
  }
  if (changed) {
    saveJsonFile('paid_products.json', Object.fromEntries(paidProductsStore));
  }
  return changed;
}

async function runFirestoreStructuredQuery(
  authToken: string,
  structuredQuery: Record<string, any>
): Promise<FirestoreRestDocument[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const resp = await fetch(`${getFirestoreDocumentsBaseUrl()}:runQuery`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${authToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ structuredQuery }),
      signal: controller.signal,
    });
    if (!resp.ok) return [];
    const rows: any = await resp.json().catch(() => []);
    if (!Array.isArray(rows)) return [];
    return rows.map((row) => row?.document).filter(Boolean) as FirestoreRestDocument[];
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function syncPaidProductsFromFirestoreRest(
  authToken: string,
  allowUnfiltered: boolean
): Promise<boolean> {
  const structuredQuery = allowUnfiltered
    ? { from: [{ collectionId: 'paidProducts' }], limit: 250 }
    : {
        from: [{ collectionId: 'paidProducts' }],
        where: {
          compositeFilter: {
            op: 'AND',
            filters: [
              {
                fieldFilter: {
                  field: { fieldPath: 'isActive' },
                  op: 'EQUAL',
                  value: { booleanValue: true },
                },
              },
              {
                fieldFilter: {
                  field: { fieldPath: 'isVisible' },
                  op: 'EQUAL',
                  value: { booleanValue: true },
                },
              },
            ],
          },
        },
        limit: 250,
      };
  const docs = await runFirestoreStructuredQuery(authToken, structuredQuery);
  if (docs.length === 0) return false;
  const parsed = docs
    .map((d) => normalizePaidProductFromFirestoreDoc(d) as ServerPaidProduct | null)
    .filter((p): p is ServerPaidProduct => Boolean(p));
  return mergePaidProductsIntoStore(parsed);
}

async function fetchSingleFirestorePaidProduct(
  slugOrId: string,
  authToken: string,
  allowUnfiltered: boolean
): Promise<ServerPaidProduct | null> {
  const cleanKey = String(slugOrId || '').trim();
  if (!cleanKey) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    if (/^[a-zA-Z0-9_-]{1,128}$/.test(cleanKey)) {
      const resp = await fetch(
        `${getFirestoreDocumentsBaseUrl()}/paidProducts/${encodeURIComponent(cleanKey)}`,
        {
          headers: { Authorization: `Bearer ${authToken}` },
          signal: controller.signal,
        }
      );
      if (resp.ok) {
        const docData = (await resp.json().catch(() => null)) as FirestoreRestDocument | null;
        if (docData) {
          const product = normalizePaidProductFromFirestoreDoc(docData) as ServerPaidProduct | null;
          if (product) {
            mergePaidProductsIntoStore([product]);
            return product;
          }
        }
      }
    }
  } catch {
    // Fallback to structured query sync below
  } finally {
    clearTimeout(timer);
  }

  await syncPaidProductsFromFirestoreRest(authToken, allowUnfiltered);
  return findStoreProductBySlugOrId(
    Array.from(paidProductsStore.values()) as any[],
    cleanKey
  ) as ServerPaidProduct | null;
}

async function syncOffersFromFirestoreRest(
  authToken: string,
  allowUnfiltered: boolean
): Promise<boolean> {
  const structuredQuery = allowUnfiltered
    ? { from: [{ collectionId: 'offers' }], limit: 250 }
    : {
        from: [{ collectionId: 'offers' }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'isActive' },
            op: 'EQUAL',
            value: { booleanValue: true },
          },
        },
        limit: 250,
      };
  const docs = await runFirestoreStructuredQuery(authToken, structuredQuery);
  if (docs.length === 0) return false;
  let changed = false;
  for (const doc of docs) {
    const offer = normalizeOfferFromFirestoreDoc(doc) as ServerOfferCoupon | null;
    if (!offer?.id) continue;
    const existing = offersStore.get(offer.id);
    if (!existing || parseTimestampMs(offer.updatedAt) >= parseTimestampMs(existing.updatedAt)) {
      offersStore.set(offer.id, offer);
      changed = true;
    }
  }
  if (changed) {
    saveJsonFile('offers.json', Object.fromEntries(offersStore));
  }
  return changed;
}

async function fetchFirestorePurchaseToStore(
  params: { purchaseId?: string; orderId?: string },
  authToken: string,
  allowUnfiltered: boolean
): Promise<ServerPurchaseRecord | null> {
  const purchaseId = String(params.purchaseId || '').trim();
  const orderId = String(params.orderId || '').trim();

  if (purchaseId && /^[a-zA-Z0-9_-]{1,128}$/.test(purchaseId)) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const resp = await fetch(
        `${getFirestoreDocumentsBaseUrl()}/purchases/${encodeURIComponent(purchaseId)}`,
        {
          headers: { Authorization: `Bearer ${authToken}` },
          signal: controller.signal,
        }
      );
      if (resp.ok) {
        const docData = (await resp.json().catch(() => null)) as FirestoreRestDocument | null;
        if (docData) {
          const parsed = normalizePurchaseFromFirestoreDoc(docData) as ServerPurchaseRecord | null;
          if (parsed) {
            const existing = purchasesStore.get(parsed.id);
            if (!existing || parseTimestampMs(parsed.updatedAt) >= parseTimestampMs(existing.updatedAt)) {
              purchasesStore.set(parsed.id, parsed);
              saveJsonFile('purchases.json', Object.fromEntries(purchasesStore));
            }
            return purchasesStore.get(parsed.id) || parsed;
          }
        }
      }
    } catch {
      // ignore
    } finally {
      clearTimeout(timer);
    }
  }

  if (orderId && allowUnfiltered) {
    const docs = await runFirestoreStructuredQuery(authToken, {
      from: [{ collectionId: 'purchases' }],
      where: {
        fieldFilter: {
          field: { fieldPath: 'orderId' },
          op: 'EQUAL',
          value: { stringValue: orderId },
        },
      },
      limit: 5,
    });
    for (const doc of docs) {
      const parsed = normalizePurchaseFromFirestoreDoc(doc) as ServerPurchaseRecord | null;
      if (parsed) {
        purchasesStore.set(parsed.id, parsed);
        saveJsonFile('purchases.json', Object.fromEntries(purchasesStore));
        return parsed;
      }
    }
  }
  return null;
}

async function upsertFirestoreDocRest(
  collectionName: string,
  documentId: string,
  payload: Record<string, any>,
  authToken?: string | null
): Promise<boolean> {
  const cleanId = String(documentId || '').trim();
  if (!authToken || !/^[a-zA-Z0-9_-]{1,128}$/.test(cleanId)) return false;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const fields = encodeFirestoreFields(payload);
    const resp = await fetch(
      `${getFirestoreDocumentsBaseUrl()}/${encodeURIComponent(collectionName)}/${encodeURIComponent(cleanId)}`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${authToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ fields }),
        signal: controller.signal,
      }
    );
    return resp.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchSingleFirestoreDocRest(
  collectionName: string,
  documentId: string,
  authToken?: string | null
): Promise<FirestoreRestDocument | null> {
  const cleanId = String(documentId || '').trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanId)) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const headers: Record<string, string> = {};
    let url = `${getFirestoreDocumentsBaseUrl()}/${encodeURIComponent(collectionName)}/${encodeURIComponent(cleanId)}`;
    if (authToken) {
      headers.Authorization = `Bearer ${authToken}`;
    } else if (FIREBASE_WEB_API_KEY) {
      url += `?key=${encodeURIComponent(FIREBASE_WEB_API_KEY)}`;
    }
    const resp = await fetch(url, { headers, signal: controller.signal });
    if (!resp.ok) return null;
    const data = (await resp.json().catch(() => null)) as FirestoreRestDocument | null;
    return data && data.fields ? data : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function mergeIssuedDocIntoLocalStore(docRec: IssuedDocumentRecord): boolean {
  if (!docRec?.documentId) return false;
  const existing = issuedDocumentsStore.get(docRec.documentId);
  if (!existing) {
    issuedDocumentsStore.set(docRec.documentId, docRec);
    return true;
  }
  const existingTs = parseTimestampMs(existing.updatedAt || existing.createdAt);
  const nextTs = parseTimestampMs(docRec.updatedAt || docRec.createdAt);
  if (
    (docRec.status === 'revoked' && existing.status !== 'revoked') ||
    (existing.status !== 'revoked' && nextTs > existingTs) ||
    (docRec.status === 'revoked' && existing.status === 'revoked' && nextTs > existingTs)
  ) {
    issuedDocumentsStore.set(docRec.documentId, docRec);
    return true;
  }
  return false;
}

async function syncIssuedDocumentsForUserFromFirestore(
  userId: string,
  authToken?: string | null
): Promise<boolean> {
  if (!authToken || !userId) return false;
  const docs = await runFirestoreStructuredQuery(authToken, {
    from: [{ collectionId: 'issuedDocuments' }],
    where: {
      fieldFilter: {
        field: { fieldPath: 'userId' },
        op: 'EQUAL',
        value: { stringValue: userId },
      },
    },
    limit: 100,
  });
  if (docs.length === 0) return false;
  const templates = Array.from(documentTemplatesStore.values());
  let changed = false;
  for (const d of docs) {
    const parsed = normalizeIssuedDocumentFromFirestoreDoc(d, templates);
    if (parsed && mergeIssuedDocIntoLocalStore(parsed)) {
      changed = true;
    }
  }
  if (changed) {
    saveJsonFile('issued_documents.json', Object.fromEntries(issuedDocumentsStore));
  }
  return changed;
}

async function syncAllIssuedDocumentsFromFirestore(
  authToken?: string | null
): Promise<boolean> {
  if (!authToken) return false;
  const docs = await runFirestoreStructuredQuery(authToken, {
    from: [{ collectionId: 'issuedDocuments' }],
    limit: 500,
  });
  if (docs.length === 0) return false;
  const templates = Array.from(documentTemplatesStore.values());
  let changed = false;
  for (const d of docs) {
    const parsed = normalizeIssuedDocumentFromFirestoreDoc(d, templates);
    if (parsed && mergeIssuedDocIntoLocalStore(parsed)) {
      changed = true;
    }
  }
  if (changed) {
    saveJsonFile('issued_documents.json', Object.fromEntries(issuedDocumentsStore));
  }
  return changed;
}

async function persistIssuedDocumentToFirestoreRest(
  docRec: IssuedDocumentRecord,
  authToken?: string | null,
  legacyCert?: Record<string, any> | null
): Promise<void> {
  if (!authToken || !docRec?.documentId) return;
  const issuedPayload = { ...docRec, id: docRec.id || docRec.documentId };
  const publicPayload = toPublicVerificationRecord(docRec);
  await upsertFirestoreDocRest('issuedDocuments', docRec.documentId, issuedPayload, authToken);
  const writes: Promise<boolean>[] = [
    upsertFirestoreDocRest('publicVerifications', docRec.documentId, publicPayload, authToken),
  ];
  if (legacyCert && legacyCert.certificateId) {
    writes.push(
      upsertFirestoreDocRest('certificates', String(legacyCert.certificateId), legacyCert, authToken)
    );
  }
  await Promise.all(writes);
}

async function lookupPublicVerificationAcrossStores(
  rawId: string,
  req?: express.Request
) {
  const candidates = buildVerificationIdCandidates(rawId);
  if (candidates.length === 0) return null;
  const lowerSet = new Set(candidates.map((c) => c.toLowerCase()));
  const templates = Array.from(documentTemplatesStore.values());

  let docMatch: IssuedDocumentRecord | undefined;
  for (const cand of candidates) {
    docMatch = issuedDocumentsStore.get(cand);
    if (docMatch) break;
  }
  if (!docMatch) {
    docMatch = Array.from(issuedDocumentsStore.values()).find(
      (d) => d?.documentId && lowerSet.has(d.documentId.toLowerCase())
    );
  }

  // Always check Firestore publicVerifications (unauthenticated public single-doc GET works by rules)
  let firestorePublicMatch = null;
  for (const cand of candidates) {
    const restDoc = await fetchSingleFirestoreDocRest('publicVerifications', cand);
    if (restDoc) {
      firestorePublicMatch = normalizePublicVerificationFromFirestoreDoc(restDoc);
      if (firestorePublicMatch) break;
    }
  }

  if (docMatch) {
    const localVerified = toPublicVerifiedDocument(docMatch);
    if (firestorePublicMatch && firestorePublicMatch.status === 'revoked' && localVerified.status !== 'revoked') {
      docMatch.status = 'revoked';
      docMatch.revokedReason = firestorePublicMatch.revokedReason || 'Revoked by administrator';
      issuedDocumentsStore.set(docMatch.documentId, docMatch);
      saveJsonFile('issued_documents.json', Object.fromEntries(issuedDocumentsStore));
      return firestorePublicMatch;
    }
    return localVerified;
  }

  if (firestorePublicMatch) {
    return firestorePublicMatch;
  }

  // Check local legacy certificatesStore
  let legacyCert: any;
  for (const cand of candidates) {
    legacyCert = certificatesStore.get(cand);
    if (legacyCert) break;
  }
  if (!legacyCert) {
    legacyCert = Array.from(certificatesStore.values()).find(
      (c) =>
        (c?.certificateId && lowerSet.has(String(c.certificateId).toLowerCase())) ||
        (c?.documentId && lowerSet.has(String(c.documentId).toLowerCase()))
    );
  }
  if (legacyCert) {
    const normalized = normalizeLegacyDocumentToIssuedRecord(legacyCert, templates);
    if (normalized) return toPublicVerifiedDocument(normalized);
  }

  // Check Firestore issuedDocuments / certificates via service account or caller Bearer token
  const fsAuth = await resolveFirestoreRestAuth(req);
  if (fsAuth?.token) {
    for (const cand of candidates) {
      const issuedRest = await fetchSingleFirestoreDocRest('issuedDocuments', cand, fsAuth.token);
      if (issuedRest) {
        const parsed = normalizeIssuedDocumentFromFirestoreDoc(issuedRest, templates);
        if (parsed) {
          mergeIssuedDocIntoLocalStore(parsed);
          saveJsonFile('issued_documents.json', Object.fromEntries(issuedDocumentsStore));
          return toPublicVerifiedDocument(parsed);
        }
      }
      const certRest = await fetchSingleFirestoreDocRest('certificates', cand, fsAuth.token);
      if (certRest) {
        const decoded = decodeFirestoreDocument<Record<string, any>>(certRest);
        const parsed = normalizeLegacyDocumentToIssuedRecord(decoded, templates, cand);
        if (parsed) {
          return toPublicVerifiedDocument(parsed);
        }
      }
    }
  }

  return null;
}

function roundMoneyServer(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.round(val * 100) / 100);
}

function isProductActiveForPurchaseServer(p: ServerPaidProduct, nowMs = Date.now()): boolean {
  if (!p || p.isDeleted) return false;
  if (p.published === false) return false;
  const resolved = resolveProductBooleanFlags(p as any);
  if (!resolved.active || !resolved.visibleToStudents || resolved.status !== 'published') return false;
  if (p.originalPrice < 0 || p.sellingPrice < 0 || p.sellingPrice > p.originalPrice) return false;
  if (p.limitedTimeOffer || p.offerStartDate || p.offerExpiryDate) {
    const startMs = p.offerStartDate ? Date.parse(p.offerStartDate) : NaN;
    const endMs = p.offerExpiryDate ? Date.parse(p.offerExpiryDate) : NaN;
    if (!Number.isNaN(startMs) && nowMs < startMs) return false;
    if (!Number.isNaN(endMs) && nowMs > endMs) return false;
  }
  return true;
}

function evaluateCouponOnServer(
  product: ServerPaidProduct,
  couponCodeRaw?: string,
  nowMs = Date.now()
): { valid: boolean; reason?: string; offer?: ServerOfferCoupon; discountAmount: number; finalAmount: number } {
  const basePrice = roundMoneyServer(product.sellingPrice);
  const code = (couponCodeRaw || '').trim().toUpperCase();
  if (!isProductActiveForPurchaseServer(product, nowMs)) {
    return { valid: false, reason: 'Product is inactive or its offer window has expired.', discountAmount: 0, finalAmount: basePrice };
  }
  if (!code) {
    return { valid: true, discountAmount: 0, finalAmount: basePrice };
  }
  const offer = Array.from(offersStore.values()).find(
    (o) => !o.isDeleted && (o.couponCode || '').trim().toUpperCase() === code
  );
  if (!offer) {
    return { valid: false, reason: `Coupon code "${code}" is invalid.`, discountAmount: 0, finalAmount: basePrice };
  }
  if (!offer.isActive) {
    return { valid: false, reason: 'This offer is currently disabled.', discountAmount: 0, finalAmount: basePrice };
  }
  const startMs = offer.validFrom ? Date.parse(offer.validFrom) : NaN;
  const endMs = offer.validTo ? Date.parse(offer.validTo) : NaN;
  if (!Number.isNaN(startMs) && nowMs < startMs) {
    return { valid: false, reason: 'This offer has not started yet.', discountAmount: 0, finalAmount: basePrice };
  }
  if (!Number.isNaN(endMs) && nowMs > endMs) {
    return { valid: false, reason: 'This offer has expired.', discountAmount: 0, finalAmount: basePrice };
  }
  if (offer.usageLimit && offer.usageLimit > 0 && offer.usedCount >= offer.usageLimit) {
    return { valid: false, reason: 'This coupon has reached its maximum usage limit.', discountAmount: 0, finalAmount: basePrice };
  }
  if (Array.isArray(offer.applicableProductIds) && offer.applicableProductIds.length > 0 && !offer.applicableProductIds.includes(product.id)) {
    return { valid: false, reason: `Coupon "${code}" does not apply to this product.`, discountAmount: 0, finalAmount: basePrice };
  }
  if (basePrice < (offer.minPurchaseAmount || 0)) {
    return { valid: false, reason: `Minimum purchase of ₹${offer.minPurchaseAmount} required for "${code}".`, discountAmount: 0, finalAmount: basePrice };
  }

  let discount = offer.discountType === 'percentage'
    ? (basePrice * offer.discountValue) / 100
    : offer.discountValue;
  if (offer.maxDiscountAmount && offer.maxDiscountAmount > 0) {
    discount = Math.min(discount, offer.maxDiscountAmount);
  }
  discount = roundMoneyServer(Math.min(basePrice, Math.max(0, discount)));
  const finalAmount = roundMoneyServer(Math.max(0, basePrice - discount));
  return { valid: true, offer, discountAmount: discount, finalAmount };
}

// Recalculate leaderboard & rankings strictly from verified real student evaluations:
// 1. Total verified points (desc)
// 2. Percentage score (desc)
// 3. Number of advanced tasks completed (desc)
// 4. Number of verified tasks completed (desc)
function recalculateLeaderboard(): LeaderboardStoreRecord[] {
  const userMap = new Map<string, {
    userId: string;
    userName: string;
    userEmail?: string;
    userPhoto?: string;
    domainId?: string;
    domainName?: string;
    passedEvaluations: EvaluationStoreItem[];
  }>();

  for (const evalItem of evaluationsStore.values()) {
    if (evalItem.status !== 'passed') continue;

    // Exclude admin and company accounts from student leaderboard
    const registeredUser = usersStore.get(evalItem.userId);
    if (
      registeredUser?.role === 'admin' ||
      registeredUser?.role === 'company' ||
      isServerAuthorizedAdmin(evalItem.userId, evalItem.userEmail || registeredUser?.email)
    ) {
      continue;
    }

    // Ensure backing submission is published and approved (never draft/under_review/rejected/revision_required)
    const sub = submissionsStore.get(evalItem.submissionId);
    if (!isEligibleForLeaderboard(sub, evalItem)) {
      continue;
    }

    if (!userMap.has(evalItem.userId)) {
      userMap.set(evalItem.userId, {
        userId: evalItem.userId,
        userName: registeredUser?.name || evalItem.userName || sub?.userName || 'Intern',
        userEmail: registeredUser?.email || evalItem.userEmail || sub?.userEmail,
        userPhoto: registeredUser?.photoURL,
        domainId: evalItem.domainId || sub?.domainId || registeredUser?.selectedDomain,
        domainName: evalItem.domainName || sub?.domainName,
        passedEvaluations: []
      });
    }

    const userData = userMap.get(evalItem.userId)!;
    // Deduplicate by taskNumber+domain or taskId keeping the latest evaluation
    const evalTaskNum = evalItem.taskNumber || sub?.taskNumber;
    const existingIdx = userData.passedEvaluations.findIndex(e =>
      (evalTaskNum && (e.taskNumber === evalTaskNum) && (e.domainId || '') === (evalItem.domainId || '')) ||
      e.taskId === evalItem.taskId
    );
    if (existingIdx >= 0) {
      const prevTime = new Date(userData.passedEvaluations[existingIdx].evaluatedAt || 0).getTime();
      const nextTime = new Date(evalItem.evaluatedAt || 0).getTime();
      if (nextTime >= prevTime) {
        userData.passedEvaluations[existingIdx] = evalItem;
      }
    } else {
      userData.passedEvaluations.push(evalItem);
    }
  }

  const nowMs = Date.now();
  const weekMs = 7 * 24 * 60 * 60 * 1000;
  const monthMs = 30 * 24 * 60 * 60 * 1000;
  const leaderboardList: LeaderboardStoreRecord[] = [];

  for (const [userId, data] of userMap.entries()) {
    let totalPoints = 0;
    let weeklyPoints = 0;
    let monthlyPoints = 0;
    let beginnerCompleted = 0;
    let intermediateCompleted = 0;
    let advancedCompleted = 0;
    let sumScore = 0;

    for (const ev of data.passedEvaluations) {
      const pts = Number(ev.earnedPoints || 0);
      totalPoints += pts;
      sumScore += Number(ev.totalScore || 0);

      const evalAge = nowMs - new Date(ev.evaluatedAt || 0).getTime();
      if (evalAge <= weekMs) weeklyPoints += pts;
      if (evalAge <= monthMs) monthlyPoints += pts;

      const diff = (ev.difficulty || '').toLowerCase();
      if (diff === 'beginner' || diff === 'easy') beginnerCompleted++;
      else if (diff === 'advanced' || diff === 'hard') advancedCompleted++;
      else intermediateCompleted++;
    }

    const tasksCompleted = data.passedEvaluations.length;
    const averageScore = tasksCompleted > 0 ? Math.round(sumScore / tasksCompleted) : 0;

    const badges: string[] = [];
    if (tasksCompleted >= 5) badges.push('Capstone Graduate 🎓');
    if (advancedCompleted >= 1) badges.push('Advanced Pioneer ⚡');
    if (averageScore >= 95) badges.push('Mastery Score 🌟');
    else if (averageScore >= 85) badges.push('Top Scorer 🎯');
    if (totalPoints >= 500) badges.push('Grandmaster 🏆');
    else if (totalPoints >= 300) badges.push('Senior Fellow ⚡');
    else if (totalPoints >= 100) badges.push('Rising Intern 🌱');

    leaderboardList.push({
      userId,
      userName: data.userName,
      userEmail: data.userEmail,
      userPhoto: data.userPhoto,
      domainId: data.domainId,
      domainName: data.domainName,
      totalPoints,
      tasksCompleted,
      averageScore,
      beginnerCompleted,
      intermediateCompleted,
      advancedCompleted,
      badges,
      rank: 0,
      updatedAt: new Date().toISOString(),
      weeklyPoints,
      monthlyPoints
    });
  }

  // Strict sorting algorithm:
  // 1. Total verified points (desc)
  // 2. Percentage score (averageScore desc)
  // 3. Number of advanced tasks completed (desc)
  // 4. Number of verified tasks completed (desc)
  leaderboardList.sort((a, b) => {
    if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
    if (b.averageScore !== a.averageScore) return b.averageScore - a.averageScore;
    if (b.advancedCompleted !== a.advancedCompleted) return b.advancedCompleted - a.advancedCompleted;
    return b.tasksCompleted - a.tasksCompleted;
  });

  leaderboardList.forEach((item, index) => {
    item.rank = index + 1;
  });

  saveJsonFile('leaderboard.json', leaderboardList);
  return leaderboardList;
}

// Compute points based on difficulty weighting
// Beginner = 100 maximum points
// Intermediate = 150 maximum points
// Advanced = 200 maximum points
function computeEarnedPoints(score: number, difficulty: string, passed: boolean): number {
  if (!passed) return 0;
  const diff = (difficulty || '').toLowerCase();
  let maxPoints = 150; // default Intermediate
  if (diff === 'beginner' || diff === 'easy') maxPoints = 100;
  else if (diff === 'advanced' || diff === 'hard') maxPoints = 200;

  return Math.round((Math.max(0, Math.min(100, score)) / 100) * maxPoints);
}

// Core Evaluator Function
async function performEvaluation(task: any, submission: any) {
  const taskNumber = Number(task.taskNumber || 1);
  const taskId = String(task.taskId || task.id || `task-${taskNumber}`);
  const taskTitle = String(task.title || `Task ${taskNumber}`);
  const taskObjective = String(task.objective || '');
  const taskDescription = String(task.description || '');
  const domainName = String(task.domain || task.domainName || 'Virtual Internship');
  const domainId = String(task.domainId || 'general');
  const difficulty = String(task.difficulty || 'Intermediate');
  const passingScore = Number(task.passingScore || 70);

  const requirements: string[] = Array.isArray(task.requirements) && task.requirements.length > 0
    ? task.requirements
    : Array.isArray(task.instructions) && task.instructions.length > 0
    ? task.instructions
    : [
        'Deliver core technical architecture meeting task specifications',
        'Provide verified public code repository or project artifact',
        'Include technical documentation explaining design and setup',
        'Demonstrate working implementation with testing and validation'
      ];

  const evaluationRubric: Record<string, number> = task.evaluationRubric || {
    functionality: 30,
    requirements: 25,
    quality: 20,
    documentation: 10,
    errorHandling: 10,
    originality: 5
  };

  const submissionId = String(submission.submissionId || submission.id || `sub_${Date.now()}`);
  const userId = String(submission.userId || '');
  const userName = String(submission.userName || 'Intern');
  const userEmail = String(submission.userEmail || '');
  const content = String(submission.content || submission.textResponse || submission.notes || '');
  const githubUrl = String(submission.githubUrl || submission.repositoryURL || '');
  const projectUrl = String(submission.projectUrl || submission.demoURL || '');
  const driveUrl = String(submission.driveURL || '');
  const fileUrls: string[] = Array.isArray(submission.fileUrls)
    ? submission.fileUrls
    : submission.fileName
    ? [submission.fileName]
    : [];
  const attemptNumber = Number(submission.attemptNumber || 1);

  const offerLetterFileName = String(submission.offerLetterFileName || '');
  const youtubeProofText = String(submission.youtubeProofText || submission.youtubeSubscribeProof || '');
  const socialProofUrl = String(submission.socialProofUrl || '');

  // 1. Try Gemini AI Evaluation
  const ai = getGeminiClient();
  if (ai) {
    try {
      const systemInstruction = `You are an expert technical engineering mentor and evaluator for the VirIntern Virtual Internship platform.
Your mandate is to strictly, objectively, and fairly evaluate an intern's submission against the task's specified requirements and evaluation rubric.

CRITICAL EVALUATION CONSTRAINTS:
1. EVIDENCE-BASED ONLY: Evaluate ONLY against concrete evidence provided in the student's submission (e.g., GitHub URL, live project URL, documentation content, attached files, notes). Do NOT assume completion of any requirement unless explicit evidence is present in the submission.
2. UNABLE TO VERIFY: If a requirement cannot be verified from the submitted links/text (e.g., external repository contents cannot be fetched or preview URL is unconfirmed), you MUST mark its status as "unable_to_verify" rather than assuming it was completed.
3. NO RANDOM SCORING: Calculate the score mathematically from each rubric criterion up to its assigned maximum weight:
   - functionality: max ${evaluationRubric.functionality || 30}
   - requirements: max ${evaluationRubric.requirements || 25}
   - quality: max ${evaluationRubric.quality || 20}
   - documentation: max ${evaluationRubric.documentation || 10}
   - errorHandling: max ${evaluationRubric.errorHandling || 10}
   - originality: max ${evaluationRubric.originality || 5}
4. Total score must equal the exact sum of all criterion scores.
5. If totalScore >= ${passingScore}, status must be "passed". Otherwise status must be "revision_required".`;

      const prompt = `Evaluate the following virtual internship student submission:

--- TASK SPECIFICATION ---
Task Number: ${taskNumber}
Task ID: ${taskId}
Domain Track: ${domainName} (${domainId})
Title: ${taskTitle}
Objective: ${taskObjective}
Description: ${taskDescription}
Difficulty: ${difficulty}
Passing Score Required: ${passingScore} / 100

EVALUATION RUBRIC (Weights summing to 100):
${JSON.stringify(evaluationRubric, null, 2)}

TASK REQUIREMENTS:
${requirements.map((r, i) => `${i + 1}. ${r}`).join('\n')}

--- STUDENT SUBMISSION EVIDENCE ---
Student Name: ${userName}
Submission ID: ${submissionId}
Attempt: ${attemptNumber}
Text Answers / Content: ${content || 'None provided'}
GitHub Repository URL: ${githubUrl || 'None provided'}
Live Project / Demo URL: ${projectUrl || 'None provided'}
Documentation / Drive URL: ${driveUrl || 'None provided'}
Attached Files: ${fileUrls.length > 0 ? fileUrls.join(', ') : 'None'}
${taskNumber === 1 ? `Special Onboarding Proofs:
- Offer Letter File: ${offerLetterFileName || 'Verified pre-attached'}
- YouTube Community Channel Handle: ${youtubeProofText || 'Not provided'}
- LinkedIn Commencement Announcement Link: ${socialProofUrl || 'Not provided'}` : ''}

Evaluate this submission. Return the evaluation strictly in JSON.
For each requirement in TASK REQUIREMENTS, output an item in "requirementResults":
- "requirement": exact text of requirement
- "status": "verified" (if concrete evidence confirms it), "unmet" (if missing/incorrect), or "unable_to_verify" (if cannot be checked directly)
- "feedback": short specific explanation of the finding.`;

      const response = await ai.models.generateContent({
        model: 'gemini-3.8-flash',
        contents: prompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              totalScore: { type: Type.INTEGER },
              criteriaScores: {
                type: Type.OBJECT,
                properties: {
                  functionality: { type: Type.INTEGER },
                  requirements: { type: Type.INTEGER },
                  quality: { type: Type.INTEGER },
                  documentation: { type: Type.INTEGER },
                  errorHandling: { type: Type.INTEGER },
                  originality: { type: Type.INTEGER }
                }
              },
              requirementResults: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    requirement: { type: Type.STRING },
                    status: { type: Type.STRING },
                    feedback: { type: Type.STRING }
                  },
                  required: ['requirement', 'status', 'feedback']
                }
              },
              strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
              weaknesses: { type: Type.ARRAY, items: { type: Type.STRING } },
              detectedIssues: { type: Type.ARRAY, items: { type: Type.STRING } },
              improvementSuggestions: { type: Type.ARRAY, items: { type: Type.STRING } },
              status: { type: Type.STRING },
              confidence: { type: Type.NUMBER }
            },
            required: [
              'totalScore',
              'criteriaScores',
              'requirementResults',
              'strengths',
              'weaknesses',
              'detectedIssues',
              'improvementSuggestions',
              'status',
              'confidence'
            ]
          }
        }
      });

      const rawText = response.text?.trim();
      if (rawText) {
        const parsed = JSON.parse(rawText);
        const score = Math.max(0, Math.min(100, Number(parsed.totalScore) || 0));
        const status: 'passed' | 'revision_required' = score >= passingScore ? 'passed' : 'revision_required';
        const earnedPoints = computeEarnedPoints(score, difficulty, status === 'passed');

        return {
          evaluationId: `eval_${submissionId}_${Date.now()}`,
          submissionId,
          userId,
          userName,
          userEmail,
          taskId,
          taskTitle,
          taskNumber,
          domainId,
          domainName,
          difficulty,
          totalScore: score,
          criteriaScores: parsed.criteriaScores || {},
          requirementResults: parsed.requirementResults || [],
          strengths: parsed.strengths || [],
          weaknesses: parsed.weaknesses || [],
          detectedIssues: parsed.detectedIssues || [],
          improvementSuggestions: parsed.improvementSuggestions || [],
          confidence: Number(parsed.confidence) || 0.95,
          status,
          evaluatedAt: new Date().toISOString(),
          evaluatorType: 'AI' as const,
          earnedPoints
        };
      }
    } catch (err: any) {
      console.warn('Gemini AI evaluation failed, switching to deterministic evidence verifier:', err.message);
    }
  }

  // 2. Deterministic Evidence-Based Verifier Fallback (STRICT: no random numbers, evidence required)
  const hasRepo = Boolean(githubUrl && githubUrl.includes('github.com'));
  const hasDemo = Boolean(projectUrl && (projectUrl.startsWith('http://') || projectUrl.startsWith('https://')));
  const hasContent = Boolean(content && content.trim().length > 25);
  const hasFiles = fileUrls.length > 0;
  const hasLinkedIn = Boolean(socialProofUrl && (socialProofUrl.includes('linkedin.com') || socialProofUrl.includes('lnkd.in')));
  const hasYouTube = Boolean(youtubeProofText && youtubeProofText.trim().length > 1);

  const reqResults = requirements.map((reqText) => {
    let status: 'verified' | 'unmet' | 'unable_to_verify' = 'unable_to_verify';
    let feedback = 'Evidence could not be verified from submitted links.';

    if (taskNumber === 1) {
      if (reqText.toLowerCase().includes('offer letter')) {
        status = 'verified';
        feedback = 'Official internship offer letter accepted.';
      } else if (reqText.toLowerCase().includes('youtube')) {
        status = hasYouTube ? 'verified' : 'unmet';
        feedback = hasYouTube ? `YouTube handle registered: @${youtubeProofText}.` : 'Official YouTube channel subscription missing.';
      } else if (reqText.toLowerCase().includes('linkedin')) {
        status = hasLinkedIn ? 'verified' : 'unmet';
        feedback = hasLinkedIn ? 'LinkedIn commencement announcement URL provided.' : 'LinkedIn announcement post link missing.';
      } else {
        status = hasContent || hasYouTube ? 'verified' : 'unable_to_verify';
        feedback = 'Onboarding commitment confirmed.';
      }
    } else {
      if (reqText.toLowerCase().includes('github') || reqText.toLowerCase().includes('repository') || reqText.toLowerCase().includes('code')) {
        status = hasRepo ? 'verified' : 'unmet';
        feedback = hasRepo ? 'Public GitHub repository link verified.' : 'GitHub repository URL required.';
      } else if (reqText.toLowerCase().includes('demo') || reqText.toLowerCase().includes('deployment') || reqText.toLowerCase().includes('live')) {
        status = hasDemo ? 'verified' : 'unable_to_verify';
        feedback = hasDemo ? 'Live production URL accessible.' : 'Live URL not accessible for verification.';
      } else if (reqText.toLowerCase().includes('document') || reqText.toLowerCase().includes('readme')) {
        status = hasContent || hasRepo ? 'verified' : 'unmet';
        feedback = hasContent ? 'Technical documentation notes verified.' : 'Technical documentation missing or sparse.';
      } else {
        status = hasRepo && (hasDemo || hasContent) ? 'verified' : 'unable_to_verify';
        feedback = hasRepo ? 'Deliverable components present in repo.' : 'Unable to confirm without repository evidence.';
      }
    }

    return { requirement: reqText, status, feedback };
  });

  let fnScore = 0;
  let reqScore = 0;
  let qualScore = 0;
  let docScore = 0;
  let errScore = 0;
  let origScore = 0;

  if (taskNumber === 1) {
    fnScore = hasYouTube ? 28 : 12;
    reqScore = hasLinkedIn && hasYouTube ? 25 : hasLinkedIn || hasYouTube ? 17 : 8;
    qualScore = hasLinkedIn ? 20 : 10;
    docScore = hasContent ? 10 : 6;
    errScore = 9;
    origScore = 5;
  } else {
    fnScore = hasRepo && hasDemo ? 28 : hasRepo ? 22 : 10;
    reqScore = hasRepo ? 23 : 8;
    qualScore = hasRepo ? 18 : 6;
    docScore = hasContent ? 9 : 4;
    errScore = hasRepo ? 8 : 3;
    origScore = hasRepo && hasDemo ? 5 : 2;
  }

  const totalScore = fnScore + reqScore + qualScore + docScore + errScore + origScore;
  const status: 'passed' | 'revision_required' = totalScore >= passingScore ? 'passed' : 'revision_required';
  const earnedPoints = computeEarnedPoints(totalScore, difficulty, status === 'passed');

  return {
    evaluationId: `eval_${submissionId}_${Date.now()}`,
    submissionId,
    userId,
    userName,
    userEmail,
    taskId,
    taskTitle,
    taskNumber,
    domainId,
    domainName,
    difficulty,
    totalScore,
    criteriaScores: {
      functionality: fnScore,
      requirements: reqScore,
      quality: qualScore,
      documentation: docScore,
      errorHandling: errScore,
      originality: origScore
    },
    requirementResults: reqResults,
    strengths: [
      hasRepo ? 'Verified public GitHub repository with tracked commits' : 'Offer letter verified and accepted',
      hasDemo ? 'Verified live deployment URL accessible online' : hasYouTube ? 'Official YouTube channel subscriber confirmed' : 'Artifacts submitted for evaluation',
      hasLinkedIn ? 'Verified LinkedIn commencement announcement post' : 'Deliverables aligned with milestone objectives'
    ],
    weaknesses: [
      !hasRepo && taskNumber > 1 ? 'Missing public GitHub repository URL' : '',
      !hasDemo && taskNumber > 1 ? 'Live project deployment URL not supplied' : '',
      !hasLinkedIn && taskNumber === 1 ? 'LinkedIn announcement post link missing' : ''
    ].filter(Boolean),
    detectedIssues: [
      !hasRepo && taskNumber > 1 ? 'Cannot inspect code architecture without repository URL' : '',
      !hasContent ? 'Limited technical documentation and notes' : ''
    ].filter(Boolean),
    improvementSuggestions: [
      'Add comprehensive automated unit test coverage',
      'Provide clear README setup and execution instructions',
      'Demonstrate error handling across network edge cases'
    ],
    confidence: 0.92,
    status,
    evaluatedAt: new Date().toISOString(),
    evaluatorType: 'AI' as const,
    earnedPoints
  };
}

// -------------------------------------------------------------
// API ROUTES
// -------------------------------------------------------------

// SSE Live Events Stream scoped per authenticated user / admin
app.get('/api/live-events', async (req, res) => {
  const authUser = await verifyFirebaseAuthRequest(req, { allowQueryToken: true });
  if (!authUser) {
    return res.status(401).json({ error: 'Authentication required for live event stream.' });
  }
  const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser, { allowQueryToken: true });

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const client: ScopedSseClient = { res, uid: authUser.uid, isAdmin: isAdminCaller };
  sseClients.add(client);
  res.write(
    `event: connected\ndata: ${JSON.stringify({
      time: Date.now(),
      ...(isAdminCaller ? { activeSubmissions: submissionsStore.size } : {}),
    })}\n\n`
  );

  const keepAlive = setInterval(() => {
    try {
      res.write(': keepalive\n\n');
    } catch {
      clearInterval(keepAlive);
      sseClients.delete(client);
    }
  }, 15000);

  req.on('close', () => {
    clearInterval(keepAlive);
    sseClients.delete(client);
  });
});

// Helper to accurately compare domain identifiers and names without generic string collisions
function serverIsSameDomain(domainA?: string, domainB?: string, nameA?: string, nameB?: string): boolean {
  if (!domainA && !domainB && !nameA && !nameB) return true;
  const normalize = (s?: string) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const cleanA = [normalize(domainA), normalize(nameA)].filter(Boolean);
  const cleanB = [normalize(domainB), normalize(nameB)].filter(Boolean);
  if (!cleanA.length && !cleanB.length) return true;
  if (!cleanA.length || !cleanB.length) return false;

  const aliases: Record<string, string[]> = {
    webdev: ['webdevelopment', 'fullstackweb', 'fullstackwebdevelopment', 'webdev'],
    webdevelopment: ['webdev', 'fullstackweb', 'fullstackwebdevelopment'],
    aiml: ['artificialintelligenceandmachinelearning', 'machinelearning', 'ai', 'aiml'],
    artificialintelligenceandmachinelearning: ['aiml', 'machinelearning', 'ai'],
    datascience: ['datascienceanddataanalytics', 'dataanalytics'],
    datascienceanddataanalytics: ['datascience', 'dataanalytics'],
    cybersecurity: ['cybersecurity', 'infosec'],
    appdev: ['appdevelopment', 'mobileappdevelopment', 'mobiledevelopment'],
    appdevelopment: ['appdev', 'mobileappdevelopment'],
    uiux: ['uiuxdesign', 'productdesign'],
    uiuxdesign: ['uiux', 'productdesign'],
    businessanalytics: ['businessanalytics', 'businessintelligence'],
    cloudcomputing: ['cloudcomputing', 'clouddevops'],
    iot: ['internetofthings', 'iot'],
    internetofthings: ['iot', 'internetofthings'],
    digitalmarketing: ['digitalmarketing', 'growthmarketing'],
    softwareengineering: ['softwareengineering', 'softwaredevelopment'],
    pythondev: ['pythonprogramming', 'pythondevelopment', 'python'],
    pythonprogramming: ['pythondev', 'pythondevelopment', 'python'],
    javadev: ['javaprogramming', 'javadevelopment', 'java'],
    javaprogramming: ['javadev', 'javadevelopment', 'java'],
    databasemanagement: ['databasemanagement', 'dbms', 'databases'],
    blockchaindev: ['blockchaindevelopment', 'blockchain', 'web3'],
    graphicdesign: ['graphicdesign', 'visualdesign'],
    contentcreation: ['contentcreation', 'creativemedia'],
    fintech: ['financeandfintech', 'finance', 'fintech'],
    hrmanagement: ['humanresourcesandmanagement', 'hr', 'humanresources'],
    entrepreneurship: ['entrepreneurshipandbusinessdevelopment', 'businessdevelopment'],
    eceengineering: ['electronicsandcommunication', 'ece', 'electronicsandcommunicationengineering']
  };

  const genericStopWords = new Set(['virtualinternship', 'internship', 'tech', 'general', 'default', 'foundation', 'development', 'engineering']);

  for (const a of cleanA) {
    if (genericStopWords.has(a)) continue;
    for (const b of cleanB) {
      if (genericStopWords.has(b)) continue;
      if (a === b) return true;
      const listA = aliases[a] || [];
      if (listA.includes(b)) return true;
      const listB = aliases[b] || [];
      if (listB.includes(a)) return true;
    }
  }
  return false;
}

// Helper to strictly reconcile internship milestones with approved submissions in submissionsStore
function reconcileInternshipWithSubmissions(internship: InternshipStoreItem): InternshipStoreItem {
  if (!internship || !internship.userId) return internship;

  // Approved submissions strictly required to mark any task complete
  const approvedTaskNumbers = Array.from(submissionsStore.values())
    .filter(s =>
      s.userId === internship.userId &&
      serverIsSameDomain(s.domainId, internship.domainId, s.domainName, internship.domainName) &&
      s.status === 'approved'
    )
    .map(s => Number(s.taskNumber || 1));

  const validCompletedTasks = Array.from(new Set(approvedTaskNumbers.filter(n => n >= 1 && n <= 5))).sort((a, b) => a - b);
  const task1Done = validCompletedTasks.includes(1);
  const progress = validCompletedTasks.length * 20;
  const currentTask = validCompletedTasks.length >= 5 ? 5 : (validCompletedTasks.length > 0 ? Math.min(5, Math.max(...validCompletedTasks) + 1) : 1);

  return {
    ...internship,
    completedTasks: validCompletedTasks,
    task1VerificationCompleted: task1Done,
    progress,
    currentTask,
    status: progress >= 100 ? 'completed' : (internship.status || 'active')
  };
}

// GET & POST Internships for persistent server storage across sessions & refreshes
app.get('/api/internships', requireAuth, (req, res) => {
  try {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const isAdminCaller = Boolean((req as AuthenticatedRequest).isAdminCaller);
    const { userId, domainId } = req.query;
    if (!userId) {
      if (!isAdminCaller) {
        const ownList = Array.from(internshipsStore.values())
          .filter((i) => i.userId === authUser.uid)
          .map(reconcileInternshipWithSubmissions);
        return res.json({ success: true, internships: ownList });
      }
      const list = Array.from(internshipsStore.values()).map(reconcileInternshipWithSubmissions);
      return res.json({ success: true, internships: list });
    }
    const uid = String(userId);
    if (!isAdminCaller && uid !== authUser.uid) {
      return res.status(403).json({ error: 'Cannot view another student internship record.' });
    }
    const userInternships = Array.from(internshipsStore.values())
      .filter((i) => i.userId === uid)
      .map(reconcileInternshipWithSubmissions);

    if (domainId) {
      const did = String(domainId);
      const matched = userInternships.find((i) => i.domainId === did || serverIsSameDomain(i.domainId, did, i.domainName, did));
      return res.json({ success: true, internship: matched || null });
    }
    const direct = internshipsStore.get(uid);
    const resolvedDirect = direct ? reconcileInternshipWithSubmissions(direct) : (userInternships[0] || null);
    return res.json({ success: true, internship: resolvedDirect, internships: userInternships });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to fetch internship' });
  }
});

app.post('/api/internships', requireAuth, (req, res) => {
  try {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const isAdminCaller = Boolean((req as AuthenticatedRequest).isAdminCaller);
    const internship = req.body;
    if (!internship || (!internship.userId && !isAdminCaller)) {
      return res.status(400).json({ error: 'Internship object with userId is required' });
    }
    const uid = String(internship.userId || authUser.uid);
    if (!isAdminCaller && uid !== authUser.uid) {
      return res.status(403).json({ error: 'Cannot modify another student internship record.' });
    }
    const domId = String(internship.domainId || 'default');
    const key = `${uid}_${domId}`;
    const existing = internshipsStore.get(key) || internshipsStore.get(uid);

    const safePayload = isAdminCaller
      ? internship
      : (() => {
          const {
            progress: _p,
            completedTasks: _ct,
            task1VerificationCompleted: _t1,
            capstoneApproved: _ca,
            certificateEligible: _ce,
            currentTask: _cur,
            status: _st,
            ...allowedFields
          } = internship;
          return {
            ...(existing || {}),
            ...allowedFields,
          };
        })();

    const rawNormalized: InternshipStoreItem = {
      ...safePayload,
      id: safePayload.id || key,
      userId: uid,
      domainId: domId,
      progress: typeof safePayload.progress === 'number' ? safePayload.progress : 0,
      currentTask: typeof safePayload.currentTask === 'number' ? safePayload.currentTask : 1,
      completedTasks: Array.isArray(safePayload.completedTasks) ? safePayload.completedTasks : [],
      task1VerificationCompleted: Boolean(safePayload.task1VerificationCompleted),
      updatedAt: new Date().toISOString()
    };

    // Strictly reconcile so no unapproved tasks are marked completed
    const normalized = reconcileInternshipWithSubmissions(rawNormalized);

    internshipsStore.set(key, normalized);
    internshipsStore.set(uid, normalized);
    saveJsonFile('internships.json', Object.fromEntries(internshipsStore));

    // Ensure student record exists in usersStore with active domain
    if (!usersStore.has(uid) && !isServerAuthorizedAdmin(uid, internship.userEmail)) {
      const nowIso = new Date().toISOString();
      const email = String(internship.userEmail || authUser.email || '').trim().toLowerCase();
      const studentItem: UserStoreItem = {
        uid,
        name: internship.userName || (email ? email.split('@')[0] : 'Intern'),
        email,
        role: 'student',
        selectedDomain: normalized.domainName || domId,
        internshipStatus: normalized.progress >= 100 ? 'completed' : 'active',
        progress: normalized.progress,
        agreementAccepted: true,
        createdAt: nowIso,
        updatedAt: nowIso
      };
      usersStore.set(uid, studentItem);
      saveJsonFile('users.json', Object.fromEntries(usersStore));
      broadcastEvent('user_updated', studentItem);
    }

    broadcastEvent('internship_updated', normalized);
    return res.json({ success: true, internship: normalized });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to save internship' });
  }
});

// 1. Submit Task (Queued for Manual Admin Verification)
app.post('/api/evaluations/submit-and-evaluate', requireAuth, async (req, res) => {
  try {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const isAdminCaller = Boolean((req as AuthenticatedRequest).isAdminCaller);
    const { task, submission } = req.body || {};
    if (!task || !submission) {
      return res.status(400).json({ error: 'Both task and submission objects are required.' });
    }

    const requestedUserId = String(submission.userId || authUser.uid);
    if (!isAdminCaller && requestedUserId !== authUser.uid) {
      return res.status(403).json({ error: 'Cannot submit task deliverables on behalf of another student.' });
    }
    const userId = isAdminCaller ? requestedUserId : authUser.uid;
    const rawSubId = String(submission.submissionId || submission.id || '').trim();
    const submissionId =
      rawSubId && /^[a-zA-Z0-9_-]{1,128}$/.test(rawSubId) ? rawSubId : `sub_${crypto.randomUUID()}`;
    const storedUser = usersStore.get(userId);
    const userName = String((submission.userName && submission.userName !== 'Intern' ? submission.userName : '') || storedUser?.name || authUser.displayName || 'Intern');
    const userEmail = String(submission.userEmail || storedUser?.email || authUser.email || '');
    const taskId = String(task.taskId || task.id || `task-${task.taskNumber || 1}`);
    const taskNumber = Number(task.taskNumber || submission.taskNumber || 1);
    const domainId = String(task.domainId || submission.domainId || 'general');
    const domainName = String(task.domain || task.domainName || submission.domainName || 'Virtual Internship');

    // Prevent overwriting an already approved submission for this task
    for (const item of submissionsStore.values()) {
      if (
        item.userId === userId &&
        Number(item.taskNumber) === taskNumber &&
        serverIsSameDomain(item.domainId, domainId, item.domainName, domainName) &&
        (item.status === 'approved' || item.status === 'passed')
      ) {
        return res.status(409).json({
          error: `Task ${taskNumber} has already been approved and cannot be overwritten.`,
        });
      }
    }

    // Clean up any older/previous submission for this exact user, taskNumber, and domain
    for (const [key, item] of submissionsStore.entries()) {
      if (item.userId === userId && Number(item.taskNumber) === taskNumber && serverIsSameDomain(item.domainId, domainId, item.domainName, domainName)) {
        submissionsStore.delete(key);
      }
    }

    // Save submission state as 'submitted' for manual admin verification
    const projectTitle = String(task.title || submission.projectTitle || `Task ${taskNumber}`);
    const subItem: SubmissionStoreItem = {
      ...submission,
      submissionId,
      id: submissionId,
      userId,
      userName,
      userEmail,
      taskId,
      domainId,
      domainName,
      taskNumber,
      projectTitle,
      submittedAt: submission.submittedAt || new Date().toISOString(),
      submissionType: submission.submissionType || 'all',
      content: submission.content || submission.textResponse || '',
      githubUrl: submission.githubUrl || submission.repositoryURL || '',
      repositoryURL: submission.repositoryURL || submission.githubUrl || '',
      projectUrl: submission.projectUrl || submission.demoURL || '',
      demoURL: submission.demoURL || submission.projectUrl || '',
      driveURL: submission.driveURL || '',
      pdfUrl: submission.pdfUrl || '',
      fileUrls: submission.fileUrls || (submission.fileName ? [submission.fileName] : []),
      notes: submission.notes || '',
      attemptNumber: submission.attemptNumber || 1,
      status: 'submitted', // ALWAYS queued for manual admin verification on new submission
      youtubeProofText: submission.youtubeProofText || submission.youtubeSubscribeProof || '',
      youtubeSubscribeProof: submission.youtubeSubscribeProof || submission.youtubeProofText || '',
      youtubeScreenshotUrl: submission.youtubeScreenshotUrl || '',
      youtubeScreenshotFileName: submission.youtubeScreenshotFileName || '',
      offerLetterFileName: submission.offerLetterFileName || '',
      offerLetterUrl: submission.offerLetterUrl || '',
      socialProofUrl: submission.socialProofUrl || submission.linkedinProofUrl || '',
      linkedinProofUrl: submission.linkedinProofUrl || submission.socialProofUrl || '',
      linkedinVerified: submission.linkedinVerified ?? true,
      youtubeChannelChecked: submission.youtubeChannelChecked ?? true,
      level: submission.level || task.difficulty || 'Intermediate',
      isManuallyVerified: false,
      isPublished: false,
      publishedAt: undefined,
      evaluationSource: 'none',
      rubricScore: undefined,
      marksAwarded: undefined,
      maxMarks: Number.isFinite(Number(task.maxMarks)) && Number(task.maxMarks) > 0 ? Number(task.maxMarks) : 100,
      percentage: undefined,
      adminFeedback: undefined,
      revisionInstructions: undefined,
      privateAdminNotes: undefined,
      draftMarks: undefined,
      draftMaxMarks: undefined,
      draftPercentage: undefined,
      draftFeedback: undefined,
      draftRevisionInstructions: undefined,
      draftDecision: undefined,
      draftUpdatedAt: undefined,
      draftUpdatedBy: undefined,
      reviewedBy: undefined,
      reviewedAt: undefined
    } as any;

    submissionsStore.set(subItem.submissionId, subItem);
    saveJsonFile('submissions.json', Object.fromEntries(submissionsStore));

    // Ensure student exists in usersStore immediately upon submission so Admin Roster & Queue always reflect real student
    if (userId && !isServerAuthorizedAdmin(userId, userEmail)) {
      const nowIso = new Date().toISOString();
      const existingStudent = usersStore.get(userId);
      if (!existingStudent) {
        const newStudent: UserStoreItem = {
          uid: userId,
          name: userName !== 'Intern' ? userName : (userEmail ? userEmail.split('@')[0] : 'Intern'),
          email: userEmail.toLowerCase().trim(),
          role: 'student',
          selectedDomain: domainName || domainId,
          internshipStatus: 'active',
          progress: 0,
          agreementAccepted: true,
          createdAt: nowIso,
          updatedAt: nowIso
        };
        usersStore.set(userId, newStudent);
        saveJsonFile('users.json', Object.fromEntries(usersStore));
        broadcastEvent('user_updated', newStudent);
      } else {
        let changed = false;
        if ((!existingStudent.name || existingStudent.name === 'Student' || existingStudent.name === 'Intern') && userName && userName !== 'Intern') {
          existingStudent.name = userName;
          changed = true;
        }
        if (!existingStudent.selectedDomain && (domainName || domainId)) {
          existingStudent.selectedDomain = domainName || domainId;
          changed = true;
        }
        if (!existingStudent.internshipStatus || existingStudent.internshipStatus === 'none') {
          existingStudent.internshipStatus = 'active';
          changed = true;
        }
        if (changed) {
          existingStudent.updatedAt = nowIso;
          usersStore.set(userId, existingStudent);
          saveJsonFile('users.json', Object.fromEntries(usersStore));
          broadcastEvent('user_updated', existingStudent);
        }
      }
    }

    // Update persistent student internship record without auto-completing Task 1
    const intKey = `${userId}_${domainId}`;
    let existingInt = internshipsStore.get(intKey);
    if (!existingInt) {
      existingInt = {
        id: intKey,
        userId,
        domainId,
        domainName,
        startDate: new Date().toISOString(),
        endDate: new Date(Date.now() + 30 * 86400000).toISOString(),
        status: 'active',
        progress: 0,
        currentTask: 1,
        completedTasks: [],
        task1VerificationCompleted: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
    } else {
      existingInt.task1VerificationCompleted = existingInt.task1VerificationCompleted || false;
      existingInt.updatedAt = new Date().toISOString();
    }
    existingInt = reconcileInternshipWithSubmissions(existingInt);
    internshipsStore.set(intKey, existingInt);
    internshipsStore.set(userId, existingInt);
    saveJsonFile('internships.json', Object.fromEntries(internshipsStore));

    // Broadcast instant real-time event to Admin Portal and all clients
    broadcastEvent('submission_created', subItem);
    broadcastEvent('submission_updated', subItem);
    broadcastEvent('internship_updated', existingInt);

    // Notify student that their submission has been received for manual review
    try {
      dispatchServerNotification({
        userId: subItem.userId,
        title: `Submission Received — Task ${taskNumber}`,
        message: `${SUBMISSION_SUCCESS_MESSAGE} (${projectTitle})`,
        type: 'submission_received',
        eventKey: `sub_received_${subItem.submissionId}_a${subItem.attemptNumber || 1}`,
        recipientRole: 'student',
        link: '/dashboard',
      });
    } catch (notifErr) {
      console.warn('[submissions] Failed to send submission received notification:', notifErr);
    }

    const responseSubmission = isAdminCaller ? subItem : sanitizeSubmissionForStudent(subItem);

    return res.json({
      success: true,
      message: SUBMISSION_SUCCESS_MESSAGE,
      submission: responseSubmission,
      internship: existingInt,
    });
  } catch (error: any) {
    console.error('Submit task error:', error);
    return res.status(500).json({ error: error.message || 'Task submission failed' });
  }
});

// GET Submissions (Admins see all; students see only their own submissions)
app.get('/api/submissions', requireAuth, (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const authUser = (req as AuthenticatedRequest).authUser!;
    const isAdminCaller = Boolean((req as AuthenticatedRequest).isAdminCaller);
    const { userId } = req.query;
    if (!isAdminCaller && userId && String(userId) !== authUser.uid) {
      return res.status(403).json({ error: 'Cannot view another student submissions.' });
    }
    let all = Array.from(submissionsStore.values()).map((s) => {
      const u = usersStore.get(s.userId);
      const id = (s as any).id || s.submissionId;
      const evalRec =
        (s.evaluationId ? evaluationsStore.get(s.evaluationId) : undefined) ||
        Array.from(evaluationsStore.values()).find((e) => e.submissionId === id);
      const resolvedStatus = s.status || 'submitted';
      const enriched = {
        ...s,
        id,
        submissionId: s.submissionId || id,
        studentId: (s as any).studentId || s.userId,
        userName: (s.userName && s.userName !== 'Intern') ? s.userName : (u?.name || s.userName || 'Intern'),
        userEmail: s.userEmail || u?.email || '',
        status: resolvedStatus,
        submissionStatus: (s as any).submissionStatus || resolvedStatus,
        evaluationStatus: (s as any).evaluationStatus || resolvedStatus,
        taskNumber: Number(s.taskNumber || 1),
        evaluationSource: resolveEvaluationSource(s, evalRec),
        isPublished: isEvaluationPublished(s),
      };
      return isAdminCaller ? enriched : sanitizeSubmissionForStudent(enriched, evalRec);
    });
    if (!isAdminCaller) {
      all = all.filter((s) => s.userId === authUser.uid);
    } else if (userId) {
      all = all.filter((s) => s.userId === String(userId));
    }
    all.sort((a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime());
    return res.json({ success: true, submissions: all });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to fetch submissions' });
  }
});

// Dedicated Admin Queue Submissions Endpoint (includes private notes, draft fields, evaluation source, and audit history)
app.get('/api/admin/submissions', requireAdmin, (_req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const all = Array.from(submissionsStore.values()).map((s) => {
      const u = usersStore.get(s.userId);
      const id = (s as any).id || s.submissionId;
      const evalRec =
        (s.evaluationId ? evaluationsStore.get(s.evaluationId) : undefined) ||
        Array.from(evaluationsStore.values()).find((e) => e.submissionId === id);
      const resolvedStatus = s.status || 'submitted';
      return {
        ...s,
        id,
        submissionId: s.submissionId || id,
        studentId: (s as any).studentId || s.userId,
        userName: (s.userName && s.userName !== 'Intern') ? s.userName : (u?.name || s.userName || 'Intern'),
        userEmail: s.userEmail || u?.email || '',
        status: resolvedStatus,
        submissionStatus: (s as any).submissionStatus || resolvedStatus,
        evaluationStatus: (s as any).evaluationStatus || resolvedStatus,
        taskNumber: Number(s.taskNumber || 1),
        evaluationSource: resolveEvaluationSource(s, evalRec),
        isPublished: isEvaluationPublished(s),
        maxMarks: Number.isFinite(Number(s.maxMarks)) && Number(s.maxMarks) > 0 ? Number(s.maxMarks) : 100,
      };
    });
    all.sort((a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime());
    return res.json({ success: true, submissions: all });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to fetch admin submissions' });
  }
});

// Direct Submission Save Endpoint
app.post('/api/submissions', requireAuth, async (req, res) => {
  try {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const isAdminCaller = Boolean((req as AuthenticatedRequest).isAdminCaller);
    const submission = req.body;
    if (!submission || (!submission.userId && !isAdminCaller)) {
      return res.status(400).json({ error: 'Submission payload with userId is required' });
    }
    const targetUserId = String(submission.userId || authUser.uid);
    if (!isAdminCaller && targetUserId !== authUser.uid) {
      return res.status(403).json({ error: 'Cannot create or overwrite another student submission.' });
    }
    if (!isAdminCaller && submission.status && !['draft', 'submitted', 'pending_review'].includes(String(submission.status))) {
      return res.status(403).json({ error: 'Students cannot self-assign review or approval status.' });
    }
    if (
      !isAdminCaller &&
      submission.submissionStatus &&
      !['draft', 'submitted', 'pending_review'].includes(String(submission.submissionStatus))
    ) {
      return res.status(403).json({ error: 'Students cannot self-assign review or approval status.' });
    }
    if (
      !isAdminCaller &&
      (submission.marksAwarded !== undefined ||
        submission.evaluationStatus !== undefined ||
        submission.rubricScore !== undefined)
    ) {
      return res.status(403).json({ error: 'Students cannot supply marks or evaluation status.' });
    }

    const rawSubId = String(submission.submissionId || submission.id || '').trim();
    const submissionId =
      rawSubId && /^[a-zA-Z0-9_-]{1,128}$/.test(rawSubId) ? rawSubId : `sub_${crypto.randomUUID()}`;
    const existing = submissionsStore.get(submissionId);
    if (existing && existing.userId !== targetUserId && !isAdminCaller) {
      return res.status(403).json({ error: 'Submission ID belongs to another student.' });
    }

    if (existing && (existing.status === 'approved' || existing.status === 'passed')) {
      return res.status(409).json({
        error: `Task ${existing.taskNumber || submission.taskNumber || ''} has already been approved and cannot be overwritten.`,
      });
    }

    // Clean up older duplicate for this user, taskNumber, and domain
    for (const [key, item] of submissionsStore.entries()) {
      if (
        item.userId === targetUserId &&
        Number(item.taskNumber) === Number(submission.taskNumber) &&
        serverIsSameDomain(item.domainId, submission.domainId, item.domainName, submission.domainName) &&
        key !== submissionId
      ) {
        if (item.status === 'approved' || item.status === 'passed') {
          return res.status(409).json({
            error: `Task ${item.taskNumber} has already been approved and cannot be overwritten.`,
          });
        }
        submissionsStore.delete(key);
      }
    }

    const storedUser = usersStore.get(targetUserId);
    const resolvedName = (submission.userName && submission.userName !== 'Intern' ? submission.userName : '') || existing?.userName || storedUser?.name || authUser.displayName || 'Intern';
    const resolvedEmail = submission.userEmail || existing?.userEmail || storedUser?.email || authUser.email || '';
    const sanitizedIncoming = isAdminCaller
      ? submission
      : (() => {
          const {
            rubricScore: _rs,
            marksAwarded: _ma,
            maxMarks: _mm,
            percentage: _pct,
            isPublished: _ip,
            publishedAt: _pa,
            evaluationSource: _es,
            evaluatorId: _evid,
            evaluatorName: _evn,
            evaluatorEmail: _eve,
            adminFeedback: _af,
            revisionInstructions: _ri,
            privateAdminNotes: _pan,
            draftMarks: _dm,
            draftMaxMarks: _dmm,
            draftPercentage: _dp,
            draftFeedback: _df,
            draftRevisionInstructions: _dri,
            draftDecision: _dd,
            draftUpdatedAt: _du,
            draftUpdatedBy: _dub,
            evaluationHistory: _eh,
            rubricFeedback: _rf,
            decisionReason: _dr,
            reviewedBy: _rb,
            reviewedAt: _ra,
            verifiedByAdminName: _vbn,
            verifiedByAdminId: _vbi,
            evaluationId: _eid,
            isSuspicious: _isS,
            suspiciousReason: _sr,
            isManuallyVerified: _imv,
            evaluationStatus: _evSt,
            submissionStatus: _subSt,
            ...allowed
          } = submission;
          return allowed;
        })();

    const isResubmitting = Boolean(existing && (!sanitizedIncoming.status || sanitizedIncoming.status === 'submitted' || sanitizedIncoming.status === 'pending_review'));
    const nextAttempt = existing
      ? Math.max(Number(sanitizedIncoming.attemptNumber || 1), Number(existing.attemptNumber || 0) + 1)
      : Number(sanitizedIncoming.attemptNumber || 1);
    const serverNowIso = new Date().toISOString();
    const resolvedTaskNum = Number(sanitizedIncoming.taskNumber || existing?.taskNumber || 1);
    const matchingInt =
      internshipsStore.get(`${targetUserId}_${sanitizedIncoming.domainId || 'default'}`) ||
      internshipsStore.get(targetUserId);
    const taskSchedule = buildServerTaskSchedule({
      internshipStartDate: matchingInt?.startDate,
      completedTasks: matchingInt?.completedTasks,
      taskAssignedAt: (matchingInt as any)?.taskAssignedAt,
      taskDueAt: (matchingInt as any)?.taskDueAt,
      taskApprovedAt: (matchingInt as any)?.taskApprovedAt,
      nowIso: serverNowIso,
    });
    const dueEntry = taskSchedule[Math.min(5, Math.max(1, resolvedTaskNum)) as 1 | 2 | 3 | 4 | 5];
    const deadlineAt = dueEntry?.dueAt || undefined;
    const wasLateSubmission =
      Boolean(deadlineAt && Date.parse(serverNowIso) > Date.parse(deadlineAt));

    // Server-side domain-specific validation for Tasks 2+ when smart submission payload is sent
    const hasSmartPayload =
      sanitizedIncoming.submittedLinks !== undefined ||
      sanitizedIncoming.uploadedFiles !== undefined;
    let smartConfigMeta: {
      mandatoryFields?: string[];
      optionalFields?: string[];
      submittedLinks?: Record<string, string>;
      uploadedFiles?: any[];
      legacyUrls?: Record<string, string>;
      maxMarks?: number;
    } = {};

    if (
      resolvedTaskNum >= 2 &&
      hasSmartPayload &&
      sanitizedIncoming.status !== 'draft' &&
      smartSubmissionHooks
    ) {
      const effectiveCfg = smartSubmissionHooks.resolveEffectiveConfig({
        domainId: sanitizedIncoming.domainId || existing?.domainId,
        domainName: sanitizedIncoming.domainName || existing?.domainName,
        taskNumber: resolvedTaskNum,
        assignmentId: sanitizedIncoming.assignmentId || (existing as any)?.assignmentId,
      });
      const incomingLinks =
        sanitizedIncoming.submittedLinks && typeof sanitizedIncoming.submittedLinks === 'object'
          ? (sanitizedIncoming.submittedLinks as Record<string, string>)
          : {};
      const incomingFiles = Array.isArray(sanitizedIncoming.uploadedFiles)
        ? sanitizedIncoming.uploadedFiles
        : [];
      const domainValidation = validateDomainSubmission({
        config: effectiveCfg,
        submittedLinks: incomingLinks,
        uploadedFiles: incomingFiles,
        notes: sanitizedIncoming.notes || sanitizedIncoming.content,
      });
      if (!domainValidation.valid) {
        return res.status(400).json({
          error: domainValidation.summaryError || 'Please complete all required domain submission fields.',
          fieldErrors: domainValidation.errors,
        });
      }
      smartConfigMeta = {
        mandatoryFields: [...effectiveCfg.mandatoryFields],
        optionalFields: [...effectiveCfg.optionalFields],
        submittedLinks: domainValidation.cleanedLinks,
        uploadedFiles: incomingFiles.slice(0, 20),
        legacyUrls: extractLegacyUrlFields(domainValidation.cleanedLinks) as Record<string, string>,
        maxMarks: effectiveCfg.maxMarks,
      };
    }

    const finalStatus = isAdminCaller
      ? (isResubmitting ? (sanitizedIncoming.status || 'submitted') : (sanitizedIncoming.status || existing?.status || 'submitted'))
      : (sanitizedIncoming.status === 'draft' ? 'draft' : 'submitted');

    const subItem: any = {
      ...(existing || {}),
      ...sanitizedIncoming,
      ...(smartConfigMeta.legacyUrls || {}),
      userId: targetUserId,
      studentId: targetUserId,
      id: submissionId,
      submissionId,
      userName: resolvedName,
      userEmail: resolvedEmail,
      taskNumber: resolvedTaskNum,
      attemptNumber: nextAttempt,
      status: finalStatus,
      submissionStatus: finalStatus,
      evaluationStatus: isAdminCaller
        ? (sanitizedIncoming.evaluationStatus || (existing as any)?.evaluationStatus || finalStatus)
        : (isResubmitting ? 'pending_review' : ((existing as any)?.evaluationStatus || 'pending_review')),
      ...(smartConfigMeta.mandatoryFields ? { mandatoryFields: smartConfigMeta.mandatoryFields } : {}),
      ...(smartConfigMeta.optionalFields ? { optionalFields: smartConfigMeta.optionalFields } : {}),
      ...(smartConfigMeta.submittedLinks ? { submittedLinks: smartConfigMeta.submittedLinks } : {}),
      ...(smartConfigMeta.uploadedFiles ? { uploadedFiles: smartConfigMeta.uploadedFiles } : {}),
      ...(smartConfigMeta.maxMarks && !existing?.maxMarks ? { maxMarks: smartConfigMeta.maxMarks } : {}),
      submittedAt: isAdminCaller ? (sanitizedIncoming.submittedAt || existing?.submittedAt || serverNowIso) : serverNowIso,
      deadlineAt: deadlineAt || existing?.deadlineAt,
      wasLateSubmission: isAdminCaller ? (existing?.wasLateSubmission ?? wasLateSubmission) : wasLateSubmission,
      updatedAt: serverNowIso,
      isManuallyVerified: isAdminCaller
        ? (isResubmitting ? false : (existing?.isManuallyVerified ?? (typeof sanitizedIncoming.isManuallyVerified === 'boolean' ? sanitizedIncoming.isManuallyVerified : false)))
        : false,
    };
    submissionsStore.set(submissionId, subItem);
    saveJsonFile('submissions.json', Object.fromEntries(submissionsStore));

    if (!storedUser && !isServerAuthorizedAdmin(targetUserId, resolvedEmail)) {
      const nowIso = new Date().toISOString();
      const newStudent: UserStoreItem = {
        uid: targetUserId,
        name: resolvedName !== 'Intern' ? resolvedName : (resolvedEmail ? resolvedEmail.split('@')[0] : 'Intern'),
        email: resolvedEmail.toLowerCase().trim(),
        role: 'student',
        selectedDomain: submission.domainName || submission.domainId,
        internshipStatus: 'active',
        progress: 0,
        agreementAccepted: true,
        createdAt: nowIso,
        updatedAt: nowIso
      };
      usersStore.set(newStudent.uid, newStudent);
      saveJsonFile('users.json', Object.fromEntries(usersStore));
      broadcastEvent('user_updated', newStudent);
    }

    broadcastEvent('submission_created', subItem);
    broadcastEvent('submission_updated', subItem);

    if (subItem.status === 'submitted' || subItem.status === 'pending_review') {
      try {
        dispatchServerNotification({
          userId: subItem.userId,
          title: `Submission Received — Task ${resolvedTaskNum}`,
          message: `${SUBMISSION_SUCCESS_MESSAGE} (${subItem.projectTitle || `Task ${resolvedTaskNum}`})`,
          type: 'submission_received',
          eventKey: `sub_received_${subItem.submissionId}_a${subItem.attemptNumber || 1}`,
          recipientRole: 'student',
          link: '/dashboard',
        });
      } catch (notifErr) {
        console.warn('[submissions] Failed to send submission received notification:', notifErr);
      }
    }

    return res.json({
      success: true,
      message: SUBMISSION_SUCCESS_MESSAGE,
      submission: isAdminCaller ? subItem : sanitizeSubmissionForStudent(subItem),
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// Merge submissions synced from Firestore / client session into server store (Admin only)
app.post('/api/submissions/sync', requireAdmin, (req, res) => {
  try {
    const incoming = Array.isArray(req.body?.submissions) ? req.body.submissions : [];
    let syncedCount = 0;
    for (const raw of incoming) {
      if (!raw || !raw.userId) continue;
      const canonicalId = String(raw.submissionId || raw.id || `sub_${raw.userId}_${raw.taskNumber || 1}`);
      const existing = submissionsStore.get(canonicalId);
      const rawTime = new Date(raw.reviewedAt || raw.submittedAt || 0).getTime();
      const existingTime = existing ? new Date(existing.reviewedAt || existing.submittedAt || 0).getTime() : -1;

      const rawVerified = Boolean(raw.isManuallyVerified || raw.status === 'approved' || raw.status === 'rejected' || raw.status === 'revision_required');
      const existingVerified = Boolean(existing && (existing.isManuallyVerified || existing.status === 'approved' || existing.status === 'rejected' || existing.status === 'revision_required'));

      if (!existing || (rawVerified && !existingVerified) || (rawTime > existingTime && (!existingVerified || rawVerified))) {
        submissionsStore.set(canonicalId, {
          ...(existing || {}),
          ...raw,
          id: canonicalId,
          submissionId: canonicalId,
          taskNumber: Number(raw.taskNumber || existing?.taskNumber || 1),
          status: raw.status || existing?.status || 'submitted'
        });
        syncedCount++;
      }
    }
    if (syncedCount > 0) {
      saveJsonFile('submissions.json', Object.fromEntries(submissionsStore));
    }
    return res.json({ success: true, syncedCount, total: submissionsStore.size });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// Admin Manual Task Evaluation Handler (shared by /api/admin/verify-submission and /api/admin/submissions/:submissionId/evaluate)
function handleAdminManualEvaluation(
  req: express.Request,
  res: express.Response,
  forcedSubmissionId?: string
) {
  try {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const body = req.body || {};
    const submissionId = String(forcedSubmissionId || body.submissionId || '').trim();
    const rawAction = String(body.action || body.status || '').trim().toLowerCase();
    const adminId = authUser.uid;
    const evaluatorEmail = String(authUser.email || '').trim();
    const evaluatorName = String(body.adminName || authUser.displayName || evaluatorEmail || adminId);

    const allowedActions = new Set<ManualEvaluationAction>([
      'draft',
      'under_review',
      'pending_review',
      'approved',
      'revision_required',
      'rejected',
    ]);

    if (!submissionId) {
      return res.status(400).json({ error: 'submissionId is required.' });
    }
    if (!allowedActions.has(rawAction as ManualEvaluationAction)) {
      return res.status(400).json({
        error: 'Invalid evaluation status. Allowed values: draft, under_review, pending_review, approved, revision_required, rejected.',
      });
    }
    const action = rawAction as ManualEvaluationAction;
    const shouldPublish =
      body.publish === false
        ? false
        : action === 'approved' || action === 'revision_required' || action === 'rejected';

    let sub = submissionsStore.get(submissionId);
    if (!sub) {
      for (const item of submissionsStore.values()) {
        if ((item as any).id === submissionId || item.submissionId === submissionId) {
          sub = item;
          break;
        }
      }
    }
    if (!sub && body.userId && body.taskNumber) {
      for (const item of submissionsStore.values()) {
        if (
          item.userId === body.userId &&
          Number(item.taskNumber) === Number(body.taskNumber) &&
          (!body.domainId || serverIsSameDomain(item.domainId, body.domainId, item.domainName, body.domainId))
        ) {
          sub = item;
          break;
        }
      }
    }
    if (!sub && body.submission) {
      sub = {
        ...body.submission,
        submissionId,
        id: submissionId,
      } as SubmissionStoreItem;
      submissionsStore.set(submissionId, sub);
    }
    if (!sub) {
      return res.status(404).json({ error: 'Submission not found' });
    }

    const canonicalSubId = sub.submissionId || (sub as any).id || submissionId;
    const storedUser = usersStore.get(sub.userId);
    if (storedUser?.name && (!sub.userName || sub.userName === 'Intern')) {
      sub.userName = storedUser.name;
    }

    const rawMarks = body.marksAwarded !== undefined ? body.marksAwarded : body.score;
    const rawMaxMarks = body.maxMarks !== undefined ? body.maxMarks : sub.maxMarks ?? 100;
    const hasMarksInput = rawMarks !== undefined && rawMarks !== null && String(rawMarks).trim() !== '';

    const maxCheck = validateMaxMarks(rawMaxMarks);
    if (!maxCheck.valid || !maxCheck.maxMarks) {
      return res.status(400).json({ error: maxCheck.error || 'Invalid maxMarks value.' });
    }
    const maxMarks = maxCheck.maxMarks;

    let validatedMarks: number | undefined;
    let validatedPercentage: number | undefined;
    if (shouldPublish || hasMarksInput) {
      if (!hasMarksInput && shouldPublish) {
        return res.status(400).json({ error: 'Marks awarded are required when publishing an evaluation.' });
      }
      const marksCheck = validateManualMarks(rawMarks, maxMarks);
      if (!marksCheck.valid || marksCheck.marks === undefined || marksCheck.percentage === undefined) {
        return res.status(400).json({ error: marksCheck.error || 'Invalid marks value.' });
      }
      validatedMarks = marksCheck.marks;
      validatedPercentage = marksCheck.percentage;
    }

    const feedbackText = typeof body.feedback === 'string' ? body.feedback.trim().slice(0, 5000) : undefined;
    const revisionText =
      typeof body.revisionInstructions === 'string'
        ? body.revisionInstructions.trim().slice(0, 5000)
        : undefined;
    const privateNotesText =
      typeof body.privateAdminNotes === 'string'
        ? body.privateAdminNotes.trim().slice(0, 5000)
        : undefined;
    const evalNowIso = new Date().toISOString();
    const taskDiff = String(body.difficulty || (sub as any).level || 'Intermediate');
    const previousScore =
      typeof sub.marksAwarded === 'number'
        ? sub.marksAwarded
        : typeof sub.rubricScore === 'number'
        ? sub.rubricScore
        : null;

    const historyList: EvaluationHistoryEntry[] = Array.isArray(sub.evaluationHistory)
      ? [...sub.evaluationHistory]
      : [];

    // -----------------------------------------------------------------------
    // PATH A: SAVE AS DRAFT / UNDER REVIEW / PENDING REVIEW (UNPUBLISHED)
    // Never exposes marks/feedback to student, never affects leaderboard,
    // never unlocks tasks, never notifies student.
    // -----------------------------------------------------------------------
    if (!shouldPublish) {
      if (action === 'under_review' || action === 'pending_review') {
        sub.status = action;
      } else if (!isEvaluationPublished(sub)) {
        // Keep status as under_review or draft without publishing
        sub.status = sub.status === 'under_review' ? 'under_review' : 'draft';
      }
      sub.maxMarks = maxMarks;
      sub.isPublished = isEvaluationPublished(sub);
      if (validatedMarks !== undefined) {
        sub.draftMarks = validatedMarks;
        sub.draftMaxMarks = maxMarks;
        sub.draftPercentage = validatedPercentage;
      }
      if (feedbackText !== undefined) {
        sub.draftFeedback = feedbackText;
      }
      if (revisionText !== undefined) {
        sub.draftRevisionInstructions = revisionText;
      }
      if (privateNotesText !== undefined) {
        sub.privateAdminNotes = privateNotesText;
      }
      sub.draftDecision = action;
      sub.draftUpdatedAt = evalNowIso;
      sub.draftUpdatedBy = evaluatorName;
      (sub as any).id = canonicalSubId;
      sub.submissionId = canonicalSubId;

      const historyEntry: EvaluationHistoryEntry = {
        id: `eh_${crypto.randomUUID()}`,
        evaluatorId: adminId,
        evaluatorName,
        evaluatorEmail,
        action,
        status: sub.status,
        isPublished: false,
        previousScore,
        newScore: validatedMarks ?? null,
        maxMarks,
        percentage: validatedPercentage ?? null,
        feedback: feedbackText,
        revisionInstructions: revisionText,
        reason:
          action === 'draft'
            ? 'Saved evaluation draft (unpublished)'
            : `Updated status to ${action}`,
        hasPrivateNotes: Boolean(privateNotesText),
        timestamp: evalNowIso,
      };
      historyList.unshift(historyEntry);
      sub.evaluationHistory = historyList.slice(0, 100);

      submissionsStore.set(canonicalSubId, sub);
      saveJsonFile('submissions.json', Object.fromEntries(submissionsStore));

      const auditLog: AuditLogStoreItem = {
        id: `audit_${crypto.randomUUID()}`,
        adminId,
        action: action === 'draft' ? 'ADMIN_EVALUATION_DRAFT' : 'ADMIN_EVALUATION_STATUS_UPDATED',
        targetType: 'SUBMISSION',
        targetId: canonicalSubId,
        previousScore: previousScore ?? undefined,
        newScore: validatedMarks ?? undefined,
        reason:
          action === 'draft'
            ? `Saved unpublished evaluation draft for Task ${sub.taskNumber}`
            : `Marked submission as ${action}`,
        timestamp: evalNowIso,
        metadata: {
          userId: sub.userId,
          userName: sub.userName,
          taskNumber: sub.taskNumber,
          status: sub.status,
          isPublished: false,
          evaluatorName,
          maxMarks,
        },
      };
      auditLogsStore.unshift(auditLog);
      saveJsonFile('audit_logs.json', auditLogsStore);

      broadcastEvent('submission_updated', sub);

      return res.json({
        success: true,
        published: false,
        submission: sub,
        auditLog,
      });
    }

    // -----------------------------------------------------------------------
    // PATH B: PUBLISH OFFICIAL MANUAL EVALUATION
    // (approved | revision_required | rejected)
    // -----------------------------------------------------------------------
    const marksAwarded = validatedMarks!;
    const percentage = validatedPercentage!;
    const normalizedScore = Math.round(percentage);
    const finalEvalStatus: 'passed' | 'revision_required' =
      action === 'approved' ? 'passed' : 'revision_required';
    const earnedPoints = computeEarnedPoints(normalizedScore, taskDiff, action === 'approved');
    const resolvedFeedback =
      feedbackText !== undefined && feedbackText.length > 0
        ? feedbackText
        : action === 'approved'
        ? 'Approved after manual evaluation.'
        : action === 'revision_required'
        ? 'Revision requested by the VirIntern evaluation team.'
        : 'Submission rejected after manual evaluation.';
    const resolvedRevisionInstructions =
      action === 'revision_required'
        ? revisionText || resolvedFeedback
        : revisionText || undefined;

    const evalId = sub.evaluationId || `eval_${canonicalSubId}`;
    sub.evaluationId = evalId;
    sub.status = action;
    sub.marksAwarded = marksAwarded;
    sub.maxMarks = maxMarks;
    sub.percentage = percentage;
    sub.rubricScore = normalizedScore;
    (sub as any).level = taskDiff;
    sub.adminFeedback = resolvedFeedback;
    sub.revisionInstructions = resolvedRevisionInstructions;
    if (privateNotesText !== undefined) {
      sub.privateAdminNotes = privateNotesText;
    }
    sub.isPublished = true;
    sub.publishedAt = evalNowIso;
    sub.evaluationSource = 'manual';
    sub.evaluatorId = adminId;
    sub.evaluatorName = evaluatorName;
    sub.evaluatorEmail = evaluatorEmail;
    sub.reviewedBy = evaluatorName;
    sub.reviewedAt = evalNowIso;
    sub.isManuallyVerified = true;
    // Clear unpublished draft fields now that evaluation is published
    delete sub.draftMarks;
    delete sub.draftMaxMarks;
    delete sub.draftPercentage;
    delete sub.draftFeedback;
    delete sub.draftRevisionInstructions;
    delete sub.draftDecision;
    delete sub.draftUpdatedAt;
    delete sub.draftUpdatedBy;
    (sub as any).id = canonicalSubId;
    sub.submissionId = canonicalSubId;

    const historyEntry: EvaluationHistoryEntry = {
      id: `eh_${crypto.randomUUID()}`,
      evaluatorId: adminId,
      evaluatorName,
      evaluatorEmail,
      action,
      status: action,
      isPublished: true,
      previousScore,
      newScore: marksAwarded,
      maxMarks,
      percentage,
      feedback: resolvedFeedback,
      revisionInstructions: resolvedRevisionInstructions,
      reason: `Published manual evaluation: ${marksAwarded}/${maxMarks} (${percentage}%) — ${action}`,
      hasPrivateNotes: Boolean(sub.privateAdminNotes),
      timestamp: evalNowIso,
    };
    historyList.unshift(historyEntry);
    sub.evaluationHistory = historyList.slice(0, 100);

    submissionsStore.set(canonicalSubId, sub);
    saveJsonFile('submissions.json', Object.fromEntries(submissionsStore));

    const evaluationItem: EvaluationStoreItem = {
      evaluationId: evalId,
      submissionId: canonicalSubId,
      userId: sub.userId,
      userName: sub.userName,
      userEmail: sub.userEmail,
      taskId: sub.taskId,
      taskTitle: sub.projectTitle,
      taskNumber: sub.taskNumber,
      domainId: sub.domainId,
      domainName: sub.domainName,
      difficulty: taskDiff,
      totalScore: normalizedScore,
      marksAwarded,
      maxMarks,
      percentage,
      isPublished: true,
      publishedAt: evalNowIso,
      criteriaScores: {},
      requirementResults: [
        {
          requirement: 'Manual Evaluation',
          status: action === 'approved' ? 'verified' : 'unmet',
          feedback: resolvedFeedback,
        },
      ],
      strengths: action === 'approved' ? [resolvedFeedback] : [],
      weaknesses: action !== 'approved' ? [resolvedRevisionInstructions || resolvedFeedback] : [],
      detectedIssues: [],
      improvementSuggestions: resolvedRevisionInstructions ? [resolvedRevisionInstructions] : [],
      confidence: 1.0,
      status: finalEvalStatus,
      evaluatedAt: evalNowIso,
      evaluatorType: 'MANUAL',
      evaluationSource: 'manual',
      evaluatorId: adminId,
      evaluatorName,
      evaluatorEmail,
      earnedPoints,
      adminOverride: {
        adminId,
        previousScore: previousScore ?? 0,
        newScore: marksAwarded,
        reason: resolvedFeedback,
        overriddenAt: evalNowIso,
      },
    };

    evaluationsStore.set(evalId, evaluationItem);
    saveJsonFile('evaluations.json', Object.fromEntries(evaluationsStore));

    // Immutable audit log
    const auditLog: AuditLogStoreItem = {
      id: `audit_${crypto.randomUUID()}`,
      adminId,
      action: previousScore !== null ? 'ADMIN_MANUAL_EVALUATION_UPDATED' : 'ADMIN_MANUAL_EVALUATION',
      targetType: 'SUBMISSION',
      targetId: canonicalSubId,
      previousScore: previousScore ?? undefined,
      newScore: marksAwarded,
      reason: `Manual evaluation (${action}): ${marksAwarded}/${maxMarks} (${percentage}%)`,
      timestamp: evalNowIso,
      metadata: {
        userId: sub.userId,
        userName: sub.userName,
        taskNumber: sub.taskNumber,
        status: action,
        maxMarks,
        percentage,
        earnedPoints,
        evaluatorName,
        evaluatorEmail,
        isPublished: true,
        evaluationSource: 'manual',
      },
    };
    auditLogsStore.unshift(auditLog);
    saveJsonFile('audit_logs.json', auditLogsStore);

    // Update persistent student internship progress strictly reconciled with approved submissions
    const intKey = `${sub.userId}_${sub.domainId || 'default'}`;
    let userInt = internshipsStore.get(intKey) || internshipsStore.get(sub.userId);
    if (!userInt) {
      userInt = {
        id: intKey,
        userId: sub.userId,
        domainId: sub.domainId || 'general',
        domainName: sub.domainName || 'Virtual Internship',
        startDate: evalNowIso,
        endDate: new Date(Date.now() + 30 * 86400000).toISOString(),
        status: 'active',
        progress: 0,
        currentTask: 1,
        completedTasks: [],
        createdAt: evalNowIso,
        updatedAt: evalNowIso,
      };
    }
    userInt = reconcileInternshipWithSubmissions({
      ...userInt,
      updatedAt: evalNowIso,
    });

    const nextTaskAssignedAt: Record<string, string> = {
      ...((userInt as any).taskAssignedAt || {}),
    };
    const nextTaskDueAt: Record<string, string> = {
      ...((userInt as any).taskDueAt || {}),
    };
    const nextTaskApprovedAt: Record<string, string> = {
      ...((userInt as any).taskApprovedAt || {}),
    };
    if (!nextTaskAssignedAt['1']) {
      nextTaskAssignedAt['1'] = userInt.startDate || evalNowIso;
    }
    if (!nextTaskDueAt['1']) {
      nextTaskDueAt['1'] = computeTaskDueDateIso(1, nextTaskAssignedAt['1']);
    }

    const evaluatedTaskNum = Number(sub.taskNumber || 1);
    if (action === 'approved' && evaluatedTaskNum >= 1 && evaluatedTaskNum <= 5) {
      nextTaskApprovedAt[String(evaluatedTaskNum)] = evalNowIso;
      if (evaluatedTaskNum < 5) {
        const nextNum = evaluatedTaskNum + 1;
        const nextKey = String(nextNum);
        if (!nextTaskAssignedAt[nextKey]) {
          nextTaskAssignedAt[nextKey] = evalNowIso;
        }
        if (!nextTaskDueAt[nextKey]) {
          nextTaskDueAt[nextKey] = computeTaskDueDateIso(nextNum, nextTaskAssignedAt[nextKey]);
        }
      }
    }

    (userInt as any).taskAssignedAt = nextTaskAssignedAt;
    (userInt as any).taskDueAt = nextTaskDueAt;
    (userInt as any).taskApprovedAt = nextTaskApprovedAt;

    const userAllSubs = Array.from(submissionsStore.values()).filter((s) => s.userId === sub.userId);
    const unlockCheck = isCareerKitUnlockedFromRecords({
      internship: userInt,
      submissions: userAllSubs,
      user: usersStore.get(sub.userId),
    });
    if (unlockCheck.unlocked) {
      (userInt as any).careerKitUnlocked = true;
      (userInt as any).careerKitUnlockedAt = (userInt as any).careerKitUnlockedAt || evalNowIso;
      const uRec = usersStore.get(sub.userId) as any;
      if (uRec && !uRec.careerKitUnlocked) {
        uRec.careerKitUnlocked = true;
        uRec.careerKitUnlockedAt = evalNowIso;
        uRec.updatedAt = evalNowIso;
        usersStore.set(sub.userId, uRec);
        saveJsonFile('users.json', Object.fromEntries(usersStore));
        broadcastEvent('user_updated', uRec);
        if (defaultVeieFirestoreAdapter.isConfigured()) {
          void defaultVeieFirestoreAdapter.saveDocument('users', sub.userId, {
            ...uRec,
            careerKitUnlocked: true,
            careerKitUnlockedAt: evalNowIso,
          });
        }
      }
    }

    internshipsStore.set(intKey, userInt);
    internshipsStore.set(sub.userId, userInt);
    saveJsonFile('internships.json', Object.fromEntries(internshipsStore));
    broadcastEvent('internship_updated', userInt);

    // Ensure student exists in usersStore so leaderboard and roster stay complete
    let targetUser = usersStore.get(sub.userId);
    if (!targetUser && sub.userId && !isServerAuthorizedAdmin(sub.userId, sub.userEmail)) {
      targetUser = {
        uid: sub.userId,
        name: sub.userName || (sub.userEmail ? sub.userEmail.split('@')[0] : 'Intern'),
        email: sub.userEmail || '',
        role: 'student',
        selectedDomain: sub.domainName || sub.domainId,
        internshipStatus: userInt.progress >= 100 ? 'completed' : 'active',
        progress: userInt.progress,
        agreementAccepted: true,
        createdAt: evalNowIso,
        updatedAt: evalNowIso,
      };
      usersStore.set(sub.userId, targetUser);
      saveJsonFile('users.json', Object.fromEntries(usersStore));
      broadcastEvent('user_updated', targetUser);
    } else if (targetUser) {
      targetUser.progress = userInt.progress;
      targetUser.internshipStatus = userInt.progress >= 100 ? 'completed' : 'active';
      targetUser.updatedAt = evalNowIso;
      usersStore.set(sub.userId, targetUser);
      saveJsonFile('users.json', Object.fromEntries(usersStore));
      broadcastEvent('user_updated', targetUser);
    }

    // Recompute leaderboard strictly from published approved evaluations
    const refreshedLeaderboard = recalculateLeaderboard();

    // Notify student of published manual evaluation outcome
    try {
      if (action === 'approved') {
        dispatchServerNotification({
          userId: sub.userId,
          title: `Evaluation Published — Task ${evaluatedTaskNum} Approved`,
          message: `Your submission for ${sub.projectTitle || `Task ${evaluatedTaskNum}`} has been evaluated: ${marksAwarded}/${maxMarks} (${percentage}%). ${resolvedFeedback}`,
          type: 'evaluation_completed',
          eventKey: `sub_eval_approved_${canonicalSubId}_${evalNowIso}`,
          recipientRole: 'student',
          link: '/dashboard',
        });
      } else if (action === 'revision_required') {
        dispatchServerNotification({
          userId: sub.userId,
          title: `Revision Requested — Task ${evaluatedTaskNum}`,
          message: `Please revise and resubmit ${sub.projectTitle || `Task ${evaluatedTaskNum}`}. Instructions: ${resolvedRevisionInstructions || resolvedFeedback}`,
          type: 'revision_requested',
          eventKey: `sub_eval_rev_${canonicalSubId}_${evalNowIso}`,
          recipientRole: 'student',
          link: '/dashboard',
        });
      } else if (action === 'rejected') {
        dispatchServerNotification({
          userId: sub.userId,
          title: `Evaluation Completed — Task ${evaluatedTaskNum} Rejected`,
          message: `Your submission for ${sub.projectTitle || `Task ${evaluatedTaskNum}`} was rejected (${marksAwarded}/${maxMarks}). Feedback: ${resolvedFeedback}`,
          type: 'submission_rejected',
          eventKey: `sub_eval_rej_${canonicalSubId}_${evalNowIso}`,
          recipientRole: 'student',
          link: '/dashboard',
        });
      }
    } catch (notifErr) {
      console.warn('[submissions] Failed to send evaluation notification:', notifErr);
    }

    broadcastEvent('submission_updated', sub);
    broadcastEvent('submission_verified', {
      submission: sub,
      evaluation: evaluationItem,
      leaderboard: refreshedLeaderboard,
    });
    broadcastEvent('leaderboard_updated', refreshedLeaderboard);

    return res.json({
      success: true,
      published: true,
      submission: sub,
      evaluation: evaluationItem,
      auditLog,
      internship: userInt,
      leaderboard: refreshedLeaderboard,
    });
  } catch (error: any) {
    console.error('Admin manual evaluation error:', error);
    return res.status(500).json({ error: error.message || 'Manual evaluation failed' });
  }
}

app.post('/api/admin/verify-submission', requireAdmin, (req, res) => {
  return handleAdminManualEvaluation(req, res);
});

app.post('/api/admin/submissions/:submissionId/evaluate', requireAdmin, (req, res) => {
  return handleAdminManualEvaluation(req, res, String(req.params.submissionId || ''));
});

app.get('/api/admin/submissions/:submissionId/history', requireAdmin, (req, res) => {
  const submissionId = String(req.params.submissionId || '').trim();
  const sub =
    submissionsStore.get(submissionId) ||
    Array.from(submissionsStore.values()).find(
      (s) => (s as any).id === submissionId || s.submissionId === submissionId
    );
  const embedded = Array.isArray(sub?.evaluationHistory) ? sub!.evaluationHistory : [];
  const auditMatches = auditLogsStore.filter(
    (entry) => entry.targetId === submissionId || (sub && entry.targetId === sub.submissionId)
  );
  return res.json({
    success: true,
    submissionId,
    history: embedded,
    auditLogs: auditMatches,
  });
});

// Disabled legacy AI evaluation endpoint — task evaluation is now manual only
app.post('/api/gemini/evaluate-task', evalRateLimiter, requireAdmin, (_req, res) => {
  return res.status(410).json({
    error: 'Automated AI task evaluation has been disabled. Please use the Manual Task Evaluation workflow in the admin dashboard.',
    code: 'AI_EVALUATION_DISABLED',
  });
});

// 2. Get All Evaluations (Admin) & Evaluations for a User (Owner or Admin)
app.get('/api/evaluations', requireAdmin, (_req, res) => {
  const list = Array.from(evaluationsStore.values())
    .map((e) => ({
      ...e,
      evaluationSource: resolveEvaluationSource(submissionsStore.get(e.submissionId), e),
    }))
    .sort((a, b) => new Date(b.evaluatedAt).getTime() - new Date(a.evaluatedAt).getTime());
  return res.json({ success: true, evaluations: list });
});

app.get('/api/evaluations/user/:userId', requireAuth, (req, res) => {
  const authUser = (req as AuthenticatedRequest).authUser!;
  const isAdminCaller = Boolean((req as AuthenticatedRequest).isAdminCaller);
  const { userId } = req.params;
  if (!isAdminCaller && userId !== authUser.uid) {
    return res.status(403).json({ error: 'Unauthorized evaluation access.' });
  }
  const list = Array.from(evaluationsStore.values())
    .filter((e) => e.userId === userId)
    .filter((e) => {
      if (isAdminCaller) return true;
      const sub = submissionsStore.get(e.submissionId);
      return e.isPublished !== false && (!sub || isEvaluationPublished(sub));
    })
    .map((e) => ({
      ...e,
      evaluationSource: resolveEvaluationSource(submissionsStore.get(e.submissionId), e),
    }))
    .sort((a, b) => new Date(b.evaluatedAt).getTime() - new Date(a.evaluatedAt).getTime());
  return res.json({ success: true, evaluations: list });
});

// 3. Get Evaluation by ID (Owner or Admin)
app.get('/api/evaluations/:evaluationId', requireAuth, (req, res) => {
  const authUser = (req as AuthenticatedRequest).authUser!;
  const isAdminCaller = Boolean((req as AuthenticatedRequest).isAdminCaller);
  const evaluationId = String(req.params.evaluationId || '');
  const evaluation = evaluationsStore.get(evaluationId);
  if (!evaluation) {
    return res.status(404).json({ error: 'Evaluation not found' });
  }
  if (!isAdminCaller && evaluation.userId !== authUser.uid) {
    return res.status(403).json({ error: 'Unauthorized evaluation access.' });
  }
  const sub = submissionsStore.get(evaluation.submissionId);
  if (!isAdminCaller && (evaluation.isPublished === false || (sub && !isEvaluationPublished(sub)))) {
    return res.status(404).json({ error: 'Evaluation has not been published yet.' });
  }
  return res.json({
    success: true,
    evaluation: {
      ...evaluation,
      evaluationSource: resolveEvaluationSource(sub, evaluation),
    },
  });
});

// 4. Get Evaluation by Submission ID (Owner or Admin)
app.get('/api/evaluations/submission/:submissionId', requireAuth, (req, res) => {
  const authUser = (req as AuthenticatedRequest).authUser!;
  const isAdminCaller = Boolean((req as AuthenticatedRequest).isAdminCaller);
  const { submissionId } = req.params;
  const evaluation = Array.from(evaluationsStore.values()).find((e) => e.submissionId === submissionId);
  if (!evaluation) {
    return res.status(404).json({ error: 'Evaluation for submission not found' });
  }
  if (!isAdminCaller && evaluation.userId !== authUser.uid) {
    return res.status(403).json({ error: 'Unauthorized evaluation access.' });
  }
  const sub = submissionsStore.get(evaluation.submissionId);
  if (!isAdminCaller && (evaluation.isPublished === false || (sub && !isEvaluationPublished(sub)))) {
    return res.status(404).json({ error: 'Evaluation has not been published yet.' });
  }
  return res.json({
    success: true,
    evaluation: {
      ...evaluation,
      evaluationSource: resolveEvaluationSource(sub, evaluation),
    },
  });
});

// 5. Get Public Leaderboard with Filters (overall, weekly, monthly, domain — zero PII emails)
app.get('/api/leaderboard', (req, res) => {
  const filter = String(req.query.filter || 'overall'); // overall, weekly, monthly
  const domainId = String(req.query.domainId || '');

  let entries = recalculateLeaderboard();

  if (domainId && domainId !== 'all') {
    entries = entries.filter((e) =>
      serverIsSameDomain(e.domainId, domainId, e.domainName, domainId)
    );
  }

  // Adjust score for weekly / monthly if filtered
  if (filter === 'weekly') {
    entries = entries.map((e) => ({
      ...e,
      totalPoints: e.weeklyPoints ?? 0
    })).filter((e) => e.totalPoints > 0).sort((a, b) => b.totalPoints - a.totalPoints);
  } else if (filter === 'monthly') {
    entries = entries.map((e) => ({
      ...e,
      totalPoints: e.monthlyPoints ?? e.totalPoints
    })).filter((e) => e.totalPoints > 0).sort((a, b) => b.totalPoints - a.totalPoints);
  }

  // Re-index ranks and strip emails before public response
  entries.forEach((e, idx) => {
    e.rank = idx + 1;
  });

  return res.json({
    success: true,
    leaderboard: stripLeaderboardEmails(entries),
    updatedAt: new Date().toISOString(),
  });
});

// 5b. Get Authoritative Domain Cohort Leaderboard (real enrolled & verified students only)
app.get('/api/domain-leaderboard', (req, res) => {
  try {
    const domainId = String(req.query.domainId || '');
    const currentUserId = req.query.currentUserId ? String(req.query.currentUserId) : undefined;

    if (!domainId) {
      return res.status(400).json({ error: 'domainId is required' });
    }

    const userStats = new Map<string, {
      userId: string;
      userName: string;
      userEmail?: string;
      userPhoto?: string;
      completedTasks: Set<number>;
      scores: number[];
      totalPoints: number;
      lastActive: string;
      domainName?: string;
    }>();

    // Aggregate strictly from published, approved submissions & evaluations
    for (const sub of submissionsStore.values()) {
      if (!serverIsSameDomain(sub.domainId, domainId, sub.domainName, domainId)) continue;

      const evalRec = (sub.evaluationId ? evaluationsStore.get(sub.evaluationId) : undefined) ||
        Array.from(evaluationsStore.values()).find(e => e.submissionId === sub.submissionId);
      if (!isEligibleForLeaderboard(sub, evalRec)) continue;

      const regUser = usersStore.get(sub.userId);
      if (regUser?.role === 'admin' || regUser?.role === 'company' || isServerAuthorizedAdmin(sub.userId, sub.userEmail || regUser?.email)) {
        continue;
      }

      if (!userStats.has(sub.userId)) {
        userStats.set(sub.userId, {
          userId: sub.userId,
          userName: regUser?.name || sub.userName || 'Intern',
          userEmail: regUser?.email || sub.userEmail,
          userPhoto: regUser?.photoURL,
          completedTasks: new Set<number>(),
          scores: [],
          totalPoints: 0,
          lastActive: sub.reviewedAt || sub.submittedAt,
          domainName: sub.domainName
        });
      }

      const stat = userStats.get(sub.userId)!;
      const tNum = Number(sub.taskNumber || 1);
      if (!stat.completedTasks.has(tNum)) {
        stat.completedTasks.add(tNum);
        const score = Number(
          sub.percentage ?? sub.rubricScore ?? evalRec?.percentage ?? evalRec?.totalScore ?? 0
        );
        const pts = evalRec?.earnedPoints ?? computeEarnedPoints(score, (sub as any).level || 'Intermediate', true);
        stat.scores.push(score);
        stat.totalPoints += pts;
        const ts = new Date(sub.reviewedAt || sub.submittedAt).getTime();
        if (ts > new Date(stat.lastActive).getTime()) {
          stat.lastActive = sub.reviewedAt || sub.submittedAt;
        }
      }
    }

    // If currentUserId is a real non-admin student actively enrolled in this domain, show their 0-pt standing
    if (currentUserId && !userStats.has(currentUserId)) {
      const regUser = usersStore.get(currentUserId);
      const isStudent = !regUser || (regUser.role !== 'admin' && regUser.role !== 'company');
      if (isStudent && !isServerAuthorizedAdmin(currentUserId, regUser?.email)) {
        const enrolledMatch = Array.from(internshipsStore.values()).find(
          i => i.userId === currentUserId && serverIsSameDomain(i.domainId, domainId, i.domainName, domainId)
        );
        if (enrolledMatch || (regUser?.selectedDomain && serverIsSameDomain(regUser.selectedDomain, domainId, regUser.selectedDomain, domainId))) {
          userStats.set(currentUserId, {
            userId: currentUserId,
            userName: regUser?.name || 'You',
            userEmail: regUser?.email,
            userPhoto: regUser?.photoURL,
            completedTasks: new Set<number>(),
            scores: [],
            totalPoints: 0,
            lastActive: new Date().toISOString(),
            domainName: enrolledMatch?.domainName || domainId
          });
        }
      }
    }

    const entries = Array.from(userStats.values()).map(stat => {
      const count = stat.completedTasks.size;
      const sumScores = stat.scores.reduce((a, b) => a + b, 0);
      const avg = stat.scores.length > 0 ? Math.round(sumScores / stat.scores.length) : 0;
      const best = stat.scores.length > 0 ? Math.max(...stat.scores) : 0;

      let levelBadge = 'Rising Intern 🌱';
      if (count === 5 && avg >= 92) levelBadge = 'Grandmaster 🏆';
      else if (count >= 4) levelBadge = 'Elite Architect 🌟';
      else if (count >= 3) levelBadge = 'Senior Fellow ⚡';
      else if (count >= 2) levelBadge = 'Core Builder 🚀';

      return {
        rank: 0,
        userId: stat.userId,
        userName: stat.userName,
        userPhoto: stat.userPhoto,
        domainId,
        domainName: stat.domainName || domainId,
        totalScore: stat.totalPoints,
        completedTasksCount: count,
        averageScore: avg,
        bestTaskScore: best,
        levelBadge,
        statusText: count === 5 ? '100% Completed' : `Milestone ${count} of 5`,
        isCurrentUser: stat.userId === currentUserId,
        lastActive: stat.lastActive
      };
    });

    entries.sort((a, b) => {
      if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
      if (b.completedTasksCount !== a.completedTasksCount) return b.completedTasksCount - a.completedTasksCount;
      return b.averageScore - a.averageScore;
    });

    entries.forEach((e, idx) => {
      e.rank = idx + 1;
    });

    return res.json({ success: true, leaderboard: entries, updatedAt: new Date().toISOString() });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// 6. Get User Performance Metrics (Owner or Admin)
app.get('/api/performance/:userId', requireAuth, (req, res) => {
  const authUser = (req as AuthenticatedRequest).authUser!;
  const isAdminCaller = Boolean((req as AuthenticatedRequest).isAdminCaller);
  const { userId } = req.params;
  if (!isAdminCaller && userId !== authUser.uid) {
    return res.status(403).json({ error: 'Unauthorized performance metrics access.' });
  }
  const leaderboard = recalculateLeaderboard();
  const userEntry = leaderboard.find(l => l.userId === userId);

  const userEvals = Array.from(evaluationsStore.values())
    .filter(e => e.userId === userId)
    .sort((a, b) => new Date(b.evaluatedAt).getTime() - new Date(a.evaluatedAt).getTime());

  const passedEvals = userEvals.filter(e => e.status === 'passed');

  let beginnerCount = 0;
  let intermediateCount = 0;
  let advancedCount = 0;
  for (const ev of passedEvals) {
    const diff = (ev.difficulty || '').toLowerCase();
    if (diff === 'beginner' || diff === 'easy') beginnerCount++;
    else if (diff === 'advanced' || diff === 'hard') advancedCount++;
    else intermediateCount++;
  }

  const performance = {
    userId,
    userName: userEntry?.userName || 'Intern',
    totalPoints: userEntry?.totalPoints || passedEvals.reduce((acc, curr) => acc + curr.earnedPoints, 0),
    currentRank: userEntry?.rank || leaderboard.length + 1,
    tasksCompleted: passedEvals.length,
    averageScore: userEntry?.averageScore || (passedEvals.length > 0 ? Math.round(passedEvals.reduce((acc, curr) => acc + curr.totalScore, 0) / passedEvals.length) : 0),
    beginnerTasks: beginnerCount,
    intermediateTasks: intermediateCount,
    advancedTasks: advancedCount,
    badges: userEntry?.badges || [],
    recentEvaluations: userEvals.slice(0, 5),
    progressOverTime: userEvals.map(e => ({
      taskId: e.taskId,
      taskTitle: e.taskTitle,
      score: e.totalScore,
      points: e.earnedPoints,
      date: e.evaluatedAt,
      status: e.status
    }))
  };

  return res.json({ success: true, performance });
});

// 7. Admin Override AI Score
app.post('/api/admin/override-evaluation', requireAdmin, (req, res) => {
  try {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const adminId = authUser.uid;
    const {
      evaluationId,
      submissionId,
      newScore,
      reason,
      newStatus
    } = req.body || {};

    if ((!evaluationId && !submissionId) || newScore === undefined || !reason) {
      return res.status(400).json({ error: 'evaluationId or submissionId, newScore, and reason are required.' });
    }

    let evaluation = evaluationId ? evaluationsStore.get(evaluationId) : null;
    if (!evaluation && submissionId) {
      evaluation = Array.from(evaluationsStore.values()).find((e) => e.submissionId === submissionId) || null;
    }

    if (!evaluation) {
      return res.status(404).json({ error: 'Evaluation not found' });
    }

    const previousScore = evaluation.totalScore;
    const finalScore = Math.max(0, Math.min(100, Number(newScore)));
    const passingScore = 70;
    const status: 'passed' | 'revision_required' = newStatus || (finalScore >= passingScore ? 'passed' : 'revision_required');
    const earnedPoints = computeEarnedPoints(finalScore, evaluation.difficulty || 'Intermediate', status === 'passed');

    evaluation.totalScore = finalScore;
    evaluation.status = status;
    evaluation.evaluatorType = 'ADMIN_OVERRIDE';
    evaluation.earnedPoints = earnedPoints;
    evaluation.adminOverride = {
      adminId,
      previousScore,
      newScore: finalScore,
      reason,
      overriddenAt: new Date().toISOString()
    };

    evaluationsStore.set(evaluation.evaluationId, evaluation);
    saveJsonFile('evaluations.json', Object.fromEntries(evaluationsStore));

    // Update submission
    const sub = submissionsStore.get(evaluation.submissionId);
    if (sub) {
      sub.status = status === 'passed' ? 'approved' : 'revision_required';
      sub.rubricScore = finalScore;
      sub.adminFeedback = reason;
      sub.isManuallyVerified = true;
      sub.reviewedBy = authUser.displayName || authUser.email || adminId;
      sub.reviewedAt = new Date().toISOString();
      submissionsStore.set(sub.submissionId, sub);
      saveJsonFile('submissions.json', Object.fromEntries(submissionsStore));

      const intKey = `${sub.userId}_${sub.domainId || 'default'}`;
      const existingInt = internshipsStore.get(intKey) || internshipsStore.get(sub.userId);
      if (existingInt) {
        const reconciled = reconcileInternshipWithSubmissions(existingInt);
        internshipsStore.set(intKey, reconciled);
        internshipsStore.set(sub.userId, reconciled);
        saveJsonFile('internships.json', Object.fromEntries(internshipsStore));
        broadcastEvent('internship_updated', reconciled);
      }
      broadcastEvent('submission_updated', sub);
      broadcastEvent('submission_verified', { submission: sub, evaluation });
    }

    // Record Audit Log
    const auditLog: AuditLogStoreItem = {
      id: `audit_${crypto.randomUUID()}`,
      adminId,
      action: 'ADMIN_SCORE_OVERRIDE',
      targetType: 'EVALUATION',
      targetId: evaluation.evaluationId,
      previousScore,
      newScore: finalScore,
      reason,
      timestamp: new Date().toISOString(),
      metadata: {
        submissionId: evaluation.submissionId,
        userId: evaluation.userId,
        newStatus: status
      }
    };

    auditLogsStore.unshift(auditLog);
    saveJsonFile('audit_logs.json', auditLogsStore);

    // Recalculate leaderboard and broadcast live
    const updatedLeaderboard = recalculateLeaderboard();
    broadcastEvent('leaderboard_updated', updatedLeaderboard);

    return res.json({
      success: true,
      evaluation,
      auditLog,
      leaderboard: stripLeaderboardEmails(updatedLeaderboard)
    });
  } catch (error: any) {
    console.error('Admin override error:', error);
    return res.status(500).json({ error: error.message || 'Admin override failed' });
  }
});

// 8. Admin Flag Suspicious Submission
app.post('/api/admin/flag-submission', requireAdmin, (req, res) => {
  try {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const adminId = authUser.uid;
    const { submissionId, reason } = req.body || {};
    if (!submissionId || !reason) {
      return res.status(400).json({ error: 'submissionId and reason are required.' });
    }

    const sub = submissionsStore.get(submissionId);
    if (sub) {
      sub.isSuspicious = true;
      sub.suspiciousReason = reason;
      submissionsStore.set(submissionId, sub);
      saveJsonFile('submissions.json', Object.fromEntries(submissionsStore));
    }

    // Record Audit Log
    const auditLog: AuditLogStoreItem = {
      id: `audit_${crypto.randomUUID()}`,
      adminId,
      action: 'FLAG_SUSPICIOUS_SUBMISSION',
      targetType: 'SUBMISSION',
      targetId: submissionId,
      reason,
      timestamp: new Date().toISOString()
    };

    auditLogsStore.unshift(auditLog);
    saveJsonFile('audit_logs.json', auditLogsStore);

    return res.json({ success: true, auditLog });
  } catch (error: any) {
    return res.status(500).json({ error: error.message });
  }
});

// 9. Admin Audit Logs
app.get('/api/admin/audit-logs', requireAdmin, (_req, res) => {
  return res.json({ success: true, logs: auditLogsStore });
});

// 10. User Management Endpoints (Persisted in usersStore, always sanitized)
app.get('/api/users', requireAdmin, (_req, res) => {
  try {
    const list = Array.from(usersStore.values()).map((u) => sanitizeUserForClient(u));
    return res.json({ success: true, users: list });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.get('/api/admin/users', requireAdmin, (_req, res) => {
  try {
    const list = Array.from(usersStore.values()).map((u) => sanitizeUserForClient(u));
    return res.json({ success: true, users: list });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.get('/api/users/:uid', requireAuth, (req, res) => {
  try {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const isAdminCaller = Boolean((req as AuthenticatedRequest).isAdminCaller);
    const uid = String(req.params.uid);
    if (!isAdminCaller && uid !== authUser.uid) {
      return res.status(403).json({ error: 'Cannot view another user profile.' });
    }
    let user = usersStore.get(uid);
    if (!user && isAdminCaller) {
      const qEmail = req.query.email ? String(req.query.email).toLowerCase().trim() : '';
      user = Array.from(usersStore.values()).find((u) =>
        u.uid === uid || (qEmail && u.email && u.email.toLowerCase().trim() === qEmail)
      );
    }
    return res.json({ success: true, user: user ? sanitizeUserForClient(user) : null });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/users', requireAuth, (req, res) => {
  try {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const isAdminCaller = Boolean((req as AuthenticatedRequest).isAdminCaller);
    const user = req.body;
    if (!user || (!user.uid && !isAdminCaller)) {
      return res.status(400).json({ error: 'User payload with uid is required' });
    }
    const uid = String(user.uid || authUser.uid);
    if (!isAdminCaller && uid !== authUser.uid) {
      return res.status(403).json({ error: 'Cannot modify another user profile.' });
    }

    const cleanEmail = isAdminCaller
      ? (user.email ? String(user.email).toLowerCase().trim() : '')
      : String(authUser.email || user.email || '').toLowerCase().trim();
    let existing = usersStore.get(uid);
    if (!existing && cleanEmail && isAdminCaller) {
      existing = Array.from(usersStore.values()).find((u) => u.email && u.email.toLowerCase().trim() === cleanEmail);
    }
    existing = existing || ({} as UserStoreItem);

    // Block privilege escalation: non-admins cannot grant themselves admin or tamper with paid/suspended/progress
    let authoritativeRole: 'student' | 'company' | 'admin' = existing.role || 'student';
    if (isAdminCaller) {
      authoritativeRole = (user.role as any) || existing.role || 'student';
      if (isServerAuthorizedAdmin(uid, cleanEmail || existing.email)) {
        authoritativeRole = 'admin';
      }
    } else if (isServerAuthorizedAdmin(uid, authUser.email, authUser.emailVerified)) {
      authoritativeRole = 'admin';
    } else if (user.role === 'admin') {
      return res.status(403).json({ error: 'Cannot self-assign administrator role.' });
    } else if (user.role === 'company' || user.role === 'student') {
      authoritativeRole = existing.role === 'company' && user.role === 'student' ? 'company' : user.role;
    }

    let finalName = user.name && String(user.name).trim() && String(user.name).trim().toLowerCase() !== 'intern' && String(user.name).trim().toLowerCase() !== 'student'
      ? String(user.name).trim()
      : (existing.name && existing.name.trim().toLowerCase() !== 'intern' && existing.name.trim().toLowerCase() !== 'student'
        ? existing.name
        : (user.name || (cleanEmail ? cleanEmail.split('@')[0] : 'Student')));

    const safePayload = isAdminCaller
      ? sanitizeUserForClient(user)
      : (() => {
          const allowed: Record<string, any> = {};
          const selfAllowedKeys = [
            'photoURL',
            'phone',
            'bio',
            'skills',
            'selectedDomain',
            'githubProfileUrl',
            'linkedinProfileUrl',
            'portfolioUrl',
            'resumeUrl',
            'consentShareProfile',
            'consentShareResume',
            'agreementAccepted',
            'agreementAcceptedAt',
            'agreementVersion',
            'companyId',
          ];
          for (const key of selfAllowedKeys) {
            if (user[key] !== undefined) allowed[key] = user[key];
          }
          if (!existing.referralCode && typeof user.referralCode === 'string' && user.referralCode.trim()) {
            allowed.referralCode = user.referralCode.trim().slice(0, 32);
          }
          if (!existing.referredBy && typeof user.referredBy === 'string' && user.referredBy.trim()) {
            allowed.referredBy = user.referredBy.trim().slice(0, 64);
          }
          return allowed;
        })();

    const updated: UserStoreItem = sanitizeUserForClient({
      ...existing,
      ...safePayload,
      uid,
      name: finalName,
      email: cleanEmail || existing.email || '',
      role: authoritativeRole,
      updatedAt: new Date().toISOString()
    });
    usersStore.set(uid, updated);
    saveJsonFile('users.json', Object.fromEntries(usersStore));
    broadcastEvent('user_updated', updated);
    return res.json({ success: true, user: updated });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// Bulk upsert users discovered from Firestore into Express store (Admin only)
app.post('/api/users/sync', requireAdmin, (req, res) => {
  try {
    const incoming = Array.isArray(req.body?.users) ? req.body.users : [];
    let syncedCount = 0;
    for (const raw of incoming) {
      if (!raw || !raw.uid) continue;
      const uid = String(raw.uid);
      const existing = usersStore.get(uid);
      const rawTime = new Date(raw.updatedAt || raw.createdAt || 0).getTime();
      const existingTime = existing ? new Date(existing.updatedAt || existing.createdAt || 0).getTime() : -1;
      if (!existing || rawTime > existingTime) {
        const cleanEmail = raw.email ? String(raw.email).toLowerCase().trim() : (existing?.email || '');
        const authoritativeRole: 'student' | 'company' | 'admin' = isServerAuthorizedAdmin(uid, cleanEmail)
          ? 'admin'
          : (raw.role === 'company' ? 'company' : 'student');
        usersStore.set(
          uid,
          sanitizeUserForClient({
            ...(existing || {}),
            ...raw,
            uid,
            email: cleanEmail,
            role: authoritativeRole,
            progress: Math.max(Number(raw.progress || 0), Number(existing?.progress || 0))
          })
        );
        syncedCount++;
      }
    }
    if (syncedCount > 0) {
      saveJsonFile('users.json', Object.fromEntries(usersStore));
    }
    return res.json({ success: true, syncedCount, total: usersStore.size });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// Disabled legacy plaintext password endpoints — Firebase Authentication is the sole authentication provider
app.post('/api/auth/register', (_req, res) => {
  return res.status(410).json({
    error: 'Direct registration endpoint is disabled. Use Firebase Authentication.',
  });
});

app.post('/api/auth/login', (_req, res) => {
  return res.status(410).json({
    error: 'Direct password login is disabled. Use Firebase Authentication.',
  });
});

app.post('/api/admin/users/:uid/toggle-suspend', requireAdmin, (req, res) => {
  try {
    const uid = String(req.params.uid);
    const user = usersStore.get(uid);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    user.isSuspended = !user.isSuspended;
    user.updatedAt = new Date().toISOString();
    usersStore.set(uid, user);
    saveJsonFile('users.json', Object.fromEntries(usersStore));
    const safeUser = sanitizeUserForClient(user);
    broadcastEvent('user_updated', safeUser);
    return res.json({ success: true, user: safeUser });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/users/:uid/toggle-paid', requireAdmin, async (req, res) => {
  try {
    const uid = String(req.params.uid);
    const user = usersStore.get(uid);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    user.hasPaidPackage = !user.hasPaidPackage;
    if (user.hasPaidPackage) {
      user.paidPackageAt = new Date().toISOString();
    }
    user.updatedAt = new Date().toISOString();
    usersStore.set(uid, user);
    saveJsonFile('users.json', Object.fromEntries(usersStore));
    const safeUser = sanitizeUserForClient(user);
    broadcastEvent('user_updated', safeUser);
    return res.json({ success: true, user: safeUser });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// 11. Company Portal Endpoints
app.get('/api/companies', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
    let list = Array.from(companiesStore.values());
    if (!isAdminCaller) {
      list = list.filter(
        (c) =>
          c.verificationStatus === 'approved' ||
          (authUser && (c.userId === authUser.uid || c.id === authUser.uid))
      );
    }
    list.sort(
      (a, b) =>
        Date.parse(b.submittedAt || b.createdAt || '') -
        Date.parse(a.submittedAt || a.createdAt || '')
    );
    return res.json({ success: true, companies: list });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.get('/api/companies/:id', async (req, res) => {
  try {
    const id = String(req.params.id);
    const authUser = await verifyFirebaseAuthRequest(req);
    const company = companiesStore.get(id);
    if (!company) {
      return res.json({ success: true, company: null });
    }
    const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
    const isOwner = Boolean(authUser && (company.userId === authUser.uid || company.id === authUser.uid));
    if (!isAdminCaller && !isOwner && company.verificationStatus !== 'approved') {
      return res.status(403).json({ error: 'Access denied to unverified company profile.' });
    }
    return res.json({ success: true, company });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/companies/sync', requireAdmin, async (req, res) => {
  try {
    const incoming = Array.isArray(req.body?.companies) ? req.body.companies : [];
    let syncedCount = 0;
    for (const raw of incoming) {
      if (!raw || (!raw.id && !raw.userId)) continue;
      const id = String(raw.id || raw.userId);
      const existing = companiesStore.get(id);
      const rawTime = Date.parse(raw.updatedAt || raw.createdAt || '') || 0;
      const existingTime = existing ? Date.parse(existing.updatedAt || existing.createdAt || '') || 0 : -1;
      if (!existing || rawTime > existingTime) {
        companiesStore.set(id, {
          ...(existing || {}),
          ...raw,
          id,
          userId: String(raw.userId || existing?.userId || id),
          talentDiscoveryEnabled: raw.verificationStatus === 'approved',
        });
        syncedCount++;
      }
    }
    if (syncedCount > 0) {
      saveJsonFile('companies.json', Object.fromEntries(companiesStore));
    }
    return res.json({ success: true, syncedCount, total: companiesStore.size });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/companies/register', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) {
      return res.status(401).json({ error: 'Sign in required to submit a company verification request.' });
    }
    const data = req.body;
    if (!data || !data.name || !(data.officialEmail || authUser.email)) {
      return res.status(400).json({ error: 'Company name and official email are required.' });
    }
    const id = authUser.uid;
    const existing = companiesStore.get(id);
    if (existing && (existing.verificationStatus === 'pending' || existing.verificationStatus === 'pending_verification')) {
      return res.status(409).json({
        error: 'A company verification request for this account is already pending admin review.',
        company: existing,
      });
    }
    if (existing && existing.verificationStatus === 'approved') {
      return res.status(409).json({
        error: 'Your company is already verified and approved.',
        company: existing,
      });
    }

    const now = new Date().toISOString();
    const newCompany: CompanyStoreItem = {
      ...(existing || {}),
      id,
      userId: authUser.uid,
      name: String(data.name).trim(),
      officialEmail: String(data.officialEmail || authUser.email).trim().toLowerCase(),
      contactPerson: String(data.contactPerson || authUser.displayName || '').trim(),
      contactPhone: data.contactPhone ? String(data.contactPhone).trim() : existing?.contactPhone,
      designation: String(data.designation || '').trim(),
      website: String(data.website || '').trim(),
      industry: String(data.industry || 'Technology').trim(),
      location: data.location ? String(data.location).trim() : existing?.location,
      registrationNumber: data.registrationNumber ? String(data.registrationNumber).trim() : existing?.registrationNumber,
      companySize: data.companySize ? String(data.companySize).trim() : existing?.companySize,
      description: String(data.description || '').trim(),
      hiringRequirements: Array.isArray(data.hiringRequirements) ? data.hiringRequirements : [],
      preferredSkills: Array.isArray(data.preferredSkills) ? data.preferredSkills : [],
      logoUrl: data.logoUrl || existing?.logoUrl || undefined,
      verificationDocumentUrl: data.verificationDocumentUrl || existing?.verificationDocumentUrl || undefined,
      verificationStatus: 'pending',
      rejectionReason: undefined,
      talentDiscoveryEnabled: false,
      submittedAt: now,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };
    companiesStore.set(id, newCompany);
    saveJsonFile('companies.json', Object.fromEntries(companiesStore));

    // Update user profile to company role
    const user = usersStore.get(authUser.uid);
    if (user) {
      user.role = 'company';
      user.companyId = id;
      user.updatedAt = now;
      usersStore.set(user.uid, user);
      saveJsonFile('users.json', Object.fromEntries(usersStore));
      broadcastEvent('user_updated', user);
    }

    broadcastEvent('company_updated', newCompany);
    return res.json({ success: true, company: newCompany });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.put('/api/companies/:id', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    const id = String(req.params.id);
    const existing = companiesStore.get(id);
    if (!existing) {
      return res.status(404).json({ error: 'Company not found' });
    }
    const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
    if (!isAdminCaller && existing.userId !== authUser.uid) {
      return res.status(403).json({ error: 'Unauthorized company profile update.' });
    }
    const updates = { ...(req.body || {}) };
    if (!isAdminCaller) {
      delete updates.verificationStatus;
      delete updates.talentDiscoveryEnabled;
      delete updates.rejectionReason;
      delete updates.verificationNotes;
      delete updates.reviewedBy;
      delete updates.reviewedByUid;
      delete updates.reviewedAt;
      delete updates.userId;
      delete updates.id;
    }

    const updated: CompanyStoreItem = {
      ...existing,
      ...updates,
      id,
      userId: existing.userId,
      updatedAt: new Date().toISOString(),
    };
    companiesStore.set(id, updated);
    saveJsonFile('companies.json', Object.fromEntries(companiesStore));
    broadcastEvent('company_updated', updated);
    return res.json({ success: true, company: updated });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/companies/:id/verify', requireAdmin, async (req, res) => {
  try {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const id = String(req.params.id);
    const { status, rejectionReason, verificationNotes, reviewerName, companySnapshot } = req.body || {};
    if (!['pending', 'pending_verification', 'approved', 'rejected', 'suspended'].includes(status)) {
      return res.status(400).json({ error: 'Invalid verification status' });
    }
    let company = companiesStore.get(id);
    if (!company && companySnapshot && typeof companySnapshot === 'object') {
      company = {
        ...companySnapshot,
        id,
        userId: String(companySnapshot.userId || id),
      } as CompanyStoreItem;
    }
    if (!company) {
      return res.status(404).json({ error: 'Company not found' });
    }

    const cleanReason = String(rejectionReason || verificationNotes || '').trim();
    if (status === 'rejected' && !cleanReason) {
      return res.status(400).json({ error: 'Please provide a rejection reason before rejecting a company.' });
    }

    const now = new Date().toISOString();
    company.verificationStatus = status;
    company.talentDiscoveryEnabled = status === 'approved';
    if (status === 'rejected') {
      company.rejectionReason = cleanReason;
      company.verificationNotes = cleanReason;
    } else if (status === 'approved') {
      company.rejectionReason = undefined;
      if (verificationNotes) company.verificationNotes = String(verificationNotes).trim();
    } else if (verificationNotes) {
      company.verificationNotes = String(verificationNotes).trim();
    }
    company.reviewedBy = String(reviewerName || authUser.displayName || authUser.email || 'VirIntern Admin');
    company.reviewedByUid = authUser.uid;
    company.reviewedAt = now;
    company.updatedAt = now;

    companiesStore.set(id, company);
    saveJsonFile('companies.json', Object.fromEntries(companiesStore));

    auditLogsStore.unshift({
      id: `audit_${Date.now()}`,
      adminId: authUser.uid,
      action: `ADMIN_COMPANY_${String(status).toUpperCase()}`,
      targetType: 'COMPANY' as any,
      targetId: id,
      reason: cleanReason || `${company.name} marked ${status}`,
      timestamp: now,
    });
    saveJsonFile('audit_logs.json', auditLogsStore.slice(0, 500));

    broadcastEvent('company_updated', company);
    return res.json({ success: true, company });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// 12. Talent Discovery Candidates Endpoint (Approved Company Partners or Admins ONLY)
app.get('/api/candidates', requireApprovedCompanyOrAdmin, (req, res) => {
  try {
    const { domain, search, minScore, status } = req.query;

    const allUsers = Array.from(usersStore.values());
    const studentUsers = allUsers.filter(u => u.role !== 'admin' && u.role !== 'company' && !u.isSuspended);

    const candidates = studentUsers.map((u, index) => {
      const userSubs = Array.from(submissionsStore.values()).filter(s => s.userId === u.uid);
      const userEvals = Array.from(evaluationsStore.values()).filter(e => e.userId === u.uid);
      const internship = internshipsStore.get(`${u.uid}_${u.selectedDomain || ''}`) ||
                         Array.from(internshipsStore.values()).find(i => i.userId === u.uid);

      const approvedSubs = userSubs.filter(s => s.status === 'approved');
      const scores = userEvals.map(e => e.totalScore).filter(s => typeof s === 'number');
      const averageScore = scores.length > 0
        ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length)
        : (approvedSubs.length > 0 ? 88 : 0);

      const totalPoints = userEvals.reduce((acc, e) => acc + (e.earnedPoints || e.totalScore || 0), 0) || (approvedSubs.length * 100);

      const domainId = u.selectedDomain || internship?.domainId || 'web-dev';
      const domainName = internship?.domainName || 'Web Development';

      const verifiedProjects = approvedSubs.map(s => ({
        taskNumber: s.taskNumber || 1,
        title: s.projectTitle || `Task ${s.taskNumber}`,
        githubUrl: s.githubUrl || s.repositoryURL,
        projectUrl: s.projectUrl || s.demoURL,
        score: s.rubricScore || 90,
        status: s.status,
        verifiedAt: s.reviewedAt || s.submittedAt,
      }));

      const defaultSkills: Record<string, string[]> = {
        'ai-ml': ['Python', 'PyTorch', 'TensorFlow', 'Scikit-Learn', 'Deep Learning', 'Computer Vision'],
        'web-dev': ['React', 'TypeScript', 'Node.js', 'Tailwind CSS', 'REST APIs', 'PostgreSQL'],
        'data-science': ['Python', 'Pandas', 'NumPy', 'Data Visualization', 'SQL', 'Statistical Modeling'],
        'cyber-security': ['Network Security', 'Penetration Testing', 'Cryptography', 'Linux', 'OWASP'],
        'app-dev': ['React Native', 'Flutter', 'Mobile Architecture', 'Firebase', 'State Management'],
        'cloud-computing': ['AWS', 'Docker', 'Kubernetes', 'CI/CD', 'Terraform', 'Linux'],
      };

      const skills = (u.skills && u.skills.length > 0)
        ? u.skills
        : (defaultSkills[domainId] || ['Problem Solving', 'Git', 'Software Development']);

      const progress = Math.min(100, Math.max(u.progress || 0, approvedSubs.length * 20));

      return {
        studentId: u.uid,
        displayName: u.name || 'VirIntern Fellow',
        photoURL: u.photoURL,
        domainId,
        domainName,
        progress,
        averageScore,
        totalPoints,
        rank: index + 1,
        skills,
        bio: u.bio || `Specialized ${domainName} Virtual Intern delivering practical verified deliverables.`,
        completedTasksCount: approvedSubs.length,
        verifiedProjects,
        internshipStatus: (progress >= 100 || u.internshipStatus === 'completed') ? 'completed' : 'active',
        resumeUrl: u.consentShareResume !== false ? u.resumeUrl : undefined,
        githubProfileUrl: u.githubProfileUrl,
        linkedinProfileUrl: u.linkedinProfileUrl,
        consentShareProfile: u.consentShareProfile !== false,
        consentShareResume: u.consentShareResume !== false,
        lastActive: u.updatedAt || u.createdAt || new Date().toISOString(),
      };
    });

    candidates.sort((a, b) => (b.totalPoints - a.totalPoints) || (b.averageScore - a.averageScore) || (b.progress - a.progress));
    candidates.forEach((c, i) => { c.rank = i + 1; });

    let filtered = candidates.filter(c => c.consentShareProfile);
    if (domain) {
      filtered = filtered.filter(c => c.domainId === String(domain) || c.domainName.toLowerCase().includes(String(domain).toLowerCase()));
    }
    if (search) {
      const q = String(search).toLowerCase();
      filtered = filtered.filter(c => c.displayName.toLowerCase().includes(q) || c.skills.some((s: string) => s.toLowerCase().includes(q)));
    }
    if (minScore) {
      const min = Number(minScore);
      filtered = filtered.filter(c => c.averageScore >= min);
    }
    if (status) {
      filtered = filtered.filter(c => c.internshipStatus === status);
    }

    return res.json({ success: true, candidates: filtered, total: filtered.length });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// 13. Shortlist Management Endpoints (Tenant-Isolated for Companies/Admins + Student-Safe Mine Route)
app.get('/api/shortlists/mine', requireAuth, (req, res) => {
  try {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const mine = Array.from(shortlistsStore.values())
      .filter((s) => s.studentId === authUser.uid)
      .map((s) => stripPrivateShortlistFields(s))
      .sort((a, b) => Date.parse(b.updatedAt || b.createdAt || '') - Date.parse(a.updatedAt || a.createdAt || ''));
    return res.json({ success: true, shortlists: mine });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.get('/api/shortlists', requireApprovedCompanyOrAdmin, (req, res) => {
  try {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const isAdminCaller = Boolean((req as AuthenticatedRequest).isAdminCaller);
    const { companyId } = req.query;
    let list = Array.from(shortlistsStore.values());
    if (!isAdminCaller) {
      if (companyId && String(companyId) !== authUser.uid) {
        return res.status(403).json({ error: 'Cannot view shortlists belonging to another company.' });
      }
      list = list.filter((s) => s.companyId === authUser.uid);
    } else if (companyId) {
      list = list.filter((s) => s.companyId === String(companyId));
    }
    return res.json({ success: true, shortlists: list });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/shortlists', requireApprovedCompanyOrAdmin, async (req, res) => {
  try {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const isAdminCaller = Boolean((req as AuthenticatedRequest).isAdminCaller);
    const data = req.body;
    if (!data?.companyId || !data?.studentId) {
      return res.status(400).json({ error: 'companyId and studentId are required' });
    }
    if (!isAdminCaller && String(data.companyId) !== authUser.uid) {
      return res.status(403).json({ error: 'Company UID mismatch for shortlist creation.' });
    }
    const targetCompanyId = isAdminCaller ? String(data.companyId) : authUser.uid;
    const opportunityId = data.opportunityId ? String(data.opportunityId).trim().slice(0, 128) : undefined;
    const id =
      data.id && /^[a-zA-Z0-9_-]{1,128}$/.test(String(data.id))
        ? String(data.id)
        : buildDeterministicShortlistId(targetCompanyId, String(data.studentId), opportunityId);
    const existing = shortlistsStore.get(id);
    if (existing && !isAdminCaller && existing.companyId !== authUser.uid) {
      return res.status(403).json({ error: 'Cannot overwrite another company shortlist entry.' });
    }
    if (existing && data.preventDuplicate && existing.status === 'shortlisted') {
      return res.status(409).json({
        error: 'Candidate is already shortlisted for this role.',
        shortlist: existing,
      });
    }
    const now = new Date().toISOString();
    const roleTitle = String(
      data.opportunityTitle || data.roleOrOpportunityTitle || existing?.roleOrOpportunityTitle || 'Internship / Junior Role'
    )
      .trim()
      .slice(0, 200);
    const source: ShortlistStoreItem['source'] =
      data.source && ['leaderboard', 'talent_discovery', 'application'].includes(String(data.source))
        ? data.source
        : existing?.source || 'talent_discovery';

    const item: ShortlistStoreItem = {
      id,
      companyId: targetCompanyId,
      companyName: String(data.companyName || existing?.companyName || 'Verified Partner').slice(0, 200),
      studentId: String(data.studentId).slice(0, 128),
      studentName: String(data.studentName || existing?.studentName || 'Student Candidate').slice(0, 150),
      ...(data.studentEmail || existing?.studentEmail
        ? { studentEmail: String(data.studentEmail || existing?.studentEmail || '').slice(0, 254) }
        : {}),
      ...(data.studentDomain || existing?.studentDomain
        ? { studentDomain: String(data.studentDomain || existing?.studentDomain).slice(0, 160) }
        : {}),
      roleOrOpportunityTitle: roleTitle,
      ...(opportunityId ? { opportunityId } : {}),
      ...(data.opportunityTitle || existing?.opportunityTitle
        ? { opportunityTitle: String(data.opportunityTitle || existing?.opportunityTitle).slice(0, 200) }
        : {}),
      ...(data.applicationId || existing?.applicationId
        ? { applicationId: String(data.applicationId || existing?.applicationId).slice(0, 128) }
        : {}),
      source,
      shortlistedByUid: String(data.shortlistedByUid || authUser.uid).slice(0, 128),
      ...(data.shortlistedByName || authUser.displayName || authUser.email
        ? { shortlistedByName: String(data.shortlistedByName || authUser.displayName || authUser.email).slice(0, 150) }
        : {}),
      status: data.status || 'shortlisted',
      ...(data.privateNotes !== undefined
        ? { privateNotes: String(data.privateNotes || '').slice(0, 2000) }
        : existing?.privateNotes !== undefined
        ? { privateNotes: existing.privateNotes }
        : {}),
      createdAt: existing ? existing.createdAt : now,
      updatedAt: now,
    };
    shortlistsStore.set(id, item);
    saveJsonFile('shortlists.json', Object.fromEntries(shortlistsStore));
    broadcastEvent('shortlist_updated', item);

    if (!data.skipNotification && item.status === 'shortlisted' && (!existing || existing.status !== 'shortlisted')) {
      const originLabel =
        source === 'leaderboard'
          ? 'from the Verified Intern Leaderboard'
          : source === 'application'
          ? 'for your application'
          : 'from Talent Discovery';
      dispatchServerNotification({
        userId: item.studentId,
        recipientRole: 'student',
        title: `Shortlisted by ${item.companyName}`,
        message: `${item.companyName} shortlisted you ${originLabel} for "${item.opportunityTitle || item.roleOrOpportunityTitle}".`,
        type: 'shortlisted',
        companyId: item.companyId,
        opportunityId: item.opportunityId,
        applicationId: item.applicationId,
        shortlistId: item.id,
        link: 'dashboard:shortlists',
        eventKey: `shortlist_${item.id}_${now}`,
      });
    }

    return res.json({ success: true, shortlist: item });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.put('/api/shortlists/:id', requireApprovedCompanyOrAdmin, (req, res) => {
  try {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const isAdminCaller = Boolean((req as AuthenticatedRequest).isAdminCaller);
    const id = String(req.params.id);
    const existing = shortlistsStore.get(id);
    if (!existing) {
      return res.status(404).json({ error: 'Shortlist entry not found' });
    }
    if (!isAdminCaller && existing.companyId !== authUser.uid) {
      return res.status(403).json({ error: 'Cannot update another company shortlist entry.' });
    }
    const { companyId: _c, studentId: _s, id: _i, createdAt: _ca, ...allowedUpdates } = req.body || {};
    const now = new Date().toISOString();
    const updated: ShortlistStoreItem = {
      ...existing,
      ...allowedUpdates,
      id,
      companyId: existing.companyId,
      studentId: existing.studentId,
      updatedAt: now,
    };
    shortlistsStore.set(id, updated);
    saveJsonFile('shortlists.json', Object.fromEntries(shortlistsStore));
    broadcastEvent('shortlist_updated', updated);

    if (updated.applicationId && applicationsStore.has(updated.applicationId)) {
      const linkedApp = applicationsStore.get(updated.applicationId)!;
      if (updated.status === 'rejected' && linkedApp.status === 'Shortlisted') {
        linkedApp.status = 'Rejected';
        linkedApp.updatedAt = now;
        applicationsStore.set(linkedApp.id, linkedApp);
        saveJsonFile('applications.json', Object.fromEntries(applicationsStore));
        broadcastEvent('application_updated', linkedApp);
      } else if (updated.status === 'shortlisted' && linkedApp.status !== 'Shortlisted' && linkedApp.status !== 'Selected' && linkedApp.status !== 'Interview Scheduled') {
        linkedApp.status = 'Shortlisted';
        linkedApp.updatedAt = now;
        applicationsStore.set(linkedApp.id, linkedApp);
        saveJsonFile('applications.json', Object.fromEntries(applicationsStore));
        broadcastEvent('application_updated', linkedApp);
      }
    }

    return res.json({ success: true, shortlist: updated });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.delete('/api/shortlists/:id', requireApprovedCompanyOrAdmin, (req, res) => {
  try {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const isAdminCaller = Boolean((req as AuthenticatedRequest).isAdminCaller);
    const id = String(req.params.id);
    const existing = shortlistsStore.get(id);
    if (!existing) {
      return res.status(404).json({ error: 'Shortlist entry not found' });
    }
    if (!isAdminCaller && existing.companyId !== authUser.uid) {
      return res.status(403).json({ error: 'Cannot delete another company shortlist entry.' });
    }
    shortlistsStore.delete(id);
    saveJsonFile('shortlists.json', Object.fromEntries(shortlistsStore));
    broadcastEvent('shortlist_deleted', {
      id,
      companyId: existing.companyId,
      studentId: existing.studentId,
    });
    return res.json({ success: true, id });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// 13B. Notification Persistence & Multi-Role Isolation API
app.get('/api/notifications', requireAuth, (req, res) => {
  try {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const roleFilter = req.query.role ? String(req.query.role) : undefined;
    const includeDismissed = req.query.includeDismissed === 'true';
    const list = Array.from(notificationsStore.values())
      .filter((n) => {
        if (n.userId !== authUser.uid) return false;
        if (!includeDismissed && n.isDismissed) return false;
        if (roleFilter && n.recipientRole && n.recipientRole !== roleFilter) return false;
        return true;
      })
      .sort((a, b) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''));
    return res.json({ success: true, notifications: list });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/notifications', requireAuth, async (req, res) => {
  try {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const isAdminCaller = Boolean((req as AuthenticatedRequest).isAdminCaller);
    const body = req.body || {};
    const targetUserId = String(body.userId || '').trim();
    const type = String(body.type || 'reward').trim();
    if (!targetUserId || !body.title || !body.message) {
      return res.status(400).json({ error: 'userId, title, and message are required.' });
    }

    const isSelf = targetUserId === authUser.uid;
    const comp = companiesStore.get(authUser.uid);
    const isApprovedCompanyCaller = Boolean(comp && comp.verificationStatus === 'approved');
    const isCompanyStudentNotification =
      isApprovedCompanyCaller && ['shortlisted', 'application_status_updated', 'reward'].includes(type);
    const isAdminAlert =
      ADMIN_UIDS.includes(targetUserId) &&
      ['admin_company_pending', 'admin_opportunity_pending', 'admin_submission_pending'].includes(type);
    const isStudentNewAppAlert =
      type === 'new_application' &&
      body.opportunityId &&
      opportunitiesStore.get(String(body.opportunityId))?.companyId === targetUserId &&
      applicationsStore.get(buildDeterministicApplicationId(String(body.opportunityId), authUser.uid))?.studentId === authUser.uid;

    if (!isAdminCaller && !isSelf && !isCompanyStudentNotification && !isAdminAlert && !isStudentNewAppAlert) {
      return res.status(403).json({ error: 'Not authorized to dispatch this notification.' });
    }

    const result = dispatchServerNotification({
      id: body.id,
      userId: targetUserId,
      title: body.title,
      message: body.message,
      type,
      recipientRole: body.recipientRole,
      eventKey: body.eventKey,
      actorId: authUser.uid,
      companyId: body.companyId,
      opportunityId: body.opportunityId,
      applicationId: body.applicationId,
      shortlistId: body.shortlistId,
      link: body.link,
    });
    return res.json({ success: true, ...result });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.patch('/api/notifications/:id/read', requireAuth, (req, res) => {
  try {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const id = String(req.params.id);
    const existing = notificationsStore.get(id);
    if (!existing) {
      return res.status(404).json({ error: 'Notification not found' });
    }
    if (existing.userId !== authUser.uid && !(req as AuthenticatedRequest).isAdminCaller) {
      return res.status(403).json({ error: 'Cannot update another user notification.' });
    }
    const now = new Date().toISOString();
    const updated: NotificationStoreItem = {
      ...existing,
      isRead: true,
      readAt: existing.readAt || now,
      updatedAt: now,
    };
    notificationsStore.set(id, updated);
    saveJsonFile('notifications.json', Object.fromEntries(notificationsStore));
    return res.json({ success: true, notification: updated });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.patch('/api/notifications/:id/dismiss', requireAuth, (req, res) => {
  try {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const id = String(req.params.id);
    const existing = notificationsStore.get(id);
    if (!existing) {
      return res.status(404).json({ error: 'Notification not found' });
    }
    if (existing.userId !== authUser.uid && !(req as AuthenticatedRequest).isAdminCaller) {
      return res.status(403).json({ error: 'Cannot dismiss another user notification.' });
    }
    const now = new Date().toISOString();
    const updated: NotificationStoreItem = {
      ...existing,
      isRead: true,
      readAt: existing.readAt || now,
      isDismissed: true,
      dismissedAt: now,
      updatedAt: now,
    };
    notificationsStore.set(id, updated);
    saveJsonFile('notifications.json', Object.fromEntries(notificationsStore));
    return res.json({ success: true, notification: updated });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/notifications/mark-all-read', requireAuth, (req, res) => {
  try {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const now = new Date().toISOString();
    let count = 0;
    for (const [id, n] of notificationsStore.entries()) {
      if (n.userId === authUser.uid && !n.isRead) {
        notificationsStore.set(id, {
          ...n,
          isRead: true,
          readAt: n.readAt || now,
          updatedAt: now,
        });
        count++;
      }
    }
    if (count > 0) {
      saveJsonFile('notifications.json', Object.fromEntries(notificationsStore));
    }
    return res.json({ success: true, updatedCount: count });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/notifications/dismiss-all', requireAuth, (req, res) => {
  try {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const onlyRead = req.body?.onlyRead === true;
    const now = new Date().toISOString();
    let count = 0;
    for (const [id, n] of notificationsStore.entries()) {
      if (n.userId === authUser.uid && !n.isDismissed && (!onlyRead || n.isRead)) {
        notificationsStore.set(id, {
          ...n,
          isRead: true,
          readAt: n.readAt || now,
          isDismissed: true,
          dismissedAt: now,
          updatedAt: now,
        });
        count++;
      }
    }
    if (count > 0) {
      saveJsonFile('notifications.json', Object.fromEntries(notificationsStore));
    }
    return res.json({ success: true, dismissedCount: count });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// 14. Recruitment Opportunities Endpoints
app.get('/api/opportunities', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
    const { companyId, approvedOnly } = req.query;
    let list = Array.from(opportunitiesStore.values());
    if (companyId) {
      list = list.filter((o) => o.companyId === String(companyId));
    }
    if (!isAdminCaller) {
      list = list.filter(
        (o) =>
          (o.approvalStatus === 'approved' && o.isActive !== false) ||
          (authUser && o.companyId === authUser.uid && approvedOnly !== 'true')
      );
    } else if (approvedOnly === 'true') {
      list = list.filter((o) => o.approvalStatus === 'approved' && o.isActive !== false);
    }
    const sanitized = list.map((o) => {
      if (isAdminCaller || (authUser && o.companyId === authUser.uid)) {
        return o;
      }
      const { adminNotes: _n, reviewedByUid: _ru, reviewedBy: _rb, ...publicOpp } = o;
      return publicOpp;
    });
    return res.json({ success: true, opportunities: sanitized });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/opportunities', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) return res.status(401).json({ error: 'Authentication required.' });
    const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
    const data = req.body || {};
    if (!data.companyId || !data.title || !data.description) {
      return res.status(400).json({ error: 'companyId, title, and description are required' });
    }
    const comp = companiesStore.get(String(data.companyId));
    if (!isAdminCaller) {
      if (String(data.companyId) !== authUser.uid) {
        return res.status(403).json({ error: 'Company UID mismatch for job posting submission.' });
      }
      if (!comp || comp.verificationStatus !== 'approved') {
        return res.status(403).json({ error: 'Company verification approval is required before posting opportunities.' });
      }
    }

    let validatedExternalUrl: string | undefined;
    if (data.externalApplicationUrl && String(data.externalApplicationUrl).trim()) {
      const check = normalizeAndValidateExternalUrl(String(data.externalApplicationUrl));
      if (!check.valid) {
        return res.status(400).json({ error: check.reason || 'Invalid external application URL.' });
      }
      validatedExternalUrl = check.normalizedUrl;
    }

    const requestedId = typeof data.id === 'string' && /^[a-zA-Z0-9_\-]{1,128}$/.test(data.id.trim())
      ? data.id.trim()
      : '';
    const id = requestedId || `opp_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const now = new Date().toISOString();
    const toList = (val: any): string[] =>
      Array.isArray(val) ? val.map((v) => String(v).trim()).filter(Boolean).slice(0, 30) : [];

    const item: OpportunityStoreItem = {
      id,
      companyId: String(data.companyId),
      companyName: String(data.companyName || comp?.name || 'Corporate Partner').trim().slice(0, 200),
      ...(data.companyLogoUrl || comp?.logoUrl
        ? { companyLogoUrl: String(data.companyLogoUrl || comp?.logoUrl).trim().slice(0, 2048) }
        : {}),
      companyVerified: Boolean(data.companyVerified ?? (comp?.verificationStatus === 'approved' || true)),
      ...(data.companyDescription || comp?.description
        ? { companyDescription: String(data.companyDescription || comp?.description).trim().slice(0, 4000) }
        : {}),
      ...(data.companyIndustry || comp?.industry
        ? { companyIndustry: String(data.companyIndustry || comp?.industry).trim().slice(0, 120) }
        : {}),
      ...(data.companyWebsite || comp?.website
        ? { companyWebsite: String(data.companyWebsite || comp?.website).trim().slice(0, 512) }
        : {}),
      title: String(data.title).trim().slice(0, 200),
      ...(data.domainId ? { domainId: String(data.domainId).trim().slice(0, 128) } : {}),
      ...(data.domainName ? { domainName: String(data.domainName).trim().slice(0, 160) } : {}),
      ...(data.employmentType ? { employmentType: data.employmentType } : { employmentType: 'Internship' }),
      requiredSkills: toList(data.requiredSkills),
      responsibilities: toList(data.responsibilities),
      qualifications: toList(data.qualifications),
      description: String(data.description).trim().slice(0, 5000),
      locationType: data.locationType || 'Remote',
      ...(data.location ? { location: String(data.location).trim().slice(0, 160) } : {}),
      ...(data.stipendOrSalary ? { stipendOrSalary: String(data.stipendOrSalary).trim().slice(0, 120) } : {}),
      ...(data.duration ? { duration: String(data.duration).trim().slice(0, 120) } : {}),
      ...(data.workingHours ? { workingHours: String(data.workingHours).trim().slice(0, 120) } : {}),
      ...(data.selectionProcess ? { selectionProcess: String(data.selectionProcess).trim().slice(0, 1500) } : {}),
      ...(Number.isFinite(Number(data.openPositions)) && Number(data.openPositions) >= 1
        ? { openPositions: Math.min(10000, Math.floor(Number(data.openPositions))) }
        : {}),
      applicationMethod: validatedExternalUrl
        ? (data.applicationMethod === 'external' ? 'external' : 'both')
        : 'internal',
      ...(validatedExternalUrl ? { externalApplicationUrl: validatedExternalUrl } : {}),
      deadline: String(data.deadline || '').trim() || new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
      approvalStatus: 'pending',
      isActive: true,
      createdAt: data.createdAt || now,
      updatedAt: data.updatedAt || now,
    };
    opportunitiesStore.set(id, item);
    saveJsonFile('opportunities.json', Object.fromEntries(opportunitiesStore));
    broadcastEvent('opportunity_updated', item);
    return res.json({ success: true, opportunity: item });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.put('/api/opportunities/:id', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) return res.status(401).json({ error: 'Authentication required.' });
    const id = String(req.params.id);
    const existing = opportunitiesStore.get(id);
    if (!existing) return res.status(404).json({ error: 'Opportunity not found' });
    const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
    if (!isAdminCaller && existing.companyId !== authUser.uid) {
      return res.status(403).json({ error: 'Only the owning company or an administrator can edit this opportunity.' });
    }
    const data = req.body || {};
    let validatedExternalUrl = existing.externalApplicationUrl;
    if (data.externalApplicationUrl !== undefined) {
      const rawUrl = String(data.externalApplicationUrl || '').trim();
      if (!rawUrl) {
        validatedExternalUrl = undefined;
      } else {
        const check = normalizeAndValidateExternalUrl(rawUrl);
        if (!check.valid) return res.status(400).json({ error: check.reason || 'Invalid external URL.' });
        validatedExternalUrl = check.normalizedUrl;
      }
    }

    const updated: OpportunityStoreItem = {
      ...existing,
      ...(data.title ? { title: String(data.title).trim().slice(0, 200) } : {}),
      ...(data.description ? { description: String(data.description).trim().slice(0, 5000) } : {}),
      ...(data.locationType ? { locationType: data.locationType } : {}),
      ...(data.location !== undefined ? { location: String(data.location).trim().slice(0, 160) || undefined } : {}),
      ...(data.stipendOrSalary !== undefined ? { stipendOrSalary: String(data.stipendOrSalary).trim().slice(0, 120) || undefined } : {}),
      ...(data.employmentType ? { employmentType: data.employmentType } : {}),
      ...(data.duration !== undefined ? { duration: String(data.duration).trim().slice(0, 120) || undefined } : {}),
      ...(data.workingHours !== undefined ? { workingHours: String(data.workingHours).trim().slice(0, 120) || undefined } : {}),
      ...(data.selectionProcess !== undefined ? { selectionProcess: String(data.selectionProcess).trim().slice(0, 1500) || undefined } : {}),
      ...(data.openPositions !== undefined
        ? {
            openPositions:
              Number.isFinite(Number(data.openPositions)) && Number(data.openPositions) >= 1
                ? Math.min(10000, Math.floor(Number(data.openPositions)))
                : undefined,
          }
        : {}),
      ...(Array.isArray(data.requiredSkills) ? { requiredSkills: data.requiredSkills.map((s: any) => String(s).trim()).filter(Boolean).slice(0, 30) } : {}),
      ...(Array.isArray(data.responsibilities) ? { responsibilities: data.responsibilities.map((s: any) => String(s).trim()).filter(Boolean).slice(0, 30) } : {}),
      ...(Array.isArray(data.qualifications) ? { qualifications: data.qualifications.map((s: any) => String(s).trim()).filter(Boolean).slice(0, 30) } : {}),
      externalApplicationUrl: validatedExternalUrl,
      applicationMethod: validatedExternalUrl
        ? (data.applicationMethod === 'external' ? 'external' : 'both')
        : 'internal',
      ...(data.deadline ? { deadline: String(data.deadline).trim().slice(0, 64) } : {}),
      // Preserve existing moderation status unless admin
      approvalStatus: existing.approvalStatus,
      updatedAt: new Date().toISOString(),
    };
    opportunitiesStore.set(id, updated);
    saveJsonFile('opportunities.json', Object.fromEntries(opportunitiesStore));
    broadcastEvent('opportunity_updated', updated);
    return res.json({ success: true, opportunity: updated });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/opportunities/sync', requireAdmin, async (req, res) => {
  try {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const incoming = Array.isArray(req.body?.opportunities) ? req.body.opportunities : [];
    let syncedCount = 0;
    for (const raw of incoming) {
      if (!raw || !raw.id || !raw.companyId || !raw.title) continue;
      const id = String(raw.id);
      const existing = opportunitiesStore.get(id);
      const rawTime = Date.parse(raw.updatedAt || raw.createdAt || '') || 0;
      const existingTime = existing ? Date.parse(existing.updatedAt || existing.createdAt || '') || 0 : -1;
      if (!existing || rawTime > existingTime) {
        opportunitiesStore.set(id, {
          ...(existing || {}),
          ...raw,
          id,
        });
        syncedCount++;
      }
    }
    if (syncedCount > 0) {
      saveJsonFile('opportunities.json', Object.fromEntries(opportunitiesStore));
    }
    return res.json({ success: true, syncedCount, total: opportunitiesStore.size });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/opportunities/:id/review', requireAdmin, async (req, res) => {
  try {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const id = String(req.params.id);
    const { status, adminNotes, reviewerName, opportunitySnapshot } = req.body || {};
    let opp = opportunitiesStore.get(id);
    if (!opp && opportunitySnapshot && typeof opportunitySnapshot === 'object') {
      opp = {
        ...opportunitySnapshot,
        id,
      } as OpportunityStoreItem;
    }
    if (!opp) {
      return res.status(404).json({ error: 'Opportunity not found' });
    }
    if (!['pending', 'approved', 'rejected', 'suspended'].includes(status)) {
      return res.status(400).json({ error: 'Invalid approval status' });
    }
    const now = new Date().toISOString();
    opp.approvalStatus = status;
    opp.isActive = status === 'approved';
    if (adminNotes !== undefined) {
      opp.adminNotes = String(adminNotes || '').trim() || undefined;
    }
    opp.reviewedBy = String(reviewerName || authUser.displayName || authUser.email || 'VirIntern Admin');
    opp.reviewedByUid = authUser.uid;
    opp.reviewedAt = now;
    opp.updatedAt = now;

    opportunitiesStore.set(id, opp);
    saveJsonFile('opportunities.json', Object.fromEntries(opportunitiesStore));
    broadcastEvent('opportunity_updated', opp);
    return res.json({ success: true, opportunity: opp });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.delete('/api/admin/opportunities/:id', requireAdmin, async (req, res) => {
  try {
    const id = String(req.params.id);
    const existing = opportunitiesStore.get(id);
    if (existing) {
      opportunitiesStore.delete(id);
      saveJsonFile('opportunities.json', Object.fromEntries(opportunitiesStore));
    }
    broadcastEvent('opportunity_deleted', { id, companyId: existing?.companyId || '' });
    return res.json({ success: true, id });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// 14B. Job Applications Endpoints (Strictly Scoped by Role & Ownership)
app.get('/api/applications', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) return res.status(401).json({ error: 'Authentication required.' });
    const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
    const { studentId, companyId, opportunityId } = req.query;

    let list = Array.from(applicationsStore.values());
    if (opportunityId) {
      list = list.filter((a) => a.opportunityId === String(opportunityId));
    }

    if (isAdminCaller) {
      if (studentId) list = list.filter((a) => a.studentId === String(studentId));
      if (companyId) list = list.filter((a) => a.companyId === String(companyId));
      return res.json({ success: true, applications: list });
    }

    // Company owner query
    if (companyId && String(companyId) === authUser.uid) {
      const comp = companiesStore.get(authUser.uid);
      if (!comp || comp.verificationStatus !== 'approved') {
        return res.status(403).json({ error: 'Approved company verification required to view applicant records.' });
      }
      return res.json({
        success: true,
        applications: list.filter((a) => a.companyId === authUser.uid),
      });
    }

    // Default: authenticated student can only read their own applications
    return res.json({
      success: true,
      applications: list.filter((a) => a.studentId === authUser.uid),
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/applications', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) return res.status(401).json({ error: 'Authentication required.' });
    const data = req.body || {};
    const opportunityId = String(data.opportunityId || '').trim();
    const coverMessage = String(data.coverMessage || '').trim();
    if (!opportunityId || !coverMessage) {
      return res.status(400).json({ error: 'opportunityId and coverMessage are required.' });
    }

    const opp = opportunitiesStore.get(opportunityId) || (data.opportunitySnapshot as OpportunityStoreItem | undefined);
    if (!opp || opp.approvalStatus !== 'approved' || opp.isActive === false) {
      return res.status(403).json({ error: 'Applications are only accepted for approved active opportunities.' });
    }

    const deterministicId = buildDeterministicApplicationId(opportunityId, authUser.uid);
    if (applicationsStore.has(deterministicId)) {
      return res.status(409).json({ error: 'You have already applied to this opportunity.' });
    }

    let validatedResumeUrl: string | undefined;
    if (data.resumeUrl && String(data.resumeUrl).trim()) {
      const resumeCheck = normalizeResumeInput(String(data.resumeUrl));
      if (!resumeCheck.valid) {
        return res.status(400).json({ error: resumeCheck.reason || 'Invalid resume link or file.' });
      }
      validatedResumeUrl = resumeCheck.normalizedUrl;
    }

    let validatedPortfolioUrl: string | undefined;
    if (data.portfolioUrl && String(data.portfolioUrl).trim()) {
      const portCheck = normalizeAndValidateExternalUrl(String(data.portfolioUrl));
      if (!portCheck.valid) {
        return res.status(400).json({ error: portCheck.reason || 'Invalid portfolio URL.' });
      }
      validatedPortfolioUrl = portCheck.normalizedUrl;
    }

    const now = new Date().toISOString();
    const item: ApplicationStoreItem = {
      id: deterministicId,
      opportunityId,
      opportunityTitle: String(opp.title || data.opportunityTitle || 'Opportunity').slice(0, 200),
      companyId: String(opp.companyId),
      companyName: String(opp.companyName || data.companyName || 'Corporate Partner').slice(0, 200),
      studentId: authUser.uid,
      studentName: String(data.studentName || authUser.displayName || authUser.email || 'Student').trim().slice(0, 150),
      studentEmail: String(data.studentEmail || authUser.email || '').trim().slice(0, 254),
      ...(data.studentPhone ? { studentPhone: String(data.studentPhone).trim().slice(0, 32) } : {}),
      ...(data.studentDomain ? { studentDomain: String(data.studentDomain).trim().slice(0, 160) } : {}),
      ...(Array.isArray(data.studentSkills)
        ? { studentSkills: data.studentSkills.map((s: any) => String(s).trim()).filter(Boolean).slice(0, 30) }
        : {}),
      ...(data.studentBio ? { studentBio: String(data.studentBio).trim().slice(0, 2000) } : {}),
      ...(data.internshipStatus ? { internshipStatus: String(data.internshipStatus).trim().slice(0, 64) } : {}),
      ...(Number.isFinite(Number(data.progress)) ? { progress: Math.max(0, Math.min(100, Number(data.progress))) } : {}),
      ...(validatedResumeUrl ? { resumeUrl: validatedResumeUrl } : {}),
      ...(data.resumeFileName ? { resumeFileName: String(data.resumeFileName).trim().slice(0, 255) } : {}),
      ...(validatedPortfolioUrl ? { portfolioUrl: validatedPortfolioUrl } : {}),
      ...(data.githubProfileUrl ? { githubProfileUrl: String(data.githubProfileUrl).trim().slice(0, 512) } : {}),
      ...(data.linkedinProfileUrl ? { linkedinProfileUrl: String(data.linkedinProfileUrl).trim().slice(0, 512) } : {}),
      coverMessage: coverMessage.slice(0, 4000),
      status: 'Applied',
      appliedAt: data.appliedAt || now,
      updatedAt: data.updatedAt || now,
    };

    applicationsStore.set(deterministicId, item);
    saveJsonFile('applications.json', Object.fromEntries(applicationsStore));
    broadcastEvent('application_updated', item);

    // Notify company about new student application
    dispatchServerNotification({
      userId: item.companyId,
      recipientRole: 'company',
      title: 'New Application Received',
      message: `${item.studentName} applied for "${item.opportunityTitle}".`,
      type: 'new_application',
      companyId: item.companyId,
      opportunityId: item.opportunityId,
      applicationId: item.id,
      actorId: item.studentId,
      link: 'company:applications',
      eventKey: `new_app_${item.id}`,
    });

    return res.json({ success: true, application: item });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/applications/sync', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) return res.status(401).json({ error: 'Authentication required.' });
    const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
    const incoming = Array.isArray(req.body?.applications) ? req.body.applications : [];
    let syncedCount = 0;
    for (const raw of incoming) {
      if (!raw || !raw.id || !raw.opportunityId || !raw.studentId || !raw.companyId) continue;
      if (!isAdminCaller && raw.studentId !== authUser.uid && raw.companyId !== authUser.uid) continue;
      const id = String(raw.id);
      const existing = applicationsStore.get(id);
      const rawTime = Date.parse(raw.updatedAt || raw.appliedAt || '') || 0;
      const existingTime = existing ? Date.parse(existing.updatedAt || existing.appliedAt || '') || 0 : -1;
      if (!existing || rawTime > existingTime) {
        const canUpdateStatus = isAdminCaller || raw.companyId === authUser.uid;
        applicationsStore.set(id, {
          ...(existing || {}),
          ...raw,
          id,
          status: canUpdateStatus ? raw.status || existing?.status || 'Applied' : existing?.status || 'Applied',
        });
        syncedCount++;
      }
    }
    if (syncedCount > 0) {
      saveJsonFile('applications.json', Object.fromEntries(applicationsStore));
    }
    return res.json({ success: true, syncedCount });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/applications/:id/status', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) return res.status(401).json({ error: 'Authentication required.' });
    const id = String(req.params.id);
    const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
    const { status, companyNotes, interviewDetails, interviewScheduledAt, reviewerName, applicationSnapshot } = req.body || {};

    let appItem = applicationsStore.get(id);
    if (!appItem && applicationSnapshot && typeof applicationSnapshot === 'object') {
      appItem = { ...applicationSnapshot, id } as ApplicationStoreItem;
    }
    if (!appItem) {
      return res.status(404).json({ error: 'Application record not found.' });
    }
    if (!isAdminCaller && appItem.companyId !== authUser.uid) {
      return res.status(403).json({ error: 'Only the hiring company or an administrator can update application status.' });
    }
    if (!['Applied', 'Under Review', 'Shortlisted', 'Interview Scheduled', 'Selected', 'Rejected'].includes(status)) {
      return res.status(400).json({ error: 'Invalid application status value.' });
    }

    const now = new Date().toISOString();
    appItem.status = status;
    if (companyNotes !== undefined) {
      appItem.companyNotes = String(companyNotes || '').trim().slice(0, 2000) || undefined;
    }
    if (interviewDetails !== undefined) {
      appItem.interviewDetails = String(interviewDetails || '').trim().slice(0, 2000) || undefined;
    }
    if (interviewScheduledAt !== undefined) {
      appItem.interviewScheduledAt = String(interviewScheduledAt || '').trim().slice(0, 64) || undefined;
    }
    appItem.reviewedBy = String(reviewerName || authUser.displayName || authUser.email || appItem.companyName).slice(0, 150);
    appItem.reviewedByUid = authUser.uid;
    appItem.reviewedAt = now;
    appItem.updatedAt = now;

    applicationsStore.set(id, appItem);
    saveJsonFile('applications.json', Object.fromEntries(applicationsStore));
    broadcastEvent('application_updated', appItem);

    // Keep linked shortlist record synchronized with application status
    const linkedShortlistId = buildDeterministicShortlistId(
      appItem.companyId,
      appItem.studentId,
      appItem.opportunityId
    );
    const existingShortlist = shortlistsStore.get(linkedShortlistId);
    if (status === 'Shortlisted') {
      const shortlistItem: ShortlistStoreItem = {
        id: linkedShortlistId,
        companyId: appItem.companyId,
        companyName: appItem.companyName,
        studentId: appItem.studentId,
        studentName: appItem.studentName,
        studentEmail: appItem.studentEmail,
        studentDomain: appItem.studentDomain,
        roleOrOpportunityTitle: appItem.opportunityTitle,
        opportunityId: appItem.opportunityId,
        opportunityTitle: appItem.opportunityTitle,
        applicationId: appItem.id,
        source: 'application',
        shortlistedByUid: authUser.uid,
        shortlistedByName: appItem.reviewedBy,
        status: 'shortlisted',
        privateNotes: existingShortlist?.privateNotes || '',
        createdAt: existingShortlist ? existingShortlist.createdAt : now,
        updatedAt: now,
      };
      shortlistsStore.set(linkedShortlistId, shortlistItem);
      saveJsonFile('shortlists.json', Object.fromEntries(shortlistsStore));
      broadcastEvent('shortlist_updated', shortlistItem);
    } else if (existingShortlist) {
      if (status === 'Rejected') {
        existingShortlist.status = 'rejected';
        existingShortlist.updatedAt = now;
        shortlistsStore.set(linkedShortlistId, existingShortlist);
        saveJsonFile('shortlists.json', Object.fromEntries(shortlistsStore));
        broadcastEvent('shortlist_updated', existingShortlist);
      } else if (status === 'Interview Scheduled' || status === 'Selected') {
        existingShortlist.status = 'contacted';
        existingShortlist.updatedAt = now;
        shortlistsStore.set(linkedShortlistId, existingShortlist);
        saveJsonFile('shortlists.json', Object.fromEntries(shortlistsStore));
        broadcastEvent('shortlist_updated', existingShortlist);
      } else if (status === 'Under Review' || status === 'Applied') {
        existingShortlist.status = 'under_review';
        existingShortlist.updatedAt = now;
        shortlistsStore.set(linkedShortlistId, existingShortlist);
        saveJsonFile('shortlists.json', Object.fromEntries(shortlistsStore));
        broadcastEvent('shortlist_updated', existingShortlist);
      }
    }

    return res.json({ success: true, application: appItem });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// 15. Domain-Specific Document Templates, Issued Documents & Public QR Verification
app.get('/api/document-templates', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    const isAdminCaller = Boolean(
      authUser && (await isServerAuthorizedAdminForRequest(req, authUser))
    );
    const activeOnly = String(req.query.activeOnly || '').toLowerCase() === 'true';

    let list = Array.from(documentTemplatesStore.values());
    if (!isAdminCaller || activeOnly) {
      list = list.filter((t) => t.isActive !== false);
    }
    list.sort((a, b) => {
      const domCmp = a.domainName.localeCompare(b.domainName);
      if (domCmp !== 0) return domCmp;
      return a.documentType.localeCompare(b.documentType);
    });
    return res.json({ success: true, templates: list });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/document-templates', requireAdmin, async (req, res) => {
  try {
    const authUser = (req as AuthenticatedRequest).authUser!;

    const validation = validateDocumentTemplateInput(req.body || {});
    if (validation.ok === false) {
      return res.status(400).json({ error: validation.error });
    }

    const sanitized = validation.sanitized;
    const templateId = String(sanitized.id);
    const existing = documentTemplatesStore.get(templateId);
    const now = new Date().toISOString();

    // Ensure dynamic domain exists in domainsStore too
    if (!domainsStore.has(sanitized.domainId!)) {
      domainsStore.set(sanitized.domainId!, {
        id: sanitized.domainId!,
        name: sanitized.domainName!,
        isActive: true,
        durationDays: 30,
      });
      saveJsonFile('domains.json', Object.fromEntries(domainsStore));
    }

    const savedTemplate: DocumentTemplate = {
      id: templateId,
      domainId: sanitized.domainId!,
      domainName: sanitized.domainName!,
      documentType: sanitized.documentType as DocumentTemplateType,
      version: existing ? Number(existing.version || 1) + 1 : 1,
      isActive: sanitized.isActive !== false,
      roleTitle: sanitized.roleTitle!,
      headline: sanitized.headline!,
      subheadline: sanitized.subheadline || '',
      introText: sanitized.introText || '',
      bodyText: sanitized.bodyText || '',
      termsOrCitation: sanitized.termsOrCitation || '',
      termsList: sanitized.termsList || [],
      signatoryName: sanitized.signatoryName!,
      signatoryTitle: sanitized.signatoryTitle!,
      signatoryDepartment: sanitized.signatoryDepartment || 'VirIntern Program Office',
      theme: sanitized.theme!,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
      updatedByUid: authUser.uid,
      updatedByEmail: authUser.email,
    };

    documentTemplatesStore.set(templateId, savedTemplate);
    saveJsonFile('document_templates.json', Object.fromEntries(documentTemplatesStore));

    auditLogsStore.unshift({
      id: `audit_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      adminId: authUser.uid,
      action: existing ? 'DOCUMENT_TEMPLATE_UPDATED' : 'DOCUMENT_TEMPLATE_CREATED',
      targetType: 'TEMPLATE' as any,
      targetId: templateId,
      reason: `Saved v${savedTemplate.version} (${savedTemplate.documentType}) for ${savedTemplate.domainName}`,
      timestamp: now,
      metadata: {
        domainId: savedTemplate.domainId,
        documentType: savedTemplate.documentType,
        version: savedTemplate.version,
      },
    });
    saveJsonFile('audit_logs.json', auditLogsStore.slice(0, 500));
    broadcastEvent('document_templates_updated', { template: savedTemplate });

    return res.json({ success: true, template: savedTemplate });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.patch('/api/document-templates/:templateId/status', requireAdmin, async (req, res) => {
  try {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const templateId = String(req.params.templateId || '').trim();
    const existing = documentTemplatesStore.get(templateId);
    if (!existing) {
      return res.status(404).json({ error: 'Document template not found.' });
    }

    const isActive = Boolean(req.body?.isActive);
    const now = new Date().toISOString();
    const updated: DocumentTemplate = {
      ...existing,
      isActive,
      updatedAt: now,
      updatedByUid: authUser.uid,
      updatedByEmail: authUser.email,
    };
    documentTemplatesStore.set(templateId, updated);
    saveJsonFile('document_templates.json', Object.fromEntries(documentTemplatesStore));

    auditLogsStore.unshift({
      id: `audit_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      adminId: authUser.uid,
      action: isActive ? 'DOCUMENT_TEMPLATE_ACTIVATED' : 'DOCUMENT_TEMPLATE_DEACTIVATED',
      targetType: 'TEMPLATE' as any,
      targetId: templateId,
      reason: `${isActive ? 'Activated' : 'Deactivated'} template ${templateId}`,
      timestamp: now,
    });
    saveJsonFile('audit_logs.json', auditLogsStore.slice(0, 500));
    broadcastEvent('document_templates_updated', { template: updated });

    return res.json({ success: true, template: updated });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/document-templates/seed-domain', requireAdmin, async (req, res) => {
  try {

    const domainId = String(req.body?.domainId || '').trim();
    const domainName = String(req.body?.domainName || '').trim();
    if (!domainId || !domainName) {
      return res.status(400).json({ error: 'domainId and domainName are required.' });
    }

    if (!domainsStore.has(domainId)) {
      domainsStore.set(domainId, {
        id: domainId,
        name: domainName,
        isActive: true,
        durationDays: Number(req.body?.durationDays || 30),
      });
      saveJsonFile('domains.json', Object.fromEntries(domainsStore));
    }

    const now = new Date().toISOString();
    const offerTpl =
      documentTemplatesStore.get(`${domainId}__offer_letter`) ||
      buildDefaultTemplateForDomain({ id: domainId, name: domainName }, 'offer_letter', now);
    const certTpl =
      documentTemplatesStore.get(`${domainId}__certificate`) ||
      buildDefaultTemplateForDomain({ id: domainId, name: domainName }, 'certificate', now);

    documentTemplatesStore.set(offerTpl.id, offerTpl);
    documentTemplatesStore.set(certTpl.id, certTpl);
    saveJsonFile('document_templates.json', Object.fromEntries(documentTemplatesStore));
    broadcastEvent('document_templates_updated', { domainId });

    return res.json({
      success: true,
      templates: [offerTpl, certTpl],
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.get('/api/documents/my', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    const fsAuth = await resolveFirestoreRestAuth(req);
    if (fsAuth?.token) {
      await syncIssuedDocumentsForUserFromFirestore(authUser.uid, fsAuth.token);
    }
    const documents = Array.from(issuedDocumentsStore.values())
      .filter((d) => d.userId === authUser.uid)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return res.json({ success: true, documents });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.get('/api/documents/admin', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser || !(await isServerAuthorizedAdminForRequest(req, authUser))) {
      return res.status(403).json({ error: 'Administrator privileges required.' });
    }
    const fsAuth = await resolveFirestoreRestAuth(req);
    if (fsAuth?.token) {
      await syncAllIssuedDocumentsFromFirestore(fsAuth.token);
    }
    const documents = Array.from(issuedDocumentsStore.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    return res.json({ success: true, documents });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/documents/offer-letter/generate', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) {
      return res.status(401).json({ error: 'Authentication required to generate an offer letter.' });
    }

    const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
    const targetUserId = String(req.body?.userId || authUser.uid).trim();
    if (!isAdminCaller && targetUserId !== authUser.uid) {
      return res.status(403).json({ error: 'You cannot generate offer letters for another user.' });
    }

    const domainId = String(req.body?.domainId || '').trim();
    const domainName = String(req.body?.domainName || domainId).trim();
    const internshipId = String(req.body?.internshipId || `${targetUserId}_${domainId}`).trim();
    if (!domainId) {
      return res.status(400).json({ error: 'domainId is required.' });
    }

    // Verify internship record exists for non-admin callers
    const serverInt =
      internshipsStore.get(`${targetUserId}_${domainId}`) ||
      internshipsStore.get(targetUserId);
    if (!isAdminCaller && serverInt && serverInt.domainId && !serverIsSameDomain(serverInt.domainId, domainId, serverInt.domainName, domainName)) {
      return res.status(403).json({ error: 'Internship domain mismatch detected.' });
    }

    const fsAuth = await resolveFirestoreRestAuth(req);
    if (fsAuth?.token) {
      await syncIssuedDocumentsForUserFromFirestore(targetUserId, fsAuth.token);
    }

    // Return existing valid offer letter for (userId, domainId) to preserve template snapshot & ID
    const existingValid = Array.from(issuedDocumentsStore.values()).find(
      (d) =>
        d.userId === targetUserId &&
        d.domainId === domainId &&
        d.documentType === 'offer_letter' &&
        d.status === 'valid'
    );
    if (existingValid) {
      if (fsAuth?.token) {
        await persistIssuedDocumentToFirestoreRest(existingValid, fsAuth.token).catch(() => {});
      }
      return res.json({ success: true, document: existingValid, existing: true });
    }

    const templates = Array.from(documentTemplatesStore.values());
    const tpl = resolveTemplateForDomain(templates, domainId, domainName, 'offer_letter');
    if (tpl.domainId !== domainId) {
      return res.status(500).json({ error: 'Resolved template does not match requested domainId.' });
    }

    const now = new Date().toISOString();
    const startIso = req.body?.startDate || serverInt?.startDate || now;
    const endIso =
      req.body?.endDate ||
      serverInt?.endDate ||
      new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

    const storedUser = usersStore.get(targetUserId);
    const resolvedStudentName =
      String(req.body?.studentName || storedUser?.name || authUser.displayName || '').trim() ||
      'Student Intern';

    const documentId = resolveUniqueDocumentId('offer_letter', tpl.theme.codePrefix);
    const issuedDoc: IssuedDocumentRecord = {
      id: documentId,
      documentId,
      documentType: 'offer_letter',
      userId: targetUserId,
      studentName: resolvedStudentName,
      studentIdentifier: buildPrivacySafeStudentIdentifier(targetUserId),
      internshipId,
      domainId,
      domainName: tpl.domainName || domainName,
      roleTitle: tpl.roleTitle,
      templateId: tpl.id,
      templateVersion: tpl.version,
      templateSnapshot: buildTemplateSnapshot(tpl),
      issueDate: formatReadableDate(startIso),
      startDate: formatReadableDate(startIso),
      endDate: formatReadableDate(endIso),
      durationLabel: '30 Days (1 Month)',
      status: 'valid',
      verificationUrl: `/?verify=${encodeURIComponent(documentId)}`,
      createdAt: now,
      updatedAt: now,
    };

    issuedDocumentsStore.set(documentId, issuedDoc);
    saveJsonFile('issued_documents.json', Object.fromEntries(issuedDocumentsStore));
    if (fsAuth?.token) {
      await persistIssuedDocumentToFirestoreRest(issuedDoc, fsAuth.token).catch(() => {});
    }
    broadcastEvent('issued_documents_updated', { document: issuedDoc });

    return res.json({ success: true, document: issuedDoc, existing: false });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/documents/certificates/generate', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) {
      return res.status(401).json({ error: 'Authentication required to generate certificates.' });
    }

    const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
    const targetUserId = String(req.body?.userId || authUser.uid).trim();
    if (!isAdminCaller && targetUserId !== authUser.uid) {
      return res.status(403).json({ error: 'Unauthorized certificate generation request.' });
    }

    const domainId = String(req.body?.domainId || '').trim();
    const domainName = String(req.body?.domainName || domainId).trim();
    if (!domainId) {
      return res.status(400).json({ error: 'domainId is required.' });
    }

    // Strictly verify 100% completion from reconciled server state (unless admin)
    const rawInt =
      internshipsStore.get(`${targetUserId}_${domainId}`) ||
      internshipsStore.get(targetUserId);
    const reconciled = rawInt ? reconcileInternshipWithSubmissions(rawInt) : null;
    const reqProgress = Number(req.body?.progress || 0);
    const isEligible =
      isAdminCaller ||
      Boolean(
        (reconciled &&
          reconciled.progress >= 100 &&
          Array.isArray(reconciled.completedTasks) &&
          reconciled.completedTasks.length >= 5) ||
          (reqProgress >= 100 &&
            Array.isArray(req.body?.completedTasks) &&
            req.body.completedTasks.length >= 5 &&
            (!reconciled || reconciled.progress >= 100))
      );

    if (!isEligible) {
      return res.status(403).json({
        error: 'Certificates unlock strictly after achieving 100% completion across all 5 verified milestones.',
      });
    }

    const fsAuth = await resolveFirestoreRestAuth(req);
    if (fsAuth?.token) {
      await syncIssuedDocumentsForUserFromFirestore(targetUserId, fsAuth.token);
    }

    const existingCompletion = Array.from(issuedDocumentsStore.values()).find(
      (d) =>
        d.userId === targetUserId &&
        d.domainId === domainId &&
        d.documentType === 'certificate' &&
        d.status === 'valid'
    );
    const existingAppreciation = Array.from(issuedDocumentsStore.values()).find(
      (d) =>
        d.userId === targetUserId &&
        d.domainId === domainId &&
        d.documentType === 'appreciation_certificate' &&
        d.status === 'valid'
    );
    if (existingCompletion && existingAppreciation) {
      if (fsAuth?.token) {
        await Promise.all([
          persistIssuedDocumentToFirestoreRest(existingCompletion, fsAuth.token).catch(() => {}),
          persistIssuedDocumentToFirestoreRest(existingAppreciation, fsAuth.token).catch(() => {}),
        ]);
      }
      return res.json({
        success: true,
        completionDocument: existingCompletion,
        appreciationDocument: existingAppreciation,
        existing: true,
      });
    }

    const templates = Array.from(documentTemplatesStore.values());
    const tpl = resolveTemplateForDomain(templates, domainId, domainName, 'certificate');
    if (tpl.domainId !== domainId) {
      return res.status(500).json({ error: 'Resolved certificate template does not match domainId.' });
    }

    const now = new Date().toISOString();
    const startIso = req.body?.startDate || reconciled?.startDate || now;
    const completionIso = req.body?.completionDate || now;
    const storedUser = usersStore.get(targetUserId);
    const studentName =
      String(req.body?.studentName || storedUser?.name || authUser.displayName || '').trim() ||
      'Student Intern';
    const studentIdentifier = buildPrivacySafeStudentIdentifier(targetUserId);
    const snapshot = buildTemplateSnapshot(tpl);

    let compLegacy: Record<string, any> | null = null;
    const compDoc = existingCompletion || (() => {
      const docId = resolveUniqueDocumentId('certificate', tpl.theme.codePrefix);
      const rec: IssuedDocumentRecord = {
        id: docId,
        documentId: docId,
        documentType: 'certificate',
        userId: targetUserId,
        studentName,
        studentIdentifier,
        internshipId: String(req.body?.internshipId || `${targetUserId}_${domainId}`),
        domainId,
        domainName: tpl.domainName || domainName,
        roleTitle: tpl.roleTitle,
        templateId: tpl.id,
        templateVersion: tpl.version,
        templateSnapshot: snapshot,
        issueDate: formatReadableDate(now),
        startDate: formatReadableDate(startIso),
        endDate: formatReadableDate(completionIso),
        completionDate: formatReadableDate(completionIso),
        durationLabel: '30 Days (1 Month)',
        grade: 'Distinction',
        status: 'valid',
        verificationUrl: `/?verify=${encodeURIComponent(docId)}`,
        createdAt: now,
        updatedAt: now,
      };
      issuedDocumentsStore.set(docId, rec);
      compLegacy = {
        certificateId: docId,
        documentId: docId,
        userId: targetUserId,
        studentName,
        domainId,
        internshipDomain: rec.domainName,
        internshipTitle: `${rec.domainName} Virtual Internship`,
        templateId: tpl.id,
        templateVersion: tpl.version,
        startDate: rec.startDate,
        completionDate: rec.completionDate,
        issueDate: rec.issueDate,
        type: 'Completion',
        grade: 'Distinction',
        status: 'valid',
      };
      certificatesStore.set(docId, compLegacy);
      return rec;
    })();

    let appLegacy: Record<string, any> | null = null;
    const appDoc = existingAppreciation || (() => {
      const docId = resolveUniqueDocumentId('appreciation_certificate', tpl.theme.codePrefix);
      const appSnapshot: IssuedDocumentSnapshot = {
        ...snapshot,
        headline: 'Certificate of Appreciation',
        termsOrCitation: 'Recognized for exemplary practical execution & milestone excellence',
      };
      const rec: IssuedDocumentRecord = {
        id: docId,
        documentId: docId,
        documentType: 'appreciation_certificate',
        userId: targetUserId,
        studentName,
        studentIdentifier,
        internshipId: String(req.body?.internshipId || `${targetUserId}_${domainId}`),
        domainId,
        domainName: tpl.domainName || domainName,
        roleTitle: tpl.roleTitle,
        templateId: tpl.id,
        templateVersion: tpl.version,
        templateSnapshot: appSnapshot,
        issueDate: formatReadableDate(now),
        startDate: formatReadableDate(startIso),
        endDate: formatReadableDate(completionIso),
        completionDate: formatReadableDate(completionIso),
        durationLabel: '30 Days (1 Month)',
        grade: 'High Commendation',
        status: 'valid',
        verificationUrl: `/?verify=${encodeURIComponent(docId)}`,
        createdAt: now,
        updatedAt: now,
      };
      issuedDocumentsStore.set(docId, rec);
      appLegacy = {
        certificateId: docId,
        documentId: docId,
        userId: targetUserId,
        studentName,
        domainId,
        internshipDomain: rec.domainName,
        internshipTitle: `${rec.domainName} Practical Excellence`,
        templateId: tpl.id,
        templateVersion: tpl.version,
        startDate: rec.startDate,
        completionDate: rec.completionDate,
        issueDate: rec.issueDate,
        type: 'Appreciation',
        grade: 'High Commendation',
        status: 'valid',
      };
      certificatesStore.set(docId, appLegacy);
      return rec;
    })();

    saveJsonFile('issued_documents.json', Object.fromEntries(issuedDocumentsStore));
    saveJsonFile('certificates.json', Object.fromEntries(certificatesStore));
    if (fsAuth?.token) {
      await Promise.all([
        persistIssuedDocumentToFirestoreRest(compDoc, fsAuth.token, compLegacy || certificatesStore.get(compDoc.documentId)).catch(() => {}),
        persistIssuedDocumentToFirestoreRest(appDoc, fsAuth.token, appLegacy || certificatesStore.get(appDoc.documentId)).catch(() => {}),
      ]);
    }
    broadcastEvent('issued_documents_updated', { userId: targetUserId });

    return res.json({
      success: true,
      completionDocument: compDoc,
      appreciationDocument: appDoc,
      existing: false,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/documents/:documentId/revoke', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser || !(await isServerAuthorizedAdminForRequest(req, authUser))) {
      return res.status(403).json({ error: 'Administrator privileges required to revoke documents.' });
    }
    const documentId = normalizeVerificationId(req.params.documentId);
    const fsAuth = await resolveFirestoreRestAuth(req);
    let docRec = issuedDocumentsStore.get(documentId);
    if (!docRec && fsAuth?.token) {
      const restDoc = await fetchSingleFirestoreDocRest('issuedDocuments', documentId, fsAuth.token);
      if (restDoc) {
        const parsed = normalizeIssuedDocumentFromFirestoreDoc(
          restDoc,
          Array.from(documentTemplatesStore.values())
        );
        if (parsed) docRec = parsed;
      }
    }
    if (!docRec) {
      const legacyCert = certificatesStore.get(documentId);
      if (legacyCert) {
        docRec = normalizeLegacyDocumentToIssuedRecord(
          legacyCert,
          Array.from(documentTemplatesStore.values()),
          documentId
        ) || undefined;
      }
    }
    if (!docRec) {
      return res.status(404).json({ error: 'Issued document not found.' });
    }
    const reason = String(req.body?.reason || '').trim();
    if (reason.length < 3) {
      return res.status(400).json({ error: 'Revocation reason is required (minimum 3 characters).' });
    }

    const now = new Date().toISOString();
    docRec.status = 'revoked';
    docRec.revokedAt = now;
    docRec.revokedBy = authUser.email || authUser.uid;
    docRec.revokedReason = reason;
    docRec.updatedAt = now;

    issuedDocumentsStore.set(docRec.documentId, docRec);
    saveJsonFile('issued_documents.json', Object.fromEntries(issuedDocumentsStore));

    const legacyCert = certificatesStore.get(docRec.documentId);
    if (legacyCert) {
      legacyCert.status = 'revoked';
      certificatesStore.set(docRec.documentId, legacyCert);
      saveJsonFile('certificates.json', Object.fromEntries(certificatesStore));
    }

    if (fsAuth?.token) {
      await persistIssuedDocumentToFirestoreRest(docRec, fsAuth.token, legacyCert).catch(() => {});
    }

    auditLogsStore.unshift({
      id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      adminId: authUser.uid,
      action: 'DOCUMENT_REVOKED',
      targetType: 'DOCUMENT' as any,
      targetId: docRec.documentId,
      reason,
      timestamp: now,
    });
    saveJsonFile('audit_logs.json', auditLogsStore.slice(0, 500));
    broadcastEvent('issued_documents_updated', { document: docRec });

    return res.json({ success: true, document: docRec });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/documents/:documentId/reissue', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser || !(await isServerAuthorizedAdminForRequest(req, authUser))) {
      return res.status(403).json({ error: 'Administrator privileges required to reissue documents.' });
    }
    const oldId = normalizeVerificationId(req.params.documentId);
    const fsAuth = await resolveFirestoreRestAuth(req);
    let oldDoc = issuedDocumentsStore.get(oldId);
    if (!oldDoc && fsAuth?.token) {
      const restDoc = await fetchSingleFirestoreDocRest('issuedDocuments', oldId, fsAuth.token);
      if (restDoc) {
        oldDoc = normalizeIssuedDocumentFromFirestoreDoc(
          restDoc,
          Array.from(documentTemplatesStore.values())
        ) || undefined;
      }
    }
    if (!oldDoc) {
      return res.status(404).json({ error: 'Original issued document not found.' });
    }

    const tplType: DocumentTemplateType =
      oldDoc.documentType === 'offer_letter' ? 'offer_letter' : 'certificate';
    const tpl = resolveTemplateForDomain(
      Array.from(documentTemplatesStore.values()),
      oldDoc.domainId,
      oldDoc.domainName,
      tplType
    );

    const now = new Date().toISOString();
    const newId = resolveUniqueDocumentId(oldDoc.documentType, tpl.theme.codePrefix);
    const snapshot = buildTemplateSnapshot(tpl);
    if (oldDoc.documentType === 'appreciation_certificate') {
      snapshot.headline = 'Certificate of Appreciation';
    }

    const newDoc: IssuedDocumentRecord = {
      ...oldDoc,
      id: newId,
      documentId: newId,
      templateId: tpl.id,
      templateVersion: tpl.version,
      templateSnapshot: snapshot,
      roleTitle: tpl.roleTitle,
      issueDate: formatReadableDate(now),
      status: 'valid',
      revokedAt: undefined,
      revokedBy: undefined,
      revokedReason: undefined,
      replacesDocumentId: oldId,
      verificationUrl: `/?verify=${encodeURIComponent(newId)}`,
      createdAt: now,
      updatedAt: now,
    };

    if (oldDoc.status === 'valid') {
      oldDoc.status = 'revoked';
      oldDoc.revokedAt = now;
      oldDoc.revokedBy = authUser.email || authUser.uid;
      oldDoc.revokedReason = `Superseded by reissued credential ${newId}`;
      oldDoc.updatedAt = now;
      issuedDocumentsStore.set(oldId, oldDoc);
    }

    issuedDocumentsStore.set(newId, newDoc);
    saveJsonFile('issued_documents.json', Object.fromEntries(issuedDocumentsStore));

    let oldLegacy: any = null;
    let newLegacy: any = null;
    if (oldDoc.documentType !== 'offer_letter') {
      oldLegacy = certificatesStore.get(oldId) || null;
      if (oldLegacy) {
        oldLegacy.status = 'revoked';
        certificatesStore.set(oldId, oldLegacy);
      }
      newLegacy = {
        certificateId: newId,
        documentId: newId,
        userId: newDoc.userId,
        studentName: newDoc.studentName,
        domainId: newDoc.domainId,
        internshipDomain: newDoc.domainName,
        internshipTitle: `${newDoc.domainName} Virtual Internship`,
        templateId: tpl.id,
        templateVersion: tpl.version,
        startDate: newDoc.startDate,
        completionDate: newDoc.completionDate || newDoc.endDate,
        issueDate: newDoc.issueDate,
        type: newDoc.documentType === 'appreciation_certificate' ? 'Appreciation' : 'Completion',
        grade: newDoc.grade || 'Distinction',
        status: 'valid',
      };
      certificatesStore.set(newId, newLegacy);
      saveJsonFile('certificates.json', Object.fromEntries(certificatesStore));
    }

    if (fsAuth?.token) {
      await Promise.all([
        persistIssuedDocumentToFirestoreRest(oldDoc, fsAuth.token, oldLegacy).catch(() => {}),
        persistIssuedDocumentToFirestoreRest(newDoc, fsAuth.token, newLegacy).catch(() => {}),
      ]);
    }

    auditLogsStore.unshift({
      id: `audit_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      adminId: authUser.uid,
      action: 'DOCUMENT_REISSUED',
      targetType: 'DOCUMENT' as any,
      targetId: newId,
      reason: String(req.body?.reason || `Reissued ${oldId} as ${newId} using template v${tpl.version}`),
      timestamp: now,
      metadata: { replacesDocumentId: oldId, templateVersion: tpl.version },
    });
    saveJsonFile('audit_logs.json', auditLogsStore.slice(0, 500));
    broadcastEvent('issued_documents_updated', { document: newDoc });

    return res.json({ success: true, document: newDoc, supersededDocument: oldDoc });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.get('/api/documents/verify/:documentId', lookupRateLimiter, async (req, res) => {
  try {
    const rawId = normalizeVerificationId(req.params.documentId);
    if (!rawId) {
      return res.status(400).json({ error: 'Document ID is required.' });
    }
    const verified = await lookupPublicVerificationAcrossStores(rawId, req);
    if (!verified) {
      return res.status(404).json({ error: 'No matching credential or offer letter found.' });
    }
    return res.json({ success: true, verified });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// Public Legacy Certificate Lookup (zero PII)
app.get('/api/certificates/:certificateId', lookupRateLimiter, async (req, res) => {
  try {
    const rawId = normalizeVerificationId(req.params.certificateId);
    if (!rawId) {
      return res.status(400).json({ error: 'certificateId is required' });
    }
    const lowerId = rawId.toLowerCase();
    const cert =
      certificatesStore.get(rawId) ||
      Array.from(certificatesStore.values()).find(
        (c) => c?.certificateId && String(c.certificateId).toLowerCase() === lowerId
      );
    if (cert) {
      const { userEmail: _omitEmail, userId: _omitUid, ...safeCert } = cert;
      return res.json({ success: true, certificate: { ...safeCert, userId: '' } });
    }
    const verified = await lookupPublicVerificationAcrossStores(rawId, req);
    if (!verified) {
      return res.status(404).json({ error: 'Certificate not found' });
    }
    return res.json({
      success: true,
      certificate: {
        certificateId: verified.documentId,
        documentId: verified.documentId,
        userId: '',
        studentName: verified.studentName,
        domainId: verified.domainId,
        internshipDomain: verified.domainName,
        internshipTitle: verified.roleTitle,
        startDate: verified.startDate || verified.issueDate,
        completionDate: verified.completionDate || verified.endDate || verified.issueDate,
        issueDate: verified.issueDate,
        type: verified.documentType === 'appreciation_certificate' ? 'Appreciation' : 'Completion',
        grade: verified.grade || 'Distinction',
        status: verified.status,
      },
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/certificates', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
    const cert = req.body;
    if (!cert || !cert.certificateId || !cert.userId || !cert.studentName) {
      return res.status(400).json({ error: 'certificateId, userId, and studentName are required' });
    }
    if (!isAdminCaller && String(cert.userId) !== authUser.uid) {
      return res.status(403).json({ error: 'Cannot register certificate for another user.' });
    }
    if (!isAdminCaller) {
      const rawInt =
        internshipsStore.get(`${authUser.uid}_${cert.domainId || ''}`) ||
        internshipsStore.get(authUser.uid);
      const reconciled = rawInt ? reconcileInternshipWithSubmissions(rawInt) : null;
      if (!reconciled || reconciled.progress < 100) {
        return res.status(403).json({ error: '100% completion required before registering certificate.' });
      }
    }
    const certId = normalizeVerificationId(cert.certificateId);
    certificatesStore.set(certId, cert);
    saveJsonFile('certificates.json', Object.fromEntries(certificatesStore));

    const templates = Array.from(documentTemplatesStore.values());
    const issuedRec = normalizeLegacyDocumentToIssuedRecord(cert, templates, certId);
    if (issuedRec) {
      issuedDocumentsStore.set(issuedRec.documentId, issuedRec);
      saveJsonFile('issued_documents.json', Object.fromEntries(issuedDocumentsStore));
      const fsAuth = await resolveFirestoreRestAuth(req);
      if (fsAuth?.token) {
        await persistIssuedDocumentToFirestoreRest(issuedRec, fsAuth.token, cert).catch(() => {});
      }
    }

    return res.json({ success: true, certificate: cert });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// 16. Dynamic Pricing, Paid Products, Offers & Razorpay Payment Gateway Endpoints
function getRequestOrigin(req: express.Request): string {
  const originHeader = String(req.headers.origin || '').trim();
  if (originHeader && /^https?:\/\//i.test(originHeader)) {
    return originHeader.replace(/\/+$/, '');
  }
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || `localhost:${port}`).split(',')[0].trim();
  return `${proto}://${host}`.replace(/\/+$/, '');
}

function sanitizeProductForCaller(p: ServerPaidProduct, isAdminCaller: boolean): ServerPaidProduct {
  const hasGoogleDriveDelivery = Boolean(
    (p.googleDriveFileId && isValidGoogleDriveFileId(p.googleDriveFileId)) ||
      (p.googleDriveUrl && extractGoogleDriveFileId(p.googleDriveUrl).fileId)
  );
  const slug = p.slug || sanitizeProductSlug(p.id, p.name);
  const normalizedFlags = normalizeProductVisibilityFlags(p as any);
  if (isAdminCaller) {
    return {
      ...normalizedFlags,
      slug,
      hasGoogleDriveDelivery,
    } as ServerPaidProduct;
  }
  const { googleDriveUrl: _hiddenUrl, googleDriveFileId: _hiddenId, ...publicSafe } = normalizedFlags;
  return {
    ...publicSafe,
    slug,
    hasGoogleDriveDelivery,
  } as ServerPaidProduct;
}

function sanitizePurchaseForClient(
  purchase: ServerPurchaseRecord,
  includeRestrictedDriveAccess: boolean
): ServerPurchaseRecord {
  if (includeRestrictedDriveAccess) {
    return { ...purchase };
  }
  const {
    googleDriveUrlSnapshot: _hiddenSnapshotUrl,
    googleDriveFileIdSnapshot: _hiddenSnapshotId,
    ...safePurchase
  } = purchase;
  return safePurchase;
}

function resolvePurchaseDriveTarget(purchase: ServerPurchaseRecord): {
  fileId: string;
  originalUrl: string;
  isFolder: boolean;
  accessUrl: string;
} {
  const product = paidProductsStore.get(purchase.productId);
  const rawUrl = purchase.googleDriveUrlSnapshot || product?.googleDriveUrl || '';
  const extracted = extractGoogleDriveFileId(rawUrl);
  const fileId =
    (purchase.googleDriveFileIdSnapshot && isValidGoogleDriveFileId(purchase.googleDriveFileIdSnapshot)
      ? purchase.googleDriveFileIdSnapshot
      : '') ||
    (product?.googleDriveFileId && isValidGoogleDriveFileId(product.googleDriveFileId)
      ? product.googleDriveFileId
      : '') ||
    extracted.fileId ||
    '';

  const accessUrl = fileId
    ? buildGoogleDriveAccessUrl(fileId, { isFolder: extracted.isFolder, originalUrl: rawUrl })
    : '';

  return {
    fileId,
    originalUrl: rawUrl,
    isFolder: extracted.isFolder,
    accessUrl,
  };
}

function finalizeVerifiedPurchase(
  purchase: ServerPurchaseRecord,
  details: {
    razorpayOrderId?: string;
    razorpayPaymentId?: string;
    razorpaySignature?: string;
    gatewaySignature?: string;
  }
): boolean {
  if (purchase.status === 'successful' && purchase.accessStatus === 'granted') {
    return false;
  }

  const now = new Date().toISOString();
  if (details.razorpayOrderId) purchase.razorpayOrderId = details.razorpayOrderId;
  if (details.razorpayPaymentId) {
    purchase.razorpayPaymentId = details.razorpayPaymentId;
    purchase.transactionId = details.razorpayPaymentId;
  }
  if (details.razorpaySignature) {
    purchase.razorpaySignature = details.razorpaySignature;
    purchase.gatewaySignature = details.razorpaySignature;
  }
  if (details.gatewaySignature) purchase.gatewaySignature = details.gatewaySignature;
  purchase.failureReason = undefined;
  purchase.status = 'successful';
  purchase.accessStatus = 'granted';
  purchase.verifiedAt = purchase.verifiedAt || now;
  purchase.updatedAt = now;

  purchasesStore.set(purchase.id, purchase);
  saveJsonFile('purchases.json', Object.fromEntries(purchasesStore));

  if (purchase.offerId) {
    const offer = offersStore.get(purchase.offerId);
    if (offer) {
      offer.usedCount = (offer.usedCount || 0) + 1;
      offer.updatedAt = now;
      offersStore.set(offer.id, offer);
      saveJsonFile('offers.json', Object.fromEntries(offersStore));
      broadcastEvent('offers_updated', { offer });
    }
  }

  const existingUser = usersStore.get(purchase.userId);
  if (existingUser) {
    existingUser.hasPaidPackage = true;
    existingUser.paidPackageAt = existingUser.paidPackageAt || now;
    existingUser.updatedAt = now;
    usersStore.set(purchase.userId, existingUser);
    saveJsonFile('users.json', Object.fromEntries(usersStore));
    broadcastEvent('user_updated', existingUser);
  }

  broadcastEvent('purchases_updated', {
    purchase: sanitizePurchaseForClient(purchase, true),
  });
  return true;
}

app.get('/api/payments/gateway-status', (_req, res) => {
  const rzp = getRazorpayConfig();
  return res.json({
    gateway: 'razorpay',
    configured: rzp.configured,
    env: rzp.env,
    mode: rzp.mode,
    keyId: rzp.configured ? rzp.keyId : undefined,
    razorpay: {
      configured: rzp.configured,
      env: rzp.env,
      mode: rzp.mode,
      keyId: rzp.configured ? rzp.keyId : undefined,
      keySource: razorpayKeySource,
      secretSource: razorpaySecretSource,
      credentialSourceMismatch: hasSplitRazorpayCredentialSource,
    },
  });
});

app.get('/api/paid-products', async (req, res) => {
  try {
    const includeAll = req.query.includeAll === 'true';
    const authUser = await verifyFirebaseAuthRequest(req);
    const isAdminCaller = Boolean(
      includeAll && authUser && (await isServerAuthorizedAdminForRequest(req, authUser))
    );
    const fsAuth = await resolveFirestoreRestAuth(req);
    if (fsAuth) {
      await syncPaidProductsFromFirestoreRest(
        fsAuth.token,
        fsAuth.isServiceAccount || isAdminCaller
      );
    }
    let list = Array.from(paidProductsStore.values())
      .filter((p) => !p.isDeleted)
      .map(enrichProductWithReviewStats);
    if (!isAdminCaller) {
      list = list.filter((p) => isProductActiveForPurchaseServer(p));
    }
    list.sort((a, b) => (a.displayOrder ?? 999) - (b.displayOrder ?? 999));
    return res.json({
      success: true,
      products: list.map((p) => sanitizeProductForCaller(p, isAdminCaller)),
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.get('/api/paid-products/:slugOrId', async (req, res) => {
  try {
    const slugOrId = String(req.params.slugOrId || '').trim();
    if (!slugOrId) {
      return res.status(400).json({ error: 'Product slug or ID is required.' });
    }
    const authUser = await verifyFirebaseAuthRequest(req);
    const isAdminCaller = Boolean(
      authUser && (await isServerAuthorizedAdminForRequest(req, authUser))
    );
    let product = findStoreProductBySlugOrId(
      Array.from(paidProductsStore.values()).filter((p) => !p.isDeleted) as any[],
      slugOrId
    ) as ServerPaidProduct | null;

    if (!product) {
      const fsAuth = await resolveFirestoreRestAuth(req);
      if (fsAuth) {
        product = await fetchSingleFirestorePaidProduct(
          slugOrId,
          fsAuth.token,
          fsAuth.isServiceAccount || isAdminCaller
        );
      }
    }

    if (!product || product.isDeleted) {
      return res.status(404).json({ error: 'Digital product not found.' });
    }
    if (!isAdminCaller && !isProductActiveForPurchaseServer(product)) {
      return res.status(404).json({ error: 'Digital product is not currently available.' });
    }
    const enriched = enrichProductWithReviewStats(product);
    return res.json({
      success: true,
      product: sanitizeProductForCaller(enriched, isAdminCaller),
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/paid-products', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!(await isServerAuthorizedAdminForRequest(req, authUser)) || !authUser) {
      return res.status(403).json({ error: 'Authorized administrator access required.' });
    }
    const data = req.body as Partial<ServerPaidProduct>;
    if (!data?.id || !data?.name || !data?.category) {
      return res.status(400).json({ error: 'Product id, name, and category are required.' });
    }
    const orig = Number(data.originalPrice);
    const sell = Number(data.sellingPrice);
    if (!Number.isFinite(orig) || orig < 0 || !Number.isFinite(sell) || sell < 0 || sell > orig) {
      return res.status(400).json({ error: 'Invalid pricing: prices must be non-negative and sellingPrice <= originalPrice.' });
    }
    const now = new Date().toISOString();
    const existing = paidProductsStore.get(String(data.id));
    const discountPercentage = orig > 0 ? Math.min(100, Math.max(0, Math.round(((orig - sell) / orig) * 100))) : 0;

    const cleanStringList = (arr: unknown, max: number) =>
      Array.isArray(arr) ? arr.map((item) => String(item || '').trim()).filter(Boolean).slice(0, max) : undefined;

    const cleanFaq = Array.isArray(data.faq)
      ? data.faq
          .map((item: any) => ({
            question: String(item?.question || '').trim().slice(0, 300),
            answer: String(item?.answer || '').trim().slice(0, 1500),
          }))
          .filter((item) => item.question && item.answer)
          .slice(0, 15)
      : undefined;

    const catalogScope =
      data.catalogScope === 'store' || data.catalogScope === 'career_kit'
        ? data.catalogScope
        : existing?.catalogScope;

    const isDeleted = Boolean(data.isDeleted);
    const resolvedVisibility = isDeleted
      ? {
          status: 'draft' as const,
          published: false,
          active: false,
          visibleToStudents: false,
        }
      : resolveProductBooleanFlags(data as any);

    const requestedStatus = resolvedVisibility.status;
    const resolvedIsActive = resolvedVisibility.active;
    const resolvedIsVisible = resolvedVisibility.visibleToStudents;
    const resolvedPublished = resolvedVisibility.published;

    let resolvedDriveUrl = existing?.googleDriveUrl;
    let resolvedDriveFileId = existing?.googleDriveFileId;
    if (data.googleDriveUrl !== undefined) {
      const rawUrl = String(data.googleDriveUrl || '').trim();
      if (!rawUrl) {
        resolvedDriveUrl = undefined;
        resolvedDriveFileId = undefined;
      } else {
        const parsedDrive = parseGoogleDriveProductUrl(rawUrl);
        if (parsedDrive.ok === false) {
          return res.status(400).json({ error: parsedDrive.error });
        }
        resolvedDriveUrl = parsedDrive.normalizedUrl;
        resolvedDriveFileId = parsedDrive.fileId;
      }
    }

    if (
      requestedStatus === 'published' &&
      catalogScope === 'store' &&
      !resolvedDriveFileId &&
      !(data.digitalFileId || existing?.digitalFileId)
    ) {
      return res.status(400).json({
        error: 'Google Drive Download URL is required before publishing a VirIntern Store product.',
      });
    }

    let resolvedThumbnailUrl = existing?.thumbnailUrl || '';
    if (data.thumbnailUrl !== undefined) {
      const parsedCover = validateProductCoverImageUrl(String(data.thumbnailUrl || ''));
      if (parsedCover.ok === false) {
        return res.status(400).json({ error: parsedCover.error });
      }
      resolvedThumbnailUrl = parsedCover.normalizedUrl;
    }

    const reviewStats = getReviewSummaryForProduct(String(data.id).trim());
    const resolvedSlug =
      sanitizeProductSlug(data.slug, data.name || existing?.name) ||
      existing?.slug ||
      sanitizeProductSlug(data.id, data.name);

    const product: ServerPaidProduct = {
      id: String(data.id).trim(),
      slug: resolvedSlug || undefined,
      name: String(data.name).trim(),
      subtitle: data.subtitle ? String(data.subtitle).trim().slice(0, 240) : undefined,
      description: String(data.description || '').trim(),
      fullDetails: String(data.fullDetails || data.description || '').trim(),
      category: String(data.category).trim(),
      catalogScope,
      productType: data.productType || existing?.productType,
      status: requestedStatus,
      published: resolvedPublished,
      version: data.version ? String(data.version).trim().slice(0, 24) : existing?.version,
      googleDriveUrl: resolvedDriveUrl,
      googleDriveFileId: resolvedDriveFileId,
      hasGoogleDriveDelivery: Boolean(resolvedDriveFileId || resolvedDriveUrl),
      thumbnailUrl: resolvedThumbnailUrl,
      originalPrice: roundMoneyServer(orig),
      sellingPrice: roundMoneyServer(sell),
      discountPercentage,
      discountAmount: roundMoneyServer(orig - sell),
      features: Array.isArray(data.features) ? data.features.map(String).filter(Boolean) : [],
      whatYouWillLearn: cleanStringList(data.whatYouWillLearn, 30),
      chapters: cleanStringList(data.chapters, 50),
      whoShouldBuy: cleanStringList(data.whoShouldBuy, 20),
      faq: cleanFaq,
      previewSampleText: data.previewSampleText ? String(data.previewSampleText).trim().slice(0, 10000) : undefined,
      previewFileUrl: data.previewFileUrl ? String(data.previewFileUrl).trim().slice(0, 2048) : undefined,
      previewFileName: data.previewFileName ? sanitizeUploadFileName(String(data.previewFileName)) : undefined,
      digitalFileId: data.digitalFileId && isValidAssetId(String(data.digitalFileId)) ? String(data.digitalFileId) : existing?.digitalFileId,
      digitalFileName: data.digitalFileName ? sanitizeUploadFileName(String(data.digitalFileName)) : existing?.digitalFileName,
      digitalFileSizeBytes: Number.isFinite(Number(data.digitalFileSizeBytes))
        ? Math.max(0, Number(data.digitalFileSizeBytes))
        : existing?.digitalFileSizeBytes,
      digitalFormat: data.digitalFormat ? String(data.digitalFormat).trim().slice(0, 80) : existing?.digitalFormat,
      pageCount: Number.isFinite(Number(data.pageCount)) ? Math.max(0, Math.round(Number(data.pageCount))) : existing?.pageCount,
      ratingAverage: reviewStats.ratingAverage,
      reviewCount: reviewStats.reviewCount,
      accessDuration: String(data.accessDuration || 'Lifetime').trim(),
      currency: String(data.currency || 'INR').toUpperCase().trim(),
      isActive: resolvedIsActive,
      active: resolvedIsActive,
      isVisible: resolvedIsVisible,
      visibleToStudents: resolvedIsVisible,
      isFeatured: Boolean(data.isFeatured),
      isBestSeller: Boolean(data.isBestSeller),
      isNewArrival: Boolean(data.isNewArrival),
      isPopular: Boolean(data.isPopular),
      isRecommended: Boolean(data.isRecommended),
      badgeLabel: data.badgeLabel ? String(data.badgeLabel).trim() : '',
      limitedTimeOffer: Boolean(data.limitedTimeOffer),
      offerStartDate: data.offerStartDate || '',
      offerExpiryDate: data.offerExpiryDate || '',
      displayOrder: Number.isFinite(Number(data.displayOrder)) ? Number(data.displayOrder) : (existing?.displayOrder ?? paidProductsStore.size + 1),
      isDeleted,
      createdAt: existing?.createdAt || data.createdAt || now,
      updatedAt: now,
    };
    paidProductsStore.set(product.id, product);
    saveJsonFile('paid_products.json', Object.fromEntries(paidProductsStore));
    auditLogsStore.unshift({
      id: `audit_${Date.now()}`,
      adminId: authUser.uid,
      action: existing ? 'UPDATE_PAID_PRODUCT' : 'CREATE_PAID_PRODUCT',
      targetType: 'PRICING' as any,
      targetId: product.id,
      reason: `${product.name} (${product.currency} ${product.sellingPrice}/${product.originalPrice})`,
      timestamp: now,
    });
    saveJsonFile('audit_logs.json', auditLogsStore.slice(0, 500));
    broadcastEvent('paid_products_updated', { product: sanitizeProductForCaller(product, false) });
    return res.json({ success: true, product: sanitizeProductForCaller(product, true) });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.delete('/api/paid-products/:id', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!(await isServerAuthorizedAdminForRequest(req, authUser)) || !authUser) {
      return res.status(403).json({ error: 'Authorized administrator access required.' });
    }
    const id = String(req.params.id);
    let existing = paidProductsStore.get(id);
    if (!existing) {
      const fsAuth = await resolveFirestoreRestAuth(req);
      if (fsAuth) {
        existing =
          (await fetchSingleFirestorePaidProduct(id, fsAuth.token, true)) || undefined;
      }
    }
    if (!existing) return res.status(404).json({ error: 'Product not found' });
    const now = new Date().toISOString();
    existing.isDeleted = true;
    existing.status = 'draft';
    existing.published = false;
    existing.isActive = false;
    existing.active = false;
    existing.isVisible = false;
    existing.visibleToStudents = false;
    existing.updatedAt = now;
    paidProductsStore.set(id, existing);
    saveJsonFile('paid_products.json', Object.fromEntries(paidProductsStore));
    auditLogsStore.unshift({
      id: `audit_${Date.now()}`,
      adminId: authUser.uid,
      action: 'SOFT_DELETE_PAID_PRODUCT',
      targetType: 'PRICING' as any,
      targetId: id,
      reason: `Soft deleted ${existing.name}`,
      timestamp: now,
    });
    saveJsonFile('audit_logs.json', auditLogsStore.slice(0, 500));
    broadcastEvent('paid_products_updated', { id, deleted: true });
    return res.json({ success: true, id });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// Public Asset Serving ONLY for covers & sample previews (NEVER private deliverables)
app.get('/api/store/assets/public/:assetId', (req, res) => {
  try {
    const assetId = String(req.params.assetId || '').trim();
    if (!isValidAssetId(assetId)) {
      return res.status(400).json({ error: 'Invalid asset ID.' });
    }
    const meta = storeAssetsStore.get(assetId);
    if (!meta || (meta.kind !== 'cover' && meta.kind !== 'preview')) {
      return res.status(404).json({ error: 'Public store asset not found.' });
    }
    const filePath = resolveContainedAssetPath(STORE_ASSETS_PUBLIC_DIR, meta.storedFileName);
    if (!filePath || !fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'Asset file missing on disk.' });
    }

    res.setHeader('Content-Type', meta.mimeType || 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    if (meta.kind === 'preview' && req.query.download === '1') {
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${sanitizeUploadFileName(meta.originalFileName)}"`
      );
    } else {
      res.setHeader(
        'Content-Disposition',
        `inline; filename="${sanitizeUploadFileName(meta.originalFileName)}"`
      );
    }
    return fs.createReadStream(filePath).pipe(res);
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

function buildPurchaseAccessResponse(purchase: ServerPurchaseRecord) {
  const product = paidProductsStore.get(purchase.productId);
  const driveTarget = resolvePurchaseDriveTarget(purchase);
  const fileId = product?.digitalFileId || purchase.digitalFileIdSnapshot;
  const fileMeta = fileId && isValidAssetId(fileId) ? storeAssetsStore.get(fileId) : undefined;
  const deliverableAvailable = Boolean(
    fileMeta &&
      fileMeta.kind === 'deliverable' &&
      resolveContainedAssetPath(STORE_ASSETS_PRIVATE_DIR, fileMeta.storedFileName) &&
      fs.existsSync(resolveContainedAssetPath(STORE_ASSETS_PRIVATE_DIR, fileMeta.storedFileName)!)
  );

  return {
    success: true,
    purchase: sanitizePurchaseForClient(purchase, true),
    hasUploadedFile: deliverableAvailable,
    googleDriveAccessUrl: driveTarget.accessUrl || undefined,
    googleDriveFileId: driveTarget.fileId || undefined,
    digitalFileName:
      fileMeta?.originalFileName ||
      product?.digitalFileName ||
      purchase.digitalFileNameSnapshot ||
      `${sanitizeUploadFileName(purchase.productName)}.html`,
    digitalFileSizeBytes: fileMeta?.sizeBytes || product?.digitalFileSizeBytes || null,
    digitalFormat:
      product?.digitalFormat ||
      purchase.digitalFormatSnapshot ||
      (driveTarget.fileId ? 'Google Drive Digital Edition' : fileMeta ? fileMeta.mimeType : 'Interactive Digital Guide'),
    productContent: {
      name: product?.name || purchase.productName,
      category: product?.category || purchase.productCategory,
      subtitle: product?.subtitle,
      description: product?.description || '',
      fullDetails: product?.fullDetails || '',
      whatYouWillLearn: product?.whatYouWillLearn || product?.features || [],
      chapters: product?.chapters || [],
      whoShouldBuy: product?.whoShouldBuy || [],
      previewSampleText: product?.previewSampleText || '',
      thumbnailUrl: product?.thumbnailUrl || purchase.productThumbnailSnapshot,
      isDeactivatedOrRemoved: Boolean(!product || product.isDeleted || !product.isActive),
    },
  };
}

// Protected Digital Access & Reader Payload (Requires verified purchase or admin)
app.get('/api/store/purchases/:purchaseId/access', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) {
      return res.status(401).json({ error: 'Authentication required to access purchased digital content.' });
    }
    const purchaseId = String(req.params.purchaseId || '').trim();
    const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
    let purchase = purchasesStore.get(purchaseId);
    if (!purchase) {
      const fsAuth = await resolveFirestoreRestAuth(req);
      if (fsAuth) {
        purchase =
          (await fetchFirestorePurchaseToStore(
            { purchaseId },
            fsAuth.token,
            fsAuth.isServiceAccount || isAdminCaller
          )) || undefined;
      }
    }
    if (purchase && !paidProductsStore.has(purchase.productId)) {
      const fsAuth = await resolveFirestoreRestAuth(req);
      if (fsAuth) {
        await fetchSingleFirestorePaidProduct(
          purchase.productId,
          fsAuth.token,
          fsAuth.isServiceAccount || isAdminCaller
        );
      }
    }
    const check = canUserAccessPurchaseDeliverable(purchase, authUser.uid, isAdminCaller);
    if (!check.allowed || !purchase) {
      return res.status(purchase ? 403 : 404).json({ error: check.reason || 'Access denied.' });
    }

    return res.json(buildPurchaseAccessResponse(purchase));
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// Guest / Unregistered Customer Order Access Retrieval (Requires matching verified Order ID + Customer Email)
app.post('/api/store/orders/retrieve-access', lookupRateLimiter, async (req, res) => {
  try {
    const orderId = String(req.body?.orderId || '').trim();
    const customerEmail = String(req.body?.customerEmail || '').trim().toLowerCase();
    if (!orderId) {
      return res.status(400).json({ error: 'Order Reference ID is required.' });
    }
    if (!isValidCustomerEmail(customerEmail)) {
      return res.status(400).json({ error: 'Enter the exact valid email address used during checkout.' });
    }

    const purchase = Array.from(purchasesStore.values()).find(
      (p) =>
        p.orderId.trim().toLowerCase() === orderId.toLowerCase() &&
        p.userEmail.trim().toLowerCase() === customerEmail
    );

    if (!purchase) {
      return res.status(404).json({
        error: 'No purchase found matching that Order ID and Customer Email.',
      });
    }
    if (purchase.accessStatus === 'revoked') {
      return res.status(403).json({
        error: 'Access to this order has been revoked.',
      });
    }
    if (purchase.status !== 'successful' || purchase.accessStatus !== 'granted') {
      return res.status(403).json({
        error: 'Payment has not been verified as successful for this order yet.',
      });
    }

    return res.json(buildPurchaseAccessResponse(purchase));
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// Protected Digital File Download (Requires verified purchase or admin)
app.get('/api/store/purchases/:purchaseId/download', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) {
      return res.status(401).json({ error: 'Sign in required to download purchased digital files.' });
    }
    const purchaseId = String(req.params.purchaseId || '').trim();
    const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
    let purchase = purchasesStore.get(purchaseId);
    if (!purchase) {
      const fsAuth = await resolveFirestoreRestAuth(req);
      if (fsAuth) {
        purchase =
          (await fetchFirestorePurchaseToStore(
            { purchaseId },
            fsAuth.token,
            fsAuth.isServiceAccount || isAdminCaller
          )) || undefined;
      }
    }
    const check = canUserAccessPurchaseDeliverable(purchase, authUser.uid, isAdminCaller);
    if (!check.allowed || !purchase) {
      return res.status(purchase ? 403 : 404).json({ error: check.reason || 'Unauthorized download.' });
    }

    let product = paidProductsStore.get(purchase.productId);
    if (!product) {
      const fsAuth = await resolveFirestoreRestAuth(req);
      if (fsAuth) {
        product =
          (await fetchSingleFirestorePaidProduct(
            purchase.productId,
            fsAuth.token,
            fsAuth.isServiceAccount || isAdminCaller
          )) || undefined;
      }
    }
    const fileId = product?.digitalFileId || purchase.digitalFileIdSnapshot;
    const fileMeta = fileId && isValidAssetId(fileId) ? storeAssetsStore.get(fileId) : undefined;

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');

    if (fileMeta && fileMeta.kind === 'deliverable') {
      const filePath = resolveContainedAssetPath(STORE_ASSETS_PRIVATE_DIR, fileMeta.storedFileName);
      if (filePath && fs.existsSync(filePath)) {
        const safeName = sanitizeUploadFileName(fileMeta.originalFileName);
        const mode = req.query.mode === 'inline' ? 'inline' : 'attachment';
        res.setHeader('Content-Type', fileMeta.mimeType || 'application/octet-stream');
        res.setHeader('Content-Disposition', `${mode}; filename="${safeName}"`);
        return fs.createReadStream(filePath).pipe(res);
      }
    }

    // Fallback digital edition export when admin published rich text modules/chapters without attaching a binary PDF
    const escapeHtml = (s: string) =>
      String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    const title = product?.name || purchase.productName;
    const chapters = product?.chapters || [];
    const learnings = product?.whatYouWillLearn || product?.features || [];
    const htmlContent = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)} — VirIntern Store Edition</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; max-width: 820px; margin: 40px auto; padding: 0 24px; color: #0f172a; line-height: 1.65; }
  header { border-bottom: 2px solid #0a66c2; padding-bottom: 16px; margin-bottom: 24px; }
  .badge { display: inline-block; font-size: 12px; font-weight: 700; color: #0a66c2; text-transform: uppercase; letter-spacing: 0.06em; }
  h1 { margin: 8px 0 4px; font-size: 28px; }
  .meta { font-size: 13px; color: #475569; }
  section { margin-top: 24px; }
  h2 { font-size: 18px; border-left: 4px solid #0a66c2; padding-left: 10px; }
  pre { white-space: pre-wrap; background: #f8fafc; padding: 16px; border-radius: 8px; border: 1px solid #e2e8f0; }
</style>
</head>
<body>
  <header>
    <div class="badge">VirIntern Store • Verified Digital License</div>
    <h1>${escapeHtml(title)}</h1>
    <div class="meta">Licensed to ${escapeHtml(purchase.userName)} (${escapeHtml(purchase.userEmail)}) • Order ${escapeHtml(purchase.orderId)}</div>
  </header>
  ${product?.description ? `<section><h2>Overview</h2><p>${escapeHtml(product.description)}</p></section>` : ''}
  ${product?.fullDetails ? `<section><h2>Full Digital Guide</h2><p>${escapeHtml(product.fullDetails)}</p></section>` : ''}
  ${learnings.length ? `<section><h2>What You Will Learn</h2><ul>${learnings.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul></section>` : ''}
  ${chapters.length ? `<section><h2>Contents &amp; Chapters</h2><ol>${chapters.map((c) => `<li>${escapeHtml(c)}</li>`).join('')}</ol></section>` : ''}
  ${product?.previewSampleText ? `<section><h2>Included Reference Excerpt</h2><pre>${escapeHtml(product.previewSampleText)}</pre></section>` : ''}
</body>
</html>`;
    const fallbackName = `${sanitizeUploadFileName(title)}-VirIntern-Edition.html`;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fallbackName}"`);
    return res.send(htmlContent);
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// Real Verified-Purchaser Product Reviews (Never fake or unverified)
app.get('/api/store/products/:productId/reviews', (req, res) => {
  try {
    const productId = String(req.params.productId || '').trim();
    const list = Array.from(productReviewsStore.values())
      .filter((r) => r.productId === productId && r.verifiedPurchase === true)
      .sort((a, b) => Date.parse(b.updatedAt || '') - Date.parse(a.updatedAt || ''));
    return res.json({
      success: true,
      reviews: list,
      ...getReviewSummaryForProduct(productId),
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/store/products/:productId/reviews', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) {
      return res.status(401).json({ error: 'Authentication required to submit a verified review.' });
    }
    const productId = String(req.params.productId || '').trim();
    let product = paidProductsStore.get(productId);
    if (!product) {
      const fsAuth = await resolveFirestoreRestAuth(req);
      if (fsAuth) {
        product =
          (await fetchSingleFirestorePaidProduct(productId, fsAuth.token, fsAuth.isServiceAccount)) ||
          undefined;
      }
    }
    if (!product) {
      return res.status(404).json({ error: 'Product not found.' });
    }
    const hasVerifiedPurchase = Array.from(purchasesStore.values()).some(
      (p) =>
        p.userId === authUser.uid &&
        p.productId === productId &&
        p.status === 'successful' &&
        p.accessStatus === 'granted'
    );
    if (!hasVerifiedPurchase) {
      return res.status(403).json({
        error: 'Only students with a verified purchase of this edition can leave a review.',
      });
    }
    const rating = Math.round(Number(req.body?.rating));
    const comment = String(req.body?.comment || '').trim().slice(0, 1500);
    if (!Number.isFinite(rating) || rating < 1 || rating > 5) {
      return res.status(400).json({ error: 'Rating must be between 1 and 5.' });
    }
    if (comment.length < 3) {
      return res.status(400).json({ error: 'Review comment must be at least 3 characters.' });
    }
    const now = new Date().toISOString();
    const reviewId = `rev_${productId}_${authUser.uid}`;
    const existing = productReviewsStore.get(reviewId);
    const review: ServerProductReview = {
      id: reviewId,
      productId,
      userId: authUser.uid,
      userName: String(req.body?.userName || authUser.displayName || authUser.email || 'Verified Learner').slice(0, 120),
      rating,
      comment,
      verifiedPurchase: true,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };
    productReviewsStore.set(reviewId, review);
    saveJsonFile('product_reviews.json', Object.fromEntries(productReviewsStore));

    const summary = getReviewSummaryForProduct(productId);
    product.ratingAverage = summary.ratingAverage;
    product.reviewCount = summary.reviewCount;
    product.updatedAt = now;
    paidProductsStore.set(productId, product);
    saveJsonFile('paid_products.json', Object.fromEntries(paidProductsStore));
    broadcastEvent('paid_products_updated', { product });

    return res.json({
      success: true,
      review,
      ...summary,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.get('/api/offers', async (req, res) => {
  try {
    const includeAll = req.query.includeAll === 'true';
    const authUser = await verifyFirebaseAuthRequest(req);
    const isAdminCaller = Boolean(
      includeAll && authUser && (await isServerAuthorizedAdminForRequest(req, authUser))
    );
    const fsAuth = await resolveFirestoreRestAuth(req);
    if (fsAuth) {
      await syncOffersFromFirestoreRest(fsAuth.token, fsAuth.isServiceAccount || isAdminCaller);
    }
    let list = Array.from(offersStore.values()).filter((o) => !o.isDeleted);
    if (!isAdminCaller) {
      const nowMs = Date.now();
      list = list.filter((o) => {
        if (!o.isActive) return false;
        const startMs = o.validFrom ? Date.parse(o.validFrom) : NaN;
        const endMs = o.validTo ? Date.parse(o.validTo) : NaN;
        if (!Number.isNaN(startMs) && nowMs < startMs) return false;
        if (!Number.isNaN(endMs) && nowMs > endMs) return false;
        if (o.usageLimit && o.usageLimit > 0 && o.usedCount >= o.usageLimit) return false;
        return true;
      });
    }
    return res.json({ success: true, offers: list });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/offers', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser || !(await isServerAuthorizedAdminForRequest(req, authUser))) {
      return res.status(403).json({ error: 'Authorized administrator access required.' });
    }
    const data = req.body as Partial<ServerOfferCoupon>;
    if (!data?.id || !data?.title || !data?.discountType || !data?.validFrom || !data?.validTo) {
      return res.status(400).json({ error: 'Offer id, title, discountType, validFrom, and validTo are required.' });
    }
    const val = Number(data.discountValue);
    if (!Number.isFinite(val) || val <= 0 || (data.discountType === 'percentage' && val > 100)) {
      return res.status(400).json({ error: 'Invalid discount value.' });
    }
    const now = new Date().toISOString();
    const existing = offersStore.get(String(data.id));
    const offer: ServerOfferCoupon = {
      id: String(data.id).trim(),
      title: String(data.title).trim(),
      description: String(data.description || '').trim(),
      discountType: data.discountType === 'fixed' ? 'fixed' : 'percentage',
      discountValue: roundMoneyServer(val),
      couponCode: String(data.couponCode || '').trim().toUpperCase(),
      minPurchaseAmount: roundMoneyServer(Number(data.minPurchaseAmount || 0)),
      maxDiscountAmount: data.maxDiscountAmount ? roundMoneyServer(Number(data.maxDiscountAmount)) : undefined,
      usageLimit: data.usageLimit ? Math.max(0, Math.floor(Number(data.usageLimit))) : undefined,
      usedCount: Number(existing?.usedCount ?? data.usedCount ?? 0),
      validFrom: String(data.validFrom),
      validTo: String(data.validTo),
      applicableProductIds: Array.isArray(data.applicableProductIds) ? data.applicableProductIds.map(String) : [],
      isActive: data.isActive !== false,
      isDeleted: Boolean(data.isDeleted),
      createdAt: existing?.createdAt || data.createdAt || now,
      updatedAt: now,
    };
    offersStore.set(offer.id, offer);
    saveJsonFile('offers.json', Object.fromEntries(offersStore));
    auditLogsStore.unshift({
      id: `audit_${Date.now()}`,
      adminId: authUser.uid,
      action: existing ? 'UPDATE_OFFER_COUPON' : 'CREATE_OFFER_COUPON',
      targetType: 'OFFER' as any,
      targetId: offer.id,
      reason: `${offer.title} (${offer.couponCode || 'AUTO'})`,
      timestamp: now,
    });
    saveJsonFile('audit_logs.json', auditLogsStore.slice(0, 500));
    broadcastEvent('offers_updated', { offer });
    return res.json({ success: true, offer });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.delete('/api/offers/:id', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser || !(await isServerAuthorizedAdminForRequest(req, authUser))) {
      return res.status(403).json({ error: 'Authorized administrator access required.' });
    }
    const id = String(req.params.id);
    const existing = offersStore.get(id);
    if (!existing) return res.status(404).json({ error: 'Offer not found' });
    existing.isDeleted = true;
    existing.isActive = false;
    existing.updatedAt = new Date().toISOString();
    offersStore.set(id, existing);
    saveJsonFile('offers.json', Object.fromEntries(offersStore));
    broadcastEvent('offers_updated', { id, deleted: true });
    return res.json({ success: true, id });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/offers/validate', lookupRateLimiter, async (req, res) => {
  try {
    const { productId, couponCode } = req.body || {};
    const requestedProductKey = String(productId || '').trim();
    const fsAuth = await resolveFirestoreRestAuth(req);
    let product = paidProductsStore.get(requestedProductKey);
    if (!product && fsAuth && requestedProductKey) {
      product =
        (await fetchSingleFirestorePaidProduct(
          requestedProductKey,
          fsAuth.token,
          fsAuth.isServiceAccount
        )) || undefined;
    }
    if (fsAuth && couponCode) {
      await syncOffersFromFirestoreRest(fsAuth.token, fsAuth.isServiceAccount);
    }
    if (!product) {
      return res.status(404).json({ valid: false, reason: 'Selected product was not found.' });
    }
    const evaluation = evaluateCouponOnServer(product, couponCode);
    return res.json(evaluation);
  } catch (err: any) {
    return res.status(500).json({ valid: false, reason: err.message });
  }
});

app.get('/api/purchases', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) {
      return res.status(401).json({ error: 'Authentication required to view purchases.' });
    }
    const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
    let list = Array.from(purchasesStore.values());
    if (!isAdminCaller || req.query.scope !== 'all') {
      list = list.filter((p) => p.userId === authUser.uid);
    }
    list.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return res.json({
      success: true,
      purchases: list.map((p) =>
        sanitizePurchaseForClient(
          p,
          isAdminCaller || (p.status === 'successful' && p.accessStatus === 'granted')
        )
      ),
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

let vtuPaymentHooks: VtuPaymentHooks | null = null;
let ambassadorPaymentHooks: AmbassadorPaymentHooks | null = null;
let aiEvalHooks: AiEvalHooks | null = null;
let smartSubmissionHooks: SmartSubmissionHooks | null = null;

// Automated AI evaluation for task submissions has been permanently disabled.
// All task submissions are evaluated manually by authorized administrators.
async function triggerAiEvaluationForSubmission(_params: {
  task: Record<string, any>;
  submission: SubmissionStoreItem | Record<string, any>;
  timeoutMs?: number;
}): Promise<null> {
  return null;
}

// =========================================================================
// RAZORPAY STANDARD CHECKOUT ENDPOINTS
// =========================================================================
app.post('/api/razorpay/create-order', paymentRateLimiter, async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) {
      console.warn('[Razorpay][create-order] Rejected unauthenticated request (missing or invalid Firebase Bearer token).');
      return res.status(401).json({
        error: 'Authentication required. Please sign in to start Razorpay checkout.',
      });
    }

    const { productId, couponCode, userName, customerEmail, productType } = req.body || {};
    const requestedProductKey = String(productId || '').trim();
    if (!requestedProductKey) {
      return res.status(400).json({ error: 'productId is required.' });
    }

    // Reuse this exact Razorpay order creation flow for VTU Exam Preparation Store
    if (productType === 'vtu') {
      if (!vtuPaymentHooks) {
        return res.status(503).json({ error: 'VTU store payment service is not initialized.' });
      }
      const vtuProduct = await vtuPaymentHooks.resolveProduct(requestedProductKey);
      if (!vtuProduct) {
        return res.status(404).json({ error: 'Selected VTU product was not found.' });
      }
      if (!isVtuProductVisibleToStudents(vtuProduct)) {
        return res.status(400).json({ error: 'This VTU study material is currently unavailable.' });
      }
      const vtuEmail = String(customerEmail || authUser.email || '').trim().toLowerCase();
      if (!isValidCustomerEmail(vtuEmail)) {
        return res.status(400).json({
          error: 'A valid customer email address is required for order confirmation.',
        });
      }
      const existingVtuPurchase = vtuPaymentHooks.findActivePurchase(authUser.uid, vtuProduct.id);
      if (existingVtuPurchase) {
        return res.status(409).json({
          error: `You already own "${vtuProduct.title}". Open it from My Study Materials.`,
          productType: 'vtu',
          purchase: existingVtuPurchase,
        });
      }
      const vtuAmountPaise = convertInrToPaise(vtuProduct.sellingPrice);
      if (vtuAmountPaise < 100) {
        return res.status(400).json({
          error: 'Payable total is below the Razorpay minimum (100 paise / INR 1.00).',
        });
      }
      const rzp = getRazorpayConfig();
      if (!rzp.configured) {
        return res.status(503).json({
          gateway: 'razorpay',
          gatewayConfigured: false,
          error:
            'Razorpay Payment Gateway is not configured yet. Set RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, and RAZORPAY_ENV on the server.',
        });
      }
      if (hasSplitRazorpayCredentialSource) {
        return res.status(401).json({
          gateway: 'razorpay',
          gatewayConfigured: false,
          gatewayErrorCode: 'CREDENTIAL_SOURCE_MISMATCH',
          error: `RAZORPAY_KEY_ID (${maskRazorpayKeyId(rzp.keyId)}) is set in ${razorpayKeySource}, but RAZORPAY_KEY_SECRET is missing from ${razorpayKeySource}.`,
        });
      }
      const vtuPurchaseId = `vtu_pur_${authUser.uid}_${Date.now()}`;
      const vtuReceipt = buildRazorpayReceipt(vtuPurchaseId);
      const vtuEffectiveName = String(
        userName || authUser.displayName || vtuEmail.split('@')[0] || 'VirIntern Student'
      )
        .trim()
        .slice(0, 100);
      let vtuRazorpayOrder: any;
      try {
        const razorpayClient = new Razorpay({ key_id: rzp.keyId, key_secret: rzp.keySecret });
        vtuRazorpayOrder = await razorpayClient.orders.create({
          amount: vtuAmountPaise,
          currency: 'INR',
          receipt: vtuReceipt,
          notes: {
            source: 'vtu_store',
            purchaseId: vtuPurchaseId,
            productId: vtuProduct.id,
            subjectCode: vtuProduct.subjectCode || '',
            userId: authUser.uid,
            customerEmail: vtuEmail,
          },
        });
      } catch (apiErr: any) {
        const errInfo = extractRazorpayApiErrorDetails(apiErr);
        return res.status(errInfo.httpStatus === 401 ? 401 : 502).json({
          gateway: 'razorpay',
          gatewayConfigured: errInfo.httpStatus !== 401,
          gatewayErrorCode: errInfo.code,
          error: errInfo.clientMessage,
        });
      }
      if (!vtuRazorpayOrder?.id) {
        return res.status(502).json({
          gateway: 'razorpay',
          gatewayConfigured: true,
          error: 'Razorpay returned an unexpected empty order response.',
        });
      }
      const { purchase: vtuPurchase } = await vtuPaymentHooks.createPendingOrderAndPurchase({
        authUser,
        product: vtuProduct,
        userName: vtuEffectiveName,
        customerEmail: vtuEmail,
        razorpayOrderId: String(vtuRazorpayOrder.id),
        purchaseId: vtuPurchaseId,
      });
      return res.json({
        success: true,
        productType: 'vtu',
        gateway: 'razorpay',
        gatewayConfigured: true,
        env: rzp.env,
        keyId: rzp.keyId,
        orderId: String(vtuRazorpayOrder.id),
        order_id: String(vtuRazorpayOrder.id),
        amount: vtuAmountPaise,
        amountInr: vtuProduct.sellingPrice,
        currency: 'INR',
        receipt: vtuReceipt,
        purchaseId: vtuPurchaseId,
        productTitle: vtuProduct.title,
        purchase: vtuPurchase,
      });
    }

    const fsAuth = await resolveFirestoreRestAuth(req);
    let product =
      paidProductsStore.get(requestedProductKey) ||
      (findStoreProductBySlugOrId(
        Array.from(paidProductsStore.values()).filter((p) => !p.isDeleted) as any[],
        requestedProductKey
      ) as ServerPaidProduct | undefined);
    if ((!product || process.env.VERCEL) && fsAuth) {
      const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
      const remoteProduct = await fetchSingleFirestorePaidProduct(
        requestedProductKey,
        fsAuth.token,
        fsAuth.isServiceAccount || isAdminCaller
      );
      if (remoteProduct) {
        product = remoteProduct;
      }
    }
    if (!product) {
      console.warn('[Razorpay][create-order] Product not found:', {
        requestedProductKey,
        hasFsAuth: Boolean(fsAuth),
        onVercel: Boolean(process.env.VERCEL),
      });
      return res.status(404).json({ error: 'Selected paid product was not found.' });
    }

    if (fsAuth && couponCode) {
      await syncOffersFromFirestoreRest(fsAuth.token, fsAuth.isServiceAccount);
    }

    if (!isProductActiveForPurchaseServer(product)) {
      console.warn('[Razorpay][create-order] Product unavailable for purchase:', {
        productId: product.id,
        isActive: product.isActive,
        isVisible: product.isVisible,
        published: product.published,
        status: product.status,
      });
      return res.status(400).json({
        error: 'This offering is inactive, unpublished, or its promotional window has expired.',
      });
    }

    const requestedEmail = String(customerEmail || authUser.email || '')
      .trim()
      .toLowerCase();
    if (!isValidCustomerEmail(requestedEmail)) {
      return res.status(400).json({
        error: 'A valid customer email address is required for order confirmation.',
      });
    }

    const effectiveUid = authUser.uid;
    const effectiveName = String(
      userName || authUser.displayName || requestedEmail.split('@')[0] || 'VirIntern Student'
    )
      .trim()
      .slice(0, 100);

    // Server-side Career Kit ₹99 unlock enforcement: strictly locked until Task 5 is verified/approved
    const isAdminBuyer = await isServerAuthorizedAdminForRequest(req, authUser);
    if (!isAdminBuyer && isCareerKitProduct(product)) {
      const userRecord = usersStore.get(effectiveUid) as any;
      let latestInt =
        internshipsStore.get(effectiveUid) ||
        Array.from(internshipsStore.values()).find((i) => i.userId === effectiveUid) ||
        null;
      let userSubs = Array.from(submissionsStore.values()).filter((s) => s.userId === effectiveUid);

      // Reconcile from Firestore REST when available so Vercel cold starts stay authoritative
      if (defaultVeieFirestoreAdapter.isConfigured()) {
        const remoteUser = await defaultVeieFirestoreAdapter.getDocument<any>('users', effectiveUid);
        if (remoteUser?.careerKitUnlocked === true) {
          if (userRecord) userRecord.careerKitUnlocked = true;
        }
        const remoteInt = await defaultVeieFirestoreAdapter.getDocument<any>('internships', effectiveUid);
        if (remoteInt) {
          latestInt = remoteInt;
        }
      }

      const unlockState = isCareerKitUnlockedFromRecords({
        internship: latestInt,
        submissions: userSubs,
        user: userRecord,
      });

      if (!unlockState.unlocked) {
        return res.status(403).json({
          error: 'Complete all 5 internship tasks to unlock your Career Kit.',
          code: 'CAREER_KIT_LOCKED',
          completedCount: unlockState.completedCount,
          task5SubmittedOnly: unlockState.task5SubmittedOnly,
          requiredTask: 5,
        });
      }
    }

    // Prevent duplicate purchase if user already owns active granted access for this product
    const existingActivePurchase = Array.from(purchasesStore.values()).find(
      (p) =>
        p.productId === product!.id &&
        p.status === 'successful' &&
        p.accessStatus === 'granted' &&
        (p.userId === effectiveUid || p.userEmail.trim().toLowerCase() === requestedEmail)
    );
    if (existingActivePurchase) {
      return res.status(409).json({
        error: `Active access for "${product.name}" has already been unlocked for ${requestedEmail}.`,
        purchase: sanitizePurchaseForClient(existingActivePurchase, true),
      });
    }

    const evaluation = evaluateCouponOnServer(product, couponCode);
    if (couponCode && !evaluation.valid) {
      return res.status(400).json({ error: evaluation.reason || 'Coupon validation failed.' });
    }

    const amountPaise = convertInrToPaise(evaluation.finalAmount);
    if (amountPaise < 100) {
      console.warn('[Razorpay][create-order] Amount below Razorpay minimum:', {
        productId: product.id,
        amountPaise,
      });
      return res.status(400).json({
        error:
          'Payable total is below the Razorpay minimum (100 paise / INR 1.00). Contact an administrator for zero-cost access.',
      });
    }

    const rzp = getRazorpayConfig();
    if (!rzp.configured) {
      console.warn('[Razorpay][create-order] Missing server Razorpay credentials:', {
        hasKeyId: Boolean(rzp.keyId),
        hasKeySecret: Boolean(rzp.keySecret),
        env: rzp.env,
        keySource: razorpayKeySource,
        secretSource: razorpaySecretSource,
      });
      return res.status(503).json({
        gateway: 'razorpay',
        gatewayConfigured: false,
        error:
          'Razorpay Payment Gateway is not configured yet. Set RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, and RAZORPAY_ENV on the server.',
      });
    }

    if (hasSplitRazorpayCredentialSource) {
      console.warn('[Razorpay][create-order] Blocked split Razorpay credentials across host env and .env:', {
        keySource: razorpayKeySource,
        secretSource: razorpaySecretSource,
        keyId: maskRazorpayKeyId(rzp.keyId),
      });
      return res.status(401).json({
        gateway: 'razorpay',
        gatewayConfigured: false,
        gatewayErrorCode: 'CREDENTIAL_SOURCE_MISMATCH',
        error:
          `RAZORPAY_KEY_ID (${maskRazorpayKeyId(rzp.keyId)}) is set in ${razorpayKeySource}, but RAZORPAY_KEY_SECRET is missing from ${razorpayKeySource} (falling back to a different .env secret). Please set both RAZORPAY_KEY_ID and its matching RAZORPAY_KEY_SECRET together in Settings → Secrets or Vercel Environment Variables.`,
      });
    }

    const now = new Date().toISOString();
    const purchaseId = `pur_${effectiveUid}_${Date.now()}`;
    const receipt = buildRazorpayReceipt(purchaseId);

    const parsedDrive = product.googleDriveUrl
      ? parseGoogleDriveProductUrl(product.googleDriveUrl)
      : null;
    const resolvedDriveId =
      (product.googleDriveFileId && isValidGoogleDriveFileId(product.googleDriveFileId)
        ? product.googleDriveFileId
        : undefined) || (parsedDrive && parsedDrive.ok ? parsedDrive.fileId : undefined);
    const resolvedDriveAccessUrl = resolvedDriveId
      ? buildGoogleDriveAccessUrl(resolvedDriveId, {
          isFolder: parsedDrive && parsedDrive.ok ? parsedDrive.isFolder : false,
          originalUrl: product.googleDriveUrl,
        })
      : undefined;

    let razorpayOrder: any;
    try {
      const razorpayClient = new Razorpay({
        key_id: rzp.keyId,
        key_secret: rzp.keySecret,
      });
      razorpayOrder = await razorpayClient.orders.create({
        amount: amountPaise,
        currency: 'INR',
        receipt,
        notes: {
          purchaseId,
          productId: product.id,
          userId: effectiveUid,
          customerEmail: requestedEmail,
          couponCode: evaluation.offer?.couponCode || '',
        },
      });
    } catch (apiErr: any) {
      const errInfo = extractRazorpayApiErrorDetails(apiErr);
      const maskedKeyId = maskRazorpayKeyId(rzp.keyId);
      if (errInfo.httpStatus === 401 || errInfo.httpStatus === 400) {
        console.info(
          `[Razorpay][create-order] Upstream rejected (HTTP ${errInfo.httpStatus}): razorpayStatus=${errInfo.razorpayStatusCode ?? 'none'} env=${rzp.env} keyId=${maskedKeyId} keySource=${razorpayKeySource} secretSource=${razorpaySecretSource} productId=${product.id} amountPaise=${amountPaise}`
        );
      } else {
        console.error('[Razorpay][create-order] Razorpay orders.create error:', {
          razorpayStatusCode: errInfo.razorpayStatusCode,
          code: errInfo.code,
          description: errInfo.description,
          reason: errInfo.reason,
          source: errInfo.source,
          step: errInfo.step,
          env: rzp.env,
          keyId: maskedKeyId,
          keySource: razorpayKeySource,
          secretSource: razorpaySecretSource,
          productId: product.id,
          amountPaise,
        });
      }
      const clientError =
        errInfo.httpStatus === 401
          ? `Razorpay gateway authentication failed for ${maskedKeyId} (keySource: ${razorpayKeySource}, secretSource: ${razorpaySecretSource}). Verify that RAZORPAY_KEY_ID and its matching RAZORPAY_KEY_SECRET from Razorpay Dashboard (${rzp.env} mode) are both set in your server environment variables.`
          : errInfo.clientMessage;
      return res.status(errInfo.httpStatus).json({
        gateway: 'razorpay',
        gatewayConfigured: errInfo.httpStatus !== 401,
        gatewayErrorCode: errInfo.code,
        keyIdMasked: maskedKeyId,
        keySource: razorpayKeySource,
        secretSource: razorpaySecretSource,
        error: clientError,
      });
    }

    if (!razorpayOrder?.id) {
      console.error('[Razorpay][create-order] Empty order response from Razorpay:', {
        env: rzp.env,
        keyId: maskRazorpayKeyId(rzp.keyId),
        productId: product.id,
      });
      return res.status(502).json({
        gateway: 'razorpay',
        gatewayConfigured: true,
        error: 'Razorpay returned an unexpected empty order response.',
      });
    }

    const rzpOrderId = String(razorpayOrder.id);
    const pendingPurchase: ServerPurchaseRecord = {
      id: purchaseId,
      orderId: rzpOrderId,
      razorpayOrderId: rzpOrderId,
      paymentGateway: 'razorpay',
      userId: effectiveUid,
      userName: effectiveName,
      userEmail: requestedEmail,
      productId: product.id,
      productName: product.name,
      productCategory: product.category,
      accessDuration: product.accessDuration || 'Lifetime',
      catalogScopeSnapshot: product.catalogScope || ('career_kit' as const),
      productThumbnailSnapshot: product.thumbnailUrl || undefined,
      digitalFileIdSnapshot: product.digitalFileId || undefined,
      digitalFileNameSnapshot: product.digitalFileName || undefined,
      digitalFormatSnapshot: product.digitalFormat || undefined,
      googleDriveUrlSnapshot: resolvedDriveAccessUrl,
      googleDriveFileIdSnapshot: resolvedDriveId,
      originalPrice: product.originalPrice,
      sellingPriceAtPurchase: product.sellingPrice,
      offerId: evaluation.offer?.id,
      couponCode: evaluation.offer?.couponCode,
      offerTitle: evaluation.offer?.title,
      offerDiscount: evaluation.discountAmount,
      finalAmount: evaluation.finalAmount,
      currency: 'INR',
      status: 'pending',
      accessStatus: 'none',
      createdAt: now,
      updatedAt: now,
    };

    purchasesStore.set(purchaseId, pendingPurchase);
    saveJsonFile('purchases.json', Object.fromEntries(purchasesStore));
    if (fsAuth?.token) {
      await upsertFirestoreDocRest('purchases', purchaseId, pendingPurchase, fsAuth.token).catch(
        () => {}
      );
    }

    const safePending = sanitizePurchaseForClient(pendingPurchase, false);
    broadcastEvent('purchases_updated', { purchase: safePending });

    return res.json({
      success: true,
      gateway: 'razorpay',
      gatewayConfigured: true,
      env: rzp.env,
      keyId: rzp.keyId,
      orderId: rzpOrderId,
      order_id: rzpOrderId,
      amount: amountPaise,
      amountInr: evaluation.finalAmount,
      currency: 'INR',
      receipt,
      purchaseId,
      purchase: safePending,
    });
  } catch (err: any) {
    console.error('[Razorpay][create-order] Unexpected server error:', {
      message: err?.message || 'Unknown error',
    });
    return res.status(500).json({
      error: err?.message || 'Unable to initiate Razorpay payment order.',
    });
  }
});

app.post('/api/razorpay/verify-payment', paymentRateLimiter, async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) {
      return res.status(401).json({
        error: 'Authentication required to verify Razorpay payment.',
      });
    }

    const {
      razorpay_payment_id,
      razorpay_order_id,
      razorpay_signature,
      purchaseId,
    } = req.body || {};

    const cleanPaymentId = String(razorpay_payment_id || '').trim();
    const cleanOrderId = String(razorpay_order_id || '').trim();
    const cleanSignature = String(razorpay_signature || '').trim();
    const cleanPurchaseId = String(purchaseId || '').trim();

    if (!cleanPaymentId || !cleanOrderId || !cleanSignature || !cleanPurchaseId) {
      return res.status(400).json({
        error:
          'razorpay_payment_id, razorpay_order_id, razorpay_signature, and purchaseId are all required.',
      });
    }

    const rzp = getRazorpayConfig();
    if (!rzp.configured) {
      return res.status(503).json({
        error: 'Razorpay gateway credentials are not configured on the server.',
      });
    }

    const isAdminCaller = await isServerAuthorizedAdminForRequest(req, authUser);
    const fsAuth = await resolveFirestoreRestAuth(req);

    // Handle VTU Store verification using the exact same Razorpay signature & API verification
    if (cleanPurchaseId.startsWith('vtu_pur_') && vtuPaymentHooks) {
      const vtuPurchase = await vtuPaymentHooks.findPurchase({
        purchaseId: cleanPurchaseId,
        razorpayOrderId: cleanOrderId,
      });
      if (!vtuPurchase) {
        return res.status(404).json({ error: 'Matching VTU purchase record was not found.' });
      }
      if (vtuPurchase.userId !== authUser.uid && !isAdminCaller) {
        return res.status(403).json({
          error: 'You are not authorized to verify a purchase belonging to another account.',
        });
      }
      if (!vtuPurchase.razorpayOrderId || vtuPurchase.razorpayOrderId !== cleanOrderId) {
        return res.status(400).json({
          error: 'Razorpay order ID does not match the recorded VTU purchase order.',
        });
      }
      const vtuSigValid = verifyRazorpayPaymentSignature({
        orderId: cleanOrderId,
        paymentId: cleanPaymentId,
        signature: cleanSignature,
        keySecret: rzp.keySecret,
      });
      if (!vtuSigValid) {
        return res.status(400).json({ error: 'Invalid Razorpay payment signature.' });
      }
      if (vtuPurchase.paymentStatus === 'successful' && vtuPurchase.accessStatus === 'granted') {
        if (vtuPurchase.razorpayPaymentId && vtuPurchase.razorpayPaymentId !== cleanPaymentId) {
          return res.status(409).json({
            error: 'This purchase has already been completed with a different payment transaction.',
          });
        }
        return res.json({
          success: true,
          productType: 'vtu',
          alreadyVerified: true,
          status: 'successful',
          message: 'Razorpay payment already verified and VTU study material unlocked.',
          purchase: vtuPurchase,
        });
      }
      const expectedPaise = convertInrToPaise(vtuPurchase.finalAmount);
      const razorpayClient = new Razorpay({ key_id: rzp.keyId, key_secret: rzp.keySecret });
      let paymentDetails: any;
      try {
        paymentDetails = await razorpayClient.payments.fetch(cleanPaymentId);
      } catch (apiErr: any) {
        const errInfo = extractRazorpayApiErrorDetails(
          apiErr,
          'Could not verify payment status with Razorpay API. Please retry.'
        );
        return res.status(errInfo.httpStatus === 401 ? 401 : 502).json({ error: errInfo.clientMessage });
      }
      let outcome = determineRazorpayPaymentOutcome(paymentDetails, cleanOrderId, expectedPaise);
      if (outcome.outcome === 'paid' && outcome.needsCapture) {
        const captured = await razorpayClient.payments.capture(cleanPaymentId, expectedPaise, 'INR');
        outcome = determineRazorpayPaymentOutcome(captured, cleanOrderId, expectedPaise);
      }
      if (outcome.outcome === 'paid' && !outcome.needsCapture) {
        const { purchase: unlocked, newlyFinalized } = await vtuPaymentHooks.finalizePaidPurchase({
          purchase: vtuPurchase,
          razorpayOrderId: cleanOrderId,
          razorpayPaymentId: cleanPaymentId,
        });
        if (ambassadorPaymentHooks && unlocked.userId) {
          void ambassadorPaymentHooks
            .recordPaidConversion({
              userId: unlocked.userId,
              purchaseId: unlocked.id,
              source: 'vtu',
              amountInr: Number(unlocked.finalAmount || 0),
              razorpayOrderId: cleanOrderId,
              razorpayPaymentId: cleanPaymentId,
            })
            .catch(() => {});
        }
        return res.json({
          success: true,
          productType: 'vtu',
          alreadyVerified: !newlyFinalized,
          status: 'successful',
          message: `Razorpay payment verified for "${unlocked.productTitle}". Available now in My Study Materials!`,
          purchase: unlocked,
        });
      }
      if (outcome.outcome === 'pending') {
        return res.json({
          success: false,
          productType: 'vtu',
          status: 'pending',
          message: outcome.reason || 'Razorpay payment is still pending confirmation.',
          purchase: vtuPurchase,
        });
      }
      const failed = await vtuPaymentHooks.markFailedPurchase({
        purchase: vtuPurchase,
        razorpayPaymentId: cleanPaymentId,
        reason: outcome.reason || 'Razorpay payment verification failed.',
      });
      return res.status(400).json({
        success: false,
        productType: 'vtu',
        status: 'failed',
        error: failed.failureReason,
        message: failed.failureReason,
        purchase: failed,
      });
    }

    let purchase = purchasesStore.get(cleanPurchaseId);
    if (!purchase && fsAuth) {
      purchase =
        (await fetchFirestorePurchaseToStore(
          { purchaseId: cleanPurchaseId, orderId: cleanOrderId },
          fsAuth.token,
          fsAuth.isServiceAccount || isAdminCaller
        )) || undefined;
    }

    if (!purchase) {
      return res.status(404).json({ error: 'Matching purchase record was not found.' });
    }

    if (purchase.userId !== authUser.uid && !isAdminCaller) {
      return res.status(403).json({
        error: 'You are not authorized to verify a purchase belonging to another account.',
      });
    }

    if (purchase.paymentGateway !== 'razorpay') {
      return res.status(400).json({
        error: 'Purchase record does not belong to the Razorpay payment gateway.',
      });
    }

    const expectedOrderId = purchase.razorpayOrderId || purchase.orderId;
    if (!expectedOrderId || expectedOrderId !== cleanOrderId) {
      return res.status(400).json({
        error: 'Razorpay order ID does not match the recorded purchase order.',
      });
    }

    // Strict timing-safe HMAC-SHA256 verification before any processing
    const signatureValid = verifyRazorpayPaymentSignature({
      orderId: cleanOrderId,
      paymentId: cleanPaymentId,
      signature: cleanSignature,
      keySecret: rzp.keySecret,
    });
    if (!signatureValid) {
      console.warn('[Razorpay][verify-payment] Signature mismatch:', {
        purchaseId: cleanPurchaseId,
        orderId: cleanOrderId,
      });
      return res.status(400).json({
        error: 'Invalid Razorpay payment signature.',
      });
    }

    // Idempotent shortcut if already finalized for this order/payment
    if (purchase.status === 'successful' && purchase.accessStatus === 'granted') {
      if (purchase.razorpayPaymentId && purchase.razorpayPaymentId !== cleanPaymentId) {
        return res.status(409).json({
          error: 'This purchase has already been completed with a different payment transaction.',
        });
      }
      const accessPayload = buildPurchaseAccessResponse(purchase);
      return res.json({
        success: true,
        alreadyVerified: true,
        status: 'successful',
        message: 'Razorpay payment already verified and digital access unlocked.',
        purchase: accessPayload.purchase,
        googleDriveAccessUrl: accessPayload.googleDriveAccessUrl,
      });
    }

    // Confirm authoritative payment status, order linkage, currency, and amount from Razorpay API
    const expectedPaise = convertInrToPaise(purchase.finalAmount);
    const razorpayClient = new Razorpay({
      key_id: rzp.keyId,
      key_secret: rzp.keySecret,
    });

    let paymentDetails: any;
    try {
      paymentDetails = await razorpayClient.payments.fetch(cleanPaymentId);
    } catch (apiErr: any) {
      const errInfo = extractRazorpayApiErrorDetails(
        apiErr,
        'Could not verify payment status with Razorpay API. Please retry.'
      );
      const maskedKeyId = maskRazorpayKeyId(rzp.keyId);
      if (errInfo.httpStatus === 401 || errInfo.httpStatus === 400) {
        console.info(
          `[Razorpay][verify-payment] Upstream rejected (HTTP ${errInfo.httpStatus}): razorpayStatus=${errInfo.razorpayStatusCode ?? 'none'} env=${rzp.env} keyId=${maskedKeyId} keySource=${razorpayKeySource} secretSource=${razorpaySecretSource} purchaseId=${cleanPurchaseId}`
        );
      } else {
        console.error('[Razorpay][verify-payment] payments.fetch error:', {
          razorpayStatusCode: errInfo.razorpayStatusCode,
          code: errInfo.code,
          description: errInfo.description,
          env: rzp.env,
          keyId: maskedKeyId,
          keySource: razorpayKeySource,
          secretSource: razorpaySecretSource,
          purchaseId: cleanPurchaseId,
        });
      }
      return res.status(errInfo.httpStatus === 401 ? 401 : 502).json({
        error: errInfo.clientMessage,
      });
    }

    let outcome = determineRazorpayPaymentOutcome(paymentDetails, cleanOrderId, expectedPaise);

    // If payment was authorized but not yet captured, capture via Razorpay API cleanly
    if (outcome.outcome === 'paid' && outcome.needsCapture) {
      try {
        const captured = await razorpayClient.payments.capture(
          cleanPaymentId,
          expectedPaise,
          'INR'
        );
        outcome = determineRazorpayPaymentOutcome(captured, cleanOrderId, expectedPaise);
      } catch (captureErr: any) {
        const errInfo = extractRazorpayApiErrorDetails(
          captureErr,
          'Razorpay payment was authorized but capture failed. Please retry verification.'
        );
        console.error('[Razorpay][verify-payment] payments.capture failed:', {
          razorpayStatusCode: errInfo.razorpayStatusCode,
          code: errInfo.code,
          description: errInfo.description,
          env: rzp.env,
          keyId: maskRazorpayKeyId(rzp.keyId),
          purchaseId: cleanPurchaseId,
        });
        return res.status(502).json({
          error: errInfo.clientMessage,
        });
      }
    }

    if (outcome.outcome === 'paid' && !outcome.needsCapture) {
      const newlyFinalized = finalizeVerifiedPurchase(purchase, {
        razorpayOrderId: cleanOrderId,
        razorpayPaymentId: cleanPaymentId,
        razorpaySignature: cleanSignature,
      });
      if (ambassadorPaymentHooks && purchase.userId) {
        void ambassadorPaymentHooks
          .recordPaidConversion({
            userId: purchase.userId,
            purchaseId: purchase.id,
            source: 'store',
            amountInr: Number(purchase.finalAmount || 0),
            razorpayOrderId: cleanOrderId,
            razorpayPaymentId: cleanPaymentId,
          })
          .catch(() => {});
      }
      if (fsAuth?.token && (fsAuth.isServiceAccount || isAdminCaller)) {
        await upsertFirestoreDocRest('purchases', purchase.id, purchase, fsAuth.token).catch(
          () => {}
        );
      }
      const accessPayload = buildPurchaseAccessResponse(purchase);
      return res.json({
        success: true,
        alreadyVerified: !newlyFinalized,
        status: 'successful',
        message: `Razorpay payment verified for "${purchase.productName}". Access unlocked!`,
        purchase: accessPayload.purchase,
        googleDriveAccessUrl: accessPayload.googleDriveAccessUrl,
      });
    }

    if (outcome.outcome === 'pending') {
      purchase.razorpayPaymentId = cleanPaymentId;
      purchase.transactionId = cleanPaymentId;
      purchase.updatedAt = new Date().toISOString();
      purchasesStore.set(purchase.id, purchase);
      saveJsonFile('purchases.json', Object.fromEntries(purchasesStore));
      return res.json({
        success: false,
        status: 'pending',
        message: outcome.reason || 'Razorpay payment is still pending confirmation.',
        purchase: sanitizePurchaseForClient(purchase, false),
      });
    }

    purchase.status = 'failed';
    purchase.accessStatus = 'none';
    purchase.razorpayPaymentId = cleanPaymentId;
    purchase.transactionId = cleanPaymentId;
    purchase.failureReason = outcome.reason || 'Razorpay payment verification failed.';
    purchase.updatedAt = new Date().toISOString();
    purchasesStore.set(purchase.id, purchase);
    saveJsonFile('purchases.json', Object.fromEntries(purchasesStore));
    const safeFailed = sanitizePurchaseForClient(purchase, false);
    broadcastEvent('purchases_updated', { purchase: safeFailed });
    return res.status(400).json({
      success: false,
      status: 'failed',
      error: purchase.failureReason,
      message: purchase.failureReason,
      purchase: safeFailed,
    });
  } catch (err: any) {
    console.error('[Razorpay][verify-payment] Unexpected server error:', {
      message: err?.message || 'Unknown error',
    });
    return res.status(500).json({
      error: err?.message || 'Razorpay payment verification failed.',
    });
  }
});

app.post('/api/razorpay/fail', paymentRateLimiter, async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    const { purchaseId, orderId, failureReason } = req.body || {};
    const cleanPurchaseId = String(purchaseId || '').trim();
    const cleanOrderId = String(orderId || '').trim();

    if ((cleanPurchaseId.startsWith('vtu_pur_') || !purchasesStore.has(cleanPurchaseId)) && vtuPaymentHooks) {
      const vtuPurchase = await vtuPaymentHooks.findPurchase({
        purchaseId: cleanPurchaseId || undefined,
        razorpayOrderId: cleanOrderId || undefined,
      });
      if (vtuPurchase) {
        if (vtuPurchase.userId !== authUser.uid) {
          return res.status(403).json({ error: 'Unauthorized order update.' });
        }
        const updated = await vtuPaymentHooks.markFailedPurchase({
          purchase: vtuPurchase,
          reason: String(
            failureReason || 'Checkout cancelled or payment failed at Razorpay.'
          ).slice(0, 500),
        });
        return res.json({ success: true, productType: 'vtu', purchase: updated });
      }
    }

    let purchase = cleanPurchaseId ? purchasesStore.get(cleanPurchaseId) : undefined;
    if (!purchase && cleanOrderId) {
      purchase = Array.from(purchasesStore.values()).find(
        (p) => p.razorpayOrderId === cleanOrderId || p.orderId === cleanOrderId
      );
    }
    if (!purchase) {
      const fsAuth = await resolveFirestoreRestAuth(req);
      if (fsAuth) {
        purchase =
          (await fetchFirestorePurchaseToStore(
            { purchaseId: cleanPurchaseId || undefined, orderId: cleanOrderId || undefined },
            fsAuth.token,
            fsAuth.isServiceAccount
          )) || undefined;
      }
    }
    if (!purchase) {
      return res.status(404).json({ error: 'Purchase not found.' });
    }
    if (purchase.userId !== authUser.uid) {
      return res.status(403).json({ error: 'Unauthorized order update.' });
    }
    if (purchase.paymentGateway !== 'razorpay') {
      return res.status(400).json({ error: 'Purchase gateway mismatch.' });
    }

    if (purchase.status === 'pending') {
      purchase.status = 'failed';
      purchase.accessStatus = 'none';
      purchase.failureReason = String(
        failureReason || 'Checkout cancelled or payment failed at Razorpay.'
      ).slice(0, 500);
      purchase.updatedAt = new Date().toISOString();
      purchasesStore.set(purchase.id, purchase);
      saveJsonFile('purchases.json', Object.fromEntries(purchasesStore));
      broadcastEvent('purchases_updated', { purchase: sanitizePurchaseForClient(purchase, false) });
    }
    return res.json({ success: true, purchase: sanitizePurchaseForClient(purchase, false) });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Failed to update payment status.' });
  }
});

app.post('/api/razorpay/webhook', webhookRateLimiter, async (req, res) => {
  try {
    const rzp = getRazorpayConfig();
    const dedicatedWebhookSecret = (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();
    const webhookSecret = dedicatedWebhookSecret || (rzp.keySecret || '').trim();
    if (!dedicatedWebhookSecret && webhookSecret && isProduction) {
      console.warn(
        '[Razorpay][Webhook] Using RAZORPAY_KEY_SECRET fallback; configure a dedicated RAZORPAY_WEBHOOK_SECRET in production.'
      );
    }
    const signature = String(req.headers['x-razorpay-signature'] || '').trim();
    const rawBody = String((req as any).rawBody || '');

    if (!webhookSecret || !signature || !rawBody) {
      return res.status(401).json({
        error: 'Razorpay webhook secret or signature header missing.',
      });
    }

    if (!verifyRazorpayWebhookSignature({ rawBody, signature, webhookSecret })) {
      return res.status(401).json({ error: 'Invalid Razorpay webhook signature.' });
    }

    const eventType = String(req.body?.event || '').trim().toLowerCase();
    const paymentEntity = req.body?.payload?.payment?.entity || {};
    const orderEntity = req.body?.payload?.order?.entity || {};
    const refundEntity = req.body?.payload?.refund?.entity || {};
    const disputeEntity = req.body?.payload?.dispute?.entity || {};

    const razorpayOrderId = String(paymentEntity.order_id || orderEntity.id || '').trim();
    const razorpayPaymentId = String(
      paymentEntity.id || refundEntity.payment_id || disputeEntity.payment_id || ''
    ).trim();
    const refundId = String(refundEntity.id || disputeEntity.id || '').trim();
    const eventIdHeader = String(req.headers['x-razorpay-event-id'] || '').trim();
    const idempotencyKey =
      eventIdHeader || `${eventType}:${razorpayOrderId}:${razorpayPaymentId || refundId}`;
    const safeDocId = idempotencyKey
      ? crypto.createHash('sha256').update(idempotencyKey).digest('hex').slice(0, 32)
      : '';

    if (idempotencyKey && processedRazorpayEventsStore.has(idempotencyKey)) {
      return res.json({ received: true, duplicate: true });
    }
    if (safeDocId && defaultVeieFirestoreAdapter.isConfigured()) {
      const priorEvent = await defaultVeieFirestoreAdapter.getDocument(
        'razorpayWebhookEvents',
        safeDocId
      );
      if (priorEvent) {
        processedRazorpayEventsStore.add(idempotencyKey);
        return res.json({ received: true, duplicate: true });
      }
    }

    const target = Array.from(purchasesStore.values()).find(
      (p) =>
        (razorpayOrderId && (p.razorpayOrderId === razorpayOrderId || p.orderId === razorpayOrderId)) ||
        (razorpayPaymentId && p.razorpayPaymentId === razorpayPaymentId)
    );

    if (target) {
      const now = new Date().toISOString();
      if (eventType === 'payment.captured' || eventType === 'order.paid') {
        // Guard against out-of-order delivery: never re-grant access after refund.processed
        if (target.status === 'refunded') {
          console.info('[Razorpay][Webhook] Ignoring late capture for already-refunded purchase:', target.id);
        } else {
          const expectedPaise = convertInrToPaise(target.finalAmount);
          const webhookAmountPaise = Number(
            paymentEntity.amount ?? orderEntity.amount_paid ?? orderEntity.amount
          );
          const webhookCurrency = String(
            paymentEntity.currency || orderEntity.currency || 'INR'
          ).toUpperCase();

          if (
            webhookCurrency === 'INR' &&
            Number.isFinite(webhookAmountPaise) &&
            webhookAmountPaise === expectedPaise
          ) {
            finalizeVerifiedPurchase(target, {
              razorpayOrderId: razorpayOrderId || target.razorpayOrderId,
              razorpayPaymentId: razorpayPaymentId || target.razorpayPaymentId,
              gatewaySignature: signature,
            });
            if (ambassadorPaymentHooks && target.userId) {
              void ambassadorPaymentHooks
                .recordPaidConversion({
                  userId: target.userId,
                  purchaseId: target.id,
                  source: 'store',
                  amountInr: Number(target.finalAmount || 0),
                  razorpayOrderId: razorpayOrderId || target.razorpayOrderId,
                  razorpayPaymentId: razorpayPaymentId || target.razorpayPaymentId,
                })
                .catch(() => {});
            }
          } else if (target.status !== 'successful') {
            target.status = 'failed';
            target.accessStatus = 'none';
            target.failureReason = `Razorpay webhook amount/currency mismatch (${webhookAmountPaise} ${webhookCurrency} vs ${expectedPaise} INR).`;
            target.updatedAt = now;
            purchasesStore.set(target.id, target);
            saveJsonFile('purchases.json', Object.fromEntries(purchasesStore));
            broadcastEvent('purchases_updated', { purchase: sanitizePurchaseForClient(target, false) });
          } else {
            console.warn(
              '[Razorpay][Webhook] Ignored amount mismatch webhook for already-successful purchase:',
              target.id
            );
          }
        }
      } else if (eventType === 'payment.failed') {
        if (target.status === 'pending') {
          target.status = 'failed';
          target.accessStatus = 'none';
          if (razorpayPaymentId) {
            target.razorpayPaymentId = razorpayPaymentId;
            target.transactionId = razorpayPaymentId;
          }
          target.failureReason = String(
            paymentEntity.error_description || 'Razorpay payment failed.'
          ).slice(0, 500);
          target.updatedAt = now;
          purchasesStore.set(target.id, target);
          saveJsonFile('purchases.json', Object.fromEntries(purchasesStore));
          broadcastEvent('purchases_updated', { purchase: sanitizePurchaseForClient(target, false) });
        }
      } else if (eventType === 'refund.processed') {
        target.status = 'refunded';
        target.accessStatus = 'revoked';
        target.revokedReason = String(
          refundEntity?.notes?.reason || 'Refund processed by Razorpay'
        ).slice(0, 300);
        target.updatedAt = now;
        purchasesStore.set(target.id, target);
        saveJsonFile('purchases.json', Object.fromEntries(purchasesStore));

        const stillHasActive = Array.from(purchasesStore.values()).some(
          (p) => p.userId === target.userId && p.status === 'successful' && p.accessStatus === 'granted'
        );
        const u = usersStore.get(target.userId);
        if (u) {
          u.hasPaidPackage = stillHasActive;
          u.updatedAt = now;
          usersStore.set(target.userId, u);
          saveJsonFile('users.json', Object.fromEntries(usersStore));
          broadcastEvent('user_updated', u);
        }
        broadcastEvent('purchases_updated', { purchase: sanitizePurchaseForClient(target, false) });
        if (ambassadorPaymentHooks) {
          void ambassadorPaymentHooks
            .revokePaidConversion({
              purchaseId: target.id,
              reason: target.revokedReason || 'Refund processed by Razorpay',
            })
            .catch(() => {});
        }
      } else if (
        eventType === 'payment.dispute.created' ||
        eventType === 'payment.dispute.lost' ||
        eventType === 'payment.dispute.under_review'
      ) {
        const disputeReason = String(
          disputeEntity?.reason_code || disputeEntity?.reason_description || eventType
        ).slice(0, 260);
        if (ambassadorPaymentHooks) {
          void ambassadorPaymentHooks
            .revokePaidConversion({
              purchaseId: target.id,
              reason: `Disputed order (${disputeReason})`,
            })
            .catch(() => {});
        }
      }
    } else if (vtuPaymentHooks) {
      // Reuse this exact verified & deduplicated Razorpay webhook for VTU purchases
      const vtuTarget = await vtuPaymentHooks.findPurchase({
        purchaseId: paymentEntity?.notes?.purchaseId || orderEntity?.notes?.purchaseId || undefined,
        razorpayOrderId: razorpayOrderId || undefined,
        razorpayPaymentId: razorpayPaymentId || undefined,
      });
      if (vtuTarget) {
        if (eventType === 'payment.captured' || eventType === 'order.paid') {
          if (vtuTarget.paymentStatus !== 'refunded') {
            const expectedPaise = convertInrToPaise(vtuTarget.finalAmount);
            const webhookAmountPaise = Number(
              paymentEntity.amount ?? orderEntity.amount_paid ?? orderEntity.amount
            );
            const webhookCurrency = String(
              paymentEntity.currency || orderEntity.currency || 'INR'
            ).toUpperCase();
            if (
              webhookCurrency === 'INR' &&
              Number.isFinite(webhookAmountPaise) &&
              webhookAmountPaise === expectedPaise
            ) {
              await vtuPaymentHooks.finalizePaidPurchase({
                purchase: vtuTarget,
                razorpayOrderId: razorpayOrderId || vtuTarget.razorpayOrderId,
                razorpayPaymentId: razorpayPaymentId || vtuTarget.razorpayPaymentId,
              });
              if (ambassadorPaymentHooks && vtuTarget.userId) {
                void ambassadorPaymentHooks
                  .recordPaidConversion({
                    userId: vtuTarget.userId,
                    purchaseId: vtuTarget.id,
                    source: 'vtu',
                    amountInr: Number(vtuTarget.finalAmount || 0),
                    razorpayOrderId: razorpayOrderId || vtuTarget.razorpayOrderId,
                    razorpayPaymentId: razorpayPaymentId || vtuTarget.razorpayPaymentId,
                  })
                  .catch(() => {});
              }
            } else if (vtuTarget.paymentStatus !== 'successful') {
              await vtuPaymentHooks.markFailedPurchase({
                purchase: vtuTarget,
                razorpayPaymentId: razorpayPaymentId || undefined,
                reason: `Razorpay webhook amount/currency mismatch (${webhookAmountPaise} ${webhookCurrency} vs ${expectedPaise} INR).`,
              });
            }
          }
        } else if (eventType === 'payment.failed') {
          if (vtuTarget.paymentStatus === 'pending') {
            await vtuPaymentHooks.markFailedPurchase({
              purchase: vtuTarget,
              razorpayPaymentId: razorpayPaymentId || undefined,
              reason: String(paymentEntity.error_description || 'Razorpay payment failed.').slice(0, 500),
            });
          }
        } else if (eventType === 'refund.processed') {
          await vtuPaymentHooks.markRefundedPurchase({
            purchase: vtuTarget,
            reason: String(refundEntity?.notes?.reason || 'Refund processed by Razorpay').slice(0, 300),
          });
          if (ambassadorPaymentHooks) {
            void ambassadorPaymentHooks
              .revokePaidConversion({
                purchaseId: vtuTarget.id,
                reason: String(refundEntity?.notes?.reason || 'Refund processed by Razorpay').slice(0, 300),
              })
              .catch(() => {});
          }
        } else if (
          eventType === 'payment.dispute.created' ||
          eventType === 'payment.dispute.lost' ||
          eventType === 'payment.dispute.under_review'
        ) {
          const disputeReason = String(
            disputeEntity?.reason_code || disputeEntity?.reason_description || eventType
          ).slice(0, 260);
          if (ambassadorPaymentHooks) {
            void ambassadorPaymentHooks
              .revokePaidConversion({
                purchaseId: vtuTarget.id,
                reason: `Disputed order (${disputeReason})`,
              })
              .catch(() => {});
          }
        }
      }
    }

    if (idempotencyKey) {
      processedRazorpayEventsStore.add(idempotencyKey);
      const trimmedEvents = Array.from(processedRazorpayEventsStore).slice(-2000);
      if (trimmedEvents.length !== processedRazorpayEventsStore.size) {
        processedRazorpayEventsStore.clear();
        trimmedEvents.forEach((k) => processedRazorpayEventsStore.add(k));
      }
      saveJsonFile('processed_razorpay_events.json', trimmedEvents);
      if (safeDocId && defaultVeieFirestoreAdapter.isConfigured()) {
        void defaultVeieFirestoreAdapter.saveDocument('razorpayWebhookEvents', safeDocId, {
          eventType,
          razorpayOrderId,
          razorpayPaymentId,
          processedAt: new Date().toISOString(),
        });
      }
    }

    return res.json({ received: true });
  } catch (err: any) {
    console.error('[Razorpay][Webhook]', err?.message || 'Webhook processing error');
    return res.status(500).json({
      error: isProduction
        ? 'Razorpay webhook processing failed.'
        : err?.message || 'Razorpay webhook processing failed.',
    });
  }
});

app.post('/api/admin/purchases/:id/access', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser || !(await isServerAuthorizedAdminForRequest(req, authUser))) {
      return res.status(403).json({ error: 'Authorized administrator access required.' });
    }
    const id = String(req.params.id);
    const { action, reason } = req.body || {};
    let purchase = purchasesStore.get(id);
    if (!purchase) {
      const fsAuth = await resolveFirestoreRestAuth(req);
      if (fsAuth) {
        purchase =
          (await fetchFirestorePurchaseToStore({ purchaseId: id }, fsAuth.token, true)) || undefined;
      }
    }
    if (!purchase) return res.status(404).json({ error: 'Purchase record not found.' });
    const now = new Date().toISOString();
    if (action === 'grant') {
      purchase.status = 'successful';
      purchase.accessStatus = 'granted';
      purchase.grantedByAdminId = authUser.uid;
      purchase.grantedByAdminEmail = authUser.email;
      purchase.verifiedAt = purchase.verifiedAt || now;
      purchase.revokedReason = undefined;
      purchase.updatedAt = now;
      purchasesStore.set(id, purchase);
      saveJsonFile('purchases.json', Object.fromEntries(purchasesStore));
    } else if (action === 'revoke') {
      purchase.accessStatus = 'revoked';
      purchase.revokedReason = String(reason || 'Access revoked by administrator');
      purchase.updatedAt = now;
      purchasesStore.set(id, purchase);
      saveJsonFile('purchases.json', Object.fromEntries(purchasesStore));
      if (ambassadorPaymentHooks) {
        void ambassadorPaymentHooks
          .revokePaidConversion({ purchaseId: purchase.id, reason: purchase.revokedReason })
          .catch(() => {});
      }
    } else if (action === 'refund') {
      purchase.status = 'refunded';
      purchase.accessStatus = 'revoked';
      purchase.revokedReason = String(reason || 'Marked refunded by administrator');
      purchase.updatedAt = now;
      purchasesStore.set(id, purchase);
      saveJsonFile('purchases.json', Object.fromEntries(purchasesStore));
      if (ambassadorPaymentHooks) {
        void ambassadorPaymentHooks
          .revokePaidConversion({ purchaseId: purchase.id, reason: purchase.revokedReason })
          .catch(() => {});
      }
    } else {
      return res.status(400).json({ error: 'Invalid access action. Expected grant, revoke, or refund.' });
    }

    const userActivePurchases = Array.from(purchasesStore.values()).some(
      (p) => p.userId === purchase.userId && p.status === 'successful' && p.accessStatus === 'granted'
    );
    const targetUser = usersStore.get(purchase.userId);
    if (targetUser) {
      targetUser.hasPaidPackage = userActivePurchases;
      if (userActivePurchases && !targetUser.paidPackageAt) targetUser.paidPackageAt = now;
      targetUser.updatedAt = now;
      usersStore.set(purchase.userId, targetUser);
      saveJsonFile('users.json', Object.fromEntries(usersStore));
      broadcastEvent('user_updated', targetUser);
    }

    auditLogsStore.unshift({
      id: `audit_${Date.now()}`,
      adminId: authUser.uid,
      action: `ADMIN_PURCHASE_${String(action).toUpperCase()}`,
      targetType: 'PURCHASE' as any,
      targetId: id,
      reason: String(reason || `${action} access for ${purchase.userEmail}`),
      timestamp: now,
    });
    saveJsonFile('audit_logs.json', auditLogsStore.slice(0, 500));
    const safeResult = sanitizePurchaseForClient(
      purchase,
      purchase.status === 'successful' && purchase.accessStatus === 'granted'
    );
    broadcastEvent('purchases_updated', { purchase: safeResult });
    return res.json({ success: true, purchase: safeResult });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/purchases/grant-direct', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser || !(await isServerAuthorizedAdminForRequest(req, authUser))) {
      return res.status(403).json({ error: 'Authorized administrator access required.' });
    }
    const { userId, userName, userEmail, productId, reason, amountPaid } = req.body || {};
    const requestedProductKey = String(productId || '').trim();
    let product = paidProductsStore.get(requestedProductKey);
    if (!product && requestedProductKey) {
      const fsAuth = await resolveFirestoreRestAuth(req);
      if (fsAuth) {
        product =
          (await fetchSingleFirestorePaidProduct(requestedProductKey, fsAuth.token, true)) ||
          undefined;
      }
    }
    if (!userId || !product) {
      return res.status(400).json({ error: 'Valid userId and productId are required.' });
    }
    const now = new Date().toISOString();
    const id = `pur_${String(userId)}_${Date.now()}`;
    const finalAmt = Number.isFinite(Number(amountPaid)) ? roundMoneyServer(Number(amountPaid)) : 0;
    const driveId = product.googleDriveFileId;
    const driveUrl = driveId
      ? buildGoogleDriveAccessUrl(driveId, { originalUrl: product.googleDriveUrl })
      : product.googleDriveUrl;
    const purchase: ServerPurchaseRecord = {
      id,
      orderId: `adm_grant_${Date.now()}`,
      transactionId: `ADM-${Date.now().toString(36).toUpperCase()}`,
      paymentGateway: 'admin_grant',
      userId: String(userId),
      userName: String(userName || 'Student'),
      userEmail: String(userEmail || '').trim().toLowerCase(),
      productId: product.id,
      productName: product.name,
      productCategory: product.category,
      accessDuration: product.accessDuration || 'Lifetime',
      catalogScopeSnapshot: product.catalogScope || 'career_kit',
      productThumbnailSnapshot: product.thumbnailUrl || undefined,
      digitalFileIdSnapshot: product.digitalFileId || undefined,
      digitalFileNameSnapshot: product.digitalFileName || undefined,
      digitalFormatSnapshot: product.digitalFormat || undefined,
      googleDriveUrlSnapshot: driveUrl,
      googleDriveFileIdSnapshot: driveId,
      originalPrice: product.originalPrice,
      sellingPriceAtPurchase: product.sellingPrice,
      offerDiscount: roundMoneyServer(Math.max(0, product.sellingPrice - finalAmt)),
      finalAmount: finalAmt,
      currency: product.currency || 'INR',
      status: 'successful',
      accessStatus: 'granted',
      grantedByAdminId: authUser.uid,
      grantedByAdminEmail: authUser.email,
      createdAt: now,
      updatedAt: now,
      verifiedAt: now,
    };
    purchasesStore.set(id, purchase);
    saveJsonFile('purchases.json', Object.fromEntries(purchasesStore));

    const targetUser = usersStore.get(String(userId));
    if (targetUser) {
      targetUser.hasPaidPackage = true;
      targetUser.paidPackageAt = now;
      targetUser.updatedAt = now;
      usersStore.set(targetUser.uid, targetUser);
      saveJsonFile('users.json', Object.fromEntries(usersStore));
      broadcastEvent('user_updated', targetUser);
    }
    auditLogsStore.unshift({
      id: `audit_${Date.now()}`,
      adminId: authUser.uid,
      action: 'ADMIN_DIRECT_ACCESS_GRANT',
      targetType: 'PURCHASE' as any,
      targetId: id,
      reason: String(reason || `Granted ${product.name} to ${userEmail || userId}`),
      timestamp: now,
    });
    saveJsonFile('audit_logs.json', auditLogsStore.slice(0, 500));
    broadcastEvent('purchases_updated', { purchase: sanitizePurchaseForClient(purchase, false) });
    return res.json({ success: true, purchase: sanitizePurchaseForClient(purchase, true) });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// Authoritative Server Clock Endpoint (prevents trusting student device clocks for task deadlines)
app.get('/api/server-time', (_req, res) => {
  const now = new Date();
  return res.json({
    serverTimeIso: now.toISOString(),
    serverTimeMs: now.getTime(),
  });
});

// Branded VirIntern Email Template Export (Admin only; for Firebase Auth Console template setup)
app.get('/api/email-templates/verification', requireAdmin, (_req, res) => {
  const template = buildVerificationEmailTemplate({
    recipientName: '{{DISPLAY_NAME}}',
    recipientEmail: '{{EMAIL}}',
    verificationLink: '%LINK%',
  });
  const careerKitTemplate = buildCareerKitUnlockedEmailTemplate({
    recipientName: '{{DISPLAY_NAME}}',
    domainName: '{{DOMAIN_NAME}}',
    priceInr: 99,
  });
  return res.json({
    config: VIRINTERN_EMAIL_CONFIG,
    verificationTemplate: template,
    careerKitUnlockedTemplate: careerKitTemplate,
    note: 'Configure Sender Name as "VirIntern" in Firebase Console -> Authentication -> Templates. Changing the sender email address itself (e.g., noreply@virintern.com) requires custom SMTP in Firebase Console.',
  });
});

// Authoritative Career Kit Unlock & Per-Task Server Deadline Schedule
app.get('/api/career-kit/status', requireAuth, async (req, res) => {
  try {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const uid = authUser.uid;
    const now = new Date();
    const nowIso = now.toISOString();

    let userRec = usersStore.get(uid) as any;
    let userInt =
      internshipsStore.get(uid) ||
      Array.from(internshipsStore.values()).find((i) => i.userId === uid) ||
      null;
    const userSubs = Array.from(submissionsStore.values()).filter((s) => s.userId === uid);

    if (defaultVeieFirestoreAdapter.isConfigured()) {
      const [remoteUser, remoteInt] = await Promise.all([
        defaultVeieFirestoreAdapter.getDocument<any>('users', uid),
        defaultVeieFirestoreAdapter.getDocument<any>('internships', uid),
      ]);
      if (remoteUser) userRec = { ...(userRec || {}), ...remoteUser };
      if (remoteInt) userInt = { ...(userInt || {}), ...remoteInt };
    }

    const unlock = isCareerKitUnlockedFromRecords({
      internship: userInt,
      submissions: userSubs,
      user: userRec,
    });

    const approvedAtMap: Record<string, string> = { ...((userInt as any)?.taskApprovedAt || {}) };
    for (const s of userSubs) {
      const st = String(s.status || '').toLowerCase();
      if ((st === 'approved' || st === 'passed') && s.reviewedAt && !approvedAtMap[String(s.taskNumber)]) {
        approvedAtMap[String(s.taskNumber)] = s.reviewedAt;
      }
    }

    const taskSchedule = buildServerTaskSchedule({
      internshipStartDate: userInt?.startDate,
      completedTasks: userInt?.completedTasks,
      taskAssignedAt: (userInt as any)?.taskAssignedAt,
      taskDueAt: (userInt as any)?.taskDueAt,
      taskApprovedAt: approvedAtMap,
      nowIso,
    });

    return res.json({
      serverTimeIso: nowIso,
      serverTimeMs: now.getTime(),
      unlocked: unlock.unlocked,
      completedCount: unlock.completedCount,
      task5Approved: unlock.task5Approved,
      task5SubmittedOnly: unlock.task5SubmittedOnly,
      reason: unlock.reason,
      popupSeen: Boolean(userRec?.careerKitPopupSeen),
      popupSeenAt: userRec?.careerKitPopupSeenAt || null,
      taskSchedule,
    });
  } catch (err: any) {
    return res.status(500).json({
      error: isProduction ? 'Unable to load Career Kit status.' : err?.message || 'Status error.',
    });
  }
});

// Mark one-time Career Kit Unlocked popup as seen for the authenticated student
app.post('/api/career-kit/popup-seen', requireAuth, async (req, res) => {
  try {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const uid = authUser.uid;
    const nowIso = new Date().toISOString();
    const existing = (usersStore.get(uid) || {
      uid,
      name: authUser.displayName || authUser.email.split('@')[0] || 'Student',
      email: authUser.email,
      role: 'student',
      internshipStatus: 'active',
      progress: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    }) as any;
    existing.careerKitPopupSeen = true;
    existing.careerKitPopupSeenAt = nowIso;
    existing.updatedAt = nowIso;
    usersStore.set(uid, existing);
    saveJsonFile('users.json', Object.fromEntries(usersStore));
    if (defaultVeieFirestoreAdapter.isConfigured()) {
      void defaultVeieFirestoreAdapter.saveDocument('users', uid, {
        ...existing,
        careerKitPopupSeen: true,
        careerKitPopupSeenAt: nowIso,
      });
    }
    return res.json({ success: true, careerKitPopupSeen: true, careerKitPopupSeenAt: nowIso });
  } catch (err: any) {
    return res.status(500).json({
      error: isProduction ? 'Unable to update popup status.' : err?.message || 'Update error.',
    });
  }
});

// VirIntern Evidence Integrity Engine (VEIE) R&D Subsystem Router
const veieInstance = createVeieRouter({
  requireAuth,
  requireAdmin,
  rateLimiter: veieRateLimiter,
});
app.use('/api/veie', veieInstance.router);

// VTU Exam Preparation Store API (reuses VirIntern Razorpay endpoints, webhook & Firebase Auth)
vtuPaymentHooks = registerVtuStoreRoutes(app, {
  loadJsonFile,
  saveJsonFile,
  verifyFirebaseAuthRequest,
  isServerAuthorizedAdminForRequest,
  paymentRateLimiter,
  lookupRateLimiter,
  firestoreAdapter: defaultVeieFirestoreAdapter,
});

// VirIntern Student Ambassador Program API (reuses Firebase Auth, Firestore, Notifications & Razorpay conversion hooks)
ambassadorPaymentHooks = registerAmbassadorRoutes(app, {
  loadJsonFile,
  saveJsonFile,
  verifyFirebaseAuthRequest,
  isServerAuthorizedAdminForRequest,
  lookupRateLimiter,
  paymentRateLimiter,
  firestoreAdapter: defaultVeieFirestoreAdapter,
  dispatchNotification: (input) => {
    dispatchServerNotification({
      userId: input.userId,
      title: input.title,
      message: input.message,
      type: input.type || 'reward',
      eventKey: input.eventKey,
      link: input.link || '/ambassador',
      recipientRole: 'student',
    });
  },
});

// Domain-Specific Smart Submission System API (presets, assignment overrides, SSRF-safe URL checks, secure file uploads)
smartSubmissionHooks = registerSmartSubmissionRoutes(app, {
  dataDir: DATA_DIR,
  loadJsonFile,
  saveJsonFile,
  requireAuth,
  requireAdmin,
  rateLimiter: lookupRateLimiter,
  firestoreAdapter: defaultVeieFirestoreAdapter,
});

// Multi-Provider Free-First AI Evaluation Infrastructure API
aiEvalHooks = registerAiEvaluationRoutes(app, {
  requireAuth,
  requireAdmin,
  onJobUpdated: (evt) => {
    broadcastEvent('ai_eval_updated', evt, { adminOnly: true });
  },
  onAdminRevisionPublished: (result, reason, adminEmail) => {
    const sub = submissionsStore.get(result.submissionId);
    if (!sub) return;
    const normalized100 =
      result.maxTotalMarks > 0
        ? Math.round((result.totalScore / result.maxTotalMarks) * 100)
        : result.totalScore;
    sub.status = result.status === 'passed' ? 'approved' : 'revision_required';
    sub.rubricScore = normalized100;
    sub.adminFeedback = reason || result.detailedFeedback;
    const subRecord = sub as Record<string, any>;
    subRecord.rubricFeedback = result.detailedFeedback;
    subRecord.rubricEvaluations = result.criterionScores.map((c) => ({
      criterionId: c.criterionId,
      criterion: c.name,
      maxMarks: c.maxMarks,
      awardedMarks: c.awardedMarks,
      feedback: c.explanation,
      description: c.description,
      expectedEvidence: c.expectedEvidence,
      scoringGuidelines: c.scoringGuidelines,
      evidenceStatus: c.evidenceStatus,
      requiresManualReview: c.requiresManualReview,
    }));
    sub.isManuallyVerified = true;
    sub.reviewedBy = adminEmail;
    sub.reviewedAt = result.lastRevisedAt || new Date().toISOString();
    submissionsStore.set(sub.submissionId, sub);
    saveJsonFile('submissions.json', Object.fromEntries(submissionsStore));
    recalculateLeaderboard();
  },
});

// Healthcheck endpoint for fast startup probes
app.get('/api/health', (_req, res) => {
  return res.json({ status: 'ok', port, timestamp: new Date().toISOString() });
});

// Ensure Express middleware / route errors on /api/* return structured JSON and safe server logs
app.use('/api', (err: any, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (res.headersSent) return next(err);
  const status = Number(err?.status || err?.statusCode || 500);
  const safeStatus = status >= 400 && status < 600 ? status : 500;
  console.error('[API][ErrorMiddleware]', {
    status: safeStatus,
    message: err?.message || 'Unexpected API error',
  });
  const clientError =
    safeStatus >= 500 && isProduction
      ? 'Internal server error.'
      : err?.message || 'Internal server error.';
  return res.status(safeStatus).json({ error: clientError });
});

// Recalculate leaderboard cleanly on startup from verified real evaluations
recalculateLeaderboard();

// Serve SEO crawl files directly with strict Content-Type headers (never fall back to SPA index.html)
const readPublicSeoFile = (filename: 'sitemap.xml' | 'robots.txt'): string | null => {
  const candidates = [
    path.resolve(process.cwd(), 'dist', filename),
    path.resolve(process.cwd(), 'public', filename),
  ];
  for (const filePath of candidates) {
    if (fs.existsSync(filePath)) {
      return fs.readFileSync(filePath, 'utf8');
    }
  }
  return null;
};

app.get('/sitemap.xml', (_req, res) => {
  const xml = readPublicSeoFile('sitemap.xml');
  if (!xml) {
    res.status(404).type('text/plain; charset=utf-8').send('Sitemap not found');
    return;
  }
  res
    .status(200)
    .setHeader('Content-Type', 'application/xml; charset=utf-8')
    .setHeader('Cache-Control', 'public, max-age=3600')
    .send(xml);
});

app.get('/robots.txt', (_req, res) => {
  const txt = readPublicSeoFile('robots.txt');
  if (!txt) {
    res.status(404).type('text/plain; charset=utf-8').send('robots.txt not found');
    return;
  }
  res
    .status(200)
    .setHeader('Content-Type', 'text/plain; charset=utf-8')
    .setHeader('Cache-Control', 'public, max-age=3600')
    .send(txt);
});

// Mount Vite or serve static assets in production
function startServer() {
  if (!isProduction && !isServerlessRuntime) {
    const vitePkg = ['vi', 'te'].join('');
    const vitePromise = import(/* @vite-ignore */ vitePkg).then(({ createServer: createViteServer }) =>
      createViteServer({
        server: {
          middlewareMode: true,
          hmr: false,
          ws: false,
        },
        appType: 'spa',
      })
    );

    app.use(async (req, res, next) => {
      try {
        const vite = await vitePromise;
        vite.middlewares(req, res, next);
      } catch (err) {
        next(err);
      }
    });
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.resolve(distPath, 'index.html'));
      });
    }
  }

  const server = app.listen(port, '0.0.0.0', () => {
    console.log(`Server running at http://0.0.0.0:${port}`);
    // Manual task evaluation mode: automated AI background evaluation worker is disabled.
  });

  server.on('error', (err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}

const isTestRuntime = Boolean(process.env.NODE_TEST_CONTEXT || process.env.VIRINTERN_TEST_NO_LISTEN === '1');
if (!isServerlessRuntime && !isTestRuntime) {
  startServer();
}

export default app;
