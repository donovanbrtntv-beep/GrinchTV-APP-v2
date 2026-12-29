import type {
  EpisodeDurationsMap,
  EpisodeProgressMap,
  SavedIptvSource,
  WatchedEpisodesMap,
  WatchHistoryItem,
  WatchlistItem,
} from '../types';

const WATCHLIST_KEY = 'grinchtv_watchlist_v1';
const HISTORY_KEY = 'grinchtv_history_v1';
const TV_FAVORITES_KEY = 'grinchtv_tv_favorites_v1';
const IPTV_SOURCE_KEY = 'grinchtv_iptv_source_v2';
const STREAM_BASE_URL_KEY = 'grinchtv_stream_base_url_v1';
const BLINKFLUX_CONFIG_KEY = 'grinchtv_blinkflux_config_v1';
const WATCHED_EPISODES_KEY = 'grinchtv_watched_episodes_v1';
const EPISODE_PROGRESS_KEY = 'grinchtv_episode_progress_v1';
const EPISODE_DURATIONS_KEY = 'grinchtv_episode_durations_v1';

export const DEFAULT_STREAM_BASE_URL = 'https://heiwastream.fr';
export const DEFAULT_BLINKFLUX_BASE_URL = 'https://blinkflux.lol/api/v1/index.php';
export const DEFAULT_BLINKFLUX_API_KEY =
  'ff_5ae9661d6220e612a00645cb2889d6da5231504cbb68cc32214030b1a783e8e3';
export const DEFAULT_MOVIEZ_BASE_URL = 'https://api.moviez.ac';

export interface BlinkFluxConfig {
  baseUrl: string;
  apiKey: string;
}

export interface MoviezConfig {
  baseUrl: string;
}

export function loadMoviezConfig(): MoviezConfig {
  try {
    const raw = localStorage.getItem('grinchtv_moviez_config_v1');
    if (!raw) return { baseUrl: DEFAULT_MOVIEZ_BASE_URL };
    const parsed = JSON.parse(raw) as Partial<MoviezConfig>;
    const baseUrl =
      (parsed.baseUrl ? normalizeStreamBaseUrl(parsed.baseUrl) : null) ||
      DEFAULT_MOVIEZ_BASE_URL;
    return { baseUrl };
  } catch {
    return { baseUrl: DEFAULT_MOVIEZ_BASE_URL };
  }
}

export function saveMoviezConfig(config: MoviezConfig): MoviezConfig | null {
  const normalizedUrl = normalizeStreamBaseUrl(config.baseUrl);
  if (!normalizedUrl) return null;
  const saved: MoviezConfig = { baseUrl: normalizedUrl };
  try {
    localStorage.setItem('grinchtv_moviez_config_v1', JSON.stringify(saved));
  } catch {
    // ignore
  }
  return saved;
}

export function resetMoviezConfig(): MoviezConfig {
  try {
    localStorage.removeItem('grinchtv_moviez_config_v1');
  } catch {
    // ignore
  }
  return { baseUrl: DEFAULT_MOVIEZ_BASE_URL };
}

export function normalizeStreamBaseUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    return `${parsed.origin}${cleanPath}`;
  } catch {
    return null;
  }
}

export function loadStreamBaseUrl(): string {
  try {
    const raw = localStorage.getItem(STREAM_BASE_URL_KEY);
    if (!raw) return DEFAULT_STREAM_BASE_URL;
    return normalizeStreamBaseUrl(raw) || DEFAULT_STREAM_BASE_URL;
  } catch {
    return DEFAULT_STREAM_BASE_URL;
  }
}

export function saveStreamBaseUrl(url: string): string | null {
  const normalized = normalizeStreamBaseUrl(url);
  if (!normalized) return null;
  try {
    localStorage.setItem(STREAM_BASE_URL_KEY, normalized);
  } catch {
    // ignore storage quota errors
  }
  return normalized;
}

export function resetStreamBaseUrl(): string {
  try {
    localStorage.removeItem(STREAM_BASE_URL_KEY);
  } catch {
    // ignore storage errors
  }
  return DEFAULT_STREAM_BASE_URL;
}

