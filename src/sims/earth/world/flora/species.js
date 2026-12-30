/**
 * The trees and shrubs as growth recipes: every species of shared/species.json has one or more models (open-grown, grown in a
 * closed stand, young …), each with its own habit. Lengths in metres at the model's natural size; an instance scales its model
 * to the surveyed height and crown radius.
 *
 * Crown outline: `base` is the start of the crown as a fraction of the height, `wide` the relative height of the widest part,
 * `below` / `above` the exponents of the outline towards the base and the top (0.5 round, 1 conical). `lai` leaf area per ground area,
 * `coverage` share of its square that the picture of a spray fills, `fill` how far the sprays stand off the modelled wood.
 */
import table from '../../shared/species.json' with { type: 'json' };

/** Edge of the squares in which the trees of a chunk are looked up (m). */
export const BIN = 32;
export const SPECIES = table.species;
export const FLAGS = table.flags;
const idOf = Object.fromEntries(SPECIES.map((s) => [s.name, s.id]));

/** Growth by space colonisation: broadleaved trees, pines, shrubs. */
const crown = {
  kind: 'crown', base: 0.2, wide: 0.4, below: 0.5, above: 0.55, stems: 1, leader: 0.6, wiggle: 0.05, lean: 0.02, clumps: 26, clumpSize: 0.3,
  shell: 0.55, layers: 0, spacing: 1, inertia: 0.5, up: 0.12, spread: 0.85, droop: 0, lift: 0.1, flat: 0.5, card: 0.62, lai: 4, coverage: 0.48, twig: 0.022, fill: 0.9, asymmetry: 0.16,
};
/** Whorled conifers: branches in tiers around a straight trunk. */
const tiers = {
  kind: 'tiers', base: 0.06, wide: 0.12, below: 0.5, above: 0.85, tier: 0.55, perTier: 5.5, between: 0.5, low: -28, high: 38, upturn: 22, inner: 0.22,
  hang: 0.55, card: 0.62, step: 0.3, jitter: 0.2, wiggle: 0.012, dead: 0,
};

