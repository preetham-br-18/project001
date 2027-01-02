import { doc, getDoc } from 'firebase/firestore';
import { auth, db } from '../firebase/firebase';
import type {
  AmbassadorActivityRecord,
  AmbassadorActivityStatus,
  AmbassadorActivityType,
  AmbassadorApplication,
  AmbassadorAuditLogEntry,
  AmbassadorCertificate,
  AmbassadorCertificateType,
  AmbassadorCommissionRecord,
  AmbassadorCompetition,
  AmbassadorCompletionStatus,
  AmbassadorDashboardPayload,
  AmbassadorDesignation,
  AmbassadorDocumentRecord,
  AmbassadorLeaderboardEntry,
  AmbassadorLedgerEntry,
  AmbassadorMonthlySaleRow,
  AmbassadorPayoutMethod,
  AmbassadorPointEntry,
  AmbassadorProgramSettings,
  AmbassadorPublicVerificationPayload,
  AmbassadorRecord,
  AmbassadorReferralRecord,
  AmbassadorRewardAward,
  AmbassadorRewardType,
  AmbassadorVerificationStatus,
  AmbassadorWalletSummary,
  AmbassadorWithdrawalRecord,
} from '../types';

async function getHeaders(includeAuth = true): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (includeAuth) {
    try {
      const token = await auth?.currentUser?.getIdToken();
      if (token) headers.Authorization = `Bearer ${token}`;
    } catch {}
  }
  return headers;
}

