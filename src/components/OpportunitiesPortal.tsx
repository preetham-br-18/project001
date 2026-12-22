import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BadgeCheck,
  Briefcase,
  Building2,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Clock,
  ExternalLink,
  FileText,
  Globe,
  GraduationCap,
  Layers,
  MapPin,
  Search,
  Send,
  Upload,
  Users,
  Wallet,
} from 'lucide-react';
import {
  JobApplication,
  JobApplicationStatus,
  OpportunityEmploymentType,
  RecruitmentOpportunity,
  ShortlistRecord,
} from '../types';
import { useAuth } from '../contexts/AuthContext';
import { dataService } from '../services/dataService';
import {
  getSafeExternalHref,
  isOpportunityDeadlineExpired,
  normalizeAndValidateExternalUrl,
  normalizeResumeInput,
} from '../utils/urlValidation';

interface OpportunitiesPortalProps {
  initialView?: 'browse' | 'applications';
}

const getStatusAppearance = (status: JobApplicationStatus) => {
  switch (status) {
    case 'Selected':
      return {
        badge: 'bg-emerald-100 text-[#057642]',
        label: 'Selected',
      };
    case 'Interview Scheduled':
      return {
        badge: 'bg-indigo-100 text-indigo-700',
        label: 'Interview Scheduled',
      };
    case 'Shortlisted':
      return {
        badge: 'bg-blue-100 text-[#0A66C2]',
        label: 'Shortlisted',
      };
    case 'Under Review':
      return {
        badge: 'bg-amber-100 text-amber-800',
        label: 'Under Review',
      };
    case 'Rejected':
      return {
        badge: 'bg-red-100 text-red-700',
        label: 'Not Selected',
      };
    default:
      return {
        badge: 'bg-slate-100 text-slate-700',
        label: 'Applied',
      };
  }
};

