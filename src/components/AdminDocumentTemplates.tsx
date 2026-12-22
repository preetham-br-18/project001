import React, { useEffect, useMemo, useState } from 'react';
import {
  FileText,
  Award,
  Search,
  Eye,
  Save,
  Power,
  RefreshCw,
  Plus,
  Ban,
  RotateCcw,
  CheckCircle2,
  X,
  AlertCircle,
} from 'lucide-react';
import {
  DocumentEmblemKey,
  DocumentPatternStyle,
  DocumentTemplate,
  DocumentTemplateType,
  DomainItem,
  IssuedDocumentRecord,
} from '../types';
import { dataService } from '../services/dataService';
import {
  DOCUMENT_EMBLEM_OPTIONS,
  DOCUMENT_PATTERN_OPTIONS,
  buildDefaultTemplateForDomain,
  getSafeThemeColor,
} from '../utils/domainDocumentThemes';
import { getDocumentTypeLabel } from '../utils/documentSecurity';
import { DomainEmblemArt } from './DomainDocumentArtwork';
import { OfficialDocumentPreview } from './OfficialDocumentPreview';

export const AdminDocumentTemplates: React.FC<{
  domains: DomainItem[];
  initialDomainId?: string;
}> = ({ domains, initialDomainId }) => {
  const [templates, setTemplates] = useState<DocumentTemplate[]>([]);
  const [issuedDocs, setIssuedDocs] = useState<IssuedDocumentRecord[]>([]);
  const [workspaceMode, setWorkspaceMode] = useState<'studio' | 'ledger'>('studio');
  const [selectedDomainId, setSelectedDomainId] = useState<string>(
    initialDomainId || domains[0]?.id || 'ai-ml'
  );
  const [docType, setDocType] = useState<DocumentTemplateType>('offer_letter');
  const [domainSearch, setDomainSearch] = useState('');
  const [draft, setDraft] = useState<DocumentTemplate | null>(null);
  const [termsInput, setTermsInput] = useState('');
  const [showLivePreview, setShowLivePreview] = useState(true);
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Add Dynamic Domain & Templates Modal
  const [showAddDomain, setShowAddDomain] = useState(false);
  const [newDomainName, setNewDomainName] = useState('');
  const [newDomainDesc, setNewDomainDesc] = useState('');
  const [creatingDomain, setCreatingDomain] = useState(false);

  // Issued Ledger Filters & Actions
  const [ledgerSearch, setLedgerSearch] = useState('');
  const [ledgerTypeFilter, setLedgerTypeFilter] = useState<'all' | 'offer_letter' | 'certificate' | 'appreciation_certificate'>('all');
  const [ledgerStatusFilter, setLedgerStatusFilter] = useState<'all' | 'valid' | 'revoked'>('all');
  const [loadingLedger, setLoadingLedger] = useState(false);
  const [previewIssuedDoc, setPreviewIssuedDoc] = useState<IssuedDocumentRecord | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<IssuedDocumentRecord | null>(null);
  const [revokeReason, setRevokeReason] = useState('');
  const [busyDocId, setBusyDocId] = useState<string | null>(null);

  useEffect(() => {
    if (initialDomainId) {
      setSelectedDomainId(initialDomainId);
      setWorkspaceMode('studio');
    }
  }, [initialDomainId]);

  useEffect(() => {
    const unsub = dataService.subscribeDocumentTemplates(setTemplates);
    return () => unsub();
  }, []);

  const loadIssuedLedger = async () => {
    setLoadingLedger(true);
    try {
      const list = await dataService.getAllIssuedDocumentsAdmin();
      setIssuedDocs(list);
    } catch {
      // ignore initial offline read
    } finally {
      setLoadingLedger(false);
    }
  };

  useEffect(() => {
    loadIssuedLedger();
  }, []);

  // Merge catalog domains + any custom domainIds present in templates
  const allDomains = useMemo(() => {
    const map = new Map<string, { id: string; name: string }>();
    domains.forEach((d) => map.set(d.id, { id: d.id, name: d.name }));
    templates.forEach((t) => {
      if (!map.has(t.domainId)) {
        map.set(t.domainId, { id: t.domainId, name: t.domainName });
      }
    });
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [domains, templates]);

  const filteredDomains = useMemo(() => {
    const q = domainSearch.trim().toLowerCase();
    if (!q) return allDomains;
    return allDomains.filter(
      (d) => d.name.toLowerCase().includes(q) || d.id.toLowerCase().includes(q)
    );
  }, [allDomains, domainSearch]);

  const selectedDomainInfo = useMemo(() => {
    return (
      allDomains.find((d) => d.id === selectedDomainId) ||
      allDomains[0] || { id: 'ai-ml', name: 'Artificial Intelligence and Machine Learning' }
    );
  }, [allDomains, selectedDomainId]);

  // Synchronize editor draft when domain, docType, or loaded templates change
  useEffect(() => {
    const existing = templates.find(
      (t) => t.domainId === selectedDomainInfo.id && t.documentType === docType
    );
    const resolved =
      existing || buildDefaultTemplateForDomain(selectedDomainInfo, docType);
    setDraft(resolved);
    setTermsInput((resolved.termsList || []).join('\n'));
  }, [selectedDomainInfo, docType, templates]);

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    setSaving(true);
    setStatusMessage(null);
    try {
      const parsedTerms = termsInput
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
      const saved = await dataService.saveDocumentTemplate({
        ...draft,
        termsList: parsedTerms,
      });
      setDraft(saved);
      setStatusMessage({
        type: 'ok',
        text: `Published ${saved.domainName} (${docType === 'offer_letter' ? 'Offer Letter' : 'Certificate'}) Template v${saved.version}. Historical documents retain their original snapshots.`,
      });
    } catch (err: any) {
      setStatusMessage({
        type: 'err',
        text: err?.message || 'Unable to save document template.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async () => {
    if (!draft) return;
    setSaving(true);
    setStatusMessage(null);
    try {
      const updated = await dataService.toggleDocumentTemplateStatus(
        draft.id,
        !draft.isActive
      );
      setDraft(updated);
      setStatusMessage({
        type: 'ok',
        text: `Template ${updated.id} is now ${updated.isActive ? 'ACTIVE' : 'INACTIVE'}.`,
      });
    } catch (err: any) {
      setStatusMessage({
        type: 'err',
        text: err?.message || 'Could not update template status.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleCreateDynamicDomain = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newDomainName.trim();
    if (!cleanName) return;
    setCreatingDomain(true);
    setStatusMessage(null);
    try {
      const slug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      await dataService.saveDomain({
        id: slug,
        name: cleanName,
        slug,
        description: newDomainDesc.trim() || `Virtual internship track in ${cleanName}.`,
        icon: 'Code2',
        color: 'from-blue-600 to-indigo-600',
        isActive: true,
        durationDays: 30,
        createdAt: new Date().toISOString(),
      });
      await dataService.seedDomainDocumentTemplates(slug, cleanName);
      setSelectedDomainId(slug);
      setShowAddDomain(false);
      setNewDomainName('');
      setNewDomainDesc('');
      setStatusMessage({
        type: 'ok',
        text: `Created "${cleanName}" and initialized dedicated Offer Letter & Certificate templates.`,
      });
    } catch (err: any) {
      setStatusMessage({
        type: 'err',
        text: err?.message || 'Failed to add dynamic domain.',
      });
    } finally {
      setCreatingDomain(false);
    }
  };

  const handleConfirmRevoke = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!revokeTarget || revokeReason.trim().length < 3) return;
    setBusyDocId(revokeTarget.documentId);
    setStatusMessage(null);
    try {
      const updated = await dataService.revokeIssuedDocument(
        revokeTarget.documentId,
        revokeReason.trim()
      );
      setIssuedDocs((prev) =>
        prev.map((d) => (d.documentId === updated.documentId ? updated : d))
      );
      setRevokeTarget(null);
      setRevokeReason('');
      setStatusMessage({
        type: 'ok',
        text: `Revoked ${updated.documentId}. Public QR verification now reflects REVOKED status.`,
      });
    } catch (err: any) {
      setStatusMessage({
        type: 'err',
        text: err?.message || 'Revocation failed.',
      });
    } finally {
      setBusyDocId(null);
    }
  };

  const handleReissueDoc = async (docRec: IssuedDocumentRecord) => {
    setBusyDocId(docRec.documentId);
    setStatusMessage(null);
    try {
      const reissued = await dataService.reissueIssuedDocument(
        docRec.documentId,
        `Admin reissued using latest active template`
      );
      await loadIssuedLedger();
      setStatusMessage({
        type: 'ok',
        text: `Issued replacement credential ${reissued.documentId} (Template v${reissued.templateVersion}).`,
      });
    } catch (err: any) {
      setStatusMessage({
        type: 'err',
        text: err?.message || 'Reissue failed.',
      });
    } finally {
      setBusyDocId(null);
    }
  };

  const samplePreviewDocument: IssuedDocumentRecord | null = useMemo(() => {
    if (!draft) return null;
    const prefix = draft.theme.codePrefix || 'VI';
    const sampleId =
      draft.documentType === 'offer_letter'
        ? `VI-OFF-2026-${prefix}-SAMPLE`
        : `VI-CERT-2026-${prefix}-SAMPLE`;
    return {
      id: sampleId,
      documentId: sampleId,
      documentType: draft.documentType === 'offer_letter' ? 'offer_letter' : 'certificate',
      userId: 'sample_preview',
      studentName: 'Aarav Sharma (Sample Intern)',
      studentIdentifier: 'VI-INT-2026-DEMO01',
      internshipId: `sample_${draft.domainId}`,
      domainId: draft.domainId,
      domainName: draft.domainName,
      roleTitle: draft.roleTitle,
      templateId: draft.id,
      templateVersion: draft.version,
      templateSnapshot: {
        templateId: draft.id,
        templateVersion: draft.version,
        roleTitle: draft.roleTitle,
        headline: draft.headline,
        subheadline: draft.subheadline,
        introText: draft.introText,
        bodyText: draft.bodyText,
        termsOrCitation: draft.termsOrCitation,
        termsList: termsInput
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean),
        signatoryName: draft.signatoryName,
        signatoryTitle: draft.signatoryTitle,
        signatoryDepartment: draft.signatoryDepartment,
        theme: { ...draft.theme },
      },
      issueDate: 'May 15, 2026',
      startDate: 'May 15, 2026',
      endDate: 'Jun 14, 2026',
      completionDate: 'Jun 14, 2026',
      durationLabel: '30 Days (1 Month)',
      grade: 'Distinction',
      status: 'valid',
      verificationUrl: `/?verify=${sampleId}`,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  }, [draft, termsInput]);

  const filteredIssuedDocs = useMemo(() => {
    const q = ledgerSearch.trim().toLowerCase();
    return issuedDocs.filter((d) => {
      if (ledgerTypeFilter !== 'all' && d.documentType !== ledgerTypeFilter) return false;
      if (ledgerStatusFilter !== 'all' && d.status !== ledgerStatusFilter) return false;
      if (!q) return true;
      return (
        d.documentId.toLowerCase().includes(q) ||
        d.studentName.toLowerCase().includes(q) ||
        d.domainName.toLowerCase().includes(q) ||
        d.studentIdentifier.toLowerCase().includes(q)
      );
    });
  }, [issuedDocs, ledgerSearch, ledgerTypeFilter, ledgerStatusFilter]);

  const activeTemplateCount = templates.filter((t) => t.isActive !== false).length;
  const revokedCount = issuedDocs.filter((d) => d.status === 'revoked').length;

  return (
    <div className="space-y-6">
      {/* Top Overview Strip */}
      <div className="bg-white rounded-2xl border border-[#E0DFDC] p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="font-bold text-lg text-[#191919]">
              Domain Offer Letters & Certificate Template Studio
            </h2>
            <p className="text-xs text-[#666666] mt-0.5">
              Configure distinct domain branding across all {allDomains.length} tracks and manage issued verifiable credentials
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setWorkspaceMode('studio')}
              className={`px-4 py-2 rounded-full text-xs font-semibold cursor-pointer ${
                workspaceMode === 'studio'
                  ? 'bg-[#0A66C2] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              Template Studio ({templates.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setWorkspaceMode('ledger');
                loadIssuedLedger();
              }}
              className={`px-4 py-2 rounded-full text-xs font-semibold cursor-pointer ${
                workspaceMode === 'ledger'
                  ? 'bg-[#0A66C2] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              Issued Documents Ledger ({issuedDocs.length})
            </button>
            <button
              type="button"
              onClick={() => setShowAddDomain(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Domain & Templates
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-100">
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
            <p className="text-[11px] font-semibold text-slate-500">Domains Covered</p>
            <p className="text-lg font-extrabold text-slate-900 tabular-nums mt-0.5">
              {allDomains.length}
            </p>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
            <p className="text-[11px] font-semibold text-slate-500">Active Templates</p>
            <p className="text-lg font-extrabold text-[#0A66C2] tabular-nums mt-0.5">
              {activeTemplateCount} / {templates.length}
            </p>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
            <p className="text-[11px] font-semibold text-slate-500">Issued Credentials</p>
            <p className="text-lg font-extrabold text-emerald-700 tabular-nums mt-0.5">
              {issuedDocs.length}
            </p>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
            <p className="text-[11px] font-semibold text-slate-500">Revoked Credentials</p>
            <p className="text-lg font-extrabold text-rose-700 tabular-nums mt-0.5">
              {revokedCount}
            </p>
          </div>
        </div>

        {statusMessage && (
          <div
            className={`p-3.5 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 ${
              statusMessage.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            <div className="flex items-center gap-2">
              {statusMessage.type === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" />
              )}
              <span>{statusMessage.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setStatusMessage(null)}
              className="p-1 rounded hover:bg-black/5 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* MODE 1: TEMPLATE STUDIO */}
      {workspaceMode === 'studio' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Domain Rail */}
          <div className="lg:col-span-4 bg-white rounded-2xl border border-[#E0DFDC] p-4 space-y-3 h-fit">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={domainSearch}
                onChange={(e) => setDomainSearch(e.target.value)}
                placeholder="Filter domains..."
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-[#0A66C2]"
              />
            </div>

            <div className="max-h-[640px] overflow-y-auto space-y-1.5 pr-1">
              {filteredDomains.map((dom) => {
                const offerTpl = templates.find(
                  (t) => t.domainId === dom.id && t.documentType === 'offer_letter'
                );
                const certTpl = templates.find(
                  (t) => t.domainId === dom.id && t.documentType === 'certificate'
                );
                const isSelected = selectedDomainInfo.id === dom.id;
                const dotColor = getSafeThemeColor(
                  offerTpl?.theme?.primaryColor || certTpl?.theme?.primaryColor,
                  '#0A66C2'
                );

                return (
                  <button
                    key={dom.id}
                    type="button"
                    onClick={() => setSelectedDomainId(dom.id)}
                    className={`w-full text-left p-3 rounded-xl border transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-blue-50/70 border-[#0A66C2]'
                        : 'bg-white border-slate-200/80 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          style={{ backgroundColor: dotColor }}
                          className="w-3 h-3 rounded-full shrink-0"
                        />
                        <span className="font-bold text-xs text-slate-900 truncate">
                          {dom.name}
                        </span>
                      </div>
                      <span className="text-[10px] font-mono text-slate-500 shrink-0">
                        {offerTpl?.theme?.codePrefix || 'VI'}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 mt-1.5 pl-5 text-[10px] text-slate-500 tabular-nums">
                      <span>
                        Offer v{offerTpl?.version || 1} ({offerTpl?.isActive === false ? 'Off' : 'On'})
                      </span>
                      <span>·</span>
                      <span>
                        Cert v{certTpl?.version || 1} ({certTpl?.isActive === false ? 'Off' : 'On'})
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right Editor + Live Preview */}
          <div className="lg:col-span-8 space-y-6">
            {draft && (
              <form
                onSubmit={handleSaveTemplate}
                className="bg-white rounded-2xl border border-[#E0DFDC] p-5 sm:p-6 space-y-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
                  <div className="flex items-center gap-3">
                    <div className="w-11 h-11 rounded-xl bg-slate-50 border border-slate-200 p-1.5 shrink-0">
                      <DomainEmblemArt
                        emblemKey={draft.theme.emblemKey}
                        primaryColor={draft.theme.primaryColor}
                        secondaryColor={draft.theme.secondaryColor}
                        className="w-full h-full"
                      />
                    </div>
                    <div>
                      <h3 className="font-bold text-base text-slate-900">{draft.domainName}</h3>
                      <p className="text-xs text-slate-500">
                        Template ID: <span className="font-mono">{draft.id}</span> · Version{' '}
                        <span className="font-bold text-slate-800">v{draft.version}</span>
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setDocType('offer_letter')}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer ${
                        docType === 'offer_letter'
                          ? 'bg-[#0A66C2] text-white'
                          : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      <FileText className="w-3.5 h-3.5" /> Offer Letter
                    </button>
                    <button
                      type="button"
                      onClick={() => setDocType('certificate')}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer ${
                        docType === 'certificate'
                          ? 'bg-[#0A66C2] text-white'
                          : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      <Award className="w-3.5 h-3.5" /> Certificate
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowLivePreview((p) => !p)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" /> {showLivePreview ? 'Hide Preview' : 'Live Preview'}
                    </button>
                  </div>
                </div>

                {/* Branding & Vector Styling Controls */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Primary Accent Color
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={getSafeThemeColor(draft.theme.primaryColor, '#0A66C2')}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            theme: { ...draft.theme, primaryColor: e.target.value },
                          })
                        }
                        className="w-9 h-9 rounded border border-slate-200 cursor-pointer"
                      />
                      <input
                        type="text"
                        value={draft.theme.primaryColor}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            theme: { ...draft.theme, primaryColor: e.target.value },
                          })
                        }
                        className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-mono"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Secondary Highlight
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={getSafeThemeColor(draft.theme.secondaryColor, '#06B6D4')}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            theme: { ...draft.theme, secondaryColor: e.target.value },
                          })
                        }
                        className="w-9 h-9 rounded border border-slate-200 cursor-pointer"
                      />
                      <input
                        type="text"
                        value={draft.theme.secondaryColor}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            theme: { ...draft.theme, secondaryColor: e.target.value },
                          })
                        }
                        className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-mono"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Header Tint Surface
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={getSafeThemeColor(draft.theme.surfaceTint, '#EFF6FF')}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            theme: { ...draft.theme, surfaceTint: e.target.value },
                          })
                        }
                        className="w-9 h-9 rounded border border-slate-200 cursor-pointer"
                      />
                      <input
                        type="text"
                        value={draft.theme.surfaceTint}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            theme: { ...draft.theme, surfaceTint: e.target.value },
                          })
                        }
                        className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-mono"
                      />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="lg:col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Vector Pattern Graphic
                    </label>
                    <select
                      value={draft.theme.patternStyle}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          theme: {
                            ...draft.theme,
                            patternStyle: e.target.value as DocumentPatternStyle,
                          },
                        })
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs bg-white"
                    >
                      {DOCUMENT_PATTERN_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Domain Emblem
                    </label>
                    <select
                      value={draft.theme.emblemKey}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          theme: {
                            ...draft.theme,
                            emblemKey: e.target.value as DocumentEmblemKey,
                          },
                        })
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs bg-white"
                    >
                      {DOCUMENT_EMBLEM_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      ID Code Prefix
                    </label>
                    <input
                      type="text"
                      maxLength={6}
                      value={draft.theme.codePrefix}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          theme: {
                            ...draft.theme,
                            codePrefix: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''),
                          },
                        })
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-mono"
                    />
                  </div>
                </div>

                {/* Role & Copy Inputs */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Appointed Role Title
                    </label>
                    <input
                      type="text"
                      required
                      value={draft.roleTitle}
                      onChange={(e) => setDraft({ ...draft, roleTitle: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Header Badge Label
                    </label>
                    <input
                      type="text"
                      value={draft.theme.badgeText}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          theme: { ...draft.theme, badgeText: e.target.value },
                        })
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Document Headline
                    </label>
                    <input
                      type="text"
                      required
                      value={draft.headline}
                      onChange={(e) => setDraft({ ...draft, headline: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Subheadline / Track Focus
                    </label>
                    <input
                      type="text"
                      value={draft.subheadline}
                      onChange={(e) => setDraft({ ...draft, subheadline: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Opening / Citation Intro
                  </label>
                  <textarea
                    rows={2}
                    value={draft.introText}
                    onChange={(e) => setDraft({ ...draft, introText: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    {docType === 'offer_letter'
                      ? 'Offer Body Paragraph'
                      : 'Completion Achievement Citation'}
                  </label>
                  <textarea
                    rows={3}
                    value={draft.bodyText}
                    onChange={(e) => setDraft({ ...draft, bodyText: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      {docType === 'offer_letter'
                        ? 'Terms Section Title'
                        : 'Honors Ribbon Caption'}
                    </label>
                    <input
                      type="text"
                      value={draft.termsOrCitation}
                      onChange={(e) => setDraft({ ...draft, termsOrCitation: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Authorized Signatory Name
                    </label>
                    <input
                      type="text"
                      required
                      value={draft.signatoryName}
                      onChange={(e) => setDraft({ ...draft, signatoryName: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Signatory Title
                    </label>
                    <input
                      type="text"
                      required
                      value={draft.signatoryTitle}
                      onChange={(e) => setDraft({ ...draft, signatoryTitle: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Issuing Department
                    </label>
                    <input
                      type="text"
                      value={draft.signatoryDepartment}
                      onChange={(e) => setDraft({ ...draft, signatoryDepartment: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Bullet Terms / Conditions (one item per line)
                  </label>
                  <textarea
                    rows={3}
                    value={termsInput}
                    onChange={(e) => setTermsInput(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleToggleActive}
                    className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold cursor-pointer ${
                      draft.isActive
                        ? 'bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100'
                        : 'bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100'
                    }`}
                  >
                    <Power className="w-3.5 h-3.5" />
                    {draft.isActive ? 'Deactivate Template' : 'Activate Template'}
                  </button>

                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {saving ? 'Saving Version...' : `Save & Publish v${draft.version + 1}`}
                  </button>
                </div>
              </form>
            )}

            {showLivePreview && samplePreviewDocument && (
              <div className="bg-slate-100/80 rounded-2xl border border-slate-200 p-4 sm:p-6">
                <OfficialDocumentPreview
                  documentRecord={samplePreviewDocument}
                  isTemplateSample
                  compact
                />
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODE 2: ISSUED DOCUMENTS LEDGER */}
      {workspaceMode === 'ledger' && (
        <div className="bg-white rounded-2xl border border-[#E0DFDC] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={ledgerSearch}
                  onChange={(e) => setLedgerSearch(e.target.value)}
                  placeholder="Search ID, student, domain..."
                  className="pl-8 pr-3 py-1.5 rounded-full border border-slate-200 text-xs w-56"
                />
              </div>
              <select
                value={ledgerTypeFilter}
                onChange={(e) => setLedgerTypeFilter(e.target.value as any)}
                className="px-3 py-1.5 rounded-full border border-slate-200 text-xs bg-white"
              >
                <option value="all">All Types</option>
                <option value="offer_letter">Offer Letters</option>
                <option value="certificate">Completion Certificates</option>
                <option value="appreciation_certificate">Appreciation Letters</option>
              </select>
              <select
                value={ledgerStatusFilter}
                onChange={(e) => setLedgerStatusFilter(e.target.value as any)}
                className="px-3 py-1.5 rounded-full border border-slate-200 text-xs bg-white"
              >
                <option value="all">All Statuses</option>
                <option value="valid">Valid Only</option>
                <option value="revoked">Revoked Only</option>
              </select>
            </div>

            <button
              type="button"
              disabled={loadingLedger}
              onClick={loadIssuedLedger}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingLedger ? 'animate-spin' : ''}`} />
              Refresh Ledger
            </button>
          </div>

          {filteredIssuedDocs.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl">
              No issued documents match your current filters.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                    <th className="py-2.5 px-3">Document ID</th>
                    <th className="py-2.5 px-3">Recipient</th>
                    <th className="py-2.5 px-3">Domain & Type</th>
                    <th className="py-2.5 px-3">Version</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredIssuedDocs.map((docItem) => {
                    const isBusy = busyDocId === docItem.documentId;
                    return (
                      <tr key={docItem.documentId} className="hover:bg-slate-50/60">
                        <td className="py-3 px-3 font-mono font-bold text-slate-900 tabular-nums">
                          {docItem.documentId}
                        </td>
                        <td className="py-3 px-3">
                          <p className="font-semibold text-slate-900">{docItem.studentName}</p>
                          <p className="text-[11px] font-mono text-slate-500">{docItem.studentIdentifier}</p>
                        </td>
                        <td className="py-3 px-3">
                          <p className="font-semibold text-slate-800">{docItem.domainName}</p>
                          <p className="text-[11px] text-slate-500">
                            {getDocumentTypeLabel(docItem.documentType)}
                          </p>
                        </td>
                        <td className="py-3 px-3 tabular-nums font-semibold text-slate-700">
                          v{docItem.templateVersion}
                        </td>
                        <td className="py-3 px-3">
                          <span
                            className={`inline-block px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                              docItem.status === 'valid'
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-red-50 text-red-700'
                            }`}
                          >
                            {docItem.status.toUpperCase()}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setPreviewIssuedDoc(docItem)}
                              className="px-2.5 py-1 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold cursor-pointer"
                            >
                              Preview / PDF
                            </button>
                            {docItem.status === 'valid' && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => {
                                  setRevokeTarget(docItem);
                                  setRevokeReason('');
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-50 hover:bg-rose-100 text-rose-700 font-semibold cursor-pointer"
                              >
                                <Ban className="w-3 h-3" /> Revoke
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleReissueDoc(docItem)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-blue-50 hover:bg-blue-100 text-[#0A66C2] font-semibold cursor-pointer"
                            >
                              <RotateCcw className="w-3 h-3" /> Reissue
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ADD DYNAMIC DOMAIN & TEMPLATES MODAL */}
      {showAddDomain && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <form
            onSubmit={handleCreateDynamicDomain}
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md p-5 sm:p-6 space-y-4 my-auto max-h-[90dvh] overflow-y-auto"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-bold text-base text-slate-900">
                Add New Domain & Document Templates
              </h3>
              <button
                type="button"
                onClick={() => setShowAddDomain(false)}
                className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Creates a new internship domain track and automatically initializes dedicated Offer Letter and Certificate templates you can customize right away.
            </p>
            <input
              type="text"
              required
              value={newDomainName}
              onChange={(e) => setNewDomainName(e.target.value)}
              placeholder="Domain Name (e.g. Quantum Computing)"
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-xs"
            />
            <textarea
              rows={3}
              value={newDomainDesc}
              onChange={(e) => setNewDomainDesc(e.target.value)}
              placeholder="Track curriculum overview..."
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-xs"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddDomain(false)}
                className="min-h-[40px] px-4 py-2 rounded-full border border-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creatingDomain}
                className="min-h-[40px] px-5 py-2 rounded-full bg-[#0A66C2] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {creatingDomain ? 'Creating...' : 'Create Domain & Templates'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* REVOKE DOCUMENT MODAL */}
      {revokeTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <form
            onSubmit={handleConfirmRevoke}
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md p-5 sm:p-6 space-y-4 my-auto max-h-[90dvh] overflow-y-auto"
          >
            <h3 className="font-bold text-base text-slate-900">
              Revoke Credential {revokeTarget.documentId}
            </h3>
            <p className="text-xs text-slate-600">
              Revoking immediately marks this document as <span className="font-bold text-red-700">REVOKED</span> on public QR verification while preserving its historical record.
            </p>
            <textarea
              rows={3}
              required
              value={revokeReason}
              onChange={(e) => setRevokeReason(e.target.value)}
              placeholder="Enter official revocation reason..."
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-xs"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRevokeTarget(null)}
                className="min-h-[40px] px-4 py-2 rounded-full border border-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={revokeReason.trim().length < 3 || busyDocId === revokeTarget.documentId}
                className="min-h-[40px] px-5 py-2 rounded-full bg-red-600 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                Confirm Revocation
              </button>
            </div>
          </form>
        </div>
      )}

      {/* FULL PREVIEW MODAL FOR ISSUED DOCUMENT */}
      {previewIssuedDoc && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-slate-100 rounded-2xl border border-slate-200 shadow-2xl w-full max-w-4xl p-4 sm:p-6 my-auto max-h-[90dvh] overflow-y-auto space-y-4">
            <div className="flex items-center justify-between gap-2 no-print">
              <span className="font-bold text-sm text-slate-900 truncate">
                {getDocumentTypeLabel(previewIssuedDoc.documentType)} · {previewIssuedDoc.documentId}
              </span>
              <button
                type="button"
                onClick={() => setPreviewIssuedDoc(null)}
                className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-lg bg-white border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <OfficialDocumentPreview documentRecord={previewIssuedDoc} />
          </div>
        </div>
      )}
    </div>
  );
};
