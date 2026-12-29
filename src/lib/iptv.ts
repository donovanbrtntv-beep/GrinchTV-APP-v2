import type { EpgNowNext, EpgProgram, IptvChannel, IptvStreamSource } from '../types';
import {
  getBouyguesGroupInfo,
  getStreamQualityRank,
  sortChannelsBouyguesOrder,
} from './bouygues';
import { isSafeHttpUrl } from './tmdb';

export const DEFAULT_M3U_URL = '/assets/aistudio/france_c1339bf0.m3u';
export const DEFAULT_IPTV_ORG_URL = 'https://iptv-org.github.io/iptv/countries/fr.m3u';
export const DEFAULT_IPTV_ORG_STREAMS_FR_URL =
  'https://raw.githubusercontent.com/iptv-org/iptv/master/streams/fr.m3u';
export const DEFAULT_CHAINES_TV_FRANCE_URL = '/assets/aistudio/chaines-tv-france_aa33765c.m3u';
export const DEFAULT_CHAINES_TV_MONDE_FR_URL = '/assets/aistudio/chaines-tv-monde-fr.m3u';
export const DEFAULT_M3U_LABEL = 'Playlist France intégrée';
export const DEFAULT_EPG_URL = 'https://xmltvfr.fr/xmltv/xmltv_fr.xml.gz';

function extractAttribute(line: string, name: string): string {
  const regex = new RegExp(`${name}="([^"]*)"`, 'i');
  const match = line.match(regex);
  return match ? match[1].trim() : '';
}

function cleanDisplayName(raw: string): string {
  return raw.replace(/\s*\(\d+\)\s*$/g, '').trim() || raw.trim();
}

function resolveLogoUrl(rawLogo: string, streamUrl: string): string {
  const trimmed = rawLogo.trim();
  if (!trimmed) return '';
  if (isSafeHttpUrl(trimmed)) return trimmed;
  if (trimmed.startsWith('/')) {
    try {
      const resolved = new URL(trimmed, streamUrl).toString();
      return isSafeHttpUrl(resolved) ? resolved : '';
    } catch {
      return '';
    }
  }
  return '';
}

