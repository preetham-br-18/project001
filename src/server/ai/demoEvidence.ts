/**
 * SSRF-Safe Live Demo URL Validator
 *
 * Inspects a submitted project deployment URL honestly:
 * - Rejects non-HTTP(S) schemes, embedded credentials, localhost, private IPv4/IPv6,
 *   link-local/cloud metadata addresses, and known generic homepages (e.g. github.com,
 *   google.com, vercel.com, netlify.com).
 * - Follows at most 3 redirects, re-validating every redirect destination for SSRF safety.
 * - Reads bounded HTML content to extract `<title>`, `<meta description>`, and body text.
 * - Clearly distinguishes temporary outages / 5xx / timeouts (`service_unavailable`)
 *   from invalid URLs (`invalid_url`) and generic websites (`generic_website`).
 */

import type {
  DemoEvidenceStatus,
  EvidenceClassification,
  LiveDemoEvidence,
} from '../../types/aiEvaluation.ts';

const MAX_REDIRECTS = 3;
const FETCH_TIMEOUT_MS = 5000;
const MAX_BODY_BYTES = 100_000;

const GENERIC_DEMO_HOSTS = new Set([
  'google.com',
  'www.google.com',
  'github.com',
  'www.github.com',
  'gitlab.com',
  'www.gitlab.com',
  'youtube.com',
  'www.youtube.com',
  'linkedin.com',
  'www.linkedin.com',
  'facebook.com',
  'www.facebook.com',
  'instagram.com',
  'www.instagram.com',
  'x.com',
  'twitter.com',
  'www.twitter.com',
  'wikipedia.org',
  'www.wikipedia.org',
  'example.com',
  'www.example.com',
  'vercel.com',
  'www.vercel.com',
  'netlify.com',
  'www.netlify.com',
  'render.com',
  'www.render.com',
  'heroku.com',
  'www.heroku.com',
  'drive.google.com',
  'docs.google.com',
]);

function isPrivateOrBlockedHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.startsWith('fe80:') ||
    host.startsWith('fc') ||
    host.startsWith('fd')
  ) {
    return true;
  }

  // IPv4 literal checks (loopback, RFC1918, link-local / AWS+GCP metadata 169.254.x.x)
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a >= 224) return true;
  }
  return false;
}

function isGenericWebsiteUrl(parsed: URL): boolean {
  const host = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname.replace(/\/+$/, '') || '/';
  if (GENERIC_DEMO_HOSTS.has(host)) {
    // Any root or marketing homepage on these platforms is definitely not a custom project demo
    if (host !== 'drive.google.com' && host !== 'docs.google.com') {
      return true;
    }
    if (pathname === '/') return true;
  }
  return false;
}

