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

const VERIFIED_A327C_API_KEY = 'AIzaSyCCXAqn57Z7XIWkQi5Dh4sCCqQE6V7CLCM';
const MISTYPED_ENV_API_KEY = 'AIzaSyCCXAqn57Z7ZXIWkQi5Dh4sCCqQE6V7CLCM';

const cleanConfigValue = (val?: string): string => (val || '').replace(/\s+/g, '').trim();

const rawEnvApiKey = cleanConfigValue(import.meta.env.VITE_FIREBASE_API_KEY);
const resolvedApiKey =
  rawEnvApiKey && rawEnvApiKey !== MISTYPED_ENV_API_KEY
    ? rawEnvApiKey
    : cleanConfigValue(appletConfig.apiKey) || VERIFIED_A327C_API_KEY;

const resolvedProjectId =
  cleanConfigValue(import.meta.env.VITE_FIREBASE_PROJECT_ID) ||
  cleanConfigValue(appletConfig.projectId) ||
  EXPECTED_FIREBASE_PROJECT_ID;

export const firebaseConfig = {
  apiKey: resolvedApiKey,
  authDomain:
    cleanConfigValue(import.meta.env.VITE_FIREBASE_AUTH_DOMAIN) ||
    cleanConfigValue(appletConfig.authDomain) ||
    `${resolvedProjectId}.firebaseapp.com`,
  projectId: resolvedProjectId,
  storageBucket:
    cleanConfigValue(import.meta.env.VITE_FIREBASE_STORAGE_BUCKET) ||
    cleanConfigValue(appletConfig.storageBucket) ||
    `${resolvedProjectId}.firebasestorage.app`,
  messagingSenderId:
    cleanConfigValue(import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID) ||
    cleanConfigValue(appletConfig.messagingSenderId) ||
    '603031513869',
  appId:
    cleanConfigValue(import.meta.env.VITE_FIREBASE_APP_ID) ||
    cleanConfigValue(appletConfig.appId) ||
    '1:603031513869:web:b1bb16c6475375a7d4de44',
  measurementId:
    cleanConfigValue(import.meta.env.VITE_FIREBASE_MEASUREMENT_ID) ||
    cleanConfigValue(appletConfig.measurementId) ||
    'G-NBHYZHY385',
};

export const firestoreDatabaseId =
  cleanConfigValue(import.meta.env.VITE_FIREBASE_DATABASE_ID) ||
  cleanConfigValue(appletConfig.firestoreDatabaseId) ||
  undefined;

export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey &&
    firebaseConfig.authDomain &&
    firebaseConfig.projectId &&
    firebaseConfig.appId
);

export const YOUTUBE_CONFIG = {
  apiKey: cleanConfigValue(import.meta.env.VITE_YOUTUBE_API_KEY),
  clientId: cleanConfigValue(import.meta.env.VITE_YOUTUBE_CLIENT_ID),
  channelId:
    cleanConfigValue(import.meta.env.VITE_YOUTUBE_CHANNEL_ID) || 'UCsh6bRKoIQs0IO-o9EcOsmw',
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
