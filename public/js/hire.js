// Venue hire: availability calendar (two sessions a day), packages and extras, a live estimate (the same maths
// as the server: shared/hire.js), the booking request, and the hirer's status page with quote and payments.
import { $, $$, esc, ic, state, store, api, money, fmtDate, todayKey, toast, go, payOnline, uploadReceipt, shrinkImage, HIRE_STATUS_TEXT } from './core.js';
import { estimate, slotsOf } from '../shared/hire.js';
import { validateName, validatePhone, validateEmailRequired } from '../shared/validate.js';
import { reveal, scrollToEl } from './fx.js';
import { confirmBox } from '../shared/dialog.js';

const H = () => state.config.settings.hire;
const req = { dates: [], packageId: null, addons: [] };
let cal = { month: null, data: null, loading: false };

const sessionName = (s) => H().sessions?.[s]?.name || s;
const sessionTime = (s) => H().sessions?.[s]?.time || '';
const pkgOf = (id) => H().packages.find((p) => p.id === id);

function remember(h) {
  const list = store.get('pt.hires', []).filter((x) => x.ref !== h.ref);
  list.unshift({ ref: h.ref, accessKey: h.accessKey, title: h.event?.title, first: h.dates?.[0]?.date });
  store.set('pt.hires', list.slice(0, 8));
}

// ---------------------------------------------------------------- page
export function renderHire() {
  const h = H();
  const per = (p) => (p.slot === 'full' ? 'per day' : 'per session');
  $('#packages').innerHTML = h.packages.map((p, i) => `
    <article class="pkg rv${i === 1 ? ' featured' : ''}">
      <span class="pk-time">${esc(p.slot === 'full' ? sessionTime('full') : `${sessionName('morning')} or ${sessionName('evening').toLowerCase()}`)}</span>
      <h3>${esc(p.name)}</h3>
      <span class="pk-price">${money(p.price)} <small>${per(p)}</small></span>
      <p>${esc(p.blurb || '')}</p>
      <ul>${(p.includes || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      <button class="btn ${i === 1 ? 'btn-primary' : 'btn-ghost'}" type="button" data-pick-pkg="${esc(p.id)}"><span>Choose ${esc(p.name.toLowerCase())}</span></button>
    </article>`).join('');
  $('#pkNote').textContent = `${h.multiDayFrom}+ dates together: ${h.multiDayDiscountPct}% off the venue. ${sessionName('morning')} ${sessionTime('morning')}, ${sessionName('evening').toLowerCase()} ${sessionTime('evening')}.`;
  $('#pkPick').innerHTML = h.packages.map((p) => `
    <label class="opt"><input type="radio" name="pkg" value="${esc(p.id)}" ${req.packageId === p.id ? 'checked' : ''} /><span><b>${esc(p.name)}</b><span>${esc(p.blurb || '')}</span></span><span class="opt-price">${money(p.price)}<small>${per(p)}</small></span></label>`).join('');
  $('#addons').innerHTML = h.addons.map((a) => `
    <label class="opt"><input type="checkbox" name="addon" value="${esc(a.id)}" ${req.addons.includes(a.id) ? 'checked' : ''} /><span><b>${esc(a.name)}</b></span><span class="opt-price">${a.unit === 'percent' ? `${a.price}%<small>of sales</small>` : `${money(a.price)}<small>per ${a.unit}</small>`}</span></label>`).join('');
  const binds = { depositPct: h.depositPct, pencilDays: h.pencilDays, balanceDays: h.balanceDaysBefore, hireTerms: h.terms };
  $$('.view-hire [data-bind]').forEach((el) => { if (el.dataset.bind in binds) el.textContent = binds[el.dataset.bind]; });
  prefill();
  if (!cal.month) cal.month = todayKey().slice(0, 7);
  loadCalendar();
  renderPicked();
  renderEstimate();
  reveal($('.view-hire'));
}

function prefill() {
  const f = $('#hireForm');
  const u = state.user;
  const saved = store.get('pt.contact', {});
  if (!f.name.value) f.name.value = u?.name || saved.name || '';
  if (!f.phone.value) f.phone.value = u?.phone || saved.phone || '';
  if (!f.email.value) f.email.value = u?.email || saved.email || '';
}

