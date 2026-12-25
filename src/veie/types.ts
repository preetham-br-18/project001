export const VEIE_SCHEMA_VERSION = '1.0.0' as const;
export const VEIE_SIGNATURE_VERSION = 'veie-ed25519-v1' as const;

export type VeieEnvironmentMode = 'docker-isolated' | 'sandbox-worker' | 'unavailable';

export interface SourceFileManifestEntry {
  path: string;
  sha256: string;
  sizeBytes: number;
  kind: 'source' | 'test' | 'build_config' | 'lockfile' | 'asset';
}

export interface ImmutableSourceCapture {
  schemaVersion: string;
  sourceSnapshotId: string;
  repositoryUrl: string;
  owner: string;
  repo: string;
  requestedRef: string;
  branchHint?: string; // Treated strictly as untrusted mutable hint, never binding evidence
  commitSha: string; // 40-char Git SHA-1 or 64-char SHA-256
  treeSha: string;
  manifestDigest: string;
  lockfileDigest: string;
  buildConfigDigest: string;
  fileCount: number;
  files: SourceFileManifestEntry[];
  capturedAt: string;
  captureSource: 'github_api' | 'workspace_snapshot';
}

export interface SourceTreeDiff {
  previousSnapshotId: string;
  currentSnapshotId: string;
  previousCommitSha: string;
  currentCommitSha: string;
  addedFiles: string[];
  modifiedFiles: string[];
  deletedFiles: string[];
  lockfileChanged: boolean;
  buildConfigChanged: boolean;
  allChangedFiles: string[];
}

export interface IsolatedTestCaseSpec {
  testId: string;
  testVersion: string;
  title: string;
  entryFile: string;
  command: string;
  args: string[];
  rubricRequirementId: string;
  isHidden?: boolean;
  timeoutMs?: number;
}

export interface SandboxResourceLimits {
  timeoutMs: number;
  maxMemoryMb: number;
  maxCpuSeconds: number;
  maxDiskKb: number;
  maxProcesses: number;
  networkDisabled: boolean;
}

export interface SandboxResourceUsage {
  wallTimeMs: number;
  userCpuMicros: number;
  systemCpuMicros: number;
  maxRssKb: number;
  diskUsedKb: number;
}

export interface SandboxExecutionRequest {
  executionId: string;
  commitSha: string;
  environmentImage: string;
  testCase: IsolatedTestCaseSpec;
  files: Record<string, string>; // relative path -> UTF-8 source contents
  inputSeed?: string;
  inputSeedDigest: string;
  limits: SandboxResourceLimits;
}

export interface SandboxExecutionResult {
  executionId: string;
  testId: string;
  testVersion: string;
  commitSha: string;
  environmentFingerprint: string;
  inputSeedDigest: string;
  exitCode: number;
  passed: boolean;
  timedOut: boolean;
  killedByLimit: boolean;
  buildOutputExcerpt: string;
  testOutputExcerpt: string;
  outputDigest: string;
  resourceUsage: SandboxResourceUsage;
  workspaceDestroyed: boolean;
  executedInSeparateService: boolean;
  executedAt: string;
}

export type DependencyNodeKind =
  | 'SOURCE_FILE'
  | 'BUILD_CONFIG'
  | 'LOCKFILE'
  | 'ENV_IMAGE'
  | 'TEST_CASE'
  | 'TEST_INPUT'
  | 'RUBRIC_REQUIREMENT';

export interface DependencyGraphNode {
  id: string;
  kind: DependencyNodeKind;
  pathOrKey: string;
  contentHash: string;
  hasDynamicImports?: boolean;
  metadata?: Record<string, string | number | boolean>;
}

export interface DependencyGraphEdge {
  from: string; // e.g. TEST_CASE or SOURCE_FILE
  to: string; // depended-on node id
  relation: 'imports' | 'tests' | 'configured_by' | 'locked_by' | 'runs_on' | 'consumes_input' | 'evidences_rubric';
}

export interface DependencyGraph {
  schemaVersion: string;
  graphDigest: string;
  commitSha: string;
  environmentFingerprint: string;
  nodes: DependencyGraphNode[];
  edges: DependencyGraphEdge[];
  hasDynamicImportRisk: boolean;
  dynamicImportNodes: string[];
}

export interface TestDependencyFingerprint {
  testId: string;
  testVersion: string;
  rubricRequirementId: string;
  environmentFingerprint: string;
  inputSeedDigest: string;
  transitiveDependencies: Array<{
    nodeId: string;
    kind: DependencyNodeKind;
    contentHash: string;
  }>;
  dependencyFingerprint: string; // SHA-256 over canonical test deps + env + seed + rubric
}

