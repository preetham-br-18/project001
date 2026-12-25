import {
  CryptographicEvidenceLeaf,
  DependencyGraph,
  EvidenceAuditTrailEntry,
  HumanApprovalDecision,
  ImmutableSourceCapture,
  IsolatedTestCaseSpec,
  QualitativeFeedbackNote,
  RubricRequirementSpec,
  SandboxExecutionResult,
  SandboxResourceLimits,
  SourceTreeDiff,
  VEIE_SCHEMA_VERSION,
  VeieEvidenceBundle,
  VeieSignedCredential,
  VeieSignedCredentialPayload,
} from './types.ts';
import {
  captureImmutableWorkspaceSnapshot,
  computeSourceTreeDiff,
  resolveGitHubCommitSnapshot,
  sha256Hex,
} from './sourceCapture.ts';
import {
  SelectiveBaselineContext,
  buildDependencyGraph,
  computeTestDependencyFingerprints,
  planSelectiveExecution,
} from './dependencyGraph.ts';
import {
  VeieKeyringManager,
  buildEvidenceLeaf,
  buildMerkleTree,
  verifyMerkleInclusionProof,
} from './cryptoEvidence.ts';
import { evaluateRubricWithEvidence } from './evidenceScoring.ts';
import {
  MaterializedHiddenTests,
  ServerHiddenTestDefinition,
  buildSanitizedHiddenSummary,
  prepareHiddenRandomizedTests,
} from './hiddenTesting.ts';
import {
  DEFAULT_SANDBOX_LIMITS,
  checkSandboxRunnerHealth,
  executeInIsolatedSandbox,
} from './sandboxClient.ts';
import { VeieStorage } from './storage.ts';

export interface RunVeieAssessmentParams {
  submissionId: string;
  studentIdentifier: string; // Opaque non-PII ID
  studentName: string;
  domainId: string;
  domainName: string;
  rubricVersion: string;
  assessmentId?: string;
  assessmentVersion?: number;
  assessmentDigest?: string;
  repositoryUrl: string;
  commitSha?: string;
  gitHubRef?: string;
  githubToken?: string;
  branchHint?: string;
  files?: Record<string, string>;
  testCases: IsolatedTestCaseSpec[];
  rubricRequirements: RubricRequirementSpec[];
  includeHiddenTests?: boolean;
  hiddenTestDefinitions?: ServerHiddenTestDefinition[];
  deterministicHiddenSeed?: string;
  baselineBundleId?: string;
  explicitFullRerun?: boolean;
  qualitativeFeedback?: Omit<QualitativeFeedbackNote, 'cannotManufactureExecutionEvidence'>;
  humanApproval?: HumanApprovalDecision;
  sandboxRunnerUrl?: string;
  sandboxRunnerToken?: string;
  limits?: Partial<SandboxResourceLimits>;
  issueCredential?: boolean;
}

export interface RunVeieAssessmentResult {
  sourceCapture: ImmutableSourceCapture;
  sourceDiff?: SourceTreeDiff;
  dependencyGraph: DependencyGraph;
  bundle: VeieEvidenceBundle;
  credential?: VeieSignedCredential;
  sandboxExecutions: SandboxExecutionResult[];
}

