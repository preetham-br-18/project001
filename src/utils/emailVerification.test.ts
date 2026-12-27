import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

describe('VirIntern Auth — Mandatory Email Verification Removed', () => {
  it('AuthContext removes sendEmailVerification, verification sign-outs, and login emailVerified blocks', () => {
    const src = read('src/contexts/AuthContext.tsx');
    assert.doesNotMatch(src, /sendEmailVerification/);
    assert.doesNotMatch(src, /applyActionCode/);
    assert.doesNotMatch(src, /auth\/email-not-verified/);
    assert.doesNotMatch(src, /EMAIL_NOT_VERIFIED_LOGIN_MESSAGE/);
    assert.doesNotMatch(src, /pendingVerificationEmail/);
    assert.doesNotMatch(src, /if \(!fbUser\.emailVerified\)/);
    assert.doesNotMatch(src, /if \(!cred\.user\.emailVerified\)/);
    assert.doesNotMatch(src, /if \(!redirectCred\.user\.emailVerified\)/);
    assert.doesNotMatch(src, /if \(!activeFbUser\.emailVerified\)/);

    // Registration immediately resolves authenticated session
    assert.match(src, /createUserWithEmailAndPassword/);
    assert.match(src, /resolveAuthenticatedSession\(cred\.user,\s*\{\s*source:\s*'register'/);
    // Login, Google Sign-In, and Logout remain intact
    assert.match(src, /signInWithEmailAndPassword/);
    assert.match(src, /signInWithPopup/);
    assert.match(src, /signInWithRedirect/);
    assert.match(src, /signOut/);
    // Bootstrap admin email spoofing protection stays intact
    assert.match(src, /isAuthorizedAdmin\(uid,\s*email,\s*emailVerified\)/);
    assert.match(src, /isAuthorizedAdmin\(user\.uid,\s*user\.email,\s*Boolean\(firebaseUser\.emailVerified\)\)/);
  });

  it('AuthModal grants immediate access without verification screens or messages', () => {
    const src = read('src/components/AuthModal.tsx');
    assert.doesNotMatch(src, /verify-pending/);
    assert.doesNotMatch(src, /Resend Verification Email/i);
    assert.doesNotMatch(src, /Verify Your Email/i);
    assert.doesNotMatch(src, /Verification email sent/i);
    assert.doesNotMatch(src, /require email verification/i);
    // Company/recruiter administrator verification copy stays intact and separate
    assert.match(src, /Company accounts require administrator verification/i);
    // Registration immediately calls onSuccess + onClose
    assert.match(src, /const profile = await registerWithEmail\(/);
    assert.match(src, /onSuccess\?\.\(profile\)/);
  });

  it('App.tsx gates routes by authentication rather than email verification', () => {
    const src = read('src/App.tsx');
    assert.doesNotMatch(src, /isEmailVerified/);
    assert.doesNotMatch(src, /isVerifiedSession/);
    assert.doesNotMatch(src, /verifyEmailActionCode/);
    assert.doesNotMatch(src, /parseEmailVerificationUrlParams/);
    assert.doesNotMatch(src, /Please verify your email/i);
    assert.match(src, /const isAuthenticatedSession = Boolean\(user && firebaseUser\);/);
  });

  it('Firebase client helper allows non-anonymous signed-in users without emailVerified', () => {
    const src = read('src/firebase/firebase.ts');
    const fnMatch = src.match(/export async function canQueryFirestoreWithAuth[\s\S]*?\n\}/);
    assert.ok(fnMatch, 'canQueryFirestoreWithAuth should exist');
    assert.doesNotMatch(fnMatch[0], /emailVerified/);
    assert.match(fnMatch[0], /!auth\.currentUser\.isAnonymous/);
  });

  it('firestore.rules removes email_verified from isAuthenticated() while keeping it strictly for bootstrap admin email matching', () => {
    const rules = read('firestore.rules');
    const isAuthBlock = rules.match(/function isAuthenticated\(\)\s*\{[\s\S]*?\n    \}/);
    assert.ok(isAuthBlock, 'isAuthenticated function should exist');
    assert.doesNotMatch(isAuthBlock[0], /email_verified/);
    assert.match(isAuthBlock[0], /sign_in_provider.*!= 'anonymous'/);

    const isAdminBlock = rules.match(/function isAdmin\(\)\s*\{[\s\S]*?\n    \}/);
    assert.ok(isAdminBlock, 'isAdmin function should exist');
    // Email-string-only bootstrap admin check must still require email_verified == true
    assert.match(isAdminBlock[0], /email_verified['",\s)]*(?:false\)\s*)?== true/);
    // Hardcoded UIDs and /adminUsers/{uid} remain active
    assert.match(isAdminBlock[0], /5nq3W9HD52cZDfodGLjJaSy6Bmr1/);
    assert.match(isAdminBlock[0], /isActiveAdminDoc\(request\.auth\.uid\)/);
  });

  it('server.ts allows unverified non-anonymous tokens while keeping admin email spoofing protection intact', () => {
    const serverSrc = read('server.ts');
    const verifyBlock = serverSrc.match(/async function verifyFirebaseAuthRequest[\s\S]*?\n\}/);
    assert.ok(verifyBlock, 'verifyFirebaseAuthRequest should exist');
    assert.doesNotMatch(verifyBlock[0], /jwtPayload\.email_verified === false/);
    assert.doesNotMatch(verifyBlock[0], /acct\.emailVerified !== true/);
    assert.match(verifyBlock[0], /sign_in_provider === 'anonymous'/);
    assert.match(verifyBlock[0], /acct\.disabled === true/);

    const adminFnBlock = serverSrc.match(/function isServerAuthorizedAdmin\([\s\S]*?\n\}/);
    assert.ok(adminFnBlock, 'isServerAuthorizedAdmin should exist');
    assert.match(adminFnBlock[0], /if \(email && emailVerified\)/);
  });
});
