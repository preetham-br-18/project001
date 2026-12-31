import crypto from 'crypto';
import type {
  AiEvaluationAuditEvent,
  AiEvaluationJob,
  AiEvaluationTrackType,
  AiProviderAdminView,
  AiProviderConfig,
  AiProviderErrorLog,
  AiProviderHealth,
  AiProviderId,
  AiQuotaCounter,
  AiQueueJobStatus,
  AiSystemSettings,
  ConfigurableRubric,
  GitHubRepositoryEvidence,
  StandardEvaluationResult,
} from '../../types/aiEvaluation.ts';
import {
  AiProviderCallError,
  createDefaultProviderAdapters,
  type AiProviderAdapter,
} from './adapters/index.ts';
import {
  computeExponentialBackoffMs,
  createInitialProviderHealth,
  evaluateCircuitAccess,
  recordCircuitFailure,
  recordCircuitSuccess,
} from './circuitBreaker.ts';
import {
  isModelAllowedUnderStrictFree,
  resolveProviderBaseUrl,
  sanitizeErrorMessage,
  selectCompatibleModel,
  validateSafeHttpsBaseUrl,
} from './policy.ts';
import {
  createEmptyQuotaCounter,
  getUtcDateKey,
  hasQuotaHeadroom,
  incrementQuotaUsage,
} from './quotaTracker.ts';
import { fetchGitHubRepositoryEvidence } from './githubEvidence.ts';
import {
  buildEvaluationPrompts,
  buildTaskRubric,
  runDeterministicPreFilter,
} from './rubrics.ts';
import {
  defaultAiEvidenceOnlySandboxAdapter,
  type SandboxExecutionPort,
} from './sandboxAdapter.ts';
import {
  buildEmptySubmissionResult,
  validateAndStandardizeEvaluation,
} from './validator.ts';

export interface OrchestratorStorePort {
  getSettings(): Promise<AiSystemSettings>;
  getProviderConfigs(): Promise<AiProviderConfig[]>;
  getProviderHealth(providerId: AiProviderId): Promise<AiProviderHealth>;
  saveProviderHealth(health: AiProviderHealth): Promise<void>;
  getQuotaCounter(providerId: AiProviderId, dateKey: string): Promise<AiQuotaCounter>;
  saveQuotaCounter(counter: AiQuotaCounter): Promise<void>;
  getRubricForTask?(
    taskId: string,
    trackType: AiEvaluationTrackType
  ): Promise<ConfigurableRubric | null>;
  findCompletedResultByContentHash(
    contentHash: string
  ): Promise<StandardEvaluationResult | null>;
  saveResult(result: StandardEvaluationResult): Promise<void>;
  updateJob(job: AiEvaluationJob): Promise<void>;
  appendAudit(event: AiEvaluationAuditEvent): Promise<void>;
  appendProviderError(error: AiProviderErrorLog): Promise<void>;
}

export interface ProcessJobOutcome {
  jobId: string;
  submissionId: string;
  finalStatus: AiQueueJobStatus;
  result?: StandardEvaluationResult;
  providerUsed?: AiProviderId | 'deterministic' | 'cache';
  modelUsed?: string;
  reason: string;
  attemptsUsed: number;
}

