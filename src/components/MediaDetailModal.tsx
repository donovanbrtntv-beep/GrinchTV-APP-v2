import { Bookmark, Check, ChevronLeft, ChevronRight, Film, Loader2, Play, PlayCircle, Send, Star, Tv, User, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { makeEpisodeKey } from '../lib/storage';
import {
  formatFranceDateShort,
  getFranceAirDateIso,
  getTodayFranceIso,
  type MovieCamHdEstimate,
  resolveMovieCamHdEstimate,
  resolveUpcomingFranceRelease,
  type UpcomingReleaseInfo,
} from '../lib/releaseDates';
import {
  fetchCollection,
  fetchMediaDetails,
  fetchMediaTrailer,
  fetchSeasonEpisodes,
  fetchTvFranchise,
  getBackdropUrl,
  getMediaTitle,
  getMediaYear,
  getPosterUrl,
  getProfileUrl,
  isLikelyAnime,
} from '../lib/tmdb';
import type {
  AudioLang,
  MediaType,
  TmdbEpisode,
  TmdbMedia,
  TmdbMediaDetails,
  TmdbVideo,
  WatchedEpisodesMap,
  WatchHistoryItem,
  WatchlistItem,
} from '../types';
import { MediaRow } from './MediaRow';
import { PersonFilmographyModal } from './PersonFilmographyModal';
import type { RequestModalTarget } from './RequestMediaModal';

interface MediaDetailModalProps {
  target: { type: MediaType; id: number } | null;
  onClose: () => void;
  onPlay: (params: {
    id: number;
    type: MediaType;
    title: string;
    poster_path: string | null;
    backdrop_path: string | null;
    release_year: string;
    season: number;
    episode: number;
    lang: AudioLang;
    isAnime?: boolean;
    progressMinutes?: number;
    durationMinutes?: number;
  }) => void;
  onSelectMedia: (type: MediaType, id: number) => void;
  isInWatchlist: (type: MediaType, id: number) => boolean;
  onToggleWatchlist: (item: WatchlistItem) => void;
  savedProgress?: WatchHistoryItem | null;
  watchedEpisodes?: string[];
  watchedEpisodesMap?: WatchedEpisodesMap;
  episodeProgress?: Record<string, number>;
  episodeDurations?: Record<string, number>;
  onToggleEpisodeWatched?: (tvId: number, season: number, episode: number) => void;
  onMarkEpisodeWatched?: (tvId: number, season: number, episode: number) => void;
  onSetSeasonWatched?: (
    tvId: number,
    season: number,
    episodeNumbers: number[],
    watched: boolean
  ) => void;
  onRequestMissing?: (target: RequestModalTarget) => void;
}

export function MediaDetailModal({
  target,
  onClose,
  onPlay,
  onSelectMedia,
  isInWatchlist,
  onToggleWatchlist,
  savedProgress,
  watchedEpisodes,
  watchedEpisodesMap,
  episodeProgress,
  episodeDurations,
  onToggleEpisodeWatched,
  onMarkEpisodeWatched,
  onSetSeasonWatched,
  onRequestMissing,
}: MediaDetailModalProps) {
  const modalScrollRef = useRef<HTMLDivElement>(null);
  const episodesSectionRef = useRef<HTMLElement>(null);
  const seasonsStripRef = useRef<HTMLDivElement>(null);
  const [details, setDetails] = useState<TmdbMediaDetails | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedSeason, setSelectedSeason] = useState(1);
  const [episodes, setEpisodes] = useState<TmdbEpisode[]>([]);
  const [loadingEpisodes, setLoadingEpisodes] = useState(false);
  const [collectionName, setCollectionName] = useState<string>('');
  const [collectionParts, setCollectionParts] = useState<TmdbMedia[]>([]);
  const [franchiseTv, setFranchiseTv] = useState<TmdbMedia[]>([]);
  const [canScrollSeasonsLeft, setCanScrollSeasonsLeft] = useState(false);
  const [canScrollSeasonsRight, setCanScrollSeasonsRight] = useState(false);
  const [trailer, setTrailer] = useState<{ video: TmdbVideo; isFrench: boolean } | null>(null);
  const [trailerOpen, setTrailerOpen] = useState(false);
  const [selectedPerson, setSelectedPerson] = useState<{ id: number; name: string } | null>(null);
  const [upcomingRelease, setUpcomingRelease] = useState<UpcomingReleaseInfo | null>(null);
  const [camHdInfo, setCamHdInfo] = useState<MovieCamHdEstimate | null>(null);

  useEffect(() => {
    if (!target) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (trailerOpen) {
          setTrailerOpen(false);
        } else if (selectedPerson) {
          setSelectedPerson(null);
        } else {
          onClose();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [target, onClose, trailerOpen, selectedPerson]);

  useEffect(() => {
    if (!target) {
      setDetails(null);
      setCollectionName('');
      setCollectionParts([]);
      setFranchiseTv([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setDetails(null);
    setEpisodes([]);
    setCollectionName('');
    setCollectionParts([]);
    setFranchiseTv([]);
    setTrailer(null);
    setTrailerOpen(false);
    setSelectedPerson(null);
    setUpcomingRelease(null);
    setCamHdInfo(null);
    modalScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });

    fetchMediaTrailer(target.type, target.id)
      .then((res) => {
        if (!cancelled) setTrailer(res);
      })
      .catch(() => {
        if (!cancelled) setTrailer(null);
      });

    fetchMediaDetails(target.type, target.id)
      .then((data) => {
        if (cancelled) return;
        setDetails(data);
        resolveUpcomingFranceRelease(data, target.type, { forceRefreshAvailability: true })
          .then((info) => {
            if (!cancelled) setUpcomingRelease(info);
          })
          .catch(() => {
            if (!cancelled) setUpcomingRelease(null);
          });
        if (target.type === 'movie') {
          resolveMovieCamHdEstimate(data, { forceRefresh: true })
            .then((info) => {
              if (!cancelled) setCamHdInfo(info);
            })
            .catch(() => {
              if (!cancelled) setCamHdInfo(null);
            });
        }
        if (target.type === 'tv') {
          const regularSeasons = (data.seasons || []).filter((s) => s.season_number >= 1);
          setSelectedSeason(regularSeasons[0]?.season_number || 1);
          fetchTvFranchise(data)
            .then((list) => {
              if (!cancelled) setFranchiseTv(list);
            })
            .catch(() => {
              if (!cancelled) setFranchiseTv([]);
            });
        } else if (data.belongs_to_collection?.id) {
          fetchCollection(data.belongs_to_collection.id)
            .then((col) => {
              if (!cancelled) {
                setCollectionName(col.name);
                setCollectionParts(col.parts);
              }
            })
            .catch(() => {
              if (!cancelled) setCollectionParts([]);
            });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Impossible de charger la fiche.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [target]);

  useEffect(() => {
    if (!target || target.type !== 'tv' || !details) return;
    let cancelled = false;
    setLoadingEpisodes(true);
    fetchSeasonEpisodes(target.id, selectedSeason)
      .then((eps) => {
        if (!cancelled) setEpisodes(eps);
      })
      .catch(() => {
        if (!cancelled) setEpisodes([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingEpisodes(false);
      });
    return () => {
      cancelled = true;
    };
  }, [target, details, selectedSeason]);

  // Automatically mark any episode whose saved progress already reached >= 90% of its runtime
  useEffect(() => {
    if (!target || target.type !== 'tv' || !details || !onMarkEpisodeWatched || episodes.length === 0) {
      return;
    }
    const watchedSet = new Set(watchedEpisodes || []);
    const defaultRuntime = details.episode_run_time?.[0] || 0;
    for (const ep of episodes) {
      const epKey = makeEpisodeKey(selectedSeason, ep.episode_number);
      if (watchedSet.has(epKey)) continue;
      const savedFromHistory =
        savedProgress?.season === selectedSeason &&
        savedProgress?.episode === ep.episode_number
          ? savedProgress.progressMinutes
          : undefined;
      const savedMin = episodeProgress?.[epKey] ?? savedFromHistory ?? 0;
      const epRuntime = episodeDurations?.[epKey] || ep.runtime || defaultRuntime;
      if (epRuntime > 0 && savedMin >= Math.max(1, Math.floor(epRuntime * 0.9))) {
        onMarkEpisodeWatched(details.id, selectedSeason, ep.episode_number);
      }
    }
  }, [
    target,
    details,
    episodes,
    selectedSeason,
    episodeProgress,
    episodeDurations,
    savedProgress,
    watchedEpisodes,
    onMarkEpisodeWatched,
  ]);

  const updateSeasonScrollState = () => {
    const el = seasonsStripRef.current;
    if (!el) {
      setCanScrollSeasonsLeft(false);
      setCanScrollSeasonsRight(false);
      return;
    }
    setCanScrollSeasonsLeft(el.scrollLeft > 4);
    setCanScrollSeasonsRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  };

  useEffect(() => {
    if (!target || target.type !== 'tv' || !details) return;
    const raf = window.requestAnimationFrame(updateSeasonScrollState);
    window.addEventListener('resize', updateSeasonScrollState);
    const strip = seasonsStripRef.current;
    const onWheel = (e: WheelEvent) => {
      if (!strip || strip.scrollWidth <= strip.clientWidth) return;
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        strip.scrollLeft += e.deltaY;
      }
    };
    strip?.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', updateSeasonScrollState);
      strip?.removeEventListener('wheel', onWheel);
    };
  }, [target, details, loading]);

  useEffect(() => {
    const el = seasonsStripRef.current;
    if (!el) return;
    const activeBtn = el.querySelector<HTMLButtonElement>(`[data-season="${selectedSeason}"]`);
    if (activeBtn) {
      activeBtn.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
    }
    const timer = window.setTimeout(updateSeasonScrollState, 220);
    return () => window.clearTimeout(timer);
  }, [selectedSeason, details]);

  const scrollSeasons = (dir: 'left' | 'right') => {
    const el = seasonsStripRef.current;
    if (!el) return;
    const step = Math.max(el.clientWidth * 0.75, 220);
    el.scrollBy({ left: dir === 'left' ? -step : step, behavior: 'smooth' });
  };

  if (!target) return null;

  const title = details ? getMediaTitle(details) : '';
  const year = details ? getMediaYear(details) : '';
  const backdrop = details ? getBackdropUrl(details.backdrop_path, 'w1280') : null;
  const poster = details ? getPosterUrl(details.poster_path, 'w500') : null;
  const regularSeasons = (details?.seasons || [])
    .filter((s) => s.season_number >= 1)
    .sort((a, b) => a.season_number - b.season_number);
  const cast = details?.credits?.cast?.slice(0, 10) || [];
  const directors =
    target.type === 'movie'
      ? (details?.credits?.crew || []).filter((c) => c.job === 'Director').slice(0, 3)
      : (details?.created_by || []).slice(0, 3).map((c) => ({
          id: c.id,
          name: c.name,
          job: 'Créateur',
          profile_path: c.profile_path,
        }));
  const watchedSetMain = new Set(watchedEpisodes || []);
  const nextUnwatchedEpisodeNumber = (() => {
    if (target.type !== 'tv' || episodes.length === 0) return 1;
    const defaultRuntime = details?.episode_run_time?.[0] || 0;
    const found = episodes.find((ep) => {
      const epKey = makeEpisodeKey(selectedSeason, ep.episode_number);
      if (watchedSetMain.has(epKey)) return false;
      const savedMin = episodeProgress?.[epKey] ?? 0;
      const epRuntime = episodeDurations?.[epKey] || ep.runtime || defaultRuntime;
      if (epRuntime > 0 && savedMin >= Math.max(1, Math.floor(epRuntime * 0.9))) return false;
      return true;
    });
    return found?.episode_number || episodes[0]?.episode_number || 1;
  })();
  const recommendationsRaw = details?.recommendations?.results?.length
    ? details.recommendations.results
    : details?.similar?.results || [];
  const inSameSpirit = recommendationsRaw.slice(0, 15);
  const saved = isInWatchlist(target.type, target.id);

  const durationText =
    details?.runtime && details.runtime > 0
      ? `${Math.floor(details.runtime / 60)}h ${details.runtime % 60}min`
      : details?.number_of_seasons
        ? `${details.number_of_seasons} saison${details.number_of_seasons > 1 ? 's' : ''}`
        : '';

  const triggerPlay = (
    season = 1,
    episode = 1,
    progressMinutes?: number,
    durationMinutes?: number
  ) => {
    if (!details) return;
    onPlay({
      id: details.id,
      type: target.type,
      title,
      poster_path: details.poster_path,
      backdrop_path: details.backdrop_path,
      release_year: year,
      season,
      episode,
      progressMinutes,
      durationMinutes,
      lang: 'vf',
      isAnime: isLikelyAnime({ ...details, media_type: target.type }),
    });
  };

  return (
    <div
      ref={modalScrollRef}
      className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label={title || 'Détails du titre'}
      onClick={onClose}
    >
      <div className="min-h-full flex items-start justify-center p-0 sm:p-6 lg:p-10">
        <div
          className="relative w-full max-w-[1040px] bg-[#0c100c] sm:rounded-xl border border-[#1f271f] overflow-hidden shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="absolute top-4 right-4 z-20 h-10 w-10 rounded-full bg-black/70 border border-white/15 text-[#f3f5f1] hover:bg-black flex items-center justify-center transition-colors"
          >
            <X className="h-5 w-5" />
          </button>

          {loading && (
            <div className="py-32 flex flex-col items-center justify-center gap-3 text-[#9aa39a]">
              <Loader2 className="h-7 w-7 text-[#65c429] animate-spin" />
              <p className="text-sm">Chargement de la fiche TMDB...</p>
            </div>
          )}

          {error && (
            <div className="py-24 px-6 text-center space-y-3">
              <p className="text-base text-[#f7baba]">{error}</p>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-lg bg-[#192119] text-sm text-[#f3f5f1] hover:bg-[#232e23]"
              >
                Fermer
              </button>
            </div>
          )}

          {!loading && !error && details && (
            <>
              {/* Hero Backdrop */}
              <div className="relative h-[280px] sm:h-[380px] w-full overflow-hidden bg-[#111611]">
                {backdrop && (
                  <img
                    src={backdrop}
                    alt={title}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover object-top"
                  />
                )}
                <div
                  className="absolute inset-0 bg-gradient-to-t from-[#0c100c] via-[#0c100c]/55 to-black/25"
                  aria-hidden="true"
                />

                <div className="absolute inset-x-0 bottom-0 p-6 sm:p-8 flex items-end gap-6">
                  {poster && (
                    <img
                      src={poster}
                      alt={title}
                      referrerPolicy="no-referrer"
                      className="hidden sm:block w-[140px] aspect-[2/3] object-cover rounded-lg border border-white/15 shrink-0 shadow-xl"
                    />
                  )}

                  <div className="min-w-0 flex-1 space-y-3">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs sm:text-sm text-[#c7d0c6] tabular-nums">
                      <span>{target.type === 'tv' ? 'Série' : 'Film'}</span>
                      {year && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{year}</span>
                        </>
                      )}
                      {durationText && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{durationText}</span>
                        </>
                      )}
                      {details.vote_average > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 text-[#f3f5f1]">
                            <Star className="h-3.5 w-3.5 fill-[#e3b341] text-[#e3b341]" />
                            {details.vote_average.toFixed(1)}
                          </span>
                        </>
                      )}
                    </div>

                    <h2 className="text-2xl sm:text-4xl font-bold tracking-tight text-[#f3f5f1] leading-tight">
                      {title}
                    </h2>

                    {details.genres?.length > 0 && (
                      <p className="text-xs sm:text-sm text-[#a8b2a7]">
                        {details.genres.map((g) => g.name).join(' · ')}
                      </p>
                    )}

                    {upcomingRelease && (
                      <div className="flex flex-wrap items-center gap-2">
                        <p
                          className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-extrabold tracking-wide shadow ${
                            upcomingRelease.isUnavailable
                              ? 'bg-[#b91c1c] text-white'
                              : 'bg-[#52d11b] text-[#e10600]'
                          }`}
                        >
                          <span>
                            {upcomingRelease.isUnavailable
                              ? 'Pas de source'
                              : target.type === 'tv'
                                ? `Sortie France : ${upcomingRelease.fullLabel}`
                                : upcomingRelease.isEstimated
                                  ? `Sortie numérique France estimée : ${upcomingRelease.fullLabel}`
                                  : `Sortie numérique France : ${upcomingRelease.fullLabel}`}
                          </span>
                        </p>
                        {upcomingRelease.isUnavailable && onRequestMissing && (
                          <button
                            type="button"
                            onClick={() =>
                              onRequestMissing({
                                kind: 'media',
                                type: target.type,
                                id: details.id,
                                title,
                                posterPath: details.poster_path,
                                year,
                                isAnime: isLikelyAnime({ ...details, media_type: target.type }),
                                releaseDateFr: upcomingRelease.iso,
                              })
                            }
                            className="inline-flex items-center gap-1.5 rounded-md bg-[#1a2b16]/90 border border-[#65c429]/50 px-2.5 py-1 text-xs font-semibold text-[#8fd95d] hover:bg-[#243d1e] hover:text-white transition-colors whitespace-nowrap"
                          >
                            <Send className="h-3 w-3 shrink-0" />
                            <span>Demander l'ajout</span>
                          </button>
                        )}
                      </div>
                    )}

                    {target.type === 'movie' && camHdInfo && (
                      <div
                        title={camHdInfo.tooltip}
                        className={`inline-flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border px-2.5 py-1.5 text-xs shadow ${
                          camHdInfo.phase === 'hd'
                            ? 'border-[#2f5b26] bg-[#122010]/90'
                            : 'border-[#594b21] bg-[#1d1a10]/90'
                        }`}
                      >
                        <span
                          className={`font-bold uppercase tracking-wide ${
                            camHdInfo.phase === 'hd' ? 'text-[#74d338]' : 'text-[#e3b341]'
                          }`}
                        >
                          {camHdInfo.badgeLabel}
                        </span>
                        <span
                          className={camHdInfo.phase === 'hd' ? 'text-[#4d7544]' : 'text-[#8f8460]'}
                          aria-hidden="true"
                        >
                          ·
                        </span>
                        <span
                          className={`font-medium tabular-nums ${
                            camHdInfo.phase === 'hd' ? 'text-[#d8f3c6]' : 'text-[#f6e3a8]'
                          }`}
                        >
                          {camHdInfo.detailLabel}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Actions & Body */}
              <div className="p-6 sm:p-8 space-y-8">
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      if (savedProgress) {
                        const s = savedProgress.season || selectedSeason;
                        const epNum = savedProgress.episode || 1;
                        const epKey = makeEpisodeKey(s, epNum);
                        const matchEp =
                          s === selectedSeason
                            ? episodes.find((x) => x.episode_number === epNum)
                            : undefined;
                        const dur =
                          target.type === 'tv'
                            ? episodeDurations?.[epKey] ||
                              matchEp?.runtime ||
                              details.episode_run_time?.[0] ||
                              undefined
                            : details.runtime || undefined;
                        triggerPlay(s, epNum, savedProgress.progressMinutes, dur);
                      } else {
                        const targetEpNum =
                          target.type === 'tv' ? nextUnwatchedEpisodeNumber : 1;
                        const matchEp = episodes.find((x) => x.episode_number === targetEpNum);
                        const dur =
                          target.type === 'tv'
                            ? episodeDurations?.[makeEpisodeKey(selectedSeason, targetEpNum)] ||
                              matchEp?.runtime ||
                              details.episode_run_time?.[0] ||
                              undefined
                            : details.runtime || undefined;
                        triggerPlay(selectedSeason, targetEpNum, undefined, dur);
                      }
                    }}
                    className="inline-flex items-center gap-2 px-6 py-2.5 rounded-lg bg-[#65c429] text-[#071104] font-semibold text-sm hover:bg-[#74d338] transition-colors whitespace-nowrap shrink-0"
                  >
                    <Play className="h-4 w-4 fill-current" />
                    <span>
                      {savedProgress
                        ? target.type === 'tv'
                          ? `Reprendre S${savedProgress.season || 1} E${savedProgress.episode || 1}${savedProgress.progressMinutes ? ` · ${savedProgress.progressMinutes} min` : ''}`
                          : `Reprendre${savedProgress.progressMinutes ? ` · ${savedProgress.progressMinutes} min` : ''}`
                        : target.type === 'tv'
                          ? `Regarder S${selectedSeason} E${nextUnwatchedEpisodeNumber}`
                          : 'Regarder'}
                    </span>
                  </button>

                  {trailer && (
                    <button
                      type="button"
                      onClick={() => setTrailerOpen(true)}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-[#2a3b29] bg-[#141c13] text-sm font-medium text-[#f3f5f1] hover:border-[#65c429]/60 hover:bg-[#1a2519] transition-colors whitespace-nowrap shrink-0"
                    >
                      <PlayCircle className="h-4 w-4 text-[#65c429]" />
                      <span>
                        Bande-annonce{trailer.isFrench ? ' VF' : ' VO'}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      onToggleWatchlist({
                        id: details.id,
                        type: target.type,
                        title,
                        poster_path: details.poster_path,
                        backdrop_path: details.backdrop_path,
                        vote_average: details.vote_average,
                        release_year: year,
                        addedAt: Date.now(),
                      })
                    }
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-[#1f271f] bg-[#141a14] text-sm font-medium text-[#f3f5f1] hover:bg-[#1c241c] transition-colors whitespace-nowrap shrink-0"
                  >
                    {saved ? (
                      <>
                        <Check className="h-4 w-4 text-[#65c429]" />
                        <span>Dans ma liste</span>
                      </>
                    ) : (
                      <>
                        <Bookmark className="h-4 w-4" />
                        <span>Ma liste</span>
                      </>
                    )}
                  </button>
                </div>

                {/* Synopsis */}
                <div className="space-y-2 max-w-[72ch]">
                  {details.tagline && (
                    <p className="text-sm italic text-[#9aa39a]">{details.tagline}</p>
                  )}
                  <p className="text-sm sm:text-base leading-relaxed text-[#d7dfd6]">
                    {details.overview || 'Aucun synopsis disponible en français pour ce titre.'}
                  </p>
                </div>

                {/* Episodes for Series */}
                {target.type === 'tv' && regularSeasons.length > 0 && (() => {
                  const watchedSet = new Set(watchedEpisodes || []);
                  const seasonEpisodeNumbers = episodes.map((ep) => ep.episode_number);
                  const seasonWatchedCount = episodes.reduce(
                    (acc, ep) =>
                      acc + (watchedSet.has(makeEpisodeKey(selectedSeason, ep.episode_number)) ? 1 : 0),
                    0
                  );
                  const allSeasonWatched =
                    episodes.length > 0 && seasonWatchedCount === episodes.length;
                  const seasonProgressPct =
                    episodes.length > 0
                      ? Math.round((seasonWatchedCount / episodes.length) * 100)
                      : 0;
                  const totalWatchedCount = watchedSet.size;
                  const todayFR = getTodayFranceIso();
                  const airedEpisodes = episodes.filter((ep) => {
                    const frIso = getFranceAirDateIso(
                      ep.air_date,
                      details.origin_country,
                      details.networks
                    );
                    return Boolean(frIso && frIso <= todayFR);
                  });
                  const upcomingEpisodesCount = Math.max(0, episodes.length - airedEpisodes.length);
                  const canRequestMissingEpisodes = Boolean(
                    onRequestMissing && !loadingEpisodes && airedEpisodes.length > 0
                  );

                  return (
                    <section
                      ref={episodesSectionRef}
                      className="space-y-4 pt-4 border-t border-[#1f271f]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-baseline gap-2.5 shrink-0">
                          <h3 className="text-lg font-semibold text-[#f3f5f1]">Épisodes</h3>
                          {totalWatchedCount > 0 && (
                            <span className="text-xs text-[#8fd95d] font-medium tabular-nums">
                              {totalWatchedCount} vu{totalWatchedCount > 1 ? 's' : ''} au total
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 min-w-0 max-w-full">
                          {(canScrollSeasonsLeft || canScrollSeasonsRight) && (
                            <button
                              type="button"
                              onClick={() => scrollSeasons('left')}
                              disabled={!canScrollSeasonsLeft}
                              aria-label="Saisons précédentes"
                              className="h-8 w-8 rounded-md border border-[#1f271f] bg-[#141a14] text-[#d7dfd6] hover:bg-[#1c241c] hover:text-[#f3f5f1] disabled:opacity-30 disabled:pointer-events-none flex items-center justify-center shrink-0 transition-colors"
                            >
                              <ChevronLeft className="h-4 w-4" />
                            </button>
                          )}
                          <div
                            ref={seasonsStripRef}
                            onScroll={updateSeasonScrollState}
                            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar min-w-0 flex-1 scroll-smooth"
                          >
                            {regularSeasons.map((season) => (
                              <button
                                key={season.id}
                                data-season={season.season_number}
                                type="button"
                                onClick={() => setSelectedSeason(season.season_number)}
                                className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                                  selectedSeason === season.season_number
                                    ? 'bg-[#65c429] text-[#071104]'
                                    : 'bg-[#141a14] text-[#b4bfb3] hover:bg-[#1c241c] hover:text-[#f3f5f1]'
                                }`}
                              >
                                Saison {season.season_number}
                              </button>
                            ))}
                          </div>
                          {(canScrollSeasonsLeft || canScrollSeasonsRight) && (
                            <button
                              type="button"
                              onClick={() => scrollSeasons('right')}
                              disabled={!canScrollSeasonsRight}
                              aria-label="Saisons suivantes"
                              className="h-8 w-8 rounded-md border border-[#1f271f] bg-[#141a14] text-[#d7dfd6] hover:bg-[#1c241c] hover:text-[#f3f5f1] disabled:opacity-30 disabled:pointer-events-none flex items-center justify-center shrink-0 transition-colors"
                            >
                              <ChevronRight className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </div>

                      {!loadingEpisodes && episodes.length > 0 && (onSetSeasonWatched || canRequestMissingEpisodes) && (
                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#111710] border border-[#1f271f] px-3.5 py-2.5">
                          <div className="flex items-center gap-3 flex-1 min-w-[180px]">
                            <span className="text-xs font-medium text-[#c7d0c6] tabular-nums whitespace-nowrap">
                              {seasonWatchedCount} / {episodes.length} vus
                            </span>
                            <div className="h-1.5 flex-1 max-w-[240px] rounded-full bg-[#1e291d] overflow-hidden">
                              <div
                                className="h-full bg-[#65c429] rounded-full transition-all duration-300"
                                style={{ width: `${seasonProgressPct}%` }}
                              />
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            {canRequestMissingEpisodes && onRequestMissing && (
                              <button
                                type="button"
                                onClick={() =>
                                  onRequestMissing({
                                    kind: 'episodes',
                                    type: 'tv',
                                    id: details.id,
                                    title,
                                    posterPath: details.poster_path,
                                    year,
                                    isAnime: isLikelyAnime({ ...details, media_type: 'tv' }),
                                    season: selectedSeason,
                                    airedEpisodes,
                                    upcomingCount: upcomingEpisodesCount,
                                    originCountry: details.origin_country,
                                  })
                                }
                                title="Demander des épisodes déjà sortis en France qui manquent"
                                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium bg-[#1d1a10] text-[#e8ca74] border border-[#594b21] hover:bg-[#2a2515] hover:text-[#f6e3a8] transition-colors whitespace-nowrap shrink-0"
                              >
                                <Send className="h-3 w-3 shrink-0" />
                                <span>Épisodes manquants</span>
                              </button>
                            )}
                            {onSetSeasonWatched && (
                              <button
                                type="button"
                                onClick={() =>
                                  onSetSeasonWatched(
                                    details.id,
                                    selectedSeason,
                                    seasonEpisodeNumbers,
                                    !allSeasonWatched
                                  )
                                }
                                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                                  allSeasonWatched
                                    ? 'bg-[#1d271c] text-[#c7d0c6] hover:bg-[#273526]'
                                    : 'bg-[#65c429]/15 text-[#8fd95d] border border-[#65c429]/40 hover:bg-[#65c429]/25'
                                }`}
                              >
                                <Check className="h-3.5 w-3.5" />
                                <span>{allSeasonWatched ? 'Tout décocher' : 'Tout cocher'}</span>
                              </button>
                            )}
                          </div>
                        </div>
                      )}

                      {loadingEpisodes ? (
                        <div className="py-10 flex items-center justify-center gap-2 text-sm text-[#9aa39a]">
                          <Loader2 className="h-4 w-4 animate-spin text-[#65c429]" />
                          <span>Chargement des épisodes...</span>
                        </div>
                      ) : episodes.length === 0 ? (
                        <p className="text-sm text-[#9aa39a] py-4">
                          Aucun épisode référencé pour cette saison.
                        </p>
                      ) : (
                        <div className="divide-y divide-[#1a221a]">
                          {episodes.map((ep) => {
                            const still = ep.still_path
                              ? `https://image.tmdb.org/t/p/w300${ep.still_path}`
                              : null;
                            const epKey = makeEpisodeKey(selectedSeason, ep.episode_number);
                            const savedMinFromHistory =
                              savedProgress?.season === selectedSeason &&
                              savedProgress?.episode === ep.episode_number
                                ? savedProgress.progressMinutes
                                : undefined;
                            const savedMin =
                              episodeProgress?.[epKey] ?? savedMinFromHistory ?? 0;
                            const epRuntime =
                              episodeDurations?.[epKey] ||
                              ep.runtime ||
                              details.episode_run_time?.[0] ||
                              0;
                            const isAutoFinished =
                              epRuntime > 0 && savedMin >= Math.max(1, Math.floor(epRuntime * 0.9));
                            const isWatched = watchedSet.has(epKey) || isAutoFinished;
                            const hasResume = !isWatched && savedMin > 0;
                            const progressPct = isWatched
                              ? 100
                              : hasResume
                                ? epRuntime > 0
                                  ? Math.min(99, Math.max(4, Math.round((savedMin / epRuntime) * 100)))
                                  : 50
                                : 0;
                            const frAirIso = getFranceAirDateIso(
                              ep.air_date,
                              details.origin_country,
                              details.networks
                            );
                            const isUpcomingEp = Boolean(frAirIso && frAirIso > getTodayFranceIso());
                            const frAirLabel = frAirIso ? formatFranceDateShort(frAirIso) : null;

                            return (
                              <div
                                key={ep.id}
                                role="button"
                                tabIndex={0}
                                onClick={() =>
                                  triggerPlay(
                                    selectedSeason,
                                    ep.episode_number,
                                    hasResume ? savedMin : undefined,
                                    epRuntime || undefined
                                  )
                                }
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    triggerPlay(
                                      selectedSeason,
                                      ep.episode_number,
                                      hasResume ? savedMin : undefined,
                                      epRuntime || undefined
                                    );
                                  }
                                }}
                                className={`w-full py-3.5 flex items-center gap-3.5 text-left px-2.5 -mx-2.5 rounded-lg transition-colors cursor-pointer group ${
                                  isWatched
                                    ? 'bg-[#0f1a0d]/70 hover:bg-[#142211]'
                                    : hasResume
                                      ? 'bg-[#10180e]/50 hover:bg-[#152012]'
                                      : 'hover:bg-[#131913]'
                                }`}
                              >
                                <span
                                  className={`w-7 text-center font-mono text-sm tabular-nums shrink-0 ${
                                    isWatched || hasResume ? 'text-[#65c429]' : 'text-[#8d988c]'
                                  }`}
                                >
                                  {ep.episode_number}
                                </span>
                                <div className="relative h-16 w-28 rounded-md overflow-hidden bg-[#141a14] shrink-0 hidden sm:flex items-center justify-center">
                                  {still ? (
                                    <img
                                      src={still}
                                      alt={ep.name}
                                      loading="lazy"
                                      referrerPolicy="no-referrer"
                                      className={`h-full w-full object-cover transition-opacity ${
                                        isWatched ? 'opacity-70' : ''
                                      }`}
                                    />
                                  ) : (
                                    <Tv className="h-5 w-5 text-[#65c429]/50" />
                                  )}
                                  <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                                    <Play className="h-5 w-5 fill-[#65c429] text-[#65c429]" />
                                  </div>
                                  {progressPct > 0 && (
                                    <div className="absolute inset-x-0 bottom-0 h-1 bg-black/70">
                                      <div
                                        className="h-full bg-[#65c429] transition-all duration-300"
                                        style={{ width: `${progressPct}%` }}
                                      />
                                    </div>
                                  )}
                                </div>
                                <div className="min-w-0 flex-1 space-y-1">
                                  <div className="flex items-baseline justify-between gap-2">
                                    <div className="flex items-baseline gap-2 min-w-0">
                                      <p
                                        className={`text-sm font-semibold transition-colors truncate ${
                                          isWatched
                                            ? 'text-[#b7c8b4] group-hover:text-[#65c429]'
                                            : 'text-[#f3f5f1] group-hover:text-[#65c429]'
                                        }`}
                                      >
                                        {ep.name || `Épisode ${ep.episode_number}`}
                                      </p>
                                      {!isWatched &&
                                        totalWatchedCount > 0 &&
                                        ep.episode_number === nextUnwatchedEpisodeNumber && (
                                          <span className="text-[11px] font-semibold text-[#8fd95d] shrink-0">
                                            À suivre
                                          </span>
                                        )}
                                    </div>
                                    <div className="flex items-center gap-2 shrink-0">
                                      {hasResume && (
                                        <span className="text-[11px] font-medium text-[#8fd95d] tabular-nums">
                                          Reprendre · {savedMin} min
                                        </span>
                                      )}
                                      {epRuntime > 0 && (
                                        <span className="text-xs text-[#8d988c] font-mono tabular-nums">
                                          {hasResume ? `/ ${epRuntime} min` : `${epRuntime} min`}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                  {frAirLabel && (
                                    <p
                                      className={`text-[11px] font-medium tabular-nums ${
                                        isUpcomingEp
                                          ? 'inline-flex items-center gap-1 rounded bg-[#52d11b] px-1.5 py-0.5 font-bold text-[#e10600]'
                                          : 'text-[#7e8a7d]'
                                      }`}
                                    >
                                      {isUpcomingEp
                                        ? `Sortie France : ${frAirLabel}`
                                        : `Diffusé en France : ${frAirLabel}`}
                                    </p>
                                  )}
                                  {ep.overview && (
                                    <p className="text-xs text-[#9aa39a] line-clamp-2 leading-relaxed">
                                      {ep.overview}
                                    </p>
                                  )}
                                  {progressPct > 0 && (
                                    <div className="flex items-center gap-2.5 pt-1">
                                      <div className="h-1.5 flex-1 max-w-[280px] rounded-full bg-[#1e291d] overflow-hidden">
                                        <div
                                          className="h-full bg-[#65c429] rounded-full transition-all duration-300"
                                          style={{ width: `${progressPct}%` }}
                                        />
                                      </div>
                                      <span className="text-[11px] font-medium text-[#8fd95d] tabular-nums shrink-0">
                                        {isWatched
                                          ? 'Vu'
                                          : epRuntime > 0
                                            ? `${savedMin} / ${epRuntime} min (${progressPct}%)`
                                            : `${savedMin} min`}
                                      </span>
                                    </div>
                                  )}
                                </div>
                                {onToggleEpisodeWatched && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onToggleEpisodeWatched(
                                        details.id,
                                        selectedSeason,
                                        ep.episode_number
                                      );
                                    }}
                                    aria-label={
                                      isWatched
                                        ? `Marquer S${selectedSeason} E${ep.episode_number} comme non vu`
                                        : `Marquer S${selectedSeason} E${ep.episode_number} comme vu`
                                    }
                                    title={isWatched ? 'Vu (cliquer pour décocher)' : 'Marquer comme vu'}
                                    className={`h-8 w-8 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
                                      isWatched
                                        ? 'bg-[#65c429] border-[#65c429] text-[#071104] hover:bg-[#74d338]'
                                        : 'bg-[#141a14] border-[#2c382c] text-[#7c877b] hover:border-[#65c429] hover:text-[#65c429]'
                                    }`}
                                  >
                                    <Check className="h-4 w-4" strokeWidth={isWatched ? 3 : 2} />
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </section>
                  );
                })()}

                {/* Casting & Réalisateur / Créateur cliquables */}
                {(directors.length > 0 || cast.length > 0) && (
                  <section className="space-y-4 pt-4 border-t border-[#1f271f]">
                    <div className="flex items-baseline justify-between gap-2">
                      <h3 className="text-lg font-semibold text-[#f3f5f1]">Distribution</h3>
                      <span className="text-xs text-[#8d988c]">
                        Cliquez pour voir la filmographie
                      </span>
                    </div>

                    {directors.length > 0 && (
                      <div className="flex flex-wrap gap-2.5">
                        {directors.map((dir) => {
                          const dirPhoto = getProfileUrl(dir.profile_path, 'w185');
                          return (
                            <button
                              key={`dir-${dir.id}`}
                              type="button"
                              onClick={() => setSelectedPerson({ id: dir.id, name: dir.name })}
                              className="inline-flex items-center gap-2.5 pr-3.5 pl-1.5 py-1.5 rounded-xl bg-[#111710] border border-[#1f2b1e] hover:border-[#65c429]/60 hover:bg-[#161f15] transition-colors text-left"
                            >
                              <div className="h-9 w-9 rounded-lg overflow-hidden bg-[#172017] shrink-0 flex items-center justify-center">
                                {dirPhoto ? (
                                  <img
                                    src={dirPhoto}
                                    alt={dir.name}
                                    loading="lazy"
                                    referrerPolicy="no-referrer"
                                    className="h-full w-full object-cover object-top"
                                  />
                                ) : (
                                  <User className="h-4 w-4 text-[#65c429]/60" />
                                )}
                              </div>
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-[#f3f5f1] truncate">
                                  {dir.name}
                                </p>
                                <p className="text-[11px] text-[#8fd95d]">
                                  {target.type === 'tv' ? 'Créateur' : 'Réalisateur'}
                                </p>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {cast.length > 0 && (
                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
                        {cast.map((member) => {
                          const memberPhoto = getProfileUrl(member.profile_path, 'w185');
                          return (
                            <button
                              key={member.id}
                              type="button"
                              onClick={() =>
                                setSelectedPerson({ id: member.id, name: member.name })
                              }
                              className="group flex items-center gap-2.5 p-2 rounded-xl bg-[#101510] border border-[#1d261d] hover:border-[#65c429]/55 hover:bg-[#151d14] transition-colors text-left min-w-0"
                            >
                              <div className="h-11 w-11 rounded-lg overflow-hidden bg-[#161e16] shrink-0 flex items-center justify-center">
                                {memberPhoto ? (
                                  <img
                                    src={memberPhoto}
                                    alt={member.name}
                                    loading="lazy"
                                    referrerPolicy="no-referrer"
                                    className="h-full w-full object-cover object-top"
                                  />
                                ) : (
                                  <User className="h-4 w-4 text-[#65c429]/50" />
                                )}
                              </div>
                              <div className="min-w-0 space-y-0.5">
                                <p className="text-xs font-semibold text-[#f3f5f1] group-hover:text-[#7be03e] truncate transition-colors">
                                  {member.name}
                                </p>
                                <p className="text-[11px] text-[#9aa39a] truncate">
                                  {member.character}
                                </p>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </section>
                )}

                {/* Par où commencer */}
                {((target.type === 'movie' && collectionParts.length >= 2) ||
                  (target.type === 'tv' && (franchiseTv.length >= 2 || regularSeasons.length >= 2))) && (
                  <section className="space-y-4 pt-4 border-t border-[#1f271f]">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <h3 className="text-lg font-semibold text-[#f3f5f1]">
                        Par où commencer
                      </h3>
                      {target.type === 'movie' && collectionName ? (
                        <span className="text-xs text-[#8d988c]">{collectionName}</span>
                      ) : target.type === 'tv' && franchiseTv.length >= 2 ? (
                        <span className="text-xs text-[#8d988c]">Ordre chronologique</span>
                      ) : (
                        <span className="text-xs text-[#8d988c]">Ordre des saisons</span>
                      )}
                    </div>

                    {target.type === 'movie' && collectionParts.length >= 2 ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {collectionParts.map((part, idx) => {
                          const isCurrent = part.id === details.id;
                          const partTitle = getMediaTitle(part);
                          const partYear = getMediaYear(part);
                          const thumb = getPosterUrl(part.poster_path, 'w342');
                          return (
                            <button
                              key={part.id}
                              type="button"
                              onClick={() => {
                                if (!isCurrent) onSelectMedia('movie', part.id);
                              }}
                              className={`w-full p-2.5 rounded-xl border flex items-center gap-3 text-left transition-colors ${
                                isCurrent
                                  ? 'bg-[#121c10] border-[#65c429]/60 cursor-default'
                                  : 'bg-[#101510] border-[#1f271f] hover:border-[#3d523a] hover:bg-[#151c14]'
                              }`}
                            >
                              <span
                                className={`h-7 w-7 rounded-lg text-xs font-bold tabular-nums flex items-center justify-center shrink-0 ${
                                  isCurrent
                                    ? 'bg-[#65c429] text-[#071104]'
                                    : 'bg-[#192219] text-[#c7d0c6]'
                                }`}
                              >
                                {idx + 1}
                              </span>
                              <div className="h-14 w-10 rounded-md overflow-hidden bg-[#151c15] border border-[#1f271f] shrink-0 flex items-center justify-center">
                                {thumb ? (
                                  <img
                                    src={thumb}
                                    alt={partTitle}
                                    loading="lazy"
                                    referrerPolicy="no-referrer"
                                    className="h-full w-full object-cover"
                                  />
                                ) : (
                                  <Film className="h-4 w-4 text-[#65c429]/60" />
                                )}
                              </div>
                              <div className="min-w-0 flex-1 space-y-0.5">
                                <p className="text-sm font-semibold text-[#f3f5f1] truncate">
                                  {partTitle}
                                </p>
                                <p className="text-xs tabular-nums text-[#9aa39a]">
                                  {partYear || '—'}
                                  {isCurrent && (
                                    <span className="text-[#65c429] font-medium">
                                      {' · Tu es ici'}
                                    </span>
                                  )}
                                </p>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    ) : target.type === 'tv' && franchiseTv.length >= 2 ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {franchiseTv.map((entry, idx) => {
                          const isCurrent = entry.id === details.id;
                          const entryTitle = getMediaTitle(entry);
                          const entryYear = getMediaYear(entry);
                          const thumb = getPosterUrl(entry.poster_path, 'w342');
                          return (
                            <button
                              key={entry.id}
                              type="button"
                              onClick={() => {
                                if (!isCurrent) onSelectMedia('tv', entry.id);
                              }}
                              className={`w-full p-2.5 rounded-xl border flex items-center gap-3 text-left transition-colors ${
                                isCurrent
                                  ? 'bg-[#121c10] border-[#65c429]/60 cursor-default'
                                  : 'bg-[#101510] border-[#1f271f] hover:border-[#3d523a] hover:bg-[#151c14]'
                              }`}
                            >
                              <span
                                className={`h-7 w-7 rounded-lg text-xs font-bold tabular-nums flex items-center justify-center shrink-0 ${
                                  isCurrent
                                    ? 'bg-[#65c429] text-[#071104]'
                                    : 'bg-[#192219] text-[#c7d0c6]'
                                }`}
                              >
                                {idx + 1}
                              </span>
                              <div className="h-14 w-10 rounded-md overflow-hidden bg-[#151c15] border border-[#1f271f] shrink-0 flex items-center justify-center">
                                {thumb ? (
                                  <img
                                    src={thumb}
                                    alt={entryTitle}
                                    loading="lazy"
                                    referrerPolicy="no-referrer"
                                    className="h-full w-full object-cover"
                                  />
                                ) : (
                                  <Tv className="h-4 w-4 text-[#65c429]/60" />
                                )}
                              </div>
                              <div className="min-w-0 flex-1 space-y-0.5">
                                <p className="text-sm font-semibold text-[#f3f5f1] truncate">
                                  {entryTitle}
                                </p>
                                <p className="text-xs tabular-nums text-[#9aa39a]">
                                  {entryYear || '—'}
                                  {isCurrent && (
                                    <span className="text-[#65c429] font-medium">
                                      {' · Tu es ici'}
                                    </span>
                                  )}
                                </p>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {regularSeasons.map((season, idx) => {
                          const isCurrent = season.season_number === selectedSeason;
                          const seasonYear = season.air_date ? season.air_date.slice(0, 4) : '';
                          const thumb = getPosterUrl(
                            season.poster_path || details.poster_path,
                            'w342'
                          );
                          return (
                            <button
                              key={season.id}
                              type="button"
                              onClick={() => {
                                setSelectedSeason(season.season_number);
                                episodesSectionRef.current?.scrollIntoView({
                                  behavior: 'smooth',
                                  block: 'start',
                                });
                              }}
                              className={`w-full p-2.5 rounded-xl border flex items-center gap-3 text-left transition-colors ${
                                isCurrent
                                  ? 'bg-[#121c10] border-[#65c429]/60'
                                  : 'bg-[#101510] border-[#1f271f] hover:border-[#3d523a] hover:bg-[#151c14]'
                              }`}
                            >
                              <span
                                className={`h-7 w-7 rounded-lg text-xs font-bold tabular-nums flex items-center justify-center shrink-0 ${
                                  isCurrent
                                    ? 'bg-[#65c429] text-[#071104]'
                                    : 'bg-[#192219] text-[#c7d0c6]'
                                }`}
                              >
                                {idx + 1}
                              </span>
                              <div className="h-14 w-10 rounded-md overflow-hidden bg-[#151c15] border border-[#1f271f] shrink-0 flex items-center justify-center">
                                {thumb ? (
                                  <img
                                    src={thumb}
                                    alt={season.name}
                                    loading="lazy"
                                    referrerPolicy="no-referrer"
                                    className="h-full w-full object-cover"
                                  />
                                ) : (
                                  <Tv className="h-4 w-4 text-[#65c429]/60" />
                                )}
                              </div>
                              <div className="min-w-0 flex-1 space-y-0.5">
                                <p className="text-sm font-semibold text-[#f3f5f1] truncate">
                                  {season.name || `Saison ${season.season_number}`}
                                </p>
                                <p className="text-xs tabular-nums text-[#9aa39a]">
                                  {seasonYear || `${season.episode_count} ép.`}
                                  {isCurrent && (
                                    <span className="text-[#65c429] font-medium">
                                      {' · Tu es ici'}
                                    </span>
                                  )}
                                </p>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </section>
                )}

                {/* Dans le même esprit */}
                {inSameSpirit.length > 0 && (
                  <div className="pt-4 border-t border-[#1f271f]">
                    <MediaRow
                      key={`spirit-${target.type}-${target.id}`}
                      title="Dans le même esprit"
                      items={inSameSpirit}
                      fallbackType={target.type}
                      onSelect={(t, id) => onSelectMedia(t, id)}
                      watchedEpisodesMap={watchedEpisodesMap}
                    />
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Lecteur Bande-annonce YouTube intégré */}
      {trailerOpen && trailer && (
        <div
          className="fixed inset-0 z-[80] bg-black/90 backdrop-blur-md flex items-center justify-center p-4 sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-label={`Bande-annonce de ${title}`}
          onClick={(e) => {
            e.stopPropagation();
            setTrailerOpen(false);
          }}
        >
          <div
            className="relative w-full max-w-4xl rounded-2xl overflow-hidden bg-black border border-[#2a3b29] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 px-4 py-3 bg-[#0e140e] border-b border-[#1f2a1e]">
              <p className="text-sm font-semibold text-[#f3f5f1] truncate">
                {trailer.video.name || `Bande-annonce — ${title}`}
                <span className="ml-2 text-xs font-mono text-[#8fd95d]">
                  {trailer.isFrench ? 'VF' : 'VO'}
                </span>
              </p>
              <button
                type="button"
                onClick={() => setTrailerOpen(false)}
                aria-label="Fermer la bande-annonce"
                className="h-8 w-8 rounded-lg bg-[#182118] text-[#c7d0c6] hover:text-white hover:bg-[#223021] flex items-center justify-center shrink-0"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="aspect-video w-full bg-black">
              <iframe
                src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(trailer.video.key)}?autoplay=1&rel=0`}
                title={trailer.video.name || `Bande-annonce ${title}`}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
                className="h-full w-full border-0"
              />
            </div>
          </div>
        </div>
      )}

      {/* Filmographie d'un acteur / réalisateur / créateur */}
      <PersonFilmographyModal
        personId={selectedPerson?.id ?? null}
        personName={selectedPerson?.name}
        onClose={() => setSelectedPerson(null)}
        onSelectMedia={(t, id) => onSelectMedia(t, id)}
        watchedEpisodesMap={watchedEpisodesMap}
      />
    </div>
  );
}
