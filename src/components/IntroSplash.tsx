import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { playGrinchIntroSound } from '../lib/introSound';
import { GrinchLogo } from './GrinchLogo';

interface IntroSplashProps {
  /** Incrementing ID; whenever non-null the animation replays cleanly */
  runId: number | null;
  durationMs?: number;
  playSound?: boolean;
  onComplete: () => void;
}

const RIBBON_BARS = [
  { left: '8%', width: '4.5%', delay: '0.06s', color: '#1b3e11', opacity: 0.55 },
  { left: '16%', width: '7%', delay: '0.12s', color: '#2d6b18', opacity: 0.65 },
  { left: '26%', width: '3%', delay: '0.04s', color: '#65c429', opacity: 0.85 },
  { left: '34%', width: '9%', delay: '0.15s', color: '#16350d', opacity: 0.5 },
  { left: '46%', width: '5%', delay: '0.08s', color: '#8af242', opacity: 0.9 },
  { left: '53%', width: '8%', delay: '0.11s', color: '#3b8c1d', opacity: 0.72 },
  { left: '64%', width: '3.5%', delay: '0.03s', color: '#65c429', opacity: 0.85 },
  { left: '72%', width: '8%', delay: '0.14s', color: '#214d12', opacity: 0.58 },
  { left: '83%', width: '4%', delay: '0.07s', color: '#65c429', opacity: 0.75 },
  { left: '90%', width: '6%', delay: '0.1s', color: '#16310e', opacity: 0.5 },
];

export function IntroSplash({
  runId,
  durationMs = 1550,
  playSound = true,
  onComplete,
}: IntroSplashProps) {
  useEffect(() => {
    if (runId === null) return;

    if (playSound) {
      playGrinchIntroSound();
    }

    const timer = window.setTimeout(() => {
      onComplete();
    }, durationMs);

    return () => {
      window.clearTimeout(timer);
    };
  }, [runId, durationMs, playSound, onComplete]);

  if (runId === null || typeof document === 'undefined') return null;

  const animDuration = `${durationMs}ms`;

  return createPortal(
    <div
      key={runId}
      style={{ animationDuration: animDuration }}
      className="grinch-intro-veil fixed inset-0 z-[100] bg-[#030503] flex items-center justify-center overflow-hidden select-none"
      aria-label="Ouverture GrinchTV"
      role="status"
      onClick={onComplete}
    >
      {/* Radial emerald cinema glow */}
      <div
        style={{ animationDuration: animDuration }}
        className="grinch-intro-glow absolute inset-0 pointer-events-none"
        aria-hidden="true"
      />

      {/* Netflix-style sweeping vertical light ribbons */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none" aria-hidden="true">
        {RIBBON_BARS.map((bar, idx) => (
          <span
            key={idx}
            style={{
              left: bar.left,
              width: bar.width,
              animationDelay: bar.delay,
              animationDuration: animDuration,
              background: `linear-gradient(180deg, transparent 0%, ${bar.color} 32%, ${bar.color} 68%, transparent 100%)`,
              opacity: bar.opacity,
            }}
            className="grinch-intro-ribbon absolute top-0 bottom-0 block"
          />
        ))}
      </div>

      {/* Horizontal razor lens flare */}
      <div
        style={{ animationDuration: animDuration }}
        className="grinch-intro-flare absolute left-0 right-0 h-[2px] pointer-events-none"
        aria-hidden="true"
      />

      {/* Center Mark + Wordmark zoom-through */}
      <div
        style={{ animationDuration: animDuration }}
        className="grinch-intro-logo relative z-10 flex flex-col items-center gap-4 px-6"
      >
        <div className="relative flex items-center justify-center">
          <div
            className="absolute -inset-6 rounded-full bg-[#65c429]/25 blur-2xl pointer-events-none"
            aria-hidden="true"
          />
          <div className="relative scale-[1.9] sm:scale-[2.3] drop-shadow-[0_0_28px_rgba(101,196,41,0.72)]">
            <GrinchLogo size="lg" />
          </div>
        </div>

        <div
          style={{ animationDuration: animDuration }}
          className="grinch-intro-wordmark mt-6 font-display text-4xl sm:text-6xl font-extrabold text-[#f3f5f1] tracking-tight drop-shadow-[0_6px_30px_rgba(101,196,41,0.45)]"
        >
          Grinch<span className="text-[#65c429]">TV</span>
        </div>
      </div>
    </div>,
    document.body
  );
}