export async function runVeieAssessmentPipeline(
  params: RunVeieAssessmentParams,
  deps: {
    keyring: VeieKeyringManager;
    storage?: VeieStorage;
  }
): Promise<RunVeieAssessmentResult> {
  const auditTrail: EvidenceAuditTrailEntry[] = [];
  const pushAudit = (
    actorType: EvidenceAuditTrailEntry['actorType'],
    actorId: string,
    action: string,
    details: string,
    digestRef?: string
  ) => {
    const timestamp = new Date().toISOString();
    auditTrail.push({
      eventId: `veie-evt-${sha256Hex(`${params.submissionId}|${action}|${timestamp}|${auditTrail.length}`).slice(0, 12)}`,
      timestamp,
      actorType,
      actorId,
      action,
      details,
      digestRef,
    });
  };

  // 1. Module 1: Immutable Source Capture
  let sourceCapture: ImmutableSourceCapture;
  if (params.files && Object.keys(params.files).length > 0) {
    sourceCapture = captureImmutableWorkspaceSnapshot({
      repositoryUrl: params.repositoryUrl,
      commitSha: String(params.commitSha || ''),
      requestedRef: params.commitSha || params.gitHubRef,
      branchHint: params.branchHint,
      files: params.files,
    });
  } else {
    sourceCapture = await resolveGitHubCommitSnapshot({
      repositoryUrl: params.repositoryUrl,
      ref: params.commitSha || params.gitHubRef,
      githubToken: params.githubToken,
    });
  }
  pushAudit(
    'system',
    'veie-source-capture',
    'IMMUTABLE_SOURCE_CAPTURED',
    `Resolved ${sourceCapture.repositoryUrl} to immutable commit ${sourceCapture.commitSha} (${sourceCapture.fileCount} files).`,
    sourceCapture.manifestDigest
  );

  // 2. Query isolated sandbox runner health & environment fingerprint
  const health = await checkSandboxRunnerHealth(params.sandboxRunnerUrl);
  const environmentFingerprint = health.environmentFingerprint;
  const environmentImage = health.environmentImage;

  // 3. Module 6: Optional server-side hidden randomized tests + CSPRNG seed commitment
  let hiddenMaterialized: MaterializedHiddenTests | undefined;
  let allTestCases = [...params.testCases];
  const executionFiles: Record<string, string> = { ...(params.files || {}) };
  const inputSeedsByTestId: Record<string, string> = {};

  for (const tc of params.testCases) {
    inputSeedsByTestId[tc.testId] = sha256Hex(`public-deterministic-seed:${tc.testId}`);
  }

  if (params.includeHiddenTests) {
    hiddenMaterialized = prepareHiddenRandomizedTests({
      submissionId: params.submissionId,
      commitSha: sourceCapture.commitSha,
      keyring: deps.keyring,
      definitions: params.hiddenTestDefinitions,
      deterministicOverrideSeed: params.deterministicHiddenSeed,
    });
    deps.storage?.saveHiddenCommitment(hiddenMaterialized.commitment);
    allTestCases = [...allTestCases, ...hiddenMaterialized.hiddenTestSpecs];
    Object.assign(executionFiles, hiddenMaterialized.hiddenTestFiles);
    for (const htc of hiddenMaterialized.hiddenTestSpecs) {
      inputSeedsByTestId[htc.testId] = hiddenMaterialized.seedDigest;
    }
    pushAudit(
      'system',
      'veie-hidden-testing',
      'HIDDEN_SEED_COMMITTED',
      `Signed pre-execution CSPRNG commitment ${hiddenMaterialized.commitment.commitmentId} for ${hiddenMaterialized.hiddenTestSpecs.length} hidden test(s).`,
      hiddenMaterialized.commitment.seedCommitmentHash
    );
  }

  // 4. Module 3: Dependency Graph & Selective Re-Execution Planning
  const dependencyGraph = buildDependencyGraph({
    sourceCapture,
    files: executionFiles,
    testCases: allTestCases,
    environmentFingerprint,
    inputSeedsByTestId,
  });

  const testFingerprints = computeTestDependencyFingerprints({
    graph: dependencyGraph,
    testCases: allTestCases,
    inputSeedsByTestId,
  });

  const priorBundle = params.baselineBundleId
    ? deps.storage?.getBundle(params.baselineBundleId)
    : undefined;

  let sourceDiff: SourceTreeDiff | undefined;
  let baselineContext: SelectiveBaselineContext | undefined;
  if (priorBundle) {
    sourceDiff = computeSourceTreeDiff(priorBundle.sourceCapture, sourceCapture);
    const { bundleSignature: _omitSig, ...priorUnsigned } = priorBundle;
    const priorBundleSigOk = deps.keyring.verifyPayload(priorUnsigned, priorBundle.bundleSignature).valid;

    baselineContext = {
      commitSha: priorBundle.sourceCapture.commitSha,
      environmentFingerprint:
        priorBundle.testFingerprints[0]?.environmentFingerprint || environmentFingerprint,
      testFingerprints: priorBundle.testFingerprints,
      evidenceLeaves: priorBundle.evidenceLeaves,
      inclusionProofs: priorBundle.inclusionProofs,
      merkleRoot: priorBundle.merkleRoot,
      verifyPriorLeaf: (leaf, proof, rootHash) =>
        priorBundleSigOk && verifyMerkleInclusionProof(leaf, proof, rootHash),
    };
  }

  const selectivePlan = planSelectiveExecution({
    sourceCapture,
    graph: dependencyGraph,
    fingerprints: testFingerprints,
    sourceDiff,
    baseline: baselineContext,
    explicitFullRerun: params.explicitFullRerun,
  });

  pushAudit(
    'system',
    'veie-selective-planner',
    'SELECTIVE_PLAN_COMPUTED',
    `${selectivePlan.invalidationSummaryReason} (Execute: ${selectivePlan.testsToExecute.length}, Reuse: ${selectivePlan.testsEligibleForReuse.length})`,
    dependencyGraph.graphDigest
  );

  // 5. Module 2: Isolated Sandbox Execution for invalidated tests only
  if (selectivePlan.testsToExecute.length > 0 && !health.available) {
    throw new Error(
      health.reason ||
        'Isolated sandbox runner service is unavailable. VEIE refuses to execute untrusted code inside the Express/Vercel API process.'
    );
  }

  const sandboxExecutions: SandboxExecutionResult[] = [];
  const execResultsByTestId = new Map<string, SandboxExecutionResult>();
  const priorLeafByTestId = new Map(
    (priorBundle?.evidenceLeaves || []).map((l) => [l.testId, l])
  );
  const fingerprintByTestId = new Map(testFingerprints.map((f) => [f.testId, f]));

  for (const decision of selectivePlan.decisions) {
    if (decision.action !== 'execute') continue;
    const tc = allTestCases.find((t) => t.testId === decision.testId);
    if (!tc) continue;

    const sandboxResult = await executeInIsolatedSandbox(
      {
        executionId: `exec-${sha256Hex(`${params.submissionId}|${sourceCapture.commitSha}|${tc.testId}|${Date.now()}`).slice(0, 12)}`,
        commitSha: sourceCapture.commitSha,
        environmentImage,
        testCase: tc,
        files: executionFiles,
        inputSeedDigest: inputSeedsByTestId[tc.testId],
        limits: {
          ...DEFAULT_SANDBOX_LIMITS,
          ...(params.limits || {}),
          timeoutMs: tc.timeoutMs || params.limits?.timeoutMs || DEFAULT_SANDBOX_LIMITS.timeoutMs,
        },
      },
      {
        runnerUrl: params.sandboxRunnerUrl,
        runnerToken: params.sandboxRunnerToken,
      }
    );

    sandboxExecutions.push(sandboxResult);
    execResultsByTestId.set(tc.testId, sandboxResult);
    pushAudit(
      'sandbox',
      sandboxResult.executionId,
      sandboxResult.passed ? 'SANDBOX_TEST_PASSED' : 'SANDBOX_TEST_FAILED',
      `Test ${tc.testId} finished with exit=${sandboxResult.exitCode} in ${sandboxResult.resourceUsage.wallTimeMs}ms (workspaceDestroyed=${sandboxResult.workspaceDestroyed}).`,
      sandboxResult.outputDigest
    );
  }

  // 6. Module 4: Evidence Leaves & RFC-6962 Merkle Tree
  const orderedTestIds = allTestCases.map((tc) => tc.testId);
  const evidenceLeaves: CryptographicEvidenceLeaf[] = orderedTestIds.map((testId, leafIndex) => {
    const tc = allTestCases[leafIndex];
    const fp = fingerprintByTestId.get(testId)!;
    const fresh = execResultsByTestId.get(testId);

    if (fresh) {
      return buildEvidenceLeaf({
        leafIndex,
        executionMode: 'executed',
        commitSha: sourceCapture.commitSha,
        testId: tc.testId,
        testVersion: tc.testVersion,
        rubricRequirementId: tc.rubricRequirementId,
        environmentFingerprint: fresh.environmentFingerprint,
        dependencyFingerprint: fp.dependencyFingerprint,
        inputSeedDigest: fp.inputSeedDigest,
        outputDigest: fresh.outputDigest,
        exitStatus: fresh.exitCode,
        passed: fresh.passed,
        isHiddenTest: Boolean(tc.isHidden),
        executedAt: fresh.executedAt,
      });
    }

    const reusedFrom = priorLeafByTestId.get(testId)!;
    return buildEvidenceLeaf({
      leafIndex,
      executionMode: 'reused_verified',
      commitSha: sourceCapture.commitSha,
      testId: tc.testId,
      testVersion: tc.testVersion,
      rubricRequirementId: tc.rubricRequirementId,
      environmentFingerprint: reusedFrom.environmentFingerprint,
      dependencyFingerprint: fp.dependencyFingerprint,
      inputSeedDigest: fp.inputSeedDigest,
      outputDigest: reusedFrom.outputDigest,
      exitStatus: reusedFrom.exitStatus,
      passed: reusedFrom.passed,
      isHiddenTest: Boolean(tc.isHidden),
      executedAt: reusedFrom.executedAt,
    });
  });

  const merkleTree = buildMerkleTree(evidenceLeaves);
  pushAudit(
    'system',
    'veie-merkle-builder',
    'MERKLE_EVIDENCE_SEALED',
    `Built RFC-6962 Merkle tree across ${evidenceLeaves.length} evidence leaves.`,
    merkleTree.rootHash
  );

  // 7. Module 5: Evidence-Constrained Scoring
  const evaluationId = `veie-eval-${sha256Hex(`${params.submissionId}|${merkleTree.rootHash}`).slice(0, 12)}`;
  const evaluation = evaluateRubricWithEvidence({
    evaluationId,
    submissionId: params.submissionId,
    rubricVersion: params.rubricVersion,
    rubricRequirements: params.rubricRequirements,
    evidenceLeaves,
    inclusionProofs: merkleTree.inclusionProofs,
    merkleRoot: merkleTree.rootHash,
    qualitativeFeedback: params.qualitativeFeedback,
    humanApproval: params.humanApproval,
    existingAuditTrail: auditTrail,
  });

  const hiddenTestSummary = hiddenMaterialized
    ? buildSanitizedHiddenSummary({
        commitment: hiddenMaterialized.commitment,
        hiddenLeaves: evidenceLeaves
          .filter((l) => l.isHiddenTest)
          .map((l) => ({ leafDigest: l.leafDigest, passed: l.passed })),
      })
    : undefined;

  const bundleId = `veie-bnd-${sha256Hex(`${params.submissionId}|${sourceCapture.commitSha}|${merkleTree.rootHash}`).slice(0, 12)}`;
  const bundleUnsigned = {
    schemaVersion: VEIE_SCHEMA_VERSION,
    bundleId,
    submissionId: params.submissionId,
    studentIdentifier: params.studentIdentifier,
    rubricVersion: params.rubricVersion,
    sourceCapture,
    dependencyGraphDigest: dependencyGraph.graphDigest,
    testFingerprints,
    selectivePlan,
    evidenceLeaves,
    merkleRoot: merkleTree.rootHash,
    inclusionProofs: merkleTree.inclusionProofs,
    hiddenTestSummary,
    evaluation,
    createdAt: new Date().toISOString(),
  };

  const bundleSignature = deps.keyring.signPayload(bundleUnsigned);
  const bundle: VeieEvidenceBundle = {
    ...bundleUnsigned,
    bundleSignature,
  };

  deps.storage?.saveBundle(bundle);
  if (params.files && Object.keys(params.files).length > 0) {
    deps.storage?.saveWorkspaceSnapshot({
      sourceSnapshotId: sourceCapture.sourceSnapshotId,
      commitSha: sourceCapture.commitSha,
      files: { ...params.files },
      testCases: params.testCases,
      savedAt: new Date().toISOString(),
    });
  }
  bundle.evaluation.auditTrail.forEach((evt) => deps.storage?.appendAuditLog(evt));

  let credential: VeieSignedCredential | undefined;
  if (params.issueCredential !== false) {
    const year = new Date().getFullYear();
    const credentialId = `VI-VEIE-${year}-${sha256Hex(`${bundleId}|${sourceCapture.commitSha}|${merkleTree.rootHash}`).slice(0, 8).toUpperCase()}`;
    const credPayload: VeieSignedCredentialPayload = {
      schemaVersion: VEIE_SCHEMA_VERSION,
      credentialId,
      studentName: params.studentName,
      studentIdentifier: params.studentIdentifier,
      domainId: params.domainId,
      domainName: params.domainName,
      rubricVersion: params.rubricVersion,
      ...(params.assessmentId ? { assessmentId: params.assessmentId } : {}),
      ...(typeof params.assessmentVersion === 'number'
        ? { assessmentVersion: params.assessmentVersion }
        : {}),
      ...(params.assessmentDigest ? { assessmentDigest: params.assessmentDigest } : {}),
      commitSha: sourceCapture.commitSha,
      repositoryUrl: sourceCapture.repositoryUrl,
      sourceSnapshotId: sourceCapture.sourceSnapshotId,
      merkleRoot: merkleTree.rootHash,
      bundleId,
      verifiedExecutionScore: evaluation.verifiedExecutionScore,
      maxExecutionScore: evaluation.maxExecutionScore,
      issuedAt: new Date().toISOString(),
      status: 'valid',
    };

    const credSignature = deps.keyring.signPayload(credPayload);
    credential = {
      payload: credPayload,
      signature: credSignature,
      publicBundleSummary: {
        totalTests: evidenceLeaves.length,
        executedTests: selectivePlan.testsToExecute.length,
        reusedTests: selectivePlan.testsEligibleForReuse.length,
        passedTests: evidenceLeaves.filter((l) => l.passed).length,
        hiddenTestsTotal: hiddenTestSummary?.totalHiddenTests || 0,
        hiddenTestsPassed: hiddenTestSummary?.passedHiddenTests || 0,
        evidenceLeaves,
        inclusionProofs: merkleTree.inclusionProofs,
        requirementMappings: evaluation.requirementMappings,
      },
    };
    deps.storage?.saveCredential(credential);
    deps.storage?.appendAuditLog({
      eventId: `veie-evt-${sha256Hex(`${credentialId}|issued`).slice(0, 12)}`,
      timestamp: new Date().toISOString(),
      actorType: 'system',
      actorId: 'veie-credential-issuer',
      action: 'CREDENTIAL_ISSUED',
      details: `Issued Ed25519-signed credential ${credentialId} (Score: ${evaluation.verifiedExecutionScore}/${evaluation.maxExecutionScore}).`,
      digestRef: merkleTree.rootHash,
    });
  }

  return {
    sourceCapture,
    sourceDiff,
    dependencyGraph,
    bundle,
    credential,
    sandboxExecutions,
  };
}
