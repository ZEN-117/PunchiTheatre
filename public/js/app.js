// Punchi Theatre: router, the 3D hall's role on each page, the ticket flow (seats → details → payment → done),
// My bookings with seat tickets, accounts, and the "house lights" theme switch.
import { $, $$, esc, ic, state, store, api, money, fmt, fmtTime, fmtWhen, fmtShow, dateTile, toast, go, calm, finePointer, payOnline, uploadReceipt, shrinkImage, STATUS_TEXT } from './core.js';
import { initScroll, initPointer, initScrollFx, reveal, prepHero, scrollTop, scrollToEl, lockScroll, wipe, initStory, initCursor, initTips, initFindView, layoutPins, buildChapters } from './fx.js';
import { renderHome, renderEvents, renderEvent, renderTheatre, bindContacts } from './pages.js';
import { renderHire, renderHireStatus, renderHireList, trackHire } from './hire.js';
import { SeatPlan } from './minimap.js';
import { drawSeatTicket, ticketsPdf, canvasBlob, saveBlob } from './tickets.js';
import { getLayout } from '../shared/layout.js';
import { validateName, validatePhone, validateEmail, validateEmailRequired, validatePassword, validateNote, formatPhone } from '../shared/validate.js';
import { seatView, VIEW_KEY, VIEW_COLOR } from '../shared/stage.js';

// ---------------------------------------------------------------- flow storage
function saveFlow() {
  store.set('pt.flow', { showId: state.show?.id, selected: state.selected, qty: state.qty, altCount: state.altCount, booking: state.booking }, sessionStorage);
}
function rememberBooking(b) {
  const list = store.get('pt.bookings', []).filter((x) => x.ref !== b.ref);
  list.unshift({ ref: b.ref, accessKey: b.accessKey, showId: b.showId, seats: b.seats, quantity: b.quantity, startsAt: b.show?.startsAt, label: b.show?.full || b.show?.title });
  store.set('pt.bookings', list.slice(0, 8));
}

const layoutOf = (show) => getLayout(show?.layout);
const seatLabel = (id, show = state.show) => {
  const s = layoutOf(show).seatById.get(id);
  return s ? `${s.section ? s.section + ' · ' : ''}Row ${s.row} · Seat ${s.num}` : id;
};
const shortSeat = (id, show = state.show) => layoutOf(show).seatById.get(id)?.label || id;
const sortSeats = (ids, show = state.show) => {
  const L = layoutOf(show).seatById;
  return [...ids].sort((a, b) => (L.get(a)?.gz ?? 0) - (L.get(b)?.gz ?? 0) || (L.get(a)?.gx ?? 0) - (L.get(b)?.gx ?? 0));
};
const zoneOf = (id, show = state.show) => layoutOf(show).seatById.get(id)?.zone;
const zoneInfo = (zoneId, show = state.show) => show?.zones.find((z) => z.id === zoneId);
const seatPrice = (id, show = state.show) => zoneInfo(zoneOf(id, show), show)?.price ?? 0;
const altEligible = (show = state.show) => (show?.altLabel ? sortSeats(state.selected, show).filter((id) => zoneInfo(zoneOf(id, show), show)?.altPrice != null) : []);
// price lines from the selection; the second ticket type goes to the first `altCount` eligible seats (as on the server)
function ticketLines() {
  const show = state.show;
  if (!show) return [];
  if (!show.seated) {
    const z = show.zones[0];
    return [{ zone: z.id, name: show.ticketLabel || 'Place', qty: state.qty, price: z.price ?? 0 }];
  }
  const eligible = altEligible(show);
  state.altCount = Math.max(0, Math.min(state.altCount || 0, eligible.length));
  const altSeats = new Set(eligible.slice(0, state.altCount));
  const name = (z, type) => (show.altLabel ? `${z.name} · ${type}` : z.name);
  return show.zones.flatMap((z) => {
    const inZone = state.selected.filter((id) => zoneOf(id) === z.id);
    const nA = inZone.filter((id) => altSeats.has(id)).length;
    return [
      { zone: z.id, name: name(z, show.ticketLabel || 'Standard'), qty: inZone.length - nA, price: z.price ?? 0 },
      { zone: z.id, name: name(z, show.altLabel), qty: nA, price: z.altPrice ?? 0 },
    ];
  }).filter((l) => l.qty);
}
const zonePriceText = (z, show = state.show) => (z.price == null ? 'TBA' : money(z.price)) + (show?.altLabel && z.altPrice != null ? ` · ${show.altLabel} ${money(z.altPrice)}` : '');
const linesTotal = (lines) => lines.reduce((n, l) => n + l.qty * l.price, 0);
const linesText = (lines) => (lines || []).map((l) => `${l.qty} × ${l.name}`).join(' · ');
const bookedText = (b) => (b.show?.seated === false || !b.seats?.length ? `${b.quantity} ${b.quantity === 1 ? 'place' : 'places'}` : sortSeats(b.seats, b.show).map((id) => shortSeat(id, b.show)).join(', '));
// The seat map colours chairs by how good the view is (Best → Good); each tier is one price zone, plus the side seats
const ZONE_NAME = { front: 'Front rows', downstairs: 'Downstairs', balcony: 'Balcony' };
const HALL = { layout: 'punchi' }; // the theatre's own seating, for the free preview (no show)
let previewing = false; // the free 3D preview (#/seats/preview): no show, no booking
function previewLegend() {
  const first = {};
  for (const s of layoutOf(HALL).seats) first[seatView(s).view] ??= s;
  return ['Best', 'Excellent', 'Good', 'Side view'].filter((v) => first[v]).map((v) =>
    `<span><i style="background:${VIEW_COLOR[VIEW_KEY[v]]}"></i><b>${esc(v)}</b><em>${esc(v === 'Side view' ? 'Angled, by the stage' : ZONE_NAME[first[v].zone] || '')}</em></span>`).join('');
}
function tierLegend(show) {
  const seats = layoutOf(show).seats;
  const rows = show.zones.map((z) => {
    const s = seats.find((x) => x.zone === z.id && !x.section);
    const view = s ? seatView(s).view : 'Good';
    return `<span><i style="background:${VIEW_COLOR[VIEW_KEY[view]]}"></i><b>${esc(view)}</b><em>${esc(z.name)}</em>${esc(zonePriceText(z, show))}</span>`;
  });
  if (seats.some((x) => seatView(x).view === 'Side view')) rows.push(`<span><i style="background:${VIEW_COLOR.side}"></i><b>Side view</b><em>Angled, by the stage</em></span>`);
  return rows.join('');
}

document.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-copy-from],[data-copy]');
  if (!btn) return;
  const text = btn.dataset.copy || $('#' + btn.dataset.copyFrom)?.textContent || '';
  try {
    await navigator.clipboard.writeText(text.replace(/\s+/g, ''));
    btn.classList.add('copied');
    toast('Copied', 'ok');
    setTimeout(() => btn.classList.remove('copied'), 1500);
  } catch {
    toast('Copy failed. Please copy it by hand', 'err');
  }
});

// ---------------------------------------------------------------- the 3D hall (loaded after first paint)
let venue = null;
let venueReady = null;
function startVenue() {
  venueReady ??= import('./scene.js').then(({ Venue }) => new Promise((ok) => {
    try {
      venue = new Venue({
        main: $('#stage3d'),
        layout: getLayout('punchi'),
        onSeatClick: (id) => handleSeatClick(id),
        onHover: (id, x, y) => showTooltip(id, x, y),
        onReady: () => ok(venue),
      });
      window.__venue = venue;
      requestAnimationFrame(() => document.body.classList.add('has3d'));
      setTimeout(() => ok(venue), 2500); // don't wait forever for textures
    } catch (err) {
      console.error(err);
      toast('Your browser could not start the 3D hall. The seat plan still works.', 'err');
      ok(null);
    }
  })).catch((err) => { console.error(err); return null; });
  return venueReady;
}

// which part of the 3D hall each page shows
const SCENE = { home: 'intro', hire: 'stage', theatre: 'balcony', seats: 'map', details: 'seat', payment: 'seat', done: 'seat' };
function stageFor(view) {
  const want = SCENE[view];
  document.body.classList.toggle('no3d', !want);
  if (!venue) return;
  venue.setActive(!!want);
  if (!want) return;
  if (want === 'intro') venue.enterIntro();
  else if (want === 'stage' || want === 'balcony') venue.enterPose(want);
  else if (want === 'seat') {
    const first = state.booking?.seats?.[0] || state.selected[0];
    if (state.show?.seated && first) venue.showcase(first);
    else venue.enterPose('stage');
  }
}
// pages with a 3D hero stop drawing it once it has scrolled out of sight
let heroIO;
function watchHero(view) {
  heroIO?.disconnect();
  const sel = view === 'home' ? '.view-home [data-cam]' : view === 'hire' ? '.view-hire .hero' : view === 'theatre' ? '.view-theatre .hero' : null;
  if (!sel || !venue) return;
  const seen = new Set();
  heroIO = new IntersectionObserver((entries) => {
    for (const e of entries) e.isIntersecting ? seen.add(e.target) : seen.delete(e.target);
    venue.setActive(seen.size > 0);
  });
  $$(sel).forEach((el) => heroIO.observe(el));
}

