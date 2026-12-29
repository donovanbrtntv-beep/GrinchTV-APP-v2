import type { IptvChannel, IptvStreamSource } from '../types';

/**
 * Ordre officiel Bouygues Telecom Bbox basé sur :
 * https://www.programme-tv.net/programme/bouygues-24/
 * Chaque entrée associe [clé normalisée, numéro Bouygues, nom d'affichage propre].
 */
const BOUYGUES_CHANNEL_DEFS: Array<[string, number, string]> = [
  // TNT (1–25)
  ['tf1', 1, 'TF1'],
  ['tfi', 1, 'TF1'],
  ['france2', 2, 'France 2'],
  ['france3', 3, 'France 3'],
  ['france4', 4, 'France 4'],
  ['france5', 5, 'France 5'],
  ['m6', 6, 'M6'],
  ['arte', 7, 'Arte'],
  ['lcp', 8, 'LCP'],
  ['lachaineparlementaire', 8, 'LCP'],
  ['lcpassembleenationale', 8, 'LCP'],
  ['publicsenat', 8, 'LCP'],
  ['w9', 9, 'W9'],
  ['tmc', 10, 'TMC'],
  ['tfx', 11, 'TFX'],
  ['nt1', 11, 'TFX'],
  ['gulli', 12, 'Gulli'],
  ['bfmtv', 13, 'BFM TV'],
  ['bfm', 13, 'BFM TV'],
  ['cnews', 14, 'CNEWS'],
  ['lci', 15, 'LCI'],
  ['lcilachaineinfo', 15, 'LCI'],
  ['franceinfo', 16, 'Franceinfo'],
  ['cstar', 17, 'CSTAR'],
  ['t18', 18, 'T18'],
  ['novo19', 19, 'NOVO19'],
  ['tf1seriesfilms', 20, 'TF1 Séries Films'],
  ['tf1seriesfilm', 20, 'TF1 Séries Films'],
  ['tf1seriefilm', 20, 'TF1 Séries Films'],
  ['lequipe', 21, "L'Équipe"],
  ['equipe', 21, "L'Équipe"],
  ['lequipe21', 21, "L'Équipe"],
  ['6ter', 22, '6ter'],
  ['rmcstory', 23, 'RMC Story'],
  ['numero23', 23, 'RMC Story'],
  ['rmcdecouverte', 24, 'RMC Découverte'],
  ['rmclife', 25, 'RMC Life'],
  ['cherie25', 25, 'RMC Life'],
  ['cheri25', 25, 'RMC Life'],

  // Généralistes & Divertissement (31–35)
  ['parispremiere', 31, 'Paris Première'],
  ['tvbreizh', 32, 'TV Breizh'],
  ['teva', 33, 'Téva'],
  ['rtl9', 34, 'RTL9'],
  ['tv5monde', 35, 'TV5MONDE'],
  ['tv5mondeeurope', 35, 'TV5MONDE'],
  ['tv5mondemaghreborient', 35, 'TV5MONDE'],

  // Bouquet Canal+ (40–48)
  ['canal+', 40, 'Canal+'],
  ['canal', 40, 'Canal+'],
  ['canal+sport360', 42, 'Canal+ Sport 360'],
  ['canal+360', 42, 'Canal+ Sport 360'],
  ['canal+foot', 43, 'Canal+ Foot'],
  ['canal+sport', 44, 'Canal+ Sport'],
  ['canalsport', 44, 'Canal+ Sport'],
  ['canal+boxoffice', 45, 'Canal+ Box Office'],
  ['canal+grandecran', 46, 'Canal+ Grand Écran'],
  ['canal+cinema', 47, 'Canal+ Cinéma'],
  ['canal+cinemas', 47, 'Canal+ Cinéma'],
  ['canal+cnema', 47, 'Canal+ Cinéma'],
  ['canal+docs', 48, 'Canal+ Docs'],
  ['canal+series', 48.2, 'Canal+ Séries'],
  ['canalseries', 48.2, 'Canal+ Séries'],
  ['canal+kids', 48.4, 'Canal+ Kids'],
  ['canal+premierleague', 48.6, 'Canal+ Premier League'],
  ['canal+pl', 48.6, 'Canal+ Premier League'],
  ['canal+ligue1', 48.8, 'Canal+ Ligue 1'],

  // Sports principaux (51–60)
  ['beinsports1', 51, 'beIN SPORTS 1'],
  ['beinsport1', 51, 'beIN SPORTS 1'],
  ['beinsports2', 52, 'beIN SPORTS 2'],
  ['beinsport2', 52, 'beIN SPORTS 2'],
  ['beinsports3', 53, 'beIN SPORTS 3'],
  ['beinsport3', 53, 'beIN SPORTS 3'],
  ['eurosport1', 55, 'Eurosport 1'],
  ['eurosport', 55, 'Eurosport 1'],
  ['eurosport2', 56, 'Eurosport 2'],
  ['dazn', 58, 'DAZN 1'],
  ['dazn1', 58, 'DAZN 1'],
  ['daznsport1', 58, 'DAZN 1'],
  ['rmcsport1', 59.1, 'RMC Sport 1'],
  ['rmcsport2', 59.2, 'RMC Sport 2'],
  ['rmcsport3', 59.3, 'RMC Sport 3'],
  ['rmcsport4', 59.4, 'RMC Sport 4'],

  // Divertissement & Cinéma / Séries (66–96)
  ['comedycentral', 66, 'Comedy Central'],
  ['mtv', 67, 'MTV'],
  ['es1', 68, 'ES1'],
  ['tlc', 69, 'TLC'],
  ['thelearningchannel', 69, 'TLC'],
  ['ab1', 70, 'AB1'],
  ['crimedistrict', 71, 'Crime District'],
  ['tracesportstars', 72, 'TRACE Sport Stars'],
  ['e!', 73, 'E!'],
  ['eentertainment', 73, 'E!'],
  ['ocs', 75, 'OCS'],
  ['cine+ocs', 75, 'OCS'],
  ['cine+premier', 75.5, 'Ciné+ Premier'],
  ['cinepremier', 75.5, 'Ciné+ Premier'],
  ['cina+premier', 75.5, 'Ciné+ Premier'],
  ['cine+', 75.5, 'Ciné+ Premier'],
  ['cine+frisson', 76, 'Ciné+ Frisson'],
  ['cinefrisson', 76, 'Ciné+ Frisson'],
  ['cine+frission', 76, 'Ciné+ Frisson'],
  ['cine+isson', 76, 'Ciné+ Frisson'],
  ['cine+famiz', 77, 'Ciné+ Famiz'],
  ['cinefamiz', 77, 'Ciné+ Famiz'],
  ['cine+classic', 78, 'Ciné+ Classic'],
  ['cineclassic', 78, 'Ciné+ Classic'],
  ['cina+classic', 78, 'Ciné+ Classic'],
  ['classicc', 78, 'Ciné+ Classic'],
  ['cine+club', 79, 'Ciné+ Club'],
  ['cineclub', 79, 'Ciné+ Club'],
  ['cine+emotion', 80, 'Ciné+ Emotion'],
  ['cineemotion', 80, 'Ciné+ Emotion'],
  ['action', 81, 'Action'],
  ['tcmcinema', 83, 'TCM Cinéma'],
  ['tcm', 83, 'TCM Cinéma'],
  ['eurochannel', 86, 'Eurochannel'],
  ['syfy', 95, 'Syfy'],
  ['13emerue', 96, '13ème RUE'],

  // Jeunesse (102–115)
  ['tiji', 102, 'TiJi'],
  ['canalj', 106, 'Canal J'],
  ['nickelodeonteen', 107, 'Nickelodéon Teen'],
  ['nickelodeon4teen', 107, 'Nickelodéon Teen'],
  ['boomerang', 108, 'Boomerang'],
  ['nickelodeon', 111, 'Nickelodéon'],
  ['nickelodeon+1', 112, 'Nickelodéon +1'],
  ['nickelodeonjunior', 115, 'Nickelodéon Junior'],
  ['nickelodeonjr', 115, 'Nickelodéon Junior'],
  ['nickjunior', 115, 'Nickelodéon Junior'],

  // Découverte & Documentaires (120–129)
  ['ushuaiatv', 120, 'Ushuaïa TV'],
  ['ushuaia', 120, 'Ushuaïa TV'],
  ['histoiretv', 121, 'Histoire TV'],
  ['histoire', 121, 'Histoire TV'],
  ['trek', 125, 'Trek'],
  ['animaux', 126, 'Animaux'],
  ['science&vietv', 127, 'Science & Vie TV'],
  ['scienceetvietv', 127, 'Science & Vie TV'],
  ['scienceetvie', 127, 'Science & Vie TV'],
  ['sciencevie', 127, 'Science & Vie TV'],
  ['toutelhistoire', 128, "Toute l'histoire"],
  ['chasseetpeche', 129, 'Chasse et Pêche'],
  ['chassepeche', 129, 'Chasse et Pêche'],

  // Anime & Séries (135–147)
  ['gong', 135, 'Gong'],
  ['mangas', 145, 'Mangas'],
  ['gongmax', 146, 'Gong Max'],
  ['warnertvnext', 147, 'Warner TV Next'],
  ['warnertv', 147.2, 'Warner TV'],
  ['warner', 147.2, 'Warner TV'],

  // Musique (150–184)
  ['nrjhits', 150, 'NRJ Hits'],
  ['m6music', 152, 'M6 Music'],
  ['traceurban', 154, 'TRACE Urban'],
  ['tracelatina', 155, 'TRACE Latina'],
  ['mezzo', 160, 'Mezzo'],
  ['mezzotv', 160, 'Mezzo'],
  ['stingrayclassica', 163, 'Stingray Classica'],
  ['mcmtop', 170, 'MCM Top'],
  ['tracecaribbean', 178, 'TRACE Caribbean'],
  ['stingraydjazz', 181, 'Stingray Djazz'],
  ['mezzolive', 182, 'Mezzo Live'],
  ['melody', 184, 'Melody'],

  // Sports thématiques (190–194)
  ['equidia', 190, 'Equidia'],
  ['automoto', 191, 'Automoto'],
  ['abmoteurs', 191, 'Automoto'],
  ['sportenfrance', 192, 'Sport en France'],
  ['nauticalchannel', 194, 'Nautical Channel'],

  // beIN SPORTS MAX (208–214)
  ['beinsportsmax4', 208, 'beIN SPORTS MAX 4'],
  ['beinsportsmax5', 209, 'beIN SPORTS MAX 5'],
  ['beinsportsmax6', 210, 'beIN SPORTS MAX 6'],
  ['beinsportsmax7', 211, 'beIN SPORTS MAX 7'],
  ['beinsportsmax8', 212, 'beIN SPORTS MAX 8'],
  ['beinsportsmax9', 213, 'beIN SPORTS MAX 9'],
  ['beinsportsmax10', 214, 'beIN SPORTS MAX 10'],

  // Art de vivre & Découverte (216–233)
  ['luxetv', 216, 'Luxe TV'],
  ['mensup', 217, "Men's UP"],
  ['mensuptv', 217, "Men's UP"],
  ['kto', 218, 'KTO'],
  ['museumtv', 219, 'Museum TV'],
  ['museum', 219, 'Museum TV'],
  ['myzentv', 224, 'MyZen.tv'],
  ['luckyjack', 233, 'Lucky Jack'],
  ['luckyjacktv', 233, 'Lucky Jack'],

  // Info (240–263)
  ['euronews', 240, 'Euronews'],
  ['euronewsfrench', 240, 'Euronews'],
  ['france24', 241, 'France 24'],
  ['bfmbusiness', 242, 'BFM Business'],
  ['i24news', 252, 'i24NEWS'],
  ['cnn', 256, 'CNN'],
  ['skynews', 257, 'Sky News'],
  ['bloomberg', 258, 'Bloomberg'],
  ['aljazeeraenglish', 259, 'Al Jazeera'],
  ['bbcworldnews', 263, 'BBC World News'],

  // Adulte (280–294)
  ['dorceltv', 280, 'Dorcel TV'],
  ['dorcelxxx', 281, 'Dorcel XXX'],
  ['xxl', 282, 'XXL'],
  ['pinktv', 294, 'Pink TV'],

  // Locales & Régionales (302–377)
  ['demaintv', 302, 'Demain TV'],
  ['bfmgrandlittoral', 328, 'BFM Grand Littoral'],
  ['france3noa', 337, 'France 3 NoA'],
  ['noa', 337, 'France 3 NoA'],
  ['bfmdicialpesdusud', 358, 'BFM DICI Alpes du Sud'],
  ['bfmcotedazur', 360, "BFM Côte d'Azur"],
  ['bfmmarseille', 362, 'BFM Marseille'],
  ['bfmdicihauteprovence', 363, 'BFM DICI Haute-Provence'],
  ['lachainenormande', 377, 'La Chaîne normande'],

  // France 3 Régions (470–493)
  ['france3alpes', 470, 'France 3 Alpes'],
  ['france3alsace', 471, 'France 3 Alsace'],
  ['france3aquitaine', 472, 'France 3 Aquitaine'],
  ['france3auvergne', 473, 'France 3 Auvergne'],
  ['france3bassenormandie', 474, 'France 3 Basse-Normandie'],
  ['france3bourgogne', 475, 'France 3 Bourgogne'],
  ['france3bretagne', 476, 'France 3 Bretagne'],
  ['france3centrevaldeloire', 477, 'France 3 Centre-Val de Loire'],
  ['france3centre', 477, 'France 3 Centre-Val de Loire'],
  ['france3champagneardennes', 478, 'France 3 Champagne-Ardenne'],
  ['france3champagneardenne', 478, 'France 3 Champagne-Ardenne'],
  ['france3corseviastella', 479, 'France 3 Corse Via Stella'],
  ['france3cotedazur', 480, "France 3 Côte d'Azur"],
  ['france3franchecomte', 481, 'France 3 Franche-Comté'],
  ['france3hautenormandie', 482, 'France 3 Haute-Normandie'],
  ['france3languedocroussillon', 483, 'France 3 Languedoc-Roussillon'],
  ['france3languedoc', 483, 'France 3 Languedoc-Roussillon'],
  ['france3limousin', 484, 'France 3 Limousin'],
  ['france3lorraine', 485, 'France 3 Lorraine'],
  ['france3midipyrenees', 486, 'France 3 Midi-Pyrénées'],
  ['france3nordpasdecalais', 487, 'France 3 Nord Pas-de-Calais'],
  ['france3parisiledefrance', 488, 'France 3 Paris Île-de-France'],
  ['france3parisidf', 488, 'France 3 Paris Île-de-France'],
  ['france3paysdelaloire', 489, 'France 3 Pays de la Loire'],
  ['france3picardie', 490, 'France 3 Picardie'],
  ['france3poitoucharentes', 491, 'France 3 Poitou-Charentes'],
  ['france3provencealpes', 492, 'France 3 Provence-Alpes'],
  ['france3rhonealpes', 493, 'France 3 Rhône-Alpes'],

  // Internationales & Monde (500–742)
  ['tvmonaco', 500, 'TVMonaco'],
  ['tve', 518, 'TVE'],
  ['rtpi', 532, 'RTPi'],
  ['rtltelevision', 553, 'RTL Télévision'],
  ['pro7', 554, 'Pro7'],
  ['sat1', 557, 'SAT.1'],
  ['raiuno', 570, 'Rai Uno'],
  ['nollywoodtv', 735, 'Nollywood TV'],
  ['a+internationalfrance', 741, 'A+'],
  ['a+', 741, 'A+'],
  ['novelastv', 742, 'Novelas TV'],
  ['novelas', 742, 'Novelas TV'],
];

