/**
 * Kites over the beach at Rindby, as nearly every summer photo of it shows them: deltas, foils, octopuses, rings and turning
 * windsocks in all colours. One draw. They fly by day from spring to autumn, in a fair breeze and without rain; else they are taken in.
 */
import * as THREE from 'three/webgpu';
import {
  Fn, If, attribute, cos, dot, float, mix, normalize, positionGeometry, renderGroup, saturate, sin, smoothstep, transformNormalToView, uniform, varyingProperty, vec2, vec3,
} from 'three/tsl';

/** middle of the field of kites in the area frame (m), on sand that stays dry at high tide, and the direction of the beach there */
const PLACE = { x: -2930, z: -3280 };
const BEACH = [0.585, 0.811];
const RANGE = 3500;
/** what a vertex belongs to */
const [CLOTH, LINE, TUBE] = [0, 1, 2];

const RED = [0.55, 0.018, 0.02];
const ORANGE = [0.72, 0.2, 0.012];
const YELLOW = [0.76, 0.54, 0.02];
const GREEN = [0.03, 0.3, 0.05];
const BLUE = [0.018, 0.075, 0.42];
const PURPLE = [0.16, 0.03, 0.3];
const CYAN = [0.02, 0.34, 0.5];
const PINK = [0.66, 0.12, 0.3];
const BLACK = [0.014, 0.014, 0.016];
const WHITE = [0.72, 0.72, 0.7];
const RAINBOW = [RED, ORANGE, YELLOW, GREEN, CYAN, BLUE, PURPLE, PINK];

const random = (i) => { const s = Math.sin(i * 127.1 + 11.7) * 43758.5453; return s - Math.floor(s); };

/** Collects triangles. A point is [across, along the kite from its nose, out of its plane, down the wind behind it = 0, how far it waves = 0]. */
class Cloth {
  constructor() { Object.assign(this, { position: [], normal: [], tail: [], at: [], line: [], color: [], pegs: [] }); }

  /** kite the next faces belong to: place of its peg, random number, length and elevation (rad) of the line */
  kite(at, seed, length, elevation) {
    this.now = { at: [at[0], 0, at[1], seed], length, elevation };
    this.pegs.push({ x: PLACE.x + at[0], z: PLACE.z + at[1], from: this.at.length / 4, y: 0 });
  }

  face(points, color, { part = CLOTH, spin = 0, normal = () => [0, 0, 1] } = {}) {
    for (let i = 2; i < points.length; i++) {
      for (const p of [points[0], points[i - 1], points[i]]) {
        this.position.push(p[0], p[1], p[2]);
        this.normal.push(...normal(p));
        this.tail.push(p[3] ?? 0, p[4] ?? 0);
        this.at.push(...this.now.at);
        this.line.push(this.now.length, this.now.elevation, part, spin);
        this.color.push(...color);
      }
    }
  }

  /** the line down to its peg */
  string() {
    const n = 12;
    for (let i = 0; i < n; i++) this.face([[-1, i / n, 0], [1, i / n, 0], [1, (i + 1) / n, 0], [-1, (i + 1) / n, 0]], [0.3, 0.3, 0.3], { part: LINE });
  }

  /** a ribbon that streams behind the point (x, y, z) */
  ribbon(x, y, z, width, length, colors, wave = 1) {
    const n = Math.max(6, Math.round(length * 1.2));
    for (let i = 0; i < n; i++) {
      const [a, b] = [i / n, (i + 1) / n];
      const w = (t) => (width / 2) * (1 - 0.7 * t);
      this.face([[x - w(a), y, z, a * length, a * wave], [x + w(a), y, z, a * length, a * wave], [x + w(b), y, z, b * length, b * wave], [x - w(b), y, z, b * length, b * wave]], colors[Math.floor((i * colors.length) / n)]);
    }
  }

  delta(span, colors, tails) {
    const n = 4;
    const edge = (t, s) => [s * t * span * 0.5, t * span * 0.42, t * span * 0.07];
    const rear = (t, s) => [s * t * span * 0.5, span * (0.36 + 0.06 * t), t * span * 0.07];
    for (const s of [-1, 1]) for (let i = 0; i < n; i++) this.face([edge(i / n, s), rear(i / n, s), rear((i + 1) / n, s), edge((i + 1) / n, s)], colors[i % colors.length]);
    this.face([[0, span * 0.08, 0], [0, span * 0.3, 0], [0, span * 0.2, -span * 0.12]], colors[0], { normal: () => [1, 0, 0] });
    for (let i = 0; i < tails; i++) this.ribbon((i - (tails - 1) / 2) * span * 0.16, span * 0.37, 0, span * 0.05, span * 2.6, [colors[i % colors.length]], 1);
  }

