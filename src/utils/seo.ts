import type { OfficialAppTab } from './storeRouting.ts';

export interface RouteSeoMeta {
  title: string;
  description: string;
  canonicalPath: string;
}

const DEFAULT_SEO: RouteSeoMeta = {
  title: 'VirIntern - Virtual Internship Platform',
  description:
    'Gain practical project experience with structured virtual internships, verified certificates, and career resources on VirIntern.',
  canonicalPath: '/',
};

const SITE_ORIGIN = 'https://virintern.in';

export const ROUTE_SEO_META: Record<OfficialAppTab, RouteSeoMeta> = {
  home: DEFAULT_SEO,
  domains: {
    title: 'Explore Virtual Internships | VirIntern',
    description:
      'Browse structured virtual internship tracks across engineering, data, design, and business with project milestones and verified certificates.',
    canonicalPath: '/domains',
  },
  leaderboard: {
    title: 'Student Leaderboard & Top Performers | VirIntern',
    description:
      'Discover high-performing VirIntern students ranked by verified milestone progress, technical scores, and recruiter-ready portfolios.',
    canonicalPath: '/leaderboard',
  },
  verify: {
    title: 'Verify Certificate & Offer Letter | VirIntern',
    description:
      'Verify the authenticity of any VirIntern Offer Letter, Completion Certificate, or Appreciation Letter using its official credential ID.',
    canonicalPath: '/verify',
  },
  store: {
    title: 'VirIntern Store | Career Kits & Interview Playbooks',
    description:
      'Explore VirIntern interview playbooks, ATS resume kits, and digital career resources delivered securely after verified checkout.',
    canonicalPath: '/store',
  },
  ambassador: {
    title: 'Student Ambassador Program | VirIntern',
    description:
      'Represent VirIntern on your campus, help fellow students discover verified internships and study kits, and earn rewards, leaderboard recognition, and official certificates.',
    canonicalPath: '/ambassador',
  },
  'verify-ambassador': {
    title: 'Verify Student Ambassador ID | VirIntern',
    description:
      'Verify the active status and official credentials of any VirIntern Student Ambassador ID Card via the official public registry.',
    canonicalPath: '/verify-ambassador',
  },
  dashboard: {
    title: 'Student Dashboard | VirIntern',
    description: DEFAULT_SEO.description,
    canonicalPath: '/dashboard',
  },
  career: {
    title: 'Career Kit & Certificates | VirIntern',
    description: DEFAULT_SEO.description,
    canonicalPath: '/career',
  },
  opportunities: {
    title: 'Opportunities & Applications | VirIntern',
    description: DEFAULT_SEO.description,
    canonicalPath: '/opportunities',
  },
  profile: {
    title: 'Profile Settings | VirIntern',
    description: DEFAULT_SEO.description,
    canonicalPath: '/profile',
  },
  admin: {
    title: 'Admin Portal | VirIntern',
    description: DEFAULT_SEO.description,
    canonicalPath: '/admin',
  },
  company: {
    title: 'Recruiter & Company Portal | VirIntern',
    description: DEFAULT_SEO.description,
    canonicalPath: '/company',
  },
  'privacy-policy': {
    title: 'Privacy Policy | VirIntern',
    description:
      'Learn how VirIntern collects, stores, uses, and protects student, recruiter, and company data using Firebase and Razorpay.',
    canonicalPath: '/privacy-policy',
  },
  'terms-and-conditions': {
    title: 'Terms & Conditions | VirIntern',
    description:
      'Read the terms governing VirIntern student accounts, recruiter responsibilities, assessments, certificates, and paid digital resources.',
    canonicalPath: '/terms-and-conditions',
  },
  'refund-policy': {
    title: 'Refund & Cancellation Policy | VirIntern',
    description:
      'Review VirIntern policies regarding refund eligibility, cancellations, duplicate or failed Razorpay payments, and digital products.',
    canonicalPath: '/refund-policy',
  },
};

function upsertMetaTag(
  attribute: 'name' | 'property',
  key: string,
  content: string
): void {
  if (typeof document === 'undefined') return;
  let el = document.head.querySelector(`meta[${attribute}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attribute, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function upsertCanonicalLink(href: string): void {
  if (typeof document === 'undefined') return;
  let el = document.head.querySelector('link[rel="canonical"]');
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', 'canonical');
    document.head.appendChild(el);
  }
  el.setAttribute('href', href);
}

export function applyRouteSeo(tab: OfficialAppTab, customPath?: string): RouteSeoMeta {
  const meta = ROUTE_SEO_META[tab] || DEFAULT_SEO;
  if (typeof document === 'undefined') return meta;

  const resolvedPath = customPath || meta.canonicalPath;
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : SITE_ORIGIN;
  const canonicalUrl = `${origin}${resolvedPath}`;

  document.title = meta.title;
  upsertMetaTag('name', 'description', meta.description);
  upsertMetaTag('property', 'og:title', meta.title);
  upsertMetaTag('property', 'og:description', meta.description);
  upsertMetaTag('property', 'og:url', canonicalUrl);
  upsertMetaTag('name', 'twitter:title', meta.title);
  upsertMetaTag('name', 'twitter:description', meta.description);
  upsertCanonicalLink(canonicalUrl);

  return meta;
}
