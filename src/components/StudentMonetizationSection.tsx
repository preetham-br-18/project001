import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  CreditCard,
  AlertCircle,
  Tag,
  Sparkles,
  Receipt,
  ShieldCheck,
  ChevronDown,
  ChevronUp,
  Lock,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import {
  CouponValidationResult,
  InternshipRecord,
  OfferCoupon,
  PaidProduct,
  PurchaseRecord,
  TaskSubmission,
} from '../types';
import { useAuth } from '../contexts/AuthContext';
import { dataService } from '../services/dataService';
import {
  isCareerKitProduct,
  isCareerKitUnlockedFromRecords,
} from '../utils/taskDeadlines';
import {
  formatCurrency,
  getOfferStatus,
  isProductAvailableForPurchase,
  isStoreProduct,
} from '../utils/pricingUtils';
import { StoreProductCover } from './StoreProductCover';
import {
  clearPendingRazorpayVerification,
  getPublicRazorpayKeyId,
  loadRazorpaySdk,
  readPendingRazorpayVerification,
  savePendingRazorpayVerification,
  StoredRazorpayVerificationPayload,
} from '../utils/razorpayClient';

interface PaymentResultBanner {
  gateway?: 'razorpay';
  status: 'successful' | 'pending' | 'failed';
  title: string;
  message: string;
  orderId?: string;
  purchaseId?: string;
  transactionId?: string;
  amountLabel?: string;
  razorpayPayload?: StoredRazorpayVerificationPayload;
}

