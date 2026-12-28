/** Kirkevejen 75, Rindby Strand. Rooflines and terraces follow the April
 * 2025 Skråfoto and spring 2026 ortho. Street details after Stoppestedet's
 * own photos and Feldberg Familie Camping's view from the dunes. */
import { KIND, LAYING } from './kit.js';

export const STOPPESTEDET = { id: 'stoppestedet', x: -1709.706, z: -2312.993, rot: -0.669, level: 4.29, range: 5200, build: restaurant };
const poles = [-7.88, -2.72, 2.45, 7.63];
const street = 9.64;
const black = { scan: 'wood_planks', color: [0.026, 0.023, 0.022] };
const white = { color: [0.79, 0.775, 0.72] };
const lime = { scan: 'plaster_rough', color: [0.69, 0.67, 0.62] };
const deck = { scan: 'wood_planks', color: [0.335, 0.254, 0.171] };
const steel = { kind: KIND.metal, color: [0.32, 0.33, 0.34] };
const roof = { scan: 'metal_corrugated', color: [0.09, 0.093, 0.108] };
const felt = { color: [0.043, 0.047, 0.052] };
const iron = { kind: KIND.metal, color: [0.036, 0.03, 0.028] };
const glass = { kind: KIND.glass, color: [0, 0, 0.024] };
const paving = { kind: KIND.paving, laying: LAYING.oblong, color: [0.244, 0.223, 0.193] };
const light = { kind: KIND.lamp, color: [0.78, 0.64, 0.42] };

export function terraceFlags(cloth) {
  const { x, z, level, rot } = STOPPESTEDET;
  const c = Math.cos(rot), s = Math.sin(rot);
  return poles.map((u, i) => ({
    x: x + c * u - s * street, z: z + s * u + c * street, y: level + 4.16 - (x * x + z * z) / 12742000,
    cloth, seed: i / 4, length: 1.07, height: 0.81, lowered: true,
  }));
}

// Last strip of the shops atlas. Menu posters on the end wall, lettering
// over the entrance and a glimpse of the counter behind the windows.
export function restaurantSigns(c) {
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillStyle = '#eddcb9';
  c.fillRect(0, 768, 174, 256);
  c.fillStyle = '#ae2c1a';
  c.fillRect(0, 768, 174, 43);
  c.fillStyle = 'white';
  c.font = 'bold 22px sans-serif';
  c.fillText('MENU', 87, 790);
  c.font = 'bold 13px sans-serif';
  for (const [i, name] of ['BURGER', 'FISK', 'POMMES FRITES', 'SOFTICE', 'KAFFE'].entries()) {
    c.fillStyle = '#361e18';
    c.fillText(name, 86, 833 + i * 40);
    c.fillStyle = '#aa8352';
    c.fillRect(12, 851 + i * 40, 150, 2);
  }
  c.fillStyle = '#235960';
  c.fillRect(180, 768, 160, 256);
  c.fillStyle = '#fff5db';
  c.font = 'italic bold 40px serif';
  c.fillText('Is', 260, 801);
  c.fillStyle = '#e6ae5a';
  c.fill(new Path2D('M213 900 H307 L260 1006Z'));
  for (let j = 0; j < 5; j++) {
    c.fillStyle = j % 2 ? '#f6eddb' : '#fffdf5';
    c.beginPath();
    c.ellipse(260, 900 - j * 13, 54 - j * 9, 14, -0.1, 0, Math.PI * 2);
    c.fill();
  }
  c.fillStyle = '#252121';
  c.fillRect(348, 768, 676, 100);
  c.fillStyle = '#fff9ee';
  c.font = '900 77px sans-serif';
  c.fillText('ST', 401, 822, 100);
  c.fillText('PPESTEDET', 783, 822, 455);
  for (const [i, color] of ['#efbb53', '#733321', '#ffd670', '#7da53e', '#e7aa3c'].entries()) {
    c.fillStyle = color;
    c.beginPath();
    c.roundRect(459, 782 + i * 15, 85, 16, i === 0 ? [18, 18, 1, 1] : 6);
    c.fill();
  }
  c.fillStyle = '#172328';
  c.fillRect(348, 872, 676, 152);
  for (let i = 0; i < 7; i++) {
    const x = 357 + i * 96;
    c.fillStyle = '#4c4a3e';
    c.fillRect(x, 907, 88, 39);
    c.fillStyle = '#bc9c76';
    for (let j = 0; j < 4; j++) c.fillRect(x + 6, 913 + 8 * j, 61 + j * 4, 2);
    c.fillStyle = '#49382e';
    c.fillRect(x, 969, 94, 55);
    c.fillStyle = '#e0cab5';
    c.fillRect(x, 968, 94, 3);
    c.fillRect(x + 17, 882, 42, 3);
  }
}

