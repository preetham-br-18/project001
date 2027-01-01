/**
 * Task 1 Social Verification Engine
 *
 * Implements two independent, honest, evidence-based verification workflows:
 * 1. LinkedIn Post Verification:
 *    - Validates URL structure & canonical destination.
 *    - Explicitly rejects generic LinkedIn homepages, profile pages, company pages, and non-post links.
 *    - Attempts official LinkedIn API retrieval ONLY when server-side LINKEDIN_API_ACCESS_TOKEN is configured.
 *    - NEVER claims publication or identity verified without real API evidence.
 *    - Requests screenshot evidence and routes uncertain/API-unavailable cases to manual review.
 *
 * 2. YouTube Subscription Verification:
 *    - Calls official YouTube Data API v3 `subscriptions.list` with `mine=true` and pagination
 *      using the student's short-lived Google OAuth 2.0 access token (scope: youtube.readonly).
 *    - Checks exact target channel ID (`UCsh6bRKoIQs0IO-o9EcOsmw`, @virintern).
 *    - NEVER stores student Google passwords or persists raw OAuth tokens.
 *    - NEVER treats API failure, quota exhaustion, expired tokens, or denied consent as proof of non-subscription.
 *
 * Overall Task 1 completion requires BOTH checks verified OR explicitly resolved by an admin.
 */

import { classifyLinkedInPostUrl } from '../../utils/submissionValidation.ts';

export type LinkedInVerificationStatus =
  | 'verified'
  | 'manual_review_required'
  | 'invalid_url'
  | 'generic_homepage'
  | 'api_unavailable';

export type YouTubeVerificationStatus =
  | 'verified'
  | 'not_subscribed'
  | 'permission_denied'
  | 'token_expired'
  | 'api_error'
  | 'unconfigured'
  | 'manual_review_required';

export interface LinkedInVerificationOutcome {
  status: LinkedInVerificationStatus;
  verified: boolean;
  canonicalUrl?: string;
  screenshotRequired: boolean;
  manualReviewRequired: boolean;
  relevanceAssessment?: string;
  reason: string;
  method: 'official_api' | 'url_validation_manual_review' | 'rejected';
  checkedAt: string;
}

export interface YouTubeVerificationOutcome {
  status: YouTubeVerificationStatus;
  verified: boolean;
  targetChannelId: string;
  channelTitle?: string;
  pagesChecked: number;
  manualReviewRequired: boolean;
  reason: string;
  method: 'youtube_oauth_subscriptions_api' | 'manual_review';
  checkedAt: string;
}

export interface Task1OverallVerification {
  linkedin: LinkedInVerificationOutcome;
  youtube: YouTubeVerificationOutcome;
  overallStatus: 'verified' | 'manual_review_required' | 'action_required';
  overallVerified: boolean;
  adminResolved: boolean;
  summary: string;
}

export const DEFAULT_TARGET_YOUTUBE_CHANNEL_ID = 'UCsh6bRKoIQs0IO-o9EcOsmw';
const MAX_SUBSCRIPTION_PAGES = 10;
const FETCH_TIMEOUT_MS = 6000;

function extractLinkedInUrn(canonicalUrl: string): string | null {
  const urnMatch = canonicalUrl.match(/urn:li:(activity|share|ugcPost):(\d+)/i);
  if (urnMatch) {
    return `urn:li:${urnMatch[1]}:${urnMatch[2]}`;
  }
  const postActivityMatch = canonicalUrl.match(/activity-(\d{10,25})/i);
  if (postActivityMatch) {
    return `urn:li:activity:${postActivityMatch[1]}`;
  }
  return null;
}

function assessRelevanceAgainstInstructions(postText: string, taskInstructions: string): {
  relevant: boolean;
  summary: string;
} {
  const lowerPost = postText.toLowerCase();
  const mentionsVirIntern = lowerPost.includes('virintern');
  const keywords = taskInstructions
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 5 && !['about', 'their', 'which', 'should', 'using', 'please', 'submit', 'complete'].includes(w));
  const uniqueKeywords = Array.from(new Set(keywords)).slice(0, 12);
  const matched = uniqueKeywords.filter((k) => lowerPost.includes(k));
  if (mentionsVirIntern || matched.length >= 2) {
    return {
      relevant: true,
      summary: `Post content appears relevant (mentionsVirIntern=${mentionsVirIntern}, matchedKeywords=${matched.length}).`,
    };
  }
  return {
    relevant: false,
    summary: `Post content did not clearly reference VirIntern or Task 1 keywords (matched=${matched.length}). Manual review recommended.`,
  };
}

