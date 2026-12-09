import path from 'path';

export type StoreAssetKind = 'cover' | 'preview' | 'deliverable';

export interface StoreAssetMeta {
  assetId: string;
  kind: StoreAssetKind;
  originalFileName: string;
  storedFileName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedByUid: string;
  productId?: string;
  createdAt: string;
}

const COVER_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
]);

const PREVIEW_MIME_TYPES = new Set([
  'application/pdf',
  'text/plain',
  'text/markdown',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
]);

const DELIVERABLE_MIME_TYPES = new Set([
  'application/pdf',
  'application/epub+zip',
  'application/zip',
  'application/x-zip-compressed',
  'application/octet-stream',
  'text/plain',
  'text/markdown',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
]);

export const MAX_STORE_ASSET_BYTES = 15 * 1024 * 1024; // 15 MB

export function sanitizeUploadFileName(rawName: string): string {
  const base = path.basename(String(rawName || 'file')).trim();
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '');
  return (cleaned || 'digital_file').slice(0, 160);
}

export function isValidAssetId(assetId: string): boolean {
  return typeof assetId === 'string' && /^[a-zA-Z0-9_-]{4,100}$/.test(assetId);
}

export function validateStoreAssetUpload(params: {
  kind: unknown;
  fileName: unknown;
  mimeType: unknown;
  base64Data: unknown;
}):
  | {
      ok: true;
      kind: StoreAssetKind;
      fileName: string;
      mimeType: string;
      buffer: Buffer;
    }
  | { ok: false; error: string } {
  const kind = String(params.kind || '').trim() as StoreAssetKind;
  if (kind !== 'cover' && kind !== 'preview' && kind !== 'deliverable') {
    return { ok: false, error: 'Asset kind must be cover, preview, or deliverable.' };
  }

  const fileName = sanitizeUploadFileName(String(params.fileName || ''));
  const rawMime = String(params.mimeType || '').split(';')[0].trim().toLowerCase();

  // Normalize common extension fallbacks when browser sends empty or generic mime for markdown/epub
  const ext = path.extname(fileName).toLowerCase();
  let mimeType = rawMime;
  if (!mimeType || mimeType === 'application/octet-stream') {
    if (ext === '.pdf') mimeType = 'application/pdf';
    else if (ext === '.md') mimeType = 'text/markdown';
    else if (ext === '.txt') mimeType = 'text/plain';
    else if (ext === '.epub') mimeType = 'application/epub+zip';
    else if (ext === '.zip') mimeType = 'application/zip';
    else if (ext === '.png') mimeType = 'image/png';
    else if (ext === '.jpg' || ext === '.jpeg') mimeType = 'image/jpeg';
    else if (ext === '.webp') mimeType = 'image/webp';
  }

  const allowedSet =
    kind === 'cover'
      ? COVER_MIME_TYPES
      : kind === 'preview'
      ? PREVIEW_MIME_TYPES
      : DELIVERABLE_MIME_TYPES;

  if (!mimeType || !allowedSet.has(mimeType)) {
    return {
      ok: false,
      error: `Unsupported file type (${mimeType || 'unknown'}) for ${kind} upload.`,
    };
  }

  const rawData = String(params.base64Data || '').trim();
  const strippedBase64 = rawData.includes(',')
    ? rawData.slice(rawData.indexOf(',') + 1)
    : rawData;

  if (!strippedBase64) {
    return { ok: false, error: 'File payload is empty.' };
  }

  const buffer = Buffer.from(strippedBase64, 'base64');
  if (!buffer || buffer.length === 0) {
    return { ok: false, error: 'Decoded file payload is empty.' };
  }
  if (buffer.length > MAX_STORE_ASSET_BYTES) {
    return {
      ok: false,
      error: `File exceeds maximum allowed size of ${Math.round(
        MAX_STORE_ASSET_BYTES / (1024 * 1024)
      )} MB.`,
    };
  }

  return { ok: true, kind, fileName, mimeType, buffer };
}

export function resolveContainedAssetPath(baseDir: string, storedFileName: string): string | null {
  const safeBase = path.basename(String(storedFileName || ''));
  if (!safeBase || safeBase === '.' || safeBase === '..') return null;
  const resolvedRoot = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedRoot, safeBase);
  if (!resolvedTarget.startsWith(resolvedRoot + path.sep)) {
    return null;
  }
  return resolvedTarget;
}

export function canUserAccessPurchaseDeliverable(
  purchase: {
    userId: string;
    status: string;
    accessStatus: string;
  } | null | undefined,
  callerUid: string | null | undefined,
  isAdmin: boolean
): { allowed: boolean; reason?: string } {
  if (!purchase) {
    return { allowed: false, reason: 'Purchase record not found.' };
  }
  if (isAdmin) {
    return { allowed: true };
  }
  if (!callerUid || purchase.userId !== callerUid) {
    return { allowed: false, reason: 'You are not authorized to access this purchase.' };
  }
  if (purchase.accessStatus === 'revoked') {
    return { allowed: false, reason: 'Access to this digital product has been revoked.' };
  }
  if (purchase.status !== 'successful' || purchase.accessStatus !== 'granted') {
    return {
      allowed: false,
      reason: 'Payment must be verified before accessing or downloading this product.',
    };
  }
  return { allowed: true };
}
