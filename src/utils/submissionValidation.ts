export interface TaskSubmissionValidationInput {
  taskNumber: number;
  ytHandle?: string;
  ytVerified?: boolean;
  existingYtVerified?: boolean;
  existingOfferLetter?: boolean;
  linkedinUrl?: string;
  githubUrl?: string;
  projectUrl?: string;
  driveUrl?: string;
  notes?: string;
}

export interface TaskSubmissionValidationResult {
  valid: boolean;
  error?: string;
  cleaned: {
    ytHandle: string;
    linkedinUrl: string;
    githubUrl: string;
    projectUrl: string;
    driveUrl: string;
    notes: string;
  };
}

export function isValidHttpUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    return Boolean(host && (host === 'localhost' || host.includes('.')));
  } catch {
    return false;
  }
}

export type LinkedInUrlClassification =
  | 'valid_post'
  | 'generic_homepage'
  | 'profile_or_non_post'
  | 'invalid_url';

export function classifyLinkedInPostUrl(value: string): {
  classification: LinkedInUrlClassification;
  canonicalUrl?: string;
  reason?: string;
} {
  const trimmed = value.trim();
  if (!trimmed || !isValidHttpUrl(trimmed)) {
    return {
      classification: 'invalid_url',
      reason: 'Please enter a valid LinkedIn post URL starting with https://.',
    };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { classification: 'invalid_url', reason: 'Malformed URL.' };
  }
  if (parsed.username || parsed.password) {
    return { classification: 'invalid_url', reason: 'URLs with embedded credentials are not allowed.' };
  }
  const host = parsed.hostname.toLowerCase();
  const isLinkedIn = host === 'linkedin.com' || host.endsWith('.linkedin.com');
  const isShortLink = host === 'lnkd.in' || host.endsWith('.lnkd.in');
  if (!isLinkedIn && !isShortLink) {
    return {
      classification: 'invalid_url',
      reason: 'URL must point to linkedin.com or lnkd.in.',
    };
  }

  const pathname = parsed.pathname.replace(/\/+$/, '') || '/';
  const lowerPath = pathname.toLowerCase();

  // Reject generic homepages & feed root
  if (pathname === '/' || lowerPath === '/feed' || lowerPath === '/home' || lowerPath === '/mynetwork') {
    return {
      classification: 'generic_homepage',
      reason:
        'A generic LinkedIn homepage or feed URL is not valid post evidence. Please paste the direct link to your published post.',
    };
  }

  // Short link must contain a code path segment
  if (isShortLink) {
    const code = pathname.replace(/^\/+/, '');
    if (!/^[a-zA-Z0-9_-]{4,64}$/.test(code)) {
      return {
        classification: 'invalid_url',
        reason: 'Please provide a complete lnkd.in short link to your post.',
      };
    }
    return {
      classification: 'valid_post',
      canonicalUrl: `https://lnkd.in/${code}`,
    };
  }

  // Reject profile pages, company pages, jobs, search, etc.
  if (
    lowerPath.startsWith('/in/') ||
    lowerPath === '/in' ||
    lowerPath.startsWith('/company/') ||
    lowerPath.startsWith('/school/') ||
    lowerPath.startsWith('/jobs') ||
    lowerPath.startsWith('/learning') ||
    lowerPath.startsWith('/search') ||
    lowerPath.startsWith('/messaging') ||
    lowerPath.startsWith('/notifications')
  ) {
    return {
      classification: 'profile_or_non_post',
      reason:
        'LinkedIn profile, company, and directory pages are not accepted as post evidence. Please link directly to your announcement post (e.g. /posts/... or /feed/update/...).',
    };
  }

  // Accept canonical LinkedIn post/update/pulse URL patterns
  const isPostPath =
    /^\/posts\/[^/]+/i.test(pathname) ||
    /^\/feed\/update\/urn:li:(?:activity|share|ugcPost):[0-9]+/i.test(pathname) ||
    /^\/pulse\/[^/]+/i.test(pathname) ||
    /^\/embed\/feed\/update\/urn:li:(?:activity|share|ugcPost):[0-9]+/i.test(pathname);

  if (!isPostPath) {
    return {
      classification: 'profile_or_non_post',
      reason:
        'URL does not match a direct LinkedIn post format. Accepted formats: linkedin.com/posts/..., linkedin.com/feed/update/urn:li:activity:..., linkedin.com/pulse/..., or lnkd.in/...',
    };
  }

  return {
    classification: 'valid_post',
    canonicalUrl: `https://www.linkedin.com${pathname}`,
  };
}

