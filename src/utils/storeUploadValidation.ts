import type { StoreAssetKind } from './storeAssetSecurity.ts';

export const STORE_ASSET_LIMITS_BYTES: Record<StoreAssetKind, number> = {
  cover: 5 * 1024 * 1024, // 5 MB
  preview: 10 * 1024 * 1024, // 10 MB
  deliverable: 25 * 1024 * 1024, // 25 MB
};

export const ALLOWED_EXTENSIONS_BY_KIND: Record<StoreAssetKind, string[]> = {
  cover: ['.png', '.jpg', '.jpeg', '.webp'],
  preview: ['.pdf', '.txt', '.md', '.png', '.jpg', '.jpeg', '.webp'],
  deliverable: [
    '.pdf',
    '.epub',
    '.zip',
    '.docx',
    '.pptx',
    '.xlsx',
    '.csv',
    '.md',
    '.txt',
    '.png',
    '.jpg',
    '.jpeg',
    '.webp',
  ],
};

export const DISALLOWED_EXECUTABLE_EXTENSIONS = new Set([
  '.svg',
  '.html',
  '.htm',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.jsx',
  '.tsx',
  '.exe',
  '.bat',
  '.cmd',
  '.sh',
  '.ps1',
  '.php',
  '.py',
  '.rb',
  '.jar',
  '.dll',
  '.so',
  '.msi',
  '.dmg',
]);

export function getLowerExtension(fileName: string): string {
  const clean = String(fileName || '').trim();
  const lastDot = clean.lastIndexOf('.');
  if (lastDot <= 0 || lastDot === clean.length - 1) return '';
  return clean.slice(lastDot).toLowerCase();
}

export function inferMimeFromExtension(ext: string, fallbackMime = ''): string {
  const normalized = fallbackMime.split(';')[0].trim().toLowerCase();
  if (normalized && normalized !== 'application/octet-stream') {
    return normalized;
  }
  switch (ext.toLowerCase()) {
    case '.pdf':
      return 'application/pdf';
    case '.epub':
      return 'application/epub+zip';
    case '.zip':
      return 'application/zip';
    case '.docx':
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    case '.pptx':
      return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    case '.xlsx':
      return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    case '.csv':
      return 'text/csv';
    case '.md':
      return 'text/markdown';
    case '.txt':
      return 'text/plain';
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.webp':
      return 'image/webp';
    default:
      return normalized;
  }
}

export function formatFileSizeBytes(bytes?: number | null): string {
  const safe = Number(bytes);
  if (!Number.isFinite(safe) || safe <= 0) return '0 B';
  if (safe < 1024) return `${safe} B`;
  if (safe < 1024 * 1024) return `${(safe / 1024).toFixed(1)} KB`;
  return `${(safe / (1024 * 1024)).toFixed(2)} MB`;
}

export function validateClientStoreFile(
  file: { name: string; size: number; type: string } | null | undefined,
  kind: StoreAssetKind
): { ok: true; fileName: string; mimeType: string; sizeBytes: number } | { ok: false; error: string } {
  if (!file) {
    return { ok: false, error: 'Please select a file before uploading.' };
  }
  const fileName = String(file.name || '').trim();
  if (!fileName) {
    return { ok: false, error: 'Selected file is missing a valid filename.' };
  }

  const ext = getLowerExtension(fileName);
  if (DISALLOWED_EXECUTABLE_EXTENSIONS.has(ext)) {
    return {
      ok: false,
      error: `Security policy blocks "${ext}" files. Allowed formats: ${ALLOWED_EXTENSIONS_BY_KIND[kind].join(', ')}.`,
    };
  }

  if (ext && !ALLOWED_EXTENSIONS_BY_KIND[kind].includes(ext)) {
    return {
      ok: false,
      error: `Unsupported extension "${ext}" for ${kind}. Allowed: ${ALLOWED_EXTENSIONS_BY_KIND[kind].join(', ')}.`,
    };
  }

  if (!Number.isFinite(file.size) || file.size <= 0) {
    return { ok: false, error: 'Selected file is empty (0 bytes).' };
  }

  const maxBytes = STORE_ASSET_LIMITS_BYTES[kind];
  if (file.size > maxBytes) {
    return {
      ok: false,
      error: `File size (${formatFileSizeBytes(file.size)}) exceeds the ${formatFileSizeBytes(maxBytes)} limit for ${kind}.`,
    };
  }

  const mimeType = inferMimeFromExtension(ext, file.type);
  if (!mimeType) {
    return {
      ok: false,
      error: `Could not verify file type for "${fileName}". Allowed formats: ${ALLOWED_EXTENSIONS_BY_KIND[kind].join(', ')}.`,
    };
  }

  if (kind === 'cover' && !mimeType.startsWith('image/')) {
    return { ok: false, error: 'Thumbnail / cover must be a PNG, JPG, or WEBP image.' };
  }

  if (mimeType === 'image/svg+xml' || mimeType === 'text/html' || mimeType === 'application/javascript') {
    return { ok: false, error: `Security policy rejects active web content (${mimeType}).` };
  }

  return {
    ok: true,
    fileName,
    mimeType,
    sizeBytes: file.size,
  };
}
