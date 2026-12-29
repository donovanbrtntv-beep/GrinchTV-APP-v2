import { useEffect, useRef } from 'react';
import { subscribeEpgFrame } from '../lib/epgSync';

interface LiveEpgBarProps {
  start: number;
  stop: number;
  /** Décalage total en ms soustrait à Date.now() pour recoller au retard réel du flux. */
  delayMs?: number;
  trackClassName?: string;
  barClassName?: string;
  onEnded?: () => void;
}

export function LiveEpgBar({
  start,
  stop,
  delayMs = 0,
  trackClassName = 'h-1.5 w-full rounded-full bg-[#1d271c] overflow-hidden',
  barClassName = 'h-full w-full origin-left bg-[#65c429] rounded-full will-change-transform',
  onEnded,
}: LiveEpgBarProps) {
  const barRef = useRef<HTMLDivElement>(null);
  const endedRef = useRef(false);
  const onEndedRef = useRef(onEnded);
  onEndedRef.current = onEnded;

  useEffect(() => {
    endedRef.current = false;
  }, [start, stop, delayMs]);

  useEffect(() => {
    const duration = Math.max(1, stop - start);
    return subscribeEpgFrame((nowMs) => {
      const effectiveNow = nowMs - delayMs;
      const ratio = Math.min(1, Math.max(0, (effectiveNow - start) / duration));
      if (barRef.current) {
        barRef.current.style.transform = `scaleX(${ratio})`;
      }
      if (effectiveNow >= stop && !endedRef.current) {
        endedRef.current = true;
        onEndedRef.current?.();
      }
    });
  }, [start, stop, delayMs]);

  const duration = Math.max(1, stop - start);
  const initialRatio = Math.min(1, Math.max(0, (Date.now() - delayMs - start) / duration));

  return (
    <div className={trackClassName}>
      <div
        ref={barRef}
        className={barClassName}
        style={{ transform: `scaleX(${initialRatio})` }}
      />
    </div>
  );
}