function inferFrenchCategory(name: string, existingGroup: string): string {
  const rawGroup = existingGroup
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  const lower = name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  // 1. Cinéma & Séries (checked BEFORE Sport so "A LA CARTE", "BOX OFFICE", "CANAL+ CINEMA/ACTION/PREMIERE" never fall into Sport)
  if (
    /\b(a la carte|box office|boxoffice|canal\s*play|canalplay|francebox|altice studio|super ecran|ocs|tcm|paramount|13\s*eme rue|13eme rue|action\b|polar\b|frisson|frission|isson|emotion|classicc?|grand ecran|syfy|serie\s*club|novelas|comedie|comedy central|starz|filmrise|rakuten|zylo|nollywood|instant saga|village francais|euro channel|eurochannel|bbc drama|disney cinema|disney cinemagic|tf\s*1 series|tf1 series|canal\s*(?:\+|plus)?\s*(?:series|cinema|cinemas|cnema|c nema|box office|grand ecran|action|emotion|family|elles|premiere)|ca:\s*prise)\b/.test(
      lower
    ) ||
    /(^|[\s_-])(cine\+|cina\+|cine\b|polar\+|comedie\+)/.test(lower) ||
    (/\bwarner\b/.test(lower) && !/\bwarner\s*tv\s*next\b/.test(lower)) ||
    (/\b(film|films)\b/.test(lower) && !/\bfashion\b/.test(lower))
  ) {
    return 'Cinéma & Séries';
  }

  // 2. Régionales & Locales (checked before Info so regional BFM channels stay grouped nicely)
  if (
    /\b(bfm\s+(lille|lyon|paris|grand littoral|dici|cote d azur|marseille)|france 3\s+(?!hd\b|fhd\b|uhd\b|4k\b|sd\b|noa\b)(alpes|alsace|aquitaine|auvergne|basse|bourgogne|bretagne|centre|champagne|corse|franche|haute|languedoc|limousin|lorraine|midi|nord|paris|pays|picardie|poitou|provence|rhone)|alpe d huez|brionnais|cannes lerins|canal alpha|matele|notele|tahiti nui|tebesud|telegrenoble|tl7|tv7 colmar|tv78|tv8 mont blanc|tvr\b|viatelepaese|telepaese|vosges tv|weo tv|tv breizh|france 3 noa|tv monaco|p2m tv|puissance tv|bip tv|union tv)\b/.test(
      lower
    )
  ) {
    return 'Régionales';
  }

  // 3. Sport (unifies Sport, France Sport, DAZN, Ligue 1+, Canal+ Live/Foot/Sport/PL/Top 14, Amazon Prime Live events)
  if (
    /\b(bein|rmc sport|eurosport|dazn|multisports?|golf|tennis|rugby|l\s*equipe|lequipe|equipe|infosport|sport|f1|moto\s*gp|motogp|motosport|nba|ufc|foot|automoto|auto moto|ab moteurs|ol tv|ol play|psg|equidia|skweek|eleven\s*sports?|pro leagues?|rds ca|nautical|kombat|ligue\s*1?\s*\+?|ligue1\+|ligue\s+\d+|amazon prime|top 14|premier league|canal\s*(?:\+|plus)?\s*(sport|foot|formula|premier league|pl\b|rugby|motogp|moto gp|live|360|top 14|ligue 1))\b/.test(
      lower
    ) ||
    rawGroup === 'france sport' ||
    rawGroup === 'sport'
  ) {
    return 'Sport';
  }

  // 4. Jeunesse & Animés
  if (
    /\b(gulli|nickelodeon|nick jr|nick junior|cartoon|cartoonito|disney|piwi|tiji|canal j|canal junior|canal\+\s*kids|teletoon|boomerang|boing|mangas|j-one|j one|game one|toonami|toons|kids|junior|baby tv|okoo|tv pitchoun|bob leponge|beyblade|gong|wasabi|adn tv|warner\s*tv\s*next|es1|mgg tv)\b/.test(
      lower
    )
  ) {
    return 'Jeunesse';
  }

  // 5. Divertissement & Art de vivre (checked before Info so "FASHION TV PARIS FASHION NEWS" stays here)
  if (
    /\b(fashion tv|elle girl|maison\s*(&|et)\s*travaux|my cuisine|myzen|top sante|luxe tv|mens up|lucky jack|kto|juste pour rire|motus tv|e entertainment|bet\b|mdl\b|ebs|wildside|canal\s*(?:\+|plus)?\s*decale|tvm\s*3)\b/.test(
      lower
    ) ||
    /(^|[\s])e!($|[\s])/.test(lower)
  ) {
    return 'Divertissement';
  }

  // 6. Info & Économie
  if (
    /\b(bfm|cnews|c-news|c news|lci|franceinfo|france info|france 24|euronews|bloomberg|cnn|cnbc|i24|lcp|public senat|rt france|cgtn|lcn|ln 24|monaco info|le figaro|tech\s*(&|et)\s*co|la chaine meteo|africa 24|francophonie 24|24 af|info)\b/.test(
      lower
    )
  ) {
    return 'Info';
  }

  // 7. Documentaire & Découverte
  if (
    /\b(nat geo|national geo|national geographic|discovery|planete|planet hd|rmc decouverte|histoire|ushuaia|animaux|science\s*(&|et)?\s*vie|trek|ab explore|ab xplore|chasse|peche|crime district|nouveaux detectives|investigation|seasons?|museum|nature time|voyage|travelxp|canal\+\s*docs|imearth|tlc|the learning channel|top gear|doc)\b/.test(
      lower
    )
  ) {
    return 'Documentaire';
  }

  // 8. Musique
  if (
    /\b(mtv|nrj hits|trace\s*(urban|africa|latina|caribbean|hits)|mezzo|mcm|c\s*star hit|melody|clubbing|rfm tv|m6 music|music|hits|vh1|stingray|generations tv|digital black music|dbm|brava|clique[\s.]?tv|olympia tv)\b/.test(
      lower
    )
  ) {
    return 'Musique';
  }

  // 9. Généralistes (TNT & principales francophones)
  if (
    /\b(tf\s*1|tfi|france 2|france 3|france 4|france 5|france o|arte|m6|w9|tmc|tfx|c8|c\s*star|nrj 12|nrj12|cherie?\s*25|rmc life|rmc story|6ter|t18|novo\s*19|canal\b|paris premiere|teva|rtl\s*9|ab\s*1|ab\s*3|tv5\s*monde|tv francophonie|rtl tvi|rts\s*(1|2|une|deux)|la une|la trois|tipik|rouge\s*(tv|hd)?|a\+\s*ivoire|berbere|iltv|ptv)\b/.test(
      lower
    ) ||
    /^a\+($|\s)/.test(lower)
  ) {
    return 'Généralistes';
  }

  if (rawGroup && rawGroup !== 'france' && rawGroup !== 'general') {
    return existingGroup.trim();
  }

  return 'Divers';
}

export interface ParsedM3uPlaylist {
  channels: IptvChannel[];
  epgUrl: string;
}

