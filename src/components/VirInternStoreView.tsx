import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  KeyRound,
  Lock,
  Mail,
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
import {
  buildGoogleDriveAccessUrl,
  extractGoogleDriveFileId,
  isValidCustomerEmail,
} from '../utils/googleDriveUtils';
import {
  findStoreProductBySlugOrId,
  resolveStoreProductSlug,
} from '../utils/storeRouting';

function resolvePurchaseDriveUrl(purchase: PurchaseRecord): string | null {
  if (purchase.status !== 'successful' || purchase.accessStatus !== 'granted') return null;
  const parsed = purchase.googleDriveUrlSnapshot
    ? extractGoogleDriveFileId(purchase.googleDriveUrlSnapshot)
    : { fileId: null, isFolder: false };
  const fileId = purchase.googleDriveFileIdSnapshot || parsed.fileId || '';
  if (!fileId) return purchase.googleDriveUrlSnapshot || null;
  return (
    buildGoogleDriveAccessUrl(fileId, {
      isFolder: parsed.isFolder,
      originalUrl: purchase.googleDriveUrlSnapshot,
    }) ||
    purchase.googleDriveUrlSnapshot ||
    null
  );
}
import { StoreProductCover } from './StoreProductCover';
import { RevealSection, StaggerGrid, StaggerItem, TiltCard3D } from './MotionPrimitives';
import {
  clearPendingRazorpayVerification,
  getPublicRazorpayKeyId,
  loadRazorpaySdk,
  readPendingRazorpayVerification,
  savePendingRazorpayVerification,
  StoredRazorpayVerificationPayload,
} from '../utils/razorpayClient';

import { LazyBoundary, lazyWithRetry } from './ResilientLazy';

const LazyStoreHero3DScene = lazyWithRetry(() => import('./3d/StoreHero3DScene'));

const PENDING_STORE_ORDER_KEY = 'virintern_pending_store_order';

interface PendingStoreOrderRef {
  purchaseId: string;
  orderId: string;
  customerEmail: string;
  productName: string;
}

function savePendingStoreOrder(ref: PendingStoreOrderRef): void {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(PENDING_STORE_ORDER_KEY, JSON.stringify(ref));
  } catch {}
}

function readPendingStoreOrder(): PendingStoreOrderRef | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(PENDING_STORE_ORDER_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as PendingStoreOrderRef;
  } catch {
    return null;
  }
}

function clearPendingStoreOrder(): void {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.removeItem(PENDING_STORE_ORDER_KEY);
  } catch {}
}

