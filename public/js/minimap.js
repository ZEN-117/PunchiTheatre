// Flat seat picker, drawn like the venue's box plan (and the admin seat map): back row at the top,
// stage at the bottom, seat 1 on the left, one numbered box per seat. Units are plan boxes.
// Free seats are outlined in their view-quality colour, like the 3D hall.
import { seatView, VIEW_KEY } from '../shared/stage.js';

const NS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs = {}, parent) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  parent?.append(n);
  return n;
};

export class SeatPlan {
  constructor(svg, { onPick, onHover = () => {} }) {
    this.svg = svg;
    this.onPick = onPick;
    this.onHover = onHover;
    this.nodes = new Map();
    let down = null;
    svg.addEventListener('pointerdown', (e) => (down = { x: e.clientX, y: e.clientY }));
    svg.addEventListener('pointerup', (e) => {
      const id = e.target.closest('[data-seat]')?.dataset.seat;
      if (id && down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 10) this.onPick(id);
      down = null;
    });
    svg.addEventListener('pointermove', (e) => this.onHover(e.target.closest('[data-seat]')?.dataset.seat || null, e.clientX, e.clientY));
    svg.addEventListener('pointerleave', () => this.onHover(null));
  }

  setLayout(layout) {
    if (this.layout === layout) return;
    this.layout = layout;
    const svg = this.svg;
    svg.replaceChildren();
    this.nodes.clear();

    const gxs = layout.seats.map((s) => s.gx), gzs = layout.seats.map((s) => s.gz);
    const minGx = Math.min(...gxs) - 1.9, maxGx = Math.max(...gxs) + 1.9;
    const minGz = Math.min(...gzs), maxGz = Math.max(...gzs);
    this.Y = (gz) => maxGz - gz; // back row at the top
    const stageY = this.Y(minGz) + 1.35;
    const w = maxGx - minGx, h = stageY + 1.5 + 0.7;
    svg.setAttribute('viewBox', `${minGx} -0.7 ${w} ${h}`);
    svg.style.aspectRatio = `${w} / ${h}`; // explicit, so the box always takes the plan's shape
    this.stage = { y: stageY, x0: minGx + w * 0.12, x1: maxGx - w * 0.12 };

    // view cone from the current seat down to the stage (filled in by update)
    this.cone = el('polygon', { class: 'mp-cone', points: '' }, svg);

    // row letters sit outside every seat at that height, including the angled side blocks
    const near = (r) => layout.seats.filter((s) => Math.abs(s.gz - r.gz) < 0.75).map((s) => s.gx);
    for (const r of layout.rows) {
      const gxs = near(r);
      for (const gx of [Math.min(r.minGx, ...gxs) - 1.15, Math.max(r.maxGx, ...gxs) + 1.15]) {
        el('text', { x: gx, y: this.Y(r.gz) + 0.17, class: 'mp-row' }, svg).textContent = r.row;
      }
    }
    // balcony caption in the gap before the first raised row
    const k = layout.rows.findIndex((r, i) => i > 0 && r.y - layout.rows[i - 1].y > 0.6);
    if (k > 0) {
      el('text', { x: (minGx + maxGx) / 2, y: (this.Y(layout.rows[k - 1].gz) + this.Y(layout.rows[k].gz)) / 2 + 0.16, class: 'mp-zone' }, svg)
        .textContent = 'BALCONY · ROWS I–L';
    }
    // the angled side block by the stage (its numbers repeat C18–19)
    const side = layout.seats.filter((s) => s.section === 'Side');
    if (side.length) {
      const gx = side.reduce((n, s) => n + s.gx, 0) / side.length;
      el('text', { x: gx + 0.4, y: this.Y(Math.min(...side.map((s) => s.gz))) + 1.25, class: 'mp-zone' }, svg).textContent = 'SIDE';
    }
    // the stage: a shallow arc under the front row, as on the admin plan
    const { x0, x1, y } = this.stage;
    // the stage's front edge swells and dips in an S-curve, as in the room
    const w3 = (x1 - x0) / 3;
    el('path', { d: `M${x0} ${y + 0.2} C${x0 + w3 * 0.6} ${y + 1.5}, ${x0 + w3 * 1.3} ${y + 0.1}, ${x0 + w3 * 1.6} ${y + 0.7} S${x1 - w3 * 0.5} ${y + 1.4}, ${x1} ${y + 0.3}`, class: 'mp-stage' }, svg);
    el('text', { x: (x0 + x1) / 2, y: y + 0.55, class: 'mp-stage-label' }, svg).textContent = 'STAGE';

    const seats = el('g', { class: 'mp-seats' }, svg);
    for (const s of layout.seats) {
      const g = el('g', {
        'data-seat': s.id, 'data-view': VIEW_KEY[seatView(s).view],
        transform: `translate(${s.gx} ${this.Y(s.gz).toFixed(3)}) rotate(${s.rot || 0})`,
      }, seats);
      el('rect', { x: -0.48, y: -0.45, width: 0.96, height: 0.9, class: 'mp-hit' }, g); // generous tap area
      el('rect', { x: -0.4, y: -0.37, width: 0.8, height: 0.74, rx: 0.16, class: 'mp-seat' }, g);
      el('text', { x: 0, y: 0.13, class: 'mp-num' }, g).textContent = s.num;
      this.nodes.set(s.id, g);
    }
    this.ring = el('circle', { r: 0.62, class: 'mp-ring', cx: -999, cy: -999 }, svg);
  }

  update({ unavailable, selected, current }) {
    if (!this.layout) return;
    for (const s of this.layout.seats) {
      const g = this.nodes.get(s.id);
      const state = selected.has(s.id) ? (s.id === current ? 'cur' : 'sel') : unavailable.has(s.id) ? 'taken' : 'free';
      if (g.dataset.state !== state) g.setAttribute('data-state', (g.dataset.state = state));
    }
    const s = current && this.layout.seatById.get(current);
    if (s) {
      const y = this.Y(s.gz);
      this.ring.setAttribute('cx', s.gx);
      this.ring.setAttribute('cy', y);
      const { x0, x1, y: sy } = this.stage;
      const mid = (x0 + x1) / 2;
      this.cone.setAttribute('points', `${s.gx},${y} ${mid - 3},${sy + 0.4} ${mid + 3},${sy + 0.4}`);
    } else {
      this.ring.setAttribute('cx', -999);
      this.cone.setAttribute('points', '');
    }
  }
}
