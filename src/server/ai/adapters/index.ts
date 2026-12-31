import type { AiProviderId } from '../../../types/aiEvaluation.ts';
import { GeminiAdapter, type GeminiInteractionCaller } from './geminiAdapter.ts';
import { OpenAiCompatibleAdapter, type FetchLike } from './openAiCompatAdapter.ts';
import type { AiProviderAdapter } from './types.ts';

export interface CreateAdaptersOptions {
  geminiCaller?: GeminiInteractionCaller;
  fetchImpl?: FetchLike;
}

export function createDefaultProviderAdapters(
  options: CreateAdaptersOptions = {}
): Record<AiProviderId, AiProviderAdapter> {
  return {
    gemini: new GeminiAdapter(options.geminiCaller),
    groq: new OpenAiCompatibleAdapter('groq', options.fetchImpl),
    openrouter: new OpenAiCompatibleAdapter('openrouter', options.fetchImpl),
    openai: new OpenAiCompatibleAdapter('openai', options.fetchImpl),
    omnirouter: new OpenAiCompatibleAdapter('omnirouter', options.fetchImpl),
  };
}

export * from './types.ts';
export { GeminiAdapter } from './geminiAdapter.ts';
export { OpenAiCompatibleAdapter } from './openAiCompatAdapter.ts';