function extractHtmlSignals(html: string): {
  title?: string;
  metaDescription?: string;
  textExcerpt?: string;
} {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch?.[1]
    ? titleMatch[1].replace(/\s+/g, ' ').replace(/<[^>]+>/g, '').trim().slice(0, 160)
    : undefined;

  const metaMatch = html.match(
    /<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["'][^>]*>/i
  ) || html.match(
    /<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["'][^>]*>/i
  );
  const metaDescription = metaMatch?.[1]
    ? metaMatch[1].replace(/\s+/g, ' ').trim().slice(0, 300)
    : undefined;

  const stripped = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 800);

  return {
    title: title || undefined,
    metaDescription: metaDescription || undefined,
    textExcerpt: stripped || undefined,
  };
}

function makeOutcome(params: {
  url: string;
  finalUrl?: string;
  accessible: boolean;
  status: DemoEvidenceStatus;
  classification?: EvidenceClassification;
  httpStatus?: number;
  title?: string;
  metaDescription?: string;
  textExcerpt?: string;
  matchesProject?: boolean;
  unavailableReason?: string;
}): LiveDemoEvidence {
  return {
    url: params.url,
    finalUrl: params.finalUrl,
    accessible: params.accessible,
    status: params.status,
    classification: params.classification,
    httpStatus: params.httpStatus,
    title: params.title,
    metaDescription: params.metaDescription,
    textExcerpt: params.textExcerpt,
    matchesProject: params.matchesProject,
    unavailableReason: params.unavailableReason,
    fetchedAt: new Date().toISOString(),
  };
}

export async function fetchLiveDemoEvidence(
  rawUrl: string | undefined,
  projectContext?: { title?: string; description?: string; repoName?: string },
  fetchImpl: typeof fetch = fetch
): Promise<LiveDemoEvidence> {
  const urlStr = String(rawUrl || '').trim();
  if (!urlStr) {
    return makeOutcome({
      url: '',
      accessible: false,
      status: 'not_provided',
      classification: 'missing_evidence',
      unavailableReason: 'No live demo URL was submitted.',
    });
  }

  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    return makeOutcome({
      url: urlStr,
      accessible: false,
      status: 'invalid_url',
      classification: 'verified_failure',
      unavailableReason: 'Submitted live demo URL is malformed.',
    });
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return makeOutcome({
      url: urlStr,
      accessible: false,
      status: 'invalid_url',
      classification: 'verified_failure',
      unavailableReason: 'Live demo URL must use https:// or http://.',
    });
  }

  if (parsed.username || parsed.password) {
    return makeOutcome({
      url: urlStr,
      accessible: false,
      status: 'invalid_url',
      classification: 'verified_failure',
      unavailableReason: 'URLs with embedded credentials are not allowed.',
    });
  }

  if (isPrivateOrBlockedHost(parsed.hostname)) {
    return makeOutcome({
      url: urlStr,
      accessible: false,
      status: 'blocked_ssrf',
      classification: 'verified_failure',
      unavailableReason: 'Private, loopback, or internal network demo URLs cannot be verified.',
    });
  }

  if (isGenericWebsiteUrl(parsed)) {
    return makeOutcome({
      url: parsed.toString(),
      accessible: false,
      status: 'generic_website',
      classification: 'verified_failure',
      unavailableReason:
        'Submitted URL points to a generic platform homepage rather than an actual deployed project demo.',
    });
  }

  let currentUrl = parsed.toString();
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const resp = await fetchImpl(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent': 'VirIntern-Demo-Validator/1.0',
          Accept: 'text/html,application/xhtml+xml,text/plain;q=0.8',
        },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });

      // Handle redirects safely by re-checking every hop target
      if (resp.status >= 300 && resp.status < 400) {
        const location = resp.headers.get('location');
        if (!location || hop === MAX_REDIRECTS) {
          return makeOutcome({
            url: urlStr,
            finalUrl: currentUrl,
            accessible: false,
            status: 'unreachable',
            classification: 'inconclusive_evidence',
            httpStatus: resp.status,
            unavailableReason: 'Live demo exceeded safe redirect limit or omitted redirect target.',
          });
        }
        const nextUrl = new URL(location, currentUrl);
        if (nextUrl.protocol !== 'https:' && nextUrl.protocol !== 'http:') {
          return makeOutcome({
            url: urlStr,
            finalUrl: currentUrl,
            accessible: false,
            status: 'blocked_ssrf',
            classification: 'verified_failure',
            unavailableReason: 'Redirect target uses a disallowed URL scheme.',
          });
        }
        if (isPrivateOrBlockedHost(nextUrl.hostname)) {
          return makeOutcome({
            url: urlStr,
            finalUrl: currentUrl,
            accessible: false,
            status: 'blocked_ssrf',
            classification: 'verified_failure',
            unavailableReason: 'Redirect target resolves to a blocked private/internal host.',
          });
        }
        if (isGenericWebsiteUrl(nextUrl)) {
          return makeOutcome({
            url: urlStr,
            finalUrl: nextUrl.toString(),
            accessible: false,
            status: 'generic_website',
            classification: 'verified_failure',
            httpStatus: resp.status,
            unavailableReason: 'Live demo redirects to a generic homepage instead of a deployed project.',
          });
        }
        currentUrl = nextUrl.toString();
        continue;
      }

      if (resp.status === 404 || resp.status === 410) {
        return makeOutcome({
          url: urlStr,
          finalUrl: currentUrl,
          accessible: false,
          status: 'invalid_url',
          classification: 'verified_failure',
          httpStatus: resp.status,
          unavailableReason: `Live demo returned HTTP ${resp.status} (page not found).`,
        });
      }

      if (resp.status === 429 || resp.status >= 500) {
        return makeOutcome({
          url: urlStr,
          finalUrl: currentUrl,
          accessible: false,
          status: 'service_unavailable',
          classification: 'external_service_unavailable',
          httpStatus: resp.status,
          unavailableReason: `Live demo host is temporarily unavailable (HTTP ${resp.status}). Student should not be penalized for transient hosting outages.`,
        });
      }

      if (!resp.ok) {
        return makeOutcome({
          url: urlStr,
          finalUrl: currentUrl,
          accessible: false,
          status: 'unreachable',
          classification: 'inconclusive_evidence',
          httpStatus: resp.status,
          unavailableReason: `Live demo returned HTTP ${resp.status}. Manual check recommended.`,
        });
      }

      const rawBody = await resp.text();
      const bounded = rawBody.slice(0, MAX_BODY_BYTES);
      const { title, metaDescription, textExcerpt } = extractHtmlSignals(bounded);

      // Detect empty/parking/default hosting pages
      const combined = `${title || ''} ${metaDescription || ''} ${textExcerpt || ''}`.toLowerCase();
      if (
        /domain for sale|buy this domain|parked free|welcome to nginx!|apache2 ubuntu default page|deployment not found/.test(
          combined
        )
      ) {
        return makeOutcome({
          url: urlStr,
          finalUrl: currentUrl,
          accessible: false,
          status: 'generic_website',
          classification: 'verified_failure',
          httpStatus: resp.status,
          title,
          metaDescription,
          textExcerpt,
          matchesProject: false,
          unavailableReason: 'Live demo URL displays a default hosting or parked placeholder page.',
        });
      }

      // Check rough topical correspondence if project context is supplied
      let matchesProject: boolean | undefined;
      if (projectContext?.title || projectContext?.repoName || projectContext?.description) {
        const keywords = `${projectContext.title || ''} ${projectContext.repoName || ''} ${projectContext.description || ''}`
          .toLowerCase()
          .split(/[^a-z0-9]+/)
          .filter(
            (w) =>
              w.length >= 4 &&
              !['build', 'create', 'task', 'project', 'with', 'from', 'that', 'this', 'using', 'application', 'system'].includes(w)
          );
        const uniqueKeywords = Array.from(new Set(keywords)).slice(0, 15);
        if (uniqueKeywords.length > 0 && combined.length > 20) {
          const hits = uniqueKeywords.filter((k) => combined.includes(k));
          matchesProject = hits.length >= 1;
        }
      }

      return makeOutcome({
        url: urlStr,
        finalUrl: currentUrl,
        accessible: true,
        status: 'verified',
        classification: matchesProject === false ? 'inconclusive_evidence' : undefined,
        httpStatus: resp.status,
        title,
        metaDescription,
        textExcerpt,
        matchesProject,
      });
    }

    return makeOutcome({
      url: urlStr,
      accessible: false,
      status: 'unreachable',
      classification: 'inconclusive_evidence',
      unavailableReason: 'Could not reach live demo after redirect checks.',
    });
  } catch (err: any) {
    const msg = String(err?.message || 'network timeout').slice(0, 140);
    return makeOutcome({
      url: urlStr,
      finalUrl: currentUrl,
      accessible: false,
      status: 'service_unavailable',
      classification: 'external_service_unavailable',
      unavailableReason: `Live demo could not be reached (${msg}). Temporary outage — do not penalize automatically.`,
    });
  }
}
