import express from 'express';
import type { Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';

const PORT = Number(process.env.PORT) || 3000;
const ROOT_DIR = process.env.MOVIES_DIR ? path.resolve(process.env.MOVIES_DIR) : process.cwd();

const VIDEO_EXTENSIONS = new Set([
  '.mp4',
  '.webm',
  '.mkv',
  '.mov',
  '.m4v',
  '.ogv',
  '.avi',
]);

const SUBTITLE_EXTENSIONS = new Set(['.vtt', '.srt']);
const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'src',
  '.aistudio',
  'build',
  'coverage',
]);

const MIME_MAP: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.ogv': 'video/ogg',
  '.avi': 'video/x-msvideo',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

export interface SubtitleItem {
  label: string;
  lang: string;
  relativePath: string;
  ext: string;
}

export interface MovieItem {
  id: string;
  name: string;
  filename: string;
  relativePath: string;
  folder: string;
  ext: string;
  size: number;
  modifiedAt: string;
  mimeType: string;
  subtitles: SubtitleItem[];
  posterPath: string | null;
}

function resolveSafePath(relPath: string): string | null {
  if (!relPath || typeof relPath !== 'string') return null;
  const cleaned = relPath.replace(/^\/+/, '');
  const resolved = path.resolve(ROOT_DIR, cleaned);
  if (resolved !== ROOT_DIR && !resolved.startsWith(ROOT_DIR + path.sep)) {
    return null;
  }
  const rel = path.relative(ROOT_DIR, resolved);
  const firstSegment = rel.split(path.sep)[0];
  if (IGNORED_DIRS.has(firstSegment) || firstSegment.startsWith('.')) {
    return null;
  }
  return resolved;
}

