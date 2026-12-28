/** The pilot hut at Kikkebjerg. The ship print, the compass, the metal
 * interpretation panels and sprays of needles share a single sheet. */
import { KIND } from './kit.js';

export function pilotSheet() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1024;
  const c = canvas.getContext('2d');
  let seed = 1890;
  const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const line = (x, y, a, b, w, color) => {
    c.strokeStyle = color;
    c.lineWidth = w;
    c.beginPath(); c.moveTo(x, y); c.lineTo(a, b); c.stroke();
  };
  c.fillStyle = '#d6cdb9';
  c.fillRect(0, 0, 512, 512);
  const blue = '#212d4a';
  c.beginPath(); c.arc(256, 256, 224, 0, Math.PI * 2);
  c.lineWidth = 3; c.strokeStyle = blue; c.stroke();
  c.save();
  c.clip();
  // Broken ink in the sky and wet reflections below the hull.
  for (let i = 0; i < 1450; i++) {
    const x = rnd() * 512, y = rnd() * 512;
    c.globalAlpha = rnd() * (y > 340 ? 0.79 : y < 130 ? 0.38 : 0.12);
    line(x, y, x + rnd() * 110, y + rnd() * 5, 1 + rnd() * 5, blue);
  }
  c.restore();
  c.fillStyle = blue;
  c.fill(new Path2D('M72 305 L155 315 L299 317 L369 290 L432 275 L394 353 L170 359 L107 346 Z'));
  c.fillRect(124, 273, 113, 44);
  c.fillRect(145, 251, 74, 26);
  for (let i = 0; i < 4; i++) line(151 + i * 18, 262, 161 + i * 18, 262, 9, '#b7b7b8');
  for (const [x, y] of [[151, 92], [307, 135]]) {
    line(x, 321, x - 15, y, 5, blue);
    line(x - 15, y + 22, x + 120, 294, 2, blue);
    line(x - 15, y + 29, x - 68, 308, 1, blue);
    line(x - 9, y + 65, x + 73, y + 34, 3, blue);
    for (let i = 0; i < 4; i++) line(x - 14, y + 34, x - i * 8, 303, 1, blue);
  }
  line(72, 299, 405, 287, 3, blue);
  line(136, 90, 291, 136, 1, blue);
  for (let i = 0; i < 54; i++) {
    const x = rnd() * 330 + 86;
    line(x, 339, x - 2, 353 + rnd() ** 4 * 123, 1 + rnd() * 2, '#212d4a70');
  }
  for (let j = 0; j < 26; j++) for (let i = 0; i < 9; i++) {
    const x = i * 68 - (j % 2) * 34;
    c.fillStyle = '#eddec9'; c.globalAlpha = 0.09 + rnd() * 0.31;
    c.fillRect(x, j * 20, 66, 18);
    line(x, j * 20, x + 68, j * 20, 1, '#716c67');
  }
  c.globalAlpha = 1;
  c.fillStyle = '#684630'; c.fillRect(0, 520, 512, 108);
  c.fillStyle = '#e2c6a3'; c.textAlign = 'center'; c.font = '56px serif';
  c.fillText('LODSHUSET', 256, 594);
  c.fillStyle = '#374239'; c.fillRect(0, 640, 512, 380);
  c.fillStyle = '#f1ead6'; c.fillRect(14, 654, 484, 352);
  c.fillStyle = blue; c.font = 'bold 22px sans-serif'; c.fillText('Kikkebjerget', 105, 690);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 36; j++) {
    const x = 28 + i * 158;
    if (i === 0 && j > 18 || i === 1 && j < 9) continue;
    line(x, 711 + j * 8, x + 97 + rnd() * 47, 711 + j * 8, 2.4, '#66635a');
  }
  c.drawImage(canvas, 0, 0, 512, 512, 188, 667, 132, 108);
  c.fillStyle = '#87bdd1'; c.fillRect(28, 875, 138, 108);
  c.fillStyle = '#a6b27f'; c.fill(new Path2D('M39 880 L91 887 L147 975 L114 975 L56 910 Z'));
  // Compass rose and inset cardinal letters.
  c.beginPath(); c.arc(768, 252, 216, 0, Math.PI * 2);
  c.fillStyle = '#aa9284'; c.fill();
  c.save(); c.translate(768, 252);
  for (const letter of 'NESV') {
    c.fillStyle = '#555259'; c.fill(new Path2D('M0 0 L0 -207 L-37 -36 Z'));
    c.fillStyle = '#c9b2a1'; c.fill(new Path2D('M0 0 L0 -207 L37 -36 Z'));
    c.fillStyle = '#252933'; c.fillRect(-34, -249, 68, 55);
    c.fillStyle = '#f4e3ba'; c.font = '40px serif'; c.fillText(letter, 0, -207);
    c.rotate(Math.PI / 2);
  }
  c.restore();
  // Needle sprays with gaps around every twig, used at the ends of the pine's limbs.
  for (let j = 0; j < 44; j++) {
    const a = rnd() * Math.PI * 2, r = rnd() * 165;
    const x = 768 + Math.sin(a) * r, y = 768 + Math.cos(a) * r;
    line(768, 768, x, y, 5, '#473c27');
    for (let i = 0; i < 205; i++) {
      const t = rnd() * Math.PI * 2, l = rnd() * 48;
      const u = x + Math.cos(t) * l, v = y + Math.sin(t) * l;
      const k = rnd() + (768 - v) / 326;
      line(u, v, u + 20 * Math.cos(t), v + 22 * Math.sin(t) - 6, 2.8 + rnd() * 5,
        k < 0.21 ? '#23351c' : k < 0.54 ? '#394c24' : k < 0.95 ? '#506532' : '#829348');
    }
  }
  return canvas;
}

