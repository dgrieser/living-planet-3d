/** Shop fronts in the Fanø frame. Local +z faces the customer. Frontages,
 * bays and pitches follow the 2025 Skråfoto and the building footprints.
 * Ground-level details after SPAR Fanø and VisitDenmark's shop photos. */
import { KIND, LAYING } from './kit.js';
import { STOPPESTEDET, restaurantSigns } from './stoppestedet.js';

export const SHOPS = [
  STOPPESTEDET,
  { id: 'superbrugsen', x: -339.69, z: -4757.96, rot: -1.234, level: 3.97, range: 6400, build: supermarket },
  { id: 'letkob', x: -1422.8, z: -2499.21, rot: 2.714, level: 4.98, range: 850, build: letkob },
  { id: 'spar', x: -1198.63, z: -4283.81, rot: -0.041, level: 6.58, range: 850, build: spar },
  { id: 'nyform', x: -2503.83, z: -3735.11, rot: 2.38, level: 6.44, range: 850, build: nyform },
].map((p) => ({ ...p, model: 'shop' }));

const brick = { scan: 'brick_red', color: [0.225, 0.079, 0.051] };
const trim = { color: [0.65, 0.64, 0.58] };
const zinc = { kind: KIND.metal, color: [0.34, 0.37, 0.38] };
const iron = { kind: KIND.metal, color: [0.026, 0.03, 0.035] };
const dark = { color: [0.051, 0.062, 0.076] };
const red = { color: [0.57, 0.018, 0.012] };
const glass = { kind: KIND.glass, color: [0, 0, 0.037] };
const setts = { kind: KIND.paving, laying: LAYING.oblong, color: [0.235, 0.22, 0.196] };

// A single small atlas for the lettering, independent of the house-name atlas.
export function shopSigns() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 1024;
  const c = canvas.getContext('2d');
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  function text(label, x, y, font, width = 460, color = '#fffdf5') {
    c.fillStyle = color;
    c.font = 'bold ' + font;
    c.fillText(label, x, y, width);
  }
  c.fillStyle = '#db151c';
  c.fillRect(4, 4, 404, 120);
  c.fillStyle = 'white';
  c.fillRect(408, 4, 100, 120);
  text('S P A R', 205, 70, '112px sans-serif', 366);
  c.fillStyle = '#008341';
  c.beginPath();
  c.arc(458, 64, 41, 0, 2 * Math.PI);
  c.lineWidth = 7;
  c.strokeStyle = c.fillStyle;
  c.stroke();
  c.fill(new Path2D('M458 24 L426 77 H452 V101 H464 V77 H490 Z'));
  text('Super', 768, 39, '68px serif');
  text('Brugsen', 768, 85, '78px serif');
  text('Fanø Brugsforening', 256, 169, '51px serif');
  text('siden 1869', 256, 221, '48px serif');
  text('NY FORM', 754, 196, '96px sans-serif', 370);
  c.fillStyle = '#f4792a';
  c.fill(new Path2D('M952 167 L986 185 L949 192 Z'));
  c.fill(new Path2D('M949 200 L982 198 L946 218 Z'));
  text('EMBALLAGE', 256, 325, '65px sans-serif');
  text('Åbning', 768, 325, '78px monospace', 424, '#ff6a17');
  text('SPAR', 256, 453, '88px sans-serif');
  text('LET·KØB', 768, 453, '78px sans-serif');
  // Interior seen through glazing. Keep the contrast low behind reflected sky.
  const floor = c.createLinearGradient(0, 512, 0, 768);
  floor.addColorStop(0, '#16252a');
  floor.addColorStop(0.52, '#5c6e70');
  floor.addColorStop(1, '#28363b');
  c.fillStyle = floor;
  c.fillRect(0, 512, 1024, 256);
  for (let i = 0; i < 10; i++) {
    c.fillStyle = '#bbc2b3';
    c.fillRect(i * 108, 545, 65, 3);
    c.fillStyle = '#2c3736';
    c.fillRect(i * 108, 551, 4, 195);
  }
  for (let j = 0; j < 4; j++) {
    const y = 629 + j * 27;
    for (let i = 0; i < 110; i++) {
      if (i % 39 < 11) continue;
      c.fillStyle = ['#495354', '#666858', '#805839', '#65594c', '#78655a'][Math.floor(i / 4 + j) % 5];
      c.fillRect(i * 9, y + 3 + Math.sin(i * 2) * 2, 8, 21);
    }
    c.fillStyle = '#1c2625';
    for (const x of [98, 450, 799]) c.fillRect(x, y + 23, 254, 4);
  }
  restaurantSigns(c);
  return canvas;
}

