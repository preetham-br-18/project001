import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  Camera,
  Check,
  Image as ImageIcon,
  RotateCcw,
  Trash2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  deleteStorageObjectByUrl,
  uploadCompanyLogo,
  uploadProfilePhoto,
  validateImageFile,
} from '../services/storageService';
import { UserAvatar } from './UserAvatar';
import { useToast } from './ToastProvider';

export interface ProfilePhotoModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentPhotoUrl?: string | null;
  displayName?: string;
  targetId: string;
  mode?: 'profile' | 'company_logo';
  onSaved: (newUrl: string) => Promise<void>;
}

const CROP_VIEW_SIZE = 256;
const EXPORT_SIZE = 512;

export const ProfilePhotoModal: React.FC<ProfilePhotoModalProps> = ({
  isOpen,
  onClose,
  currentPhotoUrl,
  displayName = 'User',
  targetId,
  mode = 'profile',
  onSaved,
}) => {
  const { showToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const loadedImageRef = useRef<HTMLImageElement | null>(null);

  const [selectedExt, setSelectedExt] = useState<'jpg' | 'jpeg' | 'png' | 'webp'>('webp');
  const [previewSrc, setPreviewSrc] = useState<string | null>(null);
  const [imageReady, setImageReady] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragStartRef = useRef<{ x: number; y: number; origX: number; origY: number } | null>(null);

  const [dragOver, setDragOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');

  const resetEditor = useCallback(() => {
    setPreviewSrc((prev) => {
      if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
      return null;
    });
    loadedImageRef.current = null;
    setImageReady(false);
    setZoom(1);
    setOffset({ x: 0, y: 0 });
    setProgress(0);
    setError('');
  }, []);

  useEffect(() => {
    if (!isOpen) {
      resetEditor();
    }
  }, [isOpen, resetEditor]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !uploading && !removing) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose, uploading, removing]);

  const drawCropCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    const img = loadedImageRef.current;
    if (!canvas || !img) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = CROP_VIEW_SIZE * dpr;
    canvas.height = CROP_VIEW_SIZE * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.clearRect(0, 0, CROP_VIEW_SIZE, CROP_VIEW_SIZE);
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, CROP_VIEW_SIZE, CROP_VIEW_SIZE);

    const baseScale = Math.max(CROP_VIEW_SIZE / img.naturalWidth, CROP_VIEW_SIZE / img.naturalHeight);
    const drawW = img.naturalWidth * baseScale * zoom;
    const drawH = img.naturalHeight * baseScale * zoom;

    const maxPanX = Math.max(0, (drawW - CROP_VIEW_SIZE) / 2);
    const maxPanY = Math.max(0, (drawH - CROP_VIEW_SIZE) / 2);
    const clampedX = Math.max(-maxPanX, Math.min(maxPanX, offset.x));
    const clampedY = Math.max(-maxPanY, Math.min(maxPanY, offset.y));

    const dx = (CROP_VIEW_SIZE - drawW) / 2 + clampedX;
    const dy = (CROP_VIEW_SIZE - drawH) / 2 + clampedY;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, dx, dy, drawW, drawH);

    // Subtle overlay mask showing active circular or rounded crop
    ctx.save();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.42)';
    ctx.beginPath();
    ctx.rect(0, 0, CROP_VIEW_SIZE, CROP_VIEW_SIZE);
    if (mode === 'profile') {
      ctx.arc(CROP_VIEW_SIZE / 2, CROP_VIEW_SIZE / 2, CROP_VIEW_SIZE / 2 - 4, 0, Math.PI * 2, true);
    } else {
      const pad = 6;
      const r = 24;
      const w = CROP_VIEW_SIZE - pad * 2;
      ctx.moveTo(pad + r, pad);
      ctx.lineTo(pad + w - r, pad);
      ctx.quadraticCurveTo(pad + w, pad, pad + w, pad + r);
      ctx.lineTo(pad + w, pad + w - r);
      ctx.quadraticCurveTo(pad + w, pad + w, pad + w - r, pad + w);
      ctx.lineTo(pad + r, pad + w);
      ctx.quadraticCurveTo(pad, pad + w, pad, pad + w - r);
      ctx.lineTo(pad, pad + r);
      ctx.quadraticCurveTo(pad, pad, pad + r, pad);
      ctx.closePath();
    }
    ctx.fill('evenodd');

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.lineWidth = 2;
    if (mode === 'profile') {
      ctx.beginPath();
      ctx.arc(CROP_VIEW_SIZE / 2, CROP_VIEW_SIZE / 2, CROP_VIEW_SIZE / 2 - 4, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }, [zoom, offset, mode]);

  useEffect(() => {
    if (imageReady) {
      drawCropCanvas();
    }
  }, [imageReady, drawCropCanvas]);

  const handleFile = (file: File | undefined | null) => {
    if (!file) return;
    setError('');
    const check = validateImageFile(file);
    if (!check.valid) {
      setError(check.error || 'Invalid image file.');
      return;
    }
    setSelectedExt(check.extension || 'webp');
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      loadedImageRef.current = img;
      setPreviewSrc((prev) => {
        if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
        return objectUrl;
      });
      setZoom(1);
      setOffset({ x: 0, y: 0 });
      setImageReady(true);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      setError('Could not decode this image. Please choose another JPG, PNG, or WEBP file.');
    };
    img.src = objectUrl;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!imageReady || uploading) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      origX: offset.x,
      origY: offset.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragging || !dragStartRef.current || !loadedImageRef.current) return;
    const img = loadedImageRef.current;
    const baseScale = Math.max(CROP_VIEW_SIZE / img.naturalWidth, CROP_VIEW_SIZE / img.naturalHeight);
    const drawW = img.naturalWidth * baseScale * zoom;
    const drawH = img.naturalHeight * baseScale * zoom;
    const maxPanX = Math.max(0, (drawW - CROP_VIEW_SIZE) / 2);
    const maxPanY = Math.max(0, (drawH - CROP_VIEW_SIZE) / 2);

    const nextX = dragStartRef.current.origX + (e.clientX - dragStartRef.current.x);
    const nextY = dragStartRef.current.origY + (e.clientY - dragStartRef.current.y);
    setOffset({
      x: Math.max(-maxPanX, Math.min(maxPanX, nextX)),
      y: Math.max(-maxPanY, Math.min(maxPanY, nextY)),
    });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragging) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {}
    }
    setDragging(false);
    dragStartRef.current = null;
  };

  const exportCroppedBlob = async (): Promise<{ blob: Blob; ext: 'png' | 'webp' | 'jpg' }> => {
    const img = loadedImageRef.current;
    if (!img) throw new Error('No image loaded.');

    const offscreen = document.createElement('canvas');
    offscreen.width = EXPORT_SIZE;
    offscreen.height = EXPORT_SIZE;
    const ctx = offscreen.getContext('2d');
    if (!ctx) throw new Error('Canvas context unavailable.');

    const scaleRatio = EXPORT_SIZE / CROP_VIEW_SIZE;
    const baseScale = Math.max(EXPORT_SIZE / img.naturalWidth, EXPORT_SIZE / img.naturalHeight);
    const drawW = img.naturalWidth * baseScale * zoom;
    const drawH = img.naturalHeight * baseScale * zoom;

    const maxPanX = Math.max(0, (drawW - EXPORT_SIZE) / 2);
    const maxPanY = Math.max(0, (drawH - EXPORT_SIZE) / 2);
    const clampedX = Math.max(-maxPanX, Math.min(maxPanX, offset.x * scaleRatio));
    const clampedY = Math.max(-maxPanY, Math.min(maxPanY, offset.y * scaleRatio));

    const dx = (EXPORT_SIZE - drawW) / 2 + clampedX;
    const dy = (EXPORT_SIZE - drawH) / 2 + clampedY;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (selectedExt !== 'png') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, EXPORT_SIZE, EXPORT_SIZE);
    }
    ctx.drawImage(img, dx, dy, drawW, drawH);

    const targetMime =
      selectedExt === 'png' ? 'image/png' : selectedExt === 'webp' ? 'image/webp' : 'image/jpeg';
    const quality = selectedExt === 'png' ? undefined : 0.9;

    const blob = await new Promise<Blob>((resolve, reject) => {
      offscreen.toBlob(
        (b) => {
          if (b) resolve(b);
          else reject(new Error('Unable to export cropped image.'));
        },
        targetMime,
        quality
      );
    });

    const outExt: 'png' | 'webp' | 'jpg' =
      blob.type === 'image/png' ? 'png' : blob.type === 'image/webp' ? 'webp' : 'jpg';
    return { blob, ext: outExt };
  };

  const handleUploadSave = async () => {
    if (!imageReady || uploading) return;
    setError('');
    setUploading(true);
    setProgress(5);
    const previousUrl = currentPhotoUrl;
    try {
      const { blob, ext } = await exportCroppedBlob();
      const uploadedUrl =
        mode === 'company_logo'
          ? await uploadCompanyLogo(targetId, blob, ext, setProgress)
          : await uploadProfilePhoto(targetId, blob, ext, setProgress);

      await onSaved(uploadedUrl);
      if (previousUrl && previousUrl !== uploadedUrl) {
        void deleteStorageObjectByUrl(previousUrl);
      }
      showToast({
        variant: 'success',
        title: mode === 'company_logo' ? 'Company logo updated' : 'Profile photo updated',
        message: 'Your new image is now synced across your VirIntern account.',
      });
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Unable to upload image. Please try again.');
    } finally {
      setUploading(false);
    }
  };

  const handleRemovePhoto = async () => {
    if (!currentPhotoUrl || removing || uploading) return;
    setError('');
    setRemoving(true);
    try {
      const oldUrl = currentPhotoUrl;
      await onSaved('');
      void deleteStorageObjectByUrl(oldUrl);
      showToast({
        variant: 'info',
        title: mode === 'company_logo' ? 'Company logo removed' : 'Profile photo removed',
        message: 'Default monogram avatar restored.',
      });
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Unable to remove current photo.');
    } finally {
      setRemoving(false);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-[60] bg-slate-950/55 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={mode === 'company_logo' ? 'Upload company logo' : 'Update profile photo'}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md overflow-hidden"
          >
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/70">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-blue-50 border border-blue-200 text-[#0A66C2] flex items-center justify-center">
                  <Camera className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    {mode === 'company_logo' ? 'Company Brand Logo' : 'Update Profile Photo'}
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    JPG, PNG, or WEBP up to 5 MB
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={uploading || removing}
                onClick={onClose}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 cursor-pointer disabled:opacity-40"
                aria-label="Close photo editor"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-5">
              {error && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 flex items-start gap-2 text-xs text-red-700">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <input
                ref={fileInputRef}
                type="file"
                accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => {
                  handleFile(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />

              {!imageReady ? (
                <div className="space-y-4">
                  <div className="flex items-center gap-4 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                    <UserAvatar
                      name={displayName}
                      photoURL={currentPhotoUrl}
                      size="lg"
                      shape={mode === 'company_logo' ? 'rounded' : 'circle'}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-slate-900 truncate">{displayName}</p>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {currentPhotoUrl
                          ? 'Active photo stored in your account'
                          : 'Currently displaying initials monogram'}
                      </p>
                    </div>
                  </div>

                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragOver(true);
                    }}
                    onDragLeave={() => setDragOver(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragOver(false);
                      handleFile(e.dataTransfer.files?.[0]);
                    }}
                    onClick={() => fileInputRef.current?.click()}
                    className={`rounded-2xl border-2 border-dashed p-7 text-center space-y-2.5 cursor-pointer transition-colors ${
                      dragOver
                        ? 'border-[#0A66C2] bg-blue-50/50'
                        : 'border-slate-300 hover:border-[#0A66C2] hover:bg-slate-50/70'
                    }`}
                  >
                    <div className="w-11 h-11 rounded-xl bg-blue-50 text-[#0A66C2] flex items-center justify-center mx-auto">
                      <Upload className="w-5 h-5" />
                    </div>
                    <p className="text-xs font-bold text-slate-900">
                      Click to choose a photo or drag & drop
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Supports JPG, JPEG, PNG, and WEBP · Max 5 MB
                    </p>
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="flex flex-col items-center gap-3">
                    <div className="relative rounded-2xl overflow-hidden border border-slate-200 shadow-inner bg-slate-100">
                      <canvas
                        ref={canvasRef}
                        style={{ width: CROP_VIEW_SIZE, height: CROP_VIEW_SIZE }}
                        onPointerDown={handlePointerDown}
                        onPointerMove={handlePointerMove}
                        onPointerUp={handlePointerUp}
                        onPointerCancel={handlePointerUp}
                        className={`touch-none select-none ${
                          dragging ? 'cursor-grabbing' : 'cursor-grab'
                        }`}
                      />
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Drag inside the frame to adjust position
                    </p>
                  </div>

                  <div className="flex items-center gap-3 px-2">
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.max(1, Number((z - 0.15).toFixed(2))))}
                      className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer"
                      aria-label="Zoom out"
                    >
                      <ZoomOut className="w-4 h-4" />
                    </button>
                    <input
                      type="range"
                      min={1}
                      max={3}
                      step={0.05}
                      value={zoom}
                      onChange={(e) => setZoom(Number(e.target.value))}
                      className="flex-1 accent-[#0A66C2] cursor-pointer"
                      aria-label="Zoom photo"
                    />
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.min(3, Number((z + 0.15).toFixed(2))))}
                      className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer"
                      aria-label="Zoom in"
                    >
                      <ZoomIn className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setZoom(1);
                        setOffset({ x: 0, y: 0 });
                      }}
                      className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer"
                      title="Reset crop"
                      aria-label="Reset crop"
                    >
                      <RotateCcw className="w-4 h-4" />
                    </button>
                  </div>

                  {uploading && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] font-semibold text-slate-700 tabular-nums">
                        <span>Uploading securely to Firebase Storage...</span>
                        <span>{progress}%</span>
                      </div>
                      <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className="h-full bg-[#0A66C2] transition-all duration-150"
                          style={{ width: `${progress}%` }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
                <div className="flex items-center gap-2">
                  {currentPhotoUrl && !imageReady && (
                    <button
                      type="button"
                      disabled={removing || uploading}
                      onClick={handleRemovePhoto}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      {removing ? 'Removing...' : 'Remove Photo'}
                    </button>
                  )}
                  {imageReady && (
                    <button
                      type="button"
                      disabled={uploading}
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      <ImageIcon className="w-3.5 h-3.5" />
                      Choose Another
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2 ml-auto">
                  <button
                    type="button"
                    disabled={uploading || removing}
                    onClick={onClose}
                    className="px-4 py-2 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  {imageReady && (
                    <button
                      type="button"
                      disabled={uploading}
                      onClick={handleUploadSave}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      <Check className="w-3.5 h-3.5" />
                      {uploading ? 'Saving...' : 'Save Photo'}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
