export interface UrlValidationResult {
  valid: boolean;
  normalizedUrl?: string;
  isDataUri?: boolean;
  reason?: string;
}

const PRIVATE_OR_LOCAL_HOST_PATTERN =
  /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+|169\.254\.\d+\.\d+)$/i;

export function normalizeAndValidateExternalUrl(raw?: string): UrlValidationResult {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    return { valid: false, reason: 'URL is empty.' };
  }
  if (trimmed.length > 2048) {
    return { valid: false, reason: 'URL exceeds maximum length of 2048 characters.' };
  }
  if (/^\s*(javascript|data|vbscript|file|blob):/i.test(trimmed)) {
    return { valid: false, reason: 'Unsafe URL protocol is not allowed.' };
  }

  let candidate = trimmed;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { valid: false, reason: 'Only http:// and https:// URLs are supported.' };
    }
    if (parsed.username || parsed.password) {
      return { valid: false, reason: 'URLs must not contain embedded credentials.' };
    }
    const hostname = parsed.hostname.toLowerCase();
    if (!hostname || !hostname.includes('.') || PRIVATE_OR_LOCAL_HOST_PATTERN.test(hostname)) {
      return { valid: false, reason: 'Please enter a valid public website URL.' };
    }
    return { valid: true, normalizedUrl: parsed.toString() };
  } catch {
    return { valid: false, reason: 'Invalid URL format.' };
  }
}

export function getSafeExternalHref(raw?: string): string | undefined {
  if (!raw || !String(raw).trim()) return undefined;
  const check = normalizeAndValidateExternalUrl(raw);
  return check.valid ? check.normalizedUrl : undefined;
}

export function normalizeResumeInput(raw?: string): UrlValidationResult {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    return { valid: false, reason: 'Resume link is empty.' };
  }
  // Allow controlled PDF data URIs up to 450KB alongside public HTTPS links
  if (trimmed.startsWith('data:application/pdf;base64,')) {
    if (trimmed.length > 480000) {
      return { valid: false, reason: 'Uploaded PDF resume exceeds the 350 KB size limit. Please provide a Google Drive / PDF link instead.' };
    }
    return { valid: true, normalizedUrl: trimmed, isDataUri: true };
  }
  return normalizeAndValidateExternalUrl(trimmed);
}

export function buildDeterministicApplicationId(opportunityId: string, studentId: string): string {
  const cleanOpp = String(opportunityId || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60);
  const cleanUid = String(studentId || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60);
  return `app_${cleanOpp}_${cleanUid}`.slice(0, 128);
}

export function buildDeterministicShortlistId(
  companyId: string,
  studentId: string,
  opportunityId?: string
): string {
  const cleanComp = String(companyId || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 44);
  const cleanStu = String(studentId || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 44);
  const cleanOpp = String(opportunityId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40);
  if (!cleanOpp) {
    return `shortlist_${cleanComp}_${cleanStu}`.slice(0, 128);
  }
  const base = `shortlist_${cleanComp.slice(0, 34)}_${cleanStu.slice(0, 34)}_${cleanOpp}`;
  return base.slice(0, 128);
}

export function buildDeterministicNotificationId(userId: string, eventKey?: string): string {
  const cleanUid = String(userId || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40);
  if (!eventKey || !String(eventKey).trim()) {
    return `notif_${cleanUid}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`.slice(0, 128);
  }
  const cleanKey = String(eventKey).trim().replace(/[^a-zA-Z0-9_:-]/g, '_');
  if (cleanKey.length <= 74) {
    return `notif_${cleanUid}_${cleanKey.replace(/:/g, '_')}`.slice(0, 128);
  }
  // Stable deterministic FNV-1a hex suffix when key is long
  let hash = 2166136261;
  for (let i = 0; i < cleanKey.length; i++) {
    hash ^= cleanKey.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const suffix = (hash >>> 0).toString(16).padStart(8, '0');
  return `notif_${cleanUid}_${cleanKey.replace(/:/g, '_').slice(0, 62)}_${suffix}`.slice(0, 128);
}

export function stripPrivateShortlistFields<T extends Record<string, any>>(record: T): Omit<T, 'privateNotes' | 'studentEmail'> {
  if (!record || typeof record !== 'object') return record as any;
  const { privateNotes: _pn, studentEmail: _se, ...studentSafe } = record;
  return studentSafe;
}

export function isOpportunityDeadlineExpired(deadline?: string): boolean {
  if (!deadline) return false;
  const parsed = Date.parse(`${deadline}T23:59:59Z`);
  if (Number.isNaN(parsed)) return false;
  return parsed < Date.now();
}
