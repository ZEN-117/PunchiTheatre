import { getLayout } from '/shared/layout.js';
import { initVenue } from '/admin/venue.js';
import { confirmBox, promptBox, themeFormChecks } from '/shared/dialog.js';

// the browser's grey "Please fill out this field" bubbles become messages in the house style
themeFormChecks();

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// The admin session lives in an HttpOnly cookie (scripts can't read it); we only track whether we're signed in.
let signedIn = false;
let settings = null;
let shows = [];
let venues = [];
let tab = 'overview';
let statusFilter = 'pending_review';
let openRef = null;
let mapSel = new Set();
// venue-hire, calendar, events and payments live in venue.js; it shares these helpers
const V = {};
let mapData = {};

const STATUS = {
  pending_review: 'Needs review',
  awaiting_payment: 'Awaiting payment',
  confirmed: 'Confirmed',
  rejected: 'Rejected',
  expired: 'Expired',
  cancelled: 'Cancelled',
};

function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  $('#toasts').append(el);
  setTimeout(() => el.remove(), 3000);
}

async function api(path, opts = {}) {
  const res = await fetch('/api/admin' + path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...opts.headers },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    showLogin();
    throw new Error('Please sign in again.');
  }
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

const money = (n) => `${settings?.currency || 'LKR'} ${Number(n || 0).toLocaleString('en-LK')}`;
const fmtDate = (iso) => new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Colombo' });
const ago = (iso) => {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return fmtDate(iso);
};
const venueOf = (show) => venues.find((v) => v.id === show?.venueId);
const layoutOfShow = (showId) => getLayout(venueOf(shows.find((s) => s.id === showId))?.layout);
const isSeatedShow = (showId) => !!venueOf(shows.find((s) => s.id === showId))?.layout;
// seats ("A1, A2") or places ("3 places") for a booking
const bookedText = (b) => (b.seats?.length ? seatText(b.showId, b.seats) : `${b.quantity} place${b.quantity === 1 ? '' : 's'}`);
const linesText = (lines) => (lines || []).map((l) => `${l.qty} × ${l.name} @ ${money(l.price)}`).join(' · ');
const seatText = (showId, ids) => {
  const L = layoutOfShow(showId).seatById;
  return ids.map((id) => L.get(id)?.label || id).join(', ');
};
const eventTitle = (s) => V.events?.().find((e) => e.id === s?.eventId)?.title || '';
const perfName = (s) => [eventTitle(s), s.label].filter(Boolean).join(' · ') || 'Performance';
const showName = (id) => {
  const s = shows.find((x) => x.id === id);
  return s ? `${perfName(s)} · ${fmtDate(s.startsAt)}` : id;
};
const pill = (st) => `<span class="pill p-${st}">${STATUS[st] || st}</span>`;

// ---------------------------------------------------------------- auth: two passes
// 1) shared site access (username + password)  2) personal admin account (email + password).
// First run: after pass 1 you create the first admin account instead of signing in.
const STEPS_UI = {
  gate: { form: '#gateForm', pass: 1, title: 'Box office', sub: 'Step 1 of 2: enter the box office username and password.' },
  login: { form: '#staffForm', pass: 2, title: 'Welcome back', sub: 'Step 2 of 2: sign in with your own admin account.' },
  setup: { form: '#setupForm', pass: 2, title: 'Create your account', sub: 'Step 2 of 2. First time here? Create the first admin account. You can add colleagues later in Settings.' },
};

function setStep(step) {
  if (step === 'in') return start();
  const ui = STEPS_UI[step] || STEPS_UI.gate;
  signedIn = false;
  $('#app').hidden = true;
  $('#login').hidden = false;
  for (const f of ['#gateForm', '#staffForm', '#setupForm']) {
    $(f).hidden = f !== ui.form;
    $('.err', $(f)).textContent = '';
  }
  $$('.passes li').forEach((li) => {
    li.classList.toggle('on', Number(li.dataset.pass) === ui.pass);
    li.classList.toggle('done', Number(li.dataset.pass) < ui.pass);
  });
  $('#loginTitle').textContent = ui.title;
  $('#loginSub').textContent = ui.sub;
  setTimeout(() => $('input', $(ui.form))?.focus(), 50);
}

async function loadStep() {
  try {
    const s = await fetch('/api/admin/state').then((r) => r.json());
    setStep(s.step);
  } catch {
    setStep('gate');
  }
}

async function postAuth(url, body) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Sign-in failed'), { data });
  return data;
}

function authForm(id, handler) {
  $(id).addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const err = $('.err', f);
    err.textContent = '';
    const btn = $('button[type=submit]', f);
    btn.disabled = true;
    try {
      const data = await handler(f);
      f.reset();
      $$('input', f).forEach((i) => i.name.toLowerCase().includes('password') || i.name === 'confirm' ? (i.type = 'password') : null);
      setStep(data.step);
    } catch (ex) {
      if (ex.data?.step) return setStep(ex.data.step); // pass 1 expired → back to step 1
      err.textContent = ex.message;
    } finally {
      btn.disabled = false;
    }
  });
}

authForm('#gateForm', (f) => postAuth('/api/admin/gate', { username: f.username.value, password: f.password.value }));
authForm('#staffForm', (f) => postAuth('/api/admin/login', { email: f.email.value, password: f.password.value }));
authForm('#setupForm', (f) => {
  if (f.password.value !== f.confirm.value) throw new Error('The two passwords don’t match.');
  return postAuth('/api/admin/setup', { email: f.email.value, password: f.password.value });
});
$('[data-restart]').addEventListener('click', () => signOut());

