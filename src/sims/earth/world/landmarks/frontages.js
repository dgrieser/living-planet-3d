/** Ground-floor bays, trim and goods. The register still supplies the whole
 * building, upper storeys and roof. See nordbyhandel.dk/butikker for fronts. */
import { retail } from '../houses/retail.js';
import { KIND } from './kit.js';
import { board } from './lettering.js';

export const FRONTS = retail.map(([id, trade, finish, , , x, z, yaw, level, width, top], i) =>
  ({ id, model: 'front', trade, finish, x, z, rot: -yaw, level, width, top, range: 235, i }));

const white = { color: [0.73, 0.696, 0.601] };
const iron = { kind: KIND.metal, color: [0.038, 0.045, 0.046] };
const brass = { kind: KIND.metal, color: [0.45, 0.268, 0.063] };
const wood = { scan: 'wood_planks', color: [0.18, 0.108, 0.06] };
const glass = { kind: KIND.glass, color: [0, 0, 0.039] };
const finishes = {
  brick: { scan: 'brick_red', color: [0.247, 0.075, 0.042] },
  white: { scan: 'plaster_smooth', color: [0.669, 0.633, 0.572] },
  cream: { scan: 'plaster_rough', color: [0.56, 0.445, 0.308] },
  yellow: { scan: 'plaster_rough', color: [0.65, 0.377, 0.091] },
  red: { scan: 'plaster_rough', color: [0.354, 0.057, 0.034] },
  green: { scan: 'wood_planks', color: [0.019, 0.096, 0.054] },
  dark: { scan: 'wood_planks', color: [0.035, 0.036, 0.033] },
  grey: { color: [0.228, 0.243, 0.254] },
};
const palette = [finishes.green, white, { color: [0.055, 0.118, 0.184] }, finishes.red, brass, iron, finishes.cream];

function bicycle(m, color) {
  for (const x of [-0.5, 0.5]) {
    const rim = Array.from({ length: 19 }, (_, j) => [x + 0.32 * Math.cos(j * Math.PI / 9), 0.34 + 0.32 * Math.sin(j * Math.PI / 9), 0]);
    m.tube(rim, 0.026, iron);
    for (let i = 0; i < 9; i++) m.tube([rim[i], rim[i + 9]], 0.004, white, 3);
  }
  m.tube([[-0.5, 0.34, 0], [0, 0.28, 0], [0.39, 0.82, 0], [-0.13, 0.8, 0], [-0.5, 0.34, 0]], 0.023, color);
  m.tube([[0, 0.28, 0], [-0.16, 0.94, 0]], 0.024, color);
  m.tube([[0.5, 0.34, 0], [0.35, 1, 0]], 0.024, color);
  m.tube([[0.35, 1, -0.25], [0.35, 1, 0.25]], 0.021, iron);
  m.box([-0.26, 0.91, -0.08], [-0.04, 0.97, 0.08], iron, '');
}

// The pavement under the displays sometimes slopes away from the door.
// Heights sampled at the stand, relative to the shop threshold.
const pavement = {
  'Fanø Skrædderi': -0.24, 'Huset Fanø': -0.11, 'WESTWIND': -0.27, 'Fri BikeShop': 0.16,
  'apotek': -0.21, 'Galleri Enggaard': -0.2, 'Salon Krøltoppen': -0.18,
  'Madsens Galleri': -0.09, 'Fanø Lys': 0.34, 'Zeezen': -0.14,
};

function goods(m, trade, i) {
  const color = (j) => palette[(i + j) % palette.length];
  if (trade === 'bike') return bicycle(m, color(2));
  if (trade === 'cloth') {
    m.tube([[-0.68, 0, 0], [-0.68, 1.67, 0], [0.68, 1.67, 0], [0.68, 0, 0]], 0.02, iron);
    for (const x of [-0.68, 0.68]) m.beam([x, 0.045, -0.26], [x, 0.045, 0.26], 0.05, 0.06, iron);
    for (let j = 0; j < 9; j++) {
      const x = j * 0.14 - 0.56, y = 0.39 + 0.06 * (j % 4), cloth = color(Math.floor(j / 3));
      m.tube([[x, 1.47, 0], [x, 1.69, 0]], 0.012, iron, 4);
      m.box([x - 0.055, y, -0.221], [x + 0.055, 1.53, 0.221], cloth, '');
      m.beam([x, 1.48, 0.18], [x - 0.029, y + 0.19, 0.33], 0.119, 0.13, cloth);
    }
    return;
  }
  if (['gallery', 'estate', 'hair', 'pharmacy'].includes(trade)) {
    for (const x of [-0.35, 0.35]) for (const z of [-0.26, 0.26]) m.beam([x, -0.065, z], [x, 1.22, 0], 0.048, 0.052, wood);
    m.box([-0.37, 0.233, -0.06], [0.37, 1.201, 0.06], wood, '');
    m.box([-0.32, 0.295, 0.061], [0.32, 1.15, 0.076], iron);
    for (let j = 0; j < 5; j++) m.box([-0.25, 0.45 + j * 0.12, 0.078], [j % 2 ? 0.12 : 0.24, 0.472 + j * 0.12, 0.085], white);
    return;
  }
  for (const x of [-0.58, 0.58]) m.box([x - 0.045, -0.15, -0.19], [x + 0.045, 0.83, 0.19], wood);
  for (const y of [0.41, 0.82]) {
    m.box([-0.68, y - 0.057, -0.23], [0.68, y, 0.23], wood, '');
    for (let j = 0; j < 7; j++) {
      const x = j * 0.184 - 0.552, h = 0.18 + 0.024 * ((i + j) % 6);
      if (trade === 'book' || trade === 'gear') {
        m.box([x - 0.077, y, -0.15], [x + 0.077, y + h, 0.18], color(j));
        m.box([x - 0.06, y + 0.1, 0.18], [x + 0.06, y + 0.13, 0.19], white);
      } else {
        const r = trade === 'wine' ? 0.052 : 0.086;
        m.at([x, y, j % 2 * 0.13 - 0.065], 0, () => {
          m.turned([[r * 0.8, 0], [r, h * 0.42], [r * 0.9, h * 0.68], [0.028, h * 0.84], [0.03, h], [0, h]], color(j), { sides: 7 });
          if (trade === 'garden') m.turned([[0.04, h], [0.116, h + 0.05], [0, h + 0.13]], finishes.green);
        });
      }
    }
  }
}

