import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import dns from 'dns/promises';
import net from 'net';
import path from 'path';
import { Readable } from 'stream';
import type { ReadableStream as WebReadableStream } from 'stream/web';
import { fileURLToPath } from 'url';
import zlib from 'zlib';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

const TMDB_BASE = 'https://api.themoviedb.org/3';
const ALLOWED_TMDB_PATH = /^[a-z0-9/_-]+$/i;
const MAX_PLAYLIST_BYTES = 15 * 1024 * 1024;
const MAX_STREAM_BYTES = 25 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const FETCH_TIMEOUT_MS = 15000;

app.set('trust proxy', 1);

function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === '::1' || normalized === '::' || normalized.startsWith('fc') || normalized.startsWith('fd') || normalized.startsWith('fe80:')) {
    return true;
  }
  const v4Mapped = normalized.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  const addr = v4Mapped ? v4Mapped[1] : normalized;
  if (net.isIPv4(addr)) {
    const parts = addr.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
  }
  return false;
}

async function assertSafeExternalUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('URL invalide');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Protocole non autorisé (http/https uniquement)');
  }
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    throw new Error('Hôte local interdit');
  }
  if (net.isIP(hostname)) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new Error('Adresse IP privée interdite');
    }
    return parsed;
  }
  const results = await dns.lookup(hostname, { all: true, verbatim: true });
  if (!results.length) {
    throw new Error('Hôte introuvable');
  }
  for (const record of results) {
    if (isPrivateOrReservedIp(record.address)) {
      throw new Error('Résolution DNS vers une adresse privée interdite');
    }
  }
  return parsed;
}

async function safeFetch(rawUrl: string, headers: Record<string, string> = {}, timeoutMs = FETCH_TIMEOUT_MS): Promise<{ response: globalThis.Response; finalUrl: string }> {
  let currentUrl = rawUrl;
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    const parsed = await assertSafeExternalUrl(currentUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(parsed.toString(), {
        method: 'GET',
        headers: {
          'User-Agent': 'GrinchTV/1.0 (Media Player)',
          Accept: '*/*',
          ...headers,
        },
        redirect: 'manual',
        signal: controller.signal,
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) {
          return { response, finalUrl: parsed.toString() };
        }
        currentUrl = new URL(location, parsed.toString()).toString();
        continue;
      }
      return { response, finalUrl: parsed.toString() };
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error('Trop de redirections');
}

async function readBodyWithLimit(response: globalThis.Response, maxBytes: number): Promise<Buffer> {
  if (!response.body) {
    return Buffer.alloc(0);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error('Réponse trop volumineuse');
      }
      chunks.push(value);
    }
  }
  return Buffer.concat(chunks);
}

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    tmdbConfigured: Boolean(process.env.TMDB_API_KEY && process.env.TMDB_API_KEY.trim().length > 0),
  });
});

const tmdbCache = new Map<string, { expiresAt: number; status: number; body: string }>();
const TMDB_CACHE_TTL_MS = 5 * 60 * 1000;

