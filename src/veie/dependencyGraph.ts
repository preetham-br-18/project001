import path from 'path';
import {
  CryptographicEvidenceLeaf,
  DependencyGraph,
  DependencyGraphEdge,
  DependencyGraphNode,
  ImmutableSourceCapture,
  InvalidationReason,
  IsolatedTestCaseSpec,
  MerkleInclusionProof,
  SelectiveExecutionPlan,
  SelectiveTestDecision,
  SourceTreeDiff,
  TestDependencyFingerprint,
  VEIE_SCHEMA_VERSION,
} from './types.ts';
import { sha256Hex } from './sourceCapture.ts';

const CANDIDATE_EXTENSIONS = [
  '',
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '/index.ts',
  '/index.tsx',
  '/index.js',
  '/index.mjs',
];

function normalizeRelPath(p: string): string {
  return path.posix.normalize(p.replace(/\\/g, '/').replace(/^\/+/, ''));
}

export interface ParsedFileDependencies {
  staticImports: string[];
  hasDynamicImports: boolean;
}

/**
 * Extracts static ES/CJS dependencies and detects dynamic import / eval constructs
 * that cannot be statically resolved with certainty.
 */
export function parseStaticDependencies(sourceCode: string): ParsedFileDependencies {
  const code = String(sourceCode || '');
  // Strip block and line comments for cleaner static analysis
  const stripped = code
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');

  const staticImports = new Set<string>();
  const esRegex = /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  const cjsRegex = /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  const staticDynImportRegex = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

  let m: RegExpExecArray | null;
  while ((m = esRegex.exec(stripped)) !== null) {
    if (m[1]) staticImports.add(m[1]);
  }
  while ((m = cjsRegex.exec(stripped)) !== null) {
    if (m[1]) staticImports.add(m[1]);
  }
  while ((m = staticDynImportRegex.exec(stripped)) !== null) {
    if (m[1]) staticImports.add(m[1]);
  }

  // Detect dynamic import(...) or require(...) where argument is NOT a plain string literal
  const dynRequireNonLiteral = /\brequire\s*\(\s*(?!['"][^'"]+['"]\s*\))[^)]+\)/;
  const dynImportNonLiteral = /\bimport\s*\(\s*(?!['"][^'"]+['"]\s*\))[^)]+\)/;
  const runtimeEval = /\b(?:eval|Function)\s*\(/;

  const hasDynamicImports =
    dynRequireNonLiteral.test(stripped) ||
    dynImportNonLiteral.test(stripped) ||
    runtimeEval.test(stripped);

  return {
    staticImports: Array.from(staticImports).sort(),
    hasDynamicImports,
  };
}

export function resolveRelativeModulePath(
  fromFile: string,
  specifier: string,
  availablePaths: Set<string>
): string | null {
  if (!specifier.startsWith('./') && !specifier.startsWith('../')) {
    return null; // External package / Node built-in handled via lockfile + package.json
  }
  const fromDir = path.posix.dirname(normalizeRelPath(fromFile));
  const baseTarget = normalizeRelPath(path.posix.join(fromDir === '.' ? '' : fromDir, specifier));

  for (const ext of CANDIDATE_EXTENSIONS) {
    const candidate = normalizeRelPath(`${baseTarget}${ext}`);
    if (availablePaths.has(candidate)) {
      return candidate;
    }
  }
  return null;
}