export function isValidLinkedInPostUrl(value: string): boolean {
  return classifyLinkedInPostUrl(value).classification === 'valid_post';
}

export function validateTaskSubmissionInput(
  input: TaskSubmissionValidationInput
): TaskSubmissionValidationResult {
  const cleaned = {
    ytHandle: (input.ytHandle || '').trim(),
    linkedinUrl: (input.linkedinUrl || '').trim(),
    githubUrl: (input.githubUrl || '').trim(),
    projectUrl: (input.projectUrl || '').trim(),
    driveUrl: (input.driveUrl || '').trim(),
    notes: (input.notes || '').trim(),
  };

  if (Number(input.taskNumber) === 1) {
    const hasYouTubeVerification = Boolean(
      input.ytVerified || input.existingYtVerified || cleaned.ytHandle
    );
    if (!hasYouTubeVerification) {
      return {
        valid: false,
        error:
          'Please verify your YouTube community subscription (@virintern) or enter your YouTube handle.',
        cleaned,
      };
    }

    if (!cleaned.linkedinUrl) {
      return {
        valid: false,
        error: 'Please provide your LinkedIn commencement announcement post URL.',
        cleaned,
      };
    }

    const linkedinCheck = classifyLinkedInPostUrl(cleaned.linkedinUrl);
    if (linkedinCheck.classification !== 'valid_post') {
      return {
        valid: false,
        error:
          linkedinCheck.reason ||
          'Please enter a valid LinkedIn post URL starting with https:// (e.g. https://www.linkedin.com/posts/...).',
        cleaned,
      };
    }

    if (cleaned.linkedinUrl.length > 1024) {
      return {
        valid: false,
        error: 'LinkedIn post URL must be 1024 characters or fewer.',
        cleaned,
      };
    }

    if (cleaned.notes.length > 50000) {
      return {
        valid: false,
        error: 'Implementation notes must be 50,000 characters or fewer.',
        cleaned,
      };
    }

    return { valid: true, cleaned };
  }

  // Tasks 2-5 validation
  if (
    !cleaned.githubUrl &&
    !cleaned.projectUrl &&
    !cleaned.driveUrl &&
    !cleaned.notes
  ) {
    return {
      valid: false,
      error:
        'Please provide at least a GitHub repository URL, live demo URL, Drive/video link, or implementation notes.',
      cleaned,
    };
  }

  if (cleaned.githubUrl && (!isValidHttpUrl(cleaned.githubUrl) || cleaned.githubUrl.length > 1024)) {
    return {
      valid: false,
      error: 'Please enter a valid GitHub repository URL starting with https:// or http:// (max 1024 chars).',
      cleaned,
    };
  }

  if (cleaned.projectUrl && (!isValidHttpUrl(cleaned.projectUrl) || cleaned.projectUrl.length > 1024)) {
    return {
      valid: false,
      error: 'Please enter a valid Live Demo / Deployment URL starting with https:// or http:// (max 1024 chars).',
      cleaned,
    };
  }

  if (cleaned.driveUrl && (!isValidHttpUrl(cleaned.driveUrl) || cleaned.driveUrl.length > 1024)) {
    return {
      valid: false,
      error: 'Please enter a valid Documentation / Drive URL starting with https:// or http:// (max 1024 chars).',
      cleaned,
    };
  }

  if (cleaned.notes.length > 50000) {
    return {
      valid: false,
      error: 'Implementation notes must be 50,000 characters or fewer.',
      cleaned,
    };
  }

  return { valid: true, cleaned };
}
