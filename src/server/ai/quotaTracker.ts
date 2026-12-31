import type {
  AiProviderConfig,
  AiProviderId,
  AiQuotaCounter,
} from '../../types/aiEvaluation.ts';

export function getUtcDateKey(nowMs = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 10); // YYYY-MM-DD
}

export function getUtcMinuteBucket(nowMs = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 16); // YYYY-MM-DDTHH:mm
}

export function getQuotaCounterId(dateKey: string, providerId: AiProviderId): string {
  return `${dateKey}_${providerId}`;
}

export function createEmptyQuotaCounter(
  providerId: AiProviderId,
  dateKey = getUtcDateKey(),
  nowIso = new Date().toISOString()
): AiQuotaCounter {
  return {
    id: getQuotaCounterId(dateKey, providerId),
    dateKey,
    providerId,
    requestsTotal: 0,
    requestsSucceeded: 0,
    requestsFailed: 0,
    rateLimitHits: 0,
    quotaExhaustedHits: 0,
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    minuteBucket: nowIso.slice(0, 16),
    minuteRequestCount: 0,
    updatedAt: nowIso,
  };
}

/**
 * Checks whether a provider still has free-tier daily request, daily token,
 * and per-minute (RPM) quota headroom at `nowMs`.
 */
export function hasQuotaHeadroom(
  config: AiProviderConfig,
  counter: AiQuotaCounter,
  nowMs = Date.now()
): { available: boolean; reason?: string } {
  const dateKey = getUtcDateKey(nowMs);
  const currentCounter =
    counter.dateKey === dateKey
      ? counter
      : createEmptyQuotaCounter(config.providerId, dateKey, new Date(nowMs).toISOString());

  if (config.dailyRequestLimit <= 0) {
    return { available: false, reason: 'Daily request limit is set to 0.' };
  }
  if (currentCounter.requestsTotal >= config.dailyRequestLimit) {
    return {
      available: false,
      reason: `Daily request limit reached (${currentCounter.requestsTotal}/${config.dailyRequestLimit}).`,
    };
  }
  if (config.dailyTokenLimit > 0 && currentCounter.totalTokens >= config.dailyTokenLimit) {
    return {
      available: false,
      reason: `Daily token limit reached (${currentCounter.totalTokens}/${config.dailyTokenLimit}).`,
    };
  }

  const minuteBucket = getUtcMinuteBucket(nowMs);
  const usedThisMinute =
    currentCounter.minuteBucket === minuteBucket ? currentCounter.minuteRequestCount || 0 : 0;

  if (config.rpmLimit <= 0) {
    return { available: false, reason: 'RPM limit is set to 0.' };
  }
  if (usedThisMinute >= config.rpmLimit) {
    return {
      available: false,
      reason: `RPM cap reached (${usedThisMinute}/${config.rpmLimit} in ${minuteBucket}).`,
    };
  }

  return { available: true };
}

export function incrementQuotaUsage(params: {
  counter: AiQuotaCounter;
  providerId: AiProviderId;
  succeeded: boolean;
  rateLimited?: boolean;
  quotaExhausted?: boolean;
  promptTokens?: number;
  completionTokens?: number;
  nowMs?: number;
}): AiQuotaCounter {
  const nowMs = params.nowMs ?? Date.now();
  const dateKey = getUtcDateKey(nowMs);
  const minuteBucket = getUtcMinuteBucket(nowMs);
  const nowIso = new Date(nowMs).toISOString();

  const base =
    params.counter.dateKey === dateKey
      ? params.counter
      : createEmptyQuotaCounter(params.providerId, dateKey, nowIso);

  const minuteRequestCount =
    base.minuteBucket === minuteBucket ? (base.minuteRequestCount || 0) + 1 : 1;

  const pTok = Math.max(0, Math.round(params.promptTokens || 0));
  const cTok = Math.max(0, Math.round(params.completionTokens || 0));

  return {
    ...base,
    id: getQuotaCounterId(dateKey, params.providerId),
    dateKey,
    requestsTotal: base.requestsTotal + 1,
    requestsSucceeded: base.requestsSucceeded + (params.succeeded ? 1 : 0),
    requestsFailed: base.requestsFailed + (params.succeeded ? 0 : 1),
    rateLimitHits: base.rateLimitHits + (params.rateLimited ? 1 : 0),
    quotaExhaustedHits: base.quotaExhaustedHits + (params.quotaExhausted ? 1 : 0),
    promptTokens: base.promptTokens + pTok,
    completionTokens: base.completionTokens + cTok,
    totalTokens: base.totalTokens + pTok + cTok,
    minuteBucket,
    minuteRequestCount,
    updatedAt: nowIso,
  };
}
