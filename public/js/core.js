// Shared helpers for the public site: DOM, API, formatting (always in Sri Lanka time), storage, toasts.
export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const ic = (id, cls = 'ic') => `<svg class="${cls}"><use href="#i-${id}" /></svg>`;
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
export const finePointer = matchMedia('(hover: hover) and (pointer: fine)').matches;

export const state = {
  config: null,
  user: null,
  show: null, // the performance being booked
  selected: [],
  unavailable: [],
  booking: null,
  file: null,
  qty: 1,
  altCount: 0,
  view: null,
};

export const store = {
  get(k, fallback, s = localStorage) {
    try { return JSON.parse(s.getItem(k)) ?? fallback; } catch { return fallback; }
  },
  set(k, v, s = localStorage) {
    try { s.setItem(k, JSON.stringify(v)); } catch {}
  },
};

export async function api(path, opts = {}) {
  const isJson = opts.body && !(opts.body instanceof FormData);
  const res = await fetch(path, {
    ...opts,
    headers: { ...(isJson ? { 'Content-Type': 'application/json' } : {}), ...opts.headers },
    body: isJson ? JSON.stringify(opts.body) : opts.body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong. Please try again.'), { status: res.status, data });
  return data;
}

export const money = (n) => `${state.config?.settings.currency || 'LKR'} ${Number(n || 0).toLocaleString('en-LK', { maximumFractionDigits: 2 })}`;
export const TZ = 'Asia/Colombo';
export const fmt = (iso, o) => new Date(iso).toLocaleString('en-GB', { ...o, timeZone: TZ });
export const fmtDay = (iso) => new Date(iso).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: TZ });
export const fmtTime = (iso) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: TZ });
export const dayKey = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: TZ });
export const multiDay = (s) => s.endsAt && dayKey(s.endsAt) !== dayKey(s.startsAt);
export function fmtWhen(s) {
  if (!multiDay(s)) return `${fmtDay(s.startsAt)}, ${fmtTime(s.startsAt)}`;
  return `${fmt(s.startsAt, { weekday: 'short', day: 'numeric' })} – ${fmt(s.endsAt, { weekday: 'short', day: 'numeric', month: 'long' })}, from ${fmtTime(s.startsAt)}`;
}
export const fmtShow = (s) => (s ? `${s.full || s.title || s.label} · ${fmtWhen(s)}` : '—');
// "2026-12-04" (a calendar day) → "Fri 4 Dec"
export const fmtDate = (day, o = { weekday: 'short', day: 'numeric', month: 'short' }) => new Date(day + 'T12:00:00+05:30').toLocaleDateString('en-GB', { ...o, timeZone: TZ });
export const todayKey = () => dayKey(new Date().toISOString());
export const priceRange = (s) => (s.priceFrom == null ? 'Prices soon'
  : s.priceFrom === s.priceTo ? money(s.priceFrom) : `${money(s.priceFrom)} – ${Number(s.priceTo).toLocaleString('en-LK')}`);

export function dateTile(iso, cls = 'bk-date') {
  if (!iso) return `<span class="${cls}"><b>—</b></span>`;
  return `<span class="${cls}"><em>${fmt(iso, { month: 'short' })}</em><b>${fmt(iso, { day: 'numeric' })}</b></span>`;
}

export function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  $('#toasts').append(el);
  setTimeout(() => el.classList.add('out'), 3600);
  setTimeout(() => el.remove(), 4000);
}

// hash routes: #/, #/whats-on, #/event/<id>, #/seats, #/details, #/payment, #/done, #/track[/<ref>],
// #/hire, #/hire/status/<ref>, #/theatre, #/visit
export function go(path) {
  const hash = '#/' + String(path || '').replace(/^#?\/?/, '');
  if (location.hash === hash || (!location.hash && hash === '#/')) window.dispatchEvent(new HashChangeEvent('hashchange'));
  else location.hash = hash;
}

// A same-origin form post to PayHere's checkout (the server signs the fields)
export async function payOnline(kind, ref, key, btn) {
  btn?.classList.add('loading');
  try {
    const { action, fields } = await api('/api/pay/payhere/start', { method: 'POST', headers: key ? { 'X-Access-Key': key } : {}, body: { kind, ref } });
    const f = document.createElement('form');
    f.method = 'POST';
    f.action = action;
    for (const [k, v] of Object.entries(fields)) {
      const i = document.createElement('input');
      i.type = 'hidden';
      i.name = k;
      i.value = v;
      f.append(i);
    }
    document.body.append(f);
    f.submit();
  } catch (ex) {
    btn?.classList.remove('loading');
    toast(ex.message, 'err');
  }
}

// Upload a receipt file with progress; resolves with the server's JSON
export function uploadReceipt(url, file, key, onProgress) {
  return new Promise((ok, no) => {
    const fd = new FormData();
    fd.append('receipt', file);
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    if (key) xhr.setRequestHeader('X-Access-Key', key);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    xhr.onloadend = () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText); } catch {}
      if (xhr.status >= 200 && xhr.status < 300) ok(data);
      else no(Object.assign(new Error(data.error || 'Upload failed. Please check your connection and try again.'), { status: xhr.status, data }));
    };
    xhr.send(fd);
  });
}

// Resize an image file in the browser before upload (receipts and posters can be 10 MB phone photos)
export async function shrinkImage(file, maxSide = 1800, type = 'image/jpeg', q = 0.86) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return file;
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) return file;
  const s = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  if (s === 1 && file.size < 1.5e6) return file;
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * s);
  c.height = Math.round(bmp.height * s);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise((r) => c.toBlob(r, type, q));
  return blob ? new File([blob], file.name.replace(/\.\w+$/, '.jpg'), { type }) : file;
}

export const STATUS_TEXT = {
  awaiting_payment: 'Awaiting payment', pending_review: 'Payment being checked', confirmed: 'Confirmed',
  rejected: 'Receipt not accepted', expired: 'Hold expired', cancelled: 'Cancelled',
};
export const HIRE_STATUS_TEXT = {
  enquiry: 'Request received', quoted: 'Quote ready', confirmed: 'Confirmed', paid: 'Paid in full',
  declined: 'Not available', cancelled: 'Cancelled', expired: 'Hold expired',
};
