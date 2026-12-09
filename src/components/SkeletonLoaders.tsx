import React from 'react';

export const DashboardSkeleton: React.FC = () => (
  <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6" aria-busy="true">
    <div className="bg-white rounded-2xl border border-slate-200/80 p-6 space-y-5">
      <div className="flex items-center gap-4">
        <div className="w-16 h-16 rounded-full animate-shimmer shrink-0" />
        <div className="flex-1 space-y-2.5">
          <div className="h-6 w-52 rounded-lg animate-shimmer" />
          <div className="h-4 w-72 rounded-lg animate-shimmer" />
          <div className="flex gap-2 pt-1">
            <div className="h-8 w-28 rounded-lg animate-shimmer" />
            <div className="h-8 w-32 rounded-lg animate-shimmer" />
          </div>
        </div>
      </div>
      <div className="h-28 rounded-xl animate-shimmer" />
    </div>
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
      {[1, 2, 3].map((i) => (
        <div key={i} className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-3">
          <div className="h-4 w-24 rounded animate-shimmer" />
          <div className="h-6 w-40 rounded animate-shimmer" />
          <div className="h-14 rounded-lg animate-shimmer" />
        </div>
      ))}
    </div>
  </div>
);

export const CardsGridSkeleton: React.FC<{ count?: number }> = ({ count = 4 }) => (
  <div className="grid grid-cols-1 md:grid-cols-2 gap-4" aria-busy="true">
    {Array.from({ length: count }).map((_, idx) => (
      <div key={idx} className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-3">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl animate-shimmer shrink-0" />
          <div className="flex-1 space-y-2">
            <div className="h-4 w-44 rounded animate-shimmer" />
            <div className="h-3 w-28 rounded animate-shimmer" />
          </div>
        </div>
        <div className="h-10 rounded-lg animate-shimmer" />
        <div className="h-8 w-28 rounded-full animate-shimmer ml-auto" />
      </div>
    ))}
  </div>
);
