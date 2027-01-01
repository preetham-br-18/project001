import crypto from 'crypto';
import type express from 'express';
import type {
  AiControlCenterOverview,
  AiEvaluationRevision,
  AiEvaluationSubmissionSnapshot,
  AiEvaluationTaskSnapshot,
  AiEvaluationTrackType,
  AiProviderId,
  ConfigurableRubric,
  CriterionScoreResult,
  FirestoreHealthCheckResult,
  ProviderHealthCheckResult,
  StandardEvaluationResult,
} from '../../types/aiEvaluation.ts';
import { AI_PROVIDER_IDS } from '../../types/aiEvaluation.ts';
import { createDefaultProviderAdapters } from './adapters/index.ts';
import { createInitialProviderHealth } from './circuitBreaker.ts';
import {
  AiEvaluationOrchestrator,
  buildProviderAdminView,
  type ProcessJobOutcome,
} from './orchestrator.ts';
import {
  isModelAllowedUnderStrictFree,
  validateSafeHttpsBaseUrl,
} from './policy.ts';
import { AiQueueStore, defaultAiQueueStore } from './queueStore.ts';
import { createEmptyQuotaCounter, getUtcDateKey } from './quotaTracker.ts';
import {
  buildDefaultConfigurableRubric,
  validateConfigurableRubric,
} from './rubrics.ts';
import { getSandboxAdapterStatus } from './sandboxAdapter.ts';
import {
  verifyLinkedInPostEvidence,
  verifyYouTubeSubscription,
} from './socialVerification.ts';
import { projectScoresToLegacyCriteriaScores } from './validator.ts';

export interface AiEvalRoutesDeps {
  requireAuth: express.RequestHandler;
  requireAdmin: express.RequestHandler;
  store?: AiQueueStore;
  onAdminRevisionPublished?: (result: StandardEvaluationResult, reason: string, adminEmail: string) => void;
  onJobUpdated?: (event: { jobId: string; submissionId: string; status: string }) => void;
}

export interface AiEvalHooks {
  enqueueSubmission: (params: {
    task: AiEvaluationTaskSnapshot;
    submission: AiEvaluationSubmissionSnapshot;
  }) => Promise<{ jobId: string; status: string; duplicate: boolean } | null>;
  processJobNow: (jobId: string, workerId?: string) => Promise<ProcessJobOutcome | null>;
  drainBatch: (
    maxJobs?: number,
    workerId?: string
  ) => Promise<{ processed: number; outcomes: ProcessJobOutcome[]; paused: boolean }>;
  startBackgroundWorker: (intervalMs?: number) => () => void;
}

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function isInternalWorkerAuthorized(req: express.Request): boolean {
  const configured = String(process.env.VIRINTERN_INTERNAL_WORKER_TOKEN || '').trim();
  if (!configured || configured.length < 16) return false;
  const authHeader = String(req.headers.authorization || '');
  if (!authHeader.startsWith('Bearer ')) return false;
  const token = authHeader.slice(7).trim();
  return constantTimeEquals(token, configured);
}

