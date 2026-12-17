import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Film,
  FolderOpen,
  LayoutGrid,
  List,
  Play,
  RefreshCw,
  Scissors,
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
import { SplitVideoModal } from './components/SplitVideoModal';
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
const DEFAULT_GITHUB_RELEASE_URL = 'https://github.com/vu141285-commits/phim/releases';
const LEGACY_REMOVED_RELEASE_URL = 'https://github.com/vu141285-commits/phim/releases/tag/no';
const HERO_BACKDROP_SRC = '/src/assets/images/cinema_theater_backdrop_1796931583541.jpg';
const DEFAULT_POSTER_SRC = '/src/assets/images/poster_default_reel_1796931584457.jpg';

const VIDEO_INPUT_ACCEPT =
  '.mp4,.m4v,.webm,.mkv,.mov,.avi,.flv,.wmv,.ts,.m2ts,.mts,.vob,.3gp,.3g2,.mpg,.mpeg,.rmvb,.rm,.asf,.divx,.f4v,.ogv,.ogg,.mxf,.mp3,.m4a,.wav,.flac,.aac,.opus,.vtt,.srt,.ass,.ssa,.jpg,.jpeg,.png,.webp';
const INSTANT_OPEN_ACCEPT =
  '.mp4,.m4v,.webm,.mkv,.mov,.avi,.flv,.wmv,.ts,.m2ts,.mts,.vob,.3gp,.3g2,.mpg,.mpeg,.rmvb,.rm,.asf,.divx,.f4v,.ogv,.ogg,.mxf,.mp3,.m4a,.wav,.flac,.aac,.opus,.vtt,.srt,.ass,.ssa';
const ALL_VIDEO_FILE_REGEX =
  /\.(mp4|m4v|webm|mkv|mov|avi|flv|wmv|ts|m2ts|mts|vob|3gp|3g2|mpg|mpeg|rmvb|rm|asf|divx|f4v|ogv|ogg|mxf|mp3|m4a|wav|flac|aac|opus)$/i;
