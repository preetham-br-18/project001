import { sha256Hex } from './sourceCapture.ts';

export type AiUseDisclosureLevel = 'none' | 'assisted' | 'generated_and_edited' | 'undisclosed';

export interface AiUseDisclosureRecord {
  level: AiUseDisclosureLevel;
  toolsUsed: string[];
  notes: string;
  declaredAt: string;
}

export interface SubmissionCodeFingerprint {
  submissionId: string;
  studentIdentifier: string;
  assessmentId?: string;
  commitSha: string;
  /** Non-reversible salted n-gram hashes only — never stores peer source code */
  shingleHashes: string[];
  fileCount: number;
  sourceLines: number;
  testLines: number;
  createdAt: string;
}

export interface CodeSimilaritySummary {
  maxSimilarityPct: number;
  flaggedForReview: boolean;
  thresholdPct: number;
  comparedSubmissions: number;
  /** Opaque submission ID only; never reveals another student's identity or source code */
  closestSubmissionId?: string;
}

export interface ContributionMetrics {
  fileCount: number;
  sourceFileCount: number;
  testFileCount: number;
  totalLines: number;
  sourceLines: number;
  testLines: number;
  commentLineRatioPct: number;
  avgFileLines: number;
  commitShaBound: boolean;
}

export interface IntegrityAnalysisReport {
  analyzedAt: string;
  contribution: ContributionMetrics;
  similarity: CodeSimilaritySummary;
  aiDisclosure: AiUseDisclosureRecord;
  vivaPrompts: string[];
  fingerprint: SubmissionCodeFingerprint;
}

const DEFAULT_SIMILARITY_FLAG_THRESHOLD_PCT = 82;
const MAX_SHINGLES = 400;

function stripCommentsAndWhitespace(source: string): string[] {
  const withoutComments = String(source || '')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ');
  return withoutComments
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((tok) => tok.length > 0 && tok !== 'const' && tok !== 'let' && tok !== 'var');
}

export function buildSubmissionFingerprint(params: {
  submissionId: string;
  studentIdentifier: string;
  assessmentId?: string;
  commitSha: string;
  files: Record<string, string>;
}): SubmissionCodeFingerprint {
  const entries = Object.entries(params.files || {});
  const sourceParts: string[] = [];
  let sourceLines = 0;
  let testLines = 0;

  for (const [relPath, content] of entries) {
    const clean = relPath.toLowerCase();
    if (clean === 'package-lock.json' || clean === 'package.json' || clean.endsWith('.md')) {
      continue;
    }
    const text = String(content || '');
    const lineCount = text ? text.split(/\r?\n/).length : 0;
    if (clean.includes('test') || clean.includes('spec')) {
      testLines += lineCount;
    } else {
      sourceLines += lineCount;
      sourceParts.push(text);
    }
  }

  const tokens = stripCommentsAndWhitespace(sourceParts.join('\n'));
  const shingleSize = 5;
  const uniqueShingles = new Set<string>();

  if (tokens.length >= shingleSize) {
    for (let i = 0; i <= tokens.length - shingleSize; i++) {
      const gram = tokens.slice(i, i + shingleSize).join(' ');
      uniqueShingles.add(sha256Hex(`veie-shingle:${gram}`).slice(0, 16));
      if (uniqueShingles.size >= MAX_SHINGLES) break;
    }
  } else if (tokens.length > 0) {
    uniqueShingles.add(sha256Hex(`veie-shingle:${tokens.join(' ')}`).slice(0, 16));
  }

  return {
    submissionId: params.submissionId,
    studentIdentifier: params.studentIdentifier,
    assessmentId: params.assessmentId,
    commitSha: params.commitSha,
    shingleHashes: Array.from(uniqueShingles).sort(),
    fileCount: entries.length,
    sourceLines,
    testLines,
    createdAt: new Date().toISOString(),
  };
}

export function computeJaccardSimilarityPct(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  if (union <= 0) return 0;
  return Math.round((intersection / union) * 10000) / 100;
}

export function compareAgainstPriorFingerprints(
  current: SubmissionCodeFingerprint,
  priorFingerprints: SubmissionCodeFingerprint[],
  thresholdPct = DEFAULT_SIMILARITY_FLAG_THRESHOLD_PCT
): CodeSimilaritySummary {
  let maxSimilarityPct = 0;
  let closestSubmissionId: string | undefined;
  let comparedSubmissions = 0;

  for (const prior of priorFingerprints) {
    // Do not flag a student's own resubmission or identical submission ID
    if (
      prior.submissionId === current.submissionId ||
      prior.studentIdentifier === current.studentIdentifier
    ) {
      continue;
    }
    if (current.assessmentId && prior.assessmentId && current.assessmentId !== prior.assessmentId) {
      continue;
    }
    comparedSubmissions += 1;
    const sim = computeJaccardSimilarityPct(current.shingleHashes, prior.shingleHashes);
    if (sim > maxSimilarityPct) {
      maxSimilarityPct = sim;
      closestSubmissionId = prior.submissionId;
    }
  }

  return {
    maxSimilarityPct,
    flaggedForReview: maxSimilarityPct >= thresholdPct && current.shingleHashes.length >= 6,
    thresholdPct,
    comparedSubmissions,
    ...(maxSimilarityPct > 0 && closestSubmissionId ? { closestSubmissionId } : {}),
  };
}

