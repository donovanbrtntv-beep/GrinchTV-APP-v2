import { useEffect, useMemo, useRef } from 'react';
import pinesLeftImg from '../assets/images/christmas_pines_left_1798307150838.jpg';

interface Snowflake {
  x: number;
  y: number;
  radius: number;
  speedY: number;
  driftFreq: number;
  phase: number;
  opacity: number;
}

export function ChristmasDecor() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const lightPositions = useMemo(
    () => Array.from({ length: 42 }, (_, i) => i),
    []
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReduced =
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let rafId = 0;
    let flakes: Snowflake[] = [];

    const buildFlakes = () => {
      const count = Math.min(95, Math.max(45, Math.round((width * height) / 19000)));
      flakes = Array.from({ length: count }, () => {
        const radius = 1.0 + Math.random() * 2.5;
        return {
          x: Math.random() * width,
          y: Math.random() * height,
          radius,
          speedY: 0.4 + radius * 0.34 + Math.random() * 0.3,
          driftFreq: 0.004 + Math.random() * 0.006,
          phase: Math.random() * Math.PI * 2,
          opacity: 0.25 + Math.random() * 0.6,
        };
      });
    };

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (flakes.length === 0) buildFlakes();
    };

    resize();

    let tick = 0;
    const render = () => {
      ctx.clearRect(0, 0, width, height);
      tick += 1;

      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i];
        if (!prefersReduced) {
          f.y += f.speedY;
          f.x += Math.sin(tick * f.driftFreq + f.phase) * 0.36;
          if (f.y > height + 8) {
            f.y = -8;
            f.x = Math.random() * width;
          }
          if (f.x > width + 8) f.x = -8;
          if (f.x < -8) f.x = width + 8;
        }

        if (f.radius > 2.2) {
          const grad = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.radius * 2);
          grad.addColorStop(0, `rgba(255, 255, 255, ${f.opacity})`);
          grad.addColorStop(0.5, `rgba(240, 248, 255, ${f.opacity * 0.45})`);
          grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(f.x, f.y, f.radius * 2, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillStyle = `rgba(255, 255, 255, ${f.opacity})`;
          ctx.beginPath();
          ctx.arc(f.x, f.y, f.radius, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      if (!prefersReduced) {
        rafId = window.requestAnimationFrame(render);
      }
    };

    render();
    window.addEventListener('resize', resize);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, []);

  return (
    <>
      {/* 1. Falling Snow Canvas (hidden on all video players) */}
      <canvas
        ref={canvasRef}
        className="fixed inset-0 z-30 pointer-events-none"
        aria-hidden="true"
      />

      {/* 2. Glowing Fairy String Lights pinned right at the top edge */}
      <div
        className="fixed top-0 left-0 right-0 z-[45] h-7 overflow-hidden pointer-events-none select-none"
        aria-hidden="true"
      >
        <div className="relative h-full w-full flex items-start justify-between px-1">
          {lightPositions.map((i) => {
            const waveY = [3, 8, 12, 8, 3, 7, 11, 7][i % 8];
            const isWarm = i % 3 !== 0;
            const color = isWarm ? '#ffd98a' : '#fff5dc';
            const glow = isWarm
              ? '0 0 8px 2px rgba(255, 198, 92, 0.92), 0 0 18px 4px rgba(255, 168, 52, 0.58)'
              : '0 0 8px 2px rgba(255, 244, 210, 0.92), 0 0 16px 3px rgba(255, 224, 150, 0.52)';
            return (
              <span
                key={i}
                className="grinch-bulb relative block rounded-full shrink-0"
                style={{
                  width: '4.5px',
                  height: '6.5px',
                  marginTop: `${waveY}px`,
                  backgroundColor: color,
                  boxShadow: glow,
                  animationDelay: `${(i % 7) * 0.35}s`,
                  animationDuration: `${2.2 + (i % 4) * 0.5}s`,
                }}
              />
            );
          })}
        </div>
        <svg
          className="absolute inset-0 h-5 w-full opacity-55"
          viewBox="0 0 1200 20"
          preserveAspectRatio="none"
          fill="none"
        >
          <path
            d="M0 3 Q75 18 150 3 T300 3 T450 3 T600 3 T750 3 T900 3 T1050 3 T1200 3"
            stroke="#2a2216"
            strokeWidth="1.2"
          />
        </svg>
      </div>

      {/* 3. Snowy Pine Trees framing bottom-left & bottom-right (strictly behind all cards & content) */}
      <img
        src={pinesLeftImg}
        alt=""
        aria-hidden="true"
        className="fixed bottom-0 left-0 z-0 w-[260px] sm:w-[340px] lg:w-[420px] max-w-[38vw] object-contain object-bottom mix-blend-screen opacity-50 pointer-events-none select-none"
      />
      <img
        src={pinesLeftImg}
        alt=""
        aria-hidden="true"
        className="fixed bottom-0 right-0 z-0 w-[260px] sm:w-[340px] lg:w-[420px] max-w-[38vw] object-contain object-bottom mix-blend-screen opacity-50 scale-x-[-1] pointer-events-none select-none"
      />
    </>
  );
}
