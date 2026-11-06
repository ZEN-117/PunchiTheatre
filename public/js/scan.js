// Door scanner (/scan): door staff sign in with the account the box office made for them, point the phone
// at a ticket's QR, and see whose ticket it is, which seat (on the seat plan) and whether it's valid. One tap
// checks the seat in; a second scan of the same ticket shows when and by whom it was already used.
import { SeatPlan } from './minimap.js';
import { getLayout } from '../shared/layout.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const TZ = 'Asia/Colombo';
const when = (iso, o = { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }) => new Date(iso).toLocaleString('en-GB', { ...o, timeZone: TZ });
const time = (iso) => when(iso, { hour: 'numeric', minute: '2-digit', hour12: true });

async function api(url, body) {
  const res = await fetch(url, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !url.endsWith('/login')) {
    showLogin();
    throw new Error(data.error || 'Please sign in again.');
  }
  if (!res.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
  return data;
}

// ---------------------------------------------------------------- sign in
function showLogin() {
  stopCamera();
  $('#scanView').hidden = true;
  $('#who').hidden = true;
  $('#sheet').hidden = true;
  $('#loginView').hidden = false;
}
async function showScanner(username) {
  $('#loginView').hidden = true;
  $('#scanView').hidden = false;
  $('#who').hidden = false;
  $('#whoName').textContent = username;
  await loadShows();
}
$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  $('#loginError').textContent = '';
  try {
    const { username } = await api('/api/scan/login', { username: f.username.value, password: f.password.value });
    f.reset();
    showScanner(username);
  } catch (ex) {
    $('#loginError').textContent = ex.message;
  }
});
$('#signOut').addEventListener('click', async () => {
  await api('/api/scan/logout', {}).catch(() => {});
  showLogin();
});

// ---------------------------------------------------------------- which show the door is for
let shows = [];
async function loadShows() {
  shows = await api('/api/scan/shows');
  // default: the show that's on now or next (doors open well before; a show counts as "on" until 3 h after)
  const now = Date.now();
  const pick = shows.find((s) => Date.parse(s.startsAt) + 3 * 3600e3 > now) || shows[shows.length - 1];
  const saved = sessionStorage.getItem('scan.show');
  $('#showPick').innerHTML = shows.map((s) => `<option value="${esc(s.id)}">${esc(s.label)} · ${esc(when(s.startsAt))}</option>`).join('');
  $('#showPick').value = shows.some((s) => s.id === saved) ? saved : pick?.id || '';
}
$('#showPick').addEventListener('change', (e) => sessionStorage.setItem('scan.show', e.target.value));

// ---------------------------------------------------------------- camera + QR reading
// Chrome on Android reads QR codes natively (BarcodeDetector); elsewhere (iPhone, desktop) jsQR does it.
const video = $('#video');
let stream = null;
let detector = null;
let jsQR = null;
let scanning = false;
let busy = false;
const work = document.createElement('canvas');
const wctx = work.getContext('2d', { willReadFrequently: true });

async function loadReader() {
  if ('BarcodeDetector' in window) {
    try {
      const formats = await window.BarcodeDetector.getSupportedFormats();
      if (formats.includes('qr_code')) return (detector = new window.BarcodeDetector({ formats: ['qr_code'] }));
    } catch {}
  }
  if (!window.jsQR) {
    await new Promise((ok, no) => {
      const s = document.createElement('script');
      s.src = '/vendor/jsqr/jsQR.js';
      s.onload = ok;
      s.onerror = no;
      document.head.append(s);
    });
  }
  jsQR = window.jsQR;
}

async function startCamera() {
  const msg = $('#camMsg');
  msg.hidden = true;
  if (!navigator.mediaDevices?.getUserMedia) {
    msg.textContent = 'This browser can’t use the camera. Type the reference below instead.';
    msg.hidden = false;
    return;
  }
  try {
    await loadReader();
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    video.srcObject = stream;
    await video.play();
    $('#camera').classList.add('live');
    scanning = true;
    loop();
  } catch (ex) {
    msg.textContent = ex?.name === 'NotAllowedError'
      ? 'Camera access was blocked. Allow the camera for this site in the browser settings, then try again.'
      : 'Couldn’t start the camera. Type the reference below instead.';
    msg.hidden = false;
  }
}
function stopCamera() {
  scanning = false;
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  $('#camera').classList.remove('live');
}
$('#startCam').addEventListener('click', startCamera);
document.addEventListener('visibilitychange', () => document.hidden && stopCamera());

