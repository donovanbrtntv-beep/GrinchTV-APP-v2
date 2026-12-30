import type {
  AudioLang,
  MediaType,
  TmdbEpisode,
  TmdbGenre,
  TmdbMedia,
  TmdbMediaDetails,
  TmdbPersonDetails,
  TmdbVideo,
} from '../types';
import {
  DEFAULT_BLINKFLUX_API_KEY,
  DEFAULT_BLINKFLUX_BASE_URL,
  DEFAULT_MOVIEZ_BASE_URL,
  type BlinkFluxConfig,
  type MoviezConfig,
} from './storage';

const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p';
export const HEIWASTREAM_HOME_URL = 'https://heiwastream.fr';
export const GRINCH_LOGO_URL = '/grinch-logo.png';
export const HERO_FALLBACK_IMAGE = '/src/assets/images/hero_cinema_fallback_1798296264778.jpg';

export function getPosterUrl(path: string | null | undefined, size: 'w342' | 'w500' | 'w780' = 'w500'): string | null {
  if (!path) return null;
  return `${TMDB_IMAGE_BASE}/${size}${path}`;
}

export function getBackdropUrl(path: string | null | undefined, size: 'w780' | 'w1280' | 'original' = 'w1280'): string | null {
  if (!path) return null;
  return `${TMDB_IMAGE_BASE}/${size}${path}`;
}

export function getProfileUrl(path: string | null | undefined, size: 'w185' | 'h632' = 'w185'): string | null {
  if (!path) return null;
  return `${TMDB_IMAGE_BASE}/${size}${path}`;
}

export function getWatchedSummary(watchedKeys?: string[]): {
  count: number;
  lastSeason: number;
  lastEpisode: number;
  nextLabel: string;
} | null {
  if (!watchedKeys || watchedKeys.length === 0) return null;
  let maxSeason = 0;
  let maxEpisode = 0;
  for (const key of watchedKeys) {
    const m = key.match(/^s(\d+)e(\d+)$/i);
    if (!m) continue;
    const s = Number(m[1]);
    const e = Number(m[2]);
    if (s > maxSeason || (s === maxSeason && e > maxEpisode)) {
      maxSeason = s;
      maxEpisode = e;
    }
  }
  if (maxSeason === 0) return null;
  return {
    count: watchedKeys.length,
    lastSeason: maxSeason,
    lastEpisode: maxEpisode,
    nextLabel: `S${maxSeason} E${maxEpisode + 1}`,
  };
}

export function getMediaTitle(item: Pick<TmdbMedia, 'title' | 'name' | 'original_title' | 'original_name'>): string {
  return item.title || item.name || item.original_title || item.original_name || 'Sans titre';
}

export function getMediaYear(item: Pick<TmdbMedia, 'release_date' | 'first_air_date'>): string {
  const date = item.release_date || item.first_air_date || '';
  return date.length >= 4 ? date.slice(0, 4) : '';
}

export function getMediaType(item: TmdbMedia, fallback: MediaType = 'movie'): MediaType {
  if (item.media_type === 'tv' || item.media_type === 'movie') {
    return item.media_type;
  }
  if (item.first_air_date && !item.release_date) return 'tv';
  if (item.name && !item.title) return 'tv';
  return fallback;
}

export function isLikelyAnime(
  item: Pick<TmdbMedia, 'genre_ids' | 'original_language' | 'origin_country' | 'media_type' | 'first_air_date' | 'name'> & {
    genres?: TmdbGenre[];
  }
): boolean {
  const isTv =
    item.media_type === 'tv' ||
    Boolean(item.first_air_date) ||
    Boolean(item.name);
  if (!isTv) return false;
  const hasAnimationGenre =
    Boolean(item.genre_ids?.includes(16)) ||
    Boolean(item.genres?.some((g) => g.id === 16));
  if (!hasAnimationGenre) return false;
  if (item.original_language === 'ja') return true;
  if (item.origin_country?.includes('JP')) return true;
  return false;
}

