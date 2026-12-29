import type { MediaType, TmdbMedia } from '../types';
import { loadBlinkFluxConfig, loadMoviezConfig, loadStreamBaseUrl } from './storage';
import {
  checkBlinkFluxAvailability,
  checkHeiwaStreamAvailability,
  checkHeiwaStreamInfo,
  checkMoviezAvailability,
} from './tmdb';

export interface UpcomingReleaseInfo {
  /** Date ISO YYYY-MM-DD ajustée pour la France (Europe/Paris) */
  iso: string;
  /** Texte compact pour le bandeau diagonal sur l'affiche (ex: 07/02/2027 ou Pas de source) */
  ribbonLabel: string;
  /** Texte complet en français pour info-bulle ou fiche (ex: 7 février 2027) */
  fullLabel: string;
  /** Vrai si la date correspond à une sortie numérique / VOD */
  isDigital: boolean;
  /** Vrai si la date provient de la France ou suit la chronologie France */
  isFranceExact: boolean;
  /** Vrai si calculée selon la chronologie des médias France (+4 mois après cinéma) */
  isEstimated?: boolean;
  /** Vrai si les dates France et numérique sont passées et qu'aucun des 3 lecteurs n'a de flux */
  isUnavailable?: boolean;
}

export interface MovieCamHdEstimate {
  /** 'hd' confirmé sur HeiwaStream, 'mixed' HD+CAM, 'cam' confirmé ou estimé, 'transition' entre date US et FR */
  phase: 'hd' | 'mixed' | 'cam' | 'transition';
  /** Vrai si la qualité vient directement des liens HeiwaStream en temps réel */
  confirmed?: boolean;
  /** Date la plus tôt (généralement US +45j ou numérique US officielle) */
  startIso?: string;
  /** Date la plus tardive (généralement FR +4 mois ou numérique FR officielle) */
  endIso?: string;
  /** Libellé court pour badge sur la fiche (ex: Version CAM, HD disponible) */
  badgeLabel: string;
  /** Libellé complet sur la fiche */
  detailLabel: string;
  /** Info-bulle expliquant la source ou le calcul US/FR */
  tooltip: string;
}

interface TmdbReleaseDateEntry {
  iso_3166_1: string;
  release_dates: Array<{
    type: number;
    release_date: string;
  }>;
}

interface TmdbTvSummaryForDate {
  first_air_date?: string;
  origin_country?: string[];
  networks?: Array<{ id: number; name: string }>;
  next_episode_to_air?: { air_date?: string } | null;
}

const DATE_CACHE_KEY_PREFIX = 'grinchtv_fr_date_v2:';
const AVAIL_CACHE_KEY_PREFIX = 'grinchtv_avail_v2:';
const DATE_CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const AVAIL_TRUE_TTL_MS = 30 * 60 * 1000;
const AVAIL_FALSE_TTL_MS = 90 * 1000; // Re-vérifie rapidement si un flux apparaît avant ou après la date prévue

export const AVAILABILITY_UPDATED_EVENT = 'grinchtv:availability-updated';

const dateMemoryCache = new Map<string, { expiresAt: number; value: UpcomingReleaseInfo | null }>();
const dateInFlight = new Map<string, Promise<UpcomingReleaseInfo | null>>();

const availMemoryCache = new Map<string, { expiresAt: number; available: boolean }>();
const availInFlight = new Map<string, Promise<boolean>>();

const resolvedStatusMap = new Map<string, UpcomingReleaseInfo | null>();

const rawReleaseDatesCache = new Map<string, { expiresAt: number; value: TmdbReleaseDateEntry[] }>();
const rawReleaseDatesInFlight = new Map<string, Promise<TmdbReleaseDateEntry[] | null>>();
const RAW_RD_CACHE_KEY_PREFIX = 'grinchtv_raw_rd_v1:';

const camHdCache = new Map<string, { expiresAt: number; value: MovieCamHdEstimate | null }>();
const camHdInFlight = new Map<string, Promise<MovieCamHdEstimate | null>>();

export function getResolvedUpcomingRelease(
  type: MediaType,
  id: number
): UpcomingReleaseInfo | null | undefined {
  return resolvedStatusMap.get(`${type}:${id}`);
}

// Concurrency limiter so scrolling catalogs never flood TMDB
const MAX_CONCURRENT = 4;
let activeCount = 0;
const queue: Array<() => void> = [];

function scheduleTask<T>(fn: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const run = () => {
      activeCount++;
      fn()
        .then(resolve, reject)
        .finally(() => {
          activeCount--;
          const next = queue.shift();
          if (next) next();
        });
    };
    if (activeCount < MAX_CONCURRENT) {
      run();
    } else {
      queue.push(run);
    }
  });
}

