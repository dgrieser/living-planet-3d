/** Shared rest-pose markings. The upper half is fur for deer and rabbits.
 * The lower half holds the fawn's flank, the cock's breast and folded wing.
 * No per-animal canvases, textures or changes to the material during play. */
// Run from the repository root with Node and ImageMagick 7.
import { spawn } from 'node:child_process';

const size = 768;
function coatTexture() {
  const data = new Uint8ClampedArray(size * size * 4);
  let seed = 127;
  const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  data.fill(255);
  const half = size / 2;
  const paint = (x, y, r, g, b) => {
    const p = (y * size + x) * 4;
    data[p] = r;
    data[p + 1] = g;
    data[p + 2] = b;
  };
  // Chestnut sides, warm cream belly, dark dorsal stripe. Spots follow
  // the curve of the spine in irregular broken lines, thinning at the neck.
  for (let y = 0; y < half; y++) {
    const t = y / half;
    const dark = Math.max(0, t - 0.62) * 135;
    const light = Math.max(0, 0.36 - t) * 270;
    for (let x = 0; x < half; x++) paint(x, y + half, 184 - dark + light * 0.76, 110 - dark + light, 60 - dark * 0.74 + light);
  }
  for (let row = 0; row < 5; row++) {
    for (let x = 51 + rnd() * 22; x < 298; x += 17 + rnd() * 22) {
      if (row > 1 && rnd() < 0.39) continue;
      const cy = half + 296 - 36 * row + Math.sin(x / 40) * 10 + rnd() * 14;
      const r = 4.5 + rnd() * 4.65;
      for (let v = -14; v <= 14; v++) for (let u = -14; u <= 14; u++) {
        const d = Math.sqrt((u * 1.17) ** 2 + (v + u * 0.4) ** 2) / r;
        if (d < 1 + rnd() * 0.15) paint(Math.round(x) + u, Math.round(cy) + v, 254 - d * 24, 246 - d * 43, 216 - d * 67);
      }
    }
  }

  // Overlapping feathers with a dark subterminal crescent, pale tips,
  // and a shaft. Stagger successive rows to break up the silhouette.
  for (const wing of [false, true]) {
    const height = half / 2;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < half; x++) paint(x + half, y + half + (wing ? height : 0), 86, 51, 35);
    }
    for (let row = -1; row < 13; row++) {
      const cy = row * 17;
      for (let col = -1; col <= 19; col++) {
        const cx = col * 23 + (row % 2) * 11 + rnd() * 3;
        const shade = rnd() * 32;
        for (let j = -19; j <= 4; j++) for (let i = -12; i <= 12; i++) {
          const y = Math.round(cy + j - (wing ? 0.15 : 0.33) * i);
          const x = Math.round(cx + i + j * (wing ? 0.89 : 0.22));
          if (y < 0 || y >= height || x < 0 || x >= half) continue;
          const d = Math.sqrt((i / 12) ** 2 + (j / 20) ** 2);
          if (d > 1) continue;
          const p = x + half, q = y + half + (wing ? height : 0);
          const v = shade + (i === 0 ? 34 : 0) - 25 * d;
          if (d > 0.9 && wing) paint(p, q, 231, 207, 165);
          else if (d > 0.69 && d < 0.88) paint(p, q, 66 + v, 45 + v, 34 + v);
          else if (wing && y > 114) paint(p, q, 148 + v, 139 + v, 118 + v);
          else paint(p, q, (wing ? 154 : 184) + v, 90 + v, (wing ? 54 : 31) + v);
        }
      }
    }
  }
  // Agouti guard hairs with pale tips. Vary direction in tufts and
  // soften the boundaries of spots and feathers with shorter strokes.
  for (let i = 0; i < 154000; i++) {
    const x = Math.floor(rnd() * size), y = Math.floor(rnd() * size);
    const fur = y < half;
    const v = 215 + rnd() * 68 - rnd() ** 3 * 119;
    const dy = 0.22 + 0.24 * Math.sin(x * 0.08 + y * 0.13) + 0.38 * rnd();
    const length = fur ? 5 : 3;
    const src = (y * size + x) * 4;
    for (let j = 0; j < length && x + j < size; j++) {
      const yy = y + Math.floor(j * dy);
      if (yy >= size || (fur && yy >= half)) break;
      const p = (yy * size + x + j) * 4;
      for (let c = 0; c < 3; c++) data[p + c] = fur ? v + j * 2 : data[src + c] + (v - 221) * 0.17;
    }
  }
  return data;
}

const encoder = spawn('magick', ['-size', size + 'x' + size, '-depth', '8', 'rgba:-', '-quality', '84', 'public/earth/models/coats.webp'], { stdio: ['pipe', 'inherit', 'inherit'] });
encoder.stdin.end(Buffer.from(coatTexture().buffer));
encoder.on('exit', (code) => { process.exitCode = code ?? 1; });
