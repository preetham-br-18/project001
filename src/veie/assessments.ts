import { sha256Hex } from './sourceCapture.ts';
import type { ServerHiddenTestDefinition } from './hiddenTesting.ts';
import type {
  IsolatedTestCaseSpec,
  RubricRequirementSpec,
  VEIE_SCHEMA_VERSION,
} from './types.ts';

export type AssessmentStatus = 'draft' | 'published' | 'archived';

/**
 * Confidential server-side hidden test template stored strictly on the server
 * (never serialized to students, public endpoints, or frontend bundles).
 */
export interface HiddenTestTemplateRecord {
  testId: string;
  testVersion: string;
  title: string;
  rubricRequirementId: string;
  entryFile: string;
  /** Template source containing optional `{{SEED_HEX}}` placeholder replaced with CSPRNG seed */
  sourceTemplate: string;
}

export interface VeieAssessmentVersion {
  version: number;
  rubricVersion: string;
  title: string;
  description: string;
  domainId: string;
  domainName: string;
  passingScorePct: number;
  mandatoryHiddenTests: boolean;
  publicTests: IsolatedTestCaseSpec[];
  rubricRequirements: RubricRequirementSpec[];
  /** Confidential: never returned by student/public serializers */
  hiddenTests: HiddenTestTemplateRecord[];
  assessmentDigest: string;
  createdAt: string;
  createdByUid: string;
  changeNote?: string;
}

export interface VeieAssessmentDefinition {
  assessmentId: string;
  slug: string;
  status: AssessmentStatus;
  latestVersion: number;
  versions: VeieAssessmentVersion[];
  createdAt: string;
  updatedAt: string;
  createdByUid: string;
}

/**
 * Public/student-safe projection with all confidential hidden test templates
 * and source bodies stripped completely.
 */
export interface PublicVeieAssessmentSummary {
  assessmentId: string;
  slug: string;
  status: AssessmentStatus;
  version: number;
  rubricVersion: string;
  title: string;
  description: string;
  domainId: string;
  domainName: string;
  passingScorePct: number;
  mandatoryHiddenTests: boolean;
  hiddenTestCount: number;
  publicTests: IsolatedTestCaseSpec[];
  rubricRequirements: RubricRequirementSpec[];
  assessmentDigest: string;
  updatedAt: string;
}

export interface CreateAssessmentVersionInput {
  rubricVersion?: string;
  title: string;
  description?: string;
  domainId: string;
  domainName: string;
  passingScorePct?: number;
  mandatoryHiddenTests?: boolean;
  publicTests: IsolatedTestCaseSpec[];
  rubricRequirements: RubricRequirementSpec[];
  hiddenTests?: HiddenTestTemplateRecord[];
  changeNote?: string;
}

function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalStringify(v)}`).join(',')}}`;
}

export function sanitizeAssessmentId(raw: string): string {
  const clean = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return clean;
}

export function computeAssessmentDigest(input: {
  assessmentId: string;
  version: number;
  rubricVersion: string;
  domainId: string;
  passingScorePct: number;
  mandatoryHiddenTests: boolean;
  publicTests: IsolatedTestCaseSpec[];
  rubricRequirements: RubricRequirementSpec[];
  hiddenTests: HiddenTestTemplateRecord[];
}): string {
  return sha256Hex(canonicalStringify(input));
}

