import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import {
  AMBASSADOR_REFERRAL_STORAGE_KEY,
  clearPendingReferralCode,
  maskNameForPrivacy,
  readPendingReferralCode,
  readPendingReferralMeta,
  storePendingReferralCode,
} from './ambassadorUtils.ts';
import {
  registerAmbassadorRoutes,
  type AmbassadorAuthUser,
} from '../server/ambassadorRoutes.ts';
import type { AmbassadorRecord } from '../types.ts';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem(k: string) {
      return map.has(k) ? map.get(k)! : null;
    },
    setItem(k: string, v: string) {
      map.set(k, String(v));
    },
    removeItem(k: string) {
      map.delete(k);
    },
    clear() {
      map.clear();
    },
  };
}

function installMockBrowser() {
  const localStorage = createMemoryStorage();
  const sessionStorage = createMemoryStorage();
  const cookies = new Map<string, string>();

  const mockDocument = {
    get cookie() {
      return Array.from(cookies.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join('; ');
    },
    set cookie(raw: string) {
      const [pair, ...attrs] = raw.split(';');
      const eqIdx = pair.indexOf('=');
      if (eqIdx === -1) return;
      const key = pair.slice(0, eqIdx).trim();
      const val = pair.slice(eqIdx + 1).trim();
      const isExpired = attrs.some((a) => /max-age\s*=\s*0/i.test(a.trim()));
      if (isExpired || val === '') {
        cookies.delete(key);
      } else {
        cookies.set(key, val);
      }
    },
  };

  const prevWindow = (globalThis as any).window;
  const prevDocument = (globalThis as any).document;

  (globalThis as any).window = {
    localStorage,
    sessionStorage,
    location: { protocol: 'https:', origin: 'https://virintern.in' },
  };
  (globalThis as any).document = mockDocument;

  return {
    localStorage,
    sessionStorage,
    cookies,
    restore() {
      if (prevWindow === undefined) delete (globalThis as any).window;
      else (globalThis as any).window = prevWindow;
      if (prevDocument === undefined) delete (globalThis as any).document;
      else (globalThis as any).document = prevDocument;
    },
  };
}

async function startTestServer() {
  const now = new Date().toISOString();
  const ambassador: AmbassadorRecord = {
    id: 'amb_styl010z',
    ambassadorId: 'VA-2027-0101',
    userId: 'uid_amb_styl010z',
    name: 'Stylo Leader',
    email: 'stylo.ambassador@virintern.in',
    phone: '+919876543210',
    college: 'RV College of Engineering',
    university: 'VTU',
    department: 'CSE',
    yearSemester: '6th Sem',
    linkedinUrl: 'https://www.linkedin.com/in/stylo-leader',
    referralCode: 'AMB-STYL010Z',
    status: 'active',
    totalReferrals: 0,
    verifiedRegistrations: 0,
    successfulPaidConversions: 0,
    totalConversionRevenue: 0,
    rewardsEarned: 0,
    achievementLevel: 'starter',
    badges: [],
    createdAt: now,
    updatedAt: now,
  };

  const suspendedAmb: AmbassadorRecord = {
    ...ambassador,
    id: 'amb_inactive_1',
    ambassadorId: 'VA-2027-0102',
    userId: 'uid_amb_inactive',
    email: 'inactive@virintern.in',
    referralCode: 'AMB-INACTIVE',
    status: 'suspended',
  };

  // Simulated Firestore collections
  const remoteDb = new Map<string, Map<string, Record<string, any>>>();
  const ensureCol = (name: string) => {
    if (!remoteDb.has(name)) remoteDb.set(name, new Map());
    return remoteDb.get(name)!;
  };
  ensureCol('ambassadors').set(ambassador.id, { ...ambassador });
  ensureCol('ambassadors').set(suspendedAmb.id, { ...suspendedAmb });
  ensureCol('ambassador_referral_codes_public').set('AMB-STYL010Z', {
    referralCode: 'AMB-STYL010Z',
    ambassadorDocId: ambassador.id,
    ambassadorId: ambassador.ambassadorId,
    ambassadorUid: ambassador.userId,
    ambassadorName: ambassador.name,
    college: ambassador.college,
    status: 'active',
    updatedAt: now,
  });

  // Simulated JSON file store
  const files = new Map<string, any>();
  files.set('ambassadors.json', {
    [ambassador.id]: ambassador,
    [suspendedAmb.id]: suspendedAmb,
  });
  files.set('ambassador_referrals.json', {});

  const authUsers = new Map<string, AmbassadorAuthUser>([
    [
      'tok_amb',
      {
        uid: ambassador.userId,
        email: ambassador.email,
        displayName: ambassador.name,
        emailVerified: true,
      },
    ],
    [
      'tok_student_new',
      {
        uid: 'uid_student_new_1',
        email: 'rahul.sharma@college.edu',
        displayName: 'Rahul Sharma',
        emailVerified: false,
      },
    ],
    [
      'tok_student_new_verified',
      {
        uid: 'uid_student_new_1',
        email: 'rahul.sharma@college.edu',
        displayName: 'Rahul Sharma',
        emailVerified: true,
      },
    ],
    [
      'tok_student_old',
      {
        uid: 'uid_student_existing_old',
        email: 'veteran@college.edu',
        displayName: 'Old Account',
        emailVerified: true,
      },
    ],
    [
      'tok_self_email',
      {
        uid: 'uid_different_same_email',
        email: ambassador.email,
        displayName: 'Same Email Clone',
        emailVerified: true,
      },
    ],
  ]);

  const notifications: Array<{ userId: string; title: string; message: string }> = [];

  const app = express();
  app.use(express.json());

  registerAmbassadorRoutes(app, {
    loadJsonFile: <T>(filename: string, fallback: T): T =>
      files.has(filename) ? (structuredClone(files.get(filename)) as T) : fallback,
    saveJsonFile: (filename: string, data: any) => {
      files.set(filename, structuredClone(data));
    },
    verifyFirebaseAuthRequest: async (req) => {
      const authHeader = String(req.headers.authorization || '');
      const token = authHeader.replace(/^Bearer\s+/i, '').trim();
      return authUsers.get(token) || null;
    },
    isServerAuthorizedAdminForRequest: async () => false,
    lookupRateLimiter: (_req, _res, next) => next(),
    paymentRateLimiter: (_req, _res, next) => next(),
    dispatchNotification: (n) => {
      notifications.push({ userId: n.userId, title: n.title, message: n.message });
    },
    firestoreAdapter: {
      isConfigured: () => true,
      getDocument: async <T>(collection: string, docId: string) => {
        const doc = ensureCol(collection).get(docId);
        return doc ? (structuredClone(doc) as T) : null;
      },
      saveDocument: async (collection: string, docId: string, data: Record<string, any>) => {
        ensureCol(collection).set(docId, structuredClone(data));
        return true;
      },
      saveDocumentWithResult: async (
        collection: string,
        docId: string,
        data: Record<string, any>
      ) => {
        ensureCol(collection).set(docId, structuredClone(data));
        return { ok: true, status: 200 };
      },
      deleteDocument: async (collection: string, docId: string) => {
        ensureCol(collection).delete(docId);
        return true;
      },
      deleteDocumentWithResult: async (collection: string, docId: string) => {
        ensureCol(collection).delete(docId);
        return { ok: true, status: 200 };
      },
      listDocuments: async <T>(collection: string) => ({
        ok: true,
        docs: Array.from(ensureCol(collection).entries()).map(([id, data]) => ({
          id,
          data: structuredClone(data) as T,
        })),
      }),
    },
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    remoteDb,
    notifications,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test('maskNameForPrivacy masks full names safely and falls back to email mask', () => {
  assert.equal(maskNameForPrivacy('Rahul Sharma', 'rahul@college.edu'), 'Rahul S.');
  assert.equal(maskNameForPrivacy('Ananya', 'ananya@college.edu'), 'Ananya');
  assert.equal(maskNameForPrivacy('', 'student@college.edu'), 'st***@college.edu');
});

test('3-layer pending referral persistence preserves original valid code and recovers across storage layers', () => {
  const browser = installMockBrowser();
  try {
    // Capture AMB-STYL010Z (lowercased input should normalize to uppercase)
    const saved = storePendingReferralCode('amb-styl010z', { source: 'link' });
    assert.equal(saved, 'AMB-STYL010Z');

    // Second referral visit must NOT overwrite original valid attribution unless forced
    const kept = storePendingReferralCode('AMB-OTHER999', { source: 'link' });
    assert.equal(kept, 'AMB-STYL010Z');
    assert.equal(readPendingReferralCode(), 'AMB-STYL010Z');

    // Simulate mobile browser clearing localStorage -> recover from sessionStorage
    browser.localStorage.removeItem(AMBASSADOR_REFERRAL_STORAGE_KEY);
    assert.equal(readPendingReferralCode(), 'AMB-STYL010Z');
    assert.ok(browser.localStorage.getItem(AMBASSADOR_REFERRAL_STORAGE_KEY));

    // Simulate clearing both localStorage & sessionStorage -> recover from cookie
    browser.localStorage.clear();
    browser.sessionStorage.clear();
    assert.equal(readPendingReferralCode(), 'AMB-STYL010Z');
    assert.equal(readPendingReferralMeta()?.code, 'AMB-STYL010Z');

    // Clearing removes all 3 layers
    clearPendingReferralCode();
    assert.equal(readPendingReferralCode(), null);
    assert.equal(browser.localStorage.getItem(AMBASSADOR_REFERRAL_STORAGE_KEY), null);
    assert.equal(browser.sessionStorage.getItem(AMBASSADOR_REFERRAL_STORAGE_KEY), null);
    assert.equal(browser.cookies.size, 0);
  } finally {
    browser.restore();
  }
});

test('End-to-end Referral System Tests 1–9 with AMB-STYL010Z', async () => {
  const env = await startTestServer();
  try {
    // Test 1 & 2: Validate ?ref=AMB-STYL010Z, plus reject invalid & inactive codes
    const validRes = await fetch(`${env.baseUrl}/api/ambassador/validate-code/AMB-STYL010Z`);
    assert.equal(validRes.status, 200);
    assert.equal(validRes.headers.get('cache-control'), 'no-store');
    const validJson = (await validRes.json()) as any;
    assert.equal(validJson.valid, true);
    assert.equal(validJson.referralCode, 'AMB-STYL010Z');
    assert.equal(validJson.status, 'active');

    const inactiveRes = await fetch(`${env.baseUrl}/api/ambassador/validate-code/AMB-INACTIVE`);
    const inactiveJson = (await inactiveRes.json()) as any;
    assert.equal(inactiveJson.valid, false);
    assert.equal(inactiveJson.reason, 'inactive');

    const unknownRes = await fetch(`${env.baseUrl}/api/ambassador/validate-code/AMB-NOPE9999`);
    const unknownJson = (await unknownRes.json()) as any;
    assert.equal(unknownJson.valid, false);
    assert.equal(unknownJson.reason, 'not_found');

    // Unauthenticated call must return 401
    const unauthAttr = await fetch(`${env.baseUrl}/api/ambassador/referrals/attribute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ referralCode: 'AMB-STYL010Z' }),
    });
    assert.equal(unauthAttr.status, 401);

    // Test 3 & 4: New user registers and attributes concurrently (verify mutex prevents duplicates)
    const [attrA, attrB] = await Promise.all([
      fetch(`${env.baseUrl}/api/ambassador/referrals/attribute`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok_student_new',
        },
        body: JSON.stringify({
          referralCode: 'AMB-STYL010Z',
          referredName: 'Rahul Sharma',
          attributionSource: 'email_register',
          isNewUser: true,
          accountCreatedAt: new Date().toISOString(),
        }),
      }),
      fetch(`${env.baseUrl}/api/ambassador/referrals/attribute`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok_student_new',
        },
        body: JSON.stringify({
          referralCode: 'AMB-STYL010Z',
          referredName: 'Rahul Sharma',
          attributionSource: 'link',
          isNewUser: true,
          accountCreatedAt: new Date().toISOString(),
        }),
      }),
    ]);

    const statuses = [attrA.status, attrB.status].sort();
    assert.deepEqual(statuses, [200, 409]);

    const savedReferral = env.remoteDb
      .get('ambassador_referrals')
      ?.get('ref_uid_student_new_1');
    assert.ok(savedReferral, 'Referral document must be persisted in Firestore');
    assert.equal(savedReferral.referralCode, 'AMB-STYL010Z');
    assert.equal(savedReferral.ambassadorUid, 'uid_amb_styl010z');
    assert.equal(savedReferral.referredUserId, 'uid_student_new_1');
    assert.equal(savedReferral.referredNameMasked, 'Rahul S.');
    assert.equal(savedReferral.rewardAmount, 0, 'Zero cash reward for signups');
    assert.equal(savedReferral.status, 'pending_verification');

    // Ambassador notification fired exactly once
    assert.equal(env.notifications.length, 1);

    // Test 5: Ambassador dashboard shows Total Referrals = 1, Verified Signups = 0, privacy-safe payload
    const dashRes1 = await fetch(`${env.baseUrl}/api/ambassador/me`, {
      headers: { Authorization: 'Bearer tok_amb' },
    });
    assert.equal(dashRes1.status, 200);
    const dash1 = (await dashRes1.json()) as any;
    assert.equal(dash1.ambassador.totalReferrals, 1);
    assert.equal(dash1.ambassador.verifiedRegistrations, 0);
    assert.equal(dash1.referrals.length, 1);
    assert.equal(dash1.referrals[0].referredNameMasked, 'Rahul S.');
    assert.equal(dash1.referrals[0].referredEmail, undefined, 'Raw email must never leak');
    assert.equal(dash1.referrals[0].referredName, undefined, 'Raw name must never leak');

    // Test 6: Complete email verification + profile + project milestones via sync-status
    const syncRes = await fetch(`${env.baseUrl}/api/ambassador/referrals/sync-status`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer tok_student_new_verified',
      },
      body: JSON.stringify({ profileCompleted: true, projectCompleted: true }),
    });
    assert.equal(syncRes.status, 200);
    const syncJson = (await syncRes.json()) as any;
    assert.equal(syncJson.synced, true);
    assert.equal(syncJson.status, 'verified');
    assert.equal(syncJson.emailVerified, true);

    // Test 7: Re-fetch /me confirms counts persisted and updated
    const dashRes2 = await fetch(`${env.baseUrl}/api/ambassador/me`, {
      headers: { Authorization: 'Bearer tok_amb' },
    });
    const dash2 = (await dashRes2.json()) as any;
    assert.equal(dash2.ambassador.totalReferrals, 1);
    assert.equal(dash2.ambassador.verifiedRegistrations, 1);
    assert.equal(dash2.ambassador.activeReferredStudents, 1);
    assert.equal(dash2.ambassador.completedProjectsCount, 1);
    assert.equal(dash2.referrals[0].emailVerified, true);
    assert.equal(dash2.referrals[0].status, 'verified');

    // Test 8: Repeat attribution sequentially -> 409 duplicate, count stays 1
    const dupRes = await fetch(`${env.baseUrl}/api/ambassador/referrals/attribute`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer tok_student_new_verified',
      },
      body: JSON.stringify({ referralCode: 'AMB-STYL010Z', isNewUser: false }),
    });
    assert.equal(dupRes.status, 409);
    assert.equal(((await dupRes.json()) as any).code, 'duplicate');

    // Test 9: Existing old account (>24h), self-referral (UID & email), inactive code all blocked
    const oldCreatedAt = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
    const oldRes = await fetch(`${env.baseUrl}/api/ambassador/referrals/attribute`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer tok_student_old',
      },
      body: JSON.stringify({
        referralCode: 'AMB-STYL010Z',
        isNewUser: false,
        accountCreatedAt: oldCreatedAt,
      }),
    });
    assert.equal(oldRes.status, 409);
    assert.equal(((await oldRes.json()) as any).code, 'existing_account');

    const selfUidRes = await fetch(`${env.baseUrl}/api/ambassador/referrals/attribute`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer tok_amb',
      },
      body: JSON.stringify({ referralCode: 'AMB-STYL010Z', isNewUser: true }),
    });
    assert.equal(selfUidRes.status, 400);
    assert.equal(((await selfUidRes.json()) as any).code, 'self_referral');

    const selfEmailRes = await fetch(`${env.baseUrl}/api/ambassador/referrals/attribute`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer tok_self_email',
      },
      body: JSON.stringify({ referralCode: 'AMB-STYL010Z', isNewUser: true }),
    });
    assert.equal(selfEmailRes.status, 400);
    assert.equal(((await selfEmailRes.json()) as any).code, 'self_referral');

    const inactiveAttrRes = await fetch(`${env.baseUrl}/api/ambassador/referrals/attribute`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer tok_student_old',
      },
      body: JSON.stringify({ referralCode: 'AMB-INACTIVE', isNewUser: true }),
    });
    assert.equal(inactiveAttrRes.status, 400);
    assert.equal(((await inactiveAttrRes.json()) as any).code, 'inactive');

    // Final count verification: still exactly 1 referral, 1 verified
    const dashResFinal = await fetch(`${env.baseUrl}/api/ambassador/me`, {
      headers: { Authorization: 'Bearer tok_amb' },
    });
    const dashFinal = (await dashResFinal.json()) as any;
    assert.equal(dashFinal.ambassador.totalReferrals, 1);
    assert.equal(dashFinal.ambassador.verifiedRegistrations, 1);
  } finally {
    await env.close();
  }
});

test('firestore.rules protects ambassador_referral_codes_public with exact-ID get, no list, and zero PII', () => {
  const rules = fs.readFileSync('firestore.rules', 'utf8');
  assert.match(rules, /match \/ambassador_referral_codes_public\/\{code\}/);
  assert.match(rules, /allow list:\s*if false;/);
  assert.match(rules, /!\('email' in incoming\(\)\)/);
  assert.match(rules, /!\('upiId' in incoming\(\)\)/);
});
