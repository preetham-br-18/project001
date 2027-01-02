import React from 'react';
import { ClipboardList } from 'lucide-react';
import type { RubricCriterion } from '../types';

interface Props {
  submissionId?: string;
  fallbackCriteria?: RubricCriterion[];
  fallbackFeedback?: string;
  fallbackScore?: number;
  maxMarks?: number;
  isPublished?: boolean;
}

/**
 * Renders a rubric marking breakdown ONLY from already-published evaluation records.
 * Never fetches automated AI evaluation endpoints.
 */
export const RubricEvaluationBreakdown: React.FC<Props> = ({
  fallbackCriteria,
  fallbackFeedback,
  fallbackScore,
  maxMarks = 100,
  isPublished = false,
}) => {
  if (!isPublished) return null;

  const criteria = Array.isArray(fallbackCriteria)
    ? fallbackCriteria.map((c, idx) => ({
        key: c.criterionId || `${idx}`,
        name: c.criterion,
        maxMarks: c.maxMarks,
        awardedMarks: c.awardedMarks ?? 0,
        explanation: c.feedback || 'Evaluated by reviewer.',
      }))
    : [];

  if (criteria.length === 0) return null;

  const maxTotal = criteria.reduce((sum, c) => sum + Number(c.maxMarks || 0), 0) || maxMarks;
  const totalMarks =
    typeof fallbackScore === 'number'
      ? Math.round((fallbackScore / 100) * maxTotal * 100) / 100
      : criteria.reduce((sum, c) => sum + Number(c.awardedMarks || 0), 0);

  return (
    <div className="rounded-xl border border-blue-200 bg-[#F5F9FF] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-extrabold text-slate-900">
          <ClipboardList className="w-4 h-4 text-[#0A66C2]" />
          <span>Evaluation Breakdown</span>
        </div>
        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-[#0A66C2] text-white tabular-nums">
          {totalMarks} / {maxTotal} Marks
        </span>
      </div>

      <div className="space-y-2">
        {criteria.map((c) => {
          const pct = c.maxMarks > 0 ? Math.min(100, Math.round((c.awardedMarks / c.maxMarks) * 100)) : 0;
          return (
            <div key={c.key} className="rounded-lg bg-white border border-blue-100 p-2.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-bold text-slate-900">{c.name}</span>
                <span className="font-extrabold text-[#0A66C2] shrink-0 tabular-nums">
                  {c.awardedMarks} / {c.maxMarks}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className="h-full bg-[#0A66C2] transition-all"
                  style={{ width: `${pct}%` }}
                />
              </div>
              <p className="text-[11px] text-slate-600 leading-relaxed">{c.explanation}</p>
            </div>
          );
        })}
      </div>

      {fallbackFeedback && (
        <div className="pt-1 border-t border-blue-100 text-[11px] text-slate-700 leading-relaxed">
          <span className="font-bold text-slate-900">Evaluator Feedback: </span>
          {fallbackFeedback}
        </div>
      )}
    </div>
  );
};