/** Retourne la date d'aujourd'hui en France (Europe/Paris) au format YYYY-MM-DD. */
export function getTodayFranceIso(): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Paris',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // fallback below
  }
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export function addDaysToIso(iso: string, days: number): string {
  const clean = iso.slice(0, 10);
  const m = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return clean;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  d.setUTCDate(d.getUTCDate() + days);
  const y = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${mo}-${day}`;
}

/** Ajoute N mois calendaires à une date ISO en gérant les fins de mois (ex: 31 oct + 4 mois -> 28 fév). */
export function addMonthsToIso(iso: string, months: number): string {
  const clean = iso.slice(0, 10);
  const m = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return clean;
  const year = Number(m[1]);
  const monthIdx = Number(m[2]) - 1;
  const day = Number(m[3]);
  const targetTotalMonths = year * 12 + monthIdx + months;
  const targetYear = Math.floor(targetTotalMonths / 12);
  const targetMonthIdx = ((targetTotalMonths % 12) + 12) % 12;
  const maxDay = new Date(Date.UTC(targetYear, targetMonthIdx + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, maxDay);
  return `${targetYear}-${String(targetMonthIdx + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

export function diffDaysFromTodayFR(iso: string): number {
  const today = getTodayFranceIso();
  const a = Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${today}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((a - b) / 86_400_000);
}

/** Formate YYYY-MM-DD en JJ/MM/AAAA pour le bandeau diagonal. */
export function formatFranceDateCompact(iso: string): string {
  const clean = iso.slice(0, 10);
  const m = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return clean;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

/** Formate YYYY-MM-DD en français court (ex: 4 janv. 2027). */
export function formatFranceDateShort(iso: string): string {
  const clean = iso.slice(0, 10);
  const m = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return clean;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0));
  return new Intl.DateTimeFormat('fr-FR', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Europe/Paris',
  }).format(d);
}

/** Formate YYYY-MM-DD en français complet (ex: 7 février 2027). */
export function formatFranceDateFull(iso: string): string {
  const clean = iso.slice(0, 10);
  const m = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return clean;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0));
  return new Intl.DateTimeFormat('fr-FR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Europe/Paris',
  }).format(d);
}

const AMERICAS_COUNTRIES = new Set(['US', 'CA', 'MX', 'BR', 'AR', 'CO', 'CL', 'PE']);
const EUROPE_OR_SIMULCAST = new Set([
  'FR', 'BE', 'CH', 'LU', 'GB', 'DE', 'ES', 'IT', 'NL', 'SE', 'NO', 'DK', 'FI', 'PT', 'PL', 'IE',
]);
const GLOBAL_SAME_DAY_STREAMERS = /\b(netflix|prime video|amazon|apple tv|disney\+|disney plus)\b/i;

/**
 * Convertit une date de diffusion d'épisode TMDB en date réelle de disponibilité en France.
 * Les diffusions américaines en soirée (HBO, Max, AMC, FX, CBS, NBC, ABC, FOX, Hulu, Peacock, etc.)
 * arrivent dans la nuit / le lendemain matin en France (+1 jour en heure de Paris).
 */
export function getFranceAirDateIso(
  airDate: string | null | undefined,
  originCountry?: string[],
  networks?: Array<{ name: string }>
): string | null {
  if (!airDate) return null;
  const clean = airDate.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return null;

  const countries = (originCountry || []).map((c) => c.toUpperCase());
  const isLocalEu = countries.some((c) => EUROPE_OR_SIMULCAST.has(c));
  const isAmericas = countries.some((c) => AMERICAS_COUNTRIES.has(c));
  const netNames = (networks || []).map((n) => n.name).join(' ');
  const isGlobalSameDay = GLOBAL_SAME_DAY_STREAMERS.test(netNames);
  const isUsEveningNet = /\b(hbo|max|showtime|starz|amc|fx|cbs|nbc|abc|fox|the cw|syfy|usa network|tnt|tbs|hulu|peacock|paramount\+|adult swim|comedy central|cartoon network)\b/i.test(
    netNames
  );

  if (!isLocalEu && (isUsEveningNet || (isAmericas && !isGlobalSameDay))) {
    return addDaysToIso(clean, 1);
  }
  return clean;
}

