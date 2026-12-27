interface AppletFirebaseConfig {
  apiKey?: string;
  authDomain?: string;
  projectId?: string;
  messagingSenderId?: string;
  appId?: string;
  measurementId?: string;
  firestoreDatabaseId?: string;
}

const appletConfigModules: Record<string, { default?: AppletFirebaseConfig }> =
  typeof (import.meta as any).glob === 'function'
    ? (import.meta as any).glob('/firebase-applet-config.json', { eager: true })
    : {};
const appletConfig: AppletFirebaseConfig =
  appletConfigModules['/firebase-applet-config.json']?.default || {};

const envSource: Record<string, string | undefined> =
  ((import.meta as any)?.env as Record<string, string | undefined>) ||
  (typeof process !== 'undefined' ? process.env : {});

export const EXPECTED_FIREBASE_PROJECT_ID = 'virintern-a327c';

const VERIFIED_A327C_CONFIG = {
  apiKey: 'AIzaSyCCXAqn57Z7XIWkQi5Dh4sCCqQE6V7CLCM',
  authDomain: 'virintern-a327c.firebaseapp.com',
  projectId: 'virintern-a327c',
  messagingSenderId: '603031513869',
  appId: '1:603031513869:web:b1bb16c6475375a7d4de44',
  measurementId: 'G-NBHYZHY385',
} as const;

const MISTYPED_ENV_API_KEY = 'AIzaSyCCXAqn57Z7ZXIWkQi5Dh4sCCqQE6V7CLCM';

const cleanConfigValue = (val?: string): string => (val || '').replace(/\s+/g, '').trim();

const envProjectId = cleanConfigValue(envSource.VITE_FIREBASE_PROJECT_ID);
const appletProjectId = cleanConfigValue(appletConfig.projectId);
const hasProjectMismatch = Boolean(envProjectId && envProjectId !== EXPECTED_FIREBASE_PROJECT_ID);

if (hasProjectMismatch && typeof console !== 'undefined') {
  console.error(
    `[FIREBASE] Ignoring mismatched VITE_FIREBASE_PROJECT_ID="${envProjectId}". Enforcing exclusive connection to "${EXPECTED_FIREBASE_PROJECT_ID}".`
  );
}

const rawEnvApiKey = cleanConfigValue(envSource.VITE_FIREBASE_API_KEY);
const resolvedApiKey =
  !hasProjectMismatch && rawEnvApiKey && rawEnvApiKey !== MISTYPED_ENV_API_KEY
    ? rawEnvApiKey
    : (appletProjectId === EXPECTED_FIREBASE_PROJECT_ID && cleanConfigValue(appletConfig.apiKey)) ||
      VERIFIED_A327C_CONFIG.apiKey;

const envAuthDomain = cleanConfigValue(envSource.VITE_FIREBASE_AUTH_DOMAIN);
const envSenderId = cleanConfigValue(envSource.VITE_FIREBASE_MESSAGING_SENDER_ID);
const envAppId = cleanConfigValue(envSource.VITE_FIREBASE_APP_ID);
const envMeasurementId = cleanConfigValue(envSource.VITE_FIREBASE_MEASUREMENT_ID);

export const firebaseConfig = {
  apiKey: resolvedApiKey,
  authDomain:
    !hasProjectMismatch && envAuthDomain.startsWith(`${EXPECTED_FIREBASE_PROJECT_ID}.`)
      ? envAuthDomain
      : (appletProjectId === EXPECTED_FIREBASE_PROJECT_ID && cleanConfigValue(appletConfig.authDomain)) ||
        VERIFIED_A327C_CONFIG.authDomain,
  projectId: EXPECTED_FIREBASE_PROJECT_ID,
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
  cleanConfigValue(envSource.VITE_FIREBASE_DATABASE_ID) ||
  cleanConfigValue(appletConfig.firestoreDatabaseId) ||
  undefined;

export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey &&
    firebaseConfig.authDomain &&
    firebaseConfig.projectId &&
    firebaseConfig.appId
);

export const YOUTUBE_CONFIG = {
  apiKey: cleanConfigValue(envSource.VITE_YOUTUBE_API_KEY),
  clientId: cleanConfigValue(envSource.VITE_YOUTUBE_CLIENT_ID),
  channelId:
    cleanConfigValue(envSource.VITE_YOUTUBE_CHANNEL_ID) || 'UCsh6bRKoIQs0IO-o9EcOsmw',
  channelHandle: '@virintern',
  channelName: 'VirIntern',
  channelUrl: 'https://youtube.com/@virintern?sub_confirmation=1',
};

export const ADMIN_EMAILS = [
  'preethamirl@gmail.com',
  'preethu1845@gmail.com',
  'virintern.in@gmail.com',
];

export const DEFAULT_ADMIN_EMAIL = 'preethamirl@gmail.com';
export const ADMIN_UID = 'fEzJGHdgeASWWwE86wkUqhJ2Vs92';
export const SECONDARY_ADMIN_UID = '5zMyE0jJrHM55OVfCYCShOOS1hx1';
export const SUPER_ADMIN_UID = '5nq3W9HD52cZDfodGLjJaSy6Bmr1';
export const ADMIN_UIDS = [ADMIN_UID, SECONDARY_ADMIN_UID, SUPER_ADMIN_UID] as const;

export const isBootstrapAdminEmail = (email?: string | null): boolean => {
  if (!email) return false;
  const clean = email.toLowerCase().trim();
  return ADMIN_EMAILS.some(e => e.toLowerCase() === clean);
};

export const isAuthorizedAdmin = (
  uid?: string | null,
  email?: string | null,
  emailVerified = true
): boolean => {
  // Authorized admin UIDs or verified designated admin emails (matches firestore.rules isAdmin())
  if (uid && ADMIN_UIDS.includes(uid as (typeof ADMIN_UIDS)[number])) return true;
  if (email && emailVerified && isBootstrapAdminEmail(email)) {
    return true;
  }
  return false;
};
