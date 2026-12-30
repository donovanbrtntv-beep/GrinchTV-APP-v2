import { ArrowLeft, Shield, ShieldOff } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { BlinkFluxConfig, MoviezConfig } from '../lib/storage';
import {
  buildBlinkFluxCleanProxyUrl,
  buildBlinkFluxEmbedUrl,
  buildHeiwaStreamEmbedUrl,
  buildMoviezCleanProxyUrl,
  buildMoviezEmbedUrl,
  buildNyxoraCleanProxyUrl,
  buildNyxoraEmbedUrl,
  checkBlinkFluxAvailability,
  checkMoviezAvailability,
  checkNyxoraAvailability,
} from '../lib/tmdb';
import type { PlaybackTarget } from '../types';

type PlayerSource = 'heiwa' | 'blinkflux' | 'moviez' | 'nyxora';

interface CinemaPlayerProps {
  target: PlaybackTarget | null;
  onClose: () => void;
  streamBaseUrl?: string;
  blinkFluxConfig?: BlinkFluxConfig;
  moviezConfig?: MoviezConfig;
  onUpdateProgress?: (update: {
    id: number;
    type: PlaybackTarget['type'];
    season: number;
    episode: number;
    progressMinutes: number;
    durationMinutes?: number;
    completed?: boolean;
  }) => void;
  onMarkEpisodeWatched?: (tvId: number, season: number, episode: number) => void;
}

interface ParsedPlaybackMessage {
  event: string;
  rawSeconds: number | null;
  minutes: number | null;
  durationMinutes: number | null;
  ended: boolean;
  immediate: boolean;
  fromInjectedTracker: boolean;
}

function toFiniteNumber(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const num = Number(val);
    if (Number.isFinite(num)) return num;
  }
  return null;
}

