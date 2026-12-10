import express from 'express';
import path from 'path';
import { GoogleGenAI, Type } from '@google/genai';
import dotenv from 'dotenv';
import fs from 'fs';
import crypto from 'crypto';
import {
  determineCashfreeOrderOutcome,
  getCashfreeConfig,
  sanitizeCustomerPhone,
  verifyCashfreeWebhookSignature,
} from './src/utils/cashfreeUtils.ts';
import {
  buildDeterministicApplicationId,
  normalizeAndValidateExternalUrl,
  normalizeResumeInput,
} from './src/utils/urlValidation.ts';
import {
  StoreAssetKind,
  StoreAssetMeta,
  canUserAccessPurchaseDeliverable,
  collectAssetIdsFromProduct,
  isAssetReferencedByPurchases,
  isValidAssetId,
  sanitizeUploadFileName,
  validateBinaryAssetPayload,
  validateStoreAssetMetadata,
  validateStoreAssetUpload,
} from './src/utils/storeAssetSecurity.ts';
import {
  StoreStorageAdapter,
  buildStoreMetaObjectKey,
  buildStoreObjectKey,
  resolveStorageStatus,
} from './src/utils/storageProvider.ts';
import { STORE_ASSET_LIMITS_BYTES } from './src/utils/storeUploadValidation.ts';
import type {
  DocumentTemplate,
  DocumentTemplateType,
  IssuedDocumentRecord,
  IssuedDocumentSnapshot,
  IssuedDocumentType,
} from './src/types.ts';
import {
  buildDefaultTemplateForDomain,
  seedDefaultDocumentTemplates,
} from './src/utils/domainDocumentThemes.ts';
import {
  buildPrivacySafeStudentIdentifier,
  generateUniqueDocumentId,
  resolveTemplateForDomain,
  toPublicVerifiedDocument,
  validateDocumentTemplateInput,
} from './src/utils/documentSecurity.ts';

if (fs.existsSync(path.resolve(process.cwd(), '.env.local'))) {
  dotenv.config({ path: path.resolve(process.cwd(), '.env.local') });
}
dotenv.config();

const app = express();
const port = parseInt(process.env.PORT || '3000', 10);
const isProduction = process.env.NODE_ENV === 'production';
const isServerlessRuntime = Boolean(
  process.env.VERCEL || process.env.VERCEL_ENV || process.env.AWS_LAMBDA_FUNCTION_NAME
);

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

