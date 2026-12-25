import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Award, BookOpen, Briefcase, CheckCircle2, ShieldCheck, X } from 'lucide-react';
import { VirInternLogo } from './VirInternLogo';

interface CareerKitUnlockModalProps {
  open: boolean;
  priceInr?: number;
  purchasing?: boolean;
  error?: string;
  onClose: () => void;
  onBuyNow: () => void;
}

const BENEFITS = [
  {
    icon: Award,
    title: 'Verified Completion & Appreciation Certificates',
    description: 'QR-verifiable official credentials tied to your completed 5-milestone internship.',
  },
  {
    icon: BookOpen,
    title: 'Interview Preparation & Career Resources',
    description: 'Role-specific technical questions, resume review checklists, and project guides.',
  },
  {
    icon: Briefcase,
    title: 'Priority Partner Visibility',
    description: 'Stand out to verified recruiting companies reviewing leaderboard candidates.',
  },
  {
    icon: ShieldCheck,
    title: 'Secure Lifetime Access',
    description: 'Verified via Razorpay with instant unlock directly inside your VirIntern account.',
  },
];

export const CareerKitUnlockModal: React.FC<CareerKitUnlockModalProps> = ({
  open,
  priceInr = 99,
  purchasing = false,
  error = '',
  onClose,
  onBuyNow,
}) => {
  return (
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="career-kit-unlock-title"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 8 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="relative w-full max-w-lg rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden"
          >
            <button
              type="button"
              onClick={onClose}
              aria-label="Close popup"
              className="absolute top-4 right-4 w-9 h-9 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="bg-gradient-to-b from-[#F0F7FF] to-white px-6 pt-7 pb-5 border-b border-slate-100">
              <div className="flex items-center gap-3 mb-4">
                <VirInternLogo variant="icon" size="md" alt="VirIntern" />
                <div className="text-xs font-semibold text-[#0A66C2]">
                  All 5 Internship Tasks Verified
                </div>
              </div>
              <h2
                id="career-kit-unlock-title"
                className="text-2xl font-bold tracking-tight text-slate-900 text-balance"
              >
                Congratulations! Your Career Kit is Unlocked!
              </h2>
              <p className="text-sm text-slate-600 mt-2 leading-relaxed">
                You completed and passed verification for all 5 milestone projects. Your exclusive
                VirIntern Career Kit is now available.
              </p>
            </div>

            <div className="px-6 py-5 space-y-4">
              <div className="space-y-3">
                {BENEFITS.map((item) => {
                  const Icon = item.icon;
                  return (
                    <div key={item.title} className="flex items-start gap-3">
                      <div className="w-8 h-8 rounded-lg bg-blue-50 text-[#0A66C2] flex items-center justify-center shrink-0 mt-0.5">
                        <Icon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900">{item.title}</p>
                        <p className="text-xs text-slate-600 leading-relaxed">{item.description}</p>
                      </div>
                    </div>
                  );
                })}
              </div>

              {error && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                  {error}
                </div>
              )}

              <div className="flex items-center justify-between pt-4 border-t border-slate-100">
                <div>
                  <p className="text-xs text-slate-500">One-time unlocked price</p>
                  <p className="text-2xl font-bold text-slate-900 tabular-nums">₹{priceInr}</p>
                </div>
                <div className="flex items-center gap-2 text-xs text-emerald-700 font-medium">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Verified eligible</span>
                </div>
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  View Offer Later
                </button>
                <button
                  type="button"
                  disabled={purchasing}
                  onClick={onBuyNow}
                  className="flex-1 min-h-[44px] px-5 py-2.5 rounded-xl bg-[#0A66C2] hover:bg-[#004182] disabled:opacity-60 text-sm font-semibold text-white transition-colors cursor-pointer"
                >
                  {purchasing ? 'Opening Checkout...' : `Buy Now — ₹${priceInr}`}
                </button>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
