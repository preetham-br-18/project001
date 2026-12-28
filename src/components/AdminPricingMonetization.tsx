import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  BarChart3,
  Package,
  Tag,
  Receipt,
  Plus,
  Pencil,
  Trash2,
  Eye,
  EyeOff,
  ArrowUp,
  ArrowDown,
  Search,
  CheckCircle2,
  XCircle,
  Clock,
  AlertTriangle,
  Download,
  ShieldCheck,
  Sparkles,
  Copy,
  RefreshCw,
  BookOpen,
  ExternalLink,
  Link2,
  Image as ImageIcon,
  Loader2,
} from 'lucide-react';
import {
  DigitalProductFormat,
  OfferCoupon,
  PaidProduct,
  ProductCatalogScope,
  ProductFaqItem,
  PurchaseRecord,
  UserProfile,
} from '../types';
import { FirestorePermissionDiagnosticReport, dataService } from '../services/dataService';
import {
  STORE_CATEGORY_SECTIONS,
  applyProductStatusFlags,
  computeDiscountPercentage,
  computeMonetizationAnalytics,
  computeSellingPriceFromFixedDiscount,
  computeSellingPriceFromPercent,
  deriveProductStatus,
  formatCurrency,
  getOfferStatus,
  isProductAvailableForPurchase,
  isStoreProduct,
  normalizeProductId,
  normalizeProductVisibilityFlags,
  parsePriceNumber,
  resolveProductBooleanFlags,
  validateOfferDraft,
  validateProductCoverImageUrl,
  validateProductDraft,
} from '../utils/pricingUtils';
import {
  buildGoogleDrivePreviewUrl,
  parseGoogleDriveProductUrl,
  sanitizeProductSlug,
} from '../utils/googleDriveUtils';
import { exportToCsv } from '../utils/adminUtils';
import { useAuth } from '../contexts/AuthContext';
import { AnimatedCounter, VIRINTERN_EASE } from './MotionPrimitives';
import { StoreProductCover } from './StoreProductCover';

type MonetizationSection = 'analytics' | 'products' | 'offers' | 'purchases';

interface AdminPricingMonetizationProps {
  users: UserProfile[];
}

const PRODUCT_CATEGORIES = [
  'Career Kit',
  'Course',
  'Certification Bundle',
  'Mentorship',
  'Project Pack',
  'Placement Prep',
];

const ALL_CATEGORIES = Array.from(
  new Set([...STORE_CATEGORY_SECTIONS, ...PRODUCT_CATEGORIES])
);

const STORE_FORMATS: Array<{ value: DigitalProductFormat; label: string }> = [
  { value: 'ebook', label: 'Ebook' },
  { value: 'guide', label: 'Interview / Study Guide' },
  { value: 'prep_kit', label: 'Preparation Kit' },
  { value: 'bundle', label: 'Digital Bundle' },
  { value: 'template', label: 'Career Templates' },
  { value: 'course_material', label: 'Course Material' },
];

const emptyProductDraft = (
  nextOrder: number,
  scope: ProductCatalogScope = 'career_kit'
): PaidProduct => ({
  id: '',
  slug: '',
  name: '',
  subtitle: '',
  description: '',
  fullDetails: '',
  category: scope === 'store' ? 'Interview Preparation' : 'Career Kit',
  catalogScope: scope,
  productType: scope === 'store' ? 'ebook' : 'bundle',
  status: scope === 'store' ? 'draft' : 'published',
  version: '1.0',
  googleDriveUrl: '',
  googleDriveFileId: '',
  hasGoogleDriveDelivery: false,
  thumbnailUrl: '',
  originalPrice: scope === 'store' ? 699 : 999,
  sellingPrice: scope === 'store' ? 249 : 199,
  discountPercentage: scope === 'store' ? 64.38 : 80,
  discountAmount: scope === 'store' ? 450 : 800,
  features:
    scope === 'store'
      ? ['Protected Google Drive Digital Access', 'Instant Delivery After Verified Payment']
      : ['Official Verified Certificate', 'Lifetime Resource Access'],
  whatYouWillLearn: [],
  chapters: [],
  whoShouldBuy: [],
  faq: [],
  previewSampleText: '',
  previewFileUrl: '',
  previewFileName: '',
  digitalFileId: '',
  digitalFileName: '',
  digitalFormat: scope === 'store' ? 'PDF • Digital Ebook' : '',
  pageCount: scope === 'store' ? 120 : undefined,
  accessDuration: 'Lifetime',
  currency: 'INR',
  isActive: scope !== 'store',
  active: scope !== 'store',
  isVisible: scope !== 'store',
  visibleToStudents: scope !== 'store',
  published: scope !== 'store',
  isFeatured: false,
  isBestSeller: false,
  isNewArrival: scope === 'store',
  isPopular: false,
  isRecommended: false,
  badgeLabel: '',
  limitedTimeOffer: false,
  offerStartDate: '',
  offerExpiryDate: '',
  displayOrder: nextOrder,
  isDeleted: false,
  createdAt: '',
  updatedAt: '',
});

const emptyOfferDraft = (): OfferCoupon => {
  const today = new Date().toISOString().slice(0, 10);
  const nextMonth = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  return {
    id: '',
    title: '',
    description: '',
    discountType: 'percentage',
    discountValue: 20,
    couponCode: '',
    minPurchaseAmount: 0,
    maxDiscountAmount: undefined,
    usageLimit: undefined,
    usedCount: 0,
    validFrom: today,
    validTo: nextMonth,
    applicableProductIds: [],
    isActive: true,
    isDeleted: false,
    createdAt: '',
    updatedAt: '',
  };
};