export function validateAssessmentVersionInput(input: CreateAssessmentVersionInput): void {
  if (!input.title || !String(input.title).trim()) {
    throw new Error('Assessment title is required.');
  }
  if (!input.domainId || !String(input.domainId).trim()) {
    throw new Error('Assessment domainId is required.');
  }
  if (!Array.isArray(input.publicTests) || input.publicTests.length === 0) {
    throw new Error('At least one server-controlled public test specification is required.');
  }
  if (!Array.isArray(input.rubricRequirements) || input.rubricRequirements.length === 0) {
    throw new Error('At least one server-controlled rubric requirement is required.');
  }
  const seenTests = new Set<string>();
  for (const t of input.publicTests) {
    if (!t?.testId || !t?.entryFile || !t?.rubricRequirementId) {
      throw new Error('Each public test must define testId, entryFile, and rubricRequirementId.');
    }
    if (String(t.entryFile).includes('..') || String(t.entryFile).startsWith('/')) {
      throw new Error(`Invalid test entryFile path: "${t.entryFile}"`);
    }
    if (seenTests.has(t.testId)) {
      throw new Error(`Duplicate testId in assessment definition: "${t.testId}"`);
    }
    seenTests.add(t.testId);
  }
  for (const h of input.hiddenTests || []) {
    if (!h?.testId || !h?.entryFile || !h?.rubricRequirementId || !h?.sourceTemplate) {
      throw new Error(
        'Each hidden test must define testId, entryFile, rubricRequirementId, and sourceTemplate.'
      );
    }
    if (String(h.entryFile).includes('..') || String(h.entryFile).startsWith('/')) {
      throw new Error(`Invalid hidden test entryFile path: "${h.entryFile}"`);
    }
    if (seenTests.has(h.testId)) {
      throw new Error(`Duplicate hidden testId in assessment definition: "${h.testId}"`);
    }
    seenTests.add(h.testId);
  }
  for (const r of input.rubricRequirements) {
    if (!r?.requirementId || !r?.title || Number(r.maxPoints) <= 0) {
      throw new Error('Each rubric requirement needs requirementId, title, and positive maxPoints.');
    }
  }
}

export function createAssessmentDefinition(params: {
  assessmentId?: string;
  slug?: string;
  status?: AssessmentStatus;
  createdByUid: string;
  initialVersion: CreateAssessmentVersionInput;
}): VeieAssessmentDefinition {
  validateAssessmentVersionInput(params.initialVersion);
  const now = new Date().toISOString();
  const baseSlug = sanitizeAssessmentId(params.slug || params.initialVersion.title) || 'assessment';
  const assessmentId =
    sanitizeAssessmentId(params.assessmentId || `asmt-${baseSlug}-${sha256Hex(`${baseSlug}:${now}`).slice(0, 8)}`) ||
    `asmt-${sha256Hex(now).slice(0, 10)}`;

  const passingScorePct = Math.min(
    100,
    Math.max(1, Number(params.initialVersion.passingScorePct ?? 70))
  );
  const mandatoryHiddenTests = params.initialVersion.mandatoryHiddenTests !== false;
  const rubricVersion = String(params.initialVersion.rubricVersion || `${assessmentId}-v1`).trim();
  const hiddenTests = Array.isArray(params.initialVersion.hiddenTests)
    ? params.initialVersion.hiddenTests.map((h) => ({ ...h }))
    : [];

  const version: VeieAssessmentVersion = {
    version: 1,
    rubricVersion,
    title: String(params.initialVersion.title).trim(),
    description: String(params.initialVersion.description || '').trim(),
    domainId: String(params.initialVersion.domainId).trim(),
    domainName: String(params.initialVersion.domainName || params.initialVersion.domainId).trim(),
    passingScorePct,
    mandatoryHiddenTests,
    publicTests: params.initialVersion.publicTests.map((t) => ({
      ...t,
      command: 'node',
      args: Array.isArray(t.args) ? t.args.map(String) : [String(t.entryFile)],
    })),
    rubricRequirements: params.initialVersion.rubricRequirements.map((r) => ({
      ...r,
      maxPoints: Number(r.maxPoints),
      minPassRatio: Number(r.minPassRatio ?? 1),
      requiredTestIds: Array.isArray(r.requiredTestIds) ? r.requiredTestIds.map(String) : [],
    })),
    hiddenTests,
    assessmentDigest: '',
    createdAt: now,
    createdByUid: params.createdByUid,
    changeNote: params.initialVersion.changeNote || 'Initial immutable assessment version.',
  };

  version.assessmentDigest = computeAssessmentDigest({
    assessmentId,
    version: version.version,
    rubricVersion: version.rubricVersion,
    domainId: version.domainId,
    passingScorePct: version.passingScorePct,
    mandatoryHiddenTests: version.mandatoryHiddenTests,
    publicTests: version.publicTests,
    rubricRequirements: version.rubricRequirements,
    hiddenTests: version.hiddenTests,
  });

  return {
    assessmentId,
    slug: baseSlug,
    status: params.status || 'draft',
    latestVersion: 1,
    versions: [version],
    createdAt: now,
    updatedAt: now,
    createdByUid: params.createdByUid,
  };
}

