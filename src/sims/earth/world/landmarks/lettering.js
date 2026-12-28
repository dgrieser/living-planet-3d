import { KIND } from './kit.js';
import { retail } from '../houses/retail.js';

// One mipmapped sheet shared by both towns, the resort and recreation sites.
const names = [...retail.map(([name]) => name), 'Pirat Golf', 'Pirat Minigolf', 'Feriecenter Vesterhavet', 'P', 'Sønderho  ↑', 'PIRAT MINIGOLF  ►', 'Billetter', 'Minigolf'];
const styles = {
  'Pirat Golf': ['#977859', '#151820', 'bold 91px Georgia'],
  'Pirat Minigolf': ['#c5a680', '#24180f', 'bold 62px Georgia'],
  'P': ['#165098', '#fff', 'bold 89px sans-serif'],
  'SALT': ['#fffefa', '#1d1b1a', '46px Georgia'],
  'WESTWIND': ['#e1ac55', '#251e16', 'bold 57px sans-serif'],
  'apotek': ['#af3934', '#e6d9ba', '64px Georgia'],
  'BYGMA': ['#feffff', '#303c51', 'bold italic 75px sans-serif'],
  'Dagli’Brugsen': ['#ba2524', '#fff', 'bold 59px sans-serif'],
  'Fanø Boghandel': ['#893932', '#f4e3bf', 'bold 47px Georgia'],
  'No 66': ['#282426', '#fefcf3', '64px Georgia'],
  'Fanø Lys': ['#202122', '#f4e7c4', 'italic 64px Georgia'],
  'Vinlageret': ['#5b2224', '#efe4c5', '57px Georgia'],
  'Esmark': ['#fff', '#1966af', 'bold italic 64px sans-serif'],
  'EDC': ['#183374', '#fff', 'bold 68px sans-serif'],
  'Nybolig': ['#fff', '#23705e', 'bold 68px sans-serif'],
};

export function villageSigns() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 2048;
  const c = canvas.getContext('2d');
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  names.forEach((name, i) => {
    const light = ['white', 'cream', 'grey'].includes(retail[i]?.[2]);
    const [bg, ink, font] = styles[name] ?? (light
      ? ['#242828', '#fcf2d9', '52px Georgia'] : ['#f1ede0', '#262729', 'bold 50px sans-serif']);
    const x = i % 4 * 512, y = Math.floor(i / 4) * 96;
    c.fillStyle = bg;
    c.fillRect(x, y, 512, 96);
    c.fillStyle = ink;
    c.font = font;
    c.fillText(name, x + 256, y + 51, name === 'P' ? 71 : name === 'Pirat Golf' ? 341 : 460);
    if (name === 'Pirat Golf') {
      c.save();
      c.strokeStyle = ink;
      c.lineWidth = 5;
      for (const dx of [47, 465]) for (const d of [-1, 1]) {
        c.beginPath();
        c.moveTo(x + dx - d * 25, y + 15);
        c.quadraticCurveTo(x + dx - d * 10, y + 58, x + dx + d * 27, y + 78);
        c.moveTo(x + dx - d * 29, y + 36);
        c.lineTo(x + dx - d * 6, y + 19);
        c.stroke();
      }
      c.restore();
    }
  });
  // Numbered pin flags below the sign rows.
  for (let i = 0; i < 18; i++) {
    const x = 1024 + i % 8 * 128, y = 1728 + Math.floor(i / 8) * 96;
    c.fillStyle = '#be1544'; c.fillRect(x, y, 128, 96);
    c.fillStyle = '#fff6db'; c.beginPath(); c.arc(x + 64, y + 48, 34, 0, 2 * Math.PI); c.fill();
    c.font = 'bold 44px sans-serif'; c.fillStyle = '#b60e34'; c.fillText(String(i + 1), x + 64, y + 51);
  }
  return canvas;
}

export function board(m, name, x, y, z, w, h, frame) {
  const i = names.indexOf(name);
  if (i < 0) throw new Error('Missing sign ' + name);
  const width = name === 'P' ? 86 : 500;
  const u = (i % 4 * 512 + (512 - width) / 2) / 2048, v = (Math.floor(i / 4) * 96 + 5) / 2048;
  const du = width / 2048, dv = 86 / 2048;
  const a = x - w / 2, b = x + w / 2, low = y - h / 2, high = y + h / 2;
  m.box([a - 0.024, low - 0.025, z - 0.094], [b + 0.024, high + 0.025, z - 0.009], frame, '');
  m.quad([a, low, z], [b, low, z], [b, high, z], [a, high, z], { kind: KIND.rail, color: [0.49, 0, 0] },
    { uv: [[u, v + dv], [u + du, v + dv], [u + du, v], [u, v]] });
}
