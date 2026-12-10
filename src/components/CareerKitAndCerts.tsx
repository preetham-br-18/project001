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
  FileText,
  Download,
} from 'lucide-react';
import {
  CertificateRecord,
  InternshipRecord,
  InterviewQuestionItem,
  IssuedDocumentRecord,
  PackageBenefit,
  PackageConfig,
  ReferralRecord,
} from '../types';
import { useAuth } from '../contexts/AuthContext';
import { dataService } from '../services/dataService';
import { DynamicIcon } from './IconHelper';
import { CertificateModal } from './OfferLetterAndGuideModals';
import { downloadVirInternDocumentPdf } from '../utils/documentPdfGenerator';
import { getDocumentTypeLabel } from '../utils/documentSecurity';
import { StudentMonetizationSection } from './StudentMonetizationSection';
import {
  AnimatedCounter,
  StaggerGrid,
  StaggerItem,
  TiltCard3D,
} from './MotionPrimitives';

export const CareerKitAndCerts: React.FC = () => {
  const { user, refreshUser } = useAuth();
  const [pkg, setPkg] = useState<PackageConfig | null>(null);
  const [benefits, setBenefits] = useState<PackageBenefit[]>([]);
  const [internship, setInternship] = useState<InternshipRecord | null>(null);
  const [certs, setCerts] = useState<CertificateRecord[]>([]);
  const [issuedDocs, setIssuedDocs] = useState<IssuedDocumentRecord[]>([]);
  const [referrals, setReferrals] = useState<ReferralRecord[]>([]);
  const [questions, setQuestions] = useState<InterviewQuestionItem[]>([]);
  const [category, setCategory] = useState<string>('All');
  const [searchQ, setSearchQ] = useState('');
  const [activeCert, setActiveCert] = useState<CertificateRecord | null>(null);
  const [activeIssuedDoc, setActiveIssuedDoc] = useState<IssuedDocumentRecord | null>(null);
  const [issuing, setIssuing] = useState(false);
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
      dataService.getUserIssuedDocuments(user.uid).then(setIssuedDocs);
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

  const handleIssueCertificates = async () => {
    if (!user || !internship) return;
    setIssuing(true);
    setMessage('');
    try {
      const issued = await dataService.issueCertificates(user, internship);
      setCerts([issued.completion, issued.appreciation]);
      const docs = await dataService.getUserIssuedDocuments(user.uid);
      setIssuedDocs(docs);
      setMessage('Certificates generated and registered with verifiable credential IDs.');
    } catch (err: any) {
      setMessage(err?.message || 'Unable to generate certificates right now.');
    } finally {
      setIssuing(false);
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
      <div className="vi-card rounded-2xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-blue-50 border border-blue-200/80 flex items-center justify-center text-[#0A66C2] shrink-0">
              <Award className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-xl font-bold text-slate-900 tracking-tight">
                Verified Certificates & Credentials
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Unlock official Completion & Appreciation certificates once all 5 tasks reach 100% approval
              </p>
            </div>
          </div>

          {isCompleted ? (
            <button
              type="button"
              disabled={issuing}
              onClick={handleIssueCertificates}
              className="px-4 py-2 rounded-full bg-[#057642] hover:bg-emerald-800 text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              {issuing
                ? 'Generating...'
                : certs.length > 0
                ? 'Re-sync Certificates'
                : 'Generate Official Certificates'}
            </button>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-slate-100 text-slate-600 text-xs font-semibold tabular-nums">
              <Lock className="w-3.5 h-3.5" />
              Progress: {internship?.progress ?? 0}% / 100% Required
            </span>
          )}
        </div>

        {certs.length > 0 && (
          <StaggerGrid className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {certs.map((c) => (
              <StaggerItem key={c.certificateId}>
                <TiltCard3D maxTilt={3} className="h-full rounded-xl">
                  <div className="vi-card-interactive rounded-xl p-4 flex items-center justify-between gap-4 bg-slate-50/70 h-full">
                    <div>
                      <span className="text-[11px] font-bold uppercase tracking-wider text-[#0A66C2]">
                        Certificate of {c.type}
                      </span>
                      <h3 className="font-bold text-sm text-slate-900 mt-0.5">
                        {c.internshipDomain}
                      </h3>
                      <p className="text-xs font-mono text-slate-500 mt-1">{c.certificateId}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveIssuedDoc(null);
                        setActiveCert(c);
                      }}
                      className="px-3.5 py-2 rounded-full bg-[#0A66C2] text-white text-xs font-semibold hover:bg-[#004182] transition-colors shrink-0 cursor-pointer"
                    >
                      View / PDF
                    </button>
                  </div>
                </TiltCard3D>
              </StaggerItem>
            ))}
          </StaggerGrid>
        )}
      </div>

      {/* Official Document History (Offer Letters & Credentials) */}
      {issuedDocs.length > 0 && (
        <div className="vi-card rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <FileText className="w-5 h-5 text-[#0A66C2]" />
              <div>
                <h3 className="font-bold text-base text-slate-900">
                  Official Document History
                </h3>
                <p className="text-xs text-slate-600">
                  Your persisted domain-specific Offer Letters and Certificates with QR verification
                </p>
              </div>
            </div>
            <span className="text-xs font-semibold text-slate-500 tabular-nums">
              {issuedDocs.length} Document{issuedDocs.length === 1 ? '' : 's'}
            </span>
          </div>

          <div className="divide-y divide-slate-100">
            {issuedDocs.map((docItem) => (
              <div
                key={docItem.documentId}
                className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
              >
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-slate-900">
                      {getDocumentTypeLabel(docItem.documentType)}
                    </span>
                    <span className="text-slate-400">·</span>
                    <span className="font-semibold text-[#0A66C2]">{docItem.domainName}</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        docItem.status === 'valid'
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-red-50 text-red-700'
                      }`}
                    >
                      {docItem.status.toUpperCase()}
                    </span>
                  </div>
                  <p className="text-slate-500 font-mono tabular-nums">
                    ID: {docItem.documentId} · Issued {docItem.issueDate} · Template v{docItem.templateVersion}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveCert(null);
                      setActiveIssuedDoc(docItem);
                    }}
                    className="px-3.5 py-1.5 rounded-full border border-slate-200 hover:bg-slate-50 font-semibold text-slate-700 cursor-pointer"
                  >
                    Preview
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadVirInternDocumentPdf(docItem)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#0A66C2] hover:bg-[#004182] text-white font-semibold cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    PDF
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Dynamic Paid Offerings, Pricing, Coupons & Verified Checkout */}
      <StudentMonetizationSection />

      {/* Package Included Benefits & Referral Rewards */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 vi-card rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#0A66C2]" />
            <h3 className="font-bold text-base text-slate-900">
              {pkg?.title || 'Career Kit Deliverables & Benefits'}
            </h3>
          </div>
          <StaggerGrid className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {benefits.map((b) => (
              <StaggerItem key={b.id}>
                <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/60 flex items-start gap-3 h-full hover:border-[#0A66C2]/40 transition-colors">
                  <div className="w-9 h-9 rounded-lg bg-blue-50 border border-blue-100 text-[#0A66C2] flex items-center justify-center shrink-0">
                    <DynamicIcon name={b.icon} className="w-4 h-4" />
                  </div>
                  <div>
                    <p className="text-sm font-bold text-slate-900">{b.title}</p>
                    <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">{b.description}</p>
                  </div>
                </div>
              </StaggerItem>
            ))}
          </StaggerGrid>
        </div>

        {/* Referral Card */}
        <div className="vi-card rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-2.5">
            <Gift className="w-5 h-5 text-[#0A66C2]" />
            <h3 className="font-bold text-base text-slate-900">Referral Rewards</h3>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Share your unique VirIntern referral code with peers. Earn a 10% reward when referred
            students unlock a paid package.
          </p>
          <div className="flex items-center justify-between gap-2 p-3 rounded-xl bg-slate-50 border border-slate-200">
            <span className="font-mono font-bold text-sm text-slate-900">
              {user?.referralCode || 'VIR000'}
            </span>
            <button
              type="button"
              onClick={copyReferral}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-[#0A66C2] cursor-pointer"
            >
              {copiedCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedCode ? 'Copied' : 'Copy'}
            </button>
          </div>
          <div className="text-xs text-slate-600 tabular-nums">
            Total Referrals:{' '}
            <span className="font-bold text-slate-900">
              <AnimatedCounter value={referrals.length} />
            </span>
          </div>
        </div>
      </div>

      {/* Interview Question Bank */}
      <div className="vi-card rounded-2xl p-6 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <BookOpen className="w-6 h-6 text-[#0A66C2] shrink-0" />
            <div>
              <h2 className="text-xl font-bold text-slate-900 tracking-tight">
                Technical & HR Interview Prep Bank
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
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
              className="w-full pl-9 pr-3 py-2 rounded-full border border-slate-200 bg-white text-xs focus:outline-none focus:border-[#0A66C2]"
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

      <CertificateModal
        certificate={activeCert}
        issuedDocument={activeIssuedDoc}
        onClose={() => {
          setActiveCert(null);
          setActiveIssuedDoc(null);
        }}
      />
    </div>
  );
};
