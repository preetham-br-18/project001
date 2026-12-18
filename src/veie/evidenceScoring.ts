import {
  CryptographicEvidenceLeaf,
  EvidenceAuditTrailEntry,
  EvidenceConstrainedEvaluation,
  HumanApprovalDecision,
  MerkleInclusionProof,
  QualitativeFeedbackNote,
  RubricEvidenceMapping,
  RubricRequirementSpec,
  VEIE_SCHEMA_VERSION,
} from './types.ts';
import { verifyMerkleInclusionProof } from './cryptoEvidence.ts';
import { sha256Hex } from './sourceCapture.ts';

/**
 * Module 5: Evidence-Constrained Scoring Engine.
 * Strictly maps rubric requirements to cryptographically verified execution leaves.
 * - Requirements without valid execution evidence receive 0 execution-verified points.
 * - AI qualitative feedback is strictly advisory and CANNOT manufacture or inflate scores.
 * - Human approval / manual adjustments remain separated from verifiedExecutionScore.
 */
export function evaluateRubricWithEvidence(params: {
  evaluationId: string;
  submissionId: string;
  rubricVersion: string;
  rubricRequirements: RubricRequirementSpec[];
  evidenceLeaves: CryptographicEvidenceLeaf[];
  inclusionProofs: Record<string, MerkleInclusionProof>;
  merkleRoot: string;
  qualitativeFeedback?: Omit<QualitativeFeedbackNote, 'cannotManufactureExecutionEvidence'>;
  humanApproval?: HumanApprovalDecision;
  existingAuditTrail?: EvidenceAuditTrailEntry[];
}): EvidenceConstrainedEvaluation {
  const leafByTestId = new Map<string, CryptographicEvidenceLeaf>();
  for (const leaf of params.evidenceLeaves) {
    leafByTestId.set(leaf.testId, leaf);
  }

  let verifiedExecutionScore = 0;
  let maxExecutionScore = 0;

  const requirementMappings: RubricEvidenceMapping[] = params.rubricRequirements.map((req) => {
    maxExecutionScore += req.maxPoints;

    if (!req.requiredTestIds || req.requiredTestIds.length === 0) {
      return {
        requirementId: req.requirementId,
        title: req.title,
        maxPoints: req.maxPoints,
        awardedExecutionScore: 0,
        evidenceStatus: 'unverified_no_execution',
        linkedTestIds: [],
        verifiedLeafDigests: [],
        rationale:
          'No sandbox execution tests mapped to this rubric requirement; execution-verified score constrained to 0.',
      };
    }

    let validLeaves = 0;
    let passingLeaves = 0;
    let tamperedLeaves = 0;
    const verifiedLeafDigests: string[] = [];

    for (const testId of req.requiredTestIds) {
      const leaf = leafByTestId.get(testId);
      if (!leaf) continue;
      const proof = params.inclusionProofs[leaf.leafDigest];
      const verified = verifyMerkleInclusionProof(leaf, proof, params.merkleRoot);
      if (!verified) {
        tamperedLeaves += 1;
        continue;
      }
      validLeaves += 1;
      verifiedLeafDigests.push(leaf.leafDigest);
      if (leaf.passed && leaf.exitStatus === 0) {
        passingLeaves += 1;
      }
    }

    if (tamperedLeaves > 0) {
      return {
        requirementId: req.requirementId,
        title: req.title,
        maxPoints: req.maxPoints,
        awardedExecutionScore: 0,
        evidenceStatus: 'tampered_or_invalid_proof',
        linkedTestIds: req.requiredTestIds,
        verifiedLeafDigests,
        rationale: `Detected ${tamperedLeaves} evidence leaf(s) with invalid digest or Merkle inclusion proof; score rejected to 0.`,
      };
    }

    if (validLeaves === 0) {
      return {
        requirementId: req.requirementId,
        title: req.title,
        maxPoints: req.maxPoints,
        awardedExecutionScore: 0,
        evidenceStatus: 'unverified_no_execution',
        linkedTestIds: req.requiredTestIds,
        verifiedLeafDigests: [],
        rationale:
          'No verified sandbox execution evidence found for mapped tests; execution-verified score constrained to 0.',
      };
    }

    const ratio = passingLeaves / req.requiredTestIds.length;
    const minRatio = typeof req.minPassRatio === 'number' ? req.minPassRatio : 1.0;

    let awarded = 0;
    let evidenceStatus: RubricEvidenceMapping['evidenceStatus'] = 'failed_verification';
    let rationale = '';

    if (validLeaves === req.requiredTestIds.length && ratio >= minRatio) {
      awarded = Math.round(req.maxPoints * ratio);
      evidenceStatus =
        ratio === 1 ? 'execution_verified' : 'partial_execution_verified';
      rationale = `Verified ${passingLeaves}/${req.requiredTestIds.length} test execution leaves with valid Merkle proofs.`;
    } else if (passingLeaves > 0 && ratio > 0 && minRatio < 1) {
      awarded = Math.round(req.maxPoints * ratio);
      evidenceStatus = 'partial_execution_verified';
      rationale = `Partial verified test pass (${passingLeaves}/${req.requiredTestIds.length}).`;
    } else {
      awarded = 0;
      evidenceStatus = 'failed_verification';
      rationale = `Only ${passingLeaves}/${req.requiredTestIds.length} required tests passed (minimum pass ratio ${minRatio}); score constrained to 0.`;
    }

    verifiedExecutionScore += awarded;

    return {
      requirementId: req.requirementId,
      title: req.title,
      maxPoints: req.maxPoints,
      awardedExecutionScore: awarded,
      evidenceStatus,
      linkedTestIds: req.requiredTestIds,
      verifiedLeafDigests,
      rationale,
    };
  });

  const now = new Date().toISOString();
  const auditTrail: EvidenceAuditTrailEntry[] = [
    ...(params.existingAuditTrail || []),
    {
      eventId: `veie-evt-${sha256Hex(`${params.evaluationId}|${now}|score`).slice(0, 12)}`,
      timestamp: now,
      actorType: 'system',
      actorId: 'veie-evidence-scoring',
      action: 'EVIDENCE_CONSTRAINED_SCORING_COMPLETED',
      details: `Scored ${verifiedExecutionScore}/${maxExecutionScore} strictly from verified Merkle execution leaves.`,
      digestRef: params.merkleRoot,
    },
  ];

  const qualitativeFeedback: QualitativeFeedbackNote = params.qualitativeFeedback
    ? {
        ...params.qualitativeFeedback,
        cannotManufactureExecutionEvidence: true,
      }
    : {
        source: 'NONE',
        summary: 'No advisory qualitative review attached.',
        strengths: [],
        improvementSuggestions: [],
        cannotManufactureExecutionEvidence: true,
      };

  if (qualitativeFeedback.source === 'AI_ADVISORY') {
    auditTrail.push({
      eventId: `veie-evt-${sha256Hex(`${params.evaluationId}|${now}|ai`).slice(0, 12)}`,
      timestamp: now,
      actorType: 'ai_advisory',
      actorId: qualitativeFeedback.modelName || 'advisory-reviewer',
      action: 'AI_QUALITATIVE_NOTE_ATTACHED',
      details: 'Advisory qualitative note recorded; execution score remains isolated from AI commentary.',
    });
  }

  const humanApproval: HumanApprovalDecision = params.humanApproval || {
    reviewerUid: 'pending',
    reviewerName: 'Pending Admin Review',
    decision: 'pending',
    notes: 'Awaiting optional admin sign-off.',
  };

  return {
    schemaVersion: VEIE_SCHEMA_VERSION,
    evaluationId: params.evaluationId,
    submissionId: params.submissionId,
    rubricVersion: params.rubricVersion,
    verifiedExecutionScore,
    maxExecutionScore,
    passedExecutionThreshold:
      maxExecutionScore > 0 && verifiedExecutionScore >= Math.ceil(maxExecutionScore * 0.7),
    requirementMappings,
    qualitativeFeedback,
    humanApproval,
    auditTrail,
  };
}
