/** Summit of Kikkebjerg, local metres relative to the pilot hut. */
import { KIND, LAYING } from './kit.js';
import { hut, print } from './lodshuset.js';

export const KIKKEBJERG = { id: 'kikkebjerg', model: 'kikkebjerg', x: -685.38, z: -5699.84, range: 1650 };
const level = 17.49;
const stone = { kind: KIND.paving, laying: LAYING.cast, color: [0.35, 0.334, 0.304] };
const slab = { kind: KIND.paving, laying: LAYING.square, color: [0.334, 0.31, 0.27] };
const white = { color: [0.72, 0.704, 0.67] };
const metal = { kind: KIND.metal, color: [0.14, 0.144, 0.143] };
const wood = { scan: 'wood_planks', color: [0.23, 0.19, 0.146] };
const green = { color: [0.025, 0.079, 0.062] };

export function summitAt(x, z) {
  const u = x - KIKKEBJERG.x, v = z - KIKKEBJERG.z;
  if (u < -7.5 || u > 2.45 || v < -4 || v > 7.3) return -Infinity;
  return level + (Math.abs(u + v * 0.1) < 1.52 && Math.abs(v) < 2.45 ? 0.11 : 0);
}

function signal(m) {
  m.turned([[0.15, -0.4], [0.15, 0.5], [0.086, 0.56], [0.038, 11.6], [0, 11.65]], white);
  m.tube([[-1.85, 6.7, 0], [1.85, 6.7, 0]], 0.032, white);
  m.tube([[0, 6.1, 0], [0, 8.44, 3.2]], 0.046, wood);
  m.tube([[0, 8.44, 3.2], [0, 7.8, 0]], 0.012, metal);
  for (const d of [-1, 1]) {
    m.tube([[0, 9.56, 0], [d * 1.85, 6.7, 0], [d * 1.74, 0.3, 0]], 0.009, metal);
    m.tube([[0, 7.58, 0], [d * 2.25, 0.29, -1.32]], 0.012, metal);
    m.box([d * 2.25 - 0.1, -0.29, -1.43], [d * 2.25 + 0.1, 0.48, -1.23], wood);
    m.tube([[0, 8.44, 3.2], [d * 0.21, 0.48, 0.06]], 0.008, metal);
  }
  m.tube([[0, 11.6, 0], [0, 11.94, 0]], 0.023, metal);
  // Tapering Danish mast pennant.
  for (const flip of [false, true]) for (let i = 0; i < 3; i++) {
    const edge = (j) => [0, 11.43 + j * 0.11, 0];
    m.face([edge(i), edge(i + 1), [1.73, 11.24, 0.24]], i === 1 ? white : { color: [0.48, 0.011, 0.024] }, { flip });
  }
}

function bench(m) {
  for (const d of [-1, 1]) {
    const x = d * 1.04;
    m.box([x - 0.057, -0.25, -0.26], [x + 0.057, 0.67, 0.19], white);
    m.box([x - 0.057, 0.41, 0.18], [x + 0.057, 0.64, 0.27], white, '');
    m.beam([d * 0.84, 0.36, -0.19], [d * 0.84, 0.92, -0.27], 0.062, 0.06, green);
  }
  m.box([-1.01, 0.8, -0.242], [1.01, 0.95, -0.2], green, '');
  for (const z of [-0.16, 0, 0.16]) m.box([-1, 0.395, z - 0.075], [1, 0.44, z + 0.075], green, '');
}