function readDateCache(key: string): UpcomingReleaseInfo | null | undefined {
  const now = Date.now();
  const mem = dateMemoryCache.get(key);
  if (mem && mem.expiresAt > now) {
    return mem.value;
  }
  try {
    const raw = sessionStorage.getItem(DATE_CACHE_KEY_PREFIX + key);
    if (raw) {
      const parsed = JSON.parse(raw) as { expiresAt: number; value: UpcomingReleaseInfo | null };
      if (parsed.expiresAt > now) {
        dateMemoryCache.set(key, parsed);
        return parsed.value;
      }
      sessionStorage.removeItem(DATE_CACHE_KEY_PREFIX + key);
    }
  } catch {
    // ignore storage errors
  }
  return undefined;
}

function writeDateCache(key: string, value: UpcomingReleaseInfo | null): void {
  const entry = { expiresAt: Date.now() + DATE_CACHE_TTL_MS, value };
  dateMemoryCache.set(key, entry);
  try {
    sessionStorage.setItem(DATE_CACHE_KEY_PREFIX + key, JSON.stringify(entry));
  } catch {
    // ignore quota errors
  }
}

function pickBestMovieReleaseDate(
  results: TmdbReleaseDateEntry[],
  fallbackIso?: string
): UpcomingReleaseInfo | null {
  const todayFR = getTodayFranceIso();

  const findEarliest = (countries: string[], type: number): string | null => {
    const matches: string[] = [];
    for (const c of countries) {
      const row = results.find((r) => r.iso_3166_1 === c);
      if (!row) continue;
      for (const rd of row.release_dates || []) {
        if (rd.type === type && rd.release_date) {
          matches.push(rd.release_date.slice(0, 10));
        }
      }
    }
    if (matches.length === 0) return null;
    matches.sort();
    return matches[0];
  };

  const makeUpcoming = (
    iso: string,
    isDigital: boolean,
    isFranceExact: boolean,
    isEstimated = false
  ): UpcomingReleaseInfo => ({
    iso,
    ribbonLabel: formatFranceDateCompact(iso),
    fullLabel: formatFranceDateFull(iso),
    isDigital,
    isFranceExact,
    isEstimated,
  });

  const makePassed = (
    iso: string,
    isFranceExact: boolean,
    isEstimated = false
  ): UpcomingReleaseInfo => ({
    iso,
    ribbonLabel: 'Pas de source',
    fullLabel: 'Aucune source disponible',
    isDigital: true,
    isFranceExact,
    isEstimated,
    isUnavailable: true,
  });

  const frDigital = findEarliest(['FR'], 4);
  const frPhysical = findEarliest(['FR'], 5);
  const frTheatrical = findEarliest(['FR'], 3) || findEarliest(['FR'], 2);

  // 1) Sortie numérique France officielle (TMDB type 4)
  if (frDigital) {
    return frDigital > todayFR
      ? makeUpcoming(frDigital, true, true, false)
      : makePassed(frDigital, true, false);
  }

  // 2) Sortie physique / VOD EST France officielle (TMDB type 5) si type 4 absent
  if (frPhysical) {
    return frPhysical > todayFR
      ? makeUpcoming(frPhysical, true, true, false)
      : makePassed(frPhysical, true, false);
  }

  // 3) Film sorti (ou prévu) au cinéma en France sans date numérique France encore saisie sur TMDB :
  // En France, la chronologie des médias fixe la sortie VOD/numérique à +4 mois après la sortie salle FR.
  if (frTheatrical) {
    const estFrDigital = addMonthsToIso(frTheatrical, 4);
    return estFrDigital > todayFR
      ? makeUpcoming(estFrDigital, true, true, true)
      : makePassed(estFrDigital, true, true);
  }

  // 4) Si aucune entrée FR sur TMDB, utiliser la sortie numérique internationale (BE/CH/GB/US/CA...)
  const globalDigitalCountries = ['BE', 'CH', 'GB', 'US', 'CA', 'DE', 'ES', 'IT', 'NL'];
  const intlDigital = findEarliest(globalDigitalCountries, 4);
  if (intlDigital) {
    return intlDigital > todayFR
      ? makeUpcoming(intlDigital, true, false, false)
      : makePassed(intlDigital, false, false);
  }

  // 5) Sortie cinéma internationale sans date FR : +4 mois estimés
  const intlTheatrical = findEarliest(['BE', 'CH', 'GB', 'US'], 3);
  if (intlTheatrical) {
    const estDigital = addMonthsToIso(intlTheatrical, 4);
    return estDigital > todayFR
      ? makeUpcoming(estDigital, true, false, true)
      : makePassed(estDigital, false, true);
  }

  // 6) Fallback date principale
  const cleanFallback = fallbackIso ? fallbackIso.slice(0, 10) : '';
  if (cleanFallback && /^\d{4}-\d{2}-\d{2}$/.test(cleanFallback)) {
    if (cleanFallback > todayFR) {
      return makeUpcoming(cleanFallback, true, false, false);
    }
    const estFallback = addMonthsToIso(cleanFallback, 4);
    return estFallback > todayFR
      ? makeUpcoming(estFallback, true, false, true)
      : makePassed(estFallback, false, true);
  }

  return null;
}