export function computeContributionMetrics(
  files: Record<string, string>,
  commitSha: string
): ContributionMetrics {
  const entries = Object.entries(files || {});
  let sourceFileCount = 0;
  let testFileCount = 0;
  let sourceLines = 0;
  let testLines = 0;
  let commentLines = 0;
  let totalLines = 0;

  for (const [relPath, content] of entries) {
    const clean = relPath.toLowerCase();
    const lines = String(content || '').split(/\r?\n/);
    totalLines += lines.length;

    const isTest = clean.includes('test') || clean.includes('spec');
    if (isTest) {
      testFileCount += 1;
      testLines += lines.length;
    } else if (!clean.endsWith('.json') && !clean.endsWith('.md')) {
      sourceFileCount += 1;
      sourceLines += lines.length;
    }

    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*')) {
        commentLines += 1;
      }
    }
  }

  const commentLineRatioPct =
    totalLines > 0 ? Math.round((commentLines / totalLines) * 10000) / 100 : 0;
  const avgFileLines =
    entries.length > 0 ? Math.round((totalLines / entries.length) * 10) / 10 : 0;

  return {
    fileCount: entries.length,
    sourceFileCount,
    testFileCount,
    totalLines,
    sourceLines,
    testLines,
    commentLineRatioPct,
    avgFileLines,
    commitShaBound: /^[0-9a-f]{40}$/i.test(String(commitSha || '')),
  };
}

export function sanitizeAiUseDisclosure(raw: any): AiUseDisclosureRecord {
  const now = new Date().toISOString();
  if (!raw || typeof raw !== 'object') {
    return {
      level: 'undisclosed',
      toolsUsed: [],
      notes: '',
      declaredAt: now,
    };
  }
  const allowedLevels: AiUseDisclosureLevel[] = [
    'none',
    'assisted',
    'generated_and_edited',
    'undisclosed',
  ];
  const candidate = String(raw.level || 'undisclosed').trim().toLowerCase() as AiUseDisclosureLevel;
  const level = allowedLevels.includes(candidate) ? candidate : 'undisclosed';
  const toolsUsed = Array.isArray(raw.toolsUsed)
    ? raw.toolsUsed
        .map((t: unknown) => String(t || '').trim().slice(0, 48))
        .filter(Boolean)
        .slice(0, 10)
    : [];
  const notes = String(raw.notes || '').trim().slice(0, 500);

  return { level, toolsUsed, notes, declaredAt: now };
}

export function generateVivaPrompts(
  files: Record<string, string>,
  aiDisclosure: AiUseDisclosureRecord,
  similarityFlagged: boolean
): string[] {
  const prompts: string[] = [];
  const fnNames = new Set<string>();

  for (const [relPath, content] of Object.entries(files || {})) {
    if (relPath.toLowerCase().includes('test') || relPath.endsWith('.json')) continue;
    const matches = String(content || '').matchAll(
      /\b(?:export\s+)?(?:async\s+)?function\s+([a-zA-Z0-9_]{3,40})\s*\(/g
    );
    for (const m of matches) {
      if (m[1]) fnNames.add(`${m[1]} (${relPath})`);
      if (fnNames.size >= 3) break;
    }
    if (fnNames.size >= 3) break;
  }

  for (const fnRef of fnNames) {
    prompts.push(
      `Walk through how ${fnRef} handles invalid or boundary inputs without changing its public contract.`
    );
  }

  if (prompts.length === 0) {
    prompts.push(
      'Explain your module decomposition and which single edge case would break your current implementation first.'
    );
  }

  if (aiDisclosure.level === 'assisted' || aiDisclosure.level === 'generated_and_edited') {
    prompts.push(
      'Identify one decision where you verified, corrected, or rejected AI-suggested code and explain how you tested it.'
    );
  }

  if (similarityFlagged) {
    prompts.push(
      'Live review required: walk through the submitted logic line-by-line and implement a small requested variation.'
    );
  }

  return prompts.slice(0, 5);
}

export function analyzeSubmissionIntegrity(params: {
  submissionId: string;
  studentIdentifier: string;
  assessmentId?: string;
  commitSha: string;
  files: Record<string, string>;
  priorFingerprints: SubmissionCodeFingerprint[];
  aiDisclosure?: unknown;
  similarityThresholdPct?: number;
}): IntegrityAnalysisReport {
  const fingerprint = buildSubmissionFingerprint({
    submissionId: params.submissionId,
    studentIdentifier: params.studentIdentifier,
    assessmentId: params.assessmentId,
    commitSha: params.commitSha,
    files: params.files,
  });
  const contribution = computeContributionMetrics(params.files, params.commitSha);
  const similarity = compareAgainstPriorFingerprints(
    fingerprint,
    params.priorFingerprints,
    params.similarityThresholdPct
  );
  const aiDisclosure = sanitizeAiUseDisclosure(params.aiDisclosure);
  const vivaPrompts = generateVivaPrompts(params.files, aiDisclosure, similarity.flaggedForReview);

  return {
    analyzedAt: new Date().toISOString(),
    contribution,
    similarity,
    aiDisclosure,
    vivaPrompts,
    fingerprint,
  };
}
