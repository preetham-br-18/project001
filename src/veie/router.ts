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

export interface VeieRouterDeps {
  requireAuth: express.RequestHandler;
  requireAdmin: express.RequestHandler;
  keyring?: VeieKeyringManager;
  storage?: VeieStorage;
  getSandboxRunnerUrl?: () => string | undefined;
}

export function createVeieRouter(deps: VeieRouterDeps): {
  router: express.Router;
  keyring: VeieKeyringManager;
  storage: VeieStorage;
} {
  const router = express.Router();
  const keyring = deps.keyring || new VeieKeyringManager();
  const storage = deps.storage || new VeieStorage();

  const resolveRunnerUrl = () => deps.getSandboxRunnerUrl?.() || process.env.SANDBOX_RUNNER_URL;

  // Public non-sensitive VEIE engine metadata & public verification keys
  router.get('/status', async (_req, res) => {
    try {
      const health = await checkSandboxRunnerHealth(resolveRunnerUrl());
      return res.json({
        schemaVersion: VEIE_SCHEMA_VERSION,
        signatureVersion: VEIE_SIGNATURE_VERSION,
        sandboxHealth: health,
        publicKeys: keyring.getPublicKeys(),
        metrics: {
          issuedCredentials: storage.listCredentials().length,
          evidenceBundles: storage.listBundles().length,
          benchmarksCompleted: storage.listBenchmarks().length,
        },
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Unable to inspect VEIE status.' });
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

  // Execute VEIE Assessment Pipeline (Strictly uses isolated external sandbox runner)
  router.post('/evaluate', deps.requireAuth, async (req, res) => {
    try {
      const authUser = (req as any).authUser;
      const isAdminCaller = Boolean((req as any).isAdminCaller);
      const body = req.body || {};

      if (!body.repositoryUrl || !Array.isArray(body.testCases) || !Array.isArray(body.rubricRequirements)) {
        return res.status(400).json({
          error: 'repositoryUrl, testCases, and rubricRequirements are required.',
        });
      }

      // Only admins may supply custom deterministic hidden seeds or pre-approved human overrides
      if (!isAdminCaller && (body.deterministicHiddenSeed || body.humanApproval)) {
        return res.status(403).json({
          error: 'Only administrators may override human approval decisions or hidden seed parameters.',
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

      const opaqueStudentId =
        isAdminCaller && typeof body.studentIdentifier === 'string' && body.studentIdentifier.trim()
          ? body.studentIdentifier.trim()
          : `stu_${sha256Hex(`virintern-opaque:${authUser?.uid || 'anonymous'}`).slice(0, 12)}`;

      const result = await runVeieAssessmentPipeline(
        {
          submissionId: String(body.submissionId || `veie-sub-${Date.now()}`),
          studentIdentifier: opaqueStudentId,
          studentName: String(body.studentName || authUser?.name || 'VirIntern Candidate'),
          domainId: String(body.domainId || 'software-engineering'),
          domainName: String(body.domainName || 'Software Engineering'),
          rubricVersion: String(body.rubricVersion || 'veie-rubric-1.0'),
          repositoryUrl: String(body.repositoryUrl),
          commitSha: body.commitSha ? String(body.commitSha) : undefined,
          gitHubRef: body.gitHubRef ? String(body.gitHubRef) : undefined,
          branchHint: body.branchHint ? String(body.branchHint) : undefined,
          files: body.files,
          testCases: body.testCases,
          rubricRequirements: body.rubricRequirements,
          includeHiddenTests: Boolean(body.includeHiddenTests),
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

      return res.json({
        success: true,
        sourceCapture: result.sourceCapture,
        sourceDiff: result.sourceDiff,
        dependencyGraph: result.dependencyGraph,
        bundle: result.bundle,
        credential: result.credential,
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

  // Admin: Comprehensive VEIE Overview (Credentials, Bundles, Keyring, Benchmarks, Audit)
  router.get('/admin/overview', deps.requireAdmin, async (_req, res) => {
    try {
      const sandboxHealth = await checkSandboxRunnerHealth(resolveRunnerUrl());
      return res.json({
        schemaVersion: VEIE_SCHEMA_VERSION,
        signatureVersion: VEIE_SIGNATURE_VERSION,
        sandboxHealth,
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
