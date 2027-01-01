import { YOUTUBE_CONFIG } from '../firebase/config';
import { auth } from '../firebase/firebase';

export type YouTubeClientVerificationStatus =
  | 'verified'
  | 'not_subscribed'
  | 'permission_denied'
  | 'token_expired'
  | 'api_error'
  | 'unconfigured'
  | 'manual_review_required';

export interface SubscriptionVerificationResult {
  verified: boolean;
  status: YouTubeClientVerificationStatus;
  message: string;
  channelTitle?: string;
  channelHandle?: string;
  channelThumbnail?: string;
  subscriberName?: string;
  method?: 'youtube_oauth_subscriptions_api' | 'manual_review';
  details?: {
    channelId: string;
    verifiedAt: string;
    subscriberIdentifier?: string;
    apiStatus?: string;
    pagesChecked?: number;
  };
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            callback: (resp: {
              access_token?: string;
              error?: string;
              error_description?: string;
            }) => void;
            error_callback?: (err: { type?: string; message?: string }) => void;
          }) => {
            requestAccessToken: (options?: { prompt?: string }) => void;
          };
        };
      };
    };
  }
}

const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';
const YOUTUBE_READONLY_SCOPE = 'https://www.googleapis.com/auth/youtube.readonly';

async function loadGoogleIdentityScript(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (window.google?.accounts?.oauth2) return true;

  return new Promise((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${GIS_SCRIPT_SRC}"]`
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(Boolean(window.google?.accounts?.oauth2)));
      existing.addEventListener('error', () => resolve(false));
      return;
    }
    const script = document.createElement('script');
    script.src = GIS_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve(Boolean(window.google?.accounts?.oauth2));
    script.onerror = () => resolve(false);
    document.head.appendChild(script);
  });
}

async function getFirebaseAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  try {
    const token = await auth?.currentUser?.getIdToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  } catch {
    // Backend handles missing auth cleanly
  }
  return headers;
}

class YouTubeVerificationService {
  private targetChannelId =
    (import.meta as any).env?.VITE_YOUTUBE_CHANNEL_ID || YOUTUBE_CONFIG.channelId;
  private targetChannelHandle = YOUTUBE_CONFIG.channelHandle;
  private oauthClientId = String(
    (import.meta as any).env?.VITE_YOUTUBE_CLIENT_ID || ''
  ).trim();