export function loadBlinkFluxConfig(): BlinkFluxConfig {
  try {
    const raw = localStorage.getItem(BLINKFLUX_CONFIG_KEY);
    if (!raw) {
      return { baseUrl: DEFAULT_BLINKFLUX_BASE_URL, apiKey: DEFAULT_BLINKFLUX_API_KEY };
    }
    const parsed = JSON.parse(raw) as Partial<BlinkFluxConfig>;
    const baseUrl =
      (parsed.baseUrl ? normalizeStreamBaseUrl(parsed.baseUrl) : null) ||
      DEFAULT_BLINKFLUX_BASE_URL;
    const apiKey =
      typeof parsed.apiKey === 'string' && parsed.apiKey.trim()
        ? parsed.apiKey.trim()
        : DEFAULT_BLINKFLUX_API_KEY;
    return { baseUrl, apiKey };
  } catch {
    return { baseUrl: DEFAULT_BLINKFLUX_BASE_URL, apiKey: DEFAULT_BLINKFLUX_API_KEY };
  }
}

export function saveBlinkFluxConfig(config: BlinkFluxConfig): BlinkFluxConfig | null {
  const normalizedUrl = normalizeStreamBaseUrl(config.baseUrl);
  const cleanKey = config.apiKey.trim();
  if (!normalizedUrl || !cleanKey) return null;
  const saved: BlinkFluxConfig = { baseUrl: normalizedUrl, apiKey: cleanKey };
  try {
    localStorage.setItem(BLINKFLUX_CONFIG_KEY, JSON.stringify(saved));
  } catch {
    // ignore storage quota errors
  }
  return saved;
}

export function resetBlinkFluxConfig(): BlinkFluxConfig {
  try {
    localStorage.removeItem(BLINKFLUX_CONFIG_KEY);
  } catch {
    // ignore storage errors
  }
  return { baseUrl: DEFAULT_BLINKFLUX_BASE_URL, apiKey: DEFAULT_BLINKFLUX_API_KEY };
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

export function loadWatchlist(): WatchlistItem[] {
  return readJson<WatchlistItem[]>(WATCHLIST_KEY, []);
}

export function saveWatchlist(items: WatchlistItem[]): void {
  writeJson(WATCHLIST_KEY, items);
}

export function loadHistory(): WatchHistoryItem[] {
  return readJson<WatchHistoryItem[]>(HISTORY_KEY, []);
}

export function saveHistory(items: WatchHistoryItem[]): void {
  writeJson(HISTORY_KEY, items.slice(0, 30));
}

export function loadTvFavorites(): string[] {
  return readJson<string[]>(TV_FAVORITES_KEY, []);
}

export function saveTvFavorites(ids: string[]): void {
  writeJson(TV_FAVORITES_KEY, ids);
}

export function loadIptvSource(): SavedIptvSource | null {
  return readJson<SavedIptvSource | null>(IPTV_SOURCE_KEY, null);
}

export function saveIptvSource(source: SavedIptvSource): void {
  writeJson(IPTV_SOURCE_KEY, source);
}

export function makeEpisodeKey(season: number, episode: number): string {
  return `${Math.max(1, Math.trunc(season))}x${Math.max(1, Math.trunc(episode))}`;
}

export function loadWatchedEpisodes(): WatchedEpisodesMap {
  return readJson<WatchedEpisodesMap>(WATCHED_EPISODES_KEY, {});
}

export function saveWatchedEpisodes(map: WatchedEpisodesMap): void {
  writeJson(WATCHED_EPISODES_KEY, map);
}

export function loadEpisodeProgress(): EpisodeProgressMap {
  return readJson<EpisodeProgressMap>(EPISODE_PROGRESS_KEY, {});
}

export function saveEpisodeProgress(map: EpisodeProgressMap): void {
  writeJson(EPISODE_PROGRESS_KEY, map);
}

export function loadEpisodeDurations(): EpisodeDurationsMap {
  return readJson<EpisodeDurationsMap>(EPISODE_DURATIONS_KEY, {});
}

export function saveEpisodeDurations(map: EpisodeDurationsMap): void {
  writeJson(EPISODE_DURATIONS_KEY, map);
}