// Flat seat plan while sitting in a seat
const plan = new SeatPlan($('#seatPlan'), { onPick: (id) => handleSeatClick(id, 'mini'), onHover: (id, x, y) => showTooltip(id, x, y) });
const phone = matchMedia('(max-width: 900px)');
const minimap = $('#minimap');
function setMapOpen(open) {
  minimap.classList.toggle('collapsed', !open);
  $('#btnMapToggle').setAttribute('aria-expanded', String(open));
  showTooltip(null);
  if (open && phone.matches) requestAnimationFrame(focusPlan);
}
function focusPlan() {
  const box = $('#planBox');
  const node = venue?.current && box.querySelector(`[data-seat="${CSS.escape(venue.current)}"]`);
  if (!node) return box.scrollTo({ left: (box.scrollWidth - box.clientWidth) / 2, top: 0 });
  const r = node.getBoundingClientRect(), b = box.getBoundingClientRect();
  box.scrollLeft += r.left + r.width / 2 - (b.left + b.width / 2);
  box.scrollTop += r.top + r.height / 2 - (b.top + b.height / 2);
}
$('#btnMapToggle').addEventListener('click', () => setMapOpen(minimap.classList.contains('collapsed')));
if (phone.matches) minimap.classList.add('collapsed');
document.addEventListener('pointerdown', (e) => {
  if (phone.matches && !minimap.classList.contains('collapsed') && !minimap.contains(e.target)) setMapOpen(false);
});
function syncPlan() {
  if (previewing) {
    plan.setLayout(layoutOf(HALL));
    return plan.update({ unavailable: new Set(), selected: new Set(), current: document.body.classList.contains('seatview') ? venue?.current : null });
  }
  if (!state.show?.seated) return;
  plan.setLayout(layoutOf(state.show));
  plan.update({ unavailable: new Set(state.unavailable), selected: new Set(state.selected), current: document.body.classList.contains('seatview') ? venue?.current : null });
}

// ---------------------------------------------------------------- routing
const VIEWS = { '': 'home', 'whats-on': 'events', event: 'event', seats: 'seats', details: 'details', payment: 'payment', done: 'done', track: 'track', hire: 'hire', theatre: 'theatre', visit: 'visit' };
const FLOW = new Set(['seats', 'details', 'payment', 'done']);
let leaveHandlers = [];
function parse() {
  const parts = decodeURIComponent(location.hash.replace(/^#\/?/, '')).split('?')[0].split('/');
  let view = VIEWS[parts[0]] || 'home';
  let param = parts.slice(1).join('/');
  if (view === 'hire' && parts[1] === 'status') { view = 'hirestatus'; param = parts[2] || ''; }
  return { view, param };
}

async function route() {
  let { view, param } = parse();
  // guards for the ticket flow
  if (view === 'seats' && param !== 'preview' && !state.show?.seated) return go(state.show ? 'details' : 'whats-on');
  if (view === 'details' && !(state.show && (state.show.seated ? state.selected.length : state.show.onSale))) return go(state.show?.seated ? 'seats' : 'whats-on');
  if (view === 'payment' && !(state.booking && ['awaiting_payment', 'rejected'].includes(state.booking.status))) return go(state.selected.length ? 'details' : 'whats-on');
  if (view === 'done' && !state.booking) return go('');

  const prev = state.view;
  const swap = async () => {
    leaveHandlers.forEach((fn) => fn());
    leaveHandlers = [];
    state.view = view;
    document.body.dataset.view = view;
    $$('.view').forEach((v) => {
      const on = v.dataset.view === view;
      v.hidden = !on;
      v.classList.toggle('in', false);
    });
    $$('.nav-links a').forEach((a) => a.classList.toggle('on', a.dataset.nav === view || (a.dataset.nav === 'events' && view === 'event') || (a.dataset.nav === 'hire' && view === 'hirestatus') || (a.dataset.nav === 'theatre' && view === 'seats' && param === 'preview')));
    closeMenu();
    lockScroll(view === 'seats');
    if (!(FLOW.has(view) && FLOW.has(prev))) scrollTop();
    stageFor(view);
    await ENTER[view]?.(param, prev);
    const active = $(`.view[data-view="${view}"]`);
    prepHero(active);
    reveal(active);
    requestAnimationFrame(() => active.classList.add('in'));
    watchHero(view);
    document.body.classList.toggle('spot-on', !FLOW.has(view));
  };
  // a velvet sweep between pages; none inside the ticket flow (the camera move is the transition there)
  if (prev && prev !== view && !(FLOW.has(view) && FLOW.has(prev)) && !(view === 'event' && prev === 'events')) wipe(swap);
  else await swap();
}
window.addEventListener('hashchange', route);

const ENTER = {
  home() {
    venue?.openCurtain(true);
    if (state.booking && state.booking.status !== 'awaiting_payment') { state.booking = null; saveFlow(); }
    renderHome();
    initFindView();
    buildChapters($('.view-home'));
    requestAnimationFrame(() => { layoutPins($('.view-home')); storyKick?.(); });
  },
  events() { renderEvents(); },
  event(id) { renderEvent(id); },
  async seats(param, prev) {
    // #/seats/preview: the same 3D hall and seat plan with no show behind it: sit in any chair to see the view;
    // no prices, availability or booking
    previewing = param === 'preview';
    document.body.classList.toggle('preview', previewing);
    const s = state.show;
    if (previewing) {
      $('#seatsShow').textContent = 'Try any seat';
      $('#seatsWhen').textContent = 'Free preview · no booking';
      $('#seatsBack').href = '#/theatre';
      $('#seatsBack').setAttribute('aria-label', 'Back to the theatre');
      $('#zoneLegend').innerHTML = previewLegend();
    } else {
      $('#seatsShow').textContent = s.full || s.title;
      $('#seatsWhen').textContent = `${fmt(s.startsAt, { weekday: 'short', day: 'numeric', month: 'short' })} · ${fmtTime(s.startsAt)}`;
      $('#seatsBack').href = `#/event/${encodeURIComponent(s.eventId)}`;
      $('#seatsBack').setAttribute('aria-label', 'Back to the event');
      $('#zoneLegend').innerHTML = tierLegend(s);
    }
    document.body.classList.remove('seatview');
    await startVenue();
    venue?.setLayout(previewing ? layoutOf(HALL) : layoutOf(s));
    venue?.setSelected(previewing ? [] : state.selected);
    if (previewing) { state.unavailable = []; venue?.setAvailability([]); }
    venue?.openCurtain(true);
    flashHint();
    if (prev !== 'seats') venue?.enterTop();
    renderDock();
    let poll = 0;
    if (!previewing) {
      await refreshSeats();
      poll = setInterval(refreshSeats, 12000);
    }
    leaveHandlers.push(() => {
      clearInterval(poll);
      previewing = false;
      document.body.classList.remove('seatview', 'preview');
      showTooltip(null);
    });
  },
  details() {
    renderDetails();
    const saved = store.get('pt.contact', {});
    const f = detailsForm;
    for (const k of ['name', 'phone', 'email']) if (!f[k].value && saved[k]) f[k].value = saved[k];
    if (state.booking?.status === 'awaiting_payment') {
      f.name.value = state.booking.name || f.name.value;
      f.phone.value = state.booking.phone || f.phone.value;
    }
    prefillFromUser();
    renderAccountStrip();
    $('#detailsError').textContent = '';
    resetFieldStates();
  },
  async payment() {
    try {
      const fresh = await api(`/api/bookings/${state.booking.ref}`, { headers: { 'X-Access-Key': state.booking.accessKey } });
      state.booking = { ...state.booking, ...fresh };
      saveFlow();
    } catch {}
    if (state.booking.status === 'pending_review' || state.booking.status === 'confirmed') return go('done');
    if (state.booking.status === 'expired' || state.booking.status === 'cancelled') return holdExpired();
    renderPayment();
  },
  done() {
    const b = state.booking;
    const paid = b.status === 'confirmed';
    $('#doneTitle').textContent = paid ? 'You’re in. See you there.' : 'Receipt received';
    $('#doneSub').textContent = paid ? 'Your payment went through and your e-tickets are ready under My bookings.' : 'Our box office checks your transfer and confirms your seats, usually within a few hours. Your e-tickets then appear under My bookings.';
    $('#doneRef').textContent = b.ref;
    $('#doneTrack').href = `#/track/${b.ref}`;
    $('#doneGrid').innerHTML = [
      ['Show', fmtShow(b.show)],
      ['Venue', `${b.show.venue}, ${b.show.city}`],
      [b.seats?.length ? 'Seats' : 'Places', bookedText(b)],
      ['Tickets', linesText(b.lines)],
      ['Amount', money(b.total)],
    ].map(([k, v]) => `<div><span>${k}</span><b>${esc(v)}</b></div>`).join('');
    state.selected = [];
    state.qty = 1;
    state.altCount = 0;
    saveFlow();
  },
  async track(ref) {
    setTrackTab(ref?.startsWith('PH-') ? 'hires' : trackTab);
    renderRecent();
    renderAccountBookings();
    renderHireList();
    closeBooking();
    $('#trackError').textContent = '';
    const linkKey = new URLSearchParams(location.hash.split('?')[1] || '').get('key');
    if (ref) {
      const known = store.get('pt.bookings', []).find((b) => b.ref === ref);
      $('#trackForm').ref.value = ref;
      if (linkKey) openBooking(ref, linkKey, { remember: true });
      else if (known) openBooking(known.ref, known.accessKey);
      else if (state.user) openBooking(ref);
    }
  },
  hire() { renderHire(); },
  hirestatus(ref) { renderHireStatus(ref); },
  theatre() { renderTheatre(); },
  visit() {},
};

// ---------------------------------------------------------------- choosing a performance
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-book]');
  if (!b) return;
  const show = state.config.shows.find((s) => s.id === b.dataset.book);
  if (!show) return;
  if (state.show?.id !== show.id) {
    state.selected = [];
    state.qty = 1;
    state.altCount = 0;
  }
  state.show = show;
  saveFlow();
  go(show.seated ? 'seats' : 'details');
});