/**
 * Verifies a student's LinkedIn post submission honestly without fabricating proof.
 */
export async function verifyLinkedInPostEvidence(params: {
  postUrl?: string;
  taskInstructions?: string;
  screenshotProvided?: boolean;
  authorizedToken?: string;
  fetchImpl?: typeof fetch;
}): Promise<LinkedInVerificationOutcome> {
  const checkedAt = new Date().toISOString();
  const rawUrl = String(params.postUrl || '').trim();
  const screenshotProvided = Boolean(params.screenshotProvided);
  const fetchImpl = params.fetchImpl || fetch;

  if (!rawUrl) {
    return {
      status: 'invalid_url',
      verified: false,
      screenshotRequired: true,
      manualReviewRequired: true,
      reason: 'No LinkedIn post URL was provided.',
      method: 'rejected',
      checkedAt,
    };
  }

  const check = classifyLinkedInPostUrl(rawUrl);
  if (check.classification === 'generic_homepage') {
    return {
      status: 'generic_homepage',
      verified: false,
      screenshotRequired: true,
      manualReviewRequired: true,
      reason:
        check.reason ||
        'Generic LinkedIn homepage URL cannot be accepted as proof of a published post.',
      method: 'rejected',
      checkedAt,
    };
  }

  if (check.classification !== 'valid_post' || !check.canonicalUrl) {
    return {
      status: 'invalid_url',
      verified: false,
      screenshotRequired: true,
      manualReviewRequired: true,
      reason: check.reason || 'Invalid LinkedIn post URL.',
      method: 'rejected',
      checkedAt,
    };
  }

  const canonicalUrl = check.canonicalUrl;
  const token = String(
    params.authorizedToken !== undefined
      ? params.authorizedToken
      : process.env.LINKEDIN_API_ACCESS_TOKEN || ''
  ).trim();

  const urn = extractLinkedInUrn(canonicalUrl);
  if (token && urn) {
    try {
      const apiResp = await fetchImpl(
        `https://api.linkedin.com/v2/ugcPosts/${encodeURIComponent(urn)}`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
            'X-Restli-Protocol-Version': '2.0.0',
          },
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        }
      );
      if (apiResp.ok) {
        const data: any = await apiResp.json().catch(() => null);
        const commentary =
          data?.specificContent?.['com.linkedin.ugc.ShareContent']?.shareCommentary?.text || '';
        const text = String(commentary || '').trim();
        if (text) {
          const relevance = assessRelevanceAgainstInstructions(
            text,
            params.taskInstructions || 'virintern internship commencement announcement'
          );
          if (relevance.relevant) {
            return {
              status: 'verified',
              verified: true,
              canonicalUrl,
              screenshotRequired: false,
              manualReviewRequired: false,
              relevanceAssessment: relevance.summary,
              reason: 'LinkedIn post retrieved and verified via official LinkedIn API.',
              method: 'official_api',
              checkedAt,
            };
          }
          return {
            status: 'manual_review_required',
            verified: false,
            canonicalUrl,
            screenshotRequired: !screenshotProvided,
            manualReviewRequired: true,
            relevanceAssessment: relevance.summary,
            reason:
              'LinkedIn post was retrieved via API, but relevance to Task 1 could not be automatically confirmed. Routed to admin manual review.',
            method: 'official_api',
            checkedAt,
          };
        }
      } else {
        return {
          status: 'manual_review_required',
          verified: false,
          canonicalUrl,
          screenshotRequired: !screenshotProvided,
          manualReviewRequired: true,
          reason: `Official LinkedIn API could not verify post publication (HTTP ${apiResp.status}). ${
            screenshotProvided
              ? 'Screenshot attached — routed to admin manual review.'
              : 'Please upload a screenshot of your published post for manual review.'
          }`,
          method: 'url_validation_manual_review',
          checkedAt,
        };
      }
    } catch {
      return {
        status: 'api_unavailable',
        verified: false,
        canonicalUrl,
        screenshotRequired: !screenshotProvided,
        manualReviewRequired: true,
        reason: `LinkedIn API is temporarily unavailable; publication and identity are NOT auto-verified. ${
          screenshotProvided
            ? 'Screenshot attached — routed to manual review.'
            : 'Please attach screenshot evidence for admin manual review.'
        }`,
        method: 'url_validation_manual_review',
        checkedAt,
      };
    }
  }

  // Honest fallback: URL format is valid, but LinkedIn API access is not authorized for direct retrieval.
  // Never claim publication or author identity verified without official evidence!
  return {
    status: 'manual_review_required',
    verified: false,
    canonicalUrl,
    screenshotRequired: !screenshotProvided,
    manualReviewRequired: true,
    reason: screenshotProvided
      ? 'Valid LinkedIn post URL format with screenshot attached. Direct API retrieval is unavailable — queued for admin manual review.'
      : 'Valid LinkedIn post URL format, but publication and author identity cannot be auto-verified without LinkedIn API authorization. Please attach screenshot evidence for admin manual review.',
    method: 'url_validation_manual_review',
    checkedAt,
  };
}

