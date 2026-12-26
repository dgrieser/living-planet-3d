/** The character of a building: what its walls, windows, doors and roof look like, drawn from its register data and its seed. */
import { captainLook } from './captains.js';
import { FACE_FLAG } from './format.js';
import { STYLE } from './parse.js';

const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const scale = (a, k) => a.map((v) => Math.max(1, Math.min(255, v * k)));
const luma = (c) => c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11;
const FRAME = { white: 0, brown: 1, anthracite: 2, green: 3, blue: 4, red: 5, grey: 6, cream: 7 };
export const LINTEL = { none: 0, soldier: 1, surround: 2, stone: 3 };

/** Picks one of [[value, weight], …]. */
export function pick(rnd, options) {
  let r = rnd() * options.reduce((sum, o) => sum + o[1], 0);
  for (const [value, weight] of options) {
    r -= weight;
    if (r <= 0) return value;
  }
  return options[0][0];
}

/** Year a building of unknown age could be from; steep roofs are old or from the nineties, shallow ones from the seventies. */
function guessYear(b, rnd, pitch) {
  if (b.year) return b.year;
  if ([STYLE.oldTown, STYLE.timber, STYLE.church].includes(b.style)) return 1780 + rnd() * 140;
  if (b.style === STYLE.farm || b.style === STYLE.barn) return 1880 + rnd() * 70;
  if (pitch < 8) return 1968 + rnd() * 50;
  if (pitch < 33) return 1958 + rnd() * 35;
  if (pitch < 43) return 1950 + rnd() * 60;
  return rnd() < 0.55 ? 1905 + rnd() * 50 : 1984 + rnd() * 30;
}

/**
 * Colour of a plastered wall. The survey sees façades from above and in the blue light of the shade: they come out too dark and
 * bluish. Clear colours are kept, greyish ones become the off-whites of the region.
 */
function paintOf(c, rnd) {
  const l = luma(c);
  const bright = Math.min(236, 112 + l * 0.58);
  const warm = c[0] > c[2] * 1.06;
  const strength = (Math.max(...c) - Math.min(...c)) / Math.max(...c);
  // ochre and red are painted strongly, blue and green only as a tinge
  if (warm || strength > 0.32) return c.map((v) => Math.min(240, bright * (1 + ((v - l) / l) * (warm ? 1.25 : 0.4))));
  const paint = pick(rnd, [[[1.01, 1, 0.965], 9], [[1.03, 1, 0.9], 4], [[1.05, 1, 0.8], 2], [[1, 1, 0.99], 3], [[1.08, 0.98, 0.88], 1]]);
  return paint.map((k) => Math.min(240, bright * k));
}

const WALLS = ['plaster_rough', 'brick_red', 'brick_yellow', 'plaster_smooth', 'wood_planks', 'concrete_panel', 'metal_corrugated', 'stone_wall', 'plaster_smooth', 'brick_white'];

/**
 * @param {object} [known] what is known about this very house (known.js)
 * @param {number} north local z of the house
 */
