import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  Loader2,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
  UserCheck,
} from 'lucide-react';
import type { AmbassadorPublicVerificationPayload, AmbassadorVerificationStatus } from '../types';
import { ambassadorService } from '../services/ambassadorService';
import { formatDocumentDisplayDate } from '../utils/ambassadorUtils';
import { VIRINTERN_LOGO_ICON_PATH } from './VirInternLogo';

interface AmbassadorVerifyPageProps {
  ambassadorId?: string | null;
  onNavigateId?: (id: string) => void;
  onBackHome?: () => void;
}

const STATUS_META: Record<
  AmbassadorVerificationStatus,
  {
    label: string;
    bg: string;
    border: string;
    text: string;
    iconBg: string;
    icon: React.FC<{ className?: string }>;
  }
> = {
  VALID: {
    label: 'VALID',
    bg: 'bg-emerald-50',
    border: 'border-emerald-200',
    text: 'text-emerald-800',
    iconBg: 'bg-emerald-600 text-white',
    icon: CheckCircle2,
  },
  EXPIRED: {
    label: 'EXPIRED',
    bg: 'bg-amber-50',
    border: 'border-amber-200',
    text: 'text-amber-800',
    iconBg: 'bg-amber-600 text-white',
    icon: Clock,
  },
  SUSPENDED: {
    label: 'SUSPENDED',
    bg: 'bg-orange-50',
    border: 'border-orange-200',
    text: 'text-orange-800',
    iconBg: 'bg-orange-600 text-white',
    icon: AlertTriangle,
  },
  REVOKED: {
    label: 'REVOKED',
    bg: 'bg-red-50',
    border: 'border-red-200',
    text: 'text-red-800',
    iconBg: 'bg-red-600 text-white',
    icon: ShieldX,
  },
  NOT_FOUND: {
    label: 'NOT FOUND',
    bg: 'bg-slate-100',
    border: 'border-slate-300',
    text: 'text-slate-700',
    iconBg: 'bg-slate-600 text-white',
    icon: ShieldAlert,
  },
};

