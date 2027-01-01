import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import express from 'express';
import type {
  AiEvaluationSubmissionSnapshot,
  AiEvaluationTaskSnapshot,
  AiProviderId,
} from '../../types/aiEvaluation.ts';
import type { AdapterCallResponse, AiProviderAdapter } from './adapters/types.ts';
import { AiProviderCallError } from './adapters/types.ts';
import { AiEvaluationOrchestrator } from './orchestrator.ts';
import { AiQueueStore, FirestorePersistenceError } from './queueStore.ts';
import { registerAiEvaluationRoutes } from './routes.ts';

function makeValidWrittenJson(scorePct = 0.85) {
  const m = (max: number) => Math.round(max * scorePct);
  return JSON.stringify({
    criterionScores: [
      {
        criterionId: 'technical_correctness',
        awardedMarks: m(30),
        evidenceStatus: 'verified',
        observedEvidence: 'Accurate explanation of idempotency keys and exponential backoff.',
        explanation: 'All technical facts stated in the submission are accurate.',
      },
      {
        criterionId: 'conceptual_understanding',
        awardedMarks: m(20),
        evidenceStatus: 'verified',
        observedEvidence: 'Clearly distinguishes retryable transient errors from terminal auth errors.',
        explanation: 'Shows solid grasp of distributed queue reliability.',
      },
      {
        criterionId: 'relevance',
        awardedMarks: m(15),
        evidenceStatus: 'verified',
        observedEvidence: 'Directly addresses the task prompt throughout.',
        explanation: 'Answer stays focused on the assigned topic.',
      },
      {
        criterionId: 'explanation_clarity',
        awardedMarks: m(15),
        evidenceStatus: 'verified',
        observedEvidence: 'Structured sections with concise technical wording.',
        explanation: 'Easy to follow explanation.',
      },
      {
        criterionId: 'completeness',
        awardedMarks: m(10),
        evidenceStatus: 'verified',
        observedEvidence: 'Covers enqueue, claiming, failover, and error logging.',
        explanation: 'All required parts included.',
      },
      {
        criterionId: 'examples_practical_application',
        awardedMarks: m(5),
        evidenceStatus: 'verified',
        observedEvidence: 'Includes concrete webhook retry example.',
        explanation: 'Good practical example.',
      },
      {
        criterionId: 'terminology_presentation',
        awardedMarks: m(5),
        evidenceStatus: 'verified',
        observedEvidence: 'Uses standard engineering terminology.',
        explanation: 'Clean formatting and terms.',
      },
    ],
    requirementResults: [
      {
        requirement: 'Explain idempotent queues',
        status: 'verified',
        feedback: 'Properly explained deterministic job keys.',
      },
    ],
    strengths: ['Clear architecture breakdown'],
    weaknesses: ['Could mention dead-letter alerting'],
    improvementAreas: ['Add concrete SLO target'],
    detailedFeedback: 'Solid written response covering idempotent async evaluation queues.',
    detectedIssues: [],
    improvementSuggestions: ['Document lease expiry recovery edge cases.'],
    confidence: 0.91,
  });
}

function makeSampleTask(): AiEvaluationTaskSnapshot {
  return {
    taskId: 'task-written-2',
    taskNumber: 2,
    title: 'Design an Idempotent Evaluation Queue',
    description: 'Explain deterministic job keys, lease expiry, failover, and retries.',
    domainId: 'backend',
    domainName: 'Backend Engineering',
    difficulty: 'Intermediate',
    passingScore: 70,
    requirements: ['Explain idempotent queues'],
    submissionMode: 'written',
  };
}

function makeSampleSubmission(submissionId: string, attemptNumber = 1): AiEvaluationSubmissionSnapshot {
  return {
    submissionId,
    userId: 'student_e2e_1',
    userName: 'Test Intern',
    userEmail: 'intern@example.com',
    attemptNumber,
    content:
      'An idempotent queue derives a deterministic job ID from submissionId, attemptNumber, and rubricVersion. Workers claim leases atomically, recover abandoned leases after expiry, apply exponential backoff on retryable failures, fail over across providers in priority order, and log every error without fabricating marks.',
    githubUrl: '',
    projectUrl: '',
    driveUrl: '',
    fileUrls: [],
    notes: 'Practical webhook retry example included.',
    submittedAt: new Date().toISOString(),
  };
}

