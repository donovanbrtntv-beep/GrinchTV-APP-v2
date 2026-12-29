import type { MediaType } from '../types';

export interface DiscordMediaRequestPayload {
  kind: 'media' | 'episodes';
  type: MediaType;
  tmdbId: number;
  isAnime?: boolean;
  title: string;
  year?: string;
  posterUrl?: string | null;
  releaseDateFr?: string | null;
  season?: number;
  episodes?: number[];
  note?: string;
}

export interface DiscordRequestResponse {
  ok: boolean;
  configured?: boolean;
  duplicate?: boolean;
  error?: string;
}

export function getFrenchMediaLabel(type: MediaType, isAnime?: boolean): string {
  if (type === 'movie') return 'un film';
  return isAnime ? 'un anime' : 'une série';
}

export function getFrenchMediaTypeTitle(type: MediaType, isAnime?: boolean): string {
  if (type === 'movie') return 'Film';
  return isAnime ? 'Anime' : 'Série';
}

/** Compacte [4, 5, 6, 7, 8] en "E4–E8" et [2, 4, 5, 7] en "E2, E4–E5, E7". */
export function formatEpisodeNumbersCompact(episodes: number[]): string {
  const unique = Array.from(
    new Set(episodes.filter((n) => Number.isInteger(n) && n >= 1))
  ).sort((a, b) => a - b);
  if (unique.length === 0) return '';

  const ranges: string[] = [];
  let start = unique[0];
  let end = unique[0];
  for (let i = 1; i < unique.length; i++) {
    const cur = unique[i];
    if (cur === end + 1) {
      end = cur;
    } else {
      ranges.push(start === end ? `E${start}` : `E${start}–E${end}`);
      start = cur;
      end = cur;
    }
  }
  ranges.push(start === end ? `E${start}` : `E${start}–E${end}`);
  return ranges.join(', ');
}

export function buildDiscordCopyText(payload: DiscordMediaRequestPayload): string {
  const typeLabel = getFrenchMediaTypeTitle(payload.type, payload.isAnime);
  const tmdbUrl = `https://www.themoviedb.org/${payload.type}/${payload.tmdbId}`;
  const header =
    payload.kind === 'episodes' && payload.season && payload.episodes?.length
      ? `Ajoute les épisodes manquants de ${typeLabel} : **${payload.title}**${payload.year ? ` (${payload.year})` : ''} — Saison ${payload.season} (${formatEpisodeNumbersCompact(payload.episodes)})`
      : `Ajoute ${getFrenchMediaLabel(payload.type, payload.isAnime)} dans GrinchTV : **${payload.title}**${payload.year ? ` (${payload.year})` : ''}`;

  const lines = [header];
  if (payload.releaseDateFr) {
    lines.push(`Sortie France : ${payload.releaseDateFr}`);
  }
  lines.push(`TMDB : ${tmdbUrl}`);
  if (payload.note?.trim()) {
    lines.push(`Note : ${payload.note.trim()}`);
  }
  return lines.join('\n');
}

export async function sendDiscordRequest(
  payload: DiscordMediaRequestPayload
): Promise<DiscordRequestResponse> {
  try {
    const res = await fetch('/api/discord/request', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as Partial<DiscordRequestResponse>;
    if (res.ok && data.ok) {
      return { ok: true, configured: true };
    }
    return {
      ok: false,
      configured: data.configured,
      duplicate: data.duplicate,
      error: data.error || "Impossible d'envoyer la demande pour le moment.",
    };
  } catch {
    return {
      ok: false,
      error: 'Erreur réseau lors de l’envoi de la demande.',
    };
  }
}
