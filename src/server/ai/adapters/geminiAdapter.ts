import { GoogleGenAI } from '@google/genai';
import type { AiProviderConfig, ProviderHealthCheckResult } from '../../../types/aiEvaluation.ts';
import {
  isModelAllowedUnderStrictFree,
  isProviderSecretConfigured,
  sanitizeErrorMessage,
} from '../policy.ts';
import {
  AiProviderCallError,
  classifyHttpError,
  type AdapterCallRequest,
  type AdapterCallResponse,
  type AiProviderAdapter,
} from './types.ts';

export type GeminiInteractionCaller = (params: {
  apiKey: string;
  model: string;
  systemInstruction: string;
  userPrompt: string;
  jsonSchema: Record<string, any>;
  timeoutMs: number;
}) => Promise<{
  outputText: string;
  promptTokens: number;
  completionTokens: number;
}>;

/**
 * Default caller using the modern `@google/genai >= 2.4.0` Interactions API
 * (`ai.interactions.create`) with `store: false` and explicit User-Agent header.
 */
async function defaultGeminiInteractionCaller(params: {
  apiKey: string;
  model: string;
  systemInstruction: string;
  userPrompt: string;
  jsonSchema: Record<string, any>;
  timeoutMs: number;
}): Promise<{ outputText: string; promptTokens: number; completionTokens: number }> {
  const ai = new GoogleGenAI({
    apiKey: params.apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const timeoutPromise = new Promise<never>((_, reject) => {
    const timer = setTimeout(() => {
      reject(
        new AiProviderCallError({
          providerId: 'gemini',
          category: 'TIMEOUT',
          retryable: true,
          message: `Gemini request timed out after ${params.timeoutMs}ms`,
        })
      );
    }, params.timeoutMs);
    if (typeof (timer as any).unref === 'function') (timer as any).unref();
  });

  const interactionPromise = (ai as any).interactions.create({
    model: params.model,
    system_instruction: params.systemInstruction,
    input: params.userPrompt,
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: params.jsonSchema,
    },
  });

  const interaction: any = await Promise.race([interactionPromise, timeoutPromise]);

  const outputText = String(
    interaction?.output_text ??
      interaction?.outputs?.map?.((o: any) => o?.text || '').join('') ??
      ''
  ).trim();

  const usage = interaction?.usage || interaction?.usage_metadata || {};
  const promptTokens = Number(usage.input_tokens ?? usage.prompt_token_count ?? 0) || 0;
  const completionTokens = Number(usage.output_tokens ?? usage.candidates_token_count ?? 0) || 0;

  return { outputText, promptTokens, completionTokens };
}

export class GeminiAdapter implements AiProviderAdapter {
  public readonly providerId = 'gemini' as const;
  private readonly caller: GeminiInteractionCaller;

  constructor(caller?: GeminiInteractionCaller) {
    this.caller = caller || defaultGeminiInteractionCaller;
  }

  isSecretConfigured(): boolean {
    return isProviderSecretConfigured('gemini');
  }

  isEndpointConfigured(): boolean {
    return true;
  }

  async call(req: AdapterCallRequest): Promise<AdapterCallResponse> {
    const policyCheck = isModelAllowedUnderStrictFree(
      'gemini',
      req.modelId,
      req.config,
      req.strictFreeOnlyMode
    );
    if (!policyCheck.allowed) {
      throw new AiProviderCallError({
        providerId: 'gemini',
        category: 'MODEL_BLOCKED',
        retryable: false,
        message: policyCheck.reason || 'Gemini model blocked by strict free-only policy.',
      });
    }

    const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey) {
      throw new AiProviderCallError({
        providerId: 'gemini',
        category: 'AUTH',
        retryable: false,
        message: 'GEMINI_API_KEY is not configured in server environment.',
      });
    }

    const start = Date.now();
    try {
      const response = await this.caller({
        apiKey,
        model: req.modelId,
        systemInstruction: req.systemInstruction,
        userPrompt: req.userPrompt,
        jsonSchema: req.jsonSchema,
        timeoutMs: req.timeoutMs,
      });

      if (!response.outputText) {
        throw new AiProviderCallError({
          providerId: 'gemini',
          category: 'SCHEMA_INVALID',
          retryable: true,
          message: 'Gemini returned an empty response body.',
        });
      }

      return {
        providerId: 'gemini',
        modelId: req.modelId,
        rawText: response.outputText,
        promptTokens: response.promptTokens,
        completionTokens: response.completionTokens,
        latencyMs: Date.now() - start,
      };
    } catch (err: any) {
      if (err instanceof AiProviderCallError) throw err;
      const status = Number(err?.status ?? err?.statusCode ?? err?.code ?? 0);
      const msg = sanitizeErrorMessage(err?.message || err);
      if (status >= 400 && status <= 599) {
        throw classifyHttpError('gemini', status, msg);
      }
      if (/timeout|aborted/i.test(msg)) {
        throw new AiProviderCallError({
          providerId: 'gemini',
          category: 'TIMEOUT',
          retryable: true,
          message: `Gemini timeout: ${msg}`,
        });
      }
      if (/quota|resource_exhausted|rate/i.test(msg)) {
        throw new AiProviderCallError({
          providerId: 'gemini',
          category: 'QUOTA_EXHAUSTED',
          retryable: true,
          message: `Gemini quota/rate issue: ${msg}`,
        });
      }
      throw new AiProviderCallError({
        providerId: 'gemini',
        category: 'NETWORK',
        retryable: true,
        message: `Gemini call failed: ${msg}`,
      });
    }
  }

  async checkHealth(
    config: AiProviderConfig,
    strictFreeOnlyMode: boolean,
    timeoutMs = 10_000
  ): Promise<ProviderHealthCheckResult> {
    const checkedAt = new Date().toISOString();
    const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey) {
      return {
        providerId: 'gemini',
        ok: false,
        status: 'missing_key',
        latencyMs: 0,
        message: 'GEMINI_API_KEY is not configured in server environment.',
        checkedAt,
      };
    }

    const modelId = config.defaultModel || config.allowedFreeModels[0] || 'gemini-helium';
    const policyCheck = isModelAllowedUnderStrictFree('gemini', modelId, config, strictFreeOnlyMode);
    if (!policyCheck.allowed) {
      return {
        providerId: 'gemini',
        ok: false,
        status: 'disabled_policy',
        modelId,
        errorCategory: 'MODEL_BLOCKED',
        latencyMs: 0,
        message: policyCheck.reason || 'Gemini model blocked by Strict Free-Only Mode.',
        checkedAt,
      };
    }

    const start = Date.now();
    try {
      const response = await this.caller({
        apiKey,
        model: modelId,
        systemInstruction: 'Respond with a JSON object {"ok":true}.',
        userPrompt: 'Health check ping.',
        jsonSchema: {
          type: 'object',
          properties: { ok: { type: 'boolean' } },
          required: ['ok'],
        },
        timeoutMs: Math.max(3000, Math.min(15_000, timeoutMs)),
      });
      if (!response.outputText) {
        return {
          providerId: 'gemini',
          ok: false,
          status: 'error',
          modelId,
          errorCategory: 'SCHEMA_INVALID',
          latencyMs: Date.now() - start,
          message: 'Gemini returned an empty health-check response.',
          checkedAt,
        };
      }
      return {
        providerId: 'gemini',
        ok: true,
        status: 'healthy',
        modelId,
        httpStatus: 200,
        latencyMs: Date.now() - start,
        message: `Live API check succeeded via ${modelId}.`,
        checkedAt,
      };
    } catch (err: any) {
      const latencyMs = Date.now() - start;
      let callErr: AiProviderCallError;
      if (err instanceof AiProviderCallError) {
        callErr = err;
      } else {
        const status = Number(err?.status ?? err?.statusCode ?? err?.code ?? 0);
        const msg = sanitizeErrorMessage(err?.message || err);
        callErr =
          status >= 400 && status <= 599
            ? classifyHttpError('gemini', status, msg)
            : new AiProviderCallError({
                providerId: 'gemini',
                category: /timeout|aborted/i.test(msg) ? 'TIMEOUT' : 'NETWORK',
                retryable: true,
                message: msg,
              });
      }
      const mappedStatus: ProviderHealthCheckResult['status'] =
        callErr.category === 'QUOTA_EXHAUSTED'
          ? 'quota_exhausted'
          : callErr.category === 'RATE_LIMITED'
          ? 'rate_limited'
          : callErr.category === 'AUTH'
          ? 'auth_failed'
          : callErr.category === 'TIMEOUT'
          ? 'timeout'
          : 'error';
      return {
        providerId: 'gemini',
        ok: false,
        status: mappedStatus,
        modelId,
        httpStatus: callErr.httpStatus,
        errorCategory: callErr.category,
        latencyMs,
        message: sanitizeErrorMessage(callErr.message),
        checkedAt,
      };
    }
  }
}