export function parseRawM3uEntries(content: string): ParsedM3uPlaylist {
  const lines = content.replace(/^\uFEFF/, '').split(/\r?\n/);
  const channels: IptvChannel[] = [];
  let epgUrl = '';

  let pendingMeta: {
    tvgId: string;
    name: string;
    logo: string;
    group: string;
    channelNumber: number | null;
  } | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    if (line.startsWith('#EXTM3U')) {
      const candidate =
        extractAttribute(line, 'url-tvg') ||
        extractAttribute(line, 'x-tvg-url') ||
        extractAttribute(line, 'tvg-url');
      if (candidate) {
        const firstUrl = candidate.split(',')[0].trim();
        if (isSafeHttpUrl(firstUrl)) {
          epgUrl = firstUrl;
        }
      }
      continue;
    }

    if (line.startsWith('#EXTINF:')) {
      const commaIndex = line.lastIndexOf(',');
      const displayName = commaIndex !== -1 ? line.slice(commaIndex + 1).trim() : '';
      const tvgId = extractAttribute(line, 'tvg-id');
      const tvgName = extractAttribute(line, 'tvg-name');
      const logoRaw = extractAttribute(line, 'tvg-logo');
      const groupRaw = extractAttribute(line, 'group-title');
      const chnoRaw = extractAttribute(line, 'tvg-chno');
      const chno = chnoRaw && /^\d+$/.test(chnoRaw) ? Number(chnoRaw) : null;

      pendingMeta = {
        tvgId,
        name: cleanDisplayName(displayName || tvgName || `Chaîne ${channels.length + 1}`),
        logo: logoRaw,
        group: groupRaw ? groupRaw.split(';')[0].trim() : 'Général',
        channelNumber: chno,
      };
      continue;
    }

    if (line.startsWith('#')) {
      continue;
    }

    const cleanUrl = line.split('|')[0].trim();
    if (isSafeHttpUrl(cleanUrl)) {
      const index = channels.length + 1;
      const name = pendingMeta?.name || `Chaîne ${index}`;
      const group = inferFrenchCategory(name, pendingMeta?.group || 'Général');
      const logo = resolveLogoUrl(pendingMeta?.logo || '', cleanUrl);

      channels.push({
        id: pendingMeta?.tvgId ? `${pendingMeta.tvgId}-${index}` : `ch-${index}`,
        tvgId: pendingMeta?.tvgId || '',
        name,
        logo,
        group,
        channelNumber: pendingMeta?.channelNumber ?? index,
        url: cleanUrl,
      });
      pendingMeta = null;
    }
  }

  return { channels, epgUrl };
}

export function parseM3uPlaylist(content: string): ParsedM3uPlaylist {
  const { channels, epgUrl } = parseRawM3uEntries(content);
  return { channels: sortChannelsBouyguesOrder(channels), epgUrl };
}

function getAdaptiveQualityPriority(url: string): number {
  const lower = url.toLowerCase();
  if (!lower.startsWith('https://')) return 0;
  // Multi-bitrate adaptive master playlists with Auto / 360p / 540p / 720p / 1080p
  if (lower.includes('cdn-redge.media/') && lower.includes('.m3u8')) return 3;
  if (
    lower.includes('.amagi.tv/') ||
    (lower.includes('cloudfront.net/') && lower.includes('/master/'))
  ) {
    return 2;
  }
  return 1;
}

/**
 * Pour chaque chaîne déjà présente dans la playlist de base (dans son ordre exact),
 * place en tête (Flux 1, Flux 2...) les flux correspondants issus de iptv-org puis chaines-tv-france,
 * en priorisant les flux adaptatifs multi-qualités (Auto, 360p, 540p, 720p, 1080p) en Flux 1,
 * suivis des flux existants de la playlist de base dans leur ordre actuel.
 */
