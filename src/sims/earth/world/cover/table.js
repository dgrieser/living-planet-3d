/**
 * What grows where, through the year (pure JS): for every land-cover class a mixture of plant cards and the measures of the
 * single grass blades. Fields have their own timing: crops use 16 variants by field id, as the ground's colours do.
 */
import classInfo from '../../shared/classes.json';
import { cropOfClass, cropState, meadowState, seasonShift, wildState } from '../../model/phenology.js';

/** A place on the ground draws one of so many slots; empty slots leave gaps. */
export const SLOTS = 32;
export const VARIANTS = 16;
const FIRST_CROP = 20;
const CROPS = 8;
export const ROWS = 64 + CROPS * VARIANTS;
/** texels per slot, and those for the blades at the start of each row */
export const SLOT_TEXELS = 2;
export const ROW_TEXELS = 2;

/** Scan of the same plants from the air: it takes over where the single ones end, and near by when you look down on them. */
export const FROM_ABOVE = { 12: 'tussock', 33: 'tussock', 34: 'tussock', 40: 'heather', 41: 'marram', 42: 'marram', 47: 'tussock', 49: 'tussock' };

export const isField = (cls) => cls >= FIRST_CROP && cls < FIRST_CROP + CROPS;
export const rowOf = (cls, variant) => (isField(cls) ? 64 + (cls - FIRST_CROP) * VARIANTS + variant : cls);

const ramp = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const window4 = (x, a, b, c, d) => ramp(a, b, x) * (1 - ramp(c, d, x));

/** Plants with colours of their own; the others take the colour of the ground they grow on. */
const FLOWERS = new Set([
  'dandelion', 'dandelion_clock', 'daisy', 'clover_white', 'clover_red', 'buttercup', 'wood_anemone', 'cow_parsley', 'sea_lavender', 'thrift', 'sea_aster', 'glasswort', 'poppy', 'cornflower',
  'heather_flower', 'cotton_grass', 'bracken_dead', 'stubble', 'rapeseed', 'bracken', 'male_fern', 'bramble', 'nettle', 'heather', 'crowberry',
]);

/**
 * Mixture of one class: list of [card, share of the slots 0 … 1, height (m, null = as pictured), { own, row, along, stiff, wide }]
 * and blades { height, density 0 … 1, width (mm), curl 0 … 1 }, clump 0 … 1 (bare ground between tussocks), turf 1 = short tufts
 * lie every way and close the ground, 0 = every plant stands; waxy 0 … 1 = grey, stiff leaves that let little light through.
 */
