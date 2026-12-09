export const MAX_IMAGE_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);

export const ALLOWED_IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp']);

export interface ImageValidationResult {
  valid: boolean;
  error?: string;
  extension?: 'jpg' | 'jpeg' | 'png' | 'webp';
  mimeType?: string;
}

export function validateImageFile(file: {
  name?: string;
  type?: string;
  size?: number;
}): ImageValidationResult {
  if (!file) {
    return { valid: false, error: 'Please select an image file.' };
  }

  const fileName = (file.name || '').trim();
  const dotIdx = fileName.lastIndexOf('.');
  const ext = dotIdx >= 0 ? fileName.slice(dotIdx + 1).toLowerCase() : '';
  const mime = (file.type || '').toLowerCase().trim();

  const hasValidMime = mime ? ALLOWED_IMAGE_MIME_TYPES.has(mime) : false;
  const hasValidExt = ext ? ALLOWED_IMAGE_EXTENSIONS.has(ext) : false;

  if (!hasValidMime && !hasValidExt) {
    return {
      valid: false,
      error: 'Unsupported file type. Please choose a JPG, JPEG, PNG, or WEBP image.',
    };
  }

  if (mime && !hasValidMime) {
    return {
      valid: false,
      error: 'Unsupported image format. Only JPG, PNG, and WEBP images are allowed.',
    };
  }

  const size = typeof file.size === 'number' ? file.size : 0;
  if (size <= 0) {
    return { valid: false, error: 'Selected image file appears to be empty.' };
  }
  if (size > MAX_IMAGE_FILE_SIZE_BYTES) {
    return {
      valid: false,
      error: 'Image exceeds the 5 MB limit. Please pick a smaller image.',
    };
  }

  const normalizedExt =
    ext === 'png' || mime === 'image/png'
      ? 'png'
      : ext === 'webp' || mime === 'image/webp'
      ? 'webp'
      : 'jpg';

  const normalizedMime =
    normalizedExt === 'png'
      ? 'image/png'
      : normalizedExt === 'webp'
      ? 'image/webp'
      : 'image/jpeg';

  return {
    valid: true,
    extension: normalizedExt,
    mimeType: normalizedMime,
  };
}

export function isAppStorageUrl(url?: string | null, configuredBucket?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed.startsWith('https://')) return false;
  const bucket = (configuredBucket || '').trim();
  return Boolean(
    (bucket && trimmed.includes(bucket)) ||
      trimmed.includes('virintern-a327c.firebasestorage.app') ||
      trimmed.includes('virintern-a327c.appspot.com')
  );
}
