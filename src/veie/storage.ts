import fs from 'fs';
import path from 'path';
import {
  BenchmarkComparisonReport,
  EvidenceAuditTrailEntry,
  HiddenTestSeedCommitment,
  IsolatedTestCaseSpec,
  VEIE_SCHEMA_VERSION,
  VeieEvidenceBundle,
  VeieSignedCredential,
} from './types.ts';
import {
  type VeieAssessmentDefinition,
  buildDefaultPublishedAssessments,
} from './assessments.ts';
import type { SubmissionCodeFingerprint } from './integrityAnalysis.ts';
import {
  VeieFirestoreAdapter,
  defaultVeieFirestoreAdapter,
} from './firestoreAdapter.ts';

export type VeieStorageMode = 'firestore-durable' | 'ephemeral-tmp' | 'local-disk' | 'memory-only';

export interface StoredWorkspaceSnapshotRecord {
  sourceSnapshotId: string;
  commitSha: string;
  files: Record<string, string>; // Public project source files only (never hidden tests/seeds)
  testCases: IsolatedTestCaseSpec[];
  savedAt: string;
}

export interface VeiePersistedState {
  schemaVersion: string;
  bundles: VeieEvidenceBundle[];
  credentials: VeieSignedCredential[];
  hiddenCommitments: HiddenTestSeedCommitment[];
  benchmarks: BenchmarkComparisonReport[];
  auditLogs: EvidenceAuditTrailEntry[];
  workspaceSnapshots: StoredWorkspaceSnapshotRecord[];
  assessments: VeieAssessmentDefinition[];
  codeFingerprints: SubmissionCodeFingerprint[];
}

export class VeieStorage {
  private filePath: string | null;
  private firestore: VeieFirestoreAdapter | null;
  private loaded = false;
  private state: VeiePersistedState = {
    schemaVersion: VEIE_SCHEMA_VERSION,
    bundles: [],
    credentials: [],
    hiddenCommitments: [],
    benchmarks: [],
    auditLogs: [],
    workspaceSnapshots: [],
    assessments: [],
    codeFingerprints: [],
  };

  constructor(customPath?: string | null, firestoreAdapter?: VeieFirestoreAdapter | null) {
    this.filePath = customPath === undefined ? this.resolveDefaultPath() : customPath;
    this.firestore =
      firestoreAdapter === undefined
        ? customPath === null
          ? null
          : defaultVeieFirestoreAdapter
        : firestoreAdapter;
  }

  private resolveDefaultPath(): string {
    const dir = process.env.VERCEL
      ? path.join('/tmp', '.virintern-data')
      : path.join(process.cwd(), '.data');
    return path.join(dir, 'veie_store.json');
  }

  public getStorageMode(): VeieStorageMode {
    if (this.firestore?.isConfigured()) return 'firestore-durable';
    if (!this.filePath) return 'memory-only';
    if (process.env.VERCEL || this.filePath.startsWith('/tmp/')) return 'ephemeral-tmp';
    return 'local-disk';
  }

  public getDurabilityWarning(): string | null {
    const mode = this.getStorageMode();
    if (mode === 'ephemeral-tmp') {
      return 'VEIE is storing records in Vercel /tmp (ephemeral across cold starts). Configure FIREBASE_SERVICE_ACCOUNT_JSON for durable Firestore persistence.';
    }
    return null;
  }

