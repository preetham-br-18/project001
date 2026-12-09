import React, { useEffect, useState } from 'react';

export interface UserAvatarProps {
  name?: string | null;
  photoURL?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  shape?: 'circle' | 'rounded';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<UserAvatarProps['size']>, string> = {
  xs: 'w-7 h-7 text-[11px]',
  sm: 'w-8 h-8 text-xs',
  md: 'w-11 h-11 text-sm',
  lg: 'w-16 h-16 text-lg',
  xl: 'w-20 h-20 text-xl',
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
        aria-label={name ? `${name} avatar` : 'User avatar'}
        className={`${SIZE_CLASSES[size]} ${radiusClass} overflow-hidden border border-slate-200/90 ring-2 ring-white shadow-xs flex items-center justify-center font-bold tracking-tight select-none ${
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
    </div>
  );
};