async function resolveFranceDigitalDateOnly(
  item: Pick<TmdbMedia, 'id' | 'release_date' | 'first_air_date' | 'origin_country'>,
  type: MediaType
): Promise<UpcomingReleaseInfo | null> {
  const todayFR = getTodayFranceIso();
  const baseDate = (type === 'tv' ? item.first_air_date : item.release_date)?.slice(0, 10) || '';
  const key = `${type}:${item.id}:${todayFR}`;

  const cached = readDateCache(key);
  if (cached !== undefined) {
    return cached;
  }

  // Fast path: very old movies (> 240 days since base release) are clearly past both FR and digital dates
  if (type === 'movie' && baseDate && /^\d{4}-\d{2}-\d{2}$/.test(baseDate)) {
    if (diffDaysFromTodayFR(baseDate) < -240) {
      const passedInfo: UpcomingReleaseInfo = {
        iso: baseDate,
        ribbonLabel: 'Pas de source',
        fullLabel: 'Aucune source disponible',
        isDigital: true,
        isFranceExact: false,
        isUnavailable: true,
      };
      writeDateCache(key, passedInfo);
      return passedInfo;
    }
  }

  // Fast path: TV/anime that aired more than 2 days ago are clearly past their FR air date
  if (type === 'tv') {
    if (!baseDate || !/^\d{4}-\d{2}-\d{2}$/.test(baseDate)) {
      writeDateCache(key, null);
      return null;
    }
    if (diffDaysFromTodayFR(baseDate) < -2) {
      const passedInfo: UpcomingReleaseInfo = {
        iso: baseDate,
        ribbonLabel: 'Pas de source',
        fullLabel: 'Aucune source disponible',
        isDigital: true,
        isFranceExact: true,
        isUnavailable: true,
      };
      writeDateCache(key, passedInfo);
      return passedInfo;
    }
  }

  const existing = dateInFlight.get(key);
  if (existing) return existing;

  const task = scheduleTask(async (): Promise<UpcomingReleaseInfo | null> => {
    try {
      if (type === 'movie') {
        const entries = await fetchMovieReleaseDatesRaw(item.id);
        let info: UpcomingReleaseInfo | null = null;
        if (entries === null) {
          if (baseDate && /^\d{4}-\d{2}-\d{2}$/.test(baseDate)) {
            const est = addMonthsToIso(baseDate, 4);
            info =
              est > todayFR
                ? {
                    iso: est,
                    ribbonLabel: formatFranceDateCompact(est),
                    fullLabel: formatFranceDateFull(est),
                    isDigital: true,
                    isFranceExact: false,
                    isEstimated: true,
                  }
                : {
                    iso: est,
                    ribbonLabel: 'Pas de source',
                    fullLabel: 'Aucune source disponible',
                    isDigital: true,
                    isFranceExact: false,
                    isEstimated: true,
                    isUnavailable: true,
                  };
          }
        } else {
          info = pickBestMovieReleaseDate(entries, baseDate);
        }
        writeDateCache(key, info);
        return info;
      }

      const res = await fetch(`/api/tmdb/tv/${item.id}?language=fr-FR`);
      let info: UpcomingReleaseInfo | null = null;
      if (!res.ok) {
        const frIso = getFranceAirDateIso(baseDate, item.origin_country);
        if (frIso) {
          info =
            frIso > todayFR
              ? {
                  iso: frIso,
                  ribbonLabel: formatFranceDateCompact(frIso),
                  fullLabel: formatFranceDateFull(frIso),
                  isDigital: true,
                  isFranceExact: true,
                }
              : {
                  iso: frIso,
                  ribbonLabel: 'Pas de source',
                  fullLabel: 'Aucune source disponible',
                  isDigital: true,
                  isFranceExact: true,
                  isUnavailable: true,
                };
        }
      } else {
        const tv = (await res.json()) as TmdbTvSummaryForDate;
        const frIso = getFranceAirDateIso(
          tv.first_air_date || baseDate,
          tv.origin_country || item.origin_country,
          tv.networks
        );
        if (frIso) {
          info =
            frIso > todayFR
              ? {
                  iso: frIso,
                  ribbonLabel: formatFranceDateCompact(frIso),
                  fullLabel: formatFranceDateFull(frIso),
                  isDigital: true,
                  isFranceExact: true,
                }
              : {
                  iso: frIso,
                  ribbonLabel: 'Pas de source',
                  fullLabel: 'Aucune source disponible',
                  isDigital: true,
                  isFranceExact: true,
                  isUnavailable: true,
                };
        }
      }
      writeDateCache(key, info);
      return info;
    } catch {
      return null;
    }
  }).finally(() => {
    dateInFlight.delete(key);
  });

  dateInFlight.set(key, task);
  return task;
}

