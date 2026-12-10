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
  Upload,
  FileText,
  BookOpen,
  HardDrive,
  RotateCcw,
  X,
} from 'lucide-react';
import {
  DigitalProductFormat,
  OfferCoupon,
  PaidProduct,
  ProductCatalogScope,
  ProductFaqItem,
  ProductStatus,
  PurchaseRecord,
  UserProfile,
} from '../types';
import { dataService } from '../services/dataService';
import {
  ProductFieldValidationErrors,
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
  validateOfferDraft,
  validateProductDraftFields,
} from '../utils/pricingUtils';
import {
  STORE_ASSET_LIMITS_BYTES,
  formatFileSizeBytes,
  validateClientStoreFile,
} from '../utils/storeUploadValidation';
import { StoreProductCover } from './StoreProductCover';
import { exportToCsv } from '../utils/adminUtils';
import { useAuth } from '../contexts/AuthContext';
import { AnimatedCounter, VIRINTERN_EASE } from './MotionPrimitives';

type MonetizationSection = 'analytics' | 'products' | 'offers' | 'purchases';
type AssetUploadKind = 'cover' | 'preview' | 'deliverable';

interface AssetUploadTracker {
  status: 'idle' | 'uploading' | 'ready' | 'failed';
  progress: number;
  error?: string;
  lastFile?: File;
}

const DEFAULT_UPLOAD_TRACKERS: Record<AssetUploadKind, AssetUploadTracker> = {
  cover: { status: 'idle', progress: 0 },
  preview: { status: 'idle', progress: 0 },
  deliverable: { status: 'idle', progress: 0 },
};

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
  { value: 'pdf', label: 'PDF Resource' },
  { value: 'notes', label: 'Notes & Cheat Sheets' },
  { value: 'template', label: 'Templates' },
  { value: 'guide', label: 'Interview / Study Guide' },
  { value: 'prep_kit', label: 'Preparation Kit' },
  { value: 'bundle', label: 'Digital Bundle' },
  { value: 'course_material', label: 'Course Material' },
  { value: 'other', label: 'Other Digital Resource' },
];

