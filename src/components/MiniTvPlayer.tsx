import Hls from 'hls.js';
import { Loader2, Maximize2, Volume2, VolumeX, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { IptvChannel } from '../types';

interface MiniTvPlayerProps {
  channel: IptvChannel | null;
  initialStreamIndex: number;
  initialUseProxy: boolean;
  onExpand: (channel: IptvChannel) => void;
  onClose: () => void;
}

export function MiniTvPlayer({
  channel,
  initialStreamIndex,
  initialUseProxy,
  onExpand,
  onClose,
}: MiniTvPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const [streamIndex, setStreamIndex] = useState(initialStreamIndex);
  const [useProxy, setUseProxy] = useState(initialUseProxy);
  const [muted, setMuted] = useState(false);
  const [buffering, setBuffering] = useState(true);
  const [error, setError] = useState(false);

  const streams = useMemo(() => {
    if (!channel) return [];
    if (channel.streams && channel.streams.length > 0) return channel.streams;
    return [
      {
        id: 'default',
        url: channel.url,
        label: 'Flux 1',
        rawName: channel.name,
        qualityRank: 0,
      },
    ];
  }, [channel]);

  useEffect(() => {
    setStreamIndex(initialStreamIndex);
    setUseProxy(initialUseProxy);
    setError(false);
  }, [channel?.id, initialStreamIndex, initialUseProxy]);

  const activeUrl = streams[streamIndex]?.url || channel?.url || '';

  useEffect(() => {
    const video = videoRef.current;
    if (!channel || !video || !activeUrl) return;

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    setBuffering(true);
    setError(false);

    const playbackUrl = useProxy
      ? `/api/iptv/stream?url=${encodeURIComponent(activeUrl)}`
      : activeUrl;

    const handleFail = () => {
      if (!useProxy) {
        setUseProxy(true);
        return;
      }
      if (streamIndex + 1 < streams.length) {
        setUseProxy(false);
        setStreamIndex((idx) => idx + 1);
        return;
      }
      setBuffering(false);
      setError(true);
    };

    if (Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: true,
        manifestLoadingMaxRetry: 1,
        levelLoadingMaxRetry: 1,
      });
      hlsRef.current = hls;
      hls.loadSource(playbackUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        setBuffering(false);
        void video.play().catch(() => undefined);
      });
      hls.on(Hls.Events.ERROR, (_e, data) => {
        if (data.fatal) {
          handleFail();
        }
      });
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = playbackUrl;
      video.onloadedmetadata = () => {
        setBuffering(false);
        void video.play().catch(() => undefined);
      };
      video.onerror = handleFail;
    } else {
      handleFail();
    }

    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      video.removeAttribute('src');
    };
  }, [channel, activeUrl, useProxy, streamIndex, streams.length]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.muted = muted;
    }
  }, [muted]);

  if (!channel) return null;

  return (
    <aside
      className="fixed bottom-4 right-4 z-40 w-[300px] sm:w-[360px] rounded-xl overflow-hidden bg-[#0a0f0a] border border-[#243224] shadow-[0_18px_50px_rgba(0,0,0,0.85)]"
      aria-label={`Mini-lecteur ${channel.name}`}
    >
      <div className="relative aspect-video bg-black group">
        <video
          ref={videoRef}
          playsInline
          autoPlay
          muted={muted}
          className="h-full w-full object-cover"
        />

        {buffering && !error && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/45">
            <Loader2 className="h-6 w-6 text-[#65c429] animate-spin" />
          </div>
        )}

        {error && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/80 px-4 text-center">
            <p className="text-xs text-[#f5b4b4]">
              Flux indisponible. Ouvrez en plein écran pour changer de flux.
            </p>
          </div>
        )}

        {/* Top bar */}
        <div className="absolute top-0 inset-x-0 p-2 bg-gradient-to-b from-black/85 to-transparent flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="h-2 w-2 rounded-full bg-[#d9383a] animate-pulse shrink-0" />
            <span className="text-xs font-semibold text-white truncate drop-shadow">
              {channel.name}
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setMuted((m) => !m)}
              aria-label={muted ? 'Activer le son' : 'Couper le son'}
              className="h-7 w-7 rounded-md bg-black/60 hover:bg-black/85 text-white flex items-center justify-center transition-colors"
            >
              {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => onExpand(channel)}
              aria-label="Agrandir le lecteur TV"
              title="Agrandir"
              className="h-7 w-7 rounded-md bg-black/60 hover:bg-[#65c429] hover:text-[#071104] text-white flex items-center justify-center transition-colors"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fermer le mini-lecteur"
              title="Fermer"
              className="h-7 w-7 rounded-md bg-black/60 hover:bg-[#d9383a] text-white flex items-center justify-center transition-colors"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
}
