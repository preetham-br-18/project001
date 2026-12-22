import React, { useEffect, useMemo, useState } from 'react';
import {
  Trophy,
  Medal,
  RefreshCw,
  Award,
  BookmarkCheck,
  Eye,
  X,
  CheckCircle2,
  ExternalLink,
  Briefcase,
  Trash2,
  Github,
  Globe,
  FileText,
} from 'lucide-react';
import {
  CandidateProfileView,
  CompanyProfile,
  DomainItem,
  LeaderboardRecord,
  RecruitmentOpportunity,
  ShortlistRecord,
} from '../types';
import { dataService } from '../services/dataService';
import { useAuth } from '../contexts/AuthContext';
import { UserAvatar } from './UserAvatar';
import { AnimatedCounter, StaggerGrid, StaggerItem, TiltCard3D } from './MotionPrimitives';
import { getSafeExternalHref } from '../utils/urlValidation';

export const LeaderboardView: React.FC = () => {
  const { user } = useAuth();
  const [filter, setFilter] = useState<'overall' | 'weekly' | 'monthly'>('overall');
  const [domainId, setDomainId] = useState<string>('all');
  const [domains, setDomains] = useState<DomainItem[]>([]);
  const [entries, setEntries] = useState<LeaderboardRecord[]>([]);
  const [loading, setLoading] = useState(true);

  // Recruiter-only verified company state (strictly gated)
  const [company, setCompany] = useState<CompanyProfile | null>(null);
  const [companyOpps, setCompanyOpps] = useState<RecruitmentOpportunity[]>([]);
  const [shortlists, setShortlists] = useState<ShortlistRecord[]>([]);
  const [candidatesById, setCandidatesById] = useState<Map<string, CandidateProfileView>>(new Map());

  // Profile Preview Modal state
  const [profileEntry, setProfileEntry] = useState<LeaderboardRecord | null>(null);
  const [profileView, setProfileView] = useState<CandidateProfileView | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(false);

  // Shortlist Selector Modal state
  const [shortlistTarget, setShortlistTarget] = useState<LeaderboardRecord | null>(null);
  const [selectedOppId, setSelectedOppId] = useState<string>('general');
  const [privateNotes, setPrivateNotes] = useState('');
  const [submittingShortlist, setSubmittingShortlist] = useState(false);
  const [shortlistError, setShortlistError] = useState('');
  const [actionToast, setActionToast] = useState('');

  // Confirm Remove Shortlist Dialog
  const [removeTarget, setRemoveTarget] = useState<ShortlistRecord | null>(null);
  const [removingShortlist, setRemovingShortlist] = useState(false);

  const isCompanyAccount = user?.role === 'company';
  const isApprovedCompany = Boolean(
    isCompanyAccount && company && company.verificationStatus === 'approved'
  );

  useEffect(() => {
    dataService.getDomains().then(setDomains);
  }, []);

  const loadLeaderboard = () => {
    setLoading(true);
    dataService
      .getLeaderboard(filter, domainId === 'all' ? undefined : domainId)
      .then((list) => {
        setEntries(list);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  };

  useEffect(() => {
    const unsub = dataService.subscribeLeaderboard(
      filter,
      domainId === 'all' ? undefined : domainId,
      (list) => {
        setEntries(list);
        setLoading(false);
      }
    );
    return () => unsub();
  }, [filter, domainId]);

  // Subscribe to verified company status when signed in as a company account
  useEffect(() => {
    if (!isCompanyAccount || !user?.uid) {
      setCompany(null);
      return;
    }
    const compId = user.companyId || user.uid;
    const unsub = dataService.subscribeCompany(compId, (comp) => {
      setCompany(comp);
    });
    return () => unsub();
  }, [isCompanyAccount, user?.uid, user?.companyId]);

  // Subscribe to company shortlists, opportunities & candidate public views only when company is approved
  useEffect(() => {
    if (!isApprovedCompany || !company?.id) {
      setCompanyOpps([]);
      setShortlists([]);
      setCandidatesById(new Map());
      return;
    }
    const unsubShort = dataService.subscribeShortlists(company.id, setShortlists);
    const unsubOpps = dataService.subscribeOpportunities(
      (list) => {
        setCompanyOpps(list.filter((o) => o.companyId === company.id));
      },
      { companyId: company.id }
    );
    dataService
      .getCandidates()
      .then((list) => {
        const map = new Map<string, CandidateProfileView>();
        list.forEach((c) => map.set(c.studentId, c));
        setCandidatesById(map);
      })
      .catch(() => {});

    return () => {
      unsubShort();
      unsubOpps();
    };
  }, [isApprovedCompany, company?.id]);

  const activeShortlistsByStudent = useMemo(() => {
    const map = new Map<string, ShortlistRecord[]>();
    for (const s of shortlists) {
      if (s.status === 'rejected') continue;
      const list = map.get(s.studentId) || [];
      list.push(s);
      map.set(s.studentId, list);
    }
    return map;
  }, [shortlists]);

  const approvedOrActiveOpps = useMemo(
    () => companyOpps.filter((o) => o.approvalStatus !== 'rejected' && o.approvalStatus !== 'suspended'),
    [companyOpps]
  );

  const openProfileModal = async (entry: LeaderboardRecord) => {
    if (!isApprovedCompany) return;
    setProfileEntry(entry);
    setLoadingProfile(true);
    const cached = candidatesById.get(entry.userId) || null;
    if (cached) setProfileView(cached);
    try {
      const loaded = await dataService.getCandidatePublicProfile(entry.userId, entry);
      setProfileView(loaded);
    } finally {
      setLoadingProfile(false);
    }
  };

  const openShortlistModal = (entry: LeaderboardRecord) => {
    if (!isApprovedCompany) return;
    setShortlistTarget(entry);
    setSelectedOppId(approvedOrActiveOpps[0]?.id || 'general');
    setPrivateNotes('');
    setShortlistError('');
  };

  const handleConfirmShortlist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isApprovedCompany || !company || !shortlistTarget || submittingShortlist) return;

    const chosenOpp =
      selectedOppId !== 'general'
        ? approvedOrActiveOpps.find((o) => o.id === selectedOppId)
        : undefined;
    const roleTitle = chosenOpp?.title || 'General Talent Pipeline';

    setShortlistError('');
    setSubmittingShortlist(true);
    try {
      await dataService.addToShortlist(
        {
          companyId: company.id,
          companyName: company.name,
          studentId: shortlistTarget.userId,
          studentName: shortlistTarget.userName,
          studentDomain: shortlistTarget.domainName || shortlistTarget.domainId || 'Virtual Internship',
          roleOrOpportunityTitle: roleTitle,
          ...(chosenOpp ? { opportunityId: chosenOpp.id, opportunityTitle: chosenOpp.title } : {}),
          source: 'leaderboard',
          status: 'shortlisted',
          ...(privateNotes.trim() ? { privateNotes: privateNotes.trim() } : {}),
        },
        { preventDuplicate: true }
      );
      setActionToast(`${shortlistTarget.userName} shortlisted for "${roleTitle}".`);
      setShortlistTarget(null);
      setPrivateNotes('');
    } catch (err: any) {
      setShortlistError(err?.message || 'Unable to shortlist candidate.');
    } finally {
      setSubmittingShortlist(false);
    }
  };

  const handleConfirmRemove = async () => {
    if (!removeTarget || !company?.id || removingShortlist) return;
    setRemovingShortlist(true);
    try {
      await dataService.removeFromShortlist(
        removeTarget.id,
        company.id,
        removeTarget.studentId
      );
      setActionToast(`${removeTarget.studentName} removed from shortlist.`);
      setRemoveTarget(null);
    } finally {
      setRemovingShortlist(false);
    }
  };

  const topThree = entries.slice(0, 3);

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="vi-card rounded-2xl p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-600 shrink-0">
            <Trophy className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-tight">
              Verified Intern Leaderboard
            </h1>
            <p className="text-xs sm:text-sm text-slate-600">
              Rankings computed strictly from verified project evaluations and difficulty-weighted points
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(['overall', 'weekly', 'monthly'] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={`min-h-[40px] px-3.5 py-1.5 rounded-full text-xs font-semibold capitalize transition-colors cursor-pointer whitespace-nowrap ${
                filter === f
                  ? 'bg-[#0A66C2] text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {f}
            </button>
          ))}
          <select
            value={domainId}
            onChange={(e) => setDomainId(e.target.value)}
            aria-label="Filter leaderboard by domain"
            className="min-h-[40px] px-3 py-1.5 rounded-full border border-slate-200 text-xs font-medium bg-white text-slate-900 max-w-full"
          >
            <option value="all">All Domains</option>
            {domains.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={loadLeaderboard}
            className="min-w-[40px] min-h-[40px] p-2 rounded-full border border-slate-200 hover:bg-slate-50 text-slate-600 cursor-pointer flex items-center justify-center"
            title="Refresh leaderboard"
            aria-label="Refresh leaderboard"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {actionToast && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-medium flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {actionToast}
          </span>
          <button
            type="button"
            onClick={() => setActionToast('')}
            className="p-1 text-emerald-700 hover:text-emerald-950 cursor-pointer"
            aria-label="Dismiss message"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {topThree.length >= 3 && (
        <StaggerGrid className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {topThree.map((entry, idx) => {
            const rankNum = entry.rank || idx + 1;
            const studentShortlists = activeShortlistsByStudent.get(entry.userId) || [];
            const isShortlisted = studentShortlists.length > 0;
            const accent =
              rankNum === 1
                ? 'border-amber-200 bg-gradient-to-b from-amber-50/50 to-white'
                : rankNum === 2
                ? 'border-slate-200 bg-gradient-to-b from-slate-50 to-white'
                : 'border-orange-200/80 bg-gradient-to-b from-orange-50/40 to-white';
            return (
              <StaggerItem key={entry.userId}>
                <TiltCard3D className={`h-full rounded-2xl border p-5 space-y-3 shadow-2xs ${accent}`}>
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 tabular-nums">
                      <Medal
                        className={`w-4 h-4 ${
                          rankNum === 1
                            ? 'text-amber-500'
                            : rankNum === 2
                            ? 'text-slate-400'
                            : 'text-amber-700'
                        }`}
                      />
                      Rank #{rankNum}
                    </span>
                    <span className="text-sm font-extrabold text-[#0A66C2] tabular-nums">
                      <AnimatedCounter value={entry.totalPoints} suffix=" pts" />
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <UserAvatar
                      name={entry.userName}
                      photoURL={entry.userPhoto}
                      size="md"
                    />
                    <div className="min-w-0">
                      <p className="font-bold text-sm text-slate-900 truncate">
                        {entry.userName}
                      </p>
                      <p className="text-xs text-slate-500 truncate">
                        {entry.domainName || entry.domainId || 'Virtual Internship'}
                      </p>
                    </div>
                  </div>
                  <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600 tabular-nums">
                    <span>{entry.tasksCompleted}/5 tasks</span>
                    <span className="font-bold text-[#057642]">{entry.averageScore}% avg</span>
                  </div>

                  {isApprovedCompany && (
                    <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openProfileModal(entry)}
                        className="min-h-[36px] flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-full border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" /> Profile
                      </button>
                      {isShortlisted ? (
                        <button
                          type="button"
                          onClick={() => setRemoveTarget(studentShortlists[0])}
                          className="min-h-[36px] flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-full bg-emerald-50 border border-emerald-200 text-[#057642] hover:bg-emerald-100 text-xs font-semibold cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" /> Shortlisted
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => openShortlistModal(entry)}
                          className="min-h-[36px] flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-full bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-semibold cursor-pointer"
                        >
                          <BookmarkCheck className="w-3.5 h-3.5" /> Shortlist
                        </button>
                      )}
                    </div>
                  )}
                </TiltCard3D>
              </StaggerItem>
            );
          })}
        </StaggerGrid>
      )}

      <div className="vi-card rounded-2xl overflow-hidden">
        {entries.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <Award className="w-10 h-10 text-slate-300 mx-auto" />
            <p className="font-semibold text-slate-900">No ranked submissions yet</p>
            <p className="text-sm text-slate-600">
              Complete and get your internship tasks verified to earn points and badges on the leaderboard.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <th className="py-3.5 px-4">Rank</th>
                  <th className="py-3.5 px-4">Intern</th>
                  <th className="py-3.5 px-4">Domain</th>
                  <th className="py-3.5 px-4 text-center">Tasks</th>
                  <th className="py-3.5 px-4 text-center">Avg Score</th>
                  <th className="py-3.5 px-4">Badges</th>
                  <th className="py-3.5 px-4 text-right">Points</th>
                  {isApprovedCompany && <th className="py-3.5 px-4 text-right">Recruiter Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {entries.map((entry, i) => {
                  const isMe = user?.uid === entry.userId;
                  const displayPhoto = isMe ? user?.photoURL || entry.userPhoto : entry.userPhoto;
                  const studentShortlists = activeShortlistsByStudent.get(entry.userId) || [];
                  const isShortlisted = studentShortlists.length > 0;
                  return (
                    <tr
                      key={entry.userId}
                      className={isMe ? 'bg-blue-50/50' : 'hover:bg-slate-50/80 transition-colors'}
                    >
                      <td className="py-3.5 px-4 font-bold tabular-nums">
                        <div className="flex items-center gap-1.5">
                          {entry.rank <= 3 ? (
                            <Medal
                              className={`w-5 h-5 ${
                                entry.rank === 1
                                  ? 'text-amber-500'
                                  : entry.rank === 2
                                  ? 'text-slate-400'
                                  : 'text-amber-700'
                              }`}
                            />
                          ) : (
                            <span className="text-slate-500">#{entry.rank || i + 1}</span>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-2.5">
                          <UserAvatar name={entry.userName} photoURL={displayPhoto} size="sm" />
                          <span className="font-semibold text-slate-900">
                            {entry.userName}{' '}
                            {isMe && <span className="text-xs text-[#0A66C2]">(You)</span>}
                          </span>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-600">
                        {entry.domainName || entry.domainId || 'Virtual Internship'}
                      </td>
                      <td className="py-3.5 px-4 text-center font-semibold tabular-nums">
                        {entry.tasksCompleted}/5
                      </td>
                      <td className="py-3.5 px-4 text-center tabular-nums">
                        <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-[#057642] text-xs font-bold">
                          {entry.averageScore}%
                        </span>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex flex-wrap gap-1">
                          {(entry.badges || []).slice(0, 3).map((b, idx) => (
                            <span
                              key={idx}
                              className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-medium"
                            >
                              {b}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-right font-extrabold text-[#0A66C2] tabular-nums">
                        {entry.totalPoints} pts
                      </td>
                      {isApprovedCompany && (
                        <td className="py-3.5 px-4 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => openProfileModal(entry)}
                              className="min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer whitespace-nowrap"
                            >
                              <Eye className="w-3.5 h-3.5" /> View Profile
                            </button>
                            {isShortlisted ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openShortlistModal(entry)}
                                  className="min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-emerald-50 border border-emerald-200 text-[#057642] hover:bg-emerald-100 text-xs font-semibold cursor-pointer whitespace-nowrap"
                                  title="Shortlisted — click to shortlist for another role"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" /> Shortlisted
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setRemoveTarget(studentShortlists[0])}
                                  className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center p-1.5 rounded-full border border-red-200 text-red-600 hover:bg-red-50 cursor-pointer"
                                  aria-label={`Remove ${entry.userName} from shortlist`}
                                  title="Remove from shortlist"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => openShortlistModal(entry)}
                                className="min-h-[36px] inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                              >
                                <BookmarkCheck className="w-3.5 h-3.5" /> Shortlist Candidate
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Candidate Public Profile Modal (Verified Companies Only, Zero PII) */}
      {profileEntry && isApprovedCompany && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="candidate-profile-title"
          onClick={() => setProfileEntry(null)}
        >
          <div
            className="w-full max-w-xl bg-white rounded-2xl border border-slate-200 shadow-2xl my-auto max-h-[90dvh] overflow-y-auto p-5 sm:p-6 space-y-4 text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-3 min-w-0">
                <UserAvatar
                  name={profileView?.displayName || profileEntry.userName}
                  photoURL={profileView?.photoURL || profileEntry.userPhoto}
                  size="md"
                />
                <div className="min-w-0">
                  <h2 id="candidate-profile-title" className="text-base font-extrabold text-slate-900 truncate">
                    {profileView?.displayName || profileEntry.userName}
                  </h2>
                  <p className="text-xs font-semibold text-[#0A66C2] truncate">
                    {profileView?.domainName || profileEntry.domainName || 'Virtual Internship'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setProfileEntry(null)}
                className="min-w-[40px] min-h-[40px] rounded-xl text-slate-500 hover:bg-slate-100 flex items-center justify-center cursor-pointer shrink-0"
                aria-label="Close profile preview"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {loadingProfile && !profileView ? (
              <div className="py-8 text-center text-slate-500">Loading verified portfolio...</div>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-2.5">
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                    <p className="text-[11px] text-slate-500">Leaderboard Rank</p>
                    <p className="text-base font-extrabold text-slate-900 tabular-nums mt-0.5">
                      #{profileEntry.rank || profileView?.rank || '-'}
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                    <p className="text-[11px] text-slate-500">Avg Evaluation</p>
                    <p className="text-base font-extrabold text-[#057642] tabular-nums mt-0.5">
                      {profileView?.averageScore ?? profileEntry.averageScore}%
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                    <p className="text-[11px] text-slate-500">Tasks Verified</p>
                    <p className="text-base font-extrabold text-[#0A66C2] tabular-nums mt-0.5">
                      {profileView?.completedTasksCount ?? profileEntry.tasksCompleted}/5
                    </p>
                  </div>
                </div>

                {profileView?.bio && (
                  <p className="text-slate-700 leading-relaxed">{profileView.bio}</p>
                )}

                {((profileView?.skills && profileView.skills.length > 0) ||
                  (profileEntry.badges && profileEntry.badges.length > 0)) && (
                  <div className="space-y-1.5">
                    <p className="font-bold text-slate-900">Verified Skills & Badges</p>
                    <div className="flex flex-wrap gap-1.5">
                      {Array.from(
                        new Set([...(profileView?.skills || []), ...(profileEntry.badges || [])])
                      )
                        .slice(0, 10)
                        .map((sk) => (
                          <span
                            key={sk}
                            className="px-2.5 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-medium"
                          >
                            {sk}
                          </span>
                        ))}
                    </div>
                  </div>
                )}

                {profileView?.verifiedProjects && profileView.verifiedProjects.length > 0 && (
                  <div className="space-y-2">
                    <p className="font-bold text-slate-900">Verified Project Deliverables</p>
                    <div className="space-y-2">
                      {profileView.verifiedProjects.slice(0, 5).map((proj) => {
                        const gh = getSafeExternalHref(proj.githubUrl);
                        const demo = getSafeExternalHref(proj.projectUrl);
                        return (
                          <div
                            key={`${proj.taskNumber}-${proj.title}`}
                            className="rounded-xl border border-slate-200 p-3 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70"
                          >
                            <div>
                              <p className="font-semibold text-slate-900">
                                Task {proj.taskNumber}: {proj.title}
                              </p>
                              <p className="text-[11px] text-[#057642] font-semibold">
                                Score: {proj.score}/100
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              {gh && (
                                <a
                                  href={gh}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white border border-slate-200 text-slate-700 font-semibold hover:bg-slate-100"
                                >
                                  <Github className="w-3 h-3" /> Code
                                </a>
                              )}
                              {demo && (
                                <a
                                  href={demo}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white border border-slate-200 text-[#0A66C2] font-semibold hover:bg-slate-100"
                                >
                                  <Globe className="w-3 h-3" /> Demo
                                </a>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  {getSafeExternalHref(profileView?.githubProfileUrl) && (
                    <a
                      href={getSafeExternalHref(profileView?.githubProfileUrl)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full border border-slate-200 text-slate-800 font-semibold hover:bg-slate-50"
                    >
                      <Github className="w-3.5 h-3.5" /> GitHub <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                  {getSafeExternalHref(profileView?.linkedinProfileUrl) && (
                    <a
                      href={getSafeExternalHref(profileView?.linkedinProfileUrl)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full border border-slate-200 text-slate-800 font-semibold hover:bg-slate-50"
                    >
                      LinkedIn <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                  {profileView?.consentShareResume !== false &&
                    getSafeExternalHref(profileView?.resumeUrl) && (
                      <a
                        href={getSafeExternalHref(profileView?.resumeUrl)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full border border-slate-200 text-[#0A66C2] font-semibold hover:bg-slate-50"
                      >
                        <FileText className="w-3.5 h-3.5" /> Resume <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                </div>

                <div className="pt-3 border-t border-slate-100 flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setProfileEntry(null)}
                    className="min-h-[44px] px-4 py-2 rounded-full border border-slate-200 text-slate-700 font-semibold cursor-pointer"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const target = profileEntry;
                      setProfileEntry(null);
                      openShortlistModal(target);
                    }}
                    className="min-h-[44px] inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-[#0A66C2] hover:bg-[#004182] text-white font-semibold cursor-pointer"
                  >
                    <BookmarkCheck className="w-4 h-4" />
                    {(activeShortlistsByStudent.get(profileEntry.userId)?.length || 0) > 0
                      ? 'Shortlist for Role'
                      : 'Shortlist Candidate'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Opportunity Selector Modal for Leaderboard Shortlisting */}
      {shortlistTarget && isApprovedCompany && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="shortlist-modal-title"
          onClick={() => setShortlistTarget(null)}
        >
          <form
            onSubmit={handleConfirmShortlist}
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-2xl my-auto max-h-[90dvh] overflow-y-auto p-5 sm:p-6 space-y-4 text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="shortlist-modal-title" className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                  <Briefcase className="w-4 h-4 text-[#0A66C2]" />
                  Shortlist {shortlistTarget.userName}
                </h2>
                <p className="text-slate-600 mt-1">
                  Select an internship or job role to link with this shortlist.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShortlistTarget(null)}
                className="min-w-[40px] min-h-[40px] rounded-xl text-slate-500 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
                aria-label="Close shortlist dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {shortlistError && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 font-medium">
                {shortlistError}
              </div>
            )}

            <div>
              <label htmlFor="leaderboard-opp-select" className="block font-bold text-slate-800 mb-1.5">
                Opportunity / Role
              </label>
              <select
                id="leaderboard-opp-select"
                value={selectedOppId}
                onChange={(e) => setSelectedOppId(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-900 text-xs"
              >
                {approvedOrActiveOpps.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.title} ({o.approvalStatus})
                  </option>
                ))}
                <option value="general">General Talent Pipeline</option>
              </select>
            </div>

            <div>
              <label htmlFor="leaderboard-shortlist-notes" className="block font-bold text-slate-800 mb-1.5">
                Private Recruiter Notes (Optional — confidential to your company)
              </label>
              <textarea
                id="leaderboard-shortlist-notes"
                rows={3}
                maxLength={2000}
                value={privateNotes}
                onChange={(e) => setPrivateNotes(e.target.value)}
                placeholder="Add internal evaluation notes or interview priority..."
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
              />
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShortlistTarget(null)}
                className="min-h-[44px] px-4 py-2 rounded-full border border-slate-200 text-slate-700 font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingShortlist}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-[#0A66C2] hover:bg-[#004182] disabled:opacity-60 text-white font-semibold cursor-pointer"
              >
                <BookmarkCheck className="w-4 h-4" />
                {submittingShortlist ? 'Shortlisting...' : 'Confirm Shortlist'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Confirm Remove Shortlist Dialog */}
      {removeTarget && isApprovedCompany && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          onClick={() => setRemoveTarget(null)}
        >
          <div
            className="w-full max-w-sm bg-white rounded-2xl border border-slate-200 shadow-2xl my-auto max-h-[90dvh] overflow-y-auto p-5 space-y-4 text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-extrabold text-slate-900">Remove from Shortlist?</h3>
            <p className="text-slate-600 leading-relaxed">
              Remove <strong>{removeTarget.studentName}</strong> from{' '}
              <strong>{removeTarget.opportunityTitle || removeTarget.roleOrOpportunityTitle}</strong>?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRemoveTarget(null)}
                className="min-h-[44px] px-4 py-2 rounded-full border border-slate-200 text-slate-700 font-semibold cursor-pointer"
              >
                Keep
              </button>
              <button
                type="button"
                disabled={removingShortlist}
                onClick={handleConfirmRemove}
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
