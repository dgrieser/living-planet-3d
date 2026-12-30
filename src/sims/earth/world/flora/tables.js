/**
 * Tables the plant shaders read: the grown models (one layer each), what the impostors know about them, and per species the
 * colours and the state of the leaves on the shown day. Reading geometry from textures lets one draw call show any mix of species.
 */
import { detailTier } from '../../core/quality.js';
import * as THREE from 'three/webgpu';
import { int, ivec2, texture } from 'three/tsl';
import { createLayerPool } from '../../core/layers.js';
import { speciesState, dayOfYear, seasonShift } from '../../model/phenology.js';
import { MODELS, SPECIES, lookOf } from './species.js';
import { CARD_TEXELS, PATCH_TEXELS } from './grow.js';
import { DEAD_LEAF } from './nodes.js';

/** A tree's own timing in spring and autumn: this many steps between early and late. */
export const TIMINGS = 8;
const STRIDE = 5; // texels per species and timing
const WIDTH = TIMINGS * STRIDE;

const LIMITS = {
  low: { cards: 2560, wood: 420, woodFar: 128 },
  medium: { cards: 4608, wood: 720, woodFar: 176 },
  high: { cards: 9216, wood: 1400, woodFar: 224 },
  ultra: { cards: 10240, wood: 1600, woodFar: 256 },
};

/** The leaves were scanned one by one, fresh and flat: on the tree they are duller, with dust, wax and their paler undersides. */
const onTheTree = ([r, g, b]) => [r * 1.12 + 0.004, g * 0.93 + 0.003, b * 1.12 + 0.005];

const mix3 = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

export function plantLayout(quality) {
  const limits = LIMITS[detailTier(quality)] ?? LIMITS.high;
  const offsets = { cards: 0, wood: limits.cards * CARD_TEXELS, woodFar: limits.cards * CARD_TEXELS + limits.wood * PATCH_TEXELS };
  const size = Math.ceil(Math.sqrt(offsets.woodFar + limits.woodFar * PATCH_TEXELS));
  return { limits, offsets, size, layers: MODELS.length };
}

