// Motion and touch: smooth scrolling, words that rise in, a follow-spot under the pointer, magnetic buttons,
// playbills that tilt towards you, images that drift as you scroll, drag-to-scroll rails, a sticky nav that tucks
// away. Everything respects "reduce motion", and hover effects only run with a real mouse.
import Lenis from 'lenis';
import { $, $$, esc, calm, finePointer, clamp } from './core.js';

export let lenis = null;
let velocityHandlers = [];

export function initScroll() {
  if (calm) return;
  lenis = new Lenis({ lerp: 0.09, wheelMultiplier: 0.95, anchors: false, autoRaf: false });
  const raf = (t) => { lenis.raf(t); requestAnimationFrame(raf); };
  requestAnimationFrame(raf);
  lenis.on('scroll', (e) => velocityHandlers.forEach((fn) => fn(e)));
  new ResizeObserver(() => lenis.resize()).observe(document.body);
}
export const onVelocity = (fn) => velocityHandlers.push(fn);
export function scrollToEl(el, offset = -90) {
  if (!el) return;
  if (lenis) lenis.scrollTo(el, { offset, duration: 1.4 });
  else el.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
}
export function scrollTop() {
  if (lenis) lenis.scrollTo(0, { immediate: true });
  else window.scrollTo(0, 0);
}
export function lockScroll(on) {
  document.documentElement.style.overflow = on ? 'hidden' : '';
  if (lenis) on ? lenis.stop() : lenis.start();
}

// ---- reveal on scroll
export function splitWords(el) {
  if (el.dataset.splitDone) return;
  el.dataset.splitDone = '1';
  const words = el.textContent.trim().split(/\s+/);
  el.innerHTML = words.map((w, i) => `<span class="w"><span style="--i:${i}">${esc(w)}</span></span>`).join(' ');
}
let io, ioBox;
export function reveal(root = document) {
  if (calm) {
    $$('[data-split], .rv, .walk-step, .stage-wave, .reveal', root).forEach((el) => el.classList.add('in'));
    return;
  }
  io ??= new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      e.target.classList.add('in');
      if (e.target.matches('[data-count]')) countUp(e.target);
      io.unobserve(e.target);
    }
  }, { rootMargin: '0px 0px -12% 0px', threshold: 0.12 });
  $$('[data-split]', root).forEach((el) => { splitWords(el); io.observe(el); });
  // shutter images start clipped to nothing, which an observer counts as unseen: watch their container instead
  ioBox ??= new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      $$('.reveal', e.target).forEach((el, i) => setTimeout(() => el.classList.add('in'), i * 140));
      ioBox.unobserve(e.target);
    }
  }, { rootMargin: '0px 0px -10% 0px', threshold: 0.05 });
  new Set($$('.reveal', root).map((el) => el.parentElement)).forEach((box) => ioBox.observe(box));
  $$('.rv, .walk-step, .stage-wave, [data-count]', root).forEach((el, i) => {
    if (el.classList.contains('rv')) el.style.setProperty('--d', `${(i % 4) * 0.08}s`);
    io.observe(el);
  });
}
function countUp(el) {
  const to = Number(el.dataset.count);
  if (!to || calm) return;
  const t0 = performance.now();
  const step = (t) => {
    const k = clamp((t - t0) / 1400, 0, 1);
    el.textContent = Math.round(to * (1 - Math.pow(1 - k, 3)));
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
// hero titles: each line's words slide up from behind a mask
export function prepHero(root = document) {
  $$('.h-hero .line', root).forEach((l) => {
    if (l.firstElementChild?.tagName === 'SPAN' && l.dataset.ready) return;
    l.dataset.ready = '1';
    l.innerHTML = `<span>${l.innerHTML}</span>`;
  });
}

// ---- pointer effects (mouse only)
export function initPointer() {
  if (!finePointer || calm) return;
  const spot = $('#spotlight');
  let mx = innerWidth / 2, my = innerHeight / 2, queued = false;
  window.addEventListener('pointermove', (e) => {
    mx = e.clientX; my = e.clientY;
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      spot.style.setProperty('--mx', `${mx}px`);
      spot.style.setProperty('--my', `${my}px`);
    });
  }, { passive: true });

  document.addEventListener('pointermove', (e) => {
    // magnetic buttons lean towards the pointer
    const m = e.target.closest?.('.magnetic');
    if (m) {
      const r = m.getBoundingClientRect();
      m.style.setProperty('--bx', `${((e.clientX - r.left) / r.width - 0.5) * 14}px`);
      m.style.setProperty('--by', `${((e.clientY - r.top) / r.height - 0.5) * 10}px`);
    }
    // the light under the pointer on primary buttons and event rows
    const lit = e.target.closest?.('.btn-primary, .ev-row');
    if (lit) {
      const r = lit.getBoundingClientRect();
      lit.style.setProperty('--hx', `${e.clientX - r.left}px`);
      lit.style.setProperty('--hy', `${e.clientY - r.top}px`);
    }
    // playbills tilt towards the pointer, with a glare where the light catches
    const bill = e.target.closest?.('.bill');
    if (bill) {
      const r = bill.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
      bill.style.setProperty('--ry', `${(x - 0.5) * 12}deg`);
      bill.style.setProperty('--rx', `${(0.5 - y) * 10}deg`);
      bill.style.setProperty('--gx', `${x * 100}%`);
      bill.style.setProperty('--gy', `${y * 100}%`);
    }
  }, { passive: true });
  document.addEventListener('pointerout', (e) => {
    const m = e.target.closest?.('.magnetic, .bill');
    if (m && !m.contains(e.relatedTarget)) {
      for (const k of ['--bx', '--by', '--rx', '--ry']) m.style.removeProperty(k);
    }
  });
}