  foil(span, colors) {
    const n = 10;
    const chord = span * 0.42;
    const arch = (t) => -((t - 0.5) ** 2) * span * 0.9;
    for (let i = 0; i < n; i++) {
      const [a, b] = [i / n, (i + 1) / n];
      const [x, X] = [(a - 0.5) * span, (b - 0.5) * span];
      const paint = colors[Math.min(i, n - 1 - i) % colors.length];
      const steep = (a + b - 1) * 0.9;
      const normal = () => { const k = Math.hypot(steep, 1); return [steep / k, 0, 1 / k]; };
      this.face([[x, 0, arch(a)], [x, chord, arch(a)], [X, chord, arch(b)], [X, 0, arch(b)]], paint, { normal });
      this.face([[x, 0, arch(a)], [X, 0, arch(b)], [X, chord * 0.06, arch(b) + chord * 0.17], [x, chord * 0.06, arch(a) + chord * 0.17]], BLACK, { normal: () => [0, -1, 0] });
      this.face([[x, chord * 0.06, arch(a) + chord * 0.17], [x, chord, arch(a)], [X, chord, arch(b)], [X, chord * 0.06, arch(b) + chord * 0.17]], paint, { normal });
    }
    for (const s of [-1, 1]) this.ribbon(s * span * 0.3, chord, arch(0.8), span * 0.05, span * 2.2, [colors[0], colors[1 % colors.length]], 0.8);
  }

  octopus(size, color, arms) {
    const n = 14;
    const rim = [];
    for (let i = 0; i <= n; i++) { const a = Math.PI + (i / n) * Math.PI; rim.push([Math.cos(a) * size * 0.5, size * 0.6 + Math.sin(a) * size * 0.6, 0]); }
    for (let i = 0; i < n; i++) this.face([[0, size * 0.55, size * 0.3], rim[i], rim[i + 1]], color, { normal: (p) => { const k = Math.hypot(p[0], size * 0.4); return [p[0] / k, 0, (size * 0.4) / k]; } });
    for (const s of [-1, 1]) this.face(Array.from({ length: 10 }, (_, i) => [s * size * 0.17 + Math.cos(i * 0.628) * size * 0.08, size * 0.4 + Math.sin(i * 0.628) * size * 0.1, -0.03]), WHITE);
    for (let i = 0; i < 8; i++) this.ribbon((i / 7 - 0.5) * size * 0.9, size * 0.6, 0, size * 0.13, size * 5.5, arms, 1.5);
  }

  diamond(size, colors) {
    const [top, bottom, left, right, middle] = [[0, 0, 0], [0, size * 1.3, 0], [-size / 2, size * 0.4, 0.1 * size], [size / 2, size * 0.4, 0.1 * size], [0, size * 0.4, 0]];
    [[top, left, middle], [top, middle, right], [left, bottom, middle], [middle, bottom, right]].forEach((f, i) => this.face(f, colors[i % colors.length]));
    this.ribbon(0, size * 1.3, 0, size * 0.09, size * 7, [colors[0], WHITE, colors[1 % colors.length], WHITE, colors[0], WHITE], 1.2);
  }

  /** A cone of striped cloth that fills with wind and turns, or, short, a ring. */
  sock(radius, length, end, spin, streamers = 0) {
    const [n, rows] = [16, Math.max(1, Math.round(length / 0.9))];
    const options = { part: TUBE, spin, normal: (p) => { const k = Math.hypot(p[0], p[2]) || 1; return [p[0] / k, 0, p[2] / k]; } };
    const point = (i, r) => { const a = (i / n) * 2 * Math.PI + r * 0.9; const q = radius * (1 + (end - 1) * r); return [Math.cos(a) * q, 0, Math.sin(a) * q, r * length, r * 0.12]; };
    for (let j = 0; j < rows; j++) for (let i = 0; i < n; i++) this.face([point(i, j / rows), point(i + 1, j / rows), point(i + 1, (j + 1) / rows), point(i, (j + 1) / rows)], RAINBOW[(i >> 1) % 8], options);
    for (let k = 0; k < streamers; k++) {
      const [x, , z] = point((k * n) / streamers, 1);
      const w = radius * 0.05;
      for (let i = 0; i < 6; i++) this.face([[x - w, 0, z, length * (1 + i / 12), 0.2 + i / 12], [x + w, 0, z, length * (1 + i / 12), 0.2 + i / 12], [x + w, 0, z, length * (1 + (i + 1) / 12), 0.2 + (i + 1) / 12], [x - w, 0, z, length * (1 + (i + 1) / 12), 0.2 + (i + 1) / 12]], RAINBOW[k % 8], options);
    }
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    for (const [name, size, from] of [['position', 3, 'position'], ['normal', 3, 'normal'], ['kiteTail', 2, 'tail'], ['kiteAt', 4, 'at'], ['kiteLine', 4, 'line'], ['kiteColor', 3, 'color']]) {
      g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(this[from]), size));
    }
    return g;
  }
}

