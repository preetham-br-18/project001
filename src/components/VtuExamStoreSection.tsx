import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
  Eye,
  FileText,
  GraduationCap,
  Layers,
  Lock,
  RotateCcw,
  Search,
  ShieldCheck,
  ShoppingBag,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { dataService } from '../services/dataService';
import { vtuStoreService } from '../services/vtuStoreService';
import type {
  VtuBranch,
  VtuProduct,
  VtuProductCategory,
  VtuPurchase,
  VtuScheme,
  VtuSemester,
  VtuSubject,
} from '../types';
import {
  VTU_EXAM_DISCLAIMER,
  VTU_PRODUCT_CATEGORY_META,
  computeVtuDiscountPercent,
  filterAndSortVtuProducts,
} from '../utils/vtuStoreUtils';
import { formatCurrency } from '../utils/pricingUtils';
import { openRazorpayStandardCheckout } from '../utils/razorpayClient';

interface VtuExamStoreSectionProps {
  onOpenAuth: (mode?: 'login' | 'register') => void;
  onOpenMyMaterials?: () => void;
}

const CATEGORY_TABS: Array<{ id: 'all' | VtuProductCategory; label: string; shortLabel: string }> = [
  { id: 'all', label: 'All VTU Materials', shortLabel: 'All' },
  { id: 'important_questions', label: 'Subject-Wise Important Questions', shortLabel: 'Important Qs' },
  { id: 'passing_package', label: 'VTU Passing Package', shortLabel: 'Passing Package' },
  { id: 'backlog_preparation', label: 'VTU Backlog Preparation', shortLabel: 'Backlog Prep' },
];

