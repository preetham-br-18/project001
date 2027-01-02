import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  RotateCw,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { AmbassadorDocumentRecord } from '../types';
import {
  downloadIdCardPdf,
  downloadIdCardPng,
  renderIdCardBackDataUrl,
  renderIdCardFrontDataUrl,
} from '../utils/ambassadorDocumentExport';
import { formatDocumentDisplayDate } from '../utils/ambassadorUtils';

interface AmbassadorIdCardModalProps {
  doc: AmbassadorDocumentRecord;
  photoUrlOverride?: string;
  onClose: () => void;
}

export const AmbassadorIdCardModal: React.FC<AmbassadorIdCardModalProps> = ({
  doc,
  photoUrlOverride,
  onClose,
}) => {
  const [side, setSide] = useState<'front' | 'back'>('front');
  const [frontUrl, setFrontUrl] = useState<string | null>(null);
  const [backUrl, setBackUrl] = useState<string | null>(null);
  const [rendering, setRendering] = useState(true);
  const [downloading, setDownloading] = useState<'png' | 'pdf' | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    setRendering(true);
    Promise.all([
      renderIdCardFrontDataUrl(doc, photoUrlOverride),
      renderIdCardBackDataUrl(doc),
    ])
      .then(([f, b]) => {
        if (!active) return;
        setFrontUrl(f);
        setBackUrl(b);
      })
      .finally(() => {
        if (active) setRendering(false);
      });
    return () => {
      active = false;
    };
  }, [doc, photoUrlOverride]);

  const handleDownloadPng = async () => {
    setDownloading('png');
    try {
      await downloadIdCardPng(doc, photoUrlOverride);
    } finally {
      setDownloading(null);
    }
  };

  const handleDownloadPdf = async () => {
    setDownloading('pdf');
    try {
      await downloadIdCardPdf(doc, photoUrlOverride);
    } finally {
      setDownloading(null);
    }
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(doc.verificationUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {}
  };

  const isRevoked = doc.status === 'revoked';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 bg-[#0B1F3A] text-white">
          <div className="flex items-center gap-3">
            {isRevoked ? (
              <ShieldAlert className="w-5 h-5 text-red-400" />
            ) : (
              <ShieldCheck className="w-5 h-5 text-sky-400" />
            )}
            <div>
              <h3 className="text-base font-bold leading-tight">
                Digital Ambassador ID Card
              </h3>
              <p className="text-xs text-sky-200/90">
                CR80 Standard (85.6 × 54 mm) · {doc.serialNumber} · v{doc.version}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors"
            aria-label="Close preview"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 bg-slate-50">
          {isRevoked && (
            <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 mt-0.5 shrink-0 text-red-600" />
              <div>
                <span className="font-semibold">This ID Card has been revoked.</span>{' '}
                {doc.revokedReason ? `Reason: ${doc.revokedReason}` : ''}
              </div>
            </div>
          )}

          {/* Side switcher */}
          <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
            <div className="inline-flex rounded-lg border border-slate-200 bg-white p-1">
              <button
                type="button"
                onClick={() => setSide('front')}
                className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                  side === 'front'
                    ? 'bg-[#0B1F3A] text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Front Side
              </button>
              <button
                type="button"
                onClick={() => setSide('back')}
                className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                  side === 'back'
                    ? 'bg-[#0B1F3A] text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Back Side
              </button>
            </div>
            <button
              type="button"
              onClick={() => setSide((s) => (s === 'front' ? 'back' : 'front'))}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0A66C2] hover:text-[#084c92]"
            >
              <RotateCw className="w-3.5 h-3.5" />
              Flip Card
            </button>
          </div>

          {/* CR80 Preview Frame */}
          <div className="mx-auto w-full max-w-[600px] aspect-[85.6/54] rounded-2xl overflow-hidden shadow-xl border border-slate-200 bg-[#0B1F3A] flex items-center justify-center">
            {rendering ? (
              <div className="flex flex-col items-center gap-2 text-sky-200">
                <Loader2 className="w-6 h-6 animate-spin" />
                <span className="text-xs font-medium">Rendering official CR80 card…</span>
              </div>
            ) : side === 'front' && frontUrl ? (
              <img
                src={frontUrl}
                alt={`VirIntern Digital ID Card Front for ${doc.name}`}
                className="w-full h-full object-cover"
              />
            ) : backUrl ? (
              <img
                src={backUrl}
                alt={`VirIntern Digital ID Card Back for ${doc.name}`}
                className="w-full h-full object-cover"
              />
            ) : null}
          </div>

          {/* Metadata row */}
          <div className="mt-5 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="rounded-xl bg-white border border-slate-200 px-3.5 py-2.5">
              <div className="text-slate-500 font-medium">Ambassador ID</div>
              <div className="font-mono font-bold text-slate-900 mt-0.5">{doc.ambassadorId}</div>
            </div>
            <div className="rounded-xl bg-white border border-slate-200 px-3.5 py-2.5">
              <div className="text-slate-500 font-medium">Cohort & Validity</div>
              <div className="font-semibold text-slate-900 mt-0.5">
                {doc.cohortName} ({formatDocumentDisplayDate(doc.validUntil)})
              </div>
            </div>
            <div className="rounded-xl bg-white border border-slate-200 px-3.5 py-2.5">
              <div className="text-slate-500 font-medium">Status</div>
              <div
                className={`font-bold uppercase mt-0.5 ${
                  doc.status === 'active'
                    ? 'text-emerald-700'
                    : doc.status === 'revoked'
                    ? 'text-red-700'
                    : 'text-amber-700'
                }`}
              >
                {doc.status}
              </div>
            </div>
          </div>

          {/* Verification Link Bar */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white border border-slate-200 px-3.5 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Public Verification URL
              </div>
              <div className="text-xs font-mono text-slate-800 truncate">{doc.verificationUrl}</div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopyLink}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
              <a
                href={`/verify-ambassador/${encodeURIComponent(doc.ambassadorId)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#BFDBFE] bg-[#F0F7FF] px-2.5 py-1.5 text-xs font-semibold text-[#0A66C2] hover:bg-sky-100"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Verify
              </a>
            </div>
          </div>
        </div>

        {/* Footer actions */}
        <div className="flex flex-wrap items-center justify-end gap-2.5 px-5 py-4 bg-white border-t border-slate-200">
          <button
            type="button"
            onClick={handleDownloadPng}
            disabled={rendering || downloading !== null}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60"
          >
            {downloading === 'png' ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Download className="w-4 h-4" />
            )}
            Download PNG
          </button>
          <button
            type="button"
            onClick={handleDownloadPdf}
            disabled={rendering || downloading !== null}
            className="inline-flex items-center gap-2 rounded-xl bg-[#0A66C2] px-4 py-2 text-sm font-semibold text-white hover:bg-[#084c92] disabled:opacity-60"
          >
            {downloading === 'pdf' ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <FileText className="w-4 h-4" />
            )}
            Download PDF (CR80)
          </button>
        </div>
      </div>
    </div>
  );
};
