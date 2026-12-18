import {
  BenchmarkComparisonReport,
  BenchmarkTrialMetrics,
  IsolatedTestCaseSpec,
  RubricRequirementSpec,
  TamperInjectionExperimentResult,
  VEIE_SCHEMA_VERSION,
} from './types.ts';
import { VeieKeyringManager } from './cryptoEvidence.ts';
import { runVeieAssessmentPipeline } from './pipeline.ts';
import { verifyVeieCredential } from './verification.ts';
import { VeieStorage } from './storage.ts';
import { sha256Hex } from './sourceCapture.ts';
import { checkSandboxRunnerHealth } from './sandboxClient.ts';

function buildBenchmarkFixtureFiles(variant: 'baseline' | 'leaf_edit' | 'transitive_edit' | 'lockfile_edit' | 'dynamic_import'): Record<string, string> {
  const pkgJson =
    variant === 'lockfile_edit'
      ? JSON.stringify({ name: 'veie-bench-app', version: '1.0.1', type: 'module', main: 'src/pricing.mjs' }, null, 2)
      : JSON.stringify({ name: 'veie-bench-app', version: '1.0.0', type: 'module', main: 'src/pricing.mjs' }, null, 2);

  const lockJson = JSON.stringify({ lockfileVersion: 3, name: 'veie-bench-app' }, null, 2);

  const sharedCode =
    variant === 'transitive_edit'
      ? `export function roundCents(n) { return Math.round(Number(n) * 100) / 100; }\nexport function clamp(v, min, max) { return Math.min(max, Math.max(min, Number(v))); }`
      : `export function roundCents(n) { return Math.round(n * 100) / 100; }\nexport function clamp(v, min, max) { return Math.min(max, Math.max(min, v)); }`;

  const pricingCode = `import { roundCents, clamp } from './shared.mjs';
export function processOrder({ qty, unitPrice, coupon }) {
  const safeQty = clamp(qty, 1, 1000);
  const discount = coupon === 'SAVE10' ? 0.9 : 1;
  return { total: roundCents(safeQty * unitPrice * discount) };
}`;

  const validatorCode = `import { clamp } from './shared.mjs';
export function isValidQty(qty) {
  return Number.isFinite(qty) && clamp(qty, 1, 1000) === qty;
}`;

  const formatterBase =
    variant === 'leaf_edit'
      ? `export function formatUsd(amount) { return 'USD $' + Number(amount).toFixed(2); }`
      : `export function formatUsd(amount) { return '$' + Number(amount).toFixed(2); }`;

  const formatterCode =
    variant === 'dynamic_import'
      ? `export async function formatDynamic(modName, amount) { const m = await import(modName); return String(m ? amount : amount); }\n${formatterBase}`
      : formatterBase;

  const makeHeavyBusyCheck = `let acc = 0; for (let i = 0; i < 150000; i++) acc += (i % 7);`;

  return {
    'package.json': pkgJson,
    'package-lock.json': lockJson,
    'src/shared.mjs': sharedCode,
    'src/pricing.mjs': pricingCode,
    'src/validator.mjs': validatorCode,
    'src/formatter.mjs': formatterCode,
    'tests/shared.test.mjs': `import assert from 'node:assert/strict';
import { roundCents, clamp } from '../src/shared.mjs';
${makeHeavyBusyCheck}
assert.equal(roundCents(12.345), 12.35);
assert.equal(clamp(5000, 1, 100), 100);
console.log('TEST_SHARED_OK');`,
    'tests/pricing.test.mjs': `import assert from 'node:assert/strict';
import { processOrder } from '../src/pricing.mjs';
${makeHeavyBusyCheck}
assert.equal(processOrder({ qty: 2, unitPrice: 100, coupon: 'SAVE10' }).total, 180);
console.log('TEST_PRICING_OK');`,
    'tests/validator.test.mjs': `import assert from 'node:assert/strict';
import { isValidQty } from '../src/validator.mjs';
${makeHeavyBusyCheck}
assert.equal(isValidQty(5), true);
assert.equal(isValidQty(0), false);
console.log('TEST_VALIDATOR_OK');`,
    'tests/formatter.test.mjs': `import assert from 'node:assert/strict';
import { formatUsd } from '../src/formatter.mjs';
${makeHeavyBusyCheck}
assert.ok(formatUsd(19.5).endsWith('19.50'));
console.log('TEST_FORMATTER_OK');`,
    'tests/integration.test.mjs': `import assert from 'node:assert/strict';
import { processOrder } from '../src/pricing.mjs';
import { formatUsd } from '../src/formatter.mjs';
${makeHeavyBusyCheck}
const { total } = processOrder({ qty: 3, unitPrice: 25, coupon: '' });
assert.ok(formatUsd(total).includes('75.00'));
console.log('TEST_INTEGRATION_OK');`,
  };
}