function showLogin() {
  loadStep();
}

async function signOut(everywhere = false) {
  try {
    await fetch(everywhere ? '/api/admin/logout-everywhere' : '/api/admin/logout', { method: 'POST' });
  } catch {}
  setStep('gate');
}
$('#logout').addEventListener('click', () => signOut());

// ---------------------------------------------------------------- tabs
function setTab(name) {
  tab = ['overview', 'bookings', 'hires', 'calendar', 'seatmap', 'shows', 'payments', 'customers', 'settings'].includes(name) ? name : 'overview';
  $$('.side nav a').forEach((a) => a.classList.toggle('on', a.dataset.tab === tab));
  $$('.tab').forEach((t) => t.classList.toggle('on', t.dataset.tab === tab));
  refresh();
}
window.addEventListener('hashchange', () => setTab(location.hash.slice(1)));

async function refresh() {
  try {
    if (tab === 'overview') await loadOverview();
    if (tab === 'bookings') await loadBookings();
    if (tab === 'seatmap') await loadSeatmap();
    if (tab === 'shows') await loadShowsTab();
    if (tab === 'hires') await V.loadHires();
    if (tab === 'calendar') await V.loadCalendar();
    if (tab === 'payments') await V.loadPayments();
    if (tab === 'customers') await loadCustomers();
    if (tab === 'settings') {
      fillSettings();
      V.fillHireRates();
      await loadStaff();
      await loadScanners();
    }
    await updateBadge();
  } catch (ex) {
    toast(ex.message, 'err');
  }
}

let lastPending = null;
async function updateBadge() {
  const { counts, hire } = await api('/overview');
  const n = counts.pending_review;
  const h = hire.counts.enquiry + hire.receipts;
  $('#navBadge').hidden = !n;
  $('#navBadge').textContent = n;
  $('#hireBadge').hidden = !h;
  $('#hireBadge').textContent = h;
  document.title = `${n + h ? `(${n + h}) ` : ''}Box Office · Punchi Theatre`;
  if (lastPending !== null && n + h > lastPending) toast(n + h - lastPending === 1 ? 'Something new to review' : `${n + h} things waiting for you`);
  lastPending = n + h;
}

// ---------------------------------------------------------------- overview
async function loadOverview() {
  const o = await api('/overview');
  const active = o.perShow.filter((s) => s.active);
  const sold = active.reduce((n, s) => n + s.seatsSold, 0);
  const capacity = active.reduce((n, s) => n + s.totalSeats, 0);
  const revenue = o.perShow.reduce((n, s) => n + s.revenue, 0);
  const pendingRev = o.perShow.reduce((n, s) => n + s.pendingRevenue, 0);
  $('#kpis').innerHTML = `
    <a class="kpi ${o.counts.pending_review ? 'alert' : ''}" href="#bookings" data-status="pending_review"><span>Receipts to review</span><b>${o.counts.pending_review}</b><small>${money(pendingRev)} waiting</small></a>
    <div class="kpi"><span>Confirmed revenue</span><b>${money(revenue)}</b><small>${o.counts.confirmed} ${o.counts.confirmed === 1 ? 'booking' : 'bookings'}</small></div>
    <div class="kpi"><span>Seats sold</span><b>${sold}</b><small>of ${capacity} across ${active.length} performance${active.length === 1 ? '' : 's'}</small></div>
    <a class="kpi" href="#bookings" data-status="awaiting_payment"><span>Awaiting payment</span><b>${o.counts.awaiting_payment}</b><small>holds that expire on their own</small></a>`;
  V.overviewExtras(o);
  $('#showStats').innerHTML = !o.perShow.length ? '<tbody><tr><td><span class="sub">No upcoming performances. Add one in Events.</span></td></tr></tbody>' : `
    <thead><tr><th>Performance</th><th>Sold</th><th class="hide-sm">Held</th><th class="hide-sm">Blocked</th><th>Fill</th><th class="num">Revenue</th></tr></thead>
    <tbody>${o.perShow.map((s) => {
      const soldPct = (s.seatsSold / s.totalSeats) * 100, heldPct = (s.seatsHeld / s.totalSeats) * 100;
      return `<tr>
        <td class="c-show"><b>${esc(s.full || s.label || 'Performance')}</b><span class="sub">${fmtDate(s.startsAt)} · ${esc(s.venue)}${s.active ? '' : ' · hidden'}</span></td>
        <td class="c-sold">${s.seatsSold}</td><td class="hide-sm">${s.seatsHeld}</td><td class="hide-sm">${s.blocked}</td>
        <td class="c-fill"><div class="bar"><i class="b-sold" style="width:${soldPct}%"></i><i class="b-held" style="width:${heldPct}%"></i></div><span class="sub">${Math.round(soldPct)}% sold</span></td>
        <td class="num c-rev">${money(s.revenue)}${s.pendingReview ? `<span class="sub">${s.pendingReview} to review</span>` : ''}</td>
      </tr>`;
    }).join('')}</tbody>`;
}
$('#kpis').addEventListener('click', (e) => {
  const k = e.target.closest('[data-status]');
  if (k) statusFilter = k.dataset.status;
});