function readAvailCache(key: string): boolean | undefined {
  const now = Date.now();
  const mem = availMemoryCache.get(key);
  if (mem && mem.expiresAt > now) {
    return mem.available;
  }
  try {
    const raw = sessionStorage.getItem(AVAIL_CACHE_KEY_PREFIX + key);
    if (raw) {
      const parsed = JSON.parse(raw) as { expiresAt: number; available: boolean };
      if (parsed.expiresAt > now) {
        availMemoryCache.set(key, parsed);
        return parsed.available;
      }
      sessionStorage.removeItem(AVAIL_CACHE_KEY_PREFIX + key);
    }
  } catch {
    // ignore storage errors
  }
  return undefined;
}

function writeAvailCache(key: string, available: boolean): void {
  const entry = {
    expiresAt: Date.now() + (available ? AVAIL_TRUE_TTL_MS : AVAIL_FALSE_TTL_MS),
    available,
  };
  availMemoryCache.set(key, entry);
  try {
    sessionStorage.setItem(AVAIL_CACHE_KEY_PREFIX + key, JSON.stringify(entry));
  } catch {
    // ignore quota errors
  }
}

async function checkAnySourceAvailable(
  type: MediaType,
  tmdbId: number,
  forceRefresh = false
): Promise<boolean> {
  const key = `${type}:${tmdbId}`;
  if (!forceRefresh) {
    const cached = readAvailCache(key);
    if (cached !== undefined) {
      return cached;
    }
  } else {
    availMemoryCache.delete(key);
    try {
      sessionStorage.removeItem(AVAIL_CACHE_KEY_PREFIX + key);
    } catch {
      // ignore storage errors
    }
  }

  const existing = availInFlight.get(key);
  if (existing) return existing;

  const task = scheduleTask(async () => {
    try {
      const [hasHeiwa, hasBlinkFlux, hasMoviez] = await Promise.all([
        checkHeiwaStreamAvailability({
          tmdbId,
          type,
          baseUrl: loadStreamBaseUrl(),
          forceRefresh,
        }),
        checkBlinkFluxAvailability({
          tmdbId,
          type,
          season: type === 'tv' ? 1 : undefined,
          episode: type === 'tv' ? 1 : undefined,
          config: loadBlinkFluxConfig(),
        }),
        checkMoviezAvailability({
          tmdbId,
          type,
          season: type === 'tv' ? 1 : undefined,
          episode: type === 'tv' ? 1 : undefined,
          config: loadMoviezConfig(),
          forceRefresh,
        }),
      ]);
      const available = hasHeiwa || hasBlinkFlux || hasMoviez;
      writeAvailCache(key, available);
      if (available && typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent(AVAILABILITY_UPDATED_EVENT, { detail: { type, id: tmdbId, available: true } })
        );
      }
      return available;
    } catch {
      return false;
    }
  }).finally(() => {
    availInFlight.delete(key);
  });

  availInFlight.set(key, task);
  return task;
}

/**
 * Détermine si une carte film/série/animé doit afficher un bandeau diagonal :
 * - Dès qu'un flux est disponible sur HeiwaStream, BlinkFlux ou Moviez, aucun bandeau n'est affiché.
 * - Si la date de sortie France / numérique est encore à venir et qu'aucune source n'est disponible -> date JJ/MM/AAAA.
 * - Si les dates de sortie France ET numérique sont passées et qu'aucun des 3 lecteurs n'a de source -> "Pas de source".
 */
export async function resolveUpcomingFranceRelease(
  item: Pick<TmdbMedia, 'id' | 'release_date' | 'first_air_date' | 'origin_country'>,
  type: MediaType,
  options?: { forceRefreshAvailability?: boolean }
): Promise<UpcomingReleaseInfo | null> {
  const statusKey = `${type}:${item.id}`;
  const info = await resolveFranceDigitalDateOnly(item, type);
  if (!info) {
    resolvedStatusMap.set(statusKey, null);
    return null;
  }

  const hasSource = await checkAnySourceAvailable(
    type,
    item.id,
    Boolean(options?.forceRefreshAvailability)
  );
  const finalInfo = hasSource ? null : info;
  resolvedStatusMap.set(statusKey, finalInfo);
  return finalInfo;
}

