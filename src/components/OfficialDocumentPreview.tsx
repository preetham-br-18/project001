import React, { useState } from 'react';
import { Download, Printer, ShieldCheck, ShieldAlert } from 'lucide-react';
import { IssuedDocumentRecord } from '../types';
import { getSafeThemeColor } from '../utils/domainDocumentThemes';
import { downloadVirInternDocumentPdf } from '../utils/documentPdfGenerator';
import { getDocumentTypeLabel } from '../utils/documentSecurity';
import { DocumentQrBadge, DomainEmblemArt, DomainPatternArt } from './DomainDocumentArtwork';

export const OfficialDocumentPreview: React.FC<{
  documentRecord: IssuedDocumentRecord;
  isTemplateSample?: boolean;
  showActions?: boolean;
  compact?: boolean;
}> = ({
  documentRecord,
  isTemplateSample = false,
  showActions = true,
  compact = false,
}) => {
  const [downloading, setDownloading] = useState(false);
  const [downloadMsg, setDownloadMsg] = useState('');

  const snap = documentRecord.templateSnapshot;
  const theme = snap.theme;
  const primary = getSafeThemeColor(theme.primaryColor, '#0A66C2');
  const secondary = getSafeThemeColor(theme.secondaryColor, '#06B6D4');
  const surfaceTint = getSafeThemeColor(theme.surfaceTint, '#EFF6FF');
  const isRevoked = documentRecord.status === 'revoked';

  const handleDownloadPdf = async () => {
    setDownloading(true);
    setDownloadMsg('');
    try {
      const savedName = await downloadVirInternDocumentPdf(documentRecord);
      setDownloadMsg(`Saved ${savedName}`);
      setTimeout(() => setDownloadMsg(''), 3000);
    } catch (err: any) {
      setDownloadMsg(err?.message || 'Unable to export PDF.');
    } finally {
      setDownloading(false);
    }
  };

  const renderActionBar = () => {
    if (!showActions) return null;
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4 no-print">
        <div className="flex items-center gap-2 text-xs text-slate-600">
          <span className="font-mono font-semibold text-slate-800">{documentRecord.documentId}</span>
          <span>·</span>
          <span>Template v{documentRecord.templateVersion}</span>
          {isTemplateSample && (
            <>
              <span>·</span>
              <span className="text-amber-700 font-semibold">Sample Template Preview</span>
            </>
          )}
          {downloadMsg && <span className="text-emerald-700 font-semibold">· {downloadMsg}</span>}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={downloading}
            onClick={handleDownloadPdf}
            style={{ backgroundColor: primary }}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-white text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-60"
          >
            <Download className="w-3.5 h-3.5" />
            {downloading ? 'Exporting PDF...' : 'Download High-Res PDF'}
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold transition-colors cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            Print / Save PDF
          </button>
        </div>
      </div>
    );
  };

  if (documentRecord.documentType === 'offer_letter') {
    return (
      <div className="w-full">
        {renderActionBar()}
        <div
          id="printable-offer"
          className={`bg-white border border-slate-200 rounded-xl overflow-hidden shadow-md text-slate-800 relative ${
            compact ? 'text-xs' : 'text-sm'
          }`}
        >
          {/* Top Domain Banner */}
          <div style={{ backgroundColor: surfaceTint }} className="relative overflow-hidden border-b-2" >
            <div style={{ backgroundColor: primary }} className="h-1.5 w-full" />
            <div className="absolute inset-0 pointer-events-none opacity-90">
              <DomainPatternArt
                patternStyle={theme.patternStyle}
                primaryColor={primary}
                secondaryColor={secondary}
              />
            </div>

            <div className={`relative z-10 flex flex-wrap items-start justify-between gap-4 ${compact ? 'p-5' : 'p-7 sm:p-9'}`}>
              <div className="flex items-center gap-3.5">
                <div
                  style={{ backgroundColor: primary }}
                  className="w-12 h-12 rounded-xl text-white font-extrabold text-lg flex items-center justify-center shrink-0 shadow-xs"
                >
                  VI
                </div>
                <div>
                  <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-tight">
                    VirIntern
                  </h1>
                  <p className="text-[10px] sm:text-[11px] uppercase tracking-[0.16em] font-semibold text-slate-600">
                    AI-Powered Internship & Talent Credentialing Platform
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3 text-right ml-auto">
                <div>
                  <p style={{ color: primary }} className="text-[11px] font-bold uppercase tracking-wider">
                    {theme.badgeText || documentRecord.domainName}
                  </p>
                  <p className="font-mono text-xs font-bold text-slate-900 mt-0.5 tabular-nums">
                    {documentRecord.documentId}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                    Issued {documentRecord.issueDate} · v{documentRecord.templateVersion}
                  </p>
                </div>
                <div className="w-12 h-12 rounded-xl bg-white/90 border border-slate-200/80 p-1.5 shrink-0">
                  <DomainEmblemArt
                    emblemKey={theme.emblemKey}
                    primaryColor={primary}
                    secondaryColor={secondary}
                    className="w-full h-full"
                  />
                </div>
              </div>
            </div>
            <div style={{ backgroundColor: primary }} className="h-[2px] w-full" />
          </div>

          {/* Main Offer Letter Body */}
          <div className={`${compact ? 'p-5 space-y-4' : 'p-7 sm:p-10 space-y-6'}`}>
            <div className="border-l-4 pl-4" style={{ borderColor: primary }}>
              <h2
                style={{ color: primary }}
                className={`${compact ? 'text-base' : 'text-xl'} font-extrabold uppercase tracking-wide`}
              >
                {snap.headline}
              </h2>
              {snap.subheadline && (
                <p className="text-xs text-slate-600 mt-0.5 font-medium">{snap.subheadline}</p>
              )}
            </div>

            <div className="space-y-3 leading-relaxed text-slate-700">
              <p>
                Dear <span className="font-bold text-slate-900">{documentRecord.studentName}</span>,
              </p>
              <p>{snap.introText}</p>
            </div>

            {/* Structured Appointment Grid */}
            <div
              style={{ backgroundColor: surfaceTint, borderColor: secondary }}
              className="rounded-xl border p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs"
            >
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Intern Full Name
                </p>
                <p className="font-bold text-slate-900 mt-0.5 text-sm">{documentRecord.studentName}</p>
              </div>
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Student Identifier
                </p>
                <p className="font-mono font-bold text-slate-900 mt-0.5 text-sm tabular-nums">
                  {documentRecord.studentIdentifier}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Internship Domain
                </p>
                <p style={{ color: primary }} className="font-bold mt-0.5 text-sm">
                  {documentRecord.domainName}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Appointed Role Title
                </p>
                <p className="font-bold text-slate-900 mt-0.5 text-sm">{documentRecord.roleTitle}</p>
              </div>
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Duration & Dates
                </p>
                <p className="font-semibold text-slate-800 mt-0.5 tabular-nums">
                  {documentRecord.startDate} to {documentRecord.endDate} ({documentRecord.durationLabel})
                </p>
              </div>
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Format & Milestones
                </p>
                <p className="font-semibold text-slate-800 mt-0.5">
                  Virtual · 5 Sequential Rubric Milestones
                </p>
              </div>
            </div>

            <p className="leading-relaxed text-slate-700">{snap.bodyText}</p>

            {/* Domain Terms */}
            <div className="space-y-2 pt-1">
              <h3 style={{ color: primary }} className="text-xs font-bold uppercase tracking-wider">
                {snap.termsOrCitation || 'Program Terms & Covenants'}
              </h3>
              <ol className="space-y-1.5 text-xs text-slate-600 list-decimal pl-5 leading-relaxed">
                {snap.termsList.map((term, idx) => (
                  <li key={idx}>{term}</li>
                ))}
              </ol>
            </div>

            {/* Footer: Signatory + Status + QR */}
            <div className="pt-6 border-t border-slate-200 flex flex-col sm:flex-row sm:items-end justify-between gap-6">
              <div>
                <p style={{ color: primary }} className="font-serif italic text-2xl">
                  {snap.signatoryName}
                </p>
                <div style={{ backgroundColor: primary }} className="h-[1.5px] w-48 my-1.5" />
                <p className="text-xs font-bold text-slate-900">{snap.signatoryName}</p>
                <p className="text-[11px] text-slate-600">{snap.signatoryTitle}</p>
                <p className="text-[11px] text-slate-500">{snap.signatoryDepartment}</p>
              </div>

              <div className="flex items-center gap-4 sm:justify-end">
                <div className="text-right space-y-1">
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold ${
                      isRevoked
                        ? 'bg-red-50 text-red-700 border border-red-200'
                        : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    }`}
                  >
                    {isRevoked ? <ShieldAlert className="w-3.5 h-3.5" /> : <ShieldCheck className="w-3.5 h-3.5" />}
                    {isRevoked ? 'REVOKED' : 'VERIFIED OFFER'}
                  </span>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    Scan QR to Verify
                  </p>
                  <p className="font-mono text-[10px] text-slate-500">{documentRecord.documentId}</p>
                </div>
                <DocumentQrBadge
                  documentId={documentRecord.documentId}
                  primaryColor={primary}
                  sizePx={compact ? 72 : 88}
                />
              </div>
            </div>
          </div>

          <div style={{ backgroundColor: primary }} className="h-2 w-full" />
        </div>
      </div>
    );
  }

  // COMPLETION OR APPRECIATION CERTIFICATE PREVIEW
  const isAppreciation = documentRecord.documentType === 'appreciation_certificate';
  const headlineText = isAppreciation ? 'Certificate of Appreciation' : snap.headline;

  return (
    <div className="w-full">
      {renderActionBar()}
      <div
        id="printable-certificate"
        style={{ borderColor: primary }}
        className="bg-white border-[6px] rounded-xl p-2 sm:p-3 shadow-lg relative overflow-hidden"
      >
        <div
          style={{ borderColor: secondary }}
          className="border rounded-lg overflow-hidden bg-white relative"
        >
          {/* Top Domain Pattern Header Strip */}
          <div style={{ backgroundColor: surfaceTint }} className="relative overflow-hidden border-b border-slate-200/80">
            <div className="absolute inset-0 pointer-events-none">
              <DomainPatternArt
                patternStyle={theme.patternStyle}
                primaryColor={primary}
                secondaryColor={secondary}
              />
            </div>

            <div className={`relative z-10 flex items-center justify-between gap-4 ${compact ? 'px-5 py-4' : 'px-7 sm:px-10 py-5'}`}>
              <div className="flex items-center gap-3">
                <div
                  style={{ backgroundColor: primary }}
                  className="w-11 h-11 rounded-xl text-white font-extrabold flex items-center justify-center shrink-0"
                >
                  VI
                </div>
                <div>
                  <span className="text-xl font-extrabold text-slate-900 tracking-tight block leading-none">
                    VirIntern
                  </span>
                  <span className="text-[10px] uppercase tracking-[0.16em] text-slate-600 font-semibold">
                    Official Credentialing Authority
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <div className="text-right hidden sm:block">
                  <p style={{ color: primary }} className="text-[11px] font-bold uppercase tracking-wider">
                    {theme.badgeText || documentRecord.domainName}
                  </p>
                  <p className="font-mono text-xs font-bold text-slate-900 tabular-nums">
                    {documentRecord.documentId}
                  </p>
                </div>
                <div className="w-12 h-12 rounded-xl bg-white/90 border border-slate-200 p-1.5 shrink-0">
                  <DomainEmblemArt
                    emblemKey={theme.emblemKey}
                    primaryColor={primary}
                    secondaryColor={secondary}
                    className="w-full h-full"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Center Archival Certificate Body */}
          <div className={`${compact ? 'px-5 py-6 space-y-4' : 'px-7 sm:px-12 py-8 sm:py-10 space-y-5'} text-center`}>
            <div className="space-y-1.5">
              <p
                style={{ color: primary }}
                className="text-xs font-bold tracking-[0.22em] uppercase"
              >
                {headlineText}
              </p>
              <p className="text-xs text-slate-500">{snap.introText}</p>
            </div>

            <div>
              <h2 className="text-3xl sm:text-4xl font-serif font-bold text-slate-900 tracking-tight">
                {documentRecord.studentName}
              </h2>
              <div style={{ backgroundColor: secondary }} className="h-[2px] w-44 mx-auto mt-2.5" />
            </div>

            <p className="max-w-2xl mx-auto text-sm text-slate-600 leading-relaxed">
              {snap.bodyText}{' '}
              <span className="font-bold text-slate-900">{documentRecord.domainName}</span> (
              <span className="font-semibold">{documentRecord.roleTitle}</span>) from{' '}
              <span className="font-semibold tabular-nums">{documentRecord.startDate}</span> to{' '}
              <span className="font-semibold tabular-nums">
                {documentRecord.completionDate || documentRecord.endDate}
              </span>{' '}
              ({documentRecord.durationLabel}).
            </p>

            {/* Citation / Honors Ribbon */}
            <div
              style={{ backgroundColor: surfaceTint, color: primary }}
              className="inline-block px-5 py-2 rounded-lg text-xs font-bold tracking-wide"
            >
              {snap.termsOrCitation || snap.subheadline || '100% Verified Milestone Completion'}
            </div>

            {/* Footer Grid: Signatory | Credential Metadata | QR */}
            <div className="pt-6 border-t border-slate-200 grid grid-cols-1 md:grid-cols-12 gap-5 items-end text-left">
              <div className="md:col-span-4">
                <p style={{ color: primary }} className="font-serif italic text-xl">
                  {snap.signatoryName}
                </p>
                <div style={{ backgroundColor: primary }} className="h-[1.5px] w-40 my-1" />
                <p className="text-xs font-bold text-slate-900">{snap.signatoryName}</p>
                <p className="text-[11px] text-slate-600">{snap.signatoryTitle}</p>
              </div>

              <div className="md:col-span-5 grid grid-cols-2 gap-3 text-xs">
                <div>
                  <p className="text-[10px] text-slate-400 uppercase font-semibold">Credential ID</p>
                  <p className="font-mono font-bold text-slate-900 mt-0.5 tabular-nums">
                    {documentRecord.documentId}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] text-slate-400 uppercase font-semibold">Student ID</p>
                  <p className="font-mono font-semibold text-slate-700 mt-0.5 tabular-nums">
                    {documentRecord.studentIdentifier}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] text-slate-400 uppercase font-semibold">Issue Date</p>
                  <p className="font-bold text-slate-900 mt-0.5 tabular-nums">
                    {documentRecord.issueDate}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] text-slate-400 uppercase font-semibold">Status & Version</p>
                  <p
                    className={`font-bold mt-0.5 ${
                      isRevoked ? 'text-red-700' : 'text-emerald-700'
                    }`}
                  >
                    {documentRecord.status.toUpperCase()} · v{documentRecord.templateVersion}
                  </p>
                </div>
              </div>

              <div className="md:col-span-3 flex items-center md:justify-end gap-2.5">
                <div className="text-right">
                  <p style={{ color: primary }} className="text-[10px] font-bold uppercase">
                    QR Verified
                  </p>
                  <p className="text-[10px] text-slate-500">
                    {getDocumentTypeLabel(documentRecord.documentType).split(' ')[0]}
                  </p>
                </div>
                <DocumentQrBadge
                  documentId={documentRecord.documentId}
                  primaryColor={primary}
                  sizePx={compact ? 64 : 76}
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
