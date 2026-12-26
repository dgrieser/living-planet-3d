/**
 * The low houses of the captains and sailors on Fanø (18th and early 19th century), after some 150 photos of Nordby and Sønderho on
 * Wikimedia Commons: which paint, gable boards, jambs, doors and chimneys occur in each of the two villages and how often, and what
 * the houses named by their address really look like.
 */
import { FACE_FLAG } from './format.js';

/**
 * Finish of the walls. The curve of the picture takes strong paint a good deal further: the values are paler than in the photos, so that
 * the house in the picture has their colour. Bare bricks keep their own red, the others are lime or paint on uneven brickwork.
 */
const PAINTS = {
  brick: { layer: 'brick_old', tint: [132, 98, 84] },
  white: { layer: 'brick_white', tint: [229, 226, 218] },
  // the red of Nordby, between crimson and rose where the sun has bleached it
  crimson: { layer: 'plaster_rough', tint: [150, 96, 96] },
  red: { layer: 'plaster_rough', tint: [150, 90, 76] },
  ochre: { layer: 'plaster_rough', tint: [222, 194, 136] },
  // pale or strong yellow and rose: lime wash with ochre and iron red, a habit of Sønderho
  yellow: { layer: 'plaster_rough', tint: [232, 217, 168] },
  gold: { layer: 'plaster_rough', tint: [214, 174, 112] },
  grey: { layer: 'plaster_rough', tint: [172, 174, 176] },
  rose: { layer: 'plaster_rough', tint: [204, 150, 148] },
};
/** Paint of the boards in the tip of a gable. */
const BOARDS = {
  green: [82, 110, 101], blueGreen: [90, 119, 120], pale: [158, 186, 166], meadow: [102, 148, 110], white: [214, 214, 206], blue: [150, 170, 182], red: [146, 84, 78],
  dark: [66, 78, 84],
};
const WHITE = [224, 222, 214];
/** Indices into DOORS (format.js). */
const DOOR = { white: 0, brown: 1, black: 2, green: 3, blue: 4, red: 5, oak: 7 };
const JAMBS = [0, FACE_FLAG.jambs, FACE_FLAG.jambs | FACE_FLAG.stripes];

const VILLAGE = {
  nordby: {
    paint: [['brick', 11], ['crimson', 7], ['white', 3], ['red', 1.4], ['ochre', 1.2]],
    boarded: 0.55,
    ends: 0.04,
    boards: [['green', 5], ['blueGreen', 3], ['dark', 2], ['blue', 1], ['red', 1], ['white', 0.6]],
    jambs: [[0, 6], [1, 2], [2, 2]],
    stack: [['brick', 9], ['white', 1]],
  },
  sonderho: {
    paint: [['brick', 27], ['white', 7], ['yellow', 5], ['gold', 4], ['ochre', 1], ['red', 2.5], ['crimson', 2.5], ['rose', 0.8], ['grey', 1]],
    boarded: 0.6,
    ends: 0.16,
    boards: [['green', 6], ['meadow', 3], ['pale', 1.4], ['blueGreen', 1.4], ['white', 1]],
    jambs: [[1, 4], [2, 5], [0, 1.5]],
    stack: [['banded', 5], ['brick', 4], ['white', 2]],
  },
};