export function buildDependencyGraph(params: {
  sourceCapture: ImmutableSourceCapture;
  files: Record<string, string>;
  testCases: IsolatedTestCaseSpec[];
  environmentFingerprint: string;
  inputSeedsByTestId: Record<string, string>;
}): DependencyGraph {
  const normalizedFiles = new Map<string, string>();
  for (const [k, v] of Object.entries(params.files || {})) {
    normalizedFiles.set(normalizeRelPath(k), v);
  }
  const availablePaths = new Set(normalizedFiles.keys());

  const nodesMap = new Map<string, DependencyGraphNode>();
  const edges: DependencyGraphEdge[] = [];
  const dynamicImportNodes: string[] = [];

  const envNodeId = `env:${params.environmentFingerprint}`;
  nodesMap.set(envNodeId, {
    id: envNodeId,
    kind: 'ENV_IMAGE',
    pathOrKey: params.environmentFingerprint,
    contentHash: params.environmentFingerprint,
  });

  // 1. Add source, lockfile, and build_config nodes from immutable manifest
  for (const entry of params.sourceCapture.files) {
    const normPath = normalizeRelPath(entry.path);
    const kind =
      entry.kind === 'lockfile'
        ? 'LOCKFILE'
        : entry.kind === 'build_config'
        ? 'BUILD_CONFIG'
        : 'SOURCE_FILE';

    const rawCode = normalizedFiles.get(normPath) ?? '';
    const parsed =
      kind === 'SOURCE_FILE' && /\.(?:[cm]?[jt]sx?)$/i.test(normPath)
        ? parseStaticDependencies(rawCode)
        : { staticImports: [], hasDynamicImports: false };

    const nodeId = `${kind === 'LOCKFILE' ? 'lockfile' : kind === 'BUILD_CONFIG' ? 'config' : 'file'}:${normPath}`;
    if (parsed.hasDynamicImports) {
      dynamicImportNodes.push(nodeId);
    }

    nodesMap.set(nodeId, {
      id: nodeId,
      kind,
      pathOrKey: normPath,
      contentHash: entry.sha256,
      hasDynamicImports: parsed.hasDynamicImports,
    });

    if (kind === 'SOURCE_FILE') {
      for (const spec of parsed.staticImports) {
        const resolved = resolveRelativeModulePath(normPath, spec, availablePaths);
        if (resolved) {
          edges.push({
            from: nodeId,
            to: `file:${resolved}`,
            relation: 'imports',
          });
        }
      }
    }
  }

  // Track global lockfile & build_config node IDs
  const lockfileNodes = Array.from(nodesMap.values()).filter((n) => n.kind === 'LOCKFILE');
  const buildConfigNodes = Array.from(nodesMap.values()).filter((n) => n.kind === 'BUILD_CONFIG');

  // 2. Add RUBRIC_REQUIREMENT, TEST_INPUT, and TEST_CASE nodes
  for (const tc of params.testCases) {
    const rubricNodeId = `rubric:${tc.rubricRequirementId}`;
    if (!nodesMap.has(rubricNodeId)) {
      nodesMap.set(rubricNodeId, {
        id: rubricNodeId,
        kind: 'RUBRIC_REQUIREMENT',
        pathOrKey: tc.rubricRequirementId,
        contentHash: sha256Hex(`rubric:${tc.rubricRequirementId}`),
      });
    }

    const inputSeedDigest = params.inputSeedsByTestId[tc.testId] || sha256Hex('deterministic-default-seed');
    const inputNodeId = `input:${tc.testId}`;
    nodesMap.set(inputNodeId, {
      id: inputNodeId,
      kind: 'TEST_INPUT',
      pathOrKey: tc.testId,
      contentHash: inputSeedDigest,
    });

    const entryPath = normalizeRelPath(tc.entryFile);
    const entryHash =
      params.sourceCapture.files.find((f) => normalizeRelPath(f.path) === entryPath)?.sha256 ||
      sha256Hex(normalizedFiles.get(entryPath) || tc.entryFile);

    const testNodeId = `test:${tc.testId}`;
    nodesMap.set(testNodeId, {
      id: testNodeId,
      kind: 'TEST_CASE',
      pathOrKey: tc.testId,
      contentHash: sha256Hex(`${tc.testId}|${tc.testVersion}|${tc.command}|${tc.args.join(' ')}|${entryHash}`),
      metadata: {
        testVersion: tc.testVersion,
        entryFile: entryPath,
        isHidden: Boolean(tc.isHidden),
      },
    });

    edges.push({ from: testNodeId, to: envNodeId, relation: 'runs_on' });
    edges.push({ from: testNodeId, to: inputNodeId, relation: 'consumes_input' });
    edges.push({ from: testNodeId, to: rubricNodeId, relation: 'evidences_rubric' });

    if (nodesMap.has(`file:${entryPath}`)) {
      edges.push({ from: testNodeId, to: `file:${entryPath}`, relation: 'tests' });
    }
    for (const lf of lockfileNodes) {
      edges.push({ from: testNodeId, to: lf.id, relation: 'locked_by' });
    }
    for (const bc of buildConfigNodes) {
      edges.push({ from: testNodeId, to: bc.id, relation: 'configured_by' });
    }
  }

  const sortedNodes = Array.from(nodesMap.values()).sort((a, b) => a.id.localeCompare(b.id));
  const sortedEdges = [...edges].sort((a, b) =>
    `${a.from}->${a.to}:${a.relation}`.localeCompare(`${b.from}->${b.to}:${b.relation}`)
  );

  const graphDigest = sha256Hex(
    JSON.stringify({
      commitSha: params.sourceCapture.commitSha,
      environmentFingerprint: params.environmentFingerprint,
      nodes: sortedNodes.map((n) => [n.id, n.kind, n.contentHash, Boolean(n.hasDynamicImports)]),
      edges: sortedEdges,
    })
  );

  return {
    schemaVersion: VEIE_SCHEMA_VERSION,
    graphDigest,
    commitSha: params.sourceCapture.commitSha,
    environmentFingerprint: params.environmentFingerprint,
    nodes: sortedNodes,
    edges: sortedEdges,
    hasDynamicImportRisk: dynamicImportNodes.length > 0,
    dynamicImportNodes: dynamicImportNodes.sort(),
  };
}

