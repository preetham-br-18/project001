import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_IMAGE_FILE_SIZE_BYTES,
  isAppStorageUrl,
  validateImageFile,
} from './storageValidation';

describe('Firebase Storage Image Validation Utilities', () => {
  it('accepts valid JPG, JPEG, PNG, and WEBP files within 5 MB', () => {
    const jpg = validateImageFile({ name: 'avatar.jpg', type: 'image/jpeg', size: 120_000 });
    assert.equal(jpg.valid, true);
    assert.equal(jpg.extension, 'jpg');
    assert.equal(jpg.mimeType, 'image/jpeg');

    const jpegUpper = validateImageFile({ name: 'PHOTO.JPEG', type: 'image/jpeg', size: 512 });
    assert.equal(jpegUpper.valid, true);
    assert.equal(jpegUpper.extension, 'jpg');
    assert.equal(jpegUpper.mimeType, 'image/jpeg');

    const png = validateImageFile({ name: 'logo.png', type: 'image/png', size: 256_000 });
    assert.equal(png.valid, true);
    assert.equal(png.extension, 'png');
    assert.equal(png.mimeType, 'image/png');

    const webp = validateImageFile({ name: 'banner.webp', type: 'image/webp', size: 80_000 });
    assert.equal(webp.valid, true);
    assert.equal(webp.extension, 'webp');
    assert.equal(webp.mimeType, 'image/webp');
  });

  it('supports missing MIME type when file extension is a supported image type', () => {
    const fallbackPng = validateImageFile({ name: 'company-mark.png', type: '', size: 4096 });
    assert.equal(fallbackPng.valid, true);
    assert.equal(fallbackPng.extension, 'png');
    assert.equal(fallbackPng.mimeType, 'image/png');
  });

  it('enforces the exact 5 MB size boundary and rejects empty or oversized files', () => {
    const exactLimit = validateImageFile({
      name: 'exact.jpg',
      type: 'image/jpeg',
      size: MAX_IMAGE_FILE_SIZE_BYTES,
    });
    assert.equal(exactLimit.valid, true);

    const overLimit = validateImageFile({
      name: 'huge.jpg',
      type: 'image/jpeg',
      size: MAX_IMAGE_FILE_SIZE_BYTES + 1,
    });
    assert.equal(overLimit.valid, false);
    assert.match(overLimit.error || '', /5 MB/i);

    const emptyFile = validateImageFile({ name: 'empty.png', type: 'image/png', size: 0 });
    assert.equal(emptyFile.valid, false);
    assert.match(emptyFile.error || '', /empty/i);
  });

  it('rejects unsupported MIME types and extensions including SVG, GIF, and PDF', () => {
    const svg = validateImageFile({ name: 'vector.svg', type: 'image/svg+xml', size: 1024 });
    assert.equal(svg.valid, false);

    const gif = validateImageFile({ name: 'anim.gif', type: 'image/gif', size: 2048 });
    assert.equal(gif.valid, false);

    const pdf = validateImageFile({ name: 'resume.pdf', type: 'application/pdf', size: 4096 });
    assert.equal(pdf.valid, false);

    const spoofedExt = validateImageFile({ name: 'evil.png', type: 'text/html', size: 512 });
    assert.equal(spoofedExt.valid, false);
  });

  it('identifies VirIntern Firebase Storage HTTPS URLs and rejects external or non-HTTPS URLs', () => {
    assert.equal(
      isAppStorageUrl(
        'https://firebasestorage.googleapis.com/v0/b/virintern-a327c.firebasestorage.app/o/profile_photos%2Fu1%2Favatar.webp?alt=media'
      ),
      true
    );
    assert.equal(
      isAppStorageUrl(
        'https://firebasestorage.googleapis.com/v0/b/virintern-a327c.appspot.com/o/company_logos%2Fc1%2Flogo.png?alt=media',
        'virintern-a327c.firebasestorage.app'
      ),
      true
    );
    assert.equal(
      isAppStorageUrl(
        'https://storage.googleapis.com/custom-bucket/avatar.jpg',
        'custom-bucket'
      ),
      true
    );
    assert.equal(
      isAppStorageUrl('http://firebasestorage.googleapis.com/v0/b/virintern-a327c.firebasestorage.app/o/a.jpg'),
      false
    );
    assert.equal(isAppStorageUrl('https://lh3.googleusercontent.com/a/photo'), false);
    assert.equal(isAppStorageUrl('data:image/png;base64,iVBORw0KGgo='), false);
    assert.equal(isAppStorageUrl(''), false);
    assert.equal(isAppStorageUrl(null), false);
  });
});