export const StudentMonetizationSection: React.FC = () => {
  const { user, refreshUser } = useAuth();
  const [products, setProducts] = useState<PaidProduct[]>([]);
  const [offers, setOffers] = useState<OfferCoupon[]>([]);
  const [purchases, setPurchases] = useState<PurchaseRecord[]>([]);
  const [internship, setInternship] = useState<InternshipRecord | null>(null);
  const [submissions, setSubmissions] = useState<TaskSubmission[]>([]);
  const [razorpayStatus, setRazorpayStatus] = useState<{
    configured: boolean;
    env: 'TEST' | 'LIVE';
    mode: 'sandbox' | 'production';
    keyId?: string;
  }>({ configured: false, env: 'TEST', mode: 'sandbox' });
  const [pendingRzpVerify, setPendingRzpVerify] =
    useState<StoredRazorpayVerificationPayload | null>(() => readPendingRazorpayVerification());

  const [couponInputs, setCouponInputs] = useState<Record<string, string>>({});
  const [couponResults, setCouponResults] = useState<Record<string, CouponValidationResult>>({});
  const [customerPhone, setCustomerPhone] = useState('');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [checkingOutId, setCheckingOutId] = useState<string | null>(null);
  const [verifyingOrderId, setVerifyingOrderId] = useState<string | null>(null);
  const [paymentResult, setPaymentResult] = useState<PaymentResultBanner | null>(null);
  const [statusNotice, setStatusNotice] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  const runRazorpayVerification = async (payload: StoredRazorpayVerificationPayload) => {
    const key = payload.razorpay_order_id || payload.purchaseId || 'rzp_verify';
    setVerifyingOrderId(key);
    savePendingRazorpayVerification(payload);
    setPendingRzpVerify(payload);
    try {
      const res = await dataService.verifyRazorpayPayment({
        razorpay_payment_id: payload.razorpay_payment_id,
        razorpay_order_id: payload.razorpay_order_id,
        razorpay_signature: payload.razorpay_signature,
        purchaseId: payload.purchaseId,
      });
      if (res.status === 'successful') {
        clearPendingRazorpayVerification();
        setPendingRzpVerify(null);
        await refreshUser();
        setPaymentResult({
          gateway: 'razorpay',
          status: 'successful',
          title: 'Razorpay Payment Verified & Access Unlocked',
          message: res.message,
          orderId: res.purchase.razorpayOrderId || res.purchase.orderId,
          purchaseId: res.purchase.id,
          transactionId: res.purchase.razorpayPaymentId || res.purchase.transactionId,
          amountLabel: formatCurrency(res.purchase.finalAmount, res.purchase.currency),
        });
      } else if (res.status === 'pending') {
        setPaymentResult({
          gateway: 'razorpay',
          status: 'pending',
          title: 'Razorpay Verification Pending',
          message: res.message,
          orderId: res.purchase.razorpayOrderId || res.purchase.orderId,
          purchaseId: res.purchase.id,
          transactionId: payload.razorpay_payment_id,
          amountLabel: formatCurrency(res.purchase.finalAmount, res.purchase.currency),
          razorpayPayload: payload,
        });
      } else {
        clearPendingRazorpayVerification();
        setPendingRzpVerify(null);
        setPaymentResult({
          gateway: 'razorpay',
          status: 'failed',
          title: 'Razorpay Payment Verification Failed',
          message: res.message,
          orderId: res.purchase.razorpayOrderId || res.purchase.orderId,
          purchaseId: res.purchase.id,
          transactionId: payload.razorpay_payment_id,
          amountLabel: formatCurrency(res.purchase.finalAmount, res.purchase.currency),
        });
      }
    } catch (err: any) {
      setPaymentResult({
        gateway: 'razorpay',
        status: 'failed',
        title: 'Unable to Verify Razorpay Payment',
        message:
          err?.message ||
          'Razorpay verification failed. If payment was debited, click Retry Verification below.',
        orderId: payload.razorpay_order_id,
        purchaseId: payload.purchaseId,
        transactionId: payload.razorpay_payment_id,
        razorpayPayload: payload,
      });
    } finally {
      setVerifyingOrderId(null);
    }
  };

  useEffect(() => {
    const unsubProd = dataService.subscribePaidProducts(setProducts, false);
    const unsubOffers = dataService.subscribeOffers(setOffers, false);
    dataService
      .getGatewayStatus()
      .then((s) => {
        const rzp = s.razorpay || s;
        setRazorpayStatus({
          configured: Boolean(rzp.configured),
          env: rzp.env || 'TEST',
          mode: rzp.mode || 'sandbox',
          keyId: rzp.keyId,
        });
      })
      .catch(() => {});

    let unsubPurchases: (() => void) | null = null;
    let unsubInt: (() => void) | null = null;
    let unsubSubs: (() => void) | null = null;
    if (user?.uid) {
      unsubPurchases = dataService.subscribePurchases(setPurchases, 'own', user.uid);
      unsubInt = dataService.subscribeInternship(user.uid, setInternship);
      unsubSubs = dataService.subscribeSubmissions(user.uid, setSubmissions);
    }

    return () => {
      unsubProd();
      unsubOffers();
      if (unsubPurchases) unsubPurchases();
      if (unsubInt) unsubInt();
      if (unsubSubs) unsubSubs();
    };
  }, [user?.uid]);

  const careerKitUnlock = useMemo(
    () =>
      isCareerKitUnlockedFromRecords({
        internship,
        submissions,
        user,
      }),
    [internship, submissions, user]
  );

  const activeProducts = useMemo(
    () => products.filter((p) => isProductAvailableForPurchase(p) && !isStoreProduct(p)),
    [products]
  );

  const activeOffers = useMemo(
    () => offers.filter((o) => getOfferStatus(o) === 'active'),
    [offers]
  );

  const getProductPurchaseStatus = (productId: string) => {
    const matching = purchases.filter((p) => p.productId === productId);
    const granted = matching.find(
      (p) => p.status === 'successful' && p.accessStatus === 'granted'
    );
    if (granted) return { state: 'purchased' as const, record: granted };
    const revoked = matching.find((p) => p.accessStatus === 'revoked');
    if (revoked) return { state: 'revoked' as const, record: revoked };
    const pending = matching.find((p) => p.status === 'pending');
    if (pending) return { state: 'pending' as const, record: pending };
    return { state: 'available' as const, record: null };
  };

  const handleApplyCoupon = async (product: PaidProduct, explicitCode?: string) => {
    const code = (explicitCode !== undefined ? explicitCode : couponInputs[product.id] || '')
      .trim()
      .toUpperCase();
    setCouponInputs((prev) => ({ ...prev, [product.id]: code }));
    if (!code) {
      setCouponResults((prev) => {
        const next = { ...prev };
        delete next[product.id];
        return next;
      });
      return;
    }
    const res = await dataService.validateCoupon(product, code);
    setCouponResults((prev) => ({ ...prev, [product.id]: res }));
  };

  const handleRazorpayPurchase = async (product: PaidProduct, couponCode?: string) => {
    if (!user) return;
    const orderRes = await dataService.createRazorpayOrder({
      productId: product.id,
      couponCode: couponCode || undefined,
      userName: user.name,
      customerEmail: user.email,
    });

    const loaded = await loadRazorpaySdk();
    if (!loaded || !window.Razorpay) {
      await dataService.recordRazorpayFailure(
        orderRes.purchaseId,
        'Razorpay Standard Checkout SDK could not be loaded.',
        { orderId: orderRes.orderId }
      );
      setStatusNotice({
        type: 'error',
        text: 'Unable to load Razorpay Checkout SDK. Please check your network and retry.',
      });
      return;
    }

    let settled = false;
    const rzp = new window.Razorpay({
      key: getPublicRazorpayKeyId(orderRes.keyId),
      amount: orderRes.amount,
      currency: orderRes.currency || 'INR',
      name: 'VirIntern',
      description: product.name,
      order_id: orderRes.orderId,
      prefill: {
        name: user.name || '',
        email: user.email || '',
        contact: customerPhone.trim() || undefined,
      },
      notes: {
        purchaseId: orderRes.purchaseId,
        productId: product.id,
      },
      theme: { color: '#0A66C2' },
      handler: async (response) => {
        settled = true;
        await runRazorpayVerification({
          purchaseId: orderRes.purchaseId,
          razorpay_order_id: response.razorpay_order_id,
          razorpay_payment_id: response.razorpay_payment_id,
          razorpay_signature: response.razorpay_signature,
          productName: product.name,
          customerEmail: user.email,
        });
      },
      modal: {
        ondismiss: async () => {
          if (settled) return;
          settled = true;
          await dataService.recordRazorpayFailure(
            orderRes.purchaseId,
            'Checkout dismissed before completing Razorpay payment.',
            { orderId: orderRes.orderId }
          );
          setPaymentResult({
            gateway: 'razorpay',
            status: 'failed',
            title: 'Payment Cancelled',
            message: 'Razorpay checkout was closed before completion. Access has not been unlocked.',
            orderId: orderRes.orderId,
            purchaseId: orderRes.purchaseId,
            amountLabel: formatCurrency(orderRes.amountInr, orderRes.currency),
          });
        },
      },
    });

    rzp.on('payment.failed', async (failEvent) => {
      if (settled) return;
      settled = true;
      const reason =
        failEvent?.error?.description ||
        failEvent?.error?.reason ||
        'Razorpay payment was declined or failed.';
      await dataService.recordRazorpayFailure(orderRes.purchaseId, reason, {
        orderId: orderRes.orderId,
      });
      setPaymentResult({
        gateway: 'razorpay',
        status: 'failed',
        title: 'Razorpay Payment Failed',
        message: reason,
        orderId: orderRes.orderId,
        purchaseId: orderRes.purchaseId,
        transactionId: failEvent?.error?.metadata?.payment_id,
        amountLabel: formatCurrency(orderRes.amountInr, orderRes.currency),
      });
    });

    rzp.open();
  };

  const handlePurchase = async (product: PaidProduct) => {
    if (!user) return;
    if (isCareerKitProduct(product) && !careerKitUnlock.unlocked && user.role !== 'admin') {
      setStatusNotice({
        type: 'info',
        text: 'Complete all 5 internship tasks to unlock your Career Kit.',
      });
      return;
    }
    setCheckingOutId(product.id);
    setStatusNotice(null);
    setPaymentResult(null);

    try {
      const applied = couponResults[product.id];
      const couponCode =
        applied?.valid && applied.offer
          ? applied.offer.couponCode
          : couponInputs[product.id]?.trim();

      await handleRazorpayPurchase(product, couponCode);
    } catch (err: any) {
      setStatusNotice({
        type: 'error',
        text: err?.message || 'Unable to start Razorpay checkout right now.',
      });
    } finally {
      setCheckingOutId(null);
    }
  };

  return (
    <div className="space-y-6">
      {paymentResult && (
        <div
          className={`p-5 rounded-2xl border space-y-2.5 ${
            paymentResult.status === 'successful'
              ? 'bg-emerald-50 border-emerald-200 text-[#057642]'
              : paymentResult.status === 'pending'
              ? 'bg-amber-50 border-amber-200 text-amber-900'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              {paymentResult.status === 'successful' ? (
                <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
              ) : paymentResult.status === 'pending' ? (
                <Clock className="w-5 h-5 shrink-0 mt-0.5" />
              ) : (
                <XCircle className="w-5 h-5 shrink-0 mt-0.5" />
              )}
              <div className="space-y-1">
                <h3 className="text-sm font-bold">{paymentResult.title}</h3>
                <p className="text-xs opacity-90">{paymentResult.message}</p>
                <div className="flex flex-wrap gap-3 text-[11px] font-mono pt-0.5">
                  {paymentResult.orderId && <span>Order: {paymentResult.orderId}</span>}
                  {paymentResult.transactionId && <span>Payment ID: {paymentResult.transactionId}</span>}
                  {paymentResult.amountLabel && <span>Amount: {paymentResult.amountLabel}</span>}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {paymentResult.status !== 'successful' &&
                paymentResult.razorpayPayload && (
                  <button
                    type="button"
                    disabled={Boolean(verifyingOrderId)}
                    onClick={() => runRazorpayVerification(paymentResult.razorpayPayload!)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-current text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${verifyingOrderId ? 'animate-spin' : ''}`} />
                    {verifyingOrderId ? 'Verifying...' : 'Retry Verification'}
                  </button>
                )}
              <button
                type="button"
                onClick={() => setPaymentResult(null)}
                className="text-xs font-semibold underline cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
        </div>
      )}

      {statusNotice && (
        <div
          className={`p-4 rounded-xl border text-xs font-medium flex items-start gap-2.5 ${
            statusNotice.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-[#057642]'
              : statusNotice.type === 'info'
              ? 'bg-blue-50 border-blue-200 text-[#0A66C2]'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          {statusNotice.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <span>{statusNotice.text}</span>
        </div>
      )}

      {/* Active Offers Banner */}
      {activeOffers.length > 0 && (
        <div className="vi-card rounded-2xl p-4 sm:p-5 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
            <Tag className="w-4 h-4 text-[#0A66C2]" />
            <span>Active Promotional Offers</span>
          </div>
          <div className="flex flex-wrap gap-2.5">
            {activeOffers.map((offer) => (
              <div
                key={offer.id}
                className="flex items-center gap-2.5 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs"
              >
                <span className="font-mono font-bold text-[#0A66C2]">{offer.couponCode}</span>
                <span className="text-slate-900 font-medium">
                  {offer.title} (
                  {offer.discountType === 'percentage'
                    ? `${offer.discountValue}% OFF`
                    : `${formatCurrency(offer.discountValue)} OFF`}
                  )
                </span>
                <span className="text-[11px] text-slate-500 tabular-nums">Valid till {offer.validTo}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Paid Offerings Catalog */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold text-slate-900 tracking-tight">
              Paid Career Packages & Premium Offerings
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Secured by Razorpay ({razorpayStatus.env}) — instant access unlocked after server verification
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <input
              type="tel"
              value={customerPhone}
              onChange={(e) => setCustomerPhone(e.target.value)}
              placeholder="Phone for checkout (optional, 10 digits)"
              className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 w-56 focus:outline-none focus:border-[#0A66C2]"
            />
            {!razorpayStatus.configured && (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-lg">
                <Lock className="w-3.5 h-3.5" />
                Gateway keys pending (Admin grants supported)
              </span>
            )}
          </div>
        </div>

        {activeProducts.length === 0 ? (
          <div className="vi-card rounded-2xl p-8 text-center text-xs text-slate-600">
            No paid packages or courses are currently published. Check back soon.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {activeProducts.map((product) => {
              const pStatus = getProductPurchaseStatus(product.id);
              const applied = couponResults[product.id];
              const finalPayable = applied?.valid ? applied.finalAmount : product.sellingPrice;
              const isExpanded = Boolean(expandedIds[product.id]);

              return (
                <div
                  key={product.id}
                  className="vi-card-interactive rounded-2xl p-5 sm:p-6 flex flex-col justify-between space-y-4"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <StoreProductCover product={product} size="sm" disableHoverZoom />
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[11px] font-bold uppercase tracking-wide text-[#0A66C2]">
                              {product.category}
                            </span>
                            {(product.badgeLabel || product.isFeatured || product.isPopular || product.isRecommended) && (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded">
                                <Sparkles className="w-3 h-3" />
                                {product.badgeLabel ||
                                  (product.isPopular
                                    ? 'Popular'
                                    : product.isRecommended
                                    ? 'Recommended'
                                    : 'Featured')}
                              </span>
                            )}
                          </div>
                          <h3 className="text-base font-bold text-[#191919] mt-0.5">
                            {product.name}
                          </h3>
                          <p className="text-xs text-[#666666] mt-0.5">{product.description}</p>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        {product.originalPrice > product.sellingPrice && (
                          <div className="text-xs text-slate-400 line-through tabular-nums">
                            {formatCurrency(product.originalPrice, product.currency)}
                          </div>
                        )}
                        <div className="text-2xl font-extrabold text-[#191919] tabular-nums">
                          {formatCurrency(finalPayable, product.currency)}
                        </div>
                        {product.discountPercentage > 0 && (
                          <div className="text-[11px] font-bold text-[#057642] tabular-nums">
                            {product.discountPercentage}% OFF
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#666666]">
                      <span>Access: {product.accessDuration}</span>
                      {product.limitedTimeOffer && product.offerExpiryDate && (
                        <span className="inline-flex items-center gap-1 text-amber-700 font-semibold">
                          <Clock className="w-3 h-3" />
                          Offer ends {product.offerExpiryDate}
                        </span>
                      )}
                    </div>

                    {product.features && product.features.length > 0 && (
                      <ul className="space-y-1.5 text-xs text-[#191919] pt-1">
                        {product.features
                          .slice(0, isExpanded ? product.features.length : 4)
                          .map((feat, idx) => (
                            <li key={idx} className="flex items-start gap-2">
                              <CheckCircle2 className="w-3.5 h-3.5 text-[#057642] shrink-0 mt-0.5" />
                              <span>{feat}</span>
                            </li>
                          ))}
                      </ul>
                    )}

                    {(product.fullDetails || (product.features && product.features.length > 4)) && (
                      <div>
                        {isExpanded && product.fullDetails && (
                          <p className="text-xs text-[#666666] leading-relaxed mb-2">
                            {product.fullDetails}
                          </p>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedIds((prev) => ({
                              ...prev,
                              [product.id]: !prev[product.id],
                            }))
                          }
                          className="inline-flex items-center gap-1 text-xs font-semibold text-[#0A66C2] hover:underline cursor-pointer"
                        >
                          {isExpanded ? (
                            <>
                              Show less <ChevronUp className="w-3.5 h-3.5" />
                            </>
                          ) : (
                            <>
                              View full details <ChevronDown className="w-3.5 h-3.5" />
                            </>
                          )}
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Coupon & Dual-Gateway Checkout Controls */}
                  <div className="pt-3 border-t border-slate-100 space-y-3">
                    {pStatus.state === 'purchased' ? (
                      <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-[#057642] flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-bold">
                          <ShieldCheck className="w-4 h-4" />
                          Purchased & Active ({pStatus.record?.accessDuration})
                        </span>
                        <span className="font-mono text-[11px]">
                          {pStatus.record?.transactionId || pStatus.record?.orderId}
                        </span>
                      </div>
                    ) : pStatus.state === 'revoked' ? (
                      <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-semibold">
                        Access Revoked: {pStatus.record?.revokedReason || 'Contact administrator'}
                      </div>
                    ) : isCareerKitProduct(product) && !careerKitUnlock.unlocked && user?.role !== 'admin' ? (
                      <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900">
                            <Lock className="w-4 h-4 text-slate-600" />
                            Career Kit Locked
                          </span>
                          <span className="text-xs font-semibold text-slate-600 tabular-nums">
                            {careerKitUnlock.completedCount} / 5 tasks completed
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-200 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[#0A66C2] transition-all duration-300"
                            style={{ width: `${Math.min(100, (careerKitUnlock.completedCount / 5) * 100)}%` }}
                          />
                        </div>
                        <p className="text-xs text-slate-600 leading-relaxed">
                          {careerKitUnlock.task5SubmittedOnly
                            ? 'Task 5 is awaiting verification. Complete all 5 internship tasks to unlock your Career Kit.'
                            : 'Complete all 5 internship tasks to unlock your Career Kit.'}
                        </p>
                        <button
                          type="button"
                          disabled
                          className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-slate-200 text-slate-500 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-not-allowed"
                        >
                          <Lock className="w-3.5 h-3.5" />
                          Locked until Task 5 is verified
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={couponInputs[product.id] || ''}
                            onChange={(e) =>
                              setCouponInputs((prev) => ({
                                ...prev,
                                [product.id]: e.target.value.toUpperCase(),
                              }))
                            }
                            placeholder="Have a coupon code?"
                            className="flex-1 px-3 py-2 rounded-lg border border-[#E0DFDC] text-xs font-mono uppercase focus:outline-none focus:border-[#0A66C2]"
                          />
                          <button
                            type="button"
                            onClick={() => handleApplyCoupon(product)}
                            className="px-3.5 py-2 rounded-lg border border-[#E0DFDC] text-xs font-semibold text-[#191919] hover:bg-slate-50 cursor-pointer"
                          >
                            Apply
                          </button>
                        </div>

                        {applied && (
                          <div
                            className={`text-xs font-medium ${
                              applied.valid ? 'text-[#057642]' : 'text-red-700'
                            }`}
                          >
                            {applied.valid && applied.offer
                              ? `Coupon ${applied.offer.couponCode} applied! Saved ${formatCurrency(
                                  applied.discountAmount,
                                  product.currency
                                )}. Payable: ${formatCurrency(applied.finalAmount, product.currency)}`
                              : applied.reason}
                          </div>
                        )}

                        {pStatus.state === 'pending' && pStatus.record && (
                          <div className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] font-semibold text-amber-800">
                            <span>
                              Order {pStatus.record.orderId} is pending Razorpay confirmation.
                            </span>
                            {pendingRzpVerify &&
                            (pendingRzpVerify.purchaseId === pStatus.record.id ||
                              pendingRzpVerify.razorpay_order_id === pStatus.record.orderId) ? (
                              <button
                                type="button"
                                disabled={verifyingOrderId === pStatus.record.orderId}
                                onClick={() => runRazorpayVerification(pendingRzpVerify)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-white border border-amber-300 text-amber-900 cursor-pointer"
                              >
                                <RefreshCw className="w-3 h-3" />
                                Retry Verify
                              </button>
                            ) : null}
                          </div>
                        )}

                        <button
                          type="button"
                          disabled={checkingOutId === product.id}
                          onClick={() => handlePurchase(product)}
                          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60"
                        >
                          <CreditCard className="w-4 h-4" />
                          {checkingOutId === product.id
                            ? 'Opening Razorpay Checkout...'
                            : `Pay with Razorpay (${formatCurrency(
                                finalPayable,
                                product.currency
                              )})`}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Student Purchase History & Historical Price Snapshots */}
      {purchases.length > 0 && (
        <div className="vi-card rounded-2xl p-5 sm:p-6 space-y-3">
          <div className="flex items-center gap-2">
            <Receipt className="w-4 h-4 text-[#0A66C2]" />
            <h3 className="text-base font-bold text-slate-900">My Purchases & Receipts</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3 font-semibold">Offering</th>
                  <th className="py-2 px-3 font-semibold">Price Snapshot</th>
                  <th className="py-2 px-3 font-semibold">Gateway &amp; Order Ref</th>
                  <th className="py-2 px-3 font-semibold">Status</th>
                  <th className="py-2 pl-3 font-semibold">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {purchases.map((pur) => {
                  const retryRzp =
                    pur.paymentGateway === 'razorpay'
                      ? readPendingRazorpayVerification(pur.id) ||
                        readPendingRazorpayVerification(pur.orderId)
                      : null;
                  return (
                    <tr key={pur.id}>
                      <td className="py-2.5 pr-3">
                        <p className="font-semibold text-[#191919]">{pur.productName}</p>
                        <p className="text-[#666666]">{pur.accessDuration}</p>
                      </td>
                      <td className="py-2.5 px-3 tabular-nums">
                        <p className="font-bold text-[#191919]">
                          {formatCurrency(pur.finalAmount, pur.currency)}
                        </p>
                        <p className="text-[11px] text-[#666666]">
                          List {formatCurrency(pur.sellingPriceAtPurchase, pur.currency)}
                          {pur.couponCode
                            ? ` • ${pur.couponCode} (-${formatCurrency(pur.offerDiscount, pur.currency)})`
                            : ''}
                        </p>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-[#666666]">
                        <div className="font-sans text-[10px] font-bold uppercase text-slate-500">
                          {pur.paymentGateway === 'admin_grant' ? 'Admin Grant' : 'Razorpay'}
                        </div>
                        <div>{pur.razorpayOrderId || pur.orderId}</div>
                        {(pur.razorpayPaymentId || pur.transactionId) && (
                          <div>Pay: {pur.razorpayPaymentId || pur.transactionId}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-bold uppercase ${
                              pur.status === 'successful' && pur.accessStatus === 'granted'
                                ? 'bg-emerald-50 text-[#057642]'
                                : pur.status === 'pending'
                                ? 'bg-amber-50 text-amber-800'
                                : 'bg-red-50 text-red-700'
                            }`}
                          >
                            {pur.accessStatus === 'revoked' ? 'revoked' : pur.status}
                          </span>
                          {pur.status === 'pending' &&
                            pur.paymentGateway === 'razorpay' &&
                            retryRzp && (
                              <button
                                type="button"
                                disabled={verifyingOrderId === pur.orderId}
                                onClick={() => runRazorpayVerification(retryRzp)}
                                className="text-[11px] font-semibold text-[#0A66C2] hover:underline cursor-pointer"
                              >
                                Retry Verify
                              </button>
                            )}
                        </div>
                      </td>
                      <td className="py-2.5 pl-3 text-[#666666] tabular-nums">
                        {new Date(pur.createdAt).toLocaleDateString()}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