function picture(m, x, y, z, w, h, [l, t, r, b], window = false) {
  m.quad([x - w / 2, y, z], [x + w / 2, y, z], [x + w / 2, y + h, z], [x - w / 2, y + h, z],
    { kind: window ? KIND.sheet : KIND.rail, color: [0.36, 0, 0] },
    { uv: [[l, b], [r, b], [r, t], [l, t]].map(([u, v]) => [u / 1536, v / 1024]) });
}

function windowFrame(m, x, y, z, width, height, door = false, dining = false) {
  const a = x - width / 2, b = x + width / 2;
  m.box([a, y, z], [b, y + height, z + 0.065], white);
  const sill = y + (door ? 0.46 : 0.06);
  if (dining) {
    const u = 352 + Math.abs(Math.round(x * 73)) % 390;
    picture(m, x, sill, z + 0.077, width - 0.12, y + height - sill - 0.06, [u, 878, u + 223, 1020], true);
  } else m.box([a + 0.06, sill, z + 0.064], [b - 0.06, y + height - 0.06, z + 0.074], glass);
  if (door) {
    m.tube([[b - 0.14, 0.93, z + 0.079], [b - 0.14, 0.93, z + 0.163], [b - 0.14, 1.45, z + 0.163], [b - 0.14, 1.45, z + 0.079]], 0.02, steel);
  } else m.box([a - 0.038, y - 0.053, z], [b + 0.038, y, z + 0.126], white);
}

function tables(m, count, spacing) {
  for (let k = 0; k < count; k++) {
    const x = k * spacing;
    for (const s of [-1, 1]) {
      const z = s * 0.565;
      m.beam([x - 0.58, 0.025, z], [x - 0.24, 0.73, z], 0.073, 0.08, iron);
      m.beam([x + 0.58, 0.025, z], [x + 0.24, 0.73, z], 0.073, 0.08, iron);
      m.box([x - 0.81, 0.344, z - 0.038], [x + 0.81, 0.42, z + 0.038], iron);
      m.box([x + s * 0.69 - 0.137, 0.42, -0.794], [x + s * 0.69 + 0.137, 0.474, 0.794], deck, '');
    }
    for (let j = -2; j <= 2; j++) {
      const u = x + j * 0.154;
      m.box([u - 0.073, 0.715, -0.818], [u + 0.073, 0.769, 0.818], deck, '');
    }
  }
}

function terrace(m) {
  m.box([-12.29, -0.75, 4.86], [8.44, 0, 9.82], paving);
  m.box([8.44, -0.7, 5.76], [9.07, -0.166, 9.8], paving);
  m.box([9.07, -0.7, 5.76], [9.42, -0.31, 9.8], paving);
  m.box([-12.29, -0.75, -6.31], [-8.51, 0.348, 4.86], paving);
  m.box([-12.26, -0.62, -6.34], [-11.94, 1.39, 5], lime);
  m.box([-12.26, -0.34, 4.84], [-9.9, 1.39, 5.12], lime);
  m.box([-8.39, -0.41, 7.61], [-8.1, 1.12, 9.81], lime);
  m.box([-8.11, -0.52, 9.49], [8.34, 1.12, 9.81], lime);
  m.box([-8.42, 1.1, 9.47], [8.35, 1.16, 9.83], white);
  m.at([-6.97, 0, 8.625], 0, () => tables(m, 8, 1.97));
  m.at([-10.98, 0.348, -5.06], -Math.PI / 2, () => tables(m, 5, 2.19));
  for (const x of poles) {
    m.tube([[x, 1.14, street], [x, 4.23, street]], 0.036, white, 8);
    m.at([x, 4.21, street], 0, () => m.turned([[0.054, 0], [0.057, 0.054], [0, 0.081]], { color: [0.43, 0.024, 0.026] }, { sides: 8 }));
  }
  for (const s of [-1, 1]) m.at([s < 0 ? -8.42 : 8.39, 0, 8.7], s * Math.PI / 2, () => {
    if (s > 0) m.box([-0.81, -0.5, -0.36], [0.22, 1.12, -0.05], lime);
    for (const [k, l] of [2, 182].entries()) {
      const x = (k - 0.5) * 0.48 - (s > 0 ? 0.28 : 0);
      m.box([x - 0.226, 0.245, -0.072], [x + 0.226, 0.986, 0.032], iron);
      picture(m, x, 0.27, 0.041, 0.409, 0.691, [l, 772, l + 154, 1020]);
    }
  });
}

