import { CalendarClock, Play, Star } from 'lucide-react';
import { useMemo } from 'react';
import {
  EpgGuideMap,
  formatEpgTime,
  getChannelEpg,
  getChannelEpgLogo,
  getChannelEveningPrograms,
} from '../lib/iptv';
import { sortStreamsByHealth } from '../lib/streamHealth';
import { LiveEpgBar } from './LiveEpgBar';
import type { IptvChannel } from '../types';

interface TvTonightGuideProps {
  channels: IptvChannel[];
  epgGuide: EpgGuideMap | null;
  loadingEpg: boolean;
  favorites: string[];
  nowTick: number;
  visibleLimit: number;
  getDelayMs?: (channelId: string, fallbackUrl?: string) => number;
  onSelectChannel: (ch: IptvChannel) => void;
  onToggleFavorite: (channelId: string) => void;
  onLoadMore: () => void;
}

export function TvTonightGuide({
  channels,
  epgGuide,
  loadingEpg,
  favorites,
  nowTick,
  visibleLimit,
  getDelayMs,
  onSelectChannel,
  onToggleFavorite,
  onLoadMore,
}: TvTonightGuideProps) {
  const rows = useMemo(() => {
    const list = channels.map((ch) => {
      const primaryUrl =
        ch.streams && ch.streams.length > 0
          ? sortStreamsByHealth(ch.streams)[0]?.url || ch.url
          : ch.url;
      const delayMs = getDelayMs ? getDelayMs(ch.id, primaryUrl) : 0;
      const effectiveNow = nowTick - delayMs;
      return {
        ch,
        isFav: favorites.includes(ch.id),
        delayMs,
        epg: getChannelEpg(ch, epgGuide, effectiveNow),
        evening: getChannelEveningPrograms(ch, epgGuide, effectiveNow),
        fallbackLogo: getChannelEpgLogo(ch, epgGuide),
      };
    });

    // Put favorites first, then channels with EPG programs, preserving Bouygues order inside each bucket
    return list.sort((a, b) => {
      if (a.isFav !== b.isFav) return a.isFav ? -1 : 1;
      const aHas = a.epg.current || a.evening.first || a.evening.second ? 1 : 0;
      const bHas = b.epg.current || b.evening.first || b.evening.second ? 1 : 0;
      if (aHas !== bHas) return bHas - aHas;
      return 0;
    });
  }, [channels, epgGuide, favorites, nowTick, getDelayMs]);

  const displayed = rows.slice(0, visibleLimit);

  if (loadingEpg && !epgGuide) {
    return (
      <div className="py-16 text-center rounded-xl border border-[#1f271f] bg-[#0f130f] space-y-2">
        <CalendarClock className="h-6 w-6 text-[#65c429] mx-auto animate-pulse" />
        <p className="text-sm text-[#c5cfc4]">Chargement du guide TV « Ce soir »...</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-[#1f271f] bg-[#0b0f0b] overflow-hidden">
        {/* Desktop Column Headers */}
        <div className="hidden md:grid grid-cols-[210px_1fr_1fr_1fr] gap-4 px-4 py-3 border-b border-[#1b231b] bg-[#0f140f] text-[11px] font-semibold uppercase tracking-wider text-[#8d988c]">
          <span>Chaîne</span>
          <span>En ce moment</span>
          <span className="text-[#7be03e]">Ce soir · 1re partie</span>
          <span className="text-[#a5d687]">Ce soir · 2e partie</span>
        </div>

        <div className="divide-y divide-[#182018]">
          {displayed.map(({ ch, isFav, delayMs, epg, evening, fallbackLogo }) => {
            const logoSrc = ch.logo || fallbackLogo;
            return (
              <div
                key={ch.id}
                onClick={() => onSelectChannel(ch)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectChannel(ch);
                  }
                }}
                className="group grid grid-cols-1 md:grid-cols-[210px_1fr_1fr_1fr] gap-3 md:gap-4 px-4 py-3.5 hover:bg-[#121912] cursor-pointer transition-colors items-center"
              >
                {/* Channel Info */}
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleFavorite(ch.id);
                    }}
                    aria-label={isFav ? 'Retirer des favoris' : 'Ajouter aux favoris'}
                    className="shrink-0 text-[#6e796d] hover:text-[#e3b341] transition-colors"
                  >
                    <Star
                      className={`h-4 w-4 ${isFav ? 'fill-[#e3b341] text-[#e3b341]' : ''}`}
                    />
                  </button>

                  <div className="h-10 w-12 rounded-lg bg-white/[0.06] border border-white/10 overflow-hidden shrink-0 flex items-center justify-center">
                    {logoSrc ? (
                      <img
                        src={logoSrc}
                        alt={ch.name}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-contain p-1"
                      />
                    ) : (
                      <span className="text-[11px] font-bold text-[#65c429]">
                        {ch.name.slice(0, 2).toUpperCase()}
                      </span>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      {ch.channelNumber && ch.channelNumber < 1000 && (
                        <span className="text-[11px] font-mono text-[#7c887b] shrink-0">
                          {Math.floor(ch.channelNumber)}
                        </span>
                      )}
                      <p className="text-sm font-semibold text-[#f3f5f1] truncate group-hover:text-[#7be03e] transition-colors">
                        {ch.name}
                      </p>
                    </div>
                    <p className="text-[11px] text-[#7f8a7e] truncate">{ch.group}</p>
                  </div>

                  <Play className="h-4 w-4 text-[#65c429] md:hidden shrink-0" />
                </div>

                {/* Now */}
                <div className="min-w-0 space-y-1">
                  <p className="md:hidden text-[10px] font-semibold uppercase tracking-wide text-[#7c887b]">
                    En ce moment
                  </p>
                  {epg.current ? (
                    <>
                      <p className="text-xs sm:text-sm font-medium text-[#f3f5f1] truncate">
                        {epg.current.title}
                      </p>
                      <div className="flex items-center gap-2 text-[11px] text-[#909c8f] tabular-nums">
                        <span>
                          {formatEpgTime(epg.current.start)}–{formatEpgTime(epg.current.stop)}
                        </span>
                        <LiveEpgBar
                          start={epg.current.start}
                          stop={epg.current.stop}
                          delayMs={delayMs}
                          trackClassName="flex-1 h-1 rounded-full bg-[#1e281e] overflow-hidden max-w-[110px]"
                          barClassName="h-full w-full origin-left bg-[#65c429] rounded-full will-change-transform"
                        />
                      </div>
                    </>
                  ) : (
                    <p className="text-xs text-[#647063]">Programme non renseigné</p>
                  )}
                </div>

                {/* 1st Evening Program (Prime Time ~21h10) */}
                <div className="min-w-0 space-y-0.5 rounded-lg md:rounded-none bg-[#111910] md:bg-transparent px-3 py-2 md:p-0 border border-[#1f2e1d] md:border-0">
                  <p className="md:hidden text-[10px] font-semibold uppercase tracking-wide text-[#7be03e]">
                    Ce soir · 1re partie
                  </p>
                  {evening.first ? (
                    <>
                      <p
                        className="text-xs sm:text-sm font-semibold text-[#e6f5e3] truncate"
                        title={evening.first.title}
                      >
                        {evening.first.title}
                      </p>
                      <p className="text-[11px] text-[#8fd462] tabular-nums truncate">
                        {formatEpgTime(evening.first.start)}–{formatEpgTime(evening.first.stop)}
                        {evening.first.category ? ` · ${evening.first.category}` : ''}
                      </p>
                    </>
                  ) : (
                    <p className="text-xs text-[#596458]">Programme non renseigné</p>
                  )}
                </div>

                {/* 2nd Evening Program */}
                <div className="min-w-0 space-y-0.5 rounded-lg md:rounded-none bg-[#0f150f] md:bg-transparent px-3 py-2 md:p-0 border border-[#1b241b] md:border-0">
                  <p className="md:hidden text-[10px] font-semibold uppercase tracking-wide text-[#a5d687]">
                    Ce soir · 2e partie
                  </p>
                  {evening.second ? (
                    <>
                      <p
                        className="text-xs sm:text-sm font-medium text-[#d4e3d0] truncate"
                        title={evening.second.title}
                      >
                        {evening.second.title}
                      </p>
                      <p className="text-[11px] text-[#8cb37a] tabular-nums truncate">
                        {formatEpgTime(evening.second.start)}–{formatEpgTime(evening.second.stop)}
                        {evening.second.category ? ` · ${evening.second.category}` : ''}
                      </p>
                    </>
                  ) : (
                    <p className="text-xs text-[#596458]">—</p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {rows.length > visibleLimit && (
        <div className="flex justify-center">
          <button
            type="button"
            onClick={onLoadMore}
            className="px-5 py-2 rounded-lg border border-[#1f271f] bg-[#0f130f] text-xs font-medium text-[#f3f5f1] hover:bg-[#182018] transition-colors"
          >
            Afficher plus de chaînes ({rows.length - visibleLimit} restantes)
          </button>
        </div>
      )}
    </div>
  );
}