app.get('/api/tmdb/*', async (req: Request, res: Response) => {
  const apiKey = (process.env.TMDB_API_KEY || '654f94ee99774ed54360cbe7fedd8393').trim();
  if (!apiKey) {
    res.status(503).json({ error: 'Clé TMDB_API_KEY non configurée sur le serveur.' });
    return;
  }

  const endpoint = String((req.params as Record<string, string>)[0] || '').replace(/^\/+|\/+$/g, '');
  if (!endpoint || !ALLOWED_TMDB_PATH.test(endpoint) || endpoint.includes('..')) {
    res.status(400).json({ error: 'Endpoint TMDB invalide.' });
    return;
  }

  const target = new URL(`${TMDB_BASE}/${endpoint}`);
  target.searchParams.set('api_key', apiKey);

  for (const [key, value] of Object.entries(req.query)) {
    if (key === 'api_key') continue;
    if (typeof value === 'string') {
      target.searchParams.set(key, value);
    }
  }
  if (!target.searchParams.has('language')) {
    target.searchParams.set('language', 'fr-FR');
  }

  const cacheKey = target.pathname + target.search.replace(/api_key=[^&]+&?/, '');
  const cached = tmdbCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    res.status(cached.status).type('application/json').send(cached.body);
    return;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(target.toString(), {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    const text = await response.text();
    if (response.ok) {
      if (tmdbCache.size >= 200) {
        const oldestKey = tmdbCache.keys().next().value;
        if (oldestKey) tmdbCache.delete(oldestKey);
      }
      tmdbCache.set(cacheKey, {
        expiresAt: Date.now() + TMDB_CACHE_TTL_MS,
        status: response.status,
        body: text,
      });
    }
    res.status(response.status).type('application/json').send(text);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erreur TMDB';
    res.status(502).json({ error: message });
  } finally {
    clearTimeout(timer);
  }
});

interface HeiwaAvailEntry {
  expiresAt: number;
  available: boolean;
  hauteQualite?: boolean;
  qualityStatus?: 'hd' | 'cam' | 'mixed' | 'unknown';
  hdLanguages?: string[];
  camLanguages?: string[];
}

const heiwaAvailCache = new Map<string, HeiwaAvailEntry>();
const HEIWA_AVAIL_TRUE_TTL_MS = 15 * 60 * 1000;
const HEIWA_AVAIL_FALSE_TTL_MS = 90 * 1000;
const HEIWA_CAM_QUALITY_RE = /^(cam|hdcam|ts|hdts|telesync|telecine|tc|scr|dvdscr|r5|workprint|cinema)$/i;

app.get('/api/heiwa/availability', async (req: Request, res: Response) => {
  const typeRaw = typeof req.query.type === 'string' ? req.query.type.trim() : '';
  const idRaw = typeof req.query.id === 'string' ? req.query.id.trim() : '';
  const forceRefresh = req.query.refresh === '1';
  const baseRaw =
    typeof req.query.base === 'string' && req.query.base.trim()
      ? req.query.base.trim()
      : 'https://heiwastream.fr';

  if ((typeRaw !== 'movie' && typeRaw !== 'tv') || !/^\d+$/.test(idRaw)) {
    res.status(400).json({ error: 'Paramètres invalides', available: false });
    return;
  }

  try {
    const baseUrl = await assertSafeExternalUrl(baseRaw);
    const cacheKey = `${baseUrl.origin}:${typeRaw}:${idRaw}`;
    const hit = !forceRefresh ? heiwaAvailCache.get(cacheKey) : undefined;
    if (hit && hit.expiresAt > Date.now()) {
      res.setHeader('Cache-Control', hit.available ? 'public, max-age=300' : 'no-store');
      res.status(200).json({
        available: hit.available,
        ...(hit.hauteQualite !== undefined ? { hauteQualite: hit.hauteQualite } : {}),
        ...(hit.qualityStatus ? { qualityStatus: hit.qualityStatus } : {}),
        ...(hit.hdLanguages ? { hdLanguages: hit.hdLanguages } : {}),
        ...(hit.camLanguages ? { camLanguages: hit.camLanguages } : {}),
      });
      return;
    }

    const reqHeaders = {
      Accept: 'application/json',
      'X-Requested-With': 'heiwa-web',
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    };

    const apiUrl = `${baseUrl.origin}/api/v1/media/${typeRaw}/${idRaw}`;
    const { response } = await safeFetch(apiUrl, reqHeaders, 8000);

    let available = false;
    let hauteQualite: boolean | undefined;
    let qualityStatus: 'hd' | 'cam' | 'mixed' | 'unknown' | undefined;
    let hdLanguages: string[] | undefined;
    let camLanguages: string[] | undefined;

    if (response.ok) {
      const buf = await readBodyWithLimit(response, 512 * 1024);
      try {
        const json = JSON.parse(buf.toString('utf-8')) as {
          hasLinks?: boolean;
          hauteQualite?: boolean;
        };
        available = Boolean(json && json.hasLinks === true);
        if (typeof json?.hauteQualite === 'boolean') {
          hauteQualite = json.hauteQualite;
        }
      } catch {
        available = false;
      }
    }

    if (available && typeRaw === 'movie') {
      qualityStatus = hauteQualite === true ? 'hd' : 'unknown';
      try {
        const linksUrl = `${baseUrl.origin}/api/v1/media/movie/${idRaw}/links`;
        const { response: linksResp } = await safeFetch(linksUrl, reqHeaders, 6000);
        if (linksResp.ok) {
          const linksBuf = await readBodyWithLimit(linksResp, 512 * 1024);
          const linksJson = JSON.parse(linksBuf.toString('utf-8')) as {
            links?: Array<{ language?: string; languages?: string[]; quality?: string }>;
          };
          const links = Array.isArray(linksJson?.links) ? linksJson.links : [];
          if (links.length > 0) {
            const hdSet = new Set<string>();
            const camSet = new Set<string>();
            let hasHd = false;
            let hasCam = false;
            for (const link of links) {
              const q = typeof link.quality === 'string' ? link.quality.trim() : '';
              const isCam = HEIWA_CAM_QUALITY_RE.test(q);
              const langs = Array.isArray(link.languages) && link.languages.length > 0
                ? link.languages
                : link.language
                  ? [link.language]
                  : [];
              if (isCam) {
                hasCam = true;
                for (const l of langs) {
                  if (typeof l === 'string' && l.trim()) camSet.add(l.trim().toUpperCase());
                }
              } else {
                hasHd = true;
                for (const l of langs) {
                  if (typeof l === 'string' && l.trim()) hdSet.add(l.trim().toUpperCase());
                }
              }
            }
            if (hasHd && !hasCam) {
              qualityStatus = 'hd';
            } else if (hasHd && hasCam) {
              qualityStatus = 'mixed';
            } else if (hasCam && !hasHd) {
              qualityStatus = 'cam';
            }
            hdLanguages = Array.from(hdSet);
            camLanguages = Array.from(camSet);
          }
        }
      } catch {
        // fallback cleanly to hauteQualite status
      }
    }

    if (heiwaAvailCache.size >= 500) {
      const oldest = heiwaAvailCache.keys().next().value;
      if (oldest) heiwaAvailCache.delete(oldest);
    }
    const entry: HeiwaAvailEntry = {
      expiresAt: Date.now() + (available ? HEIWA_AVAIL_TRUE_TTL_MS : HEIWA_AVAIL_FALSE_TTL_MS),
      available,
      ...(hauteQualite !== undefined ? { hauteQualite } : {}),
      ...(qualityStatus ? { qualityStatus } : {}),
      ...(hdLanguages ? { hdLanguages } : {}),
      ...(camLanguages ? { camLanguages } : {}),
    };
    heiwaAvailCache.set(cacheKey, entry);

    res.setHeader('Cache-Control', available ? 'public, max-age=300' : 'no-store');
    res.status(200).json({
      available,
      ...(hauteQualite !== undefined ? { hauteQualite } : {}),
      ...(qualityStatus ? { qualityStatus } : {}),
      ...(hdLanguages ? { hdLanguages } : {}),
      ...(camLanguages ? { camLanguages } : {}),
    });
  } catch {
    res.status(200).json({ available: false });
  }
});

const moviezAvailCache = new Map<string, { expiresAt: number; available: boolean }>();
const MOVIEZ_AVAIL_TRUE_TTL_MS = 15 * 60 * 1000;
const MOVIEZ_AVAIL_FALSE_TTL_MS = 90 * 1000;

app.get('/api/moviez/availability', async (req: Request, res: Response) => {
  const typeRaw = typeof req.query.type === 'string' ? req.query.type.trim() : '';
  const idRaw = typeof req.query.id === 'string' ? req.query.id.trim() : '';
  const season =
    typeof req.query.season === 'string' && /^\d+$/.test(req.query.season.trim())
      ? req.query.season.trim()
      : '1';
  const episode =
    typeof req.query.episode === 'string' && /^\d+$/.test(req.query.episode.trim())
      ? req.query.episode.trim()
      : '1';
  const forceRefresh = req.query.refresh === '1';
  const baseRaw =
    typeof req.query.base === 'string' && req.query.base.trim()
      ? req.query.base.trim()
      : 'https://api.moviez.ac';

  if ((typeRaw !== 'movie' && typeRaw !== 'tv') || !/^\d+$/.test(idRaw)) {
    res.status(400).json({ error: 'Paramètres invalides', available: false });
    return;
  }

  try {
    const baseUrl = await assertSafeExternalUrl(baseRaw);
    const cacheKey = `${baseUrl.origin}:${typeRaw}:${idRaw}:${typeRaw === 'tv' ? `${season}x${episode}` : '0'}`;
    const hit = !forceRefresh ? moviezAvailCache.get(cacheKey) : undefined;
    if (hit && hit.expiresAt > Date.now()) {
      res.setHeader('Cache-Control', hit.available ? 'public, max-age=300' : 'no-store');
      res.status(200).json({ available: hit.available });
      return;
    }

    const targetPath =
      typeRaw === 'movie'
        ? `/${idRaw}?lang=vf&color=22c55e&hide=speed,settings`
        : `/serie/${idRaw}/${season}/${episode}?next=1&lang=vf&color=22c55e&hide=speed,settings`;
    const { response } = await safeFetch(
      `${baseUrl.origin}${targetPath}`,
      {
        Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Referer: `${baseUrl.origin}/`,
      },
      8000
    );

    let available = false;
    if (response.ok) {
      const buf = await readBodyWithLimit(response, 512 * 1024);
      available = buf.toString('utf-8').includes('window.P2');
    }

    if (moviezAvailCache.size >= 500) {
      const oldest = moviezAvailCache.keys().next().value;
      if (oldest) moviezAvailCache.delete(oldest);
    }
    moviezAvailCache.set(cacheKey, {
      expiresAt: Date.now() + (available ? MOVIEZ_AVAIL_TRUE_TTL_MS : MOVIEZ_AVAIL_FALSE_TTL_MS),
      available,
    });

    res.setHeader('Cache-Control', available ? 'public, max-age=300' : 'no-store');
    res.status(200).json({ available });
  } catch {
    res.status(200).json({ available: false });
  }
});

app.get('/api/iptv/fetch', async (req: Request, res: Response) => {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  if (!rawUrl) {
    res.status(400).json({ error: 'Paramètre url manquant.' });
    return;
  }
  try {
    const { response } = await safeFetch(rawUrl, {}, 20000);
    if (!response.ok) {
      res.status(response.status).json({ error: `Le serveur distant a répondu HTTP ${response.status}.` });
      return;
    }
    const rawBuf = await readBodyWithLimit(response, MAX_PLAYLIST_BYTES);
    const isGzip =
      rawUrl.toLowerCase().endsWith('.gz') ||
      (rawBuf.length >= 2 && rawBuf[0] === 0x1f && rawBuf[1] === 0x8b);
    if (isGzip) {
      const xmlBuf = zlib.gunzipSync(rawBuf, { maxOutputLength: 40 * 1024 * 1024 });
      res.status(200).setHeader('Content-Type', 'application/xml; charset=utf-8').send(xmlBuf);
      return;
    }
    const contentType = response.headers.get('content-type') || 'text/plain; charset=utf-8';
    res.status(200).setHeader('Content-Type', contentType).send(rawBuf);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Impossible de charger la ressource distante.';
    res.status(502).json({ error: message });
  }
});

const FRANCE_EPG_URL = 'https://xmltvfr.fr/xmltv/xmltv_fr.xml.gz';
const EPG_CACHE_TTL_MS = 2 * 60 * 60 * 1000;

interface CachedEpgGuide {
  updatedAt: number;
  byChannelId: Record<string, Array<{ channelId: string; title: string; description: string; category: string; icon?: string; start: number; stop: number }>>;
  channelNameToId: Record<string, string>;
  iconByChannelId: Record<string, string>;
}

let cachedEpg: CachedEpgGuide | null = null;
let epgInFlight: Promise<CachedEpgGuide> | null = null;

const NAMED_HTML_ENTITIES: Record<string, string> = {
  eacute: 'é', egrave: 'è', ecirc: 'ê', euml: 'ë',
  Eacute: 'É', Egrave: 'È', Ecirc: 'Ê', Euml: 'Ë',
  agrave: 'à', acirc: 'â', auml: 'ä', Agrave: 'À', Acirc: 'Â',
  ccedil: 'ç', Ccedil: 'Ç',
  icirc: 'î', iuml: 'ï', Icirc: 'Î', Iuml: 'Ï',
  ocirc: 'ô', ouml: 'ö', Ocirc: 'Ô', oelig: 'œ', OElig: 'Œ',
  ugrave: 'ù', ucirc: 'û', uuml: 'ü', Ugrave: 'Ù', Ucirc: 'Û',
  nbsp: ' ', rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"',
  laquo: '«', raquo: '»', ndash: '–', mdash: '—', hellip: '…',
};

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&([a-zA-Z]+);/g, (full, name) => NAMED_HTML_ENTITIES[name] ?? full);
}

function normExact(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9+]/g, '');
}

function normFuzzy(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\(\d+\)/g, '')
    .replace(/\b(fhd|uhd|4k|hd|sd|hevc|h265|vip|backup|raw|fr|france)\b/g, '')
    .replace(/plus/g, '+')
    .replace(/[^a-z0-9+]/g, '');
}