function mixture(cls, variant, day, shift, out) {
  const offset = (variant + 0.5) / VARIANTS * 2 - 1;
  const cover = classInfo.classes[cls]?.cover ?? 'none';
  const cards = out.cards;
  const add = (name, share, height = null, more = {}) => { if (share > 0.004) cards.push([name, share, height, more]); };
  const blades = (height, density, width, curl) => Object.assign(out, { height, density, width, curl });
  const d = day - shift.spring * (day < 200 ? 1 : 0);
  const winter = 1 - window4(d, 85, 125, 285, 330);
  switch (cover) {
    case 'lawn':
      add('lawn_0', 0.4, 0.075); add('lawn_1', 0.38, 0.07);
      add('daisy', 0.05 * window4(d, 75, 105, 250, 300), 0.085); add('dandelion', 0.02 * window4(d, 98, 110, 128, 140), 0.12); add('clover_white', 0.035 * window4(d, 150, 170, 235, 265), 0.09);
      blades(0.05, 1, 2.6, 0.45);
      out.turf = 1;
      break;
    case 'sparse_grass':
      add('lawn_0', 0.14, 0.09); add('lawn_1', 0.12, 0.08); add('dandelion', 0.025 * window4(d, 98, 110, 128, 140), 0.12);
      blades(0.06, 0.18, 2.8, 0.5);
      out.clump = 0.55;
      out.turf = 1;
      break;
    case 'meadow': {
      const m = meadowState(day, shift, offset, {});
      const tall = ramp(0.14, 0.3, m.height);
      add('lawn_0', 0.42 * (1 - tall) + 0.08, Math.min(0.15, m.height * 1.15)); add('lawn_1', 0.42 * (1 - tall) + 0.08, Math.min(0.14, m.height * 1.1));
      add('meadow', 0.36 * tall, m.height * 1.1); add('meadow_seeds', 0.2 * ramp(0.4, 0.52, m.height) * window4(d, 130, 142, 200, 230), m.height * 1.5);
      add('dandelion', 0.17 * m.dandelion * (variant % 3 ? 1 : 0.25), 0.2); add('dandelion_clock', 0.12 * window4(d, 122, 130, 138, 146), 0.24);
      add('buttercup', 0.09 * tall * window4(d, 126, 138, 165, 185), 0.4); add('clover_red', 0.03 * window4(d, 140, 155, 235, 260), 0.17); add('clover_white', 0.05 * window4(d, 150, 170, 240, 265), 0.18);
      if (m.hay > 0.05) add('withered', 0.3 * m.hay, 0.12);
      blades(m.height * 0.9, 1, 3.4, 0.5);
      out.turf = 1;
      break;
    }
    case 'rough_grass': case 'clearing': case 'scrub': {
      const h = 0.22 + 0.4 * window4(d, 100, 160, 300, 350);
      const dry = Math.max(winter, 0.5 * window4(d, 195, 235, 340, 360));
      add('meadow', 0.3 * (1 - winter), h); add('withered', 0.1 + 0.34 * dry, 0.42);
      // fescue, bent and hair-grass: fine heads, some of them reddish brown, some straw
      add('meadow_seeds', 0.13 * window4(d, 145, 165, 330, 360), h * 1.2, { own: 0.62, wide: 0.55 }); add('meadow_seeds', 0.12 * window4(d, 150, 172, 330, 360), h * 0.95, { own: 0.25, wide: 0.5 });
      add('lawn_0', 0.12, 0.14); add('nettle', (cover === 'rough_grass' ? 0.045 : 0.08) * window4(d, 95, 140, 285, 315), 0.85); add('cow_parsley', 0.05 * window4(d, 122, 134, 160, 178), 0.95);
      add('buttercup', 0.03 * window4(d, 126, 138, 165, 185), 0.42); add('clover_red', 0.025 * window4(d, 140, 155, 235, 260), 0.28);
      if (cover !== 'rough_grass') { add('bramble', 0.09, 0.75); add('bracken', 0.05 * window4(d, 130, 155, 265, 285), 0.95); add('bracken_dead', 0.05 * (1 - window4(d, 130, 155, 265, 285)), 0.55); }
      blades(h, 0.75, 3.6, 0.7);
      break;
    }
    case 'garden':
      add('lawn_0', 0.12, 0.09); add('daisy', 0.06 * window4(d, 100, 130, 270, 300), 0.2); add('poppy', 0.03 * window4(d, 145, 160, 200, 220), 0.45); add('cornflower', 0.05 * window4(d, 150, 170, 240, 270), 0.5);
      add('clover_red', 0.06 * window4(d, 140, 160, 250, 280), 0.3); add('male_fern', 0.02 * (1 - winter), 0.42); add('meadow', 0.12 * (1 - winter), 0.24); add('sea_lavender', 0.06 * window4(d, 160, 180, 250, 280), 0.3); add('sea_purslane', 0.12, 0.24); add('clover_white', 0.05 * (1 - winter), 0.14);
      blades(0.06, 0.12, 3, 0.5);
      out.clump = 0.35;
      break;
    case 'cereal': case 'maize': case 'rapeseed': case 'root_crop': {
      const name = cropOfClass(cls);
      const c = cropState(name, day, shift, offset, {});
      const stand = c.cover * (1 - c.stubble);
      if (cover === 'cereal') {
        const small = 1 - ramp(0.2, 0.38, c.height);
        const drill = { row: 0.125, along: 0, stiff: 0.8 };
        add('wheat_young_0', 0.42 * stand * small, Math.max(0.05, c.height * 1.1), drill); add('wheat_young_1', 0.42 * stand * small, Math.max(0.05, c.height * 1.1), drill);
        const ripe = Math.max(c.ripe, 1 - c.green - 0.001 > 0.9 ? 1 : 0);
        add(name === 'winter_barley' ? 'barley_green' : 'wheat_green', 0.72 * stand * (1 - small) * (1 - ripe), c.height * 1.06, { stiff: 0.75 });
        add('wheat_ripe', 0.72 * stand * (1 - small) * ripe, c.height * 1.06, { stiff: 0.75, own: 0.35 });
        add('poppy', 0.012 * window4(d, 148, 160, 190, 200) * (1 - small), c.height * 1.02); add('cornflower', 0.012 * window4(d, 150, 165, 195, 205) * (1 - small), c.height * 1.04);
      } else if (cover === 'maize') {
        const plant = { row: 0.75, along: 0.17, stiff: 0.4, wide: c.height < 1 ? 0.8 : 1 };
        add('maize_0', 0.36 * Math.min(1, c.cover * 1.4) * (1 - c.stubble), Math.max(0.1, c.height), { ...plant, own: 0.15 }); add('maize_1', 0.36 * Math.min(1, c.cover * 1.4) * (1 - c.stubble), Math.max(0.1, c.height * 0.96), { ...plant, own: 0.15 });
        add('lawn_0', 0.03, 0.06);
      } else if (cover === 'rapeseed') {
        const rosette = 1 - ramp(0.3, 0.7, c.height);
        add('beet_1', 0.5 * stand * rosette, Math.max(0.08, c.height * 0.9));
        add('rapeseed', 0.62 * stand * (1 - rosette) * c.bloom, c.height * 1.02, { stiff: 0.6, own: 0.9 });
        add(c.ripe > 0.5 ? 'wheat_ripe' : 'wheat_green', 0.62 * stand * (1 - rosette) * (1 - c.bloom), c.height, { stiff: 0.6, wide: 1.3 });
      } else {
        const plant = { row: 0.45, along: 0.2, stiff: 0.3 };
        add('beet_0', 0.3 * Math.min(1, c.cover * 1.6), Math.max(0.05, c.height), plant); add('beet_1', 0.3 * Math.min(1, c.cover * 1.6), Math.max(0.05, c.height), plant);
      }
      if (c.stubble > 0.05 && cover !== 'root_crop') add('stubble', 0.6 * c.stubble * (cover === 'maize' ? 0.4 : 1), cover === 'maize' ? 0.2 : 0.16, { row: cover === 'maize' ? 0.75 : 0.125, stiff: 0 });
      blades(0, 0, 3, 0);
      break;
    }
    case 'heather': {
      const w = wildState(day, shift, {});
      // wavy hair-grass and moor-grass stand between the heather
      add('heather_flower', 0.4 * w.heather, 0.4, { own: 0.6 }); add('heather', 0.4 * (1 - w.heather) + 0.08, 0.4); add('crowberry', 0.09, 0.24); add('withered', 0.17, 0.44, { own: 0.45 }); add('meadow_seeds', 0.09 * (1 - winter), 0.5); add('meadow', 0.06 * (1 - winter), 0.36);
      blades(0.32, 0.4, 2.2, 0.75);
      break;
    }
    case 'marram': {
      const w = wildState(day, shift, {});
      const green = ramp(0.45, 0.85, w.marram);
      const picture = { own: 0.62 };
      add('marram_0', 0.3 * (0.3 + 0.7 * green), 0.85, picture); add('marram_1', 0.3 * (0.3 + 0.7 * green), 0.78, picture); add('marram_winter', 0.4 * (1 - green) + 0.1, 0.68, picture); add('marram_flower', 0.06 * w.marramSpikes, 1, { own: 0.85 });
      blades(0.7, 0.8, 2.6, 0.95);
      out.clump = 0.36;
      out.waxy = 1;
      break;
    }
    case 'grey_dune':
      // grey hair-grass, sand sedge and fescue; the mats of moss, lichen and crowberry are colours of the ground
      add('withered', 0.3 - 0.17 * (1 - winter), 0.24, { own: 0.45 }); add('meadow', 0.34 * (1 - winter), 0.2);
      add('meadow_seeds', 0.12 * window4(d, 148, 172, 330, 360), 0.38, { own: 0.6, wide: 0.55 }); add('meadow_seeds', 0.08 * window4(d, 145, 165, 330, 360), 0.28, { own: 0.3, wide: 0.5 }); add('marram_1', 0.05, 0.55, { own: 0.6 }); add('marram_winter', 0.03, 0.5, { own: 0.6 }); add('thrift', 0.03 * window4(d, 135, 150, 185, 210), 0.16);
      blades(0.15, 0.8, 1.7, 0.8);
      out.clump = 0.26;
      out.waxy = 0.6;
      break;
    case 'salt_marsh': {
      const w = wildState(day, shift, {});
      add('sea_purslane', 0.14, 0.22); add('sea_lavender', 0.2 * w.seaLavender, 0.3); add('thrift', 0.1 * window4(d, 130, 145, 175, 200), 0.2); add('sea_aster', 0.1 * window4(d, 215, 230, 265, 285), 0.42); add('glasswort', 0.2 * w.glasswort, 0.2, { own: 1 });
      add('meadow', 0.3 * (1 - winter), 0.25); add('withered', 0.1 + 0.2 * winter, 0.26); add('meadow_seeds', 0.08 * (1 - winter), 0.34);
      blades(0.2, 1, 1.9, 0.85);
      out.waxy = 0.6;
      break;
    }
    case 'reed': {
      const w = wildState(day, shift, {});
      const green = ramp(0.3, 0.8, w.reed);
      add('reed_0', 0.2 * green, 2.3, { stiff: 0.9 }); add('reed_1', 0.2 * green, 2.15, { stiff: 0.9 }); add('reed_winter_0', 0.2 * (1 - green) + 0.03, 2.2, { stiff: 0.9 }); add('reed_winter_1', 0.2 * (1 - green) + 0.03, 2, { stiff: 0.9 });
      blades(0, 0, 3, 0);
      break;
    }
    case 'bog': {
      const w = wildState(day, shift, {});
      add('withered', 0.2 + 0.14 * winter, 0.42); add('meadow', 0.2 * (1 - winter), 0.42); add('heather', 0.09, 0.34); add('heather_flower', 0.05 * w.heather, 0.36); add('cotton_grass', 0.3 * w.cottonGrass, 0.46); add('crowberry', 0.06, 0.2);
      blades(0.36, 0.7, 2.4, 0.8);
      out.clump = 0.25;
      break;
    }
    case 'forest_deciduous': {
      const w = wildState(day, shift, {});
      const summer = window4(d, 112, 145, 285, 325);
      add('wood_anemone', 0.34 * w.anemone, 0.16); add('male_fern', 0.04 * summer, 0.5); add('bramble', 0.04 * (0.4 + 0.6 * summer), 0.34, { wide: 1.5 });
      add('lawn_1', 0.05, 0.12, { own: 1 }); add('nettle', 0.03 * summer, 0.5);
      blades(0.14, 0.05, 2.4, 0.8);
      out.clump = 0.78;
      break;
    }
    case 'forest_conifer': {
      const summer = window4(d, 112, 145, 285, 325);
      add('male_fern', 0.06 * summer, 0.5); add('bracken', 0.03 * summer, 0.75); add('bracken_dead', 0.05 * (1 - summer), 0.4); add('bramble', 0.05, 0.34, { wide: 1.5 }); add('crowberry', 0.06, 0.16); add('withered', 0.04, 0.3, { own: 1 });
      add('lawn_0', 0.04, 0.12, { own: 1 });
      blades(0.16, 0.07, 2, 0.8);
      out.clump = 0.7;
      break;
    }
    default:
      blades(0, 0, 3, 0);
  }
  return out;
}

