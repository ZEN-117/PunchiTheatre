// Materials for the 3D hall, drawn once on canvases (no downloads) or taken from the venue's own photos
// (clay plaster, black stone, stage boards: /img/punchi/tex/*.webp). Everything is small and tileable.
import * as THREE from 'three';

// each photo is fetched and decoded once, however many materials use it
THREE.Cache.enabled = true;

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
// The stalls floor: an old cement screed, as in the photos. Cloudy grey with fine aggregate, a slab joint,
// hairline cracks, scuffs and a few stains. Tiles seamlessly (periodic noise); one tile covers 3 m.
function pnoise(x, y, P) { // value noise that repeats every P cells
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const h = (i, j) => { const v = Math.sin((((i % P) + P) % P) * 127.1 + (((j % P) + P) % P) * 311.7) * 43758.5453; return v - Math.floor(v); };
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = h(xi, yi), b = h(xi + 1, yi), c = h(xi, yi + 1), d = h(xi + 1, yi + 1);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}
function pfbm(u, v, P, oct) {
  let s = 0, amp = 0.5, f = 1;
  for (let o = 0; o < oct; o++) { s += amp * pnoise(u * P * f, v * P * f, P * f); amp *= 0.5; f *= 2; }
  return s;
}
export function floorTexture(S = 1024) {
  const [c, g] = canvas(S);
  const k = S / 1024;
  // broad mottling and worn paths: noise worked out on a 128-cell grid (padded so it wraps) and smoothed up
  // to full size by the browser, instead of per pixel (~15x cheaper, and it looks the same at this scale)
  const N = 128;
  const [nc, ng] = canvas(N + 2);
  const nimg = ng.createImageData(N + 2, N + 2);
  for (let y = 0; y < N + 2; y++) {
    for (let x = 0; x < N + 2; x++) {
      const u = (((x - 1 + N) % N) / N), v = (((y - 1 + N) % N) / N);
      const cloud = pfbm(u, v, 4, 4), wear = pfbm(u + 0.3, v, 3, 3), fine = pfbm(u, v, 32, 2);
      const kk = 0.78 + (cloud - 0.5) * 0.32 + (fine - 0.5) * 0.1 + Math.max(0, wear - 0.55) * 0.35;
      const i = (y * (N + 2) + x) * 4;
      nimg.data[i] = 168 * kk + (cloud - 0.5) * 60;
      nimg.data[i + 1] = 165 * kk;
      nimg.data[i + 2] = 158 * kk - (cloud - 0.5) * 40;
      nimg.data[i + 3] = 255;
    }
  }
  ng.putImageData(nimg, 0, 0);
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  const cell = S / N;
  g.drawImage(nc, -cell, -cell, S + 2 * cell, S + 2 * cell);
  // per-pixel grain (cheap: one random number a pixel)
  const d = g.getImageData(0, 0, S, S);
  const R = rng(31);
  for (let i = 0; i < d.data.length; i += 4) {
    const n = (R() - 0.5) * 16;
    d.data[i] += n; d.data[i + 1] += n; d.data[i + 2] += n;
  }
  g.putImageData(d, 0, 0);
  // grains of stone in the screed
  speckle(g, S, S, Math.round(9000 * k * k), 1.6 * Math.max(0.6, k), ['#d6d2ca', '#5d5a55', '#8c8780'], 0.35, 32);
  // stains: soft dark blotches
  for (let n = 0; n < 7; n++) {
    const x = R() * S, y = R() * S, r = (40 + R() * 120) * k;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, 'rgba(40,36,30,0.16)');
    gr.addColorStop(1, 'rgba(40,36,30,0)');
    for (const dx of [-S, 0, S]) for (const dy of [-S, 0, S]) { g.save(); g.translate(dx, dy); g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2); g.restore(); }
  }
  // scuffs: short pale and dark strokes from chair legs and shoes
  g.lineCap = 'round';
  for (let n = 0; n < 260; n++) {
    const x = R() * S, y = R() * S, a = R() * Math.PI, l = (6 + R() * 26) * k;
    g.strokeStyle = R() < 0.5 ? 'rgba(235,230,220,0.10)' : 'rgba(30,28,25,0.12)';
    g.lineWidth = (0.8 + R() * 1.6) * Math.max(0.6, k);
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
  }
  // hairline cracks wandering across the slab
  for (let n = 0; n < 5; n++) {
    let x = R() * S, y = R() * S, a = R() * Math.PI * 2;
    g.strokeStyle = 'rgba(28,26,23,0.5)';
    g.lineWidth = 0.9 * Math.max(0.7, k);
    g.beginPath(); g.moveTo(x, y);
    for (let j = 0; j < 40 + R() * 60; j++) { a += (R() - 0.5) * 0.7; x += Math.cos(a) * 5 * k; y += Math.sin(a) * 5 * k; g.lineTo(x, y); }
    g.stroke();
  }
  // a slab joint across the middle of the tile (every 3 m), slightly wobbly, with a pale chipped edge
  for (const [w, col] of [[3, 'rgba(32,30,27,0.75)'], [1, 'rgba(220,215,205,0.25)']]) {
    g.strokeStyle = col; g.lineWidth = w * Math.max(0.6, k);
    g.beginPath();
    for (let x = 0; x <= S; x += 16 * k) g.lineTo(x, S / 2 + (w === 1 ? 2.5 * k : 0) + Math.sin(x * 0.05 / k) * 0.8 * k);
    g.stroke();
  }
  return tex(c, { aniso: 8 });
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

