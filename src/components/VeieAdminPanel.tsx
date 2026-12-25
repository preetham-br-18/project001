import React, { useCallback, useEffect, useState } from 'react';
import {
  ShieldCheck,
  KeyRound,
  Cpu,
  RefreshCw,
  GitCommit,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Play,
  Lock,
  Activity,
} from 'lucide-react';
import type {
  BenchmarkComparisonReport,
  EvidenceAuditTrailEntry,
  HiddenTestSeedCommitment,
  PublicKeyInfo,
  VeieEvidenceBundle,
  VeieSignedCredential,
} from '../veie/types';
import { auth } from '../firebase/firebase';

interface VeieOverviewResponse {
  schemaVersion: string;
  signatureVersion: string;
  sandboxHealth: {
    available: boolean;
    configured?: boolean;
    optional?: boolean;
    runnerUrl: string;
    environmentImage: string;
    environmentFingerprint: string;
    authRequired?: boolean;
    nonRoot?: boolean;
    networkPolicy?: string;
    reason?: string;
  };
  storageMode?: 'firestore-durable' | 'ephemeral-tmp' | 'local-disk' | 'memory-only';
  keyringMode?: 'env-key' | 'ephemeral-tmp' | 'local-file' | 'memory-only';
  durabilityWarnings?: string[];
  strictServerAssessments?: boolean;
  assessmentsCount?: number;
  publicKeys: PublicKeyInfo[];
  credentials: VeieSignedCredential[];
  bundles: VeieEvidenceBundle[];
  hiddenCommitments: HiddenTestSeedCommitment[];
  benchmarks: BenchmarkComparisonReport[];
  auditLogs: EvidenceAuditTrailEntry[];
}