/**
 * Computes transitive dependency closure and cryptographic fingerprint for each test case.
 */
export function computeTestDependencyFingerprints(params: {
  graph: DependencyGraph;
  testCases: IsolatedTestCaseSpec[];
  inputSeedsByTestId: Record<string, string>;
}): TestDependencyFingerprint[] {
  const nodeMap = new Map(params.graph.nodes.map((n) => [n.id, n]));
  const adj = new Map<string, string[]>();
  for (const edge of params.graph.edges) {
    const list = adj.get(edge.from) || [];
    list.push(edge.to);
    adj.set(edge.from, list);
  }

  return params.testCases.map((tc) => {
    const startId = `test:${tc.testId}`;
    const visited = new Set<string>();
    const queue = [startId];

    while (queue.length > 0) {
      const curr = queue.shift()!;
      if (visited.has(curr)) continue;
      visited.add(curr);
      const nextList = adj.get(curr) || [];
      for (const nextId of nextList) {
        if (!visited.has(nextId)) {
          queue.push(nextId);
        }
      }
    }

    const transitiveDependencies = Array.from(visited)
      .sort()
      .map((nodeId) => {
        const node = nodeMap.get(nodeId);
        return {
          nodeId,
          kind: node?.kind || 'SOURCE_FILE',
          contentHash: node?.contentHash || 'missing',
        };
      });

    const inputSeedDigest =
      params.inputSeedsByTestId[tc.testId] || sha256Hex('deterministic-default-seed');

    const dependencyFingerprint = sha256Hex(
      JSON.stringify({
        testId: tc.testId,
        testVersion: tc.testVersion,
        rubricRequirementId: tc.rubricRequirementId,
        environmentFingerprint: params.graph.environmentFingerprint,
        inputSeedDigest,
        transitiveDependencies,
      })
    );

    return {
      testId: tc.testId,
      testVersion: tc.testVersion,
      rubricRequirementId: tc.rubricRequirementId,
      environmentFingerprint: params.graph.environmentFingerprint,
      inputSeedDigest,
      transitiveDependencies,
      dependencyFingerprint,
    };
  });
}

export interface SelectiveBaselineContext {
  commitSha: string;
  environmentFingerprint: string;
  testFingerprints: TestDependencyFingerprint[];
  evidenceLeaves: CryptographicEvidenceLeaf[];
  inclusionProofs: Record<string, MerkleInclusionProof>;
  merkleRoot: string;
  verifyPriorLeaf?: (
    leaf: CryptographicEvidenceLeaf,
    proof: MerkleInclusionProof | undefined,
    merkleRoot: string
  ) => boolean;
}

/**
 * Dependency-Aware Selective Re-Execution Planner.
 * Reuses prior results ONLY if all transitive dependencies, environment image,
 * lockfiles, build configs, test inputs, and cryptographic evidence checks pass.
 * Falls back conservatively to full invalidation whenever dependency safety cannot
 * be guaranteed (e.g., lockfile/build_config/env change or dynamic imports).
 */
