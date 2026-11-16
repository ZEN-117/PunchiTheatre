// The Namel Malini Punchi Theatre in 3D, modelled on the photos of the real room:
// a raised wooden stage whose front swells in an S-curve, black lime-flecked stone round the proscenium,
// crimson house curtains under a magenta fringed pelmet, black legs and a white cyclorama; hand-plastered
// ochre clay walls, a board-formed concrete ceiling with lighting bars, a balcony on a black fascia that
// hangs over rows E–H, timber panelling behind it, and the hall's tub armchairs in mixed red, blue, green
// and navy with black frames and wooden arms.
//
// Seat map mode lifts the ceiling away and slides the balcony back to where the box plan draws it, so every
// seat can be seen and picked; from a seat everything is back in its real place.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { ROW_GAP } from '../shared/layout.js';
import { STAGE_LIP, STAGE_H, STAGE_FOCUS_Z, STAGE_HALF, PROS_Z, stageLipZ, seatYaw, seatView, VIEW_KEY, VIEW_COLOR } from '../shared/stage.js';
import * as T from './textures.js';

export { STAGE_LIP, seatYaw, seatView, VIEW_KEY };

// ---- room dimensions (metres). x across (seat 1 side is +x), y up, z from the stage towards the back.
const HALL_X = 7.3; // side walls
const BACK_Z = 7.35; // back wall of the stalls and the balcony
const CEIL = 6.1;
const PROS_HALF = 4.7; // half-width of the proscenium opening
const PROS_TOP = STAGE_H + 3.7;
const STAGE_BACK = -5.6;
const WING = PROS_HALF + 1.2; // the stage floor runs on into the wings
const EYE = 1.15; // seated eye height above the seat's floor
const UP = new THREE.Vector3(0, 1, 0);
const BACK_LAMPS = [-3.3, 0.6]; // x of the back-wall lamps (the exit door is at x = -1.4)
const CORNER_R = 1.4; // the clay curves round into the proscenium wall
const L_LABELS = 2; // map-only extras (row letters, captions, seat beams)
const BAL_DROP = -1.7; // the seat map lowers the balcony too, so its front never hides row H