export function registerAiEvaluationRoutes(
  app: express.Application,
  deps: AiEvalRoutesDeps
): AiEvalHooks {
  const store = deps.store || defaultAiQueueStore;
  const adapters = createDefaultProviderAdapters();
  const orchestrator = new AiEvaluationOrchestrator({ store, adapters });
  const inFlightJobs = new Set<string>();
  let bgWorkerTimer: ReturnType<typeof setInterval> | null = null;
  let bgSweepRunning = false;

  const isVercelServerless = Boolean(
    process.env.VERCEL ||
      process.env.VERCEL_ENV ||
      process.env.VERCEL_URL ||
      process.env.VERCEL_REGION ||
      process.env.NOW_REGION ||
      process.env.AWS_LAMBDA_FUNCTION_NAME
  );

  function notifyJobUpdated(jobId: string, submissionId: string, status: string): void {
    try {
      deps.onJobUpdated?.({ jobId, submissionId, status });
    } catch {
      // Non-blocking SSE notification safeguard
    }
  }

  async function processJobNow(
    jobId: string,
    workerId = 'auto-worker'
  ): Promise<ProcessJobOutcome | null> {
    if (!jobId || inFlightJobs.has(jobId)) {
      return null;
    }
    inFlightJobs.add(jobId);
    try {
      const settings = await store.getSettings();
      if (!settings.globalAiEnabled || settings.queuePaused) {
        return null;
      }
      const claimed = await store.claimJobById(jobId, workerId, settings.leaseDurationMs);
      if (!claimed) {
        return null;
      }
      notifyJobUpdated(claimed.jobId, claimed.submissionId, claimed.status);
      const outcome = await orchestrator.processJob(claimed, workerId);
      notifyJobUpdated(outcome.jobId, outcome.submissionId, outcome.finalStatus);
      return outcome;
    } catch (err: any) {
      console.error(`[ai-eval] Worker error processing ${jobId}:`, err?.message || err);
      return null;
    } finally {
      inFlightJobs.delete(jobId);
    }
  }

  async function buildOverview(firestoreHealthOverride?: FirestoreHealthCheckResult | null): Promise<AiControlCenterOverview> {
    const settings = await store.getSettings();
    const configs = await store.getProviderConfigs();
    const dateKey = getUtcDateKey();

    const providers = await Promise.all(
      configs.map(async (config) => {
        const health =
          (await store.getProviderHealth(config.providerId)) ||
          createInitialProviderHealth(config.providerId);
        const todayUsage =
          (await store.getQuotaCounter(config.providerId, dateKey)) ||
          createEmptyQuotaCounter(config.providerId, dateKey);
        return buildProviderAdminView({
          config,
          adapter: adapters[config.providerId],
          health,
          todayUsage,
          strictFreeOnlyMode: settings.strictFreeOnlyMode,
        });
      })
    );

    const [queueCounts, recentJobs, recentErrors, recentAudit] = await Promise.all([
      store.getQueueCounts(),
      store.listJobs(40),
      store.listProviderErrors(40),
      store.listAudit(50),
    ]);

    const geminiKeyConfigured = adapters.gemini.isSecretConfigured();
    const groqKeyConfigured = adapters.groq.isSecretConfigured();
    const openrouterKeyConfigured = adapters.openrouter.isSecretConfigured();
    const missingEnvVars: string[] = [];
    if (!store.serviceAccountConfigured) missingEnvVars.push('FIREBASE_SERVICE_ACCOUNT_JSON');
    if (!geminiKeyConfigured) missingEnvVars.push('GEMINI_API_KEY');
    if (!groqKeyConfigured) missingEnvVars.push('GROQ_API_KEY');
    if (!openrouterKeyConfigured) missingEnvVars.push('OPENROUTER_API_KEY');

    return {
      settings,
      providers,
      queueCounts,
      recentJobs,
      recentErrors,
      recentAudit,
      storageBackend: store.mode,
      storageError: store.serviceAccountError,
      sandboxAdapterStatus: getSandboxAdapterStatus(settings),
      diagnostics: {
        storageBackend: store.mode,
        serviceAccountConfigured: store.serviceAccountConfigured,
        serviceAccountError: store.serviceAccountError,
        productionPersistenceRequired: store.productionPersistenceRequired,
        productionPersistenceBlocked: store.productionPersistenceBlocked,
        projectId: store.projectId,
        databaseId: store.databaseId,
        firestoreHealth: firestoreHealthOverride ?? store.getLastFirestoreHealth(),
        backgroundWorkerActive: Boolean(bgWorkerTimer),
        vercelServerless: isVercelServerless,
        geminiKeyConfigured,
        groqKeyConfigured,
        openrouterKeyConfigured,
        missingEnvVars,
      },
      generatedAt: new Date().toISOString(),
    };
  }

  // ---- Admin Overview ----
  app.get('/api/ai-eval/admin/overview', deps.requireAdmin, async (_req, res) => {
    try {
      const overview = await buildOverview();
      return res.json(overview);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to load AI Control Center.' });
    }
  });

  // ---- Live Firestore & AI Provider Health Checks (Admin Only) ----
  app.post('/api/ai-eval/admin/health-check', deps.requireAdmin, async (req, res) => {
    try {
      const requestedId = String(req.body?.providerId || '').trim() as AiProviderId | '';
      if (requestedId && !AI_PROVIDER_IDS.includes(requestedId)) {
        return res.status(400).json({ error: 'Unknown providerId.' });
      }
      const actor = String((req as any).authUser?.email || (req as any).authUser?.uid || 'admin');
      const settings = await store.getSettings();
      const configs = await store.getProviderConfigs();
      const targetConfigs = requestedId
        ? configs.filter((c) => c.providerId === requestedId)
        : configs.filter((c) => c.providerId === 'gemini' || c.providerId === 'groq' || c.providerId === 'openrouter');

      const firestoreHealth = await store.checkFirestoreHealth();
      const results: ProviderHealthCheckResult[] = [];

      for (const config of targetConfigs) {
        const adapter = adapters[config.providerId];
        if (!adapter?.checkHealth) continue;
        const probe = await adapter.checkHealth(config, settings.strictFreeOnlyMode, 10_000);
        results.push(probe);

        const prevHealth =
          (await store.getProviderHealth(config.providerId)) ||
          createInitialProviderHealth(config.providerId);
        const nextHealth = {
          ...prevHealth,
          lastHealthCheckAt: probe.checkedAt,
          lastHealthCheckOk: probe.ok,
          lastHealthCheckStatus: probe.status,
          lastHealthCheckHttpStatus: probe.httpStatus,
          lastHealthCheckLatencyMs: probe.latencyMs,
          lastHealthCheckMessage: probe.message,
          ...(probe.ok
            ? { lastSuccessAt: probe.checkedAt, lastErrorCategory: undefined, lastErrorMessage: undefined }
            : probe.status !== 'missing_key' && probe.status !== 'disabled_policy' && probe.status !== 'unconfigured'
            ? {
                lastFailureAt: probe.checkedAt,
                lastErrorCategory: probe.errorCategory,
                lastErrorMessage: probe.message,
              }
            : {}),
          updatedAt: probe.checkedAt,
        };
        await store.saveProviderHealth(nextHealth);
        await store.appendAudit({
          eventId: `audit_${crypto.randomUUID()}`,
          action: 'PROVIDER_HEALTH_CHECK',
          actorType: 'admin',
          actorId: actor,
          providerId: config.providerId,
          modelId: probe.modelId,
          details: `Health check ${probe.ok ? 'PASSED' : 'FAILED'} (${probe.status}${probe.httpStatus ? ` HTTP ${probe.httpStatus}` : ''}, ${probe.latencyMs}ms): ${probe.message}`,
          timestamp: probe.checkedAt,
        });
      }

      const overview = await buildOverview(firestoreHealth);
      return res.json({
        success: true,
        firestoreHealth,
        results,
        overview,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Health check failed.' });
    }
  });

  // ---- Update Global Settings (never accepts secrets) ----
  app.put('/api/ai-eval/admin/settings', deps.requireAdmin, async (req, res) => {
    try {
      const current = await store.getSettings();
      const body = req.body || {};
      const actor = (req as any).authUser?.email || (req as any).authUser?.uid || 'admin';

      const next = {
        ...current,
        globalAiEnabled:
          typeof body.globalAiEnabled === 'boolean'
            ? body.globalAiEnabled
            : current.globalAiEnabled,
        strictFreeOnlyMode:
          typeof body.strictFreeOnlyMode === 'boolean'
            ? body.strictFreeOnlyMode
            : current.strictFreeOnlyMode,
        // Keep sandbox execution disabled unless explicitly overridden after security review
        sandboxExecutionEnabled:
          typeof body.sandboxExecutionEnabled === 'boolean'
            ? body.sandboxExecutionEnabled
            : current.sandboxExecutionEnabled,
        queuePaused:
          typeof body.queuePaused === 'boolean' ? body.queuePaused : current.queuePaused,
        queuePausedReason:
          typeof body.queuePausedReason === 'string'
            ? body.queuePausedReason.slice(0, 240)
            : body.queuePaused === false
            ? undefined
            : current.queuePausedReason,
        maxAttemptsPerJob: Number.isFinite(Number(body.maxAttemptsPerJob))
          ? Math.max(1, Math.min(10, Math.round(Number(body.maxAttemptsPerJob))))
          : current.maxAttemptsPerJob,
        baseBackoffMs: Number.isFinite(Number(body.baseBackoffMs))
          ? Math.max(5_000, Math.min(300_000, Math.round(Number(body.baseBackoffMs))))
          : current.baseBackoffMs,
        maxBackoffMs: Number.isFinite(Number(body.maxBackoffMs))
          ? Math.max(30_000, Math.min(3_600_000, Math.round(Number(body.maxBackoffMs))))
          : current.maxBackoffMs,
        circuitFailureThreshold: Number.isFinite(Number(body.circuitFailureThreshold))
          ? Math.max(1, Math.min(20, Math.round(Number(body.circuitFailureThreshold))))
          : current.circuitFailureThreshold,
        circuitCooldownMs: Number.isFinite(Number(body.circuitCooldownMs))
          ? Math.max(30_000, Math.min(3_600_000, Math.round(Number(body.circuitCooldownMs))))
          : current.circuitCooldownMs,
        minConfidenceForAutoAdvisory: Number.isFinite(Number(body.minConfidenceForAutoAdvisory))
          ? Math.max(0.1, Math.min(0.95, Number(body.minConfidenceForAutoAdvisory)))
          : current.minConfidenceForAutoAdvisory,
        updatedBy: String(actor),
      };

      // If strictFreeOnlyMode is turned back on, ensure OpenAI remains hard-disabled
      if (next.strictFreeOnlyMode) {
        const configs = await store.getProviderConfigs();
        const openai = configs.find((c) => c.providerId === 'openai');
        if (openai && (openai.enabled || !openai.hardDisabled)) {
          await store.saveProviderConfig({
            ...openai,
            enabled: false,
            hardDisabled: true,
            updatedBy: String(actor),
          });
        }
      }

      await store.saveSettings(next);
      await store.appendAudit({
        eventId: `audit_${crypto.randomUUID()}`,
        action:
          current.globalAiEnabled !== next.globalAiEnabled
            ? 'ADMIN_GLOBAL_SWITCH'
            : 'ADMIN_CONFIG_UPDATED',
        actorType: 'admin',
        actorId: String(actor),
        details: `Updated AI settings (globalAiEnabled=${next.globalAiEnabled}, strictFreeOnlyMode=${next.strictFreeOnlyMode}, queuePaused=${next.queuePaused}).`,
        timestamp: new Date().toISOString(),
      });

      return res.json({ success: true, settings: next, overview: await buildOverview() });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to update AI settings.' });
    }
  });

  // ---- Update Provider Config (never accepts API key values) ----
  app.put('/api/ai-eval/admin/providers/:providerId', deps.requireAdmin, async (req, res) => {
    try {
      const providerId = String(req.params.providerId || '').trim() as AiProviderId;
      if (!AI_PROVIDER_IDS.includes(providerId)) {
        return res.status(400).json({ error: 'Unknown AI provider ID.' });
      }

      const settings = await store.getSettings();
      const configs = await store.getProviderConfigs();
      const current = configs.find((c) => c.providerId === providerId);
      if (!current) {
        return res.status(404).json({ error: 'Provider configuration not found.' });
      }

      const body = req.body || {};
      const actor = (req as any).authUser?.email || (req as any).authUser?.uid || 'admin';

      // Hard reject any attempt to send secrets through Admin API
      if ('apiKey' in body || 'secret' in body || 'token' in body) {
        return res.status(400).json({
          error: 'API keys and secrets cannot be set via Admin UI or API. Configure server environment secrets only.',
        });
      }

      if (providerId === 'openai' && (body.enabled === true || body.hardDisabled === false)) {
        return res.status(403).json({
          error: 'OpenAI is hard-disabled under Strict Free-Only Mode to prevent paid API usage.',
        });
      }

      const next = { ...current, updatedBy: String(actor) };

      if (typeof body.priority === 'number' && Number.isFinite(body.priority)) {
        next.priority = Math.max(1, Math.min(99, Math.round(body.priority)));
      }
      if (typeof body.enabled === 'boolean' && !next.hardDisabled) {
        next.enabled = body.enabled;
      }
      if (typeof body.dailyRequestLimit === 'number' && Number.isFinite(body.dailyRequestLimit)) {
        next.dailyRequestLimit = Math.max(0, Math.min(100_000, Math.round(body.dailyRequestLimit)));
      }
      if (typeof body.rpmLimit === 'number' && Number.isFinite(body.rpmLimit)) {
        next.rpmLimit = Math.max(0, Math.min(10_000, Math.round(body.rpmLimit)));
      }
      if (typeof body.dailyTokenLimit === 'number' && Number.isFinite(body.dailyTokenLimit)) {
        next.dailyTokenLimit = Math.max(0, Math.min(100_000_000, Math.round(body.dailyTokenLimit)));
      }
      if (typeof body.timeoutMs === 'number' && Number.isFinite(body.timeoutMs)) {
        next.timeoutMs = Math.max(2000, Math.min(60_000, Math.round(body.timeoutMs)));
      }
      if (typeof body.supportsProgramming === 'boolean') {
        next.supportsProgramming = body.supportsProgramming;
      }
      if (typeof body.supportsWritten === 'boolean') {
        next.supportsWritten = body.supportsWritten;
      }

      // OmniRouter configurable non-secret HTTPS base URL (SSRF-guarded)
      if (providerId === 'omnirouter' && typeof body.configuredBaseUrl === 'string') {
        const trimmedUrl = body.configuredBaseUrl.trim();
        if (!trimmedUrl) {
          next.configuredBaseUrl = '';
          next.enabled = false;
        } else {
          const urlCheck = validateSafeHttpsBaseUrl(trimmedUrl);
          if (!urlCheck.valid || !urlCheck.normalized) {
            return res.status(400).json({
              error: `Invalid OmniRouter endpoint URL: ${urlCheck.reason}`,
            });
          }
          next.configuredBaseUrl = urlCheck.normalized;
        }
      }

      if (Array.isArray(body.allowedFreeModels)) {
        const cleaned = body.allowedFreeModels
          .map((m: unknown) => String(m || '').trim())
          .filter(Boolean)
          .slice(0, 20);
        if (providerId === 'openrouter' && settings.strictFreeOnlyMode) {
          const nonFree = cleaned.find((m: string) => !m.endsWith(':free'));
          if (nonFree) {
            return res.status(400).json({
              error: `OpenRouter model "${nonFree}" must end with ":free" under Strict Free-Only Mode.`,
            });
          }
        }
        next.allowedFreeModels = cleaned;
      }

      if (typeof body.defaultModel === 'string') {
        const m = body.defaultModel.trim();
        if (m) {
          const check = isModelAllowedUnderStrictFree(
            providerId,
            m,
            next,
            settings.strictFreeOnlyMode
          );
          if (!check.allowed && next.enabled) {
            return res.status(400).json({
              error: check.reason || `Model "${m}" is blocked under Strict Free-Only Mode.`,
            });
          }
        }
        next.defaultModel = m;
      }

      // Prevent enabling OmniRouter without verified endpoint & model allowlist
      if (providerId === 'omnirouter' && next.enabled) {
        const urlCheck = validateSafeHttpsBaseUrl(next.configuredBaseUrl);
        if (!urlCheck.valid) {
          return res.status(400).json({
            error: 'Cannot enable OmniRouter until a verified public HTTPS base URL is configured.',
          });
        }
        if (next.allowedFreeModels.length === 0 || !next.defaultModel) {
          return res.status(400).json({
            error: 'Cannot enable OmniRouter until at least one verified free model ID is allowlisted.',
          });
        }
      }

      await store.saveProviderConfig(next);
      await store.appendAudit({
        eventId: `audit_${crypto.randomUUID()}`,
        action: 'ADMIN_CONFIG_UPDATED',
        actorType: 'admin',
        actorId: String(actor),
        providerId,
        details: `Updated ${providerId} config (enabled=${next.enabled}, priority=${next.priority}, defaultModel=${next.defaultModel || 'none'}, RPD=${next.dailyRequestLimit}, RPM=${next.rpmLimit}).`,
        timestamp: new Date().toISOString(),
      });

      return res.json({ success: true, provider: next, overview: await buildOverview() });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to update provider configuration.' });
    }
  });

  // ---- Per-Job Admin Controls ----
  app.post('/api/ai-eval/admin/jobs/:jobId/action', deps.requireAdmin, async (req, res) => {
    try {
      const jobId = String(req.params.jobId || '').trim();
      const action = String(req.body?.action || '').trim();
      const actor = (req as any).authUser?.email || (req as any).authUser?.uid || 'admin';
      const job = await store.getJob(jobId);
      if (!job) {
        return res.status(404).json({ error: 'Evaluation job not found.' });
      }
      const nowIso = new Date().toISOString();
      if (action === 'retry' || action === 'resume' || action === 're_evaluate') {
        job.status = 'PENDING';
        job.nextAttemptAt = nowIso;
        job.leaseOwner = null;
        job.leaseExpiresAt = null;
        if (action === 're_evaluate') {
          job.attempts = 0;
          job.lastErrorCategory = null;
          job.lastErrorMessage = null;
        }
        job.updatedAt = nowIso;
        await store.updateJob(job);
        await store.appendAudit({
          eventId: `audit_${crypto.randomUUID()}`,
          jobId: job.jobId,
          submissionId: job.submissionId,
          action: action === 'retry' || action === 're_evaluate' ? 'ADMIN_RETRY' : 'ADMIN_RESUME',
          actorType: 'admin',
          actorId: String(actor),
          details: `Admin queued job for immediate ${action}.`,
          timestamp: nowIso,
        });
      } else if (action === 'pause') {
        job.status = 'PAUSED';
        job.leaseOwner = null;
        job.leaseExpiresAt = null;
        job.updatedAt = nowIso;
        await store.updateJob(job);
        await store.appendAudit({
          eventId: `audit_${crypto.randomUUID()}`,
          jobId: job.jobId,
          submissionId: job.submissionId,
          action: 'ADMIN_PAUSE',
          actorType: 'admin',
          actorId: String(actor),
          details: 'Admin paused job.',
          timestamp: nowIso,
        });
      } else if (action === 'manual_review') {
        job.status = 'MANUAL_REVIEW';
        job.leaseOwner = null;
        job.leaseExpiresAt = null;
        job.updatedAt = nowIso;
        await store.updateJob(job);
        await store.appendAudit({
          eventId: `audit_${crypto.randomUUID()}`,
          jobId: job.jobId,
          submissionId: job.submissionId,
          action: 'ADMIN_ESCALATE',
          actorType: 'admin',
          actorId: String(actor),
          details: 'Admin escalated job to manual review.',
          timestamp: nowIso,
        });
      } else {
        return res.status(400).json({ error: 'Unsupported action. Use retry, resume, pause, re_evaluate, or manual_review.' });
      }
      notifyJobUpdated(job.jobId, job.submissionId, job.status);

      // Automatically trigger processing when admin requests retry / resume / re_evaluate
      if (action === 'retry' || action === 'resume' || action === 're_evaluate') {
        if (isVercelServerless) {
          await Promise.race([
            processJobNow(job.jobId, 'vercel-admin-action-worker'),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 15_000)),
          ]);
        } else {
          void processJobNow(job.jobId, 'express-admin-action-worker');
        }
      }

      const refreshedJob = (await store.getJob(job.jobId)) || job;
      return res.json({ success: true, job: refreshedJob, overview: await buildOverview() });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Job action failed.' });
    }
  });

  // ---- Queue Pause / Resume All ----
  app.post('/api/ai-eval/admin/queue/pause-all', deps.requireAdmin, async (req, res) => {
    const actor = (req as any).authUser?.email || 'admin';
    const settings = await store.getSettings();
    settings.queuePaused = true;
    settings.queuePausedReason = String(req.body?.reason || 'Manually paused by administrator.').slice(0, 200);
    await store.saveSettings(settings);
    await store.appendAudit({
      eventId: `audit_${crypto.randomUUID()}`,
      action: 'ADMIN_PAUSE',
      actorType: 'admin',
      actorId: String(actor),
      details: settings.queuePausedReason || 'Queue paused.',
      timestamp: new Date().toISOString(),
    });
    return res.json({ success: true, overview: await buildOverview() });
  });

  app.post('/api/ai-eval/admin/queue/resume-all', deps.requireAdmin, async (req, res) => {
    const actor = (req as any).authUser?.email || 'admin';
    const settings = await store.getSettings();
    settings.queuePaused = false;
    settings.queuePausedReason = undefined;
    await store.saveSettings(settings);
    await store.appendAudit({
      eventId: `audit_${crypto.randomUUID()}`,
      action: 'ADMIN_RESUME',
      actorType: 'admin',
      actorId: String(actor),
      details: 'Queue resumed by administrator.',
      timestamp: new Date().toISOString(),
    });
    return res.json({ success: true, overview: await buildOverview() });
  });

  // ---- Bounded Batch Worker Trigger (Vercel-safe: max 10 jobs per call) ----
  async function drainBatch(maxJobs: number, workerId: string) {
    const safeMax = Math.max(1, Math.min(10, Math.round(maxJobs || 5)));
    const settings = await store.getSettings();
    if (!settings.globalAiEnabled || settings.queuePaused) {
      return { processed: 0, outcomes: [], paused: true };
    }
    const outcomes: ProcessJobOutcome[] = [];
    for (let i = 0; i < safeMax; i++) {
      const job = await store.claimNextEligibleJob(workerId, settings.leaseDurationMs);
      if (!job) break;
      if (inFlightJobs.has(job.jobId)) continue;
      inFlightJobs.add(job.jobId);
      try {
        notifyJobUpdated(job.jobId, job.submissionId, job.status);
        const outcome = await orchestrator.processJob(job, workerId);
        outcomes.push(outcome);
        notifyJobUpdated(outcome.jobId, outcome.submissionId, outcome.finalStatus);
        if (outcome.finalStatus === 'PAUSED') break; // Stop immediately if all free providers paused
      } finally {
        inFlightJobs.delete(job.jobId);
      }
    }
    return { processed: outcomes.length, outcomes, paused: false };
  }

  function startBackgroundWorker(intervalMs = 30_000): () => void {
    if (isVercelServerless || process.env.NODE_TEST_CONTEXT || process.env.VIRINTERN_TEST_NO_LISTEN === '1') {
      return () => {};
    }
    if (bgWorkerTimer) {
      return () => {
        if (bgWorkerTimer) {
          clearInterval(bgWorkerTimer);
          bgWorkerTimer = null;
        }
      };
    }
    const safeInterval = Math.max(5_000, intervalMs);
    console.log(`[ai-eval] Background queue worker started (interval=${safeInterval}ms, mode=${store.mode}).`);
    bgWorkerTimer = setInterval(() => {
      if (bgSweepRunning) return;
      bgSweepRunning = true;
      void drainBatch(3, 'express-bg-worker')
        .catch((err) => {
          console.error('[ai-eval] Background worker sweep failed:', err?.message || err);
        })
        .finally(() => {
          bgSweepRunning = false;
        });
    }, safeInterval);
    // Do not keep CLI/test processes alive solely for the background poller
    if (typeof (bgWorkerTimer as any).unref === 'function') {
      (bgWorkerTimer as any).unref();
    }
    return () => {
      if (bgWorkerTimer) {
        clearInterval(bgWorkerTimer);
        bgWorkerTimer = null;
      }
    };
  }

  app.post('/api/ai-eval/admin/queue/process-batch', deps.requireAdmin, async (req, res) => {
    try {
      const batch = await drainBatch(Number(req.body?.maxJobs || 5), 'admin-batch-worker');
      return res.json({ success: true, ...batch, overview: await buildOverview() });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Batch processing failed.' });
    }
  });

  // ---- Internal Worker Endpoints (used by optional Firebase Functions v2 blueprint) ----
  app.post('/api/ai-eval/internal/process-job', async (req, res) => {
    if (!isInternalWorkerAuthorized(req)) {
      return res.status(401).json({ error: 'Unauthorized internal worker trigger.' });
    }
    const jobId = String(req.body?.jobId || '').trim();
    if (!jobId) return res.status(400).json({ error: 'jobId is required.' });
    const existing = await store.getJob(jobId);
    if (!existing) return res.status(404).json({ error: 'Job not found.' });
    const outcome = await processJobNow(jobId, 'functions-v2-worker');
    if (!outcome) {
      return res.json({ success: true, skipped: true, status: existing.status });
    }
    return res.json({ success: true, outcome });
  });

  app.post('/api/ai-eval/internal/process-batch', async (req, res) => {
    if (!isInternalWorkerAuthorized(req)) {
      return res.status(401).json({ error: 'Unauthorized internal worker trigger.' });
    }
    const batch = await drainBatch(Number(req.body?.maxJobs || 10), 'functions-v2-sweep');
    return res.json({ success: true, ...batch });
  });

  // ---- Submission Advisory AI Result Reader (owner or admin only) ----
  app.get('/api/ai-eval/submission/:submissionId', deps.requireAuth, async (req, res) => {
    try {
      const submissionId = String(req.params.submissionId || '').trim();
      if (!submissionId) {
        return res.status(400).json({ error: 'submissionId is required.' });
      }
      const authUser = (req as any).authUser;
      const isAdminCaller = Boolean((req as any).isAdminCaller);

      const jobs = await store.listJobs(200);
      const job = jobs.find((j) => j.submissionId === submissionId) || null;
      const result = job?.resultId
        ? await store.getResult(job.resultId)
        : await store.getResultBySubmissionId(submissionId);

      const ownerId = job?.userId || result?.userId;
      if (ownerId && !isAdminCaller && ownerId !== authUser?.uid) {
        return res.status(403).json({ error: 'Forbidden.' });
      }

      const visibleResult = isAdminCaller
        ? result || null
        : result && result.published && result.evaluatorType === 'ADMIN_REVIEW'
        ? result
        : null;

      return res.json({
        submissionId,
        jobStatus: isAdminCaller ? job?.status || null : visibleResult ? 'COMPLETED' : job ? 'IN_REVIEW' : null,
        jobId: isAdminCaller ? job?.jobId || null : null,
        result: visibleResult,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to read AI evaluation status.' });
    }
  });

  // ---- Task 1 Official Social Verification Routes ----
  app.post('/api/ai-eval/task1/verify-youtube', deps.requireAuth, async (req, res) => {
    try {
      const { oauthAccessToken, targetChannelId, oauthDenied } = req.body || {};
      const outcome = await verifyYouTubeSubscription({
        oauthAccessToken: typeof oauthAccessToken === 'string' ? oauthAccessToken : undefined,
        targetChannelId: typeof targetChannelId === 'string' ? targetChannelId : undefined,
        oauthDenied: Boolean(oauthDenied),
      });
      // Never echo or persist the student's OAuth token
      return res.json({ success: true, ...outcome });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'YouTube verification failed.' });
    }
  });

  app.post('/api/ai-eval/task1/verify-linkedin', deps.requireAuth, async (req, res) => {
    try {
      const { postUrl, taskInstructions, screenshotProvided } = req.body || {};
      const outcome = await verifyLinkedInPostEvidence({
        postUrl: typeof postUrl === 'string' ? postUrl : undefined,
        taskInstructions: typeof taskInstructions === 'string' ? taskInstructions : undefined,
        screenshotProvided: Boolean(screenshotProvided),
      });
      return res.json({ success: true, ...outcome });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'LinkedIn verification failed.' });
    }
  });

  // ---- Configurable Rubric Management (Admin Only) ----
  app.get('/api/ai-eval/admin/rubrics', deps.requireAdmin, async (_req, res) => {
    try {
      const rubrics = await store.listRubrics();
      return res.json({ rubrics });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to load rubrics.' });
    }
  });

  app.put('/api/ai-eval/admin/rubrics/:rubricId', deps.requireAdmin, async (req, res) => {
    try {
      const rawId = String(req.params.rubricId || '').trim();
      if (!/^[a-zA-Z0-9_-]{3,128}$/.test(rawId)) {
        return res.status(400).json({ error: 'Invalid rubricId.' });
      }
      const body = req.body || {};
      const trackType: AiEvaluationTrackType =
        body.trackType === 'written' ? 'written' : 'programming';
      const isDefault = rawId === 'default_programming' || rawId === 'default_written';
      const scope: 'default' | 'assignment' = isDefault ? 'default' : 'assignment';

      const validated = validateConfigurableRubric({
        title: String(body.title || ''),
        trackType,
        difficulty: body.difficulty,
        passingScore: body.passingScore,
        criteria: Array.isArray(body.criteria) ? body.criteria : [],
      });
      if (!validated.ok || !validated.criteria || !validated.totalMaxMarks || !validated.passingScore || !validated.difficulty) {
        return res.status(400).json({ error: validated.error || 'Invalid rubric configuration.' });
      }

      const actor = (req as any).authUser?.email || (req as any).authUser?.uid || 'admin';
      const existing = await store.getRubric(rawId);
      const nextVersionNumber = existing ? (existing.versionNumber || 1) + 1 : 1;
      const nowIso = new Date().toISOString();
      const prefix = trackType === 'programming' ? 'prog' : 'written';

      const rubric: ConfigurableRubric = {
        rubricId: rawId,
        scope,
        taskId: scope === 'assignment' ? String(body.taskId || rawId.replace(/^task_/, '')).trim() : undefined,
        domainId: typeof body.domainId === 'string' ? body.domainId.trim().slice(0, 128) : undefined,
        title: String(body.title).trim().slice(0, 180),
        trackType,
        difficulty: validated.difficulty,
        rubricVersion: `${prefix}-rubric-v2.${nextVersionNumber}.0`,
        versionNumber: nextVersionNumber,
        totalMaxMarks: validated.totalMaxMarks,
        passingScore: validated.passingScore,
        criteria: validated.criteria,
        question: typeof body.question === 'string' ? body.question.trim().slice(0, 2000) : undefined,
        learningOutcomes: Array.isArray(body.learningOutcomes)
          ? body.learningOutcomes.map((l: unknown) => String(l || '').trim()).filter(Boolean).slice(0, 15)
          : undefined,
        referenceAnswer:
          typeof body.referenceAnswer === 'string'
            ? body.referenceAnswer.trim().slice(0, 4000)
            : undefined,
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso,
        updatedBy: String(actor),
      };

      await store.saveRubric(rubric);
      await store.appendAudit({
        eventId: `audit_${crypto.randomUUID()}`,
        action: existing ? 'RUBRIC_UPDATED' : 'RUBRIC_CREATED',
        actorType: 'admin',
        actorId: String(actor),
        details: `${existing ? 'Updated' : 'Created'} rubric "${rubric.title}" (${rubric.rubricVersion}, max=${rubric.totalMaxMarks}, difficulty=${rubric.difficulty}, criteria=${rubric.criteria.length}).`,
        timestamp: nowIso,
      });

      return res.json({ success: true, rubric, rubrics: await store.listRubrics() });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to save rubric.' });
    }
  });

  app.post('/api/ai-eval/admin/rubrics/:rubricId/reset-default', deps.requireAdmin, async (req, res) => {
    const rawId = String(req.params.rubricId || '').trim();
    if (rawId !== 'default_programming' && rawId !== 'default_written') {
      return res.status(400).json({ error: 'Only default_programming or default_written can be reset.' });
    }
    const track: AiEvaluationTrackType = rawId === 'default_programming' ? 'programming' : 'written';
    const actor = (req as any).authUser?.email || 'admin';
    const existing = await store.getRubric(rawId);
    const fresh = buildDefaultConfigurableRubric(track);
    fresh.versionNumber = existing ? (existing.versionNumber || 1) + 1 : 1;
    fresh.rubricVersion = `${track === 'programming' ? 'prog' : 'written'}-rubric-v2.${fresh.versionNumber}.0`;
    fresh.updatedBy = String(actor);
    await store.saveRubric(fresh);
    await store.appendAudit({
      eventId: `audit_${crypto.randomUUID()}`,
      action: 'RUBRIC_UPDATED',
      actorType: 'admin',
      actorId: String(actor),
      details: `Reset ${rawId} to built-in 100-mark VirIntern template (${fresh.rubricVersion}).`,
      timestamp: new Date().toISOString(),
    });
    return res.json({ success: true, rubric: fresh, rubrics: await store.listRubrics() });
  });

  app.delete('/api/ai-eval/admin/rubrics/:rubricId', deps.requireAdmin, async (req, res) => {
    const rawId = String(req.params.rubricId || '').trim();
    if (rawId === 'default_programming' || rawId === 'default_written') {
      return res.status(400).json({ error: 'Default rubrics cannot be deleted.' });
    }
    await store.deleteRubric(rawId);
    return res.json({ success: true, rubrics: await store.listRubrics() });
  });

  // ---- Admin Evaluation Results, Manual Review & Immutable Revision History ----
  app.get('/api/ai-eval/admin/evaluations', deps.requireAdmin, async (_req, res) => {
    try {
      const evaluations = await store.listResults(60);
      return res.json({ evaluations });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to load evaluations.' });
    }
  });

  app.get('/api/ai-eval/admin/evaluations/:evaluationId/revisions', deps.requireAdmin, async (req, res) => {
    try {
      const evaluationId = String(req.params.evaluationId || '').trim();
      const revisions = await store.listRevisionsByEvaluation(evaluationId);
      return res.json({ revisions });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to load revision history.' });
    }
  });

  /**
   * Manual Admin Review & Parameter-Wise Score Correction.
   * NEVER mutates a published result without recording an immutable
   * `AiEvaluationRevision` audit snapshot and incrementing `evaluationVersion`.
   */
  app.post('/api/ai-eval/admin/evaluations/:evaluationId/revise', deps.requireAdmin, async (req, res) => {
    try {
      const evaluationId = String(req.params.evaluationId || '').trim();
      const existing = await store.getResult(evaluationId);
      if (!existing) {
        return res.status(404).json({ error: 'Evaluation result not found.' });
      }

      const body = req.body || {};
      const reason = String(body.reason || '').trim();
      if (reason.length < 3) {
        return res.status(400).json({ error: 'A clear audit reason (min 3 characters) is required for any score correction.' });
      }

      const submittedScores: Array<{
        criterionId: string;
        awardedMarks: number;
        explanation: string;
      }> = Array.isArray(body.criterionScores) ? body.criterionScores : [];

      if (submittedScores.length === 0) {
        return res.status(400).json({ error: 'criterionScores array is required.' });
      }

      const scoreMap = new Map(submittedScores.map((s) => [s.criterionId, s]));
      const nextCriterionScores: CriterionScoreResult[] = [];

      for (const prevC of existing.criterionScores) {
        const patch = scoreMap.get(prevC.criterionId);
        if (!patch) {
          nextCriterionScores.push({ ...prevC });
          continue;
        }
        const marks = Number(patch.awardedMarks);
        if (!Number.isFinite(marks) || marks < 0 || marks > prevC.maxMarks) {
          return res.status(400).json({
            error: `Criterion "${prevC.name}" marks must be between 0 and ${prevC.maxMarks}.`,
          });
        }
        const explanation = String(patch.explanation || prevC.explanation || '').trim();
        if (!explanation) {
          return res.status(400).json({
            error: `Criterion "${prevC.name}" requires an explanation for awarded marks.`,
          });
        }
        nextCriterionScores.push({
          ...prevC,
          awardedMarks: Math.round(marks * 2) / 2,
          evidenceStatus: 'verified',
          requiresManualReview: false,
          explanation: explanation.slice(0, 800),
        });
      }

      const totalRaw = nextCriterionScores.reduce((sum, c) => sum + c.awardedMarks, 0);
      const maxTotalMarks = existing.maxTotalMarks || nextCriterionScores.reduce((s, c) => s + c.maxMarks, 0);
      const nextTotal = Math.min(maxTotalMarks, Math.max(0, Math.round(totalRaw * 100) / 100));

      const rubric = await store.getRubric(existing.rubricId);
      const passingScore = rubric?.passingScore ?? Math.round(maxTotalMarks * 0.7);
      const nextStatus: 'passed' | 'revision_required' =
        nextTotal >= passingScore ? 'passed' : 'revision_required';

      const nextFeedback = String(body.detailedFeedback || existing.detailedFeedback || '').trim().slice(0, 2000);
      const actor = String((req as any).authUser?.email || (req as any).authUser?.uid || 'admin');
      const actorUid = String((req as any).authUser?.uid || '');
      const nowIso = new Date().toISOString();
      const nextRevisionNumber = (existing.revisionNumber || 0) + 1;
      const nextVersion = `eval-v${nextRevisionNumber + 1}`;

      const revision: AiEvaluationRevision = {
        revisionId: `rev_${crypto.randomUUID()}`,
        evaluationId: existing.evaluationId,
        submissionId: existing.submissionId,
        revisionNumber: nextRevisionNumber,
        previousEvaluationVersion: existing.evaluationVersion || 'eval-v1',
        newEvaluationVersion: nextVersion,
        previousTotalScore: existing.totalScore,
        newTotalScore: nextTotal,
        maxTotalMarks,
        previousStatus: existing.status,
        newStatus: nextStatus,
        previousCriterionScores: existing.criterionScores.map((c) => ({ ...c })),
        newCriterionScores: nextCriterionScores.map((c) => ({ ...c })),
        previousFeedback: existing.detailedFeedback || '',
        newFeedback: nextFeedback,
        reason: reason.slice(0, 600),
        editedBy: actor,
        editedByUid: actorUid || undefined,
        editedAt: nowIso,
      };
      await store.appendRevision(revision);

      const updated: StandardEvaluationResult = {
        ...existing,
        evaluationVersion: nextVersion,
        revisionNumber: nextRevisionNumber,
        totalScore: nextTotal,
        maxTotalMarks,
        criterionScores: nextCriterionScores,
        criteriaScores: projectScoresToLegacyCriteriaScores(nextCriterionScores, maxTotalMarks),
        detailedFeedback: nextFeedback,
        status: nextStatus,
        requiresManualReview: false,
        unverifiableCriteriaCount: 0,
        evaluatorType: 'ADMIN_REVIEW',
        providerUsed: 'admin',
        modelUsed: 'manual-admin-rubric-review',
        lastRevisedAt: nowIso,
        lastRevisedBy: actor,
      };
      await store.saveResult(updated);

      if (body.syncToLeaderboard !== false && deps.onAdminRevisionPublished) {
        try {
          deps.onAdminRevisionPublished(updated, reason, actor);
        } catch {
          // Non-blocking sync safeguard
        }
      }

      await store.appendAudit({
        eventId: `audit_${crypto.randomUUID()}`,
        submissionId: existing.submissionId,
        action: 'EVALUATION_REVISED',
        actorType: 'admin',
        actorId: actor,
        details: `Revised ${existing.evaluationId} (${revision.previousEvaluationVersion} -> ${nextVersion}): ${existing.totalScore}/${maxTotalMarks} -> ${nextTotal}/${maxTotalMarks}. Reason: ${reason}`,
        timestamp: nowIso,
      });

      return res.json({
        success: true,
        evaluation: updated,
        revision,
        revisions: await store.listRevisionsByEvaluation(existing.evaluationId),
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to revise evaluation.' });
    }
  });

  // ---- Non-blocking hooks called by existing submission routes & server startup ----
  return {
    async enqueueSubmission({ task, submission }) {
      const res = await store.enqueueJob({ task, submission });
      notifyJobUpdated(res.job.jobId, res.job.submissionId, res.job.status);
      return {
        jobId: res.job.jobId,
        status: res.job.status,
        duplicate: res.duplicate,
      };
    },
    processJobNow,
    drainBatch,
    startBackgroundWorker,
  };
}
