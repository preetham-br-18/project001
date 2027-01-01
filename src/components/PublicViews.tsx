import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useScroll, useMotionValueEvent } from 'framer-motion';
import {
  Search,
  Award,
  CheckCircle2,
  ArrowRight,
  ShieldCheck,
  Layers,
  Trophy,
  Sparkles,
  TrendingUp,
  Compass,
  Building2,
  Laptop,
  Rotate3d,
  ShoppingBag,
  AlertTriangle,
} from 'lucide-react';
import { DomainItem, PaidProduct, PublicVerifiedDocument } from '../types';
import { dataService } from '../services/dataService';
import { useAuth } from '../contexts/AuthContext';
import { DynamicIcon } from './IconHelper';
import { OpportunitiesPortal } from './OpportunitiesPortal';
import { getSafeThemeColor } from '../utils/domainDocumentThemes';
import { DomainEmblemArt } from './DomainDocumentArtwork';
import { normalizeAndValidateExternalUrl } from '../utils/urlValidation';
import { UserAvatar } from './UserAvatar';
import { useToast } from './ToastProvider';
import { StoreProductCover } from './StoreProductCover';
import { VeieVerifierCard } from './VeieVerifierCard';
import {
  computeDiscountPercentage,
  formatCurrency,
  isProductAvailableForPurchase,
  isStoreProduct,
} from '../utils/pricingUtils';
import { resolveStoreProductSlug } from '../utils/storeRouting';
import {
  AnimatedCounter,
  MagneticButton,
  RevealSection,
  StaggerGrid,
  StaggerItem,
  TiltCard3D,
  VIRINTERN_EASE,
} from './MotionPrimitives';
import type { ShowcaseSceneKind } from './3d/Section3DShowcase';
import { LazyBoundary, lazyWithRetry } from './ResilientLazy';

const Hero3DScene = lazyWithRetry(() => import('./Hero3DScene'));
const Section3DShowcase = lazyWithRetry(() => import('./3d/Section3DShowcase'));

const HeroStaticFallback: React.FC = () => (
  <div className="relative w-full h-[340px] sm:h-[400px] lg:h-[460px] flex items-center justify-center rounded-2xl border border-sky-400/20 vi-navy-glass p-8 overflow-hidden">
    <div className="relative flex flex-col items-center gap-4 text-center max-w-xs">
      <div className="w-24 h-24 rounded-3xl bg-gradient-to-br from-[#0A66C2] to-[#06B6D4] shadow-xl flex items-center justify-center text-white">
        <Layers className="w-11 h-11" />
      </div>
      <div className="space-y-1.5">
        <p className="text-sm font-bold text-white">AI Neural Skill &amp; Talent Engine</p>
        <p className="text-xs text-slate-300 leading-relaxed">
          5-milestone structured virtual internships evaluated with AI rubrics, verifiable credentials, and partner hiring.
        </p>
      </div>
      <div className="flex items-center gap-4 text-[11px] font-semibold text-sky-300">
        <span className="inline-flex items-center gap-1">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" /> Rubric Verified
        </span>
        <span className="inline-flex items-center gap-1">
          <Award className="w-3.5 h-3.5 text-sky-400" /> Public IDs
        </span>
      </div>
    </div>
  </div>
);

interface PlatformChapter {
  id: Exclude<ShowcaseSceneKind, 'certificate'>;
  number: string;
  label: string;
  title: string;
  description: string;
  highlights: string[];
  icon: React.ReactNode;
}

const PLATFORM_CHAPTERS: PlatformChapter[] = [
  {
    id: 'internship',
    number: '01',
    label: 'Internship Workspace',
    title: 'Interactive Milestone Studio & Task Checklists',
    description:
      'Every intern receives a personalized 30-day workspace with structured deliverables, real-time submission tracking, offer letter generation, and sequential milestone unlocks.',
    highlights: ['Official Offer Letter', '5 Guided Deliverables', 'Live Verification Status'],
    icon: <Laptop className="w-4 h-4" />,
  },
  {
    id: 'skills',
    number: '02',
    label: 'Skill Assessment',
    title: 'Evidence-Based Rubric Competency Rings',
    description:
      'Every submitted repository and live deployment undergoes server-side rubric evaluation and mentor verification. Clear the 70% mastery bar at each stage to unlock the next tier.',
    highlights: ['70/100 Passing Threshold', 'Repository & Demo Checks', 'Actionable Feedback'],
    icon: <ShieldCheck className="w-4 h-4" />,
  },
  {
    id: 'talent',
    number: '03',
    label: 'Talent Discovery',
    title: 'Verified Cohort Mesh for Partner Recruiters',
    description:
      'Verified engineering candidates surface in an interactive discovery hub ranked by difficulty-weighted points, evaluated task scores, and portfolio proof.',
    highlights: ['Consent-Controlled Profiles', 'Verified Task Averages', 'Instant Shortlisting'],
    icon: <Compass className="w-4 h-4" />,
  },
  {
    id: 'career',
    number: '04',
    label: 'Career Growth',
    title: 'Five-Stage Ascension to Capstone Certification',
    description:
      'Progress step by step from Week 1 onboarding through architecture, dynamic APIs, CI/CD security, and enterprise capstone delivery with cohort points at each milestone.',
    highlights: ['+20% Progress Per Task', 'Difficulty-Weighted Points', 'Honor Badges'],
    icon: <TrendingUp className="w-4 h-4" />,
  },
  {
    id: 'company',
    number: '05',
    label: 'Corporate Hiring',
    title: 'Direct Hiring Hub for Verified Employers',
    description:
      'Approved partner companies publish moderated internships and full-time roles, review applicant portfolios, and schedule interviews directly inside VirIntern.',
    highlights: ['Admin-Verified Partners', 'Structured Applicant Pipeline', 'Interview Scheduling'],
    icon: <Building2 className="w-4 h-4" />,
  },
];