// ---------------------------------------------------------------- seats
async function refreshSeats() {
  if (!state.show) return;
  try {
    const { unavailable } = await api(`/api/shows/${state.show.id}/seats`);
    const mine = state.booking?.status === 'awaiting_payment' && state.booking.showId === state.show.id ? new Set(state.booking.seats) : new Set();
    state.unavailable = unavailable.filter((s) => !mine.has(s));
    venue?.setAvailability(state.unavailable);
    syncPlan();
    const lost = state.selected.filter((s) => state.unavailable.includes(s));
    if (lost.length) {
      lost.forEach((id) => removeSeat(id, { quiet: true }));
      toast(`Sorry, ${lost.map((id) => shortSeat(id)).join(', ')} ${lost.length > 1 ? 'were' : 'was'} just booked by someone else.`, 'err');
    }
  } catch (err) {
    toast(err.message, 'err');
  }
}
const isFree = (id) => !state.unavailable.includes(id);
function handleSeatClick(id, source) {
  if (previewing) { viewSeat(id); if (source === 'mini') showTooltip(null); return; }
  const max = state.config.maxSeats;
  if (state.selected.includes(id)) {
    if (venue?.current === id && document.body.classList.contains('seatview')) return toast(`You’re already sitting in ${shortSeat(id)}`);
    return viewSeat(id);
  }
  if (!isFree(id)) return toast(`${seatLabel(id)} is taken`, 'err');
  if (state.selected.length >= max) return toast(`You can pick up to ${max} seats per booking`, 'err');
  state.selected.push(id);
  saveFlow();
  venue?.setSelected(state.selected);
  renderDock();
  viewSeat(id);
  if (source === 'mini') showTooltip(null);
}
function viewSeat(id) {
  if (phone.matches) minimap.classList.add('collapsed');
  venue?.viewSeat(id);
  document.body.classList.add('seatview');
  fillSeatCard(id);
  renderDock();
}
function backToMap() {
  if (!document.body.classList.contains('seatview')) return;
  document.body.classList.remove('seatview');
  venue?.enterTop();
  renderDock();
}
function removeSeat(id, { quiet = false } = {}) {
  state.selected = state.selected.filter((s) => s !== id);
  saveFlow();
  venue?.setSelected(state.selected);
  if (venue?.current === id && document.body.classList.contains('seatview')) {
    const next = state.selected[state.selected.length - 1];
    if (next) viewSeat(next);
    else backToMap();
  }
  renderDock();
  if (!quiet) toast(`${seatLabel(id)} removed`);
}
function fillSeatCard(id) {
  const info = venue?.seatInfo(id);
  if (previewing) {
    const seat = layoutOf(HALL).seatById.get(id);
    $('#scName').textContent = seatLabel(id, HALL);
    $('#scDist').textContent = info ? `${info.distance.toFixed(1)} m` : '';
    $('#scPrice').textContent = seat?.section ? 'By the stage' : ZONE_NAME[seat?.zone] || '';
    $('#scZone').textContent = 'free preview';
  } else {
  $('#scName').textContent = seatLabel(id);
  $('#scDist').textContent = info ? `${info.distance.toFixed(1)} m` : '';
  const alt = state.show?.altLabel ? zoneInfo(zoneOf(id))?.altPrice : null;
  $('#scPrice').textContent = alt != null ? `${money(seatPrice(id))} · ${state.show.altLabel} ${money(alt)}` : money(seatPrice(id));
  $('#scZone').textContent = zoneInfo(zoneOf(id))?.name || '';
  }
  const badge = $('#scView');
  const view = info?.view || 'Good';
  badge.textContent = view === 'Side view' ? 'Side view' : `${view} view`;
  badge.className = 'badge ' + ({ Best: '', Excellent: 'excellent', Good: 'good' }[view] ?? 'side');
}
function renderDock() {
  syncPlan();
  $('#btnToDetails span').textContent = previewing ? 'See what’s on' : 'Continue';
  if (previewing) {
    $('#btnToDetails').disabled = false;
    $('#dockChips').innerHTML = '<span class="chips-empty">Every chair, free to try. Pick a show to book.</span>';
    return;
  }
  const n = state.selected.length;
  $('#dockCount').textContent = n;
  $('#dockTotal').textContent = money(linesTotal(ticketLines()));
  $('#btnToDetails').disabled = n === 0;
  const viewing = document.body.classList.contains('seatview') ? venue?.current : null;
  $('#dockChips').innerHTML = n
    ? state.selected.map((id) => `<span class="seat-chip ${id === viewing ? 'current' : ''}" data-seat="${id}" role="button" tabindex="0" data-tip="Sit in ${esc(seatLabel(id))}">${esc(shortSeat(id))}<button class="x" type="button" data-remove="${id}" aria-label="Remove ${esc(seatLabel(id))}">${ic('x', '')}</button></span>`).join('')
    : '<span class="chips-empty">Tap a chair to start</span>';
}
$('#dockChips').addEventListener('click', (e) => {
  const rm = e.target.closest('[data-remove]');
  if (rm) return removeSeat(rm.dataset.remove);
  const chip = e.target.closest('[data-seat]');
  if (chip && (chip.dataset.seat !== venue?.current || !document.body.classList.contains('seatview'))) viewSeat(chip.dataset.seat);
});
let hintTimer;
function flashHint() {
  const hint = $('#mapHint');
  clearTimeout(hintTimer);
  hint.classList.remove('faded');
  hintTimer = setTimeout(() => hint.classList.add('faded'), 4500);
}
$('#btnBackMap').addEventListener('click', backToMap);
$('#btnFullMap').addEventListener('click', backToMap);
$('#btnRemoveSeat').addEventListener('click', () => venue?.current && removeSeat(venue.current));
$('#btnToDetails').addEventListener('click', () => go(previewing ? 'whats-on' : 'details'));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && state.view === 'seats') backToMap();
});
const tip = $('#tooltip');
function showTooltip(id, x, y) {
  if (!id || state.view !== 'seats') return tip.classList.remove('show');
  if (previewing) {
    const seat = layoutOf(HALL).seatById.get(id);
    tip.innerHTML = `<b>${seatLabel(id, HALL)}</b>${esc(seat ? seatView(seat).view : '')} view · tap to sit`;
    tip.style.left = `${x}px`;
    tip.style.top = `${y}px`;
    tip.classList.add('show');
    return;
  }
  const taken = !isFree(id) && !state.selected.includes(id);
  const status = state.selected.includes(id) ? '<span class="t-sel">In your selection</span>'
    : taken ? '<span class="t-taken">Taken</span>' : `${esc(zoneInfo(zoneOf(id))?.name || '')} · ${esc(zonePriceText(zoneInfo(zoneOf(id))))}`;
  tip.innerHTML = `<b>${seatLabel(id)}</b>${status}`;
  tip.style.left = `${x}px`;
  tip.style.top = `${y}px`;
  tip.classList.add('show');
}