const BOUYGUES_MAP: Record<string, { num: number; label: string }> = {};
for (const [key, num, label] of BOUYGUES_CHANNEL_DEFS) {
  BOUYGUES_MAP[key] = { num, label };
}

function stripQualityWords(raw: string): string {
  return raw
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(
      /\(\s*(?:backup|event only|match time|live|raw|vip|hd|fhd|uhd|4k|sd|france|french|fr|\d{1,4}p?)\s*\)/gi,
      ' '
    )
    .replace(/\(\d+\)/g, ' ')
    .replace(/\b(?:fhd|uhd|4k|hd|sd|hevc|h265|vip|backup|raw|ultra|\d{3,4}p)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanForBouygues(raw: string): string {
  return stripQualityWords(raw)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(fr|france)\b/g, ' ')
    .replace(/plus/g, '+')
    .replace(/&/g, 'et')
    .replace(/[^a-z0-9+!]/g, '');
}

function cleanKeepingFrance(raw: string): string {
  return stripQualityWords(raw)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/plus/g, '+')
    .replace(/&/g, 'et')
    .replace(/[^a-z0-9+!]/g, '');
}

/**
 * Classement interne de la priorité du flux (du plus fiable/léger au plus lourd = Flux 1 en premier) :
 * 1: backup / event / match time
 * 2: sans mention (ex: juste "TF1")
 * 3: SD
 * 4: HD / 720p
 * 5: FHD / 1080p
 * 6: 4K / UHD / Ultra
 */
