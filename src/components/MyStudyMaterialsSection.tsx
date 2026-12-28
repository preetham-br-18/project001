import React, { useCallback, useEffect, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Lock,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { vtuStoreService } from '../services/vtuStoreService';
import type { VtuPurchase } from '../types';
import { VTU_PRODUCT_CATEGORY_META } from '../utils/vtuStoreUtils';
import { formatCurrency } from '../utils/pricingUtils';

interface MyStudyMaterialsSectionProps {
  onBrowseVtuStore?: () => void;
  onOpenAuth?: (mode?: 'login' | 'register') => void;
  compact?: boolean;
  refreshSignal?: number;
}

interface AuthorizedLinkState {
  purchaseId: string;
  accessUrl: string;
  expiresAt: string;
  productTitle: string;
  subjectCode: string;
}

export const MyStudyMaterialsSection: React.FC<MyStudyMaterialsSectionProps> = ({
  onBrowseVtuStore,
  onOpenAuth,
  compact = false,
  refreshSignal = 0,
}) => {
  const { user } = useAuth();
  const [purchases, setPurchases] = useState<VtuPurchase[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadingAccessId, setLoadingAccessId] = useState<string | null>(null);
  const [accessError, setAccessError] = useState<string | null>(null);
  const [authorizedLink, setAuthorizedLink] = useState<AuthorizedLinkState | null>(null);

  const loadPurchases = useCallback(async () => {
    if (!user?.uid) {
      setPurchases([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const list = await vtuStoreService.getMyPurchases();
      setPurchases(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load your VTU study materials.');
    } finally {
      setLoading(false);
    }
  }, [user?.uid]);

  useEffect(() => {
    loadPurchases();
  }, [loadPurchases, refreshSignal]);

  const handleRequestMaterialLink = async (purchase: VtuPurchase) => {
    setLoadingAccessId(purchase.id);
    setAccessError(null);
    try {
      const link = await vtuStoreService.getAuthorizedMaterialLink(purchase.id);
      setAuthorizedLink({
        purchaseId: purchase.id,
        accessUrl: link.accessUrl,
        expiresAt: link.expiresAt,
        productTitle: link.productTitle,
        subjectCode: link.subjectCode,
      });
    } catch (err) {
      setAccessError(
        err instanceof Error
          ? err.message
          : 'Could not generate a secure material link. Please try again.'
      );
    } finally {
      setLoadingAccessId(null);
    }
  };

  if (!user) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 text-center space-y-3">
        <div className="w-11 h-11 rounded-xl bg-[#F0F7FF] text-[#0A66C2] flex items-center justify-center mx-auto">
          <Lock className="w-5 h-5" />
        </div>
        <h3 className="text-base font-bold text-slate-900">Sign in to view your study materials</h3>
        <p className="text-xs text-slate-600 max-w-md mx-auto">
          Your purchased VTU important questions, passing packages, and backlog preparation PDFs are securely tied to your VirIntern account.
        </p>
        {onOpenAuth && (
          <button
            type="button"
            onClick={() => onOpenAuth('login')}
            className="min-h-[40px] px-5 py-2 rounded-xl bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-bold cursor-pointer inline-flex items-center gap-2"
          >
            Sign In to Access
          </button>
        )}
      </div>
    );
  }

  return (
    <section className={`bg-white rounded-2xl border border-slate-200/90 ${compact ? 'p-4 sm:p-5' : 'p-5 sm:p-6'} space-y-5`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#0A66C2]">
            VTU Exam Preparation
          </p>
          <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 tracking-tight">
            My Study Materials
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Secure, account-verified downloads generated on demand after payment verification.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadPurchases}
            disabled={loading}
            className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          {onBrowseVtuStore && (
            <button
              type="button"
              onClick={onBrowseVtuStore}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <BookOpen className="w-3.5 h-3.5" />
              Browse VTU Store
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
          {error}
        </div>
      )}

      {accessError && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
          {accessError}
        </div>
      )}

      {authorizedLink && (
        <div className="p-4 rounded-xl bg-[#F0F7FF] border border-[#BFDBFE] flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 space-y-0.5">
            <p className="text-xs font-bold text-[#0A66C2] flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>Secure access link ready</span>
            </p>
            <p className="text-xs font-semibold text-slate-900 truncate">
              {authorizedLink.subjectCode ? `${authorizedLink.subjectCode} · ` : ''}
              {authorizedLink.productTitle}
            </p>
            <p className="text-[11px] text-slate-600 tabular-nums">
              Short-lived link expires at{' '}
              {new Date(authorizedLink.expiresAt).toLocaleTimeString('en-IN', {
                hour: '2-digit',
                minute: '2-digit',
              })}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <a
              href={authorizedLink.accessUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-bold inline-flex items-center gap-1.5"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Open / Download Material
            </a>
            <button
              type="button"
              onClick={() => setAuthorizedLink(null)}
              className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {loading && purchases.length === 0 ? (
        <div className="py-10 text-center text-xs text-slate-500">
          Loading your VTU study materials...
        </div>
      ) : purchases.length === 0 ? (
        <div className="py-10 px-4 text-center space-y-2.5 border border-dashed border-slate-200 rounded-2xl">
          <BookOpen className="w-8 h-8 text-slate-300 mx-auto" />
          <p className="text-sm font-bold text-slate-800">No VTU study materials purchased yet</p>
          <p className="text-xs text-slate-500 max-w-sm mx-auto">
            Subject-wise important questions, passing packages, and backlog preparation kits you purchase appear here with secure download access.
          </p>
          {onBrowseVtuStore && (
            <button
              type="button"
              onClick={onBrowseVtuStore}
              className="mt-1 min-h-[40px] px-4 py-2 rounded-xl bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              Explore VTU Exam Preparation
            </button>
          )}
        </div>
      ) : (
        <div className="divide-y divide-slate-100 border border-slate-200/80 rounded-2xl overflow-hidden">
          {purchases.map((purchase) => {
            const isUnlocked =
              purchase.paymentStatus === 'successful' && purchase.accessStatus === 'granted';
            const categoryMeta = VTU_PRODUCT_CATEGORY_META[purchase.category];
            const dateLabel = new Date(
              purchase.purchasedAt || purchase.updatedAt
            ).toLocaleDateString('en-IN', {
              day: 'numeric',
              month: 'short',
              year: 'numeric',
            });

            return (
              <div
                key={purchase.id}
                className="p-4 sm:p-5 bg-white hover:bg-slate-50/60 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="min-w-0 space-y-1">
                  <p className="text-[11px] font-semibold text-slate-500 tabular-nums">
                    <span className="text-[#0A66C2] font-bold">
                      {categoryMeta?.shortLabel || purchase.category}
                    </span>
                    {' · '}
                    <span>{purchase.subjectCode || 'ALL SUBJECTS'}</span>
                    {' · '}
                    <span>{purchase.schemeCode} Scheme</span>
                    {' · '}
                    <span>{purchase.branchCode}</span>
                    {' · '}
                    <span>Sem {purchase.semesterNumber}</span>
                  </p>
                  <h3 className="text-sm font-extrabold text-slate-900 leading-snug">
                    {purchase.productTitle}
                  </h3>
                  <p className="text-xs text-slate-600 tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span>Purchased {dateLabel}</span>
                    <span>·</span>
                    <span className="font-semibold text-slate-800">
                      {formatCurrency(purchase.finalAmount, purchase.currency || 'INR')}
                    </span>
                    <span>·</span>
                    <span
                      className={`inline-flex items-center gap-1 font-bold ${
                        isUnlocked
                          ? 'text-emerald-700'
                          : purchase.paymentStatus === 'pending'
                          ? 'text-amber-700'
                          : 'text-red-700'
                      }`}
                    >
                      {isUnlocked ? (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      ) : purchase.paymentStatus === 'pending' ? (
                        <Clock className="w-3.5 h-3.5" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5" />
                      )}
                      {isUnlocked
                        ? 'Successful'
                        : purchase.paymentStatus === 'pending'
                        ? 'Pending'
                        : 'Failed'}
                    </span>
                  </p>
                </div>

                <div className="shrink-0 flex items-center gap-2">
                  {isUnlocked ? (
                    <button
                      type="button"
                      disabled={loadingAccessId === purchase.id}
                      onClick={() => handleRequestMaterialLink(purchase)}
                      className="min-h-[40px] px-4 py-2 rounded-xl bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Download className="w-3.5 h-3.5" />
                      {loadingAccessId === purchase.id
                        ? 'Preparing link...'
                        : 'Download / View Material'}
                    </button>
                  ) : (
                    <span className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500 inline-flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5" />
                      {purchase.paymentStatus === 'pending'
                        ? 'Awaiting payment verification'
                        : 'Locked until paid'}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
