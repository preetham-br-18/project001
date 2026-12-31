import type {
  AiEvaluationTrackType,
  AiProviderConfig,
  AiProviderId,
  AiSystemSettings,
} from '../../types/aiEvaluation.ts';

/**
 * Gemini models that MUST NEVER be used under Strict Free-Only Mode.
 */
export const PAID_ONLY_GEMINI_MODELS = new Set<string>([
  'gemini-4-carbon',
  'gemini-4-neon',
  'gemini-4-argon',
  'gemini-4-pro',
  'gemini-2.5-pro',
  'gemini-2.5-pro-preview',
]);

/**
 * Deprecated Gemini models that should never be selected.
 */
export function isDeprecatedGeminiModel(modelId: string): boolean {
  const m = String(modelId || '').trim().toLowerCase();
  return (
    m.startsWith('gemini-1.5-') ||
    m.startsWith('gemini-2.0-') ||
    m === 'gemini-pro' ||
    m === 'gemini-1.0-pro' ||
    m.includes('imagen') ||
    m.includes('veo') ||
    m.includes('lyria') ||
    m.includes('tts')
  );
}

export const DEFAULT_AI_SYSTEM_SETTINGS: AiSystemSettings = {
  id: 'global',
  globalAiEnabled: true,
  strictFreeOnlyMode: true,
  sandboxExecutionEnabled: false,
  queuePaused: false,
  maxAttemptsPerJob: 5,
  baseBackoffMs: 15_000,
  maxBackoffMs: 30 * 60_000,
  leaseDurationMs: 90_000,
  circuitFailureThreshold: 4,
  circuitCooldownMs: 5 * 60_000,
  minConfidenceForAutoAdvisory: 0.45,
  updatedAt: new Date(0).toISOString(),
};