export function createPlantTables(ctx) {
  const { limits, offsets, size, layers } = plantLayout(ctx.quality);
  const pool = createLayerPool(ctx.renderer, { name: 'plant models', deferred: true, size, layers, type: 'f32', filter: 'nearest' });

  // --- models: size of the box around the grown tree, layer of its impostor
  const infoData = new Float32Array(MODELS.length * 2 * 4);
  const info = new THREE.DataTexture(infoData, 2, MODELS.length, THREE.RGBAFormat, THREE.FloatType);
  info.name = 'plant model sizes';
  info.needsUpdate = true;
  const models = MODELS.map((m) => ({ ...m, ready: false, asked: false, height: m.spec.height, radius: m.spec.radius, cardCount: 0, cardSize: m.spec.card, impostor: -1, fade: 0 }));

  function writeInfo(m) {
    infoData.set([m.width ?? 1, m.top ?? 1, m.impostor, m.height, m.radius, m.spec.base, m.cardCount, m.fade], m.index * 8);
    info.needsUpdate = true;
  }

  for (const model of models) writeInfo(model);

  /** Stores a grown model (worker result). */
  function store(index, grown) {
    const m = models[index];
    const data = new Float32Array(size * size * 4);
    data.set(grown.cards, 0);
    data.set(grown.wood, offsets.wood * 4);
    data.set(grown.woodFar, offsets.woodFar * 4);
    const layer = pool.put([data], index, () => {});
    // layers are handed out in the order of arrival
    Object.assign(m, {
      ready: true, layer, height: grown.height, radius: grown.radius, cardCount: grown.cardCount, woodCount: grown.woodCount, woodFarCount: grown.woodFarCount,
      width: grown.width, top: grown.top,
    });
    writeInfo(m);
  }

  // --- species: layers of the scanned leaves and barks, colours of the day
  const leaves = ctx.materials.get('leaves');
  const bark = ctx.materials.get('bark');
  const sets = ctx.materials.library.sets;
  const speciesData = new Float32Array(WIDTH * SPECIES.length * 4);
  const species = new THREE.DataTexture(speciesData, WIDTH, SPECIES.length, THREE.RGBAFormat, THREE.FloatType);
  species.name = 'plant species';
  const cellIndex = (material, id) => Math.max(0, sets.leaves.materials[material]?.cells?.findIndex((c) => c.id === id) ?? 0);
  const looks = SPECIES.map((s) => {
    const look = lookOf(s.name);
    const from = sets.leaves?.species?.[s.name] ?? { leaves: 'lime', bark: 'oak', bare: 'bare_oak' };
    const material = sets.leaves?.materials[from.leaves] ?? {};
    const twigs = from.bare.startsWith('larch') ? 'larch' : 'bare';
    const leafCells = material.cells?.filter((c) => !/bare$/.test(c.id)).length ?? 4;
    return {
      ...look, name: s.name, deciduous: s.deciduous,
      green: look.leaf ?? onTheTree(material.albedo ?? [0.06, 0.1, 0.03]), seasons: material.seasons ?? {},
      leafCode: leaves.index(from.leaves) * 8 + Math.min(4, leafCells), twigCode: leaves.index(twigs) * 8 + cellIndex(twigs, from.bare), barkLayer: Math.max(0, bark.index(from.bark)),
    };
  });
  let shown = '';
  const state = {};
  /** per species: how full the crown looks, in steps that ask for new impostors */
  const fullness = looks.map(() => '');
  const noShift = seasonShift({ latitude: ctx.area.origin.lat });

  /** Colours and leaves of every species for the date; returns true when something changed. */
  function updateSeason(date) {
    const shift = ctx.modules?.weather?.status?.shift ?? noShift;
    const day = dayOfYear(date);
    const key = `${Math.round(day * 2)}|${shift.spring.toFixed(1)}|${shift.autumn.toFixed(1)}`;
    if (key === shown) return false;
    shown = key;
    looks.forEach((look, row) => {
      for (let k = 0; k < TIMINGS; k++) {
        speciesState(look.name, day, shift, (k / (TIMINGS - 1)) * 2 - 1, state);
        const { spring = look.green, autumn = look.green, dead = look.green } = look.seasons;
        const fresh = mix3(look.green, onTheTree(spring), state.spring * 0.75);
        const turned = mix3(autumn, dead, look.deciduous ? Math.min(1, Math.max(0, 0.85 - state.leaves) * 0.8) : 0);
        // what hangs on after the fall is dead: the distant trees know only these two colours
        const over = look.deciduous ? (1 - Math.min(1, state.leaves * 5)) * (1 - state.spring) : 0;
        const early = mix3(mix3(fresh, turned, Math.min(1, state.autumn * 1.3)), DEAD_LEAF, over);
        const late = mix3(mix3(fresh, turned, Math.max(0, state.autumn * 1.3 - 0.3)), DEAD_LEAF, over);
        const o = (row * WIDTH + k * STRIDE) * 4;
        const dry = look.deciduous && state.leaves < 0.6 ? look.dry ?? 0 : 0;
        speciesData.set([
          ...early, state.leaves,
          ...late, state.blossom,
          look.leafCode, look.twigCode, look.through * (1 - state.autumn * 0.35), dry,
          ...look.bark, look.barkLayer,
          ...(look.barkLow ?? look.bark), look.barkAt ?? 0.1,
        ], o);
        if (k === 3) fullness[row] = `${Math.round(state.leaves * 7)}|${Math.round(state.blossom * 3)}`;
      }
    });
    species.needsUpdate = true;
    return true;
  }

  const at = (tex, width) => (layer, i) => texture(tex).load(ivec2(i.sub(i.div(width).mul(width)), i.div(width))).depth(layer);
  return {
    limits, offsets, models, store, writeInfo, updateSeason, looks, leaves, bark,
    fullness,
    /** texel i of a model's table */
    model: at(pool.texture, size),
    /** k = 0: half width, top (m), impostor layer (−1 none), height; k = 1: radius, crown base, sprays, atlas fade */
    info: (model, k) => texture(info).load(ivec2(int(k), int(model))),
    /**
     * k = 0 / 1: leaf colour of the first / last sprays to turn with the share of leaves / of blossom in w; 2: leaf layer × 8 + cells, twig layer × 8 + cell,
     * light through the leaves, brown leaves in winter; 3: bark, its layer; 4: bark at the foot, relative height of the change
     */
    species: (id, timing, k) => texture(species).load(ivec2(int(timing).mul(STRIDE).add(k), int(id))),
    petals: looks.map((l) => [...(l.blossom ?? [0.75, 0.73, 0.68]), l.flowers ?? 1]),
    moss: looks.map((l) => l.moss ?? 0.2),
    dispose() { pool.dispose(); info.dispose(); species.dispose(); },
  };
}