// ---------------------------------------------------------------- bookings
async function loadBookings() {
  const [o, list] = await Promise.all([
    api('/overview'),
    api(`/bookings?${new URLSearchParams({ status: statusFilter, showId: $('#showFilter').value, q: $('#search').value })}`),
  ]);
  const order = ['pending_review', 'awaiting_payment', 'confirmed', 'rejected', 'expired', 'cancelled'];
  $('#statusTabs').innerHTML = order.map((st) => `
      <button data-st="${st}" class="${st === statusFilter ? 'on' : ''} ${st === 'pending_review' && o.counts[st] ? 'hot' : ''}">${STATUS[st]} <i>${o.counts[st]}</i></button>`).join('')
    + `<button data-st="" class="${statusFilter === '' ? 'on' : ''}">All</button>`;

  $('#bookingEmpty').hidden = list.length > 0;
  $('#bookingEmpty').textContent = statusFilter === 'pending_review' ? 'All caught up. No receipts waiting.' : 'No bookings match.';
  $('#bookingTable').innerHTML = list.length ? `
    <thead><tr><th>Ref</th><th>Customer</th><th class="hide-sm">Show</th><th>Seats</th><th class="num">Amount</th><th>Status</th><th class="hide-sm">Updated</th></tr></thead>
    <tbody>${list.map((b) => `
      <tr data-ref="${b.ref}">
        <td class="ref c-ref">${b.ref}</td>
        <td class="c-cust"><b>${esc(b.name)}</b><span class="sub">${esc(b.phone)}</span></td>
        <td class="hide-sm">${esc(showName(b.showId))}</td>
        <td class="c-seats">${esc(bookedText(b))}</td>
        <td class="num c-amt">${money(b.total)}</td>
        <td class="c-status">${pill(b.status)}</td>
        <td class="hide-sm"><span class="sub">${ago(b.history.at(-1).at)}</span></td>
      </tr>`).join('')}</tbody>` : '';
}
$('#statusTabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-st]');
  if (!b) return;
  statusFilter = b.dataset.st;
  loadBookings();
});
let searchT;
$('#search').addEventListener('input', () => {
  clearTimeout(searchT);
  searchT = setTimeout(loadBookings, 250);
});
$('#showFilter').addEventListener('change', loadBookings);
$('#bookingTable').addEventListener('click', (e) => {
  const tr = e.target.closest('[data-ref]');
  if (tr) openBooking(tr.dataset.ref);
});
$('#exportCsv').addEventListener('click', (e) => {
  e.preventDefault();
  window.open('/api/admin/export.csv'); // the admin cookie authorises it — no secrets in URLs
});

// ---------------------------------------------------------------- drawer
async function openBooking(ref) {
  openRef = ref;
  const b = await api(`/bookings/${ref}`);
  $('#dRef').textContent = b.ref;
  $('#dStatus').className = `pill p-${b.status}`;
  $('#dStatus').textContent = STATUS[b.status];
  const r = b.receipt;
  const rUrl = r ? `/api/admin/receipts/${encodeURIComponent(r.file)}` : '';
  const receipt = r
    ? `<div class="receipt">${r.mime === 'application/pdf' ? `<iframe src="${rUrl}" title="Receipt PDF"></iframe>` : `<a href="${rUrl}" target="_blank"><img src="${rUrl}" alt="Receipt for ${b.ref}" /></a>`}</div>
       <div class="receipt-meta"><span>${esc(r.originalName)} · ${(r.size / 1024).toFixed(0)} KB · ${ago(r.uploadedAt)}</span><a href="${rUrl}" target="_blank">Open full size ↗</a></div>`
    : `<div class="no-receipt">No receipt uploaded yet${b.holdExpiresAt ? ` · hold ends ${fmtDate(b.holdExpiresAt)}` : ''}</div>`;
  $('#dBody').innerHTML = `
    <div class="dl">
      <div class="wide"><span>Amount to match on the bank statement</span><b class="amount-big">${money(b.total)}</b></div>
      <div><span>Customer</span><b>${esc(b.name)}</b></div>
      <div><span>Phone</span><b><a href="tel:${esc(b.phone)}" style="color:inherit">${esc(b.phone)}</a></b></div>
      <div><span>Email</span><b>${esc(b.email || '—')}</b></div>
      <div><span>Tickets</span><b>${esc(linesText(b.lines))}</b></div>
      <div class="wide"><span>Account</span><b>${b.account ? `${esc(b.account.name)} · ${esc(b.account.email)}${b.account.google ? ' · Google' : ''}` : 'Guest (no account)'}</b></div>
      <div class="wide"><span>Show</span><b>${esc(showName(b.showId))}</b></div>
      <div class="wide"><span>${b.seats?.length ? 'Seats' : 'Places'}</span><b>${esc(bookedText(b))}</b></div>
      ${b.tickets?.length ? `<div class="wide"><span>Door check-in</span><b>${b.tickets.filter((t) => t.checkedIn).length} of ${b.tickets.length} in${b.tickets.some((t) => t.checkedIn) ? ` · ${b.tickets.filter((t) => t.checkedIn).map((t) => `${esc(t.short)} ${fmtDate(t.checkedIn)}`).join(', ')}` : ''}</b></div>` : ''}
      ${b.note ? `<div class="wide"><span>Customer note</span>${esc(b.note)}</div>` : ''}
    </div>
    <p class="section-t">Receipt</p>
    ${receipt}
    <p class="section-t">History</p>
    <ul class="history">${b.history.slice().reverse().map((h) => `<li><span><b>${STATUS[h.status] || h.status}</b> · ${h.by} · ${fmtDate(h.at)}${h.note ? `: ${esc(h.note)}` : ''}</span></li>`).join('')}</ul>`;

  const actions = [];
  if (b.status === 'pending_review' || b.status === 'awaiting_payment') {
    actions.push(`<button class="btn ok" data-act="confirmed">Confirm payment</button>`);
    if (b.status === 'pending_review') actions.push(`<button class="btn danger" data-act="rejected">Reject receipt</button>`);
    actions.push(`<button class="btn ghost" data-act="cancelled">Cancel booking</button>`);
  } else if (b.status === 'confirmed') {
    actions.push(`<button class="btn ghost" data-act="cancelled">Cancel &amp; release seats</button>`);
  } else {
    actions.push(`<button class="btn ghost" data-act="confirmed">Re-instate as confirmed</button>`);
  }
  $('#dActions').innerHTML = actions.join('');
  $('#dActions').onclick = null;
  $('#dBody').onclick = null;
  $('#drawer').classList.add('open');
  $('#drawer').setAttribute('aria-hidden', 'false');
  $('#scrim').hidden = false;
}

