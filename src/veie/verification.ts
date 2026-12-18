import {
  IndependentVerificationReport,
  IsolatedTestCaseSpec,
  SandboxExecutionResult,
  VEIE_SCHEMA_VERSION,
  VeieEvidenceBundle,
  VeieSignedCredential,
} from './types.ts';
import {
  VeieKeyringManager,
  buildMerkleTree,
  verifyEvidenceLeafDigest,
  verifyMerkleInclusionProof,
} from './cryptoEvidence.ts';
import { isImmutableCommitSha, sha256Hex } from './sourceCapture.ts';
import {
  DEFAULT_SANDBOX_LIMITS,
  executeInIsolatedSandbox,
} from './sandboxClient.ts';

/**
 * Module 7: Independent Public / Employer Verification Engine.
 * Verifies Ed25519 signature, key trust status, Merkle root, per-leaf inclusion proofs,
 * immutable commit SHA binding, revocation status, and execution-score consistency.
 * Returns ZERO student PII (no email, phone, or internal auth UID).
 */
export function verifyVeieCredential(params: {
  credentialId: string;
  credential?: VeieSignedCredential;
  keyring: VeieKeyringManager;
  bundle?: VeieEvidenceBundle;
}): IndependentVerificationReport {
  const verifiedAt = new Date().toISOString();
  const failureReasons: string[] = [];

  if (!params.credential) {
    return {
      schemaVersion: VEIE_SCHEMA_VERSION,
      credentialId: params.credentialId,
      verifiedAt,
      overallValid: false,
      checks: {
        credentialFound: false,
        notRevoked: false,
        ed25519SignatureValid: false,
        signingKeyTrusted: false,
        merkleRootValid: false,
        allInclusionProofsValid: false,
        commitShaImmutableFormat: false,
        executionVerifiedScoreConsistent: false,
      },
      leafProofResults: [],
      failureReasons: ['Credential ID not found in VEIE registry.'],
    };
  }

  const cred = params.credential;
  const payload = cred.payload;
  const notRevoked = payload.status === 'valid';
  if (!notRevoked) {
    failureReasons.push(
      `Credential revoked${payload.revokedReason ? `: ${payload.revokedReason}` : '.'}`
    );
  }

  const sigCheck = params.keyring.verifyPayload(payload, cred.signature);
  if (!sigCheck.valid) {
    failureReasons.push(sigCheck.reason || 'Credential Ed25519 signature invalid.');
  }

  const commitFormatOk = isImmutableCommitSha(payload.commitSha);
  if (!commitFormatOk) {
    failureReasons.push('Credential commit reference is not an immutable SHA-1/SHA-256 commit digest.');
  }

  const leaves = cred.publicBundleSummary?.evidenceLeaves || [];
  const proofs = cred.publicBundleSummary?.inclusionProofs || {};

  // Check commit SHA consistency across every evidence leaf
  const allLeavesMatchCommit = leaves.every((l) => l.commitSha === payload.commitSha);
  if (!allLeavesMatchCommit) {
    failureReasons.push('One or more evidence leaves reference a mismatched commit SHA.');
  }

  // Verify Merkle root recomputation matches payload.merkleRoot
  const recomputedTree = buildMerkleTree(leaves);
  const merkleRootValid =
    leaves.length > 0 && recomputedTree.rootHash === payload.merkleRoot;
  if (!merkleRootValid) {
    failureReasons.push(
      leaves.length === 0
        ? 'No execution evidence leaves attached to credential.'
        : 'Recomputed Merkle root does not match signed credential Merkle root.'
    );
  }

  const leafProofResults = leaves.map((leaf) => {
    const proof = proofs[leaf.leafDigest];
    const digestOk = verifyEvidenceLeafDigest(leaf);
    const proofOk = digestOk && verifyMerkleInclusionProof(leaf, proof, payload.merkleRoot);
    return {
      testId: leaf.testId,
      leafDigest: leaf.leafDigest,
      inclusionProofValid: proofOk,
      executionMode: leaf.executionMode,
      passed: leaf.passed,
    };
  });

  const allInclusionProofsValid =
    leafProofResults.length > 0 && leafProofResults.every((r) => r.inclusionProofValid);
  if (!allInclusionProofsValid) {
    failureReasons.push('One or more evidence leaves failed digest or Merkle inclusion proof verification.');
  }

  // Verify execution-constrained score consistency (zero phantom points allowed)
  const mappings = cred.publicBundleSummary?.requirementMappings || [];
  const sumMappings = mappings.reduce((acc, m) => acc + Number(m.awardedExecutionScore || 0), 0);
  const leafById = new Map(leaves.map((l) => [l.testId, l]));
  const mappingsBackedByLeaves = mappings.every((m) => {
    if (m.awardedExecutionScore <= 0) return true;
    return (
      m.linkedTestIds.length > 0 &&
      m.linkedTestIds.every((tid) => {
        const l = leafById.get(tid);
        return l && l.passed && l.exitStatus === 0 && verifyEvidenceLeafDigest(l);
      })
    );
  });

  let bundleMatches = true;
  if (params.bundle) {
    const { bundleSignature: _omit, ...bundleUnsigned } = params.bundle;
    const bundleSigCheck = params.keyring.verifyPayload(bundleUnsigned, params.bundle.bundleSignature);
    if (!bundleSigCheck.valid || params.bundle.merkleRoot !== payload.merkleRoot) {
      bundleMatches = false;
      failureReasons.push('Underlying signed evidence bundle failed signature or Merkle root binding check.');
    }
  }

  const executionVerifiedScoreConsistent =
    sumMappings === payload.verifiedExecutionScore &&
    payload.verifiedExecutionScore <= payload.maxExecutionScore &&
    mappingsBackedByLeaves &&
    bundleMatches;

  if (!executionVerifiedScoreConsistent) {
    failureReasons.push(
      'Execution-verified score consistency check failed against Merkle-verified test evidence.'
    );
  }

  const commitShaImmutableFormat = commitFormatOk && allLeavesMatchCommit;

  const overallValid =
    notRevoked &&
    sigCheck.valid &&
    sigCheck.keyTrusted &&
    merkleRootValid &&
    allInclusionProofsValid &&
    commitShaImmutableFormat &&
    executionVerifiedScoreConsistent;

  return {
    schemaVersion: VEIE_SCHEMA_VERSION,
    credentialId: params.credentialId,
    verifiedAt,
    overallValid,
    checks: {
      credentialFound: true,
      notRevoked,
      ed25519SignatureValid: sigCheck.valid,
      signingKeyTrusted: sigCheck.keyTrusted,
      merkleRootValid,
      allInclusionProofsValid,
      commitShaImmutableFormat,
      executionVerifiedScoreConsistent,
    },
    credentialSummary: payload,
    signingKeyInfo: sigCheck.keyInfo,
    leafProofResults,
    failureReasons,
  };
}