export function getStreamQualityRank(rawName: string, isExternalSource = false): number {
  const lower = rawName.toLowerCase();
  const isBackupOrEvent = /\b(backup|event only|match time|live during events|match time)\b/.test(lower);
  const is4k = /\b(uhd|4k|ultra)\b/.test(lower);
  const isFhd = /\b(fhd|1080p?)\b/.test(lower);
  const isHd = /\b(hd|720p?)\b/.test(lower);
  const isSd = /\bsd\b/.test(lower);

  if (isExternalSource) {
    if (isBackupOrEvent) return 1;
    if (isSd) return 2;
    if (isHd) return 3;
    if (isFhd) return 4;
    if (is4k) return 5;
    return 2.5; // sans mention
  }

  if (isBackupOrEvent) return 1;
  if (is4k) return 6;
  if (isFhd) return 5;
  if (isHd) return 4;
  if (isSd) return 3;
  return 2;
}

function lookupDynamicLigue1(raw: string): { sortNumber: number; label: string; groupKey: string } | null {
  const cleaned = stripQualityWords(raw)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(fr|france)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const patterns = [
    /^dazn\s+ligue\s*1\s+(?:live\s*)?(\d{1,2})\b/,
    /^dazn\s+(\d{1,2})\s+(?:ligue|leauge|league)\s*1\b/,
    /^ligue\s*1?\s*\+\s*(\d{1,2})?\b/,
    /^ligue\s*1\s+plus\s*(\d{1,2})?\b/,
    /^ligue\s*(\d{1,2})\b/,
  ];

  for (const rx of patterns) {
    const m = cleaned.match(rx);
    if (m) {
      let numStr = m[1];
      if (!numStr || numStr === '1') {
        return { sortNumber: 57, label: 'Ligue 1+ 1', groupKey: 'ligue1plus-1' };
      }
      if (numStr === '12') numStr = '2';
      const n = Number(numStr);
      if (n >= 2 && n <= 10) {
        return {
          sortNumber: 57 + n / 100,
          label: `Ligue 1+ ${n}`,
          groupKey: `ligue1plus-${n}`,
        };
      }
    }
  }
  return null;
}