function restaurant(m) {
  terrace(m);
  m.box([-8.6, -0.54, -6.28], [8.22, 2.16, 6.66], black);
  for (const side of [-1, 1]) {
    const x = side < 0 ? -8.6 : 8.22;
    m.face([[x, 2.16, 6.66], [x, 2.16, -6.28], [x, 2.21, -6.28], [x, 3.53, 6.66]], black, { flip: side < 0 });
    m.at([x, 0, 0], side * Math.PI / 2, () => {
      for (const u of [-4.94, -2.35, 2.68]) windowFrame(m, u, 1.01, 0.01, 1.76, 1.4, false, true);
      windowFrame(m, 0, 0.02, 0.01, 1.25, 2.37, true, true);
      windowFrame(m, 5.21, 1.39, 0.01, 1.18, 0.91);
      for (const u of [-3.61, -1.32, 1.33, 3.98]) m.at([u, 2.04, 0.088], 0, () => {
        m.turned([[0.105, -0.145], [0.133, 0], [0.105, 0.145]], light, { sides: 8 });
      });
    });
    m.beam([x, 2.03, 6.6], [x, 3.39, 8.03], 0.132, 0.18, black);
  }
  m.box([-8.6, 2.16, 6.43], [8.22, 3.53, 6.66], black, 'xXy');
  m.slab([[-8.84, 3.904, 8.16], [8.46, 3.904, 8.16], [8.46, 2.389, -6.38], [-8.84, 2.389, -6.38]], felt, 0.227, steel);
  m.box([-8.86, 3.218, 7.989], [8.49, 3.787, 8.19], steel, '');
  m.box([-8.89, 3.858, 8.1], [8.51, 3.948, 8.22], white);
  for (const x of [-7.17, -4.11, -0.9, 1.94, 5.72, 7.59]) {
    windowFrame(m, x, 0.773, 6.68, x === 7.59 ? 1.09 : 2.23, 1.64, false, true);
    m.box([x - 0.027, 0.794, 6.75], [x + 0.027, 2.38, 6.787], white);
  }
  windowFrame(m, 3.83, 0.012, 6.699, 1.08, 2.4, true, true);
  picture(m, -0.32, 2.612, 6.718, 4.54, 0.672, [351, 771, 1020, 864]);
  for (const x of [-6.74, 0, 6.23]) {
    m.box([x - 0.47, 3.508, 7.23], [x + 0.47, 3.598, 7.454], light, '');
    m.lamp([x, 3.32, 7.21], 0.017, [1, 0.77, 0.51]);
  }
  // Galvanised kitchen exhausts run along the low side of the roof.
  m.box([-3.82, 2.48, -5.102], [1.73, 2.903, -4.62], steel);
  for (const x of [-3.32, -0.67, 1.34]) m.at([x, 2.63, -4.85], 0, () => {
    m.turned([[0.235, 0], [0.235, 0.64], [0.37, 0.66], [0.37, 0.84], [0, 0.946]], steel, { sides: 12 });
  });
  m.box([8.18, -0.46, -6.28], [9.44, 2.39, -1.93], black);
  m.box([8.13, 2.38, -6.44], [9.61, 2.52, -1.82], felt);
  rearHouse(m);
}