/**
 * @param {Map<string, { index: number, size: number[] }>} cards plant cards by id
 * @returns {{ data: Float32Array, width: number, rows: number, update(day, shift): boolean, tall: Float32Array }}
 */
export function createCoverTable(cards) {
  const width = ROW_TEXELS + SLOTS * SLOT_TEXELS;
  const data = new Float32Array(width * ROWS * 4);
  /** height of the plants by row (m), 0 = nothing grows */
  const tall = new Float32Array(ROWS);
  const state = { cards: [], height: 0, density: 0, width: 3, curl: 0, clump: 0, turf: 0, waxy: 0 };
  let key = '';
  function write(row, cls, variant, day, shift) {
    state.cards.length = 0;
    state.clump = 0;
    state.turf = 0;
    state.waxy = 0;
    mixture(cls, variant, day, shift, state);
    let o = row * width * 4;
    data.fill(0, o, o + width * 4);
    data.set([state.height, state.density, state.width / 1000, state.curl, state.clump, state.turf, state.waxy, FROM_ABOVE[cls] || state.turf ? 1 : 0], o); // (the scan of short turf is a picture from above already)
    o += ROW_TEXELS * 4;
    let slot = 0;
    let carry = 0;
    tall[row] = state.density > 0 ? state.height : 0;
    for (const [name, share, height, { own, row: apart = 0, along = 0, stiff = 1, wide = 1 }] of state.cards) {
      const card = cards.get(name);
      if (!card) continue;
      carry += share * SLOTS;
      const n = Math.min(SLOTS - slot, Math.round(carry));
      carry -= n;
      const scale = height ? height / card.top : 1;
      if (n > 0) tall[row] = Math.max(tall[row], height ?? card.top);
      for (let i = 0; i < n; i++, slot++) {
        // small plants keep a little more of their width than of their height
        data.set([card.index + 1, scale, Math.max(scale, 0.55 * scale + 0.4 * Math.min(1, scale * 2)) * wide, own ?? (FLOWERS.has(name) ? 1 : 0), apart, along, stiff, height ?? card.top], o + slot * SLOT_TEXELS * 4);
      }
    }
  }
  return {
    data, width, rows: ROWS, tall,
    /** @returns {boolean} whether anything was written */
    update(day, shift = seasonShift()) {
      const next = `${Math.round(day)} ${shift.spring.toFixed(0)} ${shift.autumn.toFixed(0)}`;
      if (next === key) return false;
      key = next;
      for (let cls = 0; cls < 64; cls++) {
        if (isField(cls)) for (let v = 0; v < VARIANTS; v++) write(rowOf(cls, v), cls, v, day, shift);
        else write(cls, cls, VARIANTS / 2, day, shift);
      }
      return true;
    },
  };
}
