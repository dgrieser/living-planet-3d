/**
 * Faces of the traffic signs, painted into one texture: the fixed faces on the left half, the lettering of the signs near the visitor
 * (street names, towns, stops, speed limits) in slots on the right half that are reused.
 */
import * as THREE from 'three/webgpu';

const W = 2048;
const H = 1024;
const cell = (x, y, w, h) => [x / W, y / H, (x + w) / W, (y + h) / H];
/** Faces by name: [u0, v0, u1, v1], v downwards. */
export const SIGN = Object.freeze({
  giveWay: cell(0, 0, 256, 256), stop: cell(256, 0, 256, 256), priority: cell(512, 0, 256, 256), zone: cell(768, 0, 256, 256),
  zoneDk: cell(0, 256, 256, 256), crossing: cell(256, 256, 256, 256), noCars: cell(512, 256, 256, 256), bus: cell(768, 256, 256, 256),
  busDk: cell(0, 512, 256, 256), cross: cell(0, 768, 256, 40), map: cell(256, 512, 680, 510),
});

const RED = '#b5121b';
const BLUE = '#1d4f9c';
const YELLOW = '#f2c200';
const BLACK = '#151515';
const PAPER = '#f1f1ec';
const FONT = '"DIN 1451 Std", "Bahnschrift", "Roboto Condensed", "Arial Narrow", Arial, sans-serif';

/** Slots by format: position of the block, size and number of columns and rows. */
const FORMATS = {
  strip: { x: 1024, y: 0, w: 256, h: 48, columns: 4, rows: 14 },
  board: { x: 1024, y: 680, w: 256, h: 168, columns: 4, rows: 2 },
};