/** Local x, z of the middle of the house and what its photo shows; `boards`: paint and height above the eaves where they begin; `ends`: other paint of the gable walls. */
const HOUSES = [
  // Nordby: Barkvej 5, 7 · Hovedgaden 41, 55 · Krogvej 9, 11, 13
  [-10, -5302, { paint: 'brick', boards: null, jambs: 0, door: 'green', stack: 'brick', verge: false, beam: false }],
  [-20, -5304, { paint: 'brick', boards: null, jambs: 0, door: 'green', stack: 'brick', verge: false, beam: false }],
  [4, -5177, { paint: 'brick', boards: null, jambs: 0, door: 'green', stack: 'brick', verge: true, beam: true }],
  [-39, -5102, { paint: 'brick', boards: ['blueGreen', 1.7], jambs: 0, door: 'green', stack: 'brick', verge: true, beam: true }],
  [-36, -5323, { paint: 'brick', boards: ['green', 0.05], jambs: 0, door: 'green', stack: 'brick', verge: false, beam: false }],
  [-65, -5319, { paint: 'brick', boards: null, jambs: 0, door: 'green', stack: 'brick', verge: false, beam: false }],
  [-77, -5317, { paint: 'brick', boards: ['green', 1.2], jambs: 0, door: 'green', stack: 'brick', verge: false, beam: false }],
  // the bakery in Hovedgaden, Svalegården (Fanø Bad)
  [-111.8, -4947.8, { paint: 'crimson', boards: null, jambs: 0, door: 'green', stack: 'brick', verge: false, beam: false }],
  [-2577.3, -3878.6, { paint: 'brick', boards: null, jambs: 2, door: 'white', stack: 'brick', verge: false, beam: false }],
  // Martin Christensens Vej 1 · Niels Engersvej 6 · O. C. Hammersvej 2, 6, 8, 10
  [-51, -4901, { paint: 'crimson', boards: null, jambs: 0, door: 'blue', stack: 'brick', verge: true, beam: false }],
  [-232, -4938, { paint: 'brick', boards: null, jambs: 0, door: 'green', stack: 'brick', verge: false, beam: false }],
  [-105, -4866, { paint: 'crimson', boards: ['dark', 1.8], jambs: 0, door: 'green', stack: 'brick', verge: true, beam: false }],
  [-120, -4853, { paint: 'crimson', boards: null, jambs: 0, door: 'green', stack: 'brick', verge: true, beam: false }],
  [-141, -4858, { paint: 'brick', boards: null, jambs: 0, door: 'blue', stack: 'brick', verge: false, beam: false }],
  [-157, -4863, { paint: 'brick', boards: null, jambs: 0, door: 'green', stack: 'brick', verge: false, beam: false }],
  // Skolevej 2 (museum), 8, 10 · Vigensvej 10, 11, 12
  [-88, -5058, { paint: 'brick', boards: ['red', 0.2], jambs: 0, door: 'red', stack: 'brick', verge: false, beam: false }],
  [-130, -5091, { paint: 'crimson', boards: null, jambs: 0, door: 'red', stack: 'brick', verge: true, beam: false }],
  [-136, -5097, { paint: 'brick', boards: ['blueGreen', 0.05], jambs: 2, door: 'green', stack: 'brick', verge: false, beam: false }],
  [-63, -4868, { paint: 'crimson', boards: ['blue', 0.8], jambs: 0, door: 'green', stack: 'brick', verge: true, beam: false }],
  [-64, -4885, { paint: 'brick', boards: null, jambs: 1, door: 'blue', stack: 'brick', verge: false, beam: false }],
  [-75, -4870, { paint: 'crimson', boards: null, jambs: 0, door: 'green', stack: 'brick', verge: false, beam: false }],
  // Sønderho: Bjerrevej 9 · Digevej 4, 6A, 19, 23 · Gammel Byvej 10, 12, 14
  [4062, 5926, { paint: 'brick', boards: ['white', 0.1], jambs: 2, door: 'green', stack: 'brick', verge: false, beam: false }],
  [4316, 5495, { paint: 'brick', jambs: 2, door: 'green', stack: 'banded' }],
  [4338, 5499, { paint: 'brick', boards: ['green', 1.6], jambs: 2, door: 'green', stack: 'brick', verge: false, beam: false }],
  [4265, 5524, { paint: 'brick', boards: ['blueGreen', 1.1], jambs: 1, door: 'black', stack: 'banded', verge: false, beam: false }],
  [4324, 5516, { paint: 'brick', boards: ['pale', 0.05], jambs: 1, door: 'green', stack: 'brick', verge: false, beam: false }],
  [4122, 5645, { paint: 'brick', boards: null, jambs: 1, door: 'green', stack: 'brick', verge: false, beam: false }],
  [4113, 5629, { paint: 'brick', boards: ['meadow', 0.05], jambs: 1, door: 'green', stack: 'brick', verge: false, beam: false }],
  [4105, 5627, { paint: 'brick', jambs: 1, door: 'green', stack: 'banded' }],
  // Kropladsen 2, 17 · Kåvervej 14, 31 · Landevejen 22, 27 (Galionsgården), 28, 36, 38
  [4229, 5820, { paint: 'brick', boards: ['green', 1.4], jambs: 1, door: 'green', stack: 'banded', verge: false, beam: false, ends: 'white' }],
  [4313, 5789, { paint: 'brick', jambs: 1, door: 'black', stack: 'brick' }],
  [3951, 5882, { paint: 'ochre', boards: ['blueGreen', 1.6], jambs: 2, door: 'green', stack: 'white', verge: false, beam: false }],
  [4020, 5955, { paint: 'brick', boards: null, jambs: 2, door: 'green', stack: 'banded', verge: true, beam: false }],
  [4133, 5779, { paint: 'brick', jambs: 2, door: 'green', stack: 'banded' }],
  [4056, 5685, { paint: 'brick', boards: ['meadow', 1.7], jambs: 1, door: 'white', stack: 'banded', verge: true, beam: true }],
  [4087, 5778, { paint: 'brick', jambs: 1, door: 'green', stack: 'banded' }],
  [4160, 5752, { paint: 'brick', jambs: 2, door: 'black', stack: 'banded' }],
  [4169, 5741, { paint: 'brick', jambs: 1, door: 'green', stack: 'brick' }],
  // Landevejen 7 · Nord Land 19 · Sønder Land 20 · Sønderho Kro
  [4237, 5711, { paint: 'brick', boards: null, jambs: 2, door: 'green', stack: 'brick', verge: true, beam: false }],
  [4220, 5597, { paint: 'brick', boards: ['green', 1.7], jambs: 1, door: 'black', stack: 'banded', verge: true, beam: false }],
  [4233, 5884, { paint: 'brick', boards: ['blueGreen', 1.4], jambs: 2, door: 'green', stack: 'white', verge: false, beam: false, ends: 'white' }],
  [4270, 5818, { paint: 'brick', boards: ['blueGreen', 0.6], jambs: 1, door: 'black', stack: 'brick', verge: false, beam: false }],
  // Bjerrevej 10 · Sønder Land 32, 37 · Søndertoft 2, 3, 9, 17
  [4103, 5923, { paint: 'red', boards: ['green', 1.7], jambs: 0, door: 'green', stack: 'banded', verge: true, beam: false }],
  [4100, 5956, { paint: 'brick', boards: ['blueGreen', 1.8], jambs: 0, door: 'white', stack: 'brick', verge: true, beam: false, frame: 'green', ends: 'white' }],
  [4137.5, 5909.5, { paint: 'yellow', boards: null, jambs: 0, door: 'green', stack: 'brick', verge: false, beam: false }],
  [4092, 5827, { paint: 'brick', boards: null, jambs: 0, door: 'green', stack: 'brick', verge: false, beam: false }],
  [4163.4, 5805.6, { paint: 'white', boards: ['meadow', 1.7], jambs: 0, door: 'green', stack: 'white', verge: false, beam: false, frame: 'green' }],
  [4119.4, 5805.6, { paint: 'brick', boards: ['dark', 1.5], jambs: 1, door: 'green', stack: 'brick', verge: false, beam: false }],
  [4005.5, 5788.4, { paint: 'rose', boards: null, jambs: 1, door: 'red', stack: 'brick', verge: false, beam: false }],
  // Toftestien 6, 11, 12, 13, 14, 21, 23, 25, 27, 29 · Vester Land 8
  [4223.7, 5679.7, { paint: 'brick', boards: null, jambs: 1, door: 'green', stack: 'brick', verge: false, beam: false }],
  [4304.8, 5648, { paint: 'brick', boards: null, jambs: 1, door: 'green', stack: 'brick', verge: true, beam: false }],
  [4306.3, 5626.2, { paint: 'crimson', boards: null, jambs: 1, door: 'green', stack: 'brick', verge: true, beam: false }],
  [4348.2, 5609, { paint: 'gold', boards: null, jambs: 0, door: 'blue', stack: 'white', verge: false, beam: false }],
  [4320.3, 5626.4, { paint: 'white', boards: ['dark', 0.1], jambs: 0, door: 'green', stack: 'white', verge: false, beam: false, frame: 'green' }],
  [4352.5, 5553.6, { paint: 'gold', boards: null, jambs: 1, door: 'green', stack: 'white', verge: false, beam: false }],
  [4340.2, 5550.1, { paint: 'yellow', boards: null, jambs: 1, door: 'green', stack: 'brick', verge: false, beam: false }],
  [4325.2, 5556, { paint: 'brick', boards: ['green', 0.8], jambs: 2, door: 'green', stack: 'banded', verge: true, beam: false, ends: 'white' }],
  [4308.8, 5550.4, { paint: 'white', boards: null, jambs: 0, door: 'green', stack: 'white', verge: false, beam: false }],
  [4293.2, 5552.8, { paint: 'white', boards: ['green', 0.8], jambs: 0, door: 'green', stack: 'white', verge: true, beam: false }],
  [3841.8, 5795.4, { paint: 'gold', boards: null, jambs: 1, door: 'green', stack: 'brick', verge: false, beam: false }],
  [4280, 5805, { paint: 'brick', boards: ['blueGreen', 0.6], jambs: 1, door: 'black', stack: 'brick', verge: false, beam: false }],
  // Øster Land 14–18, 20, 25, 27–32
  [4368.9, 5633.5, { paint: 'brick', boards: ['green', 0.6], jambs: 2, door: 'green', stack: 'brick', verge: false, beam: false, ends: 'white' }],
  [4366.3, 5654.5, { paint: 'white', boards: ['green', 0.05], jambs: 0, door: 'green', stack: 'white', verge: false, beam: false }],
  [4363.3, 5613.8, { paint: 'brick', boards: ['green', 1.3], jambs: 1, door: 'green', stack: 'banded', verge: false, beam: false }],
  [4376.1, 5657.7, { paint: 'white', boards: null, jambs: 0, door: 'black', stack: 'white', verge: true, beam: false }],
  [4378.3, 5608.1, { paint: 'brick', boards: ['meadow', 0.5], jambs: 1, door: 'green', stack: 'brick', verge: false, beam: false }],
  [4384.7, 5590.5, { paint: 'crimson', boards: null, jambs: 0, door: 'black', stack: 'brick', verge: false, beam: false }],
  [4406.9, 5596.9, { paint: 'yellow', boards: ['dark', 1.6], jambs: 0, door: 'black', stack: 'brick', verge: false, beam: false }],
  [4413.4, 5576.2, { paint: 'brick', boards: null, jambs: 1, door: 'green', stack: 'banded', verge: false, beam: false }],
  [4366.4, 5548.8, { paint: 'red', boards: ['meadow', 1.4], jambs: 1, door: 'green', stack: 'brick', verge: false, beam: false }],
  [4412.9, 5555.1, { paint: 'white', boards: null, jambs: 0, door: 'green', stack: 'white', verge: false, beam: false, frame: 'green' }],
  [4398.8, 5553.9, { paint: 'brick', boards: null, jambs: 1, door: 'white', stack: 'brick', verge: true, beam: false }],
  [4421, 5559, { paint: 'yellow', boards: null, jambs: 0, door: 'black', stack: 'white', verge: false, beam: false }],
  [4408.8, 5536.5, { paint: 'grey', boards: ['green', 1.5], jambs: 0, door: 'green', stack: 'brick', verge: false, beam: false }],
];

