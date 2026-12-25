import crypto from 'crypto';

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function encodeFirestoreValue(value: unknown): Record<string, any> {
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
    return { arrayValue: { values: value.map(encodeFirestoreValue) } };
  }
  if (typeof value === 'object') {
    const fields: Record<string, any> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      fields[k] = encodeFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(value) };
}

function decodeFirestoreValue(raw: any): any {
  if (!raw || typeof raw !== 'object') return null;
  if ('nullValue' in raw) return null;
  if ('booleanValue' in raw) return Boolean(raw.booleanValue);
  if ('integerValue' in raw) return Number(raw.integerValue);
  if ('doubleValue' in raw) return Number(raw.doubleValue);
  if ('stringValue' in raw) return String(raw.stringValue);
  if ('timestampValue' in raw) return String(raw.timestampValue);
  if ('arrayValue' in raw) {
    return Array.isArray(raw.arrayValue?.values)
      ? raw.arrayValue.values.map(decodeFirestoreValue)
      : [];
  }
  if ('mapValue' in raw) {
    const out: Record<string, any> = {};
    const fields = raw.mapValue?.fields || {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = decodeFirestoreValue(v);
    }
    return out;
  }
  return null;
}

export class VeieFirestoreAdapter {
  private cachedToken: { token: string; expiresAt: number } | null = null;

  private getServiceAccountJson(): string {
    return String(
      process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_SERVICE_ACCOUNT_JSON || ''
    ).trim();
  }

  public isConfigured(): boolean {
    const raw = this.getServiceAccountJson();
    if (!raw.startsWith('{')) return false;
    try {
      const parsed = JSON.parse(raw);
      return Boolean(parsed?.client_email && parsed?.private_key);
    } catch {
      return false;
    }
  }

  private resolveProjectId(): string {
    const envProject = String(
      process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || ''
    ).trim();
    if (envProject) return envProject;
    try {
      const parsed = JSON.parse(this.getServiceAccountJson());
      if (parsed?.project_id) return String(parsed.project_id).trim();
    } catch {
      // ignore
    }
    return 'virintern-a327c';
  }

  private resolveDatabaseId(): string {
    return String(process.env.VITE_FIREBASE_DATABASE_ID || '(default)').trim() || '(default)';
  }

  private async getAccessToken(): Promise<string | null> {
    if (this.cachedToken && this.cachedToken.expiresAt > Date.now() + 60_000) {
      return this.cachedToken.token;
    }
    const raw = this.getServiceAccountJson();
    if (!raw.startsWith('{')) return null;

    try {
      const parsed = JSON.parse(raw) as {
        client_email?: string;
        private_key?: string;
        token_uri?: string;
      };
      if (!parsed.client_email || !parsed.private_key) return null;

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
      const assertion = `${signingInput}.${signature}`;

      const tokenRes = await fetch(parsed.token_uri || 'https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion,
        }).toString(),
        signal: AbortSignal.timeout(5000),
      });
      if (!tokenRes.ok) return null;
      const tokenData: any = await tokenRes.json().catch(() => ({}));
      if (!tokenData?.access_token) return null;

      const expiresInSec = Number(tokenData.expires_in || 3600);
      this.cachedToken = {
        token: String(tokenData.access_token),
        expiresAt: Date.now() + Math.max(60, expiresInSec) * 1000,
      };
      return this.cachedToken.token;
    } catch {
      return null;
    }
  }

  private buildDocUrl(collection: string, docId: string): string {
    const projectId = encodeURIComponent(this.resolveProjectId());
    const dbId = encodeURIComponent(this.resolveDatabaseId());
    const col = encodeURIComponent(collection);
    const id = encodeURIComponent(docId);
    return `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${dbId}/documents/${col}/${id}`;
  }

  public async saveDocument(
    collection: string,
    docId: string,
    data: Record<string, unknown>
  ): Promise<boolean> {
    if (!this.isConfigured()) return false;
    const token = await this.getAccessToken();
    if (!token) return false;
    try {
      const fields: Record<string, any> = {};
      for (const [k, v] of Object.entries(data)) {
        if (v === undefined) continue;
        fields[k] = encodeFirestoreValue(v);
      }
      const resp = await fetch(this.buildDocUrl(collection, docId), {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ fields }),
        signal: AbortSignal.timeout(5000),
      });
      return resp.ok;
    } catch {
      return false;
    }
  }

  public async getDocument<T = Record<string, any>>(
    collection: string,
    docId: string
  ): Promise<T | null> {
    if (!this.isConfigured()) return null;
    const token = await this.getAccessToken();
    if (!token) return null;
    try {
      const resp = await fetch(this.buildDocUrl(collection, docId), {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(5000),
      });
      if (!resp.ok) return null;
      const json: any = await resp.json().catch(() => null);
      if (!json?.fields) return null;
      const out: Record<string, any> = {};
      for (const [k, v] of Object.entries(json.fields)) {
        out[k] = decodeFirestoreValue(v);
      }
      return out as T;
    } catch {
      return null;
    }
  }
}

export const defaultVeieFirestoreAdapter = new VeieFirestoreAdapter();
