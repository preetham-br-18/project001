import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  CreditCard,
  Download,
  ExternalLink,
  FileText,
  HelpCircle,
  Layers,
  Lock,
  Package,
  RefreshCw,
  Search,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Star,
  Tag,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react';
import {
  CouponValidationResult,
  OfferCoupon,
  PaidProduct,
  ProductReview,
  ProtectedPurchaseAccessPayload,
  PurchaseRecord,
} from '../types';
import { useAuth } from '../contexts/AuthContext';
import { dataService } from '../services/dataService';
import {
  STORE_CATEGORY_SECTIONS,
  buildDynamicStoreSections,
  computeDiscountPercentage,
  formatCurrency,
  getOfferStatus,
  isProductAvailableForPurchase,
  isStoreProduct,
} from '../utils/pricingUtils';
import { StoreProductCover } from './StoreProductCover';
import { RevealSection, StaggerGrid, StaggerItem, TiltCard3D } from './MotionPrimitives';

const LazyStoreHero3DScene = lazy(() => import('./3d/StoreHero3DScene'));

declare global {
  interface Window {
    Cashfree?: (config: { mode: 'sandbox' | 'production' }) => {
      checkout: (options: {
        paymentSessionId: string;
        redirectTarget?: '_self' | '_blank' | '_top' | '_modal';
      }) => Promise<{
        error?: { message?: string };
        redirect?: boolean;
        paymentDetails?: { paymentMessage?: string };
      }>;
    };
  }
}