export const LandingView: React.FC<{
  onOpenAuth: (mode?: 'login' | 'register') => void;
  onExploreDomains: () => void;
  onVerifyId: () => void;
  onOpenStore?: () => void;
  onOpenStoreProduct?: (productSlug: string) => void;
}> = ({ onOpenAuth, onExploreDomains, onVerifyId, onOpenStore, onOpenStoreProduct }) => {
  const [domains, setDomains] = useState<DomainItem[]>([]);
  const [storeProducts, setStoreProducts] = useState<PaidProduct[]>([]);
  const [activeChapter, setActiveChapter] =
    useState<Exclude<ShowcaseSceneKind, 'certificate'>>('internship');
  const [skillTier, setSkillTier] = useState<number>(0);

  const heroSectionRef = useRef<HTMLElement | null>(null);
  const heroScrollProgressRef = useRef<number>(0);
  const chapterRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const { scrollYProgress: heroScrollProgress } = useScroll({
    target: heroSectionRef,
    offset: ['start start', 'end start'],
  });

  useMotionValueEvent(heroScrollProgress, 'change', (latest) => {
    heroScrollProgressRef.current = latest;
  });

  useEffect(() => {
    dataService.getDomains().then(setDomains);
    const unsubStore = dataService.subscribePaidProducts((list) => {
      const publicStoreItems = (list || [])
        .filter((p) => isProductAvailableForPurchase(p) && isStoreProduct(p))
        .sort((a, b) => (a.displayOrder ?? 999) - (b.displayOrder ?? 999));
      setStoreProducts(publicStoreItems);
    }, false);
    return () => unsubStore();
  }, []);

  // Scroll-linked sticky chapter synchronization on desktop
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const chapterId = entry.target.getAttribute('data-chapter-id') as
              | Exclude<ShowcaseSceneKind, 'certificate'>
              | null;
            if (chapterId) setActiveChapter(chapterId);
          }
        }
      },
      { rootMargin: '-38% 0px -45% 0px', threshold: 0.05 }
    );

    Object.values(chapterRefs.current).forEach((el) => {
      if (el) observer.observe(el);
    });

    return () => observer.disconnect();
  }, []);

  const activeChapterMeta =
    PLATFORM_CHAPTERS.find((c) => c.id === activeChapter) || PLATFORM_CHAPTERS[0];

  return (
    <div className="space-y-20 overflow-x-clip">
      {/* HERO SECTION: Deep Navy AI Neural Stage */}
      <section
        ref={heroSectionRef}
        className="relative vi-navy-stage text-white border-b border-sky-400/15 overflow-hidden"
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 sm:py-16 lg:py-20 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, ease: VIRINTERN_EASE }}
            className="lg:col-span-6 space-y-6"
          >
            <p className="text-xs font-bold uppercase tracking-wider text-sky-400">
              AI-Powered Internship, Assessment &amp; Talent Discovery
            </p>
            <h1 className="text-3xl sm:text-5xl font-extrabold text-white leading-[1.1] tracking-tight text-balance">
              Build Verified Engineering Portfolios &amp; Connect with Partner Hiring
            </h1>
            <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-xl">
              Enroll in a specialized 30-day technical track, deliver five sequential real-world
              milestones scored by mentors and AI rubrics, earn cohort points, and publish
              verifiable credentials.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <MagneticButton
                type="button"
                onClick={() => onOpenAuth('register')}
                className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-gradient-to-r from-[#0A66C2] to-[#0284C7] hover:from-[#0284C7] hover:to-[#06B6D4] text-white font-semibold text-sm shadow-lg shadow-sky-950/50 transition-all cursor-pointer whitespace-nowrap"
              >
                Start Free Internship
                <ArrowRight className="w-4 h-4" />
              </MagneticButton>
              <button
                type="button"
                onClick={onExploreDomains}
                className="px-6 py-3 rounded-full border border-sky-300/30 bg-white/5 hover:bg-white/10 text-white font-semibold text-sm transition-colors cursor-pointer tabular-nums whitespace-nowrap"
              >
                Explore {domains.length > 0 ? <AnimatedCounter value={domains.length} /> : ''} Tracks
              </button>
              <button
                type="button"
                onClick={onVerifyId}
                className="px-3 py-3 text-sm font-semibold text-sky-300 hover:text-white transition-colors cursor-pointer whitespace-nowrap"
              >
                Verify Credential ID
              </button>
            </div>

            <div className="pt-2 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs font-medium text-slate-400">
              <span>5 Sequential Milestones</span>
              <span className="text-slate-600" aria-hidden="true">·</span>
              <span>70% Rubric Pass Bar</span>
              <span className="text-slate-600" aria-hidden="true">·</span>
              <span>Verified Partner Hiring</span>
            </div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, scale: 0.97 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.55, delay: 0.08, ease: VIRINTERN_EASE }}
            className="lg:col-span-6 space-y-2.5"
          >
            <LazyBoundary
              fallback={
                <div className="w-full h-[340px] sm:h-[400px] lg:h-[460px] rounded-2xl border border-sky-400/20 vi-navy-glass" />
              }
              errorFallback={<HeroStaticFallback />}
            >
              <Hero3DScene scrollProgressRef={heroScrollProgressRef} />
            </LazyBoundary>
            <div className="flex items-center justify-between text-[11px] text-slate-400 px-1">
              <span className="inline-flex items-center gap-1.5">
                <Rotate3d className="w-3.5 h-3.5 text-sky-400" />
                Drag or hover to inspect the 3D AI Neural Skill Core
              </span>
              <span className="tabular-nums text-sky-300 font-medium">
                {domains.length > 0 ? `${domains.length} Active Tracks` : 'Live 3D Stage'}
              </span>
            </div>
          </motion.div>
        </div>
      </section>

      {/* STICKY 3D ARCHITECTURE WALKTHROUGH (Sections A, B, C, D, E) */}
      <section id="about-virintern" className="max-w-7xl mx-auto px-4 sm:px-6 space-y-8 scroll-mt-24">
        <RevealSection className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="max-w-2xl space-y-2">
            <p className="text-xs font-bold uppercase tracking-wider text-[#0A66C2]">
              Interactive Platform Architecture
            </p>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight text-balance">
              Five Integrated Engines Powering Every Virtual Internship
            </h2>
            <p className="text-sm text-slate-600">
              Scroll through each module or select a stage below to inspect its interactive 3D architecture.
            </p>
          </div>

          {/* Mobile / Quick Stage Switcher */}
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Platform 3D sections">
            {PLATFORM_CHAPTERS.map((chap) => {
              const active = activeChapter === chap.id;
              return (
                <button
                  key={chap.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveChapter(chap.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-[#0A66C2] text-white shadow-xs'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {chap.icon}
                  <span>{chap.label}</span>
                </button>
              );
            })}
          </div>
        </RevealSection>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left Column: Sticky 3D Viewport on Desktop, Top on Mobile */}
          <div className="lg:col-span-6 lg:sticky lg:top-24 space-y-3">
            <LazyBoundary
              fallback={
                <div className="w-full h-[320px] sm:h-[380px] lg:h-[430px] rounded-2xl vi-navy-stage border border-sky-400/20" />
              }
              errorFallback={
                <div className="w-full h-[320px] sm:h-[380px] lg:h-[430px] rounded-2xl vi-navy-stage border border-sky-400/20 flex flex-col items-center justify-center text-center p-6">
                  <div className="w-14 h-14 rounded-2xl bg-sky-500/15 border border-sky-400/30 flex items-center justify-center text-sky-300 mb-3">
                    {activeChapterMeta.icon}
                  </div>
                  <p className="text-sm font-bold text-white">{activeChapterMeta.title}</p>
                  <p className="text-xs text-slate-300 mt-1 max-w-xs">{activeChapterMeta.description}</p>
                </div>
              }
            >
              <Section3DShowcase
                kind={activeChapter}
                focusTier={skillTier}
                ariaLabel={`Interactive 3D scene for ${activeChapterMeta.label}`}
                className="h-[320px] sm:h-[380px] lg:h-[430px]"
              />
            </LazyBoundary>

            {/* Interactive Controls synced cleanly below the canvas (no backdrop-blur over WebGL) */}
            <div className="vi-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#0A66C2]">
                  {activeChapterMeta.number}. {activeChapterMeta.label}
                </p>
                <p className="text-xs text-slate-600 truncate mt-0.5">{activeChapterMeta.title}</p>
              </div>
              {activeChapter === 'skills' ? (
                <div className="flex items-center gap-1.5">
                  {(['70% Pass', '85% Merit', '100% Capstone'] as const).map((tierLabel, idx) => (
                    <button
                      key={tierLabel}
                      type="button"
                      onClick={() => setSkillTier(idx)}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                        skillTier === idx
                          ? 'bg-[#0A66C2] text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {tierLabel}
                    </button>
                  ))}
                </div>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
                  <Rotate3d className="w-3.5 h-3.5 text-[#0A66C2]" />
                  Drag to rotate 3D model
                </span>
              )}
            </div>
          </div>

          {/* Right Column: Scroll Story Chapters */}
          <div className="lg:col-span-6 space-y-5">
            {PLATFORM_CHAPTERS.map((chap) => {
              const isSelected = activeChapter === chap.id;
              return (
                <div
                  key={chap.id}
                  data-chapter-id={chap.id}
                  ref={(el) => {
                    chapterRefs.current[chap.id] = el;
                  }}
                  onClick={() => setActiveChapter(chap.id)}
                  className={`rounded-2xl p-6 transition-all cursor-pointer border ${
                    isSelected
                      ? 'bg-white border-[#0A66C2] ring-2 ring-blue-100 shadow-md'
                      : 'vi-card-interactive'
                  }`}
                >
                  <div className="flex items-center justify-between gap-3 mb-2">
                    <span className="text-xs font-bold text-[#0A66C2] tabular-nums">
                      {chap.number}. {chap.label}
                    </span>
                    <div
                      className={`w-8 h-8 rounded-xl flex items-center justify-center transition-colors ${
                        isSelected
                          ? 'bg-[#0A66C2] text-white'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {chap.icon}
                    </div>
                  </div>
                  <h3 className="text-lg font-bold text-slate-900">{chap.title}</h3>
                  <p className="text-xs sm:text-sm text-slate-600 leading-relaxed mt-2">
                    {chap.description}
                  </p>
                  <div className="mt-4 pt-3 border-t border-slate-100 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-semibold text-slate-700">
                    {chap.highlights.map((h, i) => (
                      <React.Fragment key={h}>
                        {i > 0 && <span className="text-slate-300" aria-hidden="true">·</span>}
                        <span>{h}</span>
                      </React.Fragment>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* SECTION F: 3D OPTICAL-GLASS VERIFIED CERTIFICATE SHOWCASE */}
      <section className="vi-navy-stage text-white py-14 sm:py-16 border-y border-sky-400/15">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <RevealSection className="lg:col-span-5 space-y-5">
            <p className="text-xs font-bold uppercase tracking-wider text-sky-400">
              Tamper-Resistant Public Credentials
            </p>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight text-balance">
              Official 3D Completion &amp; Appreciation Certificates
            </h2>
            <p className="text-sm text-slate-300 leading-relaxed">
              Once all 5 milestones reach 100% administrator verification, VirIntern issues unique
              publicly verifiable Completion &amp; Appreciation certificates tied to your submitted
              engineering evidence.
            </p>
            <div className="space-y-2.5 text-xs sm:text-sm text-slate-200 pt-1">
              <div className="flex items-center gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>Unique Credential ID (e.g. VI-2026-ENG-104928)</span>
              </div>
              <div className="flex items-center gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>Instant public verification portal for employers &amp; universities</span>
              </div>
              <div className="flex items-center gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>Print-ready PDF layout with mentorship board signatory</span>
              </div>
            </div>
            <div className="pt-2 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={onVerifyId}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-white text-slate-900 hover:bg-slate-100 text-xs sm:text-sm font-bold transition-colors cursor-pointer whitespace-nowrap"
              >
                <Award className="w-4 h-4 text-[#0A66C2]" />
                Verify a Credential ID
              </button>
            </div>
          </RevealSection>

          <RevealSection delay={0.08} className="lg:col-span-7">
            <LazyBoundary
              fallback={
                <div className="w-full h-[320px] sm:h-[380px] rounded-2xl vi-navy-glass border border-sky-400/20" />
              }
              errorFallback={
                <div className="w-full h-[320px] sm:h-[380px] lg:h-[410px] rounded-2xl vi-navy-glass border border-sky-400/20 flex flex-col items-center justify-center text-center p-6">
                  <div className="w-16 h-16 rounded-2xl bg-sky-500/10 border border-sky-400/25 flex items-center justify-center mb-3">
                    <Award className="w-9 h-9 text-sky-400" />
                  </div>
                  <p className="text-sm font-bold text-white">Publicly Verifiable Credentials</p>
                  <p className="text-xs text-slate-300 mt-1 max-w-xs">
                    Unique certificate IDs backed by completed milestone deliverables.
                  </p>
                </div>
              }
            >
              <Section3DShowcase
                kind="certificate"
                ariaLabel="Interactive 3D VirIntern Optical-Glass Certificate Showcase"
                className="h-[320px] sm:h-[380px] lg:h-[410px]"
              />
            </LazyBoundary>
          </RevealSection>
        </div>
      </section>

      {/* BENTO ARCHITECTURE SHOWCASE WITH 3D TILT CARDS */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 space-y-6">
        <RevealSection className="max-w-2xl space-y-1.5">
          <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
            Designed Around Verified Output
          </h2>
          <p className="text-sm text-slate-600">
            Every progression tier translates shipped deliverables into measurable recruiter signals.
          </p>
        </RevealSection>

        <StaggerGrid className="grid grid-cols-1 md:grid-cols-12 gap-4">
          <StaggerItem className="md:col-span-7">
            <TiltCard3D className="h-full vi-card-interactive rounded-2xl p-6 flex flex-col justify-between gap-4">
              <div className="space-y-2.5">
                <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-200/70 text-[#0A66C2] flex items-center justify-center">
                  <Layers className="w-5 h-5" />
                </div>
                <h3 className="text-lg font-bold text-slate-900">
                  5-Milestone Sequential Engineering Track
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  Start with official offer-letter onboarding and progress through architecture,
                  dynamic integrations, testing, and an enterprise capstone deployment.
                </p>
              </div>
              <p className="text-xs font-semibold text-[#0A66C2] tabular-nums">
                +20% verified progress per milestone
              </p>
            </TiltCard3D>
          </StaggerItem>

          <StaggerItem className="md:col-span-5">
            <TiltCard3D className="h-full vi-card-interactive rounded-2xl p-6 flex flex-col justify-between gap-4">
              <div className="space-y-2.5">
                <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200/70 text-[#057642] flex items-center justify-center">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <h3 className="text-lg font-bold text-slate-900">Mentor + AI Rubric Review</h3>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  Submit your repository and live demo for structured server-side rubric review and
                  official administrator verification.
                </p>
              </div>
              <p className="text-xs font-semibold text-[#057642] tabular-nums">
                Minimum passing bar: 70/100
              </p>
            </TiltCard3D>
          </StaggerItem>

          <StaggerItem className="md:col-span-5">
            <TiltCard3D className="h-full vi-card-interactive rounded-2xl p-6 flex flex-col justify-between gap-4">
              <div className="space-y-2.5">
                <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200/70 text-amber-600 flex items-center justify-center">
                  <Trophy className="w-5 h-5" />
                </div>
                <h3 className="text-lg font-bold text-slate-900">Verified Cohort Leaderboard</h3>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  Difficulty-weighted scores and earned badges rank top performers for verified
                  hiring partners.
                </p>
              </div>
              <p className="text-xs font-semibold text-amber-700">Live cohort ranking</p>
            </TiltCard3D>
          </StaggerItem>

          <StaggerItem className="md:col-span-7">
            <TiltCard3D className="h-full vi-card-interactive rounded-2xl p-6 flex flex-col justify-between gap-4">
              <div className="space-y-2.5">
                <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-200/70 text-indigo-600 flex items-center justify-center">
                  <Award className="w-5 h-5" />
                </div>
                <h3 className="text-lg font-bold text-slate-900">
                  Public Credential IDs &amp; Partner Opportunities
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  Receive unique verifiable Completion &amp; Appreciation certificates plus direct access
                  to curated internships and full-time roles from approved companies.
                </p>
              </div>
              <p className="text-xs font-semibold text-indigo-700">Instant public verification</p>
            </TiltCard3D>
          </StaggerItem>
        </StaggerGrid>
      </section>

      {/* FEATURED DOMAINS */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 space-y-6">
        <RevealSection className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-2xl font-extrabold text-slate-900 tracking-tight">
              Popular Internship Tracks
            </h2>
            <p className="text-sm text-slate-600 mt-1">
              Curated industry tracks aligned to modern engineering and product teams
            </p>
          </div>
          <button
            type="button"
            onClick={onExploreDomains}
            className="text-sm font-semibold text-[#0A66C2] hover:underline cursor-pointer"
          >
            View All Tracks →
          </button>
        </RevealSection>

        <StaggerGrid className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {domains.slice(0, 6).map((dom) => (
            <StaggerItem key={dom.id}>
              <TiltCard3D
                onClick={onExploreDomains}
                className="h-full vi-card-interactive rounded-2xl p-5 space-y-3 cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <div
                    className={`w-10 h-10 rounded-xl bg-gradient-to-br ${dom.color} text-white flex items-center justify-center shadow-2xs`}
                  >
                    <DynamicIcon name={dom.icon} className="w-5 h-5" />
                  </div>
                  <span className="text-xs font-semibold text-slate-500 tabular-nums">
                    {dom.durationDays} Days · 5 Milestones
                  </span>
                </div>
                <h3 className="font-bold text-base text-slate-900">{dom.name}</h3>
                <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                  {dom.description}
                </p>
              </TiltCard3D>
            </StaggerItem>
          ))}
        </StaggerGrid>
      </section>

      {/* OFFICIAL VIRINTERN DIGITAL STORE SHOWCASE */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 space-y-6">
        <RevealSection className="flex flex-wrap items-end justify-between gap-3">
          <div className="space-y-1">
            <p className="text-xs font-bold uppercase tracking-wider text-[#0A66C2]">
              Official Digital Store
            </p>
            <h2 className="text-2xl font-extrabold text-slate-900 tracking-tight">
              VirIntern Career Playbooks &amp; Interview Ebooks
            </h2>
            <p className="text-sm text-slate-600">
              Curated study kits and technical handbooks with instant Google Drive delivery after verified Razorpay payment
            </p>
          </div>
          {onOpenStore && (
            <button
              type="button"
              onClick={onOpenStore}
              className="text-sm font-semibold text-[#0A66C2] hover:underline cursor-pointer whitespace-nowrap"
            >
              Visit Official Store →
            </button>
          )}
        </RevealSection>

        {storeProducts.length > 0 ? (
          <StaggerGrid className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {storeProducts.slice(0, 3).map((prod) => {
              const slug = resolveStoreProductSlug(prod);
              const discountPct = computeDiscountPercentage(prod.originalPrice, prod.sellingPrice);
              return (
                <StaggerItem key={prod.id} className="h-full">
                  <TiltCard3D
                    onClick={() => (onOpenStoreProduct ? onOpenStoreProduct(slug) : onOpenStore?.())}
                    className="h-full bg-white rounded-2xl border border-slate-200/90 shadow-xs hover:shadow-lg transition-shadow flex flex-col overflow-hidden cursor-pointer"
                  >
                    <div className="p-3 pb-0">
                      <StoreProductCover product={prod} size="md" />
                    </div>
                    <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-500">
                          <span className="font-bold uppercase tracking-wider text-[#0A66C2] truncate">
                            {prod.category}
                          </span>
                          {prod.digitalFormat && (
                            <span className="truncate">{prod.digitalFormat}</span>
                          )}
                        </div>
                        <h3 className="text-base font-extrabold text-slate-900 leading-snug line-clamp-2">
                          {prod.name}
                        </h3>
                        <p className="text-xs text-slate-600 leading-relaxed line-clamp-2">
                          {prod.subtitle || prod.description}
                        </p>
                      </div>

                      <div className="pt-3.5 border-t border-slate-100 flex items-center justify-between gap-3">
                        <div className="flex items-baseline gap-2 tabular-nums">
                          <span className="text-lg font-extrabold text-slate-900">
                            {formatCurrency(prod.sellingPrice, prod.currency)}
                          </span>
                          {prod.originalPrice > prod.sellingPrice && (
                            <span className="text-xs text-slate-400 line-through">
                              {formatCurrency(prod.originalPrice, prod.currency)}
                            </span>
                          )}
                          {discountPct > 0 && (
                            <span className="text-[11px] font-bold text-emerald-700">
                              {Math.round(discountPct)}% OFF
                            </span>
                          )}
                        </div>
                        <span className="text-xs font-bold text-[#0A66C2] whitespace-nowrap">
                          View Edition →
                        </span>
                      </div>
                    </div>
                  </TiltCard3D>
                </StaggerItem>
              );
            })}
          </StaggerGrid>
        ) : (
          <div className="vi-card rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="w-11 h-11 rounded-xl bg-blue-50 border border-blue-200/70 text-[#0A66C2] flex items-center justify-center shrink-0">
                <ShoppingBag className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Explore VirIntern Digital Publications
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  Interview preparation guides, system design playbooks, and verified study kits hosted directly inside VirIntern.
                </p>
              </div>
            </div>
            {onOpenStore && (
              <button
                type="button"
                onClick={onOpenStore}
                className="px-5 py-2.5 rounded-xl bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                Open VirIntern Store
              </button>
            )}
          </div>
        )}
      </section>

      {/* BOTTOM CONVERSION BANNER */}
      <RevealSection className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="rounded-3xl vi-navy-stage border border-sky-400/20 text-white p-8 sm:p-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-2 max-w-xl">
            <p className="text-xs font-bold uppercase tracking-wider text-sky-400 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5" /> Ready to Ship Real Projects
            </p>
            <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-balance">
              Launch your structured virtual internship today
            </h2>
            <p className="text-sm text-slate-300">
              Join as an intern to build verified proof-of-work, or register your organization to
              recruit top cohort performers.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <MagneticButton
              type="button"
              onClick={() => onOpenAuth('register')}
              className="px-6 py-3 rounded-full bg-white text-slate-900 hover:bg-slate-100 text-sm font-bold transition-colors cursor-pointer whitespace-nowrap"
            >
              Create Free Account
            </MagneticButton>
            <button
              type="button"
              onClick={() => onOpenAuth('login')}
              className="px-5 py-3 rounded-full border border-sky-300/30 hover:bg-white/10 text-white text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              Sign In
            </button>
          </div>
        </div>
      </RevealSection>
    </div>
  );
};

export const DomainsCatalogView: React.FC<{
  onStartTrack: (domain: DomainItem) => void;
}> = ({ onStartTrack }) => {
  const [domains, setDomains] = useState<DomainItem[]>([]);
  const [search, setSearch] = useState('');

  useEffect(() => {
    const unsub = dataService.subscribeDomains(setDomains);
    return () => unsub();
  }, []);

  const filtered = domains.filter(
    (d) =>
      d.isActive &&
      (d.name.toLowerCase().includes(search.toLowerCase()) ||
        d.description.toLowerCase().includes(search.toLowerCase()) ||
        (d.tags || []).some((t) => t.toLowerCase().includes(search.toLowerCase())))
  );

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="vi-card rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight tabular-nums">
            Virtual Internship Domains ({filtered.length})
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Select any track to begin your 1-month structured virtual internship
          </p>
        </div>
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search tracks or skills..."
            className="w-full pl-10 pr-3.5 py-2.5 rounded-full border border-slate-200 text-xs focus:border-[#0A66C2]"
          />
        </div>
      </div>

      <StaggerGrid className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {filtered.map((dom) => (
          <StaggerItem key={dom.id}>
            <TiltCard3D className="h-full vi-card-interactive rounded-2xl p-5 flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div
                    className={`w-10 h-10 rounded-xl bg-gradient-to-br ${dom.color} text-white flex items-center justify-center`}
                  >
                    <DynamicIcon name={dom.icon} className="w-5 h-5" />
                  </div>
                  <span className="text-xs font-semibold text-slate-500 tabular-nums">
                    {dom.durationDays} Days · 5 Tasks
                  </span>
                </div>
                <h3 className="font-bold text-base text-slate-900">{dom.name}</h3>
                <p className="text-xs text-slate-600 leading-relaxed">{dom.description}</p>
                {dom.tags && dom.tags.length > 0 && (
                  <p className="text-[11px] font-medium text-slate-500">
                    {dom.tags.join(' · ')}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => onStartTrack(dom)}
                className="w-full py-2.5 rounded-full bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                Enroll in {dom.name}
              </button>
            </TiltCard3D>
          </StaggerItem>
        ))}
      </StaggerGrid>
    </div>
  );
};

export const CertificateVerifyView: React.FC = () => {
  const [certId, setCertId] = useState('');
  const [result, setResult] = useState<PublicVerifiedDocument | null>(null);
  const [searched, setSearched] = useState(false);
  const [searchedQuery, setSearchedQuery] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const runLookup = async (idToCheck: string) => {
    const clean = idToCheck.trim();
    setCertId(clean);
    if (!clean) {
      setResult(null);
      setSearched(false);
      setSearchedQuery('');
      setValidationError('Please enter a certificate or offer letter verification ID.');
      return;
    }
    setValidationError(null);
    setLoading(true);
    setSearched(false);
    setResult(null);
    setSearchedQuery(clean);
    try {
      const verified = await dataService.verifyPublicDocument(clean);
      setResult(verified);
      setSearched(true);
    } catch {
      setResult(null);
      setSearched(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const verifyParam = params.get('verify');
    if (verifyParam && verifyParam.trim()) {
      setCertId(verifyParam.trim());
      runLookup(verifyParam.trim());
    }
  }, []);

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    await runLookup(certId);
  };

  const accentHex = getSafeThemeColor(result?.theme?.primaryColor, '#0A66C2');
  const secondaryHex = getSafeThemeColor(result?.theme?.secondaryColor, '#06B6D4');
  const surfaceHex = getSafeThemeColor(result?.theme?.surfaceTint, '#EFF6FF');
  const isRevoked = Boolean(result && (result.status === 'revoked' || !result.authenticityVerified));

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10 space-y-6">
      <div className="vi-card rounded-2xl p-6 sm:p-8 space-y-5">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-blue-50 border border-blue-200/70 text-[#0A66C2] flex items-center justify-center shrink-0">
            <Award className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-slate-900 tracking-tight">
              Public Credential &amp; Offer Verification
            </h1>
            <p className="text-xs text-slate-600 mt-0.5">
              Verify the authenticity of any VirIntern Offer Letter, Completion Certificate, or Appreciation Letter
            </p>
          </div>
        </div>

        <form onSubmit={handleVerify} noValidate className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="text"
            value={certId}
            onChange={(e) => {
              setCertId(e.target.value);
              if (validationError) setValidationError(null);
            }}
            placeholder="Enter Document ID (e.g. VI-CERT-2026-AIML-104928 or VI-OFF-2026-WEB-481203)"
            aria-label="Certificate or Offer Letter Verification ID"
            className="flex-1 px-4 py-2.5 rounded-full border border-slate-200 text-sm font-mono focus:border-[#0A66C2]"
          />
          <button
            type="submit"
            disabled={loading}
            className="px-6 py-2.5 rounded-full bg-[#0A66C2] hover:bg-[#004182] text-white text-sm font-semibold transition-colors cursor-pointer disabled:opacity-60"
          >
            {loading ? 'Verifying...' : 'Verify'}
          </button>
        </form>

        {validationError && (
          <div
            role="alert"
            className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs font-medium text-amber-800 flex items-center gap-2"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
            <span>{validationError}</span>
          </div>
        )}

        {searched && !result && (
          <div
            role="status"
            className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1"
          >
            <p className="font-bold">No certificate or offer letter found.</p>
            <p className="text-amber-800">
              No matching VirIntern credential or offer letter was found for &ldquo;{searchedQuery}&rdquo;. Please check the ID for typos and try again.
            </p>
          </div>
        )}

        <AnimatePresence>
          {result && (
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.25, ease: VIRINTERN_EASE }}
              className="space-y-4"
            >
              <div
                style={{
                  backgroundColor: !isRevoked ? surfaceHex : '#FEF2F2',
                  borderColor: !isRevoked ? secondaryHex : '#FECACA',
                }}
                className="p-5 sm:p-6 rounded-2xl border space-y-4 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    {result.theme && (
                      <div className="w-10 h-10 rounded-xl bg-white border border-slate-200 p-1.5 shrink-0">
                        <DomainEmblemArt
                          emblemKey={result.theme.emblemKey}
                          primaryColor={accentHex}
                          secondaryColor={secondaryHex}
                          className="w-full h-full"
                        />
                      </div>
                    )}
                    <div>
                      <span
                        className={`inline-flex items-center gap-1.5 font-bold text-sm ${
                          !isRevoked ? 'text-[#057642]' : 'text-red-700'
                        }`}
                      >
                        {!isRevoked ? (
                          <CheckCircle2 className="w-4 h-4" />
                        ) : (
                          <AlertTriangle className="w-4 h-4" />
                        )}
                        {!isRevoked
                          ? 'Authentic VirIntern Credential (VALID)'
                          : 'Document Revoked'}
                      </span>
                      <p className="text-[11px] text-slate-600 mt-0.5">
                        {result.documentTypeLabel} · Template v{result.templateVersion}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`px-3 py-1 rounded-full font-bold uppercase tracking-wider text-[11px] ${
                      !isRevoked
                        ? 'bg-emerald-600 text-white'
                        : 'bg-red-600 text-white'
                    }`}
                  >
                    {result.status.toUpperCase()}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3 border-t border-slate-200/80">
                  <div>
                    <p className="text-[10px] uppercase tracking-wider font-semibold text-slate-500">
                      Verification ID
                    </p>
                    <p className="font-mono font-bold text-slate-900 mt-0.5 tabular-nums">
                      {result.documentId}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase tracking-wider font-semibold text-slate-500">
                      Recipient Full Name
                    </p>
                    <p className="font-bold text-slate-900 mt-0.5">{result.studentName}</p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase tracking-wider font-semibold text-slate-500">
                      Document Type
                    </p>
                    <p className="font-semibold text-slate-800 mt-0.5">{result.documentTypeLabel}</p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase tracking-wider font-semibold text-slate-500">
                      Issuing Organization
                    </p>
                    <p className="font-semibold text-slate-800 mt-0.5">
                      {result.issuingOrganization || 'VirIntern'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase tracking-wider font-semibold text-slate-500">
                      Internship Domain &amp; Role
                    </p>
                    <p style={{ color: accentHex }} className="font-bold mt-0.5">
                      {result.domainName} ({result.roleTitle})
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase tracking-wider font-semibold text-slate-500">
                      Issue Date &amp; Duration
                    </p>
                    <p className="font-semibold text-slate-800 mt-0.5 tabular-nums">
                      {result.issueDate} · {result.durationLabel}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase tracking-wider font-semibold text-slate-500">
                      Student Identifier
                    </p>
                    <p className="font-mono font-semibold text-slate-800 mt-0.5 tabular-nums">
                      {result.studentIdentifier}
                    </p>
                  </div>
                  {result.grade && (
                    <div>
                      <p className="text-[10px] uppercase tracking-wider font-semibold text-slate-500">
                        Standing / Grade
                      </p>
                      <p className="font-semibold text-slate-800 mt-0.5">{result.grade}</p>
                    </div>
                  )}
                </div>

                {isRevoked && (
                  <div className="p-3 rounded-xl bg-white border border-red-200 text-red-700 font-medium">
                    Document Revoked: {result.revokedReason || 'This credential has been revoked by a VirIntern administrator.'}
                  </div>
                )}
              </div>

              {!isRevoked && result.documentType !== 'offer_letter' && (
                <LazyBoundary fallback={null}>
                  <Section3DShowcase
                    kind="certificate"
                    ariaLabel={`3D Preview of verified credential for ${result.studentName}`}
                    className="h-[260px] sm:h-[300px]"
                    certificateMeta={{
                      recipient: result.studentName,
                      domain: result.domainName,
                      certId: result.documentId,
                    }}
                  />
                </LazyBoundary>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <VeieVerifierCard
        initialCredentialId={
          certId.trim().toUpperCase().startsWith('VI-VEIE-') ? certId.trim() : ''
        }
      />
    </div>
  );
};

export const OpportunitiesView: React.FC<{
  initialView?: 'browse' | 'applications';
}> = ({ initialView }) => {
  return <OpportunitiesPortal initialView={initialView} />;
};

export const ProfileSettingsView: React.FC = () => {
  const { user, isAdmin, updateLocalUser } = useAuth();
  const { showToast } = useToast();
  const [name, setName] = useState(user?.name || '');
  const [bio, setBio] = useState(user?.bio || '');
  const [skillsText, setSkillsText] = useState((user?.skills || []).join(', '));
  const [githubProfileUrl, setGithubProfileUrl] = useState(user?.githubProfileUrl || '');
  const [linkedinProfileUrl, setLinkedinProfileUrl] = useState(user?.linkedinProfileUrl || '');
  const [resumeUrl, setResumeUrl] = useState(user?.resumeUrl || '');
  const [consentShareProfile, setConsentShareProfile] = useState(
    user?.consentShareProfile !== false
  );
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState('');

  useEffect(() => {
    if (!user) return;
    setName(user.name || '');
    setBio(user.bio || '');
    setSkillsText((user.skills || []).join(', '));
    setGithubProfileUrl(user.githubProfileUrl || '');
    setLinkedinProfileUrl(user.linkedinProfileUrl || '');
    setResumeUrl(user.resumeUrl || '');
    setConsentShareProfile(user.consentShareProfile !== false);
  }, [user?.uid]);

  if (!user) return null;

  const isStudent = !isAdmin && user.role !== 'company';

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveError('');
    setSaving(true);
    try {
      let validResume = '';
      if (isStudent && resumeUrl.trim()) {
        const check = normalizeAndValidateExternalUrl(resumeUrl);
        if (!check.valid || !check.normalizedUrl) {
          setSaveError(check.reason || 'Resume link must be a valid https:// or http:// URL.');
          return;
        }
        validResume = check.normalizedUrl;
      }

      const updated = {
        ...user,
        name: name.trim() || user.name,
        ...(isStudent
          ? {
              bio: bio.trim(),
              skills: skillsText
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean),
              githubProfileUrl: githubProfileUrl.trim(),
              linkedinProfileUrl: linkedinProfileUrl.trim(),
              ...(validResume ? { resumeUrl: validResume } : { resumeUrl: '' }),
              consentShareProfile,
            }
          : {}),
        updatedAt: new Date().toISOString(),
      };
      await dataService.saveUser(updated);
      updateLocalUser(updated);
      setSaved(true);
      showToast({
        variant: 'success',
        title: 'Profile saved',
        message: 'Your account settings were updated.',
      });
      setTimeout(() => setSaved(false), 2500);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      {/* Profile Identity Card for All Roles (Student, Company, Admin) */}
      <div className="vi-card rounded-2xl p-6 flex items-center gap-4">
        <UserAvatar
          name={user.name}
          photoURL={user.photoURL}
          size="xl"
          shape="circle"
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 truncate">
              {user.name}
            </h1>
            <span className="px-2 py-0.5 rounded-md bg-blue-50 text-[#0A66C2] border border-blue-200/70 text-[10px] font-bold uppercase">
              {isAdmin ? 'Admin' : user.role}
            </span>
          </div>
          <p className="text-xs text-slate-500 truncate mt-0.5">{user.email}</p>
          <p className="text-[11px] text-slate-400 mt-1">
            Account Profile &amp; Visibility Settings
          </p>
        </div>
      </div>

      <form onSubmit={handleSave} className="vi-card rounded-2xl p-6 sm:p-8 space-y-4">
        <h2 className="text-base font-bold text-slate-900">
          {isStudent ? 'Talent Profile & Preferences' : 'Account Details'}
        </h2>

        {saved && (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-[#057642]">
            Profile updated successfully!
          </div>
        )}

        {saveError && (
          <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-700">
            {saveError}
          </div>
        )}

        <div>
          <label className="block text-xs font-bold text-slate-900 mb-1">Full Name</label>
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:border-[#0A66C2]"
          />
        </div>

        {isStudent && (
          <>
            <div>
              <label className="block text-xs font-bold text-slate-900 mb-1">
                Bio / Summary
              </label>
              <textarea
                rows={3}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="Briefly summarize your engineering background and goals..."
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs focus:border-[#0A66C2]"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-900 mb-1">
                Skills (comma-separated)
              </label>
              <input
                type="text"
                value={skillsText}
                onChange={(e) => setSkillsText(e.target.value)}
                placeholder="React, TypeScript, Python, SQL"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs focus:border-[#0A66C2]"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-900 mb-1">GitHub URL</label>
                <input
                  type="url"
                  value={githubProfileUrl}
                  onChange={(e) => setGithubProfileUrl(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs focus:border-[#0A66C2]"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-900 mb-1">LinkedIn URL</label>
                <input
                  type="url"
                  value={linkedinProfileUrl}
                  onChange={(e) => setLinkedinProfileUrl(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs focus:border-[#0A66C2]"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-900 mb-1">
                Default Resume Link (https://)
              </label>
              <input
                type="url"
                value={resumeUrl}
                onChange={(e) => setResumeUrl(e.target.value)}
                placeholder="https://drive.google.com/file/d/..."
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs focus:border-[#0A66C2]"
              />
            </div>
            <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={consentShareProfile}
                onChange={(e) => setConsentShareProfile(e.target.checked)}
                className="w-4 h-4 accent-[#0A66C2]"
              />
              Allow verified VirIntern corporate partners to view my talent profile
            </label>
          </>
        )}

        <button
          type="submit"
          disabled={saving}
          className="px-6 py-2.5 rounded-full bg-[#0A66C2] hover:bg-[#004182] disabled:opacity-60 text-white text-xs sm:text-sm font-semibold cursor-pointer"
        >
          {saving ? 'Saving...' : 'Save Changes'}
        </button>
      </form>
    </div>
  );
};