export function buildDefaultProviderConfigs(
  nowIso = new Date().toISOString()
): Record<AiProviderId, AiProviderConfig> {
  return {
    gemini: {
      providerId: 'gemini',
      displayName: 'Google Gemini',
      priority: 1,
      enabled: true,
      hardDisabled: false,
      requiresEndpointConfig: false,
      authMode: 'sdk',
      defaultModel: 'gemini-helium',
      allowedFreeModels: ['gemini-helium', 'gemini-3.5-flash-lite'],
      modelsCatalog: [
        {
          modelId: 'gemini-helium',
          label: 'Gemini Helium (Free Primary)',
          verifiedFree: true,
          supportsJsonOutput: true,
          supportsProgramming: true,
          supportsWritten: true,
          notes: 'Primary free-tier evaluation model via Interactions API.',
        },
        {
          modelId: 'gemini-3.5-flash-lite',
          label: 'Gemini 3.5 Flash Lite (Free Fast)',
          verifiedFree: true,
          supportsJsonOutput: true,
          supportsProgramming: true,
          supportsWritten: true,
          notes: 'Lighter free-tier fallback for high-volume bursts.',
        },
      ],
      dailyRequestLimit: 1200,
      rpmLimit: 15,
      dailyTokenLimit: 1_000_000,
      timeoutMs: 25_000,
      supportsJsonSchema: true,
      supportsProgramming: true,
      supportsWritten: true,
      secretEnvName: 'GEMINI_API_KEY',
      updatedAt: nowIso,
    },
    groq: {
      providerId: 'groq',
      displayName: 'Groq Cloud (Free Tier)',
      priority: 2,
      enabled: true,
      hardDisabled: false,
      requiresEndpointConfig: false,
      configuredBaseUrl: 'https://api.groq.com/openai/v1',
      authMode: 'bearer',
      defaultModel: 'llama-3.3-70b-versatile',
      allowedFreeModels: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
      modelsCatalog: [
        {
          modelId: 'llama-3.3-70b-versatile',
          label: 'Llama 3.3 70B Versatile (Free Tier)',
          verifiedFree: true,
          supportsJsonOutput: true,
          supportsProgramming: true,
          supportsWritten: true,
          notes: 'High-accuracy open-weight fallback on Groq free quota.',
        },
        {
          modelId: 'llama-3.1-8b-instant',
          label: 'Llama 3.1 8B Instant (Free Tier)',
          verifiedFree: true,
          supportsJsonOutput: true,
          supportsProgramming: true,
          supportsWritten: true,
          notes: 'Fast low-latency fallback model for written/short answers.',
        },
      ],
      dailyRequestLimit: 1000,
      rpmLimit: 30,
      dailyTokenLimit: 500_000,
      timeoutMs: 20_000,
      supportsJsonSchema: false,
      supportsProgramming: true,
      supportsWritten: true,
      secretEnvName: 'GROQ_API_KEY',
      updatedAt: nowIso,
    },
    openrouter: {
      providerId: 'openrouter',
      displayName: 'OpenRouter (:free Only)',
      priority: 3,
      enabled: true,
      hardDisabled: false,
      requiresEndpointConfig: false,
      configuredBaseUrl: 'https://openrouter.ai/api/v1',
      authMode: 'bearer',
      defaultModel: 'meta-llama/llama-3.3-70b-instruct:free',
      allowedFreeModels: [
        'meta-llama/llama-3.3-70b-instruct:free',
        'qwen/qwen-2.5-coder-32b-instruct:free',
        'google/gemma-3-27b-it:free',
      ],
      modelsCatalog: [
        {
          modelId: 'meta-llama/llama-3.3-70b-instruct:free',
          label: 'Llama 3.3 70B Instruct (:free)',
          verifiedFree: true,
          supportsJsonOutput: true,
          supportsProgramming: true,
          supportsWritten: true,
        },
        {
          modelId: 'qwen/qwen-2.5-coder-32b-instruct:free',
          label: 'Qwen 2.5 Coder 32B Instruct (:free)',
          verifiedFree: true,
          supportsJsonOutput: true,
          supportsProgramming: true,
          supportsWritten: false,
          notes: 'Specialized free model for programming submissions.',
        },
        {
          modelId: 'google/gemma-3-27b-it:free',
          label: 'Gemma 3 27B IT (:free)',
          verifiedFree: true,
          supportsJsonOutput: true,
          supportsProgramming: true,
          supportsWritten: true,
        },
      ],
      dailyRequestLimit: 200,
      rpmLimit: 20,
      dailyTokenLimit: 400_000,
      timeoutMs: 25_000,
      supportsJsonSchema: false,
      supportsProgramming: true,
      supportsWritten: true,
      secretEnvName: 'OPENROUTER_API_KEY',
      updatedAt: nowIso,
    },
    openai: {
      providerId: 'openai',
      displayName: 'OpenAI (Hard-Disabled)',
      priority: 4,
      enabled: false,
      hardDisabled: true,
      requiresEndpointConfig: false,
      configuredBaseUrl: 'https://api.openai.com/v1',
      authMode: 'bearer',
      defaultModel: '',
      allowedFreeModels: [],
      modelsCatalog: [],
      dailyRequestLimit: 0,
      rpmLimit: 0,
      dailyTokenLimit: 0,
      timeoutMs: 20_000,
      supportsJsonSchema: true,
      supportsProgramming: true,
      supportsWritten: true,
      secretEnvName: 'OPENAI_API_KEY',
      updatedAt: nowIso,
    },
    omnirouter: {
      providerId: 'omnirouter',
      displayName: 'OmniRouter (Pending Endpoint Config)',
      priority: 5,
      enabled: false,
      hardDisabled: false,
      requiresEndpointConfig: true,
      configuredBaseUrl: '',
      authMode: 'bearer',
      defaultModel: '',
      allowedFreeModels: [],
      modelsCatalog: [],
      dailyRequestLimit: 0,
      rpmLimit: 0,
      dailyTokenLimit: 0,
      timeoutMs: 25_000,
      supportsJsonSchema: false,
      supportsProgramming: true,
      supportsWritten: true,
      secretEnvName: 'OMNIROUTER_API_KEY',
      updatedAt: nowIso,
    },
  };
}

