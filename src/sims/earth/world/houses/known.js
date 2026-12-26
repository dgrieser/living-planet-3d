import { STYLE } from './parse.js';

/**
 * Houses everybody passes on the way from the ferry, in the colours they really have: registers know the material of a wall, not its
 * paint, and the aerial photo hardly sees it. Local x, z of the middle of the building; what is left out stays as drawn from the register.
 */
const CREAM = { style: STYLE.oldTown, shops: false, belt: [238, 236, 228], layer: 'plaster_smooth', tint: [240, 217, 160], window: { sashes: 2, top: true, lintel: 0, frame: 0 }, board: [226, 224, 216] };
const YELLOW = { ...CREAM, tint: [232, 200, 132] };
const WHITE = { style: STYLE.oldTown, layer: 'plaster_smooth', tint: [232, 230, 224], window: { sashes: 2, lintel: 0, frame: 0 } };
const RED = { style: STYLE.row, layer: 'plaster_rough', tint: [134, 40, 32], window: { sashes: 2, lintel: 0, frame: 0 } };
const BRICK = { style: STYLE.oldTown, roof: [50, 50, 54], layer: 'brick_red', tint: [122, 58, 46], window: { sashes: 2, top: false, frame: 0 } };

const HUT = { style: STYLE.summer, chimney: false, layer: 'wood_planks', tint: [40, 39, 38], roof: [52, 53, 55], window: { frame: 0, sashes: 2, width: 0.9, height: 1, vary: 0 } };
/** has a model of its own (landmarks/harbour.js, landmarks/danibo.js) */
const MODEL = { hidden: true };

const KNOWN = {
  fanoe: [
    // the square of the ferry: information hut, clock
    [181, -5566, HUT], [198, -5577, MODEL],
    // along the quay of Nordby, from the ferry to the south
    [117, -5508, WHITE], [117, -5489, RED], [111, -5471, BRICK], [112, -5432, WHITE], [97, -5437, RED], [98, -5411, MODEL], [83, -5395, WHITE],
    [63, -5438, CREAM], [102, -5388, WHITE], [74, -5348, YELLOW], [69, -5335, YELLOW], [68, -5319, YELLOW],
  ],
};

/** @returns the entry of the building whose middle is at (x, z), if it is one of them */
export const known = (area, x, z) => KNOWN[area]?.find(([kx, kz]) => Math.abs(kx - x) < 2.5 && Math.abs(kz - z) < 2.5)?.[2] ?? null;
