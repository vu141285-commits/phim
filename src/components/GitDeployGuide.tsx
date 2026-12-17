import React, { useState } from 'react';
import { Check, Copy, FolderTree, Terminal } from 'lucide-react';

interface GitDeployGuideProps {
  rootDir: string;
}

export const GitDeployGuide: React.FC<GitDeployGuideProps> = ({ rootDir }) => {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const copyText = (id: string, text: string) => {
    navigator.clipboard?.writeText(text).then(() => {
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 2000);
    });
  };

  const gitCommands = `git init
git add .
git commit -m "Them server xem phim va file phim cung thu muc"
git branch -M main
git remote add origin https://github.com/TEN_CUA_BAN/cinegit-movies.git
git push -u origin main`;

  const lfsCommands = `git lfs install
git lfs track "*.mp4" "*.mkv" "*.mov" "*.webm"
git add .gitattributes
git add .
git commit -m "Theo doi file phim bang Git LFS"
git push`;

  const runCommands = `npm install
npm run build
npm start`;

  return (
    <div className="space-y-8 max-w-4xl">
      <div className="space-y-2">
        <h2 className="text-2xl font-semibold text-zinc-100 tracking-tight">
          Chạy server xem phim trên Git với file phim cùng thư mục
        </h2>
        <p className="text-sm text-zinc-400 leading-relaxed">
          Server này tự động quét mọi file phim nằm trực tiếp trong thư mục gốc của dự án (hoặc thư mục con như <code className="font-mono text-zinc-200">movies/</code>), hỗ trợ HTTP Range 206 để tua video tức thì, tự ghép phụ đề <code className="font-mono text-zinc-200">.srt</code> / <code className="font-mono text-zinc-200">.vtt</code> và ảnh poster cùng tên.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Directory layout */}
        <div className="border border-zinc-800/90 bg-zinc-900/40 rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2.5 text-sm font-semibold text-zinc-100">
            <FolderTree className="w-4 h-4 text-rose-500" />
            Cấu trúc file cùng thư mục
          </div>
          <pre className="text-xs font-mono text-zinc-300 bg-zinc-950 border border-zinc-800/80 rounded-lg p-4 overflow-x-auto leading-relaxed">
{`${rootDir || './cinegit'}
├── server.ts
├── package.json
├── ten-bo-phim.mp4          (file phim ở thư mục gốc)
├── ten-bo-phim.vi.srt       (tự động chuyển sang VTT)
├── ten-bo-phim.jpg          (ảnh bìa hiển thị tự động)
└── phim-bo/                 (hoặc đặt trong thư mục con)
    ├── tap-01.mp4
    └── tap-02.mp4`}
          </pre>
          <p className="text-xs text-zinc-400 leading-relaxed">
            Bạn cũng có thể đặt biến môi trường <code className="font-mono text-zinc-200">MOVIES_DIR=/duong/dan/phim</code> nếu muốn trỏ sang ổ đĩa khác.
          </p>
        </div>

        {/* Run commands */}
        <div className="border border-zinc-800/90 bg-zinc-900/40 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 text-sm font-semibold text-zinc-100">
              <Terminal className="w-4 h-4 text-rose-500" />
              Chạy server từ máy hoặc VPS
            </div>
            <button
              type="button"
              onClick={() => copyText('run', runCommands)}
              className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-100 cursor-pointer"
            >
              {copiedId === 'run' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedId === 'run' ? 'Đã chép' : 'Chép'}
            </button>
          </div>
          <pre className="text-xs font-mono text-zinc-300 bg-zinc-950 border border-zinc-800/80 rounded-lg p-4 overflow-x-auto leading-relaxed">
            {runCommands}
          </pre>
          <p className="text-xs text-zinc-400 leading-relaxed">
            Mở trình duyệt tại <code className="font-mono text-zinc-200">http://localhost:3000</code> hoặc địa chỉ IP mạng LAN (ví dụ <code className="font-mono text-zinc-200">http://192.168.1.x:3000</code>) để xem trên TV và điện thoại cùng Wi-Fi.
          </p>
        </div>
      </div>

      {/* Git Push & Git LFS */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="border border-zinc-800/90 bg-zinc-900/40 rounded-xl p-6 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-zinc-100">Đẩy toàn bộ lên GitHub</h3>
            <button
              type="button"
              onClick={() => copyText('git', gitCommands)}
              className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-100 cursor-pointer"
            >
              {copiedId === 'git' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedId === 'git' ? 'Đã chép' : 'Chép'}
            </button>
          </div>
          <pre className="text-xs font-mono text-zinc-300 bg-zinc-950 border border-zinc-800/80 rounded-lg p-4 overflow-x-auto leading-relaxed">
            {gitCommands}
          </pre>
        </div>

        <div className="border border-zinc-800/90 bg-zinc-900/40 rounded-xl p-6 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-zinc-100">Nếu file phim nặng hơn 100 MB (Git LFS)</h3>
            <button
              type="button"
              onClick={() => copyText('lfs', lfsCommands)}
              className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-100 cursor-pointer"
            >
              {copiedId === 'lfs' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedId === 'lfs' ? 'Đã chép' : 'Chép'}
            </button>
          </div>
          <pre className="text-xs font-mono text-zinc-300 bg-zinc-950 border border-zinc-800/80 rounded-lg p-4 overflow-x-auto leading-relaxed">
            {lfsCommands}
          </pre>
        </div>
      </div>

      {/* Split Large Video Into Playable Parts */}
      <div className="border border-zinc-800/90 bg-zinc-900/40 rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h3 className="text-sm font-semibold text-zinc-100">
            Cách chia file video nặng (&gt; 100 MB / &gt; 2 GB) thành nhiều phần mà vẫn xem được
          </h3>
          <button
            type="button"
            onClick={() =>
              copyText(
                'ffmpeg-split',
                'ffmpeg -i "ten-phim.mp4" -c copy -map 0:v? -map 0:a? -f segment -segment_time 300 -segment_start_number 1 -reset_timestamps 1 -movflags +faststart "ten-phim_part%03d.mp4"'
              )
            }
            className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-100 cursor-pointer"
          >
            {copiedId === 'ffmpeg-split' ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            {copiedId === 'ffmpeg-split' ? 'Đã chép lệnh' : 'Chép lệnh FFmpeg'}
          </button>
        </div>
        <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
          Đừng dùng WinRAR/7zip cắt thành <code className="font-mono text-zinc-200">.001 / .002</code> vì trình duyệt không phát riêng được từng mảnh. Hãy cắt theo keyframe bằng <strong className="text-zinc-200">FFmpeg (<code className="font-mono">-c copy</code>)</strong> — chỉ mất vài giây, giữ nguyên 100% nét gốc, tạo ra các file <code className="font-mono text-zinc-200">_part001.mp4</code>, <code className="font-mono text-zinc-200">_part002.mp4</code> xem độc lập được và CineGit tự nối tiếp phát mượt qua tính năng <strong className="text-zinc-200">Tự phát</strong>:
        </p>
        <pre className="text-xs font-mono text-zinc-300 bg-zinc-950 border border-zinc-800/80 rounded-lg p-4 overflow-x-auto leading-relaxed">
          {`# Cắt mỗi phần 5 phút (300 giây), giữ nguyên chất lượng gốc (-c copy):
ffmpeg -i "ten-phim.mp4" -c copy -map 0:v? -map 0:a? -f segment -segment_time 300 -segment_start_number 1 -reset_timestamps 1 -movflags +faststart "ten-phim_part%03d.mp4"`}
        </pre>
      </div>

      {/* Windows 1-click Shortcut */}
      <div className="border border-zinc-800/90 bg-zinc-900/40 rounded-xl p-6 space-y-3">
        <h3 className="text-sm font-semibold text-zinc-100">
          Shortcut 1-Click trên Windows (không cần gõ lệnh)
        </h3>
        <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
          Trong thư mục gốc của dự án đã có sẵn <code className="font-mono text-zinc-200">CineGit.bat</code> và <code className="font-mono text-zinc-200">Tao-Shortcut-Desktop.bat</code>. Nhấp đúp <code className="font-mono text-zinc-200">Tao-Shortcut-Desktop.bat</code> để tạo biểu tượng <strong>CineGit</strong> ngoài Desktop; từ sau chỉ cần bấm đúp ngoài màn hình là server tự chạy và mở trình duyệt tại <code className="font-mono text-zinc-200">http://localhost:3000</code>.
        </p>
      </div>
    </div>
  );
};
