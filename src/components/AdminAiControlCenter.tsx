import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Cpu,
  Eye,
  Lock,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import type {
  AiControlCenterOverview,
  AiEvaluationJob,
  AiProviderAdminView,
  AiProviderId,
  AiQueueJobStatus,
  StandardEvaluationResult,
} from '../types/aiEvaluation';
import { aiEvaluationService } from '../services/aiEvaluationService';

const STATUS_FILTERS: Array<'ALL' | AiQueueJobStatus> = [
  'ALL',
  'PENDING',
  'PROCESSING',
  'COMPLETED',
  'RETRY',
  'PAUSED',
  'MANUAL_REVIEW',
  'FAILED',
];

export const AdminAiControlCenter: React.FC = () => {
  const [overview, setOverview] = useState<AiControlCenterOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [jobFilter, setJobFilter] = useState<'ALL' | AiQueueJobStatus>('ALL');
  const [taskFilter, setTaskFilter] = useState<number | 'ALL'>('ALL');
  const [detailTab, setDetailTab] = useState<'queue' | 'errors' | 'audit'>('queue');
  const [omniUrlDraft, setOmniUrlDraft] = useState('');
  const [omniModelsDraft, setOmniModelsDraft] = useState('');
  const [inspectedJob, setInspectedJob] = useState<AiEvaluationJob | null>(null);
  const [inspectedResult, setInspectedResult] = useState<StandardEvaluationResult | null>(null);
  const [loadingInspect, setLoadingInspect] = useState(false);
  const [liveRefresh, setLiveRefresh] = useState(true);

  const loadOverview = useCallback(async (opts?: { silent?: boolean }) => {
    const silent = Boolean(opts?.silent);
    if (!silent) setLoading(true);
    try {
      const data = await aiEvaluationService.fetchOverview();
      setOverview(data);
      const omni = data.providers.find((p) => p.providerId === 'omnirouter');
      if (omni && !silent) {
        setOmniUrlDraft(omni.configuredBaseUrl || '');
        setOmniModelsDraft((omni.allowedFreeModels || []).join(', '));
      }
    } catch (err: any) {
      if (!silent) {
        setNotice({ type: 'error', text: err?.message || 'Unable to load AI Control Center.' });
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  // Real-time counter updates: auto-poll every 10s when tab is visible + instant SSE event refresh
  useEffect(() => {
    if (!liveRefresh) return;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;

    const triggerSilentRefresh = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        void loadOverview({ silent: true });
      }, 300);
    };

    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void loadOverview({ silent: true });
    }, 10_000);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void loadOverview({ silent: true });
      }
    };

    window.addEventListener('virintern_ai_eval_updated', triggerSilentRefresh);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(interval);
      if (debounceTimer) clearTimeout(debounceTimer);
      window.removeEventListener('virintern_ai_eval_updated', triggerSilentRefresh);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [liveRefresh, loadOverview]);

  const showSuccess = (text: string) => {
    setNotice({ type: 'success', text });
  };

  const showError = (err: any) => {
    setNotice({ type: 'error', text: err?.message || 'Action failed.' });
  };

  const handleGlobalSwitch = async () => {
    if (!overview) return;
    setBusy('global');
    setNotice(null);
    try {
      const next = !overview.settings.globalAiEnabled;
      const res = await aiEvaluationService.updateSettings({ globalAiEnabled: next });
      setOverview(res.overview);
      showSuccess(`Global AI evaluation ${next ? 'enabled' : 'disabled (kill switch active)'}.`);
    } catch (err) {
      showError(err);
    } finally {
      setBusy(null);
    }
  };

  const handleStrictModeToggle = async () => {
    if (!overview) return;
    setBusy('strict');
    setNotice(null);
    try {
      const next = !overview.settings.strictFreeOnlyMode;
      const res = await aiEvaluationService.updateSettings({ strictFreeOnlyMode: next });
      setOverview(res.overview);
      showSuccess(
        next
          ? 'Strict Free-Only Mode enabled. OpenAI and paid models are hard-blocked.'
          : 'Strict Free-Only Mode relaxed by administrator (OpenAI remains hard-disabled).'
      );
    } catch (err) {
      showError(err);
    } finally {
      setBusy(null);
    }
  };

  const handleQueueToggle = async () => {
    if (!overview) return;
    setBusy('queue');
    setNotice(null);
    try {
      const res = overview.settings.queuePaused
        ? await aiEvaluationService.resumeQueue()
        : await aiEvaluationService.pauseQueue('Paused from Admin AI Control Center.');
      setOverview(res.overview);
      showSuccess(res.overview.settings.queuePaused ? 'Evaluation queue paused.' : 'Evaluation queue resumed.');
    } catch (err) {
      showError(err);
    } finally {
      setBusy(null);
    }
  };

  const handleProcessBatch = async () => {
    setBusy('batch');
    setNotice(null);
    try {
      const res = await aiEvaluationService.processBatch(5);
      setOverview(res.overview);
      showSuccess(
        res.paused
          ? 'Queue is currently paused or global AI is OFF.'
          : `Processed ${res.processed} queued evaluation job(s).`
      );
    } catch (err) {
      showError(err);
    } finally {
      setBusy(null);
    }
  };

  const handleHealthCheck = async (providerId?: AiProviderId) => {
    const busyKey = providerId ? `health_${providerId}` : 'health_all';
    setBusy(busyKey);
    setNotice(null);
    try {
      const res = await aiEvaluationService.runHealthCheck(providerId);
      setOverview(res.overview);
      const passed = res.results.filter((r) => r.ok).length;
      const fsLabel = res.firestoreHealth.ok
        ? `Firestore OK (${res.firestoreHealth.latencyMs}ms)`
        : `Firestore ${res.firestoreHealth.mode.toUpperCase()}: ${res.firestoreHealth.error || 'unavailable'}`;
      setNotice({
        type: res.firestoreHealth.ok && passed > 0 ? 'success' : 'error',
        text: `Live check complete — ${passed}/${res.results.length} provider(s) reachable · ${fsLabel}`,
      });
    } catch (err) {
      showError(err);
    } finally {
      setBusy(null);
    }
  };

  const handleProviderToggle = async (provider: AiProviderAdminView) => {
    if (provider.hardDisabled) return;
    setBusy(`toggle_${provider.providerId}`);
    setNotice(null);
    try {
      const res = await aiEvaluationService.updateProvider(provider.providerId, {
        enabled: !provider.enabled,
      });
      setOverview(res.overview);
      showSuccess(`${provider.displayName} ${!provider.enabled ? 'enabled' : 'disabled'}.`);
    } catch (err) {
      showError(err);
    } finally {
      setBusy(null);
    }
  };

  const handlePriorityShift = async (provider: AiProviderAdminView, delta: -1 | 1) => {
    setBusy(`prio_${provider.providerId}`);
    setNotice(null);
    try {
      const nextPriority = Math.max(1, provider.priority + delta);
      const res = await aiEvaluationService.updateProvider(provider.providerId, {
        priority: nextPriority,
      });
      setOverview(res.overview);
      showSuccess(`Updated ${provider.displayName} priority to #${nextPriority}.`);
    } catch (err) {
      showError(err);
    } finally {
      setBusy(null);
    }
  };

  const handleLimitChange = async (
    provider: AiProviderAdminView,
    field: 'dailyRequestLimit' | 'rpmLimit' | 'defaultModel',
    value: number | string
  ) => {
    setBusy(`cfg_${provider.providerId}`);
    setNotice(null);
    try {
      const res = await aiEvaluationService.updateProvider(provider.providerId, {
        [field]: value,
      });
      setOverview(res.overview);
      showSuccess(`Saved ${provider.displayName} ${field}.`);
    } catch (err) {
      showError(err);
    } finally {
      setBusy(null);
    }
  };

  const handleSaveOmniRouter = async () => {
    setBusy('omni_save');
    setNotice(null);
    try {
      const models = omniModelsDraft
        .split(',')
        .map((m) => m.trim())
        .filter(Boolean);
      const res = await aiEvaluationService.updateProvider('omnirouter', {
        configuredBaseUrl: omniUrlDraft.trim(),
        allowedFreeModels: models,
        defaultModel: models[0] || '',
      });
      setOverview(res.overview);
      showSuccess('Saved OmniRouter non-secret endpoint configuration.');
    } catch (err) {
      showError(err);
    } finally {
      setBusy(null);
    }
  };

  const handleJobAction = async (
    jobId: string,
    action: 'retry' | 'pause' | 'resume' | 're_evaluate' | 'manual_review'
  ) => {
    setBusy(`job_${jobId}`);
    setNotice(null);
    try {
      const res = await aiEvaluationService.runJobAction(jobId, action);
      setOverview(res.overview);
      showSuccess(`Updated job status (${action}).`);
    } catch (err) {
      showError(err);
    } finally {
      setBusy(null);
    }
  };

  const handleInspectJob = async (job: AiEvaluationJob) => {
    setInspectedJob(job);
    setInspectedResult(null);
    setLoadingInspect(true);
    try {
      const res = await aiEvaluationService.fetchSubmissionEvaluation(job.submissionId);
      setInspectedResult(res.result || null);
    } catch {
      setInspectedResult(null);
    } finally {
      setLoadingInspect(false);
    }
  };

  if (loading && !overview) {
    return (
      <div className="bg-white rounded-2xl border border-[#E0DFDC] p-10 text-center text-sm text-[#666666]">
        Loading AI Evaluation Control Center...
      </div>
    );
  }

  if (!overview) {
    return (
      <div className="bg-white rounded-2xl border border-red-200 p-8 text-center space-y-3">
        <p className="text-sm text-red-700 font-medium">
          {notice?.text || 'AI Control Center data is unavailable.'}
        </p>
        <button
          type="button"
          onClick={() => void loadOverview()}
          className="px-4 py-2 rounded-xl bg-[#0A66C2] text-white text-xs font-bold"
        >
          Retry
        </button>
      </div>
    );
  }

  const filteredJobs = overview.recentJobs.filter((j) => {
    const statusOk = jobFilter === 'ALL' || j.status === jobFilter;
    const taskOk = taskFilter === 'ALL' || j.taskNumber === taskFilter;
    return statusOk && taskOk;
  });

  const circuitColor = (state: string) =>
    state === 'closed'
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
      : state === 'half_open'
      ? 'bg-amber-50 text-amber-700 border-amber-200'
      : 'bg-red-50 text-red-700 border-red-200';

  const statusColor = (status: AiQueueJobStatus) => {
    switch (status) {
      case 'COMPLETED':
        return 'bg-emerald-50 text-emerald-700 border-emerald-200';
      case 'PROCESSING':
        return 'bg-blue-50 text-[#0A66C2] border-blue-200';
      case 'PENDING':
        return 'bg-slate-50 text-slate-700 border-slate-200';
      case 'RETRY':
      case 'PAUSED':
        return 'bg-amber-50 text-amber-700 border-amber-200';
      case 'MANUAL_REVIEW':
        return 'bg-indigo-50 text-indigo-700 border-indigo-200';
      case 'FAILED':
        return 'bg-red-50 text-red-700 border-red-200';
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Global Controls */}
      <div className="bg-white rounded-2xl border border-[#E0DFDC] p-5 sm:p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <Cpu className="w-5 h-5 text-[#0A66C2]" />
              <h2 className="text-lg font-extrabold text-[#191919]">
                Multi-Provider AI Evaluation Control Center
              </h2>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-50 text-[#0A66C2] border border-blue-200">
                Free-Tier First
              </span>
              <span
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                  overview.storageBackend === 'firestore_rest'
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : overview.storageBackend === 'firestore_unavailable'
                    ? 'bg-red-50 text-red-700 border border-red-200'
                    : 'bg-amber-50 text-amber-800 border border-amber-200'
                }`}
              >
                {overview.storageBackend === 'firestore_rest'
                  ? 'Firestore Durable'
                  : overview.storageBackend === 'firestore_unavailable'
                  ? 'Firestore Unavailable'
                  : 'Dev-Only Memory Queue'}
              </span>
            </div>
            <p className="text-xs text-[#666666]">
              Advisory-only evaluation pipeline. Student submissions always stay in manual admin verification.
              API keys are strictly server-side and never displayed or editable here.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy === 'global'}
              onClick={handleGlobalSwitch}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition ${
                overview.settings.globalAiEnabled
                  ? 'bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-700'
                  : 'bg-red-600 text-white border-red-600 hover:bg-red-700'
              }`}
            >
              {overview.settings.globalAiEnabled ? 'Global AI: ON' : 'Global AI: OFF'}
            </button>

            <button
              type="button"
              disabled={busy === 'strict'}
              onClick={handleStrictModeToggle}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition flex items-center gap-1.5 ${
                overview.settings.strictFreeOnlyMode
                  ? 'bg-[#0A66C2] text-white border-[#0A66C2]'
                  : 'bg-amber-50 text-amber-800 border-amber-300'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              Strict Free-Only: {overview.settings.strictFreeOnlyMode ? 'ON' : 'OFF'}
            </button>

            <button
              type="button"
              disabled={busy === 'queue'}
              onClick={handleQueueToggle}
              className="px-3.5 py-2 rounded-xl text-xs font-bold border border-[#D4D2CD] bg-white text-[#191919] hover:bg-slate-50 flex items-center gap-1.5"
            >
              {overview.settings.queuePaused ? (
                <>
                  <Play className="w-3.5 h-3.5 text-emerald-600" />
                  Resume Queue
                </>
              ) : (
                <>
                  <Pause className="w-3.5 h-3.5 text-amber-600" />
                  Pause Queue
                </>
              )}
            </button>

            <button
              type="button"
              disabled={busy === 'batch' || !overview.settings.globalAiEnabled || overview.settings.queuePaused}
              onClick={handleProcessBatch}
              className="px-3.5 py-2 rounded-xl text-xs font-bold bg-[#0A66C2] text-white hover:bg-[#004182] disabled:opacity-50"
            >
              {busy === 'batch' ? 'Processing...' : 'Process Batch (5)'}
            </button>

            <button
              type="button"
              disabled={busy === 'health_all'}
              onClick={() => void handleHealthCheck()}
              className="px-3.5 py-2 rounded-xl text-xs font-bold border border-[#0A66C2] text-[#0A66C2] bg-white hover:bg-[#F5F9FF] disabled:opacity-50"
            >
              {busy === 'health_all' ? 'Checking...' : 'Check Live Health'}
            </button>

            <button
              type="button"
              onClick={() => setLiveRefresh((v) => !v)}
              className={`px-3 py-2 rounded-xl text-xs font-bold border transition flex items-center gap-1.5 ${
                liveRefresh
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-white text-[#666666] border-[#D4D2CD]'
              }`}
              title="Toggle automatic 10s live refresh"
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  liveRefresh ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'
                }`}
              />
              Live: {liveRefresh ? 'ON' : 'OFF'}
            </button>

            <button
              type="button"
              onClick={() => void loadOverview()}
              className="p-2 rounded-xl border border-[#D4D2CD] text-[#666666] hover:bg-slate-50"
              title="Refresh"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {(overview.storageBackend === 'firestore_unavailable' ||
          overview.storageBackend === 'local_ephemeral' ||
          (overview.diagnostics?.missingEnvVars && overview.diagnostics.missingEnvVars.length > 0)) && (
          <div
            className={`rounded-xl px-4 py-3 text-xs font-medium border flex items-start gap-2.5 ${
              overview.storageBackend === 'firestore_unavailable'
                ? 'bg-red-50 border-red-300 text-red-900'
                : 'bg-amber-50 border-amber-200 text-amber-900'
            }`}
          >
            <AlertTriangle
              className={`w-4 h-4 shrink-0 mt-0.5 ${
                overview.storageBackend === 'firestore_unavailable'
                  ? 'text-red-700'
                  : 'text-amber-700'
              }`}
            />
            <div className="space-y-1">
              <div>
                {overview.storageBackend === 'firestore_unavailable' ? (
                  <>
                    <strong>Production Firestore persistence is blocked.</strong>{' '}
                    {overview.storageError ||
                      'Configure FIREBASE_SERVICE_ACCOUNT_JSON on the server; local_ephemeral fallback is disabled in production.'}
                  </>
                ) : overview.storageBackend === 'local_ephemeral' ? (
                  <>
                    <strong>Dev-only memory queue active.</strong>{' '}
                    {overview.storageError ||
                      'FIREBASE_SERVICE_ACCOUNT_JSON is not configured in this environment. Jobs will not persist across restarts or serverless instances.'}
                  </>
                ) : (
                  <>
                    <strong>Some optional fallback providers are missing environment keys.</strong>
                  </>
                )}
              </div>
              {overview.diagnostics?.missingEnvVars && overview.diagnostics.missingEnvVars.length > 0 && (
                <div className="text-[11px]">
                  Missing server env vars:{' '}
                  {overview.diagnostics.missingEnvVars.map((envName, i) => (
                    <span key={envName}>
                      {i > 0 ? ', ' : ''}
                      <code className="font-mono font-bold">{envName}</code>
                    </span>
                  ))}
                </div>
              )}
              {overview.diagnostics?.firestoreHealth && !overview.diagnostics.firestoreHealth.ok && (
                <div className="text-[11px]">
                  Last Firestore check ({new Date(overview.diagnostics.firestoreHealth.checkedAt).toLocaleTimeString()}):{' '}
                  {overview.diagnostics.firestoreHealth.error}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Summary KPIs */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 pt-2">
          {(['PENDING', 'PROCESSING', 'COMPLETED', 'RETRY', 'PAUSED', 'MANUAL_REVIEW', 'FAILED'] as AiQueueJobStatus[]).map(
            (st) => (
              <div key={st} className="rounded-xl border border-[#E6F0FA] bg-[#F5F9FF] px-3 py-2.5">
                <div className="text-[10px] font-bold text-[#666666] uppercase tracking-wider">{st.replace('_', ' ')}</div>
                <div className="text-xl font-extrabold text-[#191919] mt-0.5">{overview.queueCounts[st]}</div>
              </div>
            )
          )}
        </div>

        <div className="text-[11px] text-[#666666] flex flex-wrap items-center gap-4 pt-1">
          <span className="flex items-center gap-1">
            <Lock className="w-3.5 h-3.5 text-[#0A66C2]" />
            Sandbox Runner:{' '}
            <strong className="text-[#191919]">
              {overview.sandboxAdapterStatus === 'disabled_policy'
                ? 'AI/Evidence-Only (Execution Disabled)'
                : overview.sandboxAdapterStatus === 'configured'
                ? 'External Isolated Runner Configured'
                : 'Ready (Awaiting URL/Token)'}
            </strong>
          </span>
          <span>
            Last refreshed: {new Date(overview.generatedAt).toLocaleTimeString()}
          </span>
        </div>

        {notice && (
          <div
            className={`rounded-xl px-4 py-2.5 text-xs font-medium border flex items-center justify-between ${
              notice.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-700'
            }`}
          >
            <span>{notice.text}</span>
            <button type="button" onClick={() => setNotice(null)} className="ml-3 font-bold">
              ×
            </button>
          </div>
        )}
      </div>

      {/* 5 Provider Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {overview.providers.map((provider) => {
          const used = provider.todayUsage.requestsTotal;
          const limit = Math.max(1, provider.dailyRequestLimit);
          const pct = Math.min(100, Math.round((used / limit) * 100));

          return (
            <div
              key={provider.providerId}
              className="bg-white rounded-2xl border border-[#E0DFDC] p-5 space-y-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-extrabold text-[#0A66C2] bg-[#E6F0FA] px-2 py-0.5 rounded-lg">
                      #{provider.priority}
                    </span>
                    <h3 className="text-sm font-extrabold text-[#191919]">{provider.displayName}</h3>
                    {provider.hardDisabled && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-50 text-red-700 border border-red-200">
                        Hard-Disabled
                      </span>
                    )}
                    {provider.requiresEndpointConfig && !provider.baseUrlConfigured && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                        Endpoint Required
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 flex-wrap text-[11px]">
                    <span
                      className={`px-2 py-0.5 rounded-full border font-semibold ${circuitColor(
                        provider.health.circuitState
                      )}`}
                    >
                      Circuit: {provider.health.circuitState.toUpperCase()}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full border font-semibold flex items-center gap-1 ${
                        !provider.secretConfigured
                          ? 'bg-slate-50 text-slate-600 border-slate-200'
                          : provider.health.lastHealthCheckOk === true
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : provider.health.lastHealthCheckOk === false
                          ? 'bg-red-50 text-red-700 border-red-200'
                          : 'bg-amber-50 text-amber-800 border-amber-200'
                      }`}
                    >
                      {provider.health.lastHealthCheckOk === true ? (
                        <CheckCircle2 className="w-3 h-3" />
                      ) : provider.health.lastHealthCheckOk === false || !provider.secretConfigured ? (
                        <XCircle className="w-3 h-3" />
                      ) : (
                        <AlertTriangle className="w-3 h-3" />
                      )}
                      {provider.secretEnvName}:{' '}
                      {!provider.secretConfigured
                        ? 'Missing'
                        : provider.health.lastHealthCheckOk === true
                        ? `Verified (${provider.health.lastHealthCheckLatencyMs ?? 0}ms)`
                        : provider.health.lastHealthCheckOk === false
                        ? `Failed (${provider.health.lastHealthCheckStatus || 'error'})`
                        : 'Set (Not Verified)'}
                    </span>
                    {!provider.hardDisabled && provider.providerId !== 'omnirouter' && (
                      <button
                        type="button"
                        disabled={busy === `health_${provider.providerId}`}
                        onClick={() => void handleHealthCheck(provider.providerId)}
                        className="px-2 py-0.5 rounded-full border border-[#0A66C2] text-[#0A66C2] font-semibold hover:bg-[#F5F9FF] disabled:opacity-40"
                      >
                        {busy === `health_${provider.providerId}` ? 'Testing...' : 'Test Connection'}
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={busy === `prio_${provider.providerId}` || provider.priority <= 1}
                    onClick={() => handlePriorityShift(provider, -1)}
                    className="p-1.5 rounded-lg border border-[#E0DFDC] text-[#666666] hover:bg-slate-50 disabled:opacity-40"
                    title="Increase Priority"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={busy === `prio_${provider.providerId}`}
                    onClick={() => handlePriorityShift(provider, 1)}
                    className="p-1.5 rounded-lg border border-[#E0DFDC] text-[#666666] hover:bg-slate-50"
                    title="Lower Priority"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={provider.hardDisabled || busy === `toggle_${provider.providerId}`}
                    onClick={() => handleProviderToggle(provider)}
                    className={`ml-1 px-3 py-1.5 rounded-xl text-xs font-bold transition disabled:opacity-40 ${
                      provider.enabled
                        ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                        : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
                    }`}
                  >
                    {provider.enabled ? 'Enabled' : 'Disabled'}
                  </button>
                </div>
              </div>

              {provider.health.lastHealthCheckOk === false && provider.health.lastHealthCheckMessage && (
                <div className="text-[11px] text-red-800 bg-red-50 border border-red-200 rounded-xl px-3 py-2 flex items-start gap-2">
                  <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span className="break-words">
                    Live health check failed{provider.health.lastHealthCheckHttpStatus ? ` (HTTP ${provider.health.lastHealthCheckHttpStatus})` : ''}:{' '}
                    {provider.health.lastHealthCheckMessage}
                  </span>
                </div>
              )}

              {provider.ineligibleReason && (
                <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 flex items-start gap-2">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{provider.ineligibleReason}</span>
                </div>
              )}

              {/* Quota progress */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-semibold text-[#555555]">
                  <span>
                    Daily Quota: {used.toLocaleString()} / {provider.dailyRequestLimit.toLocaleString()} reqs
                  </span>
                  <span>
                    Avg latency: {provider.health.avgLatencyMs}ms · Tokens:{' '}
                    {provider.todayUsage.totalTokens.toLocaleString()}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className={`h-full transition-all ${
                      pct >= 90 ? 'bg-red-500' : pct >= 70 ? 'bg-amber-500' : 'bg-[#0A66C2]'
                    }`}
                    style={{ width: `${provider.dailyRequestLimit > 0 ? pct : 0}%` }}
                  />
                </div>
              </div>

              {/* Editable non-secret config */}
              {!provider.hardDisabled && provider.providerId !== 'omnirouter' && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                  <label className="text-[11px] font-semibold text-[#555555] space-y-1">
                    Default Free Model
                    <select
                      value={provider.defaultModel}
                      onChange={(e) => handleLimitChange(provider, 'defaultModel', e.target.value)}
                      className="w-full rounded-lg border border-[#D4D2CD] px-2.5 py-1.5 text-xs bg-white"
                    >
                      {provider.allowedFreeModels.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-[11px] font-semibold text-[#555555] space-y-1">
                    Daily Request Cap
                    <input
                      type="number"
                      min={0}
                      max={100000}
                      defaultValue={provider.dailyRequestLimit}
                      onBlur={(e) =>
                        handleLimitChange(provider, 'dailyRequestLimit', Number(e.target.value || 0))
                      }
                      className="w-full rounded-lg border border-[#D4D2CD] px-2.5 py-1.5 text-xs"
                    />
                  </label>
                  <label className="text-[11px] font-semibold text-[#555555] space-y-1">
                    RPM Limit
                    <input
                      type="number"
                      min={0}
                      max={10000}
                      defaultValue={provider.rpmLimit}
                      onBlur={(e) =>
                        handleLimitChange(provider, 'rpmLimit', Number(e.target.value || 0))
                      }
                      className="w-full rounded-lg border border-[#D4D2CD] px-2.5 py-1.5 text-xs"
                    />
                  </label>
                </div>
              )}

              {/* Non-secret OmniRouter config */}
              {provider.providerId === 'omnirouter' && (
                <div className="space-y-2.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl p-3">
                  <div className="text-[11px] font-bold text-[#191919]">
                    Configurable Endpoint (Verified HTTPS Only — No Secrets Here)
                  </div>
                  <input
                    type="url"
                    placeholder="https://official-omnirouter-endpoint/v1"
                    value={omniUrlDraft}
                    onChange={(e) => setOmniUrlDraft(e.target.value)}
                    className="w-full rounded-lg border border-[#D4D2CD] px-3 py-1.5 text-xs bg-white"
                  />
                  <input
                    type="text"
                    placeholder="Verified free model IDs (comma-separated)"
                    value={omniModelsDraft}
                    onChange={(e) => setOmniModelsDraft(e.target.value)}
                    className="w-full rounded-lg border border-[#D4D2CD] px-3 py-1.5 text-xs bg-white"
                  />
                  <button
                    type="button"
                    disabled={busy === 'omni_save'}
                    onClick={handleSaveOmniRouter}
                    className="px-3 py-1.5 rounded-lg bg-[#0A66C2] text-white text-xs font-bold hover:bg-[#004182] disabled:opacity-50"
                  >
                    Save Endpoint & Model Allowlist
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Queue, Errors & Audit Trail */}
      <div className="bg-white rounded-2xl border border-[#E0DFDC] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {(
              [
                ['queue', `Evaluation Queue (${overview.recentJobs.length})`],
                ['errors', `Provider Errors (${overview.recentErrors.length})`],
                ['audit', `Audit History (${overview.recentAudit.length})`],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setDetailTab(id)}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition ${
                  detailTab === id
                    ? 'bg-[#0A66C2] text-white'
                    : 'bg-[#F3F2EF] text-[#555555] hover:bg-[#E6F0FA]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {detailTab === 'queue' && (
            <div className="flex flex-col sm:flex-row flex-wrap gap-2 items-start sm:items-center">
              <div className="flex flex-wrap gap-1">
                {(['ALL', 1, 2, 3, 4, 5] as const).map((tk) => (
                  <button
                    key={String(tk)}
                    type="button"
                    onClick={() => setTaskFilter(tk)}
                    className={`px-2 py-1 rounded-lg text-[10px] font-bold border ${
                      taskFilter === tk
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-[#666666] border-[#E0DFDC]'
                    }`}
                  >
                    {tk === 'ALL' ? 'All Tasks' : `Task ${tk}`}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap gap-1">
                {STATUS_FILTERS.map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setJobFilter(st)}
                    className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border ${
                      jobFilter === st
                        ? 'bg-[#E6F0FA] text-[#0A66C2] border-[#0A66C2]'
                        : 'bg-white text-[#666666] border-[#E0DFDC]'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {detailTab === 'queue' && (
          <div className="overflow-x-auto">
            {filteredJobs.length === 0 ? (
              <div className="py-10 text-center text-xs text-[#666666]">
                No evaluation jobs match this filter yet.
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="text-[11px] text-[#666666] border-b border-[#E0DFDC]">
                  <tr>
                    <th className="py-2 pr-3">Submission</th>
                    <th className="py-2 pr-3">Track</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 pr-3">Provider / Model</th>
                    <th className="py-2 pr-3">Attempts</th>
                    <th className="py-2">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0EFEA]">
                  {filteredJobs.map((job) => (
                    <tr key={job.jobId}>
                      <td className="py-2.5 pr-3">
                        <div className="font-bold text-[#191919]">
                          Task #{job.taskNumber} · {job.submissionId.slice(0, 14)}
                        </div>
                        <div className="text-[10px] text-[#666666]">{job.domainId}</div>
                      </td>
                      <td className="py-2.5 pr-3 capitalize">{job.trackType}</td>
                      <td className="py-2.5 pr-3">
                        <span
                          className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${statusColor(
                            job.status
                          )}`}
                        >
                          {job.status}
                        </span>
                        {job.lastErrorMessage && (
                          <div className="text-[10px] text-red-700 mt-1 max-w-[260px] break-words">
                            {job.lastErrorMessage}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 text-[11px]">
                        {job.lastProviderId ? (
                          <span className="font-medium text-[#191919]">
                            {job.lastProviderId} · {job.lastModelUsed}
                          </span>
                        ) : (
                          <span className="text-[#888888]">—</span>
                        )}
                      </td>
                      <td className="py-2.5 pr-3">
                        {job.attempts}/{job.maxAttempts}
                      </td>
                      <td className="py-2.5 flex items-center gap-1.5 flex-wrap">
                        <button
                          type="button"
                          onClick={() => handleInspectJob(job)}
                          className="px-2 py-1 rounded-lg bg-slate-100 text-slate-800 text-[10px] font-bold hover:bg-slate-200 inline-flex items-center gap-1"
                        >
                          <Eye className="w-3 h-3" />
                          Inspect
                        </button>
                        <button
                          type="button"
                          disabled={busy === `job_${job.jobId}`}
                          onClick={() => handleJobAction(job.jobId, 're_evaluate')}
                          className="px-2 py-1 rounded-lg bg-[#E6F0FA] text-[#0A66C2] text-[10px] font-bold hover:bg-blue-100"
                        >
                          Re-evaluate
                        </button>
                        <button
                          type="button"
                          disabled={busy === `job_${job.jobId}`}
                          onClick={() => handleJobAction(job.jobId, 'manual_review')}
                          className="px-2 py-1 rounded-lg bg-indigo-50 text-indigo-700 text-[10px] font-bold hover:bg-indigo-100"
                        >
                          Manual Review
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {detailTab === 'errors' && (
          <div className="space-y-2">
            {overview.recentErrors.length === 0 ? (
              <div className="py-10 text-center text-xs text-[#666666]">
                No provider errors logged.
              </div>
            ) : (
              overview.recentErrors.map((err) => (
                <div
                  key={err.errorId}
                  className="rounded-xl border border-red-100 bg-red-50/40 p-3 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-2 font-bold text-red-800">
                    <span>
                      {err.providerId.toUpperCase()} · {err.category}
                      {err.httpStatus ? ` (${err.httpStatus})` : ''}
                    </span>
                    <span className="text-[10px] font-medium text-[#666666]">
                      {new Date(err.timestamp).toLocaleString()}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#333333] break-words">{err.message}</p>
                </div>
              ))
            )}
          </div>
        )}

        {detailTab === 'audit' && (
          <div className="space-y-2">
            {overview.recentAudit.length === 0 ? (
              <div className="py-10 text-center text-xs text-[#666666]">
                No audit events recorded yet.
              </div>
            ) : (
              overview.recentAudit.map((evt) => (
                <div
                  key={evt.eventId}
                  className="rounded-xl border border-[#E0DFDC] bg-[#FAFAFA] p-3 text-xs flex items-start justify-between gap-3"
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2 font-bold text-[#191919]">
                      <Activity className="w-3.5 h-3.5 text-[#0A66C2]" />
                      <span>{evt.action}</span>
                      {evt.providerId && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-50 text-[#0A66C2]">
                          {evt.providerId}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-[#555555]">{evt.details}</p>
                  </div>
                  <span className="text-[10px] text-[#888888] shrink-0">
                    {new Date(evt.timestamp).toLocaleString()}
                  </span>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {/* Evidence & Criterion Inspector Modal */}
      {inspectedJob && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#E0DFDC] max-w-3xl w-full max-h-[90vh] overflow-y-auto p-5 sm:p-6 space-y-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-[#E0DFDC] pb-3">
              <div>
                <h3 className="text-base font-extrabold text-[#191919]">
                  Task #{inspectedJob.taskNumber} Evidence & Evaluation Inspector
                </h3>
                <p className="text-[11px] text-[#666666]">
                  Submission: {inspectedJob.submissionId} · Domain: {inspectedJob.domainId} · Status: {inspectedJob.status}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectedJob(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {(() => {
              const snap = inspectedResult?.evidenceSnapshot || inspectedJob.evidenceSnapshot;
              if (!snap) {
                return (
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 text-xs text-slate-600">
                    No evidence snapshot attached to this job yet. Trigger Re-evaluate to collect GitHub, live demo, or Task 1 social evidence.
                  </div>
                );
              }
              return (
                <div className="space-y-3">
                  {snap.evidenceClassification && (
                    <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-50 border border-amber-200 text-amber-800">
                      Classification: {snap.evidenceClassification.replace(/_/g, ' ')}
                    </div>
                  )}

                  {snap.social && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="rounded-xl border border-slate-200 p-3 text-xs space-y-1">
                        <div className="font-bold text-slate-900">LinkedIn Verification</div>
                        <div className="text-[11px] font-semibold text-[#0A66C2]">
                          Status: {snap.social.linkedin.status} {snap.social.linkedin.verified ? '(Verified)' : '(Unverified)'}
                        </div>
                        <p className="text-[11px] text-slate-600">{snap.social.linkedin.reason}</p>
                        {snap.social.linkedin.screenshotRequired && (
                          <p className="text-[10px] font-semibold text-amber-700">Screenshot evidence requested.</p>
                        )}
                      </div>
                      <div className="rounded-xl border border-slate-200 p-3 text-xs space-y-1">
                        <div className="font-bold text-slate-900">YouTube Subscription</div>
                        <div className="text-[11px] font-semibold text-[#0A66C2]">
                          Status: {snap.social.youtube.status} {snap.social.youtube.verified ? '(Verified)' : '(Unverified)'}
                        </div>
                        <p className="text-[11px] text-slate-600">{snap.social.youtube.reason}</p>
                      </div>
                    </div>
                  )}

                  {snap.github && (
                    <div className="rounded-xl border border-slate-200 p-3 text-xs space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-900">GitHub Repository Evidence</span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                          {snap.github.repositoryStatus || (snap.github.accessible ? 'accessible' : 'unavailable')}
                        </span>
                      </div>
                      {snap.github.repoUrl && (
                        <div className="text-[11px] text-[#0A66C2] break-all">{snap.github.repoUrl}</div>
                      )}
                      {snap.github.accessible ? (
                        <div className="text-[11px] text-slate-600 space-y-1">
                          <div>
                            Branch: {snap.github.defaultBranch || 'main'} · Language: {snap.github.primaryLanguage || 'unknown'} · Tests: {snap.github.hasTests ? 'Yes' : 'No'} · Commits: {snap.github.commitCount ?? 'N/A'}
                          </div>
                          <div>Inspected files: {snap.github.sourceFiles.map((f) => f.path).join(', ') || 'None'}</div>
                        </div>
                      ) : (
                        <p className="text-[11px] text-amber-800">{snap.github.unavailableReason}</p>
                      )}
                    </div>
                  )}

                  {snap.demo && (
                    <div className="rounded-xl border border-slate-200 p-3 text-xs space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-900">Live Demo Validation</span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                          {snap.demo.status}{snap.demo.httpStatus ? ` (HTTP ${snap.demo.httpStatus})` : ''}
                        </span>
                      </div>
                      {snap.demo.title && (
                        <div className="text-[11px] text-slate-700">Title: {snap.demo.title}</div>
                      )}
                      {snap.demo.matchesProject === false && (
                        <div className="text-[11px] font-semibold text-amber-700">
                          Warning: Live demo content may not match the submitted task topic.
                        </div>
                      )}
                      {snap.demo.unavailableReason && (
                        <p className="text-[11px] text-slate-600">{snap.demo.unavailableReason}</p>
                      )}
                    </div>
                  )}

                  {snap.documentationSummary && (
                    <div className="rounded-xl border border-slate-200 p-3 text-[11px] text-slate-700 flex flex-wrap gap-3">
                      <span>README: <strong>{snap.documentationSummary.hasReadme ? 'Present' : 'Missing'}</strong></span>
                      <span>Report/Drive Link: <strong>{snap.documentationSummary.hasDriveOrReportUrl ? 'Provided' : 'None'}</strong></span>
                      <span>Notes Length: <strong>{snap.documentationSummary.notesLength} chars</strong></span>
                    </div>
                  )}
                </div>
              );
            })()}

            <div className="space-y-2 border-t border-[#E0DFDC] pt-4">
              <div className="text-xs font-extrabold text-[#191919]">Criterion-Wise Evaluation</div>
              {loadingInspect ? (
                <p className="text-xs text-slate-500">Loading evaluation details...</p>
              ) : !inspectedResult ? (
                <p className="text-xs text-slate-500">No completed evaluation record found yet.</p>
              ) : (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    <span className="font-extrabold text-[#0A66C2]">
                      Score: {inspectedResult.totalScore} / {inspectedResult.maxTotalMarks}
                    </span>
                    <span>Status: <strong>{inspectedResult.status}</strong></span>
                    <span>Confidence: <strong>{Math.round(inspectedResult.confidence * 100)}%</strong></span>
                    <span>Evaluator: <strong>{inspectedResult.evaluatorType}</strong></span>
                  </div>
                  {inspectedResult.criterionScores.map((c) => (
                    <div key={c.criterionId} className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-[11px] space-y-0.5">
                      <div className="flex items-center justify-between font-bold text-slate-900">
                        <span>{c.name}</span>
                        <span>{c.awardedMarks} / {c.maxMarks} ({c.evidenceStatus})</span>
                      </div>
                      <p className="text-slate-600">{c.explanation}</p>
                    </div>
                  ))}
                  {Array.isArray(inspectedResult.missingRequirements) && inspectedResult.missingRequirements.length > 0 && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-900">
                      <strong>Missing Requirements:</strong> {inspectedResult.missingRequirements.join('; ')}
                    </div>
                  )}
                  {Array.isArray(inspectedResult.potentialInconsistencies) && inspectedResult.potentialInconsistencies.length > 0 && (
                    <div className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-[11px] text-rose-900">
                      <strong>Potential Inconsistencies:</strong> {inspectedResult.potentialInconsistencies.join('; ')}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
