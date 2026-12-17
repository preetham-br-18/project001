export function extractFirebaseErrorCode(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error && typeof (error as any).code === 'string') {
    return (error as any).code;
  }
  const msg = error instanceof Error ? error.message : String(error || '');
  const match = msg.match(/\(?(auth\/[a-z0-9-]+)\)?/i);
  return match ? match[1].toLowerCase() : '';
}

export function getFriendlyAuthErrorMessage(error: unknown): string {
  const code = extractFirebaseErrorCode(error);
  const rawMessage = error instanceof Error ? error.message : String(error || '');

  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/invalid-login-credentials':
      return 'Invalid email or password. Please verify your email and password, or use "Forgot password?" if you need to reset it (or sign in with Google if you registered using Google).';
    case 'auth/user-not-found':
      return 'No account was found for this email address. Please check for typos or create a new account.';
    case 'auth/wrong-password':
      return 'Incorrect password. Please try again or use "Forgot password?" to reset your password.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Please sign in instead or reset your password.';
    case 'auth/weak-password':
      return 'Password is too weak. Please enter a password with at least 6 characters.';
    case 'auth/too-many-requests':
      return 'Too many failed attempts. Please wait a few minutes before trying again, or reset your password.';
    case 'auth/unauthorized-domain': {
      const host =
        typeof window !== 'undefined' && window.location?.hostname
          ? window.location.hostname
          : 'this app domain';
      return `Domain "${host}" is not authorized in Firebase Authentication. Add "${host}" under Firebase Console (virintern-a327c) → Authentication → Settings → Authorized domains, or sign in using Email & Password.`;
    }
    case 'auth/operation-not-allowed':
      return 'This sign-in method is currently disabled in Firebase Console. Enable Email/Password and Google under Authentication → Sign-in method.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/missing-password':
      return 'Please enter your password.';
    case 'auth/user-disabled':
      return 'This account has been disabled. Please contact a VirIntern administrator for assistance.';
    case 'auth/popup-closed-by-user':
      return 'Google sign-in was cancelled before completion. Please try again when ready.';
    case 'auth/cancelled-popup-request':
      return 'A sign-in popup is already open. Please finish or close the existing window and try again.';
    case 'auth/popup-blocked':
      return 'The sign-in popup was blocked by your browser. Redirecting or please allow popups for this site and try again.';
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email using a different sign-in method. Please sign in using your original method.';
    case 'auth/network-request-failed':
      return 'Network error while contacting Firebase Authentication. Please check your internet connection and try again.';
    case 'auth/email-not-verified':
      return 'Your email address is not verified. Please verify your email before logging in.';
    case 'auth/expired-action-code':
      return 'This verification link has expired. Please sign in or request a new verification email.';
    case 'auth/invalid-action-code':
      return 'This verification link is invalid or has already been used. If you already verified your email, please sign in.';
    case 'auth/user-token-expired':
      return 'Your verification session expired. Please sign in again to continue.';
    case 'auth/invalid-api-key':
    case 'auth/configuration-not-found':
      return 'Firebase Authentication is not configured correctly for project virintern-a327c. Verify your Firebase Web SDK keys and enabled providers in Firebase Console.';
    default:
      if (rawMessage && !rawMessage.startsWith('Firebase:')) {
        return rawMessage;
      }
      return 'Authentication could not be completed. Please verify your credentials and try again.';
  }
}
