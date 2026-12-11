import crypto from 'node:crypto';

export const SESSION_COOKIE_NAME = 'cinegit_gh_session';
export const STATE_COOKIE_NAME = 'cinegit_gh_oauth_state';

export interface GitHubOAuthUser {
  login: string;
  name: string | null;
  avatarUrl: string | null;
}

export interface GitHubSessionRecord {
  accessToken: string;
  user: GitHubOAuthUser;
  expiresAt: number;
}

interface OAuthStateRecord {
  nonce: string;
  expiresAt: number;
}

const g = globalThis as unknown as {
  __cinegitOAuthStates?: Map<string, OAuthStateRecord>;
  __cinegitGitHubSessions?: Map<string, GitHubSessionRecord>;
};

const oauthStates = (g.__cinegitOAuthStates ??= new Map<string, OAuthStateRecord>());
const githubSessions = (g.__cinegitGitHubSessions ??= new Map<string, GitHubSessionRecord>());

export function getAppUrl(): string {
  const raw = process.env['APP_URL'] || 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}

export function isHttpsAppUrl(): boolean {
  return getAppUrl().startsWith('https://');
}

export function getRedirectUri(callbackPath: string): string {
  const normalized = callbackPath.startsWith('/') ? callbackPath : `/${callbackPath}`;
  return `${getAppUrl()}${normalized}`;
}

export function isAllowedRequestOrigin(origin: string | undefined): boolean {
  if (!origin) return false;
  try {
    const appOrigin = new URL(getAppUrl()).origin;
    if (origin === appOrigin) return true;
    const u = new URL(origin);
    if (
      (u.hostname === 'localhost' || u.hostname === '127.0.0.1') &&
      (u.protocol === 'http:' || u.protocol === 'https:')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function createOAuthState(): { state: string; nonce: string } {
  const now = Date.now();
  for (const [k, v] of oauthStates.entries()) {
    if (v.expiresAt <= now) oauthStates.delete(k);
  }
  const state = crypto.randomBytes(24).toString('hex');
  const nonce = crypto.randomBytes(24).toString('hex');
  oauthStates.set(state, { nonce, expiresAt: now + 10 * 60 * 1000 });
  return { state, nonce };
}

export function consumeOAuthState(state: string | undefined, nonce: string | undefined): boolean {
  if (!state || !nonce) return false;
  const record = oauthStates.get(state);
  oauthStates.delete(state);
  if (!record || record.expiresAt <= Date.now()) return false;
  const a = Buffer.from(record.nonce, 'utf8');
  const b = Buffer.from(nonce, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function saveSession(sessionId: string, accessToken: string, user: GitHubOAuthUser): void {
  const now = Date.now();
  for (const [k, v] of githubSessions.entries()) {
    if (v.expiresAt <= now) githubSessions.delete(k);
  }
  githubSessions.set(sessionId, {
    accessToken,
    user,
    expiresAt: now + 7 * 24 * 60 * 60 * 1000,
  });
}

export function getSession(sessionId: string | undefined): GitHubSessionRecord | null {
  if (!sessionId) return null;
  const record = githubSessions.get(sessionId);
  if (!record) return null;
  if (record.expiresAt <= Date.now()) {
    githubSessions.delete(sessionId);
    return null;
  }
  return record;
}

export function deleteSessionToken(sessionId: string | undefined): void {
  if (!sessionId) return;
  githubSessions.delete(sessionId);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderOAuthCallbackHtml(success: boolean, errorMessage?: string): string {
  const payloadJson = JSON.stringify(
    success
      ? { type: 'OAUTH_AUTH_SUCCESS' }
      : { type: 'OAUTH_AUTH_ERROR', error: errorMessage || 'Đăng nhập GitHub thất bại.' }
  );
  const titleText = success ? 'Đã kết nối GitHub thành công' : 'Kết nối GitHub thất bại';
  const bodyText = success
    ? 'Bạn có thể đóng cửa sổ này và quay lại CineGit.'
    : escapeHtml(errorMessage || 'Vui lòng đóng cửa sổ này và thử lại.');

  return `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <title>${titleText}</title>
  <style>
    body { margin: 0; font-family: system-ui, sans-serif; background: #09090b; color: #f4f4f5; display: grid; place-items: center; min-height: 100vh; text-align: center; padding: 24px; }
    .box { max-width: 380px; border: 1px solid #27272a; background: #111114; border-radius: 14px; padding: 24px; }
    h1 { font-size: 18px; margin: 0 0 8px; }
    p { font-size: 14px; color: #a1a1aa; margin: 0; line-height: 1.5; }
  </style>
</head>
<body>
  <div class="box">
    <h1>${titleText}</h1>
    <p>${bodyText}</p>
  </div>
  <script>
    (function () {
      try {
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage(${payloadJson}, window.location.origin);
        }
      } catch (e) {}
      setTimeout(function () { window.close(); }, 350);
    })();
  </script>
</body>
</html>`;
}
