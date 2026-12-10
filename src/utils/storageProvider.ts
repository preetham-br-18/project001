import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  StoreAssetKind,
  StoreStorageProviderId,
  resolveContainedAssetPath,
} from './storeAssetSecurity';

export interface StorageProviderStatus {
  provider: StoreStorageProviderId;
  configured: boolean;
  persistent: boolean;
  directUploadSupported: boolean;
  isServerless: boolean;
  maxUploadBytes: number;
  bucketName?: string;
  summary: string;
  warning?: string;
  missingVars: string[];
}

export interface StoredObjectResult {
  provider: StoreStorageProviderId;
  storageKey: string;
  sizeBytes: number;
  sha256: string;
}

export interface HeadObjectResult {
  exists: boolean;
  sizeBytes: number;
  mimeType?: string;
  etag?: string;
}

export interface DirectUploadTarget {
  mode: 'direct_put' | 'server_binary';
  provider: StoreStorageProviderId;
  uploadUrl: string;
  method: 'PUT' | 'POST';
  headers: Record<string, string>;
  storageKey: string;
}

export interface SupabaseConnectionCheckResult {
  ok: boolean;
  statusCode: number;
  code?:
    | 'MISSING_SUPABASE_ENV'
    | 'SUPABASE_UNREACHABLE'
    | 'SUPABASE_AUTH_FAILED'
    | 'SUPABASE_BUCKET_NOT_FOUND'
    | 'SUPABASE_ERROR';
  bucket?: string;
  isPublic?: boolean;
  error?: string;
}

export interface SignedDownloadResult {
  signedUrl: string;
  expiresInSeconds: number;
}

