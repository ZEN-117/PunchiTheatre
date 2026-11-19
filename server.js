import './lib/env.js';
import express from 'express';
import multer from 'multer';
import QRCode from 'qrcode';
import crypto from 'node:crypto';
import net from 'node:net';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { db, save, flush, UPLOAD_DIR, MEDIA_DIR } from './lib/db.js';
import { payhereEnabled, payhereMode, checkoutUrl, checkoutFields, verifyNotify } from './lib/payhere.js';
import { mail } from './lib/mail.js';
import { compose } from './lib/emails.js';
import { estimate, normaliseRequest, slotsOf, SLOTS } from './public/shared/hire.js';
import {
  securityHeaders, inlineScriptHashes, sameOrigin, rateLimit, hit, cookies, setCookie, clearCookie,
  sniffFile, csvCell, safeEqual,
} from './lib/security.js';
import {
  GOOGLE_CLIENT_ID, createUser, findUser, findUserByEmail, normEmail, publicUser, verifyPassword, hashPassword,
  startSession, currentUser, endSession, endAllSessions, verifyGoogle,
} from './lib/auth.js';
import { getLayout, LAYOUTS, GENERAL_ZONE, MAX_SEATS_PER_BOOKING } from './public/shared/layout.js';
import { PAGES, renderPage, robots, sitemap } from './lib/seo.js';
import {
  validateName, validatePhone, validateEmail, validateEmailRequired, validatePassword, validateNote, formatPhone,
} from './public/shared/validate.js';

// project folder (APP_ROOT is set by the Netlify function, whose bundle lives elsewhere)
const ROOT = process.env.APP_ROOT || path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);

// Admin pass 1 ("site access"): a shared username + password from .env.
// If either is missing, a random one is generated once, kept in data/, and printed at startup.
let ADMIN_USERNAME = (process.env.ADMIN_USERNAME || '').trim();
let ADMIN_PASSWORD = (process.env.ADMIN_PASSWORD || '').trim();
if (!ADMIN_USERNAME) {
  db().generatedAdminUsername ??= 'boxoffice-' + crypto.randomBytes(3).toString('hex');
  ADMIN_USERNAME = db().generatedAdminUsername;
  console.warn(`[admin] ADMIN_USERNAME is not set. Generated username: ${ADMIN_USERNAME}`);
}
if (!ADMIN_PASSWORD) {
  db().generatedAdminPassword ??= crypto.randomBytes(9).toString('base64url');
  ADMIN_PASSWORD = db().generatedAdminPassword;
  console.warn(`[admin] ADMIN_PASSWORD is not set. Generated password: ${ADMIN_PASSWORD}`);
}
if (!process.env.ADMIN_USERNAME || !process.env.ADMIN_PASSWORD) console.warn('[admin] Set ADMIN_USERNAME and ADMIN_PASSWORD in .env to choose your own.');
if (ADMIN_PASSWORD.length < 10) console.warn('[admin] ADMIN_PASSWORD is short — use 10+ characters before going live.');
db().staff ??= []; // admin pass 2: personal admin accounts (email + password)
save();

// Seats are held while a booking is in one of these states.
const HOLDING = new Set(['awaiting_payment', 'pending_review', 'confirmed']);
const STATUSES = ['awaiting_payment', 'pending_review', 'confirmed', 'rejected', 'expired', 'cancelled'];
const MAX_OPEN_HOLDS = 2; // unpaid holds per customer at once (stops seat hoarding)

const app = express();
// the site's own address, for links in emails (SITE_URL when set; otherwise the address the last request came to)
let lastBase = '';
const siteBase = () => (process.env.SITE_URL || lastBase || 'https://punchitheatre.lk').replace(/\/+$/, '');
app.disable('x-powered-by');
// Behind a reverse proxy (nginx, Cloudflare…) set TRUST_PROXY=1 so client IPs and HTTPS are seen correctly
if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY);

// The visitor's real address. Live, requests go Cloudflare → nginx (on this machine) → here, so without this every
// visitor would look like nginx or a Cloudflare edge, and the per-address limits (seat holds, rate limits) would
// be shared by everyone. Cloudflare's CF-Connecting-IP is trusted only when the request came through the local
// nginx (a loopback connection), never from someone connecting directly.
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
app.use((req, _res, next) => {
  const cf = req.get('cf-connecting-ip');
  if (cf && net.isIP(cf) && LOOPBACK.has(req.socket.remoteAddress)) Object.defineProperty(req, 'ip', { value: cf, configurable: true });
  next();
});

// Plain-http visits through Cloudflare go to https (Cloudflare marks them with CF-Visitor). HSTS then keeps
// returning visitors on https without the round trip.
app.use((req, res, next) => {
  if (process.env.COOKIE_SECURE === '1' && /"scheme"\s*:\s*"http"/.test(req.get('cf-visitor') || '')) {
    const base = (process.env.SITE_URL || `https://${req.get('host')}`).replace(/\/+$/, '').replace(/^http:/, 'https:');
    return res.redirect(301, base + req.originalUrl);
  }
  next();
});