function rearHouse(m) {
  const peak = 6.37, edge = 3.062;
  m.box([-8.48, -0.51, -19.5], [7.03, 2.64, -6.27], black);
  m.box([-8.63, 2.641, -19.63], [7.1, 2.794, -6.13], deck);
  m.box([-4.4, -0.5, -19.32], [16, edge, -9.52], black);
  for (const x of [-4.41, 16.01]) {
    const side = x < 0 ? -1 : 1;
    m.at([x, 0, -14.42], side * Math.PI / 2, () => {
      m.face([[-4.92, edge, 0], [4.92, edge, 0], [0, peak, 0]], black);
      // Glazed arch in the gable, divided by tall white mullions.
      const fan = (radius, z) => Array.from({ length: 19 }, (_, j) => {
        const a = j * Math.PI / 18;
        return [Math.cos(a) * radius, 2.856 + Math.sin(a) * radius * 0.881, z];
      });
      m.face(fan(2.94, 0.03), white);
      m.face(fan(2.846, 0.056), glass);
      for (let i = -3; i <= 3; i++) {
        const u = i * 0.77;
        m.box([u - 0.043, 2.82, 0.05], [u + 0.043, 2.86 + Math.sqrt(8.186 - u * u) * 0.88, 0.097], white);
      }
      if (side > 0) for (const u of [-3.42, -1.54, 1.54, 3.42]) windowFrame(m, u, 0.71, 0.016, 1.406, 1.542);
    });
  }
  for (const s of [-1, 1]) {
    const end = -14.42 + s * 5.31;
    const slope = [[-4.7, 2.941, end], [16.26, 2.941, end], [16.26, peak, -14.42], [-4.7, peak, -14.42]];
    m.slab(s > 0 ? slope : slope.reverse(), roof, 0.126, white);
    for (const x of [-4.72, 16.28]) m.beam([x, 2.94, end], [x, peak, -14.42], 0.157, 0.173, white);
    for (let j = 0; j < 31; j++) {
      const x = -4.48 + 0.68 * j;
      m.beam([x, 2.959, end], [x, peak + 0.017, -14.42], 0.032, 0.04, felt);
    }
    const z = -14.42 + s * 4.91;
    for (const x of [-2.74, 1.03, 5.43, 9.61, 13.74]) windowFrameAt(m, x, z, s);
    for (const x of [1.15, 10.36]) m.at([x, 0, -14.42], s > 0 ? 0 : Math.PI, () => dormer(m));
  }
  m.at([-8.49, 0, -14.43], -Math.PI / 2, () => windowFrame(m, 0, 0, 0, 2, 2.37, true));
  for (const z of [-18.71, -15.42, -12.02, -8.7]) m.box([-8.54, -0.4, z], [-8.38, 2.76, z + 0.154], deck);
  function rail(length) {
    for (const y of [2.91, 3.7]) m.box([0, y, -0.04], [length, y + 0.077, 0.04], deck, '');
    for (let j = 0; j <= Math.ceil(length / 0.17); j++) {
      const x = length * j / Math.ceil(length / 0.17);
      m.box([x - 0.035, 2.78, -0.036], [x + 0.035, 3.71, 0.036], deck);
    }
  }
  m.at([-8.566, 0, -6.305], 0, () => rail(15.56));
  m.at([-8.566, 0, -6.305], Math.PI / 2, () => rail(13.13));
  m.at([7, 0, -6.305], Math.PI / 2, () => rail(3.1));
}

function windowFrameAt(m, x, z, s) {
  m.at([x, 0, z], s > 0 ? 0 : Math.PI, () => windowFrame(m, 0, 0.773, 0, 1.834, 1.463));
}

function dormer(m) {
  const point = (angle, z) => [1.937 * Math.cos(angle), 4.977 + 0.532 * Math.sin(angle), z];
  const arc = Array.from({ length: 13 }, (_, i) => point(i * Math.PI / 12, 4.34));
  m.box([-1.85, 3.248, 1.417], [1.85, 4.99, 4.27], black);
  for (const x of [-1.23, 0, 1.23]) windowFrame(m, x, 3.447, 4.279, 1.197, 1.493);
  m.face(arc, white);
  for (let j = 0; j < 12; j++) {
    const a = arc[j], b = arc[j + 1];
    m.quad(a, b, [b[0], b[1], 1.299], [a[0], a[1], 1.299], roof);
  }
}
