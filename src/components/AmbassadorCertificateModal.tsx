import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, ExternalLink, Printer, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import type { AmbassadorCertificate } from '../types';
import {
  CERTIFICATE_TYPE_META,
  RECOGNITION_TIER_META,
  generateCertificateVerificationUrl,
} from '../utils/ambassadorUtils';
import { VirInternLogo } from './VirInternLogo';

interface AmbassadorCertificateModalProps {
  certificate: AmbassadorCertificate;
  onClose: () => void;
}

export const AmbassadorCertificateModal: React.FC<AmbassadorCertificateModalProps> = ({
  certificate,
  onClose,
}) => {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copiedUrl, setCopiedUrl] = useState(false);

  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://virintern.in';
  const verificationUrl =
    certificate.verificationUrl || generateCertificateVerificationUrl(certificate.certificateId, origin);

  const certType = certificate.certificateType || 'appointment';
  const meta = CERTIFICATE_TYPE_META[certType] || CERTIFICATE_TYPE_META.appointment;
  const isRevoked = certificate.status === 'revoked';

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(verificationUrl, {
      width: 140,
      margin: 1,
      color: { dark: '#0B1F3A', light: '#FFFFFF' },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [verificationUrl]);

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(verificationUrl);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2000);
    } catch {}
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-950/65 backdrop-blur-xs overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="amb-cert-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Action Bar */}
        <div className="px-4 sm:px-5 py-3 bg-[#0B1F3A] text-white flex flex-wrap items-center justify-between gap-2 no-print">
          <div className="flex items-center gap-2 min-w-0">
            {isRevoked ? (
              <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0" />
            ) : (
              <ShieldCheck className="w-4 h-4 text-sky-300 shrink-0" />
            )}
            <h4 id="amb-cert-modal-title" className="text-xs sm:text-sm font-bold truncate">
              {meta.shortLabel} Certificate · {certificate.certificateId}
            </h4>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopyUrl}
              className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              {copiedUrl ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedUrl ? 'Copied' : 'Copy Verify Link'}
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="px-3 py-1.5 rounded-lg bg-[#0A66C2] hover:bg-blue-600 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Print / Save PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-300 hover:bg-white/10 cursor-pointer"
              aria-label="Close certificate preview"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Certificate Canvas (VirIntern Navy, Electric Blue, White) */}
        <div className="p-4 sm:p-6 bg-slate-100">
          <div className="relative bg-white rounded-xl overflow-hidden shadow-md border-2 border-[#0B1F3A]">
            {/* Top Navy & Electric Blue Ribbon */}
            <div className="h-3 bg-gradient-to-r from-[#0B1F3A] via-[#0A66C2] to-[#0B1F3A]" />

            {isRevoked && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center z-10 bg-white/35">
                <span className="rotate-[-20deg] border-4 border-rose-600 text-rose-700 font-black text-3xl sm:text-5xl tracking-[0.2em] px-6 py-2 rounded-lg bg-white/90">
                  REVOKED
                </span>
              </div>
            )}

            <div className="p-6 sm:p-10 space-y-6 text-center bg-gradient-to-b from-white via-[#F5FAFF] to-white">
              {/* Header */}
              <div className="flex flex-col items-center gap-2">
                <VirInternLogo variant="horizontal" size="md" />
                <p className="text-[11px] font-bold uppercase tracking-[0.24em] text-[#0A66C2] mt-2">
                  {meta.subtitle}
                </p>
                <h2 className="text-lg sm:text-2xl font-extrabold text-[#0B1F3A] tracking-tight">
                  {meta.title}
                </h2>
              </div>

              {/* Divider */}
              <div className="w-24 h-0.5 bg-gradient-to-r from-transparent via-[#0A66C2] to-transparent mx-auto" />

              {/* Recipient */}
              <div className="space-y-2">
                <p className="text-xs uppercase tracking-[0.18em] text-slate-500 font-semibold">
                  This credential is proudly presented to
                </p>
                <p className="text-2xl sm:text-4xl font-extrabold text-[#0B1F3A] tracking-tight">
                  {certificate.name}
                </p>
                <p className="text-xs sm:text-sm font-semibold text-[#0A66C2]">
                  {certificate.designation || 'Student Ambassador'}
                  {certificate.recognitionTier && certificate.recognitionTier !== 'member'
                    ? ` · ${RECOGNITION_TIER_META[certificate.recognitionTier]?.label}`
                    : ''}
                </p>
              </div>

              {/* Citation */}
              <p className="text-xs sm:text-sm text-slate-700 max-w-xl mx-auto leading-relaxed">
                of <strong className="text-[#0B1F3A]">{certificate.college}</strong>
                {certificate.university ? ` (${certificate.university})` : ''}, representing the{' '}
                <strong className="text-[#0B1F3A]">
                  {certificate.cohortName || 'January–March 2027'}
                </strong>{' '}
                cohort of the VirIntern Student Ambassador Program. {meta.description}
              </p>

              {/* Metadata Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4 border-t border-sky-200/80 text-left text-[11px]">
                <div>
                  <p className="uppercase tracking-wider text-slate-400 font-bold">Serial No.</p>
                  <p className="font-mono font-bold text-[#0A66C2] break-all mt-0.5">
                    {certificate.certificateId}
                  </p>
                </div>
                <div>
                  <p className="uppercase tracking-wider text-slate-400 font-bold">Ambassador ID</p>
                  <p className="font-mono font-bold text-[#0B1F3A] mt-0.5">
                    {certificate.ambassadorId}
                  </p>
                </div>
                <div>
                  <p className="uppercase tracking-wider text-slate-400 font-bold">Issue Date</p>
                  <p className="font-semibold text-[#0B1F3A] mt-0.5">
                    {new Date(certificate.issuedAt).toLocaleDateString('en-IN', {
                      day: 'numeric',
                      month: 'short',
                      year: 'numeric',
                    })}
                  </p>
                </div>
                <div>
                  <p className="uppercase tracking-wider text-slate-400 font-bold">Status</p>
                  <p
                    className={`font-bold uppercase mt-0.5 ${
                      isRevoked ? 'text-rose-600' : 'text-emerald-700'
                    }`}
                  >
                    {isRevoked ? 'Revoked' : 'Authentic / Active'}
                  </p>
                </div>
              </div>

              {/* Issuer & QR Footer */}
              <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-4">
                <div className="text-center sm:text-left">
                  <p className="font-bold text-sm text-[#0B1F3A]">
                    {certificate.issuerName || 'VirIntern Program Office'}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {certificate.issuerTitle || 'Authorized Signatory · VirIntern'}
                  </p>
                  <p className="text-[10px] text-slate-400 mt-1">https://virintern.in</p>
                  {isRevoked && certificate.revokedReason && (
                    <p className="text-[11px] font-semibold text-rose-600 mt-1">
                      Revocation reason: {certificate.revokedReason}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-3">
                  <div className="text-right hidden sm:block max-w-[200px]">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      Scan to Verify
                    </p>
                    <a
                      href={verificationUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[10px] font-mono text-[#0A66C2] hover:underline break-all inline-flex items-center gap-1"
                    >
                      Verify Online
                      <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                    </a>
                  </div>
                  <div className="w-20 h-20 rounded-lg border border-sky-200 bg-white p-1 flex items-center justify-center shrink-0">
                    {qrDataUrl ? (
                      <img
                        src={qrDataUrl}
                        alt={`QR code verifying certificate ${certificate.certificateId}`}
                        className="w-full h-full object-contain"
                      />
                    ) : (
                      <span className="text-[9px] text-slate-400 font-mono text-center">QR</span>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div className="h-2 bg-gradient-to-r from-[#0B1F3A] via-[#0A66C2] to-[#0B1F3A]" />
          </div>
        </div>
      </div>
    </div>
  );
};