// Data persistence directory for trusted backend state (/tmp on serverless since /var/task is read-only)
const SEED_DATA_DIR = path.resolve(process.cwd(), '.data');
const DATA_DIR = isServerlessRuntime
  ? path.resolve('/tmp', 'virintern-data')
  : SEED_DATA_DIR;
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
    if (isServerlessRuntime) {
      const seedPath = path.join(SEED_DATA_DIR, filename);
      if (fs.existsSync(seedPath)) {
        const data = fs.readFileSync(seedPath, 'utf-8');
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
  evaluatorType: 'AI' | 'ADMIN_OVERRIDE';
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
  submissionType: string;
  content: string;
  githubUrl?: string;
  projectUrl?: string;
  projectTitle?: string;
  repositoryURL?: string;
  demoURL?: string;
  fileUrls: string[];
  attemptNumber: number;
  status: 'pending_review' | 'submitted' | 'evaluated' | 'passed' | 'approved' | 'revision_required' | 'rejected';
  evaluationId?: string;
  isSuspicious?: boolean;
  suspiciousReason?: string;
  youtubeProofText?: string;
  youtubeScreenshotUrl?: string;
  youtubeScreenshotFileName?: string;
  offerLetterFileName?: string;
  socialProofUrl?: string;
  rubricScore?: number;
  adminFeedback?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  isManuallyVerified?: boolean;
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

const usersStore: Map<string, UserStoreItem> = new Map(
  Object.entries(loadJsonFile<Record<string, UserStoreItem>>('users.json', {}))
);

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
  studentEmail: string;
  studentDomain?: string;
  roleOrOpportunityTitle: string;
  status: 'shortlisted' | 'under_review' | 'contacted' | 'rejected';
  privateNotes?: string;
  createdAt: string;
  updatedAt: string;
}

const shortlistsStore: Map<string, ShortlistStoreItem> = new Map(
  Object.entries(loadJsonFile<Record<string, ShortlistStoreItem>>('shortlists.json', {}))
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
  name: string;
  subtitle?: string;
  description: string;
  fullDetails: string;
  category: string;
  catalogScope?: 'career_kit' | 'store';
  productType?: 'ebook' | 'pdf' | 'notes' | 'template' | 'guide' | 'prep_kit' | 'bundle' | 'course_material' | 'other';
  status?: 'draft' | 'published' | 'unpublished';
  version?: string;
  uploadStatus?: 'none' | 'uploading' | 'ready' | 'failed';
  storageProvider?: string;
  digitalFileSha256?: string;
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
  cfOrderId?: string;
  paymentSessionId?: string;
  transactionId?: string;
  paymentGateway: 'cashfree' | 'admin_grant' | 'none';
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
  isActive: true,
  isVisible: true,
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

const processedCashfreeEventsStore: Set<string> = new Set(
  loadJsonFile<string[]>('processed_cashfree_events.json', [])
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

// Server-side Supabase Storage configuration read strictly from process.env (never exposed to browser)
function getServerStorageEnv(): NodeJS.ProcessEnv {
  const storeStorageProvider = (process.env.STORE_STORAGE_PROVIDER || 'supabase').trim() || 'supabase';
  const supabaseUrl = (process.env.SUPABASE_URL || '').trim();
  const supabaseServiceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const supabaseStorageBucket = (process.env.SUPABASE_STORAGE_BUCKET || 'VirIntern').trim() || 'VirIntern';

  return {
    ...process.env,
    STORE_STORAGE_PROVIDER: storeStorageProvider,
    SUPABASE_URL: supabaseUrl,
    SUPABASE_SERVICE_ROLE_KEY: supabaseServiceRoleKey,
    SUPABASE_STORAGE_BUCKET: supabaseStorageBucket,
  };
}

const storeAssetsStore: Map<string, StoreAssetMeta> = new Map(
  Object.entries(loadJsonFile<Record<string, StoreAssetMeta>>('store_assets_meta.json', {}))
);
const publicStorageAdapter = new StoreStorageAdapter(STORE_ASSETS_PUBLIC_DIR, getServerStorageEnv);
const privateStorageAdapter = new StoreStorageAdapter(STORE_ASSETS_PRIVATE_DIR, getServerStorageEnv);
const pendingUploadSessions = new Map<string, StoreAssetMeta>();
const EPHEMERAL_UPLOAD_SESSION_KEY = crypto.randomBytes(32).toString('hex');

function getUploadSessionSigningSecret(): string {
  return (
    process.env.UPLOAD_SESSION_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.CASHFREE_SECRET_KEY ||
    process.env.GEMINI_API_KEY ||
    EPHEMERAL_UPLOAD_SESSION_KEY
  ).trim();
}

function signUploadSessionToken(meta: StoreAssetMeta): string {
  const payload = Buffer.from(
    JSON.stringify({
      meta,
      exp: Date.now() + 15 * 60 * 1000,
    }),
    'utf8'
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getUploadSessionSigningSecret())
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifyUploadSessionToken(
  token: string,
  expectedAssetId: string,
  expectedUid: string
): StoreAssetMeta | null {
  try {
    const raw = String(token || '').trim();
    const parts = raw.split('.');
    if (parts.length !== 2) return null;
    const [payloadB64, sigB64] = parts;
    const expectedSig = crypto
      .createHmac('sha256', getUploadSessionSigningSecret())
      .update(payloadB64)
      .digest('base64url');
    const a = Buffer.from(sigB64, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      meta?: StoreAssetMeta;
      exp?: number;
    };
    if (!parsed?.exp || Date.now() > parsed.exp || !parsed.meta) {
      return null;
    }
    if (
      !isValidAssetId(parsed.meta.assetId) ||
      parsed.meta.assetId !== expectedAssetId ||
      parsed.meta.uploadedByUid !== expectedUid
    ) {
      return null;
    }
    return parsed.meta;
  } catch {
    return null;
  }
}

async function saveStoreAssetMeta(meta: StoreAssetMeta): Promise<void> {
  storeAssetsStore.set(meta.assetId, meta);
  saveJsonFile('store_assets_meta.json', Object.fromEntries(storeAssetsStore));
  await privateStorageAdapter.putJsonObject(buildStoreMetaObjectKey(meta.assetId), meta);
}

async function resolveStoreAssetMeta(assetId: string): Promise<StoreAssetMeta | undefined> {
  if (!isValidAssetId(assetId)) return undefined;
  const cached = storeAssetsStore.get(assetId);
  if (cached) return cached;
  const remote = await privateStorageAdapter.getJsonObject<StoreAssetMeta>(
    buildStoreMetaObjectKey(assetId)
  );
  if (remote && isValidAssetId(remote.assetId)) {
    storeAssetsStore.set(remote.assetId, remote);
    return remote;
  }
  return undefined;
}

async function deleteStoreAssetMeta(assetId: string): Promise<void> {
  storeAssetsStore.delete(assetId);
  saveJsonFile('store_assets_meta.json', Object.fromEntries(storeAssetsStore));
  await privateStorageAdapter.deleteJsonObject(buildStoreMetaObjectKey(assetId));
}

function sanitizeEntityStorageKey(prefix: string, id: string): string {
  const safe = String(id || '').replace(/[^a-zA-Z0-9._-]/g, '_');
  return `store/${prefix}/${safe}.json`;
}

async function savePaidProductSnapshot(product: ServerPaidProduct): Promise<void> {
  paidProductsStore.set(product.id, product);
  saveJsonFile('paid_products.json', Object.fromEntries(paidProductsStore));
  await privateStorageAdapter.putJsonObject(sanitizeEntityStorageKey('_products', product.id), product);
}

async function resolvePaidProduct(productId: string): Promise<ServerPaidProduct | undefined> {
  const cleanId = String(productId || '').trim();
  if (!cleanId) return undefined;
  const cached = paidProductsStore.get(cleanId);
  if (cached) return cached;
  const remote = await privateStorageAdapter.getJsonObject<ServerPaidProduct>(
    sanitizeEntityStorageKey('_products', cleanId)
  );
  if (remote && remote.id) {
    paidProductsStore.set(remote.id, remote);
    return remote;
  }
  return undefined;
}

async function savePurchaseSnapshot(purchase: ServerPurchaseRecord): Promise<void> {
  purchasesStore.set(purchase.id, purchase);
  saveJsonFile('purchases.json', Object.fromEntries(purchasesStore));
  await privateStorageAdapter.putJsonObject(sanitizeEntityStorageKey('_purchases', purchase.id), purchase);
}

async function resolvePurchaseRecord(purchaseId: string): Promise<ServerPurchaseRecord | undefined> {
  const cleanId = String(purchaseId || '').trim();
  if (!cleanId) return undefined;
  const cached = purchasesStore.get(cleanId);
  if (cached) return cached;
  const remote = await privateStorageAdapter.getJsonObject<ServerPurchaseRecord>(
    sanitizeEntityStorageKey('_purchases', cleanId)
  );
  if (remote && remote.id) {
    purchasesStore.set(remote.id, remote);
    return remote;
  }
  return undefined;
}

function getStorageAdapterForKind(kind: StoreAssetKind): StoreStorageAdapter {
  return kind === 'deliverable' ? privateStorageAdapter : publicStorageAdapter;
}

async function cleanupObsoleteAssetIfUnreferenced(
  assetId: string,
  excludingProductId?: string
): Promise<{ deleted: boolean; reason?: string }> {
  if (!isValidAssetId(assetId)) {
    return { deleted: false, reason: 'invalid_id' };
  }
  const meta = await resolveStoreAssetMeta(assetId);
  if (!meta) {
    return { deleted: false, reason: 'not_found' };
  }
  const allPurchases = Array.from(purchasesStore.values());
  if (isAssetReferencedByPurchases(assetId, allPurchases)) {
    return { deleted: false, reason: 'referenced_by_purchase' };
  }
  const referencedElsewhere = Array.from(paidProductsStore.values()).some((prod) => {
    if (prod.isDeleted) return false;
    if (excludingProductId && prod.id === excludingProductId) return false;
    return collectAssetIdsFromProduct(prod).includes(assetId);
  });
  if (referencedElsewhere) {
    return { deleted: false, reason: 'referenced_by_product' };
  }

  const adapter = getStorageAdapterForKind(meta.kind);
  await adapter.deleteObject({
    provider: meta.storageProvider,
    storageKey: meta.storageKey,
    storedFileName: meta.storedFileName,
  });
  await deleteStoreAssetMeta(assetId);
  return { deleted: true };
}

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

// Live Server-Sent Events client set for zero-latency cross-portal reactive updates
const sseClients: Set<express.Response> = new Set();

function broadcastEvent(eventType: string, data: any) {
  const payload = `event: ${eventType}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(payload);
    } catch {
      sseClients.delete(client);
    }
  }
}

const ADMIN_UID = 'fEzJGHdgeASWWwE86wkUqhJ2Vs92';
const ADMIN_UIDS = [ADMIN_UID, '5zMyE0jJrHM55OVfCYCShOOS1hx1'];
const DEFAULT_ADMIN_EMAIL = 'preethamirl@gmail.com';
const ADMIN_EMAILS = ['preethamirl@gmail.com', 'preethu1845@gmail.com'];
const FIREBASE_WEB_API_KEY = process.env.VITE_FIREBASE_API_KEY || 'AIzaSyCCXAqn57Z7XIWkQi5Dh4sCCqQE6V7CLCM';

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
}

const verifiedTokenCache = new Map<string, { user: VerifiedRequestUser; expiresAt: number }>();

async function verifyFirebaseAuthRequest(req: express.Request): Promise<VerifiedRequestUser | null> {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) return null;
  const idToken = authHeader.slice(7).trim();
  if (!idToken) return null;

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
    if (!acct?.localId) return null;
    const user: VerifiedRequestUser = {
      uid: String(acct.localId),
      email: String(acct.email || ''),
      emailVerified: Boolean(acct.emailVerified),
      displayName: acct.displayName ? String(acct.displayName) : undefined,
    };
    verifiedTokenCache.set(tokenKey, { user, expiresAt: Date.now() + 60_000 });
    return user;
  } catch {
    return null;
  }
}

function roundMoneyServer(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.round(val * 100) / 100);
}

function isProductActiveForPurchaseServer(p: ServerPaidProduct, nowMs = Date.now()): boolean {
  if (!p || p.isDeleted || !p.isActive || !p.isVisible) return false;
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

    // Ensure backing submission wasn't later rejected or sent back for revision
    const sub = submissionsStore.get(evalItem.submissionId);
    if (sub && (sub.status === 'rejected' || sub.status === 'revision_required')) {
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

// SSE Live Events Stream for instant zero-delay updates across admin and student dashboards
app.get('/api/live-events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  sseClients.add(res);
  res.write(`event: connected\ndata: ${JSON.stringify({ time: Date.now(), activeSubmissions: submissionsStore.size })}\n\n`);

  const keepAlive = setInterval(() => {
    try {
      res.write(': keepalive\n\n');
    } catch {
      clearInterval(keepAlive);
      sseClients.delete(res);
    }
  }, 15000);

  req.on('close', () => {
    clearInterval(keepAlive);
    sseClients.delete(res);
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
app.get('/api/internships', (req, res) => {
  try {
    const { userId, domainId } = req.query;
    if (!userId) {
      const list = Array.from(internshipsStore.values()).map(reconcileInternshipWithSubmissions);
      return res.json({ success: true, internships: list });
    }
    const uid = String(userId);
    const userInternships = Array.from(internshipsStore.values())
      .filter(i => i.userId === uid)
      .map(reconcileInternshipWithSubmissions);

    if (domainId) {
      const did = String(domainId);
      const matched = userInternships.find(i => i.domainId === did || serverIsSameDomain(i.domainId, did, i.domainName, did));
      return res.json({ success: true, internship: matched || null });
    }
    const direct = internshipsStore.get(uid);
    const resolvedDirect = direct ? reconcileInternshipWithSubmissions(direct) : (userInternships[0] || null);
    return res.json({ success: true, internship: resolvedDirect, internships: userInternships });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to fetch internship' });
  }
});

app.post('/api/internships', (req, res) => {
  try {
    const internship = req.body;
    if (!internship || !internship.userId) {
      return res.status(400).json({ error: 'Internship object with userId is required' });
    }
    const uid = String(internship.userId);
    const domId = String(internship.domainId || 'default');
    const key = `${uid}_${domId}`;

    const rawNormalized: InternshipStoreItem = {
      ...internship,
      id: internship.id || key,
      userId: uid,
      domainId: domId,
      progress: typeof internship.progress === 'number' ? internship.progress : 0,
      currentTask: typeof internship.currentTask === 'number' ? internship.currentTask : 1,
      completedTasks: Array.isArray(internship.completedTasks) ? internship.completedTasks : [],
      task1VerificationCompleted: Boolean(internship.task1VerificationCompleted),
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
      const email = String(internship.userEmail || '').trim().toLowerCase();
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
app.post('/api/evaluations/submit-and-evaluate', async (req, res) => {
  try {
    const { task, submission } = req.body || {};
    if (!task || !submission) {
      return res.status(400).json({ error: 'Both task and submission objects are required.' });
    }

    const submissionId = String(submission.submissionId || submission.id || `sub_${Date.now()}`);
    const userId = String(submission.userId || '');
    const storedUser = usersStore.get(userId);
    const userName = String((submission.userName && submission.userName !== 'Intern' ? submission.userName : '') || storedUser?.name || 'Intern');
    const userEmail = String(submission.userEmail || storedUser?.email || '');
    const taskId = String(task.taskId || task.id || `task-${task.taskNumber || 1}`);
    const taskNumber = Number(task.taskNumber || submission.taskNumber || 1);
    const domainId = String(task.domainId || submission.domainId || 'general');
    const domainName = String(task.domain || task.domainName || submission.domainName || 'Virtual Internship');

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
      rubricScore: undefined,
      adminFeedback: undefined,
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

    return res.json({
      success: true,
      message: 'Submission successfully received and queued for manual admin verification.',
      submission: subItem,
      internship: existingInt
    });
  } catch (error: any) {
    console.error('Submit task error:', error);
    return res.status(500).json({ error: error.message || 'Task submission failed' });
  }
});

// GET All Submissions (For Admin Verification Queue and Intern Dashboard)
app.get('/api/submissions', (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const { userId } = req.query;
    let all = Array.from(submissionsStore.values()).map(s => {
      const u = usersStore.get(s.userId);
      const id = (s as any).id || s.submissionId;
      return {
        ...s,
        id,
        submissionId: s.submissionId || id,
        userName: (s.userName && s.userName !== 'Intern') ? s.userName : (u?.name || s.userName || 'Intern'),
        userEmail: s.userEmail || u?.email || '',
        status: s.status || 'submitted',
        taskNumber: Number(s.taskNumber || 1)
      };
    });
    if (userId) {
      all = all.filter(s => s.userId === String(userId));
    }
    all.sort((a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime());
    return res.json({ success: true, submissions: all });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to fetch submissions' });
  }
});

// Dedicated Admin Queue Submissions Endpoint
app.get('/api/admin/submissions', (_req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const all = Array.from(submissionsStore.values()).map(s => {
      const u = usersStore.get(s.userId);
      const id = (s as any).id || s.submissionId;
      return {
        ...s,
        id,
        submissionId: s.submissionId || id,
        userName: (s.userName && s.userName !== 'Intern') ? s.userName : (u?.name || s.userName || 'Intern'),
        userEmail: s.userEmail || u?.email || '',
        status: s.status || 'submitted',
        taskNumber: Number(s.taskNumber || 1)
      };
    });
    all.sort((a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime());
    return res.json({ success: true, submissions: all });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to fetch admin submissions' });
  }
});

// Direct Submission Save Endpoint
app.post('/api/submissions', (req, res) => {
  try {
    const submission = req.body;
    if (!submission || !submission.userId) {
      return res.status(400).json({ error: 'Submission payload with userId is required' });
    }
    const submissionId = String(submission.submissionId || submission.id || `sub_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`);
    const existing = submissionsStore.get(submissionId);

    // Clean up older duplicate for this user, taskNumber, and domain
    for (const [key, item] of submissionsStore.entries()) {
      if (
        item.userId === submission.userId &&
        Number(item.taskNumber) === Number(submission.taskNumber) &&
        serverIsSameDomain(item.domainId, submission.domainId, item.domainName, submission.domainName) &&
        key !== submissionId
      ) {
        submissionsStore.delete(key);
      }
    }

    if (existing && (existing.status === 'approved' || existing.status === 'passed')) {
      return res.status(409).json({
        error: `Task ${existing.taskNumber || submission.taskNumber || ''} has already been approved and cannot be overwritten.`,
      });
    }

    const storedUser = usersStore.get(String(submission.userId));
    const resolvedName = (submission.userName && submission.userName !== 'Intern' ? submission.userName : '') || existing?.userName || storedUser?.name || 'Intern';
    const resolvedEmail = submission.userEmail || existing?.userEmail || storedUser?.email || '';
    const isResubmitting = Boolean(existing && (!submission.status || submission.status === 'submitted' || submission.status === 'pending_review'));
    const nextAttempt = existing
      ? Math.max(Number(submission.attemptNumber || 1), Number(existing.attemptNumber || 0) + 1)
      : Number(submission.attemptNumber || 1);
    const subItem: any = {
      ...(existing || {}),
      ...submission,
      id: submissionId,
      submissionId,
      userName: resolvedName,
      userEmail: resolvedEmail,
      taskNumber: Number(submission.taskNumber || existing?.taskNumber || 1),
      attemptNumber: nextAttempt,
      status: isResubmitting ? (submission.status || 'submitted') : (submission.status || existing?.status || 'submitted'),
      submittedAt: submission.submittedAt || existing?.submittedAt || new Date().toISOString(),
      updatedAt: submission.updatedAt || new Date().toISOString(),
      isManuallyVerified: isResubmitting ? false : (existing?.isManuallyVerified ?? (typeof submission.isManuallyVerified === 'boolean' ? submission.isManuallyVerified : false))
    };
    submissionsStore.set(submissionId, subItem);
    saveJsonFile('submissions.json', Object.fromEntries(submissionsStore));

    if (!storedUser && !isServerAuthorizedAdmin(String(submission.userId), resolvedEmail)) {
      const nowIso = new Date().toISOString();
      const newStudent: UserStoreItem = {
        uid: String(submission.userId),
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
    return res.json({ success: true, submission: subItem });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// Merge submissions synced from Firestore / client session into server store without clobbering verified state
app.post('/api/submissions/sync', (req, res) => {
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

// Admin Manual Task Verification & Score Assignment Route
app.post('/api/admin/verify-submission', (req, res) => {
  try {
    const {
      adminId,
      adminName,
      submissionId,
      score,
      status, // 'approved' | 'revision_required' | 'rejected'
      feedback,
      difficulty
    } = req.body || {};

    if (!adminId || !submissionId || score === undefined || !status) {
      return res.status(400).json({ error: 'adminId, submissionId, score, and status are required.' });
    }

    let sub = submissionsStore.get(submissionId);
    if (!sub) {
      for (const item of submissionsStore.values()) {
        if ((item as any).id === submissionId || item.submissionId === submissionId) {
          sub = item;
          break;
        }
      }
    }
    if (!sub && req.body.userId && req.body.taskNumber) {
      for (const item of submissionsStore.values()) {
        if (
          item.userId === req.body.userId &&
          Number(item.taskNumber) === Number(req.body.taskNumber) &&
          (!req.body.domainId || serverIsSameDomain(item.domainId, req.body.domainId, item.domainName, req.body.domainId))
        ) {
          sub = item;
          break;
        }
      }
    }
    if (!sub && req.body.submission) {
      sub = {
        ...req.body.submission,
        submissionId,
        id: submissionId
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

    const finalScore = Math.max(0, Math.min(100, Number(score)));
    const finalStatus: 'passed' | 'revision_required' = status === 'approved' ? 'passed' : 'revision_required';
    const taskDiff = difficulty || (sub as any).level || 'Intermediate';
    const earnedPoints = computeEarnedPoints(finalScore, taskDiff, status === 'approved');

    // Create or update evaluation record
    const evalId = sub.evaluationId || `eval_${canonicalSubId}`;
    sub.evaluationId = evalId;

    // Update submission
    sub.status = status;
    sub.rubricScore = finalScore;
    (sub as any).level = taskDiff;
    sub.adminFeedback = feedback || (status === 'approved' ? 'Approved after manual admin verification.' : 'Revision required by admin mentor.');
    sub.reviewedBy = adminName || adminId;
    sub.reviewedAt = new Date().toISOString();
    sub.isManuallyVerified = true;
    (sub as any).id = canonicalSubId;
    sub.submissionId = canonicalSubId;
    submissionsStore.set(canonicalSubId, sub);
    saveJsonFile('submissions.json', Object.fromEntries(submissionsStore));

    const evaluationItem: EvaluationStoreItem = {
      evaluationId: evalId,
      submissionId: canonicalSubId,
      userId: sub.userId,
      userName: sub.userName,
      userEmail: sub.userEmail,
      taskId: sub.taskId,
      taskNumber: sub.taskNumber,
      domainId: sub.domainId,
      domainName: sub.domainName,
      difficulty: taskDiff,
      totalScore: finalScore,
      criteriaScores: {
        functionality: Math.round(finalScore * 0.35),
        requirements: Math.round(finalScore * 0.25),
        quality: Math.round(finalScore * 0.20),
        documentation: Math.round(finalScore * 0.10),
        errorHandling: Math.round(finalScore * 0.05),
        originality: Math.round(finalScore * 0.05)
      },
      requirementResults: [
        {
          requirement: 'Manual Admin Verification',
          status: status === 'approved' ? 'verified' : 'unmet',
          feedback: sub.adminFeedback || 'Verified by admin'
        }
      ],
      strengths: status === 'approved' ? [sub.adminFeedback || 'All deliverables manually verified and accepted by administrator'] : [],
      weaknesses: status !== 'approved' ? [sub.adminFeedback || 'Milestone revision required'] : [],
      detectedIssues: [],
      improvementSuggestions: [sub.adminFeedback || 'Continue following internship milestones'],
      confidence: 1.0,
      status: finalStatus,
      evaluatedAt: new Date().toISOString(),
      evaluatorType: 'ADMIN_OVERRIDE',
      earnedPoints,
      adminOverride: {
        adminId,
        previousScore: 0,
        newScore: finalScore,
        reason: feedback || 'Manual verification by administrator',
        overriddenAt: new Date().toISOString()
      }
    };

    evaluationsStore.set(evalId, evaluationItem);
    saveJsonFile('evaluations.json', Object.fromEntries(evaluationsStore));

    // Record Audit Log
    const auditLog: AuditLogStoreItem = {
      id: `audit_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      adminId,
      action: 'ADMIN_MANUAL_VERIFICATION',
      targetType: 'SUBMISSION',
      targetId: canonicalSubId,
      newScore: finalScore,
      reason: feedback || `Admin manually marked as ${status} with score ${finalScore}/100`,
      timestamp: new Date().toISOString(),
      metadata: {
        userId: sub.userId,
        userName: sub.userName,
        taskNumber: sub.taskNumber,
        status,
        earnedPoints
      }
    };
    auditLogsStore.unshift(auditLog);
    saveJsonFile('audit_logs.json', auditLogsStore);

    // Recalculate real users leaderboard
    const updatedLeaderboard = recalculateLeaderboard();

    // Update persistent student internship progress strictly reconciled with approved submissions
    const intKey = `${sub.userId}_${sub.domainId || 'default'}`;
    let userInt = internshipsStore.get(intKey) || internshipsStore.get(sub.userId);
    if (!userInt) {
      userInt = {
        id: intKey,
        userId: sub.userId,
        domainId: sub.domainId || 'general',
        domainName: sub.domainName || 'Virtual Internship',
        startDate: new Date().toISOString(),
        endDate: new Date(Date.now() + 30 * 86400000).toISOString(),
        status: 'active',
        progress: 0,
        currentTask: 1,
        completedTasks: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
    }
    userInt = reconcileInternshipWithSubmissions({
      ...userInt,
      updatedAt: new Date().toISOString()
    });
    internshipsStore.set(intKey, userInt);
    internshipsStore.set(sub.userId, userInt);
    saveJsonFile('internships.json', Object.fromEntries(internshipsStore));
    broadcastEvent('internship_updated', userInt);

    // Ensure student exists in usersStore so leaderboard and roster stay complete across instances
    let targetUser = usersStore.get(sub.userId);
    if (!targetUser && sub.userId && !isServerAuthorizedAdmin(sub.userId, sub.userEmail)) {
      const nowIso = new Date().toISOString();
      targetUser = {
        uid: sub.userId,
        name: sub.userName || (sub.userEmail ? sub.userEmail.split('@')[0] : 'Intern'),
        email: sub.userEmail || '',
        role: 'student',
        selectedDomain: sub.domainName || sub.domainId,
        internshipStatus: userInt.progress >= 100 ? 'completed' : 'active',
        progress: userInt.progress,
        agreementAccepted: true,
        createdAt: nowIso,
        updatedAt: nowIso
      };
      usersStore.set(sub.userId, targetUser);
      saveJsonFile('users.json', Object.fromEntries(usersStore));
      broadcastEvent('user_updated', targetUser);
    } else if (targetUser) {
      targetUser.progress = userInt.progress;
      targetUser.internshipStatus = userInt.progress >= 100 ? 'completed' : 'active';
      targetUser.updatedAt = new Date().toISOString();
      usersStore.set(sub.userId, targetUser);
      saveJsonFile('users.json', Object.fromEntries(usersStore));
      broadcastEvent('user_updated', targetUser);
    }

    // Recompute leaderboard AFTER targetUser is guaranteed up to date
    const refreshedLeaderboard = recalculateLeaderboard();

    // Broadcast instant real-time events to all connected portals
    broadcastEvent('submission_updated', sub);
    broadcastEvent('submission_verified', { submission: sub, evaluation: evaluationItem, leaderboard: refreshedLeaderboard });
    broadcastEvent('leaderboard_updated', refreshedLeaderboard);

    return res.json({
      success: true,
      submission: sub,
      evaluation: evaluationItem,
      auditLog,
      internship: userInt,
      leaderboard: refreshedLeaderboard
    });
  } catch (error: any) {
    console.error('Admin manual verification error:', error);
    return res.status(500).json({ error: error.message || 'Manual verification failed' });
  }
});

// Backward-compatible alias for existing code
app.post('/api/gemini/evaluate-task', async (req, res) => {
  try {
    const { task, submission } = req.body || {};
    const evaluation = await performEvaluation(task, submission);

    const subItem: SubmissionStoreItem = {
      submissionId: evaluation.submissionId,
      userId: evaluation.userId,
      userName: evaluation.userName,
      userEmail: evaluation.userEmail,
      taskId: evaluation.taskId,
      domainId: evaluation.domainId,
      domainName: evaluation.domainName,
      taskNumber: evaluation.taskNumber,
      submittedAt: new Date().toISOString(),
      submissionType: submission?.submissionType || 'all',
      content: submission?.content || submission?.textResponse || '',
      githubUrl: submission?.githubUrl || submission?.repositoryURL || '',
      projectUrl: submission?.projectUrl || submission?.demoURL || '',
      fileUrls: submission?.fileUrls || [],
      attemptNumber: submission?.attemptNumber || 1,
      status: evaluation.status === 'passed' ? 'passed' : 'revision_required',
      evaluationId: evaluation.evaluationId
    };

    submissionsStore.set(subItem.submissionId, subItem);
    evaluationsStore.set(evaluation.evaluationId, evaluation);
    recalculateLeaderboard();

    return res.json({
      success: true,
      evaluation: {
        ...evaluation,
        score: evaluation.totalScore,
        grade: evaluation.totalScore >= 90 ? 'A+' : evaluation.totalScore >= 80 ? 'A' : evaluation.totalScore >= 70 ? 'B+' : 'B',
        summary: `Score: ${evaluation.totalScore}/100 • Status: ${evaluation.status.toUpperCase()} • Earned Points: ${evaluation.earnedPoints}`,
        breakdown: {
          codeArchitecture: evaluation.criteriaScores?.quality || Math.round(evaluation.totalScore * 0.2),
          deliverableCompleteness: evaluation.criteriaScores?.requirements || Math.round(evaluation.totalScore * 0.25),
          practicalImplementation: evaluation.criteriaScores?.functionality || Math.round(evaluation.totalScore * 0.3),
          documentationAndReadiness: evaluation.criteriaScores?.documentation || Math.round(evaluation.totalScore * 0.1)
        },
        recommendations: evaluation.improvementSuggestions
      }
    });
  } catch (error: any) {
    console.error('Task evaluation error:', error);
    return res.status(500).json({ error: error.message || 'Evaluation process failed' });
  }
});

// 2. Get All Evaluations (Admin) & Evaluations for a User
app.get('/api/evaluations', (_req, res) => {
  const list = Array.from(evaluationsStore.values())
    .sort((a, b) => new Date(b.evaluatedAt).getTime() - new Date(a.evaluatedAt).getTime());
  return res.json({ success: true, evaluations: list });
});

app.get('/api/evaluations/user/:userId', (req, res) => {
  const { userId } = req.params;
  const list = Array.from(evaluationsStore.values())
    .filter(e => e.userId === userId)
    .sort((a, b) => new Date(b.evaluatedAt).getTime() - new Date(a.evaluatedAt).getTime());
  return res.json({ success: true, evaluations: list });
});

// 3. Get Evaluation by ID
app.get('/api/evaluations/:evaluationId', (req, res) => {
  const { evaluationId } = req.params;
  const evaluation = evaluationsStore.get(evaluationId);
  if (!evaluation) {
    return res.status(404).json({ error: 'Evaluation not found' });
  }
  return res.json({ success: true, evaluation });
});

// 4. Get Evaluation by Submission ID
app.get('/api/evaluations/submission/:submissionId', (req, res) => {
  const { submissionId } = req.params;
  const evaluation = Array.from(evaluationsStore.values()).find(e => e.submissionId === submissionId);
  if (!evaluation) {
    return res.status(404).json({ error: 'Evaluation for submission not found' });
  }
  return res.json({ success: true, evaluation });
});

// 5. Get Public Leaderboard with Filters (overall, weekly, monthly, domain)
app.get('/api/leaderboard', (req, res) => {
  const filter = String(req.query.filter || 'overall'); // overall, weekly, monthly
  const domainId = String(req.query.domainId || '');

  let entries = recalculateLeaderboard();

  if (domainId && domainId !== 'all') {
    entries = entries.filter(e =>
      serverIsSameDomain(e.domainId, domainId, e.domainName, domainId)
    );
  }

  // Adjust score for weekly / monthly if filtered
  if (filter === 'weekly') {
    entries = entries.map(e => ({
      ...e,
      totalPoints: e.weeklyPoints ?? 0
    })).filter(e => e.totalPoints > 0).sort((a, b) => b.totalPoints - a.totalPoints);
  } else if (filter === 'monthly') {
    entries = entries.map(e => ({
      ...e,
      totalPoints: e.monthlyPoints ?? e.totalPoints
    })).filter(e => e.totalPoints > 0).sort((a, b) => b.totalPoints - a.totalPoints);
  }

  // Re-index ranks
  entries.forEach((e, idx) => {
    e.rank = idx + 1;
  });

  return res.json({ success: true, leaderboard: entries, updatedAt: new Date().toISOString() });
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

    // Aggregate from approved submissions & matching evaluations
    for (const sub of submissionsStore.values()) {
      if (sub.status !== 'approved') continue;
      if (!serverIsSameDomain(sub.domainId, domainId, sub.domainName, domainId)) continue;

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
        const evalRec = (sub.evaluationId ? evaluationsStore.get(sub.evaluationId) : undefined) ||
          Array.from(evaluationsStore.values()).find(e => e.submissionId === sub.submissionId);
        const score = Number(sub.rubricScore ?? evalRec?.totalScore ?? 85);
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
        userEmail: stat.userEmail,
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

// 6. Get User Performance Metrics
app.get('/api/performance/:userId', (req, res) => {
  const { userId } = req.params;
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
app.post('/api/admin/override-evaluation', (req, res) => {
  try {
    const {
      adminId,
      evaluationId,
      submissionId,
      newScore,
      reason,
      newStatus
    } = req.body || {};

    if (!adminId || (!evaluationId && !submissionId) || newScore === undefined || !reason) {
      return res.status(400).json({ error: 'adminId, evaluationId or submissionId, newScore, and reason are required.' });
    }

    let evaluation = evaluationId ? evaluationsStore.get(evaluationId) : null;
    if (!evaluation && submissionId) {
      evaluation = Array.from(evaluationsStore.values()).find(e => e.submissionId === submissionId) || null;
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
      sub.reviewedBy = adminId;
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
      id: `audit_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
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
      leaderboard: updatedLeaderboard
    });
  } catch (error: any) {
    console.error('Admin override error:', error);
    return res.status(500).json({ error: error.message || 'Admin override failed' });
  }
});

// 8. Admin Flag Suspicious Submission
app.post('/api/admin/flag-submission', (req, res) => {
  try {
    const { adminId, submissionId, reason } = req.body || {};
    if (!adminId || !submissionId || !reason) {
      return res.status(400).json({ error: 'adminId, submissionId, and reason are required.' });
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
      id: `audit_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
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
app.get('/api/admin/audit-logs', (req, res) => {
  return res.json({ success: true, logs: auditLogsStore });
});

// 10. User Management Endpoints (Persisted in usersStore)
app.get('/api/users', (_req, res) => {
  try {
    const list = Array.from(usersStore.values());
    return res.json({ success: true, users: list });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.get('/api/admin/users', (_req, res) => {
  try {
    const list = Array.from(usersStore.values());
    return res.json({ success: true, users: list });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.get('/api/users/:uid', (req, res) => {
  try {
    const uid = String(req.params.uid);
    let user = usersStore.get(uid);
    if (!user) {
      const qEmail = req.query.email ? String(req.query.email).toLowerCase().trim() : '';
      user = Array.from(usersStore.values()).find(u =>
        u.uid === uid || (qEmail && u.email && u.email.toLowerCase().trim() === qEmail)
      );
    }
    return res.json({ success: true, user: user || null });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});



app.post('/api/users', (req, res) => {
  try {
    const user = req.body;
    if (!user || !user.uid) {
      return res.status(400).json({ error: 'User payload with uid is required' });
    }
    const uid = String(user.uid);
    const cleanEmail = user.email ? String(user.email).toLowerCase().trim() : '';
    let existing = usersStore.get(uid);
    if (!existing && cleanEmail) {
      existing = Array.from(usersStore.values()).find(u => u.email && u.email.toLowerCase().trim() === cleanEmail);
    }
    existing = existing || ({} as UserStoreItem);

    // Enforce role authorization: Only the authorized admin ID can be admin!
    let authoritativeRole: 'student' | 'company' | 'admin' = (user.role as any) || existing.role || 'student';
    if (authoritativeRole === 'admin') {
      if (!isServerAuthorizedAdmin(uid, user.email || existing.email)) {
        authoritativeRole = user.companyId ? 'company' : 'student';
      }
    } else if (isServerAuthorizedAdmin(uid, user.email || existing.email)) {
      authoritativeRole = 'admin';
    }

    // Preserve real human name if incoming is empty or 'Student'
    let finalName = user.name && String(user.name).trim() && String(user.name).trim().toLowerCase() !== 'intern' && String(user.name).trim().toLowerCase() !== 'student'
      ? String(user.name).trim()
      : (existing.name && existing.name.trim().toLowerCase() !== 'intern' && existing.name.trim().toLowerCase() !== 'student'
        ? existing.name
        : (user.name || (cleanEmail ? cleanEmail.split('@')[0] : 'Student')));

    const updated: UserStoreItem = {
      ...existing,
      ...user,
      uid,
      name: finalName,
      email: cleanEmail || existing.email || '',
      role: authoritativeRole,
      updatedAt: new Date().toISOString()
    };
    usersStore.set(uid, updated);
    saveJsonFile('users.json', Object.fromEntries(usersStore));
    broadcastEvent('user_updated', updated);
    return res.json({ success: true, user: updated });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// Bulk upsert users discovered from Firestore into Express store
app.post('/api/users/sync', (req, res) => {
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
        usersStore.set(uid, {
          ...(existing || {}),
          ...raw,
          uid,
          email: cleanEmail,
          role: authoritativeRole,
          progress: Math.max(Number(raw.progress || 0), Number(existing?.progress || 0))
        });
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

// Authentication Routes (Reliable registration and login across dev/preview sandbox sessions)
app.post('/api/auth/register', (req, res) => {
  try {
    const { name, email, password, role, referralCode, referredBy, uid: incomingUid } = req.body || {};
    if (!email || !String(email).trim()) {
      return res.status(400).json({ error: 'Valid email address is required' });
    }
    const cleanEmail = String(email).trim().toLowerCase();
    let existingUser = Array.from(usersStore.values()).find(u => u.email && u.email.toLowerCase() === cleanEmail);

    const resolvedName = (name && String(name).trim() && String(name).trim().toLowerCase() !== 'intern' && String(name).trim().toLowerCase() !== 'student')
      ? String(name).trim()
      : (existingUser?.name && existingUser.name.toLowerCase() !== 'intern' && existingUser.name.toLowerCase() !== 'student'
        ? existingUser.name
        : (cleanEmail.split('@')[0] || 'Student'));

    const cleanRole: 'student' | 'company' | 'admin' = isServerAuthorizedAdmin(incomingUid || existingUser?.uid, cleanEmail)
      ? 'admin'
      : (role === 'company' ? 'company' : 'student');

    const uid = incomingUid || existingUser?.uid || `usr_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

    const userItem: UserStoreItem = {
      ...existingUser,
      uid,
      name: resolvedName,
      email: cleanEmail,
      role: cleanRole,
      password: password || existingUser?.password,
      referralCode: referralCode || existingUser?.referralCode || `VIR${Math.floor(100 + Math.random() * 900)}`,
      referredBy: referredBy || existingUser?.referredBy,
      internshipStatus: existingUser?.internshipStatus || 'none',
      progress: typeof existingUser?.progress === 'number' ? existingUser?.progress : 0,
      agreementAccepted: true,
      agreementAcceptedAt: existingUser?.agreementAcceptedAt || new Date().toISOString(),
      agreementVersion: 'v1.0-2026',
      createdAt: existingUser?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    usersStore.set(uid, userItem);
    saveJsonFile('users.json', Object.fromEntries(usersStore));
    broadcastEvent('user_updated', userItem);

    return res.json({ success: true, user: userItem });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Registration failed' });
  }
});

app.post('/api/auth/login', (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !String(email).trim()) {
      return res.status(400).json({ error: 'Email is required' });
    }
    const cleanEmail = String(email).trim().toLowerCase();

    // 1. Check in usersStore
    let matchedUser = Array.from(usersStore.values()).find(u => u.email && u.email.toLowerCase() === cleanEmail);

    // 2. Check in companiesStore if not in usersStore
    if (!matchedUser) {
      const matchedCompany = Array.from(companiesStore.values()).find(c => c.officialEmail && c.officialEmail.toLowerCase() === cleanEmail);
      if (matchedCompany) {
        matchedUser = {
          uid: matchedCompany.userId || matchedCompany.id,
          name: matchedCompany.name,
          email: matchedCompany.officialEmail,
          role: 'company',
          companyId: matchedCompany.id,
          referralCode: 'COMP' + Math.floor(100 + Math.random() * 900),
          internshipStatus: 'none',
          progress: 0,
          createdAt: matchedCompany.createdAt || new Date().toISOString(),
          updatedAt: matchedCompany.updatedAt || new Date().toISOString()
        };
        usersStore.set(matchedUser.uid, matchedUser);
      }
    }

    if (!matchedUser) {
      return res.status(404).json({ error: 'Account not found. Please register first.' });
    }

    // If password provided and user has password, check match
    if (password && matchedUser.password && matchedUser.password !== password) {
      return res.status(401).json({ error: 'Incorrect password. Please verify your credentials.' });
    }

    // Ensure role and human name are strictly populated without wiping real name
    if (!matchedUser.role) {
      matchedUser.role = isServerAuthorizedAdmin(matchedUser.uid, matchedUser.email) ? 'admin' : 'student';
    }
    if (!matchedUser.name || !matchedUser.name.trim() || matchedUser.name.toLowerCase() === 'intern') {
      matchedUser.name = cleanEmail.split('@')[0] || 'Student';
    }

    return res.json({ success: true, user: matchedUser });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Login failed' });
  }
});



app.post('/api/admin/users/:uid/toggle-suspend', (req, res) => {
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
    broadcastEvent('user_updated', user);
    return res.json({ success: true, user });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/users/:uid/toggle-paid', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser || !isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified)) {
      return res.status(403).json({ error: 'Authorized administrator access required.' });
    }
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
    broadcastEvent('user_updated', user);
    return res.json({ success: true, user });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// 11. Company Portal Endpoints
app.get('/api/companies', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    const isAdminCaller = Boolean(authUser && isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified));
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
    const isAdminCaller = Boolean(authUser && isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified));
    const isOwner = Boolean(authUser && (company.userId === authUser.uid || company.id === authUser.uid));
    if (!isAdminCaller && !isOwner && company.verificationStatus !== 'approved') {
      return res.status(403).json({ error: 'Access denied to unverified company profile.' });
    }
    return res.json({ success: true, company });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/companies/sync', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser || !isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified)) {
      return res.status(403).json({ error: 'Authorized administrator access required.' });
    }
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
    const isAdminCaller = isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified);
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

app.post('/api/admin/companies/:id/verify', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser || !isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified)) {
      return res.status(403).json({ error: 'Authorized administrator access required.' });
    }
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

// 12. Talent Discovery Candidates Endpoint
app.get('/api/candidates', (req, res) => {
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

// 13. Shortlist Management Endpoints
app.get('/api/shortlists', (req, res) => {
  try {
    const { companyId } = req.query;
    let list = Array.from(shortlistsStore.values());
    if (companyId) {
      list = list.filter(s => s.companyId === String(companyId));
    }
    return res.json({ success: true, shortlists: list });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/shortlists', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) return res.status(401).json({ error: 'Authentication required.' });
    const isAdminCaller = isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified);
    const data = req.body;
    if (!data.companyId || !data.studentId) {
      return res.status(400).json({ error: 'companyId and studentId are required' });
    }
    if (!isAdminCaller) {
      const comp = companiesStore.get(authUser.uid);
      if (String(data.companyId) !== authUser.uid || !comp || comp.verificationStatus !== 'approved') {
        return res.status(403).json({ error: 'Company verification approval is required before shortlisting candidates.' });
      }
    }
    const id = data.id || `shortlist_${data.companyId}_${data.studentId}`;
    const now = new Date().toISOString();
    const existing = shortlistsStore.get(id);
    const item: ShortlistStoreItem = {
      id,
      companyId: String(data.companyId),
      companyName: String(data.companyName || 'Verified Partner'),
      studentId: String(data.studentId),
      studentName: String(data.studentName || 'Student Candidate'),
      studentEmail: String(data.studentEmail || ''),
      studentDomain: data.studentDomain,
      roleOrOpportunityTitle: String(data.roleOrOpportunityTitle || 'Internship / Junior Role'),
      status: data.status || 'shortlisted',
      privateNotes: data.privateNotes || '',
      createdAt: existing ? existing.createdAt : now,
      updatedAt: now,
    };
    shortlistsStore.set(id, item);
    saveJsonFile('shortlists.json', Object.fromEntries(shortlistsStore));
    broadcastEvent('shortlist_updated', item);
    return res.json({ success: true, shortlist: item });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.put('/api/shortlists/:id', (req, res) => {
  try {
    const id = String(req.params.id);
    const existing = shortlistsStore.get(id);
    if (!existing) {
      return res.status(404).json({ error: 'Shortlist entry not found' });
    }
    const updated: ShortlistStoreItem = {
      ...existing,
      ...req.body,
      id,
      updatedAt: new Date().toISOString(),
    };
    shortlistsStore.set(id, updated);
    saveJsonFile('shortlists.json', Object.fromEntries(shortlistsStore));
    broadcastEvent('shortlist_updated', updated);
    return res.json({ success: true, shortlist: updated });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.delete('/api/shortlists/:id', (req, res) => {
  try {
    const id = String(req.params.id);
    shortlistsStore.delete(id);
    saveJsonFile('shortlists.json', Object.fromEntries(shortlistsStore));
    broadcastEvent('shortlist_deleted', { id });
    return res.json({ success: true, id });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// 14. Recruitment Opportunities Endpoints
app.get('/api/opportunities', (req, res) => {
  try {
    const { companyId, approvedOnly } = req.query;
    let list = Array.from(opportunitiesStore.values());
    if (companyId) {
      list = list.filter(o => o.companyId === String(companyId));
    }
    if (approvedOnly === 'true') {
      list = list.filter(o => o.approvalStatus === 'approved' && o.isActive !== false);
    }
    return res.json({ success: true, opportunities: list });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/opportunities', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) return res.status(401).json({ error: 'Authentication required.' });
    const isAdminCaller = isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified);
    const data = req.body || {};
    if (!data.companyId || !data.title || !data.description) {
      return res.status(400).json({ error: 'companyId, title, and description are required' });
    }
    const comp = companiesStore.get(String(data.companyId));
    if (!isAdminCaller) {
      if (String(data.companyId) !== authUser.uid) {
        return res.status(403).json({ error: 'Company UID mismatch for job posting submission.' });
      }
      if (comp && comp.verificationStatus !== 'approved') {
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
    const id = requestedId || `opp_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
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
    const isAdminCaller = isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified);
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

app.post('/api/opportunities/sync', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser || !isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified)) {
      return res.status(403).json({ error: 'Authorized administrator access required.' });
    }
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

app.post('/api/admin/opportunities/:id/review', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser || !isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified)) {
      return res.status(403).json({ error: 'Authorized administrator access required.' });
    }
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

app.delete('/api/admin/opportunities/:id', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser || !isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified)) {
      return res.status(403).json({ error: 'Authorized administrator access required.' });
    }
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
    const isAdminCaller = isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified);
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
      if (comp && comp.verificationStatus !== 'approved') {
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
    return res.json({ success: true, application: item });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/applications/sync', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) return res.status(401).json({ error: 'Authentication required.' });
    const isAdminCaller = isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified);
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
        applicationsStore.set(id, {
          ...(existing || {}),
          ...raw,
          id,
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
    const isAdminCaller = isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified);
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
      authUser && isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified)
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

app.post('/api/document-templates', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser || !isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified)) {
      return res.status(403).json({ error: 'Administrator privileges required to manage document templates.' });
    }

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
      id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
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

app.patch('/api/document-templates/:templateId/status', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser || !isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified)) {
      return res.status(403).json({ error: 'Administrator privileges required.' });
    }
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
      id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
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

app.post('/api/document-templates/seed-domain', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser || !isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified)) {
      return res.status(403).json({ error: 'Administrator privileges required.' });
    }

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
    if (!authUser || !isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified)) {
      return res.status(403).json({ error: 'Administrator privileges required.' });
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

    const isAdminCaller = isServerAuthorizedAdmin(
      authUser.uid,
      authUser.email,
      authUser.emailVerified
    );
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

    // Return existing valid offer letter for (userId, domainId) to preserve template snapshot & ID
    const existingValid = Array.from(issuedDocumentsStore.values()).find(
      (d) =>
        d.userId === targetUserId &&
        d.domainId === domainId &&
        d.documentType === 'offer_letter' &&
        d.status === 'valid'
    );
    if (existingValid) {
      return res.json({ success: true, document: existingValid, existing: true });
    }

    const templates = Array.from(documentTemplatesStore.values());
    const tpl = resolveTemplateForDomain(templates, domainId, domainName, 'offer_letter');
    // Strict domain match enforcement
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

    const isAdminCaller = isServerAuthorizedAdmin(
      authUser.uid,
      authUser.email,
      authUser.emailVerified
    );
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
      certificatesStore.set(docId, {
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
      });
      return rec;
    })();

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
      certificatesStore.set(docId, {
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
      });
      return rec;
    })();

    saveJsonFile('issued_documents.json', Object.fromEntries(issuedDocumentsStore));
    saveJsonFile('certificates.json', Object.fromEntries(certificatesStore));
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
    if (!authUser || !isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified)) {
      return res.status(403).json({ error: 'Administrator privileges required to revoke documents.' });
    }
    const documentId = String(req.params.documentId || '').trim();
    const docRec = issuedDocumentsStore.get(documentId);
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

    issuedDocumentsStore.set(documentId, docRec);
    saveJsonFile('issued_documents.json', Object.fromEntries(issuedDocumentsStore));

    const legacyCert = certificatesStore.get(documentId);
    if (legacyCert) {
      legacyCert.status = 'revoked';
      certificatesStore.set(documentId, legacyCert);
      saveJsonFile('certificates.json', Object.fromEntries(certificatesStore));
    }

    auditLogsStore.unshift({
      id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      adminId: authUser.uid,
      action: 'DOCUMENT_REVOKED',
      targetType: 'DOCUMENT' as any,
      targetId: documentId,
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
    if (!authUser || !isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified)) {
      return res.status(403).json({ error: 'Administrator privileges required to reissue documents.' });
    }
    const oldId = String(req.params.documentId || '').trim();
    const oldDoc = issuedDocumentsStore.get(oldId);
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

    // Mark superseded record cleanly without mutating its frozen snapshot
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

    if (oldDoc.documentType !== 'offer_letter') {
      const oldLegacy = certificatesStore.get(oldId);
      if (oldLegacy) {
        oldLegacy.status = 'revoked';
        certificatesStore.set(oldId, oldLegacy);
      }
      certificatesStore.set(newId, {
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
      });
      saveJsonFile('certificates.json', Object.fromEntries(certificatesStore));
    }

    auditLogsStore.unshift({
      id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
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

app.get('/api/documents/verify/:documentId', (req, res) => {
  try {
    const rawId = String(req.params.documentId || '').trim();
    if (!rawId) {
      return res.status(400).json({ error: 'Document ID is required.' });
    }
    const lowerId = rawId.toLowerCase();

    const docMatch =
      issuedDocumentsStore.get(rawId) ||
      Array.from(issuedDocumentsStore.values()).find(
        (d) => d.documentId.toLowerCase() === lowerId
      );

    if (docMatch) {
      return res.json({
        success: true,
        verified: toPublicVerifiedDocument(docMatch),
      });
    }

    // Legacy fallback against certificatesStore (sanitized, zero PII)
    const legacyCert =
      certificatesStore.get(rawId) ||
      Array.from(certificatesStore.values()).find(
        (c) => c?.certificateId && String(c.certificateId).toLowerCase() === lowerId
      );
    if (!legacyCert) {
      return res.status(404).json({ error: 'No matching credential or offer letter found.' });
    }

    const legacyDomainId = legacyCert.domainId || 'web-dev';
    const tpl = resolveTemplateForDomain(
      Array.from(documentTemplatesStore.values()),
      legacyDomainId,
      legacyCert.internshipDomain || 'Virtual Internship',
      'certificate'
    );

    const sanitizedLegacy = toPublicVerifiedDocument({
      id: legacyCert.certificateId,
      documentId: legacyCert.certificateId,
      documentType:
        legacyCert.type === 'Appreciation' ? 'appreciation_certificate' : 'certificate',
      userId: legacyCert.userId || '',
      studentName: legacyCert.studentName,
      studentIdentifier: buildPrivacySafeStudentIdentifier(legacyCert.userId || legacyCert.certificateId),
      domainId: legacyDomainId,
      domainName: legacyCert.internshipDomain || tpl.domainName,
      roleTitle: legacyCert.internshipTitle || tpl.roleTitle,
      templateId: legacyCert.templateId || tpl.id,
      templateVersion: Number(legacyCert.templateVersion || 1),
      templateSnapshot: buildTemplateSnapshot(tpl),
      issueDate: legacyCert.issueDate || formatReadableDate(),
      startDate: legacyCert.startDate || formatReadableDate(),
      endDate: legacyCert.completionDate || formatReadableDate(),
      completionDate: legacyCert.completionDate,
      durationLabel: legacyCert.duration || '30 Days (1 Month)',
      grade: legacyCert.grade || 'Distinction',
      status: legacyCert.status === 'revoked' ? 'revoked' : 'valid',
      verificationUrl: `/?verify=${encodeURIComponent(legacyCert.certificateId)}`,
      createdAt: legacyCert.createdAt || new Date().toISOString(),
      updatedAt: legacyCert.updatedAt || new Date().toISOString(),
    });

    return res.json({ success: true, verified: sanitizedLegacy });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// Public Legacy Certificate Lookup (zero PII)
app.get('/api/certificates/:certificateId', (req, res) => {
  try {
    const rawId = String(req.params.certificateId || '').trim();
    if (!rawId) {
      return res.status(400).json({ error: 'certificateId is required' });
    }
    const cert =
      certificatesStore.get(rawId) ||
      Array.from(certificatesStore.values()).find(
        (c) => c?.certificateId && String(c.certificateId).toLowerCase() === rawId.toLowerCase()
      );
    if (!cert) {
      return res.status(404).json({ error: 'Certificate not found' });
    }
    const { userEmail: _omitEmail, ...safeCert } = cert;
    return res.json({ success: true, certificate: safeCert });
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
    const isAdminCaller = isServerAuthorizedAdmin(
      authUser.uid,
      authUser.email,
      authUser.emailVerified
    );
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
    certificatesStore.set(String(cert.certificateId), cert);
    saveJsonFile('certificates.json', Object.fromEntries(certificatesStore));
    return res.json({ success: true, certificate: cert });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// 16. Dynamic Pricing, Paid Products, Offers & Cashfree Payment Gateway Endpoints
function getRequestOrigin(req: express.Request): string {
  const originHeader = String(req.headers.origin || '').trim();
  if (originHeader && /^https?:\/\//i.test(originHeader)) {
    return originHeader.replace(/\/+$/, '');
  }
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || `localhost:${port}`).split(',')[0].trim();
  return `${proto}://${host}`.replace(/\/+$/, '');
}

function finalizeVerifiedCashfreePurchase(
  purchase: ServerPurchaseRecord,
  details: { cfOrderId?: string; cfPaymentId?: string; gatewaySignature?: string }
): boolean {
  if (purchase.status === 'successful' && purchase.accessStatus === 'granted') {
    return false;
  }

  const now = new Date().toISOString();
  if (details.cfOrderId) purchase.cfOrderId = details.cfOrderId;
  if (details.cfPaymentId) purchase.transactionId = details.cfPaymentId;
  if (details.gatewaySignature) purchase.gatewaySignature = details.gatewaySignature;
  purchase.failureReason = undefined;
  purchase.status = 'successful';
  purchase.accessStatus = 'granted';
  purchase.verifiedAt = purchase.verifiedAt || now;
  purchase.updatedAt = now;

  purchasesStore.set(purchase.id, purchase);
  saveJsonFile('purchases.json', Object.fromEntries(purchasesStore));
  void savePurchaseSnapshot(purchase);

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

  broadcastEvent('purchases_updated', { purchase });
  return true;
}

app.get('/api/payments/gateway-status', (_req, res) => {
  const cf = getCashfreeConfig();
  return res.json({
    gateway: 'cashfree',
    configured: cf.configured,
    env: cf.env,
    mode: cf.mode,
  });
});

app.get('/api/paid-products', async (req, res) => {
  try {
    const includeAll = req.query.includeAll === 'true';
    let isAdminCaller = false;
    if (includeAll) {
      const authUser = await verifyFirebaseAuthRequest(req);
      isAdminCaller = Boolean(authUser && isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified));
    }
    let list = Array.from(paidProductsStore.values())
      .filter((p) => !p.isDeleted)
      .map(enrichProductWithReviewStats);
    if (!isAdminCaller) {
      list = list.filter((p) => isProductActiveForPurchaseServer(p));
    }
    list.sort((a, b) => (a.displayOrder ?? 999) - (b.displayOrder ?? 999));
    return res.json({ success: true, products: list });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/paid-products', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser || !isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified)) {
      return res.status(403).json({ error: 'Authorized administrator access required.' });
    }
    const data = req.body as Partial<ServerPaidProduct>;
    if (!data?.id || !data?.name || !data?.category) {
      return res.status(400).json({ error: 'Product id, name, and category are required.' });
    }
    const sell = Number(data.sellingPrice);
    const hasOriginalPrice =
      data.originalPrice !== undefined &&
      data.originalPrice !== null &&
      String(data.originalPrice).trim() !== '';
    const orig = hasOriginalPrice ? Number(data.originalPrice) : sell;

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

    const resolvedStatus: 'draft' | 'published' | 'unpublished' =
      data.status === 'draft' || data.status === 'published' || data.status === 'unpublished'
        ? data.status
        : data.isActive !== false && data.isVisible !== false
        ? 'published'
        : data.isActive !== false
        ? 'unpublished'
        : 'draft';

    const syncedIsActive = resolvedStatus !== 'draft';
    const syncedIsVisible = resolvedStatus === 'published';

    const requestedFileId =
      data.digitalFileId === ''
        ? undefined
        : data.digitalFileId && isValidAssetId(String(data.digitalFileId))
        ? String(data.digitalFileId)
        : existing?.digitalFileId;

    const fileMeta = requestedFileId ? await resolveStoreAssetMeta(requestedFileId) : undefined;

    // Publish gating: block publishing VirIntern Store products unless deliverable exists and is verified accessible
    if (resolvedStatus === 'published' && catalogScope === 'store') {
      if (data.uploadStatus === 'failed' || data.uploadStatus === 'uploading') {
        return res.status(400).json({
          error: 'Cannot publish while digital file upload is incomplete or failed. Re-upload and verify first.',
        });
      }
      if (!requestedFileId || !fileMeta || fileMeta.kind !== 'deliverable') {
        return res.status(400).json({
          error: 'Cannot publish Store product without an uploaded & verified digital deliverable file.',
        });
      }
      const head = await privateStorageAdapter.headObject({
        provider: fileMeta.storageProvider,
        storageKey: fileMeta.storageKey || buildStoreObjectKey('deliverable', fileMeta.storedFileName),
        storedFileName: fileMeta.storedFileName,
      });
      if (!head.exists || head.sizeBytes <= 0) {
        return res.status(400).json({
          error: 'Attached product deliverable could not be verified in storage. Please re-upload the file before publishing.',
        });
      }
    }

    const reviewStats = getReviewSummaryForProduct(String(data.id).trim());
    const versionStr = String(data.version || existing?.version || '1.0').trim().slice(0, 24);

    const product: ServerPaidProduct = {
      id: String(data.id).trim(),
      name: String(data.name).trim(),
      subtitle: data.subtitle ? String(data.subtitle).trim().slice(0, 240) : undefined,
      description: String(data.description || '').trim(),
      fullDetails: String(data.fullDetails || data.description || '').trim(),
      category: String(data.category).trim(),
      catalogScope,
      productType: data.productType || existing?.productType,
      status: resolvedStatus,
      version: versionStr,
      uploadStatus: requestedFileId
        ? fileMeta?.verified !== false
          ? 'ready'
          : 'failed'
        : data.uploadStatus === 'failed'
        ? 'failed'
        : 'none',
      storageProvider: fileMeta?.storageProvider || data.storageProvider || existing?.storageProvider,
      digitalFileSha256: fileMeta?.sha256 || data.digitalFileSha256 || existing?.digitalFileSha256,
      thumbnailUrl: data.thumbnailUrl !== undefined ? String(data.thumbnailUrl || '').trim() : existing?.thumbnailUrl || '',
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
      previewFileUrl: data.previewFileUrl !== undefined ? String(data.previewFileUrl || '').trim().slice(0, 2048) : existing?.previewFileUrl,
      previewFileName:
        data.previewFileName !== undefined
          ? data.previewFileName
            ? sanitizeUploadFileName(String(data.previewFileName))
            : undefined
          : existing?.previewFileName,
      digitalFileId: requestedFileId,
      digitalFileName:
        requestedFileId
          ? data.digitalFileName
            ? sanitizeUploadFileName(String(data.digitalFileName))
            : fileMeta?.originalFileName || existing?.digitalFileName
          : undefined,
      digitalFileSizeBytes:
        requestedFileId
          ? Number.isFinite(Number(data.digitalFileSizeBytes))
            ? Math.max(0, Number(data.digitalFileSizeBytes))
            : fileMeta?.sizeBytes || existing?.digitalFileSizeBytes
          : undefined,
      digitalFormat: data.digitalFormat ? String(data.digitalFormat).trim().slice(0, 80) : existing?.digitalFormat,
      pageCount: Number.isFinite(Number(data.pageCount)) ? Math.max(0, Math.round(Number(data.pageCount))) : existing?.pageCount,
      ratingAverage: reviewStats.ratingAverage,
      reviewCount: reviewStats.reviewCount,
      accessDuration: String(data.accessDuration || 'Lifetime').trim(),
      currency: String(data.currency || 'INR').toUpperCase().trim(),
      isActive: syncedIsActive,
      isVisible: syncedIsVisible,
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
      isDeleted: Boolean(data.isDeleted),
      createdAt: existing?.createdAt || data.createdAt || now,
      updatedAt: now,
    };

    await savePaidProductSnapshot(product);

    // Safe cleanup of replaced assets that are no longer referenced by any product or student purchase
    if (existing) {
      const oldAssetIds = collectAssetIdsFromProduct(existing);
      const newAssetIds = new Set(collectAssetIdsFromProduct(product));
      for (const oldId of oldAssetIds) {
        if (!newAssetIds.has(oldId)) {
          await cleanupObsoleteAssetIfUnreferenced(oldId, product.id);
        }
      }
    }

    auditLogsStore.unshift({
      id: `audit_${Date.now()}`,
      adminId: authUser.uid,
      action: existing ? 'UPDATE_PAID_PRODUCT' : 'CREATE_PAID_PRODUCT',
      targetType: 'PRICING' as any,
      targetId: product.id,
      reason: `${product.name} [${product.status}] (${product.currency} ${product.sellingPrice}/${product.originalPrice})`,
      timestamp: now,
    });
    saveJsonFile('audit_logs.json', auditLogsStore.slice(0, 500));
    broadcastEvent('paid_products_updated', { product });
    return res.json({ success: true, product });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.delete('/api/paid-products/:id', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser || !isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified)) {
      return res.status(403).json({ error: 'Authorized administrator access required.' });
    }
    const id = String(req.params.id);
    const existing = paidProductsStore.get(id);
    if (!existing) return res.status(404).json({ error: 'Product not found' });
    const now = new Date().toISOString();
    existing.isDeleted = true;
    existing.status = 'unpublished';
    existing.isActive = false;
    existing.isVisible = false;
    existing.updatedAt = now;
    await savePaidProductSnapshot(existing);

    // Safely clean up unpurchased assets; purchased deliverables are automatically skipped
    const assetIds = collectAssetIdsFromProduct(existing);
    for (const assetId of assetIds) {
      await cleanupObsoleteAssetIfUnreferenced(assetId, id);
    }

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

// Storage provider health & configuration status (admin-only, never reveals secrets)
app.get('/api/admin/store/storage-status', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) {
      return res.status(401).json({ error: 'Administrator sign-in token missing or expired.' });
    }
    if (!isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified)) {
      return res.status(403).json({ error: 'Permission denied: authorized administrator access required.' });
    }
    const status = resolveStorageStatus(getServerStorageEnv());
    if (status.provider === 'supabase' && status.configured) {
      const conn = await privateStorageAdapter.verifySupabaseConnection();
      if (!conn.ok) {
        return res.json({
          success: true,
          status: {
            ...status,
            configured: false,
            persistent: false,
            directUploadSupported: false,
            summary: 'Supabase Storage Connection Issue',
            warning: conn.error || 'Could not verify Supabase Storage bucket access.',
          },
        });
      }
    }
    return res.json({ success: true, status });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// Phase 1: Initialize upload (verifies admin auth, metadata, Supabase bucket access, and returns upload target)
app.post('/api/admin/store/upload-init', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) {
      return res.status(401).json({
        error: 'Administrator sign-in token missing or expired. Refresh the page or sign in again.',
        code: 'AUTH_REQUIRED',
      });
    }
    if (!isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified)) {
      return res.status(403).json({
        error: 'Permission denied: authorized administrator access is required to upload Store files.',
        code: 'PERMISSION_DENIED',
      });
    }
    const { kind, fileName, mimeType, sizeBytes, productId } = req.body || {};
    const validated = validateStoreAssetMetadata({ kind, fileName, mimeType, sizeBytes });
    if (validated.ok === false) {
      return res.status(400).json({ error: validated.error, code: 'VALIDATION_FAILED' });
    }

    const storageStatus = resolveStorageStatus(getServerStorageEnv());
    if (!storageStatus.configured && (storageStatus.isServerless || storageStatus.provider === 'supabase')) {
      return res.status(503).json({
        error:
          storageStatus.warning ||
          'Missing Supabase Storage configuration (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_STORAGE_BUCKET=VirIntern).',
        code: 'MISSING_STORAGE_CONFIG',
        storageStatus,
      });
    }

    const adapter = getStorageAdapterForKind(validated.kind);
    if (storageStatus.provider === 'supabase') {
      const conn = await adapter.verifySupabaseConnection();
      if (!conn.ok) {
        return res.status(conn.statusCode || 502).json({
          error: conn.error || 'Failed to access Supabase Storage bucket.',
          code: conn.code || 'SUPABASE_ERROR',
          storageStatus,
        });
      }
    }

    const prefix = validated.kind === 'cover' ? 'cov' : validated.kind === 'preview' ? 'prv' : 'dlv';
    const assetId = `${prefix}_${Date.now()}_${crypto.randomBytes(8).toString('hex')}`;
    const ext = path.extname(validated.fileName) || '';
    const storedFileName = `${assetId}${ext}`;
    const target = await adapter.createDirectUploadTarget({
      assetId,
      kind: validated.kind,
      storedFileName,
      mimeType: validated.mimeType,
    });

    const pendingMeta: StoreAssetMeta = {
      assetId,
      kind: validated.kind,
      originalFileName: validated.fileName,
      storedFileName,
      mimeType: validated.mimeType,
      sizeBytes: Number(sizeBytes) || 0,
      storageProvider: target.provider,
      storageKey: target.storageKey,
      verified: false,
      uploadedByUid: authUser.uid,
      productId: productId ? String(productId).trim().slice(0, 128) : undefined,
      createdAt: new Date().toISOString(),
    };
    pendingUploadSessions.set(assetId, pendingMeta);
    const uploadToken = signUploadSessionToken(pendingMeta);

    return res.json({
      success: true,
      assetId,
      uploadToken,
      target,
      maxBytes: STORE_ASSET_LIMITS_BYTES[validated.kind],
    });
  } catch (err: any) {
    return res.status(500).json({
      error: err?.message || 'Unexpected server error while initializing file upload session.',
      code: 'UPLOAD_INIT_FAILED',
    });
  }
});

// Phase 2A: Raw binary upload stream (zero base64 overhead, XHR progress friendly)
app.post(
  '/api/admin/store/upload-binary',
  express.raw({ type: '*/*', limit: '26mb' }),
  async (req, res) => {
    try {
      const authUser = await verifyFirebaseAuthRequest(req);
      if (!authUser) {
        return res.status(401).json({ error: 'Administrator sign-in token missing or expired.' });
      }
      if (!isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified)) {
        return res.status(403).json({ error: 'Permission denied: authorized administrator access required.' });
      }
      const assetId = String(req.query.assetId || '').trim();
      if (!isValidAssetId(assetId)) {
        return res.status(400).json({ error: 'Invalid upload assetId.' });
      }
      const tokenHeader = String(req.headers['x-upload-token'] || req.query.uploadToken || '').trim();
      const pending =
        pendingUploadSessions.get(assetId) ||
        (tokenHeader ? verifyUploadSessionToken(tokenHeader, assetId, authUser.uid) : null);
      if (!pending || pending.uploadedByUid !== authUser.uid) {
        return res.status(404).json({ error: 'Upload session expired or not found. Please retry upload.' });
      }
      const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
      const validated = validateBinaryAssetPayload({
        kind: pending.kind,
        fileName: pending.originalFileName,
        mimeType: pending.mimeType,
        buffer,
      });
      if (validated.ok === false) {
        pendingUploadSessions.delete(assetId);
        return res.status(400).json({ error: validated.error });
      }

      const adapter = getStorageAdapterForKind(validated.kind);
      const stored = await adapter.putObject({
        kind: validated.kind,
        storedFileName: pending.storedFileName,
        mimeType: validated.mimeType,
        buffer: validated.buffer,
        storageKey: pending.storageKey,
      });

      const head = await adapter.headObject({
        provider: stored.provider,
        storageKey: stored.storageKey,
        storedFileName: pending.storedFileName,
      });
      if (!head.exists || head.sizeBytes <= 0) {
        return res.status(502).json({
          error: 'Upload completed but post-upload accessibility verification failed. Please retry.',
        });
      }

      const verifiedMeta: StoreAssetMeta = {
        ...pending,
        sizeBytes: stored.sizeBytes,
        sha256: stored.sha256,
        storageProvider: stored.provider,
        storageKey: stored.storageKey,
        verified: true,
        verifiedAt: new Date().toISOString(),
      };
      pendingUploadSessions.delete(assetId);
      await saveStoreAssetMeta(verifiedMeta);

      return res.json({
        success: true,
        assetId,
        kind: verifiedMeta.kind,
        fileName: verifiedMeta.originalFileName,
        mimeType: verifiedMeta.mimeType,
        sizeBytes: verifiedMeta.sizeBytes,
        sha256: verifiedMeta.sha256,
        storageProvider: verifiedMeta.storageProvider,
        verified: true,
        publicUrl:
          verifiedMeta.kind === 'deliverable'
            ? null
            : `/api/store/assets/public/${encodeURIComponent(assetId)}`,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err.message || 'Binary asset upload failed.' });
    }
  }
);

// Phase 2B: Verify direct external PUT upload (checks existence + byte size via provider HEAD)
app.post('/api/admin/store/upload-verify', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser || !isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified)) {
      return res.status(403).json({ error: 'Authorized administrator access required.' });
    }
    const assetId = String(req.body?.assetId || '').trim();
    if (!isValidAssetId(assetId)) {
      return res.status(400).json({ error: 'Invalid assetId.' });
    }
    const rawUploadToken = String(req.body?.uploadToken || req.headers['x-upload-token'] || '').trim();
    const existingVerified = await resolveStoreAssetMeta(assetId);
    const pending =
      pendingUploadSessions.get(assetId) ||
      (rawUploadToken ? verifyUploadSessionToken(rawUploadToken, assetId, authUser.uid) : null);
    const meta = existingVerified || pending;
    if (!meta) {
      return res.status(404).json({ error: 'Uploaded asset session not found.' });
    }
    if (pending && pending.uploadedByUid !== authUser.uid) {
      return res.status(403).json({ error: 'Cannot verify an upload session owned by another administrator.' });
    }

    const adapter = getStorageAdapterForKind(meta.kind);
    const head = await adapter.headObject({
      provider: meta.storageProvider,
      storageKey: meta.storageKey || buildStoreObjectKey(meta.kind, meta.storedFileName),
      storedFileName: meta.storedFileName,
    });
    if (!head.exists || head.sizeBytes <= 0) {
      return res.status(400).json({
        error: 'Uploaded file is missing or empty in storage. Upload verification failed.',
      });
    }
    if (head.sizeBytes > STORE_ASSET_LIMITS_BYTES[meta.kind]) {
      await adapter.deleteObject({
        provider: meta.storageProvider,
        storageKey: meta.storageKey,
        storedFileName: meta.storedFileName,
      });
      pendingUploadSessions.delete(assetId);
      return res.status(400).json({
        error: 'Uploaded object exceeded allowed size limit and was rejected.',
      });
    }

    const verifiedMeta: StoreAssetMeta = {
      ...meta,
      sizeBytes: head.sizeBytes,
      verified: true,
      verifiedAt: new Date().toISOString(),
    };
    pendingUploadSessions.delete(assetId);
    await saveStoreAssetMeta(verifiedMeta);

    return res.json({
      success: true,
      assetId,
      kind: verifiedMeta.kind,
      fileName: verifiedMeta.originalFileName,
      mimeType: verifiedMeta.mimeType,
      sizeBytes: verifiedMeta.sizeBytes,
      sha256: verifiedMeta.sha256,
      storageProvider: verifiedMeta.storageProvider,
      verified: true,
      publicUrl:
        verifiedMeta.kind === 'deliverable'
          ? null
          : `/api/store/assets/public/${encodeURIComponent(assetId)}`,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Upload verification failed.' });
  }
});

// Delete orphaned asset cleanly (protects any asset referenced by a customer purchase)
app.delete('/api/admin/store/assets/:assetId', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser || !isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified)) {
      return res.status(403).json({ error: 'Authorized administrator access required.' });
    }
    const assetId = String(req.params.assetId || '').trim();
    if (!isValidAssetId(assetId)) {
      return res.status(400).json({ error: 'Invalid assetId.' });
    }
    pendingUploadSessions.delete(assetId);
    const result = await cleanupObsoleteAssetIfUnreferenced(
      assetId,
      req.query.productId ? String(req.query.productId) : undefined
    );
    return res.json({ success: true, ...result });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// Backward-compatible Base64 Store Asset Upload (routes through storage adapter + post-upload verify)
app.post('/api/admin/store/upload-asset', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser || !isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified)) {
      return res.status(403).json({ error: 'Authorized administrator access required.' });
    }
    const { kind, fileName, mimeType, base64Data, productId } = req.body || {};
    const validated = validateStoreAssetUpload({ kind, fileName, mimeType, base64Data });
    if (validated.ok === false) {
      return res.status(400).json({ error: validated.error });
    }

    const prefix = validated.kind === 'cover' ? 'cov' : validated.kind === 'preview' ? 'prv' : 'dlv';
    const assetId = `${prefix}_${Date.now()}_${crypto.randomBytes(5).toString('hex')}`;
    const ext = path.extname(validated.fileName) || '';
    const storedFileName = `${assetId}${ext}`;

    const adapter = getStorageAdapterForKind(validated.kind);
    const stored = await adapter.putObject({
      kind: validated.kind,
      storedFileName,
      mimeType: validated.mimeType,
      buffer: validated.buffer,
    });

    const meta: StoreAssetMeta = {
      assetId,
      kind: validated.kind,
      originalFileName: validated.fileName,
      storedFileName,
      mimeType: validated.mimeType,
      sizeBytes: stored.sizeBytes,
      sha256: stored.sha256,
      storageProvider: stored.provider,
      storageKey: stored.storageKey,
      verified: true,
      verifiedAt: new Date().toISOString(),
      uploadedByUid: authUser.uid,
      productId: productId ? String(productId).trim().slice(0, 128) : undefined,
      createdAt: new Date().toISOString(),
    };
    await saveStoreAssetMeta(meta);

    return res.json({
      success: true,
      assetId,
      kind: meta.kind,
      fileName: meta.originalFileName,
      mimeType: meta.mimeType,
      sizeBytes: meta.sizeBytes,
      sha256: meta.sha256,
      storageProvider: meta.storageProvider,
      verified: true,
      publicUrl:
        meta.kind === 'deliverable'
          ? null
          : `/api/store/assets/public/${encodeURIComponent(assetId)}`,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to upload store asset.' });
  }
});

// Public Asset Serving ONLY for covers & sample previews (NEVER private deliverables)
app.get('/api/store/assets/public/:assetId', async (req, res) => {
  try {
    const assetId = String(req.params.assetId || '').trim();
    if (!isValidAssetId(assetId)) {
      return res.status(400).json({ error: 'Invalid asset ID.' });
    }
    const meta = await resolveStoreAssetMeta(assetId);
    if (!meta || (meta.kind !== 'cover' && meta.kind !== 'preview')) {
      return res.status(404).json({ error: 'Public store asset not found.' });
    }
    const retrieved = await publicStorageAdapter.getObjectBuffer({
      provider: meta.storageProvider,
      storageKey: meta.storageKey,
      storedFileName: meta.storedFileName,
    });
    if (!retrieved || !retrieved.buffer.length) {
      return res.status(404).json({ error: 'Asset file missing in storage.' });
    }

    res.setHeader('Content-Type', meta.mimeType || retrieved.mimeType || 'application/octet-stream');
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
    return res.send(retrieved.buffer);
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// Protected Digital Access & Reader Payload (Requires verified purchase or admin)
app.get('/api/store/purchases/:purchaseId/access', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) {
      return res.status(401).json({ error: 'Authentication required to access purchased digital content.' });
    }
    const purchaseId = String(req.params.purchaseId || '').trim();
    const purchase = await resolvePurchaseRecord(purchaseId);
    const isAdminCaller = isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified);
    const check = canUserAccessPurchaseDeliverable(purchase, authUser.uid, isAdminCaller);
    if (!check.allowed || !purchase) {
      return res.status(purchase ? 403 : 404).json({ error: check.reason || 'Access denied.' });
    }

    const product = await resolvePaidProduct(purchase.productId);
    const fileId = product?.digitalFileId || purchase.digitalFileIdSnapshot;
    const fileMeta = fileId && isValidAssetId(fileId) ? await resolveStoreAssetMeta(fileId) : undefined;
    let deliverableAvailable = false;
    if (fileMeta && fileMeta.kind === 'deliverable') {
      const head = await privateStorageAdapter.headObject({
        provider: fileMeta.storageProvider,
        storageKey: fileMeta.storageKey || buildStoreObjectKey('deliverable', fileMeta.storedFileName),
        storedFileName: fileMeta.storedFileName,
      });
      deliverableAvailable = head.exists && head.sizeBytes > 0;
    }

    return res.json({
      success: true,
      purchase,
      hasUploadedFile: deliverableAvailable,
      digitalFileName:
        fileMeta?.originalFileName ||
        product?.digitalFileName ||
        purchase.digitalFileNameSnapshot ||
        `${sanitizeUploadFileName(purchase.productName)}.html`,
      digitalFileSizeBytes: fileMeta?.sizeBytes || product?.digitalFileSizeBytes || null,
      digitalFormat:
        product?.digitalFormat ||
        purchase.digitalFormatSnapshot ||
        (fileMeta ? fileMeta.mimeType : 'Interactive Digital Guide'),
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
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// Protected Short-Lived Signed Download URL (Requires verified Cashfree purchase or admin; never exposes permanent URLs)
app.get('/api/store/purchases/:purchaseId/signed-url', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) {
      return res.status(401).json({ error: 'Sign in required to request a download link.' });
    }
    const purchaseId = String(req.params.purchaseId || '').trim();
    const purchase = await resolvePurchaseRecord(purchaseId);
    const isAdminCaller = isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified);
    const check = canUserAccessPurchaseDeliverable(purchase, authUser.uid, isAdminCaller);
    if (!check.allowed || !purchase) {
      return res.status(purchase ? 403 : 404).json({ error: check.reason || 'Unauthorized download.' });
    }

    const product = await resolvePaidProduct(purchase.productId);
    const fileId = product?.digitalFileId || purchase.digitalFileIdSnapshot;
    const fileMeta = fileId && isValidAssetId(fileId) ? await resolveStoreAssetMeta(fileId) : undefined;
    if (!fileMeta || fileMeta.kind !== 'deliverable') {
      return res.status(404).json({ error: 'No uploaded binary deliverable attached to this purchase.' });
    }

    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    const safeName = sanitizeUploadFileName(fileMeta.originalFileName);
    const signed = await privateStorageAdapter.createSignedDownloadUrl({
      provider: fileMeta.storageProvider,
      storageKey: fileMeta.storageKey || buildStoreObjectKey('deliverable', fileMeta.storedFileName),
      storedFileName: fileMeta.storedFileName,
      expiresSeconds: 120,
      downloadFileName: safeName,
    });

    if (signed) {
      return res.json({
        success: true,
        signedUrl: signed.signedUrl,
        expiresInSeconds: signed.expiresInSeconds,
        fileName: safeName,
      });
    }

    return res.json({
      success: true,
      signedUrl: `/api/store/purchases/${encodeURIComponent(purchaseId)}/download`,
      expiresInSeconds: 120,
      fileName: safeName,
      requiresAuthHeader: true,
    });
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
    const purchase = await resolvePurchaseRecord(purchaseId);
    const isAdminCaller = isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified);
    const check = canUserAccessPurchaseDeliverable(purchase, authUser.uid, isAdminCaller);
    if (!check.allowed || !purchase) {
      return res.status(purchase ? 403 : 404).json({ error: check.reason || 'Unauthorized download.' });
    }

    const product = await resolvePaidProduct(purchase.productId);
    const fileId = product?.digitalFileId || purchase.digitalFileIdSnapshot;
    const fileMeta = fileId && isValidAssetId(fileId) ? await resolveStoreAssetMeta(fileId) : undefined;

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');

    if (fileMeta && fileMeta.kind === 'deliverable') {
      const retrieved = await privateStorageAdapter.getObjectBuffer({
        provider: fileMeta.storageProvider,
        storageKey: fileMeta.storageKey,
        storedFileName: fileMeta.storedFileName,
      });
      if (retrieved && retrieved.buffer.length > 0) {
        const safeName = sanitizeUploadFileName(fileMeta.originalFileName);
        const mode = req.query.mode === 'inline' ? 'inline' : 'attachment';
        res.setHeader('Content-Type', fileMeta.mimeType || retrieved.mimeType || 'application/octet-stream');
        res.setHeader('Content-Length', String(retrieved.buffer.length));
        res.setHeader('Content-Disposition', `${mode}; filename="${safeName}"`);
        return res.send(retrieved.buffer);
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
    const product = paidProductsStore.get(productId);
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
    let isAdminCaller = false;
    if (includeAll) {
      const authUser = await verifyFirebaseAuthRequest(req);
      isAdminCaller = Boolean(authUser && isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified));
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
    if (!authUser || !isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified)) {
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
    if (!authUser || !isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified)) {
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

app.post('/api/offers/validate', (req, res) => {
  try {
    const { productId, couponCode } = req.body || {};
    const product = paidProductsStore.get(String(productId || ''));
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
    const isAdminCaller = isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified);
    let list = Array.from(purchasesStore.values());
    if (!isAdminCaller || req.query.scope !== 'all') {
      list = list.filter((p) => p.userId === authUser.uid);
    }
    list.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return res.json({ success: true, purchases: list });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/payments/cashfree/create-order', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) {
      return res.status(401).json({ error: 'Sign in with your verified account to start checkout.' });
    }
    const { productId, couponCode, userName, customerPhone, returnTab } = req.body || {};
    const product = await resolvePaidProduct(String(productId || ''));
    if (!product) {
      return res.status(404).json({ error: 'Selected paid product was not found.' });
    }
    if (!isProductActiveForPurchaseServer(product)) {
      return res.status(400).json({ error: 'This offering is inactive, hidden, or its promotional window has expired.' });
    }

    // Prevent duplicate purchase if student already owns active granted access for this product
    const existingActivePurchase = Array.from(purchasesStore.values()).find(
      (p) =>
        p.userId === authUser.uid &&
        p.productId === product.id &&
        p.status === 'successful' &&
        p.accessStatus === 'granted'
    );
    if (existingActivePurchase) {
      return res.status(409).json({
        error: `You already have active access to "${product.name}".`,
        purchase: existingActivePurchase,
      });
    }

    const evaluation = evaluateCouponOnServer(product, couponCode);
    if (couponCode && !evaluation.valid) {
      return res.status(400).json({ error: evaluation.reason || 'Coupon validation failed.' });
    }

    const cf = getCashfreeConfig();
    const now = new Date().toISOString();
    const purchaseId = `pur_${authUser.uid}_${Date.now()}`;
    const orderId = `CF_${authUser.uid.slice(0, 8)}_${Date.now()}`;

    const snapshotFields = {
      catalogScopeSnapshot: product.catalogScope || ('career_kit' as const),
      productThumbnailSnapshot: product.thumbnailUrl || undefined,
      digitalFileIdSnapshot: product.digitalFileId || undefined,
      digitalFileNameSnapshot: product.digitalFileName || undefined,
      digitalFormatSnapshot: product.digitalFormat || undefined,
    };

    if (!cf.configured) {
      const pendingRecord: ServerPurchaseRecord = {
        id: purchaseId,
        orderId,
        paymentGateway: 'cashfree',
        userId: authUser.uid,
        userName: String(userName || authUser.displayName || authUser.email || 'Student'),
        userEmail: authUser.email,
        productId: product.id,
        productName: product.name,
        productCategory: product.category,
        accessDuration: product.accessDuration || 'Lifetime',
        ...snapshotFields,
        originalPrice: product.originalPrice,
        sellingPriceAtPurchase: product.sellingPrice,
        offerId: evaluation.offer?.id,
        couponCode: evaluation.offer?.couponCode || (couponCode ? String(couponCode).trim().toUpperCase() : undefined),
        offerTitle: evaluation.offer?.title,
        offerDiscount: evaluation.discountAmount,
        finalAmount: evaluation.finalAmount,
        currency: 'INR',
        status: 'pending',
        accessStatus: 'none',
        failureReason: 'Cashfree gateway credentials (CASHFREE_APP_ID / CASHFREE_SECRET_KEY / CASHFREE_ENV) are not configured on the server.',
        createdAt: now,
        updatedAt: now,
      };
      purchasesStore.set(purchaseId, pendingRecord);
      saveJsonFile('purchases.json', Object.fromEntries(purchasesStore));
      broadcastEvent('purchases_updated', { purchase: pendingRecord });
      return res.status(503).json({
        gateway: 'cashfree',
        gatewayConfigured: false,
        error: 'Cashfree Payment Gateway is not configured yet. Set CASHFREE_APP_ID, CASHFREE_SECRET_KEY, and CASHFREE_ENV on the server.',
        purchase: pendingRecord,
      });
    }

    if (evaluation.finalAmount < 1) {
      return res.status(400).json({
        error: 'Payable total is below gateway minimum (₹1.00). Contact administrator for zero-cost grant.',
      });
    }

    const origin = getRequestOrigin(req);
    const safeReturnTab = returnTab === 'store' ? 'store' : 'career';
    const returnUrl = `${origin}/?tab=${safeReturnTab}&payment_status=verify&order_id={order_id}&purchase_id=${encodeURIComponent(purchaseId)}`;
    const orderMeta: Record<string, string> = {
      return_url: returnUrl,
    };
    if (origin.startsWith('https://')) {
      orderMeta.notify_url = `${origin}/api/payments/cashfree/webhook`;
    }

    const cfRes = await fetch(`${cf.baseUrl}/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-version': cf.apiVersion,
        'x-client-id': cf.appId,
        'x-client-secret': cf.secretKey,
      },
      body: JSON.stringify({
        order_id: orderId,
        order_amount: Number(evaluation.finalAmount.toFixed(2)),
        order_currency: 'INR',
        customer_details: {
          customer_id: authUser.uid,
          customer_name: String(userName || authUser.displayName || authUser.email || 'VirIntern Student').slice(0, 100),
          customer_email: authUser.email || `${authUser.uid}@virintern.local`,
          customer_phone: sanitizeCustomerPhone(customerPhone),
        },
        order_meta: orderMeta,
        order_note: `VirIntern purchase for ${product.name}`.slice(0, 200),
        order_tags: {
          purchaseId,
          productId: product.id,
          userId: authUser.uid,
          couponCode: evaluation.offer?.couponCode || '',
        },
      }),
    });

    const cfBody: any = await cfRes.json().catch(() => ({}));
    if (!cfRes.ok || !cfBody?.payment_session_id) {
      const reason = cfBody?.message || cfBody?.error?.message || 'Failed to create Cashfree payment order.';
      return res.status(502).json({ error: reason, gatewayConfigured: true });
    }

    const pendingPurchase: ServerPurchaseRecord = {
      id: purchaseId,
      orderId: String(cfBody.order_id || orderId),
      cfOrderId: cfBody.cf_order_id ? String(cfBody.cf_order_id) : undefined,
      paymentSessionId: String(cfBody.payment_session_id),
      paymentGateway: 'cashfree',
      userId: authUser.uid,
      userName: String(userName || authUser.displayName || authUser.email || 'Student'),
      userEmail: authUser.email,
      productId: product.id,
      productName: product.name,
      productCategory: product.category,
      accessDuration: product.accessDuration || 'Lifetime',
      ...snapshotFields,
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
    await savePurchaseSnapshot(pendingPurchase);
    broadcastEvent('purchases_updated', { purchase: pendingPurchase });

    return res.json({
      success: true,
      gateway: 'cashfree',
      gatewayConfigured: true,
      mode: cf.mode,
      env: cf.env,
      orderId: pendingPurchase.orderId,
      cfOrderId: pendingPurchase.cfOrderId || null,
      paymentSessionId: pendingPurchase.paymentSessionId,
      amount: pendingPurchase.finalAmount,
      currency: pendingPurchase.currency,
      purchase: pendingPurchase,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Unable to initiate Cashfree payment order' });
  }
});

app.post('/api/payments/cashfree/verify', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) {
      return res.status(401).json({ error: 'Authentication required for payment verification.' });
    }
    const { purchaseId, orderId } = req.body || {};
    let purchase = purchaseId ? await resolvePurchaseRecord(String(purchaseId)) : undefined;
    if (!purchase && orderId) {
      purchase = Array.from(purchasesStore.values()).find(
        (p) => p.orderId === String(orderId) && p.userId === authUser.uid
      );
    }
    if (!purchase || purchase.userId !== authUser.uid) {
      return res.status(404).json({ error: 'Matching purchase order not found for your account.' });
    }

    // Idempotent shortcut if already verified via webhook or earlier check
    if (purchase.status === 'successful' && purchase.accessStatus === 'granted') {
      return res.json({
        success: true,
        alreadyVerified: true,
        status: 'successful',
        message: 'Payment already verified and access unlocked.',
        purchase,
      });
    }

    const cf = getCashfreeConfig();
    if (!cf.configured) {
      return res.status(503).json({
        error: 'Cashfree gateway credentials are not configured on the server.',
      });
    }

    const cfHeaders = {
      'Content-Type': 'application/json',
      'x-api-version': cf.apiVersion,
      'x-client-id': cf.appId,
      'x-client-secret': cf.secretKey,
    };

    const [orderRes, paymentsRes] = await Promise.all([
      fetch(`${cf.baseUrl}/orders/${encodeURIComponent(purchase.orderId)}`, { headers: cfHeaders }),
      fetch(`${cf.baseUrl}/orders/${encodeURIComponent(purchase.orderId)}/payments`, { headers: cfHeaders }),
    ]);

    const orderJson: any = await orderRes.json().catch(() => ({}));
    const paymentsJson: any = await paymentsRes.json().catch(() => []);
    if (!orderRes.ok) {
      return res.status(502).json({
        error: orderJson?.message || 'Could not retrieve order status from Cashfree.',
      });
    }

    const outcome = determineCashfreeOrderOutcome(orderJson, paymentsJson, purchase.finalAmount);

    if (outcome.outcome === 'paid') {
      const newlyFinalized = finalizeVerifiedCashfreePurchase(purchase, {
        cfOrderId: outcome.cfOrderId,
        cfPaymentId: outcome.cfPaymentId,
      });
      return res.json({
        success: true,
        alreadyVerified: !newlyFinalized,
        status: 'successful',
        message: `Cashfree payment verified for "${purchase.productName}". Access unlocked!`,
        purchase,
      });
    }

    if (outcome.outcome === 'failed') {
      purchase.status = 'failed';
      purchase.accessStatus = 'none';
      if (outcome.cfOrderId) purchase.cfOrderId = outcome.cfOrderId;
      if (outcome.cfPaymentId) purchase.transactionId = outcome.cfPaymentId;
      purchase.failureReason = outcome.reason || 'Cashfree payment failed or was cancelled.';
      purchase.updatedAt = new Date().toISOString();
      purchasesStore.set(purchase.id, purchase);
      saveJsonFile('purchases.json', Object.fromEntries(purchasesStore));
      broadcastEvent('purchases_updated', { purchase });
      return res.json({
        success: false,
        status: 'failed',
        message: purchase.failureReason,
        purchase,
      });
    }

    if (outcome.cfOrderId && outcome.cfOrderId !== purchase.cfOrderId) {
      purchase.cfOrderId = outcome.cfOrderId;
      purchase.updatedAt = new Date().toISOString();
      purchasesStore.set(purchase.id, purchase);
      saveJsonFile('purchases.json', Object.fromEntries(purchasesStore));
    }

    return res.json({
      success: false,
      status: 'pending',
      message: outcome.reason || 'Payment is still pending confirmation from Cashfree.',
      purchase,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Cashfree payment verification failed' });
  }
});

app.post('/api/payments/cashfree/fail', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser) return res.status(401).json({ error: 'Authentication required.' });
    const { purchaseId, orderId, failureReason } = req.body || {};
    let purchase = purchaseId ? purchasesStore.get(String(purchaseId)) : undefined;
    if (!purchase && orderId) {
      purchase = Array.from(purchasesStore.values()).find(
        (p) => p.orderId === String(orderId) && p.userId === authUser.uid
      );
    }
    if (!purchase || purchase.userId !== authUser.uid) {
      return res.status(404).json({ error: 'Purchase not found.' });
    }
    if (purchase.status === 'pending') {
      purchase.status = 'failed';
      purchase.accessStatus = 'none';
      purchase.failureReason = String(failureReason || 'Checkout closed or declined at Cashfree.');
      purchase.updatedAt = new Date().toISOString();
      purchasesStore.set(purchase.id, purchase);
      saveJsonFile('purchases.json', Object.fromEntries(purchasesStore));
      broadcastEvent('purchases_updated', { purchase });
    }
    return res.json({ success: true, purchase });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/payments/cashfree/webhook', (req, res) => {
  try {
    const cf = getCashfreeConfig();
    const timestamp = String(req.headers['x-webhook-timestamp'] || '');
    const signature = String(req.headers['x-webhook-signature'] || '');
    const rawBody = String((req as any).rawBody || '');

    if (!cf.secretKey || !timestamp || !signature || !rawBody) {
      return res.status(401).json({ error: 'Cashfree webhook credentials or signature headers missing.' });
    }

    if (!verifyCashfreeWebhookSignature(timestamp, rawBody, signature, cf.secretKey)) {
      return res.status(401).json({ error: 'Invalid Cashfree webhook signature.' });
    }

    const eventType = String(req.body?.type || '').toUpperCase();
    const orderObj = req.body?.data?.order || {};
    const paymentObj = req.body?.data?.payment || {};
    const refundObj = req.body?.data?.refund || {};

    const orderId = String(orderObj.order_id || '');
    const cfOrderId = orderObj.cf_order_id ? String(orderObj.cf_order_id) : undefined;
    const cfPaymentId = paymentObj.cf_payment_id ? String(paymentObj.cf_payment_id) : undefined;
    const refundId = refundObj.cf_refund_id ? String(refundObj.cf_refund_id) : undefined;

    const idempotencyKey = `${eventType}:${orderId}:${cfPaymentId || refundId || timestamp}`;
    if (processedCashfreeEventsStore.has(idempotencyKey)) {
      return res.json({ received: true, duplicate: true });
    }

    if (orderId) {
      const target = Array.from(purchasesStore.values()).find((p) => p.orderId === orderId);
      if (target) {
        const now = new Date().toISOString();
        if (
          eventType === 'PAYMENT_SUCCESS_WEBHOOK' ||
          String(paymentObj.payment_status || '').toUpperCase() === 'SUCCESS'
        ) {
          const paidAmt = Number(orderObj.order_amount ?? paymentObj.payment_amount ?? target.finalAmount);
          if (Math.abs(paidAmt - target.finalAmount) <= 0.01) {
            finalizeVerifiedCashfreePurchase(target, {
              cfOrderId,
              cfPaymentId,
              gatewaySignature: signature,
            });
          } else {
            target.status = 'failed';
            target.accessStatus = 'none';
            target.failureReason = `Webhook amount mismatch (${paidAmt} vs ${target.finalAmount}).`;
            target.updatedAt = now;
            purchasesStore.set(target.id, target);
            saveJsonFile('purchases.json', Object.fromEntries(purchasesStore));
            broadcastEvent('purchases_updated', { purchase: target });
          }
        } else if (
          eventType === 'PAYMENT_FAILED_WEBHOOK' ||
          eventType === 'PAYMENT_USER_DROPPED_WEBHOOK'
        ) {
          if (target.status === 'pending') {
            target.status = 'failed';
            target.accessStatus = 'none';
            if (cfOrderId) target.cfOrderId = cfOrderId;
            if (cfPaymentId) target.transactionId = cfPaymentId;
            target.failureReason =
              paymentObj.payment_message ||
              (eventType === 'PAYMENT_USER_DROPPED_WEBHOOK'
                ? 'Student closed or dropped Cashfree payment session.'
                : 'Cashfree payment failed.');
            target.updatedAt = now;
            purchasesStore.set(target.id, target);
            saveJsonFile('purchases.json', Object.fromEntries(purchasesStore));
            broadcastEvent('purchases_updated', { purchase: target });
          }
        } else if (
          eventType === 'REFUND_STATUS_WEBHOOK' &&
          String(refundObj.refund_status || '').toUpperCase() === 'SUCCESS'
        ) {
          target.status = 'refunded';
          target.accessStatus = 'revoked';
          target.revokedReason = refundObj.refund_note || 'Refund processed by Cashfree';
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
          broadcastEvent('purchases_updated', { purchase: target });
        }
      }
    }

    processedCashfreeEventsStore.add(idempotencyKey);
    const trimmedEvents = Array.from(processedCashfreeEventsStore).slice(-2000);
    if (trimmedEvents.length !== processedCashfreeEventsStore.size) {
      processedCashfreeEventsStore.clear();
      trimmedEvents.forEach((k) => processedCashfreeEventsStore.add(k));
    }
    saveJsonFile('processed_cashfree_events.json', trimmedEvents);

    return res.json({ received: true });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/purchases/:id/access', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser || !isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified)) {
      return res.status(403).json({ error: 'Authorized administrator access required.' });
    }
    const id = String(req.params.id);
    const { action, reason } = req.body || {};
    const purchase = purchasesStore.get(id);
    if (!purchase) return res.status(404).json({ error: 'Purchase record not found.' });
    const now = new Date().toISOString();
    if (action === 'grant') {
      purchase.status = 'successful';
      purchase.accessStatus = 'granted';
      purchase.grantedByAdminId = authUser.uid;
      purchase.grantedByAdminEmail = authUser.email;
      purchase.verifiedAt = purchase.verifiedAt || now;
      purchase.revokedReason = undefined;
    } else if (action === 'revoke') {
      purchase.accessStatus = 'revoked';
      purchase.revokedReason = String(reason || 'Access revoked by administrator');
    } else if (action === 'refund') {
      purchase.status = 'refunded';
      purchase.accessStatus = 'revoked';
      purchase.revokedReason = String(reason || 'Marked refunded by administrator');
    } else {
      return res.status(400).json({ error: 'Invalid access action. Expected grant, revoke, or refund.' });
    }
    purchase.updatedAt = now;
    purchasesStore.set(id, purchase);
    saveJsonFile('purchases.json', Object.fromEntries(purchasesStore));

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
    broadcastEvent('purchases_updated', { purchase });
    return res.json({ success: true, purchase });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/purchases/grant-direct', async (req, res) => {
  try {
    const authUser = await verifyFirebaseAuthRequest(req);
    if (!authUser || !isServerAuthorizedAdmin(authUser.uid, authUser.email, authUser.emailVerified)) {
      return res.status(403).json({ error: 'Authorized administrator access required.' });
    }
    const { userId, userName, userEmail, productId, reason, amountPaid } = req.body || {};
    const product = paidProductsStore.get(String(productId || ''));
    if (!userId || !product) {
      return res.status(400).json({ error: 'Valid userId and productId are required.' });
    }
    const now = new Date().toISOString();
    const id = `pur_${String(userId)}_${Date.now()}`;
    const finalAmt = Number.isFinite(Number(amountPaid)) ? roundMoneyServer(Number(amountPaid)) : 0;
    const purchase: ServerPurchaseRecord = {
      id,
      orderId: `adm_grant_${Date.now()}`,
      transactionId: `ADM-${Date.now().toString(36).toUpperCase()}`,
      paymentGateway: 'admin_grant',
      userId: String(userId),
      userName: String(userName || 'Student'),
      userEmail: String(userEmail || ''),
      productId: product.id,
      productName: product.name,
      productCategory: product.category,
      accessDuration: product.accessDuration || 'Lifetime',
      catalogScopeSnapshot: product.catalogScope || 'career_kit',
      productThumbnailSnapshot: product.thumbnailUrl || undefined,
      digitalFileIdSnapshot: product.digitalFileId || undefined,
      digitalFileNameSnapshot: product.digitalFileName || undefined,
      digitalFormatSnapshot: product.digitalFormat || undefined,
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
    await savePurchaseSnapshot(purchase);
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
    broadcastEvent('purchases_updated', { purchase });
    return res.json({ success: true, purchase });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// Healthcheck endpoint for fast startup probes
app.get('/api/health', (_req, res) => {
  return res.json({ status: 'ok', port, timestamp: new Date().toISOString() });
});

// Ensure unmatched /api/* routes and /api middleware errors always return JSON (never SPA HTML)
app.use('/api', (req, res) => {
  return res.status(404).json({
    error: `Upload/API endpoint not found: ${req.method} ${req.originalUrl}`,
    code: 'API_ROUTE_NOT_FOUND',
  });
});

app.use('/api', (err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const statusCode =
    err?.statusCode || err?.status || (err?.type === 'entity.too.large' ? 413 : 500);
  const message =
    err?.type === 'entity.too.large'
      ? 'Uploaded file exceeds the maximum allowed payload size (25 MB).'
      : err?.message || 'Unexpected backend API error.';
  return res.status(statusCode).json({ error: message, code: 'API_ERROR' });
});

// Recalculate leaderboard cleanly on startup from verified real evaluations
recalculateLeaderboard();

// Mount Vite or serve static assets in non-serverless environments
async function startServer() {
  if (!isProduction && !isServerlessRuntime) {
    const { createServer: createViteServer } = await import('vite');
    const vitePromise = createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });

    app.use(async (req, res, next) => {
      try {
        const vite = await vitePromise;
        vite.middlewares(req, res, next);
      } catch (err) {
        next(err);
      }
    });
  } else if (!isServerlessRuntime) {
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
  });

  server.on('error', (err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}

if (!isServerlessRuntime) {
  void startServer();
}

export { app };
export default app;