const BENCHMARK_TEST_CASES: IsolatedTestCaseSpec[] = [
  {
    testId: 'bench-shared',
    testVersion: '1.0.0',
    title: 'Shared Utility Unit Suite',
    entryFile: 'tests/shared.test.mjs',
    command: 'node',
    args: ['tests/shared.test.mjs'],
    rubricRequirementId: 'req-shared',
  },
  {
    testId: 'bench-pricing',
    testVersion: '1.0.0',
    title: 'Pricing Engine Suite',
    entryFile: 'tests/pricing.test.mjs',
    command: 'node',
    args: ['tests/pricing.test.mjs'],
    rubricRequirementId: 'req-pricing',
  },
  {
    testId: 'bench-validator',
    testVersion: '1.0.0',
    title: 'Input Validator Suite',
    entryFile: 'tests/validator.test.mjs',
    command: 'node',
    args: ['tests/validator.test.mjs'],
    rubricRequirementId: 'req-validator',
  },
  {
    testId: 'bench-formatter',
    testVersion: '1.0.0',
    title: 'Currency Formatter Suite',
    entryFile: 'tests/formatter.test.mjs',
    command: 'node',
    args: ['tests/formatter.test.mjs'],
    rubricRequirementId: 'req-formatter',
  },
  {
    testId: 'bench-integration',
    testVersion: '1.0.0',
    title: 'End-to-End Integration Suite',
    entryFile: 'tests/integration.test.mjs',
    command: 'node',
    args: ['tests/integration.test.mjs'],
    rubricRequirementId: 'req-integration',
  },
];

const BENCHMARK_RUBRIC: RubricRequirementSpec[] = [
  { requirementId: 'req-shared', title: 'Shared Math Utilities', maxPoints: 20, requiredTestIds: ['bench-shared'], minPassRatio: 1 },
  { requirementId: 'req-pricing', title: 'Pricing & Discounts', maxPoints: 25, requiredTestIds: ['bench-pricing'], minPassRatio: 1 },
  { requirementId: 'req-validator', title: 'Boundary Validation', maxPoints: 20, requiredTestIds: ['bench-validator'], minPassRatio: 1 },
  { requirementId: 'req-formatter', title: 'Display Formatting', maxPoints: 15, requiredTestIds: ['bench-formatter'], minPassRatio: 1 },
  { requirementId: 'req-integration', title: 'Integration Flow', maxPoints: 20, requiredTestIds: ['bench-integration'], minPassRatio: 1 },
];

/**
 * Module 8: Paired A/B Resubmission Benchmark & Tamper-Detection Experiment Runner.
 * Runs real isolated child-process tests via sandbox-runner comparing:
 * Mode A: Full Re-Execution vs Mode B: Dependency-Aware Selective Re-Execution.
 */
