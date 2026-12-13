import React, { useEffect, useRef, useState } from 'react';
import { BookOpen, Sparkles, Layers, Cpu, Briefcase, Award } from 'lucide-react';
import { PaidProduct } from '../types';

interface StoreProductCoverProps {
  product: Pick<
    PaidProduct,
    'name' | 'category' | 'thumbnailUrl' | 'productType' | 'digitalFormat' | 'pageCount'
  >;
  thumbnailOverride?: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
  disableHoverZoom?: boolean;
  eager?: boolean;
  onImageLoadChange?: (state: 'idle' | 'loaded' | 'error') => void;
}

const CATEGORY_THEMES: Record<
  string,
  {
    gradient: string;
    spine: string;
    accentText: string;
    border: string;
    Icon: React.FC<{ className?: string }>;
  }
> = {
  'Interview Preparation': {
    gradient: 'from-slate-950 via-blue-950 to-indigo-900',
    spine: 'bg-blue-700',
    accentText: 'text-sky-300',
    border: 'border-sky-400/30',
    Icon: Sparkles,
  },
  'Placement Preparation': {
    gradient: 'from-slate-950 via-indigo-950 to-blue-900',
    spine: 'bg-indigo-700',
    accentText: 'text-indigo-300',
    border: 'border-indigo-400/30',
    Icon: Award,
  },
  'Programming and Technical Skills': {
    gradient: 'from-slate-950 via-sky-950 to-cyan-900',
    spine: 'bg-cyan-700',
    accentText: 'text-cyan-300',
    border: 'border-cyan-400/30',
    Icon: Layers,
  },
  'AI and Machine Learning': {
    gradient: 'from-indigo-950 via-purple-950 to-slate-900',
    spine: 'bg-violet-700',
    accentText: 'text-violet-300',
    border: 'border-violet-400/30',
    Icon: Cpu,
  },
  'Career Development': {
    gradient: 'from-slate-900 via-blue-950 to-slate-950',
    spine: 'bg-sky-700',
    accentText: 'text-sky-300',
    border: 'border-blue-400/30',
    Icon: Briefcase,
  },
  'Career Kit': {
    gradient: 'from-slate-950 via-blue-950 to-slate-900',
    spine: 'bg-[#0A66C2]',
    accentText: 'text-sky-300',
    border: 'border-blue-400/30',
    Icon: Award,
  },
};

export const StoreProductCover: React.FC<StoreProductCoverProps> = ({
  product,
  thumbnailOverride,
  size = 'md',
  className = '',
  disableHoverZoom = false,
  eager = false,
  onImageLoadChange,
}) => {
  const [imageFailed, setImageFailed] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const src = (thumbnailOverride ?? product.thumbnailUrl ?? '').trim();

  useEffect(() => {
    setImageFailed(false);
    if (!src) {
      onImageLoadChange?.('idle');
      return;
    }
    const imgEl = imgRef.current;
    if (imgEl && imgEl.complete) {
      if (imgEl.naturalWidth > 0) {
        onImageLoadChange?.('loaded');
      } else {
        setImageFailed(true);
        onImageLoadChange?.('error');
      }
      return;
    }
    onImageLoadChange?.('idle');
  }, [src]);

  const showImage = Boolean(src) && !imageFailed;
  const theme =
    CATEGORY_THEMES[product.category] || CATEGORY_THEMES['Interview Preparation'];
  const IconComp = theme.Icon;

  const sizeClasses =
    size === 'sm'
      ? 'w-16 aspect-[4/5] rounded-lg shrink-0'
      : size === 'lg'
      ? 'w-full aspect-[4/3] sm:aspect-[16/11] rounded-2xl'
      : 'w-full aspect-[4/3] rounded-xl';

  if (showImage) {
    return (
      <div
        className={`relative overflow-hidden bg-slate-100 border border-slate-200/80 shadow-sm group ${sizeClasses} ${className}`}
      >
        <img
          ref={imgRef}
          src={src}
          alt={product.name || 'Product cover image'}
          loading={eager ? 'eager' : 'lazy'}
          referrerPolicy="no-referrer"
          onLoad={(e) => {
            if (e.currentTarget.naturalWidth > 0) {
              setImageFailed(false);
              onImageLoadChange?.('loaded');
            } else {
              setImageFailed(true);
              onImageLoadChange?.('error');
            }
          }}
          onError={() => {
            setImageFailed(true);
            onImageLoadChange?.('error');
          }}
          className={`w-full h-full object-cover ${
            disableHoverZoom ? '' : 'transition-transform duration-500 group-hover:scale-105'
          }`}
        />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-slate-950/25 via-transparent to-white/5" />
      </div>
    );
  }

  if (size === 'sm') {
    return (
      <div
        className={`relative overflow-hidden bg-gradient-to-br ${theme.gradient} border ${theme.border} shadow-md flex items-center justify-center ${sizeClasses} ${className}`}
      >
        <div className={`absolute left-0 top-0 bottom-0 w-1.5 ${theme.spine}`} />
        <BookOpen className={`w-6 h-6 ${theme.accentText}`} />
      </div>
    );
  }

  return (
    <div
      className={`relative overflow-hidden bg-gradient-to-br from-slate-100 via-blue-50 to-indigo-50 border border-slate-200/80 flex items-center justify-center p-4 sm:p-6 ${sizeClasses} ${className}`}
    >
      {/* Subtle studio pedestal glow */}
      <div className="absolute -bottom-6 w-3/4 h-10 rounded-full bg-blue-900/15 blur-xl" />

      {/* Studio 3D Hardcover Mockup */}
      <div
        className={`relative w-[56%] max-w-[200px] aspect-[3/4] rounded-r-xl rounded-l-sm bg-gradient-to-br ${theme.gradient} border ${theme.border} shadow-2xl shadow-slate-900/30 p-3.5 sm:p-4 flex flex-col justify-between transition-transform duration-500 group-hover:-translate-y-1 group-hover:rotate-[-1deg]`}
      >
        {/* Left hardcover spine + crease */}
        <div
          className={`absolute left-0 top-0 bottom-0 w-2.5 ${theme.spine} rounded-l-sm opacity-95`}
        />
        <div className="absolute left-2.5 top-0 bottom-0 w-px bg-white/25" />

        {/* Right-side paper edge stack effect */}
        <div className="pointer-events-none absolute -right-1.5 top-1.5 bottom-1.5 w-1.5 bg-gradient-to-r from-slate-200 to-white rounded-r border-y border-r border-slate-300/70" />

        <div className="pl-2 flex items-center justify-between gap-1">
          <span className="text-[9px] font-extrabold tracking-widest uppercase text-white/80">
            VirIntern
          </span>
          <IconComp className={`w-3.5 h-3.5 shrink-0 ${theme.accentText}`} />
        </div>

        <div className="pl-2 space-y-1.5">
          <p
            className={`text-[9px] font-bold uppercase tracking-wider line-clamp-1 ${theme.accentText}`}
          >
            {product.category}
          </p>
          <h4 className="text-xs sm:text-sm font-extrabold text-white leading-tight line-clamp-3">
            {product.name}
          </h4>
        </div>

        <div className="pl-2 pt-2 border-t border-white/15 flex items-center justify-between gap-1 text-[9px] font-semibold text-slate-300">
          <span className="truncate">
            {product.digitalFormat ||
              (product.productType ? product.productType.replace('_', ' ').toUpperCase() : 'DIGITAL')}
          </span>
          {product.pageCount ? (
            <span className="shrink-0 tabular-nums">{product.pageCount}p</span>
          ) : null}
        </div>
      </div>
    </div>
  );
};

export default StoreProductCover;