export type InvalidationReason =
  | 'none_reused'
  | 'no_prior_baseline'
  | 'global_config_or_lockfile_change'
  | 'environment_image_changed'
  | 'dynamic_dependency_conservative_fallback'
  | 'dependency_fingerprint_changed'
  | 'prior_evidence_verification_failed'
  | 'seed_changed'
  | 'explicit_full_rerun';

export interface SelectiveTestDecision {
  testId: string;
  action: 'execute' | 'reuse';
  invalidationReason: InvalidationReason;
  previousFingerprint?: string;
  currentFingerprint: string;
  affectedByFiles: string[];
}

export interface SelectiveExecutionPlan {
  schemaVersion: string;
  commitSha: string;
  baselineCommitSha?: string;
  conservativeFullInvalidation: boolean;
  invalidationSummaryReason: string;
  decisions: SelectiveTestDecision[];
  testsToExecute: string[];
  testsEligibleForReuse: string[];
}

export interface CryptographicEvidenceLeaf {
  schemaVersion: string;
  leafIndex: number;
  executionMode: 'executed' | 'reused_verified';
  commitSha: string;
  testId: string;
  testVersion: string;
  rubricRequirementId: string;
  environmentFingerprint: string;
  dependencyFingerprint: string;
  inputSeedDigest: string;
  outputDigest: string;
  exitStatus: number;
  passed: boolean;
  isHiddenTest: boolean;
  executedAt: string;
  leafDigest: string; // SHA-256 of canonical leaf fields above
}

export interface MerkleProofStep {
  siblingHash: string;
  position: 'left' | 'right';
}

export interface MerkleInclusionProof {
  leafDigest: string;
  leafIndex: number;
  rootHash: string;
  steps: MerkleProofStep[];
}

export interface Ed25519KeyRecord {
  keyId: string;
  algorithm: 'Ed25519';
  signatureVersion: string;
  publicKeyPem: string;
  privateKeyPem?: string; // Never serialized to API responses or frontend
  status: 'active' | 'rotated' | 'revoked';
  createdAt: string;
  rotatedAt?: string;
  revokedAt?: string;
}

export interface PublicKeyInfo {
  keyId: string;
  algorithm: 'Ed25519';
  signatureVersion: string;
  publicKeyPem: string;
  status: 'active' | 'rotated' | 'revoked';
  createdAt: string;
  rotatedAt?: string;
  revokedAt?: string;
}

export interface Ed25519SignatureEnvelope {
  signatureVersion: string;
  keyId: string;
  algorithm: 'Ed25519';
  payloadDigest: string;
  signedAt: string;
  signatureBase64Url: string;
}

export interface RubricRequirementSpec {
  requirementId: string;
  title: string;
  maxPoints: number;
  requiredTestIds: string[];
  minPassRatio: number; // e.g., 1.0 = all required tests must pass
}

export interface RubricEvidenceMapping {
  requirementId: string;
  title: string;
  maxPoints: number;
  awardedExecutionScore: number;
  evidenceStatus:
    | 'execution_verified'
    | 'partial_execution_verified'
    | 'failed_verification'
    | 'unverified_no_execution'
    | 'tampered_or_invalid_proof';
  linkedTestIds: string[];
  verifiedLeafDigests: string[];
  rationale: string;
}

export interface QualitativeFeedbackNote {
  source: 'AI_ADVISORY' | 'NONE';
  modelName?: string;
  summary: string;
  strengths: string[];
  improvementSuggestions: string[];
  cannotManufactureExecutionEvidence: true;
  generatedAt?: string;
}

export interface HumanApprovalDecision {
  reviewerUid: string;
  reviewerName: string;
  decision: 'approved' | 'revision_required' | 'rejected' | 'pending';
  notes: string;
  manualOverrideDelta?: number; // Strictly separated from verifiedExecutionScore
  decidedAt?: string;
}

export interface EvidenceAuditTrailEntry {
  eventId: string;
  timestamp: string;
  actorType: 'system' | 'sandbox' | 'verifier' | 'admin' | 'ai_advisory';
  actorId: string;
  action: string;
  details: string;
  digestRef?: string;
}

export interface EvidenceConstrainedEvaluation {
  schemaVersion: string;
  evaluationId: string;
  submissionId: string;
  rubricVersion: string;
  verifiedExecutionScore: number;
  maxExecutionScore: number;
  passedExecutionThreshold: boolean;
  requirementMappings: RubricEvidenceMapping[];
  qualitativeFeedback: QualitativeFeedbackNote;
  humanApproval: HumanApprovalDecision;
  auditTrail: EvidenceAuditTrailEntry[];
}

