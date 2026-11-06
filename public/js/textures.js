// Materials for the 3D hall, drawn once on canvases (no downloads) or taken from the venue's own photos
// (clay plaster, black stone, stage boards: /img/punchi/tex/*.webp). Everything is small and tileable.
import * as THREE from 'three';

// ---- seeded value noise (for walls that aren't perfectly flat, and for drawing textures)
export function rng(seed = 1) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}
const perm = (() => {
  const r = rng(91);
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
  return [...p, ...p];
})();
const fade = (t) => t * t * (3 - 2 * t);
const lerp = (a, b, t) => a + (b - a) * t;
function hash2(x, y) { return perm[(perm[x & 255] + y) & 255] / 255; }
export function noise2(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = fade(xf), v = fade(yf);
  return lerp(lerp(hash2(xi, yi), hash2(xi + 1, yi), u), lerp(hash2(xi, yi + 1), hash2(xi + 1, yi + 1), u), v);
}
export function fbm(x, y, oct = 4) {
  let a = 0, f = 1, amp = 0.5, n = 0;
  for (let i = 0; i < oct; i++) { a += amp * noise2(x * f, y * f); n += amp; f *= 2.03; amp *= 0.5; }
  return a / n;
}

function canvas(w, h = w) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}
function tex(c, { repeat = [1, 1], srgb = true, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(...repeat);
  t.anisotropy = aniso;
  return t;
}
// cloudy speckle: many soft dots, cheap and good-looking at small sizes
function speckle(g, w, h, n, r, colors, alpha, seed) {
  const R = rng(seed);
  for (let i = 0; i < n; i++) {
    g.globalAlpha = alpha * (0.4 + R() * 0.6);
    g.fillStyle = colors[Math.floor(R() * colors.length)];
    g.beginPath();
    g.arc(R() * w, R() * h, r * (0.3 + R()), 0, Math.PI * 2);
    g.fill();
  }
  g.globalAlpha = 1;
}

export function photoTexture(url, { repeat = [1, 1], onLoad } = {}) {
  const t = new THREE.TextureLoader().load(url, onLoad);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(...repeat);
  t.anisotropy = 8;
  return t;
}

// Board-formed concrete: the ceiling over the stalls (grey, with the marks of the timber shuttering)
export function concreteTexture() {
  const [c, g] = canvas(512);
  g.fillStyle = '#5d5a55';
  g.fillRect(0, 0, 512, 512);
  speckle(g, 512, 512, 2600, 6, ['#6c6862', '#4d4a46', '#77736c', '#45423e'], 0.35, 3);
  const R = rng(5);
  for (let y = 0; y < 512; y += 64) {
    g.fillStyle = `rgba(${R() < 0.5 ? '255,255,255' : '0,0,0'},${0.03 + R() * 0.05})`;
    g.fillRect(0, y, 512, 64);
    g.fillStyle = 'rgba(0,0,0,0.35)';
    g.fillRect(0, y, 512, 2);
  }
  return tex(c);
}

// Pale grey concrete screed of the stalls floor and the stair treads
export function floorTexture() {
  const [c, g] = canvas(512);
  g.fillStyle = '#8f8b84';
  g.fillRect(0, 0, 512, 512);
  speckle(g, 512, 512, 3000, 9, ['#a19c94', '#7d7973', '#96918a', '#6f6b66'], 0.3, 11);
  speckle(g, 512, 512, 300, 26, ['#6a665f', '#a8a39a'], 0.08, 12);
  return tex(c);
}

// Vertical timber panelling behind the balcony
export function timberTexture() {
  const [c, g] = canvas(512);
  const R = rng(21);
  const w = 32;
  for (let x = 0; x < 512; x += w) {
    const h = 18 + R() * 10, l = 24 + R() * 12;
    g.fillStyle = `hsl(${h},55%,${l}%)`;
    g.fillRect(x, 0, w, 512);
    for (let k = 0; k < 14; k++) { // grain
      g.strokeStyle = `rgba(30,12,4,${0.08 + R() * 0.18})`;
      g.lineWidth = 0.6 + R() * 1.4;
      const gx = x + R() * w;
      g.beginPath();
      g.moveTo(gx, 0);
      for (let y = 0; y <= 512; y += 32) g.lineTo(gx + Math.sin(y * 0.02 + k) * 2, y);
      g.stroke();
    }
    g.fillStyle = 'rgba(10,4,0,0.75)';
    g.fillRect(x, 0, 2, 512);
    g.fillStyle = 'rgba(255,220,180,0.08)';
    g.fillRect(x + 2, 0, 2, 512);
  }
  return tex(c);
}

// Crushed velvet for the house curtain and the pelmet (folds come from the geometry; this adds the pile)
export function velvetTexture(base = '#7a0d2a') {
  const [c, g] = canvas(256);
  g.fillStyle = base;
  g.fillRect(0, 0, 256, 256);
  const R = rng(31);
  for (let i = 0; i < 900; i++) {
    g.fillStyle = `rgba(${R() < 0.4 ? '255,255,255' : '0,0,0'},${0.01 + R() * 0.03})`;
    g.fillRect(R() * 256, R() * 256, 2 + R() * 4, 10 + R() * 40);
  }
  return tex(c, { repeat: [3, 1] });
}

// The white cyclorama at the back of the stage: soft cloth with faint seams and a wash of light from above
export function cycTexture() {
  const [c, g] = canvas(512, 256);
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#c9d3e4');
  grad.addColorStop(0.55, '#e7ecf4');
  grad.addColorStop(1, '#b8bfcb');
  g.fillStyle = grad;
  g.fillRect(0, 0, 512, 256);
  for (let x = 64; x < 512; x += 128) {
    g.fillStyle = 'rgba(90,100,120,0.10)';
    g.fillRect(x, 0, 2, 256);
  }
  speckle(g, 512, 256, 400, 12, ['#ffffff', '#aab3c2'], 0.05, 41);
  return tex(c, { aniso: 4 });
}

// Upholstery: channelled velvet for the chair backs (vertical ribs round the horseshoe), plain pile for cushions.
// Drawn in greys so each chair's own colour (instance colour) shows through.
export function fabricTexture(ribbed) {
  const [c, g] = canvas(256, 64);
  g.fillStyle = '#e8e8e8';
  g.fillRect(0, 0, 256, 64);
  if (ribbed) {
    for (let x = 0; x < 256; x += 12) {
      const grad = g.createLinearGradient(x, 0, x + 12, 0);
      grad.addColorStop(0, 'rgba(0,0,0,0.24)');
      grad.addColorStop(0.3, 'rgba(255,255,255,0.06)');
      grad.addColorStop(0.6, 'rgba(255,255,255,0.0)');
      grad.addColorStop(1, 'rgba(0,0,0,0.18)');
      g.fillStyle = grad;
      g.fillRect(x, 0, 12, 64);
    }
  }
  speckle(g, 256, 64, 900, 1.5, ['#ffffff', '#9a9a9a'], 0.12, ribbed ? 51 : 52);
  const t = tex(c, { aniso: 4 });
  t.repeat.set(ribbed ? 2 : 1, 1);
  return t;
}

// Lamp glare: a bright core with a soft halo and thin rays, like the phone photos of the hall
export function glareTexture() {
  const [c, g] = canvas(256);
  const r = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  r.addColorStop(0, 'rgba(255,250,235,1)');
  r.addColorStop(0.08, 'rgba(255,225,170,0.85)');
  r.addColorStop(0.3, 'rgba(255,170,90,0.18)');
  r.addColorStop(1, 'rgba(255,150,60,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 256, 256);
  g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI + 0.3;
    const lg = g.createLinearGradient(128 - Math.cos(a) * 128, 128 - Math.sin(a) * 128, 128 + Math.cos(a) * 128, 128 + Math.sin(a) * 128);
    lg.addColorStop(0, 'rgba(255,220,170,0)');
    lg.addColorStop(0.5, 'rgba(255,230,190,0.35)');
    lg.addColorStop(1, 'rgba(255,220,170,0)');
    g.strokeStyle = lg;
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(128 - Math.cos(a) * 128, 128 - Math.sin(a) * 128);
    g.lineTo(128 + Math.cos(a) * 128, 128 + Math.sin(a) * 128);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function radialTexture(inner = 'rgba(255,255,255,1)', outer = 'rgba(255,255,255,0)', size = 128) {
  const [c, g] = canvas(size);
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, inner);
  grad.addColorStop(1, outer);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Round row-letter badges and captions for the seat map
export function labelTexture(text, { w = 128, h = 128, size = 60, color = '#f3e6cf', ring = true, ringColor = 'rgba(243,230,207,0.45)', spacing = '0px', weight = 600 } = {}) {
  const [c, g] = canvas(w, h);
  if (ring) {
    g.fillStyle = 'rgba(20,12,8,0.55)';
    g.beginPath();
    g.arc(w / 2, h / 2, Math.min(w, h) * 0.4, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = ringColor;
    g.lineWidth = 3;
    g.stroke();
  }
  g.fillStyle = color;
  g.font = `${weight} ${size}px "Bricolage Grotesque", "Manrope", system-ui, sans-serif`;
  if ('letterSpacing' in g) g.letterSpacing = spacing;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, w / 2, h / 2 + 3);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// A green EXIT sign
export function exitTexture() {
  const [c, g] = canvas(256, 96);
  g.fillStyle = '#0d3b22';
  g.fillRect(0, 0, 256, 96);
  g.fillStyle = '#7dffb0';
  g.font = '700 64px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('EXIT', 128, 52);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
