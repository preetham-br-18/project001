import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  BarChart3,
  BookOpen,
  CheckCircle2,
  Edit3,
  Eye,
  EyeOff,
  GraduationCap,
  Layers,
  Plus,
  Power,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { vtuStoreService } from '../services/vtuStoreService';
import type {
  VtuBranch,
  VtuModuleContent,
  VtuOrder,
  VtuProduct,
  VtuProductCategory,
  VtuProductScope,
  VtuSalesAnalytics,
  VtuScheme,
  VtuSemester,
  VtuSubject,
} from '../types';
import {
  VTU_PRODUCT_CATEGORY_META,
  computeVtuDiscountPercent,
  resolveVtuProductState,
  validateVtuProductDraft,
} from '../utils/vtuStoreUtils';
import { formatCurrency } from '../utils/pricingUtils';

type AdminVtuTab = 'sales' | 'products' | 'schemes' | 'branches' | 'semesters' | 'subjects';

interface ProductFormState {
  id?: string;
  title: string;
  description: string;
  category: VtuProductCategory;
  scope: VtuProductScope;
  schemeId: string;
  branchId: string;
  semesterNumber: number;
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  originalPrice: string;
  sellingPrice: string;
  thumbnailUrl: string;
  previewPdfUrl: string;
  previewSampleText: string;
  deliveryUrl: string;
  contentsText: string;
  includesAnswers: boolean;
  includesDiagrams: boolean;
  includesNumericals: boolean;
  includesRepeatedAnalysis: boolean;
  includesPreparationStrategy: boolean;
  includesQuickRevision: boolean;
  displayOrder: string;
  isActive: boolean;
  isVisible: boolean;
  modules: VtuModuleContent[];
}

function createEmptyProductForm(
  schemes: VtuScheme[],
  branches: VtuBranch[],
  semesters: VtuSemester[]
): ProductFormState {
  return {
    title: '',
    description: '',
    category: 'important_questions',
    scope: 'subject',
    schemeId: schemes[0]?.id || 'scheme-2022',
    branchId: branches[0]?.id || 'branch-cse',
    semesterNumber: semesters[0]?.number || 1,
    subjectId: '',
    subjectName: '',
    subjectCode: '',
    originalPrice: '199',
    sellingPrice: '99',
    thumbnailUrl: '',
    previewPdfUrl: '',
    previewSampleText: '',
    deliveryUrl: '',
    contentsText: 'Module-wise important questions\nPrevious year repeated question analysis\nExam-ready structured answers',
    includesAnswers: true,
    includesDiagrams: false,
    includesNumericals: false,
    includesRepeatedAnalysis: true,
    includesPreparationStrategy: false,
    includesQuickRevision: true,
    displayOrder: '1',
    isActive: true,
    isVisible: true,
    modules: [],
  };
}

