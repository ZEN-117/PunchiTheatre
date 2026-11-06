// Venue seating layouts — shared by the browser (3D scene, admin plan) and the server (validation).
// Every seat carries plan coordinates as drawn on the venue's own seat plan (stage at the
// bottom, seat 1 on the left): gx = columns from the left, gz = rows out from the stage.
// The 3D scene mirrors x so the plan reads correctly from the audience's side.

// Sized to the real room: an intimate hall with armchairs ~0.55 m apart and rows ~0.88 m apart
export const PITCH = 0.55;   // metres per plan column
export const ROW_GAP = 0.88; // metres per plan row
export const MAX_SEATS_PER_BOOKING = 10;

// Rows of straight segments: segs are [fromCol, toCol]; numbering continues across segments.
function rowSeats(rows) {
  const out = [];
  for (const r of rows) {
    let num = r.first ?? 1;
    for (const [a, b] of r.segs) {
      for (let c = a; c <= b; c++) out.push({ id: `${r.row}${num}`, row: r.row, num: num++, gx: c, gz: r.gz, rot: 0, section: '' });
    }
  }
  return out;
}

function finish(def) {
  const seats = def.seats.map((s) => ({
    ...s,
    label: s.section ? `${s.section} ${s.row}${s.num}` : `${s.row}${s.num}`,
    x: (def.centerGx - s.gx) * PITCH,
    y: def.rise(s),
    z: s.gz * ROW_GAP,
    // where the seat really is, when the plan (and so the 3D hall) draws it elsewhere — used for the
    // distance to the stage, the view quality and the seat-view zoom; the same as y/z for most seats
    ...(def.real ? def.real(s) : {}),
  }));
  // Row metadata (main floor rows only) for tiers and labels
  const rows = [];
  for (const s of seats) {
    if (s.section) continue;
    let r = rows.find((x) => x.row === s.row);
    if (!r) rows.push((r = { row: s.row, gz: s.gz, y: s.y, z: s.z, minX: s.x, maxX: s.x, minGx: s.gx, maxGx: s.gx }));
    r.minX = Math.min(r.minX, s.x); r.maxX = Math.max(r.maxX, s.x);
    r.minGx = Math.min(r.minGx, s.gx); r.maxGx = Math.max(r.maxGx, s.gx);
  }
  rows.sort((a, b) => a.gz - b.gz);
  const xs = seats.map((s) => Math.abs(s.x));
  const zs = seats.map((s) => s.z);
  return {
    ...def,
    seats,
    rows,
    seatById: new Map(seats.map((s) => [s.id, s])),
    total: seats.length,
    bounds: { maxAbsX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) },
    stageZ: (def.stageGz ?? -1.6) * ROW_GAP, // front edge of the stage (metres)
  };
}

// ---------------------------------------------------------------------------
// Namel Malini Punchi Theatre, Colombo — from the venue's official box plan.
// Rows A–H are downstairs; I–L are the balcony. The angled seats beside the stage
// (B1, C18–20, B20–23) and H13–14 are downstairs side seats.
// Plan pixels → grid (box plan, 1600 px wide): one box = 62.3 px across, one row = 55.7 px deep.
// gx = columns from A1 (left), gz = rows out from row A; the stage edge sits at gz ≈ -1.65.
const px = (x) => +((x - 232) / 62.3).toFixed(2);
const py = (y) => +((968 - y) / 55.7).toFixed(2);

const punchiRows = [
  { row: 'A', y: 968, segs: [[0, 10], [12, 17]] },
  { row: 'B', y: 912, segs: [[-1, 10], [12, 17]], first: 2 },
  { row: 'C', y: 856, segs: [[-2, 10], [12, 17]] },
  { row: 'D', y: 800, segs: [[0, 10], [12, 17]] },
  { row: 'E', y: 746, segs: [[0, 10], [12, 17]] },
  { row: 'F', y: 690, segs: [[2, 10], [12, 16]] },
  { row: 'G', y: 634, segs: [[3, 10], [12, 16]] },
  { row: 'H', y: 578, segs: [[4, 10], [12, 15]], first: 2 },
  { row: 'I', y: 482, segs: [[0, 17]] },
  { row: 'J', y: 428, segs: [[1, 17]] },
  { row: 'K', y: 372, segs: [[2, 18]] },
  { row: 'L', y: 318, segs: [[3, 16]] },
].map((r) => ({ ...r, gz: py(r.y) }));