const emptyProductDraft = (
  nextOrder: number,
  scope: ProductCatalogScope = 'career_kit'
): PaidProduct => ({
  id: '',
  name: '',
  subtitle: '',
  description: '',
  fullDetails: '',
  category: scope === 'store' ? 'Interview Preparation' : 'Career Kit',
  catalogScope: scope,
  productType: scope === 'store' ? 'ebook' : 'bundle',
  status: scope === 'store' ? 'draft' : 'published',
  version: '1.0',
  uploadStatus: 'none',
  thumbnailUrl: '',
  originalPrice: scope === 'store' ? 699 : 999,
  sellingPrice: scope === 'store' ? 249 : 199,
  discountPercentage: scope === 'store' ? 64.38 : 80,
  discountAmount: scope === 'store' ? 450 : 800,
  features:
    scope === 'store'
      ? ['Lifetime Protected Digital Access', 'Downloadable Digital Edition']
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
  digitalFileSizeBytes: undefined,
  digitalFormat: scope === 'store' ? 'PDF • Digital Ebook' : '',
  pageCount: scope === 'store' ? 120 : undefined,
  accessDuration: 'Lifetime',
  currency: 'INR',
  isActive: scope !== 'store',
  isVisible: scope !== 'store',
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
  const { user: adminUser } = useAuth();
  const [section, setSection] = useState<MonetizationSection>('analytics');
  const [products, setProducts] = useState<PaidProduct[]>([]);
  const [offers, setOffers] = useState<OfferCoupon[]>([]);
  const [purchases, setPurchases] = useState<PurchaseRecord[]>([]);
  const [gatewayStatus, setGatewayStatus] = useState<{
    configured: boolean;
    env?: 'SANDBOX' | 'PRODUCTION';
    mode?: 'sandbox' | 'production';
  }>({
    configured: false,
    env: 'SANDBOX',
    mode: 'sandbox',
  });

  const [storageStatus, setStorageStatus] = useState<{
    provider: string;
    configured: boolean;
    persistent: boolean;
    directUploadSupported: boolean;
    isServerless: boolean;
    maxUploadBytes: number;
    bucketName?: string;
    summary: string;
    warning?: string;
    missingVars: string[];
  } | null>(null);

  const [toast, setToast] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Product filters & editor
  const [productSearch, setProductSearch] = useState('');
  const [productCategoryFilter, setProductCategoryFilter] = useState('All');
  const [productScopeFilter, setProductScopeFilter] = useState<'all' | 'store' | 'career_kit'>('all');
  const [productStatusFilter, setProductStatusFilter] = useState<'all' | ProductStatus>('all');
  const [editingProduct, setEditingProduct] = useState<PaidProduct | null>(null);
  const [previewProduct, setPreviewProduct] = useState<PaidProduct | null>(null);
  const [productFieldErrors, setProductFieldErrors] = useState<ProductFieldValidationErrors>({});
  const [isNewProduct, setIsNewProduct] = useState(false);
  const [originalPriceOptionalBlank, setOriginalPriceOptionalBlank] = useState(false);
  const [newFeatureText, setNewFeatureText] = useState('');
  const [newLearnText, setNewLearnText] = useState('');
  const [newChapterText, setNewChapterText] = useState('');
  const [newAudienceText, setNewAudienceText] = useState('');
  const [newFaqQuestion, setNewFaqQuestion] = useState('');
  const [newFaqAnswer, setNewFaqAnswer] = useState('');
  const [uploadStates, setUploadStates] = useState<Record<AssetUploadKind, AssetUploadTracker>>(DEFAULT_UPLOAD_TRACKERS);
  const uploadControllersRef = useRef<Partial<Record<AssetUploadKind, AbortController>>>({});
  const [fixedDiscountInput, setFixedDiscountInput] = useState<number>(0);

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
    dataService.getStoreStorageStatus().then(setStorageStatus).catch(() => {});

    return () => {
      unsubProd();
      unsubOffers();
      unsubPurchases();
    };
  }, []);

  const showNotice = (type: 'success' | 'error', text: string) => {
    setToast({ type, text });
    setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 6000);
  };

  const analytics = useMemo(
    () => computeMonetizationAnalytics(products, offers, purchases),
    [products, offers, purchases]
  );

  const purchaseCountByProductId = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of purchases) {
      if (p.status === 'successful') {
        counts.set(p.productId, (counts.get(p.productId) || 0) + 1);
      }
    }
    return counts;
  }, [purchases]);

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    return products
      .filter((p) => !p.isDeleted)
      .filter((p) => {
        if (productScopeFilter === 'store') return isStoreProduct(p);
        if (productScopeFilter === 'career_kit') return !isStoreProduct(p);
        return true;
      })
      .filter((p) =>
        productStatusFilter === 'all' ? true : deriveProductStatus(p) === productStatusFilter
      )
      .filter((p) => (productCategoryFilter === 'All' ? true : p.category === productCategoryFilter))
      .filter(
        (p) =>
          !q ||
          p.name.toLowerCase().includes(q) ||
          p.id.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q) ||
          (p.digitalFileName || '').toLowerCase().includes(q)
      )
      .sort((a, b) => (a.displayOrder ?? 999) - (b.displayOrder ?? 999));
  }, [products, productSearch, productCategoryFilter, productScopeFilter, productStatusFilter]);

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

  const resetEditorSubInputs = () => {
    setNewFeatureText('');
    setNewLearnText('');
    setNewChapterText('');
    setNewAudienceText('');
    setNewFaqQuestion('');
    setNewFaqAnswer('');
    setProductFieldErrors({});
  };

  const abortActiveUploads = () => {
    Object.values(uploadControllersRef.current).forEach((ctrl) => {
      try {
        ctrl?.abort();
      } catch {}
    });
    uploadControllersRef.current = {};
    setUploadStates(DEFAULT_UPLOAD_TRACKERS);
  };

  const openNewProduct = (scope: ProductCatalogScope = 'career_kit') => {
    abortActiveUploads();
    const draft = emptyProductDraft(products.length + 1, scope);
    setFixedDiscountInput(Math.max(0, draft.originalPrice - draft.sellingPrice));
    setOriginalPriceOptionalBlank(false);
    setIsNewProduct(true);
    setEditingProduct(draft);
    resetEditorSubInputs();
  };

  const openEditProduct = (prod: PaidProduct) => {
    abortActiveUploads();
    const derived = deriveProductStatus(prod);
    setIsNewProduct(false);
    setOriginalPriceOptionalBlank(prod.originalPrice === prod.sellingPrice);
    setEditingProduct({
      ...prod,
      status: derived,
      version: prod.version || '1.0',
      uploadStatus: prod.digitalFileId ? prod.uploadStatus || 'ready' : prod.uploadStatus || 'none',
      catalogScope: prod.catalogScope || (isStoreProduct(prod) ? 'store' : 'career_kit'),
      features: [...(prod.features || [])],
      whatYouWillLearn: [...(prod.whatYouWillLearn || [])],
      chapters: [...(prod.chapters || [])],
      whoShouldBuy: [...(prod.whoShouldBuy || [])],
      faq: [...(prod.faq || [])],
    });
    setUploadStates({
      cover: { status: prod.thumbnailUrl ? 'ready' : 'idle', progress: prod.thumbnailUrl ? 100 : 0 },
      preview: { status: prod.previewFileUrl ? 'ready' : 'idle', progress: prod.previewFileUrl ? 100 : 0 },
      deliverable: {
        status: prod.digitalFileId ? (prod.uploadStatus === 'failed' ? 'failed' : 'ready') : 'idle',
        progress: prod.digitalFileId ? 100 : 0,
      },
    });
    setFixedDiscountInput(Math.max(0, prod.originalPrice - prod.sellingPrice));
    resetEditorSubInputs();
  };

  const handleUploadStoreAsset = async (
    file: File | undefined,
    kind: AssetUploadKind
  ) => {
    if (!file || !editingProduct) return;

    // Prevent duplicate concurrent uploads for the same kind
    if (uploadStates[kind].status === 'uploading') {
      showNotice('error', `A ${kind} upload is already in progress. Wait or cancel before starting another.`);
      return;
    }

    const precheck = validateClientStoreFile(file, kind);
    if (precheck.ok === false) {
      setUploadStates((prev) => ({
        ...prev,
        [kind]: { status: 'failed', progress: 0, error: precheck.error, lastFile: file },
      }));
      if (kind === 'deliverable') {
        setEditingProduct((prev) =>
          prev ? { ...prev, uploadStatus: 'failed', uploadErrorMessage: precheck.error } : prev
        );
      }
      showNotice('error', precheck.error);
      return;
    }

    const controller = new AbortController();
    uploadControllersRef.current[kind] = controller;

    setUploadStates((prev) => ({
      ...prev,
      [kind]: { status: 'uploading', progress: 3, lastFile: file },
    }));
    if (kind === 'deliverable') {
      setEditingProduct((prev) =>
        prev ? { ...prev, uploadStatus: 'uploading', uploadErrorMessage: undefined } : prev
      );
      setProductFieldErrors((prev) => ({ ...prev, digitalFileId: undefined }));
    }

    try {
      const res = await dataService.uploadStoreAsset({
        kind,
        file,
        productId: editingProduct.id || undefined,
        signal: controller.signal,
        onProgress: (pct) => {
          setUploadStates((prev) => ({
            ...prev,
            [kind]: { ...prev[kind], status: 'uploading', progress: pct },
          }));
        },
      });

      setUploadStates((prev) => ({
        ...prev,
        [kind]: { status: 'ready', progress: 100, lastFile: file },
      }));

      setEditingProduct((prev) => {
        if (!prev) return prev;
        if (kind === 'cover' && res.publicUrl) {
          return { ...prev, thumbnailUrl: res.publicUrl };
        }
        if (kind === 'preview' && res.publicUrl) {
          return {
            ...prev,
            previewFileUrl: res.publicUrl,
            previewFileName: res.fileName,
          };
        }
        if (kind === 'deliverable') {
          return {
            ...prev,
            digitalFileId: res.assetId,
            digitalFileName: res.fileName,
            digitalFileSizeBytes: res.sizeBytes,
            digitalFileSha256: res.sha256,
            storageProvider: res.storageProvider,
            uploadStatus: 'ready',
            uploadErrorMessage: undefined,
          };
        }
        return prev;
      });

      showNotice(
        'success',
        kind === 'deliverable'
          ? `Verified protected deliverable "${res.fileName}" (${formatFileSizeBytes(res.sizeBytes)}) in ${res.storageProvider || 'storage'}.`
          : `Uploaded & verified ${kind} "${res.fileName}" (${formatFileSizeBytes(res.sizeBytes)}).`
      );
    } catch (err: any) {
      const isCancelled = err?.name === 'AbortError';
      const errMsg = isCancelled
        ? 'Upload cancelled.'
        : err?.message || `Failed to upload ${kind} file.`;
      setUploadStates((prev) => ({
        ...prev,
        [kind]: {
          status: isCancelled ? 'idle' : 'failed',
          progress: 0,
          error: isCancelled ? undefined : errMsg,
          lastFile: file,
        },
      }));
      if (kind === 'deliverable' && !isCancelled) {
        setEditingProduct((prev) =>
          prev ? { ...prev, uploadStatus: 'failed', uploadErrorMessage: errMsg } : prev
        );
      }
      showNotice('error', errMsg);
    } finally {
      delete uploadControllersRef.current[kind];
    }
  };

  const handleCancelUpload = (kind: AssetUploadKind) => {
    const ctrl = uploadControllersRef.current[kind];
    if (ctrl) {
      ctrl.abort();
    }
  };

  const handleClearUploadedAsset = (kind: AssetUploadKind) => {
    if (!editingProduct) return;
    if (kind === 'cover') {
      setEditingProduct({ ...editingProduct, thumbnailUrl: '' });
    } else if (kind === 'preview') {
      setEditingProduct({ ...editingProduct, previewFileUrl: '', previewFileName: '' });
    } else {
      setEditingProduct({
        ...editingProduct,
        digitalFileId: '',
        digitalFileName: '',
        digitalFileSizeBytes: undefined,
        digitalFileSha256: undefined,
        uploadStatus: 'none',
        uploadErrorMessage: undefined,
      });
    }
    setUploadStates((prev) => ({ ...prev, [kind]: { status: 'idle', progress: 0 } }));
  };

  const saveProductWithStatus = async (overrideStatus?: ProductStatus) => {
    if (!editingProduct) return;
    const targetStatus = overrideStatus || deriveProductStatus(editingProduct);
    const statusFlags = applyProductStatusFlags(targetStatus);
    const sell = Math.max(0, Number(editingProduct.sellingPrice) || 0);
    const orig = originalPriceOptionalBlank
      ? sell
      : Math.max(0, Number(editingProduct.originalPrice) || sell);

    const finalId =
      editingProduct.id.trim() ||
      editingProduct.name
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') ||
      `prod-${Date.now()}`;

    const candidate: PaidProduct = {
      ...editingProduct,
      id: finalId,
      status: statusFlags.status,
      isActive: statusFlags.isActive,
      isVisible: statusFlags.isVisible,
      version: (editingProduct.version || '1.0').trim(),
      originalPrice: orig,
      sellingPrice: sell,
      discountPercentage: computeDiscountPercentage(orig, sell),
      discountAmount: Math.max(0, orig - sell),
    };

    const errors = validateProductDraftFields(candidate);
    setProductFieldErrors(errors);
    const firstErr = Object.values(errors).find(Boolean);
    if (firstErr) {
      showNotice('error', firstErr);
      return;
    }

    setBusyId(candidate.id);
    try {
      await dataService.savePaidProduct(candidate);
      const label =
        targetStatus === 'draft'
          ? 'Saved draft'
          : targetStatus === 'published'
          ? 'Published'
          : 'Saved unpublished';
      showNotice(
        'success',
        `${label} "${candidate.name}" (${formatCurrency(candidate.sellingPrice, candidate.currency)}).`
      );
      setEditingProduct(null);
      setProductFieldErrors({});
    } catch (err: any) {
      showNotice('error', err?.message || 'Failed to save paid product.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveProductWithStatus();
  };

  const handleQuickAdjustPrice = async (prod: PaidProduct, delta: number) => {
    const nextPrice = Math.min(prod.originalPrice, Math.max(0, prod.sellingPrice + delta));
    setBusyId(prod.id);
    try {
      await dataService.savePaidProduct({
        ...prod,
        sellingPrice: nextPrice,
        discountPercentage: computeDiscountPercentage(prod.originalPrice, nextPrice),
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
      });
      showNotice('success', `Updated pricing for "${quickPriceTarget.name}".`);
      setQuickPriceTarget(null);
    } catch (err: any) {
      showNotice('error', err?.message || 'Price update failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSetProductStatus = async (prod: PaidProduct, nextStatus: ProductStatus) => {
    const statusFlags = applyProductStatusFlags(nextStatus);
    const nextCandidate: PaidProduct = {
      ...prod,
      ...statusFlags,
    };
    const errors = validateProductDraftFields(nextCandidate);
    const firstErr = Object.values(errors).find(Boolean);
    if (firstErr) {
      showNotice('error', firstErr);
      return;
    }
    setBusyId(prod.id);
    try {
      await dataService.savePaidProduct(nextCandidate);
      showNotice(
        'success',
        `"${prod.name}" status changed to ${nextStatus.toUpperCase()}.`
      );
    } catch (err: any) {
      showNotice('error', err?.message || 'Could not update product status.');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleProductField = async (
    prod: PaidProduct,
    field:
      | 'isFeatured'
      | 'isBestSeller'
      | 'isNewArrival'
      | 'isPopular'
      | 'isRecommended'
  ) => {
    setBusyId(prod.id);
    try {
      await dataService.savePaidProduct({
        ...prod,
        [field]: !prod[field],
      });
    } catch (err: any) {
      showNotice('error', err?.message || 'Could not update product flag.');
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

          <div className="mt-3 pt-3 border-t border-slate-200 px-3 pb-1 space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-600 font-medium">Payment Gateway</span>
              <span
                className={`font-bold ${
                  gatewayStatus.configured ? 'text-[#057642]' : 'text-amber-700'
                }`}
              >
                {gatewayStatus.configured
                  ? `Cashfree (${gatewayStatus.env || 'SANDBOX'})`
                  : 'Keys Required'}
              </span>
            </div>
            {!gatewayStatus.configured && (
              <p className="text-[11px] text-slate-500 leading-snug">
                Set <code className="font-mono text-[10px]">CASHFREE_APP_ID</code>,{' '}
                <code className="font-mono text-[10px]">CASHFREE_SECRET_KEY</code> &{' '}
                <code className="font-mono text-[10px]">CASHFREE_ENV</code> in environment variables for online checkout. Admin manual grants work anytime.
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
                    Manage Store ebooks/guides, cover & private deliverable uploads, pricing, discounts, visibility, and curation flags in real time
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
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

              {/* Storage Infrastructure Status Banner */}
              {storageStatus && (
                <div
                  className={`rounded-xl border p-3.5 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                    storageStatus.configured && storageStatus.persistent
                      ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                      : 'bg-amber-50 border-amber-300 text-amber-900'
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <HardDrive className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold">File Storage: {storageStatus.summary}</p>
                      {storageStatus.warning ? (
                        <p className="text-[11px] mt-0.5">{storageStatus.warning}</p>
                      ) : (
                        <p className="text-[11px] opacity-85 mt-0.5">
                          Max sizes: {formatFileSizeBytes(STORE_ASSET_LIMITS_BYTES.cover)} cover ·{' '}
                          {formatFileSizeBytes(STORE_ASSET_LIMITS_BYTES.preview)} preview ·{' '}
                          {formatFileSizeBytes(STORE_ASSET_LIMITS_BYTES.deliverable)} product file. Post-upload verification enabled.
                        </p>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => dataService.getStoreStorageStatus().then(setStorageStatus).catch(() => {})}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/80 border border-current/20 text-[11px] font-semibold cursor-pointer self-start"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Recheck
                  </button>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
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
                  <span className="text-slate-300 mx-1">|</span>
                  {(
                    [
                      ['all', 'All Statuses'],
                      ['published', 'Published'],
                      ['draft', 'Drafts'],
                      ['unpublished', 'Unpublished'],
                    ] as const
                  ).map(([stKey, label]) => (
                    <button
                      key={stKey}
                      type="button"
                      onClick={() => setProductStatusFilter(stKey)}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer ${
                        productStatusFilter === stKey
                          ? 'bg-[#0A66C2] text-white'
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
                      placeholder="Search by title, ID, category, or file..."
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
                    const statusVal = deriveProductStatus(prod);
                    const soldCount = purchaseCountByProductId.get(prod.id) || 0;
                    const uploadBadge = prod.digitalFileId
                      ? prod.uploadStatus === 'failed'
                        ? { text: 'File Verification Failed', cls: 'bg-red-50 text-red-700' }
                        : {
                            text: `File Ready: ${prod.digitalFileName || 'Verified'}${
                              prod.digitalFileSizeBytes
                                ? ` (${formatFileSizeBytes(prod.digitalFileSizeBytes)})`
                                : ''
                            }`,
                            cls: 'bg-emerald-50 text-emerald-700',
                          }
                      : inStore
                      ? { text: 'No File Attached (Draft Only)', cls: 'bg-amber-50 text-amber-800' }
                      : null;

                    return (
                      <div
                        key={prod.id}
                        className="rounded-xl border border-[#E0DFDC] p-4 space-y-3 bg-white"
                      >
                        <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                          <div className="flex items-start gap-3">
                            {prod.thumbnailUrl ? (
                              <img
                                src={prod.thumbnailUrl}
                                alt={prod.name}
                                className="w-14 h-14 rounded-lg object-cover border border-[#E0DFDC] shrink-0"
                              />
                            ) : (
                              <div className="w-14 h-14 rounded-lg bg-[#EEF3F8] border border-[#E0DFDC] flex items-center justify-center text-[#0A66C2] font-bold text-sm shrink-0">
                                {prod.name.slice(0, 2).toUpperCase()}
                              </div>
                            )}
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-[11px] font-mono text-[#666666] tabular-nums">
                                  #{prod.displayOrder}
                                </span>
                                <h3 className="text-sm font-bold text-[#191919]">{prod.name}</h3>
                                <span
                                  className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded ${
                                    statusVal === 'published'
                                      ? 'bg-emerald-100 text-[#057642]'
                                      : statusVal === 'draft'
                                      ? 'bg-amber-100 text-amber-800'
                                      : 'bg-slate-200 text-slate-700'
                                  }`}
                                >
                                  {statusVal}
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
                                {prod.version && (
                                  <span className="text-[10px] font-mono font-semibold text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded">
                                    v{prod.version}
                                  </span>
                                )}
                                {prod.badgeLabel && (
                                  <span className="text-[11px] font-semibold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded">
                                    {prod.badgeLabel}
                                  </span>
                                )}
                                {uploadBadge && (
                                  <span className={`text-[10px] font-semibold px-2 py-0.5 rounded ${uploadBadge.cls}`}>
                                    {uploadBadge.text}
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-[#666666] mt-0.5">{prod.description}</p>
                              <div className="flex flex-wrap items-center gap-3 mt-1.5 text-[11px] text-[#666666]">
                                <span>ID: <code className="font-mono">{prod.id}</code></span>
                                <span className="font-semibold text-[#191919] tabular-nums">
                                  Purchases: {soldCount}
                                </span>
                                <span>Access: {prod.accessDuration}</span>
                                <span>{prod.features?.length || 0} benefits</span>
                                {prod.createdAt && (
                                  <span>Created: {new Date(prod.createdAt).toLocaleDateString()}</span>
                                )}
                                {prod.updatedAt && (
                                  <span>Updated: {new Date(prod.updatedAt).toLocaleDateString()}</span>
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
                            {statusVal !== 'published' ? (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleSetProductStatus(prod, 'published')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-semibold bg-[#057642] hover:bg-emerald-800 text-white cursor-pointer"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                Publish
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleSetProductStatus(prod, 'unpublished')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-semibold bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 cursor-pointer"
                              >
                                <EyeOff className="w-3.5 h-3.5" />
                                Unpublish
                              </button>
                            )}
                            {statusVal !== 'draft' && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleSetProductStatus(prod, 'draft')}
                                className="px-2.5 py-1 rounded-md font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                              >
                                Move to Draft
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
                            {!liveAvailable && statusVal === 'published' && (
                              <span className="text-[11px] font-semibold text-amber-700">
                                Offer window outside current date
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setPreviewProduct(prod)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#E0DFDC] font-semibold text-[#0A66C2] hover:bg-[#EEF3F8] cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              Preview
                            </button>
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
                              Edit / Replace File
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
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveProduct}
            className="bg-white rounded-2xl border border-[#E0DFDC] max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-4"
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
                <label className="block font-semibold text-[#191919] mb-1">Product ID (Unique)</label>
                <input
                  type="text"
                  disabled={!isNewProduct}
                  value={editingProduct.id}
                  onChange={(e) => setEditingProduct({ ...editingProduct, id: e.target.value })}
                  placeholder="auto-generated-from-name"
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
                  value={editingProduct.name}
                  onChange={(e) => {
                    setEditingProduct({ ...editingProduct, name: e.target.value });
                    setProductFieldErrors((prev) => ({ ...prev, name: undefined }));
                  }}
                  placeholder="e.g., System Design Interview Mastery Playbook"
                  className={`w-full px-3 py-2 rounded-lg border ${
                    productFieldErrors.name ? 'border-red-500 bg-red-50/40' : 'border-[#E0DFDC]'
                  }`}
                />
                {productFieldErrors.name && (
                  <p className="text-[11px] font-semibold text-red-600 mt-1">{productFieldErrors.name}</p>
                )}
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold text-[#191919] mb-1">Subtitle (Shown on Store & PDP)</label>
                <input
                  type="text"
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
                  value={editingProduct.description}
                  onChange={(e) => {
                    setEditingProduct({ ...editingProduct, description: e.target.value });
                    setProductFieldErrors((prev) => ({ ...prev, description: undefined }));
                  }}
                  className={`w-full px-3 py-2 rounded-lg border ${
                    productFieldErrors.description ? 'border-red-500 bg-red-50/40' : 'border-[#E0DFDC]'
                  }`}
                />
                {productFieldErrors.description && (
                  <p className="text-[11px] font-semibold text-red-600 mt-1">{productFieldErrors.description}</p>
                )}
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold text-[#191919] mb-1">Full Description & Overview</label>
                <textarea
                  rows={3}
                  value={editingProduct.fullDetails}
                  onChange={(e) =>
                    setEditingProduct({ ...editingProduct, fullDetails: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[#E0DFDC]"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#191919] mb-1">Product Status</label>
                <select
                  value={deriveProductStatus(editingProduct)}
                  onChange={(e) => {
                    const nextStatus = e.target.value as ProductStatus;
                    const flags = applyProductStatusFlags(nextStatus);
                    setEditingProduct({ ...editingProduct, ...flags });
                    setProductFieldErrors((prev) => ({ ...prev, digitalFileId: undefined }));
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-[#E0DFDC] bg-white font-semibold"
                >
                  <option value="draft">Draft (Hidden, incomplete uploads allowed)</option>
                  <option value="published">Published (Live for students — verified file required)</option>
                  <option value="unpublished">Unpublished (Hidden from catalog, buyers keep access)</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-[#191919] mb-1">Product Version</label>
                <input
                  type="text"
                  value={editingProduct.version || '1.0'}
                  onChange={(e) => {
                    setEditingProduct({ ...editingProduct, version: e.target.value });
                    setProductFieldErrors((prev) => ({ ...prev, version: undefined }));
                  }}
                  placeholder="1.0"
                  className={`w-full px-3 py-2 rounded-lg border font-mono ${
                    productFieldErrors.version ? 'border-red-500 bg-red-50/40' : 'border-[#E0DFDC]'
                  }`}
                />
                {productFieldErrors.version && (
                  <p className="text-[11px] font-semibold text-red-600 mt-1">{productFieldErrors.version}</p>
                )}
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

            {/* Store Media & Protected Digital File Uploads (XHR Progress + Verification) */}
            <div className="rounded-xl border border-[#E0DFDC] bg-slate-50/70 p-4 space-y-3.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-bold text-[#191919]">
                  Cover Art, Preview Sample & Protected Digital Deliverable
                </p>
                {editingProduct.storageProvider && (
                  <span className="text-[11px] font-mono text-slate-600">
                    Storage: {editingProduct.storageProvider}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* COVER UPLOAD */}
                <div className="space-y-1.5 rounded-lg border border-slate-200 bg-white p-3">
                  <label className="block font-semibold text-[#191919]">
                    Thumbnail / Cover Image (PNG/JPG/WEBP, max {formatFileSizeBytes(STORE_ASSET_LIMITS_BYTES.cover)})
                  </label>
                  <input
                    type="text"
                    value={editingProduct.thumbnailUrl || ''}
                    onChange={(e) =>
                      setEditingProduct({ ...editingProduct, thumbnailUrl: e.target.value })
                    }
                    placeholder="/api/store/assets/public/... or https://..."
                    className="w-full px-3 py-1.5 rounded-lg border border-[#E0DFDC] bg-white"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <label
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E0DFDC] bg-slate-50 hover:bg-slate-100 font-semibold ${
                        uploadStates.cover.status === 'uploading' ? 'opacity-50 pointer-events-none' : 'cursor-pointer'
                      }`}
                    >
                      <Upload className="w-3.5 h-3.5 text-[#0A66C2]" />
                      <span>
                        {uploadStates.cover.status === 'uploading'
                          ? `Uploading ${uploadStates.cover.progress}%...`
                          : editingProduct.thumbnailUrl
                          ? 'Replace Cover'
                          : 'Upload Cover Image'}
                      </span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="hidden"
                        disabled={uploadStates.cover.status === 'uploading'}
                        onChange={(e) => {
                          handleUploadStoreAsset(e.target.files?.[0], 'cover');
                          e.currentTarget.value = '';
                        }}
                      />
                    </label>
                    {uploadStates.cover.status === 'uploading' && (
                      <button
                        type="button"
                        onClick={() => handleCancelUpload('cover')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 text-red-700 font-semibold cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                        Cancel
                      </button>
                    )}
                    {editingProduct.thumbnailUrl && uploadStates.cover.status !== 'uploading' && (
                      <button
                        type="button"
                        onClick={() => handleClearUploadedAsset('cover')}
                        className="text-[11px] font-semibold text-red-600 hover:underline cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  {uploadStates.cover.status === 'uploading' && (
                    <div className="w-full h-1.5 rounded-full bg-slate-200 overflow-hidden">
                      <div
                        className="h-full bg-[#0A66C2] transition-all duration-150"
                        style={{ width: `${uploadStates.cover.progress}%` }}
                      />
                    </div>
                  )}
                  {uploadStates.cover.status === 'failed' && uploadStates.cover.error && (
                    <div className="p-2 rounded bg-red-50 border border-red-200 text-[11px] text-red-700 flex items-center justify-between gap-2">
                      <span>{uploadStates.cover.error}</span>
                      {uploadStates.cover.lastFile && (
                        <button
                          type="button"
                          onClick={() => handleUploadStoreAsset(uploadStates.cover.lastFile, 'cover')}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-600 text-white font-semibold shrink-0 cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Retry
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* PROTECTED DELIVERABLE UPLOAD */}
                <div
                  className={`space-y-1.5 rounded-lg border p-3 bg-white ${
                    productFieldErrors.digitalFileId || uploadStates.deliverable.status === 'failed'
                      ? 'border-red-400'
                      : 'border-slate-200'
                  }`}
                >
                  <label className="block font-semibold text-[#191919]">
                    Product Deliverable File * (Authenticated Download Only, max{' '}
                    {formatFileSizeBytes(STORE_ASSET_LIMITS_BYTES.deliverable)})
                  </label>
                  <div className="px-3 py-1.5 rounded-lg border border-[#E0DFDC] bg-slate-50 text-[11px] text-slate-700 flex items-center justify-between gap-2">
                    <span className="truncate font-medium">
                      {editingProduct.digitalFileName
                        ? `${editingProduct.digitalFileName} (${formatFileSizeBytes(editingProduct.digitalFileSizeBytes)})`
                        : 'No deliverable uploaded yet'}
                    </span>
                    {editingProduct.digitalFileId && editingProduct.uploadStatus === 'ready' && (
                      <span className="text-[10px] font-bold uppercase text-emerald-700 shrink-0">
                        Verified
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <label
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-semibold ${
                        uploadStates.deliverable.status === 'uploading'
                          ? 'opacity-50 pointer-events-none'
                          : 'cursor-pointer'
                      }`}
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>
                        {uploadStates.deliverable.status === 'uploading'
                          ? `Uploading ${uploadStates.deliverable.progress}%...`
                          : editingProduct.digitalFileId
                          ? 'Replace Product File'
                          : 'Upload PDF / EPUB / ZIP / Notes'}
                      </span>
                      <input
                        type="file"
                        accept=".pdf,.zip,.epub,.docx,.pptx,.xlsx,.csv,.md,.txt,.png,.jpg,.jpeg,.webp"
                        className="hidden"
                        disabled={uploadStates.deliverable.status === 'uploading'}
                        onChange={(e) => {
                          handleUploadStoreAsset(e.target.files?.[0], 'deliverable');
                          e.currentTarget.value = '';
                        }}
                      />
                    </label>
                    {uploadStates.deliverable.status === 'uploading' && (
                      <button
                        type="button"
                        onClick={() => handleCancelUpload('deliverable')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 text-red-700 font-semibold cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                        Cancel
                      </button>
                    )}
                    {editingProduct.digitalFileId && uploadStates.deliverable.status !== 'uploading' && (
                      <button
                        type="button"
                        onClick={() => handleClearUploadedAsset('deliverable')}
                        className="text-[11px] font-semibold text-red-600 hover:underline cursor-pointer"
                      >
                        Remove File
                      </button>
                    )}
                  </div>

                  {uploadStates.deliverable.status === 'uploading' && (
                    <div className="space-y-1">
                      <div className="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
                        <div
                          className="h-full bg-emerald-600 transition-all duration-150"
                          style={{ width: `${uploadStates.deliverable.progress}%` }}
                        />
                      </div>
                      <p className="text-[10px] text-slate-600 tabular-nums">
                        {uploadStates.deliverable.progress >= 95
                          ? 'Verifying uploaded file integrity on storage server...'
                          : `Uploading encrypted asset (${uploadStates.deliverable.progress}%)`}
                      </p>
                    </div>
                  )}

                  {(uploadStates.deliverable.error || productFieldErrors.digitalFileId) && (
                    <div className="p-2 rounded bg-red-50 border border-red-200 text-[11px] text-red-700 flex items-center justify-between gap-2">
                      <span>{uploadStates.deliverable.error || productFieldErrors.digitalFileId}</span>
                      {uploadStates.deliverable.lastFile && (
                        <button
                          type="button"
                          onClick={() =>
                            handleUploadStoreAsset(uploadStates.deliverable.lastFile, 'deliverable')
                          }
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-600 text-white font-semibold shrink-0 cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Retry
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                {/* PREVIEW FILE UPLOAD */}
                <div className="space-y-1.5 rounded-lg border border-slate-200 bg-white p-3">
                  <label className="block font-semibold text-[#191919]">
                    Free Preview File (Optional, max {formatFileSizeBytes(STORE_ASSET_LIMITS_BYTES.preview)})
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <label
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E0DFDC] bg-slate-50 hover:bg-slate-100 font-semibold ${
                        uploadStates.preview.status === 'uploading'
                          ? 'opacity-50 pointer-events-none'
                          : 'cursor-pointer'
                      }`}
                    >
                      <FileText className="w-3.5 h-3.5 text-indigo-600" />
                      <span>
                        {uploadStates.preview.status === 'uploading'
                          ? `Uploading ${uploadStates.preview.progress}%...`
                          : editingProduct.previewFileName
                          ? 'Replace Sample'
                          : 'Upload Sample File'}
                      </span>
                      <input
                        type="file"
                        accept=".pdf,.txt,.md,image/png,image/jpeg,image/webp"
                        className="hidden"
                        disabled={uploadStates.preview.status === 'uploading'}
                        onChange={(e) => {
                          handleUploadStoreAsset(e.target.files?.[0], 'preview');
                          e.currentTarget.value = '';
                        }}
                      />
                    </label>
                    {editingProduct.previewFileName && (
                      <span className="text-[11px] text-indigo-700 font-semibold truncate">
                        {editingProduct.previewFileName}
                      </span>
                    )}
                    {editingProduct.previewFileUrl && (
                      <button
                        type="button"
                        onClick={() => handleClearUploadedAsset('preview')}
                        className="text-[11px] font-semibold text-red-600 hover:underline cursor-pointer"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                  {uploadStates.preview.status === 'uploading' && (
                    <div className="w-full h-1.5 rounded-full bg-slate-200 overflow-hidden">
                      <div
                        className="h-full bg-indigo-600 transition-all duration-150"
                        style={{ width: `${uploadStates.preview.progress}%` }}
                      />
                    </div>
                  )}
                  {uploadStates.preview.status === 'failed' && uploadStates.preview.error && (
                    <p className="text-[11px] text-red-600 font-semibold">{uploadStates.preview.error}</p>
                  )}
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
            </div>

            {/* Dynamic Pricing Block (Optional Original Price) */}
            <div className="rounded-xl border border-[#E0DFDC] bg-slate-50/70 p-4 space-y-2 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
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
                  <label className="block font-semibold text-[#191919] mb-1">
                    Original Price <span className="text-slate-400 font-normal">(Optional)</span>
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    placeholder={String(editingProduct.sellingPrice)}
                    value={originalPriceOptionalBlank ? '' : editingProduct.originalPrice}
                    onChange={(e) => {
                      const raw = e.target.value;
                      if (raw.trim() === '') {
                        setOriginalPriceOptionalBlank(true);
                        const sell = editingProduct.sellingPrice;
                        setFixedDiscountInput(0);
                        setEditingProduct({
                          ...editingProduct,
                          originalPrice: sell,
                          discountPercentage: 0,
                        });
                        return;
                      }
                      setOriginalPriceOptionalBlank(false);
                      const orig = Math.max(0, Number(raw) || 0);
                      const sell = Math.min(orig, editingProduct.sellingPrice);
                      setFixedDiscountInput(Math.max(0, orig - sell));
                      setEditingProduct({
                        ...editingProduct,
                        originalPrice: orig,
                        sellingPrice: sell,
                        discountPercentage: computeDiscountPercentage(orig, sell),
                      });
                      setProductFieldErrors((prev) => ({ ...prev, originalPrice: undefined, sellingPrice: undefined }));
                    }}
                    className="w-full px-2.5 py-2 rounded-lg border border-[#E0DFDC] bg-white tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#191919] mb-1">Selling Price *</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    required
                    value={editingProduct.sellingPrice}
                    onChange={(e) => {
                      const sell = Math.max(0, Number(e.target.value) || 0);
                      const nextOrig = originalPriceOptionalBlank
                        ? sell
                        : Math.max(sell, editingProduct.originalPrice);
                      setFixedDiscountInput(Math.max(0, nextOrig - sell));
                      setEditingProduct({
                        ...editingProduct,
                        originalPrice: nextOrig,
                        sellingPrice: sell,
                        discountPercentage: computeDiscountPercentage(nextOrig, sell),
                      });
                      setProductFieldErrors((prev) => ({ ...prev, sellingPrice: undefined }));
                    }}
                    className={`w-full px-2.5 py-2 rounded-lg border bg-white tabular-nums ${
                      productFieldErrors.sellingPrice ? 'border-red-500' : 'border-[#E0DFDC]'
                    }`}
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
              {(productFieldErrors.originalPrice || productFieldErrors.sellingPrice) && (
                <p className="text-[11px] font-semibold text-red-600">
                  {productFieldErrors.originalPrice || productFieldErrors.sellingPrice}
                </p>
              )}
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
                  value={editingProduct.badgeLabel || ''}
                  onChange={(e) =>
                    setEditingProduct({ ...editingProduct, badgeLabel: e.target.value })
                  }
                  placeholder="Limited Offer"
                  className="w-full px-2.5 py-2 rounded-lg border border-[#E0DFDC]"
                />
              </div>
            </div>
            {productFieldErrors.offerDates && (
              <p className="text-[11px] font-semibold text-red-600">{productFieldErrors.offerDates}</p>
            )}

            <div className="flex flex-wrap gap-4 text-xs">
              {(
                [
                  ['isFeatured', 'Featured'],
                  ['isBestSeller', 'Best Seller'],
                  ['isNewArrival', 'New Arrival'],
                  ['isPopular', 'Popular'],
                  ['isRecommended', 'Recommended'],
                  ['limitedTimeOffer', 'Limited-Time Offer'],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="inline-flex items-center gap-1.5 font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(editingProduct[key])}
                    onChange={(e) =>
                      setEditingProduct({ ...editingProduct, [key]: e.target.checked })
                    }
                  />
                  <span>{label}</span>
                </label>
              ))}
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

            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#E0DFDC]">
              <button
                type="button"
                onClick={() => setPreviewProduct(editingProduct)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#0A66C2] text-[#0A66C2] hover:bg-[#EEF3F8] text-xs font-semibold cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5" />
                Preview Before Publishing
              </button>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    abortActiveUploads();
                    setEditingProduct(null);
                  }}
                  className="px-4 py-2 rounded-lg border border-[#E0DFDC] text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busyId !== null}
                  onClick={() => saveProductWithStatus('draft')}
                  className="px-4 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-900 text-xs font-semibold cursor-pointer"
                >
                  Save as Draft
                </button>
                <button
                  type="submit"
                  disabled={
                    busyId !== null ||
                    Object.values(uploadStates).some((u) => u.status === 'uploading')
                  }
                  className="px-5 py-2 rounded-lg bg-[#0A66C2] hover:bg-[#004182] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                >
                  {busyId
                    ? 'Saving...'
                    : deriveProductStatus(editingProduct) === 'published'
                    ? 'Save & Publish'
                    : deriveProductStatus(editingProduct) === 'draft'
                    ? 'Save Draft'
                    : 'Save Unpublished'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: QUICK SET PRICE */}
      {quickPriceTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleQuickPriceModalSave}
            className="bg-white rounded-2xl border border-[#E0DFDC] max-w-md w-full p-5 space-y-4 text-xs"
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
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveOffer}
            className="bg-white rounded-2xl border border-[#E0DFDC] max-w-xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-4 text-xs"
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
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmPurchaseAccess}
            className="bg-white rounded-2xl border border-[#E0DFDC] max-w-md w-full p-5 space-y-4 text-xs"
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
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleManualGrantSubmit}
            className="bg-white rounded-2xl border border-[#E0DFDC] max-w-md w-full p-5 space-y-4 text-xs"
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
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#E0DFDC] max-w-sm w-full p-5 space-y-4 text-xs">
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

      {/* MODAL: ADMIN PRE-PUBLISH PRODUCT PREVIEW */}
      {previewProduct && (
        <div className="fixed inset-0 z-[60] bg-black/60 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl border border-[#E0DFDC] max-w-3xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-5 text-xs">
            <div className="flex items-center justify-between border-b border-[#E0DFDC] pb-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#0A66C2]">
                  Storefront & Product Details Preview
                </p>
                <h3 className="text-base font-bold text-[#191919] mt-0.5">
                  {previewProduct.name || 'Untitled Digital Product'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPreviewProduct(null)}
                className="px-3 py-1.5 rounded-lg border border-[#E0DFDC] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Close Preview
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-start">
              <div className="md:col-span-5 space-y-3">
                <p className="text-[11px] font-bold uppercase text-slate-500">Store Card Appearance</p>
                <div className="rounded-2xl border border-[#E0DFDC] overflow-hidden bg-white shadow-sm">
                  <StoreProductCover
                    product={previewProduct}
                    size="md"
                    className="!rounded-none !border-0"
                  />
                  <div className="p-4 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-bold text-[#0A66C2]">{previewProduct.category}</span>
                      {previewProduct.version && (
                        <span className="font-mono text-slate-500">v{previewProduct.version}</span>
                      )}
                    </div>
                    <h4 className="text-sm font-bold text-[#191919]">
                      {previewProduct.name || 'Untitled Digital Product'}
                    </h4>
                    <p className="text-slate-600 line-clamp-2">
                      {previewProduct.description || 'Short description will appear here.'}
                    </p>
                    <div className="flex items-baseline gap-2 pt-1">
                      {previewProduct.originalPrice > previewProduct.sellingPrice && (
                        <span className="text-xs text-slate-400 line-through tabular-nums">
                          {formatCurrency(previewProduct.originalPrice, previewProduct.currency)}
                        </span>
                      )}
                      <span className="text-lg font-extrabold text-[#191919] tabular-nums">
                        {formatCurrency(previewProduct.sellingPrice, previewProduct.currency)}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="md:col-span-7 space-y-4">
                <p className="text-[11px] font-bold uppercase text-slate-500">Product Details View</p>
                {previewProduct.subtitle && (
                  <p className="text-sm font-semibold text-slate-700">{previewProduct.subtitle}</p>
                )}
                <p className="text-slate-700 whitespace-pre-line">
                  {previewProduct.fullDetails || previewProduct.description || 'No overview entered yet.'}
                </p>

                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1.5">
                  <p className="font-bold text-[#191919]">Deliverable Verification Status</p>
                  {previewProduct.digitalFileId ? (
                    <p className="text-emerald-700 font-semibold">
                      Attached & verified: {previewProduct.digitalFileName} (
                      {formatFileSizeBytes(previewProduct.digitalFileSizeBytes)})
                    </p>
                  ) : (
                    <p className="text-amber-700 font-semibold">
                      No downloadable digital file attached yet (save as draft until uploaded).
                    </p>
                  )}
                  {previewProduct.previewFileUrl && (
                    <p className="text-indigo-700">
                      Preview Sample File:{' '}
                      <a
                        href={previewProduct.previewFileUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline font-semibold"
                      >
                        {previewProduct.previewFileName || 'Open Preview'}
                      </a>
                    </p>
                  )}
                </div>

                {(previewProduct.features || []).length > 0 && (
                  <div>
                    <p className="font-bold text-[#191919] mb-1.5">Highlights & Key Benefits</p>
                    <ul className="space-y-1 text-slate-700 list-disc pl-5">
                      {previewProduct.features.map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {previewProduct.previewSampleText && (
                  <div className="rounded-xl border border-[#E0DFDC] bg-slate-50 p-3">
                    <p className="font-bold text-[#191919] mb-1">Free Sample Excerpt</p>
                    <p className="whitespace-pre-wrap text-slate-700">
                      {previewProduct.previewSampleText}
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
