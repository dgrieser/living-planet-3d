/**
 * The seasons of the plants (pure JS): when each tree species leafs out, blossoms, colours and drops its leaves, how high
 * the crops stand, when meadows are cut and the heather blooms.
 *
 * Dates are days of the year for Lübbecke (52.3° N) in an average spring, from the annual phenology reporters of the DWD
 * nearby (beech unfolds its leaves 8–25 April, oak alike, half of the leaves are down 20 October – 14 November). Other
 * latitudes run later in spring and earlier in autumn; a warm or cold spring moves everything by about 4 days per kelvin.
 */

const REFERENCE_LATITUDE = 52.3;
const YEAR = 365.25;

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ramp = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
/** 0 → 1 between a and b, 1 → 0 between c and d */
const window4 = (x, a, b, c, d) => ramp(a, b, x) * (1 - ramp(c, d, x));

/** Day of the year with its fraction (1 = 1 January 0:00 UTC). */
export function dayOfYear(date) {
  const t = +date;
  return 1 + (t - Date.UTC(new Date(t).getUTCFullYear(), 0, 1)) / 86400000;
}

/**
 * Shifts against the reference calendar, in days (positive = later).
 * @param {{ latitude?: number, springAnomaly?: number, autumnAnomaly?: number }} site anomalies: mean temperature of mid-February to
 *   mid-April / September to October minus the long-term mean (K), 0 where unknown
 */
export function seasonShift({ latitude = REFERENCE_LATITUDE, springAnomaly = 0, autumnAnomaly = 0 } = {}) {
  const north = Math.abs(latitude) - REFERENCE_LATITUDE;
  return {
    half: latitude < 0 ? YEAR / 2 : 0,
    spring: clamp(north * 3.6, -40, 45) - clamp(springAnomaly * 4, -13, 13),
    autumn: clamp(north * -1.6, -30, 30) + clamp(autumnAnomaly * 2, -8, 8),
  };
}
const NO_SHIFT = Object.freeze({ half: 0, spring: 0, autumn: 0 });

/**
 * leaf: buds open … leaves full; colour: first … full autumn colour; fall: first leaves drop … bare; tint: strength of the
 * autumn colour (ash and alder drop their leaves green); blossom: visible flowers (start, full, end, over).
 */
const SPECIES = {
  beech: { leaf: [111, 134], colour: [278, 302], fall: [292, 326], tint: 1 },
  oak: { leaf: [113, 140], colour: [286, 314], fall: [303, 338], tint: 0.85 },
  birch: { leaf: [100, 122], colour: [262, 290], fall: [274, 316], tint: 1 },
  maple: { leaf: [104, 126], colour: [270, 294], fall: [282, 318], tint: 1, blossom: [94, 99, 108, 114] },
  lime: { leaf: [108, 130], colour: [262, 288], fall: [276, 312], tint: 0.9 },
  ash: { leaf: [122, 146], colour: [276, 296], fall: [283, 312], tint: 0.3 },
  alder: { leaf: [100, 124], colour: [290, 312], fall: [292, 326], tint: 0.15 },
  poplar: { leaf: [106, 128], colour: [268, 294], fall: [280, 318], tint: 0.9 },
  willow: { leaf: [90, 114], colour: [284, 310], fall: [292, 334], tint: 0.6 },
  larch: { leaf: [92, 116], colour: [288, 310], fall: [304, 334], tint: 1 },
  hawthorn: { leaf: [82, 108], colour: [262, 290], fall: [280, 318], tint: 0.8, blossom: [126, 133, 145, 153] },
  fruit_tree: { leaf: [104, 128], colour: [280, 302], fall: [290, 322], tint: 0.8, blossom: [104, 111, 122, 130] },
  hedge: { leaf: [88, 114], colour: [284, 308], fall: [298, 336], tint: 0.6 },
  dune_shrub: { leaf: [100, 128], colour: [266, 292], fall: [278, 316], tint: 0.8, blossom: [158, 172, 240, 262] },
  broadleaf: { leaf: [106, 130], colour: [274, 300], fall: [287, 322], tint: 0.85 },
};
/** What the deciduous canopy of an area looks like on average. */
const MIX = [['beech', 0.34], ['oak', 0.2], ['birch', 0.14], ['maple', 0.12], ['hedge', 0.1], ['lime', 0.05], ['alder', 0.05]];

