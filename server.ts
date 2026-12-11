import 'dotenv/config';
import crypto from 'node:crypto';
import { execFile, execFileSync, spawn } from 'node:child_process';
import express from 'express';
import type { Request, Response } from 'express';
import cookieParser from 'cookie-parser';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { createServer as createViteServer } from 'vite';
import {
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  deleteSessionToken,
  getRedirectUri,
  getSession,
  isAllowedRequestOrigin,
  isHttpsAppUrl,
  renderOAuthCallbackHtml,
  saveSession,
} from './server/oauthHelpers.ts';

const PORT = Number(process.env.PORT) || 3000;
const ROOT_DIR = process.env.MOVIES_DIR ? path.resolve(process.env.MOVIES_DIR) : process.cwd();
const DEFAULT_GITHUB_SOURCE =
  process.env.DEFAULT_GITHUB_SOURCE || 'https://github.com/vu141285-commits/phim/releases/tag/no';

const VIDEO_EXTENSIONS = new Set([
  '.mp4',
  '.m4v',
  '.webm',
  '.mkv',
  '.mov',
  '.avi',
  '.flv',
  '.wmv',
  '.ts',
  '.m2ts',
  '.mts',
  '.vob',
  '.3gp',
  '.3g2',
  '.mpg',
  '.mpeg',
  '.rmvb',
  '.rm',
  '.asf',
  '.divx',
  '.f4v',
  '.ogv',
  '.ogg',
  '.mxf',
]);

const NATIVE_BROWSER_EXTENSIONS = new Set(['.mp4', '.m4v', '.webm', '.ogv', '.ogg']);
const SUBTITLE_EXTENSIONS = new Set(['.vtt', '.srt', '.ass', '.ssa']);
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
  '.ogg': 'video/ogg',
  '.avi': 'video/x-msvideo',
  '.flv': 'video/x-flv',
  '.wmv': 'video/x-ms-wmv',
  '.ts': 'video/mp2t',
  '.m2ts': 'video/mp2t',
  '.mts': 'video/mp2t',
  '.vob': 'video/mpeg',
  '.mpg': 'video/mpeg',
  '.mpeg': 'video/mpeg',
  '.3gp': 'video/3gpp',
  '.3g2': 'video/3gpp2',
  '.asf': 'video/x-ms-asf',
  '.f4v': 'video/mp4',
  '.rmvb': 'application/vnd.rn-realmedia-vbr',
  '.rm': 'application/vnd.rn-realmedia',
  '.divx': 'video/x-msvideo',
  '.mxf': 'application/mxf',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

