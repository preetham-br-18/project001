import crypto from 'crypto';
import type {
  AiCriterionKeyWeights,
  AiEvaluationSubmissionSnapshot,
  AiEvaluationTaskSnapshot,
  AiProviderId,
  AiRequirementResult,
  AiRubricDefinition,
  CriterionScoreResult,
  EvaluationEvidenceSnapshot,
  EvidenceClassification,
  RubricEvidenceStatus,
  StandardEvaluationResult,
} from '../../types/aiEvaluation.ts';

export interface RawProviderEvaluationInput {
  rawText: string;
  providerId: AiProviderId;
  modelId: string;
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
  fallbackUsed: boolean;
  githubEvidenceFetched?: boolean;
  sandboxEvidenceAttached: boolean;
  evidenceSnapshot?: EvaluationEvidenceSnapshot | null;
  evidenceClassification?: EvidenceClassification;
  jobId?: string;
}

export interface ValidationOutcome {
  ok: boolean;
  result?: StandardEvaluationResult;
  error?: string;
}

function roundHalf(value: number): number {
  return Math.round(value * 2) / 2;
}

function clampMarks(value: unknown, maxMarks: number): { value: number; clamped: boolean } {
  const num = Number(value);
  if (!Number.isFinite(num)) return { value: 0, clamped: true };
  const rounded = roundHalf(num);
  if (rounded < 0) return { value: 0, clamped: true };
  if (rounded > maxMarks) return { value: maxMarks, clamped: true };
  return { value: rounded, clamped: rounded !== num };
}

function sanitizeStringList(value: unknown, maxItems = 12, maxLen = 400): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => String(item ?? '').trim().slice(0, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

/**
 * Extracts a JSON object cleanly even if a free-tier model wraps it in markdown
 * fences or adds brief preamble text.
 */
export function extractJsonObjectString(rawText: string): string | null {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    return trimmed;
  }

  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch?.[1]) {
    const inside = fenceMatch[1].trim();
    if (inside.startsWith('{') && inside.endsWith('}')) return inside;
  }

  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return null;
}

/**
 * Projects dynamic parameter-wise criterion scores into the 6 legacy summary
 * keys for backwards compatibility with existing VirIntern evaluation views.
 */
export function projectScoresToLegacyCriteriaScores(
  criterionScores: CriterionScoreResult[],
  maxTotalMarks: number
): AiCriterionKeyWeights {
  const scale = maxTotalMarks > 0 ? 100 / maxTotalMarks : 1;
  const raw: AiCriterionKeyWeights = {
    functionality: 0,
    requirements: 0,
    quality: 0,
    documentation: 0,
    errorHandling: 0,
    originality: 0,
  };
  for (const c of criterionScores) {
    const n = c.name.toLowerCase();
    const pts = c.awardedMarks * scale;
    if (/functional|correct/.test(n)) raw.functionality += pts;
    else if (/requirement|complete|relevance/.test(n)) raw.requirements += pts;
    else if (/quality|structure|clarity|explanation|concept|technical/.test(n)) raw.quality += pts;
    else if (/doc|terminology|presentation|example/.test(n)) raw.documentation += pts;
    else if (/test|validation|error|problem/.test(n)) raw.errorHandling += pts;
    else raw.originality += pts;
  }
  return {
    functionality: Math.round(raw.functionality),
    requirements: Math.round(raw.requirements),
    quality: Math.round(raw.quality),
    documentation: Math.round(raw.documentation),
    errorHandling: Math.round(raw.errorHandling),
    originality: Math.round(raw.originality),
  };
}

/**
 * Strictly validates every criterion independently against the authoritative rubric:
 * 1. Rejects responses missing `criterionScores` or missing explanations for awarded marks.
 * 2. Clamps every criterion to [0, criterion.maxMarks].
 * 3. NEVER allows awarded marks > 0 when evidenceStatus === 'unable_to_verify' (sets 0 + manual review!).
 * 4. Computes `totalScore` strictly as the mathematical sum of validated criterion marks (<= maxTotalMarks).
 * 5. Derives pass/revision_required strictly from rubric passingScore.
 */
