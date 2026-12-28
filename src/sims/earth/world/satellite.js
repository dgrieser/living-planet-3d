/**
 * The land around the baked area: what the colours of the satellite's picture mean there (satellite.webp, made by
 * tools/earth-pipeline/steps/satellite_match.py). Gives it the tones of the aerial photo and the seasons of the area, so that the area
 * does not stand out as a square.
 *
 * A cube of 16³ colours over the picture's sRGB colour, worked out for the day on the CPU, and what is left between the two pictures along
 * the border of the area. Both live in rows of the ground's table of land colours (16 texels wide): the ground shader has no texture slot
 * to spare.
 */
import { Vector2, Vector3 } from 'three/webgpu';
import { If, clamp, cos, dot, float, floor, fract, int, ivec2, length, max, min, mix, pow, select, sin, smoothstep, step, texture, uniform, vec2, vec3, renderGroup } from 'three/tsl';
import { tileToLonLat } from '../core/frame.js';
import { DATA_URL } from '../data/sources.js';
import { landColor } from '../model/landColors.js';

const CUBE = 16;
const TOP = 176 / 255; // sRGB value of the last cell
const PLACES = 64; // along each side of the border: north, south, west, east
const BORDER_ROW = CUBE * CUBE;
export const SATELLITE_ROWS = BORDER_ROW + (4 * PLACES) / CUBE;
/** How far the difference found on the border is carried outwards (m), and how far inside the photo begins to lose its sharpness. */
const CARRIED = 3500;
const SOFTENED = 400;
/** Classes that stand for open land with grass and crops, woods, heath and marsh, with their weights. */
const KINDS = {
  fanoe: [[[11, 2], [25, 2], [10, 1], [24, 1]], [[31, 2], [32, 1], [34, 1]], [[40, 2], [47, 1], [42, 1], [12, 1]]],
  luebbecke: [[[20, 3], [24, 2], [21, 2], [11, 2], [25, 1]], [[30, 2], [32, 1], [31, 1]], [[12, 1], [49, 1]]],
};

/** What grows on the fields around: class and share. One colour for all of them would look like a steppe next to the area's own fields. */
const CROPS = {
  fanoe: [[24, 0.28], [11, 0.2], [25, 0.2], [20, 0.16], [21, 0.12], [23, 0.04]],
  luebbecke: [[20, 0.3], [21, 0.22], [24, 0.18], [11, 0.12], [22, 0.08], [25, 0.06], [23, 0.04]],
};
/** Green share of the cube from which on a place is a field: Fanø itself has few of them. */
const FIELD_SHARE = { fanoe: [0.28, 0.5], luebbecke: [0.62, 0.86] };

