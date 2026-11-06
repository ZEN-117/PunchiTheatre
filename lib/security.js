// HTTP hardening helpers: security headers, same-origin checks, rate limits, cookies, file sniffing.
import fs from 'node:fs';
import crypto from 'node:crypto';

// ---------- security headers (CSP etc.) ----------
// The page's inline import map is allowed by hash, so no 'unsafe-inline' scripts are needed.
export function inlineScriptHashes(html) {
  return [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(
    // browsers hash the script after turning CRLF/CR line ends into LF (HTML parsing), so do the same
    (m) => `'sha256-${crypto.createHash('sha256').update(m[1].replace(/\r\n?/g, '\n')).digest('base64')}'`,
  );
}

export function securityHeaders({ scriptHashes = [], hsts = false } = {}) {
  const google = 'https://accounts.google.com/gsi/';
  const csp = [
    "default-src 'self'",
    `script-src 'self' ${scriptHashes.join(' ')} ${google}client`,
    `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com ${google}style`,
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: blob: https://*.googleusercontent.com",
    `connect-src 'self' ${google}`,
    `frame-src 'self' ${google}`,
    "object-src 'none'",
    "base-uri 'self'",
    // PayHere's checkout is a form post to their site (card payments)
    "form-action 'self' https://sandbox.payhere.lk https://www.payhere.lk",
    "frame-ancestors 'none'",
  ].join('; ');
  return (req, res, next) => {
    res.set({
      'Content-Security-Policy': csp,
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      // the door scanner page (/scan) is the only one allowed to use the camera
      'Permissions-Policy': `camera=${req.path === '/scan' ? '(self)' : '()'}, microphone=(), geolocation=(), payment=()`,
      'Cross-Origin-Opener-Policy': 'same-origin-allow-popups', // Google sign-in popup
      'Cross-Origin-Resource-Policy': 'same-origin',
    });
    if (hsts) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  };
}

// ---------- CSRF: state-changing requests must come from this site ----------
const ALLOWED_ORIGINS = String(process.env.ALLOWED_ORIGINS || '').split(',').map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean);

export function sameOrigin(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const source = req.get('origin') || req.get('referer');
  if (source) {
    try {
      const url = new URL(source);
      // ALLOWED_ORIGINS: extra public addresses that proxy to this server (e.g. a second domain)
      if (url.host === req.get('host') || ALLOWED_ORIGINS.includes(url.origin)) return next();
    } catch {}
    return res.status(403).json({ error: 'Cross-site request blocked.' });
  }
  // No Origin/Referer (old clients, curl): allowed only without cookies, so no ambient auth is used
  if (!req.get('cookie')) return next();
  return res.status(403).json({ error: 'Cross-site request blocked.' });
}

// ---------- rate limiting (fixed window, in memory, self-cleaning) ----------
const buckets = new Map();
setInterval(() => {
  const now = Date.now();
  for (const [k, b] of buckets) if (b.reset < now) buckets.delete(k);
}, 60e3).unref();

export function hit(key, { max, windowMs }) {
  const now = Date.now();
  let b = buckets.get(key);
  if (!b || b.reset < now) buckets.set(key, (b = { n: 0, reset: now + windowMs }));
  b.n++;
  return { ok: b.n <= max, retryAfter: Math.ceil((b.reset - now) / 1000) };
}

export function rateLimit(name, { max, windowMs, message = 'Too many requests. Please wait a moment and try again.' }) {
  return (req, res, next) => {
    const r = hit(`${name}:${req.ip}`, { max, windowMs });
    if (r.ok) return next();
    res.set('Retry-After', String(r.retryAfter));
    res.status(429).json({ error: message });
  };
}

// ---------- cookies ----------
export function cookies(req) {
  const out = {};
  for (const part of String(req.get('cookie') || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function setCookie(req, res, name, value, { maxAge, path = '/', sameSite = 'Lax' } = {}) {
  const secure = req.secure || process.env.COOKIE_SECURE === '1';
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${path}`, 'HttpOnly', `SameSite=${sameSite}`];
  if (secure) parts.push('Secure');
  if (maxAge !== undefined) parts.push(`Max-Age=${Math.floor(maxAge / 1000)}`);
  res.append('Set-Cookie', parts.join('; '));
}

export const clearCookie = (req, res, name, path = '/') => setCookie(req, res, name, '', { maxAge: 0, path });

// ---------- uploads: trust the bytes, not the browser's label ----------
export function sniffFile(file) {
  const fd = fs.openSync(file, 'r');
  const b = Buffer.alloc(16);
  fs.readSync(fd, b, 0, 16, 0);
  fs.closeSync(fd);
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (b.toString('latin1', 0, 5) === '%PDF-') return 'application/pdf';
  if (b.toString('latin1', 4, 8) === 'ftyp' && /^(heic|heix|hevc|mif1|msf1)$/.test(b.toString('latin1', 8, 12))) return 'image/heic';
  return null;
}

// ---------- CSV: neutralise spreadsheet formulas ----------
export function csvCell(v) {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

export const safeEqual = (a, b) => {
  const x = Buffer.from(String(a ?? '')), y = Buffer.from(String(b ?? ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