// ---- drag to scroll a rail sideways (mouse); touch scrolls natively
export function dragRail(rail) {
  if (!rail || rail.dataset.drag) return;
  rail.dataset.drag = '1';
  let down = null;
  rail.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    down = { x: e.clientX, left: rail.scrollLeft, moved: false };
  });
  window.addEventListener('pointermove', (e) => {
    if (!down) return;
    const dx = e.clientX - down.x;
    if (Math.abs(dx) > 5) { down.moved = true; rail.classList.add('dragging'); }
    rail.scrollLeft = down.left - dx;
  });
  window.addEventListener('pointerup', () => {
    if (!down) return;
    const moved = down.moved;
    down = null;
    setTimeout(() => rail.classList.remove('dragging'), 0);
    if (moved) rail.addEventListener('click', (ev) => ev.preventDefault(), { capture: true, once: true });
  });
  // vertical wheel moves the rail sideways while it can still move
  rail.addEventListener('wheel', (e) => {
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    const max = rail.scrollWidth - rail.clientWidth;
    if ((e.deltaY > 0 && rail.scrollLeft >= max - 1) || (e.deltaY < 0 && rail.scrollLeft <= 0)) return;
    e.preventDefault();
    e.stopPropagation();
    rail.scrollLeft += e.deltaY;
  }, { passive: false });
}

// ---- scroll-linked: parallax images, the nav's background, marquee speed
export function initScrollFx() {
  const nav = $('#nav');
  let lastY = 0;
  const tick = () => {
    const y = window.scrollY;
    nav.classList.toggle('solid', y > 40 || document.body.classList.contains('no3d'));
    const down = y > lastY + 4, up = y < lastY - 4;
    if (down && y > 400 && !document.body.classList.contains('menu-open')) nav.classList.add('tuck');
    if (up || y < 200) nav.classList.remove('tuck');
    lastY = y;
    if (!calm) {
      for (const img of $$('.view:not([hidden]) .blob img, .view:not([hidden]) .walk-step img')) {
        const r = img.parentElement.getBoundingClientRect();
        if (r.bottom < 0 || r.top > innerHeight) continue;
        img.style.setProperty('--py', `${((r.top + r.height / 2 - innerHeight / 2) * -0.06).toFixed(1)}px`);
      }
    }
  };
  let queued = false;
  window.addEventListener('scroll', () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; tick(); });
  }, { passive: true });
  tick();
  let marquee;
  onVelocity(({ velocity }) => {
    marquee ??= $$('.marquee-track').flatMap((t) => t.getAnimations());
    for (const a of marquee) a.playbackRate = 1 + Math.min(5, Math.abs(velocity) * 0.25);
  });
}

// ---- ink panel between pages
export function wipe(swap) {
  const w = $('#wipe');
  if (calm || !document.body.classList.contains('ready')) return swap();
  w.classList.remove('go');
  void w.offsetWidth;
  w.classList.add('go');
  setTimeout(swap, 480);
  setTimeout(() => w.classList.remove('go'), 1020);
}

// ---------------------------------------------------------------- the scroll story (home page)
// One rAF loop reads the scroll position once and drives everything that moves with it:
//  · [data-cam] chapters blend the 3D camera between viewpoints (balcony → aisle → a seat → the stage)
//  · [data-speed] layers drift at their own pace (parallax), [data-drift] type slides sideways
//  · .pin sections hold still while their rail of playbills slides horizontally
//  · .sec-clay's plaster background moves slower than the page
//  · the chapter index on the right follows along
const wide = matchMedia('(min-width: 901px)');
let storyVenue = () => null;
let pins = [];

