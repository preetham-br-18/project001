import crypto from 'crypto';
import type {
  AiEvaluationAuditEvent,
  AiEvaluationJob,
  AiEvaluationRevision,
  AiEvaluationSubmissionSnapshot,
  AiEvaluationTaskSnapshot,
  AiEvaluationTrackType,
  AiProviderConfig,
  AiProviderErrorLog,
  AiProviderHealth,
  AiProviderId,
  AiQuotaCounter,
  AiQueueJobStatus,
  AiQueueSummaryCounts,
  AiSystemSettings,
  ConfigurableRubric,
  FirestoreHealthCheckResult,
  StandardEvaluationResult,
} from '../../types/aiEvaluation.ts';
import { createInitialProviderHealth } from './circuitBreaker.ts';
import type { OrchestratorStorePort } from './orchestrator.ts';
import {
  buildDefaultProviderConfigs,
  DEFAULT_AI_SYSTEM_SETTINGS,
} from './policy.ts';
import {
  createEmptyQuotaCounter,
  getQuotaCounterId,
  getUtcDateKey,
} from './quotaTracker.ts';
import {
  buildDefaultConfigurableRubric,
  buildTaskRubric,
  computeIdempotencyKey,
  computeSubmissionContentHash,
  detectEvaluationTrack,
} from './rubrics.ts';

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function encodeValue(value: unknown): Record<string, any> {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') {
    if (Number.isInteger(value) && Number.isSafeInteger(value)) {
      return { integerValue: String(value) };
    }
    return { doubleValue: Number.isFinite(value) ? value : 0 };
  }
  if (typeof value === 'string') return { stringValue: value };
  if (Array.isArray(value)) {
    return { arrayValue: { values: value.map(encodeValue) } };
  }
  if (typeof value === 'object') {
    const fields: Record<string, any> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      fields[k] = encodeValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(value) };
}

function decodeValue(raw: any): any {
  if (!raw || typeof raw !== 'object') return null;
  if ('nullValue' in raw) return null;
  if ('booleanValue' in raw) return Boolean(raw.booleanValue);
  if ('integerValue' in raw) return Number(raw.integerValue);
  if ('doubleValue' in raw) return Number(raw.doubleValue);
  if ('stringValue' in raw) return String(raw.stringValue);
  if ('timestampValue' in raw) return String(raw.timestampValue);
  if ('arrayValue' in raw) {
    return Array.isArray(raw.arrayValue?.values)
      ? raw.arrayValue.values.map(decodeValue)
      : [];
  }
  if ('mapValue' in raw) {
    const out: Record<string, any> = {};
    const fields = raw.mapValue?.fields || {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = decodeValue(v);
    }
    return out;
  }
  return null;
}

const COL_SETTINGS = 'ai_system_settings';
const COL_PROVIDERS = 'ai_provider_configs';
const COL_HEALTH = 'ai_provider_health';
const COL_QUOTA = 'ai_quota_counters';
const COL_JOBS = 'ai_evaluation_jobs';
const COL_RESULTS = 'ai_evaluation_results';
const COL_AUDIT = 'ai_evaluation_audit';
const COL_ERRORS = 'ai_provider_errors';
const COL_RUBRICS = 'ai_rubrics';
const COL_REVISIONS = 'ai_evaluation_revisions';

const CONFIG_CACHE_TTL_MS = 60_000;
const MAX_LOCAL_AUDIT = 500;
const MAX_LOCAL_ERRORS = 300;
const MAX_LOCAL_RESULTS = 2000;

export interface EnqueueSubmissionInput {
  task: AiEvaluationTaskSnapshot;
  submission: AiEvaluationSubmissionSnapshot;
  evalMode?: string;
}

export interface EnqueueJobResult {
  job: AiEvaluationJob;
  duplicate: boolean;
}

export class FirestorePersistenceError extends Error {
  public readonly code = 'FIRESTORE_PERSISTENCE_UNAVAILABLE';
  constructor(message: string) {
    super(message);
    this.name = 'FirestorePersistenceError';
  }
}

interface ParsedServiceAccount {
  client_email: string;
  private_key: string;
  project_id?: string;
  token_uri?: string;
}

function parseServiceAccountRaw(rawInput: string): {
  parsed: ParsedServiceAccount | null;
  error: string | null;
} {
  let raw = String(rawInput || '').trim();
  if (!raw) {
    return {
      parsed: null,
      error: 'FIREBASE_SERVICE_ACCOUNT_JSON (or GOOGLE_SERVICE_ACCOUNT_JSON) is not set.',
    };
  }
  // Unwrap accidental outer single/double quotes from dashboard env paste
  if (
    (raw.startsWith('"') && raw.endsWith('"')) ||
    (raw.startsWith("'") && raw.endsWith("'"))
  ) {
    raw = raw.slice(1, -1).trim();
  }
  // Support base64-encoded service account JSON (common in Vercel/CI)
  if (!raw.startsWith('{')) {
    try {
      const decoded = Buffer.from(raw, 'base64').toString('utf8').trim();
      if (decoded.startsWith('{')) {
        raw = decoded;
      }
    } catch {
      // Fall through to JSON error
    }
  }
  if (!raw.startsWith('{')) {
    return {
      parsed: null,
      error: 'FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON (or base64-encoded JSON).',
    };
  }
  try {
    const obj = JSON.parse(raw) as Partial<ParsedServiceAccount>;
    if (!obj?.client_email || !obj?.private_key) {
      return {
        parsed: null,
        error: 'FIREBASE_SERVICE_ACCOUNT_JSON is missing required client_email or private_key fields.',
      };
    }
    const normalizedKey = String(obj.private_key).replace(/\\n/g, '\n');
    return {
      parsed: {
        client_email: String(obj.client_email).trim(),
        private_key: normalizedKey,
        project_id: obj.project_id ? String(obj.project_id).trim() : undefined,
        token_uri: obj.token_uri ? String(obj.token_uri).trim() : undefined,
      },
      error: null,
    };
  } catch (err: any) {
    return {
      parsed: null,
      error: `FIREBASE_SERVICE_ACCOUNT_JSON failed to parse: ${err?.message || 'invalid JSON'}`,
    };
  }
}

