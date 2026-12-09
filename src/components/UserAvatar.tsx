import React, { useEffect, useState } from 'react';
import { Camera } from 'lucide-react';

export interface UserAvatarProps {
  name?: string | null;
  photoURL?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  shape?: 'circle' | 'rounded';
  onEditClick?: () => void;
  editLabel?: string;
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<UserAvatarProps['size']>, string> = {
  xs: 'w-7 h-7 text-[11px]',
  sm: 'w-8 h-8 text-xs',
  md: 'w-11 h-11 text-sm',
  lg: 'w-16 h-16 text-lg',
  xl: 'w-20 h-20 text-xl',
};

const EDIT_BUTTON_CLASSES: Record<NonNullable<UserAvatarProps['size']>, string> = {
  xs: 'w-4 h-4 -bottom-0.5 -right-0.5',
  sm: 'w-4 h-4 -bottom-0.5 -right-0.5',
  md: 'w-5 h-5 -bottom-0.5 -right-0.5',
  lg: 'w-7 h-7 -bottom-1 -right-1',
  xl: 'w-7 h-7 -bottom-1 -right-1',
};

const GRADIENT_TONES = [
  'from-[#0A66C2] to-indigo-600',
  'from-indigo-600 to-violet-600',
  'from-sky-600 to-blue-700',
  'from-emerald-600 to-teal-700',
  'from-slate-700 to-slate-900',
];

function computeInitials(name?: string | null): string {
  const clean = (name || '').trim();
  if (!clean) return 'VI';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ''}${parts[parts.length - 1][0] || ''}`.toUpperCase();
}

function pickTone(name?: string | null): string {
  const clean = (name || '').trim();
  if (!clean) return GRADIENT_TONES[0];
  let sum = 0;
  for (let i = 0; i < clean.length; i++) {
    sum += clean.charCodeAt(i);
  }
  return GRADIENT_TONES[sum % GRADIENT_TONES.length];
}

export const UserAvatar: React.FC<UserAvatarProps> = ({
  name,
  photoURL,
  size = 'md',
  shape = 'circle',
  onEditClick,
  editLabel = 'Change profile photo',
  className = '',
}) => {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [photoURL]);

  const trimmedUrl = (photoURL || '').trim();
  const hasImage = Boolean(trimmedUrl && !imgError);
  const radiusClass = shape === 'circle' ? 'rounded-full' : 'rounded-2xl';

  return (
    <div className={`relative inline-flex shrink-0 ${className}`}>
      <div
        className={`${SIZE_CLASSES[size]} ${radiusClass} overflow-hidden border border-slate-200/90 shadow-2xs flex items-center justify-center font-bold select-none ${
          hasImage ? 'bg-slate-100' : `bg-gradient-to-br ${pickTone(name)} text-white`
        }`}
      >
        {hasImage ? (
          <img
            src={trimmedUrl}
            alt={name || 'User avatar'}
            onError={() => setImgError(true)}
            className="w-full h-full object-cover"
          />
        ) : (
          <span>{computeInitials(name)}</span>
        )}
      </div>

      {onEditClick && (
        <button
          type="button"
          onClick={onEditClick}
          title={editLabel}
          aria-label={editLabel}
          className={`absolute ${EDIT_BUTTON_CLASSES[size]} rounded-full bg-white border border-slate-200 shadow-sm hover:bg-slate-50 text-slate-700 hover:text-[#0A66C2] flex items-center justify-center transition-colors cursor-pointer`}
        >
          <Camera className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
};