function loadCashfreeStoreSdk(): Promise<boolean> {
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

interface StorePaymentBanner {
  gateway?: 'cashfree' | 'razorpay';
  status: 'successful' | 'pending' | 'failed';
  title: string;
  message: string;
  orderId?: string;
  purchaseId?: string;
  customerEmail?: string;
  transactionId?: string;
  amountLabel?: string;
  razorpayPayload?: StoredRazorpayVerificationPayload;
}

interface VirInternStoreViewProps {
  initialSection?: 'catalog' | 'my-purchases' | 'retrieve-order';
  requestedProductSlug?: string | null;
  onProductRouteChange?: (slug: string | null) => void;
  onSectionRouteChange?: (section: 'catalog' | 'my-purchases' | 'retrieve-order') => void;
  onOpenAuth: (mode?: 'login' | 'register') => void;
}

export const VirInternStoreView: React.FC<VirInternStoreViewProps> = ({
  initialSection = 'catalog',
  requestedProductSlug = null,
  onProductRouteChange,
  onSectionRouteChange,
  onOpenAuth,
}) => {
  const { user } = useAuth();
  const catalogRef = useRef<HTMLDivElement | null>(null);
  const returnVerifyHandledRef = useRef(false);

  const [storeSection, setStoreSection] = useState<'catalog' | 'my-purchases' | 'retrieve-order'>(
    initialSection
  );
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [directResolvedProduct, setDirectResolvedProduct] = useState<PaidProduct | null>(null);
  const [resolvingDeepLink, setResolvingDeepLink] = useState<boolean>(Boolean(requestedProductSlug));

  const [products, setProducts] = useState<PaidProduct[]>([]);
  const [offers, setOffers] = useState<OfferCoupon[]>([]);
  const [purchases, setPurchases] = useState<PurchaseRecord[]>([]);
  const [gatewayStatus, setGatewayStatus] = useState<{
    configured: boolean;
    env: 'SANDBOX' | 'PRODUCTION';
    mode: 'sandbox' | 'production';
  }>({ configured: false, env: 'SANDBOX', mode: 'sandbox' });
  const [razorpayStatus, setRazorpayStatus] = useState<{
    configured: boolean;
    env: 'TEST' | 'LIVE';
    mode: 'sandbox' | 'production';
    keyId?: string;
  }>({ configured: false, env: 'TEST', mode: 'sandbox' });
  const [checkoutGateway, setCheckoutGateway] = useState<'cashfree' | 'razorpay'>('cashfree');

  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<string>('All');
  const [openFaqIdx, setOpenFaqIdx] = useState<number | null>(0);
  const [showPreviewModal, setShowPreviewModal] = useState(false);

  // PDP Reviews State
  const [reviews, setReviews] = useState<ProductReview[]>([]);
  const [loadingReviews, setLoadingReviews] = useState(false);
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewComment, setReviewComment] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);
  const [reviewNotice, setReviewNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  // Dual-Gateway Store Checkout Modal State
  const [checkoutProduct, setCheckoutProduct] = useState<PaidProduct | null>(null);
  const [checkoutName, setCheckoutName] = useState('');
  const [checkoutEmail, setCheckoutEmail] = useState('');
  const [checkoutPhone, setCheckoutPhone] = useState('');
  const [checkoutCouponInput, setCheckoutCouponInput] = useState('');
  const [checkoutCouponResult, setCheckoutCouponResult] = useState<CouponValidationResult | null>(null);
  const [checkoutSubmitting, setCheckoutSubmitting] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);

  // Verification Banner & Verified Access Confirmation State
  const [verifyingOrderKey, setVerifyingOrderKey] = useState<string | null>(null);
  const [paymentBanner, setPaymentBanner] = useState<StorePaymentBanner | null>(null);
  const [confirmedAccess, setConfirmedAccess] = useState<ProtectedPurchaseAccessPayload | null>(null);

  // Retrieve Order Form State (for unregistered / guest purchases)
  const [retrieveOrderId, setRetrieveOrderId] = useState('');
  const [retrieveEmail, setRetrieveEmail] = useState('');
  const [retrievingOrder, setRetrievingOrder] = useState(false);
  const [retrieveError, setRetrieveError] = useState<string | null>(null);

  // Protected Reader / Download State (preserved for existing historical purchases)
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
      .then((s) => {
        const cf = s.cashfree || s;
        setGatewayStatus({
          configured: Boolean(cf.configured),
          env: cf.env || 'SANDBOX',
          mode: cf.mode || 'sandbox',
        });
        if (s.razorpay) {
          setRazorpayStatus({
            configured: Boolean(s.razorpay.configured),
            env: s.razorpay.env || 'TEST',
            mode: s.razorpay.mode || 'sandbox',
            keyId: s.razorpay.keyId,
          });
          if (!cf.configured && s.razorpay.configured) {
            setCheckoutGateway('razorpay');
          }
        }
      })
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

  const buildVerifiedPayloadFallback = (
    purchase: PurchaseRecord,
    googleDriveAccessUrl?: string
  ): ProtectedPurchaseAccessPayload => {
    const resolvedDriveUrl =
      googleDriveAccessUrl || resolvePurchaseDriveUrl(purchase) || undefined;
    const prod = products.find((p) => p.id === purchase.productId);
    return {
      purchase,
      hasUploadedFile: Boolean(purchase.digitalFileIdSnapshot || prod?.digitalFileId),
      googleDriveAccessUrl: resolvedDriveUrl,
      googleDriveFileId: purchase.googleDriveFileIdSnapshot || prod?.googleDriveFileId,
      digitalFileName:
        purchase.digitalFileNameSnapshot || prod?.digitalFileName || `${purchase.productName}.pdf`,
      digitalFileSizeBytes: prod?.digitalFileSizeBytes ?? null,
      digitalFormat: purchase.digitalFormatSnapshot || prod?.digitalFormat || 'Digital Resource',
      productContent: {
        name: prod?.name || purchase.productName,
        category: prod?.category || purchase.productCategory,
        subtitle: prod?.subtitle,
        description: prod?.description || '',
        fullDetails: prod?.fullDetails || prod?.description || '',
        whatYouWillLearn: prod?.whatYouWillLearn || [],
        chapters: prod?.chapters || [],
        whoShouldBuy: prod?.whoShouldBuy || [],
        previewSampleText: prod?.previewSampleText || '',
        thumbnailUrl: prod?.thumbnailUrl || purchase.productThumbnailSnapshot,
        isDeactivatedOrRemoved: !prod,
      },
    };
  };

  const runServerPaymentVerification = async (params: {
    orderId?: string;
    purchaseId?: string;
    customerEmail?: string;
  }) => {
    const key = params.orderId || params.purchaseId || 'verify';
    setVerifyingOrderKey(key);
    try {
      const pendingRef = readPendingStoreOrder();
      const resolvedEmail =
        params.customerEmail ||
        (pendingRef &&
        ((params.orderId && pendingRef.orderId === params.orderId) ||
          (params.purchaseId && pendingRef.purchaseId === params.purchaseId))
          ? pendingRef.customerEmail
          : undefined) ||
        user?.email ||
        undefined;

      const res = await dataService.verifyCashfreePayment({
        orderId: params.orderId,
        purchaseId: params.purchaseId,
        customerEmail: resolvedEmail,
      });

      if (
        res.status === 'successful' &&
        res.purchase.status === 'successful' &&
        res.purchase.accessStatus === 'granted'
      ) {
        clearPendingStoreOrder();
        setCheckoutProduct(null);

        let fullPayload: ProtectedPurchaseAccessPayload | null = null;
        try {
          fullPayload = await dataService.retrieveStoreOrderAccess({
            orderId: res.purchase.orderId,
            customerEmail: res.purchase.userEmail,
          });
        } catch {
          fullPayload = buildVerifiedPayloadFallback(
            res.purchase,
            res.googleDriveAccessUrl
          );
        }

        setConfirmedAccess(fullPayload);
        setPaymentBanner({
          gateway: 'cashfree',
          status: 'successful',
          title: 'Payment Verified & Product Unlocked',
          message: res.message,
          orderId: res.purchase.orderId,
          purchaseId: res.purchase.id,
          customerEmail: res.purchase.userEmail,
          transactionId: res.purchase.transactionId,
          amountLabel: formatCurrency(res.purchase.finalAmount, res.purchase.currency),
        });
      } else if (res.status === 'pending') {
        setPaymentBanner({
          gateway: 'cashfree',
          status: 'pending',
          title: 'Payment Confirmation Pending',
          message:
            res.message ||
            'Your payment is still pending with Cashfree. Digital product access remains locked until payment succeeds.',
          orderId: res.purchase.orderId,
          purchaseId: res.purchase.id,
          customerEmail: res.purchase.userEmail,
          amountLabel: formatCurrency(res.purchase.finalAmount, res.purchase.currency),
        });
      } else {
        setPaymentBanner({
          gateway: 'cashfree',
          status: 'failed',
          title: 'Payment Failed or Cancelled',
          message:
            res.message ||
            'Payment was not completed. Access to this digital product has not been unlocked.',
          orderId: res.purchase.orderId,
          purchaseId: res.purchase.id,
          customerEmail: res.purchase.userEmail,
          amountLabel: formatCurrency(res.purchase.finalAmount, res.purchase.currency),
        });
      }
    } catch (err: any) {
      setPaymentBanner({
        gateway: 'cashfree',
        status: 'failed',
        title: 'Unable to Verify Payment Status',
        message:
          err?.message ||
          'Cashfree verification could not complete right now. Please click Re-check Status to try again.',
        orderId: params.orderId,
        purchaseId: params.purchaseId,
        customerEmail: params.customerEmail,
      });
    } finally {
      setVerifyingOrderKey(null);
    }
  };

  const runRazorpayStoreVerification = async (payload: StoredRazorpayVerificationPayload) => {
    const key = payload.razorpay_order_id || payload.purchaseId || 'rzp_verify';
    setVerifyingOrderKey(key);
    savePendingRazorpayVerification(payload);
    try {
      const res = await dataService.verifyRazorpayPayment({
        razorpay_payment_id: payload.razorpay_payment_id,
        razorpay_order_id: payload.razorpay_order_id,
        razorpay_signature: payload.razorpay_signature,
        purchaseId: payload.purchaseId,
      });

      if (
        res.status === 'successful' &&
        res.purchase.status === 'successful' &&
        res.purchase.accessStatus === 'granted'
      ) {
        clearPendingRazorpayVerification();
        setCheckoutProduct(null);

        let fullPayload: ProtectedPurchaseAccessPayload | null = null;
        try {
          fullPayload = await dataService.getProtectedPurchaseAccess(res.purchase.id);
        } catch {
          fullPayload = buildVerifiedPayloadFallback(res.purchase, res.googleDriveAccessUrl);
        }

        setConfirmedAccess(fullPayload);
        setPaymentBanner({
          gateway: 'razorpay',
          status: 'successful',
          title: 'Razorpay Payment Verified & Product Unlocked',
          message: res.message,
          orderId: res.purchase.razorpayOrderId || res.purchase.orderId,
          purchaseId: res.purchase.id,
          customerEmail: res.purchase.userEmail,
          transactionId: res.purchase.razorpayPaymentId || res.purchase.transactionId,
          amountLabel: formatCurrency(res.purchase.finalAmount, res.purchase.currency),
        });
      } else if (res.status === 'pending') {
        setPaymentBanner({
          gateway: 'razorpay',
          status: 'pending',
          title: 'Razorpay Confirmation Pending',
          message:
            res.message ||
            'Your payment is awaiting confirmation from Razorpay. Digital product access remains locked until verified.',
          orderId: res.purchase.razorpayOrderId || res.purchase.orderId,
          purchaseId: res.purchase.id,
          customerEmail: res.purchase.userEmail,
          transactionId: payload.razorpay_payment_id,
          amountLabel: formatCurrency(res.purchase.finalAmount, res.purchase.currency),
          razorpayPayload: payload,
        });
      } else {
        clearPendingRazorpayVerification();
        setPaymentBanner({
          gateway: 'razorpay',
          status: 'failed',
          title: 'Razorpay Payment Failed',
          message:
            res.message ||
            'Payment was not verified by Razorpay. Access to this digital product has not been unlocked.',
          orderId: res.purchase.razorpayOrderId || res.purchase.orderId,
          purchaseId: res.purchase.id,
          customerEmail: res.purchase.userEmail,
          transactionId: payload.razorpay_payment_id,
          amountLabel: formatCurrency(res.purchase.finalAmount, res.purchase.currency),
        });
      }
    } catch (err: any) {
      setPaymentBanner({
        gateway: 'razorpay',
        status: 'failed',
        title: 'Unable to Verify Razorpay Payment',
        message:
          err?.message ||
          'Razorpay verification failed. If payment was debited, click Retry Verification below.',
        orderId: payload.razorpay_order_id,
        purchaseId: payload.purchaseId,
        customerEmail: payload.customerEmail,
        transactionId: payload.razorpay_payment_id,
        razorpayPayload: payload,
      });
    } finally {
      setVerifyingOrderKey(null);
    }
  };

  // Handle redirect return from Cashfree checkout (?tab=store&payment_status=verify&order_id=...&purchase_id=...)
  useEffect(() => {
    if (returnVerifyHandledRef.current || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const paymentStatus = params.get('payment_status');
    const orderId = params.get('order_id') || undefined;
    const purchaseId = params.get('purchase_id') || undefined;
    if (paymentStatus === 'verify' && (orderId || purchaseId)) {
      returnVerifyHandledRef.current = true;
      window.history.replaceState({}, document.title, '/store/purchases');
      setStoreSection('my-purchases');
      onSectionRouteChange?.('my-purchases');
      const pendingRef = readPendingStoreOrder();
      runServerPaymentVerification({
        orderId,
        purchaseId,
        customerEmail: pendingRef?.customerEmail || user?.email || undefined,
      });
    }
  }, [user?.uid]);

  const activeStoreProducts = useMemo(
    () =>
      products
        .filter((p) => isProductAvailableForPurchase(p) && isStoreProduct(p))
        .sort((a, b) => (a.displayOrder ?? 999) - (b.displayOrder ?? 999)),
    [products]
  );

  useEffect(() => {
    if (!requestedProductSlug) {
      setSelectedProductId(null);
      setDirectResolvedProduct(null);
      setResolvingDeepLink(false);
      return;
    }

    const catalogMatch = findStoreProductBySlugOrId(activeStoreProducts, requestedProductSlug);
    if (catalogMatch) {
      setSelectedProductId(catalogMatch.id);
      setDirectResolvedProduct(null);
      setResolvingDeepLink(false);
      setStoreSection('catalog');
      return;
    }

    let cancelled = false;
    setResolvingDeepLink(true);
    dataService
      .getPaidProductBySlugOrId(requestedProductSlug)
      .then((found) => {
        if (cancelled) return;
        if (found && isProductAvailableForPurchase(found) && isStoreProduct(found)) {
          setDirectResolvedProduct(found);
          setSelectedProductId(found.id);
          setStoreSection('catalog');
        } else {
          setDirectResolvedProduct(null);
        }
      })
      .catch(() => {
        if (!cancelled) setDirectResolvedProduct(null);
      })
      .finally(() => {
        if (!cancelled) setResolvingDeepLink(false);
      });

    return () => {
      cancelled = true;
    };
  }, [requestedProductSlug, activeStoreProducts]);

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

  const selectedProduct = useMemo(() => {
    const fromCatalog = activeStoreProducts.find((p) => p.id === selectedProductId) || null;
    if (fromCatalog) return fromCatalog;
    if (
      directResolvedProduct &&
      isProductAvailableForPurchase(directResolvedProduct) &&
      isStoreProduct(directResolvedProduct) &&
      (directResolvedProduct.id === selectedProductId ||
        (requestedProductSlug &&
          findStoreProductBySlugOrId([directResolvedProduct], requestedProductSlug)))
    ) {
      return directResolvedProduct;
    }
    return null;
  }, [activeStoreProducts, selectedProductId, directResolvedProduct, requestedProductSlug]);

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

  const switchToCatalogRoot = () => {
    setSelectedProductId(null);
    setDirectResolvedProduct(null);
    setStoreSection('catalog');
    onProductRouteChange?.(null);
    onSectionRouteChange?.('catalog');
  };

  const switchStoreSection = (next: 'catalog' | 'my-purchases' | 'retrieve-order') => {
    setSelectedProductId(null);
    setDirectResolvedProduct(null);
    setStoreSection(next);
    onSectionRouteChange?.(next);
  };

  const handleOpenProductDetails = (product: PaidProduct) => {
    setSelectedProductId(product.id);
    setStoreSection('catalog');
    onProductRouteChange?.(resolveStoreProductSlug(product));
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const openCheckoutModal = (product: PaidProduct) => {
    setCheckoutProduct(product);
    setCheckoutName(user?.name || '');
    setCheckoutEmail(user?.email || '');
    setCheckoutPhone('');
    setCheckoutCouponInput('');
    setCheckoutCouponResult(null);
    setCheckoutError(null);
    if (!gatewayStatus.configured && razorpayStatus.configured) {
      setCheckoutGateway('razorpay');
    } else {
      setCheckoutGateway('cashfree');
    }
  };

  const handleApplyCheckoutCoupon = async () => {
    if (!checkoutProduct) return;
    const code = checkoutCouponInput.trim().toUpperCase();
    setCheckoutCouponInput(code);
    if (!code) {
      setCheckoutCouponResult(null);
      return;
    }
    const res = await dataService.validateCoupon(checkoutProduct, code);
    setCheckoutCouponResult(res);
  };

  const handleStartCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!checkoutProduct) return;

    if (checkoutGateway === 'razorpay' && !user) {
      setCheckoutError('Please sign in to your VirIntern account to pay with Razorpay.');
      onOpenAuth('login');
      return;
    }

    const cleanEmail = checkoutEmail.trim().toLowerCase();
    const cleanName = checkoutName.trim() || cleanEmail.split('@')[0] || 'Student';
    if (!isValidCustomerEmail(cleanEmail)) {
      setCheckoutError(
        'Enter a valid Google / customer email address. Digital delivery access will be linked to this email after payment.'
      );
      return;
    }

    setCheckoutSubmitting(true);
    setCheckoutError(null);
    setPaymentBanner(null);

    try {
      const couponCode =
        checkoutCouponResult?.valid && checkoutCouponResult.offer
          ? checkoutCouponResult.offer.couponCode
          : checkoutCouponInput.trim() || undefined;

      if (checkoutGateway === 'razorpay') {
        const orderRes = await dataService.createRazorpayOrder({
          productId: checkoutProduct.id,
          couponCode,
          userName: cleanName,
          customerEmail: cleanEmail,
        });

        const loaded = await loadRazorpaySdk();
        if (!loaded || !window.Razorpay) {
          await dataService.recordRazorpayFailure(
            orderRes.purchaseId,
            'Razorpay Standard Checkout SDK could not be loaded.',
            { orderId: orderRes.orderId }
          );
          setCheckoutError('Unable to load Razorpay Checkout SDK. Please check your connection and try again.');
          return;
        }

        let settled = false;
        const targetProductName = checkoutProduct.name;
        const rzp = new window.Razorpay({
          key: getPublicRazorpayKeyId(orderRes.keyId),
          amount: orderRes.amount,
          currency: orderRes.currency || 'INR',
          name: 'VirIntern Store',
          description: targetProductName,
          order_id: orderRes.orderId,
          prefill: {
            name: cleanName,
            email: cleanEmail,
            contact: checkoutPhone.trim() || undefined,
          },
          notes: {
            purchaseId: orderRes.purchaseId,
            productId: checkoutProduct.id,
          },
          theme: { color: '#0A66C2' },
          handler: async (response) => {
            settled = true;
            await runRazorpayStoreVerification({
              purchaseId: orderRes.purchaseId,
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature,
              productName: targetProductName,
              customerEmail: cleanEmail,
            });
          },
          modal: {
            ondismiss: async () => {
              if (settled) return;
              settled = true;
              await dataService.recordRazorpayFailure(
                orderRes.purchaseId,
                'Checkout closed before completing Razorpay payment.',
                { orderId: orderRes.orderId }
              );
              setPaymentBanner({
                gateway: 'razorpay',
                status: 'failed',
                title: 'Payment Cancelled',
                message:
                  'Razorpay checkout was dismissed before payment completion. Access remains locked.',
                orderId: orderRes.orderId,
                purchaseId: orderRes.purchaseId,
                customerEmail: cleanEmail,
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
          setCheckoutError(reason);
          setPaymentBanner({
            gateway: 'razorpay',
            status: 'failed',
            title: 'Razorpay Payment Failed',
            message: reason,
            orderId: orderRes.orderId,
            purchaseId: orderRes.purchaseId,
            customerEmail: cleanEmail,
            transactionId: failEvent?.error?.metadata?.payment_id,
            amountLabel: formatCurrency(orderRes.amountInr, orderRes.currency),
          });
        });

        rzp.open();
        return;
      }

      const orderRes = await dataService.createPaymentOrder({
        productId: checkoutProduct.id,
        couponCode,
        userName: cleanName,
        customerEmail: cleanEmail,
        customerPhone: checkoutPhone.trim() || undefined,
        returnTab: 'store',
      });

      savePendingStoreOrder({
        purchaseId: orderRes.purchase.id,
        orderId: orderRes.orderId,
        customerEmail: cleanEmail,
        productName: checkoutProduct.name,
      });

      const loaded = await loadCashfreeStoreSdk();
      if (!loaded || !window.Cashfree) {
        await dataService.recordPaymentFailure(
          orderRes.purchase.id,
          'Cashfree JS SDK v3 could not be loaded.',
          { orderId: orderRes.orderId, customerEmail: cleanEmail }
        );
        setCheckoutError('Unable to load Cashfree Checkout SDK. Please check your connection and try again.');
        return;
      }

      const cashfree = window.Cashfree({ mode: orderRes.mode || gatewayStatus.mode || 'sandbox' });
      const result = await cashfree.checkout({
        paymentSessionId: orderRes.paymentSessionId,
        redirectTarget: '_modal',
      });

      if (result?.error || !result?.redirect) {
        await runServerPaymentVerification({
          orderId: orderRes.orderId,
          purchaseId: orderRes.purchase.id,
          customerEmail: cleanEmail,
        });
      }
    } catch (err: any) {
      setCheckoutError(
        err?.message ||
          `Could not initiate ${checkoutGateway === 'razorpay' ? 'Razorpay' : 'Cashfree'} payment order.`
      );
    } finally {
      setCheckoutSubmitting(false);
    }
  };

  const handleRetrieveOrderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setRetrieveError(null);
    const cleanOrderId = retrieveOrderId.trim();
    const cleanEmail = retrieveEmail.trim().toLowerCase();
    if (!cleanOrderId) {
      setRetrieveError('Enter your Order Reference ID.');
      return;
    }
    if (!isValidCustomerEmail(cleanEmail)) {
      setRetrieveError('Enter the exact email address used during checkout.');
      return;
    }

    setRetrievingOrder(true);
    try {
      const payload = await dataService.retrieveStoreOrderAccess({
        orderId: cleanOrderId,
        customerEmail: cleanEmail,
      });
      setConfirmedAccess(payload);
    } catch (err: any) {
      setRetrieveError(err?.message || 'No verified paid purchase matched that Order ID and Email.');
    } finally {
      setRetrievingOrder(false);
    }
  };

  const handleOpenPurchaseAccess = async (purchase: PurchaseRecord) => {
    if (purchase.status !== 'successful' || purchase.accessStatus !== 'granted') {
      setActionNotice({
        type: 'error',
        text: 'Access unlocks only after verified successful payment.',
      });
      return;
    }
    setLoadingReaderId(purchase.id);
    setActionNotice(null);
    try {
      const payload = await dataService.getProtectedPurchaseAccess(purchase.id);
      if (payload.googleDriveAccessUrl || purchase.googleDriveUrlSnapshot || purchase.googleDriveFileIdSnapshot) {
        setConfirmedAccess(payload);
      } else {
        setReaderPayload(payload);
      }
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
                  onClick={() => handleOpenPurchaseAccess(ownedRecord)}
                  className="min-h-[40px] px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors cursor-pointer flex items-center justify-center gap-1"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Access
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => openCheckoutModal(product)}
                  className="min-h-[40px] px-3 py-2 rounded-xl bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-bold transition-colors shadow-xs cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <CreditCard className="w-3.5 h-3.5 shrink-0" />
                  <span>Buy Now</span>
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
                  hands-on engineering handbooks. Instant Google Drive access unlocked right after
                  verified Cashfree checkout.
                </p>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      catalogRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                    }
                    className="min-h-[44px] px-6 py-3 rounded-xl bg-gradient-to-r from-[#0A66C2] to-indigo-600 hover:from-[#004182] hover:to-indigo-700 text-white text-sm font-bold shadow-lg shadow-blue-950/50 transition-all cursor-pointer inline-flex items-center gap-2"
                  >
                    <span>Browse Catalog</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => switchStoreSection('retrieve-order')}
                    className="min-h-[44px] px-5 py-3 rounded-xl bg-white/10 hover:bg-white/15 border border-white/20 backdrop-blur-md text-white text-sm font-bold transition-colors cursor-pointer inline-flex items-center gap-2"
                  >
                    <KeyRound className="w-4 h-4 text-sky-300" />
                    <span>Retrieve Purchase</span>
                  </button>

                  {user && verifiedPurchasesCount > 0 && (
                    <button
                      type="button"
                      onClick={() => switchStoreSection('my-purchases')}
                      className="min-h-[44px] px-5 py-3 rounded-xl bg-white/10 hover:bg-white/15 border border-white/20 backdrop-blur-md text-white text-sm font-bold transition-colors cursor-pointer inline-flex items-center gap-2 tabular-nums"
                    >
                      <ShoppingBag className="w-4 h-4 text-sky-300" />
                      <span>My Purchases ({verifiedPurchasesCount})</span>
                    </button>
                  )}
                </div>

                {/* Real spotlight card when an active Store product exists */}
                {spotlightProduct && (
                  <div className="pt-2">
                    <div
                      onClick={() => handleOpenProductDetails(spotlightProduct)}
                      className="cursor-pointer p-4 rounded-2xl bg-white/10 hover:bg-white/[0.14] border border-white/15 backdrop-blur-md transition-colors flex flex-wrap sm:flex-nowrap items-center justify-between gap-4"
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <StoreProductCover
                          product={spotlightProduct}
                          size="sm"
                          disableHoverZoom
                          className="border-white/25"
                        />
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-sky-300">
                            <Sparkles className="w-3.5 h-3.5 shrink-0" />
                            <span>Spotlight Edition · {spotlightProduct.category}</span>
                          </div>
                          <p className="text-sm font-extrabold text-white truncate">
                            {spotlightProduct.name}
                          </p>
                        </div>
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
                <LazyBoundary
                  fallback={
                    <div className="w-full h-full flex items-center justify-center text-xs text-sky-200 font-semibold">
                      Loading 3D Digital Showcase...
                    </div>
                  }
                  errorFallback={
                    <div className="w-full h-full flex flex-col items-center justify-center text-center p-6">
                      <div className="w-16 h-16 rounded-2xl bg-sky-500/15 border border-sky-400/30 flex items-center justify-center text-sky-300 mb-3">
                        <BookOpen className="w-8 h-8" />
                      </div>
                      <p className="text-sm font-bold text-white">VirIntern Official Digital Store</p>
                      <p className="text-xs text-sky-200/80 mt-1 max-w-xs">
                        Instant Google Drive ebook &amp; interview kit delivery after verified Cashfree checkout.
                      </p>
                    </div>
                  }
                >
                  <LazyStoreHero3DScene featuredBooks={hero3DBooks} />
                </LazyBoundary>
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
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={switchToCatalogRoot}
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
              onClick={() => switchStoreSection('retrieve-order')}
              className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer inline-flex items-center gap-2 ${
                storeSection === 'retrieve-order'
                  ? 'bg-[#0A66C2] text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <KeyRound className="w-4 h-4" />
              <span>Retrieve Purchase</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (!user) {
                  onOpenAuth('login');
                  return;
                }
                switchStoreSection('my-purchases');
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

        {/* Cashfree Payment Verification Banner */}
        {paymentBanner && (
          <div
            className={`p-5 rounded-2xl border space-y-2.5 shadow-2xs ${
              paymentBanner.status === 'successful'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : paymentBanner.status === 'pending'
                ? 'bg-amber-50 border-amber-200 text-amber-900'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                {paymentBanner.status === 'successful' ? (
                  <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5 text-emerald-700" />
                ) : paymentBanner.status === 'pending' ? (
                  <Clock className="w-5 h-5 shrink-0 mt-0.5 text-amber-700" />
                ) : (
                  <XCircle className="w-5 h-5 shrink-0 mt-0.5 text-red-600" />
                )}
                <div className="space-y-1">
                  <h3 className="text-sm font-extrabold">{paymentBanner.title}</h3>
                  <p className="text-xs opacity-90">{paymentBanner.message}</p>
                  <div className="flex flex-wrap gap-3 text-[11px] font-mono pt-0.5">
                    {paymentBanner.orderId && <span>Order ID: {paymentBanner.orderId}</span>}
                    {paymentBanner.customerEmail && (
                      <span>Email: {paymentBanner.customerEmail}</span>
                    )}
                    {paymentBanner.transactionId && (
                      <span>Txn: {paymentBanner.transactionId}</span>
                    )}
                    {paymentBanner.amountLabel && <span>Amount: {paymentBanner.amountLabel}</span>}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {paymentBanner.status === 'successful' && confirmedAccess && (
                  <button
                    type="button"
                    onClick={() => setConfirmedAccess({ ...confirmedAccess })}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    View Access & Download
                  </button>
                )}
                {paymentBanner.status !== 'successful' &&
                  paymentBanner.gateway === 'razorpay' &&
                  paymentBanner.razorpayPayload && (
                    <button
                      type="button"
                      disabled={Boolean(verifyingOrderKey)}
                      onClick={() => runRazorpayStoreVerification(paymentBanner.razorpayPayload!)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-current text-xs font-bold cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${verifyingOrderKey ? 'animate-spin' : ''}`}
                      />
                      {verifyingOrderKey ? 'Verifying...' : 'Retry Verification'}
                    </button>
                  )}
                {paymentBanner.status !== 'successful' &&
                  paymentBanner.gateway !== 'razorpay' &&
                  (paymentBanner.orderId || paymentBanner.purchaseId) && (
                    <button
                      type="button"
                      disabled={Boolean(verifyingOrderKey)}
                      onClick={() =>
                        runServerPaymentVerification({
                          orderId: paymentBanner.orderId,
                          purchaseId: paymentBanner.purchaseId,
                          customerEmail: paymentBanner.customerEmail,
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-current text-xs font-bold cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${verifyingOrderKey ? 'animate-spin' : ''}`}
                      />
                      {verifyingOrderKey ? 'Verifying...' : 'Re-verify Payment'}
                    </button>
                  )}
                <button
                  type="button"
                  onClick={() => setPaymentBanner(null)}
                  className="p-1 rounded-lg hover:bg-black/5 cursor-pointer"
                  aria-label="Dismiss payment status"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Action Notifications */}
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

        {/* ================================================================= */}
        {/* VIEW 1: PRODUCT DETAILS PAGE (PDP) OR DEEP-LINK STATUS */}
        {/* ================================================================= */}
        {storeSection === 'catalog' && requestedProductSlug && !selectedProduct && (
          <div className="bg-white rounded-3xl border border-slate-200/80 p-10 text-center space-y-4 shadow-2xs">
            <div className="w-12 h-12 rounded-2xl bg-blue-50 text-[#0A66C2] flex items-center justify-center mx-auto">
              <Package className="w-6 h-6" />
            </div>
            <h2 className="text-lg font-extrabold text-slate-900">
              {resolvingDeepLink ? 'Loading Digital Product...' : 'Digital Product Not Available'}
            </h2>
            <p className="text-xs text-slate-600 max-w-md mx-auto leading-relaxed">
              {resolvingDeepLink
                ? 'Fetching live product details, pricing, and availability from the official VirIntern Store.'
                : 'This digital resource may have been unpublished, renamed, or removed by an administrator.'}
            </p>
            {!resolvingDeepLink && (
              <button
                type="button"
                onClick={switchToCatalogRoot}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-bold cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                Back to VirIntern Store
              </button>
            )}
          </div>
        )}

        {storeSection === 'catalog' && selectedProduct && (
          <div className="space-y-6 pb-16 sm:pb-8">
            <button
              type="button"
              onClick={switchToCatalogRoot}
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
                        Instant Google Drive Access After Payment
                      </span>
                    </div>
                  </div>

                  {(() => {
                    const owned = getProductPurchaseRecord(selectedProduct.id);
                    if (owned) {
                      const driveUrl = resolvePurchaseDriveUrl(owned);
                      return (
                        <div className="space-y-2.5">
                          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800 flex items-center gap-2">
                            <CheckCircle2 className="w-4 h-4 shrink-0" />
                            <span>You own this digital resource</span>
                          </div>
                          {driveUrl && (
                            <a
                              href={driveUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="w-full min-h-[44px] px-4 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold cursor-pointer flex items-center justify-center gap-2"
                            >
                              <ExternalLink className="w-4 h-4" />
                              Download Your Ebook / Access Product
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => handleOpenPurchaseAccess(owned)}
                            className="w-full min-h-[44px] px-4 py-3 rounded-xl bg-[#0A66C2] hover:bg-[#004182] text-white text-sm font-bold cursor-pointer flex items-center justify-center gap-2"
                          >
                            <BookOpen className="w-4 h-4" />
                            View Access Details & Instructions
                          </button>
                        </div>
                      );
                    }
                    return (
                      <button
                        type="button"
                        onClick={() => openCheckoutModal(selectedProduct)}
                        className="w-full min-h-[48px] px-5 py-3.5 rounded-xl bg-gradient-to-r from-[#0A66C2] to-indigo-600 hover:from-[#004182] hover:to-indigo-700 text-white text-sm font-extrabold shadow-md transition-all cursor-pointer flex items-center justify-center gap-2"
                      >
                        <CreditCard className="w-4 h-4 shrink-0" />
                        <span>
                          Buy Now ·{' '}
                          {formatCurrency(
                            selectedProduct.sellingPrice,
                            selectedProduct.currency
                          )}
                        </span>
                      </button>
                    );
                  })()}

                  <div className="flex items-start gap-2 text-[11px] text-slate-500 pt-1">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    <span>
                      Secure Cashfree payment verification. Your Google Drive download link unlocks
                      immediately after successful payment.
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
                  onClick={() => openCheckoutModal(selectedProduct)}
                  className="flex-1 max-w-[220px] min-h-[44px] px-4 py-2.5 rounded-xl bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-extrabold cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <CreditCard className="w-4 h-4 shrink-0" />
                  <span>Buy Now</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* ================================================================= */}
        {/* VIEW 2: STORE CATALOG SECTIONS */}
        {/* ================================================================= */}
        {storeSection === 'catalog' && !selectedProduct && !requestedProductSlug && (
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
              {(() => {
                const customStoreCats = Array.from(
                  new Set(
                    activeStoreProducts
                      .map((p) => p.category)
                      .filter(
                        (cat) =>
                          cat && !(STORE_CATEGORY_SECTIONS as readonly string[]).includes(cat)
                      )
                  )
                );
                return ['All', ...STORE_CATEGORY_SECTIONS, ...customStoreCats].map((cat) => {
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
                });
              })()}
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
        {/* VIEW 3: RETRIEVE PURCHASE (GUEST OR SIGNED-IN ORDER ACCESS) */}
        {/* ================================================================= */}
        {storeSection === 'retrieve-order' && (
          <div className="max-w-2xl mx-auto">
            <div className="bg-white rounded-3xl border border-slate-200/80 p-6 sm:p-8 space-y-5 shadow-2xs">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#0A66C2]">
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>Instant Order Lookup</span>
                  </div>
                  <h2 className="text-xl font-extrabold text-slate-900 tracking-tight">
                    Retrieve Your Digital Product Access
                  </h2>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    Purchased as a guest or want to reopen your restricted Google Drive link? Enter
                    your Order ID (Cashfree or Razorpay) and checkout email to verify and access your product.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={switchToCatalogRoot}
                  className="px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer shrink-0"
                >
                  Back to Store
                </button>
              </div>

              <form onSubmit={handleRetrieveOrderSubmit} className="space-y-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Order Reference ID *
                  </label>
                  <input
                    type="text"
                    required
                    value={retrieveOrderId}
                    onChange={(e) => setRetrieveOrderId(e.target.value)}
                    placeholder="e.g. VIR_1740000000000_ABC123"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-mono text-slate-900 focus:border-[#0A66C2] outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Verified Checkout Email *
                  </label>
                  <input
                    type="email"
                    required
                    value={retrieveEmail}
                    onChange={(e) => setRetrieveEmail(e.target.value)}
                    placeholder="student@gmail.com"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs text-slate-900 focus:border-[#0A66C2] outline-none"
                  />
                </div>

                {retrieveError && (
                  <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                    {retrieveError}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={retrievingOrder}
                  className="w-full min-h-[44px] px-5 py-3 rounded-xl bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-extrabold cursor-pointer flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  <ShieldCheck className="w-4 h-4" />
                  {retrievingOrder ? 'Verifying Order & Drive Access...' : 'Verify & Access Product'}
                </button>
              </form>
            </div>
          </div>
        )}

        {/* ================================================================= */}
        {/* VIEW 4: MY PURCHASES LIBRARY */}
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
                    unlocked only after verified Cashfree or Razorpay payment.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={switchToCatalogRoot}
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
                    instant Google Drive access after payment.
                  </p>
                  <button
                    type="button"
                    onClick={switchToCatalogRoot}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-bold cursor-pointer"
                  >
                    <BookOpen className="w-3.5 h-3.5 shrink-0" />
                    <span>Browse Store Catalog</span>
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

                    const driveAccessUrl = granted ? resolvePurchaseDriveUrl(pur) : null;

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
                                {pur.paymentGateway === 'razorpay'
                                  ? 'Razorpay'
                                  : pur.paymentGateway === 'admin_grant'
                                  ? 'Admin Grant'
                                  : 'Cashfree'}{' '}
                                · Order: {pur.razorpayOrderId || pur.orderId}
                                {(pur.razorpayPaymentId || pur.transactionId)
                                  ? ` · Txn: ${pur.razorpayPaymentId || pur.transactionId}`
                                  : ''}
                              </p>
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200/70">
                          {granted ? (
                            <>
                              {driveAccessUrl ? (
                                <a
                                  href={driveAccessUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="flex-1 min-h-[38px] px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer flex items-center justify-center gap-1.5"
                                >
                                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                                  Access Product
                                </a>
                              ) : null}
                              <button
                                type="button"
                                disabled={loadingReaderId === pur.id}
                                onClick={() => handleOpenPurchaseAccess(pur)}
                                className="flex-1 min-h-[38px] px-3 py-2 rounded-xl bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-bold cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50"
                              >
                                <BookOpen className="w-3.5 h-3.5" />
                                {loadingReaderId === pur.id
                                  ? 'Opening...'
                                  : driveAccessUrl
                                  ? 'Access Details'
                                  : 'Open Digital Reader'}
                              </button>
                              {pur.digitalFileIdSnapshot && (
                                <button
                                  type="button"
                                  disabled={downloadingPurchaseId === pur.id}
                                  onClick={() => handleDownloadFile(pur)}
                                  className="min-h-[38px] px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  {downloadingPurchaseId === pur.id ? 'Preparing...' : 'Download'}
                                </button>
                              )}
                            </>
                          ) : pur.status === 'pending' ? (
                            (() => {
                              const rzpPending =
                                pur.paymentGateway === 'razorpay'
                                  ? readPendingRazorpayVerification(pur.id) ||
                                    readPendingRazorpayVerification(pur.orderId)
                                  : null;
                              if (pur.paymentGateway === 'razorpay') {
                                return rzpPending ? (
                                  <button
                                    type="button"
                                    disabled={verifyingOrderKey === pur.orderId}
                                    onClick={() => runRazorpayStoreVerification(rzpPending)}
                                    className="w-full min-h-[38px] px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                                  >
                                    <RefreshCw
                                      className={`w-3.5 h-3.5 shrink-0 ${
                                        verifyingOrderKey === pur.orderId ? 'animate-spin' : ''
                                      }`}
                                    />
                                    <span>
                                      {verifyingOrderKey === pur.orderId
                                        ? 'Verifying Razorpay Payment...'
                                        : 'Retry Razorpay Verification'}
                                    </span>
                                  </button>
                                ) : (
                                  <p className="text-[11px] text-amber-800 font-medium">
                                    Razorpay order initiated — complete payment checkout to verify and unlock access.
                                  </p>
                                );
                              }
                              return (
                                <button
                                  type="button"
                                  disabled={verifyingOrderKey === pur.orderId}
                                  onClick={() =>
                                    runServerPaymentVerification({
                                      orderId: pur.orderId,
                                      purchaseId: pur.id,
                                      customerEmail: pur.userEmail,
                                    })
                                  }
                                  className="w-full min-h-[38px] px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                                >
                                  <RefreshCw
                                    className={`w-3.5 h-3.5 shrink-0 ${
                                      verifyingOrderKey === pur.orderId ? 'animate-spin' : ''
                                    }`}
                                  />
                                  <span>
                                    {verifyingOrderKey === pur.orderId
                                      ? 'Verifying Payment...'
                                      : 'Verify Payment Status'}
                                  </span>
                                </button>
                              );
                            })()
                          ) : (
                            <p className="text-[11px] text-red-600 font-medium">
                              {pur.revokedReason ||
                                pur.failureReason ||
                                'Access locked until verified payment succeeds.'}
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
      {/* DUAL-GATEWAY STORE CHECKOUT MODAL (CASHFREE + RAZORPAY) */}
      {/* =================================================================== */}
      {checkoutProduct && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-lg w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#0A66C2]">
                  {checkoutGateway === 'razorpay' ? 'Razorpay' : 'Cashfree'} Verified Checkout
                </p>
                <h3 className="text-sm font-extrabold text-slate-900 truncate">
                  {checkoutProduct.name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setCheckoutProduct(null)}
                className="p-1.5 rounded-lg hover:bg-slate-200/70 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleStartCheckout} className="p-6 overflow-y-auto space-y-4">
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 flex items-center justify-between gap-3 tabular-nums">
                <div>
                  <p className="text-xs font-bold text-slate-900">{checkoutProduct.category}</p>
                  <p className="text-[11px] text-slate-500">
                    {checkoutProduct.digitalFormat || 'Google Drive Digital Product'} ·{' '}
                    {checkoutProduct.accessDuration || 'Lifetime'}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-lg font-extrabold text-slate-900">
                    {formatCurrency(
                      checkoutCouponResult?.valid
                        ? checkoutCouponResult.finalAmount
                        : checkoutProduct.sellingPrice,
                      checkoutProduct.currency
                    )}
                  </p>
                  {checkoutCouponResult?.valid && (
                    <p className="text-[10px] font-bold text-emerald-700">
                      Coupon saved {formatCurrency(checkoutCouponResult.discountAmount, checkoutProduct.currency)}
                    </p>
                  )}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-bold text-slate-700">
                    Payment Gateway *
                  </label>
                  <span className="text-[10px] font-semibold text-slate-500">
                    {checkoutGateway === 'razorpay'
                      ? `Razorpay (${razorpayStatus.env})`
                      : `Cashfree (${gatewayStatus.env})`}
                  </span>
                </div>
                <div
                  role="radiogroup"
                  aria-label="Choose payment gateway"
                  className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-slate-100 border border-slate-200"
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={checkoutGateway === 'cashfree'}
                    onClick={() => {
                      setCheckoutGateway('cashfree');
                      setCheckoutError(null);
                    }}
                    className={`py-2 px-3 rounded-lg text-xs font-extrabold transition-colors cursor-pointer ${
                      checkoutGateway === 'cashfree'
                        ? 'bg-white text-[#0A66C2] shadow-xs border border-slate-200'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Cashfree
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={checkoutGateway === 'razorpay'}
                    onClick={() => {
                      setCheckoutGateway('razorpay');
                      setCheckoutError(null);
                    }}
                    className={`py-2 px-3 rounded-lg text-xs font-extrabold transition-colors cursor-pointer ${
                      checkoutGateway === 'razorpay'
                        ? 'bg-white text-[#0A66C2] shadow-xs border border-slate-200'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Razorpay
                  </button>
                </div>
              </div>

              {checkoutGateway === 'razorpay' && !user && (
                <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-xs text-[#0A66C2] flex items-center justify-between gap-2">
                  <span>Sign in required for Razorpay checkout.</span>
                  <button
                    type="button"
                    onClick={() => onOpenAuth('login')}
                    className="px-2.5 py-1 rounded-lg bg-[#0A66C2] text-white text-[11px] font-bold cursor-pointer shrink-0"
                  >
                    Sign In
                  </button>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Full Name *
                </label>
                <input
                  type="text"
                  required
                  value={checkoutName}
                  onChange={(e) => setCheckoutName(e.target.value)}
                  placeholder="Your full name"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs text-slate-900 focus:border-[#0A66C2] outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Customer Email Address *
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    value={checkoutEmail}
                    onChange={(e) => setCheckoutEmail(e.target.value)}
                    placeholder="you@gmail.com"
                    className="w-full pl-9 pr-3.5 py-2.5 rounded-xl border border-slate-200 text-xs text-slate-900 focus:border-[#0A66C2] outline-none"
                  />
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  Used for your order receipt and to retrieve your Google Drive download link anytime after verified payment.
                </p>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Phone Number (Optional)
                </label>
                <input
                  type="tel"
                  value={checkoutPhone}
                  onChange={(e) => setCheckoutPhone(e.target.value)}
                  placeholder="10-digit mobile number"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs text-slate-900 focus:border-[#0A66C2] outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Coupon Code (Optional)
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={checkoutCouponInput}
                    onChange={(e) => setCheckoutCouponInput(e.target.value.toUpperCase())}
                    placeholder="ENTER CODE"
                    className="flex-1 px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-mono uppercase text-slate-900 focus:border-[#0A66C2] outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleApplyCheckoutCoupon}
                    className="px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer"
                  >
                    Apply
                  </button>
                </div>
                {checkoutCouponResult && (
                  <p
                    className={`text-[11px] mt-1 font-medium ${
                      checkoutCouponResult.valid ? 'text-emerald-700' : 'text-red-600'
                    }`}
                  >
                    {checkoutCouponResult.valid
                      ? `Applied "${checkoutCouponResult.offer?.couponCode}" (${formatCurrency(
                          checkoutCouponResult.discountAmount,
                          checkoutProduct.currency
                        )} off)`
                      : checkoutCouponResult.reason || 'Invalid coupon code.'}
                  </p>
                )}
              </div>

              {checkoutError && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                  {checkoutError}
                </div>
              )}

              <button
                type="submit"
                disabled={checkoutSubmitting}
                className="w-full min-h-[46px] px-5 py-3 rounded-xl bg-gradient-to-r from-[#0A66C2] to-indigo-600 hover:from-[#004182] hover:to-indigo-700 text-white text-xs font-extrabold cursor-pointer flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <Lock className="w-4 h-4" />
                {checkoutSubmitting
                  ? `Creating ${checkoutGateway === 'razorpay' ? 'Razorpay' : 'Cashfree'} Order...`
                  : checkoutGateway === 'razorpay' && !user
                  ? 'Sign In to Pay with Razorpay'
                  : `Pay ${formatCurrency(
                      checkoutCouponResult?.valid
                        ? checkoutCouponResult.finalAmount
                        : checkoutProduct.sellingPrice,
                      checkoutProduct.currency
                    )} with ${checkoutGateway === 'razorpay' ? 'Razorpay' : 'Cashfree'}`}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* CUSTOMER ACCESS & CONFIRMATION MODAL (STRICTLY POST-VERIFICATION) */}
      {/* =================================================================== */}
      {confirmedAccess &&
        confirmedAccess.purchase.status === 'successful' &&
        confirmedAccess.purchase.accessStatus === 'granted' && (
          <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-xl w-full max-h-[90vh] flex flex-col overflow-hidden">
              <div className="px-6 py-4 border-b border-emerald-200 bg-emerald-50 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                      Payment Confirmed · Digital Access Unlocked
                    </p>
                    <h3 className="text-sm font-extrabold text-slate-900 truncate">
                      {confirmedAccess.productContent.name}
                    </h3>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setConfirmedAccess(null)}
                  className="p-1.5 rounded-lg hover:bg-emerald-100 text-emerald-800 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-6 overflow-y-auto space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-slate-50 p-4 rounded-2xl border border-slate-200/80">
                  <div>
                    <p className="text-[10px] uppercase tracking-wider font-bold text-slate-400">
                      Order Reference ID
                    </p>
                    <p className="font-mono font-bold text-slate-900 mt-0.5 break-all">
                      {confirmedAccess.purchase.orderId}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase tracking-wider font-bold text-slate-400">
                      Verified Customer Email
                    </p>
                    <p className="font-bold text-slate-900 mt-0.5 break-all">
                      {confirmedAccess.purchase.userEmail}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase tracking-wider font-bold text-slate-400">
                      Payment Status
                    </p>
                    <p className="font-bold text-emerald-700 mt-0.5">
                      Verified ·{' '}
                      {formatCurrency(
                        confirmedAccess.purchase.finalAmount,
                        confirmedAccess.purchase.currency
                      )}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase tracking-wider font-bold text-slate-400">
                      Delivery Status
                    </p>
                    <p className="font-bold text-emerald-700 mt-0.5">
                      Download Link Unlocked
                    </p>
                  </div>
                </div>

                {confirmedAccess.googleDriveAccessUrl && (
                  <a
                    href={confirmedAccess.googleDriveAccessUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full min-h-[48px] px-5 py-3.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white text-sm font-extrabold shadow-md transition-all flex items-center justify-center gap-2"
                  >
                    <ExternalLink className="w-4 h-4 shrink-0" />
                    <span>Download Your Ebook / Access Your Product</span>
                  </a>
                )}

                {confirmedAccess.hasUploadedFile && user && (
                  <button
                    type="button"
                    onClick={() => {
                      const current = confirmedAccess;
                      setConfirmedAccess(null);
                      setReaderPayload(current);
                    }}
                    className="w-full min-h-[42px] px-4 py-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-bold text-slate-800 cursor-pointer flex items-center justify-center gap-2"
                  >
                    <BookOpen className="w-4 h-4" />
                    <span>Open In-App Reader & Chapters</span>
                  </button>
                )}

                <div className="p-4 rounded-2xl bg-blue-50/70 border border-blue-200/80 space-y-2 text-xs text-slate-700">
                  <p className="font-extrabold text-[#0A66C2]">
                    How to access your purchase:
                  </p>
                  <ol className="list-decimal list-inside space-y-1 leading-relaxed">
                    <li>
                      Click{' '}
                      <span className="font-bold text-slate-900">
                        Download Your Ebook / Access Your Product
                      </span>{' '}
                      above to open and download your digital product on Google Drive.
                    </li>
                    <li>
                      Save your Order ID (
                      <span className="font-mono font-bold">{confirmedAccess.purchase.orderId}</span>)
                      and email (
                      <span className="font-bold text-slate-900">
                        {confirmedAccess.purchase.userEmail}
                      </span>
                      ) to re-open your download link anytime via the Store&apos;s Retrieve Purchase tab.
                    </li>
                  </ol>
                </div>
              </div>
            </div>
          </div>
        )}

      {/* =================================================================== */}
      {/* PROTECTED DIGITAL READER MODAL (LEGACY FILES) */}
      {/* =================================================================== */}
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
                {readerPayload.googleDriveAccessUrl && (
                  <a
                    href={readerPayload.googleDriveAccessUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Access in Google Drive
                  </a>
                )}
                {readerPayload.hasUploadedFile && (
                  <button
                    type="button"
                    disabled={downloadingPurchaseId === readerPayload.purchase.id}
                    onClick={() => handleDownloadFile(readerPayload.purchase)}
                    className="px-3.5 py-2 rounded-xl bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download {readerPayload.digitalFileName || 'Digital File'}
                  </button>
                )}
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
