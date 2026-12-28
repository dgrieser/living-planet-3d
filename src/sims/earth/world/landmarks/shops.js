/** Shop fronts in the Fanø frame. Local +z faces the customer. Frontages,
 * bays and pitches follow the 2025 Skråfoto and the building footprints.
 * Ground-level details after SPAR Fanø and VisitDenmark's shop photos. */
import { Matrix4 } from 'three/webgpu';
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
  canvas.width = 1536;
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
  c.save();
  c.translate(737, 193);
  c.transform(1, 0, -0.17, 1, 0, 0);
  text('NY FOR', 0, 7, '102px sans-serif', 312);
  c.fillStyle = '#ed633e';
  c.fill(new Path2D('M158 36 V-30 L195 -9 L232 -30 V-6 L195 17 L180 9 V36 Z'));
  c.fillStyle = 'white';
  c.fill(new Path2D('M207 36 L232 13 V36 Z'));
  c.restore();
  text('EMBALLAGE', 256, 325, '65px sans-serif');
  text('Åbning  7–19', 768, 325, '78px monospace', 424, '#ff6a17');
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
  // Separate column for the terrace, window posters, tickets and rack cards.
  c.save();
  c.translate(1024, 0);
  text('LIGHTHOUSE', 239, 51, '88px sans-serif');
  text('B U R G E R S', 239, 102, '36px sans-serif', 360, '#ffc780');
  c.fillStyle = '#e93c22';
  c.fill(new Path2D('M463 107 L473 41 H492 L503 107 Z M466 35 L482 19 L499 35 Z'));
  c.fillStyle = '#fffce9';
  c.fillRect(469, 59, 27, 11);
  text('EN AF', 256, 169, '89px sans-serif');
  text('DE LOKALE', 256, 227, '61px sans-serif');
  text('PANT', 256, 320, '60px sans-serif', 250);
  c.strokeStyle = '#fff'; c.lineWidth = 6;
  c.stroke(new Path2D('M100 277 C25 257 30 380 100 362 M412 277 C487 257 482 380 412 362 M88 264 L104 279 L83 287 M424 349 L408 364 L429 372'));
  for (const [j, title] of ['UGENS TILBUD', 'FRUGT & GRØNT', 'VELKOMMEN', '–30%', 'BURGER MENU'].entries()) {
    const y = 384 + j * 128;
    c.fillStyle = ['#b52e23', '#1d7854', '#eee9d9', '#fffafa', '#192d38'][j];
    c.fillRect(3, y + 2, 506, 124);
    text(title, 256, y + 34, '49px sans-serif', 465, j === 2 || j === 3 ? '#9a2519' : '#fff8ec');
    if (j === 3) text('NY FORM', 256, y + 93, '40px sans-serif', 345, '#202739');
    else if (j === 4) {
      for (let k = 0; k < 4; k++) text(['CLASSIC', 'CHEESE', 'CHICKEN', 'VEGGIE'][k], 142 + k % 2 * 220, y + 74 + Math.floor(k / 2) * 31, '25px sans-serif', 200);
    } else {
      for (let k = 0; k < 9; k++) {
        c.fillStyle = ['#f9ca63', '#c3452f', '#9dbe6f', '#fdfbf1'][(k * 7 + j) % 4];
        c.beginPath(); c.ellipse(70 + k * 46, y + 88, 23, 24 + 6 * Math.cos(k), 0.3, 0, 2 * Math.PI); c.fill();
      }
    }
  }
  c.restore();
  restaurantSigns(c);
  return canvas;
}

function sign(m, slot, x, y, z, width, height) {
  const u = (slot < 8 ? slot % 2 : 2) / 3, v = (slot < 8 ? Math.floor(slot / 2) : slot - 8) / 8;
  const a = x - width / 2, b = x + width / 2;
  m.quad([a, y, z], [b, y, z], [b, y + height, z], [a, y + height, z],
    { kind: KIND.rail, color: [0.48, 0, 0] }, { uv: [[u, v + 1 / 8], [u + 1 / 3, v + 1 / 8], [u + 1 / 3, v], [u, v]] });
}