/** @param {THREE.DataTexture} table 16 texels wide; `SATELLITE_ROWS` rows from `row` on are used @param {() => void} changed the data have arrived */
export function createSatelliteMatch({ areaId, area, frame }, table, row, changed) {
  const ready = uniform(0).setGroup(renderGroup);
  /** mean colour of the open land today */
  const open = uniform(new Vector3(1, 1, 1)).setGroup(renderGroup);
  // the baked area in its own frame; its sides are straight and square to a few metres
  const corner = (x, y) => frame.fromLonLat(...tileToLonLat(x, y, 13));
  const { x0, x1, y0, y1 } = area.tiles13;
  const [nw, se] = [corner(x0, y0), corner(x1 + 1, y1 + 1)];
  const [ne, sw] = [corner(x1 + 1, y0), corner(x0, y1 + 1)];
  const low = uniform(new Vector2((nw[0] + sw[0]) / 2, (nw[2] + ne[2]) / 2)).setGroup(renderGroup);
  const high = uniform(new Vector2((ne[0] + se[0]) / 2, (sw[2] + se[2]) / 2)).setGroup(renderGroup);
  let border = null; // rgba for every place on the border
  let source = null; // colour on the aerial photo (linear) and shares of the three kinds, 6 values a cell; red, blue, green

  (async () => {
    const res = await fetch(`${DATA_URL}${areaId}/satellite.webp`);
    if (!res.ok || (res.headers.get('content-type') ?? '').includes('html')) return;
    const image = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    if (image.width !== CUBE * CUBE || image.height !== CUBE * 2 + 1) { image.close(); return; }
    const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d');
    ctx.drawImage(image, 0, 0);
    image.close();
    const { data } = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
    const linear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const cells = CUBE ** 3;
    source = new Float32Array(cells * 6);
    for (let i = 0; i < cells; i++) {
      for (let c = 0; c < 3; c++) {
        source[i * 6 + c] = linear(data[i * 4 + c] / 255);
        source[i * 6 + 3 + c] = data[(cells + i) * 4 + c] / 255;
      }
    }
    border = Float32Array.from(data.subarray(cells * 8, cells * 8 + PLACES * 16), (v) => v / 128);
    changed();
  })().catch(() => {});

  /** Colour factor on one side of the border, at 0 … 1 along it. */
  const along = (side, at) => {
    const t = clamp(at, 0, 1).mul(PLACES - 1).toVar();
    const i = floor(t.min(PLACES - 1.001)).toVar();
    const tap = (n) => {
      const k = int(i).add(side * PLACES + n).toVar();
      return texture(table).load(ivec2(k.mod(CUBE), k.div(CUBE).add(row + BORDER_ROW))).rgb;
    };
    return mix(tap(0), tap(1), t.sub(i));
  };

  /** 1 on the border and outside, falling to 0 `width` metres inside it. */
  const rim = (at, width) => {
    const sides = min(at.sub(low), high.sub(at));
    return smoothstep(width, 0, min(sides.x, sides.y));
  };

  return {
    ready,
    /** Mip levels to give away just inside the border (for tiles of the area only): the satellite sees ten metres, the aerial photo single tiles. @param {Node<vec2>} at area frame (xz, m) @param {Node<float>} distance to the camera */
    softer: (at, distance) => rim(at, SOFTENED).mul(smoothstep(600, 1800, distance)).mul(1.4),
    rim,
    /** What the satellite's picture lacks at a place outside, as a factor: the difference on the border, less and less of it further out. */
    correction(at) {
      const factor = vec3(1).toVar();
      const nearest = clamp(at, low, high).toVar();
      const away = at.sub(nearest).toVar();
      const far = length(away).toVar();
      If(far.greaterThan(0.01).and(far.lessThan(CARRIED)), () => {
        const share = nearest.sub(low).div(high.sub(low)).toVar();
        const northSouth = select(away.y.lessThan(0), along(0, share.x), along(1, share.x));
        const westEast = select(away.x.lessThan(0), along(2, share.y), along(3, share.y));
        const w = away.mul(away).div(far.mul(far)).toVar();
        factor.assign(mix(vec3(1), westEast.mul(w.x).add(northSouth.mul(w.y)), smoothstep(CARRIED, 0, far)));
      });
      return factor;
    },
    /** The land's colour (linear) for a colour of the satellite's picture (linear) at p (area frame, xz, m). @param {Node<float>} footprint size of a pixel there (m) */
    colorOf(photo, p, footprint) {
      const coded = select(photo.lessThan(vec3(0.0031308)), photo.mul(12.92), pow(photo.max(1e-5), vec3(1 / 2.4)).mul(1.055).sub(0.055));
      const at = clamp(coded.div(TOP), 0, 1).mul(CUBE - 1).toVar();
      const cell = floor(at.min(CUBE - 1.001)).toVar();
      const f = at.sub(cell).toVar();
      const tap = (r, g, b) => texture(table).load(ivec2(int(cell.x.add(r)), int(cell.y.add(g).mul(CUBE).add(cell.z.add(b)).add(row))));
      const plane = (b) => mix(mix(tap(0, 0, b), tap(1, 0, b), f.x), mix(tap(0, 1, b), tap(1, 1, b), f.x), f.y);
      const found = mix(plane(0), plane(1), f.z).toVar();
      // fields: blocks of about a kilometre with their own direction, in them strips with crops of their own
      const strength = smoothstep(...FIELD_SHARE[areaId], found.w).mul(smoothstep(90, 35, footprint)).toVar();
      // towns are grey and not dark; the houses that stand in them inside the area are roofs and gardens here, too small for the satellite
      const top = max(coded.r, max(coded.g, coded.b)).toVar();
      const grey = top.sub(min(coded.r, min(coded.g, coded.b))).div(top.max(0.01));
      const town = smoothstep(0.42, 0.3, grey).mul(smoothstep(0.2, 0.27, top)).mul(smoothstep(0.7, 0.55, top)).mul(smoothstep(22, 7, footprint)).toVar();
      const color = found.rgb.toVar();
      If(max(strength, town).greaterThan(0.01), () => {
        const random = (v) => fract(sin(vec2(dot(v, vec2(12.71, 31.17)), dot(v, vec2(26.95, 18.33)))).mul(4375.8545));
        const bent = p.add(sin(p.yx.div(vec2(410, 530))).mul(70)).toVar();
        const block = floor(bent.div(vec2(1150, 980))).toVar();
        const turn = random(block).x.mul(1.2).sub(0.6).toVar();
        const q = vec2(bent.x.mul(cos(turn)).sub(bent.y.mul(sin(turn))), bent.x.mul(sin(turn)).add(bent.y.mul(cos(turn)))).toVar();
        const plot = random(floor(q.div(vec2(17, 13)))).toVar();
        const roof = mix(select(plot.y.lessThan(0.3), vec3(1.5, 1.05, 0.95), vec3(1.2, 1.24, 1.36)), vec3(1.75, 1.75, 1.75), step(0.93, plot.y));
        color.mulAssign(mix(vec3(1), mix(vec3(0.72, 0.86, 0.66), roof, step(0.6, plot.x)), town.mul(0.85)));
        const lane = floor(q.x.div(random(block.add(7)).x.mul(110).add(130))).toVar();
        const cell = vec2(lane, floor(q.y.div(random(vec2(lane, block.y)).x.mul(260).add(200)).add(random(vec2(block.x, lane)).y))).add(block.mul(17));
        const h = random(cell).toVar();
        let sum = 0;
        let crop = float(CROPS[areaId][0][0]);
        for (const [id, share] of CROPS[areaId]) {
          crop = select(h.x.greaterThan(sum), float(id), crop);
          sum += share;
        }
        const season = texture(table).load(ivec2(int(h.y.mul(15.99)), int(crop))).rgb;
        color.mulAssign(mix(vec3(1), season.div(open), strength.mul(0.8)));
      });
      return color;
    },
    /** Writes the colours of a day into the table. @param {THREE.Vector3[]} reference mean colour of every class on the aerial photo */
    refresh(day, reference) {
      if (!source) return;
      const c = [];
      // season's colour ÷ colour on the aerial photo, for each kind of land
      const seasons = KINDS[areaId].map((kind, k) => {
        const now = new Vector3();
        const photo = new Vector3();
        for (const [id, weight] of kind) {
          landColor(id, day, 0.5, areaId, c);
          now.add(new Vector3(c[0], c[1], c[2]).multiplyScalar(weight));
          photo.addScaledVector(reference[id], weight);
        }
        if (k === 0) open.value.copy(now).divideScalar(kind.reduce((sum, [, weight]) => sum + weight, 0));
        return now.divide(photo).clampScalar(0.2, 4).toArray();
      });
      const out = table.image.data;
      for (let i = 0; i < CUBE ** 3; i++) {
        const [a, b, d] = [source[i * 6 + 3], source[i * 6 + 4], source[i * 6 + 5]];
        const rest = Math.max(0, 1 - a - b - d);
        for (let k = 0; k < 3; k++) out[(row * CUBE + i) * 4 + k] = source[i * 6 + k] * (a * seasons[0][k] + b * seasons[1][k] + d * seasons[2][k] + rest);
        out[(row * CUBE + i) * 4 + 3] = a;
      }
      out.set(border, (row + BORDER_ROW) * CUBE * 4);
      ready.value = 1;
    },
  };
}
