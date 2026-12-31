import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ClipboardCheck,
  History,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
} from 'lucide-react';
import type {
  AiEvaluationRevision,
  ConfigurableRubric,
  RubricCriterionDefinition,
  RubricDifficultyLevel,
  StandardEvaluationResult,
} from '../types/aiEvaluation';
import { RUBRIC_DIFFICULTY_LEVELS } from '../types/aiEvaluation';
import { aiEvaluationService } from '../services/aiEvaluationService';

export const AdminRubricManager: React.FC = () => {
  const [tab, setTab] = useState<'rubrics' | 'reviews'>('rubrics');
  const [rubrics, setRubrics] = useState<ConfigurableRubric[]>([]);
  const [evaluations, setEvaluations] = useState<StandardEvaluationResult[]>([]);
  const [selectedRubricId, setSelectedRubricId] = useState<string>('default_programming');
  const [draft, setDraft] = useState<ConfigurableRubric | null>(null);
  const [newTaskId, setNewTaskId] = useState('');
  const [newTaskTrack, setNewTaskTrack] = useState<'programming' | 'written'>('programming');

  const [reviewTarget, setReviewTarget] = useState<StandardEvaluationResult | null>(null);
  const [reviewDraftScores, setReviewDraftScores] = useState<
    Record<string, { awardedMarks: number; explanation: string }>
  >({});
  const [reviewReason, setReviewReason] = useState('');
  const [reviewFeedback, setReviewFeedback] = useState('');
  const [syncLeaderboard, setSyncLeaderboard] = useState(true);
  const [revisions, setRevisions] = useState<AiEvaluationRevision[]>([]);
  const [showRevisionsFor, setShowRevisionsFor] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [rRes, eRes] = await Promise.all([
        aiEvaluationService.listRubrics(),
        aiEvaluationService.listEvaluations(),
      ]);
      setRubrics(rRes.rubrics);
      setEvaluations(eRes.evaluations);
      const picked =
        rRes.rubrics.find((r) => r.rubricId === selectedRubricId) || rRes.rubrics[0] || null;
      if (picked) {
        setSelectedRubricId(picked.rubricId);
        setDraft(JSON.parse(JSON.stringify(picked)));
      }
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Unable to load rubrics and evaluations.' });
    } finally {
      setLoading(false);
    }
  }, [selectedRubricId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const selectRubric = (r: ConfigurableRubric) => {
    setSelectedRubricId(r.rubricId);
    setDraft(JSON.parse(JSON.stringify(r)));
    setNotice(null);
  };

  const handleCreateAssignmentOverride = () => {
    const cleanTaskId = newTaskId.trim().replace(/[^a-zA-Z0-9_-]/g, '');
    if (!cleanTaskId) {
      setNotice({ type: 'error', text: 'Enter a valid assignment Task ID first.' });
      return;
    }
    const base =
      rubrics.find(
        (r) =>
          r.rubricId === (newTaskTrack === 'programming' ? 'default_programming' : 'default_written')
      ) || rubrics[0];
    if (!base) return;
    const rubricId = `task_${cleanTaskId}`;
    const overrideDraft: ConfigurableRubric = {
      ...JSON.parse(JSON.stringify(base)),
      rubricId,
      scope: 'assignment',
      taskId: cleanTaskId,
      title: `Assignment Rubric (${cleanTaskId})`,
      trackType: newTaskTrack,
      versionNumber: 1,
      rubricVersion: `${newTaskTrack === 'programming' ? 'prog' : 'written'}-rubric-v2.1.0`,
    };
    setSelectedRubricId(rubricId);
    setDraft(overrideDraft);
    setNewTaskId('');
    setNotice({
      type: 'success',
      text: `Editing new assignment override for task "${cleanTaskId}". Save to publish.`,
    });
  };

  const updateCriterion = (
    idx: number,
    patch: Partial<RubricCriterionDefinition>
  ) => {
    if (!draft) return;
    const next = [...draft.criteria];
    next[idx] = { ...next[idx], ...patch };
    setDraft({ ...draft, criteria: next });
  };

  const addCriterion = () => {
    if (!draft) return;
    setDraft({
      ...draft,
      criteria: [
        ...draft.criteria,
        {
          criterionId: `custom_${Date.now()}`,
          name: 'New Criterion',
          maxMarks: 5,
          weightPercent: 0,
          description: 'Describe what this criterion evaluates.',
          expectedEvidence: 'Describe the verifiable evidence expected.',
          scoringGuidelines: 'Full marks / partial marks / zero marks guidance.',
        },
      ],
    });
  };

  const removeCriterion = (idx: number) => {
    if (!draft || draft.criteria.length <= 1) return;
    setDraft({
      ...draft,
      criteria: draft.criteria.filter((_, i) => i !== idx),
    });
  };

  const handleSaveRubric = async () => {
    if (!draft) return;
    setSaving(true);
    setNotice(null);
    try {
      const res = await aiEvaluationService.saveRubric(draft.rubricId, {
        title: draft.title,
        taskId: draft.taskId,
        domainId: draft.domainId,
        trackType: draft.trackType,
        difficulty: draft.difficulty,
        passingScore: draft.passingScore,
        criteria: draft.criteria,
        question: draft.question,
        learningOutcomes: draft.learningOutcomes,
        referenceAnswer: draft.referenceAnswer,
      });
      setRubrics(res.rubrics);
      setDraft(JSON.parse(JSON.stringify(res.rubric)));
      setSelectedRubricId(res.rubric.rubricId);
      setNotice({
        type: 'success',
        text: `Saved "${res.rubric.title}" (${res.rubric.rubricVersion}, total=${res.rubric.totalMaxMarks} marks).`,
      });
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Failed to save rubric.' });
    } finally {
      setSaving(false);
    }
  };

  const handleResetDefault = async () => {
    if (!draft || draft.scope !== 'default') return;
    setSaving(true);
    setNotice(null);
    try {
      const res = await aiEvaluationService.resetDefaultRubric(
        draft.rubricId as 'default_programming' | 'default_written'
      );
      setRubrics(res.rubrics);
      setDraft(JSON.parse(JSON.stringify(res.rubric)));
      setNotice({ type: 'success', text: `Reset ${draft.rubricId} to VirIntern 100-mark default.` });
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Failed to reset default rubric.' });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteOverride = async () => {
    if (!draft || draft.scope === 'default') return;
    setSaving(true);
    setNotice(null);
    try {
      const res = await aiEvaluationService.deleteRubric(draft.rubricId);
      setRubrics(res.rubrics);
      const next = res.rubrics[0] || null;
      if (next) {
        setSelectedRubricId(next.rubricId);
        setDraft(JSON.parse(JSON.stringify(next)));
      }
      setNotice({ type: 'success', text: 'Deleted assignment override; task now inherits default rubric.' });
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Failed to delete override.' });
    } finally {
      setSaving(false);
    }
  };

  const openManualReview = (ev: StandardEvaluationResult) => {
    setReviewTarget(ev);
    const map: Record<string, { awardedMarks: number; explanation: string }> = {};
    for (const c of ev.criterionScores || []) {
      map[c.criterionId] = {
        awardedMarks: c.awardedMarks,
        explanation: c.explanation,
      };
    }
    setReviewDraftScores(map);
    setReviewReason('');
    setReviewFeedback(ev.detailedFeedback || '');
    setSyncLeaderboard(true);
    setNotice(null);
  };

  const openRevisionHistory = async (evaluationId: string) => {
    setShowRevisionsFor(evaluationId);
    try {
      const res = await aiEvaluationService.listRevisions(evaluationId);
      setRevisions(res.revisions);
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Unable to load revision history.' });
    }
  };

  const handleSubmitRevision = async () => {
    if (!reviewTarget) return;
    setSaving(true);
    setNotice(null);
    try {
      const payload = {
        reason: reviewReason.trim(),
        detailedFeedback: reviewFeedback.trim(),
        syncToLeaderboard: syncLeaderboard,
        criterionScores: reviewTarget.criterionScores.map((c) => ({
          criterionId: c.criterionId,
          awardedMarks: Number(reviewDraftScores[c.criterionId]?.awardedMarks ?? c.awardedMarks),
          explanation: String(reviewDraftScores[c.criterionId]?.explanation ?? c.explanation).trim(),
        })),
      };
      const res = await aiEvaluationService.reviseEvaluation(reviewTarget.evaluationId, payload);
      setEvaluations((prev) =>
        prev.map((e) => (e.evaluationId === res.evaluation.evaluationId ? res.evaluation : e))
      );
      setReviewTarget(null);
      setRevisions(res.revisions);
      setShowRevisionsFor(res.evaluation.evaluationId);
      setNotice({
        type: 'success',
        text: `Published audited revision ${res.evaluation.evaluationVersion} (${res.evaluation.totalScore}/${res.evaluation.maxTotalMarks}).`,
      });
    } catch (err: any) {
      setNotice({ type: 'error', text: err?.message || 'Revision failed.' });
    } finally {
      setSaving(false);
    }
  };

  const draftTotalMarks = draft
    ? Math.round(draft.criteria.reduce((sum, c) => sum + Number(c.maxMarks || 0), 0) * 100) / 100
    : 0;

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-2xl border border-[#E0DFDC] p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <ClipboardCheck className="w-5 h-5 text-[#0A66C2]" />
              <h2 className="text-lg font-extrabold text-[#191919]">
                Configurable Rubric Marking Engine
              </h2>
            </div>
            <p className="text-xs text-[#666666] mt-0.5">
              Define exact parameter-wise marking criteria, max marks, expected evidence, and difficulty levels.
              AI evaluates every criterion independently; all score edits create immutable audit revisions.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setTab('rubrics')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold ${
                tab === 'rubrics'
                  ? 'bg-[#0A66C2] text-white'
                  : 'bg-[#F3F2EF] text-[#555555] hover:bg-[#E6F0FA]'
              }`}
            >
              Marking Rubrics ({rubrics.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('reviews')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold ${
                tab === 'reviews'
                  ? 'bg-[#0A66C2] text-white'
                  : 'bg-[#F3F2EF] text-[#555555] hover:bg-[#E6F0FA]'
              }`}
            >
              Reviews & Audit ({evaluations.length})
            </button>
            <button
              type="button"
              onClick={loadData}
              className="p-2 rounded-xl border border-[#D4D2CD] text-[#666666] hover:bg-slate-50"
              title="Refresh"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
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

      {tab === 'rubrics' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          {/* Sidebar List */}
          <div className="xl:col-span-4 space-y-4">
            <div className="bg-white rounded-2xl border border-[#E0DFDC] p-4 space-y-2.5">
              <div className="text-xs font-extrabold text-[#191919]">Available Rubrics</div>
              {rubrics.map((r) => (
                <button
                  key={r.rubricId}
                  type="button"
                  onClick={() => selectRubric(r)}
                  className={`w-full text-left rounded-xl p-3 border transition ${
                    selectedRubricId === r.rubricId
                      ? 'bg-[#E6F0FA] border-[#0A66C2]'
                      : 'bg-white border-[#E0DFDC] hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[#191919] truncate">{r.title}</span>
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-white border border-[#D4D2CD]">
                      {r.totalMaxMarks}m
                    </span>
                  </div>
                  <div className="text-[10px] text-[#666666] mt-1 flex flex-wrap gap-1.5">
                    <span className="capitalize">{r.trackType}</span>
                    <span>· {r.difficulty}</span>
                    <span>· {r.scope === 'default' ? 'Default' : `Task: ${r.taskId}`}</span>
                    <span>· {r.rubricVersion}</span>
                  </div>
                </button>
              ))}
            </div>

            <div className="bg-white rounded-2xl border border-[#E0DFDC] p-4 space-y-2.5">
              <div className="text-xs font-extrabold text-[#191919]">Create Assignment Override</div>
              <input
                type="text"
                placeholder="Task ID (e.g. web-task-2)"
                value={newTaskId}
                onChange={(e) => setNewTaskId(e.target.value)}
                className="w-full rounded-lg border border-[#D4D2CD] px-3 py-1.5 text-xs"
              />
              <select
                value={newTaskTrack}
                onChange={(e) => setNewTaskTrack(e.target.value as 'programming' | 'written')}
                className="w-full rounded-lg border border-[#D4D2CD] px-3 py-1.5 text-xs bg-white"
              >
                <option value="programming">Based on Programming / GitHub (100m)</option>
                <option value="written">Based on Written Answers (100m)</option>
              </select>
              <button
                type="button"
                onClick={handleCreateAssignmentOverride}
                className="w-full px-3 py-2 rounded-xl bg-[#0A66C2] text-white text-xs font-bold hover:bg-[#004182] flex items-center justify-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                New Assignment Rubric
              </button>
            </div>
          </div>

          {/* Rubric Editor */}
          <div className="xl:col-span-8">
            {draft && (
              <div className="bg-white rounded-2xl border border-[#E0DFDC] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#E0DFDC]">
                  <div>
                    <div className="text-sm font-extrabold text-[#191919]">
                      Editing: {draft.rubricId}
                    </div>
                    <div className="text-[11px] text-[#666666]">
                      Version: {draft.rubricVersion} · Total Marks:{' '}
                      <strong className="text-[#0A66C2]">{draftTotalMarks}</strong> · Criteria:{' '}
                      {draft.criteria.length}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {draft.scope === 'default' ? (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={handleResetDefault}
                        className="px-3 py-1.5 rounded-xl border border-[#D4D2CD] text-xs font-bold text-[#555555] hover:bg-slate-50 flex items-center gap-1"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Reset 100m Default
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={handleDeleteOverride}
                        className="px-3 py-1.5 rounded-xl border border-red-200 text-xs font-bold text-red-700 hover:bg-red-50 flex items-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete Override
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={saving}
                      onClick={handleSaveRubric}
                      className="px-4 py-1.5 rounded-xl bg-[#0A66C2] text-white text-xs font-bold hover:bg-[#004182] flex items-center gap-1.5"
                    >
                      <Save className="w-3.5 h-3.5" />
                      {saving ? 'Saving...' : 'Save Rubric'}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="sm:col-span-2 text-[11px] font-bold text-[#555555] space-y-1">
                    Rubric Title
                    <input
                      type="text"
                      value={draft.title}
                      onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                      className="w-full rounded-lg border border-[#D4D2CD] px-3 py-1.5 text-xs font-normal"
                    />
                  </label>
                  <label className="text-[11px] font-bold text-[#555555] space-y-1">
                    Difficulty Level
                    <select
                      value={draft.difficulty}
                      onChange={(e) =>
                        setDraft({ ...draft, difficulty: e.target.value as RubricDifficultyLevel })
                      }
                      className="w-full rounded-lg border border-[#D4D2CD] px-3 py-1.5 text-xs bg-white font-normal"
                    >
                      {RUBRIC_DIFFICULTY_LEVELS.map((lvl) => (
                        <option key={lvl} value={lvl}>
                          {lvl}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="text-[11px] font-bold text-[#555555] space-y-1">
                    Passing Marks Threshold (of {draftTotalMarks})
                    <input
                      type="number"
                      min={1}
                      max={Math.max(1, draftTotalMarks)}
                      value={draft.passingScore}
                      onChange={(e) =>
                        setDraft({ ...draft, passingScore: Number(e.target.value || 0) })
                      }
                      className="w-full rounded-lg border border-[#D4D2CD] px-3 py-1.5 text-xs font-normal"
                    />
                  </label>
                  <label className="text-[11px] font-bold text-[#555555] space-y-1">
                    Evaluation Type
                    <select
                      value={draft.trackType}
                      disabled={draft.scope === 'default'}
                      onChange={(e) =>
                        setDraft({ ...draft, trackType: e.target.value as 'programming' | 'written' })
                      }
                      className="w-full rounded-lg border border-[#D4D2CD] px-3 py-1.5 text-xs bg-white font-normal disabled:bg-slate-100"
                    >
                      <option value="programming">Programming / GitHub Project</option>
                      <option value="written">Written Technical Answer</option>
                    </select>
                  </label>
                </div>

                {draft.trackType === 'written' && (
                  <div className="rounded-xl bg-[#F5F9FF] border border-[#DCE8F8] p-3.5 space-y-2.5">
                    <div className="text-[11px] font-bold text-[#0A66C2]">
                      Written Answer Evaluation Context (Optional)
                    </div>
                    <textarea
                      rows={2}
                      placeholder="Question / prompt..."
                      value={draft.question || ''}
                      onChange={(e) => setDraft({ ...draft, question: e.target.value })}
                      className="w-full rounded-lg border border-[#D4D2CD] px-3 py-1.5 text-xs bg-white"
                    />
                    <textarea
                      rows={2}
                      placeholder="Reference answer (AI accepts technically valid alternatives)..."
                      value={draft.referenceAnswer || ''}
                      onChange={(e) => setDraft({ ...draft, referenceAnswer: e.target.value })}
                      className="w-full rounded-lg border border-[#D4D2CD] px-3 py-1.5 text-xs bg-white"
                    />
                    <input
                      type="text"
                      placeholder="Learning outcomes (comma-separated)..."
                      value={(draft.learningOutcomes || []).join(', ')}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          learningOutcomes: e.target.value
                            .split(',')
                            .map((s) => s.trim())
                            .filter(Boolean),
                        })
                      }
                      className="w-full rounded-lg border border-[#D4D2CD] px-3 py-1.5 text-xs bg-white"
                    />
                  </div>
                )}

                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-extrabold text-[#191919]">
                      Criteria ({draft.criteria.length})
                    </div>
                    <button
                      type="button"
                      onClick={addCriterion}
                      className="px-2.5 py-1 rounded-lg bg-[#E6F0FA] text-[#0A66C2] text-[11px] font-bold hover:bg-blue-100 flex items-center gap-1"
                    >
                      <Plus className="w-3 h-3" />
                      Add Criterion
                    </button>
                  </div>

                  {draft.criteria.map((c, idx) => (
                    <div
                      key={c.criterionId || idx}
                      className="rounded-xl border border-[#E0DFDC] bg-[#FAFAFA] p-3.5 space-y-2.5"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                        <label className="sm:col-span-8 text-[10px] font-bold text-[#666666] space-y-0.5">
                          Criterion Name
                          <input
                            type="text"
                            value={c.name}
                            onChange={(e) => updateCriterion(idx, { name: e.target.value })}
                            className="w-full rounded-lg border border-[#D4D2CD] px-2.5 py-1.5 text-xs bg-white font-semibold"
                          />
                        </label>
                        <label className="sm:col-span-3 text-[10px] font-bold text-[#666666] space-y-0.5">
                          Max Marks
                          <input
                            type="number"
                            min={1}
                            max={1000}
                            step={0.5}
                            value={c.maxMarks}
                            onChange={(e) =>
                              updateCriterion(idx, { maxMarks: Number(e.target.value || 1) })
                            }
                            className="w-full rounded-lg border border-[#D4D2CD] px-2.5 py-1.5 text-xs bg-white"
                          />
                        </label>
                        <div className="sm:col-span-1 flex justify-end">
                          <button
                            type="button"
                            disabled={draft.criteria.length <= 1}
                            onClick={() => removeCriterion(idx)}
                            className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 disabled:opacity-30"
                            title="Remove criterion"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                      <input
                        type="text"
                        placeholder="Evaluation description"
                        value={c.description}
                        onChange={(e) => updateCriterion(idx, { description: e.target.value })}
                        className="w-full rounded-lg border border-[#D4D2CD] px-2.5 py-1.5 text-xs bg-white"
                      />
                      <input
                        type="text"
                        placeholder="Expected evidence"
                        value={c.expectedEvidence}
                        onChange={(e) => updateCriterion(idx, { expectedEvidence: e.target.value })}
                        className="w-full rounded-lg border border-[#D4D2CD] px-2.5 py-1.5 text-xs bg-white"
                      />
                      <textarea
                        rows={2}
                        placeholder="Scoring guidelines (full / partial / zero / unverifiable)"
                        value={c.scoringGuidelines}
                        onChange={(e) => updateCriterion(idx, { scoringGuidelines: e.target.value })}
                        className="w-full rounded-lg border border-[#D4D2CD] px-2.5 py-1.5 text-xs bg-white"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'reviews' && (
        <div className="space-y-4">
          {reviewTarget && (
            <div className="bg-white rounded-2xl border-2 border-[#0A66C2] p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold text-[#191919]">
                    Manual Rubric Review · {reviewTarget.taskTitle}
                  </h3>
                  <p className="text-[11px] text-[#666666]">
                    Submission {reviewTarget.submissionId} · Current: {reviewTarget.totalScore}/
                    {reviewTarget.maxTotalMarks} ({reviewTarget.evaluationVersion}) · Rubric:{' '}
                    {reviewTarget.rubricVersion}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setReviewTarget(null)}
                  className="text-xs font-bold text-[#666666] hover:text-[#191919]"
                >
                  Cancel
                </button>
              </div>

              <div className="space-y-2.5">
                {reviewTarget.criterionScores.map((c) => {
                  const draftC = reviewDraftScores[c.criterionId] || {
                    awardedMarks: c.awardedMarks,
                    explanation: c.explanation,
                  };
                  return (
                    <div
                      key={c.criterionId}
                      className="rounded-xl border border-[#E0DFDC] bg-[#FAFAFA] p-3 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-xs font-bold text-[#191919] flex items-center gap-2">
                          <span>{c.name}</span>
                          {c.requiresManualReview && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 flex items-center gap-1">
                              <AlertTriangle className="w-3 h-3" />
                              Needs Review
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 text-xs">
                          <input
                            type="number"
                            min={0}
                            max={c.maxMarks}
                            step={0.5}
                            value={draftC.awardedMarks}
                            onChange={(e) =>
                              setReviewDraftScores((prev) => ({
                                ...prev,
                                [c.criterionId]: {
                                  ...draftC,
                                  awardedMarks: Number(e.target.value || 0),
                                },
                              }))
                            }
                            className="w-20 rounded-lg border border-[#D4D2CD] px-2 py-1 text-xs bg-white font-bold"
                          />
                          <span className="font-semibold text-[#666666]">/ {c.maxMarks}</span>
                        </div>
                      </div>
                      <textarea
                        rows={2}
                        value={draftC.explanation}
                        onChange={(e) =>
                          setReviewDraftScores((prev) => ({
                            ...prev,
                            [c.criterionId]: {
                              ...draftC,
                              explanation: e.target.value,
                            },
                          }))
                        }
                        className="w-full rounded-lg border border-[#D4D2CD] px-2.5 py-1.5 text-xs bg-white"
                        placeholder="Mandatory explanation for awarded marks..."
                      />
                    </div>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="text-[11px] font-bold text-[#555555] space-y-1">
                  Overall Detailed Feedback
                  <textarea
                    rows={2}
                    value={reviewFeedback}
                    onChange={(e) => setReviewFeedback(e.target.value)}
                    className="w-full rounded-lg border border-[#D4D2CD] px-3 py-1.5 text-xs font-normal"
                  />
                </label>
                <label className="text-[11px] font-bold text-[#555555] space-y-1">
                  Mandatory Audit Reason for Revision *
                  <textarea
                    rows={2}
                    value={reviewReason}
                    onChange={(e) => setReviewReason(e.target.value)}
                    placeholder="e.g. Manually verified private GitHub repo commits and unit tests."
                    className="w-full rounded-lg border border-[#D4D2CD] px-3 py-1.5 text-xs font-normal"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <label className="flex items-center gap-2 text-xs text-[#333333]">
                  <input
                    type="checkbox"
                    checked={syncLeaderboard}
                    onChange={(e) => setSyncLeaderboard(e.target.checked)}
                  />
                  Publish final revised score to Student Submission & Leaderboard
                </label>
                <button
                  type="button"
                  disabled={saving || reviewReason.trim().length < 3}
                  onClick={handleSubmitRevision}
                  className="px-4 py-2 rounded-xl bg-[#0A66C2] text-white text-xs font-bold hover:bg-[#004182] disabled:opacity-50"
                >
                  {saving ? 'Recording Revision...' : 'Save Audited Revision'}
                </button>
              </div>
            </div>
          )}

          {showRevisionsFor && (
            <div className="bg-white rounded-2xl border border-[#E0DFDC] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-extrabold text-[#191919]">
                  <History className="w-4 h-4 text-[#0A66C2]" />
                  Immutable Revision Audit Trail ({showRevisionsFor.slice(0, 16)})
                </div>
                <button
                  type="button"
                  onClick={() => setShowRevisionsFor(null)}
                  className="text-xs font-bold text-[#666666]"
                >
                  Close
                </button>
              </div>
              {revisions.length === 0 ? (
                <p className="text-xs text-[#666666]">No manual revisions recorded yet.</p>
              ) : (
                revisions.map((rev) => (
                  <div
                    key={rev.revisionId}
                    className="rounded-xl border border-[#E0DFDC] bg-[#FAFAFA] p-3 text-xs space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 font-bold text-[#191919]">
                      <span>
                        Rev #{rev.revisionNumber}: {rev.previousEvaluationVersion} →{' '}
                        {rev.newEvaluationVersion} ({rev.previousTotalScore}/{rev.maxTotalMarks} →{' '}
                        {rev.newTotalScore}/{rev.maxTotalMarks})
                      </span>
                      <span className="text-[10px] text-[#666666] font-normal">
                        {rev.editedBy} · {new Date(rev.editedAt).toLocaleString()}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#444444]">
                      <strong>Reason:</strong> {rev.reason}
                    </p>
                  </div>
                ))
              )}
            </div>
          )}

          <div className="bg-white rounded-2xl border border-[#E0DFDC] p-5">
            {evaluations.length === 0 ? (
              <div className="py-10 text-center text-xs text-[#666666]">
                No rubric evaluations recorded yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="text-[11px] text-[#666666] border-b border-[#E0DFDC]">
                    <tr>
                      <th className="py-2 pr-3">Task / Submission</th>
                      <th className="py-2 pr-3">Marks</th>
                      <th className="py-2 pr-3">Version / Rubric</th>
                      <th className="py-2 pr-3">Provider</th>
                      <th className="py-2 pr-3">Review</th>
                      <th className="py-2">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F0EFEA]">
                    {evaluations.map((ev) => (
                      <tr key={ev.evaluationId}>
                        <td className="py-2.5 pr-3">
                          <div className="font-bold text-[#191919]">{ev.taskTitle}</div>
                          <div className="text-[10px] text-[#666666]">
                            {ev.submissionId} · {ev.difficulty}
                          </div>
                        </td>
                        <td className="py-2.5 pr-3 font-extrabold text-[#0A66C2]">
                          {ev.totalScore}/{ev.maxTotalMarks}
                        </td>
                        <td className="py-2.5 pr-3 text-[11px]">
                          <div>{ev.evaluationVersion}</div>
                          <div className="text-[10px] text-[#666666]">{ev.rubricVersion}</div>
                        </td>
                        <td className="py-2.5 pr-3 text-[11px]">
                          <div>{ev.providerUsed}</div>
                          <div className="text-[10px] text-[#666666]">{ev.modelUsed}</div>
                        </td>
                        <td className="py-2.5 pr-3">
                          {ev.requiresManualReview ? (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">
                              Manual Review ({ev.unverifiableCriteriaCount})
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700">
                              {ev.status}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openManualReview(ev)}
                            className="px-2.5 py-1 rounded-lg bg-[#E6F0FA] text-[#0A66C2] text-[10px] font-bold hover:bg-blue-100"
                          >
                            Review / Correct
                          </button>
                          <button
                            type="button"
                            onClick={() => openRevisionHistory(ev.evaluationId)}
                            className="px-2.5 py-1 rounded-lg bg-[#F3F2EF] text-[#555555] text-[10px] font-bold hover:bg-slate-200"
                          >
                            History
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
