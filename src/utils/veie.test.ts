import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import express from 'express';
import http from 'node:http';
import crypto from 'node:crypto';
import {
  captureImmutableWorkspaceSnapshot,
  computeSourceTreeDiff,
  parseGitHubRepoReference,
  resolveGitHubCommitSnapshot,
  sha256Hex,
} from '../veie/sourceCapture.ts';
import {
  buildDependencyGraph,
  computeTestDependencyFingerprints,
  planSelectiveExecution,
} from '../veie/dependencyGraph.ts';
import {
  VeieKeyringManager,
  buildEvidenceLeaf,
  buildMerkleTree,
  verifyMerkleInclusionProof,
} from '../veie/cryptoEvidence.ts';
import { evaluateRubricWithEvidence } from '../veie/evidenceScoring.ts';
import { prepareHiddenRandomizedTests } from '../veie/hiddenTesting.ts';
import { runVeieAssessmentPipeline } from '../veie/pipeline.ts';
import { performControlledRerun, verifyVeieCredential } from '../veie/verification.ts';
import { runResubmissionBenchmarkSuite } from '../veie/benchmark.ts';
import {
  checkSandboxRunnerHealth,
  executeInIsolatedSandbox,
  DEFAULT_SANDBOX_LIMITS,
} from '../veie/sandboxClient.ts';
import { VeieStorage } from '../veie/storage.ts';
import { createVeieRouter } from '../veie/router.ts';
import type { IsolatedTestCaseSpec, RubricRequirementSpec } from '../veie/types.ts';

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