export const VtuExamStoreSection: React.FC<VtuExamStoreSectionProps> = ({
  onOpenAuth,
  onOpenMyMaterials,
}) => {
  const { user } = useAuth();
  const [schemes, setSchemes] = useState<VtuScheme[]>([]);
  const [branches, setBranches] = useState<VtuBranch[]>([]);
  const [semesters, setSemesters] = useState<VtuSemester[]>([]);
  const [subjects, setSubjects] = useState<VtuSubject[]>([]);
  const [products, setProducts] = useState<VtuProduct[]>([]);
  const [myPurchases, setMyPurchases] = useState<VtuPurchase[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [category, setCategory] = useState<'all' | VtuProductCategory>('all');
  const [schemeId, setSchemeId] = useState<string>('all');
  const [branchId, setBranchId] = useState<string>('all');
  const [semesterNumber, setSemesterNumber] = useState<number | 'all'>('all');
  const [subjectId, setSubjectId] = useState<string>('all');
  const [maxPrice, setMaxPrice] = useState<string>('');
  const [sortBy, setSortBy] = useState<'featured' | 'price_asc' | 'price_desc' | 'newest'>('featured');
  const [searchQuery, setSearchQuery] = useState('');

  // Modals & Checkout State
  const [previewProduct, setPreviewProduct] = useState<VtuProduct | null>(null);
  const [busyProductId, setBusyProductId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    type: 'success' | 'pending' | 'error';
    title: string;
    message: string;
  } | null>(null);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await vtuStoreService.getPublicCatalog();
      setSchemes(data.schemes);
      setBranches(data.branches);
      setSemesters(data.semesters);
      setSubjects(data.subjects);
      setProducts(data.products);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load VTU Exam Preparation catalog.');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadPurchases = useCallback(async () => {
    if (!user?.uid) {
      setMyPurchases([]);
      return;
    }
    try {
      const list = await vtuStoreService.getMyPurchases();
      setMyPurchases(list);
    } catch {}
  }, [user?.uid]);

  useEffect(() => {
    loadCatalog();
  }, [loadCatalog]);

  useEffect(() => {
    loadPurchases();
  }, [loadPurchases]);

  const ownedProductIds = useMemo(() => {
    const set = new Set<string>();
    for (const p of myPurchases) {
      if (p.paymentStatus === 'successful' && p.accessStatus === 'granted') {
        set.add(p.productId);
      }
    }
    return set;
  }, [myPurchases]);

  // Dynamic subjects cascade from scheme, branch, semester
  const availableSubjects = useMemo(() => {
    return subjects.filter((s) => {
      if (schemeId !== 'all' && s.schemeId !== schemeId) return false;
      if (branchId !== 'all' && s.branchId !== branchId) return false;
      if (semesterNumber !== 'all' && Number(s.semesterNumber) !== Number(semesterNumber)) return false;
      return true;
    });
  }, [subjects, schemeId, branchId, semesterNumber]);

  useEffect(() => {
    if (subjectId !== 'all' && !availableSubjects.some((s) => s.id === subjectId)) {
      setSubjectId('all');
    }
  }, [availableSubjects, subjectId]);

  const filteredProducts = useMemo(() => {
    const parsedMax = maxPrice.trim() ? Number(maxPrice) : null;
    return filterAndSortVtuProducts(products, {
      category,
      schemeId,
      branchId,
      semesterNumber,
      subjectId,
      maxPrice: parsedMax !== null && Number.isFinite(parsedMax) ? parsedMax : null,
      searchQuery,
      sortBy,
    });
  }, [products, category, schemeId, branchId, semesterNumber, subjectId, maxPrice, searchQuery, sortBy]);

  const resetFilters = () => {
    setSchemeId('all');
    setBranchId('all');
    setSemesterNumber('all');
    setSubjectId('all');
    setMaxPrice('');
    setSortBy('featured');
    setSearchQuery('');
  };

  const hasActiveFilters =
    schemeId !== 'all' ||
    branchId !== 'all' ||
    semesterNumber !== 'all' ||
    subjectId !== 'all' ||
    Boolean(maxPrice.trim()) ||
    Boolean(searchQuery.trim()) ||
    sortBy !== 'featured';

  const handleBuyProduct = async (product: VtuProduct) => {
    if (!user) {
      onOpenAuth('login');
      return;
    }
    if (ownedProductIds.has(product.id)) {
      onOpenMyMaterials?.();
      return;
    }
    setBusyProductId(product.id);
    setNotice(null);

    try {
      const order = await dataService.createRazorpayOrder({
        productId: product.id,
        userName: user.name || undefined,
        customerEmail: user.email || undefined,
        productType: 'vtu',
      });

      await new Promise<void>(async (resolve) => {
        const launch = await openRazorpayStandardCheckout({
          keyId: order.keyId,
          amount: order.amount,
          currency: order.currency || 'INR',
          name: 'VirIntern Store',
          description: order.productTitle || product.title,
          orderId: order.orderId,
          prefill: {
            name: user.name || '',
            email: user.email || '',
          },
          notes: {
            source: 'vtu_store',
            productId: product.id,
            purchaseId: order.purchaseId,
            subjectCode: product.subjectCode || '',
          },
          onDismiss: async () => {
            await dataService.recordRazorpayFailure(
              order.purchaseId,
              'Checkout closed before completing Razorpay payment.',
              { orderId: order.orderId }
            );
            setNotice({
              type: 'error',
              title: 'Payment cancelled — Material remains locked',
              message: 'Razorpay checkout was dismissed before payment completion.',
            });
            resolve();
          },
          onSuccess: async (response) => {
            try {
              const verification = await dataService.verifyRazorpayPayment({
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_order_id: response.razorpay_order_id,
                razorpay_signature: response.razorpay_signature,
                purchaseId: order.purchaseId,
              });
              await loadPurchases();
              if (verification.success && verification.status === 'successful') {
                setPreviewProduct(null);
                setNotice({
                  type: 'success',
                  title: 'Payment verified — Material unlocked',
                  message: `"${product.title}" is now available in My Study Materials with secure download access.`,
                });
              } else {
                setNotice({
                  type: 'pending',
                  title: 'Payment verification pending',
                  message:
                    verification.message ||
                    'Your payment is still being verified. Access remains locked until confirmed.',
                });
              }
            } catch (err) {
              setNotice({
                type: 'error',
                title: 'Payment verification failed',
                message:
                  err instanceof Error
                    ? err.message
                    : 'Access remains locked because payment verification could not complete.',
              });
            } finally {
              resolve();
            }
          },
          onPaymentFailed: async (failedResp) => {
            const reason =
              failedResp?.error?.description ||
              failedResp?.error?.reason ||
              'Payment failed in Razorpay checkout.';
            await dataService.recordRazorpayFailure(order.purchaseId, reason, {
              orderId: order.orderId,
            });
            setNotice({
              type: 'error',
              title: 'Payment failed — Material remains locked',
              message: reason,
            });
            resolve();
          },
        });

        if (!launch.opened) {
          await dataService.recordRazorpayFailure(
            order.purchaseId,
            launch.reason || 'Razorpay Standard Checkout SDK could not be loaded.',
            { orderId: order.orderId }
          );
          setNotice({
            type: 'error',
            title: 'Unable to load Razorpay Checkout',
            message: 'Check your connection and try again.',
          });
          resolve();
        }
      });
    } catch (err) {
      setNotice({
        type: 'error',
        title: 'Unable to start checkout',
        message: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setBusyProductId(null);
    }
  };

  return (
    <div className="space-y-6 pb-10">
      {/* Header Banner */}
      <section className="bg-white rounded-3xl border border-[#BFDBFE]/80 p-6 sm:p-8 shadow-2xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2.5 max-w-2xl">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#0A66C2] inline-flex items-center gap-1.5">
              <GraduationCap className="w-4 h-4" />
              VirIntern · VTU Exam Preparation
            </p>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight leading-tight">
              Structured VTU Study Materials for Every Scheme & Semester
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              Browse subject-wise important questions, focused passing packages, and backlog preparation kits organized by VTU scheme, branch, and semester. Verified Razorpay checkout unlocks instant account-bound access.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            {onOpenMyMaterials && (
              <button
                type="button"
                onClick={() => {
                  if (!user) {
                    onOpenAuth('login');
                    return;
                  }
                  onOpenMyMaterials();
                }}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-[#BFDBFE] bg-[#F0F7FF] hover:bg-[#E0F0FF] text-[#0A66C2] text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
              >
                <ShoppingBag className="w-4 h-4" />
                My Study Materials{user && ownedProductIds.size > 0 ? ` (${ownedProductIds.size})` : ''}
              </button>
            )}
          </div>
        </div>

        {/* Category Tabs */}
        <div className="mt-6 pt-5 border-t border-slate-100 flex flex-wrap gap-2">
          {CATEGORY_TABS.map((tab) => {
            const active = category === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategory(tab.id)}
                className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#0A66C2] text-white shadow-xs'
                    : 'bg-[#F0F7FF] text-slate-700 hover:bg-[#E0F0FF] hover:text-[#0A66C2]'
                }`}
              >
                <span className="hidden sm:inline">{tab.label}</span>
                <span className="sm:hidden">{tab.shortLabel}</span>
              </button>
            );
          })}
        </div>

        {category === 'passing_package' && (
          <p className="mt-4 text-xs text-slate-600 flex items-start gap-2 bg-slate-50 border border-slate-200/80 rounded-xl px-3.5 py-2.5">
            <AlertCircle className="w-4 h-4 text-[#0A66C2] shrink-0 mt-0.5" />
            <span>{VTU_EXAM_DISCLAIMER}</span>
          </p>
        )}
      </section>

      {/* Notice Banner */}
      {notice && (
        <div
          className={`p-4 rounded-2xl border flex flex-wrap items-start justify-between gap-3 ${
            notice.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : notice.type === 'pending'
              ? 'bg-amber-50 border-amber-200 text-amber-900'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {notice.type === 'success' ? (
              <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5 text-emerald-700" />
            ) : notice.type === 'pending' ? (
              <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-amber-700" />
            ) : (
              <XCircle className="w-5 h-5 shrink-0 mt-0.5 text-red-700" />
            )}
            <div className="space-y-0.5">
              <p className="text-sm font-bold">{notice.title}</p>
              <p className="text-xs leading-relaxed">{notice.message}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {notice.type === 'success' && onOpenMyMaterials && (
              <button
                type="button"
                onClick={onOpenMyMaterials}
                className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer"
              >
                Open My Study Materials
              </button>
            )}
            <button
              type="button"
              onClick={() => setNotice(null)}
              aria-label="Dismiss message"
              className="min-w-[38px] min-h-[38px] rounded-xl hover:bg-black/5 inline-flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Cascading Filters Panel */}
      <section className="bg-white rounded-2xl border border-slate-200/90 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="relative w-full sm:flex-1 sm:max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by subject name, subject code, or title..."
              className="w-full min-h-[42px] pl-10 pr-4 py-2 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-[#0A66C2] outline-none text-xs text-slate-900"
            />
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-slate-500 tabular-nums">
              {filteredProducts.length} {filteredProducts.length === 1 ? 'material' : 'materials'}
            </span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          <label className="block space-y-1">
            <span className="text-[11px] font-bold text-slate-600">VTU Scheme</span>
            <select
              value={schemeId}
              onChange={(e) => setSchemeId(e.target.value)}
              className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 outline-none focus:border-[#0A66C2]"
            >
              <option value="all">All Schemes</option>
              {schemes.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-bold text-slate-600">Branch</span>
            <select
              value={branchId}
              onChange={(e) => setBranchId(e.target.value)}
              className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 outline-none focus:border-[#0A66C2]"
            >
              <option value="all">All Branches</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.code} — {b.name}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-bold text-slate-600">Semester</span>
            <select
              value={semesterNumber === 'all' ? 'all' : String(semesterNumber)}
              onChange={(e) =>
                setSemesterNumber(e.target.value === 'all' ? 'all' : Number(e.target.value))
              }
              className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 outline-none focus:border-[#0A66C2]"
            >
              <option value="all">All Semesters (1–8)</option>
              {semesters.map((sem) => (
                <option key={sem.id} value={String(sem.number)}>
                  {sem.label}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-bold text-slate-600">Subject</span>
            <select
              value={subjectId}
              onChange={(e) => setSubjectId(e.target.value)}
              className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 outline-none focus:border-[#0A66C2]"
            >
              <option value="all">All Subjects</option>
              {availableSubjects.map((sub) => (
                <option key={sub.id} value={sub.id}>
                  {sub.code} — {sub.name}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-bold text-slate-600">Max Price (INR)</span>
            <input
              type="number"
              min={0}
              value={maxPrice}
              onChange={(e) => setMaxPrice(e.target.value)}
              placeholder="Any price"
              className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 outline-none focus:border-[#0A66C2] tabular-nums"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-bold text-slate-600">Sort By</span>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
              className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 outline-none focus:border-[#0A66C2]"
            >
              <option value="featured">Featured</option>
              <option value="price_asc">Price: Low to High</option>
              <option value="price_desc">Price: High to Low</option>
              <option value="newest">Newest First</option>
            </select>
          </label>
        </div>
      </section>

      {/* Catalog Grid */}
      {error && (
        <div className="p-4 rounded-2xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
          {error}
        </div>
      )}

      {loading ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-xs text-slate-500">
          Loading VTU exam preparation materials...
        </div>
      ) : filteredProducts.length === 0 ? (
        <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-12 text-center space-y-3">
          <Layers className="w-9 h-9 text-slate-300 mx-auto" />
          <h3 className="text-base font-bold text-slate-900">No VTU materials match these filters</h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Try clearing a scheme, branch, or semester filter. Administrators continuously publish new subject-wise packs across schemes.
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-bold cursor-pointer"
            >
              Clear All Filters
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {filteredProducts.map((product) => {
            const meta = VTU_PRODUCT_CATEGORY_META[product.category];
            const discount = computeVtuDiscountPercent(product.originalPrice, product.sellingPrice);
            const isOwned = ownedProductIds.has(product.id);
            const isBusy = busyProductId === product.id;

            const highlights = [
              product.includesAnswers ? 'Exam-ready answers' : null,
              product.includesRepeatedAnalysis ? 'Repeated question analysis' : null,
              product.includesDiagrams ? 'Important diagrams' : null,
              product.includesNumericals ? 'Solved numericals' : null,
              product.includesPreparationStrategy ? 'Module-wise strategy' : null,
              product.includesQuickRevision ? 'Quick revision notes' : null,
              ...(product.contents || []),
            ]
              .filter(Boolean)
              .slice(0, 4) as string[];

            return (
              <article
                key={product.id}
                className="bg-white rounded-2xl border border-slate-200/90 hover:border-[#93C5FD] transition-colors flex flex-col overflow-hidden shadow-2xs"
              >
                {/* Thumbnail */}
                <div className="aspect-[16/9] bg-gradient-to-br from-[#0A66C2] via-[#0E5AA7] to-[#1D4ED8] relative overflow-hidden">
                  {product.thumbnailUrl ? (
                    <img
                      src={product.thumbnailUrl}
                      alt={product.title}
                      className="w-full h-full object-cover"
                      loading="lazy"
                    />
                  ) : (
                    <div className="w-full h-full p-5 flex flex-col justify-between text-white">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-blue-100">
                        {product.schemeCode} Scheme · Sem {product.semesterNumber}
                      </p>
                      <div className="space-y-1">
                        <p className="font-mono text-xl font-extrabold tracking-tight">
                          {product.subjectCode || (product.scope === 'semester' ? `SEM ${product.semesterNumber}` : 'VTU')}
                        </p>
                        <p className="text-xs font-medium text-blue-50 line-clamp-2">
                          {product.subjectName || `${product.branchCode} Semester Pack`}
                        </p>
                      </div>
                    </div>
                  )}
                </div>

                {/* Body */}
                <div className="p-5 flex-1 flex flex-col gap-4">
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold text-slate-500 tabular-nums">
                      <span className="text-[#0A66C2] font-bold">{meta?.shortLabel}</span>
                      {' · '}
                      <span>{product.branchCode}</span>
                      {' · '}
                      <span>Sem {product.semesterNumber}</span>
                      {' · '}
                      <span>{product.schemeCode}</span>
                    </p>
                    <h3 className="text-base font-extrabold text-slate-900 leading-snug line-clamp-2">
                      {product.title}
                    </h3>
                    <p className="text-xs text-slate-600 font-medium">
                      {product.subjectCode ? `${product.subjectCode} — ` : ''}
                      {product.subjectName || `${product.branchName} Semester Package`}
                    </p>
                  </div>

                  {highlights.length > 0 && (
                    <ul className="space-y-1.5 text-xs text-slate-600">
                      {highlights.map((item, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <Check className="w-3.5 h-3.5 text-[#0A66C2] shrink-0 mt-0.5" />
                          <span className="line-clamp-1">{item}</span>
                        </li>
                      ))}
                    </ul>
                  )}

                  <div className="mt-auto pt-4 border-t border-slate-100 space-y-3">
                    <div className="flex items-baseline justify-between gap-2 tabular-nums">
                      <div className="flex items-baseline gap-2">
                        <span className="text-xl font-extrabold text-slate-900">
                          {formatCurrency(product.sellingPrice, product.currency || 'INR')}
                        </span>
                        {product.originalPrice > product.sellingPrice && (
                          <span className="text-xs text-slate-400 line-through">
                            {formatCurrency(product.originalPrice, product.currency || 'INR')}
                          </span>
                        )}
                      </div>
                      {discount > 0 && (
                        <span className="text-xs font-bold text-emerald-700">
                          {discount}% off
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setPreviewProduct(product)}
                        className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-bold text-slate-700 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Preview
                      </button>

                      {isOwned ? (
                        <button
                          type="button"
                          onClick={() => onOpenMyMaterials?.()}
                          className="flex-1 min-h-[40px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Open Material
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleBuyProduct(product)}
                          className="flex-1 min-h-[40px] px-4 py-2 rounded-xl bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                        >
                          <Lock className="w-3.5 h-3.5" />
                          {isBusy ? 'Starting Checkout...' : 'Buy Now'}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Disclaimer Footer */}
      <p className="text-[11px] text-slate-500 flex items-center gap-1.5 px-1">
        <ShieldCheck className="w-3.5 h-3.5 text-[#0A66C2] shrink-0" />
        <span>{VTU_EXAM_DISCLAIMER}</span>
      </p>

      {/* Preview Modal */}
      {previewProduct && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-start sm:items-center justify-center p-3 sm:p-5 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label={`Preview ${previewProduct.title}`}
        >
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-2xl w-full my-auto max-h-[90dvh] flex flex-col overflow-hidden">
            <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-3 bg-[#F8FAFC] shrink-0">
              <div className="min-w-0 space-y-0.5">
                <p className="text-[11px] font-bold text-[#0A66C2]">
                  {VTU_PRODUCT_CATEGORY_META[previewProduct.category]?.label} · {previewProduct.schemeCode} Scheme · {previewProduct.branchCode} · Sem {previewProduct.semesterNumber}
                </p>
                <h3 className="text-base font-extrabold text-slate-900 leading-snug">
                  {previewProduct.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPreviewProduct(null)}
                aria-label="Close preview"
                className="min-w-[40px] min-h-[40px] rounded-xl hover:bg-slate-200/70 text-slate-600 inline-flex items-center justify-center cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 sm:p-6 overflow-y-auto space-y-5 text-sm text-slate-700">
              {previewProduct.description && (
                <p className="leading-relaxed">{previewProduct.description}</p>
              )}

              {previewProduct.contents && previewProduct.contents.length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    What’s Included
                  </h4>
                  <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-slate-700">
                    {previewProduct.contents.map((item, i) => (
                      <li key={i} className="flex items-start gap-2">
                        <Check className="w-3.5 h-3.5 text-[#0A66C2] shrink-0 mt-0.5" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {previewProduct.modules && previewProduct.modules.length > 0 && (
                <div className="space-y-3">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Module-Wise Coverage Preview
                  </h4>
                  <div className="space-y-2.5">
                    {previewProduct.modules.map((mod) => (
                      <div
                        key={mod.moduleNumber}
                        className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1.5"
                      >
                        <p className="text-xs font-bold text-slate-900">
                          Module {mod.moduleNumber}: {mod.title}
                        </p>
                        {mod.importantQuestions && mod.importantQuestions.length > 0 && (
                          <ul className="text-xs text-slate-600 list-disc pl-4 space-y-0.5">
                            {mod.importantQuestions.slice(0, 3).map((q, qi) => (
                              <li key={qi}>{q}</li>
                            ))}
                          </ul>
                        )}
                        {mod.repeatedQuestions && mod.repeatedQuestions.length > 0 && (
                          <p className="text-[11px] text-[#0A66C2] font-medium">
                            Includes {mod.repeatedQuestions.length} repeated previous-paper question(s)
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {previewProduct.previewSampleText && (
                <div className="space-y-1.5">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Sample Excerpt
                  </h4>
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs leading-relaxed whitespace-pre-line text-slate-700">
                    {previewProduct.previewSampleText}
                  </div>
                </div>
              )}

              {previewProduct.previewPdfUrl && (
                <a
                  href={previewProduct.previewPdfUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[40px] px-4 py-2 rounded-xl border border-[#BFDBFE] bg-[#F0F7FF] hover:bg-[#E0F0FF] text-[#0A66C2] text-xs font-bold inline-flex items-center gap-2"
                >
                  <FileText className="w-4 h-4" />
                  Open Public PDF Preview
                </a>
              )}

              <p className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200/80 rounded-xl px-3.5 py-2.5">
                {VTU_EXAM_DISCLAIMER}
              </p>
            </div>

            <div className="px-5 sm:px-6 py-4 border-t border-slate-200 bg-[#F8FAFC] flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="tabular-nums">
                <p className="text-lg font-extrabold text-slate-900">
                  {formatCurrency(previewProduct.sellingPrice, previewProduct.currency || 'INR')}
                  {previewProduct.originalPrice > previewProduct.sellingPrice && (
                    <span className="ml-2 text-xs font-medium text-slate-400 line-through">
                      {formatCurrency(previewProduct.originalPrice, previewProduct.currency || 'INR')}
                    </span>
                  )}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPreviewProduct(null)}
                  className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Close
                </button>
                {ownedProductIds.has(previewProduct.id) ? (
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewProduct(null);
                      onOpenMyMaterials?.();
                    }}
                    className="min-h-[40px] px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                  >
                    Open Material
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busyProductId === previewProduct.id}
                    onClick={() => handleBuyProduct(previewProduct)}
                    className="min-h-[40px] px-5 py-2 rounded-xl bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-60"
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    {busyProductId === previewProduct.id ? 'Starting Checkout...' : 'Buy Now'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