// ---------------------------------------------------------------- PBR maps (normal + roughness)
// A height field (0..1 per pixel) becomes a tangent-space normal map (Sobel), so light from the lamps rakes across
// the clay, stone and boards and shows their relief, instead of lighting a flat picture of it.
export function normalFromHeight(h, w, hgt, strength = 2) {
  const [c, g] = canvas(w, hgt);
  const img = g.createImageData(w, hgt);
  const at = (x, y) => h[((y + hgt) % hgt) * w + ((x + w) % w)];
  for (let y = 0; y < hgt; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x - 1, y) + at(x - 1, y + 1));
      const dy = (at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1));
      let nx = -dx * strength, ny = -dy * strength, nz = 1;
      const l = Math.hypot(nx, ny, nz);
      const i = (y * w + x) * 4;
      img.data[i] = ((nx / l) * 0.5 + 0.5) * 255;
      img.data[i + 1] = ((-ny / l) * 0.5 + 0.5) * 255;
      img.data[i + 2] = ((nz / l) * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return c;
}
// roughness map: base ± the height (raised bits worn smoother, hollows rougher)
function roughFromHeight(h, w, hgt, base, vary) {
  const [c, g] = canvas(w, hgt);
  const img = g.createImageData(w, hgt);
  for (let i = 0; i < w * hgt; i++) {
    const v = Math.max(0, Math.min(1, base + (0.5 - h[i]) * vary)) * 255;
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return c;
}
function lumaHeight(image, w, hgt, blur = 0) {
  const [c, g] = canvas(w, hgt);
  if (blur) g.filter = `blur(${blur}px)`;
  g.drawImage(image, 0, 0, w, hgt);
  const d = g.getImageData(0, 0, w, hgt).data;
  const h = new Float32Array(w * hgt);
  for (let i = 0; i < w * hgt; i++) h[i] = (d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114) / 255;
  return h;
}
const dataTex = (c, repeat, srgb = false) => tex(c, { repeat, srgb });

// Hand-plastered clay: soft lumps, trowel marks and a network of fine drying cracks (Voronoi cell edges).
// Returns height (Float32Array) for a tileable S×S patch.
function clayHeight(S = 512, seed = 3) {
  const h = new Float32Array(S * S);
  const R = rng(seed);
  const cells = 11, pts = [];
  for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) pts.push([(i + R()) / cells, (j + R()) / cells]);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = x / S, v = y / S;
      // tileable fbm lumps
      const lump = fbm(u * 6 + 11, v * 6 + 3, 4) * 0.6 + T2(u, v) * 0.4;
      // Voronoi: distance to the nearest cell edge (wrapping), for cracks
      let d1 = 9, d2 = 9;
      for (const [px, py] of pts) {
        let dx = Math.abs(u - px), dy = Math.abs(v - py);
        dx = Math.min(dx, 1 - dx); dy = Math.min(dy, 1 - dy);
        const d = dx * dx + dy * dy;
        if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
      }
      const edge = Math.sqrt(d2) - Math.sqrt(d1);
      const crack = Math.min(1, edge / 0.005);
      h[y * S + x] = lump * 0.9 + crack * 0.06 - (1 - crack) * 0.14;
    }
  }
  return h;
}
function T2(u, v) { return fbm(u * 22 + 5, v * 22 + 9, 3); }