// shared by the venue-hire drawer
function openDrawer(title, status, cls) {
  openRef = null;
  $('#dRef').textContent = title;
  $('#dStatus').className = `pill ${cls || ''}`;
  $('#dStatus').textContent = status || '';
  $('#drawer').classList.add('open');
  $('#drawer').setAttribute('aria-hidden', 'false');
  $('#scrim').hidden = false;
  $('#dBody').scrollTop = 0;
}

function closeDrawer() {
  openRef = null;
  $('#drawer').classList.remove('open');
  $('#drawer').setAttribute('aria-hidden', 'true');
  $('#scrim').hidden = true;
}
$('#dClose').addEventListener('click', closeDrawer);
$('#scrim').addEventListener('click', closeDrawer);
document.addEventListener('keydown', (e) => e.key === 'Escape' && closeDrawer());

$('#dActions').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-act]');
  if (!btn || !openRef) return;
  const status = btn.dataset.act;
  let note = '';
  if (status === 'rejected') {
    note = await promptBox({ kicker: `Reject receipt · ${openRef}`, title: 'Why are you rejecting it?', message: 'The customer sees this reason and can upload a new receipt.', value: 'We could not match this transfer to our account.', confirm: 'Reject receipt', required: true });
    if (note === null) return;
  } else if (status === 'cancelled') {
    if (!(await confirmBox({ kicker: `Booking ${openRef}`, title: 'Cancel this booking?', message: 'Its seats go back on sale straight away, and the customer is told by email.', confirm: 'Cancel booking', cancel: 'Keep it', danger: true }))) return;
    note = 'Cancelled by admin';
  }
  btn.disabled = true;
  try {
    await api(`/bookings/${openRef}/status`, { method: 'POST', body: { status, note } });
    toast(status === 'confirmed' ? 'Payment confirmed. Seats are sold' : status === 'rejected' ? 'Receipt rejected. The customer can upload a new one' : 'Booking cancelled');
    closeDrawer();
    refresh();
  } catch (ex) {
    toast(ex.message, 'err');
    btn.disabled = false;
  }
});

// ---------------------------------------------------------------- seat map
function fillShowSelects() {
  const opts = shows.map((s) => `<option value="${s.id}">${esc(perfName(s))} · ${fmtDate(s.startsAt)}</option>`).join('');
  const keep = (sel, extra = '') => {
    const v = sel.value;
    sel.innerHTML = extra + opts;
    if ([...sel.options].some((o) => o.value === v)) sel.value = v;
  };
  keep($('#showFilter'), '<option value="">All performances</option>');
  keep($('#mapShow'));
}

