import React, { useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  FolderOpen,
  Loader2,
  Play,
  Scissors,
  X,
} from 'lucide-react';
import type { PlayableMovie } from '../types/movie';
import { formatBytes } from '../utils/format';

interface SplitPartResult {
  name: string;
  relativePath: string;
  size: number;
}

interface SplitVideoModalProps {
  open: boolean;
  initialMovie: PlayableMovie | null;
  localMovies: PlayableMovie[];
  hasFfmpeg: boolean;
  onClose: () => void;
  onUploadAndSplitFile?: (file: File) => Promise<string | null>;
  onSplitCompleted: (folder: string, firstPartPath?: string) => Promise<void>;
}

const SIZE_PRESETS = [
  { label: '90 MB (Vừa chuẩn đẩy Git Repo)', value: 90 },
  { label: '45 MB (Nhẹ, tải nhanh)', value: 45 },
  { label: '500 MB (Vừa cho mạng trung bình)', value: 500 },
  { label: '1900 MB (Chuẩn GitHub Releases)', value: 1900 },
];

const MINUTE_PRESETS = [5, 10, 15, 30];

export const SplitVideoModal: React.FC<SplitVideoModalProps> = ({
  open,
  initialMovie,
  localMovies,
  hasFfmpeg,
  onClose,
  onUploadAndSplitFile,
  onSplitCompleted,
}) => {
  const [selectedPath, setSelectedPath] = useState<string>(
    initialMovie?.relativePath || localMovies[0]?.relativePath || ''
  );
  const [mode, setMode] = useState<'size' | 'time'>('size');
  const [maxPartMb, setMaxPartMb] = useState<number>(90);
  const [segmentMinutes, setSegmentMinutes] = useState<number>(10);
  const [running, setRunning] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<{
    folder: string;
    partCount: number;
    parts: SplitPartResult[];
  } | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setStatusMsg(null);
    setResult(null);
    if (initialMovie?.relativePath) {
      setSelectedPath(initialMovie.relativePath);
    } else if (localMovies.length > 0 && !selectedPath) {
      setSelectedPath(localMovies[0].relativePath || '');
    }
  }, [open, initialMovie, localMovies]);

  const activeMovie = useMemo(
    () => localMovies.find((m) => m.relativePath === selectedPath) || null,
    [localMovies, selectedPath]
  );

  const offlineCmd = useMemo(() => {
    const filename = activeMovie?.filename || initialMovie?.filename || 'ten-video.mp4';
    const stem = filename.replace(/\.[^.]+$/, '');
    const sec = mode === 'time' ? segmentMinutes * 60 : 300;
    return `ffmpeg -i "${filename}" -c copy -map 0:v? -map 0:a? -f segment -segment_time ${sec} -segment_start_number 1 -reset_timestamps 1 -movflags +faststart "${stem}_part%03d.mp4"`;
  }, [activeMovie, initialMovie, mode, segmentMinutes]);

  if (!open) return null;

  const runSplitOnPath = async (relativePath: string) => {
    setRunning(true);
    setErrorMsg(null);
    setResult(null);
    setStatusMsg('FFmpeg đang cắt video theo keyframe (không giảm chất lượng)...');

    try {
      const res = await fetch('/api/split-video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          file: relativePath,
          mode,
          maxPartMb,
          segmentMinutes,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Không thể chia nhỏ video.');
      }
      setStatusMsg(null);
      setResult({
        folder: data.folder,
        partCount: data.partCount,
        parts: data.parts || [],
      });
      await onSplitCompleted(data.folder, undefined);
    } catch (err) {
      setStatusMsg(null);
      setErrorMsg(err instanceof Error ? err.message : 'Lỗi khi chia nhỏ video.');
    } finally {
      setRunning(false);
    }
  };

  const handlePickAndSplitLocalFile = async (file: File | null) => {
    if (!file || !onUploadAndSplitFile) return;
    setRunning(true);
    setErrorMsg(null);
    setResult(null);
    setStatusMsg(`Đang tải "${file.name}" lên server để FFmpeg chia nhỏ...`);
    try {
      const uploadedRelPath = await onUploadAndSplitFile(file);
      if (!uploadedRelPath) {
        throw new Error('Không lấy được đường dẫn file sau khi tải lên.');
      }
      setSelectedPath(uploadedRelPath);
      await runSplitOnPath(uploadedRelPath);
    } catch (err) {
      setRunning(false);
      setStatusMsg(null);
      setErrorMsg(err instanceof Error ? err.message : 'Không thể tải file lên để chia.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-xl bg-[#0D0D11] border border-zinc-800 rounded-2xl shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-zinc-800/80 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Scissors className="w-4 h-4 text-rose-500" />
            <h2 className="text-base font-semibold text-white">
              Chia nhỏ video thành nhiều phần xem liên tục
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5 max-h-[80vh] overflow-y-auto yt-scroll">
          <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
            Cắt không mã hóa lại (<code className="font-mono text-zinc-200">-c copy</code>) để giữ 100% chất lượng gốc. Mỗi phần (<code className="font-mono text-zinc-200">_part001.mp4</code>, <code className="font-mono text-zinc-200">_part002.mp4</code>...) đều là file video hoàn chỉnh để xem riêng hoặc phát nối tiếp tự động trên CineGit.
          </p>

          {/* Select source file */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-medium text-zinc-300">
                Chọn video trên server
              </label>
              {onUploadAndSplitFile && (
                <>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="video/*,.mkv,.avi,.mov,.flv,.wmv,.ts"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0] || null;
                      e.target.value = '';
                      void handlePickAndSplitLocalFile(f);
                    }}
                  />
                  <button
                    type="button"
                    disabled={running}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-400 hover:text-rose-300 cursor-pointer disabled:opacity-50"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    Hoặc chọn file từ máy để cắt
                  </button>
                </>
              )}
            </div>

            {localMovies.length > 0 ? (
              <select
                value={selectedPath}
                onChange={(e) => setSelectedPath(e.target.value)}
                disabled={running}
                className="w-full px-3 py-2.5 rounded-lg bg-zinc-900 border border-zinc-800 text-sm text-zinc-100 focus:outline-none focus:border-zinc-600"
              >
                {localMovies.map((m) => (
                  <option key={m.id} value={m.relativePath || ''}>
                    {m.name} ({formatBytes(m.size)} · {m.ext})
                  </option>
                ))}
              </select>
            ) : (
              <div className="px-3.5 py-3 rounded-lg bg-zinc-900/60 border border-dashed border-zinc-800 text-xs text-zinc-400">
                Chưa có file video nào trong thư mục server. Hãy bấm <strong>“chọn file từ máy để cắt”</strong> ở trên hoặc tải file lên trước.
              </div>
            )}
          </div>

          {/* Mode switch */}
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2 p-1 bg-zinc-900 border border-zinc-800 rounded-lg">
              <button
                type="button"
                onClick={() => setMode('size')}
                className={`py-2 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  mode === 'size' ? 'bg-zinc-800 text-white' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                Chia theo dung lượng (MB)
              </button>
              <button
                type="button"
                onClick={() => setMode('time')}
                className={`py-2 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  mode === 'time' ? 'bg-zinc-800 text-white' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                Chia theo thời lượng (Phút)
              </button>
            </div>

            {mode === 'size' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {SIZE_PRESETS.map((preset) => (
                  <button
                    key={preset.value}
                    type="button"
                    onClick={() => setMaxPartMb(preset.value)}
                    className={`px-3 py-2 rounded-lg border text-left text-xs transition-colors cursor-pointer ${
                      maxPartMb === preset.value
                        ? 'border-rose-500 bg-rose-950/25 text-white'
                        : 'border-zinc-800 bg-zinc-900/50 text-zinc-300 hover:border-zinc-700'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-4 gap-2">
                {MINUTE_PRESETS.map((min) => (
                  <button
                    key={min}
                    type="button"
                    onClick={() => setSegmentMinutes(min)}
                    className={`py-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                      segmentMinutes === min
                        ? 'border-rose-500 bg-rose-950/25 text-white'
                        : 'border-zinc-800 bg-zinc-900/50 text-zinc-300 hover:border-zinc-700'
                    }`}
                  >
                    {min} phút
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Action button */}
          {hasFfmpeg && selectedPath && (
            <button
              type="button"
              disabled={running}
              onClick={() => runSplitOnPath(selectedPath)}
              className="w-full py-2.5 px-4 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-sm font-medium transition-colors cursor-pointer inline-flex items-center justify-center gap-2"
            >
              {running ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Đang cắt video...
                </>
              ) : (
                <>
                  <Scissors className="w-4 h-4" />
                  Bắt đầu chia nhỏ ngay
                </>
              )}
            </button>
          )}

          {statusMsg && (
            <div className="px-3.5 py-2.5 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-zinc-300 flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-rose-500 shrink-0" />
              <span>{statusMsg}</span>
            </div>
          )}

          {errorMsg && (
            <div className="px-3.5 py-2.5 rounded-lg bg-rose-950/40 border border-rose-900/70 text-xs text-rose-200">
              {errorMsg}
            </div>
          )}

          {result && (
            <div className="p-4 rounded-xl bg-zinc-900/70 border border-zinc-800 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-sm font-semibold text-white">
                  Đã chia thành {result.partCount} phần
                </div>
                <span className="text-xs font-mono text-zinc-400 truncate">
                  {result.folder}
                </span>
              </div>
              <div className="max-h-36 overflow-y-auto yt-scroll divide-y divide-zinc-800/70 text-xs">
                {result.parts.map((p) => (
                  <div key={p.relativePath} className="py-1.5 flex items-center justify-between gap-3">
                    <span className="font-mono text-zinc-200 truncate">{p.name}</span>
                    <span className="font-mono tabular-nums text-zinc-400 shrink-0">
                      {formatBytes(p.size)}
                    </span>
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={() => {
                  const first = result.parts[0]?.relativePath;
                  void onSplitCompleted(result.folder, first);
                  onClose();
                }}
                className="w-full py-2 px-4 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 text-xs font-semibold transition-colors cursor-pointer inline-flex items-center justify-center gap-2"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                Phát ngay từ Phần 1 (tự nối tiếp sang Phần 2, 3...)
              </button>
            </div>
          )}

          {/* Offline FFmpeg one-liner for Windows / Git Bash */}
          <div className="pt-3 border-t border-zinc-800/80 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-zinc-300">
                Lệnh cắt nhanh trên máy tính Windows/Git Bash (không cần tải lên trước):
              </span>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(offlineCmd).then(() => {
                    setCopiedCmd(true);
                    window.setTimeout(() => setCopiedCmd(false), 1800);
                  });
                }}
                className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-white cursor-pointer shrink-0"
              >
                {copiedCmd ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedCmd ? 'Đã chép' : 'Chép lệnh'}
              </button>
            </div>
            <pre className="p-3 rounded-lg bg-zinc-950 border border-zinc-800/80 text-[11px] font-mono text-zinc-300 overflow-x-auto leading-relaxed">
              {offlineCmd}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
};
