const INTRO_AUDIO_URL = '/assets/grinchtv-intro.mp3';

let preloadedAudio: HTMLAudioElement | null = null;

function getIntroAudio(): HTMLAudioElement | null {
  if (typeof window === 'undefined') return null;
  if (!preloadedAudio) {
    try {
      const audio = new Audio(INTRO_AUDIO_URL);
      audio.preload = 'auto';
      audio.volume = 1;
      preloadedAudio = audio;
    } catch {
      return null;
    }
  }
  return preloadedAudio;
}

// Preload early so player/channel clicks trigger with zero latency
if (typeof window !== 'undefined') {
  getIntroAudio();
}

/**
 * Plays the custom GrinchTV cinema stinger (/assets/grinchtv-intro.mp3).
 * Reuses a preloaded HTMLAudioElement so playback starts immediately and
 * the smooth fade-out tail continues naturally even after the intro veil disappears.
 */
export function playGrinchIntroSound(): void {
  const audio = getIntroAudio();
  if (!audio) return;

  try {
    audio.pause();
    audio.currentTime = 0;
    audio.volume = 1;
    const playPromise = audio.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        // Ignore autoplay restrictions on initial un-interacted load
      });
    }
  } catch {
    // Never interrupt visual intro if audio fails
  }
}
