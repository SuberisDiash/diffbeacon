import crypto from 'node:crypto';
import type { Context, MiddlewareHandler } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';

export const SESSION_COOKIE_NAME = 'diffbeacon_session';
const SESSION_PAYLOAD = 'diffbeacon-admin-v1';

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function createSessionToken(adminPassword: string): string {
  return crypto
    .createHmac('sha256', adminPassword)
    .update(SESSION_PAYLOAD)
    .digest('hex');
}

export function verifyPassword(candidate: string, adminPassword: string): boolean {
  if (!adminPassword) return true;
  if (!candidate) return false;
  return safeEqual(candidate, adminPassword);
}

export function isRequestAuthenticated(c: Context, adminPassword: string): boolean {
  if (!adminPassword) return true;

  // 1. Check signed session cookie
  const cookieToken = getCookie(c, SESSION_COOKIE_NAME);
  if (cookieToken && safeEqual(cookieToken, createSessionToken(adminPassword))) {
    return true;
  }

  // 2. Check Authorization header (Basic or Bearer)
  const authHeader = c.req.header('authorization') || '';
  if (authHeader.startsWith('Basic ')) {
    try {
      const decoded = Buffer.from(authHeader.slice(6).trim(), 'base64').toString('utf8');
      const colonIdx = decoded.indexOf(':');
      const pass = colonIdx >= 0 ? decoded.slice(colonIdx + 1) : decoded;
      if (safeEqual(pass, adminPassword)) {
        return true;
      }
    } catch {
      return false;
    }
  } else if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (
      safeEqual(token, adminPassword) ||
      safeEqual(token, createSessionToken(adminPassword))
    ) {
      return true;
    }
  }

  return false;
}

export function setAuthCookie(c: Context, adminPassword: string): void {
  const proto = c.req.header('x-forwarded-proto') || '';
  setCookie(c, SESSION_COOKIE_NAME, createSessionToken(adminPassword), {
    httpOnly: true,
    sameSite: 'Lax',
    secure: proto === 'https',
    path: '/',
    maxAge: 60 * 60 * 24 * 14, // 14 days
  });
}

export function clearAuthCookie(c: Context): void {
  deleteCookie(c, SESSION_COOKIE_NAME, { path: '/' });
}

export function createAuthMiddleware(adminPassword: string): MiddlewareHandler {
  return async (c, next) => {
    if (!adminPassword) {
      await next();
      return;
    }

    const reqPath = c.req.path;
    const method = c.req.method.toUpperCase();

    // Always allow healthcheck and auth endpoints
    if (
      reqPath === '/health' ||
      reqPath === '/api/auth/status' ||
      reqPath === '/api/auth/login' ||
      reqPath === '/api/auth/logout'
    ) {
      await next();
      return;
    }

    // Protect all mutating API calls + sensitive settings reads
    const requiresAuth =
      reqPath.startsWith('/api/') &&
      (method !== 'GET' ||
        reqPath.startsWith('/api/alerts') ||
        reqPath.startsWith('/api/watches') ||
        reqPath === '/api/dashboard');

    if (requiresAuth && !isRequestAuthenticated(c, adminPassword)) {
      c.header('WWW-Authenticate', 'Basic realm="DiffBeacon Admin"');
      return c.json(
        {
          error: 'Authentication required',
          authRequired: true,
        },
        401
      );
    }

    await next();
  };
}