export interface EpisodeSourceStatus {
  hasBlinkFlux: boolean;
  hasMoviez: boolean;
}

export async function checkEpisodeSourcesAvailability(params: {
  tmdbId: number;
  season: number;
  episodes: number[];
  signal?: AbortSignal;
}): Promise<{
  hasHeiwaSeries: boolean;
  byEpisode: Record<number, EpisodeSourceStatus>;
}> {
  const hasHeiwaSeries = await checkHeiwaStreamAvailability({
    tmdbId: params.tmdbId,
    type: 'tv',
    baseUrl: loadStreamBaseUrl(),
    signal: params.signal,
  });

  const bfConfig = loadBlinkFluxConfig();
  const mzConfig = loadMoviezConfig();
  const byEpisode: Record<number, EpisodeSourceStatus> = {};

  await Promise.all(
    params.episodes.slice(0, 40).map((epNum) =>
      scheduleTask(async () => {
        if (params.signal?.aborted) return;
        const [hasBlinkFlux, hasMoviez] = await Promise.all([
          checkBlinkFluxAvailability({
            tmdbId: params.tmdbId,
            type: 'tv',
            season: params.season,
            episode: epNum,
            config: bfConfig,
            signal: params.signal,
          }),
          checkMoviezAvailability({
            tmdbId: params.tmdbId,
            type: 'tv',
            season: params.season,
            episode: epNum,
            config: mzConfig,
            signal: params.signal,
          }),
        ]);
        byEpisode[epNum] = { hasBlinkFlux, hasMoviez };
      })
    )
  );

  return { hasHeiwaSeries, byEpisode };
}

async function fetchMovieReleaseDatesRaw(tmdbId: number): Promise<TmdbReleaseDateEntry[] | null> {
  const key = String(tmdbId);
  const now = Date.now();
  const mem = rawReleaseDatesCache.get(key);
  if (mem && mem.expiresAt > now) return mem.value;

  try {
    const raw = sessionStorage.getItem(RAW_RD_CACHE_KEY_PREFIX + key);
    if (raw) {
      const parsed = JSON.parse(raw) as { expiresAt: number; value: TmdbReleaseDateEntry[] };
      if (parsed.expiresAt > now && Array.isArray(parsed.value)) {
        rawReleaseDatesCache.set(key, parsed);
        return parsed.value;
      }
      sessionStorage.removeItem(RAW_RD_CACHE_KEY_PREFIX + key);
    }
  } catch {
    // ignore storage errors
  }

  const existing = rawReleaseDatesInFlight.get(key);
  if (existing) return existing;

  const p = (async (): Promise<TmdbReleaseDateEntry[] | null> => {
    try {
      const res = await fetch(`/api/tmdb/movie/${tmdbId}/release_dates?language=fr-FR`);
      if (!res.ok) return null;
      const json = (await res.json()) as { results?: TmdbReleaseDateEntry[] };
      const value = Array.isArray(json.results) ? json.results : [];
      const entry = { expiresAt: Date.now() + DATE_CACHE_TTL_MS, value };
      rawReleaseDatesCache.set(key, entry);
      try {
        sessionStorage.setItem(RAW_RD_CACHE_KEY_PREFIX + key, JSON.stringify(entry));
      } catch {
        // ignore quota errors
      }
      return value;
    } catch {
      return null;
    } finally {
      rawReleaseDatesInFlight.delete(key);
    }
  })();

  rawReleaseDatesInFlight.set(key, p);
  return p;
}

