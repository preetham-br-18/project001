import {
  DomainItem,
  ProjectTask,
  PackageConfig,
  PackageBenefit,
  TaskSubmission,
  InternshipRecord,
  CertificateRecord,
  ReferralRecord,
  AppNotification,
  NotificationType,
  InterviewQuestionItem,
  EmailLog,
  UserProfile,
  EAgreementRecord,
  TaskAssignment,
  AuditLogRecord,
  CapstoneProjectRecord,
  DomainLeaderboardEntry,
  SystemSettings,
  TaskEvaluationRecord,
  LeaderboardRecord,
  CompanyProfile,
  CompanyVerificationStatus,
  ShortlistRecord,
  ShortlistSource,
  ShortlistStatus,
  RecruitmentOpportunity,
  OpportunityApprovalStatus,
  JobApplication,
  JobApplicationStatus,
  CandidateProfileView,
  AdminUserRecord,
  AdminPermission,
  PaidProduct,
  OfferCoupon,
  PurchaseRecord,
  CouponValidationResult,
  MonetizationAnalytics,
  ProductReview,
  ProtectedPurchaseAccessPayload,
  DocumentTemplate,
  DocumentTemplateType,
  IssuedDocumentRecord,
  IssuedDocumentSnapshot,
  PublicVerificationRecord,
  PublicVerifiedDocument
} from '../types';
import {
  buildDefaultTemplateForDomain,
  seedDefaultDocumentTemplates
} from '../utils/domainDocumentThemes';
import {
  buildPrivacySafeStudentIdentifier,
  buildVerificationIdCandidates,
  generateUniqueDocumentId,
  normalizeLegacyDocumentToIssuedRecord,
  normalizeVerificationId,
  resolveTemplateForDomain,
  toPublicVerificationRecord,
  toPublicVerifiedDocument
} from '../utils/documentSecurity';
import {
  PaidProductRulesDiagnostic,
  applyOfferToProduct,
  applyProductStatusFlags,
  computeDiscountPercentage,
  computeMonetizationAnalytics,
  deriveProductStatus,
  diagnosePaidProductForFirestoreRules,
  isProductAvailableForPurchase,
  normalizeProductId,
  normalizeProductVisibilityFlags,
  parsePriceNumber,
  redactPaidProductPayloadForLog,
  roundMoney,
  sanitizePaidProductForFirestore,
  validateOfferDraft,
  validateProductCoverImageUrl,
  validateProductDraft
} from '../utils/pricingUtils';
import {
  parseGoogleDriveProductUrl,
  sanitizeProductSlug,
} from '../utils/googleDriveUtils';
import { findStoreProductBySlugOrId } from '../utils/storeRouting';
import {
  buildDeterministicApplicationId,
  buildDeterministicNotificationId,
  buildDeterministicShortlistId,
  normalizeAndValidateExternalUrl,
  normalizeResumeInput,
  stripPrivateShortlistFields
} from '../utils/urlValidation';

export const FULL_ADMIN_PERMISSIONS: AdminPermission[] = [
  'manage_students',
  'manage_roster',
  'manage_programs',
  'manage_projects',
  'manage_tasks',
  'manage_submissions',
  'manage_evaluations',
  'manage_verification_queue',
  'manage_certificates',
  'manage_leaderboard',
  'manage_settings',
  'manage_companies',
  'manage_pricing',
  'manage_offers',
  'manage_purchases',
  'view_admin_dashboard',
  'view_audit_logs',
];

export function isActiveAdminRecord(record?: AdminUserRecord | null): boolean {
  if (!record) return false;
  const explicitlyInactive =
    record.active === false ||
    record.status === 'inactive' ||
    record.status === 'suspended' ||
    record.status === 'revoked';
  if (explicitlyInactive) return false;
  return record.active === true || record.status === 'active';
}

export const DEFAULT_SETTINGS: SystemSettings = {
  tasksPerLevel: {
    Easy: 5,
    Intermediate: 5,
    Hard: 5,
    Advanced: 5
  },
  passingScore: 70,
  crossStudentBalancing: true,
  msmeEnabled: true,
  msmeRegistrationNumber: 'UDYAM-KR-02-0138268',
  msmeEnterpriseType: 'Micro'
};
import { db, auth, checkFirestoreServiceAvailability, canQueryFirestoreWithAuth } from '../firebase/firebase';
import { ADMIN_UID, ADMIN_UIDS, firebaseConfig, firestoreDatabaseId, isAuthorizedAdmin, isBootstrapAdminEmail } from '../firebase/config';
import {
  collection,
  doc,
  setDoc,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  where,
  orderBy
} from 'firebase/firestore';
import { handleFirestoreError, OperationType } from '../firebase/errorHandling';
import { generateStudentTasks, getStudentTrackIndex } from './domainProjectsService';

export interface FirestorePermissionDiagnosticReport {
  timestamp: string;
  status: 'success' | 'failed';
  projectId: string;
  databaseId: string;
  operationType: OperationType;
  path: string;
  code: string;
  error: string;
  authInfo: {
    userId: string | null;
    email: string | null;
    emailVerified: boolean | null;
    isAnonymous: boolean | null;
    tenantId: string | null;
    signInProvider: string | null;
    allowlistedInSession: boolean;
    matchesHardcodedAdminUid: boolean;
    matchesBootstrapAdminEmail: boolean;
    providerInfo: Array<{ providerId: string; email: string | null }>;
    tokenClaims: {
      admin: unknown;
      super_admin: unknown;
      role: unknown;
      email_verified: unknown;
    };
  };
  payloadKeys?: string[];
  redactedPayload?: Record<string, any>;
  validationDiagnostic?: PaidProductRulesDiagnostic;
  endpointProbe?: {
    databaseId: string;
    httpStatus: number | null;
    outcome: string;
  };
}

export type ClassifiedDbErrorCode =
  | 'permission-denied'
  | 'unauthenticated'
  | 'unavailable'
  | 'deadline-exceeded'
  | 'not-found'
  | 'failed-precondition'
  | 'invalid-argument'
  | 'service-disabled'
  | 'network-error'
  | 'client-timeout'
  | 'already-approved'
  | 'internal-assertion'
  | 'unknown';

export function classifyFirestoreError(err: any): {
  code: ClassifiedDbErrorCode;
  message: string;
} {
  const rawCode = String(err?.code || '').toLowerCase().trim();
  const rawMsg = String(err?.message || err || 'Unknown database error');
  const lowerMsg = rawMsg.toLowerCase();

  if (
    lowerMsg.includes('internal assertion failed') ||
    lowerMsg.includes('unexpected state (id:')
  ) {
    return {
      code: 'internal-assertion',
      message: `Firestore SDK internal state assertion (${rawMsg}). Please refresh and retry.`,
    };
  }
  if (rawCode === 'already-approved') {
    return { code: 'already-approved', message: rawMsg };
  }
  if (
    rawCode === 'service-disabled' ||
    lowerMsg.includes('permission denied on the service') ||
    lowerMsg.includes('cloud firestore api has not been used')
  ) {
    return { code: 'service-disabled', message: rawMsg };
  }
  if (rawCode === 'permission-denied' || rawCode.endsWith('/permission-denied')) {
    return { code: 'permission-denied', message: rawMsg };
  }
  if (rawCode === 'unauthenticated' || rawCode.endsWith('/unauthenticated')) {
    return { code: 'unauthenticated', message: rawMsg };
  }
  if (rawCode === 'deadline-exceeded') {
    return { code: 'deadline-exceeded', message: rawMsg };
  }
  if (rawCode === 'not-found') {
    return { code: 'not-found', message: rawMsg };
  }
  if (rawCode === 'failed-precondition') {
    return { code: 'failed-precondition', message: rawMsg };
  }
  if (rawCode === 'invalid-argument') {
    return { code: 'invalid-argument', message: rawMsg };
  }
  if (rawCode === 'unavailable' || lowerMsg.includes('client is offline')) {
    return { code: 'unavailable', message: rawMsg };
  }
  if (rawCode === 'client-timeout' || lowerMsg === 'timeout' || lowerMsg.includes('client-timeout')) {
    return { code: 'client-timeout', message: rawMsg };
  }
  if (
    lowerMsg.includes('failed to fetch') ||
    lowerMsg.includes('networkerror') ||
    lowerMsg.includes('network request failed') ||
    lowerMsg.includes('auth/network-request-failed') ||
    lowerMsg.includes('fetching auth token failed') ||
    rawCode === 'aborted'
  ) {
    return {
      code: 'network-error',
      message: lowerMsg.includes('auth/network-request-failed') || lowerMsg.includes('fetching auth token failed')
        ? 'Network error while refreshing Firebase authentication token or contacting Cloud Firestore. Please check your internet connection and retry.'
        : rawMsg,
    };
  }
  return { code: 'unknown', message: rawMsg };
}

function logDbDiagnostic(
  level: 'info' | 'warn' | 'error',
  event: 'Query started' | 'Query completed' | 'Write started' | 'Write acknowledged' | 'Error',
  meta: {
    operation: string;
    path: string;
    uid?: string | null;
    errorCode?: string;
    errorMessage?: string;
    extra?: Record<string, any>;
  }
): void {
  const payload = {
    '[DB] Firebase project ID': firebaseConfig.projectId,
    '[DB] Authenticated UID': meta.uid ?? auth?.currentUser?.uid ?? null,
    '[DB] Firestore operation': meta.operation,
    '[DB] Collection/document path': meta.path,
    ...(meta.errorCode ? { '[DB] Firebase error code': meta.errorCode } : {}),
    ...(meta.errorMessage ? { '[DB] Firebase error message': meta.errorMessage } : {}),
    ...(meta.extra || {}),
  };
  console[level](`[DB] ${event}`, payload);
}

function withTimeout<T>(promise: Promise<T>, ms = 6500): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => {
        const timeoutErr = new Error('client-timeout') as Error & { code?: string };
        timeoutErr.code = 'client-timeout';
        reject(timeoutErr);
      }, ms)
    )
  ]);
}

async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  ms = 3000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

// Safeguard Firestore doc creation against undefined arguments that trigger internal ResourcePath.fromString indexOf errors
function safeDoc(collectionName: string, ...segments: (string | undefined | null)[]) {
  if (!collectionName || typeof collectionName !== 'string' || !collectionName.trim()) return null;
  for (const s of segments) {
    if (!s || typeof s !== 'string' || !s.trim()) {
      return null;
    }
  }
  return doc(db, collectionName, ...(segments as string[]));
}

// Remove undefined, null, and non-finite numbers so Firestore rules type checks and serialization never fail
function cleanFirestoreData<T extends Record<string, any>>(obj: T): Partial<T> {
  if (!obj || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) {
    return obj
      .filter((item) => item !== undefined && item !== null && !(typeof item === 'number' && !Number.isFinite(item)))
      .map((item) =>
        item && typeof item === 'object' && !(item instanceof Date) ? cleanFirestoreData(item) : item
      ) as any;
  }
  const clean: any = {};
  for (const key of Object.keys(obj)) {
    const val = obj[key];
    if (val === undefined || val === null) continue;
    if (typeof val === 'number' && !Number.isFinite(val)) continue;
    if (Array.isArray(val)) {
      clean[key] = cleanFirestoreData(val as any);
    } else if (val && typeof val === 'object' && !(val instanceof Date)) {
      clean[key] = cleanFirestoreData(val);
    } else {
      clean[key] = val;
    }
  }
  return clean;
}

// Resilient Domain Matching Helper: Maps domain IDs, slugs, and names seamlessly without generic collisions
export function isSameDomain(domainA?: string, domainB?: string, nameA?: string, nameB?: string): boolean {
  if (!domainA && !domainB && !nameA && !nameB) return true;

  const normalize = (s?: string) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const tokensA = [normalize(domainA), normalize(nameA)].filter(Boolean);
  const tokensB = [normalize(domainB), normalize(nameB)].filter(Boolean);

  if (tokensA.length === 0 && tokensB.length === 0) return true;
  if (tokensA.length === 0 || tokensB.length === 0) return false;

  const domainAliases: Record<string, string[]> = {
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

  const genericStopWords = new Set(['virtualinternship', 'internship', 'tech', 'general', 'default', 'foundation', 'development', 'engineering', 'programming']);

  for (const a of tokensA) {
    if (genericStopWords.has(a)) continue;
    for (const b of tokensB) {
      if (genericStopWords.has(b)) continue;
      if (a === b) return true;
      const aliasesA = domainAliases[a] || [];
      if (aliasesA.includes(b)) return true;
      const aliasesB = domainAliases[b] || [];
      if (aliasesB.includes(a)) return true;
    }
  }

  return false;
}

// Seed Initial Domains (Non-hardcoded in code logic - seeded to DB and editable via Admin)
const DEFAULT_DOMAINS: DomainItem[] = [
  {
    id: 'ai-ml',
    name: 'Artificial Intelligence and Machine Learning',
    slug: 'ai-ml',
    description: 'Build machine learning pipelines, deep neural networks, computer vision models, NLP transformers, and generative AI agents.',
    icon: 'Cpu',
    color: 'from-indigo-600 to-cyan-600',
    isActive: true,
    durationDays: 30,
    tags: ['PyTorch', 'TensorFlow', 'LLMs', 'Neural Nets', 'Scikit-Learn'],
    learningObjectives: ['Supervised & unsupervised learning algorithms', 'Deep learning architectures (CNN/RNN/Transformers)', 'Model evaluation and deployment'],
    prerequisites: ['Python basics', 'Linear algebra', 'Calculus fundamentals'],
    assessmentRubric: 'Data preprocessing (25%), Model accuracy & architecture (35%), Code quality & evaluation (25%), Documentation & deployment (15%)',
    createdAt: new Date().toISOString()
  },
  {
    id: 'web-dev',
    name: 'Web Development',
    slug: 'web-development',
    description: 'Master modern frontend & full-stack development using React, TypeScript, REST APIs, and modern responsive CSS frameworks.',
    icon: 'Globe',
    color: 'from-blue-600 to-indigo-600',
    isActive: true,
    durationDays: 30,
    tags: ['React', 'TypeScript', 'Node.js', 'Tailwind CSS', 'Next.js'],
    learningObjectives: ['Responsive web design principles', 'Modern React state & component architecture', 'REST/GraphQL API consumption & full-stack deployment'],
    prerequisites: ['HTML5', 'CSS3', 'JavaScript ES6+'],
    assessmentRubric: 'UI/UX design & responsiveness (30%), Code architecture & cleanliness (30%), State & API handling (25%), Deployment & testing (15%)',
    createdAt: new Date().toISOString()
  },
  {
    id: 'data-science',
    name: 'Data Science and Data Analytics',
    slug: 'data-science',
    description: 'Harness pandas, NumPy, statistical modeling, data visualization, exploratory data analysis, and predictive modeling on real datasets.',
    icon: 'BarChart2',
    color: 'from-violet-600 to-purple-600',
    isActive: true,
    durationDays: 30,
    tags: ['Pandas', 'NumPy', 'Scikit-Learn', 'Matplotlib', 'SQL'],
    learningObjectives: ['Data cleaning & wrangling pipelines', 'Exploratory data analysis & statistical inference', 'Machine learning modeling & business dashboarding'],
    prerequisites: ['Python syntax', 'Basic statistics', 'Spreadsheet basics'],
    assessmentRubric: 'Data cleaning & integrity (25%), Statistical rigor & analysis (35%), Visualization quality (25%), Actionable insights & reporting (15%)',
    createdAt: new Date().toISOString()
  },
  {
    id: 'cybersecurity',
    name: 'Cybersecurity',
    slug: 'cybersecurity',
    description: 'Understand network security fundamentals, penetration testing, vulnerability assessment, threat intelligence, and digital forensics.',
    icon: 'ShieldCheck',
    color: 'from-slate-700 to-zinc-900',
    isActive: true,
    durationDays: 30,
    tags: ['Ethical Hacking', 'OWASP', 'Wireshark', 'SecOps', 'Cryptography'],
    learningObjectives: ['Threat modeling & vulnerability scanning', 'Network protocol analysis & firewall configuration', 'Incident response & penetration testing methodologies'],
    prerequisites: ['Computer networking fundamentals', 'Linux command line', 'Basic scripting'],
    assessmentRubric: 'Security vulnerability discovery (35%), Exploit mitigation & hardening (35%), Compliance & reporting (20%), Tool utilization (10%)',
    createdAt: new Date().toISOString()
  },
  {
    id: 'app-dev',
    name: 'App Development',
    slug: 'app-development',
    description: 'Build native and cross-platform mobile applications for iOS & Android with React Native, Flutter, and modern mobile tooling.',
    icon: 'Smartphone',
    color: 'from-emerald-600 to-teal-600',
    isActive: true,
    durationDays: 30,
    tags: ['React Native', 'Mobile UI', 'Expo', 'REST APIs', 'Mobile Storage'],
    learningObjectives: ['Cross-platform mobile component design', 'Mobile navigation & persistent offline state', 'Native hardware API integration (Camera, GPS, Storage)'],
    prerequisites: ['JavaScript/TypeScript', 'Basic UI styling', 'Async programming'],
    assessmentRubric: 'Mobile UX & responsiveness (30%), Architecture & state management (30%), API integration & error resilience (25%), Performance & packaging (15%)',
    createdAt: new Date().toISOString()
  },
  {
    id: 'ui-ux',
    name: 'UI/UX Design',
    slug: 'ui-ux-design',
    description: 'Design intuitive digital products, wireframes, high-fidelity prototypes, user research plans, usability tests, and design systems.',
    icon: 'Palette',
    color: 'from-pink-600 to-rose-600',
    isActive: true,
    durationDays: 30,
    tags: ['Figma', 'User Research', 'Design Systems', 'Prototyping', 'Wireframing'],
    learningObjectives: ['User persona creation & journey mapping', 'High-fidelity prototyping in Figma with auto-layout', 'Design token systems and usability testing'],
    prerequisites: ['Design curiosity', 'Basic visual aesthetics', 'Empathy for user workflows'],
    assessmentRubric: 'User research & problem definition (25%), Visual hierarchy & typography (30%), Prototype interactivity & flow (30%), Design system consistency (15%)',
    createdAt: new Date().toISOString()
  },
  {
    id: 'business-analytics',
    name: 'Business Analytics',
    slug: 'business-analytics',
    description: 'Transform organizational datasets into strategic decision-making insights using SQL, Excel modeling, Power BI, and KPI forecasting.',
    icon: 'TrendingUp',
    color: 'from-amber-600 to-yellow-600',
    isActive: true,
    durationDays: 30,
    tags: ['Power BI', 'SQL', 'Financial Modeling', 'Excel Macros', 'KPIs'],
    learningObjectives: ['Business metric derivation and financial modeling', 'Executive dashboard creation in Power BI / Tableau', 'Predictive business forecasting and scenario analysis'],
    prerequisites: ['Spreadsheet proficiency', 'Analytical problem solving'],
    assessmentRubric: 'Metric accuracy & business logic (35%), Dashboard usability & design (30%), Strategic recommendations (25%), Documentation (10%)',
    createdAt: new Date().toISOString()
  },
  {
    id: 'cloud-computing',
    name: 'Cloud Computing',
    slug: 'cloud-computing',
    description: 'Deploy resilient cloud infrastructure with AWS/GCP, Docker containers, Kubernetes clusters, CI/CD pipelines, and serverless functions.',
    icon: 'Cloud',
    color: 'from-sky-600 to-blue-700',
    isActive: true,
    durationDays: 30,
    tags: ['AWS', 'GCP', 'Docker', 'Kubernetes', 'Terraform', 'CI/CD'],
    learningObjectives: ['Cloud architectural patterns & infrastructure as code', 'Containerization with Docker & microservice orchestration', 'Automated CI/CD build and deployment pipelines'],
    prerequisites: ['Linux fundamentals', 'Basic networking', 'Git version control'],
    assessmentRubric: 'Infrastructure design & IaC (35%), Containerization & deployment reliability (30%), Cloud security & cost efficiency (25%), Documentation (10%)',
    createdAt: new Date().toISOString()
  },
  {
    id: 'iot',
    name: 'Internet of Things (IoT)',
    slug: 'internet-of-things',
    description: 'Architect connected device systems, MQTT sensor telemetry, embedded edge firmware, smart automation hubs, and cloud IoT dashboards.',
    icon: 'Wifi',
    color: 'from-teal-600 to-cyan-700',
    isActive: true,
    durationDays: 30,
    tags: ['ESP32', 'Arduino', 'MQTT', 'Node-RED', 'Edge Computing', 'Sensors'],
    learningObjectives: ['Microcontroller firmware development (ESP32/Arduino)', 'Sensor telemetry over MQTT & WebSockets', 'Cloud IoT ingest and rule-based actuator triggering'],
    prerequisites: ['C/C++ or Python basics', 'Basic electronics principles'],
    assessmentRubric: 'Hardware-firmware interfacing (35%), Telemetry protocol implementation (30%), Cloud dashboard integration (25%), Power & edge efficiency (10%)',
    createdAt: new Date().toISOString()
  },
  {
    id: 'digital-marketing',
    name: 'Digital Marketing',
    slug: 'digital-marketing',
    description: 'Execute growth campaigns, search engine optimization (SEO), content strategy, paid ad funnels, performance marketing, and web analytics.',
    icon: 'Megaphone',
    color: 'from-orange-500 to-pink-600',
    isActive: true,
    durationDays: 30,
    tags: ['SEO', 'Google Ads', 'Content Strategy', 'Analytics', 'Conversion Funnels'],
    learningObjectives: ['Comprehensive SEO audits & keyword research strategies', 'Multi-channel acquisition campaign design & A/B testing', 'Marketing analytics, ROAS tracking, and conversion rate optimization'],
    prerequisites: ['Basic digital literacy', 'Analytical and writing skills'],
    assessmentRubric: 'Strategy formulation & audience targeting (30%), Campaign asset quality (25%), Data analytics & optimization logic (30%), Growth proposal (15%)',
    createdAt: new Date().toISOString()
  },
  {
    id: 'software-engineering',
    name: 'Software Engineering',
    slug: 'software-engineering',
    description: 'Master core software engineering principles, design patterns, scalable system design, clean architecture, automated testing, and CI/CD.',
    icon: 'Layers',
    color: 'from-blue-700 to-slate-900',
    isActive: true,
    durationDays: 30,
    tags: ['System Design', 'Design Patterns', 'Unit Testing', 'Clean Architecture', 'Git Flow'],
    learningObjectives: ['Object-oriented design patterns & SOLID principles', 'Distributed system architecture & caching strategies', 'Automated test suites (Unit, Integration, E2E) and code review standards'],
    prerequisites: ['Any programming language proficiency', 'Data structures basics'],
    assessmentRubric: 'Architecture & pattern implementation (35%), Code quality & SOLID compliance (30%), Test suite coverage (25%), Documentation & profiling (10%)',
    createdAt: new Date().toISOString()
  },
  {
    id: 'python-dev',
    name: 'Python Programming',
    slug: 'python-programming',
    description: 'Deep dive into Python scripting, automation, object-oriented software engineering, FastAPI backends, and async concurrency.',
    icon: 'Terminal',
    color: 'from-amber-600 to-orange-600',
    isActive: true,
    durationDays: 30,
    tags: ['Python 3', 'OOP', 'FastAPI', 'Automation', 'Pytest', 'AsyncIO'],
    learningObjectives: ['Advanced Python data models & generator pipelines', 'RESTful API development with FastAPI and Pydantic', 'Automated testing with Pytest and async programming'],
    prerequisites: ['Basic computer science literacy', 'Logical reasoning'],
    assessmentRubric: 'Pythonic code style & typing (30%), API design & functionality (35%), Test coverage & edge cases (25%), Performance & packaging (10%)',
    createdAt: new Date().toISOString()
  },
  {
    id: 'java-dev',
    name: 'Java Programming',
    slug: 'java-development',
    description: 'Learn enterprise software patterns, Spring Boot microservices, multithreading, JPA/Hibernate, and resilient backend design.',
    icon: 'Coffee',
    color: 'from-red-600 to-rose-600',
    isActive: true,
    durationDays: 30,
    tags: ['Java 21', 'Spring Boot', 'Microservices', 'JPA/Hibernate', 'JUnit'],
    learningObjectives: ['Java object-oriented enterprise design patterns', 'Spring Boot REST microservices and JPA persistence', 'Concurrent multithreading and unit testing with JUnit/Mockito'],
    prerequisites: ['Object-oriented programming concepts', 'Basic database knowledge'],
    assessmentRubric: 'Enterprise pattern adherence (35%), Spring Boot implementation (30%), Unit test coverage (20%), Code maintainability (15%)',
    createdAt: new Date().toISOString()
  },
  {
    id: 'database-management',
    name: 'Database Management',
    slug: 'database-management',
    description: 'Master relational schema modeling, indexing optimization, ACID transactions, complex SQL queries, and NoSQL document stores.',
    icon: 'Database',
    color: 'from-emerald-700 to-teal-800',
    isActive: true,
    durationDays: 30,
    tags: ['PostgreSQL', 'MySQL', 'MongoDB', 'Indexing', 'Query Optimization', 'ACID'],
    learningObjectives: ['Relational schema normalization (3NF/BCNF)', 'Query execution plan analysis and index tuning', 'NoSQL aggregation pipelines and distributed transaction isolation'],
    prerequisites: ['Basic SQL familiarity', 'Relational data concepts'],
    assessmentRubric: 'Schema normalization & modeling (35%), Query optimization & execution profiling (35%), Integrity constraints & transaction safety (20%), Documentation (10%)',
    createdAt: new Date().toISOString()
  },
  {
    id: 'blockchain-dev',
    name: 'Blockchain Development',
    slug: 'blockchain-development',
    description: 'Develop decentralized smart contracts, Web3 dApps, tokenomics models, cryptographic proofs, and decentralized security audits.',
    icon: 'Lock',
    color: 'from-purple-700 to-indigo-900',
    isActive: true,
    durationDays: 30,
    tags: ['Solidity', 'Web3.js', 'Ethers.js', 'Smart Contracts', 'Hardhat', 'IPFS'],
    learningObjectives: ['Smart contract development with Solidity & Hardhat', 'Cryptographic hashing, gas optimization, and reentrancy protection', 'Web3 wallet integration and decentralized storage (IPFS)'],
    prerequisites: ['Programming fundamentals', 'Cryptographic basics'],
    assessmentRubric: 'Smart contract security & audit checks (40%), Gas optimization & logic (30%), Frontend dApp integration (20%), Test suite coverage (10%)',
    createdAt: new Date().toISOString()
  },
  {
    id: 'graphic-design',
    name: 'Graphic Design',
    slug: 'graphic-design',
    description: 'Create impactful visual identities, brand typography guidelines, vector illustrations, promotional collateral, and digital asset kits.',
    icon: 'Brush',
    color: 'from-fuchsia-600 to-pink-700',
    isActive: true,
    durationDays: 30,
    tags: ['Photoshop', 'Illustrator', 'Branding', 'Typography', 'Visual Identity'],
    learningObjectives: ['Brand identity systems and logo design guidelines', 'Color theory, print layout preparation, and vector illustrations', 'Digital media asset optimization across social formats'],
    prerequisites: ['Visual arts interest', 'Basic software familiarity'],
    assessmentRubric: 'Creative originality & brand concept (35%), Typography & color harmony (35%), Technical asset execution & formats (20%), Style guide presentation (10%)',
    createdAt: new Date().toISOString()
  },
  {
    id: 'content-creation',
    name: 'Content Creation',
    slug: 'content-creation',
    description: 'Craft compelling technical narratives, video production storyboards, multi-platform publishing strategies, and audience engagement plans.',
    icon: 'Video',
    color: 'from-rose-600 to-red-700',
    isActive: true,
    durationDays: 30,
    tags: ['Storyboarding', 'Video Editing', 'Technical Writing', 'Podcasting', 'Audience Growth'],
    learningObjectives: ['Engaging narrative development & video production workflows', 'Search-optimized technical copywriting and scriptwriting', 'Content distribution calendars and retention analytics'],
    prerequisites: ['Strong communication skills', 'Creative storytelling passion'],
    assessmentRubric: 'Narrative clarity & hook engagement (35%), Production value & editing (30%), Distribution strategy & audience fit (25%), Deliverable polish (10%)',
    createdAt: new Date().toISOString()
  },
  {
    id: 'fintech',
    name: 'Finance and FinTech',
    slug: 'finance-and-fintech',
    description: 'Analyze financial markets, build automated algorithmic trading simulators, fraud detection models, and payment gateway architectures.',
    icon: 'DollarSign',
    color: 'from-emerald-600 to-green-800',
    isActive: true,
    durationDays: 30,
    tags: ['Algorithmic Trading', 'Risk Modeling', 'Payment APIs', 'Fraud Detection', 'Financial Ratios'],
    learningObjectives: ['Quantitative financial modeling & valuation metrics', 'Payment gateway API integrations & PCI compliance basics', 'Algorithmic backtesting and risk assessment models'],
    prerequisites: ['Basic finance concepts', 'Python or spreadsheet modeling'],
    assessmentRubric: 'Financial logic & numerical accuracy (35%), Algorithmic model robustness (35%), Security & compliance standards (20%), Documentation (10%)',
    createdAt: new Date().toISOString()
  },
  {
    id: 'hr-management',
    name: 'Human Resources and Management',
    slug: 'human-resources-and-management',
    description: 'Develop structured talent acquisition pipelines, performance appraisal rubrics, employee engagement frameworks, and HR policy manuals.',
    icon: 'Users',
    color: 'from-blue-600 to-teal-700',
    isActive: true,
    durationDays: 30,
    tags: ['Talent Acquisition', 'HR Analytics', 'Onboarding Frameworks', 'Performance Management'],
    learningObjectives: ['Competency-based recruitment & structured interview design', 'HR metrics tracking (attrition, time-to-hire, eNPS)', 'Organizational culture frameworks and dispute resolution policies'],
    prerequisites: ['Interpersonal skills', 'Organizational interest'],
    assessmentRubric: 'Policy depth & legal compliance (35%), Framework usability & clarity (35%), Metric-driven HR analytics (20%), Presentation quality (10%)',
    createdAt: new Date().toISOString()
  },
  {
    id: 'entrepreneurship',
    name: 'Entrepreneurship and Business Development',
    slug: 'entrepreneurship-and-business-development',
    description: 'Formulate viable business models, Lean Canvas blueprints, pitch decks, competitive go-to-market strategies, and revenue forecasts.',
    icon: 'Briefcase',
    color: 'from-amber-600 to-red-700',
    isActive: true,
    durationDays: 30,
    tags: ['Lean Canvas', 'Go-To-Market', 'Pitch Deck', 'Unit Economics', 'Product-Market Fit'],
    learningObjectives: ['Customer discovery & product-market fit validation', 'Unit economics modeling (CAC, LTV, Burn Rate, Margins)', 'Investor pitch deck creation and go-to-market launch planning'],
    prerequisites: ['Commercial curiosity', 'Entrepreneurial mindset'],
    assessmentRubric: 'Value proposition & market feasibility (35%), Financial model & unit economics (35%), Pitch presentation & strategic clarity (20%), Execution roadmap (10%)',
    createdAt: new Date().toISOString()
  },
  {
    id: 'ece-engineering',
    name: 'Electronics & Communication (ECE)',
    slug: 'electronics-and-communication',
    description: 'Master embedded systems, IoT sensor telemetry, microcontroller programming (ESP32/STM32), digital signal processing (DSP), and hardware-software interfacing.',
    icon: 'Radio',
    color: 'from-cyan-600 to-indigo-700',
    isActive: true,
    durationDays: 30,
    tags: ['Embedded C', 'IoT', 'ESP32', 'VLSI', 'Signal Processing', 'Microcontrollers'],
    learningObjectives: ['Embedded microcontroller firmware architecture', 'Digital signal processing and sensor calibration', 'Hardware-software serial telemetry and edge processing'],
    prerequisites: ['C/C++ basics', 'Circuit analysis fundamentals'],
    assessmentRubric: 'Firmware design & correctness (35%), Hardware interfacing & sensor accuracy (30%), Signal integrity & power efficiency (20%), Documentation (15%)',
    createdAt: new Date().toISOString()
  }
];

// Seed 5 Projects for each domain
function generateDefaultProjects(): ProjectTask[] {
  const tasks: ProjectTask[] = [];
  
  DEFAULT_DOMAINS.forEach(dom => {
    // Task 1: Dedicated Official Onboarding & Verification (Offer Letter + YouTube & LinkedIn Verification)
    tasks.push({
      id: `${dom.id}-task-1`,
      domainId: dom.id,
      taskNumber: 1,
      title: `Task 1: Official Onboarding & Verification (Offer Letter + YouTube & LinkedIn Verification)`,
      objective: `Review and verify your official VirIntern Internship Offer Letter, subscribe and auto-verify on the official YouTube Channel (@virintern), and verify your LinkedIn commencement announcement post.`,
      description: `Welcome to your VirIntern Virtual Internship in ${dom.name}! Complete your enrollment verification by accepting your pre-attached appointment offer letter, joining our official YouTube community, and verifying your LinkedIn announcement.`,
      difficulty: 'Beginner',
      instructions: [
        'Preview and save your Official VirIntern Internship Offer Letter (pre-attached to your student profile).',
        'Confirm active subscriber membership in the official YouTube Community (@virintern) using automated verification.',
        'Share your official offer letter announcement on LinkedIn and verify your post link.',
        'Submit this onboarding milestone to immediately unlock your assigned virtual internship projects.'
      ],
      expectedOutput: 'Verified Offer Letter Acceptance + Confirmed YouTube Channel Subscriber Status + Verified LinkedIn Announcement Post Link.',
      submissionType: 'document_or_link',
      verificationRequirement: 'Pre-Attached Official Offer Letter Verification + Automated YouTube Community Subscribe + Verified LinkedIn Post',
      offerLetterRequired: true,
      offerLetterInstructions: 'Your official VirIntern Internship Offer Letter is pre-attached and ready. Preview or save your copy anytime from the dashboard.',
      offerLetterTemplateUrl: 'https://virintern.com/docs/offer-letter-template.pdf',
      offerLetterTemplateName: 'VirIntern_Official_Offer_Letter_Template.pdf',
      resources: [
        { title: 'Official VirIntern Program Orientation', url: 'https://virintern.com' },
        { title: 'YouTube Community Channel (@virintern)', url: 'https://youtube.com/@virintern?sub_confirmation=1' }
      ],
      isActive: true,
      createdAt: new Date().toISOString()
    });

    // Task 2: Project Development
    tasks.push({
      id: `${dom.id}-task-2`,
      domainId: dom.id,
      taskNumber: 2,
      title: `Task 2: Development - Dynamic Features & Integration`,
      objective: `Build core business logic, interactive workflows, and integrate external data sources or storage.`,
      description: `Advance your ${dom.name} system by building responsive data-driven modules, handling state, and managing error states robustly.`,
      difficulty: 'Intermediate',
      instructions: [
        'Implement dynamic data ingestion, interactive user actions, or algorithmic processing.',
        'Design modular architecture ensuring separation of concerns.',
        'Handle edge cases, loading spinners, and network exceptions gracefully.',
        'Commit progress regularly with descriptive git commit messages.'
      ],
      expectedOutput: 'Interactive project deployed on a public host or repository with demonstration recording/screen link.',
      submissionType: 'all',
      resources: [
        { title: 'Architecture Patterns & API Integration Guide', url: 'https://github.com' },
        { title: 'Best Practices for Clean Code & Structure', url: 'https://github.com' }
      ],
      isActive: true,
      createdAt: new Date().toISOString()
    });

    // Task 3: Advanced Project
    tasks.push({
      id: `${dom.id}-task-3`,
      domainId: dom.id,
      taskNumber: 3,
      title: `Task 3: Advanced - Performance, Optimization & Security`,
      objective: `Harden security controls, optimize run-time throughput, and implement advanced domain features.`,
      description: `Elevate your solution by introducing caching, authentication or data sanitization, schema validation, and benchmark metrics.`,
      difficulty: 'Intermediate',
      instructions: [
        'Profile performance bottlenecks and apply memoization, indexed queries, or asset optimization.',
        'Enforce input sanitization, security headers, and secure credential handling.',
        'Implement automated tests covering critical business paths.',
        'Provide benchmark or test coverage report in repository.'
      ],
      expectedOutput: 'Optimized codebase passing validation tests with comprehensive documentation.',
      submissionType: 'github_and_demo',
      resources: [
        { title: 'Web & System Security Best Practices', url: 'https://owasp.org' },
        { title: 'Performance Profiling Deep-Dive', url: 'https://web.dev' }
      ],
      isActive: true,
      createdAt: new Date().toISOString()
    });

    // Task 4: Final Project
    tasks.push({
      id: `${dom.id}-task-4`,
      domainId: dom.id,
      taskNumber: 4,
      title: `Task 4: Production - CI/CD, Testing & Scalability`,
      objective: `Prepare enterprise-grade continuous deployment, automated workflows, and production telemetry.`,
      description: `Simulate a real engineering team sprint by integrating continuous integration workflows, containerization or bundle optimizations, and production readiness checks.`,
      difficulty: 'Advanced',
      instructions: [
        'Configure automated continuous deployment (GitHub Actions / Cloud Run / Vercel).',
        'Implement end-to-end integration tests and health-check endpoints.',
        'Create professional release notes with version tagging.',
        'Prepare staging and live preview environments.'
      ],
      expectedOutput: 'Live production URL with automated CI/CD pipeline badge in the repository.',
      submissionType: 'all',
      resources: [
        { title: 'Continuous Integration & Delivery Masterclass', url: 'https://github.com/features/actions' },
        { title: 'Production Deployment Checklist', url: 'https://12factor.net' }
      ],
      isActive: true,
      createdAt: new Date().toISOString()
    });

    // Task 5: Capstone Project
    tasks.push({
      id: `${dom.id}-task-5`,
      domainId: dom.id,
      taskNumber: 5,
      title: `Task 5: Capstone - Complete End-to-End Enterprise Solution`,
      objective: `Deliver a complete, polished, portfolio-ready product solving a real industry problem in ${dom.name}.`,
      description: `Synthesize everything you have built into a cohesive, high-impact flagship capstone project. Includes user guide, architecture diagram, live demo, and video walkthrough.`,
      difficulty: 'Advanced',
      instructions: [
        'Architect and execute a comprehensive capstone solution fulfilling all domain project specifications.',
        'Write an in-depth case study detailing problem statement, technical decisions, challenges overcome, and future roadmap.',
        'Deploy the finished application publicly and provide live demo credentials if necessary.',
        'Record a concise 2-3 minute project demonstration or Loom walkthrough.'
      ],
      expectedOutput: 'Fully deployed flagship capstone, public GitHub repository, architecture diagram, and demo link.',
      submissionType: 'all',
      resources: [
        { title: 'How to Build an Outstanding Technical Portfolio Piece', url: 'https://github.com' },
        { title: 'Software Architecture Documentation Standards', url: 'https://c4model.com' }
      ],
      isActive: true,
      createdAt: new Date().toISOString()
    });
  });

  return tasks;
}

// Default ₹99 Package configuration (admin editable!)
const DEFAULT_PACKAGE: PackageConfig = {
  id: 'virintern-completion-package',
  title: 'VirIntern Official Completion Package',
  price: 99,
  originalPrice: 999,
  currency: 'INR',
  description: 'Boost your career with verified credentials, high-impact certificates, interview prep, and industry resume kit.',
  features: [
    'Official Internship Completion Certificate (Digital & High-Res PDF)',
    'Certificate of Appreciation for outstanding project execution',
    'VirIntern Verified Digital Badge with unique verifiable credential ID',
    'Interactive Resume Builder Kit with ATS-friendly templates & copy',
    '1000+ Interview Questions Bank with in-depth answers & explanations across 10 categories',
    'Public Credential Verification URL & QR code for LinkedIn & Recruiters',
    'Lifetime access to resource updates & future career materials'
  ],
  isActive: true,
  updatedAt: new Date().toISOString()
};

// Initial Seed Package Benefits (100% dynamic - Admin can Add, Edit, Delete, Reorder, Toggle, Upload Files)
export const DEFAULT_PACKAGE_BENEFITS: PackageBenefit[] = [
  {
    id: 'benefit_comp_cert',
    title: 'Verified Completion Certificate',
    description: 'ISO-grade digital certificate with verifiable ID, QR code, and public authenticity URL.',
    icon: 'Award',
    isActive: true,
    order: 1,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  },
  {
    id: 'benefit_appr_cert',
    title: 'Letter of Appreciation & Commendation',
    description: 'Issued by VirIntern mentorship board acknowledging distinction and milestone excellence.',
    icon: 'Star',
    isActive: true,
    order: 2,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  },
  {
    id: 'benefit_badge',
    title: 'VirIntern Verified Digital Badge',
    description: 'Shareable badge for LinkedIn profile, GitHub profile README, and portfolio websites.',
    icon: 'ShieldCheck',
    isActive: true,
    order: 3,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  },
  {
    id: 'benefit_resume',
    title: 'ATS Resume Builder & Project Kit',
    description: 'ATS-optimized templates with pre-populated project accomplishments and downloadable export format.',
    icon: 'FileText',
    isActive: true,
    order: 4,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  },
  {
    id: 'benefit_interview',
    title: '1000+ Interview Question & Answer Bank',
    description: 'Curated technical, HR, system design, and coding interview question bank with solutions across 10 categories.',
    icon: 'BookOpen',
    isActive: true,
    order: 5,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  }
];

// 1000+ Interview Questions Curated Sample across all categories
const INTERVIEW_QUESTIONS_SEED: InterviewQuestionItem[] = [
  {
    id: 'hr-1',
    category: 'HR',
    difficulty: 'Easy',
    question: 'Tell me about yourself and your journey into technology.',
    answer: 'Structure your response using the Past-Present-Future framework: Briefly mention your educational background and foundational curiosity (Past), highlight your hands-on internship projects and recent achievements (Present), and connect why this target role aligns with your long-term ambitions (Future).',
    explanation: 'Keep it within 90-120 seconds. Focus on tangible project outcomes and problem-solving passion.'
  },
  {
    id: 'hr-2',
    category: 'HR',
    difficulty: 'Medium',
    question: 'Describe a time when you faced a major technical obstacle in a project. How did you resolve it?',
    answer: 'Use the STAR method (Situation, Task, Action, Result). State the obstacle clearly, explain your systematic debugging or research approach (reading logs, consulting documentation, isolating variables), and showcase the successful resolution along with measurable learning.',
    explanation: 'Interviewers look for resilience, methodical thinking, and continuous learning.'
  },
  {
    id: 'tech-1',
    category: 'Technical',
    difficulty: 'Medium',
    question: 'Explain the difference between synchronous and asynchronous code execution.',
    answer: 'Synchronous execution is blocking: each statement waits for the previous one to complete before executing. Asynchronous execution is non-blocking: long-running tasks (I/O, network requests, timers) execute in the background via event loops or threads, invoking callbacks or resolving promises when done without freezing the main thread.',
    explanation: 'Crucial for high-concurrency systems, UI responsiveness, and backend API throughput.'
  },
  {
    id: 'prog-1',
    category: 'Programming',
    difficulty: 'Medium',
    question: 'What is the Event Loop in JavaScript and how does it manage the Call Stack and Microtask Queue?',
    answer: 'The event loop continuously monitors the Call Stack and Task Queues. When the call stack is empty, it first empties all microtasks (Promise callbacks, queueMicrotask, MutationObserver) before processing the next macrotask (setTimeout, setInterval, I/O events).',
    explanation: 'Promises have higher scheduling priority than setTimeout(..., 0).'
  },
  {
    id: 'web-1',
    category: 'Web Development',
    difficulty: 'Medium',
    question: 'What are the main performance optimization techniques in modern frontend applications?',
    answer: '1. Code splitting & lazy loading via dynamic imports. 2. Image compression and WebP/AVIF formats with responsive srcset. 3. Tree-shaking unused dependencies. 4. Caching strategies using service workers or HTTP cache-control. 5. Minimizing DOM re-renders using virtualized lists and memoization.',
    explanation: 'These directly improve Core Web Vitals like LCP, INP, and CLS.'
  },
  {
    id: 'ai-1',
    category: 'AI/ML',
    difficulty: 'Hard',
    question: 'What is the vanishing gradient problem in deep neural networks and how is it mitigated?',
    answer: 'During backpropagation, gradients are calculated by the chain rule of derivatives. In deep networks using sigmoid or tanh activation functions, gradients become exponentially small as they propagate back, preventing early layers from updating weights. It is mitigated using: 1. ReLU / Leaky ReLU activations, 2. Residual skip connections (ResNet), 3. Batch Normalization, and 4. Xavier/He weight initialization.',
    explanation: 'Skip connections allow gradient highways to flow directly back to shallow layers.'
  },
  {
    id: 'dbms-1',
    category: 'DBMS',
    difficulty: 'Medium',
    question: 'Explain the ACID properties in database transactions.',
    answer: 'Atomicity: All operations in a transaction succeed, or all roll back. Consistency: The database transitions strictly from one valid state to another, obeying all constraints. Isolation: Concurrent transactions do not interfere with one another. Durability: Once committed, data persists permanently even during power outages or system crashes.',
    explanation: 'Vital for financial systems and transactional reliability.'
  },
  {
    id: 'os-1',
    category: 'Operating Systems',
    difficulty: 'Medium',
    question: 'What is the distinction between a Process and a Thread?',
    answer: 'A Process is an executing instance of a program with its own dedicated memory space, file descriptors, and virtual address space. A Thread is the smallest unit of execution within a process; threads in the same process share code, data, and heap memory, but have their own registers and call stack.',
    explanation: 'Context switching between threads is faster than processes due to shared memory spaces.'
  },
  {
    id: 'net-1',
    category: 'Networking',
    difficulty: 'Medium',
    question: 'Explain what happens under the hood when you enter a URL in a browser and press Enter.',
    answer: '1. DNS Lookup: Browser resolves domain to IP via browser cache, OS cache, router cache, and recursive DNS servers. 2. TCP Handshake: 3-way handshake (SYN, SYN-ACK, ACK) establishes connection. 3. TLS Handshake: Negotiates encryption keys for HTTPS. 4. HTTP Request: Browser sends GET request with headers. 5. Server Response: Server processes and returns HTTP status code (200) + HTML payload. 6. Rendering: Browser parses HTML to DOM, CSS to CSSOM, executes JS, and paints the page.',
    explanation: 'A classic full-stack interview question testing holistic architectural knowledge.'
  },
  {
    id: 'ds-1',
    category: 'Data Structures',
    difficulty: 'Medium',
    question: 'Compare Hash Table vs Binary Search Tree (BST) for search operations.',
    answer: 'Hash Table provides O(1) average time complexity for search, insert, and delete using key hashing, but degrades to O(N) in case of worst-case collisions and does not maintain sorted order. A balanced BST (AVL or Red-Black tree) guarantees O(log N) time complexity for search, insert, and delete, and keeps data continuously sorted.',
    explanation: 'Use Hash Table when exact key lookup speed is primary; use BST when range queries or order traversal are required.'
  },
  {
    id: 'apt-1',
    category: 'Aptitude',
    difficulty: 'Easy',
    question: 'A train 150 meters long passes a telegraph post in 12 seconds. What is the speed of the train in km/hr?',
    answer: 'Speed = Distance / Time = 150m / 12s = 12.5 m/s. To convert m/s to km/hr, multiply by 18/5: 12.5 * (18 / 5) = 45 km/hr.',
    explanation: 'Basic quantitative aptitude formula: (m/s * 18/5 = km/hr).'
  },
  {
    id: 'ece-1',
    category: 'ECE & Embedded',
    difficulty: 'Medium',
    question: 'Explain the fundamental differences between a Microprocessor (MPU) and a Microcontroller (MCU).',
    answer: 'An MPU (e.g., Intel Core, ARM Cortex-A) contains only CPU cores and relies on external RAM, ROM, and peripherals via a system bus. It is optimized for high computational throughput and multitasking OSs. An MCU (e.g., STM32, ESP32, ATmega328P) integrates CPU, RAM, Flash memory, timers, ADC, and I/O peripherals onto a single silicon chip, designed for low-power dedicated embedded control tasks.',
    explanation: 'MCUs excel in real-time control, low cost, and low power; MPUs excel in heavy OS computation.'
  },
  {
    id: 'ece-2',
    category: 'ECE & Embedded',
    difficulty: 'Medium',
    question: 'Compare I2C, SPI, and UART communication protocols used in embedded hardware.',
    answer: '1. UART: Asynchronous, point-to-point (2 wires: TX, RX), no clock line, uses agreed baud rates. 2. SPI: Synchronous, master-slave, full-duplex, 4 wires (MOSI, MISO, SCK, CS), high throughput (up to 50+ MHz). 3. I2C: Synchronous, multi-master/multi-slave, half-duplex, 2 wires (SDA, SCL) with open-drain pull-up resistors, addressed bus architecture supporting up to 127 devices.',
    explanation: 'SPI is fastest for display/storage; I2C saves pins for multiple sensor networks; UART connects serial debugging.'
  },
  {
    id: 'ece-3',
    category: 'ECE & Embedded',
    difficulty: 'Hard',
    question: 'What is Setup Time and Hold Time in digital VLSI sequential circuits? What happens if they are violated?',
    answer: 'Setup Time (t_setup) is the minimum duration the data input must remain stable before the active clock edge arrives. Hold Time (t_hold) is the minimum duration the data must remain stable after the active clock edge. If violated, flip-flops enter a metastable state where output voltage oscillates indeterminately between logic 0 and 1, causing unpredictable circuit glitches.',
    explanation: 'Fundamental concept tested across hardware design, FPGA, and ASIC engineering roles.'
  }
];

type SharedFsSubscriber = {
  onNext: (snap: any) => void;
  onError?: (err: any) => void;
};

type SharedFsEntry = {
  key: string;
  subscribers: Set<SharedFsSubscriber>;
  unsubFs: (() => void) | null;
  pendingCleanupTimer: ReturnType<typeof setTimeout> | null;
  starting: boolean;
  lastSnap: any;
  hasLastSnap: boolean;
  generation: number;
};

class DataService {
  private localPrefix = 'virintern_data_';
  private eventBus = new Map<string, Set<(data: any) => void>>();
  private broadcastChannel: BroadcastChannel | null = null;
  private sseSource: EventSource | null = null;
  private sseActive = false;
  private sseConnecting = false;
  private sseUid: string | null = null;
  private sharedFsListeners = new Map<string, SharedFsEntry>();
  private inFlightCompanySaves = new Map<string, Promise<CompanyProfile>>();

  constructor() {
    this.purgeLegacyTestCaches();

    if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
      try {
        this.broadcastChannel = new BroadcastChannel('virintern_realtime_sync');
        this.broadcastChannel.onmessage = (event) => {
          if (event.data && event.data.channel) {
            this.emitLocal(event.data.channel, event.data.payload);
          }
        };
      } catch (e) {
        // BroadcastChannel unavailable
      }
    }

    if (typeof window !== 'undefined') {
      this.ensureLiveEvents();
    }
  }

  private purgeLegacyTestCaches(): void {
    if (typeof window === 'undefined') return;
    try {
      const purgeFlag = 'virintern_cache_purge_v2';
      if (!localStorage.getItem(purgeFlag)) {
        const keysToClear: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (!k) continue;
          if (
            k === `${this.localPrefix}leaderboard` ||
            k === `${this.localPrefix}submissions` ||
            k === `${this.localPrefix}all_users` ||
            k === `${this.localPrefix}evaluations` ||
            k === `${this.localPrefix}all_evaluations` ||
            k === `${this.localPrefix}audit_logs` ||
            k === `${this.localPrefix}talent_candidates` ||
            k.startsWith(`${this.localPrefix}submissions_`) ||
            k.startsWith(`${this.localPrefix}sub_`) ||
            k.startsWith(`${this.localPrefix}submission_`) ||
            k.startsWith(`${this.localPrefix}domain_lb_`)
          ) {
            keysToClear.push(k);
          }
        }
        keysToClear.forEach(k => localStorage.removeItem(k));
        localStorage.setItem(purgeFlag, new Date().toISOString());
      }
    } catch {
      // ignore storage errors
    }
  }

  public ensureLiveEvents(forceReconnect = false): void {
    if (typeof window === 'undefined' || typeof window.EventSource === 'undefined') return;
    const currentUser = auth?.currentUser;
    if (!currentUser) {
      if (this.sseSource) {
        try {
          this.sseSource.close();
        } catch {}
        this.sseSource = null;
        this.sseActive = false;
        this.sseUid = null;
      }
      return;
    }

    if (
      !forceReconnect &&
      this.sseUid === currentUser.uid &&
      (this.sseConnecting || (this.sseSource && this.sseSource.readyState !== EventSource.CLOSED))
    ) {
      return;
    }

    if (this.sseSource) {
      try {
        this.sseSource.close();
      } catch {}
      this.sseSource = null;
      this.sseActive = false;
    }

    this.sseConnecting = true;
    this.sseUid = currentUser.uid;

    currentUser
      .getIdToken()
      .then((token) => {
        if (!token || auth?.currentUser?.uid !== currentUser.uid) {
          this.sseConnecting = false;
          return;
        }
        try {
          const es = new EventSource(`/api/live-events?token=${encodeURIComponent(token)}`);
          this.sseSource = es;
          this.sseActive = true;
          this.sseConnecting = false;
          this.attachSseListeners(es);
        } catch {
          this.sseActive = false;
          this.sseConnecting = false;
        }
      })
      .catch(() => {
        this.sseActive = false;
        this.sseConnecting = false;
      });
  }

  private attachSseListeners(es: EventSource): void {
    try {

      const parsePayload = (evt: MessageEvent) => {
        try {
          return JSON.parse(evt.data);
        } catch {
          return null;
        }
      };

      es.addEventListener('submission_created', (evt) => {
        const payload = parsePayload(evt as MessageEvent);
        if (payload && payload.userId) {
          const norm = this.normalizeSubmission(payload);
          const curAll = this.getLocal<TaskSubmission[]>('submissions', []);
          const nextAll = this.mergeSubmissionsList([norm], curAll);
          this.setLocal('submissions', nextAll);
          this.emitLocal('submissions', nextAll);

          const curUser = this.getLocal<TaskSubmission[]>(`submissions_${norm.userId}`, []);
          const nextUser = this.mergeSubmissionsList([norm], curUser);
          this.setLocal(`submissions_${norm.userId}`, nextUser);
          this.emitLocal(`submissions_${norm.userId}`, nextUser);
        }
        this.emitLocal('submission_created', payload);
        window.dispatchEvent(new CustomEvent('virintern_submission_created', { detail: payload }));
      });

      es.addEventListener('submission_updated', (evt) => {
        const payload = parsePayload(evt as MessageEvent);
        if (payload && payload.userId) {
          const norm = this.normalizeSubmission(payload);
          const curAll = this.getLocal<TaskSubmission[]>('submissions', []);
          const nextAll = this.mergeSubmissionsList([norm], curAll);
          this.setLocal('submissions', nextAll);
          this.emitLocal('submissions', nextAll);

          const curUser = this.getLocal<TaskSubmission[]>(`submissions_${norm.userId}`, []);
          const nextUser = this.mergeSubmissionsList([norm], curUser);
          this.setLocal(`submissions_${norm.userId}`, nextUser);
          this.emitLocal(`submissions_${norm.userId}`, nextUser);
        }
        this.emitLocal('submission_updated', payload);
        window.dispatchEvent(new CustomEvent('virintern_submission_updated', { detail: payload }));
      });

      es.addEventListener('submission_verified', (evt) => {
        const payload = parsePayload(evt as MessageEvent);
        const subPayload = payload?.submission || payload;
        if (subPayload && subPayload.userId) {
          const norm = this.normalizeSubmission(subPayload);
          const curAll = this.getLocal<TaskSubmission[]>('submissions', []);
          const nextAll = this.mergeSubmissionsList([norm], curAll);
          this.setLocal('submissions', nextAll);
          this.emitLocal('submissions', nextAll);
        }
        this.emitLocal('submission_verified', payload);
        this.emitLocal('submission_updated', subPayload);
        window.dispatchEvent(new CustomEvent('virintern_submission_updated', { detail: subPayload }));
        window.dispatchEvent(new CustomEvent('virintern_leaderboard_updated', { detail: payload }));
      });

      // Manual evaluation mode: automated ai_eval_updated SSE listener removed.

      es.addEventListener('leaderboard_updated', (evt) => {
        const payload = parsePayload(evt as MessageEvent);
        if (Array.isArray(payload)) {
          this.setLocal('leaderboard', payload);
        }
        this.emitLocal('leaderboard_updated', payload);
        window.dispatchEvent(new CustomEvent('virintern_leaderboard_updated', { detail: payload }));
      });

      es.addEventListener('internship_updated', (evt) => {
        const payload = parsePayload(evt as MessageEvent);
        if (payload?.userId) {
          this.setLocal(`internship_${payload.userId}`, payload);
          if (payload.domainId) {
            this.setLocal(`internship_${payload.userId}_${payload.domainId}`, payload);
          }
          this.emitLocal(`internship_${payload.userId}`, payload);
        }
        this.emitLocal('internship_updated', payload);
        window.dispatchEvent(new CustomEvent('virintern_internship_updated', { detail: payload }));
      });

      es.addEventListener('user_updated', (evt) => {
        const payload = parsePayload(evt as MessageEvent);
        if (payload?.uid) {
          this.setLocal(`user_${payload.uid}`, payload);
          this.emitLocal(`user_${payload.uid}`, payload);
        }
        this.emitLocal('user_updated', payload);
        window.dispatchEvent(new CustomEvent('virintern_user_updated', { detail: payload }));
      });

      es.addEventListener('company_updated', (evt) => {
        const payload = parsePayload(evt as MessageEvent) as CompanyProfile | null;
        if (payload?.id) {
          this.setLocal(`company_${payload.id}`, payload);
          const curAll = this.getLocal<CompanyProfile[]>('all_companies', []);
          const merged = this.mergeCompaniesList(curAll, [payload]);
          this.setLocal('all_companies', merged);
          this.emitLocal(`company_${payload.id}`, payload);
          this.emitLocal('all_companies', merged);
        }
      });

      es.addEventListener('opportunity_updated', (evt) => {
        const payload = parsePayload(evt as MessageEvent) as RecruitmentOpportunity | null;
        if (payload?.id) {
          const curAll = this.getLocal<RecruitmentOpportunity[]>('all_opportunities', []);
          const mergedAll = this.mergeOpportunitiesList(curAll, [payload]);
          this.setLocal('all_opportunities', mergedAll);
          this.emitLocal('all_opportunities', mergedAll);

          if (payload.companyId) {
            const curComp = this.getLocal<RecruitmentOpportunity[]>(`opps_${payload.companyId}`, []);
            const mergedComp = this.mergeOpportunitiesList(curComp, [payload]);
            this.setLocal(`opps_${payload.companyId}`, mergedComp);
            this.emitLocal(`opps_${payload.companyId}`, mergedComp);
          }

          const approved = mergedAll.filter((o) => o.approvalStatus === 'approved' && o.isActive !== false);
          this.setLocal('approved_opportunities', approved);
          this.emitLocal('approved_opportunities', approved);
        }
      });

      es.addEventListener('opportunity_deleted', (evt) => {
        const payload = parsePayload(evt as MessageEvent) as { id?: string; companyId?: string } | null;
        if (payload?.id) {
          const curAll = this.getLocal<RecruitmentOpportunity[]>('all_opportunities', []).filter(
            (o) => o.id !== payload.id
          );
          this.setLocal('all_opportunities', curAll);
          this.emitLocal('all_opportunities', curAll);

          if (payload.companyId) {
            const curComp = this.getLocal<RecruitmentOpportunity[]>(`opps_${payload.companyId}`, []).filter(
              (o) => o.id !== payload.id
            );
            this.setLocal(`opps_${payload.companyId}`, curComp);
            this.emitLocal(`opps_${payload.companyId}`, curComp);
          }

          const approved = curAll.filter((o) => o.approvalStatus === 'approved' && o.isActive !== false);
          this.setLocal('approved_opportunities', approved);
          this.emitLocal('approved_opportunities', approved);
        }
      });

      es.addEventListener('document_templates_updated', (evt) => {
        const payload = parsePayload(evt as MessageEvent);
        this.emitLocal('document_templates_updated', payload);
      });

      es.addEventListener('issued_documents_updated', (evt) => {
        const payload = parsePayload(evt as MessageEvent);
        this.emitLocal('issued_documents_updated', payload);
      });

      es.addEventListener('application_updated', (evt) => {
        const payload = parsePayload(evt as MessageEvent) as JobApplication | null;
        if (payload?.id) {
          const curAll = this.getLocal<JobApplication[]>('all_applications', []);
          const mergedAll = this.mergeApplicationsList(curAll, [payload]);
          this.setLocal('all_applications', mergedAll);
          this.emitLocal('all_applications', mergedAll);

          if (payload.studentId) {
            const curStu = this.getLocal<JobApplication[]>(`apps_student_${payload.studentId}`, []);
            const mergedStu = this.mergeApplicationsList(curStu, [payload]);
            this.setLocal(`apps_student_${payload.studentId}`, mergedStu);
            this.emitLocal(`apps_student_${payload.studentId}`, mergedStu);
          }
          if (payload.companyId) {
            const curComp = this.getLocal<JobApplication[]>(`apps_company_${payload.companyId}`, []);
            const mergedComp = this.mergeApplicationsList(curComp, [payload]);
            this.setLocal(`apps_company_${payload.companyId}`, mergedComp);
            this.emitLocal(`apps_company_${payload.companyId}`, mergedComp);
          }
        }
      });

      es.addEventListener('shortlist_updated', (evt) => {
        const payload = parsePayload(evt as MessageEvent) as ShortlistRecord | null;
        if (payload?.id) {
          if (payload.companyId) {
            const curComp = this.getLocal<ShortlistRecord[]>(`shortlists_${payload.companyId}`, []);
            const mergedComp = this.mergeShortlistsList(curComp, [payload]);
            this.setLocal(`shortlists_${payload.companyId}`, mergedComp);
            this.emitLocal(`shortlists_${payload.companyId}`, mergedComp);
          }
          if (payload.studentId) {
            const safeStudentItem = stripPrivateShortlistFields(payload);
            const curStu = this.getLocal<ShortlistRecord[]>(`student_shortlists_${payload.studentId}`, []);
            const mergedStu = this.mergeShortlistsList(curStu, [safeStudentItem]);
            this.setLocal(`student_shortlists_${payload.studentId}`, mergedStu);
            this.emitLocal(`student_shortlists_${payload.studentId}`, mergedStu);
          }
        }
      });

      es.addEventListener('shortlist_deleted', (evt) => {
        const payload = parsePayload(evt as MessageEvent) as {
          id?: string;
          companyId?: string;
          studentId?: string;
        } | null;
        if (payload?.id) {
          if (payload.companyId) {
            const filteredComp = this.getLocal<ShortlistRecord[]>(`shortlists_${payload.companyId}`, []).filter(
              (s) => s.id !== payload.id
            );
            this.setLocal(`shortlists_${payload.companyId}`, filteredComp);
            this.emitLocal(`shortlists_${payload.companyId}`, filteredComp);
          }
          if (payload.studentId) {
            const filteredStu = this.getLocal<ShortlistRecord[]>(`student_shortlists_${payload.studentId}`, []).filter(
              (s) => s.id !== payload.id
            );
            this.setLocal(`student_shortlists_${payload.studentId}`, filteredStu);
            this.emitLocal(`student_shortlists_${payload.studentId}`, filteredStu);
          }
        }
      });

      es.addEventListener('notification_created', (evt) => {
        const payload = parsePayload(evt as MessageEvent) as AppNotification | null;
        if (payload?.id && payload?.userId) {
          const cur = this.getLocal<AppNotification[]>(`notifications_${payload.userId}`, []);
          const merged = this.mergeNotificationsList(cur, [payload]);
          this.setLocal(`notifications_${payload.userId}`, merged);
          this.emitLocal(`notifications_${payload.userId}`, merged.filter((n) => !n.isDismissed));
        }
      });

      es.addEventListener('paid_products_updated', () => {
        this.getPaidProducts(true).catch(() => {});
        this.emitLocal('paid_products_refresh', Date.now());
      });

      es.addEventListener('offers_updated', () => {
        this.getOffers(true).catch(() => {});
        this.emitLocal('offers_refresh', Date.now());
      });

      es.addEventListener('purchases_updated', () => {
        this.emitLocal('purchases_refresh', Date.now());
      });

      es.onerror = () => {
        this.sseActive = false;
      };
    } catch {
      this.sseActive = false;
    }
  }

  // Reactive Event Bus
  public emit(channel: string, payload: any): void {
    this.emitLocal(channel, payload);
    if (this.broadcastChannel) {
      try {
        this.broadcastChannel.postMessage({ channel, payload });
      } catch (e) {
        // ignore
      }
    }
  }

  private emitLocal(channel: string, payload: any): void {
    const set = this.eventBus.get(channel);
    if (set) {
      set.forEach(cb => {
        try {
          cb(payload);
        } catch (err) {
          console.error(`Error in event listener for ${channel}:`, err);
        }
      });
    }
  }

  public on(channel: string, callback: (data: any) => void): () => void {
    if (!this.eventBus.has(channel)) {
      this.eventBus.set(channel, new Set());
    }
    const set = this.eventBus.get(channel)!;
    set.add(callback);
    return () => {
      set.delete(callback);
      if (set.size === 0) {
        this.eventBus.delete(channel);
      }
    };
  }

  // Ref-counted shared Firestore listener registry to avoid duplicate Watch targets and StrictMode teardown races
  private disposeAllSharedFirestoreListeners(): void {
    for (const [key, entry] of this.sharedFsListeners.entries()) {
      entry.generation += 1;
      if (entry.pendingCleanupTimer) {
        clearTimeout(entry.pendingCleanupTimer);
        entry.pendingCleanupTimer = null;
      }
      if (entry.unsubFs) {
        try {
          entry.unsubFs();
        } catch {}
        entry.unsubFs = null;
      }
      entry.subscribers.clear();
      entry.hasLastSnap = false;
      entry.lastSnap = null;
      this.sharedFsListeners.delete(key);
    }
  }

  private subscribeSharedFirestore<TSnap = any>(
    key: string,
    createTarget: () => any,
    onNext: (snap: TSnap) => void,
    onError?: (err: any) => void,
    options?: { requireAvailabilityCheck?: boolean }
  ): () => void {
    let entry = this.sharedFsListeners.get(key);
    if (!entry) {
      entry = {
        key,
        subscribers: new Set<SharedFsSubscriber>(),
        unsubFs: null,
        pendingCleanupTimer: null,
        starting: false,
        lastSnap: null,
        hasLastSnap: false,
        generation: 0,
      };
      this.sharedFsListeners.set(key, entry);
    }

    if (entry.pendingCleanupTimer) {
      clearTimeout(entry.pendingCleanupTimer);
      entry.pendingCleanupTimer = null;
    }

    const subscriber: SharedFsSubscriber = { onNext, onError };
    entry.subscribers.add(subscriber);

    let removed = false;

    if (entry.hasLastSnap) {
      Promise.resolve().then(() => {
        if (!removed && entry?.subscribers.has(subscriber)) {
          try {
            subscriber.onNext(entry.lastSnap);
          } catch {}
        }
      });
    }

    if (!entry.unsubFs && !entry.starting) {
      entry.starting = true;
      const startGen = entry.generation;

      (async () => {
        try {
          const authReady = await canQueryFirestoreWithAuth();
          if (!authReady) return;
          if (options?.requireAvailabilityCheck) {
            const availability = await checkFirestoreServiceAvailability();
            if (!availability.available) return;
          }

          if (
            this.sharedFsListeners.get(key) !== entry ||
            entry.generation !== startGen ||
            entry.subscribers.size === 0 ||
            entry.unsubFs
          ) {
            return;
          }

          const target = createTarget();
          if (!target) return;

          const handleSnapshot = (snap: any) => {
            if (this.sharedFsListeners.get(key) !== entry || entry.generation !== startGen) {
              return;
            }
            entry.lastSnap = snap;
            entry.hasLastSnap = true;
            for (const sub of Array.from(entry.subscribers)) {
              try {
                sub.onNext(snap);
              } catch (cbErr) {
                console.warn(`[FS] Listener callback warning (${key}):`, cbErr);
              }
            }
          };

          const handleError = (err: any) => {
            if (this.sharedFsListeners.get(key) !== entry || entry.generation !== startGen) {
              return;
            }
            for (const sub of Array.from(entry.subscribers)) {
              try {
                sub.onError?.(err);
              } catch {}
            }
          };

          entry.unsubFs = onSnapshot(target, handleSnapshot, handleError);
        } catch (err) {
          for (const sub of Array.from(entry.subscribers)) {
            try {
              sub.onError?.(err);
            } catch {}
          }
        } finally {
          if (this.sharedFsListeners.get(key) === entry) {
            entry.starting = false;
            if (entry.subscribers.size === 0 && !entry.unsubFs && !entry.pendingCleanupTimer) {
              this.sharedFsListeners.delete(key);
            }
          }
        }
      })();
    }

    return () => {
      if (removed) return;
      removed = true;
      const currentEntry = this.sharedFsListeners.get(key);
      if (!currentEntry) return;
      currentEntry.subscribers.delete(subscriber);

      if (currentEntry.subscribers.size === 0 && !currentEntry.pendingCleanupTimer) {
        const cleanupGen = currentEntry.generation;
        currentEntry.pendingCleanupTimer = setTimeout(() => {
          const latest = this.sharedFsListeners.get(key);
          if (!latest || latest !== currentEntry || latest.generation !== cleanupGen) return;
          latest.pendingCleanupTimer = null;
          if (latest.subscribers.size > 0) return;

          latest.generation += 1;
          if (latest.unsubFs) {
            try {
              latest.unsubFs();
            } catch {}
            latest.unsubFs = null;
          }
          latest.hasLastSnap = false;
          latest.lastSnap = null;
          this.sharedFsListeners.delete(key);
        }, 150);
      }
    };
  }

  // In-memory persistent cache to guarantee zero data loss and prevent localStorage quota drops
  private memoryStore = new Map<string, any>();
  private verifiedAdminUids = new Set<string>();
  private inFlightOfferRequests = new Map<string, Promise<IssuedDocumentRecord>>();
  private inFlightCertRequests = new Map<
    string,
    Promise<{ completion: CertificateRecord; appreciation: CertificateRecord }>
  >();

  public setVerifiedAdminUid(uid?: string | null, verified = true): void {
    const cleanUid = typeof uid === 'string' ? uid.trim() : '';
    if (!cleanUid) return;
    if (verified) {
      this.verifiedAdminUids.add(cleanUid);
    } else {
      this.verifiedAdminUids.delete(cleanUid);
    }
  }

  private isCallerAdmin(
    uid?: string | null,
    email?: string | null,
    emailVerified?: boolean | null
  ): boolean {
    const effectiveVerified =
      emailVerified !== undefined && emailVerified !== null
        ? Boolean(emailVerified)
        : Boolean(auth?.currentUser?.uid && uid === auth.currentUser.uid && auth.currentUser.emailVerified);
    if (isAuthorizedAdmin(uid, email, effectiveVerified)) return true;
    return Boolean(uid && this.verifiedAdminUids.has(uid));
  }

  private lastFirestoreDiagnostic: FirestorePermissionDiagnosticReport | null = null;

  public getLastFirestoreDiagnostic(): FirestorePermissionDiagnosticReport | null {
    return this.lastFirestoreDiagnostic;
  }

  private async collectAuthTokenDiagnostic(): Promise<{
    signInProvider: string | null;
    tokenClaims: {
      admin: unknown;
      super_admin: unknown;
      role: unknown;
      email_verified: unknown;
    };
  }> {
    const current = auth?.currentUser;
    if (!current) {
      return {
        signInProvider: null,
        tokenClaims: {
          admin: null,
          super_admin: null,
          role: null,
          email_verified: null,
        },
      };
    }
    try {
      const tokenResult = await withTimeout(current.getIdTokenResult(false), 4000);
      const claims = tokenResult?.claims || {};
      return {
        signInProvider: tokenResult?.signInProvider || current.providerData?.[0]?.providerId || null,
        tokenClaims: {
          admin: claims.admin ?? null,
          super_admin: claims.super_admin ?? null,
          role: claims.role ?? null,
          email_verified: claims.email_verified ?? null,
        },
      };
    } catch {
      return {
        signInProvider: current.providerData?.[0]?.providerId || null,
        tokenClaims: {
          admin: 'unavailable',
          super_admin: 'unavailable',
          role: 'unavailable',
          email_verified: 'unavailable',
        },
      };
    }
  }

  private logFirestorePermissionDiagnostic(
    operationType: OperationType,
    path: string,
    err: unknown,
    extraContext?: {
      payloadKeys?: string[];
      redactedPayload?: Record<string, any>;
      validationDiagnostic?: PaidProductRulesDiagnostic;
      signInProvider?: string | null;
      tokenClaims?: {
        admin: unknown;
        super_admin: unknown;
        role: unknown;
        email_verified: unknown;
      };
      endpointProbe?: {
        databaseId: string;
        httpStatus: number | null;
        outcome: string;
      };
    }
  ): string {
    const current = auth?.currentUser;
    const uid = current?.uid || null;
    const email = current?.email || null;
    const emailVerified = current?.emailVerified ?? null;
    const databaseId = firestoreDatabaseId || '(default)';
    const errorCode = String((err as any)?.code || 'unknown');
    const errorMessage = err instanceof Error ? err.message : String(err);
    const providerIds = current?.providerData?.map((p) => p.providerId).filter(Boolean) || [];
    const signInProvider = extraContext?.signInProvider ?? providerIds[0] ?? null;
    const tokenClaims = extraContext?.tokenClaims ?? {
      admin: null,
      super_admin: null,
      role: null,
      email_verified: null,
    };

    const report: FirestorePermissionDiagnosticReport = {
      timestamp: new Date().toISOString(),
      status: errorCode === 'none' ? 'success' : 'failed',
      projectId: firebaseConfig.projectId,
      databaseId,
      operationType,
      path,
      code: errorCode,
      error: errorMessage,
      authInfo: {
        userId: uid,
        email,
        emailVerified,
        isAnonymous: current?.isAnonymous ?? null,
        tenantId: current?.tenantId ?? null,
        signInProvider,
        allowlistedInSession: Boolean(uid && this.verifiedAdminUids.has(uid)),
        matchesHardcodedAdminUid: Boolean(uid && ADMIN_UIDS.includes(uid as (typeof ADMIN_UIDS)[number])),
        matchesBootstrapAdminEmail: Boolean(email && isBootstrapAdminEmail(email)),
        providerInfo:
          current?.providerData?.map((provider) => ({
            providerId: provider.providerId,
            email: provider.email,
          })) || [],
        tokenClaims,
      },
      ...(extraContext?.payloadKeys ? { payloadKeys: extraContext.payloadKeys } : {}),
      ...(extraContext?.redactedPayload ? { redactedPayload: extraContext.redactedPayload } : {}),
      ...(extraContext?.validationDiagnostic ? { validationDiagnostic: extraContext.validationDiagnostic } : {}),
      ...(extraContext?.endpointProbe ? { endpointProbe: extraContext.endpointProbe } : {}),
    };

    this.lastFirestoreDiagnostic = report;
    console.error('[Firestore Permission Diagnostic]', JSON.stringify(report, null, 2));

    const firstFail = extraContext?.validationDiagnostic?.firstFailure;
    const failHint = firstFail
      ? ` First failing client check: ${firstFail.field} (${firstFail.reason}).`
      : '';
    return `Firestore ${operationType} failed on ${path} [${errorCode}]: ${errorMessage} (project: ${firebaseConfig.projectId}, database: ${databaseId}, uid: ${uid || 'unauthenticated'}, provider: ${signInProvider || 'none'}, emailVerified: ${String(emailVerified)}, claims.admin: ${String(tokenClaims.admin)}, claims.super_admin: ${String(tokenClaims.super_admin)}, claims.role: ${String(tokenClaims.role)}).${failHint}`;
  }

  private async refreshAdminAuthAndBackfillBootstrap(): Promise<void> {
    const current = auth?.currentUser;
    if (!current) return;
    await current.getIdToken(true).catch(() => {});
    const isBootstrap = isAuthorizedAdmin(current.uid, current.email, Boolean(current.emailVerified));
    if (isBootstrap) {
      const now = new Date().toISOString();
      const bootstrapRecord: AdminUserRecord = {
        uid: current.uid,
        email: current.email || 'preethamirl@gmail.com',
        name: current.displayName || 'VirIntern Administrator',
        role: 'super_admin',
        status: 'active',
        active: true,
        permissions: FULL_ADMIN_PERMISSIONS,
        grantedBy: current.uid,
        createdAt: now,
        updatedAt: now,
      };
      await withTimeout(
        setDoc(doc(db, 'adminUsers', current.uid), cleanFirestoreData(bootstrapRecord), { merge: true }),
        4000
      ).catch(() => {});
      this.setVerifiedAdminUid(current.uid, true);
    } else {
      await this.getAdminUserRecordWithStatus(current.uid).catch(() => {});
    }
  }

  public clearSession(): void {
    if (this.sseSource) {
      try {
        this.sseSource.close();
      } catch {}
      this.sseSource = null;
    }
    this.sseActive = false;
    this.sseConnecting = false;
    this.sseUid = null;
    this.disposeAllSharedFirestoreListeners();
    this.verifiedAdminUids.clear();
    // Clear user-specific keys in memory AND localStorage while preserving global catalog/config
    const preservePrefixes = [
      'domains',
      'projects',
      'package',
      'package_benefits',
      'system_settings',
      'paid_products',
      'offers',
      'document_templates',
      'leaderboard',
    ];
    for (const key of Array.from(this.memoryStore.keys())) {
      if (!preservePrefixes.some((p) => key.startsWith(p))) {
        this.memoryStore.delete(key);
      }
    }
    if (typeof window !== 'undefined') {
      try {
        localStorage.removeItem('virintern_cached_internship');
        for (let i = localStorage.length - 1; i >= 0; i--) {
          const fullKey = localStorage.key(i);
          if (!fullKey || !fullKey.startsWith(this.localPrefix)) continue;
          const shortKey = fullKey.slice(this.localPrefix.length);
          if (!preservePrefixes.some((p) => shortKey.startsWith(p))) {
            localStorage.removeItem(fullKey);
          }
        }
      } catch {}
    }
  }

  // Generic local fallback helpers with in-memory caching & quota protection
  private getLocal<T>(key: string, fallback: T): T {
    if (this.memoryStore.has(key)) {
      return this.memoryStore.get(key) as T;
    }
    try {
      const data = typeof window !== 'undefined' ? localStorage.getItem(this.localPrefix + key) : null;
      if (data) {
        const parsed = JSON.parse(data);
        this.memoryStore.set(key, parsed);
        return parsed;
      }
      return fallback;
    } catch {
      return fallback;
    }
  }

  private setLocal<T>(key: string, val: T): void {
    this.memoryStore.set(key, val);
    try {
      if (typeof window !== 'undefined') {
        localStorage.setItem(this.localPrefix + key, JSON.stringify(val));
      }
    } catch {
      // LocalStorage QuotaExceededError fallback:
      // Strip oversized base64 screenshots only from localStorage while keeping full media in memoryStore & server
      try {
        if (typeof window !== 'undefined' && Array.isArray(val)) {
          const sanitized = (val as any[]).map(item => {
            if (item && item.youtubeScreenshotUrl && item.youtubeScreenshotUrl.length > 500) {
              return { ...item, youtubeScreenshotUrl: '', youtubeScreenshotStoredOnServer: true };
            }
            return item;
          });
          localStorage.setItem(this.localPrefix + key, JSON.stringify(sanitized));
        }
      } catch {
        // memoryStore retains all data
      }
    }
  }

  // Initialize all base collections
  public async initializeDatabase(): Promise<void> {
    const existingDomains = this.getLocal<DomainItem[]>('domains', []);
    if (!existingDomains.length) {
      this.setLocal('domains', DEFAULT_DOMAINS);
    } else {
      let modified = false;
      DEFAULT_DOMAINS.forEach((defDom) => {
        if (!existingDomains.some((d) => d.id === defDom.id)) {
          existingDomains.push(defDom);
          modified = true;
        }
      });
      if (modified) {
        this.setLocal('domains', existingDomains);
        this.emit('domains', existingDomains);
      }
    }

    const existingProjects = this.getLocal<ProjectTask[]>('projects', []);
    if (!existingProjects.length) {
      this.setLocal('projects', generateDefaultProjects());
    } else {
      const defaultProjs = generateDefaultProjects();
      let projModified = false;
      defaultProjs.forEach((defProj) => {
        if (!existingProjects.some((p) => p.id === defProj.id)) {
          existingProjects.push(defProj);
          projModified = true;
        }
      });
      if (projModified) {
        this.setLocal('projects', existingProjects);
        this.emit('projects', existingProjects);
      }
    }

    const existingPkg = this.getLocal<PackageConfig | null>('package', null);
    if (!existingPkg) {
      this.setLocal('package', DEFAULT_PACKAGE);
    }

    const existingBenefits = this.getLocal<PackageBenefit[]>('package_benefits', []);
    if (!existingBenefits.length) {
      this.setLocal('package_benefits', DEFAULT_PACKAGE_BENEFITS);
    }

    const existingQA = this.getLocal<InterviewQuestionItem[]>('questions', []);
    if (!existingQA.length) {
      this.setLocal('questions', INTERVIEW_QUESTIONS_SEED);
    }

    // Attempt firestore bootstrap silently only when authenticated (with bounded timeouts)
    if (auth?.currentUser) {
      try {
        const pkgRef = doc(db, 'packages', DEFAULT_PACKAGE.id);
        const pkgSnap = await withTimeout(getDoc(pkgRef), 3000);
        if (!pkgSnap.exists()) {
          await withTimeout(setDoc(pkgRef, DEFAULT_PACKAGE), 3000);
        }

        // Bootstrap packageBenefits if Firestore collection is empty
        const benefitsSnap = await withTimeout(getDocs(collection(db, 'packageBenefits')), 3000);
        if (benefitsSnap.empty) {
          await withTimeout(
            Promise.all(
              DEFAULT_PACKAGE_BENEFITS.map((benefit) =>
                setDoc(doc(db, 'packageBenefits', benefit.id), benefit)
              )
            ),
            3500
          );
        }
      } catch {
        // Firestore offline or rules not deployed yet; local storage guarantees full function
      }
    }
  }

  // DOMAINS
  public async getDomains(): Promise<DomainItem[]> {
    let local = this.getLocal<DomainItem[]>('domains', DEFAULT_DOMAINS);
    // Guarantee all default domains (including ECE) are always present
    let modified = false;
    DEFAULT_DOMAINS.forEach((defDom) => {
      if (!local.some((d) => d.id === defDom.id)) {
        local.push(defDom);
        modified = true;
      }
    });
    if (modified) {
      this.setLocal('domains', local);
      this.emit('domains', local);
    }

    // Background revalidate without blocking UI (only when authenticated & online)
    canQueryFirestoreWithAuth()
      .then((ready) => (ready ? getDocs(collection(db, 'domains')) : null))
      .then((snap) => {
        if (snap && !snap.empty) {
          const list: DomainItem[] = [];
          snap.forEach(d => list.push(d.data() as DomainItem));
          DEFAULT_DOMAINS.forEach((defDom) => {
            if (!list.some((d) => d.id === defDom.id)) {
              list.push(defDom);
            }
          });
          this.setLocal('domains', list);
          this.emit('domains', list);
        }
      })
      .catch(() => {});
    return local;
  }

  public async saveDomain(domain: DomainItem): Promise<void> {
    const domains = await this.getDomains();
    const idx = domains.findIndex(d => d.id === domain.id);
    if (idx >= 0) {
      domains[idx] = domain;
    } else {
      domains.push(domain);
    }
    this.setLocal('domains', domains);
    this.emit('domains', domains);

    try {
      await setDoc(doc(db, 'domains', domain.id), domain);
    } catch (error) {
      // Handled via local fallback
    }

    // Automatically seed configurable Offer Letter & Completion Certificate templates for this domain
    this.seedDomainDocumentTemplates(domain.id, domain.name).catch(() => {});
  }

  public async deleteDomain(id: string): Promise<void> {
    const domains = (await this.getDomains()).filter(d => d.id !== id);
    this.setLocal('domains', domains);
    this.emit('domains', domains);

    try {
      await deleteDoc(doc(db, 'domains', id));
    } catch (e) {
      // fallback
    }
  }

  public subscribeDomains(callback: (domains: DomainItem[]) => void): () => void {
    callback(this.getLocal<DomainItem[]>('domains', DEFAULT_DOMAINS));

    let disposed = false;
    const unsubLocal = this.on('domains', (data) => {
      if (!disposed) callback(data);
    });

    const unsubFirestore = this.subscribeSharedFirestore(
      'domains_all',
      () => collection(db, 'domains'),
      (snap) => {
        if (!disposed && !snap.empty) {
          const list: DomainItem[] = [];
          snap.forEach((d: any) => list.push(d.data() as DomainItem));
          this.setLocal('domains', list);
          callback(list);
        }
      },
      (err) => {
        console.warn('Firestore domains subscription fallback:', err?.message || err);
      }
    );

    return () => {
      disposed = true;
      unsubLocal();
      unsubFirestore();
    };
  }

  // PROJECTS
  public async getProjects(domainId?: string, userId?: string): Promise<ProjectTask[]> {
    if (domainId && userId) {
      const domain = this.getLocal<DomainItem[]>('domains', DEFAULT_DOMAINS).find(d => d.id === domainId);
      const domainName = domain?.name || domainId;
      return generateStudentTasks(domainId, domainName, userId);
    }
    let all = this.getLocal<ProjectTask[]>('projects', []);
    if (!all.length) {
      all = generateDefaultProjects();
      this.setLocal('projects', all);
    } else {
      // Guarantee any missing tasks (e.g. from newly added domains like ECE) are merged in
      const defaultProjs = generateDefaultProjects();
      let updated = false;
      defaultProjs.forEach((dp) => {
        if (!all.some(p => p.id === dp.id)) {
          all.push(dp);
          updated = true;
        }
      });
      if (updated) {
        this.setLocal('projects', all);
        this.emit('projects', all);
      }
    }
    return domainId ? all.filter(p => p.domainId === domainId && p.isActive) : all;
  }

  public async saveProject(project: ProjectTask): Promise<void> {
    const all = await this.getProjects();
    const idx = all.findIndex(p => p.id === project.id);
    if (idx >= 0) {
      all[idx] = project;
    } else {
      all.push(project);
    }
    this.setLocal('projects', all);
    this.emit('projects', all);

    try {
      await setDoc(doc(db, 'projects', project.id), project);
    } catch (err) {
      // fallback
    }
  }

  public async deleteProject(id: string): Promise<void> {
    const all = (await this.getProjects()).filter(p => p.id !== id);
    this.setLocal('projects', all);
    this.emit('projects', all);

    try {
      await deleteDoc(doc(db, 'projects', id));
    } catch (e) {
      // fallback
    }
  }

  public subscribeProjects(
    domainId: string | undefined,
    callback: (projects: ProjectTask[]) => void,
    userId?: string
  ): () => void {
    const getFiltered = () => {
      if (domainId && userId) {
        const domain = this.getLocal<DomainItem[]>('domains', DEFAULT_DOMAINS).find(d => d.id === domainId);
        const domainName = domain?.name || domainId;
        return generateStudentTasks(domainId, domainName, userId);
      }
      const all = this.getLocal<ProjectTask[]>('projects', generateDefaultProjects());
      return domainId ? all.filter(p => p.domainId === domainId && p.isActive) : all;
    };
    callback(getFiltered());

    let disposed = false;
    const unsubLocal = this.on('projects', () => {
      if (!disposed) callback(getFiltered());
    });

    const unsubFirestore = this.subscribeSharedFirestore(
      'projects_all',
      () => collection(db, 'projects'),
      (snap) => {
        if (!disposed && !snap.empty && (!domainId || !userId)) {
          const list: ProjectTask[] = [];
          snap.forEach((d: any) => list.push(d.data() as ProjectTask));
          this.setLocal('projects', list);
          callback(domainId ? list.filter(p => p.domainId === domainId && p.isActive) : list);
        }
      },
      (err) => {
        console.warn('Firestore projects subscription fallback:', err?.message || err);
      }
    );

    return () => {
      disposed = true;
      unsubLocal();
      unsubFirestore();
    };
  }

  // PACKAGE MANAGEMENT (Admin controllable, not hardcoded ₹99)
  public async getPackageConfig(): Promise<PackageConfig> {
    const local = this.getLocal<PackageConfig>('package', DEFAULT_PACKAGE);
    canQueryFirestoreWithAuth()
      .then((ready) => (ready ? getDoc(doc(db, 'packages', DEFAULT_PACKAGE.id)) : null))
      .then((snap) => {
        if (snap && snap.exists()) {
          const pkg = snap.data() as PackageConfig;
          this.setLocal('package', pkg);
          this.emit('package', pkg);
        }
      })
      .catch(() => {});
    return local;
  }

  public async updatePackageConfig(pkg: PackageConfig): Promise<void> {
    this.setLocal('package', pkg);
    this.emit('package', pkg);
    try {
      await setDoc(doc(db, 'packages', pkg.id), pkg);
    } catch (err) {
      // fallback
    }
  }

  public subscribePackageConfig(callback: (pkg: PackageConfig) => void): () => void {
    callback(this.getLocal<PackageConfig>('package', DEFAULT_PACKAGE));

    let disposed = false;
    const unsubLocal = this.on('package', (data) => {
      if (!disposed) callback(data);
    });

    const unsubFirestore = this.subscribeSharedFirestore(
      `package_${DEFAULT_PACKAGE.id}`,
      () => doc(db, 'packages', DEFAULT_PACKAGE.id),
      (snap) => {
        if (!disposed && snap.exists()) {
          const fresh = snap.data() as PackageConfig;
          this.setLocal('package', fresh);
          callback(fresh);
        }
      },
      (err) => {
        console.warn('Firestore package subscription fallback:', err?.message || err);
      }
    );

    return () => {
      disposed = true;
      unsubLocal();
      unsubFirestore();
    };
  }

  // ==========================================
  // PACKAGE BENEFITS (Dynamic & Admin Controlled)
  // ==========================================
  public async getPackageBenefits(onlyActive = false): Promise<PackageBenefit[]> {
    let list = this.getLocal<PackageBenefit[]>('package_benefits', DEFAULT_PACKAGE_BENEFITS);
    list.sort((a, b) => a.order - b.order);

    canQueryFirestoreWithAuth()
      .then((ready) => (ready ? getDocs(collection(db, 'packageBenefits')) : null))
      .then((snap) => {
        if (snap && !snap.empty) {
          const fetched: PackageBenefit[] = [];
          snap.forEach(d => fetched.push(d.data() as PackageBenefit));
          fetched.sort((a, b) => a.order - b.order);
          this.setLocal('package_benefits', fetched);
          this.emit('package_benefits', fetched);
        }
      })
      .catch(() => {});

    return onlyActive ? list.filter(b => b.isActive) : list;
  }

  public subscribePackageBenefits(callback: (benefits: PackageBenefit[]) => void, onlyActive = false): () => void {
    const getFiltered = () => {
      let list = this.getLocal<PackageBenefit[]>('package_benefits', DEFAULT_PACKAGE_BENEFITS);
      list.sort((a, b) => a.order - b.order);
      return onlyActive ? list.filter(b => b.isActive) : list;
    };

    callback(getFiltered());

    let disposed = false;
    const unsubLocal = this.on('package_benefits', () => {
      if (!disposed) callback(getFiltered());
    });

    const unsubFirestore = this.subscribeSharedFirestore(
      'package_benefits_all',
      () => collection(db, 'packageBenefits'),
      (snap) => {
        if (!disposed && !snap.empty) {
          const fetched: PackageBenefit[] = [];
          snap.forEach((d: any) => fetched.push(d.data() as PackageBenefit));
          fetched.sort((a, b) => a.order - b.order);
          this.setLocal('package_benefits', fetched);
          callback(onlyActive ? fetched.filter(b => b.isActive) : fetched);
        }
      },
      (err) => {
        console.warn('Firestore package benefits subscription fallback:', err?.message || err);
      }
    );

    return () => {
      disposed = true;
      unsubLocal();
      unsubFirestore();
    };
  }

  public async savePackageBenefit(benefit: PackageBenefit): Promise<void> {
    const all = await this.getPackageBenefits(false);
    const idx = all.findIndex(b => b.id === benefit.id);
    if (idx >= 0) {
      all[idx] = { ...benefit, updatedAt: new Date().toISOString() };
    } else {
      all.push({
        ...benefit,
        order: benefit.order || all.length + 1,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });
    }

    all.sort((a, b) => a.order - b.order);
    this.setLocal('package_benefits', all);
    this.emit('package_benefits', all);

    try {
      await setDoc(doc(db, 'packageBenefits', benefit.id), benefit);
    } catch (err) {
      // fallback
    }
  }

  public async deletePackageBenefit(id: string): Promise<void> {
    const all = (await this.getPackageBenefits(false)).filter(b => b.id !== id);
    // Normalize ordering
    all.forEach((b, i) => { b.order = i + 1; });
    this.setLocal('package_benefits', all);
    this.emit('package_benefits', all);

    try {
      await deleteDoc(doc(db, 'packageBenefits', id));
    } catch (err) {
      // fallback
    }
  }

  public async toggleBenefitStatus(id: string): Promise<void> {
    const all = await this.getPackageBenefits(false);
    const target = all.find(b => b.id === id);
    if (target) {
      target.isActive = !target.isActive;
      target.updatedAt = new Date().toISOString();
      this.setLocal('package_benefits', all);
      this.emit('package_benefits', all);

      try {
        await updateDoc(doc(db, 'packageBenefits', id), {
          isActive: target.isActive,
          updatedAt: target.updatedAt
        });
      } catch (err) {
        // fallback
      }
    }
  }

  public async reorderBenefits(reordered: PackageBenefit[]): Promise<void> {
    reordered.forEach((b, i) => {
      b.order = i + 1;
      b.updatedAt = new Date().toISOString();
    });
    this.setLocal('package_benefits', reordered);
    this.emit('package_benefits', reordered);

    try {
      for (const b of reordered) {
        await setDoc(doc(db, 'packageBenefits', b.id), b, { merge: true });
      }
    } catch (err) {
      // fallback
    }
  }

  // Helper to ensure student progress is never downgraded by race conditions or empty snapshots
  private mergeInternship(current: InternshipRecord | null, fresh: InternshipRecord): InternshipRecord {
    if (!current) return fresh;
    if (!fresh) return current;
    // Strict isolation: Never merge milestones or progress across different domains!
    if (current.domainId && fresh.domainId && !isSameDomain(current.domainId, fresh.domainId, current.domainName, fresh.domainName)) {
      return fresh;
    }
    const allCompleted = Array.from(new Set([...(current.completedTasks || []), ...(fresh.completedTasks || [])]));
    return {
      ...current,
      ...fresh,
      progress: Math.max(current.progress || 0, fresh.progress || 0),
      task1VerificationCompleted: Boolean(current.task1VerificationCompleted || fresh.task1VerificationCompleted),
      completedTasks: allCompleted,
      currentTask: Math.max(current.currentTask || 1, fresh.currentTask || 1)
    };
  }

  // INTERNSHIP LIFECYCLE
  public async getInternship(userId: string, domainId?: string): Promise<InternshipRecord | null> {
    if (!userId || typeof userId !== 'string' || !userId.trim()) return null;

    let current = domainId
      ? this.getLocal<InternshipRecord | null>(`internship_${userId}_${domainId}`, null)
      : this.getLocal<InternshipRecord | null>(`internship_${userId}`, null);

    // If domainId was requested but local specific record didn't exist, only check generic if domain matches
    if (!current && domainId) {
      const fallback = this.getLocal<InternshipRecord | null>(`internship_${userId}`, null);
      if (fallback && (fallback.domainId === domainId || isSameDomain(fallback.domainId, domainId, fallback.domainName, domainId))) {
        current = fallback;
      }
    }

    // 1. Check persistent server /api/internships store (Server strictly reconciles with approved submissions)
    try {
      const url = domainId
        ? `/api/internships?userId=${encodeURIComponent(userId)}&domainId=${encodeURIComponent(domainId)}`
        : `/api/internships?userId=${encodeURIComponent(userId)}`;
      const headers = await this.getAuthHeaders();
      const res = await fetch(url, { headers });
      if (res.ok) {
        const json = await res.json();
        if (json.internship) {
          // If domainId was requested, verify server returned an internship matching domainId
          if (!domainId || isSameDomain(json.internship.domainId, domainId, json.internship.domainName, domainId)) {
            current = json.internship as InternshipRecord;
            this.setLocal(`internship_${userId}`, current);
            if (current && current.domainId) {
              this.setLocal(`internship_${userId}_${current.domainId}`, current);
            }
            try {
              localStorage.setItem('virintern_cached_internship', JSON.stringify(current));
            } catch {}
            this.emit(`internship_${userId}`, current);
          }
        }
      }
    } catch {}

    // 2. Non-blocking Firestore check with safe merge
    try {
      const ref = safeDoc('internships', userId);
      if (ref) {
        getDoc(ref).then((snap) => {
          if (snap.exists()) {
            const fresh = snap.data() as InternshipRecord;
            if (!domainId || isSameDomain(fresh.domainId, domainId, fresh.domainName, domainId)) {
              if (current && (!current.completedTasks || current.completedTasks.length === 0)) {
                // If current has 0 completed tasks, do not resurrect old tasks from firestore snapshot without approved submissions
                return;
              }
              const merged = this.mergeInternship(current, fresh);
              this.setLocal(`internship_${userId}`, merged);
              if (merged.domainId) {
                this.setLocal(`internship_${userId}_${merged.domainId}`, merged);
              }
              this.emit(`internship_${userId}`, merged);
            }
          }
        }).catch(() => {});
      }
    } catch {}

    return current;
  }

  public async startInternship(user: UserProfile, domain: DomainItem): Promise<InternshipRecord> {
    const existingDomainInternship = this.getLocal<InternshipRecord | null>(`internship_${user.uid}_${domain.id}`, null);
    
    // Check if user has genuinely approved submissions for this domain
    const allSubs = await this.getSubmissions(user.uid);
    const userDomainApproved = allSubs.filter(s =>
      s.userId === user.uid &&
      isSameDomain(s.domainId, domain.id, s.domainName, domain.name) &&
      (s.status === 'approved' || (s.status === 'passed' && s.isManuallyVerified === true))
    );
    const completedTasks = Array.from(new Set(userDomainApproved.map(s => Number(s.taskNumber)).filter(n => n >= 1 && n <= 5)));
    completedTasks.sort((a, b) => a - b);
    const progress = completedTasks.length * 20;
    const task1Done = completedTasks.includes(1);
    const currentTask = completedTasks.length >= 5 ? 5 : (completedTasks.length > 0 ? Math.min(5, Math.max(...completedTasks) + 1) : 1);

    const startDate = new Date();
    const endDate = new Date(startDate.getTime() + 30 * 24 * 60 * 60 * 1000); // 30 days
    const record: InternshipRecord = {
      id: `${user.uid}_${domain.id}`,
      userId: user.uid,
      domainId: domain.id,
      domainName: domain.name,
      startDate: (existingDomainInternship?.progress ? existingDomainInternship.startDate : null) || startDate.toISOString(),
      endDate: (existingDomainInternship?.progress ? existingDomainInternship.endDate : null) || endDate.toISOString(),
      status: progress >= 100 ? 'completed' : 'active',
      progress,
      currentTask,
      completedTasks,
      task1VerificationCompleted: task1Done,
      createdAt: (existingDomainInternship?.progress ? existingDomainInternship.createdAt : null) || startDate.toISOString(),
      updatedAt: new Date().toISOString()
    };
    this.setLocal(`internship_${user.uid}_${domain.id}`, record);
    this.setLocal(`internship_${user.uid}`, record);
    try {
      localStorage.setItem('virintern_cached_internship', JSON.stringify(record));
    } catch {}

    // Immediately post clean 0% record to server /api/internships
    this.getAuthHeaders()
      .then((headers) =>
        fetch('/api/internships', {
          method: 'POST',
          headers,
          body: JSON.stringify(record),
        })
      )
      .catch(() => {});

    // Save to user profile as well
    const updatedUser: UserProfile = {
      ...user,
      selectedDomain: domain.name,
      internshipStatus: record.status === 'completed' ? 'completed' : 'active',
      internshipStartDate: record.startDate,
      internshipEndDate: record.endDate,
      progress: record.progress || 0,
      updatedAt: new Date().toISOString()
    };
    this.setLocal(`user_${user.uid}`, updatedUser);

    this.emit(`internship_${user.uid}`, record);
    this.emit(`user_${user.uid}`, updatedUser);

    // Non-blocking background sync for remote Firestore, notifications, and emails
    const intRef = safeDoc('internships', user.uid);
    const userRef = safeDoc('users', user.uid);
    Promise.all([
      intRef ? withTimeout(setDoc(intRef, cleanFirestoreData(record)), 4000).catch(() => {}) : Promise.resolve(),
      userRef ? withTimeout(setDoc(userRef, cleanFirestoreData(updatedUser), { merge: true }), 4000).catch(() => {}) : Promise.resolve(),
      this.addNotification({
        userId: user.uid,
        title: 'Internship Started! 🚀',
        message: `Welcome to your 1-month ${domain.name} virtual internship. Task 1: Foundation Project is now unlocked!`,
        type: 'internship_started',
        recipientRole: 'student',
        eventKey: `internship_started_${user.uid}_${domain.id}`,
        link: 'dashboard',
      }).catch(() => {}),
      this.logEmail({
        to: user.email,
        subject: `Welcome to VirIntern: Your ${domain.name} Internship has Started`,
        preview: `Congratulations! Your 1-Month Virtual Internship in ${domain.name} is officially active. Review your Task 1 instructions on the dashboard.`,
        type: 'internship_started'
      }).catch(() => {}),
      this.ensureOfferLetterForInternship(user, record).catch(() => {})
    ]).catch(() => {});

    return record;
  }

  public subscribeInternship(userId: string, callback: (internship: InternshipRecord | null) => void): () => void {
    if (!userId || typeof userId !== 'string' || !userId.trim()) return () => {};

    const cached = this.getLocal<InternshipRecord | null>(`internship_${userId}`, null);
    if (cached) callback(cached);

    // Initial check from persistent server
    this.getInternship(userId).then((int) => {
      if (int) callback(int);
    }).catch(() => {});

    const unsubLocal = this.on(`internship_${userId}`, (data) => {
      callback(data);
    });

    const handleStorage = (e: StorageEvent) => {
      if (e.key === `virintern_data_internship_${userId}` || e.key === 'virintern_cached_internship') {
        const fresh = this.getLocal<InternshipRecord | null>(`internship_${userId}`, null);
        if (fresh) callback(fresh);
      }
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('storage', handleStorage);
    }

    let disposed = false;
    const unsubFirestore = this.subscribeSharedFirestore(
      `internship_doc:${userId}`,
      () => safeDoc('internships', userId),
      (snap) => {
        if (disposed) return;
        if (snap.exists()) {
          const fresh = snap.data() as InternshipRecord;
          const current = this.getLocal<InternshipRecord | null>(`internship_${userId}`, null);
          const merged = this.mergeInternship(current, fresh);
          this.setLocal(`internship_${userId}`, merged);
          if (merged.domainId) {
            this.setLocal(`internship_${userId}_${merged.domainId}`, merged);
          }
          callback(merged);
        } else {
          const stillLocal = this.getLocal<InternshipRecord | null>(`internship_${userId}`, null);
          if (stillLocal) callback(stillLocal);
        }
      },
      (err) => {
        console.warn('Firestore internship subscription fallback:', err?.message || err);
      }
    );

    return () => {
      disposed = true;
      unsubLocal();
      if (typeof window !== 'undefined') {
        window.removeEventListener('storage', handleStorage);
      }
      unsubFirestore();
    };
  }

  private normalizeSubmission(s: any, fallbackId?: string): TaskSubmission {
    const id = String(s?.id || s?.submissionId || fallbackId || `sub_${Date.now()}`);
    const cleanScreenshot =
      s?.youtubeScreenshotUrl === '[STORED_IN_MEMORY_AND_SERVER]' ? '' : (s?.youtubeScreenshotUrl || '');
    return {
      ...s,
      id,
      submissionId: String(s?.submissionId || id),
      taskNumber: Number(s?.taskNumber || 1),
      status: s?.status || 'submitted',
      youtubeScreenshotUrl: cleanScreenshot,
      submittedAt: s?.submittedAt || s?.createdAt || new Date().toISOString()
    } as TaskSubmission;
  }

  private mergeSubmissionsList(...lists: TaskSubmission[][]): TaskSubmission[] {
    const byId = new Map<string, TaskSubmission>();
    const pickValidMedia = (u1?: string, u2?: string) => {
      const a = u1 && u1 !== '[STORED_IN_MEMORY_AND_SERVER]' ? u1 : '';
      const b = u2 && u2 !== '[STORED_IN_MEMORY_AND_SERVER]' ? u2 : '';
      return a || b;
    };
    const pickWinner = (a: TaskSubmission, b: TaskSubmission): TaskSubmission => {
      const aVerified = Boolean(a.isManuallyVerified || a.status === 'approved' || a.status === 'rejected' || a.status === 'revision_required');
      const bVerified = Boolean(b.isManuallyVerified || b.status === 'approved' || b.status === 'rejected' || b.status === 'revision_required');
      const aSubMs = new Date(a.submittedAt || 0).getTime();
      const bSubMs = new Date(b.submittedAt || 0).getTime();
      const aRevMs = new Date(a.reviewedAt || a.submittedAt || 0).getTime();
      const bRevMs = new Date(b.reviewedAt || b.submittedAt || 0).getTime();

      let winner = bRevMs > aRevMs ? b : a;
      if (aVerified && !bVerified) {
        winner = bSubMs > aRevMs + 1000 ? b : a;
      } else if (bVerified && !aVerified) {
        winner = aSubMs > bRevMs + 1000 ? a : b;
      }
      const other = winner === a ? b : a;
      return {
        ...other,
        ...winner,
        id: winner.id || other.id,
        submissionId: winner.submissionId || other.submissionId || winner.id,
        youtubeScreenshotUrl: pickValidMedia(winner.youtubeScreenshotUrl, other.youtubeScreenshotUrl),
        userName: (winner.userName && winner.userName !== 'Intern') ? winner.userName : (other.userName || winner.userName),
        userEmail: winner.userEmail || other.userEmail
      };
    };

    for (const list of lists) {
      if (!Array.isArray(list)) continue;
      for (const raw of list) {
        if (!raw || !raw.userId) continue;
        const item = this.normalizeSubmission(raw);
        const existing = byId.get(item.id);
        byId.set(item.id, existing ? pickWinner(existing, item) : item);
      }
    }

    // Also deduplicate logically by userId + domain + taskNumber
    const byLogical = new Map<string, TaskSubmission>();
    for (const item of byId.values()) {
      let matchedKey: string | null = null;
      for (const [k, prev] of byLogical.entries()) {
        if (
          prev.userId === item.userId &&
          Number(prev.taskNumber) === Number(item.taskNumber) &&
          isSameDomain(prev.domainId, item.domainId, prev.domainName, item.domainName)
        ) {
          matchedKey = k;
          break;
        }
      }
      if (matchedKey) {
        const prev = byLogical.get(matchedKey)!;
        byLogical.set(matchedKey, pickWinner(prev, item));
      } else {
        byLogical.set(item.id, item);
      }
    }

    return Array.from(byLogical.values()).sort(
      (a, b) => new Date(b.submittedAt || 0).getTime() - new Date(a.submittedAt || 0).getTime()
    );
  }

  private mergeUsersList(...lists: UserProfile[][]): UserProfile[] {
    const byUid = new Map<string, UserProfile>();
    for (const list of lists) {
      if (!Array.isArray(list)) continue;
      for (const raw of list) {
        if (!raw || !raw.uid) continue;
        const existing = byUid.get(raw.uid);
        if (!existing) {
          byUid.set(raw.uid, { ...raw });
        } else {
          const existingTime = new Date(existing.updatedAt || existing.createdAt || 0).getTime();
          const rawTime = new Date(raw.updatedAt || raw.createdAt || 0).getTime();
          const newer = rawTime >= existingTime ? raw : existing;
          const older = newer === raw ? existing : raw;
          byUid.set(raw.uid, {
            ...older,
            ...newer,
            name: (newer.name && newer.name !== 'Student' && newer.name !== 'Intern') ? newer.name : (older.name || newer.name),
            progress: Math.max(Number(newer.progress || 0), Number(older.progress || 0)),
            hasPaidPackage: Boolean(newer.hasPaidPackage || older.hasPaidPackage)
          });
        }
      }
    }
    return Array.from(byUid.values());
  }

  // SUBMISSIONS
  public async getSubmissions(userId?: string): Promise<TaskSubmission[]> {
    const localKey = userId ? `submissions_${userId}` : 'submissions';
    const cachedLocal = this.getLocal<TaskSubmission[]>(localKey, []);
    const recentLocal = cachedLocal.filter(s => {
      if (userId && s.userId !== userId) return false;
      const age = s.submittedAt ? (Date.now() - new Date(s.submittedAt).getTime()) : 999999;
      return age < 60000;
    });

    const collectionPath = userId ? `submissions (where userId == ${userId})` : 'submissions';
    logDbDiagnostic('info', 'Query started', {
      operation: 'getDocs',
      path: collectionPath,
      uid: auth?.currentUser?.uid || userId || null,
    });

    let serverFetchOk = false;
    const serverPromise = (async (): Promise<TaskSubmission[]> => {
      try {
        const url = userId
          ? `/api/submissions?userId=${encodeURIComponent(userId)}`
          : '/api/submissions';
        const headers = await this.getAuthHeaders();
        const res = await fetchWithTimeout(url, { cache: 'no-store', headers }, 3000);
        if (res.ok) {
          const data = await res.json();
          serverFetchOk = true;
          const rawList = Array.isArray(data?.submissions) ? data.submissions : [];
          return rawList.map((item: any) =>
            this.normalizeSubmission(item, item?.id || item?.submissionId)
          );
        }
      } catch {
        // Express backend temporarily unreachable
      }
      return [];
    })();

    let firestoreFetchOk = false;
    let firestoreFailure: { code: ClassifiedDbErrorCode; message: string } | null = null;
    const firestorePromise = (async (): Promise<TaskSubmission[]> => {
      const availability = await checkFirestoreServiceAvailability();
      if (!availability.available) {
        const reasonCode: ClassifiedDbErrorCode =
          availability.reason === 'service-disabled' ? 'service-disabled' : 'unavailable';
        firestoreFailure = {
          code: reasonCode,
          message:
            reasonCode === 'service-disabled'
              ? `Cloud Firestore API (firestore.googleapis.com) is not enabled on Firebase project ${firebaseConfig.projectId}.`
              : 'Firestore service is temporarily unreachable over the network.',
        };
        logDbDiagnostic('warn', 'Error', {
          operation: 'getDocs',
          path: collectionPath,
          errorCode: firestoreFailure.code,
          errorMessage: firestoreFailure.message,
        });
        return [];
      }
      try {
        const ref = collection(db, 'submissions');
        const q = userId ? query(ref, where('userId', '==', userId)) : ref;
        const snap = await withTimeout(getDocs(q), 6500);
        firestoreFetchOk = true;
        const list: TaskSubmission[] = [];
        snap.forEach(d => list.push(this.normalizeSubmission(d.data(), d.id)));
        logDbDiagnostic('info', 'Query completed', {
          operation: 'getDocs',
          path: collectionPath,
          extra: { count: list.length, source: 'firestore' },
        });
        return list;
      } catch (error: any) {
        const classified = classifyFirestoreError(error);
        firestoreFailure = classified;
        logDbDiagnostic('warn', 'Error', {
          operation: 'getDocs',
          path: collectionPath,
          errorCode: classified.code,
          errorMessage: classified.message,
        });
        return [];
      }
    })();

    const [serverSubs, firestoreSubs] = await Promise.all([serverPromise, firestorePromise]);

    if (!userId && typeof window !== 'undefined') {
      if (firestoreFetchOk) {
        window.dispatchEvent(new CustomEvent('virintern_submissions_loaded'));
      } else if (firestoreFailure && firestoreFailure.code !== 'service-disabled') {
        window.dispatchEvent(
          new CustomEvent('virintern_submissions_load_error', {
            detail: {
              operation: 'getDocs',
              path: 'submissions',
              code: firestoreFailure.code,
              message: firestoreFailure.message,
            },
          })
        );
      } else if (serverFetchOk) {
        window.dispatchEvent(new CustomEvent('virintern_submissions_loaded'));
      }
    }

    const hasAuthoritativeSource = firestoreFetchOk || serverFetchOk;
    const merged = hasAuthoritativeSource
      ? this.mergeSubmissionsList(firestoreSubs, serverSubs, recentLocal)
      : this.mergeSubmissionsList(cachedLocal);

    if (hasAuthoritativeSource || merged.length > 0) {
      this.setLocal(localKey, merged);
      this.emit(localKey, merged);
    }
    return merged;
  }

  private inFlightSubmissions = new Map<string, Promise<{ submission: TaskSubmission; evaluation?: TaskEvaluationRecord }>>();

  private buildIdempotentSubmissionId(
    userId: string,
    domainId: string | undefined,
    taskNumber: number,
    requestedId?: string
  ): string {
    const validIdPattern = /^[a-zA-Z0-9_-]{1,128}$/;
    if (requestedId && validIdPattern.test(requestedId)) {
      return requestedId;
    }
    const existingLocal = this.getLocal<TaskSubmission[]>(`submissions_${userId}`, []).find(
      (s) =>
        s.userId === userId &&
        isSameDomain(s.domainId, domainId, s.domainName, domainId) &&
        Number(s.taskNumber) === taskNumber &&
        s.status !== 'approved' &&
        s.status !== 'passed'
    );
    if (existingLocal?.id && validIdPattern.test(existingLocal.id)) {
      return existingLocal.id;
    }
    const safeUid = String(userId).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 56);
    const safeDomain = String(domainId || 'general').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40);
    return `sub_${safeUid}_${safeDomain}_t${taskNumber}`;
  }

  public async submitTask(
    submission: Omit<TaskSubmission, 'id' | 'status' | 'submittedAt'>,
    taskDetails?: Partial<ProjectTask>
  ): Promise<{ submission: TaskSubmission; evaluation?: TaskEvaluationRecord }> {
    const taskNum = Number(submission.taskNumber || 1);
    const dedupeKey = `${submission.userId}:${submission.domainId || 'general'}:${taskNum}`;
    const inFlight = this.inFlightSubmissions.get(dedupeKey);
    if (inFlight) {
      return inFlight;
    }

    const execution = this.executeSubmitTask(submission, taskDetails).finally(() => {
      this.inFlightSubmissions.delete(dedupeKey);
    });
    this.inFlightSubmissions.set(dedupeKey, execution);
    return execution;
  }

  private async executeSubmitTask(
    submission: Omit<TaskSubmission, 'id' | 'status' | 'submittedAt'>,
    taskDetails?: Partial<ProjectTask>
  ): Promise<{ submission: TaskSubmission; evaluation?: TaskEvaluationRecord }> {
    const taskNum = Number(submission.taskNumber || 1);
    const currentUid = auth?.currentUser?.uid;
    if (!currentUid || currentUid !== submission.userId) {
      const authMismatchErr = new Error(
        'Your Firebase sign-in session does not match this student account. Please sign out and sign in again.'
      ) as Error & { code?: string };
      authMismatchErr.code = currentUid ? 'permission-denied' : 'unauthenticated';
      console.error('[SUBMISSION] Auth UID verification failed', {
        operation: 'verifyUserUid',
        code: authMismatchErr.code,
        expectedUid: submission.userId,
        currentUid: currentUid || null,
      });
      throw authMismatchErr;
    }
    console.info('[SUBMISSION] User UID verified', { uid: currentUid, taskNumber: taskNum });

    const subId = this.buildIdempotentSubmissionId(
      submission.userId,
      submission.domainId,
      taskNum,
      submission.submissionId
    );
    const nowIso = new Date().toISOString();

    const newSub: TaskSubmission = {
      ...submission,
      id: subId,
      submissionId: subId,
      taskNumber: taskNum,
      studentId: submission.userId,
      status: 'submitted',
      submissionStatus: 'submitted',
      isManuallyVerified: false,
      submittedAt: nowIso,
      updatedAt: nowIso,
    };

    const subRef = safeDoc('submissions', subId);
    if (!subRef) {
      throw new Error('Could not create a valid Firestore submission reference.');
    }

    // Strict create payload matching firestore.rules isValidSubmission & allow create
    const allowedCreateFields = [
      'id', 'submissionId', 'assignmentId', 'userId', 'studentId', 'userEmail', 'userName',
      'domainId', 'domainName', 'taskId', 'projectId', 'projectTitle',
      'taskNumber', 'level', 'progressionLevel', 'version', 'attemptNumber',
      'submissionType', 'content', 'textResponse', 'codeSnippet', 'githubUrl',
      'repositoryURL', 'projectUrl', 'demoURL', 'driveURL', 'pdfUrl', 'imageUrl',
      'fileUrls', 'fileName', 'fileDataUri', 'fileType', 'notes',
      'mandatoryFields', 'optionalFields', 'submittedLinks', 'uploadedFiles',
      'offerLetterFileName', 'offerLetterFileUrl', 'offerLetterVerified',
      'youtubeSubscribeProof', 'youtubeProofText', 'youtubeSubscribedVerified',
      'socialProofUrl', 'socialShareVerified',
      'status', 'submissionStatus', 'isManuallyVerified', 'submittedAt', 'updatedAt',
    ];

    // Strict update payload matching firestore.rules allow update affectedKeys().hasOnly(...)
    const allowedUpdateFields = [
      'content', 'githubUrl', 'projectUrl', 'repositoryURL', 'demoURL',
      'driveURL', 'pdfUrl', 'imageUrl', 'textResponse', 'codeSnippet',
      'fileName', 'fileDataUri', 'fileType', 'fileUrls', 'notes',
      'mandatoryFields', 'optionalFields', 'submittedLinks', 'uploadedFiles',
      'status', 'submissionStatus', 'submittedAt', 'updatedAt', 'attemptNumber', 'version',
      'youtubeProofText', 'youtubeSubscribeProof', 'youtubeSubscribedVerified',
      'socialProofUrl', 'socialShareVerified',
      'offerLetterFileName', 'offerLetterVerified',
    ];

    const sanitizeScalarBounds = (key: string, value: any): any => {
      if (typeof value !== 'string') return value;
      if (key === 'notes' || key === 'adminFeedback') return value.slice(0, 5000);
      if (key === 'content' || key === 'textResponse') return value.slice(0, 50000);
      if (key === 'userEmail') return value.slice(0, 254);
      if (key === 'userName') return value.slice(0, 150);
      if (key === 'domainId') return value.slice(0, 128);
      if (key === 'domainName') return value.slice(0, 160);
      if (
        key === 'githubUrl' ||
        key === 'projectUrl' ||
        key === 'repositoryURL' ||
        key === 'demoURL' ||
        key === 'driveURL' ||
        key === 'socialProofUrl'
      ) {
        return value.slice(0, 1024);
      }
      return value;
    };

    const buildPayload = (fields: string[], overrides?: Record<string, any>) => {
      const payload: Record<string, any> = {};
      const source = { ...newSub, ...(overrides || {}) } as Record<string, any>;
      for (const key of fields) {
        const val = source[key];
        if (val !== undefined && val !== null) {
          if (key === 'fileUrls' && Array.isArray(val)) {
            payload[key] = val.filter((u) => typeof u === 'string').slice(0, 20);
          } else {
            payload[key] = sanitizeScalarBounds(key, val);
          }
        }
      }
      return cleanFirestoreData(payload);
    };

    const validRuleSubmissionKeys = new Set([
      ...allowedCreateFields,
      'evaluationId', 'isSuspicious', 'suspiciousReason', 'rubricScore',
      'adminFeedback', 'rubricFeedback', 'decisionReason', 'reviewedBy',
      'reviewedAt', 'verifiedByAdminName', 'verifiedByAdminId', 'aiFeedback',
    ]);

    const deterministicBaseId = `sub_${String(submission.userId).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 56)}_${String(submission.domainId || 'general').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40)}_t${taskNum}`;
    let targetSubId = subId;
    let targetRef = subRef;

    const fsAvailability = await checkFirestoreServiceAvailability();
    let savedInFirestore = false;
    let savedViaBackend = false;
    let lastError: any = null;

    if (!fsAvailability.available && fsAvailability.reason === 'service-disabled') {
      logDbDiagnostic('warn', 'Write started', {
        operation: 'POST /api/submissions (Firestore service-disabled fallback)',
        path: `submissions/${targetSubId}`,
        uid: currentUid,
        errorCode: 'service-disabled',
        errorMessage: `Cloud Firestore API is not enabled on Firebase project ${firebaseConfig.projectId}; persisting via Express backend.`,
      });
      const backendPayload = buildPayload(allowedCreateFields, {
        id: targetSubId,
        submissionId: targetSubId,
        status: 'submitted',
        isManuallyVerified: false,
        submittedAt: nowIso,
        updatedAt: nowIso,
      });
      const headers = await this.getAuthHeaders();
      const res = await fetchWithTimeout(
        '/api/submissions',
        {
          method: 'POST',
          headers,
          body: JSON.stringify(backendPayload),
        },
        6000
      );
      const resJson = await res.json().catch(() => ({}));
      if (!res.ok || !resJson?.success) {
        if (res.status === 409) {
          const approvedErr = new Error(
            resJson?.error || `Task ${taskNum} has already been approved.`
          ) as Error & { code?: string };
          approvedErr.code = 'already-approved';
          throw approvedErr;
        }
        throw new Error(
          resJson?.error || 'Your submission could not be saved to the VirIntern database server.'
        );
      }
      if (resJson.submission) {
        Object.assign(newSub, this.normalizeSubmission(resJson.submission, targetSubId));
      }
      savedViaBackend = true;
    } else {
      logDbDiagnostic('info', 'Write started', {
        operation: 'setDoc/updateDoc',
        path: `submissions/${targetSubId}`,
        uid: currentUid,
        extra: { taskNumber: taskNum },
      });

      const maxAttempts = 2;

      for (let attemptIdx = 0; attemptIdx < maxAttempts; attemptIdx++) {
        let currentOp: 'getDocsFromServer' | 'setDoc' | 'updateDoc' = 'getDocsFromServer';
        try {
          // Query student's own submissions via allow list (userId == uid) so missing documents NEVER trigger allow get resource==null permission-denied.
          const ownSubsQuery = query(
            collection(db, 'submissions'),
            where('userId', '==', currentUid)
          );
          const ownSnap = await withTimeout(getDocsFromServer(ownSubsQuery), 5500);

          let matchedDocId: string | null = null;
          let remoteData: Record<string, any> | null = null;
          ownSnap.forEach((docSnap) => {
            const d = docSnap.data() as Record<string, any>;
            const sameTargetId = docSnap.id === targetSubId || d?.id === targetSubId;
            const sameLogicalTask =
              Number(d?.taskNumber) === taskNum &&
              isSameDomain(d?.domainId, submission.domainId, d?.domainName, submission.domainName);
            if (sameTargetId || sameLogicalTask) {
              if (
                !remoteData ||
                docSnap.id === targetSubId ||
                d?.status === 'approved' ||
                d?.status === 'passed'
              ) {
                matchedDocId = docSnap.id;
                remoteData = d;
              }
            }
          });

          if (matchedDocId && remoteData) {
            if (remoteData.status === 'approved' || remoteData.status === 'passed') {
              const approvedErr = new Error(
                `Task ${taskNum} has already been approved and cannot be overwritten.`
              ) as Error & { code?: string };
              approvedErr.code = 'already-approved';
              throw approvedErr;
            }

            const hasLegacyDisallowedKeys = Object.keys(remoteData).some(
              (k) => !validRuleSubmissionKeys.has(k)
            );
            const hasNullSchemaValue = Object.entries(remoteData).some(
              ([k, v]) => validRuleSubmissionKeys.has(k) && v === null
            );
            const hasMismatchedDocId = remoteData.id !== matchedDocId;

            if (hasLegacyDisallowedKeys || hasNullSchemaValue || hasMismatchedDocId) {
              const nextAttempt = Math.max(
                Number(newSub.attemptNumber || 1),
                Number(remoteData.attemptNumber || 0) + 1
              );
              const candidateBase =
                deterministicBaseId !== matchedDocId ? deterministicBaseId : `${deterministicBaseId}_v${nextAttempt}`;
              const cleanId = candidateBase.slice(0, 128);
              const cleanRef = safeDoc('submissions', cleanId);
              if (cleanRef && cleanId !== matchedDocId) {
                targetSubId = cleanId;
                targetRef = cleanRef;
                newSub.id = cleanId;
                newSub.submissionId = cleanId;
                newSub.attemptNumber = nextAttempt;
                currentOp = 'setDoc';
                const createPayload = buildPayload(allowedCreateFields, {
                  id: cleanId,
                  submissionId: cleanId,
                  attemptNumber: nextAttempt,
                  status: 'submitted',
                  isManuallyVerified: false,
                  submittedAt: nowIso,
                  updatedAt: nowIso,
                });
                if (JSON.stringify(createPayload).length > 900000) {
                  throw new Error('Submission payload exceeds the maximum allowed size (900 KB). Please shorten text fields.');
                }
                await withTimeout(setDoc(targetRef, createPayload), 10000);
                savedInFirestore = true;
                break;
              }
            }

            const existingRef = safeDoc('submissions', matchedDocId);
            if (!existingRef) {
              throw new Error('Invalid existing submission document reference.');
            }
            targetSubId = matchedDocId;
            targetRef = existingRef;
            newSub.id = matchedDocId;
            newSub.submissionId = matchedDocId;
            const nextAttempt = Math.max(
              Number(newSub.attemptNumber || 1),
              Number(remoteData.attemptNumber || 0) + 1
            );
            newSub.attemptNumber = nextAttempt;
            currentOp = 'updateDoc';
            const updatePayload = buildPayload(allowedUpdateFields, {
              attemptNumber: nextAttempt,
              status: 'submitted',
              submittedAt: nowIso,
              updatedAt: nowIso,
            });
            if (JSON.stringify(updatePayload).length > 900000) {
              throw new Error('Submission payload exceeds the maximum allowed size (900 KB). Please shorten text fields.');
            }
            await withTimeout(updateDoc(targetRef, updatePayload), 10000);
          } else {
            // No existing doc in Firestore -> always create using deterministic student-scoped ID
            targetSubId = deterministicBaseId;
            const deterministicRef = safeDoc('submissions', targetSubId);
            if (!deterministicRef) {
              throw new Error('Could not build a valid Firestore submission reference.');
            }
            targetRef = deterministicRef;
            newSub.id = targetSubId;
            newSub.submissionId = targetSubId;
            currentOp = 'setDoc';
            const createPayload = buildPayload(allowedCreateFields, {
              id: targetSubId,
              submissionId: targetSubId,
              status: 'submitted',
              isManuallyVerified: false,
              submittedAt: nowIso,
              updatedAt: nowIso,
            });
            if (JSON.stringify(createPayload).length > 900000) {
              throw new Error('Submission payload exceeds the maximum allowed size (900 KB). Please shorten text fields.');
            }
            await withTimeout(setDoc(targetRef, createPayload), 10000);
          }

          savedInFirestore = true;
          break;
        } catch (err: any) {
          lastError = err;
          const classified = classifyFirestoreError(err);
          logDbDiagnostic('warn', 'Error', {
            operation: currentOp,
            path: `submissions/${targetSubId}`,
            uid: currentUid,
            errorCode: classified.code,
            errorMessage: classified.message,
            extra: { attempt: attemptIdx + 1 },
          });

          const isNonRetryable: ClassifiedDbErrorCode[] = [
            'permission-denied',
            'unauthenticated',
            'invalid-argument',
            'failed-precondition',
            'not-found',
            'already-approved',
          ];

          if (isNonRetryable.includes(classified.code)) {
            break;
          }

          if (
            classified.code === 'client-timeout' ||
            classified.code === 'deadline-exceeded' ||
            classified.code === 'unavailable'
          ) {
            try {
              const verifySnap = await withTimeout(getDocFromServer(targetRef), 4500);
              if (verifySnap.exists()) {
                const verifiedData = verifySnap.data() as Record<string, any>;
                if (
                  verifiedData.submittedAt === nowIso ||
                  verifiedData.updatedAt === nowIso
                ) {
                  logDbDiagnostic('info', 'Write acknowledged', {
                    operation: 'getDocFromServer(verify)',
                    path: `submissions/${targetSubId}`,
                    uid: currentUid,
                  });
                  savedInFirestore = true;
                  break;
                }
              }
            } catch {
              // Continue to retry if verify check also fails
            }
          }

          if (attemptIdx + 1 < maxAttempts) {
            await new Promise((resolve) => setTimeout(resolve, 600));
          }
        }
      }
    }

    if (!savedInFirestore && !savedViaBackend) {
      const classified = classifyFirestoreError(lastError);
      if (classified.code === 'already-approved') {
        throw lastError;
      }
      if (classified.code === 'permission-denied') {
        throw new Error(
          'Your submission was rejected by Firestore security rules (permission-denied). Please verify you are signed in with your student account and that the latest Firestore rules are published.'
        );
      }
      if (classified.code === 'unauthenticated') {
        throw new Error(
          'Your sign-in session expired (unauthenticated). Please sign in again before submitting.'
        );
      }
      if (classified.code === 'failed-precondition') {
        throw new Error(
          `Database precondition failed (failed-precondition): ${classified.message}`
        );
      }
      if (classified.code === 'unavailable' || classified.code === 'network-error') {
        throw new Error(
          `Database is temporarily unreachable (${classified.code}): ${classified.message}. Please retry shortly.`
        );
      }
      if (classified.code === 'deadline-exceeded' || classified.code === 'client-timeout') {
        throw new Error(
          `Your submission was NOT acknowledged by Firestore (${classified.code}). Please verify Cloud Firestore connectivity and click Submit again.`
        );
      }
      throw new Error(
        `Your submission was NOT saved to the live database (${classified.code}): ${classified.message}`
      );
    }

    logDbDiagnostic('info', 'Write acknowledged', {
      operation: savedInFirestore ? 'setDoc/updateDoc' : 'POST /api/submissions',
      path: `submissions/${targetSubId}`,
      uid: currentUid,
      extra: {
        taskNumber: taskNum,
        attemptNumber: newSub.attemptNumber || 1,
        storage: savedInFirestore ? 'firestore+server' : 'server',
      },
    });

    const authoritativeSub: TaskSubmission = newSub;

    // Persist confirmed submission to local caches only AFTER database acknowledges the write
    const userSubs = this.getLocal<TaskSubmission[]>(`submissions_${authoritativeSub.userId}`, []);
    const filteredUserSubs = userSubs.filter(
      (s) =>
        !(
          s.userId === authoritativeSub.userId &&
          isSameDomain(
            s.domainId,
            authoritativeSub.domainId,
            s.domainName,
            authoritativeSub.domainName
          ) &&
          Number(s.taskNumber) === taskNum
        ) && s.id !== authoritativeSub.id
    );
    filteredUserSubs.unshift(authoritativeSub);
    this.setLocal(`submissions_${authoritativeSub.userId}`, filteredUserSubs);
    this.setLocal(`sub_${authoritativeSub.id}`, authoritativeSub);
    this.setLocal(`submission_${authoritativeSub.userId}_task_${taskNum}`, authoritativeSub);

    const allSubs = this.getLocal<TaskSubmission[]>('submissions', []);
    const filteredAll = allSubs.filter(
      (s) =>
        !(
          s.userId === authoritativeSub.userId &&
          isSameDomain(
            s.domainId,
            authoritativeSub.domainId,
            s.domainName,
            authoritativeSub.domainName
          ) &&
          Number(s.taskNumber) === taskNum
        ) && s.id !== authoritativeSub.id
    );
    filteredAll.unshift(authoritativeSub);
    this.setLocal('submissions', filteredAll);

    // Sync submission directly to the backend for manual administrator review (no AI evaluation trigger).
    const syncSubmissionToBackend = async () => {
      const submissionBody = {
        ...authoritativeSub,
        status: 'submitted',
        isManuallyVerified: false,
        maxMarks:
          Number.isFinite(Number((taskDetails as any)?.maxMarks)) &&
          Number((taskDetails as any)?.maxMarks) > 0
            ? Number((taskDetails as any).maxMarks)
            : 100,
      };
      const attemptSync = async () => {
        const headers = await this.getAuthHeaders();
        const resp = await fetchWithTimeout(
          '/api/submissions',
          {
            method: 'POST',
            headers,
            body: JSON.stringify(submissionBody),
          },
          15000
        );
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status}`);
        }
        return resp;
      };

      try {
        await attemptSync();
        return;
      } catch (firstErr) {
        console.warn('[SUBMISSION] Primary backend sync failed, retrying once:', {
          submissionId: authoritativeSub.id,
          error: (firstErr as Error)?.message || String(firstErr),
        });
      }

      await new Promise((resolve) => setTimeout(resolve, 1000));

      try {
        await attemptSync();
      } catch (retryErr) {
        console.warn('[SUBMISSION] Retry backend sync failed:', {
          submissionId: authoritativeSub.id,
          error: (retryErr as Error)?.message || String(retryErr),
        });
      }
    };

    void syncSubmissionToBackend();

    this.emit(`submissions_${authoritativeSub.userId}`, filteredUserSubs);
    this.emit('submissions', filteredAll);
    this.emit('submission_created', authoritativeSub);
    this.emit('submission_updated', authoritativeSub);

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('virintern_submission_created', { detail: authoritativeSub }));
      window.dispatchEvent(new CustomEvent('virintern_submission_updated', { detail: authoritativeSub }));
    }

    console.info('[SUBMISSION] Submission status updated', {
      docId: authoritativeSub.id,
      status: authoritativeSub.status,
      attemptNumber: authoritativeSub.attemptNumber || 1,
    });

    // Non-fatal notifications (never fail an already-confirmed submission)
    try {
      const attemptSuffix = `v${authoritativeSub.attemptNumber || 1}`;
      await this.addNotification({
        userId: authoritativeSub.userId,
        title: `Task ${authoritativeSub.taskNumber} Submitted for Admin Review ⏳`,
        message: `Your project submission for Task ${authoritativeSub.taskNumber} has been received and is queued for manual verification by the VirIntern Admin team. Once approved, your score, feedback, and leaderboard points will be assigned.`,
        type: 'submission_received',
        recipientRole: 'student',
        eventKey: `submission_received_${authoritativeSub.id}_${attemptSuffix}`,
        link: 'dashboard',
      });
      await this.notifyAdmins({
        title: `New Task ${authoritativeSub.taskNumber} Submission Pending Review`,
        message: `${authoritativeSub.userName || 'Student'} submitted Task ${authoritativeSub.taskNumber} (${authoritativeSub.domainName || authoritativeSub.domainId || 'Internship'}).`,
        type: 'admin_submission_pending',
        actorId: authoritativeSub.userId,
        eventKey: `admin_submission_pending_${authoritativeSub.id}_${attemptSuffix}`,
        link: 'admin',
      });
    } catch {}

    return { submission: authoritativeSub, evaluation: undefined };
  }

  // -------------------------------------------------------------
  // AI EVALUATION & LEADERBOARD METHODS
  // -------------------------------------------------------------

  public async getEvaluations(userId?: string): Promise<TaskEvaluationRecord[]> {
    const serverPromise = (async (): Promise<TaskEvaluationRecord[]> => {
      try {
        const url = userId ? `/api/evaluations/user/${encodeURIComponent(userId)}` : '/api/evaluations';
        const headers = await this.getAuthHeaders();
        const res = await fetch(url, { headers });
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data.evaluations)) return data.evaluations;
        }
      } catch {}
      return [];
    })();

    const firestorePromise = (async (): Promise<TaskEvaluationRecord[]> => {
      try {
        const ref = collection(db, 'evaluations');
        const q = userId ? query(ref, where('userId', '==', userId)) : ref;
        const snap = await withTimeout(getDocs(q), 5000);
        const list: TaskEvaluationRecord[] = [];
        snap.forEach(d => list.push(d.data() as TaskEvaluationRecord));
        return list;
      } catch {
        return [];
      }
    })();

    const [serverRes, fsRes] = await Promise.allSettled([serverPromise, firestorePromise]);
    const serverList = serverRes.status === 'fulfilled' ? serverRes.value : [];
    const fsList = fsRes.status === 'fulfilled' ? fsRes.value : [];

    const map = new Map<string, TaskEvaluationRecord>();
    for (const item of [...fsList, ...serverList]) {
      const id = item?.evaluationId || item?.submissionId;
      if (!id) continue;
      const existing = map.get(id);
      if (!existing || new Date(item.evaluatedAt || 0).getTime() >= new Date(existing.evaluatedAt || 0).getTime()) {
        map.set(id, item);
      }
    }

    if (map.size > 0) {
      const merged = Array.from(map.values()).sort(
        (a, b) => new Date(b.evaluatedAt || 0).getTime() - new Date(a.evaluatedAt || 0).getTime()
      );
      if (!userId) {
        this.setLocal('evaluations', merged);
      }
      return merged;
    }

    const local = this.getLocal<TaskEvaluationRecord[]>('evaluations', []);
    return userId ? local.filter(e => e.userId === userId) : local;
  }

  public subscribeEvaluations(callback: (evals: TaskEvaluationRecord[]) => void, userId?: string): () => void {
    let disposed = false;
    const cached = this.getLocal<TaskEvaluationRecord[]>('evaluations', []);
    if (cached.length > 0) {
      callback(userId ? cached.filter(e => e.userId === userId) : cached);
    }

    const refresh = () => {
      this.getEvaluations(userId).then(list => {
        if (!disposed) callback(list);
      }).catch(() => {});
    };
    refresh();

    const unsubFirestore = this.subscribeSharedFirestore(
      userId ? `evaluations_user:${userId}` : 'evaluations_all',
      () => {
        const ref = collection(db, 'evaluations');
        return userId ? query(ref, where('userId', '==', userId)) : ref;
      },
      () => {
        if (!disposed) refresh();
      }
    );

    const unsubVer = this.on('submission_verified', refresh);
    const unsubUpd = this.on('submission_updated', refresh);
    return () => {
      disposed = true;
      unsubVer();
      unsubUpd();
      unsubFirestore();
    };
  }

  public async getEvaluation(evaluationId: string): Promise<TaskEvaluationRecord | null> {
    try {
      const headers = await this.getAuthHeaders();
      const res = await fetch(`/api/evaluations/${evaluationId}`, { headers });
      if (res.ok) {
        const data = await res.json();
        if (data.evaluation) return data.evaluation;
      }
    } catch (e) {}

    try {
      const ref = safeDoc('evaluations', evaluationId);
      if (ref) {
        const snap = await withTimeout(getDoc(ref), 4000);
        if (snap.exists()) return snap.data() as TaskEvaluationRecord;
      }
    } catch {}

    return this.getLocal<TaskEvaluationRecord | null>(`eval_${evaluationId}`, null);
  }

  public async getEvaluationForSubmission(submissionId: string): Promise<TaskEvaluationRecord | null> {
    try {
      const headers = await this.getAuthHeaders();
      const res = await fetch(`/api/evaluations/submission/${submissionId}`, { headers });
      if (res.ok) {
        const data = await res.json();
        if (data.evaluation) return data.evaluation;
      }
    } catch (e) {}

    try {
      const ref = safeDoc('evaluations', `eval_${submissionId}`);
      if (ref) {
        const snap = await withTimeout(getDoc(ref), 4000);
        if (snap.exists()) return snap.data() as TaskEvaluationRecord;
      }
    } catch {}

    const localSub = this.getLocal<TaskEvaluationRecord | null>(`eval_sub_${submissionId}`, null);
    if (localSub) return localSub;

    const all = this.getLocal<TaskEvaluationRecord[]>('evaluations', []);
    return all.find(e => e.submissionId === submissionId) || null;
  }

  private isExcludedFromStudentLeaderboard(user?: Partial<UserProfile> | null, email?: string, uid?: string): boolean {
    if (user?.role === 'admin' || user?.role === 'company') return true;
    const targetUid = uid || user?.uid;
    const cleanEmail = (email || user?.email || '').toLowerCase().trim();
    if (isAuthorizedAdmin(targetUid, cleanEmail)) return true;
    return false;
  }

  public async getLeaderboard(filter: string = 'overall', domainId?: string): Promise<LeaderboardRecord[]> {
    // Query server + Firestore leaderboard + merged real approved submissions so standings stay 100% live across containers
    const serverPromise = (async (): Promise<LeaderboardRecord[]> => {
      try {
        const params = new URLSearchParams({ filter });
        if (domainId) params.append('domainId', domainId);
        const res = await fetch(`/api/leaderboard?${params.toString()}`);
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data.leaderboard)) return data.leaderboard;
        }
      } catch {}
      return [];
    })();

    const fsLeaderboardPromise = (async (): Promise<LeaderboardRecord[]> => {
      if (!(await canQueryFirestoreWithAuth())) return [];
      const availability = await checkFirestoreServiceAvailability();
      if (!availability.available) return [];
      try {
        const snap = await withTimeout(getDocs(collection(db, 'leaderboard')), 5000);
        const list: LeaderboardRecord[] = [];
        snap.forEach(d => list.push(d.data() as LeaderboardRecord));
        return list;
      } catch {
        return [];
      }
    })();

    const [serverRes, fsLbRes, allUsers, allSubs, allDomains] = await Promise.all([
      serverPromise,
      fsLeaderboardPromise,
      this.getAllUsers(),
      this.getSubmissions(),
      this.getDomains()
    ]);

    const filteredStudents = allUsers.filter(u => !this.isExcludedFromStudentLeaderboard(u));

    const userMap = new Map<string, {
      userId: string;
      userName: string;
      userEmail?: string;
      userPhoto?: string;
      domainId?: string;
      domainName?: string;
      passedSubs: TaskSubmission[];
    }>();

    const nowMs = Date.now();
    const weekMs = 7 * 24 * 60 * 60 * 1000;
    const monthMs = 30 * 24 * 60 * 60 * 1000;

    for (const sub of allSubs) {
      if (sub.status !== 'approved') continue;
      const u = filteredStudents.find(x => x.uid === sub.userId);
      if (this.isExcludedFromStudentLeaderboard(u, sub.userEmail, sub.userId)) continue;

      const subTime = new Date(sub.reviewedAt || sub.submittedAt || 0).getTime();
      if (filter === 'weekly' && nowMs - subTime > weekMs) continue;
      if (filter === 'monthly' && nowMs - subTime > monthMs) continue;

      if (!userMap.has(sub.userId)) {
        const dName = sub.domainName || allDomains.find(d => d.id === sub.domainId || d.slug === sub.domainId)?.name || 'Virtual Internship';
        userMap.set(sub.userId, {
          userId: sub.userId,
          userName: u?.name || sub.userName || 'Intern',
          userEmail: u?.email || sub.userEmail,
          userPhoto: u?.photoURL,
          domainId: sub.domainId || u?.selectedDomain,
          domainName: dName,
          passedSubs: []
        });
      }
      const uData = userMap.get(sub.userId)!;
      if (!uData.passedSubs.some(s => Number(s.taskNumber) === Number(sub.taskNumber) && isSameDomain(s.domainId, sub.domainId, s.domainName, sub.domainName))) {
        uData.passedSubs.push(sub);
      }
    }

    const computedMap = new Map<string, LeaderboardRecord>();
    for (const u of userMap.values()) {
      let totalPoints = 0;
      let totalScore = 0;
      let beginnerTasks = 0;
      let intermediateTasks = 0;
      let advancedTasks = 0;

      for (const sub of u.passedSubs) {
        const score = sub.rubricScore ?? 85;
        totalScore += score;
        const diff = (sub.level || 'Intermediate').toLowerCase();
        let maxPts = 150;
        if (diff === 'beginner' || diff === 'easy') { maxPts = 100; beginnerTasks++; }
        else if (diff === 'advanced' || diff === 'hard') { maxPts = 200; advancedTasks++; }
        else { intermediateTasks++; }
        totalPoints += Math.round((score / 100) * maxPts);
      }

      const tasksCompleted = u.passedSubs.length;
      const averageScore = tasksCompleted > 0 ? Math.round(totalScore / tasksCompleted) : 0;

      const badges: string[] = [];
      if (tasksCompleted >= 5) badges.push('Capstone Graduate 🎓');
      if (advancedTasks >= 1) badges.push('Advanced Pioneer ⚡');
      if (averageScore >= 95) badges.push('Mastery Score 🌟');
      else if (averageScore >= 85) badges.push('Top Scorer 🎯');
      if (totalPoints >= 500) badges.push('Grandmaster 🏆');
      else if (totalPoints >= 300) badges.push('Senior Fellow ⚡');
      else if (totalPoints >= 100) badges.push('Rising Intern 🌱');

      computedMap.set(u.userId, {
        userId: u.userId,
        userName: u.userName,
        userEmail: u.userEmail,
        userPhoto: u.userPhoto,
        domainId: u.domainId,
        domainName: u.domainName,
        totalPoints,
        tasksCompleted,
        averageScore,
        beginnerCompleted: beginnerTasks,
        intermediateCompleted: intermediateTasks,
        advancedCompleted: advancedTasks,
        badges,
        rank: 0,
        updatedAt: new Date().toISOString()
      });
    }

    // Merge server & Firestore leaderboard records so any verified student from either source appears cleanly
    const mergedMap = new Map<string, LeaderboardRecord>(computedMap);
    for (const r of [...fsLbRes, ...serverRes]) {
      if (!r || !r.userId) continue;
      if (this.isExcludedFromStudentLeaderboard(null, r.userEmail, r.userId)) continue;
      const existing = mergedMap.get(r.userId);
      if (!existing || (filter === 'overall' && (r.totalPoints || 0) > (existing.totalPoints || 0))) {
        mergedMap.set(r.userId, r);
      }
    }

    let records = Array.from(mergedMap.values());
    if (domainId && domainId !== 'all') {
      records = records.filter(r => isSameDomain(r.domainId, domainId, r.domainName, domainId));
    }

    records.sort((a, b) => {
      if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
      if (b.averageScore !== a.averageScore) return b.averageScore - a.averageScore;
      if ((b.advancedCompleted || 0) !== (a.advancedCompleted || 0)) return (b.advancedCompleted || 0) - (a.advancedCompleted || 0);
      return (b.tasksCompleted || 0) - (a.tasksCompleted || 0);
    });

    records.forEach((r, idx) => {
      r.rank = idx + 1;
    });

    if (filter === 'overall' && (!domainId || domainId === 'all')) {
      this.setLocal('leaderboard', records);
    }
    return records;
  }

  public subscribeLeaderboard(
    filter: string = 'overall',
    domainId: string | undefined,
    callback: (records: LeaderboardRecord[]) => void
  ): () => void {
    this.ensureLiveEvents();

    let disposed = false;
    let refreshTimer: any = null;
    const refresh = () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        this.getLeaderboard(filter, domainId).then((list) => {
          if (!disposed) callback(list);
        }).catch(() => {});
      }, 100);
    };

    if (filter === 'overall' && (!domainId || domainId === 'all')) {
      const cached = this.getLocal<LeaderboardRecord[]>('leaderboard', []);
      if (cached.length > 0) callback(cached);
    }

    refresh();

    const unsubFsLb = this.subscribeSharedFirestore(
      'leaderboard_all',
      () => collection(db, 'leaderboard'),
      () => {
        if (!disposed) refresh();
      }
    );

    const unsubLb = this.on('leaderboard_updated', refresh);
    const unsubVer = this.on('submission_verified', refresh);
    const unsubSub = this.on('submission_updated', refresh);
    const unsubUser = this.on('user_updated', refresh);

    const handleWindowEvent = () => refresh();
    if (typeof window !== 'undefined') {
      window.addEventListener('virintern_leaderboard_updated', handleWindowEvent);
      window.addEventListener('virintern_submission_updated', handleWindowEvent);
    }

    const pollInterval = setInterval(refresh, 4000);

    return () => {
      disposed = true;
      if (refreshTimer) clearTimeout(refreshTimer);
      clearInterval(pollInterval);
      unsubFsLb();
      unsubLb();
      unsubVer();
      unsubSub();
      unsubUser();
      if (typeof window !== 'undefined') {
        window.removeEventListener('virintern_leaderboard_updated', handleWindowEvent);
        window.removeEventListener('virintern_submission_updated', handleWindowEvent);
      }
    };
  }

  public async getUserPerformance(userId: string): Promise<any> {
    try {
      const headers = await this.getAuthHeaders();
      const res = await fetch(`/api/performance/${userId}`, { headers });
      if (res.ok) {
        const data = await res.json();
        if (data.performance && data.performance.tasksCompleted > 0) return data.performance;
      }
    } catch (e) {}

    const evals = await this.getEvaluations(userId);
    const passed = evals.filter(e => e.status === 'passed');
    return {
      userId,
      totalPoints: passed.reduce((acc, curr) => acc + (curr.earnedPoints || 0), 0),
      currentRank: 1,
      tasksCompleted: passed.length,
      averageScore: passed.length > 0 ? Math.round(passed.reduce((acc, curr) => acc + curr.totalScore, 0) / passed.length) : 0,
      beginnerTasks: passed.filter(e => e.difficulty === 'Beginner').length,
      intermediateTasks: passed.filter(e => e.difficulty === 'Intermediate').length,
      advancedTasks: passed.filter(e => e.difficulty === 'Advanced').length,
      badges: passed.length > 0 ? ['Rising Intern 🌱'] : [],
      recentEvaluations: evals.slice(0, 5),
      progressOverTime: evals.map(e => ({
        taskId: e.taskId,
        score: e.totalScore,
        points: e.earnedPoints || 0,
        date: e.evaluatedAt,
        status: e.status
      }))
    };
  }

  public async overrideEvaluation(
    adminId: string,
    evaluationId: string,
    submissionId: string,
    newScore: number,
    reason: string,
    newStatus?: 'passed' | 'revision_required'
  ): Promise<any> {
    try {
      const headers = await this.getAuthHeaders();
      const res = await fetch('/api/admin/override-evaluation', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          adminId,
          evaluationId,
          submissionId,
          newScore,
          reason,
          newStatus
        })
      });
      if (res.ok) {
        const data = await res.json();
        if (data.evaluation) {
          const evalRef = safeDoc('evaluations', data.evaluation.evaluationId);
          if (evalRef) setDoc(evalRef, cleanFirestoreData(data.evaluation), { merge: true }).catch(() => {});
        }
        if (data.auditLog) {
          const logRef = safeDoc('auditLogs', data.auditLog.id);
          if (logRef) setDoc(logRef, cleanFirestoreData(data.auditLog), { merge: true }).catch(() => {});
        }
        if (Array.isArray(data.leaderboard)) {
          this.setLocal('leaderboard', data.leaderboard);
          for (const entry of data.leaderboard) {
            const lbRef = safeDoc('leaderboard', entry.userId);
            if (lbRef) {
              const { userEmail: _omitEmail, ...sanitizedLb } = entry as any;
              setDoc(lbRef, cleanFirestoreData(sanitizedLb), { merge: true }).catch(() => {});
            }
          }
        }
        this.emit('leaderboard_updated', data.leaderboard || []);
        this.emit('submission_updated', data.evaluation);
        this.emit('submission_verified', data);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('virintern_leaderboard_updated', { detail: data.leaderboard }));
          window.dispatchEvent(new CustomEvent('virintern_submission_updated', { detail: data.evaluation }));
        }
        return data;
      }
    } catch (e) {}
    return { success: false };
  }

  public async flagSubmission(adminId: string, submissionId: string, reason: string): Promise<any> {
    try {
      const headers = await this.getAuthHeaders();
      const res = await fetch('/api/admin/flag-submission', {
        method: 'POST',
        headers,
        body: JSON.stringify({ adminId, submissionId, reason })
      });
      const subRef = safeDoc('submissions', submissionId);
      if (subRef) {
        setDoc(subRef, { isSuspicious: true, suspiciousReason: reason }, { merge: true }).catch(() => {});
      }
      if (res.ok) {
        const data = await res.json();
        if (data.auditLog) {
          const logRef = safeDoc('auditLogs', data.auditLog.id);
          if (logRef) setDoc(logRef, cleanFirestoreData(data.auditLog), { merge: true }).catch(() => {});
        }
        return data;
      }
    } catch (e) {}
    return { success: false };
  }

  public async getAuditLogs(): Promise<AuditLogRecord[]> {
    const serverPromise = (async (): Promise<AuditLogRecord[]> => {
      try {
        const headers = await this.getAuthHeaders();
        const res = await fetch('/api/admin/audit-logs', { headers });
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data.logs)) return data.logs;
        }
      } catch {}
      return [];
    })();

    const firestorePromise = (async (): Promise<AuditLogRecord[]> => {
      const availability = await checkFirestoreServiceAvailability();
      if (!availability.available) return [];
      try {
        const snap = await withTimeout(getDocs(collection(db, 'auditLogs')), 5000);
        const list: AuditLogRecord[] = [];
        snap.forEach(d => list.push({ ...(d.data() as AuditLogRecord), id: (d.data() as any).id || d.id }));
        return list;
      } catch {
        return [];
      }
    })();

    const [serverRes, fsRes] = await Promise.allSettled([serverPromise, firestorePromise]);
    const serverLogs = serverRes.status === 'fulfilled' ? serverRes.value : [];
    const fsLogs = fsRes.status === 'fulfilled' ? fsRes.value : [];

    const map = new Map<string, AuditLogRecord>();
    for (const item of [...fsLogs, ...serverLogs]) {
      if (!item || !item.id) continue;
      map.set(item.id, item);
    }

    if (map.size > 0) {
      const merged = Array.from(map.values()).sort(
        (a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime()
      );
      this.setLocal('audit_logs', merged);
      return merged;
    }
    return this.getLocal<AuditLogRecord[]>('audit_logs', []);
  }

  public subscribeAuditLogs(callback: (logs: AuditLogRecord[]) => void): () => void {
    let disposed = false;
    const cached = this.getLocal<AuditLogRecord[]>('audit_logs', []);
    if (cached.length > 0) callback(cached);

    const refresh = () => {
      this.getAuditLogs().then(logs => {
        if (!disposed) callback(logs);
      }).catch(() => {});
    };
    refresh();

    const unsubFirestore = this.subscribeSharedFirestore(
      'audit_logs_all',
      () => collection(db, 'auditLogs'),
      () => {
        if (!disposed) refresh();
      },
      undefined,
      { requireAvailabilityCheck: true }
    );

    const unsubEvent = this.on('audit_logs', (logs) => {
      if (!disposed && Array.isArray(logs)) callback(logs);
    });

    return () => {
      disposed = true;
      unsubEvent();
      unsubFirestore();
    };
  }

  public subscribeSubmissions(userId: string | undefined, callback: (subs: TaskSubmission[]) => void): () => void {
    this.ensureLiveEvents();

    let disposed = false;
    let lastFirestoreSubs: TaskSubmission[] = [];

    const getFiltered = () => {
      if (userId) {
        return this.getLocal<TaskSubmission[]>(`submissions_${userId}`, []);
      }
      return this.getLocal<TaskSubmission[]>('submissions', []);
    };
    callback(getFiltered());

    const syncAll = () => {
      this.getSubmissions(userId).then(subs => {
        if (!disposed && subs) {
          callback(subs);
        }
      }).catch(() => {});
    };

    syncAll();

    // Shared real-time Firestore listener when Cloud Firestore API is available
    const unsubFirestore = this.subscribeSharedFirestore(
      userId ? `submissions_user:${userId}` : 'submissions_all',
      () => {
        const subCollection = collection(db, 'submissions');
        return userId ? query(subCollection, where('userId', '==', userId)) : subCollection;
      },
      (snap) => {
        if (disposed) return;
        const fsSubs: TaskSubmission[] = [];
        snap.forEach((d: any) => fsSubs.push(this.normalizeSubmission(d.data(), d.id)));
        if (!userId && typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('virintern_submissions_loaded'));
        }
        lastFirestoreSubs = fsSubs;
        const localSubs = getFiltered();
        const merged = this.mergeSubmissionsList(localSubs, fsSubs);
        const channelKey = userId ? `submissions_${userId}` : 'submissions';
        this.setLocal(channelKey, merged);
        callback(merged);
      },
      (err) => {
        const classified = classifyFirestoreError(err);
        console.warn(
          'Firestore submissions listener fallback:',
          classified.code,
          classified.message
        );
        if (!userId && typeof window !== 'undefined' && classified.code !== 'service-disabled') {
          window.dispatchEvent(
            new CustomEvent('virintern_submissions_load_error', {
              detail: {
                operation: 'onSnapshot',
                path: 'submissions',
                code: classified.code,
                message: classified.message,
              },
            })
          );
        }
      },
      { requireAvailabilityCheck: true }
    );

    const channel = userId ? `submissions_${userId}` : 'submissions';
    const unsubLocal = this.on(channel, (data) => {
      if (!disposed && Array.isArray(data)) {
        const merged = lastFirestoreSubs.length > 0 ? this.mergeSubmissionsList(data, lastFirestoreSubs) : data;
        callback(merged);
      }
    });

    const unsubCreated = this.on('submission_created', syncAll);
    const unsubUpdated = this.on('submission_updated', syncAll);
    const unsubVerified = this.on('submission_verified', syncAll);

    const handleSubUpdated = () => {
      this.getSubmissions(userId).then(subs => {
        if (!disposed && subs) callback(subs);
      }).catch(() => {
        if (!disposed) callback(getFiltered());
      });
    };

    const handleStorageEvent = (e: StorageEvent) => {
      if (e.key === 'virintern_data_submissions' || e.key === `virintern_data_submissions_${userId}` || e.key === null) {
        handleSubUpdated();
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('virintern_submission_updated', handleSubUpdated);
      window.addEventListener('virintern_submission_created', handleSubUpdated);
      window.addEventListener('storage', handleStorageEvent);
    }

    // Active 3-second background polling fallback to guarantee 100% cross-session sync
    const pollInterval = setInterval(syncAll, 3000);

    return () => {
      disposed = true;
      clearInterval(pollInterval);
      unsubFirestore();
      unsubLocal();
      unsubCreated();
      unsubUpdated();
      unsubVerified();
      if (typeof window !== 'undefined') {
        window.removeEventListener('virintern_submission_updated', handleSubUpdated);
        window.removeEventListener('virintern_submission_created', handleSubUpdated);
        window.removeEventListener('storage', handleStorageEvent);
      }
    };
  }

  // SYSTEM SETTINGS
  public async getSettings(): Promise<SystemSettings> {
    const local = {
      ...DEFAULT_SETTINGS,
      ...this.getLocal<Partial<SystemSettings>>('system_settings', DEFAULT_SETTINGS),
    };
    try {
      const snap = await getDoc(doc(db, 'settings', 'global'));
      if (snap.exists()) {
        const data = { ...DEFAULT_SETTINGS, ...(snap.data() as Partial<SystemSettings>) };
        this.setLocal('system_settings', data);
        return data;
      }
    } catch {}
    return local;
  }

  public async saveSettings(settings: SystemSettings): Promise<void> {
    const merged: SystemSettings = { ...DEFAULT_SETTINGS, ...settings };
    this.setLocal('system_settings', merged);
    this.emit('system_settings', merged);
    await setDoc(doc(db, 'settings', 'global'), cleanFirestoreData(merged));
  }

  public subscribeSettings(callback: (settings: SystemSettings) => void): () => void {
    let disposed = false;
    const unsubEvent = this.on('system_settings', (val) => {
      if (!disposed) callback({ ...DEFAULT_SETTINGS, ...val });
    });
    this.getSettings().then((val) => {
      if (!disposed) callback({ ...DEFAULT_SETTINGS, ...val });
    });
    const unsubFirestore = this.subscribeSharedFirestore(
      'settings_global',
      () => doc(db, 'settings', 'global'),
      (snap) => {
        if (!disposed && snap.exists()) {
          const remote: SystemSettings = {
            ...DEFAULT_SETTINGS,
            ...(snap.data() as Partial<SystemSettings>),
          };
          this.setLocal('system_settings', remote);
          callback(remote);
        }
      }
    );
    return () => {
      disposed = true;
      unsubEvent();
      unsubFirestore();
    };
  }

  // REVIEW SUBMISSION (Admin operation)
  public async reviewSubmission(
    submissionId: string,
    decision: 'approved' | 'revision_required' | 'rejected',
    scoreOrFeedback?: number | string,
    feedbackOrReviewer?: string,
    rubricBreakdown?: Record<string, number>,
    reviewedByInput?: string
  ): Promise<void> {
    const all = await this.getSubmissions();
    let target: TaskSubmission | undefined = all.find(
      s => s.id === submissionId || s.submissionId === submissionId || (s.id && submissionId && (s.id.includes(submissionId) || submissionId.includes(s.id)))
    );
    if (!target) {
      const localSubs = this.getLocal<TaskSubmission[]>('submissions', []);
      target = localSubs.find(
        s => s.id === submissionId || s.submissionId === submissionId || (s.id && submissionId && (s.id.includes(submissionId) || submissionId.includes(s.id)))
      );
    }
    if (!target) {
      const cachedSub = this.getLocal<TaskSubmission | null>(`sub_${submissionId}`, null);
      if (cachedSub) target = cachedSub;
    }
    if (!target) {
      try {
        const fsRef = safeDoc('submissions', submissionId);
        if (fsRef) {
          const snap = await withTimeout(getDoc(fsRef), 5000);
          if (snap.exists()) {
            target = this.normalizeSubmission(snap.data(), snap.id);
          }
        }
      } catch {}
    }
    if (!target) {
      throw new Error('Could not find the student submission record to verify. Please click Sync Live and try again.');
    }

    target.id = target.id || target.submissionId || submissionId;
    target.submissionId = target.submissionId || target.id;
    target.taskNumber = Number(target.taskNumber || 1);

    let score = decision === 'approved' ? 90 : decision === 'revision_required' ? 60 : 35;
    let feedback = '';
    let reviewedBy = 'VirIntern Mentor';

    if (typeof scoreOrFeedback === 'number') {
      score = scoreOrFeedback;
      feedback = feedbackOrReviewer || '';
      reviewedBy = reviewedByInput || 'VirIntern Mentor';
    } else if (typeof scoreOrFeedback === 'string') {
      feedback = scoreOrFeedback;
      reviewedBy = feedbackOrReviewer || 'VirIntern Mentor';
    }

    score = Math.max(0, Math.min(100, Math.round(Number(score) || 0)));
    feedback = String(feedback || '').slice(0, 5000);
    reviewedBy = String(reviewedBy || 'VirIntern Mentor').slice(0, 150);

    const nowIso = new Date().toISOString();
    target.status = decision;
    target.rubricScore = score;
    target.adminFeedback = feedback;
    target.reviewedAt = nowIso;
    target.reviewedBy = reviewedBy;
    target.isManuallyVerified = true;

    const diff = (target.level || 'Intermediate').toLowerCase();
    let maxPoints = 150;
    if (diff === 'beginner' || diff === 'easy') maxPoints = 100;
    else if (diff === 'advanced' || diff === 'hard') maxPoints = 200;
    const earnedPoints = decision === 'approved' ? Math.round((score / 100) * maxPoints) : 0;

    const rawEvalId = target.evaluationId || `eval_${target.id}`;
    const evalId = String(rawEvalId).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
    target.evaluationId = evalId;

    const evalRecord: TaskEvaluationRecord = {
      evaluationId: evalId,
      submissionId: target.id,
      userId: target.userId,
      userName: target.userName,
      userEmail: target.userEmail,
      taskId: target.taskId || target.projectId || `task-${target.taskNumber}`,
      taskNumber: target.taskNumber,
      domainId: target.domainId,
      domainName: target.domainName,
      difficulty: target.level || 'Intermediate',
      totalScore: score,
      criteriaScores: rubricBreakdown || {
        functionality: Math.round(score * 0.35),
        requirements: Math.round(score * 0.25),
        quality: Math.round(score * 0.20),
        documentation: Math.round(score * 0.10),
        errorHandling: Math.round(score * 0.05),
        originality: Math.round(score * 0.05)
      },
      requirementResults: [
        {
          requirement: 'Manual Admin Verification',
          status: decision === 'approved' ? 'passed' : 'failed',
          feedback: feedback || (decision === 'approved' ? 'All deliverables manually verified and accepted by administrator' : 'Revision required')
        }
      ],
      strengths: decision === 'approved' ? [feedback || 'Verified and approved by admin mentor'] : [],
      weaknesses: decision !== 'approved' ? [feedback || 'Milestone revision required'] : [],
      detectedIssues: [],
      improvementSuggestions: [feedback || 'Continue following internship milestones'],
      confidence: 1.0,
      status: decision === 'approved' ? 'passed' : 'revision_required',
      evaluatedAt: nowIso,
      evaluatorType: 'ADMIN_OVERRIDE',
      earnedPoints
    };

    const evals = this.getLocal<TaskEvaluationRecord[]>('evaluations', []);
    const filteredEvals = evals.filter(e => e.evaluationId !== evalId);
    filteredEvals.unshift(evalRecord);
    this.setLocal('evaluations', filteredEvals);
    this.setLocal(`eval_${evalId}`, evalRecord);
    this.setLocal(`eval_sub_${target.id}`, evalRecord);

    const activeAdminUid = auth.currentUser?.uid || ADMIN_UID;

    // 2. Update local submissions stores immediately
    const idx = all.findIndex(s => s.id === target!.id || s.submissionId === target!.id);
    if (idx >= 0) {
      all[idx] = { ...target };
    } else {
      all.unshift({ ...target });
    }
    this.setLocal('submissions', all);
    this.setLocal(`sub_${target.id}`, target);
    this.setLocal(`submission_${target.userId}_task_${target.taskNumber}`, target);
    this.setLocal(
      `submissions_${target.userId}`,
      all.filter(s => s.userId === target!.userId)
    );
    this.emit('submissions', all);
    if (target.userId) {
      this.emit(`submissions_${target.userId}`, all.filter(s => s.userId === target!.userId));
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('virintern_submission_updated', { detail: target }));
    }

    // 3. Update Internship & User progress consistently across all approved milestones for that domain
    let internship = (await this.getInternship(target.userId, target.domainId)) || (await this.getInternship(target.userId));
    if (!internship && target.userId) {
      internship = {
        id: `${target.userId}_${target.domainId || 'tech'}`,
        userId: target.userId,
        domainId: target.domainId || 'tech',
        domainName: target.domainName || 'Virtual Internship',
        startDate: nowIso,
        endDate: new Date(Date.now() + 30 * 86400000).toISOString(),
        status: 'active',
        progress: 0,
        currentTask: 1,
        completedTasks: [],
        createdAt: nowIso,
        updatedAt: nowIso
      };
    }

    let userProfile: UserProfile | null = null;
    if (internship) {
      const domainApprovedNums = all
        .filter(s =>
          s.userId === target!.userId &&
          isSameDomain(s.domainId, internship!.domainId, s.domainName, internship!.domainName) &&
          s.status === 'approved'
        )
        .map(s => Number(s.taskNumber))
        .filter(n => n >= 1 && n <= 5);
      const completedTasks = Array.from(new Set(domainApprovedNums)).sort((a, b) => a - b);
      const newProgress = completedTasks.length * 20;
      internship.completedTasks = completedTasks;
      internship.task1VerificationCompleted = completedTasks.includes(1);
      internship.progress = newProgress;
      internship.currentTask = completedTasks.length >= 5 ? 5 : (completedTasks.length > 0 ? Math.min(5, Math.max(...completedTasks) + 1) : 1);
      internship.status = newProgress >= 100 ? 'completed' : 'active';
      internship.updatedAt = nowIso;

      if (target.domainId) {
        this.setLocal(`internship_${target.userId}_${target.domainId}`, internship);
      }
      this.setLocal(`internship_${target.userId}`, internship);
      this.emit(`internship_${target.userId}`, internship);

      userProfile = (await this.getUserProfile(target.userId)) || this.getLocal<UserProfile | null>(`user_${target.userId}`, null);
      if (!userProfile && target.userId) {
        userProfile = {
          uid: target.userId,
          name: target.userName || (target.userEmail ? target.userEmail.split('@')[0] : 'Intern'),
          email: target.userEmail || '',
          role: 'student',
          selectedDomain: target.domainName || target.domainId,
          referralCode: `VIR${Math.floor(100 + Math.random() * 900)}`,
          internshipStatus: internship.status === 'completed' ? 'completed' : 'active',
          progress: newProgress,
          agreementAccepted: true,
          createdAt: nowIso,
          updatedAt: nowIso
        };
      }
      if (userProfile) {
        userProfile.progress = newProgress;
        userProfile.internshipStatus = newProgress >= 100 ? 'completed' : 'active';
        userProfile.updatedAt = nowIso;
        await this.saveUser(userProfile);
      }

      this.getAuthHeaders()
        .then((headers) =>
          fetch('/api/internships', {
            method: 'POST',
            headers,
            body: JSON.stringify(internship),
          })
        )
        .catch(() => {});
    }

    // 4. Persist verified decision to Firestore (when service enabled) AND Express server backend
    const fsAvailability = await checkFirestoreServiceAvailability();
    let savedInFirestore = false;
    let savedViaServer = false;
    let lastReviewErr: any = null;

    logDbDiagnostic('info', 'Write started', {
      operation: 'reviewSubmission',
      path: `submissions/${target.id}`,
      uid: activeAdminUid,
      extra: { decision, score },
    });

    // Always sync Express verification backend
    try {
      const headers = await this.getAuthHeaders();
      const serverRes = await fetchWithTimeout(
        '/api/admin/verify-submission',
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            adminId: activeAdminUid,
            adminName: reviewedBy,
            submissionId: target.id,
            score,
            status: decision,
            feedback,
            difficulty: target.level,
            userId: target.userId,
            taskNumber: target.taskNumber,
            domainId: target.domainId,
            submission: target,
          }),
        },
        6000
      );
      const serverJson = await serverRes.json().catch(() => ({}));
      if (serverRes.ok && serverJson?.success) {
        savedViaServer = true;
      }
    } catch {}

    if (fsAvailability.available) {
      try {
        const subRef = safeDoc('submissions', target.id);
        const evalRef = safeDoc('evaluations', evalId);
        const intRef = safeDoc('internships', target.userId);
        const safeIntDomId = target.domainId
          ? `${target.userId}_${String(target.domainId).replace(/[^a-zA-Z0-9_-]/g, '_')}`.slice(0, 128)
          : null;
        const intDomRef = safeIntDomId ? safeDoc('internships', safeIntDomId) : null;
        const auditDoc: AuditLogRecord = {
          id: `audit_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
          adminId: activeAdminUid,
          action: 'ADMIN_MANUAL_VERIFICATION',
          targetType: 'SUBMISSION',
          targetId: String(target.id).slice(0, 128),
          newScore: score,
          reason: (feedback || `Admin manually marked as ${decision} with score ${score}/100`).slice(0, 5000),
          timestamp: nowIso,
          metadata: {
            userId: target.userId,
            userName: target.userName,
            taskNumber: target.taskNumber,
            status: decision,
            earnedPoints
          }
        };
        const auditRef = safeDoc('auditLogs', auditDoc.id);

        const userApprovedSubs = all.filter(
          s => s.userId === target!.userId && s.status === 'approved'
        );
        let totalPts = 0;
        let totalScoreSum = 0;
        let bDone = 0;
        let iDone = 0;
        let aDone = 0;
        for (const s of userApprovedSubs) {
          const sScore = Number(s.rubricScore ?? 85);
          totalScoreSum += sScore;
          const d = (s.level || 'Intermediate').toLowerCase();
          let mp = 150;
          if (d === 'beginner' || d === 'easy') { mp = 100; bDone++; }
          else if (d === 'advanced' || d === 'hard') { mp = 200; aDone++; }
          else { iDone++; }
          totalPts += Math.round((sScore / 100) * mp);
        }
        const doneCount = userApprovedSubs.length;
        const avgScore = doneCount > 0 ? Math.round(totalScoreSum / doneCount) : 0;
        const badges: string[] = [];
        if (doneCount >= 5) badges.push('Capstone Graduate 🎓');
        if (aDone >= 1) badges.push('Advanced Pioneer ⚡');
        if (avgScore >= 95) badges.push('Mastery Score 🌟');
        else if (avgScore >= 85) badges.push('Top Scorer 🎯');
        if (totalPts >= 500) badges.push('Grandmaster 🏆');
        else if (totalPts >= 300) badges.push('Senior Fellow ⚡');
        else if (totalPts >= 100) badges.push('Rising Intern 🌱');

        const lbRecord: LeaderboardRecord = {
          userId: target.userId,
          userName: userProfile?.name || target.userName || 'Intern',
          userPhoto: userProfile?.photoURL,
          domainId: target.domainId || userProfile?.selectedDomain,
          domainName: target.domainName,
          totalPoints: totalPts,
          tasksCompleted: doneCount,
          averageScore: avgScore,
          beginnerCompleted: bDone,
          intermediateCompleted: iDone,
          advancedCompleted: aDone,
          badges,
          rank: 0,
          updatedAt: nowIso
        };
        const lbRef = !this.isExcludedFromStudentLeaderboard(userProfile, target.userEmail, target.userId)
          ? safeDoc('leaderboard', target.userId)
          : null;

        const allowedSubmissionFsFields = [
          'id', 'submissionId', 'assignmentId', 'userId', 'userEmail', 'userName',
          'domainId', 'domainName', 'taskId', 'taskNumber', 'projectId', 'projectTitle',
          'level', 'progressionLevel', 'version', 'attemptNumber', 'submissionType',
          'content', 'githubUrl', 'projectUrl', 'fileUrls', 'evaluationId',
          'isSuspicious', 'suspiciousReason', 'repositoryURL', 'driveURL', 'pdfUrl',
          'imageUrl', 'demoURL', 'textResponse', 'codeSnippet', 'fileName',
          'fileDataUri', 'fileType', 'notes', 'offerLetterFileName',
          'offerLetterFileUrl', 'offerLetterVerified', 'youtubeSubscribeProof',
          'youtubeProofText', 'youtubeSubscribedVerified', 'socialProofUrl',
          'socialShareVerified', 'status', 'rubricScore', 'adminFeedback',
          'rubricFeedback', 'decisionReason', 'reviewedBy', 'reviewedAt',
          'verifiedByAdminName', 'verifiedByAdminId', 'isManuallyVerified',
          'aiFeedback', 'submittedAt', 'updatedAt',
        ];
        const fsSubmissionPayload: Record<string, any> = {};
        const subSource = {
          ...target,
          verifiedByAdminId: activeAdminUid,
          verifiedByAdminName: reviewedBy,
          updatedAt: nowIso,
        } as Record<string, any>;
        for (const key of allowedSubmissionFsFields) {
          const val = subSource[key];
          if (val !== undefined && val !== null) {
            if (key === 'notes' || key === 'adminFeedback') {
              fsSubmissionPayload[key] = String(val).slice(0, 5000);
            } else if (key === 'content' || key === 'textResponse') {
              fsSubmissionPayload[key] = String(val).slice(0, 50000);
            } else if (key === 'fileUrls' && Array.isArray(val)) {
              fsSubmissionPayload[key] = val.filter((u) => typeof u === 'string').slice(0, 20);
            } else {
              fsSubmissionPayload[key] = val;
            }
          }
        }

        const allowedInternshipFsFields = [
          'id', 'userId', 'domainId', 'domainName', 'domainSlug', 'startDate', 'endDate',
          'status', 'progress', 'currentTask', 'currentLevel', 'levelProgress',
          'completedTasks', 'task1ProjectCompleted', 'task1VerificationCompleted',
          'capstoneSubmitted', 'capstoneApproved', 'capstoneId',
          'certificateEligible', 'createdAt', 'updatedAt',
        ];
        const cleanInternshipPayload: Record<string, any> = {};
        if (internship) {
          const intSource = internship as Record<string, any>;
          for (const key of allowedInternshipFsFields) {
            if (intSource[key] !== undefined && intSource[key] !== null) {
              cleanInternshipPayload[key] = intSource[key];
            }
          }
        }

        const writes: Promise<any>[] = [];
        // Non-merge setDoc ensures legacy/stray fields never break isValidSubmission/isValidInternship hasOnly checks
        if (subRef) writes.push(setDoc(subRef, cleanFirestoreData(fsSubmissionPayload)));
        if (evalRef) writes.push(setDoc(evalRef, cleanFirestoreData(evalRecord)));
        if (internship && intRef) writes.push(setDoc(intRef, cleanFirestoreData(cleanInternshipPayload)));
        if (internship && intDomRef) writes.push(setDoc(intDomRef, cleanFirestoreData(cleanInternshipPayload)));
        if (auditRef) writes.push(setDoc(auditRef, cleanFirestoreData(auditDoc)));
        if (lbRef) {
          if (doneCount > 0) {
            writes.push(setDoc(lbRef, cleanFirestoreData(lbRecord), { merge: true }));
          } else {
            writes.push(deleteDoc(lbRef).catch(() => {}));
          }
        }

        await withTimeout(Promise.all(writes), 8000);
        savedInFirestore = true;
      } catch (fsErr) {
        lastReviewErr = fsErr;
        const classified = classifyFirestoreError(fsErr);
        logDbDiagnostic('warn', 'Error', {
          operation: 'reviewSubmission',
          path: `submissions/${target.id}`,
          uid: activeAdminUid,
          errorCode: classified.code,
          errorMessage: classified.message,
        });
      }
    }

    if (!savedInFirestore && !savedViaServer) {
      const classified = classifyFirestoreError(lastReviewErr);
      throw new Error(
        `Verification could not be saved (${classified.code}): ${classified.message}. Make sure you are signed in as an authorized admin.`
      );
    }

    logDbDiagnostic('info', 'Write acknowledged', {
      operation: 'reviewSubmission',
      path: `submissions/${target.id}`,
      uid: activeAdminUid,
      extra: { storage: savedInFirestore ? 'firestore+server' : 'server', decision },
    });

    // 5. Notifications & emails for student
    const reviewEventKey = `submission_reviewed_${target.id}_v${target.attemptNumber || 1}_${decision}_${target.reviewedAt || Date.now()}`;
    if (decision === 'approved') {
      await this.addNotification({
        userId: target.userId,
        title: `Task ${target.taskNumber} Approved! 🎉`,
        message: feedback || `Great job! Your submission for Task ${target.taskNumber} was approved (Score: ${score}/100). You've earned +20% progress.`,
        type: 'submission_approved',
        recipientRole: 'student',
        eventKey: reviewEventKey,
        link: 'dashboard',
      }).catch(() => {});

      await this.logEmail({
        to: target.userEmail,
        subject: `Task ${target.taskNumber} Approved - VirIntern`,
        preview: `Congratulations! Your project for Task ${target.taskNumber} was approved. ${target.taskNumber < 5 ? `Task ${target.taskNumber + 1} is now unlocked.` : 'Your internship is 100% complete!'}`,
        type: 'approved'
      });

      if (target.taskNumber < 5) {
        await this.addNotification({
          userId: target.userId,
          title: `Task ${target.taskNumber + 1} Unlocked 🔓`,
          message: `You can now start working on Task ${target.taskNumber + 1}: Check out the instructions on your dashboard.`,
          type: 'task_unlocked',
          recipientRole: 'student',
          eventKey: `task_unlocked_${target.userId}_${target.domainId || 'default'}_t${target.taskNumber + 1}`,
          link: 'dashboard',
        }).catch(() => {});
      } else {
        await this.addNotification({
          userId: target.userId,
          title: `Internship 100% Completed! 🎓`,
          message: `Congratulations! You have completed all 5 milestone projects of your VirIntern virtual internship.`,
          type: 'completed',
          recipientRole: 'student',
          eventKey: `internship_completed_${target.userId}_${target.domainId || 'default'}`,
          link: 'dashboard',
        }).catch(() => {});

        await this.logEmail({
          to: target.userEmail,
          subject: `Congratulations! You Completed Your VirIntern Internship`,
          preview: `You have completed 100% of your internship requirements! Access your completion options and credentials now.`,
          type: 'completion'
        });
      }
    } else {
      await this.addNotification({
        userId: target.userId,
        title: `Task ${target.taskNumber} Requires Changes ⚠️`,
        message: feedback || 'Please review the feedback from your mentor and resubmit your project.',
        type: 'submission_rejected',
        recipientRole: 'student',
        eventKey: reviewEventKey,
        link: 'dashboard',
      }).catch(() => {});

      await this.logEmail({
        to: target.userEmail,
        subject: `Update on Task ${target.taskNumber} Submission`,
        preview: `Your submission requires a few adjustments before approval. Feedback: "${feedback}". You can resubmit anytime from your dashboard.`,
        type: 'rejected'
      });
    }

    this.emit('submissions', all);
    this.emit(`submissions_${target.userId}`, all.filter(s => s.userId === target!.userId));
    this.emit('submission_updated', target);
    this.emit('submission_verified', { submission: target, evaluation: evalRecord });
    this.emit('leaderboard_updated', null);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('virintern_leaderboard_updated', { detail: target }));
    }
    if (internship) {
      this.emit(`internship_${target.userId}`, internship);
    }
    if (userProfile) {
      this.emit(`user_${target.userId}`, userProfile);
      this.emit('all_users', this.getLocal<UserProfile[]>('all_users', []));
    }
  }

  /**
   * Fetch all submissions via the admin-only endpoint so private notes,
   * unpublished drafts, and legacy AI vs manual evaluation metadata are preserved.
   */
  async getAdminSubmissions(): Promise<TaskSubmission[]> {
    const headers = await this.getAuthHeaders();
    const res = await fetchWithTimeout('/api/admin/submissions', { headers, cache: 'no-store' }, 12000);
    const json = await res.json().catch(() => ({}));
    if (res.ok && Array.isArray(json?.submissions)) {
      const normalized = json.submissions.map((s: any) => this.normalizeSubmission(s));
      const existing = this.getLocal<TaskSubmission[]>('submissions', []);
      const merged = this.mergeSubmissionsList(normalized, existing);
      this.setLocal('submissions', merged);
      return merged;
    }
    return this.getSubmissions();
  }

  /**
   * Dedicated manual task evaluation API used by the Admin Task Submission Evaluation panel.
   * Supports saving drafts / marking under_review WITHOUT exposing marks to students or leaderboard,
   * as well as publishing official approved / revision_required / rejected evaluations.
   */
  async evaluateSubmissionManually(params: {
    submission: TaskSubmission;
    action: 'draft' | 'under_review' | 'pending_review' | 'approved' | 'revision_required' | 'rejected';
    marksAwarded?: number | string;
    maxMarks?: number;
    feedback?: string;
    revisionInstructions?: string;
    privateAdminNotes?: string;
    adminName?: string;
    publish?: boolean;
  }): Promise<{
    success: boolean;
    published: boolean;
    submission: TaskSubmission;
    auditLog?: AuditLogRecord;
  }> {
    const {
      submission,
      action,
      marksAwarded,
      maxMarks = 100,
      feedback,
      revisionInstructions,
      privateAdminNotes,
      adminName,
      publish,
    } = params;
    const subId = submission.id || submission.submissionId || '';
    if (!subId) {
      throw new Error('Submission ID is required.');
    }
    const headers = await this.getAuthHeaders();
    const res = await fetchWithTimeout(
      `/api/admin/submissions/${encodeURIComponent(subId)}/evaluate`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          submissionId: subId,
          action,
          status: action,
          marksAwarded,
          maxMarks,
          feedback,
          revisionInstructions,
          privateAdminNotes,
          adminName,
          publish,
          difficulty: submission.level,
          userId: submission.userId,
          taskNumber: submission.taskNumber,
          domainId: submission.domainId,
          submission,
        }),
      },
      12000
    );
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || 'Could not save manual evaluation.');
    }

    const updatedSub = this.normalizeSubmission(json.submission);
    const allSubs = this.getLocal<TaskSubmission[]>('submissions', []);
    const merged = this.mergeSubmissionsList([updatedSub], allSubs);
    this.setLocal('submissions', merged);
    this.emit('submissions', merged);
    this.emit(`submissions_${updatedSub.userId}`, merged.filter((s) => s.userId === updatedSub.userId));
    this.emit('submission_updated', updatedSub);

    // Sync strictly student-safe published fields to Firestore (NEVER write privateAdminNotes or unpublished drafts)
    if (json.published && (action === 'approved' || action === 'revision_required' || action === 'rejected')) {
      try {
        const fsAvail = await checkFirestoreServiceAvailability();
        if (fsAvail.available) {
          const allowedSafeFsFields = [
            'id', 'submissionId', 'assignmentId', 'userId', 'userEmail', 'userName',
            'domainId', 'domainName', 'taskId', 'taskNumber', 'projectId', 'projectTitle',
            'level', 'progressionLevel', 'version', 'attemptNumber', 'submissionType',
            'content', 'githubUrl', 'projectUrl', 'fileUrls', 'evaluationId',
            'isSuspicious', 'suspiciousReason', 'repositoryURL', 'driveURL', 'pdfUrl',
            'imageUrl', 'demoURL', 'textResponse', 'codeSnippet', 'fileName',
            'fileDataUri', 'fileType', 'notes', 'offerLetterFileName',
            'offerLetterFileUrl', 'offerLetterVerified', 'youtubeSubscribeProof',
            'youtubeProofText', 'youtubeSubscribedVerified', 'socialProofUrl',
            'socialShareVerified', 'status', 'rubricScore', 'adminFeedback',
            'rubricFeedback', 'decisionReason', 'reviewedBy', 'reviewedAt',
            'verifiedByAdminName', 'verifiedByAdminId', 'isManuallyVerified',
            'aiFeedback', 'submittedAt', 'updatedAt',
          ];
          const safePayload: Record<string, any> = {};
          const sourceObj = {
            ...updatedSub,
            verifiedByAdminId: updatedSub.evaluatorId || updatedSub.verifiedByAdminId,
            verifiedByAdminName: updatedSub.evaluatorName || updatedSub.reviewedBy,
            updatedAt: new Date().toISOString(),
          } as Record<string, any>;
          for (const key of allowedSafeFsFields) {
            const val = sourceObj[key];
            if (val !== undefined && val !== null) {
              if (key === 'notes' || key === 'adminFeedback') {
                safePayload[key] = String(val).slice(0, 5000);
              } else if (key === 'content' || key === 'textResponse') {
                safePayload[key] = String(val).slice(0, 50000);
              } else if (key === 'fileUrls' && Array.isArray(val)) {
                safePayload[key] = val.filter((u) => typeof u === 'string').slice(0, 20);
              } else {
                safePayload[key] = val;
              }
            }
          }
          const subRef = safeDoc('submissions', subId);
          if (subRef) {
            await withTimeout(setDoc(subRef, cleanFirestoreData(safePayload)), 8000);
          }
        }
      } catch {
        // Express backend store remains authoritative if Firestore is unavailable in container
      }

      this.emit('leaderboard_updated', json.leaderboard || null);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('virintern_leaderboard_updated', { detail: updatedSub }));
      }
      if (json.internship) {
        this.emit(`internship_${updatedSub.userId}`, json.internship);
      }
    }

    return {
      success: true,
      published: Boolean(json.published),
      submission: updatedSub,
      auditLog: json.auditLog,
    };
  }

  async getSubmissionAuditHistory(submissionId: string): Promise<{
    history: NonNullable<TaskSubmission['evaluationHistory']>;
    auditLogs: AuditLogRecord[];
  }> {
    const headers = await this.getAuthHeaders();
    const res = await fetchWithTimeout(
      `/api/admin/submissions/${encodeURIComponent(submissionId)}/history`,
      { headers, cache: 'no-store' },
      10000
    );
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || 'Could not load evaluation audit history.');
    }
    return {
      history: Array.isArray(json?.history) ? json.history : [],
      auditLogs: Array.isArray(json?.auditLogs) ? json.auditLogs : [],
    };
  }

  // CERTIFICATES (Strictly unlocked at 100% completion, routed through domain-matched snapshot issuance)
  private toCertificateRecord(docRec: IssuedDocumentRecord): CertificateRecord {
    const isAppreciation = docRec.documentType === 'appreciation_certificate';
    return {
      certificateId: docRec.documentId,
      documentId: docRec.documentId,
      userId: docRec.userId,
      studentName: docRec.studentName,
      domainId: docRec.domainId,
      internshipDomain: docRec.domainName,
      internshipTitle:
        docRec.roleTitle ||
        (isAppreciation
          ? `${docRec.domainName} Practical Excellence`
          : `${docRec.domainName} Virtual Internship`),
      templateId: docRec.templateId,
      templateVersion: docRec.templateVersion,
      startDate: docRec.startDate,
      completionDate: docRec.completionDate || docRec.endDate,
      issueDate: docRec.issueDate,
      type: isAppreciation ? 'Appreciation' : 'Completion',
      grade: docRec.grade || (isAppreciation ? 'High Commendation' : 'Distinction'),
      status: docRec.status === 'revoked' ? 'revoked' : 'valid',
    };
  }

  private cacheIssuedDocumentLocally(userId: string, docRec: IssuedDocumentRecord): void {
    const uid = String(userId || docRec.userId || '').trim();
    if (uid) {
      const localIssued = this.getLocal<IssuedDocumentRecord[]>(`issued_docs_${uid}`, []);
      const idx = localIssued.findIndex((d) => d.documentId === docRec.documentId);
      if (idx >= 0) localIssued[idx] = docRec;
      else localIssued.unshift(docRec);
      this.setLocal(`issued_docs_${uid}`, localIssued);
      this.emit(`issued_docs_${uid}`, localIssued);
    }

    if (
      docRec.documentType === 'certificate' ||
      docRec.documentType === 'appreciation_certificate'
    ) {
      const certRec = this.toCertificateRecord(docRec);
      const certs = this.getLocal<CertificateRecord[]>('certificates', []);
      const cIdx = certs.findIndex(
        (c) => c.certificateId.toLowerCase() === certRec.certificateId.toLowerCase()
      );
      if (cIdx >= 0) certs[cIdx] = certRec;
      else certs.push(certRec);
      this.setLocal('certificates', certs);
    }
  }

  private async findExistingUserIssuedDocsInFirestore(
    userId: string,
    domainId: string
  ): Promise<IssuedDocumentRecord[]> {
    const authReady = await canQueryFirestoreWithAuth();
    if (!authReady || !auth?.currentUser?.uid) return [];
    const currentUid = auth.currentUser.uid;
    const isAdminUser =
      this.verifiedAdminUids.has(currentUid) ||
      isAuthorizedAdmin(currentUid, auth.currentUser.email, Boolean(auth.currentUser.emailVerified));
    if (currentUid !== userId && !isAdminUser) return [];

    const found = new Map<string, IssuedDocumentRecord>();
    const templates = await this.getDocumentTemplates().catch(() => []);

    try {
      const q = query(collection(db, 'issuedDocuments'), where('userId', '==', userId));
      const snap = await withTimeout(getDocs(q), 5000);
      snap.forEach((docSnap) => {
        const raw = docSnap.data() as Record<string, any>;
        const norm = normalizeLegacyDocumentToIssuedRecord(raw, templates, docSnap.id);
        if (norm && (norm.domainId === domainId || isSameDomain(norm.domainId, domainId))) {
          found.set(norm.documentId, norm);
        }
      });
    } catch (err: any) {
      logDbDiagnostic('warn', 'Error', {
        operation: 'query issuedDocuments by userId',
        path: 'issuedDocuments',
        uid: currentUid,
        errorCode: err?.code,
        errorMessage: err?.message,
      });
    }

    try {
      const qCert = query(collection(db, 'certificates'), where('userId', '==', userId));
      const snapCert = await withTimeout(getDocs(qCert), 5000);
      snapCert.forEach((docSnap) => {
        const raw = docSnap.data() as Record<string, any>;
        const norm = normalizeLegacyDocumentToIssuedRecord(raw, templates, docSnap.id);
        if (
          norm &&
          (norm.domainId === domainId || isSameDomain(norm.domainId, domainId)) &&
          !found.has(norm.documentId)
        ) {
          found.set(norm.documentId, norm);
        }
      });
    } catch (err: any) {
      logDbDiagnostic('warn', 'Error', {
        operation: 'query certificates by userId',
        path: 'certificates',
        uid: currentUid,
        errorCode: err?.code,
        errorMessage: err?.message,
      });
    }

    return Array.from(found.values());
  }

  private async persistIssuedDocumentToFirestore(
    docRec: IssuedDocumentRecord,
    options?: { alsoWriteCertificate?: boolean; allowAdminOverwrite?: boolean }
  ): Promise<{ persistedIssued: boolean; persistedPublic: boolean }> {
    const authReady = await canQueryFirestoreWithAuth();
    if (!authReady || !auth?.currentUser?.uid) {
      return { persistedIssued: false, persistedPublic: false };
    }

    const currentUid = auth.currentUser.uid;
    const isAdminUser =
      this.verifiedAdminUids.has(currentUid) ||
      isAuthorizedAdmin(currentUid, auth.currentUser.email, Boolean(auth.currentUser.emailVerified));
    const canWriteAsAdmin = Boolean(options?.allowAdminOverwrite && isAdminUser);
    const docId = normalizeVerificationId(docRec.documentId || docRec.id);
    if (!docId) return { persistedIssued: false, persistedPublic: false };

    let persistedIssued = false;
    let persistedPublic = false;

    const issuedRef = safeDoc('issuedDocuments', docId);
    if (issuedRef) {
      try {
        let shouldWriteIssued = canWriteAsAdmin;
        if (!shouldWriteIssued) {
          const existingSnap = await withTimeout(getDoc(issuedRef), 4500);
          shouldWriteIssued = !existingSnap.exists();
        }
        if (shouldWriteIssued) {
          await withTimeout(
            setDoc(issuedRef, cleanFirestoreData({ ...docRec, id: docId, documentId: docId }), {
              merge: canWriteAsAdmin,
            }),
            5000
          );
        }
        persistedIssued = true;
      } catch (err: any) {
        logDbDiagnostic('warn', 'Error', {
          operation: 'persist issuedDocuments',
          path: `issuedDocuments/${docId}`,
          uid: currentUid,
          errorCode: err?.code,
          errorMessage: err?.message,
        });
      }
    }

    const shouldWriteCert =
      options?.alsoWriteCertificate ||
      docRec.documentType === 'certificate' ||
      docRec.documentType === 'appreciation_certificate';
    if (shouldWriteCert) {
      const certRef = safeDoc('certificates', docId);
      if (certRef) {
        try {
          let shouldWrite = canWriteAsAdmin;
          if (!shouldWrite) {
            const existingCertSnap = await withTimeout(getDoc(certRef), 4500);
            shouldWrite = !existingCertSnap.exists();
          }
          if (shouldWrite) {
            const certPayload = this.toCertificateRecord(docRec);
            await withTimeout(
              setDoc(certRef, cleanFirestoreData(certPayload), { merge: canWriteAsAdmin }),
              5000
            );
          }
        } catch (err: any) {
          logDbDiagnostic('warn', 'Error', {
            operation: 'persist certificates',
            path: `certificates/${docId}`,
            uid: currentUid,
            errorCode: err?.code,
            errorMessage: err?.message,
          });
        }
      }
    }

    const publicRef = safeDoc('publicVerifications', docId);
    if (publicRef) {
      try {
        let shouldWritePublic = canWriteAsAdmin;
        if (!shouldWritePublic) {
          const existingPublicSnap = await withTimeout(getDoc(publicRef), 4500);
          shouldWritePublic = !existingPublicSnap.exists();
        }
        if (shouldWritePublic) {
          const publicPayload: PublicVerificationRecord = toPublicVerificationRecord(docRec);
          await withTimeout(
            setDoc(publicRef, cleanFirestoreData(publicPayload), { merge: canWriteAsAdmin }),
            5000
          );
        }
        persistedPublic = true;
      } catch (err: any) {
        logDbDiagnostic('warn', 'Error', {
          operation: 'persist publicVerifications',
          path: `publicVerifications/${docId}`,
          uid: currentUid,
          errorCode: err?.code,
          errorMessage: err?.message,
        });
      }
    }

    return { persistedIssued, persistedPublic };
  }

  private async backfillIssuedDocumentsToFirestore(docs: IssuedDocumentRecord[]): Promise<void> {
    if (!Array.isArray(docs) || docs.length === 0) return;
    const authReady = await canQueryFirestoreWithAuth();
    if (!authReady || !auth?.currentUser?.uid) return;
    const currentUid = auth.currentUser.uid;
    const isAdminUser =
      this.verifiedAdminUids.has(currentUid) ||
      isAuthorizedAdmin(currentUid, auth.currentUser.email, Boolean(auth.currentUser.emailVerified));

    for (const docRec of docs) {
      if (!docRec?.documentId) continue;
      if (!isAdminUser && docRec.userId !== currentUid) continue;
      await this.persistIssuedDocumentToFirestore(docRec, {
        alsoWriteCertificate:
          docRec.documentType === 'certificate' ||
          docRec.documentType === 'appreciation_certificate',
        allowAdminOverwrite: isAdminUser,
      });
    }
  }

  public async issueCertificates(
    user: UserProfile,
    internship: InternshipRecord
  ): Promise<{ completion: CertificateRecord; appreciation: CertificateRecord }> {
    if (!internship || Number(internship.progress || 0) < 100) {
      throw new Error('Certificates unlock strictly once all 5 milestones reach 100% verified approval.');
    }

    const requestKey = `${user.uid}_${internship.domainId}`;
    const existingFlight = this.inFlightCertRequests.get(requestKey);
    if (existingFlight) {
      return existingFlight;
    }

    const promise = (async () => {
      const resolvedStudentName =
        user.name &&
        user.name.trim().toLowerCase() !== 'student' &&
        user.name.trim().toLowerCase() !== 'intern'
          ? user.name.trim()
          : (typeof window !== 'undefined'
              ? localStorage.getItem(`virintern_user_name_${(user.email || '').toLowerCase()}`) ||
                (user.uid ? localStorage.getItem(`virintern_user_name_${user.uid}`) : null) ||
                localStorage.getItem('virintern_last_signup_name') ||
                user.name
              : user.name) || (user.email ? user.email.split('@')[0] : 'Student Intern');

      let completionDoc: IssuedDocumentRecord | null = null;
      let appreciationDoc: IssuedDocumentRecord | null = null;

      try {
        const headers = await this.getAuthHeaders();
        const res = await fetchWithTimeout(
          '/api/documents/certificates/generate',
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              userId: user.uid,
              studentName: resolvedStudentName,
              domainId: internship.domainId,
              domainName: internship.domainName,
              internshipId: internship.id,
              startDate: internship.startDate,
              completionDate: new Date().toISOString(),
              progress: internship.progress,
              completedTasks: internship.completedTasks,
            }),
          },
          6000
        );
        if (res.ok) {
          const data = await res.json();
          if (data?.completionDocument && data?.appreciationDocument) {
            completionDoc = data.completionDocument;
            appreciationDoc = data.appreciationDocument;
          }
        }
      } catch {
        // Fallback checks Firestore first, then builds deterministic snapshots
      }

      if (!completionDoc || !appreciationDoc) {
        const firestoreExisting = await this.findExistingUserIssuedDocsInFirestore(
          user.uid,
          internship.domainId
        );
        if (!completionDoc) {
          completionDoc =
            firestoreExisting.find(
              (d) =>
                d.documentType === 'certificate' &&
                d.status === 'valid' &&
                (d.domainId === internship.domainId || isSameDomain(d.domainId, internship.domainId))
            ) || null;
        }
        if (!appreciationDoc) {
          appreciationDoc =
            firestoreExisting.find(
              (d) =>
                d.documentType === 'appreciation_certificate' &&
                d.status === 'valid' &&
                (d.domainId === internship.domainId || isSameDomain(d.domainId, internship.domainId))
            ) || null;
        }
      }

      if (!completionDoc || !appreciationDoc) {
        const templates = await this.getDocumentTemplates(true);
        const tpl = resolveTemplateForDomain(
          templates,
          internship.domainId,
          internship.domainName,
          'certificate'
        );
        const nowIso = new Date().toISOString();
        const readableIssue = new Date().toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        });
        const readableStart = new Date(internship.startDate).toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        });
        const studentIdentifier = buildPrivacySafeStudentIdentifier(user.uid);
        const snapshot: IssuedDocumentSnapshot = {
          templateId: tpl.id,
          templateVersion: tpl.version,
          roleTitle: tpl.roleTitle,
          headline: tpl.headline,
          subheadline: tpl.subheadline,
          introText: tpl.introText,
          bodyText: tpl.bodyText,
          termsOrCitation: tpl.termsOrCitation,
          termsList: [...tpl.termsList],
          signatoryName: tpl.signatoryName,
          signatoryTitle: tpl.signatoryTitle,
          signatoryDepartment: tpl.signatoryDepartment,
          theme: { ...tpl.theme },
        };

        const existingIssued = this.getLocal<IssuedDocumentRecord[]>(`issued_docs_${user.uid}`, []);
        if (!completionDoc) {
          completionDoc =
            existingIssued.find(
              (d) =>
                d.domainId === internship.domainId &&
                d.documentType === 'certificate' &&
                d.status === 'valid'
            ) || null;
        }
        if (!appreciationDoc) {
          appreciationDoc =
            existingIssued.find(
              (d) =>
                d.domainId === internship.domainId &&
                d.documentType === 'appreciation_certificate' &&
                d.status === 'valid'
            ) || null;
        }

        if (!completionDoc) {
          const docId = generateUniqueDocumentId('certificate', tpl.theme.codePrefix);
          completionDoc = {
            id: docId,
            documentId: docId,
            documentType: 'certificate',
            userId: user.uid,
            studentName: resolvedStudentName,
            studentIdentifier,
            internshipId: internship.id,
            domainId: internship.domainId,
            domainName: internship.domainName,
            roleTitle: tpl.roleTitle,
            templateId: tpl.id,
            templateVersion: tpl.version,
            templateSnapshot: snapshot,
            issueDate: readableIssue,
            startDate: readableStart,
            endDate: readableIssue,
            completionDate: readableIssue,
            durationLabel: '30 Days (1 Month)',
            grade: 'Distinction',
            status: 'valid',
            verificationUrl: `/?verify=${encodeURIComponent(docId)}`,
            createdAt: nowIso,
            updatedAt: nowIso,
          };
        }

        if (!appreciationDoc) {
          const docId = generateUniqueDocumentId('appreciation_certificate', tpl.theme.codePrefix);
          appreciationDoc = {
            id: docId,
            documentId: docId,
            documentType: 'appreciation_certificate',
            userId: user.uid,
            studentName: resolvedStudentName,
            studentIdentifier,
            internshipId: internship.id,
            domainId: internship.domainId,
            domainName: internship.domainName,
            roleTitle: tpl.roleTitle,
            templateId: tpl.id,
            templateVersion: tpl.version,
            templateSnapshot: {
              ...snapshot,
              headline: 'Certificate of Appreciation',
              termsOrCitation: 'Recognized for exemplary practical execution & milestone excellence',
            },
            issueDate: readableIssue,
            startDate: readableStart,
            endDate: readableIssue,
            completionDate: readableIssue,
            durationLabel: '30 Days (1 Month)',
            grade: 'High Commendation',
            status: 'valid',
            verificationUrl: `/?verify=${encodeURIComponent(docId)}`,
            createdAt: nowIso,
            updatedAt: nowIso,
          };
        }
      }

      this.cacheIssuedDocumentLocally(user.uid, completionDoc);
      this.cacheIssuedDocumentLocally(user.uid, appreciationDoc);

      await Promise.all([
        this.persistIssuedDocumentToFirestore(completionDoc, { alsoWriteCertificate: true }),
        this.persistIssuedDocumentToFirestore(appreciationDoc, { alsoWriteCertificate: true }),
      ]);

      return {
        completion: this.toCertificateRecord(completionDoc),
        appreciation: this.toCertificateRecord(appreciationDoc),
      };
    })();

    this.inFlightCertRequests.set(requestKey, promise);
    try {
      return await promise;
    } finally {
      this.inFlightCertRequests.delete(requestKey);
    }
  }

  public async getCertificate(certificateId: string): Promise<CertificateRecord | null> {
    const candidates = buildVerificationIdCandidates(certificateId);
    if (candidates.length === 0) return null;

    let backendCert: CertificateRecord | null = null;
    for (const cleanId of candidates) {
      try {
        const res = await fetchWithTimeout(`/api/certificates/${encodeURIComponent(cleanId)}`, {}, 4500);
        if (res.ok) {
          const data = await res.json();
          if (data?.certificate) {
            backendCert = data.certificate as CertificateRecord;
            if (backendCert.status === 'revoked') return backendCert;
            break;
          }
        }
      } catch {}
    }

    // Check publicVerifications directly (works for unauthenticated visitors as well)
    const templates = await this.getDocumentTemplates().catch(() => []);
    for (const cleanId of candidates) {
      try {
        const pubRef = safeDoc('publicVerifications', cleanId);
        if (pubRef) {
          const snap = await withTimeout(getDocFromServer(pubRef).catch(() => getDoc(pubRef)), 4500);
          if (snap.exists()) {
            const norm = normalizeLegacyDocumentToIssuedRecord(
              snap.data() as Record<string, any>,
              templates,
              snap.id
            );
            if (norm && norm.documentType !== 'offer_letter') {
              return this.toCertificateRecord(norm);
            }
          }
        }
      } catch {}
    }

    // Authenticated direct reads on certificates / issuedDocuments
    const authReady = await canQueryFirestoreWithAuth();
    if (authReady && auth?.currentUser) {
      for (const cleanId of candidates) {
        try {
          const ref = safeDoc('certificates', cleanId);
          if (ref) {
            const snap = await withTimeout(getDocFromServer(ref).catch(() => getDoc(ref)), 4500);
            if (snap.exists()) {
              const norm = normalizeLegacyDocumentToIssuedRecord(
                snap.data() as Record<string, any>,
                templates,
                snap.id
              );
              if (norm) return this.toCertificateRecord(norm);
            }
          }
        } catch {}
        try {
          const issuedRef = safeDoc('issuedDocuments', cleanId);
          if (issuedRef) {
            const snap = await withTimeout(getDocFromServer(issuedRef).catch(() => getDoc(issuedRef)), 4500);
            if (snap.exists()) {
              const norm = normalizeLegacyDocumentToIssuedRecord(
                snap.data() as Record<string, any>,
                templates,
                snap.id
              );
              if (norm && norm.documentType !== 'offer_letter') {
                return this.toCertificateRecord(norm);
              }
            }
          }
        } catch {}
      }
    }

    if (backendCert) return backendCert;

    const certs = this.getLocal<CertificateRecord[]>('certificates', []);
    for (const cleanId of candidates) {
      const localMatch = certs.find(
        (c) => c.certificateId.toLowerCase() === cleanId.toLowerCase()
      );
      if (localMatch) return localMatch;
    }

    return null;
  }

  public async getUserCertificates(userId: string): Promise<CertificateRecord[]> {
    const localCerts = this.getLocal<CertificateRecord[]>('certificates', []).filter(
      (c) => c.userId === userId
    );
    const issued = await this.getUserIssuedDocuments(userId);
    const fromIssued: CertificateRecord[] = issued
      .filter(
        (d) =>
          d.documentType === 'certificate' || d.documentType === 'appreciation_certificate'
      )
      .map((d) => this.toCertificateRecord(d));

    const mergedMap = new Map<string, CertificateRecord>();
    localCerts.forEach((c) => mergedMap.set(c.certificateId, c));
    fromIssued.forEach((c) => mergedMap.set(c.certificateId, c));
    return Array.from(mergedMap.values());
  }

  // REFERRAL SYSTEM (10% reward, prevents self-referrals and duplicates)
  public async getReferrals(userId: string): Promise<ReferralRecord[]> {
    const all = this.getLocal<ReferralRecord[]>('referrals', []);
    return all.filter(r => r.referrerUid === userId);
  }

  public async trackReferralSignup(referrerCode: string, newUser: UserProfile): Promise<boolean> {
    if (!referrerCode || referrerCode.trim() === '' || referrerCode === newUser.referralCode) {
      return false; // Self-referral prevented
    }

    const users = this.getLocal<UserProfile[]>('all_users', []);
    const referrer = users.find(u => u.referralCode.toLowerCase() === referrerCode.toLowerCase());
    if (!referrer || referrer.uid === newUser.uid) {
      return false; // Invalid or self-referral
    }

    const allRefs = this.getLocal<ReferralRecord[]>('referrals', []);
    // Prevent duplicate referral entry
    if (allRefs.some(r => r.referredUid === newUser.uid)) {
      return false;
    }

    const newRef: ReferralRecord = {
      id: `ref_${Date.now()}`,
      referrerUid: referrer.uid,
      referrerCode: referrer.referralCode,
      referredUid: newUser.uid,
      referredEmail: newUser.email,
      referredName: newUser.name,
      status: 'signed_up',
      rewardAmount: 0,
      rewardPaid: false,
      createdAt: new Date().toISOString()
    };

    allRefs.push(newRef);
    this.setLocal('referrals', allRefs);

    await this.addNotification({
      userId: referrer.uid,
      title: 'New Student Referred! 🎉',
      message: `${newUser.name} registered using your referral link. You will earn 10% commission when they complete their package purchase!`,
      type: 'reward'
    });

    return true;
  }

  public async processReferralPurchase(purchaserUid: string, packagePrice: number): Promise<void> {
    const allRefs = this.getLocal<ReferralRecord[]>('referrals', []);
    const ref = allRefs.find(r => r.referredUid === purchaserUid);
    if (!ref) return;

    // 10% reward calculation
    const reward = Number((packagePrice * 0.10).toFixed(2));
    ref.status = 'purchased';
    ref.rewardAmount = reward;
    ref.paidAt = new Date().toISOString();

    this.setLocal('referrals', allRefs);

    await this.addNotification({
      userId: ref.referrerUid,
      title: `Referral Reward Earned: ₹${reward} 💰`,
      message: `Your referral ${ref.referredName} completed their purchase. ₹${reward} has been credited to your referral balance!`,
      type: 'reward'
    });
  }

  // NOTIFICATIONS (Persistent in Firestore + Express + user-scoped local cache, zero fake resets)
  private normalizeNotificationRecord(n: any): AppNotification {
    const readAt = n?.readAt || (n?.isRead ? n?.updatedAt || n?.createdAt : undefined);
    const dismissedAt = n?.dismissedAt || (n?.isDismissed ? n?.updatedAt || n?.createdAt : undefined);
    return {
      ...n,
      id: String(n?.id || ''),
      userId: String(n?.userId || ''),
      title: String(n?.title || ''),
      message: String(n?.message || ''),
      type: (n?.type || 'system') as NotificationType,
      isRead: Boolean(n?.isRead || readAt),
      ...(readAt ? { readAt } : {}),
      isDismissed: Boolean(n?.isDismissed || dismissedAt),
      ...(dismissedAt ? { dismissedAt } : {}),
      createdAt: n?.createdAt || new Date().toISOString(),
      ...(n?.updatedAt ? { updatedAt: n.updatedAt } : {}),
    };
  }

  private mergeNotificationsList(...lists: AppNotification[][]): AppNotification[] {
    const byId = new Map<string, AppNotification>();
    const byEventKey = new Map<string, string>();
    for (const list of lists) {
      if (!Array.isArray(list)) continue;
      for (const raw of list) {
        if (!raw || !raw.id || !raw.userId) continue;
        const item = this.normalizeNotificationRecord(raw);
        const mappedId = item.eventKey ? byEventKey.get(`${item.userId}:${item.eventKey}`) : undefined;
        const targetId = mappedId || item.id;
        const prev = byId.get(targetId);
        if (!prev) {
          byId.set(item.id, item);
          if (item.eventKey) byEventKey.set(`${item.userId}:${item.eventKey}`, item.id);
          continue;
        }
        const isRead = Boolean(prev.isRead || item.isRead);
        const isDismissed = Boolean(prev.isDismissed || item.isDismissed);
        const prevMs = Date.parse(prev.updatedAt || prev.createdAt || '') || 0;
        const itemMs = Date.parse(item.updatedAt || item.createdAt || '') || 0;
        const base = itemMs >= prevMs ? item : prev;
        const readAt = base.readAt || prev.readAt || item.readAt;
        const dismissedAt = base.dismissedAt || prev.dismissedAt || item.dismissedAt;
        byId.set(targetId, {
          ...prev,
          ...item,
          id: targetId,
          isRead,
          ...(readAt ? { readAt } : {}),
          isDismissed,
          ...(dismissedAt ? { dismissedAt } : {}),
          updatedAt: itemMs >= prevMs ? item.updatedAt || prev.updatedAt : prev.updatedAt || item.updatedAt,
        });
      }
    }
    return Array.from(byId.values()).sort(
      (a, b) => (Date.parse(b.createdAt || '') || 0) - (Date.parse(a.createdAt || '') || 0)
    );
  }

  private filterVisibleNotifications(
    list: AppNotification[],
    userId: string,
    role?: 'student' | 'company' | 'admin'
  ): AppNotification[] {
    return (list || [])
      .filter((n) => {
        if (!n || n.userId !== userId) return false;
        if (n.isDismissed) return false;
        if (role && n.recipientRole && n.recipientRole !== role) return false;
        return true;
      })
      .sort((a, b) => (Date.parse(b.createdAt || '') || 0) - (Date.parse(a.createdAt || '') || 0));
  }

  public async getNotifications(
    userId: string,
    options?: { role?: 'student' | 'company' | 'admin'; includeDismissed?: boolean }
  ): Promise<AppNotification[]> {
    if (!userId || typeof userId !== 'string' || !userId.trim()) return [];
    const cacheKey = `notifications_${userId}`;
    let merged = this.getLocal<AppNotification[]>(cacheKey, []).filter((n) => n.userId === userId);

    // Migrate legacy shared notifications key once if scoped cache empty, preserving isRead/isDismissed
    const legacy = this.getLocal<AppNotification[]>('notifications', []).filter((n) => n.userId === userId);
    if (legacy.length > 0) {
      merged = this.mergeNotificationsList(merged, legacy);
    }

    try {
      const headers = await this.getAuthHeaders();
      const res = await fetchWithTimeout('/api/notifications?includeDismissed=true', { headers, cache: 'no-store' }, 3500);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.notifications)) {
          merged = this.mergeNotificationsList(merged, data.notifications as AppNotification[]);
        }
      }
    } catch {}

    try {
      if (await canQueryFirestoreWithAuth()) {
        const snap = await withTimeout(
          getDocs(query(collection(db, 'notifications'), where('userId', '==', userId))),
          5000
        );
        const fsList: AppNotification[] = [];
        snap.forEach((d) => {
          const data = d.data() as AppNotification;
          if (data) fsList.push({ ...data, id: data.id || d.id });
        });
        merged = this.mergeNotificationsList(merged, fsList);
      }
    } catch {}

    const trimmed = merged.slice(0, 100);
    this.setLocal(cacheKey, trimmed);
    if (options?.includeDismissed) {
      return trimmed.filter(
        (n) => !options?.role || !n.recipientRole || n.recipientRole === options.role
      );
    }
    return this.filterVisibleNotifications(trimmed, userId, options?.role);
  }

  public async notifyAdmins(
    item: Omit<AppNotification, 'id' | 'userId' | 'createdAt' | 'isRead'>
  ): Promise<void> {
    await Promise.all(
      ADMIN_UIDS.map((adminUid) =>
        this.addNotification({
          ...item,
          userId: adminUid,
          recipientRole: 'admin',
          eventKey: item.eventKey ? `${item.eventKey}_${adminUid}` : undefined,
        }).catch(() => {})
      )
    );
  }

  public async addNotification(
    item: Omit<AppNotification, 'id' | 'createdAt' | 'isRead'> & { id?: string }
  ): Promise<AppNotification | null> {
    if (!item?.userId || typeof item.userId !== 'string' || !item.userId.trim()) return null;

    const notifId = item.eventKey
      ? buildDeterministicNotificationId(item.userId, item.eventKey)
      : item.id || `notif_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const cacheKey = `notifications_${item.userId}`;
    const existingLocalList = this.getLocal<AppNotification[]>(cacheKey, []);
    const existingLocal = existingLocalList.find(
      (n) => n.id === notifId || (item.eventKey && n.eventKey === item.eventKey && n.userId === item.userId)
    );
    if (existingLocal && item.eventKey) {
      return existingLocal;
    }

    // If deterministic eventKey is used, verify Firestore does not already hold a read/dismissed copy
    const ref = safeDoc('notifications', notifId);
    if (ref && item.eventKey && (await canQueryFirestoreWithAuth())) {
      try {
        const snap = await withTimeout(getDoc(ref), 3000);
        if (snap.exists()) {
          const existingRemote = this.normalizeNotificationRecord({
            ...(snap.data() as AppNotification),
            id: snap.id,
          });
          const updatedCache = this.mergeNotificationsList(existingLocalList, [existingRemote]).slice(0, 100);
          this.setLocal(cacheKey, updatedCache);
          this.emit(cacheKey, this.filterVisibleNotifications(updatedCache, item.userId));
          return existingRemote;
        }
      } catch {
        // Non-owner cross-user writes cannot read another user's notification doc; safe to continue to setDoc
      }
    }

    const now = new Date().toISOString();
    const notif: AppNotification = {
      ...item,
      id: notifId,
      isRead: false,
      isDismissed: false,
      createdAt: now,
      updatedAt: now,
    };

    const nextList = this.mergeNotificationsList([notif], existingLocalList).slice(0, 100);
    this.setLocal(cacheKey, nextList);
    this.emit(cacheKey, this.filterVisibleNotifications(nextList, item.userId));

    try {
      if (ref && (await canQueryFirestoreWithAuth())) {
        await withTimeout(setDoc(ref, cleanFirestoreData(notif)), 4000);
      }
    } catch {}

    try {
      const headers = await this.getAuthHeaders();
      await fetchWithTimeout(
        '/api/notifications',
        {
          method: 'POST',
          headers,
          body: JSON.stringify(notif),
        },
        4000
      );
    } catch {}

    return notif;
  }

  public async markNotificationAsRead(id: string, userIdHint?: string): Promise<void> {
    if (!id || typeof id !== 'string' || !id.trim()) return;
    const resolvedUid = userIdHint || auth?.currentUser?.uid || '';
    const cacheKey = resolvedUid ? `notifications_${resolvedUid}` : 'notifications';
    const currentList = this.getLocal<AppNotification[]>(cacheKey, []);
    const now = new Date().toISOString();
    const existing = currentList.find((item) => item.id === id);

    const updatedItem: AppNotification = existing
      ? { ...existing, isRead: true, readAt: existing.readAt || now, updatedAt: now }
      : {
          id,
          userId: resolvedUid,
          title: '',
          message: '',
          type: 'system',
          isRead: true,
          readAt: now,
          createdAt: now,
          updatedAt: now,
        };

    if (resolvedUid) {
      const nextList = existing
        ? this.mergeNotificationsList(currentList, [updatedItem])
        : currentList;
      this.setLocal(cacheKey, nextList);
      this.emit(cacheKey, this.filterVisibleNotifications(nextList, resolvedUid));
    }

    try {
      const ref = safeDoc('notifications', id);
      if (ref && (await canQueryFirestoreWithAuth())) {
        await withTimeout(
          updateDoc(ref, { isRead: true, readAt: updatedItem.readAt, updatedAt: now }),
          4000
        );
      }
    } catch {}

    try {
      const headers = await this.getAuthHeaders();
      await fetchWithTimeout(`/api/notifications/${encodeURIComponent(id)}/read`, {
        method: 'PATCH',
        headers,
      }, 4000);
    } catch {}
  }

  public async markAllNotificationsAsRead(userId: string): Promise<void> {
    if (!userId || typeof userId !== 'string' || !userId.trim()) return;
    const cacheKey = `notifications_${userId}`;
    const now = new Date().toISOString();
    const currentList = this.getLocal<AppNotification[]>(cacheKey, []);
    const updatedList = currentList.map((n) =>
      n.userId === userId ? { ...n, isRead: true, readAt: n.readAt || now, updatedAt: now } : n
    );
    this.setLocal(cacheKey, updatedList);
    this.emit(cacheKey, this.filterVisibleNotifications(updatedList, userId));

    try {
      if (await canQueryFirestoreWithAuth()) {
        const snap = await withTimeout(
          getDocs(query(collection(db, 'notifications'), where('userId', '==', userId))),
          5000
        );
        const writes: Promise<any>[] = [];
        snap.forEach((d) => {
          const data = d.data() as AppNotification;
          if (!data.isRead) {
            writes.push(updateDoc(d.ref, { isRead: true, readAt: now, updatedAt: now }).catch(() => {}));
          }
        });
        if (writes.length > 0) await withTimeout(Promise.all(writes), 5000);
      }
    } catch {}

    try {
      const headers = await this.getAuthHeaders();
      await fetchWithTimeout('/api/notifications/mark-all-read', {
        method: 'POST',
        headers,
      }, 4000);
    } catch {}
  }

  public async dismissNotification(id: string, userIdHint?: string): Promise<void> {
    if (!id || typeof id !== 'string' || !id.trim()) return;
    const resolvedUid = userIdHint || auth?.currentUser?.uid || '';
    const cacheKey = resolvedUid ? `notifications_${resolvedUid}` : 'notifications';
    const currentList = this.getLocal<AppNotification[]>(cacheKey, []);
    const now = new Date().toISOString();
    const existing = currentList.find((item) => item.id === id);

    if (resolvedUid && existing) {
      const dismissedItem: AppNotification = {
        ...existing,
        isRead: true,
        readAt: existing.readAt || now,
        isDismissed: true,
        dismissedAt: now,
        updatedAt: now,
      };
      const nextList = this.mergeNotificationsList(currentList, [dismissedItem]);
      this.setLocal(cacheKey, nextList);
      this.emit(cacheKey, this.filterVisibleNotifications(nextList, resolvedUid));
    }

    try {
      const ref = safeDoc('notifications', id);
      if (ref && (await canQueryFirestoreWithAuth())) {
        await withTimeout(
          updateDoc(ref, {
            isRead: true,
            readAt: now,
            isDismissed: true,
            dismissedAt: now,
            updatedAt: now,
          }),
          4000
        );
      }
    } catch {}

    try {
      const headers = await this.getAuthHeaders();
      await fetchWithTimeout(`/api/notifications/${encodeURIComponent(id)}/dismiss`, {
        method: 'PATCH',
        headers,
      }, 4000);
    } catch {}
  }

  public async dismissAllNotifications(userId: string, onlyRead = false): Promise<void> {
    if (!userId || typeof userId !== 'string' || !userId.trim()) return;
    const cacheKey = `notifications_${userId}`;
    const now = new Date().toISOString();
    const currentList = this.getLocal<AppNotification[]>(cacheKey, []);
    const updatedList = currentList.map((n) => {
      if (n.userId !== userId) return n;
      if (onlyRead && !n.isRead) return n;
      return {
        ...n,
        isRead: true,
        readAt: n.readAt || now,
        isDismissed: true,
        dismissedAt: now,
        updatedAt: now,
      };
    });
    this.setLocal(cacheKey, updatedList);
    this.emit(cacheKey, this.filterVisibleNotifications(updatedList, userId));

    try {
      if (await canQueryFirestoreWithAuth()) {
        const snap = await withTimeout(
          getDocs(query(collection(db, 'notifications'), where('userId', '==', userId))),
          5000
        );
        const writes: Promise<any>[] = [];
        snap.forEach((d) => {
          const data = d.data() as AppNotification;
          if (data.isDismissed) return;
          if (onlyRead && !data.isRead) return;
          writes.push(
            updateDoc(d.ref, {
              isRead: true,
              readAt: data.readAt || now,
              isDismissed: true,
              dismissedAt: now,
              updatedAt: now,
            }).catch(() => {})
          );
        });
        if (writes.length > 0) await withTimeout(Promise.all(writes), 5000);
      }
    } catch {}

    try {
      const headers = await this.getAuthHeaders();
      await fetchWithTimeout('/api/notifications/dismiss-all', {
        method: 'POST',
        headers,
        body: JSON.stringify({ onlyRead }),
      }, 4000);
    } catch {}
  }

  public subscribeNotifications(
    userId: string,
    callback: (notifs: AppNotification[]) => void,
    options?: { role?: 'student' | 'company' | 'admin' }
  ): () => void {
    if (!userId || typeof userId !== 'string' || !userId.trim()) return () => {};
    this.ensureLiveEvents();

    const cacheKey = `notifications_${userId}`;
    const roleFilter = options?.role;

    const cached = this.filterVisibleNotifications(
      this.getLocal<AppNotification[]>(cacheKey, []),
      userId,
      roleFilter
    );
    callback(cached);

    let disposed = false;
    this.getNotifications(userId, { role: roleFilter })
      .then((list) => {
        if (!disposed) callback(list);
      })
      .catch(() => {});

    const unsubLocal = this.on(cacheKey, () => {
      if (disposed) return;
      const freshLocal = this.filterVisibleNotifications(
        this.getLocal<AppNotification[]>(cacheKey, []),
        userId,
        roleFilter
      );
      callback(freshLocal);
    });

    const unsubFirestore = this.subscribeSharedFirestore(
      `notifications_user:${userId}`,
      () => query(collection(db, 'notifications'), where('userId', '==', userId)),
      (snap) => {
        if (disposed) return;
        const fsList: AppNotification[] = [];
        snap.forEach((d: any) => {
          const data = d.data() as AppNotification;
          if (data) fsList.push({ ...data, id: data.id || d.id });
        });
        const localAll = this.getLocal<AppNotification[]>(cacheKey, []);
        const mergedAll = this.mergeNotificationsList(localAll, fsList).slice(0, 100);
        this.setLocal(cacheKey, mergedAll);
        callback(this.filterVisibleNotifications(mergedAll, userId, roleFilter));
      },
      (err) => {
        console.warn('Firestore notifications subscription fallback:', err?.message || err);
      }
    );

    return () => {
      disposed = true;
      unsubLocal();
      unsubFirestore();
    };
  }

  // EMAIL LOGS (for live simulator demo)
  public async getEmailLogs(): Promise<EmailLog[]> {
    return this.getLocal<EmailLog[]>('email_logs', []);
  }

  public async logEmail(email: Omit<EmailLog, 'id' | 'sentAt'>): Promise<void> {
    const newLog: EmailLog = {
      ...email,
      id: `em_${Date.now()}`,
      sentAt: new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    };
    const logs = await this.getEmailLogs();
    logs.unshift(newLog);
    this.setLocal('email_logs', logs.slice(0, 30));
    this.emit('email_logs', logs);
  }

  // INTERVIEW QUESTIONS
  public async getInterviewQuestions(category?: string, search?: string): Promise<InterviewQuestionItem[]> {
    let list = this.getLocal<InterviewQuestionItem[]>('questions', INTERVIEW_QUESTIONS_SEED);
    if (category && category !== 'All') {
      list = list.filter(q => q.category === category);
    }
    if (search && search.trim() !== '') {
      const qLower = search.toLowerCase();
      list = list.filter(q => (q.question || '').toLowerCase().includes(qLower) || (q.answer || '').toLowerCase().includes(qLower));
    }
    return list;
  }

  // USERS MANAGEMENT
  public async getAllUsers(): Promise<UserProfile[]> {
    const local = this.getLocal<UserProfile[]>('all_users', []);

    const serverPromise = (async (): Promise<UserProfile[]> => {
      try {
        const headers = await this.getAuthHeaders();
        const res = await fetch('/api/admin/users', { cache: 'no-store', headers });
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data.users)) return data.users;
        }
      } catch {}
      return [];
    })();

    const firestorePromise = (async (): Promise<UserProfile[]> => {
      const availability = await checkFirestoreServiceAvailability();
      if (!availability.available) return [];
      try {
        const snap = await withTimeout(getDocs(collection(db, 'users')), 5000);
        const list: UserProfile[] = [];
        snap.forEach(d => {
          const data = d.data() as UserProfile;
          if (data) list.push({ ...data, uid: data.uid || d.id });
        });
        return list;
      } catch {
        return [];
      }
    })();

    const [serverRes, fsRes] = await Promise.allSettled([serverPromise, firestorePromise]);
    const serverUsers = serverRes.status === 'fulfilled' ? serverRes.value : [];
    const fsUsers = fsRes.status === 'fulfilled' ? fsRes.value : [];

    if (serverUsers.length > 0 || fsUsers.length > 0) {
      const merged = this.mergeUsersList(serverUsers, fsUsers);

      // Hydrate Express if Firestore discovered additional registered students
      if (fsUsers.length > 0) {
        const serverUids = new Set(serverUsers.map(u => u.uid));
        const missingOnServer = fsUsers.filter(u => u.uid && !serverUids.has(u.uid));
        if (missingOnServer.length > 0) {
          this.getAuthHeaders()
            .then((headers) =>
              fetch('/api/users/sync', {
                method: 'POST',
                headers,
                body: JSON.stringify({ users: missingOnServer }),
              })
            )
            .catch(() => {});
        }
      }

      this.setLocal('all_users', merged);
      return merged;
    }
    return local;
  }

  public async getUserProfileWithStatus(uid: string): Promise<{
    user: UserProfile | null;
    fromFirestore: boolean;
    errorCode?: string;
  }> {
    if (!uid || typeof uid !== 'string' || !uid.trim()) {
      return { user: null, fromFirestore: false };
    }

    const local = this.getLocal<UserProfile | null>(`user_${uid}`, null);
    const allUsers = this.getLocal<UserProfile[]>('all_users', []);
    const cachedUser = allUsers.find((u) => u.uid === uid) || null;

    const firestoreTask = (async (): Promise<{
      user: UserProfile | null;
      errorCode?: string;
    }> => {
      try {
        const ref = safeDoc('users', uid);
        if (!ref) return { user: null };
        const snap = await withTimeout(getDoc(ref), 3500);
        if (snap && snap.exists()) {
          return { user: { ...(snap.data() as UserProfile), uid } };
        }
        return { user: null };
      } catch (err: any) {
        const code = err?.code || (err?.message === 'timeout' ? 'timeout' : 'firestore-read-error');
        return { user: null, errorCode: String(code) };
      }
    })();

    const serverTask = (async (): Promise<UserProfile | null> => {
      try {
        const headers = await this.getAuthHeaders();
        const res = await fetchWithTimeout(`/api/users/${encodeURIComponent(uid)}`, { cache: 'no-store', headers }, 2500);
        if (res.ok) {
          const data = await res.json();
          if (data?.user) return data.user as UserProfile;
        }
      } catch {}
      return null;
    })();

    const [fsResult, serverUser] = await Promise.all([firestoreTask, serverTask]);

    if (fsResult.user) {
      this.setLocal(`user_${uid}`, fsResult.user);
      return { user: fsResult.user, fromFirestore: true };
    }

    if (serverUser) {
      this.setLocal(`user_${uid}`, serverUser);
      return { user: serverUser, fromFirestore: false, errorCode: fsResult.errorCode };
    }

    const fallback = local || cachedUser;
    return { user: fallback, fromFirestore: false, errorCode: fsResult.errorCode };
  }

  public async getUserProfile(uid: string): Promise<UserProfile | null> {
    const res = await this.getUserProfileWithStatus(uid);
    return res.user;
  }

  public subscribeUserProfile(uid: string, callback: (user: UserProfile | null) => void): () => void {
    if (!uid || typeof uid !== 'string' || !uid.trim()) return () => {};

    const cached = this.getLocal<UserProfile | null>(`user_${uid}`, null);
    if (cached) callback(cached);

    let disposed = false;
    const unsubLocal = this.on(`user_${uid}`, (data) => {
      if (!disposed) callback(data);
    });

    const unsubFirestore = this.subscribeSharedFirestore(
      `user_doc:${uid}`,
      () => safeDoc('users', uid),
      (snap) => {
        if (disposed) return;
        if (snap.exists()) {
          const fresh = snap.data() as UserProfile;
          this.setLocal(`user_${uid}`, fresh);
          callback(fresh);
        }
      },
      (err) => {
        console.warn('Firestore user profile subscription fallback:', err?.message || err);
      }
    );

    return () => {
      disposed = true;
      unsubLocal();
      unsubFirestore();
    };
  }

  public subscribeAllUsers(callback: (users: UserProfile[]) => void): () => void {
    this.ensureLiveEvents();
    callback(this.getLocal<UserProfile[]>('all_users', []));

    let disposed = false;
    const syncUsers = () => {
      this.getAllUsers().then((users) => {
        if (!disposed) callback(users);
      }).catch(() => {});
    };
    syncUsers();

    // Shared real-time Firestore listener on users collection for Admin Portal
    const unsubFirestore = this.subscribeSharedFirestore(
      'users_all',
      () => collection(db, 'users'),
      (snap) => {
        if (disposed) return;
        const fsUsers: UserProfile[] = [];
        snap.forEach((d: any) => {
          const data = d.data() as UserProfile;
          if (data) fsUsers.push({ ...data, uid: data.uid || d.id });
        });
        const localUsers = this.getLocal<UserProfile[]>('all_users', []);
        const merged = this.mergeUsersList(localUsers, fsUsers);
        this.setLocal('all_users', merged);
        callback(merged);

        if (fsUsers.length > 0) {
          this.getAuthHeaders()
            .then((headers) =>
              fetch('/api/users/sync', {
                method: 'POST',
                headers,
                body: JSON.stringify({ users: fsUsers }),
              })
            )
            .catch(() => {});
        }
      }
    );

    const unsubLocal = this.on('all_users', (data) => {
      if (!disposed) callback(data);
    });
    const unsubUserUpdated = this.on('user_updated', syncUsers);
    const pollInterval = setInterval(syncUsers, 5000);

    return () => {
      disposed = true;
      clearInterval(pollInterval);
      unsubFirestore();
      unsubLocal();
      unsubUserUpdated();
    };
  }

  public syncUserLocalAndServer(user: UserProfile): void {
    if (!user || !user.uid || typeof user.uid !== 'string' || !user.uid.trim()) return;

    this.setLocal(`user_${user.uid}`, user);
    if (typeof window !== 'undefined' && user.name && user.name.toLowerCase() !== 'student' && user.name.toLowerCase() !== 'intern') {
      if (user.email) localStorage.setItem(`virintern_user_name_${user.email.toLowerCase().trim()}`, user.name);
      if (user.uid) localStorage.setItem(`virintern_user_name_${user.uid}`, user.name);
      localStorage.setItem('virintern_last_signup_name', user.name);
    }
    const all = this.getLocal<UserProfile[]>('all_users', []);
    const idx = all.findIndex(u => u.uid === user.uid);
    if (idx >= 0) {
      all[idx] = user;
    } else {
      all.push(user);
    }
    this.setLocal('all_users', all);
    this.emit(`user_${user.uid}`, user);
    this.emit('all_users', all);

    // Non-blocking background sync to Express store
    this.getAuthHeaders()
      .then((headers) =>
        fetchWithTimeout(
          '/api/users',
          {
            method: 'POST',
            headers,
            body: JSON.stringify(user),
          },
          3000
        )
      )
      .catch(() => {});
  }

  public async saveUser(user: UserProfile): Promise<void> {
    if (!user || !user.uid || typeof user.uid !== 'string' || !user.uid.trim()) return;

    this.setLocal(`user_${user.uid}`, user);
    if (typeof window !== 'undefined' && user.name && user.name.toLowerCase() !== 'student' && user.name.toLowerCase() !== 'intern') {
      if (user.email) localStorage.setItem(`virintern_user_name_${user.email.toLowerCase().trim()}`, user.name);
      if (user.uid) localStorage.setItem(`virintern_user_name_${user.uid}`, user.name);
      localStorage.setItem('virintern_last_signup_name', user.name);
    }
    const all = this.getLocal<UserProfile[]>('all_users', []);
    const idx = all.findIndex(u => u.uid === user.uid);
    if (idx >= 0) {
      all[idx] = user;
    } else {
      all.push(user);
    }
    this.setLocal('all_users', all);

    this.emit(`user_${user.uid}`, user);
    this.emit('all_users', all);

    // Persist to server backend and Firestore in parallel with strict timeouts so login/UI never hang
    const serverWrite = this.getAuthHeaders()
      .then((headers) =>
        fetchWithTimeout(
          '/api/users',
          {
            method: 'POST',
            headers,
            body: JSON.stringify(user),
          },
          3000
        )
      )
      .catch((err) => {
        console.warn('[AUTH] Backend /api/users sync warning:', err?.message || err);
      });

    const firestoreWrite = (async () => {
      try {
        const ref = safeDoc('users', user.uid);
        if (ref) {
          await withTimeout(setDoc(ref, cleanFirestoreData(user), { merge: true }), 3500);
        }
      } catch (err: any) {
        const code = err?.code || (err?.message === 'timeout' ? 'timeout' : 'firestore-write-error');
        console.warn('[AUTH] Firestore user save warning:', { operation: 'saveUser', code, uid: user.uid });
      }
    })();

    await Promise.allSettled([serverWrite, firestoreWrite]);
  }

  // E-AGREEMENT PERSISTENCE (Stored in Firebase database e_agreements + users)
  public async saveEAgreement(params: {
    userId: string;
    userName: string;
    userEmail: string;
    agreementVersion?: string;
  }): Promise<EAgreementRecord> {
    if (!params || !params.userId || typeof params.userId !== 'string') {
      throw new Error('Valid userId is required to save E-Agreement');
    }

    const acceptedAt = new Date().toISOString();
    const version = params.agreementVersion || 'v1.0-2026';
    const agreementDoc: EAgreementRecord = {
      id: params.userId,
      userId: params.userId,
      userName: params.userName,
      userEmail: params.userEmail,
      agreementVersion: version,
      agreementAccepted: true,
      acceptedAt,
      ipAddress: 'client-verified',
      termsSummary: 'VirIntern Virtual Internship E-Agreement, Honor Policy & Sequential Milestone Code of Conduct'
    };

    // 1. Cache locally
    this.setLocal(`e_agreement_${params.userId}`, agreementDoc);
    const allAgreements = this.getLocal<EAgreementRecord[]>('e_agreements_all', []);
    const existingIdx = allAgreements.findIndex(a => a.userId === params.userId);
    if (existingIdx >= 0) {
      allAgreements[existingIdx] = agreementDoc;
    } else {
      allAgreements.push(agreementDoc);
    }
    this.setLocal('e_agreements_all', allAgreements);

    // 2. Persist to Firestore e_agreements and merge into users collection
    try {
      const eRef = safeDoc('e_agreements', params.userId);
      const uRef = safeDoc('users', params.userId);
      const promises: Promise<any>[] = [];
      if (eRef) promises.push(withTimeout(setDoc(eRef, cleanFirestoreData(agreementDoc), { merge: true }), 4000));
      if (uRef) promises.push(withTimeout(setDoc(uRef, {
        agreementAccepted: true,
        agreementAcceptedAt: acceptedAt,
        agreementVersion: version,
        updatedAt: acceptedAt
      }, { merge: true }), 4000));
      await Promise.allSettled(promises);
    } catch (e) {
      console.warn('Firestore e_agreements write note:', e);
    }

    this.emit(`e_agreement_${params.userId}`, agreementDoc);
    return agreementDoc;
  }

  public async getEAgreement(userId: string): Promise<EAgreementRecord | null> {
    if (!userId || typeof userId !== 'string' || !userId.trim()) return null;

    const cached = this.getLocal<EAgreementRecord | null>(`e_agreement_${userId}`, null);
    if (cached) return cached;

    try {
      const ref = safeDoc('e_agreements', userId);
      if (ref) {
        const snap = await getDoc(ref);
        if (snap.exists()) {
          const data = snap.data() as EAgreementRecord;
          this.setLocal(`e_agreement_${userId}`, data);
          return data;
        }
      }
    } catch (e) {
      // fallback
    }
    return null;
  }

  public async toggleUserSuspension(uid: string): Promise<void> {
    const all = await this.getAllUsers();
    const u = all.find(x => x.uid === uid);
    if (u) {
      u.isSuspended = !u.isSuspended;
      this.setLocal('all_users', all);
      this.setLocal(`user_${uid}`, u);
      this.emit(`user_${uid}`, u);
      this.emit('all_users', all);
      try {
        const headers = await this.getAuthHeaders();
        await fetch(`/api/admin/users/${uid}/toggle-suspend`, { method: 'POST', headers });
      } catch {}
      try {
        await updateDoc(doc(db, 'users', uid), { isSuspended: u.isSuspended });
      } catch {
        // fallback
      }
    }
  }

  // ADMIN ALLOWLIST VERIFICATION (/adminUsers/{uid})
  public async getAdminUserRecordWithStatus(uid: string): Promise<{
    record: AdminUserRecord | null;
    errorCode?: string;
  }> {
    if (!uid || typeof uid !== 'string' || !uid.trim()) {
      return { record: null };
    }

    try {
      const ref = safeDoc('adminUsers', uid);
      if (!ref) return { record: null };
      // memoryLocalCache() is enabled on db, so a single bounded getDoc hits the server directly
      const snap = await withTimeout(getDoc(ref), 3500);
      if (snap && snap.exists()) {
        const data = snap.data() as AdminUserRecord;
        const normalizedRecord: AdminUserRecord = {
          ...data,
          uid: data.uid || snap.id,
          active: data.active === true || data.status === 'active',
          status: data.status || (data.active ? 'active' : 'inactive'),
          permissions:
            Array.isArray(data.permissions) && data.permissions.length > 0
              ? data.permissions
              : FULL_ADMIN_PERMISSIONS,
        };
        if (isActiveAdminRecord(normalizedRecord)) {
          this.verifiedAdminUids.add(normalizedRecord.uid);
        } else {
          this.verifiedAdminUids.delete(normalizedRecord.uid);
        }
        return {
          record: normalizedRecord,
        };
      }
      return { record: null };
    } catch (err: any) {
      const code = err?.code || (err?.message === 'timeout' ? 'timeout' : 'admin-lookup-error');
      return { record: null, errorCode: String(code) };
    }
  }

  public async getAdminUserRecord(uid: string): Promise<AdminUserRecord | null> {
    const res = await this.getAdminUserRecordWithStatus(uid);
    return res.record;
  }

  public subscribeAdminUserRecord(
    uid: string,
    callback: (record: AdminUserRecord | null) => void
  ): () => void {
    if (!uid || typeof uid !== 'string' || !uid.trim()) return () => {};

    let disposed = false;
    const unsubFirestore = this.subscribeSharedFirestore(
      `admin_user:${uid}`,
      () => safeDoc('adminUsers', uid),
      (snap) => {
        if (disposed) return;
        if (!snap.exists()) {
          this.verifiedAdminUids.delete(uid);
          callback(null);
          return;
        }
        const data = snap.data() as AdminUserRecord;
        const normalizedRecord: AdminUserRecord = {
          ...data,
          uid: data.uid || snap.id,
          active: data.active === true || data.status === 'active',
          status: data.status || (data.active ? 'active' : 'inactive'),
          permissions:
            Array.isArray(data.permissions) && data.permissions.length > 0
              ? data.permissions
              : FULL_ADMIN_PERMISSIONS,
        };
        if (isActiveAdminRecord(normalizedRecord)) {
          this.verifiedAdminUids.add(normalizedRecord.uid);
        } else {
          this.verifiedAdminUids.delete(normalizedRecord.uid);
        }
        callback(normalizedRecord);
      },
      () => {
        if (!disposed) callback(null);
      }
    );

    return () => {
      disposed = true;
      unsubFirestore();
    };
  }

  public async saveAdminUserRecord(record: AdminUserRecord): Promise<void> {
    if (!record || !record.uid || typeof record.uid !== 'string' || !record.uid.trim()) {
      throw new Error('Valid admin UID is required');
    }
    const ref = safeDoc('adminUsers', record.uid);
    if (!ref) throw new Error('Invalid adminUsers document reference');

    const now = new Date().toISOString();
    const payload: AdminUserRecord = {
      ...record,
      uid: record.uid.trim(),
      active: record.active === true || record.status === 'active',
      status: record.status || (record.active ? 'active' : 'inactive'),
      permissions:
        Array.isArray(record.permissions) && record.permissions.length > 0
          ? record.permissions
          : FULL_ADMIN_PERMISSIONS,
      createdAt: record.createdAt || now,
      updatedAt: now,
    };

    try {
      await setDoc(ref, cleanFirestoreData(payload), { merge: true });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `adminUsers/${record.uid}`);
    }
  }

  public subscribeAllAdminUsers(
    callback: (records: AdminUserRecord[]) => void,
    onError?: (err: Error) => void
  ): () => void {
    let disposed = false;
    const unsub = this.subscribeSharedFirestore(
      'admin_users_all',
      () => collection(db, 'adminUsers'),
      (snap) => {
        if (disposed) return;
        const list: AdminUserRecord[] = [];
        snap.forEach((docSnap: any) => {
          const data = docSnap.data() as AdminUserRecord;
          list.push({
            ...data,
            uid: data.uid || docSnap.id,
            active: data.active === true || data.status === 'active',
            status: data.status || (data.active ? 'active' : 'inactive'),
            permissions:
              Array.isArray(data.permissions) && data.permissions.length > 0
                ? data.permissions
                : FULL_ADMIN_PERMISSIONS,
          });
        });
        list.sort((a, b) => (a.role === 'super_admin' ? -1 : 1) - (b.role === 'super_admin' ? -1 : 1) || (a.email || a.uid).localeCompare(b.email || b.uid));
        callback(list);
      },
      (err: any) => {
        if (!disposed && onError) {
          onError(new Error(err?.message || 'Unable to load administrators.'));
        }
      }
    );
    return () => {
      disposed = true;
      unsub();
    };
  }

  public async deleteAdminUserRecord(uid: string): Promise<void> {
    const cleanUid = String(uid || '').trim();
    if (!cleanUid) throw new Error('Valid admin UID is required');
    const ref = safeDoc('adminUsers', cleanUid);
    if (!ref) throw new Error('Invalid adminUsers document reference');
    try {
      await deleteDoc(ref);
      this.verifiedAdminUids.delete(cleanUid);
      const actorUid = auth?.currentUser?.uid;
      if (actorUid) {
        const logId = `audit_admin_del_${Date.now()}`;
        await withTimeout(
          setDoc(
            doc(db, 'auditLogs', logId),
            cleanFirestoreData({
              id: logId,
              adminId: actorUid,
              adminEmail: auth?.currentUser?.email || '',
              action: 'REMOVE_ADMIN_USER',
              targetType: 'USER',
              targetId: cleanUid,
              reason: `Removed administrator ${cleanUid}`,
              timestamp: new Date().toISOString(),
            })
          ),
          4000
        ).catch(() => {});
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `adminUsers/${cleanUid}`);
    }
  }

  // TASK ASSIGNMENTS PERSISTENCE (Randomized Allocation Records)
  public async getAssignments(studentId?: string): Promise<TaskAssignment[]> {
    const all = this.getLocal<TaskAssignment[]>('task_assignments', []);
    if (studentId) {
      return all.filter(a => a.studentId === studentId);
    }
    return all;
  }

  public async saveAssignment(assignment: TaskAssignment): Promise<void> {
    const all = await this.getAssignments();
    const idx = all.findIndex(a => a.id === assignment.id);
    if (idx >= 0) {
      all[idx] = assignment;
    } else {
      all.unshift(assignment);
    }
    this.setLocal('task_assignments', all);
    this.emit('task_assignments', all);
    this.emit(`assignments_${assignment.studentId}`, all.filter(a => a.studentId === assignment.studentId));

    try {
      const ref = safeDoc('assignments', assignment.id);
      if (ref) {
        await setDoc(ref, cleanFirestoreData(assignment));
      }
    } catch (e) {
      // fallback
    }
  }

  public subscribeAssignments(studentId: string | undefined, callback: (assignments: TaskAssignment[]) => void): () => void {
    const getFiltered = () => {
      const all = this.getLocal<TaskAssignment[]>('task_assignments', []);
      return studentId ? all.filter(a => a.studentId === studentId) : all;
    };
    callback(getFiltered());

    let disposed = false;
    const channel = studentId ? `assignments_${studentId}` : 'task_assignments';
    const unsubLocal = this.on(channel, (data) => {
      if (!disposed) callback(data);
    });

    const unsubFirestore = this.subscribeSharedFirestore(
      studentId ? `assignments_user:${studentId}` : 'assignments_all',
      () => {
        const ref = collection(db, 'assignments');
        return studentId ? query(ref, where('studentId', '==', studentId)) : ref;
      },
      (snap) => {
        if (disposed) return;
        const list: TaskAssignment[] = [];
        snap.forEach((d: any) => list.push(d.data() as TaskAssignment));
        if (list.length > 0) {
          if (!studentId) this.setLocal('task_assignments', list);
          callback(list);
        }
      },
      (err) => {
        console.warn('Firestore assignments subscription fallback:', err?.message || err);
      }
    );

    return () => {
      disposed = true;
      unsubLocal();
      unsubFirestore();
    };
  }

  // AUDIT LOGGING (Section 13 & 14)
  public async logAudit(entry: Omit<AuditLogRecord, 'id' | 'timestamp'>): Promise<void> {
    const log: AuditLogRecord = {
      ...entry,
      id: `audit_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      timestamp: new Date().toISOString()
    };
    const all = this.getLocal<AuditLogRecord[]>('audit_logs', []);
    all.unshift(log);
    this.setLocal('audit_logs', all.slice(0, 100)); // retain last 100
    this.emit('audit_logs', all);

    try {
      const ref = safeDoc('auditLogs', log.id);
      if (ref) {
        await setDoc(ref, cleanFirestoreData(log));
      }
    } catch {
      // fallback
    }
  }

  // CAPSTONE INTEGRATED PROJECTS (Section 10)
  public async getCapstones(studentId?: string): Promise<CapstoneProjectRecord[]> {
    const all = this.getLocal<CapstoneProjectRecord[]>('capstones', []);
    if (studentId) {
      return all.filter(c => c.studentId === studentId);
    }
    return all;
  }

  public async saveCapstone(capstone: CapstoneProjectRecord): Promise<void> {
    const all = await this.getCapstones();
    const idx = all.findIndex(c => c.id === capstone.id);
    if (idx >= 0) {
      all[idx] = capstone;
    } else {
      all.unshift(capstone);
    }
    this.setLocal('capstones', all);
    this.emit('capstones', all);
    this.emit(`capstones_${capstone.studentId}`, all.filter(c => c.studentId === capstone.studentId));

    try {
      const ref = safeDoc('capstones', capstone.id);
      if (ref) {
        await setDoc(ref, cleanFirestoreData(capstone));
      }
    } catch {
      // fallback
    }
  }

  // DOMAIN LEADERBOARD & PERFORMANCE (Section 12 & Domain Rankings)
  public async getDomainLeaderboard(domainId: string, currentUserId?: string): Promise<DomainLeaderboardEntry[]> {
    const serverPromise = (async (): Promise<DomainLeaderboardEntry[]> => {
      try {
        const params = new URLSearchParams({ domainId: domainId || 'web-dev' });
        if (currentUserId) params.set('currentUserId', currentUserId);
        const res = await fetch(`/api/domain-leaderboard?${params.toString()}`);
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data.leaderboard)) return data.leaderboard;
        }
      } catch {}
      return [];
    })();

    const [serverEntries, allSubs, allUsers, allDomains] = await Promise.all([
      serverPromise,
      this.getSubmissions(),
      this.getAllUsers(),
      this.getDomains()
    ]);

    const domainSubs = allSubs.filter(s =>
      isSameDomain(s.domainId, domainId, s.domainName, domainId)
    );

    const userStats = new Map<string, {
      userId: string;
      userName: string;
      userEmail?: string;
      userPhoto?: string;
      completedTasks: Set<number>;
      scores: number[];
      totalPoints: number;
      lastActive: string;
    }>();

    for (const sub of domainSubs) {
      if (sub.status !== 'approved') continue;
      const u = allUsers.find(x => x.uid === sub.userId);
      if (this.isExcludedFromStudentLeaderboard(u, sub.userEmail, sub.userId)) continue;

      if (!userStats.has(sub.userId)) {
        userStats.set(sub.userId, {
          userId: sub.userId,
          userName: u?.name || sub.userName || 'Intern',
          userEmail: u?.email || sub.userEmail,
          userPhoto: u?.photoURL,
          completedTasks: new Set<number>(),
          scores: [],
          totalPoints: 0,
          lastActive: sub.reviewedAt || sub.submittedAt
        });
      }
      const entry = userStats.get(sub.userId)!;
      const tNum = Number(sub.taskNumber || 1);
      if (!entry.completedTasks.has(tNum)) {
        entry.completedTasks.add(tNum);
        const score = Number(sub.rubricScore ?? 85);
        entry.scores.push(score);
        const diff = (sub.level || 'Intermediate').toLowerCase();
        let maxPts = 150;
        if (diff === 'beginner' || diff === 'easy') maxPts = 100;
        else if (diff === 'advanced' || diff === 'hard') maxPts = 200;
        entry.totalPoints += Math.round((score / 100) * maxPts);

        const ts = new Date(sub.reviewedAt || sub.submittedAt).getTime();
        if (ts > new Date(entry.lastActive).getTime()) {
          entry.lastActive = sub.reviewedAt || sub.submittedAt;
        }
      }
    }

    // Ensure current non-admin user enrolled in this domain is visible at 0 pts
    if (currentUserId && !userStats.has(currentUserId)) {
      const u = allUsers.find(x => x.uid === currentUserId);
      if (!this.isExcludedFromStudentLeaderboard(u, u?.email, currentUserId)) {
        const internship = await this.getInternship(currentUserId, domainId);
        if (internship && isSameDomain(internship.domainId, domainId, internship.domainName, domainId)) {
          userStats.set(currentUserId, {
            userId: currentUserId,
            userName: u?.name || 'You',
            userEmail: u?.email,
            userPhoto: u?.photoURL,
            completedTasks: new Set<number>(),
            scores: [],
            totalPoints: 0,
            lastActive: new Date().toISOString()
          });
        }
      }
    }

    const domainItem = allDomains.find(d => isSameDomain(d.id, domainId, d.name, domainId));
    const domainName = domainItem?.name || 'Domain Track';

    const entryMap = new Map<string, DomainLeaderboardEntry>();
    for (const stat of userStats.values()) {
      const count = stat.completedTasks.size;
      const sumScores = stat.scores.reduce((a, b) => a + b, 0);
      const avg = stat.scores.length > 0 ? Math.round(sumScores / stat.scores.length) : 0;
      const best = stat.scores.length > 0 ? Math.max(...stat.scores) : 0;

      let levelBadge = 'Rising Intern 🌱';
      if (count === 5 && avg >= 92) levelBadge = 'Grandmaster 🏆';
      else if (count >= 4) levelBadge = 'Elite Architect 🌟';
      else if (count >= 3) levelBadge = 'Senior Fellow ⚡';
      else if (count >= 2) levelBadge = 'Core Builder 🚀';

      entryMap.set(stat.userId, {
        rank: 0,
        userId: stat.userId,
        userName: stat.userName,
        userEmail: stat.userEmail,
        userPhoto: stat.userPhoto,
        domainId,
        domainName,
        totalScore: stat.totalPoints,
        completedTasksCount: count,
        averageScore: avg,
        bestTaskScore: best,
        levelBadge,
        statusText: count === 5 ? '100% Completed' : `Milestone ${count} of 5`,
        isCurrentUser: stat.userId === currentUserId,
        lastActive: stat.lastActive
      });
    }

    for (const srv of serverEntries) {
      if (!srv || !srv.userId) continue;
      if (this.isExcludedFromStudentLeaderboard(null, srv.userEmail, srv.userId)) continue;
      const existing = entryMap.get(srv.userId);
      if (!existing || (srv.totalScore || 0) > (existing.totalScore || 0)) {
        entryMap.set(srv.userId, { ...srv, isCurrentUser: srv.userId === currentUserId });
      }
    }

    const entries = Array.from(entryMap.values());
    entries.sort((a, b) => {
      if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
      if (b.completedTasksCount !== a.completedTasksCount) return b.completedTasksCount - a.completedTasksCount;
      return b.averageScore - a.averageScore;
    });

    entries.forEach((e, idx) => {
      e.rank = idx + 1;
    });

    this.setLocal(`domain_lb_${domainId}`, entries);
    return entries;
  }

  public subscribeDomainLeaderboard(
    domainId: string,
    currentUserId: string | undefined,
    callback: (entries: DomainLeaderboardEntry[]) => void
  ): () => void {
    this.ensureLiveEvents();

    let disposed = false;
    const refresh = () => {
      if (!domainId) return;
      this.getDomainLeaderboard(domainId, currentUserId).then((list) => {
        if (!disposed) callback(list);
      }).catch(() => {});
    };

    const cached = this.getLocal<DomainLeaderboardEntry[]>(`domain_lb_${domainId}`, []);
    if (cached.length > 0) callback(cached);

    refresh();

    const unsubLb = this.on('leaderboard_updated', refresh);
    const unsubVer = this.on('submission_verified', refresh);
    const unsubSub = this.on('submission_updated', refresh);
    const unsubInt = this.on('internship_updated', refresh);
    const unsubUser = this.on('user_updated', refresh);

    const handleWindowEvent = () => refresh();
    if (typeof window !== 'undefined') {
      window.addEventListener('virintern_leaderboard_updated', handleWindowEvent);
      window.addEventListener('virintern_submission_updated', handleWindowEvent);
      window.addEventListener('virintern_internship_updated', handleWindowEvent);
    }

    const unsubFsLb = this.subscribeSharedFirestore(
      'leaderboard_all',
      () => collection(db, 'leaderboard'),
      () => {
        if (!disposed) refresh();
      }
    );

    const pollInterval = setInterval(refresh, 4000);

    return () => {
      disposed = true;
      clearInterval(pollInterval);
      unsubFsLb();
      unsubLb();
      unsubVer();
      unsubSub();
      unsubInt();
      unsubUser();
      if (typeof window !== 'undefined') {
        window.removeEventListener('virintern_leaderboard_updated', handleWindowEvent);
        window.removeEventListener('virintern_submission_updated', handleWindowEvent);
        window.removeEventListener('virintern_internship_updated', handleWindowEvent);
      }
    };
  }

  // ==========================================
  // COMPANY PORTAL & TALENT DISCOVERY METHODS
  // ==========================================

  private mergeCompaniesList(
    existing: CompanyProfile[],
    incoming: CompanyProfile[]
  ): CompanyProfile[] {
    const map = new Map<string, CompanyProfile>();
    for (const item of existing) {
      if (item?.id) map.set(item.id, item);
    }
    for (const item of incoming) {
      if (!item?.id) continue;
      const prev = map.get(item.id);
      if (!prev) {
        map.set(item.id, item);
        continue;
      }
      const prevTime = Date.parse(prev.updatedAt || prev.submittedAt || prev.createdAt || '') || 0;
      const itemTime = Date.parse(item.updatedAt || item.submittedAt || item.createdAt || '') || 0;
      map.set(item.id, itemTime >= prevTime ? { ...prev, ...item } : { ...item, ...prev });
    }
    return Array.from(map.values()).sort(
      (a, b) =>
        (Date.parse(b.submittedAt || b.createdAt || '') || 0) -
        (Date.parse(a.submittedAt || a.createdAt || '') || 0)
    );
  }

  public async getCompanies(
    forceAdmin = false,
    onFirestoreError?: (err: Error) => void
  ): Promise<CompanyProfile[]> {
    let merged = this.getLocal<CompanyProfile[]>('all_companies', []);

    try {
      const headers = await this.getAuthHeaders();
      const res = await fetchWithTimeout('/api/companies', { headers }, 4000);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.companies)) {
          merged = this.mergeCompaniesList(merged, data.companies as CompanyProfile[]);
        }
      }
    } catch {}

    try {
      if (await canQueryFirestoreWithAuth()) {
        const adminCaller =
          forceAdmin ||
          this.isCallerAdmin(auth?.currentUser?.uid, auth?.currentUser?.email, auth?.currentUser?.emailVerified);
        const fsQuery = adminCaller
          ? collection(db, 'companies')
          : auth?.currentUser?.uid
          ? query(collection(db, 'companies'), where('userId', '==', auth.currentUser.uid))
          : null;
        if (fsQuery) {
          const snap = await withTimeout(getDocs(fsQuery), 6000);
          const fsCompanies: CompanyProfile[] = [];
          snap.forEach((d) => {
            const c = d.data() as CompanyProfile;
            if (c) fsCompanies.push({ ...c, id: c.id || d.id });
          });
          merged = this.mergeCompaniesList(merged, fsCompanies);
        }
      }
    } catch (err: any) {
      const classified = classifyFirestoreError(err);
      if (classified.code !== 'client-timeout') {
        console.warn('[COMPANY] Firestore getCompanies note:', classified);
      }
      if (onFirestoreError && classified.code !== 'service-disabled') {
        onFirestoreError(
          new Error(`Firestore companies read (${classified.code}): ${classified.message}`)
        );
      }
    }

    this.setLocal('all_companies', merged);
    return merged;
  }

  private async _getCompanyWithFsStatus(id: string): Promise<{
    company: CompanyProfile | null;
    existsInFirestore: boolean;
    firestoreStatus?: CompanyVerificationStatus;
  }> {
    if (!id) {
      return { company: null, existsInFirestore: false };
    }
    let resolved: CompanyProfile | null = this.getLocal<CompanyProfile | null>(`company_${id}`, null);
    let existsInFirestore = false;
    let firestoreStatus: CompanyVerificationStatus | undefined;

    try {
      if (await canQueryFirestoreWithAuth()) {
        const snap = await withTimeout(getDoc(doc(db, 'companies', id)), 5000);
        if (snap.exists()) {
          existsInFirestore = true;
          const fsComp = { ...(snap.data() as CompanyProfile), id: snap.id };
          firestoreStatus = fsComp.verificationStatus;
          const prevTime = Date.parse(resolved?.updatedAt || '') || 0;
          const fsTime = Date.parse(fsComp.updatedAt || '') || 0;
          if (!resolved || fsTime >= prevTime) {
            resolved = fsComp;
          }
        }
      }
    } catch {}

    try {
      const headers = await this.getAuthHeaders();
      const res = await fetchWithTimeout(`/api/companies/${encodeURIComponent(id)}`, { headers }, 4000);
      if (res.ok) {
        const data = await res.json();
        if (data?.company) {
          const srvComp = data.company as CompanyProfile;
          const prevTime = Date.parse(resolved?.updatedAt || '') || 0;
          const srvTime = Date.parse(srvComp.updatedAt || '') || 0;
          if (!resolved || srvTime >= prevTime) {
            resolved = srvComp;
          }
        }
      }
    } catch {}

    if (resolved) {
      this.setLocal(`company_${id}`, resolved);
    }
    return { company: resolved, existsInFirestore, firestoreStatus };
  }

  public async getCompany(id: string): Promise<CompanyProfile | null> {
    const res = await this._getCompanyWithFsStatus(id);
    return res.company;
  }

  public subscribeCompany(
    id: string,
    callback: (company: CompanyProfile | null) => void,
    onError?: (err: Error) => void
  ): () => void {
    this.ensureLiveEvents();
    if (!id || typeof id !== 'string' || !id.trim()) {
      callback(null);
      return () => {};
    }

    const cached = this.getLocal<CompanyProfile | null>(`company_${id}`, null);
    if (cached) callback(cached);

    let disposed = false;
    this.getCompany(id)
      .then((c) => {
        if (!disposed) callback(c);
      })
      .catch((e) => {
        if (!disposed && onError) onError(e);
      });

    const unsubLocal = this.on(`company_${id}`, (c) => {
      if (!disposed) callback(c);
    });

    const unsubFs = this.subscribeSharedFirestore(
      `company_doc:${id}`,
      () => doc(db, 'companies', id),
      (snap) => {
        if (disposed) return;
        if (snap.exists()) {
          const fsComp = { ...(snap.data() as CompanyProfile), id: snap.id };
          this.setLocal(`company_${id}`, fsComp);
          callback(fsComp);
        } else {
          callback(null);
        }
      },
      (err) => {
        if (!disposed && onError) {
          const classified = classifyFirestoreError(err);
          onError(
            new Error(`Firestore company read (${classified.code}): ${classified.message}`)
          );
        }
      }
    );

    return () => {
      disposed = true;
      unsubLocal();
      unsubFs();
    };
  }

  public async saveCompany(
    company: Omit<CompanyProfile, 'verificationStatus' | 'talentDiscoveryEnabled'> & {
      verificationStatus?: CompanyVerificationStatus;
      talentDiscoveryEnabled?: boolean;
    }
  ): Promise<CompanyProfile> {
    const uid = auth?.currentUser?.uid || company.userId;
    if (!uid) {
      throw new Error('You must be signed in to register a company profile.');
    }

    const inFlight = this.inFlightCompanySaves.get(uid);
    if (inFlight) {
      return inFlight;
    }

    const savePromise = (async (): Promise<CompanyProfile> => {
      // Single lookup inspects both Firestore doc existence/status and backend store without double getDoc
      const lookup = await this._getCompanyWithFsStatus(uid);
      const existing = lookup.company;
      if (
        existing &&
        (existing.verificationStatus === 'pending' ||
          existing.verificationStatus === 'pending_verification')
      ) {
        throw new Error(
          'Your company verification request is already pending administrator review.'
        );
      }
      if (existing && existing.verificationStatus === 'approved') {
        throw new Error('Your company is already verified and approved.');
      }

      const now = new Date().toISOString();

      const payload: CompanyProfile = {
        id: uid,
        userId: uid,
        name: String(company.name || '').trim().slice(0, 200),
        officialEmail: String(company.officialEmail || auth?.currentUser?.email || '')
          .trim()
          .toLowerCase()
          .slice(0, 254),
        contactPerson: String(company.contactPerson || '').trim().slice(0, 150),
        contactPhone: company.contactPhone ? String(company.contactPhone).trim().slice(0, 32) : '',
        designation: String(company.designation || '').trim().slice(0, 120),
        website: String(company.website || '').trim().slice(0, 512),
        industry: String(company.industry || 'Software & Technology').trim().slice(0, 120),
        location: company.location ? String(company.location).trim().slice(0, 160) : '',
        registrationNumber: company.registrationNumber
          ? String(company.registrationNumber).trim().slice(0, 128)
          : '',
        companySize: company.companySize ? String(company.companySize).trim().slice(0, 64) : '',
        description: String(company.description || '').trim().slice(0, 4000),
        hiringRequirements: Array.isArray(company.hiringRequirements)
          ? company.hiringRequirements.slice(0, 30)
          : [],
        preferredSkills: Array.isArray(company.preferredSkills)
          ? company.preferredSkills.slice(0, 30)
          : [],
        ...(company.logoUrl ? { logoUrl: String(company.logoUrl).slice(0, 2048) } : {}),
        ...(company.verificationDocumentUrl
          ? { verificationDocumentUrl: String(company.verificationDocumentUrl).trim().slice(0, 2048) }
          : {}),
        verificationStatus: 'pending',
        talentDiscoveryEnabled: false,
        submittedAt: now,
        createdAt: existing?.createdAt || company.createdAt || now,
        updatedAt: now,
      };

      if (!payload.name || !payload.officialEmail) {
        throw new Error('Company name and official email are required.');
      }

      let savedInFirestore = false;
      let lastFsError: any = null;

      if (await canQueryFirestoreWithAuth()) {
        try {
          const compRef = doc(db, 'companies', uid);
          const isFsResubmission = Boolean(
            lookup.existsInFirestore && lookup.firestoreStatus === 'rejected'
          );
          if (isFsResubmission) {
            // Resubmitting after rejection modifies only owner-allowed fields under firestore.rules
            await withTimeout(
              updateDoc(
                compRef,
                cleanFirestoreData({
                  name: payload.name,
                  officialEmail: payload.officialEmail,
                  contactPerson: payload.contactPerson,
                  contactPhone: payload.contactPhone,
                  designation: payload.designation,
                  website: payload.website,
                  industry: payload.industry,
                  location: payload.location,
                  registrationNumber: payload.registrationNumber,
                  companySize: payload.companySize,
                  description: payload.description,
                  hiringRequirements: payload.hiringRequirements,
                  preferredSkills: payload.preferredSkills,
                  ...(payload.verificationDocumentUrl
                    ? { verificationDocumentUrl: payload.verificationDocumentUrl }
                    : {}),
                  verificationStatus: 'pending',
                  talentDiscoveryEnabled: false,
                  submittedAt: now,
                  updatedAt: now,
                })
              ),
              6000
            );
          } else {
            // Fresh registration document creation (must omit admin-only fields for firestore.rules)
            await withTimeout(setDoc(compRef, cleanFirestoreData(payload)), 6000);
          }
          savedInFirestore = true;

          // Associate companyId on user doc only if not already set
          const cachedUser = this.getLocal<UserProfile | null>(`user_${uid}`, null);
          if (cachedUser?.companyId !== uid) {
            await withTimeout(
              updateDoc(doc(db, 'users', uid), {
                companyId: uid,
                updatedAt: now,
              }),
              4000
            ).catch(() => {});
          }
        } catch (fsErr) {
          lastFsError = fsErr;
          const classified = classifyFirestoreError(fsErr);
          console.error('[COMPANY] Firestore company save error:', {
            path: `companies/${uid}`,
            code: classified.code,
            message: classified.message,
          });
        }
      }

      let serverSaved: CompanyProfile | null = null;
      try {
        const headers = await this.getAuthHeaders();
        const res = await fetchWithTimeout(
          '/api/companies/register',
          {
            method: 'POST',
            headers,
            body: JSON.stringify(payload),
          },
          5000
        );
        if (res.ok) {
          const data = await res.json().catch(() => ({}));
          if (data?.company) serverSaved = data.company as CompanyProfile;
        }
      } catch {}

      if (!savedInFirestore && !serverSaved) {
        const classified = classifyFirestoreError(lastFsError);
        throw new Error(
          `Could not submit company verification (${classified.code}): ${classified.message}`
        );
      }

      const finalRecord = serverSaved || payload;
      this.setLocal(`company_${uid}`, finalRecord);
      const all = this.mergeCompaniesList(
        this.getLocal<CompanyProfile[]>('all_companies', []),
        [finalRecord]
      );
      this.setLocal('all_companies', all);
      this.emit('all_companies', all);
      this.emit(`company_${uid}`, finalRecord);

      this.notifyAdmins({
        title: 'Company Verification Request Pending',
        message: `${finalRecord.name} submitted verification details (${finalRecord.officialEmail}) for admin approval.`,
        type: 'admin_company_pending',
        actorId: uid,
        companyId: finalRecord.id,
        eventKey: `admin_company_pending_${finalRecord.id}_${finalRecord.submittedAt || finalRecord.updatedAt}`,
        link: 'admin',
      }).catch(() => {});

      return finalRecord;
    })();

    this.inFlightCompanySaves.set(uid, savePromise);
    try {
      return await savePromise;
    } finally {
      this.inFlightCompanySaves.delete(uid);
    }
  }

  public async updateCompany(id: string, updates: Partial<CompanyProfile>): Promise<CompanyProfile> {
    const existing = await this.getCompany(id);
    const safeUpdates = { ...updates };
    delete (safeUpdates as any).verificationStatus;
    delete (safeUpdates as any).talentDiscoveryEnabled;
    delete (safeUpdates as any).rejectionReason;
    delete (safeUpdates as any).verificationNotes;
    delete (safeUpdates as any).reviewedBy;
    delete (safeUpdates as any).reviewedByUid;
    delete (safeUpdates as any).reviewedAt;

    const now = new Date().toISOString();
    const updated: CompanyProfile = {
      ...(existing || ({} as CompanyProfile)),
      ...safeUpdates,
      id,
      updatedAt: now,
    };

    if (await canQueryFirestoreWithAuth()) {
      await withTimeout(
        updateDoc(doc(db, 'companies', id), cleanFirestoreData({ ...safeUpdates, updatedAt: now })),
        5000
      );
    }

    try {
      const headers = await this.getAuthHeaders();
      await fetchWithTimeout(
        `/api/companies/${encodeURIComponent(id)}`,
        {
          method: 'PUT',
          headers,
          body: JSON.stringify(safeUpdates),
        },
        4000
      );
    } catch {}

    this.setLocal(`company_${id}`, updated);
    const all = this.mergeCompaniesList(
      this.getLocal<CompanyProfile[]>('all_companies', []),
      [updated]
    );
    this.setLocal('all_companies', all);
    this.emit('all_companies', all);
    this.emit(`company_${id}`, updated);
    return updated;
  }

  public async verifyCompany(
    companyId: string,
    status: CompanyVerificationStatus,
    notesOrRejectionReason?: string,
    reviewerName?: string
  ): Promise<CompanyProfile> {
    const adminUid = auth?.currentUser?.uid || '';
    const resolvedReviewer =
      reviewerName || auth?.currentUser?.displayName || auth?.currentUser?.email || 'VirIntern Admin';
    const cleanReason = String(notesOrRejectionReason || '').trim().slice(0, 1000);
    if (status === 'rejected' && !cleanReason) {
      throw new Error('Please provide a rejection reason before rejecting a company.');
    }

    const existing = await this.getCompany(companyId);
    const allCached = this.getLocal<CompanyProfile[]>('all_companies', []);
    const target = existing || allCached.find((c) => c.id === companyId);
    if (!target) {
      throw new Error('Company registration record not found.');
    }

    const now = new Date().toISOString();
    const updated: CompanyProfile = {
      ...target,
      id: target.id || companyId,
      userId: target.userId || companyId,
      name: String(target.name || 'Company').slice(0, 200),
      officialEmail: String(target.officialEmail || '').slice(0, 254),
      createdAt: target.createdAt || target.submittedAt || now,
      verificationStatus: status,
      talentDiscoveryEnabled: status === 'approved',
      ...(status === 'rejected'
        ? { rejectionReason: cleanReason, verificationNotes: cleanReason }
        : cleanReason
        ? { verificationNotes: cleanReason }
        : {}),
      reviewedBy: resolvedReviewer.slice(0, 150),
      reviewedByUid: adminUid ? adminUid.slice(0, 128) : undefined,
      reviewedAt: now,
      updatedAt: now,
    };
    if (status === 'approved') {
      delete updated.rejectionReason;
    }

    let savedInFirestore = false;
    let lastErr: any = null;
    if (await canQueryFirestoreWithAuth()) {
      try {
        const compRef = doc(db, 'companies', companyId);
        // Clean full document write ensures old rejectionReason is cleared on approval while passing isValidCompany
        await withTimeout(setDoc(compRef, cleanFirestoreData(updated)), 6000);
        savedInFirestore = true;

        if (adminUid) {
          const logId = `audit_comp_${Date.now()}`;
          await withTimeout(
            setDoc(
              doc(db, 'auditLogs', logId),
              cleanFirestoreData({
                id: logId,
                adminId: adminUid,
                adminEmail: auth?.currentUser?.email || '',
                action: `ADMIN_COMPANY_${status.toUpperCase()}`,
                targetType: 'COMPANY',
                targetId: companyId,
                reason: cleanReason || `${updated.name} marked ${status}`,
                timestamp: now,
              })
            ),
            4000
          ).catch(() => {});
        }
      } catch (fsErr) {
        lastErr = fsErr;
        const classified = classifyFirestoreError(fsErr);
        console.error('[COMPANY] Firestore verifyCompany error:', classified);
      }
    }

    let savedViaServer = false;
    try {
      const headers = await this.getAuthHeaders();
      const res = await fetchWithTimeout(
        `/api/admin/companies/${encodeURIComponent(companyId)}/verify`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            status,
            rejectionReason: status === 'rejected' ? cleanReason : undefined,
            verificationNotes: cleanReason || undefined,
            reviewerName: resolvedReviewer,
            companySnapshot: updated,
          }),
        },
        5000
      );
      if (res.ok) savedViaServer = true;
    } catch {}

    if (!savedInFirestore && !savedViaServer) {
      const classified = classifyFirestoreError(lastErr);
      throw new Error(
        `Unable to save company verification decision (${classified.code}): ${classified.message}`
      );
    }

    this.setLocal(`company_${companyId}`, updated);
    const nextAll = this.mergeCompaniesList(allCached, [updated]);
    this.setLocal('all_companies', nextAll);
    this.emit('all_companies', nextAll);
    this.emit(`company_${companyId}`, updated);

    // Notify company account in real time
    if (updated.userId) {
      await this.addNotification({
        userId: updated.userId,
        title:
          status === 'approved'
            ? 'Company Verification Approved'
            : status === 'rejected'
            ? 'Company Verification Update Required'
            : `Company Status Updated: ${status}`,
        message:
          status === 'approved'
            ? `${updated.name} has been verified! You now have full access to Talent Discovery, Shortlists, and Job Postings.`
            : status === 'rejected'
            ? `Your company verification for ${updated.name} was not approved. Reason: ${cleanReason}`
            : `Your company verification status is now ${status}.`,
        type: status === 'approved' ? 'submission_approved' : 'submission_rejected',
        recipientRole: 'company',
        companyId,
        eventKey: `company_verified_${companyId}_${status}_${now}`,
        link: 'company',
      }).catch(() => {});
    }

    return updated;
  }

  public subscribeCompanies(
    callback: (companies: CompanyProfile[], meta?: { fromFirestore?: boolean }) => void,
    onError?: (err: Error) => void,
    forceAdmin = false
  ): () => void {
    this.ensureLiveEvents();
    const initial = this.getLocal<CompanyProfile[]>('all_companies', []);
    if (initial.length > 0) {
      callback(initial, { fromFirestore: false });
    }

    let disposed = false;
    this.getCompanies(forceAdmin, (fsErr) => {
      if (!disposed && onError) onError(fsErr);
    })
      .then((list) => {
        if (!disposed) callback(list, { fromFirestore: false });
      })
      .catch((err) => {
        if (!disposed && onError) onError(err);
      });

    const unsubLocal = this.on('all_companies', (list) => {
      if (!disposed) callback(list, { fromFirestore: false });
    });

    const adminCaller =
      forceAdmin ||
      this.isCallerAdmin(auth?.currentUser?.uid, auth?.currentUser?.email, auth?.currentUser?.emailVerified);
    const currentUid = auth?.currentUser?.uid || '';
    const sharedKey = adminCaller
      ? 'companies_all_admin'
      : `companies_user:${currentUid || 'anonymous'}`;

    const unsubFs = this.subscribeSharedFirestore(
      sharedKey,
      () => {
        const isAdminNow =
          forceAdmin ||
          this.isCallerAdmin(auth?.currentUser?.uid, auth?.currentUser?.email, auth?.currentUser?.emailVerified);
        if (isAdminNow) return collection(db, 'companies');
        if (auth?.currentUser?.uid) {
          return query(collection(db, 'companies'), where('userId', '==', auth.currentUser.uid));
        }
        return null;
      },
      (snap) => {
        if (disposed) return;
        const fsCompanies: CompanyProfile[] = [];
        snap.forEach((d: any) => {
          const c = d.data() as CompanyProfile;
          if (c) fsCompanies.push({ ...c, id: c.id || d.id });
        });
        const cached = this.getLocal<CompanyProfile[]>('all_companies', []);
        const merged = this.mergeCompaniesList(cached, fsCompanies);
        this.setLocal('all_companies', merged);
        callback(merged, { fromFirestore: true });

        if (adminCaller && fsCompanies.length > 0) {
          this.getAuthHeaders()
            .then((headers) =>
              fetch('/api/companies/sync', {
                method: 'POST',
                headers,
                body: JSON.stringify({ companies: fsCompanies }),
              })
            )
            .catch(() => {});
        }
      },
      (err) => {
        if (!disposed && onError) {
          const classified = classifyFirestoreError(err);
          onError(
            new Error(`Firestore companies listener (${classified.code}): ${classified.message}`)
          );
        }
      }
    );

    return () => {
      disposed = true;
      unsubLocal();
      unsubFs();
    };
  }

  // Candidates & Talent Discovery
  public async getCandidates(filters?: {
    domain?: string;
    search?: string;
    minScore?: number;
    status?: string;
  }): Promise<CandidateProfileView[]> {
    try {
      const q = new URLSearchParams();
      if (filters?.domain) q.set('domain', filters.domain);
      if (filters?.search) q.set('search', filters.search);
      if (filters?.minScore) q.set('minScore', String(filters.minScore));
      if (filters?.status) q.set('status', filters.status);

      const headers = await this.getAuthHeaders();
      const res = await fetch(`/api/candidates?${q.toString()}`, { headers });
      if (res.ok) {
        const data = await res.json();
        if (data.candidates) {
          this.setLocal('talent_candidates', data.candidates);
          return data.candidates;
        }
      }
    } catch {}

    const users = await this.getAllUsers();
    const students = users.filter(u => u.role !== 'admin' && u.role !== 'company');
    const allSubs = await this.getSubmissions();
    const allEvals = this.getLocal<TaskEvaluationRecord[]>('all_evaluations', []);

    const list: CandidateProfileView[] = students.map((s, idx) => {
      const userSubs = allSubs.filter(sub => sub.userId === s.uid && sub.status === 'approved');
      const userEvals = allEvals.filter(e => e.userId === s.uid);
      const scores = userEvals.map(e => e.totalScore);
      const averageScore = scores.length > 0
        ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length)
        : (userSubs.length > 0 ? 88 : 0);
      const totalPoints = userEvals.reduce((a, b) => a + (b.earnedPoints || b.totalScore || 0), 0) || (userSubs.length * 100);

      const domainId = s.selectedDomain || 'web-dev';
      const domainName = s.selectedDomain || 'Web Development';

      const verifiedProjects = userSubs.map(sub => ({
        taskNumber: sub.taskNumber,
        title: sub.projectTitle || `Milestone ${sub.taskNumber}`,
        githubUrl: sub.githubUrl || sub.repositoryURL,
        projectUrl: sub.projectUrl || sub.demoURL,
        score: sub.rubricScore || 90,
        status: sub.status,
        verifiedAt: sub.reviewedAt || sub.submittedAt
      }));

      const defaultSkills = ['React', 'TypeScript', 'Node.js', 'Problem Solving', 'Git'];
      const skills = (s.skills && s.skills.length > 0) ? s.skills : defaultSkills;
      const progress = Math.min(100, Math.max(s.progress || 0, userSubs.length * 20));

      return {
        studentId: s.uid,
        displayName: s.name,
        photoURL: s.photoURL,
        domainId,
        domainName,
        progress,
        averageScore,
        totalPoints,
        rank: idx + 1,
        skills,
        bio: s.bio || `Specialized ${domainName} Virtual Intern delivering practical verified deliverables.`,
        completedTasksCount: userSubs.length,
        verifiedProjects,
        internshipStatus: progress >= 100 ? 'completed' : 'active',
        resumeUrl: s.consentShareResume !== false ? s.resumeUrl : undefined,
        githubProfileUrl: s.githubProfileUrl,
        linkedinProfileUrl: s.linkedinProfileUrl,
        consentShareProfile: s.consentShareProfile !== false,
        consentShareResume: s.consentShareResume !== false,
        lastActive: s.updatedAt || s.createdAt || new Date().toISOString()
      };
    });

    list.sort((a, b) => (b.totalPoints - a.totalPoints) || (b.averageScore - a.averageScore));
    list.forEach((c, i) => { c.rank = i + 1; });
    this.setLocal('talent_candidates', list);
    return list;
  }

  public subscribeCandidates(callback: (candidates: CandidateProfileView[]) => void): () => void {
    callback(this.getLocal<CandidateProfileView[]>('talent_candidates', []));
    this.getCandidates().then(callback).catch(() => {});
    return this.on('talent_candidates', callback);
  }

  // Shortlisting (Dual-synced with Firestore /shortlists + isolated /shortlistNotes + Express /api/shortlists)
  private mergeShortlistsList(...lists: ShortlistRecord[][]): ShortlistRecord[] {
    const map = new Map<string, ShortlistRecord>();
    for (const list of lists) {
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        if (!item?.id) continue;
        const prev = map.get(item.id);
        if (!prev) {
          map.set(item.id, { ...item });
          continue;
        }
        const prevTime = Date.parse(prev.updatedAt || prev.createdAt || '') || 0;
        const itemTime = Date.parse(item.updatedAt || item.createdAt || '') || 0;
        const merged =
          itemTime >= prevTime
            ? { ...prev, ...item, privateNotes: item.privateNotes ?? prev.privateNotes }
            : { ...item, ...prev, privateNotes: prev.privateNotes ?? item.privateNotes };
        map.set(item.id, merged);
      }
    }
    return Array.from(map.values()).sort(
      (a, b) =>
        (Date.parse(b.updatedAt || b.createdAt || '') || 0) -
        (Date.parse(a.updatedAt || a.createdAt || '') || 0)
    );
  }

  private buildFirestoreShortlistDoc(record: ShortlistRecord): Record<string, any> {
    const clean = stripPrivateShortlistFields(record) as Record<string, any>;
    delete clean.privateNotes;
    delete clean.studentEmail;
    return cleanFirestoreData(clean);
  }

  public async getShortlists(companyId?: string): Promise<ShortlistRecord[]> {
    const key = companyId ? `shortlists_${companyId}` : 'all_shortlists';
    let merged = this.getLocal<ShortlistRecord[]>(key, []);

    try {
      const url = companyId
        ? `/api/shortlists?companyId=${encodeURIComponent(companyId)}`
        : '/api/shortlists';
      const headers = await this.getAuthHeaders();
      const res = await fetchWithTimeout(url, { headers, cache: 'no-store' }, 4000);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.shortlists)) {
          merged = this.mergeShortlistsList(merged, data.shortlists as ShortlistRecord[]);
        }
      }
    } catch {}

    try {
      if (await canQueryFirestoreWithAuth()) {
        const adminCaller = this.isCallerAdmin(
          auth?.currentUser?.uid,
          auth?.currentUser?.email,
          auth?.currentUser?.emailVerified
        );
        const fsQuery = companyId
          ? query(collection(db, 'shortlists'), where('companyId', '==', companyId))
          : adminCaller
          ? collection(db, 'shortlists')
          : null;
        if (fsQuery) {
          const snap = await withTimeout(getDocs(fsQuery), 5500);
          const fsList: ShortlistRecord[] = [];
          snap.forEach((d) => {
            const item = d.data() as ShortlistRecord;
            if (item) fsList.push({ ...item, id: item.id || d.id });
          });

          // Merge confidential company hiring notes from isolated shortlistNotes collection
          try {
            const notesQuery = companyId
              ? query(collection(db, 'shortlistNotes'), where('companyId', '==', companyId))
              : collection(db, 'shortlistNotes');
            const notesSnap = await withTimeout(getDocs(notesQuery), 4500);
            const notesById = new Map<string, string>();
            notesSnap.forEach((nd) => {
              const ndata = nd.data() as any;
              if (ndata?.privateNotes !== undefined) {
                notesById.set(ndata.shortlistId || nd.id, String(ndata.privateNotes));
              }
            });
            fsList.forEach((item) => {
              if (notesById.has(item.id)) {
                item.privateNotes = notesById.get(item.id);
              }
            });
          } catch {}

          merged = this.mergeShortlistsList(merged, fsList);
        }
      }
    } catch {}

    const filtered = companyId ? merged.filter((s) => s.companyId === companyId) : merged;
    this.setLocal(key, filtered);
    return filtered;
  }

  public async getStudentShortlists(studentId: string): Promise<ShortlistRecord[]> {
    if (!studentId || typeof studentId !== 'string' || !studentId.trim()) return [];
    const key = `student_shortlists_${studentId}`;
    let merged = this.getLocal<ShortlistRecord[]>(key, []).map(stripPrivateShortlistFields);

    try {
      const headers = await this.getAuthHeaders();
      const res = await fetchWithTimeout('/api/shortlists/mine', { headers, cache: 'no-store' }, 4000);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.shortlists)) {
          merged = this.mergeShortlistsList(
            merged,
            (data.shortlists as ShortlistRecord[]).map(stripPrivateShortlistFields)
          );
        }
      }
    } catch {}

    try {
      if (await canQueryFirestoreWithAuth()) {
        const snap = await withTimeout(
          getDocs(query(collection(db, 'shortlists'), where('studentId', '==', studentId))),
          5500
        );
        const fsList: ShortlistRecord[] = [];
        snap.forEach((d) => {
          const item = d.data() as ShortlistRecord;
          if (item) fsList.push(stripPrivateShortlistFields({ ...item, id: item.id || d.id }));
        });
        merged = this.mergeShortlistsList(merged, fsList);
      }
    } catch {}

    const filtered = merged.filter((s) => s.studentId === studentId).map(stripPrivateShortlistFields);
    this.setLocal(key, filtered);
    return filtered;
  }

  public subscribeStudentShortlists(
    studentId: string,
    callback: (shortlists: ShortlistRecord[]) => void
  ): () => void {
    if (!studentId || typeof studentId !== 'string' || !studentId.trim()) return () => {};
    this.ensureLiveEvents();
    const key = `student_shortlists_${studentId}`;
    const cached = this.getLocal<ShortlistRecord[]>(key, []).map(stripPrivateShortlistFields);
    callback(cached);

    let disposed = false;
    this.getStudentShortlists(studentId)
      .then((list) => {
        if (!disposed) callback(list);
      })
      .catch(() => {});

    const unsubLocal = this.on(key, (data: ShortlistRecord[]) => {
      if (!disposed) callback((data || []).map(stripPrivateShortlistFields));
    });

    const unsubFs = this.subscribeSharedFirestore(
      `shortlists_student:${studentId}`,
      () => query(collection(db, 'shortlists'), where('studentId', '==', studentId)),
      (snap) => {
        if (disposed) return;
        const fsList: ShortlistRecord[] = [];
        snap.forEach((d: any) => {
          const item = d.data() as ShortlistRecord;
          if (item) fsList.push(stripPrivateShortlistFields({ ...item, id: item.id || d.id }));
        });
        const merged = this.mergeShortlistsList(
          this.getLocal<ShortlistRecord[]>(key, []),
          fsList
        )
          .filter((s) => s.studentId === studentId)
          .map(stripPrivateShortlistFields);
        this.setLocal(key, merged);
        callback(merged);
      },
      (err) => {
        console.warn('Firestore student shortlists subscription fallback:', err?.message || err);
      }
    );

    return () => {
      disposed = true;
      unsubLocal();
      unsubFs();
    };
  }

  public async addToShortlist(
    item: Omit<ShortlistRecord, 'id' | 'createdAt' | 'updatedAt'>,
    options?: { skipNotification?: boolean; preventDuplicate?: boolean }
  ): Promise<ShortlistRecord> {
    const uid = auth?.currentUser?.uid || '';
    const adminCaller = this.isCallerAdmin(
      uid,
      auth?.currentUser?.email,
      auth?.currentUser?.emailVerified
    );

    if (!adminCaller) {
      const comp = await this.getCompany(item.companyId);
      if (!comp || comp.verificationStatus !== 'approved') {
        throw new Error('Only verified and approved companies can shortlist candidates.');
      }
    }

    const id = buildDeterministicShortlistId(item.companyId, item.studentId, item.opportunityId);
    const existingList = this.getLocal<ShortlistRecord[]>(`shortlists_${item.companyId}`, []);
    const existingLocal = existingList.find((s) => s.id === id);

    if (
      options?.preventDuplicate &&
      existingLocal &&
      existingLocal.status !== 'rejected'
    ) {
      throw new Error(
        `This candidate is already shortlisted for "${existingLocal.opportunityTitle || existingLocal.roleOrOpportunityTitle}".`
      );
    }

    const now = new Date().toISOString();
    const record: ShortlistRecord = {
      ...item,
      id,
      source: (item.source || (item.applicationId ? 'application' : 'talent_discovery')) as ShortlistSource,
      opportunityTitle: item.opportunityTitle || item.roleOrOpportunityTitle,
      shortlistedByUid: item.shortlistedByUid || uid || item.companyId,
      shortlistedByName:
        item.shortlistedByName ||
        auth?.currentUser?.displayName ||
        item.companyName,
      createdAt: existingLocal?.createdAt || now,
      updatedAt: now,
    };

    const fsAuthed = await canQueryFirestoreWithAuth();
    let savedInFirestore = false;
    let lastFsErr: any = null;
    if (fsAuthed) {
      try {
        const fsDoc = this.buildFirestoreShortlistDoc(record);
        await withTimeout(setDoc(doc(db, 'shortlists', id), fsDoc), 5500);
        if (record.privateNotes && String(record.privateNotes).trim()) {
          await withTimeout(
            setDoc(
              doc(db, 'shortlistNotes', id),
              cleanFirestoreData({
                id,
                shortlistId: id,
                companyId: record.companyId,
                studentId: record.studentId,
                privateNotes: String(record.privateNotes).trim().slice(0, 2000),
                createdAt: record.createdAt,
                updatedAt: now,
              })
            ),
            4500
          ).catch(() => {});
        }
        savedInFirestore = true;
      } catch (err) {
        lastFsErr = err;
      }
    }

    let serverSaved: ShortlistRecord | null = null;
    try {
      const headers = await this.getAuthHeaders();
      const res = await fetchWithTimeout(
        '/api/shortlists',
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            ...record,
            preventDuplicate: options?.preventDuplicate,
            skipNotification: options?.skipNotification,
          }),
        },
        5000
      );
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        if (res.status === 401 || res.status === 403) {
          throw new Error(errData.error || 'Company verification approval is required before shortlisting candidates.');
        }
        if (res.status === 409) {
          throw new Error(errData.error || 'Candidate is already shortlisted for this role.');
        }
      } else {
        const d = await res.json().catch(() => ({}));
        if (d?.shortlist) serverSaved = d.shortlist as ShortlistRecord;
      }
    } catch (err: any) {
      if (
        err?.message?.includes('approval') ||
        err?.message?.includes('Authentication') ||
        err?.message?.includes('already shortlisted')
      ) {
        throw err;
      }
    }

    if (!savedInFirestore && !serverSaved && fsAuthed && lastFsErr) {
      const classified = classifyFirestoreError(lastFsErr);
      if (classified.code !== 'service-disabled') {
        throw new Error(`Unable to save shortlist (${classified.code}): ${classified.message}`);
      }
    }

    const finalRecord = serverSaved || record;

    const compList = this.mergeShortlistsList(existingList, [finalRecord]);
    this.setLocal(`shortlists_${item.companyId}`, compList);
    this.emit(`shortlists_${item.companyId}`, compList);

    const allList = this.mergeShortlistsList(
      this.getLocal<ShortlistRecord[]>('all_shortlists', []),
      [finalRecord]
    );
    this.setLocal('all_shortlists', allList);

    const safeStudentRecord = stripPrivateShortlistFields(finalRecord);
    const stuList = this.mergeShortlistsList(
      this.getLocal<ShortlistRecord[]>(`student_shortlists_${item.studentId}`, []),
      [safeStudentRecord]
    );
    this.setLocal(`student_shortlists_${item.studentId}`, stuList);
    this.emit(`student_shortlists_${item.studentId}`, stuList);

    if (!options?.skipNotification) {
      await this.addNotification({
        userId: item.studentId,
        title: '🎉 Corporate Shortlist Notification!',
        message: `${item.companyName} shortlisted you for "${finalRecord.opportunityTitle || finalRecord.roleOrOpportunityTitle}"${finalRecord.source === 'leaderboard' ? ' from the Leaderboard' : ''}.`,
        type: 'shortlisted',
        recipientRole: 'student',
        actorId: uid || item.companyId,
        companyId: item.companyId,
        opportunityId: item.opportunityId,
        applicationId: item.applicationId,
        shortlistId: finalRecord.id,
        eventKey: `shortlisted_${finalRecord.id}`,
        link: 'opportunities',
      }).catch(() => {});
    }

    return finalRecord;
  }

  public async updateShortlist(
    id: string,
    updates: Partial<ShortlistRecord>,
    companyIdHint?: string
  ): Promise<void> {
    const compKey = companyIdHint ? `shortlists_${companyIdHint}` : '';
    const compCached = compKey ? this.getLocal<ShortlistRecord[]>(compKey, []) : [];
    const allCached = this.getLocal<ShortlistRecord[]>('all_shortlists', []);
    let target = compCached.find((s) => s.id === id) || allCached.find((s) => s.id === id);

    const fsAuthed = await canQueryFirestoreWithAuth();
    if (!target && fsAuthed) {
      try {
        const snap = await withTimeout(getDoc(doc(db, 'shortlists', id)), 4500);
        if (snap.exists()) {
          target = { ...(snap.data() as ShortlistRecord), id: snap.id };
        }
      } catch {}
    }

    const now = new Date().toISOString();
    const updated: ShortlistRecord | null = target
      ? { ...target, ...updates, id, updatedAt: now }
      : null;

    if (fsAuthed) {
      const publicPatch: Record<string, any> = { updatedAt: now };
      if (updates.status !== undefined) publicPatch.status = updates.status;
      if (updates.roleOrOpportunityTitle !== undefined) {
        publicPatch.roleOrOpportunityTitle = updates.roleOrOpportunityTitle;
      }
      if (updates.opportunityTitle !== undefined) {
        publicPatch.opportunityTitle = updates.opportunityTitle;
      }
      try {
        await withTimeout(updateDoc(doc(db, 'shortlists', id), cleanFirestoreData(publicPatch)), 5000);
      } catch {}

      if (updates.privateNotes !== undefined && (target?.companyId || companyIdHint)) {
        try {
          await withTimeout(
            setDoc(
              doc(db, 'shortlistNotes', id),
              cleanFirestoreData({
                id,
                shortlistId: id,
                companyId: target?.companyId || companyIdHint,
                studentId: target?.studentId || '',
                privateNotes: String(updates.privateNotes || '').trim().slice(0, 2000),
                createdAt: target?.createdAt || now,
                updatedAt: now,
              }),
              { merge: true }
            ),
            4500
          );
        } catch {}
      }
    }

    try {
      const headers = await this.getAuthHeaders();
      await fetchWithTimeout(`/api/shortlists/${encodeURIComponent(id)}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify(updates),
      }, 4500);
    } catch {}

    if (updated) {
      const nextAll = this.mergeShortlistsList(allCached, [updated]);
      this.setLocal('all_shortlists', nextAll);

      const resolvedCompanyId = updated.companyId || companyIdHint;
      if (resolvedCompanyId) {
        const nextComp = this.mergeShortlistsList(
          this.getLocal<ShortlistRecord[]>(`shortlists_${resolvedCompanyId}`, []),
          [updated]
        );
        this.setLocal(`shortlists_${resolvedCompanyId}`, nextComp);
        this.emit(`shortlists_${resolvedCompanyId}`, nextComp);
      }
      if (updated.studentId) {
        const safeStu = stripPrivateShortlistFields(updated);
        const nextStu = this.mergeShortlistsList(
          this.getLocal<ShortlistRecord[]>(`student_shortlists_${updated.studentId}`, []),
          [safeStu]
        );
        this.setLocal(`student_shortlists_${updated.studentId}`, nextStu);
        this.emit(`student_shortlists_${updated.studentId}`, nextStu);
      }
    }
  }

  public async removeFromShortlist(id: string, companyId?: string, studentIdHint?: string): Promise<void> {
    const compList = companyId
      ? this.getLocal<ShortlistRecord[]>(`shortlists_${companyId}`, [])
      : this.getLocal<ShortlistRecord[]>('all_shortlists', []);
    const matched = compList.find((s) => s.id === id);
    const resolvedCompanyId = companyId || matched?.companyId;
    const resolvedStudentId = studentIdHint || matched?.studentId;

    const fsAuthed = await canQueryFirestoreWithAuth();
    if (fsAuthed) {
      await withTimeout(deleteDoc(doc(db, 'shortlists', id)), 5000).catch(() => {});
      await withTimeout(deleteDoc(doc(db, 'shortlistNotes', id)), 4000).catch(() => {});
    }

    try {
      const headers = await this.getAuthHeaders();
      await fetchWithTimeout(`/api/shortlists/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers,
      }, 4500);
    } catch {}

    const nextAll = this.getLocal<ShortlistRecord[]>('all_shortlists', []).filter((s) => s.id !== id);
    this.setLocal('all_shortlists', nextAll);

    if (resolvedCompanyId) {
      const nextComp = this.getLocal<ShortlistRecord[]>(`shortlists_${resolvedCompanyId}`, []).filter(
        (s) => s.id !== id
      );
      this.setLocal(`shortlists_${resolvedCompanyId}`, nextComp);
      this.emit(`shortlists_${resolvedCompanyId}`, nextComp);
    }

    if (resolvedStudentId) {
      const nextStu = this.getLocal<ShortlistRecord[]>(`student_shortlists_${resolvedStudentId}`, []).filter(
        (s) => s.id !== id
      );
      this.setLocal(`student_shortlists_${resolvedStudentId}`, nextStu);
      this.emit(`student_shortlists_${resolvedStudentId}`, nextStu);
    }
  }

  public subscribeShortlists(companyId: string, callback: (shortlists: ShortlistRecord[]) => void): () => void {
    if (!companyId || typeof companyId !== 'string' || !companyId.trim()) return () => {};
    this.ensureLiveEvents();
    const key = `shortlists_${companyId}`;
    callback(this.getLocal<ShortlistRecord[]>(key, []));

    let disposed = false;
    this.getShortlists(companyId)
      .then((list) => {
        if (!disposed) callback(list);
      })
      .catch(() => {});

    const unsubLocal = this.on(key, (data) => {
      if (!disposed) callback(data);
    });

    const unsubFs = this.subscribeSharedFirestore(
      `shortlists_company:${companyId}`,
      () => query(collection(db, 'shortlists'), where('companyId', '==', companyId)),
      (snap) => {
        if (disposed) return;
        const fsList: ShortlistRecord[] = [];
        snap.forEach((d: any) => {
          const item = d.data() as ShortlistRecord;
          if (item) fsList.push({ ...item, id: item.id || d.id });
        });
        const merged = this.mergeShortlistsList(this.getLocal<ShortlistRecord[]>(key, []), fsList).filter(
          (s) => s.companyId === companyId
        );
        this.setLocal(key, merged);
        callback(merged);
      },
      (err) => {
        console.warn('Firestore company shortlists subscription fallback:', err?.message || err);
      }
    );

    return () => {
      disposed = true;
      unsubLocal();
      unsubFs();
    };
  }

  public async getCandidatePublicProfile(
    studentId: string,
    leaderboardEntry?: LeaderboardRecord
  ): Promise<CandidateProfileView | null> {
    if (!studentId) return null;
    try {
      const candidates = await this.getCandidates();
      const matched = candidates.find((c) => c.studentId === studentId);
      if (matched) return matched;
    } catch {}

    if (leaderboardEntry) {
      return {
        studentId,
        displayName: leaderboardEntry.userName || 'Student Intern',
        photoURL: leaderboardEntry.userPhoto,
        domainId: leaderboardEntry.domainId || 'general',
        domainName: leaderboardEntry.domainName || leaderboardEntry.domainId || 'Virtual Internship',
        progress: Math.min(100, (leaderboardEntry.tasksCompleted || 0) * 20),
        averageScore: leaderboardEntry.averageScore || 0,
        totalPoints: leaderboardEntry.totalPoints || 0,
        rank: leaderboardEntry.rank || 0,
        skills: leaderboardEntry.badges && leaderboardEntry.badges.length > 0
          ? leaderboardEntry.badges
          : ['Verified Project Delivery'],
        bio: `Verified VirIntern performer ranked #${leaderboardEntry.rank || '-'} in ${leaderboardEntry.domainName || 'Virtual Internship'}.`,
        completedTasksCount: leaderboardEntry.tasksCompleted || 0,
        verifiedProjects: [],
        internshipStatus: (leaderboardEntry.tasksCompleted || 0) >= 5 ? 'completed' : 'active',
        consentShareProfile: true,
        consentShareResume: false,
        lastActive: leaderboardEntry.updatedAt || new Date().toISOString(),
      };
    }
    return null;
  }

  // Opportunities (Firestore collection: opportunities/{opportunityId})
  private mergeOpportunitiesList(
    existing: RecruitmentOpportunity[],
    incoming: RecruitmentOpportunity[]
  ): RecruitmentOpportunity[] {
    const map = new Map<string, RecruitmentOpportunity>();
    for (const item of existing || []) {
      if (item?.id) map.set(item.id, item);
    }
    for (const item of incoming || []) {
      if (!item?.id) continue;
      const prev = map.get(item.id);
      if (!prev) {
        map.set(item.id, item);
        continue;
      }
      const prevTime = Date.parse(prev.updatedAt || prev.createdAt || '') || 0;
      const itemTime = Date.parse(item.updatedAt || item.createdAt || '') || 0;
      map.set(item.id, itemTime >= prevTime ? { ...prev, ...item } : { ...item, ...prev });
    }
    return Array.from(map.values()).sort(
      (a, b) =>
        (Date.parse(b.createdAt || b.updatedAt || '') || 0) -
        (Date.parse(a.createdAt || a.updatedAt || '') || 0)
    );
  }

  public async getOpportunities(
    companyId?: string,
    approvedOnly = false,
    forceAdmin = false,
    onFirestoreError?: (err: Error) => void
  ): Promise<RecruitmentOpportunity[]> {
    const cacheKey = companyId
      ? `opps_${companyId}`
      : approvedOnly
      ? 'approved_opportunities'
      : 'all_opportunities';
    let merged = this.getLocal<RecruitmentOpportunity[]>(cacheKey, []);

    try {
      const q = new URLSearchParams();
      if (companyId) q.set('companyId', companyId);
      if (approvedOnly) q.set('approvedOnly', 'true');
      const headers = await this.getAuthHeaders();
      const res = await fetchWithTimeout(`/api/opportunities?${q.toString()}`, { headers }, 4000);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.opportunities)) {
          merged = this.mergeOpportunitiesList(merged, data.opportunities as RecruitmentOpportunity[]);
        }
      }
    } catch {}

    try {
      if (await canQueryFirestoreWithAuth()) {
        const adminCaller =
          forceAdmin ||
          this.isCallerAdmin(auth?.currentUser?.uid, auth?.currentUser?.email, auth?.currentUser?.emailVerified);
        const fsQuery = approvedOnly
          ? query(collection(db, 'opportunities'), where('approvalStatus', '==', 'approved'))
          : companyId
          ? query(collection(db, 'opportunities'), where('companyId', '==', companyId))
          : adminCaller
          ? collection(db, 'opportunities')
          : query(collection(db, 'opportunities'), where('approvalStatus', '==', 'approved'));

        logDbDiagnostic('info', 'Query started', {
          operation: 'getOpportunities',
          path: 'opportunities',
          extra: { companyId: companyId || null, approvedOnly, adminCaller },
        });
        const snap = await withTimeout(getDocs(fsQuery), 6000);
        const fsList: RecruitmentOpportunity[] = [];
        snap.forEach((d) => {
          const item = d.data() as RecruitmentOpportunity;
          if (item) {
            fsList.push({ ...item, id: item.id || d.id });
          }
        });
        merged = this.mergeOpportunitiesList(merged, fsList);
        logDbDiagnostic('info', 'Query completed', {
          operation: 'getOpportunities',
          path: 'opportunities',
          extra: { count: fsList.length },
        });
      }
    } catch (err: any) {
      const classified = classifyFirestoreError(err);
      logDbDiagnostic('error', 'Error', {
        operation: 'getOpportunities',
        path: 'opportunities',
        errorCode: classified.code,
        errorMessage: classified.message,
      });
      if (onFirestoreError && classified.code !== 'service-disabled') {
        onFirestoreError(
          new Error(`Firestore opportunities read (${classified.code}): ${classified.message}`)
        );
      }
    }

    const filtered = merged.filter((o) => {
      if (companyId && o.companyId !== companyId) return false;
      if (approvedOnly && (o.approvalStatus !== 'approved' || o.isActive === false)) return false;
      return true;
    });

    this.setLocal(cacheKey, filtered);
    if (!companyId && !approvedOnly) {
      this.setLocal(
        'approved_opportunities',
        filtered.filter((o) => o.approvalStatus === 'approved' && o.isActive !== false)
      );
    }
    return filtered;
  }

  public async createOpportunity(
    data: Omit<RecruitmentOpportunity, 'id' | 'createdAt' | 'updatedAt' | 'approvalStatus'>
  ): Promise<RecruitmentOpportunity> {
    const uid = auth?.currentUser?.uid || data.companyId;
    if (!uid) {
      throw new Error('You must be signed in to submit a job opportunity.');
    }

    const adminCaller = this.isCallerAdmin(
      auth?.currentUser?.uid,
      auth?.currentUser?.email,
      auth?.currentUser?.emailVerified
    );
    const targetCompanyId = String(adminCaller ? data.companyId || uid : uid).trim();
    const title = String(data.title || '').trim().slice(0, 200);
    const description = String(data.description || '').trim().slice(0, 5000);

    if (!targetCompanyId || !title || !description) {
      throw new Error('Company ID, job title, and role description are required.');
    }

    let comp: CompanyProfile | null = null;
    if (!adminCaller) {
      comp = await this.getCompany(uid);
      if (!comp || comp.verificationStatus !== 'approved') {
        throw new Error(
          'Your company must be verified and approved by an administrator before posting job opportunities.'
        );
      }
    } else {
      comp = await this.getCompany(targetCompanyId).catch(() => null);
    }

    let validatedExternalUrl: string | undefined;
    if (data.externalApplicationUrl && String(data.externalApplicationUrl).trim()) {
      const check = normalizeAndValidateExternalUrl(data.externalApplicationUrl);
      if (!check.valid) {
        throw new Error(check.reason || 'External application URL must be a valid https:// or http:// link.');
      }
      validatedExternalUrl = check.normalizedUrl;
    }

    const toStringList = (items?: string[]): string[] =>
      Array.isArray(items)
        ? items.map((s) => String(s).trim()).filter(Boolean).slice(0, 30)
        : [];

    const id = `opp_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const now = new Date().toISOString();
    const companyLogo = String(data.companyLogoUrl || comp?.logoUrl || '').trim().slice(0, 2048);
    const companyDesc = String(data.companyDescription || comp?.description || '').trim().slice(0, 4000);
    const companyInd = String(data.companyIndustry || comp?.industry || '').trim().slice(0, 120);
    const companyWeb = String(data.companyWebsite || comp?.website || '').trim().slice(0, 512);
    const parsedPositions = Number(data.openPositions);

    const record: RecruitmentOpportunity = {
      id,
      companyId: targetCompanyId,
      companyName: String(data.companyName || comp?.name || 'Corporate Partner').trim().slice(0, 200),
      ...(companyLogo ? { companyLogoUrl: companyLogo } : {}),
      companyVerified: Boolean(data.companyVerified ?? (comp ? comp.verificationStatus === 'approved' : true)),
      ...(companyDesc ? { companyDescription: companyDesc } : {}),
      ...(companyInd ? { companyIndustry: companyInd } : {}),
      ...(companyWeb ? { companyWebsite: companyWeb } : {}),
      title,
      ...(data.domainId ? { domainId: String(data.domainId).trim().slice(0, 128) } : {}),
      ...(data.domainName ? { domainName: String(data.domainName).trim().slice(0, 160) } : {}),
      employmentType: data.employmentType || 'Internship',
      requiredSkills: toStringList(data.requiredSkills),
      responsibilities: toStringList(data.responsibilities),
      qualifications: toStringList(data.qualifications),
      description,
      locationType: data.locationType || 'Remote',
      ...(data.location ? { location: String(data.location).trim().slice(0, 160) } : {}),
      ...(data.stipendOrSalary
        ? { stipendOrSalary: String(data.stipendOrSalary).trim().slice(0, 120) }
        : {}),
      ...(data.duration ? { duration: String(data.duration).trim().slice(0, 120) } : {}),
      ...(data.workingHours ? { workingHours: String(data.workingHours).trim().slice(0, 120) } : {}),
      ...(data.selectionProcess ? { selectionProcess: String(data.selectionProcess).trim().slice(0, 1500) } : {}),
      ...(Number.isFinite(parsedPositions) && parsedPositions >= 1
        ? { openPositions: Math.min(10000, Math.floor(parsedPositions)) }
        : {}),
      applicationMethod: validatedExternalUrl
        ? (data.applicationMethod === 'external' ? 'external' : 'both')
        : 'internal',
      ...(validatedExternalUrl ? { externalApplicationUrl: validatedExternalUrl } : {}),
      deadline:
        String(data.deadline || '').trim() ||
        new Date(Date.now() + 30 * 86400000).toISOString().split('T')[0],
      // Strictly force pending moderation status; verified companies cannot self-approve
      approvalStatus: 'pending',
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };

    const fsAuthed = await canQueryFirestoreWithAuth();
    let savedInFirestore = false;
    let lastFsErr: any = null;

    if (fsAuthed) {
      try {
        logDbDiagnostic('info', 'Write started', {
          operation: 'createOpportunity',
          path: `opportunities/${id}`,
          uid,
        });
        await withTimeout(setDoc(doc(db, 'opportunities', id), cleanFirestoreData(record)), 6000);
        savedInFirestore = true;
        logDbDiagnostic('info', 'Write acknowledged', {
          operation: 'createOpportunity',
          path: `opportunities/${id}`,
          uid,
        });
      } catch (fsErr: any) {
        lastFsErr = fsErr;
        const classified = classifyFirestoreError(fsErr);
        logDbDiagnostic('error', 'Error', {
          operation: 'createOpportunity',
          path: `opportunities/${id}`,
          uid,
          errorCode: classified.code,
          errorMessage: classified.message,
        });
      }
    }

    let serverOpp: RecruitmentOpportunity | null = null;
    let serverErrMsg = '';
    try {
      const headers = await this.getAuthHeaders();
      const res = await fetchWithTimeout(
        '/api/opportunities',
        {
          method: 'POST',
          headers,
          body: JSON.stringify(record),
        },
        5000
      );
      if (res.ok) {
        const d = await res.json().catch(() => ({}));
        if (d?.opportunity) serverOpp = d.opportunity as RecruitmentOpportunity;
      } else {
        const errData = await res.json().catch(() => ({}));
        serverErrMsg = errData?.error || `Server error (${res.status})`;
      }
    } catch (srvErr: any) {
      serverErrMsg = srvErr?.message || 'Unable to reach server API';
    }

    const fsClassified = lastFsErr ? classifyFirestoreError(lastFsErr) : null;
    if (fsAuthed && !savedInFirestore) {
      if (fsClassified?.code !== 'service-disabled' || !serverOpp) {
        throw new Error(
          fsClassified?.code === 'permission-denied'
            ? 'Permission denied by Firestore rules: ensure your company profile is verified/approved and Firestore rules are deployed.'
            : `Unable to save job opportunity to Firestore (${fsClassified?.code || 'unknown'}): ${
                fsClassified?.message || serverErrMsg || 'Write failed'
              }`
        );
      }
    }

    if (!savedInFirestore && !serverOpp) {
      throw new Error(
        serverErrMsg || 'Authentication and database connection required to post opportunities.'
      );
    }

    const finalRecord: RecruitmentOpportunity = {
      ...(serverOpp || record),
      id,
      approvalStatus: 'pending',
    };

    const compList = this.mergeOpportunitiesList(
      this.getLocal<RecruitmentOpportunity[]>(`opps_${targetCompanyId}`, []),
      [finalRecord]
    );
    this.setLocal(`opps_${targetCompanyId}`, compList);
    this.emit(`opps_${targetCompanyId}`, compList);

    const allList = this.mergeOpportunitiesList(
      this.getLocal<RecruitmentOpportunity[]>('all_opportunities', []),
      [finalRecord]
    );
    this.setLocal('all_opportunities', allList);
    this.emit('all_opportunities', allList);

    this.notifyAdmins({
      title: 'New Opportunity Pending Approval',
      message: `${finalRecord.companyName} submitted "${finalRecord.title}" for moderation review.`,
      type: 'admin_opportunity_pending',
      actorId: targetCompanyId,
      companyId: targetCompanyId,
      opportunityId: finalRecord.id,
      eventKey: `admin_opportunity_pending_${finalRecord.id}`,
      link: 'admin',
    }).catch(() => {});

    return finalRecord;
  }

  public async updateOpportunity(
    id: string,
    updates: Partial<Omit<RecruitmentOpportunity, 'id' | 'companyId' | 'approvalStatus' | 'createdAt'>>
  ): Promise<RecruitmentOpportunity> {
    if (!id) throw new Error('Opportunity ID is required.');
    const uid = auth?.currentUser?.uid;
    if (!uid) throw new Error('Authentication required.');

    let validatedExternalUrl: string | undefined;
    if (updates.externalApplicationUrl !== undefined) {
      const rawUrl = String(updates.externalApplicationUrl || '').trim();
      if (rawUrl) {
        const check = normalizeAndValidateExternalUrl(rawUrl);
        if (!check.valid) throw new Error(check.reason || 'Invalid external application URL.');
        validatedExternalUrl = check.normalizedUrl;
      } else {
        validatedExternalUrl = '';
      }
    }

    const fsAuthed = await canQueryFirestoreWithAuth();
    let existing = this.getLocal<RecruitmentOpportunity[]>('all_opportunities', []).find((o) => o.id === id);
    if (!existing && fsAuthed) {
      const snap = await withTimeout(getDoc(doc(db, 'opportunities', id)), 5000).catch(() => null);
      if (snap?.exists()) {
        existing = { ...(snap.data() as RecruitmentOpportunity), id: snap.id };
      }
    }
    if (!existing) throw new Error('Opportunity not found.');

    const now = new Date().toISOString();
    const patchPayload: Record<string, any> = {
      updatedAt: now,
    };
    const copyIfDefined = (key: string, val: any) => {
      if (val !== undefined) patchPayload[key] = val;
    };
    copyIfDefined('title', updates.title ? String(updates.title).trim().slice(0, 200) : undefined);
    copyIfDefined('description', updates.description ? String(updates.description).trim().slice(0, 5000) : undefined);
    copyIfDefined('locationType', updates.locationType);
    copyIfDefined('location', updates.location !== undefined ? String(updates.location).trim().slice(0, 160) : undefined);
    copyIfDefined('stipendOrSalary', updates.stipendOrSalary !== undefined ? String(updates.stipendOrSalary).trim().slice(0, 120) : undefined);
    copyIfDefined('employmentType', updates.employmentType);
    copyIfDefined('duration', updates.duration !== undefined ? String(updates.duration).trim().slice(0, 120) : undefined);
    copyIfDefined('workingHours', updates.workingHours !== undefined ? String(updates.workingHours).trim().slice(0, 120) : undefined);
    copyIfDefined('selectionProcess', updates.selectionProcess !== undefined ? String(updates.selectionProcess).trim().slice(0, 1500) : undefined);
    copyIfDefined('deadline', updates.deadline ? String(updates.deadline).trim().slice(0, 64) : undefined);
    if (updates.openPositions !== undefined) {
      const n = Number(updates.openPositions);
      if (Number.isFinite(n) && n >= 1) {
        patchPayload.openPositions = Math.min(10000, Math.floor(n));
      }
    }
    if (Array.isArray(updates.requiredSkills)) {
      patchPayload.requiredSkills = updates.requiredSkills.map((s) => String(s).trim()).filter(Boolean).slice(0, 30);
    }
    if (Array.isArray(updates.responsibilities)) {
      patchPayload.responsibilities = updates.responsibilities.map((s) => String(s).trim()).filter(Boolean).slice(0, 30);
    }
    if (Array.isArray(updates.qualifications)) {
      patchPayload.qualifications = updates.qualifications.map((s) => String(s).trim()).filter(Boolean).slice(0, 30);
    }
    if (validatedExternalUrl !== undefined) {
      patchPayload.externalApplicationUrl = validatedExternalUrl;
      patchPayload.applicationMethod = validatedExternalUrl
        ? (updates.applicationMethod === 'external' ? 'external' : 'both')
        : 'internal';
    } else if (updates.applicationMethod) {
      patchPayload.applicationMethod = updates.applicationMethod;
    }

    if (fsAuthed) {
      await withTimeout(updateDoc(doc(db, 'opportunities', id), cleanFirestoreData(patchPayload)), 6000);
    }

    try {
      const headers = await this.getAuthHeaders();
      await fetchWithTimeout(
        `/api/opportunities/${encodeURIComponent(id)}`,
        {
          method: 'PUT',
          headers,
          body: JSON.stringify(patchPayload),
        },
        4000
      );
    } catch {}

    const updated: RecruitmentOpportunity = {
      ...existing,
      ...patchPayload,
      id,
      approvalStatus: existing.approvalStatus,
    };

    const allList = this.mergeOpportunitiesList(this.getLocal<RecruitmentOpportunity[]>('all_opportunities', []), [updated]);
    this.setLocal('all_opportunities', allList);
    this.emit('all_opportunities', allList);

    if (updated.companyId) {
      const compList = this.mergeOpportunitiesList(
        this.getLocal<RecruitmentOpportunity[]>(`opps_${updated.companyId}`, []),
        [updated]
      );
      this.setLocal(`opps_${updated.companyId}`, compList);
      this.emit(`opps_${updated.companyId}`, compList);
    }

    const approved = allList.filter((o) => o.approvalStatus === 'approved' && o.isActive !== false);
    this.setLocal('approved_opportunities', approved);
    this.emit('approved_opportunities', approved);

    return updated;
  }

  public async reviewOpportunity(
    id: string,
    status: OpportunityApprovalStatus,
    adminNotes?: string,
    reviewerName?: string
  ): Promise<RecruitmentOpportunity> {
    if (!id || !['pending', 'approved', 'rejected', 'suspended'].includes(status)) {
      throw new Error('Valid opportunity ID and moderation status are required.');
    }

    const adminUid = auth?.currentUser?.uid || '';
    const resolvedReviewer =
      reviewerName || auth?.currentUser?.displayName || auth?.currentUser?.email || 'VirIntern Admin';
    const cleanNotes = adminNotes !== undefined ? String(adminNotes).trim().slice(0, 1000) : undefined;

    let target: RecruitmentOpportunity | undefined = this.getLocal<RecruitmentOpportunity[]>(
      'all_opportunities',
      []
    ).find((o) => o.id === id);

    const fsAuthed = await canQueryFirestoreWithAuth();
    if (!target && fsAuthed) {
      try {
        const snap = await withTimeout(getDoc(doc(db, 'opportunities', id)), 5000);
        if (snap.exists()) {
          target = { ...(snap.data() as RecruitmentOpportunity), id: snap.id };
        }
      } catch {}
    }

    if (!target) {
      const all = await this.getOpportunities(undefined, false, true);
      target = all.find((o) => o.id === id);
    }

    if (!target) {
      throw new Error('Opportunity posting not found.');
    }

    const now = new Date().toISOString();
    const updated: RecruitmentOpportunity = {
      ...target,
      id,
      approvalStatus: status,
      isActive: status === 'approved',
      ...(cleanNotes ? { adminNotes: cleanNotes } : {}),
      reviewedBy: resolvedReviewer.slice(0, 150),
      ...(adminUid ? { reviewedByUid: adminUid.slice(0, 128) } : {}),
      reviewedAt: now,
      updatedAt: now,
    };

    let savedInFirestore = false;
    let lastFsErr: any = null;
    if (fsAuthed) {
      try {
        logDbDiagnostic('info', 'Write started', {
          operation: 'reviewOpportunity',
          path: `opportunities/${id}`,
          uid: adminUid,
          extra: { status },
        });
        await withTimeout(
          updateDoc(
            doc(db, 'opportunities', id),
            cleanFirestoreData({
              approvalStatus: status,
              isActive: status === 'approved',
              ...(cleanNotes !== undefined ? { adminNotes: cleanNotes || null } : {}),
              reviewedBy: updated.reviewedBy,
              reviewedByUid: updated.reviewedByUid,
              reviewedAt: now,
              updatedAt: now,
            })
          ),
          6000
        );
        savedInFirestore = true;
        logDbDiagnostic('info', 'Write acknowledged', {
          operation: 'reviewOpportunity',
          path: `opportunities/${id}`,
          uid: adminUid,
        });

        if (adminUid) {
          const logId = `audit_opp_${Date.now()}`;
          await withTimeout(
            setDoc(
              doc(db, 'auditLogs', logId),
              cleanFirestoreData({
                id: logId,
                adminId: adminUid,
                adminEmail: auth?.currentUser?.email || '',
                action: `ADMIN_OPPORTUNITY_${status.toUpperCase()}`,
                targetType: 'OPPORTUNITY',
                targetId: id,
                reason: cleanNotes || `${updated.title} (${updated.companyName}) marked ${status}`,
                timestamp: now,
              })
            ),
            4000
          ).catch(() => {});
        }
      } catch (fsErr: any) {
        lastFsErr = fsErr;
        const classified = classifyFirestoreError(fsErr);
        logDbDiagnostic('error', 'Error', {
          operation: 'reviewOpportunity',
          path: `opportunities/${id}`,
          uid: adminUid,
          errorCode: classified.code,
          errorMessage: classified.message,
        });
      }
    }

    let serverSaved: RecruitmentOpportunity | null = null;
    try {
      const headers = await this.getAuthHeaders();
      const res = await fetchWithTimeout(
        `/api/admin/opportunities/${encodeURIComponent(id)}/review`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            status,
            adminNotes: cleanNotes,
            reviewerName: resolvedReviewer,
            opportunitySnapshot: updated,
          }),
        },
        5000
      );
      if (res.ok) {
        const d = await res.json().catch(() => ({}));
        if (d?.opportunity) serverSaved = d.opportunity as RecruitmentOpportunity;
      }
    } catch {}

    const fsClassified = lastFsErr ? classifyFirestoreError(lastFsErr) : null;
    if (fsAuthed && !savedInFirestore) {
      if (fsClassified?.code !== 'service-disabled' || !serverSaved) {
        throw new Error(
          `Unable to save opportunity moderation decision (${fsClassified?.code || 'unknown'}): ${
            fsClassified?.message || 'Firestore write failed'
          }`
        );
      }
    }

    if (!savedInFirestore && !serverSaved) {
      throw new Error('Unable to update opportunity moderation status.');
    }

    const finalUpdated = serverSaved || updated;

    const all = this.mergeOpportunitiesList(
      this.getLocal<RecruitmentOpportunity[]>('all_opportunities', []),
      [finalUpdated]
    );
    this.setLocal('all_opportunities', all);
    this.emit('all_opportunities', all);

    const approved = all.filter((o) => o.approvalStatus === 'approved' && o.isActive !== false);
    this.setLocal('approved_opportunities', approved);
    this.emit('approved_opportunities', approved);

    if (finalUpdated.companyId) {
      const compList = this.mergeOpportunitiesList(
        this.getLocal<RecruitmentOpportunity[]>(`opps_${finalUpdated.companyId}`, []),
        [finalUpdated]
      );
      this.setLocal(`opps_${finalUpdated.companyId}`, compList);
      this.emit(`opps_${finalUpdated.companyId}`, compList);

      await this.addNotification({
        userId: finalUpdated.companyId,
        title:
          status === 'approved'
            ? 'Job Opportunity Approved'
            : status === 'suspended'
            ? 'Job Opportunity Suspended'
            : status === 'rejected'
            ? 'Job Opportunity Rejected'
            : 'Job Opportunity Status Updated',
        message:
          status === 'approved'
            ? `Your job posting "${finalUpdated.title}" is now approved and live for students.`
            : status === 'suspended'
            ? `Your job posting "${finalUpdated.title}" was suspended by an administrator.${
                cleanNotes ? ` Notes: ${cleanNotes}` : ''
              }`
            : status === 'rejected'
            ? `Your job posting "${finalUpdated.title}" was not approved.${
                cleanNotes ? ` Notes: ${cleanNotes}` : ''
              }`
            : `Your job posting "${finalUpdated.title}" status was updated to ${status}.`,
        type: status === 'approved' ? 'submission_approved' : 'submission_rejected',
        recipientRole: 'company',
        companyId: finalUpdated.companyId,
        opportunityId: id,
        eventKey: `opportunity_reviewed_${id}_${status}_${now}`,
        link: 'company',
      }).catch(() => {});
    }

    return finalUpdated;
  }

  public async deleteOpportunity(id: string, reason?: string): Promise<void> {
    if (!id) throw new Error('Opportunity ID is required.');
    const adminUid = auth?.currentUser?.uid || '';
    const fsAuthed = await canQueryFirestoreWithAuth();
    const target = this.getLocal<RecruitmentOpportunity[]>('all_opportunities', []).find((o) => o.id === id);

    if (fsAuthed) {
      await withTimeout(deleteDoc(doc(db, 'opportunities', id)), 6000);
      if (adminUid) {
        const logId = `audit_opp_del_${Date.now()}`;
        await withTimeout(
          setDoc(
            doc(db, 'auditLogs', logId),
            cleanFirestoreData({
              id: logId,
              adminId: adminUid,
              adminEmail: auth?.currentUser?.email || '',
              action: 'ADMIN_OPPORTUNITY_DELETED',
              targetType: 'OPPORTUNITY',
              targetId: id,
              reason: reason || `Removed opportunity ${target?.title || id}`,
              timestamp: new Date().toISOString(),
            })
          ),
          4000
        ).catch(() => {});
      }
    }

    try {
      const headers = await this.getAuthHeaders();
      await fetchWithTimeout(
        `/api/admin/opportunities/${encodeURIComponent(id)}`,
        { method: 'DELETE', headers },
        5000
      );
    } catch {}

    const nextAll = this.getLocal<RecruitmentOpportunity[]>('all_opportunities', []).filter((o) => o.id !== id);
    this.setLocal('all_opportunities', nextAll);
    this.emit('all_opportunities', nextAll);

    if (target?.companyId) {
      const nextComp = this.getLocal<RecruitmentOpportunity[]>(`opps_${target.companyId}`, []).filter((o) => o.id !== id);
      this.setLocal(`opps_${target.companyId}`, nextComp);
      this.emit(`opps_${target.companyId}`, nextComp);
    }

    const approved = nextAll.filter((o) => o.approvalStatus === 'approved' && o.isActive !== false);
    this.setLocal('approved_opportunities', approved);
    this.emit('approved_opportunities', approved);
  }

  public subscribeOpportunities(
    callback: (opps: RecruitmentOpportunity[]) => void,
    optionsOrOnError?:
      | {
          companyId?: string;
          approvedOnly?: boolean;
          forceAdmin?: boolean;
          onError?: (err: Error) => void;
        }
      | ((err: Error) => void)
  ): () => void {
    this.ensureLiveEvents();
    const opts =
      typeof optionsOrOnError === 'function'
        ? { onError: optionsOrOnError }
        : optionsOrOnError || {};
    const { companyId, approvedOnly = false, forceAdmin = false, onError } = opts;

    const cacheKey = companyId
      ? `opps_${companyId}`
      : approvedOnly
      ? 'approved_opportunities'
      : 'all_opportunities';

    const filterList = (list: RecruitmentOpportunity[]) =>
      (list || []).filter((o) => {
        if (companyId && o.companyId !== companyId) return false;
        if (approvedOnly && (o.approvalStatus !== 'approved' || o.isActive === false)) return false;
        return true;
      });

    const cached = this.getLocal<RecruitmentOpportunity[]>(cacheKey, []);
    if (cached.length > 0) {
      callback(filterList(cached));
    }

    let disposed = false;
    this.getOpportunities(companyId, approvedOnly, forceAdmin, (fsErr) => {
      if (!disposed && onError) onError(fsErr);
    })
      .then((list) => {
        if (!disposed) callback(list);
      })
      .catch((err) => {
        if (!disposed && onError) onError(err);
      });

    const unsubAll = this.on('all_opportunities', (list) => {
      if (!disposed) callback(filterList(list));
    });
    const unsubScoped =
      cacheKey !== 'all_opportunities'
        ? this.on(cacheKey, (list) => {
            if (!disposed) callback(filterList(list));
          })
        : () => {};

    const adminCaller =
      forceAdmin ||
      this.isCallerAdmin(auth?.currentUser?.uid, auth?.currentUser?.email, auth?.currentUser?.emailVerified);
    const sharedKey = approvedOnly
      ? 'opportunities_approved'
      : companyId
      ? `opportunities_company:${companyId}`
      : adminCaller
      ? 'opportunities_all_admin'
      : 'opportunities_approved';

    const unsubFs = this.subscribeSharedFirestore(
      sharedKey,
      () => {
        const isAdminNow =
          forceAdmin ||
          this.isCallerAdmin(auth?.currentUser?.uid, auth?.currentUser?.email, auth?.currentUser?.emailVerified);
        if (approvedOnly) {
          return query(collection(db, 'opportunities'), where('approvalStatus', '==', 'approved'));
        }
        if (companyId) {
          return query(collection(db, 'opportunities'), where('companyId', '==', companyId));
        }
        if (isAdminNow) {
          return collection(db, 'opportunities');
        }
        return query(collection(db, 'opportunities'), where('approvalStatus', '==', 'approved'));
      },
      (snap) => {
        if (disposed) return;
        const fsOpps: RecruitmentOpportunity[] = [];
        snap.forEach((d: any) => {
          const item = d.data() as RecruitmentOpportunity;
          if (item) {
            fsOpps.push({ ...item, id: item.id || d.id });
          }
        });
        const prevCached = this.getLocal<RecruitmentOpportunity[]>(cacheKey, []);
        const merged = filterList(this.mergeOpportunitiesList(prevCached, fsOpps));
        this.setLocal(cacheKey, merged);
        if (!companyId && !approvedOnly) {
          this.setLocal(
            'approved_opportunities',
            merged.filter((o) => o.approvalStatus === 'approved' && o.isActive !== false)
          );
        }
        callback(merged);

        if (adminCaller && fsOpps.length > 0) {
          this.getAuthHeaders()
            .then((headers) =>
              fetch('/api/opportunities/sync', {
                method: 'POST',
                headers,
                body: JSON.stringify({ opportunities: fsOpps }),
              })
            )
            .catch(() => {});
        }
      },
      (err) => {
        if (!disposed && onError) {
          const classified = classifyFirestoreError(err);
          onError(
            new Error(
              `Firestore opportunities listener (${classified.code}): ${classified.message}`
            )
          );
        }
      }
    );

    return () => {
      disposed = true;
      unsubAll();
      unsubScoped();
      unsubFs();
    };
  }

  // =========================================================================
  // JOB APPLICATIONS (Firestore collection: applications/{applicationId})
  // =========================================================================
  private mergeApplicationsList(
    existing: JobApplication[],
    incoming: JobApplication[]
  ): JobApplication[] {
    const map = new Map<string, JobApplication>();
    for (const item of existing || []) {
      if (item?.id) map.set(item.id, item);
    }
    for (const item of incoming || []) {
      if (!item?.id) continue;
      const prev = map.get(item.id);
      if (!prev) {
        map.set(item.id, item);
        continue;
      }
      const prevTime = Date.parse(prev.updatedAt || prev.appliedAt || '') || 0;
      const itemTime = Date.parse(item.updatedAt || item.appliedAt || '') || 0;
      map.set(item.id, itemTime >= prevTime ? { ...prev, ...item } : { ...item, ...prev });
    }
    return Array.from(map.values()).sort(
      (a, b) =>
        (Date.parse(b.appliedAt || b.updatedAt || '') || 0) -
        (Date.parse(a.appliedAt || a.updatedAt || '') || 0)
    );
  }

  public async checkExistingApplication(
    opportunityId: string,
    studentId: string
  ): Promise<JobApplication | null> {
    if (!opportunityId || !studentId) return null;
    const appId = buildDeterministicApplicationId(opportunityId, studentId);

    const localMatch = this.getLocal<JobApplication[]>(`apps_student_${studentId}`, []).find(
      (a) => a.id === appId || (a.opportunityId === opportunityId && a.studentId === studentId)
    );
    if (localMatch) return localMatch;

    if (await canQueryFirestoreWithAuth()) {
      try {
        const snap = await withTimeout(getDoc(doc(db, 'applications', appId)), 4500);
        if (snap.exists()) {
          return { ...(snap.data() as JobApplication), id: snap.id };
        }
      } catch {}
    }

    try {
      const headers = await this.getAuthHeaders();
      const res = await fetchWithTimeout(
        `/api/applications?opportunityId=${encodeURIComponent(opportunityId)}`,
        { headers },
        4000
      );
      if (res.ok) {
        const data = await res.json();
        const found = Array.isArray(data?.applications)
          ? (data.applications as JobApplication[]).find(
              (a) => a.opportunityId === opportunityId && a.studentId === studentId
            )
          : undefined;
        if (found) return found;
      }
    } catch {}

    return null;
  }

  public async getApplications(options?: {
    studentId?: string;
    companyId?: string;
    opportunityId?: string;
    forceAdmin?: boolean;
    onFirestoreError?: (err: Error) => void;
  }): Promise<JobApplication[]> {
    const { studentId, companyId, opportunityId, forceAdmin = false, onFirestoreError } = options || {};
    const adminCaller =
      forceAdmin ||
      this.isCallerAdmin(auth?.currentUser?.uid, auth?.currentUser?.email, auth?.currentUser?.emailVerified);
    const cacheKey = studentId
      ? `apps_student_${studentId}`
      : companyId
      ? `apps_company_${companyId}`
      : 'all_applications';

    let merged = this.getLocal<JobApplication[]>(cacheKey, []);

    try {
      const q = new URLSearchParams();
      if (studentId) q.set('studentId', studentId);
      if (companyId) q.set('companyId', companyId);
      if (opportunityId) q.set('opportunityId', opportunityId);
      const headers = await this.getAuthHeaders();
      const res = await fetchWithTimeout(`/api/applications?${q.toString()}`, { headers }, 4500);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.applications)) {
          merged = this.mergeApplicationsList(merged, data.applications as JobApplication[]);
        }
      }
    } catch {}

    try {
      if (await canQueryFirestoreWithAuth()) {
        const fsQuery = studentId
          ? query(collection(db, 'applications'), where('studentId', '==', studentId))
          : companyId
          ? query(collection(db, 'applications'), where('companyId', '==', companyId))
          : adminCaller
          ? collection(db, 'applications')
          : auth?.currentUser?.uid
          ? query(collection(db, 'applications'), where('studentId', '==', auth.currentUser.uid))
          : null;

        if (fsQuery) {
          logDbDiagnostic('info', 'Query started', {
            operation: 'getApplications',
            path: 'applications',
            extra: { studentId: studentId || null, companyId: companyId || null, adminCaller },
          });
          const snap = await withTimeout(getDocs(fsQuery), 6000);
          const fsList: JobApplication[] = [];
          snap.forEach((d) => {
            const item = d.data() as JobApplication;
            if (item) fsList.push({ ...item, id: item.id || d.id });
          });
          merged = this.mergeApplicationsList(merged, fsList);
          logDbDiagnostic('info', 'Query completed', {
            operation: 'getApplications',
            path: 'applications',
            extra: { count: fsList.length },
          });
        }
      }
    } catch (err: any) {
      const classified = classifyFirestoreError(err);
      logDbDiagnostic('error', 'Error', {
        operation: 'getApplications',
        path: 'applications',
        errorCode: classified.code,
        errorMessage: classified.message,
      });
      if (onFirestoreError && classified.code !== 'service-disabled') {
        onFirestoreError(
          new Error(`Firestore applications read (${classified.code}): ${classified.message}`)
        );
      }
    }

    const filtered = merged.filter((a) => {
      if (studentId && a.studentId !== studentId) return false;
      if (companyId && a.companyId !== companyId) return false;
      if (opportunityId && a.opportunityId !== opportunityId) return false;
      return true;
    });

    this.setLocal(cacheKey, filtered);
    return filtered;
  }

  public subscribeApplications(
    callback: (apps: JobApplication[]) => void,
    options?: {
      studentId?: string;
      companyId?: string;
      opportunityId?: string;
      forceAdmin?: boolean;
      onError?: (err: Error) => void;
    }
  ): () => void {
    this.ensureLiveEvents();
    const { studentId, companyId, opportunityId, forceAdmin = false, onError } = options || {};
    const adminCaller =
      forceAdmin ||
      this.isCallerAdmin(auth?.currentUser?.uid, auth?.currentUser?.email, auth?.currentUser?.emailVerified);
    const cacheKey = studentId
      ? `apps_student_${studentId}`
      : companyId
      ? `apps_company_${companyId}`
      : 'all_applications';

    const filterList = (list: JobApplication[]) =>
      (list || []).filter((a) => {
        if (studentId && a.studentId !== studentId) return false;
        if (companyId && a.companyId !== companyId) return false;
        if (opportunityId && a.opportunityId !== opportunityId) return false;
        return true;
      });

    const cached = this.getLocal<JobApplication[]>(cacheKey, []);
    if (cached.length > 0) {
      callback(filterList(cached));
    }

    let disposed = false;
    this.getApplications({
      studentId,
      companyId,
      opportunityId,
      forceAdmin,
      onFirestoreError: (err) => {
        if (!disposed && onError) onError(err);
      },
    })
      .then((list) => {
        if (!disposed) callback(list);
      })
      .catch((err) => {
        if (!disposed && onError) onError(err);
      });

    const unsubScoped = this.on(cacheKey, (list) => {
      if (!disposed) callback(filterList(list));
    });
    const unsubAll =
      cacheKey !== 'all_applications'
        ? this.on('all_applications', (list) => {
            if (!disposed) callback(filterList(list));
          })
        : () => {};

    const sharedKey = studentId
      ? `applications_student:${studentId}`
      : companyId
      ? `applications_company:${companyId}`
      : adminCaller
      ? 'applications_all_admin'
      : `applications_student:${auth?.currentUser?.uid || 'none'}`;

    const unsubFs = this.subscribeSharedFirestore(
      sharedKey,
      () => {
        if (studentId) {
          return query(collection(db, 'applications'), where('studentId', '==', studentId));
        }
        if (companyId) {
          return query(collection(db, 'applications'), where('companyId', '==', companyId));
        }
        if (adminCaller) {
          return collection(db, 'applications');
        }
        if (auth?.currentUser?.uid) {
          return query(collection(db, 'applications'), where('studentId', '==', auth.currentUser.uid));
        }
        return null;
      },
      (snap) => {
        if (disposed) return;
        const fsApps: JobApplication[] = [];
        snap.forEach((d: any) => {
          const item = d.data() as JobApplication;
          if (item) fsApps.push({ ...item, id: item.id || d.id });
        });
        const prev = this.getLocal<JobApplication[]>(cacheKey, []);
        const merged = filterList(this.mergeApplicationsList(prev, fsApps));
        this.setLocal(cacheKey, merged);
        callback(merged);

        if (fsApps.length > 0 && (adminCaller || studentId || companyId)) {
          this.getAuthHeaders()
            .then((headers) =>
              fetch('/api/applications/sync', {
                method: 'POST',
                headers,
                body: JSON.stringify({ applications: fsApps }),
              })
            )
            .catch(() => {});
        }
      },
      (err) => {
        if (!disposed && onError) {
          const classified = classifyFirestoreError(err);
          onError(
            new Error(`Firestore applications listener (${classified.code}): ${classified.message}`)
          );
        }
      }
    );

    return () => {
      disposed = true;
      unsubScoped();
      unsubAll();
      unsubFs();
    };
  }

  public async submitJobApplication(input: {
    opportunity: RecruitmentOpportunity;
    student: UserProfile;
    studentPhone?: string;
    resumeUrl?: string;
    resumeFileName?: string;
    portfolioUrl?: string;
    githubProfileUrl?: string;
    linkedinProfileUrl?: string;
    coverMessage: string;
    progress?: number;
  }): Promise<JobApplication> {
    const uid = auth?.currentUser?.uid;
    if (!uid || uid !== input.student.uid) {
      throw new Error('You must be signed in with your VirIntern student account to apply.');
    }

    const opp = input.opportunity;
    if (!opp?.id || opp.approvalStatus !== 'approved' || opp.isActive === false) {
      throw new Error('This opportunity is not currently accepting applications.');
    }

    const coverMessage = String(input.coverMessage || '').trim().slice(0, 4000);
    if (!coverMessage) {
      throw new Error('Please include a short cover message explaining your interest and background.');
    }

    let normalizedResumeUrl: string | undefined;
    if (input.resumeUrl && String(input.resumeUrl).trim()) {
      const check = normalizeResumeInput(input.resumeUrl);
      if (!check.valid) {
        throw new Error(check.reason || 'Invalid resume link or file.');
      }
      normalizedResumeUrl = check.normalizedUrl;
    }

    let normalizedPortfolioUrl: string | undefined;
    if (input.portfolioUrl && String(input.portfolioUrl).trim()) {
      const check = normalizeAndValidateExternalUrl(input.portfolioUrl);
      if (!check.valid) {
        throw new Error(check.reason || 'Invalid portfolio URL.');
      }
      normalizedPortfolioUrl = check.normalizedUrl;
    }

    const appId = buildDeterministicApplicationId(opp.id, uid);
    const existing = await this.checkExistingApplication(opp.id, uid);
    if (existing) {
      throw new Error('You have already applied to this opportunity. Check My Applications for updates.');
    }

    const now = new Date().toISOString();
    const record: JobApplication = {
      id: appId,
      opportunityId: opp.id,
      opportunityTitle: String(opp.title).trim().slice(0, 200),
      companyId: String(opp.companyId).trim(),
      companyName: String(opp.companyName).trim().slice(0, 200),
      studentId: uid,
      studentName: String(input.student.name || 'Student').trim().slice(0, 150),
      studentEmail: String(input.student.email || auth?.currentUser?.email || '').trim().slice(0, 254),
      ...(input.studentPhone ? { studentPhone: String(input.studentPhone).trim().slice(0, 32) } : {}),
      ...(input.student.selectedDomain
        ? { studentDomain: String(input.student.selectedDomain).trim().slice(0, 160) }
        : {}),
      ...(Array.isArray(input.student.skills)
        ? { studentSkills: input.student.skills.map((s) => String(s).trim()).filter(Boolean).slice(0, 30) }
        : {}),
      ...(input.student.bio ? { studentBio: String(input.student.bio).trim().slice(0, 2000) } : {}),
      ...(input.student.internshipStatus ? { internshipStatus: input.student.internshipStatus } : {}),
      ...(Number.isFinite(Number(input.progress ?? input.student.progress))
        ? { progress: Math.max(0, Math.min(100, Number(input.progress ?? input.student.progress))) }
        : {}),
      ...(normalizedResumeUrl ? { resumeUrl: normalizedResumeUrl } : {}),
      ...(input.resumeFileName ? { resumeFileName: String(input.resumeFileName).trim().slice(0, 255) } : {}),
      ...(normalizedPortfolioUrl ? { portfolioUrl: normalizedPortfolioUrl } : {}),
      ...(input.githubProfileUrl || input.student.githubProfileUrl
        ? {
            githubProfileUrl: String(input.githubProfileUrl || input.student.githubProfileUrl)
              .trim()
              .slice(0, 512),
          }
        : {}),
      ...(input.linkedinProfileUrl || input.student.linkedinProfileUrl
        ? {
            linkedinProfileUrl: String(input.linkedinProfileUrl || input.student.linkedinProfileUrl)
              .trim()
              .slice(0, 512),
          }
        : {}),
      coverMessage,
      status: 'Applied',
      appliedAt: now,
      updatedAt: now,
    };

    const fsAuthed = await canQueryFirestoreWithAuth();
    let savedInFirestore = false;
    let lastFsErr: any = null;

    if (fsAuthed) {
      try {
        logDbDiagnostic('info', 'Write started', {
          operation: 'submitJobApplication',
          path: `applications/${appId}`,
          uid,
        });
        await withTimeout(setDoc(doc(db, 'applications', appId), cleanFirestoreData(record)), 6500);
        savedInFirestore = true;
        logDbDiagnostic('info', 'Write acknowledged', {
          operation: 'submitJobApplication',
          path: `applications/${appId}`,
          uid,
        });
      } catch (fsErr: any) {
        lastFsErr = fsErr;
        const classified = classifyFirestoreError(fsErr);
        logDbDiagnostic('error', 'Error', {
          operation: 'submitJobApplication',
          path: `applications/${appId}`,
          uid,
          errorCode: classified.code,
          errorMessage: classified.message,
        });
      }
    }

    let serverSaved: JobApplication | null = null;
    let serverErrMsg = '';
    try {
      const headers = await this.getAuthHeaders();
      const res = await fetchWithTimeout(
        '/api/applications',
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            ...record,
            opportunitySnapshot: opp,
          }),
        },
        5000
      );
      if (res.ok) {
        const d = await res.json().catch(() => ({}));
        if (d?.application) serverSaved = d.application as JobApplication;
      } else {
        const errData = await res.json().catch(() => ({}));
        serverErrMsg = errData?.error || `Server error (${res.status})`;
        if (res.status === 409) {
          throw new Error(errData?.error || 'You have already applied to this opportunity.');
        }
      }
    } catch (srvErr: any) {
      if (String(srvErr?.message || '').toLowerCase().includes('already applied')) {
        throw srvErr;
      }
      serverErrMsg = srvErr?.message || 'Unable to sync application with backend.';
    }

    const fsClassified = lastFsErr ? classifyFirestoreError(lastFsErr) : null;
    if (fsAuthed && !savedInFirestore) {
      if (fsClassified?.code !== 'service-disabled' || !serverSaved) {
        throw new Error(
          fsClassified?.code === 'permission-denied'
            ? 'Application blocked by security rules: either you already applied or this posting is no longer active.'
            : `Unable to submit application (${fsClassified?.code || 'unknown'}): ${
                fsClassified?.message || serverErrMsg || 'Write failed'
              }`
        );
      }
    }

    if (!savedInFirestore && !serverSaved) {
      throw new Error(serverErrMsg || 'Unable to submit job application.');
    }

    const finalRecord = serverSaved || record;

    // Persist resumeUrl to student's profile if provided and non-data-uri
    if (normalizedResumeUrl && normalizedResumeUrl.startsWith('http') && input.student.resumeUrl !== normalizedResumeUrl) {
      this.saveUser({
        ...input.student,
        resumeUrl: normalizedResumeUrl,
        updatedAt: now,
      }).catch(() => {});
    }

    const stuList = this.mergeApplicationsList(
      this.getLocal<JobApplication[]>(`apps_student_${uid}`, []),
      [finalRecord]
    );
    this.setLocal(`apps_student_${uid}`, stuList);
    this.emit(`apps_student_${uid}`, stuList);

    const compList = this.mergeApplicationsList(
      this.getLocal<JobApplication[]>(`apps_company_${opp.companyId}`, []),
      [finalRecord]
    );
    this.setLocal(`apps_company_${opp.companyId}`, compList);
    this.emit(`apps_company_${opp.companyId}`, compList);

    const allList = this.mergeApplicationsList(
      this.getLocal<JobApplication[]>('all_applications', []),
      [finalRecord]
    );
    this.setLocal('all_applications', allList);
    this.emit('all_applications', allList);

    await this.addNotification({
      userId: uid,
      title: 'Application Submitted',
      message: `Your application for "${opp.title}" at ${opp.companyName} has been submitted.`,
      type: 'application_submitted',
      recipientRole: 'student',
      companyId: opp.companyId,
      opportunityId: opp.id,
      applicationId: finalRecord.id,
      eventKey: `application_submitted_${finalRecord.id}`,
      link: 'opportunities',
    }).catch(() => {});

    if (opp.companyId && opp.companyId !== uid) {
      await this.addNotification({
        userId: opp.companyId,
        title: `New Application: ${opp.title}`,
        message: `${finalRecord.studentName} applied for "${opp.title}". Review their verified portfolio and resume in your Recruiter Portal.`,
        type: 'new_application',
        recipientRole: 'company',
        actorId: uid,
        companyId: opp.companyId,
        opportunityId: opp.id,
        applicationId: finalRecord.id,
        eventKey: `new_application_${finalRecord.id}`,
        link: 'company',
      }).catch(() => {});
    }

    return finalRecord;
  }

  public async updateApplicationStatus(
    applicationId: string,
    status: JobApplicationStatus,
    options?: {
      companyNotes?: string;
      interviewDetails?: string;
      interviewScheduledAt?: string;
      reviewerName?: string;
    }
  ): Promise<JobApplication> {
    if (
      !applicationId ||
      !['Applied', 'Under Review', 'Shortlisted', 'Interview Scheduled', 'Selected', 'Rejected'].includes(status)
    ) {
      throw new Error('Valid application ID and status are required.');
    }

    const reviewerUid = auth?.currentUser?.uid || '';
    const resolvedReviewer =
      options?.reviewerName || auth?.currentUser?.displayName || auth?.currentUser?.email || 'Hiring Team';

    let target: JobApplication | undefined =
      this.getLocal<JobApplication[]>('all_applications', []).find((a) => a.id === applicationId) ||
      this.getLocal<JobApplication[]>(`apps_company_${reviewerUid}`, []).find((a) => a.id === applicationId);

    const fsAuthed = await canQueryFirestoreWithAuth();
    if (!target && fsAuthed) {
      try {
        const snap = await withTimeout(getDoc(doc(db, 'applications', applicationId)), 5000);
        if (snap.exists()) {
          target = { ...(snap.data() as JobApplication), id: snap.id };
        }
      } catch {}
    }

    if (!target) {
      throw new Error('Application record not found.');
    }

    const now = new Date().toISOString();
    const cleanNotes =
      options?.companyNotes !== undefined
        ? String(options.companyNotes).trim().slice(0, 2000)
        : target.companyNotes;
    const cleanInterviewDetails =
      options?.interviewDetails !== undefined
        ? String(options.interviewDetails).trim().slice(0, 2000)
        : target.interviewDetails;
    const cleanInterviewScheduledAt =
      options?.interviewScheduledAt !== undefined
        ? String(options.interviewScheduledAt).trim().slice(0, 64)
        : target.interviewScheduledAt;

    const updated: JobApplication = {
      ...target,
      id: applicationId,
      status,
      ...(cleanNotes ? { companyNotes: cleanNotes } : {}),
      ...(cleanInterviewDetails ? { interviewDetails: cleanInterviewDetails } : {}),
      ...(cleanInterviewScheduledAt ? { interviewScheduledAt: cleanInterviewScheduledAt } : {}),
      reviewedBy: resolvedReviewer.slice(0, 150),
      ...(reviewerUid ? { reviewedByUid: reviewerUid.slice(0, 128) } : {}),
      reviewedAt: now,
      updatedAt: now,
    };

    let savedInFirestore = false;
    let lastFsErr: any = null;
    if (fsAuthed) {
      try {
        logDbDiagnostic('info', 'Write started', {
          operation: 'updateApplicationStatus',
          path: `applications/${applicationId}`,
          uid: reviewerUid,
          extra: { status },
        });
        await withTimeout(
          updateDoc(
            doc(db, 'applications', applicationId),
            cleanFirestoreData({
              status,
              ...(cleanNotes ? { companyNotes: cleanNotes } : {}),
              ...(cleanInterviewDetails ? { interviewDetails: cleanInterviewDetails } : {}),
              ...(cleanInterviewScheduledAt ? { interviewScheduledAt: cleanInterviewScheduledAt } : {}),
              reviewedBy: updated.reviewedBy,
              reviewedByUid: updated.reviewedByUid,
              reviewedAt: now,
              updatedAt: now,
            })
          ),
          6000
        );
        savedInFirestore = true;
        logDbDiagnostic('info', 'Write acknowledged', {
          operation: 'updateApplicationStatus',
          path: `applications/${applicationId}`,
          uid: reviewerUid,
        });
      } catch (fsErr: any) {
        lastFsErr = fsErr;
        const classified = classifyFirestoreError(fsErr);
        logDbDiagnostic('error', 'Error', {
          operation: 'updateApplicationStatus',
          path: `applications/${applicationId}`,
          uid: reviewerUid,
          errorCode: classified.code,
          errorMessage: classified.message,
        });
      }
    }

    let serverSaved: JobApplication | null = null;
    try {
      const headers = await this.getAuthHeaders();
      const res = await fetchWithTimeout(
        `/api/applications/${encodeURIComponent(applicationId)}/status`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            status,
            companyNotes: cleanNotes,
            interviewDetails: cleanInterviewDetails,
            interviewScheduledAt: cleanInterviewScheduledAt,
            reviewerName: resolvedReviewer,
            applicationSnapshot: updated,
          }),
        },
        5000
      );
      if (res.ok) {
        const d = await res.json().catch(() => ({}));
        if (d?.application) serverSaved = d.application as JobApplication;
      }
    } catch {}

    const fsClassified = lastFsErr ? classifyFirestoreError(lastFsErr) : null;
    if (fsAuthed && !savedInFirestore) {
      if (fsClassified?.code !== 'service-disabled' || !serverSaved) {
        throw new Error(
          `Unable to update application status (${fsClassified?.code || 'unknown'}): ${
            fsClassified?.message || 'Firestore write failed'
          }`
        );
      }
    }

    if (!savedInFirestore && !serverSaved) {
      throw new Error('Unable to save application status update.');
    }

    const finalUpdated = serverSaved || updated;

    const stuList = this.mergeApplicationsList(
      this.getLocal<JobApplication[]>(`apps_student_${finalUpdated.studentId}`, []),
      [finalUpdated]
    );
    this.setLocal(`apps_student_${finalUpdated.studentId}`, stuList);
    this.emit(`apps_student_${finalUpdated.studentId}`, stuList);

    const compList = this.mergeApplicationsList(
      this.getLocal<JobApplication[]>(`apps_company_${finalUpdated.companyId}`, []),
      [finalUpdated]
    );
    this.setLocal(`apps_company_${finalUpdated.companyId}`, compList);
    this.emit(`apps_company_${finalUpdated.companyId}`, compList);

    const allList = this.mergeApplicationsList(
      this.getLocal<JobApplication[]>('all_applications', []),
      [finalUpdated]
    );
    this.setLocal('all_applications', allList);
    this.emit('all_applications', allList);

    // Keep /shortlists synchronized with application status so student & recruiter views never contradict
    if (finalUpdated.companyId && finalUpdated.studentId) {
      try {
        const oppShortlistId = buildDeterministicShortlistId(
          finalUpdated.companyId,
          finalUpdated.studentId,
          finalUpdated.opportunityId
        );
        const legacyShortlistId = buildDeterministicShortlistId(
          finalUpdated.companyId,
          finalUpdated.studentId
        );
        const existingCompShortlists = await this.getShortlists(finalUpdated.companyId);
        const linkedShortlist = existingCompShortlists.find(
          (s) =>
            s.id === oppShortlistId ||
            s.applicationId === finalUpdated.id ||
            (s.studentId === finalUpdated.studentId &&
              s.opportunityId === finalUpdated.opportunityId) ||
            (s.id === legacyShortlistId && !s.opportunityId)
        );

        if (status === 'Shortlisted') {
          await this.addToShortlist(
            {
              companyId: finalUpdated.companyId,
              companyName: finalUpdated.companyName,
              studentId: finalUpdated.studentId,
              studentName: finalUpdated.studentName,
              studentDomain: finalUpdated.studentDomain || 'Virtual Internship',
              roleOrOpportunityTitle: finalUpdated.opportunityTitle,
              opportunityId: finalUpdated.opportunityId,
              opportunityTitle: finalUpdated.opportunityTitle,
              applicationId: finalUpdated.id,
              source: 'application',
              status: 'shortlisted',
              ...(cleanNotes ? { privateNotes: cleanNotes } : {}),
            },
            { skipNotification: true, preventDuplicate: false }
          );
        } else if (linkedShortlist) {
          const syncedStatus: ShortlistStatus =
            status === 'Interview Scheduled' || status === 'Selected'
              ? 'contacted'
              : status === 'Rejected'
              ? 'rejected'
              : 'shortlisted';

          if (status === 'Applied' || status === 'Under Review') {
            await this.removeFromShortlist(
              linkedShortlist.id,
              finalUpdated.companyId,
              finalUpdated.studentId
            );
          } else {
            await this.updateShortlist(
              linkedShortlist.id,
              {
                status: syncedStatus,
                ...(cleanNotes ? { privateNotes: cleanNotes } : {}),
              },
              finalUpdated.companyId
            );
          }
        }
      } catch {}
    }

    // Notify student of status or interview update
    if (finalUpdated.studentId) {
      const scheduleSuffix =
        status === 'Interview Scheduled' && cleanInterviewScheduledAt
          ? ` Scheduled for: ${new Date(cleanInterviewScheduledAt).toLocaleString()}.`
          : '';
      const detailsSuffix = cleanInterviewDetails ? ` Details: ${cleanInterviewDetails}` : '';
      const notesSuffix = cleanNotes && !cleanInterviewDetails ? ` Note: ${cleanNotes}` : '';

      await this.addNotification({
        userId: finalUpdated.studentId,
        title: `Application Update: ${status}`,
        message: `${finalUpdated.companyName} updated your application for "${finalUpdated.opportunityTitle}" to ${status}.${scheduleSuffix}${detailsSuffix}${notesSuffix}`,
        type: status === 'Shortlisted' ? 'shortlisted' : 'application_status_updated',
        recipientRole: 'student',
        actorId: reviewerUid || finalUpdated.companyId,
        companyId: finalUpdated.companyId,
        opportunityId: finalUpdated.opportunityId,
        applicationId: finalUpdated.id,
        eventKey: `app_status_${finalUpdated.id}_${status}_${now}`,
        link: 'opportunities',
      }).catch(() => {});
    }

    return finalUpdated;
  }

  // =========================================================================
  // DYNAMIC PRICING, PAID PRODUCTS, OFFERS & VERIFIED PURCHASES
  // =========================================================================
  public async getAuthHeaders(): Promise<Record<string, string>> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    try {
      const token = await auth?.currentUser?.getIdToken();
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
    } catch {}
    return headers;
  }

  private getDefaultSeedProduct(): PaidProduct {
    const now = new Date().toISOString();
    return {
      id: DEFAULT_PACKAGE.id,
      name: DEFAULT_PACKAGE.title,
      description: DEFAULT_PACKAGE.description,
      fullDetails:
        'Official Internship Completion & Appreciation Certificates, VirIntern Verified Digital Badge, ATS Resume Builder Kit, 1000+ Interview Questions Bank, and verifiable credential URL.',
      category: 'Career Kit',
      catalogScope: 'career_kit',
      status: DEFAULT_PACKAGE.isActive ? 'published' : 'draft',
      published: Boolean(DEFAULT_PACKAGE.isActive),
      thumbnailUrl: '',
      originalPrice: DEFAULT_PACKAGE.originalPrice,
      sellingPrice: DEFAULT_PACKAGE.price,
      discountPercentage: computeDiscountPercentage(DEFAULT_PACKAGE.originalPrice, DEFAULT_PACKAGE.price),
      discountAmount: Math.max(0, DEFAULT_PACKAGE.originalPrice - DEFAULT_PACKAGE.price),
      features: DEFAULT_PACKAGE.features || [],
      accessDuration: 'Lifetime',
      currency: DEFAULT_PACKAGE.currency || 'INR',
      isActive: DEFAULT_PACKAGE.isActive,
      active: DEFAULT_PACKAGE.isActive,
      isVisible: true,
      visibleToStudents: true,
      isFeatured: true,
      isPopular: true,
      isRecommended: true,
      badgeLabel: 'Most Popular',
      limitedTimeOffer: false,
      offerStartDate: '',
      offerExpiryDate: '',
      displayOrder: 1,
      isDeleted: false,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: DEFAULT_PACKAGE.updatedAt || now,
    };
  }

  public async getPaidProducts(includeAll = false): Promise<PaidProduct[]> {
    const fallbackSeed = [this.getDefaultSeedProduct()];
    const localCached: PaidProduct[] = this.getLocal<PaidProduct[]>('paid_products', fallbackSeed).map((p) =>
      normalizeProductVisibilityFlags(p)
    );

    const parseUpdatedMs = (p?: Partial<PaidProduct>) => {
      const ts = Date.parse(p?.updatedAt || '');
      return Number.isFinite(ts) ? ts : 0;
    };

    const mergeByUpdatedAt = (incoming: PaidProduct[], base: PaidProduct[]): PaidProduct[] => {
      const map = new Map<string, PaidProduct>();
      for (const item of base) map.set(item.id, normalizeProductVisibilityFlags(item));
      for (const rawItem of incoming) {
        const item = normalizeProductVisibilityFlags(rawItem);
        const prev = map.get(item.id);
        if (!prev || parseUpdatedMs(item) >= parseUpdatedMs(prev)) {
          map.set(item.id, item);
        }
      }
      return Array.from(map.values())
        .filter((p) => !p.isDeleted)
        .sort((a, b) => (a.displayOrder ?? 999) - (b.displayOrder ?? 999));
    };

    let serverResponded = false;
    let firestoreResponded = false;
    let liveList: PaidProduct[] = [];

    try {
      const headers = await this.getAuthHeaders();
      const res = await fetch(`/api/paid-products?includeAll=${includeAll ? 'true' : 'false'}`, {
        headers,
        cache: 'no-store',
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.products)) {
          serverResponded = true;
          liveList = mergeByUpdatedAt(data.products, liveList);
        }
      }
    } catch {}

    let isAdminViewer =
      includeAll &&
      this.isCallerAdmin(auth?.currentUser?.uid, auth?.currentUser?.email, auth?.currentUser?.emailVerified);

    try {
      const ready = await canQueryFirestoreWithAuth();
      if (ready) {
        const uid = auth.currentUser?.uid;
        const email = auth.currentUser?.email;
        const emailVerified = auth.currentUser?.emailVerified;
        if (includeAll && uid && !this.isCallerAdmin(uid, email, emailVerified)) {
          await this.getAdminUserRecordWithStatus(uid).catch(() => {});
        }
        const adminCaller = includeAll && this.isCallerAdmin(uid, email, emailVerified);
        isAdminViewer = adminCaller;

        const q = adminCaller
          ? collection(db, 'paidProducts')
          : query(
              collection(db, 'paidProducts'),
              where('isActive', '==', true),
              where('isVisible', '==', true)
            );
        const snap = await withTimeout(getDocs(q), 5000);
        firestoreResponded = true;
        const fsItems: PaidProduct[] = [];
        snap.forEach((d) => fsItems.push(normalizeProductVisibilityFlags(d.data() as PaidProduct)));
        liveList = mergeByUpdatedAt(fsItems, liveList);
      }
    } catch {}

    let currentList: PaidProduct[] = localCached;
    if (serverResponded || firestoreResponded) {
      if (includeAll) {
        currentList = liveList;
      } else {
        // Preserve any non-public admin/draft entries already cached while updating/pruning public visibility
        const liveMap = new Map(liveList.map((item) => [item.id, item]));
        const retainedDrafts = localCached
          .filter((p) => !liveMap.has(p.id) && !isProductAvailableForPurchase(p) && !p.isDeleted);
        currentList = mergeByUpdatedAt(liveList, retainedDrafts);
      }
      this.setLocal('paid_products', currentList);
      this.emit('paid_products', currentList);
    }

    const redactProductForPublic = (p: PaidProduct): PaidProduct => {
      const hasDrive = Boolean(p.hasGoogleDriveDelivery || p.googleDriveFileId || p.googleDriveUrl);
      const { googleDriveUrl: _u, googleDriveFileId: _i, ...rest } = p;
      return { ...rest, hasGoogleDriveDelivery: hasDrive };
    };

    const activeClean = currentList.filter((p) => !p.isDeleted);
    const sorted = (includeAll
      ? activeClean
      : activeClean.filter((p) => isProductAvailableForPurchase(p))
    ).sort((a, b) => (a.displayOrder ?? 999) - (b.displayOrder ?? 999));
    return isAdminViewer ? sorted : sorted.map(redactProductForPublic);
  }

  public subscribePaidProducts(
    callback: (products: PaidProduct[]) => void,
    includeAll = false
  ): () => void {
    const checkIsAdmin = () =>
      includeAll &&
      this.isCallerAdmin(auth?.currentUser?.uid, auth?.currentUser?.email, auth?.currentUser?.emailVerified);

    const filterList = (list: PaidProduct[]) => {
      const normalized = (list || []).map((p) => normalizeProductVisibilityFlags(p));
      const clean = normalized.filter((p) => !p.isDeleted);
      const filtered = includeAll ? clean : clean.filter((p) => isProductAvailableForPurchase(p));
      const sorted = filtered.sort((a, b) => (a.displayOrder ?? 999) - (b.displayOrder ?? 999));
      if (checkIsAdmin()) return sorted;
      return sorted.map((p) => {
        const hasDrive = Boolean(p.hasGoogleDriveDelivery || p.googleDriveFileId || p.googleDriveUrl);
        const { googleDriveUrl: _u, googleDriveFileId: _i, ...rest } = p;
        return { ...rest, hasGoogleDriveDelivery: hasDrive };
      });
    };

    callback(filterList(this.getLocal<PaidProduct[]>('paid_products', [this.getDefaultSeedProduct()])));
    this.getPaidProducts(includeAll).then((list) => callback(list)).catch(() => {});

    let disposed = false;
    const unsubLocal = this.on('paid_products', (list) => {
      if (!disposed) callback(filterList(list));
    });
    const unsubRefresh = this.on('paid_products_refresh', () => {
      this.getPaidProducts(includeAll).then((list) => {
        if (!disposed) callback(list);
      }).catch(() => {});
    });

    let reconciledEmptySnapshot = false;
    let unsubFs: (() => void) | null = null;

    const attachFirestoreSubscription = async () => {
      try {
        const ready = await canQueryFirestoreWithAuth();
        if (disposed || !ready) return;
        const uid = auth?.currentUser?.uid;
        const email = auth?.currentUser?.email;
        const emailVerified = auth?.currentUser?.emailVerified;
        if (includeAll && uid && !this.isCallerAdmin(uid, email, emailVerified)) {
          await this.getAdminUserRecordWithStatus(uid).catch(() => {});
        }
        if (disposed) return;

        const adminCaller = checkIsAdmin();
        unsubFs = this.subscribeSharedFirestore(
          adminCaller ? 'paid_products_all' : 'paid_products_public',
          () =>
            adminCaller
              ? collection(db, 'paidProducts')
              : query(
                  collection(db, 'paidProducts'),
                  where('isActive', '==', true),
                  where('isVisible', '==', true)
                ),
          (snap) => {
            if (disposed) return;
            const fsItems: PaidProduct[] = [];
            snap.forEach((d: any) => fsItems.push(normalizeProductVisibilityFlags(d.data() as PaidProduct)));
            if (fsItems.length === 0 && !adminCaller) {
              if (!reconciledEmptySnapshot) {
                reconciledEmptySnapshot = true;
                this.getPaidProducts(includeAll)
                  .then((list) => {
                    if (!disposed) callback(list);
                  })
                  .catch(() => {});
              }
              return;
            }
            reconciledEmptySnapshot = false;
            const existing = this.getLocal<PaidProduct[]>('paid_products', []);
            const map = new Map<string, PaidProduct>();
            if (adminCaller) {
              existing.forEach((p) => {
                const norm = normalizeProductVisibilityFlags(p);
                const normTs = Date.parse(norm.updatedAt || '') || 0;
                const fsMatch = fsItems.find((f) => f.id === norm.id);
                if (fsMatch || Date.now() - normTs < 15000) {
                  map.set(norm.id, norm);
                }
              });
            } else {
              existing.forEach((p) => {
                const norm = normalizeProductVisibilityFlags(p);
                if (!isProductAvailableForPurchase(norm) && !norm.isDeleted) {
                  map.set(norm.id, norm);
                }
              });
            }
            fsItems.forEach((p) => map.set(p.id, normalizeProductVisibilityFlags(p)));
            const merged = Array.from(map.values()).filter((p) => !p.isDeleted);
            this.setLocal('paid_products', merged);
            callback(filterList(merged));
          }
        );
      } catch {}
    };

    void attachFirestoreSubscription();

    return () => {
      disposed = true;
      unsubLocal();
      unsubRefresh();
      if (unsubFs) unsubFs();
    };
  }

  public async getPaidProductBySlugOrId(slugOrId: string): Promise<PaidProduct | null> {
    const cleanTarget = String(slugOrId || '').trim();
    if (!cleanTarget) return null;

    try {
      const headers = await this.getAuthHeaders();
      const res = await fetch(`/api/paid-products/${encodeURIComponent(cleanTarget)}`, {
        headers,
        cache: 'no-store',
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.product) {
          const normalized = normalizeProductVisibilityFlags(data.product as PaidProduct);
          if (!normalized.isDeleted && isProductAvailableForPurchase(normalized)) {
            return normalized;
          }
        }
      }
    } catch {}

    const allPublic = await this.getPaidProducts(false).catch(() => []);
    return findStoreProductBySlugOrId(allPublic, cleanTarget);
  }

  public async savePaidProduct(product: PaidProduct): Promise<PaidProduct> {
    const errMsg = validateProductDraft(product);
    if (errMsg) throw new Error(errMsg);

    const cleanIdPreview = normalizeProductId(product.id, product.slug);
    const localBeforeSave = this.getLocal<PaidProduct[]>('paid_products', [this.getDefaultSeedProduct()]);
    const prevProduct = localBeforeSave.find((p) => p.id === cleanIdPreview);
    const prevUpdatedMs = prevProduct ? Date.parse(prevProduct.updatedAt || '') || 0 : 0;
    const now = new Date(Math.max(Date.now(), prevUpdatedMs + 1)).toISOString();
    const parsedOrig = parsePriceNumber(product.originalPrice);
    const parsedSell = parsePriceNumber(product.sellingPrice);
    if (!Number.isFinite(parsedOrig) || parsedOrig < 0) {
      throw new Error('Original price must be a valid non-negative number.');
    }
    if (!Number.isFinite(parsedSell) || parsedSell < 0) {
      throw new Error('Selling price must be a valid non-negative number.');
    }
    const orig = roundMoney(parsedOrig);
    const sell = roundMoney(parsedSell);
    if (sell > orig) {
      throw new Error('Selling price cannot exceed the original price.');
    }

    const visibilityFlags = product.isDeleted
      ? applyProductStatusFlags('draft')
      : normalizeProductVisibilityFlags(product);
    const rawDriveUrl = String(product.googleDriveUrl || '').trim();
    const parsedDrive = rawDriveUrl ? parseGoogleDriveProductUrl(rawDriveUrl) : null;
    if (parsedDrive && parsedDrive.ok === false) {
      throw new Error(parsedDrive.error);
    }
    const parsedCover = validateProductCoverImageUrl(product.thumbnailUrl);
    if (parsedCover.ok === false) {
      throw new Error(parsedCover.error);
    }
    const cleanId = normalizeProductId(product.id, product.slug);
    const resolvedSlug = (sanitizeProductSlug(product.slug, product.name) || cleanId).slice(0, 128);

    const existingList = this.getLocal<PaidProduct[]>('paid_products', [this.getDefaultSeedProduct()]);
    const existingIdx = existingList.findIndex((p) => p.id === cleanId);
    const resolvedDisplayOrder = Number.isFinite(Number(product.displayOrder))
      ? Math.max(0, Math.round(Number(product.displayOrder)))
      : existingIdx >= 0
      ? existingList[existingIdx].displayOrder ?? existingIdx + 1
      : existingList.length + 1;

    const draftForSanitize: PaidProduct = {
      ...product,
      id: cleanId,
      slug: resolvedSlug,
      name: product.name.trim().slice(0, 200),
      subtitle: product.subtitle?.trim().slice(0, 240) || undefined,
      description: product.description.trim().slice(0, 1000),
      fullDetails: (product.fullDetails || product.description).trim().slice(0, 10000),
      category: product.category.trim().slice(0, 100),
      thumbnailUrl: parsedCover.normalizedUrl,
      status: visibilityFlags.status,
      published: Boolean(visibilityFlags.published),
      isActive: Boolean(visibilityFlags.isActive),
      active: Boolean(visibilityFlags.active),
      isVisible: Boolean(visibilityFlags.isVisible),
      visibleToStudents: Boolean(visibilityFlags.visibleToStudents),
      googleDriveUrl: parsedDrive && parsedDrive.ok ? parsedDrive.normalizedUrl : undefined,
      googleDriveFileId: parsedDrive && parsedDrive.ok ? parsedDrive.fileId : undefined,
      hasGoogleDriveDelivery: Boolean(parsedDrive && parsedDrive.ok),
      originalPrice: orig,
      sellingPrice: sell,
      discountPercentage: computeDiscountPercentage(orig, sell),
      discountAmount: roundMoney(Math.max(0, orig - sell)),
      accessDuration: (product.accessDuration || 'Lifetime').trim().slice(0, 100),
      currency: (product.currency || 'INR').toUpperCase().trim().slice(0, 12),
      isFeatured: Boolean(product.isFeatured),
      isBestSeller: Boolean(product.isBestSeller),
      isNewArrival: Boolean(product.isNewArrival),
      isPopular: Boolean(product.isPopular),
      isRecommended: Boolean(product.isRecommended),
      limitedTimeOffer: Boolean(product.limitedTimeOffer),
      displayOrder: resolvedDisplayOrder,
      isDeleted: Boolean(product.isDeleted),
      createdAt: product.createdAt || now,
      updatedAt: now,
    };

    const firestorePayload = sanitizePaidProductForFirestore(draftForSanitize, cleanId);
    const docId = String(firestorePayload.id);
    const validationDiagnostic = diagnosePaidProductForFirestoreRules(firestorePayload, docId);
    const redactedPayload = redactPaidProductPayloadForLog(firestorePayload);

    if (!validationDiagnostic.valid) {
      const tokenDiag = await this.collectAuthTokenDiagnostic();
      const first = validationDiagnostic.firstFailure;
      const err = new Error(
        `Client-side paidProducts validation failed on "${first?.field || 'unknown'}": ${first?.reason || 'Unknown rule mismatch'}`
      );
      (err as any).code = 'client-validation-failed';
      const msg = this.logFirestorePermissionDiagnostic(
        existingIdx >= 0 ? OperationType.UPDATE : OperationType.CREATE,
        `paidProducts/${docId}`,
        err,
        {
          payloadKeys: Object.keys(firestorePayload),
          redactedPayload,
          validationDiagnostic,
          signInProvider: tokenDiag.signInProvider,
          tokenClaims: tokenDiag.tokenClaims,
        }
      );
      throw new Error(msg);
    }

    const normalized: PaidProduct = {
      ...draftForSanitize,
      ...(firestorePayload as Partial<PaidProduct>),
      id: docId,
      originalPrice: firestorePayload.originalPrice,
      sellingPrice: firestorePayload.sellingPrice,
      isActive: firestorePayload.isActive,
      isVisible: firestorePayload.isVisible,
    };

    let firestoreSaved = false;
    let serverSaved = false;

    const writeProductToFirestore = async () => {
      await withTimeout(setDoc(doc(db, 'paidProducts', docId), firestorePayload), 6000);
    };

    if (await canQueryFirestoreWithAuth()) {
      try {
        await writeProductToFirestore();
        firestoreSaved = true;
      } catch (err) {
        let finalErr = err;
        let classified = classifyFirestoreError(err);

        if (classified.code === 'permission-denied') {
          await this.refreshAdminAuthAndBackfillBootstrap();
          try {
            await writeProductToFirestore();
            firestoreSaved = true;
          } catch (retryErr) {
            finalErr = retryErr;
            classified = classifyFirestoreError(retryErr);
          }
        }

        if (!firestoreSaved) {
          if (classified.code === 'permission-denied') {
            const tokenDiag = await this.collectAuthTokenDiagnostic();
            const msg = this.logFirestorePermissionDiagnostic(
              existingIdx >= 0 ? OperationType.UPDATE : OperationType.CREATE,
              `paidProducts/${docId}`,
              finalErr,
              {
                payloadKeys: Object.keys(firestorePayload),
                redactedPayload,
                validationDiagnostic,
                signInProvider: tokenDiag.signInProvider,
                tokenClaims: tokenDiag.tokenClaims,
              }
            );
            throw new Error(msg);
          }
          if (
            classified.code === 'invalid-argument' ||
            classified.code === 'unauthenticated' ||
            classified.code === 'failed-precondition'
          ) {
            throw new Error(`Firestore save failed (${classified.code}): ${classified.message}`);
          }
        }
      }
    }

    if (firestoreSaved) {
      const actorUid = auth?.currentUser?.uid;
      if (actorUid) {
        const logId = `audit_prod_${Date.now()}`;
        await withTimeout(
          setDoc(
            doc(db, 'auditLogs', logId),
            cleanFirestoreData({
              id: logId,
              adminId: actorUid,
              adminEmail: auth?.currentUser?.email || '',
              action: existingIdx >= 0 ? 'UPDATE_PAID_PRODUCT' : 'CREATE_PAID_PRODUCT',
              targetType: 'PRICING',
              targetId: normalized.id,
              reason: `${normalized.name} (${normalized.currency} ${normalized.sellingPrice}/${normalized.originalPrice})`,
              timestamp: now,
            })
          ),
          4000
        ).catch(() => {});
      }
    }

    try {
      const headers = await this.getAuthHeaders();
      const res = await fetch('/api/paid-products', {
        method: 'POST',
        headers,
        body: JSON.stringify(normalized),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        if (!firestoreSaved && d?.error) throw new Error(d.error);
      } else {
        serverSaved = true;
      }
    } catch (e: any) {
      if (!firestoreSaved && e?.message && !String(e.message).includes('Failed to fetch')) {
        throw e;
      }
    }

    if (!firestoreSaved && !serverSaved) {
      throw new Error('Unable to save product: neither Firestore nor backend server confirmed the write.');
    }

    // Keep legacy DEFAULT_PACKAGE synced if editing completion package
    if (normalized.id === DEFAULT_PACKAGE.id) {
      await this.updatePackageConfig({
        id: normalized.id,
        title: normalized.name,
        price: normalized.sellingPrice,
        originalPrice: normalized.originalPrice,
        currency: normalized.currency,
        description: normalized.description,
        features: normalized.features,
        isActive: normalized.isActive && normalized.isVisible,
        updatedAt: now,
      });
    }

    const updatedList = [...existingList];
    if (existingIdx >= 0) updatedList[existingIdx] = normalized;
    else updatedList.push(normalized);
    this.setLocal('paid_products', updatedList);
    this.emit('paid_products', updatedList);

    return normalized;
  }

  /**
   * Temporary admin-only live diagnostic write test.
   * Creates a uniquely-ID'd draft product using the exact same sanitizer and savePaidProduct()
   * pipeline as the real Add Store Digital Product form. Never overwrites or deletes existing products.
   */
  public async runAdminProductWriteDiagnostic(): Promise<FirestorePermissionDiagnosticReport> {
    const databaseId = firestoreDatabaseId || '(default)';
    const nonce = Math.random().toString(36).slice(2, 8);
    const diagId = normalizeProductId(`diag-prod-${Date.now()}-${nonce}`);
    const now = new Date().toISOString();

    const candidate: PaidProduct = {
      id: diagId,
      slug: diagId,
      name: `[DIAGNOSTIC TEST] Draft Product ${nonce.toUpperCase()}`,
      subtitle: 'Temporary admin-only Firestore write diagnostic',
      description: 'Safe draft created by VirIntern admin diagnostics to verify paidProducts write rules.',
      fullDetails: 'This draft is inactive and hidden from students. You may soft-delete it after inspection.',
      category: 'Interview Preparation',
      catalogScope: 'store',
      productType: 'guide',
      ...applyProductStatusFlags('draft'),
      version: '1.0',
      uploadStatus: 'none',
      hasGoogleDriveDelivery: false,
      thumbnailUrl: '',
      originalPrice: 100,
      sellingPrice: 50,
      discountPercentage: 50,
      discountAmount: 50,
      features: ['Diagnostic verification draft'],
      accessDuration: 'Lifetime',
      currency: 'INR',
      isFeatured: false,
      isBestSeller: false,
      isNewArrival: false,
      isPopular: false,
      isRecommended: false,
      limitedTimeOffer: false,
      displayOrder: 9999,
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    };

    const sanitizedPayload = sanitizePaidProductForFirestore(candidate, diagId);
    const validationDiagnostic = diagnosePaidProductForFirestoreRules(sanitizedPayload, String(sanitizedPayload.id));
    const redactedPayload = redactPaidProductPayloadForLog(sanitizedPayload);
    const tokenDiag = await this.collectAuthTokenDiagnostic();

    // Probe the Firestore REST endpoint for the exact active projectId + databaseId (unauthenticated read-only check)
    let endpointProbe: { databaseId: string; httpStatus: number | null; outcome: string } = {
      databaseId,
      httpStatus: null,
      outcome: 'not-checked',
    };
    try {
      const dbSegment = encodeURIComponent(databaseId);
      const probeUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        firebaseConfig.projectId
      )}/databases/${dbSegment}/documents/paidProducts/${encodeURIComponent(diagId)}?key=${encodeURIComponent(
        firebaseConfig.apiKey
      )}`;
      const res = await withTimeout(fetch(probeUrl, { method: 'GET', cache: 'no-store' }), 4500);
      const bodyText = await res.text().catch(() => '');
      endpointProbe = {
        databaseId,
        httpStatus: res.status,
        outcome:
          res.status === 403 && bodyText.includes('Missing or insufficient permissions')
            ? 'Database reachable & rules active (403 to unauthenticated GET)'
            : res.status === 404
            ? 'Database reachable (404 document does not exist)'
            : res.status === 403 && bodyText.includes('SERVICE_DISABLED')
            ? 'Cloud Firestore API disabled on this project'
            : bodyText.slice(0, 180) || `HTTP ${res.status}`,
      };
    } catch (probeErr: any) {
      endpointProbe = {
        databaseId,
        httpStatus: null,
        outcome: probeErr?.message || 'REST probe failed',
      };
    }

    const current = auth?.currentUser;
    if (!current || current.isAnonymous) {
      const err = new Error('No authenticated non-anonymous Firebase user session is active.');
      (err as any).code = 'unauthenticated';
      this.logFirestorePermissionDiagnostic(OperationType.CREATE, `paidProducts/${diagId}`, err, {
        payloadKeys: Object.keys(sanitizedPayload),
        redactedPayload,
        validationDiagnostic,
        signInProvider: tokenDiag.signInProvider,
        tokenClaims: tokenDiag.tokenClaims,
        endpointProbe,
      });
      return this.lastFirestoreDiagnostic!;
    }

    if (!this.isCallerAdmin(current.uid, current.email, current.emailVerified)) {
      const err = new Error(
        `Current user (${current.uid}) is not in the client admin allowlist or active adminUsers session cache.`
      );
      (err as any).code = 'client-not-admin';
      this.logFirestorePermissionDiagnostic(OperationType.CREATE, `paidProducts/${diagId}`, err, {
        payloadKeys: Object.keys(sanitizedPayload),
        redactedPayload,
        validationDiagnostic,
        signInProvider: tokenDiag.signInProvider,
        tokenClaims: tokenDiag.tokenClaims,
        endpointProbe,
      });
      return this.lastFirestoreDiagnostic!;
    }

    try {
      await this.savePaidProduct(candidate);
      const report: FirestorePermissionDiagnosticReport = {
        timestamp: new Date().toISOString(),
        status: 'success',
        projectId: firebaseConfig.projectId,
        databaseId,
        operationType: OperationType.CREATE,
        path: `paidProducts/${diagId}`,
        code: 'ok',
        error: 'Live draft write succeeded through savePaidProduct().',
        authInfo: {
          userId: current.uid,
          email: current.email,
          emailVerified: current.emailVerified,
          isAnonymous: current.isAnonymous,
          tenantId: current.tenantId,
          signInProvider: tokenDiag.signInProvider,
          allowlistedInSession: this.verifiedAdminUids.has(current.uid),
          matchesHardcodedAdminUid: ADMIN_UIDS.includes(current.uid as (typeof ADMIN_UIDS)[number]),
          matchesBootstrapAdminEmail: Boolean(current.email && isBootstrapAdminEmail(current.email)),
          providerInfo:
            current.providerData?.map((provider) => ({
              providerId: provider.providerId,
              email: provider.email,
            })) || [],
          tokenClaims: tokenDiag.tokenClaims,
        },
        payloadKeys: Object.keys(sanitizedPayload),
        redactedPayload,
        validationDiagnostic,
        endpointProbe,
      };
      this.lastFirestoreDiagnostic = report;
      console.info('[Firestore Write Diagnostic PASSED]', JSON.stringify(report, null, 2));
      return report;
    } catch (err: any) {
      if (this.lastFirestoreDiagnostic && this.lastFirestoreDiagnostic.path === `paidProducts/${diagId}`) {
        this.lastFirestoreDiagnostic = {
          ...this.lastFirestoreDiagnostic,
          endpointProbe,
        };
        return this.lastFirestoreDiagnostic;
      }
      this.logFirestorePermissionDiagnostic(OperationType.CREATE, `paidProducts/${diagId}`, err, {
        payloadKeys: Object.keys(sanitizedPayload),
        redactedPayload,
        validationDiagnostic,
        signInProvider: tokenDiag.signInProvider,
        tokenClaims: tokenDiag.tokenClaims,
        endpointProbe,
      });
      return this.lastFirestoreDiagnostic!;
    }
  }

  public async deletePaidProduct(id: string): Promise<void> {
    const cleanId = String(id || '').trim();
    if (!cleanId) throw new Error('Product ID is required.');

    const all = this.getLocal<PaidProduct[]>('paid_products', []);
    let target = all.find((p) => p.id === cleanId);
    const now = new Date().toISOString();
    const canFs = await canQueryFirestoreWithAuth();

    if (!target && canFs) {
      try {
        const snap = await withTimeout(getDoc(doc(db, 'paidProducts', cleanId)), 4500);
        if (snap.exists()) {
          target = snap.data() as PaidProduct;
        }
      } catch (err) {
        const classified = classifyFirestoreError(err);
        if (classified.code === 'permission-denied') {
          const msg = this.logFirestorePermissionDiagnostic(OperationType.GET, `paidProducts/${cleanId}`, err);
          throw new Error(msg);
        }
      }
    }

    const deletedRecord: PaidProduct | null = target
      ? {
          ...target,
          isDeleted: true,
          status: 'draft',
          published: false,
          isActive: false,
          active: false,
          isVisible: false,
          visibleToStudents: false,
          updatedAt: now,
        }
      : null;

    let firestoreDeleted = false;
    if (canFs) {
      const executeDeleteInFirestore = async () => {
        if (deletedRecord) {
          const payload = sanitizePaidProductForFirestore(deletedRecord, cleanId);
          await withTimeout(setDoc(doc(db, 'paidProducts', String(payload.id)), payload), 5000);
        } else {
          await withTimeout(deleteDoc(doc(db, 'paidProducts', cleanId)), 5000);
        }
      };

      try {
        await executeDeleteInFirestore();
        firestoreDeleted = true;
      } catch (err) {
        let finalErr = err;
        let classified = classifyFirestoreError(err);
        if (classified.code === 'permission-denied') {
          await this.refreshAdminAuthAndBackfillBootstrap();
          try {
            await executeDeleteInFirestore();
            firestoreDeleted = true;
          } catch (retryErr) {
            finalErr = retryErr;
            classified = classifyFirestoreError(retryErr);
          }
        }
        if (!firestoreDeleted) {
          if (classified.code === 'permission-denied') {
            const msg = this.logFirestorePermissionDiagnostic(
              deletedRecord ? OperationType.UPDATE : OperationType.DELETE,
              `paidProducts/${cleanId}`,
              finalErr
            );
            throw new Error(msg);
          }
          if (classified.code === 'invalid-argument' || classified.code === 'unauthenticated') {
            throw new Error(`Firestore delete failed (${classified.code}): ${classified.message}`);
          }
        }
      }
    }

    if (firestoreDeleted && auth?.currentUser?.uid) {
      const logId = `audit_del_prod_${Date.now()}`;
      await withTimeout(
        setDoc(
          doc(db, 'auditLogs', logId),
          cleanFirestoreData({
            id: logId,
            adminId: auth.currentUser.uid,
            adminEmail: auth.currentUser.email || '',
            action: 'SOFT_DELETE_PAID_PRODUCT',
            targetType: 'PRICING',
            targetId: cleanId,
            reason: deletedRecord ? `Soft deleted ${deletedRecord.name}` : `Deleted product ${cleanId}`,
            timestamp: now,
          })
        ),
        4000
      ).catch(() => {});
    }

    try {
      const headers = await this.getAuthHeaders();
      const res = await fetch(`/api/paid-products/${encodeURIComponent(cleanId)}`, {
        method: 'DELETE',
        headers,
      });
      if (!res.ok && !firestoreDeleted) {
        const d = await res.json().catch(() => ({}));
        if (res.status === 403) {
          throw new Error(d?.error || 'Authorized administrator access required to delete product.');
        }
      }
    } catch (e: any) {
      if (!firestoreDeleted && e?.message && !String(e.message).includes('Failed to fetch')) {
        throw e;
      }
    }

    if (deletedRecord) {
      const nextAll = all.some((p) => p.id === cleanId)
        ? all.map((p) => (p.id === cleanId ? deletedRecord : p))
        : [...all, deletedRecord];
      this.setLocal('paid_products', nextAll);
      this.emit('paid_products', nextAll);
    } else if (firestoreDeleted) {
      const nextAll = all.filter((p) => p.id !== cleanId);
      this.setLocal('paid_products', nextAll);
      this.emit('paid_products', nextAll);
    }
  }

  public async getOffers(includeAll = false): Promise<OfferCoupon[]> {
    let current = this.getLocal<OfferCoupon[]>('offers_list', []);
    try {
      const headers = await this.getAuthHeaders();
      const res = await fetch(`/api/offers?includeAll=${includeAll ? 'true' : 'false'}`, { headers });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.offers)) {
          current = data.offers;
          this.setLocal('offers_list', current);
          this.emit('offers_list', current);
        }
      }
    } catch {}

    try {
      if (await canQueryFirestoreWithAuth()) {
        const uid = auth.currentUser?.uid;
        const email = auth.currentUser?.email;
        const emailVerified = auth.currentUser?.emailVerified;
        if (includeAll && uid && !this.isCallerAdmin(uid, email, emailVerified)) {
          await this.getAdminUserRecordWithStatus(uid).catch(() => {});
        }
        const adminCaller = includeAll && this.isCallerAdmin(uid, email, emailVerified);
        const q = adminCaller
          ? collection(db, 'offers')
          : query(collection(db, 'offers'), where('isActive', '==', true));
        const snap = await withTimeout(getDocs(q), 5000);
        if (!snap.empty) {
          const map = new Map<string, OfferCoupon>();
          current.forEach((o) => map.set(o.id, o));
          snap.forEach((d) => {
            const item = d.data() as OfferCoupon;
            const prev = map.get(item.id);
            if (!prev || Date.parse(item.updatedAt || '') >= Date.parse(prev.updatedAt || '')) {
              map.set(item.id, item);
            }
          });
          current = Array.from(map.values()).filter((o) => !o.isDeleted);
          this.setLocal('offers_list', current);
          this.emit('offers_list', current);
        }
      }
    } catch {}

    return current.filter((o) => !o.isDeleted);
  }

  public subscribeOffers(callback: (offers: OfferCoupon[]) => void, includeAll = false): () => void {
    const filterList = (list: OfferCoupon[]) => (list || []).filter((o) => !o.isDeleted && (includeAll || o.isActive));
    callback(filterList(this.getLocal<OfferCoupon[]>('offers_list', [])));
    this.getOffers(includeAll).then((list) => callback(filterList(list))).catch(() => {});

    let disposed = false;
    const unsubLocal = this.on('offers_list', (list) => {
      if (!disposed) callback(filterList(list));
    });
    const unsubRefresh = this.on('offers_refresh', () => {
      this.getOffers(includeAll).then((list) => {
        if (!disposed) callback(filterList(list));
      }).catch(() => {});
    });

    const adminCaller =
      includeAll &&
      this.isCallerAdmin(auth?.currentUser?.uid, auth?.currentUser?.email, auth?.currentUser?.emailVerified);
    const unsubFs = this.subscribeSharedFirestore(
      adminCaller ? 'offers_all' : 'offers_active',
      () =>
        adminCaller
          ? collection(db, 'offers')
          : query(collection(db, 'offers'), where('isActive', '==', true)),
      (snap) => {
        if (disposed) return;
        const list: OfferCoupon[] = [];
        snap.forEach((d: any) => list.push(d.data() as OfferCoupon));
        if (list.length > 0) {
          this.setLocal('offers_list', list);
          callback(filterList(list));
        }
      }
    );

    return () => {
      disposed = true;
      unsubLocal();
      unsubRefresh();
      unsubFs();
    };
  }

  public async saveOffer(offer: OfferCoupon): Promise<OfferCoupon> {
    const errMsg = validateOfferDraft(offer);
    if (errMsg) throw new Error(errMsg);

    const now = new Date().toISOString();
    const normalized: OfferCoupon = {
      ...offer,
      id: offer.id.trim().replace(/[^a-zA-Z0-9_-]/g, '-').toLowerCase(),
      title: offer.title.trim(),
      description: (offer.description || '').trim(),
      couponCode: (offer.couponCode || '').trim().toUpperCase(),
      discountValue: roundMoney(Number(offer.discountValue)),
      minPurchaseAmount: roundMoney(Number(offer.minPurchaseAmount || 0)),
      maxDiscountAmount: offer.maxDiscountAmount ? roundMoney(Number(offer.maxDiscountAmount)) : undefined,
      usageLimit: offer.usageLimit ? Math.max(0, Math.floor(Number(offer.usageLimit))) : undefined,
      usedCount: Math.max(0, Math.floor(Number(offer.usedCount || 0))),
      applicableProductIds: Array.isArray(offer.applicableProductIds) ? offer.applicableProductIds : [],
      isDeleted: Boolean(offer.isDeleted),
      createdAt: offer.createdAt || now,
      updatedAt: now,
    };

    let firestoreSaved = false;
    if (await canQueryFirestoreWithAuth()) {
      try {
        await withTimeout(setDoc(doc(db, 'offers', normalized.id), cleanFirestoreData(normalized)), 6000);
        firestoreSaved = true;
      } catch (err) {
        let finalErr = err;
        let classified = classifyFirestoreError(err);
        if (classified.code === 'permission-denied') {
          await this.refreshAdminAuthAndBackfillBootstrap();
          try {
            await withTimeout(setDoc(doc(db, 'offers', normalized.id), cleanFirestoreData(normalized)), 6000);
            firestoreSaved = true;
          } catch (retryErr) {
            finalErr = retryErr;
            classified = classifyFirestoreError(retryErr);
          }
        }
        if (!firestoreSaved && classified.code === 'permission-denied') {
          const msg = this.logFirestorePermissionDiagnostic(OperationType.WRITE, `offers/${normalized.id}`, finalErr);
          throw new Error(msg);
        }
      }
    }

    try {
      const headers = await this.getAuthHeaders();
      const res = await fetch('/api/offers', {
        method: 'POST',
        headers,
        body: JSON.stringify(normalized),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        if (!firestoreSaved && d?.error) throw new Error(d.error);
      }
    } catch (e: any) {
      if (!firestoreSaved && e?.message && !String(e.message).includes('Failed to fetch')) {
        throw e;
      }
    }

    const all = this.getLocal<OfferCoupon[]>('offers_list', []);
    const idx = all.findIndex((o) => o.id === normalized.id);
    if (idx >= 0) all[idx] = normalized;
    else all.unshift(normalized);
    this.setLocal('offers_list', all);
    this.emit('offers_list', all);

    return normalized;
  }

  public async deleteOffer(id: string): Promise<void> {
    const all = this.getLocal<OfferCoupon[]>('offers_list', []);
    const target = all.find((o) => o.id === id);
    const updatedTarget = target
      ? {
          ...target,
          isDeleted: true,
          isActive: false,
          updatedAt: new Date().toISOString(),
        }
      : null;

    let firestoreDeleted = false;
    if ((await canQueryFirestoreWithAuth()) && updatedTarget) {
      try {
        await withTimeout(setDoc(doc(db, 'offers', id), cleanFirestoreData(updatedTarget)), 5000);
        firestoreDeleted = true;
      } catch (err) {
        let finalErr = err;
        let classified = classifyFirestoreError(err);
        if (classified.code === 'permission-denied') {
          await this.refreshAdminAuthAndBackfillBootstrap();
          try {
            await withTimeout(setDoc(doc(db, 'offers', id), cleanFirestoreData(updatedTarget)), 5000);
            firestoreDeleted = true;
          } catch (retryErr) {
            finalErr = retryErr;
            classified = classifyFirestoreError(retryErr);
          }
        }
        if (!firestoreDeleted && classified.code === 'permission-denied') {
          const msg = this.logFirestorePermissionDiagnostic(OperationType.UPDATE, `offers/${id}`, finalErr);
          throw new Error(msg);
        }
      }
    }

    try {
      const headers = await this.getAuthHeaders();
      await fetch(`/api/offers/${encodeURIComponent(id)}`, { method: 'DELETE', headers });
    } catch {}

    if (updatedTarget) {
      const nextAll = all.map((o) => (o.id === id ? updatedTarget : o));
      this.setLocal('offers_list', nextAll);
      this.emit('offers_list', nextAll);
    }
  }

  public async validateCoupon(product: PaidProduct, couponCode: string): Promise<CouponValidationResult> {
    try {
      const headers = await this.getAuthHeaders();
      const res = await fetch('/api/offers/validate', {
        method: 'POST',
        headers,
        body: JSON.stringify({ productId: product.id, couponCode }),
      });
      if (res.ok) {
        const data = await res.json();
        return data as CouponValidationResult;
      }
    } catch {}
    const cachedOffers = await this.getOffers(false);
    return applyOfferToProduct(product, cachedOffers, couponCode);
  }

  public async getPurchases(scope: 'own' | 'all' = 'own', userIdOverride?: string): Promise<PurchaseRecord[]> {
    const uid = userIdOverride || auth?.currentUser?.uid || '';
    const cacheKey = scope === 'all' ? 'purchases_all' : `purchases_${uid}`;
    const map = new Map<string, PurchaseRecord>();
    const existing = this.getLocal<PurchaseRecord[]>(cacheKey, []);
    existing.forEach((p) => map.set(p.id, p));

    const serverList: PurchaseRecord[] = [];
    try {
      const headers = await this.getAuthHeaders();
      if (headers.Authorization) {
        const res = await fetch(`/api/purchases?scope=${scope}`, { headers });
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data?.purchases)) {
            for (const p of data.purchases as PurchaseRecord[]) {
              serverList.push(p);
              const prev = map.get(p.id);
              if (!prev || Date.parse(p.updatedAt || '') >= Date.parse(prev.updatedAt || '')) {
                map.set(p.id, p);
              }
            }
          }
        }
      }
    } catch {}

    try {
      if (await canQueryFirestoreWithAuth()) {
        const adminCaller =
          scope === 'all' &&
          this.isCallerAdmin(auth.currentUser?.uid, auth.currentUser?.email, auth.currentUser?.emailVerified);
        const q = adminCaller
          ? collection(db, 'purchases')
          : query(collection(db, 'purchases'), where('userId', '==', uid || auth.currentUser?.uid || ''));
        const snap = await withTimeout(getDocs(q), 5000);
        const fsMap = new Map<string, PurchaseRecord>();
        snap.forEach((d) => {
          const p = d.data() as PurchaseRecord;
          fsMap.set(p.id, p);
          const prev = map.get(p.id);
          if (!prev || Date.parse(p.updatedAt || '') >= Date.parse(prev.updatedAt || '')) {
            map.set(p.id, p);
          }
        });

        // If an authorized admin sees verified purchases on backend newer than Firestore, mirror them safely to Firestore
        if (adminCaller && serverList.length > 0) {
          for (const srvP of serverList) {
            const fsP = fsMap.get(srvP.id);
            const srvTime = Date.parse(srvP.updatedAt || '');
            const fsTime = Date.parse(fsP?.updatedAt || '');
            const needsSync =
              !fsP ||
              srvP.status !== fsP.status ||
              srvP.accessStatus !== fsP.accessStatus ||
              (!Number.isNaN(srvTime) && (Number.isNaN(fsTime) || srvTime > fsTime));
            if (needsSync) {
              withTimeout(setDoc(doc(db, 'purchases', srvP.id), cleanFirestoreData(srvP)), 4000).catch(() => {});
              if (srvP.status === 'successful' && srvP.accessStatus === 'granted') {
                withTimeout(
                  updateDoc(doc(db, 'users', srvP.userId), {
                    hasPaidPackage: true,
                    paidPackageAt: srvP.verifiedAt || srvP.updatedAt,
                    updatedAt: srvP.updatedAt,
                  }),
                  4000
                ).catch(() => {});
              }
            }
          }
        }
      }
    } catch {}

    const list = Array.from(map.values()).sort(
      (a, b) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || '')
    );
    this.setLocal(cacheKey, list);
    this.emit(cacheKey, list);
    return list;
  }

  public subscribePurchases(
    callback: (purchases: PurchaseRecord[]) => void,
    scope: 'own' | 'all' = 'own',
    userIdOverride?: string
  ): () => void {
    const uid = userIdOverride || auth?.currentUser?.uid || '';
    const cacheKey = scope === 'all' ? 'purchases_all' : `purchases_${uid}`;
    callback(this.getLocal<PurchaseRecord[]>(cacheKey, []));
    this.getPurchases(scope, uid).then(callback).catch(() => {});

    let disposed = false;
    const unsubLocal = this.on(cacheKey, (list) => {
      if (!disposed) callback(list);
    });
    const unsubRefresh = this.on('purchases_refresh', () => {
      this.getPurchases(scope, uid).then((list) => {
        if (!disposed) callback(list);
      }).catch(() => {});
    });

    const adminCaller =
      scope === 'all' &&
      this.isCallerAdmin(auth?.currentUser?.uid, auth?.currentUser?.email, auth?.currentUser?.emailVerified);
    const targetUid = uid || auth?.currentUser?.uid || '';
    const unsubFs = this.subscribeSharedFirestore(
      adminCaller ? 'purchases_all' : `purchases_user:${targetUid}`,
      () =>
        adminCaller
          ? collection(db, 'purchases')
          : query(
              collection(db, 'purchases'),
              where('userId', '==', uid || auth?.currentUser?.uid || '')
            ),
      (snap) => {
        if (disposed) return;
        const map = new Map<string, PurchaseRecord>();
        this.getLocal<PurchaseRecord[]>(cacheKey, []).forEach((p) => map.set(p.id, p));
        snap.forEach((d: any) => {
          const p = d.data() as PurchaseRecord;
          const prev = map.get(p.id);
          if (!prev || Date.parse(p.updatedAt || '') >= Date.parse(prev.updatedAt || '')) {
            map.set(p.id, p);
          }
        });
        const list = Array.from(map.values()).sort(
          (a, b) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || '')
        );
        this.setLocal(cacheKey, list);
        callback(list);
      }
    );

    return () => {
      disposed = true;
      unsubLocal();
      unsubRefresh();
      unsubFs();
    };
  }

  public async getGatewayStatus(): Promise<{
    gateway: 'razorpay';
    configured: boolean;
    env: 'TEST' | 'LIVE';
    mode: 'sandbox' | 'production';
    keyId?: string;
    razorpay?: {
      configured: boolean;
      env: 'TEST' | 'LIVE';
      mode: 'sandbox' | 'production';
      keyId?: string;
    };
  }> {
    try {
      const res = await fetch('/api/payments/gateway-status');
      if (res.ok) return await res.json();
    } catch {}
    return {
      gateway: 'razorpay',
      configured: false,
      env: 'TEST',
      mode: 'sandbox',
      razorpay: { configured: false, env: 'TEST', mode: 'sandbox' },
    };
  }

  public async createRazorpayOrder(params: {
    productId: string;
    couponCode?: string;
    userName?: string;
    customerEmail?: string;
    productType?: 'store' | 'vtu';
  }): Promise<{
    success: boolean;
    productType?: 'store' | 'vtu';
    gateway: 'razorpay';
    gatewayConfigured: boolean;
    env: 'TEST' | 'LIVE';
    keyId: string;
    orderId: string;
    amount: number;
    amountInr: number;
    currency: string;
    receipt: string;
    purchaseId: string;
    productTitle?: string;
    purchase: any;
  }> {
    if (!auth?.currentUser) {
      throw new Error('Please sign in to initiate Razorpay checkout.');
    }
    const headers = await this.getAuthHeaders();
    const res = await fetch('/api/razorpay/create-order', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });
    const rawText = await res.text();
    let data: any = {};
    try {
      data = rawText ? JSON.parse(rawText) : {};
    } catch {
      data = {};
    }
    const isVtuOrder =
      params.productType === 'vtu' ||
      data?.productType === 'vtu' ||
      String(data?.purchaseId || '').startsWith('vtu_pur_');
    if (data?.purchase && !isVtuOrder) {
      try {
        if (
          !String(data.purchase.userId || '').startsWith('guest_') &&
          (await canQueryFirestoreWithAuth()) &&
          data.purchase.status === 'pending'
        ) {
          await withTimeout(
            setDoc(doc(db, 'purchases', data.purchase.id), cleanFirestoreData(data.purchase)),
            4000
          ).catch(() => {});
        }
      } catch {}
      this.emit('purchases_refresh', Date.now());
    }
    if (!res.ok || !data?.orderId) {
      const nonJsonHint =
        !data?.error && rawText && !rawText.trim().startsWith('<')
          ? rawText.trim().slice(0, 180)
          : '';
      const fallbackError = res.ok
        ? 'Razorpay order response did not include an orderId.'
        : nonJsonHint
        ? `Razorpay order creation failed (HTTP ${res.status}): ${nonJsonHint}`
        : `Razorpay order creation failed (HTTP ${res.status}). Check server logs and Razorpay credentials.`;
      throw new Error(data?.error || fallbackError);
    }
    return data;
  }

  public async verifyRazorpayPayment(params: {
    razorpay_payment_id: string;
    razorpay_order_id: string;
    razorpay_signature: string;
    purchaseId: string;
  }): Promise<{
    success: boolean;
    alreadyVerified?: boolean;
    status: 'successful' | 'pending' | 'failed';
    message: string;
    purchase: PurchaseRecord;
    googleDriveAccessUrl?: string;
  }> {
    if (!auth?.currentUser) {
      throw new Error('Authentication required to verify Razorpay payment.');
    }
    const headers = await this.getAuthHeaders();
    const res = await fetch('/api/razorpay/verify-payment', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });
    const rawText = await res.text();
    let data: any = {};
    try {
      data = rawText ? JSON.parse(rawText) : {};
    } catch {
      data = {};
    }
    if (!data?.purchase) {
      throw new Error(
        data?.error ||
          data?.message ||
          `Razorpay payment verification failed (HTTP ${res.status}).`
      );
    }

    const isVtuPurchase =
      data?.productType === 'vtu' ||
      params.purchaseId.startsWith('vtu_pur_') ||
      String(data.purchase.id || '').startsWith('vtu_pur_');

    if (isVtuPurchase) {
      if (!res.ok && data.status !== 'failed') {
        throw new Error(data?.error || data?.message || 'Razorpay payment verification failed.');
      }
      return data;
    }

    const isGuest = String(data.purchase.userId || '').startsWith('guest_');
    if (!isGuest && data.status === 'failed') {
      try {
        if (await canQueryFirestoreWithAuth()) {
          await withTimeout(
            updateDoc(doc(db, 'purchases', data.purchase.id), {
              status: 'failed',
              failureReason: data.message || data.error || 'Razorpay payment failed',
              updatedAt: new Date().toISOString(),
            }),
            4000
          ).catch(() => {});
        }
      } catch {}
    } else if (!isGuest && data.status === 'successful' && !data.alreadyVerified) {
      const targetPurchase = data.purchase as PurchaseRecord;
      const uid = targetPurchase.userId;
      if (uid) {
        const notifId = `notif_${uid}_purchase_${targetPurchase.id}`;
        const existingLocal = this.getLocal<AppNotification[]>('notifications', []);
        if (!existingLocal.some((n) => n.id === notifId)) {
          const notif: AppNotification = {
            id: notifId,
            userId: uid,
            title: 'Digital Purchase Unlocked',
            message: `Your purchase for "${targetPurchase.productName}" (Order ${targetPurchase.orderId}) is verified. Access it anytime in My Purchases.`,
            type: 'purchase_unlocked',
            isRead: false,
            createdAt: new Date().toISOString(),
          };
          const updatedNotifs = [notif, ...existingLocal].slice(0, 50);
          this.setLocal('notifications', updatedNotifs);
          this.emit(`notifications_${uid}`, updatedNotifs.filter((n) => n.userId === uid));
          if (await canQueryFirestoreWithAuth()) {
            withTimeout(setDoc(safeDoc('notifications', notifId), cleanFirestoreData(notif)), 4000).catch(() => {});
          }
        }
      }
    }

    if (!res.ok && data.status !== 'failed') {
      throw new Error(data?.error || data?.message || 'Razorpay payment verification failed.');
    }

    this.emit('purchases_refresh', Date.now());
    this.emit('offers_refresh', Date.now());
    return data;
  }

  public async recordRazorpayFailure(
    purchaseId: string,
    failureReason: string,
    extra?: { orderId?: string }
  ): Promise<void> {
    try {
      const headers = auth?.currentUser
        ? await this.getAuthHeaders()
        : { 'Content-Type': 'application/json' };
      await fetch('/api/razorpay/fail', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          purchaseId,
          failureReason,
          orderId: extra?.orderId,
        }),
      });
    } catch {}
    if (purchaseId.startsWith('vtu_pur_')) {
      return;
    }
    try {
      if (!purchaseId.startsWith('pur_guest_') && (await canQueryFirestoreWithAuth())) {
        await withTimeout(
          updateDoc(doc(db, 'purchases', purchaseId), {
            status: 'failed',
            failureReason,
            updatedAt: new Date().toISOString(),
          }),
          4000
        ).catch(() => {});
      }
    } catch {}
    this.emit('purchases_refresh', Date.now());
  }

  public async adminUpdatePurchaseAccess(
    purchase: PurchaseRecord,
    action: 'grant' | 'revoke' | 'refund',
    reason?: string
  ): Promise<PurchaseRecord> {
    const headers = await this.getAuthHeaders();
    const res = await fetch(`/api/admin/purchases/${encodeURIComponent(purchase.id)}/access`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ action, reason }),
    });
    let updated: PurchaseRecord | null = null;
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      updated = data?.purchase || null;
    } else {
      const d = await res.json().catch(() => ({}));
      if (res.status === 403) throw new Error(d?.error || 'Unauthorized admin access');
    }

    const now = new Date().toISOString();
    const nextRecord: PurchaseRecord = updated || {
      ...purchase,
      status: action === 'grant' ? 'successful' : action === 'refund' ? 'refunded' : purchase.status,
      accessStatus: action === 'grant' ? 'granted' : 'revoked',
      revokedReason: action === 'grant' ? undefined : reason || 'Updated by admin',
      grantedByAdminId: action === 'grant' ? auth.currentUser?.uid : purchase.grantedByAdminId,
      grantedByAdminEmail: action === 'grant' ? auth.currentUser?.email || '' : purchase.grantedByAdminEmail,
      verifiedAt: action === 'grant' ? purchase.verifiedAt || now : purchase.verifiedAt,
      updatedAt: now,
    };

    if (await canQueryFirestoreWithAuth()) {
      await withTimeout(setDoc(doc(db, 'purchases', nextRecord.id), cleanFirestoreData(nextRecord)), 5000);
      await withTimeout(
        updateDoc(doc(db, 'users', nextRecord.userId), {
          hasPaidPackage: action === 'grant',
          ...(action === 'grant' ? { paidPackageAt: now } : {}),
          updatedAt: now,
        }),
        4000
      ).catch(() => {});
      const actorUid = auth.currentUser?.uid;
      if (actorUid) {
        const logId = `audit_pur_${Date.now()}`;
        await withTimeout(
          setDoc(
            doc(db, 'auditLogs', logId),
            cleanFirestoreData({
              id: logId,
              adminId: actorUid,
              adminEmail: auth.currentUser?.email || '',
              action: `ADMIN_PURCHASE_${action.toUpperCase()}`,
              targetType: 'PURCHASE',
              targetId: nextRecord.id,
              reason: reason || `${action} access for ${nextRecord.userEmail}`,
              timestamp: now,
            })
          ),
          4000
        ).catch(() => {});
      }
    }

    this.emit('purchases_refresh', Date.now());
    return nextRecord;
  }

  public async adminGrantDirectPurchase(params: {
    userId: string;
    userName: string;
    userEmail: string;
    product: PaidProduct;
    reason: string;
    amountPaid?: number;
  }): Promise<PurchaseRecord> {
    const headers = await this.getAuthHeaders();
    const res = await fetch('/api/admin/purchases/grant-direct', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        userId: params.userId,
        userName: params.userName,
        userEmail: params.userEmail,
        productId: params.product.id,
        reason: params.reason,
        amountPaid: params.amountPaid ?? 0,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.purchase) {
      throw new Error(data?.error || 'Could not grant access.');
    }
    const purchase = data.purchase as PurchaseRecord;

    if (await canQueryFirestoreWithAuth()) {
      await withTimeout(setDoc(doc(db, 'purchases', purchase.id), cleanFirestoreData(purchase)), 5000);
      await withTimeout(
        updateDoc(doc(db, 'users', params.userId), {
          hasPaidPackage: true,
          paidPackageAt: purchase.verifiedAt || purchase.createdAt,
          updatedAt: purchase.updatedAt,
        }),
        4000
      ).catch(() => {});
    }

    this.emit('purchases_refresh', Date.now());
    return purchase;
  }

  public computeMonetizationAnalytics(
    products: PaidProduct[],
    offers: OfferCoupon[],
    purchases: PurchaseRecord[]
  ): MonetizationAnalytics {
    return computeMonetizationAnalytics(products, offers, purchases);
  }

  public async retrieveStoreOrderAccess(params: {
    orderId: string;
    customerEmail: string;
  }): Promise<ProtectedPurchaseAccessPayload> {
    const res = await fetch('/api/store/orders/retrieve-access', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success) {
      throw new Error(data?.error || 'Unable to verify order reference and customer email.');
    }
    return data;
  }

  public async getProtectedPurchaseAccess(
    purchaseId: string
  ): Promise<ProtectedPurchaseAccessPayload> {
    const headers = await this.getAuthHeaders();
    const res = await fetch(`/api/store/purchases/${encodeURIComponent(purchaseId)}/access`, {
      headers,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success) {
      throw new Error(data?.error || 'Unable to verify digital content access.');
    }
    return data;
  }

  public async downloadProtectedPurchaseFile(
    purchaseId: string,
    fallbackFileName?: string
  ): Promise<string> {
    const headers = await this.getAuthHeaders();
    const res = await fetch(`/api/store/purchases/${encodeURIComponent(purchaseId)}/download`, {
      headers,
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData?.error || 'Download authorization failed.');
    }
    const disposition = res.headers.get('content-disposition') || '';
    const match = disposition.match(/filename="([^"]+)"/i);
    const resolvedFileName = match?.[1] || fallbackFileName || 'virintern-digital-edition';

    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    try {
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = resolvedFileName;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
    } finally {
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
    }
    return resolvedFileName;
  }

  public async getProductReviews(productId: string): Promise<{
    reviews: ProductReview[];
    ratingAverage?: number;
    reviewCount: number;
  }> {
    try {
      const res = await fetch(`/api/store/products/${encodeURIComponent(productId)}/reviews`);
      if (res.ok) {
        const data = await res.json();
        return {
          reviews: Array.isArray(data?.reviews) ? data.reviews : [],
          ratingAverage: typeof data?.ratingAverage === 'number' ? data.ratingAverage : undefined,
          reviewCount: Number(data?.reviewCount || 0),
        };
      }
    } catch {}
    return { reviews: [], ratingAverage: undefined, reviewCount: 0 };
  }

  public async submitProductReview(
    productId: string,
    payload: { rating: number; comment: string; userName?: string }
  ): Promise<{
    review: ProductReview;
    ratingAverage?: number;
    reviewCount: number;
  }> {
    const headers = await this.getAuthHeaders();
    const res = await fetch(`/api/store/products/${encodeURIComponent(productId)}/reviews`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.review) {
      throw new Error(data?.error || 'Unable to submit verified review.');
    }
    this.emit('paid_products_refresh', Date.now());
    return data;
  }

  // =========================================================================
  // DOMAIN-SPECIFIC OFFER LETTER & CERTIFICATE GENERATION SYSTEM
  // =========================================================================

  public async getDocumentTemplates(activeOnly = false): Promise<DocumentTemplate[]> {
    const fallbackSeed = seedDefaultDocumentTemplates(
      this.getLocal<DomainItem[]>('domains', DEFAULT_DOMAINS)
    );
    const local = this.getLocal<DocumentTemplate[]>('document_templates', fallbackSeed);

    try {
      const headers = await this.getAuthHeaders();
      const res = await fetchWithTimeout(
        `/api/document-templates${activeOnly ? '?activeOnly=true' : ''}`,
        { headers },
        4500
      );
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.templates) && data.templates.length > 0) {
          if (!activeOnly) {
            this.setLocal('document_templates', data.templates);
            this.emit('document_templates', data.templates);
          }
          return data.templates as DocumentTemplate[];
        }
      }
    } catch {
      // Fallback safely to local / Firestore cache
    }

    return activeOnly ? local.filter((t) => t.isActive !== false) : local;
  }

  public subscribeDocumentTemplates(
    callback: (templates: DocumentTemplate[]) => void
  ): () => void {
    const initial = this.getLocal<DocumentTemplate[]>(
      'document_templates',
      seedDefaultDocumentTemplates(this.getLocal<DomainItem[]>('domains', DEFAULT_DOMAINS))
    );
    callback(initial);

    let disposed = false;
    const unsubLocal = this.on('document_templates', (list) => {
      if (!disposed) callback(list);
    });

    this.getDocumentTemplates(false)
      .then((list) => {
        if (!disposed && list.length > 0) callback(list);
      })
      .catch(() => {});

    this.ensureLiveEvents();
    const unsubSse = this.on('document_templates_updated', () => {
      if (!disposed) {
        this.getDocumentTemplates(false)
          .then((list) => {
            if (!disposed && list.length > 0) callback(list);
          })
          .catch(() => {});
      }
    });

    return () => {
      disposed = true;
      unsubLocal();
      unsubSse();
    };
  }

  public async saveDocumentTemplate(
    tpl: Partial<DocumentTemplate>
  ): Promise<DocumentTemplate> {
    const headers = await this.getAuthHeaders();
    const res = await fetch('/api/document-templates', {
      method: 'POST',
      headers,
      body: JSON.stringify(tpl),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.template) {
      throw new Error(data?.error || 'Failed to save document template.');
    }

    const saved = data.template as DocumentTemplate;
    const current = this.getLocal<DocumentTemplate[]>(
      'document_templates',
      seedDefaultDocumentTemplates(DEFAULT_DOMAINS)
    );
    const idx = current.findIndex((t) => t.id === saved.id);
    if (idx >= 0) current[idx] = saved;
    else current.push(saved);
    this.setLocal('document_templates', current);
    this.emit('document_templates', current);

    try {
      await withTimeout(
        setDoc(doc(db, 'documentTemplates', saved.id), cleanFirestoreData(saved)),
        4000
      );
    } catch {
      // Server remains authoritative even if Spark rules/offline block
    }

    return saved;
  }

  public async toggleDocumentTemplateStatus(
    templateId: string,
    isActive: boolean
  ): Promise<DocumentTemplate> {
    const headers = await this.getAuthHeaders();
    const res = await fetch(
      `/api/document-templates/${encodeURIComponent(templateId)}/status`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ isActive }),
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.template) {
      throw new Error(data?.error || 'Failed to update template status.');
    }

    const updated = data.template as DocumentTemplate;
    const current = this.getLocal<DocumentTemplate[]>('document_templates', []);
    const idx = current.findIndex((t) => t.id === updated.id);
    if (idx >= 0) current[idx] = updated;
    else current.push(updated);
    this.setLocal('document_templates', current);
    this.emit('document_templates', current);

    try {
      await withTimeout(
        setDoc(doc(db, 'documentTemplates', updated.id), cleanFirestoreData(updated), { merge: true }),
        4000
      );
    } catch {}

    return updated;
  }

  public async seedDomainDocumentTemplates(
    domainId: string,
    domainName: string
  ): Promise<DocumentTemplate[]> {
    const localOffer = buildDefaultTemplateForDomain(
      { id: domainId, name: domainName },
      'offer_letter'
    );
    const localCert = buildDefaultTemplateForDomain(
      { id: domainId, name: domainName },
      'certificate'
    );

    const existingLocal = this.getLocal<DocumentTemplate[]>('document_templates', []);
    const updatedLocal = [...existingLocal];
    for (const def of [localOffer, localCert]) {
      if (!updatedLocal.some((t) => t.id === def.id)) {
        updatedLocal.push(def);
      }
    }
    this.setLocal('document_templates', updatedLocal);
    this.emit('document_templates', updatedLocal);

    try {
      const headers = await this.getAuthHeaders();
      const res = await fetch('/api/document-templates/seed-domain', {
        method: 'POST',
        headers,
        body: JSON.stringify({ domainId, domainName }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(data?.templates)) {
        const synced = [...updatedLocal];
        for (const tpl of data.templates as DocumentTemplate[]) {
          const idx = synced.findIndex((t) => t.id === tpl.id);
          if (idx >= 0) synced[idx] = tpl;
          else synced.push(tpl);
          setDoc(doc(db, 'documentTemplates', tpl.id), cleanFirestoreData(tpl)).catch(() => {});
        }
        this.setLocal('document_templates', synced);
        this.emit('document_templates', synced);
        return data.templates;
      }
    } catch {}

    return [localOffer, localCert];
  }

  public async ensureOfferLetterForInternship(
    user: UserProfile,
    internship: InternshipRecord
  ): Promise<IssuedDocumentRecord> {
    const requestKey = `${user.uid}_${internship.domainId}`;
    const existingFlight = this.inFlightOfferRequests.get(requestKey);
    if (existingFlight) {
      return existingFlight;
    }

    const promise = (async () => {
      const localDocs = this.getLocal<IssuedDocumentRecord[]>(`issued_docs_${user.uid}`, []);
      const existingLocal = localDocs.find(
        (d) =>
          d.userId === user.uid &&
          (d.domainId === internship.domainId || isSameDomain(d.domainId, internship.domainId)) &&
          d.documentType === 'offer_letter' &&
          d.status === 'valid'
      );

      let chosenDoc: IssuedDocumentRecord | null = null;

      try {
        const headers = await this.getAuthHeaders();
        const res = await fetchWithTimeout(
          '/api/documents/offer-letter/generate',
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              userId: user.uid,
              studentName: user.name,
              domainId: internship.domainId,
              domainName: internship.domainName,
              internshipId: internship.id || `${user.uid}_${internship.domainId}`,
              startDate: internship.startDate,
              endDate: internship.endDate,
            }),
          },
          5500
        );
        if (res.ok) {
          const data = await res.json();
          if (data?.document) {
            chosenDoc = data.document as IssuedDocumentRecord;
          }
        }
      } catch {}

      if (!chosenDoc) {
        const firestoreExisting = await this.findExistingUserIssuedDocsInFirestore(
          user.uid,
          internship.domainId
        );
        chosenDoc =
          firestoreExisting.find(
            (d) => d.documentType === 'offer_letter' && d.status === 'valid'
          ) || null;
      }

      if (!chosenDoc && existingLocal) {
        chosenDoc = existingLocal;
      }

      if (!chosenDoc) {
        const templates = await this.getDocumentTemplates(true);
        const tpl = resolveTemplateForDomain(
          templates,
          internship.domainId,
          internship.domainName,
          'offer_letter'
        );
        const nowIso = new Date().toISOString();
        const docId = generateUniqueDocumentId('offer_letter', tpl.theme.codePrefix);
        const startReadable = new Date(internship.startDate).toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        });
        const endReadable = new Date(internship.endDate).toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        });

        chosenDoc = {
          id: docId,
          documentId: docId,
          documentType: 'offer_letter',
          userId: user.uid,
          studentName: user.name || 'Student Intern',
          studentIdentifier: buildPrivacySafeStudentIdentifier(user.uid),
          internshipId: internship.id || `${user.uid}_${internship.domainId}`,
          domainId: internship.domainId,
          domainName: internship.domainName,
          roleTitle: tpl.roleTitle,
          templateId: tpl.id,
          templateVersion: tpl.version,
          templateSnapshot: {
            templateId: tpl.id,
            templateVersion: tpl.version,
            roleTitle: tpl.roleTitle,
            headline: tpl.headline,
            subheadline: tpl.subheadline,
            introText: tpl.introText,
            bodyText: tpl.bodyText,
            termsOrCitation: tpl.termsOrCitation,
            termsList: [...tpl.termsList],
            signatoryName: tpl.signatoryName,
            signatoryTitle: tpl.signatoryTitle,
            signatoryDepartment: tpl.signatoryDepartment,
            theme: { ...tpl.theme },
          },
          issueDate: startReadable,
          startDate: startReadable,
          endDate: endReadable,
          durationLabel: '30 Days (1 Month)',
          status: 'valid',
          verificationUrl: `/?verify=${encodeURIComponent(docId)}`,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
      }

      this.cacheIssuedDocumentLocally(user.uid, chosenDoc);
      await this.persistIssuedDocumentToFirestore(chosenDoc);
      return chosenDoc;
    })();

    this.inFlightOfferRequests.set(requestKey, promise);
    try {
      return await promise;
    } finally {
      this.inFlightOfferRequests.delete(requestKey);
    }
  }

  public async getUserIssuedDocuments(userId: string): Promise<IssuedDocumentRecord[]> {
    const merged = new Map<string, IssuedDocumentRecord>();
    const templates = await this.getDocumentTemplates().catch(() => []);
    const local = this.getLocal<IssuedDocumentRecord[]>(`issued_docs_${userId}`, []);
    for (const item of local) {
      if (item?.documentId) merged.set(item.documentId, item);
    }

    try {
      const headers = await this.getAuthHeaders();
      if (headers.Authorization) {
        const res = await fetchWithTimeout('/api/documents/my', { headers }, 4500);
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data?.documents)) {
            for (const item of data.documents as IssuedDocumentRecord[]) {
              if (item?.documentId) merged.set(item.documentId, item);
            }
          }
        }
      }
    } catch {}

    const authReady = await canQueryFirestoreWithAuth();
    if (authReady && auth?.currentUser) {
      const currentUid = auth.currentUser.uid;
      const isAdminUser =
        this.verifiedAdminUids.has(currentUid) ||
        isAuthorizedAdmin(currentUid, auth.currentUser.email, Boolean(auth.currentUser.emailVerified));
      if (currentUid === userId || isAdminUser) {
        try {
          const q = query(collection(db, 'issuedDocuments'), where('userId', '==', userId));
          const snap = await withTimeout(getDocs(q), 5000);
          snap.forEach((docSnap) => {
            const norm = normalizeLegacyDocumentToIssuedRecord(
              docSnap.data() as Record<string, any>,
              templates,
              docSnap.id
            );
            if (norm) merged.set(norm.documentId, norm);
          });
        } catch {}

        try {
          const qCert = query(collection(db, 'certificates'), where('userId', '==', userId));
          const snapCert = await withTimeout(getDocs(qCert), 5000);
          snapCert.forEach((docSnap) => {
            const norm = normalizeLegacyDocumentToIssuedRecord(
              docSnap.data() as Record<string, any>,
              templates,
              docSnap.id
            );
            if (norm && !merged.has(norm.documentId)) {
              merged.set(norm.documentId, norm);
            }
          });
        } catch {}
      }
    }

    const list = Array.from(merged.values()).sort(
      (a, b) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || '')
    );
    this.setLocal(`issued_docs_${userId}`, list);
    this.backfillIssuedDocumentsToFirestore(list).catch(() => {});
    return list;
  }

  public async getAllIssuedDocumentsAdmin(): Promise<IssuedDocumentRecord[]> {
    const merged = new Map<string, IssuedDocumentRecord>();
    const templates = await this.getDocumentTemplates().catch(() => []);
    let backendError: string | null = null;

    try {
      const headers = await this.getAuthHeaders();
      const res = await fetch('/api/documents/admin', { headers });
      const data = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(data?.documents)) {
        for (const item of data.documents as IssuedDocumentRecord[]) {
          if (item?.documentId) merged.set(item.documentId, item);
        }
      } else {
        backendError = data?.error || 'Unable to load issued documents registry.';
      }
    } catch (err: any) {
      backendError = err?.message || 'Unable to load issued documents registry.';
    }

    const authReady = await canQueryFirestoreWithAuth();
    if (authReady && auth?.currentUser) {
      try {
        const snap = await withTimeout(getDocs(collection(db, 'issuedDocuments')), 6000);
        snap.forEach((docSnap) => {
          const norm = normalizeLegacyDocumentToIssuedRecord(
            docSnap.data() as Record<string, any>,
            templates,
            docSnap.id
          );
          if (norm) merged.set(norm.documentId, norm);
        });
      } catch {}

      try {
        const snapCert = await withTimeout(getDocs(collection(db, 'certificates')), 6000);
        snapCert.forEach((docSnap) => {
          const norm = normalizeLegacyDocumentToIssuedRecord(
            docSnap.data() as Record<string, any>,
            templates,
            docSnap.id
          );
          if (norm && !merged.has(norm.documentId)) {
            merged.set(norm.documentId, norm);
          }
        });
      } catch {}
    }

    if (merged.size === 0 && backendError) {
      throw new Error(backendError);
    }

    const list = Array.from(merged.values()).sort(
      (a, b) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || '')
    );
    this.backfillIssuedDocumentsToFirestore(list).catch(() => {});
    return list;
  }

  public async revokeIssuedDocument(
    documentId: string,
    reason: string
  ): Promise<IssuedDocumentRecord> {
    const cleanId = normalizeVerificationId(documentId);
    const cleanReason = String(reason || '').trim() || 'Revoked by administrator';
    const headers = await this.getAuthHeaders();
    const res = await fetch(`/api/documents/${encodeURIComponent(cleanId)}/revoke`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ reason: cleanReason }),
    });
    const data = await res.json().catch(() => ({}));

    let updated: IssuedDocumentRecord | null =
      res.ok && data?.document ? (data.document as IssuedDocumentRecord) : null;

    if (!updated) {
      const authReady = await canQueryFirestoreWithAuth();
      if (authReady && auth?.currentUser) {
        const templates = await this.getDocumentTemplates().catch(() => []);
        const issuedRef = safeDoc('issuedDocuments', cleanId);
        if (issuedRef) {
          const snap = await withTimeout(getDoc(issuedRef), 4500);
          if (snap.exists()) {
            const norm = normalizeLegacyDocumentToIssuedRecord(
              snap.data() as Record<string, any>,
              templates,
              snap.id
            );
            if (norm) {
              updated = {
                ...norm,
                status: 'revoked',
                revokedReason: cleanReason,
                revokedAt: new Date().toISOString(),
                revokedBy: auth.currentUser.email || auth.currentUser.uid,
                updatedAt: new Date().toISOString(),
              };
            }
          }
        }
      }
    }

    if (!updated) {
      throw new Error(data?.error || 'Failed to revoke document.');
    }

    this.cacheIssuedDocumentLocally(updated.userId, updated);
    await this.persistIssuedDocumentToFirestore(updated, {
      alsoWriteCertificate:
        updated.documentType === 'certificate' ||
        updated.documentType === 'appreciation_certificate',
      allowAdminOverwrite: true,
    });
    return updated;
  }

  public async reissueIssuedDocument(
    documentId: string,
    reason?: string
  ): Promise<IssuedDocumentRecord> {
    const cleanId = normalizeVerificationId(documentId);
    const headers = await this.getAuthHeaders();
    const res = await fetch(`/api/documents/${encodeURIComponent(cleanId)}/reissue`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ reason }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.document) {
      throw new Error(data?.error || 'Failed to reissue document.');
    }
    const reissued = data.document as IssuedDocumentRecord;
    const prevDoc = (data?.previousDocument || null) as IssuedDocumentRecord | null;

    if (prevDoc) {
      this.cacheIssuedDocumentLocally(prevDoc.userId, prevDoc);
      await this.persistIssuedDocumentToFirestore(prevDoc, {
        alsoWriteCertificate:
          prevDoc.documentType === 'certificate' ||
          prevDoc.documentType === 'appreciation_certificate',
        allowAdminOverwrite: true,
      });
    }

    this.cacheIssuedDocumentLocally(reissued.userId, reissued);
    await this.persistIssuedDocumentToFirestore(reissued, {
      alsoWriteCertificate:
        reissued.documentType === 'certificate' ||
        reissued.documentType === 'appreciation_certificate',
      allowAdminOverwrite: true,
    });
    return reissued;
  }

  public async verifyPublicDocument(
    documentId: string
  ): Promise<PublicVerifiedDocument | null> {
    const candidates = buildVerificationIdCandidates(documentId);
    if (candidates.length === 0) return null;

    const results: PublicVerifiedDocument[] = [];
    const templates = await this.getDocumentTemplates().catch(() => []);

    // 1) Backend API verification (checks server memory + disk + Firestore REST publicVerifications/issuedDocuments)
    for (const candidate of candidates) {
      try {
        const res = await fetchWithTimeout(
          `/api/documents/verify/${encodeURIComponent(candidate)}`,
          {},
          5000
        );
        if (res.ok) {
          const data = await res.json();
          if (data?.verified) {
            results.push(data.verified as PublicVerifiedDocument);
            break;
          }
        }
      } catch {}
    }

    // 2) Direct Cloud Firestore lookup on zero-PII publicVerifications collection (works unauthenticated)
    for (const candidate of candidates) {
      try {
        const pubRef = safeDoc('publicVerifications', candidate);
        if (pubRef) {
          const snap = await withTimeout(getDocFromServer(pubRef).catch(() => getDoc(pubRef)), 5000);
          if (snap.exists()) {
            const raw = snap.data() as Record<string, any>;
            const status: 'valid' | 'revoked' =
              String(raw.status || '').toLowerCase() === 'revoked' ? 'revoked' : 'valid';
            const docType =
              raw.documentType === 'offer_letter' ||
              raw.documentType === 'appreciation_certificate'
                ? raw.documentType
                : 'certificate';
            results.push({
              documentId: String(raw.documentId || snap.id),
              documentType: docType,
              documentTypeLabel:
                String(raw.documentTypeLabel || '') ||
                (docType === 'offer_letter'
                  ? 'Official Internship Offer Letter'
                  : docType === 'appreciation_certificate'
                  ? 'Certificate of Appreciation'
                  : 'Certificate of Internship Completion'),
              studentName: String(raw.studentName || 'Student Intern'),
              studentIdentifier: String(raw.studentIdentifier || 'VI-INT'),
              domainId: String(raw.domainId || 'web-dev'),
              domainName: String(raw.domainName || 'Virtual Internship'),
              roleTitle: String(raw.roleTitle || 'Virtual Intern'),
              issueDate: String(raw.issueDate || 'Issued'),
              ...(raw.startDate ? { startDate: String(raw.startDate) } : {}),
              ...(raw.endDate ? { endDate: String(raw.endDate) } : {}),
              ...(raw.completionDate ? { completionDate: String(raw.completionDate) } : {}),
              durationLabel: String(raw.durationLabel || '30 Days (1 Month)'),
              ...(raw.grade ? { grade: String(raw.grade) } : {}),
              issuingOrganization: String(raw.issuingOrganization || 'VirIntern'),
              status,
              ...(status === 'revoked'
                ? { revokedReason: String(raw.revokedReason || 'Revoked by administrator') }
                : {}),
              templateVersion: Number(raw.templateVersion || 1),
              authenticityVerified: status === 'valid',
              ...(raw.theme && typeof raw.theme === 'object' ? { theme: raw.theme } : {}),
            });
            break;
          }
        }
      } catch {}
    }

    // 3) Authenticated Firestore lookup on issuedDocuments & certificates (covers legacy or un-backfilled records)
    const authReady = await canQueryFirestoreWithAuth();
    if (authReady && auth?.currentUser) {
      for (const candidate of candidates) {
        try {
          const issuedRef = safeDoc('issuedDocuments', candidate);
          if (issuedRef) {
            const snap = await withTimeout(
              getDocFromServer(issuedRef).catch(() => getDoc(issuedRef)),
              4500
            );
            if (snap.exists()) {
              const norm = normalizeLegacyDocumentToIssuedRecord(
                snap.data() as Record<string, any>,
                templates,
                snap.id
              );
              if (norm) {
                results.push(toPublicVerifiedDocument(norm));
                break;
              }
            }
          }
        } catch {}
        try {
          const certRef = safeDoc('certificates', candidate);
          if (certRef) {
            const snap = await withTimeout(
              getDocFromServer(certRef).catch(() => getDoc(certRef)),
              4500
            );
            if (snap.exists()) {
              const norm = normalizeLegacyDocumentToIssuedRecord(
                snap.data() as Record<string, any>,
                templates,
                snap.id
              );
              if (norm) {
                results.push(toPublicVerifiedDocument(norm));
                break;
              }
            }
          }
        } catch {}
      }
    }

    // 4) Legacy / backend certificate endpoint fallback
    if (results.length === 0) {
      const legacy = await this.getCertificate(candidates[0]);
      if (legacy) {
        const norm = normalizeLegacyDocumentToIssuedRecord(
          legacy as unknown as Record<string, any>,
          templates,
          legacy.certificateId
        );
        if (norm) {
          results.push(toPublicVerifiedDocument(norm));
        }
      }
    }

    if (results.length === 0) return null;

    // Security invariant: revocation in ANY authoritative source takes strict precedence
    const revokedMatch = results.find((r) => r.status === 'revoked');
    if (revokedMatch) {
      return {
        ...revokedMatch,
        status: 'revoked',
        authenticityVerified: false,
        issuingOrganization: revokedMatch.issuingOrganization || 'VirIntern',
      };
    }

    const first = results[0];
    return {
      ...first,
      issuingOrganization: first.issuingOrganization || 'VirIntern',
    };
  }
}

export const dataService = new DataService();
