import { Download, Loader2, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ReleaseNotesModal, type ReleaseNotes } from './ReleaseNotesModal';

const SEEN_RELEASE_KEY = 'grinchtv_last_seen_release_v1';

export interface DesktopUpdateStatus {
  currentTag: string;
  latestTag: string | null;
  state: 'idle' | 'checking' | 'downloading' | 'applying' | 'up_to_date' | 'error';
  progress: number;
  releaseNotes?: ReleaseNotes | null;
  latestReleaseNotes?: ReleaseNotes | null;
  error: string | null;
}

function normalizeTag(raw: string): string {
  return raw.trim().toLowerCase().replace(/^v(?=\d)/, '');
}

function getLastSeenTag(): string {
  try {
    return localStorage.getItem(SEEN_RELEASE_KEY) || '';
  } catch {
    return '';
  }
}

function saveLastSeenTag(tag: string): void {
  try {
    localStorage.setItem(SEEN_RELEASE_KEY, normalizeTag(tag));
  } catch {
    // ignore storage errors
  }
}

export async function fetchDesktopUpdateStatus(): Promise<DesktopUpdateStatus | null> {
  try {
    const res = await fetch('/api/app/update-status', { cache: 'no-store' });
    if (!res.ok) return null;
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) return null;
    const data = (await res.json()) as Partial<DesktopUpdateStatus>;
    if (!data || typeof data.state !== 'string' || typeof data.currentTag !== 'string') {
      return null;
    }
    return {
      currentTag: data.currentTag,
      latestTag: data.latestTag ?? null,
      state: data.state as DesktopUpdateStatus['state'],
      progress: typeof data.progress === 'number' ? data.progress : 0,
      releaseNotes: data.releaseNotes ?? null,
      latestReleaseNotes: data.latestReleaseNotes ?? null,
      error: data.error ?? null,
    };
  } catch {
    return null;
  }
}

export async function triggerDesktopUpdateCheck(): Promise<DesktopUpdateStatus | null> {
  try {
    const res = await fetch('/api/app/check-update', {
      method: 'POST',
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) return null;
    return (await res.json()) as DesktopUpdateStatus;
  } catch {
    return null;
  }
}

async function dismissPendingReleaseNotes(): Promise<void> {
  try {
    await fetch('/api/app/dismiss-release-notes', {
      method: 'POST',
      cache: 'no-store',
    });
  } catch {
    // ignore network errors
  }
}

export function UpdateBanner() {
  const [status, setStatus] = useState<DesktopUpdateStatus | null>(null);
  const [modalNotes, setModalNotes] = useState<ReleaseNotes | null>(null);

  useEffect(() => {
    let cancelled = false;
    let timerId: number | undefined;

    const poll = async () => {
      const next = await fetchDesktopUpdateStatus();
      if (cancelled) return;
      if (!next) {
        // Not running inside the desktop Rust shell — stop polling silently.
        return;
      }
      setStatus(next);

      // 1) Priorité : notes sauvegardées par l'updater juste avant le redémarrage
      if (next.releaseNotes && next.releaseNotes.tag) {
        setModalNotes((prev) => prev ?? next.releaseNotes ?? null);
      } else if (
        next.state === 'up_to_date' &&
        next.latestReleaseNotes &&
        next.latestReleaseNotes.tag &&
        normalizeTag(next.latestReleaseNotes.tag) !== getLastSeenTag()
      ) {
        // 2) Fallback : première ouverture après MAJ depuis une ancienne version sans pending_release_notes.json
        setModalNotes((prev) => prev ?? next.latestReleaseNotes ?? null);
      }

      if (next.state === 'idle' || next.state === 'checking') {
        timerId = window.setTimeout(poll, 500);
      } else if (next.state === 'downloading' || next.state === 'applying') {
        timerId = window.setTimeout(poll, 250);
      }
    };

    void poll();
    const onManualCheck = () => {
      if (timerId !== undefined) window.clearTimeout(timerId);
      void poll();
    };
    window.addEventListener('grinchtv:update-check', onManualCheck);
    return () => {
      cancelled = true;
      window.removeEventListener('grinchtv:update-check', onManualCheck);
      if (timerId !== undefined) window.clearTimeout(timerId);
    };
  }, []);

  const handleDismissModal = useCallback(() => {
    if (modalNotes?.tag) {
      saveLastSeenTag(modalNotes.tag);
    }
    setModalNotes(null);
    void dismissPendingReleaseNotes();
  }, [modalNotes]);

  const showBanner =
    status && (status.state === 'downloading' || status.state === 'applying');
  const isApplying = status?.state === 'applying';
  const pct = status ? Math.min(100, Math.max(0, Math.round(status.progress))) : 0;

  return (
    <>
      {showBanner && status && (
        <aside
          aria-live="polite"
          className="fixed bottom-4 left-4 z-50 w-[300px] sm:w-[340px] rounded-xl bg-[#0e140e]/95 backdrop-blur-md border border-[#65c429]/45 shadow-[0_18px_45px_rgba(0,0,0,0.75)] p-4 space-y-2.5"
        >
          <div className="flex items-center gap-2.5">
            <div className="h-8 w-8 rounded-lg bg-[#65c429]/15 border border-[#65c429]/40 flex items-center justify-center text-[#78dd37] shrink-0">
              {isApplying ? (
                <RefreshCw className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-[#f3f5f1] truncate">
                {isApplying
                  ? `Mise à jour ${status.latestTag || ''} prête`
                  : `Téléchargement de ${status.latestTag || 'la mise à jour'}`}
              </p>
              <p className="text-[11px] text-[#9aa899]">
                {isApplying
                  ? (typeof window !== 'undefined' && 'GrinchAndroid' in window
                      ? 'Ouverture de l’installateur Android...'
                      : 'Redémarrage automatique dans quelques secondes...')
                  : `${status.currentTag} → ${status.latestTag || 'nouvelle version'}`}
              </p>
            </div>
            {!isApplying && (
              <span className="text-xs font-mono font-semibold text-[#8fd95d] tabular-nums shrink-0">
                {pct}%
              </span>
            )}
          </div>

          <div className="h-1.5 w-full rounded-full bg-[#1b241b] overflow-hidden">
            {isApplying ? (
              <div className="h-full w-full bg-[#65c429] animate-pulse" />
            ) : (
              <div
                className="h-full bg-[#65c429] rounded-full transition-all duration-200 flex items-center justify-end"
                style={{ width: `${Math.max(4, pct)}%` }}
              />
            )}
          </div>

          {isApplying && (
            <div className="flex items-center gap-1.5 text-[11px] text-[#8fd95d]">
              <Loader2 className="h-3 w-3 animate-spin" />
              <span>Installation en cours...</span>
            </div>
          )}
        </aside>
      )}

      {modalNotes && (
        <ReleaseNotesModal notes={modalNotes} onDismiss={handleDismissModal} />
      )}
    </>
  );
}
