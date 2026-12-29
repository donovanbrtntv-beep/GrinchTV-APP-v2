import Hls from 'hls.js';
import {
  ArrowLeft,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Layers,
  LayoutGrid,
  List,
  Loader2,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
  Search,
  Star,
  Tv,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  EpgGuideMap,
  formatEpgTime,
  getChannelEpg,
  getChannelEpgLogo,
} from '../lib/iptv';
import {
  clearChannelStreamHealth,
  getStreamHealthStatus,
  recordStreamFailure,
  recordStreamHealthy,
  sortStreamsByHealth,
  type StreamFailureKind,
} from '../lib/streamHealth';
import {
  computeDelayFromProgramDateTime,
  estimateUpstreamDelayMs,
  getAutoStreamDelayMs,
  recordAutoStreamDelayMs,
} from '../lib/epgSync';
import type { IptvChannel } from '../types';
import { LiveEpgBar } from './LiveEpgBar';
import { TvTonightGuide } from './TvTonightGuide';

interface LiveTvViewProps {
  channels: IptvChannel[];
  loadingPlaylist: boolean;
  playlistError: string | null;
  epgGuide: EpgGuideMap | null;
  loadingEpg: boolean;
  activeChannel: IptvChannel | null;
  onSelectChannel: (channel: IptvChannel) => void;
  favorites: string[];
  onToggleFavorite: (channelId: string) => void;
  fullscreenTrigger?: number;
  onFullscreenConsumed?: () => void;
  onPlayerOpenChange?: (open: boolean) => void;
  onBeforeOpenChannel?: (openFn: () => void) => void;
  onMinimizeToMini?: (channel: IptvChannel, streamIndex: number, useProxy: boolean) => void;
}

function ChannelLogo({
  logo,
  fallbackLogo,
  name,
  className = 'h-full w-full object-contain p-1.5',
}: {
  logo: string;
  fallbackLogo?: string;
  name: string;
  className?: string;
}) {
  const [stage, setStage] = useState<'primary' | 'fallback' | 'text'>(() =>
    logo ? 'primary' : fallbackLogo ? 'fallback' : 'text'
  );

  useEffect(() => {
    setStage(logo ? 'primary' : fallbackLogo ? 'fallback' : 'text');
  }, [logo, fallbackLogo]);

  const activeSrc =
    stage === 'primary' ? logo : stage === 'fallback' ? fallbackLogo : '';

  if (stage === 'text' || !activeSrc) {
    const initials = name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join('');
    return (
      <div className="h-full w-full flex items-center justify-center bg-[#141b13] text-[#65c429] font-display font-bold text-base tracking-tight">
        {initials || <Tv className="h-5 w-5" />}
      </div>
    );
  }

  return (
    <img
      src={activeSrc}
      alt={name}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => {
        if (stage === 'primary' && fallbackLogo && fallbackLogo !== logo) {
          setStage('fallback');
        } else {
          setStage('text');
        }
      }}
      className={className}
    />
  );
}

function formatRemaining(stopTs: number, nowTs: number): string {
  const secs = Math.max(0, Math.round((stopTs - nowTs) / 1000));
  if (secs < 60) {
    return secs <= 1 ? 'se termine' : `${secs} s restantes`;
  }
  const mins = Math.round(secs / 60);
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m > 0 ? `${h} h ${m} min restantes` : `${h} h restantes`;
  }
  return mins <= 1 ? 'se termine bientôt' : `${mins} min restantes`;
}