function isProductionRuntimeEnv(): boolean {
  return Boolean(
    process.env.NODE_ENV === 'production' ||
      process.env.VERCEL ||
      process.env.VERCEL_ENV ||
      process.env.VERCEL_URL ||
      process.env.VERCEL_REGION
  );
}

/**
 * Dual-mode durable AI evaluation queue store:
 * - Production (`firestore_rest`): Uses `FIREBASE_SERVICE_ACCOUNT_JSON` Firestore REST JWT auth
 *   targeting the existing `virintern-a327c` Firebase project. NEVER silently falls back to
 *   ephemeral memory in production (`firestore_unavailable` throws explicit errors).
 * - Dev / Unit Tests (`local_ephemeral`): Allowed ONLY outside production when service account
 *   credentials are absent.
 */
export class AiQueueStore implements OrchestratorStorePort {
  public readonly mode: 'firestore_rest' | 'local_ephemeral' | 'firestore_unavailable';
  public readonly serviceAccountConfigured: boolean;
  public readonly serviceAccountError: string | null;
  public readonly productionPersistenceRequired: boolean;
  public readonly productionPersistenceBlocked: boolean;
  public readonly projectId: string;
  public readonly databaseId: string;
  private cachedToken: { token: string; expiresAt: number } | null = null;
  private readonly forceLocal: boolean;
  private readonly parsedAccount: ParsedServiceAccount | null;
  private lastFirestoreHealth: FirestoreHealthCheckResult | null = null;

  // Read-through config caches (drastically lowers Firestore reads at 5k/day)
  private settingsCache: { value: AiSystemSettings; expiresAt: number } | null = null;
  private providersCache: { value: AiProviderConfig[]; expiresAt: number } | null = null;

  // In-memory store (used in local_ephemeral mode and as test harness backend)
  private localSettings: AiSystemSettings = {
    ...DEFAULT_AI_SYSTEM_SETTINGS,
    updatedAt: new Date().toISOString(),
  };
  private localProviders = new Map<AiProviderId, AiProviderConfig>(
    Object.values(buildDefaultProviderConfigs()).map((p) => [p.providerId, p])
  );
  private localHealth = new Map<AiProviderId, AiProviderHealth>();
  private localQuotas = new Map<string, AiQuotaCounter>();
  private localJobs = new Map<string, AiEvaluationJob>();
  private localResults = new Map<string, StandardEvaluationResult>();
  private localContentHashToResultId = new Map<string, string>();
  private localAudit: AiEvaluationAuditEvent[] = [];
  private localErrors: AiProviderErrorLog[] = [];
  private localRubrics = new Map<string, ConfigurableRubric>([
    ['default_programming', buildDefaultConfigurableRubric('programming')],
    ['default_written', buildDefaultConfigurableRubric('written')],
  ]);
  private localRevisions: AiEvaluationRevision[] = [];

  constructor(options: { forceLocal?: boolean; requirePersistence?: boolean } = {}) {
    this.forceLocal = Boolean(options.forceLocal);
    this.productionPersistenceRequired =
      !this.forceLocal && Boolean(options.requirePersistence ?? isProductionRuntimeEnv());

    const raw = this.getServiceAccountJson();
    const { parsed, error } = this.forceLocal
      ? { parsed: null, error: null }
      : parseServiceAccountRaw(raw);

    this.parsedAccount = parsed;
    this.serviceAccountConfigured = Boolean(parsed);
    this.serviceAccountError = error;

    this.projectId = this.resolveProjectId();
    this.databaseId = this.resolveDatabaseId();

    if (this.serviceAccountConfigured) {
      this.mode = 'firestore_rest';
      this.productionPersistenceBlocked = false;
    } else if (this.productionPersistenceRequired) {
      this.mode = 'firestore_unavailable';
      this.productionPersistenceBlocked = true;
      console.error(
        `[ai-eval][queueStore] PRODUCTION PERSISTENCE BLOCKED: ${this.serviceAccountError} Refusing silent local_ephemeral fallback.`
      );
    } else {
      this.mode = 'local_ephemeral';
      this.productionPersistenceBlocked = false;
      if (!this.forceLocal && !process.env.NODE_TEST_CONTEXT) {
        console.warn(
          `[ai-eval][queueStore] Dev-only local_ephemeral mode active (${this.serviceAccountError}). Queue state will NOT persist across restarts.`
        );
      }
    }
  }

  public getLastFirestoreHealth(): FirestoreHealthCheckResult | null {
    return this.lastFirestoreHealth;
  }

