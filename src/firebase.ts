import { FirebaseApp, getApps, initializeApp } from 'firebase/app';
import {
  Auth,
  GoogleAuthProvider,
  User,
  getAuth,
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
} from 'firebase/auth';
import {
  Firestore,
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getFirestore,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import type { BasemapMode } from './data/clpsMissions';

export interface FirebaseRuntimeConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
  firestoreDatabaseId?: string;
}

const DEFAULT_PROJECT_ID = 'gen-lang-client-0427491063';

function readBuildTimeFirebaseConfig(): FirebaseRuntimeConfig | null {
  const env = import.meta.env || {};
  const apiKey = String(env.VITE_FIREBASE_API_KEY || '').trim();
  if (!apiKey) return null;
  const projectId = String(env.VITE_FIREBASE_PROJECT_ID || DEFAULT_PROJECT_ID).trim();
  const authDomain = String(
    env.VITE_FIREBASE_AUTH_DOMAIN || `${projectId}.firebaseapp.com`
  ).trim();
  const appId = String(env.VITE_FIREBASE_APP_ID || '').trim();
  const storageBucket = String(
    env.VITE_FIREBASE_STORAGE_BUCKET || `${projectId}.firebasestorage.app`
  ).trim();
  const messagingSenderId = String(env.VITE_FIREBASE_MESSAGING_SENDER_ID || '').trim();
  const firestoreDatabaseId = String(env.VITE_FIREBASE_FIRESTORE_DATABASE_ID || '(default)').trim();

  return {
    apiKey,
    authDomain,
    projectId,
    ...(appId ? { appId } : {}),
    ...(storageBucket ? { storageBucket } : {}),
    ...(messagingSenderId ? { messagingSenderId } : {}),
    firestoreDatabaseId,
  };
}

let firebaseAppInstance: FirebaseApp | null = null;
let firestoreInstance: Firestore | null = null;
let authInstance: Auth | null = null;
let initPromise: Promise<boolean> | null = null;

// Least-privilege Google sign-in: Identity Toolkit & Token Service only (zero Drive/Gmail scopes)
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

function initFromConfig(cfg: FirebaseRuntimeConfig): boolean {
  if (authInstance && firestoreInstance && firebaseAppInstance) return true;
  if (!cfg.apiKey) return false;

  const { firestoreDatabaseId, ...sdkConfig } = cfg;
  firebaseAppInstance = getApps().length > 0 ? getApps()[0] : initializeApp(sdkConfig);
  firestoreInstance =
    firestoreDatabaseId && firestoreDatabaseId !== '(default)'
      ? getFirestore(firebaseAppInstance, firestoreDatabaseId)
      : getFirestore(firebaseAppInstance);
  authInstance = getAuth(firebaseAppInstance);

  // Resolve any pending OAuth redirect flow transparently
  void getRedirectResult(authInstance).catch((err) => {
    console.warn('Firebase redirect sign-in check:', err);
  });
  void testConnection(firestoreInstance);
  return true;
}

export function isFirebaseConfigured(): boolean {
  return Boolean(authInstance && firestoreInstance);
}

export async function ensureFirebaseReady(): Promise<boolean> {
  if (authInstance && firestoreInstance) return true;
  const buildCfg = readBuildTimeFirebaseConfig();
  if (buildCfg) {
    return initFromConfig(buildCfg);
  }
  if (!initPromise) {
    initPromise = (async () => {
      try {
        const res = await fetch('/api/auth/firebase-config', { cache: 'no-store' });
        if (!res.ok) return false;
        const payload = (await res.json()) as {
          configured?: boolean;
          config?: FirebaseRuntimeConfig | null;
        };
        if (payload?.configured && payload.config?.apiKey) {
          return initFromConfig(payload.config);
        }
      } catch {
        // Running as static bundle without backend or env key not yet set
      }
      return false;
    })();
  }
  const ok = await initPromise;
  if (!ok) {
    // Allow retry on subsequent sign-in attempts if config becomes available
    initPromise = null;
  }
  return ok;
}