function bay(m, a, b, top, frame, door, trade) {
  const y = door ? 0.086 : 0.46;
  m.box([a, y, 0.183], [b, top, 0.22], frame);
  m.box([a + 0.063, y + 0.078, 0.225], [b - 0.063, top - 0.071, 0.234], glass);
  m.box([a - 0.05, y - 0.07, 0.173], [b + 0.05, y, 0.34], frame, '');
  m.box([a, top - 0.43, 0.228], [b, top - 0.38, 0.258], frame, '');
  if (door) {
    m.box([a, 0.08, 0.236], [b, 0.43, 0.268], frame);
    m.tube([[b - 0.123, 0.85, 0.24], [b - 0.123, 0.85, 0.341], [b - 0.123, 1.26, 0.341], [b - 0.123, 1.26, 0.24]], 0.019, brass);
    m.box([a - 0.15, -0.28, 0.15], [b + 0.15, 0.08, 0.69], finishes.grey);
  } else {
    const count = Math.ceil((b - a) / 1.13);
    for (let j = 1; j < count; j++) {
      const x = a + (b - a) * j / count;
      m.box([x - 0.026, y, 0.231], [x + 0.026, top, 0.262], frame);
    }
    if (trade === 'estate' || trade === 'gallery') {
      for (let j = 0; j < count; j++) {
        const x = a + (b - a) * (j + 0.5) / count, r = (b - a) / count * 0.35;
        m.box([x - r, 0.8, 0.235], [x + r, 1.48, 0.245], white);
        m.box([x - r * 0.86, 1, 0.246], [x + r * 0.86, 1.433, 0.25], palette[(j + 2) % palette.length]);
      }
    }
  }
}

export function frontage(m, { id, width, trade, finish, top, level, i }) {
  const r = width / 2, bright = ['cream', 'grey', 'white', 'yellow'].includes(finish);
  const frame = bright ? iron : white, eave = Math.min(2.94, top - 0.04);
  const lintel = eave - (eave < 2.45 ? 0.31 : 0.49);
  const x = width > 5 && i % 3 ? (i % 2 ? -1 : 1) * width * 0.173 : 0;
  m.at([0, level, 0], 0, () => {
    if (id === 'WESTWIND') {
      m.face([[-r, eave, 0.27], [r, eave, 0.27], [0, eave + 2.64, 0.27]], finishes.yellow);
      for (const d of [-1, 1]) m.beam([d * (r + 0.23), eave - 0.045, 0.36], [0, eave + 2.73, 0.36], 0.67, 0.21, white);
    }
    m.box([-r, -0.46, -0.04], [r, eave, 0.18], finishes[finish]);
    m.box([-r, -0.51, 0.18], [r, 0.146, 0.212], finishes.grey);
    m.box([-r, eave, 0], [r, eave + 0.071, 0.315], frame, '');
    bay(m, x - 0.53, x + 0.53, lintel, frame, true, trade);
    for (const [a, b] of [[-r + 0.163, x - 0.74], [x + 0.74, r - 0.163]]) {
      if (b - a > 0.4) bay(m, a, b, lintel, frame, false, trade);
    }
    // The thatch of No 66 overhangs the whole fascia. Mount its name in the transom.
    if (id === 'No 66') board(m, id, x, lintel - 0.22, 0.315, 0.956, 0.284, frame);
    else board(m, id, 0, (eave + lintel) / 2, 0.283, Math.min(width * 0.91, Math.max(1.38, id.length * 0.217)), eave - lintel - 0.066, frame);
    if (width > 3.8) {
      const side = x > 0 ? -1 : 1;
      m.at([side * (r - 0.97), pavement[id] ?? 0, 0.88], -side * 0.127, () => goods(m, trade, i));
      if (trade === 'cloth' && width > 6.7 && lintel > 2.25) {
        const stripe = palette[(i + 2) % palette.length];
        for (let j = 0; j < 15; j++) {
          const u = -r + (j + 0.5) * width / 15;
          m.beam([u, lintel + 0.012, 0.23], [u, lintel - 0.17, 1.34], width / 15, 0.038, j % 2 ? white : stripe);
        }
      } else if (eave > 2.75) {
        m.at([-side * (r - 0.32), 0, 0.84], Math.PI / 2, () => {
          m.box([-0.51, 2.79, -0.032], [0.76, 2.85, 0.032], iron, '');
          for (const q of [0, Math.PI]) m.at([0, 0, 0], q, () => board(m, id, 0, 2.61, 0.116, 0.95, 0.33, iron));
        });
      }
    }
  });
}
