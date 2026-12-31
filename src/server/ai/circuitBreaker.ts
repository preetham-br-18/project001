import type {
  AiErrorCategory,
  AiProviderHealth,
  AiProviderId,
} from '../../types/aiEvaluation.ts';
import { sanitizeErrorMessage } from './policy.ts';

export function createInitialProviderHealth(
  providerId: AiProviderId,
  nowIso = new Date().toISOString()
): AiProviderHealth {
  return {
    providerId,
    circuitState: 'closed',
    consecutiveFailures: 0,
    avgLatencyMs: 0,
    sampleCount: 0,
    updatedAt: nowIso,
  };
}

/**
 * Checks whether a provider circuit allows an outbound request at `nowMs`.
 * If an `open` circuit's cooldown has elapsed, returns `transitionedToHalfOpen: true`
 * so a single probe request can verify recovery.
 */
export function evaluateCircuitAccess(
  health: AiProviderHealth,
  nowMs: number
): { allowed: boolean; transitionedToHalfOpen: boolean; effectiveState: AiProviderHealth['circuitState'] } {
  if (health.circuitState === 'closed') {
    return { allowed: true, transitionedToHalfOpen: false, effectiveState: 'closed' };
  }
  if (health.circuitState === 'half_open') {
    return { allowed: true, transitionedToHalfOpen: false, effectiveState: 'half_open' };
  }
  // Open state: check cooldown expiry
  const cooldownMs = health.cooldownUntil ? Date.parse(health.cooldownUntil) : 0;
  if (cooldownMs > 0 && nowMs >= cooldownMs) {
    return { allowed: true, transitionedToHalfOpen: true, effectiveState: 'half_open' };
  }
  return { allowed: false, transitionedToHalfOpen: false, effectiveState: 'open' };
}

export function recordCircuitSuccess(
  health: AiProviderHealth,
  latencyMs: number,
  nowIso: string
): AiProviderHealth {
  const safeLatency = Math.max(0, Math.round(latencyMs || 0));
  const prevSamples = Math.max(0, health.sampleCount || 0);
  // Bounded rolling average weight (caps history impact at 50 samples)
  const effectiveWeight = Math.min(prevSamples, 50);
  const avgLatencyMs = Math.round(
    (health.avgLatencyMs * effectiveWeight + safeLatency) / (effectiveWeight + 1)
  );

  return {
    ...health,
    circuitState: 'closed',
    consecutiveFailures: 0,
    lastSuccessAt: nowIso,
    cooldownUntil: undefined,
    avgLatencyMs,
    sampleCount: prevSamples + 1,
    updatedAt: nowIso,
  };
}

export function recordCircuitFailure(params: {
  health: AiProviderHealth;
  category: AiErrorCategory;
  errorMessage: string;
  failureThreshold: number;
  cooldownMs: number;
  nowMs: number;
}): AiProviderHealth {
  const { health, category, errorMessage, failureThreshold, cooldownMs, nowMs } = params;
  const nowIso = new Date(nowMs).toISOString();
  const consecutiveFailures = Math.max(0, health.consecutiveFailures || 0) + 1;

  // Immediate circuit open on hard quota exhaustion or half-open probe failure,
  // or once consecutive failure threshold is reached.
  const shouldOpenImmediately =
    category === 'QUOTA_EXHAUSTED' ||
    category === 'AUTH' ||
    health.circuitState === 'half_open';

  const thresholdReached = consecutiveFailures >= Math.max(1, failureThreshold);
  const openCircuit = shouldOpenImmediately || thresholdReached;

  // Extended cooldown for quota exhaustion vs transient errors
  const effectiveCooldownMs =
    category === 'QUOTA_EXHAUSTED'
      ? Math.max(cooldownMs, 15 * 60_000)
      : category === 'AUTH'
      ? Math.max(cooldownMs, 30 * 60_000)
      : cooldownMs;

  return {
    ...health,
    circuitState: openCircuit ? 'open' : health.circuitState,
    consecutiveFailures,
    lastFailureAt: nowIso,
    lastErrorCategory: category,
    lastErrorMessage: sanitizeErrorMessage(errorMessage),
    cooldownUntil: openCircuit ? new Date(nowMs + effectiveCooldownMs).toISOString() : health.cooldownUntil,
    updatedAt: nowIso,
  };
}

/**
 * Computes exponential backoff delay with deterministic-friendly jitter.
 */
export function computeExponentialBackoffMs(params: {
  attempt: number;
  baseBackoffMs: number;
  maxBackoffMs: number;
  randomValue?: number;
}): number {
  const attempt = Math.max(1, params.attempt);
  const base = Math.max(1000, params.baseBackoffMs);
  const cap = Math.max(base, params.maxBackoffMs);
  const rawExp = Math.min(cap, base * Math.pow(2, attempt - 1));
  const rand = typeof params.randomValue === 'number' ? params.randomValue : Math.random();
  // +/- 20% jitter bounded cleanly to [base, cap]
  const jittered = rawExp * (0.8 + rand * 0.4);
  return Math.min(cap, Math.max(1000, Math.round(jittered)));
}