export const AmbassadorVerifyPage: React.FC<AmbassadorVerifyPageProps> = ({
  ambassadorId,
  onNavigateId,
  onBackHome,
}) => {
  const [inputId, setInputId] = useState(ambassadorId || '');
  const [loading, setLoading] = useState(Boolean(ambassadorId));
  const [result, setResult] = useState<AmbassadorPublicVerificationPayload | null>(null);

  useEffect(() => {
    setInputId(ambassadorId || '');
    if (!ambassadorId) {
      setResult(null);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    ambassadorService
      .verifyAmbassadorId(ambassadorId)
      .then((res) => {
        if (active) setResult(res);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [ambassadorId]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = inputId.trim().toUpperCase();
    if (!cleaned) return;
    if (onNavigateId) {
      onNavigateId(cleaned);
    } else {
      window.location.href = `/verify-ambassador/${encodeURIComponent(cleaned)}`;
    }
  };

  const meta = result ? STATUS_META[result.status] : null;
  const StatusIcon = meta?.icon || ShieldCheck;

  return (
    <div className="min-h-[calc(100vh-80px)] bg-slate-50 py-10 px-4">
      <div className="mx-auto max-w-2xl">
        {/* Header Brand Card */}
        <div className="rounded-t-2xl bg-[#0B1F3A] text-white px-6 py-7 border-b-4 border-[#0A66C2]">
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <div className="flex items-center gap-3.5">
              <div className="w-12 h-12 rounded-xl bg-white p-1.5 flex items-center justify-center shrink-0">
                <img
                  src={VIRINTERN_LOGO_ICON_PATH}
                  alt="VirIntern"
                  className="w-full h-full object-contain"
                />
              </div>
              <div>
                <h1 className="text-xl font-extrabold tracking-tight leading-tight">
                  Ambassador ID Verification
                </h1>
                <p className="text-xs text-sky-200/90 mt-0.5">
                  Official Public Registry · VirIntern Student Ambassador Program 2027
                </p>
              </div>
            </div>
            {onBackHome && (
              <button
                type="button"
                onClick={onBackHome}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/20"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to VirIntern
              </button>
            )}
          </div>

          <form onSubmit={handleSearch} className="mt-5 flex gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={inputId}
                onChange={(e) => setInputId(e.target.value.toUpperCase())}
                placeholder="Enter Ambassador ID (e.g. VA-2027-0001)"
                className="w-full rounded-xl border border-white/15 bg-white pl-9 pr-3 py-2.5 text-sm font-mono font-semibold text-slate-900 placeholder:font-sans placeholder:font-normal placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-400"
              />
            </div>
            <button
              type="submit"
              className="rounded-xl bg-[#0A66C2] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#084c92] shrink-0"
            >
              Verify
            </button>
          </form>
        </div>

        {/* Result Panel */}
        <div className="rounded-b-2xl bg-white border border-t-0 border-slate-200 shadow-sm p-6 sm:p-7">
          {loading ? (
            <div className="py-12 flex flex-col items-center gap-3 text-slate-600">
              <Loader2 className="w-7 h-7 animate-spin text-[#0A66C2]" />
              <p className="text-sm font-medium">Verifying Ambassador ID against official records…</p>
            </div>
          ) : !result ? (
            <div className="py-10 text-center text-slate-600">
              <ShieldCheck className="w-10 h-10 text-[#0A66C2] mx-auto mb-3" />
              <h2 className="text-base font-bold text-slate-900">
                Verify an Official VirIntern Ambassador ID
              </h2>
              <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
                Scan the QR code on any VirIntern Digital Ambassador ID Card or enter the
                Ambassador ID above to confirm active program membership.
              </p>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Status Banner */}
              <div
                className={`rounded-xl border ${meta?.border} ${meta?.bg} p-4 flex items-center gap-4`}
              >
                <div
                  className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 ${meta?.iconBg}`}
                >
                  <StatusIcon className="w-6 h-6" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className={`text-sm font-extrabold tracking-wider uppercase ${meta?.text}`}
                    >
                      STATUS: {meta?.label}
                    </span>
                  </div>
                  <p className={`text-xs sm:text-sm mt-0.5 ${meta?.text}`}>
                    {result.message || 'Verification complete.'}
                  </p>
                  {result.status === 'REVOKED' && result.revokedReason && (
                    <p className="text-xs font-medium text-red-700 mt-1">
                      Reason: {result.revokedReason}
                    </p>
                  )}
                </div>
              </div>

              {/* Approved Public Details Only — ZERO email, phone, earnings, or referral code */}
              {result.status !== 'NOT_FOUND' && (
                <div className="rounded-xl border border-slate-200 overflow-hidden">
                  <div className="bg-slate-50 px-4 py-2.5 border-b border-slate-200 flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wide text-slate-600">
                      Official Credential Summary
                    </span>
                    {result.idCardSerial && (
                      <span className="text-[11px] font-mono text-slate-500">
                        {result.idCardSerial}
                      </span>
                    )}
                  </div>
                  <dl className="divide-y divide-slate-100 text-sm">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-1 px-4 py-3">
                      <dt className="text-slate-500 font-medium flex items-center gap-1.5">
                        <UserCheck className="w-3.5 h-3.5 text-[#0A66C2]" />
                        Ambassador Name
                      </dt>
                      <dd className="sm:col-span-2 font-bold text-slate-900">{result.name}</dd>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-1 px-4 py-3">
                      <dt className="text-slate-500 font-medium">Ambassador ID</dt>
                      <dd className="sm:col-span-2 font-mono font-bold text-[#0B1F3A]">
                        {result.ambassadorId}
                      </dd>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-1 px-4 py-3">
                      <dt className="text-slate-500 font-medium">Official Designation</dt>
                      <dd className="sm:col-span-2 font-semibold text-slate-800">
                        {result.designation || 'Campus Ambassador'}
                      </dd>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-1 px-4 py-3">
                      <dt className="text-slate-500 font-medium flex items-center gap-1.5">
                        <Building2 className="w-3.5 h-3.5 text-[#0A66C2]" />
                        College / Institution
                      </dt>
                      <dd className="sm:col-span-2 font-medium text-slate-800">{result.college}</dd>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-1 px-4 py-3">
                      <dt className="text-slate-500 font-medium">Program Cohort</dt>
                      <dd className="sm:col-span-2 font-medium text-slate-800">
                        {result.cohortName}
                      </dd>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-1 px-4 py-3">
                      <dt className="text-slate-500 font-medium flex items-center gap-1.5">
                        <Calendar className="w-3.5 h-3.5 text-[#0A66C2]" />
                        Validity Period
                      </dt>
                      <dd className="sm:col-span-2 font-medium text-slate-800">
                        {formatDocumentDisplayDate(result.validFrom)} –{' '}
                        {formatDocumentDisplayDate(result.validUntil)}
                      </dd>
                    </div>
                  </dl>
                </div>
              )}

              {/* Privacy & Official Disclaimer */}
              <div className="rounded-xl bg-slate-50 border border-slate-200 px-4 py-3 text-xs text-slate-500 leading-relaxed">
                <p>{result.disclaimer}</p>
                <p className="mt-1">
                  For privacy protection, personal contact details, referral codes, and program
                  earnings are never displayed on this public verification page.
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