// Inline scripts (import map, theme-before-paint) are allowed by hash, for both pages
const pageHtml = ['public/index.html', 'public/admin/index.html'].map((p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8'); } catch { return ''; } }).join('\n');
app.use((req, _res, next) => { if (!process.env.SITE_URL && req.get('host')) lastBase = `${req.protocol}://${req.get('host')}`; next(); });
app.use(securityHeaders({ scriptHashes: [...new Set(inlineScriptHashes(pageHtml))], hsts: process.env.COOKIE_SECURE === '1' }));
app.use('/api', sameOrigin, express.json({ limit: '100kb' }));
app.use('/api', (_req, res, next) => (res.set('Cache-Control', 'no-store'), next()));

// ---------- helpers ----------
const fail = (res, code, message, extra = {}) => res.status(code).json({ error: message, ...extra });

// Booking references: PT-XXXXXX for tickets, PH-XXXXXX for venue hire
function makeRef(prefix = 'PT') {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let ref;
  do {
    ref = `${prefix}-` + Array.from(crypto.randomBytes(6), (b) => alphabet[b % alphabet.length]).join('');
  } while (db().bookings.some((b) => b.ref === ref) || db().hires.some((h) => h.ref === ref));
  return ref;
}

const findEvent = (id) => db().events.find((e) => e.id === id);
// What the public sees of an event (production)
function eventInfo(e) {
  if (!e) return null;
  return {
    id: e.id, title: e.title, company: e.company || '', category: e.category || 'Theatre', summary: e.summary || '',
    description: e.description || '', duration: e.duration || '', language: e.language || '', ageRating: e.ageRating || '',
    poster: e.poster ? `/media/${e.poster}` : null, image: e.image || '/img/punchi/stage-from-stalls.webp',
    featured: !!e.featured, sample: !!e.sample,
  };
}

function findShow(id) {
  return db().shows.find((s) => s.id === id);
}

function findVenue(id) {
  return db().venues.find((v) => v.id === id) || db().venues[0];
}

// Seated shows use their venue's seat plan; venues without a plan sell unreserved "places".
const isSeated = (show) => !!findVenue(show.venueId)?.layout;
const showLayout = (show) => (isSeated(show) ? getLayout(findVenue(show.venueId).layout) : null);
const showZones = (show) => (isSeated(show) ? showLayout(show).zones : [GENERAL_ZONE]);
const capacityOf = (show) => (isSeated(show) ? showLayout(show).total : Number(show.capacity) || 0);

// Price per zone for this show (null = not set yet, so that zone isn't on sale).
function showPrices(show) {
  const p = show.prices || {};
  return Object.fromEntries(showZones(show).map((z) => [z.id, typeof p[z.id] === 'number' ? p[z.id] : null]));
}

// Optional second ticket type on seated shows (e.g. the matinee's "General public" next to "Student"):
// its own price per zone, null where it isn't offered. No label = no second type.
function showAltPrices(show) {
  if (!show.altLabel || !isSeated(show)) return null;
  const p = show.altPrices || {};
  return Object.fromEntries(showZones(show).map((z) => [z.id, typeof p[z.id] === 'number' ? p[z.id] : null]));
}

function showInfo(show) {
  const venue = findVenue(show.venueId);
  const prices = showPrices(show);
  const alt = showAltPrices(show);
  const set = Object.values(prices).filter((v) => v != null);
  const range = [...set, ...Object.values(alt || {}).filter((v) => v != null)];
  const ev = findEvent(show.eventId);
  return {
    id: show.id, eventId: show.eventId || null, title: ev?.title || show.label || 'Event',
    // label: the performance's own name ("Matinee"); full: what tickets and summaries call it
    label: show.label || '', full: [ev?.title, show.label].filter(Boolean).join(' · ') || 'Event',
    poster: ev?.poster ? `/media/${ev.poster}` : null, image: ev?.image || null, category: ev?.category || '',
    startsAt: show.startsAt, endsAt: show.endsAt || null,
    venueId: venue.id, venue: venue.name, city: venue.city, layout: venue.layout || null, venueNote: venue.note || '',
    seated: isSeated(show), capacity: capacityOf(show),
    ticketLabel: show.ticketLabel || 'Ticket', note: show.note || '',
    zones: showZones(show).map((z) => ({ ...z, price: prices[z.id], altPrice: alt ? alt[z.id] : null })),
    altLabel: alt ? show.altLabel : null,
    prices,
    priceFrom: range.length ? Math.min(...range) : null,
    priceTo: range.length ? Math.max(...range) : null,
    onSale: set.length === Object.keys(prices).length && set.length > 0,
  };
}

// Places held by unseated bookings (workshops)
function placesTaken(showId, exceptRef) {
  return db().bookings
    .filter((b) => b.showId === showId && HOLDING.has(b.status) && b.ref !== exceptRef)
    .reduce((n, b) => n + (b.quantity || b.seats.length), 0);
}

function seatsLeft(show) {
  if (!isSeated(show)) return Math.max(0, capacityOf(show) - placesTaken(show.id));
  return Math.max(0, capacityOf(show) - takenSeats(show.id).size - show.blocked.length);
}

function takenSeats(showId, exceptRef) {
  const taken = new Map();
  for (const b of db().bookings) {
    if (b.showId !== showId || !HOLDING.has(b.status) || b.ref === exceptRef) continue;
    for (const s of b.seats) taken.set(s, b);
  }
  return taken;
}

// Can a released booking take its seats/places back? Returns a reason when it can't.
function reinstateProblem(b) {
  const show = findShow(b.showId);
  if (!show) return 'This show no longer exists.';
  if (!isSeated(show)) {
    const left = capacityOf(show) - placesTaken(show.id, b.ref);
    return b.quantity > left ? `Only ${Math.max(0, left)} place(s) left, not enough for this booking.` : null;
  }
  const taken = takenSeats(b.showId, b.ref);
  const clash = b.seats.filter((s) => taken.has(s) || show.blocked.includes(s));
  return clash.length ? `Seats ${clash.join(', ')} are now taken by another booking.` : null;
}

function setStatus(b, status, by, note) {
  b.status = status;
  b.history.push({ at: new Date().toISOString(), status, by, ...(note ? { note } : {}) });
  try { emailBooking(b, status, by, note); } catch (err) { console.error('[mail] booking email failed', err); }
}

// ---------- emails (see lib/mail.js: off until RESEND_API_KEY is set) ----------
const lkr = (n) => `LKR ${Math.round(Number(n) || 0).toLocaleString('en-US')}`;
const whenText = (iso) => (iso ? new Date(iso).toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Colombo' }) : '');
const dayText = (d) => new Date(`${d}T12:00:00+05:30`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Colombo' });
const contactOf = () => db().settings.contact || {};
const boxOfficeAddress = () => (process.env.MAIL_BOX_OFFICE || contactOf().email || '').trim();
const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || 'there';
function seatsText(b, info) {
  if (!b.seats?.length) return `${b.quantity} ${b.quantity === 1 ? 'place' : 'places'}`;
  const layout = getLayout(info?.layout);
  return b.seats.map((id) => layout.seatById.get(id)?.label || id).join(', ');
}
function emailBooking(b, status, by, note) {
  const show = findShow(b.showId);
  const info = show ? showInfo(show) : null;
  const contact = contactOf();
  const link = `${siteBase()}/#/track/${b.ref}?key=${b.accessKey}`;
  const facts = [['Booking', b.ref], ['Show', info?.full], ['When', whenText(info?.startsAt)], [b.seats?.length ? 'Seats' : 'Places', seatsText(b, info)], ['Amount', lkr(b.total)]];
  const base = { to: b.email, contact, replyTo: contact.email, facts };
  const hi = `Hello ${firstName(b.name)},`;
  if (status === 'confirmed') {
    mail(compose({ ...base, subject: `Your tickets: ${info?.full || 'Punchi Theatre'} (${b.ref})`, preheader: `${seatsText(b, info)} · ${whenText(info?.startsAt)}`,
      heading: 'You’re in', intro: [hi, 'Your booking is confirmed. Your e-tickets are ready: show the QR codes at the door, on your phone or printed.'],
      button: { label: 'Open your tickets', url: link }, after: ['Doors open 30 minutes before the show. Latecomers are seated at a suitable break.'] }));
  } else if (status === 'pending_review') {
    const paidOnline = by === 'payhere';
    mail(compose({ ...base, subject: `${paidOnline ? 'Payment' : 'Receipt'} received: ${b.ref}`, preheader: 'We’re checking it now.',
      heading: paidOnline ? 'We’re checking your payment' : 'We’ve got your receipt', intro: [hi, `Thank you. Our box office checks it and confirms your ${b.seats?.length ? 'seats' : 'places'}, usually within a few hours. Your tickets arrive in another email as soon as they are confirmed.`],
      button: { label: 'See your booking', url: link } }));
    mail(compose({ to: boxOfficeAddress(), contact, subject: `To check: ${paidOnline ? 'online payment' : 'transfer receipt'} for ${b.ref}`, preheader: `${b.name} · ${lkr(b.total)}`,
      heading: paidOnline ? 'An online payment needs a check' : 'A transfer receipt to check', intro: [paidOnline && note ? note : `${b.name} uploaded a bank-transfer receipt. Check it and confirm or reject the booking.`],
      facts: [...facts, ['Customer', `${b.name} · ${b.phone}`]], button: { label: 'Open the box office', url: `${siteBase()}/admin` } }));
  } else if (status === 'rejected') {
    mail(compose({ ...base, subject: `We couldn’t confirm your booking: ${b.ref}`, heading: 'We couldn’t confirm your payment',
      intro: [hi, b.reviewNote || note || 'We could not match your receipt to a payment.', 'Please call or WhatsApp the box office and we will sort it out with you.'] }));
  } else if (status === 'cancelled') {
    mail(compose({ ...base, subject: `Booking cancelled: ${b.ref}`, heading: 'Your booking is cancelled',
      intro: [hi, by === 'customer' ? 'As you asked, we have released these seats.' : 'The box office has cancelled this booking. If you didn’t expect this, please get in touch.'] }));
  }
}

const sessionName = (slot) => db().settings.hire?.sessions?.[slot]?.name || slot;
const hireDates = (h) => h.dates.map((d) => `${dayText(d.date)} (${sessionName(d.session)})`).join(', ');
const hireLink = (h) => `${siteBase()}/#/hire/status/${h.ref}?key=${h.accessKey}`;
const packageName = (h) => db().settings.hire?.packages?.find((p) => p.id === h.packageId)?.name || h.packageId;
function emailHire(h, kind, note) {
  const contact = contactOf();
  const facts = [['Reference', h.ref], ['Event', h.event.title], ['Dates', hireDates(h)], ['Package', packageName(h)]];
  const base = { to: h.contact.email, contact, replyTo: contact.email };
  const hi = `Hello ${firstName(h.contact.name)},`;
  const button = { label: 'See your booking', url: hireLink(h) };
  if (kind === 'enquiry') {
    mail(compose({ ...base, subject: `We’ve got your enquiry: ${h.ref}`, heading: 'Thank you for your enquiry', facts: [...facts, ['Estimate', lkr(h.estimate.total)]],
      intro: [hi, 'We check the dates and your technical needs, then send you a quote, usually within two working days. Nothing is booked or charged yet.'], button }));
    mail(compose({ to: boxOfficeAddress(), contact, subject: `New hire enquiry: ${h.event.title} (${h.ref})`, heading: 'A new venue-hire enquiry',
      facts: [...facts, ['Estimate', lkr(h.estimate.total)], ['Contact', [h.contact.name, h.contact.org, h.contact.phone, h.contact.email].filter(Boolean).join(' · ')]],
      intro: [h.event.description || 'No description given.'], button: { label: 'Open the box office', url: `${siteBase()}/admin` } }));
  } else if (kind === 'receipt') {
    mail(compose({ to: boxOfficeAddress(), contact, subject: `To check: hire payment for ${h.ref}`, heading: 'A hire payment to check',
      facts: [...facts, ['Contact', `${h.contact.name} · ${h.contact.phone}`]], intro: [`${h.contact.name} uploaded a bank-transfer receipt.`], button: { label: 'Open the box office', url: `${siteBase()}/admin` } }));
  } else if (kind === 'quoted') {
    mail(compose({ ...base, subject: `Your quote for ${h.event.title} (${h.ref})`, heading: 'Your quote is ready',
      facts: [...facts, ['Total', lkr(h.quote?.total)], ['Deposit to confirm', lkr(h.quote?.deposit)], ['Dates held until', h.pencilUntil ? whenText(h.pencilUntil) : '']],
      intro: [hi, 'We have pencilled in your dates. Pay the deposit before the date below to confirm them; after that they are released.'], button: { label: 'See the quote and pay', url: hireLink(h) },
      after: h.quote?.notes ? [h.quote.notes] : [] }));
  } else if (kind === 'confirmed') {
    mail(compose({ ...base, subject: `Your dates are confirmed: ${h.ref}`, heading: 'Your dates are confirmed',
      facts: [...facts, ['Balance', lkr(Math.max(0, hireTotal(h) - hirePaid(h)))], ['Balance due by', h.balanceDueBy ? dayText(h.balanceDueBy) : '']],
      intro: [hi, 'We’ve received your deposit, and the stage is yours on these dates.'], button }));
  } else if (kind === 'paid') {
    mail(compose({ ...base, subject: `Paid in full: ${h.ref}`, heading: 'Paid in full', facts,
      intro: [hi, 'Thank you: everything is paid. We look forward to having you on our stage.'], button }));
  } else if (kind === 'declined' || kind === 'cancelled' || kind === 'expired') {
    const why = kind === 'declined' ? 'We are sorry, but we can’t host this request.' : kind === 'expired' ? 'The deposit didn’t reach us in time, so the dates have been released.' : 'This booking has been cancelled.';
    mail(compose({ ...base, subject: `Venue hire ${kind}: ${h.ref}`, heading: kind === 'declined' ? 'We can’t host this one' : kind === 'expired' ? 'Your dates were released' : 'Your hire is cancelled',
      facts, intro: [hi, why, ...(note && kind === 'declined' ? [note] : []), 'If you’d like to talk about other dates, just reply to this email.'] }));
  }
}

function publicBooking(b) {
  const show = findShow(b.showId);
  return {
    ref: b.ref,
    status: b.status,
    showId: b.showId,
    show: show ? showInfo(show) : null,
    seats: b.seats,
    quantity: b.quantity,
    lines: b.lines,
    total: b.total,
    name: b.name,
    phone: b.phone,
    email: b.email,
    createdAt: b.createdAt,
    holdExpiresAt: b.holdExpiresAt,
    receiptUploaded: !!b.receipt,
    paidOnline: b.payment?.method === 'payhere',
    reviewNote: b.status === 'rejected' ? b.reviewNote || '' : '',
    // one ticket per seat once paid (the QR images come from /tickets/<key>.svg)
    tickets: b.status === 'confirmed' ? bookingTickets(b).map((t) => ({ ...t, checkedIn: b.checkins?.[t.key]?.at || null })) : [],
  };
}

function ticketCode(b) {
  const sig = crypto.createHmac('sha256', db().secret).update(b.ref).digest('hex').slice(0, 10).toUpperCase();
  return `${b.ref}.${sig}`;
}

// ---------- per-seat tickets ----------
// Every seat (or place, for unseated events) is its own ticket with its own QR code:
// "<ref>.<seat>.<signature>", e.g. AD-NW6AAT.J1.3F9A0C21B7. The signature (HMAC with the server secret)
// makes codes impossible to guess or alter; check-ins are kept per seat on the booking (b.checkins).
const ticketSig = (ref, key) => crypto.createHmac('sha256', db().secret).update(`${ref}|${key}`).digest('hex').slice(0, 10).toUpperCase();
const seatTicketCode = (b, key) => `${b.ref}.${key}.${ticketSig(b.ref, key)}`;

function bookingTickets(b) {
  const show = findShow(b.showId);
  if (!show) return [];
  if (!isSeated(show)) {
    return Array.from({ length: b.quantity || 0 }, (_, i) => ({ key: `P${i + 1}`, label: `Place ${i + 1}`, short: `P${i + 1}`, zone: '', type: show.ticketLabel || 'Place' }));
  }
  const { seatById, zones } = showLayout(show);
  const zoneName = Object.fromEntries(zones.map((z) => [z.id, z.name]));
  // Which seats are the second ticket type (the matinee's "General public"): stored on new bookings; older ones
  // follow the rule the booking used, the first N seats (in seat order) in the zones that had that type
  let altSeats = b.altSeats;
  if (!altSeats) {
    const altLines = (b.lines || []).filter((l) => l.type === 'alt');
    const altZones = new Set(altLines.map((l) => l.zone));
    altSeats = b.seats.filter((id) => altZones.has(seatById.get(id)?.zone)).slice(0, altLines.reduce((n, l) => n + l.qty, 0));
  }
  const alt = new Set(altSeats);
  return b.seats.map((id) => {
    const seat = seatById.get(id) || {};
    return {
      key: id,
      label: `${seat.section ? seat.section + ' · ' : ''}Row ${seat.row} · Seat ${seat.num}`,
      short: seat.label || id,
      zone: zoneName[seat.zone] || '',
      type: alt.has(id) ? show.altLabel : show.ticketLabel || 'Ticket',
    };
  });
}

const normPhone = (p) => String(p || '').replace(/[^\d]/g, '').slice(-9);

function expireHolds() {
  const now = Date.now();
  let changed = false;
  for (const b of db().bookings) {
    if (b.status === 'awaiting_payment' && b.holdExpiresAt && Date.parse(b.holdExpiresAt) < now) {
      setStatus(b, 'expired', 'system');
      changed = true;
    }
  }
  if (changed) save();
}
setInterval(expireHolds, 20e3).unref();

// A booking can be opened by its signed-in owner, or with its private access key (guest links, receipts).
function customerAuth(req, res) {
  const b = db().bookings.find((x) => x.ref === String(req.params.ref).toUpperCase());
  const key = req.get('x-access-key') || req.query.key;
  const user = currentUser(req);
  const ok = b && ((user && b.userId === user.id) || (key && safeEqual(key, b.accessKey)));
  if (!ok) {
    fail(res, 404, 'Booking not found');
    return null;
  }
  return b;
}

// ---------- uploads ----------
const MAX_UPLOAD_MB = 8; // also sent to the page, which checks it before uploading
const EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/heic': '.heic', 'application/pdf': '.pdf' };
const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (_req, _file, cb) => cb(null, crypto.randomBytes(16).toString('hex') + '.upload'),
  }),
  limits: { fileSize: MAX_UPLOAD_MB * 1024 * 1024, files: 1, fields: 5, parts: 6 },
  fileFilter: (_req, file, cb) => cb(null, !!EXT[file.mimetype]),
});

// ---------- public API ----------
app.get('/api/config', (_req, res) => {
  expireHolds();
  const { settings, shows, events } = db();
  const now = Date.now();
  const visible = shows
    .filter((s) => s.active && findEvent(s.eventId)?.active !== false && Date.parse(s.endsAt || s.startsAt) > now - 3 * 3600e3)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
    .map((s) => ({ ...showInfo(s), seatsLeft: seatsLeft(s) }));
  const withShows = new Set(visible.map((s) => s.eventId));
  res.json({
    settings, shows: visible, maxSeats: MAX_SEATS_PER_BOOKING, maxUploadMb: MAX_UPLOAD_MB,
    events: events.filter((e) => e.active !== false && withShows.has(e.id)).map(eventInfo),
    payments: { bank: true, payhere: payhereEnabled(), payhereMode: payhereMode() },
    auth: { requireLogin: settings.requireLogin, googleClientId: GOOGLE_CLIENT_ID || null },
  });
});

app.get('/api/shows/:id/seats', (req, res) => {
  expireHolds();
  const show = findShow(req.params.id);
  if (!show || !show.active) return fail(res, 404, 'Show not found');
  if (!isSeated(show)) return res.json({ unavailable: [], placesLeft: seatsLeft(show) });
  res.json({ unavailable: [...takenSeats(show.id).keys(), ...show.blocked] });
});

// ---------- customer accounts ----------
const authLimit = rateLimit('auth', { max: 20, windowMs: 15 * 60e3, message: 'Too many sign-in attempts. Please wait 15 minutes.' });

app.get('/api/auth/me', (req, res) => res.json({ user: publicUser(currentUser(req)) }));

app.post('/api/auth/register', authLimit, (req, res) => {
  const { name, email, phone, password } = req.body || {};
  const err = validateName(name) || validateEmailRequired(email) || validatePhone(phone) || validatePassword(password);
  if (err) return fail(res, 400, err);
  if (findUserByEmail(email)) return fail(res, 409, 'An account with this email already exists. Please sign in.');
  const user = createUser({ name: String(name).trim().replace(/\s+/g, ' '), email, phone: formatPhone(phone), password });
  startSession(req, res, user);
  res.status(201).json({ user: publicUser(user) });
});

app.post('/api/auth/login', authLimit, (req, res) => {
  const { email, password } = req.body || {};
  // a second limit per account slows down guessing one person's password from many IPs
  if (!hit(`login:${normEmail(email)}`, { max: 8, windowMs: 15 * 60e3 }).ok) return fail(res, 429, 'Too many attempts for this account. Please wait 15 minutes.');
  const user = findUserByEmail(email);
  const ok = verifyPassword(String(password || ''), user?.passHash);
  if (!user || !ok) {
    if (user && !user.passHash && user.googleSub) return fail(res, 401, 'This account uses Google sign-in. Use “Continue with Google”.');
    return fail(res, 401, 'Email or password is incorrect.');
  }
  startSession(req, res, user);
  res.json({ user: publicUser(user) });
});

app.post('/api/auth/google', authLimit, async (req, res) => {
  try {
    const g = await verifyGoogle(req.body?.credential);
    let user = db().users.find((u) => u.googleSub === g.sub) || findUserByEmail(g.email);
    if (user) user.googleSub ??= g.sub; // Google has verified the email, so linking is safe
    else user = createUser({ name: g.name, email: g.email, googleSub: g.sub });
    startSession(req, res, user);
    res.json({ user: publicUser(user) });
  } catch (ex) {
    fail(res, ex.status || 401, ex.status ? ex.message : 'Google sign-in failed. Please try again.');
  }
});

app.post('/api/auth/logout', (req, res) => {
  endSession(req, res);
  res.json({ ok: true });
});