// ---------------------------------------------------------------- details
const MAX_PLACES = 4;
function renderDetails() {
  const show = state.show;
  const lines = ticketLines();
  const n = show.seated ? state.selected.length : state.qty;
  $('#detailsSummary').textContent = `${fmtShow(show)} · ${n} ${show.seated ? 'seat' : 'place'}${n > 1 ? 's' : ''}`;
  $('#showNote').hidden = !show.note;
  $('#showNote').textContent = show.note;
  $('#detailsBack').href = show.seated ? '#/seats' : `#/event/${encodeURIComponent(show.eventId)}`;
  $('#detailsBack span').textContent = show.seated ? 'Seats' : 'Event';
  $('.view-details .steps li').hidden = !show.seated;
  $('#qtyRow').hidden = show.seated;
  if (!show.seated) {
    const maxQty = Math.min(MAX_PLACES, show.seatsLeft || MAX_PLACES);
    state.qty = Math.max(1, Math.min(state.qty, maxQty));
    $('#qtyName').textContent = `${show.ticketLabel || 'Place'}s`;
    $('#qtyPrice').textContent = `${money(show.zones[0].price)} each · up to ${maxQty}`;
    $('#qtyValue').textContent = state.qty;
    $('[data-qty="-1"]').disabled = state.qty <= 1;
    $('[data-qty="1"]').disabled = state.qty >= maxQty;
  }
  const eligible = altEligible(show);
  const twoTypes = !!(show.seated && show.altLabel);
  $('#typeBox').hidden = !twoTypes;
  $('#altRow').hidden = !eligible.length;
  if (twoTypes) {
    const base = show.ticketLabel || 'Standard';
    const altZones = show.zones.filter((z) => z.altPrice != null);
    const where = altZones.map((z) => z.name).join(' or ');
    const basePrices = [...new Set(sortSeats(state.selected, show).map((id) => seatPrice(id, show)))].sort((a, b) => a - b);
    $('#typeTitle').textContent = n > 1 ? `Who are these ${n} seats for?` : 'Who is this seat for?';
    $('#baseName').textContent = `${base} tickets`;
    $('#basePrice').textContent = `${basePrices.map(money).join(' / ')} each`;
    $('#baseValue').textContent = n - state.altCount;
    $('#altName').textContent = `${show.altLabel} tickets`;
    $('#altPrice').textContent = `${[...new Set(altZones.map((z) => z.altPrice))].map(money).join(' / ')} each · ${where} only${/student/i.test(show.altLabel) ? ' · bring your student ID' : ''}`;
    $('#altValue').textContent = state.altCount;
    $('[data-alt="-1"]').disabled = state.altCount <= 0;
    $('[data-alt="1"]').disabled = state.altCount >= eligible.length;
    $('#typeFoot').textContent = !eligible.length ? `${show.altLabel} tickets are for ${where} seats only.` : `Use + to make up to ${eligible.length} of your seats ${show.altLabel.toLowerCase()} tickets.`;
  }
  $('#ticketLines').innerHTML = lines.map((l) => `<div class="ticket-row"><div><p class="t-name">${l.qty} × ${esc(l.name)}</p><p class="t-price">${money(l.price)} each</p></div><b class="t-sub">${money(l.qty * l.price)}</b></div>`).join('');
  $('#sumSeats').textContent = show.seated ? sortSeats(state.selected).map((id) => shortSeat(id)).join(', ') : `${state.qty} ${state.qty === 1 ? 'place' : 'places'}`;
  $('#sumTotal').textContent = money(linesTotal(lines));
}
$$('[data-qty]').forEach((b) => b.addEventListener('click', () => { state.qty += Number(b.dataset.qty); saveFlow(); renderDetails(); }));
$$('[data-alt]').forEach((b) => b.addEventListener('click', () => { state.altCount += Number(b.dataset.alt); saveFlow(); renderDetails(); }));

const VALIDATORS = { name: validateName, phone: validatePhone, email: validateEmail, note: validateNote };
const detailsForm = $('#detailsForm');
function checkField(input) {
  const msg = VALIDATORS[input.name]?.(input.value) || '';
  input.classList.toggle('invalid', !!msg);
  input.classList.toggle('valid', !msg && input.value.trim() !== '');
  input.setAttribute('aria-invalid', msg ? 'true' : 'false');
  $(`#err-${input.name}`).textContent = msg;
  return msg;
}
for (const input of $$('input', detailsForm)) {
  input.addEventListener('blur', () => {
    if (input.name === 'phone' && !validatePhone(input.value)) input.value = formatPhone(input.value);
    if (input.name === 'name') input.value = input.value.trim().replace(/\s+/g, ' ');
    if (input.value.trim() || input.dataset.touched) checkField(input);
    input.dataset.touched = '1';
  });
  input.addEventListener('input', () => {
    if (input.name === 'phone') {
      const cleaned = input.value.replace(/[^\d\s()+-]/g, '').replace(/(?!^)\+/g, '');
      if (cleaned !== input.value) input.value = cleaned;
    }
    $('#detailsError').textContent = '';
    if (input.dataset.touched || input.classList.contains('invalid')) checkField(input);
  });
}
function resetFieldStates() {
  for (const input of $$('input', detailsForm)) {
    delete input.dataset.touched;
    input.classList.remove('invalid', 'valid');
    $(`#err-${input.name}`).textContent = '';
  }
}
detailsForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const err = $('#detailsError');
  err.textContent = '';
  const inputs = $$('input', f);
  inputs.forEach((i) => (i.dataset.touched = '1'));
  const firstBad = inputs.find((i) => checkField(i));
  if (firstBad) {
    firstBad.focus();
    err.textContent = 'Please fix the highlighted fields.';
    return;
  }
  const name = f.name.value.trim().replace(/\s+/g, ' ');
  const phoneNo = formatPhone(f.phone.value);
  const email = f.email.value.trim();
  store.set('pt.contact', { name, phone: phoneNo, email });
  if (state.config.auth.requireLogin && !state.user) {
    openAuth('register', 'Create an account or sign in to hold your seats', () => detailsForm.requestSubmit());
    return;
  }
  const btn = $('#btnReserve');
  btn.classList.add('loading');
  try {
    const prev = state.booking?.status === 'awaiting_payment' ? state.booking : null;
    const b = await api('/api/bookings', {
      method: 'POST',
      body: {
        showId: state.show.id, name, phone: phoneNo, email, note: f.note.value.trim(),
        ...(state.show.seated ? { seats: state.selected, altCount: state.altCount } : { quantity: state.qty }),
        replaceRef: prev?.ref, replaceKey: prev?.accessKey,
      },
    });
    state.booking = b;
    saveFlow();
    rememberBooking(b);
    go('payment');
  } catch (ex) {
    if (ex.status === 409 && ex.data?.seats) {
      ex.data.seats.forEach((id) => removeSeat(id, { quiet: true }));
      toast(`${ex.data.seats.map((id) => shortSeat(id)).join(', ')} just got booked by someone else. Please pick again.`, 'err');
      go('seats');
    } else if (ex.status === 409 && ex.data?.placesLeft !== undefined) {
      state.show.seatsLeft = ex.data.placesLeft;
      renderDetails();
      err.textContent = ex.message;
    } else if (ex.status === 401 && ex.data?.needLogin) {
      state.user = null;
      renderAccount();
      openAuth('login', 'Please sign in again to hold your seats', () => detailsForm.requestSubmit());
    } else {
      err.textContent = ex.message;
    }
  } finally {
    btn.classList.remove('loading');
  }
});

