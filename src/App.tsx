import { Loader2, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CatalogView } from './components/CatalogView';
import { ChristmasDecor } from './components/ChristmasDecor';
import { CinemaPlayer } from './components/CinemaPlayer';
import { GrinchLogo } from './components/GrinchLogo';
import { Header } from './components/Header';
import { HeroCarousel } from './components/HeroCarousel';
import { IntroSplash } from './components/IntroSplash';
import { LiveTvView } from './components/LiveTvView';
import { MediaCard } from './components/MediaCard';
import { MediaDetailModal } from './components/MediaDetailModal';
import { MediaRow } from './components/MediaRow';
import { MiniTvPlayer } from './components/MiniTvPlayer';
import { RequestMediaModal, type RequestModalTarget } from './components/RequestMediaModal';
import { SearchOverlay } from './components/SearchOverlay';
import { getResolvedUpcomingRelease } from './lib/releaseDates';
import { SessionModal } from './components/SessionModal';
import { SettingsModal } from './components/SettingsModal';
import { UpdateBanner } from './components/UpdateBanner';
import {
  clearCloudHistory,
  deleteCloudHistoryItem,
  deleteCloudWatchlistItem,
  fetchSessionSnapshot,
  mediaDocId,
  saveCloudStreamBaseUrl,
  saveCloudTvFavorites,
  saveCloudWatchedEpisodes,
  subscribeSessionAuth,
  upsertCloudHistoryItem,
  upsertCloudWatchlistItem,
} from './lib/firebase';
import {
  DEFAULT_CHAINES_TV_FRANCE_URL,
  DEFAULT_CHAINES_TV_MONDE_FR_URL,
  DEFAULT_IPTV_ORG_STREAMS_FR_URL,
  DEFAULT_IPTV_ORG_URL,
  DEFAULT_M3U_URL,
  EpgGuideMap,
  fetchEpgGuide,
  fetchOptionalText,
  fetchTextViaProxy,
  mergePrimaryStreamsIntoChannels,
  parseM3uPlaylist,
  parseRawM3uEntries,
} from './lib/iptv';
import {
  type BlinkFluxConfig,
  type MoviezConfig,
  loadBlinkFluxConfig,
  loadMoviezConfig,
  loadEpisodeDurations,
  loadEpisodeProgress,
  loadHistory,
  loadStreamBaseUrl,
  loadTvFavorites,
  loadWatchedEpisodes,
  loadWatchlist,
  makeEpisodeKey,
  saveEpisodeDurations,
  saveEpisodeProgress,
  saveHistory,
  saveStreamBaseUrl,
  saveTvFavorites,
  saveWatchedEpisodes,
  saveWatchlist,
} from './lib/storage';
import {
  fetchMoviesCategory,
  fetchSeriesCategory,
  fetchTrending,
  getMediaTitle,
  getMediaType,
  getMediaYear,
  isLikelyAnime,
} from './lib/tmdb';
import type {
  AppTab,
  EpisodeDurationsMap,
  EpisodeProgressMap,
  IptvChannel,
  MediaType,
  PlaybackTarget,
  SessionState,
  TmdbMedia,
  WatchedEpisodesMap,
  WatchHistoryItem,
  WatchlistItem,
} from './types';