async function loadSeatmap() {
  const showId = $('#mapShow').value || shows[0]?.id;
  if (!showId) return;
  mapData = await api(`/shows/${showId}/seatmap`);
  // legend and block/unblock only make sense on a seat plan
  $('.map-legend').hidden = $('#mapActions').hidden = !isSeatedShow(showId);
  if (!isSeatedShow(showId)) {
    // unseated events (workshop) have no plan — show how full they are instead
    const s = shows.find((x) => x.id === showId);
    const taken = (await api(`/bookings?showId=${encodeURIComponent(showId)}`))
      .filter((b) => ['awaiting_payment', 'pending_review', 'confirmed'].includes(b.status))
      .reduce((n, b) => n + b.quantity, 0);
    const grid = $('#seatmap');
    grid.style.width = grid.style.height = '';
    grid.innerHTML = `<p class="empty">No seat plan for this event. It sells unreserved places.<br><b>${taken} of ${s.totalSeats}</b> places taken (held or paid). Change the capacity in Shows.</p>`;
    mapSel.clear();
    return updateMapActions();
  }
  const layout = layoutOfShow(showId);
  // Drawn like the venue's own plan: back row on top, stage at the bottom, seat 1 on the left
  const U = 30;
  const gxs = layout.seats.map((s) => s.gx), gzs = layout.seats.map((s) => s.gz);
  const minGx = Math.min(...gxs) - 1.2, maxGx = Math.max(...gxs) + 1.2;
  const minGz = Math.min(...gzs), maxGz = Math.max(...gzs);
  const X = (gx) => (gx - minGx) * U;
  const Y = (gz) => (maxGz - gz) * U;
  const width = (maxGx - minGx + 1) * U;
  const height = Y(minGz) + U + 70;
  const grid = $('#seatmap');
  grid.style.width = `${width}px`;
  grid.style.height = `${height}px`;
  let html = '';
  for (const r of layout.rows) {
    html += `<span class="lbl" style="left:${X(r.minGx - 1.1)}px;top:${Y(r.gz)}px">${r.row}</span>`;
    html += `<span class="lbl" style="left:${X(r.maxGx + 1.1)}px;top:${Y(r.gz)}px">${r.row}</span>`;
  }
  for (const s of layout.seats) {
    const info = mapData[s.id];
    const st = info?.status || 'free';
    const title = info?.ref ? `${s.label} · ${info.ref} · ${info.name}` : `${s.label} · ${st === 'blocked' ? 'blocked' : 'free'}`;
    html += `<button class="seat s-${st} ${mapSel.has(s.id) ? 'sel' : ''}" data-seat="${s.id}" title="${esc(title)}" style="left:${X(s.gx)}px;top:${Y(s.gz)}px;--rot:${s.rot || 0}deg">${s.num}</button>`;
  }
  // the angled side block by the stage gets its own caption (its seat numbers repeat C18–19)
  const side = layout.seats.filter((s) => s.section === 'Side');
  if (side.length) {
    const gx = side.reduce((n, s) => n + s.gx, 0) / side.length;
    html += `<span class="sec" style="left:${X(gx) + 12}px;top:${Y(Math.min(...side.map((s) => s.gz))) + 34}px">SIDE</span>`;
  }
  // balcony caption in the gap before the first raised row
  const k = layout.rows.findIndex((r, i) => i > 0 && r.y - layout.rows[i - 1].y > 0.6);
  if (k > 0) {
    html += `<span class="sec" style="left:${width / 2}px;top:${(Y(layout.rows[k - 1].gz) + Y(layout.rows[k].gz)) / 2 + 4}px">BALCONY · ROWS I–L</span>`;
  }
  html += `<span class="stage" style="left:${width * 0.12}px;width:${width * 0.76}px;top:${Y(minGz) + U + 20}px">STAGE</span>`;
  grid.innerHTML = html;
  // shrink to fit smaller screens (never below 72% so seats stay tappable); centre whatever still overflows
  const wrap = grid.parentElement;
  const fit = Math.max(0.72, Math.min(1, (wrap.clientWidth - 4) / width));
  grid.style.zoom = fit < 1 ? fit : '';
  wrap.scrollLeft = (wrap.scrollWidth - wrap.clientWidth) / 2;
  updateMapActions();
}

function updateMapActions() {
  const sel = [...mapSel];
  $('#mapSelCount').textContent = sel.length ? `${sel.length} selected: ${seatText($('#mapShow').value, sel)}` : 'Select free or blocked seats to change them';
  $('#mapBlock').disabled = !sel.some((s) => !mapData[s]);
  $('#mapUnblock').disabled = !sel.some((s) => mapData[s]?.status === 'blocked');
}

$('#seatmap').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-seat]');
  if (!btn) return;
  const id = btn.dataset.seat;
  const info = mapData[id];
  if (info?.ref) return openBooking(info.ref);
  mapSel.has(id) ? mapSel.delete(id) : mapSel.add(id);
  btn.classList.toggle('sel');
  updateMapActions();
});
$('#mapShow').addEventListener('change', () => { mapSel.clear(); loadSeatmap(); });
$('#mapClear').addEventListener('click', () => { mapSel.clear(); loadSeatmap(); });
for (const [btn, blocked] of [['#mapBlock', true], ['#mapUnblock', false]]) {
  $(btn).addEventListener('click', async () => {
    try {
      await api(`/shows/${$('#mapShow').value}/block`, { method: 'POST', body: { seats: [...mapSel], blocked } });
      toast(blocked ? 'Seats blocked' : 'Seats released');
      mapSel.clear();
      loadSeatmap();
    } catch (ex) {
      toast(ex.message, 'err');
    }
  });
}

// ---------------------------------------------------------------- shows
// Date inputs are in Sri Lanka time (UTC+05:30, no daylight saving), whatever the admin's computer is set to.
const toLocalInput = (iso) => (iso ? new Date(Date.parse(iso) + 5.5 * 3600e3).toISOString().slice(0, 16) : '');
const fromLocalInput = (v) => (v ? `${v}:00+05:30` : null);

function venueOptions(selected) {
  return venues.map((v) => `<option value="${v.id}" ${v.id === selected ? 'selected' : ''}>${esc(v.name)}</option>`).join('');
}

