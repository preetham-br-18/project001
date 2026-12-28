import { auth } from '../firebase/firebase';
import type {
  AmbassadorApplication,
  AmbassadorCertificate,
  AmbassadorCommissionRecord,
  AmbassadorCompetition,
  AmbassadorDashboardPayload,
  AmbassadorLeaderboardEntry,
  AmbassadorLedgerEntry,
  AmbassadorMonthlySaleRow,
  AmbassadorPayoutMethod,
  AmbassadorProgramSettings,
  AmbassadorRecord,
  AmbassadorReferralRecord,
  AmbassadorRewardAward,
  AmbassadorRewardType,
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

  async getLeaderboard(): Promise<{
    leaderboardPublic: boolean;
    entries: AmbassadorLeaderboardEntry[];
    message?: string;
  }> {
    const headers = await getHeaders(true);
    const res = await fetch('/api/ambassador/leaderboard', { headers, cache: 'no-store' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Unable to load leaderboard.');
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

  // Admin methods
  async getAdminOverview(): Promise<{
    applications: AmbassadorApplication[];
    ambassadors: AmbassadorRecord[];
    referrals: AmbassadorReferralRecord[];
    certificates: AmbassadorCertificate[];
    commissions: AmbassadorCommissionRecord[];
    withdrawals: AmbassadorWithdrawalRecord[];
    ledger: AmbassadorLedgerEntry[];
    competitions: AmbassadorCompetition[];
    rewards: AmbassadorRewardAward[];
    monthlySales: AmbassadorMonthlySaleRow[];
    settings: AmbassadorProgramSettings;
    leaderboard: AmbassadorLeaderboardEntry[];
  }> {
    const headers = await getHeaders(true);
    const res = await fetch('/api/ambassador/admin/overview', { headers, cache: 'no-store' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Unable to load ambassador management data.');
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
    application: AmbassadorApplication;
    ambassador?: AmbassadorRecord;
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

  async updateAmbassadorStatus(
    id: string,
    patch: { status?: 'active' | 'suspended'; ambassadorId?: string }
  ): Promise<{ success: boolean; ambassador: AmbassadorRecord }> {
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
    reason?: string
  ): Promise<{
    success: boolean;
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
        body: JSON.stringify({ action, reason }),
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Failed to update certificate.');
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
