import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  ListVideo,
  Loader2,
  Maximize,
  Minimize,
  Music,
  Pause,
  PictureInPicture2,
  Play,
  RectangleHorizontal,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
  Subtitles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { MediaProbeInfo, PlayableMovie, WatchProgressMap } from '../types/movie';
import { formatBytes, formatTime } from '../utils/format';

interface VideoTheaterProps {
  movie: PlayableMovie;
  playlist: PlayableMovie[];
  watchProgress: WatchProgressMap;
  hasFfmpeg?: boolean;
  autoPlayToken?: number;
  isTheaterMode?: boolean;
  onToggleTheaterMode?: () => void;
  onSaveProgress: (movieId: string, currentTime: number, duration: number) => void;
  onSelectMovie: (movie: PlayableMovie) => void;
  onUploadToServerForTranscode?: () => void;
  onClose?: () => void;
}

type PlaybackMode = 'direct' | 'auto' | 'full';

interface SeekFeedback {
  side: 'left' | 'right';
  label: string;
  key: number;
}

interface CenterFlash {
  type: 'play' | 'pause';
  key: number;
}

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const AUTO_NEXT_STORAGE_KEY = 'cinegit_auto_next_v1';

export const VideoTheater: React.FC<VideoTheaterProps> = ({
  movie,
  playlist,
  watchProgress,
  hasFfmpeg = true,
  autoPlayToken = 0,
  isTheaterMode = false,
  onToggleTheaterMode,
  onSaveProgress,
  onSelectMovie,
  onUploadToServerForTranscode,
  onClose,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hideTimerRef = useRef<number | null>(null);
  const clickTimerRef = useRef<number | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  const seekBarRef = useRef<HTMLDivElement>(null);
  const pendingAutoPlayRef = useRef<boolean>(autoPlayToken > 0);

  const initialMode: PlaybackMode =
    movie.source !== 'browser-file' && movie.nativePlayable === false && hasFfmpeg
      ? 'auto'
      : 'direct';

  const [playbackMode, setPlaybackMode] = useState<PlaybackMode>(initialMode);
  const playbackModeRef = useRef<PlaybackMode>(initialMode);
  const [probeInfo, setProbeInfo] = useState<MediaProbeInfo | null>(null);
  const [streamOffset, setStreamOffset] = useState(0);
  const [autoSwitchedNotice, setAutoSwitchedNotice] = useState<string | null>(null);

  useEffect(() => {
    playbackModeRef.current = playbackMode;
  }, [playbackMode]);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [rawTime, setRawTime] = useState(0);
  const [rawDuration, setRawDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [activeSubIdx, setActiveSubIdx] = useState<number>(movie.subtitles.length > 0 ? 0 : -1);
  const [showSubMenu, setShowSubMenu] = useState(false);
  const [showSpeedMenu, setShowSpeedMenu] = useState(false);
  const [showModeMenu, setShowModeMenu] = useState(false);
  const [descExpanded, setDescExpanded] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [hasResumed, setHasResumed] = useState(false);
  const [useDirectFallback, setUseDirectFallback] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [shouldAutoPlay, setShouldAutoPlay] = useState(autoPlayToken > 0);
  const [autoPlayNext, setAutoPlayNext] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(AUTO_NEXT_STORAGE_KEY);
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [hoverSeek, setHoverSeek] = useState<{ pct: number; time: number } | null>(null);
  const [seekFeedback, setSeekFeedback] = useState<SeekFeedback | null>(null);
  const [centerFlash, setCenterFlash] = useState<CenterFlash | null>(null);

  const currentIdx = playlist.findIndex((m) => m.id === movie.id);
  const prevMovie = currentIdx > 0 ? playlist[currentIdx - 1] : null;
  const nextMovie =
    currentIdx >= 0 && currentIdx < playlist.length - 1 ? playlist[currentIdx + 1] : null;

  useEffect(() => {
    if (autoPlayToken > 0) {
      pendingAutoPlayRef.current = true;
      setShouldAutoPlay(true);
    }
  }, [autoPlayToken]);

  useEffect(() => {
    return () => {
      if (clickTimerRef.current) window.clearTimeout(clickTimerRef.current);
      if (feedbackTimerRef.current) window.clearTimeout(feedbackTimerRef.current);
      if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
    };
  }, []);

  const triggerSeekFeedback = (side: 'left' | 'right', label: string) => {
    if (feedbackTimerRef.current) window.clearTimeout(feedbackTimerRef.current);
    setSeekFeedback({ side, label, key: Date.now() });
    feedbackTimerRef.current = window.setTimeout(() => {
      setSeekFeedback(null);
    }, 550);
  };

  const triggerCenterFlash = (type: 'play' | 'pause') => {
    if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
    setCenterFlash({ type, key: Date.now() });
    flashTimerRef.current = window.setTimeout(() => {
      setCenterFlash(null);
    }, 450);
  };

  const toggleAutoPlayNext = () => {
    setAutoPlayNext((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(AUTO_NEXT_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage error
      }
      return next;
    });
  };

  const selectWithAutoPlay = (target: PlayableMovie) => {
    pendingAutoPlayRef.current = true;
    setShouldAutoPlay(true);
    onSelectMovie(target);
  };

  // Reset state whenever active movie changes
  useEffect(() => {
    const startInTranscode =
      movie.source !== 'browser-file' && movie.nativePlayable === false && hasFfmpeg;

    setPlaybackMode(startInTranscode ? 'auto' : 'direct');
    setProbeInfo(null);
    setStreamOffset(0);
    setAutoSwitchedNotice(
      startInTranscode
        ? `Đang phát ${movie.ext} qua bộ giải mã FFmpeg tương thích mọi trình duyệt.`
        : null
    );
    setErrorMsg(null);
    setRawTime(0);
    setRawDuration(0);
    setBufferedEnd(0);
    setIsPlaying(false);
    setIsBuffering(false);
    setHasResumed(false);
    setUseDirectFallback(false);
    setReloadNonce(0);
    setShouldAutoPlay(pendingAutoPlayRef.current);
    setActiveSubIdx(movie.subtitles.length > 0 ? 0 : -1);
    setShowSubMenu(false);
    setShowSpeedMenu(false);
    setShowModeMenu(false);
  }, [movie.id, movie.subtitles.length, movie.source, movie.nativePlayable, movie.ext, hasFfmpeg]);

  // Probe media codecs & true duration for local/GitHub videos
  useEffect(() => {
    if (movie.source === 'browser-file') return;
    let cancelled = false;

    const probeUrl =
      movie.source === 'local-server' && movie.relativePath
        ? `/api/probe?file=${encodeURIComponent(movie.relativePath)}`
        : `/api/probe?githubUrl=${encodeURIComponent(movie.downloadUrl)}&filename=${encodeURIComponent(movie.filename)}`;

    fetch(probeUrl)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: MediaProbeInfo | null) => {
        if (cancelled || !data) return;
        setProbeInfo(data);
        if (data.needsTranscode && data.hasFfmpeg && playbackModeRef.current === 'direct') {
          pendingAutoPlayRef.current =
            pendingAutoPlayRef.current || !videoRef.current?.paused || shouldAutoPlay;
          setPlaybackMode('auto');
          setAutoSwitchedNotice(
            `Phát hiện codec ${[data.videoCodec, data.audioCodec].filter(Boolean).join('/').toUpperCase()} — tự động chuyển sang luồng WebM (VP8/Opus) tương thích mọi trình duyệt.`
          );
          setReloadNonce((n) => n + 1);
        } else if (
          data.videoCodec === 'av1' &&
          !data.hasFfmpeg &&
          videoRef.current?.canPlayType('video/mp4; codecs="av01.0.04M.08"') === ''
        ) {
          setAutoSwitchedNotice(
            'Video dùng chuẩn nén AV1 — cần cài AV1 Video Extension (Microsoft Store) hoặc FFmpeg trên máy để giải mã.'
          );
        }
      })
      .catch(() => {
        // Probe is best-effort enhancement
      });

    return () => {
      cancelled = true;
    };
  }, [movie.id, movie.source, movie.relativePath, movie.downloadUrl, movie.filename]);

  // Compute effective stream URL
  const effectiveSrc = useMemo(() => {
    if (movie.source === 'browser-file') {
      return movie.streamUrl;
    }

    if (playbackMode !== 'direct' && hasFfmpeg) {
      const params = new URLSearchParams();
      if (movie.source === 'local-server' && movie.relativePath) {
        params.set('file', movie.relativePath);
      } else {
        params.set('githubUrl', movie.downloadUrl);
        params.set('filename', movie.filename);
      }
      if (streamOffset > 0) {
        params.set('start', streamOffset.toFixed(2));
      }
      params.set('mode', playbackMode);
      return `/api/transcode?${params.toString()}`;
    }

    return useDirectFallback ? movie.downloadUrl : movie.streamUrl;
  }, [movie, playbackMode, hasFfmpeg, streamOffset, useDirectFallback]);

  const isTranscodeStream = movie.source !== 'browser-file' && playbackMode !== 'direct';
  const duration =
    probeInfo && probeInfo.duration > 0
      ? probeInfo.duration
      : rawDuration > 0
      ? rawDuration + (isTranscodeStream ? streamOffset : 0)
      : 0;
  const currentTime = isTranscodeStream ? streamOffset + rawTime : rawTime;

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const tracks = video.textTracks;
    for (let i = 0; i < tracks.length; i++) {
      tracks[i].mode = i === activeSubIdx ? 'showing' : 'hidden';
    }
  }, [activeSubIdx, movie.id, reloadNonce]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const revealControls = () => {
    setShowControls(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    if (isPlaying) {
      hideTimerRef.current = window.setTimeout(() => {
        setShowControls(false);
        setShowSubMenu(false);
        setShowSpeedMenu(false);
        setShowModeMenu(false);
      }, 2600);
    }
  };

  useEffect(() => {
    revealControls();
    return () => {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    };
  }, [isPlaying]);

  const togglePlay = (withFlash = false) => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      video.play().catch(() => {});
      if (withFlash) triggerCenterFlash('play');
    } else {
      video.pause();
      if (withFlash) triggerCenterFlash('pause');
    }
  };

  const seekToTime = (targetSeconds: number) => {
    const clamped = Math.max(
      0,
      duration > 0 ? Math.min(duration - 0.5, targetSeconds) : targetSeconds
    );
    if (isTranscodeStream) {
      setStreamOffset(clamped);
      setRawTime(0);
      setShouldAutoPlay(true);
      setReloadNonce((n) => n + 1);
      return;
    }
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = clamped;
    setRawTime(clamped);
  };

  const seekBy = (delta: number, showVisual = true) => {
    seekToTime(currentTime + delta);
    if (showVisual) {
      triggerSeekFeedback(delta < 0 ? 'left' : 'right', `${delta < 0 ? '-' : '+'}${Math.abs(delta)}s`);
    }
  };

  const handleVideoSurfaceClick = () => {
    if (clickTimerRef.current) window.clearTimeout(clickTimerRef.current);
    clickTimerRef.current = window.setTimeout(() => {
      togglePlay(true);
    }, 210);
  };

  const handleVideoSurfaceDoubleClick = (e: React.MouseEvent<HTMLVideoElement>) => {
    if (clickTimerRef.current) {
      window.clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / rect.width;
    if (relX < 0.34) {
      seekBy(-10, true);
    } else if (relX > 0.66) {
      seekBy(10, true);
    } else {
      toggleFullscreen();
    }
  };

  const handleSeekBar = (e: React.ChangeEvent<HTMLInputElement>) => {
    seekToTime(Number(e.target.value));
  };

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = Number(e.target.value);
    setVolume(val);
    setIsMuted(val === 0);
    if (videoRef.current) {
      videoRef.current.volume = val;
      videoRef.current.muted = val === 0;
    }
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    video.muted = nextMuted;
  };

  const handleSpeedChange = (speed: number) => {
    setPlaybackRate(speed);
    setShowSpeedMenu(false);
    if (videoRef.current) {
      videoRef.current.playbackRate = speed;
    }
  };

  const handleModeChange = (mode: PlaybackMode) => {
    const currentPos = currentTime;
    setShowModeMenu(false);
    setErrorMsg(null);
    setPlaybackMode(mode);
    if (mode !== 'direct') {
      setStreamOffset(currentPos);
      setRawTime(0);
      setAutoSwitchedNotice(
        mode === 'full'
          ? 'Chế độ giải mã WebM (VP8/Opus) toàn phần — tương thích mọi trình duyệt.'
          : 'Chế độ tương thích FFmpeg đang hoạt động.'
      );
    } else {
      setStreamOffset(0);
      setAutoSwitchedNotice(null);
    }
    setShouldAutoPlay(isPlaying);
    setReloadNonce((n) => n + 1);
  };

  const toggleFullscreen = () => {
    const el = containerRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      el.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  };

  const togglePiP = async () => {
    const video = videoRef.current;
    if (!video) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (document.pictureInPictureEnabled) {
        await video.requestPictureInPicture();
      }
    } catch {
      // Ignore PiP rejection
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    const key = e.key.toLowerCase();

    if (e.key === ' ' || key === 'k') {
      e.preventDefault();
      togglePlay(true);
    } else if (e.key === 'ArrowLeft' || key === 'j') {
      e.preventDefault();
      seekBy(-10, true);
    } else if (e.key === 'ArrowRight' || key === 'l') {
      e.preventDefault();
      seekBy(10, true);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const nextVol = Math.min(1, volume + 0.1);
      setVolume(nextVol);
      setIsMuted(false);
      if (videoRef.current) {
        videoRef.current.volume = nextVol;
        videoRef.current.muted = false;
      }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      const nextVol = Math.max(0, volume - 0.1);
      setVolume(nextVol);
      setIsMuted(nextVol === 0);
      if (videoRef.current) {
        videoRef.current.volume = nextVol;
        videoRef.current.muted = nextVol === 0;
      }
    } else if (key === 'f') {
      e.preventDefault();
      toggleFullscreen();
    } else if (key === 'm') {
      e.preventDefault();
      toggleMute();
    } else if (key === 't' && onToggleTheaterMode) {
      e.preventDefault();
      onToggleTheaterMode();
    } else if (key === 'n' && nextMovie) {
      e.preventDefault();
      selectWithAutoPlay(nextMovie);
    } else if (key === 'p' && prevMovie) {
      e.preventDefault();
      selectWithAutoPlay(prevMovie);
    } else if (/^[0-9]$/.test(e.key) && duration > 0) {
      e.preventDefault();
      seekToTime((Number(e.key) / 10) * duration);
    }
  };

  const handleLoadedMetadata = () => {
    const video = videoRef.current;
    if (!video) return;
    setRawDuration(Number.isFinite(video.duration) ? video.duration : 0);
    video.playbackRate = playbackRate;
    video.volume = volume;
    video.muted = isMuted;

    const saved = watchProgress[movie.id];
    const totalDur = probeInfo?.duration || (Number.isFinite(video.duration) ? video.duration : 0);
    if (!hasResumed && saved && saved.currentTime > 5 && (!totalDur || saved.currentTime < totalDur - 10)) {
      setHasResumed(true);
      if (isTranscodeStream) {
        if (Math.abs(streamOffset - saved.currentTime) > 2) {
          setStreamOffset(saved.currentTime);
          setRawTime(0);
          setShouldAutoPlay(true);
          setReloadNonce((n) => n + 1);
          return;
        }
      } else {
        video.currentTime = saved.currentTime;
        setRawTime(saved.currentTime);
      }
    }

    if (shouldAutoPlay || pendingAutoPlayRef.current) {
      pendingAutoPlayRef.current = false;
      setShouldAutoPlay(false);
      video.play().catch(() => {});
    }

    const tracks = video.textTracks;
    for (let i = 0; i < tracks.length; i++) {
      tracks[i].mode = i === activeSubIdx ? 'showing' : 'hidden';
    }
  };

  const handleTimeUpdate = () => {
    const video = videoRef.current;
    if (!video) return;
    const t = video.currentTime;
    setRawTime(t);
    if (video.buffered.length > 0) {
      const end = video.buffered.end(video.buffered.length - 1);
      setBufferedEnd(isTranscodeStream ? streamOffset + end : end);
    }
    const effective = isTranscodeStream ? streamOffset + t : t;
    if (Math.floor(effective) % 3 === 0 && duration > 0) {
      onSaveProgress(movie.id, effective, duration);
    }
  };

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const bufferedPct = duration > 0 ? Math.min(100, (bufferedEnd / duration) * 100) : 0;

  return (
    <section className="w-full space-y-4">
      {/* YouTube-style Video Stage */}
      <div
        ref={containerRef}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        onMouseMove={revealControls}
        onMouseLeave={() => isPlaying && setShowControls(false)}
        className={`relative w-full aspect-video bg-black overflow-hidden border border-zinc-800/80 shadow-[0_24px_80px_-24px_rgba(0,0,0,0.95)] focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 group select-none ${
          isTheaterMode ? 'max-h-[82vh] rounded-xl sm:rounded-2xl' : 'max-h-[75vh] rounded-xl sm:rounded-2xl'
        }`}
      >
        <video
          ref={videoRef}
          key={`${playbackMode}-${useDirectFallback ? 'direct' : 'proxy'}-${reloadNonce}`}
          src={effectiveSrc}
          poster={movie.posterUrl || undefined}
          autoPlay={shouldAutoPlay}
          playsInline
          preload="auto"
          onClick={handleVideoSurfaceClick}
          onDoubleClick={handleVideoSurfaceDoubleClick}
          onPlay={() => {
            pendingAutoPlayRef.current = false;
            setIsPlaying(true);
            setIsBuffering(false);
          }}
          onWaiting={() => setIsBuffering(true)}
          onCanPlay={() => {
            setIsBuffering(false);
            if (pendingAutoPlayRef.current && videoRef.current?.paused) {
              pendingAutoPlayRef.current = false;
              setShouldAutoPlay(false);
              videoRef.current.play().catch(() => {});
            }
          }}
          onPause={() => {
            setIsPlaying(false);
            if (duration > 0) {
              onSaveProgress(movie.id, currentTime, duration);
            }
          }}
          onLoadedMetadata={handleLoadedMetadata}
          onTimeUpdate={handleTimeUpdate}
          onEnded={() => {
            setIsPlaying(false);
            if (duration > 0) {
              onSaveProgress(movie.id, 0, duration);
            }
            if (autoPlayNext && nextMovie) {
              selectWithAutoPlay(nextMovie);
            }
          }}
          onError={(e) => {
            setIsBuffering(false);
            if (movie.source !== 'browser-file' && hasFfmpeg && playbackMode === 'direct') {
              pendingAutoPlayRef.current = true;
              setPlaybackMode('auto');
              setAutoSwitchedNotice(
                `Định dạng ${movie.ext} cần giải mã lại — đã tự động chuyển sang luồng FFmpeg tương thích.`
              );
              setShouldAutoPlay(true);
              setReloadNonce((n) => n + 1);
              return;
            }
            if (movie.source !== 'browser-file' && hasFfmpeg && playbackMode === 'auto') {
              pendingAutoPlayRef.current = true;
              setPlaybackMode('full');
              setAutoSwitchedNotice(
                'Đang chuyển sang luồng WebM (VP8/Opus) toàn phần để đảm bảo tương thích...'
              );
              setShouldAutoPlay(true);
              setReloadNonce((n) => n + 1);
              return;
            }
            if (movie.source === 'github' && !useDirectFallback) {
              pendingAutoPlayRef.current = true;
              setUseDirectFallback(true);
              setPlaybackMode('direct');
              setAutoSwitchedNotice('Đang thử phát trực tiếp từ CDN gốc của GitHub...');
              setShouldAutoPlay(true);
              setReloadNonce((n) => n + 1);
              return;
            }

            const mediaErr = e.currentTarget.error;
            const codeDetail = mediaErr
              ? ` (Mã lỗi ${mediaErr.code}${mediaErr.message ? `: ${mediaErr.message}` : ''})`
              : '';
            const isAv1 = probeInfo?.videoCodec === 'av1';
            setErrorMsg(
              isAv1 && !hasFfmpeg
                ? `Video này dùng chuẩn nén AV1 và máy chủ hiện chưa cài FFmpeg${codeDetail}. Trên Windows, bạn có thể cài miễn phí "AV1 Video Extension" từ Microsoft Store hoặc cài FFmpeg để CineGit tự chuyển sang H.264.`
                : movie.source === 'browser-file'
                ? `Trình duyệt không giải mã trực tiếp được định dạng ${movie.ext}${codeDetail}. Bạn có thể tải file lên Server để FFmpeg chuyển mã trực tiếp mọi định dạng.`
                : `Không thể phát ${movie.ext}${codeDetail}. Bạn có thể thử phát lại, đổi chế độ phát hoặc tải file gốc về máy.`
            );
          }}
          className="w-full h-full object-contain bg-black cursor-pointer"
        >
          {movie.subtitles.map((sub, idx) => (
            <track
              key={sub.url}
              kind="subtitles"
              src={sub.url}
              srcLang={sub.lang}
              label={sub.label}
              default={idx === 0}
            />
          ))}
        </video>

        {/* Top subtle bar (only shows on hover/pause cleanly like YouTube) */}
        <div
          className={`absolute inset-x-0 top-0 p-3 sm:p-4 bg-gradient-to-b from-black/75 via-black/30 to-transparent flex items-center justify-between gap-4 transition-opacity duration-200 pointer-events-none ${
            showControls || !isPlaying ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-medium text-white/95 truncate">
              {movie.name}
            </h2>
          </div>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Quay về trang chủ"
              title="Quay về trang chủ"
              className="pointer-events-auto p-1.5 rounded-full bg-black/60 hover:bg-zinc-800 text-zinc-200 transition-colors cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Double-tap / Keyboard -10s / +10s Seek Visual Feedback */}
        {seekFeedback && (
          <div
            key={seekFeedback.key}
            className={`absolute inset-y-0 ${
              seekFeedback.side === 'left' ? 'left-0 w-1/3' : 'right-0 w-1/3'
            } flex flex-col items-center justify-center pointer-events-none bg-white/[0.06]`}
          >
            <div className="px-4 py-2.5 rounded-full bg-black/70 text-white flex items-center gap-2 text-sm font-semibold shadow-xl">
              {seekFeedback.side === 'left' ? (
                <RotateCcw className="w-5 h-5" />
              ) : (
                <RotateCw className="w-5 h-5" />
              )}
              <span>{seekFeedback.label}</span>
            </div>
          </div>
        )}

        {/* Brief Play/Pause Feedback Flash */}
        {centerFlash && !errorMsg && (
          <div
            key={centerFlash.key}
            className="absolute inset-0 flex items-center justify-center pointer-events-none"
          >
            <div className="w-14 h-14 rounded-full bg-black/65 text-white flex items-center justify-center">
              {centerFlash.type === 'play' ? (
                <Play className="w-6 h-6 fill-current ml-0.5" />
              ) : (
                <Pause className="w-6 h-6 fill-current" />
              )}
            </div>
          </div>
        )}

        {/* Buffering indicator */}
        {isBuffering && !errorMsg && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div className="p-3.5 rounded-full bg-black/75 text-white">
              <Loader2 className="w-7 h-7 animate-spin" />
            </div>
          </div>
        )}

        {/* Audio track cover stage when playing MP3/M4A/FLAC/WAV/AAC/OPUS */}
        {['MP3', 'M4A', 'WAV', 'FLAC', 'AAC', 'OPUS'].includes(movie.ext) && !errorMsg && (
          <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none gap-3 pb-10">
            <div className="w-24 h-24 rounded-full bg-zinc-900/90 border border-zinc-800 flex items-center justify-center shadow-2xl">
              <Music className={`w-10 h-10 text-rose-500 ${isPlaying ? 'animate-pulse' : ''}`} />
            </div>
            <p className="text-xs font-mono uppercase tracking-widest text-zinc-400">
              {movie.ext} Audio Stream
            </p>
          </div>
        )}

        {/* Center play button when paused and no error */}
        {!isPlaying && !isBuffering && !errorMsg && (
          <button
            type="button"
            onClick={() => togglePlay(false)}
            aria-label="Phát video"
            className="absolute inset-0 m-auto w-16 h-16 rounded-full bg-rose-600/95 hover:bg-rose-500 text-white flex items-center justify-center shadow-[0_12px_36px_rgba(225,29,72,0.45)] transition-transform duration-150 hover:scale-105 cursor-pointer"
          >
            <Play className="w-7 h-7 fill-current ml-0.5" />
          </button>
        )}

        {/* Playback error overlay */}
        {errorMsg && (
          <div className="absolute inset-0 bg-zinc-950/95 flex flex-col items-center justify-center p-6 text-center z-20">
            <p className="text-sm sm:text-base text-zinc-200 max-w-lg mb-5 leading-relaxed">
              {errorMsg}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  setShouldAutoPlay(true);
                  setReloadNonce((n) => n + 1);
                }}
                className="px-4 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-sm font-medium transition-colors cursor-pointer"
              >
                Thử phát lại
              </button>
              {movie.source !== 'browser-file' && hasFfmpeg && (
                <button
                  type="button"
                  onClick={() => {
                    setErrorMsg(null);
                    setUseDirectFallback(false);
                    setPlaybackMode('full');
                    setShouldAutoPlay(true);
                    setReloadNonce((n) => n + 1);
                  }}
                  className="px-4 py-2 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-zinc-200 text-sm font-medium transition-colors cursor-pointer"
                >
                  Giải mã FFmpeg
                </button>
              )}
              {movie.source === 'browser-file' && onUploadToServerForTranscode && (
                <button
                  type="button"
                  onClick={onUploadToServerForTranscode}
                  className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-sm font-medium transition-colors cursor-pointer"
                >
                  Tải lên Server để giải mã
                </button>
              )}
              {movie.source === 'github' && !useDirectFallback && (
                <button
                  type="button"
                  onClick={() => {
                    setErrorMsg(null);
                    setPlaybackMode('direct');
                    setUseDirectFallback(true);
                    setShouldAutoPlay(true);
                    setReloadNonce((n) => n + 1);
                  }}
                  className="px-4 py-2 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-zinc-200 text-sm font-medium transition-colors cursor-pointer"
                >
                  Thử link gốc GitHub
                </button>
              )}
              <a
                href={movie.downloadUrl}
                download={movie.filename}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-sm font-medium transition-colors"
              >
                <Download className="w-4 h-4" />
                Tải file về máy
              </a>
            </div>
          </div>
        )}

        {/* YouTube-style Bottom Controls */}
        <div
          className={`absolute inset-x-0 bottom-0 px-3 sm:px-4 pb-2.5 pt-14 bg-gradient-to-t from-black/90 via-black/55 to-transparent transition-opacity duration-200 ${
            showControls || !isPlaying ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          {/* Scrubber Bar with Hover Timestamp */}
          <div
            ref={seekBarRef}
            onMouseMove={(e) => {
              if (!seekBarRef.current || duration <= 0) return;
              const rect = seekBarRef.current.getBoundingClientRect();
              const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
              setHoverSeek({ pct: pct * 100, time: pct * duration });
            }}
            onMouseLeave={() => setHoverSeek(null)}
            className="relative flex items-center h-4 mb-1.5 group/bar"
          >
            {hoverSeek && (
              <div
                className="absolute -top-7 -translate-x-1/2 px-2 py-0.5 rounded bg-zinc-900/95 border border-zinc-700/80 text-[11px] font-mono tabular-nums text-zinc-100 pointer-events-none whitespace-nowrap shadow-lg"
                style={{ left: `${hoverSeek.pct}%` }}
              >
                {formatTime(hoverSeek.time)}
              </div>
            )}
            <div className="absolute inset-x-0 h-[3px] group-hover/bar:h-[5px] transition-[height] bg-white/25 rounded-full overflow-hidden pointer-events-none">
              <div
                className="h-full bg-white/45"
                style={{ width: `${bufferedPct}%` }}
              />
            </div>
            <div
              className="absolute left-0 h-[3px] group-hover/bar:h-[5px] transition-[height] bg-rose-600 rounded-full pointer-events-none"
              style={{ width: `${progressPct}%` }}
            />
            <input
              type="range"
              min={0}
              max={duration || 0}
              step={0.1}
              value={currentTime}
              onChange={handleSeekBar}
              aria-label="Tua thời gian video"
              className="cinema-slider relative z-10 w-full h-4"
            />
          </div>

          <div className="flex items-center justify-between gap-2 flex-wrap sm:flex-nowrap">
            {/* Left controls */}
            <div className="flex items-center gap-0.5 sm:gap-1">
              {prevMovie && (
                <button
                  type="button"
                  onClick={() => selectWithAutoPlay(prevMovie)}
                  title={`Video trước (P): ${prevMovie.name}`}
                  aria-label="Video trước"
                  className="hidden sm:inline-flex p-2 rounded-full text-zinc-200 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
              )}

              <button
                type="button"
                onClick={() => togglePlay(false)}
                aria-label={isPlaying ? 'Tạm dừng (K)' : 'Phát (K)'}
                title={isPlaying ? 'Tạm dừng (K)' : 'Phát (K)'}
                className="p-2 rounded-full text-white hover:bg-white/10 transition-colors cursor-pointer"
              >
                {isPlaying ? <Pause className="w-5 h-5 fill-current" /> : <Play className="w-5 h-5 fill-current" />}
              </button>

              {nextMovie && (
                <button
                  type="button"
                  onClick={() => selectWithAutoPlay(nextMovie)}
                  title={`Video tiếp theo (N): ${nextMovie.name}`}
                  aria-label="Video tiếp theo"
                  className="p-2 rounded-full text-zinc-200 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              )}

              <button
                type="button"
                onClick={() => seekBy(-10, true)}
                aria-label="Tua lùi 10 giây"
                title="Tua lùi 10s (J / ←)"
                className="hidden sm:inline-flex p-2 rounded-full text-zinc-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => seekBy(10, true)}
                aria-label="Tua tới 10 giây"
                title="Tua tới 10s (L / →)"
                className="hidden sm:inline-flex p-2 rounded-full text-zinc-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              >
                <RotateCw className="w-4 h-4" />
              </button>

              {/* Volume */}
              <div className="flex items-center gap-1 ml-0.5 group/vol">
                <button
                  type="button"
                  onClick={toggleMute}
                  aria-label={isMuted ? 'Bật tiếng (M)' : 'Tắt tiếng (M)'}
                  title={isMuted ? 'Bật tiếng (M)' : 'Tắt tiếng (M)'}
                  className="p-2 rounded-full text-zinc-200 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                >
                  {isMuted || volume === 0 ? (
                    <VolumeX className="w-4 h-4" />
                  ) : (
                    <Volume2 className="w-4 h-4" />
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={isMuted ? 0 : volume}
                  onChange={handleVolumeChange}
                  aria-label="Âm lượng"
                  className="cinema-slider hidden sm:block w-16 group-hover/vol:w-20 transition-[width] bg-zinc-700/70 rounded-full h-1"
                />
              </div>

              {/* Timestamp */}
              <div className="ml-2 text-xs font-mono tabular-nums text-zinc-100 whitespace-nowrap">
                <span>{formatTime(currentTime)}</span>
                <span className="text-zinc-400 mx-1">/</span>
                <span className="text-zinc-300">{formatTime(duration)}</span>
              </div>
            </div>

            {/* Right controls */}
            <div className="flex items-center gap-0.5 sm:gap-1 relative">
              {playlist.length > 1 && (
                <button
                  type="button"
                  onClick={toggleAutoPlayNext}
                  title={
                    autoPlayNext
                      ? 'Đang bật: Tự động phát video tiếp theo'
                      : 'Đang tắt: Tự động phát video tiếp theo'
                  }
                  aria-pressed={autoPlayNext}
                  className={`hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    autoPlayNext
                      ? 'text-rose-400 hover:bg-white/10'
                      : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/10'
                  }`}
                >
                  <ListVideo className="w-3.5 h-3.5" />
                  Tự phát
                </button>
              )}

              {movie.source !== 'browser-file' && hasFfmpeg && (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setShowModeMenu((v) => !v);
                      setShowSubMenu(false);
                      setShowSpeedMenu(false);
                    }}
                    title="Chế độ giải mã video & âm thanh"
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      playbackMode !== 'direct'
                        ? 'text-rose-400 hover:bg-white/10'
                        : 'text-zinc-300 hover:text-white hover:bg-white/10'
                    }`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">
                      {playbackMode === 'direct'
                        ? 'Gốc'
                        : playbackMode === 'auto'
                        ? 'Tương thích'
                        : 'Giải mã full'}
                    </span>
                  </button>
                  {showModeMenu && (
                    <div className="absolute right-0 bottom-11 w-56 bg-zinc-900/95 border border-zinc-800 rounded-xl py-1 shadow-2xl z-30">
                      <button
                        type="button"
                        onClick={() => handleModeChange('direct')}
                        className={`w-full text-left px-3 py-2 text-xs transition-colors cursor-pointer ${
                          playbackMode === 'direct'
                            ? 'text-rose-400 font-semibold bg-zinc-800/60'
                            : 'text-zinc-300 hover:bg-zinc-800'
                        }`}
                      >
                        Luồng gốc (HTTP Range 206)
                      </button>
                      <button
                        type="button"
                        onClick={() => handleModeChange('auto')}
                        className={`w-full text-left px-3 py-2 text-xs transition-colors cursor-pointer ${
                          playbackMode === 'auto'
                            ? 'text-rose-400 font-semibold bg-zinc-800/60'
                            : 'text-zinc-300 hover:bg-zinc-800'
                        }`}
                      >
                        Tương thích (Sửa tiếng/MKV/AVI)
                      </button>
                      <button
                        type="button"
                        onClick={() => handleModeChange('full')}
                        className={`w-full text-left px-3 py-2 text-xs transition-colors cursor-pointer ${
                          playbackMode === 'full'
                            ? 'text-rose-400 font-semibold bg-zinc-800/60'
                            : 'text-zinc-300 hover:bg-zinc-800'
                        }`}
                      >
                        Giải mã WebM toàn phần (VP8/Opus)
                      </button>
                    </div>
                  )}
                </div>
              )}

              {movie.subtitles.length > 0 && (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setShowSubMenu((v) => !v);
                      setShowSpeedMenu(false);
                      setShowModeMenu(false);
                    }}
                    aria-label="Phụ đề"
                    title="Phụ đề"
                    className={`p-2 rounded-full transition-colors cursor-pointer ${
                      activeSubIdx >= 0
                        ? 'text-rose-400 hover:bg-white/10'
                        : 'text-zinc-300 hover:text-white hover:bg-white/10'
                    }`}
                  >
                    <Subtitles className="w-4 h-4" />
                  </button>
                  {showSubMenu && (
                    <div className="absolute right-0 bottom-11 w-52 bg-zinc-900/95 border border-zinc-800 rounded-xl py-1 shadow-2xl z-30">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveSubIdx(-1);
                          setShowSubMenu(false);
                        }}
                        className={`w-full text-left px-3 py-2 text-xs transition-colors cursor-pointer ${
                          activeSubIdx === -1
                            ? 'text-rose-400 font-semibold bg-zinc-800/60'
                            : 'text-zinc-300 hover:bg-zinc-800'
                        }`}
                      >
                        Tắt phụ đề
                      </button>
                      {movie.subtitles.map((sub, idx) => (
                        <button
                          key={sub.url}
                          type="button"
                          onClick={() => {
                            setActiveSubIdx(idx);
                            setShowSubMenu(false);
                          }}
                          className={`w-full text-left px-3 py-2 text-xs transition-colors cursor-pointer truncate ${
                            activeSubIdx === idx
                              ? 'text-rose-400 font-semibold bg-zinc-800/60'
                              : 'text-zinc-300 hover:bg-zinc-800'
                          }`}
                        >
                          {sub.label} ({sub.ext.replace('.', '').toUpperCase()})
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setShowSpeedMenu((v) => !v);
                    setShowSubMenu(false);
                    setShowModeMenu(false);
                  }}
                  title="Tốc độ phát"
                  className="px-2.5 py-1.5 rounded-full text-xs font-mono tabular-nums text-zinc-200 hover:bg-white/10 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {playbackRate}x
                </button>
                {showSpeedMenu && (
                  <div className="absolute right-0 bottom-11 w-24 bg-zinc-900/95 border border-zinc-800 rounded-xl py-1 shadow-2xl z-30">
                    {SPEEDS.map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => handleSpeedChange(s)}
                        className={`w-full text-left px-3 py-1.5 text-xs font-mono tabular-nums transition-colors cursor-pointer ${
                          playbackRate === s
                            ? 'text-rose-400 font-semibold bg-zinc-800/60'
                            : 'text-zinc-300 hover:bg-zinc-800'
                        }`}
                      >
                        {s}x
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={togglePiP}
                aria-label="Hình trong hình"
                title="Thu nhỏ nổi (PiP)"
                className="hidden sm:inline-flex p-2 rounded-full text-zinc-200 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              >
                <PictureInPicture2 className="w-4 h-4" />
              </button>

              {onToggleTheaterMode && !isFullscreen && (
                <button
                  type="button"
                  onClick={onToggleTheaterMode}
                  aria-label={isTheaterMode ? 'Chế độ mặc định' : 'Chế độ rạp chiếu'}
                  title={isTheaterMode ? 'Chế độ mặc định (T)' : 'Chế độ rạp chiếu (T)'}
                  className={`hidden lg:inline-flex p-2 rounded-full transition-colors cursor-pointer ${
                    isTheaterMode
                      ? 'text-rose-400 hover:bg-white/10'
                      : 'text-zinc-200 hover:text-white hover:bg-white/10'
                  }`}
                >
                  <RectangleHorizontal className="w-4 h-4" />
                </button>
              )}

              <button
                type="button"
                onClick={toggleFullscreen}
                aria-label={isFullscreen ? 'Thoát toàn màn hình' : 'Toàn màn hình'}
                title="Toàn màn hình (F)"
                className="p-2 rounded-full text-zinc-200 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              >
                {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* YouTube-style Watch Header & Action Row */}
      <div className="space-y-3">
        <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight leading-snug">
          {movie.name}
        </h1>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          {/* Source / Folder Identity */}
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-full bg-zinc-800 flex items-center justify-center text-sm font-bold text-zinc-100 shrink-0">
              {movie.folder.charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-zinc-100 truncate">
                {movie.folder}
              </div>
              <div className="text-xs text-zinc-400 font-mono tabular-nums truncate">
                {movie.ext} · {formatBytes(movie.size)}
                {probeInfo?.width && probeInfo?.height
                  ? ` · ${probeInfo.width}×${probeInfo.height}`
                  : ''}
              </div>
            </div>
          </div>

          {/* Horizontal YouTube Action Buttons */}
          <div className="flex items-center gap-2 flex-wrap">
            {prevMovie && (
              <button
                type="button"
                onClick={() => selectWithAutoPlay(prevMovie)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-200 transition-colors cursor-pointer whitespace-nowrap"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Video trước
              </button>
            )}
            {nextMovie && (
              <button
                type="button"
                onClick={() => selectWithAutoPlay(nextMovie)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-100 transition-colors cursor-pointer whitespace-nowrap"
              >
                Tiếp theo
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            )}
            {onToggleTheaterMode && (
              <button
                type="button"
                onClick={onToggleTheaterMode}
                className={`hidden lg:inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  isTheaterMode
                    ? 'bg-zinc-800 border-zinc-700 text-white'
                    : 'bg-zinc-900 hover:bg-zinc-800 border-zinc-800 text-zinc-200'
                }`}
              >
                <RectangleHorizontal className="w-3.5 h-3.5" />
                {isTheaterMode ? 'Thu gọn rạp' : 'Chế độ rạp'}
              </button>
            )}
            <a
              href={movie.downloadUrl}
              download={movie.filename}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-100 transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Tải xuống
            </a>
          </div>
        </div>

        {/* YouTube-style Expandable Description Box */}
        <div
          onClick={() => setDescExpanded((v) => !v)}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setDescExpanded((v) => !v);
            }
          }}
          className="bg-[#121216] hover:bg-[#17171C] border border-zinc-800/80 rounded-xl p-3.5 sm:p-4 transition-colors cursor-pointer text-left space-y-2"
        >
          <div className="flex items-center justify-between gap-3 text-xs text-zinc-300 font-medium">
            <span className="truncate font-mono text-zinc-200">
              {movie.filename}
              {probeInfo?.videoCodec
                ? ` · ${[probeInfo.videoCodec, probeInfo.audioCodec].filter(Boolean).join('/').toUpperCase()}`
                : ''}
              {movie.subtitles.length > 0 ? ` · ${movie.subtitles.length} phụ đề` : ''}
            </span>
            <span className="inline-flex items-center gap-1 text-zinc-400 shrink-0">
              {descExpanded ? 'Thu gọn' : 'Xem thêm'}
              {descExpanded ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </span>
          </div>

          {autoSwitchedNotice && (
            <p className="text-xs text-rose-300">{autoSwitchedNotice}</p>
          )}

          {descExpanded && (
            <div className="pt-2 border-t border-zinc-800/70 space-y-1.5 text-xs text-zinc-400">
              <p>
                Phím tắt trình phát: <span className="text-zinc-200">Space / K</span> Phát hoặc tạm dừng ·{' '}
                <span className="text-zinc-200">J / L</span> hoặc <span className="text-zinc-200">← / →</span> Tua 10 giây ·{' '}
                <span className="text-zinc-200">T</span> Chế độ rạp · <span className="text-zinc-200">F</span> Toàn màn hình ·{' '}
                <span className="text-zinc-200">N / P</span> Video tiếp theo hoặc trước · <span className="text-zinc-200">0–9</span> Nhảy nhanh theo phần trăm.
              </p>
              <p>Nhấn đúp vào nửa trái hoặc nửa phải video để tua nhanh -10s / +10s.</p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
