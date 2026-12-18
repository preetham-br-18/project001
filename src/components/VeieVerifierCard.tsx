import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  XCircle,
  ShieldCheck,
  GitCommit,
  KeyRound,
  RefreshCw,
  FileCode2,
  AlertTriangle,
} from 'lucide-react';
import type {
  CryptographicEvidenceLeaf,
  IndependentVerificationReport,
  RubricEvidenceMapping,
} from '../veie/types';
import { auth } from '../firebase/firebase';
import { useAuth } from '../contexts/AuthContext';

interface VeiePublicBundleSummary {
  totalTests: number;
  executedTests: number;
  reusedTests: number;
  passedTests: number;
  hiddenTestsTotal: number;
  hiddenTestsPassed: number;
  evidenceLeaves: CryptographicEvidenceLeaf[];
  requirementMappings: RubricEvidenceMapping[];
}

export const VeieVerifierCard: React.FC<{ initialCredentialId?: string }> = ({
  initialCredentialId = '',
}) => {
  const { isAdmin } = useAuth();
  const [credentialId, setCredentialId] = useState(initialCredentialId);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<IndependentVerificationReport | null>(null);
  const [summary, setSummary] = useState<VeiePublicBundleSummary | null>(null);
  const [rerunning, setRerunning] = useState(false);
  const [rerunResult, setRerunResult] = useState<any>(null);

  const verifyCredential = async (targetId: string) => {
    const clean = targetId.trim();
    if (!clean) {
      setError('Enter a VEIE Credential ID (e.g. VI-VEIE-2026-XXXXXXXX) to verify.');
      return;
    }
    setLoading(true);
    setError(null);
    setRerunResult(null);
    try {
      const resp = await fetch(`/api/veie/verify/${encodeURIComponent(clean)}`);
      const data = await resp.json().catch(() => ({}));
      if (data?.report) {
        setReport(data.report);
        setSummary(data.publicBundleSummary || null);
      } else {
        setReport(null);
        setSummary(null);
        setError(data?.error || 'VEIE credential record not found.');
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to verify cryptographic evidence.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialCredentialId && initialCredentialId.trim()) {
      setCredentialId(initialCredentialId.trim());
      verifyCredential(initialCredentialId.trim());
    }
  }, [initialCredentialId]);

  const handleControlledRerun = async () => {
    if (!report?.credentialId || !isAdmin) return;
    setRerunning(true);
    setError(null);
    try {
      const token = await auth?.currentUser?.getIdToken();
      const resp = await fetch(
        `/api/veie/verify/${encodeURIComponent(report.credentialId)}/rerun`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
        }
      );
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setError(data?.error || 'Controlled sandbox rerun failed.');
      } else {
        setRerunResult(data.rerunReport);
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to invoke isolated sandbox rerun.');
    } finally {
      setRerunning(false);
    }
  };

  const checkRows: Array<{ label: string; ok: boolean }> = report
    ? [
        { label: 'Credential Record Found', ok: report.checks.credentialFound },
        { label: 'Not Revoked', ok: report.checks.notRevoked },
        { label: 'Ed25519 Signature Valid', ok: report.checks.ed25519SignatureValid },
        { label: 'Signing Key Trusted (Active / Rotated)', ok: report.checks.signingKeyTrusted },
        { label: 'RFC-6962 Merkle Root Recomputed Match', ok: report.checks.merkleRootValid },
        { label: 'All Leaf Inclusion Proofs Valid', ok: report.checks.allInclusionProofsValid },
        { label: 'Immutable Commit SHA Bound', ok: report.checks.commitShaImmutableFormat },
        {
          label: 'Execution-Constrained Score Consistent',
          ok: report.checks.executionVerifiedScoreConsistent,
        },
      ]
    : [];

  return (
    <div className="vi-card rounded-2xl p-6 sm:p-8 space-y-5 border border-slate-200/80">
      <div className="flex items-start gap-3">
        <div className="w-11 h-11 rounded-xl bg-emerald-50 border border-emerald-200/70 text-[#057642] flex items-center justify-center shrink-0">
          <ShieldCheck className="w-6 h-6" />
        </div>
        <div>
          <h2 className="text-lg font-extrabold text-slate-900 tracking-tight">
            Cryptographic Evidence &amp; VEIE Credential Verifier
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Verify Ed25519 signatures, Merkle inclusion proofs, pinned commit SHA bindings, and
            execution-constrained scores (zero student PII disclosed).
          </p>
        </div>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          verifyCredential(credentialId);
        }}
        className="flex flex-col sm:flex-row gap-2.5"
      >
        <input
          type="text"
          value={credentialId}
          onChange={(e) => setCredentialId(e.target.value)}
          placeholder="Enter VEIE Credential ID (e.g. VI-VEIE-2026-A1B2C3D4)"
          aria-label="VEIE Credential ID"
          className="flex-1 px-4 py-2.5 rounded-full border border-slate-200 text-sm font-mono focus:border-[#057642]"
        />
        <button
          type="submit"
          disabled={loading}
          className="px-6 py-2.5 rounded-full bg-[#057642] hover:bg-[#045c33] text-white text-sm font-semibold transition-colors cursor-pointer disabled:opacity-60"
        >
          {loading ? 'Verifying Proofs...' : 'Verify Evidence'}
        </button>
      </form>

      {error && (
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
          <span>{error}</span>
        </div>
      )}

      {report && (
        <div className="space-y-4 text-xs">
          <div
            className={`p-5 rounded-2xl border space-y-4 ${
              report.overallValid
                ? 'bg-emerald-50/70 border-emerald-200'
                : 'bg-red-50/80 border-red-200'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                {report.overallValid ? (
                  <CheckCircle2 className="w-5 h-5 text-[#057642]" />
                ) : (
                  <XCircle className="w-5 h-5 text-red-600" />
                )}
                <div>
                  <p className="font-extrabold text-sm text-slate-900">
                    {report.overallValid
                      ? 'Cryptographically Verified Execution Credential'
                      : 'Verification Failed or Credential Invalidated'}
                  </p>
                  <p className="text-[11px] text-slate-600 font-mono">
                    {report.credentialId} · Checked {new Date(report.verifiedAt).toLocaleString()}
                  </p>
                </div>
              </div>
              <span
                className={`px-3 py-1 rounded-full font-bold uppercase text-[11px] ${
                  report.overallValid ? 'bg-emerald-600 text-white' : 'bg-red-600 text-white'
                }`}
              >
                {report.overallValid ? 'CRYPTO VALID' : 'INVALID / REVOKED'}
              </span>
            </div>

            {report.failureReasons.length > 0 && (
              <div className="p-3 rounded-xl bg-white border border-red-200 text-red-700 space-y-1">
                {report.failureReasons.map((reason, idx) => (
                  <p key={idx}>• {reason}</p>
                ))}
              </div>
            )}

            {report.credentialSummary && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-2 border-t border-slate-200/70">
                <div>
                  <p className="text-[10px] uppercase font-semibold text-slate-500">
                    Recipient / Opaque ID
                  </p>
                  <p className="font-bold text-slate-900 mt-0.5">
                    {report.credentialSummary.studentName}{' '}
                    <span className="font-mono text-[11px] text-slate-500">
                      ({report.credentialSummary.studentIdentifier})
                    </span>
                  </p>
                </div>
                <div>
                  <p className="text-[10px] uppercase font-semibold text-slate-500">
                    Domain &amp; Rubric
                  </p>
                  <p className="font-semibold text-slate-900 mt-0.5">
                    {report.credentialSummary.domainName} ({report.credentialSummary.rubricVersion})
                  </p>
                </div>
                <div>
                  <p className="text-[10px] uppercase font-semibold text-slate-500">
                    Execution-Verified Score
                  </p>
                  <p className="font-extrabold text-[#057642] mt-0.5 tabular-nums">
                    {report.credentialSummary.verifiedExecutionScore} /{' '}
                    {report.credentialSummary.maxExecutionScore}
                  </p>
                </div>
                <div className="sm:col-span-2">
                  <p className="text-[10px] uppercase font-semibold text-slate-500 flex items-center gap-1">
                    <GitCommit className="w-3 h-3" /> Pinned Immutable Commit SHA
                  </p>
                  <p className="font-mono text-[11px] text-slate-900 break-all mt-0.5">
                    {report.credentialSummary.commitSha}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] uppercase font-semibold text-slate-500">Issued At</p>
                  <p className="text-slate-800 mt-0.5">
                    {new Date(report.credentialSummary.issuedAt).toLocaleString()}
                  </p>
                </div>
                <div className="sm:col-span-3">
                  <p className="text-[10px] uppercase font-semibold text-slate-500 flex items-center gap-1">
                    <KeyRound className="w-3 h-3" /> RFC-6962 Merkle Root &amp; Signing Key
                  </p>
                  <p className="font-mono text-[11px] text-slate-800 break-all mt-0.5">
                    {report.credentialSummary.merkleRoot}{' '}
                    {report.signingKeyInfo ? `· Key ${report.signingKeyInfo.keyId} (${report.signingKeyInfo.status})` : ''}
                  </p>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-slate-200/70">
              {checkRows.map((c) => (
                <div
                  key={c.label}
                  className="flex items-center justify-between px-3 py-2 rounded-xl bg-white/90 border border-slate-200/70"
                >
                  <span className="font-medium text-slate-800">{c.label}</span>
                  {c.ok ? (
                    <span className="text-[#057642] font-bold flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" /> PASS
                    </span>
                  ) : (
                    <span className="text-red-600 font-bold flex items-center gap-1">
                      <XCircle className="w-3.5 h-3.5" /> FAIL
                    </span>
                  )}
                </div>
              ))}
            </div>

            {isAdmin && report.credentialSummary && (
              <div className="pt-2 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-slate-500">
                  Admin Verifier Tool: Dispatch an isolated sandbox rerun for public test outputs.
                </span>
                <button
                  type="button"
                  onClick={handleControlledRerun}
                  disabled={rerunning}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${rerunning ? 'animate-spin' : ''}`} />
                  {rerunning ? 'Running Isolated Sandbox...' : 'Controlled Sandbox Rerun'}
                </button>
              </div>
            )}

            {rerunResult && (
              <div className="p-3.5 rounded-xl bg-white border border-slate-200 space-y-2">
                <p className="font-bold text-slate-900">
                  Controlled Rerun Completed:{' '}
                  {rerunResult.allMatchedOriginalDigests
                    ? '100% Output Digest Reproducibility Match'
                    : 'Output Divergence Detected'}
                </p>
                <div className="space-y-1">
                  {rerunResult.results?.map((item: any) => (
                    <div
                      key={item.testId}
                      className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono bg-slate-50 px-2.5 py-1.5 rounded-lg"
                    >
                      <span>{item.testId}</span>
                      <span>
                        {item.digestMatched ? 'DIGEST MATCH' : 'MISMATCH'} · {item.wallTimeMs}ms
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {summary && summary.evidenceLeaves.length > 0 && (
            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-bold text-slate-900 flex items-center gap-1.5">
                  <FileCode2 className="w-4 h-4 text-[#0A66C2]" />
                  Evidence Leaves &amp; Selective Reuse Ledger ({summary.passedTests}/{summary.totalTests} Passed)
                </p>
                <span className="text-[11px] text-slate-600">
                  Executed: {summary.executedTests} · Reused Verified: {summary.reusedTests} · Hidden
                  Passed: {summary.hiddenTestsPassed}/{summary.hiddenTestsTotal}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[11px] border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-1.5 pr-3">Test Case</th>
                      <th className="py-1.5 pr-3">Rubric</th>
                      <th className="py-1.5 pr-3">Mode</th>
                      <th className="py-1.5 pr-3">Proof</th>
                      <th className="py-1.5">Leaf SHA-256</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/60">
                    {report.leafProofResults.map((lr) => {
                      const leaf = summary.evidenceLeaves.find(
                        (l) => l.leafDigest === lr.leafDigest
                      );
                      return (
                        <tr key={lr.leafDigest}>
                          <td className="py-1.5 pr-3 font-mono font-semibold text-slate-800">
                            {lr.testId}
                          </td>
                          <td className="py-1.5 pr-3 text-slate-600">
                            {leaf?.rubricRequirementId || '-'}
                          </td>
                          <td className="py-1.5 pr-3">
                            <span
                              className={`px-2 py-0.5 rounded-full font-semibold ${
                                lr.executionMode === 'reused_verified'
                                  ? 'bg-blue-100 text-blue-800'
                                  : 'bg-emerald-100 text-emerald-800'
                              }`}
                            >
                              {lr.executionMode}
                            </span>
                          </td>
                          <td className="py-1.5 pr-3 font-bold">
                            {lr.inclusionProofValid && lr.passed ? (
                              <span className="text-[#057642]">VERIFIED</span>
                            ) : (
                              <span className="text-red-600">FAILED</span>
                            )}
                          </td>
                          <td className="py-1.5 font-mono text-slate-500">
                            {lr.leafDigest.slice(0, 18)}...
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
