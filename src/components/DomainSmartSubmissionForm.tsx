import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Download,
  FileUp,
  Globe,
  Github,
  Link2,
  Loader2,
  ShieldAlert,
  Trash2,
  Video,
  FileText,
  Image as ImageIcon,
  Calendar,
} from 'lucide-react';
import {
  type AssignmentSubmissionConfig,
  type SubmissionFieldKey,
  type UploadedSubmissionFileMeta,
  SUBMISSION_FIELD_CATALOG,
  getDomainSubmissionPreset,
  validateSubmissionFieldUrl,
  validateSubmissionFileClientOrServer,
} from '../utils/domainSubmissionConfig';
import {
  downloadAuthenticatedSubmissionFile,
  formatFileSize,
  getSubmissionAuthHeaders,
  readFileAsBase64,
} from '../utils/submissionFileClient';

interface LinkCheckState {
  checking?: boolean;
  valid?: boolean;
  reachable?: boolean | null;
  message?: string;
}

interface DomainSmartSubmissionFormProps {
  config: AssignmentSubmissionConfig;
  domainName?: string;
  taskNumber: number;
  deadlineLabel?: string;
  submittedLinks: Record<string, string>;
  uploadedFiles: UploadedSubmissionFileMeta[];
  fieldErrors: Record<string, string>;
  disabled?: boolean;
  onChangeLink: (fieldKey: SubmissionFieldKey, value: string) => void;
  onAddFile: (file: UploadedSubmissionFileMeta) => void;
  onRemoveFile: (fileId: string) => void;
}

function getFieldIcon(fieldKey: SubmissionFieldKey) {
  if (fieldKey === 'github_repo') return Github;
  if (fieldKey === 'live_url' || fieldKey === 'dashboard_url' || fieldKey === 'simulation_link') return Globe;
  if (fieldKey === 'demo_video' || fieldKey === 'pitch_video') return Video;
  if (
    fieldKey === 'screenshots' ||
    fieldKey === 'model_results_screenshots' ||
    fieldKey === 'visualization_screenshots' ||
    fieldKey === 'design_preview_screenshots' ||
    fieldKey === 'analytics_screenshots' ||
    fieldKey === 'lab_result_screenshots' ||
    fieldKey === 'architecture_diagram' ||
    fieldKey === 'circuit_diagram' ||
    fieldKey === 'hardware_photos'
  ) {
    return ImageIcon;
  }
  if (fieldKey.includes('doc') || fieldKey.includes('report') || fieldKey.includes('plan') || fieldKey.includes('pdf')) {
    return FileText;
  }
  return Link2;
}

