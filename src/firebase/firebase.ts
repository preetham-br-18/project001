import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  initializeFirestore,
  memoryLocalCache,
  setLogLevel,
  doc,
  getDocFromServer
} from 'firebase/firestore';
import { firebaseConfig } from './config';

// Silence Firestore internal offline connection warnings in preview/restricted sandbox environments
try {
  setLogLevel('silent');
} catch (e) {
  // Ignore
}

const app = !getApps().length ? initializeApp(firebaseConfig) : getApp();

export const auth = getAuth(app);

// Initialize Firestore with memoryLocalCache to avoid sandboxed iframe IndexedDB errors
export const db = initializeFirestore(app, {
  experimentalForceLongPolling: true,
  localCache: memoryLocalCache()
});

export const googleProvider = new GoogleAuthProvider();

async function testConnection() {
  if (!firebaseConfig?.apiKey || !firebaseConfig?.projectId) {
    console.error('Please check your Firebase configuration.');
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