export interface HiddenTestSeedCommitment {
  commitmentId: string;
  submissionId: string;
  commitSha: string;
  seedCommitmentHash: string; // SHA-256(seed + submissionId + commitSha + nonce)
  createdAt: string;
  signature: Ed25519SignatureEnvelope;
}

export interface HiddenTestExecutionSummary {
  totalHiddenTests: number;
  passedHiddenTests: number;
  commitmentId: string;
  seedCommitmentHash: string;
  outcomeDigest: string;
  executedTestDigests: string[];
}

export interface VeieEvidenceBundle {
  schemaVersion: string;
  bundleId: string;
  submissionId: string;
  studentIdentifier: string; // Privacy-safe opaque ID (no raw email/phone)
  rubricVersion: string;
  sourceCapture: ImmutableSourceCapture;
  dependencyGraphDigest: string;
  testFingerprints: TestDependencyFingerprint[];
  selectivePlan: SelectiveExecutionPlan;
  evidenceLeaves: CryptographicEvidenceLeaf[];
  merkleRoot: string;
  inclusionProofs: Record<string, MerkleInclusionProof>;
  hiddenTestSummary?: HiddenTestExecutionSummary;
  evaluation: EvidenceConstrainedEvaluation;
  bundleSignature: Ed25519SignatureEnvelope;
  createdAt: string;
}

export interface VeieSignedCredentialPayload {
  schemaVersion: string;
  credentialId: string;
  studentName: string;
  studentIdentifier: string;
  domainId: string;
  domainName: string;
  rubricVersion: string;
  assessmentId?: string;
  assessmentVersion?: number;
  assessmentDigest?: string;
  commitSha: string;
  repositoryUrl: string;
  sourceSnapshotId: string;
  merkleRoot: string;
  bundleId: string;
  verifiedExecutionScore: number;
  maxExecutionScore: number;
  issuedAt: string;
  status: 'valid' | 'revoked';
  revokedReason?: string;
}

export interface VeieSignedCredential {
  payload: VeieSignedCredentialPayload;
  signature: Ed25519SignatureEnvelope;
  publicBundleSummary: {
    totalTests: number;
    executedTests: number;
    reusedTests: number;
    passedTests: number;
    hiddenTestsTotal: number;
    hiddenTestsPassed: number;
    evidenceLeaves: CryptographicEvidenceLeaf[];
    inclusionProofs: Record<string, MerkleInclusionProof>;
    requirementMappings: RubricEvidenceMapping[];
  };
}

export interface IndependentVerificationReport {
  schemaVersion: string;
  credentialId: string;
  verifiedAt: string;
  overallValid: boolean;
  checks: {
    credentialFound: boolean;
    notRevoked: boolean;
    ed25519SignatureValid: boolean;
    signingKeyTrusted: boolean;
    merkleRootValid: boolean;
    allInclusionProofsValid: boolean;
    commitShaImmutableFormat: boolean;
    executionVerifiedScoreConsistent: boolean;
  };
  credentialSummary?: VeieSignedCredentialPayload;
  signingKeyInfo?: PublicKeyInfo;
  leafProofResults: Array<{
    testId: string;
    leafDigest: string;
    inclusionProofValid: boolean;
    executionMode: 'executed' | 'reused_verified';
    passed: boolean;
  }>;
  failureReasons: string[];
}

export interface BenchmarkTrialMetrics {
  mode: 'full_execution' | 'selective_execution';
  submissionLabel: string;
  commitSha: string;
  totalTests: number;
  executedTests: number;
  reusedTests: number;
  passedTests: number;
  totalWallTimeMs: number;
  totalCpuMicros: number;
  timeSavedMs: number;
  speedupPercent: number;
  invalidationAccuracyPct: number;
  falseReuseCount: number;
  falseReuseRatePct: number;
  falsePassCount: number;
  falsePassRatePct: number;
}

export interface TamperInjectionExperimentResult {
  attackName: string;
  detected: boolean;
  detectedBy: string;
  details: string;
}

export interface BenchmarkComparisonReport {
  schemaVersion: string;
  benchmarkId: string;
  executedAt: string;
  environmentFingerprint: string;
  sandboxIsolated: boolean;
  trials: Array<{
    scenario: string;
    fullMode: BenchmarkTrialMetrics;
    selectiveMode: BenchmarkTrialMetrics;
  }>;
  aggregateMetrics: {
    totalScenarios: number;
    avgWallTimeReductionPct: number;
    avgCpuReductionPct: number;
    overallInvalidationAccuracyPct: number;
    overallFalseReuseRatePct: number;
    overallFalsePassRatePct: number;
    tamperDetectionRatePct: number;
  };
  tamperExperiments: TamperInjectionExperimentResult[];
}