/** @returns what the photo of the house at (x, z) shows, if there is one */
export const photographed = (x, z) => HOUSES.find(([hx, hz]) => Math.abs(hx - x) < 2 && Math.abs(hz - z) < 2)?.[2] ?? null;

/**
 * @param {(rnd: Function, options: any[]) => any} pick
 * @param {number} north local z of the house: Nordby lies in the north (negative), Sønderho in the south
 * @param {object | null} photo entry of HOUSES
 */
export function captainLook(b, rnd, pick, north, photo) {
  const village = north < 0 ? VILLAGE.nordby : VILLAGE.sonderho;
  const thatched = b.roofMat === 4;
  const draw = {
    paint: pick(rnd, village.paint),
    boards: thatched && rnd() < village.boarded ? [pick(rnd, village.boards), pick(rnd, [[0.05, 5], [1.2 + rnd() * 0.6, 4]])] : null,
    jambs: pick(rnd, village.jambs),
    door: pick(rnd, [['green', 11], ['blue', 3], ['black', 2], ['white', 1.5], ['brown', 1], ['red', 1], ['oak', 0.5]]),
    stack: pick(rnd, village.stack),
    verge: thatched && rnd() < 0.4,
    beam: thatched && rnd() < 0.25,
    // the gables get the weather: some are whitewashed while the long sides stay bare
    ends: rnd() < village.ends ? 'white' : null,
  };
  // hardly a white house without white chimneys, and none with painted jambs
  if (draw.paint === 'white') Object.assign(draw, { jambs: 0, stack: rnd() < 0.75 ? 'white' : draw.stack });
  const own = { ...draw, ...(photo && { ends: null, ...photo }) };
  const { layer, tint } = PAINTS[own.paint];
  const tone = photo ? 1 : 0.92 + rnd() * 0.16;
  return {
    layer, tint: tint.map((v) => v * tone), brick: layer.startsWith('brick'), flags: JAMBS[own.jambs],
    gable: own.boards && { layer: 'wood_planks', tint: BOARDS[own.boards[0]], above: own.boards[1] },
    trim: own.verge || own.beam ? { verge: own.verge ? WHITE : null, beam: own.beam ? WHITE : null } : null,
    ends: own.ends && own.paint === 'brick' ? PAINTS[own.ends] : null, stack: own.stack, door: DOOR[own.door], frame: own.frame === 'green' ? 3 : null,
  };
}