const FinishShader = {
  uniforms: { tDiffuse: { value: null }, time: { value: 0 }, vignette: { value: 0.42 }, grain: { value: 0.045 }, fringe: { value: 0.0016 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float time, vignette, grain, fringe; varying vec2 vUv;
    float rand(vec2 c){ return fract(sin(dot(c, vec2(12.9898, 78.233))) * 43758.5453); }
    void main(){
      vec2 d = vUv - 0.5;
      float r2 = dot(d, d);
      vec3 col;
      col.r = texture2D(tDiffuse, vUv + d * fringe * r2 * 8.0).r;
      col.g = texture2D(tDiffuse, vUv).g;
      col.b = texture2D(tDiffuse, vUv - d * fringe * r2 * 8.0).b;
      col *= mix(1.0, smoothstep(0.85, 0.15, r2 * 2.2), vignette);
      col += (rand(vUv * 1000.0 + time) - 0.5) * grain;
      gl_FragColor = vec4(col, 1.0);
    }`,
};

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, t) => a + (b - a) * t;

// The hall's upholstery, sampled from the photos (backs and cushions are often different colours)
const FABRIC = ['#8f1424', '#a8192a', '#651428', '#24348a', '#2c3c9e', '#1a2150', '#1a6634', '#145330', '#22285a', '#7e1830'];
const FABRIC_W = [3, 2, 3, 3, 2, 4, 2, 2, 3, 2];

function isSoftwareGL(renderer) {
  try {
    const gl = renderer.getContext();
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '');
    return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
  } catch {
    return false;
  }
}

// Soft volumetric beam (open cone) fading towards its source, for haze in the lights
// fromTop: brightest at the cone's apex (a lantern's beam); otherwise brightest at its foot (a seat's spotlight)
function beamMaterial(color, opacity, fromTop = false) {
  return new THREE.ShaderMaterial({
    uniforms: { color: { value: new THREE.Color(color) }, opacity: { value: opacity }, flip: { value: fromTop ? 1 : 0 } },
    vertexShader: `varying float vH; varying float vEdge;
      void main(){ vH = uv.y; vec4 mv = modelViewMatrix * vec4(position,1.0);
        vec3 n = normalize(normalMatrix * normal); vEdge = abs(dot(n, normalize(-mv.xyz)));
        gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform vec3 color; uniform float opacity; uniform float flip; varying float vH; varying float vEdge;
      void main(){ float along = mix(1.0 - vH, 0.25 + 0.75 * vH, flip);
        float a = pow(along, 1.4) * pow(vEdge, 1.6) * opacity; gl_FragColor = vec4(color * a, a); }`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
  });
}

// ---------------------------------------------------------------- the armchair
// The hall's chairs, from the photos (facing -z): a tall arched back, upholstered like a pillow and wrapping
// round into low arms; a thick separate seat cushion; a black tube that traces the arch and runs down into
// the front legs; flat wooden arm rests; a wire grill under the seat front.
const CH = { R: 0.25, TH: 1.05, CZ: 0.04, SEAT: 0.42, ARM: 0.6, TOP: 0.97, AX: 0.235, FZ: -0.22 };
const chTop = (u) => CH.ARM + (CH.TOP - CH.ARM) * Math.pow(Math.max(0, 1 - (2 * u - 1) ** 2), 0.62); // the arch
const chLean = (y) => Math.max(0, y - CH.SEAT) * 0.16;

// A closed, rounded "pillow": two sheets either side of a mid-surface, pinched together at the rim so the edge
// rolls over smoothly (shared rim vertices, smooth normals)
function pillow(mid, nrm, NU, NV, half, puff = 0.32) {
  const pos = [], uv = [], idx = [];
  for (const side of [1, -1]) {
    const base = pos.length / 3;
    for (let j = 0; j <= NV; j++) {
      for (let i = 0; i <= NU; i++) {
        const u = i / NU, v = j / NV;
        const e = Math.pow(Math.max(0, 16 * u * (1 - u) * v * (1 - v)), puff);
        const m = mid(u, v), n = nrm(u, v), t = half * e * side;
        pos.push(m[0] + n[0] * t, m[1] + n[1] * t, m[2] + n[2] * t);
        uv.push(u, v);
      }
    }
    // wind each sheet so it faces away from the other
    const P = (i, j) => new THREE.Vector3(...pos.slice((base + j * (NU + 1) + i) * 3, (base + j * (NU + 1) + i) * 3 + 3));
    const ci = NU >> 1, cj = NV >> 1;
    const face = P(ci + 1, cj).sub(P(ci, cj)).cross(P(ci + 1, cj + 1).sub(P(ci, cj)));
    const out = new THREE.Vector3(...nrm(ci / NU, cj / NV)).multiplyScalar(side);
    const flip = face.dot(out) < 0;
    for (let j = 0; j < NV; j++) {
      for (let i = 0; i < NU; i++) {
        const a = base + j * (NU + 1) + i, b = a + 1, c = a + NU + 1, d = c + 1;
        if (flip) idx.push(a, d, b, a, c, d);
        else idx.push(a, b, d, a, d, c);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  const merged = mergeVertices(g, 1e-5);
  merged.computeVertexNormals();
  return merged;
}

function chairParts() {
  const { R, TH, CZ, SEAT, ARM, AX, FZ } = CH;
  // the back: mid-surface on a shallow arc, from just under the cushion up to the arch
  const th = (u) => (2 * u - 1) * TH;
  const back = pillow(
    (u, v) => {
      const y = SEAT - 0.04 + v * (chTop(u) - (SEAT - 0.04));
      return [Math.sin(th(u)) * R, y, CZ + Math.cos(th(u)) * R + chLean(y)];
    },
    (u) => [-Math.sin(th(u)), 0, -Math.cos(th(u))],
    24, 12, 0.045,
  );

  // the seat cushion: a soft box whose top swells a little in the middle
  const cushion = new RoundedBoxGeometry(0.44, 0.12, 0.42, 3, 0.05);
  const cp = cushion.attributes.position;
  for (let i = 0; i < cp.count; i++) {
    const x = cp.getX(i) / 0.22, y = cp.getY(i), z = cp.getZ(i) / 0.21;
    if (y > 0) cp.setY(i, y + 0.022 * Math.max(0, 1 - x * x) * Math.max(0, 1 - z * z) * (y / 0.06));
  }
  cushion.computeVertexNormals();
  cushion.translate(0, SEAT + 0.02, -0.05);

  // black tube: front-left leg → along the arm → round the arch → along the other arm → front-right leg
  const edge = (u, lift = 0.012, out = 0.012) => {
    const y = chTop(u) + lift;
    return new THREE.Vector3(Math.sin(th(u)) * (R + out), y, CZ + Math.cos(th(u)) * (R + out) + chLean(y));
  };
  const pts = [];
  const armZ = edge(0, 0).z;
  pts.push(new THREE.Vector3(-AX, 0, FZ), new THREE.Vector3(-AX, ARM * 0.5, FZ), new THREE.Vector3(-AX, ARM - 0.04, FZ), new THREE.Vector3(-AX, ARM, FZ + 0.04));
  pts.push(new THREE.Vector3(-AX, ARM, (FZ + armZ) / 2), new THREE.Vector3(-AX + 0.004, ARM, armZ - 0.05));
  for (let i = 0; i <= 24; i++) pts.push(edge(i / 24));
  pts.push(new THREE.Vector3(AX - 0.004, ARM, armZ - 0.05), new THREE.Vector3(AX, ARM, (FZ + armZ) / 2));
  pts.push(new THREE.Vector3(AX, ARM, FZ + 0.04), new THREE.Vector3(AX, ARM - 0.04, FZ), new THREE.Vector3(AX, ARM * 0.5, FZ), new THREE.Vector3(AX, 0, FZ));
  const frame = [new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'centripetal'), 90, 0.011, 5, false)];
  // back legs, seat rails and the wire grill under the seat front
  for (const sx of [-1, 1]) {
    frame.push(new THREE.CylinderGeometry(0.011, 0.011, SEAT - 0.03, 6).translate(sx * 0.18, (SEAT - 0.03) / 2, 0.19));
    frame.push(new THREE.BoxGeometry(0.014, 0.014, 0.42).translate(sx * AX, SEAT - 0.05, -0.01));
  }
  frame.push(new THREE.BoxGeometry(AX * 2, 0.014, 0.014).translate(0, SEAT - 0.05, FZ));
  frame.push(new THREE.BoxGeometry(AX * 2, 0.012, 0.012).translate(0, 0.06, FZ));
  for (let i = 0; i < 11; i++) frame.push(new THREE.CylinderGeometry(0.0035, 0.0035, SEAT - 0.11, 4).translate(-0.2 + i * 0.04, 0.06 + (SEAT - 0.11) / 2, FZ));

  // wooden arm rests on top of the arm tubes
  const arms = [];
  for (const sx of [-1, 1]) arms.push(new RoundedBoxGeometry(0.052, 0.03, 0.34, 1, 0.011).translate(sx * AX, ARM + 0.026, FZ + 0.13));

  const clean = (list, keepUv = false) => mergeGeometries(list.map((g) => {
    const f = g.index ? g.toNonIndexed() : g;
    for (const k of Object.keys(f.attributes)) if (k !== 'position' && k !== 'normal' && !(keepUv && k === 'uv')) f.deleteAttribute(k);
    return f;
  }));
  return { shell: back, cushion, frame: clean(frame), arms: clean(arms) };
}

// World-space UVs (S metres per texture tile) on a box or plane at offset o, so the floor texture keeps one
// scale on every tier, riser and slab instead of stretching across each 14 m step
function floorUV(geo, o = [0, 0, 0], S = 3) {
  const p = geo.attributes.position, n = geo.attributes.normal, uv = geo.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) + o[0], y = p.getY(i) + o[1], z = p.getZ(i) + o[2];
    if (Math.abs(n.getY(i)) > 0.5) uv.setXY(i, x / S, z / S);
    else if (Math.abs(n.getZ(i)) > 0.5) uv.setXY(i, x / S, y / S);
    else uv.setXY(i, z / S, y / S);
  }
  uv.needsUpdate = true;
  return geo;
}

// A lumpy hand-plastered wall: a subdivided plane pushed in and out by noise, shaded darker at the foot
function clayWall(w, h, { seed = 1, amp = 0.09, uvScale = 2.6, grime = true } = {}) {
  const sx = Math.max(8, Math.round(w * 3)), sy = Math.max(4, Math.round(h * 3));
  const g = new THREE.PlaneGeometry(w, h, sx, sy);
  const pos = g.attributes.position, uv = g.attributes.uv;
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i);
    const n = T.fbm(x * 0.45 + seed * 7.1, y * 0.45 + seed * 3.3, 4);
    pos.setZ(i, (n - 0.5) * 2 * amp + (T.noise2(x * 2.2 + seed, y * 2.2) - 0.5) * amp * 0.35);
    uv.setXY(i, (x + w / 2) / uvScale, (y + h / 2) / uvScale);
    const yy = (y + h / 2) / h;
    let shade = 0.78 + T.fbm(x * 0.25 + seed * 11, y * 0.25 + 4, 3) * 0.45;
    if (grime) shade *= 0.72 + 0.28 * Math.min(1, yy * 3.5); // darker near the floor
    col[i * 3] = shade; col[i * 3 + 1] = shade * 0.98; col[i * 3 + 2] = shade * 0.95;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

function disposeTree(obj) {
  obj.traverse((o) => {
    o.geometry?.dispose();
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) if (!m.userData.shared) m.dispose();
  });
}

export class Venue {
  constructor({ main, layout, onSeatClick, onHover, onReady }) {
    this.canvas = main;
    this.onSeatClick = onSeatClick || (() => {});
    this.onHover = onHover || (() => {});
    this.unavailable = new Set();
    this.blockedSet = new Set();
    this.selected = new Set();
    this.hoverIndex = -1;
    this.current = null;
    this.mode = 'intro';
    this.anim = null;
    this.look = { yaw: 0, pitch: 0, tyaw: 0, tpitch: 0 };
    this.pointer = new THREE.Vector2();
    this.parallax = { x: 0, y: 0, tx: 0, ty: 0 };
    this.explode = { v: 0, to: 0 }; // 0 = real room, 1 = seat-map view (balcony slid back, roof off)
    this.curtain = { v: 0, to: 0 }; // 0 = closed, 1 = open
    this.active = true;
    this.clock = new THREE.Clock();

    this.renderer = new THREE.WebGLRenderer({ canvas: main, antialias: true, powerPreference: 'high-performance' });
    // filmic response: soft highlight roll-off on the lamps and the white cyc, rich fabric colours
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    // Quality: 2 = shadows, ambient occlusion, bloom and film finish at full resolution; 1 = none of those
    // (phones, slow frames); 0 = still pictures (no GPU)
    const phoneish = matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 820;
    this.quality = isSoftwareGL(this.renderer) ? 0 : phoneish ? 1 : 2;
    this.renderer.shadowMap.enabled = this.quality === 2;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.perf = { avgGap: 16, frames: 0, last: 0 };

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#0b0806');
    this.fog = new THREE.FogExp2('#0b0806', 0.018);
    this.scene.fog = this.fog;
    this.camera = new THREE.PerspectiveCamera(44, 1, 0.05, 120);
    this.raycaster = new THREE.Raycaster();
    // soft image-based light: the room's surfaces pick up gentle reflections and bounce instead of going flat
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.05;
    pmrem.dispose();

    this.buildMaterials(onReady);
    this.buildLights();
    this.buildStatic();

    this.controls = new OrbitControls(this.camera, main);
    Object.assign(this.controls, {
      enableDamping: true, dampingFactor: 0.08, screenSpacePanning: false,
      minPolarAngle: 0.08, maxPolarAngle: 1.36, minAzimuthAngle: -1.6, maxAzimuthAngle: 1.6,
      minDistance: 4, maxDistance: 46, zoomSpeed: 0.9, rotateSpeed: 0.55,
    });
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    this.controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };
    this.controls.enabled = false;
    this.controls.addEventListener('change', () => {
      const t = this.controls.target;
      t.x = clamp(t.x, -HALL_X + 1, HALL_X - 1);
      t.z = clamp(t.z, -5, 12);
      this.dirty = true;
    });

    // render → ambient occlusion (chairs sit in their own soft shadow, corners darken) → bloom on the lamps →
    // tone mapping → film finish (vignette, grain, faint lens fringing)
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.gtao = new GTAOPass(this.scene, this.camera, 512, 512);
    this.gtao.blendIntensity = 0.9;
    this.gtao.updateGtaoMaterial({ radius: 0.3, distanceExponent: 1.5, thickness: 0.6, scale: 1, samples: 12 });
    this.gtao.blendIntensity = 0.75;
    this.gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
    this.composer.addPass(this.gtao);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.42, 0.45, 0.93);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.finish = new ShaderPass(FinishShader);
    this.composer.addPass(this.finish);
    this.applyQuality();

    this.setTheme('dark');
    this.setLayout(layout);
    this.bindPointer();
    this.resize();
    new ResizeObserver(() => this.resize()).observe(main);
    this.introPose(0);
    // compile every shader before the first frame, in the background where the browser can
    // (KHR_parallel_shader_compile), so the page and its loader don't freeze; draw once done (or after 4 s anyway)
    const go = () => { if (!this.started) { this.started = true; this.renderer.setAnimationLoop(() => this.tick()); } };
    const compiling = this.renderer.compileAsync ? this.renderer.compileAsync(this.scene, this.camera) : Promise.resolve();
    Promise.race([compiling, new Promise((r) => setTimeout(r, 4000))]).then(go, go);
  }

  // ---------------------------------------------------------------- materials
  // Physically based materials: every surface gets a normal map (relief that catches the lamps' raking light)
  // and a roughness map, and reflects the room through a soft environment light.
  buildMaterials(onReady) {
    let pending = 3;
    const loaded = () => { this.dirty = true; if (--pending === 0) onReady?.(); };
    const shared = (m) => ((m.userData.shared = true), m);
    const std = (o) => shared(new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, ...o }));
    // phones (quality < 2) get half-size generated textures: a quarter of the start-up work, and they can't show more
    const big = this.quality === 2, size = big ? 512 : 256;
    const clay = T.clayPBR('/img/punchi/tex/clay.webp', loaded, size);
    const stone = T.photoPBR('/img/punchi/tex/stone.webp', { repeat: [1 / 2.2, 1 / 2.2], strength: 3, blur: 1, rough: 0.82, vary: 0.4, onLoad: loaded, size });
    const planks = T.photoPBR('/img/punchi/tex/planks.webp', { repeat: [1 / 3.2, 1 / 3.2], strength: 2.4, blur: 0.6, rough: 0.62, vary: 0.5, onLoad: loaded, size });
    const apron = T.photoPBR('/img/punchi/tex/stone.webp', { repeat: [1.2, 1.2], strength: 2, rough: 0.85, size });
    const stoneFlat = T.photoPBR('/img/punchi/tex/stone.webp', { repeat: [1 / 2.2, 1 / 2.2], strength: 3, rough: 0.85, vary: 0.4, size });
    const concrete = T.canvasPBR(T.concreteTexture(), { strength: 1.4, rough: 0.92, vary: 0.2 });
    const floor = T.canvasPBR(T.floorTexture(big ? 1024 : 512), { strength: 1.6, blur: 0.4, rough: 0.72, vary: 0.35 });
    const timber = T.canvasPBR(T.timberTexture(), { strength: 2.2, blur: 0.5, rough: 0.55, vary: 0.3 });
    for (const t of [clay, stone, planks, concrete, floor, timber, stoneFlat, apron]) for (const k of ['map', 'normalMap', 'roughnessMap']) t[k].anisotropy = 8;
    const velvet = (hex) => shared(new THREE.MeshPhysicalMaterial({ map: T.velvetTexture(hex), color: '#ffffff', roughness: 0.95, sheen: 1, sheenRoughness: 0.42, sheenColor: new THREE.Color(hex).lerp(new THREE.Color('#ffffff'), 0.12), side: THREE.DoubleSide }));
    this.tex = { glare: T.glareTexture(), pool: T.radialTexture('rgba(255,255,255,0.9)', 'rgba(255,255,255,0)'), shadow: T.radialTexture('rgba(0,0,0,0.55)', 'rgba(0,0,0,0)') };
    this.mat = {
      clay: std({ ...clay, vertexColors: true, color: '#e6c99c', normalScale: new THREE.Vector2(1.4, 1.4) }),
      stone: std({ ...stone, color: '#d8d8d8' }),
      stoneFlat: std({ ...stoneFlat, color: '#8f8d8a' }),
      concrete: std({ ...concrete, color: '#8c867e' }),
      floor: std({ ...floor, color: '#c9c5bd' }),
      riser: std({ ...floor, color: '#7d7973' }), // the step faces: the same screed, in shadow
      stageTop: std({ ...planks, color: '#d9c7b2', normalScale: new THREE.Vector2(1.2, 1.2) }),
      apron: std({ ...apron, color: '#7a5a42' }),
      timber: std({ ...timber, color: '#e2b98f' }),
      black: std({ color: '#121112', roughness: 1 }),
      fascia: std({ color: '#1b1a19', roughness: 0.8 }),
      metal: std({ color: '#1a1a1a', roughness: 0.38, metalness: 0.7 }),
      rail: std({ color: '#2b2b2a', roughness: 0.35, metalness: 0.8 }),
      wood: std({ color: '#5a2c16', roughness: 0.42 }),
      door: std({ color: '#6b2a1a', roughness: 0.5 }),
      velvet: velvet('#8c0f2c'),
      pelmet: velvet('#b3196b'),
      legs: velvet('#141418'),
      cyc: shared(new THREE.MeshBasicMaterial({ map: T.cycTexture(), color: new THREE.Color(0.58, 0.61, 0.68), fog: false })),
      glow: shared(new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffd9a0').multiplyScalar(3) })),
      lens: shared(new THREE.MeshBasicMaterial({ color: new THREE.Color('#fff2d6').multiplyScalar(2.2) })),
      glare: shared(new THREE.SpriteMaterial({ map: this.tex.glare, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false })),
      exit: shared(new THREE.MeshBasicMaterial({ map: T.exitTexture(), color: new THREE.Color(1.4, 1.4, 1.4) })),
      booth: shared(new THREE.MeshBasicMaterial({ color: '#2b2418', transparent: true, opacity: 0.9 })),
    };
  }

  // tile a material's colour, relief and roughness maps together
  tile(mat, x, y) {
    for (const k of ['map', 'normalMap', 'roughnessMap']) mat[k]?.repeat.set(x, y);
  }

  // ---------------------------------------------------------------- lights
  // Warm house lights (wall lamps, downlights under the balcony) and a cool white wash on the stage,
  // as in the photos. Few real lights; the lamps' glow is drawn with sprites and bloom.
  buildLights() {
    const s = this.scene;
    this.hemi = new THREE.HemisphereLight('#8a6a4a', '#1a120c', 0.6);
    s.add(this.hemi);
    // work lights for the seat map: fade up as the roof lifts off, so the back rows and balcony read as
    // clearly as the front (like house lights coming up between shows); off in the seat and hero views
    this.mapLight = new THREE.DirectionalLight('#fff0d8', 0);
    this.mapLight.position.set(-3, 16, 12);
    this.mapLight.target.position.set(0, 0, 4);
    this.mapFill = new THREE.DirectionalLight('#ffe2c0', 0);
    this.mapFill.position.set(4, 10, -6);
    this.mapFill.target.position.set(0, 0, 4);
    s.add(this.mapLight, this.mapLight.target, this.mapFill, this.mapFill.target);
    this.wash = [];
    for (const x of [-3.4, 3.4]) {
      const l = new THREE.SpotLight('#e4ecff', 95, 16, 0.55, 0.7, 1.2);
      l.position.set(x, 5.2, 1.2);
      l.target.position.set(x * 0.25, STAGE_H, -2.6);
      this.shadowed(l, 1024);
      s.add(l, l.target);
      this.wash.push(l);
    }
    const back = new THREE.SpotLight('#cfd9ff', 30, 9, 0.9, 0.8, 1.4); // top light inside the proscenium
    back.position.set(0, PROS_TOP + 0.6, -3.6);
    back.target.position.set(0, STAGE_H, -3.6);
    s.add(back, back.target);
    this.wash.push(back);
    // the house key: a broad warm light over the stalls, so the chairs throw soft shadows on the raked floor
    this.key = new THREE.SpotLight('#ffd6a0', 70, 14, 1.05, 0.85, 1.3);
    this.key.userData.base = 70;
    this.key.position.set(-1.2, 5.7, 3.4);
    this.key.target.position.set(0, 0, 3.0);
    this.shadowed(this.key, 2048);
    s.add(this.key, this.key.target);
    this.house = [];
    const lamp = (x, y, z, i = 34, d = 10) => {
      const l = new THREE.PointLight('#ffc480', i, d, 1.7);
      l.position.set(x, y, z);
      s.add(l);
      this.house.push(l);
    };
    // a metre off the wall: the sconces wash the clay in a broad pool instead of burning a hot spot into it
    lamp(-HALL_X + 1.0, 2.3, 0.6, 40); lamp(HALL_X - 1.0, 2.3, 0.6, 40);
    // the two lamps on the back wall under the balcony, either side of the exit
    for (const x of BACK_LAMPS) lamp(x, 2.4, BACK_Z - 1.0, 22, 6);
    lamp(0, 2.1, 4.6, 30, 8); // under the balcony
    lamp(0, 5.2, 5.6, 34, 9); // over the balcony
  }

  shadowed(light, size) {
    light.castShadow = this.quality === 2;
    light.shadow.mapSize.set(size, size);
    light.shadow.bias = -0.0004;
    light.shadow.normalBias = 0.03;
    light.shadow.radius = 4;
    light.shadow.camera.near = 0.5;
    light.shadow.camera.far = 18;
  }

  // ---------------------------------------------------------------- the building (never rebuilt)
  buildStatic() {
    const w = (this.room = new THREE.Group());
    this.scene.add(w);
    this.roof = new THREE.Group(); // ceiling, lighting bars: hidden in seat-map view
    this.backWall = new THREE.Group();
    w.add(this.roof, this.backWall);
    const M = this.mat;

    // stalls floor
    const floorZ = (BACK_Z + PROS_Z) / 2;
    const floor = new THREE.Mesh(floorUV(new THREE.PlaneGeometry(HALL_X * 2, BACK_Z - PROS_Z + 0.2).rotateX(-Math.PI / 2), [0, 0, floorZ]), M.floor);
    floor.position.set(0, 0, floorZ);
    floor.receiveShadow = true;
    w.add(floor);

    // side walls: clay, with a black stone pier where they meet the proscenium
    const len = BACK_Z - PROS_Z - CORNER_R;
    for (const side of [-1, 1]) {
      const wall = new THREE.Mesh(clayWall(len, CEIL, { seed: side + 3 }), M.clay);
      wall.rotation.y = -side * Math.PI / 2;
      wall.position.set(side * HALL_X, CEIL / 2, (BACK_Z + PROS_Z + CORNER_R) / 2);
      w.add(wall);
      // no hard corner by the stage: the clay sweeps round in a curve into the black proscenium wall
      const arc = (CORNER_R * Math.PI) / 2;
      const fg = clayWall(arc, CEIL, { seed: side + 7 });
      const fp = fg.attributes.position;
      const cx = side * (HALL_X - CORNER_R), cz = PROS_Z + CORNER_R;
      for (let i = 0; i < fp.count; i++) {
        const u = (fp.getX(i) + arc / 2) / arc;
        const phi = (side > 0 ? 1 - u : u) * (Math.PI / 2); // 0 on the side wall … π/2 on the proscenium (wound to face the room)
        const r = CORNER_R - fp.getZ(i); // lumps push into the room
        fp.setXYZ(i, cx + side * Math.cos(phi) * r, fp.getY(i) + CEIL / 2, cz - Math.sin(phi) * r);
      }
      fg.computeVertexNormals();
      w.add(new THREE.Mesh(fg, M.clay));
      // a rough clay pillar standing proud of the wall, part-way down the stalls
      const pg = new RoundedBoxGeometry(0.5, CEIL, 0.85, 3, 0.18);
      const pp = pg.attributes.position, pn = pg.attributes.normal, puv = pg.attributes.uv;
      const shade = new Float32Array(pp.count * 3);
      for (let i = 0; i < pp.count; i++) {
        const x = pp.getX(i), y = pp.getY(i), z = pp.getZ(i);
        const n = T.fbm(x * 3 + z * 3 + side * 5, y * 1.6, 3) - 0.5;
        pp.setXYZ(i, x + pn.getX(i) * n * 0.09, y, z + pn.getZ(i) * n * 0.09);
        puv.setXY(i, (Math.abs(pn.getX(i)) > Math.abs(pn.getZ(i)) ? z : x) / 2.6, (y + CEIL / 2) / 2.6);
        const k = 0.8 * (0.75 + 0.25 * Math.min(1, (y + CEIL / 2) * 0.6)); // darker at the foot, like the walls
        shade[i * 3] = k; shade[i * 3 + 1] = k * 0.98; shade[i * 3 + 2] = k * 0.95;
      }
      pg.setAttribute('color', new THREE.BufferAttribute(shade, 3));
      pg.computeVertexNormals();
      const pillar = new THREE.Mesh(pg, M.clay);
      pillar.position.set(side * (HALL_X - 0.1), CEIL / 2, 2.4);
      pillar.castShadow = pillar.receiveShadow = true;
      w.add(pillar);
      (this.pillars ??= []).push(pillar);
      // wall lamps: small brass boxes with a warm bulb and photographic glare
      this.lampAt(side * (HALL_X - 0.22), 2.3, 0.6, 0.9); // one wall lamp each side, near the stage
    }
    // back wall: clay with the exit door on the aisle
    const backG = new THREE.Mesh(clayWall(HALL_X * 2, CEIL, { seed: 9 }), M.clay);
    backG.rotation.y = Math.PI;
    backG.position.set(0, CEIL / 2, BACK_Z);
    this.backWall.add(backG);
    const door = new THREE.Mesh(new THREE.BoxGeometry(1.1, 2.05, 0.08), M.door);
    door.position.set(-1.4, 1.025 + 0.85, BACK_Z - 0.16);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(1.3, 2.2, 0.06), M.black);
    frame.position.set(-1.4, 1.1 + 0.85, BACK_Z - 0.13);
    const exit = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.16), M.exit);
    exit.position.set(-1.4, 2.3 + 0.85, BACK_Z - 0.22);
    exit.rotation.y = Math.PI;
    this.backWall.add(frame, door, exit);
    for (const x of BACK_LAMPS) this.lampAt(x, 2.4, BACK_Z - 0.2, 0.75, this.backWall);

    // proscenium wall: black stone with the opening
    const pros = new THREE.Shape();
    pros.moveTo(-HALL_X, 0); pros.lineTo(HALL_X, 0); pros.lineTo(HALL_X, CEIL); pros.lineTo(-HALL_X, CEIL); pros.closePath();
    const hole = new THREE.Path();
    hole.moveTo(-PROS_HALF, STAGE_H - 0.01); hole.lineTo(-PROS_HALF, PROS_TOP); hole.lineTo(PROS_HALF, PROS_TOP); hole.lineTo(PROS_HALF, STAGE_H - 0.01); hole.closePath();
    pros.holes.push(hole);
    const prosMesh = new THREE.Mesh(new THREE.ShapeGeometry(pros), M.stoneFlat);
    prosMesh.position.z = PROS_Z;
    w.add(prosMesh);
    // reveals: the stone returns into the opening
    for (const side of [-1, 1]) {
      const r = new THREE.Mesh(new THREE.BoxGeometry(0.6, PROS_TOP - STAGE_H, 0.5), M.stoneFlat);
      r.position.set(side * (PROS_HALF + 0.3), (PROS_TOP + STAGE_H) / 2, PROS_Z - 0.27); // front face 2 cm behind the wall: no z-fighting
      w.add(r);
    }
    const head = new THREE.Mesh(new THREE.BoxGeometry(PROS_HALF * 2 + 1.2, 0.4, 0.5), M.stoneFlat);
    head.position.set(0, PROS_TOP + 0.2, PROS_Z - 0.27);
    w.add(head);

    this.buildStage(w);
    this.buildCeiling();
    this.buildParticles();
  }

  lampAt(x, y, z, scale = 1, parent = this.room) { // scale: size of the glare
    const g = new THREE.Group();
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8), this.mat.glow);
    const glare = new THREE.Sprite(this.mat.glare);
    glare.scale.setScalar(0.9 * scale);
    g.add(bulb, glare);
    g.position.set(x, y, z);
    parent.add(g);
    (this.glares ??= []).push(glare);
    return g;
  }

  buildStage(w) {
    const M = this.mat;
    // one outline: the stage inside the proscenium (into the wings) and the curving apron in front of it
    const shape = new THREE.Shape();
    shape.moveTo(-WING, -STAGE_BACK);
    shape.lineTo(WING, -STAGE_BACK);
    shape.lineTo(WING, -PROS_Z);
    shape.lineTo(STAGE_HALF, -PROS_Z);
    const lip = [];
    for (let i = 0; i <= 96; i++) {
      const x = STAGE_HALF - (i / 96) * STAGE_HALF * 2;
      const z = stageLipZ(x);
      shape.lineTo(x, -z);
      lip.push(new THREE.Vector3(x, STAGE_H, z));
    }
    shape.lineTo(-WING, -PROS_Z);
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, { depth: STAGE_H, bevelEnabled: false, curveSegments: 4 });
    geo.rotateX(-Math.PI / 2);
    const stage = new THREE.Mesh(geo, [M.stageTop, M.apron]);
    stage.receiveShadow = true;
    w.add(stage);
    this.stageLip = lip;

    // three wooden steps up to the apron at the side: each tread runs back under the stage's curved edge,
    // so the flight butts into the stage wherever the lip swells or dips
    const sx0 = -6.15, sx1 = -5.25;
    let lipMin = Infinity, lipMax = -Infinity;
    for (let x = sx0; x <= sx1 + 1e-6; x += 0.05) { const z = stageLipZ(x); lipMin = Math.min(lipMin, z); lipMax = Math.max(lipMax, z); }
    for (let i = 0; i < 3; i++) {
      const h = STAGE_H * ((3 - i) / 4); // the tallest against the stage
      const zFront = lipMax + 0.3 * (i + 1), zBack = lipMin - 0.3;
      const st = new THREE.Mesh(new THREE.BoxGeometry(sx1 - sx0, h, zFront - zBack), [M.apron, M.apron, M.stageTop, M.apron, M.apron, M.apron]);
      st.position.set((sx0 + sx1) / 2, h / 2, (zFront + zBack) / 2);
      st.receiveShadow = true;
      w.add(st);
    }

    // white cyclorama, black legs and borders, a black back wall around it
    const cyc = new THREE.Mesh(new THREE.PlaneGeometry(PROS_HALF * 2 + 0.8, PROS_TOP - STAGE_H + 0.4), M.cyc);
    cyc.position.set(0, STAGE_H + (PROS_TOP - STAGE_H + 0.4) / 2, STAGE_BACK + 0.15);
    this.cyc = cyc;
    const backBlack = new THREE.Mesh(new THREE.PlaneGeometry(WING * 2, CEIL), M.black);
    backBlack.position.set(0, CEIL / 2, STAGE_BACK);
    w.add(cyc, backBlack);
    for (const side of [-1, 1]) {
      for (const [z, off] of [[-3.15, 0.25], [-4.35, 0.45]]) w.add(this.drape(1.3, PROS_TOP - STAGE_H + 0.2, M.legs, { x: side * (PROS_HALF - 0.35 - off), y: STAGE_H, z, folds: 7, amp: 0.05 }));
      // the wings beyond: dark
      const wingWall = new THREE.Mesh(new THREE.PlaneGeometry(PROS_Z - STAGE_BACK, CEIL).rotateY(side * Math.PI / 2), M.black);
      wingWall.position.set(-side * WING, CEIL / 2, (STAGE_BACK + PROS_Z) / 2);
      w.add(wingWall);
    }
    for (const z of [-3.0, -4.2]) {
      const border = this.drape(PROS_HALF * 2 + 1, 0.7, M.legs, { x: -(PROS_HALF + 0.5), y: PROS_TOP - 0.55, z, folds: 30, amp: 0.025, centred: false });
      w.add(border);
    }

    // house curtain: two crimson velvet halves (animated open/closed), under the magenta pelmet with a gold fringe
    this.curtains = [-1, 1].map((side) => {
      const g = new THREE.PlaneGeometry(1, PROS_TOP - STAGE_H + 0.1, 64, 10);
      const m = new THREE.Mesh(g, M.velvet);
      m.userData.side = side;
      m.userData.base = g.attributes.position.array.slice();
      w.add(m);
      return m;
    });
    this.shapeCurtains(0);
    const pel = this.drape(PROS_HALF * 2 + 0.6, 0.75, M.pelmet, { x: -(PROS_HALF + 0.3), y: PROS_TOP - 0.6, z: PROS_Z - 0.06, folds: 26, amp: 0.035, swag: 0.08, centred: false });
    w.add(pel);
    const fringe = new THREE.Mesh(new THREE.PlaneGeometry(PROS_HALF * 2 + 0.6, 0.12), new THREE.MeshLambertMaterial({ map: fringeTexture(), transparent: true, alphaTest: 0.35, side: THREE.DoubleSide }));
    fringe.position.set(0, PROS_TOP - 0.66, PROS_Z - 0.1);
    w.add(fringe);

    // six lanterns on the bar over the stage, each throwing a beam through the haze and a pool on the boards
    this.stageBeams = [];
    const poolMat = new THREE.MeshBasicMaterial({ map: this.tex.pool, color: '#ffc988', transparent: true, opacity: 0.32, depthWrite: false, blending: THREE.AdditiveBlending });
    for (let i = 0; i < 6; i++) {
      const x = -3.3 + i * 1.32;
      const from = new THREE.Vector3(x, PROS_TOP + 0.4, -3.3);
      const to = new THREE.Vector3(x * 0.85, STAGE_H, -2.75 - (i % 2) * 0.6);
      const len = from.distanceTo(to);
      const cone = new THREE.ConeGeometry(Math.tan(0.13) * len, len, 28, 1, true).translate(0, -len / 2, 0);
      const beam = new THREE.Mesh(cone, beamMaterial('#ffcf96', 0.09, true));
      beam.position.copy(from);
      beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), to.clone().sub(from).normalize());
      beam.renderOrder = 5;
      const pool = new THREE.Mesh(new THREE.CircleGeometry(0.62, 32).rotateX(-Math.PI / 2), poolMat);
      pool.position.copy(to).setY(STAGE_H + 0.014);
      w.add(beam, pool);
      this.stageBeams.push(beam, pool);
    }
    // a soft pool of cool light on the apron from the front-of-house wash
    const wash = new THREE.Mesh(new THREE.PlaneGeometry(9, 4).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: this.tex.pool, color: '#9fb6ff', transparent: true, opacity: 0.16, depthWrite: false, blending: THREE.AdditiveBlending }));
    wash.position.set(0, STAGE_H + 0.012, -2.4);
    this.washPool = wash;
    w.add(wash);
  }

  // A hanging drape with vertical folds; x is its left edge unless centred
  drape(width, height, mat, { x = 0, y = 0, z = 0, folds = 8, amp = 0.05, swag = 0, centred = true } = {}) {
    const g = new THREE.PlaneGeometry(width, height, Math.max(8, folds * 6), 6);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const px = p.getX(i), py = p.getY(i);
      p.setZ(i, Math.sin(((px + width / 2) / width) * folds * Math.PI * 2) * amp);
      if (swag && py < 0) p.setY(i, py - Math.abs(Math.sin(((px + width / 2) / width) * Math.PI * (folds / 4))) * swag * (-py / (height / 2)));
    }
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat);
    m.position.set(centred ? x : x + width / 2, y + height / 2, z);
    return m;
  }

  // House curtain halves: open = 0 (closed, meeting in the middle) … 1 (gathered at the sides, swagged up)
  shapeCurtains(open) {
    const H = PROS_TOP - STAGE_H + 0.1;
    for (const m of this.curtains) {
      const side = m.userData.side, base = m.userData.base;
      const p = m.geometry.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const u = base[i * 3] + 0.5; // 0 at the inner edge … 1 at the outer edge
        const v = (base[i * 3 + 1] + H / 2) / H; // 0 bottom … 1 top
        const outer = PROS_HALF + 0.35;
        // open: gathered to 1.1 m, the lower part tied back further (a swag)
        const tie = open * (1 - v) * (1 - v) * 0.55;
        const inner = smooth(0, PROS_HALF - 1.1, open) + tie;
        const x = inner + (outer - inner) * u;
        const folds = 9 + open * 5;
        const amp = 0.035 + open * 0.09;
        p.setXYZ(i, side * x, STAGE_H + v * H - 0.05, PROS_Z - 0.18 + Math.sin(u * folds * Math.PI * 2) * amp + (1 - v) * open * 0.08);
      }
      p.needsUpdate = true;
      m.geometry.computeVertexNormals();
      m.geometry.computeBoundingSphere();
    }
  }

  buildCeiling() {
    const M = this.mat, r = this.roof;
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(HALL_X * 2, BACK_Z - PROS_Z).rotateX(Math.PI / 2), M.concrete);
    this.tile(ceil.material, HALL_X / 2, (BACK_Z - PROS_Z) / 4);
    ceil.position.set(0, CEIL, (BACK_Z + PROS_Z) / 2);
    r.add(ceil);
    const stageRoof = new THREE.Mesh(new THREE.PlaneGeometry(WING * 2, PROS_Z - STAGE_BACK).rotateX(Math.PI / 2), M.black);
    stageRoof.position.set(0, CEIL, (PROS_Z + STAGE_BACK) / 2);
    r.add(stageRoof);
    // two downlights in the ceiling over the balcony
    for (const x of [-1.7, 1.3]) this.lampAt(x, CEIL - 0.1, BACK_Z - 2.3, 0.6, r);
    for (const z of [-0.6, 2.6, 5.4]) {
      const beam = new THREE.Mesh(new THREE.BoxGeometry(HALL_X * 2, 0.45, 0.35), M.fascia);
      beam.position.set(0, CEIL - 0.22, z);
      r.add(beam);
    }
    // front-of-house lighting bars with lanterns, and two more bars over the stage
    const fixture = mergeGeometries([
      new THREE.CylinderGeometry(0.085, 0.11, 0.36, 10).rotateX(Math.PI / 2),
      new THREE.BoxGeometry(0.03, 0.22, 0.03).translate(-0.12, 0.08, 0),
      new THREE.BoxGeometry(0.03, 0.22, 0.03).translate(0.12, 0.08, 0),
      new THREE.BoxGeometry(0.27, 0.03, 0.03).translate(0, 0.19, 0),
    ].map((g) => g.toNonIndexed()));
    const bars = [[5.25, -1.5, 9], [5.25, 0.9, 8], [PROS_TOP + 0.45, -3.3, 7], [PROS_TOP + 0.45, -4.5, 6]];
    const total = bars.reduce((n, b) => n + b[2], 0);
    const lanterns = new THREE.InstancedMesh(fixture, M.metal, total);
    const lenses = new THREE.InstancedMesh(new THREE.CircleGeometry(0.07, 14), M.lens, total);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), from = new THREE.Vector3(), aim = new THREE.Vector3();
    let k = 0;
    this.beams = [];
    for (const [y, z, n] of bars) {
      const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, HALL_X * 1.7, 6).rotateZ(Math.PI / 2), M.rail);
      pipe.position.set(0, y + 0.22, z);
      r.add(pipe);
      for (let i = 0; i < n; i++) {
        const x = -HALL_X * 0.75 + ((i + 0.5) / n) * HALL_X * 1.5;
        from.set(x, y, z);
        aim.set(x * 0.35, STAGE_H + 0.6, z < -2 ? z : -3.0 + (i % 3) * 0.5);
        const look = new THREE.Matrix4().lookAt(from, aim, UP);
        q.setFromRotationMatrix(look);
        m4.compose(from, q, one);
        lanterns.setMatrixAt(k, m4);
        const lensPos = new THREE.Vector3(0, 0, -0.185).applyQuaternion(q).add(from);
        const lq = q.clone().multiply(new THREE.Quaternion().setFromAxisAngle(UP, Math.PI));
        m4.compose(lensPos, lq, one);
        lenses.setMatrixAt(k, m4);
        // haze beams from a few of the front-of-house lanterns
        if (z > -2 && (i === 2 || i === n - 3)) {
          const len = from.distanceTo(aim);
          const bg = new THREE.ConeGeometry(Math.tan(0.2) * len, len, 32, 1, true);
          bg.translate(0, -len / 2, 0);
          const beam = new THREE.Mesh(bg, beamMaterial('#dfe8ff', 0.06, true));
          beam.position.copy(from);
          beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), aim.clone().sub(from).normalize());
          beam.renderOrder = 5;
          r.add(beam);
          this.beams.push(beam);
        }
        k++;
      }
    }
    r.add(lanterns, lenses);
    this.lenses = lenses;
  }

  buildParticles() {
    const n = 360;
    const pos = new Float32Array(n * 3);
    this.particleSpeed = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 11;
      pos[i * 3 + 1] = Math.random() * 5 + 0.4;
      pos[i * 3 + 2] = -5 + Math.random() * 8;
      this.particleSpeed[i] = 0.02 + Math.random() * 0.06;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.particles = new THREE.Points(geo, new THREE.PointsMaterial({
      size: 0.03, map: this.tex.pool, color: '#ffe2b8', transparent: true, opacity: 0.45, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    this.scene.add(this.particles);
  }

  // ---------------------------------------------------------------- theme = house lights
  // Dark theme: the show is on (house dim, stage bright). Light theme: house lights up, like a matinee get-in.
  setTheme(theme) {
    this.theme = theme === 'light' ? 'light' : 'dark';
    const up = this.theme === 'light';
    this.hemiBase = up ? 1.8 : 1.0;
    this.hemi.intensity = this.hemiBase + ease(this.explode?.v || 0) * 0.8;
    this.hemi.color.set(up ? '#b8946c' : '#8a6a4a');
    for (const l of this.house) l.intensity = (l.userData.base ??= l.intensity) * (up ? 1.7 : 1);
    for (const l of this.wash) l.intensity = (l.userData.base ??= l.intensity) * (up ? 0.75 : 1);
    this.renderer.toneMappingExposure = up ? 1.15 : 1.0;
    this.fog.density = up ? 0.012 : 0.018;
    this.dirty = true;
  }

  // ---------------------------------------------------------------- per-layout parts (seats, balcony)
  setLayout(layout) {
    this.dirty = true;
    if (this.layout === layout) return;
    if (this.world) {
      this.scene.remove(this.world);
      disposeTree(this.world);
    }
    this.layout = layout;
    this.selected.clear();
    this.unavailable.clear();
    this.blockedSet.clear();
    this.hoverIndex = -1;
    this.current = null;
    this.savedTop = null;
    this.balconyLabel = null;
    this.world = new THREE.Group();
    this.scene.add(this.world);
    this.buildTiers();
    this.buildBalcony();
    this.buildSeats();
    this.buildLabels();
    this.resize();
  }

  // Raked stalls: each floor row on a concrete step reaching halfway to its neighbours
  buildTiers() {
    const rows = this.layout.rows.filter((r) => !this.isBalconyRow(r.row));
    const mats = [this.mat.riser, this.mat.riser, this.mat.floor, this.mat.floor, this.mat.riser, this.mat.riser];
    rows.forEach((r, k) => {
      if (r.y < 0.01) return;
      const z0 = k === 0 ? r.z - ROW_GAP / 2 : (rows[k - 1].z + r.z) / 2;
      const z1 = k === rows.length - 1 ? BACK_Z : (r.z + rows[k + 1].z) / 2;
      const tier = new THREE.Mesh(floorUV(new THREE.BoxGeometry(HALL_X * 2 - 0.02, r.y, z1 - z0), [0, r.y / 2, (z0 + z1) / 2]), mats);
      tier.position.set(0, r.y / 2, (z0 + z1) / 2);
      tier.receiveShadow = true;
      this.world.add(tier);
    });
  }

  isBalconyRow(row) {
    return this.layout.seats.some((s) => s.row === row && !s.section && s.realZ != null);
  }

  // Real position of a seat in the room, and where the seat map draws it (the balcony slid back)
  seatReal(s) { return new THREE.Vector3(s.x, s.realY ?? s.y, s.realZ ?? s.z); }
  seatPlan(s) { return new THREE.Vector3(s.x, s.y + (s.realZ != null ? BAL_DROP : 0), s.z); }

  buildBalcony() {
    const seats = this.layout.seats.filter((s) => s.realZ != null);
    this.balcony = null;
    if (!seats.length) return;
    const g = (this.balcony = new THREE.Group());
    this.world.add(g);
    const M = this.mat;
    // its rows, front to back, at their real heights
    const rows = [...new Set(seats.map((s) => s.row))].map((row) => {
      const rs = seats.filter((s) => s.row === row);
      return { row, y: rs[0].realY, z: rs[0].realZ, planZ: rs[0].z };
    }).sort((a, b) => a.z - b.z);
    // how far the seat map slides the balcony back (to the box plan's drawing)
    this.balconyShift = rows.reduce((n, r) => n + (r.planZ - r.z), 0) / rows.length;
    const front = rows[0].z - 0.62;
    this.balconyFront = front;
    const mats = [M.fascia, M.fascia, M.floor, M.fascia, M.fascia, M.fascia];
    rows.forEach((r, k) => {
      const z0 = k === 0 ? front : (rows[k - 1].z + r.z) / 2;
      const z1 = k === rows.length - 1 ? BACK_Z : (r.z + rows[k + 1].z) / 2;
      const t = new THREE.Mesh(floorUV(new THREE.BoxGeometry(HALL_X * 2 - 0.02, 0.34, z1 - z0), [0, r.y - 0.17, (z0 + z1) / 2]), mats);
      t.position.set(0, r.y - 0.17, (z0 + z1) / 2);
      t.receiveShadow = true;
      g.add(t);
    });
    // black fascia with downlights under it, and an open metal railing on top
    const y0 = rows[0].y;
    const fascia = new THREE.Mesh(new THREE.BoxGeometry(HALL_X * 2 - 0.02, 0.75, 0.16), M.fascia);
    fascia.position.set(0, y0 - 0.2, front);
    g.add(fascia);
    for (const x of [-4.2, -1.4, 1.4, 4.2]) this.lampAt(x, y0 - 0.6, front + 0.25, 0.32, g);
    const railY = y0 + 0.9;
    const half = HALL_X - 0.05;
    const hand = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, half * 2, 8).rotateZ(Math.PI / 2), M.rail);
    hand.position.set(0, railY, front + 0.04);
    const mid = hand.clone();
    mid.position.y = y0 + 0.5;
    const posts = [];
    for (let x = -half; x <= half + 1e-6; x += 1.2) posts.push(x);
    const post = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.016, 0.016, 0.9, 6), M.rail, posts.length);
    posts.forEach((x, i) => post.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x, y0 + 0.45, front + 0.04)));
    this.balconyRail = new THREE.Group();
    this.balconyRail.add(hand, mid, post);
    g.add(this.balconyRail);
    // timber panelling behind the balcony, and the lighting/sound booth window in the corner
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(HALL_X * 2, CEIL - y0 - 0.2), M.timber);
    this.tile(panel.material, HALL_X * 2 / 2.5, 1);
    panel.rotation.y = Math.PI;
    panel.position.set(0, y0 + (CEIL - y0 - 0.2) / 2 - 0.15, BACK_Z - 0.04);
    g.add(panel);
    const booth = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.8), M.booth);
    booth.rotation.y = -Math.PI / 2;
    booth.position.set(HALL_X - 0.03, y0 + 1.6, BACK_Z - 1.6);
    const boothFrame = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.9, 1.7), M.wood);
    boothFrame.position.set(HALL_X - 0.02, y0 + 1.6, BACK_Z - 1.6);
    g.add(boothFrame, booth);
    const lamp = this.lampAt(-HALL_X + 0.1, y0 + 1.5, BACK_Z - 1.0, 0.7, g);
    // fixed to the side walls, which the seat map doesn't show: hidden there so they don't float in mid-air
    this.wallBits = [booth, boothFrame, lamp];
  }

  buildSeats() {
    const seats = this.layout.seats;
    const parts = chairParts();
    const n = seats.length;
    const lam = (o) => new THREE.MeshLambertMaterial(o);
    // upholstery: velvet (a soft sheen at grazing angles), so every chair reads as fabric, not plastic
    // cotton slipcovers: a fine weave with soft creases (normal map), a faint sheen where the light grazes
    const cloth = T.clothPBR();
    const fabric = () => (this.quality === 2
      ? new THREE.MeshPhysicalMaterial({ color: '#ffffff', map: cloth.map, normalMap: cloth.normalMap, normalScale: new THREE.Vector2(0.6, 0.6), roughness: 0.9, sheen: 0.7, sheenRoughness: 0.7, sheenColor: new THREE.Color('#3b3430') })
      : lam({ color: '#ffffff', map: cloth.map, normalMap: cloth.normalMap }));
    this.shell = new THREE.InstancedMesh(parts.shell, fabric(), n);
    this.cushion = new THREE.InstancedMesh(parts.cushion, fabric(), n);
    for (const m of [this.shell, this.cushion]) m.castShadow = true;
    this.frame = new THREE.InstancedMesh(parts.frame, this.mat.metal, n);
    // (the thin frame casts no shadow: its outline is lost in the soft shadow maps anyway)
    // varnished dark wood, worn smooth by elbows
    this.arms = new THREE.InstancedMesh(parts.arms, new THREE.MeshStandardMaterial({ color: '#4a2416', roughness: 0.42, metalness: 0 }), n);
    this.shadows = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.8, 0.8).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: this.tex.shadow, transparent: true, depthWrite: false }), n);
    this.shadows.renderOrder = 1;
    for (const m of [this.frame, this.arms, this.shadows]) m.raycast = () => {};
    this.seatIndex = new Map(seats.map((s, i) => [s.id, i]));
    this.yaw = seats.map((s) => seatYaw(s));
    // each chair keeps its own (seeded) back and cushion colours
    const R = T.rng(1234);
    const pick = () => {
      let r = R() * FABRIC_W.reduce((a, b) => a + b, 0);
      for (let i = 0; i < FABRIC.length; i++) if ((r -= FABRIC_W[i]) <= 0) return new THREE.Color(FABRIC[i]);
      return new THREE.Color(FABRIC[0]);
    };
    this.fabric = seats.map(() => {
      const back = pick();
      return [back, R() < 0.55 ? back.clone().offsetHSL(0, 0, (R() - 0.5) * 0.06) : pick()];
    });
    this.seatLook = new Array(n).fill(null);
    this.tierCols = null;
    this.tierMix = null;
    this.world.add(this.shadows, this.frame, this.arms, this.shell, this.cushion);
    this.placeSeats();

    // spotlight beams over the picked seats (seat-map view)
    const spotH = 4.2;
    const spotGeo = new THREE.CylinderGeometry(0.06, 0.45, spotH, 24, 1, true).translate(0, spotH / 2, 0);
    const spotMat = beamMaterial('#ffd27a', 0.4);
    spotMat.uniforms.opacity.value = 0.45;
    this.spots = Array.from({ length: 10 }, () => {
      const m = new THREE.Mesh(spotGeo, spotMat);
      m.visible = false;
      m.renderOrder = 6;
      m.layers.set(L_LABELS);
      // the beam shader fades towards uv.y = 1 (top), which is what we want for a beam from above
      this.world.add(m);
      return m;
    });
    this.hoverRing = new THREE.Mesh(new THREE.RingGeometry(0.34, 0.4, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffe1a0', transparent: true, opacity: 0.9, depthWrite: false }));
    this.hoverRing.visible = false;
    this.hoverRing.layers.set(L_LABELS);
    this.world.add(this.hoverRing);
    this.refreshColors();
  }

  // Matrices for every chair at the current explode amount (the balcony slides between real and plan places)
  placeSeats() {
    const seats = this.layout.seats;
    const e = ease(this.explode.v);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3();
    seats.forEach((s, i) => {
      p.copy(this.seatReal(s));
      if (s.realZ != null) p.lerp(this.seatPlan(s), e);
      q.setFromAxisAngle(UP, this.yaw[i]);
      m.compose(p, q, one);
      for (const mesh of [this.shell, this.cushion, this.frame, this.arms]) mesh.setMatrixAt(i, m);
      m.compose(p.clone().setY(p.y + 0.004), q, one);
      this.shadows.setMatrixAt(i, m);
    });
    for (const mesh of [this.shell, this.cushion, this.frame, this.arms, this.shadows]) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
    if (this.balcony) {
      this.balcony.position.set(0, e * BAL_DROP, e * this.balconyShift);
      this.balconyRail.visible = e < 0.4;
    }
    if (this.balconyLabel) this.balconyLabel.position.z = this.balconyLabel.userData.z + e * this.balconyShift;
    // the seat map fades the chairs from their fabric to their view-tier colours
    if (Math.abs(e - (this.tierMix ?? -1)) > 0.02 || ((e === 0 || e === 1) && e !== this.tierMix)) {
      this.tierMix = e;
      this.refreshColors();
    }
    // even work light for the map; the warm key over the stalls fades out so it doesn't burn a hot spot into the colours
    this.mapLight.intensity = e * 1.8;
    this.mapFill.intensity = e * 0.9;
    this.hemi.intensity = (this.hemiBase ?? 1) + e * 0.5;
    this.key.intensity = (this.key.userData.base ??= this.key.intensity) * (1 - 0.85 * e);
    for (const l of this.house) l.intensity = (l.userData.base ??= l.intensity) * (1 - 0.7 * e);
    this.roof.visible = e < 0.98;
    for (const o of this.wallBits || []) o.visible = e < 0.5;
    this.backWall.visible = e < 0.5;
    this.refreshSpots();
  }

  buildLabels() {
    const rows = this.layout.rows;
    const mat = (text) => new THREE.SpriteMaterial({ map: T.labelTexture(text), depthWrite: false, transparent: true });
    this.labels = [];
    for (const r of rows) {
      const balc = this.isBalconyRow(r.row);
      const m = mat(r.row);
      // a row split by an aisle gets its letter in the aisle, clear of the angled end seats; a full row gets one at each end
      const rs = this.layout.seats.filter((s) => s.row === r.row && !s.section).sort((a, b) => a.gx - b.gx);
      const gap = rs.findIndex((s, i) => i > 0 && s.gx - rs[i - 1].gx > 1.5);
      const xs = gap > 0 ? [(rs[gap].x + rs[gap - 1].x) / 2] : [r.minX - 0.8, r.maxX + 0.8];
      for (const x of xs) {
        const sp = new THREE.Sprite(m);
        sp.scale.setScalar(0.5);
        const seat = rs[0];
        const p = balc ? this.seatPlan(seat) : this.seatReal(seat);
        sp.position.set(x, p.y + 0.65, p.z);
        sp.layers.set(L_LABELS);
        this.world.add(sp);
      }
    }
    if (this.balcony) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: T.labelTexture('BALCONY', { w: 512, h: 96, size: 46, ring: false, spacing: '14px', color: '#cfc4ff' }), depthWrite: false, transparent: true }));
      sp.scale.set(2.6, 0.5, 1);
      sp.userData.z = this.balconyFront + 0.15;
      sp.position.set(0, this.layout.seats.find((s) => s.realZ != null).y + BAL_DROP + 0.55, sp.userData.z);
      sp.layers.set(L_LABELS);
      this.balconyLabel = sp;
      this.world.add(sp);
    }
    const stage = new THREE.Mesh(new THREE.PlaneGeometry(4, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: T.labelTexture('STAGE', { w: 512, h: 128, size: 64, ring: false, spacing: '28px' }), transparent: true, depthWrite: false }));
    stage.position.set(0, STAGE_H + 0.02, -3.0);
    stage.layers.set(L_LABELS);
    this.world.add(stage);
  }

  // ---------------------------------------------------------------- state
  setAvailability(unavailable, blocked = []) {
    this.unavailable = new Set(unavailable);
    this.blockedSet = new Set(blocked);
    this.refreshColors();
  }
  setSelected(ids) {
    this.selected = new Set(ids);
    this.refreshColors();
  }
  isAvailable(id) {
    return !this.unavailable.has(id) && !this.blockedSet.has(id);
  }
  seatState(s, i) {
    if (this.selected.has(s.id)) return 'selected';
    if (this.blockedSet.has(s.id) || this.unavailable.has(s.id)) return 'taken';
    if (i === this.hoverIndex) return 'hover';
    return 'free';
  }

  refreshColors() {
    if (!this.shell) return;
    this.dirty = true;
    const seats = this.layout.seats;
    const grey = new THREE.Color('#3a3634');
    const yours = new THREE.Color('#fff1d6').multiplyScalar(1.6);
    const yours2 = new THREE.Color('#ffe2b5').multiplyScalar(1.35);
    const white = new THREE.Color('#ffffff');
    const a = new THREE.Color(), b = new THREE.Color(), tier = new THREE.Color();
    // on the seat map every chair wears its view tier's colour (Best, Excellent, Good, Side view); in the room, its fabric
    this.tierCols ??= seats.map((s) => new THREE.Color(VIEW_COLOR[VIEW_KEY[seatView(s).view]] || VIEW_COLOR.good));
    const mix = this.tierMix ?? 0;
    seats.forEach((s, i) => {
      const state = this.seatState(s, i);
      const key = state + mix.toFixed(2);
      if (this.seatLook[i] === key) return;
      this.seatLook[i] = key;
      const [back, seat] = this.fabric[i];
      tier.copy(this.tierCols[i]);
      a.copy(back).lerp(tier, mix);
      b.copy(seat).lerp(tier.multiplyScalar(0.82), mix);
      if (state === 'selected') { a.copy(yours); b.copy(yours2); }
      else if (state === 'taken') { a.lerp(grey, 0.85).multiplyScalar(0.5); b.lerp(grey, 0.85).multiplyScalar(0.5); }
      else if (state === 'hover') { a.lerp(white, 0.35).multiplyScalar(1.4); b.lerp(white, 0.35).multiplyScalar(1.4); }
      this.shell.setColorAt(i, a);
      this.cushion.setColorAt(i, b);
    });
    this.shell.instanceColor.needsUpdate = true;
    this.cushion.instanceColor.needsUpdate = true;
    this.refreshSpots();
  }

  refreshSpots() {
    if (!this.spots) return;
    const e = ease(this.explode.v);
    const seats = this.layout.seats;
    const picked = [...this.selected];
    this.spots.forEach((m, i) => {
      const s = picked[i] && seats[this.seatIndex.get(picked[i])];
      m.visible = !!s;
      if (!s) return;
      const p = this.seatReal(s);
      if (s.realZ != null) p.lerp(this.seatPlan(s), e);
      m.position.copy(p).setY(p.y + 0.02);
    });
    const h = this.hoverIndex >= 0 ? seats[this.hoverIndex] : null;
    this.hoverRing.visible = !!h && this.mode === 'top';
    if (h) {
      const p = this.seatReal(h);
      if (h.realZ != null) p.lerp(this.seatPlan(h), e);
      this.hoverRing.position.copy(p).setY(p.y + 0.03);
    }
  }

  seatInfo(id) {
    const s = this.layout.seats[this.seatIndex.get(id)];
    return s ? { ...s, ...seatView(s) } : null;
  }

  // ---------------------------------------------------------------- camera poses
  topPose() {
    const aspect = this.camera.aspect || 1;
    const fov = 38;
    const tilt = 0.42;
    const { maxAbsX, maxZ } = this.layout.bounds;
    const front = STAGE_LIP - 2.6;
    const back = maxZ + 1;
    const halfDepth = ((back - front) / 2) * Math.cos(tilt);
    const halfWidth = (maxAbsX + 1.4) * (aspect < 0.6 ? 0.82 : 1);
    const tanV = Math.tan(THREE.MathUtils.degToRad(fov / 2));
    const d = Math.max(halfDepth / tanV, halfWidth / (tanV * aspect)) * (aspect < 1 ? 1.08 : 1.3);
    const target = new THREE.Vector3(0, 0.8, (back + front) / 2 + (aspect < 1 ? 1.2 : 0.9));
    const pos = target.clone().add(new THREE.Vector3(0, Math.cos(tilt) * d, Math.sin(tilt) * d));
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(pos, target, UP));
    return { pos, q, fov, target, d };
  }

  seatPose(id) {
    const s = this.layout.seats[this.seatIndex.get(id)];
    const p = this.seatReal(s);
    const portrait = this.camera.aspect < 1;
    const pos = new THREE.Vector3(p.x, p.y + EYE, p.z + 0.08);
    const look = new THREE.Vector3(0, STAGE_H + (portrait ? 0.8 : 1.05), STAGE_FOCUS_Z + 0.2);
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(pos, look, UP));
    return { pos, q, fov: portrait ? 74 : 56 };
  }

  // Named views for the information pages
  poseNamed(name) {
    const portrait = this.camera.aspect < 1;
    const P = {
      // standing on the stage, looking out at the house (the hire page)
      stage: [[-1.6, STAGE_H + 1.6, -2.85], [0.6, 1.8, 6], portrait ? 80 : 60],
      // from the balcony's back corner
      balcony: [[4.8, 5.0, 6.8], [-0.5, 1.4, -2.6], portrait ? 72 : 50],
      // low in the side aisle, the curve of the stage
      apron: [[-6.2, 1.25, 0.9], [1.5, 0.8, -2.2], portrait ? 74 : 54],
    }[name] || null;
    if (!P) return null;
    const pos = new THREE.Vector3(...P[0]);
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(pos, new THREE.Vector3(...P[1]), UP));
    return { pos, q, fov: P[2] };
  }

  // The home page's walk through the hall: named viewpoints, blended by scroll (setStory) and eased in tick.
  storyPose(name) {
    const portrait = this.camera.aspect < 1;
    const V = (x, y, z) => new THREE.Vector3(x, y, z);
    if (name === 'seat') {
      const s = this.layout.seats[this.seatIndex.get('K9')] || this.layout.seats[0];
      const p = this.seatReal(s);
      return { pos: V(p.x, p.y + EYE, p.z + 0.08), look: V(0, STAGE_H + 1.0, STAGE_FOCUS_Z), fov: portrait ? 74 : 50 };
    }
    return ({
      hero: { pos: V(1.2, 5.1, BACK_Z - 0.7), look: V(0, 1.55, -3.2), fov: portrait ? 70 : 50 },
      // the front corner by the stage, looking back across the raked stalls and up to the balcony
      aisle: { pos: V(5.7, 1.85, -0.9), look: V(-2.2, 1.6, 5.4), fov: portrait ? 76 : 56 },
      stage: { pos: V(-1.6, STAGE_H + 1.6, -2.85), look: V(0.6, 1.8, 6), fov: portrait ? 80 : 58 },
    })[name] || null;
  }

  // a, b: viewpoint names; t: 0..1 between them
  setStory(a, b, t) {
    this.story = { a, b, t: clamp(t, 0, 1) };
    const onStage = (a === 'stage' ? 1 - t : 0) + (b === 'stage' ? t : 0) > 0.45;
    if (onStage !== this.storyOnStage) { this.storyOnStage = onStage; this.setHaze(!onStage); }
  }

  introPose(t) {
    const P = this.parallax;
    P.x += (P.tx - P.x) * 0.04;
    P.y += (P.ty - P.y) * 0.04;
    const st = this.story || { a: 'hero', b: 'hero', t: 0 };
    const A = this.storyPose(st.a), B = this.storyPose(st.b);
    if (!A || !B) return;
    const k = ease(st.t);
    const pos = A.pos.clone().lerp(B.pos, k);
    const look = A.look.clone().lerp(B.look, k);
    const fov = A.fov + (B.fov - A.fov) * k;
    // a slow breathing drift, and a little response to the pointer
    pos.x += Math.sin(t * 0.09) * 0.25 + P.x * 0.3;
    pos.y += Math.sin(t * 0.13) * 0.06 - P.y * 0.12;
    look.x += P.x * 0.5;
    look.y -= P.y * 0.25;
    // eased follow, so a quick flick of the wheel becomes a smooth dolly move
    this.camPos ??= pos.clone();
    this.camLook ??= look.clone();
    // frame-rate independent easing (the same glide at 30 or 144 fps)
    const k2 = 1 - Math.exp(-(this.frameDt || 0.016) * 3.6);
    this.camPos.lerp(pos, k2);
    this.camLook.lerp(look, k2);
    this.camera.position.copy(this.camPos);
    this.camera.fov += (fov - this.camera.fov) * k2;
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(this.camLook);
  }

  // ---------------------------------------------------------------- transitions
  fly(to, { duration = 1.6, lift = 0, done } = {}) {
    const from = { pos: this.camera.position.clone(), q: this.camera.quaternion.clone(), fov: this.camera.fov };
    const mid = from.pos.clone().lerp(to.pos, 0.5);
    mid.y += lift;
    this.anim = { from, to, mid, t0: performance.now(), dur: duration * 1000, done };
  }

  setActive(on) {
    if (this.active === on) return;
    this.active = on;
    this.clock.getDelta();
    this.renderer.setAnimationLoop(on ? () => this.tick() : null);
  }

  openCurtain(open = true) {
    this.curtain.to = open ? 1 : 0;
  }

  // the haze beams and the ghost light: hidden when the camera stands on the stage (the bulb would be right
  // beside the lens and flood the view with glare)
  setHaze(on) {
    for (const b of [...this.beams, ...(this.stageBeams || [])]) b.visible = on;
    if (this.ghost) this.ghost.visible = on;
    this.dirty = true;
  }

  enterIntro() {
    this.setHaze(!this.storyOnStage);
    this.camPos = this.camera.position.clone();
    this.camLook = this.camPos.clone().add(new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).multiplyScalar(6));
    this.mode = 'intro';
    this.anim = null;
    this.controls.enabled = false;
    this.camera.layers.disable(L_LABELS);
    this.current = null;
    this.explode.to = 0;
    this.refreshColors();
  }

  enterPose(name) {
    const pose = this.poseNamed(name);
    if (!pose) return this.enterIntro();
    this.controls.enabled = false;
    this.camera.layers.disable(L_LABELS);
    this.current = null;
    this.explode.to = 0;
    this.mode = 'flying';
    this.posed = pose;
    this.setHaze(name !== 'stage'); // the beams would pass right through a camera standing on the stage
    this.fly(pose, { duration: 2.2, lift: 0.8, done: () => (this.mode = 'pose') });
  }

  enterTop({ instant = false } = {}) {
    this.setHaze(true);
    const pose = this.savedTop || this.topPose();
    const finish = () => {
      this.mode = 'top';
      this.controls.target.copy(pose.target);
      this.camera.position.copy(pose.pos);
      this.camera.fov = pose.fov;
      this.camera.updateProjectionMatrix();
      this.controls.maxDistance = Math.max(30, pose.d * 1.5 || 46);
      this.controls.enabled = true;
      this.controls.update();
    };
    this.camera.layers.enable(L_LABELS);
    this.current = null;
    this.explode.to = 1;
    this.refreshColors();
    if (instant) return finish();
    this.mode = 'flying';
    this.controls.enabled = false;
    this.fly(pose, { duration: this.camera.position.y < 4 ? 1.6 : 1.9, lift: 2.5, done: finish });
  }

  viewSeat(id) {
    if (!this.seatIndex.has(id)) return;
    this.setHaze(true);
    const wasTop = this.mode === 'top';
    if (wasTop) {
      this.savedTop = {
        pos: this.camera.position.clone(), q: this.camera.quaternion.clone(), fov: this.camera.fov,
        target: this.controls.target.clone(), d: this.camera.position.distanceTo(this.controls.target),
      };
    }
    this.controls.enabled = false;
    this.current = id;
    this.explode.to = 0;
    this.refreshColors();
    this.look = { yaw: 0, pitch: 0, tyaw: 0, tpitch: 0 };
    const pose = this.seatPose(id);
    const dist = this.camera.position.distanceTo(pose.pos);
    this.mode = 'flying';
    this.fly(pose, {
      duration: wasTop ? 2.0 : clamp(0.9 + dist * 0.07, 1.0, 1.8),
      lift: wasTop ? -3 : Math.min(2, 0.5 + dist * 0.1),
      done: () => (this.mode = 'seat'),
    });
    setTimeout(() => this.mode !== 'top' && this.camera.layers.disable(L_LABELS), 650);
  }

  showcase(id) {
    if (!id || !this.seatIndex.has(id)) return this.enterIntro();
    this.controls.enabled = false;
    this.camera.layers.disable(L_LABELS);
    this.current = id;
    this.explode.to = 0;
    this.refreshColors();
    this.mode = 'flying';
    this.fly(this.seatPose(id), { duration: 1.4, lift: 1, done: () => (this.mode = 'showcase') });
  }

  // ---------------------------------------------------------------- input
  bindPointer() {
    const el = this.canvas;
    let down = null;
    el.addEventListener('pointerdown', (e) => {
      down = { x: e.clientX, y: e.clientY, t: performance.now(), yaw: this.look.tyaw, pitch: this.look.tpitch };
      if (this.mode === 'seat') el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      if (this.mode === 'seat' && down) {
        const k = 0.0035;
        this.look.tyaw = clamp(down.yaw + (e.clientX - down.x) * k, -1.1, 1.1);
        this.look.tpitch = clamp(down.pitch + (e.clientY - down.y) * k, -0.45, 0.4);
        return;
      }
      if (this.mode === 'top' && !e.buttons) this.hoverAt(e);
    });
    el.addEventListener('pointerup', (e) => {
      if (!down) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      const quick = performance.now() - down.t < 650;
      down = null;
      if (moved < 7 && quick && this.mode === 'top') {
        const id = this.pick(e);
        if (id) this.onSeatClick(id, 'map');
      }
    });
    el.addEventListener('pointercancel', () => (down = null));
    el.addEventListener('pointerleave', () => this.clearHover());
    el.addEventListener('dblclick', () => {
      if (this.mode === 'seat') Object.assign(this.look, { tyaw: 0, tpitch: 0 });
    });
    // the hero drifts gently with the pointer
    window.addEventListener('pointermove', (e) => {
      this.parallax.tx = (e.clientX / innerWidth - 0.5) * 2;
      this.parallax.ty = (e.clientY / innerHeight - 0.5) * 2;
    }, { passive: true });
  }

  pick(e) {
    const r = this.canvas.getBoundingClientRect();
    this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    this.raycaster.layers.set(0);
    const seats = this.layout.seats;
    const hit = this.raycaster.intersectObjects([this.shell, this.cushion], false)[0];
    if (hit) return seats[hit.instanceId].id;
    // forgiving pick: the nearest seat to the ray at cushion height (fat fingers on the map)
    const reach = e.pointerType === 'touch' ? 0.62 : 0.36;
    const e2 = ease(this.explode.v);
    let best = null, bd = reach * reach;
    const p = new THREE.Vector3(), c = new THREE.Vector3();
    for (const s of seats) {
      c.copy(this.seatReal(s));
      if (s.realZ != null) c.lerp(this.seatPlan(s), e2);
      if (!this.raycaster.ray.intersectPlane(new THREE.Plane(UP, -(c.y + 0.45)), p)) continue;
      const d = (c.x - p.x) ** 2 + (c.z - p.z) ** 2;
      if (d < bd) { bd = d; best = s; }
    }
    return best?.id || null;
  }

  hoverAt(e) {
    const id = this.pick(e);
    const idx = id ? this.seatIndex.get(id) : -1;
    this.canvas.style.cursor = id && this.isAvailable(id) ? 'pointer' : 'grab';
    if (idx !== this.hoverIndex) {
      this.hoverIndex = idx;
      this.refreshColors();
    }
    this.onHover(id, e.clientX, e.clientY);
  }

  clearHover() {
    if (this.hoverIndex !== -1) {
      this.hoverIndex = -1;
      this.refreshColors();
    }
    this.onHover(null);
  }

  // ---------------------------------------------------------------- loop
  applyQuality() {
    const dpr = window.devicePixelRatio || 1;
    // phones draw the hall at 1x: it sits behind a veil and type, and every extra pixel is GPU time taken from scrolling
    this.renderer.setPixelRatio(this.quality === 0 ? 0.6 : Math.min(dpr, this.quality === 1 ? 1 : 1.75));
    // fewer real lights and no shadows when the GPU is struggling: the house lamps keep their glow sprites
    if (this.quality < 2) {
      for (const l of this.house.slice(2)) l.visible = false;
      if (this.renderer.shadowMap.enabled) {
        this.renderer.shadowMap.enabled = false;
        this.scene.traverse((o) => { for (const m of [].concat(o.material || [])) m.needsUpdate = true; });
      }
    }
    if (this.composer) this.resize();
  }

  watchPerformance(now) {
    const p = this.perf;
    const gap = p.last ? now - p.last : 16;
    p.last = now;
    if (gap > 400 || document.hidden) return;
    if (++p.frames <= 30) return;
    p.avgGap += (gap - p.avgGap) * 0.08;
    if (p.frames < 90 || this.quality !== 2) return;
    if (p.avgGap > 40) { // below ~25 fps: drop the bloom and some lights
      this.quality = 1;
      this.applyQuality();
      Object.assign(p, { avgGap: 16, frames: 0 });
    }
  }

  resize() {
    this.dirty = true;
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.composer?.setPixelRatio(this.renderer.getPixelRatio());
    this.composer?.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  tick() {
    // phones and slow GPUs: 30 frames a second is plenty for a slow camera glide, and halves the GPU's work,
    // leaving the phone free to scroll the page smoothly
    // (only for the background views: the seat map and seat view stay at full rate while you drag them)
    if (this.quality < 2 && (this.mode === 'intro' || this.mode === 'pose')) {
      const now = performance.now();
      if (now - (this.lastDraw || 0) < 30) return;
      this.lastDraw = now;
    }
    const now = performance.now();
    const still = this.quality === 0;
    if (still && now - this.perf.last < 100) return;
    const dt = Math.min(this.clock.getDelta(), 0.05);
    this.frameDt = dt;
    const t = this.clock.elapsedTime;
    const cam = this.camera;
    let moved = !!this.anim;

    // the balcony slides and the curtain opens at their own pace
    for (const [k, speed] of [['explode', 1.3], ['curtain', 0.42]]) {
      const s = this[k];
      if (Math.abs(s.to - s.v) < 1e-4) continue;
      s.v += clamp(s.to - s.v, -dt * speed, dt * speed);
      if (k === 'explode') this.placeSeats();
      else this.shapeCurtains(ease(s.v));
      moved = true;
    }

    if (this.anim) {
      const a = this.anim;
      const k = clamp((now - a.t0) / a.dur, 0, 1);
      const e = ease(k);
      const u = 1 - e;
      const p0 = a.from.pos, p1 = a.mid, p2 = a.to.pos;
      cam.position.set(u * u * p0.x + 2 * u * e * p1.x + e * e * p2.x, u * u * p0.y + 2 * u * e * p1.y + e * e * p2.y, u * u * p0.z + 2 * u * e * p1.z + e * e * p2.z);
      cam.quaternion.slerpQuaternions(a.from.q, a.to.q, ease(clamp(k * 1.08, 0, 1)));
      cam.fov = a.from.fov + (a.to.fov - a.from.fov) * e;
      cam.updateProjectionMatrix();
      if (k >= 1) { this.anim = null; a.done?.(); }
    } else if (this.mode === 'intro') {
      this.introPose(t);
      moved = true;
    } else if (this.mode === 'pose' && this.posed) {
      // a slow breath around the held view
      const q = new THREE.Quaternion().setFromAxisAngle(UP, Math.sin(t * 0.15) * 0.05 + this.parallax.x * -0.04);
      cam.position.copy(this.posed.pos);
      cam.quaternion.copy(q.multiply(this.posed.q));
      this.parallax.x += (this.parallax.tx - this.parallax.x) * 0.04;
      moved = true;
    } else if (this.mode === 'top') {
      moved = this.controls.update() || moved;
    } else if ((this.mode === 'seat' || this.mode === 'showcase') && this.current) {
      const L = this.look;
      if (this.mode === 'showcase') {
        L.tyaw = Math.sin(t * 0.18) * 0.12;
        L.tpitch = Math.sin(t * 0.13) * 0.03;
      }
      moved = moved || Math.abs(L.tyaw - L.yaw) > 1e-4 || Math.abs(L.tpitch - L.pitch) > 1e-4;
      L.yaw += (L.tyaw - L.yaw) * Math.min(1, dt * 6);
      L.pitch += (L.tpitch - L.pitch) * Math.min(1, dt * 6);
      const base = this.seatPose(this.current);
      const qy = new THREE.Quaternion().setFromAxisAngle(UP, L.yaw);
      const qp = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), L.pitch);
      cam.position.copy(base.pos);
      cam.quaternion.copy(qy.multiply(base.q).multiply(qp));
    }

    // idle seat map: nothing to draw unless something changed (saves battery)
    // a pillar is solid, so unlike its (one-sided) wall it would still stand when the map is orbited round
    // from outside that wall: hide it whenever the camera is beyond its wall
    if (this.pillars) for (const p of this.pillars) p.visible = Math.sign(p.position.x) * cam.position.x < HALL_X - 0.3;
    if (!moved && !this.dirty && (this.mode === 'top' || still)) return;
    this.dirty = false;

    if (!still) {
      const pos = this.particles.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        let y = pos.getY(i) + this.particleSpeed[i] * dt;
        if (y > 5.6) y = 0.4;
        pos.setY(i, y);
        pos.setX(i, pos.getX(i) + Math.sin(t * 0.4 + i) * 0.0015);
      }
      pos.needsUpdate = true;
      for (const [i, b] of this.beams.entries()) b.material.uniforms.opacity.value = 0.05 + Math.sin(t * 0.6 + i * 1.7) * 0.012;
    }
    const top = this.mode === 'top' || (this.anim && cam.position.y > 8);
    this.scene.fog = top ? null : this.fog;
    this.particles.visible = !top;

    if (this.quality === 2) {
      this.finish.uniforms.time.value = t;
      this.composer.render(dt);
    }
    else this.renderer.render(this.scene, cam);
    this.watchPerformance(now);
  }
}

// Gold bullion fringe under the pelmet (alpha-tested strands)
function fringeTexture() {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#c79a3a';
  g.fillRect(0, 0, 512, 14);
  for (let x = 0; x < 512; x += 3) {
    const h = 34 + Math.sin(x * 0.18) * 8 + (x % 21 === 0 ? 12 : 0);
    g.fillStyle = x % 6 ? '#d8ac4c' : '#a87a26';
    g.fillRect(x, 12, 2, h);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.repeat.set(6, 1);
  return t;
}