const MODELS_OF = {
  beech: [
    { ...crown, habit: 'forest', height: 29, radius: 5, trunk: 0.24, base: 0.46, wide: 0.5, below: 0.7, above: 0.55, leader: 0.78, wiggle: 0.035, clumps: 0, layers: 1.5, up: 0.2, inertia: 0.75, flat: 0.8, lai: 5.2 },
    { ...crown, habit: 'forest', height: 27, radius: 4.6, trunk: 0.2, base: 0.55, wide: 0.55, below: 0.75, above: 0.5, leader: 0.72, wiggle: 0.05, lean: 0.05, clumps: 18, clumpSize: 0.36, layers: 1.3, up: 0.22, inertia: 0.7, flat: 0.8, lai: 4.8 },
    { ...crown, habit: 'open', height: 24, radius: 8.6, trunk: 0.45, base: 0.1, wide: 0.38, below: 0.45, above: 0.55, leader: 0.5, clumps: 40, clumpSize: 0.26, layers: 1.2, up: 0.1, flat: 0.75, lai: 5, spacing: 1.15 },
    { ...crown, habit: 'young', height: 7.5, radius: 2, trunk: 0.05, base: 0.08, wide: 0.35, below: 0.5, above: 0.8, leader: 0.9, clumps: 0, layers: 0.6, up: 0.1, flat: 0.85, card: 0.5, lai: 3.6, spacing: 0.5 },
  ],
  oak: [
    { ...crown, habit: 'open', height: 21, radius: 8.4, trunk: 0.52, base: 0.16, wide: 0.45, below: 0.4, above: 0.5, leader: 0.4, wiggle: 0.12, clumps: 34, clumpSize: 0.24, shell: 0.35, inertia: 0.15, up: 0.04, flat: 0.35, lai: 3.9, spacing: 1.15, gnarl: 0.4 },
    { ...crown, habit: 'forest', height: 26, radius: 5.2, trunk: 0.27, base: 0.48, wide: 0.55, below: 0.6, above: 0.5, leader: 0.68, wiggle: 0.08, clumps: 20, clumpSize: 0.3, shell: 0.4, inertia: 0.2, up: 0.08, flat: 0.35, lai: 3.8, gnarl: 0.35 },
  ],
  spruce: [
    { ...tiers, habit: 'forest', height: 28, radius: 2.9, trunk: 0.2, base: 0.44, wide: 0.14, dead: 0.3, low: -32 },
    { ...tiers, habit: 'forest', height: 26, radius: 2.6, trunk: 0.17, base: 0.52, wide: 0.18, dead: 0.34, low: -24, hang: 0.4, above: 0.75, jitter: 0.28 },
    { ...tiers, habit: 'open', height: 20, radius: 3.6, trunk: 0.21, base: 0.03, wide: 0.08 },
  ],
  scots_pine: [
    { ...crown, habit: 'forest', height: 23, radius: 3.4, trunk: 0.18, base: 0.62, wide: 0.55, below: 0.45, above: 0.45, leader: 0.93, wiggle: 0.04, clumps: 15, clumpSize: 0.3, shell: 0.4, inertia: 0.3, up: 0.02, lift: 0.7, flat: 0.1, spread: 0.7, card: 0.5, coverage: 0.3, lai: 3, spacing: 0.8, twig: 0.018, snags: 8 },
    { ...crown, habit: 'open', height: 16, radius: 4.4, trunk: 0.24, base: 0.34, wide: 0.6, below: 0.5, above: 0.4, leader: 0.8, wiggle: 0.1, lean: 0.07, clumps: 22, clumpSize: 0.24, shell: 0.35, inertia: 0.2, up: 0, lift: 0.7, flat: 0.1, spread: 0.7, card: 0.5, coverage: 0.3, lai: 3.2, spacing: 0.8, twig: 0.018, gnarl: 0.25, snags: 4 },
  ],
  larch: [
    { ...tiers, habit: 'forest', height: 27, radius: 3.4, trunk: 0.2, base: 0.4, wide: 0.2, above: 0.8, tier: 0.7, perTier: 4, between: 0.9, low: -8, high: 28, upturn: 10, hang: 0.75, inner: 0.1, step: 0.42, jitter: 0.32, dead: 0.2, wiggle: 0.025 },
  ],
  birch: [
    { ...crown, habit: 'open', height: 17, radius: 3.5, trunk: 0.14, base: 0.2, wide: 0.35, below: 0.5, above: 0.85, leader: 0.94, wiggle: 0.07, lean: 0.04, clumps: 24, clumpSize: 0.3, shell: 0.5, inertia: 0.65, up: 0.34, droop: 0.95, lift: 0, flat: 0.15, coverage: 0.39, lai: 2.5, spacing: 0.85, twig: 0.014 },
    { ...crown, habit: 'forest', height: 21, radius: 2.9, trunk: 0.12, base: 0.45, wide: 0.45, below: 0.5, above: 0.75, leader: 0.93, wiggle: 0.08, lean: 0.06, clumps: 18, clumpSize: 0.32, shell: 0.5, inertia: 0.65, up: 0.38, droop: 0.8, lift: 0, flat: 0.15, coverage: 0.39, lai: 2.3, spacing: 0.8, twig: 0.014 },
  ],
  ash: [
    { ...crown, habit: 'open', height: 23, radius: 6.4, trunk: 0.32, base: 0.24, wide: 0.55, below: 0.6, above: 0.5, leader: 0.6, clumps: 26, clumpSize: 0.26, shell: 0.4, inertia: 0.5, up: 0.24, lift: 0.25, flat: 0.45, coverage: 0.46, lai: 3.2, spacing: 1.15 },
    { ...crown, habit: 'forest', height: 27, radius: 4.4, trunk: 0.21, base: 0.52, wide: 0.55, below: 0.6, above: 0.5, leader: 0.75, clumps: 16, clumpSize: 0.32, shell: 0.4, inertia: 0.6, up: 0.3, lift: 0.25, flat: 0.45, coverage: 0.46, lai: 3 },
  ],
  maple: [
    { ...crown, habit: 'open', height: 18, radius: 6.2, trunk: 0.29, base: 0.16, wide: 0.42, below: 0.42, above: 0.5, leader: 0.45, clumps: 34, clumpSize: 0.27, inertia: 0.4, up: 0.12, flat: 0.6, coverage: 0.42, lai: 5 },
    { ...crown, habit: 'forest', height: 25, radius: 4.6, trunk: 0.2, base: 0.48, wide: 0.5, below: 0.6, above: 0.5, leader: 0.7, clumps: 18, clumpSize: 0.32, inertia: 0.5, up: 0.18, flat: 0.6, coverage: 0.42, lai: 4.4 },
  ],
  alder: [
    { ...crown, habit: 'any', height: 17, radius: 3.4, trunk: 0.15, base: 0.18, wide: 0.3, below: 0.5, above: 0.8, leader: 0.94, wiggle: 0.04, clumps: 26, clumpSize: 0.28, inertia: 0.5, up: 0.08, flat: 0.45, coverage: 0.46, lai: 3.6, spacing: 0.85 },
  ],
  lime: [
    { ...crown, habit: 'open', height: 19, radius: 5.6, trunk: 0.3, base: 0.15, wide: 0.32, below: 0.42, above: 0.68, leader: 0.6, clumps: 38, clumpSize: 0.24, inertia: 0.45, up: 0.14, droop: 0.2, flat: 0.5, coverage: 0.47, lai: 5.2 },
    { ...crown, habit: 'forest', height: 26, radius: 4.6, trunk: 0.22, base: 0.44, wide: 0.45, below: 0.55, above: 0.6, leader: 0.75, clumps: 20, clumpSize: 0.3, inertia: 0.5, up: 0.2, droop: 0.15, flat: 0.5, coverage: 0.47, lai: 4.6 },
  ],
  poplar: [
    { ...crown, habit: 'column', height: 27, radius: 2.3, trunk: 0.3, base: 0.07, wide: 0.4, below: 0.45, above: 0.7, leader: 0.96, wiggle: 0.015, clumps: 34, clumpSize: 0.5, shell: 0.6, inertia: 0.6, up: 0.85, lift: 0.75, flat: 0.15, coverage: 0.47, lai: 6.5, spacing: 0.85 },
    { ...crown, habit: 'any', height: 26, radius: 6, trunk: 0.36, base: 0.26, wide: 0.5, below: 0.5, above: 0.55, leader: 0.75, clumps: 28, clumpSize: 0.26, inertia: 0.6, up: 0.32, lift: 0.2, flat: 0.2, coverage: 0.47, lai: 3.4, spacing: 1.1 },
  ],
  willow: [
    { ...crown, habit: 'any', height: 14, radius: 5.6, trunk: 0.36, base: 0.15, wide: 0.5, below: 0.4, above: 0.45, leader: 0.36, wiggle: 0.1, lean: 0.08, clumps: 30, clumpSize: 0.25, inertia: 0.45, up: 0.16, droop: 0.6, flat: 0.1, coverage: 0.456, lai: 2.9, spacing: 0.95, twig: 0.016 },
  ],
  hawthorn: [
    { ...crown, habit: 'any', height: 5.2, radius: 2.4, trunk: 0.08, base: 0.12, wide: 0.5, below: 0.4, above: 0.45, stems: 2, leader: 0.4, wiggle: 0.16, clumps: 20, clumpSize: 0.32, inertia: 0.1, up: 0, flat: 0.4, card: 0.42, coverage: 0.42, lai: 4.4, spacing: 0.42, twig: 0.014, gnarl: 0.4 },
  ],
  mountain_pine: [
    { ...crown, habit: 'any', height: 3.4, radius: 2.5, trunk: 0.055, base: 0.05, wide: 0.45, below: 0.25, above: 0.4, stems: 7, leader: 0.62, wiggle: 0.12, lean: 0.75, clumps: 24, clumpSize: 0.3, shell: 0.4, inertia: 0.3, up: 0.2, lift: 0.95, flat: 0.05, spread: 0.65, card: 0.48, coverage: 0.3, lai: 4.2, spacing: 0.42, twig: 0.018 },
    { ...crown, habit: 'any', height: 5, radius: 2.4, trunk: 0.07, base: 0.1, wide: 0.5, below: 0.3, above: 0.45, stems: 4, leader: 0.72, wiggle: 0.12, lean: 0.4, clumps: 22, clumpSize: 0.3, shell: 0.4, inertia: 0.3, up: 0.2, lift: 0.95, flat: 0.05, spread: 0.65, card: 0.48, coverage: 0.3, lai: 4.2, spacing: 0.45, twig: 0.018 },
  ],
  fruit_tree: [
    { ...crown, habit: 'any', height: 5.2, radius: 2.7, trunk: 0.1, base: 0.26, wide: 0.5, below: 0.5, above: 0.45, leader: 0.32, wiggle: 0.12, lean: 0.06, clumps: 20, clumpSize: 0.3, inertia: 0.3, up: 0.16, flat: 0.4, card: 0.46, coverage: 0.46, lai: 3.4, spacing: 0.48, twig: 0.014, gnarl: 0.25 },
  ],
  douglas_fir: [
    { ...tiers, habit: 'any', height: 32, radius: 4, trunk: 0.26, base: 0.3, wide: 0.16, above: 0.75, tier: 0.7, perTier: 5, between: 0.8, low: -24, high: 34, upturn: 26, hang: 0.45, jitter: 0.32, dead: 0.16, card: 0.72, step: 0.36 },
  ],
  dead_snag: [
    { ...tiers, habit: 'any', height: 16, radius: 2.2, trunk: 0.17, base: 0.3, wide: 0.2, above: 0.35, tier: 1.1, perTier: 2.2, between: 0.2, low: -20, high: 5, upturn: 10, hang: 0, jitter: 0.6, bare: true, broken: 0.75, wiggle: 0.02 },
  ],
  hedge: [
    { ...crown, habit: 'any', height: 2.4, radius: 1.2, trunk: 0.03, base: 0.02, wide: 0.5, below: 0.12, above: 0.22, stems: 5, leader: 0.55, wiggle: 0.12, lean: 0.35, clumps: 0, shell: 0.3, inertia: 0.2, up: 0.1, flat: 0.3, card: 0.32, coverage: 0.415, lai: 5.5, spacing: 0.26, twig: 0.012 },
  ],
  dune_shrub: [
    { ...crown, habit: 'any', height: 1.8, radius: 1.5, trunk: 0.025, base: 0.02, wide: 0.45, below: 0.2, above: 0.4, stems: 7, leader: 0.55, wiggle: 0.16, lean: 0.6, clumps: 16, clumpSize: 0.35, shell: 0.3, inertia: 0.2, up: 0.12, lift: 0.4, flat: 0.1, card: 0.42, coverage: 0.456, lai: 3.4, spacing: 0.26, twig: 0.012 },
  ],
  evergreen_shrub: [
    { ...crown, habit: 'any', height: 3, radius: 1.7, trunk: 0.035, base: 0.02, wide: 0.45, below: 0.25, above: 0.42, stems: 5, leader: 0.6, wiggle: 0.1, lean: 0.4, clumps: 18, clumpSize: 0.35, shell: 0.3, inertia: 0.2, up: 0.1, flat: 0.3, card: 0.48, coverage: 0.39, lai: 5, spacing: 0.32, twig: 0.012 },
  ],
};

