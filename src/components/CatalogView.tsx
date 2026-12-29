import { Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { discoverMedia, fetchGenres, STREAMING_PROVIDERS } from '../lib/tmdb';
import type { MediaType, TmdbGenre, TmdbMedia, WatchedEpisodesMap } from '../types';
import { MediaCard } from './MediaCard';

interface CatalogViewProps {
  type: MediaType;
  animeMode?: boolean;
  onSelect: (type: MediaType, id: number) => void;
  onQuickPlay: (item: TmdbMedia, type: MediaType) => void;
  watchedEpisodesMap?: WatchedEpisodesMap;
}

const SORT_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'popularity.desc', label: 'Populaires' },
  { value: 'vote_average.desc', label: 'Mieux notés' },
  { value: 'recent_popular', label: 'Plus récents populaires' },
];

export function CatalogView({
  type,
  animeMode = false,
  onSelect,
  onQuickPlay,
  watchedEpisodesMap,
}: CatalogViewProps) {
  const [genres, setGenres] = useState<TmdbGenre[]>([]);
  const [selectedGenre, setSelectedGenre] = useState<number | null>(null);
  const [selectedProvider, setSelectedProvider] = useState<number | null>(null);
  const [sortBy, setSortBy] = useState('popularity.desc');
  const [items, setItems] = useState<TmdbMedia[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSelectedGenre(null);
    setSelectedProvider(null);
    setSortBy('popularity.desc');
    setPage(1);
    let cancelled = false;
    fetchGenres(type)
      .then((list) => {
        if (!cancelled) {
          setGenres(animeMode ? list.filter((g) => g.id !== 16) : list);
        }
      })
      .catch(() => {
        if (!cancelled) setGenres([]);
      });
    return () => {
      cancelled = true;
    };
  }, [type, animeMode]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    discoverMedia({
      type,
      page: 1,
      genreId: selectedGenre,
      providerId: selectedProvider,
      animeOnly: animeMode,
      sortBy,
    })
      .then((data) => {
        if (cancelled) return;
        setItems(data.results);
        setPage(data.page);
        setTotalPages(Math.min(data.total_pages, 500));
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Erreur de chargement du catalogue.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [type, animeMode, selectedGenre, selectedProvider, sortBy]);

  const loadMore = async () => {
    if (loadingMore || page >= totalPages) return;
    setLoadingMore(true);
    try {
      const next = await discoverMedia({
        type,
        page: page + 1,
        genreId: selectedGenre,
        providerId: selectedProvider,
        animeOnly: animeMode,
        sortBy,
      });
      setItems((prev) => {
        const seen = new Set(prev.map((x) => x.id));
        const unique = next.results.filter((x) => !seen.has(x.id));
        return [...prev, ...unique];
      });
      setPage(next.page);
    } catch {
      // keep existing items
    } finally {
      setLoadingMore(false);
    }
  };

  const title = animeMode ? 'Animés' : type === 'movie' ? 'Films' : 'Séries';
  const subtitle = animeMode
    ? 'Sélection d’animés japonais via TMDB, filtrable par genre et plateforme.'
    : 'Catalogue complet TMDB classé par plateforme, genre et popularité.';

  return (
    <div className="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-10 pt-24 pb-16 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#1f271f] pb-6">
        <div className="space-y-1.5">
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-[#f3f5f1]">
            {title}
          </h1>
          <p className="text-sm text-[#9aa39a]">{subtitle}</p>
        </div>

        <div className="inline-flex flex-wrap items-center rounded-lg bg-[#0f130f] border border-[#1f271f] p-1">
          {SORT_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setSortBy(opt.value)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 transition-colors ${
                sortBy === opt.value
                  ? 'bg-[#65c429] text-[#071104]'
                  : 'text-[#a3ada2] hover:text-[#f3f5f1]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Streaming Platforms Filter Strip */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
          <button
            type="button"
            onClick={() => setSelectedProvider(null)}
            className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
              selectedProvider === null
                ? 'bg-[#65c429] text-[#071104]'
                : 'bg-[#0f130f] border border-[#1f271f] text-[#a3ada2] hover:text-[#f3f5f1]'
            }`}
          >
            Toutes plateformes
          </button>
          {STREAMING_PROVIDERS.map((prov) => {
            const active = selectedProvider === prov.id;
            return (
              <button
                key={prov.id}
                type="button"
                onClick={() => setSelectedProvider(active ? null : prov.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'bg-[#1f2d1d] border border-[#65c429]/60 text-[#f3f5f1]'
                    : 'bg-[#0f130f] border border-[#1f271f] text-[#a3ada2] hover:text-[#f3f5f1]'
                }`}
              >
                <span
                  className="h-2 w-2 rounded-full shrink-0"
                  style={{ backgroundColor: prov.color }}
                  aria-hidden="true"
                />
                <span>{prov.name}</span>
              </button>
            );
          })}
        </div>

        {/* Genres Filter Strip */}
        {genres.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
            <button
              type="button"
              onClick={() => setSelectedGenre(null)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                selectedGenre === null
                  ? 'bg-[#253224] text-[#f3f5f1]'
                  : 'bg-[#0f130f] border border-[#1f271f] text-[#9aa39a] hover:text-[#f3f5f1]'
              }`}
            >
              Tous les genres
            </button>
            {genres.map((genre) => (
              <button
                key={genre.id}
                type="button"
                onClick={() => setSelectedGenre(genre.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  selectedGenre === genre.id
                    ? 'bg-[#253224] text-[#f3f5f1]'
                    : 'bg-[#0f130f] border border-[#1f271f] text-[#9aa39a] hover:text-[#f3f5f1]'
                }`}
              >
                {genre.name}
              </button>
            ))}
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-[#d9383a]/40 bg-[#d9383a]/10 px-4 py-3 text-sm text-[#f7baba]">
          {error}
        </div>
      )}

      {loading ? (
        <div className="py-24 flex flex-col items-center justify-center gap-3 text-[#9aa39a]">
          <Loader2 className="h-7 w-7 text-[#65c429] animate-spin" />
          <p className="text-sm">Chargement du catalogue...</p>
        </div>
      ) : items.length === 0 ? (
        <div className="py-20 text-center rounded-xl border border-[#1f271f] bg-[#0f130f] space-y-3">
          <p className="text-base font-medium text-[#d7dfd6]">
            Aucun titre trouvé pour cette combinaison de filtres.
          </p>
          <button
            type="button"
            onClick={() => {
              setSelectedGenre(null);
              setSelectedProvider(null);
            }}
            className="px-4 py-2 rounded-lg bg-[#65c429] text-[#071104] text-xs font-semibold hover:bg-[#74d338] transition-colors"
          >
            Réinitialiser les filtres
          </button>
        </div>
      ) : (
        <div className="space-y-8">
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-5">
            {items.map((item) => (
              <MediaCard
                key={`${animeMode ? 'anime' : type}-${item.id}`}
                item={item}
                fallbackType={type}
                onSelect={onSelect}
                onQuickPlay={onQuickPlay}
                watchedKeys={type === 'tv' ? watchedEpisodesMap?.[item.id] : undefined}
              />
            ))}
          </div>

          {page < totalPages && (
            <div className="flex justify-center">
              <button
                type="button"
                disabled={loadingMore}
                onClick={loadMore}
                className="inline-flex items-center gap-2 px-6 py-2.5 rounded-lg border border-[#1f271f] bg-[#0f130f] text-sm font-medium text-[#f3f5f1] hover:bg-[#182018] disabled:opacity-50 transition-colors"
              >
                {loadingMore && <Loader2 className="h-4 w-4 animate-spin text-[#65c429]" />}
                <span>Charger plus</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