// ---------------------------------------------------------------- payment
let holdTimer = null;
let payMethod = 'bank';
function setPayMethod(m) {
  payMethod = m;
  $$('#payMethods .pm').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.method === m)));
  $('#pmCard').hidden = m !== 'card';
  $('#pmBank').hidden = m !== 'bank';
}
$('#payMethods').addEventListener('click', (e) => {
  const b = e.target.closest('[data-method]');
  if (b) setPayMethod(b.dataset.method);
});
$('#btnPayCard').addEventListener('click', (e) => payOnline('ticket', state.booking.ref, state.booking.accessKey, e.currentTarget));
function renderPayment() {
  const b = state.booking;
  const { bank } = state.config.settings;
  const card = !!state.config.payments?.payhere;
  $('[data-method="card"]').hidden = !card;
  $('#payhereNote').textContent = state.config.payments?.payhereMode === 'sandbox' ? 'Test mode: no real money is taken.' : 'Payments are processed by PayHere. We never see your card details.';
  setPayMethod(card ? 'card' : 'bank');
  $('#payAmount').textContent = money(b.total);
  $('#payRef').textContent = b.ref;
  const rows = [['Bank', bank.bankName], ['Account name', bank.accountName], ['Account number', bank.accountNumber, true], ['Branch', bank.branch]].filter(([, v]) => v);
  $('#bankDetails').innerHTML = rows.map(([k, v, copy]) => `<div><dt>${k}</dt><dd>${esc(v)}${copy ? `<button class="copy" type="button" data-copy="${esc(v)}" aria-label="Copy ${k}">${ic('copy', '')}</button>` : ''}</dd></div>`).join('') + (bank.note ? `<div class="note">${esc(bank.note)}</div>` : '');
  $('#payError').textContent = b.status === 'rejected' ? `Your previous receipt couldn’t be verified${b.reviewNote ? `: ${b.reviewNote}` : '.'} Please upload a clearer copy.` : '';
  setFile(null);
  clearInterval(holdTimer);
  const bar = $('#holdBar');
  bar.hidden = !b.holdExpiresAt;
  if (b.holdExpiresAt) {
    const tick = () => {
      const left = Date.parse(b.holdExpiresAt) - Date.now();
      if (left <= 0) { clearInterval(holdTimer); return holdExpired(); }
      const m = Math.floor(left / 60000), s = Math.floor((left % 60000) / 1000);
      $('#holdTimer').textContent = `${m}:${String(s).padStart(2, '0')}`;
      bar.classList.toggle('urgent', left < 5 * 60e3);
    };
    tick();
    holdTimer = setInterval(tick, 1000);
    leaveHandlers.push(() => clearInterval(holdTimer));
  }
}
function holdExpired() {
  toast('Your seat hold ran out. Please pick your seats again.', 'err');
  state.booking = null;
  saveFlow();
  go(state.show?.seated ? 'seats' : 'whats-on');
}
const drop = $('#drop');
const input = $('#receiptInput');
function setFile(file) {
  state.file = file;
  drop.classList.toggle('has-file', !!file);
  $('#btnSubmitReceipt').disabled = !file;
  if (!file) { input.value = ''; return; }
  $('#dropName').textContent = file.name;
  $('#dropSize').textContent = `${(file.size / 1024 / 1024).toFixed(2)} MB`;
  const thumb = $('#dropThumb');
  if (file.type.startsWith('image/')) { thumb.textContent = ''; thumb.style.backgroundImage = `url(${URL.createObjectURL(file)})`; }
  else { thumb.style.backgroundImage = ''; thumb.textContent = 'PDF'; }
}
function acceptFile(file) {
  if (!file) return;
  if (!/^image\/|application\/pdf/.test(file.type)) return toast('Please choose an image or a PDF', 'err');
  const maxMb = state.config.maxUploadMb || 8;
  if (file.size > maxMb * 1024 * 1024 && !/^image\/(jpeg|png|webp)$/.test(file.type)) return toast(`That file is over ${maxMb} MB`, 'err');
  $('#payError').textContent = '';
  setFile(file);
}
drop.addEventListener('click', (e) => {
  if (e.target.closest('#dropClear')) return setFile(null);
  if (!state.file) input.click();
});
drop.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && !state.file) { e.preventDefault(); input.click(); } });
input.addEventListener('change', () => acceptFile(input.files[0]));
['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', (e) => acceptFile(e.dataTransfer.files[0]));
$('#btnSubmitReceipt').addEventListener('click', async () => {
  if (!state.file) return;
  const btn = $('#btnSubmitReceipt');
  const b = state.booking;
  btn.classList.add('loading');
  drop.classList.add('uploading');
  try {
    const data = await uploadReceipt(`/api/bookings/${b.ref}/receipt`, await shrinkImage(state.file), b.accessKey, (p) => ($('#uploadProgress i').style.width = `${p * 100}%`));
    state.booking = { ...b, ...data };
    saveFlow();
    go('done');
  } catch (ex) {
    $('#payError').textContent = ex.message;
    if (ex.status === 409 && /expired/i.test(ex.message)) holdExpired();
  } finally {
    btn.classList.remove('loading');
    drop.classList.remove('uploading');
    $('#uploadProgress i').style.width = '0';
  }
});
$('#btnLater').addEventListener('click', () => {
  toast('Saved. Pay before your hold runs out. You’ll find it under My bookings.', 'ok');
  go(`track/${state.booking.ref}`);
});