export function validateAndStandardizeEvaluation(
  raw: RawProviderEvaluationInput,
  task: AiEvaluationTaskSnapshot,
  submission: AiEvaluationSubmissionSnapshot,
  rubric: AiRubricDefinition
): ValidationOutcome {
  const jsonStr = extractJsonObjectString(raw.rawText);
  if (!jsonStr) {
    return { ok: false, error: 'Model output did not contain a valid JSON object.' };
  }

  let parsed: any;
  try {
    parsed = JSON.parse(jsonStr);
  } catch (err: any) {
    return { ok: false, error: `Invalid JSON returned by ${raw.providerId}: ${err?.message || 'parse error'}` };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Parsed evaluation output must be a JSON object.' };
  }

  const warnings: string[] = [];
  const allowedEvidence = new Set<RubricEvidenceStatus>([
    'verified',
    'partial',
    'missing',
    'unable_to_verify',
  ]);

  const rawArray: any[] = Array.isArray(parsed.criterionScores) ? parsed.criterionScores : [];
  if (rawArray.length === 0) {
    return {
      ok: false,
      error: 'Model response omitted required parameter-wise criterionScores array.',
    };
  }

  const byId = new Map<string, any>();
  const byName = new Map<string, any>();
  for (const item of rawArray) {
    if (!item || typeof item !== 'object') continue;
    if (item.criterionId) byId.set(String(item.criterionId).trim().toLowerCase(), item);
    if (item.name) byName.set(String(item.name).trim().toLowerCase(), item);
  }

  const criterionScores: CriterionScoreResult[] = [];
  let unverifiableCount = 0;

  for (const def of rubric.criteria) {
    const match =
      byId.get(def.criterionId.toLowerCase()) ||
      byName.get(def.name.toLowerCase()) ||
      null;

    if (!match) {
      // Never invent marks for a missing criterion — mark unverifiable & flag manual review!
      unverifiableCount += 1;
      warnings.push(`Criterion "${def.name}" was omitted by provider; set to 0 and flagged for manual review.`);
      criterionScores.push({
        criterionId: def.criterionId,
        name: def.name,
        maxMarks: def.maxMarks,
        description: def.description,
        expectedEvidence: def.expectedEvidence,
        scoringGuidelines: def.scoringGuidelines,
        awardedMarks: 0,
        evidenceStatus: 'unable_to_verify',
        requiresManualReview: true,
        observedEvidence: 'Not provided by evaluator response.',
        explanation: 'Criterion was not returned by AI evaluator; manual admin review required.',
      });
      continue;
    }

    const rawStatus = String(match.evidenceStatus || 'unable_to_verify').trim().toLowerCase();
    const evidenceStatus: RubricEvidenceStatus = allowedEvidence.has(rawStatus as RubricEvidenceStatus)
      ? (rawStatus as RubricEvidenceStatus)
      : 'unable_to_verify';

    const clamped = clampMarks(match.awardedMarks, def.maxMarks);
    if (clamped.clamped) {
      warnings.push(`Criterion "${def.name}" marks clamped to [0, ${def.maxMarks}].`);
    }

    let awardedMarks = clamped.value;
    let requiresManualReview = false;
    let explanation = String(match.explanation || '').trim().slice(0, 800);

    // Rule 12: Every awarded mark MUST have an explanation!
    if (!explanation) {
      if (awardedMarks > 0) {
        return {
          ok: false,
          error: `Criterion "${def.name}" awarded ${awardedMarks} marks without a required explanation.`,
        };
      }
      explanation = 'No marks awarded based on available submission evidence.';
    }

    // Rule 9: NEVER award marks for unavailable/unverifiable evidence!
    if (evidenceStatus === 'unable_to_verify') {
      if (awardedMarks > 0) {
        warnings.push(
          `Criterion "${def.name}" marked unable_to_verify with ${awardedMarks} marks; forced to 0 pending manual review.`
        );
      }
      awardedMarks = 0;
      requiresManualReview = true;
      unverifiableCount += 1;
    } else if (evidenceStatus === 'missing' && awardedMarks > 0) {
      warnings.push(
        `Criterion "${def.name}" had missing evidence with ${awardedMarks} marks; forced to 0.`
      );
      awardedMarks = 0;
    }

    criterionScores.push({
      criterionId: def.criterionId,
      name: def.name,
      maxMarks: def.maxMarks,
      description: def.description,
      expectedEvidence: def.expectedEvidence,
      scoringGuidelines: def.scoringGuidelines,
      awardedMarks,
      evidenceStatus,
      requiresManualReview,
      observedEvidence: String(match.observedEvidence || 'See explanation.').trim().slice(0, 600),
      explanation,
    });
  }

  // Rule 12: Exact mathematical sum, never exceeding rubric.totalMaxMarks
  const rawSum = criterionScores.reduce((sum, c) => sum + c.awardedMarks, 0);
  const totalScore = Math.min(rubric.totalMaxMarks, Math.max(0, Math.round(rawSum * 100) / 100));

  if (typeof parsed.totalScore === 'number' && Math.round(parsed.totalScore * 100) / 100 !== totalScore) {
    warnings.push(
      `Reported totalScore (${parsed.totalScore}) adjusted to exact sum of criterion marks (${totalScore}/${rubric.totalMaxMarks}).`
    );
  }

  // Always derive pass/revision_required strictly from rubric passingScore
  const status: 'passed' | 'revision_required' =
    totalScore >= rubric.passingScore ? 'passed' : 'revision_required';
  if (parsed.status && parsed.status !== status) {
    warnings.push(
      `Reported status (${String(parsed.status)}) normalized to "${status}" per passing threshold ${rubric.passingScore}/${rubric.totalMaxMarks}.`
    );
  }

  const allowedReqStatuses = new Set([
    'verified',
    'unmet',
    'unable_to_verify',
    'implemented',
    'partially_implemented',
    'missing',
    'unverifiable',
  ]);
  const requirementResults: AiRequirementResult[] = Array.isArray(parsed.requirementResults)
    ? parsed.requirementResults
        .slice(0, 25)
        .map((item: any, idx: number): AiRequirementResult => {
          const reqStatusRaw = String(item?.status || 'unverifiable').trim().toLowerCase();
          const reqStatus = allowedReqStatuses.has(reqStatusRaw)
            ? (reqStatusRaw as AiRequirementResult['status'])
            : 'unverifiable';
          return {
            requirement: String(item?.requirement || rubric.requirements[idx] || `Requirement ${idx + 1}`).trim().slice(0, 300),
            status: reqStatus,
            feedback: String(item?.feedback || 'See criterion-level feedback.').trim().slice(0, 500),
          };
        })
    : rubric.requirements.map((r) => ({
        requirement: r,
        status: 'unverifiable' as const,
        feedback: 'Verify directly against criterion breakdown.',
      }));

  const rawConf = Number(parsed.confidence);
  const confidence = Number.isFinite(rawConf)
    ? Math.max(0, Math.min(1, rawConf > 1 && rawConf <= 100 ? rawConf / 100 : rawConf))
    : 0.65;

  const strengths = sanitizeStringList(parsed.strengths);
  const weaknesses = sanitizeStringList(parsed.weaknesses);
  const improvementAreas = sanitizeStringList(
    Array.isArray(parsed.improvementAreas) && parsed.improvementAreas.length > 0
      ? parsed.improvementAreas
      : parsed.improvementSuggestions || weaknesses
  );
  const detailedFeedback =
    String(parsed.detailedFeedback || '').trim().slice(0, 2000) ||
    `Scored ${totalScore}/${rubric.totalMaxMarks} against rubric "${rubric.title}" (${rubric.rubricVersion}). ${
      unverifiableCount > 0
        ? `${unverifiableCount} criterion(ia) could not be verified from available evidence and require manual review.`
        : 'All rubric criteria were evaluated independently from available evidence.'
    }`;

  const result: StandardEvaluationResult = {
    evaluationId: `aieval_${crypto.randomUUID()}`,
    evaluationVersion: 'eval-v1',
    revisionNumber: 0,
    jobId: raw.jobId,
    submissionId: submission.submissionId,
    userId: submission.userId,
    taskId: task.taskId,
    taskNumber: task.taskNumber,
    taskTitle: task.title,
    domainId: task.domainId,
    domainName: task.domainName,
    difficulty: rubric.difficulty,
    trackType: rubric.trackType,
    rubricId: rubric.rubricId,
    rubricVersion: rubric.rubricVersion,
    rubricWeights: { ...rubric.weights },
    maxTotalMarks: rubric.totalMaxMarks,
    totalScore,
    criteriaScores: projectScoresToLegacyCriteriaScores(criterionScores, rubric.totalMaxMarks),
    criterionScores,
    requirementResults,
    strengths,
    weaknesses,
    improvementAreas,
    detailedFeedback,
    detectedIssues: sanitizeStringList(parsed.detectedIssues),
    improvementSuggestions: sanitizeStringList(
      Array.isArray(parsed.improvementSuggestions) && parsed.improvementSuggestions.length > 0
        ? parsed.improvementSuggestions
        : improvementAreas
    ),
    confidence: Number(confidence.toFixed(3)),
    status,
    requiresManualReview: unverifiableCount > 0,
    unverifiableCriteriaCount: unverifiableCount,
    published: true,
    advisoryOnly: true,
    evaluatorType: 'AI',
    providerUsed: raw.providerId,
    modelUsed: raw.modelId,
    fallbackUsed: raw.fallbackUsed,
    githubEvidenceFetched: Boolean(raw.githubEvidenceFetched),
    sandboxEvidenceAttached: raw.sandboxEvidenceAttached,
    evidenceSnapshot: raw.evidenceSnapshot || null,
    evidenceClassification: raw.evidenceClassification,
    missingRequirements: sanitizeStringList(parsed.missingRequirements),
    potentialInconsistencies: sanitizeStringList(parsed.potentialInconsistencies),
    promptTokens: Math.max(0, Math.round(raw.promptTokens || 0)),
    completionTokens: Math.max(0, Math.round(raw.completionTokens || 0)),
    latencyMs: Math.max(0, Math.round(raw.latencyMs || 0)),
    validationWarnings: warnings,
    evaluatedAt: new Date().toISOString(),
  };

  return { ok: true, result };
}