function sign(m, slot, x, y, z, width, height) {
  const u = (slot % 2) / 2, v = Math.floor(slot / 2) / 8;
  const a = x - width / 2, b = x + width / 2;
  m.quad([a, y, z], [b, y, z], [b, y + height, z], [a, y + height, z],
    { kind: KIND.rail, color: [0.48, 0, 0] }, { uv: [[u, v + 1 / 8], [u + 0.5, v + 1 / 8], [u + 0.5, v], [u, v]] });
}

function panes(m, a, b, z, height, count, frame, sill = 0.12) {
  const end = Math.min(0.996, (b - a) / 12);
  m.quad([a, sill, z], [b, sill, z], [b, height, z], [a, height, z],
    { kind: KIND.sheet, color: [0, 0, 1] }, { uv: [[0.004, 0.746], [end, 0.746], [end, 0.505], [0.004, 0.505]] });
  for (let i = 0; i <= count; i++) {
    const x = a + i * (b - a) / count;
    m.box([x - 0.034, sill, z], [x + 0.034, height, z + 0.062], frame);
  }
  for (const y of [sill, 1.01, height - 0.07]) m.box([a, y, z], [b, y + 0.067, z + 0.075], frame);
}

function crates(m, x, z, n) {
  for (let i = 0; i < n; i++) {
    const a = x + 0.69 * i;
    m.box([a, -0.1, z], [a + 0.67, 0.76, z + 0.52], iron);
    for (let j = 0; j < 4; j++) m.box([a, j * 0.2 + 0.13, z - 0.02], [a + 0.67, j * 0.2 + 0.17, z + 0.54], dark);
    for (let j = 0; j < 6; j++) {
      const px = a + 0.126 + (j % 3) * 0.2, pz = z + (j < 3 ? 0.14 : 0.36);
      m.tube([[px, 0.75, pz], [px + 0.026, 0.88 + 0.055 * Math.sin(i + j), pz]], 0.097,
        { color: i % 3 ? [0.06 + j * 0.008, 0.15, 0.024] : [0.61, 0.2, 0.016] }, 6);
    }
  }
}

function supermarket(m) {
  // Six parallel ridges. The three southern loading bays end 9.6 m
  // short of the others. The two northern canopies shelter the doors.
  const roof = { scan: 'roof_tiles_dark', color: [0.049, 0.054, 0.061] };
  m.box([-23.2, -0.55, -55], [8.6, 3.49, -44.4], brick);
  m.box([-2.8, -0.55, -64.2], [8.55, 3.46, -54.95], brick);
  for (let i = -5; i <= 0; i++) {
    const a = i * 8.76, b = a + 8.76, x = a + 4.38;
    const z = i < -2 ? -9.6 : 0, rear = i === 0 ? -64.2 : -44.5;
    const shade = i >= -1;
    const front = shade ? 3.4 : z + 0.19;
    const peak = shade ? 6.62 : 6.54;
    const eave = 3.53;
    m.box([a, -0.58, rear], [b, eave, z], brick);
    for (const d of [-1, 1]) {
      const end = x + 4.38 * d;
      m.quad([end, eave, rear], [end, eave, front], [x, peak, front], [x, peak, rear], roof, { flip: d > 0 });
      m.beam([end, eave, front], [x, peak, front], 0.22, 0.22, shade ? dark : trim);
    }
    m.face([[b, eave, rear], [a, eave, rear], [x, peak, rear]], brick);
    m.face([[a, eave, front], [b, eave, front], [x, peak, front]], shade ? dark : brick);
    m.box([a, 3.36, z - 0.04], [b, eave, front], shade ? dark : trim, '');
    if (shade) {
      m.box([a, -0.23, z], [b, 3.37, z + 0.12], dark);
      panes(m, a + 0.09, b - 0.09, z + 0.16, 3.32, 7, zinc, 0.05);
      sign(m, i ? 2 : 1, x, 3.73, front + 0.04, i ? 4.1 : 5.2, 1.09);
      m.box([a, -0.25, 3.05], [a + 0.16, 3.38, 3.21], zinc);
      for (let k = 0; k < 3; k++) m.box([x - 2.6 + k * 2.6, 3.32, 1.3], [x - 2.05 + k * 2.6, 3.37, 1.46], trim, '');
    } else panes(m, x - 1.38, x + 1.38, z + 0.07, 2.47, 3, trim, 0.88);
  }
  m.box([8.58, -0.24, 3.05], [8.75, 3.38, 3.21], zinc);
  m.box([-8.85, -0.22, 0.3], [8.88, 0.105, 5.8], setts);
  panes(m, -5.3, -1.46, 0.32, 2.63, 2, iron, 0.06);
  for (let i = -3; i <= 3; i++) m.tube([[i * 3, -0.25, 5.68], [i * 3, 0.92, 5.68]], 0.084, iron, 8);
  crates(m, -1.27, 2.12, 4);
  crates(m, 1.98, 2.12, 7);
  for (let i = 0; i < 5; i++) {
    const z = -6 - i * 9.7;
    m.box([8.75, -0.25, z], [8.88, 3.51, z + 0.23], trim);
    for (const dz of [1.32, 2.42]) m.box([8.76, 1.18, z + dz], [8.81, 2.46, z + dz + 0.88], glass);
  }
}