export function createSigns(ctx) {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext('2d');
  const danish = ctx.areaId === 'fanoe';

  const poly = (points, fill) => {
    g.beginPath();
    points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
    g.fillStyle = fill;
    g.fill();
  };
  const disc = (x, y, r, fill) => {
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fillStyle = fill;
    g.fill();
  };
  const rect = (x, y, w, h, fill) => { g.fillStyle = fill; g.fillRect(x, y, w, h); };
  /** Text centred at x, y, squeezed to fit `width`. */
  const text = (s, x, y, size, width, fill = BLACK, weight = 600) => {
    g.font = `${weight} ${size}px ${FONT}`;
    g.fillStyle = fill;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(s, x, y, width);
  };
  /** Runs `paint` in the coordinates of a cell 256 units wide. */
  const at = ([u0, v0, u1], paint) => {
    g.save();
    g.translate(u0 * W, v0 * H);
    const k = ((u1 - u0) * W) / 256;
    g.scale(k, k);
    paint();
    g.restore();
  };

  function fixedFaces() {
    rect(0, 0, 1024, 1024, '#8d9092');
    at(SIGN.giveWay, () => {
      rect(0, 0, 256, 256, RED);
      poly([[0, 0], [256, 0], [128, 256]], RED);
      poly([[52, 33], [204, 33], [128, 184]], PAPER);
    });
    at(SIGN.stop, () => {
      rect(0, 0, 256, 256, PAPER);
      const o = (r) => Array.from({ length: 8 }, (_, i) => [128 + r * Math.cos((i + 0.5) * (Math.PI / 4)), 128 + r * Math.sin((i + 0.5) * (Math.PI / 4))]);
      poly(o(130), RED);
      text('STOP', 128, 134, 88, 196, PAPER, 700);
    });
    at(SIGN.priority, () => {
      rect(0, 0, 256, 256, PAPER);
      const o = (r) => [[128, 128 - r], [128 + r, 128], [128, 128 + r], [128 - r, 128]];
      poly(o(126), BLACK);
      poly(o(119), PAPER);
      poly(o(80), BLACK);
      poly(o(74), YELLOW);
    });
    const limit = (x, y, r, s) => {
      disc(x, y, r, RED);
      disc(x, y, r * 0.78, PAPER);
      text(s, x, y + r * 0.06, r * 1.02, r * 1.3, BLACK, 700);
    };
    at(SIGN.zone, () => {
      rect(0, 0, 256, 256, PAPER);
      limit(128, 98, 80, '30');
      text('ZONE', 128, 216, 54, 200, BLACK, 700);
    });
    at(SIGN.zoneDk, () => {
      rect(0, 0, 256, 256, PAPER);
      limit(128, 98, 80, '40');
      text('ZONE', 128, 216, 54, 200, BLACK, 700);
    });
    const walker = (x, y, k) => {
      disc(x + 6 * k, y - 48 * k, 9 * k, BLACK);
      g.strokeStyle = BLACK;
      g.lineCap = 'round';
      const limb = (w, ...p) => { g.lineWidth = w * k; g.beginPath(); p.forEach(([a, b], i) => (i ? g.lineTo(x + a * k, y + b * k) : g.moveTo(x + a * k, y + b * k))); g.stroke(); };
      limb(15, [2, -30], [-3, 0]);
      limb(8, [-3, 2], [-14, 24], [-28, 44]);
      limb(8, [-2, 2], [12, 22], [18, 46]);
      limb(6, [2, -32], [-18, -18], [-24, 0]);
      limb(6, [3, -32], [18, -14], [30, -10]);
    };
    at(SIGN.crossing, () => {
      rect(0, 0, 256, 256, BLUE);
      poly([[128, 26], [234, 218], [22, 218]], PAPER);
      for (let i = 0; i < 5; i++) poly([[58 + i * 31, 206], [70 + i * 31, 206], [78 + i * 25, 178], [70 + i * 25, 178]], BLACK);
      walker(130, 134, 1.02);
    });
    at(SIGN.noCars, () => {
      rect(0, 0, 256, 256, RED);
      disc(128, 128, 128, RED);
      disc(128, 128, 100, PAPER);
    });
    at(SIGN.bus, () => {
      rect(0, 0, 256, 256, YELLOW);
      disc(128, 128, 128, '#1d6b3c');
      disc(128, 128, 104, YELLOW);
      g.lineWidth = 20;
      g.strokeStyle = '#1d6b3c';
      g.lineCap = 'butt';
      g.beginPath();
      for (const [a, b, c, d] of [[94, 66, 94, 190], [162, 66, 162, 190], [94, 128, 162, 128]]) { g.moveTo(a, b); g.lineTo(c, d); }
      g.stroke();
    });
    at(SIGN.busDk, () => {
      rect(0, 0, 256, 256, YELLOW);
      rect(46, 74, 164, 100, BLACK);
      rect(58, 88, 140, 36, YELLOW);
      for (const x of [84, 172]) { disc(x, 178, 19, BLACK); disc(x, 178, 8, YELLOW); }
    });
    at(SIGN.cross, () => {
      rect(0, 0, 256, 40, PAPER);
      for (const x of [0, 176]) rect(x, 0, 80, 40, RED);
      rect(0, 0, 256, 3, PAPER);
      rect(0, 37, 256, 3, PAPER);
    });
    at(SIGN.map, mapFace);
    // a border of the faces' own colour keeps coarse mip levels clean
  }

  /** A hiking map: wood, meadows, paths and a legend. */
  function mapFace() {
    const h = 192;
    rect(0, 0, 256, h, '#e9e4d2');
    rect(0, 0, 256, 22, '#3f6148');
    text(danish ? 'Velkommen' : 'Willkommen', 128, 12, 15, 220, PAPER);
    g.save();
    g.beginPath();
    g.rect(8, 28, 168, h - 36);
    g.clip();
    rect(8, 28, 168, h, danish ? '#cfe0e6' : '#d7e2bd');
    let seed = 5;
    const r = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let i = 0; i < 16; i++) { g.globalAlpha = 0.8; disc(8 + r() * 168, 28 + r() * 160, 9 + r() * 22, danish ? ['#e6dcb4', '#a9c48f'][i % 2] : ['#8fb377', '#a9c48f', '#c3d6a4'][i % 3]); }
    g.globalAlpha = 1;
    for (const [c, w, n] of [['#ffffff', 4, 3], ['#c8503c', 1.8, 3], ['#4c8ab8', 2.2, 2]]) {
      for (let i = 0; i < n; i++) {
        g.beginPath();
        let x = 0;
        let y = 40 + r() * 130;
        g.moveTo(x, y);
        while (x < 180) { const a = x + 24; const b = y + (r() - 0.5) * 50; g.quadraticCurveTo(x + 12, y + (r() - 0.5) * 40, a, b); x = a; y = b; }
        g.strokeStyle = c;
        g.lineWidth = w;
        g.stroke();
      }
    }
    disc(96, 104, 4, RED);
    g.restore();
    for (let i = 0; i < 11; i++) rect(184, 34 + i * 13, 40 + ((i * 37) % 24), 3.4, '#5b5a52');
    for (let i = 0; i < 3; i++) rect(184, 176 - i * 9, 30, 2.4, '#8a8678');
  }

  // --- lettering -------------------------------------------------------------------------------------------------------------
  const slots = Object.fromEntries(Object.entries(FORMATS).map(([name, f]) => [name, Array.from({ length: f.columns * f.rows }, (_, i) => ({
    key: '', used: -1, x: f.x + (i % f.columns) * f.w, y: f.y + Math.floor(i / f.columns) * f.h, w: f.w, h: f.h,
  }))]));
  let clock = 0;

  const letter = {
    street(s, { w, h }) {
      rect(0, 0, w, h, danish ? PAPER : BLUE);
      rect(3, 3, w - 6, h - 6, danish ? BLACK : PAPER);
      rect(5, 5, w - 10, h - 10, danish ? PAPER : BLUE);
      text(s, w / 2, h / 2 + 1, 28, w - 24, danish ? BLACK : PAPER);
    },
    stop(s, { w, h }) {
      rect(0, 0, w, h, danish ? YELLOW : PAPER);
      text(s, w / 2, h / 2 + 1, 25, w - 14, BLACK);
    },
    town(s, { w, h }) {
      if (danish) {
        rect(0, 0, w, h, PAPER);
        g.strokeStyle = BLACK;
        g.lineWidth = 4;
        g.strokeRect(4, 4, w - 8, h - 8);
        text(s, w / 2, 40, 40, w - 36, BLACK);
        // the skyline of every Danish town sign
        poly([[24, 150], [24, 120], [44, 104], [64, 120], [64, 112], [84, 96], [104, 112], [104, 124], [112, 124], [112, 92], [118, 70], [124, 92], [124, 110], [146, 96], [168, 110], [168, 122], [188, 108], [208, 122], [232, 122], [232, 150]], BLACK);
        return;
      }
      rect(0, 0, w, h, YELLOW);
      g.strokeStyle = BLACK;
      g.lineWidth = 4;
      g.strokeRect(5, 5, w - 10, h - 10);
      const town = s === 'Lübbecke';
      text(s, w / 2, town ? 62 : 52, 46, w - 28, BLACK, 700);
      if (!town) text('Stadt Lübbecke', w / 2, 96, 22, w - 36, BLACK, 500);
      text('Kreis', w / 2, town ? 108 : 122, 20, w - 36, BLACK, 500);
      text('Minden-Lübbecke', w / 2, town ? 134 : 146, 22, w - 36, BLACK, 500);
    },
    limit(s, { w, h }) {
      g.save();
      g.scale(1, h / w);
      rect(0, 0, w, w, RED);
      disc(w / 2, w / 2, w / 2, RED);
      disc(w / 2, w / 2, w * 0.4, PAPER);
      text(s, w / 2, w * 0.53, w * (s.length > 2 ? 0.42 : 0.52), w * 0.68, BLACK, 700);
      g.restore();
    },
    canal(s, { w, h }) {
      rect(0, 0, w, h, PAPER);
      g.strokeStyle = BLACK;
      g.lineWidth = 5;
      g.strokeRect(5, 5, w - 10, h - 10);
      text(s, w / 2, h / 2 + 4, 88, w - 30, BLACK, 700);
    },
  };
  const FORMAT_OF = { street: 'strip', stop: 'strip', town: 'board', limit: 'board', canal: 'board' };

  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.anisotropy = ctx.quality.anisotropy;
  texture.name = 'signs';
  fixedFaces();
  rect(1024, 0, 1024, 1024, PAPER);

  return {
    texture,
    /** Middle of a face in the plain colour of a sign with lettering. */
    plain(variant) {
      const [u0, v0] = { street_name: danish ? SIGN.zone : SIGN.crossing, town: danish ? SIGN.zone : SIGN.busDk }[variant] ?? SIGN.zone;
      return cell(u0 * W + 6, v0 * H + 6, 4, 4);
    },
    /** Cell with the lettering `s` in a style of `letter`; paints it if it is not there yet. */
    slot(style, s) {
      const key = `${style}|${s}`;
      const list = slots[FORMAT_OF[style]];
      clock++;
      let slot = list.find((q) => q.key === key);
      if (!slot) {
        slot = list.reduce((a, b) => (b.used < a.used ? b : a));
        slot.key = key;
        g.save();
        g.translate(slot.x, slot.y);
        g.beginPath();
        g.rect(0, 0, slot.w, slot.h);
        g.clip();
        letter[style](s, slot);
        g.restore();
        texture.needsUpdate = true;
      }
      slot.used = clock;
      return cell(slot.x + 0.5, slot.y + 0.5, slot.w - 1, slot.h - 1);
    },
    dispose() { texture.dispose(); },
  };
}
