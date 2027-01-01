import type {
  AiErrorCategory,
  AiProviderConfig,
  AiProviderId,
  ProviderHealthCheckResult,
} from '../../../types/aiEvaluation.ts';
import { sanitizeErrorMessage } from '../policy.ts';

export interface AdapterCallRequest {
  config: AiProviderConfig;
  modelId: string;
  systemInstruction: string;
  userPrompt: string;
  jsonSchema: Record<string, any>;
  timeoutMs: number;
  strictFreeOnlyMode: boolean;
}

export interface AdapterCallResponse {
  providerId: AiProviderId;
  modelId: string;
  rawText: string;
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
}

export class AiProviderCallError extends Error {
  public readonly providerId: AiProviderId;
  public readonly category: AiErrorCategory;
  public readonly httpStatus?: number;
  public readonly retryable: boolean;

  constructor(params: {
    providerId: AiProviderId;
    category: AiErrorCategory;
    message: string;
    httpStatus?: number;
    retryable: boolean;
  }) {
    super(sanitizeErrorMessage(params.message));
    this.name = 'AiProviderCallError';
    this.providerId = params.providerId;
    this.category = params.category;
    this.httpStatus = params.httpStatus;
    this.retryable = params.retryable;
  }
}

export interface AiProviderAdapter {
  readonly providerId: AiProviderId;
  isSecretConfigured(): boolean;
  isEndpointConfigured(config: AiProviderConfig): boolean;
  call(req: AdapterCallRequest): Promise<AdapterCallResponse>;
  checkHealth?(
    config: AiProviderConfig,
    strictFreeOnlyMode: boolean,
    timeoutMs?: number
  ): Promise<ProviderHealthCheckResult>;
}

/**
 * Classifies HTTP status codes and provider error messages into standardized
 * retryable vs non-retryable categories.
 */
export function classifyHttpError(
  providerId: AiProviderId,
  status: number,
  bodyText: string
): AiProviderCallError {
  const lower = String(bodyText || '').toLowerCase();
  const safeMsg = sanitizeErrorMessage(bodyText || `HTTP ${status}`);

  if (status === 429) {
    const isQuota =
      lower.includes('quota') ||
      lower.includes('daily') ||
      lower.includes('resource_exhausted') ||
      lower.includes('credit') ||
      lower.includes('insufficient_quota');
    return new AiProviderCallError({
      providerId,
      category: isQuota ? 'QUOTA_EXHAUSTED' : 'RATE_LIMITED',
      httpStatus: 429,
      retryable: true,
      message: `${providerId} ${isQuota ? 'quota exhausted' : 'rate limited'}: ${safeMsg}`,
    });
  }

  if (status === 401 || status === 403) {
    const isQuota = lower.includes('quota') || lower.includes('billing') || lower.includes('credit');
    return new AiProviderCallError({
      providerId,
      category: isQuota ? 'QUOTA_EXHAUSTED' : 'AUTH',
      httpStatus: status,
      retryable: isQuota,
      message: `${providerId} auth/access error (${status}): ${safeMsg}`,
    });
  }

  if (status === 408 || status === 504) {
    return new AiProviderCallError({
      providerId,
      category: 'TIMEOUT',
      httpStatus: status,
      retryable: true,
      message: `${providerId} upstream timeout (${status}): ${safeMsg}`,
    });
  }

  if (status >= 500) {
    return new AiProviderCallError({
      providerId,
      category: 'UPSTREAM_ERROR',
      httpStatus: status,
      retryable: true,
      message: `${providerId} upstream server error (${status}): ${safeMsg}`,
    });
  }

  if (status === 400 || status === 404 || status === 422) {
    const isModelError = lower.includes('model') || lower.includes('not found');
    return new AiProviderCallError({
      providerId,
      category: isModelError ? 'MODEL_INCOMPATIBLE' : 'UPSTREAM_ERROR',
      httpStatus: status,
      retryable: isModelError,
      message: `${providerId} request rejected (${status}): ${safeMsg}`,
    });
  }

  return new AiProviderCallError({
    providerId,
    category: 'UPSTREAM_ERROR',
    httpStatus: status,
    retryable: true,
    message: `${providerId} error (${status}): ${safeMsg}`,
  });
}