// ---------------------------------------------------------------- my bookings
let trackTab = 'tickets';
function setTrackTab(t) {
  trackTab = t;
  $$('[data-trk]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.trk === t)));
  $('#hireList').hidden = t !== 'hires';
  $('#accountList').hidden = t !== 'tickets' || !state.user;
  $('#recentBookings').hidden = t !== 'tickets' || !!state.user;
  if (t !== 'tickets') closeBooking();
}
$$('[data-trk]').forEach((b) => b.addEventListener('click', () => setTrackTab(b.dataset.trk)));
function seatChips(b) {
  if (!b.seats?.length && !b.quantity) return '';
  if (b.show?.seated === false || !b.seats?.length) return `<span class="seat-chip">${esc(bookedText(b))}</span>`;
  const ids = b.show ? sortSeats(b.seats, b.show) : b.seats;
  const labels = ids.map((id) => (b.show ? shortSeat(id, b.show) : id));
  return labels.slice(0, 6).map((l) => `<span class="seat-chip">${esc(l)}</span>`).join('') + (labels.length > 6 ? `<span class="seat-chip more">+${labels.length - 6}</span>` : '');
}
function nextStep(b) {
  if (b.status === 'awaiting_payment') return `<span class="bk-next warn">${ic('upload')}Pay${b.holdExpiresAt ? ' by ' + fmtTime(b.holdExpiresAt) : ''}</span>`;
  if (b.status === 'rejected') return `<span class="bk-next warn">${ic('upload')}Upload a new receipt</span>`;
  if (b.status === 'pending_review') return `<span class="bk-next">${ic('clock')}Checking your payment</span>`;
  if (b.status === 'confirmed') return `<span class="bk-next ok">${ic('ticket')}E-tickets ready</span>`;
  return '';
}
function renderRecent() {
  const list = store.get('pt.bookings', []);
  $('#recentBookings').innerHTML = list.length
    ? `<p class="section-label">On this device</p>` + list.map((b, i) => `
        <button class="bk-card" type="button" data-ref="${esc(b.ref)}" data-key="${esc(b.accessKey)}" style="--i:${i}">
          ${dateTile(b.startsAt)}
          <span class="bk-body"><span class="bk-title">${esc(b.label || 'Tickets')}</span><span class="bk-meta">${b.startsAt ? esc(fmtTime(b.startsAt)) + ' · ' : ''}${esc(b.ref)}</span><span class="bk-seats">${seatChips({ ...b, show: state.config.shows.find((s) => s.id === b.showId) })}</span></span>
          <span></span><span class="bk-go">${ic('arrow')}</span>
        </button>`).join('')
    : `<div class="bk-empty">${ic('ticket')}<p><b>No tickets yet</b>Your tickets live here once you book.</p><a class="btn btn-primary" href="#/whats-on"><span>See what’s on</span></a></div>`;
}
for (const list of ['#recentBookings', '#accountList']) {
  $(list).addEventListener('click', (e) => {
    const item = e.target.closest('[data-ref]');
    if (item) openBooking(item.dataset.ref, item.dataset.key);
  });
}
async function renderAccountBookings() {
  const u = state.user;
  $('#accountBookings').hidden = !u;
  $('#trackIntro').hidden = !!u;
  setTrackTab(trackTab);
  if (!u) return;
  $('#pfAvatar').textContent = initials(u.name);
  $('#pfName').textContent = u.name;
  $('#accountBookingsSub').textContent = u.email;
  $('#accountList').innerHTML = '<div class="bk-skel"></div><div class="bk-skel"></div>';
  try {
    const list = await api('/api/me/bookings');
    renderWallet(list);
    const upcoming = list.filter((b) => !['expired', 'cancelled'].includes(b.status) && b.show && new Date(b.show.endsAt || b.show.startsAt) > Date.now());
    $('#pfStats').innerHTML = [['Bookings', list.length, 'ticket'], ['Confirmed', list.filter((b) => b.status === 'confirmed').length, 'check'], ['Upcoming', upcoming.length, 'calendar']]
      .map(([k, v, i]) => `<div class="pf-stat">${ic(i, '')}<b>${v}</b><span>${k}</span></div>`).join('');
    $('#accountList').innerHTML = list.length
      ? list.map((b, i) => `
          <button class="bk-card is-${b.status}" type="button" data-ref="${esc(b.ref)}" data-key="${esc(b.accessKey)}" style="--i:${i}">
            ${dateTile(b.show?.startsAt)}
            <span class="bk-body"><span class="bk-title">${esc(b.show?.full || 'Tickets')}</span><span class="bk-meta">${b.show ? esc(fmtTime(b.show.startsAt)) + ' · ' : ''}${esc(b.ref)}</span><span class="bk-seats">${seatChips(b)}</span>${nextStep(b)}</span>
            <span class="bk-side"><span class="status-pill st-${b.status}">${STATUS_TEXT[b.status] || b.status}</span><b class="bk-total">${money(b.total)}</b></span>
            <span class="bk-go">${ic('arrow')}</span>
          </button>`).join('')
      : `<div class="bk-empty">${ic('ticket')}<p><b>No bookings yet</b>Your tickets live here once you book.</p><a class="btn btn-primary" href="#/whats-on"><span>See what’s on</span></a></div>`;
  } catch (ex) {
    $('#accountList').innerHTML = `<p class="form-error">${esc(ex.message)}</p>`;
  }
}
$('#refreshBookings').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  btn.classList.add('spin');
  await Promise.all([renderAccountBookings(), renderHireList()]);
  setTimeout(() => btn.classList.remove('spin'), 400);
});
async function openBooking(ref, key, { remember = false } = {}) {
  try {
    const b = await api(`/api/bookings/${ref}`, { headers: key ? { 'X-Access-Key': key } : {} });
    if (remember) rememberBooking({ ...b, accessKey: key });
    renderBooking({ ...b, accessKey: key || b.accessKey });
  } catch (ex) {
    $('#trackError').textContent = ex.message;
  }
}
function closeBooking() {
  $('#trackResult').innerHTML = '';
  $('#accountList').classList.remove('dim');
}
$('#trackForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  $('#trackError').textContent = '';
  const ref = f.ref.value.trim().toUpperCase();
  try {
    if (ref.startsWith('PH-')) return await trackHire(ref, f.phone.value);
    const b = await api('/api/track', { method: 'POST', body: { ref, phone: f.phone.value } });
    rememberBooking(b);
    setTrackTab('tickets');
    renderRecent();
    renderBooking(b);
  } catch (ex) {
    $('#trackError').textContent = ex.message;
  }
});
function renderBooking(b) {
  const steps = [['Seats held', true], ['Paid', ['pending_review', 'confirmed'].includes(b.status)], ['Tickets issued', b.status === 'confirmed']];
  const ended = ['expired', 'cancelled'].includes(b.status);
  let action = '';
  if (b.status === 'awaiting_payment' || b.status === 'rejected') {
    const note = b.status === 'rejected' && b.reviewNote ? esc(b.reviewNote) : b.holdExpiresAt ? `Your seats are held until ${esc(fmtTime(b.holdExpiresAt))}.` : '';
    action = `<div class="bk-callout warn">${ic('upload')}<p><b>${b.status === 'rejected' ? 'Please upload a new receipt' : 'Next: pay for your seats'}</b>${note}</p></div><button class="btn btn-primary block" type="button" data-pay><span>Pay now</span>${ic('arrow')}</button>`;
  } else if (b.status === 'pending_review') {
    action = `<div class="bk-callout">${ic('clock')}<p><b>Payment received</b>Our box office is checking it. Your e-tickets appear here once it’s confirmed.</p></div>`;
  } else if (b.status === 'confirmed') {
    const n = b.tickets?.length || 0;
    action = `
      <div class="seat-tickets">
        <div class="st-head"><p><b>${n} ticket${n === 1 ? '' : 's'}</b><span>One per ${b.seats?.length ? 'seat' : 'place'}, each with its own QR code</span></p>${n > 1 ? `<button class="btn btn-primary sm" type="button" data-dl-all><span>Download all</span>${ic('download')}</button>` : ''}</div>
        <div class="st-strip">${(b.tickets || []).map((t, i) => `<figure class="st-card" style="--i:${i}"><button type="button" class="st-img" data-st-view="${i}" aria-label="View ticket ${esc(t.short)}"><span class="st-skel"></span></button><figcaption><b>${esc(t.short)}</b>${t.checkedIn ? '<em class="st-in">Checked in</em>' : ''}<button type="button" class="st-dl" data-dl="${i}" aria-label="Download ticket ${esc(t.short)}">${ic('download', '')}</button></figcaption></figure>`).join('')}</div>
      </div>`;
  } else if (ended) {
    action = `<div class="bk-callout bad">${ic('x')}<p><b>${STATUS_TEXT[b.status]}</b>These seats have been released.</p></div><a class="btn btn-primary block" href="#/event/${encodeURIComponent(b.show?.eventId || '')}"><span>Book again</span>${ic('arrow')}</a>`;
  }
  $('#trackResult').innerHTML = `
    <div class="booking is-${b.status}">
      <button type="button" class="bk-back" data-close>${ic('arrow')}All bookings</button>
      <div class="bk-head">${dateTile(b.show?.startsAt)}<div class="bk-head-text"><p class="bk-ref">${esc(b.ref)}</p><h3>${esc(b.show?.full || 'Tickets')}</h3>${b.show ? `<p class="bk-meta">${ic('pin')}${esc(`${b.show.venue}, ${b.show.city}`)}</p>` : ''}</div><span class="status-pill st-${b.status}">${STATUS_TEXT[b.status] || b.status}</span></div>
      ${ended ? '' : `<ol class="bk-steps">${steps.map(([t, d], i) => `<li class="${d ? 'done' : ''}"><i>${d ? ic('check', '') : i + 1}</i><span>${t}</span></li>`).join('')}</ol>`}
      ${action}
      <div class="bk-grid">
        <div>${ic('clock')}<span>When</span><b>${esc(b.show ? fmtWhen(b.show) : '—')}</b></div>
        <div>${ic('seat')}<span>${b.seats?.length ? 'Seats' : 'Places'}</span><b>${esc(bookedText(b))}</b></div>
        <div>${ic('ticket')}<span>Tickets</span><b>${esc(linesText(b.lines))}</b></div>
        <div>${ic('coin')}<span>Total</span><b>${money(b.total)}${b.paidOnline ? ' · paid by card' : ''}</b></div>
      </div>
    </div>`;
  $('#accountList').classList.add('dim');
  scrollToEl($('#trackResult'), -100);
  const box = $('#trackResult');
  $('[data-close]', box).addEventListener('click', closeBooking);
  $('[data-pay]', box)?.addEventListener('click', () => {
    state.booking = b;
    state.show = state.config.shows.find((s) => s.id === b.showId) || b.show;
    saveFlow();
    go('payment');
  });
  if (b.status === 'confirmed' && b.tickets?.length) {
    const items = b.tickets.map((t) => ({ b, t }));
    $$('.st-img', box).forEach((btn, i) => ticketThumb(items[i]).then((url) => { btn.innerHTML = `<img src="${url}" alt="Ticket ${esc(items[i].t.short)}" />`; }).catch(() => (btn.innerHTML = '<span class="fine">Could not load</span>')));
    box.onclick = (e) => {
      const v = e.target.closest('[data-st-view]');
      if (v) return openViewer(items, Number(v.dataset.stView));
      const d = e.target.closest('[data-dl]');
      if (d) return downloadOne(items[Number(d.dataset.dl)], d);
      const all = e.target.closest('[data-dl-all]');
      if (all) downloadAll(items, all);
    };
  }
}