export function getBouyguesGroupInfo(channel: Pick<IptvChannel, 'name' | 'tvgId'>): {
  groupKey: string;
  sortNumber: number;
  displayNumber: number | null;
  displayName: string;
} {
  const candidates = [channel.name, channel.tvgId].filter(Boolean) as string[];

  for (const cand of candidates) {
    const withFrance = cleanKeepingFrance(cand);
    if (withFrance && BOUYGUES_MAP[withFrance]) {
      const hit = BOUYGUES_MAP[withFrance];
      return {
        groupKey: `bouygues-${hit.num}`,
        sortNumber: hit.num,
        displayNumber: Math.floor(hit.num),
        displayName: hit.label,
      };
    }

    const base = cleanForBouygues(cand);
    if (base && BOUYGUES_MAP[base]) {
      const hit = BOUYGUES_MAP[base];
      return {
        groupKey: `bouygues-${hit.num}`,
        sortNumber: hit.num,
        displayNumber: Math.floor(hit.num),
        displayName: hit.label,
      };
    }

    const noAmp = base.replace(/et/g, '');
    if (noAmp && BOUYGUES_MAP[noAmp]) {
      const hit = BOUYGUES_MAP[noAmp];
      return {
        groupKey: `bouygues-${hit.num}`,
        sortNumber: hit.num,
        displayNumber: Math.floor(hit.num),
        displayName: hit.label,
      };
    }

    const ligue = lookupDynamicLigue1(cand);
    if (ligue) {
      return {
        groupKey: ligue.groupKey,
        sortNumber: ligue.sortNumber,
        displayNumber: 57,
        displayName: ligue.label,
      };
    }
  }

  const fallbackName = stripQualityWords(channel.name) || channel.name;
  const fallbackNormalized = fallbackName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\btelevision\b/gi, 'tv')
    .replace(/\bjr\.?\b/gi, 'junior')
    .replace(/^(.+?)\s+(?:france|french)$/i, '$1');
  const fallbackKey = cleanKeepingFrance(fallbackNormalized) || fallbackName.toLowerCase();
  return {
    groupKey: `other-${fallbackKey}`,
    sortNumber: Number.POSITIVE_INFINITY,
    displayNumber: null,
    displayName: fallbackName,
  };
}

