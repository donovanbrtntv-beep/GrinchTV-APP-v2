import { Bookmark, Check, ChevronLeft, ChevronRight, Info, Play, Star } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  getBackdropUrl,
  getMediaTitle,
  getMediaType,
  getMediaYear,
  getPosterUrl,
  HERO_FALLBACK_IMAGE,
} from '../lib/tmdb';
import type { MediaType, TmdbMedia, WatchlistItem } from '../types';

interface HeroCarouselProps {
  items: TmdbMedia[];
  isInWatchlist: (type: MediaType, id: number) => boolean;
  onQuickPlay: (item: TmdbMedia, type: MediaType) => void;
  onSelectDetail: (type: MediaType, id: number) => void;
  onToggleWatchlist: (item: WatchlistItem) => void;
  onOpenTv: () => void;
}

const AUTO_ADVANCE_MS = 3500;

export function HeroCarousel({
  items,
  isInWatchlist,
  onQuickPlay,
  onSelectDetail,
  onToggleWatchlist,
  onOpenTv,
}: HeroCarouselProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);

  const count = items.length;
  const safeIndex = count > 0 ? activeIndex % count : 0;

  useEffect(() => {
    if (count <= 1 || paused) return;
    const timer = window.setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % count);
    }, AUTO_ADVANCE_MS);
    return () => window.clearInterval(timer);
  }, [count, paused]);

  const goPrev = () => {
    if (count <= 1) return;
    setActiveIndex((prev) => (prev - 1 + count) % count);
  };

  const goNext = () => {
    if (count <= 1) return;
    setActiveIndex((prev) => (prev + 1) % count);
  };

  const current = count > 0 ? items[safeIndex] : null;
  const currentType = current ? getMediaType(current, 'movie') : 'movie';
  const currentTitle = current ? getMediaTitle(current) : 'GrinchTV';
  const currentYear = current ? getMediaYear(current) : '';
  const currentSaved = current ? isInWatchlist(currentType, current.id) : false;

  return (
    <section
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      className="relative min-h-[560px] lg:min-h-[660px] w-full flex items-end overflow-hidden group"
      aria-roledescription="carrousel"
      aria-label="Tendances du moment"
    >
      {/* Crossfading Backdrop Layers + Readability Gradients fading smoothly to transparent at the bottom so pines are never cut off */}
      <div
        className="absolute inset-0 [mask-image:linear-gradient(to_bottom,black_55%,transparent_100%)] pointer-events-none"
        aria-hidden="true"
      >
        {count > 0 ? (
          items.map((item, idx) => {
            const url =
              getBackdropUrl(item.backdrop_path, 'original') ||
              getPosterUrl(item.poster_path, 'w780') ||
              HERO_FALLBACK_IMAGE;
            const isActive = idx === safeIndex;
            return (
              <img
                key={`hero-bg-${item.media_type || 'm'}-${item.id}`}
                src={url}
                alt={isActive ? currentTitle : ''}
                aria-hidden={!isActive}
                referrerPolicy="no-referrer"
                className={`absolute inset-0 h-full w-full object-cover object-top transition-opacity duration-500 ease-in-out ${
                  isActive ? 'opacity-100' : 'opacity-0 pointer-events-none'
                }`}
              />
            );
          })
        ) : (
          <img
            src={HERO_FALLBACK_IMAGE}
            alt="GrinchTV"
            referrerPolicy="no-referrer"
            className="absolute inset-0 h-full w-full object-cover object-top"
          />
        )}

        <div
          className="absolute inset-0 bg-gradient-to-t from-[#070907]/90 via-[#070907]/45 to-[#070907]/35"
          aria-hidden="true"
        />
        <div
          className="absolute inset-0 bg-gradient-to-r from-[#070907]/95 via-[#070907]/45 to-transparent"
          aria-hidden="true"
        />
      </div>

      {/* Left / Right Navigation Arrows */}
      {count > 1 && (
        <>
          <button
            type="button"
            onClick={goPrev}
            aria-label="Tendance précédente"
            className="hidden sm:flex absolute left-4 lg:left-6 top-1/2 -translate-y-1/2 z-20 h-11 w-11 rounded-full bg-black/45 backdrop-blur-sm border border-white/15 text-[#f3f5f1] hover:bg-black/75 hover:border-[#65c429]/60 hover:text-[#7be03e] items-center justify-center opacity-0 group-hover:opacity-100 focus:opacity-100 transition-all"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={goNext}
            aria-label="Tendance suivante"
            className="hidden sm:flex absolute right-4 lg:right-6 top-1/2 -translate-y-1/2 z-20 h-11 w-11 rounded-full bg-black/45 backdrop-blur-sm border border-white/15 text-[#f3f5f1] hover:bg-black/75 hover:border-[#65c429]/60 hover:text-[#7be03e] items-center justify-center opacity-0 group-hover:opacity-100 focus:opacity-100 transition-all"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        </>
      )}

      {/* Slide Content */}
      <div className="relative z-10 mx-auto w-full max-w-[1440px] px-4 sm:px-6 lg:px-10 pt-28 pb-14 lg:pb-16">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-6">
          <div className="max-w-2xl space-y-5">
            {current && (
              <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm font-medium text-[#d7dfd6] tabular-nums">
                <span className="text-[#7be03e] font-semibold">
                  #{safeIndex + 1} Tendance
                </span>
                <span aria-hidden="true">·</span>
                <span>{currentType === 'tv' ? 'Série' : 'Film'}</span>
                {currentYear && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{currentYear}</span>
                  </>
                )}
                {current.vote_average > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1">
                      <Star className="h-3.5 w-3.5 fill-[#e3b341] text-[#e3b341]" />
                      {current.vote_average.toFixed(1)}
                    </span>
                  </>
                )}
              </div>
            )}

            <h1 className="text-4xl sm:text-5xl lg:text-6xl font-bold tracking-tight text-[#f3f5f1] leading-[1.06]">
              {current ? currentTitle : 'Tout le cinéma, les séries et la TV en direct'}
            </h1>

            <p className="text-sm sm:text-base text-[#c5cfc4] leading-relaxed line-clamp-3 max-w-[62ch]">
              {current?.overview ||
                'Parcourez le catalogue complet TMDB, regardez films et séries en VF ou VOSTFR, et zappez sur vos chaînes IPTV avec guide EPG intégré.'}
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              {current ? (
                <>
                  <button
                    type="button"
                    onClick={() => onQuickPlay(current, currentType)}
                    className="inline-flex items-center gap-2 px-6 py-3 rounded-lg bg-[#65c429] text-[#071104] text-sm font-semibold hover:bg-[#74d338] transition-colors whitespace-nowrap shrink-0"
                  >
                    <Play className="h-4 w-4 fill-current" />
                    <span>Regarder</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onSelectDetail(currentType, current.id)}
                    className="inline-flex items-center gap-2 px-5 py-3 rounded-lg bg-white/10 backdrop-blur-sm border border-white/15 text-[#f3f5f1] text-sm font-medium hover:bg-white/15 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Info className="h-4 w-4" />
                    <span>Détails</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      onToggleWatchlist({
                        id: current.id,
                        type: currentType,
                        title: currentTitle,
                        poster_path: current.poster_path,
                        backdrop_path: current.backdrop_path,
                        vote_average: current.vote_average,
                        release_year: currentYear,
                        addedAt: Date.now(),
                      })
                    }
                    aria-label={currentSaved ? 'Retirer de ma liste' : 'Ajouter à ma liste'}
                    className="h-11 w-11 rounded-lg bg-white/10 backdrop-blur-sm border border-white/15 text-[#f3f5f1] hover:bg-white/15 flex items-center justify-center transition-colors shrink-0"
                  >
                    {currentSaved ? (
                      <Check className="h-4 w-4 text-[#65c429]" />
                    ) : (
                      <Bookmark className="h-4 w-4" />
                    )}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={onOpenTv}
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-lg bg-[#65c429] text-[#071104] text-sm font-semibold hover:bg-[#74d338] transition-colors whitespace-nowrap shrink-0"
                >
                  <Play className="h-4 w-4 fill-current" />
                  <span>Ouvrir la TV en direct</span>
                </button>
              )}
            </div>
          </div>

          {/* Slide Pagination Indicators */}
          {count > 1 && (
            <div
              className="flex flex-wrap items-center gap-1.5 sm:pb-2 shrink-0 max-w-full"
              role="tablist"
              aria-label="Choisir une tendance"
            >
              {items.map((item, idx) => {
                const isActive = idx === safeIndex;
                return (
                  <button
                    key={`hero-dot-${item.media_type || 'm'}-${item.id}`}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    aria-label={`Afficher ${getMediaTitle(item)}`}
                    onClick={() => setActiveIndex(idx)}
                    className={`h-1.5 rounded-full transition-all duration-300 ${
                      isActive
                        ? 'w-7 bg-[#65c429]'
                        : 'w-2 bg-white/30 hover:bg-white/60'
                    }`}
                  />
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
