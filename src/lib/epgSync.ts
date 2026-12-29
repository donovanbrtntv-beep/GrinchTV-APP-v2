const STORAGE_KEY = 'grinchtv_epg_auto_delay_v2';
const MIN_VALID_DELAY_MS = -10_000; // tolère une légère avance d'horloge serveur
const MAX_VALID_DELAY_MS = 15 * 60_000; // max 15 min de retard crédible
const MAX_ENTRIES = 600;

interface LearnedDelayEntry {
  delayMs: number;
  source: 'pdt' | 'latency';
  updatedAt: number;
}

type LearnedDelayMap = Record<string, LearnedDelayEntry>;

let cachedMap: LearnedDelayMap | null = null;

function loadMap(): LearnedDelayMap {
  if (cachedMap) return cachedMap;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object') {
        cachedMap = parsed as LearnedDelayMap;
        return cachedMap;
      }
    }
  } catch {
    // ignore storage errors
  }
  cachedMap = {};
  return cachedMap;
}

function saveMap(map: LearnedDelayMap): void {
  const keys = Object.keys(map);
  if (keys.length > MAX_ENTRIES) {
    const sorted = keys.sort((a, b) => (map[a]?.updatedAt || 0) - (map[b]?.updatedAt || 0));
    const excess = keys.length - MAX_ENTRIES;
    for (let i = 0; i < excess; i++) {
      delete map[sorted[i]];
    }
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore quota errors
  }
}

/**
 * Estimation automatique du retard d'encodage/rediffusion amont (lorsque le flux
 * ne fournit pas de balise #EXT-X-PROGRAM-DATE-TIME).
 */
export function estimateUpstreamDelayMs(streamUrl?: string): number {
  if (!streamUrl) return 20_000;
  const lower = streamUrl.toLowerCase();
  if (lower.includes('vavoo.to') || lower.includes('workers.dev') || lower.includes('resolver.php')) {
    return 30_000;
  }
  if (lower.startsWith('http://')) {
    return 25_000;
  }
  if (
    lower.includes('cdn-redge.media') ||
    lower.includes('amagi.tv') ||
    lower.includes('cloudfront.net') ||
    lower.includes('wurl.tv') ||
    lower.includes('jmp2.uk')
  ) {
    return 12_000;
  }
  return 20_000;
}

/**
 * Retourne le retard automatique appris POUR CE FLUX PRÉCIS (par URL),
 * ou l'estimation automatique basée sur sa source.
 * Ainsi, chaque flux d'une même chaîne (ex: TF1 Flux 1 vs Flux 4) garde son propre retard.
 */
export function getAutoStreamDelayMs(streamUrl?: string | null): number {
  if (streamUrl) {
    const entry = loadMap()[streamUrl];
    if (entry && Number.isFinite(entry.delayMs)) {
      return Math.max(0, Math.min(MAX_VALID_DELAY_MS, entry.delayMs));
    }
  }
  return estimateUpstreamDelayMs(streamUrl || undefined);
}

/**
 * Calcule automatiquement le vrai retard d'un flux à partir de
 * #EXT-X-PROGRAM-DATE-TIME (exact au moment de la diffusion TV réelle).
 * Retourne le retard en ms si valide, sinon null.
 */
export function computeDelayFromProgramDateTime(
  programDateTime: number | null | undefined,
  fragStart: number,
  currentTime: number,
  nowMs = Date.now()
): number | null {
  if (!programDateTime || !Number.isFinite(programDateTime)) return null;
  const offsetSec =
    Number.isFinite(currentTime) && Number.isFinite(fragStart)
      ? Math.max(0, Math.min(120, currentTime - fragStart))
      : 0;
  const broadcastTs = programDateTime + offsetSec * 1000;
  const rawDelay = nowMs - broadcastTs;
  if (rawDelay < MIN_VALID_DELAY_MS || rawDelay > MAX_VALID_DELAY_MS) {
    return null;
  }
  return Math.max(0, Math.round(rawDelay));
}

/**
 * Enregistre le retard mesuré automatiquement POUR CETTE URL DE FLUX précise
 * (lissage exponentiel léger pour éviter les sauts).
 * Un retard exact 'pdt' (#EXT-X-PROGRAM-DATE-TIME) reste prioritaire sur 'latency'.
 */
export function recordAutoStreamDelayMs(
  streamUrl: string,
  measuredDelayMs: number,
  source: 'pdt' | 'latency'
): number {
  const clamped = Math.max(0, Math.min(MAX_VALID_DELAY_MS, Math.round(measuredDelayMs)));
  if (!streamUrl) return clamped;

  const map = loadMap();
  const existing = map[streamUrl];

  if (
    existing &&
    existing.source === 'pdt' &&
    source === 'latency' &&
    Date.now() - existing.updatedAt < 30 * 60_000
  ) {
    return existing.delayMs;
  }

  const nextDelay =
    existing && existing.source === source
      ? Math.round(existing.delayMs * 0.65 + clamped * 0.35)
      : clamped;

  map[streamUrl] = {
    delayMs: nextDelay,
    source,
    updatedAt: Date.now(),
  };
  saveMap(map);
  return nextDelay;
}

/**
 * Un seul requestAnimationFrame partagé pour animer en temps réel fluide (60 fps)
 * toutes les barres de progression EPG (grille, menu chaînes, guide du soir, overlay)
 * sans aucun re-render React.
 */
type EpgTickListener = (nowMs: number) => void;
const listeners = new Set<EpgTickListener>();
let sharedRafId = 0;

function runSharedLoop() {
  if (listeners.size === 0) {
    sharedRafId = 0;
    return;
  }
  const nowMs = Date.now();
  listeners.forEach((fn) => fn(nowMs));
  sharedRafId = window.requestAnimationFrame(runSharedLoop);
}

export function subscribeEpgFrame(listener: EpgTickListener): () => void {
  listeners.add(listener);
  listener(Date.now());
  if (!sharedRafId) {
    sharedRafId = window.requestAnimationFrame(runSharedLoop);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && sharedRafId) {
      window.cancelAnimationFrame(sharedRafId);
      sharedRafId = 0;
    }
  };
}