function parseXmltvTs(raw: string): number {
  const m = raw.trim().match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})\s*([+-]\d{4}|Z)?$/);
  if (!m) return 0;
  const [, y, mo, d, h, mi, s, tz] = m;
  const offset = tz && tz !== 'Z' ? `${tz.slice(0, 3)}:${tz.slice(3, 5)}` : 'Z';
  const ts = Date.parse(`${y}-${mo}-${d}T${h}:${mi}:${s}${offset}`);
  return Number.isNaN(ts) ? 0 : ts;
}

function safeHttp(raw: string): string {
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : '';
  } catch {
    return '';
  }
}

async function buildFranceEpgGuide(): Promise<CachedEpgGuide> {
  const { response } = await safeFetch(FRANCE_EPG_URL, {}, 30000);
  if (!response.ok || !response.body) {
    throw new Error(`XmlTV.fr indisponible (HTTP ${response.status})`);
  }

  const byChannelId: CachedEpgGuide['byChannelId'] = {};
  const channelNameToId: Record<string, string> = {};
  const iconByChannelId: Record<string, string> = {};

  const now = Date.now();
  const minCutoff = now - 2 * 3600 * 1000;
  const maxCutoff = now + 24 * 3600 * 1000;

  const gunzip = zlib.createGunzip();
  let buffer = '';

  const processBuffer = () => {
    let cursor = 0;

    while (cursor < buffer.length) {
      const nextCh = buffer.indexOf('<channel ', cursor);
      const nextPr = buffer.indexOf('<programme ', cursor);

      if (nextCh === -1 && nextPr === -1) {
        // Retain small tail in case a tag was split across chunks
        cursor = Math.max(cursor, buffer.length - 64);
        break;
      }

      const isChannel = nextCh !== -1 && (nextPr === -1 || nextCh < nextPr);
      const startIdx = isChannel ? nextCh : nextPr;
      const closeTag = isChannel ? '</channel>' : '</programme>';
      const endIdx = buffer.indexOf(closeTag, startIdx);
      if (endIdx === -1) {
        // Wait for more data from gunzip stream
        cursor = startIdx;
        break;
      }

      const block = buffer.slice(startIdx, endIdx + closeTag.length);
      cursor = endIdx + closeTag.length;

      if (isChannel) {
        const idMatch = block.match(/<channel\s+[^>]*id="([^"]+)"/);
        if (idMatch) {
          const decodedId = decodeXmlEntities(idMatch[1]);
          const exactId = normExact(decodedId);
          const fuzzyId = normFuzzy(decodedId);
          if (exactId) {
            channelNameToId[exactId] = exactId;
            if (fuzzyId && !channelNameToId[fuzzyId]) channelNameToId[fuzzyId] = exactId;
            const iconMatch = block.match(/<icon\s+[^>]*src="([^"]+)"/);
            if (iconMatch) {
              const safe = safeHttp(decodeXmlEntities(iconMatch[1]));
              if (safe) iconByChannelId[exactId] = safe;
            }
            const dnRegex = /<display-name[^>]*>([^<]+)<\/display-name>/g;
            let dn: RegExpExecArray | null;
            while ((dn = dnRegex.exec(block)) !== null) {
              const text = decodeXmlEntities(dn[1]).trim();
              const e = normExact(text);
              const f = normFuzzy(text);
              if (e) channelNameToId[e] = exactId;
              if (f && !channelNameToId[f]) channelNameToId[f] = exactId;
            }
          }
        }
      } else {
        const openTagEnd = block.indexOf('>');
        const openTag = openTagEnd !== -1 ? block.slice(0, openTagEnd) : '';
        const startMatch = openTag.match(/start="([^"]+)"/);
        const stopMatch = openTag.match(/stop="([^"]+)"/);
        const chMatch = openTag.match(/channel="([^"]+)"/);
        if (startMatch && stopMatch && chMatch) {
          const start = parseXmltvTs(startMatch[1]);
          const stop = parseXmltvTs(stopMatch[1]);
          if (start && stop && stop >= minCutoff && start <= maxCutoff) {
            const exactId = normExact(decodeXmlEntities(chMatch[1]));
            const titleMatch = block.match(/<title[^>]*>([\s\S]*?)<\/title>/);
            const descMatch = block.match(/<desc[^>]*>([\s\S]*?)<\/desc>/);
            const catMatch = block.match(/<category[^>]*>([\s\S]*?)<\/category>/);
            const iconMatch = block.match(/<icon\s+[^>]*src="([^"]+)"/);
            const icon = iconMatch ? safeHttp(decodeXmlEntities(iconMatch[1])) : '';
            if (!byChannelId[exactId]) byChannelId[exactId] = [];
            byChannelId[exactId].push({
              channelId: exactId,
              title: titleMatch ? decodeXmlEntities(titleMatch[1]).trim() : 'Programme',
              description: descMatch ? decodeXmlEntities(descMatch[1]).trim() : '',
              category: catMatch ? decodeXmlEntities(catMatch[1]).trim() : '',
              ...(icon ? { icon } : {}),
              start,
              stop,
            });
          }
        }
      }
    }

    buffer = buffer.slice(cursor);
  };

  await new Promise<void>((resolve, reject) => {
    gunzip.setEncoding('utf-8');
    gunzip.on('data', (chunk: string) => {
      buffer += chunk;
      if (buffer.length > 64 * 1024) {
        processBuffer();
      }
    });
    gunzip.on('end', () => {
      processBuffer();
      resolve();
    });
    gunzip.on('error', reject);

    const reader = response.body!.getReader();
    const pump = (): void => {
      reader
        .read()
        .then(({ done, value }) => {
          if (done) {
            gunzip.end();
            return;
          }
          if (value) gunzip.write(Buffer.from(value));
          pump();
        })
        .catch((err) => gunzip.destroy(err));
    };
    pump();
  });

  for (const key of Object.keys(byChannelId)) {
    byChannelId[key].sort((a, b) => a.start - b.start);
  }

  return { updatedAt: Date.now(), byChannelId, channelNameToId, iconByChannelId };
}

app.get('/api/epg/guide', async (_req: Request, res: Response) => {
  try {
    if (cachedEpg && Date.now() - cachedEpg.updatedAt < EPG_CACHE_TTL_MS) {
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.status(200).json(cachedEpg);
      return;
    }
    if (!epgInFlight) {
      epgInFlight = buildFranceEpgGuide()
        .then((guide) => {
          cachedEpg = guide;
          return guide;
        })
        .finally(() => {
          epgInFlight = null;
        });
    }
    const guide = await epgInFlight;
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.status(200).json(guide);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Impossible de charger le guide EPG.';
    res.status(502).json({ error: message });
  }
});

function rewriteM3u8Manifest(manifest: string, baseUrl: string, proxyPrefix = '/api/iptv/stream?url='): string {
  return manifest
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/g, (_match, uri: string) => {
          try {
            const abs = new URL(uri, baseUrl).toString();
            return `URI="${proxyPrefix}${encodeURIComponent(abs)}"`;
          } catch {
            return `URI="${uri}"`;
          }
        });
      }
      try {
        const abs = new URL(trimmed, baseUrl).toString();
        return `${proxyPrefix}${encodeURIComponent(abs)}`;
      } catch {
        return line;
      }
    })
    .join('\n');
}

app.get('/api/iptv/stream', async (req: Request, res: Response) => {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  if (!rawUrl) {
    res.status(400).json({ error: 'Paramètre url manquant.' });
    return;
  }
  try {
    const headers: Record<string, string> = {};
    if (typeof req.headers.range === 'string') {
      headers.Range = req.headers.range;
    }
    const { response, finalUrl } = await safeFetch(rawUrl, headers, 15000);
    if (!response.ok && response.status !== 206) {
      const retryAfter = response.headers.get('retry-after');
      if (retryAfter) res.setHeader('Retry-After', retryAfter);
      res.status(response.status).send(`HTTP ${response.status}`);
      return;
    }
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    const isManifest =
      finalUrl.toLowerCase().includes('.m3u8') ||
      contentType.includes('mpegurl') ||
      contentType.includes('x-mpegurl');

    if (isManifest) {
      const buf = await readBodyWithLimit(response, MAX_PLAYLIST_BYTES);
      const text = buf.toString('utf-8');
      if (text.trimStart().startsWith('#EXTM3U')) {
        const rewritten = rewriteM3u8Manifest(text, finalUrl);
        res
          .status(200)
          .setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8')
          .setHeader('Cache-Control', 'no-store')
          .send(rewritten);
        return;
      }
      res
        .status(200)
        .setHeader('Content-Type', response.headers.get('content-type') || 'application/octet-stream')
        .send(buf);
      return;
    }

    const buf = await readBodyWithLimit(response, MAX_STREAM_BYTES);
    res.status(response.status);
    res.setHeader('Content-Type', response.headers.get('content-type') || 'video/mp2t');
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.send(buf);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erreur de flux IPTV';
    res.status(502).json({ error: message });
  }
});

