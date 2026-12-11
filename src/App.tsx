import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Film,
  FolderOpen,
  LayoutGrid,
  List,
  Play,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  User as UserIcon,
} from 'lucide-react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { VideoTheater } from './components/VideoTheater';
import { GitHubSourcePanel } from './components/GitHubSourcePanel';
import { GitDeployGuide } from './components/GitDeployGuide';
import { AuthModal } from './components/AuthModal';
import {
  auth,
  ensureUserProfile,
  loadCloudWatchProgress,
  saveCloudWatchProgress,
} from './firebase';
import type { GitHubMovieApi, LocalMovieApi, PlayableMovie, WatchProgressMap } from './types/movie';
import { formatBytes, formatRelativeDate, formatTime } from './utils/format';

type ActiveTab = 'library' | 'player' | 'github' | 'guide';
type ViewMode = 'grid' | 'list';

const PROGRESS_STORAGE_KEY = 'cinegit_watch_progress_v1';
const GITHUB_SOURCE_STORAGE_KEY = 'cinegit_active_github_source_v1';
const DEFAULT_GITHUB_RELEASE_URL = 'https://github.com/vu141285-commits/phim/releases/tag/no';
const HERO_BACKDROP_SRC = '/src/assets/images/cinema_theater_backdrop_1796931583541.jpg';
const DEFAULT_POSTER_SRC = '/src/assets/images/poster_default_reel_1796931584457.jpg';

const VIDEO_INPUT_ACCEPT =
  '.mp4,.m4v,.webm,.mkv,.mov,.avi,.flv,.wmv,.ts,.m2ts,.mts,.vob,.3gp,.3g2,.mpg,.mpeg,.rmvb,.rm,.asf,.divx,.f4v,.ogv,.ogg,.mxf,.vtt,.srt,.ass,.ssa,.jpg,.jpeg,.png,.webp';
const INSTANT_OPEN_ACCEPT =
  '.mp4,.m4v,.webm,.mkv,.mov,.avi,.flv,.wmv,.ts,.m2ts,.mts,.vob,.3gp,.3g2,.mpg,.mpeg,.rmvb,.rm,.asf,.divx,.f4v,.ogv,.ogg,.mxf,.vtt,.srt,.ass,.ssa';
const ALL_VIDEO_FILE_REGEX =
  /\.(mp4|m4v|webm|mkv|mov|avi|flv|wmv|ts|m2ts|mts|vob|3gp|3g2|mpg|mpeg|rmvb|rm|asf|divx|f4v|ogv|ogg|mxf)$/i;
const NATIVE_VIDEO_FILE_REGEX = /\.(mp4|m4v|webm|ogv|ogg)$/i;

