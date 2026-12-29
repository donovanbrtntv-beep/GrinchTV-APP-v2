import { ArrowRight, Sparkles, X } from 'lucide-react';
import { type ReactNode, useEffect } from 'react';

export interface ReleaseNotes {
  tag: string;
  previousTag?: string | null;
  title?: string | null;
  body: string;
  publishedAt?: string | null;
}

interface ReleaseNotesModalProps {
  notes: ReleaseNotes;
  onDismiss: () => void;
}

function formatFrenchDate(iso?: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('fr-FR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(d);
}

/**
 * Rendu Markdown sûr (sans dangerouslySetInnerHTML) pour la description des releases GitHub :
 * titres (#, ##, ###), listes (-, *), gras (**...**), code inline (`...`) et paragraphes.
 */
function renderInline(text: string): ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((tok, i) => {
    if (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) {
      return (
        <strong key={i} className="font-semibold text-white">
          {tok.slice(2, -2)}
        </strong>
      );
    }
    if (tok.startsWith('`') && tok.endsWith('`') && tok.length > 2) {
      return (
        <code
          key={i}
          className="px-1.5 py-0.5 rounded bg-[#182218] border border-[#283827] font-mono text-[12px] text-[#9be766]"
        >
          {tok.slice(1, -1)}
        </code>
      );
    }
    return tok;
  });
}

function renderReleaseBody(raw: string): ReactNode {
  const cleaned = raw.replace(/\r\n/g, '\n').trim();
  if (!cleaned) {
    return (
      <p className="text-sm text-[#aeb9ad]">
        Améliorations de stabilité, corrections et optimisations générales.
      </p>
    );
  }

  const lines = cleaned.split('\n');
  const blocks: ReactNode[] = [];
  let listItems: string[] = [];

  const flushList = (keySuffix: number) => {
    if (listItems.length === 0) return;
    blocks.push(
      <ul key={`ul-${keySuffix}`} className="space-y-2 pl-1">
        {listItems.map((item, idx) => (
          <li key={idx} className="flex items-start gap-2.5 text-sm text-[#d4ddd3] leading-relaxed">
            <span className="mt-2 h-1.5 w-1.5 rounded-full bg-[#65c429] shrink-0" />
            <span className="min-w-0">{renderInline(item)}</span>
          </li>
        ))}
      </ul>
    );
    listItems = [];
  };

  lines.forEach((rawLine, i) => {
    const line = rawLine.trim();
    if (!line) {
      flushList(i);
      return;
    }

    const bulletMatch = line.match(/^[-*•]\s+(.+)$/);
    if (bulletMatch) {
      listItems.push(bulletMatch[1]);
      return;
    }

    flushList(i);

    const hMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      blocks.push(
        <h3
          key={`h-${i}`}
          className="pt-2 first:pt-0 text-base font-display font-bold text-[#91e359] tracking-tight"
        >
          {renderInline(hMatch[2])}
        </h3>
      );
      return;
    }

    blocks.push(
      <p key={`p-${i}`} className="text-sm text-[#d4ddd3] leading-relaxed">
        {renderInline(line)}
      </p>
    );
  });

  flushList(lines.length);
  return <div className="space-y-3">{blocks}</div>;
}

export function ReleaseNotesModal({ notes, onDismiss }: ReleaseNotesModalProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onDismiss();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onDismiss]);

  const dateLabel = formatFrenchDate(notes.publishedAt);
  const showCustomTitle =
    Boolean(notes.title) &&
    notes.title!.trim().toLowerCase() !== notes.tag.trim().toLowerCase();

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center p-4 sm:p-6 bg-black/80 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="release-notes-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onDismiss();
      }}
    >
      <div className="relative w-full max-w-2xl max-h-[85vh] flex flex-col rounded-2xl bg-[#0d120d] border border-[#2d402b] shadow-[0_32px_90px_rgba(0,0,0,0.85)] overflow-hidden">
        {/* Top Green Accent Line */}
        <div className="h-1 w-full bg-[#65c429] bg-[linear-gradient(90deg,#3f8f13,#65c429,#98ee61)] shrink-0" />

        {/* Header */}
        <div className="px-6 sm:px-8 pt-6 pb-5 border-b border-[#1c261b] flex items-start justify-between gap-4 shrink-0">
          <div className="space-y-2 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-[#8de152]">
              <span className="inline-flex items-center gap-1.5 uppercase tracking-wider font-semibold">
                <Sparkles className="h-3.5 w-3.5" />
                Mise à jour installée
              </span>
              {notes.previousTag && notes.previousTag !== notes.tag ? (
                <span className="inline-flex items-center gap-1 text-[#c6d1c5]">
                  <span>{notes.previousTag}</span>
                  <ArrowRight className="h-3 w-3 text-[#65c429]" />
                  <strong className="text-white">{notes.tag}</strong>
                </span>
              ) : (
                <span className="text-white font-semibold">{notes.tag}</span>
              )}
              {dateLabel && (
                <span className="text-[#7e8b7d] font-sans">· {dateLabel}</span>
              )}
            </div>

            <h2
              id="release-notes-title"
              className="text-2xl sm:text-3xl font-display font-bold text-[#f3f5f1] tracking-tight"
            >
              {showCustomTitle ? notes.title : `Nouveautés de ${notes.tag}`}
            </h2>
          </div>

          <button
            type="button"
            onClick={onDismiss}
            aria-label="Fermer les nouveautés"
            className="h-9 w-9 rounded-xl bg-[#161e16] border border-[#243223] text-[#a5b0a4] hover:text-white hover:bg-[#1e291d] flex items-center justify-center transition-colors shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable GitHub Release Description */}
        <div className="flex-1 overflow-y-auto px-6 sm:px-8 py-6">
          {renderReleaseBody(notes.body)}
        </div>

        {/* Footer */}
        <div className="px-6 sm:px-8 py-4 border-t border-[#1c261b] bg-[#0a0e0a] flex items-center justify-end shrink-0">
          <button
            type="button"
            onClick={onDismiss}
            className="px-6 py-2.5 rounded-xl bg-[#65c429] hover:bg-[#75d438] text-[#071104] font-semibold text-sm transition-colors cursor-pointer"
          >
            C&apos;est parti !
          </button>
        </div>
      </div>
    </div>
  );
}
