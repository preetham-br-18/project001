import crypto from 'crypto';
import {
  ImmutableSourceCapture,
  SourceFileManifestEntry,
  SourceTreeDiff,
  VEIE_SCHEMA_VERSION,
} from './types.ts';

const IMMUTABLE_COMMIT_SHA_REGEX = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/i;
const GITHUB_SLUG_REGEX = /^[a-zA-Z0-9._-]+$/;

const LOCKFILE_BASENAMES = new Set([
  'package-lock.json',
  'bun.lock',
  'bun.lockb',
  'yarn.lock',
  'pnpm-lock.yaml',
  'poetry.lock',
  'cargo.lock',
]);

const BUILD_CONFIG_BASENAMES = new Set([
  'package.json',
  'tsconfig.json',
  'vite.config.ts',
  'vite.config.js',
  'vite.config.mjs',
  'jest.config.js',
  'jest.config.ts',
  'vitest.config.ts',
  'vitest.config.js',
  '.eslintrc.json',
  '.eslintrc.js',
  'dockerfile',
]);

export function sha256Hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function isImmutableCommitSha(ref: string): boolean {
  return IMMUTABLE_COMMIT_SHA_REGEX.test(String(ref || '').trim());
}

export function classifySourceFileKind(filePath: string): SourceFileManifestEntry['kind'] {
  const clean = filePath.replace(/\\/g, '/').trim();
  const base = clean.split('/').pop()?.toLowerCase() || '';
  if (LOCKFILE_BASENAMES.has(base)) return 'lockfile';
  if (BUILD_CONFIG_BASENAMES.has(base) || /^tsconfig\..+\.json$/.test(base)) return 'build_config';
  if (
    /(?:^|\/)(?:tests?|__tests__|specs?)\//i.test(clean) ||
    /\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(base)
  ) {
    return 'test';
  }
  if (/\.(?:[cm]?[jt]sx?|py|go|rs|java|c|cpp|h)$/i.test(base)) {
    return 'source';
  }
  return 'asset';
}

export interface ParsedGitHubRepoReference {
  repositoryUrl: string;
  owner: string;
  repo: string;
  requestedRef: string;
  commitShaFromUrl?: string;
}

/**
 * Validates and normalizes an authorized GitHub repository URL.
 * Blocks SSRF / non-GitHub hosts, unsafe protocols, and credentialed URLs.
 */
export function parseGitHubRepoReference(
  repoUrlInput: string,
  refInput?: string
): ParsedGitHubRepoReference {
  const raw = String(repoUrlInput || '').trim();
  if (!raw) {
    throw new Error('GitHub repository URL is required for immutable source capture.');
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('Invalid repository URL syntax.');
  }
  if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'github.com') {
    throw new Error('Only HTTPS https://github.com/<owner>/<repo> references are authorized.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Credentials must not be embedded in repository URLs.');
  }

  const parts = parsed.pathname.replace(/^\/+|\/+$/g, '').split('/');
  if (parts.length < 2) {
    throw new Error('GitHub URL must include both owner and repository name.');
  }
  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/i, '');
  if (!GITHUB_SLUG_REGEX.test(owner) || !GITHUB_SLUG_REGEX.test(repo)) {
    throw new Error('GitHub owner or repository name contains invalid characters.');
  }

  let commitShaFromUrl: string | undefined;
  let refFromUrl: string | undefined;
  if ((parts[2] === 'tree' || parts[2] === 'commit') && parts[3]) {
    if (isImmutableCommitSha(parts[3])) {
      commitShaFromUrl = parts[3].toLowerCase();
    } else {
      refFromUrl = parts[3];
    }
  }

  const requestedRef = String(refInput || commitShaFromUrl || refFromUrl || '').trim();
  if (!requestedRef) {
    throw new Error(
      'An explicit commit SHA or ref to resolve is required. Mutable branch references cannot act as unpinned evidence.'
    );
  }

  return {
    repositoryUrl: `https://github.com/${owner}/${repo}`,
    owner,
    repo,
    requestedRef,
    commitShaFromUrl,
  };
}

/**
 * Captures an immutable source snapshot directly from a verified file map
 * bound to an explicit 40-char or 64-char commit SHA.
 * Rejects mutable branch names such as "main" or "master" when commitSha is omitted.
 */