/**
 * Verifies exact YouTube subscription status via official YouTube Data API v3
 * `subscriptions.list` with `mine=true` and `nextPageToken` pagination.
 *
 * CRITICAL GUARANTEE:
 * - Never treats API errors, quota errors, network timeouts, or denied OAuth
 *   consent as proof of non-subscription.
 * - Never logs or returns the student's OAuth access token.
 */
export async function verifyYouTubeSubscription(params: {
  oauthAccessToken?: string;
  targetChannelId?: string;
  oauthDenied?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<YouTubeVerificationOutcome> {
  const checkedAt = new Date().toISOString();
  const targetChannelId = String(
    params.targetChannelId ||
      process.env.VITE_YOUTUBE_CHANNEL_ID ||
      DEFAULT_TARGET_YOUTUBE_CHANNEL_ID
  ).trim();
  const fetchImpl = params.fetchImpl || fetch;

  if (params.oauthDenied) {
    return {
      status: 'permission_denied',
      verified: false,
      targetChannelId,
      pagesChecked: 0,
      manualReviewRequired: true,
      reason:
        'Google OAuth permission for youtube.readonly was denied. Subscription status was NOT assumed to be unsubscribed — retry consent or request manual review.',
      method: 'manual_review',
      checkedAt,
    };
  }

  const accessToken = String(params.oauthAccessToken || '').trim();
  if (!accessToken) {
    return {
      status: 'unconfigured',
      verified: false,
      targetChannelId,
      pagesChecked: 0,
      manualReviewRequired: true,
      reason:
        'Google OAuth access token was not provided. YouTube subscription cannot be automatically verified and requires admin manual review.',
      method: 'manual_review',
      checkedAt,
    };
  }

  let pageToken = '';
  let pagesChecked = 0;

  try {
    for (let page = 0; page < MAX_SUBSCRIPTION_PAGES; page++) {
      const url = new URL('https://www.googleapis.com/youtube/v3/subscriptions');
      url.searchParams.set('part', 'snippet');
      url.searchParams.set('mine', 'true');
      url.searchParams.set('forChannelId', targetChannelId);
      url.searchParams.set('maxResults', '50');
      if (pageToken) {
        url.searchParams.set('pageToken', pageToken);
      }

      const resp = await fetchImpl(url.toString(), {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });

      if (resp.status === 401) {
        return {
          status: 'token_expired',
          verified: false,
          targetChannelId,
          pagesChecked,
          manualReviewRequired: true,
          reason:
            'Google OAuth token expired or is invalid (HTTP 401). Please re-authorize to verify your subscription; this is NOT a non-subscription result.',
          method: 'youtube_oauth_subscriptions_api',
          checkedAt,
        };
      }

      if (resp.status === 403) {
        const errBody: any = await resp.json().catch(() => null);
        const errReason = String(
          errBody?.error?.errors?.[0]?.reason || errBody?.error?.message || ''
        ).toLowerCase();
        const isQuota =
          errReason.includes('quota') ||
          errReason.includes('ratelimit') ||
          errReason.includes('dailylimit');
        const isPermission =
          errReason.includes('insufficientpermissions') ||
          errReason.includes('accessnotconfigured') ||
          errReason.includes('forbidden');

        if (isQuota) {
          return {
            status: 'api_error',
            verified: false,
            targetChannelId,
            pagesChecked,
            manualReviewRequired: true,
            reason:
              'YouTube Data API quota limit reached (HTTP 403). Your subscription was NOT marked as unsubscribed — routed to retry or manual review.',
            method: 'youtube_oauth_subscriptions_api',
            checkedAt,
          };
        }

        return {
          status: isPermission ? 'permission_denied' : 'api_error',
          verified: false,
          targetChannelId,
          pagesChecked,
          manualReviewRequired: true,
          reason: isPermission
            ? 'YouTube OAuth scope permission denied or insufficient (HTTP 403). Retry consent or request admin manual review.'
            : 'YouTube Data API returned HTTP 403. Subscription status could not be confirmed automatically and requires manual review.',
          method: 'youtube_oauth_subscriptions_api',
          checkedAt,
        };
      }

      if (!resp.ok) {
        return {
          status: 'api_error',
          verified: false,
          targetChannelId,
          pagesChecked,
          manualReviewRequired: true,
          reason: `YouTube Data API temporarily unavailable (HTTP ${resp.status}). This is NOT proof of non-subscription — routed to retry or manual review.`,
          method: 'youtube_oauth_subscriptions_api',
          checkedAt,
        };
      }

      const data: any = await resp.json().catch(() => ({}));
      pagesChecked += 1;

      const items: any[] = Array.isArray(data?.items) ? data.items : [];
      const match = items.find(
        (item) => String(item?.snippet?.resourceId?.channelId || '') === targetChannelId
      );
      if (match) {
        return {
          status: 'verified',
          verified: true,
          targetChannelId,
          channelTitle: String(match?.snippet?.title || 'VirIntern'),
          pagesChecked,
          manualReviewRequired: false,
          reason: `Verified active YouTube subscription to channel ${targetChannelId} via official YouTube Data API v3 (subscriptions.list).`,
          method: 'youtube_oauth_subscriptions_api',
          checkedAt,
        };
      }

      const nextPageToken = String(data?.nextPageToken || '').trim();
      if (!nextPageToken) {
        return {
          status: 'not_subscribed',
          verified: false,
          targetChannelId,
          pagesChecked,
          manualReviewRequired: false,
          reason: `No active subscription found for channel ${targetChannelId} on the authorized Google account.`,
          method: 'youtube_oauth_subscriptions_api',
          checkedAt,
        };
      }
      pageToken = nextPageToken;
    }

    return {
      status: 'manual_review_required',
      verified: false,
      targetChannelId,
      pagesChecked,
      manualReviewRequired: true,
      reason: `Reached pagination safety cap (${MAX_SUBSCRIPTION_PAGES} pages) without confirming subscription. Routed to manual review.`,
      method: 'youtube_oauth_subscriptions_api',
      checkedAt,
    };
  } catch (err: any) {
    return {
      status: 'api_error',
      verified: false,
      targetChannelId,
      pagesChecked,
      manualReviewRequired: true,
      reason: `YouTube verification request failed (${String(err?.message || 'network timeout').slice(0, 120)}). This is NOT proof of non-subscription.`,
      method: 'youtube_oauth_subscriptions_api',
      checkedAt,
    };
  }
}

/**
 * Computes combined Task 1 status keeping LinkedIn and YouTube checks strictly independent.
 * Overall completion requires BOTH verified OR explicitly resolved by an administrator.
 */
export function evaluateTask1OverallStatus(params: {
  linkedin: LinkedInVerificationOutcome;
  youtube: YouTubeVerificationOutcome;
  adminResolved?: boolean;
}): Task1OverallVerification {
  const { linkedin, youtube } = params;
  const adminResolved = Boolean(params.adminResolved);

  if (adminResolved) {
    return {
      linkedin,
      youtube,
      overallStatus: 'verified',
      overallVerified: true,
      adminResolved: true,
      summary: 'Task 1 explicitly resolved and approved by VirIntern Administrator.',
    };
  }

  if (linkedin.verified && youtube.verified) {
    return {
      linkedin,
      youtube,
      overallStatus: 'verified',
      overallVerified: true,
      adminResolved: false,
      summary: 'Both LinkedIn announcement post and YouTube subscription are verified.',
    };
  }

  const hasDefiniteFailure =
    linkedin.status === 'invalid_url' ||
    linkedin.status === 'generic_homepage' ||
    youtube.status === 'not_subscribed';

  if (hasDefiniteFailure) {
    const reasons: string[] = [];
    if (linkedin.status === 'invalid_url' || linkedin.status === 'generic_homepage') {
      reasons.push(`LinkedIn: ${linkedin.reason}`);
    }
    if (youtube.status === 'not_subscribed') {
      reasons.push(`YouTube: ${youtube.reason}`);
    }
    return {
      linkedin,
      youtube,
      overallStatus: 'action_required',
      overallVerified: false,
      adminResolved: false,
      summary: reasons.join(' | '),
    };
  }

  return {
    linkedin,
    youtube,
    overallStatus: 'manual_review_required',
    overallVerified: false,
    adminResolved: false,
    summary: `Pending verification — LinkedIn: ${linkedin.status}, YouTube: ${youtube.status}.`,
  };
}
