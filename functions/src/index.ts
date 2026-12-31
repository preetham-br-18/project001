import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { defineSecret } from 'firebase-functions/params';
import * as admin from 'firebase-admin';

/**
 * Firebase Functions v2 Worker Blueprint — VirIntern AI Evaluation Queue
 *
 * IMPORTANT:
 * - Requires Firebase Blaze plan (pay-as-you-go; generous free tier included).
 * - Student-submitted code is NEVER executed inside Cloud Functions.
 * - API secrets MUST be stored in Google Secret Manager (never committed to code).
 *
 * Setup commands:
 *   firebase functions:secrets:set GEMINI_API_KEY
 *   firebase functions:secrets:set GROQ_API_KEY
 *   firebase functions:secrets:set OPENROUTER_API_KEY
 *   # Optional future OmniRouter secret (only after official endpoint verification):
 *   # firebase functions:secrets:set OMNIROUTER_API_KEY
 *
 * Note: OPENAI_API_KEY is intentionally NOT bound here under Strict Free-Only Mode.
 */

if (!admin.apps.length) {
  admin.initializeApp();
}

const GEMINI_API_KEY = defineSecret('GEMINI_API_KEY');
const GROQ_API_KEY = defineSecret('GROQ_API_KEY');
const OPENROUTER_API_KEY = defineSecret('OPENROUTER_API_KEY');
const OMNIROUTER_API_KEY = defineSecret('OMNIROUTER_API_KEY');

const WORKER_ENDPOINT = process.env.VIRINTERN_WORKER_API_URL || '';
const WORKER_INTERNAL_TOKEN = defineSecret('VIRINTERN_INTERNAL_WORKER_TOKEN');

/**
 * Event-driven trigger when a new evaluation job is written to `ai_evaluation_jobs`.
 * Delegates cleanly to the same shared orchestrator logic via authenticated HTTPS
 * (or can directly import the compiled orchestrator package once monorepo-bundled).
 */
export const onAiEvaluationJobCreated = onDocumentCreated(
  {
    document: 'ai_evaluation_jobs/{jobId}',
    region: 'asia-south1',
    timeoutSeconds: 60,
    memory: '256MiB',
    maxInstances: 10, // Caps concurrent outbound burst to respect free-tier RPM limits
    secrets: [GEMINI_API_KEY, GROQ_API_KEY, OPENROUTER_API_KEY, OMNIROUTER_API_KEY, WORKER_INTERNAL_TOKEN],
  },
  async (event) => {
    const data = event.data?.data();
    if (!data || data.status !== 'PENDING') return;

    // Never execute student code inside Functions — AI/evidence-only evaluation.
    if (!WORKER_ENDPOINT) {
      console.info(
        `[ai-eval-worker] Job ${event.params.jobId} queued. Set VIRINTERN_WORKER_API_URL to trigger automated HTTP drain or bundle src/server/ai directly.`
      );
      return;
    }

    await fetch(`${WORKER_ENDPOINT.replace(/\/+$/, '')}/api/ai-eval/internal/process-job`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${WORKER_INTERNAL_TOKEN.value()}`,
      },
      body: JSON.stringify({ jobId: event.params.jobId }),
      signal: AbortSignal.timeout(50_000),
    });
  }
);

/**
 * Scheduled retry & auto-resume sweep every 5 minutes.
 * Picks up `RETRY` jobs whose exponential backoff expired and `PAUSED` jobs
 * whose provider cooldown/quota window reset.
 */
export const sweepAiEvaluationQueue = onSchedule(
  {
    schedule: 'every 5 minutes',
    region: 'asia-south1',
    timeoutSeconds: 120,
    memory: '256MiB',
    maxInstances: 1,
    secrets: [WORKER_INTERNAL_TOKEN],
  },
  async () => {
    const db = admin.firestore();
    const settingsSnap = await db.collection('ai_system_settings').doc('global').get();
    const settings = settingsSnap.data();
    if (settings && (settings.globalAiEnabled === false || settings.queuePaused === true)) {
      console.info('[ai-eval-sweep] Skipped — global AI disabled or queue paused.');
      return;
    }

    const nowIso = new Date().toISOString();
    const dueSnap = await db
      .collection('ai_evaluation_jobs')
      .where('status', 'in', ['PENDING', 'RETRY', 'PAUSED'])
      .where('nextAttemptAt', '<=', nowIso)
      .orderBy('nextAttemptAt', 'asc')
      .limit(20)
      .get();

    if (dueSnap.empty) return;
    if (!WORKER_ENDPOINT) {
      console.info(`[ai-eval-sweep] ${dueSnap.size} due jobs found (awaiting WORKER_ENDPOINT config).`);
      return;
    }

    await fetch(`${WORKER_ENDPOINT.replace(/\/+$/, '')}/api/ai-eval/internal/process-batch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${WORKER_INTERNAL_TOKEN.value()}`,
      },
      body: JSON.stringify({ maxJobs: 10 }),
      signal: AbortSignal.timeout(100_000),
    });
  }
);