const BLINKFLUX_ALLOWED_ROUTE_RE = /^(movies\/\d+\/player|series\/\d+\/player)$/i;
const BLINKFLUX_AD_HOST_RE =
  /pgo99|autorepairworcester|tawk\.to|tawk_api|googletagmanager|gtag\s*\(|datalayer|adsterra|popads|popcash|monetag|propellerads|hilltopads|galaksion|rollerads|richads|clickadu|exoclick|juicyads|trafficjunky|ero-advertising|revcontent|mgid|al5sm|acscdn|tsyndicate|magsrv|outbrain|taboola/i;

function buildProxyVideoTrackerScript(): string {
  return `<script>(function(){
if(window.__grinchtv_tracker_installed)return;
window.__grinchtv_tracker_installed=true;
var hooked=new WeakSet();
var lastEmitTs=0;
function collectVideos(root,out){
  try{
    if(!root||!root.querySelectorAll)return;
    var vids=root.querySelectorAll('video');
    for(var i=0;i<vids.length;i++)out.push(vids[i]);
    var all=root.querySelectorAll('*');
    for(var j=0;j<all.length;j++){
      if(all[j].shadowRoot)collectVideos(all[j].shadowRoot,out);
    }
  }catch(e){}
}
function postState(v,evName){
  try{
    if(!v||!isFinite(v.duration)||v.duration<=30){
      if(evName!=='ended')return;
    }
    window.parent.postMessage({
      __grinchtv_video:true,
      event:evName,
      currentTime:isFinite(v.currentTime)?v.currentTime:0,
      duration:isFinite(v.duration)?v.duration:0,
      ended:!!v.ended
    },'*');
  }catch(e){}
}
function hookVideo(v){
  if(!v||hooked.has(v))return;
  hooked.add(v);
  var imm=['loadedmetadata','canplay','playing','play','pause','seeked','ended'];
  for(var i=0;i<imm.length;i++){
    (function(evName){
      v.addEventListener(evName,function(){
        postState(v,evName);
      });
    })(imm[i]);
  }
  v.addEventListener('timeupdate',function(){
    var now=Date.now();
    if(now-lastEmitTs<2500)return;
    lastEmitTs=now;
    postState(v,'timeupdate');
  });
}
function scan(){
  var vids=[];collectVideos(document,vids);
  for(var i=0;i<vids.length;i++){
    hookVideo(vids[i]);
  }
}
if(typeof MutationObserver!=='undefined'){
  try{
    var mo=new MutationObserver(scan);
    mo.observe(document.documentElement||document,{childList:true,subtree:true});
  }catch(e){}
}
document.addEventListener('DOMContentLoaded',scan);
setInterval(scan,1000);
})();</script>`;
}

function buildBlinkFluxShieldScript(allowedOrigin: string): string {
  let allowedHost = 'blinkflux.lol';
  try {
    allowedHost = new URL(allowedOrigin).hostname.toLowerCase();
  } catch {
    allowedHost = 'blinkflux.lol';
  }
  const hosts = JSON.stringify([
    allowedHost,
    'cdn.vidstack.io',
    'cdn.jsdelivr.net',
    'fonts.googleapis.com',
    'fonts.gstatic.com',
    'image.tmdb.org',
  ]);
  return `<script>(function(){
try{Object.defineProperty(window,'__BF_ADS_OFF',{value:1,writable:false,configurable:false});}catch(e){window.__BF_ADS_OFF=1;}
try{window.open=function(){return null;};window.alert=function(){return true;};window.confirm=function(){return true;};window.prompt=function(){return null;};}catch(e){}
try{
  var FakeNotif=function(){};
  FakeNotif.permission='denied';
  FakeNotif.requestPermission=function(){return Promise.resolve('denied');};
  Object.defineProperty(window,'Notification',{value:FakeNotif,writable:false,configurable:false});
}catch(e){}
try{
  if(window.PushManager&&PushManager.prototype){
    PushManager.prototype.subscribe=function(){return Promise.reject(new Error('blocked'));};
  }
}catch(e){}
try{if(navigator.serviceWorker){navigator.serviceWorker.register=function(){return Promise.reject(new Error('blocked'));};}}catch(e){}
try{document.write=function(){};document.writeln=function(){};}catch(e){}
var ALLOWED=${hosts};
var AD_RE=/(?:pgo99|autorepairworcester|tawk\\.to|googletagmanager|blinkflux\\.lol\\/go|adsterra|popads|popcash|monetag|propellerads|hilltopads|galaksion|rollerads|richads|clickadu|exoclick|juicyads|trafficjunky|ero-advertising|revcontent|mgid|al5sm|acscdn|tsyndicate|magsrv|outbrain|taboola)/i;
function isHostAllowed(raw){
  if(!raw)return true;
  try{
    var s=String(raw);
    if(s.indexOf('data:')===0||s.indexOf('blob:')===0)return true;
    var u=new URL(s,document.baseURI||location.href);
    var h=u.hostname.toLowerCase();
    for(var i=0;i<ALLOWED.length;i++){if(h===ALLOWED[i]||h.endsWith('.'+ALLOWED[i]))return true;}
    return false;
  }catch(e){return false;}
}
function shouldBlockNode(node){
  if(!node||!node.tagName)return false;
  var tag=String(node.tagName).toUpperCase();
  if(tag==='SCRIPT'){
    var src=String(node.src||(node.getAttribute&&node.getAttribute('src'))||'');
    if(src&&!isHostAllowed(src))return true;
    if(!src&&node.textContent&&AD_RE.test(node.textContent))return true;
  }
  if(tag==='IFRAME'||tag==='OBJECT'||tag==='EMBED'){
    var isrc=String(node.src||(node.getAttribute&&node.getAttribute('src'))||'');
    if(isrc&&!isHostAllowed(isrc))return true;
    if(!isrc)return true;
  }
  if(tag==='A'){
    var href=String(node.href||(node.getAttribute&&node.getAttribute('href'))||'');
    if(AD_RE.test(href))return true;
  }
  return false;
}
try{
  var oa=Node.prototype.appendChild;
  Node.prototype.appendChild=function(n){if(shouldBlockNode(n))return n;return oa.apply(this,arguments);};
  var oi=Node.prototype.insertBefore;
  Node.prototype.insertBefore=function(n){if(shouldBlockNode(n))return n;return oi.apply(this,arguments);};
  if(Element.prototype.append){
    var ea=Element.prototype.append;
    Element.prototype.append=function(){
      var keep=[];
      for(var i=0;i<arguments.length;i++){if(!shouldBlockNode(arguments[i]))keep.push(arguments[i]);}
      if(keep.length)return ea.apply(this,keep);
    };
  }
  if(Element.prototype.prepend){
    var ep=Element.prototype.prepend;
    Element.prototype.prepend=function(){
      var keep=[];
      for(var i=0;i<arguments.length;i++){if(!shouldBlockNode(arguments[i]))keep.push(arguments[i]);}
      if(keep.length)return ep.apply(this,keep);
    };
  }
}catch(e){}
try{
  var ob=navigator.sendBeacon;
  if(ob){navigator.sendBeacon=function(u){if(!isHostAllowed(u)||AD_RE.test(String(u||'')))return true;return ob.apply(this,arguments);};}
}catch(e){}
try{
  var oc=HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click=function(){
    var t=String(this.target||(this.getAttribute&&this.getAttribute('target'))||'').toLowerCase();
    var h=String(this.href||(this.getAttribute&&this.getAttribute('href'))||'');
    if(t==='_blank'||AD_RE.test(h)||h.indexOf('javascript:')===0)return;
    return oc.apply(this,arguments);
  };
}catch(e){}
document.addEventListener('click',function(ev){
  try{
    var a=ev.target&&ev.target.closest?ev.target.closest('a'):null;
    if(a){
      var t=String(a.target||a.getAttribute('target')||'').toLowerCase();
      var h=String(a.href||a.getAttribute('href')||'');
      if(t==='_blank'||AD_RE.test(h)){ev.preventDefault();ev.stopImmediatePropagation();}
    }
  }catch(e){}
},true);
function purgeInjectedAds(){
  try{
    var nodes=document.querySelectorAll('body > *');
    for(var i=0;i<nodes.length;i++){
      var el=nodes[i];
      if(!el||!el.tagName)continue;
      var id=el.id||'';
      if(id==='player-wrap'||id==='video-container'||id==='ff-episodes-sidebar'||id==='ff-sidebar-backdrop'||id==='ff-site-refuse')continue;
      var tag=el.tagName.toUpperCase();
      if(tag==='SCRIPT'||tag==='STYLE'||tag==='LINK')continue;
      if(el.querySelector&&el.querySelector('media-player, video, #player-wrap, #video-container'))continue;
      var cs=window.getComputedStyle(el);
      if(cs.position==='fixed'||cs.position==='sticky'||parseInt(cs.zIndex||'0',10)>=1000||tag==='IFRAME'||tag==='INS'){
        el.remove();
      }
    }
  }catch(e){}
}
setInterval(purgeInjectedAds,500);
document.addEventListener('DOMContentLoaded',purgeInjectedAds);
})();</script>`;
}

function isAllowedBlinkFluxExternalScript(src: string, allowedOrigin: string): boolean {
  try {
    const host = new URL(src, allowedOrigin).hostname.toLowerCase();
    const originHost = new URL(allowedOrigin).hostname.toLowerCase();
    if (
      host === 'cdn.vidstack.io' ||
      host.endsWith('.cdn.vidstack.io') ||
      host === 'cdn.jsdelivr.net' ||
      host.endsWith('.cdn.jsdelivr.net') ||
      host === originHost ||
      host.endsWith(`.${originHost}`)
    ) {
      return !BLINKFLUX_AD_HOST_RE.test(src);
    }
    return false;
  } catch {
    return false;
  }
}

function sanitizeBlinkFluxHtml(html: string, origin: string): string {
  // 1) Strip ALL scripts except the legitimate Vidstack module script and the player unlock/setup script
  let cleaned = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (block, attrs: string, body: string) => {
    const srcMatch = attrs.match(/\bsrc\s*=\s*["']([^"']+)["']/i);
    if (srcMatch) {
      return isAllowedBlinkFluxExternalScript(srcMatch[1], origin) ? block : '';
    }
    const isPlayerScript = body.includes('ENCRYPTED_PAYLOAD') || body.includes('setupPlayer');
    if (isPlayerScript && !BLINKFLUX_AD_HOST_RE.test(attrs)) {
      return block;
    }
    return '';
  });

  // 2) Neutralize smartlink variables & handlers inside remaining player script, and keep episode switches inside our clean proxy
  const proxyBaseExpr = JSON.stringify(`${origin}/api/v1/index.php`);
  cleaned = cleaned
    .replace(/const\s+PLAYER_SMARTLINK\s*=\s*true\s*;/gi, 'const PLAYER_SMARTLINK = false;')
    .replace(/const\s+SMARTLINK_URL\s*=\s*["'][^"']*["']\s*;/gi, 'const SMARTLINK_URL = "";')
    .replace(/function\s+triggerSmartlink\s*\(\s*\)\s*\{/gi, 'function triggerSmartlink() { return;')
    .replace(
      /function\s+openTaggedSmartlink\s*\([^)]*\)\s*\{/gi,
      'function openTaggedSmartlink() { return; } function _disabledOpenTaggedSmartlink(raw) {'
    )
    .replace(
      /const\s+playerUrl\s*=\s*['"]\/api\/v1\/index\.php\?route=series\/['"]/gi,
      `const playerUrl = '/api/blinkflux/player?base=' + encodeURIComponent(${proxyBaseExpr}) + '&route=series/'`
    );

  // 3) Resolve relative /api/v1/ calls directly against BlinkFlux origin (CORS: *) and remove any referrer meta tags
  cleaned = cleaned
    .replace(/(["'])\/api\/v1\//g, `$1${origin}/api/v1/`)
    .replace(/https?:\/\/blinkflux\.lol\/go[^"']*/gi, '')
    .replace(/<meta[^>]+name\s*=\s*["']referrer["'][^>]*>/gi, '');

  // 4) Inject no-referrer meta, <base>, hardened shield script, and passive progress tracker right after <head>
  const injection = `<meta name="referrer" content="no-referrer"><base href="${origin}/">${buildBlinkFluxShieldScript(origin)}${buildProxyVideoTrackerScript()}`;
  if (/<head[^>]*>/i.test(cleaned)) {
    cleaned = cleaned.replace(/<head[^>]*>/i, (m) => `${m}${injection}`);
  } else {
    cleaned = `${injection}${cleaned}`;
  }
  return cleaned;
}

app.get('/api/blinkflux/player', async (req: Request, res: Response) => {
  const baseRaw =
    typeof req.query.base === 'string' && req.query.base.trim()
      ? req.query.base.trim()
      : 'https://blinkflux.lol/api/v1/index.php';
  const route = typeof req.query.route === 'string' ? req.query.route.trim() : '';
  const apiKey = typeof req.query.api_key === 'string' ? req.query.api_key.trim() : '';
  const season = typeof req.query.season === 'string' ? req.query.season.trim() : '';
  const episode = typeof req.query.episode === 'string' ? req.query.episode.trim() : '';

  if (!route || !BLINKFLUX_ALLOWED_ROUTE_RE.test(route) || !apiKey) {
    res.status(400).type('text/plain; charset=utf-8').send('Paramètres BlinkFlux invalides.');
    return;
  }

  try {
    const baseUrl = await assertSafeExternalUrl(baseRaw);
    const target = new URL(baseUrl.toString());
    target.searchParams.set('route', route);
    target.searchParams.set('api_key', apiKey);
    if (season) target.searchParams.set('season', season);
    if (episode) target.searchParams.set('episode', episode);

    const { response } = await safeFetch(
      target.toString(),
      {
        Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Referer: 'https://grinchtv.local/',
      },
      15000
    );

    const bodyBuf = await readBodyWithLimit(response, 2 * 1024 * 1024);
    const rawText = bodyBuf.toString('utf-8');
    if (!response.ok || rawText.trimStart().startsWith('{')) {
      res
        .status(502)
        .setHeader('Content-Type', 'text/html; charset=utf-8')
        .setHeader('Cache-Control', 'no-store')
        .send(
          `<!doctype html><html lang="fr"><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#070907;color:#d7dfd6;font-family:system-ui,sans-serif;text-align:center;padding:24px"><div><p style="font-size:16px;margin:0 0 8px">BlinkFlux temporairement indisponible</p><p style="font-size:13px;color:#8d988c;margin:0">Réessayez dans quelques instants ou basculez sur HeiwaStream.</p></div></body></html>`
        );
      return;
    }

    const cleanHtml = sanitizeBlinkFluxHtml(rawText, baseUrl.origin);
    res
      .status(200)
      .setHeader('Content-Type', 'text/html; charset=utf-8')
      .setHeader('Cache-Control', 'no-store')
      .setHeader('Referrer-Policy', 'no-referrer')
      .send(cleanHtml);
  } catch {
    res
      .status(502)
      .setHeader('Content-Type', 'text/html; charset=utf-8')
      .setHeader('Cache-Control', 'no-store')
      .send(
        `<!doctype html><html lang="fr"><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#070907;color:#d7dfd6;font-family:system-ui,sans-serif;text-align:center;padding:24px"><div><p style="font-size:16px;margin:0 0 8px">Impossible de charger BlinkFlux</p><p style="font-size:13px;color:#8d988c;margin:0">Réessayez ou basculez sur HeiwaStream.</p></div></body></html>`
      );
  }
});

// ==================== MOVIEZ CLEAN PROXY ====================

function buildMoviezShieldScript(virtualPath: string): string {
  const hosts = JSON.stringify([
    'api.moviez.ac',
    'moviez.ac',
    'cdn.jsdelivr.net',
    'www.gstatic.com',
    'image.tmdb.org',
  ]);
  const vPathJson = JSON.stringify(virtualPath);
  return `<script>(function(){
try{
  var origReplace=History.prototype.replaceState;
  var origPush=History.prototype.pushState;
  function normStateUrl(u){
    if(typeof u!=='string'||!u)return u;
    try{
      if(u.indexOf('http://')===0||u.indexOf('https://')===0){
        var pu=new URL(u);
        return pu.origin===location.origin?u:(location.origin+pu.pathname+pu.search+pu.hash);
      }
      return new URL(u,location.origin+'/').href;
    }catch(e){return u;}
  }
  History.prototype.replaceState=function(s,t,u){return origReplace.call(this,s,t,normStateUrl(u));};
  History.prototype.pushState=function(s,t,u){return origPush.call(this,s,t,normStateUrl(u));};
  history.replaceState(null,'',${vPathJson});
}catch(e){}
try{window.open=function(){return null;};window.alert=function(){return true;};window.confirm=function(){return true;};window.prompt=function(){return null;};}catch(e){}
try{
  var FakeNotif=function(){};
  FakeNotif.permission='denied';
  FakeNotif.requestPermission=function(){return Promise.resolve('denied');};
  Object.defineProperty(window,'Notification',{value:FakeNotif,writable:false,configurable:false});
}catch(e){}
try{if(window.PushManager&&PushManager.prototype){PushManager.prototype.subscribe=function(){return Promise.reject(new Error('blocked'));};}}catch(e){}
try{if(navigator.serviceWorker){navigator.serviceWorker.register=function(){return Promise.reject(new Error('blocked'));};}}catch(e){}
try{document.write=function(){};document.writeln=function(){};}catch(e){}
var ALLOWED=${hosts};
try{if(location.hostname)ALLOWED.push(location.hostname.toLowerCase());}catch(e){}
var AD_RE=/(?:fozekikikiminu|essencereferencetummy|uqload\\.vc\\/js|plausible|pgo99|autorepairworcester|tawk\\.to|googletagmanager|adsterra|popads|popcash|monetag|propellerads|hilltopads|galaksion|rollerads|richads|clickadu|exoclick|juicyads|trafficjunky|ero-advertising|revcontent|mgid|al5sm|acscdn|tsyndicate|magsrv|outbrain|taboola)/i;
function isHostAllowed(raw){
  if(!raw)return true;
  try{
    var s=String(raw);
    if(s.indexOf('data:')===0||s.indexOf('blob:')===0)return true;
    var u=new URL(s,document.baseURI||location.href);
    var h=u.hostname.toLowerCase();
    for(var i=0;i<ALLOWED.length;i++){if(h===ALLOWED[i]||h.endsWith('.'+ALLOWED[i]))return true;}
    return false;
  }catch(e){return false;}
}
function shouldBlockNode(node){
  if(!node||!node.tagName)return false;
  var tag=String(node.tagName).toUpperCase();
  if(tag==='SCRIPT'){
    var src=String(node.src||(node.getAttribute&&node.getAttribute('src'))||'');
    if(src&&(!isHostAllowed(src)||AD_RE.test(src)))return true;
    if(!src&&node.textContent&&AD_RE.test(node.textContent))return true;
  }
  if(tag==='IFRAME'||tag==='OBJECT'||tag==='EMBED'){
    var isrc=String(node.src||(node.getAttribute&&node.getAttribute('src'))||'');
    if(!isrc||!isHostAllowed(isrc))return true;
  }
  if(tag==='A'){
    var href=String(node.href||(node.getAttribute&&node.getAttribute('href'))||'');
    if(AD_RE.test(href))return true;
  }
  return false;
}
try{
  var oa=Node.prototype.appendChild;
  Node.prototype.appendChild=function(n){if(shouldBlockNode(n))return n;return oa.apply(this,arguments);};
  var oi=Node.prototype.insertBefore;
  Node.prototype.insertBefore=function(n){if(shouldBlockNode(n))return n;return oi.apply(this,arguments);};
  if(Element.prototype.append){
    var ea=Element.prototype.append;
    Element.prototype.append=function(){
      var keep=[];
      for(var i=0;i<arguments.length;i++){if(!shouldBlockNode(arguments[i]))keep.push(arguments[i]);}
      if(keep.length)return ea.apply(this,keep);
    };
  }
}catch(e){}
try{
  var origFetch=window.fetch;
  if(origFetch){
    window.fetch=function(input,init){
      var u=typeof input==='string'?input:(input&&input.url?input.url:'');
      if(u&&/(?:^|api\\.moviez\\.ac)\\/api\\/v2\\/stream/i.test(u)){
        return origFetch.call(window,location.origin+'/api/moviez/stream',init);
      }
      return origFetch.apply(window,arguments);
    };
  }
}catch(e){}
try{
  var ob=navigator.sendBeacon;
  if(ob){navigator.sendBeacon=function(u){if(!isHostAllowed(u)||AD_RE.test(String(u||'')))return true;return ob.apply(this,arguments);};}
}catch(e){}
document.addEventListener('click',function(ev){
  try{
    var a=ev.target&&ev.target.closest?ev.target.closest('a'):null;
    if(a){
      var t=String(a.target||a.getAttribute('target')||'').toLowerCase();
      var h=String(a.href||a.getAttribute('href')||'');
      if(t==='_blank'||AD_RE.test(h)){ev.preventDefault();ev.stopImmediatePropagation();}
    }
  }catch(e){}
},true);
function purgeInjectedAds(){
  try{
    var nodes=document.querySelectorAll('body > *');
    for(var i=0;i<nodes.length;i++){
      var el=nodes[i];
      if(!el||!el.tagName)continue;
      if(el.id==='p2'||el.classList&&el.classList.contains('p2'))continue;
      var tag=el.tagName.toUpperCase();
      if(tag==='SCRIPT'||tag==='STYLE'||tag==='LINK')continue;
      if(el.querySelector&&el.querySelector('video, #p2'))continue;
      var cs=window.getComputedStyle(el);
      if(cs.position==='fixed'||cs.position==='sticky'||parseInt(cs.zIndex||'0',10)>=1000||tag==='IFRAME'||tag==='INS'){
        el.remove();
      }
    }
  }catch(e){}
}
setInterval(purgeInjectedAds,500);
document.addEventListener('DOMContentLoaded',purgeInjectedAds);
})();</script>`;
}

function sanitizeMoviezHtml(html: string, virtualPath: string): string {
  // 1) Keep only legitimate Moviez player scripts (hls.min.js, player2.js, and inline window.P2 config)
  let cleaned = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (block, attrs: string, body: string) => {
    const srcMatch = attrs.match(/\bsrc\s*=\s*["']([^"']+)["']/i);
    if (srcMatch) {
      const s = srcMatch[1];
      if (
        (s.startsWith('/anime/static/') || s.startsWith('/player2/static/')) &&
        !BLINKFLUX_AD_HOST_RE.test(s)
      ) {
        return block;
      }
      return '';
    }
    if (body.includes('window.P2') && !body.includes('plausible')) {
      return block;
    }
    return '';
  });

  // 2) Rewrite data-next="/serie/{id}/{s}/{e}?..." so "Episode suivant" stays inside our clean proxy
  cleaned = cleaned.replace(
    /data-next\s*=\s*["']\/serie\/(\d+)\/(\d+)\/(\d+)[^"']*["']/gi,
    (_m, id, s, e) => `data-next="/api/moviez/player?type=tv&id=${id}&season=${s}&episode=${e}"`
  );
  cleaned = cleaned.replace(/<meta[^>]+name\s*=\s*["']referrer["'][^>]*>/gi, '');

  // 3) Inject no-referrer, <base href="https://api.moviez.ac/">, shield, and passive progress tracker
  const injection = `<meta name="referrer" content="no-referrer"><base href="https://api.moviez.ac/">${buildMoviezShieldScript(virtualPath)}${buildProxyVideoTrackerScript()}`;
  if (/<head[^>]*>/i.test(cleaned)) {
    cleaned = cleaned.replace(/<head[^>]*>/i, (m) => `${m}${injection}`);
  } else {
    cleaned = `${injection}${cleaned}`;
  }
  return cleaned;
}

app.get('/api/moviez/player', async (req: Request, res: Response) => {
  const mediaType = typeof req.query.type === 'string' ? req.query.type.trim() : 'movie';
  const mediaId = typeof req.query.id === 'string' ? req.query.id.trim() : '';
  const season = typeof req.query.season === 'string' && /^\d+$/.test(req.query.season.trim()) ? req.query.season.trim() : '1';
  const episode = typeof req.query.episode === 'string' && /^\d+$/.test(req.query.episode.trim()) ? req.query.episode.trim() : '1';

  if ((mediaType !== 'movie' && mediaType !== 'tv') || !/^\d+$/.test(mediaId)) {
    res.status(400).type('text/plain; charset=utf-8').send('Paramètres Moviez invalides.');
    return;
  }

  const baseRaw =
    typeof req.query.base === 'string' && req.query.base.trim()
      ? req.query.base.trim()
      : 'https://api.moviez.ac';

  const virtualPath =
    mediaType === 'movie'
      ? `/${mediaId}?lang=vf&color=22c55e&hide=speed,settings`
      : `/serie/${mediaId}/${season}/${episode}?next=1&lang=vf&color=22c55e&hide=speed,settings`;

  let upstreamUrl = 'https://api.moviez.ac' + virtualPath;
  let refOrigin = 'https://api.moviez.ac';
  try {
    const pb = await assertSafeExternalUrl(baseRaw);
    refOrigin = pb.origin;
    upstreamUrl = `${pb.origin}${virtualPath}`;
  } catch {
    // fallback
  }

  try {
    const { response } = await safeFetch(
      upstreamUrl,
      {
        Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Referer: `${refOrigin}/`,
      },
      15000
    );

    const bodyBuf = await readBodyWithLimit(response, 2 * 1024 * 1024);
    const rawText = bodyBuf.toString('utf-8');
    if (!response.ok || !rawText.includes('window.P2')) {
      res
        .status(response.status === 404 ? 404 : 502)
        .setHeader('Content-Type', 'text/html; charset=utf-8')
        .setHeader('Cache-Control', 'no-store')
        .send(
          `<!doctype html><html lang="fr"><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#070907;color:#d7dfd6;font-family:system-ui,sans-serif;text-align:center;padding:24px"><div><p style="font-size:16px;margin:0 0 8px">Titre indisponible sur Moviez</p><p style="font-size:13px;color:#8d988c;margin:0">Ce film ou cet épisode n'est pas encore disponible en VF sur Moviez. Essayez HeiwaStream ou BlinkFlux.</p></div></body></html>`
        );
      return;
    }

    const cleanHtml = sanitizeMoviezHtml(rawText, virtualPath);
    res
      .status(200)
      .setHeader('Content-Type', 'text/html; charset=utf-8')
      .setHeader('Cache-Control', 'no-store')
      .setHeader('Referrer-Policy', 'no-referrer')
      .send(cleanHtml);
  } catch {
    res
      .status(502)
      .setHeader('Content-Type', 'text/html; charset=utf-8')
      .setHeader('Cache-Control', 'no-store')
      .send(
        `<!doctype html><html lang="fr"><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#070907;color:#d7dfd6;font-family:system-ui,sans-serif;text-align:center;padding:24px"><div><p style="font-size:16px;margin:0 0 8px">Impossible de charger Moviez</p><p style="font-size:13px;color:#8d988c;margin:0">Réessayez ou basculez sur un autre lecteur.</p></div></body></html>`
      );
  }
});

const handleMoviezStreamRelay = async (req: Request, res: Response) => {
  const token = typeof req.body?.t === 'string' ? req.body.t.trim() : '';
  if (!token || token.length > 1024) {
    res.status(400).json({ error: 'Jeton Moviez invalide' });
    return;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const upstream = await fetch('https://api.moviez.ac/api/v2/stream', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Origin: 'https://api.moviez.ac',
        Referer: 'https://api.moviez.ac/',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      },
      body: JSON.stringify({ t: token }),
      signal: controller.signal,
    });
    const text = await upstream.text();
    res
      .status(upstream.status)
      .setHeader('Content-Type', 'application/json; charset=utf-8')
      .setHeader('Cache-Control', 'no-store')
      .send(text);
  } catch {
    res.status(502).json({ error: 'Impossible de récupérer le flux Moviez' });
  } finally {
    clearTimeout(timer);
  }
};

app.post('/api/moviez/stream', express.json({ limit: '32kb' }), handleMoviezStreamRelay);
app.post('/api/v2/stream', express.json({ limit: '32kb' }), handleMoviezStreamRelay);

app.get('/api/nyxora/availability', async (req: Request, res: Response) => {
  const type = typeof req.query.type === 'string' ? req.query.type.trim() : 'movie';
  const id = typeof req.query.id === 'string' ? req.query.id.trim() : '';
  const season = typeof req.query.season === 'string' ? req.query.season.trim() : '1';
  const episode = typeof req.query.episode === 'string' ? req.query.episode.trim() : '1';

  if ((type !== 'movie' && type !== 'tv') || !id) {
    res.json({ available: false });
    return;
  }

  const upstreamUrl = type === 'movie'
    ? `https://api.nyxora.tv/movie/${id}`
    : `https://api.nyxora.tv/tv/${id}/${season}/${episode}`;

  try {
    const { response } = await safeFetch(upstreamUrl, {
      Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      Referer: 'https://api.nyxora.tv/',
    }, 8000);
    const bodyBuf = await readBodyWithLimit(response, 1024 * 1024);
    const text = bodyBuf.toString('utf-8');
    const available = response.ok && (text.includes('video') || text.includes('player') || text.includes('src=') || text.length > 500);
    res.json({ available });
  } catch {
    res.json({ available: false });
  }
});

function buildNyxoraShieldScript(virtualPath: string): string {
  return `<script>(function(){
try{window.open=function(){return null;};var N=function(){};N.permission='denied';N.requestPermission=function(){return Promise.resolve('denied');};Object.defineProperty(window,'Notification',{value:N,writable:false,configurable:false});}catch(e){}
var A=['api.nyxora.tv','nyxora.tv','cdn.jsdelivr.net','www.gstatic.com','image.tmdb.org'];
try{if(location.hostname)A.push(location.hostname.toLowerCase());}catch(e){}
var R=/(?:popads|adsterra|monetag|acscdn|propellerads|popcash)/i;
function ok(u){if(!u)return true;try{var s=String(u);if(s.indexOf('data:')===0||s.indexOf('blob:')===0)return true;var h=new URL(s,document.baseURI||location.href).hostname.toLowerCase();return A.some(function(a){return h===a||h.endsWith('.'+a);});}catch(e){return false;}}
function blk(n){if(!n||!n.tagName)return false;var t=n.tagName.toUpperCase();if(t==='SCRIPT'){var s=String(n.src||'');if(s&&(!ok(s)||R.test(s)))return true;if(!s&&n.textContent&&R.test(n.textContent))return true;}if(t==='IFRAME'||t==='OBJECT'||t==='EMBED'){var i=String(n.src||'');if(!i||!ok(i))return true;}return false;}
try{var oa=Node.prototype.appendChild;Node.prototype.appendChild=function(n){return blk(n)?n:oa.apply(this,arguments);};var oi=Node.prototype.insertBefore;Node.prototype.insertBefore=function(n){return blk(n)?n:oi.apply(this,arguments);};}catch(e){}
setInterval(function(){try{var els=document.querySelectorAll('body > *');for(var i=0;i<els.length;i++){var e=els[i];if(!e||e.tagName==='SCRIPT'||e.tagName==='STYLE'||e.tagName==='LINK')continue;if(e.querySelector&&e.querySelector('video'))continue;var cs=getComputedStyle(e);if(cs.position==='fixed'||cs.position==='sticky'||parseInt(cs.zIndex||'0',10)>=1000||e.tagName==='IFRAME'||e.tagName==='INS')e.remove();}}catch(e){}},500);
})();</script>`;
}

function sanitizeNyxoraHtml(html: string, virtualPath: string): string {
  let cleaned = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (block, attrs: string, body: string) => {
    if (body.includes('player') || body.includes('video') || body.includes('hls')) return block;
    const srcMatch = attrs.match(/\bsrc\s*=\s*["']([^"']+)["']/i);
    if (srcMatch && !/(?:popads|adsterra|monetag)/i.test(srcMatch[1])) return block;
    return '';
  });
  cleaned = cleaned.replace(/<meta[^>]+name\s*=\s*["']referrer["'][^>]*>/gi, '');
  const injection = `<meta name="referrer" content="no-referrer"><base href="https://api.nyxora.tv/">${buildNyxoraShieldScript(virtualPath)}${buildProxyVideoTrackerScript()}`;
  if (/<head[^>]*>/i.test(cleaned)) {
    cleaned = cleaned.replace(/<head[^>]*>/i, (m) => `${m}${injection}`);
  } else {
    cleaned = `${injection}${cleaned}`;
  }
  return cleaned;
}

app.get('/api/nyxora/player', async (req: Request, res: Response) => {
  const mediaType = typeof req.query.type === 'string' ? req.query.type.trim() : 'movie';
  const mediaId = typeof req.query.id === 'string' ? req.query.id.trim() : '';
  const season = typeof req.query.season === 'string' ? req.query.season.trim() : '1';
  const episode = typeof req.query.episode === 'string' ? req.query.episode.trim() : '1';

  if ((mediaType !== 'movie' && mediaType !== 'tv') || !/^\d+$/.test(mediaId)) {
    res.status(400).send('Paramètres Nyxora invalides.');
    return;
  }

  const virtualPath = mediaType === 'movie' ? `/movie/${mediaId}` : `/tv/${mediaId}/${season}/${episode}`;
  const upstreamUrl = `https://api.nyxora.tv${virtualPath}`;

  try {
    const { response } = await safeFetch(upstreamUrl, {
      Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      Referer: 'https://api.nyxora.tv/',
    }, 15000);

    const bodyBuf = await readBodyWithLimit(response, 2 * 1024 * 1024);
    const rawText = bodyBuf.toString('utf-8');
    if (!response.ok) {
      res.status(502).send(`<!doctype html><html lang="fr"><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#070907;color:#d7dfd6;font-family:system-ui,sans-serif;text-align:center;padding:24px"><div><p style="font-size:16px;margin:0 0 8px">Titre indisponible sur Nyxora</p></div></body></html>`);
      return;
    }

    const cleanHtml = sanitizeNyxoraHtml(rawText, virtualPath);
    res.status(200).setHeader('Content-Type', 'text/html; charset=utf-8').setHeader('Cache-Control', 'no-store').send(cleanHtml);
  } catch {
    res.status(502).send(`<!doctype html><html lang="fr"><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#070907;color:#d7dfd6;font-family:system-ui,sans-serif;text-align:center;padding:24px"><div><p style="font-size:16px;margin:0 0 8px">Impossible de charger Nyxora</p></div></body></html>`);
  }
});

const DISCORD_WEBHOOK_HOSTS = new Set([
  'discord.com',
  'discordapp.com',
  'canary.discord.com',
  'ptb.discord.com',
]);
const discordIpBuckets = new Map<string, number[]>();
const discordDupCache = new Map<string, number>();
const DISCORD_RATE_WINDOW_MS = 60_000;
const DISCORD_MAX_PER_WINDOW = 5;
const DISCORD_DUP_TTL_MS = 5 * 60_000;

function getValidatedDiscordWebhookUrl(): string | null {
  const raw = (process.env.DISCORD_WEBHOOK_URL || '').trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return null;
    if (!DISCORD_WEBHOOK_HOSTS.has(parsed.hostname.toLowerCase())) return null;
    if (!parsed.pathname.startsWith('/api/webhooks/')) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function sanitizeDiscordText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/@(everyone|here)/gi, '@\u200b$1')
    .trim()
    .slice(0, maxLen);
}

function sanitizeTmdbPosterUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return null;
    if (parsed.hostname.toLowerCase() !== 'image.tmdb.org') return null;
    if (!parsed.pathname.startsWith('/t/p/')) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function formatDiscordEpisodeRanges(episodes: number[]): string {
  const sorted = Array.from(new Set(episodes)).sort((a, b) => a - b);
  if (sorted.length === 0) return '';
  const parts: string[] = [];
  let start = sorted[0];
  let end = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === end + 1) {
      end = sorted[i];
    } else {
      parts.push(start === end ? `E${start}` : `E${start}–E${end}`);
      start = sorted[i];
      end = sorted[i];
    }
  }
  parts.push(start === end ? `E${start}` : `E${start}–E${end}`);
  return parts.join(', ');
}

app.get('/api/discord/status', (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({
    configured: Boolean(getValidatedDiscordWebhookUrl()),
  });
});

app.post('/api/discord/request', express.json({ limit: '16kb' }), async (req: Request, res: Response) => {
  const webhookUrl = getValidatedDiscordWebhookUrl();
  if (!webhookUrl) {
    res.status(503).json({
      ok: false,
      configured: false,
      error: "L'envoi automatique des demandes n'est pas encore configuré.",
    });
    return;
  }

  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const kind = body.kind === 'episodes' ? 'episodes' : body.kind === 'media' ? 'media' : null;
  const mediaType = body.type === 'movie' || body.type === 'tv' ? body.type : null;
  const tmdbId =
    typeof body.tmdbId === 'number' && Number.isInteger(body.tmdbId) && body.tmdbId > 0 && body.tmdbId <= 99_999_999
      ? body.tmdbId
      : null;
  const title = sanitizeDiscordText(body.title, 160);
  const year = sanitizeDiscordText(body.year, 10).replace(/[^\d]/g, '').slice(0, 4);
  const isAnime = Boolean(body.isAnime);
  const posterUrl = sanitizeTmdbPosterUrl(body.posterUrl);
  const releaseDateFr = sanitizeDiscordText(body.releaseDateFr, 32);
  const note = sanitizeDiscordText(body.note, 300);

  if (!kind || !mediaType || !tmdbId || !title) {
    res.status(400).json({ ok: false, configured: true, error: 'Données de demande invalides.' });
    return;
  }

  if (kind === 'episodes' && mediaType !== 'tv') {
    res.status(400).json({
      ok: false,
      configured: true,
      error: 'La demande d’épisodes manquants est réservée aux séries et animes.',
    });
    return;
  }

  let season: number | null = null;
  let episodes: number[] = [];
  if (kind === 'episodes') {
    if (
      typeof body.season !== 'number' ||
      !Number.isInteger(body.season) ||
      body.season < 1 ||
      body.season > 5000
    ) {
      res.status(400).json({ ok: false, configured: true, error: 'Saison invalide.' });
      return;
    }
    if (!Array.isArray(body.episodes)) {
      res.status(400).json({ ok: false, configured: true, error: 'Liste d’épisodes manquante.' });
      return;
    }
    episodes = Array.from(
      new Set(
        body.episodes.filter(
          (n): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 5000
        )
      )
    )
      .sort((a, b) => a - b)
      .slice(0, 50);
    if (episodes.length === 0) {
      res.status(400).json({
        ok: false,
        configured: true,
        error: 'Sélectionnez au moins un épisode manquant déjà sorti en France.',
      });
      return;
    }
    season = body.season;
  }

  const now = Date.now();
  const clientIp = (req.ip || req.socket.remoteAddress || 'unknown').slice(0, 64);
  const recent = (discordIpBuckets.get(clientIp) || []).filter((ts) => now - ts < DISCORD_RATE_WINDOW_MS);
  if (recent.length >= DISCORD_MAX_PER_WINDOW) {
    res.status(429).json({
      ok: false,
      configured: true,
      error: 'Trop de demandes envoyées rapidement. Patientez une minute.',
    });
    return;
  }

  const dupKey =
    kind === 'episodes'
      ? `ep:${tmdbId}:s${season}:${episodes.join(',')}`
      : `media:${mediaType}:${tmdbId}`;
  const lastDup = discordDupCache.get(dupKey);
  if (lastDup && now - lastDup < DISCORD_DUP_TTL_MS) {
    res.status(409).json({
      ok: false,
      configured: true,
      duplicate: true,
      error: 'Cette demande a déjà été envoyée récemment.',
    });
    return;
  }

  const typeLabel = mediaType === 'movie' ? 'Film' : isAnime ? 'Anime' : 'Série';
  const typePhrase = mediaType === 'movie' ? 'ce film' : isAnime ? 'cet anime' : 'cette série';
  const tmdbUrl = `https://www.themoviedb.org/${mediaType}/${tmdbId}`;

  const fields: Array<{ name: string; value: string; inline?: boolean }> = [
    { name: 'Type', value: typeLabel, inline: true },
  ];
  if (year) {
    fields.push({ name: 'Année', value: year, inline: true });
  }
  fields.push({ name: 'TMDB ID', value: String(tmdbId), inline: true });
  if (kind === 'episodes' && season !== null) {
    fields.push({ name: 'Saison', value: `Saison ${season}`, inline: true });
    fields.push({
      name: `Épisodes manquants (${episodes.length})`,
      value: formatDiscordEpisodeRanges(episodes),
      inline: true,
    });
  }
  if (releaseDateFr) {
    fields.push({ name: 'Sortie France', value: releaseDateFr, inline: true });
  }
  fields.push({ name: 'Fiche TMDB', value: `[Ouvrir sur TMDB](${tmdbUrl})`, inline: false });
  if (note) {
    fields.push({ name: 'Précision', value: note, inline: false });
  }

  const embed: Record<string, unknown> = {
    title:
      kind === 'episodes' && season !== null
        ? `Épisodes manquants : ${title} — Saison ${season}`
        : `Ajoute ${typePhrase} : ${title}`,
    url: tmdbUrl,
    description:
      kind === 'episodes' && season !== null
        ? `Demande d'ajout des épisodes **${formatDiscordEpisodeRanges(episodes)}** (sortie France passée) pour ${typePhrase} dans **GrinchTV**.`
        : `Aucune source disponible actuellement (date de sortie France passée). Merci d'ajouter ${typePhrase} dans **GrinchTV**.`,
    color: kind === 'episodes' ? 0xe3b341 : 0x65c429,
    fields,
    timestamp: new Date(now).toISOString(),
    footer: { text: 'GrinchTV · #demande-film-series-animes' },
  };
  if (posterUrl) {
    embed.image = { url: posterUrl };
  }

  const discordPayload = {
    username: 'GrinchTV Demandes',
    allowed_mentions: { parse: [] },
    embeds: [embed],
  };

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    let discordResp: globalThis.Response;
    try {
      discordResp = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(discordPayload),
        redirect: 'manual',
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    if (!discordResp.ok) {
      res.status(502).json({
        ok: false,
        configured: true,
        error: `L'envoi de la demande a été refusé (${discordResp.status}).`,
      });
      return;
    }

    recent.push(now);
    discordIpBuckets.set(clientIp, recent);
    if (discordDupCache.size >= 500) {
      const oldest = discordDupCache.keys().next().value;
      if (oldest) discordDupCache.delete(oldest);
    }
    discordDupCache.set(dupKey, now);

    res.status(200).json({ ok: true, configured: true });
  } catch {
    res.status(502).json({
      ok: false,
      configured: true,
      error: "Impossible d'envoyer la demande pour le moment.",
    });
  }
});

async function startServer() {
  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`GrinchTV server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start GrinchTV server:', err);
  process.exit(1);
});