export function buildHeiwaStreamUrl(params: {
  tmdbId: number;
  type: MediaType;
  isAnime?: boolean;
  baseUrl?: string;
}): string {
  const base = (params.baseUrl || HEIWASTREAM_HOME_URL).replace(/\/+$/, '');
  if (params.type === 'movie') {
    return `${base}/watch/movie/${params.tmdbId}`;
  }
  if (params.isAnime) {
    return `${base}/anime/${params.tmdbId}`;
  }
  return `${base}/serie/${params.tmdbId}`;
}

export function buildHeiwaStreamEmbedUrl(params: {
  tmdbId: number;
  type: MediaType;
  season?: number;
  episode?: number;
  baseUrl?: string;
}): string {
  const base = (params.baseUrl || HEIWASTREAM_HOME_URL).replace(/\/+$/, '');
  if (params.type === 'movie') {
    return `${base}/embed/movie/${params.tmdbId}`;
  }
  const s = String(Math.max(1, params.season || 1)).padStart(2, '0');
  const e = String(Math.max(1, params.episode || 1)).padStart(2, '0');
  return `${base}/embed/tv/${params.tmdbId}/${s}/${e}`;
}

export function buildBlinkFluxEmbedUrl(params: {
  tmdbId: number;
  type: MediaType;
  season?: number;
  episode?: number;
  config?: BlinkFluxConfig;
}): string {
  const base = (params.config?.baseUrl || DEFAULT_BLINKFLUX_BASE_URL).replace(/\/+$/, '');
  const apiKey = params.config?.apiKey || DEFAULT_BLINKFLUX_API_KEY;
  if (params.type === 'movie') {
    const route = `movies/${params.tmdbId}/player`;
    const qs = new URLSearchParams({ route, api_key: apiKey });
    return `${base}?${qs.toString()}`;
  }
  const season = Math.max(1, params.season || 1);
  const episode = Math.max(1, params.episode || 1);
  const route = `series/${params.tmdbId}/player`;
  const qs = new URLSearchParams({
    route,
    api_key: apiKey,
    season: String(season),
    episode: String(episode),
  });
  return `${base}?${qs.toString()}`;
}

export function buildBlinkFluxCleanProxyUrl(params: {
  tmdbId: number;
  type: MediaType;
  season?: number;
  episode?: number;
  config?: BlinkFluxConfig;
}): string {
  const base = (params.config?.baseUrl || DEFAULT_BLINKFLUX_BASE_URL).replace(/\/+$/, '');
  const apiKey = params.config?.apiKey || DEFAULT_BLINKFLUX_API_KEY;
  const qs = new URLSearchParams({
    base,
    route: params.type === 'movie' ? `movies/${params.tmdbId}/player` : `series/${params.tmdbId}/player`,
    api_key: apiKey,
  });
  if (params.type === 'tv') {
    qs.set('season', String(Math.max(1, params.season || 1)));
    qs.set('episode', String(Math.max(1, params.episode || 1)));
  }
  return `/api/blinkflux/player?${qs.toString()}`;
}

export function buildMoviezEmbedUrl(params: {
  tmdbId: number;
  type: MediaType;
  season?: number;
  episode?: number;
  config?: MoviezConfig;
}): string {
  const base = (params.config?.baseUrl || DEFAULT_MOVIEZ_BASE_URL).replace(/\/+$/, '');
  if (params.type === 'movie') {
    return `${base}/${params.tmdbId}?lang=vf&color=22c55e&hide=speed,settings`;
  }
  const s = Math.max(1, params.season || 1);
  const e = Math.max(1, params.episode || 1);
  return `${base}/serie/${params.tmdbId}/${s}/${e}?next=1&lang=vf&color=22c55e&hide=speed,settings`;
}

