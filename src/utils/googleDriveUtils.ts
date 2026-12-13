export interface ParsedGoogleDriveUrl {
  ok: true;
  fileId: string;
  isFolder: boolean;
  normalizedUrl: string;
  accessUrl: string;
  previewUrl: string;
}

export interface InvalidGoogleDriveUrl {
  ok: false;
  error: string;
}

const ALLOWED_DRIVE_HOSTS = new Set(['drive.google.com', 'docs.google.com']);

const DRIVE_ID_PATTERN = /^[a-zA-Z0-9_-]{10,128}$/;

export function isValidGoogleDriveFileId(fileId?: string | null): boolean {
  return typeof fileId === 'string' && DRIVE_ID_PATTERN.test(fileId.trim());
}

export function extractGoogleDriveFileId(rawUrl?: string | null): {
  fileId: string | null;
  isFolder: boolean;
} {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return { fileId: null, isFolder: false };

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { fileId: null, isFolder: false };
  }

  if (parsed.protocol !== 'https:' || !ALLOWED_DRIVE_HOSTS.has(parsed.hostname.toLowerCase())) {
    return { fileId: null, isFolder: false };
  }

  const pathname = parsed.pathname;

  // https://drive.google.com/drive/folders/<FOLDER_ID> or /drive/u/0/folders/<FOLDER_ID>
  const folderMatch = pathname.match(/\/folders\/([a-zA-Z0-9_-]{10,128})/);
  if (folderMatch?.[1] && isValidGoogleDriveFileId(folderMatch[1])) {
    return { fileId: folderMatch[1], isFolder: true };
  }

  // https://drive.google.com/file/d/<FILE_ID>/view
  // https://docs.google.com/document|spreadsheets|presentation/d/<FILE_ID>/edit
  const dMatch = pathname.match(/\/d\/([a-zA-Z0-9_-]{10,128})/);
  if (dMatch?.[1] && isValidGoogleDriveFileId(dMatch[1])) {
    return { fileId: dMatch[1], isFolder: false };
  }

  // https://drive.google.com/open?id=<FILE_ID> or /uc?id=<FILE_ID>&export=download
  const idParam = parsed.searchParams.get('id');
  if (idParam && isValidGoogleDriveFileId(idParam)) {
    return { fileId: idParam.trim(), isFolder: false };
  }

  return { fileId: null, isFolder: false };
}

export function buildGoogleDriveAccessUrl(
  fileId: string,
  options?: { isFolder?: boolean; originalUrl?: string }
): string {
  const cleanId = String(fileId || '').trim();
  if (!isValidGoogleDriveFileId(cleanId)) return '';
  if (options?.isFolder) {
    return `https://drive.google.com/drive/folders/${encodeURIComponent(cleanId)}`;
  }
  const orig = String(options?.originalUrl || '').trim();
  if (orig.startsWith('https://docs.google.com/')) {
    return orig.split('#')[0];
  }
  return `https://drive.google.com/file/d/${encodeURIComponent(cleanId)}/view`;
}

export function buildGoogleDrivePreviewUrl(
  fileId: string,
  options?: { isFolder?: boolean; originalUrl?: string }
): string {
  const cleanId = String(fileId || '').trim();
  if (!isValidGoogleDriveFileId(cleanId)) return '';
  if (options?.isFolder) {
    return `https://drive.google.com/drive/folders/${encodeURIComponent(cleanId)}`;
  }
  return `https://drive.google.com/file/d/${encodeURIComponent(cleanId)}/preview`;
}

export function parseGoogleDriveProductUrl(
  rawUrl?: string | null
): ParsedGoogleDriveUrl | InvalidGoogleDriveUrl {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return { ok: false, error: 'Google Drive Product URL is required.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      error: 'Enter a valid Google Drive URL (e.g., https://drive.google.com/file/d/.../view).',
    };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Google Drive URL must start with https://.' };
  }

  if (!ALLOWED_DRIVE_HOSTS.has(parsed.hostname.toLowerCase())) {
    return {
      ok: false,
      error: 'URL must be from drive.google.com or docs.google.com.',
    };
  }

  const { fileId, isFolder } = extractGoogleDriveFileId(trimmed);
  if (!fileId) {
    return {
      ok: false,
      error:
        'Could not extract a valid Google Drive File ID from this URL. Paste a Google Drive sharing link containing /file/d/<ID> or ?id=<ID>.',
    };
  }

  const accessUrl = buildGoogleDriveAccessUrl(fileId, { isFolder, originalUrl: trimmed });
  const previewUrl = buildGoogleDrivePreviewUrl(fileId, { isFolder, originalUrl: trimmed });
  const canonicalUrl = `https://${parsed.hostname.toLowerCase()}${parsed.pathname}${parsed.search}`;

  return {
    ok: true,
    fileId,
    isFolder,
    normalizedUrl: canonicalUrl,
    accessUrl,
    previewUrl,
  };
}

export function sanitizeProductSlug(raw?: string | null, fallbackName?: string | null): string {
  const source = String(raw || '').trim() || String(fallbackName || '').trim();
  if (!source) return '';
  return source
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 128);
}

export function isValidCustomerEmail(email?: string | null): boolean {
  const clean = String(email || '').trim().toLowerCase();
  if (!clean || clean.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean);
}
