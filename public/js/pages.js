// What's on: the home page rail, the programme (list + calendar), an event's own page, the theatre and visit pages.
import { $, $$, esc, ic, state, fmt, fmtTime, fmtWhen, multiDay, dayKey, todayKey, priceRange, money, api } from './core.js';
import { dragRail, reveal } from './fx.js';

const eventOf = (id) => state.config.events.find((e) => e.id === id);
const showsOf = (eventId) => state.config.shows.filter((s) => s.eventId === eventId);
const art = (e) => e?.poster || e?.image || '/img/punchi/stage-from-stalls.webp';
// the theatre's own photos come in a small size too (posters don't)
const small = (src) => (/^\/img\/punchi\/[a-z-]+\.webp$/.test(src) ? src.replace(/\.webp$/, '-sm.webp') : src);

// the date span of an event's performances: "4–5 Dec" or "12 Dec"
function runDates(shows) {
  if (!shows.length) return '';
  const a = shows[0].startsAt, b = shows[shows.length - 1].endsAt || shows[shows.length - 1].startsAt;
  if (dayKey(a) === dayKey(b)) return fmt(a, { day: 'numeric', month: 'short' });
  const sameMonth = fmt(a, { month: 'short' }) === fmt(b, { month: 'short' });
  return sameMonth ? `${fmt(a, { day: 'numeric' })}–${fmt(b, { day: 'numeric', month: 'short' })}` : `${fmt(a, { day: 'numeric', month: 'short' })} – ${fmt(b, { day: 'numeric', month: 'short' })}`;
}
const eventPrice = (shows) => {
  const all = shows.flatMap((s) => [s.priceFrom, s.priceTo]).filter((p) => p != null);
  return all.length ? priceRange({ priceFrom: Math.min(...all), priceTo: Math.max(...all) }) : 'Prices soon';
};

function billCard(e, i = 0) {
  const shows = showsOf(e.id);
  const first = shows[0];
  return `
    <a class="bill" href="#/event/${encodeURIComponent(e.id)}" style="animation-delay:${i * 0.06}s" aria-label="${esc(e.title)}, ${esc(runDates(shows))}">
      <span class="bill-card">
        <img src="${esc(small(art(e)))}" alt="" loading="lazy" />
        <span class="bill-glare"></span>
        ${e.sample ? '<span class="bill-sample">Sample</span>' : ''}
        ${first ? `<span class="bill-stub"><em>${fmt(first.startsAt, { month: 'short' })}</em><b>${fmt(first.startsAt, { day: 'numeric' })}</b></span>` : ''}
        <span class="bill-body">
          <span class="bill-cat">${esc(e.category)}</span>
          <span class="bill-title">${esc(e.title)}</span>
          <span class="bill-meta">${esc(runDates(shows))} · ${shows.length} performance${shows.length === 1 ? '' : 's'} · ${esc(eventPrice(shows))}</span>
        </span>
      </span>
    </a>`;
}

export function renderHome() {
  const { events } = state.config;
  const rail = $('#homeRail');
  rail.innerHTML = events.length
    ? events.map(billCard).join('')
    : `<p class="rail-empty">The new season is being planned. Check back soon, or <a href="#/hire">hire the stage</a> for your own production.</p>`;
  dragRail(rail);
  // the next performance, in a card over the hero
  const next = state.config.shows[0];
  const hn = $('#heroNow');
  if (next) {
    const e = eventOf(next.eventId);
    hn.outerHTML = `<a class="hero-now" id="heroNow" href="#/event/${encodeURIComponent(next.eventId)}"><img src="${esc(small(art(e)))}" alt="" /><span><p class="kicker">Next on stage</p><b>${esc(next.title)}</b><span>${esc(fmt(next.startsAt, { weekday: 'short', day: 'numeric', month: 'short' }))} · ${esc(fmtTime(next.startsAt))}</span></span></a>`;
  }
}

