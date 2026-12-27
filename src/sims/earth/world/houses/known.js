import { cottageAt } from './cottages.js';
import { photographed } from './captains.js';
import { FACE_FLAG } from './format.js';
import { STYLE } from './parse.js';

/**
 * Houses everybody passes on the way from the ferry, in the colours they really have: registers know the material of a wall, not its
 * paint, and the aerial photo hardly sees it. Local x, z of the middle of the building; what is left out stays as drawn from the register.
 * `closed`: no windows. `sheets`: roof of corrugated sheets. `window.level`: height of a storey, for houses whose low wings hide how tall they are.
 */
const CREAM = { style: STYLE.oldTown, shops: false, belt: [238, 236, 228], layer: 'plaster_smooth', tint: [240, 217, 160], window: { sashes: 2, top: true, lintel: 0, frame: 0 }, board: [226, 224, 216] };
const YELLOW = { ...CREAM, tint: [232, 200, 132] };
const WHITE = { style: STYLE.oldTown, layer: 'plaster_smooth', tint: [232, 230, 224], window: { sashes: 2, lintel: 0, frame: 0 } };
const RED = { style: STYLE.row, layer: 'plaster_rough', tint: [140, 78, 68], window: { sashes: 2, lintel: 0, frame: 0 } };
const BRICK = { style: STYLE.oldTown, roof: [50, 50, 54], layer: 'brick_red', tint: [122, 58, 46], window: { sashes: 2, top: false, frame: 0 } };
const PLASTERED = FACE_FLAG.quoins | FACE_FLAG.jambs;
const TRIM = { verge: [226, 224, 216], beam: null };
/** Museum of shipping and costumes: red brick between cream pilasters under a roof of slate. */
const MUSEUM = { style: STYLE.oldTown, shops: false, roof: [50, 50, 54], layer: 'brick_red', tint: [128, 58, 44], belt: [232, 226, 210], flags: PLASTERED, trim: TRIM, door: 3, board: [232, 226, 210], window: { sashes: 2, top: true, muntins: 1, lintel: 0, frame: 0, height: 2.1, width: 1.15, sill: 1.1, storey: 5, bay: 2.9 } };
/** Badehotellet of 1879 */
const HOTEL = { style: STYLE.oldTown, shops: false, roof: [62, 63, 66], layer: 'plaster_rough', tint: [156, 92, 74], belt: [232, 230, 224], flags: PLASTERED, trim: TRIM, door: 1, board: [232, 230, 224], window: { sashes: 2, top: true, lintel: 0, frame: 0, height: 1.6 } };
/** Fanø Sparekasse of 1904 */
const BANK = { style: STYLE.oldTown, shops: false, roof: [78, 78, 78], layer: 'brick_old', tint: [104, 58, 48], door: 3, board: [232, 230, 224], window: { sashes: 2, top: true, muntins: 2, frame: 0, height: 1.7 } };
/** Konsulen: small panes, new red tiles */
const KONSUL = { style: STYLE.oldTown, shops: false, roof: [168, 74, 44], layer: 'brick_old', tint: [122, 88, 74], door: 0, trim: TRIM, window: { sashes: 2, top: false, muntins: 2, lintel: 0, frame: 0, width: 1.25, height: 1.25, bay: 2.5 } };

const HUT = { style: STYLE.summer, chimney: false, layer: 'wood_planks', tint: [40, 39, 38], roof: [52, 53, 55], window: { frame: 0, sashes: 2, width: 0.9, height: 1, vary: 0 } };
/** Boat sheds at the car park of the ferry: tarred boards, no windows, roofs of white or bare corrugated sheets */
const SHED = { style: STYLE.garage, shops: false, chimney: false, closed: true, layer: 'wood_planks', tint: [52, 48, 44], roof: [205, 206, 203], sheets: true };
const BARE = { ...SHED, roof: [150, 150, 148] };
/** has a model of its own (landmarks/harbour.js, landmarks/danibo.js) */
const MODEL = { hidden: true };