export function buildProviderAdminView(params: {
  config: AiProviderConfig;
  adapter: AiProviderAdapter;
  health: AiProviderHealth;
  todayUsage: AiQuotaCounter;
  strictFreeOnlyMode: boolean;
  nowMs?: number;
}): AiProviderAdminView {
  const { config, adapter, health, todayUsage, strictFreeOnlyMode } = params;
  const nowMs = params.nowMs ?? Date.now();
  const secretConfigured = adapter.isSecretConfigured();
  const baseUrlConfigured =
    config.providerId === 'gemini' ? true : adapter.isEndpointConfigured(config);

  let effectiveEligible = true;
  let ineligibleReason: string | undefined;

  if (config.hardDisabled) {
    effectiveEligible = false;
    ineligibleReason = 'Hard-disabled under Strict Free-Only Mode (paid API protection).';
  } else if (!config.enabled) {
    effectiveEligible = false;
    ineligibleReason = config.requiresEndpointConfig
      ? 'Disabled pending official endpoint and free-model verification.'
      : 'Disabled by administrator.';
  } else if (!secretConfigured) {
    effectiveEligible = false;
    ineligibleReason = `Server environment secret ${config.secretEnvName} is not configured.`;
  } else if (!baseUrlConfigured) {
    effectiveEligible = false;
    ineligibleReason = 'Valid HTTPS endpoint URL is not configured.';
  } else {
    const modelCheck = config.defaultModel
      ? isModelAllowedUnderStrictFree(
          config.providerId,
          config.defaultModel,
          config,
          strictFreeOnlyMode
        )
      : { allowed: false, reason: 'No default free model configured.' };
    if (!modelCheck.allowed) {
      effectiveEligible = false;
      ineligibleReason = modelCheck.reason;
    } else {
      const circuit = evaluateCircuitAccess(health, nowMs);
      if (!circuit.allowed) {
        effectiveEligible = false;
        ineligibleReason = `Circuit breaker OPEN until ${health.cooldownUntil || 'cooldown expiry'}.`;
      } else {
        const quota = hasQuotaHeadroom(config, todayUsage, nowMs);
        if (!quota.available) {
          effectiveEligible = false;
          ineligibleReason = quota.reason;
        }
      }
    }
  }

  // Ensure OmniRouter exposes validated non-secret URL only
  const safeBaseUrl =
    config.providerId === 'omnirouter'
      ? resolveProviderBaseUrl(config)
      : config.configuredBaseUrl;
  const checkedUrl =
    safeBaseUrl && validateSafeHttpsBaseUrl(safeBaseUrl).valid ? safeBaseUrl : '';

  return {
    ...config,
    configuredBaseUrl: config.providerId === 'gemini' ? undefined : checkedUrl,
    secretConfigured,
    baseUrlConfigured,
    effectiveEligible,
    ineligibleReason,
    health,
    todayUsage,
  };
}

export class AiEvaluationOrchestrator {
  private readonly store: OrchestratorStorePort;
  private readonly adapters: Record<AiProviderId, AiProviderAdapter>;
  private readonly sandbox: SandboxExecutionPort;
  private readonly githubFetcher: (url: string) => Promise<GitHubRepositoryEvidence>;
  private readonly now: () => number;
  private readonly random: () => number;

  constructor(params: {
    store: OrchestratorStorePort;
    adapters?: Record<AiProviderId, AiProviderAdapter>;
    sandbox?: SandboxExecutionPort;
    githubFetcher?: (url: string) => Promise<GitHubRepositoryEvidence>;
    now?: () => number;
    random?: () => number;
  }) {
    this.store = params.store;
    this.adapters = params.adapters || createDefaultProviderAdapters();
    this.sandbox = params.sandbox || defaultAiEvidenceOnlySandboxAdapter;
    this.githubFetcher = params.githubFetcher || ((url) => fetchGitHubRepositoryEvidence(url));
    this.now = params.now || (() => Date.now());
    this.random = params.random || (() => Math.random());
  }

