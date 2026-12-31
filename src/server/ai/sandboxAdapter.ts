import type {
  AiEvaluationSubmissionSnapshot,
  AiEvaluationTaskSnapshot,
  AiSystemSettings,
  IsolatedSandboxExecutionSummary,
} from '../../types/aiEvaluation.ts';
import { validateSafeHttpsBaseUrl } from './policy.ts';

export type SandboxAdapterStatus = 'disabled_policy' | 'ready_unconfigured' | 'configured';

/**
 * Future isolated sandbox execution adapter interface.
 *
 * SECURITY RULE:
 * Untrusted student-submitted code MUST NEVER execute inside Firebase Functions,
 * Express, or Vercel serverless runtimes. Execution is disabled by default
 * (`sandboxExecutionEnabled: false`) and only delegates over authenticated HTTPS
 * to an external isolated container service (`/sandbox-runner/`).
 */
export function getSandboxAdapterStatus(
  settings: Pick<AiSystemSettings, 'sandboxExecutionEnabled'>
): SandboxAdapterStatus {
  if (!settings.sandboxExecutionEnabled) {
    return 'disabled_policy';
  }
  const url = String(process.env.SANDBOX_RUNNER_URL || '').trim();
  const token = String(process.env.SANDBOX_RUNNER_TOKEN || '').trim();
  if (!url || !token) {
    return 'ready_unconfigured';
  }
  const urlCheck = validateSafeHttpsBaseUrl(url);
  if (!urlCheck.valid) {
    return 'ready_unconfigured';
  }
  return 'configured';
}

export interface SandboxExecutionPort {
  requestIsolatedExecution(params: {
    task: AiEvaluationTaskSnapshot;
    submission: AiEvaluationSubmissionSnapshot;
    settings: AiSystemSettings;
  }): Promise<IsolatedSandboxExecutionSummary | null>;
}

export const defaultAiEvidenceOnlySandboxAdapter: SandboxExecutionPort = {
  async requestIsolatedExecution({ settings }) {
    // AI/evidence-only mode by default — never executes student code in-process.
    if (!settings.sandboxExecutionEnabled) {
      return null;
    }
    const status = getSandboxAdapterStatus(settings);
    if (status !== 'configured') {
      return null;
    }
    // Future isolated HTTP delegation hook (compatible with /sandbox-runner/).
    // Intentionally returns null until independent security testing enables it.
    return null;
  },
};
