import { initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  getAuth,
  onAuthStateChanged,
  setPersistence,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type { MediaType, WatchedEpisodesMap, WatchHistoryItem, WatchlistItem } from '../types';
import { normalizeStreamBaseUrl } from './storage';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

// Keep sessions persisted across restarts (browser & WebView2 AppData)
setPersistence(auth, browserLocalPersistence).catch(() => {
  // ignore persistence setup error in restricted contexts
});

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
export const FIREBASE_AUTH_PROVIDERS_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/providers`;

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
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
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

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

// Blueprint validation constants
export const USERNAME_REGEX = /^[a-zA-Z0-9_.-]+$/;
const USERNAME_DOMAIN = 'sessions.grinchtv.app';
const MAX_TITLE_LEN = 300;
const MAX_PATH_LEN = 300;
const MAX_YEAR_LEN = 10;
const MAX_TV_FAVORITES = 200;
const MAX_PROGRESS_MINUTES = 600;
const MAX_SEASON_OR_EPISODE = 5000;

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidUsername(raw: string): boolean {
  const name = normalizeUsername(raw);
  return name.length >= 2 && name.length <= 32 && USERNAME_REGEX.test(name);
}

export function usernameToEmail(raw: string): string {
  return `${normalizeUsername(raw)}@${USERNAME_DOMAIN}`;
}

export function emailToUsername(email: string | null | undefined): string {
  if (!email) return 'Session';
  const at = email.indexOf('@');
  return at > 0 ? email.slice(0, at) : email;
}

export function mediaDocId(type: MediaType, id: number): string {
  return `${type}_${Math.trunc(id)}`;
}

function clampInt(val: number | undefined, min: number, max: number, fallback = 0): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.min(max, Math.max(min, Math.round(val)));
}

function clampString(val: string | null | undefined, maxLen: number, fallback = ''): string {
  if (typeof val !== 'string') return fallback;
  return val.slice(0, maxLen);
}

function sanitizeTvFavorites(ids: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of ids) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim().slice(0, 128);
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
    if (out.length >= MAX_TV_FAVORITES) break;
  }
  return out;
}

export function subscribeSessionAuth(cb: (user: User | null) => void): () => void {
  return onAuthStateChanged(auth, cb);
}

export function mapAuthErrorMessage(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';
  switch (code) {
    case 'auth/operation-not-allowed':
      return 'AUTH_EMAIL_PASSWORD_DISABLED';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Nom d’utilisateur ou mot de passe incorrect.';
    case 'auth/email-already-in-use':
      return 'Ce nom d’utilisateur est déjà utilisé. Choisissez-en un autre ou connectez-vous.';
    case 'auth/weak-password':
      return 'Le mot de passe doit contenir au moins 6 caractères.';
    case 'auth/invalid-email':
      return 'Nom d’utilisateur invalide (lettres, chiffres, _ . - uniquement).';
    case 'auth/too-many-requests':
      return 'Trop de tentatives. Patientez quelques instants avant de réessayer.';
    case 'auth/network-request-failed':
      return 'Connexion réseau impossible. Vérifiez votre connexion Internet.';
    default:
      return err instanceof Error ? err.message : 'Erreur d’authentification.';
  }
}

export interface SessionSnapshot {
  username: string;
  tvFavorites: string[];
  streamBaseUrl: string | null;
  watchlist: WatchlistItem[];
  history: WatchHistoryItem[];
  historyDocIds: string[];
  watchedEpisodes: WatchedEpisodesMap;
}

export async function ensureUserProfile(
  uid: string,
  username: string,
  initialTvFavorites: string[] = []
): Promise<string> {
  const cleanName = isValidUsername(username) ? normalizeUsername(username) : 'utilisateur';
  const path = `users/${uid}`;
  const userRef = doc(db, 'users', uid);
  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      await setDoc(userRef, {
        ownerId: uid,
        username: cleanName,
        tvFavorites: sanitizeTvFavorites(initialTvFavorites),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return cleanName;
    }
    const existingName = snap.data()?.username;
    return typeof existingName === 'string' ? existingName : cleanName;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function signUpWithUsername(
  username: string,
  password: string,
  seed: {
    watchlist: WatchlistItem[];
    history: WatchHistoryItem[];
    tvFavorites: string[];
    streamBaseUrl?: string;
    watchedEpisodes?: WatchedEpisodesMap;
  }
): Promise<User> {
  const cleanName = normalizeUsername(username);
  if (!isValidUsername(cleanName)) {
    throw new Error('Nom d’utilisateur invalide (2 à 32 caractères : lettres, chiffres, _ . -).');
  }
  if (password.length < 6) {
    throw new Error('Le mot de passe doit contenir au moins 6 caractères.');
  }
  const cred = await createUserWithEmailAndPassword(
    auth,
    usernameToEmail(cleanName),
    password
  );
  await ensureUserProfile(cred.user.uid, cleanName, seed.tvFavorites);

  // Upload any existing local progress into the freshly created cloud session
  const seedWrites: Array<Promise<unknown>> = [];
  if (seed.streamBaseUrl) {
    seedWrites.push(
      saveCloudStreamBaseUrl(cred.user.uid, seed.streamBaseUrl).catch(() => undefined)
    );
  }
  for (const item of seed.watchlist.slice(0, 50)) {
    seedWrites.push(upsertCloudWatchlistItem(cred.user.uid, item).catch(() => undefined));
  }
  for (const entry of seed.history.slice(0, 30)) {
    seedWrites.push(upsertCloudHistoryItem(cred.user.uid, entry, false).catch(() => undefined));
  }
  if (seed.watchedEpisodes) {
    for (const [tvIdStr, eps] of Object.entries(seed.watchedEpisodes).slice(0, 100)) {
      const tvId = Number(tvIdStr);
      if (tvId > 0 && Array.isArray(eps) && eps.length > 0) {
        seedWrites.push(
          saveCloudWatchedEpisodes(cred.user.uid, tvId, eps).catch(() => undefined)
        );
      }
    }
  }
  await Promise.all(seedWrites);

  return cred.user;
}

export async function signInWithUsername(username: string, password: string): Promise<User> {
  const cleanName = normalizeUsername(username);
  if (!isValidUsername(cleanName)) {
    throw new Error('Nom d’utilisateur invalide (2 à 32 caractères : lettres, chiffres, _ . -).');
  }
  const cred = await signInWithEmailAndPassword(auth, usernameToEmail(cleanName), password);
  await ensureUserProfile(cred.user.uid, cleanName, []);
  return cred.user;
}

export async function signOutSession(): Promise<void> {
  await signOut(auth);
}

export async function fetchSessionSnapshot(uid: string): Promise<SessionSnapshot> {
  const userPath = `users/${uid}`;
  const wlPath = `users/${uid}/watchlist`;
  const histPath = `users/${uid}/history`;
  const progressPath = `users/${uid}/progress`;

  let username = emailToUsername(auth.currentUser?.email);
  let tvFavorites: string[] = [];
  let streamBaseUrl: string | null = null;

  try {
    const userSnap = await getDoc(doc(db, 'users', uid));
    if (userSnap.exists()) {
      const data = userSnap.data();
      if (typeof data.username === 'string' && data.username.trim()) {
        username = data.username;
      }
      if (Array.isArray(data.tvFavorites)) {
        tvFavorites = sanitizeTvFavorites(data.tvFavorites.map(String));
      }
      if (typeof data.streamBaseUrl === 'string' && data.streamBaseUrl.trim()) {
        streamBaseUrl = normalizeStreamBaseUrl(data.streamBaseUrl);
      }
    } else {
      await ensureUserProfile(uid, username, []);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, userPath);
  }

  const watchlist: WatchlistItem[] = [];
  try {
    const wlQuery = query(
      collection(db, wlPath),
      where('ownerId', '==', uid),
      limit(200)
    );
    const wlSnap = await getDocs(wlQuery);
    for (const d of wlSnap.docs) {
      const data = d.data();
      if (typeof data.id === 'number' && (data.type === 'movie' || data.type === 'tv')) {
        watchlist.push({
          id: data.id,
          type: data.type,
          title: clampString(data.title, MAX_TITLE_LEN, 'Sans titre'),
          poster_path: data.poster_path ? String(data.poster_path) : null,
          backdrop_path: data.backdrop_path ? String(data.backdrop_path) : null,
          vote_average: typeof data.vote_average === 'number' ? data.vote_average : 0,
          release_year: clampString(data.release_year, MAX_YEAR_LEN, ''),
          addedAt: typeof data.addedAt === 'number' ? data.addedAt : Date.now(),
        });
      }
    }
    watchlist.sort((a, b) => b.addedAt - a.addedAt);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, wlPath);
  }

  const history: WatchHistoryItem[] = [];
  const historyDocIds: string[] = [];
  try {
    const hQuery = query(
      collection(db, histPath),
      where('ownerId', '==', uid),
      limit(60)
    );
    const hSnap = await getDocs(hQuery);
    for (const d of hSnap.docs) {
      const data = d.data();
      if (typeof data.id === 'number' && (data.type === 'movie' || data.type === 'tv')) {
        historyDocIds.push(d.id);
        history.push({
          id: data.id,
          type: data.type,
          title: clampString(data.title, MAX_TITLE_LEN, 'Sans titre'),
          poster_path: data.poster_path ? String(data.poster_path) : null,
          backdrop_path: data.backdrop_path ? String(data.backdrop_path) : null,
          release_year: clampString(data.release_year, MAX_YEAR_LEN, ''),
          season: typeof data.season === 'number' && data.season > 0 ? data.season : undefined,
          episode: typeof data.episode === 'number' && data.episode > 0 ? data.episode : undefined,
          progressMinutes:
            typeof data.progressMinutes === 'number' && data.progressMinutes > 0
              ? data.progressMinutes
              : undefined,
          lang: data.lang === 'vostfr' ? 'vostfr' : 'vf',
          isAnime: Boolean(data.isAnime),
          updatedAt: typeof data.updatedAtMs === 'number' ? data.updatedAtMs : Date.now(),
        });
      }
    }
    history.sort((a, b) => b.updatedAt - a.updatedAt);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, histPath);
  }

  const watchedEpisodes: WatchedEpisodesMap = {};
  try {
    const pQuery = query(
      collection(db, progressPath),
      where('ownerId', '==', uid),
      limit(300)
    );
    const pSnap = await getDocs(pQuery);
    for (const d of pSnap.docs) {
      const data = d.data();
      if (typeof data.tvId === 'number' && data.tvId > 0 && Array.isArray(data.episodes)) {
        const cleaned = data.episodes
          .filter((ep): ep is string => typeof ep === 'string' && ep.length >= 3 && ep.length <= 16)
          .slice(0, 3000);
        if (cleaned.length > 0) {
          watchedEpisodes[data.tvId] = cleaned;
        }
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, progressPath);
  }

  return {
    username,
    tvFavorites,
    streamBaseUrl,
    watchlist,
    history: history.slice(0, 30),
    historyDocIds,
    watchedEpisodes,
  };
}

export async function saveCloudTvFavorites(uid: string, tvFavorites: string[]): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      tvFavorites: sanitizeTvFavorites(tvFavorites),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function saveCloudStreamBaseUrl(uid: string, rawUrl: string): Promise<void> {
  const normalized = normalizeStreamBaseUrl(rawUrl) || '';
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      streamBaseUrl: normalized.slice(0, 300),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function saveCloudWatchedEpisodes(
  uid: string,
  tvId: number,
  episodes: string[]
): Promise<void> {
  const cleanTvId = clampInt(tvId, 1, 999999999, 1);
  const itemId = `tv_${cleanTvId}`;
  const path = `users/${uid}/progress/${itemId}`;
  const ref = doc(db, 'users', uid, 'progress', itemId);
  const cleanEpisodes = Array.from(
    new Set(
      episodes.filter((ep) => typeof ep === 'string' && ep.length >= 3 && ep.length <= 16)
    )
  ).slice(0, 3000);

  try {
    if (cleanEpisodes.length === 0) {
      await deleteDoc(ref);
      return;
    }
    await setDoc(ref, {
      ownerId: uid,
      tvId: cleanTvId,
      episodes: cleanEpisodes,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function upsertCloudWatchlistItem(
  uid: string,
  item: WatchlistItem
): Promise<void> {
  const itemId = mediaDocId(item.type, item.id);
  const path = `users/${uid}/watchlist/${itemId}`;
  const payload = {
    ownerId: uid,
    id: clampInt(item.id, 1, 999999999, 1),
    type: item.type,
    title: clampString(item.title, MAX_TITLE_LEN, 'Sans titre') || 'Sans titre',
    poster_path: clampString(item.poster_path, MAX_PATH_LEN, ''),
    backdrop_path: clampString(item.backdrop_path, MAX_PATH_LEN, ''),
    vote_average:
      typeof item.vote_average === 'number' && Number.isFinite(item.vote_average)
        ? Math.min(10, Math.max(0, item.vote_average))
        : 0,
    release_year: clampString(item.release_year, MAX_YEAR_LEN, ''),
    addedAt: clampInt(item.addedAt, 0, Number.MAX_SAFE_INTEGER, Date.now()),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'users', uid, 'watchlist', itemId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteCloudWatchlistItem(
  uid: string,
  type: MediaType,
  id: number
): Promise<void> {
  const itemId = mediaDocId(type, id);
  const path = `users/${uid}/watchlist/${itemId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'watchlist', itemId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function upsertCloudHistoryItem(
  uid: string,
  entry: WatchHistoryItem,
  knownExists: boolean
): Promise<string> {
  const itemId = mediaDocId(entry.type, entry.id);
  const path = `users/${uid}/history/${itemId}`;
  const ref = doc(db, 'users', uid, 'history', itemId);

  const mutableFields = {
    title: clampString(entry.title, MAX_TITLE_LEN, 'Sans titre') || 'Sans titre',
    poster_path: clampString(entry.poster_path, MAX_PATH_LEN, ''),
    backdrop_path: clampString(entry.backdrop_path, MAX_PATH_LEN, ''),
    release_year: clampString(entry.release_year, MAX_YEAR_LEN, ''),
    season: entry.type === 'tv' ? clampInt(entry.season, 1, MAX_SEASON_OR_EPISODE, 1) : 0,
    episode: entry.type === 'tv' ? clampInt(entry.episode, 1, MAX_SEASON_OR_EPISODE, 1) : 0,
    progressMinutes: clampInt(entry.progressMinutes, 0, MAX_PROGRESS_MINUTES, 0),
    lang: entry.lang === 'vostfr' ? 'vostfr' : 'vf',
    isAnime: Boolean(entry.isAnime),
    updatedAtMs: clampInt(entry.updatedAt, 0, Number.MAX_SAFE_INTEGER, Date.now()),
    updatedAt: serverTimestamp(),
  };

  try {
    if (knownExists) {
      await updateDoc(ref, mutableFields);
    } else {
      const existingSnap = await getDoc(ref);
      if (existingSnap.exists()) {
        await updateDoc(ref, mutableFields);
      } else {
        await setDoc(ref, {
          ownerId: uid,
          id: clampInt(entry.id, 1, 999999999, 1),
          type: entry.type,
          ...mutableFields,
          createdAt: serverTimestamp(),
        });
      }
    }
    return itemId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteCloudHistoryItem(
  uid: string,
  type: MediaType,
  id: number
): Promise<void> {
  const itemId = mediaDocId(type, id);
  const path = `users/${uid}/history/${itemId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'history', itemId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function clearCloudHistory(
  uid: string,
  entries: WatchHistoryItem[]
): Promise<void> {
  if (entries.length === 0) return;
  const path = `users/${uid}/history`;
  try {
    const batch = writeBatch(db);
    for (const entry of entries) {
      const itemId = mediaDocId(entry.type, entry.id);
      batch.delete(doc(db, 'users', uid, 'history', itemId));
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
