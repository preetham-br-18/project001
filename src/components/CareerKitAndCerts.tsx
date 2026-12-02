import React, { useEffect, useState } from 'react';
import {
  Award,
  CheckCircle2,
  Lock,
  Search,
  Sparkles,
  Copy,
  Check,
  Gift,
  BookOpen,
} from 'lucide-react';
import {
  CertificateRecord,
  InternshipRecord,
  InterviewQuestionItem,
  PackageBenefit,
  PackageConfig,
  ReferralRecord,
} from '../types';
import { useAuth } from '../contexts/AuthContext';
import { dataService } from '../services/dataService';
import { DynamicIcon } from './IconHelper';
import { CertificateModal } from './OfferLetterAndGuideModals';

export const CareerKitAndCerts: React.FC = () => {
  const { user, refreshUser } = useAuth();
  const [pkg, setPkg] = useState<PackageConfig | null>(null);
  const [benefits, setBenefits] = useState<PackageBenefit[]>([]);
  const [internship, setInternship] = useState<InternshipRecord | null>(null);
  const [certs, setCerts] = useState<CertificateRecord[]>([]);
  const [referrals, setReferrals] = useState<ReferralRecord[]>([]);
  const [questions, setQuestions] = useState<InterviewQuestionItem[]>([]);
  const [category, setCategory] = useState<string>('All');
  const [searchQ, setSearchQ] = useState('');
  const [activeCert, setActiveCert] = useState<CertificateRecord | null>(null);
  const [issuing, setIssuing] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    const unsubPkg = dataService.subscribePackageConfig(setPkg);
    const unsubBen = dataService.subscribePackageBenefits(setBenefits, true);
    dataService.getInterviewQuestions().then(setQuestions);

    let unsubInt: (() => void) | null = null;
    if (user?.uid) {
      unsubInt = dataService.subscribeInternship(user.uid, setInternship);
      dataService.getUserCertificates(user.uid).then(setCerts);
      dataService.getReferrals(user.uid).then(setReferrals);
    }

    return () => {
      unsubPkg();
      unsubBen();
      if (unsubInt) unsubInt();
    };
  }, [user?.uid]);

  useEffect(() => {
    dataService
      .getInterviewQuestions(category === 'All' ? undefined : category, searchQ)
      .then(setQuestions);
  }, [category, searchQ]);

  const categories = [
    'All',
    'HR',
    'Technical',
    'Programming',
    'Web Development',
    'AI/ML',
    'DBMS',
    'Operating Systems',
    'Networking',
    'Data Structures',
    'Aptitude',
    'ECE & Embedded',
  ];

  const isCompleted = Boolean(internship && internship.progress >= 100);
  const hasPackage = Boolean(user?.hasPaidPackage);

  const handleIssueCertificates = async () => {
    if (!user || !internship) return;
    setIssuing(true);
    setMessage('');
    try {
      const issued = await dataService.issueCertificates(user, internship);
      setCerts([issued.completion, issued.appreciation]);
      setMessage('Certificates generated and registered with verifiable credential IDs.');
    } catch (err: any) {
      setMessage(err?.message || 'Unable to generate certificates right now.');
    } finally {
      setIssuing(false);
    }
  };

  const handleUnlockPackage = async () => {
    if (!user || !pkg) return;
    setUnlocking(true);
    setMessage('');
    try {
      await dataService.processReferralPurchase(user.uid, pkg.price);
      await dataService.saveUser({
        ...user,
        hasPaidPackage: true,
        paidPackageAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      await refreshUser();
      setMessage('Completion Package unlocked! All career kit resources are now active.');
    } catch (err: any) {
      setMessage(err?.message || 'Could not activate package.');
    } finally {
      setUnlocking(false);
    }
  };

  const copyReferral = () => {
    if (!user?.referralCode) return;
    navigator.clipboard?.writeText(user.referralCode);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6 animate-fadeIn">
      {message && (
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-800 font-medium">
          {message}
        </div>
      )}

      {/* Certificates & Completion Section */}
      <div className="bg-white rounded-2xl border border-[#E0DFDC] p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-[#0A66C2]">
              <Award className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-xl font-bold text-[#191919]">
                Verified Certificates & Credentials
              </h2>
              <p className="text-xs text-[#666666]">
                Unlock official Completion & Appreciation certificates once all 5 tasks reach 100% approval
              </p>
            </div>
          </div>

          {isCompleted ? (
            <button
              type="button"
              disabled={issuing}
              onClick={handleIssueCertificates}
              className="px-4 py-2 rounded-full bg-[#057642] hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer"
            >
              {issuing
                ? 'Generating...'
                : certs.length > 0
                ? 'Re-sync Certificates'
                : 'Generate Official Certificates'}
            </button>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-slate-100 text-slate-600 text-xs font-semibold">
              <Lock className="w-3.5 h-3.5" />
              Progress: {internship?.progress ?? 0}% / 100% Required
            </span>
          )}
        </div>

        {certs.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {certs.map((c) => (
              <div
                key={c.certificateId}
                className="rounded-xl border border-[#E0DFDC] p-4 flex items-center justify-between gap-4 bg-slate-50/70"
              >
                <div>
                  <span className="text-[11px] font-bold uppercase text-[#0A66C2]">
                    Certificate of {c.type}
                  </span>
                  <h3 className="font-bold text-sm text-[#191919] mt-0.5">
                    {c.internshipDomain}
                  </h3>
                  <p className="text-xs font-mono text-slate-500 mt-1">{c.certificateId}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveCert(c)}
                  className="px-3.5 py-2 rounded-full bg-[#0A66C2] text-white text-xs font-semibold hover:bg-[#004182] cursor-pointer"
                >
                  View / Print
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Completion Package & Referral */}
      {pkg && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-white rounded-2xl border border-[#E0DFDC] p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-xs font-bold">
                  <Sparkles className="w-3.5 h-3.5" /> Career Accelerator
                </span>
                <h2 className="text-xl font-bold text-[#191919] mt-2">{pkg.title}</h2>
                <p className="text-sm text-[#666666] mt-1">{pkg.description}</p>
              </div>
              <div className="text-right">
                <div className="text-xs text-slate-400 line-through">
                  {pkg.currency} {pkg.originalPrice}
                </div>
                <div className="text-2xl font-extrabold text-[#0A66C2]">
                  {pkg.currency} {pkg.price}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {benefits.map((b) => (
                <div
                  key={b.id}
                  className="p-3.5 rounded-xl border border-[#E0DFDC] bg-slate-50/50 flex items-start gap-3"
                >
                  <div className="w-9 h-9 rounded-lg bg-blue-50 text-[#0A66C2] flex items-center justify-center shrink-0">
                    <DynamicIcon name={b.icon} className="w-4 h-4" />
                  </div>
                  <div>
                    <p className="text-sm font-bold text-[#191919]">{b.title}</p>
                    <p className="text-xs text-[#666666] mt-0.5">{b.description}</p>
                  </div>
                </div>
              ))}
            </div>

            {!hasPackage ? (
              <button
                type="button"
                disabled={unlocking}
                onClick={handleUnlockPackage}
                className="px-6 py-2.5 rounded-full bg-[#0A66C2] hover:bg-[#004182] text-white text-sm font-semibold cursor-pointer"
              >
                {unlocking
                  ? 'Activating...'
                  : `Unlock Completion Package (${pkg.currency} ${pkg.price})`}
              </button>
            ) : (
              <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-emerald-50 border border-emerald-200 text-[#057642] text-xs font-bold">
                <CheckCircle2 className="w-4 h-4" />
                Completion Package Active on Your Account
              </div>
            )}
          </div>

          {/* Referral Card */}
          <div className="bg-white rounded-2xl border border-[#E0DFDC] p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <Gift className="w-5 h-5 text-[#0A66C2]" />
              <h3 className="font-bold text-base text-[#191919]">Referral Rewards</h3>
            </div>
            <p className="text-xs text-[#666666] leading-relaxed">
              Share your unique VirIntern referral code with peers. Earn a 10% reward when referred
              students unlock the completion package.
            </p>
            <div className="flex items-center justify-between gap-2 p-3 rounded-xl bg-slate-50 border border-[#E0DFDC]">
              <span className="font-mono font-bold text-sm text-[#191919]">
                {user?.referralCode || 'VIR000'}
              </span>
              <button
                type="button"
                onClick={copyReferral}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-[#E0DFDC] text-xs font-semibold text-[#0A66C2] cursor-pointer"
              >
                {copiedCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedCode ? 'Copied' : 'Copy'}
              </button>
            </div>
            <div className="text-xs text-[#666666]">
              Total Referrals: <span className="font-bold text-[#191919]">{referrals.length}</span>
            </div>
          </div>
        </div>
      )}

      {/* Interview Question Bank */}
      <div className="bg-white rounded-2xl border border-[#E0DFDC] p-6 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <BookOpen className="w-6 h-6 text-[#0A66C2]" />
            <div>
              <h2 className="text-xl font-bold text-[#191919]">
                Technical & HR Interview Prep Bank
              </h2>
              <p className="text-xs text-[#666666]">
                Curated solutions and explanations across engineering, aptitude, and HR rounds
              </p>
            </div>
          </div>
          <div className="relative w-full md:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
              placeholder="Search interview questions..."
              className="w-full pl-9 pr-3 py-2 rounded-full border border-[#E0DFDC] text-xs focus:outline-none focus:border-[#0A66C2]"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`px-3 py-1 rounded-full text-xs font-semibold transition-colors cursor-pointer ${
                category === cat
                  ? 'bg-[#0A66C2] text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="space-y-3">
          {questions.map((q) => (
            <details
              key={q.id}
              className="group rounded-xl border border-[#E0DFDC] p-4 bg-slate-50/40"
            >
              <summary className="cursor-pointer list-none flex items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 mb-1">
                    <span className="px-2 py-0.5 rounded bg-blue-50 text-[#0A66C2] text-[10px] font-bold">
                      {q.category}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-slate-200/70 text-slate-700 text-[10px] font-semibold">
                      {q.difficulty}
                    </span>
                  </div>
                  <p className="font-bold text-sm text-[#191919]">{q.question}</p>
                </div>
              </summary>
              <div className="mt-3 pt-3 border-t border-[#E0DFDC] space-y-2 text-xs text-slate-700 leading-relaxed">
                <p>
                  <span className="font-bold text-[#057642]">Model Answer: </span>
                  {q.answer}
                </p>
                {q.explanation && (
                  <p className="text-slate-500">
                    <span className="font-semibold">Tip: </span>
                    {q.explanation}
                  </p>
                )}
              </div>
            </details>
          ))}
        </div>
      </div>

      <CertificateModal certificate={activeCert} onClose={() => setActiveCert(null)} />
    </div>
  );
};
