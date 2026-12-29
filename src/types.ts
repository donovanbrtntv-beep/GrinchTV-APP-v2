export type MediaType = 'movie' | 'tv';
export type AudioLang = 'vf' | 'vostfr';
export type AppTab = 'home' | 'movies' | 'series' | 'animes' | 'tv' | 'watchlist';

export interface TmdbMedia {
  id: number;
  media_type?: MediaType | 'person';
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  overview: string;
  poster_path: string | null;
  backdrop_path: string | null;
  release_date?: string;
  first_air_date?: string;
  vote_average: number;
  vote_count: number;
  genre_ids?: number[];
  original_language?: string;
  origin_country?: string[];
  popularity: number;
}

export interface TmdbGenre {
  id: number;
  name: string;
}

export interface TmdbCastMember {
  id: number;
  name: string;
  character: string;
  profile_path: string | null;
}

export interface TmdbCrewMember {
  id: number;
  name: string;
  job: string;
  department?: string;
  profile_path: string | null;
}

export interface TmdbVideo {
  id: string;
  key: string;
  name: string;
  site: string;
  type: string;
  official?: boolean;
  iso_639_1?: string;
}

export interface TmdbPersonDetails {
  id: number;
  name: string;
  biography: string;
  birthday: string | null;
  place_of_birth: string | null;
  known_for_department: string;
  profile_path: string | null;
  credits: TmdbMedia[];
}

export interface TmdbSeasonSummary {
  id: number;
  season_number: number;
  name: string;
  episode_count: number;
  air_date: string | null;
  poster_path: string | null;
  overview: string;
}

export interface TmdbEpisode {
  id: number;
  episode_number: number;
  season_number: number;
  name: string;
  overview: string;
  still_path: string | null;
  air_date: string | null;
  runtime: number | null;
  vote_average: number;
}

export interface TmdbCollectionRef {
  id: number;
  name: string;
  poster_path: string | null;
  backdrop_path: string | null;
}

export interface TmdbCollectionDetails extends TmdbCollectionRef {
  overview?: string;
  parts: TmdbMedia[];
}

export interface TmdbMediaDetails extends TmdbMedia {
  genres: TmdbGenre[];
  runtime?: number;
  episode_run_time?: number[];
  number_of_seasons?: number;
  number_of_episodes?: number;
  status?: string;
  tagline?: string;
  belongs_to_collection?: TmdbCollectionRef | null;
  seasons?: TmdbSeasonSummary[];
  credits?: {
    cast: TmdbCastMember[];
    crew?: TmdbCrewMember[];
  };
  created_by?: Array<{
    id: number;
    name: string;
    profile_path: string | null;
  }>;
  networks?: Array<{
    id: number;
    name: string;
  }>;
  recommendations?: {
    results: TmdbMedia[];
  };
  similar?: {
    results: TmdbMedia[];
  };
}

export interface WatchHistoryItem {
  id: number;
  type: MediaType;
  title: string;
  poster_path: string | null;
  backdrop_path: string | null;
  release_year: string;
  season?: number;
  episode?: number;
  progressMinutes?: number;
  lang: AudioLang;
  isAnime?: boolean;
  updatedAt: number;
}

export interface WatchlistItem {
  id: number;
  type: MediaType;
  title: string;
  poster_path: string | null;
  backdrop_path: string | null;
  vote_average: number;
  release_year: string;
  addedAt: number;
}

export interface IptvStreamSource {
  id: string;
  url: string;
  label: string;
  rawName: string;
  qualityRank: number;
}

export interface IptvChannel {
  id: string;
  tvgId: string;
  name: string;
  logo: string;
  group: string;
  channelNumber: number | null;
  url: string;
  streams?: IptvStreamSource[];
}

export interface EpgProgram {
  channelId: string;
  title: string;
  description: string;
  category: string;
  icon?: string;
  start: number;
  stop: number;
}

export interface EpgNowNext {
  current: EpgProgram | null;
  next: EpgProgram | null;
  progress: number;
}

export interface SavedIptvSource {
  mode: 'url' | 'raw';
  playlistUrl: string;
  rawContent: string;
  epgUrl: string;
  label: string;
  updatedAt: number;
}

export interface PlaybackTarget {
  id: number;
  type: MediaType;
  title: string;
  poster_path: string | null;
  backdrop_path: string | null;
  release_year: string;
  season: number;
  episode: number;
  progressMinutes?: number;
  durationMinutes?: number;
  lang: AudioLang;
  isAnime?: boolean;
}

export interface SessionState {
  uid: string;
  username: string;
}

export type WatchedEpisodesMap = Record<number, string[]>;
export type EpisodeProgressMap = Record<number, Record<string, number>>;
export type EpisodeDurationsMap = Record<number, Record<string, number>>;

declare global {
  interface Window {
    GrinchAndroid?: {
      isAndroid?: () => boolean;
      isTv?: () => boolean;
      checkForUpdates?: () => void;
      setPlayerMode?: (active: boolean) => void;
      setLiveTvOpen?: (open: boolean) => void;
      setTextInputFocused?: (focused: boolean) => void;
    };
  }
}

