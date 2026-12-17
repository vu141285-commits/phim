import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUp, Folder, GitBranch, LogIn, LogOut, Play, Search, Upload } from 'lucide-react';
import { isTrustedOAuthOrigin } from '../lib/oauthOrigin';
import type { GitHubMovieApi, PlayableMovie } from '../types/movie';
import { formatBytes } from '../utils/format';

interface GitHubSourcePanelProps {
  activeSourceUrl: string;
  onSourceUrlChange: (url: string) => void;
  onPlayMovie: (movie: PlayableMovie, list: PlayableMovie[]) => void;
}

interface GitHubResponse {
  mode?: 'release' | 'releases-list' | 'contents';
  owner: string;
  repo: string;
  branch: string;
  tag?: string;
  releaseName?: string;
  path: string;
  dirs: Array<{ name: string; path: string; tag?: string }>;
  videos: GitHubMovieApi[];
  error?: string;
}

interface AuthStatusResponse {
  connected: boolean;
  user: {
    login: string;
    name: string | null;
    avatarUrl: string | null;
  } | null;
  oauthConfigured: boolean;
}

const RECENT_REPOS_KEY = 'cinegit_recent_github_repos_v1';

export const GitHubSourcePanel: React.FC<GitHubSourcePanelProps> = ({
  activeSourceUrl,
  onSourceUrlChange,
  onPlayMovie,
}) => {
  const [repoInput, setRepoInput] = useState(activeSourceUrl);
  const [branchInput, setBranchInput] = useState('');
  const [currentPath, setCurrentPath] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<GitHubResponse | null>(null);
  const [recentRepos, setRecentRepos] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(RECENT_REPOS_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  // GitHub OAuth state
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  // Release upload state
  const [targetOwnerRepo, setTargetOwnerRepo] = useState('vu141285-commits/phim');
  const [targetTag, setTargetTag] = useState('meocuocsong');
  const [releaseUploadState, setReleaseUploadState] = useState<{
    stage: 'chunking' | 'publishing';
    filename: string;
    pct: number;
  } | null>(null);
  const [releaseUploadMsg, setReleaseUploadMsg] = useState<string | null>(null);
  const releaseFileInputRef = useRef<HTMLInputElement>(null);

  const stopPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  const fetchAuthStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/status', { credentials: 'include' });
      if (res.ok) {
        const data: AuthStatusResponse = await res.json();
        setAuthStatus(data);
        return data;
      }
    } catch {
      // Ignore transient status fetch failure
    }
    return null;
  }, []);

  useEffect(() => {
    fetchAuthStatus();
  }, [fetchAuthStatus]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!isTrustedOAuthOrigin(event.origin)) return;
      if (!popupRef.current || event.source !== popupRef.current) return;

      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setAuthError(null);
        fetchAuthStatus();
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setAuthError(event.data.error || 'Đăng nhập GitHub thất bại.');
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPolling();
    };
  }, [fetchAuthStatus]);

  const handleGitHubLogin = async () => {
    setAuthError(null);
    setConnecting(true);
    try {
      const res = await fetch('/api/auth/url', { credentials: 'include' });
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        setConnecting(false);
        setAuthError(data.error || 'Không thể khởi tạo phiên đăng nhập GitHub.');
        return;
      }

      const popup = window.open(data.url, 'github_oauth_popup', 'width=600,height=720');
      if (!popup) {
        setConnecting(false);
        setAuthError('Trình duyệt đã chặn cửa sổ popup. Vui lòng cho phép popup để đăng nhập GitHub.');
        return;
      }

      popupRef.current = popup;
      stopPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        await fetchAuthStatus();
      }, 500);
    } catch {
      setConnecting(false);
      setAuthError('Lỗi kết nối khi lấy đường dẫn đăng nhập GitHub.');
    }
  };

  const handleGitHubLogout = async () => {
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
      });
      await fetchAuthStatus();
    } catch {
      // Ignore logout errors
    }
  };

  const fetchRepo = async (repoStr: string, branchStr: string, folderPath: string) => {
    const trimmed = repoStr.trim();
    if (!trimmed) {
      setError('Vui lòng nhập tên kho GitHub, link thư mục hoặc link GitHub Releases.');
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ repo: trimmed });
      if (branchStr.trim()) params.set('branch', branchStr.trim());
      if (folderPath) params.set('path', folderPath);

      const res = await fetch(`/api/github?${params.toString()}`, { credentials: 'include' });
      const data: GitHubResponse = await res.json();
      if (!res.ok) {
        setError(data.error || 'Không thể tải dữ liệu từ GitHub.');
        setResult(null);
      } else {
        setResult(data);
        setCurrentPath(data.path || '');
        if (data.owner && data.repo) {
          setTargetOwnerRepo(`${data.owner}/${data.repo}`);
        }
        if (data.tag) {
          setTargetTag(data.tag);
        }
        onSourceUrlChange(trimmed);
        const updated = [trimmed, ...recentRepos.filter((r) => r !== trimmed)].slice(0, 5);
        setRecentRepos(updated);
        try {
          localStorage.setItem(RECENT_REPOS_KEY, JSON.stringify(updated));
        } catch {
          // Ignore storage error
        }
      }
    } catch {
      setError('Lỗi kết nối khi gọi API GitHub.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (activeSourceUrl && !result && !loading) {
      fetchRepo(activeSourceUrl, '', '');
    }
  }, []);

  const uploadChunkToServer = (
    chunk: Blob,
    fileName: string,
    uploadId: string,
    chunkIndex: number,
    totalChunks: number,
    onBytes: (loaded: number) => void
  ): Promise<{ relativePath?: string }> => {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/upload-chunk');
      xhr.setRequestHeader('x-file-name', encodeURIComponent(fileName));
      xhr.setRequestHeader('x-upload-id', uploadId);
      xhr.setRequestHeader('x-chunk-index', String(chunkIndex));
      xhr.setRequestHeader('x-total-chunks', String(totalChunks));

      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onBytes(e.loaded);
      };

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            resolve(JSON.parse(xhr.responseText));
          } catch {
            resolve({});
          }
        } else {
          try {
            const err = JSON.parse(xhr.responseText);
            reject(new Error(err.error || `Tải lên thất bại (HTTP ${xhr.status}).`));
          } catch {
            reject(new Error(`Tải lên thất bại (HTTP ${xhr.status}).`));
          }
        }
      };
      xhr.onerror = () => reject(new Error('Mất kết nối khi tải mảnh file lên server.'));
      xhr.send(chunk);
    });
  };

  const handleUploadToGitHubRelease = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const parts = targetOwnerRepo.trim().split('/').filter(Boolean);
    if (parts.length < 2 || !targetTag.trim()) {
      setReleaseUploadMsg('Vui lòng nhập đúng kho đích (dạng owner/repo) và tên Tag Release.');
      return;
    }

    const [owner, repo] = parts;
    const tag = targetTag.trim();
    setReleaseUploadMsg(null);

    try {
      for (const file of Array.from(files)) {
        const CHUNK_SIZE = 4 * 1024 * 1024;
        const totalChunks = Math.max(1, Math.ceil(file.size / CHUNK_SIZE));
        const uploadId = `ghrel_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        let relativePath = file.name;

        for (let idx = 0; idx < totalChunks; idx++) {
          const start = idx * CHUNK_SIZE;
          const end = Math.min(file.size, start + CHUNK_SIZE);
          const resp = await uploadChunkToServer(
            file.slice(start, end),
            file.name,
            uploadId,
            idx,
            totalChunks,
            (loaded) => {
              const pct = file.size > 0 ? Math.min(85, Math.round(((start + loaded) / file.size) * 85)) : 85;
              setReleaseUploadState({ stage: 'chunking', filename: file.name, pct });
            }
          );
          if (resp.relativePath) relativePath = resp.relativePath;
        }

        setReleaseUploadState({ stage: 'publishing', filename: file.name, pct: 90 });

        const pubRes = await fetch('/api/github/publish-asset', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            relativePath,
            owner,
            repo,
            tag,
            removeLocalAfterUpload: true,
          }),
        });
        const pubData = (await pubRes.json()) as { ok?: boolean; error?: string };
        if (!pubRes.ok) {
          throw new Error(pubData.error || `Không thể đẩy file lên GitHub Release (HTTP ${pubRes.status}).`);
        }
      }

      setReleaseUploadState(null);
      setReleaseUploadMsg(`Đã tải video lên GitHub Release ${owner}/${repo} (tag: ${tag}) thành công.`);
      const nextUrl = `https://github.com/${owner}/${repo}/releases/tag/${tag}`;
      setRepoInput(nextUrl);
      await fetchRepo(nextUrl, '', '');
    } catch (err) {
      setReleaseUploadState(null);
      setReleaseUploadMsg(err instanceof Error ? err.message : 'Có lỗi khi đẩy video lên GitHub.');
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    fetchRepo(repoInput, branchInput, '');
  };

  const goUpFolder = () => {
    if (!currentPath) return;
    if (result?.mode === 'release') {
      const releasesUrl = `https://github.com/${result.owner}/${result.repo}/releases`;
      setRepoInput(releasesUrl);
      fetchRepo(releasesUrl, '', '');
      return;
    }
    const parts = currentPath.split('/').filter(Boolean);
    parts.pop();
    const nextPath = parts.join('/');
    fetchRepo(repoInput, branchInput, nextPath);
  };

  const toPlayable = (v: GitHubMovieApi, owner: string, repo: string, tagOrPath: string): PlayableMovie => ({
    id: `gh:${owner}/${repo}/${v.path}`,
    name: v.name,
    filename: v.filename,
    folder: `${owner}/${repo}${tagOrPath ? ' · ' + tagOrPath : ''}`,
    ext: v.ext,
    size: v.size,
    streamUrl: v.streamUrl || `/api/github/stream?url=${encodeURIComponent(v.downloadUrl)}&filename=${encodeURIComponent(v.filename)}`,
    downloadUrl: v.downloadUrl,
    posterUrl: v.posterUrl,
    subtitles: v.subtitles.map((s) => ({
      label: s.label,
      lang: s.lang,
      url: `/api/github/subtitle?url=${encodeURIComponent(s.downloadUrl)}`,
      ext: s.ext,
    })),
    source: 'github',
    nativePlayable: v.nativePlayable,
  });

  const playableList = result
    ? result.videos.map((v) =>
        toPlayable(v, result.owner, result.repo, result.tag ? `Release ${result.tag}` : currentPath)
      )
    : [];

  const callbackUrlDisplay = `${window.location.origin}/auth/callback`;

  return (
    <div className="space-y-8">
      {/* Hidden input for GitHub Release Upload */}
      <input
        ref={releaseFileInputRef}
        type="file"
        multiple
        accept=".mp4,.m4v,.webm,.mkv,.mov,.avi,.flv,.wmv,.ts,.m2ts,.mts,.vob,.3gp,.3g2,.mpg,.mpeg,.rmvb,.rm,.asf,.divx,.f4v,.ogv,.ogg,.mxf,.mp3,.m4a,.wav,.flac,.aac,.opus,.vtt,.srt,.ass,.ssa,.jpg,.jpeg,.png,.webp"
        className="hidden"
        onChange={(e) => {
          handleUploadToGitHubRelease(e.target.files);
          e.target.value = '';
        }}
      />

      {/* GitHub Account OAuth + Direct Release Upload */}
      <div className="border border-zinc-800/80 bg-[#0D0D11] rounded-2xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold text-zinc-100 tracking-tight">
              Tài khoản GitHub &amp; Tải video lên Release
            </h2>
            <p className="text-xs sm:text-sm text-zinc-400">
              Đăng nhập bằng tài khoản GitHub để đẩy file phim (tối đa 2 GB/file) trực tiếp lên GitHub Releases mà không cần mở trang web GitHub thủ công.
            </p>
          </div>

          {authStatus?.connected && authStatus.user ? (
            <div className="flex items-center gap-3 shrink-0">
              <div className="flex items-center gap-2.5 text-sm text-zinc-200">
                {authStatus.user.avatarUrl && (
                  <img
                    src={authStatus.user.avatarUrl}
                    alt={authStatus.user.login}
                    referrerPolicy="no-referrer"
                    className="w-7 h-7 rounded-full border border-zinc-700"
                  />
                )}
                <span className="font-mono text-xs sm:text-sm">@{authStatus.user.login}</span>
              </div>
              <button
                type="button"
                onClick={handleGitHubLogout}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-xs font-medium text-zinc-300 transition-colors cursor-pointer whitespace-nowrap"
              >
                <LogOut className="w-3.5 h-3.5" />
                Đăng xuất
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleGitHubLogin}
              disabled={connecting}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-zinc-100 hover:bg-white disabled:opacity-60 text-zinc-950 text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <LogIn className="w-4 h-4" />
              {connecting ? 'Đang kết nối...' : 'Đăng nhập GitHub'}
            </button>
          )}
        </div>

        {authError && (
          <div className="p-3.5 rounded-lg bg-rose-950/40 border border-rose-900/60 text-xs sm:text-sm text-rose-200">
            {authError}
          </div>
        )}

        {authStatus && !authStatus.oauthConfigured && (
          <div className="p-4 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-zinc-400 space-y-2">
            <p className="text-zinc-200 font-medium">
              Cần cấu hình GitHub OAuth App (1 lần) để bật nút Đăng nhập GitHub:
            </p>
            <p>
              1. Tạo OAuth App tại <code className="font-mono text-zinc-200">https://github.com/settings/developers</code> với Authorization callback URL là{' '}
              <code className="font-mono text-rose-300 select-all">{callbackUrlDisplay}</code>.
            </p>
            <p>
              2. Thêm <code className="font-mono text-zinc-200">GITHUB_CLIENT_ID</code> và <code className="font-mono text-zinc-200">GITHUB_CLIENT_SECRET</code> vào Settings &gt; Secrets (hoặc file <code className="font-mono text-zinc-200">.env</code> khi chạy trên máy).
            </p>
          </div>
        )}

        {authStatus?.connected && (
          <div className="pt-4 border-t border-zinc-800/80 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-5 space-y-1">
                <label className="block text-xs text-zinc-400">Kho GitHub đích (owner/repo)</label>
                <input
                  type="text"
                  value={targetOwnerRepo}
                  onChange={(e) => setTargetOwnerRepo(e.target.value)}
                  placeholder="vu141285-commits/phim"
                  className="w-full px-3.5 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-sm text-zinc-100 font-mono focus:outline-none focus:border-rose-500"
                />
              </div>

              <div className="md:col-span-3 space-y-1">
                <label className="block text-xs text-zinc-400">Release Tag</label>
                <input
                  type="text"
                  value={targetTag}
                  onChange={(e) => setTargetTag(e.target.value)}
                  placeholder="no"
                  className="w-full px-3.5 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-sm text-zinc-100 font-mono focus:outline-none focus:border-rose-500"
                />
              </div>

              <div className="md:col-span-4">
                <button
                  type="button"
                  disabled={Boolean(releaseUploadState)}
                  onClick={() => releaseFileInputRef.current?.click()}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-white text-sm font-medium transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Upload className="w-4 h-4" />
                  {releaseUploadState ? 'Đang tải lên...' : 'Chọn video đẩy lên Release'}
                </button>
              </div>
            </div>

            {releaseUploadState && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs text-zinc-300">
                  <span className="truncate">
                    {releaseUploadState.stage === 'chunking'
                      ? `Đang gửi lên server: ${releaseUploadState.filename}`
                      : `Đang đẩy lên GitHub Release: ${releaseUploadState.filename}`}
                  </span>
                  <span className="font-mono tabular-nums text-rose-400">{releaseUploadState.pct}%</span>
                </div>
                <div className="w-full h-1.5 bg-zinc-800 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-rose-500 transition-all duration-150"
                    style={{ width: `${releaseUploadState.pct}%` }}
                  />
                </div>
              </div>
            )}

            {releaseUploadMsg && (
              <p className="text-xs sm:text-sm text-zinc-200">{releaseUploadMsg}</p>
            )}
          </div>
        )}
      </div>

      {/* Browse GitHub Repo / Release */}
      <div className="border border-zinc-800/80 bg-[#0D0D11] rounded-2xl p-6 space-y-5">
        <div className="space-y-1.5">
          <h2 className="text-xl font-semibold text-zinc-100 tracking-tight">
            Mở kho phim từ GitHub Repo hoặc GitHub Releases
          </h2>
          <p className="text-sm text-zinc-400 max-w-2xl">
            Dán link <code className="font-mono text-zinc-200">https://github.com/owner/repo/releases/tag/...</code>, link thư mục GitHub hoặc nhập <code className="font-mono text-zinc-200">owner/repo</code> để đọc danh sách phim và phát trực tiếp qua luồng HTTP Range.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-7 relative">
            <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={repoInput}
              onChange={(e) => setRepoInput(e.target.value)}
              placeholder="Ví dụ: https://github.com/vu141285-commits/phim/releases"
              className="w-full pl-10 pr-4 py-2.5 rounded-lg bg-zinc-950 border border-zinc-800 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-rose-500 transition-colors"
            />
          </div>

          <div className="md:col-span-3 relative">
            <GitBranch className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={branchInput}
              onChange={(e) => setBranchInput(e.target.value)}
              placeholder="Nhánh (nếu cần)"
              className="w-full pl-10 pr-4 py-2.5 rounded-lg bg-zinc-950 border border-zinc-800 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-rose-500 transition-colors"
            />
          </div>

          <div className="md:col-span-2">
            <button
              type="submit"
              disabled={loading}
              className="w-full px-4 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-white text-sm font-medium transition-colors cursor-pointer whitespace-nowrap"
            >
              {loading ? 'Đang tải...' : 'Đọc thư mục'}
            </button>
          </div>
        </form>

        {recentRepos.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-zinc-400">
            <span>Nguồn đã mở gần đây:</span>
            {recentRepos.map((slug) => (
              <button
                key={slug}
                type="button"
                onClick={() => {
                  setRepoInput(slug);
                  fetchRepo(slug, branchInput, '');
                }}
                className="font-mono text-zinc-200 hover:text-rose-400 underline underline-offset-4 cursor-pointer truncate max-w-xs"
              >
                {slug}
              </button>
            ))}
          </div>
        )}

        {error && (
          <div className="p-3.5 rounded-lg bg-rose-950/40 border border-rose-900/60 text-xs sm:text-sm text-rose-200">
            {error}
          </div>
        )}
      </div>

      {result && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-4 border-b border-zinc-800/80 pb-3">
            <div className="flex items-center gap-2 text-sm text-zinc-300 font-mono min-w-0 truncate">
              <span className="font-semibold text-white">
                {result.owner}/{result.repo}
              </span>
              {currentPath && (
                <>
                  <span className="text-zinc-600">/</span>
                  <span className="truncate text-zinc-400">{currentPath}</span>
                </>
              )}
            </div>

            {currentPath && (
              <button
                type="button"
                onClick={goUpFolder}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-800 hover:bg-zinc-900 text-xs text-zinc-300 transition-colors cursor-pointer shrink-0"
              >
                <ArrowUp className="w-3.5 h-3.5" />
                {result.mode === 'release' ? 'Xem tất cả Releases' : 'Lên 1 cấp'}
              </button>
            )}
          </div>

          {/* Subfolders / Release tags */}
          {result.dirs.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-3 md:grid-cols-4 gap-3">
              {result.dirs.map((d) => (
                <button
                  key={d.path}
                  type="button"
                  onClick={() => {
                    if (d.tag) {
                      const nextUrl = `https://github.com/${result.owner}/${result.repo}/releases/tag/${d.tag}`;
                      setRepoInput(nextUrl);
                      fetchRepo(nextUrl, '', '');
                    } else {
                      fetchRepo(repoInput, branchInput, d.path);
                    }
                  }}
                  className="flex items-center gap-2.5 p-3 rounded-lg border border-zinc-800/80 bg-zinc-900/40 hover:bg-zinc-900 hover:border-zinc-700 text-left transition-colors cursor-pointer"
                >
                  <Folder className="w-4 h-4 text-zinc-400 shrink-0" />
                  <span className="text-xs font-medium text-zinc-200 truncate">{d.name}</span>
                </button>
              ))}
            </div>
          )}

          {/* Video list */}
          {playableList.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {playableList.map((movie) => (
                <div
                  key={movie.id}
                  onClick={() => onPlayMovie(movie, playableList)}
                  className="group border border-zinc-800/80 bg-zinc-900/40 hover:bg-zinc-900 hover:border-zinc-700 rounded-xl p-4 flex items-center justify-between gap-4 transition-colors cursor-pointer"
                >
                  <div className="min-w-0 space-y-1">
                    <h3 className="text-sm font-semibold text-zinc-100 group-hover:text-white truncate">
                      {movie.name}
                    </h3>
                    <div className="flex items-center gap-2 text-xs text-zinc-400 font-mono tabular-nums">
                      <span>{movie.ext}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatBytes(movie.size)}</span>
                      {movie.subtitles.length > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-sans">{movie.subtitles.length} phụ đề</span>
                        </>
                      )}
                    </div>
                  </div>

                  <span className="w-9 h-9 rounded-lg bg-zinc-800 group-hover:bg-rose-600 text-zinc-200 group-hover:text-white flex items-center justify-center transition-colors shrink-0">
                    <Play className="w-4 h-4 fill-current ml-0.5" />
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="py-12 text-center border border-dashed border-zinc-800 rounded-xl text-sm text-zinc-400">
              Không tìm thấy file phim nào trong thư mục hoặc release này.
            </div>
          )}
        </div>
      )}
    </div>
  );
};