export async function runResubmissionBenchmarkSuite(params: {
  sandboxRunnerUrl?: string;
  sandboxRunnerToken?: string;
  storage?: VeieStorage;
}): Promise<BenchmarkComparisonReport> {
  const health = await checkSandboxRunnerHealth(params.sandboxRunnerUrl);
  if (!health.available) {
    throw new Error(
      health.reason ||
        'Sandbox runner service must be reachable to execute live A/B resubmission benchmarks.'
    );
  }

  // Isolated ephemeral memory store & keyring for clean benchmark reproducibility
  const benchStorage = new VeieStorage(null);
  const benchKeyring = new VeieKeyringManager({ storageFilePath: null });

  const baseCommitSha = '1111111111111111111111111111111111111111';
  const baseRun = await runVeieAssessmentPipeline(
    {
      submissionId: 'bench-sub-v1',
      studentIdentifier: 'stu_bench_01',
      studentName: 'Benchmark Fixture',
      domainId: 'backend-systems',
      domainName: 'Backend Systems',
      rubricVersion: 'bench-rubric-1.0',
      repositoryUrl: 'https://github.com/virintern-rd/veie-bench-fixture',
      commitSha: baseCommitSha,
      files: buildBenchmarkFixtureFiles('baseline'),
      testCases: BENCHMARK_TEST_CASES,
      rubricRequirements: BENCHMARK_RUBRIC,
      sandboxRunnerUrl: params.sandboxRunnerUrl,
      sandboxRunnerToken: params.sandboxRunnerToken,
    },
    { keyring: benchKeyring, storage: benchStorage }
  );

  const scenarios: Array<{
    label: string;
    variant: 'leaf_edit' | 'transitive_edit' | 'lockfile_edit' | 'dynamic_import';
    commitSha: string;
    expectedInvalidatedTests: string[];
  }> = [
    {
      label: 'Leaf source file edit (formatter.mjs)',
      variant: 'leaf_edit',
      commitSha: '2222222222222222222222222222222222222222',
      expectedInvalidatedTests: ['bench-formatter', 'bench-integration'],
    },
    {
      label: 'Transitive shared utility edit (shared.mjs)',
      variant: 'transitive_edit',
      commitSha: '3333333333333333333333333333333333333333',
      expectedInvalidatedTests: ['bench-shared', 'bench-pricing', 'bench-validator', 'bench-integration'],
    },
    {
      label: 'Build config edit (package.json) conservative invalidation',
      variant: 'lockfile_edit',
      commitSha: '4444444444444444444444444444444444444444',
      expectedInvalidatedTests: ['bench-shared', 'bench-pricing', 'bench-validator', 'bench-formatter', 'bench-integration'],
    },
    {
      label: 'Dynamic import introduction conservative fallback',
      variant: 'dynamic_import',
      commitSha: '5555555555555555555555555555555555555555',
      expectedInvalidatedTests: ['bench-shared', 'bench-pricing', 'bench-validator', 'bench-formatter', 'bench-integration'],
    },
  ];

  const trials: BenchmarkComparisonReport['trials'] = [];

  for (const sc of scenarios) {
    const files = buildBenchmarkFixtureFiles(sc.variant);

    // Mode A: Full Re-Execution on identical version & sandbox
    const fullStart = Date.now();
    const fullRun = await runVeieAssessmentPipeline(
      {
        submissionId: `bench-full-${sc.variant}`,
        studentIdentifier: 'stu_bench_01',
        studentName: 'Benchmark Fixture',
        domainId: 'backend-systems',
        domainName: 'Backend Systems',
        rubricVersion: 'bench-rubric-1.0',
        repositoryUrl: 'https://github.com/virintern-rd/veie-bench-fixture',
        commitSha: sc.commitSha,
        files,
        testCases: BENCHMARK_TEST_CASES,
        rubricRequirements: BENCHMARK_RUBRIC,
        baselineBundleId: baseRun.bundle.bundleId,
        explicitFullRerun: true,
        sandboxRunnerUrl: params.sandboxRunnerUrl,
        sandboxRunnerToken: params.sandboxRunnerToken,
      },
      { keyring: benchKeyring, storage: benchStorage }
    );
    const fullWallMs = Math.max(1, Date.now() - fullStart);
    const fullCpuMicros = fullRun.sandboxExecutions.reduce(
      (sum, r) => sum + r.resourceUsage.userCpuMicros + r.resourceUsage.systemCpuMicros,
      0
    );

    // Mode B: Dependency-Aware Selective Re-Execution
    const selStart = Date.now();
    const selRun = await runVeieAssessmentPipeline(
      {
        submissionId: `bench-sel-${sc.variant}`,
        studentIdentifier: 'stu_bench_01',
        studentName: 'Benchmark Fixture',
        domainId: 'backend-systems',
        domainName: 'Backend Systems',
        rubricVersion: 'bench-rubric-1.0',
        repositoryUrl: 'https://github.com/virintern-rd/veie-bench-fixture',
        commitSha: sc.commitSha,
        files,
        testCases: BENCHMARK_TEST_CASES,
        rubricRequirements: BENCHMARK_RUBRIC,
        baselineBundleId: baseRun.bundle.bundleId,
        explicitFullRerun: false,
        sandboxRunnerUrl: params.sandboxRunnerUrl,
        sandboxRunnerToken: params.sandboxRunnerToken,
      },
      { keyring: benchKeyring, storage: benchStorage }
    );
    const selWallMs = Math.max(1, Date.now() - selStart);
    const selCpuMicros = selRun.sandboxExecutions.reduce(
      (sum, r) => sum + r.resourceUsage.userCpuMicros + r.resourceUsage.systemCpuMicros,
      0
    );

    const expectedInvalidSet = new Set(sc.expectedInvalidatedTests);
    const actualExecutedSet = new Set(selRun.bundle.selectivePlan.testsToExecute);

    let correctDecisions = 0;
    let falseReuseCount = 0;
    for (const tc of BENCHMARK_TEST_CASES) {
      const shouldExec = expectedInvalidSet.has(tc.testId);
      const didExec = actualExecutedSet.has(tc.testId);
      if (shouldExec === didExec) correctDecisions += 1;
      if (shouldExec && !didExec) falseReuseCount += 1;
    }

    const fullPassedMap = new Map(
      fullRun.bundle.evidenceLeaves.map((l) => [l.testId, l.passed])
    );
    const falsePassCount = selRun.bundle.evidenceLeaves.filter(
      (l) => l.passed && fullPassedMap.get(l.testId) === false
    ).length;

    const totalTests = BENCHMARK_TEST_CASES.length;
    const timeSavedMs = fullWallMs - selWallMs;
    const speedupPercent = Number((((fullWallMs - selWallMs) / fullWallMs) * 100).toFixed(2));

    const fullMetrics: BenchmarkTrialMetrics = {
      mode: 'full_execution',
      submissionLabel: sc.label,
      commitSha: sc.commitSha,
      totalTests,
      executedTests: fullRun.bundle.selectivePlan.testsToExecute.length,
      reusedTests: fullRun.bundle.selectivePlan.testsEligibleForReuse.length,
      passedTests: fullRun.bundle.evidenceLeaves.filter((l) => l.passed).length,
      totalWallTimeMs: fullWallMs,
      totalCpuMicros: fullCpuMicros,
      timeSavedMs: 0,
      speedupPercent: 0,
      invalidationAccuracyPct: 100,
      falseReuseCount: 0,
      falseReuseRatePct: 0,
      falsePassCount: 0,
      falsePassRatePct: 0,
    };

    const selectiveMetrics: BenchmarkTrialMetrics = {
      mode: 'selective_execution',
      submissionLabel: sc.label,
      commitSha: sc.commitSha,
      totalTests,
      executedTests: selRun.bundle.selectivePlan.testsToExecute.length,
      reusedTests: selRun.bundle.selectivePlan.testsEligibleForReuse.length,
      passedTests: selRun.bundle.evidenceLeaves.filter((l) => l.passed).length,
      totalWallTimeMs: selWallMs,
      totalCpuMicros: selCpuMicros,
      timeSavedMs,
      speedupPercent,
      invalidationAccuracyPct: Number(((correctDecisions / totalTests) * 100).toFixed(2)),
      falseReuseCount,
      falseReuseRatePct: Number(((falseReuseCount / totalTests) * 100).toFixed(2)),
      falsePassCount,
      falsePassRatePct: Number(((falsePassCount / totalTests) * 100).toFixed(2)),
    };

    trials.push({ scenario: sc.label, fullMode: fullMetrics, selectiveMode: selectiveMetrics });
  }

  // Tamper Injection Experiments on baseline signed credential
  const tamperExperiments: TamperInjectionExperimentResult[] = [];
  const baselineCred = baseRun.credential!;

  // Attack 1: Mutate credential score
  const scoreTamper = structuredClone(baselineCred);
  scoreTamper.payload.verifiedExecutionScore = baselineCred.payload.verifiedExecutionScore + 25;
  scoreTamper.payload.maxExecutionScore = baselineCred.payload.maxExecutionScore + 25;
  const r1 = verifyVeieCredential({
    credentialId: scoreTamper.payload.credentialId,
    credential: scoreTamper,
    keyring: benchKeyring,
  });
  tamperExperiments.push({
    attackName: 'Score inflation mutation on credential payload',
    detected: !r1.overallValid,
    detectedBy: 'Ed25519 signature + score consistency verification',
    details: r1.failureReasons.join(' | '),
  });

  // Attack 2: Mutate evidence leaf output digest
  const leafTamper = structuredClone(baselineCred);
  leafTamper.publicBundleSummary.evidenceLeaves[0].outputDigest = sha256Hex('forged-output');
  const r2 = verifyVeieCredential({
    credentialId: leafTamper.payload.credentialId,
    credential: leafTamper,
    keyring: benchKeyring,
  });
  tamperExperiments.push({
    attackName: 'Evidence leaf outputDigest post-execution mutation',
    detected: !r2.overallValid,
    detectedBy: 'Leaf SHA-256 digest & RFC-6962 Merkle inclusion proof',
    details: r2.failureReasons.join(' | '),
  });

  // Attack 3: Mutate commit SHA to mutable branch "main"
  const commitTamper = structuredClone(baselineCred);
  commitTamper.payload.commitSha = 'main';
  const r3 = verifyVeieCredential({
    credentialId: commitTamper.payload.credentialId,
    credential: commitTamper,
    keyring: benchKeyring,
  });
  tamperExperiments.push({
    attackName: 'Replace pinned commit SHA with mutable branch "main"',
    detected: !r3.overallValid,
    detectedBy: 'Immutable SHA-1/SHA-256 validator + Ed25519 signature',
    details: r3.failureReasons.join(' | '),
  });

  // Attack 4: Forge / revoke Ed25519 signing key
  const sigTamper = structuredClone(baselineCred);
  sigTamper.signature.signatureBase64Url = 'AAAA' + sigTamper.signature.signatureBase64Url.slice(4);
  const r4 = verifyVeieCredential({
    credentialId: sigTamper.payload.credentialId,
    credential: sigTamper,
    keyring: benchKeyring,
  });
  tamperExperiments.push({
    attackName: 'Ed25519 signature forgery / bit-flip attack',
    detected: !r4.overallValid,
    detectedBy: 'Ed25519 cryptographic signature verifier',
    details: r4.failureReasons.join(' | '),
  });

  const avgWallTimeReductionPct = Number(
    (
      trials.reduce((s, t) => s + t.selectiveMode.speedupPercent, 0) / trials.length
    ).toFixed(2)
  );
  const avgCpuReductionPct = Number(
    (
      trials.reduce((s, t) => {
        const fCpu = Math.max(1, t.fullMode.totalCpuMicros);
        return s + ((fCpu - t.selectiveMode.totalCpuMicros) / fCpu) * 100;
      }, 0) / trials.length
    ).toFixed(2)
  );
  const overallInvalidationAccuracyPct = Number(
    (
      trials.reduce((s, t) => s + t.selectiveMode.invalidationAccuracyPct, 0) / trials.length
    ).toFixed(2)
  );
  const overallFalseReuseRatePct = Number(
    (
      trials.reduce((s, t) => s + t.selectiveMode.falseReuseRatePct, 0) / trials.length
    ).toFixed(2)
  );
  const overallFalsePassRatePct = Number(
    (
      trials.reduce((s, t) => s + t.selectiveMode.falsePassRatePct, 0) / trials.length
    ).toFixed(2)
  );
  const tamperDetectionRatePct = Number(
    (
      (tamperExperiments.filter((e) => e.detected).length / tamperExperiments.length) *
      100
    ).toFixed(2)
  );

  const report: BenchmarkComparisonReport = {
    schemaVersion: VEIE_SCHEMA_VERSION,
    benchmarkId: `veie-bench-${sha256Hex(new Date().toISOString()).slice(0, 10)}`,
    executedAt: new Date().toISOString(),
    environmentFingerprint: health.environmentFingerprint,
    sandboxIsolated: true,
    trials,
    aggregateMetrics: {
      totalScenarios: trials.length,
      avgWallTimeReductionPct,
      avgCpuReductionPct,
      overallInvalidationAccuracyPct,
      overallFalseReuseRatePct,
      overallFalsePassRatePct,
      tamperDetectionRatePct,
    },
    tamperExperiments,
  };

  params.storage?.saveBenchmark(report);
  params.storage?.appendAuditLog({
    eventId: `veie-evt-${sha256Hex(report.benchmarkId).slice(0, 12)}`,
    timestamp: new Date().toISOString(),
    actorType: 'system',
    actorId: 'veie-benchmark-runner',
    action: 'RESUBMISSION_BENCHMARK_COMPLETED',
    details: `Executed ${trials.length} A/B resubmission scenarios (Invalidation Accuracy ${overallInvalidationAccuracyPct}%, Tamper Detection ${tamperDetectionRatePct}%).`,
  });

  return report;
}