/** Day of the reference calendar that a real day corresponds to: spring and autumn shifts, blended over the summer. */
function referenceDay(day, shift) {
  const d = (((day - shift.half) % YEAR) + YEAR) % YEAR;
  return d - shift.spring * (1 - ramp(165, 235, d)) * ramp(20, 60, d) - shift.autumn * ramp(225, 260, d) * (1 - ramp(335, 362, d));
}

/**
 * State of a deciduous species.
 * @param {string} name name in shared/species.json; evergreens and unknown names: full green leaves
 * @param {number} day day of the year
 * @param {object} [shift] seasonShift(…)
 * @param {number} [offset] the single tree's own timing, −1 … 1 (± 6 days)
 * @returns {{ leaves: number, autumn: number, spring: number, blossom: number }} 0 … 1 each
 */
export function speciesState(name, day, shift = NO_SHIFT, offset = 0, out = {}) {
  const s = SPECIES[name];
  if (!s) return Object.assign(out, { leaves: 1, autumn: 0, spring: 0, blossom: 0 });
  const d = referenceDay(day, shift) - offset * 6;
  out.leaves = ramp(s.leaf[0], s.leaf[1], d) * (1 - ramp(s.fall[0], s.fall[1], d));
  // leaves that stay on the twigs in winter keep their brown until the buds open
  out.autumn = s.tint * Math.max(ramp(s.colour[0], s.colour[1], d), 1 - ramp(s.leaf[0] - 14, s.leaf[0] - 2, d));
  out.spring = ramp(s.leaf[0] - 4, s.leaf[0] + 4, d) * (1 - ramp(s.leaf[1] - 4, s.leaf[1] + 32, d));
  out.blossom = s.blossom ? window4(d, ...s.blossom) : 0;
  return out;
}

const single = {};
/**
 * The season as the shared uniforms hold it: the average deciduous canopy and the grass.
 * @param {number} day @param {object} [shift] seasonShift(…)
 * @param {number} [dryness] 0 … 1: parched grass after weeks without rain
 */
export function season(day, shift = NO_SHIFT, dryness = 0, out = {}) {
  out.leaves = out.autumn = out.spring = 0;
  for (const [name, weight] of MIX) {
    speciesState(name, day, shift, 0, single);
    out.leaves += weight * single.leaves;
    out.autumn += weight * single.autumn;
    out.spring += weight * single.spring;
  }
  const d = referenceDay(day, shift);
  // winter grass is dull, May grass lush, summer grass loses some of its green
  const lush = 0.5 + 0.5 * ramp(70, 118, d) - 0.24 * window4(d, 168, 215, 245, 285) - 0.12 * ramp(262, 300, d) - 0.38 * ramp(300, 345, d);
  out.grass = clamp(lush - 0.45 * dryness * window4(d, 120, 160, 250, 290));
  return out;
}

// --- fields -------------------------------------------------------------------------------------------------------------

/**
 * Crop calendars: [day, height of the plants (m), ground cover, green, ripe (gold / brown), bloom, stubble]. Harvest dates
 * agree with the colours in landColors.js.
 */
