/** Summit of Kikkebjerg, local metres relative to the pilot hut. */
import { CatmullRomCurve3, Vector3 } from 'three/webgpu';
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

// The trunk lies almost on the sand. From the path the two low forks
// frame a hollow, with a second layer of branches behind it.
function pine(m) {
  const bark = { kind: KIND.carved, color: [0.077, 0.066, 0.055] };
  const dead = { scan: 'wood_planks', color: [0.19, 0.157, 0.112] };
  let seed = 375;
  const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  // Sweep tapering rings along each bough so the elbows stay closed.
  function limb(path, base, tip, sides = 8) {
    const curve = new CatmullRomCurve3(path.map((p) => new Vector3(...p)));
    const n = path.length * 2;
    const { normals, binormals } = curve.computeFrenetFrames(n, false);
    let last;
    for (let i = 0; i <= n; i++) {
      const centre = curve.getPointAt(i / n), r = base + (tip - base) * i / n;
      const ring = Array.from({ length: sides }, (_, j) => {
        const a = j * Math.PI * 2 / sides;
        const normal = normals[i].clone().multiplyScalar(Math.cos(a)).addScaledVector(binormals[i], Math.sin(a));
        return { p: centre.clone().addScaledVector(normal, r * (1 + 0.053 * Math.sin(j * 4 + i))).toArray(), normal: normal.toArray() };
      });
      if (last) for (let j = 0; j < sides; j++) {
        const k = (j + 1) % sides;
        const face = [last[j], last[k], ring[k], ring[j]];
        const u = Math.PI * 2 * base / sides, v = curve.getLength() / n;
        m.face(face.map((p) => p.p), bark, {
          normals: face.map((p) => p.normal),
          uv: [[j * u, (i - 1) * v], [(j + 1) * u, (i - 1) * v], [(j + 1) * u, i * v], [j * u, i * v]],
        });
      }
      last = ring;
    }
    m.face(last.map((v) => v.p), bark);
  }
  const fork = [0.87, 0.34, 0.94];
  const arch = [-0.48, 1.18, 1.08];
  limb([[1.34, -0.41, 0.6], fork, [-0.23, 0.68, 0.97], [-1.52, 0.91, 0.66], [-2.64, 1.37, 0.26], [-3.45, 1.43, 0]], 0.32, 0.092, 12);
  limb([fork, [1.01, 0.92, 0.97], [1.22, 1.67, 1.03], [1.58, 2.26, 0.83], [2.26, 2.56, 0.57]], 0.208, 0.073, 11);
  limb([[-0.06, 0.66, 0.97], arch, [-0.47, 1.82, 1.04], [0.16, 2.22, 0.98], [0.75, 2.24, 0.88], [1.35, 2.03, 0.78]], 0.17, 0.074, 10);
  limb([arch, [-1.18, 1.36, 1.41], [-1.67, 1.62, 1.67], [-2.58, 1.55, 1.81]], 0.083, 0.038);
  limb([fork, [0.6, 0.45, 0.23], [0.11, 0.83, -0.26], [0, 1.93, -0.24], [0.31, 3.26, -0.18]], 0.24, 0.085);
  for (const [x, y, z, dx, dy] of [[0.59, 0.43, 1, -0.42, -0.33], [-0.58, 1.28, 1.19, -0.32, -0.23],
    [-1.05, 0.89, 0.77, 0.31, -0.36], [1.04, 0.87, 0.91, 0.62, 0.23], [1.24, 1.67, 1, 0.48, -0.07]]) {
    const end = [x + dx, y + dy, z + 0.26];
    limb([[x, y, z], [x + dx * 0.42, y + dy * 0.73, z + 0.24], end], 0.057, 0.024, 6);
    m.log(end, [end[0] + dx * 0.041, end[1] + dy * 0.042, end[2]], 0.024, dead);
  }

  for (let i = 0; i < 23; i++) {
    const a = i * 2.4, front = Math.sin(a);
    const at = (r, h, angle = a) => [Math.cos(angle) * r * 1.13, h, Math.sin(angle) * r];
    const radius = 3.3 - (i % 4) * 0.62;
    const high = 3.85 - radius * 0.61 + Math.max(front, 0) * 0.36 + Math.min(front, 0) * 0.87 + rnd() * 0.34;
    const root = front > 0.58 ? [0, 1.93, -0.24] : [0.11, 0.83, -0.26];
    const elbow = at(radius * 0.63, high - 0.43, a - 0.21);
    const end = at(radius, high);
    limb([root, elbow, end], 0.113, 0.029, 6);
    // Fine, bare crooks inside the crown, visible through the fork.
    if (front < 0.16) {
      const twig = at(radius * 0.87, Math.max(0.44, high - 0.68), a + 0.12);
      m.tube([elbow, twig, at(radius, high - 0.54, a + 0.27)], 0.025, bark, 5);
      m.tube([twig, at(radius, high - 0.79, a + 0.07)], 0.015, dead, 5);
    }
    for (let j = 0; j < 6; j++) {
      const p = j % 3 ? end : elbow;
      const q = at(radius + rnd() * 0.92, high + rnd() * 0.7 - 0.17, a + rnd() * 0.86 - 0.43);
      const bend = p.map((c, k) => (c + q[k]) * 0.5 + (k === 1 ? -0.15 : rnd() * 0.28 - 0.14));
      m.tube([p, bend, q], 0.022, bark, 5);
      for (let k = 0; k < 4; k++) m.at(q, rnd() * 6.28, () => {
        const s = 0.92 + rnd() * 0.56, tilt = rnd() * 1.22 - 0.61;
        const spray = [[-s, -0.49 * s, -tilt], [s, -0.49 * s, -tilt], [s, 0.67 * s, tilt], [-s, 0.67 * s, tilt]];
        for (const back of [false, true]) print(m, spray, 512, 512, 512, 512, back);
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
  // Pale patch on the grass south of the steps, facing down the dune.
  m.at([11.08, 15.16, 21.46], 0.39, () => bench(m));
  m.at([34.05, 13.6, 31.7], -0.77, () => pine(m));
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