export function buildMoviezCleanProxyUrl(params: {
  tmdbId: number;
  type: MediaType;
  season?: number;
  episode?: number;
  config?: MoviezConfig;
}): string {
  const base = (params.config?.baseUrl || DEFAULT_MOVIEZ_BASE_URL).replace(/\/+$/, '');
  const qs = new URLSearchParams({
    type: params.type,
    id: String(params.tmdbId),
  });
  if (base !== DEFAULT_MOVIEZ_BASE_URL) {
    qs.set('base', base);
  }
  if (params.type === 'tv') {
    qs.set('season', String(Math.max(1, params.season || 1)));
    qs.set('episode', String(Math.max(1, params.episode || 1)));
  }
  return `/api/moviez/player?${qs.toString()}`;
}

export function buildNyxoraEmbedUrl(params: {
  tmdbId: number;
  type: MediaType;
  season?: number;
  episode?: number;
}): string {
  if (params.type === 'movie') {
    return `https://api.nyxora.tv/movie/${params.tmdbId}`;
  }
  const s = Math.max(1, params.season || 1);
  const e = Math.max(1, params.episode || 1);
  return `https://api.nyxora.tv/tv/${params.tmdbId}/${s}/${e}`;
}

export function buildNyxoraCleanProxyUrl(params: {
  tmdbId: number;
  type: MediaType;
  season?: number;
  episode?: number;
}): string {
  return buildNyxoraEmbedUrl(params);
}

export async function checkNyxoraAvailability(params: {
  tmdbId: number;
  type: MediaType;
  season?: number;
  episode?: number;
  signal?: AbortSignal;
}): Promise<boolean> {
  return true;
}

export async function checkBlinkFluxAvailability(params: {
  tmdbId: number;
  type: MediaType;
  season?: number;
  episode?: number;
  config?: BlinkFluxConfig;
  signal?: AbortSignal;
}): Promise<boolean> {
  try {
    const base = (params.config?.baseUrl || DEFAULT_BLINKFLUX_BASE_URL).replace(/\/+$/, '');
    const apiKey = params.config?.apiKey || DEFAULT_BLINKFLUX_API_KEY;
    const route =
      params.type === 'movie'
        ? `movies/${params.tmdbId}`
        : `series/${params.tmdbId}/${Math.max(1, params.season || 1)}/${Math.max(1, params.episode || 1)}`;
    const qs = new URLSearchParams({ route, api_key: apiKey });
    const res = await fetch(`${base}?${qs.toString()}`, {
      signal: params.signal,
      cache: 'no-store',
    });
    if (!res.ok) return false;
    const json = (await res.json()) as { success?: boolean };
    return Boolean(json && json.success);
  } catch {
    return false;
  }
}

export interface HeiwaAvailabilityInfo {
  available: boolean;
  hauteQualite?: boolean;
  qualityStatus?: 'hd' | 'cam' | 'mixed' | 'unknown';
  hdLanguages?: string[];
  camLanguages?: string[];
}

export async function checkHeiwaStreamInfo(params: {
  tmdbId: number;
  type: MediaType;
  baseUrl?: string;
  forceRefresh?: boolean;
  signal?: AbortSignal;
}): Promise<HeiwaAvailabilityInfo> {
  try {
    const qs = new URLSearchParams({
      type: params.type,
      id: String(params.tmdbId),
      ...(params.baseUrl ? { base: params.baseUrl } : {}),
      ...(params.forceRefresh ? { refresh: '1' } : {}),
    });
    const res = await fetch(`/api/heiwa/availability?${qs.toString()}`, {
      signal: params.signal,
      cache: 'no-store',
    });
    if (!res.ok) return { available: false };
    const json = (await res.json()) as Partial<HeiwaAvailabilityInfo>;
    return {
      available: Boolean(json && json.available === true),
      hauteQualite: typeof json?.hauteQualite === 'boolean' ? json.hauteQualite : undefined,
      qualityStatus: json?.qualityStatus,
      hdLanguages: Array.isArray(json?.hdLanguages) ? json.hdLanguages : undefined,
      camLanguages: Array.isArray(json?.camLanguages) ? json.camLanguages : undefined,
    };
  } catch {
    return { available: false };
  }
}

