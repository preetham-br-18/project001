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

  try {
    const resp = await fetch(`${cfg.runnerUrl}/health`, {
      signal: AbortSignal.timeout(3000),
    });
    if (!resp.ok) {
      return {
        available: false,
        configured: true,
        optional: true,
        runnerUrl: cfg.runnerUrl,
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
      runnerUrl: cfg.runnerUrl,
      environmentImage: String(json?.environmentImage || cfg.environmentImage),
      environmentFingerprint: String(
        json?.environmentFingerprint || computeExpectedEnvironmentFingerprint(cfg.environmentImage)
      ),
    };
  } catch (err: any) {
    return {
      available: false,
      configured: true,
      optional: true,
      runnerUrl: cfg.runnerUrl,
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
  if (typeof fetchFn !== 'function') {
    throw new Error('Fetch implementation unavailable for sandbox runner RPC.');
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (runnerToken) {
    headers.Authorization = `Bearer ${runnerToken}`;
  }

  const resp = await fetchFn(`${cfg.runnerUrl}/execute`, {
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