/**
 * Deterministic zero-score result for completely empty submissions (saves quota).
 */
export function buildEmptySubmissionResult(
  task: AiEvaluationTaskSnapshot,
  submission: AiEvaluationSubmissionSnapshot,
  rubric: AiRubricDefinition,
  reason: string,
  jobId?: string
): StandardEvaluationResult {
  const criterionScores: CriterionScoreResult[] = rubric.criteria.map((def) => ({
    criterionId: def.criterionId,
    name: def.name,
    maxMarks: def.maxMarks,
    description: def.description,
    expectedEvidence: def.expectedEvidence,
    scoringGuidelines: def.scoringGuidelines,
    awardedMarks: 0,
    evidenceStatus: 'missing',
    requiresManualReview: false,
    observedEvidence: 'No submission deliverables attached.',
    explanation: reason,
  }));

  return {
    evaluationId: `aieval_${crypto.randomUUID()}`,
    evaluationVersion: 'eval-v1',
    revisionNumber: 0,
    jobId,
    submissionId: submission.submissionId,
    userId: submission.userId,
    taskId: task.taskId,
    taskNumber: task.taskNumber,
    taskTitle: task.title,
    domainId: task.domainId,
    domainName: task.domainName,
    difficulty: rubric.difficulty,
    trackType: rubric.trackType,
    rubricId: rubric.rubricId,
    rubricVersion: rubric.rubricVersion,
    rubricWeights: { ...rubric.weights },
    maxTotalMarks: rubric.totalMaxMarks,
    totalScore: 0,
    criteriaScores: projectScoresToLegacyCriteriaScores(criterionScores, rubric.totalMaxMarks),
    criterionScores,
    requirementResults: rubric.requirements.map((r) => ({
      requirement: r,
      status: 'unmet',
      feedback: reason,
    })),
    strengths: [],
    weaknesses: [reason],
    improvementAreas: [
      'Provide your accessible GitHub repository link, live project URL, documentation, or written technical answer.',
    ],
    detailedFeedback: reason,
    detectedIssues: ['No verifiable submission deliverables provided.'],
    improvementSuggestions: [
      'Attach your repository link, live project URL, documentation, or written technical answer before resubmitting.',
    ],
    confidence: 1,
    status: 'revision_required',
    requiresManualReview: false,
    unverifiableCriteriaCount: 0,
    published: true,
    advisoryOnly: true,
    evaluatorType: 'DETERMINISTIC_PREFILTER',
    providerUsed: 'deterministic',
    modelUsed: 'empty-submission-prefilter-v1',
    fallbackUsed: false,
    githubEvidenceFetched: false,
    sandboxEvidenceAttached: false,
    promptTokens: 0,
    completionTokens: 0,
    latencyMs: 0,
    validationWarnings: [],
    evaluatedAt: new Date().toISOString(),
  };
}