export function mergePrimaryStreamsIntoChannels(
  baseChannels: IptvChannel[],
  iptvOrgEntries: IptvChannel[],
  chainesTvEntries: IptvChannel[] = []
): IptvChannel[] {
  const primaryByGroup = new Map<
    string,
    Array<{
      url: string;
      rawName: string;
      qualityRank: number;
      adaptivePriority: number;
      sourcePriority: number;
      logo: string;
      entry: IptvChannel;
    }>
  >();

  const sortExternalPrimaries = <
    T extends { adaptivePriority: number; sourcePriority: number; qualityRank: number }
  >(
    list: T[]
  ): T[] =>
    [...list].sort((a, b) => {
      if (a.adaptivePriority !== b.adaptivePriority) return b.adaptivePriority - a.adaptivePriority;
      if (a.sourcePriority !== b.sourcePriority) return a.sourcePriority - b.sourcePriority;
      return b.qualityRank - a.qualityRank;
    });

  const registerEntries = (entries: IptvChannel[], sourcePriority: number) => {
    for (const entry of entries) {
      const info = getBouyguesGroupInfo(entry);
      const list = primaryByGroup.get(info.groupKey) || [];
      if (!list.some((item) => item.url === entry.url)) {
        list.push({
          url: entry.url,
          rawName: entry.name,
          qualityRank: getStreamQualityRank(entry.name, true),
          adaptivePriority: getAdaptiveQualityPriority(entry.url),
          sourcePriority,
          logo: entry.logo || '',
          entry,
        });
        primaryByGroup.set(info.groupKey, list);
      }
    }
  };

  registerEntries(iptvOrgEntries, 1);
  registerEntries(chainesTvEntries, 2);

  const existingIds = new Set(baseChannels.map((c) => c.id));
  const merged = baseChannels.map((ch) => {
    const primaries = primaryByGroup.get(ch.id);

    const existingStreams: IptvStreamSource[] =
      ch.streams && ch.streams.length > 0
        ? ch.streams
        : [
            {
              id: `${ch.id}-flux-1`,
              url: ch.url,
              label: 'Flux 1',
              rawName: ch.name,
              qualityRank: 2,
            },
          ];

    const seenUrls = new Set<string>();
    const combined: Array<{ url: string; rawName: string; qualityRank: number }> = [];

    if (primaries) {
      const sortedPrimaries = sortExternalPrimaries(primaries);
      for (const p of sortedPrimaries) {
        if (!seenUrls.has(p.url)) {
          seenUrls.add(p.url);
          combined.push({ url: p.url, rawName: p.rawName, qualityRank: p.qualityRank });
        }
      }
    }

    for (const s of existingStreams) {
      if (!seenUrls.has(s.url)) {
        seenUrls.add(s.url);
        combined.push({ url: s.url, rawName: s.rawName, qualityRank: s.qualityRank });
      }
    }

    const relabeled: IptvStreamSource[] = combined.map((item, idx) => ({
      id: `${ch.id}-flux-${idx + 1}`,
      url: item.url,
      label: `Flux ${idx + 1}`,
      rawName: item.rawName,
      qualityRank: item.qualityRank,
    }));

    const fallbackLogo = primaries?.find((p) => p.logo)?.logo || '';

    return {
      ...ch,
      logo: ch.logo || fallbackLogo,
      url: relabeled[0]?.url || ch.url,
      streams: relabeled,
    };
  });

  // Also append brand new channels from iptv-org or chaines-tv-france that weren't in baseChannels
  for (const [groupKey, primaries] of primaryByGroup.entries()) {
    if (!existingIds.has(groupKey)) {
      existingIds.add(groupKey);
      const sortedPrimaries = sortExternalPrimaries(primaries);
      const seenUrls = new Set<string>();
      const streams: IptvStreamSource[] = [];
      let index = 1;
      for (const p of sortedPrimaries) {
        if (!seenUrls.has(p.url)) {
          seenUrls.add(p.url);
          streams.push({
            id: `${groupKey}-flux-${index}`,
            url: p.url,
            label: `Flux ${index}`,
            rawName: p.rawName,
            qualityRank: p.qualityRank,
          });
          index++;
        }
      }
      const firstEntry = primaries[0]?.entry;
      const sampleLogo = primaries.find((p) => p.logo)?.logo || firstEntry?.logo || '';
      const sampleName = firstEntry?.name || groupKey;
      const sampleGroup = firstEntry?.group || 'France';
      const info = getBouyguesGroupInfo(firstEntry || { name: sampleName, tvgId: '' });

      merged.push({
        id: groupKey,
        tvgId: firstEntry?.tvgId || '',
        name: sampleName,
        logo: sampleLogo,
        group: sampleGroup,
        channelNumber: info.displayNumber,
        url: streams[0]?.url || '',
        streams,
      });
    }
  }

  merged.sort((a, b) => {
    const sa = getBouyguesGroupInfo(a).sortNumber;
    const sb = getBouyguesGroupInfo(b).sortNumber;
    if (sa !== sb) return sa - sb;
    return a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' });
  });

  return merged;
}

function parseXmltvTimestamp(raw: string): number {
  const cleaned = raw.trim();
  const match = cleaned.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})\s*([+-]\d{4}|Z)?$/);
  if (!match) return 0;
  const [, y, mo, d, h, mi, s, tz] = match;
  let offset = 'Z';
  if (tz && tz !== 'Z') {
    offset = `${tz.slice(0, 3)}:${tz.slice(3, 5)}`;
  }
  const iso = `${y}-${mo}-${d}T${h}:${mi}:${s}${offset}`;
  const ts = Date.parse(iso);
  return Number.isNaN(ts) ? 0 : ts;
}

function stripQualityOnly(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\(\s*(backup|event only|match time|live|raw|vip|hd|fhd|uhd|4k|sd|\d+)\s*\)/g, ' ')
    .replace(/\(\d+\)/g, ' ')
    .replace(/\b(fhd|uhd|4k|hd|sd|hevc|h265|vip|backup|raw|ultra)\b/g, ' ');
}

function stripNoiseTags(value: string): string {
  return stripQualityOnly(value).replace(/\b(fr|france)\b/g, ' ');
}

export function normalizeChannelKey(value: string): string {
  return stripNoiseTags(value)
    .replace(/plus/g, '+')
    .replace(/[^a-z0-9+]/g, '');
}

function normalizeExactKey(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9+]/g, '');
}