// ---------------------------------------------------------------- the programme
let evFilter = 'All';
let evView = 'list';
export function renderEvents() {
  const { events } = state.config;
  const cats = ['All', ...new Set(events.map((e) => e.category))];
  $('#catFilter').innerHTML = cats.map((c) => `<button class="chip" type="button" role="tab" data-cat="${esc(c)}" aria-selected="${c === evFilter}">${esc(c)}</button>`).join('');
  $$('[data-evview]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.evview === evView)));
  $('#evList').hidden = evView !== 'list';
  $('#evCal').hidden = evView !== 'calendar';
  const shows = state.config.shows.filter((s) => evFilter === 'All' || eventOf(s.eventId)?.category === evFilter);
  if (evView === 'list') {
    $('#evList').innerHTML = shows.length ? shows.map((s, i) => perfRow(s, i)).join('') : `<p class="ev-empty">Nothing ${evFilter === 'All' ? '' : `in ${esc(evFilter)} `}on the programme yet. Check back soon.</p>`;
  } else renderCalendar(shows);
}
function leftText(s) {
  if (!s.onSale) return ['', 'Booking opens soon'];
  if (s.seatsLeft === 0) return ['out', 'Sold out'];
  const unit = s.seated ? 'seats' : 'places';
  return [s.seatsLeft < (s.seated ? 30 : 4) ? 'low' : '', `${s.seatsLeft} ${unit} left`];
}
function perfRow(s, i) {
  const e = eventOf(s.eventId) || {};
  const [cls, left] = leftText(s);
  const multi = multiDay(s);
  return `
    <a class="ev-row" href="#/event/${encodeURIComponent(s.eventId)}" style="animation: rise .6s var(--ease) both ${Math.min(i, 8) * 0.05}s">
      <span class="ev-date"><em>${fmt(s.startsAt, { weekday: 'short' })}</em><b>${fmt(s.startsAt, { day: 'numeric' })}</b><span>${fmt(s.startsAt, { month: 'short' })}${multi ? ` – ${fmt(s.endsAt, { day: 'numeric', month: 'short' })}` : ''}</span></span>
      <span class="ev-img"><img src="${esc(small(art(e)))}" alt="" loading="lazy" /></span>
      <span class="ev-info">
        <span class="kicker">${esc(e.category || '')}${s.label ? ` · ${esc(s.label)}` : ''}</span>
        <h3>${esc(s.title)}</h3>
        <p>${esc(e.summary || '')}</p>
        <span class="ev-tags"><span>${ic('clock')}${esc(fmtTime(s.startsAt))}${e.duration ? ` · ${esc(e.duration)}` : ''}</span>${e.language ? `<span>${ic('language')}${esc(e.language)}</span>` : ''}<span>${ic('ticket')}${esc(priceRange(s))}</span></span>
      </span>
      <span class="ev-go"><span class="ev-left ${cls}">${left}</span><b>${s.seated ? 'Choose seats' : 'Book places'} →</b></span>
    </a>`;
}
function renderCalendar(shows) {
  const box = $('#evCal');
  const today = todayKey();
  const months = [];
  const start = new Date(today + 'T12:00:00Z');
  start.setUTCDate(1);
  const last = shows.length ? dayKey(shows[shows.length - 1].startsAt) : today;
  for (let d = new Date(start); d.toISOString().slice(0, 7) <= last.slice(0, 7) || months.length < 2; d.setUTCMonth(d.getUTCMonth() + 1)) {
    months.push(d.toISOString().slice(0, 7));
    if (months.length >= 6) break;
  }
  const byDay = {};
  for (const s of shows) (byDay[dayKey(s.startsAt)] ??= []).push(s);
  box.innerHTML = months.map((m) => {
    const first = new Date(m + '-01T12:00:00Z');
    const lead = (first.getUTCDay() + 6) % 7;
    const days = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
    const cells = [];
    for (let i = 0; i < lead; i++) cells.push('<div class="cal-day blank"></div>');
    for (let d = 1; d <= days; d++) {
      const key = `${m}-${String(d).padStart(2, '0')}`;
      const list = byDay[key] || [];
      cells.push(`<div class="cal-day${key < today ? ' past' : ''}${key === today ? ' today' : ''}"><b>${d}</b>${list.map((s) => `<a class="cal-ev" href="#/event/${encodeURIComponent(s.eventId)}" data-tip="${esc(s.full)} · ${esc(fmtTime(s.startsAt))}">${esc(fmtTime(s.startsAt))} ${esc(s.title)}</a>`).join('')}</div>`);
    }
    return `<section class="cal-month"><h3>${first.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</h3><div class="cal-grid">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((x) => `<span class="cal-dow">${x}</span>`).join('')}${cells.join('')}</div></section>`;
  }).join('');
}
document.addEventListener('click', (e) => {
  const c = e.target.closest('[data-cat]');
  if (c) { evFilter = c.dataset.cat; renderEvents(); }
  const v = e.target.closest('[data-evview]');
  if (v) { evView = v.dataset.evview; renderEvents(); }
});

// ---------------------------------------------------------------- one event
export function renderEvent(id) {
  const e = eventOf(id);
  const box = $('#eventPage');
  if (!e) {
    box.innerHTML = `<div class="ev-empty"><p>This event isn’t on the programme any more.</p><a class="btn btn-primary" href="#/whats-on"><span>See what’s on</span></a></div>`;
    return;
  }
  const shows = showsOf(id);
  const seated = shows.filter((s) => s.seated);
  const zones = seated[0]?.zones || [];
  const priceTable = seated.length ? `
    <table class="price-table"><thead><tr><th>Where</th><th>Ticket</th><th>Price</th></tr></thead><tbody>
    ${zones.map((z) => {
      const prices = [...new Set(seated.map((s) => s.zones.find((x) => x.id === z.id)?.price).filter((p) => p != null))];
      const alts = [...new Set(seated.map((s) => s.zones.find((x) => x.id === z.id)?.altPrice).filter((p) => p != null))];
      const altLabel = seated.find((s) => s.altLabel)?.altLabel;
      return `<tr><td>${esc(z.name)}<small>${esc(z.hint || '')}</small></td><td>${esc(seated[0].ticketLabel || 'Standard')}${alts.length ? `<small>${esc(altLabel)}</small>` : ''}</td><td>${prices.length ? prices.map(money).join(' / ') : 'TBA'}${alts.length ? `<small>${alts.map(money).join(' / ')}</small>` : ''}</td></tr>`;
    }).join('')}</tbody></table>` : '';
  box.innerHTML = `
    <div class="ev-hero">
      <figure class="ev-poster">${e.sample ? '<span class="bill-sample">Sample listing</span>' : ''}<img src="${esc(art(e))}" alt="${esc(e.title)}" /></figure>
      <div class="ev-detail">
        <nav class="crumbs" aria-label="You are here"><a href="#/">${ic('home')}Home</a><a href="#/whats-on">What’s on</a><span aria-current="page">${esc(e.title)}</span></nav>
        <p class="kicker">${esc(e.category)}</p>
        <h1 class="ev-title" data-split>${esc(e.title)}</h1>
        ${e.company ? `<p class="ev-company">${esc(e.company)}</p>` : ''}
        <ul class="facts">
          ${e.duration ? `<li>${ic('clock')}${esc(e.duration)}</li>` : ''}
          ${e.language ? `<li>${ic('language')}${esc(e.language)}</li>` : ''}
          ${e.ageRating ? `<li>${ic('users')}${esc(e.ageRating)}</li>` : ''}
          <li>${ic('ticket')}${esc(eventPrice(shows))}</li>
        </ul>
        ${e.summary ? `<p class="lede">${esc(e.summary)}</p>` : ''}
        ${e.description ? e.description.split(/\n{2,}/).map((p) => `<p class="prose">${esc(p)}</p>`).join('') : ''}
        <h2 class="h-sec sm" style="margin-top:40px">Performances</h2>
        <div class="perfs">${shows.length ? shows.map((s) => {
          const [cls, left] = leftText(s);
          const can = s.onSale && s.seatsLeft > 0;
          return `<div class="perf">
            <span class="perf-date"><em>${fmt(s.startsAt, { weekday: 'short' })}</em><b>${fmt(s.startsAt, { day: 'numeric' })}</b><em>${fmt(s.startsAt, { month: 'short' })}</em></span>
            <span class="perf-info"><b>${esc(s.label || fmtTime(s.startsAt))}</b><span>${esc(fmtWhen(s))}</span><span class="ev-left ${cls}">${esc(left)} · ${esc(priceRange(s))}</span></span>
            ${can ? `<button class="btn btn-primary sm" type="button" data-book="${esc(s.id)}"><span>${s.seated ? 'Choose seats' : 'Book places'}</span>${ic('arrow')}</button>` : `<span class="status-pill">${esc(left)}</span>`}
          </div>`;
        }).join('') : '<p class="fine">Dates to be announced.</p>'}</div>
        ${priceTable ? `<h2 class="h-sec sm">Prices</h2>${priceTable}` : ''}
        ${shows.some((s) => s.note) ? shows.filter((s) => s.note).map((s) => `<p class="show-note"><b>${esc(s.label || fmt(s.startsAt, { day: 'numeric', month: 'short' }))}:</b> ${esc(s.note)}</p>`).join('') : ''}
        <p class="fine">${ic('pin')} ${esc(shows[0]?.venue || state.config.settings.brand)}, ${esc(state.config.settings.contact?.address || '')}</p>
      </div>
    </div>`;
  reveal(box);
}

// ---------------------------------------------------------------- theatre + visit
export function renderTheatre() {
  const url = state.config.settings.tour360;
  const slot = $('#tourSlot');
  if (url) {
    slot.hidden = false;
    if (!slot.firstChild) slot.innerHTML = `<iframe src="${esc(url)}" title="360° tour of the Punchi Theatre" loading="lazy" allow="fullscreen; gyroscope; accelerometer; xr-spatial-tracking" allowfullscreen></iframe>`;
    $('#tourText').textContent = 'Drag to look around the foyer, the hall and the stage.';
  }
}

export function bindContacts() {
  const c = state.config.settings.contact || {};
  const wa = String(c.whatsapp || '').replace(/\D/g, '').replace(/^0/, '94');
  const set = (id, href) => { const a = $(id); if (a) { a.href = href; a.hidden = !href; } };
  set('#ctPhone', c.phone ? `tel:${String(c.phone).replace(/[^\d+]/g, '')}` : '');
  set('#ctWhatsapp', wa ? `https://wa.me/${wa}` : '');
  set('#ctEmail', c.email ? `mailto:${c.email}` : '');
  set('#ctInstagram', c.instagram ? `https://www.instagram.com/${encodeURIComponent(c.instagram)}/` : '');
  set('#mapLink', c.mapUrl || '');
}

// Make sure every event's performances are known (the config only lists upcoming ones)
export async function refreshConfig() {
  state.config = { ...state.config, ...(await api('/api/config')) };
}
