import crypto from 'crypto';
import {
  HiddenTestExecutionSummary,
  HiddenTestSeedCommitment,
  IsolatedTestCaseSpec,
} from './types.ts';
import { VeieKeyringManager } from './cryptoEvidence.ts';
import { sha256Hex } from './sourceCapture.ts';

export interface ServerHiddenTestDefinition {
  testId: string;
  testVersion: string;
  title: string;
  rubricRequirementId: string;
  entryFile: string;
  /**
   * Function or template producing hidden test code parameterized with a per-submission CSPRNG seed.
   * Stored strictly server-side and NEVER serialized to student APIs or frontend code.
   */
  generateTestSource: (seedHex: string) => string;
}

export interface MaterializedHiddenTests {
  commitment: HiddenTestSeedCommitment;
  rawSeedHex: string; // Strictly server-side / sandbox ephemeral only!
  seedDigest: string;
  hiddenTestSpecs: IsolatedTestCaseSpec[];
  hiddenTestFiles: Record<string, string>;
}

/**
 * Built-in server-side registry of randomized hidden test suites keyed by assessment profile.
 * Never exposed to student dashboards or client bundles.
 */
const DEFAULT_HIDDEN_SUITE: ServerHiddenTestDefinition[] = [
  {
    testId: 'hidden-randomized-invariants',
    testVersion: '1.0.0',
    title: 'Server-Hidden Randomized Invariant Verification',
    rubricRequirementId: 'req-robustness-hidden',
    entryFile: '__veie_hidden__/hidden_invariants.test.mjs',
    generateTestSource: (seedHex: string) => `
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Derived deterministic PRNG from server-issued CSPRNG seed (no raw seed needed outside sandbox)
function mulberry32(a) {
  return function() {
    let t = a += 0x6D2B79F5;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const seedVal = parseInt(${JSON.stringify(seedHex.slice(0, 8))}, 16) >>> 0;
const rand = mulberry32(seedVal);

// Dynamically load project entry module
const pkgPath = path.join(process.cwd(), 'package.json');
let mainRel = 'src/index.mjs';
if (fs.existsSync(pkgPath)) {
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    if (pkg.main) mainRel = pkg.main;
  } catch {}
}
const targetUrl = new URL('./' + mainRel.replace(/^\\.?\\//, ''), 'file://' + process.cwd() + '/');
const mod = await import(targetUrl.href);

const targetFn = mod.processOrder || mod.evaluate || mod.calculate || mod.default;
assert.equal(typeof targetFn, 'function', 'Project must export a callable handler function');

for (let i = 0; i < 8; i++) {
  const qty = Math.floor(rand() * 20) + 1;
  const price = Math.floor(rand() * 500) + 10;
  const result = targetFn({ qty, unitPrice: price, coupon: i % 2 === 0 ? 'SAVE10' : '' });
  assert.ok(result !== undefined && result !== null, 'Handler returned null/undefined on randomized input');
  if (typeof result === 'object' && typeof result.total === 'number') {
    assert.ok(Number.isFinite(result.total) && result.total >= 0, 'Total must be finite non-negative');
  }
}
console.log('HIDDEN_INVARIANTS_OK:' + ${JSON.stringify(seedHex.slice(0, 6))});
`,
  },
];

/**
 * Generates an unpredictable CSPRNG seed, creates a signed pre-execution commitment,
 * and materializes hidden test files strictly for isolated sandbox execution.
 */
export function prepareHiddenRandomizedTests(params: {
  submissionId: string;
  commitSha: string;
  keyring: VeieKeyringManager;
  definitions?: ServerHiddenTestDefinition[];
  deterministicOverrideSeed?: string; // Only for controlled unit test / benchmark reproducibility
}): MaterializedHiddenTests {
  const rawSeedHex =
    params.deterministicOverrideSeed || crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(16).toString('hex');
  const seedCommitmentHash = sha256Hex(
    `${rawSeedHex}|${params.submissionId}|${params.commitSha}|${nonce}`
  );
  const seedDigest = sha256Hex(`veie-seed:${rawSeedHex}`);
  const commitmentId = `veie-seed-${sha256Hex(
    `${params.submissionId}|${params.commitSha}|${seedCommitmentHash}`
  ).slice(0, 14)}`;

  const commitmentPayload = {
    commitmentId,
    submissionId: params.submissionId,
    commitSha: params.commitSha,
    seedCommitmentHash,
    createdAt: new Date().toISOString(),
  };

  const signature = params.keyring.signPayload(commitmentPayload);
  const commitment: HiddenTestSeedCommitment = {
    ...commitmentPayload,
    signature,
  };

  const defs = params.definitions || DEFAULT_HIDDEN_SUITE;
  const hiddenTestSpecs: IsolatedTestCaseSpec[] = [];
  const hiddenTestFiles: Record<string, string> = {};

  for (const def of defs) {
    hiddenTestFiles[def.entryFile] = def.generateTestSource(rawSeedHex);
    hiddenTestSpecs.push({
      testId: def.testId,
      testVersion: def.testVersion,
      title: def.title,
      entryFile: def.entryFile,
      command: 'node',
      args: [def.entryFile],
      rubricRequirementId: def.rubricRequirementId,
      isHidden: true,
      timeoutMs: 4000,
    });
  }

  return {
    commitment,
    rawSeedHex,
    seedDigest,
    hiddenTestSpecs,
    hiddenTestFiles,
  };
}

export function buildSanitizedHiddenSummary(params: {
  commitment: HiddenTestSeedCommitment;
  hiddenLeaves: Array<{ leafDigest: string; passed: boolean }>;
}): HiddenTestExecutionSummary {
  const totalHiddenTests = params.hiddenLeaves.length;
  const passedHiddenTests = params.hiddenLeaves.filter((l) => l.passed).length;
  const executedTestDigests = params.hiddenLeaves.map((l) => l.leafDigest);
  const outcomeDigest = sha256Hex(
    JSON.stringify({
      commitmentId: params.commitment.commitmentId,
      seedCommitmentHash: params.commitment.seedCommitmentHash,
      totalHiddenTests,
      passedHiddenTests,
      executedTestDigests,
    })
  );

  return {
    totalHiddenTests,
    passedHiddenTests,
    commitmentId: params.commitment.commitmentId,
    seedCommitmentHash: params.commitment.seedCommitmentHash,
    outcomeDigest,
    executedTestDigests,
  };
}
