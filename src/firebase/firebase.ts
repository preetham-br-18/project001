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

// Silence Firestore internal offline connection warnings in preview/restricted sandbox environments
try {
  setLogLevel('silent');
} catch {
  // Ignore
}

const app = !getApps().length ? initializeApp(firebaseConfig) : getApp();

// Initialize a single Firebase Auth instance when Web SDK credentials are present
export const auth: Auth | null = isFirebaseConfigured ? getAuth(app) : null;

// Initialize a single Firestore instance with memoryLocalCache to avoid sandboxed iframe IndexedDB errors
export const db: Firestore = initializeFirestore(
  app,
  {
    experimentalForceLongPolling: true,
    localCache: memoryLocalCache()
  },
  firestoreDatabaseId
);

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({
  prompt: 'select_account'
});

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
