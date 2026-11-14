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

// ---- velvet sweep between pages
export function wipe(swap) {
  const w = $('#wipe');
  if (calm || !document.body.classList.contains('ready')) return swap();
  w.classList.remove('go');
  void w.offsetWidth;
  w.classList.add('go');
  setTimeout(swap, 420);
  setTimeout(() => w.classList.remove('go'), 950);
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

function storyFrame() {
  const view = $('.view-home:not([hidden])');
  const vc = innerHeight / 2;
  if (view) {
    // camera chapters
    const cams = $$('[data-cam]', view).map((el) => {
      const r = el.getBoundingClientRect();
      return { name: el.dataset.cam, c: r.top + r.height / 2 };
    });
    const v = storyVenue();
    if (v && cams.length) {
      let a = cams[0], b = cams[0], t = 0;
      if (vc >= cams[cams.length - 1].c) a = b = cams[cams.length - 1];
      else if (vc > cams[0].c) {
        for (let i = 0; i < cams.length - 1; i++) {
          if (vc >= cams[i].c && vc <= cams[i + 1].c) {
            a = cams[i]; b = cams[i + 1];
            t = (vc - a.c) / (b.c - a.c);
            break;
          }
        }
      }
      v.setStory(a.name, b.name, t);
    }
    // chapter index
    const secs = $$('[data-chapter]', view);
    let on = 0;
    secs.forEach((s, i) => { if (s.getBoundingClientRect().top < vc) on = i; });
    $$('#chapters a').forEach((a, i) => a.classList.toggle('on', i === on));
  }
  if (calm) return;
  const active = $('.view:not([hidden])');
  if (!active) return;
  for (const el of $$('[data-speed]', active)) {
    const r = el.getBoundingClientRect();
    if (r.bottom < -200 || r.top > innerHeight + 200) continue;
    el.style.transform = `translate3d(0, ${((r.top + r.height / 2 - vc) * Number(el.dataset.speed)).toFixed(1)}px, 0)`;
  }
  for (const el of $$('[data-drift]', active)) {
    const r = el.parentElement.getBoundingClientRect();
    if (r.bottom < 0 || r.top > innerHeight) continue;
    el.style.transform = `translate3d(${((r.top - innerHeight) * Number(el.dataset.drift)).toFixed(1)}px, 0, 0)`;
  }
  for (const el of $$('.sec-clay', active)) {
    const r = el.getBoundingClientRect();
    if (r.bottom < 0 || r.top > innerHeight) continue;
    el.style.setProperty('--bgy', `${(r.top * -0.18).toFixed(1)}px`);
  }
  for (const p of pins) {
    if (!p.sec.isConnected || p.sec.closest('[hidden]')) continue;
    const r = p.sec.getBoundingClientRect();
    const k = clamp(-r.top / Math.max(1, r.height - innerHeight), 0, 1);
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
  document.addEventListener('pointerover', (e) => {
    const big = e.target.closest?.('[data-cursor], .bill');
    const link = !big && e.target.closest?.('a, button, [role=button], input, select, textarea, label');
    cur.classList.toggle('big', !!big);
    cur.classList.toggle('link', !!link);
    label.textContent = big ? (big.dataset.cursor || 'View') : '';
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
