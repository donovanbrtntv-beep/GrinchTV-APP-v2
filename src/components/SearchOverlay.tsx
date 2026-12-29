import { Loader2, Play, Search, Tv, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { searchMulti } from '../lib/tmdb';
import type { IptvChannel, MediaType, TmdbMedia } from '../types';
import { MediaCard } from './MediaCard';

interface SearchOverlayProps {
  open: boolean;
  onClose: () => void;
  onSelectMedia: (type: MediaType, id: number) => void;
  onQuickPlayMedia: (item: TmdbMedia, type: MediaType) => void;
  channels: IptvChannel[];
  onPlayChannel: (channel: IptvChannel) => void;
}

export function SearchOverlay({
  open,
  onClose,
  onSelectMedia,
  onQuickPlayMedia,
  channels,
  onPlayChannel,
}: SearchOverlayProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<TmdbMedia[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    const timer = setTimeout(() => {
      const input = inputRef.current;
      if (input) {
        input.focus({ preventScroll: true });
        // On Android WebView / TV, blur immediately so software keyboard doesn't pop up automatically on load
        input.blur();
      }
    }, 60);
    return () => {
      document.removeEventListener('keydown', onKey);
      clearTimeout(timer);
    };
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setError(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    const timer = setTimeout(async () => {
      try {
        const data = await searchMulti(trimmed);
        if (!cancelled) setResults(data);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Erreur lors de la recherche.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 280);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, open]);

  const matchedChannels = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (trimmed.length < 2) return [];
    return channels
      .filter(
        (ch) =>
          ch.name.toLowerCase().includes(trimmed) ||
          ch.group.toLowerCase().includes(trimmed)
      )
      .slice(0, 6);
  }, [channels, query]);

  const resetSearch = () => {
    setQuery('');
    setResults([]);
    setError(null);
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#050705]/95 backdrop-blur-md flex flex-col"
      role="dialog"
      aria-modal="true"
      aria-label="Recherche GrinchTV"
    >
      <div className="mx-auto w-full max-w-[1200px] px-4 sm:px-6 lg:px-10 py-6 flex flex-col h-full gap-6">
        <div className="flex items-center gap-3 border-b border-[#1f271f] pb-4">
          <Search className="h-5 w-5 text-[#65c429] shrink-0" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === 'Select' || e.keyCode === 13 || e.keyCode === 23) {
                // User pressed OK/Enter on the search input: explicitly request keyboard focus
                e.currentTarget.focus();
              }
            }}
            placeholder="Rechercher un film, une série ou une chaîne TV..."
            className="flex-1 bg-transparent text-lg sm:text-xl text-[#f3f5f1] placeholder:text-[#707a6f] focus:outline-none"
          />
          {loading && <Loader2 className="h-5 w-5 text-[#65c429] animate-spin shrink-0" />}
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer la recherche"
            className="h-10 w-10 rounded-lg border border-[#1f271f] text-[#d7dfd6] hover:bg-[#151b15] hover:text-[#f3f5f1] flex items-center justify-center shrink-0 transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto space-y-8 pb-8">
          {query.trim().length < 2 && (
            <div className="py-16 text-center text-[#9aa39a] space-y-2">
              <p className="text-base font-medium text-[#d7dfd6]">
                Explorez tout le catalogue TMDB et vos chaînes en direct
              </p>
              <p className="text-sm">
                Tapez au moins 2 caractères pour afficher les résultats instantanés.
              </p>
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-[#d9383a]/40 bg-[#d9383a]/10 px-4 py-3 text-sm text-[#f7baba]">
              {error}
            </div>
          )}

          {matchedChannels.length > 0 && (
            <section className="space-y-3">
              <h3 className="text-sm font-semibold text-[#9aa39a]">
                Chaînes TV en direct ({matchedChannels.length})
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {matchedChannels.map((ch) => (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => {
                      resetSearch();
                      onPlayChannel(ch);
                      onClose();
                    }}
                    className="flex items-center gap-3 p-3 rounded-lg bg-[#0f130f] border border-[#1f271f] hover:border-[#65c429]/50 text-left transition-colors"
                  >
                    <div className="h-11 w-14 rounded bg-[#161c16] flex items-center justify-center overflow-hidden shrink-0">
                      {ch.logo ? (
                        <img
                          src={ch.logo}
                          alt={ch.name}
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-contain p-1"
                        />
                      ) : (
                        <Tv className="h-5 w-5 text-[#65c429]/70" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-[#f3f5f1] truncate">{ch.name}</p>
                      <p className="text-xs text-[#9aa39a] truncate">{ch.group}</p>
                    </div>
                    <Play className="h-4 w-4 text-[#65c429] shrink-0" />
                  </button>
                ))}
              </div>
            </section>
          )}

          {results.length > 0 && (
            <section className="space-y-3">
              <h3 className="text-sm font-semibold text-[#9aa39a] tabular-nums">
                Films et séries ({results.length})
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4 sm:gap-5">
                {results.map((item) => (
                  <MediaCard
                    key={`${item.media_type}-${item.id}`}
                    item={item}
                    onSelect={(type, id) => {
                      resetSearch();
                      onClose();
                      onSelectMedia(type, id);
                    }}
                    onQuickPlay={(m, type) => {
                      resetSearch();
                      onClose();
                      onQuickPlayMedia(m, type);
                    }}
                  />
                ))}
              </div>
            </section>
          )}

          {!loading && !error && query.trim().length >= 2 && results.length === 0 && matchedChannels.length === 0 && (
            <p className="py-12 text-center text-sm text-[#9aa39a]">
              Aucun résultat pour « {query.trim()} ».
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
