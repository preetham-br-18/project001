import path from 'path';
import {
  ALLOWED_EXTENSIONS_BY_KIND,
  DISALLOWED_EXECUTABLE_EXTENSIONS,
  STORE_ASSET_LIMITS_BYTES,
  getLowerExtension,
  inferMimeFromExtension,
} from './storeUploadValidation.ts';

export type StoreAssetKind = 'cover' | 'preview' | 'deliverable';
export type StoreStorageProviderId = 'supabase' | 'local';

export interface StoreAssetMeta {
  assetId: string;
  kind: StoreAssetKind;
  originalFileName: string;
  storedFileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256?: string;
  storageProvider?: StoreStorageProviderId;
  storageKey?: string;
  verified?: boolean;
  verifiedAt?: string;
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
  'text/csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
]);

export const MAX_STORE_ASSET_BYTES = STORE_ASSET_LIMITS_BYTES.deliverable; // 25 MB

export function sanitizeUploadFileName(rawName: string): string {
  const base = path.basename(String(rawName || 'file')).trim();
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '');
  return (cleaned || 'digital_file').slice(0, 160);
}

export function isValidAssetId(assetId: string): boolean {
  return typeof assetId === 'string' && /^[a-zA-Z0-9_-]{4,100}$/.test(assetId);
}

export function inspectBufferSecuritySignature(
  buffer: Buffer,
  mimeType: string,
  ext: string
): string | null {
  if (!buffer || buffer.length === 0) {
    return 'Uploaded file payload is empty.';
  }

  // Reject Windows PE / Linux ELF / native binaries regardless of extension
  if (buffer.length >= 2 && buffer[0] === 0x4d && buffer[1] === 0x5a) {
    return 'Executable files (MZ/EXE/DLL) are blocked for security.';
  }
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x7f &&
    buffer[1] === 0x45 &&
    buffer[2] === 0x4c &&
    buffer[3] === 0x46
  ) {
    return 'Executable ELF binaries are blocked for security.';
  }

  const headUtf8 = buffer.subarray(0, Math.min(512, buffer.length)).toString('utf8').trimStart().toLowerCase();
  if (
    headUtf8.startsWith('<svg') ||
    headUtf8.startsWith('<!doctype html') ||
    headUtf8.startsWith('<html') ||
    headUtf8.includes('<script')
  ) {
    return 'Active HTML/SVG/Script payloads are blocked for security.';
  }

  if ((mimeType === 'application/pdf' || ext === '.pdf') && !headUtf8.startsWith('%pdf-')) {
    return 'File does not contain a valid PDF header (%PDF-). Please upload a valid PDF document.';
  }

  return null;
}

export function validateStoreAssetMetadata(params: {
  kind: unknown;
  fileName: unknown;
  mimeType: unknown;
  sizeBytes?: unknown;
}):
  | {
      ok: true;
      kind: StoreAssetKind;
      fileName: string;
      mimeType: string;
      ext: string;
      maxBytes: number;
    }
  | { ok: false; error: string } {
  const kind = String(params.kind || '').trim() as StoreAssetKind;
  if (kind !== 'cover' && kind !== 'preview' && kind !== 'deliverable') {
    return { ok: false, error: 'Asset kind must be cover, preview, or deliverable.' };
  }

  const fileName = sanitizeUploadFileName(String(params.fileName || ''));
  const ext = getLowerExtension(fileName) || path.extname(fileName).toLowerCase();

  if (DISALLOWED_EXECUTABLE_EXTENSIONS.has(ext)) {
    return {
      ok: false,
      error: `Security policy rejects "${ext}" files for ${kind} uploads.`,
    };
  }

  if (ext && !ALLOWED_EXTENSIONS_BY_KIND[kind].includes(ext)) {
    return {
      ok: false,
      error: `Unsupported extension "${ext}" for ${kind}. Allowed: ${ALLOWED_EXTENSIONS_BY_KIND[kind].join(', ')}.`,
    };
  }

  const mimeType = inferMimeFromExtension(ext, String(params.mimeType || ''));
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

  const maxBytes = STORE_ASSET_LIMITS_BYTES[kind];
  if (params.sizeBytes !== undefined) {
    const sizeNum = Number(params.sizeBytes);
    if (!Number.isFinite(sizeNum) || sizeNum <= 0) {
      return { ok: false, error: 'File payload is empty.' };
    }
    if (sizeNum > maxBytes) {
      return {
        ok: false,
        error: `File exceeds maximum allowed size of ${Math.round(maxBytes / (1024 * 1024))} MB for ${kind}.`,
      };
    }
  }

  return { ok: true, kind, fileName, mimeType, ext, maxBytes };
}

export function validateBinaryAssetPayload(params: {
  kind: unknown;
  fileName: unknown;
  mimeType: unknown;
  buffer: Buffer;
}):
  | {
      ok: true;
      kind: StoreAssetKind;
      fileName: string;
      mimeType: string;
      buffer: Buffer;
    }
  | { ok: false; error: string } {
  const metaCheck = validateStoreAssetMetadata({
    kind: params.kind,
    fileName: params.fileName,
    mimeType: params.mimeType,
  });
  if (metaCheck.ok === false) {
    return { ok: false, error: metaCheck.error };
  }

  const buffer = params.buffer;
  if (!buffer || buffer.length === 0) {
    return { ok: false, error: 'Uploaded file payload is empty.' };
  }
  if (buffer.length > metaCheck.maxBytes) {
    return {
      ok: false,
      error: `File exceeds maximum allowed size of ${Math.round(metaCheck.maxBytes / (1024 * 1024))} MB.`,
    };
  }

  const sigError = inspectBufferSecuritySignature(buffer, metaCheck.mimeType, metaCheck.ext);
  if (sigError) {
    return { ok: false, error: sigError };
  }

  return {
    ok: true,
    kind: metaCheck.kind,
    fileName: metaCheck.fileName,
    mimeType: metaCheck.mimeType,
    buffer,
  };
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
  const rawData = String(params.base64Data || '').trim();
  const strippedBase64 = rawData.includes(',')
    ? rawData.slice(rawData.indexOf(',') + 1)
    : rawData;

  if (!strippedBase64) {
    return { ok: false, error: 'File payload is empty.' };
  }

  const buffer = Buffer.from(strippedBase64, 'base64');
  return validateBinaryAssetPayload({
    kind: params.kind,
    fileName: params.fileName,
    mimeType: params.mimeType,
    buffer,
  });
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

export function isAssetReferencedByPurchases(
  assetId: string,
  purchases: Array<{ digitalFileIdSnapshot?: string }>
): boolean {
  if (!assetId) return false;
  return purchases.some((p) => p.digitalFileIdSnapshot === assetId);
}

export function collectAssetIdsFromProduct(product: {
  thumbnailUrl?: string;
  previewFileUrl?: string;
  digitalFileId?: string;
}): string[] {
  const ids = new Set<string>();
  if (product.digitalFileId && isValidAssetId(product.digitalFileId)) {
    ids.add(product.digitalFileId);
  }
  const extractPublicAssetId = (url?: string) => {
    if (!url) return;
    const match = url.match(/\/api\/store\/assets\/public\/([a-zA-Z0-9_-]{4,100})(?:$|\?)/);
    if (match?.[1]) ids.add(match[1]);
  };
  extractPublicAssetId(product.thumbnailUrl);
  extractPublicAssetId(product.previewFileUrl);
  return Array.from(ids);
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
