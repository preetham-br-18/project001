import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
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
  Users,
  Calendar,
  ExternalLink,
  Pencil,
  Send,
  GraduationCap,
  X,
} from 'lucide-react';
import {
  CandidateProfileView,
  CompanyProfile,
  JobApplication,
  JobApplicationStatus,
  OpportunityApplicationMethod,
  OpportunityEmploymentType,
  RecruitmentOpportunity,
  ShortlistRecord,
} from '../types';
import { useAuth } from '../contexts/AuthContext';
import { dataService } from '../services/dataService';
import {
  getSafeExternalHref,
  normalizeAndValidateExternalUrl,
  normalizeResumeInput,
} from '../utils/urlValidation';
import { UserAvatar } from './UserAvatar';
import { VirInternLogo } from './VirInternLogo';
import {
  AnimatedCounter,
  StaggerGrid,
  StaggerItem,
  TiltCard3D,
  VIRINTERN_EASE,
} from './MotionPrimitives';

const APPLICATION_STATUS_OPTIONS: JobApplicationStatus[] = [
  'Applied',
  'Under Review',
  'Shortlisted',
  'Interview Scheduled',
  'Selected',
  'Rejected',
];

const getAppStatusBadgeClasses = (status: JobApplicationStatus): string => {
  switch (status) {
    case 'Selected':
      return 'bg-emerald-100 text-[#057642]';
    case 'Shortlisted':
      return 'bg-blue-100 text-[#0A66C2]';
    case 'Interview Scheduled':
      return 'bg-indigo-100 text-indigo-700';
    case 'Under Review':
      return 'bg-amber-100 text-amber-800';
    case 'Rejected':
      return 'bg-red-100 text-red-700';
    default:
      return 'bg-slate-100 text-slate-700';
  }
};

