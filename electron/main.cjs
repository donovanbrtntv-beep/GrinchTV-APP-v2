const { app, BrowserWindow, shell } = require('electron');
const path = require('path');
const http = require('http');
const https = require('https');
const fs = require('fs');
const dns = require('dns').promises;
const net = require('net');
const zlib = require('zlib');

const TMDB_BASE = 'https://api.themoviedb.org/3';
const ALLOWED_TMDB_PATH = /^[a-z0-9/_-]+$/i;
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

function isPrivateIp(ip) {
  const n = ip.toLowerCase();
  if (n === '::1' || n === '::' || n.startsWith('fc') || n.startsWith('fd') || n.startsWith('fe80:')) return true;
  const m = n.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  const addr = m ? m[1] : n;
  if (net.isIPv4(addr)) {
    const [a, b] = addr.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a >= 224) return true;
  }
  return false;
}

async function assertSafeUrl(raw) {
  const u = new URL(raw);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('Protocole interdit');
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.local')) throw new Error('Hôte interdit');
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new Error('IP privée interdite');
    return u;
  }
  const addrs = await dns.lookup(host, { all: true });
  for (const r of addrs) {
    if (isPrivateIp(r.address)) throw new Error('IP privée interdite');
  }
  return u;
}

function loadEnvKey() {
  if (process.env.TMDB_API_KEY) return process.env.TMDB_API_KEY.trim();
  let userDataEnv = null;
  try {
    if (app && app.isReady()) {
      userDataEnv = path.join(app.getPath('userData'), '.env');
    }
  } catch {
    userDataEnv = null;
  }
  const candidates = [
    process.env.PORTABLE_EXECUTABLE_DIR && path.join(process.env.PORTABLE_EXECUTABLE_DIR, '.env'),
    path.join(path.dirname(process.execPath), '.env'),
    path.join(__dirname, '.env'),
    path.join(__dirname, '..', '.env'),
    path.join(process.cwd(), '.env'),
    userDataEnv,
  ].filter(Boolean);
  for (const envPath of candidates) {
    try {
      if (fs.existsSync(envPath)) {
        const match = fs.readFileSync(envPath, 'utf-8').match(/^TMDB_API_KEY\s*=\s*(.+)$/m);
        if (match) return match[1].trim().replace(/^["']|["']$/g, '');
      }
    } catch {
      // ignore unreadable candidate path
    }
  }
  return '654f94ee99774ed54360cbe7fedd8393';
}

const httpAgent = new http.Agent({ keepAlive: true, maxSockets: 24 });
const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 24 });

function proxyRequest(targetUrl, res, rewriteHls = false, decompressGzip = false, redirectsLeft = 5) {
  const isHttps = targetUrl.startsWith('https:');
  const client = isHttps ? https : http;
  const req = client.get(
    targetUrl,
    {
      agent: isHttps ? httpsAgent : httpAgent,
      headers: { 'User-Agent': 'GrinchTV/1.0 (Media Player)', Accept: '*/*' },
    },
    (upstream) => {
      if (upstream.statusCode >= 300 && upstream.statusCode < 400 && upstream.headers.location) {
        upstream.resume();
        if (redirectsLeft <= 0) {
          if (!res.headersSent) {
            res.writeHead(502);
            res.end('Trop de redirections');
          }
          return;
        }
        const nextUrl = new URL(upstream.headers.location, targetUrl).toString();
        assertSafeUrl(nextUrl)
          .then((u) => proxyRequest(u.toString(), res, rewriteHls, decompressGzip, redirectsLeft - 1))
          .catch(() => {
            if (!res.headersSent) {
              res.writeHead(403);
              res.end('Redirection interdite');
            }
          });
        return;
      }

      const status = upstream.statusCode || 200;
      const ct = upstream.headers['content-type'] || 'application/octet-stream';

      if (status >= 400) {
        upstream.resume();
        if (!res.headersSent) {
          const headers = { 'Content-Type': 'text/plain; charset=utf-8' };
          if (upstream.headers['retry-after']) {
            headers['Retry-After'] = upstream.headers['retry-after'];
          }
          res.writeHead(status, headers);
          res.end(`HTTP ${status}`);
        }
        return;
      }

      if (decompressGzip) {
        const chunks = [];
        let total = 0;
        const maxCompressed = 15 * 1024 * 1024;
        upstream.on('data', (chunk) => {
          total += chunk.length;
          if (total > maxCompressed) {
            upstream.destroy();
            if (!res.headersSent) {
              res.writeHead(413);
              res.end('Réponse trop volumineuse');
            }
            return;
          }
          chunks.push(chunk);
        });
        upstream.on('end', () => {
          const buf = Buffer.concat(chunks);
          const isGz = targetUrl.toLowerCase().endsWith('.gz') || (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b);
          if (isGz) {
            try {
              const out = zlib.gunzipSync(buf, { maxOutputLength: 40 * 1024 * 1024 });
              res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' });
              res.end(out);
            } catch (e) {
              res.writeHead(502, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: e.message }));
            }
            return;
          }
          res.writeHead(status, { 'Content-Type': ct });
          res.end(buf);
        });
        return;
      }

      if (rewriteHls && (targetUrl.toLowerCase().includes('.m3u8') || ct.toLowerCase().includes('mpegurl'))) {
        let body = '';
        upstream.setEncoding('utf-8');
        upstream.on('data', (c) => (body += c));
        upstream.on('end', () => {
          if (body.trimStart().startsWith('#EXTM3U')) {
            const rewritten = body
              .split(/\r?\n/)
              .map((line) => {
                const t = line.trim();
                if (!t) return line;
                if (t.startsWith('#')) {
                  return line.replace(/URI="([^"]+)"/g, (_m, uri) => {
                    try {
                      const abs = new URL(uri, targetUrl).toString();
                      return `URI="/api/iptv/stream?url=${encodeURIComponent(abs)}"`;
                    } catch {
                      return `URI="${uri}"`;
                    }
                  });
                }
                try {
                  const abs = new URL(t, targetUrl).toString();
                  return `/api/iptv/stream?url=${encodeURIComponent(abs)}`;
                } catch {
                  return line;
                }
              })
              .join('\n');
            res.writeHead(200, {
              'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
              'Cache-Control': 'no-store',
            });
            res.end(rewritten);
            return;
          }
          res.writeHead(status, { 'Content-Type': ct });
          res.end(body);
        });
        return;
      }

      res.writeHead(status, {
        'Content-Type': ct,
        'Cache-Control': 'public, max-age=60',
      });
      upstream.pipe(res);
    }
  );
  req.setTimeout(12000, () => {
    req.destroy(new Error('Délai réseau dépassé'));
  });
  req.on('error', (err) => {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
  });
}