async function loadShowsTab() {
  await V.loadEvents();
  await loadShows();
}
async function loadShows() {
  [shows, { venues }] = await Promise.all([api('/shows'), api('/venues')]);
  const evOpts = (sel) => (V.events() || []).map((e) => `<option value="${e.id}" ${e.id === sel ? 'selected' : ''}>${esc(e.title)}</option>`).join('');
  fillShowSelects();
  $('#addVenue').innerHTML = venueOptions(venues[0]?.id);
  // one card per show; fields wrap to the screen width
  $('#showTable').innerHTML = shows.map((s) => `
    <article class="card show-edit" data-id="${s.id}">
      <div class="se-head">
        <div class="se-name"><select data-f="eventId" aria-label="Event">${evOpts(s.eventId)}</select><input class="se-title" data-f="label" value="${esc(s.label)}" placeholder="Name (optional, e.g. Matinee)" aria-label="Performance name" /></div>
        <div class="se-actions">
          <span class="se-visible"><button class="switch ${s.active ? 'on' : ''}" data-f="active" aria-label="Show on the booking site" aria-pressed="${s.active}"></button>${s.active ? 'On the site' : 'Hidden'}</span>
          <button class="btn ghost sm" data-del>Delete</button>
        </div>
      </div>
      <div class="se-grid">
        <label>Venue<select data-f="venueId">${venueOptions(s.venueId)}</select></label>
        <label>Starts<input data-f="startsAt" type="datetime-local" value="${toLocalInput(s.startsAt)}" /></label>
        <label>Ends <small>multi-day only</small><input data-f="endsAt" type="datetime-local" value="${toLocalInput(s.endsAt)}" /></label>
        ${s.seated
          ? `<div class="se-fixed"><span>Seats</span><b>${s.totalSeats} <small>from the seat plan</small></b></div>`
          : `<label>Places<input data-f="capacity" type="number" min="1" max="5000" value="${s.capacity ?? ''}" /></label>`}
      </div>
      <div class="se-prices">
        <p class="se-sub">Prices (${esc(settings?.currency || 'LKR')}) <small>(leave blank to keep a zone off sale)</small></p>
        ${s.zones.map((z) => `
        <label>${esc(z.name)}${z.hint ? ` <small>${esc(z.hint)}</small>` : ''}<input data-zone="${z.id}" type="number" min="0" step="50" value="${s.prices[z.id] ?? ''}" placeholder="TBA" /></label>`).join('')}
      </div>
      ${s.seated ? `
      <div class="se-prices se-alt">
        <p class="se-sub">Second ticket type <small>(optional, e.g. General public next to Student. Blank name = one ticket type; blank price = not offered there)</small></p>
        <label>Name<input data-f="altLabel" value="${esc(s.altLabel || '')}" placeholder="e.g. General public" /></label>
        ${s.zones.map((z) => `
        <label>${esc(z.name)}<input data-altzone="${z.id}" type="number" min="0" step="50" value="${s.altPrices?.[z.id] ?? ''}" placeholder="—" /></label>`).join('')}
      </div>` : ''}
      <div class="se-grid se-text">
        <label>Ticket name<input data-f="ticketLabel" value="${esc(s.ticketLabel || '')}" placeholder="e.g. Student" /></label>
        <label class="se-note">Note for customers<input data-f="note" value="${esc(s.note || '')}" placeholder="Shown on the show card" /></label>
      </div>
    </article>`).join('');
  $('#venueTable').innerHTML = `
    <thead><tr><th>Name</th><th>City</th><th>Note shown on the seat map</th><th>Seat plan</th></tr></thead>
    <tbody>${venues.map((v) => `
      <tr data-venue="${v.id}">
        <td><input class="inline-input" data-v="name" value="${esc(v.name)}" /></td>
        <td><input class="inline-input" data-v="city" value="${esc(v.city)}" /></td>
        <td><input class="inline-input" data-v="note" value="${esc(v.note)}" placeholder="optional" /></td>
        <td><span class="sub">${!v.layout ? 'No seat plan: unreserved places' : v.layout === 'punchi' ? `Punchi Theatre box plan · ${getLayout(v.layout).total} seats` : `Generic hall · ${getLayout(v.layout).total} seats`}</span></td>
      </tr>`).join('')}</tbody>`;
}

$('#showTable').addEventListener('change', async (e) => {
  const input = e.target.closest('[data-f], [data-zone], [data-altzone]');
  const id = e.target.closest('[data-id]')?.dataset.id;
  if (!input || !id) return;
  const f = input.dataset.f;
  const price = input.value === '' ? null : Number(input.value);
  const body = input.dataset.zone ? { prices: { [input.dataset.zone]: price } }
    : input.dataset.altzone ? { altPrices: { [input.dataset.altzone]: price } }
    : f === 'startsAt' || f === 'endsAt' ? { [f]: fromLocalInput(input.value) }
    : { [f]: input.value };
  try {
    await api(`/shows/${id}`, { method: 'PUT', body });
    toast('Performance updated. Live on the website');
    if (f === 'venueId') return loadShows(); // zones change with the venue
    shows = await api('/shows');
    fillShowSelects();
  } catch (ex) {
    toast(ex.message, 'err');
    loadShows();
  }
});

$('#venueTable').addEventListener('change', async (e) => {
  const input = e.target.closest('[data-v]');
  const id = e.target.closest('[data-venue]')?.dataset.venue;
  if (!input || !id) return;
  try {
    await api(`/venues/${id}`, { method: 'PUT', body: { [input.dataset.v]: input.value } });
    toast('Venue updated');
    ({ venues } = await api('/venues'));
  } catch (ex) {
    toast(ex.message, 'err');
  }
});
$('#showTable').addEventListener('click', async (e) => {
  const id = e.target.closest('[data-id]')?.dataset.id;
  if (!id) return;
  try {
    if (e.target.closest('.switch')) {
      const s = shows.find((x) => x.id === id);
      await api(`/shows/${id}`, { method: 'PUT', body: { active: !s.active } });
      toast(s.active ? 'Hidden from the booking site' : 'Now on sale');
      loadShows();
    } else if (e.target.closest('[data-del]')) {
      if (!(await confirmBox({ title: 'Delete this performance?', message: 'It disappears from the site. This can’t be undone.', confirm: 'Delete', danger: true }))) return;
      await api(`/shows/${id}`, { method: 'DELETE' });
      toast('Performance deleted');
      loadShows();
    }
  } catch (ex) {
    toast(ex.message, 'err');
  }
});
$('#addShow').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  try {
    await api('/shows', {
      method: 'POST',
      body: {
        eventId: f.eventId.value, label: f.label.value, venueId: f.venueId.value,
        startsAt: fromLocalInput(f.startsAt.value), endsAt: fromLocalInput(f.endsAt.value),
        ...(f.capacity.value ? { capacity: Number(f.capacity.value) } : {}),
      },
    });
    f.reset();
    toast('Performance added. Set its prices below to put it on sale');
    V.loadEvents();
    loadShows();
  } catch (ex) {
    toast(ex.message, 'err');
  }
});