function makeStubAdapter(
  providerId: AiProviderId,
  handler: () => Promise<AdapterCallResponse>,
  configured = true
): AiProviderAdapter {
  return {
    providerId,
    isSecretConfigured: () => configured,
    isEndpointConfigured: () => configured,
    call: async () => handler(),
  };
}

describe('AI Evaluation Pipeline End-to-End Reliability', () => {
  it('enqueues exactly one job per submission+attempt and suppresses duplicates', async () => {
    const store = new AiQueueStore({ forceLocal: true });
    const task = makeSampleTask();
    const submission = makeSampleSubmission('sub_e2e_dedupe_1', 1);

    const first = await store.enqueueJob({ task, submission });
    const second = await store.enqueueJob({ task, submission });

    assert.equal(first.duplicate, false);
    assert.equal(second.duplicate, true);
    assert.equal(first.job.jobId, second.job.jobId);
    assert.equal(first.job.status, 'PENDING');

    const counts = await store.getQueueCounts();
    assert.equal(counts.total, 1);
    assert.equal(counts.PENDING, 1);

    const audit = await store.listAudit(10);
    assert.ok(audit.some((a) => a.action === 'JOB_DUPLICATE_SKIPPED'));
  });

  it('executes failover sequence Gemini -> Groq -> OpenRouter and records real metadata & errors', async () => {
    const store = new AiQueueStore({ forceLocal: true });
    const called: string[] = [];

    const adapters: Record<AiProviderId, AiProviderAdapter> = {
      gemini: makeStubAdapter('gemini', async () => {
        called.push('gemini');
        throw new AiProviderCallError({
          providerId: 'gemini',
          category: 'QUOTA_EXHAUSTED',
          httpStatus: 403,
          retryable: false,
          message: 'Gemini free tier quota unavailable (403).',
        });
      }),
      groq: makeStubAdapter('groq', async () => {
        called.push('groq');
        throw new AiProviderCallError({
          providerId: 'groq',
          category: 'RATE_LIMITED',
          httpStatus: 429,
          retryable: true,
          message: 'Groq rate limit exceeded (429).',
        });
      }),
      openrouter: makeStubAdapter('openrouter', async () => {
        called.push('openrouter');
        return {
          providerId: 'openrouter',
          modelId: 'meta-llama/llama-3.3-70b-instruct:free',
          rawText: makeValidWrittenJson(0.8),
          promptTokens: 120,
          completionTokens: 220,
          latencyMs: 410,
        };
      }),
      openai: makeStubAdapter('openai', async () => {
        called.push('openai');
        throw new Error('OpenAI must NEVER be called under strict free-only mode');
      }, true),
      omnirouter: makeStubAdapter('omnirouter', async () => {
        called.push('omnirouter');
        throw new Error('OmniRouter must remain disabled');
      }, false),
    };

    // Enable Groq + OpenRouter configs in local store (Gemini enabled by default)
    const configs = await store.getProviderConfigs();
    for (const c of configs) {
      if (c.providerId === 'gemini') {
        await store.saveProviderConfig({ ...c, enabled: true, priority: 1 });
      } else if (c.providerId === 'groq') {
        await store.saveProviderConfig({ ...c, enabled: true, priority: 2 });
      } else if (c.providerId === 'openrouter') {
        await store.saveProviderConfig({ ...c, enabled: true, priority: 3 });
      }
    }

    const orchestrator = new AiEvaluationOrchestrator({ store, adapters });
    const enq = await store.enqueueJob({
      task: makeSampleTask(),
      submission: makeSampleSubmission('sub_e2e_chain_1', 1),
    });

    const claimed = await store.claimJobById(enq.job.jobId, 'e2e-worker');
    assert.ok(claimed);
    assert.equal(claimed.status, 'PROCESSING');

    const outcome = await orchestrator.processJob(claimed, 'e2e-worker');
    assert.deepEqual(called, ['gemini', 'groq', 'openrouter']);
    assert.equal(outcome.finalStatus, 'COMPLETED');
    assert.equal(outcome.providerUsed, 'openrouter');
    assert.ok(outcome.result);
    assert.equal(outcome.result.advisoryOnly, true);
    assert.equal(outcome.result.evaluatorType, 'AI');
    assert.equal(outcome.result.fallbackUsed, true);
    assert.equal(outcome.result.totalScore, 80);

    // Ensure errors from Gemini & Groq were logged
    const errors = await store.listProviderErrors(10);
    assert.equal(errors.length, 2);
    assert.ok(errors.some((e) => e.providerId === 'gemini' && e.httpStatus === 403));
    assert.ok(errors.some((e) => e.providerId === 'groq' && e.httpStatus === 429));

    // Ensure quota counters incremented for all 3 tried providers
    const dateKey = new Date().toISOString().slice(0, 10);
    assert.equal((await store.getQuotaCounter('gemini', dateKey)).requestsFailed, 1);
    assert.equal((await store.getQuotaCounter('groq', dateKey)).rateLimitHits, 1);
    assert.equal((await store.getQuotaCounter('openrouter', dateKey)).requestsSucceeded, 1);

    // Ensure completed job cannot be re-claimed by claimJobById
    const secondClaim = await store.claimJobById(enq.job.jobId, 'e2e-worker-2');
    assert.equal(secondClaim, null);
  });

  it('pauses cleanly with zero fake marks when all eligible providers fail with quota exhaustion', async () => {
    const store = new AiQueueStore({ forceLocal: true });
    const adapters: Record<AiProviderId, AiProviderAdapter> = {
      gemini: makeStubAdapter('gemini', async () => {
        throw new AiProviderCallError({
          providerId: 'gemini',
          category: 'QUOTA_EXHAUSTED',
          httpStatus: 403,
          retryable: false,
          message: 'Free tier unavailable.',
        });
      }),
      groq: makeStubAdapter('groq', async () => {
        throw new Error('Not configured');
      }, false),
      openrouter: makeStubAdapter('openrouter', async () => {
        throw new Error('Not configured');
      }, false),
      openai: makeStubAdapter('openai', async () => {
        throw new Error('Must never be called');
      }, true),
      omnirouter: makeStubAdapter('omnirouter', async () => {
        throw new Error('Disabled');
      }, false),
    };

    const orchestrator = new AiEvaluationOrchestrator({ store, adapters });
    const enq = await store.enqueueJob({
      task: makeSampleTask(),
      submission: makeSampleSubmission('sub_e2e_pause_1', 1),
    });
    const claimed = await store.claimJobById(enq.job.jobId, 'e2e-worker');
    assert.ok(claimed);

    const outcome = await orchestrator.processJob(claimed, 'e2e-worker');
    assert.equal(outcome.finalStatus, 'PAUSED');
    assert.equal(outcome.result, undefined);

    const savedJob = await store.getJob(enq.job.jobId);
    assert.equal(savedJob?.status, 'PAUSED');
    assert.equal(savedJob?.resultId, null);
    assert.equal(savedJob?.lastErrorCategory, 'QUOTA_EXHAUSTED');

    const counts = await store.getQueueCounts();
    assert.equal(counts.PAUSED, 1);
    assert.equal(counts.COMPLETED, 0);
  });

  it('exposes diagnostics and enforces idempotent leasing via Express routes + SSE events', async () => {
    const store = new AiQueueStore({ forceLocal: true });
    const events: Array<{ jobId: string; submissionId: string; status: string }> = [];
    const app = express();
    app.use(express.json());

    const fakeAuth: express.RequestHandler = (req, _res, next) => {
      (req as any).authUser = { uid: 'admin_1', email: 'admin@virintern.in' };
      (req as any).isAdminCaller = true;
      next();
    };

    const hooks = registerAiEvaluationRoutes(app, {
      requireAuth: fakeAuth,
      requireAdmin: fakeAuth,
      store,
      onJobUpdated: (evt) => events.push(evt),
    });

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      // Enqueue via hook (emits SSE update)
      const enq = await hooks.enqueueSubmission({
        task: makeSampleTask(),
        submission: makeSampleSubmission('sub_route_1', 1),
      });
      assert.ok(enq);
      assert.equal(enq.duplicate, false);
      assert.equal(enq.status, 'PENDING');
      assert.ok(events.some((e) => e.jobId === enq.jobId && e.status === 'PENDING'));

      // Check overview includes non-secret diagnostics
      const overviewRes = await fetch(`${baseUrl}/api/ai-eval/admin/overview`);
      assert.equal(overviewRes.status, 200);
      const overview = (await overviewRes.json()) as any;
      assert.equal(overview.queueCounts.PENDING, 1);
      assert.equal(overview.diagnostics.storageBackend, 'local_ephemeral');
      assert.equal(typeof overview.diagnostics.geminiKeyConfigured, 'boolean');
      assert.equal(typeof overview.diagnostics.groqKeyConfigured, 'boolean');
      assert.equal(typeof overview.diagnostics.openrouterKeyConfigured, 'boolean');
      assert.equal(overview.diagnostics.apiKey, undefined);

      // Internal worker route rejects unauthorized caller
      const unauthRes = await fetch(`${baseUrl}/api/ai-eval/internal/process-job`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jobId: enq.jobId }),
      });
      assert.equal(unauthRes.status, 401);

      // Concurrent processJobNow calls only claim once (in-flight lock + lease check)
      const [r1, r2] = await Promise.all([
        hooks.processJobNow(enq.jobId, 'worker-a'),
        hooks.processJobNow(enq.jobId, 'worker-b'),
      ]);
      // Exactly one worker runs (if any provider key is set it runs; otherwise PAUSED cleanly)
      assert.equal([r1, r2].filter(Boolean).length, 1);

      // Admin live health check runs and returns honest Firestore + provider statuses
      const healthRes = await fetch(`${baseUrl}/api/ai-eval/admin/health-check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(healthRes.status, 200);
      const healthJson = (await healthRes.json()) as any;
      assert.equal(healthJson.success, true);
      assert.equal(typeof healthJson.firestoreHealth.ok, 'boolean');
      assert.ok(Array.isArray(healthJson.results));
      assert.ok(Array.isArray(healthJson.overview.diagnostics.missingEnvVars));
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('refuses silent local_ephemeral fallback in production when FIREBASE_SERVICE_ACCOUNT_JSON is missing', async () => {
    const prevSa = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    const prevGsa = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
    delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    delete process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
    try {
      const prodStore = new AiQueueStore({ requirePersistence: true });
      assert.equal(prodStore.mode, 'firestore_unavailable');
      assert.equal(prodStore.productionPersistenceBlocked, true);
      assert.ok(prodStore.serviceAccountError?.includes('FIREBASE_SERVICE_ACCOUNT_JSON'));

      await assert.rejects(
        () =>
          prodStore.enqueueJob({
            task: makeSampleTask(),
            submission: makeSampleSubmission('sub_prod_block_1', 1),
          }),
        (err: any) => err instanceof FirestorePersistenceError
      );

      const fsHealth = await prodStore.checkFirestoreHealth();
      assert.equal(fsHealth.ok, false);
      assert.equal(fsHealth.mode, 'firestore_unavailable');
    } finally {
      if (prevSa !== undefined) process.env.FIREBASE_SERVICE_ACCOUNT_JSON = prevSa;
      if (prevGsa !== undefined) process.env.GOOGLE_SERVICE_ACCOUNT_JSON = prevGsa;
    }
  });
});
