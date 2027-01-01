import type {
  GitHubCommitSummary,
  GitHubEvidenceFile,
  GitHubRepositoryEvidence,
} from '../../types/aiEvaluation.ts';

const GITHUB_API_BASE = 'https://api.github.com';
const MAX_SOURCE_FILES = 6;
const MAX_FILE_EXCERPT_CHARS = 1800;
const MAX_README_CHARS = 2000;
const FETCH_TIMEOUT_MS = 5000;

const ALLOWED_EXTS = /\.(ts|tsx|js|jsx|mjs|cjs|py|java|go|rs|c|cpp|h|cs|sql|html|css|json|md|yml|yaml|toml)$/i;
const SKIP_DIRS = /(^|\/)(node_modules|dist|build|\.git|vendor|__pycache__|\.next|coverage|target|bin|obj)(\/|$)/i;
const TEST_FILE_RE = /(test|spec|__tests__)/i;
const LOCK_FILE_RE = /(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|poetry\.lock|Cargo\.lock)$/i;

/**
 * Strictly parses a public github.com repository URL into owner & repo.
 * Rejects non-GitHub hosts, credentials, and malformed paths (SSRF-safe).
 */
export function parseGitHubRepoUrl(rawUrl: string | undefined): {
  owner: string;
  repo: string;
  normalizedUrl: string;
} | null {
  const value = String(rawUrl || '').trim();
  if (!value) return null;

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  if (parsed.username || parsed.password) return null;
  const host = parsed.hostname.toLowerCase();
  if (host !== 'github.com' && host !== 'www.github.com') return null;

  const segments = parsed.pathname
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .filter(Boolean);
  if (segments.length < 2) return null;

  const owner = segments[0];
  const repo = segments[1].replace(/\.git$/i, '');
  if (!/^[a-zA-Z0-9._-]{1,100}$/.test(owner) || !/^[a-zA-Z0-9._-]{1,100}$/.test(repo)) {
    return null;
  }
  return {
    owner,
    repo,
    normalizedUrl: `https://github.com/${owner}/${repo}`,
  };
}

function buildHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'VirIntern-Rubric-Evaluator',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  const ghToken = String(process.env.GITHUB_READONLY_TOKEN || '').trim();
  if (ghToken) {
    headers.Authorization = `Bearer ${ghToken}`;
  }
  return headers;
}

function scoreSourceFilePriority(filePath: string): number {
  const lower = filePath.toLowerCase();
  if (TEST_FILE_RE.test(lower)) return 10;
  if (/(src\/|app\/|server|index\.|main\.|api\/|routes?\/|controller|service)/.test(lower)) return 8;
  if (lower === 'package.json' || lower === 'requirements.txt' || lower === 'go.mod') return 7;
  if (lower.endsWith('.md')) return 2;
  return 4;
}

/**
 * Safely fetches read-only evidence from a public GitHub repository so the
 * rubric evaluator inspects actual source/test code instead of just the README
 * or file count. On any failure or private repo, returns `accessible: false`
 * so the evaluator marks unverifiable criteria for manual review.
 */