export function appendAssessmentVersion(
  existing: VeieAssessmentDefinition,
  input: CreateAssessmentVersionInput,
  createdByUid: string
): VeieAssessmentDefinition {
  validateAssessmentVersionInput(input);
  const now = new Date().toISOString();
  const nextVersionNumber = existing.latestVersion + 1;
  const passingScorePct = Math.min(100, Math.max(1, Number(input.passingScorePct ?? 70)));
  const mandatoryHiddenTests = input.mandatoryHiddenTests !== false;
  const rubricVersion = String(input.rubricVersion || `${existing.assessmentId}-v${nextVersionNumber}`).trim();
  const hiddenTests = Array.isArray(input.hiddenTests)
    ? input.hiddenTests.map((h) => ({ ...h }))
    : [];

  const nextVersion: VeieAssessmentVersion = {
    version: nextVersionNumber,
    rubricVersion,
    title: String(input.title).trim(),
    description: String(input.description || '').trim(),
    domainId: String(input.domainId).trim(),
    domainName: String(input.domainName || input.domainId).trim(),
    passingScorePct,
    mandatoryHiddenTests,
    publicTests: input.publicTests.map((t) => ({
      ...t,
      command: 'node',
      args: Array.isArray(t.args) ? t.args.map(String) : [String(t.entryFile)],
    })),
    rubricRequirements: input.rubricRequirements.map((r) => ({
      ...r,
      maxPoints: Number(r.maxPoints),
      minPassRatio: Number(r.minPassRatio ?? 1),
      requiredTestIds: Array.isArray(r.requiredTestIds) ? r.requiredTestIds.map(String) : [],
    })),
    hiddenTests,
    assessmentDigest: '',
    createdAt: now,
    createdByUid,
    changeNote: input.changeNote || `Immutable version ${nextVersionNumber}.`,
  };

  nextVersion.assessmentDigest = computeAssessmentDigest({
    assessmentId: existing.assessmentId,
    version: nextVersion.version,
    rubricVersion: nextVersion.rubricVersion,
    domainId: nextVersion.domainId,
    passingScorePct: nextVersion.passingScorePct,
    mandatoryHiddenTests: nextVersion.mandatoryHiddenTests,
    publicTests: nextVersion.publicTests,
    rubricRequirements: nextVersion.rubricRequirements,
    hiddenTests: nextVersion.hiddenTests,
  });

  // Preserve all prior versions immutably
  return {
    ...existing,
    latestVersion: nextVersionNumber,
    versions: [...existing.versions, nextVersion],
    updatedAt: now,
  };
}

export function resolveAssessmentVersion(
  definition: VeieAssessmentDefinition,
  requestedVersion?: number
): VeieAssessmentVersion | undefined {
  if (typeof requestedVersion === 'number' && Number.isInteger(requestedVersion) && requestedVersion > 0) {
    return definition.versions.find((v) => v.version === requestedVersion);
  }
  return definition.versions.find((v) => v.version === definition.latestVersion);
}

/**
 * Strips ALL confidential hidden test definitions, templates, and seed hints
 * before returning an assessment definition to students or public endpoints.
 */
