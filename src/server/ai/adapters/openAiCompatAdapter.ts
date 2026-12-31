import type { AiProviderConfig, AiProviderId } from '../../../types/aiEvaluation.ts';
import {
  isModelAllowedUnderStrictFree,
  isProviderSecretConfigured,
  resolveProviderBaseUrl,
  sanitizeErrorMessage,
  validateSafeHttpsBaseUrl,
} from '../policy.ts';
import {
  AiProviderCallError,
  classifyHttpError,
  type AdapterCallRequest,
  type AdapterCallResponse,
  type AiProviderAdapter,
} from './types.ts';

export type FetchLike = typeof fetch;

/**
 * Shared OpenAI-compatible HTTP chat-completions adapter used by:
 * - Groq (`https://api.groq.com/openai/v1`)
 * - OpenRouter (`https://openrouter.ai/api/v1`, `:free` enforced)
 * - OpenAI (hard-disabled under Strict Free-Only Mode)
 * - OmniRouter (disabled until official HTTPS endpoint & models are configured)
 */
export class OpenAiCompatibleAdapter implements AiProviderAdapter {
  public readonly providerId: AiProviderId;
  private readonly fetchImpl: FetchLike;

  constructor(providerId: Exclude<AiProviderId, 'gemini'>, fetchImpl?: FetchLike) {
    this.providerId = providerId;
    this.fetchImpl = fetchImpl || fetch;
  }

  private getApiKey(): string {
    const envMap: Record<Exclude<AiProviderId, 'gemini'>, string> = {
      groq: 'GROQ_API_KEY',
      openrouter: 'OPENROUTER_API_KEY',
      openai: 'OPENAI_API_KEY',
      omnirouter: 'OMNIROUTER_API_KEY',
    };
    return String(process.env[envMap[this.providerId as Exclude<AiProviderId, 'gemini'>]] || '').trim();
  }

  isSecretConfigured(): boolean {
    return isProviderSecretConfigured(this.providerId);
  }

  isEndpointConfigured(config: AiProviderConfig): boolean {
    const url = resolveProviderBaseUrl(config);
    if (!url) return false;
    return validateSafeHttpsBaseUrl(url).valid;
  }

  async call(req: AdapterCallRequest): Promise<AdapterCallResponse> {
    if (this.providerId === 'openai' && (req.strictFreeOnlyMode || req.config.hardDisabled)) {
      throw new AiProviderCallError({
        providerId: 'openai',
        category: 'PROVIDER_DISABLED',
        retryable: false,
        message: 'OpenAI is hard-disabled under Strict Free-Only Mode. Zero paid requests allowed.',
      });
    }

    if (this.providerId === 'omnirouter' && !req.config.enabled) {
      throw new AiProviderCallError({
        providerId: 'omnirouter',
        category: 'PROVIDER_DISABLED',
        retryable: false,
        message: 'OmniRouter is disabled pending official endpoint and free-model verification.',
      });
    }

    const policyCheck = isModelAllowedUnderStrictFree(
      this.providerId,
      req.modelId,
      req.config,
      req.strictFreeOnlyMode
    );
    if (!policyCheck.allowed) {
      throw new AiProviderCallError({
        providerId: this.providerId,
        category: 'MODEL_BLOCKED',
        retryable: false,
        message: policyCheck.reason || `${this.providerId} model blocked by free-only policy.`,
      });
    }

    const baseUrlRaw = resolveProviderBaseUrl(req.config);
    const urlCheck = validateSafeHttpsBaseUrl(baseUrlRaw);
    if (!urlCheck.valid || !urlCheck.normalized) {
      throw new AiProviderCallError({
        providerId: this.providerId,
        category: 'INVALID_CONFIG',
        retryable: false,
        message: `${this.providerId} endpoint invalid or missing: ${urlCheck.reason}`,
      });
    }

    const apiKey = this.getApiKey();
    if (!apiKey && req.config.authMode !== 'none') {
      throw new AiProviderCallError({
        providerId: this.providerId,
        category: 'AUTH',
        retryable: false,
        message: `${req.config.secretEnvName} is not configured in server environment.`,
      });
    }

    const endpoint = `${urlCheck.normalized}/chat/completions`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (apiKey) {
      if (req.config.authMode === 'x-api-key') {
        headers['x-api-key'] = apiKey;
      } else {
        headers['Authorization'] = `Bearer ${apiKey}`;
      }
    }
    if (this.providerId === 'openrouter') {
      headers['HTTP-Referer'] = 'https://virintern.in';
      headers['X-Title'] = 'VirIntern AI Evaluation';
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(2000, req.timeoutMs));
    if (typeof (timer as any).unref === 'function') (timer as any).unref();

    const start = Date.now();
    try {
      const res = await this.fetchImpl(endpoint, {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          model: req.modelId,
          temperature: 0.1,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: req.systemInstruction },
            { role: 'user', content: req.userPrompt },
          ],
        }),
      });

      const bodyText = await res.text();
      if (!res.ok) {
        throw classifyHttpError(this.providerId, res.status, bodyText);
      }

      let parsed: any;
      try {
        parsed = JSON.parse(bodyText);
      } catch {
        throw new AiProviderCallError({
          providerId: this.providerId,
          category: 'SCHEMA_INVALID',
          retryable: true,
          message: `${this.providerId} returned non-JSON envelope.`,
        });
      }

      const content = parsed?.choices?.[0]?.message?.content;
      const rawText = Array.isArray(content)
        ? content.map((part: any) => (typeof part === 'string' ? part : part?.text || '')).join('')
        : String(content || '').trim();

      if (!rawText) {
        throw new AiProviderCallError({
          providerId: this.providerId,
          category: 'SCHEMA_INVALID',
          retryable: true,
          message: `${this.providerId} returned empty completion text.`,
        });
      }

      const usage = parsed?.usage || {};
      return {
        providerId: this.providerId,
        modelId: req.modelId,
        rawText,
        promptTokens: Number(usage.prompt_tokens ?? 0) || 0,
        completionTokens: Number(usage.completion_tokens ?? 0) || 0,
        latencyMs: Date.now() - start,
      };
    } catch (err: any) {
      if (err instanceof AiProviderCallError) throw err;
      const msg = sanitizeErrorMessage(err?.message || err);
      if (err?.name === 'AbortError' || /abort|timeout/i.test(msg)) {
        throw new AiProviderCallError({
          providerId: this.providerId,
          category: 'TIMEOUT',
          retryable: true,
          message: `${this.providerId} timed out after ${req.timeoutMs}ms`,
        });
      }
      throw new AiProviderCallError({
        providerId: this.providerId,
        category: 'NETWORK',
        retryable: true,
        message: `${this.providerId} network error: ${msg}`,
      });
    } finally {
      clearTimeout(timer);
    }
  }
}
