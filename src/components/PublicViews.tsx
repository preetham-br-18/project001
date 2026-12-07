import React, { useEffect, useState } from 'react';
import {
  Search,
  Award,
  CheckCircle2,
  Briefcase,
  Sparkles,
  ArrowRight,
  ShieldCheck,
  Layers,
  Trophy,
  User as UserIcon,
} from 'lucide-react';
import { CertificateRecord, DomainItem, RecruitmentOpportunity } from '../types';
import { dataService } from '../services/dataService';
import { useAuth } from '../contexts/AuthContext';
import { DynamicIcon } from './IconHelper';
import { CertificateModal } from './OfferLetterAndGuideModals';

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
    <div className="animate-fadeIn">
      {/* Hero */}
      <section className="bg-white border-b border-[#E0DFDC]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-14 sm:py-20 grid grid-cols-1 lg:grid-cols-2 gap-10 items-center">
          <div className="space-y-6">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#EEF3F8] border border-[#B8D4F1] text-[#0A66C2] text-xs font-bold">
              <Sparkles className="w-3.5 h-3.5" /> 1-Month Structured Virtual Internships
            </span>
            <h1 className="text-3xl sm:text-5xl font-extrabold text-[#191919] leading-tight tracking-tight">
              Build Real Engineering Portfolios & Earn Verified Credentials
            </h1>
            <p className="text-base sm:text-lg text-[#666666] leading-relaxed">
              Enroll across 20+ specialized technology and business tracks. Complete 5 sequential
              project milestones reviewed by mentors, earn leaderboard points, and unlock
              verifiable certificates.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => onOpenAuth('register')}
                className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-[#0A66C2] hover:bg-[#004182] text-white font-semibold text-sm shadow-xs cursor-pointer"
              >
                Start Free Internship <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onExploreDomains}
                className="px-6 py-3 rounded-full border border-[#E0DFDC] hover:bg-slate-50 text-[#191919] font-semibold text-sm cursor-pointer"
              >
                Browse {domains.length} Tracks
              </button>
              <button
                type="button"
                onClick={onVerifyId}
                className="px-4 py-3 text-sm font-semibold text-[#0A66C2] hover:underline cursor-pointer"
              >
                Verify Certificate ID
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {[
              {
                icon: <Layers className="w-5 h-5 text-[#0A66C2]" />,
                title: '5 Sequential Milestones',
                desc: 'Onboarding offer letter + 4 progressive real-world deliverables ending in a capstone.',
              },
              {
                icon: <ShieldCheck className="w-5 h-5 text-[#057642]" />,
                title: 'Mentor Rubric Review',
                desc: 'Every submission is evaluated against clear technical rubrics (70/100 pass bar).',
              },
              {
                icon: <Trophy className="w-5 h-5 text-amber-600" />,
                title: 'Verified Cohort Leaderboard',
                desc: 'Earn difficulty-weighted points and achievement badges visible to hiring partners.',
              },
              {
                icon: <Award className="w-5 h-5 text-indigo-600" />,
                title: 'Public Credential IDs',
                desc: 'Instant certificate verification URLs and ATS career kits upon 100% completion.',
              },
            ].map((item, i) => (
              <div
                key={i}
                className="rounded-2xl border border-[#E0DFDC] bg-[#F8FAFC] p-5 space-y-2"
              >
                <div className="w-10 h-10 rounded-xl bg-white border border-[#E0DFDC] flex items-center justify-center">
                  {item.icon}
                </div>
                <h3 className="font-bold text-sm text-[#191919]">{item.title}</h3>
                <p className="text-xs text-[#666666] leading-relaxed">{item.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Featured Domains */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 py-12 space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-2xl font-extrabold text-[#191919]">Popular Internship Tracks</h2>
            <p className="text-sm text-[#666666]">
              Choose from curated industry tracks tailored to modern engineering & business roles
            </p>
          </div>
          <button
            type="button"
            onClick={onExploreDomains}
            className="text-sm font-semibold text-[#0A66C2] hover:underline cursor-pointer"
          >
            View All →
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {domains.slice(0, 6).map((dom) => (
            <div
              key={dom.id}
              className="bg-white rounded-2xl border border-[#E0DFDC] p-5 space-y-3"
            >
              <div
                className={`w-10 h-10 rounded-xl bg-gradient-to-br ${dom.color} text-white flex items-center justify-center`}
              >
                <DynamicIcon name={dom.icon} className="w-5 h-5" />
              </div>
              <h3 className="font-bold text-base text-[#191919]">{dom.name}</h3>
              <p className="text-xs text-[#666666] line-clamp-2">{dom.description}</p>
            </div>
          ))}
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
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6 animate-fadeIn">
      <div className="bg-white rounded-2xl border border-[#E0DFDC] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-[#191919]">
            Virtual Internship Domains ({filtered.length})
          </h1>
          <p className="text-sm text-[#666666]">
            Select any track to begin your 1-month structured virtual internship
          </p>
        </div>
        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search tracks or skills..."
            className="w-full pl-9 pr-3 py-2 rounded-full border border-[#E0DFDC] text-xs"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {filtered.map((dom) => (
          <div
            key={dom.id}
            className="bg-white rounded-2xl border border-[#E0DFDC] p-5 flex flex-col justify-between gap-4"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div
                  className={`w-10 h-10 rounded-xl bg-gradient-to-br ${dom.color} text-white flex items-center justify-center`}
                >
                  <DynamicIcon name={dom.icon} className="w-5 h-5" />
                </div>
                <span className="text-xs font-semibold text-slate-500">
                  {dom.durationDays} Days
                </span>
              </div>
              <h3 className="font-bold text-base text-[#191919]">{dom.name}</h3>
              <p className="text-xs text-[#666666]">{dom.description}</p>
              {dom.tags && (
                <div className="flex flex-wrap gap-1.5">
                  {dom.tags.map((t) => (
                    <span
                      key={t}
                      className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-medium"
                    >
                      {t}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => onStartTrack(dom)}
              className="w-full py-2.5 rounded-full bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-semibold cursor-pointer"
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
    <div className="max-w-2xl mx-auto px-4 sm:px-6 py-10 space-y-6 animate-fadeIn">
      <div className="bg-white rounded-2xl border border-[#E0DFDC] p-6 sm:p-8 space-y-4">
        <div className="flex items-center gap-3">
          <Award className="w-7 h-7 text-[#0A66C2]" />
          <div>
            <h1 className="text-xl font-extrabold text-[#191919]">
              Public Credential Verification
            </h1>
            <p className="text-xs text-[#666666]">
              Verify the authenticity of any VirIntern Completion or Appreciation Certificate
            </p>
          </div>
        </div>

        <form onSubmit={handleVerify} className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            required
            value={certId}
            onChange={(e) => setCertId(e.target.value)}
            placeholder="Enter Certificate ID (e.g. VI-2026-WD-104928)"
            className="flex-1 px-4 py-2.5 rounded-full border border-[#E0DFDC] text-sm font-mono"
          />
          <button
            type="submit"
            disabled={loading}
            className="px-6 py-2.5 rounded-full bg-[#0A66C2] text-white text-sm font-semibold cursor-pointer"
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
            <div className="flex items-center justify-between">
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
              <span className="font-semibold">Type:</span> {result.type} •{' '}
              <span className="font-semibold">Status:</span> {result.status.toUpperCase()}
            </p>
          </div>
        )}
      </div>

      <CertificateModal certificate={viewModal} onClose={() => setViewModal(null)} />
    </div>
  );
};

export const OpportunitiesView: React.FC = () => {
  const [opps, setOpps] = useState<RecruitmentOpportunity[]>([]);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    let active = true;
    const unsub = dataService.subscribeOpportunities(
      (list) => {
        if (active) {
          setOpps(list.filter((o) => o.approvalStatus === 'approved'));
          setLoadError('');
        }
      },
      {
        approvedOnly: true,
        onError: (err) => {
          if (active) setLoadError(err?.message || 'Unable to load approved opportunities.');
        },
      }
    );
    return () => {
      active = false;
      unsub();
    };
  }, []);

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6 animate-fadeIn">
      <div className="bg-white rounded-2xl border border-[#E0DFDC] p-6">
        <h1 className="text-2xl font-extrabold text-[#191919] flex items-center gap-2">
          <Briefcase className="w-6 h-6 text-[#0A66C2]" />
          Approved Partner Opportunities
        </h1>
        <p className="text-sm text-[#666666] mt-1">
          Verified internship-to-hire and entry-level opportunities from VirIntern corporate partners
        </p>
      </div>

      {loadError && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
          {loadError}
        </div>
      )}

      {opps.length === 0 ? (
        <div className="bg-white rounded-2xl border border-[#E0DFDC] p-12 text-center text-sm text-slate-500">
          No approved partner opportunities are currently posted. Check back soon!
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {opps.map((o) => (
            <div
              key={o.id}
              className="bg-white rounded-2xl border border-[#E0DFDC] p-5 space-y-2 text-xs"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-base text-[#191919]">{o.title}</h3>
                <span className="px-2.5 py-0.5 rounded-full bg-blue-50 text-[#0A66C2] font-semibold">
                  {o.locationType}
                </span>
              </div>
              <p className="font-semibold text-[#0A66C2]">{o.companyName}</p>
              <p className="text-[#666666]">{o.description}</p>
              <div className="pt-2 flex items-center justify-between text-slate-500">
                <span>{o.stipendOrSalary || 'Competitive'}</span>
                <span>Deadline: {o.deadline}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export const ProfileSettingsView: React.FC = () => {
  const { user, updateLocalUser } = useAuth();
  const [name, setName] = useState(user?.name || '');
  const [bio, setBio] = useState(user?.bio || '');
  const [skillsText, setSkillsText] = useState((user?.skills || []).join(', '));
  const [githubProfileUrl, setGithubProfileUrl] = useState(user?.githubProfileUrl || '');
  const [linkedinProfileUrl, setLinkedinProfileUrl] = useState(user?.linkedinProfileUrl || '');
  const [consentShareProfile, setConsentShareProfile] = useState(
    user?.consentShareProfile !== false
  );
  const [saved, setSaved] = useState(false);

  if (!user) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const updated = {
      ...user,
      name: name.trim() || user.name,
      bio: bio.trim(),
      skills: skillsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      githubProfileUrl: githubProfileUrl.trim(),
      linkedinProfileUrl: linkedinProfileUrl.trim(),
      consentShareProfile,
      updatedAt: new Date().toISOString(),
    };
    await dataService.saveUser(updated);
    updateLocalUser(updated);
    setSaved(true);
    setTimeout(() => setSaved(false), 2500);
  };

  return (
    <div className="max-w-2xl mx-auto px-4 sm:px-6 py-8 animate-fadeIn">
      <form
        onSubmit={handleSave}
        className="bg-white rounded-2xl border border-[#E0DFDC] p-6 sm:p-8 space-y-4"
      >
        <div className="flex items-center gap-3">
          <UserIcon className="w-6 h-6 text-[#0A66C2]" />
          <h1 className="text-xl font-extrabold text-[#191919]">Profile & Talent Preferences</h1>
        </div>

        {saved && (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-[#057642]">
            Profile updated successfully!
          </div>
        )}

        <div>
          <label className="block text-xs font-bold text-[#191919] mb-1">Full Name</label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC] text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-bold text-[#191919] mb-1">Bio / Summary</label>
          <textarea
            rows={3}
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC] text-xs"
          />
        </div>
        <div>
          <label className="block text-xs font-bold text-[#191919] mb-1">
            Skills (comma-separated)
          </label>
          <input
            type="text"
            value={skillsText}
            onChange={(e) => setSkillsText(e.target.value)}
            placeholder="React, TypeScript, Python, SQL"
            className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC] text-xs"
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-bold text-[#191919] mb-1">GitHub URL</label>
            <input
              type="url"
              value={githubProfileUrl}
              onChange={(e) => setGithubProfileUrl(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC] text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-[#191919] mb-1">LinkedIn URL</label>
            <input
              type="url"
              value={linkedinProfileUrl}
              onChange={(e) => setLinkedinProfileUrl(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC] text-xs"
            />
          </div>
        </div>
        <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={consentShareProfile}
            onChange={(e) => setConsentShareProfile(e.target.checked)}
            className="accent-[#0A66C2]"
          />
          Allow verified VirIntern corporate partners to view my talent profile
        </label>
        <button
          type="submit"
          className="px-6 py-2.5 rounded-full bg-[#0A66C2] text-white text-sm font-semibold cursor-pointer"
        >
          Save Changes
        </button>
      </form>
    </div>
  );
};
