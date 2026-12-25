import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  appendAssessmentVersion,
  createAssessmentDefinition,
  toPublicAssessmentSummary,
} from '../veie/assessments.ts';
import {
  analyzeSubmissionIntegrity,
  sanitizeAiUseDisclosure,
} from '../veie/integrityAnalysis.ts';
import { DEFAULT_SANDBOX_LIMITS, validateSandboxRunnerUrl } from '../veie/sandboxClient.ts';
import { runIsolatedSandboxTest } from '../../sandbox-runner/executor.ts';

describe('VirIntern Complete Platform Upgrade Security & Reliability', () => {
  it('enforces immutable versioned server assessments and strips hidden tests from public projections', () => {
    const def = createAssessmentDefinition({
      assessmentId: 'swe-secure-api-v1',
      status: 'published',
      createdByUid: 'admin-uid-1',
      initialVersion: {
        title: 'Secure API Build',
        domainId: 'backend',
        domainName: 'Backend Engineering',
        mandatoryHiddenTests: true,
        publicTests: [
          {
            testId: 'pub-1',
            testVersion: '1.0.0',
            title: 'Public Unit Test',
            entryFile: 'tests/public.test.mjs',
            command: 'node',
            args: ['tests/public.test.mjs'],
            rubricRequirementId: 'req-1',
          },
        ],
        rubricRequirements: [
          {
            requirementId: 'req-1',
            title: 'Core Logic',
            maxPoints: 100,
            requiredTestIds: ['pub-1'],
            minPassRatio: 1,
          },
        ],
        hiddenTests: [
          {
            testId: 'hid-1',
            testVersion: '1.0.0',
            title: 'Secret Edge Case',
            rubricRequirementId: 'req-1',
            entryFile: '__veie_hidden__/edge.test.mjs',
            sourceTemplate: 'const SECRET_MARKER = "{{SEED_HEX}}"; console.log("ok");',
          },
        ],
      },
    });

    const pub = toPublicAssessmentSummary(def);
    assert.ok(pub);
    assert.equal(pub.hiddenTestCount, 1);
    const serialized = JSON.stringify(pub);
    assert.equal(serialized.includes('SECRET_MARKER'), false);
    assert.equal(serialized.includes('SEED_HEX'), false);
    assert.equal(serialized.includes('sourceTemplate'), false);

    const v2 = appendAssessmentVersion(
      def,
      {
        title: 'Secure API Build v2',
        domainId: 'backend',
        domainName: 'Backend Engineering',
        publicTests: def.versions[0].publicTests,
        rubricRequirements: def.versions[0].rubricRequirements,
        hiddenTests: def.versions[0].hiddenTests,
        changeNote: 'Tightened edge checks.',
      },
      'admin-uid-1'
    );
    assert.equal(v2.latestVersion, 2);
    assert.equal(v2.versions.length, 2);
    assert.equal(v2.versions[0].title, 'Secure API Build');
    assert.notEqual(v2.versions[0].assessmentDigest, v2.versions[1].assessmentDigest);
  });

  it('computes code similarity fingerprints without storing peer code, validates AI disclosure, and generates viva prompts', () => {
    const codeA = {
      'src/calc.mjs': `export function calculateDiscount(price, qty, coupon) {
        const subtotal = price * qty;
        const rate = coupon === 'SAVE20' ? 0.8 : 1.0;
        const finalAmount = Math.round(subtotal * rate * 100) / 100;
        return finalAmount >= 0 ? finalAmount : 0;
      }`,
      'tests/calc.test.mjs': `import assert from 'node:assert/strict'; assert.equal(1, 1);`,
    };
    const codeCopied = {
      'src/calc.mjs': `// renamed comments only
      export function calculateDiscount(price, qty, coupon) {
        const subtotal = price * qty;
        const rate = coupon === 'SAVE20' ? 0.8 : 1.0;
        const finalAmount = Math.round(subtotal * rate * 100) / 100;
        return finalAmount >= 0 ? finalAmount : 0;
      }`,
      'tests/calc.test.mjs': `import assert from 'node:assert/strict'; assert.equal(1, 1);`,
    };

    const first = analyzeSubmissionIntegrity({
      submissionId: 'sub-a',
      studentIdentifier: 'stu_aaa',
      assessmentId: 'asmt-1',
      commitSha: '1'.repeat(40),
      files: codeA,
      priorFingerprints: [],
      aiDisclosure: { level: 'none', toolsUsed: [], notes: 'Wrote independently.' },
    });
    assert.equal(first.similarity.flaggedForReview, false);
    assert.equal(first.contribution.commitShaBound, true);
    assert.ok(first.vivaPrompts.some((p) => p.includes('calculateDiscount')));

    const second = analyzeSubmissionIntegrity({
      submissionId: 'sub-b',
      studentIdentifier: 'stu_bbb',
      assessmentId: 'asmt-1',
      commitSha: '2'.repeat(40),
      files: codeCopied,
      priorFingerprints: [first.fingerprint],
      aiDisclosure: { level: 'generated_and_edited', toolsUsed: ['Assistant'] },
    });
    assert.equal(second.similarity.maxSimilarityPct, 100);
    assert.equal(second.similarity.flaggedForReview, true);
    assert.equal(second.similarity.closestSubmissionId, 'sub-a');
    assert.ok(second.vivaPrompts.some((p) => p.includes('Live review required')));

    const invalidDisclosure = sanitizeAiUseDisclosure({ level: 'super-secret-level', toolsUsed: ['x'.repeat(200)] });
    assert.equal(invalidDisclosure.level, 'undisclosed');
    assert.equal(invalidDisclosure.toolsUsed[0].length, 48);
  });

  it('blocks unsafe SANDBOX_RUNNER_URL values and requires HTTPS in production', () => {
    assert.equal(validateSandboxRunnerUrl('http://169.254.169.254/latest').valid, false);
    assert.equal(validateSandboxRunnerUrl('http://metadata.google.internal').valid, false);
    assert.equal(validateSandboxRunnerUrl('https://user:pass@sandbox.example.com').valid, false);
    assert.equal(validateSandboxRunnerUrl('http://remote-runner.example.com').valid, false);
    assert.equal(validateSandboxRunnerUrl('ftp://sandbox.example.com').valid, false);
    assert.equal(validateSandboxRunnerUrl('https://sandbox.example.com/').valid, true);

    const prevEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      assert.equal(validateSandboxRunnerUrl('http://127.0.0.1:4100').valid, false);
      assert.equal(validateSandboxRunnerUrl('https://runner.virintern.in').valid, true);
    } finally {
      process.env.NODE_ENV = prevEnv;
    }
  });

  it('sandbox executor blocks module-loader escapes and scrubs hidden inputSeed from output excerpts', async () => {
    await assert.rejects(
      () =>
        runIsolatedSandboxTest({
          executionId: 'exec-escape',
          commitSha: 'a'.repeat(40),
          environmentImage: 'veie-node22-minimal:test',
          inputSeedDigest: 'b'.repeat(64),
          limits: DEFAULT_SANDBOX_LIMITS,
          testCase: {
            testId: 't1',
            testVersion: '1.0.0',
            title: 'Escape Test',
            entryFile: 'tests/escape.test.mjs',
            command: 'node',
            args: ['tests/escape.test.mjs'],
            rubricRequirementId: 'r1',
          },
          files: {
            'tests/escape.test.mjs': `const b = process.binding('spawn_sync'); console.log(b);`,
          },
        }),
      /escape vectors|policy violation/i
    );

    const secretSeed = 'super-secret-seed-987654321';
    const result = await runIsolatedSandboxTest({
      executionId: 'exec-scrub',
      commitSha: 'c'.repeat(40),
      environmentImage: 'veie-node22-minimal:test',
      inputSeed: secretSeed,
      inputSeedDigest: 'd'.repeat(64),
      limits: DEFAULT_SANDBOX_LIMITS,
      testCase: {
        testId: 't-scrub',
        testVersion: '1.0.0',
        title: 'Seed Scrub Test',
        entryFile: 'tests/scrub.test.mjs',
        command: 'node',
        args: ['tests/scrub.test.mjs'],
        rubricRequirementId: 'r1',
      },
      files: {
        'tests/scrub.test.mjs': `console.log('LEAK=' + process.env.VEIE_INPUT_SEED);`,
      },
    });
    assert.equal(result.passed, true);
    assert.equal(result.testOutputExcerpt.includes(secretSeed), false);
    assert.equal(result.testOutputExcerpt.includes('[REDACTED_SEED]'), true);
  });

  it('locks down server-only collections in firestore.rules and enforces revocation/webhook guards in server.ts', () => {
    const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    for (const col of [
      'veieAssessments_private',
      'veieHiddenCommitments',
      'veieKeyring',
      'razorpayWebhookEvents',
    ]) {
      assert.match(rules, new RegExp(`match\\s+/${col}/\\{[^}]+\\}\\s*\\{\\s*allow\\s+read,\\s*write:\\s*if\\s+false;`));
    }

    const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    assert.match(serverSrc, /acct\.validSince/);
    assert.match(serverSrc, /jwtPayload\.aud/);
    assert.match(serverSrc, /target\.status === 'refunded'/);
    assert.match(serverSrc, /target\.status !== 'successful'/);
    assert.match(serverSrc, /razorpayWebhookEvents/);
    assert.match(serverSrc, /rateLimiter:\s*veieRateLimiter/);
  });
});