export const DEFAULT_SUPABASE_STORAGE_BUCKET = 'VirIntern';

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function encodeRfc3986Path(pathStr: string): string {
  return pathStr
    .split('/')
    .map((segment) =>
      encodeURIComponent(segment).replace(
        /[!'()*]/g,
        (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
      )
    )
    .join('/');
}

/**
 * Supports both modern Supabase secret keys (`sb_secret_...`, non-JWT passed via `apikey`)
 * and legacy JWT `service_role` keys (`eyJ...`, passed via `apikey` + `Authorization: Bearer`).
 */
export function buildSupabaseAuthHeaders(secretOrServiceRoleKey: string): Record<string, string> {
  const key = String(secretOrServiceRoleKey || '').trim();
  if (!key) return {};

  const isModernSecretKey = key.startsWith('sb_secret_') || key.split('.').length !== 3;
  if (isModernSecretKey) {
    return {
      apikey: key,
    };
  }

  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
  };
}

export function getSupabaseConfig(env: NodeJS.ProcessEnv = process.env) {
  const url = (env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const serviceRoleKey = (
    env.SUPABASE_SERVICE_ROLE_KEY ||
    env.SUPABASE_SECRET_KEY ||
    ''
  ).trim();
  const bucket = (env.SUPABASE_STORAGE_BUCKET || DEFAULT_SUPABASE_STORAGE_BUCKET).trim() || DEFAULT_SUPABASE_STORAGE_BUCKET;

  let validUrl = Boolean(url);
  if (url) {
    try {
      const parsed = new URL(url);
      validUrl = parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch {
      validUrl = false;
    }
  }

  const missing: string[] = [];
  if (!validUrl) missing.push('SUPABASE_URL');
  if (!serviceRoleKey) missing.push('SUPABASE_SERVICE_ROLE_KEY');
  if (!bucket) missing.push('SUPABASE_STORAGE_BUCKET');

  return {
    ready: missing.length === 0,
    missing,
    url,
    serviceRoleKey,
    bucket,
  };
}

export function resolveStorageStatus(env: NodeJS.ProcessEnv = process.env): StorageProviderStatus {
  const requested = (env.STORE_STORAGE_PROVIDER || 'auto').trim().toLowerCase();
  const isServerless = Boolean(env.VERCEL || env.VERCEL_ENV || env.AWS_LAMBDA_FUNCTION_NAME);
  const supa = getSupabaseConfig(env);

  if (requested === 'supabase' || (requested === 'auto' && supa.ready)) {
    if (supa.ready) {
      return {
        provider: 'supabase',
        configured: true,
        persistent: true,
        directUploadSupported: true,
        isServerless,
        maxUploadBytes: 25 * 1024 * 1024,
        bucketName: supa.bucket,
        summary: `Supabase Storage (${supa.bucket}) — Persistent Private Bucket`,
        missingVars: [],
      };
    }
    return {
      provider: 'supabase',
      configured: false,
      persistent: false,
      directUploadSupported: false,
      isServerless,
      maxUploadBytes: isServerless ? 4 * 1024 * 1024 : 25 * 1024 * 1024,
      bucketName: supa.bucket,
      summary: 'Supabase Storage selected but missing credentials',
      warning: `Missing or invalid Supabase Storage environment variables: ${supa.missing.join(', ')}.`,
      missingVars: supa.missing,
    };
  }

  if (isServerless) {
    return {
      provider: 'local',
      configured: false,
      persistent: false,
      directUploadSupported: false,
      isServerless: true,
      maxUploadBytes: 4 * 1024 * 1024,
      bucketName: supa.bucket,
      summary: 'Serverless Environment Without Supabase Storage',
      warning:
        'Serverless filesystems reset between deployments. Configure Supabase Storage (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_STORAGE_BUCKET=VirIntern) in environment variables.',
      missingVars: supa.missing.length > 0 ? supa.missing : ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'],
    };
  }

  return {
    provider: 'local',
    configured: true,
    persistent: true,
    directUploadSupported: false,
    isServerless: false,
    maxUploadBytes: 25 * 1024 * 1024,
    bucketName: supa.bucket,
    summary: `Local Server Storage (.data/store_assets) — Configure SUPABASE_URL & SUPABASE_SERVICE_ROLE_KEY for Supabase bucket "${supa.bucket}"`,
    missingVars: supa.missing,
  };
}

export function buildStoreObjectKey(kind: StoreAssetKind, storedFileName: string): string {
  const safeBase = storedFileName.replace(/[^a-zA-Z0-9._-]/g, '_');
  return `store/${kind}/${safeBase}`;
}

export function buildStoreMetaObjectKey(assetId: string): string {
  const safeId = String(assetId || '').replace(/[^a-zA-Z0-9._-]/g, '_');
  return `store/_meta/${safeId}.json`;
}

export class StoreStorageAdapter {
  private readonly envSource: NodeJS.ProcessEnv | (() => NodeJS.ProcessEnv);

  constructor(
    private readonly localAssetsDir: string,
    envSource: NodeJS.ProcessEnv | (() => NodeJS.ProcessEnv) = process.env
  ) {
    this.envSource = envSource;
  }

  private get env(): NodeJS.ProcessEnv {
    return typeof this.envSource === 'function' ? this.envSource() : this.envSource;
  }

  getStatus(): StorageProviderStatus {
    return resolveStorageStatus(this.env);
  }

  async verifySupabaseConnection(): Promise<SupabaseConnectionCheckResult> {
    const supa = getSupabaseConfig(this.env);
    if (!supa.ready) {
      return {
        ok: false,
        statusCode: 503,
        code: 'MISSING_SUPABASE_ENV',
        bucket: supa.bucket,
        error: `Missing or invalid Supabase environment variable(s): ${supa.missing.join(', ')}.`,
      };
    }

    const bucketUrl = `${supa.url}/storage/v1/bucket/${encodeRfc3986Path(supa.bucket)}`;
    try {
      const res = await fetch(bucketUrl, {
        method: 'GET',
        headers: buildSupabaseAuthHeaders(supa.serviceRoleKey),
      });

      if (res.ok) {
        const data = (await res.json().catch(() => ({}))) as { public?: boolean; name?: string; id?: string };
        return {
          ok: true,
          statusCode: 200,
          bucket: data?.name || data?.id || supa.bucket,
          isPublic: Boolean(data?.public),
        };
      }

      const errBody = await res.text().catch(() => '');
      const lowerBody = errBody.toLowerCase();

      if (
        res.status === 404 ||
        lowerBody.includes('bucket not found') ||
        lowerBody.includes('nosuchbucket')
      ) {
        return {
          ok: false,
          statusCode: 404,
          code: 'SUPABASE_BUCKET_NOT_FOUND',
          bucket: supa.bucket,
          error: `Supabase Storage bucket "${supa.bucket}" was not found. Create the private bucket "${supa.bucket}" or verify SUPABASE_STORAGE_BUCKET.`,
        };
      }

      if (
        res.status === 401 ||
        res.status === 403 ||
        lowerBody.includes('invalid api key') ||
        lowerBody.includes('invalid jwt') ||
        lowerBody.includes('unauthorized')
      ) {
        return {
          ok: false,
          statusCode: 502,
          code: 'SUPABASE_AUTH_FAILED',
          bucket: supa.bucket,
          error:
            'Invalid Supabase credentials or permission denied. Check SUPABASE_SERVICE_ROLE_KEY on the backend server.',
        };
      }

      return {
        ok: false,
        statusCode: 502,
        code: 'SUPABASE_ERROR',
        bucket: supa.bucket,
        error: `Supabase Storage returned HTTP ${res.status} when checking bucket "${supa.bucket}".`,
      };
    } catch {
      return {
        ok: false,
        statusCode: 502,
        code: 'SUPABASE_UNREACHABLE',
        bucket: supa.bucket,
        error: 'Unable to connect to Supabase Storage. Verify SUPABASE_URL and server network access.',
      };
    }
  }

  async createDirectUploadTarget(params: {
    assetId: string;
    kind: StoreAssetKind;
    storedFileName: string;
    mimeType: string;
  }): Promise<DirectUploadTarget> {
    const status = this.getStatus();
    const storageKey = buildStoreObjectKey(params.kind, params.storedFileName);

    if (status.provider === 'supabase') {
      const supa = getSupabaseConfig(this.env);
      if (!supa.ready) {
        throw new Error(
          `Missing or invalid Supabase environment variable(s): ${supa.missing.join(', ')}.`
        );
      }

      const signEndpoint = `${supa.url}/storage/v1/object/upload/sign/${encodeRfc3986Path(
        supa.bucket
      )}/${encodeRfc3986Path(storageKey)}`;
      try {
        const res = await fetch(signEndpoint, {
          method: 'POST',
          headers: {
            ...buildSupabaseAuthHeaders(supa.serviceRoleKey),
            'Content-Type': 'application/json',
            'x-upsert': 'true',
          },
          body: JSON.stringify({ upsert: true }),
        });

        if (res.ok) {
          const payload = (await res.json().catch(() => ({}))) as { url?: string; signedUrl?: string };
          const rawUrl = payload?.signedUrl || payload?.url;
          if (rawUrl) {
            const fullUrl = rawUrl.startsWith('http')
              ? rawUrl
              : `${supa.url}/storage/v1${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`;
            return {
              mode: 'direct_put',
              provider: 'supabase',
              uploadUrl: fullUrl,
              method: 'PUT',
              headers: {
                'Content-Type': params.mimeType,
              },
              storageKey,
            };
          }
        } else {
          const errText = await res.text().catch(() => '');
          const lower = errText.toLowerCase();
          if (res.status === 404 || lower.includes('bucket not found')) {
            throw new Error(
              `Supabase bucket "${supa.bucket}" not found. Verify SUPABASE_STORAGE_BUCKET is set to "VirIntern".`
            );
          }
          if (
            res.status === 401 ||
            res.status === 403 ||
            lower.includes('invalid api key') ||
            lower.includes('invalid jwt')
          ) {
            throw new Error(
              'Invalid Supabase credentials or permission denied. Check SUPABASE_SERVICE_ROLE_KEY on the backend server.'
            );
          }
        }
      } catch (err: any) {
        if (
          err?.message &&
          (err.message.includes('Supabase bucket') ||
            err.message.includes('Invalid Supabase credentials') ||
            err.message.includes('Missing or invalid Supabase'))
        ) {
          throw err;
        }
        // Other transient signed-URL generation failures fall through to backend binary proxy upload
      }
    }

    return {
      mode: 'server_binary',
      provider: status.provider,
      uploadUrl: `/api/admin/store/upload-binary?assetId=${encodeURIComponent(params.assetId)}`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
      },
      storageKey,
    };
  }

  async putObject(params: {
    kind: StoreAssetKind;
    storedFileName: string;
    mimeType: string;
    buffer: Buffer;
    storageKey?: string;
  }): Promise<StoredObjectResult> {
    const status = this.getStatus();
    if (!status.configured && (status.isServerless || status.provider === 'supabase')) {
      throw new Error(
        status.warning ||
          'Supabase Storage must be configured with SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and SUPABASE_STORAGE_BUCKET.'
      );
    }

    const storageKey = params.storageKey || buildStoreObjectKey(params.kind, params.storedFileName);
    const sha256 = sha256Hex(params.buffer);

    if (status.provider === 'supabase') {
      const supa = getSupabaseConfig(this.env);
      const uploadUrl = `${supa.url}/storage/v1/object/${encodeRfc3986Path(
        supa.bucket
      )}/${encodeRfc3986Path(storageKey)}`;
      const res = await fetch(uploadUrl, {
        method: 'POST',
        headers: {
          ...buildSupabaseAuthHeaders(supa.serviceRoleKey),
          'Content-Type': params.mimeType,
          'x-upsert': 'true',
        },
        body: new Uint8Array(params.buffer),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`Supabase Storage upload failed (${res.status}): ${text.slice(0, 180)}`);
      }
      return {
        provider: 'supabase',
        storageKey,
        sizeBytes: params.buffer.length,
        sha256,
      };
    }

    // Local persistent volume (used only in non-serverless local dev when Supabase credentials are not set)
    fs.mkdirSync(this.localAssetsDir, { recursive: true });
    const targetPath = resolveContainedAssetPath(this.localAssetsDir, params.storedFileName);
    if (!targetPath) {
      throw new Error('Resolved invalid asset filename path.');
    }
    fs.writeFileSync(targetPath, params.buffer);
    return {
      provider: 'local',
      storageKey: params.storedFileName,
      sizeBytes: params.buffer.length,
      sha256,
    };
  }

  async headObject(params: {
    provider?: StoreStorageProviderId;
    storageKey: string;
    storedFileName: string;
  }): Promise<HeadObjectResult> {
    const provider = params.provider || this.getStatus().provider;

    if (provider === 'supabase') {
      const supa = getSupabaseConfig(this.env);
      if (!supa.ready) {
        return { exists: false, sizeBytes: 0 };
      }

      const authHeaders = buildSupabaseAuthHeaders(supa.serviceRoleKey);
      const encodedBucket = encodeRfc3986Path(supa.bucket);
      const encodedKey = encodeRfc3986Path(params.storageKey);

      const infoUrl = `${supa.url}/storage/v1/object/info/authenticated/${encodedBucket}/${encodedKey}`;
      const infoRes = await fetch(infoUrl, {
        method: 'GET',
        headers: authHeaders,
      });
      if (infoRes.ok) {
        const data = (await infoRes.json().catch(() => ({}))) as {
          size?: number;
          content_type?: string;
          metadata?: { size?: number; mimetype?: string; eTag?: string };
        };
        const len = Number(data?.metadata?.size ?? data?.size ?? 0);
        if (len > 0) {
          return {
            exists: true,
            sizeBytes: len,
            mimeType: data?.metadata?.mimetype || data?.content_type,
            etag: data?.metadata?.eTag,
          };
        }
      }

      const headUrl = `${supa.url}/storage/v1/object/authenticated/${encodedBucket}/${encodedKey}`;
      const headRes = await fetch(headUrl, {
        method: 'HEAD',
        headers: authHeaders,
      });
      if (!headRes.ok) {
        return { exists: false, sizeBytes: 0 };
      }
      const headerLen = Number(headRes.headers.get('content-length') || '0');
      return {
        exists: headerLen > 0,
        sizeBytes: headerLen,
        mimeType: headRes.headers.get('content-type') || undefined,
        etag: headRes.headers.get('etag') || undefined,
      };
    }

    const localPath = resolveContainedAssetPath(this.localAssetsDir, params.storedFileName);
    if (!localPath || !fs.existsSync(localPath)) {
      return { exists: false, sizeBytes: 0 };
    }
    const stat = fs.statSync(localPath);
    return {
      exists: stat.isFile() && stat.size > 0,
      sizeBytes: stat.size,
    };
  }

  async createSignedDownloadUrl(params: {
    provider?: StoreStorageProviderId;
    storageKey?: string;
    storedFileName: string;
    expiresSeconds?: number;
    downloadFileName?: string;
  }): Promise<SignedDownloadResult | null> {
    const provider = params.provider || this.getStatus().provider;
    if (provider !== 'supabase') {
      return null;
    }

    const supa = getSupabaseConfig(this.env);
    if (!supa.ready) {
      throw new Error(`Supabase Storage is not configured: missing ${supa.missing.join(', ')}`);
    }

    const key = params.storageKey || params.storedFileName;
    const expiresInSeconds = Math.max(30, Math.min(300, Math.round(params.expiresSeconds ?? 120)));
    const signUrl = `${supa.url}/storage/v1/object/sign/${encodeRfc3986Path(
      supa.bucket
    )}/${encodeRfc3986Path(key)}`;

    const res = await fetch(signUrl, {
      method: 'POST',
      headers: {
        ...buildSupabaseAuthHeaders(supa.serviceRoleKey),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ expiresIn: expiresInSeconds }),
    });
    if (!res.ok) {
      return null;
    }

    const payload = (await res.json().catch(() => ({}))) as { signedURL?: string; signedUrl?: string };
    const rawPath = payload.signedURL || payload.signedUrl;
    if (!rawPath) {
      return null;
    }

    let resolvedUrl = rawPath.startsWith('http')
      ? rawPath
      : `${supa.url}/storage/v1${rawPath.startsWith('/') ? '' : '/'}${rawPath}`;

    if (params.downloadFileName) {
      const sep = resolvedUrl.includes('?') ? '&' : '?';
      resolvedUrl = `${resolvedUrl}${sep}download=${encodeURIComponent(params.downloadFileName)}`;
    }

    return {
      signedUrl: resolvedUrl,
      expiresInSeconds,
    };
  }

  async getObjectBuffer(params: {
    provider?: StoreStorageProviderId;
    storageKey?: string;
    storedFileName: string;
  }): Promise<{ buffer: Buffer; mimeType?: string } | null> {
    const provider = params.provider || this.getStatus().provider;
    const key = params.storageKey || params.storedFileName;

    if (provider === 'supabase') {
      const supa = getSupabaseConfig(this.env);
      if (!supa.ready) return null;

      const getUrl = `${supa.url}/storage/v1/object/authenticated/${encodeRfc3986Path(
        supa.bucket
      )}/${encodeRfc3986Path(key)}`;
      const res = await fetch(getUrl, {
        method: 'GET',
        headers: buildSupabaseAuthHeaders(supa.serviceRoleKey),
      });
      if (!res.ok) return null;
      const arr = await res.arrayBuffer();
      return {
        buffer: Buffer.from(arr),
        mimeType: res.headers.get('content-type') || undefined,
      };
    }

    const localPath = resolveContainedAssetPath(this.localAssetsDir, params.storedFileName);
    if (!localPath || !fs.existsSync(localPath)) {
      return null;
    }
    return {
      buffer: fs.readFileSync(localPath),
    };
  }

  async deleteObject(params: {
    provider?: StoreStorageProviderId;
    storageKey?: string;
    storedFileName: string;
  }): Promise<boolean> {
    const provider = params.provider || this.getStatus().provider;
    const key = params.storageKey || params.storedFileName;

    if (provider === 'supabase') {
      try {
        const supa = getSupabaseConfig(this.env);
        if (!supa.ready) return false;

        const delUrl = `${supa.url}/storage/v1/object/${encodeRfc3986Path(
          supa.bucket
        )}/${encodeRfc3986Path(key)}`;
        const res = await fetch(delUrl, {
          method: 'DELETE',
          headers: buildSupabaseAuthHeaders(supa.serviceRoleKey),
        });
        return res.ok || res.status === 404;
      } catch {
        return false;
      }
    }

    const localPath = resolveContainedAssetPath(this.localAssetsDir, params.storedFileName);
    if (localPath && fs.existsSync(localPath)) {
      fs.unlinkSync(localPath);
      return true;
    }
    return false;
  }

  private resolveLocalJsonPath(storageKey: string): string | null {
    const safeFileName = storageKey.replace(/[^a-zA-Z0-9._-]/g, '_');
    const metaDir = path.join(this.localAssetsDir, '_meta');
    return resolveContainedAssetPath(metaDir, safeFileName);
  }

  async putJsonObject(storageKey: string, payload: unknown): Promise<boolean> {
    const body = JSON.stringify(payload);
    const status = this.getStatus();
    if (status.provider === 'supabase') {
      const supa = getSupabaseConfig(this.env);
      if (!supa.ready) return false;
      try {
        const uploadUrl = `${supa.url}/storage/v1/object/${encodeRfc3986Path(
          supa.bucket
        )}/${encodeRfc3986Path(storageKey)}`;
        const res = await fetch(uploadUrl, {
          method: 'POST',
          headers: {
            ...buildSupabaseAuthHeaders(supa.serviceRoleKey),
            'Content-Type': 'application/json',
            'x-upsert': 'true',
          },
          body,
        });
        return res.ok;
      } catch {
        return false;
      }
    }

    try {
      const localPath = this.resolveLocalJsonPath(storageKey);
      if (!localPath) return false;
      fs.mkdirSync(path.dirname(localPath), { recursive: true });
      fs.writeFileSync(localPath, body, 'utf-8');
      return true;
    } catch {
      return false;
    }
  }

  async getJsonObject<T>(storageKey: string): Promise<T | null> {
    const supa = getSupabaseConfig(this.env);
    if (supa.ready && this.getStatus().provider === 'supabase') {
      try {
        const getUrl = `${supa.url}/storage/v1/object/authenticated/${encodeRfc3986Path(
          supa.bucket
        )}/${encodeRfc3986Path(storageKey)}`;
        const res = await fetch(getUrl, {
          method: 'GET',
          headers: buildSupabaseAuthHeaders(supa.serviceRoleKey),
        });
        if (!res.ok) return null;
        return (await res.json()) as T;
      } catch {
        return null;
      }
    }

    try {
      const localPath = this.resolveLocalJsonPath(storageKey);
      if (!localPath || !fs.existsSync(localPath)) return null;
      return JSON.parse(fs.readFileSync(localPath, 'utf-8')) as T;
    } catch {
      return null;
    }
  }

  async deleteJsonObject(storageKey: string): Promise<boolean> {
    const status = this.getStatus();
    if (status.provider === 'supabase') {
      const supa = getSupabaseConfig(this.env);
      if (!supa.ready) return false;
      try {
        const delUrl = `${supa.url}/storage/v1/object/${encodeRfc3986Path(
          supa.bucket
        )}/${encodeRfc3986Path(storageKey)}`;
        const res = await fetch(delUrl, {
          method: 'DELETE',
          headers: buildSupabaseAuthHeaders(supa.serviceRoleKey),
        });
        return res.ok || res.status === 404;
      } catch {
        return false;
      }
    }

    try {
      const localPath = this.resolveLocalJsonPath(storageKey);
      if (localPath && fs.existsSync(localPath)) {
        fs.unlinkSync(localPath);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }
}