function loadCashfreeSdk(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (window.Cashfree) return Promise.resolve(true);
  return new Promise((resolve) => {
    const src = 'https://sdk.cashfree.com/js/v3/cashfree.js';
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) {
      existing.addEventListener('load', () => resolve(Boolean(window.Cashfree)));
      existing.addEventListener('error', () => resolve(false));
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = () => resolve(Boolean(window.Cashfree));
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

interface VirInternStoreViewProps {
  initialSection?: 'catalog' | 'my-purchases';
  onOpenAuth: (mode?: 'login' | 'register') => void;
}

interface PaymentResultBanner {
  status: 'successful' | 'pending' | 'failed';
  title: string;
  message: string;
  orderId?: string;
  purchaseId?: string;
  transactionId?: string;
  amountLabel?: string;
}

export const VirInternStoreView: React.FC<VirInternStoreViewProps> = ({
  initialSection = 'catalog',
  onOpenAuth,
}) => {
  const { user, refreshUser } = useAuth();
  const catalogRef = useRef<HTMLDivElement | null>(null);
  const returnHandledRef = useRef(false);

  const [storeSection, setStoreSection] = useState<'catalog' | 'my-purchases'>(initialSection);
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);

  const [products, setProducts] = useState<PaidProduct[]>([]);
  const [offers, setOffers] = useState<OfferCoupon[]>([]);
  const [purchases, setPurchases] = useState<PurchaseRecord[]>([]);
  const [gatewayStatus, setGatewayStatus] = useState<{
    configured: boolean;
    env: 'SANDBOX' | 'PRODUCTION';
    mode: 'sandbox' | 'production';
  }>({ configured: false, env: 'SANDBOX', mode: 'sandbox' });

  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<string>('All');
  const [openFaqIdx, setOpenFaqIdx] = useState<number | null>(0);
  const [showPreviewModal, setShowPreviewModal] = useState(false);

  // Checkout Modal State
  const [checkoutProduct, setCheckoutProduct] = useState<PaidProduct | null>(null);
  const [couponInput, setCouponInput] = useState('');
  const [couponResult, setCouponResult] = useState<CouponValidationResult | null>(null);
  const [validatingCoupon, setValidatingCoupon] = useState(false);
  const [customerPhone, setCustomerPhone] = useState('');
  const [processingPayment, setProcessingPayment] = useState(false);
  const [checkoutBanner, setCheckoutBanner] = useState<PaymentResultBanner | null>(null);
  const [verifyingOrderId, setVerifyingOrderId] = useState<string | null>(null);

  // PDP Reviews State
  const [reviews, setReviews] = useState<ProductReview[]>([]);
  const [loadingReviews, setLoadingReviews] = useState(false);
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewComment, setReviewComment] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);
  const [reviewNotice, setReviewNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  // Protected Reader / Download State
  const [readerPayload, setReaderPayload] = useState<ProtectedPurchaseAccessPayload | null>(null);
  const [loadingReaderId, setLoadingReaderId] = useState<string | null>(null);
  const [downloadingPurchaseId, setDownloadingPurchaseId] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  useEffect(() => {
    setStoreSection(initialSection);
  }, [initialSection]);

  useEffect(() => {
    const unsubProd = dataService.subscribePaidProducts(setProducts, false);
    const unsubOffers = dataService.subscribeOffers(setOffers, false);
    dataService
      .getGatewayStatus()
      .then((s) =>
        setGatewayStatus({
          configured: Boolean(s.configured),
          env: s.env || 'SANDBOX',
          mode: s.mode || 'sandbox',
        })
      )
      .catch(() => {});

    let unsubPurchases: (() => void) | null = null;
    if (user?.uid) {
      unsubPurchases = dataService.subscribePurchases(setPurchases, 'own', user.uid);
    } else {
      setPurchases([]);
    }

    return () => {
      unsubProd();
      unsubOffers();
      if (unsubPurchases) unsubPurchases();
    };
  }, [user?.uid]);

  const runServerVerification = async (params: { orderId?: string; purchaseId?: string }) => {
    const key = params.orderId || params.purchaseId || 'verify';
    setVerifyingOrderId(key);
    try {
      const res = await dataService.verifyCashfreePayment(params);
      if (res.status === 'successful') {
        await refreshUser();
        setCheckoutBanner({
          status: 'successful',
          title: 'Payment Verified & Digital Access Unlocked',
          message: res.message,
          orderId: res.purchase.orderId,
          purchaseId: res.purchase.id,
          transactionId: res.purchase.transactionId,
          amountLabel: formatCurrency(res.purchase.finalAmount, res.purchase.currency),
        });
      } else if (res.status === 'pending') {
        setCheckoutBanner({
          status: 'pending',
          title: 'Payment Verification Pending',
          message: res.message,
          orderId: res.purchase.orderId,
          purchaseId: res.purchase.id,
          amountLabel: formatCurrency(res.purchase.finalAmount, res.purchase.currency),
        });
      } else {
        setCheckoutBanner({
          status: 'failed',
          title: 'Payment Failed or Cancelled',
          message: res.message,
          orderId: res.purchase.orderId,
          purchaseId: res.purchase.id,
          amountLabel: formatCurrency(res.purchase.finalAmount, res.purchase.currency),
        });
      }
    } catch (err: any) {
      setCheckoutBanner({
        status: 'failed',
        title: 'Verification Could Not Be Completed',
        message:
          err?.message ||
          'Cashfree verification returned an error. Click Re-check Status if your bank confirmed payment.',
        orderId: params.orderId,
        purchaseId: params.purchaseId,
      });
    } finally {
      setVerifyingOrderId(null);
    }
  };

  // Handle Cashfree return redirect to ?tab=store&payment_status=verify&order_id=...&purchase_id=...
  useEffect(() => {
    if (!user?.uid || returnHandledRef.current || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const orderId = params.get('order_id') || undefined;
    const purchaseId = params.get('purchase_id') || undefined;
    const paymentStatus = params.get('payment_status');
    const tabParam = params.get('tab');

    if (paymentStatus === 'verify' && (orderId || purchaseId) && tabParam === 'store') {
      returnHandledRef.current = true;
      window.history.replaceState({}, document.title, window.location.pathname);
      setStoreSection('my-purchases');
      runServerVerification({ orderId, purchaseId });
    }
  }, [user?.uid]);

  const activeStoreProducts = useMemo(
    () =>
      products
        .filter((p) => isProductAvailableForPurchase(p) && isStoreProduct(p))
        .sort((a, b) => (a.displayOrder ?? 999) - (b.displayOrder ?? 999)),
    [products]
  );

  const filteredStoreProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeStoreProducts
      .filter((p) => (activeCategory === 'All' ? true : p.category === activeCategory))
      .filter(
        (p) =>
          !q ||
          p.name.toLowerCase().includes(q) ||
          (p.subtitle || '').toLowerCase().includes(q) ||
          p.description.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q)
      );
  }, [activeStoreProducts, searchQuery, activeCategory]);

  const dynamicSections = useMemo(
    () => buildDynamicStoreSections(filteredStoreProducts),
    [filteredStoreProducts]
  );

  const activeOffers = useMemo(
    () => offers.filter((o) => getOfferStatus(o) === 'active'),
    [offers]
  );

  const spotlightProduct = useMemo(() => {
    return (
      activeStoreProducts.find((p) => p.isFeatured) ||
      activeStoreProducts.find((p) => p.isBestSeller) ||
      activeStoreProducts[0] ||
      null
    );
  }, [activeStoreProducts]);

  const hero3DBooks = useMemo(() => {
    return activeStoreProducts.slice(0, 3).map((p) => ({
      title: p.name,
      category: p.category,
      formatLabel: p.digitalFormat || (p.productType || 'Digital Ebook').replace('_', ' '),
    }));
  }, [activeStoreProducts]);

  const selectedProduct = useMemo(
    () => activeStoreProducts.find((p) => p.id === selectedProductId) || null,
    [activeStoreProducts, selectedProductId]
  );

  useEffect(() => {
    if (!selectedProduct?.id) {
      setReviews([]);
      return;
    }
    setOpenFaqIdx(0);
    setReviewNotice(null);
    setLoadingReviews(true);
    dataService
      .getProductReviews(selectedProduct.id)
      .then((res) => setReviews(res.reviews || []))
      .catch(() => setReviews([]))
      .finally(() => setLoadingReviews(false));
  }, [selectedProduct?.id]);

  const getProductPurchaseRecord = (productId: string): PurchaseRecord | null => {
    const matches = purchases.filter((p) => p.productId === productId);
    return (
      matches.find((p) => p.status === 'successful' && p.accessStatus === 'granted') || null
    );
  };

  const verifiedPurchasesCount = useMemo(
    () =>
      purchases.filter((p) => p.status === 'successful' && p.accessStatus === 'granted').length,
    [purchases]
  );

  const handleOpenProductDetails = (product: PaidProduct) => {
    setSelectedProductId(product.id);
    setStoreSection('catalog');
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleOpenCheckout = (product: PaidProduct) => {
    if (!user) {
      onOpenAuth('login');
      return;
    }
    const owned = getProductPurchaseRecord(product.id);
    if (owned) {
      setStoreSection('my-purchases');
      setSelectedProductId(null);
      return;
    }
    setCheckoutProduct(product);
    setCouponInput('');
    setCouponResult(null);
    setCheckoutBanner(null);
  };

  const handleValidateCoupon = async (explicitCode?: string) => {
    if (!checkoutProduct) return;
    const code = (explicitCode !== undefined ? explicitCode : couponInput).trim().toUpperCase();
    setCouponInput(code);
    if (!code) {
      setCouponResult(null);
      return;
    }
    setValidatingCoupon(true);
    try {
      const res = await dataService.validateCoupon(checkoutProduct, code);
      setCouponResult(res);
    } finally {
      setValidatingCoupon(false);
    }
  };

  const handlePayWithCashfree = async () => {
    if (!user || !checkoutProduct) return;
    setProcessingPayment(true);
    setCheckoutBanner(null);

    try {
      const validCode =
        couponResult?.valid && couponResult.offer
          ? couponResult.offer.couponCode
          : couponInput.trim() || undefined;

      const orderRes = await dataService.createPaymentOrder({
        productId: checkoutProduct.id,
        couponCode: validCode,
        userName: user.name,
        customerPhone: customerPhone.trim() || undefined,
        returnTab: 'store',
      });

      const loaded = await loadCashfreeSdk();
      if (!loaded || !window.Cashfree) {
        await dataService.recordPaymentFailure(
          orderRes.purchase.id,
          'Cashfree Checkout SDK failed to initialize in browser.'
        );
        setCheckoutBanner({
          status: 'failed',
          title: 'Checkout SDK Unavailable',
          message: 'Could not load Cashfree secure checkout. Please check your connection and retry.',
          orderId: orderRes.orderId,
          purchaseId: orderRes.purchase.id,
        });
        return;
      }

      const cashfree = window.Cashfree({
        mode: orderRes.mode || gatewayStatus.mode || 'sandbox',
      });
      const result = await cashfree.checkout({
        paymentSessionId: orderRes.paymentSessionId,
        redirectTarget: '_modal',
      });

      if (result?.error) {
        const failureMsg =
          result.error.message || 'Payment was cancelled or declined during Cashfree checkout.';
        await dataService
          .recordPaymentFailure(orderRes.purchase.id, failureMsg)
          .catch(() => {});
        setCheckoutBanner({
          status: 'failed',
          title: 'Payment Not Completed',
          message: failureMsg,
          orderId: orderRes.orderId,
          purchaseId: orderRes.purchase.id,
        });
      } else if (result?.redirect) {
        setActionNotice({
          type: 'info',
          text: 'Redirecting to Cashfree secure checkout...',
        });
      } else {
        await runServerVerification({
          orderId: orderRes.orderId,
          purchaseId: orderRes.purchase.id,
        });
      }
    } catch (err: any) {
      setCheckoutBanner({
        status: 'failed',
        title: 'Unable to Initiate Cashfree Order',
        message: err?.message || 'Could not start payment checkout right now.',
      });
    } finally {
      setProcessingPayment(false);
    }
  };

  const handleOpenReader = async (purchase: PurchaseRecord) => {
    setLoadingReaderId(purchase.id);
    setActionNotice(null);
    try {
      const payload = await dataService.getProtectedPurchaseAccess(purchase.id);
      setReaderPayload(payload);
    } catch (err: any) {
      setActionNotice({
        type: 'error',
        text: err?.message || 'Unable to verify protected access for this purchase.',
      });
    } finally {
      setLoadingReaderId(null);
    }
  };

  const handleDownloadFile = async (purchase: PurchaseRecord) => {
    setDownloadingPurchaseId(purchase.id);
    setActionNotice(null);
    try {
      const resolvedFileName = await dataService.downloadProtectedPurchaseFile(purchase.id);
      setActionNotice({
        type: 'success',
        text: `Downloaded "${resolvedFileName}".`,
      });
    } catch (err: any) {
      setActionNotice({
        type: 'error',
        text: err?.message || 'Unable to download digital resource.',
      });
    } finally {
      setDownloadingPurchaseId(null);
    }
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProduct) return;
    setSubmittingReview(true);
    setReviewNotice(null);
    try {
      const res = await dataService.submitProductReview(selectedProduct.id, {
        rating: reviewRating,
        comment: reviewComment.trim(),
      });
      setReviews((prev) => {
        const filtered = prev.filter((r) => r.id !== res.review.id);
        return [res.review, ...filtered];
      });
      setReviewComment('');
      setReviewNotice({
        type: 'success',
        text: 'Thank you! Your verified purchaser review has been published.',
      });
    } catch (err: any) {
      setReviewNotice({
        type: 'error',
        text: err?.message || 'Could not submit your review.',
      });
    } finally {
      setSubmittingReview(false);
    }
  };

  const getSingleCardTag = (product: PaidProduct): string | null => {
    if (product.badgeLabel?.trim()) return product.badgeLabel.trim();
    if (product.isBestSeller) return 'Best Seller';
    if (product.isNewArrival) return 'New Arrival';
    if (product.isFeatured) return 'Featured';
    return null;
  };

  const renderProductCard = (product: PaidProduct) => {
    const ownedRecord = getProductPurchaseRecord(product.id);
    const discountPct = computeDiscountPercentage(product.originalPrice, product.sellingPrice);
    const singleTag = getSingleCardTag(product);
    const hasReviews = (product.reviewCount ?? 0) > 0 && (product.ratingAverage ?? 0) > 0;
    const topBenefits = (product.features || []).slice(0, 2);

    return (
      <TiltCard3D
        key={product.id}
        maxTilt={3}
        className="h-full bg-white rounded-2xl border border-slate-200/90 shadow-xs hover:shadow-lg transition-shadow flex flex-col overflow-hidden"
      >
        <div
          onClick={() => handleOpenProductDetails(product)}
          className="cursor-pointer p-3 pb-0"
        >
          <StoreProductCover product={product} size="md" />
        </div>

        <div className="p-5 flex-1 flex flex-col justify-between gap-4">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#0A66C2] truncate">
                {product.category}
              </span>
              {singleTag && (
                <span className="shrink-0 px-2 py-0.5 rounded-md bg-blue-50 text-[#0A66C2] border border-blue-200/70 text-[10px] font-bold uppercase tracking-wide">
                  {singleTag}
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => handleOpenProductDetails(product)}
              className="text-left block w-full cursor-pointer group"
            >
              <h3 className="text-base font-extrabold text-slate-900 leading-snug group-hover:text-[#0A66C2] transition-colors line-clamp-2">
                {product.name}
              </h3>
            </button>

            <p className="text-xs text-slate-600 leading-relaxed line-clamp-2">
              {product.subtitle || product.description}
            </p>

            {topBenefits.length > 0 && (
              <ul className="space-y-1 pt-1">
                {topBenefits.map((benefit, i) => (
                  <li key={i} className="flex items-start gap-1.5 text-[11px] text-slate-600">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                    <span className="line-clamp-1">{benefit}</span>
                  </li>
                ))}
              </ul>
            )}

            {hasReviews && (
              <div className="flex items-center gap-1.5 pt-1 text-xs font-semibold text-slate-800 tabular-nums">
                <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
                <span>{Number(product.ratingAverage).toFixed(1)}</span>
                <span className="text-slate-400 font-normal">
                  ({product.reviewCount} verified {product.reviewCount === 1 ? 'review' : 'reviews'})
                </span>
              </div>
            )}
          </div>

          <div className="pt-3.5 border-t border-slate-100 space-y-3">
            <div className="flex items-baseline justify-between gap-2">
              <div className="flex items-baseline gap-2 tabular-nums">
                <span className="text-xl font-extrabold text-slate-900">
                  {formatCurrency(product.sellingPrice, product.currency)}
                </span>
                {product.originalPrice > product.sellingPrice && (
                  <span className="text-xs text-slate-400 line-through">
                    {formatCurrency(product.originalPrice, product.currency)}
                  </span>
                )}
              </div>
              {discountPct > 0 && (
                <span className="text-[11px] font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-200/70 px-2 py-0.5 rounded-md tabular-nums">
                  {Math.round(discountPct)}% OFF
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => handleOpenProductDetails(product)}
                className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 hover:border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-700 transition-colors cursor-pointer"
              >
                View Details
              </button>
              {ownedRecord ? (
                <button
                  type="button"
                  onClick={() => {
                    setStoreSection('my-purchases');
                    setSelectedProductId(null);
                  }}
                  className="min-h-[40px] px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors cursor-pointer flex items-center justify-center gap-1"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Owned
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => handleOpenCheckout(product)}
                  className="min-h-[40px] px-3 py-2 rounded-xl bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-bold transition-colors shadow-xs cursor-pointer flex items-center justify-center gap-1"
                >
                  <CreditCard className="w-3.5 h-3.5" />
                  Buy Now
                </button>
              )}
            </div>
          </div>
        </div>
      </TiltCard3D>
    );
  };

  return (
    <div className="space-y-8">
      {/* =================================================================== */}
      {/* HERO BANNER (Catalog root view only) */}
      {/* =================================================================== */}
      {storeSection === 'catalog' && !selectedProduct && (
        <section className="relative overflow-hidden bg-gradient-to-br from-[#040915] via-[#0A1B3F] to-[#1A1650] text-white border-b border-white/10">
          <div className="pointer-events-none absolute -top-28 -left-24 w-96 h-96 rounded-full bg-sky-500/20 blur-3xl" />
          <div className="pointer-events-none absolute -bottom-32 right-0 w-[28rem] h-[28rem] rounded-full bg-indigo-500/25 blur-3xl" />

          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 sm:py-14 relative z-10">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
              <div className="lg:col-span-6 space-y-5">
                <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/10 border border-white/15 backdrop-blur-md text-xs font-bold text-sky-300 tracking-wide">
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  <span>VirIntern Store · Upgrade Your Skills. Unlock Your Potential.</span>
                </div>

                <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight leading-[1.1] text-white">
                  Your Next Career Breakthrough Starts Here.
                </h1>

                <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-xl">
                  Curated digital ebooks, technical interview playbooks, placement blueprints, and
                  hands-on engineering handbooks with instant Cashfree checkout and protected
                  lifetime digital access.
                </p>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      catalogRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                    }
                    className="min-h-[44px] px-6 py-3 rounded-xl bg-gradient-to-r from-[#0A66C2] to-indigo-600 hover:from-[#004182] hover:to-indigo-700 text-white text-sm font-bold shadow-lg shadow-blue-950/50 transition-all cursor-pointer inline-flex items-center gap-2"
                  >
                    <span>Explore Products</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (!user) {
                        onOpenAuth('login');
                        return;
                      }
                      setStoreSection('my-purchases');
                    }}
                    className="min-h-[44px] px-5 py-3 rounded-xl bg-white/10 hover:bg-white/15 border border-white/20 backdrop-blur-md text-white text-sm font-bold transition-colors cursor-pointer inline-flex items-center gap-2 tabular-nums"
                  >
                    <ShoppingBag className="w-4 h-4 text-sky-300" />
                    <span>
                      My Purchases{user && verifiedPurchasesCount > 0 ? ` (${verifiedPurchasesCount})` : ''}
                    </span>
                  </button>
                </div>

                {/* Real spotlight card when an active Store product exists */}
                {spotlightProduct && (
                  <div className="pt-2">
                    <div
                      onClick={() => handleOpenProductDetails(spotlightProduct)}
                      className="cursor-pointer p-4 rounded-2xl bg-white/10 hover:bg-white/[0.14] border border-white/15 backdrop-blur-md transition-colors flex flex-wrap sm:flex-nowrap items-center justify-between gap-4"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-sky-300">
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>Spotlight Edition · {spotlightProduct.category}</span>
                        </div>
                        <p className="text-sm font-extrabold text-white truncate">
                          {spotlightProduct.name}
                        </p>
                      </div>
                      <div className="flex items-center gap-3 shrink-0 tabular-nums">
                        <div className="text-right">
                          <p className="text-base font-extrabold text-white">
                            {formatCurrency(spotlightProduct.sellingPrice, spotlightProduct.currency)}
                          </p>
                          {spotlightProduct.originalPrice > spotlightProduct.sellingPrice && (
                            <p className="text-[11px] text-slate-400 line-through">
                              {formatCurrency(
                                spotlightProduct.originalPrice,
                                spotlightProduct.currency
                              )}
                            </p>
                          )}
                        </div>
                        <span className="px-3 py-1.5 rounded-lg bg-sky-400/20 text-sky-200 border border-sky-300/30 text-xs font-bold">
                          Inspect
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* 3D Rotating Hardcover Ebooks Showcase */}
              <div className="lg:col-span-6 h-[320px] sm:h-[390px] rounded-3xl bg-white/[0.04] border border-white/10 backdrop-blur-sm overflow-hidden">
                <Suspense
                  fallback={
                    <div className="w-full h-full flex items-center justify-center text-xs text-sky-200 font-semibold">
                      Loading 3D Digital Showcase...
                    </div>
                  }
                >
                  <LazyStoreHero3DScene featuredBooks={hero3DBooks} />
                </Suspense>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* =================================================================== */}
      {/* TOP BAR & CONTROLS */}
      {/* =================================================================== */}
      <div ref={catalogRef} className="max-w-7xl mx-auto px-4 sm:px-6 space-y-6 pt-2">
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-3.5 sm:p-4 rounded-2xl border border-slate-200/80 shadow-2xs">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setStoreSection('catalog');
                setSelectedProductId(null);
              }}
              className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer inline-flex items-center gap-2 ${
                storeSection === 'catalog'
                  ? 'bg-[#0A66C2] text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <BookOpen className="w-4 h-4" />
              <span>Store Catalog</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (!user) {
                  onOpenAuth('login');
                  return;
                }
                setStoreSection('my-purchases');
                setSelectedProductId(null);
              }}
              className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer inline-flex items-center gap-2 tabular-nums ${
                storeSection === 'my-purchases'
                  ? 'bg-[#0A66C2] text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <ShoppingBag className="w-4 h-4" />
              <span>
                My Purchases{user ? ` (${verifiedPurchasesCount})` : ''}
              </span>
            </button>
          </div>

          {storeSection === 'catalog' && !selectedProduct && (
            <div className="relative w-full sm:w-80">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search ebooks, interview guides, topics..."
                className="w-full pl-10 pr-4 py-2 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-[#0A66C2] outline-none text-xs text-slate-900"
              />
            </div>
          )}
        </div>

        {/* Action & Payment Result Notifications */}
        {actionNotice && (
          <div
            className={`p-4 rounded-xl border text-xs font-medium flex items-start justify-between gap-3 ${
              actionNotice.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : actionNotice.type === 'info'
                ? 'bg-blue-50 border-blue-200 text-[#0A66C2]'
                : 'bg-red-50 border-red-200 text-red-700'
            }`}
          >
            <span>{actionNotice.text}</span>
            <button
              type="button"
              onClick={() => setActionNotice(null)}
              className="p-0.5 rounded hover:bg-black/5 cursor-pointer"
              aria-label="Dismiss notice"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {checkoutBanner && !checkoutProduct && (
          <div
            className={`p-5 rounded-2xl border space-y-2.5 ${
              checkoutBanner.status === 'successful'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : checkoutBanner.status === 'pending'
                ? 'bg-amber-50 border-amber-200 text-amber-900'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                {checkoutBanner.status === 'successful' ? (
                  <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
                ) : checkoutBanner.status === 'pending' ? (
                  <Clock className="w-5 h-5 shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="w-5 h-5 shrink-0 mt-0.5" />
                )}
                <div className="space-y-1">
                  <h3 className="text-sm font-bold">{checkoutBanner.title}</h3>
                  <p className="text-xs opacity-90">{checkoutBanner.message}</p>
                  <div className="flex flex-wrap gap-3 text-[11px] font-mono pt-0.5">
                    {checkoutBanner.orderId && <span>Order: {checkoutBanner.orderId}</span>}
                    {checkoutBanner.transactionId && (
                      <span>Payment ID: {checkoutBanner.transactionId}</span>
                    )}
                    {checkoutBanner.amountLabel && <span>Paid: {checkoutBanner.amountLabel}</span>}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {checkoutBanner.status !== 'successful' &&
                  (checkoutBanner.orderId || checkoutBanner.purchaseId) && (
                    <button
                      type="button"
                      disabled={Boolean(verifyingOrderId)}
                      onClick={() =>
                        runServerVerification({
                          orderId: checkoutBanner.orderId,
                          purchaseId: checkoutBanner.purchaseId,
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-current text-xs font-bold cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${verifyingOrderId ? 'animate-spin' : ''}`}
                      />
                      Re-check Status
                    </button>
                  )}
                <button
                  type="button"
                  onClick={() => setCheckoutBanner(null)}
                  className="text-xs font-bold underline cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ================================================================= */}
        {/* VIEW 1: PRODUCT DETAILS PAGE (PDP) */}
        {/* ================================================================= */}
        {storeSection === 'catalog' && selectedProduct && (
          <div className="space-y-6 pb-16 sm:pb-8">
            <button
              type="button"
              onClick={() => setSelectedProductId(null)}
              className="inline-flex items-center gap-2 text-xs font-bold text-[#0A66C2] hover:underline cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              Back to VirIntern Store
            </button>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              {/* Left Editorial & Syllabus Column */}
              <div className="lg:col-span-7 space-y-6">
                <div className="bg-white rounded-3xl border border-slate-200/80 p-5 sm:p-7 space-y-5 shadow-2xs">
                  <StoreProductCover product={selectedProduct} size="lg" />

                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2.5 py-1 rounded-lg bg-blue-50 text-[#0A66C2] border border-blue-200/70 text-[11px] font-bold">
                      {selectedProduct.category}
                    </span>
                    {selectedProduct.digitalFormat && (
                      <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-semibold">
                        {selectedProduct.digitalFormat}
                      </span>
                    )}
                    {selectedProduct.version && (
                      <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-mono font-semibold">
                        v{selectedProduct.version}
                      </span>
                    )}
                    {selectedProduct.pageCount ? (
                      <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-semibold tabular-nums">
                        {selectedProduct.pageCount} Pages
                      </span>
                    ) : null}
                  </div>

                  <div className="space-y-2">
                    <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight leading-tight">
                      {selectedProduct.name}
                    </h2>
                    {selectedProduct.subtitle && (
                      <p className="text-sm sm:text-base font-medium text-slate-600">
                        {selectedProduct.subtitle}
                      </p>
                    )}
                  </div>

                  {(selectedProduct.reviewCount ?? 0) > 0 &&
                    (selectedProduct.ratingAverage ?? 0) > 0 && (
                      <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-200/80 text-xs font-bold text-amber-900 tabular-nums">
                        <Star className="w-4 h-4 text-amber-500 fill-amber-500" />
                        <span>{Number(selectedProduct.ratingAverage).toFixed(1)} / 5.0</span>
                        <span className="font-normal text-amber-800">
                          ({selectedProduct.reviewCount} verified{' '}
                          {selectedProduct.reviewCount === 1 ? 'review' : 'reviews'})
                        </span>
                      </div>
                    )}

                  <div className="pt-2 space-y-2">
                    <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wider">
                      About This Resource
                    </h3>
                    <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-line">
                      {selectedProduct.fullDetails || selectedProduct.description}
                    </p>
                  </div>
                </div>

                {/* Preview Pages / Sample Content */}
                {(selectedProduct.previewSampleText || selectedProduct.previewFileUrl) && (
                  <div className="bg-white rounded-3xl border border-slate-200/80 p-5 sm:p-7 space-y-4 shadow-2xs">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <div className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                          <FileText className="w-4 h-4" />
                        </div>
                        <div>
                          <h3 className="text-base font-extrabold text-slate-900">
                            Sample Content & Preview
                          </h3>
                          <p className="text-xs text-slate-500">
                            Inspect a free excerpt before purchasing
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {selectedProduct.previewSampleText && (
                          <button
                            type="button"
                            onClick={() => setShowPreviewModal(true)}
                            className="px-3.5 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold cursor-pointer"
                          >
                            Read Sample Excerpt
                          </button>
                        )}
                        {selectedProduct.previewFileUrl && (
                          <a
                            href={selectedProduct.previewFileUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-bold text-slate-700"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            {selectedProduct.previewFileName || 'Open Sample File'}
                          </a>
                        )}
                      </div>
                    </div>

                    {selectedProduct.previewSampleText && (
                      <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/70 text-xs text-slate-700 leading-relaxed whitespace-pre-line line-clamp-5">
                        {selectedProduct.previewSampleText}
                      </div>
                    )}
                  </div>
                )}

                {/* What You Will Learn */}
                {selectedProduct.whatYouWillLearn && selectedProduct.whatYouWillLearn.length > 0 && (
                  <div className="bg-white rounded-3xl border border-slate-200/80 p-5 sm:p-7 space-y-4 shadow-2xs">
                    <h3 className="text-base font-extrabold text-slate-900">
                      What You Will Learn
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {selectedProduct.whatYouWillLearn.map((item, idx) => (
                        <div
                          key={idx}
                          className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200/60"
                        >
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                          <span className="text-xs font-medium text-slate-800 leading-relaxed">
                            {item}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Contents & Chapters */}
                {selectedProduct.chapters && selectedProduct.chapters.length > 0 && (
                  <div className="bg-white rounded-3xl border border-slate-200/80 p-5 sm:p-7 space-y-4 shadow-2xs">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-base font-extrabold text-slate-900">
                        Contents & Chapters
                      </h3>
                      <span className="text-xs font-bold text-slate-500 tabular-nums">
                        {selectedProduct.chapters.length}{' '}
                        {selectedProduct.chapters.length === 1 ? 'Module' : 'Modules'}
                      </span>
                    </div>
                    <ol className="divide-y divide-slate-100">
                      {selectedProduct.chapters.map((chapter, idx) => (
                        <li key={idx} className="py-3 flex items-start gap-3 text-xs">
                          <span className="w-6 h-6 rounded-lg bg-blue-50 text-[#0A66C2] font-extrabold flex items-center justify-center shrink-0 tabular-nums">
                            {idx + 1}
                          </span>
                          <span className="font-semibold text-slate-800 pt-0.5">{chapter}</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                )}

                {/* Who Should Purchase It & Key Benefits */}
                {((selectedProduct.whoShouldBuy && selectedProduct.whoShouldBuy.length > 0) ||
                  (selectedProduct.features && selectedProduct.features.length > 0)) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                    {selectedProduct.features && selectedProduct.features.length > 0 && (
                      <div className="bg-white rounded-3xl border border-slate-200/80 p-5 space-y-3 shadow-2xs">
                        <h3 className="text-sm font-extrabold text-slate-900">Key Benefits</h3>
                        <ul className="space-y-2">
                          {selectedProduct.features.map((feat, idx) => (
                            <li
                              key={idx}
                              className="flex items-start gap-2 text-xs text-slate-700"
                            >
                              <Sparkles className="w-3.5 h-3.5 text-[#0A66C2] shrink-0 mt-0.5" />
                              <span>{feat}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {selectedProduct.whoShouldBuy && selectedProduct.whoShouldBuy.length > 0 && (
                      <div className="bg-white rounded-3xl border border-slate-200/80 p-5 space-y-3 shadow-2xs">
                        <h3 className="text-sm font-extrabold text-slate-900">
                          Who Should Purchase It
                        </h3>
                        <ul className="space-y-2">
                          {selectedProduct.whoShouldBuy.map((audience, idx) => (
                            <li
                              key={idx}
                              className="flex items-start gap-2 text-xs text-slate-700"
                            >
                              <UserCheck className="w-3.5 h-3.5 text-indigo-600 shrink-0 mt-0.5" />
                              <span>{audience}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}

                {/* FAQ Accordion */}
                {selectedProduct.faq && selectedProduct.faq.length > 0 && (
                  <div className="bg-white rounded-3xl border border-slate-200/80 p-5 sm:p-7 space-y-4 shadow-2xs">
                    <div className="flex items-center gap-2">
                      <HelpCircle className="w-4 h-4 text-[#0A66C2]" />
                      <h3 className="text-base font-extrabold text-slate-900">
                        Frequently Asked Questions
                      </h3>
                    </div>
                    <div className="space-y-2.5">
                      {selectedProduct.faq.map((item, idx) => {
                        const isOpen = openFaqIdx === idx;
                        return (
                          <div
                            key={idx}
                            className="rounded-2xl border border-slate-200/80 overflow-hidden"
                          >
                            <button
                              type="button"
                              onClick={() => setOpenFaqIdx(isOpen ? null : idx)}
                              className="w-full px-4 py-3 text-left flex items-center justify-between gap-3 bg-slate-50/70 hover:bg-slate-100/70 transition-colors cursor-pointer"
                            >
                              <span className="text-xs font-bold text-slate-900">
                                {item.question}
                              </span>
                              {isOpen ? (
                                <ChevronUp className="w-4 h-4 text-slate-500 shrink-0" />
                              ) : (
                                <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                              )}
                            </button>
                            {isOpen && (
                              <div className="px-4 py-3 text-xs text-slate-600 leading-relaxed bg-white border-t border-slate-100">
                                {item.answer}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Verified Student Reviews */}
                <div className="bg-white rounded-3xl border border-slate-200/80 p-5 sm:p-7 space-y-4 shadow-2xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-base font-extrabold text-slate-900">
                      Verified Purchaser Reviews
                    </h3>
                    {reviews.length > 0 && (
                      <span className="text-xs font-semibold text-slate-500 tabular-nums">
                        {reviews.length} {reviews.length === 1 ? 'review' : 'reviews'}
                      </span>
                    )}
                  </div>

                  {loadingReviews ? (
                    <p className="text-xs text-slate-500">Loading verified reviews...</p>
                  ) : reviews.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      No verified reviews submitted for this resource yet.
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {reviews.map((rev) => (
                        <div
                          key={rev.id}
                          className="p-4 rounded-2xl bg-slate-50 border border-slate-200/70 space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-bold text-slate-900">
                                {rev.userName}
                              </span>
                              <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                                Verified Buyer
                              </span>
                            </div>
                            <div className="flex items-center gap-0.5 text-amber-500">
                              {[1, 2, 3, 4, 5].map((star) => (
                                <Star
                                  key={star}
                                  className={`w-3.5 h-3.5 ${
                                    star <= rev.rating
                                      ? 'fill-amber-500 text-amber-500'
                                      : 'text-slate-300'
                                  }`}
                                />
                              ))}
                            </div>
                          </div>
                          <p className="text-xs text-slate-700 leading-relaxed">{rev.comment}</p>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Review submission only enabled for verified owners */}
                  {user && getProductPurchaseRecord(selectedProduct.id) && (
                    <form
                      onSubmit={handleSubmitReview}
                      className="pt-4 border-t border-slate-200 space-y-3"
                    >
                      <p className="text-xs font-bold text-slate-900">
                        Share Your Verified Review
                      </p>
                      <div className="flex items-center gap-1.5">
                        {[1, 2, 3, 4, 5].map((star) => (
                          <button
                            key={star}
                            type="button"
                            onClick={() => setReviewRating(star)}
                            className="p-1 cursor-pointer"
                            aria-label={`Rate ${star} stars`}
                          >
                            <Star
                              className={`w-5 h-5 ${
                                star <= reviewRating
                                  ? 'fill-amber-500 text-amber-500'
                                  : 'text-slate-300'
                              }`}
                            />
                          </button>
                        ))}
                      </div>
                      <textarea
                        rows={3}
                        required
                        minLength={3}
                        maxLength={2000}
                        value={reviewComment}
                        onChange={(e) => setReviewComment(e.target.value)}
                        placeholder="How did this resource help your preparation?"
                        className="w-full p-3 rounded-xl border border-slate-200 text-xs text-slate-900 focus:border-[#0A66C2] outline-none"
                      />
                      {reviewNotice && (
                        <p
                          className={`text-xs font-medium ${
                            reviewNotice.type === 'success' ? 'text-emerald-700' : 'text-red-600'
                          }`}
                        >
                          {reviewNotice.text}
                        </p>
                      )}
                      <button
                        type="submit"
                        disabled={submittingReview}
                        className="px-4 py-2 rounded-xl bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                      >
                        {submittingReview ? 'Submitting...' : 'Submit Verified Review'}
                      </button>
                    </form>
                  )}
                </div>
              </div>

              {/* Right Contiguous Sticky Purchase Module */}
              <div className="lg:col-span-5 lg:sticky lg:top-24 space-y-4">
                <div className="bg-white rounded-3xl border border-slate-200 shadow-lg p-6 space-y-5">
                  <div className="space-y-1">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#0A66C2]">
                      {selectedProduct.category}
                    </span>
                    <h3 className="text-xl font-extrabold text-slate-900 leading-snug">
                      {selectedProduct.name}
                    </h3>
                  </div>

                  <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2 tabular-nums">
                    <div className="flex items-baseline justify-between gap-2">
                      <div className="flex items-baseline gap-2.5">
                        <span className="text-3xl font-extrabold text-slate-900">
                          {formatCurrency(
                            selectedProduct.sellingPrice,
                            selectedProduct.currency
                          )}
                        </span>
                        {selectedProduct.originalPrice > selectedProduct.sellingPrice && (
                          <span className="text-sm text-slate-400 line-through">
                            {formatCurrency(
                              selectedProduct.originalPrice,
                              selectedProduct.currency
                            )}
                          </span>
                        )}
                      </div>
                      {computeDiscountPercentage(
                        selectedProduct.originalPrice,
                        selectedProduct.sellingPrice
                      ) > 0 && (
                        <span className="px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-800 text-xs font-extrabold">
                          Save{' '}
                          {Math.round(
                            computeDiscountPercentage(
                              selectedProduct.originalPrice,
                              selectedProduct.sellingPrice
                            )
                          )}
                          %
                        </span>
                      )}
                    </div>

                    {selectedProduct.limitedTimeOffer && selectedProduct.offerExpiryDate && (
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-700 pt-1">
                        <Clock className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          Limited-time offer valid through {selectedProduct.offerExpiryDate}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="space-y-2.5 text-xs text-slate-700">
                    <div className="flex items-center justify-between py-1.5 border-b border-slate-100">
                      <span className="text-slate-500">Access Duration</span>
                      <span className="font-bold text-slate-900">
                        {selectedProduct.accessDuration || 'Lifetime'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between py-1.5 border-b border-slate-100">
                      <span className="text-slate-500">Format</span>
                      <span className="font-bold text-slate-900">
                        {selectedProduct.digitalFormat || 'Protected Digital Resource'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between py-1.5">
                      <span className="text-slate-500">Delivery</span>
                      <span className="font-bold text-emerald-700">
                        Instant Unlock in My Purchases
                      </span>
                    </div>
                  </div>

                  {(() => {
                    const owned = getProductPurchaseRecord(selectedProduct.id);
                    if (owned) {
                      return (
                        <div className="space-y-2.5">
                          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800 flex items-center gap-2">
                            <CheckCircle2 className="w-4 h-4 shrink-0" />
                            <span>You already own this digital resource</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleOpenReader(owned)}
                            className="w-full min-h-[44px] px-4 py-3 rounded-xl bg-[#0A66C2] hover:bg-[#004182] text-white text-sm font-bold cursor-pointer flex items-center justify-center gap-2"
                          >
                            <BookOpen className="w-4 h-4" />
                            Open Digital Reader
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDownloadFile(owned)}
                            className="w-full min-h-[44px] px-4 py-3 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-800 text-sm font-bold cursor-pointer flex items-center justify-center gap-2"
                          >
                            <Download className="w-4 h-4" />
                            Download Digital Copy
                          </button>
                        </div>
                      );
                    }
                    return (
                      <button
                        type="button"
                        onClick={() => handleOpenCheckout(selectedProduct)}
                        className="w-full min-h-[48px] px-5 py-3.5 rounded-xl bg-gradient-to-r from-[#0A66C2] to-indigo-600 hover:from-[#004182] hover:to-indigo-700 text-white text-sm font-extrabold shadow-md transition-all cursor-pointer flex items-center justify-center gap-2"
                      >
                        <CreditCard className="w-4 h-4" />
                        <span>
                          {user
                            ? `Buy Now · ${formatCurrency(
                                selectedProduct.sellingPrice,
                                selectedProduct.currency
                              )}`
                            : 'Sign In to Purchase'}
                        </span>
                      </button>
                    );
                  })()}

                  <div className="flex items-center gap-2 text-[11px] text-slate-500 pt-1">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>
                      Secured by Cashfree ({gatewayStatus.env}) with server-side verification &
                      protected digital access.
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Mobile Fixed Bottom Sticky CTA Bar */}
            {!getProductPurchaseRecord(selectedProduct.id) && (
              <div className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200 px-4 py-3 flex items-center justify-between gap-3">
                <div className="tabular-nums">
                  <p className="text-base font-extrabold text-slate-900">
                    {formatCurrency(selectedProduct.sellingPrice, selectedProduct.currency)}
                  </p>
                  {selectedProduct.originalPrice > selectedProduct.sellingPrice && (
                    <p className="text-[11px] text-slate-400 line-through">
                      {formatCurrency(selectedProduct.originalPrice, selectedProduct.currency)}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => handleOpenCheckout(selectedProduct)}
                  className="flex-1 max-w-[220px] min-h-[44px] px-4 py-2.5 rounded-xl bg-[#0A66C2] text-white text-xs font-extrabold cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <CreditCard className="w-4 h-4" />
                  <span>{user ? 'Buy Now' : 'Sign In to Buy'}</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* ================================================================= */}
        {/* VIEW 2: STORE CATALOG SECTIONS */}
        {/* ================================================================= */}
        {storeSection === 'catalog' && !selectedProduct && (
          <div className="space-y-8">
            {/* Active Coupons Banner (only if real active offers exist) */}
            {activeOffers.length > 0 && (
              <div className="bg-white rounded-2xl border border-slate-200/80 p-4 flex flex-wrap items-center gap-3 shadow-2xs">
                <div className="flex items-center gap-1.5 text-xs font-extrabold text-slate-900 shrink-0">
                  <Tag className="w-4 h-4 text-[#0A66C2]" />
                  <span>Active Store Coupons:</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {activeOffers.map((offer) => (
                    <div
                      key={offer.id}
                      className="px-3 py-1.5 rounded-xl bg-blue-50/70 border border-blue-200/80 text-xs flex items-center gap-2"
                    >
                      <span className="font-mono font-extrabold text-[#0A66C2]">
                        {offer.couponCode}
                      </span>
                      <span className="text-slate-700 font-medium">
                        {offer.discountType === 'percentage'
                          ? `${offer.discountValue}% OFF`
                          : `${formatCurrency(offer.discountValue)} OFF`}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Category Filter Strip */}
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {['All', ...STORE_CATEGORY_SECTIONS].map((cat) => {
                const count =
                  cat === 'All'
                    ? activeStoreProducts.length
                    : activeStoreProducts.filter((p) => p.category === cat).length;
                if (cat !== 'All' && count === 0) return null;
                const active = activeCategory === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setActiveCategory(cat)}
                    className={`min-h-[38px] px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition-colors cursor-pointer tabular-nums ${
                      active
                        ? 'bg-slate-900 text-white'
                        : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {cat} ({count})
                  </button>
                );
              })}
            </div>

            {dynamicSections.length === 0 ? (
              <div className="bg-white rounded-3xl border border-slate-200/80 p-10 text-center space-y-3 shadow-2xs">
                <div className="w-12 h-12 rounded-2xl bg-blue-50 text-[#0A66C2] flex items-center justify-center mx-auto">
                  <Package className="w-6 h-6" />
                </div>
                <h3 className="text-lg font-extrabold text-slate-900">
                  {activeStoreProducts.length === 0
                    ? 'VirIntern Store Catalog Is Preparing New Editions'
                    : 'No Digital Products Match Your Filter'}
                </h3>
                <p className="text-xs text-slate-600 max-w-md mx-auto leading-relaxed">
                  {activeStoreProducts.length === 0
                    ? 'Administrators can publish ebooks, interview guides, and technical study kits from the Admin Portal.'
                    : 'Try clearing your search term or switching back to All categories.'}
                </p>
                {activeStoreProducts.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setActiveCategory('All');
                    }}
                    className="px-4 py-2 rounded-xl bg-[#0A66C2] text-white text-xs font-bold cursor-pointer"
                  >
                    Reset Filters
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-12">
                {dynamicSections.map((group) => (
                  <RevealSection key={group.id} className="space-y-4">
                    <div className="flex items-end justify-between gap-4 border-b border-slate-200/80 pb-3">
                      <div>
                        <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-tight">
                          {group.title}
                        </h2>
                        <p className="text-xs text-slate-500 mt-0.5">{group.subtitle}</p>
                      </div>
                      <span className="text-xs font-bold text-slate-500 tabular-nums shrink-0">
                        {group.items.length}{' '}
                        {group.items.length === 1 ? 'Product' : 'Products'}
                      </span>
                    </div>

                    <StaggerGrid className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                      {group.items.map((prod) => (
                        <StaggerItem key={`${group.id}-${prod.id}`} className="h-full">
                          {renderProductCard(prod)}
                        </StaggerItem>
                      ))}
                    </StaggerGrid>
                  </RevealSection>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ================================================================= */}
        {/* VIEW 3: MY PURCHASES LIBRARY */}
        {/* ================================================================= */}
        {storeSection === 'my-purchases' && (
          <div className="space-y-6">
            <div className="bg-white rounded-3xl border border-slate-200/80 p-6 space-y-5 shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-xl font-extrabold text-slate-900 tracking-tight">
                    My Purchased Digital Library
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Protected access to your verified ebooks, interview guides, and career resources —
                    even if catalog listings change later.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setStoreSection('catalog');
                    setSelectedProductId(null);
                  }}
                  className="px-4 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  Browse Store
                </button>
              </div>

              {purchases.length === 0 ? (
                <div className="py-12 text-center space-y-3 border border-dashed border-slate-200 rounded-2xl">
                  <ShoppingBag className="w-8 h-8 text-slate-300 mx-auto" />
                  <p className="text-sm font-bold text-slate-700">No digital purchases yet</p>
                  <p className="text-xs text-slate-500 max-w-sm mx-auto">
                    Explore our interview playbooks, AI guides, and placement kits to unlock
                    lifetime access.
                  </p>
                  <button
                    type="button"
                    onClick={() => setStoreSection('catalog')}
                    className="px-4 py-2 rounded-xl bg-[#0A66C2] text-white text-xs font-bold cursor-pointer"
                  >
                    Explore VirIntern Store
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {purchases.map((pur) => {
                    const granted =
                      pur.status === 'successful' && pur.accessStatus === 'granted';
                    const liveProd = products.find((p) => p.id === pur.productId);
                    const coverModel: PaidProduct = liveProd || {
                      id: pur.productId,
                      name: pur.productName,
                      description: '',
                      fullDetails: '',
                      category: pur.productCategory,
                      thumbnailUrl: pur.productThumbnailSnapshot,
                      digitalFormat: pur.digitalFormatSnapshot,
                      originalPrice: pur.originalPrice,
                      sellingPrice: pur.sellingPriceAtPurchase,
                      discountPercentage: 0,
                      features: [],
                      accessDuration: pur.accessDuration,
                      currency: pur.currency,
                      isActive: true,
                      isVisible: true,
                      isFeatured: false,
                      displayOrder: 1,
                      createdAt: pur.createdAt,
                      updatedAt: pur.updatedAt,
                    };

                    return (
                      <div
                        key={pur.id}
                        className="p-4 rounded-2xl border border-slate-200 bg-slate-50/60 flex flex-col justify-between gap-4"
                      >
                        <div className="flex items-start gap-3.5">
                          <StoreProductCover
                            product={coverModel}
                            thumbnailOverride={
                              pur.productThumbnailSnapshot || liveProd?.thumbnailUrl
                            }
                            size="sm"
                          />
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-[10px] font-bold uppercase tracking-wider text-[#0A66C2]">
                                {pur.productCategory}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                                  granted
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : pur.status === 'pending'
                                    ? 'bg-amber-100 text-amber-800'
                                    : 'bg-red-100 text-red-700'
                                }`}
                              >
                                {granted
                                  ? 'Access Unlocked'
                                  : pur.accessStatus === 'revoked'
                                  ? 'Access Revoked'
                                  : pur.status.toUpperCase()}
                              </span>
                            </div>

                            <h3 className="text-sm font-extrabold text-slate-900 leading-snug">
                              {pur.productName}
                            </h3>

                            <div className="text-[11px] text-slate-500 space-y-0.5 tabular-nums">
                              <p>
                                Purchased {new Date(pur.verifiedAt || pur.createdAt).toLocaleDateString()} ·{' '}
                                <span className="font-bold text-slate-800">
                                  {formatCurrency(pur.finalAmount, pur.currency)}
                                </span>
                              </p>
                              <p className="font-mono text-[10px] truncate">
                                Order: {pur.orderId}
                                {pur.transactionId ? ` · Txn: ${pur.transactionId}` : ''}
                              </p>
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200/70">
                          {granted ? (
                            <>
                              <button
                                type="button"
                                disabled={loadingReaderId === pur.id}
                                onClick={() => handleOpenReader(pur)}
                                className="flex-1 min-h-[38px] px-3 py-2 rounded-xl bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-bold cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50"
                              >
                                <BookOpen className="w-3.5 h-3.5" />
                                {loadingReaderId === pur.id ? 'Opening...' : 'Open Digital Reader'}
                              </button>
                              <button
                                type="button"
                                disabled={downloadingPurchaseId === pur.id}
                                onClick={() => handleDownloadFile(pur)}
                                className="min-h-[38px] px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50"
                              >
                                <Download className="w-3.5 h-3.5" />
                                {downloadingPurchaseId === pur.id ? 'Preparing...' : 'Download'}
                              </button>
                            </>
                          ) : pur.status === 'pending' ? (
                            <button
                              type="button"
                              disabled={Boolean(verifyingOrderId)}
                              onClick={() =>
                                runServerVerification({
                                  orderId: pur.orderId,
                                  purchaseId: pur.id,
                                })
                              }
                              className="w-full min-h-[38px] px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50"
                            >
                              <RefreshCw
                                className={`w-3.5 h-3.5 ${
                                  verifyingOrderId ? 'animate-spin' : ''
                                }`}
                              />
                              Re-check Payment Status
                            </button>
                          ) : (
                            <p className="text-[11px] text-red-600 font-medium">
                              {pur.revokedReason ||
                                pur.failureReason ||
                                'Access unavailable for this transaction.'}
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* =================================================================== */}
      {/* CHECKOUT ORDER SUMMARY MODAL (CASHFREE ONLY) */}
      {/* ================================================================= */}
      {checkoutProduct && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-lg w-full overflow-hidden max-h-[92vh] flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/70">
              <div className="flex items-center gap-2">
                <Lock className="w-4 h-4 text-[#0A66C2]" />
                <h3 className="text-sm font-extrabold text-slate-900">
                  Order Summary & Cashfree Checkout
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setCheckoutProduct(null)}
                className="p-1.5 rounded-lg hover:bg-slate-200/70 text-slate-500 cursor-pointer"
                aria-label="Close checkout"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-5 overflow-y-auto">
              {/* Item Preview */}
              <div className="flex items-start gap-3.5 p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80">
                <StoreProductCover product={checkoutProduct} size="sm" />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-[#0A66C2]">
                    {checkoutProduct.category}
                  </span>
                  <p className="text-sm font-extrabold text-slate-900 leading-snug">
                    {checkoutProduct.name}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {checkoutProduct.digitalFormat || 'Digital Resource'} ·{' '}
                    {checkoutProduct.accessDuration || 'Lifetime'} access
                  </p>
                </div>
              </div>

              {/* Verification Result inside Modal */}
              {checkoutBanner && (
                <div
                  className={`p-4 rounded-2xl border space-y-2 ${
                    checkoutBanner.status === 'successful'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : checkoutBanner.status === 'pending'
                      ? 'bg-amber-50 border-amber-200 text-amber-900'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    {checkoutBanner.status === 'successful' ? (
                      <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
                    ) : checkoutBanner.status === 'pending' ? (
                      <Clock className="w-5 h-5 shrink-0 mt-0.5" />
                    ) : (
                      <XCircle className="w-5 h-5 shrink-0 mt-0.5" />
                    )}
                    <div className="space-y-1 text-xs">
                      <p className="font-extrabold">{checkoutBanner.title}</p>
                      <p className="opacity-90">{checkoutBanner.message}</p>
                      {checkoutBanner.orderId && (
                        <p className="font-mono text-[11px]">Order ID: {checkoutBanner.orderId}</p>
                      )}
                      {checkoutBanner.transactionId && (
                        <p className="font-mono text-[11px]">
                          Transaction ID: {checkoutBanner.transactionId}
                        </p>
                      )}
                    </div>
                  </div>
                  {checkoutBanner.status === 'successful' ? (
                    <button
                      type="button"
                      onClick={() => {
                        setCheckoutProduct(null);
                        setSelectedProductId(null);
                        setStoreSection('my-purchases');
                      }}
                      className="w-full py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold cursor-pointer"
                    >
                      Open My Purchases & Download
                    </button>
                  ) : checkoutBanner.orderId || checkoutBanner.purchaseId ? (
                    <button
                      type="button"
                      disabled={Boolean(verifyingOrderId)}
                      onClick={() =>
                        runServerVerification({
                          orderId: checkoutBanner.orderId,
                          purchaseId: checkoutBanner.purchaseId,
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-current text-xs font-bold cursor-pointer"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${verifyingOrderId ? 'animate-spin' : ''}`}
                      />
                      Re-check Status
                    </button>
                  ) : null}
                </div>
              )}

              {/* Coupon Input */}
              {(!checkoutBanner || checkoutBanner.status !== 'successful') && (
                <>
                  <div className="space-y-2">
                    <label className="text-xs font-bold text-slate-700 block">
                      Coupon / Offer Code (Optional)
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={couponInput}
                        onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                        placeholder="Enter coupon code"
                        className="flex-1 px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-mono uppercase focus:border-[#0A66C2] outline-none"
                      />
                      <button
                        type="button"
                        disabled={validatingCoupon}
                        onClick={() => handleValidateCoupon()}
                        className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                      >
                        {validatingCoupon ? 'Checking...' : 'Apply'}
                      </button>
                    </div>

                    {couponResult && (
                      <p
                        className={`text-xs font-semibold ${
                          couponResult.valid ? 'text-emerald-700' : 'text-red-600'
                        }`}
                      >
                        {couponResult.valid
                          ? `Coupon applied: -${formatCurrency(
                              couponResult.discountAmount,
                              checkoutProduct.currency
                            )}`
                          : couponResult.reason || 'Coupon is not valid.'}
                      </p>
                    )}
                  </div>

                  {/* Optional Phone for Cashfree */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-700 block">
                      Phone Number for Cashfree Receipt (Optional)
                    </label>
                    <input
                      type="tel"
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      placeholder="10-digit mobile number"
                      className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-xs focus:border-[#0A66C2] outline-none"
                    />
                  </div>

                  {/* Price Breakdown */}
                  <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2 text-xs tabular-nums">
                    <div className="flex justify-between text-slate-600">
                      <span>Original Price</span>
                      <span className="line-through">
                        {formatCurrency(checkoutProduct.originalPrice, checkoutProduct.currency)}
                      </span>
                    </div>
                    <div className="flex justify-between text-slate-700 font-semibold">
                      <span>Store Selling Price</span>
                      <span>
                        {formatCurrency(checkoutProduct.sellingPrice, checkoutProduct.currency)}
                      </span>
                    </div>
                    {couponResult?.valid && couponResult.discountAmount > 0 && (
                      <div className="flex justify-between text-emerald-700 font-semibold">
                        <span>Coupon Discount ({couponResult.offer?.couponCode})</span>
                        <span>
                          -{formatCurrency(couponResult.discountAmount, checkoutProduct.currency)}
                        </span>
                      </div>
                    )}
                    <div className="pt-2 border-t border-slate-200 flex justify-between items-baseline text-sm font-extrabold text-slate-900">
                      <span>Payable Amount</span>
                      <span>
                        {formatCurrency(
                          couponResult?.valid
                            ? couponResult.finalAmount
                            : checkoutProduct.sellingPrice,
                          checkoutProduct.currency
                        )}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={processingPayment}
                    onClick={handlePayWithCashfree}
                    className="w-full min-h-[46px] px-5 py-3 rounded-xl bg-gradient-to-r from-[#0A66C2] to-indigo-600 hover:from-[#004182] hover:to-indigo-700 text-white text-sm font-extrabold shadow-md cursor-pointer disabled:opacity-50 flex items-center justify-center gap-2"
                  >
                    <CreditCard className="w-4 h-4" />
                    {processingPayment
                      ? 'Connecting to Cashfree...'
                      : `Pay ${formatCurrency(
                          couponResult?.valid
                            ? couponResult.finalAmount
                            : checkoutProduct.sellingPrice,
                          checkoutProduct.currency
                        )} via Cashfree`}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* SAMPLE PREVIEW MODAL */}
      {/* ================================================================= */}
      {showPreviewModal && selectedProduct && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-2xl w-full max-h-[85vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#0A66C2]">
                  Free Sample Preview
                </p>
                <h3 className="text-sm font-extrabold text-slate-900">{selectedProduct.name}</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowPreviewModal(false)}
                className="p-1.5 rounded-lg hover:bg-slate-200/70 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto text-sm text-slate-700 leading-relaxed whitespace-pre-line">
              {selectedProduct.previewSampleText || 'Preview sample text is not attached yet.'}
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* PROTECTED DIGITAL READER MODAL */}
      {/* ================================================================= */}
      {readerPayload && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50">
              <div className="min-w-0">
                <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                  Verified Protected Edition · {readerPayload.productContent.category}
                </span>
                <h3 className="text-base font-extrabold text-slate-900 truncate">
                  {readerPayload.productContent.name}
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={downloadingPurchaseId === readerPayload.purchase.id}
                  onClick={() => handleDownloadFile(readerPayload.purchase)}
                  className="px-3.5 py-2 rounded-xl bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  {readerPayload.hasUploadedFile
                    ? `Download ${readerPayload.digitalFileName || 'Digital File'}`
                    : 'Download Digital Edition'}
                </button>
                <button
                  type="button"
                  onClick={() => setReaderPayload(null)}
                  className="p-2 rounded-lg hover:bg-slate-200/70 text-slate-500 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-6 overflow-y-auto space-y-6">
              {readerPayload.productContent.subtitle && (
                <p className="text-sm font-semibold text-slate-700">
                  {readerPayload.productContent.subtitle}
                </p>
              )}

              <div className="space-y-2">
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                  Complete Overview & Guide Content
                </h4>
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 text-xs sm:text-sm text-slate-800 leading-relaxed whitespace-pre-line">
                  {readerPayload.productContent.fullDetails ||
                    readerPayload.productContent.description ||
                    'Verified digital access unlocked.'}
                </div>
              </div>

              {readerPayload.productContent.chapters &&
                readerPayload.productContent.chapters.length > 0 && (
                  <div className="space-y-2.5">
                    <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                      Included Chapters & Modules
                    </h4>
                    <ol className="space-y-2">
                      {readerPayload.productContent.chapters.map((ch, idx) => (
                        <li
                          key={idx}
                          className="p-3 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-slate-800 flex items-center gap-3"
                        >
                          <span className="w-6 h-6 rounded-lg bg-blue-50 text-[#0A66C2] flex items-center justify-center font-extrabold tabular-nums">
                            {idx + 1}
                          </span>
                          <span>{ch}</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                )}

              {readerPayload.productContent.whatYouWillLearn &&
                readerPayload.productContent.whatYouWillLearn.length > 0 && (
                  <div className="space-y-2.5">
                    <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                      Key Outcomes
                    </h4>
                    <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {readerPayload.productContent.whatYouWillLearn.map((item, idx) => (
                        <li
                          key={idx}
                          className="p-2.5 rounded-xl bg-emerald-50/70 border border-emerald-200/70 text-xs text-emerald-900 flex items-start gap-2"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-emerald-700" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

              {readerPayload.productContent.previewSampleText && (
                <div className="space-y-2">
                  <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                    Reading Notes & Excerpt
                  </h4>
                  <div className="p-4 rounded-2xl bg-indigo-50/60 border border-indigo-200/70 text-xs text-slate-800 leading-relaxed whitespace-pre-line">
                    {readerPayload.productContent.previewSampleText}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default VirInternStoreView;
