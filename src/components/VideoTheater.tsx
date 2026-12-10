import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  Subtitles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { PlayableMovie, WatchProgressMap } from '../types/movie';
import { formatBytes, formatTime } from '../utils/format';

interface VideoTheaterProps {
  movie: PlayableMovie;
  playlist: PlayableMovie[];
  watchProgress: WatchProgressMap;
  onSaveProgress: (movieId: string, currentTime: number, duration: number) => void;
  onSelectMovie: (movie: PlayableMovie) => void;
  onClose?: () => void;
}

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

export const VideoTheater: React.FC<VideoTheaterProps> = ({
  movie,
  playlist,
  watchProgress,
  onSaveProgress,
  onSelectMovie,
  onClose,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hideTimerRef = useRef<number | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [activeSubIdx, setActiveSubIdx] = useState<number>(movie.subtitles.length > 0 ? 0 : -1);
  const [showSubMenu, setShowSubMenu] = useState(false);
  const [showSpeedMenu, setShowSpeedMenu] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [hasResumed, setHasResumed] = useState(false);
  const [useDirectFallback, setUseDirectFallback] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  const currentIdx = playlist.findIndex((m) => m.id === movie.id);
  const prevMovie = currentIdx > 0 ? playlist[currentIdx - 1] : null;
  const nextMovie = currentIdx >= 0 && currentIdx < playlist.length - 1 ? playlist[currentIdx + 1] : null;

  useEffect(() => {
    setErrorMsg(null);
    setCurrentTime(0);
    setDuration(0);
    setBufferedEnd(0);
    setIsPlaying(false);
    setHasResumed(false);
    setUseDirectFallback(false);
    setReloadNonce(0);
    setActiveSubIdx(movie.subtitles.length > 0 ? 0 : -1);
    setShowSubMenu(false);
    setShowSpeedMenu(false);
  }, [movie.id, movie.subtitles.length]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const tracks = video.textTracks;
    for (let i = 0; i < tracks.length; i++) {
      tracks[i].mode = i === activeSubIdx ? 'showing' : 'hidden';
    }
  }, [activeSubIdx, movie.id]);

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
      }, 2800);
    }
  };

  useEffect(() => {
    revealControls();
    return () => {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    };
  }, [isPlaying]);

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      video.play().catch(() => {});
    } else {
      video.pause();
    }
  };

  const seekBy = (delta: number) => {
    const video = videoRef.current;
    if (!video) return;
    const next = Math.max(0, Math.min(video.duration || 0, video.currentTime + delta));
    video.currentTime = next;
    setCurrentTime(next);
  };

  const handleSeekBar = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = Number(e.target.value);
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = val;
    setCurrentTime(val);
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
    if (e.target instanceof HTMLInputElement) return;
    if (e.key === ' ' || e.key.toLowerCase() === 'k') {
      e.preventDefault();
      togglePlay();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      seekBy(-10);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      seekBy(10);
    } else if (e.key.toLowerCase() === 'f') {
      e.preventDefault();
      toggleFullscreen();
    } else if (e.key.toLowerCase() === 'm') {
      e.preventDefault();
      toggleMute();
    }
  };

  const handleLoadedMetadata = () => {
    const video = videoRef.current;
    if (!video) return;
    setDuration(video.duration || 0);
    video.playbackRate = playbackRate;

    const saved = watchProgress[movie.id];
    if (!hasResumed && saved && saved.currentTime > 5 && saved.currentTime < (video.duration || 0) - 10) {
      video.currentTime = saved.currentTime;
      setCurrentTime(saved.currentTime);
      setHasResumed(true);
    }

    // Re-sync text track mode
    const tracks = video.textTracks;
    for (let i = 0; i < tracks.length; i++) {
      tracks[i].mode = i === activeSubIdx ? 'showing' : 'hidden';
    }
  };

  const handleTimeUpdate = () => {
    const video = videoRef.current;
    if (!video) return;
    setCurrentTime(video.currentTime);
    if (video.buffered.length > 0) {
      setBufferedEnd(video.buffered.end(video.buffered.length - 1));
    }
    if (Math.floor(video.currentTime) % 3 === 0 && video.duration > 0) {
      onSaveProgress(movie.id, video.currentTime, video.duration);
    }
  };

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const bufferedPct = duration > 0 ? Math.min(100, (bufferedEnd / duration) * 100) : 0;

  return (
    <section className="w-full space-y-4">
      <div
        ref={containerRef}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        onMouseMove={revealControls}
        onMouseLeave={() => isPlaying && setShowControls(false)}
        className="relative w-full aspect-video max-h-[76vh] bg-black rounded-xl overflow-hidden border border-zinc-800/90 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 group"
      >
        <video
          ref={videoRef}
          key={`${movie.id}-${useDirectFallback ? 'direct' : 'proxy'}-${reloadNonce}`}
          src={useDirectFallback ? movie.downloadUrl : movie.streamUrl}
          poster={movie.posterUrl || undefined}
          playsInline
          preload="metadata"
          onClick={togglePlay}
          onPlay={() => setIsPlaying(true)}
          onPause={() => {
            setIsPlaying(false);
            if (videoRef.current && videoRef.current.duration > 0) {
              onSaveProgress(movie.id, videoRef.current.currentTime, videoRef.current.duration);
            }
          }}
          onLoadedMetadata={handleLoadedMetadata}
          onTimeUpdate={handleTimeUpdate}
          onEnded={() => {
            setIsPlaying(false);
            if (nextMovie) onSelectMovie(nextMovie);
          }}
          onError={(e) => {
            const mediaErr = e.currentTarget.error;
            const codeDetail = mediaErr
              ? ` (Mã lỗi ${mediaErr.code}${mediaErr.message ? `: ${mediaErr.message}` : ''})`
              : '';
            setErrorMsg(
              `Không thể phát ${movie.ext}${codeDetail}. Bạn có thể thử phát lại, chuyển luồng trực tiếp hoặc tải file gốc về máy.`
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

        {/* Top gradient overlay with title & close button */}
        <div
          className={`absolute inset-x-0 top-0 p-4 sm:p-6 bg-gradient-to-b from-black/85 via-black/40 to-transparent flex items-start justify-between gap-4 transition-opacity duration-200 pointer-events-none ${
            showControls || !isPlaying ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <div className="min-w-0">
            <h2 className="text-base sm:text-xl font-semibold text-white truncate">
              {movie.name}
            </h2>
            <div className="flex items-center gap-2 text-xs text-zinc-300 mt-1 font-mono tabular-nums">
              <span>{movie.ext}</span>
              <span aria-hidden="true">·</span>
              <span>{formatBytes(movie.size)}</span>
              <span aria-hidden="true">·</span>
              <span className="truncate font-sans">{movie.folder}</span>
            </div>
          </div>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng trình phát"
              className="pointer-events-auto p-2 rounded-lg bg-zinc-900/80 hover:bg-zinc-800 text-zinc-200 border border-zinc-700/70 transition-colors cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Center play button when paused and no error */}
        {!isPlaying && !errorMsg && (
          <button
            type="button"
            onClick={togglePlay}
            aria-label="Phát phim"
            className="absolute inset-0 m-auto w-16 h-16 rounded-full bg-rose-600/95 hover:bg-rose-500 text-white flex items-center justify-center shadow-xl transition-transform duration-150 hover:scale-105 cursor-pointer"
          >
            <Play className="w-7 h-7 fill-current ml-0.5" />
          </button>
        )}

        {/* Playback error overlay */}
        {errorMsg && (
          <div className="absolute inset-0 bg-zinc-950/95 flex flex-col items-center justify-center p-6 text-center z-20">
            <p className="text-sm sm:text-base text-zinc-200 max-w-lg mb-5">{errorMsg}</p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  setReloadNonce((n) => n + 1);
                }}
                className="px-4 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-sm font-medium transition-colors cursor-pointer"
              >
                Thử phát lại
              </button>
              {movie.source === 'github' && !useDirectFallback && (
                <button
                  type="button"
                  onClick={() => {
                    setErrorMsg(null);
                    setUseDirectFallback(true);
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
                Tải file phim về máy
              </a>
            </div>
          </div>
        )}

        {/* Bottom controls bar */}
        <div
          className={`absolute inset-x-0 bottom-0 px-4 sm:px-6 pb-4 pt-12 bg-gradient-to-t from-black/90 via-black/60 to-transparent transition-opacity duration-200 ${
            showControls || !isPlaying ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          {/* Timeline scrubber */}
          <div className="relative flex items-center h-5 mb-2 group/bar">
            <div className="absolute inset-x-0 h-1 bg-zinc-700/70 rounded-full overflow-hidden pointer-events-none">
              <div
                className="h-full bg-zinc-500/70"
                style={{ width: `${bufferedPct}%` }}
              />
            </div>
            <div
              className="absolute left-0 h-1 bg-rose-500 rounded-full pointer-events-none"
              style={{ width: `${progressPct}%` }}
            />
            <input
              type="range"
              min={0}
              max={duration || 0}
              step={0.1}
              value={currentTime}
              onChange={handleSeekBar}
              aria-label="Tua thời gian phim"
              className="cinema-slider relative z-10 w-full h-5"
            />
          </div>

          <div className="flex items-center justify-between gap-3 flex-wrap sm:flex-nowrap">
            {/* Left controls */}
            <div className="flex items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={togglePlay}
                aria-label={isPlaying ? 'Tạm dừng' : 'Phát'}
                className="p-2 rounded-lg text-white hover:bg-white/10 transition-colors cursor-pointer"
              >
                {isPlaying ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5 fill-current" />}
              </button>

              <button
                type="button"
                onClick={() => seekBy(-10)}
                aria-label="Tua lùi 10 giây"
                title="Tua lùi 10s (←)"
                className="p-2 rounded-lg text-zinc-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => seekBy(10)}
                aria-label="Tua tới 10 giây"
                title="Tua tới 10s (→)"
                className="p-2 rounded-lg text-zinc-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              >
                <RotateCw className="w-4 h-4" />
              </button>

              {/* Volume */}
              <div className="flex items-center gap-1.5 ml-1">
                <button
                  type="button"
                  onClick={toggleMute}
                  aria-label={isMuted ? 'Bật tiếng' : 'Tắt tiếng'}
                  className="p-2 rounded-lg text-zinc-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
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
                  className="cinema-slider hidden sm:block w-20 bg-zinc-700/70 rounded-full h-1"
                />
              </div>

              {/* Timestamp */}
              <div className="ml-2 text-xs font-mono tabular-nums text-zinc-200 whitespace-nowrap">
                <span>{formatTime(currentTime)}</span>
                <span className="text-zinc-500 mx-1">/</span>
                <span className="text-zinc-400">{formatTime(duration)}</span>
              </div>
            </div>

            {/* Right controls */}
            <div className="flex items-center gap-1 sm:gap-1.5 relative">
              {prevMovie && (
                <button
                  type="button"
                  onClick={() => onSelectMovie(prevMovie)}
                  title={`Phim trước: ${prevMovie.name}`}
                  className="hidden md:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-zinc-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  Trước
                </button>
              )}

              {nextMovie && (
                <button
                  type="button"
                  onClick={() => onSelectMovie(nextMovie)}
                  title={`Phim tiếp theo: ${nextMovie.name}`}
                  className="hidden md:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-zinc-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer whitespace-nowrap"
                >
                  Tiếp
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              )}

              {/* Subtitles selector */}
              {movie.subtitles.length > 0 && (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setShowSubMenu((v) => !v);
                      setShowSpeedMenu(false);
                    }}
                    aria-label="Phụ đề"
                    className={`p-2 rounded-lg transition-colors cursor-pointer ${
                      activeSubIdx >= 0
                        ? 'text-rose-400 hover:bg-white/10'
                        : 'text-zinc-300 hover:text-white hover:bg-white/10'
                    }`}
                  >
                    <Subtitles className="w-4 h-4" />
                  </button>
                  {showSubMenu && (
                    <div className="absolute right-0 bottom-11 w-48 bg-zinc-900 border border-zinc-800 rounded-lg py-1 shadow-2xl z-30">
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

              {/* Speed selector */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setShowSpeedMenu((v) => !v);
                    setShowSubMenu(false);
                  }}
                  className="px-2.5 py-1.5 rounded-lg text-xs font-mono tabular-nums text-zinc-200 hover:bg-white/10 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {playbackRate}x
                </button>
                {showSpeedMenu && (
                  <div className="absolute right-0 bottom-11 w-24 bg-zinc-900 border border-zinc-800 rounded-lg py-1 shadow-2xl z-30">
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
                className="hidden sm:inline-flex p-2 rounded-lg text-zinc-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              >
                <PictureInPicture2 className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={toggleFullscreen}
                aria-label={isFullscreen ? 'Thoát toàn màn hình' : 'Toàn màn hình'}
                title="Toàn màn hình (F)"
                className="p-2 rounded-lg text-zinc-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              >
                {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Movie info strip below player */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 px-1">
        <div className="space-y-1 min-w-0">
          <h1 className="text-xl sm:text-2xl font-semibold text-zinc-100 tracking-tight truncate">
            {movie.name}
          </h1>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-zinc-400 font-mono tabular-nums">
            <span>{movie.filename}</span>
            <span aria-hidden="true">·</span>
            <span>{movie.ext}</span>
            <span aria-hidden="true">·</span>
            <span>{formatBytes(movie.size)}</span>
            {movie.subtitles.length > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-sans text-zinc-300">
                  {movie.subtitles.length} phụ đề sẵn có
                </span>
              </>
            )}
          </div>
          <p className="text-xs text-zinc-500 pt-0.5">
            Phím tắt: Space Phát/Tạm dừng · ←/→ Tua 10s · M Tắt tiếng · F Toàn màn hình
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <a
            href={movie.downloadUrl}
            download={movie.filename}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-xs font-medium text-zinc-200 transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Tải xuống
          </a>
        </div>
      </div>
    </section>
  );
};