/** Art museum in the merchant's house of Sønderho: pale plaster, tall windows of iron */
const ART = { style: STYLE.oldTown, shops: false, roof: [150, 70, 46], layer: 'plaster_smooth', tint: [206, 206, 200], door: 3, trim: { verge: [206, 206, 200], beam: null }, board: [206, 206, 200], window: { sashes: 2, top: false, muntins: 3, lintel: 0, frame: 2, width: 1.15, height: 2, sill: 0.8, storey: 3.6, bay: 2.4 } };
/** Villa Nina in the dunes of Fanø Bad: white panels between grey timbers */
const VILLA = { style: STYLE.timber, shops: false, roof: [58, 60, 64], layer: 'plaster_smooth', tint: [226, 226, 222], timber: [140, 140, 146], door: 0, board: [150, 150, 154], window: { sashes: 2, top: true, muntins: 1, lintel: 0, frame: 0, height: 1.5 } };
/** Former school of navigation, 1893: red brick with cornices, now the house of the doctors */
const SCHOOL = { style: STYLE.oldTown, shops: false, roof: [64, 66, 72], layer: 'brick_red', tint: [142, 88, 68], belt: [124, 74, 57], door: 1, board: [112, 58, 44], window: { sashes: 2, top: true, muntins: 1, lintel: 0, frame: 0, width: 1.35, height: 1.95, sill: 0.95, level: 4.3, bay: 3 } };
/** Fanø Bryghus in the old power station */
const BREWERY = { style: STYLE.oldTown, shops: false, roof: [158, 84, 56], layer: 'brick_red', tint: [122, 64, 47], door: 2, window: { sashes: 2, top: true, muntins: 0, frame: 2, width: 1.5, height: 2.3, sill: 0.5, storey: 4, bay: 3 } };

const KNOWN = {
  fanoe: [
    // Local midpoint of each shop front relative to the building centre.
    [-2506.87, -3718.24, { store: { name: 'ny form', x: 3.04, z: -16.87, color: [28, 51, 74] } }],
    [-1200.82, -4305.9, { store: { name: 'SPAR', x: 2.19, z: 22.09, color: [182, 33, 36] } }],
    [-372.21, -4754.51, { store: { name: 'SuperBrugsen', x: -20.83, z: 14.4, color: [177, 27, 38] } }],
    // the square of the ferry: information hut, clock
    [181, -5566, HUT], [198, -5577, MODEL],
    [177, -5618.1, SHED], [164.6, -5621.6, SHED], [175.8, -5612.4, SHED], [163.2, -5615.8, SHED], [174.4, -5606.7, SHED], [162, -5610.1, SHED],
    [173.2, -5600.9, BARE], [160.5, -5604.3, BARE], [171.6, -5595.3, BARE], [159, -5598.7, BARE], [168.1, -5590.1, BARE], [157.4, -5592.9, BARE],
    // along the quay of Nordby, from the ferry to the south
    [117, -5508, WHITE], [117, -5489, RED], [111, -5471, BRICK], [112, -5432, WHITE], [97, -5437, RED], [98, -5411, MODEL], [83, -5395, WHITE],
    [63, -5438, CREAM], [102, -5388, WHITE], [74, -5348, YELLOW], [69, -5335, YELLOW], [68, -5319, YELLOW],
    // Hovedgaden
    [51, -5318, KONSUL], [83, -5265, MUSEUM], [22, -5110.5, HOTEL], [-32, -5116, BANK], [-142.6, -5570.8, SCHOOL], [-617.7, -4337.8, BREWERY],
    // Sønderho, Fanø Bad
    [4191, 5667, ART], [4197.7, 5770, { ...WHITE, roof: [168, 88, 58] }], [-2508, -3670, VILLA],
  ],
};

/** @returns the entry of the building whose middle is at (x, z), if it is one of them */
export function known(area, x, z) {
  const own = KNOWN[area]?.find(([kx, kz]) => Math.abs(kx - x) < 2.5 && Math.abs(kz - z) < 2.5)?.[2];
  if (own || area !== 'fanoe') return own ?? null;
  const captain = photographed(x, z);
  if (captain) return { style: STYLE.skipper, captain };
  const cottage = cottageAt(x, z);
  if (!cottage?.paint) return null;
  const { paint, frame = 0, board, roof, sheets } = cottage;
  return { layer: 'wood_planks', tint: paint, window: { frame }, board: board ?? (frame ? paint : [228, 225, 215]), roof, sheets };
}