export function toPublicAssessmentSummary(
  definition: VeieAssessmentDefinition,
  versionNumber?: number
): PublicVeieAssessmentSummary | null {
  const version = resolveAssessmentVersion(definition, versionNumber);
  if (!version) return null;
  return {
    assessmentId: definition.assessmentId,
    slug: definition.slug,
    status: definition.status,
    version: version.version,
    rubricVersion: version.rubricVersion,
    title: version.title,
    description: version.description,
    domainId: version.domainId,
    domainName: version.domainName,
    passingScorePct: version.passingScorePct,
    mandatoryHiddenTests: version.mandatoryHiddenTests,
    hiddenTestCount: version.hiddenTests.length,
    publicTests: version.publicTests,
    rubricRequirements: version.rubricRequirements,
    assessmentDigest: version.assessmentDigest,
    updatedAt: definition.updatedAt,
  };
}

/**
 * Compiles confidential hidden test templates stored inside a server assessment
 * into executable `ServerHiddenTestDefinition` objects with CSPRNG seed binding.
 */
export function compileHiddenTestDefinitions(
  version: VeieAssessmentVersion
): ServerHiddenTestDefinition[] | undefined {
  if (!version.hiddenTests || version.hiddenTests.length === 0) return undefined;
  return version.hiddenTests.map((tpl) => ({
    testId: tpl.testId,
    testVersion: tpl.testVersion,
    title: tpl.title,
    rubricRequirementId: tpl.rubricRequirementId,
    entryFile: tpl.entryFile,
    generateTestSource: (seedHex: string) =>
      tpl.sourceTemplate.replace(/\{\{SEED_HEX\}\}/g, seedHex),
  }));
}

export function buildDefaultPublishedAssessments(
  _schemaVersion?: typeof VEIE_SCHEMA_VERSION
): VeieAssessmentDefinition[] {
  return [
    createAssessmentDefinition({
      assessmentId: 'veie-swe-order-pricing-v1',
      slug: 'software-engineering-order-pricing',
      status: 'published',
      createdByUid: 'system-seed',
      initialVersion: {
        rubricVersion: 'veie-swe-order-pricing-1.0',
        title: 'Software Engineering — Order Pricing & Formatting',
        description:
          'Verified execution assessment binding commit SHA, dependency graph, public unit suites, and mandatory hidden randomized invariant checks.',
        domainId: 'software-engineering',
        domainName: 'Software Engineering',
        passingScorePct: 70,
        mandatoryHiddenTests: true,
        publicTests: [
          {
            testId: 'test-order',
            testVersion: '1.0.0',
            title: 'Order Calculation Suite',
            entryFile: 'tests/order.test.mjs',
            command: 'node',
            args: ['tests/order.test.mjs'],
            rubricRequirementId: 'req-order-logic',
          },
          {
            testId: 'test-formatter',
            testVersion: '1.0.0',
            title: 'Currency Formatter Suite',
            entryFile: 'tests/formatter.test.mjs',
            command: 'node',
            args: ['tests/formatter.test.mjs'],
            rubricRequirementId: 'req-formatting',
          },
        ],
        rubricRequirements: [
          {
            requirementId: 'req-order-logic',
            title: 'Discount & Pricing Correctness',
            maxPoints: 50,
            requiredTestIds: ['test-order'],
            minPassRatio: 1,
          },
          {
            requirementId: 'req-formatting',
            title: 'Output Currency Formatting',
            maxPoints: 30,
            requiredTestIds: ['test-formatter'],
            minPassRatio: 1,
          },
          {
            requirementId: 'req-robustness-hidden',
            title: 'Hidden Randomized Invariant Verification',
            maxPoints: 20,
            requiredTestIds: ['hidden-randomized-invariants'],
            minPassRatio: 1,
          },
        ],
        hiddenTests: [],
        changeNote: 'Default built-in published VEIE assessment template.',
      },
    }),
  ];
}