export async function checkHeiwaStreamAvailability(params: {
  tmdbId: number;
  type: MediaType;
  baseUrl?: string;
  forceRefresh?: boolean;
  signal?: AbortSignal;
}): Promise<boolean> {
  const info = await checkHeiwaStreamInfo(params);
  return info.available;
}

export async function checkMoviezAvailability(params: {
  tmdbId: number;
  type: MediaType;
  season?: number;
  episode?: number;
  config?: MoviezConfig;
  forceRefresh?: boolean;
  signal?: AbortSignal;
}): Promise<boolean> {
  try {
    const base = (params.config?.baseUrl || DEFAULT_MOVIEZ_BASE_URL).replace(/\/+$/, '');
    const qs = new URLSearchParams({
      type: params.type,
      id: String(params.tmdbId),
      ...(base !== DEFAULT_MOVIEZ_BASE_URL ? { base } : {}),
      ...(params.type === 'tv'
        ? {
            season: String(Math.max(1, params.season || 1)),
            episode: String(Math.max(1, params.episode || 1)),
          }
        : {}),
      ...(params.forceRefresh ? { refresh: '1' } : {}),
    });
    const res = await fetch(`/api/moviez/availability?${qs.toString()}`, {
      signal: params.signal,
      cache: 'no-store',
    });
    if (!res.ok) return false;
    const json = (await res.json()) as { available?: boolean };
    return Boolean(json && json.available === true);
  } catch {
    return false;
  }
}

export function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

const TMDB_CLIENT_CACHE_TTL_MS = 5 * 60 * 1000;
const tmdbMemoryCache = new Map<string, { expiresAt: number; data: unknown }>();
const tmdbInFlight = new Map<string, Promise<unknown>>();

async function tmdbFetch<T>(endpoint: string, params: Record<string, string | number> = {}): Promise<T> {
  const qs = new URLSearchParams();
  qs.set('language', 'fr-FR');
  for (const [k, v] of Object.entries(params)) {
    qs.set(k, String(v));
  }
  const url = `/api/tmdb/${endpoint.replace(/^\/+/, '')}?${qs.toString()}`;
  const now = Date.now();

  const memHit = tmdbMemoryCache.get(url);
  if (memHit && memHit.expiresAt > now) {
    return memHit.data as T;
  }

  try {
    const raw = sessionStorage.getItem(`grinchtv_tmdb:${url}`);
    if (raw) {
      const parsed = JSON.parse(raw) as { expiresAt: number; data: T };
      if (parsed.expiresAt > now) {
        tmdbMemoryCache.set(url, parsed);
        return parsed.data;
      }
      sessionStorage.removeItem(`grinchtv_tmdb:${url}`);
    }
  } catch {
    // ignore sessionStorage errors
  }

  const existing = tmdbInFlight.get(url);
  if (existing) {
    return existing as Promise<T>;
  }

  const promise = (async () => {
    const res = await fetch(url);
    if (!res.ok) {
      let message = `Erreur TMDB (${res.status})`;
      try {
        const data = await res.json();
        if (data?.error) message = String(data.error);
        else if (data?.status_message) message = String(data.status_message);
      } catch {
        // ignore json parse error
      }
      throw new Error(message);
    }
    const data = (await res.json()) as T;
    const entry = { expiresAt: Date.now() + TMDB_CLIENT_CACHE_TTL_MS, data };
    tmdbMemoryCache.set(url, entry);
    try {
      sessionStorage.setItem(`grinchtv_tmdb:${url}`, JSON.stringify(entry));
    } catch {
      // ignore quota errors
    }
    return data;
  })().finally(() => {
    tmdbInFlight.delete(url);
  });

  tmdbInFlight.set(url, promise);
  return promise;
}

