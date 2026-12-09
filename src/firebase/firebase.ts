import { initializeApp, getApps, getApp, FirebaseApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, Auth } from 'firebase/auth';
import {
  initializeFirestore,
  getFirestore,
  memoryLocalCache,
  setLogLevel,
  doc,
  getDocFromServer,
  Firestore
} from 'firebase/firestore';
import { getStorage, FirebaseStorage } from 'firebase/storage';
import {
  firebaseConfig,
  firestoreDatabaseId,
  isFirebaseConfigured
} from './config';

// Silence internal transient retry console noise; all real operation failures are caught and classified explicitly
try {
  setLogLevel('silent');
} catch {
  // Ignore
}

interface VirInternFirebaseSingletons {
  app?: FirebaseApp;
  auth?: Auth | null;
  db?: Firestore;
  storage?: FirebaseStorage | null;
  configKey?: string;
  connectionTestStarted?: boolean;
}

const GLOBAL_KEY = '__virinternFirebaseSingletons';
const globalScope = globalThis as typeof globalThis & {
  [GLOBAL_KEY]?: VirInternFirebaseSingletons;
};
const singletons: VirInternFirebaseSingletons =
  globalScope[GLOBAL_KEY] || (globalScope[GLOBAL_KEY] = {});

const runtimeConfigKey = `${firebaseConfig.projectId}:${firestoreDatabaseId || '(default)'}`;

function getOrCreateFirebaseApp(): FirebaseApp {
  if (singletons.app && singletons.configKey === runtimeConfigKey) {
    return singletons.app;
  }
  const existingApps = getApps();
  const resolvedApp = existingApps.length > 0 ? getApp() : initializeApp(firebaseConfig);
  singletons.app = resolvedApp;
  singletons.configKey = runtimeConfigKey;
  return resolvedApp;
}

function getOrCreateFirestore(firebaseApp: FirebaseApp): Firestore {
  if (singletons.db && singletons.configKey === runtimeConfigKey) {
    return singletons.db;
  }
  try {
    const instance = initializeFirestore(
      firebaseApp,
      {
        experimentalAutoDetectLongPolling: true,
        localCache: memoryLocalCache(),
      },
      firestoreDatabaseId
    );
    singletons.db = instance;
    return instance;
  } catch {
    // If Firestore was already initialized on this app instance (e.g. module re-evaluation), reuse it
    const existing = firestoreDatabaseId
      ? getFirestore(firebaseApp, firestoreDatabaseId)
      : getFirestore(firebaseApp);
    singletons.db = existing;
    return existing;
  }
}

const app = getOrCreateFirebaseApp();

// Initialize a single Firebase Auth instance when Web SDK credentials are present
export const auth: Auth | null = isFirebaseConfigured
  ? singletons.auth ?? (singletons.auth = getAuth(app))
  : null;

// Initialize a single Firestore instance with auto-detected long polling + memoryLocalCache
export const db: Firestore = getOrCreateFirestore(app);

// Initialize a single Firebase Storage instance wired to the configured bucket
export const storage: FirebaseStorage | null = isFirebaseConfigured
  ? singletons.storage ?? (singletons.storage = getStorage(app))
  : null;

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

export async function canQueryFirestoreWithAuth(): Promise<boolean> {
  if (!isFirebaseConfigured || !auth) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  try {
    await auth.authStateReady();
  } catch {
    return false;
  }
  return Boolean(auth.currentUser && !auth.currentUser.isAnonymous);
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
  const authed = await canQueryFirestoreWithAuth();
  if (!authed) {
    return;
  }
  try {
    await getDocFromServer(doc(db, 'settings', 'global'));
  } catch {
    // Connectivity or rules fallbacks are handled cleanly by dataService operations
  }
}
if (typeof window !== 'undefined' && !singletons.connectionTestStarted) {
  singletons.connectionTestStarted = true;
  testConnection();
}

export default app;
