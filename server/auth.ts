import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { db } from './db.ts';

export interface AuthUser {
  id: number;
  full_name: string;
  email: string;
  default_thinking_level: string;
  include_ai_suggestions: boolean;
  default_reminder_minutes: number;
  created_at: string;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
  sessionTokenHash?: string;
}

const SESSION_TTL_DAYS = 7;
export const SESSION_COOKIE_NAME = 'mm_session';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function parseCookieHeader(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!header) return cookies;
  const parts = header.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(rawVal);
    } catch {
      cookies[key] = rawVal;
    }
  }
  return cookies;
}

export function setSessionCookie(res: Response, token: string, expiresAtIso: string): void {
  const maxAgeSeconds = Math.max(
    0,
    Math.floor((new Date(expiresAtIso).getTime() - Date.now()) / 1000)
  );
  // Emit HttpOnly; Secure; SameSite=None; Partitioned directly via Set-Cookie
  // so sessions persist inside cross-site preview iframes and on HTTPS/localhost.
  const attributes = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'Secure',
    'SameSite=None',
    'Partitioned',
    `Max-Age=${maxAgeSeconds}`,
  ];
  res.setHeader('Set-Cookie', attributes.join('; '));
}

export function clearSessionCookie(res: Response): void {
  const attributes = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Secure',
    'SameSite=None',
    'Partitioned',
    'Max-Age=0',
  ];
  res.setHeader('Set-Cookie', attributes.join('; '));
}

export function verifyOriginMatchesHost(headers: Record<string, string | string[] | undefined>): boolean {
  const originHeader = headers.origin;
  const origin = Array.isArray(originHeader) ? originHeader[0] : originHeader;
  if (!origin) return false;

  const forwardedHostHeader = headers['x-forwarded-host'];
  const hostHeader = headers.host;
  const expectedHostRaw = (Array.isArray(forwardedHostHeader) ? forwardedHostHeader[0] : forwardedHostHeader)
    || (Array.isArray(hostHeader) ? hostHeader[0] : hostHeader)
    || '';
  const expectedHost = expectedHostRaw.split(',')[0].trim().toLowerCase();
  if (!expectedHost) return false;

  try {
    const parsedOrigin = new URL(origin);
    return parsedOrigin.host.toLowerCase() === expectedHost;
  } catch {
    return false;
  }
}

export function hashPassword(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash: derived, salt };
}

export function verifyPassword(password: string, storedHash: string, storedSalt: string): boolean {
  const { hash } = hashPassword(password, storedSalt);
  const hashBuf = Buffer.from(hash, 'hex');
  const storedBuf = Buffer.from(storedHash, 'hex');
  if (hashBuf.length !== storedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(hashBuf, storedBuf);
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function createSession(userId: number): { token: string; expiresAt: string } {
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashSessionToken(token);
  const expiresAtDate = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);
  const expiresAt = expiresAtDate.toISOString();

  db.prepare(
    'INSERT INTO sessions (user_id, token_hash, expires_at) VALUES (?, ?, ?)'
  ).run(userId, tokenHash, expiresAt);

  return { token, expiresAt };
}

export function revokeSession(tokenHash: string): void {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

export function revokeAllUserSessions(userId: number, exceptTokenHash?: string): void {
  if (exceptTokenHash) {
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(userId, exceptTokenHash);
  } else {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  }
}

export function cleanupExpiredSessions(): void {
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(new Date().toISOString());
}

export function serializeUser(row: Record<string, unknown>): AuthUser {
  return {
    id: Number(row.id),
    full_name: String(row.full_name),
    email: String(row.email),
    default_thinking_level: String(row.default_thinking_level || 'medium'),
    include_ai_suggestions: Boolean(row.include_ai_suggestions),
    default_reminder_minutes: Number(row.default_reminder_minutes ?? 30),
    created_at: String(row.created_at),
  };
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  let token: string | null = null;
  let usedCookie = false;

  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice('Bearer '.length).trim();
  } else {
    const cookies = parseCookieHeader(req.headers.cookie);
    if (cookies[SESSION_COOKIE_NAME]) {
      token = cookies[SESSION_COOKIE_NAME];
      usedCookie = true;
    }
  }

  if (!token) {
    res.status(401).json({ error: 'Authentication required. Please sign in to continue.' });
    return;
  }

  if (token.length < 16) {
    res.status(401).json({ error: 'Invalid session token.' });
    return;
  }

  // CSRF defense for cookie-authenticated mutating routes
  if (usedCookie && !SAFE_METHODS.has(req.method.toUpperCase())) {
    const customHeader = req.headers['x-requested-with'];
    const hasCustomHeader = typeof customHeader === 'string' && customHeader.length > 0;
    const validOrigin = verifyOriginMatchesHost(req.headers);
    if (!hasCustomHeader && !validOrigin) {
      res.status(403).json({ error: 'Cross-site request rejected. Please reload the page and try again.' });
      return;
    }
  }

  const tokenHash = hashSessionToken(token);
  const nowIso = new Date().toISOString();

  const row = db
    .prepare(
      `SELECT u.id, u.full_name, u.email, u.default_thinking_level, u.include_ai_suggestions, u.default_reminder_minutes, u.created_at, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash);

  if (!row || String(row.expires_at) <= nowIso) {
    if (row) {
      revokeSession(tokenHash);
    }
    if (usedCookie) {
      clearSessionCookie(res);
    }
    res.status(401).json({ error: 'Session expired. Please sign in again.' });
    return;
  }

  req.user = serializeUser(row);
  req.sessionTokenHash = tokenHash;
  next();
}
