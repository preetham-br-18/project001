import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  Download,
  ExternalLink,
  Loader2,
  Printer,
  ShieldAlert,
  X,
} from 'lucide-react';
import type { AmbassadorDocumentRecord, AmbassadorProgramSettings } from '../types';
import { downloadAppointmentLetterPdf } from '../utils/ambassadorDocumentExport';
import { formatDocumentDisplayDate } from '../utils/ambassadorUtils';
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
  const [downloading, setDownloading] = useState(false);
  const [qrUrl, setQrUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(doc.verificationUrl, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 140,
      color: { dark: '#0B1F3A', light: '#FFFFFF' },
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
    setDownloading(true);
    try {
      await downloadAppointmentLetterPdf(doc, settings);
    } finally {
      setDownloading(false);
    }
  };

  const signatoryName =
    doc.signatoryName || settings?.authorizedSignatoryName || 'Preetham B R';
  const signatoryTitle =
    doc.signatoryTitle || settings?.authorizedSignatoryTitle || 'CEO & Founder, VirIntern';
  const signatoryNote = doc.signatoryNote ?? settings?.authorizedSignatoryNote ?? '';
  const isRevoked = doc.status === 'revoked';

  const details: Array<[string, string]> = [
    ['Ambassador Name', doc.name],
    ['Ambassador ID', doc.ambassadorId],
    ['Official Designation', doc.designation || 'Campus Ambassador'],
    ['College', doc.college],
    ['Department', doc.department || '—'],
    ['Program Cohort', doc.cohortName || 'January–March 2027'],
    ['Appointment Date', formatDocumentDisplayDate(doc.validFrom)],
    ['Program End Date', formatDocumentDisplayDate(doc.validUntil)],
    ['Referral Code', doc.referralCode],
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-3 sm:p-5 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[92vh] flex flex-col rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between px-5 py-3.5 bg-[#0B1F3A] text-white shrink-0">
          <div>
            <h3 className="text-base font-bold leading-tight">
              Official Appointment Letter (A4)
            </h3>
            <p className="text-xs text-sky-200/90">
              {doc.serialNumber} · Version {doc.version} · {doc.status.toUpperCase()}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="hidden sm:inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/20"
            >
              <Printer className="w-3.5 h-3.5" />
              Print
            </button>
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={downloading}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0A66C2] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#084c92] disabled:opacity-60"
            >
              {downloading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              Download PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10"
              aria-label="Close letter preview"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable A4 Sheet */}
        <div className="overflow-y-auto bg-slate-100 p-4 sm:p-6">
          <article className="mx-auto max-w-[680px] bg-white shadow-lg border border-slate-200 overflow-hidden print:shadow-none print:border-0">
            {/* Navy Corporate Header */}
            <header className="bg-[#0B1F3A] text-white px-6 sm:px-9 py-6 border-b-4 border-[#0A66C2] flex items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <div className="w-12 h-12 rounded-xl bg-white p-1.5 flex items-center justify-center shrink-0">
                  <img
                    src={VIRINTERN_LOGO_ICON_PATH}
                    alt="VirIntern logo"
                    className="w-full h-full object-contain"
                  />
                </div>
                <div>
                  <div className="text-xl font-extrabold tracking-wide leading-tight">
                    VIRINTERN
                  </div>
                  <div className="text-[11px] font-bold tracking-[0.12em] text-sky-300 uppercase mt-0.5">
                    Official Student Ambassador Appointment Letter
                  </div>
                </div>
              </div>
              <div className="text-right text-[11px] text-slate-300 shrink-0 hidden sm:block">
                <div className="font-mono font-semibold text-white">{doc.serialNumber}</div>
                <div>https://virintern.in</div>
              </div>
            </header>

            <div className="px-6 sm:px-9 py-7 text-slate-800 space-y-5 text-sm leading-relaxed">
              {isRevoked && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-red-800 flex items-start gap-2.5">
                  <ShieldAlert className="w-4 h-4 mt-0.5 shrink-0 text-red-600" />
                  <div>
                    <span className="font-bold">REVOKED DOCUMENT.</span>{' '}
                    {doc.revokedReason || 'This appointment letter is no longer valid.'}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 font-semibold">
                <span>Date of Issue: {formatDocumentDisplayDate(doc.issuedAt)}</span>
                <span className="sm:hidden font-mono">{doc.serialNumber}</span>
              </div>

              <div>
                <p className="font-semibold text-slate-900">To,</p>
                <p className="font-bold text-slate-900 text-base mt-0.5">{doc.name}</p>
                <p className="text-slate-600">{doc.college}</p>
              </div>

              <div className="rounded-lg border border-[#BFDBFE] bg-[#F0F7FF] px-4 py-2.5 font-bold text-[#0B1F3A]">
                Subject: Appointment as VirIntern Student Ambassador.
              </div>

              <p>Dear <span className="font-semibold">{doc.name}</span>,</p>

              <p>
                We are pleased to welcome you to the{' '}
                <strong className="text-[#0B1F3A]">VirIntern Student Ambassador Program 2027</strong>.
                Following the review and approval of your application, you have been officially
                appointed to represent VirIntern on your campus as part of our three-month campus
                leadership cohort.
              </p>

              {/* Official Details Block */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 border-l-4 border-l-[#0A66C2] overflow-hidden">
                <dl className="divide-y divide-slate-200/70">
                  {details.map(([label, val]) => (
                    <div
                      key={label}
                      className="grid grid-cols-1 sm:grid-cols-3 gap-1 px-4 py-2 text-xs sm:text-sm"
                    >
                      <dt className="font-semibold text-slate-600">{label}</dt>
                      <dd
                        className={`sm:col-span-2 text-[#0B1F3A] ${
                          label === 'Ambassador ID' || label === 'Referral Code'
                            ? 'font-mono font-bold'
                            : 'font-medium'
                        }`}
                      >
                        {val}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>

              <p>
                The VirIntern Student Ambassador Program aims to build a community of proactive
                student leaders who help peers discover practical virtual internships, career
                resources, and skill-building opportunities while developing communication, outreach,
                and leadership experience.
              </p>

              <div>
                <h4 className="font-bold text-[#0B1F3A] mb-2">Key Program Expectations:</h4>
                <ul className="space-y-1.5 list-disc pl-5 text-slate-700 text-[13px]">
                  <li>
                    Represent VirIntern ethically and professionally across your college campus and
                    student communities.
                  </li>
                  <li>
                    Share accurate information about VirIntern internships, programs, and official
                    digital learning resources.
                  </li>
                  <li>
                    Drive genuine student awareness and participation using your assigned Ambassador
                    Referral Code.
                  </li>
                  <li>
                    Submit verified campus outreach activities and feedback reports through the
                    Ambassador Portal.
                  </li>
                  <li>
                    Uphold VirIntern community guidelines — spam, misrepresentation, and
                    self-referrals are strictly prohibited.
                  </li>
                </ul>
              </div>

              {/* Signature & Verification Row (NO fake signatures or fabricated seals) */}
              <div className="pt-4 flex flex-col sm:flex-row sm:items-end justify-between gap-6 border-t border-slate-100">
                <div className="space-y-0.5 text-sm">
                  <p className="text-slate-600 mb-6">Sincerely,</p>
                  <div className="w-52 border-b border-slate-400 mb-2" />
                  <p className="font-bold text-[#0B1F3A]">Authorized Representative</p>
                  <p className="text-slate-700">VirIntern</p>
                  <p className="text-[#0A66C2] font-medium">https://virintern.in</p>
                  <p className="font-semibold text-[#0B1F3A]">
                    {signatoryTitle.includes('CEO') ? 'CEO & Founder: ' : ''}
                    {signatoryName}
                  </p>
                  {signatoryTitle && !signatoryTitle.includes('CEO') && (
                    <p className="text-xs text-slate-600">{signatoryTitle}</p>
                  )}
                  {signatoryNote && (
                    <p className="text-xs italic text-slate-500 pt-0.5">{signatoryNote}</p>
                  )}
                </div>

                {qrUrl && (
                  <div className="flex flex-col items-center rounded-xl border border-slate-200 bg-slate-50 p-3 shrink-0 self-start sm:self-end">
                    <img src={qrUrl} alt="QR Verification Code" className="w-24 h-24" />
                    <span className="mt-1.5 text-[10px] font-bold tracking-wider text-[#0B1F3A]">
                      SCAN TO VERIFY
                    </span>
                    <a
                      href={`/verify-ambassador/${encodeURIComponent(doc.ambassadorId)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-0.5 inline-flex items-center gap-1 text-[10px] font-semibold text-[#0A66C2] hover:underline"
                    >
                      {doc.ambassadorId}
                      <ExternalLink className="w-2.5 h-2.5" />
                    </a>
                  </div>
                )}
              </div>
            </div>

            {/* Footer */}
            <footer className="bg-slate-50 border-t border-slate-200 px-6 sm:px-9 py-3.5 text-center text-[11px] text-slate-500">
              This appointment letter confirms honorary student participation in the VirIntern
              Student Ambassador Program 2027. Verify authenticity online at{' '}
              <a
                href={`/verify-ambassador/${encodeURIComponent(doc.ambassadorId)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#0A66C2] font-medium hover:underline"
              >
                {doc.verificationUrl}
              </a>
            </footer>
          </article>
        </div>
      </div>
    </div>
  );
};
