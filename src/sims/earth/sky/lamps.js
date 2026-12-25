/**
 * Artificial light: every street lamp shines on whatever stands near it. One light object holds all lamps; its node looks up
 * the few that reach a pixel in a grid of cells around the camera, so that every lit material gets real lamp light at a
 * fixed cost, and only at night.
 */
import * as THREE from 'three/webgpu';
import {
  If, cameraViewMatrix, float, floor, int, ivec2, length, max, positionWorld, renderGroup, saturate, smoothstep, texture, uniform, uniformArray, vec4,
} from 'three/tsl';

const CELL = 20; // m
const CELLS = 96;
const PER_CELL = 3;
/** default reach of a lamp (m) */
const REACH = 32;

class LampField extends THREE.Light {
  constructor() {
    super(0xffffff, 1);
    this.isLampField = true;
    this.type = 'LampField';
    this.name = 'street lamps';
  }
}

class LampFieldNode extends THREE.AnalyticLightNode {
  static get type() { return 'LampFieldNode'; }

  setup(builder) {
    const { env, grid, origin, any, colors } = this.light;
    const p = positionWorld;
    If(env.night.mul(any).greaterThan(0.02), () => {
      const q = p.xz.sub(origin).div(CELL).toVar();
      If(q.x.greaterThan(0).and(q.y.greaterThan(0)).and(q.x.lessThan(CELLS)).and(q.y.lessThan(CELLS)), () => {
        const cell = ivec2(floor(q)).toVar();
        for (let k = 0; k < PER_CELL; k++) {
          const lamp = texture(grid).load(ivec2(cell.x.mul(PER_CELL).add(k), cell.y)).toVar();
          If(lamp.w.greaterThan(0), () => {
            // lamp: x, y, z relative to the grid's corner; w = colour index + luminous intensity / 64 kcd
            const to = vec4(lamp.x, lamp.y, lamp.z, 0).xyz.add(vec4(origin.x, 0, origin.y, 0).xyz).sub(p).toVar();
            const d = max(length(to), 0.3).toVar();
            const dir = to.div(d).toVar();
            const index = floor(lamp.w);
            const intensity = lamp.w.sub(index).mul(64);
            // luminaires throw their light down and sideways, hardly above the horizontal
            const cone = smoothstep(-0.12, 0.35, dir.y);
            const fade = saturate(float(1).sub(d.div(REACH)));
            const color = colors.element(int(index)).mul(intensity.mul(cone).mul(fade).mul(fade).div(d.mul(d).add(0.4)).mul(env.exposure).mul(env.night));
            builder.lightsNode.setupDirectLight(builder, this, { lightDirection: cameraViewMatrix.mul(vec4(dir, 0)).xyz, lightColor: color });
          });
        }
      });
    });
  }
}

/** Light colours by index (linear): warm LED, neutral LED, sodium, cool white, lit window. */
const COLORS = [[1, 0.7, 0.4], [1, 0.84, 0.66], [1, 0.52, 0.14], [0.85, 0.95, 1], [1, 0.66, 0.34]];
export const LAMP_COLOR = Object.freeze({ warm: 0, neutral: 1, sodium: 2, cool: 3, window: 4 });

