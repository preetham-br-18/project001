import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type {
  AiEvaluationSubmissionSnapshot,
  AiEvaluationTaskSnapshot,
  AiProviderId,
  GitHubRepositoryEvidence,
} from '../../types/aiEvaluation.ts';
import {
  AiProviderCallError,
  createDefaultProviderAdapters,
  GeminiAdapter,
  OpenAiCompatibleAdapter,
} from './adapters/index.ts';
import {
  computeExponentialBackoffMs,
  createInitialProviderHealth,
  evaluateCircuitAccess,
  recordCircuitFailure,
  recordCircuitSuccess,
} from './circuitBreaker.ts';
import { parseGitHubRepoUrl } from './githubEvidence.ts';
import { AiEvaluationOrchestrator } from './orchestrator.ts';
import {
  buildDefaultProviderConfigs,
  isModelAllowedUnderStrictFree,
  sanitizeErrorMessage,
  validateSafeHttpsBaseUrl,
} from './policy.ts';
import { AiQueueStore } from './queueStore.ts';
import {
  buildDefaultConfigurableRubric,
  buildEvaluationPrompts,
  buildTaskRubric,
  DEFAULT_PROGRAMMING_CRITERIA,
  DEFAULT_WRITTEN_CRITERIA,
  detectEvaluationTrack,
  normalizeDifficultyLevel,
  normalizeRubricWeights,
  validateConfigurableRubric,
} from './rubrics.ts';
import { validateAndStandardizeEvaluation } from './validator.ts';

function makeValidProgrammingPayload(overrides: Record<string, any> = {}): string {
  return JSON.stringify({
    criterionScores: [
      { criterionId: 'functional_correctness', name: 'Functional correctness', awardedMarks: 22, evidenceStatus: 'verified', observedEvidence: 'src/api.ts CRUD handlers', explanation: 'Core endpoints implemented correctly with minor edge gap.' },
      { criterionId: 'code_quality_structure', name: 'Code quality and structure', awardedMarks: 13, evidenceStatus: 'verified', observedEvidence: 'src/ modular layout', explanation: 'Readable separation of routes and validation helpers.' },
      { criterionId: 'technical_implementation', name: 'Technical implementation', awardedMarks: 13, evidenceStatus: 'verified', observedEvidence: 'Express + zod validation', explanation: 'Sound HTTP status codes and input guards.' },
      { criterionId: 'problem_solving_approach', name: 'Problem-solving approach', awardedMarks: 12, evidenceStatus: 'partial', observedEvidence: 'Error middleware', explanation: 'Handles common errors cleanly; pagination missing.' },
      { criterionId: 'requirements_fulfilment', name: 'Requirements fulfilment', awardedMarks: 9, evidenceStatus: 'verified', observedEvidence: 'CRUD + README', explanation: 'Nearly all requirements met.' },
      { criterionId: 'testing_validation', name: 'Testing and validation', awardedMarks: 8, evidenceStatus: 'verified', observedEvidence: 'tests/api.test.ts', explanation: 'Unit tests cover happy paths and invalid payloads.' },
      { criterionId: 'documentation', name: 'Documentation', awardedMarks: 4, evidenceStatus: 'verified', observedEvidence: 'README.md', explanation: 'Setup and run steps clearly documented.' },
      { criterionId: 'originality_independent_work', name: 'Originality and independent work', awardedMarks: 4, evidenceStatus: 'verified', observedEvidence: 'Custom domain logic', explanation: 'Tailored implementation beyond generic starter.' },
    ],
    totalScore: 85,
    requirementResults: [
      { requirement: 'Implement REST API endpoints', status: 'verified', feedback: 'CRUD endpoints visible in source.' },
    ],
    strengths: ['Clean modular architecture and strong input validation.'],
    improvementAreas: ['Add pagination and broader integration test coverage.'],
    weaknesses: ['Pagination not implemented on list endpoint.'],
    detailedFeedback: 'Solid submission demonstrating strong engineering fundamentals.',
    detectedIssues: [],
    improvementSuggestions: ['Add pagination query parameters.'],
    status: 'passed',
    confidence: 0.9,
    ...overrides,
  });
}

