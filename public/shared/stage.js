// Room geometry shared by the 3D hall (js/scene.js) and the flat seat plans (js/minimap.js, admin).
// No three.js here, so the admin can draw the same plan without loading the 3D engine.

// An intimate room: a raised wooden stage right in front of row A. Its front edge isn't straight: it
// swells and dips in a long S-curve (see the photos), coming closest to the front row left of centre.
export const STAGE_LIP = -1.45; // z of the stage front at centre (box plan: ~1.45 m in front of row A)
export const STAGE_H = 0.55;
export const STAGE_FOCUS_Z = -3.2;
export const STAGE_HALF = 6.3; // the apron spans almost the whole hall
// z of the stage's front edge at x (metres). Recedes towards the side walls.
export const PROS_Z = -2.45; // the proscenium wall (house curtain line)
export function stageLipZ(x) {
  const t = Math.min(1, Math.abs(x) / STAGE_HALF);
  const wave = STAGE_LIP + 0.26 * Math.sin(0.62 * x + 0.5) + 0.1 * Math.sin(1.7 * x - 0.3);
  const edge = PROS_Z + 0.1; // the ends tuck back to the proscenium wall
  return edge + (wave - edge) * (1 - t ** 4);
}

// Seats turn towards the stage: angled side seats fully, straight rows only a touch.
export const seatYaw = (s) => Math.atan2(s.x, s.z - STAGE_FOCUS_Z) * (s.rot ? 0.85 : 0.2);

// How good the view is from a seat: distance to the stage and how far round to the side it sits.
export const VIEW_KEY = { Best: 'best', Excellent: 'excellent', Good: 'good', 'Side view': 'side' };
// one colour per tier, shared by the 3D seat map and its legend
export const VIEW_COLOR = { best: '#c8231c', excellent: '#d9771c', good: '#3a6fc4', side: '#7b6a9c' };
// Straight-line distance from a seated eye to the centre of the acting area, at the given seat height/depth
export const stageDistance = (s, y = s.y, z = s.z) => Math.hypot(s.x, y + 1.15 - STAGE_H - 1.2, z - (STAGE_LIP - 2));

const TIERS = ['Best', 'Excellent', 'Good', 'Side view'];
const ZONE_TIER = { front: 0, downstairs: 1, balcony: 2 };

// Uses the seat's real place in the room (realY/realZ) where the plan draws it elsewhere (the balcony).
export function seatView(s) {
  const distance = stageDistance(s, s.realY ?? s.y, s.realZ ?? s.z);
  const angle = Math.abs(Math.atan2(s.x, (s.realZ ?? s.z) - STAGE_FOCUS_Z)) * (180 / Math.PI);
  const tier = ZONE_TIER[s.zone];
  if (tier != null) {
    // Priced theatres: the label follows the price zone (so dearer seats never read as a worse view).
    // The side block faces the stage from the side; other angled end seats drop one step.
    const step = s.section === 'Side' ? TIERS.length - 1 : Math.min(tier + (s.rot ? 1 : 0), TIERS.length - 1);
    return { distance, angle, view: TIERS[step] };
  }
  const score = 100 - (distance < 5 ? (5 - distance) * 2.5 : (distance - 5) * 3.6) - Math.max(0, angle - 16) * 1.3;
  const view = score > 82 ? 'Best' : score > 66 ? 'Excellent' : score > 50 ? 'Good' : 'Side view';
  return { distance, angle, view };
}
