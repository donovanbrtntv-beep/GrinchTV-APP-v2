import { Check, Copy, Film, Loader2, Send, Tv, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  buildDiscordCopyText,
  formatEpisodeNumbersCompact,
  getFrenchMediaLabel,
  getFrenchMediaTypeTitle,
  sendDiscordRequest,
} from '../lib/discordRequests';
import {
  checkEpisodeSourcesAvailability,
  type EpisodeSourceStatus,
  formatFranceDateFull,
} from '../lib/releaseDates';
import { fetchMediaDetails, getMediaTitle, getMediaYear, getPosterUrl, isLikelyAnime } from '../lib/tmdb';
import type { MediaType, TmdbEpisode } from '../types';

export interface RequestModalTargetMedia {
  kind: 'media';
  type: MediaType;
  id: number;
  title?: string;
  posterPath?: string | null;
  year?: string;
  isAnime?: boolean;
  releaseDateFr?: string | null;
}

export interface RequestModalTargetEpisodes {
  kind: 'episodes';
  type: 'tv';
  id: number;
  title: string;
  posterPath: string | null;
  year: string;
  isAnime: boolean;
  season: number;
  airedEpisodes: TmdbEpisode[];
  upcomingCount: number;
  originCountry?: string[];
}

export type RequestModalTarget = RequestModalTargetMedia | RequestModalTargetEpisodes;

interface RequestMediaModalProps {
  target: RequestModalTarget | null;
  onClose: () => void;
  onOpenDetailsAnyway?: (type: MediaType, id: number) => void;
}