function spar(m) {
  m.box([-14.47, -0.25, -0.14], [14.46, 3.64, 0.17], dark);
  panes(m, -14.2, -2.13, 0.29, 2.96, 11, zinc);
  panes(m, 7.18, 13.93, 0.77, 2.98, 5, trim, -0.04);
  for (const [a, b, depth] of [[-14.56, -2, 1.22], [-2, 7, 0.91], [7, 14.56, 1.38]]) {
    m.box([a, 2.96, -0.08], [b, 3.69, depth], dark, '');
    m.box([a, 2.87, depth - 0.2], [b, 3.01, depth + 0.02], red, '');
    if (a !== -2) sign(m, 0, (a + b) / 2, 3.05, depth + 0.04, 3.3, 0.59);
  }
  for (const x of [7, 13.85]) m.box([x, -0.18, 0.1], [x + 0.33, 2.98, 0.83], red);
  m.box([8.87, 3.66, 0.96], [12.69, 4.12, 1.21], iron);
  sign(m, 5, 10.78, 3.66, 1.23, 3.7, 0.45);
  m.box([-2, 2.49, 0.25], [2, 2.97, 0.89], red);
  sign(m, 4, 0, 2.5, 0.91, 3.6, 0.46);
  panes(m, -1.82, 1.82, 0.32, 2.48, 3, iron, 0.01);
  m.box([-8.32, 0.22, 0.31], [-5.07, 2.69, 0.33], red);
  sign(m, 6, -6.68, 0.97, 0.35, 3.2, 1.14);
  m.box([14.48, -0.22, 0.2], [15.73, 2.33, 1.02], { color: [0.016, 0.073, 0.36] });
  for (let i = 0; i < 6; i++) m.box([14.51, 0.12 + i * 0.36, 1.02], [15.69, 0.14 + i * 0.36, 1.04], dark);
  for (const [a, b] of [[-14, -2.52], [5.24, 8.19], [12.42, 15.58]]) {
    m.tube([[a, -0.22, 1.78], [a, 0.91, 1.78], [b, 0.91, 1.78], [b, -0.22, 1.78]], 0.034, zinc);
    m.tube([[a, 0.29, 1.78], [b, 0.29, 1.78]], 0.024, zinc);
    for (let x = a + 1.85; x < b; x += 1.85) m.tube([[x, -0.22, 1.78], [x, 0.91, 1.78]], 0.026, zinc);
  }
  crates(m, 2.09, 0.46, 6);
}

