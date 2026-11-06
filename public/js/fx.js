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
let io;
export function reveal(root = document) {
  if (calm) {
    $$('[data-split], .rv, .walk-step, .stage-wave', root).forEach((el) => el.classList.add('in'));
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