// ---------------------------------------------------------------- calendar
async function loadCalendar() {
  cal.loading = true;
  drawCalendar();
  try {
    cal.data = await api(`/api/calendar?from=${cal.month}&months=1`);
  } catch (ex) {
    toast(ex.message, 'err');
  }
  cal.loading = false;
  drawCalendar();
}
function sessionState(day, slot) {
  return cal.data?.days?.[day]?.[slot] || null; // null = free
}
function drawCalendar() {
  const box = $('#hireCal');
  const m = cal.month;
  const first = new Date(m + '-01T12:00:00Z');
  const lead = (first.getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const today = todayKey();
  const thisMonth = today.slice(0, 7);
  const cells = [];
  for (let i = 0; i < lead; i++) cells.push('<span class="hday blank"></span>');
  for (let d = 1; d <= days; d++) {
    const key = `${m}-${String(d).padStart(2, '0')}`;
    const past = key <= today;
    const st = ['morning', 'evening'].map((s) => sessionState(key, s));
    const full = st.every(Boolean);
    const picked = req.dates.some((x) => x.date === key);
    cells.push(`<button type="button" class="hday${picked ? ' picked' : ''}${key === today ? ' today' : ''}" data-day="${key}" ${past || (full && !picked) || cal.loading ? 'disabled' : ''} aria-pressed="${picked}" aria-label="${esc(fmtDate(key, { weekday: 'long', day: 'numeric', month: 'long' }))}: ${st.map((x, i) => `${i ? 'evening' : 'day'} ${x === 'pencil' ? 'on hold' : x || 'free'}`).join(', ')}">
      <span>${d}</span><span class="ss">${st.map((x) => `<i class="${x || ''}"></i>`).join('')}</span></button>`);
  }
  box.innerHTML = `
    <div class="hcal-nav">
      <button class="icon-btn" type="button" data-cal="-1" ${m <= thisMonth ? 'disabled' : ''} aria-label="Previous month">${ic('back')}</button>
      <b>${first.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</b>
      <button class="icon-btn" type="button" data-cal="1" aria-label="Next month">${ic('arrow')}</button>
    </div>
    <div class="hcal-grid">${['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((x) => `<span class="hcal-dow">${x}</span>`).join('')}${cells.join('')}</div>`;
}

function freeSessions(day) {
  return ['morning', 'evening'].filter((s) => !sessionState(day, s));
}
function toggleDay(day) {
  const i = req.dates.findIndex((x) => x.date === day);
  if (i >= 0) req.dates.splice(i, 1);
  else {
    const free = freeSessions(day);
    if (!free.length) return;
    const pkg = pkgOf(req.packageId);
    if (pkg?.slot === 'full' && free.length < 2) {
      toast('Only one session is free that day. Pick a single-session package for it.', 'err');
      return;
    }
    req.dates.push({ date: day, session: pkg?.slot === 'full' ? 'full' : free.includes('evening') ? 'evening' : 'morning' });
    req.dates.sort((a, b) => a.date.localeCompare(b.date));
  }
  drawCalendar();
  renderPicked();
  renderEstimate();
}

function renderPicked() {
  const box = $('#pickedDates');
  const pkg = pkgOf(req.packageId);
  if (!req.dates.length) {
    box.innerHTML = '<p class="fine">Tap a date to add it. Tap it again to remove it. Green bars are free sessions.</p>';
    return;
  }
  box.innerHTML = req.dates.map((d) => {
    const free = freeSessions(d.date);
    const opts = pkg?.slot === 'full' ? ['full'] : ['morning', 'evening'];
    return `<div class="pick-row"><b>${esc(fmtDate(d.date, { weekday: 'short', day: 'numeric', month: 'short' }))}</b>
      <span class="seg seg-sm" role="radiogroup" aria-label="Session">${opts.map((s) => `<button type="button" role="radio" data-sess="${d.date}|${s}" aria-selected="${d.session === s}" ${s !== 'full' && !free.includes(s) ? 'disabled' : ''} data-tip="${esc(sessionTime(s))}">${esc(sessionName(s))}</button>`).join('')}</span>
      <button class="icon-btn" type="button" data-unpick="${d.date}" aria-label="Remove this date">${ic('x')}</button></div>`;
  }).join('');
}

// sessions must match the package: full-day packages take whole days
function fitDatesToPackage() {
  const pkg = pkgOf(req.packageId);
  for (const d of req.dates) {
    const free = freeSessions(d.date);
    if (pkg?.slot === 'full') d.session = 'full';
    else if (d.session === 'full' || !free.includes(d.session)) d.session = free.includes('evening') ? 'evening' : 'morning';
  }
  if (pkg?.slot === 'full') {
    const before = req.dates.length;
    req.dates = req.dates.filter((d) => freeSessions(d.date).length === 2);
    if (req.dates.length < before) toast('Days with only one free session were removed for a full-day package.', 'err');
  }
}

function renderEstimate() {
  const est = estimate(H(), req);
  const lines = $('#estLines');
  if (!est.lines.length) {
    lines.innerHTML = `<p class="fine">${!req.dates.length ? 'Pick your dates' : 'Choose a package'} to see the price.</p>`;
    $('#estTotal').textContent = '—';
    $('#estDeposit').textContent = '—';
  } else {
    lines.innerHTML = est.lines.map((l) => `<div class="est-line${l.amount < 0 ? ' neg' : ''}"><span>${esc(l.name)}${l.qty > 1 ? `<small>${l.qty} × ${money(l.unit)}</small>` : ''}</span><b>${l.amount < 0 ? '−' : ''}${money(Math.abs(l.amount))}</b></div>`).join('');
    $('#estTotal').textContent = money(est.total);
    $('#estDeposit').textContent = money(est.deposit);
  }
  $('#estDepLabel').textContent = `Deposit to confirm (${H().depositPct}%)`;
  $('#estNotes').textContent = est.notes.join(' · ');
}

document.addEventListener('click', (e) => {
  if (!e.target.closest('.view-hire')) return;
  const day = e.target.closest('[data-day]');
  if (day && !day.disabled) return toggleDay(day.dataset.day);
  const nav = e.target.closest('[data-cal]');
  if (nav && !nav.disabled) {
    const d = new Date(cal.month + '-01T12:00:00Z');
    d.setUTCMonth(d.getUTCMonth() + Number(nav.dataset.cal));
    cal.month = d.toISOString().slice(0, 7);
    return loadCalendar();
  }
  const ss = e.target.closest('[data-sess]');
  if (ss && !ss.disabled) {
    const [date, session] = ss.dataset.sess.split('|');
    const d = req.dates.find((x) => x.date === date);
    if (d) d.session = session;
    renderPicked();
    return renderEstimate();
  }
  const un = e.target.closest('[data-unpick]');
  if (un) return toggleDay(un.dataset.unpick);
  const pk = e.target.closest('[data-pick-pkg]');
  if (pk) {
    req.packageId = pk.dataset.pickPkg;
    $$('#pkPick input').forEach((i) => (i.checked = i.value === req.packageId));
    fitDatesToPackage();
    renderPicked();
    renderEstimate();
    drawCalendar();
    scrollToEl($('#hireBuilder'));
  }
});
document.addEventListener('change', (e) => {
  if (e.target.name === 'pkg' && e.target.closest('#pkPick')) {
    req.packageId = e.target.value;
    fitDatesToPackage();
    renderPicked();
    drawCalendar();
    renderEstimate();
  }
  if (e.target.name === 'addon' && e.target.closest('#addons')) {
    req.addons = $$('#addons input:checked').map((i) => i.value);
    renderEstimate();
  }
});

$('#btnHire').addEventListener('click', async () => {
  const f = $('#hireForm');
  const err = $('#hireError');
  err.textContent = '';
  const problems = [
    [!req.dates.length, 'Pick at least one date.', '[data-cue="1"]'],
    [!req.packageId, 'Choose a package.', '[data-cue="2"]'],
    [!f.title.value.trim(), 'Give your event a working title.', f.title],
    [validateName(f.name.value), validateName(f.name.value), f.name],
    [validatePhone(f.phone.value), validatePhone(f.phone.value), f.phone],
    [validateEmailRequired(f.email.value), validateEmailRequired(f.email.value), f.email],
  ].find(([bad]) => bad);
  if (problems) {
    err.textContent = problems[1];
    const target = typeof problems[2] === 'string' ? $(problems[2]) : problems[2];
    scrollToEl(target, -120);
    if (target?.focus && target.tagName === 'INPUT') setTimeout(() => target.focus({ preventScroll: true }), 600);
    return;
  }
  const btn = $('#btnHire');
  btn.classList.add('loading');
  store.set('pt.contact', { name: f.name.value.trim(), phone: f.phone.value.trim(), email: f.email.value.trim() });
  try {
    const h = await api('/api/hire', {
      method: 'POST',
      body: {
        dates: req.dates, packageId: req.packageId, addons: req.addons, techNotes: f.techNotes.value,
        contact: { name: f.name.value, org: f.org.value, phone: f.phone.value, email: f.email.value },
        event: { title: f.title.value, type: f.type.value, audience: f.audience.value, description: f.description.value, sellOnSite: f.sellOnSite.checked },
      },
    });
    remember(h);
    req.dates = [];
    toast('Request sent. Your dates are pencilled in.', 'ok');
    go(`hire/status/${h.ref}`);
  } catch (ex) {
    err.textContent = ex.message;
    if (ex.status === 409) loadCalendar();
  } finally {
    btn.classList.remove('loading');
  }
});

// ---------------------------------------------------------------- status page
export async function renderHireStatus(ref) {
  const box = $('#hireStatus');
  const known = store.get('pt.hires', []).find((x) => x.ref === ref);
  // a link from one of our emails carries the hire's private key (#/hire/status/PH-…?key=…)
  const linkKey = new URLSearchParams(location.hash.split('?')[1] || '').get('key');
  const key = linkKey || known?.accessKey;
  box.innerHTML = '<div class="hs"><div class="bk-skel"></div><div class="bk-skel"></div></div>';
  try {
    const h = await api(`/api/hire/${encodeURIComponent(ref)}`, { headers: key ? { 'X-Access-Key': key } : {} });
    if (linkKey && !known) remember({ ...h, accessKey: linkKey });
    drawStatus({ ...h, accessKey: key });
  } catch (ex) {
    box.innerHTML = `<div class="hs"><div class="hs-top"><h1>We couldn’t open that booking</h1><p class="prose">${esc(ex.message)}. Find it in <a href="#/track">My bookings</a> with its reference and your mobile number.</p></div></div>`;
  }
}

function drawStatus(h) {
  const box = $('#hireStatus');
  const lines = h.quote?.lines || h.estimate.lines;
  const pk = pkgOf(h.packageId);
  const due = h.due;
  const steps = [['Request', true], ['Quote', ['quoted', 'confirmed', 'paid'].includes(h.status)], ['Deposit', ['confirmed', 'paid'].includes(h.status)], ['Paid', h.status === 'paid']];
  const ended = ['declined', 'cancelled', 'expired'].includes(h.status);
  const canPayCard = state.config.payments?.payhere;
  let action = '';
  if (h.status === 'enquiry') {
    action = `<div class="bk-callout">${ic('clock')}<p><b>Your dates are pencilled in</b>We’re preparing your quote and will contact you on ${esc(h.contact.phone)} or ${esc(h.contact.email)}. No payment is needed yet.</p></div>`;
  } else if (due && due.amount > 0) {
    action = due.pending
      ? `<div class="bk-callout">${ic('clock')}<p><b>Receipt received</b>Our box office is checking your ${esc(due.part)} payment.</p></div>`
      : `<div class="hs-due">
          <p class="kicker">${due.part === 'deposit' ? 'Deposit to confirm your dates' : 'Balance due'}${due.dueBy ? ` · by ${esc(fmtDate(due.dueBy.slice(0, 10), { day: 'numeric', month: 'long' }))}` : ''}</p>
          <b class="big">${money(due.amount)}</b>
          <div class="hero-cta">
            ${canPayCard ? `<button class="btn btn-primary" type="button" data-hpay="card"><span>Pay by card</span>${ic('card')}</button>` : ''}
            <button class="btn ${canPayCard ? 'btn-ghost' : 'btn-primary'}" type="button" data-hpay="bank"><span>Bank transfer</span>${ic('bank')}</button>
          </div>
          <div class="hs-bank" hidden>
            <dl class="bank">${bankRows()}<div><dt>Reference</dt><dd>${esc(h.ref)}</dd></div></dl>
            <div class="drop" tabindex="0" role="button" aria-label="Upload your receipt"><input type="file" accept="image/*,application/pdf" hidden /><div class="drop-empty">${ic('upload')}<p><b>Upload your receipt</b><br /><span>JPG, PNG or PDF</span></p></div><div class="progress"><i></i></div></div>
          </div>
        </div>`;
  } else if (h.status === 'paid') {
    action = `<div class="bk-callout">${ic('check')}<p><b>Paid in full. See you on stage.</b>Our technical team will be in touch about your get-in.</p></div>`;
  } else if (ended) {
    action = `<div class="bk-callout bad">${ic('x')}<p><b>${esc(HIRE_STATUS_TEXT[h.status])}</b>${h.status === 'expired' ? 'The deposit wasn’t received in time, so the dates were released.' : 'These dates are no longer held.'}</p></div><a class="btn btn-primary" href="#/hire"><span>Check other dates</span></a>`;
  }
  box.innerHTML = `
    <div class="hs">
      <div class="hs-top">
        <a class="back" href="#/track">${ic('back')}<span>My bookings</span></a>
        <p class="kicker">Venue hire · ${esc(h.ref)}</p>
        <h1>${esc(h.event.title)}</h1>
        <p class="prose">${esc(pk?.name || '')} · ${h.dates.map((d) => `${fmtDate(d.date)} (${sessionName(d.session).toLowerCase()})`).join(', ')}</p>
        <span class="status-pill st-${h.status}">${esc(HIRE_STATUS_TEXT[h.status] || h.status)}</span>
      </div>
      ${ended ? '' : `<ol class="bk-steps">${steps.map(([t, d], i) => `<li class="${d ? 'done' : ''}"><i>${d ? ic('check') : i + 1}</i><span>${t}</span></li>`).join('')}</ol>`}
      ${action}
      <div class="hs-top">
        <p class="kicker">${h.quote ? 'Your quote' : 'Estimate'}</p>
        <table class="hs-lines"><tbody>
          ${lines.map((l) => `<tr><td>${esc(l.name)}${l.qty > 1 ? ` <span class="fine">× ${l.qty}</span>` : ''}</td><td>${l.amount < 0 ? '−' : ''}${money(Math.abs(l.amount))}</td></tr>`).join('')}
          <tr class="tot"><td>Total</td><td>${money(h.total)}</td></tr>
          ${h.paid ? `<tr><td>Paid so far</td><td>${money(h.paid)}</td></tr>` : ''}
        </tbody></table>
        ${h.quote?.notes ? `<p class="show-note">${esc(h.quote.notes)}</p>` : ''}
        ${(h.estimate.notes || []).map((n) => `<p class="fine">${esc(n)}</p>`).join('')}
      </div>
      <div class="hs-top">
        <p class="kicker">History</p>
        <ol class="timeline">${h.history.map((x) => `<li><b>${esc(HIRE_STATUS_TEXT[x.status] || x.status)}</b> · ${esc(new Date(x.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Colombo' }))}${x.note ? `<br />${esc(x.note)}` : ''}</li>`).join('')}</ol>
        ${['enquiry', 'quoted'].includes(h.status) && !h.payments.some((p) => p.status !== 'rejected') ? `<button class="btn btn-ghost sm danger" type="button" data-hcancel><span>Cancel this request</span></button>` : ''}
      </div>
    </div>`;
  box.onclick = async (e) => {
    const pay = e.target.closest('[data-hpay]');
    if (pay?.dataset.hpay === 'card') return payOnline('hire', h.ref, h.accessKey, pay);
    if (pay?.dataset.hpay === 'bank') { $('.hs-bank', box).hidden = false; return; }
    const drop = e.target.closest('.drop');
    if (drop) return $('input', drop).click();
    if (e.target.closest('[data-hcancel]')) {
      if (!(await confirmBox({ kicker: `Venue hire · ${h.ref}`, title: 'Cancel this request?', message: 'Your dates are released for others to book.', confirm: 'Cancel request', cancel: 'Keep it', danger: true }))) return;
      try {
        await api(`/api/hire/${h.ref}/cancel`, { method: 'POST', headers: h.accessKey ? { 'X-Access-Key': h.accessKey } : {} });
        toast('Request cancelled');
        renderHireStatus(h.ref);
      } catch (ex) { toast(ex.message, 'err'); }
    }
  };
  const input = $('.hs-bank input', box);
  input?.addEventListener('change', async () => {
    const file = input.files[0];
    if (!file) return;
    const bar = $('.hs-bank .progress i', box);
    try {
      await uploadReceipt(`/api/hire/${h.ref}/receipt`, await shrinkImage(file), h.accessKey, (p) => (bar.style.width = `${p * 100}%`));
      toast('Receipt sent. We’ll confirm shortly.', 'ok');
      renderHireStatus(h.ref);
    } catch (ex) {
      toast(ex.message, 'err');
    }
  });
}

function bankRows() {
  const b = state.config.settings.bank || {};
  return [['Bank', b.bankName], ['Account name', b.accountName], ['Account number', b.accountNumber], ['Branch', b.branch]]
    .filter(([, v]) => v).map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}${k === 'Account number' ? `<button class="copy" type="button" data-copy="${esc(v)}" aria-label="Copy">${ic('copy')}</button>` : ''}</dd></div>`).join('');
}

// ---------------------------------------------------------------- list (My bookings → Venue hire)
export async function renderHireList() {
  const box = $('#hireList');
  const local = store.get('pt.hires', []);
  let list = [];
  if (state.user) {
    try { list = await api('/api/me/hires'); } catch {}
  }
  const seen = new Set(list.map((h) => h.ref));
  const rows = [
    ...list.map((h) => ({ ref: h.ref, key: h.accessKey, title: h.event.title, first: h.dates[0]?.date, status: h.status, total: h.total })),
    ...local.filter((h) => !seen.has(h.ref)).map((h) => ({ ref: h.ref, key: h.accessKey, title: h.title, first: h.first, status: null })),
  ];
  box.innerHTML = rows.length ? rows.map((h, i) => `
    <a class="bk-card hire-card" href="#/hire/status/${encodeURIComponent(h.ref)}" style="--i:${i}">
      ${h.first ? `<span class="bk-date"><em>${esc(fmtDate(h.first, { month: 'short' }))}</em><b>${esc(fmtDate(h.first, { day: 'numeric' }))}</b></span>` : '<span class="bk-date"><b>—</b></span>'}
      <span class="bk-body"><span class="bk-title">${esc(h.title || 'Venue hire')}</span><span class="bk-meta">${esc(h.ref)}</span></span>
      <span class="bk-side">${h.status ? `<span class="status-pill st-${h.status}">${esc(HIRE_STATUS_TEXT[h.status])}</span>` : ''}${h.total ? `<b class="bk-total">${money(h.total)}</b>` : ''}</span>
      <span class="bk-go">${ic('arrow')}</span>
    </a>`).join('')
    : `<div class="bk-empty">${ic('calendar')}<p><b>No hire requests yet</b>Planning a show? Check which dates are free.</p><a class="btn btn-primary" href="#/hire"><span>Hire the stage</span></a></div>`;
}

export async function trackHire(ref, phone) {
  const h = await api('/api/hire/track', { method: 'POST', body: { ref, phone } });
  remember(h);
  go(`hire/status/${h.ref}`);
}
