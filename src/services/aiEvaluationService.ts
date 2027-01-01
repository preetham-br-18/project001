import { auth } from '../firebase/firebase';
import type {
  AiControlCenterOverview,
  AiEvaluationJob,
  AiEvaluationRevision,
  AiProviderConfig,
  AiProviderId,
  AiSystemSettings,
  ConfigurableRubric,
  RubricCriterionDefinition,
  RubricDifficultyLevel,
  StandardEvaluationResult,
} from '../types/aiEvaluation';

async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  try {
    const token = await auth?.currentUser?.getIdToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  } catch {
    // Let backend return 401 cleanly
  }
  return headers;
}

async function parseJsonOrThrow<T>(resp: Response): Promise<T> {
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data?.error || `Request failed (${resp.status}).`);
  }
  return data as T;
}

export const aiEvaluationService = {
  async fetchOverview(): Promise<AiControlCenterOverview> {
    const headers = await getAuthHeaders();
    const resp = await fetch('/api/ai-eval/admin/overview', { headers });
    return parseJsonOrThrow<AiControlCenterOverview>(resp);
  },

  async runHealthCheck(providerId?: AiProviderId): Promise<{
    success: boolean;
    firestoreHealth: {
      ok: boolean;
      mode: string;
      projectId: string;
      databaseId: string;
      httpStatus?: number;
      latencyMs: number;
      error?: string;
      checkedAt: string;
    };
    results: Array<{
      providerId: AiProviderId;
      ok: boolean;
      status: string;
      modelId?: string;
      httpStatus?: number;
      latencyMs: number;
      message: string;
      checkedAt: string;
    }>;
    overview: AiControlCenterOverview;
  }> {
    const headers = await getAuthHeaders();
    const resp = await fetch('/api/ai-eval/admin/health-check', {
      method: 'POST',
      headers,
      body: JSON.stringify(providerId ? { providerId } : {}),
    });
    return parseJsonOrThrow(resp);
  },

  async updateSettings(
    patch: Partial<
      Pick<
        AiSystemSettings,
        | 'globalAiEnabled'
        | 'strictFreeOnlyMode'
        | 'sandboxExecutionEnabled'
        | 'queuePaused'
        | 'queuePausedReason'
        | 'maxAttemptsPerJob'
        | 'baseBackoffMs'
        | 'maxBackoffMs'
        | 'circuitFailureThreshold'
        | 'circuitCooldownMs'
        | 'minConfidenceForAutoAdvisory'
      >
    >
  ): Promise<{ success: boolean; settings: AiSystemSettings; overview: AiControlCenterOverview }> {
    const headers = await getAuthHeaders();
    const resp = await fetch('/api/ai-eval/admin/settings', {
      method: 'PUT',
      headers,
      body: JSON.stringify(patch),
    });
    return parseJsonOrThrow(resp);
  },

  async updateProvider(
    providerId: AiProviderId,
    patch: Partial<
      Pick<
        AiProviderConfig,
        | 'priority'
        | 'enabled'
        | 'configuredBaseUrl'
        | 'defaultModel'
        | 'allowedFreeModels'
        | 'dailyRequestLimit'
        | 'rpmLimit'
        | 'dailyTokenLimit'
        | 'timeoutMs'
        | 'supportsProgramming'
        | 'supportsWritten'
      >
    >
  ): Promise<{ success: boolean; provider: AiProviderConfig; overview: AiControlCenterOverview }> {
    const headers = await getAuthHeaders();
    const resp = await fetch(`/api/ai-eval/admin/providers/${encodeURIComponent(providerId)}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify(patch),
    });
    return parseJsonOrThrow(resp);
  },

  async runJobAction(
    jobId: string,
    action: 'retry' | 'pause' | 'resume' | 're_evaluate' | 'manual_review'
  ): Promise<{ success: boolean; job: AiEvaluationJob; overview: AiControlCenterOverview }> {
    const headers = await getAuthHeaders();
    const resp = await fetch(`/api/ai-eval/admin/jobs/${encodeURIComponent(jobId)}/action`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ action }),
    });
    return parseJsonOrThrow(resp);
  },

  async pauseQueue(reason?: string): Promise<{ success: boolean; overview: AiControlCenterOverview }> {
    const headers = await getAuthHeaders();
    const resp = await fetch('/api/ai-eval/admin/queue/pause-all', {
      method: 'POST',
      headers,
      body: JSON.stringify({ reason }),
    });
    return parseJsonOrThrow(resp);
  },

  async resumeQueue(): Promise<{ success: boolean; overview: AiControlCenterOverview }> {
    const headers = await getAuthHeaders();
    const resp = await fetch('/api/ai-eval/admin/queue/resume-all', {
      method: 'POST',
      headers,
    });
    return parseJsonOrThrow(resp);
  },

  async processBatch(maxJobs = 5): Promise<{
    success: boolean;
    processed: number;
    paused: boolean;
    overview: AiControlCenterOverview;
  }> {
    const headers = await getAuthHeaders();
    const resp = await fetch('/api/ai-eval/admin/queue/process-batch', {
      method: 'POST',
      headers,
      body: JSON.stringify({ maxJobs }),
    });
    return parseJsonOrThrow(resp);
  },

  // ---- Rubric Engine ----
  async listRubrics(): Promise<{ rubrics: ConfigurableRubric[] }> {
    const headers = await getAuthHeaders();
    const resp = await fetch('/api/ai-eval/admin/rubrics', { headers });
    return parseJsonOrThrow(resp);
  },

  async saveRubric(
    rubricId: string,
    payload: {
      title: string;
      taskId?: string;
      domainId?: string;
      trackType: 'programming' | 'written';
      difficulty: RubricDifficultyLevel;
      passingScore: number;
      criteria: Array<Partial<RubricCriterionDefinition>>;
      question?: string;
      learningOutcomes?: string[];
      referenceAnswer?: string;
    }
  ): Promise<{ success: boolean; rubric: ConfigurableRubric; rubrics: ConfigurableRubric[] }> {
    const headers = await getAuthHeaders();
    const resp = await fetch(`/api/ai-eval/admin/rubrics/${encodeURIComponent(rubricId)}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify(payload),
    });
    return parseJsonOrThrow(resp);
  },

  async resetDefaultRubric(
    rubricId: 'default_programming' | 'default_written'
  ): Promise<{ success: boolean; rubric: ConfigurableRubric; rubrics: ConfigurableRubric[] }> {
    const headers = await getAuthHeaders();
    const resp = await fetch(
      `/api/ai-eval/admin/rubrics/${encodeURIComponent(rubricId)}/reset-default`,
      { method: 'POST', headers }
    );
    return parseJsonOrThrow(resp);
  },

  async deleteRubric(rubricId: string): Promise<{ success: boolean; rubrics: ConfigurableRubric[] }> {
    const headers = await getAuthHeaders();
    const resp = await fetch(`/api/ai-eval/admin/rubrics/${encodeURIComponent(rubricId)}`, {
      method: 'DELETE',
      headers,
    });
    return parseJsonOrThrow(resp);
  },

  async listEvaluations(): Promise<{ evaluations: StandardEvaluationResult[] }> {
    const headers = await getAuthHeaders();
    const resp = await fetch('/api/ai-eval/admin/evaluations', { headers });
    return parseJsonOrThrow(resp);
  },

  async listRevisions(evaluationId: string): Promise<{ revisions: AiEvaluationRevision[] }> {
    const headers = await getAuthHeaders();
    const resp = await fetch(
      `/api/ai-eval/admin/evaluations/${encodeURIComponent(evaluationId)}/revisions`,
      { headers }
    );
    return parseJsonOrThrow(resp);
  },

  async reviseEvaluation(
    evaluationId: string,
    payload: {
      reason: string;
      detailedFeedback?: string;
      syncToLeaderboard?: boolean;
      criterionScores: Array<{
        criterionId: string;
        awardedMarks: number;
        explanation: string;
      }>;
    }
  ): Promise<{
    success: boolean;
    evaluation: StandardEvaluationResult;
    revision: AiEvaluationRevision;
    revisions: AiEvaluationRevision[];
  }> {
    const headers = await getAuthHeaders();
    const resp = await fetch(
      `/api/ai-eval/admin/evaluations/${encodeURIComponent(evaluationId)}/revise`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      }
    );
    return parseJsonOrThrow(resp);
  },

  async fetchSubmissionEvaluation(submissionId: string): Promise<{
    submissionId: string;
    jobStatus: string | null;
    jobId: string | null;
    result: StandardEvaluationResult | null;
  }> {
    const headers = await getAuthHeaders();
    const resp = await fetch(
      `/api/ai-eval/submission/${encodeURIComponent(submissionId)}`,
      { headers }
    );
    return parseJsonOrThrow(resp);
  },
};