app.patch('/api/auth/me', authLimit, (req, res) => {
  const user = currentUser(req);
  if (!user) return fail(res, 401, 'Please sign in.');
  const { name, phone, currentPassword, newPassword } = req.body || {};
  if (name !== undefined) {
    const e = validateName(name);
    if (e) return fail(res, 400, e);
    user.name = String(name).trim().replace(/\s+/g, ' ');
  }
  if (phone !== undefined) {
    const e = validatePhone(phone);
    if (e) return fail(res, 400, e);
    user.phone = formatPhone(phone);
  }
  if (newPassword !== undefined) {
    if (user.passHash && !verifyPassword(String(currentPassword || ''), user.passHash)) return fail(res, 401, 'Your current password is incorrect.');
    const e = validatePassword(newPassword);
    if (e) return fail(res, 400, e);
    user.passHash = hashPassword(newPassword);
    endAllSessions(user.id); // sign out everywhere else, then keep this device signed in
    startSession(req, res, user);
  }
  save();
  res.json({ user: publicUser(user) });
});

app.get('/api/me/bookings', (req, res) => {
  expireHolds();
  const user = currentUser(req);
  if (!user) return fail(res, 401, 'Please sign in.');
  const list = db().bookings.filter((b) => b.userId === user.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json(list.map((b) => ({ ...publicBooking(b), accessKey: b.accessKey })));
});

// ---------- bookings ----------
app.post('/api/bookings', rateLimit('book', { max: 15, windowMs: 10 * 60e3 }), (req, res) => {
  expireHolds();
  const user = currentUser(req);
  if (db().settings.requireLogin && !user) return fail(res, 401, 'Please sign in to reserve seats.', { needLogin: true });
  const { showId, seats = [], quantity, altCount = 0, name, phone, email = '', note = '', replaceRef, replaceKey } = req.body || {};
  const show = findShow(showId);
  if (!show || !show.active) return fail(res, 400, 'Please choose a show.');
  if (!showInfo(show).onSale) return fail(res, 400, 'Tickets for this event aren’t on sale yet.');
  const prices = showPrices(show);
  const seated = isSeated(show);
  let unique = [];
  let qty;
  if (seated) {
    if (!Array.isArray(seats) || seats.length < 1) return fail(res, 400, 'Please choose at least one seat.');
    if (seats.length > MAX_SEATS_PER_BOOKING) return fail(res, 400, `You can book up to ${MAX_SEATS_PER_BOOKING} seats at once.`);
    const { seatById } = showLayout(show);
    unique = [...new Set(seats.map(String))];
    if (unique.length !== seats.length || unique.some((s) => !seatById.has(s))) return fail(res, 400, 'Invalid seat selection.');
    unique.sort((a, b) => seatById.get(a).gz - seatById.get(b).gz || seatById.get(a).gx - seatById.get(b).gx);
    qty = unique.length;
  } else {
    qty = Math.trunc(Number(quantity));
    if (!(qty >= 1 && qty <= Math.min(MAX_SEATS_PER_BOOKING, 4))) return fail(res, 400, 'Please choose between 1 and 4 places.');
  }
  // price lines per zone (and ticket type), e.g. 2 × Front rows @ 3,500 or 1 × Downstairs · General public @ 2,000
  const lines = [];
  let altSeatSet = new Set();
  if (seated) {
    const { seatById, zones } = showLayout(show);
    const alt = showAltPrices(show);
    // the second ticket type goes to the first `altCount` seats that offer it (in seat order)
    const eligible = alt ? unique.filter((id) => alt[seatById.get(id).zone] != null) : [];
    const nAlt = Math.trunc(Number(altCount) || 0);
    if (nAlt < 0 || nAlt > eligible.length) {
      return fail(res, 400, alt ? `${show.altLabel} tickets: choose up to ${eligible.length} of your seats.` : 'This show has one ticket type.');
    }
    const altSeats = new Set(eligible.slice(0, nAlt));
    altSeatSet = altSeats;
    const label = (z, type) => (alt ? `${z.name} · ${type}` : z.name);
    for (const z of zones) {
      const inZone = unique.filter((id) => seatById.get(id).zone === z.id);
      const nA = inZone.filter((id) => altSeats.has(id)).length;
      if (inZone.length - nA) lines.push({ zone: z.id, name: label(z, show.ticketLabel || 'Standard'), qty: inZone.length - nA, price: prices[z.id] });
      if (nA) lines.push({ zone: z.id, type: 'alt', name: label(z, show.altLabel), qty: nA, price: alt[z.id] });
    }
  } else {
    lines.push({ zone: 'general', name: show.ticketLabel || 'Place', qty, price: prices.general });
  }
  const fieldError = validateName(name) || validatePhone(phone) || validateEmail(email) || validateNote(note);
  if (fieldError) return fail(res, 400, fieldError);
  const cleanName = String(name).trim().replace(/\s+/g, ' ');
  const cleanEmail = String(email || '').trim() || user?.email || '';

  // Changing seats/details on an unpaid hold replaces it.
  let previous = null;
  if (replaceRef) {
    previous = db().bookings.find((b) => b.ref === replaceRef && b.status === 'awaiting_payment'
      && ((user && b.userId === user.id) || safeEqual(replaceKey, b.accessKey)));
  }

  // Cap open unpaid holds per account / per connection, so nobody can sit on the whole house
  const open = db().bookings.filter((b) => b.status === 'awaiting_payment' && b !== previous
    // signed-in customers are counted by their account; only guests by their address (an address can be shared)
    && (user ? b.userId === user.id : b.ip === req.ip));
  if (open.length >= MAX_OPEN_HOLDS) {
    return fail(res, 429, 'You already have unpaid seat holds. Pay for or release them first (see “My bookings”).');
  }

  if (seated) {
    const taken = takenSeats(show.id, previous?.ref);
    const clash = unique.filter((s) => taken.has(s) || show.blocked.includes(s));
    if (clash.length) return fail(res, 409, 'Some seats were just taken by someone else.', { seats: clash });
  } else {
    const left = capacityOf(show) - placesTaken(show.id, previous?.ref);
    if (qty > left) return fail(res, 409, left > 0 ? `Only ${left} place${left === 1 ? '' : 's'} left.` : 'Sorry, this event is full.', { placesLeft: Math.max(0, left) });
  }

  if (previous) setStatus(previous, 'cancelled', 'customer', 'Replaced by a new hold');

  const { holdMinutes } = db().settings;
  const now = new Date();
  const b = {
    ref: makeRef('PT'),
    accessKey: crypto.randomBytes(16).toString('hex'),
    userId: user?.id || null,
    ip: req.ip,
    showId: show.id,
    seats: unique,
    ...(seated && showAltPrices(show) ? { altSeats: unique.filter((id) => altSeatSet.has(id)) } : {}),
    quantity: qty,
    lines,
    total: lines.reduce((n, l) => n + l.qty * l.price, 0),
    name: cleanName,
    phone: formatPhone(phone),
    email: cleanEmail,
    note: String(note || '').trim().slice(0, 300),
    status: 'awaiting_payment',
    createdAt: now.toISOString(),
    holdExpiresAt: new Date(now.getTime() + holdMinutes * 60e3).toISOString(),
    receipt: null,
    history: [{ at: now.toISOString(), status: 'awaiting_payment', by: 'customer' }],
  };
  db().bookings.push(b);
  save();
  res.status(201).json({ ...publicBooking(b), accessKey: b.accessKey });
});

app.get('/api/bookings/:ref', (req, res) => {
  expireHolds();
  const b = customerAuth(req, res);
  if (b) res.json(publicBooking(b));
});

app.post('/api/track', rateLimit('track', { max: 12, windowMs: 10 * 60e3 }), (req, res) => {
  expireHolds();
  const ref = String(req.body?.ref || '').trim().toUpperCase();
  const phone = normPhone(req.body?.phone);
  const b = db().bookings.find((x) => x.ref === ref);
  if (!b || phone.length < 9 || normPhone(b.phone) !== phone) return fail(res, 404, 'No booking matches that reference and phone number.');
  res.json({ ...publicBooking(b), accessKey: b.accessKey });
});

app.post('/api/bookings/:ref/receipt', rateLimit('upload', { max: 10, windowMs: 10 * 60e3 }), (req, res) => {
  upload.single('receipt')(req, res, (err) => {
    const drop = () => req.file && fs.unlink(req.file.path, () => {});
    if (err) {
      drop();
      return fail(res, 400, err.code === 'LIMIT_FILE_SIZE' ? `That file is over ${MAX_UPLOAD_MB} MB.` : 'Upload failed.');
    }
    const b = customerAuth(req, res);
    if (!b) return drop();
    if (!req.file) return fail(res, 400, 'Please attach a JPG, PNG, WEBP, HEIC or PDF receipt.');
    // check the actual bytes — a renamed .exe or .html labelled "image/png" is refused
    const real = sniffFile(req.file.path);
    if (!real) {
      drop();
      return fail(res, 400, 'That file doesn’t look like a photo or PDF. Please upload the receipt image or PDF.');
    }
    if (!['awaiting_payment', 'pending_review', 'rejected'].includes(b.status)) {
      drop();
      return fail(res, 409, b.status === 'expired' ? 'This hold expired. Please book again.' : 'This booking can no longer take a receipt.');
    }
    if (b.status === 'rejected' && reinstateProblem(b)) {
      // Re-submitting after rejection only works if the seats/places are still free.
      drop();
      return fail(res, 409, 'Your seats were released and have since been booked. Please make a new booking.');
    }
    const finalName = req.file.filename.replace(/\.upload$/, EXT[real]);
    fs.renameSync(req.file.path, path.join(UPLOAD_DIR, finalName));
    if (b.receipt?.file) fs.unlink(path.join(UPLOAD_DIR, path.basename(b.receipt.file)), () => {});
    b.receipt = {
      file: finalName,
      originalName: String(req.file.originalname).replace(/[^\w.\- ()]/g, '_').slice(0, 120),
      mime: real,
      size: req.file.size,
      uploadedAt: new Date().toISOString(),
    };
    b.holdExpiresAt = null;
    setStatus(b, 'pending_review', 'customer');
    save();
    res.json(publicBooking(b));
  });
});

app.post('/api/bookings/:ref/cancel', (req, res) => {
  const b = customerAuth(req, res);
  if (!b) return;
  if (b.status !== 'awaiting_payment') return fail(res, 409, 'Only unpaid holds can be released.');
  setStatus(b, 'cancelled', 'customer');
  save();
  res.json(publicBooking(b));
});

app.get('/api/bookings/:ref/ticket.svg', async (req, res) => {
  const b = customerAuth(req, res);
  if (!b) return;
  if (b.status !== 'confirmed') return fail(res, 409, 'Ticket not issued yet.');
  const svg = await QRCode.toString(ticketCode(b), { type: 'svg', margin: 1, color: { dark: '#0b0a1a', light: '#ffffff' } });
  res.type('image/svg+xml').set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'").send(svg);
});

// One QR per seat: the image for a single ticket of a paid booking
app.get('/api/bookings/:ref/tickets/:key.svg', async (req, res) => {
  const b = customerAuth(req, res);
  if (!b) return;
  if (b.status !== 'confirmed') return fail(res, 409, 'Ticket not issued yet.');
  const t = bookingTickets(b).find((x) => x.key === req.params.key);
  if (!t) return fail(res, 404, 'No such ticket.');
  const svg = await QRCode.toString(seatTicketCode(b, t.key), { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#111111', light: '#ffffff' } });
  res.type('image/svg+xml').set({ 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'", 'Cache-Control': 'private, max-age=86400' }).send(svg);
});

// ---------- calendar: what's on which day, and which sessions can still be hired ----------
// Each day has two sessions (morning, evening). A session is 'booked' (a performance, a confirmed hire),
// 'pencil' (a hire enquiry or quote waiting for its deposit), 'closed' (blocked in Admin) or free.
const HIRE_PENCIL = new Set(['enquiry', 'quoted']);
const HIRE_BOOKED = new Set(['confirmed', 'paid']);
const colomboDay = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Colombo' });
const colomboHour = (iso) => Number(new Date(iso).toLocaleString('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Asia/Colombo' }));
const addDays = (day, n) => { const d = new Date(day + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const todayColombo = () => colomboDay(new Date().toISOString());

// Every claim on the hall between two days (inclusive), as { date, slot, kind, state, ... }
function occupancy(from, to, { exceptRef } = {}) {
  const out = [];
  const inRange = (d) => d >= from && d <= to;
  for (const s of db().shows) {
    if (s.active === false || !s.startsAt) continue;
    const ev = findEvent(s.eventId);
    if (ev && ev.active === false) continue;
    const first = colomboDay(s.startsAt), last = s.endsAt ? colomboDay(s.endsAt) : first;
    for (let d = first; d <= last; d = addDays(d, 1)) {
      if (!inRange(d)) continue;
      const slots = first !== last ? SLOTS : [colomboHour(s.startsAt) < 13 ? 'morning' : 'evening'];
      for (const slot of slots) out.push({ date: d, slot, kind: 'show', state: 'booked', label: showInfo(s).full, showId: s.id, eventId: s.eventId, startsAt: s.startsAt });
    }
  }
  for (const h of db().hires) {
    if (h.ref === exceptRef || !(HIRE_PENCIL.has(h.status) || HIRE_BOOKED.has(h.status))) continue;
    for (const d of h.dates) {
      if (!inRange(d.date)) continue;
      for (const slot of slotsOf(d.session)) out.push({ date: d.date, slot, kind: 'hire', state: HIRE_BOOKED.has(h.status) ? 'booked' : 'pencil', label: h.event.title, ref: h.ref, status: h.status, org: h.contact.org || h.contact.name });
    }
  }
  for (const c of db().closures) {
    if (!inRange(c.date)) continue;
    for (const slot of c.slots) out.push({ date: c.date, slot, kind: 'closure', state: 'closed', label: c.reason || 'Not available', id: c.id });
  }
  return out;
}

// Day → { morning, evening } with the strongest claim per session (booked > closed > pencil)
const RANK = { booked: 3, closed: 2, pencil: 1 };
function dayMap(claims, publicView) {
  const days = {};
  for (const c of claims) {
    const d = (days[c.date] ??= { morning: null, evening: null, items: [] });
    if (!d[c.slot] || RANK[c.state] > RANK[d[c.slot]]) d[c.slot] = c.state;
    if (publicView) {
      // the public sees performance titles; private hires and closures stay anonymous
      if (c.kind === 'show' && !d.items.some((x) => x.showId === c.showId)) d.items.push({ kind: 'show', label: c.label, showId: c.showId, eventId: c.eventId, startsAt: c.startsAt });
    } else {
      d.items.push(c);
    }
  }
  return days;
}

function monthRange(q) {
  const from = /^\d{4}-\d{2}$/.test(String(q.from)) ? `${q.from}-01` : todayColombo().slice(0, 8) + '01';
  const months = Math.min(12, Math.max(1, Math.trunc(Number(q.months)) || 3));
  const end = new Date(from + 'T12:00:00Z');
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + months);
  end.setUTCDate(0);
  return { from, to: end.toISOString().slice(0, 10) };
}

app.get('/api/calendar', (req, res) => {
  expireHolds();
  const { from, to } = monthRange(req.query);
  res.json({ from, to, today: todayColombo(), days: dayMap(occupancy(from, to), true) });
});

// Sessions in a request that are already taken (booked, pencilled or closed)
function hireClashes(dates, exceptRef) {
  if (!dates.length) return [];
  const claims = occupancy(dates[0].date, dates[dates.length - 1].date, { exceptRef });
  const out = [];
  for (const d of dates) {
    for (const slot of slotsOf(d.session)) {
      const c = claims.find((x) => x.date === d.date && x.slot === slot);
      if (c) out.push({ date: d.date, slot, state: c.state });
    }
  }
  return out;
}

// ---------- venue hire ----------
// enquiry (dates pencilled) → quoted (deposit due by pencilUntil) → confirmed (deposit paid) → paid (balance paid)
// side exits: declined (by the theatre), cancelled, expired (deposit not paid in time)
const HIRE_STATUSES = ['enquiry', 'quoted', 'confirmed', 'paid', 'declined', 'cancelled', 'expired'];
const hirePaid = (h) => h.payments.filter((p) => p.status === 'paid').reduce((n, p) => n + p.amount, 0);
const hireTotal = (h) => (h.quote ? h.quote.total : h.estimate.total);
const hireDeposit = (h) => (h.quote ? h.quote.deposit : h.estimate.deposit);
// What's owed next: the deposit while quoted, the balance once confirmed
function hireDue(h) {
  const paid = hirePaid(h);
  const pending = h.payments.some((p) => p.status === 'pending_review');
  if (h.status === 'quoted') return { part: 'deposit', amount: Math.max(0, hireDeposit(h) - paid), pending, dueBy: h.pencilUntil || null };
  if (h.status === 'confirmed') return { part: 'balance', amount: Math.max(0, hireTotal(h) - paid), pending, dueBy: h.balanceDueBy || null };
  return null;
}
function setHireStatus(h, status, by, note) {
  h.status = status;
  h.history.push({ at: new Date().toISOString(), status, by, ...(note ? { note } : {}) });
  try { emailHire(h, status, note); } catch (err) { console.error('[mail] hire email failed', err); }
}
function publicHire(h) {
  return {
    ref: h.ref, status: h.status, createdAt: h.createdAt, contact: h.contact, event: h.event, dates: h.dates,
    packageId: h.packageId, addons: h.addons, techNotes: h.techNotes, estimate: h.estimate,
    quote: h.quote ? { lines: h.quote.lines, total: h.quote.total, deposit: h.quote.deposit, notes: h.quote.notes, issuedAt: h.quote.issuedAt } : null,
    pencilUntil: h.pencilUntil || null, balanceDueBy: h.balanceDueBy || null,
    paid: hirePaid(h), total: hireTotal(h), due: hireDue(h),
    payments: h.payments.map((p) => ({ id: p.id, part: p.part, amount: p.amount, method: p.method, status: p.status, at: p.at, note: p.note || '' })),
    history: h.history.map((x) => ({ at: x.at, status: x.status, note: x.by === 'customer' || x.by === 'system' ? x.note || '' : '' })),
  };
}
// Move a hire on after a payment is accepted
function settleHire(h, by) {
  const paid = hirePaid(h);
  if (h.status === 'quoted' && paid >= hireDeposit(h)) {
    setHireStatus(h, 'confirmed', by);
    const first = h.dates[0]?.date;
    if (first) h.balanceDueBy = addDays(first, -(db().settings.hire.balanceDaysBefore || 7));
  }
  if (h.status === 'confirmed' && paid >= hireTotal(h)) setHireStatus(h, 'paid', by);
}

function expireHires() {
  const now = Date.now();
  let changed = false;
  for (const h of db().hires) {
    if (h.status === 'quoted' && h.pencilUntil && Date.parse(h.pencilUntil) < now && !h.payments.some((p) => ['pending_review', 'paid'].includes(p.status))) {
      setHireStatus(h, 'expired', 'system', 'Deposit not received in time; the dates were released');
      changed = true;
    }
  }
  if (changed) save();
}
setInterval(expireHires, 60e3).unref();

const str = (v, max = 300) => String(v ?? '').trim().slice(0, max);
// Shared by the public enquiry form and Admin → Venue hire → New
function buildHire(body, { user, by, skipChecks = false }) {
  const hire = db().settings.hire;
  const c = body.contact || {};
  const ev = body.event || {};
  const err = validateName(c.name) || validatePhone(c.phone) || validateEmailRequired(c.email)
    || (!str(ev.title) ? 'Please give your event a working title.' : '');
  if (err) return { error: err };
  const est = estimate(hire, body);
  if (!est.packageId) return { error: 'Please choose a package.' };
  if (!est.dates.length) return { error: 'Please pick at least one date.' };
  const today = todayColombo();
  if (!skipChecks && est.dates.some((d) => d.date <= today)) return { error: 'Dates must be from tomorrow onwards.' };
  const clash = hireClashes(est.dates);
  if (clash.length) return { error: 'Some of those sessions were just taken. Please pick again.', clash, status: 409 };
  const now = new Date().toISOString();
  return {
    hire: {
      ref: makeRef('PH'), accessKey: crypto.randomBytes(16).toString('hex'), userId: user?.id || null, createdAt: now,
      status: 'enquiry',
      contact: { name: str(c.name, 80).replace(/\s+/g, ' '), org: str(c.org, 100), email: str(c.email, 120), phone: formatPhone(c.phone) },
      event: {
        title: str(ev.title, 100), type: str(ev.type, 40) || 'Performance', description: str(ev.description, 1200),
        audience: Math.max(0, Math.min(202, Math.trunc(Number(ev.audience)) || 0)), sellOnSite: !!ev.sellOnSite,
      },
      dates: est.dates, packageId: est.packageId, addons: est.addons, techNotes: str(body.techNotes, 1500),
      estimate: { lines: est.lines, total: est.total, deposit: est.deposit, notes: est.notes },
      quote: null, pencilUntil: null, balanceDueBy: null, payments: [], adminNotes: '',
      history: [{ at: now, status: 'enquiry', by }],
    },
  };
}

// A hire can be opened by its signed-in owner or with its private access key
function hireAuth(req, res) {
  const h = db().hires.find((x) => x.ref === String(req.params.ref).toUpperCase());
  const key = req.get('x-access-key') || req.query.key;
  const user = currentUser(req);
  if (!h || !((user && h.userId === user.id) || (key && safeEqual(key, h.accessKey)))) {
    fail(res, 404, 'Hire request not found');
    return null;
  }
  return h;
}

app.post('/api/hire', rateLimit('hire', { max: 6, windowMs: 30 * 60e3, message: 'Too many requests. Please try again in a while, or call us.' }), (req, res) => {
  expireHires();
  const user = currentUser(req);
  const open = db().hires.filter((h) => h.status === 'enquiry' && (user ? h.userId === user.id : h.ip === req.ip));
  if (open.length >= 3) return fail(res, 429, 'You already have three enquiries waiting for a reply. We will be in touch soon.');
  const r = buildHire(req.body || {}, { user, by: 'customer' });
  if (r.error) return fail(res, r.status || 400, r.error, r.clash ? { clash: r.clash } : {});
  r.hire.ip = req.ip;
  db().hires.push(r.hire);
  save();
  emailHire(r.hire, 'enquiry');
  res.status(201).json({ ...publicHire(r.hire), accessKey: r.hire.accessKey });
});

app.post('/api/hire/track', rateLimit('track', { max: 12, windowMs: 10 * 60e3 }), (req, res) => {
  expireHires();
  const ref = String(req.body?.ref || '').trim().toUpperCase();
  const h = db().hires.find((x) => x.ref === ref);
  if (!h || normPhone(req.body?.phone).length < 9 || normPhone(h.contact.phone) !== normPhone(req.body?.phone)) return fail(res, 404, 'No hire request matches that reference and phone number.');
  res.json({ ...publicHire(h), accessKey: h.accessKey });
});

app.get('/api/hire/:ref', (req, res) => {
  expireHires();
  const h = hireAuth(req, res);
  if (h) res.json(publicHire(h));
});

app.get('/api/me/hires', (req, res) => {
  expireHires();
  const user = currentUser(req);
  if (!user) return fail(res, 401, 'Please sign in.');
  res.json(db().hires.filter((h) => h.userId === user.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((h) => ({ ...publicHire(h), accessKey: h.accessKey })));
});

app.post('/api/hire/:ref/cancel', (req, res) => {
  const h = hireAuth(req, res);
  if (!h) return;
  if (!['enquiry', 'quoted'].includes(h.status) || h.payments.some((p) => p.status !== 'rejected')) return fail(res, 409, 'This booking has a payment on it. Please contact us to cancel.');
  setHireStatus(h, 'cancelled', 'customer');
  save();
  res.json(publicHire(h));
});

// Bank-transfer receipt for the deposit (while quoted) or the balance (once confirmed)
app.post('/api/hire/:ref/receipt', rateLimit('upload', { max: 10, windowMs: 10 * 60e3 }), (req, res) => {
  upload.single('receipt')(req, res, (err) => {
    const drop = () => req.file && fs.unlink(req.file.path, () => {});
    if (err) { drop(); return fail(res, 400, err.code === 'LIMIT_FILE_SIZE' ? `That file is over ${MAX_UPLOAD_MB} MB.` : 'Upload failed.'); }
    const h = hireAuth(req, res);
    if (!h) return drop();
    if (!req.file) return fail(res, 400, 'Please attach a JPG, PNG, WEBP, HEIC or PDF receipt.');
    const real = sniffFile(req.file.path);
    if (!real) { drop(); return fail(res, 400, 'That file doesn’t look like a photo or PDF.'); }
    const due = hireDue(h);
    if (!due || due.amount <= 0) { drop(); return fail(res, 409, 'Nothing is due on this booking right now.'); }
    if (due.pending) { drop(); return fail(res, 409, 'We are still checking your last receipt.'); }
    const finalName = req.file.filename.replace(/\.upload$/, EXT[real]);
    fs.renameSync(req.file.path, path.join(UPLOAD_DIR, finalName));
    h.payments.push({
      id: 'pay_' + crypto.randomBytes(6).toString('hex'), part: due.part, amount: due.amount, method: 'bank', status: 'pending_review', at: new Date().toISOString(),
      receipt: { file: finalName, originalName: String(req.file.originalname).replace(/[^\w.\- ()]/g, '_').slice(0, 120), mime: real, size: req.file.size },
    });
    h.history.push({ at: new Date().toISOString(), status: h.status, by: 'customer', note: `${due.part === 'deposit' ? 'Deposit' : 'Balance'} receipt uploaded` });
    save();
    emailHire(h, 'receipt');
    res.json(publicHire(h));
  });
});

// ---------- PayHere card payments (only when PAYHERE_* is set) ----------
const baseUrl = (req) => (process.env.SITE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
app.post('/api/pay/payhere/start', rateLimit('pay', { max: 20, windowMs: 10 * 60e3 }), (req, res) => {
  if (!payhereEnabled()) return fail(res, 400, 'Card payments are not available yet. Please pay by bank transfer.');
  expireHolds();
  expireHires();
  const { kind, ref } = req.body || {};
  const key = req.get('x-access-key') || req.body?.key;
  const user = currentUser(req);
  const owns = (x) => x && ((user && x.userId === user.id) || (key && safeEqual(key, x.accessKey)));
  const base = baseUrl(req);
  const R = encodeURIComponent(String(ref || ''));
  const common = { notifyUrl: `${base}/api/pay/payhere/notify` };
  if (kind === 'ticket') {
    const b = db().bookings.find((x) => x.ref === String(ref).toUpperCase());
    if (!owns(b)) return fail(res, 404, 'Booking not found');
    if (!['awaiting_payment', 'rejected'].includes(b.status)) return fail(res, 409, 'This booking can no longer be paid online.');
    // keep the seats while the customer is on PayHere's page
    if (b.holdExpiresAt) b.holdExpiresAt = new Date(Math.max(Date.parse(b.holdExpiresAt), Date.now() + 20 * 60e3)).toISOString();
    b.payAttempts = (b.payAttempts || 0) + 1;
    save();
    const show = findShow(b.showId);
    return res.json({ action: checkoutUrl(), fields: checkoutFields({ ...common, returnUrl: `${base}/#/track/${R}`, cancelUrl: `${base}/#/payment`, orderId: `T_${b.ref}_${b.payAttempts}`, amount: b.total, items: `Tickets ${b.ref} · ${show ? showInfo(show).full : ''}`, name: b.name, email: b.email, phone: b.phone }) });
  }
  if (kind === 'hire') {
    const h = db().hires.find((x) => x.ref === String(ref).toUpperCase());
    if (!owns(h)) return fail(res, 404, 'Hire request not found');
    const due = hireDue(h);
    if (!due || due.amount <= 0 || due.pending) return fail(res, 409, 'Nothing is due on this booking right now.');
    h.payAttempts = (h.payAttempts || 0) + 1;
    save();
    return res.json({ action: checkoutUrl(), fields: checkoutFields({ ...common, returnUrl: `${base}/#/hire/status/${R}`, cancelUrl: `${base}/#/hire/status/${R}`, orderId: `H_${h.ref}_${due.part}_${h.payAttempts}`, amount: due.amount, items: `Venue hire ${h.ref} · ${due.part}`, name: h.contact.name, email: h.contact.email, phone: h.contact.phone }) });
  }
  fail(res, 400, 'Unknown payment.');
});

// PayHere calls this server-to-server (form-encoded). Only a correctly signed success marks anything paid.
app.post('/api/pay/payhere/notify', express.urlencoded({ extended: false, limit: '20kb' }), (req, res) => {
  const body = req.body || {};
  if (!verifyNotify(body)) return res.status(400).send('bad signature');
  const [kind, ref, part] = String(body.order_id).split('_');
  const ok = String(body.status_code) === '2';
  const amount = Number(body.payhere_amount);
  const at = new Date().toISOString();
  if (kind === 'T') {
    const b = db().bookings.find((x) => x.ref === ref);
    if (!b) return res.send('ok');
    (b.onlinePayments ??= []).push({ paymentId: body.payment_id, amount, status: body.status_code, method: body.method || 'card', at });
    if (ok && b.status !== 'confirmed') {
      b.payment = { method: 'payhere', paymentId: body.payment_id, amount, at };
      const problem = !HOLDING.has(b.status) ? reinstateProblem(b) : null;
      b.holdExpiresAt = null;
      if (problem || Math.abs(amount - b.total) > 0.5) {
        setStatus(b, 'pending_review', 'payhere', problem ? `Paid online, but: ${problem} Refund or re-seat.` : `Paid ${amount}, expected ${b.total}. Check before confirming.`);
      } else {
        setStatus(b, 'confirmed', 'payhere', `Paid online (${body.method || 'card'}) · ${body.payment_id}`);
      }
    }
  } else if (kind === 'H') {
    const h = db().hires.find((x) => x.ref === ref);
    if (!h) return res.send('ok');
    if (ok && !h.payments.some((p) => p.providerRef === body.payment_id)) {
      h.payments.push({ id: 'pay_' + crypto.randomBytes(6).toString('hex'), part: part === 'balance' ? 'balance' : 'deposit', amount, method: 'payhere', status: 'paid', at, providerRef: body.payment_id });
      if (['expired', 'cancelled', 'declined'].includes(h.status)) h.history.push({ at, status: h.status, by: 'payhere', note: `Paid ${amount} online after the booking was ${h.status}. Check, then refund or reinstate.` });
      else settleHire(h, 'payhere');
    }
  }
  save();
  res.send('ok');
});

// Uploaded event posters (public, long-cached: every upload gets a new random name)
app.use('/media', express.static(MEDIA_DIR, { maxAge: '30d', dotfiles: 'ignore', index: false, fallthrough: false }));

// ---------- admin: two passes ----------
// Pass 1 "site access" (shared username + password) gives a short-lived gate cookie.
// Pass 2 is a personal admin account (email + password). Every admin request needs BOTH cookies.
// Both are HttpOnly, scoped to /api/admin, SameSite=Strict, and signed with the server secret.
const GATE_COOKIE = 'ad_gate';
const ADMIN_COOKIE = 'ad_admin';
const ADMIN_HOURS = 12;
const GATE_MINUTES = 15; // time allowed between pass 1 and pass 2

function signToken(data, ms) {
  const payload = Buffer.from(JSON.stringify({ ...data, exp: Date.now() + ms, v: db().adminVersion || 0 })).toString('base64url');
  const sig = crypto.createHmac('sha256', db().secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function readToken(token, kind) {
  const [payload, sig] = String(token || '').split('.');
  if (!payload || !sig) return null;
  const expected = crypto.createHmac('sha256', db().secret).update(payload).digest('base64url');
  if (!safeEqual(sig, expected)) return null;
  try {
    const p = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return p.t === kind && p.exp > Date.now() && (p.v || 0) === (db().adminVersion || 0) ? p : null;
  } catch {
    return null;
  }
}

const gateOk = (req) => !!readToken(cookies(req)[GATE_COOKIE], 'gate');
function staffFromSession(req) {
  const p = readToken(cookies(req)[ADMIN_COOKIE], 'admin');
  const s = p && db().staff.find((x) => x.id === p.sid);
  return s && (s.sv || 0) === (p.sv || 0) ? s : null; // removed staff / changed password → signed out
}
const setGate = (req, res, ms) => setCookie(req, res, GATE_COOKIE, signToken({ t: 'gate' }, ms), { maxAge: ms, path: '/api/admin', sameSite: 'Strict' });
function startAdminSession(req, res, s) {
  s.lastLoginAt = new Date().toISOString();
  save();
  setGate(req, res, ADMIN_HOURS * 3600e3); // keep pass 1 alive for the whole session
  setCookie(req, res, ADMIN_COOKIE, signToken({ t: 'admin', sid: s.id, sv: s.sv || 0 }, ADMIN_HOURS * 3600e3), { maxAge: ADMIN_HOURS * 3600e3, path: '/api/admin', sameSite: 'Strict' });
}
const staffView = (s, me) => ({ id: s.id, email: s.email, createdAt: s.createdAt, createdBy: s.createdBy || null, lastLoginAt: s.lastLoginAt || null, me: s.id === me?.id });

// Which screen the admin page should show: gate → (setup) → login → in
app.get('/api/admin/state', (req, res) => {
  const staff = staffFromSession(req);
  if (!gateOk(req)) return res.json({ step: 'gate' });
  if (!db().staff.length) return res.json({ step: 'setup' });
  if (!staff) return res.json({ step: 'login' });
  res.json({ step: 'in', email: staff.email });
});

// Pass 1
app.post('/api/admin/gate', rateLimit('admin-gate', { max: 10, windowMs: 10 * 60e3, message: 'Too many attempts. Try again in 10 minutes.' }), (req, res) => {
  const okUser = safeEqual(String(req.body?.username || '').trim(), ADMIN_USERNAME);
  const okPass = safeEqual(String(req.body?.password || '').trim(), ADMIN_PASSWORD);
  if (!okUser || !okPass) return fail(res, 401, 'Username or password is incorrect.');
  setGate(req, res, GATE_MINUTES * 60e3);
  res.json({ step: db().staff.length ? 'login' : 'setup' });
});

// First run only: create the first personal admin account (needs pass 1)
app.post('/api/admin/setup', rateLimit('admin-login', { max: 10, windowMs: 10 * 60e3 }), (req, res) => {
  if (!gateOk(req)) return fail(res, 401, 'Please complete step 1 again.');
  if (db().staff.length) return fail(res, 409, 'An admin account already exists. Please sign in.');
  const { email, password } = req.body || {};
  const err = validateEmailRequired(email) || validatePassword(password);
  if (err) return fail(res, 400, err);
  const s = { id: 's_' + crypto.randomBytes(8).toString('base64url'), email: normEmail(email), passHash: hashPassword(password), sv: 0, createdAt: new Date().toISOString(), createdBy: 'setup' };
  db().staff.push(s);
  startAdminSession(req, res, s);
  res.status(201).json({ step: 'in', email: s.email });
});

// Pass 2
app.post('/api/admin/login', rateLimit('admin-login', { max: 10, windowMs: 10 * 60e3, message: 'Too many attempts. Try again in 10 minutes.' }), (req, res) => {
  if (!gateOk(req)) return fail(res, 401, 'Your step 1 access expired. Please start again.', { step: 'gate' });
  const email = normEmail(req.body?.email);
  if (!hit(`admin-email:${email}`, { max: 6, windowMs: 15 * 60e3 }).ok) return fail(res, 429, 'Too many attempts for this account. Try again in 15 minutes.');
  const s = db().staff.find((x) => x.email === email);
  const ok = verifyPassword(String(req.body?.password || ''), s?.passHash);
  if (!s || !ok) return fail(res, 401, 'Email or password is incorrect.');
  startAdminSession(req, res, s);
  res.json({ step: 'in', email: s.email });
});

app.post('/api/admin/logout', (req, res) => {
  clearCookie(req, res, ADMIN_COOKIE, '/api/admin');
  clearCookie(req, res, GATE_COOKIE, '/api/admin');
  res.json({ ok: true });
});

// ---------- door scanner ----------
// Door staff get their own simple accounts (username + password, made in Admin → Settings) that can only
// look up and check in tickets on the /scan page. Their cookie is scoped to /api/scan.
const SCAN_COOKIE = 'ad_scan';
const SCAN_HOURS = 16;
db().scanners ??= [];
const normUsername = (u) => String(u || '').trim().toLowerCase();

function scannerFromSession(req) {
  const p = readToken(cookies(req)[SCAN_COOKIE], 'scan');
  const s = p && db().scanners.find((x) => x.id === p.sid);
  return s && (s.sv || 0) === (p.sv || 0) ? s : null; // removed / password changed → signed out
}

app.post('/api/scan/login', rateLimit('scan-login', { max: 15, windowMs: 10 * 60e3, message: 'Too many attempts. Try again in 10 minutes.' }), (req, res) => {
  const username = normUsername(req.body?.username);
  if (!hit(`scan-user:${username}`, { max: 6, windowMs: 15 * 60e3 }).ok) return fail(res, 429, 'Too many attempts for this account. Try again in 15 minutes.');
  const s = db().scanners.find((x) => x.username === username);
  const ok = verifyPassword(String(req.body?.password || ''), s?.passHash);
  if (!s || !ok) return fail(res, 401, 'Username or password is incorrect.');
  s.lastLoginAt = new Date().toISOString();
  save();
  setCookie(req, res, SCAN_COOKIE, signToken({ t: 'scan', sid: s.id, sv: s.sv || 0 }, SCAN_HOURS * 3600e3), { maxAge: SCAN_HOURS * 3600e3, path: '/api/scan', sameSite: 'Strict' });
  res.json({ username: s.username });
});
app.get('/api/scan/me', (req, res) => res.json({ username: scannerFromSession(req)?.username || null }));
app.post('/api/scan/logout', (req, res) => {
  clearCookie(req, res, SCAN_COOKIE, '/api/scan');
  res.json({ ok: true });
});

// What a scan shows: the booking, every ticket in it with its check-in state, and which one was scanned.
// Accepts a seat ticket "<ref>.<seat>.<sig>", an older whole-booking code "<ref>.<sig>", or a typed reference.
function scanLookup(raw) {
  const code = String(raw || '').trim().toUpperCase();
  const parts = code.split('.');
  const b = db().bookings.find((x) => x.ref === parts[0]);
  let key = null;
  const valid = b && (
    (parts.length === 3 && safeEqual(parts[2], ticketSig(b.ref, parts[1])) && (key = parts[1]))
    || (parts.length === 2 && safeEqual(code, ticketCode(b)))
    || parts.length === 1);
  if (!valid) return { found: false, message: 'Not a valid Punchi Theatre ticket.' };
  const show = findShow(b.showId);
  const tickets = bookingTickets(b);
  if (key && !tickets.some((t) => t.key === key)) return { found: false, message: 'This seat is no longer part of the booking.' };
  const venue = show ? findVenue(show.venueId) : null;
  return {
    found: true,
    scanned: key,
    booking: {
      ref: b.ref, status: b.status, name: b.name, phone: b.phone,
      show: show ? { id: show.id, label: showInfo(show).full, startsAt: show.startsAt, layout: venue.layout || null, venue: venue.name } : null,
      tickets: tickets.map((t) => ({ ...t, checkedIn: b.checkins?.[t.key] || null })),
    },
  };
}

const scan = express.Router();
scan.use((req, res, next) => {
  const s = scannerFromSession(req);
  if (!s) return fail(res, 401, 'Please sign in again.');
  req.scanner = s;
  next();
});
// shows the door can be checking in for (the scanner page picks the next one by default)
scan.get('/shows', (_req, res) => res.json(db().shows.filter((s) => s.active !== false && isSeated(s))
  .map((s) => ({ id: s.id, label: showInfo(s).full, startsAt: s.startsAt, venue: findVenue(s.venueId).name }))
  .sort((a, b) => a.startsAt.localeCompare(b.startsAt))));
scan.post('/lookup', (req, res) => res.json(scanLookup(req.body?.code)));
// check in (or undo) the given tickets of a booking; only paid bookings can be checked in
scan.post('/checkin', (req, res) => {
  const r = scanLookup(req.body?.code);
  if (!r.found) return fail(res, 404, r.message);
  const b = db().bookings.find((x) => x.ref === r.booking.ref);
  if (b.status !== 'confirmed') return fail(res, 409, 'This booking is not paid, so it can’t be checked in.');
  const keys = new Set(bookingTickets(b).map((t) => t.key));
  const pick = (Array.isArray(req.body?.keys) ? req.body.keys : []).map(String).filter((k) => keys.has(k));
  if (!pick.length) return fail(res, 400, 'Choose at least one ticket.');
  b.checkins ??= {};
  for (const k of pick) {
    if (req.body?.undo) delete b.checkins[k];
    else b.checkins[k] ??= { at: new Date().toISOString(), by: req.scanner.username };
  }
  save();
  res.json(scanLookup(req.body?.code));
});
app.use('/api/scan', scan);

const admin = express.Router();
admin.use((req, res, next) => {
  const staff = gateOk(req) && staffFromSession(req);
  if (!staff) return fail(res, 401, 'Please sign in again.');
  req.staff = staff;
  expireHolds();
  next();
});

// Sign out every admin browser (e.g. after a laptop goes missing)
admin.post('/logout-everywhere', (req, res) => {
  db().adminVersion = (db().adminVersion || 0) + 1;
  save();
  clearCookie(req, res, ADMIN_COOKIE, '/api/admin');
  clearCookie(req, res, GATE_COOKIE, '/api/admin');
  res.json({ ok: true });
});

// ---- admin accounts (pass 2 users)
admin.get('/staff', (req, res) => res.json(db().staff.map((s) => staffView(s, req.staff))));

admin.post('/staff', (req, res) => {
  const { email, password } = req.body || {};
  const err = validateEmailRequired(email) || validatePassword(password);
  if (err) return fail(res, 400, err);
  if (db().staff.some((s) => s.email === normEmail(email))) return fail(res, 409, 'That email already has an admin account.');
  const s = { id: 's_' + crypto.randomBytes(8).toString('base64url'), email: normEmail(email), passHash: hashPassword(password), sv: 0, createdAt: new Date().toISOString(), createdBy: req.staff.email };
  db().staff.push(s);
  save();
  res.status(201).json(staffView(s, req.staff));
});

admin.delete('/staff/:id', (req, res) => {
  const s = db().staff.find((x) => x.id === req.params.id);
  if (!s) return fail(res, 404, 'Not found');
  if (s.id === req.staff.id) return fail(res, 400, 'You can’t remove your own account.');
  db().staff = db().staff.filter((x) => x !== s); // their sessions stop working immediately
  save();
  res.json({ ok: true });
});

// Door scanner accounts (username + password; they can only use /scan)
const scannerView = (s) => ({ id: s.id, username: s.username, createdAt: s.createdAt, createdBy: s.createdBy || null, lastLoginAt: s.lastLoginAt || null });
admin.get('/scanners', (_req, res) => res.json(db().scanners.map(scannerView)));
admin.post('/scanners', (req, res) => {
  const username = normUsername(req.body?.username);
  if (!/^[a-z0-9._-]{3,30}$/.test(username)) return fail(res, 400, 'Username: 3 to 30 letters, numbers, dots, dashes or underscores.');
  const err = validatePassword(req.body?.password);
  if (err) return fail(res, 400, err);
  if (db().scanners.some((s) => s.username === username)) return fail(res, 409, 'That username is already taken.');
  const s = { id: 'sc_' + crypto.randomBytes(8).toString('base64url'), username, passHash: hashPassword(String(req.body.password)), sv: 0, createdAt: new Date().toISOString(), createdBy: req.staff.email };
  db().scanners.push(s);
  save();
  res.status(201).json(scannerView(s));
});
admin.post('/scanners/:id/password', (req, res) => {
  const s = db().scanners.find((x) => x.id === req.params.id);
  if (!s) return fail(res, 404, 'Not found.');
  const err = validatePassword(req.body?.password);
  if (err) return fail(res, 400, err);
  s.passHash = hashPassword(String(req.body.password));
  s.sv = (s.sv || 0) + 1; // signs them out of the scanner
  save();
  res.json(scannerView(s));
});
admin.delete('/scanners/:id', (req, res) => {
  const before = db().scanners.length;
  db().scanners = db().scanners.filter((x) => x.id !== req.params.id); // signed out at once
  if (db().scanners.length === before) return fail(res, 404, 'Not found.');
  save();
  res.json({ ok: true });
});

admin.post('/staff/password', (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!hit(`admin-pw:${req.staff.id}`, { max: 6, windowMs: 15 * 60e3 }).ok) return fail(res, 429, 'Too many attempts. Try again in 15 minutes.');
  // 400, not 401: a 401 means "signed out" to the admin page
  if (!verifyPassword(String(currentPassword || ''), req.staff.passHash)) return fail(res, 400, 'Your current password is incorrect.');
  const err = validatePassword(newPassword);
  if (err) return fail(res, 400, err);
  req.staff.passHash = hashPassword(newPassword);
  req.staff.sv = (req.staff.sv || 0) + 1; // signs this account out everywhere else
  startAdminSession(req, res, req.staff);
  res.json({ ok: true });
});

function adminBooking(b) {
  const user = b.userId ? findUser(b.userId) : null;
  return {
    ...publicBooking(b), note: b.note, receipt: b.receipt, history: b.history, reviewNote: b.reviewNote || '',
    account: user ? { email: user.email, name: user.name, google: !!user.googleSub } : null,
  };
}

admin.get('/overview', (_req, res) => {
  const { shows, bookings, settings } = db();
  const perShow = shows.map((s) => {
    const list = bookings.filter((b) => b.showId === s.id);
    const count = (st) => list.filter((b) => b.status === st);
    const confirmed = count('confirmed');
    return {
      ...showInfo(s),
      active: s.active,
      totalSeats: capacityOf(s),
      blocked: s.blocked.length,
      seatsSold: confirmed.reduce((n, b) => n + b.quantity, 0),
      seatsHeld: [...count('awaiting_payment'), ...count('pending_review')].reduce((n, b) => n + b.quantity, 0),
      revenue: confirmed.reduce((n, b) => n + b.total, 0),
      pendingRevenue: count('pending_review').reduce((n, b) => n + b.total, 0),
      pendingReview: count('pending_review').length,
    };
  });
  const counts = Object.fromEntries(STATUSES.map((st) => [st, bookings.filter((b) => b.status === st).length]));
  const hires = db().hires;
  const hireCounts = Object.fromEntries(HIRE_STATUSES.map((st) => [st, hires.filter((h) => h.status === st).length]));
  const today = todayColombo();
  const agendaTo = addDays(today, 13);
  const agenda = occupancy(today, agendaTo).sort((a, b) => a.date.localeCompare(b.date) || (a.slot === b.slot ? 0 : a.slot === 'morning' ? -1 : 1));
  res.json({
    perShow: perShow.filter((s) => s.active && Date.parse(s.endsAt || s.startsAt) > Date.now() - 86400e3), counts, customers: db().users.length, currency: settings.currency,
    hire: {
      counts: hireCounts,
      receipts: hires.reduce((n, h) => n + h.payments.filter((p) => p.status === 'pending_review').length, 0),
      revenue: hires.reduce((n, h) => n + hirePaid(h), 0),
      outstanding: hires.filter((h) => ['quoted', 'confirmed'].includes(h.status)).reduce((n, h) => n + Math.max(0, hireTotal(h) - hirePaid(h)), 0),
    },
    ticketRevenue: bookings.filter((b) => b.status === 'confirmed').reduce((n, b) => n + b.total, 0),
    agenda, today,
  });
});

admin.get('/bookings', (req, res) => {
  const { status, showId } = req.query;
  const q = String(req.query.q || '').trim().toLowerCase();
  let list = db().bookings.slice();
  if (status) list = list.filter((b) => b.status === status);
  if (showId) list = list.filter((b) => b.showId === showId);
  if (q) {
    list = list.filter((b) =>
      [b.ref, b.name, b.phone, b.email, b.seats.join(' ')].join(' ').toLowerCase().includes(q),
    );
  }
  list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json(list.map(adminBooking));
});

admin.get('/bookings/:ref', (req, res) => {
  const b = db().bookings.find((x) => x.ref === req.params.ref);
  if (!b) return fail(res, 404, 'Not found');
  res.json(adminBooking(b));
});

admin.post('/bookings/:ref/status', (req, res) => {
  const b = db().bookings.find((x) => x.ref === req.params.ref);
  if (!b) return fail(res, 404, 'Not found');
  const { status, note = '' } = req.body || {};
  if (!['confirmed', 'rejected', 'cancelled', 'pending_review'].includes(status)) return fail(res, 400, 'Bad status');
  if (status === 'confirmed' || status === 'pending_review') {
    // Re-instating a released booking must not double-sell a seat or overfill a workshop.
    if (!HOLDING.has(b.status)) {
      const problem = reinstateProblem(b);
      if (problem) return fail(res, 409, problem);
    }
    b.holdExpiresAt = null;
  }
  b.reviewNote = String(note).slice(0, 300);
  setStatus(b, status, `admin (${req.staff.email})`, b.reviewNote);
  save();
  res.json(adminBooking(b));
});

admin.get('/receipts/:file', (req, res) => {
  const file = path.basename(req.params.file);
  const r = db().bookings.find((x) => x.receipt?.file === file)?.receipt || hireReceipt(file);
  const full = path.join(UPLOAD_DIR, file);
  if (!r || !fs.existsSync(full)) return fail(res, 404, 'Not found');
  // Customer files are shown sandboxed: no scripts, no navigation, framable only by the admin page
  res.set({
    'Content-Type': r.mime,
    'Content-Security-Policy': "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; frame-ancestors 'self'",
    'X-Frame-Options': 'SAMEORIGIN',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Cache-Control': 'private, no-store',
  });
  res.sendFile(full);
});

admin.get('/customers', (_req, res) => {
  const counts = new Map();
  for (const b of db().bookings) {
    if (!b.userId) continue;
    const c = counts.get(b.userId) || { bookings: 0, confirmed: 0, spent: 0 };
    c.bookings++;
    if (b.status === 'confirmed') { c.confirmed++; c.spent += b.total; }
    counts.set(b.userId, c);
  }
  const list = db().users
    .map((u) => ({ ...publicUser(u), lastLoginAt: u.lastLoginAt, ...(counts.get(u.id) || { bookings: 0, confirmed: 0, spent: 0 }) }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json(list);
});

admin.get('/shows/:id/seatmap', (req, res) => {
  const show = findShow(req.params.id);
  if (!show) return fail(res, 404, 'Not found');
  const map = {};
  for (const b of db().bookings) {
    if (b.showId !== show.id || !HOLDING.has(b.status)) continue;
    for (const s of b.seats) map[s] = { status: b.status, ref: b.ref, name: b.name };
  }
  for (const s of show.blocked) map[s] = { status: 'blocked' };
  res.json(map);
});

admin.post('/shows/:id/block', (req, res) => {
  const show = findShow(req.params.id);
  if (!show) return fail(res, 404, 'Not found');
  if (!isSeated(show)) return fail(res, 400, 'This event has no seat plan. Change its capacity in Shows instead.');
  const { seatById } = showLayout(show);
  const seats = (Array.isArray(req.body?.seats) ? req.body.seats : []).filter((s) => seatById.has(s));
  const taken = takenSeats(show.id);
  if (req.body?.blocked) {
    for (const s of seats) if (!taken.has(s) && !show.blocked.includes(s)) show.blocked.push(s);
  } else {
    show.blocked = show.blocked.filter((s) => !seats.includes(s));
  }
  save();
  res.json({ blocked: show.blocked });
});

admin.put('/settings', (req, res) => {
  const s = db().settings;
  const body = req.body || {};
  for (const k of ['brand', 'shortName', 'localName', 'tagline', 'currency']) {
    if (k in body) s[k] = String(body[k] ?? '').slice(0, 120);
  }
  if ('description' in body) s.description = String(body.description ?? '').slice(0, 1000);
  if ('tour360' in body) s.tour360 = /^(https:\/\/|\/)[^\s"'<>]*$/.test(String(body.tour360)) ? String(body.tour360).slice(0, 300) : '';
  if ('requireLogin' in body) s.requireLogin = !!body.requireLogin;
  if ('defaultPrice' in body && Number(body.defaultPrice) >= 0) s.defaultPrice = Number(body.defaultPrice);
  if (body.holdMinutes) s.holdMinutes = Math.min(24 * 60, Math.max(5, Math.trunc(Number(body.holdMinutes)) || 30));
  if (body.bank) for (const k of Object.keys(s.bank)) if (k in body.bank) s.bank[k] = str(body.bank[k], 200);
  const CONTACT = ['phone', 'whatsapp', 'email', 'instagram', 'facebook', 'address', 'mapUrl', 'boxOfficeHours'];
  if (body.contact) for (const k of CONTACT) if (k in body.contact) s.contact[k] = String(body.contact[k] ?? '').trim().slice(0, 300);
  save();
  res.json(s);
});

admin.get('/venues', (_req, res) => res.json({ venues: db().venues, layouts: Object.keys(LAYOUTS) }));

admin.put('/venues/:id', (req, res) => {
  const v = db().venues.find((x) => x.id === req.params.id);
  if (!v) return fail(res, 404, 'Not found');
  for (const k of ['name', 'city', 'note']) if (k in req.body) v[k] = String(req.body[k]).slice(0, 160);
  // a venue's seat plan can't change once it has bookings (seat IDs would stop matching)
  if ('layout' in req.body && req.body.layout !== v.layout) {
    if (!LAYOUTS[req.body.layout]) return fail(res, 400, 'Unknown seat plan');
    const used = db().bookings.some((b) => findShow(b.showId)?.venueId === v.id && HOLDING.has(b.status));
    if (used) return fail(res, 409, 'This venue already has bookings, so its seat plan can\'t be switched.');
    v.layout = req.body.layout;
  }
  save();
  res.json(v);
});

admin.get('/shows', (_req, res) => res.json(db().shows.map((s) => ({
  ...s, prices: showPrices(s), altLabel: s.altLabel || '', altPrices: showAltPrices(s) || {},
  zones: showZones(s), seated: isSeated(s), totalSeats: capacityOf(s),
}))));

// Shared validation for show create/update; returns an error message or applies the fields.
function applyShowFields(show, body) {
  if ('label' in body) show.label = String(body.label).slice(0, 60);
  if ('eventId' in body) {
    if (!findEvent(body.eventId)) return 'Pick the event this performance belongs to.';
    show.eventId = body.eventId;
  }
  if ('active' in body) show.active = !!body.active;
  if ('venueId' in body) {
    if (!db().venues.some((v) => v.id === body.venueId)) return 'Unknown venue';
    const held = db().bookings.some((b) => b.showId === show.id && HOLDING.has(b.status));
    // a seat plan can't change under existing bookings; moving between unseated venues (Ovinto → The Studio) can
    const unseated = !findVenue(show.venueId).layout && !findVenue(body.venueId).layout;
    if (held && body.venueId !== show.venueId && !unseated) return 'This show already has bookings, so its venue can\'t be changed.';
    show.venueId = body.venueId;
  }
  for (const k of ['startsAt', 'endsAt']) {
    if (!(k in body)) continue;
    if (!body[k]) { if (k === 'endsAt') show.endsAt = null; continue; }
    const d = new Date(body[k]);
    if (isNaN(d)) return 'Invalid date/time';
    show[k] = d.toISOString();
  }
  if ('ticketLabel' in body) show.ticketLabel = String(body.ticketLabel).slice(0, 30);
  if ('altLabel' in body) show.altLabel = String(body.altLabel || '').trim().slice(0, 30); // blank = one ticket type
  if ('note' in body) show.note = String(body.note).slice(0, 300);
  if ('capacity' in body) {
    const c = Math.trunc(Number(body.capacity));
    if (!(c >= 1 && c <= 5000)) return 'Capacity must be between 1 and 5000.';
    if (c < placesTaken(show.id)) return `${placesTaken(show.id)} places are already booked, so capacity can't go below that.`;
    show.capacity = c;
  }
  if (body.prices && typeof body.prices === 'object') {
    // one price per zone; blank/null = not on sale yet
    show.prices = show.prices || {};
    const zoneIds = new Set(showZones(show).map((z) => z.id));
    for (const [zone, v] of Object.entries(body.prices)) {
      if (!zoneIds.has(zone)) continue;
      if (v === null || v === '') show.prices[zone] = null;
      else if (Number(v) >= 0) show.prices[zone] = Number(v);
      else return 'Prices must be 0 or more.';
    }
  }
  if (body.altPrices && typeof body.altPrices === 'object') {
    // second ticket type; blank/null = not offered in that zone
    show.altPrices = show.altPrices || {};
    const zoneIds = new Set(showZones(show).map((z) => z.id));
    for (const [zone, v] of Object.entries(body.altPrices)) {
      if (!zoneIds.has(zone)) continue;
      if (v === null || v === '') show.altPrices[zone] = null;
      else if (Number(v) >= 0) show.altPrices[zone] = Number(v);
      else return 'Prices must be 0 or more.';
    }
  }
  return null;
}

admin.post('/shows', (req, res) => {
  const show = {
    id: 'show-' + crypto.randomBytes(4).toString('hex'), eventId: null, label: '', venueId: db().venues[0].id, startsAt: null, endsAt: null,
    prices: {}, capacity: 20, ticketLabel: 'Standard', note: '', blocked: [], active: true,
  };
  const err = applyShowFields(show, req.body || {});
  if (err || !show.startsAt || !show.eventId) return fail(res, 400, err || (!show.eventId ? 'Pick the event this performance belongs to.' : 'Invalid date/time'));
  db().shows.push(show);
  save();
  res.status(201).json(show);
});

admin.put('/shows/:id', (req, res) => {
  const show = findShow(req.params.id);
  if (!show) return fail(res, 404, 'Not found');
  const err = applyShowFields(show, req.body || {});
  if (err) return fail(res, 400, err);
  save();
  res.json(show);
});

admin.delete('/shows/:id', (req, res) => {
  const show = findShow(req.params.id);
  if (!show) return fail(res, 404, 'Not found');
  if (db().bookings.some((b) => b.showId === show.id)) return fail(res, 409, 'This show has bookings. Hide it instead of deleting.');
  db().shows = db().shows.filter((s) => s !== show);
  save();
  res.json({ ok: true });
});

// ---- events (productions). Performances (shows) hang off an event by eventId.
const EVENT_CATEGORIES = ['Theatre', 'Music', 'Dance', 'Comedy', 'Workshop', 'Film', 'Talk', 'Family', 'Other'];
function adminEvent(e) {
  const shows = db().shows.filter((s) => s.eventId === e.id);
  return { ...eventInfo(e), active: e.active !== false, posterFile: e.poster || null, performances: shows.length, hireRef: e.hireRef || null };
}
function applyEventFields(e, body) {
  if ('title' in body) {
    const t = str(body.title, 80);
    if (!t) return 'Please give the event a title.';
    e.title = t;
  }
  for (const [k, max] of [['company', 80], ['summary', 240], ['description', 4000], ['duration', 60], ['language', 60], ['ageRating', 40]]) if (k in body) e[k] = str(body[k], max);
  if ('category' in body) e.category = EVENT_CATEGORIES.includes(body.category) ? body.category : 'Other';
  if ('image' in body) e.image = /^\/img\/punchi\/[a-z0-9-]+\.webp$/.test(String(body.image)) ? body.image : e.image;
  if ('featured' in body) e.featured = !!body.featured;
  if ('active' in body) e.active = !!body.active;
  if ('sample' in body && !body.sample) delete e.sample;
  return null;
}
admin.get('/events', (_req, res) => res.json({ events: db().events.map(adminEvent), categories: EVENT_CATEGORIES }));
admin.post('/events', (req, res) => {
  const e = { id: 'ev-' + crypto.randomBytes(4).toString('hex'), title: '', category: 'Theatre', image: '/img/punchi/stage-from-stalls.webp', active: true, createdAt: new Date().toISOString() };
  const err = applyEventFields(e, req.body || {});
  if (err || !e.title) return fail(res, 400, err || 'Please give the event a title.');
  db().events.push(e);
  save();
  res.status(201).json(adminEvent(e));
});
admin.put('/events/:id', (req, res) => {
  const e = findEvent(req.params.id);
  if (!e) return fail(res, 404, 'Not found');
  const err = applyEventFields(e, req.body || {});
  if (err) return fail(res, 400, err);
  if (e.featured) for (const x of db().events) if (x !== e && req.body?.featured) x.featured = false; // one headline at a time
  save();
  res.json(adminEvent(e));
});
admin.delete('/events/:id', (req, res) => {
  const e = findEvent(req.params.id);
  if (!e) return fail(res, 404, 'Not found');
  const shows = db().shows.filter((s) => s.eventId === e.id);
  if (shows.some((s) => db().bookings.some((b) => b.showId === s.id))) return fail(res, 409, 'This event has bookings. Hide it instead of deleting.');
  db().shows = db().shows.filter((s) => s.eventId !== e.id);
  db().events = db().events.filter((x) => x !== e);
  if (e.poster) fs.unlink(path.join(MEDIA_DIR, path.basename(e.poster)), () => {});
  save();
  res.json({ ok: true });
});
// Poster upload: JPEG / PNG / WEBP up to 6 MB (the admin page shrinks big photos before sending)
const POSTER_EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
const posterUpload = multer({
  storage: multer.diskStorage({ destination: MEDIA_DIR, filename: (_q, _f, cb) => cb(null, crypto.randomBytes(12).toString('hex') + '.upload') }),
  limits: { fileSize: 6 * 1024 * 1024, files: 1, fields: 2, parts: 3 },
  fileFilter: (_q, file, cb) => cb(null, !!POSTER_EXT[file.mimetype]),
});
admin.post('/events/:id/poster', (req, res) => {
  posterUpload.single('poster')(req, res, (err) => {
    const drop = () => req.file && fs.unlink(req.file.path, () => {});
    if (err) { drop(); return fail(res, 400, err.code === 'LIMIT_FILE_SIZE' ? 'That image is over 6 MB.' : 'Upload failed.'); }
    const e = findEvent(req.params.id);
    if (!e) { drop(); return fail(res, 404, 'Not found'); }
    if (!req.file) return fail(res, 400, 'Please choose a JPG, PNG or WEBP image.');
    const real = sniffFile(req.file.path);
    if (!POSTER_EXT[real]) { drop(); return fail(res, 400, 'That file is not a JPG, PNG or WEBP image.'); }
    const name = req.file.filename.replace(/\.upload$/, POSTER_EXT[real]);
    fs.renameSync(req.file.path, path.join(MEDIA_DIR, name));
    if (e.poster) fs.unlink(path.join(MEDIA_DIR, path.basename(e.poster)), () => {});
    e.poster = name;
    save();
    res.json(adminEvent(e));
  });
});
admin.delete('/events/:id/poster', (req, res) => {
  const e = findEvent(req.params.id);
  if (!e) return fail(res, 404, 'Not found');
  if (e.poster) fs.unlink(path.join(MEDIA_DIR, path.basename(e.poster)), () => {});
  e.poster = null;
  save();
  res.json(adminEvent(e));
});

// ---- venue hire
function adminHire(h) {
  const user = h.userId ? findUser(h.userId) : null;
  return {
    ...publicHire(h), accessKey: undefined, adminNotes: h.adminNotes || '', history: h.history,
    payments: h.payments, account: user ? { email: user.email, name: user.name } : null,
    clashes: ['enquiry', 'quoted', 'confirmed', 'paid'].includes(h.status) ? hireClashes(h.dates, h.ref) : [],
  };
}
admin.get('/hires', (req, res) => {
  expireHires();
  const q = String(req.query.q || '').trim().toLowerCase();
  let list = db().hires.slice();
  if (req.query.status) list = list.filter((h) => h.status === req.query.status);
  if (q) list = list.filter((h) => [h.ref, h.contact.name, h.contact.org, h.contact.email, h.contact.phone, h.event.title].join(' ').toLowerCase().includes(q));
  list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json(list.map(adminHire));
});
admin.get('/hires/:ref', (req, res) => {
  const h = db().hires.find((x) => x.ref === req.params.ref);
  if (!h) return fail(res, 404, 'Not found');
  res.json(adminHire(h));
});
// A hire taken over the phone or at the counter
admin.post('/hires', (req, res) => {
  const r = buildHire(req.body || {}, { user: null, by: `admin (${req.staff.email})`, skipChecks: true });
  if (r.error) return fail(res, r.status || 400, r.error, r.clash ? { clash: r.clash } : {});
  db().hires.push(r.hire);
  save();
  res.status(201).json(adminHire(r.hire));
});
// Issue (or revise) the quote: price lines and deposit; holds the dates for `pencilDays`
admin.post('/hires/:ref/quote', (req, res) => {
  const h = db().hires.find((x) => x.ref === req.params.ref);
  if (!h) return fail(res, 404, 'Not found');
  if (!['enquiry', 'quoted', 'expired'].includes(h.status)) return fail(res, 409, 'This booking is already confirmed. Record changes as notes or payments.');
  const lines = (Array.isArray(req.body?.lines) ? req.body.lines : [])
    .map((l) => ({ name: str(l.name, 120), qty: Math.max(1, Math.trunc(Number(l.qty)) || 1), unit: Math.round(Number(l.unit) || 0) }))
    .filter((l) => l.name)
    .map((l) => ({ ...l, amount: l.qty * l.unit }));
  if (!lines.length) return fail(res, 400, 'Add at least one line to the quote.');
  const total = lines.reduce((n, l) => n + l.amount, 0);
  if (total <= 0) return fail(res, 400, 'The quote total must be more than zero.');
  const deposit = Math.max(0, Math.min(total, Math.round(Number(req.body?.deposit ?? (total * db().settings.hire.depositPct) / 100))));
  if (h.status === 'expired') {
    const clash = hireClashes(h.dates, h.ref);
    if (clash.length) return fail(res, 409, 'Some of these dates have since been taken, so the quote can’t be reissued.');
  }
  const days = Math.max(1, Math.min(60, Math.trunc(Number(req.body?.holdDays)) || db().settings.hire.pencilDays || 5));
  h.quote = { lines, total, deposit, notes: str(req.body?.notes, 1500), issuedAt: new Date().toISOString(), by: req.staff.email };
  h.pencilUntil = new Date(Date.now() + days * 86400e3).toISOString();
  setHireStatus(h, 'quoted', `admin (${req.staff.email})`, `Quote ${total}, deposit ${deposit}, held ${days} days`);
  save();
  res.json(adminHire(h));
});
admin.post('/hires/:ref/status', (req, res) => {
  const h = db().hires.find((x) => x.ref === req.params.ref);
  if (!h) return fail(res, 404, 'Not found');
  const { status, note = '' } = req.body || {};
  if (!['declined', 'cancelled', 'confirmed', 'enquiry'].includes(status)) return fail(res, 400, 'Bad status');
  if (['confirmed', 'enquiry'].includes(status) && !['enquiry', 'quoted', 'confirmed', 'paid'].includes(h.status)) {
    const clash = hireClashes(h.dates, h.ref);
    if (clash.length) return fail(res, 409, 'Some of these dates have since been taken.');
  }
  if (status === 'confirmed' && h.status !== 'confirmed') {
    // confirming without a deposit (e.g. a regular hirer on account)
    const first = h.dates[0]?.date;
    if (first) h.balanceDueBy = addDays(first, -(db().settings.hire.balanceDaysBefore || 7));
  }
  setHireStatus(h, status, `admin (${req.staff.email})`, str(note, 300));
  if (status === 'confirmed') settleHire(h, `admin (${req.staff.email})`);
  save();
  res.json(adminHire(h));
});
admin.put('/hires/:ref/notes', (req, res) => {
  const h = db().hires.find((x) => x.ref === req.params.ref);
  if (!h) return fail(res, 404, 'Not found');
  h.adminNotes = str(req.body?.notes, 3000);
  save();
  res.json(adminHire(h));
});
// Review an uploaded receipt (accept / reject) or record a payment taken in person (cash, cheque, card at the counter)
admin.post('/hires/:ref/payments/:id', (req, res) => {
  const h = db().hires.find((x) => x.ref === req.params.ref);
  const p = h?.payments.find((x) => x.id === req.params.id);
  if (!p) return fail(res, 404, 'Not found');
  if (p.status !== 'pending_review') return fail(res, 409, 'This payment was already reviewed.');
  const accept = !!req.body?.accept;
  p.status = accept ? 'paid' : 'rejected';
  p.note = str(req.body?.note, 300);
  p.reviewedBy = req.staff.email;
  p.reviewedAt = new Date().toISOString();
  h.history.push({ at: p.reviewedAt, status: h.status, by: `admin (${req.staff.email})`, note: `${p.part} ${accept ? 'accepted' : 'rejected'}${p.note ? ': ' + p.note : ''}` });
  if (accept) settleHire(h, `admin (${req.staff.email})`);
  save();
  res.json(adminHire(h));
});
admin.post('/hires/:ref/payments', (req, res) => {
  const h = db().hires.find((x) => x.ref === req.params.ref);
  if (!h) return fail(res, 404, 'Not found');
  const amount = Math.round(Number(req.body?.amount));
  if (!(amount > 0)) return fail(res, 400, 'Enter the amount received.');
  const method = ['cash', 'bank', 'card', 'cheque'].includes(req.body?.method) ? req.body.method : 'cash';
  const due = hireDue(h);
  h.payments.push({ id: 'pay_' + crypto.randomBytes(6).toString('hex'), part: due?.part || 'balance', amount, method, status: 'paid', at: new Date().toISOString(), note: str(req.body?.note, 300), reviewedBy: req.staff.email });
  h.history.push({ at: new Date().toISOString(), status: h.status, by: `admin (${req.staff.email})`, note: `Recorded ${method} payment ${amount}` });
  settleHire(h, `admin (${req.staff.email})`);
  save();
  res.json(adminHire(h));
});
// A confirmed hire that sells tickets here: put it on What's On as an event with one performance per date
admin.post('/hires/:ref/listing', (req, res) => {
  const h = db().hires.find((x) => x.ref === req.params.ref);
  if (!h) return fail(res, 404, 'Not found');
  if (!['confirmed', 'paid'].includes(h.status)) return fail(res, 409, 'Confirm the booking first.');
  let e = db().events.find((x) => x.hireRef === h.ref);
  if (e) return res.json(adminEvent(e));
  e = { id: 'ev-' + crypto.randomBytes(4).toString('hex'), title: h.event.title, company: h.contact.org || h.contact.name, category: 'Theatre', summary: str(h.event.description, 240), description: h.event.description, image: '/img/punchi/stage-from-stalls.webp', active: false, hireRef: h.ref, createdAt: new Date().toISOString() };
  db().events.push(e);
  for (const d of h.dates) {
    const time = d.session === 'morning' ? '10:00' : '19:00';
    db().shows.push({ id: 'show-' + crypto.randomBytes(4).toString('hex'), eventId: e.id, label: '', venueId: 'punchi', startsAt: new Date(`${d.date}T${time}:00+05:30`).toISOString(), endsAt: null, prices: {}, capacity: 20, ticketLabel: 'Standard', note: '', blocked: [], active: true });
  }
  save();
  res.status(201).json(adminEvent(e));
});

// ---- calendar + closures
admin.get('/calendar', (req, res) => {
  expireHolds();
  expireHires();
  const { from, to } = monthRange(req.query);
  res.json({ from, to, today: todayColombo(), days: dayMap(occupancy(from, to), false) });
});
admin.post('/closures', (req, res) => {
  const date = String(req.body?.date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail(res, 400, 'Pick a date.');
  const slots = (Array.isArray(req.body?.slots) ? req.body.slots : SLOTS).filter((s) => SLOTS.includes(s));
  if (!slots.length) return fail(res, 400, 'Pick at least one session.');
  const c = { id: 'cl_' + crypto.randomBytes(5).toString('hex'), date, slots: [...new Set(slots)], reason: str(req.body?.reason, 120) || 'Not available', by: req.staff.email };
  db().closures.push(c);
  save();
  res.status(201).json(c);
});
admin.delete('/closures/:id', (req, res) => {
  const before = db().closures.length;
  db().closures = db().closures.filter((c) => c.id !== req.params.id);
  if (db().closures.length === before) return fail(res, 404, 'Not found');
  save();
  res.json({ ok: true });
});

// ---- payments ledger: every ticket and hire payment in one list (derived, so it can never drift)
function ledger() {
  const rows = [];
  for (const b of db().bookings) {
    const show = findShow(b.showId);
    const paid = b.status === 'confirmed';
    const reviewing = b.status === 'pending_review';
    if (!paid && !reviewing && !b.receipt && !b.payment) continue;
    rows.push({
      at: b.payment?.at || b.receipt?.uploadedAt || b.createdAt, kind: 'tickets', ref: b.ref, who: b.name,
      what: show ? `${showInfo(show).full} · ${b.quantity} ticket${b.quantity === 1 ? '' : 's'}` : 'Tickets',
      amount: b.total, method: b.payment?.method === 'payhere' ? 'payhere' : 'bank',
      status: paid ? 'paid' : reviewing ? 'pending_review' : b.status === 'rejected' ? 'rejected' : b.status,
    });
  }
  for (const h of db().hires) {
    for (const p of h.payments) {
      rows.push({ at: p.at, kind: 'hire', ref: h.ref, who: h.contact.org || h.contact.name, what: `${h.event.title} · ${p.part}`, amount: p.amount, method: p.method, status: p.status, paymentId: p.id });
    }
  }
  return rows.sort((a, b) => String(b.at).localeCompare(String(a.at)));
}
admin.get('/payments', (_req, res) => {
  const rows = ledger();
  const sum = (f) => rows.filter(f).reduce((n, r) => n + r.amount, 0);
  res.json({
    rows,
    totals: {
      tickets: sum((r) => r.kind === 'tickets' && r.status === 'paid'),
      hire: sum((r) => r.kind === 'hire' && r.status === 'paid'),
      pending: sum((r) => r.status === 'pending_review'),
      online: sum((r) => r.method === 'payhere' && r.status === 'paid'),
    },
    payhere: payhereMode(),
  });
});
admin.get('/payments.csv', (_req, res) => {
  const cols = ['at', 'kind', 'ref', 'who', 'what', 'amount', 'method', 'status'];
  res.type('text/csv').attachment('payments.csv').send([cols.join(','), ...ledger().map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\n'));
});
admin.get('/hires.csv', (_req, res) => {
  const cols = ['ref', 'status', 'event', 'type', 'dates', 'package', 'name', 'org', 'phone', 'email', 'total', 'paid', 'createdAt'];
  const pk = (id) => db().settings.hire.packages.find((p) => p.id === id)?.name || id;
  const rows = db().hires.map((h) => [h.ref, h.status, h.event.title, h.event.type, h.dates.map((d) => `${d.date} ${d.session}`).join('; '), pk(h.packageId), h.contact.name, h.contact.org, h.contact.phone, h.contact.email, hireTotal(h), hirePaid(h), h.createdAt].map(csvCell).join(','));
  res.type('text/csv').attachment('venue-hire.csv').send([cols.join(','), ...rows].join('\n'));
});

// Hire receipts are kept with the ticket receipts; admins open them through the same sandboxed route
const hireReceipt = (file) => {
  for (const h of db().hires) for (const p of h.payments) if (p.receipt?.file === file) return p.receipt;
  return null;
};

// ---- hire rates (Settings → Venue hire)
admin.put('/settings/hire', (req, res) => {
  const h = db().settings.hire;
  const b = req.body || {};
  const num = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(v))));
  for (const [k, lo, hi] of [['depositPct', 0, 100], ['pencilDays', 1, 60], ['balanceDaysBefore', 0, 90], ['multiDayFrom', 2, 30], ['multiDayDiscountPct', 0, 90]]) {
    if (k in b && Number.isFinite(Number(b[k]))) h[k] = num(b[k], lo, hi);
  }
  if ('terms' in b) h.terms = str(b.terms, 3000);
  if (Array.isArray(b.packages)) {
    const pk = b.packages.map((p) => ({
      id: /^[a-z0-9-]{2,30}$/.test(p.id) ? p.id : 'pkg-' + crypto.randomBytes(3).toString('hex'),
      name: str(p.name, 60), slot: p.slot === 'full' ? 'full' : 'single', price: num(p.price, 0, 1e8), blurb: str(p.blurb, 240),
      includes: (Array.isArray(p.includes) ? p.includes : String(p.includes || '').split('\n')).map((x) => str(x, 80)).filter(Boolean).slice(0, 8),
    })).filter((p) => p.name);
    if (!pk.length) return fail(res, 400, 'Keep at least one package.');
    h.packages = pk;
  }
  if (Array.isArray(b.addons)) {
    h.addons = b.addons.map((a) => ({
      id: /^[a-z0-9-]{2,30}$/.test(a.id) ? a.id : 'add-' + crypto.randomBytes(3).toString('hex'),
      name: str(a.name, 60), unit: ['day', 'event', 'percent'].includes(a.unit) ? a.unit : 'day', price: num(a.price, 0, 1e8),
    })).filter((a) => a.name);
  }
  save();
  res.json(h);
});

admin.get('/export.csv', (_req, res) => {
  const cols = ['ref', 'status', 'show', 'venue', 'startsAt', 'seats', 'quantity', 'tickets', 'total', 'name', 'phone', 'email', 'account', 'createdAt'];
  const rows = db().bookings.map((b) => {
    const show = findShow(b.showId);
    const account = b.userId ? findUser(b.userId)?.email : '';
    return [b.ref, b.status, show?.label, show && findVenue(show.venueId).name, show?.startsAt, b.seats.join(' '), b.quantity, (b.lines || []).map((l) => `${l.qty} x ${l.name} @ ${l.price}`).join('; '), b.total, b.name, b.phone, b.email, account, b.createdAt].map(csvCell).join(',');
  });
  res.type('text/csv').attachment('bookings.csv').send([cols.join(','), ...rows].join('\n'));
});

app.use('/api/admin', admin);
app.use('/api', (_req, res) => fail(res, 404, 'Not found'));

// ---------- pages + SEO (absolute URLs and event data filled in per request) ----------
app.get('/robots.txt', (req, res) => res.type('text/plain').set('Cache-Control', 'public, max-age=3600').send(robots(req)));
app.get('/sitemap.xml', (req, res) => res.type('application/xml').set('Cache-Control', 'public, max-age=3600').send(sitemap(req)));
for (const [route, file] of Object.entries(PAGES)) {
  app.get(route, (req, res) => res.type('html').set('Cache-Control', 'no-cache').send(renderPage(file, req)));
  // one address per page: /terms.html → /terms, /index.html → /
  app.get('/' + file, (req, res) => res.redirect(301, route + (req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '')));
}

// ---------- static ----------
// Libraries only change with an npm update (and then the server restarts on a new version), so cache them long
app.use('/vendor/three', express.static(path.join(ROOT, 'node_modules/three'), { maxAge: '30d', dotfiles: 'ignore' }));
app.use('/vendor/lenis', express.static(path.join(ROOT, 'node_modules/lenis/dist'), { maxAge: '30d', dotfiles: 'ignore' }));
app.use('/vendor/jsqr', express.static(path.join(ROOT, 'node_modules/jsqr/dist'), { maxAge: '30d', dotfiles: 'ignore' })); // QR reading on the door scanner
// Our own HTML/JS/CSS: no-cache = always revalidate (cheap 304s), so visitors never run stale code after an update.
// Images and fonts rarely change: cached for 30 days (rename a file when replacing it).
const LONG_CACHE = /\.(?:webp|jpe?g|png|gif|svg|ico|woff2?|ttf)$/i;
app.use(express.static(path.join(ROOT, 'public'), {
  extensions: ['html'], dotfiles: 'ignore',
  setHeaders: (res, file) => res.set('Cache-Control', LONG_CACHE.test(file) ? 'public, max-age=2592000' : 'no-cache'),
}));
app.get('/admin', (_req, res) => res.sendFile(path.join(ROOT, 'public/admin/index.html')));
// A missing file (anything with an extension: a font, an image) gets a tiny 404, not a whole page
app.get(/\.[a-z0-9]{2,5}$/i, (_req, res) => res.status(404).type('text/plain').set('Cache-Control', 'public, max-age=3600').send('Not found'));
// Unknown addresses: a real 404 (so search engines don't index them), with the home page so visitors can carry on
app.get('*', (req, res) => res.status(404).type('html').set('X-Robots-Tag', 'noindex').send(renderPage('index.html', req)));

// Never leak stack traces or internals to the browser
app.use((err, req, res, _next) => {
  if (err.type === 'entity.parse.failed') return fail(res, 400, 'Malformed request.');
  if (err.type === 'entity.too.large') return fail(res, 413, 'Request too large.');
  console.error('[error]', req.method, req.path, err);
  fail(res, 500, 'Something went wrong on our side. Please try again.');
});

// Live (NODE_ENV=production) the app listens on this machine only: nginx reaches it on 127.0.0.1, and nobody can
// skip Cloudflare and nginx by connecting to the port directly. HOST overrides it.
const HOST = process.env.HOST || (process.env.NODE_ENV === 'production' ? '127.0.0.1' : undefined);
// `node server.js` runs the server; the Netlify function imports the app instead (export default below)
let isMain = false;
try { isMain = !process.env.NETLIFY && !process.env.AWS_LAMBDA_FUNCTION_NAME && !!process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url); } catch {}
if (isMain) app.listen(PORT, HOST, () => console.log(`Tickets running on http://localhost:${PORT}  (admin: /admin)${GOOGLE_CLIENT_ID ? '  · Google sign-in on' : ''}`));

if (isMain) for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    flush();
    process.exit(0);
  });
}

export default app;
