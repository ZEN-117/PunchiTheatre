// Customer accounts: password hashing, server-side sessions, Google sign-in.
import crypto from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import { db, save } from './db.js';
import { cookies, setCookie, clearCookie } from './security.js';

export const SESSION_COOKIE = 'ad_session';
const SESSION_DAYS = 30;
export const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const google = GOOGLE_CLIENT_ID ? new OAuth2Client(GOOGLE_CLIENT_ID) : null;

// ---------- passwords (scrypt, per-user salt) ----------
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, SCRYPT);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

const DUMMY = hashPassword(crypto.randomBytes(12).toString('hex'));

export function verifyPassword(password, stored) {
  // always do the work, so a missing account takes as long as a wrong password
  const [, salt, hash] = String(stored || DUMMY).split('$');
  const expected = Buffer.from(hash, 'base64');
  const actual = crypto.scryptSync(String(password), Buffer.from(salt, 'base64'), expected.length, SCRYPT);
  return !!stored && crypto.timingSafeEqual(actual, expected);
}

// ---------- users ----------
export const normEmail = (e) => String(e || '').trim().toLowerCase();
export const findUserByEmail = (email) => db().users.find((u) => u.email === normEmail(email));
export const findUser = (id) => db().users.find((u) => u.id === id);

export function createUser({ name, email, phone = '', password = null, googleSub = null }) {
  const now = new Date().toISOString();
  const user = {
    id: 'u_' + crypto.randomBytes(9).toString('base64url'),
    name, email: normEmail(email), phone,
    passHash: password ? hashPassword(password) : null,
    googleSub, createdAt: now, lastLoginAt: now,
  };
  db().users.push(user);
  save();
  return user;
}

export function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id, name: u.name, email: u.email, phone: u.phone || '',
    hasPassword: !!u.passHash, google: !!u.googleSub, createdAt: u.createdAt,
  };
}

// ---------- sessions (random token in an HttpOnly cookie; only its hash is stored) ----------
const tokenHash = (t) => crypto.createHash('sha256').update(t).digest('hex');

export function startSession(req, res, user) {
  // Fresh token on every sign-in (no session fixation)
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  db().sessions.push({
    id: tokenHash(token), userId: user.id, createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + SESSION_DAYS * 864e5).toISOString(),
    ua: String(req.get('user-agent') || '').slice(0, 160),
  });
  user.lastLoginAt = new Date(now).toISOString();
  save();
  setCookie(req, res, SESSION_COOKIE, token, { maxAge: SESSION_DAYS * 864e5 });
}

export function currentUser(req) {
  const token = cookies(req)[SESSION_COOKIE];
  if (!token) return null;
  const s = db().sessions.find((x) => x.id === tokenHash(token));
  if (!s || Date.parse(s.expiresAt) < Date.now()) return null;
  return findUser(s.userId) || null;
}

export function endSession(req, res) {
  const token = cookies(req)[SESSION_COOKIE];
  if (token) {
    const id = tokenHash(token);
    db().sessions = db().sessions.filter((s) => s.id !== id);
    save();
  }
  clearCookie(req, res, SESSION_COOKIE);
}

export function endAllSessions(userId) {
  db().sessions = db().sessions.filter((s) => s.userId !== userId);
  save();
}

setInterval(() => {
  const now = Date.now();
  const before = db().sessions.length;
  db().sessions = db().sessions.filter((s) => Date.parse(s.expiresAt) > now);
  if (db().sessions.length !== before) save();
}, 3600e3).unref();

// ---------- Google sign-in (verifies the ID token's signature, audience and expiry) ----------
export async function verifyGoogle(credential) {
  if (!google) throw Object.assign(new Error('Google sign-in is not set up.'), { status: 404 });
  const ticket = await google.verifyIdToken({ idToken: String(credential || ''), audience: GOOGLE_CLIENT_ID });
  const p = ticket.getPayload();
  if (!p?.email || !p.email_verified) throw Object.assign(new Error('Your Google email is not verified.'), { status: 400 });
  return { sub: p.sub, email: normEmail(p.email), name: p.name || p.email.split('@')[0] };
}