export function onFirebaseAuthStateChanged(
  callback: (user: User | null, configured: boolean) => void
): () => void {
  let cancelled = false;
  let unsubInner: (() => void) | null = null;

  void ensureFirebaseReady().then((ready) => {
    if (cancelled) return;
    if (!ready || !authInstance) {
      callback(null, false);
      return;
    }
    unsubInner = onAuthStateChanged(authInstance, (user) => {
      if (!cancelled) {
        callback(user, true);
      }
    });
  });

  return () => {
    cancelled = true;
    if (unsubInner) unsubInner();
  };
}

function requireFirestore(): Firestore {
  if (!firestoreInstance) {
    throw new Error(
      'Firebase is not configured. Provide rotated VITE_FIREBASE_API_KEY (or runtime FIREBASE_API_KEY on Cloud Run).'
    );
  }
  return firestoreInstance;
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const currentUser = authInstance?.currentUser ?? null;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: currentUser?.uid,
      email: currentUser?.email,
      emailVerified: currentUser?.emailVerified,
      isAnonymous: currentUser?.isAnonymous,
      tenantId: currentUser?.tenantId,
      providerInfo:
        currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(dbRef: Firestore) {
  try {
    await getDocFromServer(doc(dbRef, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

export const SITE_CONSTRAINTS = {
  ID_PATTERN: /^[a-zA-Z0-9_-]+$/,
  ID_MAX_LEN: 128,
  NAME_MAX_LEN: 60,
  NOTES_MAX_LEN: 400,
  UTC_PATTERN: /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}$/,
  BASEMAPS: ['wac', 'lola', 'hazard', 'quantized'] as const,
};

export interface SavedLunarSite {
  id: string;
  ownerId: string;
  name: string;
  latDeg: number;
  lonDeg: number;
  elevationM: number;
  dateTimeUtc: string;
  basemapMode: BasemapMode;
  notes: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface SaveLunarSiteInput {
  name: string;
  latDeg: number;
  lonDeg: number;
  elevationM: number;
  dateTimeUtc: string;
  basemapMode: BasemapMode;
  notes: string;
}

function sanitizeSiteInput(input: SaveLunarSiteInput) {
  const safeName = input.name.trim().slice(0, SITE_CONSTRAINTS.NAME_MAX_LEN) || 'Saved Lunar Site';
  const safeLat = Number.isFinite(input.latDeg)
    ? Number(Math.max(-90, Math.min(90, input.latDeg)).toFixed(4))
    : 0;
  const safeLon = Number.isFinite(input.lonDeg)
    ? Number(Math.max(-180, Math.min(180, input.lonDeg)).toFixed(4))
    : 0;
  const safeElev = Number.isFinite(input.elevationM)
    ? Math.round(Math.max(-12000, Math.min(20000, input.elevationM)))
    : 0;
  const safeUtc = SITE_CONSTRAINTS.UTC_PATTERN.test(input.dateTimeUtc)
    ? input.dateTimeUtc
    : new Date().toISOString().slice(0, 16);
  const safeBasemap: BasemapMode = SITE_CONSTRAINTS.BASEMAPS.includes(input.basemapMode)
    ? input.basemapMode
    : 'wac';
  const safeNotes = input.notes.trim().slice(0, SITE_CONSTRAINTS.NOTES_MAX_LEN);

  return {
    name: safeName,
    latDeg: safeLat,
    lonDeg: safeLon,
    elevationM: safeElev,
    dateTimeUtc: safeUtc,
    basemapMode: safeBasemap,
    notes: safeNotes,
  };
}

export async function signInWithFirebaseGoogle(): Promise<User | null> {
  const ready = await ensureFirebaseReady();
  if (!ready || !authInstance) {
    throw new Error(
      'Firebase Auth is not configured yet. Set rotated VITE_FIREBASE_API_KEY (or runtime FIREBASE_API_KEY on Cloud Run).'
    );
  }
  try {
    const cred = await signInWithPopup(authInstance, googleProvider);
    return cred.user;
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
      await signInWithRedirect(authInstance, googleProvider);
      return null;
    }
    throw err;
  }
}

export async function signOutFirebase(): Promise<void> {
  if (!authInstance) return;
  await signOut(authInstance);
}

export async function syncUserPrivateProfile(user: User): Promise<void> {
  if (!user.emailVerified || !user.email) return;
  const dbRef = requireFirestore();
  const profilePath = `users/${user.uid}/private/profile`;
  const profileRef = doc(dbRef, 'users', user.uid, 'private', 'profile');

  const safeDisplayName = (user.displayName || user.email.split('@')[0] || 'Lunar Explorer')
    .trim()
    .slice(0, 80);
  const safeEmail = user.email.trim().slice(0, 254);

  let exists = false;
  try {
    const snap = await getDoc(profileRef);
    exists = snap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, profilePath);
  }

  if (!exists) {
    try {
      await setDoc(profileRef, {
        uid: user.uid,
        email: safeEmail,
        displayName: safeDisplayName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, profilePath);
    }
  } else {
    try {
      await updateDoc(profileRef, {
        email: safeEmail,
        displayName: safeDisplayName,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, profilePath);
    }
  }
}

export function subscribeSavedSites(
  userId: string,
  onData: (sites: SavedLunarSite[]) => void,
  onError: (err: Error) => void
): () => void {
  if (!firestoreInstance) {
    onData([]);
    return () => {};
  }
  const collectionPath = `users/${userId}/sites`;
  const q = query(
    collection(firestoreInstance, 'users', userId, 'sites'),
    where('ownerId', '==', userId)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const rows: SavedLunarSite[] = snapshot.docs.map((d) => {
        const data = d.data();
        const createdTs = data.createdAt instanceof Timestamp ? data.createdAt.toMillis() : Date.now();
        const updatedTs = data.updatedAt instanceof Timestamp ? data.updatedAt.toMillis() : createdTs;
        return {
          id: d.id,
          ownerId: String(data.ownerId || userId),
          name: String(data.name || 'Saved Lunar Site'),
          latDeg: Number(data.latDeg ?? 0),
          lonDeg: Number(data.lonDeg ?? 0),
          elevationM: Number(data.elevationM ?? 0),
          dateTimeUtc: String(data.dateTimeUtc || ''),
          basemapMode: (data.basemapMode as BasemapMode) || 'wac',
          notes: String(data.notes || ''),
          createdAtMs: createdTs,
          updatedAtMs: updatedTs,
        };
      });
      rows.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
      onData(rows);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, collectionPath);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function saveLunarSite(userId: string, input: SaveLunarSiteInput): Promise<string> {
  const dbRef = requireFirestore();
  const siteId = `site_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  if (!SITE_CONSTRAINTS.ID_PATTERN.test(siteId)) {
    throw new Error('Invalid generated site ID');
  }
  const path = `users/${userId}/sites/${siteId}`;
  const clean = sanitizeSiteInput(input);

  try {
    await setDoc(doc(dbRef, 'users', userId, 'sites', siteId), {
      ownerId: userId,
      ...clean,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return siteId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateLunarSite(
  userId: string,
  siteId: string,
  input: SaveLunarSiteInput
): Promise<void> {
  const dbRef = requireFirestore();
  if (!SITE_CONSTRAINTS.ID_PATTERN.test(siteId) || siteId.length > SITE_CONSTRAINTS.ID_MAX_LEN) {
    throw new Error('Invalid site ID');
  }
  const path = `users/${userId}/sites/${siteId}`;
  const clean = sanitizeSiteInput(input);

  try {
    await updateDoc(doc(dbRef, 'users', userId, 'sites', siteId), {
      ...clean,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteLunarSite(userId: string, siteId: string): Promise<void> {
  const dbRef = requireFirestore();
  if (!SITE_CONSTRAINTS.ID_PATTERN.test(siteId) || siteId.length > SITE_CONSTRAINTS.ID_MAX_LEN) {
    throw new Error('Invalid site ID');
  }
  const path = `users/${userId}/sites/${siteId}`;

  try {
    await deleteDoc(doc(dbRef, 'users', userId, 'sites', siteId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
