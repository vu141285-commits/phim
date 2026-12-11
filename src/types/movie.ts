export interface SubtitleTrack {
  label: string;
  lang: string;
  url: string;
  ext: string;
}

export interface LocalMovieApi {
  id: string;
  name: string;
  filename: string;
  relativePath: string;
  folder: string;
  ext: string;
  size: number;
  modifiedAt: string;
  mimeType: string;
  subtitles: Array<{
    label: string;
    lang: string;
    relativePath: string;
    ext: string;
  }>;
  posterPath: string | null;
  nativePlayable?: boolean;
}

export interface GitHubMovieApi {
  name: string;
  filename: string;
  path: string;
  size: number;
  ext: string;
  downloadUrl: string;
  streamUrl?: string;
  subtitles: Array<{
    label: string;
    lang: string;
    downloadUrl: string;
    ext: string;
  }>;
  posterUrl: string | null;
  nativePlayable?: boolean;
}

export type MovieSourceType = 'local-server' | 'github' | 'browser-file';

export interface MediaProbeInfo {
  hasFfmpeg: boolean;
  duration: number;
  videoCodec: string | null;
  audioCodec: string | null;
  width: number | null;
  height: number | null;
  needsTranscode: boolean;
  canCopyVideo: boolean;
}

export interface PlayableMovie {
  id: string;
  name: string;
  filename: string;
  folder: string;
  ext: string;
  size: number;
  modifiedAt?: string;
  streamUrl: string;
  downloadUrl: string;
  posterUrl: string | null;
  fallbackPosterUrl?: string | null;
  subtitles: SubtitleTrack[];
  source: MovieSourceType;
  relativePath?: string;
  nativePlayable?: boolean;
}

export interface WatchProgressMap {
  [movieId: string]: {
    currentTime: number;
    duration: number;
    updatedAt: number;
  };
}