export function print(m, corners, x, y, width, height, reverse = false) {
  const a = (x + 2) / 1024, b = (x + width - 2) / 1024, u = (y + 2) / 1024, v = (y + height - 2) / 1024;
  m.face(corners, { kind: KIND.rail, color: [0.8, 0, 0] }, { uv: [[a, v], [b, v], [b, u], [a, u]], flip: reverse });
}


const brick = { scan: 'brick_red', color: [0.27, 0.091, 0.061] };
const trim = { color: [0.73, 0.71, 0.66] };
const felt = { color: [0.048, 0.045, 0.041] };
const beam = { scan: 'wood_planks', color: [0.38, 0.213, 0.085] };
const board = { scan: 'wood_planks', color: [0.103, 0.058, 0.032] };
const green = { color: [0.022, 0.061, 0.05] };
const plaster = { scan: 'plaster_rough', color: [0.53, 0.485, 0.407] };
const rect = (w, low, high, z) => [[-w, low, z], [w, low, z], [w, high, z], [-w, high, z]];

// The white sash is a blind exterior light. Inside, three little
// portholes pierce the limewash between the galvanized uprights.
function lights(m) {
  m.face(rect(0.65, 0.96, 2.04, -0.073), { kind: KIND.glass, color: [0, 0, 0] });
  const ports = [[0.217, 1.17], [-0.235, 1.51], [0.217, 1.85]];
  const ring = (x, y, z, r) => Array.from({ length: 20 }, (_, i) =>
    [x + r * Math.cos(i * Math.PI / 10), y + r * Math.sin(i * Math.PI / 10), z]);
  m.face(rect(0.65, 0.96, 2.04, -0.193), plaster, { flip: true, holes: ports.map(([x, y]) => ring(x, y, -0.193, 0.112)) });
  const zinc = { kind: KIND.metal, color: [0.39, 0.4, 0.39] };
  for (const [x, y] of ports) {
    const rim = ring(x, y, -0.204, 0.117);
    m.tube([...rim, rim[0]], 0.017, zinc, 8);
    m.tube([[x, y, -0.204], [x, y, -0.133]], 0.108, trim, 20);
    m.face(ring(x, y, -0.162, 0.111), { color: [0.84, 0.91, 0.94] }, { flip: true });
    m.oval([x, y, -0.163], [0.102, 0.102, 0.016], { color: [0.59, 0.74, 0.82] }, 16);
  }
  for (const x of [-1.77, -0.62, 0.62, 1.77]) m.box([x - 0.023, 0.1, -0.222], [x + 0.023, 2.51, -0.193], zinc);
}