export function layoutPins(root = document) {
  storyCache = null;
  for (const el of $$('[data-drift]')) el._travel = undefined;
  pins = $$('.pin', root).map((sec) => {
    const rail = $('.rail', sec);
    const bar = $('.pin-progress i', sec);
    if (!wide.matches || calm || !rail) {
      sec.style.height = '';
      if (rail) rail.style.transform = '';
      return null;
    }
    const travel = Math.max(0, rail.scrollWidth - innerWidth + 40);
    sec.style.height = `${innerHeight + travel}px`;
    return { sec, rail, bar, travel };
  }).filter(Boolean);
}

export function buildChapters(view) {
  const nav = $('#chapters');
  if (!nav) return;
  const secs = $$('[data-chapter]', view);
  nav.innerHTML = secs.map((s, i) => `<a href="#" data-ch="${i}"><span>${esc(s.dataset.chapter)}</span><i></i></a>`).join('');
  nav.onclick = (e) => {
    const a = e.target.closest('[data-ch]');
    if (!a) return;
    e.preventDefault();
    scrollToEl(secs[Number(a.dataset.ch)], 0);
  };
}

// the elements the loop moves, looked up once per page (not on every scroll frame)
let storyCache = null;
export function refreshStory() { storyCache = null; }
function storyEls(active) {
  if (storyCache?.active === active) return storyCache;
  const home = active?.classList.contains('view-home') ? active : null;
  storyCache = {
    active,
    cams: home ? $$('[data-cam]', home) : [],
    chapters: home ? $$('[data-chapter]', home) : [],
    links: $$('#chapters a'),
    speed: active ? $$('[data-speed]', active) : [],
    drift: active ? $$('[data-drift]', active) : [],
    clay: active ? $$('.sec-clay', active) : [],
  };
  return storyCache;
}

// One pass per frame: every position is read first, then every element is moved. Reading a box after a write
// would make the browser lay the page out again for each element ("layout thrashing"), the classic cause of
// janky scrolling on phones.
function storyFrame() {
  const active = $('.view:not([hidden])');
  const E = storyEls(active);
  const vh = innerHeight, vc = vh / 2;
  // ---- read
  const cams = E.cams.map((el) => { const r = el.getBoundingClientRect(); return { name: el.dataset.cam, c: r.top + r.height / 2 }; });
  let on = 0;
  E.chapters.forEach((s, i) => { if (s.getBoundingClientRect().top < vc) on = i; });
  const moving = calm ? null : {
    speed: E.speed.map((el) => el.getBoundingClientRect()),
    drift: E.drift.map((el) => {
      const r = el.parentElement.getBoundingClientRect();
      // how far the line must slide so its end comes fully into view (measured once; again after a resize)
      el._travel ??= Math.max(0, el.scrollWidth - el.parentElement.clientWidth + innerWidth * 0.08);
      return r;
    }),
    clay: E.clay.map((el) => el.getBoundingClientRect()),
    pins: pins.filter((p) => p.sec.isConnected && !p.sec.closest('[hidden]')).map((p) => [p, p.sec.getBoundingClientRect()]),
  };
  // ---- write
  const v = storyVenue();
  if (v && cams.length) {
    let a = cams[0], b = cams[0], t = 0;
    if (vc >= cams[cams.length - 1].c) a = b = cams[cams.length - 1];
    else if (vc > cams[0].c) {
      for (let i = 0; i < cams.length - 1; i++) {
        if (vc >= cams[i].c && vc <= cams[i + 1].c) { a = cams[i]; b = cams[i + 1]; t = (vc - a.c) / (b.c - a.c); break; }
      }
    }
    v.setStory(a.name, b.name, t);
  }
  if (E.chapters.length) E.links.forEach((l, i) => l.classList.toggle('on', i === on));
  if (!moving) return;
  E.speed.forEach((el, i) => {
    const r = moving.speed[i];
    if (r.bottom < -200 || r.top > vh + 200) return;
    el.style.transform = `translate3d(0, ${((r.top + r.height / 2 - vc) * Number(el.dataset.speed)).toFixed(1)}px, 0)`;
  });
  // the outlined words slide from their first word to their last while the band crosses the screen
  E.drift.forEach((el, i) => {
    const r = moving.drift[i];
    if (r.bottom < 0 || r.top > vh) return;
    // starts as the band rises into view, finishes (the whole line read) once it reaches the top 15% of the screen
    const p = clamp((vh - r.top) / (vh * 0.85), 0, 1);
    el.style.transform = `translate3d(${(-p * el._travel).toFixed(1)}px, 0, 0)`;
  });
  E.clay.forEach((el, i) => {
    const r = moving.clay[i];
    if (r.bottom < 0 || r.top > vh) return;
    el.style.setProperty('--bgy', `${(r.top * -0.18).toFixed(1)}px`);
  });
  for (const [p, r] of moving.pins) {
    const k = clamp(-r.top / Math.max(1, r.height - vh), 0, 1);
    p.rail.style.transform = `translate3d(${(-k * p.travel).toFixed(1)}px, 0, 0)`;
    p.bar?.style.setProperty('--p', k.toFixed(4));
  }
}

