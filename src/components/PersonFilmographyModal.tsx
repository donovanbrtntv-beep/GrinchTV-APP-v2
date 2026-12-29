import { Loader2, User, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { fetchPersonFilmography, getProfileUrl } from '../lib/tmdb';
import type { MediaType, TmdbPersonDetails, WatchedEpisodesMap } from '../types';
import { MediaCard } from './MediaCard';

interface PersonFilmographyModalProps {
  personId: number | null;
  personName?: string;
  onClose: () => void;
  onSelectMedia: (type: MediaType, id: number) => void;
  watchedEpisodesMap?: WatchedEpisodesMap;
}

export function PersonFilmographyModal({
  personId,
  personName,
  onClose,
  onSelectMedia,
  watchedEpisodesMap,
}: PersonFilmographyModalProps) {
  const [person, setPerson] = useState<TmdbPersonDetails | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!personId) {
      setPerson(null);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [personId, onClose]);

  useEffect(() => {
    if (!personId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setPerson(null);

    fetchPersonFilmography(personId)
      .then((data) => {
        if (!cancelled) setPerson(data);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : 'Impossible de charger la filmographie.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [personId]);

  if (!personId) return null;

  const photo = person ? getProfileUrl(person.profile_path, 'h632') : null;
  const birthYear = person?.birthday ? person.birthday.slice(0, 4) : '';
  const deptLabel =
    person?.known_for_department === 'Directing'
      ? 'Réalisation'
      : person?.known_for_department === 'Writing'
        ? 'Scénario'
        : person?.known_for_department === 'Acting'
          ? 'Interprétation'
          : person?.known_for_department || '';

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/85 backdrop-blur-sm overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label={person?.name || personName || 'Filmographie'}
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <div className="min-h-full flex items-start justify-center p-0 sm:p-6 lg:p-10">
        <div
          className="relative w-full max-w-[1040px] bg-[#0c100c] sm:rounded-xl border border-[#1f271f] overflow-hidden shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer la filmographie"
            className="absolute top-4 right-4 z-20 h-10 w-10 rounded-full bg-black/70 border border-white/15 text-[#f3f5f1] hover:bg-black flex items-center justify-center transition-colors"
          >
            <X className="h-5 w-5" />
          </button>

          {loading && (
            <div className="py-28 flex flex-col items-center justify-center gap-3 text-[#9aa39a]">
              <Loader2 className="h-7 w-7 text-[#65c429] animate-spin" />
              <p className="text-sm">Chargement de la filmographie...</p>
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

          {!loading && !error && person && (
            <div className="p-6 sm:p-8 space-y-8">
              {/* Header */}
              <div className="flex flex-col sm:flex-row items-start gap-6 pr-10">
                <div className="h-36 w-28 sm:h-44 sm:w-32 rounded-xl overflow-hidden bg-[#141a14] border border-[#222d22] shrink-0 flex items-center justify-center">
                  {photo ? (
                    <img
                      src={photo}
                      alt={person.name}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover object-top"
                    />
                  ) : (
                    <User className="h-10 w-10 text-[#65c429]/60" />
                  )}
                </div>

                <div className="min-w-0 flex-1 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#9aa39a]">
                    {deptLabel && <span>{deptLabel}</span>}
                    {birthYear && (
                      <>
                        {deptLabel && <span aria-hidden="true">·</span>}
                        <span>Né(e) en {birthYear}</span>
                      </>
                    )}
                    {person.place_of_birth && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="truncate">{person.place_of_birth}</span>
                      </>
                    )}
                  </div>

                  <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#f3f5f1]">
                    {person.name}
                  </h2>

                  {person.biography ? (
                    <p className="text-sm text-[#c7d0c6] leading-relaxed line-clamp-5 max-w-[72ch]">
                      {person.biography}
                    </p>
                  ) : (
                    <p className="text-sm text-[#8d988c]">
                      Aucune biographie disponible en français.
                    </p>
                  )}
                </div>
              </div>

              {/* Filmography Grid */}
              <div className="space-y-4 pt-5 border-t border-[#1f271f]">
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="text-lg font-semibold text-[#f3f5f1]">Filmographie</h3>
                  <span className="text-xs text-[#8d988c] tabular-nums">
                    {person.credits.length} titre{person.credits.length > 1 ? 's' : ''}
                  </span>
                </div>

                {person.credits.length === 0 ? (
                  <p className="text-sm text-[#9aa39a] py-6">
                    Aucun film ou série référencé pour cette personne.
                  </p>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
                    {person.credits.map((credit) => {
                      const creditType: MediaType =
                        credit.media_type === 'tv' ? 'tv' : 'movie';
                      return (
                        <MediaCard
                          key={`${creditType}-${credit.id}`}
                          item={credit}
                          fallbackType={creditType}
                          watchedKeys={
                            creditType === 'tv'
                              ? watchedEpisodesMap?.[credit.id]
                              : undefined
                          }
                          onSelect={(t, id) => {
                            onClose();
                            onSelectMedia(t, id);
                          }}
                        />
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