export const DomainSmartSubmissionForm: React.FC<DomainSmartSubmissionFormProps> = ({
  config,
  domainName,
  taskNumber,
  deadlineLabel,
  submittedLinks,
  uploadedFiles,
  fieldErrors,
  disabled = false,
  onChangeLink,
  onAddFile,
  onRemoveFile,
}) => {
  const [linkChecks, setLinkChecks] = useState<Record<string, LinkCheckState>>({});
  const [uploadingField, setUploadingField] = useState<string | null>(null);
  const [uploadErrors, setUploadErrors] = useState<Record<string, string>>({});
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const preset = useMemo(
    () => getDomainSubmissionPreset(config.domainId, domainName),
    [config.domainId, domainName]
  );

  const progress = useMemo(() => {
    const hasLinkOrFile = (key: SubmissionFieldKey) => {
      const val = String(submittedLinks[key] || '').trim();
      const linkOk = Boolean(val) && validateSubmissionFieldUrl(key, val).valid;
      const fileOk = uploadedFiles.some((f) => f.fieldKey === key);
      return linkOk || fileOk;
    };
    let done = 0;
    const total = config.mandatoryFields.length + (config.mandatoryOneOfGroups?.length || 0);
    for (const fk of config.mandatoryFields) {
      if (hasLinkOrFile(fk)) done += 1;
    }
    for (const grp of config.mandatoryOneOfGroups || []) {
      if (grp.fields.some((fk) => hasLinkOrFile(fk))) done += 1;
    }
    const pct = total > 0 ? Math.round((done / total) * 100) : 100;
    return { done, total, pct };
  }, [config, submittedLinks, uploadedFiles]);

  const handleCheckLink = async (fieldKey: SubmissionFieldKey) => {
    const raw = String(submittedLinks[fieldKey] || '').trim();
    if (!raw) return;
    const localCheck = validateSubmissionFieldUrl(fieldKey, raw);
    if (!localCheck.valid) {
      setLinkChecks((prev) => ({
        ...prev,
        [fieldKey]: {
          checking: false,
          valid: false,
          reachable: false,
          message: localCheck.error || 'Invalid URL.',
        },
      }));
      return;
    }

    setLinkChecks((prev) => ({
      ...prev,
      [fieldKey]: { checking: true },
    }));

    try {
      const headers = await getSubmissionAuthHeaders();
      const res = await fetch('/api/submissions/validate-url', {
        method: 'POST',
        headers,
        body: JSON.stringify({ fieldKey, url: raw, checkReachability: true }),
      });
      const data = await res.json();
      if (!res.ok || !data?.valid) {
        setLinkChecks((prev) => ({
          ...prev,
          [fieldKey]: {
            checking: false,
            valid: false,
            reachable: false,
            message: data?.error || 'Could not validate link.',
          },
        }));
        return;
      }
      setLinkChecks((prev) => ({
        ...prev,
        [fieldKey]: {
          checking: false,
          valid: true,
          reachable: data.reachable,
          message:
            data.warning ||
            (data.reachable
              ? 'Link looks accessible. Administrator will review it manually.'
              : 'URL format is valid.'),
        },
      }));
    } catch {
      setLinkChecks((prev) => ({
        ...prev,
        [fieldKey]: {
          checking: false,
          valid: true,
          reachable: null,
          message: 'URL format is valid. Reachability check is temporarily unavailable.',
        },
      }));
    }
  };

  const handleUploadFile = async (fieldKey: SubmissionFieldKey, file: File | null) => {
    if (!file) return;
    setUploadErrors((prev) => ({ ...prev, [fieldKey]: '' }));

    const meta = SUBMISSION_FIELD_CATALOG[fieldKey];
    const allowedFormats =
      meta?.acceptedExtensions && meta.acceptedExtensions.length > 0
        ? meta.acceptedExtensions.filter((ext) => config.acceptedFileFormats.includes(ext))
        : config.acceptedFileFormats;
    const effectiveFormats = allowedFormats.length > 0 ? allowedFormats : config.acceptedFileFormats;

    const clientCheck = validateSubmissionFileClientOrServer({
      fileName: file.name,
      sizeBytes: file.size,
      acceptedFormats: effectiveFormats,
      maxFileSizeMb: config.maxFileSizeMb,
    });
    if (!clientCheck.valid) {
      setUploadErrors((prev) => ({ ...prev, [fieldKey]: clientCheck.error || 'Invalid file.' }));
      return;
    }

    setUploadingField(fieldKey);
    try {
      const base64Data = await readFileAsBase64(file);
      const headers = await getSubmissionAuthHeaders();
      const res = await fetch('/api/submissions/upload', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          fileName: file.name,
          mimeType: file.type,
          base64Data,
          fieldKey,
          domainId: config.domainId,
          domainName,
          taskNumber,
          assignmentId: config.assignmentId,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.file) {
        throw new Error(data?.error || 'Upload failed.');
      }
      onAddFile(data.file as UploadedSubmissionFileMeta);
    } catch (err: any) {
      setUploadErrors((prev) => ({
        ...prev,
        [fieldKey]: err?.message || 'File upload failed.',
      }));
    } finally {
      setUploadingField(null);
    }
  };

  const handleDownload = async (file: UploadedSubmissionFileMeta) => {
    setDownloadingId(file.fileId);
    try {
      await downloadAuthenticatedSubmissionFile(file);
    } catch (err: any) {
      setUploadErrors((prev) => ({
        ...prev,
        [file.fieldKey]: err?.message || 'Could not download file.',
      }));
    } finally {
      setDownloadingId(null);
    }
  };

  const renderFieldControl = (
    fieldKey: SubmissionFieldKey,
    requirement: 'required' | 'optional' | 'one_of'
  ) => {
    const meta = SUBMISSION_FIELD_CATALOG[fieldKey];
    if (!meta) return null;
    const Icon = getFieldIcon(fieldKey);
    const value = submittedLinks[fieldKey] || '';
    const inlineCheck = value.trim() ? validateSubmissionFieldUrl(fieldKey, value) : null;
    const serverCheck = linkChecks[fieldKey];
    const errorMsg = fieldErrors[fieldKey] || (inlineCheck && !inlineCheck.valid ? inlineCheck.error : '');
    const fieldFiles = uploadedFiles.filter((f) => f.fieldKey === fieldKey);
    const canUpload = config.allowFileUploads && (meta.inputKind === 'file' || meta.inputKind === 'url_or_file');
    const acceptList = (
      meta.acceptedExtensions?.filter((e) => config.acceptedFileFormats.includes(e)).length
        ? meta.acceptedExtensions.filter((e) => config.acceptedFileFormats.includes(e))
        : config.acceptedFileFormats
    ).join(',');

    const isFilled =
      (Boolean(value.trim()) && (!inlineCheck || inlineCheck.valid)) || fieldFiles.length > 0;

    return (
      <div
        key={fieldKey}
        className={`rounded-xl border p-3.5 transition-colors space-y-2 ${
          errorMsg
            ? 'border-red-300 bg-red-50/40'
            : isFilled
            ? 'border-emerald-200 bg-emerald-50/20'
            : 'border-slate-200 bg-white'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
            <Icon className="w-3.5 h-3.5 text-[#0A66C2] shrink-0" />
            <span>{meta.label}</span>
          </label>
          <div className="flex items-center gap-1.5">
            {isFilled && (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700">
                <CheckCircle2 className="w-3 h-3" /> Ready
              </span>
            )}
            {requirement === 'required' ? (
              <span className="text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200">
                Required
              </span>
            ) : requirement === 'one_of' ? (
              <span className="text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full bg-blue-50 text-[#0A66C2] border border-blue-200">
                Required (Choose 1)
              </span>
            ) : (
              <span className="text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200">
                Optional
              </span>
            )}
          </div>
        </div>

        <p className="text-[11px] text-slate-500">{meta.helpText}</p>

        {meta.inputKind !== 'file' && (
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="url"
              value={value}
              disabled={disabled}
              onChange={(e) => {
                setLinkChecks((prev) => ({ ...prev, [fieldKey]: {} }));
                onChangeLink(fieldKey, e.target.value);
              }}
              placeholder={meta.placeholder}
              className={`flex-1 min-h-[40px] px-3 py-2 rounded-lg border text-xs bg-white focus:outline-none focus:border-[#0A66C2] disabled:bg-slate-50 ${
                errorMsg ? 'border-red-300' : 'border-slate-200'
              }`}
            />
            {value.trim() && (
              <button
                type="button"
                disabled={disabled || serverCheck?.checking}
                onClick={() => void handleCheckLink(fieldKey)}
                className="min-h-[40px] px-3 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-semibold text-slate-700 inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50"
              >
                {serverCheck?.checking ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> Checking...
                  </>
                ) : (
                  'Check Link'
                )}
              </button>
            )}
          </div>
        )}

        {serverCheck?.message && !errorMsg && (
          <p
            className={`text-[11px] flex items-center gap-1.5 ${
              serverCheck.reachable === false
                ? 'text-amber-700'
                : serverCheck.valid
                ? 'text-emerald-700'
                : 'text-red-600'
            }`}
          >
            {serverCheck.reachable === false ? (
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>{serverCheck.message}</span>
          </p>
        )}

        {canUpload && (
          <div className="space-y-2 pt-1">
            <label
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-dashed text-[11px] font-semibold transition-colors ${
                disabled
                  ? 'border-slate-200 text-slate-400 cursor-not-allowed bg-slate-50'
                  : 'border-[#0A66C2]/50 text-[#0A66C2] bg-blue-50/40 hover:bg-blue-50 cursor-pointer'
              }`}
            >
              {uploadingField === fieldKey ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" /> Uploading...
                </>
              ) : (
                <>
                  <FileUp className="w-3.5 h-3.5" />
                  {meta.inputKind === 'url_or_file' ? 'Or upload a file' : 'Upload file'}
                  <span className="text-[10px] font-normal text-slate-500">
                    (Max {config.maxFileSizeMb} MB)
                  </span>
                </>
              )}
              <input
                type="file"
                accept={acceptList}
                disabled={disabled || uploadingField === fieldKey}
                className="sr-only"
                onChange={(e) => {
                  const picked = e.target.files?.[0] || null;
                  void handleUploadFile(fieldKey, picked);
                  e.target.value = '';
                }}
              />
            </label>

            {fieldFiles.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {fieldFiles.map((f) => (
                  <div
                    key={f.fileId}
                    className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px]"
                  >
                    <FileText className="w-3.5 h-3.5 text-[#0A66C2] shrink-0" />
                    <span className="font-medium text-slate-800 max-w-[180px] truncate">{f.fileName}</span>
                    <span className="text-slate-400 tabular-nums">{formatFileSize(f.sizeBytes)}</span>
                    <button
                      type="button"
                      onClick={() => void handleDownload(f)}
                      disabled={downloadingId === f.fileId}
                      title="Download attachment"
                      className="text-[#0A66C2] hover:text-[#004182] cursor-pointer disabled:opacity-40"
                    >
                      {downloadingId === f.fileId ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                    </button>
                    {!disabled && (
                      <button
                        type="button"
                        onClick={() => onRemoveFile(f.fileId)}
                        title="Remove file"
                        className="text-slate-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {uploadErrors[fieldKey] && (
          <p className="text-[11px] text-red-600 flex items-center gap-1">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span>{uploadErrors[fieldKey]}</span>
          </p>
        )}

        {errorMsg && (
          <p className="text-[11px] text-red-600 flex items-center gap-1">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span>{errorMsg}</span>
          </p>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Domain Context & Completion Progress */}
      <div className="rounded-xl border border-blue-200 bg-gradient-to-r from-[#F0F7FF] to-white p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#0A66C2] text-white">
              {domainName || preset.displayName}
            </span>
            <span className="text-xs font-semibold text-slate-800">
              Domain-Specific Submission · Task {taskNumber}
            </span>
          </div>
          {deadlineLabel && (
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600">
              <Calendar className="w-3.5 h-3.5 text-[#0A66C2]" />
              {deadlineLabel}
            </span>
          )}
        </div>

        <div className="flex items-center gap-3">
          <div className="flex-1 h-2 rounded-full bg-blue-100 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                progress.pct === 100 ? 'bg-emerald-500' : 'bg-[#0A66C2]'
              }`}
              style={{ width: `${progress.pct}%` }}
            />
          </div>
          <span className="text-[11px] font-semibold text-slate-700 tabular-nums shrink-0">
            {progress.done} of {progress.total} required complete
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600">
          <span>
            <strong className="text-slate-800">Max Marks:</strong> {config.maxMarks || 100}
          </span>
          {config.allowFileUploads && (
            <span>
              <strong className="text-slate-800">Accepted Files:</strong>{' '}
              {config.acceptedFileFormats.slice(0, 8).join(', ')}
              {config.acceptedFileFormats.length > 8 ? ` +${config.acceptedFileFormats.length - 8} more` : ''}{' '}
              (max {config.maxFileSizeMb} MB)
            </span>
          )}
        </div>
      </div>

      {/* Cybersecurity / Domain Safety Notice */}
      {config.safetyNotice && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 flex items-start gap-2.5">
          <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <p className="leading-relaxed">{config.safetyNotice}</p>
        </div>
      )}

      {/* Mandatory Standalone Fields */}
      {config.mandatoryFields.length > 0 && (
        <div className="space-y-2.5">
          <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
            Required Deliverables
          </h4>
          <div className="space-y-2.5">
            {config.mandatoryFields.map((fk) => renderFieldControl(fk, 'required'))}
          </div>
        </div>
      )}

      {/* Mandatory OR Groups */}
      {(config.mandatoryOneOfGroups || []).map((group) => {
        const groupError = fieldErrors[group.id];
        return (
          <div
            key={group.id}
            className={`rounded-xl border p-3.5 space-y-2.5 ${
              groupError ? 'border-red-300 bg-red-50/30' : 'border-blue-200 bg-slate-50/60'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-bold text-slate-900">{group.label}</h4>
              <span className="text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200">
                Required · Provide at least one
              </span>
            </div>
            <div className="grid grid-cols-1 gap-2.5">
              {group.fields.map((fk) => renderFieldControl(fk, 'one_of'))}
            </div>
            {groupError && (
              <p className="text-[11px] text-red-600 flex items-center gap-1">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{groupError}</span>
              </p>
            )}
          </div>
        );
      })}

      {/* Optional Supporting Fields */}
      {config.optionalFields.length > 0 && (
        <div className="space-y-2.5 pt-1">
          <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Optional Supporting Materials
          </h4>
          <div className="space-y-2.5">
            {config.optionalFields.map((fk) => renderFieldControl(fk, 'optional'))}
          </div>
        </div>
      )}
    </div>
  );
};