/** Pegs along the beach (north to south) with what flies from them. */
function field(c) {
  const pairs = [[RED, YELLOW], [BLUE, WHITE], [BLACK, RED], [GREEN, YELLOW], [PURPLE, PINK], [ORANGE, BLACK], [CYAN, WHITE], [RED, BLACK], [YELLOW, BLUE], [PINK, WHITE], [WHITE, RED], [BLUE, ORANGE]];
  let k = 0;
  const peg = (along, across) => { k++; const [a, b] = [across + (random(k) - 0.5) * 16, along + (random(k * 3.1) - 0.5) * 18]; return [[b * BEACH[0] + a * BEACH[1], b * BEACH[1] - a * BEACH[0]], random(k * 7.7)]; };
  const start = (along, across, length, elevation) => { const [at, seed] = peg(along, across); c.kite(at, seed, length, elevation); return { at, seed, elevation }; };
  for (let i = 0; i < 11; i++) {
    start(-190 + i * 36, -25 + 50 * random(i + 40), 45 + 70 * random(i + 5), 0.62 + 0.42 * random(i + 20));
    c.string();
    if (i % 4 === 3) c.diamond(1.5 + random(i), pairs[i]); else c.delta(2.6 + 2.6 * random(i + 60), pairs[i], i % 3 === 0 ? 3 : 1);
  }
  // big foils that carry a train of rings and socks on their line
  [[-130, 95, 0.9, 5.5, [RED, YELLOW, BLACK]], [-20, 120, 0.98, 6.5, [BLUE, WHITE, BLUE]], [105, 100, 0.85, 5, [GREEN, YELLOW, ORANGE]], [170, 85, 0.8, 4.5, [PURPLE, PINK, WHITE]]].forEach(([along, length, elevation, span, colors], i) => {
    const { at, seed } = start(along, 20 - i * 12, length, elevation);
    c.string();
    c.foil(span, colors);
    const loads = [[0.72, 1, 4.5, 0.25, 1.1, 8], [0.45, 1.5, 0.9, 0.8, 0.8, 0], [0.58, 0.7, 3.5, 0.2, -1.5, 6], [0.34, 1.2, 6, 0.15, 0.9, 8]];
    for (const [share, ...sock] of i % 2 ? loads.slice(0, 2) : loads.slice(1)) { c.kite(at, seed, length * share, elevation); c.sock(...sock); }
  });
  for (const [along, across, length, elevation, size, color, arms] of [[-65, 10, 55, 0.5, 4.2, BLUE, [BLUE, CYAN]], [60, -15, 48, 0.46, 3.6, ORANGE, [ORANGE, YELLOW, RED]]]) {
    start(along, across, length, elevation);
    c.string();
    c.octopus(size, color, arms);
  }
  // socks that hang on a peg close above the sand
  for (const [along, across, radius, length] of [[-95, -30, 1.7, 13], [20, -40, 1.3, 9], [140, -20, 1.5, 11]]) {
    start(along, across, 6, Math.asin((radius + 0.1) / 6));
    c.string();
    c.sock(radius, length, 0.12, 0.7, 10);
  }
}

