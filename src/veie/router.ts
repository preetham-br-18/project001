import express from 'express';
import {
  VEIE_SCHEMA_VERSION,
  VEIE_SIGNATURE_VERSION,
} from './types.ts';
import { VeieKeyringManager } from './cryptoEvidence.ts';
import { VeieStorage } from './storage.ts';
import { checkSandboxRunnerHealth } from './sandboxClient.ts';
import { runVeieAssessmentPipeline } from './pipeline.ts';
import {
  performControlledRerun,
  verifyVeieCredential,
} from './verification.ts';
import { runResubmissionBenchmarkSuite } from './benchmark.ts';
import { sha256Hex } from './sourceCapture.ts';
import {
  type AssessmentStatus,
  appendAssessmentVersion,
  compileHiddenTestDefinitions,
  createAssessmentDefinition,
  resolveAssessmentVersion,
  toPublicAssessmentSummary,
} from './assessments.ts';
import { analyzeSubmissionIntegrity } from './integrityAnalysis.ts';

export interface VeieRouterDeps {
  requireAuth: express.RequestHandler;
  requireAdmin: express.RequestHandler;
  keyring?: VeieKeyringManager;
  storage?: VeieStorage;
  getSandboxRunnerUrl?: () => string | undefined;
  /** Enforces server-controlled versioned assessments for non-admin evaluations (defaults to true) */
  strictServerAssessments?: boolean;
  /** Optional Express rate limiter middleware applied across VEIE endpoints */
  rateLimiter?: express.RequestHandler;
}

