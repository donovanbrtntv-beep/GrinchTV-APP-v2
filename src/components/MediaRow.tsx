import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useRef } from 'react';
import type { MediaType, TmdbMedia, WatchedEpisodesMap } from '../types';
import { MediaCard } from './MediaCard';

interface MediaRowProps {
  title: string;
  items: TmdbMedia[];
  fallbackType?: MediaType;
  onSelect: (type: MediaType, id: number) => void;
  onQuickPlay?: (item: TmdbMedia, type: MediaType) => void;
  actionLabel?: string;
  onAction?: () => void;
  watchedEpisodesMap?: WatchedEpisodesMap;
}

export function MediaRow({
  title,
  items,
  fallbackType = 'movie',
  onSelect,
  onQuickPlay,
  actionLabel,
  onAction,
  watchedEpisodesMap,
}: MediaRowProps) {
  const scrollRef = useRef<HTMLDivElement>(null);

  if (!items.length) return null;

  const scroll = (direction: 'left' | 'right') => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = Math.max(el.clientWidth * 0.8, 320);
    el.scrollBy({
      left: direction === 'left' ? -distance : distance,
      behavior: 'smooth',
    });
  };

  return (
    <section className="space-y-4">
      <div className="flex items-end justify-between gap-4">
        <div className="flex items-baseline gap-4 min-w-0">
          <h2 className="text-xl sm:text-2xl font-semibold tracking-tight text-[#f3f5f1] truncate">
            {title}
          </h2>
          {actionLabel && onAction && (
            <button
              type="button"
              onClick={onAction}
              className="text-sm font-medium text-[#65c429] hover:text-[#74d338] whitespace-nowrap shrink-0 transition-colors"
            >
              {actionLabel}
            </button>
          )}
        </div>

        <div className="hidden sm:flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => scroll('left')}
            aria-label={`Faire défiler ${title} vers la gauche`}
            className="h-9 w-9 rounded-lg border border-[#1f271f] bg-[#0f130f] text-[#d7dfd6] hover:bg-[#192119] hover:text-[#f3f5f1] flex items-center justify-center transition-colors"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => scroll('right')}
            aria-label={`Faire défiler ${title} vers la droite`}
            className="h-9 w-9 rounded-lg border border-[#1f271f] bg-[#0f130f] text-[#d7dfd6] hover:bg-[#192119] hover:text-[#f3f5f1] flex items-center justify-center transition-colors"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div
        ref={scrollRef}
        className="flex gap-4 overflow-x-auto no-scrollbar snap-x snap-mandatory pt-2 px-1 -mx-1 pb-3"
      >
        {items.map((item) => (
          <div
            key={`${item.media_type || fallbackType}-${item.id}`}
            className="w-[152px] sm:w-[178px] lg:w-[196px] shrink-0 snap-start"
          >
            <MediaCard
              item={item}
              fallbackType={fallbackType}
              onSelect={onSelect}
              onQuickPlay={onQuickPlay}
              watchedKeys={
                (item.media_type || fallbackType) === 'tv'
                  ? watchedEpisodesMap?.[item.id]
                  : undefined
              }
            />
          </div>
        ))}
      </div>
    </section>
  );
}