async function readFrame() {
  if (video.readyState < 2) return null;
  if (detector) {
    const [hit] = await detector.detect(video);
    return hit?.rawValue || null;
  }
  // jsQR: a downscaled frame keeps it fast on phones
  const scale = Math.min(1, 720 / Math.max(video.videoWidth, video.videoHeight));
  work.width = Math.round(video.videoWidth * scale);
  work.height = Math.round(video.videoHeight * scale);
  wctx.drawImage(video, 0, 0, work.width, work.height);
  const img = wctx.getImageData(0, 0, work.width, work.height);
  return jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' })?.data || null;
}

let lastCode = '';
let lastAt = 0;
async function loop() {
  if (!scanning) return;
  if (!busy && $('#sheet').hidden) {
    try {
      const code = await readFrame();
      if (code) {
        // the same code seen again shortly after is the same ticket still in front of the camera:
        // ignored for as long as it stays in view, and for 4 s after its result was closed
        const repeat = code === lastCode && Date.now() - lastAt < 4000;
        lastAt = Date.now();
        if (!repeat) {
          lastCode = code;
          navigator.vibrate?.(40);
          await lookup(code);
          lastAt = Date.now();
        }
      }
    } catch {}
  }
  setTimeout(() => requestAnimationFrame(loop), 120);
}

$('#manualForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const code = e.target.code.value.trim();
  if (code) lookup(code);
});

// ---------------------------------------------------------------- result
let current = null; // { code, data, pick:Set }
async function lookup(code) {
  busy = true;
  try {
    const data = await api('/api/scan/lookup', { code });
    current = { code, data, pick: new Set() };
    if (data.found) {
      const open = data.booking.tickets.filter((t) => !t.checkedIn).map((t) => t.key);
      // a scanned seat ticket checks in that seat; a typed reference offers every seat not yet in
      current.pick = new Set(data.scanned ? (open.includes(data.scanned) ? [data.scanned] : []) : open);
    }
    renderResult();
  } catch (ex) {
    current = { code, data: { found: false, message: ex.message }, pick: new Set() };
    renderResult();
  } finally {
    busy = false;
  }
}

function verdict(d) {
  if (!d.found) return { tone: 'bad', title: 'Not valid', text: d.message };
  const b = d.booking;
  if (b.status !== 'confirmed') {
    const why = { awaiting_payment: 'Not paid yet', pending_review: 'Payment not verified yet', rejected: 'Payment was not accepted', expired: 'Booking expired', cancelled: 'Booking cancelled' };
    return { tone: 'bad', title: why[b.status] || 'Not valid', text: 'Send the guest to the box office.' };
  }
  const forShow = $('#showPick').value;
  if (b.show && forShow && b.show.id !== forShow) {
    return { tone: 'bad', title: 'Wrong show', text: `This ticket is for ${b.show.label}, ${when(b.show.startsAt)}.` };
  }
  const t = d.scanned && b.tickets.find((x) => x.key === d.scanned);
  if (t?.checkedIn) return { tone: 'warn', title: 'Already checked in', text: `${t.short} was checked in at ${time(t.checkedIn.at)} by ${t.checkedIn.by}.` };
  if (!d.scanned && b.tickets.every((x) => x.checkedIn)) return { tone: 'warn', title: 'All checked in', text: 'Every ticket in this booking is already in.' };
  return { tone: 'ok', title: t ? `Valid · ${t.short}` : 'Booking found', text: t ? [t.zone, t.type].filter(Boolean).join(' · ') : 'Choose the seats to check in.' };
}

