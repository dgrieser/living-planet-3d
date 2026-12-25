/**
 * Grows a tree from its recipe (species.js): a skeleton of tapering chains and the sprays of leaves on it, packed as the
 * texels the plant shaders read. Runs in a worker.
 *
 * Both lists are ordered so that a prefix of any length is a good coarser version of the whole: sprays evenly spread over the
 * crown, wood by thickness.
 */
const TAU = Math.PI * 2;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));
export const CARD_TEXELS = 3;
export const PATCH_TEXELS = 4;

export function randomOf(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const mix = (a, b, t) => a + (b - a) * t;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const length = (a) => Math.hypot(a[0], a[1], a[2]);
const normalize = (a) => { const l = length(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const lerp3 = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
/** Two unit vectors perpendicular to a direction. */
function basis(d) {
  const u = normalize(cross(d, Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
  return [u, cross(d, u)];
}
const sphere = (rng) => {
  const y = rng() * 2 - 1;
  const a = rng() * TAU;
  const s = Math.sqrt(1 - y * y);
  return [Math.cos(a) * s, y, Math.sin(a) * s];
};

/** Relative crown radius at the relative height t (0 crown base … 1 top). */
function outline(spec, t) {
  if (t <= 0 || t >= 1) return 0;
  return t < spec.wide ? mix(0.25, 1, (t / spec.wide) ** spec.below) : ((1 - t) / (1 - spec.wide)) ** spec.above;
}

// --- crowns by space colonisation (Runions et al. 2007) -------------------------------------------------------------------
function growCrown(spec, rng) {
  const { height, radius } = spec;
  const phase = [rng() * TAU, rng() * TAU];
  const lobes = (a, t) => 1 + spec.asymmetry * (Math.sin(a + phase[0]) * 0.8 + Math.sin(2 * a + phase[1] + t * 4) * 0.6 - 0.3);
  const reach = radius - spec.card * 0.55;
  const y0 = height * spec.base;
  const span = height - spec.card * 0.45 - y0;
  const limit = (p) => {
    const t = (p[1] - y0) / span;
    return outline(spec, t) * reach * lobes(Math.atan2(p[2], p[0]), t);
  };
  // the light the branches grow towards: points in the crown, gathered in clumps near its surface
  const clumps = [];
  for (let i = 0; i < spec.clumps; i++) {
    // golden-angle spread keeps the clumps apart
    const t = clamp((i + 0.5) / spec.clumps + (rng() - 0.5) * 0.12, 0.03, 0.97);
    const a = i * GOLDEN + rng() * 0.8;
    const r = outline(spec, t) * reach * lobes(a, t) * Math.sqrt(mix(0.35, 1, rng())) * 0.92;
    clumps.push({ p: [Math.cos(a) * r, y0 + t * span, Math.sin(a) * r], r: spec.clumpSize * Math.min(radius, span * 0.5) * (0.75 + rng() * 0.6) });
  }
  const volume = Math.PI * reach * reach * span * 0.6;
  const spacing = Math.max(spec.spacing, (volume / 2600) ** (1 / 3));
  const wanted = clamp(Math.round(volume / spacing ** 3), 260, 2600);
  const light = [];
  for (let tries = 0; light.length < wanted && tries < wanted * 30; tries++) {
    let p;
    if (clumps.length && rng() < 0.85) {
      const c = clumps[Math.floor(rng() * clumps.length)];
      p = add(c.p, sphere(rng), c.r * Math.cbrt(rng()));
      p[1] = c.p[1] + (p[1] - c.p[1]) * 0.75;
    } else {
      const t = rng();
      const a = rng() * TAU;
      const r = reach * 1.15 * rng() ** (spec.shell * 0.5);
      p = [Math.cos(a) * r, y0 + t * span, Math.sin(a) * r];
    }
    // beech spreads its leaves in storeys
    if (spec.layers) p[1] = mix(p[1], Math.round(p[1] / spec.layers) * spec.layers + Math.hypot(p[0], p[2]) * -0.05, 0.65);
    if (Math.hypot(p[0], p[2]) < limit(p)) light.push(p);
  }

  const nodes = []; // { p, d, parent, children }
  const push = (p, d, parent) => {
    nodes.push({ p, d, parent, children: [], r: 0, order: 0 });
    if (parent >= 0) nodes[parent].children.push(nodes.length - 1);
    return nodes.length - 1;
  };
  const step = clamp(spacing * 0.5, height / 110, 0.6);
  for (let s = 0; s < spec.stems; s++) {
    const a = (s / spec.stems) * TAU + rng() * 0.8;
    const out = [Math.cos(a), 0, Math.sin(a)];
    const lean = spec.stems > 1 ? spec.lean * (0.6 + rng() * 0.7) : spec.lean * (rng() * 2);
    let p = spec.stems > 1 ? add([0, 0, 0], out, 0.03 + rng() * 0.12) : [0, 0, 0];
    let i = push(p, [0, 1, 0], -1);
    const drift = [rng() * TAU, rng() * TAU];
    const top = height * spec.leader * (spec.stems > 1 ? 0.8 + rng() * 0.25 : 1);
    while (p[1] < top && nodes.length < 700) {
      const h = p[1] / height;
      // leaning stems straighten up; the trunk wanders with long waves
      const tilt = spec.stems > 1 ? lean * (1 - h * 0.9) * 1.6 : lean * (1 - h);
      const w = spec.wiggle * (0.4 + h * 1.6);
      const d = normalize(add([Math.sin(h * 13 + drift[0]) * w, 1, Math.sin(h * 11 + drift[1]) * w], out, tilt));
      p = add(p, d, step);
      i = push(p, d, i);
    }
  }

  const influence = Math.max(spacing * 5, radius * 0.5);
  const kill = spacing * 1.05;
  const nearest = new Int32Array(light.length).fill(-1);
  const distance = new Float64Array(light.length).fill(Infinity);
  const alive = Array.from(light.keys());
  let checked = 0;
  const gnarl = spec.gnarl ?? 0.12;
  for (let round = 0; round < 140 && alive.length && nodes.length < 5200; round++) {
    for (let k = alive.length - 1; k >= 0; k--) {
      const a = alive[k];
      const q = light[a];
      for (let n = checked; n < nodes.length; n++) {
        const p = nodes[n].p;
        const dx = q[0] - p[0], dy = q[1] - p[1], dz = q[2] - p[2];
        // branches rather rise than fall towards the light
        const d = dx * dx + dy * dy * (dy < 0 ? 1.8 : 1) + dz * dz;
        if (d < distance[a]) { distance[a] = d; nearest[a] = n; }
      }
      if (distance[a] < kill * kill) { alive[k] = alive[alive.length - 1]; alive.pop(); }
    }
    checked = nodes.length;
    const pull = new Map();
    for (const a of alive) {
      if (distance[a] > influence * influence * (round < 12 ? 9 : 1)) continue;
      const n = nearest[a];
      const v = normalize(sub(light[a], nodes[n].p));
      const sum = pull.get(n);
      if (sum) { sum[0] += v[0]; sum[1] += v[1]; sum[2] += v[2]; } else pull.set(n, v);
    }
    if (!pull.size) break;
    let grown = 0;
    for (const [n, v] of pull) {
      const node = nodes[n];
      if (node.children.length > 3) continue;
      let d = normalize(v);
      d = add(d, node.d, node.children.length ? spec.inertia * 0.25 : spec.inertia);
      d = add(d, sphere(rng), gnarl);
      d[1] += spec.up;
      d = normalize(d);
      const p = add(node.p, d, step);
      if (node.children.some((c) => length(sub(nodes[c].p, p)) < step * 0.4)) continue;
      push(p, d, n);
      grown++;
    }
    if (!grown) break;
  }

  // pipe model: the cross-section of a branch carries those of its twigs
  let low = 1.4;
  let high = 4;
  const tip = Math.min(0.0045, spec.trunk * 0.08);
  for (let it = 0; it < 18; it++) {
    const e = (low + high) / 2;
    for (const n of nodes) n.r = 0;
    for (let i = nodes.length - 1; i >= 0; i--) {
      const n = nodes[i];
      n.r = n.children.length ? n.r ** (1 / e) : tip;
      if (n.parent >= 0) nodes[n.parent].r += n.r ** e;
    }
    if (nodes[0].r > spec.trunk) low = e; else high = e;
  }
  // smooth the zigzag of the growth steps
  for (let it = 0; it < 2; it++) {
    const old = nodes.map((n) => n.p);
    nodes.forEach((n, i) => {
      if (n.parent < 0 || !n.children.length) return;
      const main = n.children.reduce((a, b) => (nodes[b].r > nodes[a].r ? b : a));
      n.p = lerp3(old[i], lerp3(old[n.parent], old[main], 0.5), 0.5 - gnarl * 0.4);
    });
  }

  // chains: every node goes on with its thickest child
  const chains = [];
  const starts = [];
  nodes.forEach((n, i) => { if (n.parent < 0) starts.push([i, -1]); });
  while (starts.length) {
    const [first, from] = starts.pop();
    const points = [];
    if (from >= 0) points.push({ p: nodes[from].p, r: Math.min(nodes[from].r * 0.85, nodes[first].r * 1.25) });
    let i = first;
    for (;;) {
      const n = nodes[i];
      points.push({ p: n.p, r: n.r });
      if (!n.children.length) break;
      const main = n.children.reduce((a, b) => (nodes[b].r > nodes[a].r ? b : a));
      for (const c of n.children) if (c !== main) starts.push([c, i]);
      i = main;
    }
    chains.push({ points, trunk: from < 0 });
  }

  // sprays on the thin wood
  const cards = [];
  // slender crowns carry their leaves on the sides
  const area = spec.lai * Math.PI * radius * radius * (1 + (0.16 * (height - y0)) / radius);
  const count = Math.round(area / (spec.coverage * spec.card * spec.card));
  const holders = [];
  let total = 0;
  nodes.forEach((n, i) => {
    if (n.parent < 0 || n.r > spec.twig || n.p[1] < y0 * 0.7) return;
    total += n.children.length ? 1 : 2.6;
    holders.push([i, total]);
  });
  let h = 0;
  for (let k = 0; k < count && holders.length; k++) {
    const at = ((k + rng()) / count) * total;
    while (h < holders.length - 1 && holders[h][1] < at) h++;
    const n = nodes[holders[h][0]];
    const end = !n.children.length;
    const p = lerp3(nodes[n.parent].p, n.p, end ? 0.4 + rng() * 0.6 : rng());
    const [u, v] = basis(n.d);
    const azimuth = k * GOLDEN + rng();
    const angle = spec.spread * (end && rng() < 0.4 ? rng() * 0.4 : 0.5 + rng() * 0.7);
    const side = add([u[0] * Math.cos(azimuth), u[1] * Math.cos(azimuth), u[2] * Math.cos(azimuth)], v, Math.sin(azimuth));
    let d = add([n.d[0] * Math.cos(angle), n.d[1] * Math.cos(angle), n.d[2] * Math.cos(angle)], side, Math.sin(angle));
    const radial = normalize([p[0], 0, p[2]]);
    d = add(d, radial, 0.35);
    d[1] += spec.lift - spec.droop * (0.5 + rng() * 0.8);
    d = normalize(d);
    // most sprays sit on twigs too fine to be modelled: they fill the space between the branches
    const reached = add(add(p, d, rng() * spec.fill * spacing), sphere(rng), 0.3 * spec.fill * spacing);
    cards.push(card(spec, rng, reached[1] > y0 * 0.75 ? reached : p, d, 1));
  }

  // dead stubs on the bare trunk of pines
  for (let k = 0; k < (spec.snags ?? 0); k++) {
    const y = height * mix(spec.base * 0.45, spec.base * 1.05, rng());
    const trunk = chains[0].points;
    const at = trunk.find((q) => q.p[1] > y);
    if (!at) continue;
    const a = rng() * TAU;
    const l = 0.4 + rng() * 1.3;
    const d = normalize([Math.cos(a), 0.1 - rng() * 0.4, Math.sin(a)]);
    chains.push({ points: [{ p: at.p, r: 0.022 }, { p: add(at.p, d, l * 0.5), r: 0.016 }, { p: add(at.p, normalize(add(d, [0, -0.25, 0])), l), r: 0.006 }] });
  }
  return { chains, cards };
}

/** A spray of leaves: attached at p, growing along d; `flat` species hold the blades level. */
function card(spec, rng, p, d, scale, roll = null, bare = false) {
  const up = [0, 1, 0];
  let n = sub(up, [d[0] * d[1], d[1] * d[1], d[2] * d[1]]);
  n = length(n) < 0.2 ? basis(d)[0] : normalize(n);
  const side = cross(d, n);
  const turn = roll ?? (rng() + rng() + rng() - 1.5) * (1 - (spec.flat ?? 0.5)) * 2.6;
  n = normalize(add([n[0] * Math.cos(turn), n[1] * Math.cos(turn), n[2] * Math.cos(turn)], side, Math.sin(turn)));
  return { p, d, n, size: spec.card * scale * (0.72 + rng() * 0.5), cell: bare ? 4 : Math.floor(rng() * 4), random: rng() };
}

// --- conifers in tiers ------------------------------------------------------------------------------------------------------
function growTiers(spec, rng) {
  const { height, radius } = spec;
  const chains = [];
  const cards = [];
  const y0 = height * spec.base;
  const drift = [rng() * TAU, rng() * TAU];
  const top = height * (spec.broken ?? 1);
  const trunkAt = (y) => {
    const h = y / height;
    return [Math.sin(h * 7 + drift[0]) * spec.wiggle * height * 0.06 * h, y, Math.sin(h * 6 + drift[1]) * spec.wiggle * height * 0.06 * h];
  };
  const trunkRadius = (y) => Math.max(0.012, spec.trunk * (1 - y / height) ** 0.85);
  const trunk = [];
  for (let i = 0; i <= 26; i++) {
    const y = (i / 26) ** 1.15 * top;
    trunk.push({ p: trunkAt(y), r: trunkRadius(y) });
  }
  chains.push({ points: trunk, trunk: true });

  const branch = (y, azimuth, t, strength) => {
    const lengthOf = outline(spec, t) * radius * strength * (1 - spec.jitter * 0.5 + rng() * spec.jitter);
    if (lengthOf < 0.12) return;
    const e0 = (mix(spec.low, spec.high, t ** 1.3) + (rng() - 0.5) * 14) * (Math.PI / 180);
    const e1 = e0 + (spec.upturn * (1.1 - t) * Math.PI) / 180;
    const dir = [Math.cos(azimuth), 0, Math.sin(azimuth)];
    const start = trunkAt(y);
    const r0 = 0.007 + 0.0085 * lengthOf;
    const points = [{ p: start, r: r0 }];
    const n = Math.max(3, Math.ceil(lengthOf / 0.55));
    const bend = (rng() - 0.5) * 0.5;
    let p = start;
    const spine = [start];
    for (let i = 1; i <= n; i++) {
      const u = i / n;
      const e = mix(e0, e1, u * u) - Math.sin(u * Math.PI) * 0.12 * (1 - t);
      const a = azimuth + bend * u;
      p = add(p, [Math.cos(a) * Math.cos(e), Math.sin(e), Math.sin(a) * Math.cos(e)], lengthOf / n);
      spine.push(p);
      points.push({ p, r: r0 * (1 - u * 0.85) });
    }
    chains.push({ points });
    const onSpine = (s) => {
      const f = clamp(s, 0, 0.9999) * n;
      const i = Math.floor(f);
      return { p: lerp3(spine[i], spine[i + 1], f - i), d: normalize(sub(spine[i + 1], spine[i])) };
    };
    if (spec.bare) {
      if (rng() < 0.8) cards.push(card(spec, rng, onSpine(0.6).p, onSpine(0.6).d, 1.2, null, true));
      return;
    }
    // the needles live where light reaches: outwards from `inner`
    const inner = spec.inner * lengthOf * (0.7 + rng() * 0.6);
    let side = rng() < 0.5 ? 1 : -1;
    for (let s = inner; s < lengthOf; s += spec.step * (0.42 + rng() * 0.25)) {
      const u = s / lengthOf;
      const at = onSpine(u);
      side = -side;
      const lateral = cross(at.d, [0, 1, 0]);
      const open = mix(1.05, 0.55, u) + (rng() - 0.5) * 0.3;
      let d = add([at.d[0] * Math.cos(open), at.d[1] * Math.cos(open), at.d[2] * Math.cos(open)], lateral, side * Math.sin(open));
      const hangs = rng() < spec.hang * (1 - t * 0.8);
      let roll = (rng() - 0.5) * 0.9;
      if (hangs) {
        d = add(d, [0, -1, 0], 0.9 + rng() * 0.9); // the comb of twigs hanging from the branch
        roll = Math.PI / 2 + (rng() - 0.5) * 1.6;
      } else d[1] -= 0.12 + rng() * 0.2;
      cards.push(card(spec, rng, at.p, normalize(d), (hangs ? 1 : 1.1) * mix(1.08, 0.72, u) * mix(1, 0.62, t), roll));
    }
    const end = onSpine(0.94);
    cards.push(card(spec, rng, end.p, normalize(add(end.d, dir, 0.2)), mix(1, 0.7, t), (rng() - 0.5) * 0.6));
  };

  let turn = rng() * TAU;
  for (let y = y0; y < top - 0.3;) {
    const t = (y - y0) / (height - y0);
    const gap = spec.tier * mix(1.1, 0.62, t) * (0.85 + rng() * 0.3);
    const n = Math.max(1, Math.round(spec.perTier + (rng() - 0.5) * 1.6));
    turn += GOLDEN;
    for (let i = 0; i < n; i++) branch(y + (rng() - 0.5) * 0.12, turn + ((i + (rng() - 0.5) * 0.45) / n) * TAU, t, 0.85 + rng() * 0.3);
    if (rng() < spec.between) for (let i = 0; i < 2; i++) branch(y + gap * (0.3 + rng() * 0.4), rng() * TAU, t, 0.55 + rng() * 0.25);
    y += gap;
  }
  if (!spec.broken) {
    for (let i = 0; i < 7; i++) {
      const y = height - 0.25 - i * 0.22;
      const a = i * GOLDEN;
      cards.push(card(spec, rng, trunkAt(y), i ? normalize([Math.cos(a) * 0.6, 0.8, Math.sin(a) * 0.6]) : [0, 1, 0], 0.72));
    }
  }
  // dead twigs below the living crown
  for (let y = y0 * (1 - spec.dead * 2); y < y0 && spec.dead; y += 0.16 + rng() * 0.3) {
    const a = rng() * TAU;
    const l = (0.35 + rng() * 1.2) * (0.5 + (0.6 * y) / y0);
    const d = normalize([Math.cos(a), -0.05 - rng() * 0.45, Math.sin(a)]);
    const p = trunkAt(y);
    chains.push({ points: [{ p, r: 0.011 }, { p: add(p, d, l), r: 0.004 }] });
    if (rng() < 0.55) cards.push(card(spec, rng, add(p, d, l * 0.45), d, 1.1, null, true));
  }
  return { chains, cards };
}

// --- packing ------------------------------------------------------------------------------------------------------------------
const RAYS = 18;
/** Leaf area density of the crown on a coarse grid: occlusion and outward directions of clumps come from it. */
function density(spec, cards) {
  const N = 26;
  const height = spec.height * 1.04;
  const half = Math.max(spec.radius * 1.35, 0.6);
  const cell = [(half * 2) / N, height / N, (half * 2) / N];
  const volume = cell[0] * cell[1] * cell[2];
  const grid = new Float32Array(N * N * N);
  const index = (x, y, z) => (y * N + z) * N + x;
  const toCell = (p) => [(p[0] + half) / cell[0] - 0.5, p[1] / cell[1] - 0.5, (p[2] + half) / cell[2] - 0.5];
  const visit = (p, fn) => {
    const c = toCell(p);
    const i = c.map(Math.floor);
    for (let k = 0; k < 8; k++) {
      const x = i[0] + (k & 1), y = i[1] + ((k >> 1) & 1), z = i[2] + (k >> 2);
      if (x < 0 || y < 0 || z < 0 || x >= N || y >= N || z >= N) continue;
      const w = (1 - Math.abs(c[0] - x)) * (1 - Math.abs(c[1] - y)) * (1 - Math.abs(c[2] - z));
      fn(index(x, y, z), w);
    }
  };
  for (const c of cards) {
    if (c.cell === 4) continue;
    visit(add(c.p, c.d, c.size * 0.5), (i, w) => { grid[i] += (w * c.size * c.size * (spec.coverage ?? 0.3)) / volume; });
  }
  const at = (field, p) => { let s = 0; visit(p, (i, w) => { s += field[i] * w; }); return s; };
  // blurred twice for the shape of the clumps
  let soft = grid;
  for (let it = 0; it < 2; it++) {
    const out = new Float32Array(grid.length);
    for (let y = 0; y < N; y++) {
      for (let z = 0; z < N; z++) {
        for (let x = 0; x < N; x++) {
          let s = soft[index(x, y, z)] * 2;
          let w = 2;
          for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
            const a = x + dx, b = y + dy, c = z + dz;
            w += 1;
            if (a >= 0 && b >= 0 && c >= 0 && a < N && b < N && c < N) s += soft[index(a, b, c)];
          }
          out[index(x, y, z)] = s / w;
        }
      }
    }
    soft = out;
  }
  const rays = [];
  for (let i = 0; i < RAYS; i++) {
    const y = 1 - ((i + 0.5) / RAYS) * 2;
    const a = i * GOLDEN;
    const s = Math.sqrt(1 - y * y);
    rays.push([Math.cos(a) * s, y, Math.sin(a) * s]);
  }
  const stride = Math.max(cell[0], cell[1]) * 1.25;
  /** the field at the nearest cell: enough for rays */
  const near = (x, y, z) => {
    const i = Math.floor((x + half) / cell[0]);
    const j = Math.floor(y / cell[1]);
    const k = Math.floor((z + half) / cell[2]);
    return i < 0 || j < 0 || k < 0 || i >= N || j >= N || k >= N ? -1 : grid[index(i, j, k)];
  };
  return {
    /** share of the light around the direction n that arrives at p through the foliage; the ground below counts as light */
    sky(p, n) {
      let sum = 0;
      let weight = 0;
      for (const d of rays) {
        const w = dot(d, n) * 0.8 + 0.35;
        if (w <= 0) continue;
        let depth = 0;
        for (let s = 0.75; s < 8; s++) {
          const t = s * stride;
          const g = near(p[0] + d[0] * t, p[1] + d[1] * t, p[2] + d[2] * t);
          if (g < 0) break;
          depth += g;
        }
        weight += w;
        sum += w * Math.exp(-depth * stride * 0.42);
      }
      return sum / weight;
    },
    outward(p) {
      const e = 0.9;
      const g = [0, 1, 2].map((k) => {
        const o = [0, 0, 0];
        o[k] = cell[k] * e;
        return (at(soft, sub(p, o)) - at(soft, add(p, o))) / cell[k];
      });
      return g;
    },
  };
}

/** Octahedral coordinates of a unit vector, −1 … 1. */
function oct(v) {
  const s = Math.abs(v[0]) + Math.abs(v[1]) + Math.abs(v[2]);
  let x = v[0] / s;
  let z = v[2] / s;
  if (v[1] < 0) {
    const t = x;
    x = (1 - Math.abs(z)) * (x < 0 ? -1 : 1);
    z = (1 - Math.abs(t)) * (z < 0 ? -1 : 1);
  }
  return [x, z];
}

/** Drops the points of a chain that lie within `tolerance` × radius of the straight line (Douglas–Peucker). */
function thin(points, tolerance, longest) {
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    if (b - a < 2) continue;
    const pa = points[a].p;
    const line = sub(points[b].p, pa);
    const l = length(line) || 1;
    let worst = -1;
    let at = (a + b) >> 1;
    for (let i = a + 1; i < b; i++) {
      const v = sub(points[i].p, pa);
      const k = clamp(dot(v, line) / (l * l), 0, 1);
      const off = length(sub(v, [line[0] * k, line[1] * k, line[2] * k])) + Math.abs(points[i].r - mix(points[a].r, points[b].r, k));
      const error = off / Math.max(tolerance * points[i].r, 0.01);
      if (error > worst) { worst = error; at = i; }
    }
    if (worst > 1 || l > longest) {
      keep[at] = 1;
      stack.push([a, at], [at, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/** Chains → patches of a few quads around a branch, thickest first. */
function wood(chains, spec, field, { tolerance, sides, limit, longest }) {
  const patches = [];
  const tile = 1.4;
  for (const chain of chains) {
    const points = thin(chain.points, tolerance, longest);
    if (chain.trunk) {
      const { p, r } = points[0];
      const next = points[1];
      // into the ground, and rings close to it for the root flare
      points.unshift({ p: [p[0], p[1] - Math.max(0.4, r * 2.5), p[2]], r: r * 1.35 });
      if (tolerance < 1 && next.p[1] > 1.6 && r > 0.07) points.splice(2, 0, ...[0.22, 0.6, 1.3].map((y) => ({ p: lerp3(p, next.p, (y - p[1]) / (next.p[1] - p[1])), r: mix(r, next.r, (y - p[1]) / (next.p[1] - p[1])) })));
    }
    const widest = points[0].r;
    const repeats = clamp(Math.round((TAU * widest) / tile), 1, 6);
    let v = 0;
    const rings = points.map((q, i) => {
      const a = points[Math.max(0, i - 1)].p;
      const b = points[Math.min(points.length - 1, i + 1)].p;
      if (i) v += length(sub(q.p, points[i - 1].p));
      return { p: q.p, r: q.r, d: oct(normalize(sub(b, a))), v };
    });
    for (let i = 0; i + 1 < rings.length; i++) {
      const a = rings[i];
      const b = rings[i + 1];
      const arcs = Math.max(1, Math.min(4, sides(a.r)));
      const n = arcs === 3 ? 2 : arcs;
      const ao = field.sky(lerp3(a.p, b.p, 0.5), [0, 0.3, 0]);
      for (let k = 0; k < n; k++) patches.push({ a, b, code: repeats * 64 + n * 8 + k, ao, order: a.r + (chain.trunk ? 10 : 0) });
    }
  }
  patches.sort((p, q) => q.order - p.order);
  const count = Math.min(patches.length, limit);
  const data = new Float32Array(count * PATCH_TEXELS * 4);
  for (let i = 0; i < count; i++) {
    const { a, b, code, ao } = patches[i];
    data.set([...a.p, a.r, ...b.p, b.r, ...a.d, ...b.d, code, a.v, b.v, ao], i * 16);
  }
  return { data, count };
}

/**
 * @param {object} spec recipe of species.js
 * @param {{ cards: number, wood: number, woodFar: number }} limits
 * @returns {{ height, radius, width, top, cards: Float32Array, cardCount, wood, woodCount, woodFar, woodFarCount }} height and radius as a
 *   survey would measure them; width and top bound everything
 */
export function growTree(spec, seed, limits) {
  const rng = randomOf(seed);
  const { chains, cards } = spec.kind === 'tiers' ? growTiers(spec, rng) : growCrown(spec, rng);
  const field = density(spec, cards);

  // an order in which every beginning covers the whole crown: one spray of every cell of the crown after the other
  const size = Math.max(spec.radius / 4, 0.35);
  const cells = new Map();
  for (const c of cards.sort((a, b) => a.random - b.random)) {
    const key = c.p.map((x) => Math.floor(x / size)).join();
    const rank = cells.get(key) ?? 0;
    cells.set(key, rank + 1);
    c.rank = rank;
    c.key = key;
  }
  for (const c of cards) c.order = (c.rank + c.random) / cells.get(c.key);
  cards.sort((a, b) => a.order - b.order);
  const count = Math.min(cards.length, limits.cards);
  // fewer sprays than grown: larger ones
  const grow = Math.min(1.5, Math.sqrt(cards.length / count));
  const data = new Float32Array(count * CARD_TEXELS * 4);
  const middle = [0, spec.height * mix(spec.base, 1, 0.42), 0];
  let width = 0;
  let top = 0;
  for (let i = 0; i < count; i++) {
    const c = cards[i];
    const s = c.size * grow;
    const center = add(c.p, c.d, s * 0.5);
    const gradient = field.outward(center);
    const strength = length(gradient);
    const radial = normalize([(center[0] - middle[0]) / spec.radius, (center[1] - middle[1]) / (spec.height * 0.5), (center[2] - middle[2]) / spec.radius]);
    const n = normalize(add(add([radial[0] * 0.65, radial[1] * 0.65 + 0.12, radial[2] * 0.65], gradient, strength > 1e-4 ? 0.8 / strength : 0), c.d, 0.15));
    const sky = field.sky(center, n);
    data.set([...c.p, s, ...oct(c.d), ...oct(c.n), ...oct(n), sky, c.cell + Math.min(0.999, c.random)], i * 12);
    const side = cross(c.d, c.n);
    for (const [x, y] of [[-0.45, 0.4], [0.45, 0.4], [0, 1], [-0.3, 0.85], [0.3, 0.85]]) {
      const q = add(add(c.p, c.d, y * s), side, x * s);
      width = Math.max(width, Math.hypot(q[0], q[2]));
      top = Math.max(top, q[1]);
    }
  }
  // the crown radius the instances are scaled by: the widest ring that 97 % of the sprays stay in
  const radii = cards.map((c) => Math.hypot(c.p[0] + c.d[0] * c.size * 0.7, c.p[2] + c.d[2] * c.size * 0.7)).sort((a, b) => a - b);
  const reach = radii[Math.floor(radii.length * 0.96)] ?? spec.radius;
  for (const { points } of chains) {
    for (const { p, r } of points) {
      width = Math.max(width, Math.hypot(p[0], p[2]) + r);
      top = Math.max(top, p[1]);
    }
  }
  const near = wood(chains, spec, field, { tolerance: 0.35, longest: 2.5, limit: limits.wood, sides: (r) => (r > 0.13 ? 4 : r > 0.045 ? 2 : 1) });
  const far = wood(chains, spec, field, { tolerance: 1.6, longest: 9, limit: limits.woodFar, sides: (r) => (r > 0.12 ? 2 : 1) });
  return {
    height: top * 0.985, radius: reach, width, top, cards: data, cardCount: count, grown: cards.length,
    wood: near.data, woodCount: near.count, woodFar: far.data, woodFarCount: far.count,
  };
}