// The clay walls: colour from the photo of the real wall, relief and cracks from clayHeight.
export function clayPBR(url, onLoad, S = 512) {
  const h = clayHeight(S);
  const normalMap = dataTex(normalFromHeight(h, S, S, 2.6 * (S / 512)), [1, 1]);
  const roughnessMap = dataTex(roughFromHeight(h, S, S, 0.86, 0.3), [1, 1]);
  const [c, g] = canvas(S);
  const map = tex(c);
  const im = new Image();
  im.onload = () => {
    g.drawImage(im, 0, 0, S, S);
    // darken the cracks and hollows in the colour too
    const d = g.getImageData(0, 0, S, S);
    for (let i = 0; i < S * S; i++) {
      const k = 0.72 + Math.max(0, Math.min(1, h[i] + 0.1)) * 0.36;
      d.data[i * 4] *= k; d.data[i * 4 + 1] *= k; d.data[i * 4 + 2] *= k;
    }
    g.putImageData(d, 0, 0);
    map.needsUpdate = true;
    onLoad?.();
  };
  im.src = url;
  return { map, normalMap, roughnessMap };
}

// Stone, planks, concrete: relief from the picture's own light and dark (or a given drawing), plus roughness.
export function photoPBR(url, { repeat = [1, 1], strength = 2, blur = 1, rough = 0.8, vary = 0.3, onLoad, size = 512 } = {}) {
  const S = size;
  const map = photoTexture(url, { repeat });
  const normalMap = dataTex(canvas(4)[0], repeat);
  const roughnessMap = dataTex(canvas(4)[0], repeat);
  new THREE.ImageLoader().load(url, (im) => {
    const h = lumaHeight(im, S, S, blur);
    normalMap.image = normalFromHeight(h, S, S, strength * (S / 512));
    roughnessMap.image = roughFromHeight(h, S, S, rough, vary);
    // the placeholders were 4 px: drop their GPU copies so the 512 px maps are allocated afresh, not copied into 4 px
    normalMap.dispose(); roughnessMap.dispose();
    normalMap.needsUpdate = roughnessMap.needsUpdate = true;
    onLoad?.();
  });
  return { map, normalMap, roughnessMap };
}
// the same for a texture drawn on a canvas here
export function canvasPBR(texture, { strength = 2, blur = 1, rough = 0.8, vary = 0.3 } = {}) {
  const S = 512;
  const h = lumaHeight(texture.image, S, S, blur);
  const repeat = [texture.repeat.x, texture.repeat.y];
  return { map: texture, normalMap: dataTex(normalFromHeight(h, S, S, strength), repeat), roughnessMap: dataTex(roughFromHeight(h, S, S, rough, vary), repeat) };
}

// Upholstery cloth for the chairs' slipcovers: a fine plain weave with soft creases where the cover wrinkles.
// Tiles seamlessly (whole-number frequencies only); near-white so each chair's own colour tints it.
export function clothPBR() {
  const S = 256, h = new Float32Array(S * S);
  const [c, g] = canvas(S);
  const img = g.createImageData(S, S);
  const R = rng(77);
  const folds = Array.from({ length: 7 }, () => [Math.round(R() * 4 - 2) || 1, Math.round(R() * 6 - 3), R() * 6.28, 0.3 + R() * 0.7]);
  const norm = folds.reduce((a, f) => a + f[3], 0);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = x / S, v = y / S;
      let w = 0;
      for (const [a, b, p, k] of folds) w += k * (0.5 + 0.5 * Math.sin(Math.PI * 2 * (a * u + b * v) + p)); // gentle, rounded folds
      w /= norm;
      const weave = Math.sin(u * Math.PI * 2 * 64) * Math.sin(v * Math.PI * 2 * 64);
      const i = y * S + x;
      h[i] = w * 0.9 + weave * 0.02;
      const shade = 236 * (0.86 + 0.14 * w) * (1 + weave * 0.02);
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = shade;
      img.data[i * 4 + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  speckle(g, S, S, 700, 1, ['#ffffff', '#8a8a8a'], 0.1, 53);
  const map = tex(c, { repeat: [2, 2], aniso: 8 });
  const normalMap = dataTex(normalFromHeight(h, S, S, 1.6), [2, 2]);
  return { map, normalMap };
}
