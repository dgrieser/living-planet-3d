import { highDetail } from '../../core/quality.js';
import { villageSigns } from './lettering.js';
import { pilotSheet } from './lodshuset.js';
import { shopSigns } from './shops.js';

export const CANVASES = { village: villageSigns, pilot: pilotSheet, shops: shopSigns };

// GPU dimensions for the WebP sheets, plus a fallback colour if loading fails.
// The ferry's UVs stay in the original 4096 × 2048 layout. Both ships share
// one 24 MiB mipmapped texture, within the 30 MiB hero allowance.
export const SHEETS = {
  coats: { large: [768, 768], small: [384, 384], blank: [194, 145, 105, 255] },
  ferry: { large: [3072, 1536], small: [2048, 1024], blank: [214, 214, 206, 0] },
  danibo: { large: [2048, 1024], small: [1024, 512], blank: [190, 188, 180, 0] },
};

export const paintSize = (name, quality) => highDetail(quality) ? SHEETS[name].large : SHEETS[name].small;