export function lookOf(b, rnd, fanoe, known = null, north = 0) {
  const main = b.roofs.reduce((best, r) => (r.area > (best?.area ?? 0) ? r : best), null);
  const pitch = main ? (Math.acos(Math.min(1, main.n[1])) * 180) / Math.PI : 0;
  const year = guessYear(b, rnd, pitch);
  const s = b.style;
  let brick = b.wallMat === 1 || b.wallMat === 2 || b.wallMat === 9;
  const old = year < 1945;
  const house = [STYLE.detached, STYLE.row, STYLE.generic, STYLE.apartments, STYLE.hotel].includes(s);

  // --- walls
  let layer = WALLS[b.wallMat] ?? WALLS[0];
  let tint = b.wallColor;
  if (layer === 'brick_red' && luma(tint) < 78) layer = 'brick_dark';
  if (layer === 'plaster_rough' && (old || rnd() < 0.3)) layer = 'plaster_smooth';
  if (!brick && layer.startsWith('plaster')) tint = paintOf(tint, rnd);
  // weathered wood is brownish; light tones are paint and stay as they are
  else if (layer === 'wood_planks' && luma(tint) < 150 && tint[2] > tint[0] * 0.9) tint = [luma(tint) * 1.16, luma(tint) * 0.96, luma(tint) * 0.8];
  // the register says brick, but many of the old houses are whitewashed or painted; the bare ones are weathered and uneven
  const captain = fanoe && s === STYLE.skipper ? captainLook(b, rnd, pick, north, known?.captain) : null;
  if (captain) ({ layer, tint, brick } = captain);
  else if (fanoe && brick && house && old) {
    const paint = pick(rnd, [['bare', 11], ['white', 5.5], ['red', 1.4], ['pink', 0.6], ['ochre', 1.5]]);
    if (paint === 'white') {
      layer = 'brick_white';
      tint = [226, 224, 217];
    } else if (paint !== 'bare') {
      brick = false;
      layer = 'plaster_rough';
      tint = { red: [132, 78, 68], pink: [190, 126, 116], ochre: [212, 182, 126] }[paint];
    } else {
      const l = luma(tint);
      tint = scale(mix([l * 1.32, l * 0.9, l * 0.78], tint, 0.45), 0.86 + rnd() * 0.24);
      if (layer === 'brick_red' && rnd() < 0.65) layer = 'brick_old';
    }
  }
  if (known?.layer) {
    ({ layer, tint } = known);
    brick = layer.startsWith('brick');
  }
  let flags = 0;
  const timbered = !captain && (b.wallMat === 3 || s === STYLE.timber || (!fanoe && !brick && (s === STYLE.oldTown || s === STYLE.farm) && rnd() < 0.09));
  let tint2;
  if (timbered) {
    flags |= FACE_FLAG.timber;
    if (known?.layer) ({ layer, tint } = known);
    else if (rnd() < 0.28) {
      layer = 'brick_red';
      tint = [128, 74, 56];
    } else {
      layer = 'plaster_smooth';
      tint = mix(tint, [236, 232, 220], 0.75);
    }
    tint2 = known?.timber ?? pick(rnd, [[[38, 29, 24], 3], [[58, 40, 28], 2], [[30, 28, 27], 3], [[62, 40, 30], 1]]);
  } else if (brick) tint2 = rnd() < 0.5 ? scale(tint, 0.62) : [118, 114, 108];
  else tint2 = pick(rnd, [[[128, 124, 118], 5], [scale(tint, 0.6), 2], [[150, 141, 128], 2]]);
  if (s === STYLE.oldTown && !timbered) {
    if (rnd() < 0.3) flags |= FACE_FLAG.belt;
    if (rnd() < 0.14) flags |= FACE_FLAG.quoins;
    tint2 = mix(tint, luma(tint) > 170 ? [150, 143, 132] : [232, 228, 218], 0.75);
  }
  if (known?.belt) {
    flags = FACE_FLAG.belt | (known.flags ?? 0);
    tint2 = known.belt;
  }
  // the foot of the wall is tarred
  if (captain) tint2 = [46, 44, 42];
  if (s === STYLE.summer) tint2 = [70, 66, 62];

  // the upper part of the gables in boards or slates, a habit of the region
  let gable = null;
  if (!fanoe && !timbered && house && pitch > 25 && rnd() < 0.22) {
    gable = rnd() < 0.4 ? { layer: 'slate', tint: [70, 74, 80] } : { layer: 'wood_planks', tint: pick(rnd, [[[84, 55, 37], 3], [[226, 224, 216], 3], [[112, 78, 52], 2]]) };
  }

  if (captain) ({ gable, flags } = captain);

  // --- windows
  const w = { type: 'window', frame: FRAME.white, sashes: 1, top: false, muntins: 0, shutter: false, lintel: LINTEL.none, width: 1.3, height: 1.3, sill: 0.9, bay: 3, margin: 0.9, storey: 2.75, ground: 0, vary: 0, curtains: 1 };
  const soldier = brick ? LINTEL.soldier : LINTEL.none;
  let base = 0.35; // floor above the ground
  if (s === STYLE.oldTown || s === STYLE.timber) {
    Object.assign(w, { sashes: 2, top: rnd() < 0.7, muntins: rnd() < 0.45 ? 1 : 0, width: 0.98 + rnd() * 0.14, height: 1.45 + rnd() * 0.2, sill: 0.72, bay: 1.95 + rnd() * 0.45, margin: 0.55, storey: 3, lintel: !timbered && rnd() < 0.6 ? LINTEL.surround : LINTEL.none });
    if (timbered) Object.assign(w, { width: 0.88, height: 1.15 + rnd() * 0.1, sill: 0.85, bay: 1.9 + rnd() * 0.3, storey: 2.7 });
    if (rnd() < 0.1) w.frame = pick(rnd, [[FRAME.brown, 2], [FRAME.green, 1], [FRAME.cream, 1]]);
  } else if (s === STYLE.farm || (house && old)) {
    Object.assign(w, { sashes: 2, top: rnd() < 0.4, muntins: rnd() < 0.55 ? 1 + Math.floor(rnd() * 2) : 0, width: 1.05, height: 1.4, sill: 0.8, bay: 2.5, storey: 2.9, lintel: brick ? LINTEL.soldier : rnd() < 0.3 ? LINTEL.surround : LINTEL.none });
    base = 0.55;
    if (rnd() < 0.18) w.frame = pick(rnd, [[FRAME.brown, 1], [FRAME.green, 1]]);
  } else if (house && year < 1970) {
    Object.assign(w, { sashes: 2, width: 1.35 + rnd() * 0.3, height: 1.3, bay: 3.1, vary: 0.5, shutter: rnd() < 0.8, lintel: soldier });
    base = 0.6;
  } else if (house && year < 1986) {
    Object.assign(w, { sashes: rnd() < 0.5 ? 2 : 1, width: 1.6 + rnd() * 0.4, height: 1.25, bay: 3.3, vary: 1, shutter: true, lintel: soldier, frame: rnd() < 0.42 ? FRAME.brown : FRAME.white });
    base = 0.45;
  } else if (house && year < 2004) {
    Object.assign(w, { sashes: rnd() < 0.6 ? 2 : 1, width: 1.15 + rnd() * 0.35, height: 1.35, bay: 2.9, vary: 0.8, muntins: rnd() < 0.35 ? 1 : 0, shutter: rnd() < 0.85, lintel: soldier });
    base = 0.25;
  } else if (house) {
    Object.assign(w, { sashes: 1, width: 1.1 + rnd() * 0.5, height: 1.5, sill: 0.8, bay: 2.9, vary: 1, shutter: rnd() < 0.7, frame: rnd() < 0.5 ? FRAME.anthracite : FRAME.white });
    base = 0.18;
  } else if (s === STYLE.office) {
    Object.assign(w, { sashes: rnd() < 0.7 ? 2 : 3, width: 1.7, height: 1.6, sill: 0.85, bay: 2.5, storey: 3.3, top: rnd() < 0.4, margin: 0.6, curtains: 0.4, frame: pick(rnd, [[FRAME.white, 5], [FRAME.anthracite, 3], [FRAME.blue, 1]]), lintel: old ? LINTEL.surround : LINTEL.none });
  } else if (s === STYLE.shop) {
    Object.assign(w, { sashes: 2, width: 1.8, height: 1.4, bay: 3.2, storey: 3.2, ground: 3.6, frame: rnd() < 0.5 ? FRAME.anthracite : FRAME.grey, margin: 0.5, curtains: 0.4 });
    base = 0.1;
  } else if (s === STYLE.hall) {
    Object.assign(w, { type: 'strip', width: 4, height: 1, sill: 3, bay: 5.2, storey: 4.5, frame: FRAME.grey, margin: 0.8, curtains: 0 });
    base = 0.05;
  } else if (s === STYLE.barn) {
    Object.assign(w, { width: 0.95, height: 0.7, sill: 1.6, bay: 3.6, storey: 3.2, muntins: 2, frame: rnd() < 0.5 ? FRAME.grey : FRAME.white, curtains: 0, lintel: soldier });
    base = 0.05;
  } else if (s === STYLE.church) {
    Object.assign(w, { type: 'church', width: 1.3, height: 4, sill: 2, bay: 4, storey: 8, frame: FRAME.grey, curtains: 0, lintel: LINTEL.stone });
  } else if (s === STYLE.skipper) {
    Object.assign(w, { sashes: 2, muntins: rnd() < 0.85 ? 2 : 1, width: 0.98 + rnd() * 0.1, height: 1.12 + rnd() * 0.12, sill: 0.72, bay: 1.85 + rnd() * 0.4, margin: 0.5, storey: 2.35, lintel: soldier });
    // frames in the colour of the door
    if (layer === 'brick_white' || !brick || flags & FACE_FLAG.jambs) w.lintel = LINTEL.none;
    if (rnd() < 0.12) w.frame = pick(rnd, [[FRAME.green, 1], [FRAME.blue, 1]]);
    if (known?.captain) w.frame = captain.frame ?? FRAME.white;
    base = 0.2;
  } else if (s === STYLE.summer) {
    Object.assign(w, { width: 1.3, height: 1.2, sill: 0.85, bay: 2.8, vary: 1.2, storey: 2.35, frame: pick(rnd, [[FRAME.white, 5], [FRAME.anthracite, 2], [FRAME.brown, 2]]), curtains: 0.7 });
    base = 0.18;
  } else if (s === STYLE.harbour) {
    Object.assign(w, { sashes: 2, muntins: 1, width: 1.1, height: 1.2, bay: 3.4, storey: 3 });
  } else if (s === STYLE.garage) {
    Object.assign(w, { width: 0.8, height: 0.7, sill: 1.2, storey: 2.6, curtains: 0 });
    base = 0.05;
  }
  if (s === STYLE.apartments || s === STYLE.hotel) Object.assign(w, { bay: 3, vary: 0.4, storey: 2.75 });
  if (fanoe) {
    w.shutter = false;
    if (house && s !== STYLE.skipper) w.lintel = layer === 'brick_white' ? LINTEL.none : soldier;
  }
  Object.assign(w, known?.window);

  // --- roof
  const roof = { overhang: 0.42, verge: 0.18, thickness: 0.2, gutter: true, board: [232, 224, 212] };
  if (s === STYLE.oldTown || s === STYLE.timber) Object.assign(roof, { overhang: 0.32, verge: 0.12 });
  else if (s === STYLE.farm || s === STYLE.barn) Object.assign(roof, { overhang: 0.35, verge: 0.22 });
  else if (house && year < 1986 && pitch < 36) Object.assign(roof, { overhang: 0.65, verge: 0.5 });
  else if (house && year > 1995) Object.assign(roof, { overhang: 0.5, verge: 0.3 });
  else if (s === STYLE.garage || s === STYLE.hall) Object.assign(roof, { overhang: 0.18, verge: 0.12, thickness: 0.14, gutter: s === STYLE.hall });
  else if (s === STYLE.church || s === STYLE.tower) Object.assign(roof, { overhang: 0.2, verge: 0.05 });
  else if (s === STYLE.greenhouse) Object.assign(roof, { overhang: 0, verge: 0, gutter: false });
  else if (s === STYLE.skipper) Object.assign(roof, { overhang: 0.22, verge: 0.05 });
  else if (s === STYLE.summer) Object.assign(roof, { overhang: 0.55, verge: 0.45 });
  if (b.roofMat === 4) Object.assign(roof, { overhang: 0.4, verge: 0.22, thickness: 0.34, gutter: false });
  if (rnd() < 0.35) roof.board = pick(rnd, [[[92, 62, 42], 1], [[62, 58, 55], 1], [[120, 88, 60], 1]]);

  if (known?.board) roof.board = known.board;
  roof.tint = known?.roof ?? null;
  roof.sheets = known?.sheets === true;

  // indices into DOORS (format.js)
  const doors = fanoe ? [[0, 3], [3, 4], [4, 3], [5, 1.4], [7, 1.5], [1, 1]] : [[0, 4], [1, 2.4], [2, 2], [3, 0.8], [5, 0.5], [7, 1.8], [6, 1]];
  return {
    shops: known?.shops !== false, closed: known?.closed === true, year, pitch, main, brick, old, house, timbered, fanoe, layer, tint, tint2, flags, gable, window: w, base, roof,
    ends: captain?.ends ?? null, trim: captain?.trim ?? known?.trim ?? null, stack: captain?.stack ?? null,
    door: captain?.door ?? known?.door ?? pick(rnd, doors), doorKind: old || rnd() < (fanoe ? 0.7 : 0.3) ? 1 : 0, garage: pick(rnd, [[0, 7], [6, 1.5], [2, 1.2], [1, 1.6], [7, 1]]), wood: pick(rnd, [[3, 3], [1, 3], [7, 2], [5, 1.4]]),
    plinth: s === STYLE.garage || s === STYLE.hall || s === STYLE.summer || s === STYLE.barn ? 0.1 : base * 0.9,
    chimney: known?.chimney !== false && !b.chimneys && (b.flags & 8) !== 0 && pitch > 12,
  };
}