function LiveEpgProgressBar({
  start,
  stop,
  delayMs = 0,
  onEnded,
}: {
  start: number;
  stop: number;
  delayMs?: number;
  onEnded?: () => void;
}) {
  const [labelNow, setLabelNow] = useState(() => Date.now());

  useEffect(() => {
    setLabelNow(Date.now());
    const id = window.setInterval(() => setLabelNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [start, stop, delayMs]);

  const effectiveNow = labelNow - delayMs;
  const duration = Math.max(1, stop - start);
  const ratio = Math.min(1, Math.max(0, (effectiveNow - start) / duration));
  const percent = ratio * 100;

  return (
    <div className="space-y-1">
      <LiveEpgBar
        start={start}
        stop={stop}
        delayMs={delayMs}
        trackClassName="h-2 w-full rounded-full bg-white/15 overflow-hidden"
        barClassName="h-full rounded-full bg-[#65c429] bg-[linear-gradient(90deg,#4da61c,#65c429,#8ae252)] shadow-[0_0_12px_rgba(101,196,41,0.55)]"
        onEnded={onEnded}
      />
      <div className="flex items-center justify-between text-[11px] font-mono text-[#9ea99d] tabular-nums">
        <span>{Math.floor(percent)}% écoulé</span>
        <span>{formatRemaining(stop, effectiveNow)}</span>
      </div>
    </div>
  );
}

function needsProxyFirst(url: string): boolean {
  if (!url || typeof window === 'undefined') return false;
  if (window.location.protocol !== 'https:') return false;
  const lower = url.toLowerCase();
  return lower.startsWith('http://') || lower.includes('vavoo.to/');
}

export function LiveTvView({
  channels,
  loadingPlaylist,
  playlistError,
  epgGuide,
  loadingEpg,
  activeChannel,
  onSelectChannel,
  favorites,
  onToggleFavorite,
  fullscreenTrigger = 0,
  onFullscreenConsumed,
  onPlayerOpenChange,
  onBeforeOpenChannel,
  onMinimizeToMini,
}: LiveTvViewProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const playerWrapperRef = useRef<HTMLDivElement>(null);
  const playButtonRef = useRef<HTMLButtonElement>(null);
  const drawerBtnRef = useRef<HTMLButtonElement>(null);
  const drawerCloseBtnRef = useRef<HTMLButtonElement>(null);
  const activeDrawerChannelRef = useRef<HTMLButtonElement>(null);
  const fluxTriggerRef = useRef<HTMLButtonElement>(null);
  const fluxFirstBtnRef = useRef<HTMLButtonElement>(null);
  const guideTriggerRef = useRef<HTMLButtonElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const hoveringOverlayRef = useRef(false);
  const failedStreamsRef = useRef<Set<number>>(new Set());
  const attemptIdRef = useRef(0);
  const watchdogRef = useRef<number | null>(null);
  const loopRetryTimerRef = useRef<number | null>(null);

  const [playerOpen, setPlayerOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [fluxDrawerOpen, setFluxDrawerOpen] = useState(false);
  const [epgDelayVersion, setEpgDelayVersion] = useState(0);
  const [liveMeasuredDelayMs, setLiveMeasuredDelayMs] = useState<number | null>(null);
  const lastPdtAtRef = useRef(0);
  const [activeStreamIndex, setActiveStreamIndex] = useState(0);
  const [overlayVisible, setOverlayVisible] = useState(true);
  const [isNativeFullscreen, setIsNativeFullscreen] = useState(false);

  const [useProxy, setUseProxy] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [autoSwitchNotice, setAutoSwitchNotice] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [levels, setLevels] = useState<Array<{ index: number; label: string }>>([]);
  const [currentLevel, setCurrentLevel] = useState(-1);
  const [reloadTick, setReloadTick] = useState(0);
  const [healthVersion, setHealthVersion] = useState(0);
  const [healthSortTick, setHealthSortTick] = useState(0);

  const [selectedGroup, setSelectedGroup] = useState('Toutes');
  const [searchTerm, setSearchTerm] = useState('');
  const [drawerSearch, setDrawerSearch] = useState('');
  const [drawerFavOnly, setDrawerFavOnly] = useState(false);
  const [showFavoritesOnly, setShowFavoritesOnly] = useState(false);
  const [viewMode, setViewMode] = useState<'grid' | 'tonight'>('grid');
  const [visibleLimit, setVisibleLimit] = useState(60);
  const [nowTick, setNowTick] = useState(Date.now());

  useEffect(() => {
    const id = setInterval(() => setNowTick(Date.now()), 30000);
    return () => clearInterval(id);
  }, []);

  // Open fullscreen player when triggered from global search
  useEffect(() => {
    if (fullscreenTrigger > 0 && activeChannel) {
      onFullscreenConsumed?.();
      const openNow = () => {
        setPlayerOpen(true);
        setOverlayVisible(true);
      };
      if (onBeforeOpenChannel) {
        onBeforeOpenChannel(openNow);
      } else {
        openNow();
      }
    }
  }, [fullscreenTrigger, activeChannel, onFullscreenConsumed, onBeforeOpenChannel]);

  // Inform parent whether the fullscreen TV player is open (hides snow/lights)
  useEffect(() => {
    onPlayerOpenChange?.(playerOpen);
    return () => {
      if (playerOpen) onPlayerOpenChange?.(false);
    };
  }, [playerOpen, onPlayerOpenChange]);

  const scheduleHideOverlay = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
    }
    hideTimerRef.current = window.setTimeout(() => {
      if (!hoveringOverlayRef.current) {
        setOverlayVisible(false);
      }
    }, 3600);
  }, []);

  const revealOverlay = useCallback(() => {
    setOverlayVisible(true);
    scheduleHideOverlay();
  }, [scheduleHideOverlay]);

  useEffect(() => {
    if (loopRetryTimerRef.current !== null) {
      window.clearTimeout(loopRetryTimerRef.current);
      loopRetryTimerRef.current = null;
    }
    hoveringOverlayRef.current = false;
    failedStreamsRef.current.clear();
    const rawList =
      activeChannel?.streams && activeChannel.streams.length > 0
        ? activeChannel.streams
        : activeChannel?.url
          ? [{ url: activeChannel.url }]
          : [];
    const ordered = sortStreamsByHealth(rawList);
    const firstUrl = ordered[0]?.url || activeChannel?.url || '';
    setUseProxy(needsProxyFirst(firstUrl));
    setStreamError(null);
    setAutoSwitchNotice(null);
    setActiveStreamIndex(0);
    setFluxDrawerOpen(false);
    setLiveMeasuredDelayMs(null);
    lastPdtAtRef.current = 0;
    if (playerOpen) {
      revealOverlay();
    }
    return () => {
      if (loopRetryTimerRef.current !== null) {
        window.clearTimeout(loopRetryTimerRef.current);
        loopRetryTimerRef.current = null;
      }
    };
  }, [activeChannel, playerOpen, revealOverlay]);

  const toggleFullscreen = useCallback(async () => {
    const el = playerWrapperRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await el.requestFullscreen();
      }
    } catch {
      // Full-viewport fixed inset-0 stays active if native fullscreen is blocked
    }
  }, []);

  const closePlayer = useCallback(async () => {
    if (loopRetryTimerRef.current !== null) {
      window.clearTimeout(loopRetryTimerRef.current);
      loopRetryTimerRef.current = null;
    }
    hoveringOverlayRef.current = false;
    setDrawerOpen(false);
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch {
        // ignore
      }
    }
    setPlayerOpen(false);
  }, []);

  const activeStreams = useMemo(() => {
    void healthSortTick;
    if (!activeChannel) return [];
    const raw =
      activeChannel.streams && activeChannel.streams.length > 0
        ? activeChannel.streams
        : [
            {
              id: `${activeChannel.id}-flux-1`,
              url: activeChannel.url,
              label: 'Flux 1',
              rawName: activeChannel.name,
              qualityRank: 2,
            },
          ];
    return sortStreamsByHealth(raw);
  }, [activeChannel, healthSortTick]);

  // Menu Flux trié en temps réel (les flux rouges descendent immédiatement en bas,
  // et remontent dès qu'ils refonctionnent) sans déplacer l'index du lecteur actif.
  const drawerStreams = useMemo(() => {
    void healthVersion;
    return sortStreamsByHealth(activeStreams.map((src, origIdx) => ({ ...src, origIdx })));
  }, [activeStreams, healthVersion]);

  const safeStreamIndex =
    activeStreamIndex >= 0 && activeStreamIndex < activeStreams.length
      ? activeStreamIndex
      : 0;
  const activeStreamUrl =
    activeStreams[safeStreamIndex]?.url || activeChannel?.url || '';

  const tryNextStreamOrFail = useCallback(
    (
      failedIdx: number,
      _fallbackMessage: string,
      isRateLimited = false,
      failureKind: StreamFailureKind = 'fatal'
    ) => {
      if (activeStreams.length === 0) return false;

      if (loopRetryTimerRef.current !== null) {
        window.clearTimeout(loopRetryTimerRef.current);
        loopRetryTimerRef.current = null;
      }

      const failedUrl = activeStreams[failedIdx]?.url;
      if (failedUrl && !isRateLimited) {
        if (recordStreamFailure(failedUrl, failureKind)) {
          setHealthVersion((v) => v + 1);
        }
      }

      failedStreamsRef.current.add(failedIdx);
      for (let offset = 1; offset < activeStreams.length; offset++) {
        const nextIdx = (failedIdx + offset) % activeStreams.length;
        if (!failedStreamsRef.current.has(nextIdx)) {
          const nextUrl = activeStreams[nextIdx]?.url || '';
          const delayMs = isRateLimited ? 8000 : 800;
          setStreamError(null);
          setBuffering(true);
          setAutoSwitchNotice(
            isRateLimited
              ? `Limite de requêtes atteinte · Pause avant le Flux ${nextIdx + 1}...`
              : `Flux ${failedIdx + 1} indisponible · Passage auto au Flux ${nextIdx + 1}...`
          );
          loopRetryTimerRef.current = window.setTimeout(() => {
            loopRetryTimerRef.current = null;
            setUseProxy(needsProxyFirst(nextUrl));
            setStreamError(null);
            setActiveStreamIndex(nextIdx);
          }, delayMs);
          return true;
        }
      }

      // Tous les flux ont été testés : on recommence en boucle depuis le Flux 1 avec un délai anti-spam
      failedStreamsRef.current.clear();
      const restartIdx = 0;
      const firstUrl = activeStreams[0]?.url || '';
      const cooldownMs = isRateLimited ? 10000 : 5000;
      setStreamError(null);
      setBuffering(true);
      setAutoSwitchNotice(
        isRateLimited
          ? 'Limite de requêtes atteinte · Pause avant reprise au Flux 1...'
          : activeStreams.length > 1
            ? `Flux ${failedIdx + 1} indisponible · Reprise en boucle au Flux 1...`
            : 'Flux 1 indisponible · Nouvelle tentative en boucle...'
      );
      loopRetryTimerRef.current = window.setTimeout(() => {
        loopRetryTimerRef.current = null;
        setUseProxy(needsProxyFirst(firstUrl));
        setStreamError(null);
        setActiveStreamIndex(restartIdx);
        setReloadTick((k) => k + 1);
      }, cooldownMs);
      return true;
    },
    [activeStreams]
  );

  // HLS playback lifecycle (only runs while fullscreen player is open)
  useEffect(() => {
    const video = videoRef.current;
    if (!playerOpen || !video || !activeChannel || !activeStreamUrl) return;

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    if (watchdogRef.current !== null) {
      window.clearTimeout(watchdogRef.current);
      watchdogRef.current = null;
    }

    const attemptId = ++attemptIdRef.current;
    let settled = false;

    const clearWatchdog = () => {
      if (watchdogRef.current !== null) {
        window.clearTimeout(watchdogRef.current);
        watchdogRef.current = null;
      }
    };

    const handleFailure = (
      reason: string,
      isRateLimited = false,
      failureKind: StreamFailureKind = 'fatal'
    ) => {
      if (settled || attemptId !== attemptIdRef.current) return;
      settled = true;
      clearWatchdog();
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      if (!useProxy) {
        setUseProxy(true);
        return;
      }
      tryNextStreamOrFail(safeStreamIndex, reason, isRateLimited, failureKind);
    };

    // Tolerant watchdog (> server's 15s fetch timeout) so slow live/Vavoo streams are never killed early
    const timeoutMs = useProxy ? 18000 : 12000;
    watchdogRef.current = window.setTimeout(() => {
      handleFailure('Délai de connexion dépassé pour ce flux.', false, 'timeout');
    }, timeoutMs);

    const playbackUrl = useProxy
      ? `/api/iptv/stream?url=${encodeURIComponent(activeStreamUrl)}`
      : activeStreamUrl;

    setStreamError(null);
    setBuffering(true);
    setLevels([]);
    setCurrentLevel(-1);

    const isLikelyHls =
      activeStreamUrl.toLowerCase().includes('.m3u8') ||
      activeStreamUrl.toLowerCase().includes('m3u') ||
      !activeStreamUrl.match(/\.(mp4|webm|ogg)(\?|$)/i);

    const onVideoError = () => {
      handleFailure('Impossible de lire ce flux en direct.', false, 'fatal');
    };
    const onVideoPlaying = () => {
      clearWatchdog();
      if (recordStreamHealthy(activeStreamUrl)) {
        setHealthVersion((v) => v + 1);
      }
    };
    video.addEventListener('error', onVideoError);
    video.addEventListener('playing', onVideoPlaying);

    if (isLikelyHls && Hls.isSupported()) {
      let mediaRecoveries = 0;
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        startFragPrefetch: true,
        liveSyncDurationCount: 3,
        liveMaxLatencyDurationCount: 8,
        maxBufferLength: 30,
        maxMaxBufferLength: 60,
        maxBufferHole: 0.5,
        nudgeOffset: 0.2,
        nudgeMaxRetry: 5,
        backBufferLength: 30,
        manifestLoadingTimeOut: 12000,
        manifestLoadingMaxRetry: 1,
        manifestLoadingRetryDelay: 800,
        levelLoadingTimeOut: 12000,
        levelLoadingMaxRetry: 1,
        levelLoadingRetryDelay: 800,
        fragLoadingTimeOut: 12000,
        fragLoadingMaxRetry: 2,
        fragLoadingRetryDelay: 800,
      });
      hlsRef.current = hls;

      hls.on(Hls.Events.MANIFEST_PARSED, (_evt, data) => {
        if (settled || attemptId !== attemptIdRef.current) return;
        const mapped = data.levels
          .map((lvl, index) => ({
            index,
            label: lvl.height ? `${lvl.height}p` : `${Math.round(lvl.bitrate / 1000)}k`,
          }))
          .filter((item, idx, arr) => arr.findIndex((x) => x.label === item.label) === idx);
        setLevels(mapped);
        video.play().catch((err) => {
          if (err && err.name === 'NotAllowedError') {
            clearWatchdog();
            setBuffering(false);
            setAutoSwitchNotice(null);
          }
          setPlaying(false);
        });
      });

      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (!data.fatal) return;
        const statusCode = (data as { response?: { code?: number } }).response?.code;
        if (statusCode === 429) {
          handleFailure('Limite de requêtes atteinte sur le serveur de flux.', true, 'timeout');
          return;
        }
        if (statusCode === 404 || statusCode === 410) {
          handleFailure(`Flux introuvable (HTTP ${statusCode}).`, false, 'http_hard');
          return;
        }
        if (
          statusCode === 401 ||
          statusCode === 403 ||
          (typeof statusCode === 'number' && statusCode >= 500)
        ) {
          handleFailure(`Flux temporairement bloqué (HTTP ${statusCode}).`, false, 'http_blocked');
          return;
        }
        if (
          data.details === Hls.ErrorDetails.MANIFEST_LOAD_TIMEOUT ||
          data.details === Hls.ErrorDetails.LEVEL_LOAD_TIMEOUT ||
          data.details === Hls.ErrorDetails.FRAG_LOAD_TIMEOUT ||
          data.details === Hls.ErrorDetails.KEY_LOAD_TIMEOUT ||
          data.details === Hls.ErrorDetails.AUDIO_TRACK_LOAD_TIMEOUT ||
          data.details === Hls.ErrorDetails.SUBTITLE_TRACK_LOAD_TIMEOUT
        ) {
          handleFailure('Délai de connexion dépassé pour ce flux.', false, 'timeout');
          return;
        }
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveries < 1) {
          mediaRecoveries += 1;
          hls.recoverMediaError();
          return;
        }
        handleFailure('Impossible de lire ce flux en direct.', false, 'fatal');
      });

      hls.on(Hls.Events.FRAG_CHANGED, (_evt, data) => {
        if (settled || attemptId !== attemptIdRef.current) return;
        const frag = data.frag;
        const exactDelay = computeDelayFromProgramDateTime(
          frag?.programDateTime,
          frag?.start ?? 0,
          video.currentTime
        );
        if (exactDelay !== null) {
          lastPdtAtRef.current = Date.now();
          const smoothed = recordAutoStreamDelayMs(activeStreamUrl, exactDelay, 'pdt');
          setLiveMeasuredDelayMs(smoothed);
          setEpgDelayVersion((v) => v + 1);
        }
      });

      hls.loadSource(playbackUrl);
      hls.attachMedia(video);
    } else if (video.canPlayType('application/vnd.apple.mpegurl') || !isLikelyHls) {
      video.src = playbackUrl;
      video.play().catch((err) => {
        if (err && err.name === 'NotAllowedError') {
          clearWatchdog();
          setBuffering(false);
          setAutoSwitchNotice(null);
        }
        setPlaying(false);
      });
    } else {
      handleFailure('Format vidéo non pris en charge par votre navigateur.');
    }

    return () => {
      settled = true;
      clearWatchdog();
      video.removeEventListener('error', onVideoError);
      video.removeEventListener('playing', onVideoPlaying);
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      video.removeAttribute('src');
    };
  }, [playerOpen, activeChannel, activeStreamUrl, safeStreamIndex, useProxy, reloadTick, tryNextStreamOrFail]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.volume = volume;
    video.muted = muted;
  }, [volume, muted, playerOpen]);

  // Réinitialise la mesure en direct dès qu'on change de flux sur la même chaîne (ex: TF1 Flux 1 -> Flux 4)
  useEffect(() => {
    setLiveMeasuredDelayMs(null);
    lastPdtAtRef.current = 0;
  }, [activeStreamUrl]);

  // Mesure automatique de la latence réelle du flux HLS (fallback si pas de #EXT-X-PROGRAM-DATE-TIME)
  useEffect(() => {
    if (!playerOpen || !playing || !activeStreamUrl) return;
    const measure = () => {
      // Si un horodatage exact EXT-X-PROGRAM-DATE-TIME a été reçu récemment, il reste prioritaire
      if (Date.now() - lastPdtAtRef.current < 15_000) return;
      const hls = hlsRef.current;
      const latencyMs =
        hls && Number.isFinite(hls.latency) && hls.latency > 0
          ? Math.min(120_000, Math.round(hls.latency * 1000))
          : 0;
      if (latencyMs > 0) {
        const estimatedTotal = latencyMs + estimateUpstreamDelayMs(activeStreamUrl);
        const smoothed = recordAutoStreamDelayMs(activeStreamUrl, estimatedTotal, 'latency');
        setLiveMeasuredDelayMs(smoothed);
        setEpgDelayVersion((v) => v + 1);
      }
    };
    measure();
    const id = window.setInterval(measure, 3000);
    return () => window.clearInterval(id);
  }, [playerOpen, playing, activeStreamUrl]);

  const groups = useMemo(() => {
    const preferredOrder = [
      'Généralistes',
      'Cinéma & Séries',
      'Sport',
      'Info',
      'Documentaire',
      'Jeunesse',
      'Musique',
      'Divertissement',
      'Régionales',
      'Divers',
    ];
    const counts = new Map<string, number>();
    for (const ch of channels) {
      const g = ch.group || 'Général';
      counts.set(g, (counts.get(g) || 0) + 1);
    }
    const sorted = Array.from(counts.keys()).sort((a, b) => {
      const ia = preferredOrder.indexOf(a);
      const ib = preferredOrder.indexOf(b);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return (counts.get(b) || 0) - (counts.get(a) || 0);
    });
    return ['Toutes', ...sorted];
  }, [channels]);

  const filteredChannels = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return channels.filter((ch) => {
      if (showFavoritesOnly && !favorites.includes(ch.id)) return false;
      if (selectedGroup !== 'Toutes' && ch.group !== selectedGroup) return false;
      if (
        term &&
        !ch.name.toLowerCase().includes(term) &&
        !ch.group.toLowerCase().includes(term)
      ) {
        return false;
      }
      return true;
    });
  }, [channels, searchTerm, selectedGroup, showFavoritesOnly, favorites]);

  const drawerChannels = useMemo(() => {
    const term = drawerSearch.trim().toLowerCase();
    return channels.filter((ch) => {
      if (drawerFavOnly && !favorites.includes(ch.id)) return false;
      if (
        term &&
        !ch.name.toLowerCase().includes(term) &&
        !ch.group.toLowerCase().includes(term)
      ) {
        return false;
      }
      return true;
    });
  }, [channels, drawerSearch, drawerFavOnly, favorites]);

  const getStreamDelayMs = useCallback(
    (_channelId: string, streamUrl?: string) => {
      void epgDelayVersion;
      return getAutoStreamDelayMs(streamUrl);
    },
    [epgDelayVersion]
  );

  const activeTotalDelayMs = activeChannel
    ? liveMeasuredDelayMs ?? getStreamDelayMs(activeChannel.id, activeStreamUrl || activeChannel.url)
    : 0;

  const activeEpg = activeChannel
    ? getChannelEpg(activeChannel, epgGuide, nowTick - activeTotalDelayMs)
    : null;
  const activeEpgLogo = activeChannel ? getChannelEpgLogo(activeChannel, epgGuide) : '';

  const zapList = filteredChannels.length > 0 ? filteredChannels : channels;
  const activeIndex = activeChannel
    ? zapList.findIndex((c) => c.id === activeChannel.id)
    : -1;

  const zapChannel = useCallback(
    (delta: number) => {
      if (!zapList.length) return;
      const base = activeIndex >= 0 ? activeIndex : 0;
      const nextIdx = (base + delta + zapList.length) % zapList.length;
      onSelectChannel(zapList[nextIdx]);
      revealOverlay();
    },
    [zapList, activeIndex, onSelectChannel, revealOverlay]
  );

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      video.play().catch(() => {});
    } else {
      video.pause();
    }
    revealOverlay();
  }, [revealOverlay]);

  // Focus initial control when opening player, drawers, or restoring after auto-hide
  useEffect(() => {
    if (!playerOpen) return;
    const raf = window.requestAnimationFrame(() => {
      playButtonRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [playerOpen]);

  useEffect(() => {
    if (!playerOpen || !drawerOpen) return;
    const raf = window.requestAnimationFrame(() => {
      if (activeDrawerChannelRef.current) {
        activeDrawerChannelRef.current.focus({ preventScroll: true });
      } else {
        drawerCloseBtnRef.current?.focus({ preventScroll: true });
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [playerOpen, drawerOpen]);

  useEffect(() => {
    if (!playerOpen || !fluxDrawerOpen) return;
    const raf = window.requestAnimationFrame(() => {
      fluxFirstBtnRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [playerOpen, fluxDrawerOpen]);

  useEffect(() => {
    if (!playerOpen) return;
    if (!overlayVisible && playing && !streamError && !drawerOpen && !fluxDrawerOpen) {
      const wrapper = playerWrapperRef.current;
      const activeEl = document.activeElement as HTMLElement | null;
      if (wrapper && activeEl && activeEl !== wrapper && wrapper.contains(activeEl)) {
        wrapper.focus({ preventScroll: true });
      }
    }
  }, [playerOpen, overlayVisible, playing, streamError, drawerOpen, fluxDrawerOpen]);

  // Body scroll lock, Android LiveTV bridge & remote/keyboard controls inside fullscreen Live TV player
  useEffect(() => {
    if (!playerOpen) return;
    document.body.style.overflow = 'hidden';
    window.GrinchAndroid?.setPlayerMode?.(true);
    window.GrinchAndroid?.setLiveTvOpen?.(true);
    revealOverlay();

    const onFs = () => setIsNativeFullscreen(Boolean(document.fullscreenElement));
    const onNativeZap = (ev: Event) => {
      const detail = (ev as CustomEvent<{ delta?: number }>).detail;
      const delta = typeof detail?.delta === 'number' && detail.delta !== 0 ? detail.delta : 1;
      zapChannel(delta);
    };
    const onKey = (e: KeyboardEvent) => {
      const targetEl = e.target as HTMLElement | null;
      const tag = targetEl?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          if (drawerOpen) {
            setDrawerOpen(false);
            window.requestAnimationFrame(() => drawerBtnRef.current?.focus({ preventScroll: true }));
          }
        }
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (fluxDrawerOpen) {
          setFluxDrawerOpen(false);
          window.requestAnimationFrame(() => fluxTriggerRef.current?.focus({ preventScroll: true }));
        } else if (drawerOpen) {
          setDrawerOpen(false);
          window.requestAnimationFrame(() => guideTriggerRef.current?.focus({ preventScroll: true }));
        } else if (!document.fullscreenElement) {
          closePlayer();
        }
        return;
      }

      if (
        e.key === '+' ||
        e.key === '=' ||
        e.key === 'ChannelUp' ||
        e.key === 'PageUp' ||
        e.code === 'NumpadAdd' ||
        e.key === 'Add'
      ) {
        e.preventDefault();
        zapChannel(1);
        return;
      }

      if (
        e.key === '-' ||
        e.key === '_' ||
        e.key === 'ChannelDown' ||
        e.key === 'PageDown' ||
        e.code === 'NumpadSubtract' ||
        e.key === 'Subtract'
      ) {
        e.preventDefault();
        zapChannel(-1);
        return;
      }

      if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        toggleFullscreen();
        return;
      }

      if (e.key === 'm' || e.key === 'M') {
        setMuted((m) => !m);
        revealOverlay();
        return;
      }

      if (e.key === 'l' || e.key === 'L') {
        setDrawerOpen((o) => !o);
        revealOverlay();
        return;
      }

      const overlayActive =
        overlayVisible || !playing || Boolean(streamError) || drawerOpen || fluxDrawerOpen;

      if (
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown' ||
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight'
      ) {
        if (!overlayActive) {
          e.preventDefault();
          revealOverlay();
          window.requestAnimationFrame(() => {
            playButtonRef.current?.focus({ preventScroll: true });
          });
        } else {
          // Let Android TV WebView D-pad navigate freely across all overlay & drawer buttons
          revealOverlay();
        }
        return;
      }

      if (e.key === 'Enter' && !overlayActive) {
        e.preventDefault();
        revealOverlay();
        window.requestAnimationFrame(() => {
          playButtonRef.current?.focus({ preventScroll: true });
        });
        return;
      }

      if (e.key === ' ') {
        const isInteractiveFocused =
          tag === 'BUTTON' ||
          tag === 'A' ||
          targetEl?.getAttribute('role') === 'button' ||
          targetEl?.getAttribute('role') === 'menuitemradio';
        if (!isInteractiveFocused) {
          e.preventDefault();
          togglePlay();
        } else {
          revealOverlay();
        }
      }
    };

    window.addEventListener('grinchtv:channel-zap', onNativeZap);
    document.addEventListener('fullscreenchange', onFs);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.body.style.overflow = '';
      window.GrinchAndroid?.setPlayerMode?.(false);
      window.GrinchAndroid?.setLiveTvOpen?.(false);
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
      }
      window.removeEventListener('grinchtv:channel-zap', onNativeZap);
      document.removeEventListener('fullscreenchange', onFs);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [
    playerOpen,
    drawerOpen,
    fluxDrawerOpen,
    overlayVisible,
    playing,
    streamError,
    closePlayer,
    toggleFullscreen,
    togglePlay,
    zapChannel,
    revealOverlay,
  ]);

  const handleOpenChannel = (ch: IptvChannel) => {
    hoveringOverlayRef.current = false;
    setDrawerOpen(false);
    setSearchTerm('');
    setDrawerSearch('');
    setStreamError(null);
    onSelectChannel(ch);
    const openNow = () => {
      setPlayerOpen(true);
      revealOverlay();
    };
    if (onBeforeOpenChannel) {
      onBeforeOpenChannel(openNow);
    } else {
      openNow();
    }
  };

  const keepOverlayOpen =
    overlayVisible || !playing || Boolean(streamError) || drawerOpen || fluxDrawerOpen;

  const onOverlayEnter = () => {
    hoveringOverlayRef.current = true;
    setOverlayVisible(true);
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
    }
  };

  const onOverlayLeave = () => {
    hoveringOverlayRef.current = false;
    scheduleHideOverlay();
  };

  return (
    <div className="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-10 pt-24 pb-16 space-y-8">
      {/* Header Row */}
      <div className="border-b border-[#1f271f] pb-6 flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1.5">
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-[#f3f5f1]">
            Chaînes TV en direct
          </h1>
          <p className="text-sm text-[#9aa39a] tabular-nums">
            {channels.length} chaîne{channels.length > 1 ? 's' : ''}
            {epgGuide && ' · Guide EPG actif'}
            {loadingEpg && ' · Chargement du guide EPG...'}
          </p>
        </div>

        {activeChannel && (
          <button
            type="button"
            onClick={() => handleOpenChannel(activeChannel)}
            className="inline-flex items-center gap-2.5 px-4 py-2.5 rounded-xl bg-[#65c429] text-[#071104] text-sm font-semibold hover:bg-[#74d338] transition-colors shrink-0"
          >
            <Play className="h-4 w-4 fill-current" />
            <span>Plein écran · {activeChannel.name}</span>
          </button>
        )}
      </div>

      {playlistError && (
        <div className="rounded-lg border border-[#d9383a]/40 bg-[#d9383a]/10 px-4 py-3 text-sm text-[#f7baba]">
          {playlistError}
        </div>
      )}

      {/* Channel Filter Toolbar */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="h-4 w-4 text-[#8d988c] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setVisibleLimit(60);
              }}
              placeholder="Filtrer une chaîne..."
              className="w-full pl-10 pr-4 py-2 rounded-lg bg-[#0f130f] border border-[#1f271f] text-sm text-[#f3f5f1] placeholder:text-[#707a6f] focus:outline-none focus:border-[#65c429]"
            />
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <div className="inline-flex items-center rounded-lg bg-[#0f130f] border border-[#1f271f] p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                  viewMode === 'grid'
                    ? 'bg-[#65c429] text-[#071104]'
                    : 'text-[#a3ada2] hover:text-[#f3f5f1]'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                <span>Chaînes</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('tonight')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                  viewMode === 'tonight'
                    ? 'bg-[#65c429] text-[#071104]'
                    : 'text-[#a3ada2] hover:text-[#f3f5f1]'
                }`}
              >
                <CalendarClock className="h-3.5 w-3.5" />
                <span>Ce soir</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowFavoritesOnly((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                showFavoritesOnly
                  ? 'bg-[#1a2b16] border-[#65c429]/50 text-[#65c429]'
                  : 'bg-[#0f130f] border-[#1f271f] text-[#b4bfb3] hover:text-[#f3f5f1]'
              }`}
            >
              <Star className={`h-4 w-4 ${showFavoritesOnly ? 'fill-[#65c429]' : ''}`} />
              <span className="tabular-nums">Favoris ({favorites.length})</span>
            </button>
          </div>
        </div>

        {/* Category Filter Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
          {groups.slice(0, 18).map((group) => (
            <button
              key={group}
              type="button"
              onClick={() => {
                setSelectedGroup(group);
                setVisibleLimit(60);
              }}
              className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                selectedGroup === group
                  ? 'bg-[#65c429] text-[#071104]'
                  : 'bg-[#0f130f] border border-[#1f271f] text-[#a8b2a7] hover:text-[#f3f5f1]'
              }`}
            >
              {group}
            </button>
          ))}
        </div>
      </section>

      {/* Channel Cards Grid */}
      {loadingPlaylist ? (
        <div className="py-20 flex flex-col items-center justify-center gap-3 text-[#9aa39a]">
          <Loader2 className="h-7 w-7 text-[#65c429] animate-spin" />
          <p className="text-sm">Chargement de la playlist M3U...</p>
        </div>
      ) : filteredChannels.length === 0 ? (
        <div className="py-16 text-center rounded-xl border border-[#1f271f] bg-[#0f130f] space-y-2">
          <p className="text-base font-medium text-[#d7dfd6]">
            Aucune chaîne ne correspond à ce filtre.
          </p>
          <p className="text-sm text-[#9aa39a]">
            Modifiez votre recherche ou sélectionnez une autre catégorie.
          </p>
        </div>
      ) : viewMode === 'tonight' ? (
        <TvTonightGuide
          channels={filteredChannels}
          epgGuide={epgGuide}
          loadingEpg={loadingEpg}
          favorites={favorites}
          nowTick={nowTick}
          visibleLimit={visibleLimit}
          getDelayMs={getStreamDelayMs}
          onSelectChannel={handleOpenChannel}
          onToggleFavorite={onToggleFavorite}
          onLoadMore={() => setVisibleLimit((n) => n + 60)}
        />
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {filteredChannels.slice(0, visibleLimit).map((ch) => {
              const isSelected = activeChannel?.id === ch.id;
              const isFav = favorites.includes(ch.id);
              const primaryUrl =
                ch.streams && ch.streams.length > 0
                  ? sortStreamsByHealth(ch.streams)[0]?.url || ch.url
                  : ch.url;
              const chDelayMs =
                isSelected && playerOpen
                  ? activeTotalDelayMs
                  : getStreamDelayMs(ch.id, primaryUrl);
              const epg = getChannelEpg(ch, epgGuide, nowTick - chDelayMs);

              return (
                <article
                  key={ch.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => handleOpenChannel(ch)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleOpenChannel(ch);
                    }
                  }}
                  aria-label={`Regarder ${ch.name}`}
                  className={`rounded-xl border transition-colors flex flex-col justify-between overflow-hidden cursor-pointer select-none ${
                    isSelected
                      ? 'bg-[#131d11] border-[#65c429]/60 hover:border-[#65c429]'
                      : 'bg-[#0f130f] border-[#1f271f] hover:border-[#3d523a] hover:bg-[#131912]'
                  }`}
                >
                  <div className="p-4 space-y-3">
                    <div className="flex items-start gap-3">
                      <div className="h-12 w-16 rounded-lg bg-[#151c15] border border-[#1f271f] overflow-hidden shrink-0">
                        <ChannelLogo
                          logo={ch.logo}
                          fallbackLogo={getChannelEpgLogo(ch, epgGuide)}
                          name={ch.name}
                        />
                      </div>

                      <div className="min-w-0 flex-1 text-left space-y-0.5">
                        <p className="text-xs text-[#8d988c] tabular-nums truncate">
                          {ch.channelNumber ? `#${ch.channelNumber}` : '—'} · {ch.group}
                          {ch.streams && ch.streams.length > 1
                            ? ` · ${ch.streams.length} flux`
                            : ''}
                        </p>
                        <h3 className="text-sm font-semibold text-[#f3f5f1] truncate">
                          {ch.name}
                        </h3>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleFavorite(ch.id);
                        }}
                        aria-label={`Favori ${ch.name}`}
                        className="p-1.5 rounded-md text-[#8d988c] hover:text-[#f3f5f1] shrink-0"
                      >
                        <Star
                          className={`h-4 w-4 ${
                            isFav ? 'fill-[#e3b341] text-[#e3b341]' : ''
                          }`}
                        />
                      </button>
                    </div>

                    {/* EPG Block on Card */}
                    <div className="w-full text-left pt-2.5 border-t border-[#1f291e] space-y-1.5">
                      {epg.current ? (
                        <>
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-[#f0f5ef] truncate">
                              {epg.current.title}
                            </span>
                            <span className="font-mono text-[11px] text-[#b4bfb3] tabular-nums shrink-0">
                              {formatEpgTime(epg.current.start)}–{formatEpgTime(epg.current.stop)}
                            </span>
                          </div>
                          <LiveEpgBar
                            start={epg.current.start}
                            stop={epg.current.stop}
                            delayMs={chDelayMs}
                            trackClassName="h-1.5 w-full rounded-full bg-[#1d271c] overflow-hidden"
                            barClassName="h-full bg-[#65c429] rounded-full"
                            onEnded={() => setNowTick(Date.now())}
                          />
                          {epg.next && (
                            <p className="text-[11px] text-[#adb8ac] truncate tabular-nums">
                              À suivre {formatEpgTime(epg.next.start)} · {epg.next.title}
                            </p>
                          )}
                        </>
                      ) : (
                        <div className="flex items-center justify-between gap-2 text-xs text-[#9ca89b]">
                          <span className="truncate">Direct disponible</span>
                          <span className="text-[#65c429] font-medium shrink-0">
                            Regarder
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          {filteredChannels.length > visibleLimit && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                onClick={() => setVisibleLimit((v) => v + 60)}
                className="px-6 py-2.5 rounded-lg border border-[#1f271f] bg-[#0f130f] text-sm font-medium text-[#f3f5f1] hover:bg-[#171f17] transition-colors tabular-nums"
              >
                Afficher plus de chaînes ({filteredChannels.length - visibleLimit} restantes)
              </button>
            </div>
          )}
        </div>
      )}

      {/* Fullscreen Live TV Player + Broadcast EPG Overlay (portaled to body above header/decor) */}
      {playerOpen &&
        activeChannel &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
          ref={playerWrapperRef}
          tabIndex={-1}
          onMouseMove={revealOverlay}
          onFocusCapture={() => {
            if (keepOverlayOpen) revealOverlay();
          }}
          onMouseLeave={() => {
            hoveringOverlayRef.current = false;
            scheduleHideOverlay();
          }}
          onClick={(e) => {
            if (e.target === videoRef.current) {
              if (overlayVisible) togglePlay();
              else revealOverlay();
            }
          }}
          className={`fixed inset-0 z-50 h-full w-full bg-black overflow-hidden select-none outline-none ${
            keepOverlayOpen ? 'cursor-default' : 'cursor-none'
          }`}
          role="dialog"
          aria-modal="true"
          aria-label={`Lecteur TV plein écran ${activeChannel.name}`}
        >
          {/* Full-Viewport Video */}
          <video
            ref={videoRef}
            playsInline
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onWaiting={() => setBuffering(true)}
            onCanPlay={() => setBuffering(false)}
            onTimeUpdate={(e) => {
              if (buffering && !e.currentTarget.paused && e.currentTarget.readyState >= 3) {
                setBuffering(false);
              }
            }}
            onPlaying={() => {
              setBuffering(false);
              setStreamError(null);
              setAutoSwitchNotice(null);
              failedStreamsRef.current.clear();
            }}
            className="absolute inset-0 h-full w-full object-contain bg-black"
          />

          {/* Buffering Spinner (+ auto-switch feedback) */}
          {buffering && !streamError && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/35 pointer-events-none z-10 px-6 text-center">
              <Loader2 className="h-10 w-10 text-[#65c429] animate-spin" />
              {autoSwitchNotice && (
                <p className="px-3.5 py-1.5 rounded-xl bg-black/70 border border-white/10 text-xs font-medium text-[#d7dfd6] backdrop-blur-md">
                  {autoSwitchNotice}
                </p>
              )}
            </div>
          )}

          {/* Stream Error State (shown only after all Flux options failed) */}
          {streamError && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-4 p-6 text-center bg-black/80">
              <p className="max-w-md text-sm sm:text-base text-[#f3f5f1]">{streamError}</p>
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                {activeStreams.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      failedStreamsRef.current.clear();
                      setActiveStreamIndex((idx) => (idx + 1) % activeStreams.length);
                      setUseProxy(false);
                      setStreamError(null);
                    }}
                    className="px-4 py-2 rounded-xl bg-[#65c429] text-[#071104] text-xs font-semibold hover:bg-[#74d338]"
                  >
                    Tester Flux {((safeStreamIndex + 1) % activeStreams.length) + 1}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setUseProxy((p) => !p)}
                  className="px-4 py-2 rounded-xl border border-white/15 bg-white/[0.12] text-xs font-semibold text-white hover:bg-white/[0.2]"
                >
                  {useProxy ? 'Essayer en direct' : 'Essayer via Proxy'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    failedStreamsRef.current.clear();
                    setReloadTick((k) => k + 1);
                  }}
                  className="px-4 py-2 rounded-xl border border-white/15 bg-white/[0.08] text-xs font-medium text-white hover:bg-white/[0.15]"
                >
                  Réessayer
                </button>
                <button
                  type="button"
                  onClick={() => zapChannel(1)}
                  className="px-4 py-2 rounded-xl border border-white/15 bg-white/[0.08] text-xs font-medium text-white hover:bg-white/[0.15]"
                >
                  Chaîne suivante
                </button>
              </div>
            </div>
          )}

          {/* Top Floating Action Bar */}
          <div
            className={`fixed top-0 left-0 right-0 z-30 px-4 sm:px-8 pt-5 pb-12 bg-gradient-to-b from-black/85 via-black/40 to-transparent flex items-center justify-between gap-4 pointer-events-none transition-all duration-300 ${
              keepOverlayOpen
                ? 'opacity-100 translate-y-0'
                : 'opacity-0 -translate-y-2'
            }`}
          >
            <div
              onMouseEnter={onOverlayEnter}
              onMouseLeave={onOverlayLeave}
              className={`flex items-center gap-2.5 ${
                keepOverlayOpen ? 'pointer-events-auto' : 'pointer-events-none'
              }`}
            >
              <button
                type="button"
                onClick={closePlayer}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-black/55 backdrop-blur-md border border-white/15 text-sm font-medium text-white hover:bg-black/80 transition-colors"
              >
                <ArrowLeft className="h-4 w-4" />
                <span>Fermer</span>
              </button>

              <button
                ref={drawerBtnRef}
                type="button"
                onClick={() => setDrawerOpen((o) => !o)}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl backdrop-blur-md border text-sm font-medium transition-colors ${
                  drawerOpen
                    ? 'bg-[#65c429] border-[#65c429] text-[#071104]'
                    : 'bg-black/55 border-white/15 text-white hover:bg-black/80'
                }`}
              >
                <List className="h-4 w-4" />
                <span className="hidden sm:inline">Chaînes</span>
              </button>
            </div>

            <div
              onMouseEnter={onOverlayEnter}
              onMouseLeave={onOverlayLeave}
              className={`flex items-center gap-2 ${
                keepOverlayOpen ? 'pointer-events-auto' : 'pointer-events-none'
              }`}
            >
              <button
                type="button"
                onClick={() => onToggleFavorite(activeChannel.id)}
                aria-label="Ajouter aux favoris"
                className="h-9 w-9 rounded-xl border border-white/15 bg-black/55 backdrop-blur-md flex items-center justify-center hover:bg-black/80 transition-colors"
              >
                <Star
                  className={`h-4 w-4 ${
                    favorites.includes(activeChannel.id)
                      ? 'fill-[#e3b341] text-[#e3b341]'
                      : 'text-[#d7dfd6]'
                  }`}
                />
              </button>

              {levels.length > 1 && (
                <select
                  aria-label="Qualité vidéo"
                  value={currentLevel}
                  onChange={(e) => {
                    const idx = Number(e.target.value);
                    setCurrentLevel(idx);
                    if (hlsRef.current) {
                      hlsRef.current.currentLevel = idx;
                    }
                  }}
                  className="px-2.5 py-2 rounded-xl bg-black/55 backdrop-blur-md border border-white/15 text-xs text-white focus:outline-none"
                >
                  <option value={-1} className="bg-[#0d120d]">Auto</option>
                  {levels.map((l) => (
                    <option key={l.index} value={l.index} className="bg-[#0d120d]">
                      {l.label}
                    </option>
                  ))}
                </select>
              )}

              <button
                type="button"
                onClick={() => setUseProxy((p) => !p)}
                className={`hidden sm:inline-flex px-3 py-2 rounded-xl text-xs font-medium border backdrop-blur-md transition-colors whitespace-nowrap ${
                  useProxy
                    ? 'bg-[#1a2b16]/85 border-[#65c429]/50 text-[#7be03e]'
                    : 'bg-black/55 border-white/15 text-[#d7dfd6] hover:bg-black/80 hover:text-white'
                }`}
              >
                {useProxy ? 'Proxy actif' : 'Mode direct'}
              </button>

              <button
                type="button"
                onClick={() => {
                  failedStreamsRef.current.clear();
                  setReloadTick((k) => k + 1);
                }}
                aria-label="Recharger le flux"
                className="h-9 w-9 rounded-xl border border-white/15 bg-black/55 backdrop-blur-md text-white hover:bg-black/80 flex items-center justify-center transition-colors"
              >
                <RefreshCw className="h-4 w-4" />
              </button>

              {onMinimizeToMini && (
                <button
                  type="button"
                  onClick={() => {
                    const ch = activeChannel;
                    const idx = safeStreamIndex;
                    const prx = useProxy;
                    void closePlayer().then(() => {
                      onMinimizeToMini(ch, idx, prx);
                    });
                  }}
                  aria-label="Réduire en mini-lecteur"
                  title="Mini-lecteur (Picture-in-Picture)"
                  className="h-9 w-9 rounded-xl border border-white/15 bg-black/55 backdrop-blur-md text-white hover:bg-black/80 flex items-center justify-center transition-colors"
                >
                  <PictureInPicture2 className="h-4 w-4" />
                </button>
              )}

              <button
                type="button"
                onClick={toggleFullscreen}
                aria-label={isNativeFullscreen ? 'Quitter le plein écran' : 'Plein écran natif'}
                title={isNativeFullscreen ? 'Quitter le plein écran (F)' : 'Plein écran natif (F)'}
                className="h-9 w-9 rounded-xl border border-white/15 bg-black/55 backdrop-blur-md text-white hover:bg-black/80 flex items-center justify-center transition-colors"
              >
                {isNativeFullscreen ? (
                  <Minimize className="h-4 w-4" />
                ) : (
                  <Maximize className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>

          {/* Broadcast-Grade Bottom EPG Overlay */}
          <div
            className={`fixed bottom-0 left-0 right-0 z-30 px-4 sm:px-8 pb-5 sm:pb-7 pt-24 bg-gradient-to-t from-black/95 via-black/70 to-transparent pointer-events-none transition-all duration-300 ${
              keepOverlayOpen
                ? 'opacity-100 translate-y-0'
                : 'opacity-0 translate-y-4'
            }`}
          >
            <div
              onMouseEnter={onOverlayEnter}
              onMouseLeave={onOverlayLeave}
              className={`mx-auto max-w-6xl rounded-2xl bg-[#090d09]/80 backdrop-blur-2xl border border-white/12 shadow-[0_24px_70px_rgba(0,0,0,0.75)] ${
                keepOverlayOpen ? 'pointer-events-auto' : 'pointer-events-none'
              }`}
            >
              <div className="p-4 sm:p-5 flex flex-col md:flex-row md:items-center gap-4 sm:gap-5">
                {/* Channel Logo Badge */}
                <div className="flex items-center gap-4 md:block shrink-0">
                  <div className="h-16 w-24 sm:h-20 sm:w-28 rounded-xl bg-white/[0.06] border border-white/12 overflow-hidden flex items-center justify-center shrink-0">
                    <ChannelLogo
                      logo={activeChannel.logo}
                      fallbackLogo={activeEpgLogo}
                      name={activeChannel.name}
                      className="h-full w-full object-contain p-2.5"
                    />
                  </div>
                  {/* Mobile-only channel heading */}
                  <div className="min-w-0 md:hidden">
                    <div className="flex items-center gap-2 text-xs text-[#b7c2b6] font-mono tabular-nums">
                      <span>#{activeChannel.channelNumber ?? '—'}</span>
                      <span>·</span>
                      <span className="truncate">{activeChannel.group}</span>
                    </div>
                    <h2 className="font-display text-lg font-bold text-white truncate">
                      {activeChannel.name}
                    </h2>
                    <span className="mt-1 inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-white/90">
                      <span className="h-2 w-2 rounded-full bg-[#e53935] animate-pulse" />
                      EN DIRECT
                    </span>
                  </div>
                </div>

                {/* Channel Name + Current Program + Progress + Next Program */}
                <div className="min-w-0 flex-1 space-y-2.5">
                  <div className="hidden md:flex items-center justify-between gap-3">
                    <div className="min-w-0 flex items-baseline gap-2.5">
                      <span className="font-mono text-xs text-[#8fd462] tabular-nums shrink-0">
                        #{activeChannel.channelNumber ?? '—'}
                      </span>
                      <h2 className="font-display text-lg sm:text-xl font-bold text-white truncate">
                        {activeChannel.name}
                      </h2>
                      <span className="text-xs text-[#a5b0a4] truncate">
                        {activeChannel.group}
                      </span>
                    </div>
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-white/95 shrink-0">
                      <span className="h-2 w-2 rounded-full bg-[#e53935] animate-pulse" />
                      EN DIRECT
                    </span>
                  </div>

                  {activeEpg?.current ? (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
                        <h3 className="text-base sm:text-xl font-semibold text-white truncate max-w-full">
                          {activeEpg.current.title}
                        </h3>
                        <span className="font-mono text-xs text-[#b7c2b6] tabular-nums shrink-0">
                          {formatEpgTime(activeEpg.current.start)} – {formatEpgTime(activeEpg.current.stop)}
                        </span>
                      </div>

                      {activeEpg.current.description && (
                        <p className="text-xs text-[#b5c0b4] line-clamp-1">
                          {activeEpg.current.description}
                        </p>
                      )}

                      {/* Progress Bar (temps réel fluide + synchro XMLTV) */}
                      <LiveEpgProgressBar
                        start={activeEpg.current.start}
                        stop={activeEpg.current.stop}
                        delayMs={activeTotalDelayMs}
                        onEnded={() => setNowTick(Date.now())}
                      />
                    </div>
                  ) : (
                    <p className="text-sm text-[#b0bbb0]">
                      {epgGuide
                        ? 'Programme en cours non renseigné pour cette chaîne.'
                        : loadingEpg
                          ? 'Chargement du guide des programmes...'
                          : 'Guide des programmes indisponible pour le moment.'}
                    </p>
                  )}

                  {/* Next Program Row */}
                  {activeEpg?.next && (
                    <div className="pt-2 border-t border-white/10 flex items-center gap-2.5 text-xs sm:text-sm min-w-0">
                      <span className="text-[#7ce03e] font-semibold uppercase tracking-wide text-[11px] shrink-0">
                        À suivre
                      </span>
                      <span className="font-mono text-xs text-[#b7c2b6] tabular-nums shrink-0">
                        {formatEpgTime(activeEpg.next.start)}
                      </span>
                      <span className="text-white/90 font-medium truncate">
                        {activeEpg.next.title}
                      </span>
                    </div>
                  )}
                </div>

                {/* Optional Current Program Thumbnail (Desktop) */}
                {activeEpg?.current?.icon && (
                  <div className="hidden lg:block w-44 aspect-video rounded-xl overflow-hidden bg-white/[0.05] border border-white/10 shrink-0">
                    <img
                      src={activeEpg.current.icon}
                      alt={activeEpg.current.title}
                      referrerPolicy="no-referrer"
                      onError={(e) => {
                        (e.currentTarget.parentElement as HTMLElement | null)?.classList.add('hidden');
                      }}
                      className="h-full w-full object-cover"
                    />
                  </div>
                )}
              </div>

              {/* Integrated Bottom Transport Controls */}
              <div className="px-4 sm:px-5 py-2.5 bg-black/40 border-t border-white/10 rounded-b-2xl flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1 flex items-center gap-1.5 sm:gap-2">
                  <button
                    type="button"
                    onClick={() => zapChannel(-1)}
                    aria-label="Chaîne précédente"
                    title="Chaîne précédente (-)"
                    className="h-9 w-9 shrink-0 rounded-xl bg-white/[0.08] text-white hover:bg-white/[0.16] flex items-center justify-center transition-colors"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <button
                    ref={playButtonRef}
                    type="button"
                    onClick={togglePlay}
                    aria-label={playing ? 'Pause' : 'Lecture'}
                    title={playing ? 'Pause (Espace)' : 'Lecture (Espace)'}
                    className="h-9 w-9 rounded-xl bg-[#65c429] text-[#071104] hover:bg-[#74d338] flex items-center justify-center transition-colors"
                  >
                    {playing ? (
                      <Pause className="h-4 w-4 fill-current" />
                    ) : (
                      <Play className="h-4 w-4 fill-current ml-0.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => zapChannel(1)}
                    aria-label="Chaîne suivante"
                    title="Chaîne suivante (+)"
                    className="h-9 w-9 rounded-xl bg-white/[0.08] text-white hover:bg-white/[0.16] flex items-center justify-center transition-colors"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>

                  <div className="h-5 w-px bg-white/12 mx-1 hidden sm:block" />

                  <button
                    type="button"
                    onClick={() => setMuted((m) => !m)}
                    aria-label={muted ? 'Réactiver le son' : 'Couper le son'}
                    title="Muet (M)"
                    className="h-9 w-9 rounded-xl text-[#e4ece3] hover:bg-white/[0.1] flex items-center justify-center transition-colors"
                  >
                    {muted || volume === 0 ? (
                      <VolumeX className="h-4 w-4" />
                    ) : (
                      <Volume2 className="h-4 w-4" />
                    )}
                  </button>
                  <input
                    type="range"
                    aria-label="Volume"
                    min={0}
                    max={1}
                    step={0.05}
                    value={muted ? 0 : volume}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setVolume(val);
                      setMuted(val === 0);
                    }}
                    className="w-24 accent-[#65c429] hidden sm:block shrink-0"
                  />
                  <span className="hidden lg:inline text-[11px] text-[#98a497] ml-2 truncate">
                    Mauvaise chaîne ? Certains flux sont mal associés, changez de flux pour trouver la bonne.
                  </span>
                </div>

                <div className="flex items-center gap-2 text-xs text-[#9ea99d] shrink-0">
                  <span className="hidden md:inline font-mono tabular-nums">
                    {activeIndex >= 0 ? `${activeIndex + 1} / ${zapList.length}` : ''}
                  </span>
                  {activeStreams.length > 1 && (
                    <div className="relative">
                      <button
                        ref={fluxTriggerRef}
                        type="button"
                        onClick={() => {
                          setFluxDrawerOpen((o) => !o);
                          setDrawerOpen(false);
                        }}
                        aria-expanded={fluxDrawerOpen}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition-colors ${
                          fluxDrawerOpen
                            ? 'bg-[#65c429] text-[#071104]'
                            : 'bg-white/[0.08] text-white hover:bg-white/[0.16]'
                        }`}
                      >
                        <Layers className="h-3.5 w-3.5" />
                        <span>{activeStreams[safeStreamIndex]?.label || 'Flux 1'}</span>
                      </button>

                      {fluxDrawerOpen && (
                        <div
                          className="absolute bottom-full right-0 mb-2.5 w-44 rounded-xl bg-[#0a0f0a]/95 backdrop-blur-2xl border border-white/15 p-1.5 shadow-2xl space-y-1 z-50"
                          role="menu"
                          aria-label="Choisir un flux"
                        >
                          <div className="px-2.5 py-1 flex items-center justify-between gap-2">
                            <p className="text-[10px] font-semibold uppercase tracking-wider text-[#909c8f]">
                              Choisir un flux
                            </p>
                            {drawerStreams.some((s) => getStreamHealthStatus(s.url) === 'demoted') && (
                              <button
                                type="button"
                                onClick={() => {
                                  clearChannelStreamHealth(activeStreams.map((s) => s.url));
                                  failedStreamsRef.current.clear();
                                  setHealthVersion((v) => v + 1);
                                  setHealthSortTick((t) => t + 1);
                                  setActiveStreamIndex(0);
                                  setReloadTick((k) => k + 1);
                                }}
                                className="text-[10px] font-medium text-[#7be03e] hover:underline"
                                title="Réinitialiser l'ordre de santé des flux de cette chaîne"
                              >
                                Réinit.
                              </button>
                            )}
                          </div>
                          <div className="max-h-60 overflow-y-auto space-y-0.5">
                            {drawerStreams.map((src, listPos) => {
                              const idx = src.origIdx;
                              const isCurrent = idx === safeStreamIndex;
                              const health = getStreamHealthStatus(src.url);
                              return (
                                <button
                                  key={src.id}
                                  ref={listPos === 0 ? fluxFirstBtnRef : undefined}
                                  type="button"
                                  role="menuitemradio"
                                  aria-checked={isCurrent}
                                  onClick={() => {
                                    if (loopRetryTimerRef.current !== null) {
                                      window.clearTimeout(loopRetryTimerRef.current);
                                      loopRetryTimerRef.current = null;
                                    }
                                    failedStreamsRef.current.clear();
                                    setAutoSwitchNotice(null);
                                    setActiveStreamIndex(idx);
                                    setUseProxy(needsProxyFirst(src.url));
                                    setStreamError(null);
                                    setFluxDrawerOpen(false);
                                    revealOverlay();
                                  }}
                                  className={`w-full px-2.5 py-2 rounded-lg text-left text-xs font-medium flex items-center justify-between gap-2 transition-colors ${
                                    isCurrent
                                      ? 'bg-[#1b2e16] text-[#7be03e] border border-[#65c429]/45'
                                      : health === 'demoted'
                                        ? 'text-white/45 hover:bg-white/[0.08] border border-transparent'
                                        : 'text-white/90 hover:bg-white/[0.08] border border-transparent'
                                  }`}
                                >
                                  <span className="truncate">{src.label}</span>
                                  <span
                                    className={`h-2 w-2 rounded-full shrink-0 ${
                                      health === 'demoted'
                                        ? 'bg-red-500/80'
                                        : isCurrent
                                          ? playing || health === 'ok'
                                            ? 'bg-[#65c429]'
                                            : 'bg-amber-400 animate-pulse'
                                          : health === 'ok'
                                            ? 'bg-[#65c429]/80'
                                            : 'bg-white/20'
                                    }`}
                                    title={
                                      health === 'demoted'
                                        ? 'Déplacé en bas (erreur confirmée — retestable à tout moment)'
                                        : isCurrent && !playing && health !== 'ok'
                                          ? 'Connexion en cours...'
                                          : health === 'ok'
                                            ? 'Flux vérifié fonctionnel'
                                            : 'Non encore testé'
                                    }
                                  />
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                  <button
                    ref={guideTriggerRef}
                    type="button"
                    onClick={() => {
                      setDrawerOpen((o) => !o);
                      setFluxDrawerOpen(false);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.08] text-white hover:bg-white/[0.16] font-medium transition-colors"
                  >
                    <List className="h-3.5 w-3.5" />
                    <span>Guide</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Right-side In-Player Channel Drawer */}
          {drawerOpen && (
            <aside
              onMouseEnter={onOverlayEnter}
              onMouseLeave={onOverlayLeave}
              className="fixed top-0 right-0 bottom-0 z-40 w-80 sm:w-96 bg-[#070a07]/92 backdrop-blur-2xl border-l border-white/12 flex flex-col shadow-2xl"
              aria-label="Liste rapide des chaînes"
            >
              <div className="p-4 border-b border-white/10 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-base font-bold text-white">
                    Chaînes ({drawerChannels.length})
                  </h3>
                  <button
                    ref={drawerCloseBtnRef}
                    type="button"
                    onClick={() => setDrawerOpen(false)}
                    aria-label="Fermer la liste"
                    className="h-8 w-8 rounded-lg bg-white/[0.07] hover:bg-white/[0.14] flex items-center justify-center text-white"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <Search className="h-3.5 w-3.5 text-[#8d988c] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="search"
                      value={drawerSearch}
                      onChange={(e) => setDrawerSearch(e.target.value)}
                      placeholder="Rechercher..."
                      className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-white/[0.06] border border-white/12 text-xs text-white placeholder:text-[#7f8a7e] focus:outline-none focus:border-[#65c429]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setDrawerFavOnly((v) => !v)}
                    aria-label="Afficher uniquement les favoris"
                    className={`h-8 w-8 rounded-lg border flex items-center justify-center transition-colors shrink-0 ${
                      drawerFavOnly
                        ? 'bg-[#1a2b16] border-[#65c429]/60 text-[#65c429]'
                        : 'bg-white/[0.06] border-white/12 text-[#a8b2a7]'
                    }`}
                  >
                    <Star className={`h-3.5 w-3.5 ${drawerFavOnly ? 'fill-[#65c429]' : ''}`} />
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-2 space-y-1">
                {drawerChannels.slice(0, 300).map((ch) => {
                  const isActive = ch.id === activeChannel.id;
                  const primaryUrl =
                    ch.streams && ch.streams.length > 0
                      ? sortStreamsByHealth(ch.streams)[0]?.url || ch.url
                      : ch.url;
                  const chDelayMs = isActive
                    ? activeTotalDelayMs
                    : getStreamDelayMs(ch.id, primaryUrl);
                  const chEpg = getChannelEpg(ch, epgGuide, nowTick - chDelayMs);
                  return (
                    <button
                      key={ch.id}
                      ref={isActive ? activeDrawerChannelRef : undefined}
                      type="button"
                      onClick={() => {
                        setDrawerSearch('');
                        onSelectChannel(ch);
                        revealOverlay();
                      }}
                      className={`w-full p-2.5 rounded-xl flex items-center gap-3 text-left transition-colors ${
                        isActive
                          ? 'bg-[#192815] border border-[#65c429]/50'
                          : 'hover:bg-white/[0.06] border border-transparent'
                      }`}
                    >
                      <div className="h-10 w-14 rounded-lg bg-white/[0.06] border border-white/10 overflow-hidden shrink-0">
                        <ChannelLogo
                          logo={ch.logo}
                          fallbackLogo={getChannelEpgLogo(ch, epgGuide)}
                          name={ch.name}
                          className="h-full w-full object-contain p-1"
                        />
                      </div>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p className="text-xs font-semibold text-white truncate">
                          {ch.name}
                        </p>
                        {chEpg.current ? (
                          <>
                            <p className="text-[11px] text-[#a5b0a4] truncate">
                              {chEpg.current.title}
                            </p>
                            <LiveEpgBar
                              start={chEpg.current.start}
                              stop={chEpg.current.stop}
                              delayMs={chDelayMs}
                              trackClassName="h-1 w-full rounded-full bg-white/10 overflow-hidden"
                              barClassName="h-full bg-[#65c429] rounded-full"
                            />
                          </>
                        ) : (
                          <p className="text-[11px] text-[#7f8a7e] truncate">{ch.group}</p>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </aside>
          )}
        </div>,
          document.body
        )}
    </div>
  );
}