async function waitForHealth(url: string, timeoutMs = 15000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const resp = await fetch(`${url}/health`);
      if (resp.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Sandbox runner did not become healthy at ${url}`);
}

const SAMPLE_FILES_V1: Record<string, string> = {
  'package.json': JSON.stringify({ name: 'sample-order-app', version: '1.0.0', type: 'module', main: 'src/order.mjs' }),
  'package-lock.json': JSON.stringify({ lockfileVersion: 3, name: 'sample-order-app' }),
  'src/math.mjs': `export function round2(n) { return Math.round(n * 100) / 100; }`,
  'src/order.mjs': `import { round2 } from './math.mjs';
export function processOrder({ qty, unitPrice, coupon }) {
  const discount = coupon === 'SAVE10' ? 0.9 : 1;
  return { total: round2(qty * unitPrice * discount) };
}`,
  'src/formatter.mjs': `export function formatUsd(n) { return '$' + Number(n).toFixed(2); }`,
  'tests/order.test.mjs': `import assert from 'node:assert/strict';
import { processOrder } from '../src/order.mjs';
assert.equal(processOrder({ qty: 2, unitPrice: 50, coupon: 'SAVE10' }).total, 90);
console.log('ORDER_OK');`,
  'tests/formatter.test.mjs': `import assert from 'node:assert/strict';
import { formatUsd } from '../src/formatter.mjs';
assert.equal(formatUsd(12.5), '$12.50');
console.log('FORMAT_OK');`,
};

const SAMPLE_TESTS: IsolatedTestCaseSpec[] = [
  {
    testId: 'test-order',
    testVersion: '1.0.0',
    title: 'Order Calculation Suite',
    entryFile: 'tests/order.test.mjs',
    command: 'node',
    args: ['tests/order.test.mjs'],
    rubricRequirementId: 'req-order-logic',
  },
  {
    testId: 'test-formatter',
    testVersion: '1.0.0',
    title: 'Currency Formatter Suite',
    entryFile: 'tests/formatter.test.mjs',
    command: 'node',
    args: ['tests/formatter.test.mjs'],
    rubricRequirementId: 'req-formatting',
  },
];

const SAMPLE_RUBRIC: RubricRequirementSpec[] = [
  {
    requirementId: 'req-order-logic',
    title: 'Discount & Pricing Correctness',
    maxPoints: 60,
    requiredTestIds: ['test-order'],
    minPassRatio: 1,
  },
  {
    requirementId: 'req-formatting',
    title: 'Output Currency Formatting',
    maxPoints: 40,
    requiredTestIds: ['test-formatter'],
    minPassRatio: 1,
  },
];

describe('VirIntern Evidence Integrity Engine (VEIE) R&D Suite', () => {
  let sandboxProc: ChildProcess;
  let sandboxUrl: string;
  const sandboxToken = 'veie-test-runner-token-9941';

  before(async () => {
    const port = await getFreePort();
    sandboxUrl = `http://127.0.0.1:${port}`;
    const tsxCli = path.resolve(process.cwd(), 'node_modules', 'tsx', 'dist', 'cli.mjs');

    sandboxProc = spawn(process.execPath, [tsxCli, 'sandbox-runner/server.ts'], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        NODE_ENV: 'test',
        SANDBOX_RUNNER_PORT: String(port),
        SANDBOX_RUNNER_TOKEN: sandboxToken,
        VEIE_SANDBOX_IMAGE: 'veie-node22-minimal:test',
        // Canary secrets in sandbox runner parent env to verify child env scrubbing!
        RAZORPAY_KEY_SECRET: 'TOP_SECRET_CANARY_RZP',
        FIREBASE_SERVICE_ACCOUNT_JSON: '{"private_key":"CANARY"}',
        VEIE_SIGNING_PRIVATE_KEY_PEM: 'PRIVATE_KEY_CANARY',
      },
      stdio: 'ignore',
    });

    await waitForHealth(sandboxUrl);
  });

  after(() => {
    if (sandboxProc && !sandboxProc.killed) {
      sandboxProc.kill('SIGKILL');
    }
  });

  it('Module 1: rejects mutable branch names, non-GitHub URLs, and captures immutable commit + diffs', async () => {
    assert.throws(
      () =>
        captureImmutableWorkspaceSnapshot({
          repositoryUrl: 'https://github.com/org/repo',
          commitSha: 'main',
          files: SAMPLE_FILES_V1,
        }),
      /Mutable or invalid commit reference/i
    );

    assert.throws(
      () => parseGitHubRepoReference('https://evil.internal/org/repo', 'main'),
      /authorized/i
    );

    const mockFetch = (async (url: string) => {
      if (url.includes('/commits/')) {
        return new Response(
          JSON.stringify({
            sha: 'abcdef1234567890abcdef1234567890abcdef12',
            commit: { tree: { sha: '1234567890abcdef1234567890abcdef12345678' } },
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          tree: [
            { type: 'blob', path: 'package-lock.json', sha: 'aaa111', size: 42 },
            { type: 'blob', path: 'src/order.mjs', sha: 'bbb222', size: 128 },
          ],
        }),
        { status: 200 }
      );
    }) as typeof fetch;

    const resolved = await resolveGitHubCommitSnapshot({
      repositoryUrl: 'https://github.com/virintern-rd/demo-project',
      ref: 'main',
      fetchImpl: mockFetch,
    });
    assert.equal(resolved.commitSha, 'abcdef1234567890abcdef1234567890abcdef12');
    assert.equal(resolved.branchHint, 'main');
    assert.equal(resolved.fileCount, 2);

    const snap1 = captureImmutableWorkspaceSnapshot({
      repositoryUrl: 'https://github.com/virintern-rd/demo-project',
      commitSha: '1111111111111111111111111111111111111111',
      files: SAMPLE_FILES_V1,
    });
    const snap2 = captureImmutableWorkspaceSnapshot({
      repositoryUrl: 'https://github.com/virintern-rd/demo-project',
      commitSha: '2222222222222222222222222222222222222222',
      files: {
        ...SAMPLE_FILES_V1,
        'package-lock.json': JSON.stringify({ lockfileVersion: 3, bumped: true }),
      },
    });
    const diff = computeSourceTreeDiff(snap1, snap2);
    assert.equal(diff.lockfileChanged, true);
    assert.deepEqual(diff.modifiedFiles, ['package-lock.json']);
  });

  it('Module 2: isolated sandbox rejects unconfigured/unauthenticated requests, scrubs secrets, blocks net modules, and cleans workspace', async () => {
    await assert.rejects(
      () =>
        executeInIsolatedSandbox(
          {
            executionId: 'no-runner',
            commitSha: '1111111111111111111111111111111111111111',
            environmentImage: 'veie-node22-minimal:test',
            testCase: SAMPLE_TESTS[0],
            files: SAMPLE_FILES_V1,
            inputSeedDigest: sha256Hex('seed'),
            limits: DEFAULT_SANDBOX_LIMITS,
          },
          { runnerUrl: '' }
        ),
      /SANDBOX_RUNNER_URL is not configured/i
    );

    // Reject bad bearer token
    await assert.rejects(
      () =>
        executeInIsolatedSandbox(
          {
            executionId: 'bad-token',
            commitSha: '1111111111111111111111111111111111111111',
            environmentImage: 'veie-node22-minimal:test',
            testCase: SAMPLE_TESTS[0],
            files: SAMPLE_FILES_V1,
            inputSeedDigest: sha256Hex('seed'),
            limits: DEFAULT_SANDBOX_LIMITS,
          },
          { runnerUrl: sandboxUrl, runnerToken: 'wrong-token' }
        ),
      /Unauthorized/i
    );

    // Verify environment scrubbing inside real separate sandbox process
    const secretProbeResult = await executeInIsolatedSandbox(
      {
        executionId: 'secret-probe',
        commitSha: '1111111111111111111111111111111111111111',
        environmentImage: 'veie-node22-minimal:test',
        testCase: {
          ...SAMPLE_TESTS[0],
          testId: 'probe-secrets',
          entryFile: 'tests/probe.test.mjs',
          args: ['tests/probe.test.mjs'],
        },
        files: {
          'tests/probe.test.mjs': `
if (process.env.RAZORPAY_KEY_SECRET || process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.VEIE_SIGNING_PRIVATE_KEY_PEM) {
  throw new Error('SECRET_LEAKED_TO_SANDBOX');
}
console.log('SCRUBBED_CLEAN');
`,
        },
        inputSeedDigest: sha256Hex('seed'),
        limits: DEFAULT_SANDBOX_LIMITS,
      },
      { runnerUrl: sandboxUrl, runnerToken: sandboxToken }
    );
    assert.equal(secretProbeResult.passed, true);
    assert.equal(secretProbeResult.workspaceDestroyed, true);
    assert.equal(secretProbeResult.executedInSeparateService, true);
    assert.ok(secretProbeResult.testOutputExcerpt.includes('SCRUBBED_CLEAN'));

    // Verify blocked network / child_process import rejection
    await assert.rejects(
      () =>
        executeInIsolatedSandbox(
          {
            executionId: 'blocked-net',
            commitSha: '1111111111111111111111111111111111111111',
            environmentImage: 'veie-node22-minimal:test',
            testCase: {
              ...SAMPLE_TESTS[0],
              entryFile: 'tests/evil.test.mjs',
              args: ['tests/evil.test.mjs'],
            },
            files: {
              'tests/evil.test.mjs': `import cp from 'node:child_process'; cp.execSync('id');`,
            },
            inputSeedDigest: sha256Hex('seed'),
            limits: DEFAULT_SANDBOX_LIMITS,
          },
          { runnerUrl: sandboxUrl, runnerToken: sandboxToken }
        ),
      /blocked inside VEIE network-restricted sandbox|disallowed module/i
    );
  });

  it('Modules 3-6: dependency graph, selective re-execution, hidden seed commitments, RFC-6962 Merkle proofs, and evidence-constrained scoring', async () => {
    const keyring = new VeieKeyringManager({ storageFilePath: null });
    const storage = new VeieStorage(null);

    // Run V1 full baseline with hidden randomized test
    const v1 = await runVeieAssessmentPipeline(
      {
        submissionId: 'sub-veie-1',
        studentIdentifier: 'stu_opaque_001',
        studentName: 'Aarav Sharma',
        domainId: 'backend',
        domainName: 'Backend Engineering',
        rubricVersion: 'veie-rubric-1.0',
        repositoryUrl: 'https://github.com/virintern-rd/order-service',
        commitSha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        branchHint: 'main',
        files: SAMPLE_FILES_V1,
        testCases: SAMPLE_TESTS,
        rubricRequirements: [
          ...SAMPLE_RUBRIC,
          {
            requirementId: 'req-robustness-hidden',
            title: 'Hidden Randomized Property Checks',
            maxPoints: 20,
            requiredTestIds: ['hidden-randomized-invariants'],
            minPassRatio: 1,
          },
        ],
        includeHiddenTests: true,
        deterministicHiddenSeed: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
        qualitativeFeedback: {
          source: 'AI_ADVISORY',
          modelName: 'advisory-note',
          summary: 'Clean modular code structure.',
          strengths: ['Clear discount helper'],
          improvementSuggestions: [],
        },
        sandboxRunnerUrl: sandboxUrl,
        sandboxRunnerToken: sandboxToken,
      },
      { keyring, storage }
    );

    assert.equal(v1.bundle.evidenceLeaves.length, 3);
    assert.equal(v1.bundle.evaluation.verifiedExecutionScore, 120);
    assert.equal(v1.bundle.evaluation.qualitativeFeedback.cannotManufactureExecutionEvidence, true);
    assert.ok(v1.credential);
    assert.equal(v1.credential.publicBundleSummary.hiddenTestsTotal, 1);
    assert.equal(v1.credential.publicBundleSummary.hiddenTestsPassed, 1);
    // Ensure zero raw hidden seed leaked anywhere in bundle or credential JSON
    assert.equal(
      JSON.stringify(v1.bundle).includes('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'),
      false
    );

    // Resubmit V2 editing ONLY src/formatter.mjs -> MUST reuse test-order, re-run test-formatter!
    const v2Files = {
      ...SAMPLE_FILES_V1,
      'src/formatter.mjs': `export function formatUsd(n) { return 'USD ' + Number(n).toFixed(2); }\n`,
    };
    const v2 = await runVeieAssessmentPipeline(
      {
        submissionId: 'sub-veie-2',
        studentIdentifier: 'stu_opaque_001',
        studentName: 'Aarav Sharma',
        domainId: 'backend',
        domainName: 'Backend Engineering',
        rubricVersion: 'veie-rubric-1.0',
        repositoryUrl: 'https://github.com/virintern-rd/order-service',
        commitSha: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        files: {
          ...v2Files,
          'tests/formatter.test.mjs': `import assert from 'node:assert/strict';
import { formatUsd } from '../src/formatter.mjs';
assert.equal(formatUsd(12.5), 'USD 12.50');
console.log('FORMAT_V2_OK');`,
        },
        testCases: SAMPLE_TESTS,
        rubricRequirements: SAMPLE_RUBRIC,
        baselineBundleId: v1.bundle.bundleId,
        includeHiddenTests: false,
        sandboxRunnerUrl: sandboxUrl,
        sandboxRunnerToken: sandboxToken,
      },
      { keyring, storage }
    );

    assert.deepEqual(v2.bundle.selectivePlan.testsEligibleForReuse, ['test-order']);
    assert.deepEqual(v2.bundle.selectivePlan.testsToExecute, ['test-formatter']);
    const reusedLeaf = v2.bundle.evidenceLeaves.find((l) => l.testId === 'test-order')!;
    const executedLeaf = v2.bundle.evidenceLeaves.find((l) => l.testId === 'test-formatter')!;
    assert.equal(reusedLeaf.executionMode, 'reused_verified');
    assert.equal(executedLeaf.executionMode, 'executed');

    // Dynamic import introduction triggers conservative full invalidation (0 false reuse)
    const snapDyn = captureImmutableWorkspaceSnapshot({
      repositoryUrl: 'https://github.com/virintern-rd/order-service',
      commitSha: 'cccccccccccccccccccccccccccccccccccccccc',
      files: {
        ...v2Files,
        'src/order.mjs': `export async function loadPlugin(name) { return await import(name); }`,
      },
    });
    const dynFiles = {
      ...v2Files,
      'src/order.mjs': `export async function loadPlugin(name) { return await import(name); }`,
    };
    const dynGraph = buildDependencyGraph({
      sourceCapture: snapDyn,
      files: dynFiles,
      testCases: SAMPLE_TESTS,
      environmentFingerprint: v2.dependencyGraph.environmentFingerprint,
      inputSeedsByTestId: {},
    });
    assert.equal(dynGraph.hasDynamicImportRisk, true);
    const dynFps = computeTestDependencyFingerprints({
      graph: dynGraph,
      testCases: SAMPLE_TESTS,
      inputSeedsByTestId: {},
    });
    const dynPlan = planSelectiveExecution({
      sourceCapture: snapDyn,
      graph: dynGraph,
      fingerprints: dynFps,
      sourceDiff: computeSourceTreeDiff(v2.sourceCapture, snapDyn),
      baseline: {
        commitSha: v2.sourceCapture.commitSha,
        environmentFingerprint: v2.dependencyGraph.environmentFingerprint,
        testFingerprints: v2.bundle.testFingerprints,
        evidenceLeaves: v2.bundle.evidenceLeaves,
        inclusionProofs: v2.bundle.inclusionProofs,
        merkleRoot: v2.bundle.merkleRoot,
      },
    });
    assert.equal(dynPlan.conservativeFullInvalidation, true);
    assert.equal(dynPlan.testsEligibleForReuse.length, 0);

    // Module 5: rubric requirement with zero linked tests MUST receive 0 even with AI praise
    const unverifiedEval = evaluateRubricWithEvidence({
      evaluationId: 'eval-no-evidence',
      submissionId: 'sub-no-ev',
      rubricVersion: '1.0',
      rubricRequirements: [
        { requirementId: 'req-missing', title: 'Unverified Feature', maxPoints: 50, requiredTestIds: [], minPassRatio: 1 },
      ],
      evidenceLeaves: v2.bundle.evidenceLeaves,
      inclusionProofs: v2.bundle.inclusionProofs,
      merkleRoot: v2.bundle.merkleRoot,
      qualitativeFeedback: {
        source: 'AI_ADVISORY',
        modelName: 'advisory',
        summary: 'Looks amazing on paper!',
        strengths: ['Great docs'],
        improvementSuggestions: [],
      },
    });
    assert.equal(unverifiedEval.verifiedExecutionScore, 0);
    assert.equal(unverifiedEval.requirementMappings[0].evidenceStatus, 'unverified_no_execution');

    // Module 4: Hidden seed preparation keeps commitment signature valid
    const hiddenPrep = prepareHiddenRandomizedTests({
      submissionId: 'sub-seed-test',
      commitSha: 'dddddddddddddddddddddddddddddddddddddddd',
      keyring,
    });
    const { signature: _cSig, ...commitUnsigned } = hiddenPrep.commitment;
    assert.equal(keyring.verifyPayload(commitUnsigned, hiddenPrep.commitment.signature).valid, true);
  });

  it('Module 4 & 7: Merkle proofs, Ed25519 key rotation/revocation, independent verification, and controlled rerun', async () => {
    const keyring = new VeieKeyringManager({ storageFilePath: null });
    const storage = new VeieStorage(null);

    const run = await runVeieAssessmentPipeline(
      {
        submissionId: 'sub-verify-1',
        studentIdentifier: 'stu_opaque_verify',
        studentName: 'Meera Nair',
        domainId: 'systems',
        domainName: 'Systems Design',
        rubricVersion: 'veie-rubric-1.0',
        repositoryUrl: 'https://github.com/virintern-rd/verify-demo',
        commitSha: 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
        files: SAMPLE_FILES_V1,
        testCases: SAMPLE_TESTS,
        rubricRequirements: SAMPLE_RUBRIC,
        sandboxRunnerUrl: sandboxUrl,
        sandboxRunnerToken: sandboxToken,
      },
      { keyring, storage }
    );

    const cred = run.credential!;
    const firstReport = verifyVeieCredential({
      credentialId: cred.payload.credentialId,
      credential: cred,
      keyring,
      bundle: run.bundle,
    });
    assert.equal(firstReport.overallValid, true);
    assert.equal(firstReport.checks.ed25519SignatureValid, true);
    assert.equal(firstReport.checks.merkleRootValid, true);
    assert.equal(firstReport.checks.allInclusionProofsValid, true);

    // Key rotation: old credential MUST still verify cleanly under rotated key
    const oldKeyId = cred.signature.keyId;
    keyring.rotateKey();
    const afterRotateReport = verifyVeieCredential({
      credentialId: cred.payload.credentialId,
      credential: cred,
      keyring,
    });
    assert.equal(afterRotateReport.overallValid, true);
    assert.equal(afterRotateReport.signingKeyInfo?.status, 'rotated');

    // Public keys MUST NEVER contain privateKeyPem
    assert.equal(
      keyring.getPublicKeys().some((k: any) => 'privateKeyPem' in k),
      false
    );

    // Controlled sandbox rerun reproduces exact output digests
    const rerun = await performControlledRerun({
      credential: cred,
      files: SAMPLE_FILES_V1,
      testCases: SAMPLE_TESTS,
      environmentImage: 'veie-node22-minimal:test',
      sandboxRunnerUrl: sandboxUrl,
      sandboxRunnerToken: sandboxToken,
    });
    assert.equal(rerun.allMatchedOriginalDigests, true);

    // Revoke old key -> verification MUST fail
    keyring.revokeKey(oldKeyId);
    const afterRevokeReport = verifyVeieCredential({
      credentialId: cred.payload.credentialId,
      credential: cred,
      keyring,
    });
    assert.equal(afterRevokeReport.overallValid, false);
    assert.equal(afterRevokeReport.checks.signingKeyTrusted, false);

    // Merkle bit-flip test
    const l1 = buildEvidenceLeaf({
      leafIndex: 0,
      executionMode: 'executed',
      commitSha: 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
      testId: 't1',
      testVersion: '1.0.0',
      rubricRequirementId: 'r1',
      environmentFingerprint: 'env1',
      dependencyFingerprint: 'dep1',
      inputSeedDigest: 'seed1',
      outputDigest: sha256Hex('out1'),
      exitStatus: 0,
      passed: true,
      isHiddenTest: false,
      executedAt: new Date().toISOString(),
    });
    const l2 = buildEvidenceLeaf({
      ...l1,
      leafIndex: 1,
      testId: 't2',
      outputDigest: sha256Hex('out2'),
    });
    const l3 = buildEvidenceLeaf({
      ...l1,
      leafIndex: 2,
      testId: 't3',
      outputDigest: sha256Hex('out3'),
    });
    const tree = buildMerkleTree([l1, l2, l3]);
    assert.equal(verifyMerkleInclusionProof(l2, tree.inclusionProofs[l2.leafDigest], tree.rootHash), true);
    const forgedLeaf = { ...l2, passed: false };
    assert.equal(verifyMerkleInclusionProof(forgedLeaf, tree.inclusionProofs[l2.leafDigest], tree.rootHash), false);
  });

  it('Module 8: A/B resubmission benchmark achieves 100% invalidation accuracy, 0% false reuse, and 100% tamper detection', async () => {
    const prevToken = process.env.SANDBOX_RUNNER_TOKEN;
    process.env.SANDBOX_RUNNER_TOKEN = sandboxToken;
    try {
      const report = await runResubmissionBenchmarkSuite({
        sandboxRunnerUrl: sandboxUrl,
        sandboxRunnerToken: sandboxToken,
      });
      assert.equal(report.sandboxIsolated, true);
      assert.equal(report.trials.length, 4);
      assert.equal(report.aggregateMetrics.overallInvalidationAccuracyPct, 100);
      assert.equal(report.aggregateMetrics.overallFalseReuseRatePct, 0);
      assert.equal(report.aggregateMetrics.overallFalsePassRatePct, 0);
      assert.equal(report.aggregateMetrics.tamperDetectionRatePct, 100);
    } finally {
      if (prevToken === undefined) delete process.env.SANDBOX_RUNNER_TOKEN;
      else process.env.SANDBOX_RUNNER_TOKEN = prevToken;
    }
  });

  it('Module 9: Express /api/veie router enforces RBAC, zero PII on public verify, and HTTP 503 when sandbox offline', async () => {
    const keyring = new VeieKeyringManager({ storageFilePath: null });
    const storage = new VeieStorage(null);
    let currentRunnerUrl: string | undefined = sandboxUrl;

    const app = express();
    app.use(express.json());
    const requireAuth: express.RequestHandler = (req, res, next) => {
      const role = req.headers['x-test-role'];
      if (!role) return res.status(401).json({ error: 'Authentication required.' });
      (req as any).authUser = { uid: role === 'admin' ? 'admin-1' : 'student-1', name: 'Test User' };
      (req as any).isAdminCaller = role === 'admin';
      next();
    };
    const requireAdmin: express.RequestHandler = (req, res, next) => {
      const role = req.headers['x-test-role'];
      if (!role) return res.status(401).json({ error: 'Authentication required.' });
      if (role !== 'admin') return res.status(403).json({ error: 'Admin access required.' });
      (req as any).authUser = { uid: 'admin-1', name: 'Admin' };
      (req as any).isAdminCaller = true;
      next();
    };

    const veie = createVeieRouter({
      requireAuth,
      requireAdmin,
      keyring,
      storage,
      getSandboxRunnerUrl: () => currentRunnerUrl,
    });
    app.use('/api/veie', veie.router);

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as net.AddressInfo;
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const prevToken = process.env.SANDBOX_RUNNER_TOKEN;
      process.env.SANDBOX_RUNNER_TOKEN = sandboxToken;

      // Public status exposes NO private keys and stays 200 even when optional sandbox is unconfigured
      const unconfiguredHealth = await checkSandboxRunnerHealth('');
      assert.equal(unconfiguredHealth.available, false);
      assert.equal(unconfiguredHealth.configured, false);
      assert.equal(unconfiguredHealth.optional, true);

      const statusResp = await fetch(`${baseUrl}/api/veie/status`);
      assert.equal(statusResp.status, 200);
      const statusJson: any = await statusResp.json();
      assert.equal(JSON.stringify(statusJson).includes('PRIVATE KEY'), false);

      // Admin overview requires admin role
      const adminDenied = await fetch(`${baseUrl}/api/veie/admin/overview`, {
        headers: { 'x-test-role': 'student' },
      });
      assert.equal(adminDenied.status, 403);

      // Student cannot inject manual humanApproval override
      const overrideDenied = await fetch(`${baseUrl}/api/veie/evaluate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-role': 'student' },
        body: JSON.stringify({
          repositoryUrl: 'https://github.com/virintern-rd/demo',
          commitSha: '1111111111111111111111111111111111111111',
          files: SAMPLE_FILES_V1,
          testCases: SAMPLE_TESTS,
          rubricRequirements: SAMPLE_RUBRIC,
          humanApproval: { reviewerUid: 'stu', reviewerName: 'Fake', decision: 'approved', notes: 'self' },
        }),
      });
      assert.equal(overrideDenied.status, 403);

      // Student cannot inject client-supplied testCases or rubricRequirements
      const customTestsDenied = await fetch(`${baseUrl}/api/veie/evaluate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-role': 'student' },
        body: JSON.stringify({
          repositoryUrl: 'https://github.com/virintern-rd/demo',
          commitSha: '1111111111111111111111111111111111111111',
          files: SAMPLE_FILES_V1,
          testCases: SAMPLE_TESTS,
          rubricRequirements: SAMPLE_RUBRIC,
        }),
      });
      assert.equal(customTestsDenied.status, 403);

      // Admin publishes a server-controlled immutable assessment definition
      const createAsmtResp = await fetch(`${baseUrl}/api/veie/admin/assessments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-role': 'admin' },
        body: JSON.stringify({
          assessmentId: 'demo-order-asmt',
          title: 'Demo Order Assessment',
          domainId: 'software-engineering',
          domainName: 'Software Engineering',
          status: 'published',
          mandatoryHiddenTests: false,
          publicTests: SAMPLE_TESTS,
          rubricRequirements: SAMPLE_RUBRIC,
        }),
      });
      assert.equal(createAsmtResp.status, 201);

      // Valid student evaluation using server-controlled assessmentId -> issues signed credential
      const evalResp = await fetch(`${baseUrl}/api/veie/evaluate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-role': 'student' },
        body: JSON.stringify({
          assessmentId: 'demo-order-asmt',
          repositoryUrl: 'https://github.com/virintern-rd/demo',
          commitSha: '1111111111111111111111111111111111111111',
          files: SAMPLE_FILES_V1,
          aiDisclosure: {
            level: 'assisted',
            toolsUsed: ['Editor autocomplete'],
            notes: 'Verified pricing edge cases manually.',
          },
        }),
      });
      assert.equal(evalResp.status, 200);
      const evalJson: any = await evalResp.json();
      const credId = evalJson.credential.payload.credentialId;
      assert.equal(evalJson.credential.payload.assessmentId, 'demo-order-asmt');
      assert.equal(evalJson.credential.payload.assessmentVersion, 1);
      assert.ok(evalJson.integritySummary?.vivaPrompts?.length > 0);

      // Public verification succeeds without auth and leaks zero PII
      const verifyResp = await fetch(`${baseUrl}/api/veie/verify/${encodeURIComponent(credId)}`);
      assert.equal(verifyResp.status, 200);
      const verifyJson: any = await verifyResp.json();
      assert.equal(verifyJson.report.overallValid, true);
      assert.equal(verifyJson.report.credentialSummary.studentIdentifier.startsWith('stu_'), true);

      // Unreachable sandbox fails closed with HTTP 503 (no in-process fallback execution!)
      currentRunnerUrl = 'http://127.0.0.1:59999';
      const offlineResp = await fetch(`${baseUrl}/api/veie/evaluate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-role': 'admin' },
        body: JSON.stringify({
          repositoryUrl: 'https://github.com/virintern-rd/demo',
          commitSha: '2222222222222222222222222222222222222222',
          files: SAMPLE_FILES_V1,
          testCases: SAMPLE_TESTS,
          rubricRequirements: SAMPLE_RUBRIC,
        }),
      });
      assert.equal(offlineResp.status, 503);

      if (prevToken === undefined) delete process.env.SANDBOX_RUNNER_TOKEN;
      else process.env.SANDBOX_RUNNER_TOKEN = prevToken;
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
