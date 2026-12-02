import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, Auth } from 'firebase/auth';
import {
  initializeFirestore,
  memoryLocalCache,
  setLogLevel,
  doc,
  getDocFromServer,
  Firestore
} from 'firebase/firestore';
import {
  firebaseConfig,
  firestoreDatabaseId,
  isFirebaseConfigured
} from './config';

// Log genuine Firestore errors while keeping verbose debug noise off
try {
  setLogLevel('error');
} catch {
  // Ignore
}

const app = !getApps().length ? initializeApp(firebaseConfig) : getApp();

// Initialize a single Firebase Auth instance when Web SDK credentials are present
export const auth: Auth | null = isFirebaseConfigured ? getAuth(app) : null;

// Initialize a single Firestore instance with auto-detected long polling + memoryLocalCache
export const db: Firestore = initializeFirestore(
  app,
  {
    experimentalAutoDetectLongPolling: true,
    localCache: memoryLocalCache()
  },
  firestoreDatabaseId
);

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({
  prompt: 'select_account'
});

export interface FirestoreAvailability {
  available: boolean;
  reason?: 'not-configured' | 'service-disabled' | 'network-unreachable';
  checkedAt: number;
}

let cachedAvailability: FirestoreAvailability | null = null;
let inFlightAvailabilityCheck: Promise<FirestoreAvailability> | null = null;
let loggedDisabledNotice = false;

export async function checkFirestoreServiceAvailability(
  force = false
): Promise<FirestoreAvailability> {
  if (!isFirebaseConfigured || !firebaseConfig.projectId) {
    return { available: false, reason: 'not-configured', checkedAt: Date.now() };
  }

  const now = Date.now();
  if (!force && cachedAvailability) {
    const ttlMs = cachedAvailability.available
      ? 60000
      : cachedAvailability.reason === 'service-disabled'
      ? 30000
      : 10000;
    if (now - cachedAvailability.checkedAt < ttlMs) {
      return cachedAvailability;
    }
  }

  if (inFlightAvailabilityCheck) {
    return inFlightAvailabilityCheck;
  }

  inFlightAvailabilityCheck = (async (): Promise<FirestoreAvailability> => {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 2500) : null;
    try {
      const dbSegment = encodeURIComponent(firestoreDatabaseId || '(default)');
      const probeUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        firebaseConfig.projectId
      )}/databases/${dbSegment}/documents/settings/global?key=${encodeURIComponent(
        firebaseConfig.apiKey
      )}`;
      const res = await fetch(probeUrl, {
        method: 'GET',
        cache: 'no-store',
        signal: controller?.signal,
      });

      if (res.ok || res.status === 404) {
        cachedAvailability = { available: true, checkedAt: Date.now() };
        return cachedAvailability;
      }

      const text = await res.text().catch(() => '');
      const isServiceDisabled =
        res.status === 403 &&
        (text.includes('ACCESS_DENIED') ||
          text.includes('Permission denied on the service') ||
          text.includes('SERVICE_DISABLED') ||
          text.includes('Cloud Firestore API has not been used'));

      if (isServiceDisabled) {
        if (!loggedDisabledNotice) {
          loggedDisabledNotice = true;
          console.warn(
            `[FIREBASE] Cloud Firestore API is not enabled on project "${firebaseConfig.projectId}". Falling back to VirIntern backend API until Cloud Firestore is enabled.`
          );
        }
        cachedAvailability = {
          available: false,
          reason: 'service-disabled',
          checkedAt: Date.now(),
        };
        return cachedAvailability;
      }

      // 403 from Firestore rules ("Missing or insufficient permissions") means Firestore service IS live.
      cachedAvailability = { available: true, checkedAt: Date.now() };
      return cachedAvailability;
    } catch {
      cachedAvailability = {
        available: false,
        reason: 'network-unreachable',
        checkedAt: Date.now(),
      };
      return cachedAvailability;
    } finally {
      if (timer) clearTimeout(timer);
      inFlightAvailabilityCheck = null;
    }
  })();

  return inFlightAvailabilityCheck;
}

async function testConnection() {
  if (!isFirebaseConfigured) {
    console.warn(
      `Firebase Web SDK config for project "${firebaseConfig.projectId}" is missing VITE_FIREBASE_API_KEY / VITE_FIREBASE_APP_ID. Add your Firebase Console Web App config to .env.local or firebase-applet-config.json.`
    );
    return;
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return;
  }
  const availability = await checkFirestoreServiceAvailability();
  if (!availability.available) {
    return;
  }
  try {
    await getDocFromServer(doc(db, 'settings', 'global'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn('Firestore offline/preview fallback active; using local/backend sync until online.');
    }
  }
}
if (typeof window !== 'undefined') {
  testConnection();
}

export default app;
