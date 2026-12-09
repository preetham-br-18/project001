import React, { Suspense, lazy, useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Search,
  Award,
  CheckCircle2,
  ArrowRight,
  ShieldCheck,
  Layers,
  Trophy,
  Camera,
  Sparkles,
} from 'lucide-react';
import { CertificateRecord, DomainItem } from '../types';
import { dataService } from '../services/dataService';
import { useAuth } from '../contexts/AuthContext';
import { DynamicIcon } from './IconHelper';
import { CertificateModal } from './OfferLetterAndGuideModals';
import { OpportunitiesPortal } from './OpportunitiesPortal';
import { normalizeAndValidateExternalUrl } from '../utils/urlValidation';
import { UserAvatar } from './UserAvatar';
import { ProfilePhotoModal } from './ProfilePhotoUploader';
import { useToast } from './ToastProvider';

const Hero3DScene = lazy(() => import('./Hero3DScene'));

export const LandingView: React.FC<{
  onOpenAuth: (mode?: 'login' | 'register') => void;
  onExploreDomains: () => void;
  onVerifyId: () => void;
}> = ({ onOpenAuth, onExploreDomains, onVerifyId }) => {
  const [domains, setDomains] = useState<DomainItem[]>([]);

  useEffect(() => {
    dataService.getDomains().then(setDomains);
  }, []);

  return (
    <div className="space-y-16">
      {/* Editorial Split Hero with Interactive 3D Skill Engine */}
      <section className="relative bg-white border-b border-slate-200/80 overflow-hidden">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 sm:py-16 lg:py-20 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
            className="lg:col-span-6 space-y-6"
          >
            <p className="text-xs font-bold uppercase tracking-wider text-[#0A66C2]">
              1-Month Structured Virtual Internships
            </p>
            <h1 className="text-3xl sm:text-5xl font-extrabold text-slate-900 leading-[1.12] tracking-tight">
              Build Verified Engineering Portfolios & Unlock Direct Hiring
            </h1>
            <p className="text-base sm:text-lg text-slate-600 leading-relaxed max-w-xl">
              Select a specialized technology or business track, deliver five sequential real-world
              milestones reviewed by mentors and AI rubrics, earn cohort points, and publish
              publicly verifiable credentials.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => onOpenAuth('register')}
                className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-[#0A66C2] hover:bg-[#004182] text-white font-semibold text-sm shadow-sm transition-colors cursor-pointer"
              >
                Start Free Internship
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onExploreDomains}
                className="px-6 py-3 rounded-full border border-slate-200 hover:bg-slate-50 text-slate-900 font-semibold text-sm transition-colors cursor-pointer tabular-nums"
              >
                Explore {domains.length > 0 ? `${domains.length} ` : ''}Tracks
              </button>
              <button
                type="button"
                onClick={onVerifyId}
                className="px-3 py-3 text-sm font-semibold text-[#0A66C2] hover:underline cursor-pointer"
              >
                Verify Credential ID
              </button>
            </div>

            <div className="pt-2 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs font-medium text-slate-500">
              <span>5 Sequential Milestones</span>
              <span className="text-slate-300">/</span>
              <span>70% Rubric Pass Bar</span>
              <span className="text-slate-300">/</span>
              <span>Partner Job Discovery</span>
            </div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.45, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
            className="lg:col-span-6"
          >
            <Suspense
              fallback={
                <div className="w-full h-[320px] sm:h-[380px] lg:h-[420px] rounded-2xl border border-slate-200/80 animate-shimmer" />
              }
            >
              <Hero3DScene />
            </Suspense>
          </motion.div>
        </div>
      </section>

      {/* Bento Architecture Showcase */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 space-y-6">
        <div className="max-w-2xl space-y-1.5">
          <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
            Designed Around Verified Output
          </h2>
          <p className="text-sm text-slate-600">
            Every progression tier translates shipped deliverables into measurable recruiter signals.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
          <div className="md:col-span-7 vi-card rounded-2xl p-6 flex flex-col justify-between gap-4">
            <div className="space-y-2.5">
              <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-200/70 text-[#0A66C2] flex items-center justify-center">
                <Layers className="w-5 h-5" />
              </div>
              <h3 className="text-lg font-bold text-slate-900">
                5-Milestone Sequential Engineering Track
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                Start with official offer-letter onboarding and progress through architecture,
                dynamic integrations, testing, and an enterprise capstone deployment.
              </p>
            </div>
            <p className="text-xs font-semibold text-[#0A66C2] tabular-nums">
              +20% verified progress per milestone
            </p>
          </div>

          <div className="md:col-span-5 vi-card rounded-2xl p-6 flex flex-col justify-between gap-4">
            <div className="space-y-2.5">
              <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200/70 text-[#057642] flex items-center justify-center">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <h3 className="text-lg font-bold text-slate-900">Mentor + AI Rubric Review</h3>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                Run instant AI pre-checks on your repository and live demo before submitting for
                official administrator verification.
              </p>
            </div>
            <p className="text-xs font-semibold text-[#057642] tabular-nums">
              Minimum passing bar: 70/100
            </p>
          </div>

          <div className="md:col-span-5 vi-card rounded-2xl p-6 flex flex-col justify-between gap-4">
            <div className="space-y-2.5">
              <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200/70 text-amber-600 flex items-center justify-center">
                <Trophy className="w-5 h-5" />
              </div>
              <h3 className="text-lg font-bold text-slate-900">Verified Cohort Leaderboard</h3>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                Difficulty-weighted scores and earned badges rank top performers for verified
                hiring partners.
              </p>
            </div>
            <p className="text-xs font-semibold text-amber-700">Live cohort ranking</p>
          </div>

          <div className="md:col-span-7 vi-card rounded-2xl p-6 flex flex-col justify-between gap-4">
            <div className="space-y-2.5">
              <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-200/70 text-indigo-600 flex items-center justify-center">
                <Award className="w-5 h-5" />
              </div>
              <h3 className="text-lg font-bold text-slate-900">
                Public Credential IDs & Partner Opportunities
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                Receive unique verifiable Completion & Appreciation certificates plus direct access
                to curated internships and full-time roles from approved companies.
              </p>
            </div>
            <p className="text-xs font-semibold text-indigo-700">Instant public verification</p>
          </div>
        </div>
      </section>

      {/* Featured Domains */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-2xl font-extrabold text-slate-900 tracking-tight">
              Popular Internship Tracks
            </h2>
            <p className="text-sm text-slate-600 mt-1">
              Curated industry tracks aligned to modern engineering and product teams
            </p>
          </div>
          <button
            type="button"
            onClick={onExploreDomains}
            className="text-sm font-semibold text-[#0A66C2] hover:underline cursor-pointer"
          >
            View All Tracks →
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {domains.slice(0, 6).map((dom) => (
            <div
              key={dom.id}
              onClick={onExploreDomains}
              className="vi-card-interactive rounded-2xl p-5 space-y-3 cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2">
                <div
                  className={`w-10 h-10 rounded-xl bg-gradient-to-br ${dom.color} text-white flex items-center justify-center shadow-2xs`}
                >
                  <DynamicIcon name={dom.icon} className="w-5 h-5" />
                </div>
                <span className="text-xs font-semibold text-slate-500 tabular-nums">
                  {dom.durationDays} Days · 5 Milestones
                </span>
              </div>
              <h3 className="font-bold text-base text-slate-900">{dom.name}</h3>
              <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                {dom.description}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Bottom Conversion Banner */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="rounded-3xl bg-slate-900 text-white p-8 sm:p-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-2 max-w-xl">
            <p className="text-xs font-bold uppercase tracking-wider text-sky-400 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5" /> Ready to Ship Real Projects
            </p>
            <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
              Launch your structured virtual internship today
            </h2>
            <p className="text-sm text-slate-300">
              Join as an intern to build verified proof-of-work, or register your organization to
              recruit top cohort performers.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onOpenAuth('register')}
              className="px-6 py-3 rounded-full bg-white text-slate-900 hover:bg-slate-100 text-sm font-bold transition-colors cursor-pointer"
            >
              Create Free Account
            </button>
            <button
              type="button"
              onClick={() => onOpenAuth('login')}
              className="px-5 py-3 rounded-full border border-slate-700 hover:bg-slate-800 text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              Sign In
            </button>
          </div>
        </div>
      </section>
    </div>
  );
};

export const DomainsCatalogView: React.FC<{
  onStartTrack: (domain: DomainItem) => void;
}> = ({ onStartTrack }) => {
  const [domains, setDomains] = useState<DomainItem[]>([]);
  const [search, setSearch] = useState('');

  useEffect(() => {
    const unsub = dataService.subscribeDomains(setDomains);
    return () => unsub();
  }, []);

  const filtered = domains.filter(
    (d) =>
      d.isActive &&
      (d.name.toLowerCase().includes(search.toLowerCase()) ||
        d.description.toLowerCase().includes(search.toLowerCase()) ||
        (d.tags || []).some((t) => t.toLowerCase().includes(search.toLowerCase())))
  );

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="vi-card rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight tabular-nums">
            Virtual Internship Domains ({filtered.length})
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Select any track to begin your 1-month structured virtual internship
          </p>
        </div>
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search tracks or skills..."
            className="w-full pl-10 pr-3.5 py-2.5 rounded-full border border-slate-200 text-xs focus:border-[#0A66C2]"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {filtered.map((dom) => (
          <div
            key={dom.id}
            className="vi-card-interactive rounded-2xl p-5 flex flex-col justify-between gap-4"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div
                  className={`w-10 h-10 rounded-xl bg-gradient-to-br ${dom.color} text-white flex items-center justify-center`}
                >
                  <DynamicIcon name={dom.icon} className="w-5 h-5" />
                </div>
                <span className="text-xs font-semibold text-slate-500 tabular-nums">
                  {dom.durationDays} Days · 5 Tasks
                </span>
              </div>
              <h3 className="font-bold text-base text-slate-900">{dom.name}</h3>
              <p className="text-xs text-slate-600 leading-relaxed">{dom.description}</p>
              {dom.tags && dom.tags.length > 0 && (
                <p className="text-[11px] font-medium text-slate-500">
                  {dom.tags.join(' · ')}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => onStartTrack(dom)}
              className="w-full py-2.5 rounded-full bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              Enroll in {dom.name}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
};

export const CertificateVerifyView: React.FC = () => {
  const [certId, setCertId] = useState('');
  const [result, setResult] = useState<CertificateRecord | null>(null);
  const [searched, setSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [viewModal, setViewModal] = useState<CertificateRecord | null>(null);

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!certId.trim()) return;
    setLoading(true);
    setSearched(false);
    try {
      const cert = await dataService.getCertificate(certId.trim());
      setResult(cert);
      setSearched(true);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto px-4 sm:px-6 py-10 space-y-6">
      <div className="vi-card rounded-2xl p-6 sm:p-8 space-y-5">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-blue-50 border border-blue-200/70 text-[#0A66C2] flex items-center justify-center shrink-0">
            <Award className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-slate-900 tracking-tight">
              Public Credential Verification
            </h1>
            <p className="text-xs text-slate-600 mt-0.5">
              Verify the authenticity of any VirIntern Completion or Appreciation Certificate
            </p>
          </div>
        </div>

        <form onSubmit={handleVerify} className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="text"
            required
            value={certId}
            onChange={(e) => setCertId(e.target.value)}
            placeholder="Enter Certificate ID (e.g. VI-2026-WD-104928)"
            className="flex-1 px-4 py-2.5 rounded-full border border-slate-200 text-sm font-mono focus:border-[#0A66C2]"
          />
          <button
            type="submit"
            disabled={loading}
            className="px-6 py-2.5 rounded-full bg-[#0A66C2] hover:bg-[#004182] text-white text-sm font-semibold transition-colors cursor-pointer disabled:opacity-60"
          >
            {loading ? 'Verifying...' : 'Verify'}
          </button>
        </form>

        {searched && !result && (
          <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800">
            No valid credential was found matching "{certId}".
          </div>
        )}

        {result && (
          <div className="p-5 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-bold text-[#057642] text-sm">
                <CheckCircle2 className="w-4 h-4" /> Authentic VirIntern Credential
              </span>
              <button
                type="button"
                onClick={() => setViewModal(result)}
                className="text-xs font-semibold text-[#0A66C2] hover:underline cursor-pointer"
              >
                View Certificate
              </button>
            </div>
            <p>
              <span className="font-semibold">Recipient:</span> {result.studentName}
            </p>
            <p>
              <span className="font-semibold">Domain:</span> {result.internshipDomain}
            </p>
            <p>
              <span className="font-semibold">Type:</span> {result.type} ·{' '}
              <span className="font-semibold">Status:</span> {result.status.toUpperCase()}
            </p>
          </div>
        )}
      </div>

      <CertificateModal certificate={viewModal} onClose={() => setViewModal(null)} />
    </div>
  );
};

export const OpportunitiesView: React.FC<{
  initialView?: 'browse' | 'applications';
}> = ({ initialView }) => {
  return <OpportunitiesPortal initialView={initialView} />;
};

export const ProfileSettingsView: React.FC = () => {
  const { user, isAdmin, updateLocalUser, updateUserPhoto } = useAuth();
  const { showToast } = useToast();
  const [name, setName] = useState(user?.name || '');
  const [bio, setBio] = useState(user?.bio || '');
  const [skillsText, setSkillsText] = useState((user?.skills || []).join(', '));
  const [githubProfileUrl, setGithubProfileUrl] = useState(user?.githubProfileUrl || '');
  const [linkedinProfileUrl, setLinkedinProfileUrl] = useState(user?.linkedinProfileUrl || '');
  const [resumeUrl, setResumeUrl] = useState(user?.resumeUrl || '');
  const [consentShareProfile, setConsentShareProfile] = useState(
    user?.consentShareProfile !== false
  );
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [photoModalOpen, setPhotoModalOpen] = useState(false);

  useEffect(() => {
    if (!user) return;
    setName(user.name || '');
    setBio(user.bio || '');
    setSkillsText((user.skills || []).join(', '));
    setGithubProfileUrl(user.githubProfileUrl || '');
    setLinkedinProfileUrl(user.linkedinProfileUrl || '');
    setResumeUrl(user.resumeUrl || '');
    setConsentShareProfile(user.consentShareProfile !== false);
  }, [user?.uid]);

  if (!user) return null;

  const isStudent = !isAdmin && user.role !== 'company';

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveError('');
    setSaving(true);
    try {
      let validResume = '';
      if (isStudent && resumeUrl.trim()) {
        const check = normalizeAndValidateExternalUrl(resumeUrl);
        if (!check.valid || !check.normalizedUrl) {
          setSaveError(check.reason || 'Resume link must be a valid https:// or http:// URL.');
          return;
        }
        validResume = check.normalizedUrl;
      }

      const updated = {
        ...user,
        name: name.trim() || user.name,
        ...(isStudent
          ? {
              bio: bio.trim(),
              skills: skillsText
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean),
              githubProfileUrl: githubProfileUrl.trim(),
              linkedinProfileUrl: linkedinProfileUrl.trim(),
              ...(validResume ? { resumeUrl: validResume } : { resumeUrl: '' }),
              consentShareProfile,
            }
          : {}),
        updatedAt: new Date().toISOString(),
      };
      await dataService.saveUser(updated);
      updateLocalUser(updated);
      setSaved(true);
      showToast({
        variant: 'success',
        title: 'Profile saved',
        message: 'Your account settings were updated.',
      });
      setTimeout(() => setSaved(false), 2500);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      {/* Editable Avatar Card for All Roles (Student, Company, Admin) */}
      <div className="vi-card rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <UserAvatar
            name={user.name}
            photoURL={user.photoURL}
            size="xl"
            onEditClick={() => setPhotoModalOpen(true)}
            editLabel="Update profile photo"
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 truncate">
                {user.name}
              </h1>
              <span className="px-2 py-0.5 rounded-md bg-blue-50 text-[#0A66C2] border border-blue-200/70 text-[10px] font-bold uppercase">
                {isAdmin ? 'Admin' : user.role}
              </span>
            </div>
            <p className="text-xs text-slate-500 truncate mt-0.5">{user.email}</p>
            <p className="text-[11px] text-slate-400 mt-1">
              JPG, PNG, or WEBP up to 5 MB with interactive crop & resize
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setPhotoModalOpen(true)}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-900 cursor-pointer shrink-0"
        >
          <Camera className="w-3.5 h-3.5 text-[#0A66C2]" />
          {user.photoURL ? 'Change Photo' : 'Upload Photo'}
        </button>
      </div>

      <form onSubmit={handleSave} className="vi-card rounded-2xl p-6 sm:p-8 space-y-4">
        <h2 className="text-base font-bold text-slate-900">
          {isStudent ? 'Talent Profile & Preferences' : 'Account Details'}
        </h2>

        {saved && (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-[#057642]">
            Profile updated successfully!
          </div>
        )}

        {saveError && (
          <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-700">
            {saveError}
          </div>
        )}

        <div>
          <label className="block text-xs font-bold text-slate-900 mb-1">Full Name</label>
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:border-[#0A66C2]"
          />
        </div>

        {isStudent && (
          <>
            <div>
              <label className="block text-xs font-bold text-slate-900 mb-1">
                Bio / Summary
              </label>
              <textarea
                rows={3}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="Briefly summarize your engineering background and goals..."
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs focus:border-[#0A66C2]"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-900 mb-1">
                Skills (comma-separated)
              </label>
              <input
                type="text"
                value={skillsText}
                onChange={(e) => setSkillsText(e.target.value)}
                placeholder="React, TypeScript, Python, SQL"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs focus:border-[#0A66C2]"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-900 mb-1">GitHub URL</label>
                <input
                  type="url"
                  value={githubProfileUrl}
                  onChange={(e) => setGithubProfileUrl(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs focus:border-[#0A66C2]"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-900 mb-1">LinkedIn URL</label>
                <input
                  type="url"
                  value={linkedinProfileUrl}
                  onChange={(e) => setLinkedinProfileUrl(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs focus:border-[#0A66C2]"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-900 mb-1">
                Default Resume Link (https://)
              </label>
              <input
                type="url"
                value={resumeUrl}
                onChange={(e) => setResumeUrl(e.target.value)}
                placeholder="https://drive.google.com/file/d/..."
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs focus:border-[#0A66C2]"
              />
            </div>
            <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={consentShareProfile}
                onChange={(e) => setConsentShareProfile(e.target.checked)}
                className="w-4 h-4 accent-[#0A66C2]"
              />
              Allow verified VirIntern corporate partners to view my talent profile
            </label>
          </>
        )}

        <button
          type="submit"
          disabled={saving}
          className="px-6 py-2.5 rounded-full bg-[#0A66C2] hover:bg-[#004182] disabled:opacity-60 text-white text-xs sm:text-sm font-semibold cursor-pointer"
        >
          {saving ? 'Saving...' : 'Save Changes'}
        </button>
      </form>

      <ProfilePhotoModal
        isOpen={photoModalOpen}
        onClose={() => setPhotoModalOpen(false)}
        currentPhotoUrl={user.photoURL}
        displayName={user.name}
        targetId={user.uid}
        mode="profile"
        onSaved={async (newUrl) => {
          await updateUserPhoto(newUrl);
        }}
      />
    </div>
  );
};