/**
 * Regroupe toutes les variantes d'une même chaîne en UNE seule carte,
 * trie les flux du plus fiable au plus lourd (backup -> sans mention -> SD -> HD -> FHD -> 4K),
 * et les nomme strictement "Flux 1", "Flux 2", "Flux 3"...
 * Les cartes sont ensuite triées dans l'ordre officiel Bouygues Telecom.
 */
export function sortChannelsBouyguesOrder(channels: IptvChannel[]): IptvChannel[] {
  interface GroupBucket {
    groupKey: string;
    sortNumber: number;
    displayNumber: number | null;
    displayName: string;
    base: IptvChannel;
    logo: string;
    tvgId: string;
    streams: Array<{ url: string; rawName: string; qualityRank: number; order: number }>;
    seenUrls: Set<string>;
  }

  const buckets = new Map<string, GroupBucket>();

  channels.forEach((ch, idx) => {
    const info = getBouyguesGroupInfo(ch);
    const qualityRank = getStreamQualityRank(ch.name);

    let bucket = buckets.get(info.groupKey);
    if (!bucket) {
      bucket = {
        groupKey: info.groupKey,
        sortNumber: info.sortNumber,
        displayNumber: info.displayNumber,
        displayName: info.displayName,
        base: ch,
        logo: ch.logo || '',
        tvgId: ch.tvgId || '',
        streams: [],
        seenUrls: new Set<string>(),
      };
      buckets.set(info.groupKey, bucket);
    }

    if (!bucket.logo && ch.logo) bucket.logo = ch.logo;
    if (!bucket.tvgId && ch.tvgId) bucket.tvgId = ch.tvgId;

    if (!bucket.seenUrls.has(ch.url)) {
      bucket.seenUrls.add(ch.url);
      bucket.streams.push({
        url: ch.url,
        rawName: ch.name,
        qualityRank,
        order: idx,
      });
    }
  });

  const sortedBuckets = Array.from(buckets.values()).sort((a, b) => {
    if (a.sortNumber !== b.sortNumber) return a.sortNumber - b.sortNumber;
    return a.displayName.localeCompare(b.displayName, 'fr', { sensitivity: 'base' });
  });

  return sortedBuckets.map((bucket) => {
    bucket.streams.sort((a, b) => {
      if (a.qualityRank !== b.qualityRank) return a.qualityRank - b.qualityRank;
      return a.order - b.order;
    });

    const labeledStreams: IptvStreamSource[] = bucket.streams.map((s, idx) => ({
      id: `${bucket.groupKey}-flux-${idx + 1}`,
      url: s.url,
      label: `Flux ${idx + 1}`,
      rawName: s.rawName,
      qualityRank: s.qualityRank,
    }));

    return {
      ...bucket.base,
      id: bucket.groupKey,
      tvgId: bucket.tvgId,
      name: bucket.displayName,
      logo: bucket.logo,
      channelNumber: bucket.displayNumber,
      url: labeledStreams[0]?.url || bucket.base.url,
      streams: labeledStreams,
    };
  });
}