export function createKites(ctx) {
  const { env } = ctx;
  const up = uniform(0).setGroup(renderGroup); // 0 on the sand … 1 in the air
  const towards = uniform(new THREE.Vector2(1, 0)).setGroup(renderGroup);
  const force = uniform(5).setGroup(renderGroup);
  const clock = uniform(0).setGroup(renderGroup);
  const thick = uniform(0.004).setGroup(renderGroup); // of the lines
  const vNormal = varyingProperty('vec3', 'vKiteNormal');
  const vColor = varyingProperty('vec3', 'vKiteColor');

  const material = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, metalness: 0, roughness: 0.75 });
  material.name = 'kites';
  material.positionNode = Fn(() => {
    const at = attribute('kiteAt', 'vec4');
    const line = attribute('kiteLine', 'vec4');
    const tail = attribute('kiteTail', 'vec2');
    const p = positionGeometry;
    const n = attribute('normal', 'vec3');
    const seed = at.w;
    const swing = sin(env.time.mul(0.37).add(seed.mul(40))).mul(0.08).add(sin(env.time.mul(0.93).add(seed.mul(90))).mul(0.03)).toVar();
    const along = normalize(vec2(towards.x.sub(towards.y.mul(swing)), towards.y.add(towards.x.mul(swing)))).toVar();
    const down = vec3(along.x, 0, along.y).toVar(); // down the wind
    const right = vec3(along.y.negate(), 0, along.x).toVar();
    const top = vec3(0, 1, 0);
    const rise = line.y.mul(sin(env.time.mul(0.53).add(seed.mul(70))).mul(0.05).add(1)).mul(up).toVar();
    const reach = line.x.mul(up.mul(0.8).add(0.2)).toVar();
    const flown = down.mul(cos(rise)).add(top.mul(sin(rise))).mul(reach).add(vec3(0, 0.25, 0)).toVar();
    const place = at.xyz.add(flown).toVar();
    const out = vec3(0).toVar();
    // what streams behind swings like a snake and sinks in a light breeze
    const t = clock.add(seed.mul(77)).toVar();
    const wave = right.mul(sin(tail.x.mul(0.8).sub(t.mul(2.6)).add(p.x.mul(0.7)))).add(top.mul(sin(tail.x.mul(0.6).sub(t.mul(2.1)).add(p.x.mul(1.3))).mul(0.5))).mul(tail.y.mul(0.55));
    const behind = down.mul(tail.x).add(wave).sub(top.mul(tail.x.mul(float(0.9).div(force.add(1))).mul(tail.y.min(1)))).toVar();
    If(line.z.equal(LINE), () => {
      const sag = p.y.mul(p.y.oneMinus()).mul(reach).mul(0.12);
      out.assign(at.xyz.add(flown.mul(p.y)).sub(top.mul(sag)).add(right.mul(p.x.mul(thick))));
      vNormal.assign(top);
    }).ElseIf(line.z.equal(TUBE), () => {
      const a = clock.mul(line.w).add(seed.mul(6)).toVar();
      const turned = (q) => right.mul(q.x.mul(cos(a)).sub(q.z.mul(sin(a)))).add(top.mul(q.x.mul(sin(a)).add(q.z.mul(cos(a)))));
      out.assign(place.add(turned(p)).add(behind));
      vNormal.assign(turned(n));
    }).Else(() => {
      const keel = down.mul(0.8).sub(top.mul(0.6)).toVar();
      const face = down.mul(0.6).add(top.mul(0.8)).toVar();
      out.assign(place.add(right.mul(p.x)).add(keel.mul(p.y)).add(face.mul(p.z)).add(behind));
      vNormal.assign(right.mul(n.x).add(keel.mul(n.y)).add(face.mul(n.z)));
    });
    vColor.assign(attribute('kiteColor', 'vec3'));
    return out;
  })();
  const paint = vColor.mul(mix(float(1), float(0.7), env.wetness));
  const normal = normalize(vNormal);
  material.colorNode = paint;
  material.normalNode = transformNormalToView(normal);
  // thin cloth against the light glows
  material.emissiveNode = paint.mul(env.lightColor).mul(saturate(dot(normal, env.lightDir).abs())).mul(0.42 / Math.PI).mul(smoothstep(0, 0.1, up));

  const cloth = new Cloth();
  field(cloth);
  const geometry = cloth.geometry();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'kites';
  mesh.position.set(PLACE.x, 0, PLACE.z);
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.visible = false;
  ctx.world.add(mesh);

  /** seconds until the pegs look again for the height of the sand: finer tiles of the terrain may have arrived */
  let search = 0;
  function settle() {
    const at = geometry.getAttribute('kiteAt');
    cloth.pegs.forEach((peg, i) => {
      const h = ctx.terrain.heightAt(peg.x, peg.z);
      if (h < -900) return;
      const y = h - (peg.x ** 2 + peg.z ** 2) / (2 * 6371000); // the area frame is flat, the sea is not
      if (Math.abs(y - peg.y) < 0.02) return;
      peg.y = y;
      const end = cloth.pegs[i + 1]?.from ?? at.count;
      for (let v = peg.from; v < end; v++) at.setY(v, y);
      at.needsUpdate = true;
    });
  }

  return {
    update({ eye, dt, cut }) {
      const distance = Math.hypot(eye.x - PLACE.x, eye.y, eye.z - PLACE.z);
      const { x, y } = env.wind.value;
      const speed = Math.hypot(x, y);
      const day = env.dayOfYear.value;
      const fair = speed > 2.8 && speed < 13 && env.rain.value < 0.1 && env.snow.value < 0.005 && env.sunDir.value.y > 0.1 && day > 85 && day < 300;
      up.value = cut ? Number(fair) : THREE.MathUtils.clamp(up.value + (fair ? dt : -dt) / 25, 0, 1);
      mesh.visible = ctx.state.hero && distance < RANGE && up.value > 0.01;
      if (!mesh.visible) return;
      force.value = speed;
      clock.value = (clock.value + dt * (0.6 + speed * 0.14)) % 6283.185;
      if (speed > 0.3) towards.value.set(x / speed, y / speed);
      thick.value = Math.max(0.002, distance * 0.0001);
      search -= dt;
      if (search > 0) return;
      settle();
      search = 1.5;
    },
    dispose() {
      ctx.world.remove(mesh);
      geometry.dispose();
      material.dispose();
    },
  };
}