// ---------------------------------------------------------------- seat tickets (images drawn in tickets.js)
const ticketCtx = (b) => {
  const s = state.config.settings, c = s.contact || {};
  const ev = state.config.events.find((e) => e.id === b.show?.eventId);
  return { brand: s.brand, localName: s.localName, email: c.email || '', phone: c.phone || '', duration: ev?.duration || '', typeNote: !!b.show?.altLabel };
};
let drawQueue = Promise.resolve();
function drawTicket(item) {
  const run = drawQueue.then(() => drawSeatTicket(item.b, item.t, ticketCtx(item.b)));
  drawQueue = run.catch(() => {});
  return run;
}
const keyOf = ({ b, t }) => `${b.ref}:${t.key}`;
function cached(map, item, make) {
  const id = keyOf(item);
  if (!map.has(id)) {
    const job = make();
    job.catch(() => map.delete(id));
    map.set(id, job);
  }
  return map.get(id);
}
const thumbUrls = new Map();
const ticketThumb = (item) => cached(thumbUrls, item, async () => {
  const cv = await drawTicket(item);
  const small = document.createElement('canvas');
  small.width = 300;
  small.height = Math.round((cv.height * 300) / cv.width);
  const c = small.getContext('2d');
  c.imageSmoothingQuality = 'high';
  c.drawImage(cv, 0, 0, small.width, small.height);
  return URL.createObjectURL(await canvasBlob(small, 'image/jpeg', 0.82));
});
const fullUrls = new Map();
const ticketImage = (item) => cached(fullUrls, item, async () => URL.createObjectURL(await canvasBlob(await drawTicket(item), 'image/jpeg', 0.88)));
const ticketFile = ({ b, t }, ext) => `Punchi-Theatre-${b.ref}-${String(t.short).replace(/\s+/g, '')}.${ext}`;
async function downloadOne(item, btn) {
  if (btn) btn.disabled = true;
  try {
    saveBlob(await canvasBlob(await drawTicket(item)), ticketFile(item, 'png'));
    toast('Ticket saved. Show it at the door', 'ok');
  } catch {
    toast('Could not create the ticket. Please try again.', 'err');
  } finally {
    if (btn) btn.disabled = false;
  }
}
async function downloadAll(items, btn) {
  if (!items.length) return;
  const label = btn?.innerHTML;
  if (btn) btn.disabled = true;
  try {
    const pages = [];
    for (const [i, item] of items.entries()) {
      if (btn) btn.textContent = `Preparing ${i + 1} of ${items.length}…`;
      const cv = await drawTicket(item);
      pages.push({ jpeg: await canvasBlob(cv, 'image/jpeg', 0.9), width: cv.width, height: cv.height });
    }
    const refs = [...new Set(items.map((x) => x.b.ref))];
    saveBlob(await ticketsPdf(pages), `Punchi-Theatre-tickets-${refs.length === 1 ? refs[0] : 'all'}.pdf`);
    toast(`${items.length} ticket${items.length === 1 ? '' : 's'} saved as one PDF`, 'ok');
  } catch {
    toast('Could not create the tickets. Please try again.', 'err');
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = label; }
  }
}
const viewer = $('#ticketViewer');
let viewing = { items: [], i: 0 };
const fmtShort = (iso) => fmt(iso, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
function showTicketAt(i) {
  const { items } = viewing;
  viewing.i = (i + items.length) % items.length;
  const item = items[viewing.i];
  const img = $('#tvImg');
  img.classList.add('loading');
  $('#tvCount').textContent = items.length > 1 ? `${viewing.i + 1} / ${items.length}` : '';
  $('#tvSeat').textContent = `${item.t.short}${item.b.show ? ' · ' + fmtShort(item.b.show.startsAt) : ''}`;
  img.alt = `Ticket ${item.t.short}`;
  let sharp = false;
  thumbUrls.get(keyOf(item))?.then((url) => { if (viewing.items[viewing.i] === item && !sharp) { img.src = url; img.classList.remove('loading'); } }).catch(() => {});
  ticketImage(item).then((url) => { if (viewing.items[viewing.i] !== item) return; sharp = true; img.src = url; img.classList.remove('loading'); });
  ticketImage(items[(viewing.i + 1) % items.length]);
  viewer.classList.toggle('single', items.length < 2);
}
function openViewer(items, i = 0) {
  viewing = { items, i };
  viewer.hidden = false;
  requestAnimationFrame(() => viewer.classList.add('open'));
  showTicketAt(i);
}
function closeViewer() {
  viewer.classList.remove('open');
  setTimeout(() => (viewer.hidden = true), 250);
}
viewer.addEventListener('click', (e) => {
  if (e.target === viewer || e.target.closest('[data-tv-close]')) return closeViewer();
  if (e.target.closest('[data-tv-prev]')) return showTicketAt(viewing.i - 1);
  if (e.target.closest('[data-tv-next]')) return showTicketAt(viewing.i + 1);
  if (e.target.closest('[data-tv-dl]')) downloadOne(viewing.items[viewing.i], e.target.closest('[data-tv-dl]'));
});
document.addEventListener('keydown', (e) => {
  if (viewer.hidden) return;
  if (e.key === 'Escape') closeViewer();
  if (e.key === 'ArrowLeft') showTicketAt(viewing.i - 1);
  if (e.key === 'ArrowRight') showTicketAt(viewing.i + 1);
});
let swipeX = null;
viewer.addEventListener('pointerdown', (e) => (swipeX = e.clientX));
viewer.addEventListener('pointerup', (e) => {
  if (swipeX != null && Math.abs(e.clientX - swipeX) > 50 && viewing.items.length > 1) showTicketAt(viewing.i + (e.clientX < swipeX ? 1 : -1));
  swipeX = null;
});
function renderWallet(list) {
  const wallet = $('#wallet');
  const items = list.filter((b) => b.status === 'confirmed' && b.tickets?.length && b.show).sort((a, b) => a.show.startsAt.localeCompare(b.show.startsAt)).flatMap((b) => b.tickets.map((t) => ({ b, t })));
  wallet.hidden = !items.length;
  if (!items.length) return;
  const groups = [];
  for (const it of items) {
    const id = it.b.showId || it.b.show.id;
    let g = groups.find((x) => x.id === id);
    if (!g) groups.push((g = { id, show: it.b.show, items: [] }));
    g.items.push(it);
  }
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  wallet.innerHTML = `<p class="wl-label">${ic('ticket')}Your tickets</p>` + groups.map((g, gi) => {
    const shown = g.items.slice(0, 5);
    return `<section class="wl-group"><p class="wl-title"><b>${esc(g.show.full || g.show.title)}</b><span>${esc(fmtShort(g.show.startsAt))}</span></p>
      <button type="button" class="wl-stack" data-g="${gi}" style="--n:${shown.length}" aria-label="View your ${plural(g.items.length, 'ticket')}">${shown.map((x, i) => `<span class="wl-card" style="--i:${i}"><span class="st-skel"></span></span>`).join('')}<span class="wl-count">${g.items.length}</span></button>
      <p class="wl-sub">${plural(g.items.length, 'ticket')} · tap to flip through</p>
      <button type="button" class="btn btn-primary sm" data-wl-all="${gi}"><span>Download all</span>${ic('download')}</button></section>`;
  }).join('');
  const cardsOf = $$('.wl-group', wallet).map((sec) => $$('.wl-card', sec));
  groups.forEach((g, gi) => ticketThumb(g.items[0]).then((url) => cardsOf[gi].forEach((card) => (card.innerHTML = `<img src="${url}" alt="" />`))).catch(() => {}));
  wallet.onclick = (e) => {
    const stack = e.target.closest('[data-g]');
    if (stack) return openViewer(groups[Number(stack.dataset.g)].items, 0);
    const all = e.target.closest('[data-wl-all]');
    if (all) downloadAll(groups[Number(all.dataset.wlAll)].items, all);
  };
}

// ---------------------------------------------------------------- accounts
const initials = (n) => String(n || '?').split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
async function loadMe() {
  try { state.user = (await api('/api/auth/me')).user; } catch { state.user = null; }
  renderAccount();
}
function renderAccount() {
  const u = state.user;
  $('#accountLabel').textContent = u ? u.name.split(' ')[0] : 'Sign in';
  $('#accountAvatar').hidden = !u;
  $('#accountAvatar').textContent = u ? initials(u.name) : '';
  $('#amName').textContent = u?.name || '';
  $('#amEmail').textContent = u?.email || '';
  if (!u) $('#accountMenu').hidden = true;
  if (state.view === 'details') renderAccountStrip();
}
function prefillFromUser() {
  const u = state.user;
  if (!u) return;
  detailsForm.name.value = u.name;
  if (u.phone) detailsForm.phone.value = u.phone;
  detailsForm.email.value = u.email;
}
function renderAccountStrip() {
  const el = $('#accountStrip');
  const u = state.user;
  if (u) {
    el.className = 'account-strip in';
    el.innerHTML = `<span class="avatar">${esc(initials(u.name))}</span><span class="as-text">Booking as <b>${esc(u.name)}</b><small>${esc(u.email)}</small></span>`;
  } else if (state.config.auth.requireLogin) {
    el.className = 'account-strip out';
    el.innerHTML = `<span class="as-text">Sign in or create a free account to book. All your tickets stay in one place.</span><span class="as-actions"><button type="button" class="btn btn-ghost sm" data-open-auth="login"><span>Sign in</span></button><button type="button" class="btn btn-ghost sm" data-open-auth="register"><span>Create account</span></button></span>`;
  } else {
    el.className = 'account-strip';
    el.innerHTML = '';
  }
}
$('#accountBtn').addEventListener('click', () => {
  if (!state.user) return openAuth('login');
  const menu = $('#accountMenu');
  menu.hidden = !menu.hidden;
  $('#accountBtn').setAttribute('aria-expanded', String(!menu.hidden));
});
document.addEventListener('click', (e) => {
  if (!e.target.closest('#accountMenu, #accountBtn')) $('#accountMenu').hidden = true;
  const opener = e.target.closest('[data-open-auth]');
  if (opener) openAuth(opener.dataset.openAuth, state.view === 'details' ? 'Hold your seats' : '');
});
const signOut = async () => {
  try { await api('/api/auth/logout', { method: 'POST' }); } catch {}
  state.user = null;
  renderAccount();
  toast('Signed out');
  if (state.view === 'track') { closeBooking(); renderAccountBookings(); renderHireList(); }
};
$('#amSignOut').addEventListener('click', signOut);
$('#pfSignOut').addEventListener('click', signOut);

const authModal = $('#authModal');
let afterAuth = null;
function setAuthTab(mode) {
  const login = mode === 'login';
  $('#authTitle').textContent = login ? 'Welcome back' : 'Create your account';
  $('#loginForm').hidden = !login;
  $('#registerForm').hidden = login;
  $$('[data-auth-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.authTab === mode)));
  for (const f of [$('#loginForm'), $('#registerForm')]) {
    $$('.field-error, .form-error', f).forEach((x) => (x.textContent = ''));
    $$('input', f).forEach((i) => i.classList.remove('invalid'));
  }
}
function openAuth(mode = 'login', reason = '', onDone = null) {
  afterAuth = onDone;
  $('#authReason').textContent = reason || 'Your account';
  setAuthTab(mode);
  const r = $('#registerForm');
  if (state.view === 'details') {
    if (!r.name.value) r.name.value = detailsForm.name.value;
    if (!r.phone.value) r.phone.value = detailsForm.phone.value;
    if (!r.email.value) r.email.value = detailsForm.email.value;
    if (!$('#loginForm').email.value) $('#loginForm').email.value = detailsForm.email.value;
  }
  authModal.hidden = false;
  requestAnimationFrame(() => authModal.classList.add('open'));
  initGoogle();
  setTimeout(() => $('input', mode === 'login' ? $('#loginForm') : r)?.focus(), 80);
}
function closeAuth() {
  authModal.classList.remove('open');
  setTimeout(() => (authModal.hidden = true), 250);
}
$$('[data-auth-tab]').forEach((b) => b.addEventListener('click', () => setAuthTab(b.dataset.authTab)));
authModal.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) { afterAuth = null; closeAuth(); } });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !authModal.hidden) { afterAuth = null; closeAuth(); } });
function signedIn(user, message) {
  state.user = user;
  renderAccount();
  closeAuth();
  toast(message, 'ok');
  if (state.view === 'details') prefillFromUser();
  if (state.view === 'track') { renderAccountBookings(); renderHireList(); }
  const next = afterAuth;
  afterAuth = null;
  next?.();
}
function checkForm(form, rules) {
  let first = null;
  for (const [name, rule] of Object.entries(rules)) {
    const inp = form[name];
    const msg = rule(inp.value);
    inp.classList.toggle('invalid', !!msg);
    inp.closest('.field').querySelector('.field-error').textContent = msg;
    if (msg && !first) first = inp;
  }
  first?.focus();
  return !first;
}
async function submitAuth(form, url, rules, body) {
  const err = $('.form-error', form);
  err.textContent = '';
  if (!checkForm(form, rules)) return;
  const btn = $('button[type=submit]', form);
  btn.classList.add('loading');
  try {
    const { user } = await api(url, { method: 'POST', body: body() });
    form.reset();
    signedIn(user, url.endsWith('register') ? `Welcome, ${user.name.split(' ')[0]}. Your account is ready` : `Welcome back, ${user.name.split(' ')[0]}`);
  } catch (ex) {
    err.textContent = ex.message;
    if (ex.status === 409) {
      const email = form.email.value;
      setAuthTab('login');
      $('#loginForm').email.value = email;
      $('.form-error', $('#loginForm')).textContent = ex.message;
    }
  } finally {
    btn.classList.remove('loading');
  }
}
$('#loginForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = e.target;
  submitAuth(f, '/api/auth/login', { email: validateEmailRequired, password: (v) => (v ? '' : 'Please enter your password.') }, () => ({ email: f.email.value.trim(), password: f.password.value }));
});
$('#registerForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = e.target;
  submitAuth(f, '/api/auth/register', { name: validateName, email: validateEmailRequired, phone: validatePhone, password: validatePassword }, () => ({ name: f.name.value, email: f.email.value.trim(), phone: f.phone.value, password: f.password.value }));
});
let googleLoaded = false;
function initGoogle() {
  const clientId = state.config?.auth?.googleClientId;
  if (!clientId) return;
  $('#googleSlot').hidden = false;
  if (googleLoaded) return;
  googleLoaded = true;
  const s = document.createElement('script');
  s.src = 'https://accounts.google.com/gsi/client';
  s.async = true;
  s.onload = () => {
    window.google.accounts.id.initialize({
      client_id: clientId,
      callback: async ({ credential }) => {
        try {
          const { user } = await api('/api/auth/google', { method: 'POST', body: { credential } });
          signedIn(user, `Signed in as ${user.email}`);
        } catch (ex) { toast(ex.message, 'err'); }
      },
    });
    window.google.accounts.id.renderButton($('#googleBtn'), { theme: 'filled_black', size: 'large', shape: 'pill', text: 'continue_with', width: 300 });
  };
  s.onerror = () => ($('#googleSlot').hidden = true);
  document.head.append(s);
}
document.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-toggle-pw]');
  if (!btn) return;
  e.preventDefault();
  const inp = btn.parentElement.querySelector('input');
  const show = inp.type === 'password';
  inp.type = show ? 'text' : 'password';
  btn.setAttribute('aria-pressed', String(show));
  btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  inp.focus();
});

