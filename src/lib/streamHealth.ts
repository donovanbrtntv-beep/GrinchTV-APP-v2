const STORAGE_KEY = 'grinchtv_stream_health_v2';
const HARD_DEMOTE_TTL_MS = 3 * 60 * 60 * 1000; // 3h pour 404/410 confirmé
const BLOCKED_DEMOTE_TTL_MS = 2 * 60 * 60 * 1000; // 2h après 2 erreurs consécutives (401/403/5xx/fatal)
const TIMEOUT_DEMOTE_TTL_MS = 60 * 60 * 1000; // 1h après 3 timeouts consécutifs
const MAX_ENTRIES = 600;

export type StreamFailureKind = 'http_hard' | 'http_blocked' | 'timeout' | 'fatal';
export type StreamHealthStatus = 'ok' | 'demoted' | 'unknown';

interface StreamHealthEntry {
  status: 'ok' | 'demoted' | 'suspect';
  demotedUntil?: number;
  failureStrikes?: number;
  timeoutStrikes?: number;
  lastOkAt?: number;
  updatedAt: number;
}

type StreamHealthMap = Record<string, StreamHealthEntry>;

let cachedMap: StreamHealthMap | null = null;

function loadMap(): StreamHealthMap {
  if (cachedMap) return cachedMap;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      cachedMap = {};
      return cachedMap;
    }
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object') {
      cachedMap = parsed as StreamHealthMap;
      return cachedMap;
    }
  } catch {
    // ignore corrupted storage
  }
  cachedMap = {};
  return cachedMap;
}

function saveMap(map: StreamHealthMap): void {
  const keys = Object.keys(map);
  if (keys.length > MAX_ENTRIES) {
    const sorted = keys.sort((a, b) => (map[a]?.updatedAt || 0) - (map[b]?.updatedAt || 0));
    const excess = keys.length - MAX_ENTRIES;
    for (let i = 0; i < excess; i++) {
      delete map[sorted[i]];
    }
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

export function getStreamHealthStatus(url: string, now = Date.now()): StreamHealthStatus {
  if (!url) return 'unknown';
  const map = loadMap();
  const entry = map[url];
  if (!entry) return 'unknown';
  if (entry.status === 'demoted') {
    if (entry.demotedUntil && entry.demotedUntil > now) {
      return 'demoted';
    }
    delete map[url];
    saveMap(map);
    return 'unknown';
  }
  if (entry.status === 'ok') {
    return 'ok';
  }
  return 'unknown';
}

/**
 * Marque un flux comme sain dès qu'il démarre la lecture :
 * remet à zéro tous les compteurs d'échec et le remonte automatiquement dans la liste.
 * Retourne true si son statut visible a changé.
 */
export function recordStreamHealthy(url: string): boolean {
  if (!url) return false;
  const now = Date.now();
  const map = loadMap();
  const prevStatus = map[url]?.status;
  map[url] = {
    status: 'ok',
    failureStrikes: 0,
    timeoutStrikes: 0,
    lastOkAt: now,
    updatedAt: now,
  };
  saveMap(map);
  return prevStatus !== 'ok';
}

/**
 * Enregistre un échec sur un flux sans pénaliser les flux lents ou un souci passager :
 * - 'http_hard' (404/410) : déplacé en bas (3h).
 * - 'http_blocked' (401/403/5xx) ou 'fatal' : tolère un 1er échec, déplacé en bas au 2e consécutif (2h).
 * - 'timeout' : tolère 2 chargements lents, déplacé en bas seulement au 3e consécutif (1h).
 * Retourne true si le flux vient de passer en 'demoted'.
 */
export function recordStreamFailure(url: string, kind: StreamFailureKind): boolean {
  if (!url) return false;
  const now = Date.now();
  const map = loadMap();
  const existing = map[url];
  const wasDemoted =
    existing?.status === 'demoted' && Boolean(existing.demotedUntil && existing.demotedUntil > now);

  if (kind === 'http_hard') {
    map[url] = {
      status: 'demoted',
      demotedUntil: now + HARD_DEMOTE_TTL_MS,
      failureStrikes: (existing?.failureStrikes || 0) + 1,
      timeoutStrikes: 0,
      updatedAt: now,
    };
    saveMap(map);
    return !wasDemoted;
  }

  if (kind === 'timeout') {
    const nextStrikes = (existing?.timeoutStrikes || 0) + 1;
    if (nextStrikes >= 3) {
      map[url] = {
        status: 'demoted',
        demotedUntil: now + TIMEOUT_DEMOTE_TTL_MS,
        failureStrikes: existing?.failureStrikes || 0,
        timeoutStrikes: nextStrikes,
        updatedAt: now,
      };
      saveMap(map);
      return !wasDemoted;
    }
    map[url] = {
      status: existing?.status === 'ok' ? 'ok' : 'suspect',
      failureStrikes: existing?.failureStrikes || 0,
      timeoutStrikes: nextStrikes,
      lastOkAt: existing?.lastOkAt,
      updatedAt: now,
    };
    saveMap(map);
    return false;
  }

  // 'http_blocked' (401/403/5xx) or 'fatal': require 2 consecutive failures
  const nextFailures = (existing?.failureStrikes || 0) + 1;
  if (nextFailures >= 2) {
    map[url] = {
      status: 'demoted',
      demotedUntil: now + BLOCKED_DEMOTE_TTL_MS,
      failureStrikes: nextFailures,
      timeoutStrikes: existing?.timeoutStrikes || 0,
      updatedAt: now,
    };
    saveMap(map);
    return !wasDemoted;
  }

  map[url] = {
    status: existing?.status === 'ok' ? 'ok' : 'suspect',
    failureStrikes: nextFailures,
    timeoutStrikes: existing?.timeoutStrikes || 0,
    lastOkAt: existing?.lastOkAt,
    updatedAt: now,
  };
  saveMap(map);
  return false;
}

/**
 * Trie les flux de manière stable :
 * - Garde l'ordre exact de priorité (Flux 1 adaptatif, iptv-org -> chaines-tv-france -> Vavoo)
 *   pour tous les flux sains ou non testés.
 * - Déplace uniquement les flux morts/bloqués en bas, sans jamais en supprimer aucun.
 */
export function sortStreamsByHealth<T extends { url: string }>(streams: T[]): T[] {
  if (streams.length <= 1) return streams;
  const now = Date.now();
  const active: T[] = [];
  const demoted: T[] = [];

  for (const s of streams) {
    if (getStreamHealthStatus(s.url, now) === 'demoted') {
      demoted.push(s);
    } else {
      active.push(s);
    }
  }

  if (demoted.length === 0) return streams;
  return [...active, ...demoted];
}

export function clearChannelStreamHealth(urls: string[]): void {
  if (urls.length === 0) return;
  const map = loadMap();
  let changed = false;
  for (const url of urls) {
    if (url in map) {
      delete map[url];
      changed = true;
    }
  }
  if (changed) saveMap(map);
}

export function clearStreamHealth(): void {
  cachedMap = {};
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}