function checkBinaryAvailable(bin: string): boolean {
  try {
    execFileSync(bin, ['-version'], { stdio: 'ignore', timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

const HAS_FFMPEG = checkBinaryAvailable('ffmpeg');
const HAS_FFPROBE = checkBinaryAvailable('ffprobe');
const THUMB_CACHE_DIR = path.join(os.tmpdir(), 'cinegit-thumbs');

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
  nativePlayable: boolean;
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

function formatAssTimeToVtt(t: string): string {
  // H:MM:SS.cs -> HH:MM:SS.cs0
  const m = t.trim().match(/^(\d+):(\d{2}):(\d{2})\.(\d{1,3})$/);
  if (!m) return t.trim();
  const hh = m[1].padStart(2, '0');
  const ms = m[4].padEnd(3, '0').slice(0, 3);
  return `${hh}:${m[2]}:${m[3]}.${ms}`;
}

function assToVtt(assContent: string): string {
  const lines = assContent.replace(/^\uFEFF/, '').split(/\r?\n/);
  const cues: string[] = [];
  for (const line of lines) {
    if (!line.startsWith('Dialogue:')) continue;
    const body = line.slice('Dialogue:'.length).trim();
    const parts = body.split(',');
    if (parts.length < 10) continue;
    const start = formatAssTimeToVtt(parts[1]);
    const end = formatAssTimeToVtt(parts[2]);
    const rawText = parts.slice(9).join(',');
    const cleanText = rawText
      .replace(/\{[^}]*\}/g, '')
      .replace(/\\N/g, '\n')
      .replace(/\\n/g, '\n')
      .replace(/\\h/g, ' ')
      .trim();
    if (cleanText) {
      cues.push(`${start} --> ${end}\n${cleanText}`);
    }
  }
  return 'WEBVTT\n\n' + cues.join('\n\n') + '\n';
}

function convertSubtitleToVtt(content: string, ext: string): string {
  if (ext === '.srt') return srtToVtt(content);
  if (ext === '.ass' || ext === '.ssa') return assToVtt(content);
  return content;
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
      nativePlayable: NATIVE_BROWSER_EXTENSIONS.has(ext),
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
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  const httpsMode = isHttpsAppUrl();
  const baseCookieOptions = {
    httpOnly: true,
    secure: httpsMode,
    sameSite: (httpsMode ? 'none' : 'lax') as 'none' | 'lax',
    path: '/',
  };
  const stateCookieOptions = {
    httpOnly: true,
    secure: httpsMode,
    sameSite: (httpsMode ? 'none' : 'lax') as 'none' | 'lax',
    path: '/auth/callback',
  };

  // GitHub OAuth 1: Generate authorization URL + browser-bound state nonce cookie
  app.get('/api/auth/url', (_req: Request, res: Response) => {
    const clientId = process.env['GITHUB_CLIENT_ID'];
    if (!clientId) {
      res.status(500).json({
        error: 'Chưa cấu hình GITHUB_CLIENT_ID trong Settings > Secrets (hoặc file .env).',
      });
      return;
    }

    const { state, nonce } = createOAuthState();
    res.cookie(STATE_COOKIE_NAME, nonce, {
      ...stateCookieOptions,
      maxAge: 10 * 60 * 1000,
    });

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: getRedirectUri('/auth/callback'),
      response_type: 'code',
      scope: 'repo read:user',
      state,
    });
    res.json({ url: `https://github.com/login/oauth/authorize?${params.toString()}` });
  });

  // GitHub OAuth 2: Callback handler (register both with and without trailing slash)
  app.get(['/auth/callback', '/auth/callback/'], async (req: Request, res: Response) => {
    const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
    const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
    const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
    const stateNonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

    res.clearCookie(STATE_COOKIE_NAME, stateCookieOptions);

    if (error || !code || !consumeOAuthState(state, stateNonce)) {
      res
        .status(400)
        .type('html')
        .send(renderOAuthCallbackHtml(false, error || 'Phiên xác thực OAuth không hợp lệ hoặc đã hết hạn.'));
      return;
    }

    try {
      const tokenResp = await fetch('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: process.env['GITHUB_CLIENT_ID'] || '',
          client_secret: process.env['GITHUB_CLIENT_SECRET'] || '',
          code,
          redirect_uri: getRedirectUri('/auth/callback'),
        }),
      });

      const tokenData = (await tokenResp.json()) as { access_token?: string; error?: string; error_description?: string };
      if (!tokenResp.ok || !tokenData.access_token) {
        throw new Error(tokenData.error_description || tokenData.error || 'Đổi token GitHub thất bại');
      }

      const userResp = await fetch('https://api.github.com/user', {
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
          Accept: 'application/vnd.github.v3+json',
          'User-Agent': 'CineGit-Movie-Server',
        },
      });
      if (!userResp.ok) {
        throw new Error('Không thể lấy thông tin tài khoản GitHub.');
      }
      const userJson = (await userResp.json()) as {
        login: string;
        name?: string | null;
        avatar_url?: string | null;
      };

      const sessionId = crypto.randomBytes(32).toString('hex');
      saveSession(sessionId, tokenData.access_token, {
        login: userJson.login,
        name: userJson.name || null,
        avatarUrl: userJson.avatar_url || null,
      });

      res.cookie(SESSION_COOKIE_NAME, sessionId, {
        ...baseCookieOptions,
        maxAge: 7 * 24 * 60 * 60 * 1000,
      });
      res.type('html').send(renderOAuthCallbackHtml(true));
    } catch (err) {
      console.error('GitHub OAuth callback error:', err);
      res
        .status(500)
        .type('html')
        .send(renderOAuthCallbackHtml(false, err instanceof Error ? err.message : 'Lỗi xác thực GitHub'));
    }
  });

  // GitHub OAuth 3: Auth status
  app.get('/api/auth/status', (req: Request, res: Response) => {
    const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    const session = getSession(sid);
    res.json({
      connected: Boolean(session),
      user: session ? session.user : null,
      oauthConfigured: Boolean(process.env['GITHUB_CLIENT_ID'] && process.env['GITHUB_CLIENT_SECRET']),
    });
  });

  // GitHub OAuth 4: Logout with strict Origin CSRF validation
  app.post('/api/auth/logout', (req: Request, res: Response) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Nguồn yêu cầu không hợp lệ.' });
      return;
    }
    const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    deleteSessionToken(sid);
    res.clearCookie(SESSION_COOKIE_NAME, baseCookieOptions);
    res.json({ ok: true });
  });

  // Server & folder info
  app.get('/api/server-info', (_req: Request, res: Response) => {
    const movies = scanDirectoryMovies(ROOT_DIR);
    res.json({
      rootDir: ROOT_DIR,
      movieCount: movies.length,
      hasFfmpeg: HAS_FFMPEG,
      hasFfprobe: HAS_FFPROBE,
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
      hasFfmpeg: HAS_FFMPEG,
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
    res.send(convertSubtitleToVtt(content, ext));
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
        error: 'Định dạng file không được hỗ trợ tải lên (chỉ hỗ trợ video, phụ đề .srt/.vtt/.ass hoặc ảnh poster).',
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

  // Chunked upload (4MB chunks) so large movies bypass reverse-proxy 32MB request body caps
  app.post('/api/upload-chunk', (req: Request, res: Response) => {
    const encodedName = req.headers['x-file-name'];
    const rawName = typeof encodedName === 'string' ? decodeURIComponent(encodedName) : '';
    const rawUploadId = typeof req.headers['x-upload-id'] === 'string' ? req.headers['x-upload-id'] : '';
    const uploadId = rawUploadId.replace(/[^a-zA-Z0-9_-]/g, '');
    const chunkIndex = Number(req.headers['x-chunk-index']);
    const totalChunks = Number(req.headers['x-total-chunks']);

    if (!rawName || !uploadId || Number.isNaN(chunkIndex) || Number.isNaN(totalChunks) || totalChunks < 1) {
      res.status(400).json({ error: 'Thiếu thông tin phân mảnh tải lên.' });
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
        error: 'Định dạng file không được hỗ trợ tải lên (chỉ hỗ trợ video, phụ đề .srt/.vtt/.ass hoặc ảnh poster).',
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

    const tempPath = path.join(resolvedTargetDir, `.cinegit-part-${uploadId}`);
    const destPath = path.join(resolvedTargetDir, safeName);
    const writeStream = fs.createWriteStream(tempPath, {
      flags: chunkIndex === 0 ? 'w' : 'a',
    });

    req.on('error', () => {
      writeStream.destroy();
      if (!res.headersSent) res.status(500).json({ error: 'Lỗi khi nhận mảnh dữ liệu tải lên.' });
    });

    writeStream.on('error', () => {
      if (!res.headersSent) res.status(500).json({ error: 'Không thể ghi file vào thư mục server.' });
    });

    writeStream.on('finish', () => {
      if (chunkIndex === totalChunks - 1) {
        try {
          fs.renameSync(tempPath, destPath);
          const stat = fs.statSync(destPath);
          const rel = path.relative(ROOT_DIR, destPath).split(path.sep).join('/');
          res.json({ ok: true, completed: true, relativePath: rel, size: stat.size });
        } catch {
          res.status(500).json({ error: 'Không thể hoàn tất lưu file trên server.' });
        }
      } else {
        res.json({ ok: true, completed: false, chunkIndex });
      }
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

  // Browse & stream videos from a public GitHub repository folder OR GitHub Releases tag
  app.get('/api/github', async (req: Request, res: Response) => {
    const repoInput =
      typeof req.query.repo === 'string' && req.query.repo.trim()
        ? req.query.repo.trim()
        : DEFAULT_GITHUB_SOURCE;
    const branchInput = typeof req.query.branch === 'string' ? req.query.branch.trim() : '';
    const subPathInput = typeof req.query.path === 'string' ? req.query.path.trim() : '';

    let owner = '';
    let repo = '';
    let branch = branchInput;
    let folderPath = subPathInput;
    let releaseTag = '';
    let isReleasesRoot = false;

    const releaseTagMatch = repoInput.match(
      /github\.com\/([^/]+)\/([^/]+)\/releases\/tag\/([^/?#]+)/i
    );
    const releasesAllMatch = repoInput.match(/github\.com\/([^/]+)\/([^/]+)\/releases\/?$/i);
    const urlMatch = repoInput.match(
      /github\.com\/([^/]+)\/([^/]+)(?:\/tree\/([^/]+)(?:\/(.*))?)?/i
    );

    if (releaseTagMatch) {
      owner = releaseTagMatch[1];
      repo = releaseTagMatch[2].replace(/\.git$/, '');
      releaseTag = decodeURIComponent(releaseTagMatch[3]);
    } else if (releasesAllMatch) {
      owner = releasesAllMatch[1];
      repo = releasesAllMatch[2].replace(/\.git$/, '');
      isReleasesRoot = true;
    } else if (urlMatch) {
      owner = urlMatch[1];
      repo = urlMatch[2].replace(/\.git$/, '');
      if (!branch && urlMatch[3]) branch = urlMatch[3];
      if (!folderPath && urlMatch[4]) folderPath = urlMatch[4];
    } else {
      const parts = repoInput.replace(/^\/+|\/+$/g, '').split('/');
      if (parts.length >= 2) {
        owner = parts[0];
        repo = parts[1].replace(/\.git$/, '');
        if (parts[2] === 'releases' && parts[3] === 'tag' && parts[4]) {
          releaseTag = decodeURIComponent(parts[4]);
        } else if (parts[2] === 'releases') {
          isReleasesRoot = true;
        } else if (!folderPath && parts.length > 2) {
          folderPath = parts.slice(2).join('/');
        }
      }
    }

    if (!owner || !repo) {
      res.status(400).json({
        error:
          'Vui lòng nhập dạng owner/repo, link thư mục GitHub hoặc link GitHub Releases (vd: .../releases/tag/no).',
      });
      return;
    }

    const headers: Record<string, string> = {
      Accept: 'application/vnd.github.v3+json',
      'User-Agent': 'CineGit-Movie-Server',
    };
    const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    const activeSession = getSession(sid);
    if (activeSession?.accessToken) {
      headers.Authorization = `Bearer ${activeSession.accessToken}`;
    } else if (process.env.GITHUB_TOKEN) {
      headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
    }

    const mapAssetsToVideos = (
      assets: Array<{ name: string; size?: number; browser_download_url?: string }>,
      tagLabel: string
    ) => {
      const subs = assets.filter((a) =>
        SUBTITLE_EXTENSIONS.has(path.extname(a.name).toLowerCase())
      );
      const imgs = assets.filter((a) =>
        IMAGE_EXTENSIONS.has(path.extname(a.name).toLowerCase())
      );

      const videos: Array<{
        name: string;
        filename: string;
        path: string;
        size: number;
        ext: string;
        downloadUrl: string;
        streamUrl: string;
        subtitles: Array<{ label: string; lang: string; downloadUrl: string; ext: string }>;
        posterUrl: string | null;
        nativePlayable: boolean;
      }> = [];

      for (const asset of assets) {
        const ext = path.extname(asset.name).toLowerCase();
        if (!VIDEO_EXTENSIONS.has(ext) || !asset.browser_download_url) continue;

        const stem = path.basename(asset.name, ext);
        const stemLower = stem.toLowerCase();

        const matchedSubs = subs
          .filter((s) => {
            const sStem = path.basename(s.name, path.extname(s.name)).toLowerCase();
            return (
              sStem === stemLower ||
              sStem.startsWith(stemLower + '.') ||
              sStem.startsWith(stemLower + '_') ||
              assets.filter((x) => VIDEO_EXTENSIONS.has(path.extname(x.name).toLowerCase())).length === 1
            );
          })
          .filter((s) => Boolean(s.browser_download_url))
          .map((s) => {
            const { label, lang } = parseSubtitleLang(s.name, stem);
            return {
              label,
              lang,
              downloadUrl: s.browser_download_url as string,
              ext: path.extname(s.name).toLowerCase(),
            };
          });

        const matchedImg = imgs.find((im) => {
          const iStem = path.basename(im.name, path.extname(im.name)).toLowerCase();
          return iStem === stemLower || iStem === `${stemLower}-poster`;
        });

        videos.push({
          name: prettifyTitle(asset.name) || asset.name,
          filename: asset.name,
          path: `releases/${tagLabel}/${asset.name}`,
          size: asset.size || 0,
          ext: ext.replace('.', '').toUpperCase(),
          downloadUrl: asset.browser_download_url,
          streamUrl: `/api/github/stream?url=${encodeURIComponent(asset.browser_download_url)}&filename=${encodeURIComponent(asset.name)}`,
          subtitles: matchedSubs,
          posterUrl: matchedImg?.browser_download_url || null,
          nativePlayable: NATIVE_BROWSER_EXTENSIONS.has(ext),
        });
      }
      return videos;
    };

    try {
      // Mode A: GitHub Release Tag (e.g. /releases/tag/no)
      if (releaseTag) {
        const apiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases/tags/${encodeURIComponent(releaseTag)}`;
        const ghRes = await fetch(apiUrl, { headers });
        if (!ghRes.ok) {
          res.status(ghRes.status).json({
            error:
              ghRes.status === 404
                ? `Không tìm thấy release tag "${releaseTag}" trong kho ${owner}/${repo}.`
                : `GitHub API trả về lỗi (${ghRes.status}).`,
          });
          return;
        }
        const releaseData = await ghRes.json();
        const assets = Array.isArray(releaseData.assets) ? releaseData.assets : [];
        const videos = mapAssetsToVideos(assets, releaseTag);
        res.json({
          mode: 'release',
          owner,
          repo,
          branch: releaseTag,
          tag: releaseTag,
          releaseName: releaseData.name || releaseTag,
          path: `releases/tag/${releaseTag}`,
          dirs: [],
          videos,
        });
        return;
      }

      // Mode B: All Releases on a Repo (/releases)
      if (isReleasesRoot) {
        const apiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases`;
        const ghRes = await fetch(apiUrl, { headers });
        if (!ghRes.ok) {
          res.status(ghRes.status).json({
            error: `Không thể lấy danh sách Releases từ ${owner}/${repo} (${ghRes.status}).`,
          });
          return;
        }
        const releases = await ghRes.json();
        const dirs: Array<{ name: string; path: string; tag?: string }> = [];
        const allVideos: ReturnType<typeof mapAssetsToVideos> = [];

        if (Array.isArray(releases)) {
          for (const rel of releases) {
            if (!rel.tag_name) continue;
            const relAssets = Array.isArray(rel.assets) ? rel.assets : [];
            const vids = mapAssetsToVideos(relAssets, rel.tag_name);
            dirs.push({
              name: `Release: ${rel.name || rel.tag_name} (${vids.length} phim)`,
              path: `releases/tag/${rel.tag_name}`,
              tag: rel.tag_name,
            });
            allVideos.push(...vids);
          }
        }

        res.json({
          mode: 'releases-list',
          owner,
          repo,
          branch: 'releases',
          path: 'releases',
          dirs,
          videos: allVideos,
        });
        return;
      }

      // Mode C: Standard GitHub Repository Contents
      const apiPath = folderPath ? `/${folderPath.replace(/^\/+|\/+$/g, '')}` : '';
      const refQuery = branch ? `?ref=${encodeURIComponent(branch)}` : '';
      const apiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents${apiPath}${refQuery}`;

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
        streamUrl: string;
        subtitles: Array<{ label: string; lang: string; downloadUrl: string; ext: string }>;
        posterUrl: string | null;
        nativePlayable: boolean;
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
          streamUrl: `/api/github/stream?url=${encodeURIComponent(item.download_url)}&filename=${encodeURIComponent(item.name)}`,
          subtitles: matchedSubs,
          posterUrl: matchedImg ? matchedImg.download_url : null,
          nativePlayable: NATIVE_BROWSER_EXTENSIONS.has(ext),
        });
      }

      res.json({
        mode: 'contents',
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

  // Cache signed GitHub Release CDN redirect URLs for snappy HTTP 206 seeking
  const releaseRedirectCache = new Map<string, { resolvedUrl: string; expiresAt: number }>();

  function isAllowedGitHubAssetUrl(targetUrl: string): boolean {
    try {
      const u = new URL(targetUrl);
      if (u.protocol !== 'https:') return false;
      if (u.hostname === 'raw.githubusercontent.com') return true;
      if (u.hostname === 'release-assets.githubusercontent.com') return true;
      if (u.hostname === 'objects.githubusercontent.com') return true;
      if (u.hostname === 'github.com' && u.pathname.includes('/releases/download/')) return true;
      return false;
    } catch {
      return false;
    }
  }

  async function resolveGitHubDownloadUrl(rawUrl: string, bypassCache = false): Promise<string> {
    const now = Date.now();
    if (!bypassCache) {
      const cached = releaseRedirectCache.get(rawUrl);
      if (cached && cached.expiresAt > now) {
        return cached.resolvedUrl;
      }
    }

    if (rawUrl.startsWith('https://github.com/')) {
      const probeHeaders: Record<string, string> = {
        'User-Agent': 'CineGit-Movie-Server',
      };
      if (process.env.GITHUB_TOKEN) {
        probeHeaders.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
      }
      const probeRes = await fetch(rawUrl, {
        method: 'GET',
        headers: { ...probeHeaders, Range: 'bytes=0-0' },
        redirect: 'manual',
      });
      const loc = probeRes.headers.get('location');
      // Cancel body immediately so socket is released
      await probeRes.body?.cancel().catch(() => {});
      if (loc && (loc.startsWith('https://') || loc.startsWith('http://'))) {
        releaseRedirectCache.set(rawUrl, {
          resolvedUrl: loc,
          expiresAt: now + 10 * 60 * 1000,
        });
        return loc;
      }
    }
    return rawUrl;
  }

  // Proxy GitHub video stream with capped 6MB Range 206 chunks & proper video MIME type
  app.get('/api/github/stream', async (req: Request, res: Response) => {
    const targetUrl = typeof req.query.url === 'string' ? req.query.url : '';
    const filename = typeof req.query.filename === 'string' ? req.query.filename : 'video.mp4';

    if (!isAllowedGitHubAssetUrl(targetUrl)) {
      res.status(400).json({ error: 'URL video GitHub không hợp lệ.' });
      return;
    }

    const ext = path.extname(filename).toLowerCase();
    const contentType = MIME_MAP[ext] || 'video/mp4';
    const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : undefined;

    // Cap every response to 6MB so reverse proxies (e.g. Cloud Run 32MB limit) never truncate or reject large MP4s
    const MAX_PROXY_CHUNK = 6 * 1024 * 1024;
    let effectiveRange = `bytes=0-${MAX_PROXY_CHUNK - 1}`;
    if (rangeHeader) {
      const m = rangeHeader.match(/bytes=(\d+)-(\d*)/i);
      if (m) {
        const start = parseInt(m[1], 10);
        const requestedEnd = m[2] ? parseInt(m[2], 10) : NaN;
        const cappedEnd = Number.isNaN(requestedEnd)
          ? start + MAX_PROXY_CHUNK - 1
          : Math.min(requestedEnd, start + MAX_PROXY_CHUNK - 1);
        effectiveRange = `bytes=${start}-${cappedEnd}`;
      } else {
        effectiveRange = rangeHeader;
      }
    }

    const abortCtrl = new AbortController();
    let clientClosed = false;
    res.on('close', () => {
      clientClosed = true;
      abortCtrl.abort();
    });

    try {
      let directUrl = await resolveGitHubDownloadUrl(targetUrl, false);
      const fetchHeaders: Record<string, string> = {
        'User-Agent': 'CineGit-Movie-Server',
        Range: effectiveRange,
      };

      let upstream = await fetch(directUrl, {
        headers: fetchHeaders,
        redirect: 'follow',
        signal: abortCtrl.signal,
      });

      // Retry once if cached signed URL expired
      if ((upstream.status === 403 || upstream.status === 410) && directUrl !== targetUrl) {
        await upstream.body?.cancel().catch(() => {});
        directUrl = await resolveGitHubDownloadUrl(targetUrl, true);
        upstream = await fetch(directUrl, {
          headers: fetchHeaders,
          redirect: 'follow',
          signal: abortCtrl.signal,
        });
      }

      if (!upstream.ok && upstream.status !== 206) {
        await upstream.body?.cancel().catch(() => {});
        if (!res.headersSent) {
          res.status(upstream.status).json({ error: `Không thể phát stream từ GitHub (${upstream.status}).` });
        }
        return;
      }

      const outHeaders: Record<string, string> = {
        'Content-Type': contentType,
        'Accept-Ranges': upstream.headers.get('accept-ranges') || 'bytes',
        'Cache-Control': 'no-cache',
      };

      const contentLength = upstream.headers.get('content-length');
      if (contentLength) outHeaders['Content-Length'] = contentLength;

      const contentRange = upstream.headers.get('content-range');
      if (contentRange) outHeaders['Content-Range'] = contentRange;

      res.writeHead(upstream.status, outHeaders);

      if (req.method === 'HEAD' || !upstream.body || clientClosed) {
        await upstream.body?.cancel().catch(() => {});
        res.end();
        return;
      }

      const nodeStream = Readable.fromWeb(upstream.body as unknown as WebReadableStream);
      res.on('close', () => {
        nodeStream.destroy();
      });
      nodeStream.on('error', () => {
        if (!res.headersSent) res.status(502).end();
        else res.end();
      });
      nodeStream.pipe(res);
    } catch {
      if (clientClosed) return;
      if (!res.headersSent) {
        res.status(502).json({ error: 'Lỗi kết nối khi phát video từ GitHub.' });
      } else {
        res.end();
      }
    }
  });

  // Proxy remote GitHub subtitle and convert SRT -> VTT to avoid CORS blocks
  app.get('/api/github/subtitle', async (req: Request, res: Response) => {
    const targetUrl = typeof req.query.url === 'string' ? req.query.url : '';
    if (!isAllowedGitHubAssetUrl(targetUrl)) {
      res.status(400).json({ error: 'URL phụ đề không hợp lệ.' });
      return;
    }
    try {
      const r = await fetch(targetUrl, { redirect: 'follow' });
      if (!r.ok) {
        res.status(r.status).end();
        return;
      }
      const text = await r.text();
      res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
      const lowerUrl = targetUrl.toLowerCase();
      const subExt = lowerUrl.endsWith('.srt')
        ? '.srt'
        : lowerUrl.endsWith('.ass')
        ? '.ass'
        : lowerUrl.endsWith('.ssa')
        ? '.ssa'
        : '.vtt';
      res.send(convertSubtitleToVtt(text, subExt));
    } catch {
      res.status(502).end();
    }
  });

  // Media probe cache & universal FFmpeg transcode/remux/thumbnail endpoints
  interface ProbeMeta {
    hasFfmpeg: boolean;
    duration: number;
    videoCodec: string | null;
    audioCodec: string | null;
    width: number | null;
    height: number | null;
    needsTranscode: boolean;
    canCopyVideo: boolean;
  }

  const probeCache = new Map<string, { meta: ProbeMeta; expiresAt: number }>();

  async function runFfprobe(inputPathOrUrl: string, ext: string): Promise<ProbeMeta> {
    const cached = probeCache.get(inputPathOrUrl);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.meta;
    }

    const fallbackNative = NATIVE_BROWSER_EXTENSIONS.has(ext.toLowerCase());
    if (!HAS_FFPROBE) {
      return {
        hasFfmpeg: HAS_FFMPEG,
        duration: 0,
        videoCodec: null,
        audioCodec: null,
        width: null,
        height: null,
        needsTranscode: !fallbackNative,
        canCopyVideo: false,
      };
    }

    const args = [
      '-v',
      'quiet',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      inputPathOrUrl,
    ];

    const jsonText = await new Promise<string>((resolve, reject) => {
      execFile('ffprobe', args, { timeout: 12000, maxBuffer: 2 * 1024 * 1024 }, (err, stdout) => {
        if (err) reject(err);
        else resolve(stdout);
      });
    });

    const parsed = JSON.parse(jsonText) as {
      format?: { duration?: string };
      streams?: Array<{
        codec_type?: string;
        codec_name?: string;
        pix_fmt?: string;
        width?: number;
        height?: number;
      }>;
    };

    const videoStream = parsed.streams?.find((s) => s.codec_type === 'video');
    const audioStream = parsed.streams?.find((s) => s.codec_type === 'audio');
    const vCodec = videoStream?.codec_name?.toLowerCase() || null;
    const aCodec = audioStream?.codec_name?.toLowerCase() || null;
    const pixFmt = videoStream?.pix_fmt?.toLowerCase() || '';
    const duration = Number(parsed.format?.duration || 0) || 0;

    const browserVideoSafe =
      vCodec === 'h264' || vCodec === 'vp8' || vCodec === 'vp9' || vCodec === 'av1';
    const browserAudioSafe =
      !aCodec || aCodec === 'aac' || aCodec === 'mp3' || aCodec === 'opus' || aCodec === 'vorbis';
    const canCopyVideo = vCodec === 'h264' && (!pixFmt || pixFmt === 'yuv420p');
    const needsTranscode = !fallbackNative || !browserVideoSafe || !browserAudioSafe;

    const meta: ProbeMeta = {
      hasFfmpeg: HAS_FFMPEG,
      duration,
      videoCodec: vCodec,
      audioCodec: aCodec,
      width: videoStream?.width || null,
      height: videoStream?.height || null,
      needsTranscode,
      canCopyVideo,
    };

    if (probeCache.size > 200) probeCache.clear();
    probeCache.set(inputPathOrUrl, { meta, expiresAt: Date.now() + 10 * 60 * 1000 });
    return meta;
  }

  app.get('/api/probe', async (req: Request, res: Response) => {
    const relPath = typeof req.query.file === 'string' ? req.query.file : '';
    const githubUrl = typeof req.query.githubUrl === 'string' ? req.query.githubUrl : '';

    try {
      if (relPath) {
        const resolved = resolveSafePath(relPath);
        if (!resolved || !fs.existsSync(resolved)) {
          res.status(404).json({ error: 'Không tìm thấy file phim.' });
          return;
        }
        const meta = await runFfprobe(resolved, path.extname(resolved));
        res.json(meta);
        return;
      }

      if (githubUrl) {
        if (!isAllowedGitHubAssetUrl(githubUrl)) {
          res.status(400).json({ error: 'URL GitHub không hợp lệ.' });
          return;
        }
        const directUrl = await resolveGitHubDownloadUrl(githubUrl, false);
        const filename = typeof req.query.filename === 'string' ? req.query.filename : 'video.mp4';
        const meta = await runFfprobe(directUrl, path.extname(filename));
        res.json(meta);
        return;
      }

      res.status(400).json({ error: 'Thiếu tham số file hoặc githubUrl.' });
    } catch {
      res.json({
        hasFfmpeg: HAS_FFMPEG,
        duration: 0,
        videoCodec: null,
        audioCodec: null,
        width: null,
        height: null,
        needsTranscode: false,
        canCopyVideo: false,
      });
    }
  });

  // Live FFmpeg remux / transcode into fragmented MP4 for universal format playback (.mkv, .avi, .wmv, .flv, .ts, .vob, .rmvb, HEVC/AC3)
  app.get('/api/transcode', async (req: Request, res: Response) => {
    if (!HAS_FFMPEG) {
      res.status(501).json({
        error: 'Máy chủ chưa cài đặt FFmpeg để phát trực tiếp định dạng này.',
      });
      return;
    }

    const relPath = typeof req.query.file === 'string' ? req.query.file : '';
    const githubUrl = typeof req.query.githubUrl === 'string' ? req.query.githubUrl : '';
    const startSec = Math.max(0, Number(req.query.start) || 0);
    const mode = typeof req.query.mode === 'string' ? req.query.mode : 'auto';

    let inputTarget = '';
    let isRemote = false;
    let ext = '.mp4';

    try {
      if (relPath) {
        const resolved = resolveSafePath(relPath);
        if (!resolved || !fs.existsSync(resolved)) {
          res.status(404).json({ error: 'Không tìm thấy file phim.' });
          return;
        }
        inputTarget = resolved;
        ext = path.extname(resolved).toLowerCase();
      } else if (githubUrl) {
        if (!isAllowedGitHubAssetUrl(githubUrl)) {
          res.status(400).json({ error: 'URL GitHub không hợp lệ.' });
          return;
        }
        inputTarget = await resolveGitHubDownloadUrl(githubUrl, false);
        isRemote = true;
        const filename = typeof req.query.filename === 'string' ? req.query.filename : 'video.mp4';
        ext = path.extname(filename).toLowerCase();
      } else {
        res.status(400).json({ error: 'Thiếu tham số file hoặc githubUrl.' });
        return;
      }

      let canCopyVideo = false;
      if (mode !== 'full') {
        try {
          const meta = await runFfprobe(inputTarget, ext);
          canCopyVideo = meta.canCopyVideo;
        } catch {
          canCopyVideo = false;
        }
      }

      const ffArgs: string[] = ['-hide_banner', '-loglevel', 'error'];
      if (isRemote) {
        ffArgs.push('-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '2');
      }
      if (startSec > 0) {
        ffArgs.push('-ss', startSec.toFixed(2));
      }
      ffArgs.push('-i', inputTarget);

      if (canCopyVideo) {
        ffArgs.push('-c:v', 'copy');
      } else {
        ffArgs.push(
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-tune',
          'zerolatency',
          '-pix_fmt',
          'yuv420p',
          '-crf',
          '23',
          '-vf',
          "scale='min(1920,iw)':-2"
        );
      }

      ffArgs.push(
        '-c:a',
        'aac',
        '-b:a',
        '160k',
        '-ac',
        '2',
        '-sn',
        '-f',
        'mp4',
        '-movflags',
        'frag_keyframe+empty_moov+default_base_moof',
        '-reset_timestamps',
        '1',
        'pipe:1'
      );

      res.writeHead(200, {
        'Content-Type': 'video/mp4',
        'Cache-Control': 'no-store',
      });

      const child = spawn('ffmpeg', ffArgs, { stdio: ['ignore', 'pipe', 'pipe'] });
      let stderrBuf = '';

      child.stderr.on('data', (d: Buffer) => {
        if (stderrBuf.length < 2000) stderrBuf += d.toString('utf8');
      });

      child.stdout.pipe(res);

      res.on('close', () => {
        if (!child.killed) {
          child.kill('SIGKILL');
        }
      });

      child.on('error', () => {
        if (!res.headersSent) res.status(500).end();
        else res.end();
      });

      child.on('close', (code) => {
        if (code && code !== 0 && stderrBuf) {
          console.warn('FFmpeg transcode exited:', code, stderrBuf.trim());
        }
        if (!res.writableEnded) res.end();
      });
    } catch {
      if (!res.headersSent) {
        res.status(500).json({ error: 'Không thể khởi tạo luồng giải mã FFmpeg.' });
      } else {
        res.end();
      }
    }
  });

  // Extract & cache 16:9 poster frame from local movie file via FFmpeg
  app.get('/api/thumbnail', (req: Request, res: Response) => {
    if (!HAS_FFMPEG) {
      res.status(404).end();
      return;
    }

    const relPath = typeof req.query.file === 'string' ? req.query.file : '';
    const resolved = resolveSafePath(relPath);
    if (!resolved || !fs.existsSync(resolved)) {
      res.status(404).end();
      return;
    }

    const stat = fs.statSync(resolved);
    if (!stat.isFile()) {
      res.status(404).end();
      return;
    }

    try {
      if (!fs.existsSync(THUMB_CACHE_DIR)) {
        fs.mkdirSync(THUMB_CACHE_DIR, { recursive: true });
      }
      const cacheKey = crypto
        .createHash('sha1')
        .update(`${resolved}:${stat.mtimeMs}:${stat.size}`)
        .digest('hex');
      const thumbPath = path.join(THUMB_CACHE_DIR, `${cacheKey}.jpg`);

      if (fs.existsSync(thumbPath)) {
        res.setHeader('Content-Type', 'image/jpeg');
        res.setHeader('Cache-Control', 'public, max-age=86400');
        fs.createReadStream(thumbPath).pipe(res);
        return;
      }

      const tryExtract = (seekTime: string, onDone: (ok: boolean) => void) => {
        execFile(
          'ffmpeg',
          [
            '-hide_banner',
            '-loglevel',
            'error',
            '-ss',
            seekTime,
            '-i',
            resolved,
            '-frames:v',
            '1',
            '-vf',
            'scale=640:-1',
            '-q:v',
            '4',
            '-y',
            thumbPath,
          ],
          { timeout: 10000 },
          (err) => {
            onDone(!err && fs.existsSync(thumbPath) && fs.statSync(thumbPath).size > 0);
          }
        );
      };

      tryExtract('00:00:05', (ok) => {
        if (ok) {
          res.setHeader('Content-Type', 'image/jpeg');
          res.setHeader('Cache-Control', 'public, max-age=86400');
          fs.createReadStream(thumbPath).pipe(res);
          return;
        }
        tryExtract('00:00:00', (okZero) => {
          if (okZero) {
            res.setHeader('Content-Type', 'image/jpeg');
            res.setHeader('Cache-Control', 'public, max-age=86400');
            fs.createReadStream(thumbPath).pipe(res);
          } else {
            res.status(404).end();
          }
        });
      });
    } catch {
      res.status(404).end();
    }
  });

  // Upload a local/staged movie file from server disk directly to a GitHub Release using logged-in OAuth token
  app.post('/api/github/publish-asset', async (req: Request, res: Response) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Nguồn yêu cầu không hợp lệ.' });
      return;
    }

    const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    const session = getSession(sid);
    if (!session) {
      res.status(401).json({ error: 'Bạn cần đăng nhập GitHub trước khi tải video lên GitHub Release.' });
      return;
    }

    const body = req.body as {
      relativePath?: string;
      owner?: string;
      repo?: string;
      tag?: string;
      removeLocalAfterUpload?: boolean;
    };

    const relativePath = typeof body.relativePath === 'string' ? body.relativePath : '';
    const owner = typeof body.owner === 'string' ? body.owner.trim() : '';
    const repo = typeof body.repo === 'string' ? body.repo.trim() : '';
    const tag = typeof body.tag === 'string' ? body.tag.trim() : 'no';
    const removeLocalAfterUpload = Boolean(body.removeLocalAfterUpload);

    if (!owner || !repo || !tag || !relativePath) {
      res.status(400).json({ error: 'Thiếu thông tin file hoặc kho GitHub Release đích.' });
      return;
    }

    const resolved = resolveSafePath(relativePath);
    if (!resolved || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'Không tìm thấy file tạm trên server để đẩy lên GitHub.' });
      return;
    }

    const stat = fs.statSync(resolved);
    if (!stat.isFile()) {
      res.status(400).json({ error: 'Đường dẫn không phải là file hợp lệ.' });
      return;
    }

    // GitHub Release Asset max size is 2 GiB (2,147,483,648 bytes)
    if (stat.size > 2 * 1024 * 1024 * 1024) {
      res.status(400).json({ error: 'GitHub Releases giới hạn tối đa 2 GB cho mỗi file.' });
      return;
    }

    const filename = path.basename(resolved);
    const ext = path.extname(filename).toLowerCase();
    const contentType = MIME_MAP[ext] || 'application/octet-stream';
    const ghHeaders: Record<string, string> = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'CineGit-Movie-Server',
    };

    try {
      // 1. Find release by tag, or create release if tag does not exist yet
      let releaseId: number | null = null;
      const getRelRes = await fetch(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases/tags/${encodeURIComponent(tag)}`,
        { headers: ghHeaders }
      );

      if (getRelRes.ok) {
        const relJson = (await getRelRes.json()) as { id: number };
        releaseId = relJson.id;
      } else if (getRelRes.status === 404) {
        const createRelRes = await fetch(
          `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases`,
          {
            method: 'POST',
            headers: { ...ghHeaders, 'Content-Type': 'application/json' },
            body: JSON.stringify({ tag_name: tag, name: tag }),
          }
        );
        if (!createRelRes.ok) {
          const errTxt = await createRelRes.text();
          res.status(createRelRes.status).json({
            error: `Không thể tạo Release "${tag}" trên ${owner}/${repo} (HTTP ${createRelRes.status}).`,
            detail: errTxt.slice(0, 200),
          });
          return;
        }
        const createdJson = (await createRelRes.json()) as { id: number };
        releaseId = createdJson.id;
      } else {
        res.status(getRelRes.status).json({
          error: `Không có quyền truy cập Release trên ${owner}/${repo} (HTTP ${getRelRes.status}).`,
        });
        return;
      }

      // 2. Stream file directly to GitHub Releases upload endpoint
      const uploadUrl = `https://uploads.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases/${releaseId}/assets?name=${encodeURIComponent(filename)}`;
      const fileStream = fs.createReadStream(resolved);
      const webBody = Readable.toWeb(fileStream) as unknown as BodyInit;

      const upRes = await fetch(uploadUrl, {
        method: 'POST',
        headers: {
          ...ghHeaders,
          'Content-Type': contentType,
          'Content-Length': String(stat.size),
        },
        body: webBody,
        // @ts-expect-error Node fetch requires duplex: 'half' when body is a ReadableStream
        duplex: 'half',
      });

      if (!upRes.ok) {
        const errBody = await upRes.text();
        res.status(upRes.status === 422 ? 409 : upRes.status).json({
          error:
            upRes.status === 422
              ? `File "${filename}" đã tồn tại trên Release "${tag}". Hãy đổi tên file hoặc xóa file cũ trên GitHub.`
              : `GitHub từ chối tải file lên (HTTP ${upRes.status}).`,
          detail: errBody.slice(0, 200),
        });
        return;
      }

      const assetJson = (await upRes.json()) as {
        id: number;
        name: string;
        size: number;
        browser_download_url: string;
      };

      if (removeLocalAfterUpload) {
        try {
          fs.unlinkSync(resolved);
        } catch {
          // Ignore cleanup error
        }
      }

      res.json({
        ok: true,
        asset: assetJson,
      });
    } catch {
      res.status(502).json({ error: 'Lỗi kết nối khi đẩy file phim lên GitHub Releases.' });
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