const CROPS = {
  winter_wheat: [
    [1, 0.05, 0.3, 1, 0, 0, 0], [75, 0.08, 0.5, 1, 0, 0, 0], [100, 0.2, 0.8, 1, 0, 0, 0], [125, 0.45, 1, 1, 0, 0, 0], [148, 0.8, 1, 1, 0, 0, 0], [162, 0.9, 1, 1, 0, 0.3, 0],
    [180, 0.9, 1, 0.75, 0.2, 0, 0], [198, 0.86, 1, 0.05, 0.95, 0, 0], [214, 0.82, 1, 0, 1, 0, 0], [215, 0.12, 0.35, 0, 0, 0, 1], [240, 0.1, 0.3, 0.1, 0, 0, 0.8], [250, 0, 0, 0, 0, 0, 0],
    [292, 0, 0, 1, 0, 0, 0], [312, 0.04, 0.15, 1, 0, 0, 0], [365, 0.05, 0.3, 1, 0, 0, 0],
  ],
  winter_barley: [
    [1, 0.06, 0.4, 1, 0, 0, 0], [70, 0.08, 0.55, 1, 0, 0, 0], [98, 0.25, 0.85, 1, 0, 0, 0], [122, 0.7, 1, 1, 0, 0, 0], [140, 0.95, 1, 0.95, 0, 0.3, 0], [160, 0.92, 1, 0.5, 0.45, 0, 0],
    [176, 0.86, 1, 0, 1, 0, 0], [192, 0.82, 1, 0, 1, 0, 0], [193, 0.12, 0.35, 0, 0, 0, 1], [225, 0.1, 0.3, 0.3, 0, 0, 0.6], [258, 0, 0, 0, 0, 0, 0], [270, 0, 0, 1, 0, 0, 0],
    [290, 0.05, 0.25, 1, 0, 0, 0], [365, 0.06, 0.4, 1, 0, 0, 0],
  ],
  rapeseed: [
    [1, 0.14, 0.8, 0.85, 0, 0, 0], [70, 0.16, 0.85, 0.9, 0, 0, 0], [92, 0.4, 1, 1, 0, 0, 0], [108, 1, 1, 1, 0, 0.1, 0], [116, 1.35, 1, 1, 0, 0.8, 0], [122, 1.45, 1, 1, 0, 1, 0],
    [134, 1.55, 1, 1, 0, 0.9, 0], [144, 1.6, 1, 1, 0, 0.1, 0], [165, 1.6, 1, 0.9, 0.1, 0, 0], [188, 1.55, 1, 0.2, 0.8, 0, 0], [202, 1.5, 1, 0, 1, 0, 0], [203, 0.25, 0.3, 0, 0, 0, 1],
    [230, 0, 0, 0, 0, 0, 0], [240, 0.02, 0.1, 1, 0, 0, 0], [262, 0.1, 0.6, 1, 0, 0, 0], [300, 0.2, 0.95, 1, 0, 0, 0], [365, 0.14, 0.8, 0.85, 0, 0, 0],
  ],
  maize: [
    [1, 0.08, 0.05, 0, 0, 0, 0.5], [95, 0, 0, 0, 0, 0, 0], [130, 0, 0, 1, 0, 0, 0], [142, 0.08, 0.05, 1, 0, 0, 0], [165, 0.45, 0.45, 1, 0, 0, 0], [185, 1.3, 0.9, 1, 0, 0, 0],
    [205, 2.4, 1, 1, 0, 0.4, 0], [218, 2.7, 1, 1, 0, 1, 0], [235, 2.8, 1, 1, 0.05, 0.6, 0], [262, 2.75, 1, 0.65, 0.35, 0.3, 0], [277, 2.7, 0.95, 0.3, 0.7, 0.2, 0],
    [278, 0.18, 0.12, 0, 0, 0, 1], [365, 0.08, 0.05, 0, 0, 0, 0.5],
  ],
  sugar_beet: [
    [1, 0, 0, 0, 0, 0, 0], [105, 0, 0, 1, 0, 0, 0], [122, 0.05, 0.05, 1, 0, 0, 0], [150, 0.22, 0.4, 1, 0, 0, 0], [175, 0.45, 0.95, 1, 0, 0, 0], [235, 0.55, 1, 1, 0, 0, 0],
    [290, 0.5, 0.95, 0.85, 0.1, 0, 0], [300, 0.48, 0.95, 0.8, 0.15, 0, 0], [301, 0, 0, 0, 0, 0, 0.1], [365, 0, 0, 0, 0, 0, 0],
  ],
  potato: [
    [1, 0, 0, 0, 0, 0, 0], [118, 0, 0, 1, 0, 0, 0], [138, 0.08, 0.1, 1, 0, 0, 0], [160, 0.4, 0.7, 1, 0, 0, 0], [172, 0.6, 1, 1, 0, 0.6, 0], [186, 0.65, 1, 1, 0, 0.8, 0],
    [205, 0.6, 1, 0.9, 0.1, 0, 0], [240, 0.4, 0.8, 0.35, 0.6, 0, 0], [262, 0.15, 0.4, 0, 1, 0, 0], [270, 0, 0, 0, 0, 0, 0], [365, 0, 0, 0, 0, 0, 0],
  ],
};
/** Class id of shared/classes.json → calendar; the root crops are beet or potato by the field's id. */
const CROP_OF_CLASS = { 20: 'winter_wheat', 21: 'maize', 22: 'rapeseed', 23: 'sugar_beet', 24: 'winter_barley', 27: 'potato' };
export const cropOfClass = (classId) => CROP_OF_CLASS[classId] ?? null;
export const CROP_NAMES = Object.freeze(Object.keys(CROPS));

