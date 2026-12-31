import { GoogleGenAI } from '@google/genai';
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
}