const FRANCE_EPG_URL = 'https://xmltvfr.fr/xmltv/xmltv_fr.xml.gz';
const EPG_CACHE_TTL_MS = 2 * 60 * 60 * 1000;
let cachedEpg = null;
let epgInFlight = null;

const NAMED_HTML_ENTITIES = {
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

function decodeXmlEntities(str) {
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

function normExact(value) {
  return value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9+]/g, '');
}

function normFuzzy(value) {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\(\d+\)/g, '')
    .replace(/\b(fhd|uhd|4k|hd|sd|hevc|h265|vip|backup|raw|fr|france)\b/g, '')
    .replace(/plus/g, '+')
    .replace(/[^a-z0-9+]/g, '');
}

function parseXmltvTs(raw) {
  const m = raw.trim().match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})\s*([+-]\d{4}|Z)?$/);
  if (!m) return 0;
  const [, y, mo, d, h, mi, s, tz] = m;
  const offset = tz && tz !== 'Z' ? `${tz.slice(0, 3)}:${tz.slice(3, 5)}` : 'Z';
  const ts = Date.parse(`${y}-${mo}-${d}T${h}:${mi}:${s}${offset}`);
  return Number.isNaN(ts) ? 0 : ts;
}

function safeHttp(raw) {
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : '';
  } catch {
    return '';
  }
}