export async function fetchGitHubRepositoryEvidence(
  repoUrl: string | undefined,
  fetchImpl: typeof fetch = fetch
): Promise<GitHubRepositoryEvidence> {
  const fetchedAt = new Date().toISOString();
  const rawUrl = String(repoUrl || '').trim();

  // Explicitly detect generic GitHub homepage URLs (e.g. https://github.com/ or https://github.com/user)
  let isGenericHomepage = false;
  if (rawUrl) {
    try {
      const checkUrl = new URL(rawUrl);
      const host = checkUrl.hostname.toLowerCase();
      if (host === 'github.com' || host === 'www.github.com') {
        const segs = checkUrl.pathname.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
        if (segs.length < 2) {
          isGenericHomepage = true;
        }
      }
    } catch {
      // Malformed URL handled below
    }
  }

  const parsed = parseGitHubRepoUrl(rawUrl);
  if (!parsed) {
    return {
      accessible: false,
      repositoryStatus: isGenericHomepage ? 'generic_homepage' : 'invalid_url',
      classification: rawUrl ? 'verified_failure' : 'missing_evidence',
      isGenericHomepage,
      repoUrl: rawUrl,
      fileTreeSample: [],
      hasTests: false,
      sourceFiles: [],
      unavailableReason: isGenericHomepage
        ? 'Submitted URL points to the generic GitHub homepage or profile instead of a specific repository (owner/repo).'
        : rawUrl
        ? 'Provided URL is not a valid public github.com repository link.'
        : 'No GitHub repository URL was submitted.',
      fetchedAt,
    };
  }

  const headers = buildHeaders();
  try {
    const metaResp = await fetchImpl(
      `${GITHUB_API_BASE}/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}`,
      { headers, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }
    );
    if (!metaResp.ok) {
      const isNotFound = metaResp.status === 404;
      const isRateOrPrivate = metaResp.status === 403 || metaResp.status === 429;
      return {
        accessible: false,
        repositoryStatus: isNotFound
          ? 'not_found'
          : isRateOrPrivate
          ? 'private_or_rate_limited'
          : 'error',
        classification: isNotFound
          ? 'verified_failure'
          : 'external_service_unavailable',
        repoUrl: parsed.normalizedUrl,
        owner: parsed.owner,
        repo: parsed.repo,
        fileTreeSample: [],
        hasTests: false,
        sourceFiles: [],
        unavailableReason: isNotFound
          ? 'Repository not found or is private (HTTP 404). Cannot award implementation marks without inspectable code.'
          : isRateOrPrivate
          ? `GitHub API rate limit or access restriction reached (HTTP ${metaResp.status}). Temporary external constraint — manual review required.`
          : `GitHub repository metadata temporarily unavailable (HTTP ${metaResp.status}).`,
        fetchedAt,
      };
    }

    const meta: any = await metaResp.json();
    const defaultBranch = String(meta?.default_branch || 'main');
    const primaryLanguage = meta?.language ? String(meta.language) : undefined;

    // Fetch recursive tree snapshot
    const treeResp = await fetchImpl(
      `${GITHUB_API_BASE}/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/git/trees/${encodeURIComponent(defaultBranch)}?recursive=1`,
      { headers, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }
    );
    const treeEntries: Array<{ path: string; type: string; size?: number }> = [];
    if (treeResp.ok) {
      const treeJson: any = await treeResp.json().catch(() => null);
      if (Array.isArray(treeJson?.tree)) {
        for (const item of treeJson.tree) {
          if (item?.type === 'blob' && typeof item?.path === 'string' && !SKIP_DIRS.test(item.path)) {
            treeEntries.push({
              path: item.path,
              type: 'blob',
              size: Number(item.size || 0),
            });
          }
        }
      }
    }

    const fileTreeSample = treeEntries.slice(0, 60).map((e) => e.path);
    const hasTests = treeEntries.some((e) => TEST_FILE_RE.test(e.path));

    // Fetch recent commit history (best-effort; never fails entire evaluation on rate limit)
    let commits: GitHubCommitSummary[] | undefined;
    let commitCount: number | undefined;
    try {
      const commitsResp = await fetchImpl(
        `${GITHUB_API_BASE}/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/commits?per_page=10`,
        { headers, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }
      );
      if (commitsResp.ok) {
        const commitsJson: any = await commitsResp.json().catch(() => null);
        if (Array.isArray(commitsJson)) {
          commits = commitsJson.slice(0, 10).map((c: any) => ({
            sha: String(c?.sha || '').slice(0, 7),
            message: String(c?.commit?.message || '').split('\n')[0].slice(0, 140),
            author: c?.commit?.author?.name ? String(c.commit.author.name).slice(0, 80) : undefined,
            date: c?.commit?.author?.date ? String(c.commit.author.date) : undefined,
          }));
          commitCount = commits.length;
        }
      }
    } catch {
      // Optional commit fetch error ignored cleanly
    }

    // Explicitly detect empty repositories
    const repoSizeZero = Number(meta?.size || 0) === 0;
    if (treeEntries.length === 0 && (repoSizeZero || (treeResp.ok && fileTreeSample.length === 0))) {
      return {
        accessible: false,
        repositoryStatus: 'empty',
        classification: 'verified_failure',
        isEmpty: true,
        repoUrl: parsed.normalizedUrl,
        owner: parsed.owner,
        repo: parsed.repo,
        defaultBranch,
        primaryLanguage,
        fileTreeSample: [],
        hasTests: false,
        commits,
        commitCount: commitCount ?? 0,
        sourceFiles: [],
        unavailableReason: 'Repository exists but appears empty (no inspectable source files or tree entries).',
        fetchedAt,
      };
    }

    // Fetch README excerpt (optional context only — never sole grading evidence)
    let readmeExcerpt: string | undefined;
    try {
      const readmeResp = await fetchImpl(
        `${GITHUB_API_BASE}/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/readme`,
        { headers, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }
      );
      if (readmeResp.ok) {
        const readmeJson: any = await readmeResp.json().catch(() => null);
        if (readmeJson?.encoding === 'base64' && typeof readmeJson?.content === 'string') {
          readmeExcerpt = Buffer.from(readmeJson.content, 'base64')
            .toString('utf8')
            .slice(0, MAX_README_CHARS);
        }
      }
    } catch {
      // Optional README failure does not block source inspection
    }

    // Prioritize real source and test files (never lockfiles or README alone)
    const candidateFiles = treeEntries
      .filter(
        (e) =>
          ALLOWED_EXTS.test(e.path) &&
          !LOCK_FILE_RE.test(e.path) &&
          !/^readme\.md$/i.test(e.path) &&
          (e.size || 0) > 0 &&
          (e.size || 0) < 120_000
      )
      .sort((a, b) => scoreSourceFilePriority(b.path) - scoreSourceFilePriority(a.path))
      .slice(0, MAX_SOURCE_FILES);

    const sourceFiles: GitHubEvidenceFile[] = [];
    for (const file of candidateFiles) {
      try {
        const encodedPath = file.path.split('/').map(encodeURIComponent).join('/');
        const fResp = await fetchImpl(
          `${GITHUB_API_BASE}/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/contents/${encodedPath}?ref=${encodeURIComponent(defaultBranch)}`,
          { headers, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }
        );
        if (!fResp.ok) continue;
        const fJson: any = await fResp.json().catch(() => null);
        if (fJson?.encoding === 'base64' && typeof fJson?.content === 'string') {
          const text = Buffer.from(fJson.content, 'base64').toString('utf8');
          sourceFiles.push({
            path: file.path,
            size: Number(file.size || text.length),
            excerpt: text.slice(0, MAX_FILE_EXCERPT_CHARS),
          });
        }
      } catch {
        // Skip unreadable individual files
      }
    }

    if (sourceFiles.length === 0 && !readmeExcerpt) {
      return {
        accessible: false,
        repositoryStatus: 'empty',
        classification: 'inconclusive_evidence',
        isEmpty: true,
        repoUrl: parsed.normalizedUrl,
        owner: parsed.owner,
        repo: parsed.repo,
        defaultBranch,
        primaryLanguage,
        fileTreeSample,
        hasTests,
        commits,
        commitCount,
        sourceFiles: [],
        unavailableReason:
          'Repository metadata was reachable, but no source files or readable code content could be inspected.',
        fetchedAt,
      };
    }

    return {
      accessible: true,
      repositoryStatus: 'accessible',
      repoUrl: parsed.normalizedUrl,
      owner: parsed.owner,
      repo: parsed.repo,
      defaultBranch,
      primaryLanguage,
      fileTreeSample,
      hasTests,
      commits,
      commitCount,
      isEmpty: false,
      readmeExcerpt,
      sourceFiles,
      fetchedAt,
    };
  } catch (err: any) {
    return {
      accessible: false,
      repositoryStatus: 'error',
      classification: 'external_service_unavailable',
      repoUrl: parsed.normalizedUrl,
      owner: parsed.owner,
      repo: parsed.repo,
      fileTreeSample: [],
      hasTests: false,
      sourceFiles: [],
      unavailableReason: `GitHub evidence fetch temporarily unavailable (${String(err?.message || 'network timeout').slice(0, 120)}). Do not penalize student for temporary external outage.`,
      fetchedAt,
    };
  }
}