export function captureImmutableWorkspaceSnapshot(params: {
  repositoryUrl: string;
  commitSha: string;
  requestedRef?: string;
  branchHint?: string;
  files: Record<string, string>;
  treeSha?: string;
}): ImmutableSourceCapture {
  const cleanCommitSha = String(params.commitSha || '').trim().toLowerCase();
  if (!isImmutableCommitSha(cleanCommitSha)) {
    throw new Error(
      `Mutable or invalid commit reference "${params.commitSha}". VEIE requires a pinned 40-character (or 64-character) commit SHA and never trusts mutable branches like main or master.`
    );
  }

  const repoRef = parseGitHubRepoReference(params.repositoryUrl, params.requestedRef || cleanCommitSha);
  const sortedPaths = Object.keys(params.files || {})
    .map((p) => p.replace(/\\/g, '/').replace(/^\/+/, ''))
    .filter(Boolean)
    .sort();

  const entries: SourceFileManifestEntry[] = sortedPaths.map((filePath) => {
    const raw = params.files[filePath] ?? params.files[`/${filePath}`] ?? '';
    const buf = Buffer.from(raw, 'utf8');
    return {
      path: filePath,
      sha256: sha256Hex(buf),
      sizeBytes: buf.byteLength,
      kind: classifySourceFileKind(filePath),
    };
  });

  const manifestDigest = sha256Hex(
    JSON.stringify(entries.map((e) => [e.path, e.sha256, e.sizeBytes]))
  );
  const lockfileDigest = sha256Hex(
    JSON.stringify(entries.filter((e) => e.kind === 'lockfile').map((e) => [e.path, e.sha256]))
  );
  const buildConfigDigest = sha256Hex(
    JSON.stringify(entries.filter((e) => e.kind === 'build_config').map((e) => [e.path, e.sha256]))
  );
  const treeSha = params.treeSha && isImmutableCommitSha(params.treeSha) ? params.treeSha : manifestDigest.slice(0, 40);

  const sourceSnapshotId = `veie-src-${sha256Hex(
    `${repoRef.repositoryUrl}|${cleanCommitSha}|${manifestDigest}`
  ).slice(0, 16)}`;

  return {
    schemaVersion: VEIE_SCHEMA_VERSION,
    sourceSnapshotId,
    repositoryUrl: repoRef.repositoryUrl,
    owner: repoRef.owner,
    repo: repoRef.repo,
    requestedRef: repoRef.requestedRef,
    branchHint: params.branchHint,
    commitSha: cleanCommitSha,
    treeSha,
    manifestDigest,
    lockfileDigest,
    buildConfigDigest,
    fileCount: entries.length,
    files: entries,
    capturedAt: new Date().toISOString(),
    captureSource: 'workspace_snapshot',
  };
}

/**
 * Resolves an authorized GitHub repository reference to a specific immutable commit SHA
 * via GitHub's REST API, never trusting mutable branch pointers directly.
 */
