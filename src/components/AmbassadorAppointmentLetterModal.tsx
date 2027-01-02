import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  Award,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  Printer,
  QrCode,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { AmbassadorDocumentRecord, AmbassadorProgramSettings } from '../types';
import {
  downloadAmbassadorQrPng,
  downloadAppointmentLetterPdf,
} from '../utils/ambassadorDocumentExport';
import { DEFAULT_AMBASSADOR_SETTINGS, formatDocumentDisplayDate } from '../utils/ambassadorUtils';
import { VIRINTERN_LOGO_ICON_PATH } from './VirInternLogo';

interface AmbassadorAppointmentLetterModalProps {
  doc: AmbassadorDocumentRecord;
  settings?: Partial<AmbassadorProgramSettings>;
  onClose: () => void;
}

export const AmbassadorAppointmentLetterModal: React.FC<AmbassadorAppointmentLetterModalProps> = ({
  doc,
  settings,
  onClose,
}) => {
  const [downloading, setDownloading] = useState<'pdf' | 'qr' | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [qrUrl, setQrUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(doc.verificationUrl, {
      errorCorrectionLevel: 'H',
      margin: 2,
      width: 240,
      color: { dark: '#08182E', light: '#FFFFFF' },
    })
      .then((url) => {
        if (active) setQrUrl(url);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [doc.verificationUrl]);

  const handleDownloadPdf = async () => {
    setDownloading('pdf');
    setDownloadError(null);
    try {
      await downloadAppointmentLetterPdf(doc, settings);
    } catch (err: any) {
      setDownloadError(err?.message || 'Unable to generate PDF. Please try again.');
    } finally {
      setDownloading(null);
    }
  };

  const handleDownloadQr = async () => {
    setDownloading('qr');
    try {
      await downloadAmbassadorQrPng(doc.ambassadorId, doc.verificationUrl);
    } finally {
      setDownloading(null);
    }
  };

  const programName =
    settings?.programName ||
    DEFAULT_AMBASSADOR_SETTINGS.programName ||
    'VirIntern Student Ambassador Program 2027';
  const durationMonths = Number(
    settings?.durationMonths ?? DEFAULT_AMBASSADOR_SETTINGS.durationMonths ?? 3
  );
  const programDuration = `${durationMonths} Month${durationMonths === 1 ? '' : 's'}`;
  const programMode = settings?.programModel || DEFAULT_AMBASSADOR_SETTINGS.programModel || 'Hybrid';
  const commissionPercent = Number(
    settings?.commissionPercent ?? DEFAULT_AMBASSADOR_SETTINGS.commissionPercent ?? 10
  );
  const minWithdrawalInr = Number(
    settings?.minWithdrawalInr ?? DEFAULT_AMBASSADOR_SETTINGS.minWithdrawalInr ?? 500
  );

  const signatoryName =
    doc.signatoryName || settings?.authorizedSignatoryName || 'Preetham B R';
  const signatoryTitle =
    doc.signatoryTitle || settings?.authorizedSignatoryTitle || 'CEO of VirIntern';
  const signatoryNote = doc.signatoryNote ?? settings?.authorizedSignatoryNote ?? '';
  const isRevoked = doc.status === 'revoked';

  const appointmentStatusLabel = isRevoked
    ? 'Revoked'
    : doc.status === 'superseded'
    ? 'Superseded (Archived)'
    : 'Approved & Active';

  const appointmentDetails: Array<[string, string, boolean?]> = [
    ['Appointment Ref. No.', doc.serialNumber, true],
    ['Full Name', doc.name, false],
    ['Ambassador ID', doc.ambassadorId, true],
    ['Official Designation', doc.designation || 'Student Ambassador', false],
    ['College / Institution', doc.college, false],
    ['Department / Branch', doc.department || doc.university || '—', false],
    ['Program Commencement', formatDocumentDisplayDate(doc.validFrom), false],
    ['Program Completion', formatDocumentDisplayDate(doc.validUntil), false],
    ['Program Duration', programDuration, false],
    ['Program Mode', programMode, false],
    ['Appointment Status', appointmentStatusLabel, false],
    ['Assigned Referral Code', doc.referralCode, true],
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-2.5 sm:p-5 overflow-y-auto print:static print:inset-auto print:block print:bg-white print:p-0 print:overflow-visible"
      onClick={onClose}
    >
      <style>{`
        @media print {
          @page { size: A4 portrait; margin: 0; }
          html, body {
            width: 210mm;
            height: auto !important;
            overflow: visible !important;
            margin: 0 !important;
            padding: 0 !important;
            background: #ffffff !important;
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
          }
        }
      `}</style>
      <div
        className="w-full max-w-[820px] max-h-[94vh] flex flex-col rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden print:block print:max-h-none print:max-w-none print:w-[210mm] print:shadow-none print:border-0 print:rounded-none print:overflow-visible"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Action Bar (hidden on print) */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-3 bg-gradient-to-r from-[#08182E] via-[#0B1F3A] to-[#0E315E] text-white border-b-2 border-[#C9A227] shrink-0 print:hidden">
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-extrabold leading-tight truncate">
              Official Appointment Letter (A4)
            </h3>
            <p className="text-[11px] text-sky-200/90 truncate">
              {doc.serialNumber} · Version {doc.version} · {appointmentStatusLabel.toUpperCase()}
            </p>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={handleDownloadQr}
              disabled={downloading !== null}
              className="hidden sm:inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-white/20 cursor-pointer disabled:opacity-60"
            >
              {downloading === 'qr' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <QrCode className="w-3.5 h-3.5" />
              )}
              QR PNG
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="hidden sm:inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-white/20 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Print A4
            </button>
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={downloading !== null}
              className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-[#0A66C2] to-[#0E86D4] px-3 py-1.5 text-xs font-bold text-white hover:opacity-95 disabled:opacity-60 cursor-pointer"
            >
              {downloading === 'pdf' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              Download PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer"
              aria-label="Close letter preview"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {downloadError && (
          <div className="px-4 py-2 bg-red-50 border-b border-red-200 text-xs font-medium text-red-700 print:hidden">
            {downloadError}
          </div>
        )}

        {/* Scrollable Executive A4 Paper Container */}
        <div className="overflow-y-auto bg-slate-200/80 p-3 sm:p-6 print:overflow-visible print:bg-white print:p-0">
          <article className="relative mx-auto w-full max-w-[740px] bg-white shadow-xl border border-slate-300/80 print:shadow-none print:border-0 print:w-[210mm] print:max-w-none print:overflow-visible">
            {/* Subtle Inner Security Border */}
            <div className="pointer-events-none absolute inset-2.5 sm:inset-3.5 border border-[#C9A227]/35 print:inset-2" />
            {/* Subtle Diagonal Geometric Watermark */}
            <div
              aria-hidden="true"
              className="pointer-events-none select-none absolute inset-0 flex items-center justify-center overflow-hidden"
            >
              <span className="-rotate-[32deg] text-[72px] sm:text-[96px] font-black tracking-[0.22em] text-[#0B1F3A]/[0.032] whitespace-nowrap">
                VIRINTERN
              </span>
            </div>

            {/* Executive Corporate Header */}
            <header className="relative bg-gradient-to-br from-[#08182E] via-[#0B1F3A] to-[#0E315E] text-white px-6 sm:px-10 py-6 sm:py-7 overflow-hidden">
              {/* Geometric Header Rings */}
              <div className="pointer-events-none absolute -right-12 -top-12 w-48 h-48 rounded-full border border-sky-400/20" />
              <div className="pointer-events-none absolute -right-4 -top-4 w-32 h-32 rounded-full border border-[#D4AF37]/25" />

              <div className="relative flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                  <div className="w-14 h-14 rounded-xl bg-white p-2 shadow-lg ring-2 ring-[#D4AF37]/40 flex items-center justify-center shrink-0">
                    <img
                      src={VIRINTERN_LOGO_ICON_PATH}
                      alt="VirIntern Official Logo"
                      className="w-full h-full object-contain"
                    />
                  </div>
                  <div>
                    <div className="text-2xl font-black tracking-[0.08em] leading-none">
                      VIR<span className="text-[#38BDF8]">INTERN</span>
                    </div>
                    <div className="text-[10px] sm:text-[11px] font-bold tracking-[0.18em] text-[#E5C76B] uppercase mt-1.5">
                      {programName}
                    </div>
                    <div className="text-[10px] text-sky-200/80 tracking-wide mt-0.5">
                      Official Campus Leadership Network · https://virintern.in
                    </div>
                  </div>
                </div>
                <div className="sm:text-right text-[11px] shrink-0 border-l-2 sm:border-l-0 sm:border-r-2 border-[#D4AF37]/70 pl-3 sm:pl-0 sm:pr-3">
                  <div className="text-[9px] font-bold uppercase tracking-[0.16em] text-sky-300">
                    Reference No.
                  </div>
                  <div className="font-mono font-bold text-white text-xs sm:text-[13px]">
                    {doc.serialNumber}
                  </div>
                  <div className="text-[10px] text-slate-300 mt-0.5">
                    Issued: {formatDocumentDisplayDate(doc.issuedAt)}
                  </div>
                </div>
              </div>
            </header>

            {/* Cyan & Gold Dual Gradient Accent Bar */}
            <div className="h-1.5 bg-gradient-to-r from-[#C9A227] via-[#0A66C2] to-[#38BDF8]" />

            {/* Letter Body */}
            <div className="relative px-6 sm:px-10 py-6 sm:py-8 text-slate-800 space-y-5 text-[13px] sm:text-[13.5px] leading-relaxed">
              {/* Official Heading Banner */}
              <div className="text-center pb-3 border-b border-[#C9A227]/35">
                <p className="text-[10px] font-extrabold uppercase tracking-[0.26em] text-[#B38B1D]">
                  Executive Credential Document
                </p>
                <h2 className="text-lg sm:text-2xl font-black tracking-[0.06em] text-[#08182E] uppercase mt-1">
                  Official Appointment Letter
                </h2>
              </div>

              {isRevoked && (
                <div className="rounded-xl border-2 border-red-300 bg-red-50 px-4 py-3 text-red-900 flex items-start gap-2.5">
                  <ShieldAlert className="w-5 h-5 mt-0.5 shrink-0 text-red-600" />
                  <div>
                    <span className="font-extrabold uppercase tracking-wide">Revoked Document.</span>{' '}
                    {doc.revokedReason || 'This appointment letter has been revoked by VirIntern.'}
                  </div>
                </div>
              )}

              {/* Addressee & Date Row */}
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">To,</p>
                  <p className="text-base font-extrabold text-[#08182E] mt-0.5">{doc.name}</p>
                  <p className="text-slate-600 font-medium">{doc.college}</p>
                  {(doc.department || doc.university) && (
                    <p className="text-xs text-slate-500">
                      {[doc.department, doc.university].filter(Boolean).join(' · ')}
                    </p>
                  )}
                </div>
                <div className="sm:text-right text-xs text-slate-600 space-y-0.5 shrink-0">
                  <div>
                    <span className="font-semibold text-slate-500">Date of Issue:</span>{' '}
                    <span className="font-bold text-[#08182E]">
                      {formatDocumentDisplayDate(doc.issuedAt)}
                    </span>
                  </div>
                  <div>
                    <span className="font-semibold text-slate-500">Cohort:</span>{' '}
                    <span className="font-bold text-[#08182E]">
                      {doc.cohortName || 'January–March 2027'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Subject Bar */}
              <div className="rounded-lg border border-[#BFDBFE] border-l-4 border-l-[#0A66C2] bg-gradient-to-r from-[#F0F7FF] to-white px-4 py-2.5 text-[#08182E] font-bold text-xs sm:text-sm">
                Subject: Appointment as {doc.designation || 'Student Ambassador'} — {programName}
              </div>

              <p>
                Dear <strong className="text-[#08182E]">{doc.name}</strong>,
              </p>

              <p>
                We are honored to confirm your official selection and appointment as a{' '}
                <strong className="text-[#08182E]">
                  {doc.designation || 'Student Ambassador'}
                </strong>{' '}
                under the <strong className="text-[#08182E]">{programName}</strong>. Following the
                successful review and administrator approval of your application, you are authorized
                to represent VirIntern across your campus community during the designated{' '}
                {programDuration.toLowerCase()} leadership cohort.
              </p>

              {/* Appointment Details Grid */}
              <div className="rounded-xl border border-slate-200 overflow-hidden shadow-xs">
                <div className="bg-[#0B1F3A] text-white px-4 py-2 flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#E5C76B]">
                    Appointment &amp; Program Details
                  </span>
                  <span className="text-[10px] font-mono text-sky-200">
                    VERIFIED RECORD · v{doc.version}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 divide-slate-100 bg-slate-50/70">
                  {appointmentDetails.map(([label, val, mono], idx) => (
                    <div
                      key={label}
                      className={`px-4 py-2.5 border-b border-slate-200/70 ${
                        idx % 2 === 0 ? 'sm:border-r sm:border-slate-200/70' : ''
                      }`}
                    >
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                        {label}
                      </div>
                      <div
                        className={`text-xs sm:text-[13px] mt-0.5 break-words ${
                          mono
                            ? 'font-mono font-extrabold text-[#0A66C2]'
                            : label === 'Appointment Status'
                            ? isRevoked
                              ? 'font-extrabold text-red-700'
                              : 'font-extrabold text-emerald-700'
                            : 'font-semibold text-[#08182E]'
                        }`}
                      >
                        {val}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Two-column Executive Section: Roles & Incentives */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#0B1F3A] flex items-center gap-1.5 border-b border-[#C9A227]/40 pb-1.5 mb-2.5">
                    <CheckCircle2 className="w-4 h-4 text-[#0A66C2]" />
                    Roles &amp; Responsibilities
                  </h4>
                  <ul className="space-y-1.5 text-[12px] text-slate-700 list-disc pl-4">
                    <li>Represent VirIntern professionally across campus clubs and peer networks.</li>
                    <li>Promote verified virtual internships and practical project learning opportunities.</li>
                    <li>Share accurate program updates using your assigned Ambassador Referral Code.</li>
                    <li>Submit authentic campus outreach activities and feedback via the portal.</li>
                  </ul>
                </div>

                <div className="rounded-xl border border-[#E5C76B]/50 bg-[#FFFDF6] p-4">
                  <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#0B1F3A] flex items-center gap-1.5 border-b border-[#C9A227]/40 pb-1.5 mb-2.5">
                    <Award className="w-4 h-4 text-[#B38B1D]" />
                    Recognition &amp; Incentives
                  </h4>
                  <ul className="space-y-1.5 text-[12px] text-slate-700 list-disc pl-4">
                    <li>
                      <strong>{commissionPercent}% commission</strong> on eligible verified paid
                      orders attributed to your referral code.
                    </li>
                    <li>
                      Wallet payout eligibility starting from{' '}
                      <strong>₹{minWithdrawalInr}</strong> minimum balance.
                    </li>
                    <li>Official verified certificates for Appointment, Excellence &amp; Completion.</li>
                    <li>Leaderboard recognition, Lead Ambassador eligibility &amp; approved competitions.</li>
                  </ul>
                </div>
              </div>

              {/* Expectations & Guidelines */}
              <div className="rounded-xl bg-slate-50 border border-slate-200 px-4 py-3 text-[12px] text-slate-700">
                <p className="font-bold text-[#08182E] uppercase tracking-wider text-[10.5px] mb-1">
                  Expectations &amp; Code of Conduct
                </p>
                <p>
                  Ambassadors must uphold integrity, transparency, and respect for student
                  communities at all times. Misrepresentation, spam, fabricated activity claims, or
                  self-referrals violate program guidelines and may result in immediate revocation
                  of this appointment and associated credentials.
                </p>
              </div>

              {/* Official Signatory, Digital Seal & QR Verification Footer Row */}
              <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row sm:items-end justify-between gap-6">
                {/* Authorized Signatory + Official Digital Seal */}
                <div className="flex items-end gap-5 flex-wrap">
                  <div className="space-y-0.5 text-sm">
                    <p className="text-xs text-slate-500 mb-3">Issued with authority by,</p>
                    <p className="text-base font-black text-[#08182E] tracking-tight">
                      {signatoryName}
                    </p>
                    <div className="w-48 h-0.5 bg-gradient-to-r from-[#C9A227] via-[#0A66C2] to-transparent my-1" />
                    <p className="text-xs font-bold text-[#0A66C2]">
                      {signatoryTitle || 'CEO of VirIntern'}
                    </p>
                    <p className="text-xs font-semibold text-slate-600">VirIntern · https://virintern.in</p>
                    {signatoryNote && (
                      <p className="text-[11px] italic text-slate-500 pt-0.5">{signatoryNote}</p>
                    )}
                  </div>

                  {/* Official Digital Corporate Seal Emblem */}
                  <div
                    className={`w-24 h-24 rounded-full border-[2.5px] border-dashed flex flex-col items-center justify-center text-center p-2 shrink-0 ${
                      isRevoked
                        ? 'border-red-500 bg-red-50 text-red-700'
                        : 'border-[#C9A227] bg-[#0B1F3A]/[0.03] text-[#08182E]'
                    }`}
                  >
                    {isRevoked ? (
                      <ShieldAlert className="w-5 h-5 text-red-600 mb-0.5" />
                    ) : (
                      <ShieldCheck className="w-5 h-5 text-[#0A66C2] mb-0.5" />
                    )}
                    <span className="text-[7px] font-black tracking-[0.14em] uppercase leading-tight">
                      VirIntern Official
                    </span>
                    <span className="text-[8px] font-extrabold tracking-widest uppercase text-[#B38B1D] mt-0.5">
                      {isRevoked ? 'REVOKED' : 'DIGITAL SEAL'}
                    </span>
                    <span className="text-[6.5px] font-mono text-slate-500 mt-0.5">
                      {doc.ambassadorId}
                    </span>
                  </div>
                </div>

                {/* Scannable QR Verification Card */}
                {qrUrl && (
                  <div className="flex flex-col items-center rounded-xl border-2 border-[#0B1F3A]/15 bg-white p-2.5 shadow-xs shrink-0 self-start sm:self-end">
                    <img
                      src={qrUrl}
                      alt={`Verify ${doc.ambassadorId} QR Code`}
                      className="w-24 h-24"
                    />
                    <span className="mt-1.5 text-[9.5px] font-black tracking-[0.14em] text-[#08182E] uppercase">
                      Scan to Verify
                    </span>
                    <a
                      href={`/verify-ambassador/${encodeURIComponent(doc.ambassadorId)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-0.5 inline-flex items-center gap-1 text-[10px] font-mono font-bold text-[#0A66C2] hover:underline"
                    >
                      {doc.ambassadorId}
                      <ExternalLink className="w-2.5 h-2.5" />
                    </a>
                  </div>
                )}
              </div>
            </div>

            {/* Executive Corporate Footer */}
            <footer className="relative bg-[#08182E] text-slate-300 px-6 sm:px-10 py-3.5 text-center text-[10.5px] border-t-2 border-[#C9A227]">
              <p>
                This official appointment letter confirms honorary student leadership participation in
                the {programName}. It is not an employment contract or government-issued identity
                credential.
              </p>
              <p className="mt-1">
                Verify authenticity independently at{' '}
                <a
                  href={`/verify-ambassador/${encodeURIComponent(doc.ambassadorId)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#38BDF8] font-mono font-semibold hover:underline"
                >
                  {doc.verificationUrl}
                </a>
              </p>
            </footer>
          </article>
        </div>
      </div>
    </div>
  );
};
