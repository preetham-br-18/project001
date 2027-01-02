export type UserRole = 'student' | 'company' | 'admin';

export interface UserProfile {
  uid: string;
  name: string;
  email: string;
  photoURL?: string;
  role: UserRole;
  selectedDomain?: string;
  referralCode: string;
  referredBy?: string;
  internshipStatus: 'none' | 'agreement_pending' | 'active' | 'completed';
  internshipStartDate?: string;
  internshipEndDate?: string;
  progress: number;
  agreementAccepted?: boolean;
  agreementAcceptedAt?: string;
  agreementVersion?: string;
  hasPaidPackage?: boolean;
  paidPackageAt?: string;
  careerKitUnlocked?: boolean;
  careerKitUnlockedAt?: string;
  careerKitPopupSeen?: boolean;
  careerKitPopupSeenAt?: string;
  isSuspended?: boolean;
  // Student talent profile fields
  skills?: string[];
  bio?: string;
  resumeUrl?: string;
  githubProfileUrl?: string;
  linkedinProfileUrl?: string;
  consentShareProfile?: boolean;
  consentShareResume?: boolean;
  // Company association if role is company
  companyId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DomainItem {
  id: string;
  name: string;
  slug: string;
  description: string;
  icon: string;
  color: string;
  isActive: boolean;
  durationDays: number;
  tags?: string[];
  learningObjectives?: string[];
  prerequisites?: string[];
  assessmentRubric?: string;
  createdAt: string;
}

export type TaskDifficulty = 'Beginner' | 'Intermediate' | 'Advanced' | 'Easy' | 'Hard' | 'Expert';
export type DifficultyLevel = 'Easy' | 'Intermediate' | 'Hard' | 'Advanced' | 'Expert';
export type ProgressionLevel = 'Level 1 - Easy' | 'Level 2 - Intermediate' | 'Level 3 - Hard' | 'Level 4 - Capstone';
export type AllowedSubmissionType = 'text' | 'github' | 'project_url' | 'pdf' | 'image' | 'file';

export interface RubricCriterion {
  criterionId?: string;
  criterion: string;
  maxMarks: number;
  awardedMarks?: number;
  feedback?: string;
  description?: string;
  expectedEvidence?: string;
  scoringGuidelines?: string;
  evidenceStatus?: 'verified' | 'partial' | 'missing' | 'unable_to_verify';
  requiresManualReview?: boolean;
}

export interface ProjectTask {
  id: string;
  taskId?: string; // Standard alias for id
  domainId: string;
  domain?: string; // Standard alias for domainId
  taskNumber: 1 | 2 | 3 | 4 | 5;
  title: string;
  objective: string;
  description: string;
  difficulty: TaskDifficulty;
  level?: DifficultyLevel;
  progressionLevel?: ProgressionLevel;
  requirements?: string[];
  learningObjectives?: string[];
  prerequisites?: string[];
  requiredTools?: string[];
  instructions: string[];
  expectedOutput: string;
  submissionType: 'github_and_demo' | 'github_only' | 'document_or_link' | 'all';
  allowedSubmissionTypes?: AllowedSubmissionType[];
  evaluationRubric?: Record<string, number>;
  passingScore?: number; // e.g. 70
  maximumAttempts?: number; // e.g. 3
  verificationRequirement?: string;
  offerLetterTemplateUrl?: string;
  offerLetterTemplateName?: string;
  offerLetterInstructions?: string;
  offerLetterRequired?: boolean;
  rubric?: string;
  rubricCriteria?: RubricCriterion[];
  estimatedDuration?: string;
  tags?: string[];
  version?: string;
  resources: { title: string; url: string }[];
  isActive: boolean;
  status?: 'draft' | 'approved' | 'published' | 'archived';
  createdAt: string;
  updatedAt?: string;
}

export type SubmissionStatus =
  | 'pending_review'
  | 'evaluated'
  | 'passed'
  | 'revision_required'
  | 'submitted'
  | 'under_review'
  | 'approved'
  | 'rejected'
  | 'draft';

export interface RequirementEvaluationResult {
  requirement: string;
  status: 'verified' | 'unmet' | 'unable_to_verify' | 'passed' | 'failed';
  feedback?: string;
  evidence?: string;
}

export interface TaskEvaluationRecord {
  evaluationId: string;
  submissionId: string;
  userId: string;
  userEmail?: string;
  userName?: string;
  taskId: string;
  taskTitle?: string;
  taskNumber?: number;
  domainId?: string;
  domainName?: string;
  difficulty?: TaskDifficulty;
  totalScore: number;
  criteriaScores: Record<string, number>;
  requirementResults: RequirementEvaluationResult[];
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
  earnedPoints?: number;
  adminOverride?: {
    adminId: string;
    adminEmail?: string;
    previousScore: number;
    newScore: number;
    reason: string;
    overriddenAt: string;
  };
}

export interface LeaderboardRecord {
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
}

export interface GeminiTaskEvaluation {
  score: number;
  grade: string;
  summary: string;
  strengths: string[];
  recommendations: string[];
  breakdown: {
    codeArchitecture: number;
    deliverableCompleteness: number;
    practicalImplementation: number;
    documentationAndReadiness: number;
  };
  criteriaScores?: Record<string, number>;
  requirementResults?: RequirementEvaluationResult[];
  detectedIssues?: string[];
  improvementSuggestions?: string[];
  confidence?: number;
  status?: 'passed' | 'revision_required';
  mentorVerdict?: string;
  evaluatedAt: string;
}

export interface DomainLeaderboardEntry {
  rank: number;
  userId: string;
  userName: string;
  userEmail?: string;
  userPhoto?: string;
  domainId: string;
  domainName: string;
  totalScore: number;
  completedTasksCount: number;
  averageScore: number;
  bestTaskScore: number;
  levelBadge: string;
  statusText: string;
  isCurrentUser?: boolean;
  lastActive: string;
}

export interface TaskSubmission {
  id: string;
  submissionId?: string; // Standard alias for id
  assignmentId?: string;
  userId: string;
  userEmail: string;
  userName: string;
  domainId: string;
  domainName: string;
  taskId?: string; // Standard alias for projectId
  taskNumber: number;
  projectId: string;
  projectTitle: string;
  level?: DifficultyLevel;
  progressionLevel?: ProgressionLevel;
  version?: number;
  attemptNumber?: number;
  submissionType?: string;
  content?: string; // Text answers / explanations
  githubUrl?: string; // Standard alias for repositoryURL
  projectUrl?: string; // Standard alias for demoURL
  fileUrls?: string[]; // Attached PDFs, images, files
  evaluationId?: string;
  isSuspicious?: boolean;
  suspiciousReason?: string;
  repositoryURL?: string;
  driveURL?: string;
  pdfUrl?: string;
  imageUrl?: string;
  demoURL?: string;
  textResponse?: string;
  codeSnippet?: string;
  fileName?: string;
  fileDataUri?: string;
  fileType?: string;
  notes?: string;
  // Domain-specific smart submission fields
  studentId?: string;
  mandatoryFields?: string[];
  optionalFields?: string[];
  submittedLinks?: Record<string, string>;
  uploadedFiles?: Array<{
    fileId: string;
    fieldKey: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    downloadUrl: string;
    uploadedAt: string;
  }>;
  submissionStatus?: SubmissionStatus;
  evaluationStatus?: 'not_evaluated' | 'under_review' | 'approved' | 'rejected' | 'revision_required';
  // Task 1 special verification & offer letter fields
  task1VerificationType?: 'letter' | 'social' | 'offer_letter';
  offerLetterUrl?: string;
  offerLetterFileName?: string;
  offerLetterFileUrl?: string;
  offerLetterVerified?: boolean;
  offerLetterDataUri?: string;
  letterFileUrl?: string;
  socialProofUrl?: string;
  socialShareVerified?: boolean;
  linkedinVerified?: boolean;
  linkedinProofUrl?: string;
  youtubeChannelChecked?: boolean;
  youtubeProofText?: string;
  youtubeSubscribeProof?: string;
  youtubeSubscribedVerified?: boolean;
  youtubeScreenshotUrl?: string; // Base64 data URI or image link of YT subscribe screenshot
  youtubeScreenshotFileName?: string;
  isManuallyVerified?: boolean;
  verifiedByAdminName?: string;
  verifiedByAdminId?: string;
  status: SubmissionStatus;
  rubricScore?: number; // 0 to 100 normalized score, passing >= 70
  marksAwarded?: number;
  maxMarks?: number;
  percentage?: number;
  isPublished?: boolean;
  publishedAt?: string;
  evaluationSource?: 'manual' | 'legacy_ai' | 'none';
  evaluatorId?: string;
  evaluatorName?: string;
  evaluatorEmail?: string;
  rubricFeedback?: string;
  rubricEvaluations?: RubricCriterion[];
  geminiEvaluation?: GeminiTaskEvaluation;
  aiFeedback?: string;
  adminFeedback?: string;
  revisionInstructions?: string;
  privateAdminNotes?: string; // Admin-only, never exposed to students
  draftMarks?: number;
  draftMaxMarks?: number;
  draftPercentage?: number;
  draftFeedback?: string;
  draftRevisionInstructions?: string;
  draftDecision?: SubmissionStatus;
  draftUpdatedAt?: string;
  draftUpdatedBy?: string;
  evaluationHistory?: Array<{
    id: string;
    evaluatorId: string;
    evaluatorName: string;
    evaluatorEmail?: string;
    action: string;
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
  }>;
  decisionReason?: string;
  submittedAt: string;
  deadlineAt?: string;
  wasLateSubmission?: boolean;
  updatedAt?: string;
  reviewedAt?: string;
  reviewedBy?: string;
}

export interface TaskAssignment {
  id: string;
  studentId: string;
  studentName: string;
  studentEmail: string;
  domainId: string;
  domainName: string;
  taskId: string;
  taskTitle: string;
  taskNumber: number;
  level?: DifficultyLevel;
  progressionLevel?: ProgressionLevel;
  assignedAt: string;
  dueAt?: string;
  assignmentSource: 'random_engine' | 'manual_admin';
  reassignmentReason?: string;
  status: 'assigned' | 'submitted' | 'approved' | 'revision_required' | 'rejected';
}

export interface LevelProgress {
  level: DifficultyLevel;
  requiredTasks: number;
  approvedTasks: number;
  status: 'locked' | 'in_progress' | 'completed';
  completedAt?: string;
}

export interface SystemSettings {
  tasksPerLevel: {
    Easy: number;
    Intermediate: number;
    Hard: number;
    Advanced: number;
  };
  passingScore: number;
  crossStudentBalancing: boolean;
  msmeEnabled?: boolean;
  msmeRegistrationNumber?: string;
  msmeEnterpriseType?: string;
}

export interface AuditLog {
  id: string;
  actorId: string;
  actorEmail?: string;
  action: string;
  targetType: 'assignment' | 'task' | 'domain' | 'submission' | 'certificate' | 'user' | 'product' | 'offer' | 'purchase' | 'opportunity' | 'application' | 'document' | 'template' | 'TASK' | 'USER' | 'DOMAIN' | 'SUBMISSION' | 'CERTIFICATE' | 'PRICING' | 'OFFER' | 'PURCHASE' | 'OPPORTUNITY' | 'APPLICATION' | 'DOCUMENT' | 'TEMPLATE';
  targetId: string;
  reason?: string;
  metadata?: Record<string, any>;
  timestamp: string;
}

export interface CapstoneProjectRecord {
  id: string;
  enrollmentId?: string;
  studentId: string;
  studentName: string;
  studentEmail: string;
  domainId: string;
  domainName: string;
  taskId: string;
  proposal?: string;
  repositoryUrl?: string;
  demoUrl?: string;
  driveUrl?: string;
  documentationUrl?: string;
  videoDemoUrl?: string;
  deliverablesSummary?: string;
  rubricScore?: number;
  status: 'pending' | 'under_review' | 'approved' | 'revision_required' | 'rejected';
  adminFeedback?: string;
  submittedAt: string;
  reviewedAt?: string;
  reviewedBy?: string;
}

export interface EAgreementRecord {
  id: string;
  userId: string;
  userName: string;
  userEmail: string;
  agreementVersion: string;
  agreementAccepted: boolean;
  acceptedAt: string;
  ipAddress?: string;
  termsSummary: string;
}

export interface InternshipRecord {
  id: string;
  userId: string;
  domainId: string;
  domainName: string;
  domainSlug?: string;
  startDate: string;
  endDate: string;
  status: 'active' | 'completed';
  progress: number; // 0 to 100
  currentTask: number; // 1 to 5
  currentLevel?: DifficultyLevel;
  levelProgress?: {
    Easy: LevelProgress;
    Intermediate: LevelProgress;
    Hard: LevelProgress;
    Advanced: LevelProgress;
  };
  task1ProjectCompleted?: boolean;
  task1VerificationCompleted?: boolean;
  completedTasks: number[];
  capstoneSubmitted?: boolean;
  capstoneApproved?: boolean;
  capstoneId?: string;
  certificateEligible?: boolean;
  taskAssignedAt?: Record<string, string>;
  taskDueAt?: Record<string, string>;
  taskApprovedAt?: Record<string, string>;
  careerKitUnlocked?: boolean;
  careerKitUnlockedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PackageBenefit {
  id: string;
  title: string;
  description: string;
  icon?: string; // e.g. "Award", "FileText", "BookOpen", "ShieldCheck", "Star", "Download", "Briefcase", "Linkedin", "CheckCircle"
  imageUrl?: string; // Optional image URL or base64 data URI
  fileUrl?: string; // Uploaded PDF, PNG, JPG, DOCX file (base64 data URI or downloadable URL)
  fileName?: string; // Original uploaded file name (e.g. "guidelines.pdf")
  fileType?: string; // MIME type or extension
  resourceLink?: string; // Downloadable / external resource link
  isActive: boolean;
  order: number;
  createdAt: string;
  updatedAt: string;
}

export interface PackageConfig {
  id: string;
  title: string;
  price: number; // default 99
  originalPrice: number;
  currency: string;
  description: string;
  features?: string[];
  isActive: boolean;
  updatedAt: string;
}

export interface CertificateRecord {
  certificateId: string; // e.g. VI-2026-WD-104928 or VI-CERT-2026-WEB-104928
  userId: string;
  studentName: string;
  domainId?: string;
  internshipDomain: string;
  internshipTitle: string;
  startDate: string;
  completionDate: string;
  issueDate: string;
  type: 'Completion' | 'Appreciation';
  grade?: string;
  status: 'valid' | 'revoked';
  templateId?: string;
  templateVersion?: number;
  documentId?: string;
}

export interface ReferralRecord {
  id: string;
  referrerUid: string;
  referrerCode: string;
  referredUid: string;
  referredEmail: string;
  referredName: string;
  status: 'signed_up' | 'purchased';
  rewardAmount: number; // e.g. 10% of 99 = 9.9
  rewardPaid: boolean;
  createdAt: string;
  paidAt?: string;
}

export type NotificationType =
  | 'task_unlocked'
  | 'submission_received'
  | 'submission_approved'
  | 'submission_rejected'
  | 'deadline'
  | 'completed'
  | 'reward'
  | 'internship_started'
  | 'application_submitted'
  | 'application_status_updated'
  | 'new_application'
  | 'shortlisted'
  | 'company_verification_updated'
  | 'opportunity_moderated'
  | 'admin_company_pending'
  | 'admin_opportunity_pending'
  | 'admin_submission_pending'
  | 'purchase_unlocked';

export interface AppNotification {
  id: string;
  userId: string;
  title: string;
  message: string;
  type: NotificationType | string;
  isRead: boolean;
  readAt?: string;
  isDismissed?: boolean;
  dismissedAt?: string;
  recipientRole?: UserRole;
  eventKey?: string;
  actorId?: string;
  companyId?: string;
  opportunityId?: string;
  applicationId?: string;
  shortlistId?: string;
  createdAt: string;
  updatedAt?: string;
  link?: string;
}

export interface InterviewQuestionItem {
  id: string;
  category: 'HR' | 'Technical' | 'Programming' | 'AI/ML' | 'Web Development' | 'DBMS' | 'Operating Systems' | 'Networking' | 'Aptitude' | 'Data Structures' | 'ECE & Embedded' | string;
  difficulty: 'Easy' | 'Medium' | 'Hard';
  question: string;
  answer: string;
  explanation?: string;
  sampleCode?: string;
}

export interface EmailLog {
  id: string;
  to: string;
  subject: string;
  preview: string;
  sentAt: string;
  type: 'welcome' | 'internship_started' | 'task_unlocked' | 'submission_received' | 'approved' | 'rejected' | 'completion' | 'package_ready';
}

export interface AuditLogRecord {
  id: string;
  adminId: string;
  adminEmail?: string;
  action: string;
  targetType: 'SUBMISSION' | 'EVALUATION' | 'LEADERBOARD' | 'USER' | 'TASK' | 'PRICING' | 'OFFER' | 'PURCHASE' | 'OPPORTUNITY' | 'APPLICATION' | 'DOCUMENT' | 'TEMPLATE';
  targetId: string;
  previousScore?: number;
  newScore?: number;
  reason?: string;
  metadata?: Record<string, any>;
  timestamp: string;
}

export interface TaskEvaluationConfig {
  taskId: string;
  domain: string;
  title: string;
  description: string;
  difficulty: TaskDifficulty;
  requirements: string[];
  expectedOutput: string;
  allowedSubmissionTypes: AllowedSubmissionType[];
  evaluationRubric: {
    functionality: number;
    requirements: number;
    quality: number;
    documentation: number;
    errorHandling: number;
    originality: number;
  };
  passingScore: number;
  maximumAttempts: number;
}

export interface StudentSubmission {
  submissionId: string;
  userId: string;
  taskId: string;
  submittedAt: string;
  submissionType: string;
  content: string;
  githubUrl?: string;
  projectUrl?: string;
  fileUrls?: string[];
  attemptNumber: number;
  status: 'pending_review' | 'evaluated' | 'passed' | 'revision_required' | 'rejected';
}

export type CompanyVerificationStatus = 'pending' | 'pending_verification' | 'approved' | 'rejected' | 'suspended';

export interface CompanyProfile {
  id: string; // companyId / uid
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
  verificationStatus: CompanyVerificationStatus;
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

export type ShortlistStatus = 'shortlisted' | 'under_review' | 'contacted' | 'rejected';

export type ShortlistSource = 'leaderboard' | 'talent_discovery' | 'application';

export interface ShortlistRecord {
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
  source?: ShortlistSource;
  shortlistedByUid?: string;
  shortlistedByName?: string;
  status: ShortlistStatus;
  privateNotes?: string;
  createdAt: string;
  updatedAt: string;
}

export type OpportunityApprovalStatus = 'pending' | 'approved' | 'rejected' | 'suspended';

export type OpportunityEmploymentType =
  | 'Internship'
  | 'Full-time'
  | 'Part-time'
  | 'Contract'
  | 'Internship-to-Hire';

export type OpportunityApplicationMethod = 'internal' | 'external' | 'both';

export interface RecruitmentOpportunity {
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
  employmentType?: OpportunityEmploymentType;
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
  applicationMethod?: OpportunityApplicationMethod;
  externalApplicationUrl?: string;
  deadline: string;
  approvalStatus: OpportunityApprovalStatus;
  isActive?: boolean;
  adminNotes?: string;
  reviewedBy?: string;
  reviewedByUid?: string;
  reviewedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export type JobApplicationStatus =
  | 'Applied'
  | 'Under Review'
  | 'Shortlisted'
  | 'Interview Scheduled'
  | 'Selected'
  | 'Rejected';

export interface JobApplication {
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
  status: JobApplicationStatus;
  companyNotes?: string;
  interviewDetails?: string;
  interviewScheduledAt?: string;
  reviewedBy?: string;
  reviewedByUid?: string;
  appliedAt: string;
  reviewedAt?: string;
  updatedAt: string;
}

export interface CandidateVerifiedProject {
  taskNumber: number;
  title: string;
  githubUrl?: string;
  projectUrl?: string;
  score?: number;
  status: string;
  verifiedAt?: string;
}

export interface CandidateProfileView {
  studentId: string;
  displayName: string;
  photoURL?: string;
  domainId: string;
  domainName: string;
  progress: number;
  averageScore: number;
  totalPoints: number;
  rank: number;
  skills: string[];
  bio?: string;
  completedTasksCount: number;
  verifiedProjects: CandidateVerifiedProject[];
  internshipStatus: 'active' | 'completed' | 'none';
  resumeUrl?: string;
  githubProfileUrl?: string;
  linkedinProfileUrl?: string;
  consentShareProfile: boolean;
  consentShareResume: boolean;
  lastActive: string;
}

export type AdminAccountStatus = 'active' | 'inactive' | 'suspended' | 'revoked';

export type AdminPermission =
  | 'manage_students'
  | 'manage_roster'
  | 'manage_programs'
  | 'manage_projects'
  | 'manage_tasks'
  | 'manage_submissions'
  | 'manage_evaluations'
  | 'manage_verification_queue'
  | 'manage_certificates'
  | 'manage_leaderboard'
  | 'manage_settings'
  | 'manage_companies'
  | 'manage_pricing'
  | 'manage_offers'
  | 'manage_purchases'
  | 'view_admin_dashboard'
  | 'view_audit_logs';

export interface AdminUserRecord {
  uid: string;
  email?: string;
  name?: string;
  role?: 'admin' | 'super_admin';
  status?: AdminAccountStatus;
  active: boolean;
  permissions?: AdminPermission[];
  grantedBy?: string;
  createdAt?: string;
  updatedAt?: string;
}

export type ProductCatalogScope = 'career_kit' | 'store';
export type DigitalProductStatus = 'draft' | 'published' | 'unpublished';
export type DigitalUploadStatus = 'none' | 'ready' | 'missing' | 'external_drive';
export type DigitalProductFormat =
  | 'ebook'
  | 'guide'
  | 'prep_kit'
  | 'bundle'
  | 'template'
  | 'course_material';

export type StoreCategory =
  | 'Interview Preparation'
  | 'Placement Preparation'
  | 'Programming and Technical Skills'
  | 'AI and Machine Learning'
  | 'Career Development';

export interface ProductFaqItem {
  question: string;
  answer: string;
}

export interface ProductReview {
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

export interface PaidProduct {
  id: string;
  slug?: string;
  name: string;
  subtitle?: string;
  description: string;
  fullDetails: string;
  category: string;
  catalogScope?: ProductCatalogScope;
  productType?: DigitalProductFormat;
  status?: DigitalProductStatus;
  version?: string;
  uploadStatus?: DigitalUploadStatus;
  storageProvider?: string;
  digitalFileSha256?: string;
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
  faq?: ProductFaqItem[];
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

export type OfferDiscountType = 'percentage' | 'fixed';

export interface OfferCoupon {
  id: string;
  title: string;
  description?: string;
  discountType: OfferDiscountType;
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

export type PurchaseStatus = 'pending' | 'successful' | 'failed' | 'refunded';
export type PurchaseAccessStatus = 'none' | 'granted' | 'revoked';
export type DriveGrantStatus =
  | 'not_required'
  | 'pending_config'
  | 'granted'
  | 'revoked'
  | 'failed';

export interface PurchaseRecord {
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
  catalogScopeSnapshot?: ProductCatalogScope;
  productThumbnailSnapshot?: string;
  digitalFileIdSnapshot?: string;
  digitalFileNameSnapshot?: string;
  digitalFormatSnapshot?: string;
  googleDriveUrlSnapshot?: string;
  googleDriveFileIdSnapshot?: string;
  drivePermissionId?: string;
  driveGrantStatus?: DriveGrantStatus;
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
  status: PurchaseStatus;
  accessStatus: PurchaseAccessStatus;
  failureReason?: string;
  grantedByAdminId?: string;
  grantedByAdminEmail?: string;
  revokedReason?: string;
  createdAt: string;
  updatedAt: string;
  verifiedAt?: string;
}

export interface CouponValidationResult {
  valid: boolean;
  reason?: string;
  offer?: OfferCoupon;
  discountAmount: number;
  finalAmount: number;
}

export interface MonetizationAnalytics {
  totalRevenue: number;
  successfulPurchases: number;
  pendingPurchases: number;
  failedPurchases: number;
  refundedPurchases: number;
  activeOffersCount: number;
  expiredOffersCount: number;
  activeProductsCount: number;
  topPackages: Array<{
    productId: string;
    productName: string;
    purchaseCount: number;
    revenue: number;
  }>;
  revenueByProduct: Array<{
    productId: string;
    productName: string;
    category: string;
    purchaseCount: number;
    revenue: number;
  }>;
  recentTransactions: PurchaseRecord[];
}

export interface ProtectedPurchaseAccessPayload {
  purchase: PurchaseRecord;
  hasUploadedFile: boolean;
  googleDriveAccessUrl?: string;
  googleDriveFileId?: string;
  driveGrantStatus?: DriveGrantStatus;
  driveGrantedEmail?: string;
  drivePermissionId?: string;
  driveGrantMessage?: string;
  digitalFileName: string;
  digitalFileSizeBytes: number | null;
  digitalFormat: string;
  productContent: {
    name: string;
    category: string;
    subtitle?: string;
    description: string;
    fullDetails: string;
    whatYouWillLearn: string[];
    chapters: string[];
    whoShouldBuy: string[];
    previewSampleText: string;
    thumbnailUrl?: string;
    isDeactivatedOrRemoved: boolean;
  };
}

export type DocumentTemplateType = 'offer_letter' | 'certificate';
export type IssuedDocumentType =
  | 'offer_letter'
  | 'certificate'
  | 'completion_certificate'
  | 'appreciation_certificate';

export type DocumentPatternStyle =
  | 'neural_mesh'
  | 'code_grid'
  | 'analytics_bars'
  | 'security_circuit'
  | 'mobile_wireframe'
  | 'bezier_geometry'
  | 'executive_waves'
  | 'cloud_topology'
  | 'iot_waves'
  | 'growth_orbit'
  | 'architecture_blueprint'
  | 'terminal_matrix'
  | 'enterprise_columns'
  | 'schema_nodes'
  | 'blockchain_hex'
  | 'typography_prism'
  | 'editorial_frames'
  | 'fintech_ledger'
  | 'people_constellation'
  | 'venture_compass'
  | 'signal_waveform';

export type DocumentEmblemKey =
  | 'ai_brain'
  | 'web_browser'
  | 'data_chart'
  | 'cyber_shield'
  | 'mobile_app'
  | 'ui_layers'
  | 'biz_trend'
  | 'cloud_cluster'
  | 'iot_antenna'
  | 'marketing_signal'
  | 'eng_gears'
  | 'python_shell'
  | 'java_core'
  | 'db_cylinder'
  | 'chain_cube'
  | 'graphic_pen'
  | 'media_aperture'
  | 'fintech_vault'
  | 'hr_network'
  | 'startup_rocket'
  | 'ece_chip';

export interface DocumentThemeConfig {
  primaryColor: string;
  secondaryColor: string;
  surfaceTint: string;
  patternStyle: DocumentPatternStyle;
  emblemKey: DocumentEmblemKey;
  codePrefix: string;
  badgeText: string;
}

export interface DocumentTemplate {
  id: string; // e.g. `${domainId}__offer_letter` or `${domainId}__certificate`
  domainId: string;
  domainName: string;
  documentType: DocumentTemplateType;
  version: number;
  isActive: boolean;
  roleTitle: string;
  headline: string;
  subheadline: string;
  introText: string;
  bodyText: string;
  termsOrCitation: string;
  termsList: string[];
  signatoryName: string;
  signatoryTitle: string;
  signatoryDepartment: string;
  theme: DocumentThemeConfig;
  updatedBy?: string;
  updatedByUid?: string;
  updatedByEmail?: string;
  createdAt: string;
  updatedAt: string;
}

export interface IssuedDocumentSnapshot {
  templateId?: string;
  templateVersion?: number;
  roleTitle?: string;
  headline: string;
  subheadline: string;
  introText: string;
  bodyText: string;
  termsOrCitation: string;
  termsList: string[];
  signatoryName: string;
  signatoryTitle: string;
  signatoryDepartment: string;
  theme: DocumentThemeConfig;
}

export interface IssuedDocumentRecord {
  id?: string;
  documentId: string;
  documentType: IssuedDocumentType;
  userId: string;
  studentName: string;
  studentIdentifier: string; // Privacy-safe public student reference e.g. VI-INT-2026-4F9A
  internshipId?: string;
  domainId: string;
  domainName: string;
  roleTitle: string;
  startDate?: string;
  endDate?: string;
  completionDate?: string;
  durationLabel: string;
  issueDate: string;
  grade?: string;
  completionPercentage?: number;
  templateId: string;
  templateVersion: number;
  templateSnapshot: IssuedDocumentSnapshot;
  status: 'valid' | 'revoked';
  revokedReason?: string;
  revokedAt?: string;
  revokedBy?: string;
  replacesDocumentId?: string;
  verificationUrl?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PublicVerifiedDocument {
  documentId: string;
  documentType: IssuedDocumentType;
  documentTypeLabel: string;
  studentName: string;
  studentIdentifier: string;
  domainId: string;
  domainName: string;
  roleTitle: string;
  issueDate: string;
  startDate?: string;
  endDate?: string;
  completionDate?: string;
  durationLabel: string;
  grade?: string;
  issuingOrganization?: string;
  status: 'valid' | 'revoked';
  revokedReason?: string;
  templateVersion: number;
  authenticityVerified: boolean;
  theme?: DocumentThemeConfig;
}

export interface PublicVerificationRecord extends PublicVerifiedDocument {
  issuingOrganization: string;
  createdAt: string;
  updatedAt: string;
}

// ============================================================================
// VTU EXAM PREPARATION STORE TYPES
// ============================================================================

export type VtuProductCategory =
  | 'important_questions'
  | 'passing_package'
  | 'backlog_preparation';

export type VtuSemesterParity = 'odd' | 'even';

export type VtuProductStatus = 'draft' | 'published' | 'unpublished';

export type VtuProductScope = 'subject' | 'semester';

export interface VtuScheme {
  id: string;
  name: string;
  code: string;
  description?: string;
  isEnabled: boolean;
  displayOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface VtuBranch {
  id: string;
  name: string;
  code: string;
  description?: string;
  isEnabled: boolean;
  displayOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface VtuSemester {
  id: string;
  number: number; // 1..8
  label: string;
  parity: VtuSemesterParity;
  isEnabled: boolean;
  displayOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface VtuSubject {
  id: string;
  name: string;
  code: string;
  schemeId: string;
  branchId: string;
  semesterNumber: number;
  parity: VtuSemesterParity;
  description?: string;
  isEnabled: boolean;
  isArchived?: boolean;
  displayOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface VtuModuleContent {
  moduleNumber: number;
  title: string;
  importantQuestions: string[];
  repeatedQuestions?: string[];
  diagramsOrNumericals?: string[];
  examTips?: string;
}

export interface VtuProduct {
  id: string;
  slug?: string;
  title: string;
  description: string;
  category: VtuProductCategory;
  productType: VtuProductCategory;
  scope: VtuProductScope;
  schemeId: string;
  schemeCode: string;
  branchId: string;
  branchCode: string;
  branchName: string;
  semesterNumber: number;
  subjectId?: string;
  subjectName: string;
  subjectCode: string;
  thumbnailUrl?: string;
  previewPdfUrl?: string;
  previewSampleText?: string;
  // Admin-only field in save payloads; NEVER returned in public listings
  deliveryUrl?: string;
  hasDeliveryConfigured?: boolean;
  originalPrice: number;
  sellingPrice: number;
  discountPercentage: number;
  currency: string;
  contents: string[];
  modules?: VtuModuleContent[];
  includesAnswers?: boolean;
  includesDiagrams?: boolean;
  includesNumericals?: boolean;
  includesRepeatedAnalysis?: boolean;
  includesPreparationStrategy?: boolean;
  includesQuickRevision?: boolean;
  examDisclaimer?: string;
  displayOrder: number;
  isActive: boolean;
  isVisible: boolean;
  status: VtuProductStatus;
  isArchived?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface VtuOrder {
  id: string;
  purchaseId: string;
  razorpayOrderId?: string;
  userId: string;
  userEmail: string;
  userName: string;
  productId: string;
  productTitle: string;
  subjectCode: string;
  schemeCode: string;
  branchCode: string;
  semesterNumber: number;
  category: VtuProductCategory;
  originalPrice: number;
  finalAmount: number;
  currency: string;
  status: 'created' | 'pending' | 'successful' | 'failed' | 'cancelled';
  createdAt: string;
  updatedAt: string;
}

export interface VtuPurchase {
  id: string;
  orderId: string;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  userId: string;
  userEmail: string;
  userName: string;
  productId: string;
  productTitle: string;
  subjectName: string;
  subjectCode: string;
  schemeCode: string;
  branchCode: string;
  branchName: string;
  semesterNumber: number;
  category: VtuProductCategory;
  originalPrice: number;
  finalAmount: number;
  currency: string;
  paymentStatus: 'pending' | 'successful' | 'failed' | 'refunded';
  accessStatus: 'locked' | 'granted' | 'revoked';
  failureReason?: string;
  purchasedAt: string;
  updatedAt: string;
}

export interface VtuSalesAnalytics {
  totalProductsSold: number;
  totalRevenue: number;
  totalSuccessfulOrders: number;
  pendingPayments: number;
  failedPayments: number;
  bestSellingProducts: Array<{
    productId: string;
    productTitle: string;
    subjectCode: string;
    category: VtuProductCategory;
    soldCount: number;
    revenue: number;
  }>;
  subjectWiseSales: Array<{
    subjectCode: string;
    subjectName: string;
    soldCount: number;
    revenue: number;
  }>;
  semesterWiseSales: Array<{
    semesterNumber: number;
    soldCount: number;
    revenue: number;
  }>;
  recentPurchases: VtuPurchase[];
}

export interface VtuCatalogPayload {
  schemes: VtuScheme[];
  branches: VtuBranch[];
  semesters: VtuSemester[];
  subjects: VtuSubject[];
  products: VtuProduct[];
}

// =========================================================================
// VIRINTERN STUDENT AMBASSADOR PROGRAM TYPES (2027 UPGRADE)
// =========================================================================
export type AmbassadorApplicationStatus = 'pending' | 'approved' | 'rejected';
export type AmbassadorStatus = 'active' | 'suspended';
export type AmbassadorAchievementLevel = 'starter' | 'bronze' | 'silver' | 'gold' | 'platinum';
export type AmbassadorRecognitionTier = 'member' | 'active' | 'outstanding' | 'star';
export type AmbassadorDesignation = 'Student Ambassador' | 'Lead Campus Ambassador';
export type AmbassadorCompletionStatus = 'in_progress' | 'eligible' | 'completed' | 'incomplete';
export type AmbassadorReferralStatus = 'pending_verification' | 'verified' | 'converted' | 'flagged_fraud';

export type AmbassadorActivityType =
  | 'awareness_campaign'
  | 'student_intro'
  | 'promotional_activity'
  | 'community_event'
  | 'feedback_report';

export type AmbassadorActivityStatus =
  | 'pending_review'
  | 'approved'
  | 'rejected'
  | 'needs_info';

export type AmbassadorPointActionType =
  | 'verified_registration'
  | 'profile_complete'
  | 'project_completed'
  | 'awareness_activity'
  | 'campus_event'
  | 'feedback_report'
  | 'manual_adjustment'
  | 'reversal';

export type AmbassadorCertificateType =
  | 'appointment'
  | 'outstanding'
  | 'star'
  | 'completion'
  | 'lead';

export interface AmbassadorBadge {
  id: string;
  label: string;
  description: string;
  earnedAt?: string;
}

export interface AmbassadorAchievementItem {
  id: string;
  name: string;
  description: string;
  dateEarned: string;
  status: 'verified' | 'awarded';
  category: 'tier' | 'designation' | 'milestone' | 'certificate' | 'activity';
}

export interface AmbassadorApplication {
  id: string;
  applicantUid?: string;
  fullName: string;
  email: string;
  phone: string;
  college: string;
  university: string;
  department: string;
  yearSemester: string;
  linkedinUrl: string;
  motivation: string;
  cohortName?: string;
  status: AmbassadorApplicationStatus;
  assignedAmbassadorId?: string;
  assignedReferralCode?: string;
  adminNote?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AmbassadorWalletSummary {
  totalLifetimeEarnings: number;
  pendingCommission: number;
  availableBalance: number;
  totalWithdrawn: number;
  cashPrizesEarned: number;
  commissionEarnings: number;
  hasActiveWithdrawalRequest: boolean;
}

export type AmbassadorCommissionStatus = 'pending' | 'available' | 'reversed';

export interface AmbassadorCommissionRecord {
  id: string;
  ambassadorDocId: string;
  ambassadorId: string;
  ambassadorUid?: string;
  referralId?: string;
  referralCode: string;
  referredUserId: string;
  referredEmailMasked: string;
  purchaseId: string;
  purchaseSource: 'store' | 'vtu';
  purchaseAmountInr: number;
  commissionPercent: number;
  commissionAmountInr: number;
  status: AmbassadorCommissionStatus;
  monthKey: string;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  releaseAt?: string;
  reversalReason?: string;
  reversedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export type AmbassadorWithdrawalStatus = 'pending' | 'approved' | 'paid' | 'rejected';
export type AmbassadorPayoutMethod = 'upi' | 'bank_transfer';

export interface AmbassadorWithdrawalRecord {
  id: string;
  ambassadorDocId: string;
  ambassadorId: string;
  ambassadorUid?: string;
  ambassadorName: string;
  ambassadorEmail: string;
  amountInr: number;
  payoutMethod: AmbassadorPayoutMethod;
  payoutDetailsMasked: string;
  upiId?: string;
  bankAccountHolder?: string;
  bankAccountNumber?: string;
  bankIfsc?: string;
  bankName?: string;
  status: AmbassadorWithdrawalStatus;
  transactionReference?: string;
  adminNote?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  paidAt?: string;
  createdAt: string;
  updatedAt: string;
}

export type AmbassadorLedgerEntryType =
  | 'commission_earned'
  | 'commission_pending'
  | 'commission_released'
  | 'commission_reversed'
  | 'prize_awarded'
  | 'withdrawal_paid'
  | 'withdrawal_rejected'
  | 'adjustment';

export interface AmbassadorLedgerEntry {
  id: string;
  ambassadorDocId: string;
  ambassadorId: string;
  ambassadorUid?: string;
  type: AmbassadorLedgerEntryType;
  amountInr: number;
  balanceAfterInr: number;
  referenceId?: string;
  description: string;
  createdBy: string;
  createdAt: string;
}

export interface AmbassadorActivityRecord {
  id: string;
  ambassadorDocId: string;
  ambassadorId: string;
  ambassadorUid?: string;
  ambassadorName: string;
  college: string;
  cohortName?: string;
  title: string;
  type: AmbassadorActivityType;
  description: string;
  activityDate: string;
  studentsReached?: number;
  evidenceUrl?: string;
  notes?: string;
  status: AmbassadorActivityStatus;
  pointsAwarded: number;
  adminFeedback?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  fingerprint?: string;
  monthKey: string;
  createdAt: string;
  updatedAt: string;
}

export interface AmbassadorPointEntry {
  id: string;
  /** Deterministic key preventing duplicate points for the same action/entity */
  pointKey?: string;
  ambassadorDocId: string;
  ambassadorId: string;
  ambassadorUid?: string;
  actionType: AmbassadorPointActionType;
  points: number;
  balanceAfter: number;
  referenceId?: string;
  description: string;
  monthKey: string;
  cohortName?: string;
  createdBy: string;
  createdAt: string;
}

export interface AmbassadorAuditLogEntry {
  id: string;
  action: string;
  actorId: string;
  actorEmail?: string;
  targetType:
    | 'application'
    | 'ambassador'
    | 'activity'
    | 'points'
    | 'referral'
    | 'commission'
    | 'withdrawal'
    | 'certificate'
    | 'document'
    | 'competition'
    | 'reward'
    | 'settings';
  targetId: string;
  ambassadorDocId?: string;
  ambassadorId?: string;
  summary: string;
  reason?: string;
  createdAt: string;
}

export interface AmbassadorCompetition {
  id: string;
  title: string;
  monthKey: string;
  targetRevenueInr: number;
  targetSalesCount: number;
  prizePoolInr: number;
  eligibilityNote: string;
  payoutTimeline?: string;
  approvedForDisplay?: boolean;
  status: 'draft' | 'active' | 'completed';
  createdAt: string;
  updatedAt: string;
}

export type AmbassadorRewardType =
  | 'cash_prize'
  | 'free_ebook'
  | 'digital_reward'
  | 'certificate_bonus';

export interface AmbassadorRewardAward {
  id: string;
  ambassadorDocId: string;
  ambassadorId: string;
  ambassadorUid?: string;
  ambassadorName: string;
  competitionId?: string;
  type: AmbassadorRewardType;
  title: string;
  description: string;
  amountInr: number;
  resourceUrl?: string;
  awardedBy: string;
  awardedAt: string;
}

export interface AmbassadorMonthlySaleRow {
  monthKey: string;
  ambassadorDocId: string;
  ambassadorId: string;
  ambassadorName: string;
  college: string;
  salesCount: number;
  revenueInr: number;
  commissionInr: number;
}

export interface AmbassadorRecord {
  id: string;
  ambassadorId: string;
  userId?: string;
  applicationId?: string;
  name: string;
  email: string;
  phone: string;
  college: string;
  university: string;
  department: string;
  yearSemester: string;
  linkedinUrl: string;
  photoUrl?: string;
  referralCode: string;
  status: AmbassadorStatus;
  statusAuditReason?: string;
  /** Cohort & 3-month program metadata */
  cohortName?: string;
  joiningDate?: string;
  programStartDate?: string;
  programEndDate?: string;
  completionStatus?: AmbassadorCompletionStatus;
  /** Recognition tier & manually awarded leadership designation */
  recognitionTier?: AmbassadorRecognitionTier;
  designation?: AmbassadorDesignation;
  designationAwardedBy?: string;
  designationAwardedAt?: string;
  designationNote?: string;
  /** Verified performance counters */
  totalReferrals: number;
  verifiedRegistrations: number;
  activeReferredStudents?: number;
  completedProjectsCount?: number;
  verifiedActivitiesCount?: number;
  performancePoints?: number;
  successfulPaidConversions: number;
  totalConversionRevenue: number;
  /** Purchase-based commissions + cash prizes (zero registration rewards) */
  rewardsEarned: number;
  wallet?: AmbassadorWalletSummary;
  achievementLevel: AmbassadorAchievementLevel;
  badges: AmbassadorBadge[];
  certificateId?: string;
  certificateIssuedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AmbassadorReferralRecord {
  id: string;
  ambassadorId: string;
  ambassadorDocId: string;
  ambassadorUid?: string;
  referralCode: string;
  referredUserId: string;
  referredEmailMasked?: string;
  referredEmail?: string;
  referredName?: string;
  referredNameMasked?: string;
  emailVerified?: boolean;
  attributionSource?: 'link' | 'manual_entry' | 'google' | 'google_redirect' | 'email_register';
  status: AmbassadorReferralStatus;
  profileCompleted?: boolean;
  profileCompletedAt?: string;
  projectCompleted?: boolean;
  projectCompletedAt?: string;
  purchaseId?: string;
  purchaseSource?: 'store' | 'vtu';
  conversionAmount?: number;
  rewardAmount?: number;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  fraudReason?: string;
  verifiedAt?: string;
  convertedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AmbassadorLeaderboardEntry {
  rank: number;
  ambassadorId: string;
  name: string;
  college: string;
  cohortName?: string;
  verifiedRegistrations: number;
  verifiedActivitiesCount?: number;
  performancePoints?: number;
  successfulPaidConversions: number;
  totalConversionRevenue: number;
  achievementLevel: AmbassadorAchievementLevel;
  recognitionTier?: AmbassadorRecognitionTier;
  designation?: AmbassadorDesignation;
  badgesCount: number;
}

export interface AmbassadorCertificate {
  id: string;
  certificateId: string;
  certificateType?: AmbassadorCertificateType;
  ambassadorId: string;
  ambassadorDocId: string;
  userId?: string;
  name: string;
  college: string;
  university: string;
  cohortName?: string;
  designation?: AmbassadorDesignation;
  performancePoints?: number;
  achievementLevel: AmbassadorAchievementLevel;
  recognitionTier?: AmbassadorRecognitionTier;
  verifiedRegistrations: number;
  verificationUrl?: string;
  issuerName?: string;
  issuerTitle?: string;
  status: 'active' | 'revoked';
  revokedReason?: string;
  issuedBy: string;
  issuedAt: string;
  updatedAt: string;
}

export type AmbassadorDocumentType = 'id_card' | 'appointment_letter';

export type AmbassadorDocumentStatus = 'active' | 'revoked' | 'superseded';

export type AmbassadorVerificationStatus =
  | 'VALID'
  | 'VERIFIED'
  | 'EXPIRED'
  | 'SUSPENDED'
  | 'REVOKED'
  | 'NOT_FOUND';

export interface AmbassadorDocumentRecord {
  id: string;
  serialNumber: string;
  type: AmbassadorDocumentType;
  ambassadorDocId: string;
  ambassadorId: string;
  userId?: string;
  version: number;
  status: AmbassadorDocumentStatus;
  /** Program cohort & validity metadata */
  cohortName: string;
  validFrom: string;
  validUntil: string;
  issuedAt: string;
  issuedBy: string;
  revokedAt?: string;
  revokedBy?: string;
  revokedReason?: string;
  regeneratedFromId?: string;
  reissueReason?: string;
  /** Public verification URL (no sensitive PII embedded) */
  verificationUrl: string;
  /** Immutable snapshot of approved ambassador details at generation time */
  name: string;
  college: string;
  university: string;
  department: string;
  yearSemester?: string;
  designation: string;
  referralCode: string;
  photoUrl?: string;
  /** Optional admin-configured signatory details for Appointment Letter */
  signatoryName?: string;
  signatoryTitle?: string;
  signatoryNote?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AmbassadorPublicVerificationPayload {
  status: AmbassadorVerificationStatus;
  verified: boolean;
  ambassadorId?: string;
  name?: string;
  college?: string;
  programName?: string;
  programDuration?: string;
  appointmentStatus?: string;
  issuedAt?: string;
  designation?: string;
  cohortName?: string;
  validFrom?: string;
  validUntil?: string;
  idCardSerial?: string;
  idCardStatus?: AmbassadorDocumentStatus;
  revokedReason?: string;
  verifiedAt: string;
  disclaimer: string;
  message?: string;
}

export interface AmbassadorProgramSettings {
  id: string;
  programName?: string;
  programModel?: string;
  cohortName?: string;
  cohortStartDate?: string;
  cohortEndDate?: string;
  durationMonths?: number;
  programAnnouncement?: string;
  incentiveEligibilityNote?: string;
  /** Optional admin-configurable authorized signatory for appointment letters */
  authorizedSignatoryName?: string;
  authorizedSignatoryTitle?: string;
  authorizedSignatoryNote?: string;
  programOpen: boolean;
  leaderboardPublic: boolean;
  minVerifiedBronze: number;
  minVerifiedSilver: number;
  minVerifiedGold: number;
  minVerifiedPlatinum: number;
  /** Purchase-based commission percentage (default 10%) */
  commissionPercent: number;
  /** Minimum withdrawal threshold in INR (default 500) */
  minWithdrawalInr: number;
  /** Days to keep verified purchase commission pending before releasing to available (default 0) */
  commissionHoldDays: number;
  certificateThreshold: number;
  /** Configurable performance point allocations */
  pointsVerifiedRegistration?: number;
  pointsProfileComplete?: number;
  pointsEligibleProject?: number;
  pointsAwarenessActivity?: number;
  pointsCampusEvent?: number;
  pointsQualityFeedback?: number;
  /** Configurable recognition tier thresholds (by verified points) */
  tierActiveMinPoints?: number;
  tierOutstandingMinPoints?: number;
  tierStarMinPoints?: number;
  /** Program completion eligibility thresholds */
  completionMinPoints?: number;
  completionMinActivities?: number;
  updatedAt: string;
}

export interface AmbassadorDashboardPayload {
  application: AmbassadorApplication | null;
  ambassador: AmbassadorRecord | null;
  referrals: AmbassadorReferralRecord[];
  commissions: AmbassadorCommissionRecord[];
  wallet: AmbassadorWalletSummary | null;
  withdrawals: AmbassadorWithdrawalRecord[];
  ledger: AmbassadorLedgerEntry[];
  rewards: AmbassadorRewardAward[];
  competitions: AmbassadorCompetition[];
  activities?: AmbassadorActivityRecord[];
  pointsHistory?: AmbassadorPointEntry[];
  certificates?: AmbassadorCertificate[];
  documents?: AmbassadorDocumentRecord[];
  idCard?: AmbassadorDocumentRecord | null;
  appointmentLetter?: AmbassadorDocumentRecord | null;
  achievements?: AmbassadorAchievementItem[];
  leaderboardRank: number | null;
  totalActiveAmbassadors: number;
  certificate: AmbassadorCertificate | null;
  settings: AmbassadorProgramSettings;
}