interface TmdbListResponse<T> {
  page: number;
  results: T[];
  total_pages: number;
  total_results: number;
}

export async function fetchTrending(page = 1): Promise<TmdbMedia[]> {
  const data = await tmdbFetch<TmdbListResponse<TmdbMedia>>('trending/all/week', { page });
  return data.results.filter((item) => item.media_type === 'movie' || item.media_type === 'tv');
}

export async function fetchMoviesCategory(category: 'popular' | 'top_rated' | 'now_playing' | 'upcoming', page = 1): Promise<TmdbListResponse<TmdbMedia>> {
  const data = await tmdbFetch<TmdbListResponse<TmdbMedia>>(`movie/${category}`, { page, region: 'FR' });
  return {
    ...data,
    results: data.results.map((item) => ({ ...item, media_type: 'movie' as const })),
  };
}

export async function fetchSeriesCategory(category: 'popular' | 'top_rated' | 'on_the_air', page = 1): Promise<TmdbListResponse<TmdbMedia>> {
  const data = await tmdbFetch<TmdbListResponse<TmdbMedia>>(`tv/${category}`, { page });
  return {
    ...data,
    results: data.results.map((item) => ({ ...item, media_type: 'tv' as const })),
  };
}

export async function fetchGenres(type: MediaType): Promise<TmdbGenre[]> {
  const data = await tmdbFetch<{ genres: TmdbGenre[] }>(`genre/${type}/list`);
  return data.genres;
}