export const CompanyPortal: React.FC = () => {
  const { user, refreshUser } = useAuth();
  const [company, setCompany] = useState<CompanyProfile | null>(null);
  const [loadingCompany, setLoadingCompany] = useState(true);
  const [companyError, setCompanyError] = useState<string | null>(null);
  const [refreshingStatus, setRefreshingStatus] = useState(false);

  const [candidates, setCandidates] = useState<CandidateProfileView[]>([]);
  const [shortlists, setShortlists] = useState<ShortlistRecord[]>([]);
  const [opportunities, setOpportunities] = useState<RecruitmentOpportunity[]>([]);
  const [applications, setApplications] = useState<JobApplication[]>([]);
  const [tab, setTab] = useState<'talent' | 'applications' | 'opportunities' | 'shortlists'>('talent');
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
  const [logoUrl, setLogoUrl] = useState('');
  const [contactPerson, setContactPerson] = useState(user?.name || '');
  const [contactPhone, setContactPhone] = useState('');
  const [designation, setDesignation] = useState('Talent Acquisition Lead');
  const [verificationDocumentUrl, setVerificationDocumentUrl] = useState('');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [submitSuccess, setSubmitSuccess] = useState('');
  const [editingResubmit, setEditingResubmit] = useState(false);

  // New / Edit Opportunity form
  const [editingOppId, setEditingOppId] = useState<string | null>(null);
  const [oppTitle, setOppTitle] = useState('');
  const [oppDesc, setOppDesc] = useState('');
  const [oppLocationType, setOppLocationType] = useState<'Remote' | 'Hybrid' | 'On-site'>('Remote');
  const [oppLocation, setOppLocation] = useState('');
  const [oppEmploymentType, setOppEmploymentType] = useState<OpportunityEmploymentType>('Internship');
  const [oppStipend, setOppStipend] = useState('');
  const [oppDuration, setOppDuration] = useState('');
  const [oppWorkingHours, setOppWorkingHours] = useState('');
  const [oppDeadline, setOppDeadline] = useState(
    new Date(Date.now() + 30 * 86400000).toISOString().split('T')[0]
  );
  const [oppOpenPositions, setOppOpenPositions] = useState('');
  const [oppSkillsText, setOppSkillsText] = useState('');
  const [oppResponsibilitiesText, setOppResponsibilitiesText] = useState('');
  const [oppQualificationsText, setOppQualificationsText] = useState('');
  const [oppSelectionProcess, setOppSelectionProcess] = useState('');
  const [oppApplicationMethod, setOppApplicationMethod] = useState<OpportunityApplicationMethod>('internal');
  const [oppExternalUrl, setOppExternalUrl] = useState('');
  const [oppCompanyLogoUrl, setOppCompanyLogoUrl] = useState('');
  const [submittingOpp, setSubmittingOpp] = useState(false);
  const [actionError, setActionError] = useState('');
  const [actionNotice, setActionNotice] = useState('');

  // Applications management state
  const [appOppFilter, setAppOppFilter] = useState<string>('all');
  const [appStatusFilter, setAppStatusFilter] = useState<string>('all');
  const [appSearch, setAppSearch] = useState('');
  const [selectedApp, setSelectedApp] = useState<JobApplication | null>(null);
  const [reviewAppStatus, setReviewAppStatus] = useState<JobApplicationStatus>('Under Review');
  const [reviewCompanyNotes, setReviewCompanyNotes] = useState('');
  const [reviewInterviewAt, setReviewInterviewAt] = useState('');
  const [reviewInterviewDetails, setReviewInterviewDetails] = useState('');
  const [updatingAppStatus, setUpdatingAppStatus] = useState(false);

  // Talent Discovery Shortlist Modal + Remove Confirmation + Notes editor
  const [shortlistCandidateModal, setShortlistCandidateModal] = useState<CandidateProfileView | null>(null);
  const [shortlistOppId, setShortlistOppId] = useState<string>('general');
  const [shortlistNotesInput, setShortlistNotesInput] = useState('');
  const [savingShortlistModal, setSavingShortlistModal] = useState(false);
  const [removeShortlistTarget, setRemoveShortlistTarget] = useState<ShortlistRecord | null>(null);
  const [removingShortlist, setRemovingShortlist] = useState(false);
  const [editingNotesId, setEditingNotesId] = useState<string | null>(null);
  const [editingNotesText, setEditingNotesText] = useState('');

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

  // Strictly gate candidate discovery, shortlists, opportunities, and applications behind approved status
  useEffect(() => {
    if (!user?.uid || !company || !isApprovedCompany || !resolvedApprovedCompanyId) {
      setCandidates([]);
      setShortlists([]);
      setOpportunities([]);
      setApplications([]);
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
    const unsubApps = dataService.subscribeApplications(
      (list) => {
        if (!active) return;
        setApplications(list);
        setSelectedApp((prev) => {
          if (!prev) return null;
          return list.find((a) => a.id === prev.id) || prev;
        });
      },
      {
        companyId,
        onError: (err) => {
          if (active) setActionError(err?.message || 'Unable to sync student applications.');
        },
      }
    );

    return () => {
      active = false;
      unsubCand();
      unsubShort();
      unsubOpp();
      unsubApps();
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
    setLogoUrl(existing.logoUrl || '');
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
        logoUrl: logoUrl.trim() || undefined,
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

  const openTalentShortlistModal = (c: CandidateProfileView) => {
    if (!company || !isApprovedCompany) return;
    const activeOpps = opportunities.filter(
      (o) => o.approvalStatus !== 'rejected' && o.approvalStatus !== 'suspended'
    );
    setShortlistOppId(activeOpps[0]?.id || 'general');
    setShortlistNotesInput('');
    setActionError('');
    setShortlistCandidateModal(c);
  };

  const handleConfirmTalentShortlist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!company || !isApprovedCompany || !shortlistCandidateModal || savingShortlistModal) return;
    setActionError('');
    setActionNotice('');
    setSavingShortlistModal(true);
    const chosenOpp =
      shortlistOppId !== 'general'
        ? opportunities.find((o) => o.id === shortlistOppId)
        : undefined;
    const roleTitle = chosenOpp?.title || 'General Talent Pipeline';

    try {
      await dataService.addToShortlist(
        {
          companyId: company.id,
          companyName: company.name,
          studentId: shortlistCandidateModal.studentId,
          studentName: shortlistCandidateModal.displayName,
          studentDomain: shortlistCandidateModal.domainName,
          roleOrOpportunityTitle: roleTitle,
          ...(chosenOpp ? { opportunityId: chosenOpp.id, opportunityTitle: chosenOpp.title } : {}),
          source: 'talent_discovery',
          status: 'shortlisted',
          ...(shortlistNotesInput.trim() ? { privateNotes: shortlistNotesInput.trim() } : {}),
        },
        { preventDuplicate: true }
      );
      setActionNotice(`${shortlistCandidateModal.displayName} shortlisted for "${roleTitle}".`);
      setShortlistCandidateModal(null);
      setShortlistNotesInput('');
    } catch (err: any) {
      setActionError(err?.message || 'Unable to shortlist candidate.');
    } finally {
      setSavingShortlistModal(false);
    }
  };

  const handleConfirmRemoveShortlist = async () => {
    if (!removeShortlistTarget || !company?.id || removingShortlist) return;
    setRemovingShortlist(true);
    try {
      await dataService.removeFromShortlist(
        removeShortlistTarget.id,
        company.id,
        removeShortlistTarget.studentId
      );
      setActionNotice(`${removeShortlistTarget.studentName} removed from shortlist.`);
      setRemoveShortlistTarget(null);
    } finally {
      setRemovingShortlist(false);
    }
  };

  const resetOppForm = () => {
    setEditingOppId(null);
    setOppTitle('');
    setOppDesc('');
    setOppLocationType('Remote');
    setOppLocation('');
    setOppEmploymentType('Internship');
    setOppStipend('');
    setOppDuration('');
    setOppWorkingHours('');
    setOppDeadline(new Date(Date.now() + 30 * 86400000).toISOString().split('T')[0]);
    setOppOpenPositions('');
    setOppSkillsText('');
    setOppResponsibilitiesText('');
    setOppQualificationsText('');
    setOppSelectionProcess('');
    setOppApplicationMethod('internal');
    setOppExternalUrl('');
    setOppCompanyLogoUrl('');
  };

  const startEditOpp = (opp: RecruitmentOpportunity) => {
    setEditingOppId(opp.id);
    setOppTitle(opp.title || '');
    setOppDesc(opp.description || '');
    setOppLocationType(opp.locationType || 'Remote');
    setOppLocation(opp.location || '');
    setOppEmploymentType(opp.employmentType || 'Internship');
    setOppStipend(opp.stipendOrSalary || '');
    setOppDuration(opp.duration || '');
    setOppWorkingHours(opp.workingHours || '');
    setOppDeadline(opp.deadline || new Date(Date.now() + 30 * 86400000).toISOString().split('T')[0]);
    setOppOpenPositions(opp.openPositions ? String(opp.openPositions) : '');
    setOppSkillsText((opp.requiredSkills || []).join(', '));
    setOppResponsibilitiesText((opp.responsibilities || []).join('\n'));
    setOppQualificationsText((opp.qualifications || []).join('\n'));
    setOppSelectionProcess(opp.selectionProcess || '');
    setOppApplicationMethod(opp.applicationMethod || (opp.externalApplicationUrl ? 'both' : 'internal'));
    setOppExternalUrl(opp.externalApplicationUrl || '');
    setOppCompanyLogoUrl(opp.companyLogoUrl || '');
    setActionError('');
    setActionNotice('');
  };

  const handleCreateOrUpdateOpp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!company || !isApprovedCompany || !oppTitle.trim() || !oppDesc.trim() || submittingOpp) {
      return;
    }
    setActionError('');
    setActionNotice('');

    let validExternalUrl: string | undefined;
    if (oppApplicationMethod !== 'internal' || oppExternalUrl.trim()) {
      if (!oppExternalUrl.trim() && oppApplicationMethod === 'external') {
        setActionError('Please enter a valid external application URL (https://...) or choose VirIntern internal applications.');
        return;
      }
      if (oppExternalUrl.trim()) {
        const check = normalizeAndValidateExternalUrl(oppExternalUrl);
        if (!check.valid) {
          setActionError(check.reason || 'External application URL must be a valid https:// or http:// link.');
          return;
        }
        validExternalUrl = check.normalizedUrl;
      }
    }

    let validLogoUrl: string | undefined;
    if (oppCompanyLogoUrl.trim()) {
      const logoCheck = normalizeAndValidateExternalUrl(oppCompanyLogoUrl);
      if (!logoCheck.valid) {
        setActionError(logoCheck.reason || 'Company logo URL must be a valid https:// link.');
        return;
      }
      validLogoUrl = logoCheck.normalizedUrl;
    }

    const requiredSkills = oppSkillsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 30);
    const responsibilities = oppResponsibilitiesText
      .split('\n')
      .map((s) => s.replace(/^[-•*]\s*/, '').trim())
      .filter(Boolean)
      .slice(0, 30);
    const qualifications = oppQualificationsText
      .split('\n')
      .map((s) => s.replace(/^[-•*]\s*/, '').trim())
      .filter(Boolean)
      .slice(0, 30);
    const parsedPositions = oppOpenPositions.trim() ? Number(oppOpenPositions.trim()) : undefined;

    setSubmittingOpp(true);
    try {
      if (editingOppId) {
        await dataService.updateOpportunity(editingOppId, {
          title: oppTitle.trim(),
          description: oppDesc.trim(),
          locationType: oppLocationType,
          location: oppLocation.trim() || company.location || '',
          employmentType: oppEmploymentType,
          stipendOrSalary: oppStipend.trim() || undefined,
          duration: oppDuration.trim() || undefined,
          workingHours: oppWorkingHours.trim() || undefined,
          deadline: oppDeadline.trim() || new Date(Date.now() + 30 * 86400000).toISOString().split('T')[0],
          openPositions: parsedPositions && parsedPositions >= 1 ? Math.floor(parsedPositions) : undefined,
          requiredSkills,
          responsibilities,
          qualifications,
          selectionProcess: oppSelectionProcess.trim() || undefined,
          applicationMethod: validExternalUrl ? oppApplicationMethod : 'internal',
          externalApplicationUrl: validExternalUrl || '',
        });
        setActionNotice('Job posting updated successfully.');
      } else {
        await dataService.createOpportunity({
          companyId: company.id,
          companyName: company.name,
          companyLogoUrl: validLogoUrl || company.logoUrl,
          companyVerified: true,
          companyDescription: company.description,
          companyIndustry: company.industry,
          companyWebsite: company.website,
          title: oppTitle.trim(),
          employmentType: oppEmploymentType,
          requiredSkills,
          responsibilities,
          qualifications,
          description: oppDesc.trim(),
          locationType: oppLocationType,
          location: oppLocation.trim() || company.location || undefined,
          stipendOrSalary: oppStipend.trim() || undefined,
          duration: oppDuration.trim() || undefined,
          workingHours: oppWorkingHours.trim() || undefined,
          selectionProcess: oppSelectionProcess.trim() || undefined,
          openPositions: parsedPositions && parsedPositions >= 1 ? Math.floor(parsedPositions) : undefined,
          applicationMethod: validExternalUrl ? oppApplicationMethod : 'internal',
          externalApplicationUrl: validExternalUrl,
          deadline: oppDeadline.trim() || new Date(Date.now() + 30 * 86400000).toISOString().split('T')[0],
        });
        setActionNotice('Opportunity submitted for administrator moderation.');
      }
      if (validLogoUrl && validLogoUrl !== company.logoUrl) {
        const updatedComp = await dataService.updateCompany(company.id, { logoUrl: validLogoUrl }).catch(() => null);
        if (updatedComp) setCompany(updatedComp);
      }
      resetOppForm();
    } catch (err: any) {
      setActionError(err?.message || 'Unable to save opportunity.');
    } finally {
      setSubmittingOpp(false);
    }
  };

  const openApplicantReview = (app: JobApplication) => {
    setSelectedApp(app);
    setReviewAppStatus(app.status);
    setReviewCompanyNotes(app.companyNotes || '');
    setReviewInterviewAt(app.interviewScheduledAt || '');
    setReviewInterviewDetails(app.interviewDetails || '');
    setActionError('');
    setActionNotice('');
  };

  const handleUpdateApplicationStatus = async (
    appId: string,
    nextStatus: JobApplicationStatus,
    withDetails = false
  ) => {
    setUpdatingAppStatus(true);
    setActionError('');
    setActionNotice('');
    try {
      const updated = await dataService.updateApplicationStatus(appId, nextStatus, {
        companyNotes: withDetails ? reviewCompanyNotes : undefined,
        interviewScheduledAt: withDetails ? reviewInterviewAt : undefined,
        interviewDetails: withDetails ? reviewInterviewDetails : undefined,
        reviewerName: company?.contactPerson || company?.name || user?.name || 'Hiring Team',
      });
      setSelectedApp(updated);
      setReviewAppStatus(updated.status);
      setActionNotice(
        `Updated ${updated.studentName}'s application status to ${updated.status} and notified candidate.`
      );
    } catch (err: any) {
      setActionError(err?.message || 'Unable to update application status.');
    } finally {
      setUpdatingAppStatus(false);
    }
  };

  if (loadingCompany && !company) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-12 text-center">
        <div className="vi-card rounded-2xl p-8 space-y-3">
          <VirInternLogo variant="icon" size="md" alt="VirIntern" className="mx-auto" />
          <RefreshCw className="w-5 h-5 text-[#0A66C2] mx-auto animate-spin" />
          <p className="text-sm font-semibold text-slate-900">
            Loading your company verification profile...
          </p>
          <p className="text-xs text-slate-500">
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
          className="vi-card rounded-2xl p-6 sm:p-8 space-y-5"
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Company Logo URL (Optional)
              </label>
              <input
                type="url"
                maxLength={2048}
                value={logoUrl}
                onChange={(e) => setLogoUrl(e.target.value)}
                placeholder="https://company.com/logo.png"
                className="w-full px-3 py-2.5 rounded-xl border border-[#E0DFDC]"
              />
            </div>
            <div>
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
            {getSafeExternalHref(company.website) && (
              <div className="flex items-center gap-2 text-slate-700 sm:col-span-2">
                <Globe className="w-4 h-4 text-slate-400 shrink-0" />
                <a
                  href={getSafeExternalHref(company.website)}
                  target="_blank"
                  rel="noopener noreferrer"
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

  const filteredApplications = applications.filter((a) => {
    if (appOppFilter !== 'all' && a.opportunityId !== appOppFilter) return false;
    if (appStatusFilter !== 'all' && a.status !== appStatusFilter) return false;
    if (appSearch.trim()) {
      const q = appSearch.toLowerCase();
      const match =
        a.studentName.toLowerCase().includes(q) ||
        a.studentEmail.toLowerCase().includes(q) ||
        a.opportunityTitle.toLowerCase().includes(q) ||
        (a.studentDomain || '').toLowerCase().includes(q) ||
        (a.studentSkills || []).some((s) => s.toLowerCase().includes(q));
      if (!match) return false;
    }
    return true;
  });

  const appCountByOpp = applications.reduce<Record<string, number>>((acc, item) => {
    acc[item.opportunityId] = (acc[item.opportunityId] || 0) + 1;
    return acc;
  }, {});

  const newAppsCount = applications.filter((a) => a.status === 'Applied').length;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6 animate-fadeIn">
      <div className="vi-card rounded-2xl p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <UserAvatar
            name={company.name}
            photoURL={getSafeExternalHref(company.logoUrl) || company.logoUrl}
            size="md"
            shape="circle"
          />
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-xl font-extrabold text-slate-900 tracking-tight truncate">
                {company.name}
              </h1>
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase bg-emerald-100 text-[#057642]">
                <CheckCircle2 className="w-3 h-3" /> Verified Partner
              </span>
            </div>
            <p className="text-xs text-slate-600 mt-1 truncate">
              {company.industry}
              {company.location ? ` · ${company.location}` : ''} · {company.officialEmail}
            </p>
            {(user?.name || company.contactPerson) && (
              <div className="inline-flex items-center gap-2 mt-2 text-[11px] text-slate-600">
                <UserAvatar
                  name={user?.name || company.contactPerson}
                  photoURL={user?.photoURL}
                  size="xs"
                  shape="circle"
                />
                <span>
                  Representative:{' '}
                  <strong className="text-slate-800">{user?.name || company.contactPerson}</strong>
                </span>
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {(
            [
              { id: 'talent', label: `Talent Discovery (${filteredCandidates.length})` },
              {
                id: 'applications',
                label: `Applications (${applications.length})`,
                icon: <Users className="w-3.5 h-3.5" />,
                highlight: newAppsCount > 0,
              },
              { id: 'opportunities', label: `Job Postings (${opportunities.length})` },
              { id: 'shortlists', label: `Shortlists (${shortlists.length})` },
            ] as const
          ).map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`relative px-3.5 py-2 rounded-full text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition-colors ${
                  active
                    ? 'text-white'
                    : 'highlight' in item && item.highlight
                    ? 'bg-blue-50 text-[#0A66C2] border border-[#B8D4F1]'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="company-portal-tab"
                    transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                    className="absolute inset-0 rounded-full bg-[#0A66C2]"
                    aria-hidden="true"
                  />
                )}
                {'icon' in item && item.icon && <span className="relative z-10">{item.icon}</span>}
                <span className="relative z-10">{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Real-Data Recruiter Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="vi-card rounded-2xl p-4">
          <p className="text-[11px] font-semibold text-slate-500">Verified Candidates</p>
          <p className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
            <AnimatedCounter value={candidates.length} />
          </p>
          <p className="text-[11px] text-[#0A66C2] font-semibold mt-1">Portfolio-verified interns</p>
        </div>
        <div className="vi-card rounded-2xl p-4">
          <p className="text-[11px] font-semibold text-slate-500">Applications Received</p>
          <p className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
            <AnimatedCounter value={applications.length} />
          </p>
          <p className="text-[11px] text-[#057642] font-semibold mt-1 tabular-nums">
            <AnimatedCounter value={newAppsCount} suffix=" new to review" />
          </p>
        </div>
        <div className="vi-card rounded-2xl p-4">
          <p className="text-[11px] font-semibold text-slate-500">Active Job Postings</p>
          <p className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
            <AnimatedCounter
              value={opportunities.filter((o) => o.approvalStatus === 'approved').length}
            />{' '}
            <span className="text-xs font-semibold text-slate-500">/ {opportunities.length}</span>
          </p>
          <p className="text-[11px] text-slate-600 font-medium mt-1">Approved live roles</p>
        </div>
        <div className="vi-card rounded-2xl p-4">
          <p className="text-[11px] font-semibold text-slate-500">Shortlisted Talent</p>
          <p className="text-2xl font-extrabold text-[#0A66C2] mt-1 tabular-nums">
            <AnimatedCounter value={shortlists.length} />
          </p>
          <p className="text-[11px] text-slate-600 font-medium mt-1">Saved to recruitment pipeline</p>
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
          <div className="vi-card rounded-2xl p-4 flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search candidates by name, skill, or domain..."
                className="w-full pl-9 pr-3 py-2 rounded-full border border-slate-200 bg-white text-xs focus:outline-none focus:border-[#0A66C2]"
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
                className="w-16 px-2 py-1 rounded-lg border border-slate-200 text-xs tabular-nums"
              />
            </label>
          </div>

          {filteredCandidates.length === 0 ? (
            <div className="vi-card rounded-2xl p-10 text-center text-sm text-slate-500">
              No verified talent profiles match your filters yet.
            </div>
          ) : (
            <StaggerGrid className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredCandidates.map((c) => {
                const candidateShortlist = shortlists.find(
                  (s) => s.studentId === c.studentId && String(s.status || '').toLowerCase() !== 'rejected'
                );
                return (
                <StaggerItem key={c.studentId}>
                  <TiltCard3D maxTilt={2.5} className="h-full rounded-2xl">
                    <div className="vi-card-interactive rounded-2xl p-5 space-y-3 flex flex-col justify-between h-full">
                      <div className="space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <UserAvatar name={c.displayName} photoURL={c.photoURL} size="md" shape="circle" />
                            <div className="min-w-0">
                              <h3 className="font-bold text-sm text-slate-900 truncate">{c.displayName}</h3>
                              <p className="text-xs font-semibold text-[#0A66C2] truncate">{c.domainName}</p>
                            </div>
                          </div>
                          <span className="px-2 py-0.5 rounded-full bg-blue-50 text-[#0A66C2] text-[11px] font-bold tabular-nums shrink-0">
                            {c.progress}%
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">{c.bio}</p>
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {c.skills.slice(0, 5).map((s) => (
                            <span
                              key={s}
                              className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-medium"
                            >
                              {s}
                            </span>
                          ))}
                        </div>
                      </div>
                      <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-[#057642] tabular-nums">
                          Avg Score: {c.averageScore}%
                        </span>
                        {candidateShortlist ? (
                          <button
                            type="button"
                            onClick={() => openTalentShortlistModal(c)}
                            className="min-h-[36px] inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-emerald-50 border border-emerald-200 text-[#057642] hover:bg-emerald-100 font-semibold transition-colors cursor-pointer"
                            title="Already shortlisted — click to shortlist for another role"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" /> Shortlisted
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => openTalentShortlistModal(c)}
                            className="min-h-[36px] inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#0A66C2] hover:bg-[#004182] text-white font-semibold transition-colors cursor-pointer"
                          >
                            <BookmarkCheck className="w-3.5 h-3.5" /> Shortlist
                          </button>
                        )}
                      </div>
                    </div>
                  </TiltCard3D>
                </StaggerItem>
                );
              })}
            </StaggerGrid>
          )}
        </div>
      )}

      {tab === 'applications' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-[#E0DFDC] p-4 flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={appSearch}
                onChange={(e) => setAppSearch(e.target.value)}
                placeholder="Search applicants by name, email, domain, or skill..."
                className="w-full pl-9 pr-3 py-2 rounded-full border border-[#E0DFDC] text-xs"
              />
            </div>
            <select
              value={appOppFilter}
              onChange={(e) => setAppOppFilter(e.target.value)}
              className="px-3 py-2 rounded-full border border-[#E0DFDC] text-xs bg-white"
            >
              <option value="all">All Job Postings ({applications.length})</option>
              {opportunities.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.title} ({appCountByOpp[o.id] || 0})
                </option>
              ))}
            </select>
            <select
              value={appStatusFilter}
              onChange={(e) => setAppStatusFilter(e.target.value)}
              className="px-3 py-2 rounded-full border border-[#E0DFDC] text-xs bg-white"
            >
              <option value="all">All Statuses</option>
              {APPLICATION_STATUS_OPTIONS.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className={`${selectedApp ? 'lg:col-span-6' : 'lg:col-span-12'} space-y-3`}>
              {filteredApplications.length === 0 ? (
                <div className="bg-white rounded-2xl border border-[#E0DFDC] p-10 text-center text-xs text-slate-500">
                  {applications.length === 0
                    ? 'No student applications received yet. Once your approved opportunities receive applications, they will appear here in real time.'
                    : 'No applications match your current filter criteria.'}
                </div>
              ) : (
                filteredApplications.map((app) => {
                  const isSelected = selectedApp?.id === app.id;
                  return (
                    <div
                      key={app.id}
                      onClick={() => openApplicantReview(app)}
                      className={`bg-white rounded-xl border p-4 space-y-2.5 text-xs cursor-pointer transition-colors ${
                        isSelected
                          ? 'border-[#0A66C2] ring-1 ring-[#0A66C2]/30 bg-blue-50/20'
                          : 'border-[#E0DFDC] hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="font-bold text-sm text-[#191919]">{app.studentName}</h3>
                            {app.studentDomain && (
                              <span className="text-[11px] text-[#0A66C2] font-semibold">
                                • {app.studentDomain}
                              </span>
                            )}
                          </div>
                          <p className="text-[#666666] mt-0.5">
                            Applied for <strong className="text-[#191919]">{app.opportunityTitle}</strong>
                          </p>
                        </div>
                        <span
                          className={`px-2.5 py-0.5 rounded-full font-bold text-[10px] uppercase whitespace-nowrap ${getAppStatusBadgeClasses(
                            app.status
                          )}`}
                        >
                          {app.status}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                        <span>{app.studentEmail}</span>
                        {app.progress !== undefined && (
                          <span className="font-semibold text-[#057642] tabular-nums">
                            Track Progress: {app.progress}%
                          </span>
                        )}
                        <span className="tabular-nums">
                          Applied {new Date(app.appliedAt).toLocaleDateString()}
                        </span>
                      </div>

                      <p className="text-slate-700 line-clamp-2">{app.coverMessage}</p>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                        <div className="flex flex-wrap gap-1.5" onClick={(e) => e.stopPropagation()}>
                          {app.status !== 'Shortlisted' && app.status !== 'Selected' && (
                            <button
                              type="button"
                              disabled={updatingAppStatus}
                              onClick={() => handleUpdateApplicationStatus(app.id, 'Shortlisted')}
                              className="px-2.5 py-1 rounded-full bg-[#0A66C2] hover:bg-[#004182] text-white font-semibold text-[11px] cursor-pointer"
                            >
                              Shortlist
                            </button>
                          )}
                          {app.status !== 'Rejected' && (
                            <button
                              type="button"
                              disabled={updatingAppStatus}
                              onClick={() => handleUpdateApplicationStatus(app.id, 'Rejected')}
                              className="px-2.5 py-1 rounded-full border border-red-200 text-red-700 hover:bg-red-50 font-semibold text-[11px] cursor-pointer"
                            >
                              Reject
                            </button>
                          )}
                        </div>
                        <span className="text-[11px] font-semibold text-[#0A66C2]">
                          Inspect & Schedule →
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <AnimatePresence mode="wait">
              {selectedApp && (
                <motion.div
                  key={selectedApp.id}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.2, ease: VIRINTERN_EASE }}
                  className="lg:col-span-6 bg-white rounded-2xl border border-[#E0DFDC] p-5 space-y-4 h-fit sticky top-20 text-xs"
                >
                <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="text-base font-extrabold text-[#191919]">
                        {selectedApp.studentName}
                      </h2>
                      <span
                        className={`px-2.5 py-0.5 rounded-full font-bold text-[10px] uppercase ${getAppStatusBadgeClasses(
                          selectedApp.status
                        )}`}
                      >
                        {selectedApp.status}
                      </span>
                    </div>
                    <p className="text-[#666666] mt-0.5">
                      {selectedApp.studentEmail}
                      {selectedApp.studentPhone ? ` • ${selectedApp.studentPhone}` : ''}
                    </p>
                    <p className="text-[11px] text-[#0A66C2] font-semibold mt-0.5">
                      Role: {selectedApp.opportunityTitle}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedApp(null)}
                    className="text-slate-400 hover:text-slate-700 font-semibold cursor-pointer"
                  >
                    Close
                  </button>
                </div>

                {/* Candidate background & links */}
                <div className="bg-slate-50 rounded-xl border border-[#E0DFDC] p-3.5 space-y-2">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-700">
                    {selectedApp.studentDomain && (
                      <span className="inline-flex items-center gap-1 font-semibold">
                        <GraduationCap className="w-3.5 h-3.5 text-[#0A66C2]" />
                        {selectedApp.studentDomain}
                      </span>
                    )}
                    {selectedApp.progress !== undefined && (
                      <span className="font-semibold text-[#057642] tabular-nums">
                        VirIntern Progress: {selectedApp.progress}%
                      </span>
                    )}
                    <span className="tabular-nums text-slate-500">
                      Submitted: {new Date(selectedApp.appliedAt).toLocaleString()}
                    </span>
                  </div>

                  {selectedApp.studentBio && (
                    <p className="text-slate-700 leading-relaxed">{selectedApp.studentBio}</p>
                  )}

                  {selectedApp.studentSkills && selectedApp.studentSkills.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-1">
                      {selectedApp.studentSkills.map((sk) => (
                        <span
                          key={sk}
                          className="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-700 text-[10px] font-medium"
                        >
                          {sk}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2 pt-2">
                    {selectedApp.resumeUrl && (() => {
                      const resCheck = normalizeResumeInput(selectedApp.resumeUrl);
                      if (!resCheck.valid || !resCheck.normalizedUrl) return null;
                      if (resCheck.isDataUri) {
                        return (
                          <a
                            href={resCheck.normalizedUrl}
                            download={selectedApp.resumeFileName || 'applicant-resume.pdf'}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#0A66C2] text-white font-semibold text-[11px]"
                          >
                            <FileText className="w-3.5 h-3.5" />
                            Download Resume PDF
                          </a>
                        );
                      }
                      return (
                        <a
                          href={resCheck.normalizedUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#0A66C2] text-white font-semibold text-[11px]"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          View Resume <ExternalLink className="w-3 h-3" />
                        </a>
                      );
                    })()}
                    {getSafeExternalHref(selectedApp.portfolioUrl) && (
                      <a
                        href={getSafeExternalHref(selectedApp.portfolioUrl)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full border border-[#E0DFDC] bg-white hover:bg-slate-100 text-[#191919] font-semibold text-[11px]"
                      >
                        Portfolio <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                    {getSafeExternalHref(selectedApp.githubProfileUrl) && (
                      <a
                        href={getSafeExternalHref(selectedApp.githubProfileUrl)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full border border-[#E0DFDC] bg-white hover:bg-slate-100 text-[#191919] font-semibold text-[11px]"
                      >
                        GitHub <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                    {getSafeExternalHref(selectedApp.linkedinProfileUrl) && (
                      <a
                        href={getSafeExternalHref(selectedApp.linkedinProfileUrl)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full border border-[#E0DFDC] bg-white hover:bg-slate-100 text-[#191919] font-semibold text-[11px]"
                      >
                        LinkedIn <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                </div>

                <div>
                  <p className="font-bold text-[#191919] mb-1">Cover Message</p>
                  <div className="p-3 rounded-xl bg-slate-50 border border-[#E0DFDC] text-slate-700 whitespace-pre-wrap leading-relaxed">
                    {selectedApp.coverMessage}
                  </div>
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleUpdateApplicationStatus(selectedApp.id, reviewAppStatus, true);
                  }}
                  className="space-y-3 pt-2 border-t border-slate-100"
                >
                  <p className="font-bold text-[#191919] flex items-center gap-1.5">
                    <Calendar className="w-4 h-4 text-[#0A66C2]" />
                    Update Status & Interview Schedule
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Application Status
                      </label>
                      <select
                        value={reviewAppStatus}
                        onChange={(e) => setReviewAppStatus(e.target.value as JobApplicationStatus)}
                        className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC] bg-white text-xs"
                      >
                        {APPLICATION_STATUS_OPTIONS.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Interview Date & Time (Optional)
                      </label>
                      <input
                        type="datetime-local"
                        value={reviewInterviewAt}
                        onChange={(e) => setReviewInterviewAt(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC] text-xs"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Interview Instructions / Meeting Link
                    </label>
                    <textarea
                      rows={2}
                      maxLength={2000}
                      value={reviewInterviewDetails}
                      onChange={(e) => setReviewInterviewDetails(e.target.value)}
                      placeholder="Share interview round details, Google Meet/Zoom link, or preparation notes..."
                      className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC] text-xs"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Feedback / Update Message to Candidate
                    </label>
                    <textarea
                      rows={2}
                      maxLength={2000}
                      value={reviewCompanyNotes}
                      onChange={(e) => setReviewCompanyNotes(e.target.value)}
                      placeholder="Add feedback or next-step updates visible in the student's My Applications dashboard..."
                      className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC] text-xs"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={updatingAppStatus}
                    className="w-full py-2.5 rounded-full bg-[#0A66C2] hover:bg-[#004182] disabled:opacity-60 text-white font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {updatingAppStatus ? 'Saving & Notifying Candidate...' : 'Save Decision & Notify Student'}
                  </button>
                </form>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      )}

      {tab === 'shortlists' && (
        <div className="bg-white rounded-2xl border border-[#E0DFDC] p-5 space-y-3">
          {shortlists.length === 0 ? (
            <p className="text-sm text-slate-500 text-center py-8">
              No shortlisted candidates yet.
            </p>
          ) : (
            shortlists.map((s) => {
              const sourceLabel =
                s.source === 'leaderboard'
                  ? 'Leaderboard'
                  : s.source === 'application'
                  ? 'Application'
                  : 'Talent Discovery';
              const isEditingNotes = editingNotesId === s.id;
              return (
                <div
                  key={s.id}
                  className="rounded-xl border border-[#E0DFDC] p-4 space-y-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-bold text-sm text-[#191919]">{s.studentName}</p>
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[10px] font-semibold">
                          {sourceLabel}
                        </span>
                      </div>
                      <p className="text-[#666666]">
                        {s.studentDomain} •{' '}
                        <strong className="text-[#0A66C2]">
                          {s.opportunityTitle || s.roleOrOpportunityTitle}
                        </strong>
                      </p>
                      <p className="text-[11px] text-slate-400 tabular-nums">
                        Shortlisted {new Date(s.createdAt).toLocaleDateString()}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={s.status}
                        aria-label={`Shortlist status for ${s.studentName}`}
                        onChange={(e) =>
                          dataService.updateShortlist(
                            s.id,
                            { status: e.target.value as any },
                            company.id
                          )
                        }
                        className="min-h-[38px] px-2.5 py-1.5 rounded-lg border border-[#E0DFDC] bg-white"
                      >
                        <option value="Shortlisted">Shortlisted</option>
                        <option value="Under Review">Under Review</option>
                        <option value="Interview Scheduled">Interview Scheduled</option>
                        <option value="Contacted">Contacted</option>
                        <option value="Hired">Hired</option>
                        <option value="Rejected">Rejected</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => {
                          if (isEditingNotes) {
                            setEditingNotesId(null);
                          } else {
                            setEditingNotesId(s.id);
                            setEditingNotesText(s.privateNotes || '');
                          }
                        }}
                        className="min-h-[38px] px-2.5 py-1.5 rounded-lg border border-[#E0DFDC] text-slate-700 hover:bg-slate-50 font-semibold cursor-pointer"
                      >
                        {isEditingNotes ? 'Cancel' : s.privateNotes ? 'Edit Notes' : 'Add Notes'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setRemoveShortlistTarget(s)}
                        className="min-w-[38px] min-h-[38px] p-1.5 text-red-600 hover:bg-red-50 rounded-lg cursor-pointer flex items-center justify-center"
                        aria-label={`Remove ${s.studentName} from shortlist`}
                        title="Remove from shortlist"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {!isEditingNotes && s.privateNotes && (
                    <p className="text-[11px] bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-700">
                      <strong>Private Hiring Notes:</strong> {s.privateNotes}
                    </p>
                  )}

                  {isEditingNotes && (
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        maxLength={2000}
                        value={editingNotesText}
                        onChange={(e) => setEditingNotesText(e.target.value)}
                        placeholder="Confidential recruiter notes (never visible to student)..."
                        className="flex-1 min-h-[38px] px-3 py-1.5 rounded-lg border border-[#E0DFDC] text-xs"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          await dataService.updateShortlist(
                            s.id,
                            { privateNotes: editingNotesText.trim() },
                            company.id
                          );
                          setEditingNotesId(null);
                          setActionNotice('Private shortlist notes updated.');
                        }}
                        className="min-h-[38px] px-4 py-1.5 rounded-lg bg-[#0A66C2] text-white font-semibold cursor-pointer"
                      >
                        Save Notes
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {tab === 'opportunities' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleCreateOrUpdateOpp}
            className="lg:col-span-5 bg-white rounded-2xl border border-[#E0DFDC] p-5 space-y-3 h-fit text-xs"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-base text-[#191919] flex items-center gap-2">
                {editingOppId ? (
                  <>
                    <Pencil className="w-4 h-4 text-[#0A66C2]" /> Edit Job Posting
                  </>
                ) : (
                  <>
                    <Plus className="w-4 h-4 text-[#0A66C2]" /> Post Opportunity
                  </>
                )}
              </h2>
              {editingOppId && (
                <button
                  type="button"
                  onClick={resetOppForm}
                  className="text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  Cancel Edit
                </button>
              )}
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Role Title *</label>
              <input
                type="text"
                required
                maxLength={200}
                value={oppTitle}
                onChange={(e) => setOppTitle(e.target.value)}
                placeholder="e.g. Frontend Engineering Intern"
                className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC]"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Employment Type</label>
                <select
                  value={oppEmploymentType}
                  onChange={(e) => setOppEmploymentType(e.target.value as OpportunityEmploymentType)}
                  className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC] bg-white"
                >
                  <option value="Internship">Internship</option>
                  <option value="Internship-to-Hire">Internship-to-Hire</option>
                  <option value="Full-time">Full-time</option>
                  <option value="Part-time">Part-time</option>
                  <option value="Contract">Contract</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Work Mode</label>
                <select
                  value={oppLocationType}
                  onChange={(e) => setOppLocationType(e.target.value as any)}
                  className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC] bg-white"
                >
                  <option value="Remote">Remote</option>
                  <option value="Hybrid">Hybrid</option>
                  <option value="On-site">On-site</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">City / Location</label>
                <input
                  type="text"
                  maxLength={160}
                  value={oppLocation}
                  onChange={(e) => setOppLocation(e.target.value)}
                  placeholder={company.location || 'Bengaluru, India'}
                  className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC]"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Stipend / Salary</label>
                <input
                  type="text"
                  maxLength={120}
                  value={oppStipend}
                  onChange={(e) => setOppStipend(e.target.value)}
                  placeholder="e.g. ₹25,000 / month"
                  className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC]"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Duration</label>
                <input
                  type="text"
                  maxLength={120}
                  value={oppDuration}
                  onChange={(e) => setOppDuration(e.target.value)}
                  placeholder="e.g. 3 Months / Permanent"
                  className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC]"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Working Hours</label>
                <input
                  type="text"
                  maxLength={120}
                  value={oppWorkingHours}
                  onChange={(e) => setOppWorkingHours(e.target.value)}
                  placeholder="e.g. 40 hrs/week • Mon–Fri"
                  className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC]"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Application Deadline *</label>
                <input
                  type="date"
                  required
                  value={oppDeadline}
                  onChange={(e) => setOppDeadline(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC]"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Open Positions (Optional)</label>
                <input
                  type="number"
                  min={1}
                  max={10000}
                  value={oppOpenPositions}
                  onChange={(e) => setOppOpenPositions(e.target.value)}
                  placeholder="e.g. 3"
                  className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC]"
                />
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Required Skills (comma-separated)
              </label>
              <input
                type="text"
                value={oppSkillsText}
                onChange={(e) => setOppSkillsText(e.target.value)}
                placeholder="React, TypeScript, REST APIs, Git"
                className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC]"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Job Description *</label>
              <textarea
                rows={3}
                required
                maxLength={5000}
                value={oppDesc}
                onChange={(e) => setOppDesc(e.target.value)}
                placeholder="Describe the team, product mission, and what the candidate will work on..."
                className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC]"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Roles & Responsibilities (one per line)
              </label>
              <textarea
                rows={3}
                value={oppResponsibilitiesText}
                onChange={(e) => setOppResponsibilitiesText(e.target.value)}
                placeholder={"Build reusable React UI components\nCollaborate with backend engineers on API specs"}
                className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC]"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Qualifications & Eligibility (one per line)
              </label>
              <textarea
                rows={2}
                value={oppQualificationsText}
                onChange={(e) => setOppQualificationsText(e.target.value)}
                placeholder={"B.Tech / B.E. / MCA final-year students or recent graduates\nStrong TypeScript and Git fundamentals"}
                className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC]"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Selection Process
              </label>
              <input
                type="text"
                maxLength={1500}
                value={oppSelectionProcess}
                onChange={(e) => setOppSelectionProcess(e.target.value)}
                placeholder="Resume Screening → Technical Task → Interview"
                className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC]"
              />
            </div>

            <div className="p-3 rounded-xl bg-slate-50 border border-[#E0DFDC] space-y-2.5">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Application Method
                </label>
                <select
                  value={oppApplicationMethod}
                  onChange={(e) => setOppApplicationMethod(e.target.value as OpportunityApplicationMethod)}
                  className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC] bg-white"
                >
                  <option value="internal">Apply via VirIntern Account Only</option>
                  <option value="both">VirIntern Account + External Company Website</option>
                  <option value="external">External Company Website Only</option>
                </select>
              </div>
              {oppApplicationMethod !== 'internal' && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    External Application URL *
                  </label>
                  <input
                    type="url"
                    required={oppApplicationMethod === 'external'}
                    maxLength={2048}
                    value={oppExternalUrl}
                    onChange={(e) => setOppExternalUrl(e.target.value)}
                    placeholder="https://careers.company.com/apply/frontend-intern"
                    className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC] bg-white"
                  />
                </div>
              )}
              {!company.logoUrl && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Company Logo URL (Optional)
                  </label>
                  <input
                    type="url"
                    maxLength={2048}
                    value={oppCompanyLogoUrl}
                    onChange={(e) => setOppCompanyLogoUrl(e.target.value)}
                    placeholder="https://company.com/logo.png"
                    className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC] bg-white"
                  />
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={submittingOpp}
              className="w-full py-2.5 rounded-full bg-[#0A66C2] hover:bg-[#004182] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
            >
              {submittingOpp
                ? 'Saving Opportunity...'
                : editingOppId
                ? 'Save Posting Updates'
                : 'Submit for Admin Approval'}
            </button>
          </form>

          <div className="lg:col-span-7 space-y-3">
            {opportunities.length === 0 ? (
              <div className="bg-white rounded-2xl border border-[#E0DFDC] p-8 text-center text-xs text-slate-500">
                No job postings created yet. Use the form on the left to submit a role.
              </div>
            ) : (
              opportunities.map((o) => {
                const statusBadge =
                  o.approvalStatus === 'approved'
                    ? 'bg-emerald-100 text-[#057642]'
                    : o.approvalStatus === 'rejected' || o.approvalStatus === 'suspended'
                    ? 'bg-red-100 text-red-700'
                    : 'bg-amber-100 text-amber-800';
                const oppAppsCount = appCountByOpp[o.id] || 0;
                const safeExtUrl = getSafeExternalHref(o.externalApplicationUrl);
                return (
                  <div
                    key={o.id}
                    className="bg-white rounded-xl border border-[#E0DFDC] p-4 space-y-2.5 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="font-bold text-sm text-[#191919] flex items-center gap-1.5">
                          <Briefcase className="w-4 h-4 text-[#0A66C2] shrink-0" />
                          {o.title}
                        </span>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          {o.employmentType || 'Internship'} • {o.locationType}
                          {o.location ? ` (${o.location})` : ''}
                          {o.stipendOrSalary ? ` • ${o.stipendOrSalary}` : ''}
                          {o.duration ? ` • ${o.duration}` : ''}
                          {o.openPositions ? ` • ${o.openPositions} openings` : ''}
                        </p>
                      </div>
                      <span className={`px-2 py-0.5 rounded-full uppercase font-bold text-[10px] whitespace-nowrap ${statusBadge}`}>
                        {o.approvalStatus}
                      </span>
                    </div>

                    <p className="text-[#666666] line-clamp-3">{o.description}</p>

                    {o.requiredSkills && o.requiredSkills.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {o.requiredSkills.slice(0, 6).map((sk) => (
                          <span
                            key={sk}
                            className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px]"
                          >
                            {sk}
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                      <div className="flex items-center gap-3 text-[11px] text-slate-500">
                        {o.deadline && <span>Deadline: {o.deadline}</span>}
                        {safeExtUrl && (
                          <a
                            href={safeExtUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[#0A66C2] hover:underline"
                          >
                            External Link <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setAppOppFilter(o.id);
                            setTab('applications');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-blue-50 text-[#0A66C2] hover:bg-blue-100 font-semibold text-[11px] tabular-nums cursor-pointer"
                        >
                          <Users className="w-3 h-3" />
                          {oppAppsCount} {oppAppsCount === 1 ? 'Applicant' : 'Applicants'}
                        </button>
                        <button
                          type="button"
                          onClick={() => startEditOpp(o)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-[#E0DFDC] hover:bg-slate-50 text-slate-700 font-semibold text-[11px] cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" /> Edit
                        </button>
                      </div>
                    </div>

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

      {/* Talent Discovery Shortlist Role Selector Modal */}
      {shortlistCandidateModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          onClick={() => setShortlistCandidateModal(null)}
        >
          <form
            onSubmit={handleConfirmTalentShortlist}
            className="w-full max-w-md bg-white rounded-2xl border border-[#E0DFDC] shadow-2xl my-auto max-h-[90dvh] overflow-y-auto p-5 sm:p-6 space-y-4 text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-extrabold text-[#191919]">
                  Shortlist {shortlistCandidateModal.displayName}
                </h2>
                <p className="text-[#666666] mt-0.5">
                  Choose an internship or job opportunity to link with this shortlist.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShortlistCandidateModal(null)}
                className="min-w-[40px] min-h-[40px] rounded-xl text-slate-500 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block font-bold text-slate-800 mb-1.5">Opportunity / Role</label>
              <select
                value={shortlistOppId}
                onChange={(e) => setShortlistOppId(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-[#E0DFDC] bg-white text-xs"
              >
                {opportunities
                  .filter((o) => o.approvalStatus !== 'rejected' && o.approvalStatus !== 'suspended')
                  .map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.title} ({o.approvalStatus})
                    </option>
                  ))}
                <option value="general">General Talent Pipeline</option>
              </select>
            </div>

            <div>
              <label className="block font-bold text-slate-800 mb-1.5">
                Private Recruiter Notes (Optional — hidden from student)
              </label>
              <textarea
                rows={3}
                maxLength={2000}
                value={shortlistNotesInput}
                onChange={(e) => setShortlistNotesInput(e.target.value)}
                placeholder="Add interview fit or project highlights..."
                className="w-full px-3 py-2 rounded-xl border border-[#E0DFDC] text-xs"
              />
            </div>

            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setShortlistCandidateModal(null)}
                className="min-h-[44px] px-4 py-2 rounded-full border border-[#E0DFDC] text-slate-700 font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingShortlistModal}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-[#0A66C2] hover:bg-[#004182] disabled:opacity-60 text-white font-semibold cursor-pointer"
              >
                <BookmarkCheck className="w-4 h-4" />
                {savingShortlistModal ? 'Shortlisting...' : 'Confirm Shortlist'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Confirm Remove Shortlist Dialog */}
      {removeShortlistTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          onClick={() => setRemoveShortlistTarget(null)}
        >
          <div
            className="w-full max-w-sm bg-white rounded-2xl border border-[#E0DFDC] shadow-2xl my-auto max-h-[90dvh] overflow-y-auto p-5 space-y-4 text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-extrabold text-[#191919]">Remove from Shortlist?</h3>
            <p className="text-[#666666] leading-relaxed">
              Remove <strong>{removeShortlistTarget.studentName}</strong> from{' '}
              <strong>
                {removeShortlistTarget.opportunityTitle || removeShortlistTarget.roleOrOpportunityTitle}
              </strong>
              ?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRemoveShortlistTarget(null)}
                className="min-h-[44px] px-4 py-2 rounded-full border border-[#E0DFDC] text-slate-700 font-semibold cursor-pointer"
              >
                Keep
              </button>
              <button
                type="button"
                disabled={removingShortlist}
                onClick={handleConfirmRemoveShortlist}
                className="min-h-[44px] px-4 py-2 rounded-full bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer"
              >
                {removingShortlist ? 'Removing...' : 'Remove'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
