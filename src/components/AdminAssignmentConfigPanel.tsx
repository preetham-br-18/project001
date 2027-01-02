import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  Plus,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import type { DomainItem } from '../types';
import {
  type AssignmentSubmissionConfig,
  type MandatoryOneOfGroup,
  type SubmissionFieldKey,
  DEFAULT_ACCEPTED_FILE_FORMATS,
  DOMAIN_SUBMISSION_PRESETS,
  SUBMISSION_FIELD_CATALOG,
  buildConfigId,
  resolveAssignmentSubmissionConfig,
} from '../utils/domainSubmissionConfig';
import { getSubmissionAuthHeaders } from '../utils/submissionFileClient';

interface AdminAssignmentConfigPanelProps {
  domains: DomainItem[];
}

type FieldMode = 'required' | 'optional' | 'hidden';

const ALL_FIELD_KEYS = Object.keys(SUBMISSION_FIELD_CATALOG) as SubmissionFieldKey[];

export const AdminAssignmentConfigPanel: React.FC<AdminAssignmentConfigPanelProps> = ({
  domains,
}) => {
  const domainOptions = useMemo(() => {
    const presetEntries = Object.values(DOMAIN_SUBMISSION_PRESETS).map((p) => ({
      id: p.domainKey,
      name: p.displayName,
    }));
    const seen = new Set(presetEntries.map((d) => d.id));
    for (const d of domains || []) {
      if (d?.id && !seen.has(d.id)) {
        seen.add(d.id);
        presetEntries.push({ id: d.id, name: d.name || d.id });
      }
    }
    return presetEntries;
  }, [domains]);

  const [selectedDomainId, setSelectedDomainId] = useState<string>('web-dev');
  const [selectedTaskNum, setSelectedTaskNum] = useState<string>('default');
  const [savedOverrides, setSavedOverrides] = useState<Record<string, AssignmentSubmissionConfig>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Editable draft state
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [submissionDeadline, setSubmissionDeadline] = useState('');
  const [maxMarks, setMaxMarks] = useState(100);
  const [maxFileSizeMb, setMaxFileSizeMb] = useState(5);
  const [allowFileUploads, setAllowFileUploads] = useState(true);
  const [acceptedFormats, setAcceptedFormats] = useState<string[]>([]);
  const [fieldModes, setFieldModes] = useState<Record<SubmissionFieldKey, FieldMode>>(
    {} as Record<SubmissionFieldKey, FieldMode>
  );
  const [oneOfGroups, setOneOfGroups] = useState<MandatoryOneOfGroup[]>([]);
  const [rubricCriteria, setRubricCriteria] = useState<Array<{ criterion: string; maxMarks: number }>>([]);
  const [newCriterion, setNewCriterion] = useState('');
  const [newCriterionMarks, setNewCriterionMarks] = useState(25);
  const [newGroupLabel, setNewGroupLabel] = useState('');
  const [newGroupFieldA, setNewGroupFieldA] = useState<SubmissionFieldKey>('github_repo');
  const [newGroupFieldB, setNewGroupFieldB] = useState<SubmissionFieldKey>('colab_notebook');

  const selectedDomainName =
    domainOptions.find((d) => d.id === selectedDomainId)?.name || selectedDomainId;
  const numericTask = selectedTaskNum === 'default' ? undefined : Number(selectedTaskNum);
  const activeConfigId = buildConfigId(selectedDomainId, numericTask);

  const fetchAllConfigs = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/submission-configs');
      if (res.ok) {
        const data = await res.json();
        setSavedOverrides(data?.overrides || {});
      }
    } catch {
      // keep existing state
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchAllConfigs();
  }, []);

  const hydrateDraft = (
    domainId: string,
    domainName: string,
    taskNum: number | undefined,
    overridesMap: Record<string, AssignmentSubmissionConfig>
  ) => {
    const cid = buildConfigId(domainId, taskNum);
    const exactOverride = overridesMap[cid] || null;
    const resolved = resolveAssignmentSubmissionConfig(domainId, domainName, taskNum, exactOverride);

    setTitle(resolved.title || '');
    setDescription(resolved.description || '');
    setSubmissionDeadline(resolved.submissionDeadline || '');
    setMaxMarks(resolved.maxMarks || 100);
    setMaxFileSizeMb(resolved.maxFileSizeMb || 5);
    setAllowFileUploads(resolved.allowFileUploads);
    setAcceptedFormats([...resolved.acceptedFileFormats]);
    setOneOfGroups(resolved.mandatoryOneOfGroups ? resolved.mandatoryOneOfGroups.map((g) => ({ ...g, fields: [...g.fields] })) : []);
    setRubricCriteria(resolved.rubricCriteria ? resolved.rubricCriteria.map((r) => ({ ...r })) : []);

    const modes = {} as Record<SubmissionFieldKey, FieldMode>;
    for (const key of ALL_FIELD_KEYS) {
      if (resolved.mandatoryFields.includes(key)) {
        modes[key] = 'required';
      } else if (resolved.optionalFields.includes(key)) {
        modes[key] = 'optional';
      } else {
        modes[key] = 'hidden';
      }
    }
    setFieldModes(modes);
  };

  useEffect(() => {
    hydrateDraft(selectedDomainId, selectedDomainName, numericTask, savedOverrides);
    setFeedback(null);
  }, [selectedDomainId, selectedDomainName, numericTask, savedOverrides]);

  const activeOverrideExists = Boolean(savedOverrides[activeConfigId]);

  const previewMandatory = ALL_FIELD_KEYS.filter((k) => fieldModes[k] === 'required');
  const previewOptional = ALL_FIELD_KEYS.filter((k) => fieldModes[k] === 'optional');

  const toggleFormat = (fmt: string) => {
    setAcceptedFormats((prev) =>
      prev.includes(fmt) ? prev.filter((item) => item !== fmt) : [...prev, fmt]
    );
  };

  const handleSave = async () => {
    setFeedback(null);
    if (previewMandatory.length === 0 && oneOfGroups.length === 0 && previewOptional.length === 0) {
      setFeedback({
        type: 'error',
        text: 'Select at least one required or optional submission field before saving.',
      });
      return;
    }

    setSaving(true);
    try {
      const headers = await getSubmissionAuthHeaders();
      const res = await fetch('/api/admin/submission-configs', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          id: activeConfigId,
          domainId: selectedDomainId,
          domainName: selectedDomainName,
          taskNumber: numericTask,
          title: title.trim() || undefined,
          description: description.trim() || undefined,
          submissionDeadline: submissionDeadline.trim() || undefined,
          maxMarks: Number(maxMarks) || 100,
          maxFileSizeMb: Number(maxFileSizeMb) || 5,
          allowFileUploads,
          acceptedFileFormats: acceptedFormats,
          mandatoryFields: previewMandatory,
          optionalFields: previewOptional,
          mandatoryOneOfGroups: oneOfGroups,
          rubricCriteria,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.config) {
        throw new Error(data?.error || 'Could not save submission configuration.');
      }
      setSavedOverrides((prev) => ({ ...prev, [activeConfigId]: data.config }));
      setFeedback({
        type: 'success',
        text: `Saved submission requirements for ${selectedDomainName}${numericTask ? ` (Task ${numericTask})` : ' (all tasks default)'}.`,
      });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Save failed.' });
    } finally {
      setSaving(false);
    }
  };

  const handleResetToDefault = async () => {
    setFeedback(null);
    setSaving(true);
    try {
      const headers = await getSubmissionAuthHeaders();
      const res = await fetch(`/api/admin/submission-configs/${encodeURIComponent(activeConfigId)}`, {
        method: 'DELETE',
        headers,
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data?.error || 'Could not reset configuration.');
      }
      setSavedOverrides((prev) => {
        const next = { ...prev };
        delete next[activeConfigId];
        return next;
      });
      setFeedback({
        type: 'success',
        text: `Reset ${selectedDomainName}${numericTask ? ` (Task ${numericTask})` : ''} to the default domain requirements.`,
      });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Reset failed.' });
    } finally {
      setSaving(false);
    }
  };

  const handleAddOneOfGroup = () => {
    if (newGroupFieldA === newGroupFieldB) {
      setFeedback({ type: 'error', text: 'Pick two different fields for an OR requirement group.' });
      return;
    }
    const label =
      newGroupLabel.trim() ||
      `${SUBMISSION_FIELD_CATALOG[newGroupFieldA].shortLabel} OR ${SUBMISSION_FIELD_CATALOG[newGroupFieldB].shortLabel}`;
    setOneOfGroups((prev) => [
      ...prev,
      {
        id: `group_${Date.now()}`,
        label,
        fields: [newGroupFieldA, newGroupFieldB],
      },
    ]);
    setNewGroupLabel('');
  };

  const handleAddCriterion = () => {
    if (!newCriterion.trim()) return;
    setRubricCriteria((prev) => [
      ...prev,
      { criterion: newCriterion.trim(), maxMarks: Math.max(1, Number(newCriterionMarks) || 10) },
    ]);
    setNewCriterion('');
  };

  return (
    <div className="space-y-5">
      <div className="vi-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#0A66C2] flex items-center gap-1.5">
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Domain Submission Configuration
            </div>
            <h2 className="text-lg font-extrabold text-slate-900 mt-0.5">
              Customize Assignment Submission Fields
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Students only see the required and optional fields configured for their domain and task. All grading stays manual.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {activeOverrideExists && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleResetToDefault()}
                className="px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Reset to Domain Default
              </button>
            )}
            <button
              type="button"
              disabled={saving || loading}
              onClick={() => void handleSave()}
              className="px-4 py-2 rounded-lg bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" /> {saving ? 'Saving...' : 'Save Requirements'}
            </button>
          </div>
        </div>

        {/* Domain & Task Selector */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 border-t border-slate-100">
          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">Domain</label>
            <select
              value={selectedDomainId}
              onChange={(e) => setSelectedDomainId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white focus:outline-none focus:border-[#0A66C2]"
            >
              {domainOptions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
              Scope (Domain Default or Specific Task)
            </label>
            <select
              value={selectedTaskNum}
              onChange={(e) => setSelectedTaskNum(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white focus:outline-none focus:border-[#0A66C2]"
            >
              <option value="default">All Tasks Default (Tasks 2–5)</option>
              <option value="2">Task 2 Only</option>
              <option value="3">Task 3 Only</option>
              <option value="4">Task 4 Only</option>
              <option value="5">Task 5 Only</option>
            </select>
          </div>
          <div className="flex items-end">
            <div className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-600">
              Status:{' '}
              <strong className={activeOverrideExists ? 'text-[#0A66C2]' : 'text-emerald-700'}>
                {activeOverrideExists ? 'Custom Override Active' : 'Using Built-in Domain Preset'}
              </strong>
            </div>
          </div>
        </div>

        {feedback && (
          <div
            className={`rounded-xl p-3 text-xs flex items-center gap-2 border ${
              feedback.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-700'
            }`}
          >
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}
      </div>

      {/* Main Editor Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 space-y-5">
          {/* Assignment Details & Limits */}
          <div className="vi-card rounded-2xl p-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-900">Assignment Metadata & File Rules</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Override Title (Optional)
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Uses task title if left blank"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs focus:outline-none focus:border-[#0A66C2]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Submission Deadline (Optional)
                </label>
                <input
                  type="date"
                  value={submissionDeadline}
                  onChange={(e) => setSubmissionDeadline(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs focus:outline-none focus:border-[#0A66C2]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Maximum Marks</label>
                <input
                  type="number"
                  min={1}
                  max={1000}
                  value={maxMarks}
                  onChange={(e) => setMaxMarks(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs focus:outline-none focus:border-[#0A66C2]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Max Upload Size (MB, up to 10)
                </label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={maxFileSizeMb}
                  onChange={(e) => setMaxFileSizeMb(Math.min(10, Math.max(1, Number(e.target.value))))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs focus:outline-none focus:border-[#0A66C2]"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Custom Description / Guidance (Optional)
              </label>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Additional instructions shown to students for this assignment..."
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs focus:outline-none focus:border-[#0A66C2]"
              />
            </div>

            <div className="space-y-2 pt-2 border-t border-slate-100">
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowFileUploads}
                  onChange={(e) => setAllowFileUploads(e.target.checked)}
                  className="rounded border-slate-300 text-[#0A66C2]"
                />
                Allow direct file uploads for document/image/archive fields
              </label>
              {allowFileUploads && (
                <div className="flex flex-wrap gap-1.5">
                  {DEFAULT_ACCEPTED_FILE_FORMATS.map((fmt) => {
                    const active = acceptedFormats.includes(fmt);
                    return (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() => toggleFormat(fmt)}
                        className={`px-2 py-1 rounded-md text-[11px] font-mono font-semibold border cursor-pointer ${
                          active
                            ? 'bg-[#0A66C2] text-white border-[#0A66C2]'
                            : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {fmt}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Mandatory OR Groups */}
          <div className="vi-card rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Mandatory &quot;OR&quot; Requirement Groups</h3>
            <p className="text-xs text-slate-500">
              Require students to complete at least one option from a pair (for example: GitHub Repo OR Google Colab).
            </p>
            {oneOfGroups.length > 0 && (
              <div className="space-y-2">
                {oneOfGroups.map((g) => (
                  <div
                    key={g.id}
                    className="flex items-center justify-between gap-2 rounded-lg bg-blue-50 border border-blue-200 px-3 py-2 text-xs"
                  >
                    <div>
                      <div className="font-semibold text-slate-900">{g.label}</div>
                      <div className="text-[11px] text-slate-600">
                        Options: {g.fields.map((fk) => SUBMISSION_FIELD_CATALOG[fk]?.shortLabel || fk).join(' OR ')}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setOneOfGroups((prev) => prev.filter((item) => item.id !== g.id))}
                      className="text-slate-400 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-1">
              <select
                value={newGroupFieldA}
                onChange={(e) => setNewGroupFieldA(e.target.value as SubmissionFieldKey)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
              >
                {ALL_FIELD_KEYS.map((k) => (
                  <option key={k} value={k}>
                    {SUBMISSION_FIELD_CATALOG[k].shortLabel}
                  </option>
                ))}
              </select>
              <select
                value={newGroupFieldB}
                onChange={(e) => setNewGroupFieldB(e.target.value as SubmissionFieldKey)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
              >
                {ALL_FIELD_KEYS.map((k) => (
                  <option key={k} value={k}>
                    {SUBMISSION_FIELD_CATALOG[k].shortLabel}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={newGroupLabel}
                onChange={(e) => setNewGroupLabel(e.target.value)}
                placeholder="Group label (optional)"
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs"
              />
              <button
                type="button"
                onClick={handleAddOneOfGroup}
                className="px-3 py-1.5 rounded-lg border border-[#0A66C2] text-[#0A66C2] hover:bg-blue-50 text-xs font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Add Group
              </button>
            </div>
          </div>

          {/* Field Matrix */}
          <div className="vi-card rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Submission Fields Selector</h3>
            <div className="max-h-[420px] overflow-y-auto divide-y divide-slate-100 pr-1">
              {ALL_FIELD_KEYS.map((key) => {
                const meta = SUBMISSION_FIELD_CATALOG[key];
                const mode = fieldModes[key] || 'hidden';
                return (
                  <div key={key} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-slate-900">{meta.label}</div>
                      <div className="text-[11px] text-slate-500 truncate">{meta.helpText}</div>
                    </div>
                    <div className="inline-flex rounded-lg border border-slate-200 overflow-hidden shrink-0">
                      {(['required', 'optional', 'hidden'] as FieldMode[]).map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => setFieldModes((prev) => ({ ...prev, [key]: opt }))}
                          className={`px-2.5 py-1 text-[11px] font-semibold capitalize cursor-pointer ${
                            mode === opt
                              ? opt === 'required'
                                ? 'bg-red-600 text-white'
                                : opt === 'optional'
                                ? 'bg-[#0A66C2] text-white'
                                : 'bg-slate-600 text-white'
                              : 'bg-white text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {opt}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Optional Evaluation Rubric Criteria */}
          <div className="vi-card rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Evaluation Rubric Criteria (Optional)</h3>
            {rubricCriteria.length > 0 && (
              <div className="space-y-1.5">
                {rubricCriteria.map((rc, idx) => (
                  <div
                    key={`${rc.criterion}_${idx}`}
                    className="flex items-center justify-between rounded-lg bg-slate-50 border border-slate-200 px-3 py-1.5 text-xs"
                  >
                    <span className="font-medium text-slate-800">{rc.criterion}</span>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-[#0A66C2] tabular-nums">{rc.maxMarks} pts</span>
                      <button
                        type="button"
                        onClick={() => setRubricCriteria((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-slate-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={newCriterion}
                onChange={(e) => setNewCriterion(e.target.value)}
                placeholder="e.g. Code quality & architecture"
                className="flex-1 min-w-[180px] px-3 py-1.5 rounded-lg border border-slate-200 text-xs"
              />
              <input
                type="number"
                min={1}
                max={1000}
                value={newCriterionMarks}
                onChange={(e) => setNewCriterionMarks(Number(e.target.value))}
                className="w-20 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs"
              />
              <button
                type="button"
                onClick={handleAddCriterion}
                className="px-3 py-1.5 rounded-lg border border-[#0A66C2] text-[#0A66C2] text-xs font-semibold hover:bg-blue-50 inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Add
              </button>
            </div>
          </div>
        </div>

        {/* Live Student Preview */}
        <div className="space-y-4">
          <div className="vi-card rounded-2xl p-5 space-y-3 lg:sticky lg:top-6">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
              <Eye className="w-4 h-4 text-[#0A66C2]" />
              Live Preview (What Students See)
            </div>
            <div className="rounded-xl bg-[#F0F7FF] border border-blue-200 p-3 text-xs space-y-1">
              <div className="font-bold text-[#0A66C2]">{selectedDomainName}</div>
              <div className="text-[11px] text-slate-600">
                Max Marks: {maxMarks} · Files: {allowFileUploads ? `Allowed (max ${maxFileSizeMb} MB)` : 'Disabled'}
              </div>
              {submissionDeadline && (
                <div className="text-[11px] text-slate-600">Deadline: {submissionDeadline}</div>
              )}
            </div>

            <div className="space-y-2">
              <div className="text-[10px] font-bold uppercase tracking-wider text-red-700">
                Required ({previewMandatory.length})
              </div>
              {previewMandatory.length === 0 ? (
                <p className="text-[11px] text-slate-400 italic">No standalone required fields.</p>
              ) : (
                previewMandatory.map((k) => (
                  <div
                    key={k}
                    className="rounded-lg border border-red-200 bg-red-50/40 px-2.5 py-1.5 text-xs font-medium text-slate-800"
                  >
                    {SUBMISSION_FIELD_CATALOG[k]?.label}
                  </div>
                ))
              )}
            </div>

            {oneOfGroups.length > 0 && (
              <div className="space-y-2">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#0A66C2]">
                  Choose One ({oneOfGroups.length})
                </div>
                {oneOfGroups.map((g) => (
                  <div
                    key={g.id}
                    className="rounded-lg border border-blue-200 bg-blue-50/50 px-2.5 py-1.5 text-xs text-slate-800"
                  >
                    {g.label}
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-2">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Optional ({previewOptional.length})
              </div>
              {previewOptional.length === 0 ? (
                <p className="text-[11px] text-slate-400 italic">No optional fields.</p>
              ) : (
                previewOptional.map((k) => (
                  <div
                    key={k}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700"
                  >
                    {SUBMISSION_FIELD_CATALOG[k]?.label}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