function formatHistorySubtitle(entry: WatchHistoryItem): string {
  const minPart =
    typeof entry.progressMinutes === 'number' && entry.progressMinutes > 0
      ? ` · ${entry.progressMinutes} min`
      : '';
  const langPart = ` · ${entry.lang.toUpperCase()}`;
  if (entry.type === 'tv') {
    return `S${entry.season || 1} E${entry.episode || 1}${minPart}${langPart}`;
  }
  return `Film${minPart}${langPart}`;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('home');
  const [searchOpen, setSearchOpen] = useState(false);
  const [detailTarget, setDetailTarget] = useState<{ type: MediaType; id: number } | null>(null);
  const [requestTarget, setRequestTarget] = useState<RequestModalTarget | null>(null);
  const [playbackTarget, setPlaybackTarget] = useState<PlaybackTarget | null>(null);

  const openMediaWithCheck = useCallback((type: MediaType, id: number) => {
    const resolved = getResolvedUpcomingRelease(type, id);
    if (resolved?.isUnavailable) {
      setRequestTarget({
        kind: 'media',
        type,
        id,
        releaseDateFr: resolved.iso,
      });
      return;
    }
    setDetailTarget({ type, id });
  }, []);

  // Home TMDB catalog state
  const [trending, setTrending] = useState<TmdbMedia[]>([]);
  const [popularMovies, setPopularMovies] = useState<TmdbMedia[]>([]);
  const [popularSeries, setPopularSeries] = useState<TmdbMedia[]>([]);
  const [topRatedMovies, setTopRatedMovies] = useState<TmdbMedia[]>([]);
  const [nowPlayingMovies, setNowPlayingMovies] = useState<TmdbMedia[]>([]);
  const [topRatedSeries, setTopRatedSeries] = useState<TmdbMedia[]>([]);
  const [homeLoading, setHomeLoading] = useState(true);
  const [homeError, setHomeError] = useState<string | null>(null);

  // Local persistence state
  const [watchlist, setWatchlist] = useState<WatchlistItem[]>(() => loadWatchlist());
  const [history, setHistory] = useState<WatchHistoryItem[]>(() => loadHistory());
  const [tvFavorites, setTvFavorites] = useState<string[]>(() => loadTvFavorites());
  const [watchedEpisodes, setWatchedEpisodes] = useState<WatchedEpisodesMap>(() =>
    loadWatchedEpisodes()
  );
  const [episodeProgress, setEpisodeProgress] = useState<EpisodeProgressMap>(() =>
    loadEpisodeProgress()
  );
  const [episodeDurations, setEpisodeDurations] = useState<EpisodeDurationsMap>(() =>
    loadEpisodeDurations()
  );

  // Cloud session state (Firebase Auth + Firestore)
  const [session, setSession] = useState<SessionState | null>(null);
  const [sessionModalOpen, setSessionModalOpen] = useState(false);
  const [sessionSyncing, setSessionSyncing] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [streamBaseUrl, setStreamBaseUrl] = useState<string>(() => loadStreamBaseUrl());
  const [blinkFluxConfig, setBlinkFluxConfig] = useState<BlinkFluxConfig>(() =>
    loadBlinkFluxConfig()
  );
  const [moviezConfig, setMoviezConfig] = useState<MoviezConfig>(() => loadMoviezConfig());
  const knownHistoryIdsRef = useRef<Set<string>>(new Set());
  const sessionUidRef = useRef<string | null>(null);
  const watchlistRef = useRef<WatchlistItem[]>(watchlist);
  const historyRef = useRef<WatchHistoryItem[]>(history);
  const watchedEpisodesRef = useRef<WatchedEpisodesMap>(watchedEpisodes);
  const episodeProgressRef = useRef<EpisodeProgressMap>(episodeProgress);
  const episodeDurationsRef = useRef<EpisodeDurationsMap>(episodeDurations);
  const detailTargetRef = useRef<{ type: MediaType; id: number } | null>(detailTarget);
  const returnDetailTargetRef = useRef<{ type: MediaType; id: number } | null>(null);

  useEffect(() => {
    detailTargetRef.current = detailTarget;
  }, [detailTarget]);

  useEffect(() => {
    watchlistRef.current = watchlist;
  }, [watchlist]);

  useEffect(() => {
    historyRef.current = history;
  }, [history]);

  useEffect(() => {
    watchedEpisodesRef.current = watchedEpisodes;
  }, [watchedEpisodes]);

  useEffect(() => {
    episodeProgressRef.current = episodeProgress;
  }, [episodeProgress]);

  useEffect(() => {
    episodeDurationsRef.current = episodeDurations;
  }, [episodeDurations]);

  // Netflix-style cinematic intro animation (startup + before player / live TV channel)
  const [introState, setIntroState] = useState<{
    runId: number | null;
    durationMs: number;
    playSound: boolean;
  }>({ runId: 1, durationMs: 1950, playSound: true });
  const introCounterRef = useRef(1);
  const pendingIntroActionRef = useRef<(() => void) | null>(null);

  const runIntroThen = useCallback((action: () => void, durationMs = 1600) => {
    pendingIntroActionRef.current = action;
    introCounterRef.current += 1;
    setIntroState({
      runId: introCounterRef.current,
      durationMs,
      playSound: true,
    });
  }, []);

  const handleIntroComplete = useCallback(() => {
    const action = pendingIntroActionRef.current;
    pendingIntroActionRef.current = null;
    setIntroState((prev) => ({ ...prev, runId: null }));
    if (action) {
      action();
    }
  }, []);

  // IPTV state (integrated playlist only)
  const [channels, setChannels] = useState<IptvChannel[]>([]);
  const [activeChannel, setActiveChannel] = useState<IptvChannel | null>(null);
  const [tvFullscreenTrigger, setTvFullscreenTrigger] = useState(0);
  const [isTvPlayerOpen, setIsTvPlayerOpen] = useState(false);
  const [miniPlayer, setMiniPlayer] = useState<{
    channel: IptvChannel;
    streamIndex: number;
    useProxy: boolean;
  } | null>(null);
  const [loadingPlaylist, setLoadingPlaylist] = useState(false);
  const [playlistError, setPlaylistError] = useState<string | null>(null);
  const [epgGuide, setEpgGuide] = useState<EpgGuideMap | null>(null);
  const [loadingEpg, setLoadingEpg] = useState(false);

  // Load home catalog from TMDB proxy
  useEffect(() => {
    let cancelled = false;
    setHomeLoading(true);
    setHomeError(null);

    Promise.all([
      fetchTrending(1),
      fetchMoviesCategory('popular', 1),
      fetchSeriesCategory('popular', 1),
      fetchMoviesCategory('top_rated', 1),
      fetchMoviesCategory('now_playing', 1),
      fetchSeriesCategory('top_rated', 1),
    ])
      .then(([trend, popM, popS, topM, nowM, topS]) => {
        if (cancelled) return;
        setTrending(trend);
        setPopularMovies(popM.results);
        setPopularSeries(popS.results);
        setTopRatedMovies(topM.results);
        setNowPlayingMovies(nowM.results);
        setTopRatedSeries(topS.results);
      })
      .catch((err) => {
        if (!cancelled) {
          setHomeError(
            err instanceof Error
              ? err.message
              : 'Impossible de charger le catalogue TMDB.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setHomeLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Load integrated france.m3u playlist (enriched with iptv-org primary streams) and French EPG on startup
  useEffect(() => {
    let cancelled = false;
    setLoadingPlaylist(true);
    setPlaylistError(null);

    Promise.all([
      fetchTextViaProxy(DEFAULT_M3U_URL),
      fetchOptionalText(DEFAULT_IPTV_ORG_URL, 3500),
      fetchOptionalText(DEFAULT_IPTV_ORG_STREAMS_FR_URL, 4500),
      fetchTextViaProxy(DEFAULT_CHAINES_TV_FRANCE_URL).catch(() => ''),
      fetchTextViaProxy(DEFAULT_CHAINES_TV_MONDE_FR_URL).catch(() => ''),
    ])
      .then(([baseText, iptvOrgText, iptvOrgStreamsFrText, chainesTvFranceText, chainesMondeFrText]) => {
        if (cancelled) return;
        const parsed = parseM3uPlaylist(baseText);
        if (parsed.channels.length === 0) {
          throw new Error('Aucune chaîne valide trouvée dans la playlist intégrée.');
        }
        const FOREIGN_ENTRY_RE =
          /(4\s*afghanistan|4\s*kurd|4\s*music|persiana|africanews\s*english|africa\s*24\s*english|euronews\s*(english|german|greek|hungarian|italian|portuguese|russian|spanish)|france\s*24\s*(arabic|english|spanish|español|espanol)|iran\s*nama)/i;
        const iptvOrgFr = iptvOrgText
          ? parseRawM3uEntries(iptvOrgText).channels.filter(
              (c) => !FOREIGN_ENTRY_RE.test(c.name) && !FOREIGN_ENTRY_RE.test(c.tvgId)
            )
          : [];
        const iptvOrgRawFr = iptvOrgStreamsFrText
          ? parseRawM3uEntries(iptvOrgStreamsFrText).channels.filter(
              (c) =>
                !/france24\.fr@(arabic|english|spanish)/i.test(c.tvgId) &&
                !FOREIGN_ENTRY_RE.test(c.name) &&
                !FOREIGN_ENTRY_RE.test(c.tvgId)
            )
          : [];
        const iptvOrgEntries = [...iptvOrgFr, ...iptvOrgRawFr];
        const chainesTvEntries = [
          ...(chainesTvFranceText ? parseRawM3uEntries(chainesTvFranceText).channels : []),
          ...(chainesMondeFrText ? parseRawM3uEntries(chainesMondeFrText).channels : []),
        ].filter((c) => !FOREIGN_ENTRY_RE.test(c.name) && !FOREIGN_ENTRY_RE.test(c.tvgId));
        const mergedChannels = mergePrimaryStreamsIntoChannels(
          parsed.channels,
          iptvOrgEntries,
          chainesTvEntries
        );
        setChannels(mergedChannels);
        setActiveChannel(mergedChannels[0]);
      })
      .catch((err) => {
        if (!cancelled) {
          setPlaylistError(
            err instanceof Error
              ? err.message
              : 'Impossible de charger la playlist intégrée.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingPlaylist(false);
      });

    setLoadingEpg(true);
    fetchEpgGuide()
      .then((guide) => {
        if (cancelled) return;
        setEpgGuide(guide);
      })
      .catch(() => {
        if (!cancelled) setEpgGuide(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingEpg(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const loadCloudSession = useCallback(async (uid: string) => {
    setSessionSyncing(true);
    try {
      const snapshot = await fetchSessionSnapshot(uid);
      if (sessionUidRef.current !== uid) return;
      setSession({ uid, username: snapshot.username });
      setWatchlist(snapshot.watchlist);
      setHistory(snapshot.history);
      setTvFavorites(snapshot.tvFavorites);
      watchedEpisodesRef.current = snapshot.watchedEpisodes;
      setWatchedEpisodes(snapshot.watchedEpisodes);
      knownHistoryIdsRef.current = new Set(snapshot.historyDocIds);
      saveWatchlist(snapshot.watchlist);
      saveHistory(snapshot.history);
      saveTvFavorites(snapshot.tvFavorites);
      saveWatchedEpisodes(snapshot.watchedEpisodes);
      // Seed per-episode progress from cloud history so resume minute appears on episode cards
      const mergedProg: EpisodeProgressMap = { ...episodeProgressRef.current };
      let progChanged = false;
      for (const h of snapshot.history) {
        if (h.type === 'tv' && h.progressMinutes && h.progressMinutes > 0) {
          const epKey = makeEpisodeKey(h.season || 1, h.episode || 1);
          const curMap = mergedProg[h.id] || {};
          if (!curMap[epKey] || h.progressMinutes > curMap[epKey]) {
            mergedProg[h.id] = { ...curMap, [epKey]: h.progressMinutes };
            progChanged = true;
          }
        }
      }
      if (progChanged) {
        episodeProgressRef.current = mergedProg;
        setEpisodeProgress(mergedProg);
        saveEpisodeProgress(mergedProg);
      }
      if (snapshot.streamBaseUrl) {
        setStreamBaseUrl(snapshot.streamBaseUrl);
        saveStreamBaseUrl(snapshot.streamBaseUrl);
      }
    } catch (err) {
      console.error('Erreur de synchronisation de session :', err);
    } finally {
      if (sessionUidRef.current === uid) {
        setSessionSyncing(false);
      }
    }
  }, []);

  // Listen to Firebase Auth state changes across reloads and sign-in/sign-out
  useEffect(() => {
    return subscribeSessionAuth((user) => {
      if (user) {
        sessionUidRef.current = user.uid;
        void loadCloudSession(user.uid);
      } else {
        sessionUidRef.current = null;
        setSession(null);
        setSessionSyncing(false);
        knownHistoryIdsRef.current.clear();
      }
    });
  }, [loadCloudSession]);

  // Watchlist helpers
  const isInWatchlist = useCallback(
    (type: MediaType, id: number) =>
      watchlist.some((item) => item.type === type && item.id === id),
    [watchlist]
  );

  const toggleWatchlist = useCallback((item: WatchlistItem) => {
    const prev = watchlistRef.current;
    const exists = prev.some((x) => x.type === item.type && x.id === item.id);
    const next = exists
      ? prev.filter((x) => !(x.type === item.type && x.id === item.id))
      : [item, ...prev];
    watchlistRef.current = next;
    setWatchlist(next);
    saveWatchlist(next);

    const uid = sessionUidRef.current;
    if (uid) {
      const op = exists
        ? deleteCloudWatchlistItem(uid, item.type, item.id)
        : upsertCloudWatchlistItem(uid, item);
      op.catch((err) => console.error('Erreur synchro Ma liste :', err));
    }
  }, []);

  const toggleTvFavorite = useCallback((channelId: string) => {
    setTvFavorites((prev) => {
      const exists = prev.includes(channelId);
      const next = exists ? prev.filter((id) => id !== channelId) : [channelId, ...prev];
      saveTvFavorites(next);
      const uid = sessionUidRef.current;
      if (uid) {
        saveCloudTvFavorites(uid, next).catch((err) =>
          console.error('Erreur synchro favoris TV :', err)
        );
      }
      return next;
    });
  }, []);

  const handleChangeStreamBaseUrl = useCallback((nextUrl: string) => {
    setStreamBaseUrl(nextUrl);
    const uid = sessionUidRef.current;
    if (uid) {
      saveCloudStreamBaseUrl(uid, nextUrl).catch((err) =>
        console.error('Erreur synchro URL du lecteur :', err)
      );
    }
  }, []);

  const handleToggleEpisodeWatched = useCallback(
    (tvId: number, season: number, episode: number) => {
      const key = makeEpisodeKey(season, episode);
      const prev = watchedEpisodesRef.current;
      const current = prev[tvId] || [];
      const exists = current.includes(key);
      const updated = exists ? current.filter((k) => k !== key) : [...current, key];
      const next: WatchedEpisodesMap = { ...prev };
      if (updated.length === 0) {
        delete next[tvId];
      } else {
        next[tvId] = updated;
      }
      watchedEpisodesRef.current = next;
      setWatchedEpisodes(next);
      saveWatchedEpisodes(next);
      const uid = sessionUidRef.current;
      if (uid) {
        saveCloudWatchedEpisodes(uid, tvId, updated).catch((err) =>
          console.error('Erreur synchro épisodes vus :', err)
        );
      }
      // If user manually unchecked an episode, clear its saved progress (and matching history minute) so it won't auto-recheck
      if (exists) {
        if (episodeProgressRef.current[tvId]?.[key]) {
          const nextSeries = { ...episodeProgressRef.current[tvId] };
          delete nextSeries[key];
          const nextProg: EpisodeProgressMap = { ...episodeProgressRef.current };
          if (Object.keys(nextSeries).length === 0) {
            delete nextProg[tvId];
          } else {
            nextProg[tvId] = nextSeries;
          }
          episodeProgressRef.current = nextProg;
          setEpisodeProgress(nextProg);
          saveEpisodeProgress(nextProg);
        }
        const histMatch = historyRef.current.find(
          (h) =>
            h.type === 'tv' &&
            h.id === tvId &&
            (h.season || 1) === season &&
            (h.episode || 1) === episode &&
            h.progressMinutes
        );
        if (histMatch) {
          const cleared: WatchHistoryItem = { ...histMatch, progressMinutes: undefined };
          const nextHist = historyRef.current.map((h) =>
            h.type === 'tv' && h.id === tvId ? cleared : h
          );
          historyRef.current = nextHist;
          setHistory(nextHist);
          saveHistory(nextHist);
          if (uid) {
            const docId = mediaDocId('tv', tvId);
            upsertCloudHistoryItem(uid, cleared, knownHistoryIdsRef.current.has(docId)).catch(
              () => undefined
            );
          }
        }
      }
    },
    []
  );

  const markEpisodeWatched = useCallback(
    (tvId: number, season: number, episode: number) => {
      const key = makeEpisodeKey(season, episode);
      const prev = watchedEpisodesRef.current;
      const current = prev[tvId] || [];
      if (current.includes(key)) return;
      const updated = [...current, key];
      const next: WatchedEpisodesMap = { ...prev, [tvId]: updated };
      watchedEpisodesRef.current = next;
      setWatchedEpisodes(next);
      saveWatchedEpisodes(next);
      const uid = sessionUidRef.current;
      if (uid) {
        saveCloudWatchedEpisodes(uid, tvId, updated).catch((err) =>
          console.error('Erreur synchro auto épisode vu :', err)
        );
      }
    },
    []
  );

  const handleSetSeasonWatched = useCallback(
    (tvId: number, season: number, episodeNumbers: number[], watched: boolean) => {
      const seasonKeys = episodeNumbers.map((num) => makeEpisodeKey(season, num));
      const seasonKeySet = new Set(seasonKeys);
      const prev = watchedEpisodesRef.current;
      const current = prev[tvId] || [];
      const updated = watched
        ? Array.from(new Set([...current, ...seasonKeys]))
        : current.filter((k) => !seasonKeySet.has(k));
      const next: WatchedEpisodesMap = { ...prev };
      if (updated.length === 0) {
        delete next[tvId];
      } else {
        next[tvId] = updated;
      }
      watchedEpisodesRef.current = next;
      setWatchedEpisodes(next);
      saveWatchedEpisodes(next);
      const uid = sessionUidRef.current;
      if (uid) {
        saveCloudWatchedEpisodes(uid, tvId, updated).catch((err) =>
          console.error('Erreur synchro saison vue :', err)
        );
      }
      if (!watched) {
        if (episodeProgressRef.current[tvId]) {
          const nextSeries = { ...episodeProgressRef.current[tvId] };
          let changed = false;
          for (const k of seasonKeys) {
            if (k in nextSeries) {
              delete nextSeries[k];
              changed = true;
            }
          }
          if (changed) {
            const nextProg: EpisodeProgressMap = { ...episodeProgressRef.current };
            if (Object.keys(nextSeries).length === 0) {
              delete nextProg[tvId];
            } else {
              nextProg[tvId] = nextSeries;
            }
            episodeProgressRef.current = nextProg;
            setEpisodeProgress(nextProg);
            saveEpisodeProgress(nextProg);
          }
        }
        const histMatch = historyRef.current.find(
          (h) =>
            h.type === 'tv' &&
            h.id === tvId &&
            (h.season || 1) === season &&
            seasonKeySet.has(makeEpisodeKey(season, h.episode || 1)) &&
            h.progressMinutes
        );
        if (histMatch) {
          const cleared: WatchHistoryItem = { ...histMatch, progressMinutes: undefined };
          const nextHist = historyRef.current.map((h) =>
            h.type === 'tv' && h.id === tvId ? cleared : h
          );
          historyRef.current = nextHist;
          setHistory(nextHist);
          saveHistory(nextHist);
          if (uid) {
            const docId = mediaDocId('tv', tvId);
            upsertCloudHistoryItem(uid, cleared, knownHistoryIdsRef.current.has(docId)).catch(
              () => undefined
            );
          }
        }
      }
    },
    []
  );

  const handleExpandMini = useCallback((channel: IptvChannel) => {
    setMiniPlayer(null);
    setActiveChannel(channel);
    setActiveTab('tv');
    setTvFullscreenTrigger((n) => n + 1);
  }, []);

  // Playback helper + history recording
  const startPlayback = useCallback((target: PlaybackTarget) => {
    setMiniPlayer(null);
    returnDetailTargetRef.current = detailTargetRef.current;
    setDetailTarget(null);
    const prev = historyRef.current;
    const existing = prev.find((x) => x.type === target.type && x.id === target.id);
    const sameEpisode =
      target.type === 'movie' ||
      (existing &&
        (existing.season || 1) === target.season &&
        (existing.episode || 1) === target.episode);
    const progressMinutes =
      typeof target.progressMinutes === 'number'
        ? target.progressMinutes
        : sameEpisode
          ? existing?.progressMinutes
          : undefined;
    const entry: WatchHistoryItem = {
      id: target.id,
      type: target.type,
      title: target.title,
      poster_path: target.poster_path,
      backdrop_path: target.backdrop_path,
      release_year: target.release_year,
      season: target.type === 'tv' ? target.season : undefined,
      episode: target.type === 'tv' ? target.episode : undefined,
      progressMinutes:
        typeof progressMinutes === 'number' && progressMinutes > 0
          ? progressMinutes
          : undefined,
      lang: target.lang,
      isAnime: target.isAnime ?? existing?.isAnime,
      updatedAt: Date.now(),
    };
    const resolvedTarget: PlaybackTarget = {
      ...target,
      progressMinutes: entry.progressMinutes,
      isAnime: entry.isAnime,
    };
    const filtered = prev.filter((x) => !(x.type === target.type && x.id === target.id));
    const next = [entry, ...filtered].slice(0, 30);
    historyRef.current = next;
    setHistory(next);
    saveHistory(next);

    const uid = sessionUidRef.current;
    if (uid) {
      const docId = mediaDocId(entry.type, entry.id);
      const known = knownHistoryIdsRef.current.has(docId);
      upsertCloudHistoryItem(uid, entry, known)
        .then((savedId) => {
          knownHistoryIdsRef.current.add(savedId);
        })
        .catch((err) => console.error('Erreur synchro historique :', err));
    }

    runIntroThen(() => {
      setPlaybackTarget(resolvedTarget);
    });
  }, [runIntroThen]);

  const handleUpdateProgress = useCallback(
    (update: {
      id: number;
      type: MediaType;
      season: number;
      episode: number;
      progressMinutes: number;
      durationMinutes?: number;
      completed?: boolean;
    }) => {
      if (update.type === 'tv') {
        const epKey = makeEpisodeKey(update.season, update.episode);
        if (update.durationMinutes && update.durationMinutes > 0) {
          const prevDur = episodeDurationsRef.current;
          if (prevDur[update.id]?.[epKey] !== update.durationMinutes) {
            const nextDur: EpisodeDurationsMap = {
              ...prevDur,
              [update.id]: {
                ...(prevDur[update.id] || {}),
                [epKey]: update.durationMinutes,
              },
            };
            episodeDurationsRef.current = nextDur;
            setEpisodeDurations(nextDur);
            saveEpisodeDurations(nextDur);
          }
        }
        if (update.progressMinutes > 0) {
          const prevProg = episodeProgressRef.current;
          const nextProg: EpisodeProgressMap = {
            ...prevProg,
            [update.id]: {
              ...(prevProg[update.id] || {}),
              [epKey]: update.progressMinutes,
            },
          };
          episodeProgressRef.current = nextProg;
          setEpisodeProgress(nextProg);
          saveEpisodeProgress(nextProg);
        }
        if (
          update.completed ||
          (update.durationMinutes &&
            update.durationMinutes > 0 &&
            update.progressMinutes >= Math.max(1, Math.floor(update.durationMinutes * 0.9)))
        ) {
          markEpisodeWatched(update.id, update.season, update.episode);
        }
      }

      const prev = historyRef.current;
      const existing = prev.find((x) => x.type === update.type && x.id === update.id);
      if (!existing) return;
      const entry: WatchHistoryItem = {
        ...existing,
        season: update.type === 'tv' ? update.season : undefined,
        episode: update.type === 'tv' ? update.episode : undefined,
        progressMinutes: update.progressMinutes > 0 ? update.progressMinutes : undefined,
        updatedAt: Date.now(),
      };
      const filtered = prev.filter((x) => !(x.type === update.type && x.id === update.id));
      const next = [entry, ...filtered].slice(0, 30);
      historyRef.current = next;
      setHistory(next);
      saveHistory(next);

      const uid = sessionUidRef.current;
      if (uid) {
        const docId = mediaDocId(entry.type, entry.id);
        const known = knownHistoryIdsRef.current.has(docId);
        upsertCloudHistoryItem(uid, entry, known)
          .then((savedId) => {
            knownHistoryIdsRef.current.add(savedId);
          })
          .catch((err) => console.error('Erreur synchro progression :', err));
      }
    },
    [markEpisodeWatched]
  );

  const removeHistoryItem = useCallback((type: MediaType, id: number) => {
    const next = historyRef.current.filter((x) => !(x.type === type && x.id === id));
    historyRef.current = next;
    setHistory(next);
    saveHistory(next);
    if (type === 'tv') {
      if (episodeProgressRef.current[id]) {
        const nextProg = { ...episodeProgressRef.current };
        delete nextProg[id];
        episodeProgressRef.current = nextProg;
        setEpisodeProgress(nextProg);
        saveEpisodeProgress(nextProg);
      }
      if (episodeDurationsRef.current[id]) {
        const nextDur = { ...episodeDurationsRef.current };
        delete nextDur[id];
        episodeDurationsRef.current = nextDur;
        setEpisodeDurations(nextDur);
        saveEpisodeDurations(nextDur);
      }
    }
    const uid = sessionUidRef.current;
    if (uid) {
      knownHistoryIdsRef.current.delete(mediaDocId(type, id));
      deleteCloudHistoryItem(uid, type, id).catch((err) =>
        console.error('Erreur suppression historique :', err)
      );
    }
  }, []);

  const handleClearHistory = useCallback(() => {
    const prev = historyRef.current;
    const uid = sessionUidRef.current;
    historyRef.current = [];
    setHistory([]);
    saveHistory([]);
    episodeProgressRef.current = {};
    setEpisodeProgress({});
    saveEpisodeProgress({});
    episodeDurationsRef.current = {};
    setEpisodeDurations({});
    saveEpisodeDurations({});
    if (uid && prev.length > 0) {
      knownHistoryIdsRef.current.clear();
      clearCloudHistory(uid, prev).catch((err) =>
        console.error('Erreur vidage historique :', err)
      );
    }
  }, []);

  const handleQuickPlayMedia = useCallback(
    (item: TmdbMedia, fallbackType: MediaType) => {
      const type = getMediaType(item, fallbackType);
      const saved = history.find((x) => x.type === type && x.id === item.id);
      startPlayback({
        id: item.id,
        type,
        title: getMediaTitle(item),
        poster_path: item.poster_path,
        backdrop_path: item.backdrop_path,
        release_year: getMediaYear(item),
        season: saved?.season || 1,
        episode: saved?.episode || 1,
        progressMinutes: saved?.progressMinutes,
        lang: saved?.lang || 'vf',
        isAnime: saved?.isAnime ?? isLikelyAnime({ ...item, media_type: type }),
      });
    },
    [history, startPlayback]
  );

  const detailSavedProgress = useMemo(() => {
    if (!detailTarget) return null;
    return history.find((x) => x.type === detailTarget.type && x.id === detailTarget.id) || null;
  }, [detailTarget, history]);

  // Pick exact top 18 items shown in "Tendances du moment" for the hero carousel
  const heroItems = useMemo(() => {
    if (trending.length > 0) return trending.slice(0, 18);
    return popularMovies.slice(0, 18);
  }, [trending, popularMovies]);

  return (
    <div className="min-h-screen flex flex-col bg-[#070907] text-[#f3f5f1]">
      {!playbackTarget && !isTvPlayerOpen && (
        <Header
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          onOpenSearch={() => setSearchOpen(true)}
          session={session}
          onOpenSession={() => setSessionModalOpen(true)}
          onOpenSettings={() => setSettingsModalOpen(true)}
        />
      )}

      {!playbackTarget && !isTvPlayerOpen && <ChristmasDecor />}

      <main className="relative z-10 flex-1">
        {/* HOME TAB */}
        {activeTab === 'home' && (
          <div className="pb-16">
            <HeroCarousel
              items={heroItems}
              isInWatchlist={isInWatchlist}
              onQuickPlay={handleQuickPlayMedia}
              onSelectDetail={openMediaWithCheck}
              onToggleWatchlist={toggleWatchlist}
              onOpenTv={() => setActiveTab('tv')}
            />

            {/* Catalog Rails */}
            <div className="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-10 space-y-12 pt-4">
              {homeError && (
                <div className="rounded-lg border border-[#d9383a]/40 bg-[#d9383a]/10 px-4 py-3 text-sm text-[#f7baba]">
                  {homeError}
                </div>
              )}

              {history.length > 0 && (
                <section className="space-y-4">
                  <h2 className="text-xl sm:text-2xl font-semibold tracking-tight text-[#f3f5f1]">
                    Reprendre la lecture
                  </h2>
                  <div className="flex gap-4 overflow-x-auto no-scrollbar pt-2 px-1 -mx-1 pb-3">
                    {history.slice(0, 12).map((entry) => (
                      <div
                        key={`hist-${entry.type}-${entry.id}`}
                        className="w-[152px] sm:w-[178px] lg:w-[196px] shrink-0"
                      >
                        <MediaCard
                          item={{
                            id: entry.id,
                            media_type: entry.type,
                            title: entry.title,
                            name: entry.title,
                            overview: '',
                            poster_path: entry.poster_path,
                            backdrop_path: entry.backdrop_path,
                            release_date: entry.release_year,
                            vote_average: 0,
                            vote_count: 0,
                            popularity: 0,
                          }}
                          fallbackType={entry.type}
                          subtitleOverride={formatHistorySubtitle(entry)}
                          watchedKeys={entry.type === 'tv' ? watchedEpisodes[entry.id] : undefined}
                          onSelect={openMediaWithCheck}
                          onRemove={() => removeHistoryItem(entry.type, entry.id)}
                          onQuickPlay={() =>
                            startPlayback({
                              id: entry.id,
                              type: entry.type,
                              title: entry.title,
                              poster_path: entry.poster_path,
                              backdrop_path: entry.backdrop_path,
                              release_year: entry.release_year,
                              season: entry.season || 1,
                              episode: entry.episode || 1,
                              progressMinutes: entry.progressMinutes,
                              lang: entry.lang,
                              isAnime: entry.isAnime,
                            })
                          }
                        />
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {homeLoading ? (
                <div className="py-20 flex flex-col items-center justify-center gap-3 text-[#9aa39a]">
                  <Loader2 className="h-7 w-7 text-[#65c429] animate-spin" />
                  <p className="text-sm">Chargement du catalogue TMDB...</p>
                </div>
              ) : (
                <>
                  <MediaRow
                    title="Tendances du moment"
                    items={trending}
                    watchedEpisodesMap={watchedEpisodes}
                    onSelect={openMediaWithCheck}
                    onQuickPlay={handleQuickPlayMedia}
                  />

                  <MediaRow
                    title="Films populaires"
                    items={popularMovies}
                    fallbackType="movie"
                    actionLabel="Tout voir"
                    onAction={() => setActiveTab('movies')}
                    onSelect={openMediaWithCheck}
                    onQuickPlay={handleQuickPlayMedia}
                  />

                  <MediaRow
                    title="Séries populaires"
                    items={popularSeries}
                    fallbackType="tv"
                    watchedEpisodesMap={watchedEpisodes}
                    actionLabel="Tout voir"
                    onAction={() => setActiveTab('series')}
                    onSelect={openMediaWithCheck}
                    onQuickPlay={handleQuickPlayMedia}
                  />

                  <MediaRow
                    title="Actuellement au cinéma"
                    items={nowPlayingMovies}
                    fallbackType="movie"
                    onSelect={openMediaWithCheck}
                    onQuickPlay={handleQuickPlayMedia}
                  />

                  <MediaRow
                    title="Films les mieux notés"
                    items={topRatedMovies}
                    fallbackType="movie"
                    onSelect={openMediaWithCheck}
                    onQuickPlay={handleQuickPlayMedia}
                  />

                  <MediaRow
                    title="Séries les mieux notées"
                    items={topRatedSeries}
                    fallbackType="tv"
                    watchedEpisodesMap={watchedEpisodes}
                    onSelect={openMediaWithCheck}
                    onQuickPlay={handleQuickPlayMedia}
                  />
                </>
              )}
            </div>
          </div>
        )}

        {/* MOVIES TAB */}
        {activeTab === 'movies' && (
          <CatalogView
            type="movie"
            onSelect={openMediaWithCheck}
            onQuickPlay={handleQuickPlayMedia}
          />
        )}

        {/* SERIES TAB */}
        {activeTab === 'series' && (
          <CatalogView
            type="tv"
            watchedEpisodesMap={watchedEpisodes}
            onSelect={openMediaWithCheck}
            onQuickPlay={handleQuickPlayMedia}
          />
        )}

        {/* ANIMES TAB */}
        {activeTab === 'animes' && (
          <CatalogView
            type="tv"
            animeMode
            watchedEpisodesMap={watchedEpisodes}
            onSelect={openMediaWithCheck}
            onQuickPlay={handleQuickPlayMedia}
          />
        )}

        {/* LIVE TV TAB */}
        {activeTab === 'tv' && (
          <LiveTvView
            channels={channels}
            loadingPlaylist={loadingPlaylist}
            playlistError={playlistError}
            epgGuide={epgGuide}
            loadingEpg={loadingEpg}
            activeChannel={activeChannel}
            onSelectChannel={(ch) => setActiveChannel(ch)}
            favorites={tvFavorites}
            onToggleFavorite={toggleTvFavorite}
            fullscreenTrigger={tvFullscreenTrigger}
            onFullscreenConsumed={() => setTvFullscreenTrigger(0)}
            onPlayerOpenChange={(open) => {
              setIsTvPlayerOpen(open);
              if (open) setMiniPlayer(null);
            }}
            onBeforeOpenChannel={runIntroThen}
            onMinimizeToMini={(channel, streamIndex, useProxy) => {
              setMiniPlayer({ channel, streamIndex, useProxy });
            }}
          />
        )}

        {/* WATCHLIST TAB */}
        {activeTab === 'watchlist' && (
          <div className="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-10 pt-24 pb-16 space-y-12">
            <div className="border-b border-[#1f271f] pb-6 space-y-1.5">
              <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-[#f3f5f1]">
                Ma liste
              </h1>
              <p className="text-sm text-[#9aa39a] tabular-nums">
                {watchlist.length} titre{watchlist.length > 1 ? 's' : ''}{' '}
                {session
                  ? `synchronisé${watchlist.length > 1 ? 's' : ''} sur la session ${session.username}.`
                  : `enregistré${watchlist.length > 1 ? 's' : ''} localement.`}
              </p>
            </div>

            {watchlist.length === 0 ? (
              <div className="py-16 text-center rounded-xl border border-[#1f271f] bg-[#0f130f] space-y-4">
                <p className="text-base font-medium text-[#d7dfd6]">
                  Votre liste est vide pour le moment.
                </p>
                <p className="text-sm text-[#9aa39a]">
                  Ajoutez des films ou des séries depuis leur fiche pour les retrouver ici rapidement.
                </p>
                <button
                  type="button"
                  onClick={() => setActiveTab('movies')}
                  className="px-5 py-2.5 rounded-lg bg-[#65c429] text-[#071104] text-sm font-semibold hover:bg-[#74d338] transition-colors"
                >
                  Explorer les films
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-5">
                {watchlist.map((item) => (
                  <MediaCard
                    key={`wl-${item.type}-${item.id}`}
                    item={{
                      id: item.id,
                      media_type: item.type,
                      title: item.title,
                      name: item.title,
                      overview: '',
                      poster_path: item.poster_path,
                      backdrop_path: item.backdrop_path,
                      release_date: item.release_year,
                      vote_average: item.vote_average,
                      vote_count: 0,
                      popularity: 0,
                    }}
                    fallbackType={item.type}
                    watchedKeys={item.type === 'tv' ? watchedEpisodes[item.id] : undefined}
                    onSelect={openMediaWithCheck}
                    onQuickPlay={handleQuickPlayMedia}
                  />
                ))}
              </div>
            )}

            {history.length > 0 && (
              <section className="space-y-4 pt-6 border-t border-[#1f271f]">
                <div className="flex items-center justify-between gap-4">
                  <h2 className="text-xl font-semibold text-[#f3f5f1]">
                    Historique récent
                  </h2>
                  <button
                    type="button"
                    onClick={handleClearHistory}
                    className="inline-flex items-center gap-1.5 text-xs text-[#9aa39a] hover:text-[#f3f5f1]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Effacer</span>
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
                  {history.map((entry) => (
                    <MediaCard
                      key={`h-${entry.type}-${entry.id}`}
                      item={{
                        id: entry.id,
                        media_type: entry.type,
                        title: entry.title,
                        name: entry.title,
                        overview: '',
                        poster_path: entry.poster_path,
                        backdrop_path: entry.backdrop_path,
                        release_date: entry.release_year,
                        vote_average: 0,
                        vote_count: 0,
                        popularity: 0,
                      }}
                      fallbackType={entry.type}
                      subtitleOverride={formatHistorySubtitle(entry)}
                      watchedKeys={entry.type === 'tv' ? watchedEpisodes[entry.id] : undefined}
                      onSelect={openMediaWithCheck}
                      onRemove={() => removeHistoryItem(entry.type, entry.id)}
                      onQuickPlay={() =>
                        startPlayback({
                          id: entry.id,
                          type: entry.type,
                          title: entry.title,
                          poster_path: entry.poster_path,
                          backdrop_path: entry.backdrop_path,
                          release_year: entry.release_year,
                          season: entry.season || 1,
                          episode: entry.episode || 1,
                          progressMinutes: entry.progressMinutes,
                          lang: entry.lang,
                          isAnime: entry.isAnime,
                        })
                      }
                    />
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </main>

      {/* Clean Minimal Footer */}
      <footer className="border-t border-[#1b221b] bg-[#070907]">
        <div className="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-10 py-8 flex flex-wrap items-center justify-between gap-4 text-xs text-[#8d988c]">
          <div className="flex items-center gap-2.5">
            <GrinchLogo size="sm" />
            <span className="font-display text-sm font-semibold text-[#f3f5f1]">
              GrinchTV
            </span>
            <span aria-hidden="true">·</span>
            <span>Catalogue TMDB &amp; TV en direct IPTV</span>
          </div>
        </div>
      </footer>

      {/* Overlays & Modals */}
      <SearchOverlay
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        onSelectMedia={openMediaWithCheck}
        onQuickPlayMedia={handleQuickPlayMedia}
        channels={channels}
        onPlayChannel={(ch) => {
          setMiniPlayer(null);
          setActiveChannel(ch);
          setActiveTab('tv');
          setTvFullscreenTrigger((n) => n + 1);
        }}
      />

      <MediaDetailModal
        target={detailTarget}
        onClose={() => setDetailTarget(null)}
        onPlay={startPlayback}
        onSelectMedia={openMediaWithCheck}
        isInWatchlist={isInWatchlist}
        onToggleWatchlist={toggleWatchlist}
        savedProgress={detailSavedProgress}
        watchedEpisodes={
          detailTarget?.type === 'tv' ? watchedEpisodes[detailTarget.id] || [] : undefined
        }
        watchedEpisodesMap={watchedEpisodes}
        episodeProgress={
          detailTarget?.type === 'tv' ? episodeProgress[detailTarget.id] : undefined
        }
        episodeDurations={
          detailTarget?.type === 'tv' ? episodeDurations[detailTarget.id] : undefined
        }
        onToggleEpisodeWatched={handleToggleEpisodeWatched}
        onMarkEpisodeWatched={markEpisodeWatched}
        onSetSeasonWatched={handleSetSeasonWatched}
        onRequestMissing={(reqTarget) => setRequestTarget(reqTarget)}
      />

      <RequestMediaModal
        target={requestTarget}
        onClose={() => setRequestTarget(null)}
        onOpenDetailsAnyway={(type, id) => {
          setRequestTarget(null);
          setDetailTarget({ type, id });
        }}
      />

      <CinemaPlayer
        target={playbackTarget}
        onClose={() => {
          setPlaybackTarget(null);
          const back = returnDetailTargetRef.current;
          returnDetailTargetRef.current = null;
          if (back) setDetailTarget(back);
        }}
        streamBaseUrl={streamBaseUrl}
        blinkFluxConfig={blinkFluxConfig}
        moviezConfig={moviezConfig}
        onUpdateProgress={handleUpdateProgress}
        onMarkEpisodeWatched={markEpisodeWatched}
      />

      {miniPlayer && !playbackTarget && !isTvPlayerOpen && (
        <MiniTvPlayer
          channel={miniPlayer.channel}
          initialStreamIndex={miniPlayer.streamIndex}
          initialUseProxy={miniPlayer.useProxy}
          onExpand={handleExpandMini}
          onClose={() => setMiniPlayer(null)}
        />
      )}

      <SettingsModal
        open={settingsModalOpen}
        onClose={() => setSettingsModalOpen(false)}
        streamBaseUrl={streamBaseUrl}
        onChangeStreamBaseUrl={handleChangeStreamBaseUrl}
        blinkFluxConfig={blinkFluxConfig}
        onChangeBlinkFluxConfig={setBlinkFluxConfig}
        moviezConfig={moviezConfig}
        onChangeMoviezConfig={setMoviezConfig}
      />

      <SessionModal
        open={sessionModalOpen}
        onClose={() => setSessionModalOpen(false)}
        session={session}
        syncing={sessionSyncing}
        watchlistCount={watchlist.length}
        historyCount={history.length}
        tvFavoritesCount={tvFavorites.length}
        localSeed={{ watchlist, history, tvFavorites, streamBaseUrl, watchedEpisodes }}
        onSyncNow={() => {
          if (session) void loadCloudSession(session.uid);
        }}
      />

      <IntroSplash
        runId={introState.runId}
        durationMs={introState.durationMs}
        playSound={introState.playSound}
        onComplete={handleIntroComplete}
      />

      <UpdateBanner />
    </div>
  );
}