  private assertWritable(): void {
    if (this.mode === 'firestore_unavailable') {
      throw new FirestorePersistenceError(
        this.serviceAccountError ||
          'Firestore persistence is unavailable in production (FIREBASE_SERVICE_ACCOUNT_JSON is missing or invalid).'
      );
    }
  }

  private getServiceAccountJson(): string {
    return String(
      process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_SERVICE_ACCOUNT_JSON || ''
    ).trim();
  }

  private resolveProjectId(): string {
    const envProject = String(
      process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || ''
    ).trim();
    if (envProject) return envProject;
    if (this.parsedAccount?.project_id) return this.parsedAccount.project_id;
    return 'virintern-a327c';
  }

  private resolveDatabaseId(): string {
    return String(process.env.VITE_FIREBASE_DATABASE_ID || '(default)').trim() || '(default)';
  }

  private async getAccessToken(): Promise<string | null> {
    if (this.mode !== 'firestore_rest' || !this.parsedAccount) return null;
    if (this.cachedToken && this.cachedToken.expiresAt > Date.now() + 60_000) {
      return this.cachedToken.token;
    }

    try {
      const parsed = this.parsedAccount;
      const nowSec = Math.floor(Date.now() / 1000);
      const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
      const payload = base64UrlEncode(
        JSON.stringify({
          iss: parsed.client_email,
          scope: 'https://www.googleapis.com/auth/datastore',
          aud: parsed.token_uri || 'https://oauth2.googleapis.com/token',
          exp: nowSec + 3600,
          iat: nowSec,
        })
      );
      const signingInput = `${header}.${payload}`;
      const signer = crypto.createSign('RSA-SHA256');
      signer.update(signingInput);
      const signature = base64UrlEncode(signer.sign(parsed.private_key));

      const tokenRes = await fetch(this.parsedAccount.token_uri || 'https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion: `${signingInput}.${signature}`,
        }).toString(),
        signal: AbortSignal.timeout(5000),
      });
      if (!tokenRes.ok) {
        const errBody = await tokenRes.text().catch(() => '');
        console.error(
          '[ai-eval][queueStore] Failed to obtain Firestore OAuth access token:',
          tokenRes.status,
          errBody.slice(0, 200)
        );
        return null;
      }
      const tokenData: any = await tokenRes.json().catch(() => ({}));
      if (!tokenData?.access_token) {
        console.error('[ai-eval][queueStore] OAuth token response missing access_token.');
        return null;
      }

      this.cachedToken = {
        token: String(tokenData.access_token),
        expiresAt: Date.now() + Math.max(60, Number(tokenData.expires_in || 3600)) * 1000,
      };
      return this.cachedToken.token;
    } catch (err: any) {
      console.error(
        '[ai-eval][queueStore] Exception while minting Firestore access token:',
        err?.message || String(err)
      );
      return null;
    }
  }

  public async checkFirestoreHealth(): Promise<FirestoreHealthCheckResult> {
    const checkedAt = new Date().toISOString();
    if (this.mode === 'firestore_unavailable') {
      const res: FirestoreHealthCheckResult = {
        ok: false,
        mode: 'firestore_unavailable',
        projectId: this.projectId,
        databaseId: this.databaseId,
        latencyMs: 0,
        error:
          this.serviceAccountError ||
          'FIREBASE_SERVICE_ACCOUNT_JSON is missing or invalid in production.',
        checkedAt,
      };
      this.lastFirestoreHealth = res;
      return res;
    }
    if (this.mode === 'local_ephemeral') {
      const res: FirestoreHealthCheckResult = {
        ok: false,
        mode: 'local_ephemeral',
        projectId: this.projectId,
        databaseId: this.databaseId,
        latencyMs: 0,
        error:
          this.serviceAccountError ||
          'Running in dev-only local_ephemeral mode because FIREBASE_SERVICE_ACCOUNT_JSON is not set.',
        checkedAt,
      };
      this.lastFirestoreHealth = res;
      return res;
    }

    const start = Date.now();
    const token = await this.getAccessToken();
    if (!token) {
      const res: FirestoreHealthCheckResult = {
        ok: false,
        mode: 'firestore_rest',
        projectId: this.projectId,
        databaseId: this.databaseId,
        latencyMs: Date.now() - start,
        error: 'Failed to mint OAuth2 access token from FIREBASE_SERVICE_ACCOUNT_JSON.',
        checkedAt,
      };
      this.lastFirestoreHealth = res;
      return res;
    }

    try {
      const resp = await fetch(this.docUrl(COL_SETTINGS, 'global'), {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(6000),
      });
      const latencyMs = Date.now() - start;
      // HTTP 200 or 404 confirms authenticated reachability to the Firestore database
      if (resp.status === 200 || resp.status === 404) {
        const res: FirestoreHealthCheckResult = {
          ok: true,
          mode: 'firestore_rest',
          projectId: this.projectId,
          databaseId: this.databaseId,
          httpStatus: resp.status,
          latencyMs,
          checkedAt,
        };
        this.lastFirestoreHealth = res;
        return res;
      }
      const errBody = await resp.text().catch(() => '');
      const res: FirestoreHealthCheckResult = {
        ok: false,
        mode: 'firestore_rest',
        projectId: this.projectId,
        databaseId: this.databaseId,
        httpStatus: resp.status,
        latencyMs,
        error: `Firestore REST returned HTTP ${resp.status}: ${errBody.slice(0, 180)}`,
        checkedAt,
      };
      this.lastFirestoreHealth = res;
      return res;
    } catch (err: any) {
      const res: FirestoreHealthCheckResult = {
        ok: false,
        mode: 'firestore_rest',
        projectId: this.projectId,
        databaseId: this.databaseId,
        latencyMs: Date.now() - start,
        error: err?.message || 'Firestore REST connectivity check failed.',
        checkedAt,
      };
      this.lastFirestoreHealth = res;
      return res;
    }
  }

  private baseDocsUrl(): string {
    const projectId = encodeURIComponent(this.projectId);
    const dbId = encodeURIComponent(this.databaseId);
    return `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${dbId}/documents`;
  }

  private docUrl(collection: string, docId: string): string {
    return `${this.baseDocsUrl()}/${encodeURIComponent(collection)}/${encodeURIComponent(docId)}`;
  }

  private async restGetDoc<T>(collection: string, docId: string): Promise<T | null> {
    const token = await this.getAccessToken();
    if (!token) return null;
    try {
      const resp = await fetch(this.docUrl(collection, docId), {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(6000),
      });
      if (!resp.ok) {
        if (resp.status !== 404) {
          const errBody = await resp.text().catch(() => '');
          console.error(
            `[ai-eval][queueStore] restGetDoc failed (${collection}/${docId}):`,
            resp.status,
            errBody.slice(0, 200)
          );
        }
        return null;
      }
      const json: any = await resp.json().catch(() => null);
      if (!json?.fields) return null;
      const out: Record<string, any> = {};
      for (const [k, v] of Object.entries(json.fields)) {
        out[k] = decodeValue(v);
      }
      return out as T;
    } catch (err: any) {
      console.error(
        `[ai-eval][queueStore] restGetDoc error (${collection}/${docId}):`,
        err?.message || String(err)
      );
      return null;
    }
  }

  private async restSetDoc(
    collection: string,
    docId: string,
    data: Record<string, any>,
    onlyIfNotExists = false
  ): Promise<{ ok: boolean; alreadyExists?: boolean }> {
    const token = await this.getAccessToken();
    if (!token) {
      console.error(
        `[ai-eval][queueStore] restSetDoc skipped (${collection}/${docId}): missing access token.`
      );
      return { ok: false };
    }
    try {
      const fields: Record<string, any> = {};
      for (const [k, v] of Object.entries(data)) {
        if (v === undefined) continue;
        fields[k] = encodeValue(v);
      }
      const query = onlyIfNotExists ? '?currentDocument.exists=false' : '';
      const resp = await fetch(`${this.docUrl(collection, docId)}${query}`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ fields }),
        signal: AbortSignal.timeout(6000),
      });
      if (onlyIfNotExists && resp.status === 409) {
        return { ok: false, alreadyExists: true };
      }
      if (onlyIfNotExists && resp.status === 400) {
        const text = await resp.text().catch(() => '');
        if (/ALREADY_EXISTS|exists/i.test(text)) {
          return { ok: false, alreadyExists: true };
        }
        console.error(
          `[ai-eval][queueStore] restSetDoc 400 (${collection}/${docId}):`,
          text.slice(0, 200)
        );
        return { ok: false };
      }
      if (!resp.ok) {
        const text = await resp.text().catch(() => '');
        console.error(
          `[ai-eval][queueStore] restSetDoc failed (${collection}/${docId}):`,
          resp.status,
          text.slice(0, 200)
        );
      }
      return { ok: resp.ok };
    } catch (err: any) {
      console.error(
        `[ai-eval][queueStore] restSetDoc error (${collection}/${docId}):`,
        err?.message || String(err)
      );
      return { ok: false };
    }
  }

  private async restListDocs<T>(collection: string, pageSize = 100): Promise<T[]> {
    const token = await this.getAccessToken();
    if (!token) return [];
    try {
      const resp = await fetch(
        `${this.baseDocsUrl()}/${encodeURIComponent(collection)}?pageSize=${Math.min(300, pageSize)}`,
        {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(7000),
        }
      );
      if (!resp.ok) {
        const text = await resp.text().catch(() => '');
        console.error(
          `[ai-eval][queueStore] restListDocs failed (${collection}):`,
          resp.status,
          text.slice(0, 200)
        );
        return [];
      }
      const json: any = await resp.json().catch(() => null);
      if (!Array.isArray(json?.documents)) return [];
      return json.documents.map((doc: any) => {
        const out: Record<string, any> = {};
        for (const [k, v] of Object.entries(doc.fields || {})) {
          out[k] = decodeValue(v);
        }
        return out as T;
      });
    } catch (err: any) {
      console.error(
        `[ai-eval][queueStore] restListDocs error (${collection}):`,
        err?.message || String(err)
      );
      return [];
    }
  }

  // ---- Settings ----
  async getSettings(): Promise<AiSystemSettings> {
    if (this.settingsCache && this.settingsCache.expiresAt > Date.now()) {
      return { ...this.settingsCache.value };
    }
    let resolved: AiSystemSettings;
    if (this.mode === 'firestore_rest') {
      const remote = await this.restGetDoc<AiSystemSettings>(COL_SETTINGS, 'global');
      resolved = remote
        ? { ...DEFAULT_AI_SYSTEM_SETTINGS, ...remote, id: 'global' }
        : { ...DEFAULT_AI_SYSTEM_SETTINGS, updatedAt: new Date().toISOString() };
    } else {
      resolved = { ...this.localSettings };
    }
    this.settingsCache = { value: resolved, expiresAt: Date.now() + CONFIG_CACHE_TTL_MS };
    return { ...resolved };
  }

  async saveSettings(settings: AiSystemSettings): Promise<void> {
    const next: AiSystemSettings = {
      ...settings,
      id: 'global',
      updatedAt: new Date().toISOString(),
    };
    this.localSettings = next;
    this.settingsCache = { value: next, expiresAt: Date.now() + CONFIG_CACHE_TTL_MS };
    if (this.mode === 'firestore_rest') {
      await this.restSetDoc(COL_SETTINGS, 'global', next);
    }
  }

  // ---- Provider configs ----
  async getProviderConfigs(): Promise<AiProviderConfig[]> {
    if (this.providersCache && this.providersCache.expiresAt > Date.now()) {
      return this.providersCache.value.map((c) => ({ ...c }));
    }
    const defaults = buildDefaultProviderConfigs();
    let merged: AiProviderConfig[];
    if (this.mode === 'firestore_rest') {
      const remoteList = await this.restListDocs<AiProviderConfig>(COL_PROVIDERS, 20);
      const map = new Map<AiProviderId, AiProviderConfig>(
        Object.values(defaults).map((p) => [p.providerId, p])
      );
      for (const r of remoteList) {
        if (r?.providerId && map.has(r.providerId)) {
          const def = map.get(r.providerId)!;
          // Hard policy guard: never allow remote config to un-hard-disable OpenAI
          const hardDisabled = r.providerId === 'openai' ? true : def.hardDisabled;
          map.set(r.providerId, {
            ...def,
            ...r,
            hardDisabled,
            enabled: hardDisabled ? false : Boolean(r.enabled),
            secretEnvName: def.secretEnvName,
          });
        }
      }
      merged = Array.from(map.values()).sort((a, b) => a.priority - b.priority);
    } else {
      merged = Array.from(this.localProviders.values()).sort((a, b) => a.priority - b.priority);
    }
    this.providersCache = { value: merged, expiresAt: Date.now() + CONFIG_CACHE_TTL_MS };
    return merged.map((c) => ({ ...c }));
  }

  async saveProviderConfig(config: AiProviderConfig): Promise<void> {
    const safeConfig: AiProviderConfig = {
      ...config,
      hardDisabled: config.providerId === 'openai' ? true : config.hardDisabled,
      enabled: config.providerId === 'openai' ? false : Boolean(config.enabled),
      updatedAt: new Date().toISOString(),
    };
    this.localProviders.set(safeConfig.providerId, safeConfig);
    this.providersCache = null; // Invalidate read-through cache immediately
    if (this.mode === 'firestore_rest') {
      await this.restSetDoc(COL_PROVIDERS, safeConfig.providerId, safeConfig);
    }
  }

  // ---- Provider health ----
  async getProviderHealth(providerId: AiProviderId): Promise<AiProviderHealth> {
    if (this.mode === 'firestore_rest') {
      const remote = await this.restGetDoc<AiProviderHealth>(COL_HEALTH, providerId);
      if (remote) {
        this.localHealth.set(providerId, remote);
        return { ...remote };
      }
    }
    const existing = this.localHealth.get(providerId);
    return existing ? { ...existing } : createInitialProviderHealth(providerId);
  }

  async saveProviderHealth(health: AiProviderHealth): Promise<void> {
    this.localHealth.set(health.providerId, { ...health });
    if (this.mode === 'firestore_rest') {
      await this.restSetDoc(COL_HEALTH, health.providerId, health);
    }
  }

  // ---- Quota counters ----
  async getQuotaCounter(providerId: AiProviderId, dateKey = getUtcDateKey()): Promise<AiQuotaCounter> {
    const docId = getQuotaCounterId(dateKey, providerId);
    if (this.mode === 'firestore_rest') {
      const remote = await this.restGetDoc<AiQuotaCounter>(COL_QUOTA, docId);
      if (remote) {
        this.localQuotas.set(docId, remote);
        return { ...remote };
      }
    }
    const existing = this.localQuotas.get(docId);
    return existing ? { ...existing } : createEmptyQuotaCounter(providerId, dateKey);
  }

  async saveQuotaCounter(counter: AiQuotaCounter): Promise<void> {
    this.localQuotas.set(counter.id, { ...counter });
    if (this.mode === 'firestore_rest') {
      await this.restSetDoc(COL_QUOTA, counter.id, counter);
    }
  }

  // ---- Results & content-hash cache ----
  async saveResult(result: StandardEvaluationResult): Promise<void> {
    if (this.localResults.size >= MAX_LOCAL_RESULTS) {
      const oldestKey = this.localResults.keys().next().value;
      if (oldestKey) this.localResults.delete(oldestKey);
    }
    this.localResults.set(result.evaluationId, result);
    const job = result.jobId ? await this.getJob(result.jobId) : null;
    if (job?.contentHash && result.evaluatorType === 'AI') {
      this.localContentHashToResultId.set(job.contentHash, result.evaluationId);
    }
    if (this.mode === 'firestore_rest') {
      await this.restSetDoc(COL_RESULTS, result.evaluationId, {
        ...result,
        contentHash: job?.contentHash || undefined,
      });
    }
  }

  async getResult(evaluationId: string): Promise<StandardEvaluationResult | null> {
    const local = this.localResults.get(evaluationId);
    if (local) return local;
    if (this.mode === 'firestore_rest') {
      return this.restGetDoc<StandardEvaluationResult>(COL_RESULTS, evaluationId);
    }
    return null;
  }

  async getResultBySubmissionId(submissionId: string): Promise<StandardEvaluationResult | null> {
    const candidates: StandardEvaluationResult[] = [];
    for (const r of this.localResults.values()) {
      if (r.submissionId === submissionId) candidates.push(r);
    }
    if (candidates.length > 0) {
      return candidates.sort((a, b) => Date.parse(b.evaluatedAt) - Date.parse(a.evaluatedAt))[0];
    }
    if (this.mode === 'firestore_rest') {
      const list = await this.restListDocs<StandardEvaluationResult>(COL_RESULTS, 150);
      return (
        list
          .filter((r) => r.submissionId === submissionId)
          .sort((a, b) => Date.parse(b.evaluatedAt) - Date.parse(a.evaluatedAt))[0] || null
      );
    }
    return null;
  }

  async listResults(limit = 50): Promise<StandardEvaluationResult[]> {
    let all: StandardEvaluationResult[];
    if (this.mode === 'firestore_rest') {
      all = await this.restListDocs<StandardEvaluationResult>(COL_RESULTS, Math.max(limit, 100));
    } else {
      all = Array.from(this.localResults.values());
    }
    return all
      .sort((a, b) => Date.parse(b.evaluatedAt) - Date.parse(a.evaluatedAt))
      .slice(0, limit);
  }

  // ---- Configurable Rubrics ----
  async listRubrics(): Promise<ConfigurableRubric[]> {
    const map = new Map<string, ConfigurableRubric>([
      ['default_programming', buildDefaultConfigurableRubric('programming')],
      ['default_written', buildDefaultConfigurableRubric('written')],
    ]);
    for (const [k, v] of this.localRubrics.entries()) {
      map.set(k, v);
    }
    if (this.mode === 'firestore_rest') {
      const remote = await this.restListDocs<ConfigurableRubric>(COL_RUBRICS, 100);
      for (const r of remote) {
        if (r?.rubricId) {
          map.set(r.rubricId, r);
          this.localRubrics.set(r.rubricId, r);
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => {
      if (a.scope !== b.scope) return a.scope === 'default' ? -1 : 1;
      return a.title.localeCompare(b.title);
    });
  }

  async getRubric(rubricId: string): Promise<ConfigurableRubric | null> {
    if (this.mode === 'firestore_rest') {
      const remote = await this.restGetDoc<ConfigurableRubric>(COL_RUBRICS, rubricId);
      if (remote) {
        this.localRubrics.set(rubricId, remote);
        return remote;
      }
    }
    return this.localRubrics.get(rubricId) || null;
  }

  async getRubricForTask(
    taskId: string,
    trackType: AiEvaluationTrackType
  ): Promise<ConfigurableRubric | null> {
    if (taskId) {
      const override = await this.getRubric(`task_${taskId}`);
      if (override) return override;
    }
    const defaultId = trackType === 'programming' ? 'default_programming' : 'default_written';
    return (await this.getRubric(defaultId)) || buildDefaultConfigurableRubric(trackType);
  }

  async saveRubric(rubric: ConfigurableRubric): Promise<void> {
    this.localRubrics.set(rubric.rubricId, rubric);
    if (this.mode === 'firestore_rest') {
      await this.restSetDoc(COL_RUBRICS, rubric.rubricId, rubric);
    }
  }

  async deleteRubric(rubricId: string): Promise<boolean> {
    if (rubricId === 'default_programming' || rubricId === 'default_written') {
      return false;
    }
    this.localRubrics.delete(rubricId);
    if (this.mode === 'firestore_rest') {
      const token = await this.getAccessToken();
      if (token) {
        try {
          await fetch(this.docUrl(COL_RUBRICS, rubricId), {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(5000),
          });
        } catch {
          // ignore
        }
      }
    }
    return true;
  }

  // ---- Immutable Evaluation Revisions ----
  async appendRevision(revision: AiEvaluationRevision): Promise<void> {
    this.localRevisions.unshift(revision);
    if (this.mode === 'firestore_rest') {
      await this.restSetDoc(COL_REVISIONS, revision.revisionId, revision, true);
    }
  }

  async listRevisionsByEvaluation(evaluationId: string): Promise<AiEvaluationRevision[]> {
    if (this.mode === 'firestore_rest') {
      const remote = await this.restListDocs<AiEvaluationRevision>(COL_REVISIONS, 150);
      return remote
        .filter((r) => r.evaluationId === evaluationId)
        .sort((a, b) => b.revisionNumber - a.revisionNumber);
    }
    return this.localRevisions
      .filter((r) => r.evaluationId === evaluationId)
      .sort((a, b) => b.revisionNumber - a.revisionNumber);
  }

  async findCompletedResultByContentHash(
    contentHash: string
  ): Promise<StandardEvaluationResult | null> {
    const mappedId = this.localContentHashToResultId.get(contentHash);
    if (mappedId && this.localResults.has(mappedId)) {
      return this.localResults.get(mappedId)!;
    }
    if (this.mode === 'firestore_rest') {
      const list = await this.restListDocs<StandardEvaluationResult & { contentHash?: string }>(
        COL_RESULTS,
        150
      );
      const hit = list.find((r) => r.contentHash === contentHash && r.evaluatorType === 'AI');
      if (hit) {
        this.localResults.set(hit.evaluationId, hit);
        this.localContentHashToResultId.set(contentHash, hit.evaluationId);
        return hit;
      }
    }
    return null;
  }

  // ---- Idempotent Queue Job Operations ----
  async getJob(jobId: string): Promise<AiEvaluationJob | null> {
    if (this.mode === 'firestore_rest') {
      const remote = await this.restGetDoc<AiEvaluationJob>(COL_JOBS, jobId);
      if (remote) {
        this.localJobs.set(jobId, { ...remote });
        return { ...remote };
      }
    }
    const local = this.localJobs.get(jobId);
    if (local) return { ...local };
    return null;
  }

  async updateJob(job: AiEvaluationJob): Promise<void> {
    this.assertWritable();
    if (this.mode === 'firestore_rest') {
      const res = await this.restSetDoc(COL_JOBS, job.jobId, job);
      if (!res.ok) {
        console.error('[ai-eval][queueStore] Failed to persist updated job to Firestore:', job.jobId);
        throw new FirestorePersistenceError(
          `Failed to persist evaluation job ${job.jobId} to Firestore.`
        );
      }
    }
    this.localJobs.set(job.jobId, { ...job });
  }

  async enqueueJob(input: EnqueueSubmissionInput): Promise<EnqueueJobResult> {
    this.assertWritable();
    const trackType = detectEvaluationTrack(input.task, input.submission);
    const customRubric = await this.getRubricForTask(input.task.taskId, trackType);
    const rubric = buildTaskRubric(input.task, trackType, customRubric);
    const idempotencyKey = computeIdempotencyKey({
      submissionId: input.submission.submissionId,
      attemptNumber: input.submission.attemptNumber,
      rubricVersion: rubric.rubricVersion,
      evalMode: input.evalMode || 'advisory',
    });
    // Use deterministic jobId derived from idempotencyKey for atomic dedupe!
    const jobId = `job_${idempotencyKey}`;
    const existing = await this.getJob(jobId);
    if (existing) {
      await this.appendAudit({
        eventId: `audit_${crypto.randomUUID()}`,
        jobId: existing.jobId,
        submissionId: existing.submissionId,
        action: 'JOB_DUPLICATE_SKIPPED',
        actorType: 'system',
        details: `Duplicate enqueue suppressed via idempotency key (${idempotencyKey.slice(0, 12)}…).`,
        timestamp: new Date().toISOString(),
      });
      return { job: existing, duplicate: true };
    }

    const settings = await this.getSettings();
    const nowIso = new Date().toISOString();
    const contentHash = computeSubmissionContentHash(
      input.submission,
      input.task.taskId,
      rubric.rubricVersion
    );

    const job: AiEvaluationJob = {
      jobId,
      idempotencyKey,
      submissionId: input.submission.submissionId,
      userId: input.submission.userId,
      domainId: input.task.domainId,
      taskId: input.task.taskId,
      taskNumber: input.task.taskNumber,
      attemptNumber: input.submission.attemptNumber || 1,
      trackType,
      rubricVersion: rubric.rubricVersion,
      status: settings.queuePaused || !settings.globalAiEnabled ? 'PAUSED' : 'PENDING',
      attempts: 0,
      maxAttempts: settings.maxAttemptsPerJob,
      nextAttemptAt: nowIso,
      leaseOwner: null,
      leaseExpiresAt: null,
      lastProviderId: null,
      lastModelUsed: null,
      lastErrorCategory: null,
      lastErrorMessage: null,
      resultId: null,
      providerChainAttempted: [],
      contentHash,
      sandboxEvidenceId: null,
      taskSnapshot: input.task,
      submissionSnapshot: input.submission,
      createdAt: nowIso,
      updatedAt: nowIso,
      completedAt: null,
    };

    if (this.mode === 'firestore_rest') {
      const writeRes = await this.restSetDoc(COL_JOBS, jobId, job, true);
      if (writeRes.alreadyExists) {
        const winner = await this.getJob(jobId);
        if (winner) return { job: winner, duplicate: true };
      }
      if (!writeRes.ok) {
        console.error('[ai-eval][queueStore] Failed to persist new job to Firestore:', jobId);
        throw new FirestorePersistenceError(
          `Failed to persist evaluation job ${jobId} to Firestore.`
        );
      }
    }
    this.localJobs.set(jobId, { ...job });

    await this.appendAudit({
      eventId: `audit_${crypto.randomUUID()}`,
      jobId,
      submissionId: job.submissionId,
      action: 'JOB_ENQUEUED',
      actorType: 'system',
      details: `Enqueued ${trackType} evaluation job (status=${job.status}, rubric=${rubric.rubricVersion}).`,
      timestamp: nowIso,
    });
    return { job, duplicate: false };
  }

  async listJobs(limit = 100): Promise<AiEvaluationJob[]> {
    let all: AiEvaluationJob[];
    if (this.mode === 'firestore_rest') {
      all = await this.restListDocs<AiEvaluationJob>(COL_JOBS, Math.max(limit, 100));
    } else {
      all = Array.from(this.localJobs.values()).map((j) => ({ ...j }));
    }
    return all
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .slice(0, limit);
  }

  async getQueueCounts(): Promise<AiQueueSummaryCounts> {
    const counts: AiQueueSummaryCounts = {
      PENDING: 0,
      PROCESSING: 0,
      COMPLETED: 0,
      RETRY: 0,
      PAUSED: 0,
      MANUAL_REVIEW: 0,
      FAILED: 0,
      total: 0,
    };
    const jobs = await this.listJobs(300);
    for (const j of jobs) {
      if (j.status in counts) {
        counts[j.status as AiQueueJobStatus] += 1;
      }
      counts.total += 1;
    }
    return counts;
  }

  async claimNextEligibleJob(workerId: string, leaseDurationMs = 90_000): Promise<AiEvaluationJob | null> {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const settings = await this.getSettings();
    if (!settings.globalAiEnabled || settings.queuePaused) {
      return null;
    }

    const jobs = await this.listJobs(200);
    const eligible = jobs
      .filter((j) => {
        if (j.status === 'PENDING' || j.status === 'RETRY') {
          return Date.parse(j.nextAttemptAt) <= nowMs;
        }
        if (j.status === 'PAUSED') {
          return Boolean(j.nextAttemptAt && Date.parse(j.nextAttemptAt) <= nowMs);
        }
        if (j.status === 'PROCESSING') {
          // Recover abandoned lease
          return Boolean(j.leaseExpiresAt && Date.parse(j.leaseExpiresAt) <= nowMs);
        }
        return false;
      })
      .sort((a, b) => Date.parse(a.nextAttemptAt) - Date.parse(b.nextAttemptAt));

    const candidate = eligible[0];
    if (!candidate) return null;

    candidate.status = 'PROCESSING';
    candidate.leaseOwner = workerId;
    candidate.leaseExpiresAt = new Date(nowMs + leaseDurationMs).toISOString();
    candidate.updatedAt = nowIso;
    await this.updateJob(candidate);
    await this.appendAudit({
      eventId: `audit_${crypto.randomUUID()}`,
      jobId: candidate.jobId,
      submissionId: candidate.submissionId,
      action: 'JOB_CLAIMED',
      actorType: 'worker',
      actorId: workerId,
      details: `Job leased until ${candidate.leaseExpiresAt}.`,
      timestamp: nowIso,
    });
    return candidate;
  }

  async claimJobById(
    jobId: string,
    workerId: string,
    leaseDurationMs = 90_000,
    options: { allowPaused?: boolean } = {}
  ): Promise<AiEvaluationJob | null> {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const settings = await this.getSettings();
    if (!settings.globalAiEnabled || settings.queuePaused) {
      return null;
    }

    const job = await this.getJob(jobId);
    if (!job) return null;

    const eligible =
      job.status === 'PENDING' ||
      (job.status === 'RETRY' && Date.parse(job.nextAttemptAt) <= nowMs) ||
      (job.status === 'PAUSED' &&
        (options.allowPaused || (Boolean(job.nextAttemptAt) && Date.parse(job.nextAttemptAt) <= nowMs))) ||
      (job.status === 'PROCESSING' &&
        Boolean(job.leaseExpiresAt && Date.parse(job.leaseExpiresAt) <= nowMs));

    if (!eligible) {
      return null;
    }

    job.status = 'PROCESSING';
    job.leaseOwner = workerId;
    job.leaseExpiresAt = new Date(nowMs + leaseDurationMs).toISOString();
    job.updatedAt = nowIso;
    await this.updateJob(job);
    await this.appendAudit({
      eventId: `audit_${crypto.randomUUID()}`,
      jobId: job.jobId,
      submissionId: job.submissionId,
      action: 'JOB_CLAIMED',
      actorType: 'worker',
      actorId: workerId,
      details: `Job leased until ${job.leaseExpiresAt}.`,
      timestamp: nowIso,
    });
    return job;
  }

  // ---- Audit & Error Logs ----
  async appendAudit(event: AiEvaluationAuditEvent): Promise<void> {
    this.localAudit.unshift(event);
    if (this.localAudit.length > MAX_LOCAL_AUDIT) {
      this.localAudit.length = MAX_LOCAL_AUDIT;
    }
    if (this.mode === 'firestore_rest') {
      await this.restSetDoc(COL_AUDIT, event.eventId, event);
    }
  }

  async listAudit(limit = 50): Promise<AiEvaluationAuditEvent[]> {
    if (this.mode === 'firestore_rest') {
      const list = await this.restListDocs<AiEvaluationAuditEvent>(COL_AUDIT, Math.max(limit, 50));
      return list
        .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))
        .slice(0, limit);
    }
    return this.localAudit.slice(0, limit);
  }

  async appendProviderError(error: AiProviderErrorLog): Promise<void> {
    this.localErrors.unshift(error);
    if (this.localErrors.length > MAX_LOCAL_ERRORS) {
      this.localErrors.length = MAX_LOCAL_ERRORS;
    }
    if (this.mode === 'firestore_rest') {
      await this.restSetDoc(COL_ERRORS, error.errorId, error);
    }
  }

  async listProviderErrors(limit = 50): Promise<AiProviderErrorLog[]> {
    if (this.mode === 'firestore_rest') {
      const list = await this.restListDocs<AiProviderErrorLog>(COL_ERRORS, Math.max(limit, 50));
      return list
        .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))
        .slice(0, limit);
    }
    return this.localErrors.slice(0, limit);
  }
}

export const defaultAiQueueStore = new AiQueueStore();