function panes(m, a, b, z, height, count, frame, sill = 0.12) {
  const end = Math.min(0.996, (b - a) / 12);
  m.quad([a, sill, z], [b, sill, z], [b, height, z], [a, height, z],
    { kind: KIND.sheet, color: [0, 0, 1] }, { uv: [[0.004, 0.746], [end, 0.746], [end, 0.505], [0.004, 0.505]].map(([u, v]) => [u * 2 / 3, v]) });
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
      if (i) {
        m.box([x - 0.53, 4.93, front], [x + 0.53, 5.57, front + 0.048], trim);
        for (let k = 0; k < 6; k++) m.box([x - 0.47, 4.99 + k * 0.091, front + 0.05], [x + 0.47, 5.05 + k * 0.091, front + 0.1], zinc);
      }
      sign(m, i ? 2 : 1, x, 3.73, front + 0.04, i ? 4.1 : 5.2, 1.09);
      m.box([a, -0.25, 3.05], [a + 0.16, 3.38, 3.21], zinc);
      for (let k = 0; k < 3; k++) m.box([x - 2.6 + k * 2.6, 3.32, 1.3], [x - 2.05 + k * 2.6, 3.37, 1.46], trim, '');
    } else panes(m, x - 1.38, x + 1.38, z + 0.07, 2.47, 3, trim, 0.88);
  }
  m.box([8.58, -0.24, 3.05], [8.75, 3.38, 3.21], zinc);
  m.box([-8.85, -0.22, 0.3], [8.88, 0.105, 5.8], setts);
  panes(m, -5.3, -1.46, 0.32, 2.63, 2, iron, 0.06);
  for (let i = -3; i <= 3; i++) m.at([i * 2.85, 0, 5.68], 0, () =>
    m.turned([[0.128, -0.25], [0.105, 0.24], [0.065, 0.94], [0, 0.958]], iron, { sides: 10 }));
  m.box([-5.41, 2.61, 0.3], [-1.34, 2.92, 0.5], iron, '');
  sign(m, 13, -3.4, 2.63, 0.512, 1.18, 0.27);
  for (const x of [-4.26, -2.43]) sign(m, 11, x, 1.32, 0.41, 0.68, 0.29);
  for (const x of [-7.88, -7.21, -6.54]) trolleys(m, x, 1.33, 5);
  for (const x of [0.34, 4.87, 6.56]) {
    m.tube([[x, 0.8, 2.4], [x, 1.45, 2.4]], 0.022, zinc);
    sign(m, 12, x, 1.2, 2.43, 0.67, 0.24);
  }
  easel(m, -1.35, 4.37, 13, -0.24);
  easel(m, 7.59, 3.8, 11);
  bicycle(m, 8.13, 1.5, 1.31, dark);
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
  sign(m, 9, -6.68, 0.51, 0.38, 3.08, 1.94);
  m.box([-1.93, 0.04, 0.37], [-0.27, 2.48, 0.57], dark);
  sign(m, 10, -1.1, 0.65, 0.59, 1.52, 1.52);
  for (const x of [2.67, 3.67, 4.67, 5.67]) {
    m.box([x - 0.48, 1.21, 0.22], [x + 0.48, 2.44, 0.27], trim);
    for (let j = 0; j < 3; j++) sign(m, 11 + (Math.floor(x) + j) % 3, x, 1.24 + j * 0.39, 0.29, 0.87, 0.39);
  }
  sign(m, 11, 7.94, 1.36, 0.86, 0.98, 0.55);
  trolleys(m, 7.88, 0.96, 2);
  bicycle(m, 5.87, 2.29, -0.24, zinc);
  easel(m, 12.98, 2.32, 11, -0.3);
  m.at([13.57, 0, 1.24], 0, () => {
    m.turned([[0.24, -0.11], [0.27, 0.84], [0.24, 0.89], [0, 0.89]], red);
    m.turned([[0.18, 0.892], [0, 0.892]], iron);
  });
  m.at([14.58, 3.05, 0.07], Math.PI / 2, () => {
    m.box([-1.3, -0.09, -0.14], [1.32, 0.69, 0.021], dark, '');
    sign(m, 0, 0, 0, 0.04, 2.39, 0.56);
  });
  m.box([14.48, -0.22, 0.2], [15.73, 2.33, 1.02], { color: [0.016, 0.073, 0.36] });
  for (let i = 0; i < 6; i++) m.box([14.51, 0.12 + i * 0.36, 1.02], [15.69, 0.14 + i * 0.36, 1.04], dark);
  m.box([14.5, 1.91, 1.03], [15.7, 2.31, 1.08], { color: [0.92, 0.54, 0.02] });
  m.box([14.87, 1.14, 1.04], [15.36, 1.63, 1.09], iron);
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
  for (let i = 0; i < 6; i++) {
    const x = -9.1 + i * 1.54;
    m.box([x - 0.079, -0.16, 2.19], [x + 0.079, 2.76, 2.36], trim);
  }
  for (const x of [0.1, 9.1]) m.box([x - 0.2, -0.15, 2.11], [x + 0.2, 2.76, 2.52], brick);
  for (const x of [3.16, 6.24]) m.at([x, 0, 2.34], 0, () => {
    m.turned([[0.148, 0], [0.148, 2.66]], brick, { sides: 16 });
    m.turned([[0.214, 0.1], [0.214, 0.21], [0.163, 0.234]], setts);
  });
  for (const x of [1.73, 4.7, 7.72]) {
    m.log([x, 2.533, 1.67], [x, 2.58, 1.67], 0.081, { kind: KIND.lamp, color: [0.97, 0.74, 0.41] });
    m.lamp([x, 2.46, 1.67], 0.063, [1, 0.72, 0.49]);
  }
  panes(m, 3.64, 5.76, 0.363, 2.53, 2, iron);
  for (const x of [4.57, 4.83]) m.log([x, 0.94, 0.47], [x, 1.55, 0.47], 0.022, zinc);
  m.box([-9.32, 2.56, 0], [9.36, 2.79, 2.58], trim, '');
  m.box([-9.3, -0.18, 0], [9.36, 0.116, 2.95], setts);
  // The forecourt falls gently to the sidewalk. Keep the cycle stands
  // in the same inclined plane so both contact patches sit on the setts.
  const slope = 0.055;
  const apron = new Matrix4().makeRotationX(Math.atan(slope)).setPosition(0, 0.116, 2.95);
  m.under(apron, () => {
    m.slab([[-9.3, 0, 2.64], [9.36, 0, 2.64], [9.36, 0, 0], [-9.3, 0, 0]], setts, 0.12);
    bicycle(m, 7.47, 0.83, -0.74, { color: [0.013, 0.21, 0.29] });
    bicycle(m, 6.66, 0.99, -0.87, iron);
  });
  for (const [a, b, h] of [[-9.43, 0.15, 4.77], [0.15, 9.53, 4.27]]) {
    m.slab([[a, 2.98, 2.86], [b, 2.98, 2.86], [b, h, 0.06], [a, h, 0.06]], thatch, 0.26);
    m.slab([[a, h, 0.06], [b, h, 0.06], [b, 2.99, -2.64], [a, 2.99, -2.64]], thatch, 0.26);
    for (const x of [a, b]) m.face([[x, 2.7, 2.86], [x, 2.7, -2.64], [x, h - 0.17, 0.06]], brick, { flip: x === a });
  }
  const blue = { color: [0.021, 0.04, 0.074] };
  // Swept eyebrow over the recessed logo. Return each band into the thatch.
  const arch = Array.from({ length: 17 }, (_, i) => {
    const t = i * Math.PI / 16;
    return [4.7 + 1.39 * Math.cos(t), 3.162 + 0.85 * Math.sin(t), 2.65];
  });
  m.face(arch, blue);
  const back = ([x, y]) => [x, y + 0.052, 2.86 - (y - 2.94) / 0.46];
  for (let i = 1; i < arch.length; i++) {
    const a = arch[i - 1], b = arch[i];
    m.quad(a, back(a), back(b), b, thatch);
  }
  m.tube(arch, 0.098, thatch, 9);
  m.beam(arch[0], arch.at(-1), 0.15, 0.076, zinc);
  sign(m, 3, 4.7, 3.262, 2.663, 2.14, 0.49);
  for (const [a, b, y] of [[-9.4, 0.15, 4.77], [0.16, 9.47, 4.27]]) {
    m.log([a, y, 0.06], [b, y, 0.06], 0.138, { scan: 'thatch_grey', color: [0.122, 0.12, 0.053] });
  }
  // Rails of outdoor jackets. Flared hems, sleeves and a raised collar.
  const cloth = [blue, iron, { color: [0.14, 0.21, 0.24] }, { color: [0.32, 0.035, 0.016] }, { color: [0.12, 0.14, 0.089] }];
  for (const [i, x] of [-8.26, -6.73, -5.23, -3.69, -2.05, -0.69, 1.66, 7.52].entries()) {
    const z = i < 6 ? 1.18 + i % 2 * 0.56 : 2.18;
    sign(m, 14, x, 1.81, z + 0.065, 0.29, 0.28);
    for (const dx of [-0.71, 0.71]) for (const dz of [-0.24, 0.24]) m.oval([x + dx, 0.17, z + dz], [0.057, 0.058, 0.034], iron, 6);
    m.tube([[x - 0.79, 0.12, z], [x - 0.79, 1.81, z], [x + 0.79, 1.81, z], [x + 0.79, 0.12, z]], 0.023, zinc);
    for (const a of [x - 0.79, x + 0.79]) m.beam([a, 0.14, z - 0.28], [a, 0.14, z + 0.28], 0.048, 0.054, iron);
    for (let j = 0; j < 11; j++) {
      const px = x - 0.65 + j * 0.13, paint = cloth[(i + Math.floor(j / 5)) % cloth.length];
      const y = 0.66 + Math.sin(j * 7 + i) * 0.064;
      if (i === 6 || i === 1) {
        const denim = j < 5 ? { color: [0.39, 0.144, 0.07] } : blue;
        m.box([px - 0.054, 1.39, z - 0.21], [px + 0.054, 1.68, z + 0.21], denim, '');
        for (const d of [-1, 1]) m.beam([px, 1.41, z + d * 0.1], [px + Math.sin(j) * 0.035, y - 0.11, z + d * 0.131], 0.103, 0.163, denim);
      } else {
        const coat = j % 4 === 3 ? { color: i % 2 ? [0.52, 0.18, 0.21] : [0.31, 0.443, 0.44] } : paint;
        m.oval([px, 1.18, z], [0.081, 0.51, 0.261], coat, 6);
        m.box([px - 0.06, y, z - 0.22], [px + 0.06, 1.38, z + 0.22], coat, '');
        m.tube([[px, 1.51, z - 0.12], [px, 1.63, z], [px, 1.51, z + 0.19], [px + 0.02, y + 0.13, z + 0.335]], 0.077, coat);
      }
      m.tube([[px, 1.64, z], [px, 1.81, z]], 0.012, zinc, 4);
    }
  }
  m.box([-0.38, 0.13, 3.02], [0.53, 1.44, 3.16], blue, '');
  sign(m, 3, 0.08, 0.83, 3.18, 0.88, 0.32);
  for (const x of [1.14, 2.36]) m.at([x, 0, 3.44], 0, () => {
    for (const d of [-1, 1]) {
      for (let j = -4; j <= 4; j++) m.tube([[j * 0.108, 0.47, d * 0.3], [j * 0.108, 1.13, d * 0.3]], 0.009, zinc, 4);
      for (const t of [-1, 1]) m.log([d * 0.44, 0.04, t * 0.3], [d * 0.44, 1.13, t * 0.3], 0.017, zinc, 6);
    }
    for (let j = 0; j < 7; j++) {
      const h = 0.47 + j * 0.11;
      m.tube([[-0.44, h, -0.3], [0.44, h, -0.3], [0.44, h, 0.3], [-0.44, h, 0.3], [-0.44, h, -0.3]], 0.009, zinc, 4);
    }
    for (let i = 0; i < 18; i++) {
      const color = [[0.56, 0.68, 0.019], [0.015, 0.32, 0.62], [0.67, 0.21, 0.019], [0.71, 0.67, 0.61]][(i + Math.floor(i / 6)) % 4];
      m.oval([i % 3 * 0.27 - 0.27, 0.59 + Math.floor(i / 6) * 0.26 + 0.03 * Math.sin(i), (i % 2 - 0.5) * 0.27], [0.14, 0.14, 0.14], { color });
    }
  });
  // Projecting eastern return and bench beside the cycle stands.
  m.box([9.27, -0.34, -1.89], [18.48, 2.72, 4.06], brick);
  m.box([9.24, -0.37, -1.9], [18.5, 0.35, 4.08], iron);
  m.face([[9.27, 2.72, -1.89], [9.27, 2.72, 4.06], [9.27, 4.67, 1.08]], trim);
  for (const end of [4.42, -2.23]) {
    const roof = [[9.08, 2.83, end], [18.64, 2.83, end], [18.64, 4.89, 1.08], [9.08, 4.89, 1.08]];
    m.slab(end > 0 ? roof : roof.reverse(), thatch, 0.22);
  }
  m.at([9.25, 0, 2.93], -Math.PI / 2, () => {
    panes(m, -0.75, 0.75, 0, 2.4, 4, trim, 0.67);
    for (const y of [0.57, 0.68, 0.79, 0.9]) m.beam([-1, y, 0.18], [1, y, 0.18], 0.048, 0.097, trim);
    for (const z of [0.24, 0.36, 0.48, 0.6]) m.beam([-1, 0.47, z], [1, 0.47, z], 0.108, 0.041, trim);
    for (const x of [-0.91, 0.91]) for (const z of [0.18, 0.6]) m.log([x, -0.15, z], [x, z < 0.2 ? 0.95 : 0.62, z], 0.036, trim, 6);
  });
  for (const x of [10.81, 15.41, 17.31]) panes(m, x - 0.85, x + 0.85, 4.08, 2.37, 4, trim, 0.66);
  m.box([12.58, 0, 4.068], [13.71, 2.42, 4.1], dark);
  easel(m, 8.67, 4.56, 14, -0.49);
}

