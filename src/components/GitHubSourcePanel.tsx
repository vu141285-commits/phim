import React, { useEffect, useState } from 'react';
import { ArrowUp, Folder, GitBranch, Play, Search } from 'lucide-react';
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

      const res = await fetch(`/api/github?${params.toString()}`);
      const data: GitHubResponse = await res.json();
      if (!res.ok) {
        setError(data.error || 'Không thể tải dữ liệu từ GitHub.');
        setResult(null);
      } else {
        setResult(data);
        setCurrentPath(data.path || '');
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
  });

  const playableList = result
    ? result.videos.map((v) =>
        toPlayable(v, result.owner, result.repo, result.tag ? `Release ${result.tag}` : currentPath)
      )
    : [];

  return (
    <div className="space-y-8">
      <div className="border border-zinc-800/90 bg-zinc-900/50 rounded-xl p-6 space-y-5">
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
              placeholder="Ví dụ: https://github.com/vu141285-commits/phim/releases/tag/no"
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