const ROOFS = ['roof_tiles', 'slate', 'bitumen', 'metal_corrugated', 'thatch', 'bitumen', 'bitumen', 'bitumen'];

/** Clay tiles by the redness of the aerial photo: weathered ones to new ones. */
const CLAY = [[146, 80, 58], [198, 98, 58]];

/**
 * Material layer and colour of a roof surface; `scan` is the picture to draw it with where a layer has several.
 */
export function roofLook(b, face) {
  if (b.look?.roof?.sheets) return { layer: 'metal_corrugated', tint: b.look.roof.tint };
  const c = b.look?.roof?.tint ?? face.color ?? [96, 84, 78];
  const red = c[0] / Math.max(1, c[2]);
  // the register calls many a red roof slate; there is no red slate here
  const layer = b.roofMat === 1 && red > 1.6 ? 'roof_tiles' : ROOFS[b.roofMat] ?? ROOFS[0];
  // haze and the shade between the tiles take the saturation out of the photo
  const l = luma(c);
  const cold = Math.max(c[1], c[2]) > c[0] * 1.2;
  // … but new red tiles keep a strong colour in it, which must not grow further
  const vivid = cold ? 0.2 : red <= 1.2 ? 1.05 : Math.max(0.74, 1.3 - Math.max(0, c[0] - c[2] - 25) * 0.0075);
  const dim = red > 1.2 ? Math.min(0.9, 96 / l) : 1;
  const tint = c.map((v) => Math.max(8, Math.min(235, l + (v - l) * vivid) * dim));
  if (red > 1.5) tint[2] = Math.min(tint[2], tint[1] * 0.7);
  // burnt clay is orange, not crimson
  if (red > 1.9) tint[1] = Math.max(tint[1], tint[0] * 0.43);
  // reed weathers to a grey-brown, the older the darker; the photos show it in the bluish light of the sky
  if (layer === 'thatch') {
    const k = Math.min(1, (66 + (b.seed % 7) * 4) / l);
    return { layer, scan: b.seed % 5 < 3 ? 'thatch_moss' : 'thatch_grey', tint: mix(tint, [l * 1.06, l * 0.98, l * 0.86], 0.8).map((v) => v * k) };
  }
  // the photo mixes the tiles with the shadows between them and with the haze: at arm's length clay is far more orange
  if (layer === 'roof_tiles' && red >= 1.28) {
    const clay = mix(CLAY[0], CLAY[1], Math.min(1, Math.max(0, (red - 1.35) / 0.75))).map((v) => v * Math.min(1.12, Math.max(0.8, l / 100)));
    return { layer, tint: mix(tint, clay, b.look?.fanoe ? 0.8 : 0.5) };
  }
  return { layer: layer === 'roof_tiles' && red < 1.28 ? 'roof_tiles_dark' : layer, tint };
}