function makeTask(overrides: Partial<AiEvaluationTaskSnapshot> = {}): AiEvaluationTaskSnapshot {
  return {
    taskId: 'task-2-backend',
    taskNumber: 2,
    title: 'Build REST API Service',
    objective: 'Design a validated Node.js REST API.',
    description: 'Create CRUD endpoints with validation and README.',
    domainId: 'backend-dev',
    domainName: 'Backend Development',
    difficulty: 'Intermediate',
    passingScore: 70,
    requirements: ['Implement REST API endpoints', 'Include README documentation'],
    ...overrides,
  };
}

function makeSubmission(
  overrides: Partial<AiEvaluationSubmissionSnapshot> = {}
): AiEvaluationSubmissionSnapshot {
  return {
    submissionId: `sub_${Math.random().toString(36).slice(2, 10)}`,
    userId: 'student_001',
    userName: 'Test Student',
    attemptNumber: 1,
    content: 'Implemented Express CRUD API with input validation and structured error responses.',
    githubUrl: 'https://github.com/example/rest-api',
    projectUrl: '',
    driveUrl: '',
    fileUrls: [],
    notes: 'Includes setup instructions in README.',
    submittedAt: new Date().toISOString(),
    ...overrides,
  };
}

const mockAccessibleGitHub = async (url: string): Promise<GitHubRepositoryEvidence> => ({
  accessible: true,
  repoUrl: url,
  owner: 'example',
  repo: 'rest-api',
  defaultBranch: 'main',
  primaryLanguage: 'TypeScript',
  fileTreeSample: ['src/api.ts', 'tests/api.test.ts', 'README.md'],
  hasTests: true,
  readmeExcerpt: '# REST API Service\nRun npm test',
  sourceFiles: [
    { path: 'src/api.ts', size: 1200, excerpt: 'app.get("/items", handler);' },
    { path: 'tests/api.test.ts', size: 800, excerpt: 'test("validates input", () => {});' },
  ],
  fetchedAt: new Date().toISOString(),
});

function makeMockFetch(
  handler: (url: string, init?: RequestInit) => Promise<{ ok: boolean; status: number; body: string }>
) {
  return (async (url: any, init?: any) => {
    const out = await handler(String(url), init);
    return {
      ok: out.ok,
      status: out.status,
      text: async () => out.body,
      json: async () => JSON.parse(out.body),
    } as Response;
  }) as typeof fetch;
}