function mapLocalMovie(m: LocalMovieApi, hasFfmpeg: boolean): PlayableMovie {
  const thumbUrl = m.posterPath
    ? `/api/poster?file=${encodeURIComponent(m.posterPath)}`
    : hasFfmpeg
    ? `/api/thumbnail?file=${encodeURIComponent(m.relativePath)}`
    : null;

  return {
    id: m.id,
    name: m.name,
    filename: m.filename,
    folder: m.folder,
    ext: m.ext,
    size: m.size,
    modifiedAt: m.modifiedAt,
    streamUrl: `/api/stream?file=${encodeURIComponent(m.relativePath)}`,
    downloadUrl: `/api/stream?file=${encodeURIComponent(m.relativePath)}`,
    posterUrl: thumbUrl,
    fallbackPosterUrl: DEFAULT_POSTER_SRC,
    subtitles: m.subtitles.map((s) => ({
      label: s.label,
      lang: s.lang,
      url: `/api/subtitle?file=${encodeURIComponent(s.relativePath)}`,
      ext: s.ext,
    })),
    source: 'local-server',
    relativePath: m.relativePath,
    nativePlayable: m.nativePlayable,
  };
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('library');
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [rootDir, setRootDir] = useState<string>('.');
  const [hasFfmpeg, setHasFfmpeg] = useState<boolean>(true);
  const [localMovies, setLocalMovies] = useState<PlayableMovie[]>([]);
  const [githubMovies, setGithubMovies] = useState<PlayableMovie[]>([]);
  const [browserMovies, setBrowserMovies] = useState<PlayableMovie[]>([]);
  const [githubSourceUrl, setGithubSourceUrl] = useState<string>(() => {
    try {
      return localStorage.getItem(GITHUB_SOURCE_STORAGE_KEY) || DEFAULT_GITHUB_RELEASE_URL;
    } catch {
      return DEFAULT_GITHUB_RELEASE_URL;
    }
  });
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedFolder, setSelectedFolder] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [activeMovie, setActiveMovie] = useState<PlayableMovie | null>(null);
  const [activePlaylist, setActivePlaylist] = useState<PlayableMovie[]>([]);
  const [autoPlayToken, setAutoPlayToken] = useState<number>(0);

  const [uploading, setUploading] = useState<{ filename: string; pct: number } | null>(null);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  const [watchProgress, setWatchProgress] = useState<WatchProgressMap>(() => {
    try {
      const raw = localStorage.getItem(PROGRESS_STORAGE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const uploadInputRef = useRef<HTMLInputElement>(null);
  const instantOpenRef = useRef<HTMLInputElement>(null);
  const lastCloudSyncRef = useRef<Record<string, number>>({});
  const allMoviesRef = useRef<PlayableMovie[]>([]);

  const fetchMovies = useCallback(async (sourceUrlOverride?: string) => {
    setLoading(true);
    setLoadError(null);
    const ghUrl = sourceUrlOverride ?? githubSourceUrl;

    try {
      const [localRes, ghRes] = await Promise.all([
        fetch('/api/movies'),
        ghUrl ? fetch(`/api/github?repo=${encodeURIComponent(ghUrl)}`) : Promise.resolve(null),
      ]);

      if (!localRes.ok) {
        throw new Error('Không thể đọc danh sách phim từ server.');
      }

      const localData: { rootDir: string; hasFfmpeg?: boolean; movies: LocalMovieApi[] } =
        await localRes.json();
      const serverFfmpeg = localData.hasFfmpeg !== false;
      setHasFfmpeg(serverFfmpeg);
      setRootDir(localData.rootDir || '.');
      setLocalMovies(localData.movies.map((m) => mapLocalMovie(m, serverFfmpeg)));

      if (ghRes && ghRes.ok) {
        const ghData: {
          owner: string;
          repo: string;
          tag?: string;
          path?: string;
          videos: GitHubMovieApi[];
        } = await ghRes.json();
        const folderName = ghData.tag
          ? `GitHub · ${ghData.owner}/${ghData.repo} (${ghData.tag})`
          : `GitHub · ${ghData.owner}/${ghData.repo}`;
        const mappedGh: PlayableMovie[] = (ghData.videos || []).map((v) => ({
          id: `gh:${ghData.owner}/${ghData.repo}/${v.path}`,
          name: v.name,
          filename: v.filename,
          folder: folderName,
          ext: v.ext,
          size: v.size,
          streamUrl:
            v.streamUrl ||
            `/api/github/stream?url=${encodeURIComponent(v.downloadUrl)}&filename=${encodeURIComponent(v.filename)}`,
          downloadUrl: v.downloadUrl,
          posterUrl: v.posterUrl,
          fallbackPosterUrl: DEFAULT_POSTER_SRC,
          subtitles: (v.subtitles || []).map((s) => ({
            label: s.label,
            lang: s.lang,
            url: `/api/github/subtitle?url=${encodeURIComponent(s.downloadUrl)}`,
            ext: s.ext,
          })),
          source: 'github',
          nativePlayable: v.nativePlayable,
        }));
        setGithubMovies(mappedGh);
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Lỗi kết nối server.');
    } finally {
      setLoading(false);
    }
  }, [githubSourceUrl]);

  useEffect(() => {
    fetchMovies();
  }, [fetchMovies]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setAuthUser(user);
      if (user && user.emailVerified) {
        try {
          await ensureUserProfile(user);
          const cloudMap = await loadCloudWatchProgress(user);
          if (Object.keys(cloudMap).length > 0) {
            setWatchProgress((prev) => {
              const merged: WatchProgressMap = { ...prev };
              for (const [id, entry] of Object.entries(cloudMap)) {
                if (!merged[id] || entry.updatedAt > merged[id].updatedAt) {
                  merged[id] = entry;
                }
              }
              try {
                localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(merged));
              } catch {
                // Ignore storage quota error
              }
              return merged;
            });
          }
        } catch (err) {
          console.error('Không thể đồng bộ hồ sơ hoặc tiến độ xem phim:', err);
        }
      }
    });
    return unsubscribe;
  }, []);

  const handleSourceUrlChange = useCallback((url: string) => {
    setGithubSourceUrl(url);
    try {
      localStorage.setItem(GITHUB_SOURCE_STORAGE_KEY, url);
    } catch {
      // Ignore storage error
    }
  }, []);

  const handleSaveProgress = useCallback(
    (movieId: string, currentTime: number, duration: number) => {
      const now = Date.now();
      setWatchProgress((prev) => {
        const next: WatchProgressMap = {
          ...prev,
          [movieId]: {
            currentTime,
            duration,
            updatedAt: now,
          },
        };
        try {
          localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // Ignore quota errors
        }
        return next;
      });

      if (authUser && authUser.emailVerified && currentTime >= 5) {
        const lastSync = lastCloudSyncRef.current[movieId] || 0;
        if (now - lastSync >= 15000) {
          lastCloudSyncRef.current[movieId] = now;
          const movieName =
            allMoviesRef.current.find((m) => m.id === movieId)?.name || 'Phim';
          void saveCloudWatchProgress(authUser, movieId, movieName, currentTime, duration).catch(
            (err) => console.error('Lỗi lưu tiến độ đám mây:', err)
          );
        }
      }
    },
    [authUser]
  );

  const allLibraryMovies = useMemo(() => {
    const list = [...localMovies, ...githubMovies, ...browserMovies];
    allMoviesRef.current = list;
    return list;
  }, [localMovies, githubMovies, browserMovies]);

  const folderTabs = useMemo(() => {
    const folders = Array.from(new Set(allLibraryMovies.map((m) => m.folder)));
    return folders;
  }, [allLibraryMovies]);

  const filteredMovies = useMemo(() => {
    return allLibraryMovies.filter((m) => {
      const matchFolder = selectedFolder === 'all' || m.folder === selectedFolder;
      const q = searchQuery.trim().toLowerCase();
      const matchSearch =
        !q || m.name.toLowerCase().includes(q) || m.filename.toLowerCase().includes(q);
      return matchFolder && matchSearch;
    });
  }, [allLibraryMovies, selectedFolder, searchQuery]);

  const featuredMovie = useMemo(() => {
    if (allLibraryMovies.length === 0) return null;
    // Prefer the most recently watched movie if still in library
    let latestId: string | null = null;
    let latestTime = 0;
    for (const m of allLibraryMovies) {
      const p = watchProgress[m.id];
      if (p && p.updatedAt > latestTime) {
        latestTime = p.updatedAt;
        latestId = m.id;
      }
    }
    return allLibraryMovies.find((m) => m.id === latestId) || allLibraryMovies[0];
  }, [allLibraryMovies, watchProgress]);

  const resumableCount = useMemo(() => {
    return allLibraryMovies.filter((m) => {
      const p = watchProgress[m.id];
      return p && p.currentTime > 5;
    }).length;
  }, [allLibraryMovies, watchProgress]);

  const handlePlayMovie = (movie: PlayableMovie, playlist?: PlayableMovie[]) => {
    setActiveMovie(movie);
    setActivePlaylist(playlist || allLibraryMovies);
    setAutoPlayToken((n) => n + 1);
    setActiveTab('player');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const uploadChunk = (
    chunk: Blob,
    fileName: string,
    uploadId: string,
    chunkIndex: number,
    totalChunks: number,
    onProgressBytes: (loadedBytes: number) => void
  ): Promise<void> => {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/upload-chunk');
      xhr.setRequestHeader('x-file-name', encodeURIComponent(fileName));
      xhr.setRequestHeader('x-upload-id', uploadId);
      xhr.setRequestHeader('x-chunk-index', String(chunkIndex));
      xhr.setRequestHeader('x-total-chunks', String(totalChunks));

      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) {
          onProgressBytes(e.loaded);
        }
      };

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve();
        } else {
          try {
            const errJson = JSON.parse(xhr.responseText);
            reject(new Error(errJson.error || `Tải lên thất bại (HTTP ${xhr.status}).`));
          } catch {
            reject(new Error(`Tải lên thất bại (HTTP ${xhr.status}).`));
          }
        }
      };

      xhr.onerror = () => reject(new Error('Mất kết nối khi tải file lên server.'));
      xhr.send(chunk);
    });
  };

  const uploadSingleFile = async (file: File): Promise<void> => {
    const CHUNK_SIZE = 4 * 1024 * 1024; // 4MB chunks bypass proxy 32MB limit
    const totalChunks = Math.max(1, Math.ceil(file.size / CHUNK_SIZE));
    const uploadId = `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

    for (let idx = 0; idx < totalChunks; idx++) {
      const start = idx * CHUNK_SIZE;
      const end = Math.min(file.size, start + CHUNK_SIZE);
      const chunk = file.slice(start, end);

      await uploadChunk(chunk, file.name, uploadId, idx, totalChunks, (loadedInChunk) => {
        const totalLoaded = start + loadedInChunk;
        const pct = file.size > 0 ? Math.min(100, Math.round((totalLoaded / file.size) * 100)) : 100;
        setUploading({ filename: file.name, pct });
      });
    }
  };

  const handleUploadFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploadNotice(null);
    const list = Array.from(files);

    try {
      for (const file of list) {
        setUploading({ filename: file.name, pct: 0 });
        await uploadSingleFile(file);
      }
      setUploading(null);
      setUploadNotice(`Đã lưu ${list.length} file vào thư mục server.`);
      await fetchMovies();
    } catch (err) {
      setUploading(null);
      setUploadNotice(err instanceof Error ? err.message : 'Có lỗi khi tải lên.');
    }
  };

  const handleInstantBrowserOpen = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const fileArr = Array.from(files);
    const videoFiles = fileArr.filter((f) => ALL_VIDEO_FILE_REGEX.test(f.name));
    const subFiles = fileArr.filter((f) => /\.(vtt|srt|ass|ssa)$/i.test(f.name));

    const created: PlayableMovie[] = videoFiles.map((vf) => {
      const objectUrl = URL.createObjectURL(vf);
      const ext = vf.name.split('.').pop()?.toUpperCase() || 'MP4';
      const stem = vf.name.replace(/\.[^.]+$/, '').toLowerCase();
      const matchedSubs = subFiles
        .filter((sf) => sf.name.toLowerCase().startsWith(stem) || videoFiles.length === 1)
        .map((sf) => ({
          label: sf.name,
          lang: 'vi',
          url: URL.createObjectURL(sf),
          ext: sf.name.slice(sf.name.lastIndexOf('.')).toLowerCase(),
        }));

      return {
        id: `local-file:${vf.name}:${vf.size}`,
        name: vf.name.replace(/\.[^.]+$/, '').replace(/[._]+/g, ' '),
        filename: vf.name,
        folder: 'Mở trực tiếp từ máy',
        ext,
        size: vf.size,
        streamUrl: objectUrl,
        downloadUrl: objectUrl,
        posterUrl: null,
        fallbackPosterUrl: DEFAULT_POSTER_SRC,
        subtitles: matchedSubs,
        source: 'browser-file',
        nativePlayable: NATIVE_VIDEO_FILE_REGEX.test(vf.name),
      };
    });

    if (created.length > 0) {
      setBrowserMovies((prev) => [...created, ...prev]);
      handlePlayMovie(created[0], [...created, ...localMovies]);
    }
  };

  const handleDeleteMovie = async (movie: PlayableMovie) => {
    if (movie.source === 'browser-file') {
      setBrowserMovies((prev) => prev.filter((m) => m.id !== movie.id));
      if (activeMovie?.id === movie.id) setActiveMovie(null);
      setConfirmDeleteId(null);
      return;
    }
    if (!movie.relativePath) return;

    try {
      const res = await fetch(`/api/movies?file=${encodeURIComponent(movie.relativePath)}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        if (activeMovie?.id === movie.id) {
          setActiveMovie(null);
          setActiveTab('library');
        }
        setConfirmDeleteId(null);
        await fetchMovies();
      }
    } catch {
      // Ignore network error
    }
  };

  return (
    <div
      className="min-h-screen bg-[#060608] text-zinc-100 flex flex-col"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        handleUploadFiles(e.dataTransfer.files);
      }}
    >
      {/* Hidden file inputs */}
      <input
        ref={uploadInputRef}
        type="file"
        multiple
        accept={VIDEO_INPUT_ACCEPT}
        className="hidden"
        onChange={(e) => {
          handleUploadFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={instantOpenRef}
        type="file"
        multiple
        accept={INSTANT_OPEN_ACCEPT}
        className="hidden"
        onChange={(e) => {
          handleInstantBrowserOpen(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Drag & drop overlay */}
      {isDragging && (
        <div className="fixed inset-0 z-50 bg-zinc-950/85 backdrop-blur-sm border-2 border-dashed border-rose-500 m-4 rounded-2xl flex flex-col items-center justify-center pointer-events-none">
          <Upload className="w-10 h-10 text-rose-500 mb-3" />
          <p className="text-lg font-semibold text-white">
            Thả file phim hoặc phụ đề vào đây để lưu vào thư mục server
          </p>
          <p className="text-xs text-zinc-400 mt-1 font-mono">{rootDir}</p>
        </div>
      )}

      {/* Top Navigation Bar — Strict 3-zone contract */}
      <header className="sticky top-0 z-30 bg-[#060608]/90 backdrop-blur-md border-b border-zinc-800/75">
        <div className="max-w-[1440px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single text element wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('library')}
            className="text-xl font-bold tracking-tight text-white whitespace-nowrap shrink-0 cursor-pointer font-display"
          >
            CineGit
          </button>

          {/* Zone 2: 4 concise single-line nav links */}
          <nav className="hidden md:flex items-center gap-7 text-sm font-medium">
            <button
              type="button"
              onClick={() => setActiveTab('library')}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'library'
                  ? 'border-rose-500 text-white'
                  : 'border-transparent text-zinc-400 hover:text-zinc-100'
              }`}
            >
              Thư viện
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('player')}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'player'
                  ? 'border-rose-500 text-white'
                  : 'border-transparent text-zinc-400 hover:text-zinc-100'
              }`}
            >
              Trình phát
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('github')}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'github'
                  ? 'border-rose-500 text-white'
                  : 'border-transparent text-zinc-400 hover:text-zinc-100'
              }`}
            >
              GitHub Repo
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('guide')}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'guide'
                  ? 'border-rose-500 text-white'
                  : 'border-transparent text-zinc-400 hover:text-zinc-100'
              }`}
            >
              Hướng dẫn Git
            </button>
          </nav>

          {/* Zone 3: Account trigger & primary CTA */}
          <div className="shrink-0 flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className="px-3.5 py-2 rounded-lg border border-zinc-800 bg-zinc-900/80 hover:bg-zinc-800 text-zinc-200 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-2"
            >
              <UserIcon className="w-4 h-4 text-zinc-400" />
              <span className="max-w-[120px] truncate">
                {authUser
                  ? authUser.displayName || authUser.email?.split('@')[0] || 'Tài khoản'
                  : 'Đăng nhập'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => uploadInputRef.current?.click()}
              className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-2"
            >
              <Upload className="w-4 h-4" />
              Tải phim lên
            </button>
          </div>
        </div>

        {/* Mobile navigation row */}
        <div className="md:hidden border-t border-zinc-800/60 px-4 py-2 flex items-center gap-4 overflow-x-auto text-xs font-medium">
          {(
            [
              ['library', 'Thư viện'],
              ['player', 'Trình phát'],
              ['github', 'GitHub Repo'],
              ['guide', 'Hướng dẫn Git'],
            ] as Array<[ActiveTab, string]>
          ).map(([tab, label]) => (
            <button
              key={tab}
              type="button"
              onClick={() => setActiveTab(tab)}
              className={`whitespace-nowrap shrink-0 py-1 ${
                activeTab === tab ? 'text-rose-400 font-semibold' : 'text-zinc-400'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-[1440px] mx-auto px-6 py-8 space-y-8">
        {/* Upload progress / feedback banner */}
        {uploading && (
          <div className="border border-zinc-800 bg-zinc-900/70 rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between text-xs text-zinc-200">
              <span className="truncate font-medium">Đang tải lên: {uploading.filename}</span>
              <span className="font-mono tabular-nums text-rose-400">{uploading.pct}%</span>
            </div>
            <div className="w-full h-1.5 bg-zinc-800 rounded-full overflow-hidden">
              <div
                className="h-full bg-rose-500 transition-all duration-150"
                style={{ width: `${uploading.pct}%` }}
              />
            </div>
          </div>
        )}

        {uploadNotice && !uploading && (
          <div className="border border-zinc-800 bg-zinc-900/60 rounded-xl px-4 py-3 flex items-center justify-between gap-4 text-xs sm:text-sm text-zinc-200">
            <span>{uploadNotice}</span>
            <button
              type="button"
              onClick={() => setUploadNotice(null)}
              className="text-zinc-400 hover:text-white text-xs cursor-pointer"
            >
              Đóng
            </button>
          </div>
        )}

        {/* TAB 1: PLAYER */}
        {activeTab === 'player' && (
          <div className="space-y-8">
            {activeMovie ? (
              <>
                <VideoTheater
                  movie={activeMovie}
                  playlist={activePlaylist.length > 0 ? activePlaylist : allLibraryMovies}
                  watchProgress={watchProgress}
                  hasFfmpeg={hasFfmpeg}
                  autoPlayToken={autoPlayToken}
                  onSaveProgress={handleSaveProgress}
                  onSelectMovie={(m) => handlePlayMovie(m, activePlaylist)}
                  onUploadToServerForTranscode={() => uploadInputRef.current?.click()}
                  onClose={() => setActiveTab('library')}
                />

                {/* Up next list */}
                {(activePlaylist.length > 1 || allLibraryMovies.length > 1) && (
                  <div className="pt-4 border-t border-zinc-800/80 space-y-4">
                    <h3 className="text-base font-semibold text-zinc-200">
                      Danh sách phát cùng thư mục
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                      {(activePlaylist.length > 0 ? activePlaylist : allLibraryMovies).map((m) => {
                        const isCurrent = m.id === activeMovie.id;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => handlePlayMovie(m, activePlaylist)}
                            className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer ${
                              isCurrent
                                ? 'border-rose-500/70 bg-rose-950/20'
                                : 'border-zinc-800/80 bg-zinc-900/40 hover:bg-zinc-900 hover:border-zinc-700'
                            }`}
                          >
                            <div className="text-sm font-medium text-zinc-100 truncate">
                              {m.name}
                            </div>
                            <div className="flex items-center gap-2 text-xs text-zinc-400 mt-1 font-mono tabular-nums">
                              <span>{m.ext}</span>
                              <span aria-hidden="true">·</span>
                              <span>{formatBytes(m.size)}</span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="border border-zinc-800/90 bg-zinc-900/40 rounded-xl p-10 text-center space-y-4">
                <Film className="w-10 h-10 text-zinc-500 mx-auto" />
                <div className="space-y-1">
                  <h2 className="text-lg font-semibold text-zinc-100">Chưa chọn bộ phim nào</h2>
                  <p className="text-sm text-zinc-400">
                    Chọn một phim từ thư viện cùng thư mục, kết nối kho GitHub hoặc mở nhanh một file từ máy tính.
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setActiveTab('library')}
                    className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-sm font-medium transition-colors cursor-pointer"
                  >
                    Về thư viện phim
                  </button>
                  <button
                    type="button"
                    onClick={() => instantOpenRef.current?.click()}
                    className="px-4 py-2 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-zinc-200 text-sm font-medium transition-colors cursor-pointer"
                  >
                    Mở file từ máy
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 2: LIBRARY (Same-Directory Movies) */}
        {activeTab === 'library' && (
          <div className="space-y-8">
            {/* Hero Spotlight or Empty Onboarding Split */}
            {featuredMovie ? (
              <div className="space-y-4">
                <section className="grid grid-cols-1 lg:grid-cols-12 gap-0 items-stretch border border-zinc-800/80 bg-[#0D0D11] rounded-2xl overflow-hidden shadow-[0_24px_70px_-28px_rgba(0,0,0,0.85)]">
                  <div className="lg:col-span-6 p-7 sm:p-10 flex flex-col justify-between gap-8">
                    <div className="space-y-3.5">
                      <div className="text-xs font-mono text-zinc-400">
                        {watchProgress[featuredMovie.id]?.currentTime > 5
                          ? `Xem tiếp từ ${formatTime(watchProgress[featuredMovie.id].currentTime)}`
                          : 'Sẵn sàng phát trực tiếp'}
                      </div>
                      <h1 className="text-2xl sm:text-4xl lg:text-[2.6rem] leading-[1.12] font-bold text-white tracking-tight text-balance">
                        {featuredMovie.name}
                      </h1>
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs sm:text-sm text-zinc-400 font-mono tabular-nums">
                        <span>{featuredMovie.ext}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatBytes(featuredMovie.size)}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-sans">{featuredMovie.folder}</span>
                        {featuredMovie.subtitles.length > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-sans text-zinc-300">
                              {featuredMovie.subtitles.map((s) => s.label).join(', ')}
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        onClick={() => handlePlayMovie(featuredMovie, allLibraryMovies)}
                        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-sm font-medium transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Play className="w-4 h-4 fill-current" />
                        {watchProgress[featuredMovie.id]?.currentTime > 5 ? 'Tiếp tục xem' : 'Phát ngay'}
                      </button>
                      <button
                        type="button"
                        onClick={() => instantOpenRef.current?.click()}
                        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-zinc-800 hover:bg-zinc-800/80 text-zinc-200 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <FolderOpen className="w-4 h-4" />
                        Mở file trên máy
                      </button>
                    </div>
                  </div>

                  <div className="lg:col-span-6 relative min-h-[260px] lg:min-h-[370px] bg-zinc-950 overflow-hidden">
                    {!heroImgFailed ? (
                      <img
                        src={featuredMovie.posterUrl || HERO_BACKDROP_SRC}
                        alt={featuredMovie.name}
                        referrerPolicy="no-referrer"
                        onError={(e) => {
                          if (e.currentTarget.src !== new URL(HERO_BACKDROP_SRC, window.location.origin).href) {
                            e.currentTarget.src = HERO_BACKDROP_SRC;
                          } else {
                            setHeroImgFailed(true);
                          }
                        }}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full bg-gradient-to-br from-zinc-900 via-zinc-950 to-black flex items-center justify-center">
                        <Film className="w-12 h-12 text-zinc-700" />
                      </div>
                    )}
                    <div className="absolute inset-0 bg-gradient-to-r from-[#0D0D11] via-[#0D0D11]/35 to-transparent lg:block hidden pointer-events-none" />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#0D0D11]/85 via-transparent to-transparent lg:hidden pointer-events-none" />
                  </div>
                </section>

                {/* Full-width library summary strip below hero split */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 px-1 py-2 border-b border-zinc-800/60 text-xs">
                  <div className="flex items-baseline justify-between sm:justify-start sm:gap-3 py-1">
                    <span className="text-zinc-500">Tổng số phim</span>
                    <span className="font-mono tabular-nums text-sm font-semibold text-zinc-100">
                      {allLibraryMovies.length} phim
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between sm:justify-start sm:gap-3 py-1">
                    <span className="text-zinc-500">Đang xem dở</span>
                    <span className="font-mono tabular-nums text-sm font-semibold text-zinc-100">
                      {resumableCount} phim
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between sm:justify-start sm:gap-3 py-1">
                    <span className="text-zinc-500">Hỗ trợ định dạng</span>
                    <span className="font-mono text-xs text-zinc-200 truncate">
                      {hasFfmpeg
                        ? 'Mọi định dạng (MP4, MKV, AVI, MOV, TS, FLV, WMV)'
                        : 'MP4, WebM, MOV, OGV'}
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              !loading && (
                <section className="grid grid-cols-1 lg:grid-cols-12 gap-0 items-stretch border border-zinc-800/80 bg-[#0D0D11] rounded-2xl overflow-hidden">
                  <div className="lg:col-span-7 p-7 sm:p-10 flex flex-col justify-between gap-7">
                    <div className="space-y-3.5">
                      <div className="text-xs font-mono text-zinc-400 truncate">
                        Thư mục quét phim: {rootDir}
                      </div>
                      <h1 className="text-2xl sm:text-4xl font-bold text-white tracking-tight text-balance">
                        Chưa có file phim trong thư mục server
                      </h1>
                      <p className="text-sm sm:text-base text-zinc-400 leading-relaxed max-w-xl">
                        Đặt file video (MP4, MKV, AVI, MOV, WMV, FLV, TS...) hoặc phụ đề (.srt, .vtt, .ass) vào cùng thư mục với server rồi bấm quét lại — hoặc kéo thả trực tiếp file vào trình duyệt.
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        onClick={() => uploadInputRef.current?.click()}
                        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-sm font-medium transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Upload className="w-4 h-4" />
                        Tải phim vào thư mục
                      </button>
                      <button
                        type="button"
                        onClick={() => instantOpenRef.current?.click()}
                        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-zinc-800 hover:bg-zinc-800/80 text-zinc-200 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <FolderOpen className="w-4 h-4" />
                        Mở thử file từ máy
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveTab('github')}
                        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-zinc-800 hover:bg-zinc-800/80 text-zinc-200 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap"
                      >
                        Duyệt kho GitHub
                      </button>
                    </div>
                  </div>

                  <div className="lg:col-span-5 relative min-h-[260px] bg-zinc-950 overflow-hidden">
                    {!heroImgFailed ? (
                      <img
                        src={HERO_BACKDROP_SRC}
                        alt="Phòng chiếu phim CineGit"
                        referrerPolicy="no-referrer"
                        onError={() => setHeroImgFailed(true)}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full bg-gradient-to-br from-zinc-900 to-black flex items-center justify-center">
                        <Film className="w-12 h-12 text-zinc-700" />
                      </div>
                    )}
                    <div className="absolute inset-0 bg-gradient-to-r from-[#0D0D11] via-[#0D0D11]/30 to-transparent lg:block hidden pointer-events-none" />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/20 to-transparent lg:hidden pointer-events-none" />
                  </div>
                </section>
              )
            )}

            {/* Toolbar: Search, Folder Filter, Refresh, View Toggle */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-zinc-800/80 pb-4">
              <div className="flex flex-wrap items-center gap-3">
                <div className="relative w-full sm:w-64">
                  <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Tìm tên phim..."
                    className="w-full pl-9 pr-3 py-2 rounded-lg bg-zinc-900 border border-zinc-800 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-zinc-600"
                  />
                </div>

                {folderTabs.length > 1 && (
                  <div className="flex items-center gap-1 p-1 bg-zinc-900 rounded-lg border border-zinc-800/80 overflow-x-auto">
                    <button
                      type="button"
                      onClick={() => setSelectedFolder('all')}
                      className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        selectedFolder === 'all'
                          ? 'bg-zinc-800 text-white'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      Tất cả ({allLibraryMovies.length})
                    </button>
                    {folderTabs.map((folder) => (
                      <button
                        key={folder}
                        type="button"
                        onClick={() => setSelectedFolder(folder)}
                        className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                          selectedFolder === folder
                            ? 'bg-zinc-800 text-white'
                            : 'text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {folder}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between md:justify-end gap-3">
                <span className="text-xs text-zinc-400 font-mono tabular-nums whitespace-nowrap">
                  {filteredMovies.length} phim
                </span>

                <button
                  type="button"
                  onClick={() => fetchMovies()}
                  disabled={loading}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-xs font-medium text-zinc-200 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                  Quét lại
                </button>

                <div className="flex items-center p-1 bg-zinc-900 border border-zinc-800 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setViewMode('grid')}
                    aria-label="Chế độ lưới"
                    className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                      viewMode === 'grid' ? 'bg-zinc-800 text-white' : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <LayoutGrid className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('list')}
                    aria-label="Chế độ danh sách"
                    className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                      viewMode === 'list' ? 'bg-zinc-800 text-white' : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <List className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>

            {loadError && (
              <div className="p-4 rounded-xl border border-rose-900/60 bg-rose-950/30 text-sm text-rose-200">
                {loadError}
              </div>
            )}

            {/* Loading skeletons */}
            {loading && allLibraryMovies.length === 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                {[1, 2, 3, 4].map((n) => (
                  <div
                    key={n}
                    className="border border-zinc-800/80 bg-zinc-900/40 rounded-xl overflow-hidden animate-pulse"
                  >
                    <div className="aspect-video bg-zinc-800/60" />
                    <div className="p-4 space-y-2">
                      <div className="h-4 bg-zinc-800 rounded w-3/4" />
                      <div className="h-3 bg-zinc-800/70 rounded w-1/2" />
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Movie Grid View */}
            {!loading && filteredMovies.length > 0 && viewMode === 'grid' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
                {filteredMovies.map((movie) => {
                  const prog = watchProgress[movie.id];
                  const pct =
                    prog && prog.duration > 0
                      ? Math.min(100, (prog.currentTime / prog.duration) * 100)
                      : 0;
                  const isConfirming = confirmDeleteId === movie.id;

                  return (
                    <article
                      key={movie.id}
                      className="group border border-zinc-800/80 bg-[#0D0D11] hover:border-zinc-700 rounded-xl overflow-hidden flex flex-col transition-colors duration-200"
                    >
                      <button
                        type="button"
                        onClick={() => handlePlayMovie(movie, filteredMovies)}
                        className="relative aspect-video bg-zinc-950 overflow-hidden cursor-pointer text-left w-full"
                      >
                        <img
                          src={movie.posterUrl || DEFAULT_POSTER_SRC}
                          alt={movie.name}
                          referrerPolicy="no-referrer"
                          onError={(e) => {
                            const fallback = movie.fallbackPosterUrl || DEFAULT_POSTER_SRC;
                            if (e.currentTarget.src !== new URL(fallback, window.location.origin).href) {
                              e.currentTarget.src = fallback;
                            }
                          }}
                          className="w-full h-full object-cover transition-transform duration-200 ease-out group-hover:scale-[1.03]"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/15 to-transparent" />

                        <span className="absolute inset-0 m-auto w-12 h-12 rounded-full bg-zinc-950/85 border border-zinc-700/80 group-hover:bg-rose-600 group-hover:border-rose-500 group-hover:scale-105 text-white flex items-center justify-center transition-all duration-150">
                          <Play className="w-5 h-5 fill-current ml-0.5" />
                        </span>

                        {pct > 1 && (
                          <div className="absolute inset-x-0 bottom-0 h-1 bg-zinc-800">
                            <div
                              className="h-full bg-rose-500"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        )}
                      </button>

                      <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <button
                            type="button"
                            onClick={() => handlePlayMovie(movie, filteredMovies)}
                            className="text-sm font-semibold text-zinc-100 hover:text-white truncate block w-full text-left cursor-pointer"
                          >
                            {movie.name}
                          </button>

                          {/* Unboxed inline metadata — zero-pill discipline */}
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-zinc-400 font-mono tabular-nums">
                            <span>{movie.ext}</span>
                            <span aria-hidden="true">·</span>
                            <span>{formatBytes(movie.size)}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-sans truncate max-w-[140px]">{movie.folder}</span>
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-2 border-t border-zinc-800/60 text-xs text-zinc-400">
                          <span className="truncate">
                            {movie.subtitles.length > 0
                              ? `${movie.subtitles.length} phụ đề`
                              : movie.modifiedAt
                              ? formatRelativeDate(movie.modifiedAt)
                              : movie.source === 'github'
                              ? 'GitHub Release'
                              : 'File cục bộ'}
                          </span>

                          {movie.source !== 'github' && (
                            isConfirming ? (
                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => handleDeleteMovie(movie)}
                                  className="text-rose-400 hover:text-rose-300 font-medium cursor-pointer inline-flex items-center gap-1"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  Xóa
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="text-zinc-400 hover:text-zinc-200 cursor-pointer"
                                >
                                  Hủy
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(movie.id)}
                                aria-label={`Xóa ${movie.name}`}
                                className="text-zinc-500 hover:text-rose-400 transition-colors cursor-pointer p-1"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}

            {/* Movie List View */}
            {!loading && filteredMovies.length > 0 && viewMode === 'list' && (
              <div className="border border-zinc-800/80 rounded-xl overflow-hidden divide-y divide-zinc-800/70 bg-zinc-900/30">
                {filteredMovies.map((movie) => {
                  const isConfirming = confirmDeleteId === movie.id;
                  return (
                    <div
                      key={movie.id}
                      className="px-4 py-3 flex items-center justify-between gap-4 hover:bg-zinc-900/80 transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => handlePlayMovie(movie, filteredMovies)}
                        className="flex items-center gap-3.5 min-w-0 flex-1 text-left cursor-pointer group"
                      >
                        <span className="w-9 h-9 rounded-lg bg-zinc-800 group-hover:bg-rose-600 text-zinc-200 group-hover:text-white flex items-center justify-center transition-colors shrink-0">
                          <Play className="w-4 h-4 fill-current ml-0.5" />
                        </span>
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-zinc-100 group-hover:text-white truncate">
                            {movie.name}
                          </div>
                          <div className="text-xs text-zinc-400 font-mono truncate">
                            {movie.filename} · {movie.folder}
                          </div>
                        </div>
                      </button>

                      <div className="hidden sm:flex items-center gap-6 text-xs text-zinc-400 font-mono tabular-nums shrink-0">
                        <span>{movie.ext}</span>
                        <span className="w-20 text-right">{formatBytes(movie.size)}</span>
                        <span className="w-24 text-right font-sans">
                          {movie.subtitles.length > 0 ? `${movie.subtitles.length} phụ đề` : '—'}
                        </span>
                      </div>

                      {movie.source !== 'github' && (
                        <div className="shrink-0 flex items-center gap-2">
                          {isConfirming ? (
                            <>
                              <button
                                type="button"
                                onClick={() => handleDeleteMovie(movie)}
                                className="text-xs text-rose-400 hover:text-rose-300 font-medium cursor-pointer"
                              >
                                Xóa
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="text-xs text-zinc-400 hover:text-zinc-200 cursor-pointer"
                              >
                                Hủy
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(movie.id)}
                              aria-label={`Xóa ${movie.name}`}
                              className="p-1.5 text-zinc-500 hover:text-rose-400 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {!loading && allLibraryMovies.length > 0 && filteredMovies.length === 0 && (
              <div className="py-12 text-center border border-dashed border-zinc-800 rounded-xl text-sm text-zinc-400">
                Không tìm thấy bộ phim nào khớp với từ khóa “{searchQuery}”.
              </div>
            )}
          </div>
        )}

        {/* TAB 3: GITHUB REPO SOURCE */}
        {activeTab === 'github' && (
          <GitHubSourcePanel
            activeSourceUrl={githubSourceUrl}
            onSourceUrlChange={(url) => {
              handleSourceUrlChange(url);
              fetchMovies(url);
            }}
            onPlayMovie={(m, list) => handlePlayMovie(m, list)}
          />
        )}

        {/* TAB 4: GIT DEPLOYMENT GUIDE */}
        {activeTab === 'guide' && <GitDeployGuide rootDir={rootDir} />}
      </main>

      {/* Quiet footer */}
      <footer className="border-t border-zinc-800/70 py-5 px-6 mt-auto">
        <div className="max-w-[1440px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-zinc-500">
          <span className="font-mono truncate max-w-full">
            Thư mục phim: {rootDir}
          </span>
          <span>CineGit · Streaming HTTP Range 206 &amp; WebVTT</span>
        </div>
      </footer>

      <AuthModal
        open={authModalOpen}
        user={authUser}
        onClose={() => setAuthModalOpen(false)}
        onAuthChanged={(u) => setAuthUser(u)}
      />
    </div>
  );
}
