import React, { useEffect, useState } from 'react';
import {
  Building2,
  Search,
  BookmarkCheck,
  Briefcase,
  CheckCircle2,
  Clock,
  Trash2,
  Plus,
} from 'lucide-react';
import {
  CandidateProfileView,
  CompanyProfile,
  RecruitmentOpportunity,
  ShortlistRecord,
} from '../types';
import { useAuth } from '../contexts/AuthContext';
import { dataService } from '../services/dataService';

export const CompanyPortal: React.FC = () => {
  const { user } = useAuth();
  const [company, setCompany] = useState<CompanyProfile | null>(null);
  const [candidates, setCandidates] = useState<CandidateProfileView[]>([]);
  const [shortlists, setShortlists] = useState<ShortlistRecord[]>([]);
  const [opportunities, setOpportunities] = useState<RecruitmentOpportunity[]>([]);
  const [tab, setTab] = useState<'talent' | 'shortlists' | 'opportunities'>('talent');
  const [search, setSearch] = useState('');
  const [minScore, setMinScore] = useState<number>(0);

  // Onboarding form
  const [compName, setCompName] = useState('');
  const [industry, setIndustry] = useState('Software & Technology');
  const [website, setWebsite] = useState('');
  const [contactPerson, setContactPerson] = useState(user?.name || '');
  const [designation, setDesignation] = useState('Talent Acquisition Lead');
  const [description, setDescription] = useState('');

  // New Opportunity form
  const [oppTitle, setOppTitle] = useState('');
  const [oppDesc, setOppDesc] = useState('');
  const [oppLocationType, setOppLocationType] = useState<'Remote' | 'Hybrid' | 'On-site'>('Remote');
  const [oppStipend, setOppStipend] = useState('');

  useEffect(() => {
    if (!user?.uid) return;
    dataService.getCompany(user.companyId || user.uid).then(setCompany);
    const unsubCand = dataService.subscribeCandidates(setCandidates);
    const unsubShort = dataService.subscribeShortlists(
      user.companyId || user.uid,
      setShortlists
    );
    const unsubOpp = dataService.subscribeOpportunities((all) => {
      setOpportunities(all.filter((o) => o.companyId === (user.companyId || user.uid)));
    });
    return () => {
      unsubCand();
      unsubShort();
      unsubOpp();
    };
  }, [user?.uid, user?.companyId]);

  const handleRegisterCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const saved = await dataService.saveCompany({
      id: user.uid,
      userId: user.uid,
      name: compName.trim(),
      officialEmail: user.email,
      contactPerson: contactPerson.trim(),
      designation: designation.trim(),
      website: website.trim(),
      industry: industry.trim(),
      description: description.trim(),
      hiringRequirements: [],
      preferredSkills: [],
      verificationStatus: 'pending_verification',
      talentDiscoveryEnabled: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    setCompany(saved);
  };

  const handleShortlist = async (c: CandidateProfileView) => {
    if (!company) return;
    await dataService.addToShortlist({
      companyId: company.id,
      companyName: company.name,
      studentId: c.studentId,
      studentName: c.displayName,
      studentEmail: '',
      studentDomain: c.domainName,
      roleOrOpportunityTitle: 'Junior Intern / Graduate Hire',
      status: 'shortlisted',
    });
  };

  const handleCreateOpp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!company || !oppTitle.trim()) return;
    await dataService.createOpportunity({
      companyId: company.id,
      companyName: company.name,
      title: oppTitle.trim(),
      requiredSkills: [],
      description: oppDesc.trim(),
      locationType: oppLocationType,
      stipendOrSalary: oppStipend.trim() || undefined,
      deadline: new Date(Date.now() + 30 * 86400000).toISOString().split('T')[0],
    });
    setOppTitle('');
    setOppDesc('');
    setOppStipend('');
  };

  if (!company) {
    return (
      <div className="max-w-2xl mx-auto px-4 sm:px-6 py-8 animate-fadeIn">
        <form
          onSubmit={handleRegisterCompany}
          className="bg-white rounded-2xl border border-[#E0DFDC] p-6 sm:p-8 space-y-4"
        >
          <div className="flex items-center gap-3">
            <Building2 className="w-7 h-7 text-[#0A66C2]" />
            <div>
              <h1 className="text-xl font-extrabold text-[#191919]">
                Register Your Organization
              </h1>
              <p className="text-xs text-[#666666]">
                Discover verified VirIntern candidates and post approved hiring opportunities
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <input
              type="text"
              required
              value={compName}
              onChange={(e) => setCompName(e.target.value)}
              placeholder="Company Name *"
              className="px-3 py-2.5 rounded-xl border border-[#E0DFDC]"
            />
            <input
              type="text"
              required
              value={industry}
              onChange={(e) => setIndustry(e.target.value)}
              placeholder="Industry *"
              className="px-3 py-2.5 rounded-xl border border-[#E0DFDC]"
            />
            <input
              type="text"
              required
              value={contactPerson}
              onChange={(e) => setContactPerson(e.target.value)}
              placeholder="Contact Person *"
              className="px-3 py-2.5 rounded-xl border border-[#E0DFDC]"
            />
            <input
              type="text"
              required
              value={designation}
              onChange={(e) => setDesignation(e.target.value)}
              placeholder="Designation *"
              className="px-3 py-2.5 rounded-xl border border-[#E0DFDC]"
            />
          </div>
          <input
            type="url"
            value={website}
            onChange={(e) => setWebsite(e.target.value)}
            placeholder="Company Website (https://...)"
            className="w-full px-3 py-2.5 rounded-xl border border-[#E0DFDC] text-xs"
          />
          <textarea
            rows={3}
            required
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Brief company overview & hiring goals..."
            className="w-full px-3 py-2.5 rounded-xl border border-[#E0DFDC] text-xs"
          />
          <button
            type="submit"
            className="px-6 py-2.5 rounded-full bg-[#0A66C2] text-white text-sm font-semibold cursor-pointer"
          >
            Submit Partner Profile
          </button>
        </form>
      </div>
    );
  }

  const filteredCandidates = candidates.filter((c) => {
    const q = search.toLowerCase();
    const matchesSearch =
      !q ||
      c.displayName.toLowerCase().includes(q) ||
      c.domainName.toLowerCase().includes(q) ||
      c.skills.some((s) => s.toLowerCase().includes(q));
    return matchesSearch && c.averageScore >= minScore;
  });

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6 animate-fadeIn">
      <div className="bg-white rounded-2xl border border-[#E0DFDC] p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-extrabold text-[#191919]">{company.name}</h1>
            <span
              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase ${
                company.verificationStatus === 'approved'
                  ? 'bg-emerald-100 text-[#057642]'
                  : 'bg-amber-100 text-amber-800'
              }`}
            >
              {company.verificationStatus === 'approved' ? (
                <CheckCircle2 className="w-3 h-3" />
              ) : (
                <Clock className="w-3 h-3" />
              )}
              {company.verificationStatus.replace('_', ' ')}
            </span>
          </div>
          <p className="text-xs text-[#666666] mt-1">
            {company.industry} • {company.officialEmail}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setTab('talent')}
            className={`px-4 py-2 rounded-full text-xs font-semibold cursor-pointer ${
              tab === 'talent' ? 'bg-[#0A66C2] text-white' : 'bg-slate-100 text-slate-700'
            }`}
          >
            Talent Discovery ({filteredCandidates.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('shortlists')}
            className={`px-4 py-2 rounded-full text-xs font-semibold cursor-pointer ${
              tab === 'shortlists' ? 'bg-[#0A66C2] text-white' : 'bg-slate-100 text-slate-700'
            }`}
          >
            Shortlists ({shortlists.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('opportunities')}
            className={`px-4 py-2 rounded-full text-xs font-semibold cursor-pointer ${
              tab === 'opportunities' ? 'bg-[#0A66C2] text-white' : 'bg-slate-100 text-slate-700'
            }`}
          >
            Job Postings ({opportunities.length})
          </button>
        </div>
      </div>

      {tab === 'talent' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-[#E0DFDC] p-4 flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search candidates by name, skill, or domain..."
                className="w-full pl-9 pr-3 py-2 rounded-full border border-[#E0DFDC] text-xs"
              />
            </div>
            <label className="text-xs text-slate-600 flex items-center gap-2">
              Min Avg Score:
              <input
                type="number"
                min={0}
                max={100}
                value={minScore}
                onChange={(e) => setMinScore(Number(e.target.value))}
                className="w-16 px-2 py-1 rounded-lg border border-[#E0DFDC] text-xs"
              />
            </label>
          </div>

          {filteredCandidates.length === 0 ? (
            <div className="bg-white rounded-2xl border border-[#E0DFDC] p-10 text-center text-sm text-slate-500">
              No verified talent profiles match your filters yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredCandidates.map((c) => (
                <div
                  key={c.studentId}
                  className="bg-white rounded-2xl border border-[#E0DFDC] p-5 space-y-3 flex flex-col justify-between"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <h3 className="font-bold text-base text-[#191919]">{c.displayName}</h3>
                      <span className="px-2 py-0.5 rounded-full bg-blue-50 text-[#0A66C2] text-xs font-bold">
                        {c.progress}% Done
                      </span>
                    </div>
                    <p className="text-xs font-semibold text-[#0A66C2]">{c.domainName}</p>
                    <p className="text-xs text-[#666666]">{c.bio}</p>
                    <div className="flex flex-wrap gap-1 pt-1">
                      {c.skills.slice(0, 5).map((s) => (
                        <span
                          key={s}
                          className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px]"
                        >
                          {s}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
                    <span className="font-semibold text-[#057642]">
                      Avg Score: {c.averageScore}%
                    </span>
                    <button
                      type="button"
                      onClick={() => handleShortlist(c)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#0A66C2] text-white font-semibold cursor-pointer"
                    >
                      <BookmarkCheck className="w-3.5 h-3.5" /> Shortlist
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'shortlists' && (
        <div className="bg-white rounded-2xl border border-[#E0DFDC] p-5 space-y-3">
          {shortlists.length === 0 ? (
            <p className="text-sm text-slate-500 text-center py-8">
              No shortlisted candidates yet.
            </p>
          ) : (
            shortlists.map((s) => (
              <div
                key={s.id}
                className="rounded-xl border border-[#E0DFDC] p-4 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div>
                  <p className="font-bold text-sm text-[#191919]">{s.studentName}</p>
                  <p className="text-[#666666]">
                    {s.studentDomain} • {s.roleOrOpportunityTitle}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    value={s.status}
                    onChange={(e) =>
                      dataService.updateShortlist(s.id, { status: e.target.value as any })
                    }
                    className="px-2.5 py-1.5 rounded-lg border border-[#E0DFDC]"
                  >
                    <option value="shortlisted">Shortlisted</option>
                    <option value="under_review">Under Review</option>
                    <option value="contacted">Contacted</option>
                    <option value="rejected">Rejected</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => dataService.removeFromShortlist(s.id, company.id)}
                    className="p-1.5 text-red-600 hover:bg-red-50 rounded-lg cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'opportunities' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <form
            onSubmit={handleCreateOpp}
            className="bg-white rounded-2xl border border-[#E0DFDC] p-5 space-y-3 h-fit"
          >
            <h2 className="font-bold text-base text-[#191919] flex items-center gap-2">
              <Plus className="w-4 h-4 text-[#0A66C2]" /> Post Opportunity
            </h2>
            <input
              type="text"
              required
              value={oppTitle}
              onChange={(e) => setOppTitle(e.target.value)}
              placeholder="Role Title (e.g. Frontend Engineering Intern)"
              className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC] text-xs"
            />
            <select
              value={oppLocationType}
              onChange={(e) => setOppLocationType(e.target.value as any)}
              className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC] text-xs"
            >
              <option value="Remote">Remote</option>
              <option value="Hybrid">Hybrid</option>
              <option value="On-site">On-site</option>
            </select>
            <input
              type="text"
              value={oppStipend}
              onChange={(e) => setOppStipend(e.target.value)}
              placeholder="Stipend / Salary (optional)"
              className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC] text-xs"
            />
            <textarea
              rows={3}
              required
              value={oppDesc}
              onChange={(e) => setOppDesc(e.target.value)}
              placeholder="Role responsibilities & qualifications..."
              className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC] text-xs"
            />
            <button
              type="submit"
              className="w-full py-2.5 rounded-full bg-[#0A66C2] text-white text-xs font-semibold cursor-pointer"
            >
              Submit for Admin Approval
            </button>
          </form>

          <div className="lg:col-span-2 space-y-3">
            {opportunities.map((o) => (
              <div
                key={o.id}
                className="bg-white rounded-xl border border-[#E0DFDC] p-4 space-y-1 text-xs"
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold text-sm text-[#191919] flex items-center gap-1.5">
                    <Briefcase className="w-4 h-4 text-[#0A66C2]" />
                    {o.title}
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-slate-100 uppercase font-bold text-[10px]">
                    {o.approvalStatus}
                  </span>
                </div>
                <p className="text-[#666666]">{o.description}</p>
                <p className="text-slate-500">
                  {o.locationType} {o.stipendOrSalary ? `• ${o.stipendOrSalary}` : ''}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