function getTodayIsoDate(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export const STREAMING_PROVIDERS: Array<{ id: number; name: string; color: string }> = [
  { id: 8, name: 'Netflix', color: '#e50914' },
  { id: 119, name: 'Prime Video', color: '#00a8e1' },
  { id: 337, name: 'Disney+', color: '#1a66ff' },
  { id: 381, name: 'Canal+', color: '#f3f5f1' },
  { id: 1899, name: 'Max', color: '#4d7cff' },
  { id: 350, name: 'Apple TV+', color: '#d7dfd6' },
  { id: 531, name: 'Paramount+', color: '#2b82ff' },
  { id: 283, name: 'Crunchyroll', color: '#f47521' },
];

export async function discoverMedia(params: {
  type: MediaType;
  page?: number;
  genreId?: number | null;
  providerId?: number | null;
  animeOnly?: boolean;
  sortBy?: string;
}): Promise<TmdbListResponse<TmdbMedia>> {
  const isRecent =
    params.sortBy === 'recent' ||
    params.sortBy === 'recent_popular' ||
    params.sortBy === 'primary_release_date.desc' ||
    params.sortBy === 'first_air_date.desc';
  const isRecentPopular = params.sortBy === 'recent_popular';
  const dateSort = params.type === 'tv' ? 'first_air_date.desc' : 'primary_release_date.desc';
  const today = isRecent ? getTodayIsoDate() : '';

  const query: Record<string, string | number> = {
    page: params.page || 1,
    sort_by: isRecent ? dateSort : params.sortBy || 'popularity.desc',
    include_adult: 'false',
  };

  if (isRecent) {
    if (params.type === 'movie') {
      query['primary_release_date.lte'] = today;
    } else {
      query['first_air_date.lte'] = today;
    }
  }

  if (isRecentPopular) {
    query['vote_count.gte'] = params.type === 'movie' ? 50 : params.animeOnly ? 20 : 30;
  } else if (params.sortBy === 'vote_average.desc') {
    query['vote_count.gte'] = params.type === 'movie' ? 250 : params.animeOnly ? 80 : 120;
  }

  if (params.animeOnly) {
    const genreList = new Set<string>(['16']);
    if (params.genreId && params.genreId !== 16) {
      genreList.add(String(params.genreId));
    }
    query.with_genres = Array.from(genreList).join(',');
    query.with_original_language = 'ja';
  } else if (params.genreId) {
    query.with_genres = params.genreId;
  }

  if (params.providerId) {
    query.watch_region = 'FR';
    query.with_watch_providers = params.providerId;
  }

  const data = await tmdbFetch<TmdbListResponse<TmdbMedia>>(`discover/${params.type}`, query);
  const mapped = data.results
    .filter((item) => {
      if (!isRecent) return true;
      const d = params.type === 'tv' ? item.first_air_date : item.release_date;
      return Boolean(d && d <= today);
    })
    .map((item) => ({ ...item, media_type: params.type }));

  return {
    ...data,
    results: mapped,
  };
}

export async function searchMulti(query: string, page = 1): Promise<TmdbMedia[]> {
  if (!query.trim()) return [];
  const data = await tmdbFetch<TmdbListResponse<TmdbMedia>>('search/multi', {
    query: query.trim(),
    page,
    include_adult: 'false',
  });
  return data.results.filter((item) => item.media_type === 'movie' || item.media_type === 'tv');
}

export async function fetchMediaDetails(type: MediaType, id: number): Promise<TmdbMediaDetails> {
  const data = await tmdbFetch<TmdbMediaDetails>(`${type}/${id}`, {
    append_to_response: 'credits,recommendations,similar',
  });
  return {
    ...data,
    media_type: type,
    recommendations: data.recommendations
      ? {
          results: data.recommendations.results.map((item) => ({ ...item, media_type: type })),
        }
      : undefined,
    similar: data.similar
      ? {
          results: data.similar.results.map((item) => ({ ...item, media_type: type })),
        }
      : undefined,
  };
}

export async function fetchCollection(collectionId: number): Promise<{
  id: number;
  name: string;
  parts: TmdbMedia[];
}> {
  const data = await tmdbFetch<{
    id: number;
    name: string;
    parts?: TmdbMedia[];
  }>(`collection/${collectionId}`);
  const today = getTodayIsoDate();
  const parts = (data.parts || [])
    .filter((p) => Boolean(p.release_date && p.release_date <= today))
    .sort((a, b) => (a.release_date || '').localeCompare(b.release_date || ''))
    .map((p) => ({ ...p, media_type: 'movie' as const }));
  return { id: data.id, name: data.name, parts };
}

function extractFranchiseBase(title: string): string {
  return title
    .replace(/\s*[:\-–—]\s.*$/, '')
    .replace(
      /\s+\b(shippuden|shippūden|next generations|z|gt|super|daima|ka[ïi]|final season|re|brotherhood|0|ii|iii|iv|2|3|4)\b.*$/i,
      ''
    )
    .trim();
}

export async function fetchTvFranchise(details: TmdbMediaDetails): Promise<TmdbMedia[]> {
  const rawTitle = details.name || details.original_name || '';
  const base = extractFranchiseBase(rawTitle);
  const normBase = base.toLowerCase();
  if (normBase.length < 6) return [];

  const today = getTodayIsoDate();
  const byId = new Map<number, TmdbMedia>();
  if (details.first_air_date && details.first_air_date <= today) {
    byId.set(details.id, { ...details, media_type: 'tv' });
  }

  const matchesTitle = (candidate: TmdbMedia) => {
    const names = [candidate.name, candidate.original_name]
      .filter(Boolean)
      .map((s) => String(s).toLowerCase());
    return names.some(
      (xn) =>
        xn === normBase ||
        xn.startsWith(`${normBase} `) ||
        xn.startsWith(`${normBase}:`) ||
        xn.startsWith(`${normBase} -`) ||
        new RegExp(`\\b${normBase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(xn)
    );
  };

  for (const rec of details.recommendations?.results || []) {
    if (
      rec.first_air_date &&
      rec.first_air_date <= today &&
      rec.vote_count >= 100 &&
      (!details.original_language || rec.original_language === details.original_language) &&
      matchesTitle(rec)
    ) {
      byId.set(rec.id, { ...rec, media_type: 'tv' });
    }
  }

  try {
    const searchData = await tmdbFetch<TmdbListResponse<TmdbMedia>>('search/tv', {
      query: base,
      include_adult: 'false',
    });
    for (const item of searchData.results || []) {
      const xn = (item.name || item.original_name || '').toLowerCase();
      const starts =
        xn === normBase ||
        xn.startsWith(`${normBase} `) ||
        xn.startsWith(`${normBase}:`) ||
        xn.startsWith(`${normBase} -`);
      if (
        starts &&
        item.first_air_date &&
        item.first_air_date <= today &&
        item.vote_count >= 100 &&
        (!details.original_language || item.original_language === details.original_language)
      ) {
        byId.set(item.id, { ...item, media_type: 'tv' });
      }
    }
  } catch {
    // keep recommendation matches if search fails
  }

  const list = Array.from(byId.values()).sort((a, b) =>
    (a.first_air_date || '').localeCompare(b.first_air_date || '')
  );
  return list.length >= 2 ? list : [];
}

export async function fetchSeasonEpisodes(tvId: number, seasonNumber: number): Promise<TmdbEpisode[]> {
  const data = await tmdbFetch<{ episodes: TmdbEpisode[] }>(`tv/${tvId}/season/${seasonNumber}`);
  return data.episodes || [];
}

function pickBestTrailer(videos: TmdbVideo[]): TmdbVideo | null {
  const yt = videos.filter((v) => v.site === 'YouTube' && Boolean(v.key));
  if (yt.length === 0) return null;
  const scored = [...yt].sort((a, b) => {
    const score = (v: TmdbVideo) =>
      (v.type === 'Trailer' ? 10 : v.type === 'Teaser' ? 5 : 0) + (v.official ? 2 : 0);
    return score(b) - score(a);
  });
  return scored[0] || null;
}

export async function fetchMediaTrailer(
  type: MediaType,
  id: number
): Promise<{ video: TmdbVideo; isFrench: boolean } | null> {
  try {
    const fr = await tmdbFetch<{ results: TmdbVideo[] }>(`${type}/${id}/videos`, {
      language: 'fr-FR',
    });
    const bestFr = pickBestTrailer(fr.results || []);
    if (bestFr) {
      return { video: bestFr, isFrench: true };
    }
  } catch {
    // fallback to EN
  }
  try {
    const en = await tmdbFetch<{ results: TmdbVideo[] }>(`${type}/${id}/videos`, {
      language: 'en-US',
    });
    const bestEn = pickBestTrailer(en.results || []);
    if (bestEn) {
      return { video: bestEn, isFrench: false };
    }
  } catch {
    // no trailer available
  }
  return null;
}

export async function fetchPersonFilmography(personId: number): Promise<TmdbPersonDetails> {
  const raw = await tmdbFetch<{
    id: number;
    name: string;
    biography: string;
    birthday: string | null;
    place_of_birth: string | null;
    known_for_department: string;
    profile_path: string | null;
    combined_credits?: {
      cast?: TmdbMedia[];
      crew?: TmdbMedia[];
    };
  }>(`person/${personId}`, { append_to_response: 'combined_credits' });

  const byKey = new Map<string, TmdbMedia>();
  const all = [
    ...(raw.combined_credits?.cast || []),
    ...(raw.combined_credits?.crew || []),
  ];
  for (const item of all) {
    if (item.media_type !== 'movie' && item.media_type !== 'tv') continue;
    const key = `${item.media_type}-${item.id}`;
    if (!byKey.has(key)) {
      byKey.set(key, item);
    }
  }

  const credits = Array.from(byKey.values())
    .sort((a, b) => (b.popularity || 0) - (a.popularity || 0))
    .slice(0, 48);

  return {
    id: raw.id,
    name: raw.name,
    biography: raw.biography || '',
    birthday: raw.birthday || null,
    place_of_birth: raw.place_of_birth || null,
    known_for_department: raw.known_for_department || '',
    profile_path: raw.profile_path || null,
    credits,
  };
}