// Rindby Supermarked, Kirkevejen 32. The entrance stands proud
// of the bakery bay. Front elevation after Discover Denmark's photo.
function letkob(m) {
  lighthouse(m);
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

// Outside displays. Narrow bent frames on feet, with a second poster
// on the reverse so that they read from both directions on the street.
function easel(m, x, z, slot, yaw = 0) {
  m.at([x, 0, z], yaw, () => {
    m.box([-0.37, 0.02, -0.24], [0.37, 0.14, 0.24], dark);
    for (const turn of [0, Math.PI]) m.at([0, 0, 0], turn, () => {
      m.box([-0.31, 0.14, 0], [0.31, 1.24, 0.054], zinc);
      for (let k = 0; k < 3; k++) sign(m, [slot, 11, 12][k], 0, 0.21 + (2 - k) * 0.33, 0.06, 0.57, 0.33);
    });
  });
}

function bicycle(m, x, z, turn, paint) {
  m.at([x, 0, z], turn, () => {
    for (const dx of [-0.56, 0.56]) {
      const circle = (r) => Array.from({ length: 25 }, (_, j) => [dx + r * Math.cos(j * Math.PI / 12), 0.36 + r * Math.sin(j * Math.PI / 12), 0]);
      m.tube(circle(0.331), 0.029, iron);
      const rim = circle(0.301);
      m.tube(rim, 0.012, zinc, 5);
      for (let j = 0; j < 12; j++) m.tube([rim[j], rim[j + 12]], 0.003, zinc, 3);
    }
    m.tube([[-0.56, 0.36, 0], [-0.18, 0.83, 0], [0, 0.33, 0], [-0.56, 0.36, 0]], 0.022, paint);
    m.tube([[0, 0.33, 0], [0.4, 0.84, 0], [-0.18, 0.71, 0]], 0.028, paint);
    m.tube([[0.56, 0.36, 0], [0.34, 1.05, 0]], 0.027, iron);
    m.tube([[0.28, 1.08, -0.28], [0.34, 1.05, 0], [0.28, 1.08, 0.28]], 0.023, zinc);
    m.oval([-0.18, 0.87, 0], [0.14, 0.05, 0.09], iron);
  });
}

function trolleys(m, x, z, n) {
  for (let j = 0; j < n; j++) m.at([x, 0, z + j * 0.27], 0, () => {
    for (const d of [-1, 1]) {
      m.oval([d * 0.25, 0.14, 0.35], [0.033, 0.082, 0.082], iron);
      m.tube([[d * 0.25, 0.21, 0.35], [d * 0.25, 0.2, -0.37], [d * 0.25, 0.5, 0.27], [d * 0.27, 1.09, 0.46]], 0.023, zinc);
    }
    for (const y of [0.49, 0.58, 0.67, 0.76, 0.85, 0.94]) {
      m.tube([[-0.25, y, 0.34], [-0.19, y, -0.41], [0.19, y, -0.41], [0.25, y, 0.34], [-0.25, y, 0.34]], 0.011, zinc, 4);
    }
    m.tube([[-0.28, 1.09, 0.46], [0.28, 1.09, 0.46]], 0.028, red);
  });
}

function lighthouse(m) {
  // The kiosk faces across the car park. The terrace runs up to the
  // brown service building at the back of the supermarket.
  const teal = { scan: 'wood_planks', color: [0.18, 0.434, 0.483] };
  m.at([-18.16, 0, -5.12], -Math.PI / 2, () => {
    m.box([-3.44, -0.25, -2.71], [3.44, 3.2, 0.24], dark);
    panes(m, -3.2, 0.64, 0.261, 2.43, 3, iron, 0.96);
    panes(m, 1.96, 3.15, 0.261, 2.46, 1, iron);
    m.box([-3.26, 0.89, 0.22], [0.73, 1.01, 0.62], teal, '');
    m.box([-3.45, 2.49, 0.15], [3.45, 3.31, 0.39], iron, '');
    sign(m, 8, 0, 2.51, 0.42, 4.12, 0.78);
    for (let i = 0; i < 3; i++) sign(m, [8, 15, 15][i], 1.31, 1.91 - i * 0.39, 0.26, 1.07, 0.38);
    m.box([-3.51, -0.3, 0], [3.55, 0.048, 6.9], setts);
    for (const x of [-3.35, 3.35]) {
      for (const z of [0.5, 3.52, 6.43]) m.box([x - 0.066, 0, z - 0.066], [x + 0.066, 2.94 - z * 0.065, z + 0.066], iron);
      m.beam([x, 2.92, 0], [x, 2.47, 6.7], 0.144, 0.16, trim);
      for (let j = 0; j < 5; j++) m.beam([x, 0.16 + j * 0.167, 1.35], [x, 0.16 + j * 0.167, 6.44], 0.096, 0.145, trim);
    }
    for (let j = -6; j <= 6; j++) m.beam([j * 0.56, 2.98, 0], [j * 0.56, 2.53, 6.74], 0.068, 0.116, zinc);
    for (let i = 0; i < 6; i++) {
      const z = i * 1.08 + 0.2;
      m.beam([-3.39, 3.06 - z * 0.067, z], [3.39, 3.06 - z * 0.067, z], 1.07, 0.043, glass);
    }
    m.box([-3.49, 2.24, 6.63], [3.49, 2.89, 6.78], iron, '');
    sign(m, 8, 0, 2.27, 6.798, 3.64, 0.59);
    m.at([3.44, 2.39, 3.47], Math.PI / 2, () => {
      m.box([-1.85, 0, -0.08], [1.85, 0.61, 0], iron, '');
      sign(m, 8, 0, 0.024, 0.02, 3.5, 0.56);
    });
    for (const x of [-1.94, 1.94]) for (const z of [2.67, 5.1]) {
      m.box([x - 0.47, 0.06, z - 0.41], [x + 0.47, 0.68, z + 0.41], teal);
      for (const d of [-1, 1]) {
        for (const h of [0.15, 0.32]) m.beam([x - 0.71, h, z + d * 0.77], [x + 0.71, h, z + d * 0.77], 0.39, 0.12, trim);
        m.beam([x - 0.71, 0.432, z + d * 0.77], [x + 0.71, 0.432, z + d * 0.77], 0.43, 0.099, dark);
      }
    }
    easel(m, 2.85, 7.07, 8, 0.4);
  });
}