export interface ControlledRerunReport {
  credentialId: string;
  commitSha: string;
  rerunExecutedAt: string;
  allMatchedOriginalDigests: boolean;
  results: Array<{
    testId: string;
    originalOutputDigest: string;
    rerunOutputDigest: string;
    digestMatched: boolean;
    passed: boolean;
    wallTimeMs: number;
    sandboxResult: SandboxExecutionResult;
  }>;
}

/**
 * Performs an independent controlled rerun of non-hidden test cases against
 * the captured workspace files in the isolated sandbox service and compares output digests.
 */
export async function performControlledRerun(params: {
  credential: VeieSignedCredential;
  files: Record<string, string>;
  testCases: IsolatedTestCaseSpec[];
  environmentImage: string;
  sandboxRunnerUrl?: string;
  sandboxRunnerToken?: string;
}): Promise<ControlledRerunReport> {
  const leafById = new Map(
    params.credential.publicBundleSummary.evidenceLeaves.map((l) => [l.testId, l])
  );
  const publicTests = params.testCases.filter((tc) => !tc.isHidden && leafById.has(tc.testId));

  const results: ControlledRerunReport['results'] = [];
  for (const tc of publicTests) {
    const origLeaf = leafById.get(tc.testId)!;
    const sandboxResult = await executeInIsolatedSandbox(
      {
        executionId: `rerun-${sha256Hex(`${params.credential.payload.credentialId}|${tc.testId}|${Date.now()}`).slice(0, 12)}`,
        commitSha: params.credential.payload.commitSha,
        environmentImage: params.environmentImage,
        testCase: tc,
        files: params.files,
        inputSeedDigest: origLeaf.inputSeedDigest,
        limits: {
          ...DEFAULT_SANDBOX_LIMITS,
          timeoutMs: tc.timeoutMs || DEFAULT_SANDBOX_LIMITS.timeoutMs,
        },
      },
      {
        runnerUrl: params.sandboxRunnerUrl,
        runnerToken: params.sandboxRunnerToken,
      }
    );

    results.push({
      testId: tc.testId,
      originalOutputDigest: origLeaf.outputDigest,
      rerunOutputDigest: sandboxResult.outputDigest,
      digestMatched: origLeaf.outputDigest === sandboxResult.outputDigest,
      passed: sandboxResult.passed,
      wallTimeMs: sandboxResult.resourceUsage.wallTimeMs,
      sandboxResult,
    });
  }

  return {
    credentialId: params.credential.payload.credentialId,
    commitSha: params.credential.payload.commitSha,
    rerunExecutedAt: new Date().toISOString(),
    allMatchedOriginalDigests: results.length > 0 && results.every((r) => r.digestMatched),
    results,
  };
}