function nyform(m) {
  const thatch = { scan: 'thatch_grey', color: [0.126, 0.097, 0.069] };
  m.box([-9.27, -0.26, 0.03], [9.28, 2.83, 0.19], iron);
  panes(m, -9.1, 9.11, 0.25, 2.55, 16, dark);
  for (const x of [-9.1, -6.02, -2.94, 0.15, 3.2, 6.17, 9.09]) {
    const w = x === 0.15 ? 0.38 : 0.16;
    m.box([x - w, -0.24, 2.09], [x + w, 2.79, 2.49], brick);
    m.box([x - w - 0.016, -0.19, 2.07], [x + w + 0.016, 0.23, 2.51], iron);
  }
  m.box([-9.32, 2.56, 0], [9.36, 2.79, 2.58], trim, '');
  m.box([-9.3, -0.18, 0], [9.36, 0.116, 3.71], setts);
  for (const [a, b, h] of [[-9.43, 0.15, 4.77], [0.15, 9.53, 4.27]]) {
    m.slab([[a, 2.98, 2.86], [b, 2.98, 2.86], [b, h, 0.06], [a, h, 0.06]], thatch, 0.26);
    m.slab([[a, h, 0.06], [b, h, 0.06], [b, 2.99, -2.64], [a, 2.99, -2.64]], thatch, 0.26);
    for (const x of [a, b]) m.face([[x, 2.7, 2.86], [x, 2.7, -2.64], [x, h - 0.17, 0.06]], brick, { flip: x === a });
  }
  const blue = { color: [0.021, 0.04, 0.074] };
  m.box([3.19, 2.98, 1.03], [6.22, 3.68, 2.79], blue, '');
  sign(m, 3, 4.7, 2.99, 2.81, 3, 0.68);
  // Rails of outdoor jackets. Flared hems, sleeves and a raised collar.
  const cloth = [blue, iron, { color: [0.14, 0.21, 0.24] }, { color: [0.32, 0.035, 0.016] }, { color: [0.12, 0.14, 0.089] }];
  for (const [i, x] of [-7.65, -4.25, -1.48, 1.58, 4.5, 7.53].entries()) {
    const z = i % 2 ? 1.38 : 2.68;
    m.tube([[x - 0.79, 0.12, z], [x - 0.79, 1.81, z], [x + 0.79, 1.81, z], [x + 0.79, 0.12, z]], 0.023, zinc);
    for (const a of [x - 0.79, x + 0.79]) m.beam([a, 0.14, z - 0.28], [a, 0.14, z + 0.28], 0.048, 0.054, iron);
    for (let j = 0; j < 11; j++) {
      const px = x - 0.65 + j * 0.13, paint = cloth[(i + Math.floor(j / 5)) % cloth.length];
      const y = 0.66 + Math.sin(j * 7 + i) * 0.064;
      m.box([px - 0.05, y, z - 0.21], [px + 0.05, 1.64, z + 0.21], paint, '');
      m.beam([px, 1.62, z + 0.19], [px + 0.04, y + 0.16, z + 0.34], 0.105, 0.128, paint);
      m.tube([[px, 1.64, z], [px, 1.81, z]], 0.012, zinc, 4);
    }
  }
  m.box([-0.38, 0.13, 3.02], [0.53, 1.44, 3.16], blue, '');
  sign(m, 3, 0.08, 0.83, 3.18, 0.88, 0.32);
}

// Rindby Supermarked, Kirkevejen 32. The entrance stands proud
// of the bakery bay. Front elevation after Discover Denmark's photo.
function letkob(m) {
  const cream = { scan: 'plaster_rough', color: [0.61, 0.52, 0.405] };
  const navy = { color: [0.042, 0.048, 0.17] };
  const a = -15.86, b = -6.94, ridge = (a + b) / 2;
  m.box([a, -0.21, 0.26], [b, 3.19, 0.66], cream);
  m.face([[a, 3.18, 0.66], [b, 3.18, 0.66], [ridge, 4.92, 0.66]], iron);
  for (const x of [a, b]) {
    const plane = [[x, 3.19, 0.75], [ridge, 4.92, 0.75], [ridge, 4.92, -7.23], [x, 3.19, -7.23]];
    m.slab(x === a ? plane : plane.reverse(), { scan: 'metal_corrugated', color: [0.096, 0.096, 0.099] }, 0.13, dark);
  }
  panes(m, a + 0.64, b - 0.65, 0.76, 2.73, 4, trim, 0.48);
  m.box([a + 0.43, 2.77, 0.66], [b - 0.43, 3.15, 0.98], trim, '');
  m.box([b, -0.24, -0.58], [14.2, 3.31, 0.14], cream);
  m.box([-7.08, -0.27, 0], [-3.02, 3.23, 1.69], trim);
  panes(m, -6.86, -3.2, 1.78, 2.72, 3, iron, 0.04);
  panes(m, -2.67, 4.53, 0.24, 2.72, 3, trim, 0.6);
  m.box([-7.12, 2.72, 0.1], [-2.96, 3.29, 1.94], navy, '');
  sign(m, 7, -5.04, 2.76, 1.97, 3.22, 0.51);
  m.box([8.18, 0.84, 0.14], [8.74, 1.67, 0.5], red);
  m.box([8.28, 1.36, 0.5], [8.64, 1.43, 0.52], iron);
  const pine = { scan: 'wood_planks', color: [0.36, 0.26, 0.16] };
  for (const x of [-12, -9]) {
    m.box([x - 1.08, 0.7, 3.19], [x + 1.08, 0.79, 3.96], pine, '');
    for (const d of [-1, 1]) {
      const z = 3.58 + 0.68 * d;
      m.box([x - 1.06, 0.39, z - 0.15], [x + 1.06, 0.46, z + 0.15], pine, '');
      for (const dx of [-0.74, 0.74]) m.beam([x + dx, -0.1, z], [x + dx, 0.73, 3.58 + 0.23 * d], 0.086, 0.12, pine);
    }
  }
  crates(m, 0.69, 1.75, 4);
  crates(m, -9.75, 4.85, 2);
}