export function hut(m) {
  // South gable. The north door opens out onto the paved lookout.
  m.box([-1.52, -0.29, -2.35], [1.52, 0.1, 2.35], { color: [0.19, 0.164, 0.12] });
  m.box([-1.52, 0.1, 2.13], [1.52, 2.52, 2.35], brick);
  m.box([-1.52, 2.21, -2.35], [1.52, 2.52, -2.13], brick, '');
  for (const d of [-1, 1]) {
    m.at([d * 1.05, 0, 0], 0, () => m.box([-0.47, 0.1, -2.35], [0.47, 2.21, -2.13], brick));
    m.box([d * 0.551 - 0.045, 0.1, -2.38], [d * 0.551 + 0.045, 2.22, -2.11], green);
    const gable = [[-1.52, 2.515, 2.35 * d], [1.52, 2.515, 2.35 * d], [0, 3.17, 2.35 * d]];
    m.face(gable, brick, { flip: d < 0 });
    m.face(gable.map(([x, y]) => [x, y, d * 2.125]), plaster, { flip: d > 0 });
    m.at([1.52 * d, 0, 0], d * Math.PI / 2, () => {
      m.box([-2.13, 0.1, -0.19], [2.13, 0.96, 0], brick);
      m.box([-2.13, 2.04, -0.19], [2.13, 2.52, 0], brick, '');
      for (const x of [-2.13, 0.65]) m.box([x, 0.96, -0.19], [x + 1.48, 2.04, 0], brick);
      lights(m);
      for (const x of [-0.65, 0, 0.65]) {
        const w = x === 0 ? 0.023 : 0.033;
        m.box([x - w, 0.96, -0.12], [x + w, 2.04, -0.016], trim);
      }
      for (const y of [0.97, 1.32, 1.68, 2.03]) m.box([-0.65, y - 0.019, -0.1], [0.65, y + 0.019, -0.018], trim);
      m.box([-0.69, 0.91, -0.1], [0.69, 0.956, 0.05], trim, '');
      m.box([-2.18, 0.29, -0.01], [2.18, 0.345, 0.23], board, '');
      for (let i = -2; i <= 2; i++) m.beam([i * 0.9, 0.15, 0], [i * 0.9, 0.29, 0.18], 0.03, 0.04, felt);
      for (const [l, b, r, t] of [[-2.13, 0.1, 2.13, 0.96], [-2.13, 2.04, 2.13, 2.52], [-2.13, 0.96, -0.65, 2.04], [0.65, 0.96, 2.13, 2.04]]) {
        m.box([l, b, -0.193], [r, t, -0.189], plaster);
      }
      for (const x of [-1.4, 1.4]) m.at([x, 0, -0.196], Math.PI, () => print(m, rect(0.61, 0.53, 1.75, 0), 0, 0, 512, 512));
    });
    const roof = [[0, 3.23, -2.6], [0, 3.23, 2.6], [d * 1.82, 2.47, 2.6], [d * 1.82, 2.47, -2.6]];
    m.slab(d > 0 ? roof : roof.reverse(), felt, 0.086, trim);
    for (let i = -2; i <= 2; i++) {
      const z = i * 0.97;
      m.beam([0, 3.05, z], [d * 1.4, 2.46, z], 0.088, 0.14, beam);
      m.beam([0, 2.47, z], [d * 1.4, 2.47, z], 0.084, 0.13, beam);
      m.box([d * 0.88 - 0.056, 2.61, z - 0.05], [d * 0.88 + 0.056, 2.71, z + 0.05], felt, '');
      m.box([d * 0.88 - 0.04, 2.598, z - 0.04], [d * 0.88 + 0.04, 2.61, z + 0.04], { kind: KIND.lamp, color: [0.39, 0.31, 0.19] }, '');
    }
  }
  m.box([-0.6, 2.17, -2.38], [0.6, 2.24, -2.11], green, '');
  m.at([0.55, 0, -2.39], -1.88, () => {
    m.box([-1.07, 0.12, -0.05], [0, 2.18, 0], green, '');
    m.tube([[-0.98, 1.06, 0], [-0.98, 1.06, 0.08], [-0.85, 1.06, 0.08]], 0.014, trim);
  });
  // Sand underfoot, blue prints on limewash.
  m.box([-1.33, 0.088, -2.12], [1.33, 0.11, 2.13], { scan: 'plaster_rough', color: [0.51, 0.412, 0.285] });
  m.at([0, 0, 2.127], Math.PI, () => print(m, rect(1.33, 0.1, 2.54, 0), 0, 0, 512, 512));
  m.box([-0.46, 1.98, 2.34], [0.46, 2.12, 2.41], board, '');
  m.box([-0.29, 2.33, 2.34], [0.29, 2.45, 2.41], board, '');
  print(m, rect(0.44, 1.99, 2.11, 2.414), 0, 520, 512, 108);
  // A tiny three-masted ship on the ridge.
  m.tube([[0, 3.2, -1.6], [0, 3.84, -1.6]], 0.015, felt);
  m.at([0, 3.61, -1.6], -0.86, () => {
    m.beam([-0.32, 0, 0], [0.34, 0.035, 0], 0.057, 0.052, felt);
    for (const x of [-0.19, -0.02, 0.15]) {
      const h = 0.32 - Math.abs(x) * 0.42;
      m.tube([[x, 0, 0], [x, h, 0]], 0.009, felt);
      m.box([x - 0.13, 0.07, -0.01], [x, h - 0.035, 0.01], trim, '');
    }
  });
}