// ---------------------------------------------------------------- menu, theme, in-page jumps
const prog = $('#programme');
function openMenu() {
  prog.hidden = false;
  $$('.pg-list li', prog).forEach((li, i) => li.style.setProperty('--i', i));
  requestAnimationFrame(() => prog.classList.add('open'));
  $('#burger').setAttribute('aria-expanded', 'true');
  document.body.classList.add('menu-open');
}
function closeMenu() {
  if (prog.hidden) return;
  prog.classList.remove('open');
  $('#burger').setAttribute('aria-expanded', 'false');
  document.body.classList.remove('menu-open');
  setTimeout(() => { if (!prog.classList.contains('open')) prog.hidden = true; }, 900);
}
$('#burger').addEventListener('click', () => (prog.classList.contains('open') ? closeMenu() : openMenu()));
prog.addEventListener('pointerover', (e) => {
  const a = e.target.closest('[data-peek]');
  if (!a) return;
  const img = $('.pg-peek img', prog);
  if (img.getAttribute('src') !== a.dataset.peek) img.src = a.dataset.peek;
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-scroll-to]');
  if (!b) return;
  const target = $(b.dataset.scrollTo);
  if (!target) return;
  e.preventDefault();
  scrollToEl(target);
});

if (!store.get('pt.cookies', false)) {
  $('#cookieNote').hidden = false;
  $('#cookieOk').addEventListener('click', () => { store.set('pt.cookies', true); $('#cookieNote').hidden = true; });
}

let storyKick = null;
// ---------------------------------------------------------------- boot
// loader progress: the bar and the number follow the real steps (config, account, page, 3D hall)
const bootStart = performance.now();
let loadShown = 0, loadTarget = 0, loadRaf = 0;
function setLoad(p) {
  loadTarget = Math.max(loadTarget, p);
  $('#ldBar').style.setProperty('--p', loadTarget);
  if (loadRaf) return;
  const step = () => {
    loadShown += Math.max(0.5, (loadTarget * 100 - loadShown) * 0.12);
    if (loadShown >= loadTarget * 100) loadShown = loadTarget * 100;
    $('#ldPct').textContent = Math.round(loadShown);
    loadRaf = loadShown < loadTarget * 100 ? requestAnimationFrame(step) : 0;
  };
  loadRaf = requestAnimationFrame(step);
}
async function boot() {
  setLoad(0.12);
  // every page ends with the footer
  const tpl = $('#footerTpl');
  $$('.view.page').forEach((v) => v.append(tpl.content.cloneNode(true)));
  initScroll();
  initPointer();
  initScrollFx();
  initCursor();
  initTips();
  storyKick = initStory(() => venue);
  try {
    state.config = await api('/api/config');
    setLoad(0.4);
  } catch {
    document.body.classList.add('ready');
    toast('Could not reach the box office. Please refresh.', 'err');
    return;
  }
  const { settings, maxSeats } = state.config;
  const c = settings.contact || {};
  const binds = {
    brand: settings.brand, localName: settings.localName, description: settings.description, maxSeats,
    maxUploadMb: state.config.maxUploadMb, holdMinutes: settings.holdMinutes, whatsapp: c.whatsapp, email: c.email,
    instagram: c.instagram ? '@' + c.instagram : '', phone: c.phone, address: c.address, boxOfficeHours: c.boxOfficeHours, year: new Date().getFullYear(),
  };
  $$('[data-bind]').forEach((el) => { if (binds[el.dataset.bind] != null) el.textContent = binds[el.dataset.bind]; });
  bindContacts();

  const flow = store.get('pt.flow', {}, sessionStorage);
  state.show = state.config.shows.find((s) => s.id === flow.showId) || null;
  if (state.show) {
    state.selected = (flow.selected || []).filter((id) => layoutOf(state.show).seatById.has(id));
    state.qty = flow.qty || 1;
    state.altCount = flow.altCount || 0;
  }
  state.booking = flow.booking || null;

  const loadMeP = loadMe();
  // the 3D hall loads in the background while the loader is up
  const { view } = parse();
  const needs3d = !!SCENE[view];
  const v = needs3d ? startVenue() : Promise.resolve(null);
  await loadMeP;
  setLoad(0.6);
  await route();
  setLoad(needs3d ? 0.75 : 0.9);
  // the loader leaves after at most ~1.8 s (long enough for its window to light up); the 3D hall fades in
  // behind the page whenever it's ready
  await Promise.race([v, new Promise((r) => setTimeout(r, needs3d ? 1500 : 200))]);
  await new Promise((r) => setTimeout(r, Math.max(0, 1700 - (performance.now() - bootStart))));
  setLoad(1);
  setTimeout(() => document.body.classList.add('ready'), 350);
  v.then(() => { if (venue) { stageFor(state.view); watchHero(state.view); venue.openCurtain(true); } });
  // warm up the 3D hall a moment later on pages that don't use it, so seat maps open instantly
  if (!needs3d) setTimeout(() => startVenue().then(() => { stageFor(state.view); }), 2500);
}
boot();