export const ambassadorService = {
  async getPublicInfo(): Promise<{
    settings: AmbassadorProgramSettings;
    totalActiveAmbassadors: number;
    leaderboard: AmbassadorLeaderboardEntry[];
    competitions: AmbassadorCompetition[];
  }> {
    const res = await fetch('/api/ambassador/public-info', { cache: 'no-store' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Unable to load Ambassador program details.');
    return data;
  },

  async getLeaderboard(params?: {
    scope?: 'overall' | 'monthly' | 'college' | 'cohort';
    month?: string;
    college?: string;
    cohort?: string;
  }): Promise<{
    leaderboardPublic: boolean;
    scope?: string;
    monthKey?: string;
    availableColleges?: string[];
    availableCohorts?: string[];
    entries: AmbassadorLeaderboardEntry[];
    message?: string;
  }> {
    const qs = new URLSearchParams();
    if (params?.scope) qs.set('scope', params.scope);
    if (params?.month) qs.set('month', params.month);
    if (params?.college) qs.set('college', params.college);
    if (params?.cohort) qs.set('cohort', params.cohort);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    const headers = await getHeaders(true);
    const res = await fetch(`/api/ambassador/leaderboard${suffix}`, { headers, cache: 'no-store' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Unable to load leaderboard.');
    return data;
  },

  async submitActivity(payload: {
    title: string;
    type: AmbassadorActivityType;
    description: string;
    activityDate: string;
    studentsReached?: number;
    evidenceUrl?: string;
    notes?: string;
  }): Promise<{
    success: boolean;
    message: string;
    activity: AmbassadorActivityRecord;
  }> {
    const headers = await getHeaders(true);
    const res = await fetch('/api/ambassador/activities', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Unable to submit activity.');
    return data;
  },

  async validateCode(code: string): Promise<{
    valid: boolean;
    referralCode?: string;
    ambassadorName?: string;
    college?: string;
  }> {
    const res = await fetch(`/api/ambassador/validate-code/${encodeURIComponent(code)}`, {
      cache: 'no-store',
    });
    return res.json().catch(() => ({ valid: false }));
  },

  async submitApplication(payload: {
    fullName: string;
    email: string;
    phone: string;
    college: string;
    university: string;
    department: string;
    yearSemester: string;
    linkedinUrl: string;
    motivation: string;
  }): Promise<{ success: boolean; message: string; application: AmbassadorApplication }> {
    const headers = await getHeaders(true);
    const res = await fetch('/api/ambassador/apply', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Unable to submit application.');
    return data;
  },

  async getMyDashboard(): Promise<AmbassadorDashboardPayload> {
    const headers = await getHeaders(true);
    const res = await fetch('/api/ambassador/me', { headers, cache: 'no-store' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Unable to load ambassador dashboard.');
    return data;
  },

  async attributeReferral(referralCode: string): Promise<{
    attributed: boolean;
    status?: string;
    ambassadorName?: string;
    error?: string;
  }> {
    const headers = await getHeaders(true);
    const res = await fetch('/api/ambassador/referrals/attribute', {
      method: 'POST',
      headers,
      body: JSON.stringify({ referralCode }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { attributed: false, error: data?.error || 'Referral attribution skipped.' };
    }
    return data;
  },

  async requestWithdrawal(payload: {
    amountInr: number;
    payoutMethod: AmbassadorPayoutMethod;
    upiId?: string;
    bankAccountHolder?: string;
    bankAccountNumber?: string;
    bankIfsc?: string;
    bankName?: string;
  }): Promise<{
    success: boolean;
    message: string;
    withdrawal: AmbassadorWithdrawalRecord;
    wallet: AmbassadorWalletSummary;
  }> {
    const headers = await getHeaders(true);
    const res = await fetch('/api/ambassador/withdrawals/request', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Unable to submit withdrawal request.');
    return data;
  },

  async verifyCertificate(certificateId: string): Promise<{
    valid: boolean;
    certificate?: AmbassadorCertificate;
    error?: string;
  }> {
    const res = await fetch(
      `/api/ambassador/certificates/verify/${encodeURIComponent(certificateId)}`,
      { cache: 'no-store' }
    );
    return res.json().catch(() => ({ valid: false, error: 'Unable to verify certificate.' }));
  },

  async verifyAmbassadorId(ambassadorId: string): Promise<AmbassadorPublicVerificationPayload> {
    const cleanId = String(ambassadorId || '').trim().toUpperCase();
    const disclaimer =
      'Official digital identification issued exclusively for the VirIntern Student Ambassador Program. This is not a government-issued identity card.';
    const verifiedAt = new Date().toISOString();

    if (!cleanId || cleanId.length < 3) {
      return {
        status: 'NOT_FOUND',
        verified: false,
        ambassadorId: cleanId,
        verifiedAt,
        disclaimer,
        message: 'Invalid Ambassador ID format.',
      };
    }

    try {
      const res = await fetch(
        `/api/ambassador/verify/${encodeURIComponent(cleanId)}`,
        { cache: 'no-store' }
      );
      const data = await res.json().catch(() => null);
      if (data && typeof data.status === 'string' && data.status !== 'NOT_FOUND') {
        return data as AmbassadorPublicVerificationPayload;
      }
    } catch {
      // Proceed to direct Firestore public projection lookup
    }

    // Direct client-side Firestore lookup of sanitized /ambassador_verification_public/{ID}
    // Works completely independently of login state and serverless cold starts.
    if (db && /^[a-zA-Z0-9_-]{1,128}$/.test(cleanId)) {
      try {
        const snap = await getDoc(doc(db, 'ambassador_verification_public', cleanId));
        if (snap.exists()) {
          const p = snap.data() as Record<string, any>;
          const rawStatus = String(p.status || 'VALID').toUpperCase() as AmbassadorVerificationStatus;
          const isVerified = rawStatus === 'VALID' || rawStatus === 'VERIFIED';
          return {
            status: rawStatus,
            verified: isVerified,
            ambassadorId: String(p.ambassadorId || cleanId).toUpperCase(),
            name: String(p.name || ''),
            college: String(p.college || ''),
            programName: String(p.programName || 'VirIntern Student Ambassador Program 2027'),
            programDuration: String(p.programDuration || '3 Months'),
            appointmentStatus: String(
              p.appointmentStatus ||
                (isVerified
                  ? 'Approved & Active'
                  : rawStatus === 'REVOKED'
                  ? 'Revoked'
                  : rawStatus === 'SUSPENDED'
                  ? 'Suspended'
                  : 'Completed / Expired')
            ),
            issuedAt: p.issuedAt ? String(p.issuedAt) : undefined,
            designation: String(p.designation || 'Student Ambassador'),
            cohortName: String(p.cohortName || 'January–March 2027'),
            validFrom: p.validFrom ? String(p.validFrom) : undefined,
            validUntil: p.validUntil ? String(p.validUntil) : undefined,
            idCardSerial: p.idCardSerial ? String(p.idCardSerial) : undefined,
            idCardStatus: p.idCardStatus,
            revokedReason: rawStatus === 'REVOKED' ? String(p.revokedReason || '') || undefined : undefined,
            verifiedAt,
            disclaimer,
            message: isVerified
              ? 'Verified active VirIntern Student Ambassador.'
              : rawStatus === 'REVOKED'
              ? 'This Ambassador appointment / ID card has been revoked by VirIntern.'
              : rawStatus === 'SUSPENDED'
              ? 'This Ambassador account is currently suspended.'
              : 'This Ambassador program validity period has expired.',
          };
        }
      } catch {
        // Ignore if rules not yet deployed or offline
      }
    }

    return {
      status: 'NOT_FOUND',
      verified: false,
      ambassadorId: cleanId,
      verifiedAt,
      disclaimer,
      message: 'No VirIntern Student Ambassador record found for this ID.',
    };
  },

  async getDocumentById(docId: string): Promise<{ document: AmbassadorDocumentRecord }> {
    const headers = await getHeaders(true);
    const res = await fetch(`/api/ambassador/documents/${encodeURIComponent(docId)}`, {
      headers,
      cache: 'no-store',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Unable to load document.');
    return data;
  },

  // Admin methods
  async getAdminOverview(): Promise<{
    applications: AmbassadorApplication[];
    ambassadors: AmbassadorRecord[];
    referrals: AmbassadorReferralRecord[];
    certificates: AmbassadorCertificate[];
    documents?: AmbassadorDocumentRecord[];
    commissions: AmbassadorCommissionRecord[];
    withdrawals: AmbassadorWithdrawalRecord[];
    ledger: AmbassadorLedgerEntry[];
    competitions: AmbassadorCompetition[];
    rewards: AmbassadorRewardAward[];
    activities: AmbassadorActivityRecord[];
    pointsHistory: AmbassadorPointEntry[];
    auditLogs: AmbassadorAuditLogEntry[];
    monthlySales: AmbassadorMonthlySaleRow[];
    settings: AmbassadorProgramSettings;
    leaderboard: AmbassadorLeaderboardEntry[];
    storageStatus?: {
      mode: 'firestore_service_account' | 'firestore_user_token' | 'local_ephemeral';
      firestoreConfigured: boolean;
      lastSyncOk: boolean;
      lastSyncAt: string | null;
      lastSyncError: string | null;
    };
  }> {
    const headers = await getHeaders(true);
    const res = await fetch('/api/ambassador/admin/overview', { headers, cache: 'no-store' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Unable to load ambassador management data.');
    return data;
  },

  async getAdminAmbassadorDetail(id: string): Promise<{
    ambassador: AmbassadorRecord;
    application: AmbassadorApplication | null;
    referrals: AmbassadorReferralRecord[];
    commissions: AmbassadorCommissionRecord[];
    wallet: AmbassadorWalletSummary;
    withdrawals: AmbassadorWithdrawalRecord[];
    ledger: AmbassadorLedgerEntry[];
    rewards: AmbassadorRewardAward[];
    activities: AmbassadorActivityRecord[];
    pointsHistory: AmbassadorPointEntry[];
    certificates: AmbassadorCertificate[];
    documents?: AmbassadorDocumentRecord[];
    idCard?: AmbassadorDocumentRecord | null;
    appointmentLetter?: AmbassadorDocumentRecord | null;
    verificationStatus?: AmbassadorVerificationStatus;
    auditLogs: AmbassadorAuditLogEntry[];
    certificate: AmbassadorCertificate | null;
    matchedBy?: string;
  }> {
    const headers = await getHeaders(true);
    const res = await fetch(`/api/ambassador/admin/ambassadors/${encodeURIComponent(id)}`, {
      headers,
      cache: 'no-store',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Ambassador not found.');
    return data;
  },

  async reviewApplication(
    applicationId: string,
    params: {
      decision: 'approve' | 'reject';
      adminNote?: string;
      customAmbassadorId?: string;
      customReferralCode?: string;
    }
  ): Promise<{
    success: boolean;
    alreadyApproved?: boolean;
    storageWarning?: string;
    application: AmbassadorApplication;
    ambassador?: AmbassadorRecord;
    idCard?: AmbassadorDocumentRecord | null;
    appointmentLetter?: AmbassadorDocumentRecord | null;
    documents?: AmbassadorDocumentRecord[];
  }> {
    const headers = await getHeaders(true);
    const res = await fetch(
      `/api/ambassador/admin/applications/${encodeURIComponent(applicationId)}/review`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(params),
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Failed to review application.');
    return data;
  },

  async updateAmbassadorProfile(
    id: string,
    patch: Partial<{
      status: 'active' | 'suspended';
      statusAuditReason: string;
      ambassadorId: string;
      referralCode: string;
      name: string;
      phone: string;
      college: string;
      university: string;
      department: string;
      yearSemester: string;
      linkedinUrl: string;
      cohortName: string;
      programStartDate: string;
      programEndDate: string;
      designation: AmbassadorDesignation;
      designationNote: string;
      completionStatus: AmbassadorCompletionStatus;
    }>
  ): Promise<{ success: boolean; storageWarning?: string; ambassador: AmbassadorRecord }> {
    const headers = await getHeaders(true);
    const res = await fetch(`/api/ambassador/admin/ambassadors/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify(patch),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Failed to update ambassador.');
    return data;
  },

  async reviewActivity(
    activityId: string,
    params: {
      decision: Exclude<AmbassadorActivityStatus, 'pending_review'>;
      adminFeedback?: string;
      pointsOverride?: number;
    }
  ): Promise<{
    success: boolean;
    pointAwardedNow?: boolean;
    activity: AmbassadorActivityRecord;
    ambassador: AmbassadorRecord | null;
  }> {
    const headers = await getHeaders(true);
    const res = await fetch(
      `/api/ambassador/admin/activities/${encodeURIComponent(activityId)}/review`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(params),
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Failed to review activity.');
    return data;
  },

  async adjustPoints(
    ambassadorId: string,
    payload: { points: number; reason: string }
  ): Promise<{
    success: boolean;
    entry: AmbassadorPointEntry;
    ambassador: AmbassadorRecord | null;
  }> {
    const headers = await getHeaders(true);
    const res = await fetch(
      `/api/ambassador/admin/ambassadors/${encodeURIComponent(ambassadorId)}/points`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Failed to adjust points.');
    return data;
  },

  async markReferralMilestone(
    referralId: string,
    milestone: 'profile_complete' | 'project_completed'
  ): Promise<{
    success: boolean;
    referral: AmbassadorReferralRecord;
    ambassador: AmbassadorRecord | null;
  }> {
    const headers = await getHeaders(true);
    const res = await fetch(
      `/api/ambassador/admin/referrals/${encodeURIComponent(referralId)}/milestone`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ milestone }),
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Failed to record referral milestone.');
    return data;
  },

  async updateAmbassadorStatus(
    id: string,
    patch: { status?: 'active' | 'suspended'; ambassadorId?: string }
  ): Promise<{ success: boolean; storageWarning?: string; ambassador: AmbassadorRecord }> {
    const headers = await getHeaders(true);
    const res = await fetch(`/api/ambassador/admin/ambassadors/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify(patch),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Failed to update ambassador.');
    return data;
  },

  async verifyReferral(
    referralId: string,
    action: 'verify' | 'flag_fraud',
    fraudReason?: string
  ): Promise<{
    success: boolean;
    referral: AmbassadorReferralRecord;
    ambassador: AmbassadorRecord | null;
  }> {
    const headers = await getHeaders(true);
    const res = await fetch(
      `/api/ambassador/admin/referrals/${encodeURIComponent(referralId)}/verify`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ action, fraudReason }),
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Failed to update referral verification.');
    return data;
  },

  async updateCommissionStatus(
    commissionId: string,
    action: 'release' | 'hold' | 'reverse',
    reason?: string
  ): Promise<{
    success: boolean;
    commission: AmbassadorCommissionRecord;
    ambassador: AmbassadorRecord | null;
  }> {
    const headers = await getHeaders(true);
    const res = await fetch(
      `/api/ambassador/admin/commissions/${encodeURIComponent(commissionId)}/action`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ action, reason }),
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Failed to update commission.');
    return data;
  },

  async reviewWithdrawal(
    withdrawalId: string,
    params: {
      action: 'approve' | 'reject' | 'mark_paid';
      adminNote?: string;
      transactionReference?: string;
    }
  ): Promise<{
    success: boolean;
    withdrawal: AmbassadorWithdrawalRecord;
    ambassador: AmbassadorRecord | null;
  }> {
    const headers = await getHeaders(true);
    const res = await fetch(
      `/api/ambassador/admin/withdrawals/${encodeURIComponent(withdrawalId)}/review`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(params),
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Failed to update withdrawal request.');
    return data;
  },

  async createCompetition(payload: {
    title: string;
    monthKey: string;
    targetRevenueInr: number;
    targetSalesCount: number;
    prizePoolInr: number;
    eligibilityNote: string;
    payoutTimeline?: string;
    approvedForDisplay?: boolean;
    status: 'draft' | 'active' | 'completed';
  }): Promise<{ success: boolean; competition: AmbassadorCompetition }> {
    const headers = await getHeaders(true);
    const res = await fetch('/api/ambassador/admin/competitions', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Failed to create competition.');
    return data;
  },

  async updateCompetition(
    id: string,
    patch: Partial<AmbassadorCompetition>
  ): Promise<{ success: boolean; competition: AmbassadorCompetition }> {
    const headers = await getHeaders(true);
    const res = await fetch(`/api/ambassador/admin/competitions/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify(patch),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Failed to update competition.');
    return data;
  },

  async awardReward(payload: {
    ambassadorDocId: string;
    competitionId?: string;
    type: AmbassadorRewardType;
    title: string;
    description: string;
    amountInr?: number;
    resourceUrl?: string;
  }): Promise<{
    success: boolean;
    reward: AmbassadorRewardAward;
    ambassador: AmbassadorRecord | null;
  }> {
    const headers = await getHeaders(true);
    const res = await fetch('/api/ambassador/admin/rewards/award', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Failed to award reward.');
    return data;
  },

  async manageCertificate(
    ambassadorDocId: string,
    action: 'issue' | 'revoke',
    reason?: string,
    certificateType?: AmbassadorCertificateType,
    certificateId?: string
  ): Promise<{
    success: boolean;
    alreadyIssued?: boolean;
    certificate?: AmbassadorCertificate;
    ambassador?: AmbassadorRecord;
    revoked?: boolean;
  }> {
    const headers = await getHeaders(true);
    const res = await fetch(
      `/api/ambassador/admin/ambassadors/${encodeURIComponent(ambassadorDocId)}/certificate`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ action, reason, certificateType, certificateId }),
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Failed to update certificate.');
    return data;
  },

  async regenerateAmbassadorDocuments(
    ambassadorDocId: string,
    payload: {
      type?: 'id_card' | 'appointment_letter' | 'both';
      action?: 'regenerate' | 'reissue';
      reason?: string;
    }
  ): Promise<{
    success: boolean;
    idCard: AmbassadorDocumentRecord | null;
    appointmentLetter: AmbassadorDocumentRecord | null;
    documents: AmbassadorDocumentRecord[];
    verificationStatus: AmbassadorVerificationStatus;
  }> {
    const headers = await getHeaders(true);
    const res = await fetch(
      `/api/ambassador/admin/ambassadors/${encodeURIComponent(ambassadorDocId)}/documents/regenerate`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Failed to regenerate documents.');
    return data;
  },

  async revokeAmbassadorDocuments(
    ambassadorDocId: string,
    payload: {
      type?: 'id_card' | 'appointment_letter' | 'both';
      documentId?: string;
      reason: string;
    }
  ): Promise<{
    success: boolean;
    revokedCount: number;
    idCard: AmbassadorDocumentRecord | null;
    appointmentLetter: AmbassadorDocumentRecord | null;
    documents: AmbassadorDocumentRecord[];
    verificationStatus: AmbassadorVerificationStatus;
  }> {
    const headers = await getHeaders(true);
    const res = await fetch(
      `/api/ambassador/admin/ambassadors/${encodeURIComponent(ambassadorDocId)}/documents/revoke`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Failed to revoke documents.');
    return data;
  },

  async revokeAmbassadorAppointment(
    ambassadorDocId: string,
    reason: string
  ): Promise<{
    success: boolean;
    firestoreSynced?: boolean;
    storageWarning?: string;
    ambassador: AmbassadorRecord;
    revokedDocumentsCount: number;
    idCard: AmbassadorDocumentRecord | null;
    appointmentLetter: AmbassadorDocumentRecord | null;
    documents: AmbassadorDocumentRecord[];
    verificationStatus: AmbassadorVerificationStatus;
  }> {
    const headers = await getHeaders(true);
    const res = await fetch(
      `/api/ambassador/admin/ambassadors/${encodeURIComponent(ambassadorDocId)}/revoke`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ reason }),
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Failed to revoke ambassador appointment.');
    return data;
  },

  async updateSettings(
    patch: Partial<AmbassadorProgramSettings>
  ): Promise<{ success: boolean; settings: AmbassadorProgramSettings }> {
    const headers = await getHeaders(true);
    const res = await fetch('/api/ambassador/admin/settings', {
      method: 'PUT',
      headers,
      body: JSON.stringify(patch),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Failed to save ambassador settings.');
    return data;
  },
};