// ---------------------------------------------------------------- settings
function fillSettings() {
  const f = $('#settingsForm');
  for (const el of f.elements) {
    if (!el.name) continue;
    const v = el.name.split('.').reduce((o, k) => o?.[k], settings);
    if (el.type === 'checkbox') el.checked = !!v;
    else el.value = v ?? '';
  }
}
$('#settingsForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const body = {};
  for (const el of e.target.elements) {
    if (!el.name) continue;
    const [group, key] = el.name.split('.');
    const value = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Number(el.value) : el.value;
    if (key) (body[group] ??= {})[key] = value;
    else body[group] = value;
  }
  try {
    settings = await api('/settings', { method: 'PUT', body });
    toast('Settings saved. Live on the website');
  } catch (ex) {
    toast(ex.message, 'err');
  }
});

$('#logoutAll').addEventListener('click', async () => {
  if (await confirmBox({ title: 'Sign out everywhere?', message: 'Every browser signed in to the box office is signed out, including this one.', confirm: 'Sign out everywhere', danger: true })) signOut(true);
});

// ---------------------------------------------------------------- customers
let customers = [];
async function loadCustomers() {
  customers = await api('/customers');
  renderCustomers();
}

function renderCustomers() {
  const q = $('#customerSearch').value.trim().toLowerCase();
  const list = q ? customers.filter((c) => [c.name, c.email, c.phone].join(' ').toLowerCase().includes(q)) : customers;
  $('#customerEmpty').hidden = list.length > 0;
  $('#customerTable').innerHTML = list.length ? `
    <thead><tr><th>Customer</th><th class="hide-sm">Mobile</th><th>Sign-in</th><th class="num">Bookings</th><th class="num hide-sm">Paid</th><th class="hide-sm">Joined</th><th class="hide-sm">Last sign-in</th></tr></thead>
    <tbody>${list.map((c) => `
      <tr>
        <td><b>${esc(c.name)}</b><span class="sub">${esc(c.email)}</span></td>
        <td class="hide-sm">${esc(c.phone || '—')}</td>
        <td>${[c.hasPassword && 'Password', c.google && 'Google'].filter(Boolean).join(' + ')}</td>
        <td class="num">${c.bookings}${c.confirmed ? `<span class="sub">${c.confirmed} confirmed</span>` : ''}</td>
        <td class="num hide-sm">${money(c.spent)}</td>
        <td class="hide-sm"><span class="sub">${fmtDate(c.createdAt)}</span></td>
        <td class="hide-sm"><span class="sub">${ago(c.lastLoginAt)}</span></td>
      </tr>`).join('')}</tbody>` : '';
}
$('#customerSearch').addEventListener('input', renderCustomers);

// ---------------------------------------------------------------- admin accounts (step-2 sign-ins)
async function loadStaff() {
  const list = await api('/staff');
  $('#staffTable').innerHTML = `
    <thead><tr><th>Email</th><th class="hide-sm">Added</th><th class="hide-sm">Last sign-in</th><th></th></tr></thead>
    <tbody>${list.map((s) => `
      <tr data-staff="${s.id}">
        <td><b>${esc(s.email)}</b>${s.me ? ' <span class="pill p-confirmed">You</span>' : ''}</td>
        <td class="hide-sm"><span class="sub">${fmtDate(s.createdAt)}${s.createdBy && s.createdBy !== 'setup' ? ` · by ${esc(s.createdBy)}` : ''}</span></td>
        <td class="hide-sm"><span class="sub">${s.lastLoginAt ? ago(s.lastLoginAt) : 'Never'}</span></td>
        <td class="num">${s.me ? '' : '<button class="btn ghost sm" data-remove-staff>Remove</button>'}</td>
      </tr>`).join('')}</tbody>`;
}

$('#staffTable').addEventListener('click', async (e) => {
  const row = e.target.closest('[data-remove-staff]') && e.target.closest('[data-staff]');
  if (!row) return;
  const email = $('b', row).textContent;
  if (!(await confirmBox({ title: `Remove ${email}?`, message: 'They are signed out of the box office straight away.', confirm: 'Remove', danger: true }))) return;
  try {
    await api(`/staff/${row.dataset.staff}`, { method: 'DELETE' });
    toast(`${email} removed`);
    loadStaff();
  } catch (ex) {
    toast(ex.message, 'err');
  }
});

$('#addStaffForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  try {
    const s = await api('/staff', { method: 'POST', body: { email: f.email.value.trim(), password: f.password.value } });
    f.reset();
    toast(`${s.email} can now sign in (step 2) with that password`);
    loadStaff();
  } catch (ex) {
    toast(ex.message, 'err');
  }
});