export function computeMovieCamHdEstimate(
  results: TmdbReleaseDateEntry[],
  fallbackIso?: string,
  todayIso?: string
): MovieCamHdEstimate | null {
  const todayFR = todayIso || getTodayFranceIso();

  const findEarliest = (countries: string[], types: number[]): string | null => {
    const matches: string[] = [];
    for (const c of countries) {
      const row = results.find((r) => r.iso_3166_1 === c);
      if (!row) continue;
      for (const rd of row.release_dates || []) {
        if (types.includes(rd.type) && rd.release_date) {
          const d = rd.release_date.slice(0, 10);
          if (/^\d{4}-\d{2}-\d{2}$/.test(d)) matches.push(d);
        }
      }
    }
    if (matches.length === 0) return null;
    matches.sort();
    return matches[0];
  };

  const usTheatrical = findEarliest(['US'], [3, 2]);
  const usDigital = findEarliest(['US'], [4, 5]);
  const frTheatrical = findEarliest(['FR'], [3, 2]);
  const frDigital = findEarliest(['FR'], [4, 5]);
  const cleanFallback =
    fallbackIso && /^\d{4}-\d{2}-\d{2}$/.test(fallbackIso.slice(0, 10))
      ? fallbackIso.slice(0, 10)
      : null;

  // Détermine si le film est déjà sorti en salle (ou sorti tout court via fallback)
  const earliestTheatrical = [frTheatrical, usTheatrical]
    .filter((d): d is string => Boolean(d))
    .sort()[0] || cleanFallback;

  if (!earliestTheatrical || earliestTheatrical > todayFR) {
    return null;
  }

  // Estimation US : date numérique US officielle sinon cinéma US + 45 jours
  const usEstimateIso = usDigital || (usTheatrical ? addDaysToIso(usTheatrical, 45) : null);
  // Estimation FR : date numérique FR officielle sinon cinéma FR + 4 mois
  const frEstimateIso = frDigital || (frTheatrical ? addMonthsToIso(frTheatrical, 4) : null);

  let startIso: string | null = null;
  let endIso: string | null = null;
  if (usEstimateIso && frEstimateIso) {
    startIso = usEstimateIso <= frEstimateIso ? usEstimateIso : frEstimateIso;
    endIso = usEstimateIso <= frEstimateIso ? frEstimateIso : usEstimateIso;
  } else if (usEstimateIso || frEstimateIso) {
    startIso = usEstimateIso || frEstimateIso;
    endIso = startIso;
  } else if (cleanFallback) {
    // Fallback sans dates US/FR détaillées : fenêtre +45j à +4 mois
    startIso = addDaysToIso(cleanFallback, 45);
    endIso = addMonthsToIso(cleanFallback, 4);
  }

  if (!startIso || !endIso) return null;

  // Une fois la borne haute passée, on considère que la version HD est normalement sortie
  if (todayFR >= endIso) {
    return null;
  }

  const parts: string[] = [];
  if (usDigital) {
    parts.push(`Numérique US : ${formatFranceDateFull(usDigital)}`);
  } else if (usTheatrical) {
    parts.push(`Cinéma US : ${formatFranceDateFull(usTheatrical)} (+45 j)`);
  }
  if (frDigital) {
    parts.push(`Numérique FR : ${formatFranceDateFull(frDigital)}`);
  } else if (frTheatrical) {
    parts.push(`Cinéma FR : ${formatFranceDateFull(frTheatrical)} (+4 mois)`);
  }
  const tooltip = parts.length > 0 ? parts.join(' · ') : 'Estimation basée sur la date de sortie cinéma';

  if (todayFR < startIso) {
    const detailLabel =
      startIso === endIso
        ? `HD estimée vers le ${formatFranceDateFull(startIso)}`
        : `HD estimée entre le ${formatFranceDateFull(startIso)} et le ${formatFranceDateFull(endIso)}`;
    return {
      phase: 'cam',
      startIso,
      endIso,
      badgeLabel: 'Version CAM',
      detailLabel,
      tooltip,
    };
  }

  return {
    phase: 'transition',
    startIso,
    endIso,
    badgeLabel: 'HD possible (VO)',
    detailLabel: `VF HD attendue vers le ${formatFranceDateFull(endIso)}`,
    tooltip,
  };
}