const CompanyLogoBadge: React.FC<{ name: string; logoUrl?: string; size?: 'sm' | 'lg' }> = ({
  name,
  logoUrl,
  size = 'sm',
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const safeLogo = getSafeExternalHref(logoUrl);
  const dims = size === 'lg' ? 'w-14 h-14 text-lg' : 'w-11 h-11 text-sm';

  if (safeLogo && !imgFailed) {
    return (
      <img
        src={safeLogo}
        alt={`${name} logo`}
        onError={() => setImgFailed(true)}
        className={`${dims} rounded-xl border border-[#E0DFDC] object-contain bg-white p-1 shrink-0`}
      />
    );
  }

  const initials = (name || 'CO')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('');

  return (
    <div
      className={`${dims} rounded-xl bg-[#EEF3F8] border border-[#DCE6F2] flex items-center justify-center font-extrabold text-[#0A66C2] shrink-0`}
      aria-hidden="true"
    >
      {initials || 'CO'}
    </div>
  );
};

export const OpportunitiesPortal: React.FC<OpportunitiesPortalProps> = ({
  initialView = 'browse',
}) => {
  const { user, updateLocalUser } = useAuth();
  const isStudentApplicant = Boolean(user && user.role !== 'company');

  const [section, setSection] = useState<'browse' | 'applications'>(initialView);
  const [opps, setOpps] = useState<RecruitmentOpportunity[]>([]);
  const [myApplications, setMyApplications] = useState<JobApplication[]>([]);
  const [myShortlists, setMyShortlists] = useState<ShortlistRecord[]>([]);
  const [loadError, setLoadError] = useState('');

  // Search & filters
  const [searchQuery, setSearchQuery] = useState('');
  const [workModeFilter, setWorkModeFilter] = useState<'All' | 'Remote' | 'Hybrid' | 'On-site'>('All');
  const [employmentFilter, setEmploymentFilter] = useState<'All' | OpportunityEmploymentType>('All');

  // Job details & internal application state
  const [selectedOpp, setSelectedOpp] = useState<RecruitmentOpportunity | null>(null);
  const [showApplyForm, setShowApplyForm] = useState(false);
  const [phoneInput, setPhoneInput] = useState('');
  const [resumeUrlInput, setResumeUrlInput] = useState(user?.resumeUrl || '');
  const [resumeFileName, setResumeFileName] = useState('');
  const [portfolioUrlInput, setPortfolioUrlInput] = useState('');
  const [githubUrlInput, setGithubUrlInput] = useState(user?.githubProfileUrl || '');
  const [linkedinUrlInput, setLinkedinUrlInput] = useState(user?.linkedinProfileUrl || '');
  const [coverMessageInput, setCoverMessageInput] = useState('');
  const [submittingApp, setSubmittingApp] = useState(false);
  const [applyError, setApplyError] = useState('');
  const [applySuccess, setApplySuccess] = useState('');

  // My Applications UI state
  const [expandedAppId, setExpandedAppId] = useState<string | null>(null);
  const [appStatusFilter, setAppStatusFilter] = useState<'All' | JobApplicationStatus>('All');

  useEffect(() => {
    setSection(initialView);
  }, [initialView]);

  useEffect(() => {
    setResumeUrlInput((prev) => prev || user?.resumeUrl || '');
    setGithubUrlInput((prev) => prev || user?.githubProfileUrl || '');
    setLinkedinUrlInput((prev) => prev || user?.linkedinProfileUrl || '');
  }, [user?.resumeUrl, user?.githubProfileUrl, user?.linkedinProfileUrl]);

  useEffect(() => {
    let active = true;
    const unsub = dataService.subscribeOpportunities(
      (list) => {
        if (!active) return;
        const activeApproved = list.filter(
          (o) => o.approvalStatus === 'approved' && o.isActive !== false
        );
        setOpps(activeApproved);
        setSelectedOpp((prev) => {
          if (!prev) return null;
          return activeApproved.find((item) => item.id === prev.id) || prev;
        });
        setLoadError('');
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

  useEffect(() => {
    if (!user?.uid || user.role === 'company') {
      setMyApplications([]);
      setMyShortlists([]);
      return;
    }
    let active = true;
    const unsubApps = dataService.subscribeApplications(
      (list) => {
        if (active) setMyApplications(list);
      },
      {
        studentId: user.uid,
        onError: (err) => {
          if (active) setLoadError(err?.message || 'Unable to load your applications.');
        },
      }
    );
    const unsubShortlists = dataService.subscribeStudentShortlists(user.uid, (list) => {
      if (active) setMyShortlists(list);
    });
    return () => {
      active = false;
      unsubApps();
      unsubShortlists();
    };
  }, [user?.uid, user?.role]);

  const applicationsByOppId = useMemo(() => {
    const map = new Map<string, JobApplication>();
    for (const app of myApplications) {
      map.set(app.opportunityId, app);
    }
    return map;
  }, [myApplications]);

  const filteredOpps = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return opps.filter((o) => {
      if (workModeFilter !== 'All' && o.locationType !== workModeFilter) return false;
      if (employmentFilter !== 'All' && (o.employmentType || 'Internship') !== employmentFilter) {
        return false;
      }
      if (!q) return true;
      return (
        o.title.toLowerCase().includes(q) ||
        o.companyName.toLowerCase().includes(q) ||
        (o.location || '').toLowerCase().includes(q) ||
        o.description.toLowerCase().includes(q) ||
        (o.requiredSkills || []).some((s) => s.toLowerCase().includes(q))
      );
    });
  }, [opps, searchQuery, workModeFilter, employmentFilter]);

  const filteredMyApps = useMemo(() => {
    if (appStatusFilter === 'All') return myApplications;
    return myApplications.filter((a) => a.status === appStatusFilter);
  }, [myApplications, appStatusFilter]);

  const openJobDetails = (opp: RecruitmentOpportunity) => {
    setSelectedOpp(opp);
    setShowApplyForm(false);
    setApplyError('');
    setApplySuccess('');
  };

  const handleResumePdfSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    setApplyError('');
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      setApplyError('Only PDF files are accepted for direct resume upload. Or paste a Google Drive / PDF URL.');
      return;
    }
    if (file.size > 350 * 1024) {
      setApplyError('Uploaded PDF must be 350 KB or smaller. For larger resumes, paste a shareable https:// link instead.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const check = normalizeResumeInput(result);
      if (!check.valid || !check.normalizedUrl) {
        setApplyError(check.reason || 'Unable to process PDF file.');
        return;
      }
      setResumeUrlInput(check.normalizedUrl);
      setResumeFileName(file.name);
    };
    reader.onerror = () => {
      setApplyError('Failed to read the selected PDF file.');
    };
    reader.readAsDataURL(file);
  };

  const handleSubmitInternalApplication = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !selectedOpp || submittingApp) return;
    setApplyError('');
    setApplySuccess('');

    if (resumeUrlInput.trim()) {
      const resumeCheck = normalizeResumeInput(resumeUrlInput);
      if (!resumeCheck.valid) {
        setApplyError(resumeCheck.reason || 'Enter a valid https:// resume URL or upload a small PDF.');
        return;
      }
    }
    if (portfolioUrlInput.trim()) {
      const portCheck = normalizeAndValidateExternalUrl(portfolioUrlInput);
      if (!portCheck.valid) {
        setApplyError(portCheck.reason || 'Portfolio URL must start with https:// or http://.');
        return;
      }
    }
    if (!coverMessageInput.trim()) {
      setApplyError('Please write a short cover message explaining why you are a strong fit.');
      return;
    }

    setSubmittingApp(true);
    try {
      const created = await dataService.submitJobApplication({
        opportunity: selectedOpp,
        student: user,
        studentPhone: phoneInput.trim() || undefined,
        resumeUrl: resumeUrlInput.trim() || undefined,
        resumeFileName: resumeFileName || undefined,
        portfolioUrl: portfolioUrlInput.trim() || undefined,
        githubProfileUrl: githubUrlInput.trim() || undefined,
        linkedinProfileUrl: linkedinUrlInput.trim() || undefined,
        coverMessage: coverMessageInput.trim(),
        progress: user.progress,
      });

      if (resumeUrlInput.trim().startsWith('http') && user.resumeUrl !== resumeUrlInput.trim()) {
        updateLocalUser({ ...user, resumeUrl: resumeUrlInput.trim() });
      }

      setMyApplications((prev) => [created, ...prev.filter((a) => a.id !== created.id)]);
      setShowApplyForm(false);
      setCoverMessageInput('');
      setApplySuccess(
        `Application submitted to ${selectedOpp.companyName} for "${selectedOpp.title}". Track updates in My Applications.`
      );
    } catch (err: any) {
      setApplyError(err?.message || 'Unable to submit your application.');
    } finally {
      setSubmittingApp(false);
    }
  };

  // RENDER JOB DETAILS VIEW
  if (section === 'browse' && selectedOpp) {
    const existingApp = applicationsByOppId.get(selectedOpp.id);
    const safeExternalHref = getSafeExternalHref(selectedOpp.externalApplicationUrl);
    const safeCompanySite = getSafeExternalHref(selectedOpp.companyWebsite);
    const deadlinePassed = isOpportunityDeadlineExpired(selectedOpp.deadline);
    const allowsInternal = selectedOpp.applicationMethod !== 'external';
    const allowsExternal =
      Boolean(safeExternalHref) && selectedOpp.applicationMethod !== 'internal';

    return (
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-5 animate-fadeIn">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setSelectedOpp(null)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white border border-[#E0DFDC] hover:bg-slate-50 text-xs font-semibold text-[#191919] cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Opportunities
          </button>

          {isStudentApplicant && (
            <button
              type="button"
              onClick={() => {
                setSelectedOpp(null);
                setSection('applications');
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white border border-[#E0DFDC] hover:bg-slate-50 text-xs font-semibold text-[#0A66C2] cursor-pointer"
            >
              <ClipboardList className="w-4 h-4" />
              My Applications ({myApplications.length})
            </button>
          )}
        </div>

        {/* Role Hero Card */}
        <div className="vi-card rounded-2xl p-6 sm:p-7 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="flex items-start gap-4">
              <CompanyLogoBadge
                name={selectedOpp.companyName}
                logoUrl={selectedOpp.companyLogoUrl}
                size="lg"
              />
              <div>
                <h1 className="text-xl sm:text-2xl font-extrabold text-[#191919] leading-snug">
                  {selectedOpp.title}
                </h1>
                <div className="flex flex-wrap items-center gap-2 mt-1 text-xs">
                  <span className="font-bold text-[#0A66C2]">{selectedOpp.companyName}</span>
                  {selectedOpp.companyVerified !== false && (
                    <span className="inline-flex items-center gap-1 text-[#057642] font-semibold">
                      <BadgeCheck className="w-4 h-4" /> Verified Partner
                    </span>
                  )}
                  {selectedOpp.companyIndustry && (
                    <span className="text-slate-500">· {selectedOpp.companyIndustry}</span>
                  )}
                </div>
              </div>
            </div>

            {existingApp && (
              <span
                className={`px-3 py-1 rounded-full text-xs font-bold uppercase whitespace-nowrap ${
                  getStatusAppearance(existingApp.status).badge
                }`}
              >
                {getStatusAppearance(existingApp.status).label}
              </span>
            )}
          </div>

          {/* Clean Structured Facts Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 pt-4 border-t border-slate-100 text-xs">
            <div className="bg-slate-50 rounded-xl border border-[#E0DFDC] p-3">
              <span className="text-[11px] text-slate-500 flex items-center gap-1">
                <MapPin className="w-3.5 h-3.5 text-[#0A66C2]" /> Location & Mode
              </span>
              <p className="font-bold text-[#191919] mt-1">
                {selectedOpp.locationType}
                {selectedOpp.location ? ` · ${selectedOpp.location}` : ''}
              </p>
            </div>
            <div className="bg-slate-50 rounded-xl border border-[#E0DFDC] p-3">
              <span className="text-[11px] text-slate-500 flex items-center gap-1">
                <Briefcase className="w-3.5 h-3.5 text-[#0A66C2]" /> Employment Type
              </span>
              <p className="font-bold text-[#191919] mt-1">
                {selectedOpp.employmentType || 'Internship'}
              </p>
            </div>
            <div className="bg-slate-50 rounded-xl border border-[#E0DFDC] p-3">
              <span className="text-[11px] text-slate-500 flex items-center gap-1">
                <Wallet className="w-3.5 h-3.5 text-[#057642]" /> Salary / Stipend
              </span>
              <p className="font-bold text-[#191919] mt-1 tabular-nums">
                {selectedOpp.stipendOrSalary || 'Competitive'}
              </p>
            </div>
            <div className="bg-slate-50 rounded-xl border border-[#E0DFDC] p-3">
              <span className="text-[11px] text-slate-500 flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-[#0A66C2]" /> Deadline
              </span>
              <p className="font-bold text-[#191919] mt-1 tabular-nums">
                {selectedOpp.deadline || 'Open'}
              </p>
            </div>
            {selectedOpp.duration && (
              <div className="bg-slate-50 rounded-xl border border-[#E0DFDC] p-3">
                <span className="text-[11px] text-slate-500 flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-[#0A66C2]" /> Duration
                </span>
                <p className="font-bold text-[#191919] mt-1">{selectedOpp.duration}</p>
              </div>
            )}
            {selectedOpp.workingHours && (
              <div className="bg-slate-50 rounded-xl border border-[#E0DFDC] p-3">
                <span className="text-[11px] text-slate-500 flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-[#0A66C2]" /> Working Hours
                </span>
                <p className="font-bold text-[#191919] mt-1">{selectedOpp.workingHours}</p>
              </div>
            )}
            {selectedOpp.openPositions && selectedOpp.openPositions > 0 && (
              <div className="bg-slate-50 rounded-xl border border-[#E0DFDC] p-3">
                <span className="text-[11px] text-slate-500 flex items-center gap-1">
                  <Users className="w-3.5 h-3.5 text-[#0A66C2]" /> Open Positions
                </span>
                <p className="font-bold text-[#191919] mt-1 tabular-nums">
                  {selectedOpp.openPositions}
                </p>
              </div>
            )}
          </div>

          {/* Primary Application CTA Bar */}
          <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center gap-3">
            {deadlinePassed ? (
              <div className="px-4 py-2 rounded-full bg-slate-100 text-slate-600 text-xs font-semibold">
                Applications Closed (Deadline Passed)
              </div>
            ) : (
              <>
                {allowsInternal && isStudentApplicant && (
                  existingApp ? (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedOpp(null);
                        setSection('applications');
                      }}
                      className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full bg-emerald-50 border border-emerald-200 text-[#057642] text-xs font-bold cursor-pointer"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      Applied ({existingApp.status}) — View in My Applications
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setShowApplyForm((v) => !v)}
                      className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-semibold cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                      {showApplyForm ? 'Hide Application Form' : 'Apply with VirIntern Account'}
                    </button>
                  )
                )}

                {allowsExternal && safeExternalHref && (
                  <a
                    href={safeExternalHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full border border-[#0A66C2] text-[#0A66C2] hover:bg-[#EEF3F8] text-xs font-semibold"
                  >
                    Apply on Company Website
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}

                {!isStudentApplicant && !allowsExternal && (
                  <span className="text-xs text-slate-500">
                    Sign in with a student account to submit an application.
                  </span>
                )}
              </>
            )}
          </div>

          {applySuccess && (
            <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-800">
              <span className="font-semibold">{applySuccess}</span>
              <button
                type="button"
                onClick={() => {
                  setSelectedOpp(null);
                  setSection('applications');
                }}
                className="font-bold text-[#057642] underline cursor-pointer"
              >
                Open My Applications →
              </button>
            </div>
          )}

          {applyError && (
            <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
              {applyError}
            </div>
          )}

          {/* Internal Application Form */}
          {showApplyForm && isStudentApplicant && !existingApp && !deadlinePassed && (
            <form
              onSubmit={handleSubmitInternalApplication}
              className="bg-slate-50 rounded-2xl border border-[#DCE6F2] p-5 space-y-4 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-extrabold text-sm text-[#191919]">
                    Apply for {selectedOpp.title}
                  </h2>
                  <p className="text-[#666666] mt-0.5">
                    Applying as <strong>{user?.name}</strong> ({user?.email})
                    {user?.selectedDomain ? ` · ${user.selectedDomain}` : ''}
                    {user?.progress !== undefined ? ` · ${user.progress}% Track Progress` : ''}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Phone Number (Optional)
                  </label>
                  <input
                    type="tel"
                    maxLength={32}
                    value={phoneInput}
                    onChange={(e) => setPhoneInput(e.target.value)}
                    placeholder="+91 98765 43210"
                    className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC] bg-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Portfolio Website (Optional)
                  </label>
                  <input
                    type="url"
                    maxLength={512}
                    value={portfolioUrlInput}
                    onChange={(e) => setPortfolioUrlInput(e.target.value)}
                    placeholder="https://yourportfolio.dev"
                    className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC] bg-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    GitHub Profile URL
                  </label>
                  <input
                    type="url"
                    maxLength={512}
                    value={githubUrlInput}
                    onChange={(e) => setGithubUrlInput(e.target.value)}
                    placeholder="https://github.com/username"
                    className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC] bg-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    LinkedIn Profile URL
                  </label>
                  <input
                    type="url"
                    maxLength={512}
                    value={linkedinUrlInput}
                    onChange={(e) => setLinkedinUrlInput(e.target.value)}
                    placeholder="https://linkedin.com/in/username"
                    className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC] bg-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Resume Link (https:// Google Drive, Notion, PDF URL)
                  </label>
                  <input
                    type="text"
                    value={resumeUrlInput.startsWith('data:') ? '' : resumeUrlInput}
                    onChange={(e) => {
                      setResumeUrlInput(e.target.value);
                      setResumeFileName('');
                    }}
                    placeholder={
                      resumeFileName
                        ? `Attached PDF: ${resumeFileName}`
                        : 'https://drive.google.com/file/d/...'
                    }
                    className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC] bg-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Or Upload Resume PDF (max 350 KB)
                  </label>
                  <label className="w-full px-3 py-2 rounded-xl border border-dashed border-[#0A66C2] bg-white hover:bg-blue-50/40 text-[#0A66C2] font-semibold flex items-center justify-center gap-1.5 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span className="truncate">
                      {resumeFileName || 'Choose PDF File'}
                    </span>
                    <input
                      type="file"
                      accept="application/pdf,.pdf"
                      onChange={handleResumePdfSelect}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Cover Message / Statement of Interest *
                </label>
                <textarea
                  rows={4}
                  required
                  maxLength={4000}
                  value={coverMessageInput}
                  onChange={(e) => setCoverMessageInput(e.target.value)}
                  placeholder="Highlight relevant VirIntern projects, skills, and why you are excited about this role..."
                  className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC] bg-white"
                />
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowApplyForm(false)}
                  className="px-4 py-2 rounded-full border border-[#E0DFDC] bg-white text-slate-700 font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingApp}
                  className="px-5 py-2.5 rounded-full bg-[#0A66C2] hover:bg-[#004182] disabled:opacity-60 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  {submittingApp ? 'Submitting Application...' : 'Submit Application'}
                </button>
              </div>
            </form>
          )}
        </div>

        {/* Structured Details & Company Overview */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="lg:col-span-2 bg-white rounded-2xl border border-[#E0DFDC] p-6 space-y-6 text-sm">
            <div>
              <h2 className="text-base font-extrabold text-[#191919] mb-2">Job Description</h2>
              <p className="text-xs sm:text-sm text-[#444444] whitespace-pre-wrap leading-relaxed">
                {selectedOpp.description}
              </p>
            </div>

            {selectedOpp.responsibilities && selectedOpp.responsibilities.length > 0 && (
              <div className="pt-4 border-t border-slate-100">
                <h2 className="text-base font-extrabold text-[#191919] mb-2.5">
                  Roles & Responsibilities
                </h2>
                <ul className="space-y-1.5 text-xs sm:text-sm text-[#444444] list-disc pl-5">
                  {selectedOpp.responsibilities.map((item, idx) => (
                    <li key={idx} className="leading-relaxed">
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {selectedOpp.qualifications && selectedOpp.qualifications.length > 0 && (
              <div className="pt-4 border-t border-slate-100">
                <h2 className="text-base font-extrabold text-[#191919] mb-2.5">
                  Qualifications & Eligibility
                </h2>
                <ul className="space-y-1.5 text-xs sm:text-sm text-[#444444] list-disc pl-5">
                  {selectedOpp.qualifications.map((item, idx) => (
                    <li key={idx} className="leading-relaxed">
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {selectedOpp.requiredSkills && selectedOpp.requiredSkills.length > 0 && (
              <div className="pt-4 border-t border-slate-100">
                <h2 className="text-base font-extrabold text-[#191919] mb-2.5">
                  Required Skills
                </h2>
                <div className="flex flex-wrap gap-2">
                  {selectedOpp.requiredSkills.map((sk) => (
                    <span
                      key={sk}
                      className="px-3 py-1 rounded-lg bg-[#EEF3F8] text-[#0A66C2] text-xs font-semibold"
                    >
                      {sk}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {selectedOpp.selectionProcess && (
              <div className="pt-4 border-t border-slate-100">
                <h2 className="text-base font-extrabold text-[#191919] mb-2">
                  Selection Process
                </h2>
                <p className="text-xs sm:text-sm text-[#444444] whitespace-pre-wrap leading-relaxed">
                  {selectedOpp.selectionProcess}
                </p>
              </div>
            )}
          </div>

          {/* Company Information Panel */}
          <div className="bg-white rounded-2xl border border-[#E0DFDC] p-6 space-y-4 h-fit text-xs">
            <div className="flex items-center gap-3">
              <Building2 className="w-5 h-5 text-[#0A66C2] shrink-0" />
              <h2 className="text-base font-extrabold text-[#191919]">About {selectedOpp.companyName}</h2>
            </div>
            {selectedOpp.companyDescription ? (
              <p className="text-[#444444] leading-relaxed whitespace-pre-wrap">
                {selectedOpp.companyDescription}
              </p>
            ) : (
              <p className="text-slate-500">
                Verified VirIntern corporate hiring partner posting vetted roles for certified talent.
              </p>
            )}
            <div className="space-y-2 pt-3 border-t border-slate-100 text-slate-600">
              {selectedOpp.companyIndustry && (
                <p>
                  <strong className="text-[#191919]">Industry:</strong> {selectedOpp.companyIndustry}
                </p>
              )}
              {selectedOpp.location && (
                <p>
                  <strong className="text-[#191919]">Location:</strong> {selectedOpp.location}
                </p>
              )}
              {safeCompanySite && (
                <a
                  href={safeCompanySite}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[#0A66C2] font-semibold hover:underline break-all"
                >
                  <Globe className="w-3.5 h-3.5 shrink-0" />
                  Visit Company Website
                  <ExternalLink className="w-3 h-3 shrink-0" />
                </a>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6 animate-fadeIn">
      {/* Top Header & Sub-Navigation */}
      <div className="vi-card rounded-2xl p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight flex items-center gap-2">
            <Briefcase className="w-6 h-6 text-[#0A66C2]" />
            Partner Job Opportunities
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Discover vetted internships and entry-level roles from verified VirIntern hiring partners.
          </p>
        </div>

        {isStudentApplicant && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setSelectedOpp(null);
                setSection('browse');
              }}
              className={`px-4 py-2 rounded-full text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                section === 'browse'
                  ? 'bg-[#0A66C2] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              Browse Opportunities ({opps.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedOpp(null);
                setSection('applications');
              }}
              className={`px-4 py-2 rounded-full text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition-colors ${
                section === 'applications'
                  ? 'bg-[#0A66C2] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <ClipboardList className="w-3.5 h-3.5" />
              My Applications ({myApplications.length})
            </button>
          </div>
        )}
      </div>

      {loadError && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
          {loadError}
        </div>
      )}

      {/* BROWSE OPPORTUNITIES */}
      {section === 'browse' && (
        <>
          <div className="bg-white rounded-2xl border border-[#E0DFDC] p-4 flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by job title, company, skill, or city..."
                className="w-full pl-9 pr-3 py-2 rounded-full border border-[#E0DFDC] text-xs"
              />
            </div>

            <select
              value={workModeFilter}
              onChange={(e) => setWorkModeFilter(e.target.value as any)}
              className="px-3 py-2 rounded-full border border-[#E0DFDC] text-xs bg-white"
            >
              <option value="All">All Work Modes</option>
              <option value="Remote">Remote</option>
              <option value="Hybrid">Hybrid</option>
              <option value="On-site">On-site</option>
            </select>

            <select
              value={employmentFilter}
              onChange={(e) => setEmploymentFilter(e.target.value as any)}
              className="px-3 py-2 rounded-full border border-[#E0DFDC] text-xs bg-white"
            >
              <option value="All">All Types</option>
              <option value="Internship">Internship</option>
              <option value="Internship-to-Hire">Internship-to-Hire</option>
              <option value="Full-time">Full-time</option>
              <option value="Part-time">Part-time</option>
              <option value="Contract">Contract</option>
            </select>
          </div>

          {filteredOpps.length === 0 ? (
            <div className="bg-white rounded-2xl border border-[#E0DFDC] p-12 text-center text-sm text-slate-500">
              {opps.length === 0
                ? 'No approved partner opportunities are currently posted. Check back soon!'
                : 'No opportunities match your search filters.'}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredOpps.map((o) => {
                const existingApp = applicationsByOppId.get(o.id);
                const deadlineExpired = isOpportunityDeadlineExpired(o.deadline);

                return (
                  <article
                    key={o.id}
                    className="vi-card-interactive rounded-2xl p-5 flex flex-col justify-between gap-4 text-xs"
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3">
                          <CompanyLogoBadge name={o.companyName} logoUrl={o.companyLogoUrl} />
                          <div>
                            <h2 className="font-bold text-base text-[#191919] leading-snug">
                              {o.title}
                            </h2>
                            <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                              <span className="font-semibold text-[#0A66C2]">{o.companyName}</span>
                              {o.companyVerified !== false && (
                                <span className="inline-flex items-center gap-0.5 text-[#057642] font-semibold">
                                  <BadgeCheck className="w-3.5 h-3.5" />
                                  <span>Verified</span>
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        {existingApp ? (
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase whitespace-nowrap ${
                              getStatusAppearance(existingApp.status).badge
                            }`}
                          >
                            {getStatusAppearance(existingApp.status).label}
                          </span>
                        ) : deadlineExpired ? (
                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase bg-slate-100 text-slate-500 whitespace-nowrap">
                            Closed
                          </span>
                        ) : null}
                      </div>

                      {/* Clean inline metadata row (zero-pill clutter) */}
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-slate-600 font-medium">
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5 text-slate-400" />
                          {o.location ? `${o.location} (${o.locationType})` : o.locationType}
                        </span>
                        <span className="text-slate-300">·</span>
                        <span className="inline-flex items-center gap-1">
                          <Layers className="w-3.5 h-3.5 text-slate-400" />
                          {o.employmentType || 'Internship'}
                        </span>
                        <span className="text-slate-300">·</span>
                        <span className="inline-flex items-center gap-1 tabular-nums text-[#191919] font-semibold">
                          <Wallet className="w-3.5 h-3.5 text-[#057642]" />
                          {o.stipendOrSalary || 'Competitive'}
                        </span>
                      </div>

                      <p className="text-[#666666] line-clamp-2 leading-relaxed">
                        {o.description}
                      </p>
                    </div>

                    <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
                      <span className="text-[11px] text-slate-500 inline-flex items-center gap-1 tabular-nums">
                        <Calendar className="w-3.5 h-3.5 text-slate-400" />
                        Deadline: {o.deadline || 'Open'}
                      </span>
                      <button
                        type="button"
                        onClick={() => openJobDetails(o)}
                        className="px-4 py-1.5 rounded-full bg-[#0A66C2] hover:bg-[#004182] text-white font-semibold text-xs cursor-pointer whitespace-nowrap"
                      >
                        View Details
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* MY APPLICATIONS DASHBOARD */}
      {section === 'applications' && isStudentApplicant && (
        <div className="space-y-4">
          {(() => {
            const activeShortlists = myShortlists.filter(
              (s) => String(s.status || '').toLowerCase() !== 'rejected'
            );
            const directOnlyShortlists = activeShortlists.filter(
              (s) => !s.applicationId || !myApplications.some((a) => a.id === s.applicationId)
            );
            const shortlistedAppsCount = myApplications.filter(
              (a) => a.status === 'Shortlisted' || a.status === 'Interview Scheduled'
            ).length;
            return (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="bg-white rounded-2xl border border-[#E0DFDC] p-4">
                    <p className="text-xs text-[#666666] font-medium">Total Applications</p>
                    <p className="text-2xl font-extrabold text-[#191919] mt-1 tabular-nums">
                      {myApplications.length}
                    </p>
                  </div>
                  <div className="bg-white rounded-2xl border border-[#E0DFDC] p-4">
                    <p className="text-xs text-[#666666] font-medium">Shortlisted / Interviews</p>
                    <p className="text-2xl font-extrabold text-[#0A66C2] mt-1 tabular-nums">
                      {shortlistedAppsCount + directOnlyShortlists.length}
                    </p>
                  </div>
                  <div className="bg-white rounded-2xl border border-[#E0DFDC] p-4">
                    <p className="text-xs text-[#666666] font-medium">Offers / Selected</p>
                    <p className="text-2xl font-extrabold text-[#057642] mt-1 tabular-nums">
                      {myApplications.filter((a) => a.status === 'Selected').length}
                    </p>
                  </div>
                </div>

                {activeShortlists.length > 0 && (
                  <div className="bg-white rounded-2xl border border-[#B8D4F1] p-4 sm:p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="text-sm font-bold text-[#191919] flex items-center gap-1.5">
                          <BadgeCheck className="w-4 h-4 text-[#0A66C2]" />
                          Shortlisted by Partner Companies
                        </h2>
                        <p className="text-xs text-[#666666]">
                          Real-time shortlists synced from Applications, Talent Discovery, and Leaderboard
                        </p>
                      </div>
                      <span className="px-2.5 py-1 rounded-full bg-blue-50 text-[#0A66C2] text-xs font-bold tabular-nums">
                        {activeShortlists.length} Active
                      </span>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {activeShortlists.map((s) => {
                        const rawStatus = String(s.status || 'Shortlisted');
                        const displayStatus =
                          rawStatus === 'shortlisted'
                            ? 'Shortlisted'
                            : rawStatus === 'under_review'
                            ? 'Under Review'
                            : rawStatus === 'contacted'
                            ? 'Contacted'
                            : rawStatus === 'hired'
                            ? 'Hired'
                            : rawStatus;
                        const sourceLabel =
                          s.source === 'leaderboard'
                            ? 'Leaderboard'
                            : s.source === 'application'
                            ? 'Application'
                            : 'Talent Discovery';
                        return (
                          <div
                            key={s.id}
                            className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 flex items-start justify-between gap-3 text-xs"
                          >
                            <div className="min-w-0 space-y-1">
                              <p className="font-bold text-sm text-[#191919] truncate">
                                {s.opportunityTitle || s.roleOrOpportunityTitle}
                              </p>
                              <p className="font-semibold text-[#0A66C2] truncate">
                                {s.companyName}
                              </p>
                              <p className="text-[11px] text-slate-500 tabular-nums">
                                {sourceLabel} · Updated{' '}
                                {new Date(s.updatedAt || s.createdAt).toLocaleDateString()}
                              </p>
                            </div>
                            <span className="px-2.5 py-1 rounded-full bg-blue-100 text-[#0A66C2] text-[10px] font-bold uppercase whitespace-nowrap shrink-0">
                              {displayStatus}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </>
            );
          })()}

          <div className="bg-white rounded-2xl border border-[#E0DFDC] p-4 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs font-bold text-[#191919]">Filter by Status:</span>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  'All',
                  'Applied',
                  'Under Review',
                  'Shortlisted',
                  'Interview Scheduled',
                  'Selected',
                  'Rejected',
                ] as const
              ).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setAppStatusFilter(st)}
                  className={`px-3 py-1 rounded-full text-xs font-semibold cursor-pointer whitespace-nowrap ${
                    appStatusFilter === st
                      ? 'bg-[#0A66C2] text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>

          {filteredMyApps.length === 0 ? (
            <div className="bg-white rounded-2xl border border-[#E0DFDC] p-12 text-center space-y-3">
              <ClipboardList className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="text-sm font-semibold text-[#191919]">
                {myApplications.length === 0
                  ? 'You have not submitted any job applications yet.'
                  : 'No applications match this status filter.'}
              </p>
              <button
                type="button"
                onClick={() => setSection('browse')}
                className="px-5 py-2 rounded-full bg-[#0A66C2] text-white text-xs font-semibold cursor-pointer"
              >
                Explore Approved Opportunities
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredMyApps.map((app) => {
                const statusInfo = getStatusAppearance(app.status);
                const isExpanded = expandedAppId === app.id;
                const linkedOpp = opps.find((o) => o.id === app.opportunityId);

                return (
                  <div
                    key={app.id}
                    className="bg-white rounded-2xl border border-[#E0DFDC] p-5 space-y-3 text-xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h3 className="font-bold text-base text-[#191919]">
                          {app.opportunityTitle}
                        </h3>
                        <p className="text-[#0A66C2] font-semibold mt-0.5">
                          {app.companyName}
                        </p>
                        <p className="text-slate-500 mt-1 tabular-nums">
                          Applied on {new Date(app.appliedAt).toLocaleDateString()} · Last updated{' '}
                          {new Date(app.updatedAt).toLocaleDateString()}
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        <span
                          className={`px-3 py-1 rounded-full text-[11px] font-bold uppercase ${statusInfo.badge}`}
                        >
                          {statusInfo.label}
                        </span>
                      </div>
                    </div>

                    {/* Interview & Recruiter Updates */}
                    {(app.interviewScheduledAt || app.interviewDetails || app.companyNotes) && (
                      <div className="p-3.5 rounded-xl bg-indigo-50/60 border border-indigo-200 space-y-1.5 text-indigo-950">
                        {app.interviewScheduledAt && (
                          <p className="font-bold flex items-center gap-1.5">
                            <Calendar className="w-3.5 h-3.5 text-indigo-700" />
                            Interview Scheduled: {new Date(app.interviewScheduledAt).toLocaleString()}
                          </p>
                        )}
                        {app.interviewDetails && (
                          <p className="whitespace-pre-wrap leading-relaxed">
                            <strong>Interview Details:</strong> {app.interviewDetails}
                          </p>
                        )}
                        {app.companyNotes && (
                          <p className="whitespace-pre-wrap leading-relaxed">
                            <strong>Recruiter Update:</strong> {app.companyNotes}
                          </p>
                        )}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => setExpandedAppId(isExpanded ? null : app.id)}
                        className="font-semibold text-[#0A66C2] hover:underline cursor-pointer"
                      >
                        {isExpanded ? 'Hide Submitted Details' : 'View Submitted Application Details'}
                      </button>

                      {linkedOpp && (
                        <button
                          type="button"
                          onClick={() => {
                            setSection('browse');
                            openJobDetails(linkedOpp);
                          }}
                          className="px-3.5 py-1.5 rounded-full border border-[#E0DFDC] hover:bg-slate-50 font-semibold text-[#191919] cursor-pointer"
                        >
                          View Job Listing
                        </button>
                      )}
                    </div>

                    {isExpanded && (
                      <div className="bg-slate-50 rounded-xl border border-[#E0DFDC] p-4 space-y-2.5">
                        <div className="flex flex-wrap gap-3 text-[11px] text-slate-600">
                          {app.studentDomain && (
                            <span className="inline-flex items-center gap-1">
                              <GraduationCap className="w-3.5 h-3.5 text-[#0A66C2]" />
                              {app.studentDomain}
                            </span>
                          )}
                          {app.progress !== undefined && (
                            <span className="font-semibold text-[#057642] tabular-nums">
                              VirIntern Progress: {app.progress}%
                            </span>
                          )}
                        </div>
                        <div>
                          <p className="font-bold text-[#191919] mb-1">Cover Message</p>
                          <p className="text-slate-700 whitespace-pre-wrap leading-relaxed">
                            {app.coverMessage}
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-2 pt-1">
                          {app.resumeUrl && (() => {
                            const check = normalizeResumeInput(app.resumeUrl);
                            if (!check.valid || !check.normalizedUrl) return null;
                            if (check.isDataUri) {
                              return (
                                <a
                                  href={check.normalizedUrl}
                                  download={app.resumeFileName || 'resume.pdf'}
                                  className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-white border border-[#E0DFDC] text-[#0A66C2] font-semibold"
                                >
                                  <FileText className="w-3.5 h-3.5" />
                                  Download Submitted Resume PDF
                                </a>
                              );
                            }
                            return (
                              <a
                                href={check.normalizedUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-white border border-[#E0DFDC] text-[#0A66C2] font-semibold"
                              >
                                <FileText className="w-3.5 h-3.5" />
                                Submitted Resume <ExternalLink className="w-3 h-3" />
                              </a>
                            );
                          })()}
                          {getSafeExternalHref(app.portfolioUrl) && (
                            <a
                              href={getSafeExternalHref(app.portfolioUrl)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-white border border-[#E0DFDC] text-[#191919] font-semibold"
                            >
                              Portfolio <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                          {getSafeExternalHref(app.githubProfileUrl) && (
                            <a
                              href={getSafeExternalHref(app.githubProfileUrl)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-white border border-[#E0DFDC] text-[#191919] font-semibold"
                            >
                              GitHub <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                          {getSafeExternalHref(app.linkedinProfileUrl) && (
                            <a
                              href={getSafeExternalHref(app.linkedinProfileUrl)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-white border border-[#E0DFDC] text-[#191919] font-semibold"
                            >
                              LinkedIn <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