function normalizeSkeletonKey(value: string): string {
  const cleaned = stripNoiseTags(value)
    .replace(/&/g, ' ')
    .replace(/\b(plus)\b/g, ' ')
    .replace(/\+/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return '';

  const tokens = cleaned
    .split(' ')
    .filter((tok) => tok && tok !== 'et' && tok !== 'the' && tok !== 'tv')
    .map((tok) => (tok.length > 3 && tok.endsWith('s') && !/^\d+$/.test(tok) ? tok.slice(0, -1) : tok));

  return tokens.join('');
}

const MANUAL_EPG_ALIASES: Record<string, string> = {
  // TF1 / Généralistes
  tf1seriefilm: 'tf1seriesfilmsfr',
  tf1seriesfilm: 'tf1seriesfilmsfr',
  tf1seriesfilms: 'tf1seriesfilmsfr',
  tf1ultra: 'tf1fr',
  tfi: 'tf1fr',
  cheri25: 'cherie25fr',
  bfm: 'bfmtvfr',
  bfmlilletv: 'bfmgrandlillefr',
  cgtnfrancais: 'cgtnfr',
  lcp: 'lachaineparlementairefr',
  lcpassembleenationale: 'lachaineparlementairefr',
  publicsenat: 'lachaineparlementairefr',
  tv5mondeeurope: 'tv5mondefr',
  tv5mondemaghreborient: 'tv5mondefr',
  tv8montblanc: '8montblancfr',
  rtsune: 'rtsunch',
  rtsdeux: 'rtsdeuxch',
  rougetv: 'rougetvch',
  rouge: 'rougetvch',
  // Sport
  equipe: 'lequipe21fr',
  lequipe: 'lequipe21fr',
  infosport: 'infosportplusfr',
  daznsport1: 'daznfr',
  golf: 'golfplusfr',
  golfchannel: 'golfplusfr',
  golfpluschannel: 'golfplusfr',
  'golf+channel': 'golfplusfr',
  rmcsport1access: 'rmcsportaccess1fr',
  rmcsportaccess: 'rmcsportaccess1fr',
  automoto: 'abmoteursfr',
  // Canal+
  canalpluscnema: 'canalpluscinemafr',
  'canal+cinemas': 'canalpluscinemafr',
  'canal+360': 'canalplussport360fr',
  'canal+pl': 'canalpluspremierleaguefr',
  canalsport: 'canalplussportfr',
  canalseries: 'canalplusseriesfr',
  // Cinéma & Séries
  'cine+': 'cinepluspremierfr',
  'cina+premier': 'cinepluspremierfr',
  cinepremier: 'cinepluspremierfr',
  'cina+classic': 'cineplusclassicfr',
  cineclassic: 'cineplusclassicfr',
  classicc: 'cineplusclassicfr',
  cineclub: 'cineplusclubfr',
  cineemotion: 'cineplusemotionfr',
  cinefamiz: 'cineplusfamizfr',
  cinefrisson: 'cineplusfrissonfr',
  'cine+frission': 'cineplusfrissonfr',
  'cine+isson': 'cineplusfrissonfr',
  'cinepolar+': 'polarplusfr',
  cinpolar: 'polarplusfr',
  polar: 'polarplusfr',
  comedie: 'comedieplusfr',
  warner: 'warnertvfr',
  zylocinewestern: 'cinewesternfr',
  zylofrequencenovelas: 'frequencenovelasfr',
  // Documentaire / Jeunesse / Musique / Divers
  abexplore: 'abxplorefrfr',
  abxplore: 'abxplorefrfr',
  chassepeche: 'chasseetpechefr',
  discovery: 'discoverychannelfr',
  discoveryscifi: 'discoverysciencefr',
  investigationdiscovery: 'discoveryinvestigationfr',
  'e!': 'eentertainmentfr',
  histoiretv: 'histoirefr',
  luckyjacktv: 'luckyjackfr',
  maisonettravauxtv: 'maisonettravauxfr',
  maisontravaux: 'maisonettravauxfr',
  mezzotv: 'mezzofr',
  natgeo: 'nationalgeographicfr',
  nationalgeowild: 'natgeowildfr',
  nickjunior: 'nickelodeonjuniorfr',
  nickelodeonjr: 'nickelodeonjuniorfr',
  planete: 'planeteplusfr',
  planet: 'planeteplusfr',
  rfmtvmusic: 'rfmtvfr',
  sciencevie: 'scienceetvietvfr',
  scienceetvie: 'scienceetvietvfr',
  telepaese: 'telepaesefr',
  viatelepaese: 'telepaesefr',
  topsante: 'topsantetvfr',
  ushuaia: 'ushuaiatvfr',
  cstarhit: 'cstarhitsfrancefr',
};

function resolveDynamicFrenchAlias(raw: string): string | null {
  const cleaned = stripNoiseTags(raw)
    .replace(/\s+/g, ' ')
    .trim();

  // Ligue 1+ / DAZN Ligue 1 / Ligue+ / Ligue N (1 -> ligue1plusfr, 2..10 -> ligue1plus{N}fr)
  const liguePatterns = [
    /^dazn\s+ligue\s*1\s+(?:live\s*)?(\d{1,2})\b/,
    /^dazn\s+(\d{1,2})\s+(?:ligue|leauge|league)\s*1\b/,
    /^ligue\s*1?\s*\+\s*(\d{1,2})?\b/,
    /^ligue\s*1\s+plus\s*(\d{1,2})?\b/,
    /^ligue\s*(\d{1,2})\b/,
  ];

  for (const rx of liguePatterns) {
    const m = cleaned.match(rx);
    if (m) {
      let numStr = m[1];
      if (!numStr || numStr === '1') {
        return 'ligue1plusfr';
      }
      // Handle merged "LIGUE 12" -> Ligue 1 channel 2
      if (numStr === '12') {
        numStr = '2';
      }
      const num = Number(numStr);
      if (num >= 2 && num <= 10) {
        return `ligue1plus${num}fr`;
      }
    }
  }

  return null;
}

const skeletonIndexCache = new WeakMap<EpgGuideMap, Record<string, string>>();

function getSkeletonIndex(guide: EpgGuideMap): Record<string, string> {
  const cached = skeletonIndexCache.get(guide);
  if (cached) return cached;

  const index: Record<string, string> = {};
  const setEntry = (rawKey: string, targetId: string) => {
    const skel = normalizeSkeletonKey(rawKey);
    if (!skel || skel.length < 3) return;
    const existing = index[skel];
    if (!existing) {
      index[skel] = targetId;
      return;
    }
    // Prefer targets that have actual programs
    if (!guide.byChannelId[existing] && guide.byChannelId[targetId]) {
      index[skel] = targetId;
    }
  };

  for (const id of Object.keys(guide.byChannelId)) {
    setEntry(id, id);
  }
  for (const [alias, targetId] of Object.entries(guide.channelNameToId)) {
    setEntry(alias, targetId);
  }

  skeletonIndexCache.set(guide, index);
  return index;
}

export interface EpgGuideMap {
  byChannelId: Record<string, EpgProgram[]>;
  channelNameToId: Record<string, string>;
  iconByChannelId: Record<string, string>;
}

export function parseXmltvEpg(xmlText: string): EpgGuideMap {
  const byChannelId: Record<string, EpgProgram[]> = {};
  const channelNameToId: Record<string, string> = {};
  const iconByChannelId: Record<string, string> = {};

  if (!xmlText.trim()) {
    return { byChannelId, channelNameToId, iconByChannelId };
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  if (doc.querySelector('parsererror')) {
    throw new Error('Format XMLTV invalide.');
  }

  const channelNodes = doc.querySelectorAll('channel');
  channelNodes.forEach((node) => {
    const id = node.getAttribute('id') || '';
    if (!id) return;
    const exactId = normalizeExactKey(id);
    const fuzzyId = normalizeChannelKey(id);

    channelNameToId[exactId] = exactId;
    if (fuzzyId) channelNameToId[fuzzyId] = exactId;

    const iconSrc = node.querySelector('icon')?.getAttribute('src')?.trim() || '';
    if (iconSrc && isSafeHttpUrl(iconSrc)) {
      iconByChannelId[exactId] = iconSrc;
    }

    node.querySelectorAll('display-name').forEach((dn) => {
      const txt = dn.textContent?.trim();
      if (!txt) return;
      const e = normalizeExactKey(txt);
      const f = normalizeChannelKey(txt);
      if (e) channelNameToId[e] = exactId;
      if (f && !channelNameToId[f]) channelNameToId[f] = exactId;
    });
  });

  const now = Date.now();
  const minCutoff = now - 4 * 3600 * 1000;
  const maxCutoff = now + 18 * 3600 * 1000;

  const programmeNodes = doc.querySelectorAll('programme');
  programmeNodes.forEach((node) => {
    const rawChannel = node.getAttribute('channel') || '';
    const start = parseXmltvTimestamp(node.getAttribute('start') || '');
    const stop = parseXmltvTimestamp(node.getAttribute('stop') || '');
    if (!rawChannel || !start || !stop || stop < minCutoff || start > maxCutoff) {
      return;
    }
    const title = node.querySelector('title')?.textContent?.trim() || 'Programme';
    const description = node.querySelector('desc')?.textContent?.trim() || '';
    const category = node.querySelector('category')?.textContent?.trim() || '';
    const exactId = normalizeExactKey(rawChannel);
    if (!byChannelId[exactId]) {
      byChannelId[exactId] = [];
    }
    byChannelId[exactId].push({
      channelId: exactId,
      title,
      description,
      category,
      start,
      stop,
    });
  });

  for (const key of Object.keys(byChannelId)) {
    byChannelId[key].sort((a, b) => a.start - b.start);
  }

  return { byChannelId, channelNameToId, iconByChannelId };
}

function resolveCandidateId(cand: string, guide: EpgGuideMap): string | null {
  let iconFallback: string | null = null;
  const consider = (id: string | undefined | null): string | null => {
    if (!id) return null;
    if (guide.byChannelId[id] && guide.byChannelId[id].length > 0) return id;
    if (!iconFallback && guide.iconByChannelId[id]) iconFallback = id;
    return null;
  };

  const exact = normalizeExactKey(cand);
  if (exact) {
    const direct = consider(exact) || consider(guide.channelNameToId[exact]);
    if (direct) return direct;
  }

  const qualityOnly = stripQualityOnly(cand).replace(/plus/g, '+').replace(/[^a-z0-9+]/g, '');
  if (qualityOnly) {
    const direct = consider(qualityOnly) || consider(guide.channelNameToId[qualityOnly]);
    if (direct) return direct;
    const manual = MANUAL_EPG_ALIASES[qualityOnly];
    if (manual) {
      const m = consider(manual);
      if (m) return m;
    }
  }

  const fuzzy = normalizeChannelKey(cand);
  if (fuzzy) {
    const direct = consider(fuzzy) || consider(guide.channelNameToId[fuzzy]);
    if (direct) return direct;
    const manual = MANUAL_EPG_ALIASES[fuzzy];
    if (manual) {
      const m = consider(manual);
      if (m) return m;
    }
  }

  if (exact && MANUAL_EPG_ALIASES[exact]) {
    const m = consider(MANUAL_EPG_ALIASES[exact]);
    if (m) return m;
  }

  const dynamicTarget = resolveDynamicFrenchAlias(cand);
  if (dynamicTarget) {
    const m = consider(dynamicTarget);
    if (m) return m;
  }

  const skeleton = normalizeSkeletonKey(cand);
  if (skeleton && skeleton.length >= 3) {
    const skeletonManual = MANUAL_EPG_ALIASES[skeleton];
    if (skeletonManual) {
      const m = consider(skeletonManual);
      if (m) return m;
    }
    const skelIndex = getSkeletonIndex(guide);
    const m = consider(skelIndex[skeleton]);
    if (m) return m;
  }

  return iconFallback;
}

function resolveEpgChannelId(channel: IptvChannel, guide: EpgGuideMap | null): string | null {
  if (!guide) return null;
  const candidates = [channel.tvgId, channel.name].filter(Boolean);
  let iconFallback: string | null = null;

  for (const cand of candidates) {
    const matched = resolveCandidateId(cand, guide);
    if (!matched) continue;
    if (guide.byChannelId[matched] && guide.byChannelId[matched].length > 0) {
      return matched;
    }
    if (!iconFallback) {
      iconFallback = matched;
    }
  }

  return iconFallback;
}

export function getChannelEpgLogo(channel: IptvChannel, guide: EpgGuideMap | null): string {
  const id = resolveEpgChannelId(channel, guide);
  if (!id || !guide) return '';
  return guide.iconByChannelId[id] || '';
}

export function getChannelEpg(channel: IptvChannel, guide: EpgGuideMap | null, now = Date.now()): EpgNowNext {
  const id = resolveEpgChannelId(channel, guide);
  if (!id || !guide) {
    return { current: null, next: null, progress: 0 };
  }

  const programs = guide.byChannelId[id];
  if (!programs || programs.length === 0) {
    return { current: null, next: null, progress: 0 };
  }

  const currentIdx = programs.findIndex((p) => p.start <= now && p.stop > now);
  if (currentIdx !== -1) {
    const current = programs[currentIdx];
    const next = programs[currentIdx + 1] || null;
    const duration = Math.max(1, current.stop - current.start);
    const progress = Math.min(100, Math.max(0, ((now - current.start) / duration) * 100));
    return { current, next, progress };
  }

  const next = programs.find((p) => p.start > now) || null;
  return { current: null, next, progress: 0 };
}

export interface EveningPrograms {
  first: EpgProgram | null;
  second: EpgProgram | null;
}

const EVENING_FILLER_RE =
  /^(m[eé]t[eé]o|tirage du loto|my million|euromillions|euro millions|loto|keno|journal|le 20\s?h|le 19\s?45|jt\b|flash info|info trafic|petits plats|tout le sport|c['’]est canteloup|nos chers voisins|sc[eè]nes de m[eé]nages|un si grand soleil|demain nous appartient|plus belle la vie|la bo[iî]te [aà] questions|bande[- ]annonce|programmes de la nuit|fin des programmes|d[eé]crochage)\b/i;

function isEveningFiller(prog: EpgProgram): boolean {
  const durationMin = (prog.stop - prog.start) / 60_000;
  if (durationMin < 20) return true;
  const title = (prog.title || '').trim();
  if (EVENING_FILLER_RE.test(title)) return true;
  const cat = (prog.category || '').trim().toLowerCase();
  if (durationMin < 35 && /\b(m[eé]t[eé]o|loterie|jeux d'argent|bulletin)\b/i.test(cat)) {
    return true;
  }
  return false;
}

/**
 * Finds tonight's two main evening programs (1st prime-time ~21h10 + 2nd evening show/movie),
 * skipping short interludes such as Météo, Loto, C'est Canteloup, or news flashes.
 */
export function getChannelEveningPrograms(
  channel: IptvChannel,
  guide: EpgGuideMap | null,
  now = Date.now()
): EveningPrograms {
  const id = resolveEpgChannelId(channel, guide);
  if (!id || !guide) return { first: null, second: null };
  const programs = guide.byChannelId[id];
  if (!programs || programs.length === 0) return { first: null, second: null };

  const base = new Date(now);
  const y = base.getFullYear();
  const m = base.getMonth();
  const d = base.getDate();

  const primeStart = new Date(y, m, d, 20, 40, 0, 0).getTime();
  const primeTarget = new Date(y, m, d, 21, 10, 0, 0).getTime();
  const primeEnd = new Date(y, m, d, 22, 25, 0, 0).getTime();
  const probeTs = new Date(y, m, d, 21, 20, 0, 0).getTime();
  const lateEnd = new Date(y, m, d + 1, 2, 0, 0, 0).getTime();

  const scorePrime = (p: EpgProgram): number => {
    const durMin = (p.stop - p.start) / 60_000;
    const dist = Math.abs(p.start - primeTarget);
    // Favor real movies / long prime-time shows over shorter 25-35 min segments
    const lengthBonus = durMin >= 45 ? 15 * 60_000 : 0;
    return dist - lengthBonus;
  };

  const inPrime = programs.filter((p) => p.start >= primeStart && p.start <= primeEnd);
  const idealPrime = inPrime.filter((p) => (p.stop - p.start) / 60_000 >= 25 && !isEveningFiller(p));
  const longPrime = inPrime.filter((p) => (p.stop - p.start) / 60_000 >= 25);

  let first: EpgProgram | null = null;
  if (idealPrime.length > 0) {
    idealPrime.sort((a, b) => scorePrime(a) - scorePrime(b));
    first = idealPrime[0];
  } else if (longPrime.length > 0) {
    longPrime.sort((a, b) => scorePrime(a) - scorePrime(b));
    first = longPrime[0];
  } else {
    first =
      programs.find((p) => p.start <= probeTs && p.stop > probeTs && (p.stop - p.start) / 60_000 >= 25 && !isEveningFiller(p)) ||
      programs.find((p) => p.start <= probeTs && p.stop > probeTs && (p.stop - p.start) / 60_000 >= 25) ||
      programs.find((p) => p.start >= primeStart - 25 * 60_000 && p.start <= primeEnd && !isEveningFiller(p)) ||
      programs.find((p) => p.start <= probeTs && p.stop > probeTs) ||
      null;
  }

  let second: EpgProgram | null = null;
  if (first) {
    const afterFirst = programs.filter(
      (p) => p !== first && p.start >= first!.stop - 5 * 60_000 && p.start <= lateEnd
    );
    second =
      afterFirst.find((p) => (p.stop - p.start) / 60_000 >= 20 && !isEveningFiller(p)) ||
      afterFirst.find((p) => (p.stop - p.start) / 60_000 >= 15) ||
      afterFirst[0] ||
      null;
  }

  return { first, second };
}

/** Finds tonight's main prime-time program (~21h10 local time) for the "Ce soir" TV guide. */
export function getChannelPrimeTimeProgram(
  channel: IptvChannel,
  guide: EpgGuideMap | null,
  now = Date.now()
): EpgProgram | null {
  return getChannelEveningPrograms(channel, guide, now).first;
}

export function formatEpgTime(ts: number): string {
  return new Date(ts).toLocaleTimeString('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export async function fetchEpgGuide(): Promise<EpgGuideMap> {
  const res = await fetch('/api/epg/guide');
  if (!res.ok) {
    let msg = `Erreur EPG HTTP ${res.status}`;
    try {
      const data = await res.json();
      if (data?.error) msg = String(data.error);
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return res.json() as Promise<EpgGuideMap>;
}

export async function fetchTextViaProxy(url: string): Promise<string> {
  // Local bundled assets (e.g. /assets/aistudio/france_c1339bf0.m3u) load directly
  if (url.startsWith('/')) {
    const localRes = await fetch(url);
    if (!localRes.ok) {
      throw new Error(`Impossible de charger la playlist intégrée (HTTP ${localRes.status}).`);
    }
    return localRes.text();
  }

  const res = await fetch(`/api/iptv/fetch?url=${encodeURIComponent(url)}`);
  if (!res.ok) {
    let msg = `Erreur HTTP ${res.status}`;
    try {
      const data = await res.json();
      if (data?.error) msg = String(data.error);
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return res.text();
}

export async function fetchOptionalText(url: string, timeoutMs = 4500): Promise<string> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const directRes = await fetch(url, { signal: controller.signal });
    if (directRes.ok) {
      const txt = await directRes.text();
      if (txt.trim()) return txt;
    }
  } catch {
    // fallback to local proxy below
  } finally {
    window.clearTimeout(timer);
  }

  const proxyController = new AbortController();
  const proxyTimer = window.setTimeout(() => proxyController.abort(), timeoutMs);
  try {
    const proxyRes = await fetch(`/api/iptv/fetch?url=${encodeURIComponent(url)}`, {
      signal: proxyController.signal,
    });
    if (proxyRes.ok) {
      const txt = await proxyRes.text();
      if (txt.trim()) return txt;
    }
  } catch {
    // gracefully ignore optional primary playlist failures
  } finally {
    window.clearTimeout(proxyTimer);
  }

  return '';
}