const FIELDS = ['height', 'cover', 'green', 'ripe', 'bloom', 'stubble'];

/**
 * State of a field.
 * @param {string} name one of CROP_NAMES
 * @param {number} day day of the year
 * @param {object} [shift] seasonShift(…)
 * @param {number} [offset] the field's own timing, −1 … 1 (± 7 days)
 * @returns {{ height: number, cover: number, green: number, ripe: number, bloom: number, stubble: number }} height in m, the rest 0 … 1;
 *   bare soil where cover and stubble are 0
 */
export function cropState(name, day, shift = NO_SHIFT, offset = 0, out = {}) {
  const table = CROPS[name];
  const d = clamp(referenceDay(day, shift) - offset * 7, 1, 365);
  let i = 1;
  while (i < table.length - 1 && table[i][0] < d) i++;
  const a = table[i - 1];
  const b = table[i];
  const t = clamp((d - a[0]) / (b[0] - a[0]));
  for (let k = 0; k < FIELDS.length; k++) out[FIELDS[k]] = a[k + 1] + (b[k + 1] - a[k + 1]) * t;
  return out;
}

/** Days on which a meadow is mown (silage and hay), the field's own rhythm ± 9 days. */
const CUTS = [139, 180, 224, 276];

/**
 * Grassland that is mown.
 * @returns {{ height: number, green: number, hay: number, dandelion: number }} height (m); hay: cut grass lying on the field;
 *   dandelion: yellow bloom of late April; daysSinceCut
 */
export function meadowState(day, shift = NO_SHIFT, offset = 0, out = {}) {
  const d = referenceDay(day, shift);
  let last = -200;
  for (const cut of CUTS) if (d >= cut + offset * 9) last = cut + offset * 9;
  const since = d - last;
  // regrowth is quick in early summer and slow in autumn
  const vigour = window4(d, 78, 125, 175, 300);
  const grown = last < 0 ? 0.07 + 0.5 * ramp(92, 141, d) : 0.06 + 0.42 * ramp(0, 48, since) * Math.max(0.25, vigour);
  out.height = last < 0 || d < 330 ? grown : Math.min(grown, 0.1);
  out.hay = last < 0 ? 0 : 1 - ramp(1.5, 3.5, since);
  out.green = clamp(0.5 + 0.5 * ramp(75, 115, d) - 0.5 * ramp(300, 345, d)) * (last < 0 ? 1 : 0.72 + 0.28 * ramp(4, 16, since));
  out.dandelion = window4(d, 104, 113, 124, 133) * (last < 0 ? 1 : 0);
  out.daysSinceCut = since;
  return out;
}

// --- wild plants ----------------------------------------------------------------------------------------------------------

/**
 * Bloom and colour of the wild plant communities, 0 … 1 each: heather (purple, August to September), marram (greenness of the
 * dune grass and its flower spikes), glasswort (red in autumn), seaLavender, cottonGrass (white tufts on the bog in May),
 * bluebell / wood anemone carpet, blackthorn (white hedges before the leaves), leaf litter lying fresh on the ground.
 */
export function wildState(day, shift = NO_SHIFT, out = {}) {
  const d = referenceDay(day, shift);
  // blossom of high summer hardly depends on the spring
  const s = (((day - shift.half) % YEAR) + YEAR) % YEAR;
  out.heather = window4(s, 211, 226, 243, 268);
  out.marram = 0.38 + 0.62 * window4(d, 110, 165, 205, 290);
  out.marramSpikes = window4(d, 158, 178, 215, 260);
  out.glasswort = window4(s, 238, 262, 288, 312);
  out.seaLavender = window4(s, 190, 206, 228, 248);
  out.cottonGrass = window4(d, 122, 136, 156, 172);
  out.anemone = window4(d, 78, 90, 108, 122);
  out.blackthorn = window4(d, 84, 92, 103, 112);
  out.reed = 0.12 + 0.88 * window4(d, 125, 160, 255, 300);
  out.litter = d < 100 ? 0.75 - 0.35 * ramp(0, 100, d) : 0.4 * (1 - ramp(100, 190, d)) + ramp(288, 325, d) * 0.85;
  return out;
}
