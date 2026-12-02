interface AppletFirebaseConfig {
  apiKey?: string;
  authDomain?: string;
  projectId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId?: string;
  measurementId?: string;
  firestoreDatabaseId?: string;
}

const appletConfigModules = import.meta.glob<{ default: AppletFirebaseConfig }>(
  '/firebase-applet-config.json',
  { eager: true }
);
const appletConfig: AppletFirebaseConfig =
  appletConfigModules['/firebase-applet-config.json']?.default || {};

export const EXPECTED_FIREBASE_PROJECT_ID = 'virintern-a327c';

const resolvedProjectId =
  import.meta.env.VITE_FIREBASE_PROJECT_ID ||
  appletConfig.projectId ||
  EXPECTED_FIREBASE_PROJECT_ID;

export const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || appletConfig.apiKey || '',
  authDomain:
    import.meta.env.VITE_FIREBASE_AUTH_DOMAIN ||
    appletConfig.authDomain ||
    `${resolvedProjectId}.firebaseapp.com`,
  projectId: resolvedProjectId,
  storageBucket:
    import.meta.env.VITE_FIREBASE_STORAGE_BUCKET ||
    appletConfig.storageBucket ||
    `${resolvedProjectId}.firebasestorage.app`,
  messagingSenderId:
    import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID ||
    appletConfig.messagingSenderId ||
    '',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || appletConfig.appId || '',
  measurementId:
    import.meta.env.VITE_FIREBASE_MEASUREMENT_ID ||
    appletConfig.measurementId ||
    '',
};

export const firestoreDatabaseId =
  import.meta.env.VITE_FIREBASE_DATABASE_ID ||
  appletConfig.firestoreDatabaseId ||
  undefined;

export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey &&
    firebaseConfig.authDomain &&
    firebaseConfig.projectId &&
    firebaseConfig.appId
);

export const YOUTUBE_CONFIG = {
  apiKey: import.meta.env.VITE_YOUTUBE_API_KEY || '',
  clientId: import.meta.env.VITE_YOUTUBE_CLIENT_ID || '',
  channelId: import.meta.env.VITE_YOUTUBE_CHANNEL_ID || 'UCsh6bRKoIQs0IO-o9EcOsmw',
  channelHandle: '@virintern',
  channelName: 'VirIntern',
  channelUrl: 'https://youtube.com/@virintern?sub_confirmation=1',
};

export const ADMIN_EMAILS = [
  'preethamirl@gmail.com',
  'preethu1845@gmail.com',
];

export const DEFAULT_ADMIN_EMAIL = 'preethamirl@gmail.com';
export const ADMIN_UID = 'fEzJGHdgeASWWwE86wkUqhJ2Vs92';

export const isAuthorizedAdmin = (uid?: string | null, email?: string | null): boolean => {
  // Authorized admin UID or any designated admin email
  if (uid && uid === ADMIN_UID) return true;
  if (email) {
    const clean = email.toLowerCase().trim();
    if (ADMIN_EMAILS.some(e => e.toLowerCase() === clean)) {
      return true;
    }
  }
  return false;
};