export function createVeieRouter(deps: VeieRouterDeps): {
  router: express.Router;
  keyring: VeieKeyringManager;
  storage: VeieStorage;
} {
  const router = express.Router();
  const keyring = deps.keyring || new VeieKeyringManager();
  const storage = deps.storage || new VeieStorage();
  const strictServerAssessments =
    deps.strictServerAssessments !== undefined
      ? deps.strictServerAssessments
      : process.env.VEIE_STRICT_SERVER_ASSESSMENTS !== 'false';

  const resolveRunnerUrl = () => deps.getSandboxRunnerUrl?.() || process.env.SANDBOX_RUNNER_URL;

  if (deps.rateLimiter) {
    router.use(deps.rateLimiter);
  }

  // Public non-sensitive VEIE engine metadata, durability mode & public verification keys
  router.get('/status', async (_req, res) => {
    try {
      const health = await checkSandboxRunnerHealth(resolveRunnerUrl());
      const storageMode = storage.getStorageMode();
      const keyringMode = keyring.getKeyringMode();
      const warnings = [storage.getDurabilityWarning(), keyring.getKeyringWarning()].filter(
        Boolean
      ) as string[];
      const publishedAssessments = storage
        .listAssessments()
        .filter((a) => a.status === 'published').length;

      return res.json({
        schemaVersion: VEIE_SCHEMA_VERSION,
        signatureVersion: VEIE_SIGNATURE_VERSION,
        sandboxHealth: health,
        storageMode,
        keyringMode,
        durabilityWarnings: warnings,
        strictServerAssessments,
        publicKeys: keyring.getPublicKeys(),
        metrics: {
          issuedCredentials: storage.listCredentials().length,
          evidenceBundles: storage.listBundles().length,
          benchmarksCompleted: storage.listBenchmarks().length,
          publishedAssessments,
        },
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Unable to inspect VEIE status.' });
    }
  });

  // Public/Student-Safe Published Assessment Catalog (strips ALL hidden test definitions & seeds)
  router.get('/assessments', (_req, res) => {
    try {
      const items = storage
        .listAssessments()
        .filter((a) => a.status === 'published')
        .map((a) => toPublicAssessmentSummary(a))
        .filter((x): x is NonNullable<typeof x> => Boolean(x));
      return res.json({ assessments: items });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Unable to load assessments.' });
    }
  });

  // Public/Student-Safe Single Published Assessment Definition (zero hidden tests leaked)
  router.get('/assessments/:assessmentId', (req, res) => {
    try {
      const assessmentId = String(req.params.assessmentId || '').trim();
      const versionParam = req.query.version ? Number(req.query.version) : undefined;
      const def = storage.getAssessment(assessmentId);
      if (!def || def.status !== 'published') {
        return res.status(404).json({ error: 'Published assessment not found.' });
      }
      const summary = toPublicAssessmentSummary(def, versionParam);
      if (!summary) {
        return res.status(404).json({ error: 'Requested assessment version not found.' });
      }
      return res.json({ assessment: summary });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Unable to load assessment.' });
    }
  });

  // Module 7: Public Zero-PII Independent Verification Endpoint
  router.get('/verify/:credentialId', (req, res) => {
    try {
      const credentialId = decodeURIComponent(String(req.params.credentialId || '')).trim();
      if (!credentialId) {
        return res.status(400).json({ error: 'Credential ID is required.' });
      }
      const credential = storage.getCredential(credentialId);
      const bundle = credential ? storage.getBundle(credential.payload.bundleId) : undefined;
      const report = verifyVeieCredential({
        credentialId,
        credential,
        keyring,
        bundle,
      });

      if (!credential) {
        return res.status(404).json({ report });
      }

      return res.json({
        report,
        publicBundleSummary: credential.publicBundleSummary,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Verification failed.' });
    }
  });

  // Admin Controlled Sandbox Rerun for Credential Reproducibility Verification
  router.post('/verify/:credentialId/rerun', deps.requireAdmin, async (req, res) => {
    try {
      const credentialId = decodeURIComponent(String(req.params.credentialId || '')).trim();
      const credential = storage.getCredential(credentialId);
      if (!credential) {
        return res.status(404).json({ error: 'VEIE credential not found.' });
      }
      const snapshot = storage.getWorkspaceSnapshot(credential.payload.sourceSnapshotId);
      if (!snapshot) {
        return res.status(409).json({
          error: 'Workspace files snapshot not stored locally for controlled rerun.',
        });
      }
      const health = await checkSandboxRunnerHealth(resolveRunnerUrl());
      if (!health.available) {
        return res.status(503).json({
          error: health.reason || 'Isolated sandbox runner service unavailable.',
        });
      }

      const rerunReport = await performControlledRerun({
        credential,
        files: snapshot.files,
        testCases: snapshot.testCases,
        environmentImage: health.environmentImage,
        sandboxRunnerUrl: resolveRunnerUrl(),
      });

      storage.appendAuditLog({
        eventId: `veie-evt-${sha256Hex(`${credentialId}|rerun|${Date.now()}`).slice(0, 12)}`,
        timestamp: new Date().toISOString(),
        actorType: 'verifier',
        actorId: (req as any).authUser?.uid || 'admin',
        action: 'CONTROLLED_RERUN_EXECUTED',
        details: `Controlled sandbox rerun for ${credentialId}: allMatchedOriginalDigests=${rerunReport.allMatchedOriginalDigests}.`,
        digestRef: credential.payload.merkleRoot,
      });

      return res.json({ rerunReport });
    } catch (err: any) {
      const msg = String(err?.message || 'Controlled rerun failed.');
      const status = msg.includes('SANDBOX_RUNNER_URL') || msg.includes('unavailable') ? 503 : 500;
      return res.status(status).json({ error: msg });
    }
  });

  // Execute VEIE Assessment Pipeline (Strictly uses server-controlled definitions for students & isolated sandbox)
  router.post('/evaluate', deps.requireAuth, async (req, res) => {
    try {
      const authUser = (req as any).authUser;
      const isAdminCaller = Boolean((req as any).isAdminCaller);
      const body = req.body || {};

      if (!body.repositoryUrl) {
        return res.status(400).json({ error: 'repositoryUrl is required.' });
      }

      // Only admins may supply custom deterministic hidden seeds, hidden test definitions, or human overrides
      if (
        !isAdminCaller &&
        (body.deterministicHiddenSeed || body.humanApproval || body.hiddenTestDefinitions)
      ) {
        return res.status(403).json({
          error:
            'Only administrators may supply hidden test definitions, hidden seeds, or human approval overrides.',
        });
      }

      // Strict anti-tampering rule: students CANNOT define their own testCases or rubricRequirements
      if (
        strictServerAssessments &&
        !isAdminCaller &&
        (body.testCases !== undefined || body.rubricRequirements !== undefined)
      ) {
        return res.status(403).json({
          error:
            'Client-supplied testCases and rubricRequirements are not accepted for student evaluations. Submit using a published server assessmentId instead.',
        });
      }

      let resolvedAssessmentId: string | undefined;
      let resolvedAssessmentVersion: number | undefined;
      let resolvedAssessmentDigest: string | undefined;
      let resolvedTestCases = body.testCases;
      let resolvedRubricRequirements = body.rubricRequirements;
      let resolvedRubricVersion = String(body.rubricVersion || 'veie-rubric-1.0');
      let resolvedDomainId = String(body.domainId || 'software-engineering');
      let resolvedDomainName = String(body.domainName || 'Software Engineering');
      let resolvedIncludeHidden = Boolean(body.includeHiddenTests);
      let resolvedHiddenDefs = undefined;

      const requestedAssessmentId =
        typeof body.assessmentId === 'string' && body.assessmentId.trim()
          ? body.assessmentId.trim()
          : '';

      if (requestedAssessmentId || (strictServerAssessments && !isAdminCaller)) {
        if (!requestedAssessmentId) {
          return res.status(400).json({
            error:
              'assessmentId is required. Select a published server-controlled assessment from GET /api/veie/assessments.',
          });
        }
        const def = storage.getAssessment(requestedAssessmentId);
        if (!def || (!isAdminCaller && def.status !== 'published')) {
          return res.status(404).json({
            error: 'Published server-controlled assessment not found.',
          });
        }
        const requestedVer =
          body.assessmentVersion !== undefined ? Number(body.assessmentVersion) : undefined;
        const ver = resolveAssessmentVersion(def, requestedVer);
        if (!ver) {
          return res.status(404).json({
            error: 'Requested immutable assessment version not found.',
          });
        }

        resolvedAssessmentId = def.assessmentId;
        resolvedAssessmentVersion = ver.version;
        resolvedAssessmentDigest = ver.assessmentDigest;
        resolvedTestCases = ver.publicTests;
        resolvedRubricRequirements = ver.rubricRequirements;
        resolvedRubricVersion = ver.rubricVersion;
        resolvedDomainId = ver.domainId;
        resolvedDomainName = ver.domainName;
        // Mandatory hidden tests are strictly controlled by the server assessment definition
        resolvedIncludeHidden = ver.mandatoryHiddenTests || Boolean(body.includeHiddenTests);
        resolvedHiddenDefs = compileHiddenTestDefinitions(ver);
      } else if (!Array.isArray(resolvedTestCases) || !Array.isArray(resolvedRubricRequirements)) {
        return res.status(400).json({
          error: 'repositoryUrl, testCases, and rubricRequirements are required.',
        });
      }

      const health = await checkSandboxRunnerHealth(resolveRunnerUrl());
      if (!health.available) {
        return res.status(503).json({
          error:
            health.reason ||
            'Isolated sandbox runner service is unavailable. Execution cannot run inside the API process.',
        });
      }

      const submissionId = String(body.submissionId || `veie-sub-${Date.now()}`);
      const opaqueStudentId =
        isAdminCaller && typeof body.studentIdentifier === 'string' && body.studentIdentifier.trim()
          ? body.studentIdentifier.trim()
          : `stu_${sha256Hex(`virintern-opaque:${authUser?.uid || 'anonymous'}`).slice(0, 12)}`;

      const result = await runVeieAssessmentPipeline(
        {
          submissionId,
          studentIdentifier: opaqueStudentId,
          studentName: String(body.studentName || authUser?.name || 'VirIntern Candidate'),
          domainId: resolvedDomainId,
          domainName: resolvedDomainName,
          rubricVersion: resolvedRubricVersion,
          assessmentId: resolvedAssessmentId,
          assessmentVersion: resolvedAssessmentVersion,
          assessmentDigest: resolvedAssessmentDigest,
          repositoryUrl: String(body.repositoryUrl),
          commitSha: body.commitSha ? String(body.commitSha) : undefined,
          gitHubRef: body.gitHubRef ? String(body.gitHubRef) : undefined,
          branchHint: body.branchHint ? String(body.branchHint) : undefined,
          files: body.files,
          testCases: resolvedTestCases,
          rubricRequirements: resolvedRubricRequirements,
          includeHiddenTests: resolvedIncludeHidden,
          hiddenTestDefinitions: resolvedHiddenDefs,
          deterministicHiddenSeed: isAdminCaller ? body.deterministicHiddenSeed : undefined,
          baselineBundleId: body.baselineBundleId ? String(body.baselineBundleId) : undefined,
          explicitFullRerun: Boolean(body.explicitFullRerun),
          qualitativeFeedback: body.qualitativeFeedback,
          humanApproval: isAdminCaller ? body.humanApproval : undefined,
          sandboxRunnerUrl: resolveRunnerUrl(),
          issueCredential: body.issueCredential !== false,
        },
        { keyring, storage }
      );

      // Run deterministic similarity fingerprinting, contribution metrics, AI-use disclosure & viva prompt generation
      const integrityReport = analyzeSubmissionIntegrity({
        submissionId,
        studentIdentifier: opaqueStudentId,
        assessmentId: resolvedAssessmentId,
        commitSha: result.sourceCapture.commitSha,
        files: body.files && typeof body.files === 'object' ? body.files : {},
        priorFingerprints: storage.listCodeFingerprints(),
        aiDisclosure: body.aiDisclosure,
      });
      storage.saveCodeFingerprint(integrityReport.fingerprint);

      if (integrityReport.similarity.flaggedForReview) {
        storage.appendAuditLog({
          eventId: `veie-evt-${sha256Hex(`${submissionId}|similarity|${Date.now()}`).slice(0, 12)}`,
          timestamp: new Date().toISOString(),
          actorType: 'system',
          actorId: 'veie-integrity-analyzer',
          action: 'SIMILARITY_FLAGGED_FOR_REVIEW',
          details: `Submission ${submissionId} matched ${integrityReport.similarity.maxSimilarityPct}% shingle similarity against prior submission (threshold ${integrityReport.similarity.thresholdPct}%).`,
          digestRef: result.bundle.merkleRoot,
        });
      }

      return res.json({
        success: true,
        sourceCapture: result.sourceCapture,
        sourceDiff: result.sourceDiff,
        dependencyGraph: result.dependencyGraph,
        bundle: result.bundle,
        credential: result.credential,
        integritySummary: {
          contribution: integrityReport.contribution,
          similarity: integrityReport.similarity,
          aiDisclosure: integrityReport.aiDisclosure,
          vivaPrompts: integrityReport.vivaPrompts,
        },
      });
    } catch (err: any) {
      const msg = String(err?.message || 'VEIE evaluation failed.');
      if (msg.includes('SANDBOX_RUNNER_URL') || msg.includes('unavailable')) {
        return res.status(503).json({ error: msg });
      }
      if (
        msg.includes('Mutable') ||
        msg.includes('GitHub') ||
        msg.includes('required') ||
        msg.includes('Invalid')
      ) {
        return res.status(400).json({ error: msg });
      }
      return res.status(500).json({ error: msg });
    }
  });

  // Admin: List ALL server-controlled assessments (metadata only; hidden test bodies available via single get)
  router.get('/admin/assessments', deps.requireAdmin, (_req, res) => {
    const assessments = storage.listAssessments().map((a) => ({
      assessmentId: a.assessmentId,
      slug: a.slug,
      status: a.status,
      latestVersion: a.latestVersion,
      createdAt: a.createdAt,
      updatedAt: a.updatedAt,
      createdByUid: a.createdByUid,
      versions: a.versions.map((v) => ({
        version: v.version,
        rubricVersion: v.rubricVersion,
        title: v.title,
        domainId: v.domainId,
        domainName: v.domainName,
        passingScorePct: v.passingScorePct,
        mandatoryHiddenTests: v.mandatoryHiddenTests,
        publicTestCount: v.publicTests.length,
        hiddenTestCount: v.hiddenTests.length,
        assessmentDigest: v.assessmentDigest,
        createdAt: v.createdAt,
        createdByUid: v.createdByUid,
        changeNote: v.changeNote,
      })),
    }));
    return res.json({ assessments });
  });

  // Admin: Create a new server-controlled immutable assessment definition
  router.post('/admin/assessments', deps.requireAdmin, (req, res) => {
    try {
      const body = req.body || {};
      const actorUid = String((req as any).authUser?.uid || 'admin');
      const created = createAssessmentDefinition({
        assessmentId: body.assessmentId ? String(body.assessmentId) : undefined,
        slug: body.slug ? String(body.slug) : undefined,
        status: (['draft', 'published', 'archived'].includes(body.status)
          ? body.status
          : 'draft') as AssessmentStatus,
        createdByUid: actorUid,
        initialVersion: {
          rubricVersion: body.rubricVersion,
          title: body.title,
          description: body.description,
          domainId: body.domainId,
          domainName: body.domainName,
          passingScorePct: body.passingScorePct,
          mandatoryHiddenTests: body.mandatoryHiddenTests,
          publicTests: body.publicTests,
          rubricRequirements: body.rubricRequirements,
          hiddenTests: body.hiddenTests,
          changeNote: body.changeNote,
        },
      });
      storage.saveAssessment(created);
      storage.appendAuditLog({
        eventId: `veie-evt-${sha256Hex(`${created.assessmentId}|create|${Date.now()}`).slice(0, 12)}`,
        timestamp: new Date().toISOString(),
        actorType: 'admin',
        actorId: actorUid,
        action: 'ASSESSMENT_CREATED',
        details: `Created server-controlled assessment ${created.assessmentId} v1 (${created.status}).`,
        digestRef: created.versions[0]?.assessmentDigest,
      });
      return res.status(201).json({ assessment: toPublicAssessmentSummary(created) });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || 'Unable to create assessment.' });
    }
  });

  // Admin: Append a new immutable version to an existing assessment (never mutates prior versions)
  router.post('/admin/assessments/:assessmentId/versions', deps.requireAdmin, (req, res) => {
    try {
      const assessmentId = String(req.params.assessmentId || '').trim();
      const existing = storage.getAssessment(assessmentId);
      if (!existing) {
        return res.status(404).json({ error: 'Assessment not found.' });
      }
      const actorUid = String((req as any).authUser?.uid || 'admin');
      const body = req.body || {};
      const updated = appendAssessmentVersion(
        existing,
        {
          rubricVersion: body.rubricVersion,
          title: body.title,
          description: body.description,
          domainId: body.domainId,
          domainName: body.domainName,
          passingScorePct: body.passingScorePct,
          mandatoryHiddenTests: body.mandatoryHiddenTests,
          publicTests: body.publicTests,
          rubricRequirements: body.rubricRequirements,
          hiddenTests: body.hiddenTests,
          changeNote: body.changeNote,
        },
        actorUid
      );
      storage.saveAssessment(updated);
      const latestVer = updated.versions[updated.versions.length - 1];
      storage.appendAuditLog({
        eventId: `veie-evt-${sha256Hex(`${assessmentId}|v${updated.latestVersion}|${Date.now()}`).slice(0, 12)}`,
        timestamp: new Date().toISOString(),
        actorType: 'admin',
        actorId: actorUid,
        action: 'ASSESSMENT_VERSION_PUBLISHED',
        details: `Added immutable version v${updated.latestVersion} to assessment ${assessmentId}.`,
        digestRef: latestVer?.assessmentDigest,
      });
      return res.status(201).json({ assessment: toPublicAssessmentSummary(updated) });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || 'Unable to publish new version.' });
    }
  });

  // Admin: Update assessment lifecycle status (draft | published | archived)
  router.patch('/admin/assessments/:assessmentId/status', deps.requireAdmin, (req, res) => {
    try {
      const assessmentId = String(req.params.assessmentId || '').trim();
      const nextStatus = String(req.body?.status || '').trim() as AssessmentStatus;
      if (!['draft', 'published', 'archived'].includes(nextStatus)) {
        return res.status(400).json({ error: 'status must be draft, published, or archived.' });
      }
      const existing = storage.getAssessment(assessmentId);
      if (!existing) {
        return res.status(404).json({ error: 'Assessment not found.' });
      }
      const updated = {
        ...existing,
        status: nextStatus,
        updatedAt: new Date().toISOString(),
      };
      storage.saveAssessment(updated);
      storage.appendAuditLog({
        eventId: `veie-evt-${sha256Hex(`${assessmentId}|status|${nextStatus}|${Date.now()}`).slice(0, 12)}`,
        timestamp: new Date().toISOString(),
        actorType: 'admin',
        actorId: String((req as any).authUser?.uid || 'admin'),
        action: 'ASSESSMENT_STATUS_CHANGED',
        details: `Changed assessment ${assessmentId} status from ${existing.status} to ${nextStatus}.`,
      });
      return res.json({ assessment: toPublicAssessmentSummary(updated) });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Unable to update assessment status.' });
    }
  });

  // Admin: Comprehensive VEIE Overview (Credentials, Bundles, Keyring, Benchmarks, Audit, Durability)
  router.get('/admin/overview', deps.requireAdmin, async (_req, res) => {
    try {
      const sandboxHealth = await checkSandboxRunnerHealth(resolveRunnerUrl());
      const warnings = [storage.getDurabilityWarning(), keyring.getKeyringWarning()].filter(
        Boolean
      ) as string[];
      return res.json({
        schemaVersion: VEIE_SCHEMA_VERSION,
        signatureVersion: VEIE_SIGNATURE_VERSION,
        sandboxHealth,
        storageMode: storage.getStorageMode(),
        keyringMode: keyring.getKeyringMode(),
        durabilityWarnings: warnings,
        strictServerAssessments,
        assessmentsCount: storage.listAssessments().length,
        publicKeys: keyring.getPublicKeys(),
        credentials: storage.listCredentials(),
        bundles: storage.listBundles(),
        hiddenCommitments: storage.listHiddenCommitments(),
        benchmarks: storage.listBenchmarks(),
        auditLogs: storage.listAuditLogs(),
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Unable to load VEIE admin overview.' });
    }
  });

  // Admin: Inspect specific Evidence Bundle
  router.get('/admin/bundles/:bundleId', deps.requireAdmin, (req, res) => {
    const bundle = storage.getBundle(String(req.params.bundleId || ''));
    if (!bundle) {
      return res.status(404).json({ error: 'VEIE evidence bundle not found.' });
    }
    return res.json({ bundle });
  });

  // Admin: Rotate Ed25519 Signing Key
  router.post('/admin/keys/rotate', deps.requireAdmin, (req, res) => {
    try {
      const nextKey = keyring.rotateKey();
      storage.appendAuditLog({
        eventId: `veie-evt-${sha256Hex(`${nextKey.keyId}|rotate|${Date.now()}`).slice(0, 12)}`,
        timestamp: new Date().toISOString(),
        actorType: 'admin',
        actorId: (req as any).authUser?.uid || 'admin',
        action: 'SIGNING_KEY_ROTATED',
        details: `Rotated Ed25519 signing key; new active keyId=${nextKey.keyId}.`,
        digestRef: nextKey.keyId,
      });
      return res.json({
        activeKey: nextKey,
        publicKeys: keyring.getPublicKeys(),
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Key rotation failed.' });
    }
  });

  // Admin: Revoke Ed25519 Signing Key
  router.post('/admin/keys/:keyId/revoke', deps.requireAdmin, (req, res) => {
    try {
      const keyId = String(req.params.keyId || '').trim();
      const revoked = keyring.revokeKey(keyId);
      storage.appendAuditLog({
        eventId: `veie-evt-${sha256Hex(`${keyId}|revoke|${Date.now()}`).slice(0, 12)}`,
        timestamp: new Date().toISOString(),
        actorType: 'admin',
        actorId: (req as any).authUser?.uid || 'admin',
        action: 'SIGNING_KEY_REVOKED',
        details: `Revoked Ed25519 signing key ${keyId}; replacement active key issued.`,
        digestRef: keyId,
      });
      return res.json({
        revokedKey: revoked,
        publicKeys: keyring.getPublicKeys(),
      });
    } catch (err: any) {
      return res.status(404).json({ error: err?.message || 'Signing key not found.' });
    }
  });

  // Admin: Revoke VEIE Credential
  router.post('/admin/credentials/:credentialId/revoke', deps.requireAdmin, (req, res) => {
    try {
      const credentialId = String(req.params.credentialId || '').trim();
      const reason = String(req.body?.reason || 'Revoked by administrator review.').trim();
      const existing = storage.getCredential(credentialId);
      if (!existing) {
        return res.status(404).json({ error: 'Credential not found.' });
      }
      const updatedPayload = {
        ...existing.payload,
        status: 'revoked' as const,
        revokedReason: reason,
      };
      const updatedSig = keyring.signPayload(updatedPayload);
      const updatedCred = {
        ...existing,
        payload: updatedPayload,
        signature: updatedSig,
      };
      storage.saveCredential(updatedCred);
      storage.appendAuditLog({
        eventId: `veie-evt-${sha256Hex(`${credentialId}|revoked|${Date.now()}`).slice(0, 12)}`,
        timestamp: new Date().toISOString(),
        actorType: 'admin',
        actorId: (req as any).authUser?.uid || 'admin',
        action: 'CREDENTIAL_REVOKED',
        details: `Revoked VEIE credential ${credentialId}: ${reason}`,
        digestRef: existing.payload.merkleRoot,
      });
      return res.json({ credential: updatedCred });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Credential revocation failed.' });
    }
  });

  // Admin: Run Live Paired A/B Resubmission Benchmark & Tamper Injection Suite
  router.post('/admin/benchmarks/run', deps.requireAdmin, async (_req, res) => {
    try {
      const report = await runResubmissionBenchmarkSuite({
        sandboxRunnerUrl: resolveRunnerUrl(),
        storage,
      });
      return res.json({ report });
    } catch (err: any) {
      const msg = String(err?.message || 'Benchmark suite failed.');
      const status = msg.includes('SANDBOX_RUNNER_URL') || msg.includes('reachable') ? 503 : 500;
      return res.status(status).json({ error: msg });
    }
  });

  return { router, keyring, storage };
}
