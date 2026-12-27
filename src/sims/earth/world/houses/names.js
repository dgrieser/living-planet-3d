/** Named houses on Fanø, from OpenStreetMap contributors (ODbL).
 * The first group already has a name in the building tiles. The others
 * are address points (addr:housename) or a named villa point inside one
 * roof footprint. Keys are the centres of those buildings in the area
 * frame, not the location of the sign. Lettering and placement are inferred. */
import { SIGNS, SIGN_ROWS } from './format.js';
import { cottageAt, cottageNames } from './cottages.js';
import { insideRing } from './parse.js';

const addresses = [
  [88.4, -5331.8, 'Fanø Krogaard'], [23.4, -5360.1, 'Broders Hus'],
  [-597.5, -2913.2, 'Paradisgården'], [-579.9, -3631.1, 'Digegården'],
  [-653.2, -3588.5, 'Farm Søgaard'], [-231.1, -4880.6, 'Møllegården'],
  [-329.4, -4886.5, 'Pilehuset'], [-600.5, -4563.8, 'Bavnegård'],
  [4349.1, 5630.3, 'Bocks Hus'], [3856.2, 5811.2, 'Lærkereden'],
  [3973.4, 5569.3, 'Sognegården'], [3860, 5269.4, 'Mulle'],
  [-2497.3, -3645.6, 'Villa Quisisana'],
];

const names = [
  'Gresteds Hus', 'Sønderho Kro', 'Villa Nina', 'Petit', 'Lottes Hus', 'Dukkehuset',
  'Ba-Rylen', 'Jenle', 'Strandgården', 'Pallas', 'Mormors Hus', 'Kellers Badehotel',
  ...addresses.map(([, , name]) => name),
  ...cottageNames,
];
const atlas = [...SIGNS.fanoe, ...names];
export const signNames = (area) => area === 'fanoe' ? atlas : SIGNS.luebbecke;
export const signColumns = (area) => Math.ceil(signNames(area).length / SIGN_ROWS);

export function houseSign(name, x, z) {
  if (z < -6100) return null; // Esbjerg
  const label = name ?? cottageAt(x, z)?.name ?? addresses.find(([a, b]) => Math.abs(a - x) < 0.2 && Math.abs(b - z) < 0.2)?.[2];
  const index = label ? names.indexOf(label) : -1;
  return index < 0 ? null : index + SIGNS.fanoe.length;
}

/** One clear patch between openings, preferably on the street front.
 * Work in each wall's own (u, v) so the lettering follows the boards. */
export function signPlace(b, look) {
  let best = null;
  for (const wall of b.walls) {
    if (wall.party || wall.width < 1.24 || wall.free < 0.94) continue;
    const windows = wall.grid?.openings ?? [];
    for (const y of [look.floor + 1.54, look.floor + 2.32, b.eave + 0.24, look.floor + 1.28, look.floor + 1.92, look.floor + 2.12]) {
      if (y + 0.23 > wall.top) continue;
      const spans = [[0.27, wall.width - 0.27]];
      for (const o of windows) {
        if (o.y > y + 0.34 || o.y + o.h < y - 0.10) continue;
        const radius = o.w / 2 + 0.18;
        for (let j = spans.length - 1; j >= 0; j--) {
          const [l, r] = spans[j];
          if (o.x - radius >= r || o.x + radius <= l) continue;
          spans.splice(j, 1, [l, o.x - radius], [o.x + radius, r]);
        }
      }
      for (const [l, r] of spans) {
        const x = (l + r) / 2;
        const available = Math.min(1.95, r - l);
        if (available < 0.67) continue;
        const clear = (u, v) => insideRing(wall.ring, u, v) && !wall.holes.some((h) => insideRing(h, u, v));
        // Narrow gables and low cottage eaves need a smaller lettering field.
        let w = available;
        while (w >= 0.67 && ![x - w / 2, x, x + w / 2].every((u) => clear(u, y) && clear(u, y + w / 8 + 0.09))) w -= 0.12;
        if (w < 0.67) continue;
        const score = w + (wall === look.front ? 1 : 0) - Math.abs(y - look.floor - 1.54) * 0.45 - 0.08 * Math.abs(x - wall.width / 2);
        if (!best || score > best.score) best = { wall, x, y, w, score };
      }
    }
  }
  return best;
}