/** Species that are drawn with the models of another one. */
const SAME_AS = { sitka_spruce: ['spruce'], lodgepole_pine: ['scots_pine'], broadleaf: ['maple', 'lime', 'ash', 'oak'] };

/** @type {{ index: number, species: string, habit: string, spec: object }[]} one entry per model = one layer of the model table */
export const MODELS = [];
const modelsOf = new Map();
for (const [species, list] of Object.entries(MODELS_OF)) {
  modelsOf.set(species, list.map((spec) => {
    const model = { index: MODELS.length, species, habit: spec.habit, spec };
    MODELS.push(model);
    return model;
  }));
}

/**
 * The model for a tree of the inventory.
 * @param {number} species id @param {number} height @param {number} radius metres @param {number} crowding 0 alone … 1 closed stand
 * @param {number} random 0 … 1, stable per tree
 */
export function pickModel(species, height, radius, crowding, random) {
  const name = SPECIES[species]?.name ?? 'broadleaf';
  const alias = SAME_AS[name];
  const from = alias ? alias[Math.floor(random * 97) % alias.length] : name;
  const list = modelsOf.get(from) ?? modelsOf.get('maple');
  if (list.length === 1) return list[0];
  const slim = height / Math.max(1, radius);
  if (from === 'beech' && height < 11) return list.find((m) => m.habit === 'young');
  if (from === 'poplar') return list[slim > 5.5 ? 0 : 1];
  if (from === 'mountain_pine') return list[random < 0.6 ? 0 : 1];
  const forest = crowding + (slim - 4) * 0.12 + (random - 0.5) * 0.25 > 0.5;
  const fitting = list.filter((m) => (m.habit === 'forest') === forest && m.habit !== 'young');
  return fitting.length ? fitting[Math.floor(random * 31) % fitting.length] : list[0];
}

