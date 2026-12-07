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
  XCircle,
  AlertTriangle,
  RefreshCw,
  ShieldAlert,
  Globe,
  Phone,
  MapPin,
  FileText,
  Lock,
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
  const { user, refreshUser } = useAuth();
  const [company, setCompany] = useState<CompanyProfile | null>(null);
  const [loadingCompany, setLoadingCompany] = useState(true);
  const [companyError, setCompanyError] = useState<string | null>(null);
  const [refreshingStatus, setRefreshingStatus] = useState(false);

  const [candidates, setCandidates] = useState<CandidateProfileView[]>([]);
  const [shortlists, setShortlists] = useState<ShortlistRecord[]>([]);
  const [opportunities, setOpportunities] = useState<RecruitmentOpportunity[]>([]);
  const [tab, setTab] = useState<'talent' | 'shortlists' | 'opportunities'>('talent');
  const [search, setSearch] = useState('');
  const [minScore, setMinScore] = useState<number>(0);

  // Onboarding / Resubmission form
  const [compName, setCompName] = useState('');
  const [officialEmail, setOfficialEmail] = useState(user?.email || '');
  const [industry, setIndustry] = useState('Software & Technology');
  const [location, setLocation] = useState('');
  const [registrationNumber, setRegistrationNumber] = useState('');
  const [companySize, setCompanySize] = useState('11-50 employees');
  const [website, setWebsite] = useState('');
  const [contactPerson, setContactPerson] = useState(user?.name || '');
  const [contactPhone, setContactPhone] = useState('');
  const [designation, setDesignation] = useState('Talent Acquisition Lead');
  const [verificationDocumentUrl, setVerificationDocumentUrl] = useState('');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [submitSuccess, setSubmitSuccess] = useState('');
  const [editingResubmit, setEditingResubmit] = useState(false);

  // New Opportunity form
  const [oppTitle, setOppTitle] = useState('');
  const [oppDesc, setOppDesc] = useState('');
  const [oppLocationType, setOppLocationType] = useState<'Remote' | 'Hybrid' | 'On-site'>('Remote');
  const [oppStipend, setOppStipend] = useState('');
  const [submittingOpp, setSubmittingOpp] = useState(false);
  const [actionError, setActionError] = useState('');
  const [actionNotice, setActionNotice] = useState('');

  useEffect(() => {
    if (!user?.email) return;
    setOfficialEmail((prev) => prev || user.email);
    setContactPerson((prev) => prev || user.name || '');
  }, [user?.email, user?.name]);

  const stableCompanyId = user?.companyId || user?.uid || '';

  // Real-time subscription to the company's verification document
  useEffect(() => {
    if (!stableCompanyId) {
      setCompany(null);
      setLoadingCompany(false);
      return;
    }
    let active = true;
    setLoadingCompany(true);
    setCompanyError(null);

    const unsubComp = dataService.subscribeCompany(
      stableCompanyId,
      (comp) => {
        if (!active) return;
        setCompany(comp);
        setLoadingCompany(false);
      },
      (err) => {
        if (!active) return;
        setCompanyError(err?.message || 'Unable to load company verification status.');
        setLoadingCompany(false);
      }
    );

    return () => {
      active = false;
      unsubComp();
    };
  }, [stableCompanyId]);

  const isApprovedCompany = company?.verificationStatus === 'approved';
  const resolvedApprovedCompanyId = company?.id || stableCompanyId;

  // Strictly gate candidate discovery, shortlists, and opportunities behind approved status
  useEffect(() => {
    if (!user?.uid || !company || !isApprovedCompany || !resolvedApprovedCompanyId) {
      setCandidates([]);
      setShortlists([]);
      setOpportunities([]);
      return;
    }

    let active = true;
    const companyId = resolvedApprovedCompanyId;
    const unsubCand = dataService.subscribeCandidates((list) => {
      if (active) setCandidates(list);
    });
    const unsubShort = dataService.subscribeShortlists(companyId, (list) => {
      if (active) setShortlists(list);
    });
    const unsubOpp = dataService.subscribeOpportunities(
      (list) => {
        if (active) setOpportunities(list.filter((o) => o.companyId === companyId));
      },
      {
        companyId,
        onError: (err) => {
          if (active) setActionError(err?.message || 'Unable to sync posted opportunities.');
        },
      }
    );

    return () => {
      active = false;
      unsubCand();
      unsubShort();
      unsubOpp();
    };
  }, [user?.uid, resolvedApprovedCompanyId, isApprovedCompany]);

  const beginResubmission = (existing: CompanyProfile) => {
    setCompName(existing.name || '');
    setOfficialEmail(existing.officialEmail || user?.email || '');
    setIndustry(existing.industry || 'Software & Technology');
    setLocation(existing.location || '');
    setRegistrationNumber(existing.registrationNumber || '');
    setCompanySize(existing.companySize || '11-50 employees');
    setWebsite(existing.website || '');
    setContactPerson(existing.contactPerson || user?.name || '');
    setContactPhone(existing.contactPhone || '');
    setDesignation(existing.designation || 'Talent Acquisition Lead');
    setVerificationDocumentUrl(existing.verificationDocumentUrl || '');
    setDescription(existing.description || '');
    setSubmitError('');
    setSubmitSuccess('');
    setEditingResubmit(true);
  };

  const handleRefreshStatus = async () => {
    if (!user?.uid) return;
    setRefreshingStatus(true);
    setCompanyError(null);
    try {
      const fresh = await dataService.getCompany(user.companyId || user.uid);
      setCompany(fresh);
    } catch (err: any) {
      setCompanyError(err?.message || 'Failed to refresh company status.');
    } finally {
      setRefreshingStatus(false);
    }
  };

  const handleRegisterCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || submitting) return;

    setSubmitError('');
    setSubmitSuccess('');

    if (
      !compName.trim() ||
      !officialEmail.trim() ||
      !industry.trim() ||
      !location.trim() ||
      !registrationNumber.trim() ||
      !contactPerson.trim() ||
      !contactPhone.trim() ||
      !designation.trim() ||
      !description.trim()
    ) {
      setSubmitError('Please fill in all required organization, registration, and contact details.');
      return;
    }

    setSubmitting(true);
    try {
      const now = new Date().toISOString();
      const saved = await dataService.saveCompany({
        id: user.uid,
        userId: user.uid,
        name: compName.trim(),
        officialEmail: officialEmail.trim().toLowerCase(),
        contactPerson: contactPerson.trim(),
        contactPhone: contactPhone.trim(),
        designation: designation.trim(),
        website: website.trim(),
        industry: industry.trim(),
        location: location.trim(),
        registrationNumber: registrationNumber.trim(),
        companySize,
        verificationDocumentUrl: verificationDocumentUrl.trim() || undefined,
        description: description.trim(),
        hiringRequirements: [],
        preferredSkills: [],
        submittedAt: now,
        createdAt: company?.createdAt || now,
        updatedAt: now,
      });
      setCompany(saved);
      setEditingResubmit(false);
      setSubmitSuccess(
        'Your company verification request has been submitted and is now awaiting VirIntern administrator approval.'
      );
      await refreshUser().catch(() => {});
    } catch (err: any) {
      setSubmitError(
        err?.message || 'Unable to submit company verification request. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleShortlist = async (c: CandidateProfileView) => {
    if (!company || !isApprovedCompany) return;
    setActionError('');
    setActionNotice('');
    try {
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
      setActionNotice(`${c.displayName} added to your shortlist.`);
    } catch (err: any) {
      setActionError(err?.message || 'Unable to shortlist candidate.');
    }
  };

  const handleCreateOpp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!company || !isApprovedCompany || !oppTitle.trim() || !oppDesc.trim() || submittingOpp) {
      return;
    }
    setActionError('');
    setActionNotice('');
    setSubmittingOpp(true);
    try {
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
      setActionNotice('Opportunity submitted for administrator moderation.');
    } catch (err: any) {
      setActionError(err?.message || 'Unable to post opportunity.');
    } finally {
      setSubmittingOpp(false);
    }
  };

  if (loadingCompany && !company) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-12 text-center">
        <div className="bg-white rounded-2xl border border-[#E0DFDC] p-8 space-y-3">
          <RefreshCw className="w-7 h-7 text-[#0A66C2] mx-auto animate-spin" />
          <p className="text-sm font-semibold text-[#191919]">
            Loading your company verification profile...
          </p>
          <p className="text-xs text-[#666666]">
            Syncing real-time status from VirIntern Registry.
          </p>
        </div>
      </div>
    );
  }

  // Show Registration or Rejected Resubmission Form
  if (!company || (company.verificationStatus === 'rejected' && editingResubmit)) {
    return (
      <div className="max-w-2xl mx-auto px-4 sm:px-6 py-8 animate-fadeIn">
        <form
          onSubmit={handleRegisterCompany}
          className="bg-white rounded-2xl border border-[#E0DFDC] p-6 sm:p-8 space-y-5"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-[#EEF3F8] flex items-center justify-center text-[#0A66C2]">
                <Building2 className="w-6 h-6" />
              </div>
              <div>
                <h1 className="text-xl font-extrabold text-[#191919]">
                  {editingResubmit
                    ? 'Update & Resubmit Company Verification'
                    : 'Register Your Organization'}
                </h1>
                <p className="text-xs text-[#666666]">
                  All corporate accounts are verified by VirIntern admins before unlocking talent
                  discovery and hiring tools.
                </p>
              </div>
            </div>
            {editingResubmit && (
              <button
                type="button"
                onClick={() => setEditingResubmit(false)}
                className="text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Cancel
              </button>
            )}
          </div>

          {editingResubmit && company?.rejectionReason && (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
              <p className="font-bold">Previous Admin Feedback:</p>
              <p>{company.rejectionReason}</p>
            </div>
          )}

          {companyError && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
              {companyError}
            </div>
          )}

          {submitError && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 flex items-start gap-2 text-xs text-red-700">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{submitError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Company Name *</label>
              <input
                type="text"
                required
                maxLength={200}
                value={compName}
                onChange={(e) => setCompName(e.target.value)}
                placeholder="e.g. Acme Labs Pvt Ltd"
                className="w-full px-3 py-2.5 rounded-xl border border-[#E0DFDC]"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Official Work Email *
              </label>
              <input
                type="email"
                required
                maxLength={254}
                value={officialEmail}
                onChange={(e) => setOfficialEmail(e.target.value)}
                placeholder="hr@company.com"
                className="w-full px-3 py-2.5 rounded-xl border border-[#E0DFDC]"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Industry *</label>
              <input
                type="text"
                required
                maxLength={120}
                value={industry}
                onChange={(e) => setIndustry(e.target.value)}
                placeholder="Software & Technology"
                className="w-full px-3 py-2.5 rounded-xl border border-[#E0DFDC]"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Location (City, Country) *
              </label>
              <input
                type="text"
                required
                maxLength={160}
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="e.g. Bengaluru, India"
                className="w-full px-3 py-2.5 rounded-xl border border-[#E0DFDC]"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Registration / CIN / GSTIN *
              </label>
              <input
                type="text"
                required
                maxLength={128}
                value={registrationNumber}
                onChange={(e) => setRegistrationNumber(e.target.value)}
                placeholder="e.g. U72900KA2021PTC123456"
                className="w-full px-3 py-2.5 rounded-xl border border-[#E0DFDC]"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Company Size</label>
              <select
                value={companySize}
                onChange={(e) => setCompanySize(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-[#E0DFDC] bg-white"
              >
                <option value="1-10 employees">1-10 employees</option>
                <option value="11-50 employees">11-50 employees</option>
                <option value="51-200 employees">51-200 employees</option>
                <option value="201-1000 employees">201-1000 employees</option>
                <option value="1000+ employees">1000+ employees</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Contact Person *</label>
              <input
                type="text"
                required
                maxLength={150}
                value={contactPerson}
                onChange={(e) => setContactPerson(e.target.value)}
                placeholder="Representative Full Name"
                className="w-full px-3 py-2.5 rounded-xl border border-[#E0DFDC]"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Designation *</label>
              <input
                type="text"
                required
                maxLength={120}
                value={designation}
                onChange={(e) => setDesignation(e.target.value)}
                placeholder="Talent Acquisition Lead"
                className="w-full px-3 py-2.5 rounded-xl border border-[#E0DFDC]"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Contact Phone *</label>
              <input
                type="tel"
                required
                maxLength={32}
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                placeholder="+91 98765 43210"
                className="w-full px-3 py-2.5 rounded-xl border border-[#E0DFDC]"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Company Website</label>
              <input
                type="url"
                maxLength={512}
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
                placeholder="https://company.com"
                className="w-full px-3 py-2.5 rounded-xl border border-[#E0DFDC]"
              />
            </div>
          </div>

          <div className="text-xs">
            <label className="block font-semibold text-slate-700 mb-1">
              Supporting Document / LinkedIn Company Page URL (Optional)
            </label>
            <input
              type="url"
              maxLength={2048}
              value={verificationDocumentUrl}
              onChange={(e) => setVerificationDocumentUrl(e.target.value)}
              placeholder="https://www.linkedin.com/company/your-company"
              className="w-full px-3 py-2.5 rounded-xl border border-[#E0DFDC]"
            />
          </div>

          <div className="text-xs">
            <label className="block font-semibold text-slate-700 mb-1">
              Company Overview & Hiring Goals *
            </label>
            <textarea
              rows={3}
              required
              maxLength={4000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe your company, active teams, and the intern or junior roles you plan to hire for..."
              className="w-full px-3 py-2.5 rounded-xl border border-[#E0DFDC]"
            />
          </div>

          <div className="flex items-center justify-between gap-3 pt-1">
            <span className="text-[11px] text-[#666666]">
              Status upon submission: <strong>Pending Admin Verification</strong>
            </span>
            <button
              type="submit"
              disabled={submitting}
              className="px-6 py-2.5 rounded-full bg-[#0A66C2] hover:bg-[#004182] disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
            >
              {submitting
                ? 'Submitting for Review...'
                : editingResubmit
                ? 'Resubmit for Verification'
                : 'Submit Verification Request'}
            </button>
          </div>
        </form>
      </div>
    );
  }

  // STRICT ACCESS GATE: Pending Verification
  if (
    company.verificationStatus === 'pending' ||
    company.verificationStatus === 'pending_verification'
  ) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-8 space-y-5 animate-fadeIn">
        <div className="bg-white rounded-2xl border border-amber-200 p-6 sm:p-8 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-700 shrink-0">
                <Clock className="w-6 h-6" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h1 className="text-xl font-extrabold text-[#191919]">{company.name}</h1>
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase bg-amber-100 text-amber-800">
                    <Clock className="w-3 h-3" /> Pending Admin Approval
                  </span>
                </div>
                <p className="text-xs text-[#666666] mt-1">
                  Submitted on{' '}
                  {new Date(company.submittedAt || company.createdAt).toLocaleString()}
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={refreshingStatus}
              onClick={handleRefreshStatus}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-[#E0DFDC] text-xs font-semibold text-[#191919] hover:bg-slate-50 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshingStatus ? 'animate-spin' : ''}`} />
              Refresh Status
            </button>
          </div>

          {submitSuccess && (
            <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-medium">
              {submitSuccess}
            </div>
          )}

          {companyError && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
              {companyError}
            </div>
          )}

          <div className="p-4 rounded-xl bg-amber-50/70 border border-amber-200 flex items-start gap-3 text-xs text-amber-950">
            <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-bold">Verification Under Administrator Review</p>
              <p>
                Talent Discovery, Candidate Shortlists, and Job Postings are locked until a VirIntern
                administrator verifies your organization details. This view updates automatically as
                soon as your request is reviewed.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-slate-50 rounded-xl border border-[#E0DFDC] p-4">
            <div className="flex items-center gap-2 text-slate-700">
              <Building2 className="w-4 h-4 text-slate-400 shrink-0" />
              <span>
                <strong>Industry:</strong> {company.industry}
              </span>
            </div>
            <div className="flex items-center gap-2 text-slate-700">
              <FileText className="w-4 h-4 text-slate-400 shrink-0" />
              <span>
                <strong>Reg. Number:</strong> {company.registrationNumber || 'Provided'}
              </span>
            </div>
            <div className="flex items-center gap-2 text-slate-700">
              <MapPin className="w-4 h-4 text-slate-400 shrink-0" />
              <span>
                <strong>Location:</strong> {company.location || 'Not specified'}
              </span>
            </div>
            <div className="flex items-center gap-2 text-slate-700">
              <Phone className="w-4 h-4 text-slate-400 shrink-0" />
              <span>
                <strong>Contact:</strong> {company.contactPerson} ({company.designation})
                {company.contactPhone ? ` • ${company.contactPhone}` : ''}
              </span>
            </div>
            {company.website && (
              <div className="flex items-center gap-2 text-slate-700 sm:col-span-2">
                <Globe className="w-4 h-4 text-slate-400 shrink-0" />
                <a
                  href={company.website}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[#0A66C2] hover:underline break-all"
                >
                  {company.website}
                </a>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // STRICT ACCESS GATE: Rejected
  if (company.verificationStatus === 'rejected') {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-8 space-y-5 animate-fadeIn">
        <div className="bg-white rounded-2xl border border-red-200 p-6 sm:p-8 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-xl bg-red-50 border border-red-200 flex items-center justify-center text-red-600 shrink-0">
                <XCircle className="w-6 h-6" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h1 className="text-xl font-extrabold text-[#191919]">{company.name}</h1>
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase bg-red-100 text-red-700">
                    <XCircle className="w-3 h-3" /> Verification Rejected
                  </span>
                </div>
                <p className="text-xs text-[#666666] mt-1">
                  Reviewed {company.reviewedAt ? new Date(company.reviewedAt).toLocaleString() : ''}
                  {company.reviewedBy ? ` by ${company.reviewedBy}` : ''}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => beginResubmission(company)}
              className="px-4 py-2 rounded-full bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-semibold cursor-pointer"
            >
              Edit Details & Resubmit
            </button>
          </div>

          <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-xs text-red-900 space-y-1">
            <p className="font-bold">Administrator Rejection Reason:</p>
            <p>
              {company.rejectionReason ||
                company.verificationNotes ||
                'Your organization registration could not be verified with the details provided. Please update your information and resubmit.'}
            </p>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 border border-[#E0DFDC] flex items-start gap-2.5 text-xs text-slate-700">
            <Lock className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
            <span>
              Talent Discovery, Shortlists, and Job Postings remain disabled until your updated
              company verification is approved.
            </span>
          </div>
        </div>
      </div>
    );
  }

  // STRICT ACCESS GATE: Suspended
  if (company.verificationStatus === 'suspended' || !isApprovedCompany) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-8 animate-fadeIn">
        <div className="bg-white rounded-2xl border border-red-200 p-6 sm:p-8 space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-red-50 border border-red-200 flex items-center justify-center text-red-700">
              <ShieldAlert className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl font-extrabold text-[#191919]">{company.name}</h1>
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase bg-red-100 text-red-700 mt-1">
                Account {company.verificationStatus}
              </span>
            </div>
          </div>
          <p className="text-xs text-[#666666]">
            {company.verificationNotes ||
              company.rejectionReason ||
              'Access to corporate recruitment features is currently restricted. Please contact VirIntern support.'}
          </p>
        </div>
      </div>
    );
  }

  // APPROVED COMPANY PORTAL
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
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-xl font-extrabold text-[#191919]">{company.name}</h1>
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase bg-emerald-100 text-[#057642]">
              <CheckCircle2 className="w-3 h-3" /> Verified Partner
            </span>
          </div>
          <p className="text-xs text-[#666666] mt-1">
            {company.industry}
            {company.location ? ` • ${company.location}` : ''} • {company.officialEmail}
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

      {actionError && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
          {actionError}
        </div>
      )}

      {actionNotice && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-medium">
          {actionNotice}
        </div>
      )}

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
              disabled={submittingOpp}
              className="w-full py-2.5 rounded-full bg-[#0A66C2] hover:bg-[#004182] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
            >
              {submittingOpp ? 'Submitting to Moderation Queue...' : 'Submit for Admin Approval'}
            </button>
          </form>

          <div className="lg:col-span-2 space-y-3">
            {opportunities.length === 0 ? (
              <div className="bg-white rounded-2xl border border-[#E0DFDC] p-8 text-center text-xs text-slate-500">
                No job postings created yet. Use the form on the left to submit a role.
              </div>
            ) : (
              opportunities.map((o) => {
                const statusBadge =
                  o.approvalStatus === 'approved'
                    ? 'bg-emerald-100 text-[#057642]'
                    : o.approvalStatus === 'rejected'
                    ? 'bg-red-100 text-red-700'
                    : 'bg-amber-100 text-amber-800';
                return (
                  <div
                    key={o.id}
                    className="bg-white rounded-xl border border-[#E0DFDC] p-4 space-y-1.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-sm text-[#191919] flex items-center gap-1.5">
                        <Briefcase className="w-4 h-4 text-[#0A66C2]" />
                        {o.title}
                      </span>
                      <span className={`px-2 py-0.5 rounded-full uppercase font-bold text-[10px] ${statusBadge}`}>
                        {o.approvalStatus}
                      </span>
                    </div>
                    <p className="text-[#666666]">{o.description}</p>
                    <p className="text-slate-500">
                      {o.locationType} {o.stipendOrSalary ? `• ${o.stipendOrSalary}` : ''}{' '}
                      {o.deadline ? `• Deadline: ${o.deadline}` : ''}
                    </p>
                    {o.adminNotes && (
                      <p className="text-[11px] px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-700">
                        <span className="font-semibold">Admin Review Note:</span> {o.adminNotes}
                      </p>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