export async function resolveMovieCamHdEstimate(
  item: Pick<TmdbMedia, 'id' | 'release_date'>,
  options?: { forceRefresh?: boolean }
): Promise<MovieCamHdEstimate | null> {
  const todayFR = getTodayFranceIso();
  const baseDate = item.release_date?.slice(0, 10) || '';
  const forceRefresh = Boolean(options?.forceRefresh);

  // Sur les cartes du catalogue, on cible les films de -240 j à +60 j autour de leur sortie.
  // Sur la fiche détaillée (forceRefresh: true), on vérifie TOUJOURS HeiwaStream sans filtre de date.
  if (!forceRefresh && baseDate && /^\d{4}-\d{2}-\d{2}$/.test(baseDate)) {
    const delta = diffDaysFromTodayFR(baseDate);
    if (delta < -240 || delta > 60) {
      return null;
    }
  }

  const key = `${item.id}:${todayFR}`;
  const now = Date.now();
  if (!forceRefresh) {
    const mem = camHdCache.get(key);
    if (mem && mem.expiresAt > now) {
      return mem.value;
    }
    const existing = camHdInFlight.get(key);
    if (existing) return existing;
  } else {
    camHdCache.delete(key);
  }

  const task = scheduleTask(async (): Promise<MovieCamHdEstimate | null> => {
    const [entries, heiwaInfo] = await Promise.all([
      fetchMovieReleaseDatesRaw(item.id),
      checkHeiwaStreamInfo({
        tmdbId: item.id,
        type: 'movie',
        baseUrl: loadStreamBaseUrl(),
        forceRefresh,
      }),
    ]);

    const dateEstimate = computeMovieCamHdEstimate(entries || [], baseDate, todayFR);
    let finalEstimate: MovieCamHdEstimate | null = dateEstimate;

    if (heiwaInfo.available && heiwaInfo.qualityStatus === 'hd') {
      const langsText = heiwaInfo.hdLanguages?.length
        ? heiwaInfo.hdLanguages.join(', ')
        : '';
      // Sur la fiche d'un vieux film (> 240 j), inutile d'afficher le bandeau HD s'il n'est plus en fenêtre cinéma
      const isRecentOrWindow =
        Boolean(dateEstimate) ||
        !baseDate ||
        !/^\d{4}-\d{2}-\d{2}$/.test(baseDate) ||
        diffDaysFromTodayFR(baseDate) >= -240;
      finalEstimate = isRecentOrWindow
        ? {
            phase: 'hd',
            confirmed: true,
            badgeLabel: 'HD disponible',
            detailLabel: langsText
              ? `HeiwaStream · ${langsText}`
              : 'Version HD confirmée sur HeiwaStream',
            tooltip: dateEstimate
              ? `Version HD déjà disponible sur HeiwaStream (en avance sur l'estimation : ${dateEstimate.tooltip})`
              : 'Version HD confirmée en temps réel sur HeiwaStream',
          }
        : null;
    } else if (heiwaInfo.available && heiwaInfo.qualityStatus === 'mixed') {
      const hdText = heiwaInfo.hdLanguages?.length ? heiwaInfo.hdLanguages.join(', ') : '';
      const camText = heiwaInfo.camLanguages?.length ? heiwaInfo.camLanguages.join(', ') : '';
      const parts: string[] = [];
      if (hdText) parts.push(`HD : ${hdText}`);
      if (camText) parts.push(`CAM : ${camText}`);
      if (dateEstimate?.endIso) {
        parts.push(`HD complète vers le ${formatFranceDateFull(dateEstimate.endIso)}`);
      }
      finalEstimate = {
        phase: 'mixed',
        confirmed: true,
        startIso: dateEstimate?.startIso,
        endIso: dateEstimate?.endIso,
        badgeLabel: 'HD partielle',
        detailLabel: parts.join(' · ') || 'Certaines versions encore en CAM sur HeiwaStream',
        tooltip: dateEstimate
          ? `Qualité mixte détectée sur HeiwaStream · ${dateEstimate.tooltip}`
          : 'Qualité mixte détectée en temps réel sur HeiwaStream',
      };
    } else if (heiwaInfo.available && heiwaInfo.qualityStatus === 'cam') {
      const camText = heiwaInfo.camLanguages?.length ? ` (${heiwaInfo.camLanguages.join(', ')})` : '';
      const isTransition = dateEstimate?.phase === 'transition';
      finalEstimate = {
        phase: 'cam',
        confirmed: true,
        startIso: dateEstimate?.startIso,
        endIso: dateEstimate?.endIso,
        badgeLabel: 'Version CAM',
        detailLabel: dateEstimate
          ? isTransition
            ? `Toujours CAM${camText} · ${dateEstimate.detailLabel}`
            : dateEstimate.detailLabel
          : `Confirmé CAM sur HeiwaStream${camText}`,
        tooltip: dateEstimate
          ? `Confirmé CAM sur HeiwaStream${camText} · ${dateEstimate.tooltip}`
          : `Confirmé CAM en temps réel sur HeiwaStream${camText}`,
      };
    }

    // Cache court pour détecter rapidement le passage CAM -> HD ou l'ajout d'un lien sur HeiwaStream
    const ttlMs =
      heiwaInfo.available && heiwaInfo.qualityStatus === 'hd'
        ? 15 * 60 * 1000
        : heiwaInfo.available
          ? 5 * 60 * 1000
          : 90 * 1000;
    camHdCache.set(key, { expiresAt: Date.now() + ttlMs, value: finalEstimate });
    return finalEstimate;
  }).finally(() => {
    camHdInFlight.delete(key);
  });

  camHdInFlight.set(key, task);
  return task;
}

export function shouldCheckUpcomingRelease(
  _item: Pick<TmdbMedia, 'release_date' | 'first_air_date'>,
  _type: MediaType
): boolean {
  return true;
}