const NATIVE_VIDEO_FILE_REGEX = /\.(mp4|m4v|webm|ogv|ogg|mp3|m4a|wav|flac|aac|opus)$/i;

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
      const saved = localStorage.getItem(GITHUB_SOURCE_STORAGE_KEY);
      if (!saved || saved === LEGACY_REMOVED_RELEASE_URL) {
        if (saved === LEGACY_REMOVED_RELEASE_URL) {
          localStorage.setItem(GITHUB_SOURCE_STORAGE_KEY, DEFAULT_GITHUB_RELEASE_URL);
        }
        return DEFAULT_GITHUB_RELEASE_URL;
      }
      return saved;
    } catch {
      return DEFAULT_GITHUB_RELEASE_URL;
    }
  });
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedFolder, setSelectedFolder] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [queueSearch, setQueueSearch] = useState<string>('');
  const [activeMovie, setActiveMovie] = useState<PlayableMovie | null>(null);
  const [activePlaylist, setActivePlaylist] = useState<PlayableMovie[]>([]);
  const [autoPlayToken, setAutoPlayToken] = useState<number>(0);
  const [isTheaterMode, setIsTheaterMode] = useState<boolean>(false);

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
  const [splitModalOpen, setSplitModalOpen] = useState(false);
  const [splitTargetMovie, setSplitTargetMovie] = useState<PlayableMovie | null>(null);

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
        ghUrl
          ? fetch(`/api/github?repo=${encodeURIComponent(ghUrl)}`, { credentials: 'include' })
          : Promise.resolve(null),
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
    return Array.from(new Set(allLibraryMovies.map((m) => m.folder)));
  }, [allLibraryMovies]);

  const filteredMovies = useMemo(() => {
    return allLibraryMovies.filter((m) => {
      const matchFolder = selectedFolder === 'all' || m.folder === selectedFolder;
      const q = searchQuery.trim().toLowerCase();
      const matchSearch =
        !q ||
        m.name.toLowerCase().includes(q) ||
        m.filename.toLowerCase().includes(q) ||
        m.folder.toLowerCase().includes(q);
      return matchFolder && matchSearch;
    });
  }, [allLibraryMovies, selectedFolder, searchQuery]);

  const resumableMovies = useMemo(() => {
    return allLibraryMovies
      .filter((m) => {
        const p = watchProgress[m.id];
        return p && p.currentTime > 5 && (!p.duration || p.currentTime < p.duration - 10);
      })
      .sort((a, b) => (watchProgress[b.id]?.updatedAt || 0) - (watchProgress[a.id]?.updatedAt || 0))
      .slice(0, 4);
  }, [allLibraryMovies, watchProgress]);

  const watchQueue = useMemo(() => {
    const base = activePlaylist.length > 0 ? activePlaylist : allLibraryMovies;
    const q = queueSearch.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (m) =>
        m.id === activeMovie?.id ||
        m.name.toLowerCase().includes(q) ||
        m.filename.toLowerCase().includes(q)
    );
  }, [activePlaylist, allLibraryMovies, queueSearch, activeMovie]);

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
  ): Promise<{ relativePath?: string }> => {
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
          try {
            const parsed = JSON.parse(xhr.responseText) as { relativePath?: string };
            resolve(parsed);
          } catch {
            resolve({});
          }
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

  const uploadSingleFile = async (file: File): Promise<string | null> => {
    const CHUNK_SIZE = 4 * 1024 * 1024;
    const totalChunks = Math.max(1, Math.ceil(file.size / CHUNK_SIZE));
    const uploadId = `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    let uploadedRelPath: string | null = null;

    for (let idx = 0; idx < totalChunks; idx++) {
      const start = idx * CHUNK_SIZE;
      const end = Math.min(file.size, start + CHUNK_SIZE);
      const chunk = file.slice(start, end);

      const res = await uploadChunk(chunk, file.name, uploadId, idx, totalChunks, (loadedInChunk) => {
        const totalLoaded = start + loadedInChunk;
        const pct = file.size > 0 ? Math.min(100, Math.round((totalLoaded / file.size) * 100)) : 100;
        setUploading({ filename: file.name, pct });
      });
      if (res.relativePath) {
        uploadedRelPath = res.relativePath;
      }
    }

    return uploadedRelPath;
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

  const renderPosterImage = (movie: PlayableMovie) => (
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
  );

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
      <header className="sticky top-0 z-30 bg-[#060608]/95 backdrop-blur-md border-b border-zinc-800/75">
        <div className="max-w-[1560px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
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
              Trang chủ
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
              Đang phát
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
              ['library', 'Trang chủ'],
              ['player', 'Đang phát'],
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
      <main className="flex-1 w-full max-w-[1560px] mx-auto px-4 sm:px-6 py-6 space-y-6">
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

        {/* TAB 1: YOUTUBE WATCH VIEW (Player + Sticky Up-Next Sidebar) */}
        {activeTab === 'player' && (
          <div>
            {activeMovie ? (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <div className={isTheaterMode ? 'lg:col-span-12' : 'lg:col-span-8'}>
                  <VideoTheater
                    movie={activeMovie}
                    playlist={activePlaylist.length > 0 ? activePlaylist : allLibraryMovies}
                    watchProgress={watchProgress}
                    hasFfmpeg={hasFfmpeg}
                    autoPlayToken={autoPlayToken}
                    isTheaterMode={isTheaterMode}
                    onToggleTheaterMode={() => setIsTheaterMode((v) => !v)}
                    onSaveProgress={handleSaveProgress}
                    onSelectMovie={(m) => handlePlayMovie(m, activePlaylist)}
                    onUploadToServerForTranscode={() => uploadInputRef.current?.click()}
                    onClose={() => setActiveTab('library')}
                  />
                </div>

                {/* YouTube Up-Next Sidebar */}
                {(activePlaylist.length > 1 || allLibraryMovies.length > 1) && (
                  <aside
                    className={`${
                      isTheaterMode
                        ? 'lg:col-span-12'
                        : 'lg:col-span-4 lg:sticky lg:top-20 lg:max-h-[calc(100vh-6.25rem)]'
                    } bg-[#0B0B0F] border border-zinc-800/80 rounded-2xl p-4 flex flex-col gap-3`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <h3 className="text-sm font-semibold text-white">
                        Tiếp theo ({watchQueue.length})
                      </h3>
                      {(activePlaylist.length > 4 || allLibraryMovies.length > 4) && (
                        <div className="relative w-44">
                          <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="text"
                            value={queueSearch}
                            onChange={(e) => setQueueSearch(e.target.value)}
                            placeholder="Lọc hàng chờ..."
                            className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-zinc-600"
                          />
                        </div>
                      )}
                    </div>

                    <div
                      className={`yt-scroll overflow-y-auto pr-1 ${
                        isTheaterMode
                          ? 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-[420px]'
                          : 'flex flex-col gap-2 max-h-[540px] lg:max-h-[calc(100vh-11.5rem)]'
                      }`}
                    >
                      {watchQueue.map((m) => {
                        const isCurrent = m.id === activeMovie.id;
                        const prog = watchProgress[m.id];
                        const pct =
                          prog && prog.duration > 0
                            ? Math.min(100, (prog.currentTime / prog.duration) * 100)
                            : 0;

                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => handlePlayMovie(m, activePlaylist)}
                            className={`group flex items-start gap-3 p-2 rounded-xl text-left transition-colors cursor-pointer ${
                              isCurrent
                                ? 'bg-zinc-800/80 border border-zinc-700'
                                : 'border border-transparent hover:bg-zinc-900/90'
                            }`}
                          >
                            <div className="relative w-36 sm:w-40 aspect-video rounded-lg overflow-hidden bg-zinc-950 shrink-0">
                              {renderPosterImage(m)}
                              <div className="absolute inset-0 bg-black/25 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                                <Play className="w-5 h-5 text-white fill-current" />
                              </div>
                              {pct > 1 && (
                                <div className="absolute inset-x-0 bottom-0 h-1 bg-zinc-800">
                                  <div
                                    className="h-full bg-rose-600"
                                    style={{ width: `${pct}%` }}
                                  />
                                </div>
                              )}
                            </div>

                            <div className="min-w-0 flex-1 py-0.5 space-y-1">
                              <div
                                className={`text-sm font-medium leading-snug line-clamp-2 ${
                                  isCurrent ? 'text-rose-400' : 'text-zinc-100 group-hover:text-white'
                                }`}
                              >
                                {m.name}
                              </div>
                              <div className="text-xs text-zinc-400 truncate">
                                {m.folder}
                              </div>
                              <div className="text-[11px] text-zinc-500 font-mono tabular-nums truncate">
                                {m.ext} · {formatBytes(m.size)}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </aside>
                )}
              </div>
            ) : (
              <div className="border border-zinc-800/90 bg-zinc-900/40 rounded-2xl p-10 text-center space-y-4">
                <Film className="w-10 h-10 text-zinc-500 mx-auto" />
                <div className="space-y-1">
                  <h2 className="text-lg font-semibold text-zinc-100">Chưa chọn video nào</h2>
                  <p className="text-sm text-zinc-400">
                    Chọn một video từ trang chủ, kết nối kho GitHub hoặc mở nhanh một file từ máy tính.
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setActiveTab('library')}
                    className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-sm font-medium transition-colors cursor-pointer"
                  >
                    Về trang chủ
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

        {/* TAB 2: YOUTUBE HOME FEED */}
        {activeTab === 'library' && (
          <div className="space-y-6">
            {/* Search & Utility Bar + YouTube-style Filter Chips */}
            <div className="space-y-3.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="relative flex-1 max-w-xl">
                  <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Tìm video trong thư mục hoặc GitHub Release..."
                    className="w-full pl-10 pr-4 py-2.5 rounded-full bg-zinc-900/90 border border-zinc-800 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-zinc-600"
                  />
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-2.5 flex-wrap">
                  <button
                    type="button"
                    onClick={() => instantOpenRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-xs font-medium text-zinc-200 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    Mở file trên máy
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setSplitTargetMovie(localMovies[0] || null);
                      setSplitModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-xs font-medium text-zinc-200 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Scissors className="w-3.5 h-3.5" />
                    Chia nhỏ video
                  </button>

                  <button
                    type="button"
                    onClick={() => fetchMovies()}
                    disabled={loading}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-xs font-medium text-zinc-200 transition-colors cursor-pointer whitespace-nowrap"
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

              {/* YouTube Category / Folder Chip Row */}
              {allLibraryMovies.length > 0 && (
                <div className="flex items-center justify-between gap-4 border-b border-zinc-800/70 pb-3.5">
                  <div className="yt-scroll flex items-center gap-2 overflow-x-auto pb-1">
                    <button
                      type="button"
                      onClick={() => setSelectedFolder('all')}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        selectedFolder === 'all'
                          ? 'bg-zinc-100 text-zinc-950'
                          : 'bg-zinc-900 text-zinc-300 hover:bg-zinc-800'
                      }`}
                    >
                      Tất cả ({allLibraryMovies.length})
                    </button>
                    {folderTabs.map((folder) => (
                      <button
                        key={folder}
                        type="button"
                        onClick={() => setSelectedFolder(folder)}
                        className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                          selectedFolder === folder
                            ? 'bg-zinc-100 text-zinc-950'
                            : 'bg-zinc-900 text-zinc-300 hover:bg-zinc-800'
                        }`}
                      >
                        {folder}
                      </button>
                    ))}
                  </div>
                  <span className="hidden sm:inline text-xs text-zinc-500 font-mono tabular-nums whitespace-nowrap">
                    {filteredMovies.length} video
                  </span>
                </div>
              )}
            </div>

            {/* Empty Onboarding Split when no movies yet */}
            {!loading && allLibraryMovies.length === 0 && (
              <section className="grid grid-cols-1 lg:grid-cols-12 gap-0 items-stretch border border-zinc-800/80 bg-[#0D0D11] rounded-2xl overflow-hidden">
                <div className="lg:col-span-7 p-7 sm:p-10 flex flex-col justify-between gap-7">
                  <div className="space-y-3.5">
                    <div className="text-xs font-mono text-zinc-400 truncate">
                      Thư mục quét video: {rootDir}
                    </div>
                    <h1 className="text-2xl sm:text-4xl font-bold text-white tracking-tight text-balance">
                      Chưa có video nào trong thư mục server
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
                      Tải video vào thư mục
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
                      alt="Phòng chiếu CineGit"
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
            )}

            {/* Continue Watching Strip */}
            {!loading &&
              resumableMovies.length > 0 &&
              selectedFolder === 'all' &&
              !searchQuery.trim() && (
                <section className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-semibold text-white">Tiếp tục xem</h2>
                    <span className="text-xs text-zinc-500">
                      Nhấn để phát tiếp từ vị trí đã lưu
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    {resumableMovies.map((movie) => {
                      const prog = watchProgress[movie.id];
                      const pct =
                        prog && prog.duration > 0
                          ? Math.min(100, (prog.currentTime / prog.duration) * 100)
                          : 0;
                      return (
                        <button
                          key={`resume-${movie.id}`}
                          type="button"
                          onClick={() => handlePlayMovie(movie, allLibraryMovies)}
                          className="group flex items-center gap-3 p-2.5 rounded-xl bg-[#0D0D11] border border-zinc-800/80 hover:border-zinc-700 text-left transition-colors cursor-pointer"
                        >
                          <div className="relative w-28 aspect-video rounded-lg overflow-hidden bg-zinc-950 shrink-0">
                            {renderPosterImage(movie)}
                            <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                              <Play className="w-4 h-4 text-white fill-current" />
                            </div>
                            {pct > 1 && (
                              <div className="absolute inset-x-0 bottom-0 h-1 bg-zinc-800">
                                <div className="h-full bg-rose-600" style={{ width: `${pct}%` }} />
                              </div>
                            )}
                          </div>
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="text-sm font-medium text-zinc-100 group-hover:text-white line-clamp-1">
                              {movie.name}
                            </div>
                            <div className="text-xs text-rose-400 font-mono tabular-nums">
                              Từ {formatTime(prog.currentTime)}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}

            {loadError && (
              <div className="p-4 rounded-xl border border-rose-900/60 bg-rose-950/30 text-sm text-rose-200">
                {loadError}
              </div>
            )}

            {/* Loading skeletons */}
            {loading && allLibraryMovies.length === 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-7">
                {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                  <div key={n} className="space-y-3 animate-pulse">
                    <div className="aspect-video bg-zinc-900 rounded-xl" />
                    <div className="flex gap-3">
                      <div className="w-9 h-9 rounded-full bg-zinc-900 shrink-0" />
                      <div className="flex-1 space-y-2">
                        <div className="h-4 bg-zinc-900 rounded w-4/5" />
                        <div className="h-3 bg-zinc-900 rounded w-1/2" />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* YouTube-Style 4-Column Responsive Video Grid */}
            {!loading && filteredMovies.length > 0 && viewMode === 'grid' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-7">
                {filteredMovies.map((movie) => {
                  const prog = watchProgress[movie.id];
                  const pct =
                    prog && prog.duration > 0
                      ? Math.min(100, (prog.currentTime / prog.duration) * 100)
                      : 0;
                  const isConfirming = confirmDeleteId === movie.id;

                  return (
                    <article key={movie.id} className="group flex flex-col">
                      <button
                        type="button"
                        onClick={() => handlePlayMovie(movie, filteredMovies)}
                        className="relative aspect-video rounded-xl bg-zinc-950 overflow-hidden cursor-pointer text-left w-full"
                      >
                        {renderPosterImage(movie)}
                        <div className="absolute inset-0 bg-black/20 opacity-0 group-hover:opacity-100 transition-opacity duration-150 flex items-center justify-center">
                          <span className="w-12 h-12 rounded-full bg-black/75 text-white flex items-center justify-center shadow-lg">
                            <Play className="w-5 h-5 fill-current ml-0.5" />
                          </span>
                        </div>

                        {pct > 1 && (
                          <div className="absolute inset-x-0 bottom-0 h-1 bg-zinc-800/90">
                            <div className="h-full bg-rose-600" style={{ width: `${pct}%` }} />
                          </div>
                        )}
                      </button>

                      <div className="pt-3 flex items-start gap-3">
                        <button
                          type="button"
                          onClick={() => handlePlayMovie(movie, filteredMovies)}
                          aria-hidden="true"
                          tabIndex={-1}
                          className="w-9 h-9 rounded-full bg-zinc-900 border border-zinc-800 text-xs font-bold text-zinc-300 flex items-center justify-center shrink-0 cursor-pointer"
                        >
                          {movie.folder.charAt(0).toUpperCase()}
                        </button>

                        <div className="min-w-0 flex-1 space-y-1">
                          <button
                            type="button"
                            onClick={() => handlePlayMovie(movie, filteredMovies)}
                            className="text-[15px] font-semibold text-zinc-100 group-hover:text-white leading-snug line-clamp-2 text-left w-full cursor-pointer"
                          >
                            {movie.name}
                          </button>

                          <div className="text-xs text-zinc-400 truncate">
                            {movie.folder}
                          </div>

                          {/* Unboxed inline metadata — zero-pill discipline */}
                          <div className="flex flex-wrap items-center gap-x-1.5 text-xs text-zinc-500 font-mono tabular-nums">
                            <span>{movie.ext}</span>
                            <span aria-hidden="true">·</span>
                            <span>{formatBytes(movie.size)}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-sans">
                              {movie.subtitles.length > 0
                                ? `${movie.subtitles.length} phụ đề`
                                : movie.modifiedAt
                                ? formatRelativeDate(movie.modifiedAt)
                                : movie.source === 'github'
                                ? 'GitHub Release'
                                : 'File cục bộ'}
                            </span>
                          </div>
                        </div>

                        {movie.source !== 'github' && (
                          <div className="shrink-0 pt-0.5 flex items-center gap-1">
                            {movie.source === 'local-server' && !isConfirming && (
                              <button
                                type="button"
                                onClick={() => {
                                  setSplitTargetMovie(movie);
                                  setSplitModalOpen(true);
                                }}
                                title="Chia nhỏ video thành nhiều phần"
                                aria-label={`Chia nhỏ ${movie.name}`}
                                className="p-1 text-zinc-600 hover:text-zinc-200 transition-colors cursor-pointer"
                              >
                                <Scissors className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {isConfirming ? (
                              <div className="flex items-center gap-1.5 text-xs">
                                <button
                                  type="button"
                                  onClick={() => handleDeleteMovie(movie)}
                                  className="text-rose-400 hover:text-rose-300 font-medium cursor-pointer inline-flex items-center gap-0.5"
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
                                className="p-1 text-zinc-600 hover:text-rose-400 transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        )}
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
                        <div className="relative w-24 aspect-video rounded-lg overflow-hidden bg-zinc-950 shrink-0">
                          {renderPosterImage(movie)}
                        </div>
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
                Không tìm thấy video nào khớp với bộ lọc hiện tại.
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
      <footer className="border-t border-zinc-800/70 py-5 px-4 sm:px-6 mt-auto">
        <div className="max-w-[1560px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-zinc-500">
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

      <SplitVideoModal
        open={splitModalOpen}
        initialMovie={splitTargetMovie}
        localMovies={localMovies}
        hasFfmpeg={hasFfmpeg}
        onClose={() => setSplitModalOpen(false)}
        onUploadAndSplitFile={async (file) => {
          setUploading({ filename: file.name, pct: 0 });
          const relPath = await uploadSingleFile(file);
          setUploading(null);
          await fetchMovies();
          return relPath;
        }}
        onSplitCompleted={async (folder, firstPartPath) => {
          const localRes = await fetch('/api/movies');
          if (localRes.ok) {
            const localData: { rootDir: string; hasFfmpeg?: boolean; movies: LocalMovieApi[] } =
              await localRes.json();
            const serverFfmpeg = localData.hasFfmpeg !== false;
            const mapped = localData.movies.map((m) => mapLocalMovie(m, serverFfmpeg));
            setLocalMovies(mapped);
            setSelectedFolder(folder);
            if (firstPartPath) {
              const folderPlaylist = mapped.filter((m) => m.folder === folder);
              const firstMovie =
                folderPlaylist.find((m) => m.relativePath === firstPartPath) || folderPlaylist[0];
              if (firstMovie) {
                handlePlayMovie(firstMovie, folderPlaylist);
              }
            }
          } else {
            await fetchMovies();
          }
        }}
      />
    </div>
  );
}