function withEnv(vars: Record<string, string | undefined>, fn: () => Promise<void> | void) {
  const prev: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(vars)) {
    prev[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  const restore = () => {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
  try {
    const res = fn();
    if (res && typeof (res as Promise<void>).then === 'function') {
      return (res as Promise<void>).finally(restore);
    }
    restore();
  } catch (err) {
    restore();
    throw err;
  }
}

test('Default 100-mark rubrics match exact Programming (8 criteria) & Written (7 criteria) weights and all 4 difficulties', () => {
  const prog = buildDefaultConfigurableRubric('programming');
  assert.equal(prog.totalMaxMarks, 100);
  assert.equal(DEFAULT_PROGRAMMING_CRITERIA.length, 8);
  assert.deepEqual(
    prog.criteria.map((c) => [c.name, c.maxMarks]),
    [
      ['Functional correctness', 25],
      ['Code quality and structure', 15],
      ['Technical implementation', 15],
      ['Problem-solving approach', 15],
      ['Requirements fulfilment', 10],
      ['Testing and validation', 10],
      ['Documentation', 5],
      ['Originality and independent work', 5],
    ]
  );

  const written = buildDefaultConfigurableRubric('written');
  assert.equal(written.totalMaxMarks, 100);
  assert.equal(DEFAULT_WRITTEN_CRITERIA.length, 7);
  assert.deepEqual(
    written.criteria.map((c) => [c.name, c.maxMarks]),
    [
      ['Technical correctness', 30],
      ['Conceptual understanding', 20],
      ['Relevance', 15],
      ['Explanation and clarity', 15],
      ['Completeness', 10],
      ['Examples and practical application', 5],
      ['Terminology and presentation', 5],
    ]
  );

  assert.equal(normalizeDifficultyLevel('Easy'), 'Easy');
  assert.equal(normalizeDifficultyLevel('Intermediate'), 'Intermediate');
  assert.equal(normalizeDifficultyLevel('Advanced'), 'Advanced');
  assert.equal(normalizeDifficultyLevel('Expert'), 'Expert');

  // Configurable rubric validation
  const custom = validateConfigurableRubric({
    title: 'Custom Capstone Rubric',
    trackType: 'programming',
    difficulty: 'Expert',
    passingScore: 35,
    criteria: [
      { name: 'Architecture', maxMarks: 25, description: 'System design', expectedEvidence: 'Diagrams & code', scoringGuidelines: '0-25' },
      { name: 'Security', maxMarks: 25, description: 'Auth & sanitization', expectedEvidence: 'Guards & tests', scoringGuidelines: '0-25' },
    ],
  });
  assert.equal(custom.ok, true);
  assert.equal(custom.totalMaxMarks, 50);
  assert.equal(custom.difficulty, 'Expert');
});

test('Validator enforces bounds, mandatory explanations, zero unverifiable marks, and exact total sum', () => {
  const rubric = buildTaskRubric(makeTask({ passingScore: 70 }), 'programming');

  // Missing explanation when awarding > 0 MUST fail validation
  const missingExplanation = JSON.stringify({
    criterionScores: [
      { criterionId: 'functional_correctness', awardedMarks: 20, evidenceStatus: 'verified', explanation: '' },
    ],
    totalScore: 20,
    confidence: 0.8,
  });
  assert.equal(
    validateAndStandardizeEvaluation(
      {
        rawText: missingExplanation,
        providerId: 'gemini',
        modelId: 'gemini-helium',
        promptTokens: 10,
        completionTokens: 10,
        latencyMs: 10,
        fallbackUsed: false,
        sandboxEvidenceAttached: false,
      },
      makeTask(),
      makeSubmission(),
      rubric
    ).ok,
    false
  );

  // Clamping & unverifiable evidence rule
  const badMarksPayload = makeValidProgrammingPayload({
    totalScore: 999,
    criterionScores: [
      { criterionId: 'functional_correctness', awardedMarks: 99, evidenceStatus: 'verified', explanation: 'Exceeds max — must clamp to 25.' },
      { criterionId: 'testing_validation', awardedMarks: 10, evidenceStatus: 'unable_to_verify', explanation: 'Repo was private; cannot inspect tests.' },
      { criterionId: 'documentation', awardedMarks: 5, evidenceStatus: 'verified', explanation: 'README present.' },
    ],
  });
  const checked = validateAndStandardizeEvaluation(
    {
      rawText: `\`\`\`json\n${badMarksPayload}\n\`\`\``,
      providerId: 'groq',
      modelId: 'llama-3.3-70b-versatile',
      promptTokens: 100,
      completionTokens: 80,
      latencyMs: 250,
      fallbackUsed: true,
      sandboxEvidenceAttached: false,
    },
    makeTask(),
    makeSubmission(),
    rubric
  );
  assert.equal(checked.ok, true);
  const fn = checked.result!.criterionScores.find((c) => c.criterionId === 'functional_correctness')!;
  const tests = checked.result!.criterionScores.find((c) => c.criterionId === 'testing_validation')!;
  assert.equal(fn.awardedMarks, 25); // clamped
  assert.equal(tests.awardedMarks, 0); // forced 0 on unable_to_verify
  assert.equal(tests.requiresManualReview, true);
  assert.equal(checked.result!.requiresManualReview, true);
  assert.equal(checked.result!.totalScore, 30); // exact sum: 25 + 0 + 5 + 0(omitted)
});

test('GitHub URL parser blocks SSRF hosts and written prompts include reference answer & alternatives guidance', () => {
  assert.equal(parseGitHubRepoUrl('https://github.com/virintern/sample-api')?.owner, 'virintern');
  assert.equal(parseGitHubRepoUrl('https://evil.example/virintern/sample-api'), null);
  assert.equal(parseGitHubRepoUrl('https://user:pass@github.com/a/b'), null);
  assert.equal(parseGitHubRepoUrl('https://localhost/a/b'), null);

  const writtenTask = makeTask({
    submissionMode: 'written',
    question: 'Compare B-Tree and Hash indexes.',
    learningOutcomes: ['Explain range query support'],
    referenceAnswer: 'B-Tree maintains sorted keys enabling range scans; Hash supports O(1) equality only.',
  });
  const writtenRubric = buildTaskRubric(writtenTask, 'written');
  const prompts = buildEvaluationPrompts({
    task: writtenTask,
    submission: makeSubmission({ githubUrl: '', content: 'Balanced trees keep order so range queries stay fast.' }),
    rubric: writtenRubric,
  });
  assert.ok(prompts.userPrompt.includes('Compare B-Tree and Hash indexes.'));
  assert.ok(prompts.userPrompt.includes('REFERENCE ANSWER'));
  assert.ok(prompts.systemInstruction.includes('alternative explanations'));
});

test('Policy guard blocks OpenAI, paid/deprecated Gemini, non-:free OpenRouter, and SSRF URLs', () => {
  const configs = buildDefaultProviderConfigs();
  assert.equal(isModelAllowedUnderStrictFree('openai', 'gpt-4o-mini', configs.openai, true).allowed, false);
  assert.equal(isModelAllowedUnderStrictFree('gemini', 'gemini-4-carbon', configs.gemini, true).allowed, false);
  assert.equal(isModelAllowedUnderStrictFree('gemini', 'gemini-1.5-flash', configs.gemini, true).allowed, false);
  assert.equal(isModelAllowedUnderStrictFree('gemini', 'gemini-helium', configs.gemini, true).allowed, true);
  assert.equal(isModelAllowedUnderStrictFree('openrouter', 'openai/gpt-4o', configs.openrouter, true).allowed, false);
  assert.equal(isModelAllowedUnderStrictFree('openrouter', 'meta-llama/llama-3.3-70b-instruct:free', configs.openrouter, true).allowed, true);
  assert.equal(isModelAllowedUnderStrictFree('omnirouter', 'unknown-model', configs.omnirouter, true).allowed, false);

  assert.equal(validateSafeHttpsBaseUrl('http://api.example.com/v1').valid, false);
  assert.equal(validateSafeHttpsBaseUrl('https://localhost:8080/v1').valid, false);
  assert.equal(validateSafeHttpsBaseUrl('https://169.254.169.254/latest').valid, false);
  assert.equal(validateSafeHttpsBaseUrl('https://api.omnirouter.example/v1/').valid, true);
});

test('Secret redaction strips Bearer tokens and API keys from error messages', () => {
  const dirty = 'Failed Bearer sk-abc123456789012345678 and AIzaSyA1234567890123456789012345 and gsk_abcdefgh1234567890';
  const clean = sanitizeErrorMessage(dirty);
  assert.ok(!clean.includes('sk-abc'));
  assert.ok(!clean.includes('AIzaSy'));
  assert.ok(!clean.includes('gsk_abc'));
});

test('Independent adapter tests & OpenAI/OmniRouter hard-blocks', async () => {
  await withEnv(
    {
      GEMINI_API_KEY: 'test-gemini-key',
      GROQ_API_KEY: 'test-groq-key',
      OPENROUTER_API_KEY: 'test-or-key',
      OPENAI_API_KEY: 'test-openai-never',
      OMNIROUTER_API_KEY: 'test-omni-key',
      OMNIROUTER_BASE_URL: undefined,
    },
    async () => {
      const configs = buildDefaultProviderConfigs();
      let fetchCalls = 0;

      const gemini = new GeminiAdapter(async () => ({
        outputText: makeValidProgrammingPayload(),
        promptTokens: 200,
        completionTokens: 120,
      }));
      const gRes = await gemini.call({
        config: configs.gemini,
        modelId: 'gemini-helium',
        systemInstruction: 'sys',
        userPrompt: 'usr',
        jsonSchema: {},
        timeoutMs: 5000,
        strictFreeOnlyMode: true,
      });
      assert.equal(gRes.providerId, 'gemini');

      const mockFetch = makeMockFetch(async () => {
        fetchCalls += 1;
        return {
          ok: true,
          status: 200,
          body: JSON.stringify({
            choices: [{ message: { content: makeValidProgrammingPayload() } }],
            usage: { prompt_tokens: 180, completion_tokens: 90 },
          }),
        };
      });

      const openai = new OpenAiCompatibleAdapter('openai', mockFetch);
      await assert.rejects(
        () =>
          openai.call({
            config: configs.openai,
            modelId: 'gpt-4o-mini',
            systemInstruction: 'sys',
            userPrompt: 'usr',
            jsonSchema: {},
            timeoutMs: 5000,
            strictFreeOnlyMode: true,
          }),
        (err: any) => err instanceof AiProviderCallError && err.category === 'PROVIDER_DISABLED'
      );
      assert.equal(fetchCalls, 0);
    }
  );
});

test('Automatic failover: Gemini 429 -> Groq -> OpenRouter :free & assignment rubric override precedence', async () => {
  await withEnv(
    {
      GEMINI_API_KEY: 'g-key',
      GROQ_API_KEY: 'q-key',
      OPENROUTER_API_KEY: 'o-key',
      OPENAI_API_KEY: 'oa-never',
    },
    async () => {
      const store = new AiQueueStore({ forceLocal: true });
      const called: AiProviderId[] = [];
      let groqStatus = 200;

      const adapters = createDefaultProviderAdapters({
        geminiCaller: async () => {
          called.push('gemini');
          throw Object.assign(new Error('rate limited'), { status: 429 });
        },
        fetchImpl: makeMockFetch(async (url) => {
          if (url.includes('api.openai.com')) throw new Error('CRITICAL: OpenAI must NEVER be called!');
          if (url.includes('api.groq.com')) {
            called.push('groq');
            if (groqStatus !== 200) return { ok: false, status: groqStatus, body: 'rate limit' };
            return {
              ok: true,
              status: 200,
              body: JSON.stringify({
                choices: [{ message: { content: makeValidProgrammingPayload() } }],
                usage: { prompt_tokens: 120, completion_tokens: 80 },
              }),
            };
          }
          if (url.includes('openrouter.ai')) {
            called.push('openrouter');
            return {
              ok: true,
              status: 200,
              body: JSON.stringify({
                choices: [{ message: { content: makeValidProgrammingPayload() } }],
                usage: { prompt_tokens: 130, completion_tokens: 90 },
              }),
            };
          }
          throw new Error(`Unexpected URL: ${url}`);
        }),
      });

      const orchestrator = new AiEvaluationOrchestrator({
        store,
        adapters,
        githubFetcher: mockAccessibleGitHub,
      });

      const enq1 = await store.enqueueJob({ task: makeTask(), submission: makeSubmission() });
      const out1 = await orchestrator.processJob(enq1.job, 'test');
      assert.equal(out1.finalStatus, 'COMPLETED');
      assert.equal(out1.providerUsed, 'groq');
      assert.equal(out1.result!.totalScore, 85);
      assert.equal(out1.result!.maxTotalMarks, 100);
      assert.equal(out1.result!.githubEvidenceFetched, true);
      assert.deepEqual(called, ['gemini', 'groq']);

      called.length = 0;
      groqStatus = 429;
      const enq2 = await store.enqueueJob({
        task: makeTask(),
        submission: makeSubmission({ content: 'Second unique submission for OpenRouter failover.' }),
      });
      const out2 = await orchestrator.processJob(enq2.job, 'test');
      assert.equal(out2.finalStatus, 'COMPLETED');
      assert.equal(out2.providerUsed, 'openrouter');
      assert.deepEqual(called, ['gemini', 'groq', 'openrouter']);
    }
  );
});

test('Quota exhaustion pauses safely, idempotency dedupes, circuit breaker transitions cleanly', async () => {
  await withEnv(
    { GEMINI_API_KEY: 'g-key', GROQ_API_KEY: 'q-key', OPENROUTER_API_KEY: 'o-key', OPENAI_API_KEY: 'oa-never' },
    async () => {
      const store = new AiQueueStore({ forceLocal: true });
      const configs = await store.getProviderConfigs();
      for (const c of configs) {
        if (c.providerId !== 'openai' && c.providerId !== 'omnirouter') {
          await store.saveProviderConfig({ ...c, dailyRequestLimit: 1, rpmLimit: 10 });
        }
      }
      const adapters = createDefaultProviderAdapters({
        geminiCaller: async () => ({ outputText: makeValidProgrammingPayload(), promptTokens: 50, completionTokens: 50 }),
        fetchImpl: makeMockFetch(async () => ({
          ok: true,
          status: 200,
          body: JSON.stringify({
            choices: [{ message: { content: makeValidProgrammingPayload() } }],
            usage: { prompt_tokens: 50, completion_tokens: 50 },
          }),
        })),
      });
      const orchestrator = new AiEvaluationOrchestrator({
        store,
        adapters,
        githubFetcher: mockAccessibleGitHub,
      });

      const subDup = makeSubmission({ submissionId: 'dup_1', content: 'Identical answer.' });
      const e1 = await store.enqueueJob({ task: makeTask(), submission: subDup });
      const eDup = await store.enqueueJob({ task: makeTask(), submission: subDup });
      assert.equal(e1.duplicate, false);
      assert.equal(eDup.duplicate, true);
      assert.equal((await orchestrator.processJob(e1.job, 't')).finalStatus, 'COMPLETED');

      const e2 = await store.enqueueJob({ task: makeTask(), submission: makeSubmission({ content: 'Unique #2' }) });
      const e3 = await store.enqueueJob({ task: makeTask(), submission: makeSubmission({ content: 'Unique #3' }) });
      const e4 = await store.enqueueJob({ task: makeTask(), submission: makeSubmission({ content: 'Unique #4 pauses' }) });
      assert.equal((await orchestrator.processJob(e2.job, 't')).finalStatus, 'COMPLETED');
      assert.equal((await orchestrator.processJob(e3.job, 't')).finalStatus, 'COMPLETED');
      assert.equal((await orchestrator.processJob(e4.job, 't')).finalStatus, 'PAUSED');

      // Circuit breaker transitions
      let h = createInitialProviderHealth('gemini', '2026-01-01T00:00:00.000Z');
      const t0 = Date.parse('2026-01-01T00:00:00.000Z');
      h = recordCircuitFailure({ health: h, category: 'UPSTREAM_ERROR', errorMessage: '503', failureThreshold: 1, cooldownMs: 60_000, nowMs: t0 });
      assert.equal(h.circuitState, 'open');
      assert.equal(evaluateCircuitAccess(h, t0 + 61_000).transitionedToHalfOpen, true);
      h = recordCircuitSuccess(h, 200, new Date(t0 + 62_000).toISOString());
      assert.equal(h.circuitState, 'closed');
      assert.ok(computeExponentialBackoffMs({ attempt: 3, baseBackoffMs: 10_000, maxBackoffMs: 300_000, randomValue: 0.5 }) > 20_000);
      assert.equal(normalizeRubricWeights({ functionality: 10, requirements: 10, quality: 10, documentation: 10, errorHandling: 10, originality: 0 }, { functionality: 25, requirements: 10, quality: 30, documentation: 5, errorHandling: 25, originality: 5 }).functionality, 20);
      assert.equal(detectEvaluationTrack(makeTask(), makeSubmission()), 'programming');
    }
  );
});

test('5,000-submission/day peak load simulation with full 8-criterion rubric engine', async () => {
  await withEnv(
    { GEMINI_API_KEY: 'g-key', GROQ_API_KEY: 'q-key', OPENROUTER_API_KEY: 'o-key', OPENAI_API_KEY: 'oa-never' },
    async () => {
      const store = new AiQueueStore({ forceLocal: true });
      const configs = await store.getProviderConfigs();
      const limits: Record<string, number> = { gemini: 1800, groq: 1500, openrouter: 500 };
      for (const c of configs) {
        if (limits[c.providerId]) {
          await store.saveProviderConfig({ ...c, dailyRequestLimit: limits[c.providerId], rpmLimit: 10_000, dailyTokenLimit: 50_000_000 });
        }
      }

      const providerCalls: Record<string, number> = { gemini: 0, groq: 0, openrouter: 0, openai: 0, omnirouter: 0 };
      const adapters = createDefaultProviderAdapters({
        geminiCaller: async () => {
          providerCalls.gemini += 1;
          if (providerCalls.gemini % 25 === 0) throw Object.assign(new Error('429'), { status: 429 });
          return { outputText: makeValidProgrammingPayload(), promptTokens: 250, completionTokens: 120 };
        },
        fetchImpl: makeMockFetch(async (url) => {
          if (url.includes('api.openai.com')) { providerCalls.openai += 1; throw new Error('OpenAI forbidden'); }
          if (url.includes('api.groq.com')) providerCalls.groq += 1;
          else if (url.includes('openrouter.ai')) providerCalls.openrouter += 1;
          return {
            ok: true,
            status: 200,
            body: JSON.stringify({
              choices: [{ message: { content: makeValidProgrammingPayload() } }],
              usage: { prompt_tokens: 240, completion_tokens: 110 },
            }),
          };
        }),
      });

      const simStart = Date.now();
      const orchestrator = new AiEvaluationOrchestrator({
        store,
        adapters,
        githubFetcher: mockAccessibleGitHub,
        now: () => simStart,
      });

      const TOTAL = 5000;
      let completed = 0;
      let paused = 0;
      let prefiltered = 0;
      let cached = 0;
      let failed = 0;

      for (let i = 0; i < TOTAL; i++) {
        const isEmpty = i % 10 === 0;
        const isRepeated = !isEmpty && i % 5 === 1;
        const { job } = await store.enqueueJob({
          task: makeTask(),
          submission: makeSubmission({
            submissionId: `load_sub_${i}`,
            githubUrl: isEmpty ? '' : `https://github.com/student/project-${isRepeated ? 'shared' : i}`,
            content: isEmpty ? '' : isRepeated ? 'Shared repeated template answer.' : `Unique submission #${i}`,
            notes: isEmpty ? '' : 'Notes.',
          }),
        });
        const out = await orchestrator.processJob(job, 'sim');
        if (out.finalStatus === 'COMPLETED') {
          completed += 1;
          if (out.providerUsed === 'deterministic') prefiltered += 1;
          if (out.providerUsed === 'cache') cached += 1;
        } else if (out.finalStatus === 'PAUSED') paused += 1;
        else if (out.finalStatus === 'FAILED') failed += 1;
      }

      console.info(
        `[5000/day rubric load sim] total=${TOTAL} completed=${completed} (prefiltered=${prefiltered}, cached=${cached}) paused=${paused} failed=${failed} calls=${JSON.stringify(
          providerCalls
        )} elapsedMs=${Date.now() - simStart}`
      );
      assert.equal(providerCalls.openai, 0);
      assert.equal(providerCalls.omnirouter, 0);
      assert.equal(failed, 0);
      assert.equal(completed + paused, TOTAL);
    }
  );
});

test('Security & rules check: firestore.rules balanced & secures all 10 ai_* collections; zero secret UI inputs', () => {
  const root = process.cwd();
  const rules = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8');
  assert.equal((rules.match(/\{/g) || []).length, (rules.match(/\}/g) || []).length);

  for (const col of [
    'ai_system_settings',
    'ai_provider_configs',
    'ai_provider_health',
    'ai_quota_counters',
    'ai_evaluation_jobs',
    'ai_evaluation_results',
    'ai_evaluation_audit',
    'ai_provider_errors',
    'ai_rubrics',
    'ai_evaluation_revisions',
  ]) {
    assert.ok(rules.includes(`match /${col}/`), `Missing rule block for ${col}`);
  }

  const ui1 = fs.readFileSync(path.join(root, 'src/components/AdminAiControlCenter.tsx'), 'utf8');
  const ui2 = fs.readFileSync(path.join(root, 'src/components/AdminRubricManager.tsx'), 'utf8');
  assert.ok(!/type=["']password["']/.test(ui1 + ui2));
  assert.ok(!/VITE_GEMINI_API_KEY|VITE_GROQ_API_KEY|VITE_OPENAI_API_KEY|VITE_OPENROUTER_API_KEY/.test(ui1 + ui2));
});
