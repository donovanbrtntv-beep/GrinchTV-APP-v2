import { Check, Film, Play, Star, Tv, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  AVAILABILITY_UPDATED_EVENT,
  type MovieCamHdEstimate,
  resolveMovieCamHdEstimate,
  resolveUpcomingFranceRelease,
  shouldCheckUpcomingRelease,
  type UpcomingReleaseInfo,
} from '../lib/releaseDates';
import {
  getMediaTitle,
  getMediaType,
  getMediaYear,
  getPosterUrl,
  getWatchedSummary,
} from '../lib/tmdb';
import type { MediaType, TmdbMedia } from '../types';

interface MediaCardProps {
  item: TmdbMedia;
  fallbackType?: MediaType;
  onSelect: (type: MediaType, id: number) => void;
  onQuickPlay?: (item: TmdbMedia, type: MediaType) => void;
  onRemove?: () => void;
  subtitleOverride?: string;
  watchedKeys?: string[];
}

export function MediaCard({
  item,
  fallbackType = 'movie',
  onSelect,
  onQuickPlay,
  onRemove,
  subtitleOverride,
  watchedKeys,
}: MediaCardProps) {
  const [imgError, setImgError] = useState(false);
  const [upcomingRelease, setUpcomingRelease] = useState<UpcomingReleaseInfo | null>(null);
  const [camHdInfo, setCamHdInfo] = useState<MovieCamHdEstimate | null>(null);
  const type = getMediaType(item, fallbackType);
  const title = getMediaTitle(item);
  const year = getMediaYear(item);
  const posterUrl = !imgError ? getPosterUrl(item.poster_path, 'w500') : null;
  const rating = item.vote_average > 0 ? item.vote_average.toFixed(1) : null;
  const watchedSummary = type === 'tv' ? getWatchedSummary(watchedKeys) : null;

  useEffect(() => {
    setUpcomingRelease(null);
    if (!shouldCheckUpcomingRelease(item, type)) return;
    let cancelled = false;
    resolveUpcomingFranceRelease(item, type).then((info) => {
      if (!cancelled) setUpcomingRelease(info);
    });
    const onAvailUpdate = (ev: Event) => {
      const detail = (ev as CustomEvent<{ type?: MediaType; id?: number; available?: boolean }>)
        .detail;
      if (detail?.available && detail.type === type && detail.id === item.id) {
        setUpcomingRelease(null);
      }
    };
    window.addEventListener(AVAILABILITY_UPDATED_EVENT, onAvailUpdate);
    return () => {
      cancelled = true;
      window.removeEventListener(AVAILABILITY_UPDATED_EVENT, onAvailUpdate);
    };
  }, [item.id, item.release_date, item.first_air_date, type]);

  useEffect(() => {
    setCamHdInfo(null);
    if (type !== 'movie') return;
    let cancelled = false;
    resolveMovieCamHdEstimate(item).then((info) => {
      if (!cancelled) setCamHdInfo(info);
    });
    return () => {
      cancelled = true;
    };
  }, [item.id, item.release_date, type]);

  const ribbonTooltip = upcomingRelease
    ? upcomingRelease.isUnavailable
      ? 'Aucune source disponible (sortie France et numérique passée)'
      : type === 'tv'
        ? `Sortie France : ${upcomingRelease.fullLabel}`
        : upcomingRelease.isEstimated
          ? `Sortie numérique France estimée : ${upcomingRelease.fullLabel}`
          : `Sortie numérique France : ${upcomingRelease.fullLabel}`
    : camHdInfo
      ? `${camHdInfo.badgeLabel} · ${camHdInfo.detailLabel}`
      : undefined;

  return (
    <article className="group flex flex-col gap-2.5 w-full min-w-0">
      <div
        className="relative aspect-[2/3] w-full overflow-hidden rounded-lg bg-[#121712] border border-[#1f271f] transition-transform duration-200 ease-out group-hover:-translate-y-1 group-focus-within:-translate-y-1 group-focus-within:ring-[3px] group-focus-within:ring-[#7be03e] group-focus-within:border-[#7be03e] group-focus-within:shadow-[0_0_24px_rgba(123,224,62,0.42)]"
        title={ribbonTooltip}
      >
        <button
          data-tv-card=""
          type="button"
          onClick={() => onSelect(type, item.id)}
          className="block h-full w-full text-left"
          aria-label={`Ouvrir ${title}`}
        >
          {posterUrl ? (
            <img
              src={posterUrl}
              alt={title}
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() => setImgError(true)}
              className="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.03]"
            />
          ) : (
            <div className="h-full w-full flex flex-col items-center justify-center gap-3 p-4 text-center bg-gradient-to-br from-[#141d12] via-[#0d120c] to-[#090c09]">
              {type === 'tv' ? (
                <Tv className="h-7 w-7 text-[#65c429]/70" />
              ) : (
                <Film className="h-7 w-7 text-[#65c429]/70" />
              )}
              <span className="text-xs font-medium text-[#b8c2b7] line-clamp-3">
                {title}
              </span>
            </div>
          )}

          <div
            className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-transparent opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-200"
            aria-hidden="true"
          />
        </button>

        {/* Bandeau diagonal pour sorties numériques / France à venir ou 'Pas de source' */}
        {upcomingRelease && (
          <div
            aria-label={ribbonTooltip}
            className={`pointer-events-none select-none absolute top-[24px] -right-[46px] z-[6] w-[164px] rotate-45 border-y py-[4px] text-center shadow-[0_3px_10px_rgba(0,0,0,0.45)] ${
              upcomingRelease.isUnavailable
                ? 'bg-[#b91c1c] border-[#7f1d1d]/80'
                : 'bg-[#52d11b] border-[#3aa60d]/70'
            }`}
          >
            <span
              className={`block leading-none tabular-nums ${
                upcomingRelease.isUnavailable
                  ? 'text-[9.5px] font-extrabold uppercase tracking-[0.04em] text-white'
                  : 'text-[11px] font-black tracking-[0.06em] text-[#e10600]'
              }`}
            >
              {upcomingRelease.ribbonLabel}
            </span>
          </div>
        )}

        {/* Badge discret qualité sur l'affiche des films récents (CAM ou HD confirmé sur HeiwaStream) */}
        {!upcomingRelease && camHdInfo && (camHdInfo.phase === 'cam' || camHdInfo.phase === 'mixed' || (camHdInfo.phase === 'hd' && camHdInfo.confirmed)) && (
          <div
            title={`${camHdInfo.badgeLabel} · ${camHdInfo.detailLabel} (${camHdInfo.tooltip})`}
            className={`pointer-events-none select-none absolute top-2 left-2 z-[6] rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider shadow ${
              camHdInfo.phase === 'hd'
                ? 'border-[#65c429]/60 bg-[#10200d]/90 text-[#8fd95d]'
                : 'border-[#e3b341]/60 bg-[#1d1a10]/90 text-[#f6e3a8]'
            }`}
          >
            {camHdInfo.phase === 'hd' ? 'HD' : camHdInfo.phase === 'mixed' ? 'HD/CAM' : 'CAM'}
          </div>
        )}

        {/* Suivi discret affiché directement sur l'affiche des séries & animes commencés */}
        {watchedSummary && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[5] bg-gradient-to-t from-black/95 via-black/75 to-transparent px-2.5 pt-7 pb-2">
            <div className="flex items-center justify-between gap-1.5 text-[11px] font-medium tabular-nums">
              <span className="inline-flex items-center gap-1 text-[#8fd95d] truncate">
                <Check className="h-3 w-3 shrink-0" strokeWidth={2.5} />
                {watchedSummary.count} vu{watchedSummary.count > 1 ? 's' : ''}
              </span>
              <span className="font-mono text-[10px] text-[#f3f5f1] shrink-0">
                Suiv. {watchedSummary.nextLabel}
              </span>
            </div>
          </div>
        )}

        {onRemove && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRemove();
            }}
            aria-label={`Retirer ${title}`}
            title="Retirer de la liste"
            className={`absolute top-2 ${upcomingRelease ? 'left-2' : 'right-2'} z-10 h-7 w-7 rounded-full bg-black/75 backdrop-blur-sm border border-white/15 text-white/90 flex items-center justify-center shadow-md opacity-90 sm:opacity-70 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 hover:bg-[#d9383a] hover:border-[#d9383a] hover:text-white transition-all duration-150`}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}

        {onQuickPlay && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onQuickPlay(item, type);
            }}
            aria-label={`Regarder ${title}`}
            className={`absolute right-3 z-10 h-10 w-10 rounded-full bg-[#65c429] text-[#071104] flex items-center justify-center shadow-lg opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 group-focus-within:opacity-100 group-focus-within:translate-y-0 hover:bg-[#74d338] transition-all duration-200 ${
              watchedSummary ? 'bottom-10' : 'bottom-3'
            }`}
          >
            <Play className="h-4 w-4 fill-current ml-0.5" />
          </button>
        )}
      </div>

      <div
        onClick={() => onSelect(type, item.id)}
        className="cursor-pointer text-left min-w-0 flex flex-col gap-0.5"
      >
        <h3 className="text-sm font-semibold text-[#f3f5f1] truncate group-hover:text-[#65c429] group-focus-within:text-[#7be03e] transition-colors">
          {title}
        </h3>
        <div className="flex items-center gap-1.5 text-xs text-[#9aa39a] tabular-nums truncate">
          {subtitleOverride ? (
            <span>{subtitleOverride}</span>
          ) : (
            <>
              <span>{type === 'tv' ? 'Série' : 'Film'}</span>
              {year && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{year}</span>
                </>
              )}
              {rating && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-0.5 text-[#d7dfd6]">
                    <Star className="h-3 w-3 fill-[#e3b341] text-[#e3b341]" />
                    {rating}
                  </span>
                </>
              )}
            </>
          )}
        </div>
      </div>
    </article>
  );
}