function buildFranceEpgGuide() {
  return new Promise((resolve, reject) => {
    const byChannelId = {};
    const channelNameToId = {};
    const iconByChannelId = {};
    const now = Date.now();
    const minCutoff = now - 2 * 3600 * 1000;
    const maxCutoff = now + 10 * 3600 * 1000;
    let buffer = '';

    const processBuffer = () => {
      let cursor = 0;

      while (cursor < buffer.length) {
        const nextCh = buffer.indexOf('<channel ', cursor);
        const nextPr = buffer.indexOf('<programme ', cursor);

        if (nextCh === -1 && nextPr === -1) {
          cursor = Math.max(cursor, buffer.length - 64);
          break;
        }

        const isChannel = nextCh !== -1 && (nextPr === -1 || nextCh < nextPr);
        const startIdx = isChannel ? nextCh : nextPr;
        const closeTag = isChannel ? '</channel>' : '</programme>';
        const endIdx = buffer.indexOf(closeTag, startIdx);
        if (endIdx === -1) {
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
              let dn;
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

    const req = https.get(FRANCE_EPG_URL, { headers: { 'User-Agent': 'GrinchTV-Desktop/1.0' } }, (upstream) => {
      if (upstream.statusCode !== 200) {
        reject(new Error(`XmlTV.fr HTTP ${upstream.statusCode}`));
        return;
      }
      const gunzip = zlib.createGunzip();
      gunzip.setEncoding('utf-8');
      gunzip.on('data', (chunk) => {
        buffer += chunk;
        if (buffer.length > 64 * 1024) processBuffer();
      });
      gunzip.on('end', () => {
        processBuffer();
        for (const key of Object.keys(byChannelId)) {
          byChannelId[key].sort((a, b) => a.start - b.start);
        }
        resolve({ updatedAt: Date.now(), byChannelId, channelNameToId, iconByChannelId });
      });
      gunzip.on('error', reject);
      upstream.pipe(gunzip);
    });
    req.on('error', reject);
  });
}

function getCachedFranceEpg() {
  if (cachedEpg && Date.now() - cachedEpg.updatedAt < EPG_CACHE_TTL_MS) {
    return Promise.resolve(cachedEpg);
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
  return epgInFlight;
}

function startEmbeddedBridge() {
  const distDir = path.join(__dirname, '..', 'dist');
  const tmdbKey = loadEnvKey();

  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');

      if (reqUrl.pathname.startsWith('/api/tmdb/')) {
        if (!tmdbKey) {
          res.writeHead(503, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Définissez TMDB_API_KEY dans .env ou vos variables Windows.' }));
          return;
        }
        const endpoint = reqUrl.pathname.replace('/api/tmdb/', '');
        if (!ALLOWED_TMDB_PATH.test(endpoint) || endpoint.includes('..')) {
          res.writeHead(400);
          res.end('Endpoint invalide');
          return;
        }
        const target = new URL(`${TMDB_BASE}/${endpoint}`);
        target.searchParams.set('api_key', tmdbKey);
        reqUrl.searchParams.forEach((v, k) => {
          if (k !== 'api_key') target.searchParams.set(k, v);
        });
        if (!target.searchParams.has('language')) target.searchParams.set('language', 'fr-FR');
        proxyRequest(target.toString(), res, false);
        return;
      }

      if (reqUrl.pathname === '/api/epg/guide') {
        try {
          const guide = await getCachedFranceEpg();
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify(guide));
        } catch (err) {
          res.writeHead(502, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: err.message }));
        }
        return;
      }

      if (reqUrl.pathname === '/api/iptv/fetch' || reqUrl.pathname === '/api/iptv/stream') {
        const raw = reqUrl.searchParams.get('url') || '';
        try {
          const safe = await assertSafeUrl(raw);
          proxyRequest(
            safe.toString(),
            res,
            reqUrl.pathname === '/api/iptv/stream',
            reqUrl.pathname === '/api/iptv/fetch'
          );
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: err.message }));
        }
        return;
      }

      if (reqUrl.pathname === '/api/heiwa/availability') {
        const mediaType = (reqUrl.searchParams.get('type') || '').trim();
        const mediaId = (reqUrl.searchParams.get('id') || '').trim();
        const baseRaw = (reqUrl.searchParams.get('base') || 'https://heiwastream.fr').trim();
        if ((mediaType !== 'movie' && mediaType !== 'tv') || !/^\d+$/.test(mediaId)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ available: false }));
          return;
        }
        try {
          const baseUrl = await assertSafeUrl(baseRaw);
          const apiUrl = `${baseUrl.origin}/api/v1/media/${mediaType}/${mediaId}`;
          const client = baseUrl.protocol === 'https:' ? https : http;
          const upReq = client.get(
            apiUrl,
            {
              headers: {
                Accept: 'application/json',
                'X-Requested-With': 'heiwa-web',
                'User-Agent':
                  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
              },
            },
            (upstream) => {
              let body = '';
              upstream.setEncoding('utf-8');
              upstream.on('data', (c) => {
                if (body.length < 512 * 1024) body += c;
              });
              upstream.on('end', () => {
                let available = false;
                if (upstream.statusCode === 200) {
                  try {
                    const parsed = JSON.parse(body);
                    available = Boolean(parsed && parsed.hasLinks === true);
                  } catch {
                    available = false;
                  }
                }
                res.writeHead(200, {
                  'Content-Type': 'application/json; charset=utf-8',
                  'Cache-Control': available ? 'public, max-age=300' : 'no-store',
                });
                res.end(JSON.stringify({ available }));
              });
            }
          );
          upReq.on('error', () => {
            if (!res.headersSent) {
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ available: false }));
            }
          });
        } catch {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ available: false }));
        }
        return;
      }

      if (reqUrl.pathname === '/api/blinkflux/player') {
        const baseRaw = reqUrl.searchParams.get('base') || 'https://blinkflux.lol/api/v1/index.php';
        const route = (reqUrl.searchParams.get('route') || '').trim();
        const apiKey = (reqUrl.searchParams.get('api_key') || '').trim();
        const season = (reqUrl.searchParams.get('season') || '').trim();
        const episode = (reqUrl.searchParams.get('episode') || '').trim();
        if (!/^(movies\/\d+\/player|series\/\d+\/player)$/i.test(route) || !apiKey) {
          res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Paramètres BlinkFlux invalides');
          return;
        }
        try {
          const baseUrl = await assertSafeUrl(baseRaw);
          const target = new URL(baseUrl.toString());
          target.searchParams.set('route', route);
          target.searchParams.set('api_key', apiKey);
          if (season) target.searchParams.set('season', season);
          if (episode) target.searchParams.set('episode', episode);
          const client = target.protocol === 'https:' ? https : http;
          const upReq = client.get(
            target.toString(),
            {
              headers: {
                'User-Agent':
                  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
                Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
                Referer: 'https://grinchtv.local/',
              },
            },
            (upstream) => {
              let body = '';
              upstream.setEncoding('utf-8');
              upstream.on('data', (c) => {
                if (body.length < 2 * 1024 * 1024) body += c;
              });
              upstream.on('end', () => {
                if ((upstream.statusCode || 500) >= 400 || body.trimStart().startsWith('{')) {
                  res.writeHead(502, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
                  res.end('<!doctype html><html lang="fr"><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#070907;color:#d7dfd6;font-family:system-ui,sans-serif;text-align:center;padding:24px"><p>BlinkFlux temporairement indisponible.</p></body></html>');
                  return;
                }
                const adHostRe = /pgo99|autorepairworcester|tawk\.to|tawk_api|googletagmanager|gtag\s*\(|datalayer|adsterra|popads|popcash|monetag|propellerads|hilltopads|galaksion|rollerads|richads|clickadu|exoclick|juicyads|trafficjunky|ero-advertising|revcontent|mgid|al5sm|acscdn|tsyndicate|magsrv|outbrain|taboola/i;
                let cleaned = body.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (blk, attrs, sc) => {
                  const srcMatch = attrs.match(/\bsrc\s*=\s*["']([^"']+)["']/i);
                  if (srcMatch) {
                    try {
                      const h = new URL(srcMatch[1], baseUrl.origin).hostname.toLowerCase();
                      const oh = baseUrl.hostname.toLowerCase();
                      if (
                        (h === 'cdn.vidstack.io' || h.endsWith('.cdn.vidstack.io') || h === 'cdn.jsdelivr.net' || h.endsWith('.cdn.jsdelivr.net') || h === oh || h.endsWith(`.${oh}`)) &&
                        !adHostRe.test(srcMatch[1])
                      ) {
                        return blk;
                      }
                    } catch {
                      return '';
                    }
                    return '';
                  }
                  const isPlayer = sc.includes('ENCRYPTED_PAYLOAD') || sc.includes('setupPlayer');
                  return isPlayer && !adHostRe.test(attrs) ? blk : '';
                });
                const proxyBaseExpr = JSON.stringify(`${baseUrl.origin}/api/v1/index.php`);
                cleaned = cleaned
                  .replace(/const\s+PLAYER_SMARTLINK\s*=\s*true\s*;/gi, 'const PLAYER_SMARTLINK = false;')
                  .replace(/const\s+SMARTLINK_URL\s*=\s*["'][^"']*["']\s*;/gi, 'const SMARTLINK_URL = "";')
                  .replace(/function\s+triggerSmartlink\s*\(\s*\)\s*\{/gi, 'function triggerSmartlink() { return;')
                  .replace(/function\s+openTaggedSmartlink\s*\([^)]*\)\s*\{/gi, 'function openTaggedSmartlink() { return; } function _disabledOpenTaggedSmartlink(raw) {')
                  .replace(/const\s+playerUrl\s*=\s*['"]\/api\/v1\/index\.php\?route=series\/['"]/gi, `const playerUrl = '/api/blinkflux/player?base=' + encodeURIComponent(${proxyBaseExpr}) + '&route=series/'`)
                  .replace(/(["'])\/api\/v1\//g, `$1${baseUrl.origin}/api/v1/`)
                  .replace(/https?:\/\/blinkflux\.lol\/go[^"']*/gi, '')
                  .replace(/<meta[^>]+name\s*=\s*["']referrer["'][^>]*>/gi, '');
                const allowedJson = JSON.stringify([baseUrl.hostname.toLowerCase(), 'cdn.vidstack.io', 'cdn.jsdelivr.net', 'fonts.googleapis.com', 'fonts.gstatic.com', 'image.tmdb.org']);
                const shield = `<meta name="referrer" content="no-referrer"><base href="${baseUrl.origin}/"><script>(function(){try{Object.defineProperty(window,'__BF_ADS_OFF',{value:1,writable:false,configurable:false});}catch(e){window.__BF_ADS_OFF=1;}try{window.open=function(){return null;};var N=function(){};N.permission='denied';N.requestPermission=function(){return Promise.resolve('denied');};Object.defineProperty(window,'Notification',{value:N,writable:false,configurable:false});}catch(e){}try{if(window.PushManager&&PushManager.prototype){PushManager.prototype.subscribe=function(){return Promise.reject(new Error('blocked'));};}}catch(e){}try{if(navigator.serviceWorker){navigator.serviceWorker.register=function(){return Promise.reject(new Error('blocked'));};}}catch(e){}var A=${allowedJson},R=/(?:pgo99|autorepairworcester|tawk\\.to|googletagmanager|blinkflux\\.lol\\/go|adsterra|popads|popcash|monetag|propellerads|hilltopads|galaksion|rollerads|richads|clickadu|exoclick|juicyads|trafficjunky|ero-advertising|revcontent|mgid|al5sm|acscdn|tsyndicate|magsrv)/i;function ok(u){if(!u)return true;try{var s=String(u);if(s.indexOf('data:')===0||s.indexOf('blob:')===0)return true;var h=new URL(s,document.baseURI||location.href).hostname.toLowerCase();return A.some(function(a){return h===a||h.endsWith('.'+a);});}catch(e){return false;}}function blk(n){if(!n||!n.tagName)return false;var t=n.tagName.toUpperCase();if(t==='SCRIPT'){var s=String(n.src||'');if(s&&!ok(s))return true;if(!s&&n.textContent&&R.test(n.textContent))return true;}if(t==='IFRAME'||t==='OBJECT'||t==='EMBED'){var i=String(n.src||'');if(!i||!ok(i))return true;}return false;}try{var oa=Node.prototype.appendChild;Node.prototype.appendChild=function(n){return blk(n)?n:oa.apply(this,arguments);};var oi=Node.prototype.insertBefore;Node.prototype.insertBefore=function(n){return blk(n)?n:oi.apply(this,arguments);};}catch(e){}setInterval(function(){try{var els=document.querySelectorAll('body > *');for(var i=0;i<els.length;i++){var e=els[i];if(!e||e.id==='player-wrap'||e.id==='video-container'||e.id==='ff-episodes-sidebar'||e.id==='ff-sidebar-backdrop'||e.tagName==='SCRIPT'||e.tagName==='STYLE'||e.tagName==='LINK')continue;if(e.querySelector&&e.querySelector('media-player,video'))continue;var cs=getComputedStyle(e);if(cs.position==='fixed'||cs.position==='sticky'||parseInt(cs.zIndex||'0',10)>=1000||e.tagName==='IFRAME'||e.tagName==='INS')e.remove();}}catch(e){}},500);})();</script>`;
                cleaned = /<head[^>]*>/i.test(cleaned) ? cleaned.replace(/<head[^>]*>/i, (m) => `${m}${shield}`) : `${shield}${cleaned}`;
                res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
                res.end(cleaned);
              });
            }
          );
          upReq.on('error', () => {
            if (!res.headersSent) {
              res.writeHead(502, { 'Content-Type': 'text/html; charset=utf-8' });
              res.end('<p>Impossible de charger BlinkFlux</p>');
            }
          });
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end(err.message);
        }
        return;
      }

      if (reqUrl.pathname === '/api/moviez/player') {
        const mediaType = (reqUrl.searchParams.get('type') || 'movie').trim();
        const mediaId = (reqUrl.searchParams.get('id') || '').trim();
        const season = /^\d+$/.test((reqUrl.searchParams.get('season') || '').trim()) ? reqUrl.searchParams.get('season').trim() : '1';
        const episode = /^\d+$/.test((reqUrl.searchParams.get('episode') || '').trim()) ? reqUrl.searchParams.get('episode').trim() : '1';
        if ((mediaType !== 'movie' && mediaType !== 'tv') || !/^\d+$/.test(mediaId)) {
          res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Paramètres Moviez invalides');
          return;
        }
        const upstreamUrl =
          mediaType === 'movie'
            ? `https://api.moviez.ac/${mediaId}?lang=vf&color=22c55e&hide=speed,settings`
            : `https://api.moviez.ac/serie/${mediaId}/${season}/${episode}?next=1&lang=vf&color=22c55e&hide=speed,settings`;
        const upReq = https.get(
          upstreamUrl,
          {
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
              Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
              Referer: 'https://api.moviez.ac/',
            },
          },
          (upstream) => {
            let body = '';
            upstream.setEncoding('utf-8');
            upstream.on('data', (c) => {
              if (body.length < 2 * 1024 * 1024) body += c;
            });
            upstream.on('end', () => {
              if ((upstream.statusCode || 500) >= 400 || !body.includes('window.P2')) {
                res.writeHead(upstream.statusCode === 404 ? 404 : 502, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
                res.end('<!doctype html><html lang="fr"><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#070907;color:#d7dfd6;font-family:system-ui,sans-serif;text-align:center;padding:24px"><p>Titre indisponible sur Moviez.</p></body></html>');
                return;
              }
              const adHostRe = /fozekikikiminu|essencereferencetummy|uqload\.vc\/js|plausible|pgo99|autorepairworcester|tawk\.to|googletagmanager|adsterra|popads|popcash|monetag|propellerads|hilltopads|galaksion|rollerads|richads|clickadu|exoclick|juicyads|trafficjunky|ero-advertising|revcontent|mgid|al5sm|acscdn|tsyndicate|magsrv|outbrain|taboola/i;
              let cleaned = body.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (blk, attrs, sc) => {
                const sm = attrs.match(/\bsrc\s*=\s*["']([^"']+)["']/i);
                if (sm) {
                  return (sm[1].startsWith('/anime/static/') || sm[1].startsWith('/player2/static/')) && !adHostRe.test(sm[1]) ? blk : '';
                }
                return sc.includes('window.P2') && !sc.includes('plausible') ? blk : '';
              });
              cleaned = cleaned
                .replace(/data-next\s*=\s*["']\/serie\/(\d+)\/(\d+)\/(\d+)[^"']*["']/gi, (_m, id, s, e) => `data-next="/api/moviez/player?type=tv&id=${id}&season=${s}&episode=${e}"`)
                .replace(/<meta[^>]+name\s*=\s*["']referrer["'][^>]*>/gi, '');
              const shield = `<meta name="referrer" content="no-referrer"><base href="https://api.moviez.ac/"><script>(function(){try{window.open=function(){return null;};var N=function(){};N.permission='denied';N.requestPermission=function(){return Promise.resolve('denied');};Object.defineProperty(window,'Notification',{value:N,writable:false,configurable:false});}catch(e){}try{if(window.PushManager&&PushManager.prototype){PushManager.prototype.subscribe=function(){return Promise.reject(new Error('blocked'));};}}catch(e){}try{if(navigator.serviceWorker){navigator.serviceWorker.register=function(){return Promise.reject(new Error('blocked'));};}}catch(e){}var A=['api.moviez.ac','moviez.ac','cdn.jsdelivr.net','www.gstatic.com','image.tmdb.org'];try{if(location.hostname)A.push(location.hostname.toLowerCase());}catch(e){}var R=/(?:fozekikikiminu|essencereferencetummy|uqload\\.vc\\/js|plausible|pgo99|monetag|acscdn|popads|adsterra)/i;function ok(u){if(!u)return true;try{var s=String(u);if(s.indexOf('data:')===0||s.indexOf('blob:')===0)return true;var h=new URL(s,document.baseURI||location.href).hostname.toLowerCase();return A.some(function(a){return h===a||h.endsWith('.'+a);});}catch(e){return false;}}function blk(n){if(!n||!n.tagName)return false;var t=n.tagName.toUpperCase();if(t==='SCRIPT'){var s=String(n.src||'');if(s&&(!ok(s)||R.test(s)))return true;if(!s&&n.textContent&&R.test(n.textContent))return true;}if(t==='IFRAME'||t==='OBJECT'||t==='EMBED'){var i=String(n.src||'');if(!i||!ok(i))return true;}return false;}try{var oa=Node.prototype.appendChild;Node.prototype.appendChild=function(n){return blk(n)?n:oa.apply(this,arguments);};var oi=Node.prototype.insertBefore;Node.prototype.insertBefore=function(n){return blk(n)?n:oi.apply(this,arguments);};}catch(e){}try{var of=window.fetch;if(of){window.fetch=function(input,init){var u=typeof input==='string'?input:(input&&input.url?input.url:'');if(u&&/(?:^|api\\.moviez\\.ac)\\/api\\/v2\\/stream/i.test(u)){return of.call(window,location.origin+'/api/moviez/stream',init);}return of.apply(window,arguments);};}}catch(e){}setInterval(function(){try{var els=document.querySelectorAll('body > *');for(var i=0;i<els.length;i++){var e=els[i];if(!e||e.id==='p2'||(e.classList&&e.classList.contains('p2'))||e.tagName==='SCRIPT'||e.tagName==='STYLE'||e.tagName==='LINK')continue;if(e.querySelector&&e.querySelector('video,#p2'))continue;var cs=getComputedStyle(e);if(cs.position==='fixed'||cs.position==='sticky'||parseInt(cs.zIndex||'0',10)>=1000||e.tagName==='IFRAME'||e.tagName==='INS')e.remove();}}catch(e){}},500);})();</script>`;
              cleaned = /<head[^>]*>/i.test(cleaned) ? cleaned.replace(/<head[^>]*>/i, (m) => `${m}${shield}`) : `${shield}${cleaned}`;
              res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
              res.end(cleaned);
            });
          }
        );
        upReq.on('error', () => {
          if (!res.headersSent) {
            res.writeHead(502, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end('<p>Impossible de charger Moviez</p>');
          }
        });
        return;
      }

      if ((reqUrl.pathname === '/api/moviez/stream' || reqUrl.pathname === '/api/v2/stream') && req.method === 'POST') {
        let rawBody = '';
        req.setEncoding('utf-8');
        req.on('data', (c) => {
          if (rawBody.length < 32 * 1024) rawBody += c;
        });
        req.on('end', () => {
          let token = '';
          try {
            const parsed = JSON.parse(rawBody || '{}');
            token = typeof parsed.t === 'string' ? parsed.t.trim() : '';
          } catch {
            token = '';
          }
          if (!token || token.length > 1024) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Jeton Moviez invalide' }));
            return;
          }
          const payload = JSON.stringify({ t: token });
          const upReq = https.request(
            'https://api.moviez.ac/api/v2/stream',
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(payload),
                Accept: 'application/json',
                Origin: 'https://api.moviez.ac',
                Referer: 'https://api.moviez.ac/',
                'User-Agent':
                  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
              },
            },
            (upstream) => {
              let respBody = '';
              upstream.setEncoding('utf-8');
              upstream.on('data', (c) => {
                if (respBody.length < 512 * 1024) respBody += c;
              });
              upstream.on('end', () => {
                res.writeHead(upstream.statusCode || 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
                res.end(respBody);
              });
            }
          );
          upReq.on('error', () => {
            if (!res.headersSent) {
              res.writeHead(502, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: 'Erreur relais Moviez' }));
            }
          });
          upReq.write(payload);
          upReq.end();
        });
        return;
      }

      if (reqUrl.pathname === '/api/vidy/proxy') {
        const rawTarget = (reqUrl.searchParams.get('url') || '').trim();
        const vidyAdHostRe = /(?:vidy\.js|adpfton|pgo99|autorepairworcester|tawk\.to|googletagmanager|fozekikikiminu|essencereferencetummy|adsterra|popads|popcash|monetag|propellerads|hilltopads|galaksion|rollerads|richads|clickadu|exoclick|juicyads|trafficjunky|ero-advertising|revcontent|mgid|al5sm|acscdn|tsyndicate|magsrv|outbrain|taboola)/i;
        if (!rawTarget || vidyAdHostRe.test(rawTarget)) {
          res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('URL Vidy invalide');
          return;
        }
        assertSafeUrl(rawTarget)
          .then((safeTarget) => {
            const fetchVidy = (targetStr, redirectsLeft = 5) => {
              const client = targetStr.startsWith('https:') ? https : http;
              const hdrs = {
                'User-Agent':
                  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
                Accept: typeof req.headers.accept === 'string' ? req.headers.accept : '*/*',
                Origin: 'https://www.vidy.st',
                Referer: 'https://www.vidy.st/',
              };
              if (typeof req.headers.range === 'string') hdrs.Range = req.headers.range;
              const upReq = client.get(targetStr, { headers: hdrs }, (upstream) => {
                if (upstream.statusCode >= 300 && upstream.statusCode < 400 && upstream.headers.location) {
                  upstream.resume();
                  if (redirectsLeft <= 0) {
                    if (!res.headersSent) {
                      res.writeHead(502);
                      res.end('Trop de redirections');
                    }
                    return;
                  }
                  const nextUrl = new URL(upstream.headers.location, targetStr).toString();
                  assertSafeUrl(nextUrl)
                    .then((u) => fetchVidy(u.toString(), redirectsLeft - 1))
                    .catch(() => {
                      if (!res.headersSent) {
                        res.writeHead(403);
                        res.end('Redirection interdite');
                      }
                    });
                  return;
                }
                const status = upstream.statusCode || 200;
                const ct = upstream.headers['content-type'] || 'application/octet-stream';
                const ctLower = ct.toLowerCase();
                const isM3u8 =
                  /\.m3u8(\?|$)/i.test(targetStr) ||
                  ctLower.includes('mpegurl') ||
                  ctLower.includes('x-mpegurl');
                if (status >= 200 && status < 300 && isM3u8) {
                  let body = '';
                  upstream.setEncoding('utf-8');
                  upstream.on('data', (c) => {
                    if (body.length < 15 * 1024 * 1024) body += c;
                  });
                  upstream.on('end', () => {
                    if (body.trimStart().startsWith('#EXTM3U')) {
                      const rewritten = body
                        .split(/\r?\n/)
                        .map((line) => {
                          const t = line.trim();
                          if (!t) return line;
                          if (t.startsWith('#')) {
                            return line.replace(/URI="([^"]+)"/g, (_m, uri) => {
                              try {
                                const abs = new URL(uri, targetStr).toString();
                                return `URI="/api/vidy/proxy?url=${encodeURIComponent(abs)}"`;
                              } catch {
                                return `URI="${uri}"`;
                              }
                            });
                          }
                          try {
                            const abs = new URL(t, targetStr).toString();
                            return `/api/vidy/proxy?url=${encodeURIComponent(abs)}`;
                          } catch {
                            return line;
                          }
                        })
                        .join('\n');
                      res.writeHead(200, {
                        'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
                        'Cache-Control': 'no-store',
                      });
                      res.end(rewritten);
                      return;
                    }
                    res.writeHead(200, { 'Content-Type': ct, 'Cache-Control': 'no-store' });
                    res.end(body);
                  });
                  return;
                }
                const outHeaders = {
                  'Content-Type': ct,
                  'Cache-Control': targetStr.includes('api.wecollege.net') ? 'no-store' : 'public, max-age=300',
                };
                if (upstream.headers['content-range']) outHeaders['Content-Range'] = upstream.headers['content-range'];
                if (upstream.headers['accept-ranges']) outHeaders['Accept-Ranges'] = upstream.headers['accept-ranges'];
                if (upstream.headers['content-length']) outHeaders['Content-Length'] = upstream.headers['content-length'];
                res.writeHead(status, outHeaders);
                upstream.pipe(res);
              });
              upReq.on('error', () => {
                if (!res.headersSent) {
                  res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
                  res.end('Vidy proxy error');
                }
              });
            };
            fetchVidy(safeTarget.toString());
          })
          .catch(() => {
            if (!res.headersSent) {
              res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
              res.end('URL Vidy invalide');
            }
          });
        return;
      }

      if (reqUrl.pathname === '/api/vidy/app-script') {
        const src = (reqUrl.searchParams.get('src') || '').trim();
        if (!/^\/_next\/static\/chunks\/pages\/_app-[a-z0-9._-]+\.js$/i.test(src)) {
          res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Invalid script path');
          return;
        }
        const upReq = https.get(
          `https://www.vidy.st${src}`,
          {
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
              Referer: 'https://www.vidy.st/',
            },
          },
          (upstream) => {
            let js = '';
            upstream.setEncoding('utf-8');
            upstream.on('data', (c) => {
              if (js.length < 2 * 1024 * 1024) js += c;
            });
            upstream.on('end', () => {
              const cleaned = js
                .replace(/\[\{id:"adpfton",src:"\/scripts\/vidy\.js"\}\]/g, '[]')
                .replace(/\/scripts\/vidy\.js/g, '')
                .replace(/window\.self!==window\.top/g, 'false')
                .replace(/window\.frameElement/g, 'null')
                .replace(/\.hasAttribute\(["']sandbox["']\)/g, '&&false')
                .replace(/document\.domain\s*=\s*document\.domain/g, 'void 0')
                .replace(/!window\.navigator\.plugins\.namedItem\(["']Chrome PDF Viewer["']\)/g, 'true');
              res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
              res.end(cleaned);
            });
          }
        );
        upReq.on('error', () => {
          if (!res.headersSent) {
            res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Failed to load Vidy script');
          }
        });
        return;
      }

      if (reqUrl.pathname === '/api/vidy/player') {
        const mediaType = (reqUrl.searchParams.get('type') || 'movie').trim();
        const mediaId = (reqUrl.searchParams.get('id') || '').trim();
        const season = /^\d+$/.test((reqUrl.searchParams.get('season') || '').trim()) ? reqUrl.searchParams.get('season').trim() : '1';
        const episode = /^\d+$/.test((reqUrl.searchParams.get('episode') || '').trim()) ? reqUrl.searchParams.get('episode').trim() : '1';
        if ((mediaType !== 'movie' && mediaType !== 'tv') || !/^\d+$/.test(mediaId)) {
          res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Paramètres Vidy invalides');
          return;
        }
        const virtualPath =
          mediaType === 'movie'
            ? `/fr/movie/${mediaId}?color=22C55E`
            : `/fr/tv/${mediaId}/${season}/${episode}?color=22C55E&autoplayNextEpisode=true`;
        const upReq = https.get(
          `https://www.vidy.st${virtualPath}`,
          {
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
              Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
              Referer: 'https://www.vidy.st/',
            },
          },
          (upstream) => {
            let body = '';
            upstream.setEncoding('utf-8');
            upstream.on('data', (c) => {
              if (body.length < 2 * 1024 * 1024) body += c;
            });
            upstream.on('end', () => {
              if ((upstream.statusCode || 500) >= 400 || !body.includes('__NEXT_DATA__')) {
                res.writeHead(502, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
                res.end('<!doctype html><html lang="fr"><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#070907;color:#d7dfd6;font-family:system-ui,sans-serif;text-align:center;padding:24px"><p>Vidy temporairement indisponible.</p></body></html>');
                return;
              }
              let cleaned = body.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (blk, attrs) => {
                if (/id=["']__NEXT_DATA__["']/i.test(attrs)) return blk;
                const sm = attrs.match(/\bsrc\s*=\s*["']([^"']+)["']/i);
                if (sm) {
                  const s = sm[1];
                  if (/^\/_next\/static\/chunks\/pages\/_app-[a-z0-9._-]+\.js$/i.test(s)) {
                    return blk.replace(s, `/api/vidy/app-script?src=${encodeURIComponent(s)}`);
                  }
                  return s.startsWith('/_next/') ? blk : '';
                }
                return '';
              });
              const vPathJson = JSON.stringify(virtualPath);
              const shield = `<base href="https://www.vidy.st/"><script>(function(){try{var or=History.prototype.replaceState,op=History.prototype.pushState;function nu(u){if(typeof u!=='string'||!u)return u;try{if(u.indexOf('http://')===0||u.indexOf('https://')===0){var pu=new URL(u);return pu.origin===location.origin?u:(location.origin+pu.pathname+pu.search+pu.hash);}return new URL(u,location.origin+'/').href;}catch(e){return u;}}History.prototype.replaceState=function(s,t,u){return or.call(this,s,t,nu(u));};History.prototype.pushState=function(s,t,u){return op.call(this,s,t,nu(u));};history.replaceState(null,'',${vPathJson});}catch(e){}try{Object.defineProperty(window,'frameElement',{get:function(){return null;},configurable:true});}catch(e){}try{window.open=function(){return null;};var N=function(){};N.permission='denied';N.requestPermission=function(){return Promise.resolve('denied');};Object.defineProperty(window,'Notification',{value:N,writable:false,configurable:false});}catch(e){}try{if(window.PushManager&&PushManager.prototype){PushManager.prototype.subscribe=function(){return Promise.reject(new Error('blocked'));};}}catch(e){}try{if(navigator.serviceWorker){navigator.serviceWorker.register=function(){return Promise.reject(new Error('blocked'));};}}catch(e){}var A=['www.vidy.st','vidy.st','db.wecollege.net','api.wecollege.net','subtitles.vidy.st','dl.opensubtitles.org','cdn.jsdelivr.net','cdn.vidstack.io','fonts.googleapis.com','fonts.gstatic.com','image.tmdb.org','www.gstatic.com'];try{if(location.hostname)A.push(location.hostname.toLowerCase());}catch(e){}var D=['db.wecollege.net','image.tmdb.org','fonts.googleapis.com','fonts.gstatic.com'];var R=/(?:\\/scripts\\/vidy\\.js|adpfton|pgo99|monetag|acscdn|popads|adsterra|fozekikikiminu|essencereferencetummy)/i;function md(h,l){for(var i=0;i<l.length;i++){if(h===l[i]||h.endsWith('.'+l[i]))return true;}return false;}function ok(u){if(!u)return true;try{var s=String(u);if(s.indexOf('data:')===0||s.indexOf('blob:')===0)return true;var h=new URL(s,document.baseURI||location.href).hostname.toLowerCase();return md(h,A);}catch(e){return false;}}function px(raw){if(!raw)return raw;try{var s=String(raw);if(s.indexOf('data:')===0||s.indexOf('blob:')===0||s.indexOf('/api/vidy/')===0)return s;var u=new URL(s,'https://www.vidy.st/');if(u.origin===location.origin&&u.pathname.indexOf('/api/vidy/')===0)return s;if(u.origin===location.origin&&u.pathname.indexOf('/_next/')!==0)u=new URL(u.pathname+u.search+u.hash,'https://www.vidy.st/');var h=u.hostname.toLowerCase();if(R.test(u.href))return null;if(md(h,D))return u.href;if(u.protocol==='http:'||u.protocol==='https:')return '/api/vidy/proxy?url='+encodeURIComponent(u.href);return s;}catch(e){return raw;}}try{var of=window.fetch;if(of){window.fetch=function(input,init){try{var ru=typeof input==='string'?input:(input instanceof URL?input.href:(input&&input.url?input.url:''));var nu2=px(ru);if(nu2===null)return Promise.reject(new Error('blocked'));if(nu2&&nu2!==ru){if(typeof input==='string'||input instanceof URL)return of.call(this,nu2,init);return of.call(this,new Request(nu2,input),init);}}catch(e){}return of.apply(this,arguments);};}}catch(e){}try{var ox=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(m,u){try{var nu2=px(u);if(nu2===null){var ab=[].slice.call(arguments);ab[1]='data:text/plain,';return ox.apply(this,ab);}if(nu2&&nu2!==u){var a=[].slice.call(arguments);a[1]=nu2;return ox.apply(this,a);}}catch(e){}return ox.apply(this,arguments);};}catch(e){}try{var mdsc=Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'src');if(mdsc&&mdsc.set){Object.defineProperty(HTMLMediaElement.prototype,'src',{get:mdsc.get,set:function(v){var s=String(v||'');if(/^https?:\\/\\//i.test(s)){var p=px(s);if(p===null)return;if(p)v=p;}mdsc.set.call(this,v);},configurable:true,enumerable:true});}}catch(e){}function blk(n){if(!n||!n.tagName)return false;if(n.id==='adpfton')return true;var t=n.tagName.toUpperCase();if(t==='SCRIPT'){var s=String(n.src||'');if(s&&(!ok(s)||R.test(s)))return true;if(!s&&n.textContent&&R.test(n.textContent))return true;}if(t==='IFRAME'||t==='OBJECT'||t==='EMBED'){var i=String(n.src||n.data||'');if(t==='OBJECT'&&i.indexOf('data:application/pdf')===0){try{n.onerror=null;n.onload=null;}catch(e){}return true;}if(!i||!ok(i))return true;}return false;}try{var oa=Node.prototype.appendChild;Node.prototype.appendChild=function(n){return blk(n)?n:oa.apply(this,arguments);};var oi=Node.prototype.insertBefore;Node.prototype.insertBefore=function(n){return blk(n)?n:oi.apply(this,arguments);};}catch(e){}setInterval(function(){try{var a=document.getElementById('adpfton');if(a)a.remove();var els=document.querySelectorAll('body > *');for(var i=0;i<els.length;i++){var e=els[i];if(!e||e.id==='__next'||e.id==='__NEXT_DATA__'||e.tagName==='SCRIPT'||e.tagName==='STYLE'||e.tagName==='LINK')continue;if(e.querySelector&&e.querySelector('#__next,video'))continue;var cs=getComputedStyle(e);if(cs.position==='fixed'||cs.position==='sticky'||parseInt(cs.zIndex||'0',10)>=1000||e.tagName==='IFRAME'||e.tagName==='INS')e.remove();}}catch(e){}},500);})();</script>`;
              cleaned = /<head[^>]*>/i.test(cleaned) ? cleaned.replace(/<head[^>]*>/i, (m) => `${m}${shield}`) : `${shield}${cleaned}`;
              res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
              res.end(cleaned);
            });
          }
        );
        upReq.on('error', () => {
          if (!res.headersSent) {
            res.writeHead(502, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end('<p>Impossible de charger Vidy</p>');
          }
        });
        return;
      }

      const safeRel = path.normalize(reqUrl.pathname).replace(/^(\.\.(\/|\\|$))+/, '');
      let filePath = path.join(distDir, safeRel === '/' ? 'index.html' : safeRel);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(distDir, 'index.html');
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

let bridgeServer = null;

async function createWindow() {
  const { server, port } = await startEmbeddedBridge();
  bridgeServer = server;

  const appIcon = path.join(
    __dirname,
    process.platform === 'win32' ? 'icon.ico' : 'icon.png'
  );

  const win = new BrowserWindow({
    width: 1380,
    height: 860,
    minWidth: 960,
    minHeight: 620,
    show: false,
    title: 'GrinchTV',
    icon: appIcon,
    backgroundColor: '#070907',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  });

  if (process.platform === 'win32') {
    win.setIcon(appIcon);
  }

  win.once('ready-to-show', () => {
    win.maximize();
    win.show();
  });

  win.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') {
      event.preventDefault();
      win.setFullScreen(!win.isFullScreen());
    }
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' && parsed.hostname === 'heiwastream.fr') {
        const playerWin = new BrowserWindow({
          width: 1280,
          height: 760,
          minWidth: 800,
          minHeight: 500,
          show: false,
          parent: win,
          title: 'GrinchTV — Lecteur',
          icon: appIcon,
          backgroundColor: '#070907',
          autoHideMenuBar: true,
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            webSecurity: true,
          },
        });
        playerWin.once('ready-to-show', () => {
          playerWin.maximize();
          playerWin.show();
        });
        playerWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        playerWin.loadURL(url);
        return { action: 'deny' };
      }
    } catch {
      // ignore invalid URLs
    }
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    try {
      const parsed = new URL(url);
      if (parsed.hostname !== '127.0.0.1') {
        event.preventDefault();
      }
    } catch {
      event.preventDefault();
    }
  });

  win.loadURL(`http://127.0.0.1:${port}`);
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (bridgeServer) bridgeServer.close();
  if (process.platform !== 'darwin') app.quit();
});
