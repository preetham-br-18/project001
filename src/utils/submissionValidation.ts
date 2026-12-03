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

export function isValidLinkedInPostUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!isValidHttpUrl(trimmed)) return false;
  try {
    const host = new URL(trimmed).hostname.toLowerCase();
    return (
      host === 'linkedin.com' ||
      host.endsWith('.linkedin.com') ||
      host === 'lnkd.in' ||
      host.endsWith('.lnkd.in')
    );
  } catch {
    return false;
  }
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

    if (!isValidLinkedInPostUrl(cleaned.linkedinUrl)) {
      return {
        valid: false,
        error:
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