export const speciesId = (name) => idOf[name] ?? 17;

/**
 * Looks by species; colours are linear albedo. `leaf` summer leaves (default: the scanned mean), `through` how much light the leaves
 * let pass, `bark` of the upper trunk and `barkLow` of its foot up to the relative height `barkAt`, `moss` algae on the weather side,
 * `blossom` petals, `flowers` how densely they stand on a spray (1 = all petals, less = single flowers among the leaves),
 * `dry` share of brown leaves that stay on the twigs in winter.
 */
const LOOK = {
  beech: { through: 1.1, bark: [0.2, 0.2, 0.178], barkLow: [0.17, 0.172, 0.142], barkAt: 0.12, moss: 0.5 },
  oak: { through: 0.8, bark: [0.115, 0.103, 0.083], barkLow: [0.1, 0.09, 0.07], barkAt: 0.3, moss: 0.45, dry: 0.035 },
  spruce: { leaf: [0.028, 0.045, 0.019], through: 0.35, bark: [0.135, 0.103, 0.08], barkLow: [0.115, 0.095, 0.08], barkAt: 0.3, moss: 0.3 },
  scots_pine: { leaf: [0.04, 0.062, 0.03], through: 0.4, bark: [0.27, 0.135, 0.07], barkLow: [0.13, 0.1, 0.082], barkAt: 0.42, moss: 0.1 },
  larch: { through: 0.9, bark: [0.17, 0.118, 0.09], barkLow: [0.13, 0.1, 0.082], barkAt: 0.3, moss: 0.2 },
  birch: { through: 1.05, bark: [0.55, 0.53, 0.49], barkLow: [0.16, 0.145, 0.125], barkAt: 0.07, moss: 0.12 },
  ash: { through: 0.95, bark: [0.17, 0.165, 0.135], barkLow: [0.14, 0.135, 0.108], barkAt: 0.3, moss: 0.4 },
  maple: { through: 1, bark: [0.16, 0.145, 0.118], barkLow: [0.135, 0.123, 0.1], barkAt: 0.3, moss: 0.4 },
  alder: { through: 0.75, bark: [0.115, 0.1, 0.085], barkLow: [0.09, 0.08, 0.068], barkAt: 0.3, moss: 0.3 },
  lime: { through: 1.1, bark: [0.13, 0.12, 0.1], barkLow: [0.115, 0.105, 0.086], barkAt: 0.3, moss: 0.35 },
  poplar: { through: 0.85, bark: [0.19, 0.185, 0.155], barkLow: [0.11, 0.102, 0.086], barkAt: 0.3, moss: 0.25 },
  willow: { leaf: [0.092, 0.122, 0.052], through: 0.85, bark: [0.14, 0.12, 0.09], barkLow: [0.115, 0.1, 0.078], barkAt: 0.3, moss: 0.35 },
  hawthorn: { through: 0.8, bark: [0.12, 0.105, 0.085], blossom: [0.72, 0.7, 0.64], moss: 0.3 },
  mountain_pine: { leaf: [0.034, 0.055, 0.026], through: 0.35, bark: [0.11, 0.095, 0.08], moss: 0.15 },
  sitka_spruce: { leaf: [0.036, 0.058, 0.036], through: 0.35, bark: [0.13, 0.108, 0.09], moss: 0.3 },
  lodgepole_pine: { leaf: [0.044, 0.066, 0.026], through: 0.4, bark: [0.16, 0.112, 0.08], barkLow: [0.13, 0.1, 0.08], barkAt: 0.3, moss: 0.1 },
  fruit_tree: { through: 0.9, bark: [0.13, 0.115, 0.1], blossom: [0.78, 0.7, 0.69], moss: 0.4 },
  douglas_fir: { leaf: [0.03, 0.05, 0.024], through: 0.35, bark: [0.13, 0.105, 0.085], barkLow: [0.1, 0.078, 0.062], barkAt: 0.4, moss: 0.3 },
  dead_snag: { bark: [0.24, 0.225, 0.2], through: 0, moss: 0.1 },
  hedge: { through: 0.9, bark: [0.13, 0.12, 0.1], moss: 0.3, dry: 0.55 },
  dune_shrub: { leaf: [0.1, 0.12, 0.066], through: 0.7, bark: [0.13, 0.11, 0.085], blossom: [0.5, 0.05, 0.14], flowers: 0.08, moss: 0.1 },
  evergreen_shrub: { through: 0.5, bark: [0.12, 0.105, 0.085], moss: 0.2 },
  broadleaf: { through: 0.95, bark: [0.15, 0.137, 0.112], barkLow: [0.125, 0.115, 0.093], barkAt: 0.3, moss: 0.4 },
};
export const lookOf = (name) => LOOK[name] ?? LOOK.broadleaf;