export async function resolveGitHubCommitSnapshot(params: {
  repositoryUrl: string;
  ref?: string;
  githubToken?: string;
  fetchImpl?: typeof fetch;
}): Promise<ImmutableSourceCapture> {
  const repoRef = parseGitHubRepoReference(params.repositoryUrl, params.ref);
  const fetchFn = params.fetchImpl || globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    throw new Error('Fetch implementation unavailable for GitHub commit resolution.');
  }

  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'VirIntern-VEIE/1.0',
  };
  if (params.githubToken) {
    headers.Authorization = `Bearer ${params.githubToken.trim()}`;
  }

  const commitResp = await fetchFn(
    `https://api.github.com/repos/${encodeURIComponent(repoRef.owner)}/${encodeURIComponent(repoRef.repo)}/commits/${encodeURIComponent(repoRef.requestedRef)}`,
    { headers }
  );
  if (!commitResp.ok) {
    throw new Error(
      `GitHub commit resolution failed for ${repoRef.owner}/${repoRef.repo}@${repoRef.requestedRef} (HTTP ${commitResp.status}).`
    );
  }
  const commitData: any = await commitResp.json();
  const commitSha = String(commitData?.sha || '').trim().toLowerCase();
  const treeSha = String(commitData?.commit?.tree?.sha || '').trim().toLowerCase();
  if (!isImmutableCommitSha(commitSha)) {
    throw new Error('GitHub API response did not include a valid immutable commit SHA.');
  }

  let files: SourceFileManifestEntry[] = [];
  if (treeSha) {
    const treeResp = await fetchFn(
      `https://api.github.com/repos/${encodeURIComponent(repoRef.owner)}/${encodeURIComponent(repoRef.repo)}/git/trees/${encodeURIComponent(treeSha)}?recursive=1`,
      { headers }
    );
    if (treeResp.ok) {
      const treeJson: any = await treeResp.json();
      const rawItems = Array.isArray(treeJson?.tree) ? treeJson.tree : [];
      files = rawItems
        .filter((item: any) => item?.type === 'blob' && typeof item?.path === 'string')
        .map((item: any) => ({
          path: String(item.path),
          // Git tree blob OID (SHA-1/SHA-256 of blob) normalized cleanly via SHA-256 binding
          sha256: sha256Hex(`git-blob:${String(item.sha || '')}:${String(item.path)}`),
          sizeBytes: Number(item.size || 0),
          kind: classifySourceFileKind(String(item.path)),
        }))
        .sort((a: SourceFileManifestEntry, b: SourceFileManifestEntry) =>
          a.path.localeCompare(b.path)
        );
    }
  }

  const manifestDigest = sha256Hex(
    JSON.stringify(files.map((f) => [f.path, f.sha256, f.sizeBytes]))
  );
  const lockfileDigest = sha256Hex(
    JSON.stringify(files.filter((f) => f.kind === 'lockfile').map((f) => [f.path, f.sha256]))
  );
  const buildConfigDigest = sha256Hex(
    JSON.stringify(files.filter((f) => f.kind === 'build_config').map((f) => [f.path, f.sha256]))
  );
  const sourceSnapshotId = `veie-src-${sha256Hex(
    `${repoRef.repositoryUrl}|${commitSha}|${manifestDigest}`
  ).slice(0, 16)}`;

  return {
    schemaVersion: VEIE_SCHEMA_VERSION,
    sourceSnapshotId,
    repositoryUrl: repoRef.repositoryUrl,
    owner: repoRef.owner,
    repo: repoRef.repo,
    requestedRef: repoRef.requestedRef,
    branchHint: isImmutableCommitSha(repoRef.requestedRef) ? undefined : repoRef.requestedRef,
    commitSha,
    treeSha: treeSha || manifestDigest.slice(0, 40),
    manifestDigest,
    lockfileDigest,
    buildConfigDigest,
    fileCount: files.length,
    files,
    capturedAt: new Date().toISOString(),
    captureSource: 'github_api',
  };
}

export function computeSourceTreeDiff(
  previous: ImmutableSourceCapture,
  current: ImmutableSourceCapture
): SourceTreeDiff {
  const prevMap = new Map(previous.files.map((f) => [f.path, f]));
  const currMap = new Map(current.files.map((f) => [f.path, f]));

  const addedFiles: string[] = [];
  const modifiedFiles: string[] = [];
  const deletedFiles: string[] = [];

  for (const [p, currFile] of currMap.entries()) {
    const prevFile = prevMap.get(p);
    if (!prevFile) {
      addedFiles.push(p);
    } else if (prevFile.sha256 !== currFile.sha256) {
      modifiedFiles.push(p);
    }
  }
  for (const p of prevMap.keys()) {
    if (!currMap.has(p)) {
      deletedFiles.push(p);
    }
  }

  addedFiles.sort();
  modifiedFiles.sort();
  deletedFiles.sort();

  const allChangedFiles = Array.from(
    new Set([...addedFiles, ...modifiedFiles, ...deletedFiles])
  ).sort();

  return {
    previousSnapshotId: previous.sourceSnapshotId,
    currentSnapshotId: current.sourceSnapshotId,
    previousCommitSha: previous.commitSha,
    currentCommitSha: current.commitSha,
    addedFiles,
    modifiedFiles,
    deletedFiles,
    lockfileChanged: previous.lockfileDigest !== current.lockfileDigest,
    buildConfigChanged: previous.buildConfigDigest !== current.buildConfigDigest,
    allChangedFiles,
  };
}