  /**
   * Requests a short-lived Google OAuth 2.0 access token (youtube.readonly) via
   * Google Identity Services and verifies subscription status server-side via
   * YouTube Data API v3 `subscriptions.list?mine=true`.
   *
   * NEVER stores Google passwords, NEVER persists OAuth tokens, and NEVER
   * fabricates `verified: true` when API/OAuth fails or is unconfigured.
   */
  public async verifyWithGoogleOAuth(
    studentIdentifier?: string
  ): Promise<SubscriptionVerificationResult> {
    const verifiedAt = new Date().toISOString();
    const studentLabel = (studentIdentifier || '').trim() || undefined;

    if (!this.oauthClientId) {
      return {
        verified: false,
        status: 'unconfigured',
        message:
          'Automated YouTube OAuth verification is not configured on this environment yet. Submit your YouTube handle for admin manual review.',
        channelHandle: this.targetChannelHandle,
        subscriberName: studentLabel,
        method: 'manual_review',
        details: {
          channelId: this.targetChannelId,
          verifiedAt,
          subscriberIdentifier: studentLabel,
          apiStatus: 'oauth_client_id_missing',
        },
      };
    }

    const scriptLoaded = await loadGoogleIdentityScript();
    if (!scriptLoaded || !window.google?.accounts?.oauth2) {
      return {
        verified: false,
        status: 'api_error',
        message:
          'Could not load Google sign-in verification service. Your subscription was NOT marked as unsubscribed — retry or submit your handle for manual review.',
        channelHandle: this.targetChannelHandle,
        subscriberName: studentLabel,
        method: 'manual_review',
        details: {
          channelId: this.targetChannelId,
          verifiedAt,
          subscriberIdentifier: studentLabel,
          apiStatus: 'gis_unavailable',
        },
      };
    }

    const tokenResult = await new Promise<{
      accessToken?: string;
      denied?: boolean;
      errorMessage?: string;
    }>((resolve) => {
      try {
        const client = window.google!.accounts!.oauth2!.initTokenClient({
          client_id: this.oauthClientId,
          scope: YOUTUBE_READONLY_SCOPE,
          callback: (resp) => {
            if (resp.error) {
              resolve({
                denied: resp.error === 'access_denied',
                errorMessage: resp.error_description || resp.error,
              });
              return;
            }
            resolve({ accessToken: resp.access_token });
          },
          error_callback: (err) => {
            resolve({
              denied: err.type === 'popup_closed' || err.type === 'popup_failed_to_open',
              errorMessage: err.message || err.type || 'OAuth authorization cancelled.',
            });
          },
        });
        client.requestAccessToken({ prompt: '' });
      } catch (err: any) {
        resolve({ errorMessage: err?.message || 'OAuth initialization failed.' });
      }
    });

    if (tokenResult.denied || !tokenResult.accessToken) {
      return {
        verified: false,
        status: tokenResult.denied ? 'permission_denied' : 'api_error',
        message: tokenResult.denied
          ? 'Google OAuth permission was denied or cancelled. Retry consent to verify automatically, or leave your YouTube handle for admin manual review.'
          : tokenResult.errorMessage ||
            'Could not obtain a Google verification token. Your subscription was NOT marked as unsubscribed.',
        channelHandle: this.targetChannelHandle,
        subscriberName: studentLabel,
        method: 'manual_review',
        details: {
          channelId: this.targetChannelId,
          verifiedAt,
          subscriberIdentifier: studentLabel,
          apiStatus: tokenResult.denied ? 'permission_denied' : 'token_missing',
        },
      };
    }

    try {
      const headers = await getFirebaseAuthHeaders();
      const res = await fetch('/api/ai-eval/task1/verify-youtube', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          oauthAccessToken: tokenResult.accessToken,
          targetChannelId: this.targetChannelId,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          verified: false,
          status: 'api_error',
          message:
            data?.error ||
            'YouTube verification service returned an error. Your subscription was NOT marked as unsubscribed.',
          channelHandle: this.targetChannelHandle,
          subscriberName: studentLabel,
          method: 'manual_review',
          details: {
            channelId: this.targetChannelId,
            verifiedAt,
            subscriberIdentifier: studentLabel,
            apiStatus: `http_${res.status}`,
          },
        };
      }

      return {
        verified: Boolean(data.verified),
        status: (data.status || 'manual_review_required') as YouTubeClientVerificationStatus,
        message: String(data.reason || 'Verification check completed.'),
        channelTitle: data.channelTitle || 'VirIntern',
        channelHandle: this.targetChannelHandle,
        subscriberName: studentLabel,
        method: data.method || 'youtube_oauth_subscriptions_api',
        details: {
          channelId: data.targetChannelId || this.targetChannelId,
          verifiedAt: data.checkedAt || verifiedAt,
          subscriberIdentifier: studentLabel,
          apiStatus: data.status,
          pagesChecked: typeof data.pagesChecked === 'number' ? data.pagesChecked : undefined,
        },
      };
    } catch {
      return {
        verified: false,
        status: 'api_error',
        message:
          'Network error reaching VirIntern YouTube verification service. Your subscription was NOT marked as unsubscribed — retry or request manual review.',
        channelHandle: this.targetChannelHandle,
        subscriberName: studentLabel,
        method: 'manual_review',
        details: {
          channelId: this.targetChannelId,
          verifiedAt,
          subscriberIdentifier: studentLabel,
          apiStatus: 'network_error',
        },
      };
    }
  }

  /**
   * Backwards-compatible alias delegating strictly to real Google OAuth verification.
   */
  public async autoVerifySubscription(
    studentIdentifier?: string
  ): Promise<SubscriptionVerificationResult> {
    return this.verifyWithGoogleOAuth(studentIdentifier);
  }

  public async verifyViaYouTubeHandle(
    rawHandle: string
  ): Promise<SubscriptionVerificationResult> {
    return this.verifyWithGoogleOAuth(rawHandle);
  }
}

export const youtubeService = new YouTubeVerificationService();