export function createLamps(ctx) {
  const { env, scene } = ctx;
  LampField.registerNode(LampFieldNode);
  const data = new Float32Array(CELLS * PER_CELL * CELLS * 4);
  const grid = new THREE.DataTexture(data, CELLS * PER_CELL, CELLS, THREE.RGBAFormat, THREE.FloatType);
  grid.name = 'lamp grid';
  const light = new LampField();
  Object.assign(light, {
    env, grid, cell: CELL, cells: CELLS, perCell: PER_CELL,
    origin: uniform(new THREE.Vector2()).setGroup(renderGroup),
    any: uniform(0).setGroup(renderGroup),
    colors: uniformArray(COLORS.map((c) => new THREE.Vector3(...c)), 'vec3'),
  });
  scene.add(light);

  /** all lamps in the area frame, in buckets of 160 m */
  const groups = new Map();
  const BUCKET = 160;
  let buckets = new Map();
  let dirty = false;
  const at = new THREE.Vector2(Infinity, Infinity);
  const anchorWas = new THREE.Vector3(Infinity, 0, 0);

  function rebuildBuckets() {
    buckets = new Map();
    for (const list of groups.values()) {
      for (const lamp of list) {
        const key = `${Math.floor(lamp.x / BUCKET)},${Math.floor(lamp.z / BUCKET)}`;
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(lamp);
      }
    }
  }
  /** Fills the grid around the camera; positions are stored relative to its corner. */
  function fill(eye, anchor) {
    const half = (CELLS * CELL) / 2;
    const x0 = Math.floor((eye.x - half) / BUCKET) * BUCKET;
    const z0 = Math.floor((eye.z - half) / BUCKET) * BUCKET;
    at.set(x0, z0);
    data.fill(0);
    const best = new Float32Array(CELLS * CELLS * PER_CELL);
    let count = 0;
    for (let bz = z0 - BUCKET; bz <= z0 + 2 * half; bz += BUCKET) {
      for (let bx = x0 - BUCKET; bx <= x0 + 2 * half; bx += BUCKET) {
        for (const lamp of buckets.get(`${bx / BUCKET},${bz / BUCKET}`) ?? []) {
          const lx = lamp.x - x0;
          const lz = lamp.z - z0;
          const value = (lamp.color ?? 0) + Math.min(0.999, Math.max(0.0005, (lamp.kcd ?? 0.5) / 64));
          count++;
          for (let cz = Math.floor((lz - REACH) / CELL); cz <= Math.floor((lz + REACH) / CELL); cz++) {
            for (let cx = Math.floor((lx - REACH) / CELL); cx <= Math.floor((lx + REACH) / CELL); cx++) {
              if (cx < 0 || cz < 0 || cx >= CELLS || cz >= CELLS) continue;
              const dx = Math.max(0, Math.abs(lx - (cx + 0.5) * CELL) - CELL / 2);
              const dz = Math.max(0, Math.abs(lz - (cz + 0.5) * CELL) - CELL / 2);
              const d2 = dx * dx + dz * dz;
              if (d2 > REACH * REACH) continue;
              let weight = (lamp.kcd ?? 0.5) / (d2 + 30);
              let entry = [lx, lamp.y - anchor.y, lz, value];
              const cell = cz * CELLS + cx;
              // keep the strongest, in order
              for (let k = 0; k < PER_CELL; k++) {
                const o = cell * PER_CELL + k;
                if (weight <= best[o]) continue;
                const old = [data[o * 4], data[o * 4 + 1], data[o * 4 + 2], data[o * 4 + 3]];
                const oldWeight = best[o];
                data.set(entry, o * 4);
                best[o] = weight;
                entry = old;
                weight = oldWeight;
              }
            }
          }
        }
      }
    }
    grid.needsUpdate = true;
    light.any.value = count ? 1 : 0;
  }

  /** mean lamp light around the eye (klux), for the exposure */
  let level = 0;
  function measure(eye) {
    let sum = 0;
    for (let bz = -1; bz <= 1; bz++) {
      for (let bx = -1; bx <= 1; bx++) {
        for (const lamp of buckets.get(`${Math.floor(eye.x / BUCKET) + bx},${Math.floor(eye.z / BUCKET) + bz}`) ?? []) {
          const d2 = (lamp.x - eye.x) ** 2 + (lamp.y - eye.y) ** 2 + (lamp.z - eye.z) ** 2;
          sum += (lamp.kcd ?? 0.5) / (d2 + 900);
        }
      }
    }
    return Math.min(0.0016, sum * 0.7);
  }

  return {
    light,
    get level() { return level; },
    /**
     * Registers lamps under a name (replaces those registered before).
     * @param {string} name
     * @param {{ x, y, z, color?, kcd? }[]} list area frame, y = height of the light source; color = LAMP_COLOR, kcd = luminous
     *   intensity (street lamp ≈ 0.4 … 0.9)
     */
    set(name, list) {
      if (list?.length) groups.set(name, list);
      else groups.delete(name);
      dirty = true;
    },
    update({ eye, anchor, dt }) {
      if (env.night.value > 0) level += (measure(eye) - level) * Math.min(1, dt * 2);
      if (dirty) {
        rebuildBuckets();
        dirty = false;
        at.x = Infinity;
      }
      const half = (CELLS * CELL) / 2;
      if (buckets.size && (Math.abs(at.x + half - eye.x) > BUCKET * 1.2 || Math.abs(at.y + half - eye.z) > BUCKET * 1.2 || !anchorWas.equals(anchor))) {
        fill(eye, anchor);
        anchorWas.copy(anchor);
      }
      light.origin.value.set(at.x === Infinity ? 0 : at.x - anchor.x, at.x === Infinity ? 0 : at.y - anchor.z);
    },
    dispose() { grid.dispose(); },
  };
}
