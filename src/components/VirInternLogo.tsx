import React from 'react';

export const VIRINTERN_LOGO_FULL_PATH =
  '/assets/aistudio/file_000000002db081f4bdd2f3bc895f9542_164b9619.png';
export const VIRINTERN_LOGO_ICON_PATH = '/favicon.png';

export type VirInternLogoVariant = 'horizontal' | 'icon' | 'stacked';
export type VirInternLogoSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

interface VirInternLogoProps {
  variant?: VirInternLogoVariant;
  size?: VirInternLogoSize;
  className?: string;
  alt?: string;
}

const ICON_SIZE_CLASSES: Record<VirInternLogoSize, string> = {
  xs: 'w-5 h-5',
  sm: 'w-8 h-8',
  md: 'w-8 h-8 sm:w-9 sm:h-9',
  lg: 'w-10 h-10 sm:w-11 sm:h-11',
  xl: 'w-14 h-14',
};

const WORDMARK_HEIGHT_CLASSES: Record<VirInternLogoSize, string> = {
  xs: 'h-3.5',
  sm: 'h-[17px]',
  md: 'h-[17px] sm:h-[21px]',
  lg: 'h-[21px] sm:h-[23px]',
  xl: 'h-[28px]',
};

const STACKED_WIDTH_CLASSES: Record<VirInternLogoSize, string> = {
  xs: 'w-14',
  sm: 'w-20',
  md: 'w-28',
  lg: 'w-36',
  xl: 'w-44',
};

const GAP_CLASSES: Record<VirInternLogoSize, string> = {
  xs: 'gap-1.5',
  sm: 'gap-2',
  md: 'gap-1.5 sm:gap-2',
  lg: 'gap-2 sm:gap-2.5',
  xl: 'gap-3',
};

/**
 * Official VirIntern logo mark sourced directly from the uploaded official logo asset
 * and its transparent-background cropped icon (/favicon.png).
 *
 * - `icon`: Square blue VI arrow emblem (transparent outer corners).
 * - `horizontal`: Official VI emblem paired with the official navy/blue VirIntern wordmark.
 * - `stacked`: Complete official vertical lockup cropped tightly from the uploaded PNG.
 */
export const VirInternLogo: React.FC<VirInternLogoProps> = ({
  variant = 'horizontal',
  size = 'md',
  className = '',
  alt = 'VirIntern',
}) => {
  if (variant === 'icon') {
    return (
      <img
        src={VIRINTERN_LOGO_ICON_PATH}
        alt={alt}
        width={256}
        height={256}
        decoding="async"
        className={`${ICON_SIZE_CLASSES[size]} object-contain select-none shrink-0 ${className}`}
      />
    );
  }

  if (variant === 'stacked') {
    return (
      <svg
        viewBox="260 128 1016 730"
        role="img"
        aria-label={alt}
        preserveAspectRatio="xMidYMid meet"
        className={`${STACKED_WIDTH_CLASSES[size]} h-auto select-none shrink-0 mix-blend-multiply ${className}`}
      >
        <image
          href={VIRINTERN_LOGO_FULL_PATH}
          width="1536"
          height="1024"
          preserveAspectRatio="xMidYMid meet"
        />
      </svg>
    );
  }

  // Horizontal lockup: exact transparent-corner icon + exact official two-tone wordmark
  // Wordmark crop from 1536x1024 PNG: x=276..1261 (w=986), y=675..841 (h=167)
  return (
    <span
      className={`inline-flex items-center ${GAP_CLASSES[size]} select-none shrink-0 ${className}`}
      aria-label={alt}
    >
      <img
        src={VIRINTERN_LOGO_ICON_PATH}
        alt=""
        aria-hidden="true"
        width={256}
        height={256}
        decoding="async"
        className={`${ICON_SIZE_CLASSES[size]} object-contain shrink-0`}
      />
      <svg
        viewBox="276 675 986 167"
        role="img"
        aria-label={alt}
        preserveAspectRatio="xMinYMid meet"
        className={`${WORDMARK_HEIGHT_CLASSES[size]} w-auto aspect-[986/167] shrink-0 mix-blend-multiply`}
      >
        <image
          href={VIRINTERN_LOGO_FULL_PATH}
          width="1536"
          height="1024"
          preserveAspectRatio="xMidYMid meet"
        />
      </svg>
    </span>
  );
};
