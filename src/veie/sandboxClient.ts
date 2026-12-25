import crypto from 'crypto';
import type {
  SandboxExecutionRequest,
  SandboxExecutionResult,
  SandboxResourceLimits,
} from './types.ts';

export const DEFAULT_SANDBOX_LIMITS: SandboxResourceLimits = {
  timeoutMs: 5000,
  maxMemoryMb: 128,
  maxCpuSeconds: 4,
  maxDiskKb: 2048,
  maxProcesses: 8,
  networkDisabled: true,
};

export interface SandboxClientConfig {
  runnerUrl: string;
  runnerToken: string;
  environmentImage: string;
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export function validateSandboxRunnerUrl(rawUrl: string): {
  valid: boolean;
  normalizedUrl: string;
  reason?: string;
} {
  const trimmed = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) return { valid: false, normalizedUrl: '', reason: 'SANDBOX_RUNNER_URL is empty.' };

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, normalizedUrl: '', reason: 'SANDBOX_RUNNER_URL is not a valid URL.' };
  }

  if (parsed.username || parsed.password) {
    return {
      valid: false,
      normalizedUrl: '',
      reason: 'SANDBOX_RUNNER_URL must not embed URL credentials.',
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === '169.254.169.254' ||
    host === 'metadata.google.internal' ||
    host === 'metadata.goog' ||
    host.endsWith('.internal')
  ) {
    return {
      valid: false,
      normalizedUrl: '',
      reason: 'SANDBOX_RUNNER_URL cannot point to cloud metadata or internal hostnames.',
    };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      valid: false,
      normalizedUrl: '',
      reason: 'SANDBOX_RUNNER_URL must use https:// (or http:// only on loopback in development).',
    };
  }

  const isLoopback = LOOPBACK_HOSTS.has(host);
  if (parsed.protocol === 'http:' && !isLoopback) {
    return {
      valid: false,
      normalizedUrl: '',
      reason: 'Remote SANDBOX_RUNNER_URL must use HTTPS.',
    };
  }

  if (process.env.NODE_ENV === 'production' && parsed.protocol !== 'https:') {
    return {
      valid: false,
      normalizedUrl: '',
      reason: 'Production SANDBOX_RUNNER_URL must use HTTPS.',
    };
  }

  return { valid: true, normalizedUrl: `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '') };
}

export function getSandboxClientConfig(overrideUrl?: string): SandboxClientConfig {
  const runnerUrl = String(overrideUrl || process.env.SANDBOX_RUNNER_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const runnerToken = String(process.env.SANDBOX_RUNNER_TOKEN || '').trim();
  const environmentImage = String(
    process.env.VEIE_SANDBOX_IMAGE || 'veie-node22-minimal:1.0'
  ).trim();
  return { runnerUrl, runnerToken, environmentImage };
}

export function computeExpectedEnvironmentFingerprint(environmentImage: string): string {
  const payload = JSON.stringify({
    environmentImage,
    nodeVersion: process.version,
    platform: process.platform,
    arch: process.arch,
    runnerVersion: 'veie-sandbox-1.0.0',
  });
  return crypto.createHash('sha256').update(payload).digest('hex');
}

export async function checkSandboxRunnerHealth(overrideUrl?: string): Promise<{
  available: boolean;
  configured: boolean;
  optional: true;
  runnerUrl: string;
  environmentImage: string;
  environmentFingerprint: string;
  authRequired?: boolean;
  nonRoot?: boolean;
  networkPolicy?: string;
  reason?: string;
}> {
  const cfg = getSandboxClientConfig(overrideUrl);
  if (!cfg.runnerUrl) {
    return {
      available: false,
      configured: false,
      optional: true,
      runnerUrl: '',
      environmentImage: cfg.environmentImage,
      environmentFingerprint: computeExpectedEnvironmentFingerprint(cfg.environmentImage),
      reason:
        'Optional VEIE Sandbox Runner is not configured (SANDBOX_RUNNER_URL unset). Core VirIntern features run normally without it; set SANDBOX_RUNNER_URL and SANDBOX_RUNNER_TOKEN only if enabling isolated VEIE code evaluation.',
    };
  }

  const urlCheck = validateSandboxRunnerUrl(cfg.runnerUrl);
  if (!urlCheck.valid) {
    return {
      available: false,
      configured: true,
      optional: true,
      runnerUrl: '',
      environmentImage: cfg.environmentImage,
      environmentFingerprint: computeExpectedEnvironmentFingerprint(cfg.environmentImage),
      reason: urlCheck.reason || 'Invalid SANDBOX_RUNNER_URL configuration.',
    };
  }

  if (process.env.NODE_ENV === 'production' && !cfg.runnerToken) {
    return {
      available: false,
      configured: true,
      optional: true,
      runnerUrl: urlCheck.normalizedUrl,
      environmentImage: cfg.environmentImage,
      environmentFingerprint: computeExpectedEnvironmentFingerprint(cfg.environmentImage),
      reason: 'SANDBOX_RUNNER_TOKEN is required in production before dispatching code execution.',
    };
  }

  try {
    const resp = await fetch(`${urlCheck.normalizedUrl}/health`, {
      signal: AbortSignal.timeout(3000),
    });
    if (!resp.ok) {
      return {
        available: false,
        configured: true,
        optional: true,
        runnerUrl: urlCheck.normalizedUrl,
        environmentImage: cfg.environmentImage,
        environmentFingerprint: computeExpectedEnvironmentFingerprint(cfg.environmentImage),
        reason: `Sandbox runner health check returned HTTP ${resp.status}.`,
      };
    }
    const json: any = await resp.json();
    return {
      available: Boolean(json?.ok),
      configured: true,
      optional: true,
      runnerUrl: urlCheck.normalizedUrl,
      environmentImage: String(json?.environmentImage || cfg.environmentImage),
      environmentFingerprint: String(
        json?.environmentFingerprint || computeExpectedEnvironmentFingerprint(cfg.environmentImage)
      ),
      authRequired: typeof json?.authRequired === 'boolean' ? json.authRequired : undefined,
      nonRoot: typeof json?.nonRoot === 'boolean' ? json.nonRoot : undefined,
      networkPolicy: json?.networkPolicy ? String(json.networkPolicy) : undefined,
    };
  } catch (err: any) {
    return {
      available: false,
      configured: true,
      optional: true,
      runnerUrl: urlCheck.normalizedUrl,
      environmentImage: cfg.environmentImage,
      environmentFingerprint: computeExpectedEnvironmentFingerprint(cfg.environmentImage),
      reason: err?.message || 'Unable to reach isolated sandbox runner.',
    };
  }
}

/**
 * Dispatches untrusted code execution strictly to the external sandbox runner service.
 * Never executes student code inside server.ts or Vercel serverless functions.
 */
export async function executeInIsolatedSandbox(
  request: SandboxExecutionRequest,
  options?: { runnerUrl?: string; runnerToken?: string; fetchImpl?: typeof fetch }
): Promise<SandboxExecutionResult> {
  const cfg = getSandboxClientConfig(options?.runnerUrl);
  const runnerToken = options?.runnerToken ?? cfg.runnerToken;
  const fetchFn = options?.fetchImpl || globalThis.fetch;

  if (!cfg.runnerUrl) {
    throw new Error(
      'SANDBOX_RUNNER_URL is not configured. Untrusted student code cannot be executed inside the main API or Vercel serverless function.'
    );
  }
  const urlCheck = validateSandboxRunnerUrl(cfg.runnerUrl);
  if (!urlCheck.valid) {
    throw new Error(urlCheck.reason || 'Invalid SANDBOX_RUNNER_URL configuration.');
  }
  if (process.env.NODE_ENV === 'production' && !runnerToken) {
    throw new Error(
      'SANDBOX_RUNNER_TOKEN is required in production to authenticate sandbox execution requests.'
    );
  }
  if (typeof fetchFn !== 'function') {
    throw new Error('Fetch implementation unavailable for sandbox runner RPC.');
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (runnerToken) {
    headers.Authorization = `Bearer ${runnerToken}`;
  }

  const resp = await fetchFn(`${urlCheck.normalizedUrl}/execute`, {
    method: 'POST',
    headers,
    body: JSON.stringify(request),
    signal: AbortSignal.timeout((request.limits?.timeoutMs || 5000) + 5000),
  });

  const payload: any = await resp.json().catch(() => ({}));
  if (!resp.ok || !payload?.result) {
    throw new Error(
      payload?.error || `Isolated sandbox runner rejected execution (HTTP ${resp.status}).`
    );
  }

  return payload.result as SandboxExecutionResult;
}