/**
 * Validates that a configurable endpoint URL (e.g. OMNIROUTER_BASE_URL) is a safe,
 * public HTTPS endpoint and protects against SSRF into internal/metadata networks.
 */
export function validateSafeHttpsBaseUrl(rawUrl: string | undefined): {
  valid: boolean;
  normalized?: string;
  reason?: string;
} {
  const value = String(rawUrl || '').trim();
  if (!value) {
    return { valid: false, reason: 'Endpoint URL is empty.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return { valid: false, reason: 'Endpoint URL is malformed.' };
  }

  if (parsed.protocol !== 'https:') {
    return { valid: false, reason: 'Only HTTPS endpoint URLs are permitted.' };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, reason: 'Embedded credentials in endpoint URLs are forbidden.' };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal' ||
    host === '169.254.169.254'
  ) {
    return { valid: false, reason: 'Loopback, link-local, and metadata hosts are blocked.' };
  }

  // Block RFC1918 & IPv4 private/reserved literals
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return { valid: false, reason: 'Private or reserved IP addresses are blocked.' };
    }
  }

  if (parsed.search || parsed.hash) {
    return { valid: false, reason: 'Query strings and fragments are not permitted on base URLs.' };
  }

  const normalized = `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
  return { valid: true, normalized };
}

/**
 * Resolves the effective base URL for an OpenAI-compatible provider without
 * ever inventing an endpoint for unconfigured providers like OmniRouter.
 */
export function resolveProviderBaseUrl(config: AiProviderConfig): string {
  if (config.providerId === 'omnirouter') {
    return String(config.configuredBaseUrl || process.env.OMNIROUTER_BASE_URL || '').trim();
  }
  return String(config.configuredBaseUrl || '').trim();
}

export function isProviderSecretConfigured(providerId: AiProviderId): boolean {
  const envMap: Record<AiProviderId, string> = {
    gemini: 'GEMINI_API_KEY',
    groq: 'GROQ_API_KEY',
    openai: 'OPENAI_API_KEY',
    openrouter: 'OPENROUTER_API_KEY',
    omnirouter: 'OMNIROUTER_API_KEY',
  };
  const key = process.env[envMap[providerId]];
  return Boolean(key && key.trim().length > 0);
}

/**
 * Hard free-only policy gate checked BEFORE every outbound AI provider request.
 */
export function isModelAllowedUnderStrictFree(
  providerId: AiProviderId,
  modelId: string,
  config: AiProviderConfig,
  strictFreeOnlyMode: boolean
): { allowed: boolean; reason?: string } {
  const normalizedModel = String(modelId || '').trim();
  if (!normalizedModel) {
    return { allowed: false, reason: 'No model ID configured.' };
  }

  if (config.hardDisabled || (providerId === 'openai' && strictFreeOnlyMode)) {
    return {
      allowed: false,
      reason: 'OpenAI is hard-disabled under Strict Free-Only Mode to prevent paid API usage.',
    };
  }

  if (providerId === 'omnirouter') {
    if (!config.enabled) {
      return { allowed: false, reason: 'OmniRouter is disabled pending official endpoint verification.' };
    }
    const baseUrl = resolveProviderBaseUrl(config);
    const check = validateSafeHttpsBaseUrl(baseUrl);
    if (!check.valid) {
      return { allowed: false, reason: `OmniRouter endpoint not valid: ${check.reason}` };
    }
    if (!config.allowedFreeModels.includes(normalizedModel)) {
      return {
        allowed: false,
        reason: `Model "${normalizedModel}" is not in the admin-verified OmniRouter free model allowlist.`,
      };
    }
    return { allowed: true };
  }

  if (providerId === 'gemini') {
    const lower = normalizedModel.toLowerCase();
    if (PAID_ONLY_GEMINI_MODELS.has(lower) || isDeprecatedGeminiModel(lower)) {
      return {
        allowed: false,
        reason: `Gemini model "${normalizedModel}" is blocked (paid-only or deprecated).`,
      };
    }
    if (strictFreeOnlyMode && !config.allowedFreeModels.includes(normalizedModel)) {
      return {
        allowed: false,
        reason: `Gemini model "${normalizedModel}" is not in the verified free-tier allowlist.`,
      };
    }
    return { allowed: true };
  }

  if (providerId === 'openrouter') {
    if (strictFreeOnlyMode && !normalizedModel.endsWith(':free')) {
      return {
        allowed: false,
        reason: `OpenRouter model "${normalizedModel}" does not end with ":free" and is blocked under Strict Free-Only Mode.`,
      };
    }
    if (strictFreeOnlyMode && !config.allowedFreeModels.includes(normalizedModel)) {
      return {
        allowed: false,
        reason: `OpenRouter model "${normalizedModel}" is not in the verified free allowlist.`,
      };
    }
    return { allowed: true };
  }

  if (providerId === 'groq') {
    if (strictFreeOnlyMode && !config.allowedFreeModels.includes(normalizedModel)) {
      return {
        allowed: false,
        reason: `Groq model "${normalizedModel}" is not in the verified free-tier allowlist.`,
      };
    }
    return { allowed: true };
  }

  return { allowed: false, reason: `Unsupported provider "${providerId}".` };
}

/**
 * Selects the best compatible allowlisted model for the given provider & track.
 */
export function selectCompatibleModel(
  config: AiProviderConfig,
  trackType: AiEvaluationTrackType,
  strictFreeOnlyMode: boolean
): string | null {
  if (trackType === 'programming' && !config.supportsProgramming) return null;
  if (trackType === 'written' && !config.supportsWritten) return null;

  const candidates = [
    config.defaultModel,
    ...config.allowedFreeModels.filter((m) => m !== config.defaultModel),
  ].filter(Boolean);

  for (const modelId of candidates) {
    const check = isModelAllowedUnderStrictFree(
      config.providerId,
      modelId,
      config,
      strictFreeOnlyMode
    );
    if (!check.allowed) continue;

    const catalogEntry = config.modelsCatalog.find((c) => c.modelId === modelId);
    if (catalogEntry) {
      if (strictFreeOnlyMode && !catalogEntry.verifiedFree) continue;
      if (trackType === 'programming' && !catalogEntry.supportsProgramming) continue;
      if (trackType === 'written' && !catalogEntry.supportsWritten) continue;
    }
    return modelId;
  }

  return null;
}

/**
 * Strictly redacts API keys, Bearer tokens, and secret-shaped substrings before
 * persisting error messages to Firestore or returning them to Admin UI.
 */
export function sanitizeErrorMessage(raw: unknown, maxLen = 300): string {
  const str = String(raw instanceof Error ? raw.message : raw ?? 'Unknown error');
  return str
    .replace(/Bearer\s+[A-Za-z0-9._\-+/=]+/gi, 'Bearer [REDACTED]')
    .replace(/(api[_-]?key|token|secret|authorization)["']?\s*[:=]\s*["']?[A-Za-z0-9._\-+/=]{8,}/gi, '$1=[REDACTED]')
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_GOOGLE_KEY]')
    .replace(/sk-or-v1-[0-9A-Za-z_-]{16,}/g, '[REDACTED_OR_KEY]')
    .replace(/sk-[0-9A-Za-z_-]{16,}/g, '[REDACTED_SK_KEY]')
    .replace(/gsk_[0-9A-Za-z_-]{16,}/g, '[REDACTED_GROQ_KEY]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}