function prettifyTitle(filename: string): string {
  const stem = path.basename(filename, path.extname(filename));
  return stem
    .replace(/[._]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseSubtitleLang(subFilename: string, movieStem: string): { label: string; lang: string } {
  const subStem = path.basename(subFilename, path.extname(subFilename));
  const suffix = subStem.slice(movieStem.length).replace(/^[._-]+/, '');
  const lower = suffix.toLowerCase();
  if (lower === 'vi' || lower === 'vie' || lower === 'vn' || lower.includes('viet')) {
    return { label: 'Tiếng Việt', lang: 'vi' };
  }
  if (lower === 'en' || lower === 'eng' || lower.includes('english')) {
    return { label: 'English', lang: 'en' };
  }
  if (suffix) {
    return { label: suffix.toUpperCase(), lang: lower.slice(0, 2) || 'vi' };
  }
  return { label: 'Phụ đề mặc định', lang: 'vi' };
}

function srtToVtt(srtContent: string): string {
  const normalized = srtContent
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  const blocks = normalized.split(/\n{2,}/);
  const vttBlocks: string[] = [];

  for (const block of blocks) {
    const lines = block.split('\n').filter((l) => l.trim() !== '');
    if (lines.length === 0) continue;

    // Skip numeric cue index if present
    let startIdx = 0;
    if (/^\d+$/.test(lines[0].trim()) && lines.length > 1) {
      startIdx = 1;
    }

    const timeLine = lines[startIdx];
    if (!timeLine || !timeLine.includes('-->')) continue;

    const convertedTime = timeLine.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
    const textLines = lines.slice(startIdx + 1);
    vttBlocks.push([convertedTime, ...textLines].join('\n'));
  }

  return 'WEBVTT\n\n' + vttBlocks.join('\n\n') + '\n';
}

function scanDirectoryMovies(dir: string, depth = 0): MovieItem[] {
  if (depth > 3) return [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const videos: fs.Dirent[] = [];
  const subtitles: fs.Dirent[] = [];
  const images: fs.Dirent[] = [];
  const subdirs: fs.Dirent[] = [];

  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    if (entry.isDirectory()) {
      if (!IGNORED_DIRS.has(entry.name)) {
        subdirs.push(entry);
      }
      continue;
    }
    if (!entry.isFile()) continue;

    const ext = path.extname(entry.name).toLowerCase();
    if (VIDEO_EXTENSIONS.has(ext)) {
      videos.push(entry);
    } else if (SUBTITLE_EXTENSIONS.has(ext)) {
      subtitles.push(entry);
    } else if (IMAGE_EXTENSIONS.has(ext)) {
      images.push(entry);
    }
  }

  const results: MovieItem[] = [];
  const relDir = path.relative(ROOT_DIR, dir);
  const folderLabel = relDir === '' ? 'Thư mục gốc' : relDir.split(path.sep).join('/');

  for (const video of videos) {
    const fullPath = path.join(dir, video.name);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(fullPath);
    } catch {
      continue;
    }

    const ext = path.extname(video.name).toLowerCase();
    const stem = path.basename(video.name, ext);
    const stemLower = stem.toLowerCase();
    const relPath = path.relative(ROOT_DIR, fullPath).split(path.sep).join('/');

    // Match subtitles in the same folder
    const matchedSubs: SubtitleItem[] = subtitles
      .filter((sub) => {
        const subStem = path.basename(sub.name, path.extname(sub.name)).toLowerCase();
        return (
          subStem === stemLower ||
          subStem.startsWith(stemLower + '.') ||
          subStem.startsWith(stemLower + '_') ||
          subStem.startsWith(stemLower + '-') ||
          videos.length === 1
        );
      })
      .map((sub) => {
        const subRel = path.relative(ROOT_DIR, path.join(dir, sub.name)).split(path.sep).join('/');
        const { label, lang } = parseSubtitleLang(sub.name, stem);
        return {
          label,
          lang,
          relativePath: subRel,
          ext: path.extname(sub.name).toLowerCase(),
        };
      });

    // Match poster image in the same folder
    const matchedPoster = images.find((img) => {
      const imgStem = path.basename(img.name, path.extname(img.name)).toLowerCase();
      return (
        imgStem === stemLower ||
        imgStem === `${stemLower}-poster` ||
        imgStem === `${stemLower}_poster` ||
        (videos.length === 1 && imgStem === 'poster')
      );
    });

    const posterPath = matchedPoster
      ? path.relative(ROOT_DIR, path.join(dir, matchedPoster.name)).split(path.sep).join('/')
      : null;

    results.push({
      id: Buffer.from(relPath, 'utf8').toString('base64url'),
      name: prettifyTitle(video.name),
      filename: video.name,
      relativePath: relPath,
      folder: folderLabel,
      ext: ext.replace('.', '').toUpperCase(),
      size: stat.size,
      modifiedAt: stat.mtime.toISOString(),
      mimeType: MIME_MAP[ext] || 'video/mp4',
      subtitles: matchedSubs,
      posterPath,
    });
  }

  for (const subdir of subdirs) {
    results.push(...scanDirectoryMovies(path.join(dir, subdir.name), depth + 1));
  }

  return results;
}

function sanitizeFilename(rawName: string): string {
  const base = path.basename(rawName).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
  return base || `movie-${Date.now()}.mp4`;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Server & folder info
  app.get('/api/server-info', (_req: Request, res: Response) => {
    const movies = scanDirectoryMovies(ROOT_DIR);
    res.json({
      rootDir: ROOT_DIR,
      movieCount: movies.length,
      supportedExtensions: Array.from(VIDEO_EXTENSIONS),
      subtitleExtensions: Array.from(SUBTITLE_EXTENSIONS),
    });
  });

  // List all movies in same directory (and non-system subfolders)
  app.get('/api/movies', (_req: Request, res: Response) => {
    const movies = scanDirectoryMovies(ROOT_DIR).sort((a, b) =>
      a.name.localeCompare(b.name, 'vi')
    );
    res.json({
      rootDir: ROOT_DIR,
      movies,
    });
  });

  // Stream video with full HTTP 206 Range support for smooth seeking
  app.get('/api/stream', (req: Request, res: Response) => {
    const relPath = typeof req.query.file === 'string' ? req.query.file : '';
    const resolved = resolveSafePath(relPath);
    if (!resolved) {
      res.status(403).json({ error: 'Đường dẫn không hợp lệ.' });
      return;
    }

    const ext = path.extname(resolved).toLowerCase();
    if (!VIDEO_EXTENSIONS.has(ext)) {
      res.status(400).json({ error: 'Định dạng video không được hỗ trợ.' });
      return;
    }

    if (!fs.existsSync(resolved)) {
      res.status(404).json({ error: 'Không tìm thấy file phim.' });
      return;
    }

    const stat = fs.statSync(resolved);
    if (!stat.isFile()) {
      res.status(404).json({ error: 'Không phải file hợp lệ.' });
      return;
    }

    const fileSize = stat.size;
    const contentType = MIME_MAP[ext] || 'video/mp4';
    const range = req.headers.range;

    if (range) {
      const parts = range.replace(/bytes=/, '').split('-');
      const start = parseInt(parts[0], 10);
      const requestedEnd = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
      const chunkMax = 8 * 1024 * 1024; // 8MB max chunk per range response for snappy scrubbing
      const end = Math.min(
        Number.isNaN(requestedEnd) ? fileSize - 1 : requestedEnd,
        start + chunkMax - 1,
        fileSize - 1
      );

      if (Number.isNaN(start) || start < 0 || start >= fileSize || end < start) {
        res.status(416).set('Content-Range', `bytes */${fileSize}`).end();
        return;
      }

      const chunkSize = end - start + 1;
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${fileSize}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': chunkSize,
        'Content-Type': contentType,
        'Cache-Control': 'no-cache',
      });

      const stream = fs.createReadStream(resolved, { start, end });
      stream.on('error', () => {
        if (!res.headersSent) res.status(500).end();
        else res.end();
      });
      res.on('close', () => stream.destroy());
      stream.pipe(res);
    } else {
      res.writeHead(200, {
        'Content-Length': fileSize,
        'Content-Type': contentType,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-cache',
      });
      const stream = fs.createReadStream(resolved);
      stream.on('error', () => {
        if (!res.headersSent) res.status(500).end();
        else res.end();
      });
      res.on('close', () => stream.destroy());
      stream.pipe(res);
    }
  });

  // Serve subtitle (.vtt natively, .srt converted to .vtt on the fly)
  app.get('/api/subtitle', (req: Request, res: Response) => {
    const relPath = typeof req.query.file === 'string' ? req.query.file : '';
    const resolved = resolveSafePath(relPath);
    if (!resolved) {
      res.status(403).json({ error: 'Đường dẫn phụ đề không hợp lệ.' });
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    if (!SUBTITLE_EXTENSIONS.has(ext) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'Không tìm thấy file phụ đề.' });
      return;
    }

    const content = fs.readFileSync(resolved, 'utf8');
    res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
    res.send(ext === '.srt' ? srtToVtt(content) : content);
  });

  // Serve poster image next to movie
  app.get('/api/poster', (req: Request, res: Response) => {
    const relPath = typeof req.query.file === 'string' ? req.query.file : '';
    const resolved = resolveSafePath(relPath);
    if (!resolved) {
      res.status(403).end();
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    if (!IMAGE_EXTENSIONS.has(ext) || !fs.existsSync(resolved)) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', MIME_MAP[ext] || 'image/jpeg');
    fs.createReadStream(resolved).pipe(res);
  });

  // Upload movie / subtitle / poster directly into the same directory via raw stream
  app.post('/api/upload', (req: Request, res: Response) => {
    const encodedName = req.headers['x-file-name'];
    const rawName = typeof encodedName === 'string' ? decodeURIComponent(encodedName) : '';
    if (!rawName) {
      res.status(400).json({ error: 'Thiếu tên file trong header x-file-name.' });
      return;
    }

    const safeName = sanitizeFilename(rawName);
    const ext = path.extname(safeName).toLowerCase();
    if (
      !VIDEO_EXTENSIONS.has(ext) &&
      !SUBTITLE_EXTENSIONS.has(ext) &&
      !IMAGE_EXTENSIONS.has(ext)
    ) {
      res.status(400).json({
        error: 'Chỉ hỗ trợ tải lên file phim (.mp4, .webm, .mkv, .mov), phụ đề (.vtt, .srt) hoặc ảnh poster.',
      });
      return;
    }

    const subfolderHeader = typeof req.headers['x-subfolder'] === 'string'
      ? decodeURIComponent(req.headers['x-subfolder']).trim()
      : '';
    const safeSubfolder = subfolderHeader.replace(/[^a-zA-Z0-9_-]/g, '');

    const targetDir = safeSubfolder ? path.join(ROOT_DIR, safeSubfolder) : ROOT_DIR;
    const resolvedTargetDir = path.resolve(targetDir);
    if (resolvedTargetDir !== ROOT_DIR && !resolvedTargetDir.startsWith(ROOT_DIR + path.sep)) {
      res.status(403).json({ error: 'Thư mục đích không hợp lệ.' });
      return;
    }
    if (!fs.existsSync(resolvedTargetDir)) {
      fs.mkdirSync(resolvedTargetDir, { recursive: true });
    }

    const destPath = path.join(resolvedTargetDir, safeName);
    const writeStream = fs.createWriteStream(destPath);
    let writtenBytes = 0;

    req.on('data', (chunk: Buffer) => {
      writtenBytes += chunk.length;
    });

    req.on('error', () => {
      writeStream.destroy();
      res.status(500).json({ error: 'Lỗi khi nhận dữ liệu tải lên.' });
    });

    writeStream.on('error', () => {
      res.status(500).json({ error: 'Không thể ghi file vào thư mục server.' });
    });

    writeStream.on('finish', () => {
      const rel = path.relative(ROOT_DIR, destPath).split(path.sep).join('/');
      res.json({
        ok: true,
        relativePath: rel,
        size: writtenBytes,
      });
    });

    req.pipe(writeStream);
  });

  // Delete a movie file from the directory
  app.delete('/api/movies', (req: Request, res: Response) => {
    const relPath = typeof req.query.file === 'string' ? req.query.file : '';
    const resolved = resolveSafePath(relPath);
    if (!resolved) {
      res.status(403).json({ error: 'Đường dẫn không hợp lệ.' });
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    if (!VIDEO_EXTENSIONS.has(ext) && !SUBTITLE_EXTENSIONS.has(ext)) {
      res.status(403).json({ error: 'Chỉ được phép xóa file phim hoặc phụ đề.' });
      return;
    }
    if (!fs.existsSync(resolved)) {
      res.status(404).json({ error: 'Không tìm thấy file.' });
      return;
    }
    fs.unlinkSync(resolved);
    res.json({ ok: true });
  });

  // Browse & stream videos from a public GitHub repository folder
  app.get('/api/github', async (req: Request, res: Response) => {
    const repoInput = typeof req.query.repo === 'string' ? req.query.repo.trim() : '';
    const branchInput = typeof req.query.branch === 'string' ? req.query.branch.trim() : '';
    const subPathInput = typeof req.query.path === 'string' ? req.query.path.trim() : '';

    // Parse full GitHub URL or owner/repo
    let owner = '';
    let repo = '';
    let branch = branchInput;
    let folderPath = subPathInput;

    const urlMatch = repoInput.match(/github\.com\/([^/]+)\/([^/]+)(?:\/tree\/([^/]+)(?:\/(.*))?)?/i);
    if (urlMatch) {
      owner = urlMatch[1];
      repo = urlMatch[2].replace(/\.git$/, '');
      if (!branch && urlMatch[3]) branch = urlMatch[3];
      if (!folderPath && urlMatch[4]) folderPath = urlMatch[4];
    } else {
      const parts = repoInput.replace(/^\/+|\/+$/g, '').split('/');
      if (parts.length >= 2) {
        owner = parts[0];
        repo = parts[1].replace(/\.git$/, '');
        if (!folderPath && parts.length > 2) {
          folderPath = parts.slice(2).join('/');
        }
      }
    }

    if (!owner || !repo) {
      res.status(400).json({ error: 'Vui lòng nhập dạng owner/repo hoặc link GitHub hợp lệ.' });
      return;
    }

    const headers: Record<string, string> = {
      Accept: 'application/vnd.github.v3+json',
      'User-Agent': 'CineGit-Movie-Server',
    };
    if (process.env.GITHUB_TOKEN) {
      headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
    }

    const apiPath = folderPath ? `/${folderPath.replace(/^\/+|\/+$/g, '')}` : '';
    const refQuery = branch ? `?ref=${encodeURIComponent(branch)}` : '';
    const apiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents${apiPath}${refQuery}`;

    try {
      const ghRes = await fetch(apiUrl, { headers });
      if (!ghRes.ok) {
        const errBody = await ghRes.text();
        res.status(ghRes.status).json({
          error:
            ghRes.status === 404
              ? 'Không tìm thấy kho GitHub hoặc thư mục này (kiểm tra lại tên repo/nhánh).'
              : `GitHub API trả về lỗi (${ghRes.status}).`,
          detail: errBody.slice(0, 200),
        });
        return;
      }

      const data = await ghRes.json();
      if (!Array.isArray(data)) {
        res.status(400).json({ error: 'Đường dẫn GitHub trỏ tới 1 file đơn lẻ, vui lòng chọn thư mục.' });
        return;
      }

      const dirs: Array<{ name: string; path: string }> = [];
      const videos: Array<{
        name: string;
        filename: string;
        path: string;
        size: number;
        ext: string;
        downloadUrl: string;
        subtitles: Array<{ label: string; lang: string; downloadUrl: string; ext: string }>;
        posterUrl: string | null;
      }> = [];

      const subs = data.filter(
        (item: { type: string; name: string }) =>
          item.type === 'file' && SUBTITLE_EXTENSIONS.has(path.extname(item.name).toLowerCase())
      );
      const imgs = data.filter(
        (item: { type: string; name: string }) =>
          item.type === 'file' && IMAGE_EXTENSIONS.has(path.extname(item.name).toLowerCase())
      );

      for (const item of data) {
        if (item.type === 'dir') {
          dirs.push({ name: item.name, path: item.path });
          continue;
        }
        if (item.type !== 'file') continue;

        const ext = path.extname(item.name).toLowerCase();
        if (!VIDEO_EXTENSIONS.has(ext) || !item.download_url) continue;

        const stem = path.basename(item.name, ext);
        const stemLower = stem.toLowerCase();

        const matchedSubs = subs
          .filter((s: { name: string; download_url: string }) => {
            const sStem = path.basename(s.name, path.extname(s.name)).toLowerCase();
            return sStem === stemLower || sStem.startsWith(stemLower + '.') || sStem.startsWith(stemLower + '_');
          })
          .map((s: { name: string; download_url: string }) => {
            const { label, lang } = parseSubtitleLang(s.name, stem);
            return {
              label,
              lang,
              downloadUrl: s.download_url,
              ext: path.extname(s.name).toLowerCase(),
            };
          });

        const matchedImg = imgs.find((im: { name: string; download_url: string }) => {
          const iStem = path.basename(im.name, path.extname(im.name)).toLowerCase();
          return iStem === stemLower || iStem === `${stemLower}-poster`;
        });

        videos.push({
          name: prettifyTitle(item.name),
          filename: item.name,
          path: item.path,
          size: item.size || 0,
          ext: ext.replace('.', '').toUpperCase(),
          downloadUrl: item.download_url,
          subtitles: matchedSubs,
          posterUrl: matchedImg ? matchedImg.download_url : null,
        });
      }

      res.json({
        owner,
        repo,
        branch: branch || 'default',
        path: folderPath,
        dirs,
        videos,
      });
    } catch {
      res.status(502).json({ error: 'Không thể kết nối tới GitHub API.' });
    }
  });

  // Proxy remote GitHub subtitle and convert SRT -> VTT to avoid CORS blocks
  app.get('/api/github/subtitle', async (req: Request, res: Response) => {
    const targetUrl = typeof req.query.url === 'string' ? req.query.url : '';
    if (!targetUrl.startsWith('https://raw.githubusercontent.com/')) {
      res.status(400).json({ error: 'URL phụ đề không hợp lệ.' });
      return;
    }
    try {
      const r = await fetch(targetUrl);
      if (!r.ok) {
        res.status(r.status).end();
        return;
      }
      const text = await r.text();
      res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
      res.send(targetUrl.toLowerCase().endsWith('.srt') ? srtToVtt(text) : text);
    } catch {
      res.status(502).end();
    }
  });

  const isDev = process.env.NODE_ENV === 'development';
  const distDir = path.resolve(process.cwd(), 'dist');
  const distIndex = path.join(distDir, 'index.html');

  if (isDev || !fs.existsSync(distIndex)) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(distIndex);
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`CineGit movie server listening on http://localhost:${PORT}`);
    console.log(`Scanning movie directory: ${ROOT_DIR}`);
  });
}

startServer();