function lookout(m) {
  m.box([-7.5, -0.63, -4], [2.45, 0, 7.3], { ...slab, laying: LAYING.oblong });
  // Pale enamel tops on four concrete stands, the southern one double width.
  for (const [v, w] of [[-1.42, 0.86], [0.08, 0.86], [1.58, 0.86], [3.58, 1.74]]) {
    m.at([-4.35, 0, v], 0, () => {
      m.box([-0.38, 0, -w / 2], [0.38, 0.8, w / 2], stone);
      m.box([-0.411, 0.8, -w / 2 - 0.03], [0.41, 0.84, w / 2 + 0.03], metal);
      print(m, [[-0.4, 0.843, w / 2], [0.4, 0.843, w / 2], [0.4, 0.843, -w / 2], [-0.4, 0.843, -w / 2]], 0, 640, 512, 380);
    });
  }
  print(m, [[-3.98, 0.013, -1.98], [-2.02, 0.013, -1.98], [-2.02, 0.013, -3.94], [-3.98, 0.013, -3.94]], 512, 0, 512, 504);
  m.at([1.98, 0, -3.28], 2.4, () => {
    m.box([-0.36, 0, -0.36], [0.36, 0.09, 0.36], stone);
    m.box([-0.19, 0.07, -0.18], [0.19, 1.12, 0.18], stone);
    m.tube([[0, 0.78, 0.17], [0, 0.78, 0.195]], 0.139, metal, 20);
    const rim = Array.from({ length: 24 }, (_, i) => [0.14 * Math.cos(i * Math.PI / 12), 0.78 + 0.14 * Math.sin(i * Math.PI / 12), 0.196]);
    m.face(rim, { color: [0.105, 0.14, 0.118] });
    for (let i = -3; i <= 3; i++) m.box([-0.08, 0.78 + i * 0.022, 0.196], [0.08, 0.785 + i * 0.022, 0.198], metal);
  });
}

// Crooked, spreading pine on the downhill side of the bend. The main
// forks are open underneath, the needles cluster on the outer shoots.
function pine(m) {
  const bark = { scan: 'wood_planks', color: [0.11, 0.085, 0.063] };
  let seed = 375;
  const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const branch = (p, q, r) => m.tube([p, q], r, bark, r > 0.09 ? 9 : 5);
  for (let i = 0; i < 10; i++) {
    const a = i * 2.4;
    const at = (r, h, angle = a) => [Math.cos(angle) * r, h, Math.sin(angle) * r];
    const spread = 1.84 + rnd() * 1.33;
    const high = 4.4 - spread * 0.88;
    const spine = [at(0.1, -0.45), at(0.46, 0.34), at(spread * 0.45, 0.56 + rnd() * 0.45, a + 0.22),
      at(spread * 0.73, high * 0.62, a - 0.14), at(spread, high)];
    for (let j = 0; j < 4; j++) branch(spine[j], spine[j + 1], 0.218 - j * 0.044);
    for (let j = 0; j < 11; j++) {
      const start = spine[2 + j % 3];
      const end = at(spread + rnd() * 1.3, high + rnd() * 1.35 - 0.35, a + rnd() - 0.5);
      const bend = start.map((v, k) => (v + end[k]) * 0.5 + 0.35 * (rnd() - 0.5));
      branch(start, bend, 0.057);
      branch(bend, end, 0.03);
      for (let k = 0; k < 4; k++) m.at(end, rnd() * 6.28, () => {
        const s = 0.82 + rnd() * 0.62, tilt = rnd() * 1.4 - 0.7;
        const q = [[-s, -0.57 * s, -tilt], [s, -0.57 * s, -tilt], [s, 0.73 * s, tilt], [-s, 0.73 * s, tilt]];
        for (const back of [false, true]) print(m, q, 512, 512, 512, 512, back);
      });
    }
  }
}

export function kikkebjerg(m) {
  m.at([0, level, 0], 0, () => {
    lookout(m);
    m.at([0, 0, 0], -0.1, () => hut(m));
  });
  m.at([2.94, 16.97, 12.77], -0.58, () => signal(m));
  m.at([10.95, 15.55, 11.72], 0.23, () => bench(m));
  m.at([34.05, 13.46, 31.7], 0, () => pine(m));
  // Timber handrail on the south side of the old steps.
  const rail = [];
  for (let i = 0; i <= 7; i++) {
    const t = i / 7, x = 1.85 + t * 9.68, z = 6.94 + t * 7.83;
    const y = 17.49 - 2.17 * t;
    m.tube([[x, y - 0.44, z], [x, y + 0.78, z]], 0.056, wood);
    rail.push([x, y + 0.78, z]);
  }
  m.tube(rail, 0.052, wood, 8);
}