// Angled seats: [row, num, planX, planY, rotation°, section] — box centres read off the plan.
// The right-hand side block repeats the numbers C18–19 used on the floor, so its seats get a "Side" prefix.
const punchiExtras = [
  ['H', 13, 1250, 566, 28, ''],
  ['H', 14, 1300, 598, 28, ''],
  ['B', 1, 100, 922, -25, ''],
  ['C', 18, 1388, 826, 29, 'Side'],
  ['C', 19, 1440, 857, 29, 'Side'],
  ['C', 20, 1492, 884, 29, 'Side'],
  ['B', 20, 1362, 878, 29, 'Side'],
  ['B', 21, 1412, 905, 29, 'Side'],
  ['B', 22, 1462, 932, 29, 'Side'],
  ['B', 23, 1515, 960, 29, 'Side'],
].map(([row, num, x, y, rot, section]) => ({
  id: section ? `SIDE-${row}${num}` : `${row}${num}`, row, num, gx: px(x), gz: py(y), rot, section,
}));

const BALCONY = new Set(['I', 'J', 'K', 'L']);
const BALCONY_GZ = py(482); // row I
const isBalcony = (s) => BALCONY.has(s.row) && !s.section;
// The box plan (and the 3D hall) draws the balcony behind the stalls, but in the room it hangs over them:
// row I above E, J above F, K above G, L above H — so its back row is ~10 m from the stage, not 14.5.
const OVER = { I: 'E', J: 'F', K: 'G', L: 'H' };
const ROW_GZ = Object.fromEntries(punchiRows.map((r) => [r.row, r.gz]));
function punchiReal(s) {
  if (!isBalcony(s)) return {};
  const gz = ROW_GZ[OVER[s.row]];
  return { realY: 2.7 + (gz - ROW_GZ.E) * 0.3, realZ: gz * ROW_GAP };
}

// Price zones from the producers: first two rows downstairs (A1–A17, B1–B19), the rest of downstairs, balcony.
function punchiZone(s) {
  if (BALCONY.has(s.row) && !s.section) return 'balcony';
  if (!s.section && (s.row === 'A' || (s.row === 'B' && s.num >= 1 && s.num <= 19))) return 'front';
  return 'downstairs';
}

const punchi = finish({
  id: 'punchi',
  centerGx: 8.5,
  stageGz: -1.65, // front edge of the stage on the plan
  zones: [
    { id: 'front', name: 'Front rows', hint: 'A1–A17 · B1–B19' },
    { id: 'downstairs', name: 'Downstairs', hint: 'Rows C–H · side seats' },
    { id: 'balcony', name: 'Balcony', hint: 'Rows I–L' },
  ],
  seats: [...rowSeats(punchiRows), ...punchiExtras].map((s) => ({ ...s, zone: punchiZone(s) })),
  // gently raked stalls (A–H, side seats at floor level); the balcony (I–L) is a gallery about 2.7 m up
  rise: (s) => (isBalcony(s) ? 2.7 + (s.gz - BALCONY_GZ) * 0.3 : Math.max(0, s.gz * 0.12)),
  real: punchiReal,
});

// ---------------------------------------------------------------------------
// Generic hall (the original reference plan) — used while a venue's plan is unknown.
const hallRows = [
  ['A', [[0, 21]]], ['B', [[0, 21]]], ['C', [[0, 21]]], ['D', [[0, 21]]], ['E', [[0, 21]]],
  ['F', [[-4, -2], [0, 21], [23, 25]]], ['G', [[-4, -2], [0, 21], [23, 25]]],
  ['H', [[-4, -2], [0, 21], [23, 25]]], ['I', [[-4, -2], [0, 21], [23, 25]]],
  ['J', [[2, 20]]], ['K', [[0, 21]]], ['L', [[0, 21]]], ['M', [[-2, 7], [14, 23]]],
].map(([row, segs], i) => ({ row, segs, gz: i }));

const hall = finish({
  id: 'hall',
  centerGx: 10.5,
  zones: [{ id: 'standard', name: 'Standard', hint: 'All seats' }],
  seats: rowSeats(hallRows).map((s) => ({ ...s, zone: 'standard' })),
  rise: (s) => s.gz * 0.2,
});

export const LAYOUTS = { punchi, hall };
export const getLayout = (id) => LAYOUTS[id] || hall;

// Unseated events (e.g. a workshop) sell "places" from a single general zone.
export const GENERAL_ZONE = { id: 'general', name: 'Place', hint: 'Unreserved' };