export const VeieAdminPanel: React.FC = () => {
  const [overview, setOverview] = useState<VeieOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [runningBenchmark, setRunningBenchmark] = useState(false);
  const [rotatingKey, setRotatingKey] = useState(false);
  const [selectedBundleId, setSelectedBundleId] = useState<string | null>(null);

  const authHeaders = async () => {
    const token = await auth?.currentUser?.getIdToken();
    return {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
  };

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const headers = await authHeaders();
      const resp = await fetch('/api/veie/admin/overview', { headers });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setError(data?.error || 'Unable to load VEIE administration data.');
      } else {
        setOverview(data);
        if (!selectedBundleId && data?.bundles?.length > 0) {
          setSelectedBundleId(data.bundles[0].bundleId);
        }
      }
    } catch (err: any) {
      setError(err?.message || 'Network error while fetching VEIE telemetry.');
    } finally {
      setLoading(false);
    }
  }, [selectedBundleId]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const handleRunBenchmark = async () => {
    setRunningBenchmark(true);
    setError(null);
    setStatusMsg(null);
    try {
      const headers = await authHeaders();
      const resp = await fetch('/api/veie/admin/benchmarks/run', {
        method: 'POST',
        headers,
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setError(data?.error || 'Benchmark execution failed.');
      } else {
        setStatusMsg(
          `Completed paired A/B benchmark (${data.report.aggregateMetrics.overallInvalidationAccuracyPct}% invalidation accuracy, ${data.report.aggregateMetrics.tamperDetectionRatePct}% tamper detection).`
        );
        await loadOverview();
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to execute A/B benchmark.');
    } finally {
      setRunningBenchmark(false);
    }
  };

  const handleRotateKey = async () => {
    setRotatingKey(true);
    setError(null);
    setStatusMsg(null);
    try {
      const headers = await authHeaders();
      const resp = await fetch('/api/veie/admin/keys/rotate', {
        method: 'POST',
        headers,
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setError(data?.error || 'Key rotation failed.');
      } else {
        setStatusMsg(`Rotated Ed25519 signing key. Active keyId: ${data.activeKey.keyId}`);
        await loadOverview();
      }
    } catch (err: any) {
      setError(err?.message || 'Key rotation request failed.');
    } finally {
      setRotatingKey(false);
    }
  };

  const handleRevokeKey = async (keyId: string) => {
    setError(null);
    setStatusMsg(null);
    try {
      const headers = await authHeaders();
      const resp = await fetch(`/api/veie/admin/keys/${encodeURIComponent(keyId)}/revoke`, {
        method: 'POST',
        headers,
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setError(data?.error || 'Failed to revoke key.');
      } else {
        setStatusMsg(`Revoked signing key ${keyId} and issued replacement active key.`);
        await loadOverview();
      }
    } catch (err: any) {
      setError(err?.message || 'Key revocation request failed.');
    }
  };

  const handleRevokeCredential = async (credentialId: string) => {
    setError(null);
    setStatusMsg(null);
    try {
      const headers = await authHeaders();
      const resp = await fetch(
        `/api/veie/admin/credentials/${encodeURIComponent(credentialId)}/revoke`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            reason: 'Revoked via VEIE Admin Integrity Console',
          }),
        }
      );
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setError(data?.error || 'Credential revocation failed.');
      } else {
        setStatusMsg(`Revoked credential ${credentialId}.`);
        await loadOverview();
      }
    } catch (err: any) {
      setError(err?.message || 'Credential revocation request failed.');
    }
  };

  const selectedBundle =
    overview?.bundles.find((b) => b.bundleId === selectedBundleId) || overview?.bundles[0];
  const latestBenchmark = overview?.benchmarks[0];

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-2xl border border-[#E0DFDC] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 text-[#057642] flex items-center justify-center">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-bold text-slate-900 text-base">
                VirIntern Evidence Integrity Engine (VEIE) R&amp;D Console
              </h2>
              <p className="text-xs text-slate-500">
                Inspect pinned Git commits, isolated sandbox execution, selective dependency graphs,
                RFC-6962 Merkle proofs, Ed25519 keys, and A/B benchmarks.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={loadOverview}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={handleRunBenchmark}
              disabled={runningBenchmark || !overview?.sandboxHealth.available}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#0A66C2] hover:bg-[#004182] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              {runningBenchmark ? 'Running A/B Benchmark...' : 'Run A/B Resubmission Benchmark'}
            </button>
          </div>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {statusMsg && (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{statusMsg}</span>
          </div>
        )}

        {overview?.durabilityWarnings && overview.durabilityWarnings.length > 0 && (
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
            {overview.durabilityWarnings.map((w, idx) => (
              <div key={idx} className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>{w}</span>
              </div>
            ))}
          </div>
        )}

        {overview && (
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
              <p className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                <Cpu className="w-3.5 h-3.5" /> Isolated Sandbox Worker
              </p>
              <p
                className={`font-bold mt-1 ${
                  overview.sandboxHealth.available
                    ? 'text-[#057642]'
                    : overview.sandboxHealth.configured === false
                    ? 'text-slate-600'
                    : 'text-amber-700'
                }`}
              >
                {overview.sandboxHealth.available
                  ? 'REACHABLE (ISOLATED)'
                  : overview.sandboxHealth.configured === false
                  ? 'OPTIONAL (NOT CONFIGURED)'
                  : 'OFFLINE / UNREACHABLE'}
              </p>
              <p className="text-[10px] font-mono text-slate-500 truncate mt-0.5">
                {overview.sandboxHealth.configured === false
                  ? 'Core VirIntern features run without this'
                  : overview.sandboxHealth.environmentImage}
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
              <p className="text-[11px] font-semibold text-slate-500">Signed Evidence Bundles</p>
              <p className="text-xl font-extrabold text-slate-900 mt-1 tabular-nums">
                {overview.bundles.length}
              </p>
              <p className="text-[10px] text-slate-500">
                Schema v{overview.schemaVersion} · {overview.signatureVersion}
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
              <p className="text-[11px] font-semibold text-slate-500">VEIE Credentials</p>
              <p className="text-xl font-extrabold text-slate-900 mt-1 tabular-nums">
                {overview.credentials.length}
              </p>
              <p className="text-[10px] text-slate-500">
                Hidden seed commitments: {overview.hiddenCommitments.length}
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
              <p className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                <KeyRound className="w-3.5 h-3.5" /> Active Ed25519 Keys
              </p>
              <p className="text-xl font-extrabold text-slate-900 mt-1 tabular-nums">
                {overview.publicKeys.filter((k) => k.status === 'active').length} active /{' '}
                {overview.publicKeys.length} total
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Latest Resubmission Benchmark Comparison */}
      {latestBenchmark && (
        <div className="bg-white rounded-2xl border border-[#E0DFDC] p-5 space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                <Activity className="w-4 h-4 text-[#0A66C2]" />
                Latest Paired A/B Resubmission Benchmark ({latestBenchmark.benchmarkId})
              </h3>
              <p className="text-[11px] text-slate-500">
                Executed {new Date(latestBenchmark.executedAt).toLocaleString()} · Invalidation Accuracy:{' '}
                <strong className="text-[#057642]">
                  {latestBenchmark.aggregateMetrics.overallInvalidationAccuracyPct}%
                </strong>{' '}
                · False Reuse:{' '}
                <strong>{latestBenchmark.aggregateMetrics.overallFalseReuseRatePct}%</strong> · Tamper
                Detection:{' '}
                <strong className="text-[#057642]">
                  {latestBenchmark.aggregateMetrics.tamperDetectionRatePct}%
                </strong>
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[11px]">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3">Resubmission Scenario</th>
                  <th className="py-2 pr-3">Full Exec (Tests / ms / CPU µs)</th>
                  <th className="py-2 pr-3">Selective Exec (Exec / Reused / ms / CPU µs)</th>
                  <th className="py-2 pr-3">Speedup</th>
                  <th className="py-2">Accuracy / False Reuse</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {latestBenchmark.trials.map((t) => (
                  <tr key={t.scenario}>
                    <td className="py-2 pr-3 font-semibold text-slate-900">{t.scenario}</td>
                    <td className="py-2 pr-3 font-mono text-slate-700">
                      {t.fullMode.executedTests}/{t.fullMode.totalTests} · {t.fullMode.totalWallTimeMs}ms ·{' '}
                      {t.fullMode.totalCpuMicros.toLocaleString()}µs
                    </td>
                    <td className="py-2 pr-3 font-mono text-slate-800">
                      {t.selectiveMode.executedTests} exec / {t.selectiveMode.reusedTests} reused ·{' '}
                      {t.selectiveMode.totalWallTimeMs}ms ·{' '}
                      {t.selectiveMode.totalCpuMicros.toLocaleString()}µs
                    </td>
                    <td className="py-2 pr-3 font-bold text-[#0A66C2]">
                      {t.selectiveMode.speedupPercent}%
                    </td>
                    <td className="py-2 font-bold text-[#057642]">
                      {t.selectiveMode.invalidationAccuracyPct}% · {t.selectiveMode.falseReuseRatePct}% false reuse
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2">
            {latestBenchmark.tamperExperiments.map((exp) => (
              <div
                key={exp.attackName}
                className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 flex items-start gap-2"
              >
                {exp.detected ? (
                  <CheckCircle2 className="w-4 h-4 text-[#057642] shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                )}
                <div>
                  <p className="font-bold text-slate-900">{exp.attackName}</p>
                  <p className="text-[11px] text-slate-600">{exp.detectedBy}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Keyring & Public Keys (Private Keys strictly server-side) */}
      {overview && (
        <div className="bg-white rounded-2xl border border-[#E0DFDC] p-5 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
              <Lock className="w-4 h-4 text-[#0A66C2]" /> Ed25519 Signing Keyring (Public Keys Only)
            </h3>
            <button
              type="button"
              onClick={handleRotateKey}
              disabled={rotatingKey}
              className="px-3.5 py-1.5 rounded-full bg-slate-900 hover:bg-slate-800 text-white font-semibold cursor-pointer disabled:opacity-50"
            >
              {rotatingKey ? 'Rotating...' : 'Rotate Active Key'}
            </button>
          </div>
          <div className="divide-y divide-slate-100">
            {overview.publicKeys.map((k) => (
              <div key={k.keyId} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-mono font-bold text-slate-900">{k.keyId}</span>
                  <span className="ml-2 text-slate-500">
                    {k.algorithm} · {k.signatureVersion}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`px-2.5 py-0.5 rounded-full font-bold uppercase text-[10px] ${
                      k.status === 'active'
                        ? 'bg-emerald-100 text-emerald-800'
                        : k.status === 'rotated'
                        ? 'bg-blue-100 text-blue-800'
                        : 'bg-red-100 text-red-700'
                    }`}
                  >
                    {k.status}
                  </span>
                  {k.status !== 'revoked' && (
                    <button
                      type="button"
                      onClick={() => handleRevokeKey(k.keyId)}
                      className="px-2.5 py-1 rounded-full border border-red-200 text-red-700 hover:bg-red-50 font-semibold cursor-pointer"
                    >
                      Revoke Key
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Credentials & Evidence Bundles Inspector */}
      {overview && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 text-xs">
          <div className="bg-white rounded-2xl border border-[#E0DFDC] p-5 space-y-3">
            <h3 className="font-bold text-slate-900 text-sm">Issued VEIE Credentials</h3>
            {overview.credentials.length === 0 ? (
              <p className="text-slate-500">No VEIE credentials issued yet.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {overview.credentials.map((cred) => (
                  <div key={cred.payload.credentialId} className="py-3 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-bold text-slate-900">
                        {cred.payload.credentialId}
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-full font-bold uppercase text-[10px] ${
                          cred.payload.status === 'valid'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-red-100 text-red-700'
                        }`}
                      >
                        {cred.payload.status}
                      </span>
                    </div>
                    <p className="text-slate-700">
                      {cred.payload.studentName} · Score:{' '}
                      <strong>
                        {cred.payload.verifiedExecutionScore}/{cred.payload.maxExecutionScore}
                      </strong>
                    </p>
                    <p className="font-mono text-[11px] text-slate-500 flex items-center gap-1 break-all">
                      <GitCommit className="w-3 h-3 shrink-0" /> {cred.payload.commitSha}
                    </p>
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setSelectedBundleId(cred.payload.bundleId)}
                        className="px-3 py-1 rounded-full bg-slate-100 hover:bg-slate-200 font-semibold text-slate-800 cursor-pointer"
                      >
                        Inspect Bundle
                      </button>
                      {cred.payload.status === 'valid' && (
                        <button
                          type="button"
                          onClick={() => handleRevokeCredential(cred.payload.credentialId)}
                          className="px-3 py-1 rounded-full border border-red-200 text-red-700 hover:bg-red-50 font-semibold cursor-pointer"
                        >
                          Revoke
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white rounded-2xl border border-[#E0DFDC] p-5 space-y-3">
            <h3 className="font-bold text-slate-900 text-sm">
              Selected Evidence Bundle &amp; Audit Ledger
            </h3>
            {selectedBundle ? (
              <div className="space-y-3">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 font-mono text-[11px] space-y-1">
                  <p>
                    <strong>Bundle:</strong> {selectedBundle.bundleId}
                  </p>
                  <p>
                    <strong>Graph Digest:</strong> {selectedBundle.dependencyGraphDigest.slice(0, 24)}...
                  </p>
                  <p>
                    <strong>Merkle Root:</strong> {selectedBundle.merkleRoot.slice(0, 24)}...
                  </p>
                  <p>
                    <strong>Plan:</strong> Executed {selectedBundle.selectivePlan.testsToExecute.length} ·
                    Reused {selectedBundle.selectivePlan.testsEligibleForReuse.length}
                  </p>
                </div>
                <div className="space-y-1.5">
                  {selectedBundle.evaluation.requirementMappings.map((m) => (
                    <div
                      key={m.requirementId}
                      className="p-2.5 rounded-xl border border-slate-200 flex items-center justify-between gap-2"
                    >
                      <div>
                        <p className="font-bold text-slate-900">{m.title}</p>
                        <p className="text-[11px] text-slate-500">{m.rationale}</p>
                      </div>
                      <span className="font-mono font-bold text-[#057642] shrink-0">
                        {m.awardedExecutionScore}/{m.maxPoints}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <p className="text-slate-500">Select an issued bundle or run an assessment to inspect leaves.</p>
            )}

            {overview.auditLogs.length > 0 && (
              <div className="pt-2 border-t border-slate-200 space-y-1.5 max-h-56 overflow-y-auto">
                <p className="font-bold text-slate-800">Recent VEIE Audit Events</p>
                {overview.auditLogs.slice(0, 12).map((evt) => (
                  <div key={evt.eventId} className="text-[11px] text-slate-600">
                    <span className="font-mono font-bold text-slate-800">{evt.action}</span> —{' '}
                    {evt.details}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
