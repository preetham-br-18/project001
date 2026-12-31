import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, ClipboardList, Sparkles } from 'lucide-react';
import type { StandardEvaluationResult } from '../types/aiEvaluation';
import type { RubricCriterion } from '../types';
import { aiEvaluationService } from '../services/aiEvaluationService';

interface Props {
  submissionId?: string;
  fallbackCriteria?: RubricCriterion[];
  fallbackFeedback?: string;
  fallbackScore?: number;
}

export const RubricEvaluationBreakdown: React.FC<Props> = ({
  submissionId,
  fallbackCriteria,
  fallbackFeedback,
  fallbackScore,
}) => {
  const [result, setResult] = useState<StandardEvaluationResult | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let active = true;
    if (!submissionId) {
      setResult(null);
      return;
    }
    setLoading(true);
    aiEvaluationService
      .fetchSubmissionEvaluation(submissionId)
      .then((res) => {
        if (active && res?.result) {
          setResult(res.result);
        } else if (active) {
          setResult(null);
        }
      })
      .catch(() => {
        if (active) setResult(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [submissionId]);

  const hasFallback = Array.isArray(fallbackCriteria) && fallbackCriteria.length > 0;
  if (!result && !hasFallback && !loading) return null;
  if (loading && !hasFallback) {
    return (
      <div className="rounded-xl border border-blue-100 bg-[#F5F9FF] p-3 text-[11px] text-slate-500">
        Loading parameter-wise rubric feedback...
      </div>
    );
  }

  const criteria = result
    ? result.criterionScores.map((c) => ({
        key: c.criterionId,
        name: c.name,
        maxMarks: c.maxMarks,
        awardedMarks: c.awardedMarks,
        explanation: c.explanation,
        requiresManualReview: c.requiresManualReview,
        evidenceStatus: c.evidenceStatus,
      }))
    : (fallbackCriteria || []).map((c, idx) => ({
        key: c.criterionId || `${idx}`,
        name: c.criterion,
        maxMarks: c.maxMarks,
        awardedMarks: c.awardedMarks ?? 0,
        explanation: c.feedback || 'Evaluated by reviewer.',
        requiresManualReview: Boolean(c.requiresManualReview),
        evidenceStatus: c.evidenceStatus || 'verified',
      }));

  const maxTotal =
    result?.maxTotalMarks ??
    criteria.reduce((sum, c) => sum + Number(c.maxMarks || 0), 0);
  const totalMarks =
    result?.totalScore ??
    (typeof fallbackScore === 'number'
      ? Math.round((fallbackScore / 100) * maxTotal * 100) / 100
      : criteria.reduce((sum, c) => sum + Number(c.awardedMarks || 0), 0));

  return (
    <div className="rounded-xl border border-blue-200 bg-[#F5F9FF] p-4 space-y-3">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-extrabold text-slate-900">
          <ClipboardList className="w-4 h-4 text-[#0A66C2]" />
          <span>Rubric Marking Breakdown</span>
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          {result?.difficulty && (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white border border-blue-200 text-[#0A66C2]">
              {result.difficulty}
            </span>
          )}
          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-[#0A66C2] text-white">
            {totalMarks} / {maxTotal} Marks
          </span>
        </div>
      </div>

      {result && (
        <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-600">
          <span>Rubric: {result.rubricVersion}</span>
          <span>· Version: {result.evaluationVersion}</span>
          {result.requiresManualReview && (
            <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold inline-flex items-center gap-1">
              <AlertTriangle className="w-3 h-3" />
              Pending manual verification on {result.unverifiableCriteriaCount} criterion(ia)
            </span>
          )}
        </div>
      )}

      {/* Parameter-wise marks */}
      <div className="space-y-2">
        {criteria.map((c) => {
          const pct = c.maxMarks > 0 ? Math.min(100, Math.round((c.awardedMarks / c.maxMarks) * 100)) : 0;
          return (
            <div key={c.key} className="rounded-lg bg-white border border-blue-100 p-2.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-bold text-slate-900 flex items-center gap-1.5">
                  {c.name}
                  {c.requiresManualReview && (
                    <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                      Manual Review
                    </span>
                  )}
                </span>
                <span className="font-extrabold text-[#0A66C2] shrink-0">
                  {c.awardedMarks} / {c.maxMarks}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className={`h-full transition-all ${
                    c.requiresManualReview ? 'bg-amber-400' : 'bg-[#0A66C2]'
                  }`}
                  style={{ width: `${pct}%` }}
                />
              </div>
              <p className="text-[11px] text-slate-600 leading-relaxed">{c.explanation}</p>
            </div>
          );
        })}
      </div>

      {/* Strengths & Improvement Areas */}
      {result && (result.strengths.length > 0 || result.improvementAreas.length > 0) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
          {result.strengths.length > 0 && (
            <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-2.5 space-y-1">
              <div className="text-[10px] font-extrabold text-emerald-800 flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Strengths
              </div>
              <ul className="space-y-0.5 text-[11px] text-emerald-900 list-disc list-inside">
                {result.strengths.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            </div>
          )}
          {result.improvementAreas.length > 0 && (
            <div className="rounded-lg bg-amber-50 border border-amber-200 p-2.5 space-y-1">
              <div className="text-[10px] font-extrabold text-amber-800 flex items-center gap-1">
                <Sparkles className="w-3.5 h-3.5" />
                Areas for Improvement
              </div>
              <ul className="space-y-0.5 text-[11px] text-amber-900 list-disc list-inside">
                {result.improvementAreas.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* Detailed Feedback */}
      {(result?.detailedFeedback || fallbackFeedback) && (
        <div className="pt-1 border-t border-blue-100 text-[11px] text-slate-700 leading-relaxed">
          <span className="font-bold text-slate-900">Detailed Feedback: </span>
          {result?.detailedFeedback || fallbackFeedback}
        </div>
      )}
    </div>
  );
};