export function RequestMediaModal({
  target,
  onClose,
  onOpenDetailsAnyway,
}: RequestMediaModalProps) {
  const [resolvedTitle, setResolvedTitle] = useState('');
  const [resolvedPosterPath, setResolvedPosterPath] = useState<string | null>(null);
  const [resolvedYear, setResolvedYear] = useState('');
  const [resolvedIsAnime, setResolvedIsAnime] = useState(false);
  const [loadingInfo, setLoadingInfo] = useState(false);

  const [selectedEpisodes, setSelectedEpisodes] = useState<number[]>([]);
  const [checkingSources, setCheckingSources] = useState(false);
  const [hasHeiwaSeries, setHasHeiwaSeries] = useState<boolean | null>(null);
  const [epSourceMap, setEpSourceMap] = useState<Record<number, EpisodeSourceStatus>>({});

  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState<'idle' | 'sent' | 'duplicate' | 'unconfigured' | 'error'>('idle');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!target) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', onKey, true);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.body.style.overflow = '';
    };
  }, [target, onClose]);

  useEffect(() => {
    if (!target) return;
    setNote('');
    setSending(false);
    setStatus('idle');
    setFeedback(null);
    setCopied(false);
    setHasHeiwaSeries(null);
    setEpSourceMap({});
    setSelectedEpisodes([]);

    if (target.kind === 'episodes') {
      setResolvedTitle(target.title);
      setResolvedPosterPath(target.posterPath);
      setResolvedYear(target.year);
      setResolvedIsAnime(target.isAnime);
      setLoadingInfo(false);

      const airedNums = target.airedEpisodes.map((ep) => ep.episode_number);
      if (airedNums.length === 0) return;

      const controller = new AbortController();
      setCheckingSources(true);
      checkEpisodeSourcesAvailability({
        tmdbId: target.id,
        season: target.season,
        episodes: airedNums,
        signal: controller.signal,
      })
        .then(({ hasHeiwaSeries: hasHeiwa, byEpisode }) => {
          if (controller.signal.aborted) return;
          setHasHeiwaSeries(hasHeiwa);
          setEpSourceMap(byEpisode);
          const autoMissing = airedNums.filter((n) => {
            const st = byEpisode[n];
            return st && !st.hasBlinkFlux && !st.hasMoviez;
          });
          if (!hasHeiwa && autoMissing.length > 0) {
            setSelectedEpisodes(autoMissing);
          }
        })
        .catch(() => {
          // Allow manual episode selection even if source check fails
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setCheckingSources(false);
          }
        });
      return () => controller.abort();
    }

    // Media request mode: hydrate title/poster/year if not provided
    setResolvedTitle(target.title || '');
    setResolvedPosterPath(target.posterPath ?? null);
    setResolvedYear(target.year || '');
    setResolvedIsAnime(Boolean(target.isAnime));

    if (target.title && target.posterPath !== undefined) {
      setLoadingInfo(false);
      return;
    }

    let cancelled = false;
    setLoadingInfo(true);
    fetchMediaDetails(target.type, target.id)
      .then((details) => {
        if (cancelled) return;
        setResolvedTitle(getMediaTitle(details));
        setResolvedPosterPath(details.poster_path);
        setResolvedYear(getMediaYear(details));
        setResolvedIsAnime(isLikelyAnime({ ...details, media_type: target.type }));
      })
      .catch(() => {
        // Keep whatever info we already have
      })
      .finally(() => {
        if (!cancelled) setLoadingInfo(false);
      });
    return () => {
      cancelled = true;
    };
  }, [target]);

  const sortedAiredEpisodes = useMemo(() => {
    if (!target || target.kind !== 'episodes') return [];
    return [...target.airedEpisodes].sort((a, b) => a.episode_number - b.episode_number);
  }, [target]);

  if (!target) return null;

  const posterUrl = getPosterUrl(resolvedPosterPath, 'w500');
  const displayTitle = resolvedTitle || 'Titre sélectionné';
  const typeTitle = getFrenchMediaTypeTitle(target.type, resolvedIsAnime);
  const typePhrase = getFrenchMediaLabel(target.type, resolvedIsAnime);
  const releaseFrLabel =
    target.kind === 'media' && target.releaseDateFr
      ? formatFranceDateFull(target.releaseDateFr)
      : null;

  const toggleEpisode = (num: number) => {
    setSelectedEpisodes((prev) =>
      prev.includes(num) ? prev.filter((x) => x !== num) : [...prev, num].sort((a, b) => a - b)
    );
  };

  const selectAllAired = () => {
    setSelectedEpisodes(sortedAiredEpisodes.map((ep) => ep.episode_number));
  };

  const selectOnlyNotFound = () => {
    const missing = sortedAiredEpisodes
      .map((ep) => ep.episode_number)
      .filter((n) => {
        const st = epSourceMap[n];
        return st && !st.hasBlinkFlux && !st.hasMoviez;
      });
    setSelectedEpisodes(missing);
  };

  const buildPayload = () => ({
    kind: target.kind,
    type: target.type,
    tmdbId: target.id,
    isAnime: resolvedIsAnime,
    title: displayTitle,
    year: resolvedYear || undefined,
    posterUrl,
    releaseDateFr:
      target.kind === 'media' && target.releaseDateFr
        ? formatFranceDateFull(target.releaseDateFr)
        : undefined,
    season: target.kind === 'episodes' ? target.season : undefined,
    episodes: target.kind === 'episodes' ? selectedEpisodes : undefined,
    note: note.trim() || undefined,
  });

  const handleSubmit = async () => {
    if (sending) return;
    if (target.kind === 'episodes' && selectedEpisodes.length === 0) {
      setStatus('error');
      setFeedback('Sélectionnez au moins un épisode manquant déjà sorti en France.');
      return;
    }

    setSending(true);
    setStatus('idle');
    setFeedback(null);
    const res = await sendDiscordRequest(buildPayload());
    setSending(false);

    if (res.ok) {
      setStatus('sent');
      setFeedback('Votre demande a bien été envoyée. Elle sera traitée prochainement.');
    } else if (res.configured === false) {
      setStatus('unconfigured');
      setFeedback(
        "L'envoi automatique n'est pas disponible pour le moment. Vous pouvez copier la demande ci-dessous."
      );
    } else if (res.duplicate) {
      setStatus('duplicate');
      setFeedback(res.error || 'Cette demande a déjà été envoyée récemment.');
    } else {
      setStatus('error');
      setFeedback(res.error || "Impossible d'envoyer la demande pour le moment.");
    }
  };

  const handleCopyFallback = async () => {
    const text = buildDiscordCopyText(buildPayload());
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  };

  const notFoundCount = sortedAiredEpisodes.filter((ep) => {
    const st = epSourceMap[ep.episode_number];
    return st && !st.hasBlinkFlux && !st.hasMoviez;
  }).length;

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/85 backdrop-blur-sm overflow-y-auto flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={
        target.kind === 'episodes'
          ? `Demander des épisodes manquants pour ${displayTitle}`
          : `Demander l'ajout de ${displayTitle}`
      }
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-[600px] rounded-xl bg-[#0c100c] border border-[#1f271f] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Fermer"
          className="absolute top-4 right-4 z-10 h-9 w-9 rounded-full bg-black/60 border border-white/15 text-[#d7dfd6] hover:text-white hover:bg-black flex items-center justify-center transition-colors"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="p-6 space-y-5">
          {/* Header with official TMDB poster */}
          <div className="flex items-start gap-4 pr-10">
            <div className="w-[84px] aspect-[2/3] rounded-lg overflow-hidden bg-[#141a14] border border-[#242f24] shrink-0 flex items-center justify-center">
              {posterUrl ? (
                <img
                  src={posterUrl}
                  alt={displayTitle}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
              ) : target.type === 'tv' ? (
                <Tv className="h-6 w-6 text-[#65c429]/60" />
              ) : (
                <Film className="h-6 w-6 text-[#65c429]/60" />
              )}
            </div>

            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#9aa39a] tabular-nums">
                <span>{typeTitle}</span>
                {resolvedYear && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{resolvedYear}</span>
                  </>
                )}
                {target.kind === 'episodes' && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>Saison {target.season}</span>
                  </>
                )}
                {releaseFrLabel && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>Sortie FR : {releaseFrLabel}</span>
                  </>
                )}
              </div>

              <h2 className="text-xl font-bold text-[#f3f5f1] leading-snug text-balance">
                {loadingInfo && !resolvedTitle ? 'Chargement...' : displayTitle}
              </h2>

              <p className="text-sm text-[#c5cfc4] leading-relaxed">
                {target.kind === 'episodes'
                  ? `Sélectionnez les épisodes déjà sortis en France qui manquent pour ${typePhrase} afin de demander leur ajout dans GrinchTV.`
                  : `Aucune source n'est encore disponible pour ${typePhrase} malgré une sortie France passée. Voulez-vous demander son ajout dans GrinchTV ?`}
              </p>
            </div>
          </div>

          {/* Episode picker (strictly already-aired FR episodes only) */}
          {target.kind === 'episodes' && status !== 'sent' && (
            <div className="space-y-3 pt-4 border-t border-[#1c241c]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#d7dfd6] tabular-nums">
                  {sortedAiredEpisodes.length} épisode{sortedAiredEpisodes.length > 1 ? 's' : ''} déjà sorti
                  {sortedAiredEpisodes.length > 1 ? 's' : ''} en France
                  {checkingSources ? ' · vérification des lecteurs...' : ''}
                </span>
                <div className="flex items-center gap-2">
                  {!checkingSources && notFoundCount > 0 && (
                    <button
                      type="button"
                      onClick={selectOnlyNotFound}
                      className="text-xs font-medium text-[#e3b341] hover:text-[#f0c967] whitespace-nowrap transition-colors"
                    >
                      Manquants ({notFoundCount})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={selectAllAired}
                    className="text-xs font-medium text-[#65c429] hover:text-[#74d338] whitespace-nowrap transition-colors"
                  >
                    Tout cocher
                  </button>
                  {selectedEpisodes.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedEpisodes([])}
                      className="text-xs font-medium text-[#9aa39a] hover:text-[#f3f5f1] whitespace-nowrap transition-colors"
                    >
                      Effacer
                    </button>
                  )}
                </div>
              </div>

              <div className="max-h-[210px] overflow-y-auto divide-y divide-[#1a221a] rounded-lg border border-[#1f271f] bg-[#0a0e0a]">
                {sortedAiredEpisodes.map((ep) => {
                  const num = ep.episode_number;
                  const checked = selectedEpisodes.includes(num);
                  const srcStatus = epSourceMap[num];
                  const absentOnBfMz = srcStatus && !srcStatus.hasBlinkFlux && !srcStatus.hasMoviez;
                  return (
                    <label
                      key={ep.id}
                      className={`flex items-center gap-3 px-3.5 py-2.5 cursor-pointer transition-colors ${
                        checked ? 'bg-[#132011]' : 'hover:bg-[#111711]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleEpisode(num)}
                        className="h-4 w-4 accent-[#65c429] rounded shrink-0"
                      />
                      <span className="font-mono text-xs text-[#8fd95d] w-8 tabular-nums shrink-0">
                        E{num}
                      </span>
                      <span className="text-sm text-[#f3f5f1] truncate flex-1">
                        {ep.name || `Épisode ${num}`}
                      </span>
                      {absentOnBfMz && !checkingSources && (
                        <span className="text-[11px] font-medium text-[#e3b341] whitespace-nowrap shrink-0">
                          {hasHeiwaSeries === false ? 'Pas de source' : 'Absent BlinkFlux/Moviez'}
                        </span>
                      )}
                    </label>
                  );
                })}
              </div>

              {target.upcomingCount > 0 && (
                <p className="text-xs text-[#8d988c] tabular-nums">
                  {target.upcomingCount} épisode{target.upcomingCount > 1 ? 's' : ''} à venir en France
                  {target.upcomingCount > 1 ? ' sont masqués' : ' est masqué'} car
                  {target.upcomingCount > 1 ? ' leur date n’est pas encore passée.' : ' sa date n’est pas encore passée.'}
                </p>
              )}

              {selectedEpisodes.length > 0 && (
                <p className="text-xs text-[#c7d0c6] tabular-nums">
                  Sélection : <strong className="text-[#f3f5f1]">{formatEpisodeNumbersCompact(selectedEpisodes)}</strong>
                </p>
              )}
            </div>
          )}

          {/* Optional note */}
          {status !== 'sent' && status !== 'duplicate' && (
            <div className="space-y-1.5">
              <label htmlFor="discord-request-note" className="block text-xs font-medium text-[#9aa39a]">
                Précision facultative (VF, VOSTFR, saison...)
              </label>
              <input
                id="discord-request-note"
                type="text"
                maxLength={300}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Ex : Version VF souhaitée si disponible"
                className="w-full rounded-lg border border-[#242f24] bg-[#0a0e0a] px-3.5 py-2 text-sm text-[#f3f5f1] placeholder-[#687368] focus:outline-none focus:border-[#65c429]"
              />
            </div>
          )}

          {/* Feedback states */}
          {feedback && (
            <div
              className={`rounded-lg border px-3.5 py-3 text-sm space-y-2.5 ${
                status === 'sent'
                  ? 'bg-[#122010] border-[#2f5b26] text-[#9ee070]'
                  : status === 'duplicate' || status === 'unconfigured'
                    ? 'bg-[#1d1a10] border-[#594b21] text-[#e8ca74]'
                    : 'bg-[#211111] border-[#5f2222] text-[#f5b4b4]'
              }`}
            >
              <p className="leading-relaxed">{feedback}</p>
              {status === 'unconfigured' && (
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={handleCopyFallback}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2a2617] border border-[#6c5b28] text-xs font-medium text-[#f6e3a8] hover:bg-[#38321e] transition-colors whitespace-nowrap"
                  >
                    {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    <span>{copied ? 'Message copié' : 'Copier le message'}</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Action buttons */}
          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
            {target.kind === 'media' && onOpenDetailsAnyway && (
              <button
                type="button"
                onClick={() => onOpenDetailsAnyway(target.type, target.id)}
                className="px-4 py-2.5 rounded-lg border border-[#242f24] bg-[#141a14] text-sm font-medium text-[#d7dfd6] hover:bg-[#1c241c] hover:text-white transition-colors whitespace-nowrap"
              >
                Voir la fiche quand même
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-lg border border-[#1f271f] bg-transparent text-sm font-medium text-[#9aa39a] hover:text-[#f3f5f1] hover:bg-[#141a14] transition-colors whitespace-nowrap"
            >
              {status === 'sent' ? 'Fermer' : 'Annuler'}
            </button>

            {status !== 'sent' && status !== 'duplicate' && (
              <button
                type="button"
                onClick={handleSubmit}
                disabled={sending || (target.kind === 'episodes' && selectedEpisodes.length === 0)}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#65c429] text-[#071104] text-sm font-semibold hover:bg-[#74d338] disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
              >
                {sending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
                <span>
                  {sending
                    ? 'Envoi...'
                    : target.kind === 'episodes'
                      ? `Envoyer (${selectedEpisodes.length})`
                      : "Demander l'ajout"}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