let plan = null;
function renderResult() {
  const { data: d, pick } = current;
  const v = verdict(d);
  const b = d.booking;
  const scanned = d.found && d.scanned ? b.tickets.find((t) => t.key === d.scanned) : null;
  const student = scanned && /student/i.test(scanned.type || '');
  const canCheck = d.found && b.status === 'confirmed' && v.tone !== 'bad';
  $('#result').innerHTML = `
    <div class="sc-verdict ${v.tone}">
      <span class="sc-icon">${v.tone === 'ok' ? '✓' : v.tone === 'warn' ? '!' : '✕'}</span>
      <div><b>${esc(v.title)}</b><span>${esc(v.text)}</span></div>
    </div>
    ${d.found ? `
      ${student && v.tone === 'ok' ? '<p class="sc-note">Student ticket: check their student ID (or a photo of it).</p>' : ''}
      <dl class="sc-facts">
        <div><dt>Guest</dt><dd>${esc(b.name)}</dd></div>
        <div><dt>Booking</dt><dd>${esc(b.ref)}</dd></div>
        ${b.show ? `<div class="wide"><dt>Show</dt><dd>${esc(b.show.label)} · ${esc(when(b.show.startsAt))}</dd></div>` : ''}
        ${scanned ? `<div class="wide"><dt>Seat</dt><dd>${esc(scanned.label)}${scanned.zone ? ` · ${esc(scanned.zone)}` : ''}</dd></div>` : ''}
      </dl>
      ${b.show?.layout ? '<svg class="plan sc-plan" id="scPlan" role="img" aria-label="Where the seat is"></svg>' : ''}
      <p class="mini-label sc-sub">${b.tickets.length} ticket${b.tickets.length === 1 ? '' : 's'} in this booking${canCheck ? ' · tap to choose' : ''}</p>
      <div class="sc-seats">${b.tickets.map((t) => `
        <button type="button" class="sc-seat${t.checkedIn ? ' in' : ''}${pick.has(t.key) ? ' on' : ''}${t.key === d.scanned ? ' scanned' : ''}" data-key="${esc(t.key)}" ${!canCheck || t.checkedIn ? 'disabled' : ''}>
          <b>${esc(t.short)}</b><span>${t.checkedIn ? `In ${esc(time(t.checkedIn.at))}` : esc(t.type || '')}</span>
        </button>`).join('')}</div>` : ''}
    <div class="sc-actions">
      ${canCheck && pick.size ? `<button type="button" class="btn-primary block" data-checkin>Check in ${pick.size === 1 ? [...pick][0] : `${pick.size} tickets`}</button>` : ''}
      ${d.found && scanned?.checkedIn ? `<button type="button" class="btn-ghost sm" data-undo>Undo check-in of ${esc(scanned.short)}</button>` : ''}
      <button type="button" class="btn-ghost block" data-next>${v.tone === 'ok' && pick.size ? 'Cancel' : 'Scan next'}</button>
    </div>`;
  $('#sheet').hidden = false;
  $('#sheet').className = `sc-sheet ${v.tone}`;

  // where the seat is: the venue plan with the scanned (or chosen) seat ringed
  const svg = $('#scPlan');
  if (svg) {
    plan = new SeatPlan(svg, { onPick: () => {} });
    plan.setLayout(getLayout(b.show.layout));
    const focus = scanned?.key || [...pick][0] || b.tickets[0]?.key;
    plan.update({ unavailable: new Set(), selected: new Set(b.tickets.map((t) => t.key)), current: focus });
  }
}

$('#result').addEventListener('click', async (e) => {
  const seat = e.target.closest('[data-key]');
  if (seat && !seat.disabled) {
    const k = seat.dataset.key;
    current.pick.has(k) ? current.pick.delete(k) : current.pick.add(k);
    return renderResult();
  }
  if (e.target.closest('[data-next]')) return closeResult();
  const btn = e.target.closest('[data-checkin], [data-undo]');
  if (!btn) return;
  btn.disabled = true;
  const undo = btn.hasAttribute('data-undo');
  try {
    const keys = undo ? [current.data.scanned] : [...current.pick];
    const data = await api('/api/scan/checkin', { code: current.code, keys, undo });
    current = { code: current.code, data, pick: new Set() };
    renderResult();
    if (!undo) {
      navigator.vibrate?.([30, 40, 30]);
      flash(`${keys.length === 1 ? keys[0] : keys.length + ' tickets'} checked in`);
      setTimeout(() => current?.data === data && closeResult(), 1400); // back to scanning
    }
  } catch (ex) {
    flash(ex.message, true);
    btn.disabled = false;
  }
});

function closeResult() {
  $('#sheet').hidden = true;
  current = null;
  lastAt = Date.now(); // the ticket just handled is probably still in front of the camera
}

function flash(text, bad = false) {
  const n = document.createElement('div');
  n.className = `sc-flash${bad ? ' bad' : ''}`;
  n.textContent = text;
  document.body.append(n);
  setTimeout(() => n.remove(), 1800);
}

// ---------------------------------------------------------------- start
api('/api/scan/me').then(({ username }) => (username ? showScanner(username) : showLogin())).catch(showLogin);