export function planSelectiveExecution(params: {
  sourceCapture: ImmutableSourceCapture;
  graph: DependencyGraph;
  fingerprints: TestDependencyFingerprint[];
  sourceDiff?: SourceTreeDiff;
  baseline?: SelectiveBaselineContext;
  explicitFullRerun?: boolean;
}): SelectiveExecutionPlan {
  const { sourceCapture, graph, fingerprints, sourceDiff, baseline, explicitFullRerun } = params;
  const changedSet = new Set(sourceDiff?.allChangedFiles || []);

  let globalInvalidationReason: InvalidationReason | null = null;
  let summaryReason = 'Per-test dependency fingerprint evaluation completed.';

  if (explicitFullRerun) {
    globalInvalidationReason = 'explicit_full_rerun';
    summaryReason = 'Explicit full re-execution requested.';
  } else if (!baseline) {
    globalInvalidationReason = 'no_prior_baseline';
    summaryReason = 'No prior verified baseline evidence exists; full sandbox execution required.';
  } else if (baseline.environmentFingerprint !== graph.environmentFingerprint) {
    globalInvalidationReason = 'environment_image_changed';
    summaryReason =
      'Execution environment image or runtime fingerprint changed; full invalidation enforced.';
  } else if (sourceDiff && (sourceDiff.lockfileChanged || sourceDiff.buildConfigChanged)) {
    globalInvalidationReason = 'global_config_or_lockfile_change';
    summaryReason =
      'Dependency lockfile or build configuration changed; conservative full invalidation enforced.';
  } else if (graph.hasDynamicImportRisk) {
    globalInvalidationReason = 'dynamic_dependency_conservative_fallback';
    summaryReason = `Dynamic import or runtime reflection detected (${graph.dynamicImportNodes.join(
      ', '
    )}); conservative full invalidation enforced.`;
  }

  if (globalInvalidationReason) {
    const decisions: SelectiveTestDecision[] = fingerprints.map((fp) => ({
      testId: fp.testId,
      action: 'execute',
      invalidationReason: globalInvalidationReason!,
      previousFingerprint: baseline?.testFingerprints.find((b) => b.testId === fp.testId)
        ?.dependencyFingerprint,
      currentFingerprint: fp.dependencyFingerprint,
      affectedByFiles: Array.from(changedSet).sort(),
    }));
    return {
      schemaVersion: VEIE_SCHEMA_VERSION,
      commitSha: sourceCapture.commitSha,
      baselineCommitSha: baseline?.commitSha,
      conservativeFullInvalidation: true,
      invalidationSummaryReason: summaryReason,
      decisions,
      testsToExecute: decisions.map((d) => d.testId),
      testsEligibleForReuse: [],
    };
  }

  const prevFpMap = new Map(baseline!.testFingerprints.map((f) => [f.testId, f]));
  const prevLeafMap = new Map(baseline!.evidenceLeaves.map((l) => [l.testId, l]));

  const decisions: SelectiveTestDecision[] = fingerprints.map((currFp) => {
    const prevFp = prevFpMap.get(currFp.testId);
    const prevLeaf = prevLeafMap.get(currFp.testId);
    const prevProof = prevLeaf ? baseline!.inclusionProofs[prevLeaf.leafDigest] : undefined;

    const affectedByFiles = currFp.transitiveDependencies
      .map((d) => d.nodeId.replace(/^(?:file|config|lockfile):/, ''))
      .filter((p) => changedSet.has(p));

    if (!prevFp || !prevLeaf) {
      return {
        testId: currFp.testId,
        action: 'execute',
        invalidationReason: 'no_prior_baseline',
        currentFingerprint: currFp.dependencyFingerprint,
        affectedByFiles,
      };
    }

    const leafValid = baseline!.verifyPriorLeaf
      ? baseline!.verifyPriorLeaf(prevLeaf, prevProof, baseline!.merkleRoot)
      : Boolean(prevLeaf.leafDigest && prevProof);

    if (
      !leafValid ||
      prevLeaf.commitSha !== baseline!.commitSha ||
      prevLeaf.dependencyFingerprint !== prevFp.dependencyFingerprint
    ) {
      return {
        testId: currFp.testId,
        action: 'execute',
        invalidationReason: 'prior_evidence_verification_failed',
        previousFingerprint: prevFp.dependencyFingerprint,
        currentFingerprint: currFp.dependencyFingerprint,
        affectedByFiles,
      };
    }

    if (prevFp.inputSeedDigest !== currFp.inputSeedDigest) {
      return {
        testId: currFp.testId,
        action: 'execute',
        invalidationReason: 'seed_changed',
        previousFingerprint: prevFp.dependencyFingerprint,
        currentFingerprint: currFp.dependencyFingerprint,
        affectedByFiles,
      };
    }

    if (prevFp.dependencyFingerprint !== currFp.dependencyFingerprint) {
      return {
        testId: currFp.testId,
        action: 'execute',
        invalidationReason: 'dependency_fingerprint_changed',
        previousFingerprint: prevFp.dependencyFingerprint,
        currentFingerprint: currFp.dependencyFingerprint,
        affectedByFiles,
      };
    }

    return {
      testId: currFp.testId,
      action: 'reuse',
      invalidationReason: 'none_reused',
      previousFingerprint: prevFp.dependencyFingerprint,
      currentFingerprint: currFp.dependencyFingerprint,
      affectedByFiles: [],
    };
  });

  const testsToExecute = decisions.filter((d) => d.action === 'execute').map((d) => d.testId);
  const testsEligibleForReuse = decisions.filter((d) => d.action === 'reuse').map((d) => d.testId);

  return {
    schemaVersion: VEIE_SCHEMA_VERSION,
    commitSha: sourceCapture.commitSha,
    baselineCommitSha: baseline?.commitSha,
    conservativeFullInvalidation: false,
    invalidationSummaryReason: `${testsToExecute.length} test(s) invalidated; ${testsEligibleForReuse.length} test(s) safely reused via verified dependency fingerprints.`,
    decisions,
    testsToExecute,
    testsEligibleForReuse,
  };
}