// ---------------------------------------------------------------- door scanner staff
const scanUrl = `${location.origin}/scan`;
$('#scanLink').textContent = scanUrl;
$('#copyScanLink').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(scanUrl);
    toast('Scanner link copied. Send it to your door staff');
  } catch {
    await promptBox({ kicker: 'Door scanner', title: 'Copy this link', message: 'Send it to your door staff. They sign in with the username and password you give them.', value: scanUrl, confirm: 'Done', cancel: 'Close' });
  }
});

async function loadScanners() {
  const list = await api('/scanners');
  $('#scannerTable').innerHTML = list.length ? `
    <thead><tr><th>Username</th><th class="hide-sm">Added</th><th class="hide-sm">Last sign-in</th><th></th></tr></thead>
    <tbody>${list.map((s) => `
      <tr data-scanner="${s.id}">
        <td><b>${esc(s.username)}</b></td>
        <td class="hide-sm"><span class="sub">${fmtDate(s.createdAt)}${s.createdBy ? ` · by ${esc(s.createdBy)}` : ''}</span></td>
        <td class="hide-sm"><span class="sub">${s.lastLoginAt ? ago(s.lastLoginAt) : 'Never'}</span></td>
        <td class="num"><button class="btn ghost sm" data-reset-scanner>New password</button> <button class="btn ghost sm" data-remove-scanner>Remove</button></td>
      </tr>`).join('')}</tbody>` : '<tbody><tr><td><span class="sub">No door staff yet. Add one below.</span></td></tr></tbody>';
}

$('#scannerTable').addEventListener('click', async (e) => {
  const row = e.target.closest('[data-scanner]');
  if (!row) return;
  const name = $('b', row).textContent;
  try {
    if (e.target.closest('[data-remove-scanner]')) {
      if (!(await confirmBox({ title: `Remove ${name}?`, message: 'They are signed out of the door scanner straight away.', confirm: 'Remove', danger: true }))) return;
      await api(`/scanners/${row.dataset.scanner}`, { method: 'DELETE' });
      toast(`${name} removed`);
    } else if (e.target.closest('[data-reset-scanner]')) {
      const password = await promptBox({ kicker: `Door staff · ${name}`, title: 'Set a new password', message: 'At least 8 characters, with letters and a number. They will need to sign in again.', type: 'password', confirm: 'Set password', required: true, check: (v) => (v.length < 8 || !/[a-z]/i.test(v) || !/\d/.test(v) ? 'Use 8+ characters, with letters and a number.' : '') });
      if (!password) return;
      await api(`/scanners/${row.dataset.scanner}/password`, { method: 'POST', body: { password } });
      toast(`Password changed. ${name} must sign in again`);
    } else return;
    loadScanners();
  } catch (ex) {
    toast(ex.message, 'err');
  }
});

$('#addScannerForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  try {
    const s = await api('/scanners', { method: 'POST', body: { username: f.username.value.trim(), password: f.password.value } });
    f.reset();
    toast(`${s.username} can now sign in on the scanner page`);
    loadScanners();
  } catch (ex) {
    toast(ex.message, 'err');
  }
});

// Bookings: load the latest without leaving the page
$('#refreshBookings').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  btn.classList.add('spin');
  btn.disabled = true;
  try {
    await loadBookings();
    toast('Bookings up to date');
  } finally {
    btn.disabled = false;
    setTimeout(() => btn.classList.remove('spin'), 300);
  }
});

$('#myPasswordForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  try {
    await api('/staff/password', { method: 'POST', body: { currentPassword: f.currentPassword.value, newPassword: f.newPassword.value } });
    f.reset();
    toast('Password updated. Other devices were signed out');
  } catch (ex) {
    toast(ex.message, 'err');
  }
});

// ---------------------------------------------------------------- boot
async function start() {
  try {
    const cfg = await fetch('/api/config').then((r) => r.json());
    settings = cfg.settings;
    [shows, { venues }] = await Promise.all([api('/shows'), api('/venues')]);
    await V.loadEvents();
  } catch {
    return; // not signed in — api() has shown the login screen
  }
  signedIn = true;
  $('#login').hidden = true;
  $('#app').hidden = false;
  fetch('/api/admin/state').then((r) => r.json()).then((s) => ($('#whoami').textContent = s.email || 'Admin')).catch(() => {});
  fillShowSelects();
  setTab(location.hash.slice(1) || 'overview');
}

setInterval(() => {
  if (!signedIn || openRef) return;
  if (tab === 'overview' || tab === 'bookings' || tab === 'seatmap' || tab === 'hires') refresh();
}, 15000);

// ---------------------------------------------------------------- password visibility

document.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-toggle-pw]');
  if (!btn) return;
  const input = btn.parentElement.querySelector('input');
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  btn.setAttribute('aria-pressed', String(show));
  btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  input.focus();
});

// photos from phones are big: shrink before uploading posters
async function shrink(file, maxSide = 1600) {
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) return file;
  const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  if (k === 1 && file.size < 1.5e6) return file;
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.86));
  return blob ? new File([blob], 'poster.jpg', { type: 'image/jpeg' }) : file;
}

loadStep(); // dashboard if both passes are still valid, otherwise the right sign-in step

Object.assign(V, { $, $$, esc, api, toast, money, fmtDate, ago, openDrawer, closeDrawer, refresh, openBooking, shrink, settings: () => settings, loadShowsTab });
initVenue(V);