function parsePlaybackFromMessage(data: unknown): ParsedPlaybackMessage | null {
  if (!data) return null;
  let obj: Record<string, unknown> | null = null;
  if (typeof data === 'object') {
    obj = data as Record<string, unknown>;
  } else if (typeof data === 'string' && data.trim().startsWith('{')) {
    try {
      obj = JSON.parse(data) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  if (!obj) return null;

  const fromInjectedTracker = obj.__grinchtv_video === true;
  const nested =
    obj.data && typeof obj.data === 'object'
      ? (obj.data as Record<string, unknown>)
      : obj.payload && typeof obj.payload === 'object'
        ? (obj.payload as Record<string, unknown>)
        : obj.detail && typeof obj.detail === 'object'
          ? (obj.detail as Record<string, unknown>)
          : obj;

  const rawEvent = String(obj.event ?? obj.type ?? obj.status ?? nested.event ?? nested.status ?? '')
    .trim()
    .toLowerCase();
  const explicitEnded =
    rawEvent === 'ended' ||
    rawEvent === 'complete' ||
    rawEvent === 'completed' ||
    rawEvent === 'finished' ||
    nested.ended === true ||
    obj.ended === true;

  const rawSeconds = toFiniteNumber(
    nested.currentTime ??
      nested.current_time ??
      nested.curTime ??
      nested.time ??
      nested.position ??
      nested.watchTime ??
      nested.seconds ??
      (typeof nested.progress === 'number' ? nested.progress : undefined)
  );
  const rawDuration = toFiniteNumber(
    nested.duration ?? nested.totalTime ?? nested.total_time ?? nested.total ?? nested.length
  );
  const rawPercent = toFiniteNumber(nested.percent ?? nested.percentage);

  const durationMinutes =
    rawDuration !== null && rawDuration > 60
      ? Math.min(600, Math.round(rawDuration / 60))
      : null;

  const minutes =
    rawSeconds !== null && rawSeconds >= 0
      ? rawSeconds >= 60
        ? Math.min(600, Math.floor(rawSeconds / 60))
        : rawSeconds >= 20
          ? 1
          : 0
      : null;

  const nearEndByDuration =
    rawSeconds !== null &&
    rawDuration !== null &&
    rawDuration > 60 &&
    rawSeconds / rawDuration >= 0.9;

  const nearEndByPercent =
    rawPercent !== null &&
    rawPercent >= (rawPercent > 1 ? 90 : 0.9);

  const ended = explicitEnded || nearEndByDuration || nearEndByPercent;
  const immediate =
    ended || rawEvent === 'pause' || rawEvent === 'seeked' || rawEvent === 'ended';

  if (minutes === null && durationMinutes === null && !ended && rawEvent !== 'ready') {
    return null;
  }

  return {
    event: rawEvent,
    rawSeconds: rawSeconds !== null && rawSeconds >= 0 ? Math.floor(rawSeconds) : null,
    minutes,
    durationMinutes,
    ended,
    immediate,
    fromInjectedTracker,
  };
}

export function CinemaPlayer({
  target,
  onClose,
  streamBaseUrl,
  blinkFluxConfig,
  moviezConfig,
  onUpdateProgress,
  onMarkEpisodeWatched,
}: CinemaPlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const hideTimerRef = useRef<number | null>(null);
  const hoveringControlsRef = useRef(false);
  const lastSavedRef = useRef<{ season: number; episode: number; minutes: number } | null>(null);
  const activeEpisodeRef = useRef<{ season: number; episode: number }>({ season: 1, episode: 1 });
  const autoMinutesRef = useRef(0);
  const lastDurationRef = useRef<number | null>(null);
  const initMinutesRef = useRef(0);
  const lastAutoSaveTsRef = useRef(0);
  const autoMarkedKeyRef = useRef<string | null>(null);
  const receivedIframeTimeRef = useRef(false);
  const accumulatedMsRef = useRef(0);
  const lastTickTsRef = useRef<number>(Date.now());

  const [reloadKey, setReloadKey] = useState(0);
  const [blockPopups, setBlockPopups] = useState(true);
  const [activeSource, setActiveSource] = useState<PlayerSource>('heiwa');
  const [blinkFluxAvailable, setBlinkFluxAvailable] = useState<boolean | null>(null);
  const [moviezAvailable, setMoviezAvailable] = useState<boolean | null>(null);
  const [nyxoraAvailable, setNyxoraAvailable] = useState<boolean | null>(null);
  const [controlsVisible, setControlsVisible] = useState(true);

  const scheduleHide = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
    }
    hideTimerRef.current = window.setTimeout(() => {
      if (!hoveringControlsRef.current) {
        setControlsVisible(false);
      }
    }, 4000);
  }, []);

  const revealControls = useCallback(() => {
    setControlsVisible(true);
    scheduleHide();
  }, [scheduleHide]);

  const markCurrentEpisodeComplete = useCallback(
    (season: number, episode: number) => {
      if (!target || target.type !== 'tv' || !onMarkEpisodeWatched) return;
      const key = `${target.id}:${season}x${episode}`;
      if (autoMarkedKeyRef.current === key) return;
      autoMarkedKeyRef.current = key;
      onMarkEpisodeWatched(target.id, season, episode);
    },
    [target, onMarkEpisodeWatched]
  );

  const commitAutoProgress = useCallback(
    (minutes: number, durationMinutes?: number | null, ended = false) => {
      if (!target || !onUpdateProgress) return;
      const s =
        target.type === 'tv'
          ? Math.max(1, Math.min(5000, Math.round(activeEpisodeRef.current.season) || 1))
          : 0;
      const ep =
        target.type === 'tv'
          ? Math.max(1, Math.min(5000, Math.round(activeEpisodeRef.current.episode) || 1))
          : 0;
      const knownDur = durationMinutes ?? lastDurationRef.current ?? target.durationMinutes ?? null;
      if (knownDur !== null && knownDur > 0) {
        lastDurationRef.current = knownDur;
      }
      const rawMin = ended && knownDur && knownDur > 0 && minutes < knownDur ? knownDur : minutes;
      const min = Math.max(0, Math.min(600, Math.round(rawMin) || 0));
      const completed =
        ended ||
        (knownDur !== null && knownDur > 0 && min >= Math.max(1, Math.floor(knownDur * 0.9)));

      if (completed && target.type === 'tv') {
        markCurrentEpisodeComplete(s, ep);
      }

      if (min === 0 && !completed) return;

      const prev = lastSavedRef.current;
      if (prev && prev.season === s && prev.episode === ep && prev.minutes === min && !completed) {
        return;
      }
      lastSavedRef.current = { season: s, episode: ep, minutes: min };
      onUpdateProgress({
        id: target.id,
        type: target.type,
        season: s,
        episode: ep,
        progressMinutes: min,
        durationMinutes: knownDur ?? undefined,
        completed,
      });
    },
    [target, onUpdateProgress, markCurrentEpisodeComplete]
  );

  const toggleFullscreen = useCallback(async () => {
    const el = containerRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await el.requestFullscreen();
      }
    } catch {
      // Full-viewport fixed inset-0 remains active if native fullscreen is unavailable
    }
  }, []);

  const flushElapsedFallback = useCallback(() => {
    const now = Date.now();
    if (!document.hidden) {
      accumulatedMsRef.current += Math.max(0, now - lastTickTsRef.current);
    }
    lastTickTsRef.current = now;
    if (receivedIframeTimeRef.current) return;
    const elapsedMin = Math.floor(accumulatedMsRef.current / 60_000);
    if (elapsedMin <= 0) return;
    const nextMin = Math.min(600, initMinutesRef.current + elapsedMin);
    if (nextMin > autoMinutesRef.current) {
      autoMinutesRef.current = nextMin;
      commitAutoProgress(nextMin, null, false);
    }
  }, [commitAutoProgress]);

  useEffect(() => {
    if (!target) return;
    const initS = target.type === 'tv' ? Math.max(1, target.season || 1) : 0;
    const initE = target.type === 'tv' ? Math.max(1, target.episode || 1) : 0;
    const initM = Math.max(0, target.progressMinutes || 0);
    activeEpisodeRef.current = { season: initS || 1, episode: initE || 1 };
    initMinutesRef.current = initM;
    autoMinutesRef.current = initM;
    lastDurationRef.current = target.durationMinutes ?? null;
    lastAutoSaveTsRef.current = 0;
    autoMarkedKeyRef.current = null;
    receivedIframeTimeRef.current = false;
    accumulatedMsRef.current = 0;
    lastTickTsRef.current = Date.now();
    lastSavedRef.current = { season: initS, episode: initE, minutes: initM };
    setActiveSource('heiwa');
    setBlinkFluxAvailable(null);
    setMoviezAvailable(null);
    setNyxoraAvailable(null);

    const controller = new AbortController();
    void checkBlinkFluxAvailability({
      tmdbId: target.id,
      type: target.type,
      season: target.season,
      episode: target.episode,
      config: blinkFluxConfig,
      signal: controller.signal,
    }).then((ok) => {
      if (!controller.signal.aborted) {
        setBlinkFluxAvailable(ok);
      }
    });
    void checkMoviezAvailability({
      tmdbId: target.id,
      type: target.type,
      season: target.season,
      episode: target.episode,
      config: moviezConfig,
      signal: controller.signal,
    }).then((ok) => {
      if (!controller.signal.aborted) {
        setMoviezAvailable(ok);
      }
    });
    void checkNyxoraAvailability({
      tmdbId: target.id,
      type: target.type,
      season: target.season,
      episode: target.episode,
      signal: controller.signal,
    }).then((ok) => {
      if (!controller.signal.aborted) {
        setNyxoraAvailable(ok);
      }
    });
    return () => controller.abort();
  }, [
    target?.id,
    target?.type,
    target?.season,
    target?.episode,
    target?.progressMinutes,
    target?.durationMinutes,
    blinkFluxConfig,
    moviezConfig,
  ]);

  useEffect(() => {
    if (!target) return;
    document.body.style.overflow = 'hidden';
    window.GrinchAndroid?.setPlayerMode?.(true);
    revealControls();
    const raf = window.requestAnimationFrame(() => {
      closeBtnRef.current?.focus({ preventScroll: true });
    });

    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'SELECT' || tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'Escape' && !document.fullscreenElement) {
        e.preventDefault();
        e.stopPropagation();
        flushElapsedFallback();
        if (autoMinutesRef.current > 0) {
          commitAutoProgress(autoMinutesRef.current, lastDurationRef.current, false);
        }
        onClose();
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        toggleFullscreen();
      } else if (
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown' ||
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight'
      ) {
        if (!controlsVisible) {
          e.preventDefault();
          revealControls();
          window.requestAnimationFrame(() => {
            closeBtnRef.current?.focus({ preventScroll: true });
          });
        } else {
          revealControls();
        }
      } else if (e.key === 'Enter' || e.key === ' ') {
        const targetEl = e.target as HTMLElement | null;
        const tag = targetEl?.tagName;
        const isInteractive =
          tag === 'BUTTON' ||
          tag === 'A' ||
          tag === 'INPUT' ||
          targetEl?.getAttribute('role') === 'button';
        if (isInteractive) {
          return;
        }
        e.preventDefault();
        setControlsVisible((prev) => {
          const next = !prev;
          if (next) revealControls();
          else if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current);
          return next;
        });
      }
    };
    const onWindowBlur = () => {
      if (document.activeElement?.tagName === 'IFRAME') {
        revealControls();
      }
    };
    const onVisibilityChange = () => {
      const now = Date.now();
      if (document.hidden) {
        accumulatedMsRef.current += Math.max(0, now - lastTickTsRef.current);
      }
      lastTickTsRef.current = now;
    };
    const onMessage = (event: MessageEvent) => {
      if (event.source === window || event.source === null) return;
      const rawData = event.data;

      // Track episode switch inside HeiwaStream embed SPA
      if (
        rawData &&
        typeof rawData === 'object' &&
        (rawData as Record<string, unknown>).__grinchtv_route === true
      ) {
        const route = rawData as Record<string, unknown>;
        const rTmdb = toFiniteNumber(route.tmdbId);
        const rSeason = toFiniteNumber(route.season);
        const rEpisode = toFiniteNumber(route.episode);
        if (
          target.type === 'tv' &&
          rTmdb === target.id &&
          rSeason !== null &&
          rEpisode !== null &&
          rSeason >= 1 &&
          rEpisode >= 1
        ) {
          const prev = activeEpisodeRef.current;
          if (prev.season !== rSeason || prev.episode !== rEpisode) {
            activeEpisodeRef.current = { season: rSeason, episode: rEpisode };
            initMinutesRef.current = 0;
            autoMinutesRef.current = 0;
            lastDurationRef.current = null;
            accumulatedMsRef.current = 0;
            lastTickTsRef.current = Date.now();
            lastSavedRef.current = { season: rSeason, episode: rEpisode, minutes: 0 };
          }
        }
        return;
      }

      const fromInjectedTracker =
        rawData !== null &&
        typeof rawData === 'object' &&
        (rawData as Record<string, unknown>).__grinchtv_video === true;

      const fromOurIframe =
        iframeRef.current?.contentWindow !== null &&
        iframeRef.current?.contentWindow !== undefined &&
        event.source === iframeRef.current.contentWindow;

      let allowedOrigin = '';
      if (streamBaseUrl) {
        try {
          allowedOrigin = new URL(streamBaseUrl).origin;
        } catch {
          allowedOrigin = '';
        }
      }
      let blinkOrigin = '';
      if (blinkFluxConfig?.baseUrl) {
        try {
          blinkOrigin = new URL(blinkFluxConfig.baseUrl).origin;
        } catch {
          blinkOrigin = '';
        }
      }
      const isAllowed =
        fromInjectedTracker ||
        fromOurIframe ||
        (allowedOrigin ? event.origin === allowedOrigin : event.origin.includes('heiwastream')) ||
        (blinkOrigin ? event.origin === blinkOrigin : event.origin.includes('blinkflux')) ||
        event.origin.includes('moviez.ac');
      if (!isAllowed) return;

      const parsed = parsePlaybackFromMessage(rawData);
      if (!parsed) return;

      if (parsed.durationMinutes !== null) {
        lastDurationRef.current = parsed.durationMinutes;
      }

      receivedIframeTimeRef.current = true;
      const now = Date.now();

      if (parsed.ended) {
        const endMin = parsed.durationMinutes ?? parsed.minutes ?? autoMinutesRef.current;
        autoMinutesRef.current = endMin;
        lastAutoSaveTsRef.current = now;
        commitAutoProgress(endMin, parsed.durationMinutes, true);
        return;
      }

      if (parsed.minutes === null || parsed.minutes === 0) return;

      autoMinutesRef.current = parsed.minutes;
      if (parsed.immediate || now - lastAutoSaveTsRef.current >= 5000) {
        lastAutoSaveTsRef.current = now;
        commitAutoProgress(parsed.minutes, parsed.durationMinutes, false);
      }
    };

    const elapsedInterval = window.setInterval(flushElapsedFallback, 15_000);

    document.addEventListener('keydown', onKey, true);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('blur', onWindowBlur);
    window.addEventListener('message', onMessage);

    return () => {
      window.cancelAnimationFrame(raf);
      document.body.style.overflow = '';
      window.GrinchAndroid?.setPlayerMode?.(false);
      window.clearInterval(elapsedInterval);
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
      }
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('message', onMessage);
    };
  }, [
    target,
    activeSource,
    controlsVisible,
    onClose,
    revealControls,
    toggleFullscreen,
    commitAutoProgress,
    flushElapsedFallback,
    streamBaseUrl,
    blinkFluxConfig,
  ]);

  useEffect(() => {
    if (!target) return;
    revealControls();
  }, [target?.id, target?.type, target?.season, target?.episode, revealControls]);

  useEffect(() => {
    if (!target || controlsVisible) return;
    const container = containerRef.current;
    const activeEl = document.activeElement as HTMLElement | null;
    if (container && activeEl && activeEl !== container && activeEl.tagName !== 'IFRAME' && container.contains(activeEl)) {
      container.focus({ preventScroll: true });
    }
  }, [target, controlsVisible]);

  if (!target) return null;

  const embedUrl =
    activeSource === 'blinkflux'
      ? (blockPopups ? buildBlinkFluxCleanProxyUrl : buildBlinkFluxEmbedUrl)({
          tmdbId: target.id,
          type: target.type,
          season: target.season,
          episode: target.episode,
          config: blinkFluxConfig,
        })
      : activeSource === 'moviez'
        ? (blockPopups ? buildMoviezCleanProxyUrl : buildMoviezEmbedUrl)({
            tmdbId: target.id,
            type: target.type,
            season: target.season,
            episode: target.episode,
            config: moviezConfig,
          })
        : activeSource === 'nyxora'
          ? (blockPopups ? buildNyxoraCleanProxyUrl : buildNyxoraEmbedUrl)({
              tmdbId: target.id,
              type: target.type,
              season: target.season,
              episode: target.episode,
            })
          : buildHeiwaStreamEmbedUrl({
              tmdbId: target.id,
              type: target.type,
              season: target.season,
              episode: target.episode,
              baseUrl: streamBaseUrl,
            });

  const handleSelectSource = (src: PlayerSource) => {
    if (src === activeSource) {
      return;
    }
    flushElapsedFallback();
    if (autoMinutesRef.current > 0) {
      commitAutoProgress(autoMinutesRef.current, lastDurationRef.current, false);
    }
    receivedIframeTimeRef.current = false;
    lastAutoSaveTsRef.current = 0;
    setActiveSource(src);
    setReloadKey((k) => k + 1);
    revealControls();
  };

  const onControlsEnter = () => {
    hoveringControlsRef.current = true;
    setControlsVisible(true);
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
    }
  };

  const onControlsLeave = () => {
    hoveringControlsRef.current = false;
    scheduleHide();
  };

  const handleClose = () => {
    flushElapsedFallback();
    if (autoMinutesRef.current > 0) {
      commitAutoProgress(autoMinutesRef.current, lastDurationRef.current, false);
    }
    onClose();
  };

  return (
    <div
      ref={containerRef}
      tabIndex={-1}
      onMouseMove={revealControls}
      onClick={(e) => {
        const targetEl = e.target as HTMLElement;
        if (targetEl.closest('button') || targetEl.closest('input')) return;
        setControlsVisible((prev) => {
          const next = !prev;
          if (next) revealControls();
          else if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current);
          return next;
        });
      }}
      onFocusCapture={() => {
        if (controlsVisible) revealControls();
      }}
      className="fixed inset-0 z-50 h-full w-full bg-black overflow-hidden outline-none"
      role="dialog"
      aria-modal="true"
      aria-label={`Lecteur plein écran ${target.title}`}
    >
      {/* Edge-to-edge Fullscreen Player Iframe (stable key prevents accidental reload when reset flag clears) */}
      <iframe
        ref={iframeRef}
        key={`${target.type}-${target.id}-${target.season || 1}-${target.episode || 1}-${activeSource}-${reloadKey}-${blockPopups ? 'sb' : 'open'}`}
        src={embedUrl}
        title={`Lecteur ${target.title}`}
        allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
        allowFullScreen
        sandbox={
          blockPopups
            ? 'allow-scripts allow-same-origin allow-forms allow-presentation'
            : undefined
        }
        referrerPolicy={
          activeSource === 'blinkflux' || activeSource === 'moviez' ? 'no-referrer' : 'origin'
        }
        className="absolute inset-0 h-full w-full border-0 bg-black"
      />

      {/* Wake sensor over iframe ONLY while controls are hidden: first mouse move anywhere brings back Retour + passes clicks through */}
      <div
        onMouseMove={revealControls}
        onMouseDown={revealControls}
        className={`fixed inset-0 z-10 ${
          controlsVisible ? 'pointer-events-none' : 'pointer-events-auto'
        }`}
        aria-hidden="true"
      />

      {/* Floating Auto-Hiding Top Bar (Retour + Anti-popup + Title on the left; top-right and bottom free for HeiwaStream controls) */}
      <div
        className={`fixed top-0 left-0 right-0 z-30 px-4 sm:px-6 pt-4 pb-10 bg-gradient-to-b from-black/88 via-black/45 to-transparent flex items-center justify-between gap-4 pointer-events-none transition-all duration-300 ${
          controlsVisible
            ? 'opacity-100 translate-y-0'
            : 'opacity-0 -translate-y-2'
        }`}
      >
        <div
          onMouseEnter={onControlsEnter}
          onMouseLeave={onControlsLeave}
          className={`min-w-0 flex flex-wrap items-center gap-2 sm:gap-2.5 ${
            controlsVisible ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
        >
          <button
            ref={closeBtnRef}
            type="button"
            onClick={handleClose}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-black/65 backdrop-blur-md border border-white/20 text-sm font-medium text-[#f3f5f1] hover:bg-black/90 hover:border-white/35 transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Retour</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setBlockPopups((prev) => !prev);
              setReloadKey((k) => k + 1);
            }}
            aria-pressed={blockPopups}
            title={
              blockPopups
                ? 'Anti-popup actif (désactivez si le lecteur bloque)'
                : 'Anti-popup désactivé'
            }
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl backdrop-blur-md border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              blockPopups
                ? 'bg-[#1a2b16]/85 border-[#65c429]/50 text-[#7be03e]'
                : 'bg-black/55 border-white/15 text-[#d7dfd6] hover:bg-black/80 hover:text-white'
            }`}
          >
            {blockPopups ? (
              <Shield className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <ShieldOff className="h-3.5 w-3.5 shrink-0" />
            )}
            <span className="hidden sm:inline">Anti-popup</span>
          </button>

          <div
            className="inline-flex items-center rounded-xl bg-black/60 backdrop-blur-md border border-white/15 p-0.5 shrink-0"
            role="group"
            aria-label="Choisir la source vidéo"
          >
            <button
              type="button"
              onClick={() => handleSelectSource('heiwa')}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                activeSource === 'heiwa'
                  ? 'bg-[#65c429] text-[#071104] font-semibold'
                  : 'text-[#d7dfd6] hover:text-white'
              }`}
            >
              HeiwaStream
            </button>
            <button
              type="button"
              onClick={() => handleSelectSource('blinkflux')}
              title={
                blinkFluxAvailable === true
                  ? 'BlinkFlux MP4 VF disponible pour ce titre'
                  : blinkFluxAvailable === false
                    ? 'Non référencé sur BlinkFlux pour ce titre'
                    : 'Lecteur de secours BlinkFlux MP4 VF'
              }
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                activeSource === 'blinkflux'
                  ? 'bg-[#65c429] text-[#071104] font-semibold'
                  : blinkFluxAvailable === false
                    ? 'text-[#7c877b] hover:text-[#c5cfc4]'
                    : 'text-[#d7dfd6] hover:text-white'
              }`}
            >
              {blinkFluxAvailable === true && activeSource !== 'blinkflux' && (
                <span className="h-1.5 w-1.5 rounded-full bg-[#65c429]" aria-hidden="true" />
              )}
              <span>BlinkFlux MP4</span>
            </button>
            <button
              type="button"
              onClick={() => handleSelectSource('moviez')}
              title={
                moviezAvailable === true
                  ? 'Moviez VF disponible pour ce titre (sans pub)'
                  : moviezAvailable === false
                    ? 'Non référencé sur Moviez pour ce titre'
                    : 'Lecteur Moviez VF (sans pub)'
              }
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                activeSource === 'moviez'
                  ? 'bg-[#65c429] text-[#071104] font-semibold'
                  : moviezAvailable === false
                    ? 'text-[#7c877b] hover:text-[#c5cfc4]'
                    : 'text-[#d7dfd6] hover:text-white'
              }`}
            >
              {moviezAvailable === true && activeSource !== 'moviez' && (
                <span className="h-1.5 w-1.5 rounded-full bg-[#65c429]" aria-hidden="true" />
              )}
              <span>Moviez</span>
            </button>
            <button
              type="button"
              onClick={() => handleSelectSource('nyxora')}
              title={
                nyxoraAvailable === true
                  ? 'Nyxora VF disponible pour ce titre'
                  : nyxoraAvailable === false
                    ? 'Non référencé sur Nyxora pour ce titre'
                    : 'Lecteur Nyxora VF'
              }
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                activeSource === 'nyxora'
                  ? 'bg-[#65c429] text-[#071104] font-semibold'
                  : nyxoraAvailable === false
                    ? 'text-[#7c877b] hover:text-[#c5cfc4]'
                    : 'text-[#d7dfd6] hover:text-white'
              }`}
            >
              {nyxoraAvailable === true && activeSource !== 'nyxora' && (
                <span className="h-1.5 w-1.5 rounded-full bg-[#65c429]" aria-hidden="true" />
              )}
              <span>Nyxora</span>
            </button>
          </div>

          <div className="min-w-0 pl-1 hidden md:block">
            <h2 className="font-display text-sm sm:text-base font-bold text-white truncate drop-shadow">
              {target.title}
            </h2>
            <p className="text-xs text-[#c5cfc4] truncate tabular-nums">
              {target.type === 'tv'
                ? `${target.isAnime ? 'Anime' : 'Série'}${target.release_year ? ` · ${target.release_year}` : ''}`
                : `Film${target.release_year ? ` · ${target.release_year}` : ''}`}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
