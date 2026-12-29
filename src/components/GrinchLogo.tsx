import { useState } from 'react';
import { GRINCH_LOGO_URL } from '../lib/tmdb';

interface GrinchLogoProps {
  size?: 'sm' | 'md' | 'lg';
}

export function GrinchLogo({ size = 'md' }: GrinchLogoProps) {
  const [failed, setFailed] = useState(false);

  const boxClass =
    size === 'sm' ? 'h-8 w-8' : size === 'lg' ? 'h-12 w-12' : 'h-9 w-9';

  if (failed) {
    return (
      <div
        className={`${boxClass} shrink-0 rounded-lg bg-[#152411] border border-[#65c429]/40 flex items-center justify-center`}
        aria-hidden="true"
      >
        <svg viewBox="0 0 36 36" className="h-6 w-6" fill="none">
          <path
            d="M8 22C8 14.2 12.6 8 18 8C23.4 8 28 14.2 28 22C28 27.5 23.6 31 18 31C12.4 31 8 27.5 8 22Z"
            fill="#65c429"
          />
          <path
            d="M12.5 18.5L16.5 20.5M23.5 18.5L19.5 20.5"
            stroke="#071104"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
          <path
            d="M13 24.5C15.5 27 20.5 27 23 24.5"
            stroke="#071104"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
          <path
            d="M14 9L17 4L20.5 8.5"
            stroke="#65c429"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>
    );
  }

  return (
    <img
      src={GRINCH_LOGO_URL}
      alt="GrinchTV"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${boxClass} shrink-0 object-contain select-none`}
    />
  );
}