export const AdminPricingMonetization: React.FC<AdminPricingMonetizationProps> = ({ users }) => {
  const { user: adminUser, isAdmin } = useAuth();
  const [section, setSection] = useState<MonetizationSection>('analytics');
  const [products, setProducts] = useState<PaidProduct[]>([]);
  const [offers, setOffers] = useState<OfferCoupon[]>([]);
  const [purchases, setPurchases] = useState<PurchaseRecord[]>([]);
  const [gatewayStatus, setGatewayStatus] = useState<{
    configured: boolean;
    env?: 'TEST' | 'LIVE';
    mode?: 'sandbox' | 'production';
    keyId?: string;
    razorpay?: {
      configured: boolean;
      env?: 'TEST' | 'LIVE';
      mode?: 'sandbox' | 'production';
      keyId?: string;
    };
  }>({
    configured: false,
    env: 'TEST',
    mode: 'sandbox',
    razorpay: { configured: false, env: 'TEST', mode: 'sandbox' },
  });

  const [toast, setToast] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [diagRunning, setDiagRunning] = useState(false);
  const [diagReport, setDiagReport] = useState<FirestorePermissionDiagnosticReport | null>(null);
  const [showDiagChecks, setShowDiagChecks] = useState(false);

  // Product filters & editor
  const [productSearch, setProductSearch] = useState('');
  const [productCategoryFilter, setProductCategoryFilter] = useState('All');
  const [productScopeFilter, setProductScopeFilter] = useState<'all' | 'store' | 'career_kit'>('all');
  const [editingProduct, setEditingProduct] = useState<PaidProduct | null>(null);
  const [isNewProduct, setIsNewProduct] = useState(false);
  const [slugTouched, setSlugTouched] = useState(false);
  const [newFeatureText, setNewFeatureText] = useState('');
  const [newLearnText, setNewLearnText] = useState('');
  const [newChapterText, setNewChapterText] = useState('');
  const [newAudienceText, setNewAudienceText] = useState('');
  const [newFaqQuestion, setNewFaqQuestion] = useState('');
  const [newFaqAnswer, setNewFaqAnswer] = useState('');
  const [fixedDiscountInput, setFixedDiscountInput] = useState<number>(0);
  const [coverImageInput, setCoverImageInput] = useState('');
  const [coverPreviewUrl, setCoverPreviewUrl] = useState('');
  const [coverImageError, setCoverImageError] = useState<string | null>(null);
  const [coverPreviewState, setCoverPreviewState] = useState<'idle' | 'loading' | 'loaded' | 'error'>('idle');
  const [coverPreviewNonce, setCoverPreviewNonce] = useState(0);
  const coverPreviewImgRef = useRef<HTMLImageElement | null>(null);

  // Quick price editor modal
  const [quickPriceTarget, setQuickPriceTarget] = useState<PaidProduct | null>(null);
  const [quickSellingPrice, setQuickSellingPrice] = useState<number>(0);
  const [quickOriginalPrice, setQuickOriginalPrice] = useState<number>(0);

  // Offer editor
  const [offerSearch, setOfferSearch] = useState('');
  const [editingOffer, setEditingOffer] = useState<OfferCoupon | null>(null);
  const [isNewOffer, setIsNewOffer] = useState(false);

  // Purchases filters & modals
  const [purchaseSearch, setPurchaseSearch] = useState('');
  const [purchaseStatusFilter, setPurchaseStatusFilter] = useState<string>('all');
  const [accessModal, setAccessModal] = useState<{
    purchase: PurchaseRecord;
    action: 'grant' | 'revoke' | 'refund';
  } | null>(null);
  const [accessReason, setAccessReason] = useState('');

  // Manual Grant Access modal
  const [showManualGrant, setShowManualGrant] = useState(false);
  const [grantUserId, setGrantUserId] = useState('');
  const [grantProductId, setGrantProductId] = useState('');
  const [grantAmountPaid, setGrantAmountPaid] = useState<number>(0);
  const [grantReason, setGrantReason] = useState('Manual administrator entitlement');

  // Generic delete confirmation
  const [confirmDelete, setConfirmDelete] = useState<{
    kind: 'product' | 'offer';
    id: string;
    label: string;
  } | null>(null);

  useEffect(() => {
    const unsubProd = dataService.subscribePaidProducts(setProducts, true);
    const unsubOffers = dataService.subscribeOffers(setOffers, true);
    const unsubPurchases = dataService.subscribePurchases(setPurchases, 'all');
    dataService.getGatewayStatus().then(setGatewayStatus).catch(() => {});

    return () => {
      unsubProd();
      unsubOffers();
      unsubPurchases();
    };
  }, []);

  useEffect(() => {
    if (!coverPreviewUrl) {
      setCoverPreviewState('idle');
      return;
    }
    const imgEl = coverPreviewImgRef.current;
    if (imgEl && imgEl.complete) {
      if (imgEl.naturalWidth > 0) {
        setCoverPreviewState('loaded');
        setCoverImageError(null);
      } else {
        setCoverPreviewState('error');
        setCoverImageError(
          'Could not load image from this URL. Ensure it is a direct, publicly accessible HTTP/HTTPS image link.'
        );
      }
    }
  }, [coverPreviewUrl, coverPreviewNonce]);

  const showNotice = (type: 'success' | 'error', text: string) => {
    setToast({ type, text });
    setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 5000);
  };

  const analytics = useMemo(
    () => computeMonetizationAnalytics(products, offers, purchases),
    [products, offers, purchases]
  );

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    return products
      .filter((p) => !p.isDeleted)
      .filter((p) => {
        if (productScopeFilter === 'store') return isStoreProduct(p);
        if (productScopeFilter === 'career_kit') return !isStoreProduct(p);
        return true;
      })
      .filter((p) => (productCategoryFilter === 'All' ? true : p.category === productCategoryFilter))
      .filter(
        (p) =>
          !q ||
          p.name.toLowerCase().includes(q) ||
          p.id.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q)
      )
      .sort((a, b) => (a.displayOrder ?? 999) - (b.displayOrder ?? 999));
  }, [products, productSearch, productCategoryFilter, productScopeFilter]);

  const filteredOffers = useMemo(() => {
    const q = offerSearch.trim().toLowerCase();
    return offers
      .filter((o) => !o.isDeleted)
      .filter(
        (o) =>
          !q ||
          o.title.toLowerCase().includes(q) ||
          (o.couponCode || '').toLowerCase().includes(q)
      );
  }, [offers, offerSearch]);

  const filteredPurchases = useMemo(() => {
    const q = purchaseSearch.trim().toLowerCase();
    return purchases
      .filter((p) => (purchaseStatusFilter === 'all' ? true : p.status === purchaseStatusFilter))
      .filter(
        (p) =>
          !q ||
          (p.userName || '').toLowerCase().includes(q) ||
          (p.userEmail || '').toLowerCase().includes(q) ||
          (p.productName || '').toLowerCase().includes(q) ||
          (p.orderId || '').toLowerCase().includes(q) ||
          (p.transactionId || '').toLowerCase().includes(q)
      );
  }, [purchases, purchaseSearch, purchaseStatusFilter]);

  // Handlers — Products
  const resetEditorSubInputs = () => {
    setNewFeatureText('');
    setNewLearnText('');
    setNewChapterText('');
    setNewAudienceText('');
    setNewFaqQuestion('');
    setNewFaqAnswer('');
  };

  const openNewProduct = (scope: ProductCatalogScope = 'career_kit') => {
    const draft = emptyProductDraft(products.length + 1, scope);
    setFixedDiscountInput(Math.max(0, draft.originalPrice - draft.sellingPrice));
    setIsNewProduct(true);
    setSlugTouched(false);
    setCoverImageInput('');
    setCoverPreviewUrl('');
    setCoverImageError(null);
    setCoverPreviewState('idle');
    setCoverPreviewNonce((n) => n + 1);
    setEditingProduct(draft);
    resetEditorSubInputs();
  };

  const openEditProduct = (prod: PaidProduct) => {
    setIsNewProduct(false);
    setSlugTouched(Boolean(prod.slug));
    const normalizedProd = normalizeProductVisibilityFlags(prod);
    const existingThumb = (prod.thumbnailUrl || '').trim();
    setCoverImageInput(existingThumb);
    setCoverPreviewUrl(existingThumb);
    setCoverImageError(null);
    setCoverPreviewState(existingThumb ? 'loading' : 'idle');
    setCoverPreviewNonce((n) => n + 1);
    setEditingProduct({
      ...normalizedProd,
      thumbnailUrl: existingThumb,
      slug: prod.slug || sanitizeProductSlug(prod.id, prod.name),
      catalogScope: prod.catalogScope || (isStoreProduct(prod) ? 'store' : 'career_kit'),
      features: [...(prod.features || [])],
      whatYouWillLearn: [...(prod.whatYouWillLearn || [])],
      chapters: [...(prod.chapters || [])],
      whoShouldBuy: [...(prod.whoShouldBuy || [])],
      faq: [...(prod.faq || [])],
    });
    setFixedDiscountInput(Math.max(0, prod.originalPrice - prod.sellingPrice));
    resetEditorSubInputs();
  };

  const handleApplyCoverImage = (
    e?: React.MouseEvent<HTMLButtonElement> | React.KeyboardEvent<HTMLInputElement>
  ) => {
    e?.preventDefault();
    if (!editingProduct) return;

    const trimmed = coverImageInput.trim();
    if (!trimmed) {
      setCoverImageError('Please paste a valid HTTP or HTTPS image URL before clicking Add Image.');
      setCoverPreviewState('error');
      return;
    }

    const parsed = validateProductCoverImageUrl(trimmed);
    if (parsed.ok === false) {
      setCoverImageError(parsed.error);
      setCoverPreviewState('error');
      return;
    }

    setCoverImageError(null);
    setCoverImageInput(parsed.normalizedUrl);
    setCoverPreviewUrl(parsed.normalizedUrl);
    setCoverPreviewState('loading');
    setCoverPreviewNonce((n) => n + 1);
    setEditingProduct((prev) =>
      prev
        ? {
            ...prev,
            thumbnailUrl: parsed.normalizedUrl,
          }
        : prev
    );
  };

  const handleRemoveCoverImage = (e?: React.MouseEvent<HTMLButtonElement>) => {
    e?.preventDefault();
    if (!editingProduct) return;
    setCoverImageInput('');
    setCoverPreviewUrl('');
    setCoverImageError(null);
    setCoverPreviewState('idle');
    setCoverPreviewNonce((n) => n + 1);
    setEditingProduct((prev) =>
      prev
        ? {
            ...prev,
            thumbnailUrl: '',
          }
        : prev
    );
  };

  const saveProductWithStatus = async (overrideStatus?: 'draft' | 'published' | 'unpublished') => {
    if (!editingProduct) return;
    const rawCoverInput = coverImageInput.trim();
    const parsedCover = validateProductCoverImageUrl(rawCoverInput);
    if (parsedCover.ok === false) {
      setCoverImageError(parsedCover.error);
      setCoverPreviewState('error');
      showNotice('error', parsedCover.error);
      return;
    }
    const targetSlug = sanitizeProductSlug(editingProduct.slug, editingProduct.name);
    const finalId = normalizeProductId(editingProduct.id, targetSlug);
    const origPrice = parsePriceNumber(editingProduct.originalPrice);
    const sellPrice = parsePriceNumber(editingProduct.sellingPrice);

    const visibilityFlags = overrideStatus
      ? applyProductStatusFlags(overrideStatus)
      : normalizeProductVisibilityFlags(editingProduct);
    const parsedDrive = editingProduct.googleDriveUrl?.trim()
      ? parseGoogleDriveProductUrl(editingProduct.googleDriveUrl)
      : null;

    const resolvedThumbnailUrl = parsedCover.normalizedUrl;

    const candidate: PaidProduct = {
      ...editingProduct,
      id: finalId,
      slug: targetSlug || finalId,
      thumbnailUrl: resolvedThumbnailUrl,
      originalPrice: origPrice,
      sellingPrice: sellPrice,
      status: visibilityFlags.status,
      published: visibilityFlags.published,
      isActive: Boolean(visibilityFlags.isActive),
      active: Boolean(visibilityFlags.active),
      isVisible: Boolean(visibilityFlags.isVisible),
      visibleToStudents: Boolean(visibilityFlags.visibleToStudents),
      googleDriveUrl: parsedDrive && parsedDrive.ok ? parsedDrive.normalizedUrl : editingProduct.googleDriveUrl?.trim() || '',
      googleDriveFileId: parsedDrive && parsedDrive.ok ? parsedDrive.fileId : '',
      hasGoogleDriveDelivery: Boolean(parsedDrive && parsedDrive.ok),
      discountPercentage: computeDiscountPercentage(origPrice, sellPrice),
      discountAmount: Number.isFinite(origPrice) && Number.isFinite(sellPrice) ? Math.max(0, origPrice - sellPrice) : 0,
    };

    // Preserve cover input and preview in state when submitting
    if (resolvedThumbnailUrl && coverPreviewUrl !== resolvedThumbnailUrl) {
      setCoverPreviewUrl(resolvedThumbnailUrl);
      setCoverPreviewState('loading');
      setCoverPreviewNonce((n) => n + 1);
    }
    setEditingProduct((prev) =>
      prev ? { ...prev, thumbnailUrl: resolvedThumbnailUrl } : prev
    );

    const validationErr = validateProductDraft(candidate);
    if (validationErr) {
      showNotice('error', validationErr);
      return;
    }

    setBusyId(candidate.id);
    try {
      await dataService.savePaidProduct(candidate);
      showNotice(
        'success',
        `Saved "${candidate.name}" as ${candidate.status?.toUpperCase()} (${formatCurrency(candidate.sellingPrice, candidate.currency)}).`
      );
      setEditingProduct(null);
    } catch (err: any) {
      const lastDiag = dataService.getLastFirestoreDiagnostic();
      if (lastDiag && isAdmin) {
        setDiagReport(lastDiag);
      }
      showNotice('error', err?.message || 'Failed to save paid product.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRunDiagnosticWriteTest = async () => {
    if (!isAdmin) {
      showNotice('error', 'Only administrators can run the Firestore write diagnostic.');
      return;
    }
    setDiagRunning(true);
    try {
      const report = await dataService.runAdminProductWriteDiagnostic();
      setDiagReport(report);
      if (report.status === 'success') {
        showNotice(
          'success',
          `Diagnostic draft created at ${report.path} on project "${report.projectId}" / database "${report.databaseId}".`
        );
      } else {
        showNotice(
          'error',
          `Diagnostic write failed [${report.code}] on ${report.path}. Review details below.`
        );
      }
    } catch (err: any) {
      showNotice('error', err?.message || 'Diagnostic write test failed unexpectedly.');
    } finally {
      setDiagRunning(false);
    }
  };

  const handleCopyDiagJson = async () => {
    if (!diagReport) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(diagReport, null, 2));
      showNotice('success', 'Diagnostic JSON copied to clipboard.');
    } catch {
      showNotice('error', 'Could not copy automatically. Please select and copy from the console or box.');
    }
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveProductWithStatus();
  };

  const handleSetProductPublishState = async (
    prod: PaidProduct,
    nextStatus: 'draft' | 'published' | 'unpublished'
  ) => {
    const flags = applyProductStatusFlags(nextStatus);
    const candidate: PaidProduct = {
      ...prod,
      ...flags,
    };
    const err = validateProductDraft(candidate);
    if (err) {
      showNotice('error', err);
      return;
    }
    setBusyId(prod.id);
    try {
      await dataService.savePaidProduct(candidate);
      showNotice('success', `"${prod.name}" marked as ${nextStatus.toUpperCase()}.`);
    } catch (e: any) {
      showNotice('error', e?.message || 'Could not update publish status.');
    } finally {
      setBusyId(null);
    }
  };

  const handleQuickAdjustPrice = async (prod: PaidProduct, delta: number) => {
    const nextPrice = Math.min(prod.originalPrice, Math.max(0, prod.sellingPrice + delta));
    setBusyId(prod.id);
    try {
      await dataService.savePaidProduct({
        ...prod,
        sellingPrice: nextPrice,
        discountPercentage: computeDiscountPercentage(prod.originalPrice, nextPrice),
        discountAmount: Math.max(0, prod.originalPrice - nextPrice),
      });
      showNotice('success', `Updated "${prod.name}" selling price to ${formatCurrency(nextPrice, prod.currency)}.`);
    } catch (err: any) {
      showNotice('error', err?.message || 'Could not update price.');
    } finally {
      setBusyId(null);
    }
  };

  const handleQuickPriceModalSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickPriceTarget) return;
    if (quickOriginalPrice < 0 || quickSellingPrice < 0 || quickSellingPrice > quickOriginalPrice) {
      showNotice('error', 'Selling price must be >= 0 and <= original price.');
      return;
    }
    setBusyId(quickPriceTarget.id);
    try {
      await dataService.savePaidProduct({
        ...quickPriceTarget,
        originalPrice: quickOriginalPrice,
        sellingPrice: quickSellingPrice,
        discountPercentage: computeDiscountPercentage(quickOriginalPrice, quickSellingPrice),
        discountAmount: Math.max(0, quickOriginalPrice - quickSellingPrice),
      });
      showNotice('success', `Updated pricing for "${quickPriceTarget.name}".`);
      setQuickPriceTarget(null);
    } catch (err: any) {
      showNotice('error', err?.message || 'Price update failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleProductField = async (
    prod: PaidProduct,
    field:
      | 'isActive'
      | 'isVisible'
      | 'isFeatured'
      | 'isBestSeller'
      | 'isNewArrival'
      | 'isPopular'
      | 'isRecommended'
  ) => {
    setBusyId(prod.id);
    try {
      const nextVal = !prod[field];
      const nextDraft: PaidProduct =
        field === 'isActive'
          ? normalizeProductVisibilityFlags({ ...prod, isActive: nextVal, active: nextVal })
          : field === 'isVisible'
          ? normalizeProductVisibilityFlags({
              ...prod,
              isVisible: nextVal,
              visibleToStudents: nextVal,
            })
          : { ...prod, [field]: nextVal };
      await dataService.savePaidProduct(nextDraft);
    } catch (err: any) {
      showNotice('error', err?.message || 'Could not update product status.');
    } finally {
      setBusyId(null);
    }
  };

  const handleMoveDisplayOrder = async (prod: PaidProduct, direction: -1 | 1) => {
    const sorted = [...filteredProducts];
    const index = sorted.findIndex((p) => p.id === prod.id);
    const swapIndex = index + direction;
    if (index < 0 || swapIndex < 0 || swapIndex >= sorted.length) return;
    const neighbor = sorted[swapIndex];
    const currentOrder = prod.displayOrder ?? index + 1;
    const neighborOrder = neighbor.displayOrder ?? swapIndex + 1;
    setBusyId(prod.id);
    try {
      await Promise.all([
        dataService.savePaidProduct({ ...prod, displayOrder: neighborOrder }),
        dataService.savePaidProduct({ ...neighbor, displayOrder: currentOrder }),
      ]);
      showNotice('success', 'Product display order updated.');
    } catch (err: any) {
      showNotice('error', err?.message || 'Failed to reorder products.');
    } finally {
      setBusyId(null);
    }
  };

  // Handlers — Offers
  const openNewOffer = () => {
    setIsNewOffer(true);
    setEditingOffer(emptyOfferDraft());
  };

  const openEditOffer = (offer: OfferCoupon) => {
    setIsNewOffer(false);
    setEditingOffer({ ...offer, applicableProductIds: [...(offer.applicableProductIds || [])] });
  };

  const generateCouponCode = () => {
    if (!editingOffer) return;
    const code = `VIR${Math.random().toString(36).substring(2, 6).toUpperCase()}${editingOffer.discountValue || 10}`;
    setEditingOffer({ ...editingOffer, couponCode: code });
  };

  const handleSaveOffer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingOffer) return;
    const finalId =
      editingOffer.id.trim() ||
      `offer-${(editingOffer.couponCode || editingOffer.title)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .slice(0, 24)}-${Date.now().toString(36)}`;

    const candidate: OfferCoupon = {
      ...editingOffer,
      id: finalId,
      couponCode: (editingOffer.couponCode || '').trim().toUpperCase(),
    };

    const err = validateOfferDraft(candidate);
    if (err) {
      showNotice('error', err);
      return;
    }

    setBusyId(candidate.id);
    try {
      await dataService.saveOffer(candidate);
      showNotice('success', `Saved offer "${candidate.title}" (${candidate.couponCode || 'Auto'}).`);
      setEditingOffer(null);
    } catch (e: any) {
      showNotice('error', e?.message || 'Could not save offer.');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleOfferActive = async (offer: OfferCoupon) => {
    setBusyId(offer.id);
    try {
      await dataService.saveOffer({ ...offer, isActive: !offer.isActive });
      showNotice('success', `Offer "${offer.title}" ${!offer.isActive ? 'enabled' : 'disabled'}.`);
    } catch (err: any) {
      showNotice('error', err?.message || 'Could not toggle offer.');
    } finally {
      setBusyId(null);
    }
  };

  // Handlers — Purchases
  const handleConfirmPurchaseAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accessModal) return;
    setBusyId(accessModal.purchase.id);
    try {
      await dataService.adminUpdatePurchaseAccess(
        accessModal.purchase,
        accessModal.action,
        accessReason.trim() || undefined
      );
      showNotice(
        'success',
        `Purchase ${accessModal.purchase.orderId} updated (${accessModal.action.toUpperCase()}).`
      );
      setAccessModal(null);
      setAccessReason('');
    } catch (err: any) {
      showNotice('error', err?.message || 'Could not update purchase access.');
    } finally {
      setBusyId(null);
    }
  };

  const handleManualGrantSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetUser = users.find((u) => u.uid === grantUserId);
    const targetProduct = products.find((p) => p.id === grantProductId);
    if (!targetUser || !targetProduct) {
      showNotice('error', 'Select both a student and a paid product.');
      return;
    }
    setBusyId('manual-grant');
    try {
      await dataService.adminGrantDirectPurchase({
        userId: targetUser.uid,
        userName: targetUser.name,
        userEmail: targetUser.email,
        product: targetProduct,
        reason: grantReason.trim() || 'Administrator entitlement grant',
        amountPaid: grantAmountPaid,
      });
      showNotice('success', `Granted "${targetProduct.name}" access to ${targetUser.name}.`);
      setShowManualGrant(false);
    } catch (err: any) {
      showNotice('error', err?.message || 'Could not grant access.');
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDelete) return;
    setBusyId(confirmDelete.id);
    try {
      if (confirmDelete.kind === 'product') {
        await dataService.deletePaidProduct(confirmDelete.id);
        showNotice('success', `Deactivated & removed "${confirmDelete.label}" from active catalog.`);
      } else {
        await dataService.deleteOffer(confirmDelete.id);
        showNotice('success', `Deleted offer "${confirmDelete.label}".`);
      }
      setConfirmDelete(null);
    } catch (err: any) {
      showNotice('error', err?.message || 'Delete operation failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleExportPurchases = () => {
    exportToCsv(
      'virintern-purchases.csv',
      [
        'Purchase ID',
        'Order ID',
        'Transaction ID',
        'Student Name',
        'Student Email',
        'Product Name',
        'Original Price',
        'Selling Price',
        'Coupon Code',
        'Discount',
        'Final Paid Amount',
        'Currency',
        'Status',
        'Access Status',
        'Created At',
      ],
      filteredPurchases.map((p) => [
        p.id,
        p.orderId,
        p.transactionId || '',
        p.userName,
        p.userEmail,
        p.productName,
        p.originalPrice,
        p.sellingPriceAtPurchase,
        p.couponCode || '',
        p.offerDiscount || 0,
        p.finalAmount,
        p.currency,
        p.status,
        p.accessStatus,
        p.createdAt,
      ])
    );
  };

  const navItems: { id: MonetizationSection; label: string; icon: React.ReactNode; count?: number }[] = [
    { id: 'analytics', label: 'Overview & Analytics', icon: <BarChart3 className="w-4 h-4" /> },
    {
      id: 'products',
      label: 'Paid Content & Pricing',
      icon: <Package className="w-4 h-4" />,
      count: products.filter((p) => !p.isDeleted).length,
    },
    {
      id: 'offers',
      label: 'Offers & Coupons',
      icon: <Tag className="w-4 h-4" />,
      count: offers.filter((o) => !o.isDeleted).length,
    },
    {
      id: 'purchases',
      label: 'Purchase Management',
      icon: <Receipt className="w-4 h-4" />,
      count: purchases.length,
    },
  ];

  return (
    <div className="space-y-4">
      {toast && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-semibold flex items-center justify-between gap-3 ${
            toast.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-[#057642]'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          <span>{toast.text}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-xs underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Clean Sidebar Navigation */}
        <aside className="lg:col-span-3 vi-card rounded-2xl p-3 space-y-1.5">
          <div className="px-3 py-2 border-b border-slate-200 mb-1">
            <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Pricing & Monetization
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Dynamic catalog, coupons & verified ledger
            </p>
          </div>

          {navItems.map((item) => {
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`relative w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'text-[#0A66C2]'
                    : 'text-slate-900 hover:bg-slate-50'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="monetization-nav-active"
                    transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                    className="absolute inset-0 rounded-xl bg-[#EEF3F8]"
                    aria-hidden="true"
                  />
                )}
                <span className="relative z-10 flex items-center gap-2.5">
                  {item.icon}
                  <span>{item.label}</span>
                </span>
                {typeof item.count === 'number' && (
                  <span
                    className={`relative z-10 px-2 py-0.5 rounded-md text-[11px] font-bold tabular-nums ${
                      active ? 'bg-white text-[#0A66C2]' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}

          <div className="mt-3 pt-3 border-t border-slate-200 px-3 pb-1 space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-600 font-medium">Razorpay</span>
              <span
                className={`font-bold ${
                  (gatewayStatus.razorpay?.configured ?? gatewayStatus.configured)
                    ? 'text-[#057642]'
                    : 'text-amber-700'
                }`}
              >
                {(gatewayStatus.razorpay?.configured ?? gatewayStatus.configured)
                  ? `Razorpay (${gatewayStatus.razorpay?.env || gatewayStatus.env || 'LIVE'})`
                  : 'Keys Required'}
              </span>
            </div>
            {!(gatewayStatus.razorpay?.configured ?? gatewayStatus.configured) && (
              <p className="text-[10px] text-slate-500 leading-snug">
                Razorpay env: <code className="font-mono">RAZORPAY_KEY_ID</code>,{' '}
                <code className="font-mono">RAZORPAY_KEY_SECRET</code>,{' '}
                <code className="font-mono">RAZORPAY_ENV</code>.
              </p>
            )}
          </div>
        </aside>

        {/* Main Workspace */}
        <div className="lg:col-span-9 space-y-5">
          {/* SECTION 1: ANALYTICS & OVERVIEW */}
          {section === 'analytics' && (
            <div className="space-y-5">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                <div className="vi-card rounded-2xl p-4">
                  <p className="text-xs font-medium text-slate-500">Total Verified Revenue</p>
                  <p className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
                    {formatCurrency(analytics.totalRevenue)}
                  </p>
                  <p className="text-[11px] text-[#057642] mt-1 font-medium">
                    Successful payments only
                  </p>
                </div>

                <div className="vi-card rounded-2xl p-4">
                  <p className="text-xs font-medium text-slate-500">Successful Purchases</p>
                  <p className="text-2xl font-extrabold text-[#057642] mt-1 tabular-nums">
                    <AnimatedCounter value={analytics.successfulPurchases} />
                  </p>
                  <p className="text-[11px] text-slate-600 mt-1 tabular-nums">
                    {analytics.activeProductsCount} active offerings
                  </p>
                </div>

                <div className="vi-card rounded-2xl p-4">
                  <p className="text-xs font-medium text-slate-500">Pending / Failed</p>
                  <p className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
                    <AnimatedCounter value={analytics.pendingPurchases} /> /{' '}
                    <AnimatedCounter value={analytics.failedPurchases} />
                  </p>
                  <p className="text-[11px] text-slate-600 mt-1 tabular-nums">
                    {analytics.refundedPurchases} refunded
                  </p>
                </div>

                <div className="vi-card rounded-2xl p-4">
                  <p className="text-xs font-medium text-slate-500">Active Offers & Coupons</p>
                  <p className="text-2xl font-extrabold text-[#0A66C2] mt-1 tabular-nums">
                    <AnimatedCounter value={analytics.activeOffersCount} />
                  </p>
                  <p className="text-[11px] text-slate-600 mt-1 tabular-nums">
                    {analytics.expiredOffersCount} expired campaigns
                  </p>
                </div>

                <div className="vi-card rounded-2xl p-4 col-span-2">
                  <p className="text-xs font-medium text-slate-500">Most Purchased Packages</p>
                  {analytics.topPackages.length === 0 ? (
                    <p className="text-xs text-slate-600 mt-2">
                      No verified purchases recorded yet. Metrics update automatically as real transactions complete.
                    </p>
                  ) : (
                    <div className="mt-2 space-y-1.5">
                      {analytics.topPackages.slice(0, 3).map((pkg) => (
                        <div
                          key={pkg.productId}
                          className="flex items-center justify-between text-xs"
                        >
                          <span className="font-semibold text-slate-900 truncate">
                            {pkg.productName}
                          </span>
                          <span className="font-bold text-[#0A66C2] tabular-nums shrink-0 ml-2">
                            {pkg.purchaseCount} sold · {formatCurrency(pkg.revenue)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Revenue by Product */}
              <div className="vi-card rounded-2xl p-5 space-y-4">
                <h2 className="text-base font-bold text-slate-900">Revenue Breakdown by Product</h2>
                {analytics.revenueByProduct.length === 0 ? (
                  <p className="text-xs text-slate-600">
                    Revenue rows will appear once verified or admin-granted purchases exist.
                  </p>
                ) : (
                  <div className="space-y-4">
                    {(() => {
                      const maxRev = Math.max(
                        1,
                        ...analytics.revenueByProduct.map((r) => r.revenue)
                      );
                      return (
                        <div className="space-y-2.5 p-3.5 rounded-xl bg-slate-50/70 border border-slate-200/80">
                          {analytics.revenueByProduct.slice(0, 6).map((row) => {
                            const pct = Math.max(4, Math.round((row.revenue / maxRev) * 100));
                            return (
                              <div key={`bar-${row.productId}`} className="space-y-1 text-xs">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-semibold text-slate-800 truncate">
                                    {row.productName}
                                  </span>
                                  <span className="font-bold text-[#057642] tabular-nums shrink-0">
                                    {formatCurrency(row.revenue)}
                                  </span>
                                </div>
                                <div className="w-full h-2 rounded-full bg-slate-200/80 overflow-hidden">
                                  <motion.div
                                    initial={{ scaleX: 0 }}
                                    animate={{ scaleX: pct / 100 }}
                                    transition={{ duration: 0.55, ease: VIRINTERN_EASE }}
                                    style={{ originX: 0 }}
                                    className="h-full w-full rounded-full bg-gradient-to-r from-[#0A66C2] to-indigo-600"
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      );
                    })()}
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-[#E0DFDC] text-[#666666]">
                          <th className="py-2 pr-3 font-semibold">Product</th>
                          <th className="py-2 px-3 font-semibold">Category</th>
                          <th className="py-2 px-3 font-semibold text-right">Purchases</th>
                          <th className="py-2 pl-3 font-semibold text-right">Revenue</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {analytics.revenueByProduct.map((row) => (
                          <tr key={row.productId}>
                            <td className="py-2.5 pr-3 font-semibold text-[#191919]">
                              {row.productName}
                            </td>
                            <td className="py-2.5 px-3 text-[#666666]">{row.category}</td>
                            <td className="py-2.5 px-3 text-right tabular-nums">
                              {row.purchaseCount}
                            </td>
                            <td className="py-2.5 pl-3 text-right font-bold text-[#057642] tabular-nums">
                              {formatCurrency(row.revenue)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    </div>
                  </div>
                )}
              </div>

              {/* Recent Transactions */}
              <div className="bg-white rounded-2xl border border-[#E0DFDC] p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-bold text-[#191919]">Recent Transactions</h2>
                  <button
                    type="button"
                    onClick={() => setSection('purchases')}
                    className="text-xs font-semibold text-[#0A66C2] hover:underline cursor-pointer"
                  >
                    Manage All Purchases
                  </button>
                </div>
                {analytics.recentTransactions.length === 0 ? (
                  <p className="text-xs text-[#666666]">No purchase transactions recorded yet.</p>
                ) : (
                  <div className="divide-y divide-slate-100 text-xs">
                    {analytics.recentTransactions.slice(0, 8).map((tx) => (
                      <div
                        key={tx.id}
                        className="py-2.5 flex flex-wrap items-center justify-between gap-2"
                      >
                        <div>
                          <p className="font-semibold text-[#191919]">
                            {tx.userName} • {tx.productName}
                          </p>
                          <p className="text-[#666666]">
                            {tx.userEmail} • Order {tx.orderId} •{' '}
                            {new Date(tx.createdAt).toLocaleString()}
                          </p>
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="font-bold text-[#191919] tabular-nums">
                            {formatCurrency(tx.finalAmount, tx.currency)}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md text-[11px] font-bold uppercase ${
                              tx.status === 'successful'
                                ? 'bg-emerald-50 text-[#057642]'
                                : tx.status === 'pending'
                                ? 'bg-amber-50 text-amber-800'
                                : tx.status === 'refunded'
                                ? 'bg-slate-100 text-slate-700'
                                : 'bg-red-50 text-red-700'
                            }`}
                          >
                            {tx.status}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* SECTION 2: PAID CONTENT & PRICING */}
          {section === 'products' && (
            <div className="bg-white rounded-2xl border border-[#E0DFDC] p-5 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-[#191919]">
                    VirIntern Store & Career Kit Offerings
                  </h2>
                  <p className="text-xs text-[#666666]">
                    Manage Store ebooks & digital resources powered by Restricted Google Drive delivery, Razorpay verification, pricing, and curation flags.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {isAdmin && (
                    <button
                      type="button"
                      disabled={diagRunning || busyId !== null}
                      onClick={handleRunDiagnosticWriteTest}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold cursor-pointer disabled:opacity-60"
                      title="Creates a unique hidden draft product via savePaidProduct() to diagnose Firestore rules"
                    >
                      {diagRunning ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <ShieldCheck className="w-4 h-4" />
                      )}
                      {diagRunning ? 'Testing Write...' : 'Run Write Diagnostic'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openNewProduct('store')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    <BookOpen className="w-4 h-4" />
                    Add Store Digital Product
                  </button>
                  <button
                    type="button"
                    onClick={() => openNewProduct('career_kit')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-semibold cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    Add Career Package
                  </button>
                </div>
              </div>

              {isAdmin && diagReport && (
                <div
                  className={`rounded-xl border p-4 space-y-3 text-xs ${
                    diagReport.status === 'success'
                      ? 'border-emerald-300 bg-emerald-50/60'
                      : 'border-red-300 bg-red-50/60'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {diagReport.status === 'success' ? (
                        <CheckCircle2 className="w-4 h-4 text-[#057642]" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-red-700" />
                      )}
                      <span className="font-bold text-[#191919]">
                        Firestore Write Diagnostic: {diagReport.status === 'success' ? 'PASSED' : `FAILED [${diagReport.code}]`}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleCopyDiagJson}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700 cursor-pointer"
                      >
                        <Copy className="w-3 h-3" />
                        Copy Diagnostic JSON
                      </button>
                      <button
                        type="button"
                        onClick={() => setDiagReport(null)}
                        className="px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700 cursor-pointer"
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 font-mono text-[11px] bg-white border border-slate-200 rounded-lg p-3">
                    <div><span className="text-slate-500">projectId:</span> {diagReport.projectId}</div>
                    <div><span className="text-slate-500">databaseId:</span> {diagReport.databaseId}</div>
                    <div><span className="text-slate-500">path:</span> {diagReport.path}</div>
                    <div><span className="text-slate-500">uid:</span> {diagReport.authInfo.userId || 'null'}</div>
                    <div><span className="text-slate-500">email:</span> {diagReport.authInfo.email || 'null'}</div>
                    <div><span className="text-slate-500">emailVerified:</span> {String(diagReport.authInfo.emailVerified)}</div>
                    <div><span className="text-slate-500">isAnonymous:</span> {String(diagReport.authInfo.isAnonymous)}</div>
                    <div><span className="text-slate-500">provider:</span> {diagReport.authInfo.signInProvider || 'null'}</div>
                    <div><span className="text-slate-500">inAdminAllowlist:</span> {String(diagReport.authInfo.matchesHardcodedAdminUid)}</div>
                    <div><span className="text-slate-500">claim.admin:</span> {String(diagReport.authInfo.tokenClaims.admin)}</div>
                    <div><span className="text-slate-500">claim.super_admin:</span> {String(diagReport.authInfo.tokenClaims.super_admin)}</div>
                    <div><span className="text-slate-500">claim.role:</span> {String(diagReport.authInfo.tokenClaims.role)}</div>
                    <div><span className="text-slate-500">claim.email_verified:</span> {String(diagReport.authInfo.tokenClaims.email_verified)}</div>
                    {diagReport.endpointProbe && (
                      <div className="md:col-span-2">
                        <span className="text-slate-500">endpointProbe:</span> HTTP {diagReport.endpointProbe.httpStatus ?? 'err'} — {diagReport.endpointProbe.outcome}
                      </div>
                    )}
                  </div>

                  <div className="text-[11px] text-slate-800">
                    <span className="font-semibold">Error / Result:</span> {diagReport.error}
                  </div>

                  {diagReport.validationDiagnostic && (
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <span>
                          <span className="font-semibold">Client-side isValidPaidProduct() checks:</span>{' '}
                          {diagReport.validationDiagnostic.summary.passed}/{diagReport.validationDiagnostic.summary.total} passed
                          {diagReport.validationDiagnostic.firstFailure && (
                            <span className="text-red-700 font-semibold">
                              {' '}• First failure: {diagReport.validationDiagnostic.firstFailure.field} — {diagReport.validationDiagnostic.firstFailure.reason}
                            </span>
                          )}
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowDiagChecks((v) => !v)}
                          className="text-[#0A66C2] font-semibold hover:underline cursor-pointer"
                        >
                          {showDiagChecks ? 'Hide All Checks' : 'Show All Checks'}
                        </button>
                      </div>
                      {showDiagChecks && (
                        <div className="max-h-52 overflow-y-auto bg-white border border-slate-200 rounded-lg p-2 space-y-1 font-mono text-[10px]">
                          {diagReport.validationDiagnostic.checks.map((check) => (
                            <div
                              key={check.field}
                              className={check.passed ? 'text-emerald-700' : 'text-red-700 font-semibold'}
                            >
                              [{check.passed ? 'PASS' : 'FAIL'}] {check.field} — {check.passed ? check.rule : check.reason}
                            </div>
                          ))}
                        </div>
                      )}
                      <p className="text-[10px] text-slate-500">
                        {diagReport.validationDiagnostic.note}
                      </p>
                    </div>
                  )}

                  {diagReport.redactedPayload && (
                    <details className="text-[11px]">
                      <summary className="cursor-pointer font-semibold text-slate-700">
                        Redacted Payload ({diagReport.payloadKeys?.length || 0} fields)
                      </summary>
                      <pre className="mt-1.5 max-h-48 overflow-auto bg-white border border-slate-200 rounded-lg p-2 font-mono text-[10px] text-slate-700">
                        {JSON.stringify(diagReport.redactedPayload, null, 2)}
                      </pre>
                    </details>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-center gap-1.5">
                  {(
                    [
                      ['all', 'All Products'],
                      ['store', 'VirIntern Store'],
                      ['career_kit', 'Career Kit'],
                    ] as const
                  ).map(([scopeKey, label]) => (
                    <button
                      key={scopeKey}
                      type="button"
                      onClick={() => setProductScopeFilter(scopeKey)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                        productScopeFilter === scopeKey
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2.5 flex-1 justify-end">
                  <div className="relative flex-1 min-w-[200px] max-w-xs">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                    <input
                      type="text"
                      value={productSearch}
                      onChange={(e) => setProductSearch(e.target.value)}
                      placeholder="Search products by name, ID, slug, or category..."
                      className="w-full pl-9 pr-3 py-2 rounded-lg border border-[#E0DFDC] text-xs focus:outline-none focus:border-[#0A66C2]"
                    />
                  </div>
                  <select
                    value={productCategoryFilter}
                    onChange={(e) => setProductCategoryFilter(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-[#E0DFDC] text-xs bg-white focus:outline-none focus:border-[#0A66C2]"
                  >
                    <option value="All">All Categories</option>
                    {ALL_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {filteredProducts.length === 0 ? (
                <div className="p-8 text-center rounded-xl border border-dashed border-[#E0DFDC] text-xs text-[#666666]">
                  No paid products match your filter. Click "Add Store Digital Product" or "Add Career Package" to create one.
                </div>
              ) : (
                <div className="space-y-3">
                  {filteredProducts.map((prod, idx) => {
                    const liveAvailable = isProductAvailableForPurchase(prod);
                    const isBusy = busyId === prod.id;
                    const inStore = isStoreProduct(prod);
                    const prodStatus = deriveProductStatus(prod);
                    const drivePreviewHref = prod.googleDriveFileId
                      ? buildGoogleDrivePreviewUrl(prod.googleDriveFileId, { originalUrl: prod.googleDriveUrl })
                      : prod.googleDriveUrl || '';
                    return (
                      <div
                        key={prod.id}
                        className="rounded-xl border border-[#E0DFDC] p-4 space-y-3 bg-white"
                      >
                        <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                          <div className="flex items-start gap-3">
                            <StoreProductCover product={prod} size="sm" disableHoverZoom />
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-[11px] font-mono text-[#666666] tabular-nums">
                                  #{prod.displayOrder}
                                </span>
                                <h3 className="text-sm font-bold text-[#191919]">{prod.name}</h3>
                                <span
                                  className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded ${
                                    prodStatus === 'published'
                                      ? 'bg-emerald-50 text-[#057642] border border-emerald-200'
                                      : prodStatus === 'unpublished'
                                      ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                      : 'bg-slate-100 text-slate-600 border border-slate-200'
                                  }`}
                                >
                                  {prodStatus}
                                </span>
                                <span
                                  className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded ${
                                    inStore
                                      ? 'bg-sky-50 text-[#0A66C2] border border-sky-200'
                                      : 'bg-slate-100 text-slate-700'
                                  }`}
                                >
                                  {inStore ? 'VirIntern Store' : 'Career Kit'}
                                </span>
                                <span className="text-[11px] font-semibold text-[#0A66C2]">
                                  {prod.category}
                                </span>
                                {prod.badgeLabel && (
                                  <span className="text-[11px] font-semibold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded">
                                    {prod.badgeLabel}
                                  </span>
                                )}
                                {prod.googleDriveFileId ? (
                                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#057642] bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                                    <Link2 className="w-3 h-3" />
                                    Drive Linked ({prod.googleDriveFileId.slice(0, 8)}…)
                                  </span>
                                ) : inStore ? (
                                  <span className="text-[10px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded">
                                    Drive URL Required
                                  </span>
                                ) : null}
                              </div>
                              <p className="text-xs text-[#666666] mt-0.5">{prod.description}</p>
                              <div className="flex flex-wrap items-center gap-3 mt-1.5 text-[11px] text-[#666666]">
                                <span>Slug: <code className="font-mono">{prod.slug || prod.id}</code></span>
                                <span>Access: {prod.accessDuration}</span>
                                <span>{prod.features?.length || 0} highlights</span>
                                {drivePreviewHref && (
                                  <a
                                    href={drivePreviewHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-[#0A66C2] font-semibold hover:underline"
                                  >
                                    Preview Linked Document
                                    <ExternalLink className="w-3 h-3" />
                                  </a>
                                )}
                                {prod.offerExpiryDate && (
                                  <span>
                                    Window: {prod.offerStartDate || 'Now'} to {prod.offerExpiryDate}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          {/* Pricing & Quick Controls */}
                          <div className="flex flex-col sm:items-end gap-1.5 shrink-0">
                            <div className="flex items-baseline gap-2">
                              {prod.originalPrice > prod.sellingPrice && (
                                <span className="text-xs text-slate-400 line-through tabular-nums">
                                  {formatCurrency(prod.originalPrice, prod.currency)}
                                </span>
                              )}
                              <span className="text-lg font-extrabold text-[#191919] tabular-nums">
                                {formatCurrency(prod.sellingPrice, prod.currency)}
                              </span>
                              {prod.discountPercentage > 0 && (
                                <span className="text-xs font-bold text-[#057642] tabular-nums">
                                  ({prod.discountPercentage}% off)
                                </span>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleQuickAdjustPrice(prod, -50)}
                                className="px-2 py-1 rounded border border-[#E0DFDC] text-[11px] font-semibold text-[#191919] hover:bg-slate-50 cursor-pointer tabular-nums"
                                title="Decrease selling price by 50"
                              >
                                -50
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleQuickAdjustPrice(prod, 50)}
                                className="px-2 py-1 rounded border border-[#E0DFDC] text-[11px] font-semibold text-[#191919] hover:bg-slate-50 cursor-pointer tabular-nums"
                                title="Increase selling price by 50"
                              >
                                +50
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setQuickPriceTarget(prod);
                                  setQuickOriginalPrice(prod.originalPrice);
                                  setQuickSellingPrice(prod.sellingPrice);
                                }}
                                className="px-2.5 py-1 rounded border border-[#E0DFDC] text-[11px] font-semibold text-[#0A66C2] hover:bg-[#EEF3F8] cursor-pointer"
                              >
                                Set Price
                              </button>
                            </div>
                          </div>
                        </div>

                        {/* Status Toggles & Action Row */}
                        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex flex-wrap items-center gap-2">
                            {prodStatus !== 'published' ? (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleSetProductPublishState(prod, 'published')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-semibold bg-emerald-50 text-[#057642] hover:bg-emerald-100 cursor-pointer"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                Publish
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleSetProductPublishState(prod, 'unpublished')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-semibold bg-amber-50 text-amber-800 hover:bg-amber-100 cursor-pointer"
                              >
                                <EyeOff className="w-3.5 h-3.5" />
                                Unpublish
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleToggleProductField(prod, 'isFeatured')}
                              className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                                prod.isFeatured
                                  ? 'bg-indigo-50 text-indigo-700'
                                  : 'bg-slate-50 text-slate-500 border border-[#E0DFDC]'
                              }`}
                            >
                              Featured
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleToggleProductField(prod, 'isBestSeller')}
                              className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                                prod.isBestSeller
                                  ? 'bg-amber-50 text-amber-800'
                                  : 'bg-slate-50 text-slate-500 border border-[#E0DFDC]'
                              }`}
                            >
                              Best Seller
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleToggleProductField(prod, 'isNewArrival')}
                              className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                                prod.isNewArrival
                                  ? 'bg-sky-50 text-[#0A66C2]'
                                  : 'bg-slate-50 text-slate-500 border border-[#E0DFDC]'
                              }`}
                            >
                              New Arrival
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleToggleProductField(prod, 'isRecommended')}
                              className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                                prod.isRecommended
                                  ? 'bg-emerald-50 text-[#057642]'
                                  : 'bg-slate-50 text-slate-500 border border-[#E0DFDC]'
                              }`}
                            >
                              Recommended
                            </button>
                            {!liveAvailable && prodStatus === 'published' && (
                              <span className="text-[11px] font-semibold text-amber-700">
                                Offer window outside current date
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={idx === 0 || isBusy}
                              onClick={() => handleMoveDisplayOrder(prod, -1)}
                              className="p-1.5 rounded border border-[#E0DFDC] text-slate-600 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                              title="Move up"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === filteredProducts.length - 1 || isBusy}
                              onClick={() => handleMoveDisplayOrder(prod, 1)}
                              className="p-1.5 rounded border border-[#E0DFDC] text-slate-600 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                              title="Move down"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditProduct(prod)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#E0DFDC] font-semibold text-[#191919] hover:bg-slate-50 cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmDelete({ kind: 'product', id: prod.id, label: prod.name })
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-red-200 font-semibold text-red-700 hover:bg-red-50 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Remove
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* SECTION 3: OFFERS & COUPONS */}
          {section === 'offers' && (
            <div className="bg-white rounded-2xl border border-[#E0DFDC] p-5 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-[#191919]">Offers & Coupon Management</h2>
                  <p className="text-xs text-[#666666]">
                    Configure percentage or fixed discounts, minimum purchase thresholds, usage caps, and validity dates
                  </p>
                </div>
                <button
                  type="button"
                  onClick={openNewOffer}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-semibold cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  Create Offer / Coupon
                </button>
              </div>

              <div className="relative max-w-md">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={offerSearch}
                  onChange={(e) => setOfferSearch(e.target.value)}
                  placeholder="Search offers by title or coupon code..."
                  className="w-full pl-9 pr-3 py-2 rounded-lg border border-[#E0DFDC] text-xs focus:outline-none focus:border-[#0A66C2]"
                />
              </div>

              {filteredOffers.length === 0 ? (
                <div className="p-8 text-center rounded-xl border border-dashed border-[#E0DFDC] text-xs text-[#666666]">
                  No offers or coupons created yet. Create a promotional code for your paid offerings.
                </div>
              ) : (
                <div className="space-y-3">
                  {filteredOffers.map((offer) => {
                    const status = getOfferStatus(offer);
                    const statusBadge =
                      status === 'active'
                        ? 'bg-emerald-50 text-[#057642]'
                        : status === 'scheduled'
                        ? 'bg-blue-50 text-[#0A66C2]'
                        : status === 'expired'
                        ? 'bg-amber-50 text-amber-800'
                        : 'bg-slate-100 text-slate-600';

                    return (
                      <div
                        key={offer.id}
                        className="rounded-xl border border-[#E0DFDC] p-4 flex flex-col md:flex-row md:items-center justify-between gap-4"
                      >
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-bold text-xs px-2 py-0.5 rounded bg-[#EEF3F8] text-[#0A66C2]">
                              {offer.couponCode || 'AUTO'}
                            </span>
                            <h3 className="text-sm font-bold text-[#191919]">{offer.title}</h3>
                            <span className={`px-2 py-0.5 rounded text-[11px] font-bold uppercase ${statusBadge}`}>
                              {status}
                            </span>
                          </div>
                          {offer.description && (
                            <p className="text-xs text-[#666666]">{offer.description}</p>
                          )}
                          <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#666666] tabular-nums">
                            <span className="font-semibold text-[#191919]">
                              {offer.discountType === 'percentage'
                                ? `${offer.discountValue}% off`
                                : `${formatCurrency(offer.discountValue)} off`}
                            </span>
                            <span>Min purchase: {formatCurrency(offer.minPurchaseAmount || 0)}</span>
                            {offer.maxDiscountAmount ? (
                              <span>Max cap: {formatCurrency(offer.maxDiscountAmount)}</span>
                            ) : null}
                            <span>
                              Used: {offer.usedCount}
                              {offer.usageLimit ? ` / ${offer.usageLimit}` : ' (unlimited)'}
                            </span>
                            <span>
                              Valid: {offer.validFrom} to {offer.validTo}
                            </span>
                            <span>
                              Scope:{' '}
                              {offer.applicableProductIds?.length
                                ? `${offer.applicableProductIds.length} product(s)`
                                : 'All products'}
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0 text-xs">
                          <button
                            type="button"
                            disabled={busyId === offer.id}
                            onClick={() => handleToggleOfferActive(offer)}
                            className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer ${
                              offer.isActive
                                ? 'bg-slate-100 text-[#191919] hover:bg-slate-200'
                                : 'bg-emerald-50 text-[#057642] hover:bg-emerald-100'
                            }`}
                          >
                            {offer.isActive ? 'Disable' : 'Enable'}
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditOffer(offer)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E0DFDC] font-semibold text-[#191919] hover:bg-slate-50 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmDelete({ kind: 'offer', id: offer.id, label: offer.title })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 font-semibold text-red-700 hover:bg-red-50 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Delete
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* SECTION 4: PURCHASE MANAGEMENT */}
          {section === 'purchases' && (
            <div className="bg-white rounded-2xl border border-[#E0DFDC] p-5 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-[#191919]">
                    Purchase Ledger & Access Control
                  </h2>
                  <p className="text-xs text-[#666666]">
                    Total Revenue:{' '}
                    <span className="font-bold text-[#057642] tabular-nums">
                      {formatCurrency(analytics.totalRevenue)}
                    </span>{' '}
                    • {analytics.successfulPurchases} successful • {analytics.pendingPurchases} pending
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setGrantUserId(users.find((u) => u.role === 'student')?.uid || users[0]?.uid || '');
                      setGrantProductId(products[0]?.id || '');
                      setGrantAmountPaid(0);
                      setShowManualGrant(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-semibold cursor-pointer"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    Grant Manual Access
                  </button>
                  <button
                    type="button"
                    onClick={handleExportPurchases}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#E0DFDC] text-xs font-semibold text-[#191919] hover:bg-slate-50 cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    Export CSV
                  </button>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={purchaseSearch}
                    onChange={(e) => setPurchaseSearch(e.target.value)}
                    placeholder="Search student name, email, product, order ID, or transaction ID..."
                    className="w-full pl-9 pr-3 py-2 rounded-lg border border-[#E0DFDC] text-xs focus:outline-none focus:border-[#0A66C2]"
                  />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(['all', 'successful', 'pending', 'failed', 'refunded'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setPurchaseStatusFilter(st)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize cursor-pointer ${
                        purchaseStatusFilter === st
                          ? 'bg-[#0A66C2] text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>

              {filteredPurchases.length === 0 ? (
                <div className="p-8 text-center rounded-xl border border-dashed border-[#E0DFDC] text-xs text-[#666666]">
                  No purchase records match the selected filters.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#E0DFDC] text-[#666666]">
                        <th className="py-2 pr-3 font-semibold">Student</th>
                        <th className="py-2 px-3 font-semibold">Product (Snapshot)</th>
                        <th className="py-2 px-3 font-semibold">Amount & Coupon</th>
                        <th className="py-2 px-3 font-semibold">Gateway / Ref</th>
                        <th className="py-2 px-3 font-semibold">Status & Access</th>
                        <th className="py-2 pl-3 font-semibold text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredPurchases.map((pur) => (
                        <tr key={pur.id} className="align-top">
                          <td className="py-3 pr-3">
                            <p className="font-semibold text-[#191919]">{pur.userName}</p>
                            <p className="text-[#666666]">{pur.userEmail}</p>
                            <p className="text-[11px] text-slate-400">
                              {new Date(pur.createdAt).toLocaleString()}
                            </p>
                          </td>
                          <td className="py-3 px-3">
                            <p className="font-semibold text-[#191919]">{pur.productName}</p>
                            <p className="text-[#666666]">
                              {pur.productCategory} • {pur.accessDuration}
                            </p>
                          </td>
                          <td className="py-3 px-3 tabular-nums">
                            <p className="font-bold text-[#191919]">
                              {formatCurrency(pur.finalAmount, pur.currency)}
                            </p>
                            <p className="text-[11px] text-[#666666]">
                              List {formatCurrency(pur.sellingPriceAtPurchase, pur.currency)} (Orig{' '}
                              {formatCurrency(pur.originalPrice, pur.currency)})
                            </p>
                            {pur.couponCode && (
                              <p className="text-[11px] text-[#057642] font-semibold">
                                {pur.couponCode} (-{formatCurrency(pur.offerDiscount, pur.currency)})
                              </p>
                            )}
                          </td>
                          <td className="py-3 px-3 font-mono text-[11px] text-[#666666]">
                            <p>{pur.paymentGateway}</p>
                            <p className="text-[#191919]">{pur.orderId}</p>
                            {pur.transactionId && <p>TXN: {pur.transactionId}</p>}
                          </td>
                          <td className="py-3 px-3 space-y-1">
                            <span
                              className={`inline-block px-2 py-0.5 rounded text-[11px] font-bold uppercase ${
                                pur.status === 'successful'
                                  ? 'bg-emerald-50 text-[#057642]'
                                  : pur.status === 'pending'
                                  ? 'bg-amber-50 text-amber-800'
                                  : pur.status === 'refunded'
                                  ? 'bg-slate-100 text-slate-700'
                                  : 'bg-red-50 text-red-700'
                              }`}
                            >
                              {pur.status}
                            </span>
                            <div className="text-[11px] font-semibold text-[#666666]">
                              Access:{' '}
                              <span
                                className={
                                  pur.accessStatus === 'granted'
                                    ? 'text-[#057642]'
                                    : pur.accessStatus === 'revoked'
                                    ? 'text-red-700'
                                    : 'text-slate-500'
                                }
                              >
                                {pur.accessStatus}
                              </span>
                            </div>
                          </td>
                          <td className="py-3 pl-3 text-right space-x-1.5 whitespace-nowrap">
                            {pur.accessStatus !== 'granted' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setAccessModal({ purchase: pur, action: 'grant' });
                                  setAccessReason('Verified and granted by administrator');
                                }}
                                className="px-2.5 py-1 rounded bg-[#057642] hover:bg-emerald-800 text-white text-[11px] font-semibold cursor-pointer"
                              >
                                Grant
                              </button>
                            )}
                            {pur.accessStatus === 'granted' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setAccessModal({ purchase: pur, action: 'revoke' });
                                  setAccessReason('');
                                }}
                                className="px-2.5 py-1 rounded bg-red-600 hover:bg-red-700 text-white text-[11px] font-semibold cursor-pointer"
                              >
                                Revoke
                              </button>
                            )}
                            {pur.status !== 'refunded' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setAccessModal({ purchase: pur, action: 'refund' });
                                  setAccessReason('');
                                }}
                                className="px-2.5 py-1 rounded border border-[#E0DFDC] text-[#191919] hover:bg-slate-50 text-[11px] font-semibold cursor-pointer"
                              >
                                Refund
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* MODAL: ADD / EDIT PAID PRODUCT */}
      {editingProduct && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveProduct}
            className="bg-white rounded-2xl border border-[#E0DFDC] max-w-2xl w-full my-auto max-h-[90dvh] overflow-y-auto p-5 sm:p-6 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-[#E0DFDC] pb-3">
              <h3 className="text-base font-bold text-[#191919]">
                {isNewProduct ? 'Add Paid Product / Package' : `Edit ${editingProduct.name}`}
              </h3>
              <button
                type="button"
                onClick={() => setEditingProduct(null)}
                className="text-xs font-semibold text-[#666666] hover:text-[#191919] cursor-pointer"
              >
                Close
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-[#191919] mb-1">Catalog Placement</label>
                <select
                  value={editingProduct.catalogScope || (isStoreProduct(editingProduct) ? 'store' : 'career_kit')}
                  onChange={(e) => {
                    const nextScope = e.target.value as ProductCatalogScope;
                    setEditingProduct({
                      ...editingProduct,
                      catalogScope: nextScope,
                      category:
                        nextScope === 'store' && !STORE_CATEGORY_SECTIONS.includes(editingProduct.category as any)
                          ? 'Interview Preparation'
                          : nextScope === 'career_kit' && STORE_CATEGORY_SECTIONS.includes(editingProduct.category as any)
                          ? 'Career Kit'
                          : editingProduct.category,
                    });
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-[#E0DFDC] bg-white font-semibold"
                >
                  <option value="store">VirIntern Store (Digital Products Marketplace)</option>
                  <option value="career_kit">Career Kit & Completion Packages</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-[#191919] mb-1">Category *</label>
                <select
                  value={editingProduct.category}
                  onChange={(e) => setEditingProduct({ ...editingProduct, category: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-[#E0DFDC] bg-white"
                >
                  {(editingProduct.catalogScope === 'store' || isStoreProduct(editingProduct)
                    ? STORE_CATEGORY_SECTIONS
                    : PRODUCT_CATEGORIES
                  ).map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-[#191919] mb-1">URL Slug</label>
                <input
                  type="text"
                  value={editingProduct.slug || ''}
                  onChange={(e) => {
                    setSlugTouched(true);
                    setEditingProduct({
                      ...editingProduct,
                      slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'),
                    });
                  }}
                  placeholder="system-design-playbook"
                  className="w-full px-3 py-2 rounded-lg border border-[#E0DFDC] font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#191919] mb-1">Publish Status *</label>
                <select
                  value={deriveProductStatus(editingProduct)}
                  onChange={(e) => {
                    const nextStatus = e.target.value as 'draft' | 'published' | 'unpublished';
                    const flags = applyProductStatusFlags(nextStatus);
                    setEditingProduct({
                      ...editingProduct,
                      ...flags,
                    });
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-[#E0DFDC] bg-white font-semibold"
                >
                  <option value="draft">Draft (Admin Only)</option>
                  <option value="published">Published (Live in Store)</option>
                  <option value="unpublished">Unpublished (Hidden from Store)</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-[#191919] mb-1">Product ID (Unique)</label>
                <input
                  type="text"
                  disabled={!isNewProduct}
                  value={editingProduct.id}
                  onChange={(e) => setEditingProduct({ ...editingProduct, id: e.target.value })}
                  placeholder="auto-generated-from-title"
                  className="w-full px-3 py-2 rounded-lg border border-[#E0DFDC] disabled:bg-slate-50 font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#191919] mb-1">Digital Product Type</label>
                <select
                  value={editingProduct.productType || 'ebook'}
                  onChange={(e) =>
                    setEditingProduct({
                      ...editingProduct,
                      productType: e.target.value as DigitalProductFormat,
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[#E0DFDC] bg-white"
                >
                  {STORE_FORMATS.map((fmt) => (
                    <option key={fmt.value} value={fmt.value}>
                      {fmt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold text-[#191919] mb-1">Product Title *</label>
                <input
                  type="text"
                  required
                  maxLength={200}
                  value={editingProduct.name}
                  onChange={(e) => {
                    const nextName = e.target.value;
                    setEditingProduct({
                      ...editingProduct,
                      name: nextName,
                      slug: slugTouched ? editingProduct.slug : sanitizeProductSlug('', nextName),
                    });
                  }}
                  placeholder="e.g., System Design Interview Mastery Playbook"
                  className="w-full px-3 py-2 rounded-lg border border-[#E0DFDC]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold text-[#191919] mb-1">Subtitle (Shown on Store & PDP)</label>
                <input
                  type="text"
                  maxLength={240}
                  value={editingProduct.subtitle || ''}
                  onChange={(e) => setEditingProduct({ ...editingProduct, subtitle: e.target.value })}
                  placeholder="e.g., 25 production case studies, architecture diagrams & trade-off templates"
                  className="w-full px-3 py-2 rounded-lg border border-[#E0DFDC]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold text-[#191919] mb-1">Short Description *</label>
                <input
                  type="text"
                  required
                  maxLength={1000}
                  value={editingProduct.description}
                  onChange={(e) =>
                    setEditingProduct({ ...editingProduct, description: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[#E0DFDC]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold text-[#191919] mb-1">Full Description & Overview</label>
                <textarea
                  rows={3}
                  maxLength={10000}
                  value={editingProduct.fullDetails}
                  onChange={(e) =>
                    setEditingProduct({ ...editingProduct, fullDetails: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[#E0DFDC]"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#191919] mb-1">Format Label</label>
                <input
                  type="text"
                  value={editingProduct.digitalFormat || ''}
                  onChange={(e) =>
                    setEditingProduct({ ...editingProduct, digitalFormat: e.target.value })
                  }
                  placeholder="e.g., PDF • 180 Pages"
                  className="w-full px-3 py-2 rounded-lg border border-[#E0DFDC]"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold text-[#191919] mb-1">Pages</label>
                  <input
                    type="number"
                    min={0}
                    value={editingProduct.pageCount ?? ''}
                    onChange={(e) =>
                      setEditingProduct({
                        ...editingProduct,
                        pageCount: e.target.value ? Math.max(0, Number(e.target.value)) : undefined,
                      })
                    }
                    placeholder="140"
                    className="w-full px-3 py-2 rounded-lg border border-[#E0DFDC] tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#191919] mb-1">Access Duration</label>
                  <input
                    type="text"
                    value={editingProduct.accessDuration}
                    onChange={(e) =>
                      setEditingProduct({ ...editingProduct, accessDuration: e.target.value })
                    }
                    placeholder="Lifetime"
                    className="w-full px-3 py-2 rounded-lg border border-[#E0DFDC]"
                  />
                </div>
              </div>
            </div>

            {/* Dedicated Product Cover Image Section */}
            <div className="rounded-xl border border-[#E0DFDC] bg-slate-50/70 p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-bold text-[#191919] flex items-center gap-1.5">
                    <ImageIcon className="w-4 h-4 text-[#0A66C2]" />
                    Product Cover Image
                  </p>
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    Paste a direct HTTPS/HTTP image URL (JPG, PNG, WEBP, or GIF). Displayed across Store catalog cards, featured sections, product details, and admin listings.
                  </p>
                </div>
                {coverPreviewUrl && coverPreviewState === 'loaded' ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#057642] bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Cover image ready
                  </span>
                ) : coverPreviewUrl && coverPreviewState === 'loading' ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0A66C2] bg-blue-50 border border-blue-200 px-2 py-0.5 rounded-md">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Loading preview...
                  </span>
                ) : coverImageError || coverPreviewState === 'error' ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-700 bg-red-50 border border-red-200 px-2 py-0.5 rounded-md">
                    <XCircle className="w-3.5 h-3.5" />
                    Image error (fallback active)
                  </span>
                ) : (
                  <span className="text-[11px] font-medium text-slate-500">
                    Using Store fallback cover
                  </span>
                )}
              </div>

              {/* Controlled URL Input + Add/Update/Remove Actions */}
              <div className="space-y-2.5">
                <div className="space-y-1.5">
                  <label htmlFor="product-cover-image-url" className="block font-semibold text-[#191919]">
                    Cover Image URL
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      id="product-cover-image-url"
                      type="text"
                      inputMode="url"
                      maxLength={2048}
                      value={coverImageInput}
                      onChange={(e) => {
                        setCoverImageInput(e.target.value);
                        if (coverImageError) setCoverImageError(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleApplyCoverImage(e);
                        }
                      }}
                      placeholder="https://example.com/covers/ebook-cover.jpg"
                      className="flex-1 px-3 py-2 rounded-lg border border-[#E0DFDC] bg-white font-mono text-[11px]"
                    />
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={handleApplyCoverImage}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0A66C2] hover:bg-[#004182] text-white text-[11px] font-semibold cursor-pointer transition-colors"
                      >
                        <ImageIcon className="w-3.5 h-3.5" />
                        {coverPreviewUrl || editingProduct.thumbnailUrl ? 'Update Image' : 'Add Image'}
                      </button>
                      {(coverPreviewUrl || editingProduct.thumbnailUrl || coverImageInput.trim()) && (
                        <button
                          type="button"
                          onClick={handleRemoveCoverImage}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-red-200 bg-white hover:bg-red-50 text-red-700 text-[11px] font-semibold cursor-pointer transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Remove Image
                        </button>
                      )}
                    </div>
                  </div>
                  {coverImageError && (
                    <div
                      role="alert"
                      className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-[11px] text-red-700 font-semibold flex items-start gap-1.5"
                    >
                      <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{coverImageError}</span>
                    </div>
                  )}
                </div>

                {/* Real Image Preview Immediately Below the Input */}
                <div className="pt-1 space-y-2">
                  <p className="text-[11px] font-semibold text-slate-700">
                    Live Cover Preview
                  </p>

                  {coverPreviewUrl && coverPreviewState !== 'error' ? (
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center">
                      <div className="sm:col-span-5 relative aspect-[4/3] w-full rounded-xl overflow-hidden border border-slate-200 bg-white shadow-xs">
                        {coverPreviewState === 'loading' && (
                          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-slate-50/95 text-slate-600">
                            <Loader2 className="w-5 h-5 animate-spin text-[#0A66C2]" />
                            <span className="text-[11px] font-semibold">Loading image preview...</span>
                          </div>
                        )}
                        <img
                          key={`${coverPreviewUrl}-${coverPreviewNonce}`}
                          ref={coverPreviewImgRef}
                          src={coverPreviewUrl}
                          alt={editingProduct.name || 'Product cover preview'}
                          loading="eager"
                          referrerPolicy="no-referrer"
                          onLoad={(ev) => {
                            if (ev.currentTarget.naturalWidth > 0) {
                              setCoverPreviewState('loaded');
                              setCoverImageError(null);
                            } else {
                              setCoverPreviewState('error');
                              setCoverImageError(
                                'The provided URL did not return a valid image. Verify it points directly to an image file.'
                              );
                            }
                          }}
                          onError={() => {
                            setCoverPreviewState('error');
                            setCoverImageError(
                              'Could not load image from this URL. Make sure it is a direct, publicly accessible HTTP/HTTPS image URL (JPG, PNG, WEBP, GIF).'
                            );
                          }}
                          className={`w-full h-full object-cover transition-opacity duration-200 ${
                            coverPreviewState === 'loaded' ? 'opacity-100' : 'opacity-0'
                          }`}
                        />
                      </div>
                      <div className="sm:col-span-7 space-y-1.5 text-[11px] text-slate-600">
                        <p className="font-semibold text-slate-800">
                          {coverPreviewState === 'loaded'
                            ? 'Cover image loaded successfully.'
                            : 'Fetching image preview from URL...'}
                        </p>
                        <p className="break-all font-mono text-[10px] text-slate-500 bg-white border border-slate-200 rounded-md px-2.5 py-1.5">
                          {coverPreviewUrl}
                        </p>
                        <p>
                          You can paste a different URL above and click <span className="font-semibold text-slate-800">Update Image</span> anytime, or save the product to persist this image to Firestore.
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center">
                      <div className="sm:col-span-5">
                        <StoreProductCover
                          product={editingProduct}
                          thumbnailOverride=""
                          size="md"
                          disableHoverZoom
                        />
                      </div>
                      <div className="sm:col-span-7 space-y-1 text-[11px] text-slate-600">
                        <p className="font-semibold text-slate-800">
                          {coverPreviewState === 'error'
                            ? 'Fallback cover shown while URL has an error'
                            : 'Store Fallback Cover Active'}
                        </p>
                        <p className="leading-relaxed">
                          Paste a valid HTTP or HTTPS image URL above and click{' '}
                          <span className="font-semibold text-slate-800">Add Image</span> to preview your custom cover image here before saving.
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Google Drive Digital Product Delivery */}
            {(() => {
              const rawDrive = String(editingProduct.googleDriveUrl || '').trim();
              const parsedDrive = rawDrive ? parseGoogleDriveProductUrl(rawDrive) : null;
              return (
                <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-4 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-bold text-[#191919] flex items-center gap-1.5">
                      <Link2 className="w-4 h-4 text-[#0A66C2]" />
                      Google Drive Download Delivery
                    </p>
                    {parsedDrive && parsedDrive.ok && (
                      <div className="flex items-center gap-2">
                        <a
                          href={parsedDrive.previewUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white border border-indigo-200 text-[11px] font-semibold text-[#0A66C2] hover:bg-blue-50"
                        >
                          Preview Linked Document
                          <ExternalLink className="w-3 h-3" />
                        </a>
                        <a
                          href={parsedDrive.accessUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white border border-slate-200 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          Open Drive Link
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <label className="block font-semibold text-[#191919]">
                      Google Drive Download URL{' '}
                      {(editingProduct.catalogScope === 'store' || isStoreProduct(editingProduct)) && (
                        <span className="text-[#0A66C2]">(Required to Publish)</span>
                      )}
                    </label>
                    <input
                      type="url"
                      value={editingProduct.googleDriveUrl || ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        const p = parseGoogleDriveProductUrl(val);
                        setEditingProduct({
                          ...editingProduct,
                          googleDriveUrl: val,
                          googleDriveFileId: p.ok ? p.fileId : '',
                          hasGoogleDriveDelivery: p.ok,
                        });
                      }}
                      placeholder="https://drive.google.com/file/d/YOUR_FILE_ID/view"
                      className="w-full px-3 py-2 rounded-lg border border-[#E0DFDC] bg-white font-mono text-[11px]"
                    />
                    {rawDrive && parsedDrive && parsedDrive.ok && (
                      <p className="text-[11px] text-[#057642] font-semibold flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        Valid Google Drive {parsedDrive.isFolder ? 'Folder' : 'File'} ID extracted:{' '}
                        <code className="font-mono">{parsedDrive.fileId}</code>
                      </p>
                    )}
                    {rawDrive && parsedDrive && parsedDrive.ok === false && (
                      <p className="text-[11px] text-red-700 font-semibold flex items-center gap-1">
                        <XCircle className="w-3.5 h-3.5 shrink-0" />
                        {parsedDrive.error}
                      </p>
                    )}
                    <p className="text-[11px] text-slate-600">
                      Paste a publicly accessible Google Drive sharing link (e.g. &ldquo;Anyone with the link&rdquo; can view or download). VirIntern hides this URL on the public Store and reveals the download link to customers only after Razorpay payment verification succeeds.
                    </p>
                  </div>

                  <div>
                    <label className="block font-semibold text-[#191919] mb-1">
                      Sample Excerpt Text (Shown in Preview Modal)
                    </label>
                    <textarea
                      rows={3}
                      value={editingProduct.previewSampleText || ''}
                      onChange={(e) =>
                        setEditingProduct({ ...editingProduct, previewSampleText: e.target.value })
                      }
                      placeholder="Paste a free sample chapter or excerpt..."
                      className="w-full px-3 py-2 rounded-lg border border-[#E0DFDC] bg-white"
                    />
                  </div>
                </div>
              );
            })()}

            {/* Dynamic Pricing Block */}
            <div className="rounded-xl border border-[#E0DFDC] bg-slate-50/70 p-4 grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-[#191919] mb-1">Currency</label>
                <select
                  value={editingProduct.currency}
                  onChange={(e) => setEditingProduct({ ...editingProduct, currency: e.target.value })}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#E0DFDC] bg-white"
                >
                  <option value="INR">INR (₹)</option>
                  <option value="USD">USD ($)</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-[#191919] mb-1">Original Price</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  required
                  value={editingProduct.originalPrice}
                  onChange={(e) => {
                    const orig = Math.max(0, Number(e.target.value) || 0);
                    const sell = Math.min(orig, editingProduct.sellingPrice);
                    setFixedDiscountInput(Math.max(0, orig - sell));
                    setEditingProduct({
                      ...editingProduct,
                      originalPrice: orig,
                      sellingPrice: sell,
                      discountPercentage: computeDiscountPercentage(orig, sell),
                    });
                  }}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#E0DFDC] bg-white tabular-nums"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#191919] mb-1">Selling Price</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  required
                  value={editingProduct.sellingPrice}
                  onChange={(e) => {
                    const sell = Math.max(0, Number(e.target.value) || 0);
                    setFixedDiscountInput(Math.max(0, editingProduct.originalPrice - sell));
                    setEditingProduct({
                      ...editingProduct,
                      sellingPrice: sell,
                      discountPercentage: computeDiscountPercentage(editingProduct.originalPrice, sell),
                    });
                  }}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#E0DFDC] bg-white tabular-nums"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#191919] mb-1">Discount %</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={editingProduct.discountPercentage}
                  onChange={(e) => {
                    const pct = Math.min(100, Math.max(0, Number(e.target.value) || 0));
                    const sell = computeSellingPriceFromPercent(editingProduct.originalPrice, pct);
                    setFixedDiscountInput(Math.max(0, editingProduct.originalPrice - sell));
                    setEditingProduct({
                      ...editingProduct,
                      discountPercentage: pct,
                      sellingPrice: sell,
                    });
                  }}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#E0DFDC] bg-white tabular-nums"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#191919] mb-1">Fixed Off</label>
                <input
                  type="number"
                  min={0}
                  value={fixedDiscountInput}
                  onChange={(e) => {
                    const fixed = Math.max(0, Number(e.target.value) || 0);
                    setFixedDiscountInput(fixed);
                    const sell = computeSellingPriceFromFixedDiscount(editingProduct.originalPrice, fixed);
                    setEditingProduct({
                      ...editingProduct,
                      sellingPrice: sell,
                      discountPercentage: computeDiscountPercentage(editingProduct.originalPrice, sell),
                    });
                  }}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#E0DFDC] bg-white tabular-nums"
                />
              </div>
            </div>

            {/* Offer Dates, Order & Badges */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-[#191919] mb-1">Offer Start Date</label>
                <input
                  type="date"
                  value={editingProduct.offerStartDate || ''}
                  onChange={(e) =>
                    setEditingProduct({ ...editingProduct, offerStartDate: e.target.value })
                  }
                  className="w-full px-2.5 py-2 rounded-lg border border-[#E0DFDC]"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#191919] mb-1">Offer Expiry Date</label>
                <input
                  type="date"
                  value={editingProduct.offerExpiryDate || ''}
                  onChange={(e) =>
                    setEditingProduct({ ...editingProduct, offerExpiryDate: e.target.value })
                  }
                  className="w-full px-2.5 py-2 rounded-lg border border-[#E0DFDC]"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#191919] mb-1">Display Order</label>
                <input
                  type="number"
                  min={1}
                  value={editingProduct.displayOrder}
                  onChange={(e) =>
                    setEditingProduct({
                      ...editingProduct,
                      displayOrder: Math.max(1, Number(e.target.value) || 1),
                    })
                  }
                  className="w-full px-2.5 py-2 rounded-lg border border-[#E0DFDC] tabular-nums"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#191919] mb-1">Badge Label</label>
                <input
                  type="text"
                  maxLength={64}
                  value={editingProduct.badgeLabel || ''}
                  onChange={(e) =>
                    setEditingProduct({ ...editingProduct, badgeLabel: e.target.value })
                  }
                  placeholder="Limited Offer"
                  className="w-full px-2.5 py-2 rounded-lg border border-[#E0DFDC]"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-4 text-xs">
              {(
                [
                  ['isActive', 'Active'],
                  ['isVisible', 'Visible to Students'],
                  ['isFeatured', 'Featured'],
                  ['isBestSeller', 'Best Seller'],
                  ['isNewArrival', 'New Arrival'],
                  ['isPopular', 'Popular'],
                  ['isRecommended', 'Recommended'],
                  ['limitedTimeOffer', 'Limited-Time Offer'],
                ] as const
              ).map(([key, label]) => {
                const resolvedFlags = resolveProductBooleanFlags(editingProduct);
                const isChecked =
                  key === 'isActive'
                    ? resolvedFlags.active
                    : key === 'isVisible'
                    ? resolvedFlags.visibleToStudents
                    : Boolean(editingProduct[key]);
                return (
                  <label key={key} className="inline-flex items-center gap-1.5 font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        if (key === 'isActive') {
                          setEditingProduct(
                            normalizeProductVisibilityFlags({
                              ...editingProduct,
                              isActive: checked,
                              active: checked,
                            })
                          );
                        } else if (key === 'isVisible') {
                          setEditingProduct(
                            normalizeProductVisibilityFlags({
                              ...editingProduct,
                              isVisible: checked,
                              visibleToStudents: checked,
                            })
                          );
                        } else {
                          setEditingProduct({ ...editingProduct, [key]: checked });
                        }
                      }}
                    />
                    <span>{label}</span>
                  </label>
                );
              })}
            </div>

            {/* Features list */}
            <div className="space-y-2 text-xs">
              <label className="block font-semibold text-[#191919]">Key Benefits / Features</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newFeatureText}
                  onChange={(e) => setNewFeatureText(e.target.value)}
                  placeholder="Add included benefit..."
                  className="flex-1 px-3 py-2 rounded-lg border border-[#E0DFDC]"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!newFeatureText.trim()) return;
                    setEditingProduct({
                      ...editingProduct,
                      features: [...(editingProduct.features || []), newFeatureText.trim()],
                    });
                    setNewFeatureText('');
                  }}
                  className="px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 font-semibold cursor-pointer"
                >
                  Add
                </button>
              </div>
              <div className="space-y-1 max-h-28 overflow-y-auto">
                {(editingProduct.features || []).map((f, idx) => (
                  <div
                    key={`${f}-${idx}`}
                    className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-slate-50 border border-[#E0DFDC]"
                  >
                    <span>{f}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setEditingProduct({
                          ...editingProduct,
                          features: editingProduct.features.filter((_, i) => i !== idx),
                        })
                      }
                      className="text-red-600 font-semibold cursor-pointer"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {/* Store Syllabus: What You Will Learn, Chapters, Who Should Buy & FAQ */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs pt-1">
              <div className="space-y-1.5">
                <label className="block font-semibold text-[#191919]">What You Will Learn</label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={newLearnText}
                    onChange={(e) => setNewLearnText(e.target.value)}
                    placeholder="Add learning outcome..."
                    className="flex-1 px-3 py-1.5 rounded-lg border border-[#E0DFDC]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!newLearnText.trim()) return;
                      setEditingProduct({
                        ...editingProduct,
                        whatYouWillLearn: [
                          ...(editingProduct.whatYouWillLearn || []),
                          newLearnText.trim(),
                        ],
                      });
                      setNewLearnText('');
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 font-semibold cursor-pointer"
                  >
                    Add
                  </button>
                </div>
                <div className="space-y-1 max-h-24 overflow-y-auto">
                  {(editingProduct.whatYouWillLearn || []).map((item, idx) => (
                    <div
                      key={`${item}-${idx}`}
                      className="flex items-center justify-between gap-2 px-2.5 py-1 rounded bg-slate-50 border border-[#E0DFDC]"
                    >
                      <span className="truncate">{item}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setEditingProduct({
                            ...editingProduct,
                            whatYouWillLearn: (editingProduct.whatYouWillLearn || []).filter(
                              (_, i) => i !== idx
                            ),
                          })
                        }
                        className="text-red-600 font-semibold cursor-pointer shrink-0"
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block font-semibold text-[#191919]">Contents & Chapters</label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={newChapterText}
                    onChange={(e) => setNewChapterText(e.target.value)}
                    placeholder="e.g., Chapter 1: Caching & Sharding"
                    className="flex-1 px-3 py-1.5 rounded-lg border border-[#E0DFDC]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!newChapterText.trim()) return;
                      setEditingProduct({
                        ...editingProduct,
                        chapters: [...(editingProduct.chapters || []), newChapterText.trim()],
                      });
                      setNewChapterText('');
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 font-semibold cursor-pointer"
                  >
                    Add
                  </button>
                </div>
                <div className="space-y-1 max-h-24 overflow-y-auto">
                  {(editingProduct.chapters || []).map((ch, idx) => (
                    <div
                      key={`${ch}-${idx}`}
                      className="flex items-center justify-between gap-2 px-2.5 py-1 rounded bg-slate-50 border border-[#E0DFDC]"
                    >
                      <span className="truncate">
                        {idx + 1}. {ch}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setEditingProduct({
                            ...editingProduct,
                            chapters: (editingProduct.chapters || []).filter((_, i) => i !== idx),
                          })
                        }
                        className="text-red-600 font-semibold cursor-pointer shrink-0"
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div className="space-y-1.5">
                <label className="block font-semibold text-[#191919]">Who Should Purchase It</label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={newAudienceText}
                    onChange={(e) => setNewAudienceText(e.target.value)}
                    placeholder="e.g., Pre-final year CS students"
                    className="flex-1 px-3 py-1.5 rounded-lg border border-[#E0DFDC]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!newAudienceText.trim()) return;
                      setEditingProduct({
                        ...editingProduct,
                        whoShouldBuy: [
                          ...(editingProduct.whoShouldBuy || []),
                          newAudienceText.trim(),
                        ],
                      });
                      setNewAudienceText('');
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 font-semibold cursor-pointer"
                  >
                    Add
                  </button>
                </div>
                <div className="space-y-1 max-h-24 overflow-y-auto">
                  {(editingProduct.whoShouldBuy || []).map((aud, idx) => (
                    <div
                      key={`${aud}-${idx}`}
                      className="flex items-center justify-between gap-2 px-2.5 py-1 rounded bg-slate-50 border border-[#E0DFDC]"
                    >
                      <span className="truncate">{aud}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setEditingProduct({
                            ...editingProduct,
                            whoShouldBuy: (editingProduct.whoShouldBuy || []).filter(
                              (_, i) => i !== idx
                            ),
                          })
                        }
                        className="text-red-600 font-semibold cursor-pointer shrink-0"
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block font-semibold text-[#191919]">Product FAQ Items</label>
                <input
                  type="text"
                  value={newFaqQuestion}
                  onChange={(e) => setNewFaqQuestion(e.target.value)}
                  placeholder="Question..."
                  className="w-full px-3 py-1.5 rounded-lg border border-[#E0DFDC]"
                />
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={newFaqAnswer}
                    onChange={(e) => setNewFaqAnswer(e.target.value)}
                    placeholder="Answer..."
                    className="flex-1 px-3 py-1.5 rounded-lg border border-[#E0DFDC]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!newFaqQuestion.trim() || !newFaqAnswer.trim()) return;
                      const nextItem: ProductFaqItem = {
                        question: newFaqQuestion.trim(),
                        answer: newFaqAnswer.trim(),
                      };
                      setEditingProduct({
                        ...editingProduct,
                        faq: [...(editingProduct.faq || []), nextItem],
                      });
                      setNewFaqQuestion('');
                      setNewFaqAnswer('');
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 font-semibold cursor-pointer"
                  >
                    Add
                  </button>
                </div>
                <div className="space-y-1 max-h-24 overflow-y-auto">
                  {(editingProduct.faq || []).map((item, idx) => (
                    <div
                      key={`${item.question}-${idx}`}
                      className="flex items-center justify-between gap-2 px-2.5 py-1 rounded bg-slate-50 border border-[#E0DFDC]"
                    >
                      <span className="truncate font-medium">{item.question}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setEditingProduct({
                            ...editingProduct,
                            faq: (editingProduct.faq || []).filter((_, i) => i !== idx),
                          })
                        }
                        className="text-red-600 font-semibold cursor-pointer shrink-0"
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-[#E0DFDC]">
              <button
                type="button"
                onClick={() => setEditingProduct(null)}
                className="px-4 py-2 rounded-lg border border-[#E0DFDC] text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId !== null}
                onClick={() => saveProductWithStatus('draft')}
                className="px-4 py-2 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-800 text-xs font-semibold cursor-pointer"
              >
                Save as Draft
              </button>
              <button
                type="submit"
                disabled={busyId !== null}
                className="px-5 py-2 rounded-lg bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-semibold cursor-pointer"
              >
                {busyId
                  ? 'Saving...'
                  : deriveProductStatus(editingProduct) === 'published'
                  ? 'Save & Publish'
                  : 'Save Product'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: QUICK SET PRICE */}
      {quickPriceTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <form
            onSubmit={handleQuickPriceModalSave}
            className="bg-white rounded-2xl border border-[#E0DFDC] max-w-md w-full my-auto max-h-[90dvh] overflow-y-auto p-5 space-y-4 text-xs"
          >
            <h3 className="text-sm font-bold text-[#191919]">
              Adjust Pricing — {quickPriceTarget.name}
            </h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Original Price</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={quickOriginalPrice}
                  onChange={(e) => setQuickOriginalPrice(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full px-3 py-2 rounded-lg border border-[#E0DFDC] tabular-nums"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Selling Price</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={quickSellingPrice}
                  onChange={(e) => setQuickSellingPrice(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full px-3 py-2 rounded-lg border border-[#E0DFDC] tabular-nums"
                />
              </div>
            </div>
            <p className="text-[#666666] tabular-nums">
              Computed Discount:{' '}
              <span className="font-bold text-[#057642]">
                {computeDiscountPercentage(quickOriginalPrice, quickSellingPrice)}%
              </span>
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setQuickPriceTarget(null)}
                className="px-3.5 py-2 rounded-lg border border-[#E0DFDC] font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#0A66C2] text-white font-semibold cursor-pointer"
              >
                Update Price
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: ADD / EDIT OFFER & COUPON */}
      {editingOffer && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveOffer}
            className="bg-white rounded-2xl border border-[#E0DFDC] max-w-xl w-full my-auto max-h-[90dvh] overflow-y-auto p-5 sm:p-6 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between border-b border-[#E0DFDC] pb-3">
              <h3 className="text-base font-bold text-[#191919]">
                {isNewOffer ? 'Create Promotional Offer / Coupon' : `Edit ${editingOffer.title}`}
              </h3>
              <button
                type="button"
                onClick={() => setEditingOffer(null)}
                className="text-xs font-semibold text-[#666666] cursor-pointer"
              >
                Close
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block font-semibold mb-1">Offer Title *</label>
                <input
                  type="text"
                  required
                  value={editingOffer.title}
                  onChange={(e) => setEditingOffer({ ...editingOffer, title: e.target.value })}
                  placeholder="e.g., Launch Week 25% Discount"
                  className="w-full px-3 py-2 rounded-lg border border-[#E0DFDC]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold mb-1">Description</label>
                <input
                  type="text"
                  value={editingOffer.description || ''}
                  onChange={(e) => setEditingOffer({ ...editingOffer, description: e.target.value })}
                  placeholder="Optional details shown to students"
                  className="w-full px-3 py-2 rounded-lg border border-[#E0DFDC]"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Coupon Code *</label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    required
                    value={editingOffer.couponCode}
                    onChange={(e) =>
                      setEditingOffer({
                        ...editingOffer,
                        couponCode: e.target.value.toUpperCase(),
                      })
                    }
                    placeholder="LAUNCH25"
                    className="flex-1 px-3 py-2 rounded-lg border border-[#E0DFDC] font-mono uppercase"
                  />
                  <button
                    type="button"
                    onClick={generateCouponCode}
                    className="px-2.5 py-2 rounded-lg border border-[#E0DFDC] hover:bg-slate-50 font-semibold cursor-pointer"
                  >
                    Generate
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold mb-1">Discount Type</label>
                  <select
                    value={editingOffer.discountType}
                    onChange={(e) =>
                      setEditingOffer({
                        ...editingOffer,
                        discountType: e.target.value as 'percentage' | 'fixed',
                      })
                    }
                    className="w-full px-2.5 py-2 rounded-lg border border-[#E0DFDC] bg-white"
                  >
                    <option value="percentage">Percentage (%)</option>
                    <option value="fixed">Fixed Amount</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Value *</label>
                  <input
                    type="number"
                    min={1}
                    step="0.01"
                    required
                    value={editingOffer.discountValue}
                    onChange={(e) =>
                      setEditingOffer({
                        ...editingOffer,
                        discountValue: Number(e.target.value) || 0,
                      })
                    }
                    className="w-full px-2.5 py-2 rounded-lg border border-[#E0DFDC] tabular-nums"
                  />
                </div>
              </div>
              <div>
                <label className="block font-semibold mb-1">Minimum Purchase Amount</label>
                <input
                  type="number"
                  min={0}
                  value={editingOffer.minPurchaseAmount}
                  onChange={(e) =>
                    setEditingOffer({
                      ...editingOffer,
                      minPurchaseAmount: Math.max(0, Number(e.target.value) || 0),
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[#E0DFDC] tabular-nums"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Max Discount Cap (Optional)</label>
                <input
                  type="number"
                  min={0}
                  value={editingOffer.maxDiscountAmount ?? ''}
                  onChange={(e) =>
                    setEditingOffer({
                      ...editingOffer,
                      maxDiscountAmount: e.target.value ? Math.max(0, Number(e.target.value)) : undefined,
                    })
                  }
                  placeholder="No cap"
                  className="w-full px-3 py-2 rounded-lg border border-[#E0DFDC] tabular-nums"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Usage Limit (Optional)</label>
                <input
                  type="number"
                  min={0}
                  value={editingOffer.usageLimit ?? ''}
                  onChange={(e) =>
                    setEditingOffer({
                      ...editingOffer,
                      usageLimit: e.target.value ? Math.max(1, Math.floor(Number(e.target.value))) : undefined,
                    })
                  }
                  placeholder="Unlimited"
                  className="w-full px-3 py-2 rounded-lg border border-[#E0DFDC] tabular-nums"
                />
              </div>
              <div className="flex items-end pb-2">
                <label className="inline-flex items-center gap-2 font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editingOffer.isActive}
                    onChange={(e) =>
                      setEditingOffer({ ...editingOffer, isActive: e.target.checked })
                    }
                  />
                  <span>Active Offer</span>
                </label>
              </div>
              <div>
                <label className="block font-semibold mb-1">Valid From *</label>
                <input
                  type="date"
                  required
                  value={editingOffer.validFrom}
                  onChange={(e) => setEditingOffer({ ...editingOffer, validFrom: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-[#E0DFDC]"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Valid To *</label>
                <input
                  type="date"
                  required
                  value={editingOffer.validTo}
                  onChange={(e) => setEditingOffer({ ...editingOffer, validTo: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-[#E0DFDC]"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block font-semibold">
                Applicable Products (leave unchecked to apply to all products)
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-28 overflow-y-auto p-2 rounded-lg border border-[#E0DFDC] bg-slate-50/50">
                {products
                  .filter((p) => !p.isDeleted)
                  .map((p) => {
                    const selected = editingOffer.applicableProductIds.includes(p.id);
                    return (
                      <label key={p.id} className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selected}
                          onChange={(e) => {
                            const next = e.target.checked
                              ? [...editingOffer.applicableProductIds, p.id]
                              : editingOffer.applicableProductIds.filter((id) => id !== p.id);
                            setEditingOffer({ ...editingOffer, applicableProductIds: next });
                          }}
                        />
                        <span className="truncate">{p.name}</span>
                      </label>
                    );
                  })}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-[#E0DFDC]">
              <button
                type="button"
                onClick={() => setEditingOffer(null)}
                className="px-4 py-2 rounded-lg border border-[#E0DFDC] font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyId !== null}
                className="px-5 py-2 rounded-lg bg-[#0A66C2] hover:bg-[#004182] text-white font-semibold cursor-pointer"
              >
                {busyId ? 'Saving...' : 'Save Offer'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: PURCHASE ACCESS ACTION CONFIRMATION */}
      {accessModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <form
            onSubmit={handleConfirmPurchaseAccess}
            className="bg-white rounded-2xl border border-[#E0DFDC] max-w-md w-full my-auto max-h-[90dvh] overflow-y-auto p-5 space-y-4 text-xs"
          >
            <h3 className="text-sm font-bold text-[#191919] capitalize">
              {accessModal.action} Access — {accessModal.purchase.userName}
            </h3>
            <p className="text-[#666666]">
              Product: <strong>{accessModal.purchase.productName}</strong> ({accessModal.purchase.orderId})
            </p>
            <div>
              <label className="block font-semibold mb-1">Audit Reason *</label>
              <input
                type="text"
                required
                value={accessReason}
                onChange={(e) => setAccessReason(e.target.value)}
                placeholder="Enter reason recorded in immutable audit log..."
                className="w-full px-3 py-2 rounded-lg border border-[#E0DFDC]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAccessModal(null)}
                className="px-3.5 py-2 rounded-lg border border-[#E0DFDC] font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyId !== null}
                className={`px-4 py-2 rounded-lg text-white font-semibold cursor-pointer ${
                  accessModal.action === 'grant' ? 'bg-[#057642]' : 'bg-red-600'
                }`}
              >
                Confirm {accessModal.action}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: MANUAL ADMIN ACCESS GRANT */}
      {showManualGrant && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <form
            onSubmit={handleManualGrantSubmit}
            className="bg-white rounded-2xl border border-[#E0DFDC] max-w-md w-full my-auto max-h-[90dvh] overflow-y-auto p-5 space-y-4 text-xs"
          >
            <h3 className="text-sm font-bold text-[#191919]">
              Grant Manual Paid Content Access
            </h3>
            <p className="text-[#666666]">
              Creates a verified administrator grant record for {adminUser?.email || 'Admin'} with full audit trail.
            </p>
            <div>
              <label className="block font-semibold mb-1">Student</label>
              <select
                value={grantUserId}
                onChange={(e) => setGrantUserId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#E0DFDC] bg-white"
              >
                {users.map((u) => (
                  <option key={u.uid} value={u.uid}>
                    {u.name} ({u.email})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Paid Product</label>
              <select
                value={grantProductId}
                onChange={(e) => setGrantProductId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#E0DFDC] bg-white"
              >
                {products
                  .filter((p) => !p.isDeleted)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({formatCurrency(p.sellingPrice, p.currency)})
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Recorded Amount Paid (0 for scholarship/comp)</label>
              <input
                type="number"
                min={0}
                value={grantAmountPaid}
                onChange={(e) => setGrantAmountPaid(Math.max(0, Number(e.target.value) || 0))}
                className="w-full px-3 py-2 rounded-lg border border-[#E0DFDC] tabular-nums"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Reason *</label>
              <input
                type="text"
                required
                value={grantReason}
                onChange={(e) => setGrantReason(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#E0DFDC]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowManualGrant(false)}
                className="px-3.5 py-2 rounded-lg border border-[#E0DFDC] font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyId !== null}
                className="px-4 py-2 rounded-lg bg-[#0A66C2] text-white font-semibold cursor-pointer"
              >
                {busyId === 'manual-grant' ? 'Granting...' : 'Grant Access'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: CONFIRM DELETE / DEACTIVATE */}
      {confirmDelete && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl border border-[#E0DFDC] max-w-sm w-full my-auto max-h-[90dvh] overflow-y-auto p-5 space-y-4 text-xs">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 text-red-600 shrink-0" />
              <div>
                <h3 className="text-sm font-bold text-[#191919]">
                  Confirm {confirmDelete.kind === 'product' ? 'Product Removal' : 'Offer Deletion'}
                </h3>
                <p className="text-[#666666] mt-1">
                  Are you sure you want to remove <strong>{confirmDelete.label}</strong>? Existing historical purchase snapshots will remain preserved.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="px-3.5 py-2 rounded-lg border border-[#E0DFDC] font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer"
              >
                Confirm Remove
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