export function initStory(getVenue) {
  storyVenue = getVenue;
  let queued = false;
  const kick = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; storyFrame(); });
  };
  window.addEventListener('scroll', kick, { passive: true });
  window.addEventListener('resize', () => { layoutPins(); kick(); });
  kick();
  return kick;
}

// ---------------------------------------------------------------- cursor: a dot and a ring that grows with a label
export function initCursor() {
  if (!finePointer || calm) return;
  const cur = $('#cursor');
  if (!cur) return;
  document.body.classList.add('has-cursor');
  const ring = $('.c-ring', cur), dot = $('.c-dot', cur), label = $('b', ring);
  let x = innerWidth / 2, y = innerHeight / 2, rx = x, ry = y;
  window.addEventListener('pointermove', (e) => { x = e.clientX; y = e.clientY; }, { passive: true });
  // the ring grows over links and shrinks back a moment after leaving them, so skimming across small, close-set
  // links (breadcrumbs, footer lists) doesn't make it pulse in and out
  let leave = 0;
  document.addEventListener('pointerover', (e) => {
    const big = e.target.closest?.('[data-cursor], .bill');
    const link = !big && e.target.closest?.('a, button, [role=button], input, select, textarea, label');
    clearTimeout(leave);
    const apply = () => {
      cur.classList.toggle('big', !!big);
      cur.classList.toggle('link', !!link);
      label.textContent = big ? (big.dataset.cursor || 'View') : '';
    };
    if (big || link) apply();
    else leave = setTimeout(apply, 160);
  });
  const loop = () => {
    rx += (x - rx) * 0.18;
    ry += (y - ry) * 0.18;
    dot.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    ring.style.transform = `translate3d(${rx}px, ${ry}px, 0)`;
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

// ---------------------------------------------------------------- hover labels
// One small label in the house style (a cream pill, spaced capitals, a red dot) in place of the browser's grey
// tooltip. Shown for anything with data-tip, and for icon-only buttons and links (from their accessible name),
// on hover after a short pause or on keyboard focus.
export function initTips() {
  if (!finePointer) return;
  const tip = document.createElement('div');
  tip.className = 'tip';
  tip.setAttribute('aria-hidden', 'true');
  document.body.append(tip);
  let cur = null, timer = 0;
  const textOf = (el) => el.dataset.tip || el.getAttribute('aria-label') || '';
  const target = (node) => {
    const el = node?.closest?.('[data-tip], a[aria-label], button[aria-label], [role=button][aria-label]');
    if (!el) return null;
    if (el.dataset.tip) return el;
    return el.textContent.trim() ? null : el; // labelled controls that already show their words need no tip
  };
  const hide = () => { cur = null; clearTimeout(timer); tip.classList.remove('on'); };
  const show = (el) => {
    const text = textOf(el);
    if (!text || !el.isConnected) return;
    cur = el;
    tip.textContent = text;
    const r = el.getBoundingClientRect();
    const w = tip.offsetWidth, h = tip.offsetHeight;
    const x = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2));
    const y = r.bottom + 10 + h > innerHeight - 8 ? r.top - 10 - h : r.bottom + 10;
    tip.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
    tip.classList.add('on');
  };
  document.addEventListener('pointerover', (e) => {
    const el = target(e.target);
    if (el === cur) return;
    hide();
    if (el) timer = setTimeout(() => show(el), 260);
  });
  document.addEventListener('focusin', (e) => {
    const el = target(e.target);
    if (el && el.matches(':focus-visible')) show(el);
  });
  document.addEventListener('focusout', hide);
  document.addEventListener('pointerdown', hide);
  window.addEventListener('scroll', hide, { passive: true });
  window.addEventListener('hashchange', hide);
}

// ---------------------------------------------------------------- "Find your view": a tiny seat plan where seats light up
export function initFindView() {
  const g = $('#fvGrid');
  if (!g || g.childElementCount) return;
  g.innerHTML = '<i></i>'.repeat(27);
  const cells = $$('i', g);
  const light = () => {
    cells.forEach((c) => c.classList.remove('on'));
    const pick = new Set();
    while (pick.size < 2) pick.add(9 + Math.floor(Math.random() * 18));
    pick.forEach((i) => cells[i].classList.add('on'));
  };
  light();
  if (!calm) setInterval(light, 1800);
}
