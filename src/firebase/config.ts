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

const VERIFIED_A327C_CONFIG = {
  apiKey: 'AIzaSyCCXAqn57Z7XIWkQi5Dh4sCCqQE6V7CLCM',
  authDomain: 'virintern-a327c.firebaseapp.com',
  projectId: 'virintern-a327c',
  storageBucket: 'virintern-a327c.firebasestorage.app',
  messagingSenderId: '603031513869',
  appId: '1:603031513869:web:b1bb16c6475375a7d4de44',
  measurementId: 'G-NBHYZHY385',
} as const;

const MISTYPED_ENV_API_KEY = 'AIzaSyCCXAqn57Z7ZXIWkQi5Dh4sCCqQE6V7CLCM';

const cleanConfigValue = (val?: string): string => (val || '').replace(/\s+/g, '').trim();

const envProjectId = cleanConfigValue(import.meta.env.VITE_FIREBASE_PROJECT_ID);
const appletProjectId = cleanConfigValue(appletConfig.projectId);
const hasProjectMismatch = Boolean(envProjectId && envProjectId !== EXPECTED_FIREBASE_PROJECT_ID);

if (hasProjectMismatch && typeof console !== 'undefined') {
  console.error(
    `[FIREBASE] Ignoring mismatched VITE_FIREBASE_PROJECT_ID="${envProjectId}". Enforcing exclusive connection to "${EXPECTED_FIREBASE_PROJECT_ID}".`
  );
}

const rawEnvApiKey = cleanConfigValue(import.meta.env.VITE_FIREBASE_API_KEY);
const resolvedApiKey =
  !hasProjectMismatch && rawEnvApiKey && rawEnvApiKey !== MISTYPED_ENV_API_KEY
    ? rawEnvApiKey
    : (appletProjectId === EXPECTED_FIREBASE_PROJECT_ID && cleanConfigValue(appletConfig.apiKey)) ||
      VERIFIED_A327C_CONFIG.apiKey;

const envAuthDomain = cleanConfigValue(import.meta.env.VITE_FIREBASE_AUTH_DOMAIN);
const envStorageBucket = cleanConfigValue(import.meta.env.VITE_FIREBASE_STORAGE_BUCKET);
const envSenderId = cleanConfigValue(import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID);
const envAppId = cleanConfigValue(import.meta.env.VITE_FIREBASE_APP_ID);
const envMeasurementId = cleanConfigValue(import.meta.env.VITE_FIREBASE_MEASUREMENT_ID);

export const firebaseConfig = {
  apiKey: resolvedApiKey,
  authDomain:
    !hasProjectMismatch && envAuthDomain.startsWith(`${EXPECTED_FIREBASE_PROJECT_ID}.`)
      ? envAuthDomain
      : (appletProjectId === EXPECTED_FIREBASE_PROJECT_ID && cleanConfigValue(appletConfig.authDomain)) ||
        VERIFIED_A327C_CONFIG.authDomain,
  projectId: EXPECTED_FIREBASE_PROJECT_ID,
  storageBucket:
    !hasProjectMismatch && envStorageBucket.startsWith(`${EXPECTED_FIREBASE_PROJECT_ID}.`)
      ? envStorageBucket
      : (appletProjectId === EXPECTED_FIREBASE_PROJECT_ID && cleanConfigValue(appletConfig.storageBucket)) ||
        VERIFIED_A327C_CONFIG.storageBucket,
  messagingSenderId:
    !hasProjectMismatch && envSenderId
      ? envSenderId
      : (appletProjectId === EXPECTED_FIREBASE_PROJECT_ID && cleanConfigValue(appletConfig.messagingSenderId)) ||
        VERIFIED_A327C_CONFIG.messagingSenderId,
  appId:
    !hasProjectMismatch && envAppId
      ? envAppId
      : (appletProjectId === EXPECTED_FIREBASE_PROJECT_ID && cleanConfigValue(appletConfig.appId)) ||
        VERIFIED_A327C_CONFIG.appId,
  measurementId:
    !hasProjectMismatch && envMeasurementId
      ? envMeasurementId
      : (appletProjectId === EXPECTED_FIREBASE_PROJECT_ID && cleanConfigValue(appletConfig.measurementId)) ||
        VERIFIED_A327C_CONFIG.measurementId,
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
export const SECONDARY_ADMIN_UID = '5zMyE0jJrHM55OVfCYCShOOS1hx1';
export const ADMIN_UIDS = [ADMIN_UID, SECONDARY_ADMIN_UID] as const;

export const isAuthorizedAdmin = (uid?: string | null, email?: string | null): boolean => {
  // Authorized admin UIDs or any designated admin email
  if (uid && ADMIN_UIDS.includes(uid as (typeof ADMIN_UIDS)[number])) return true;
  if (email) {
    const clean = email.toLowerCase().trim();
    if (ADMIN_EMAILS.some(e => e.toLowerCase() === clean)) {
      return true;
    }
  }
  return false;
};