  async processJob(job: AiEvaluationJob, workerId = 'worker'): Promise<ProcessJobOutcome> {
    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    const settings = await this.store.getSettings();

    // 1. Global kill switch check
    if (!settings.globalAiEnabled) {
      job.status = 'PAUSED';
      job.lastErrorMessage = 'Global AI evaluation switch is disabled by admin.';
      job.leaseOwner = null;
      job.leaseExpiresAt = null;
      job.nextAttemptAt = new Date(nowMs + 15 * 60_000).toISOString();
      job.updatedAt = nowIso;
      await this.store.updateJob(job);
      await this.store.appendAudit({
        eventId: `audit_${crypto.randomUUID()}`,
        jobId: job.jobId,
        submissionId: job.submissionId,
        action: 'JOB_PAUSED',
        actorType: 'worker',
        actorId: workerId,
        details: 'Job paused because Global AI Switch is OFF.',
        timestamp: nowIso,
      });
      return {
        jobId: job.jobId,
        submissionId: job.submissionId,
        finalStatus: 'PAUSED',
        reason: 'Global AI switch disabled.',
        attemptsUsed: job.attempts,
      };
    }

    const customRubric = this.store.getRubricForTask
      ? await this.store.getRubricForTask(job.taskSnapshot.taskId, job.trackType)
      : null;
    const rubric = buildTaskRubric(job.taskSnapshot, job.trackType, customRubric);
    job.rubricId = rubric.rubricId;
    job.rubricVersion = rubric.rubricVersion;

    // 2. Deterministic empty-submission pre-filter (zero AI quota consumed)
    const preFilter = runDeterministicPreFilter({
      task: job.taskSnapshot,
      submission: job.submissionSnapshot,
      rubric,
    });
    if (preFilter.shouldSkipAi) {
      const emptyResult = buildEmptySubmissionResult(
        job.taskSnapshot,
        job.submissionSnapshot,
        rubric,
        preFilter.reason || 'Empty submission.',
        job.jobId
      );
      await this.store.saveResult(emptyResult);
      job.status = 'COMPLETED';
      job.resultId = emptyResult.evaluationId;
      job.completedAt = nowIso;
      job.leaseOwner = null;
      job.leaseExpiresAt = null;
      job.updatedAt = nowIso;
      await this.store.updateJob(job);
      await this.store.appendAudit({
        eventId: `audit_${crypto.randomUUID()}`,
        jobId: job.jobId,
        submissionId: job.submissionId,
        action: 'PREFILTER_COMPLETED',
        actorType: 'worker',
        actorId: workerId,
        details: preFilter.reason || 'Scored deterministically without AI call.',
        timestamp: nowIso,
      });
      return {
        jobId: job.jobId,
        submissionId: job.submissionId,
        finalStatus: 'COMPLETED',
        result: emptyResult,
        providerUsed: 'deterministic',
        modelUsed: emptyResult.modelUsed,
        reason: 'Deterministic empty-submission pre-filter completed.',
        attemptsUsed: job.attempts,
      };
    }

    // 3. Content-hash cache lookup (prevents duplicate AI spend on identical content)
    if (job.contentHash) {
      const cached = await this.store.findCompletedResultByContentHash(job.contentHash);
      if (cached) {
        const clonedResult: StandardEvaluationResult = {
          ...cached,
          evaluationId: `aieval_${crypto.randomUUID()}`,
          jobId: job.jobId,
          submissionId: job.submissionId,
          userId: job.userId,
          promptTokens: 0,
          completionTokens: 0,
          latencyMs: 0,
          evaluatedAt: nowIso,
        };
        await this.store.saveResult(clonedResult);
        job.status = 'COMPLETED';
        job.resultId = clonedResult.evaluationId;
        job.lastProviderId =
          cached.providerUsed === 'deterministic' || cached.providerUsed === 'admin'
            ? null
            : cached.providerUsed;
        job.lastModelUsed = cached.modelUsed;
        job.completedAt = nowIso;
        job.leaseOwner = null;
        job.leaseExpiresAt = null;
        job.updatedAt = nowIso;
        await this.store.updateJob(job);
        await this.store.appendAudit({
          eventId: `audit_${crypto.randomUUID()}`,
          jobId: job.jobId,
          submissionId: job.submissionId,
          action: 'CACHE_HIT',
          actorType: 'worker',
          actorId: workerId,
          details: 'Reused verified evaluation result matching identical content hash.',
          timestamp: nowIso,
        });
        return {
          jobId: job.jobId,
          submissionId: job.submissionId,
          finalStatus: 'COMPLETED',
          result: clonedResult,
          providerUsed: 'cache',
          modelUsed: cached.modelUsed,
          reason: 'Completed via identical content-hash cache hit.',
          attemptsUsed: job.attempts,
        };
      }
    }

    // 4. Optional isolated sandbox evidence (disabled by default: AI/evidence-only)
    const sandboxEvidence = await this.sandbox.requestIsolatedExecution({
      task: job.taskSnapshot,
      submission: job.submissionSnapshot,
      settings,
    });
    if (sandboxEvidence) {
      job.sandboxEvidenceId = sandboxEvidence.evidenceId;
    }

    // 4b. Safe read-only GitHub evidence fetch for programming/GitHub submissions
    // so AI inspects actual source/test code instead of just repo name or README.
    let githubEvidence: GitHubRepositoryEvidence | null = null;
    if (job.trackType === 'programming' && job.submissionSnapshot.githubUrl) {
      githubEvidence = await this.githubFetcher(job.submissionSnapshot.githubUrl);
    }

    const prompts = buildEvaluationPrompts({
      task: job.taskSnapshot,
      submission: job.submissionSnapshot,
      rubric,
      githubEvidence,
      sandboxEvidence,
    });

    // 5. Intelligent priority-ordered free-provider selection
    const configs = (await this.store.getProviderConfigs())
      .slice()
      .sort((a, b) => a.priority - b.priority);

    const dateKey = getUtcDateKey(nowMs);
    let eligibleTried = 0;
    let sawAllQuotaOrCircuit = true;
    let sawRetryableFailure = false;
    let sawSchemaFailure = false;
    let lastErrorCategory: AiEvaluationJob['lastErrorCategory'] = null;
    let lastErrorMessage = 'No eligible free-tier AI provider available.';

    job.attempts += 1;

    for (const config of configs) {
      const adapter = this.adapters[config.providerId];
      if (!adapter) continue;

      if (config.hardDisabled || !config.enabled) {
        continue;
      }
      if (!adapter.isSecretConfigured()) {
        continue;
      }
      if (config.providerId !== 'gemini' && !adapter.isEndpointConfigured(config)) {
        continue;
      }

      const selectedModel = selectCompatibleModel(
        config,
        job.trackType,
        settings.strictFreeOnlyMode
      );
      if (!selectedModel) {
        continue;
      }

      const health =
        (await this.store.getProviderHealth(config.providerId)) ||
        createInitialProviderHealth(config.providerId, nowIso);
      const circuitAccess = evaluateCircuitAccess(health, nowMs);
      if (!circuitAccess.allowed) {
        job.providerChainAttempted.push({
          providerId: config.providerId,
          modelId: selectedModel,
          outcome: 'skipped',
          errorCategory: 'QUOTA_EXHAUSTED',
          timestamp: nowIso,
        });
        continue;
      }

      const quotaCounter =
        (await this.store.getQuotaCounter(config.providerId, dateKey)) ||
        createEmptyQuotaCounter(config.providerId, dateKey, nowIso);
      const quotaCheck = hasQuotaHeadroom(config, quotaCounter, nowMs);
      if (!quotaCheck.available) {
        job.providerChainAttempted.push({
          providerId: config.providerId,
          modelId: selectedModel,
          outcome: 'skipped',
          errorCategory: 'QUOTA_EXHAUSTED',
          timestamp: nowIso,
        });
        continue;
      }

      eligibleTried += 1;
      const attemptTs = new Date(this.now()).toISOString();

      try {
        const callResponse = await adapter.call({
          config,
          modelId: selectedModel,
          systemInstruction: prompts.systemInstruction,
          userPrompt: prompts.userPrompt,
          jsonSchema: prompts.jsonSchema,
          timeoutMs: config.timeoutMs,
          strictFreeOnlyMode: settings.strictFreeOnlyMode,
        });

        const validation = validateAndStandardizeEvaluation(
          {
            rawText: callResponse.rawText,
            providerId: config.providerId,
            modelId: selectedModel,
            promptTokens: callResponse.promptTokens,
            completionTokens: callResponse.completionTokens,
            latencyMs: callResponse.latencyMs,
            fallbackUsed: eligibleTried > 1,
            githubEvidenceFetched: Boolean(githubEvidence?.accessible),
            sandboxEvidenceAttached: Boolean(sandboxEvidence),
            jobId: job.jobId,
          },
          job.taskSnapshot,
          job.submissionSnapshot,
          rubric
        );

        if (!validation.ok || !validation.result) {
          sawSchemaFailure = true;
          sawRetryableFailure = true;
          sawAllQuotaOrCircuit = false;
          const schemaMsg = validation.error || 'Schema validation failed.';
          lastErrorCategory = 'SCHEMA_INVALID';
          lastErrorMessage = schemaMsg;

          await this.store.saveQuotaCounter(
            incrementQuotaUsage({
              counter: quotaCounter,
              providerId: config.providerId,
              succeeded: false,
              promptTokens: callResponse.promptTokens,
              completionTokens: callResponse.completionTokens,
              nowMs: this.now(),
            })
          );
          await this.store.saveProviderHealth(
            recordCircuitFailure({
              health,
              category: 'SCHEMA_INVALID',
              errorMessage: schemaMsg,
              failureThreshold: settings.circuitFailureThreshold,
              cooldownMs: settings.circuitCooldownMs,
              nowMs: this.now(),
            })
          );
          await this.store.appendProviderError({
            errorId: `err_${crypto.randomUUID()}`,
            providerId: config.providerId,
            modelId: selectedModel,
            jobId: job.jobId,
            submissionId: job.submissionId,
            category: 'SCHEMA_INVALID',
            message: sanitizeErrorMessage(schemaMsg),
            retryable: true,
            timestamp: attemptTs,
          });
          job.providerChainAttempted.push({
            providerId: config.providerId,
            modelId: selectedModel,
            outcome: 'error',
            errorCategory: 'SCHEMA_INVALID',
            latencyMs: callResponse.latencyMs,
            timestamp: attemptTs,
          });
          await this.store.appendAudit({
            eventId: `audit_${crypto.randomUUID()}`,
            jobId: job.jobId,
            submissionId: job.submissionId,
            action: 'PROVIDER_FAILOVER',
            actorType: 'worker',
            actorId: workerId,
            providerId: config.providerId,
            modelId: selectedModel,
            details: `Schema invalid from ${config.providerId}; attempting next free fallback.`,
            timestamp: attemptTs,
          });
          continue;
        }

        // Provider succeeded with valid standardized evaluation!
        const evalResult = validation.result;
        await this.store.saveQuotaCounter(
          incrementQuotaUsage({
            counter: quotaCounter,
            providerId: config.providerId,
            succeeded: true,
            promptTokens: callResponse.promptTokens,
            completionTokens: callResponse.completionTokens,
            nowMs: this.now(),
          })
        );
        await this.store.saveProviderHealth(
          recordCircuitSuccess(health, callResponse.latencyMs, attemptTs)
        );
        await this.store.saveResult(evalResult);

        const lowConfidence = evalResult.confidence < settings.minConfidenceForAutoAdvisory;
        const needsManual = lowConfidence || evalResult.requiresManualReview;
        job.status = needsManual ? 'MANUAL_REVIEW' : 'COMPLETED';
        job.resultId = evalResult.evaluationId;
        job.lastProviderId = config.providerId;
        job.lastModelUsed = selectedModel;
        job.lastErrorCategory = null;
        job.lastErrorMessage = evalResult.requiresManualReview
          ? `${evalResult.unverifiableCriteriaCount} rubric criterion(ia) lacked verifiable evidence and require manual review.`
          : lowConfidence
          ? `Advisory evaluation confidence (${evalResult.confidence}) below threshold (${settings.minConfidenceForAutoAdvisory}).`
          : null;
        job.leaseOwner = null;
        job.leaseExpiresAt = null;
        job.completedAt = attemptTs;
        job.updatedAt = attemptTs;
        job.providerChainAttempted.push({
          providerId: config.providerId,
          modelId: selectedModel,
          outcome: 'success',
          latencyMs: callResponse.latencyMs,
          timestamp: attemptTs,
        });

        await this.store.updateJob(job);
        await this.store.appendAudit({
          eventId: `audit_${crypto.randomUUID()}`,
          jobId: job.jobId,
          submissionId: job.submissionId,
          action: needsManual ? 'JOB_MANUAL_REVIEW' : 'JOB_COMPLETED',
          actorType: 'worker',
          actorId: workerId,
          providerId: config.providerId,
          modelId: selectedModel,
          details: `Evaluated via ${config.providerId} (${selectedModel}), rubric=${evalResult.rubricVersion}, score=${evalResult.totalScore}/${evalResult.maxTotalMarks}, confidence=${evalResult.confidence}.`,
          metadata: {
            fallbackUsed: evalResult.fallbackUsed,
            totalScore: evalResult.totalScore,
            maxTotalMarks: evalResult.maxTotalMarks,
            unverifiableCriteriaCount: evalResult.unverifiableCriteriaCount,
            latencyMs: evalResult.latencyMs,
          },
          timestamp: attemptTs,
        });

        return {
          jobId: job.jobId,
          submissionId: job.submissionId,
          finalStatus: job.status,
          result: evalResult,
          providerUsed: config.providerId,
          modelUsed: selectedModel,
          reason: evalResult.requiresManualReview
            ? 'Evaluation completed with unverifiable criteria routed to manual review.'
            : lowConfidence
            ? 'Evaluation completed but routed to manual review due to low confidence.'
            : 'Evaluation completed successfully.',
          attemptsUsed: job.attempts,
        };
      } catch (err: any) {
        const callErr =
          err instanceof AiProviderCallError
            ? err
            : new AiProviderCallError({
                providerId: config.providerId,
                category: 'NETWORK',
                retryable: true,
                message: sanitizeErrorMessage(err?.message || err),
              });

        lastErrorCategory = callErr.category;
        lastErrorMessage = callErr.message;

        const isRate = callErr.category === 'RATE_LIMITED';
        const isQuota = callErr.category === 'QUOTA_EXHAUSTED';
        if (!isRate && !isQuota) {
          sawAllQuotaOrCircuit = false;
        }
        if (callErr.retryable) {
          sawRetryableFailure = true;
        }

        await this.store.saveQuotaCounter(
          incrementQuotaUsage({
            counter: quotaCounter,
            providerId: config.providerId,
            succeeded: false,
            rateLimited: isRate,
            quotaExhausted: isQuota,
            nowMs: this.now(),
          })
        );
        await this.store.saveProviderHealth(
          recordCircuitFailure({
            health,
            category: callErr.category,
            errorMessage: callErr.message,
            failureThreshold: settings.circuitFailureThreshold,
            cooldownMs: settings.circuitCooldownMs,
            nowMs: this.now(),
          })
        );
        await this.store.appendProviderError({
          errorId: `err_${crypto.randomUUID()}`,
          providerId: config.providerId,
          modelId: selectedModel,
          jobId: job.jobId,
          submissionId: job.submissionId,
          category: callErr.category,
          httpStatus: callErr.httpStatus,
          message: sanitizeErrorMessage(callErr.message),
          retryable: callErr.retryable,
          timestamp: attemptTs,
        });
        job.providerChainAttempted.push({
          providerId: config.providerId,
          modelId: selectedModel,
          outcome: 'error',
          errorCategory: callErr.category,
          timestamp: attemptTs,
        });
        await this.store.appendAudit({
          eventId: `audit_${crypto.randomUUID()}`,
          jobId: job.jobId,
          submissionId: job.submissionId,
          action: 'PROVIDER_FAILOVER',
          actorType: 'worker',
          actorId: workerId,
          providerId: config.providerId,
          modelId: selectedModel,
          details: `${config.providerId} failed (${callErr.category}); failing over to next eligible free provider.`,
          timestamp: attemptTs,
        });
      }
    }

    // 6. All eligible free providers either exhausted, circuit-open, or failed.
    const finishNowMs = this.now();
    const finishIso = new Date(finishNowMs).toISOString();
    job.lastErrorCategory = lastErrorCategory || 'QUOTA_EXHAUSTED';
    job.lastErrorMessage = sanitizeErrorMessage(lastErrorMessage);
    job.leaseOwner = null;
    job.leaseExpiresAt = null;
    job.updatedAt = finishIso;

    if (eligibleTried === 0 || sawAllQuotaOrCircuit) {
      // Automatic cost-protection pause — NEVER falls back to paid APIs!
      const pauseMs = Math.max(settings.circuitCooldownMs, 5 * 60_000);
      job.status = 'PAUSED';
      job.nextAttemptAt = new Date(finishNowMs + pauseMs).toISOString();
      await this.store.updateJob(job);
      await this.store.appendAudit({
        eventId: `audit_${crypto.randomUUID()}`,
        jobId: job.jobId,
        submissionId: job.submissionId,
        action: 'JOB_PAUSED',
        actorType: 'worker',
        actorId: workerId,
        details:
          'All eligible free-tier providers exhausted or circuit-open. Job paused safely (zero paid fallback).',
        timestamp: finishIso,
      });
      return {
        jobId: job.jobId,
        submissionId: job.submissionId,
        finalStatus: 'PAUSED',
        reason: job.lastErrorMessage,
        attemptsUsed: job.attempts,
      };
    }

    if (job.attempts >= job.maxAttempts) {
      job.status = sawSchemaFailure ? 'MANUAL_REVIEW' : 'FAILED';
      await this.store.updateJob(job);
      await this.store.appendAudit({
        eventId: `audit_${crypto.randomUUID()}`,
        jobId: job.jobId,
        submissionId: job.submissionId,
        action: job.status === 'MANUAL_REVIEW' ? 'JOB_MANUAL_REVIEW' : 'JOB_FAILED',
        actorType: 'worker',
        actorId: workerId,
        details: `Exhausted maxAttempts (${job.maxAttempts}). Routed to ${job.status}.`,
        timestamp: finishIso,
      });
      return {
        jobId: job.jobId,
        submissionId: job.submissionId,
        finalStatus: job.status,
        reason: job.lastErrorMessage,
        attemptsUsed: job.attempts,
      };
    }

    if (sawRetryableFailure) {
      const delayMs = computeExponentialBackoffMs({
        attempt: job.attempts,
        baseBackoffMs: settings.baseBackoffMs,
        maxBackoffMs: settings.maxBackoffMs,
        randomValue: this.random(),
      });
      job.status = 'RETRY';
      job.nextAttemptAt = new Date(finishNowMs + delayMs).toISOString();
      await this.store.updateJob(job);
      await this.store.appendAudit({
        eventId: `audit_${crypto.randomUUID()}`,
        jobId: job.jobId,
        submissionId: job.submissionId,
        action: 'JOB_RETRY_SCHEDULED',
        actorType: 'worker',
        actorId: workerId,
        details: `Retry scheduled in ${Math.round(delayMs / 1000)}s (attempt ${job.attempts}/${job.maxAttempts}).`,
        timestamp: finishIso,
      });
      return {
        jobId: job.jobId,
        submissionId: job.submissionId,
        finalStatus: 'RETRY',
        reason: job.lastErrorMessage,
        attemptsUsed: job.attempts,
      };
    }

    job.status = 'FAILED';
    await this.store.updateJob(job);
    await this.store.appendAudit({
      eventId: `audit_${crypto.randomUUID()}`,
      jobId: job.jobId,
      submissionId: job.submissionId,
      action: 'JOB_FAILED',
      actorType: 'worker',
      actorId: workerId,
      details: `Non-retryable failure: ${job.lastErrorMessage}`,
      timestamp: finishIso,
    });
    return {
      jobId: job.jobId,
      submissionId: job.submissionId,
      finalStatus: 'FAILED',
      reason: job.lastErrorMessage,
      attemptsUsed: job.attempts,
    };
  }
}
