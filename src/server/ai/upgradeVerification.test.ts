/**
 * Comprehensive Verification Suite for VirIntern Intelligent Task Verification
 * & AI Evaluation Engine Upgrade (Parts A–H).
 *
 * Covers:
 * - 8 Task 1 Social Verification tests
 * - 14 Tasks 2–5 Repository / Live Demo / Rubric / Orchestrator / Resilience tests
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type {
  AiEvaluationSubmissionSnapshot,
  AiEvaluationTaskSnapshot,
  AiProviderId,
} from '../../types/aiEvaluation.ts';
import type { AiProviderAdapter } from './adapters/types.ts';
import { AiProviderCallError } from './adapters/types.ts';
import { fetchLiveDemoEvidence } from './demoEvidence.ts';
import { fetchGitHubRepositoryEvidence } from './githubEvidence.ts';
import { AiEvaluationOrchestrator } from './orchestrator.ts';
import { AiQueueStore } from './queueStore.ts';
import {
  DEFAULT_PROGRAMMING_CRITERIA,
  buildEvaluationPrompts,
  buildTaskRubric,
} from './rubrics.ts';
import {
  DEFAULT_TARGET_YOUTUBE_CHANNEL_ID,
  evaluateTask1OverallStatus,
  verifyLinkedInPostEvidence,
  verifyYouTubeSubscription,
} from './socialVerification.ts';

function makeJsonResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function makeHtmlResponse(status: number, html: string, headers: Record<string, string> = {}) {
  return new Response(html, {
    status,
    headers: { 'content-type': 'text/html', ...headers },
  });
}

function makeFakeFetch(routes: Record<string, Response | (() => Response | Promise<Response>)>): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    for (const [pattern, handler] of Object.entries(routes)) {
      if (url.includes(pattern)) {
        return typeof handler === 'function' ? handler() : handler.clone();
      }
    }
    return new Response('Not found', { status: 404 });
  }) as typeof fetch;
}

function makeMockTask(overrides: Partial<AiEvaluationTaskSnapshot> = {}): AiEvaluationTaskSnapshot {
  return {
    taskId: 'task_2_web',
    taskNumber: 2,
    title: 'Build Task Tracker REST API',
    description: 'Create an Express REST API with auth middleware, CRUD routes, and tests.',
    domainId: 'web-dev',
    domainName: 'Full-Stack Web Development',
    difficulty: 'Intermediate',
    passingScore: 70,
    requirements: [
      'Implement CRUD endpoints for tasks',
      'Add input validation and error handling',
      'Include automated tests and setup README',
    ],
    submissionMode: 'programming',
    ...overrides,
  };
}

function makeMockSubmission(
  overrides: Partial<AiEvaluationSubmissionSnapshot> = {}
): AiEvaluationSubmissionSnapshot {
  return {
    submissionId: 'sub_test_001',
    userId: 'student_001',
    attemptNumber: 1,
    content: 'Implemented Express task tracker API with tests and README.',
    githubUrl: 'https://github.com/student/task-tracker-api',
    projectUrl: 'https://task-tracker-demo.vercel.app',
    driveUrl: '',
    fileUrls: [],
    notes: 'Built Express task tracker API with input validation and unit tests.',
    submittedAt: '2026-12-30T10:00:00.000Z',
    ...overrides,
  };
}

function buildValidProgrammingJson(scoreOverrides?: Partial<Record<string, { marks: number; status: string }>>) {
  const criterionScores = DEFAULT_PROGRAMMING_CRITERIA.map((c) => {
    const ov = scoreOverrides?.[c.criterionId];
    const marks = ov ? ov.marks : Math.round(c.maxMarks * 0.8);
    const status = ov ? ov.status : 'verified';
    return {
      criterionId: c.criterionId,
      name: c.name,
      awardedMarks: marks,
      evidenceStatus: status,
      observedEvidence: `Observed evidence for ${c.name}.`,
      explanation: `Evaluated ${c.name} directly from inspected submission evidence.`,
    };
  });
  const totalScore = criterionScores.reduce((s, c) => s + (c.evidenceStatus === 'unable_to_verify' ? 0 : c.awardedMarks), 0);
  return JSON.stringify({
    criterionScores,
    totalScore,
    requirementResults: [
      { requirement: 'CRUD endpoints', status: 'implemented', feedback: 'Routes verified in src/server.ts.' },
      { requirement: 'Input validation', status: 'partially_implemented', feedback: 'Basic checks present.' },
      { requirement: 'Automated tests', status: 'implemented', feedback: 'Test suite detected.' },
    ],
    strengths: ['Clean Express route structure'],
    improvementAreas: ['Add more edge-case tests'],
    weaknesses: [],
    missingRequirements: [],
    potentialInconsistencies: [],
    detailedFeedback: 'Solid submission evaluated against the rubric.',
    confidence: 0.88,
  });
}

function createTestAdapters(handlers: Partial<Record<AiProviderId, AiProviderAdapter['call']>>) {
  const make = (providerId: AiProviderId): AiProviderAdapter => ({
    providerId,
    isSecretConfigured: () => Boolean(handlers[providerId]),
    isEndpointConfigured: () => Boolean(handlers[providerId]),
    call:
      handlers[providerId] ||
      (async () => {
        throw new AiProviderCallError({
          providerId,
          category: 'PROVIDER_DISABLED',
          retryable: false,
          message: 'Disabled in test',
        });
      }),
  });
  return {
    gemini: make('gemini'),
    groq: make('groq'),
    openai: make('openai'),
    openrouter: make('openrouter'),
    omnirouter: make('omnirouter'),
  };
}

// ==================== PART H — TASK 1 (8 TESTS) ====================
describe('Task 1 Social Verification Engine (8 scenarios)', () => {
  it('1. Accepts genuine LinkedIn post URL and verifies via official API when authorized', async () => {
    const fakeFetch = makeFakeFetch({
      'api.linkedin.com/v2/ugcPosts/': makeJsonResponse(200, {
        specificContent: {
          'com.linkedin.ugc.ShareContent': {
            shareCommentary: {
              text: 'Excited to begin my VirIntern virtual internship journey!',
            },
          },
        },
      }),
    });

    const outcome = await verifyLinkedInPostEvidence({
      postUrl: 'https://www.linkedin.com/feed/update/urn:li:activity:7123456789012345678/',
      taskInstructions: 'Share your VirIntern internship commencement announcement',
      authorizedToken: 'valid-test-token',
      fetchImpl: fakeFetch,
    });

    assert.equal(outcome.status, 'verified');
    assert.equal(outcome.verified, true);
    assert.equal(outcome.method, 'official_api');
    assert.equal(outcome.screenshotRequired, false);
  });

  it('2. Rejects invalid LinkedIn URL (non-LinkedIn / profile URL)', async () => {
    const nonLinkedIn = await verifyLinkedInPostEvidence({
      postUrl: 'https://example.com/my-post',
    });
    assert.equal(nonLinkedIn.status, 'invalid_url');
    assert.equal(nonLinkedIn.verified, false);
    assert.equal(nonLinkedIn.screenshotRequired, true);

    const profileUrl = await verifyLinkedInPostEvidence({
      postUrl: 'https://www.linkedin.com/in/johndoe/',
    });
    assert.equal(profileUrl.status, 'invalid_url');
    assert.equal(profileUrl.verified, false);
  });

  it('3. Rejects generic LinkedIn homepage URL as post evidence', async () => {
    const homepage = await verifyLinkedInPostEvidence({
      postUrl: 'https://www.linkedin.com/',
    });
    assert.equal(homepage.status, 'generic_homepage');
    assert.equal(homepage.verified, false);
    assert.equal(homepage.method, 'rejected');

    const feedRoot = await verifyLinkedInPostEvidence({
      postUrl: 'https://www.linkedin.com/feed/',
    });
    assert.equal(feedRoot.status, 'generic_homepage');
    assert.equal(feedRoot.verified, false);
  });

  it('4. Verifies genuine YouTube subscription via subscriptions.list?mine=true with pagination', async () => {
    let callCount = 0;
    const fakeFetch = makeFakeFetch({
      'googleapis.com/youtube/v3/subscriptions': () => {
        callCount += 1;
        if (callCount === 1) {
          return makeJsonResponse(200, {
            items: [{ snippet: { title: 'Other Channel', resourceId: { channelId: 'UCother123' } } }],
            nextPageToken: 'page_2',
          });
        }
        return makeJsonResponse(200, {
          items: [
            {
              snippet: {
                title: 'VirIntern',
                resourceId: { channelId: DEFAULT_TARGET_YOUTUBE_CHANNEL_ID },
              },
            },
          ],
        });
      },
    });

    const outcome = await verifyYouTubeSubscription({
      oauthAccessToken: 'short-lived-oauth-token',
      targetChannelId: DEFAULT_TARGET_YOUTUBE_CHANNEL_ID,
      fetchImpl: fakeFetch,
    });

    assert.equal(outcome.status, 'verified');
    assert.equal(outcome.verified, true);
    assert.equal(outcome.pagesChecked, 2);
    assert.equal(outcome.method, 'youtube_oauth_subscriptions_api');
  });

  it('5. Accurately reports not_subscribed when API succeeds with no matching channel', async () => {
    const fakeFetch = makeFakeFetch({
      'googleapis.com/youtube/v3/subscriptions': makeJsonResponse(200, {
        items: [],
      }),
    });

    const outcome = await verifyYouTubeSubscription({
      oauthAccessToken: 'valid-token',
      targetChannelId: DEFAULT_TARGET_YOUTUBE_CHANNEL_ID,
      fetchImpl: fakeFetch,
    });

    assert.equal(outcome.status, 'not_subscribed');
    assert.equal(outcome.verified, false);
    assert.equal(outcome.manualReviewRequired, false);
  });

  it('6. Handles OAuth permission denied honestly without assuming unsubscribed', async () => {
    const denied = await verifyYouTubeSubscription({ oauthDenied: true });
    assert.equal(denied.status, 'permission_denied');
    assert.equal(denied.verified, false);
    assert.equal(denied.manualReviewRequired, true);
    assert.notEqual(denied.status, 'not_subscribed');
  });

  it('7. Treats YouTube API quota exhaustion as api_error, NEVER as not_subscribed', async () => {
    const fakeFetch = makeFakeFetch({
      'googleapis.com/youtube/v3/subscriptions': makeJsonResponse(403, {
        error: {
          errors: [{ reason: 'quotaExceeded', message: 'Quota exceeded for quota metric' }],
        },
      }),
    });

    const outcome = await verifyYouTubeSubscription({
      oauthAccessToken: 'valid-token',
      fetchImpl: fakeFetch,
    });

    assert.equal(outcome.status, 'api_error');
    assert.equal(outcome.verified, false);
    assert.equal(outcome.manualReviewRequired, true);
    assert.notEqual(outcome.status, 'not_subscribed');
  });

  it('8. Routes unverified Task 1 checks to manual review and allows explicit admin resolution', async () => {
    const linkedin = await verifyLinkedInPostEvidence({
      postUrl: 'https://www.linkedin.com/posts/student_virintern-activity-7123456789/',
      authorizedToken: '',
      screenshotProvided: true,
    });
    assert.equal(linkedin.status, 'manual_review_required');
    assert.equal(linkedin.verified, false);
    assert.equal(linkedin.screenshotRequired, false);

    const youtube = await verifyYouTubeSubscription({});
    assert.equal(youtube.status, 'unconfigured');
    assert.equal(youtube.verified, false);

    const pendingOverall = evaluateTask1OverallStatus({ linkedin, youtube });
    assert.equal(pendingOverall.overallStatus, 'manual_review_required');
    assert.equal(pendingOverall.overallVerified, false);

    const adminApproved = evaluateTask1OverallStatus({
      linkedin,
      youtube,
      adminResolved: true,
    });
    assert.equal(adminApproved.overallStatus, 'verified');
    assert.equal(adminApproved.overallVerified, true);
    assert.equal(adminApproved.adminResolved, true);
  });
});

// ==================== PART H — TASKS 2–5 (14 TESTS) ====================
describe('Tasks 2–5 Evidence & Evaluation Engine (14 scenarios)', () => {
  it('1. Inspects genuine GitHub repository with source files, tests, README, and commits', async () => {
    const fakeFetch = makeFakeFetch({
      '/repos/student/real-app/git/trees/': makeJsonResponse(200, {
        tree: [
          { path: 'README.md', type: 'blob', size: 300 },
          { path: 'src/server.ts', type: 'blob', size: 1200 },
          { path: 'src/server.test.ts', type: 'blob', size: 800 },
        ],
      }),
      '/repos/student/real-app/commits': makeJsonResponse(200, [
        { sha: 'abcdef12345', commit: { message: 'feat: implement CRUD API', author: { name: 'Student' } } },
      ]),
      '/repos/student/real-app/readme': makeJsonResponse(200, {
        encoding: 'base64',
        content: Buffer.from('# Task Tracker API\nSetup: npm install && npm test').toString('base64'),
      }),
      '/repos/student/real-app/contents/': makeJsonResponse(200, {
        encoding: 'base64',
        content: Buffer.from('export const app = () => ({ status: "ok" });').toString('base64'),
      }),
      '/repos/student/real-app': makeJsonResponse(200, {
        default_branch: 'main',
        language: 'TypeScript',
        size: 42,
      }),
    });

    const ev = await fetchGitHubRepositoryEvidence('https://github.com/student/real-app', fakeFetch);
    assert.equal(ev.accessible, true);
    assert.equal(ev.repositoryStatus, 'accessible');
    assert.equal(ev.hasTests, true);
    assert.equal(ev.commitCount, 1);
    assert.ok(ev.sourceFiles.length >= 1);
    assert.ok(ev.readmeExcerpt?.includes('Task Tracker API'));
  });

  it('2. Rejects generic GitHub homepage URL', async () => {
    const ev = await fetchGitHubRepositoryEvidence('https://github.com/');
    assert.equal(ev.accessible, false);
    assert.equal(ev.repositoryStatus, 'generic_homepage');
    assert.equal(ev.isGenericHomepage, true);
    assert.equal(ev.classification, 'verified_failure');
  });

  it('3. Detects nonexistent GitHub repository (404)', async () => {
    const fakeFetch = makeFakeFetch({
      '/repos/student/does-not-exist': makeJsonResponse(404, { message: 'Not Found' }),
    });
    const ev = await fetchGitHubRepositoryEvidence(
      'https://github.com/student/does-not-exist',
      fakeFetch
    );
    assert.equal(ev.accessible, false);
    assert.equal(ev.repositoryStatus, 'not_found');
    assert.equal(ev.classification, 'verified_failure');
  });

  it('4. Flags unrelated live demo / repository mismatch honestly', async () => {
    const fakeFetch = makeFakeFetch({
      'my-random-site.example.org': makeHtmlResponse(
        200,
        '<html><head><title>Fresh Bakery Cupcakes</title></head><body>Order chocolate muffins daily</body></html>'
      ),
    });
    const demo = await fetchLiveDemoEvidence(
      'https://my-random-site.example.org',
      { title: 'Build Task Tracker REST API', repoName: 'task-tracker-api' },
      fakeFetch
    );
    assert.equal(demo.accessible, true);
    assert.equal(demo.matchesProject, false);
    assert.equal(demo.classification, 'inconclusive_evidence');
  });

  it('5. Detects empty repository cleanly', async () => {
    const fakeFetch = makeFakeFetch({
      '/repos/student/empty-repo/git/trees/': makeJsonResponse(200, { tree: [] }),
      '/repos/student/empty-repo/commits': makeJsonResponse(200, []),
      '/repos/student/empty-repo': makeJsonResponse(200, {
        default_branch: 'main',
        size: 0,
      }),
    });
    const ev = await fetchGitHubRepositoryEvidence(
      'https://github.com/student/empty-repo',
      fakeFetch
    );
    assert.equal(ev.accessible, false);
    assert.equal(ev.repositoryStatus, 'empty');
    assert.equal(ev.isEmpty, true);
    assert.equal(ev.classification, 'verified_failure');
  });

  it('6. Rejects invalid / SSRF / 404 live demo URLs', async () => {
    const ssrf = await fetchLiveDemoEvidence('http://169.254.169.254/latest/meta-data/');
    assert.equal(ssrf.accessible, false);
    assert.equal(ssrf.status, 'blocked_ssrf');

    const malformed = await fetchLiveDemoEvidence('not-a-url');
    assert.equal(malformed.accessible, false);
    assert.equal(malformed.status, 'invalid_url');

    const notFound = await fetchLiveDemoEvidence(
      'https://missing-demo.example.org',
      undefined,
      makeFakeFetch({ 'missing-demo.example.org': new Response('404', { status: 404 }) })
    );
    assert.equal(notFound.accessible, false);
    assert.equal(notFound.status, 'invalid_url');
    assert.equal(notFound.httpStatus, 404);
  });

  it('7. Rejects generic platform homepage submitted instead of live demo', async () => {
    const genericVercel = await fetchLiveDemoEvidence('https://vercel.com/');
    assert.equal(genericVercel.accessible, false);
    assert.equal(genericVercel.status, 'generic_website');

    const genericGoogle = await fetchLiveDemoEvidence('https://www.google.com/');
    assert.equal(genericGoogle.accessible, false);
    assert.equal(genericGoogle.status, 'generic_website');
  });

  it('8. Records incomplete documentation summary honestly in evidence snapshot', async () => {
    const store = new AiQueueStore({ forceLocal: true });
    const orchestrator = new AiEvaluationOrchestrator({
      store,
      adapters: createTestAdapters({
        gemini: async () => ({
          rawText: buildValidProgrammingJson({ documentation: { marks: 1, status: 'partial' } }),
          providerId: 'gemini',
          modelId: 'gemini-2.5-flash',
          promptTokens: 200,
          completionTokens: 150,
          latencyMs: 120,
        }),
      }),
      githubFetcher: async (url) => ({
        accessible: true,
        repositoryStatus: 'accessible',
        repoUrl: url,
        fileTreeSample: ['src/index.ts'],
        hasTests: false,
        sourceFiles: [{ path: 'src/index.ts', size: 100, excerpt: 'console.log("ok")' }],
        fetchedAt: new Date().toISOString(),
      }),
      demoFetcher: async (url) => ({
        url,
        accessible: true,
        status: 'verified',
        httpStatus: 200,
        title: 'Task Tracker',
        matchesProject: true,
        fetchedAt: new Date().toISOString(),
      }),
    });

    const { job } = await store.enqueueJob({
      task: makeMockTask(),
      submission: makeMockSubmission({ notes: 'Done', content: 'Done', driveUrl: '' }),
    });
    const outcome = await orchestrator.processJob(job, 'test');
    assert.equal(outcome.result?.evidenceSnapshot?.documentationSummary?.hasReadme, false);
    assert.equal(outcome.result?.evidenceSnapshot?.documentationSummary?.hasDriveOrReportUrl, false);
  });

  it('9. Forces 0 marks and manual review when required functionality is unverifiable', async () => {
    const store = new AiQueueStore({ forceLocal: true });
    const orchestrator = new AiEvaluationOrchestrator({
      store,
      adapters: createTestAdapters({
        gemini: async () => ({
          rawText: buildValidProgrammingJson({
            functional_correctness: { marks: 20, status: 'unable_to_verify' },
          }),
          providerId: 'gemini',
          modelId: 'gemini-2.5-flash',
          promptTokens: 150,
          completionTokens: 120,
          latencyMs: 95,
        }),
      }),
      githubFetcher: async (url) => ({
        accessible: false,
        repositoryStatus: 'not_found',
        classification: 'verified_failure',
        repoUrl: url,
        fileTreeSample: [],
        hasTests: false,
        sourceFiles: [],
        unavailableReason: 'Repository not found.',
        fetchedAt: new Date().toISOString(),
      }),
      demoFetcher: async (url) => ({
        url,
        accessible: false,
        status: 'not_provided',
        fetchedAt: new Date().toISOString(),
      }),
    });

    const { job } = await store.enqueueJob({
      task: makeMockTask(),
      submission: makeMockSubmission({ submissionId: 'sub_unverifiable' }),
    });
    const outcome = await orchestrator.processJob(job, 'test');
    const fc = outcome.result?.criterionScores.find((c) => c.criterionId === 'functional_correctness');
    assert.equal(fc?.awardedMarks, 0);
    assert.equal(fc?.requiresManualReview, true);
    assert.equal(outcome.finalStatus, 'MANUAL_REVIEW');
  });

  it('10. Evaluates valid complete project using task-specific prompt, GitHub + live demo evidence', async () => {
    const store = new AiQueueStore({ forceLocal: true });
    let capturedPrompt = '';
    const orchestrator = new AiEvaluationOrchestrator({
      store,
      adapters: createTestAdapters({
        gemini: async (req) => {
          capturedPrompt = req.userPrompt;
          return {
            rawText: buildValidProgrammingJson(),
            providerId: 'gemini',
            modelId: 'gemini-2.5-flash',
            promptTokens: 300,
            completionTokens: 200,
            latencyMs: 140,
          };
        },
      }),
      githubFetcher: async (url) => ({
        accessible: true,
        repositoryStatus: 'accessible',
        repoUrl: url,
        defaultBranch: 'main',
        primaryLanguage: 'TypeScript',
        fileTreeSample: ['src/app.ts', 'src/app.test.ts', 'README.md'],
        hasTests: true,
        commitCount: 5,
        commits: [{ sha: '1234567', message: 'feat: complete task tracker' }],
        readmeExcerpt: '# Task Tracker API',
        sourceFiles: [{ path: 'src/app.ts', size: 600, excerpt: 'app.get("/tasks", listTasks);' }],
        fetchedAt: new Date().toISOString(),
      }),
      demoFetcher: async (url) => ({
        url,
        accessible: true,
        status: 'verified',
        httpStatus: 200,
        title: 'Task Tracker Live Demo',
        matchesProject: true,
        fetchedAt: new Date().toISOString(),
      }),
    });

    const task = makeMockTask({
      rubricCriteria: [
        { criterionId: 'functional_correctness', criterion: 'Functional correctness', maxMarks: 25 },
        { criterionId: 'code_quality_structure', criterion: 'Code quality and structure', maxMarks: 15 },
        { criterionId: 'technical_implementation', criterion: 'Technical implementation', maxMarks: 15 },
        { criterionId: 'problem_solving_approach', criterion: 'Problem-solving approach', maxMarks: 15 },
        { criterionId: 'requirements_fulfilment', criterion: 'Requirements fulfilment', maxMarks: 10 },
        { criterionId: 'testing_validation', criterion: 'Testing and validation', maxMarks: 10 },
        { criterionId: 'documentation', criterion: 'Documentation', maxMarks: 5 },
        { criterionId: 'originality_independent_work', criterion: 'Originality and independent work', maxMarks: 5 },
      ],
    });
    const { job } = await store.enqueueJob({
      task,
      submission: makeMockSubmission({ submissionId: 'sub_complete' }),
    });
    const outcome = await orchestrator.processJob(job, 'test');

    assert.equal(outcome.finalStatus, 'COMPLETED');
    assert.ok(capturedPrompt.includes('<live_demo_evidence>'));
    assert.ok(capturedPrompt.includes('Task Tracker Live Demo'));
    assert.ok(capturedPrompt.includes('Recent Commits Inspected (5)'));
    assert.equal(outcome.result?.evidenceSnapshot?.demo?.status, 'verified');

    // Verify task-specific rubric takes precedence over default fallback
    const rubric = buildTaskRubric(task, 'programming', null);
    assert.equal(rubric.rubricId, `task_${task.taskId}`);
    const built = buildEvaluationPrompts({ task, submission: makeMockSubmission(), rubric });
    assert.ok(built.userPrompt.includes('Build Task Tracker REST API'));
  });

  it('11. Does not penalize student on temporary external API outage (routes to manual review)', async () => {
    const store = new AiQueueStore({ forceLocal: true });
    const orchestrator = new AiEvaluationOrchestrator({
      store,
      adapters: createTestAdapters({
        gemini: async () => ({
          rawText: buildValidProgrammingJson(),
          providerId: 'gemini',
          modelId: 'gemini-2.5-flash',
          promptTokens: 100,
          completionTokens: 100,
          latencyMs: 80,
        }),
      }),
      githubFetcher: async (url) => ({
        accessible: false,
        repositoryStatus: 'private_or_rate_limited',
        classification: 'external_service_unavailable',
        repoUrl: url,
        fileTreeSample: [],
        hasTests: false,
        sourceFiles: [],
        unavailableReason: 'GitHub API rate limit reached (HTTP 429).',
        fetchedAt: new Date().toISOString(),
      }),
      demoFetcher: async (url) => ({
        url,
        accessible: false,
        status: 'service_unavailable',
        classification: 'external_service_unavailable',
        httpStatus: 503,
        unavailableReason: 'Hosting outage (503).',
        fetchedAt: new Date().toISOString(),
      }),
    });

    const { job } = await store.enqueueJob({
      task: makeMockTask(),
      submission: makeMockSubmission({ submissionId: 'sub_outage' }),
    });
    const outcome = await orchestrator.processJob(job, 'test');
    assert.equal(outcome.finalStatus, 'MANUAL_REVIEW');
    assert.equal(outcome.result?.evidenceClassification, 'external_service_unavailable');
    assert.equal(outcome.result?.requiresManualReview, true);
  });

  it('12. Pauses safely when all free AI providers exhaust quota (zero paid fallback)', async () => {
    const store = new AiQueueStore({ forceLocal: true });
    let openaiCalled = false;
    const orchestrator = new AiEvaluationOrchestrator({
      store,
      adapters: createTestAdapters({
        gemini: async () => {
          throw new AiProviderCallError({
            providerId: 'gemini',
            category: 'QUOTA_EXHAUSTED',
            retryable: true,
            message: 'Daily free quota exceeded',
          });
        },
        groq: async () => {
          throw new AiProviderCallError({
            providerId: 'groq',
            category: 'RATE_LIMITED',
            retryable: true,
            message: 'TPM limit hit',
          });
        },
        openai: async () => {
          openaiCalled = true;
          throw new Error('OpenAI must NEVER be called!');
        },
      }),
      githubFetcher: async (url) => ({
        accessible: true,
        repositoryStatus: 'accessible',
        repoUrl: url,
        fileTreeSample: ['index.ts'],
        hasTests: false,
        sourceFiles: [{ path: 'index.ts', size: 100, excerpt: 'export const x = 1;' }],
        fetchedAt: new Date().toISOString(),
      }),
      demoFetcher: async (url) => ({
        url,
        accessible: false,
        status: 'not_provided',
        fetchedAt: new Date().toISOString(),
      }),
    });

    const { job } = await store.enqueueJob({
      task: makeMockTask(),
      submission: makeMockSubmission({ submissionId: 'sub_quota' }),
    });
    const outcome = await orchestrator.processJob(job, 'test');
    assert.equal(outcome.finalStatus, 'PAUSED');
    assert.equal(openaiCalled, false);
  });

  it('13. Deduplicates identical submission enqueue requests idempotently', async () => {
    const store = new AiQueueStore({ forceLocal: true });
    const task = makeMockTask();
    const submission = makeMockSubmission({ submissionId: 'sub_dup_001', attemptNumber: 1 });

    const first = await store.enqueueJob({ task, submission });
    const second = await store.enqueueJob({ task, submission });

    assert.equal(first.duplicate, false);
    assert.equal(second.duplicate, true);
    assert.equal(first.job.jobId, second.job.jobId);
  });

  it('14. Retries after evaluation failure and succeeds on failover/subsequent attempt', async () => {
    const store = new AiQueueStore({ forceLocal: true });
    let geminiCalls = 0;
    const orchestrator = new AiEvaluationOrchestrator({
      store,
      adapters: createTestAdapters({
        gemini: async () => {
          geminiCalls += 1;
          if (geminiCalls === 1) {
            throw new AiProviderCallError({
              providerId: 'gemini',
              category: 'TIMEOUT',
              retryable: true,
              message: 'Temporary upstream timeout',
            });
          }
          return {
            rawText: buildValidProgrammingJson(),
            providerId: 'gemini',
            modelId: 'gemini-2.5-flash',
            promptTokens: 180,
            completionTokens: 140,
            latencyMs: 110,
          };
        },
      }),
      githubFetcher: async (url) => ({
        accessible: true,
        repositoryStatus: 'accessible',
        repoUrl: url,
        fileTreeSample: ['src/app.ts'],
        hasTests: false,
        sourceFiles: [{ path: 'src/app.ts', size: 120, excerpt: 'export const run = () => true;' }],
        fetchedAt: new Date().toISOString(),
      }),
      demoFetcher: async (url) => ({
        url,
        accessible: true,
        status: 'verified',
        httpStatus: 200,
        title: 'Task Tracker API',
        matchesProject: true,
        fetchedAt: new Date().toISOString(),
      }),
    });

    const { job } = await store.enqueueJob({
      task: makeMockTask(),
      submission: makeMockSubmission({ submissionId: 'sub_retry_001' }),
    });

    const firstOutcome = await orchestrator.processJob(job, 'test');
    assert.equal(firstOutcome.finalStatus, 'RETRY');
    assert.equal(job.attempts, 1);

    const secondOutcome = await orchestrator.processJob(job, 'test');
    assert.equal(secondOutcome.finalStatus, 'COMPLETED');
    assert.equal(job.attempts, 2);
  });
});