  private syncToFirestore(collection: string, docId: string, data: Record<string, unknown>): void {
    if (!this.firestore?.isConfigured()) return;
    // Fire-and-forget non-blocking durable write; callers still have synchronous in-memory/disk consistency
    void this.firestore.saveDocument(collection, docId, data).catch(() => {});
  }

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    if (this.filePath && fs.existsSync(this.filePath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        if (parsed && typeof parsed === 'object') {
          this.state = {
            schemaVersion: VEIE_SCHEMA_VERSION,
            bundles: Array.isArray(parsed.bundles) ? parsed.bundles : [],
            credentials: Array.isArray(parsed.credentials) ? parsed.credentials : [],
            hiddenCommitments: Array.isArray(parsed.hiddenCommitments) ? parsed.hiddenCommitments : [],
            benchmarks: Array.isArray(parsed.benchmarks) ? parsed.benchmarks : [],
            auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
            workspaceSnapshots: Array.isArray(parsed.workspaceSnapshots)
              ? parsed.workspaceSnapshots
              : [],
            assessments: Array.isArray(parsed.assessments) ? parsed.assessments : [],
            codeFingerprints: Array.isArray(parsed.codeFingerprints) ? parsed.codeFingerprints : [],
          };
        }
      } catch {
        // Keep clean default state
      }
    }
    if (this.state.assessments.length === 0) {
      this.state.assessments = buildDefaultPublishedAssessments(VEIE_SCHEMA_VERSION);
    }
  }

  private persist(): void {
    if (!this.filePath) return;
    try {
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(this.filePath, JSON.stringify(this.state, null, 2), { mode: 0o600 });
    } catch {
      // Ignore read-only filesystem edge cases
    }
  }

  public saveBundle(bundle: VeieEvidenceBundle): void {
    this.ensureLoaded();
    const idx = this.state.bundles.findIndex((b) => b.bundleId === bundle.bundleId);
    if (idx >= 0) this.state.bundles[idx] = bundle;
    else this.state.bundles.unshift(bundle);
    this.persist();
    this.syncToFirestore('veieEvidenceBundles', bundle.bundleId, bundle as unknown as Record<string, unknown>);
  }

  public getBundle(bundleId: string): VeieEvidenceBundle | undefined {
    this.ensureLoaded();
    return this.state.bundles.find((b) => b.bundleId === bundleId);
  }

  public listBundles(): VeieEvidenceBundle[] {
    this.ensureLoaded();
    return this.state.bundles;
  }

  public saveCredential(credential: VeieSignedCredential): void {
    this.ensureLoaded();
    const idx = this.state.credentials.findIndex(
      (c) => c.payload.credentialId === credential.payload.credentialId
    );
    if (idx >= 0) this.state.credentials[idx] = credential;
    else this.state.credentials.unshift(credential);
    this.persist();
    this.syncToFirestore(
      'veieCredentials',
      credential.payload.credentialId,
      credential as unknown as Record<string, unknown>
    );
  }

  public getCredential(credentialId: string): VeieSignedCredential | undefined {
    this.ensureLoaded();
    return this.state.credentials.find((c) => c.payload.credentialId === credentialId);
  }

  public listCredentials(): VeieSignedCredential[] {
    this.ensureLoaded();
    return this.state.credentials;
  }

  public saveHiddenCommitment(commitment: HiddenTestSeedCommitment): void {
    this.ensureLoaded();
    this.state.hiddenCommitments.unshift(commitment);
    this.persist();
    this.syncToFirestore(
      'veieHiddenCommitments',
      commitment.commitmentId,
      commitment as unknown as Record<string, unknown>
    );
  }

  public listHiddenCommitments(): HiddenTestSeedCommitment[] {
    this.ensureLoaded();
    return this.state.hiddenCommitments;
  }

  public saveBenchmark(report: BenchmarkComparisonReport): void {
    this.ensureLoaded();
    this.state.benchmarks.unshift(report);
    this.state.benchmarks = this.state.benchmarks.slice(0, 20);
    this.persist();
  }

  public listBenchmarks(): BenchmarkComparisonReport[] {
    this.ensureLoaded();
    return this.state.benchmarks;
  }

  public appendAuditLog(entry: EvidenceAuditTrailEntry): void {
    this.ensureLoaded();
    this.state.auditLogs.unshift(entry);
    this.state.auditLogs = this.state.auditLogs.slice(0, 250);
    this.persist();
    this.syncToFirestore('veieAuditLogs', entry.eventId, entry as unknown as Record<string, unknown>);
  }

  public listAuditLogs(): EvidenceAuditTrailEntry[] {
    this.ensureLoaded();
    return this.state.auditLogs;
  }

  public saveWorkspaceSnapshot(snapshot: StoredWorkspaceSnapshotRecord): void {
    this.ensureLoaded();
    const idx = this.state.workspaceSnapshots.findIndex(
      (s) => s.sourceSnapshotId === snapshot.sourceSnapshotId
    );
    if (idx >= 0) this.state.workspaceSnapshots[idx] = snapshot;
    else this.state.workspaceSnapshots.unshift(snapshot);
    this.state.workspaceSnapshots = this.state.workspaceSnapshots.slice(0, 50);
    this.persist();
  }

  public getWorkspaceSnapshot(sourceSnapshotId: string): StoredWorkspaceSnapshotRecord | undefined {
    this.ensureLoaded();
    return this.state.workspaceSnapshots.find((s) => s.sourceSnapshotId === sourceSnapshotId);
  }

  public saveAssessment(definition: VeieAssessmentDefinition): void {
    this.ensureLoaded();
    const idx = this.state.assessments.findIndex((a) => a.assessmentId === definition.assessmentId);
    if (idx >= 0) this.state.assessments[idx] = definition;
    else this.state.assessments.unshift(definition);
    this.persist();
    this.syncToFirestore(
      'veieAssessments_private',
      definition.assessmentId,
      definition as unknown as Record<string, unknown>
    );
  }

  public getAssessment(assessmentId: string): VeieAssessmentDefinition | undefined {
    this.ensureLoaded();
    return this.state.assessments.find((a) => a.assessmentId === assessmentId);
  }

  public listAssessments(): VeieAssessmentDefinition[] {
    this.ensureLoaded();
    return this.state.assessments;
  }

  public saveCodeFingerprint(fingerprint: SubmissionCodeFingerprint): void {
    this.ensureLoaded();
    const idx = this.state.codeFingerprints.findIndex(
      (f) => f.submissionId === fingerprint.submissionId
    );
    if (idx >= 0) this.state.codeFingerprints[idx] = fingerprint;
    else this.state.codeFingerprints.unshift(fingerprint);
    this.state.codeFingerprints = this.state.codeFingerprints.slice(0, 500);
    this.persist();
  }

  public listCodeFingerprints(): SubmissionCodeFingerprint[] {
    this.ensureLoaded();
    return this.state.codeFingerprints;
  }
}