export const AdminVtuStorePanel: React.FC = () => {
  const [tab, setTab] = useState<AdminVtuTab>('products');
  const [schemes, setSchemes] = useState<VtuScheme[]>([]);
  const [branches, setBranches] = useState<VtuBranch[]>([]);
  const [semesters, setSemesters] = useState<VtuSemester[]>([]);
  const [subjects, setSubjects] = useState<VtuSubject[]>([]);
  const [products, setProducts] = useState<VtuProduct[]>([]);
  const [analytics, setAnalytics] = useState<VtuSalesAnalytics | null>(null);
  const [orders, setOrders] = useState<VtuOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Taxonomy quick forms
  const [schemeForm, setSchemeForm] = useState({ id: '', name: '', code: '', description: '' });
  const [branchForm, setBranchForm] = useState({ id: '', name: '', code: '' });
  const [subjectForm, setSubjectForm] = useState({
    id: '',
    name: '',
    code: '',
    schemeId: 'scheme-2022',
    branchId: 'branch-cse',
    semesterNumber: 1,
    credits: '4',
  });

  // Product editor state
  const [showProductForm, setShowProductForm] = useState(false);
  const [productForm, setProductForm] = useState<ProductFormState>(() =>
    createEmptyProductForm([], [], [])
  );
  const [productCategoryFilter, setProductCategoryFilter] = useState<'all' | VtuProductCategory>('all');
  const [newModuleTitle, setNewModuleTitle] = useState('');
  const [newModuleQuestions, setNewModuleQuestions] = useState('');
  const [newModuleRepeated, setNewModuleRepeated] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [catalog, sales] = await Promise.all([
        vtuStoreService.getAdminCatalog(),
        vtuStoreService.getAdminSales(),
      ]);
      setSchemes(catalog.schemes);
      setBranches(catalog.branches);
      setSemesters(catalog.semesters);
      setSubjects(catalog.subjects);
      setProducts(catalog.products);
      setAnalytics(sales.analytics);
      setOrders(sales.orders);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to load VTU store management data.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const filteredProducts = useMemo(() => {
    return products.filter(
      (p) => productCategoryFilter === 'all' || p.category === productCategoryFilter
    );
  }, [products, productCategoryFilter]);

  const openNewProduct = () => {
    setProductForm(createEmptyProductForm(schemes, branches, semesters));
    setShowProductForm(true);
    setBanner(null);
  };

  const openEditProduct = (p: VtuProduct) => {
    setProductForm({
      id: p.id,
      title: p.title,
      description: p.description || '',
      category: p.category,
      scope: p.scope || 'subject',
      schemeId: p.schemeId,
      branchId: p.branchId,
      semesterNumber: p.semesterNumber,
      subjectId: p.subjectId || '',
      subjectName: p.subjectName || '',
      subjectCode: p.subjectCode || '',
      originalPrice: String(p.originalPrice),
      sellingPrice: String(p.sellingPrice),
      thumbnailUrl: p.thumbnailUrl || '',
      previewPdfUrl: p.previewPdfUrl || '',
      previewSampleText: p.previewSampleText || '',
      deliveryUrl: p.deliveryUrl || '',
      contentsText: (p.contents || []).join('\n'),
      includesAnswers: Boolean(p.includesAnswers),
      includesDiagrams: Boolean(p.includesDiagrams),
      includesNumericals: Boolean(p.includesNumericals),
      includesRepeatedAnalysis: Boolean(p.includesRepeatedAnalysis),
      includesPreparationStrategy: Boolean(p.includesPreparationStrategy),
      includesQuickRevision: Boolean(p.includesQuickRevision),
      displayOrder: String(p.displayOrder ?? 1),
      isActive: Boolean(p.isActive),
      isVisible: Boolean(p.isVisible),
      modules: Array.isArray(p.modules) ? [...p.modules] : [],
    });
    setShowProductForm(true);
    setBanner(null);
  };

  const handleSelectSubjectForProduct = (subId: string) => {
    const found = subjects.find((s) => s.id === subId);
    if (!found) {
      setProductForm((prev) => ({ ...prev, subjectId: '' }));
      return;
    }
    setProductForm((prev) => ({
      ...prev,
      subjectId: found.id,
      subjectName: found.name,
      subjectCode: found.code,
      schemeId: found.schemeId,
      branchId: found.branchId,
      semesterNumber: found.semesterNumber,
    }));
  };

  const handleAddModule = () => {
    const title = newModuleTitle.trim();
    if (!title) return;
    const nextNum = productForm.modules.length + 1;
    const importantQuestions = newModuleQuestions
      .split('\n')
      .map((x) => x.trim())
      .filter(Boolean);
    const repeatedQuestions = newModuleRepeated
      .split('\n')
      .map((x) => x.trim())
      .filter(Boolean);
    setProductForm((prev) => ({
      ...prev,
      modules: [
        ...prev.modules,
        {
          moduleNumber: nextNum,
          title,
          importantQuestions,
          repeatedQuestions,
        },
      ],
    }));
    setNewModuleTitle('');
    setNewModuleQuestions('');
    setNewModuleRepeated('');
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    const scheme = schemes.find((s) => s.id === productForm.schemeId);
    const branch = branches.find((b) => b.id === productForm.branchId);
    const origPrice = Number(productForm.originalPrice);
    const sellPrice = Number(productForm.sellingPrice);
    const canonicalState = resolveVtuProductState({
      isActive: productForm.isActive,
      isVisible: productForm.isVisible,
      isArchived: false,
    });
    const draft: Partial<VtuProduct> = {
      id: productForm.id,
      title: productForm.title.trim(),
      description: productForm.description.trim(),
      category: productForm.category,
      productType: productForm.category,
      scope: productForm.scope,
      schemeId: productForm.schemeId,
      schemeCode: scheme?.code || productForm.schemeId,
      branchId: productForm.branchId,
      branchCode: branch?.code || productForm.branchId,
      branchName: branch?.name || productForm.branchId,
      semesterNumber: Number(productForm.semesterNumber),
      subjectId: productForm.subjectId || undefined,
      subjectName: productForm.subjectName.trim(),
      subjectCode: productForm.subjectCode.trim().toUpperCase(),
      originalPrice: origPrice,
      sellingPrice: sellPrice,
      discountPercentage: computeVtuDiscountPercent(origPrice, sellPrice),
      currency: 'INR',
      thumbnailUrl: productForm.thumbnailUrl.trim() || undefined,
      previewPdfUrl: productForm.previewPdfUrl.trim() || undefined,
      previewSampleText: productForm.previewSampleText.trim() || undefined,
      deliveryUrl: productForm.deliveryUrl.trim() || undefined,
      contents: productForm.contentsText
        .split('\n')
        .map((x) => x.trim())
        .filter(Boolean),
      modules: productForm.modules,
      includesAnswers: productForm.includesAnswers,
      includesDiagrams: productForm.includesDiagrams,
      includesNumericals: productForm.includesNumericals,
      includesRepeatedAnalysis: productForm.includesRepeatedAnalysis,
      includesPreparationStrategy: productForm.includesPreparationStrategy,
      includesQuickRevision: productForm.includesQuickRevision,
      displayOrder: Number(productForm.displayOrder) || 1,
      ...canonicalState,
    };

    const validationError = validateVtuProductDraft(draft);
    if (validationError) {
      setBanner({ type: 'error', text: validationError });
      return;
    }

    setSaving(true);
    try {
      const saved = await vtuStoreService.saveProduct(draft);
      setProducts((prev) => {
        const exists = prev.some((x) => x.id === saved.id);
        const next = exists ? prev.map((x) => (x.id === saved.id ? saved : x)) : [...prev, saved];
        return next.sort((a, b) => (a.displayOrder ?? 999) - (b.displayOrder ?? 999));
      });
      setShowProductForm(false);
      setBanner({
        type: 'success',
        text: `"${saved.title}" saved successfully.`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to save VTU product.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleProduct = async (
    product: VtuProduct,
    patch: { isActive?: boolean; isVisible?: boolean; isArchived?: boolean }
  ) => {
    setTogglingId(product.id);
    setBanner(null);
    try {
      const updated = await vtuStoreService.toggleProduct(product, patch);
      setProducts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      setBanner({
        type: 'success',
        text: `"${updated.title}" updated (${updated.isArchived ? 'Archived' : updated.isActive ? (updated.isVisible ? 'Published & Visible' : 'Active (Hidden)') : 'Disabled'}).`,
      });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to toggle product status.',
      });
    } finally {
      setTogglingId(null);
    }
  };

  const handleSaveScheme = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!schemeForm.name.trim() || !schemeForm.code.trim()) return;
    setSaving(true);
    setBanner(null);
    try {
      const saved = await vtuStoreService.saveScheme({
        id: schemeForm.id || undefined,
        name: schemeForm.name.trim(),
        code: schemeForm.code.trim(),
        description: schemeForm.description.trim(),
        isEnabled: true,
        displayOrder: schemes.length + 1,
      });
      setSchemes((prev) => {
        const exists = prev.some((x) => x.id === saved.id);
        return exists ? prev.map((x) => (x.id === saved.id ? saved : x)) : [...prev, saved];
      });
      setSchemeForm({ id: '', name: '', code: '', description: '' });
      setBanner({ type: 'success', text: `Scheme "${saved.name}" saved.` });
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to save scheme.' });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleScheme = async (scheme: VtuScheme) => {
    setTogglingId(scheme.id);
    try {
      const saved = await vtuStoreService.saveScheme({ ...scheme, isEnabled: !scheme.isEnabled });
      setSchemes((prev) => prev.map((s) => (s.id === saved.id ? saved : s)));
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to update scheme.' });
    } finally {
      setTogglingId(null);
    }
  };

  const handleSaveBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!branchForm.name.trim() || !branchForm.code.trim()) return;
    setSaving(true);
    setBanner(null);
    try {
      const saved = await vtuStoreService.saveBranch({
        id: branchForm.id || undefined,
        name: branchForm.name.trim(),
        code: branchForm.code.trim().toUpperCase(),
        isEnabled: true,
        displayOrder: branches.length + 1,
      });
      setBranches((prev) => {
        const exists = prev.some((x) => x.id === saved.id);
        return exists ? prev.map((x) => (x.id === saved.id ? saved : x)) : [...prev, saved];
      });
      setBranchForm({ id: '', name: '', code: '' });
      setBanner({ type: 'success', text: `Branch "${saved.code}" saved.` });
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to save branch.' });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleBranch = async (branch: VtuBranch) => {
    setTogglingId(branch.id);
    try {
      const saved = await vtuStoreService.saveBranch({ ...branch, isEnabled: !branch.isEnabled });
      setBranches((prev) => prev.map((b) => (b.id === saved.id ? saved : b)));
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to update branch.' });
    } finally {
      setTogglingId(null);
    }
  };

  const handleToggleSemester = async (sem: VtuSemester) => {
    setTogglingId(sem.id);
    try {
      const saved = await vtuStoreService.saveSemester({ ...sem, isEnabled: !sem.isEnabled });
      setSemesters((prev) => prev.map((s) => (s.id === saved.id ? saved : s)));
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to update semester.' });
    } finally {
      setTogglingId(null);
    }
  };

  const handleSaveSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subjectForm.name.trim() || !subjectForm.code.trim()) return;
    setSaving(true);
    setBanner(null);
    try {
      const semNum = Number(subjectForm.semesterNumber);
      const saved = await vtuStoreService.saveSubject({
        id: subjectForm.id || undefined,
        name: subjectForm.name.trim(),
        code: subjectForm.code.trim().toUpperCase(),
        schemeId: subjectForm.schemeId,
        branchId: subjectForm.branchId,
        semesterNumber: semNum,
        parity: semNum % 2 === 1 ? 'odd' : 'even',
        isEnabled: true,
        isArchived: false,
      });
      setSubjects((prev) => {
        const exists = prev.some((x) => x.id === saved.id);
        return exists ? prev.map((x) => (x.id === saved.id ? saved : x)) : [...prev, saved];
      });
      setSubjectForm((prev) => ({ ...prev, id: '', name: '', code: '' }));
      setBanner({ type: 'success', text: `Subject "${saved.code}" saved.` });
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to save subject.' });
    } finally {
      setSaving(false);
    }
  };

  const handleArchiveSubject = async (sub: VtuSubject) => {
    setTogglingId(sub.id);
    try {
      const archived = await vtuStoreService.archiveSubject(sub.id);
      setSubjects((prev) => prev.map((s) => (s.id === archived.id ? archived : s)));
    } catch (err) {
      setBanner({ type: 'error', text: err instanceof Error ? err.message : 'Failed to archive subject.' });
    } finally {
      setTogglingId(null);
    }
  };

  const liveDiscount = computeVtuDiscountPercent(
    Number(productForm.originalPrice),
    Number(productForm.sellingPrice)
  );

  return (
    <div className="space-y-6">
      {/* Header & Sub-Tabs */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#0A66C2] inline-flex items-center gap-1.5">
              <GraduationCap className="w-4 h-4" />
              VTU Exam Preparation Store
            </p>
            <h2 className="text-xl font-extrabold text-slate-900 tracking-tight">
              VTU Store Management
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Manage schemes, branches, semesters, subjects, study material pricing, private delivery URLs, and sales analytics.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadAll}
              disabled={loading}
              className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-bold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('products');
                openNewProduct();
              }}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Add VTU Product
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5 border-t border-slate-100 pt-4">
          {(
            [
              ['products', `Products (${products.length})`, BookOpen],
              ['sales', 'Overview & Sales', BarChart3],
              ['schemes', `Schemes (${schemes.length})`, Layers],
              ['branches', `Branches (${branches.length})`, GraduationCap],
              ['semesters', `Semesters (${semesters.length})`, Layers],
              ['subjects', `Subjects (${subjects.length})`, BookOpen],
            ] as Array<[AdminVtuTab, string, React.ComponentType<{ className?: string }>]>
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                tab === id
                  ? 'bg-[#0A66C2] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}
        </div>
      </div>

      {banner && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2 ${
            banner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          <span className="inline-flex items-center gap-2">
            {banner.type === 'success' && <CheckCircle2 className="w-4 h-4 shrink-0" />}
            {banner.text}
          </span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="p-1 rounded-lg hover:bg-black/5 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* ================= SALES & ANALYTICS ================= */}
      {tab === 'sales' && analytics && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5">
            {[
              ['Total VTU Sold', String(analytics.totalProductsSold), 'text-slate-900'],
              ['Total Revenue', formatCurrency(analytics.totalRevenue, 'INR'), 'text-[#0A66C2]'],
              ['Successful Orders', String(analytics.totalSuccessfulOrders), 'text-emerald-700'],
              ['Pending Payments', String(analytics.pendingPayments), 'text-amber-700'],
              ['Failed Payments', String(analytics.failedPayments), 'text-red-700'],
            ].map(([label, value, color]) => (
              <div key={label} className="bg-white rounded-2xl border border-slate-200 p-4">
                <p className="text-[11px] font-semibold text-slate-500">{label}</p>
                <p className={`text-2xl font-extrabold mt-1 tabular-nums ${color}`}>{value}</p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Best-Selling Products</h3>
              {analytics.bestSellingProducts.length === 0 ? (
                <p className="text-xs text-slate-500">No completed sales yet.</p>
              ) : (
                <div className="divide-y divide-slate-100 text-xs">
                  {analytics.bestSellingProducts.map((item) => (
                    <div key={item.productId} className="py-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 truncate">{item.productTitle}</p>
                        <p className="text-[11px] text-slate-500">{item.subjectCode || item.category}</p>
                      </div>
                      <div className="text-right tabular-nums shrink-0">
                        <p className="font-bold text-slate-900">{item.soldCount} sold</p>
                        <p className="text-[11px] text-[#0A66C2]">{formatCurrency(item.revenue, 'INR')}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Subject-Wise Sales</h3>
              {analytics.subjectWiseSales.length === 0 ? (
                <p className="text-xs text-slate-500">No subject sales recorded yet.</p>
              ) : (
                <div className="divide-y divide-slate-100 text-xs">
                  {analytics.subjectWiseSales.map((s) => (
                    <div key={s.subjectCode} className="py-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900">{s.subjectCode}</p>
                        <p className="text-[11px] text-slate-500 truncate">{s.subjectName}</p>
                      </div>
                      <div className="text-right tabular-nums shrink-0">
                        <p className="font-bold text-slate-900">{s.soldCount}</p>
                        <p className="text-[11px] text-[#0A66C2]">{formatCurrency(s.revenue, 'INR')}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Semester-Wise Sales</h3>
              {analytics.semesterWiseSales.length === 0 ? (
                <p className="text-xs text-slate-500">No semester sales recorded yet.</p>
              ) : (
                <div className="divide-y divide-slate-100 text-xs">
                  {analytics.semesterWiseSales.map((s) => (
                    <div key={s.semesterNumber} className="py-2 flex items-center justify-between gap-2 tabular-nums">
                      <span className="font-semibold text-slate-900">Semester {s.semesterNumber}</span>
                      <span>
                        <span className="font-bold text-slate-900 mr-2">{s.soldCount} sold</span>
                        <span className="text-[#0A66C2] font-semibold">{formatCurrency(s.revenue, 'INR')}</span>
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                Individual Purchase Records ({analytics.recentPurchases.length} · {orders.length} orders)
              </h3>
            </div>
            {analytics.recentPurchases.length === 0 ? (
              <p className="p-6 text-xs text-slate-500">No VTU purchases recorded yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-4 font-bold">Student</th>
                      <th className="py-2.5 px-4 font-bold">Material</th>
                      <th className="py-2.5 px-4 font-bold">Subject / Sem</th>
                      <th className="py-2.5 px-4 font-bold">Amount</th>
                      <th className="py-2.5 px-4 font-bold">Status</th>
                      <th className="py-2.5 px-4 font-bold">Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {analytics.recentPurchases.map((p) => (
                      <tr key={p.id}>
                        <td className="py-2.5 px-4">
                          <p className="font-semibold text-slate-900">{p.userName || 'Student'}</p>
                          <p className="text-[11px] text-slate-500">{p.userEmail}</p>
                        </td>
                        <td className="py-2.5 px-4 font-medium text-slate-800">{p.productTitle}</td>
                        <td className="py-2.5 px-4 text-slate-600 tabular-nums">
                          {p.subjectCode} · {p.branchCode} · Sem {p.semesterNumber}
                        </td>
                        <td className="py-2.5 px-4 font-bold tabular-nums text-slate-900">
                          {formatCurrency(p.finalAmount, p.currency || 'INR')}
                        </td>
                        <td className="py-2.5 px-4">
                          <span
                            className={`font-bold ${
                              p.paymentStatus === 'successful'
                                ? 'text-emerald-700'
                                : p.paymentStatus === 'pending'
                                ? 'text-amber-700'
                                : 'text-red-700'
                            }`}
                          >
                            {p.paymentStatus}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-slate-500 tabular-nums">
                          {new Date(p.purchasedAt || p.updatedAt).toLocaleDateString('en-IN')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================= PRODUCTS ================= */}
      {tab === 'products' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {(['all', 'important_questions', 'passing_package', 'backlog_preparation'] as const).map(
                (cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setProductCategoryFilter(cat)}
                    className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${
                      productCategoryFilter === cat
                        ? 'bg-[#F0F7FF] text-[#0A66C2] border border-[#BFDBFE]'
                        : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {cat === 'all' ? 'All Categories' : VTU_PRODUCT_CATEGORY_META[cat].shortLabel}
                  </button>
                )
              )}
            </div>
          </div>

          {showProductForm && (
            <form
              onSubmit={handleSaveProduct}
              className="bg-white rounded-2xl border border-[#BFDBFE] p-5 space-y-5 shadow-xs"
            >
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <h3 className="text-base font-extrabold text-slate-900">
                  {productForm.id ? 'Edit VTU Study Material' : 'Add VTU Study Material'}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowProductForm(false)}
                  className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                <label className="sm:col-span-2 block space-y-1">
                  <span className="text-xs font-bold text-slate-700">Title *</span>
                  <input
                    type="text"
                    required
                    value={productForm.title}
                    onChange={(e) => setProductForm({ ...productForm, title: e.target.value })}
                    placeholder="e.g. Data Structures & Algorithms — Module-Wise Important Questions"
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 text-xs"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-bold text-slate-700">Product Category *</span>
                  <select
                    value={productForm.category}
                    onChange={(e) =>
                      setProductForm({
                        ...productForm,
                        category: e.target.value as VtuProductCategory,
                      })
                    }
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs"
                  >
                    <option value="important_questions">Subject-Wise Important Questions</option>
                    <option value="passing_package">VTU Passing Package</option>
                    <option value="backlog_preparation">VTU Backlog Preparation</option>
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-bold text-slate-700">Package Scope</span>
                  <select
                    value={productForm.scope}
                    onChange={(e) =>
                      setProductForm({
                        ...productForm,
                        scope: e.target.value as VtuProductScope,
                      })
                    }
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs"
                  >
                    <option value="subject">Individual Subject</option>
                    <option value="semester">Complete Semester Pack</option>
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-bold text-slate-700">Scheme *</span>
                  <select
                    value={productForm.schemeId}
                    onChange={(e) => setProductForm({ ...productForm, schemeId: e.target.value })}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs"
                  >
                    {schemes.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-bold text-slate-700">Branch *</span>
                  <select
                    value={productForm.branchId}
                    onChange={(e) => setProductForm({ ...productForm, branchId: e.target.value })}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs"
                  >
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.code} — {b.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-bold text-slate-700">Semester (1–8) *</span>
                  <select
                    value={String(productForm.semesterNumber)}
                    onChange={(e) =>
                      setProductForm({ ...productForm, semesterNumber: Number(e.target.value) })
                    }
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs"
                  >
                    {semesters.map((s) => (
                      <option key={s.id} value={String(s.number)}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-bold text-slate-700">Link Existing Subject</span>
                  <select
                    value={productForm.subjectId}
                    onChange={(e) => handleSelectSubjectForProduct(e.target.value)}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs"
                  >
                    <option value="">Custom / None</option>
                    {subjects
                      .filter((s) => !s.isArchived)
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.code} — {s.name}
                        </option>
                      ))}
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-bold text-slate-700">Subject Code</span>
                  <input
                    type="text"
                    value={productForm.subjectCode}
                    onChange={(e) => setProductForm({ ...productForm, subjectCode: e.target.value })}
                    placeholder="e.g. BCS401"
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 text-xs font-mono uppercase"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-bold text-slate-700">Subject Name</span>
                  <input
                    type="text"
                    value={productForm.subjectName}
                    onChange={(e) => setProductForm({ ...productForm, subjectName: e.target.value })}
                    placeholder="e.g. Analysis & Design of Algorithms"
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 text-xs"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-bold text-slate-700">Original Price (INR) *</span>
                  <input
                    type="number"
                    min={0}
                    required
                    value={productForm.originalPrice}
                    onChange={(e) => setProductForm({ ...productForm, originalPrice: e.target.value })}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 text-xs tabular-nums"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-bold text-slate-700">
                    Selling Price (INR) * {liveDiscount > 0 ? `(${liveDiscount}% off)` : ''}
                  </span>
                  <input
                    type="number"
                    min={0}
                    required
                    value={productForm.sellingPrice}
                    onChange={(e) => setProductForm({ ...productForm, sellingPrice: e.target.value })}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 text-xs tabular-nums"
                  />
                </label>

                <label className="sm:col-span-2 block space-y-1">
                  <span className="text-xs font-bold text-slate-700">
                    Secure PDF / Google Drive Delivery URL (Stored privately in vtu_product_secrets)
                  </span>
                  <input
                    type="url"
                    value={productForm.deliveryUrl}
                    onChange={(e) => setProductForm({ ...productForm, deliveryUrl: e.target.value })}
                    placeholder="https://drive.google.com/file/d/..."
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 text-xs"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-bold text-slate-700">Thumbnail URL</span>
                  <input
                    type="url"
                    value={productForm.thumbnailUrl}
                    onChange={(e) => setProductForm({ ...productForm, thumbnailUrl: e.target.value })}
                    placeholder="https://..."
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 text-xs"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-bold text-slate-700">Public Preview PDF URL</span>
                  <input
                    type="url"
                    value={productForm.previewPdfUrl}
                    onChange={(e) => setProductForm({ ...productForm, previewPdfUrl: e.target.value })}
                    placeholder="https://..."
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 text-xs"
                  />
                </label>

                <label className="sm:col-span-2 block space-y-1">
                  <span className="text-xs font-bold text-slate-700">Description</span>
                  <textarea
                    rows={2}
                    value={productForm.description}
                    onChange={(e) => setProductForm({ ...productForm, description: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                  />
                </label>

                <label className="sm:col-span-2 block space-y-1">
                  <span className="text-xs font-bold text-slate-700">What’s Included (one line per bullet)</span>
                  <textarea
                    rows={3}
                    value={productForm.contentsText}
                    onChange={(e) => setProductForm({ ...productForm, contentsText: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                  />
                </label>

                <label className="sm:col-span-3 block space-y-1">
                  <span className="text-xs font-bold text-slate-700">Sample Preview Excerpt</span>
                  <textarea
                    rows={2}
                    value={productForm.previewSampleText}
                    onChange={(e) => setProductForm({ ...productForm, previewSampleText: e.target.value })}
                    placeholder="Short excerpt students can inspect before purchase..."
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-bold text-slate-700">Display Order</span>
                  <input
                    type="number"
                    min={1}
                    value={productForm.displayOrder}
                    onChange={(e) => setProductForm({ ...productForm, displayOrder: e.target.value })}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 text-xs tabular-nums"
                  />
                </label>
              </div>

              {/* Checkboxes */}
              <div className="flex flex-wrap gap-4 pt-1 text-xs text-slate-700">
                {(
                  [
                    ['includesAnswers', 'Exam-ready answers'],
                    ['includesRepeatedAnalysis', 'Repeated questions'],
                    ['includesDiagrams', 'Important diagrams'],
                    ['includesNumericals', 'Solved numericals'],
                    ['includesPreparationStrategy', 'Module-wise strategy'],
                    ['includesQuickRevision', 'Quick revision notes'],
                    ['isActive', 'Active (enabled)'],
                    ['isVisible', 'Visible in store'],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="inline-flex items-center gap-1.5 cursor-pointer font-medium">
                    <input
                      type="checkbox"
                      checked={Boolean(productForm[key])}
                      onChange={(e) =>
                        setProductForm((prev) => {
                          const checked = e.target.checked;
                          if (key === 'isActive' && !checked) {
                            return { ...prev, isActive: false, isVisible: false };
                          }
                          return { ...prev, [key]: checked };
                        })
                      }
                    />
                    {label}
                  </label>
                ))}
              </div>

              {/* Module-Wise Preview Editor */}
              <div className="border-t border-slate-100 pt-4 space-y-3">
                <p className="text-xs font-bold text-slate-700">
                  Module-Wise Preview Content ({productForm.modules.length} modules)
                </p>
                {productForm.modules.length > 0 && (
                  <div className="space-y-1.5">
                    {productForm.modules.map((m, idx) => (
                      <div
                        key={idx}
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs"
                      >
                        <span className="font-semibold text-slate-800">
                          Module {m.moduleNumber}: {m.title} ({m.importantQuestions.length} Qs · {(m.repeatedQuestions || []).length} repeated)
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setProductForm((prev) => ({
                              ...prev,
                              modules: prev.modules
                                .filter((_, i) => i !== idx)
                                .map((mod, i) => ({ ...mod, moduleNumber: i + 1 })),
                            }))
                          }
                          className="text-red-600 hover:underline cursor-pointer"
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={newModuleTitle}
                    onChange={(e) => setNewModuleTitle(e.target.value)}
                    placeholder="Module title (e.g. Trees & Graphs)"
                    className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-200 text-xs"
                  />
                  <input
                    type="text"
                    value={newModuleQuestions}
                    onChange={(e) => setNewModuleQuestions(e.target.value)}
                    placeholder="Important questions (optional)"
                    className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-200 text-xs"
                  />
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={newModuleRepeated}
                      onChange={(e) => setNewModuleRepeated(e.target.value)}
                      placeholder="Repeated Qs (optional)"
                      className="flex-1 min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-200 text-xs"
                    />
                    <button
                      type="button"
                      onClick={handleAddModule}
                      className="min-h-[38px] px-3 py-1.5 rounded-xl border border-[#BFDBFE] bg-[#F0F7FF] text-[#0A66C2] text-xs font-bold cursor-pointer"
                    >
                      Add
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowProductForm(false)}
                  className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[40px] px-5 py-2 rounded-xl bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                >
                  {saving ? 'Saving...' : 'Save VTU Product'}
                </button>
              </div>
            </form>
          )}

          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            {filteredProducts.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <p className="text-sm font-bold text-slate-800">No VTU products yet</p>
                <p className="text-xs text-slate-500">
                  Click "Add VTU Product" to publish Subject-Wise Important Questions, Passing Packages, or Backlog Preparation packs.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {filteredProducts.map((product) => {
                  const busy = togglingId === product.id;
                  const meta = VTU_PRODUCT_CATEGORY_META[product.category];
                  return (
                    <div
                      key={product.id}
                      className={`p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 ${
                        product.isArchived ? 'bg-slate-50 opacity-75' : 'bg-white'
                      }`}
                    >
                      <div className="min-w-0 space-y-1">
                        <p className="text-[11px] font-semibold text-slate-500 tabular-nums">
                          <span className="text-[#0A66C2] font-bold">{meta?.shortLabel}</span>
                          {' · '}
                          <span>{product.subjectCode || 'SEM PACK'}</span>
                          {' · '}
                          <span>{product.schemeCode}</span>
                          {' · '}
                          <span>{product.branchCode}</span>
                          {' · '}
                          <span>Sem {product.semesterNumber}</span>
                          {' · '}
                          <span className={product.hasDeliveryConfigured ? 'text-emerald-700' : 'text-amber-700'}>
                            {product.hasDeliveryConfigured ? 'Delivery URL configured' : 'Missing delivery URL'}
                          </span>
                        </p>
                        <h4 className="text-sm font-extrabold text-slate-900 truncate">
                          {product.title}
                        </h4>
                        <p className="text-xs text-slate-600 tabular-nums">
                          {formatCurrency(product.sellingPrice, 'INR')}{' '}
                          {product.originalPrice > product.sellingPrice && (
                            <span className="line-through text-slate-400">
                              {formatCurrency(product.originalPrice, 'INR')}
                            </span>
                          )}
                          {' · '}
                          <span className="font-semibold">
                            {product.isArchived
                              ? 'Archived'
                              : product.isActive && product.isVisible
                              ? 'Published'
                              : product.isActive
                              ? 'Hidden'
                              : 'Disabled'}
                          </span>
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={busy || product.isArchived}
                          onClick={() => handleToggleProduct(product, { isActive: !product.isActive })}
                          className={`min-h-[36px] px-3 py-1.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                            product.isActive
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                              : 'border-slate-200 bg-slate-50 text-slate-600'
                          }`}
                        >
                          <Power className="w-3.5 h-3.5" />
                          {product.isActive ? 'Enabled' : 'Disabled'}
                        </button>

                        <button
                          type="button"
                          disabled={busy || product.isArchived || !product.isActive}
                          onClick={() => handleToggleProduct(product, { isVisible: !product.isVisible })}
                          className={`min-h-[36px] px-3 py-1.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                            product.isVisible
                              ? 'border-[#BFDBFE] bg-[#F0F7FF] text-[#0A66C2]'
                              : 'border-slate-200 bg-slate-50 text-slate-600'
                          }`}
                        >
                          {product.isVisible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                          {product.isVisible ? 'Visible' : 'Hidden'}
                        </button>

                        <button
                          type="button"
                          onClick={() => openEditProduct(product)}
                          className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          Edit
                        </button>

                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleToggleProduct(product, { isArchived: !product.isArchived })}
                          className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <Archive className="w-3.5 h-3.5" />
                          {product.isArchived ? 'Restore' : 'Archive'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================= SCHEMES ================= */}
      {tab === 'schemes' && (
        <div className="space-y-4">
          <form onSubmit={handleSaveScheme} className="bg-white rounded-2xl border border-slate-200 p-4 grid grid-cols-1 sm:grid-cols-4 gap-3">
            <input
              type="text"
              required
              value={schemeForm.name}
              onChange={(e) => setSchemeForm({ ...schemeForm, name: e.target.value })}
              placeholder="Scheme name (e.g. 2026 Scheme)"
              className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 text-xs"
            />
            <input
              type="text"
              required
              value={schemeForm.code}
              onChange={(e) => setSchemeForm({ ...schemeForm, code: e.target.value })}
              placeholder="Code (e.g. 2026)"
              className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 text-xs"
            />
            <input
              type="text"
              value={schemeForm.description}
              onChange={(e) => setSchemeForm({ ...schemeForm, description: e.target.value })}
              placeholder="Description (optional)"
              className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 text-xs"
            />
            <button
              type="submit"
              disabled={saving}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#0A66C2] text-white text-xs font-bold cursor-pointer"
            >
              {schemeForm.id ? 'Update Scheme' : 'Add Scheme'}
            </button>
          </form>

          <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
            {schemes.map((s) => (
              <div key={s.id} className="p-4 flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-bold text-slate-900">{s.name}</p>
                  <p className="text-xs text-slate-500">Code: {s.code}{s.description ? ` · ${s.description}` : ''}</p>
                </div>
                <button
                  type="button"
                  disabled={togglingId === s.id}
                  onClick={() => handleToggleScheme(s)}
                  className={`min-h-[36px] px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer ${
                    s.isEnabled
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-slate-200 bg-slate-50 text-slate-600'
                  }`}
                >
                  {s.isEnabled ? 'Enabled' : 'Disabled'}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ================= BRANCHES ================= */}
      {tab === 'branches' && (
        <div className="space-y-4">
          <form onSubmit={handleSaveBranch} className="bg-white rounded-2xl border border-slate-200 p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              type="text"
              required
              value={branchForm.name}
              onChange={(e) => setBranchForm({ ...branchForm, name: e.target.value })}
              placeholder="Branch name (e.g. Data Science)"
              className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 text-xs"
            />
            <input
              type="text"
              required
              value={branchForm.code}
              onChange={(e) => setBranchForm({ ...branchForm, code: e.target.value })}
              placeholder="Short code (e.g. DS)"
              className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 text-xs uppercase"
            />
            <button
              type="submit"
              disabled={saving}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#0A66C2] text-white text-xs font-bold cursor-pointer"
            >
              {branchForm.id ? 'Update Branch' : 'Add Branch'}
            </button>
          </form>

          <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
            {branches.map((b) => (
              <div key={b.id} className="p-4 flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-bold text-slate-900">{b.code} — {b.name}</p>
                </div>
                <button
                  type="button"
                  disabled={togglingId === b.id}
                  onClick={() => handleToggleBranch(b)}
                  className={`min-h-[36px] px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer ${
                    b.isEnabled
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-slate-200 bg-slate-50 text-slate-600'
                  }`}
                >
                  {b.isEnabled ? 'Enabled' : 'Disabled'}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ================= SEMESTERS ================= */}
      {tab === 'semesters' && (
        <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
          {semesters.map((sem) => (
            <div key={sem.id} className="p-4 flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-bold text-slate-900">{sem.label}</p>
                <p className="text-xs text-slate-500 capitalize">{sem.parity} semester</p>
              </div>
              <button
                type="button"
                disabled={togglingId === sem.id}
                onClick={() => handleToggleSemester(sem)}
                className={`min-h-[36px] px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer ${
                  sem.isEnabled
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-slate-200 bg-slate-50 text-slate-600'
                }`}
              >
                {sem.isEnabled ? 'Enabled' : 'Disabled'}
              </button>
            </div>
          ))}
        </div>
      )}

      {/* ================= SUBJECTS ================= */}
      {tab === 'subjects' && (
        <div className="space-y-4">
          <form onSubmit={handleSaveSubject} className="bg-white rounded-2xl border border-slate-200 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
            <input
              type="text"
              required
              value={subjectForm.code}
              onChange={(e) => setSubjectForm({ ...subjectForm, code: e.target.value })}
              placeholder="Code (e.g. BCS401)"
              className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 text-xs font-mono uppercase"
            />
            <input
              type="text"
              required
              value={subjectForm.name}
              onChange={(e) => setSubjectForm({ ...subjectForm, name: e.target.value })}
              placeholder="Subject name"
              className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 text-xs"
            />
            <select
              value={subjectForm.schemeId}
              onChange={(e) => setSubjectForm({ ...subjectForm, schemeId: e.target.value })}
              className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs"
            >
              {schemes.map((s) => (
                <option key={s.id} value={s.id}>{s.code}</option>
              ))}
            </select>
            <select
              value={subjectForm.branchId}
              onChange={(e) => setSubjectForm({ ...subjectForm, branchId: e.target.value })}
              className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs"
            >
              {branches.map((b) => (
                <option key={b.id} value={b.id}>{b.code}</option>
              ))}
            </select>
            <select
              value={String(subjectForm.semesterNumber)}
              onChange={(e) => setSubjectForm({ ...subjectForm, semesterNumber: Number(e.target.value) })}
              className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs"
            >
              {semesters.map((s) => (
                <option key={s.id} value={String(s.number)}>Sem {s.number}</option>
              ))}
            </select>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#0A66C2] text-white text-xs font-bold cursor-pointer"
            >
              Add Subject
            </button>
          </form>

          <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
            {subjects.length === 0 ? (
              <p className="p-6 text-xs text-slate-500">No subjects added yet.</p>
            ) : (
              subjects.map((sub) => (
                <div key={sub.id} className={`p-4 flex items-center justify-between gap-3 ${sub.isArchived ? 'opacity-60 bg-slate-50' : ''}`}>
                  <div>
                    <p className="text-sm font-bold text-slate-900">
                      <span className="font-mono text-[#0A66C2] mr-2">{sub.code}</span>
                      {sub.name}
                    </p>
                    <p className="text-xs text-slate-500">
                      {sub.schemeId} · {sub.branchId} · Sem {sub.semesterNumber} ({sub.parity})
                      {sub.isArchived ? ' · Archived' : ''}
                    </p>
                  </div>
                  {!sub.isArchived && (
                    <button
                      type="button"
                      disabled={togglingId === sub.id}
                      onClick={() => handleArchiveSubject(sub)}
                      className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-red-50 hover:text-red-700 text-xs font-bold text-slate-600 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Archive
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
