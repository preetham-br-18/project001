import {
  deleteObject,
  getDownloadURL,
  ref,
  uploadBytesResumable,
} from 'firebase/storage';
import { auth, storage } from '../firebase/firebase';
import { firebaseConfig, isFirebaseConfigured } from '../firebase/config';

import {
  ALLOWED_IMAGE_EXTENSIONS,
  ALLOWED_IMAGE_MIME_TYPES,
  type ImageValidationResult,
  MAX_IMAGE_FILE_SIZE_BYTES,
  isAppStorageUrl as checkAppStorageUrl,
  validateImageFile,
} from '../utils/storageValidation';

export {
  ALLOWED_IMAGE_EXTENSIONS,
  ALLOWED_IMAGE_MIME_TYPES,
  type ImageValidationResult,
  MAX_IMAGE_FILE_SIZE_BYTES,
  validateImageFile,
};

export function isAppStorageUrl(url?: string | null): boolean {
  return checkAppStorageUrl(url, firebaseConfig.storageBucket);
}

function formatStorageError(err: any): string {
  const code = err?.code || '';
  if (code === 'storage/unauthorized') {
    return 'Permission denied while uploading to Firebase Storage. Verify Storage security rules are deployed and you are signed in.';
  }
  if (code === 'storage/canceled') {
    return 'Upload was cancelled.';
  }
  if (code === 'storage/retry-limit-exceeded') {
    return 'Upload timed out due to poor connectivity. Please check your internet connection and retry.';
  }
  if (code === 'storage/quota-exceeded') {
    return 'Firebase Storage quota reached. Please contact an administrator.';
  }
  return err?.message || 'Unable to upload image to Firebase Storage.';
}

async function uploadBlobToPath(
  objectPath: string,
  blob: Blob,
  contentType: string,
  onProgress?: (pct: number) => void
): Promise<string> {
  if (!isFirebaseConfigured || !storage) {
    throw new Error('Firebase Storage is not configured in this environment.');
  }
  if (!auth?.currentUser) {
    throw new Error('You must be signed in to upload a photo.');
  }
  if (blob.size > MAX_IMAGE_FILE_SIZE_BYTES) {
    throw new Error('Processed image exceeds the 5 MB limit.');
  }

  const storageRef = ref(storage, objectPath);
  const uploadTask = uploadBytesResumable(storageRef, blob, {
    contentType,
    cacheControl: 'public,max-age=31536000',
  });

  return new Promise<string>((resolve, reject) => {
    uploadTask.on(
      'state_changed',
      (snapshot) => {
        if (snapshot.totalBytes > 0 && onProgress) {
          const pct = Math.min(
            99,
            Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100)
          );
          onProgress(pct);
        }
      },
      (err) => {
        reject(new Error(formatStorageError(err)));
      },
      async () => {
        try {
          const downloadUrl = await getDownloadURL(uploadTask.snapshot.ref);
          onProgress?.(100);
          resolve(downloadUrl);
        } catch (err) {
          reject(new Error(formatStorageError(err)));
        }
      }
    );
  });
}

export async function uploadProfilePhoto(
  userId: string,
  blob: Blob,
  extension: 'jpg' | 'jpeg' | 'png' | 'webp' = 'webp',
  onProgress?: (pct: number) => void
): Promise<string> {
  if (!userId || !userId.trim()) {
    throw new Error('Valid user ID is required.');
  }
  const safeExt = extension === 'png' ? 'png' : extension === 'webp' ? 'webp' : 'jpg';
  const contentType =
    safeExt === 'png' ? 'image/png' : safeExt === 'webp' ? 'image/webp' : 'image/jpeg';
  const path = `profile_photos/${userId}/avatar_${Date.now()}.${safeExt}`;
  return uploadBlobToPath(path, blob, contentType, onProgress);
}

export async function uploadCompanyLogo(
  companyId: string,
  blob: Blob,
  extension: 'jpg' | 'jpeg' | 'png' | 'webp' = 'webp',
  onProgress?: (pct: number) => void
): Promise<string> {
  if (!companyId || !companyId.trim()) {
    throw new Error('Valid company ID is required.');
  }
  const safeExt = extension === 'png' ? 'png' : extension === 'webp' ? 'webp' : 'jpg';
  const contentType =
    safeExt === 'png' ? 'image/png' : safeExt === 'webp' ? 'image/webp' : 'image/jpeg';
  const path = `company_logos/${companyId}/logo_${Date.now()}.${safeExt}`;
  return uploadBlobToPath(path, blob, contentType, onProgress);
}

export async function deleteStorageObjectByUrl(url?: string | null): Promise<void> {
  if (!storage || !isAppStorageUrl(url)) return;
  try {
    const targetRef = ref(storage, url!);
    await deleteObject(targetRef);
  } catch (err: any) {
    if (err?.code !== 'storage/object-not-found') {
      console.warn('[STORAGE] Non-fatal cleanup note:', err?.code || err?.message);
    }
  }
}
