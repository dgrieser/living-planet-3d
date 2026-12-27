/**
 * Small landscapes for the moments, drawn as layered silhouettes: a sky in the colours of the hour, haze between the
 * layers, and one shape that says which place it is.
 */
const NS = 'http://www.w3.org/2000/svg';
const W = 160;
const H = 100;

/** sky from top to horizon, the light (x, y, radius, colour), the layers from far to near */
const MOODS = {
  evening: { sky: ['#5f86b8', '#c9b9b0', '#f4c98f'], light: [118, 52, 6, '#fff0cf'], land: ['#8b8794', '#5d5a63', '#2f2d36'], accent: '#ffcf87' },
  dawn: { sky: ['#4c6799', '#c79aa4', '#f7c79c'], light: [44, 56, 6, '#fff3d8'], land: ['#9a93a8', '#66637d', '#2c2f42'], accent: '#ffe3bd', fog: 0.75 },
  spring: { sky: ['#7fb2d9', '#bfdce6', '#eef5dc'], light: [128, 22, 5, '#fffdf0'], land: ['#9fc07a', '#5f9148', '#2f5327'], accent: '#d8ef9a' },
  bloom: { sky: ['#4f93d1', '#a7d0ec', '#e9f3ee'], light: [136, 20, 5, '#fffdf0'], land: ['#6d8f9c', '#4f7a4a', '#f0cf2e'], accent: '#ffe45c' },
  mist: { sky: ['#8fa3b5', '#cfcfcd', '#f3ddc2'], light: [80, 54, 5, '#fff6e2'], land: ['#a9adad', '#7c8279', '#3f463e'], accent: '#f8e8d0', fog: 0.8 },
  snow: { sky: ['#27385f', '#5b6f99', '#c2a7ae'], light: null, land: ['#7685a4', '#c9d4e6', '#eef3fa'], accent: '#ffc873', flakes: true },
  night: { sky: ['#050a1c', '#0e1a3a', '#27355f'], light: null, land: ['#1a2443', '#0f1730', '#070b18'], accent: '#ffc46b', stars: true },
  sunset: { sky: ['#3e5f97', '#d98d74', '#ffbf6b'], light: [52, 57, 7, '#fff0bd'], land: ['#b0685a', '#7c5a5c', '#3f3a48'], accent: '#ffd694' },
  storm: { sky: ['#2c3644', '#5b6670', '#b9a585'], light: null, land: ['#4a5963', '#33434d', '#1c272f'], accent: '#e8edf0', clouds: true },
  heather: { sky: ['#6f9bcb', '#cbd3dc', '#f6d9b0'], light: [30, 44, 6, '#fff2d2'], land: ['#8a93ad', '#a56f9d', '#6b3f70'], accent: '#d79bd0' },
  morning: { sky: ['#78aedb', '#c4dfee', '#f8efd9'], light: [126, 30, 6, '#fffbe8'], land: ['#9db3a7', '#6f8f63', '#3f5539'], accent: '#c0563f' },
  blue: { sky: ['#101d42', '#2f4a83', '#b58a86'], light: null, land: ['#2a3a62', '#18264a', '#0b1226'], accent: '#ffc46b' },
  noon: { sky: ['#4b8fd0', '#8fc3e6', '#d6ecf2'], light: null, land: ['#7fb3c4', '#c9b98f', '#e6d9b4'], accent: '#7a6a55' },
};

/** Rolling ground: a filled line through a few sine waves. */
function hill(base, height, phase, pitch = 1) {
  let d = `M0 ${H}`;
  for (let x = 0; x <= W; x += 4) {
    const y = base - height * (0.55 + 0.3 * Math.sin(x * 0.035 * pitch + phase) + 0.15 * Math.sin(x * 0.09 * pitch + phase * 2.3));
    d += `L${x} ${y.toFixed(1)}`;
  }
  return `${d}L${W} ${H}Z`;
}
const random = (seed) => { let s = seed; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; };
/** A closed skyline of gabled houses. */
function houses(base, seed, size = 1) {
  const r = random(seed);
  let d = `M0 ${H}L0 ${base}`;
  let x = 0;
  while (x < W) {
    const w = (9 + r() * 10) * size;
    const h = (7 + r() * 7) * size;
    const roof = (5 + r() * 4) * size;
    d += `L${x} ${base - h}L${x + w / 2} ${base - h - roof}L${x + w} ${base - h}`;
    x += w;
  }
  return `${d}L${W} ${H}Z`;
}
function windows(base, seed, count, color, size = 1) {
  const r = random(seed);
  return Array.from({ length: count }, () => `<rect x="${(r() * (W - 6)).toFixed(1)}" y="${(base - 2 - r() * 7 * size).toFixed(1)}" width="${1.6 * size}" height="${2.2 * size}" fill="${color}" opacity="${(0.55 + r() * 0.45).toFixed(2)}"/>`).join('');
}
const church = (x, base, color) => `<path d="M${x} ${base}V${base - 27}L${x + 4.5} ${base - 47}L${x + 9} ${base - 27}V${base - 15}L${x + 13} ${base - 19}L${x + 31} ${base - 19}V${base}Z" fill="${color}"/>`;

const SCENES = {
  town: (m) => `<path d="${hill(68, 10, 2)}" fill="${m.land[0]}"/>${church(52, 78, m.land[1])}<path d="${houses(80, 11)}" fill="${m.land[1]}"/><path d="${houses(96, 29, 1.6)}" fill="${m.land[2]}"/>${windows(92, 5, 9, m.accent, 1.5)}`,
  ridge: (m) => `<path d="${hill(66, 9, 0.4, 0.8)}" fill="${m.land[0]}"/><path d="${hill(78, 14, 2.2, 0.8)}" fill="${m.land[1]}"/>${m.stars ? windows(80, 17, 22, m.accent, 0.7) : ''}<path d="${hill(98, 20, 4.4, 0.7)}" fill="${m.land[2]}"/>`,
  forest: (m) => {
    const trunk = (x, w, c, o = 1) => `<path d="M${x} -2h${w}l${w * 0.25} ${H + 4}h${-w * 1.5}Z" fill="${c}" opacity="${o}"/>`;
    return `<rect width="${W}" height="${H}" fill="${m.accent}" opacity=".55"/>${[18, 47, 71, 96, 122, 143].map((x) => trunk(x, 4, '#8fa678', 0.8)).join('')}<path d="${hill(88, 6, 1)}" fill="${m.land[1]}"/>${trunk(30, 9, '#56604a')}${trunk(84, 7, '#606b52')}${trunk(128, 12, '#454e3b')}<path d="${hill(98, 6, 3)}" fill="${m.land[2]}"/><circle cx="14" cy="4" r="26" fill="${m.land[1]}" opacity=".85"/><circle cx="66" cy="-8" r="26" fill="#86b558" opacity=".9"/><circle cx="116" cy="-6" r="28" fill="${m.land[1]}" opacity=".85"/><circle cx="156" cy="2" r="22" fill="#86b558" opacity=".9"/>`;
  },
  fields: (m) => `<path d="${hill(60, 12, 1.2, 0.8)}" fill="${m.land[0]}"/><path d="${hill(66, 5, 3, 2.6)}" fill="${m.land[1]}"/><path d="M0 100V68L160 62V100Z" fill="${m.land[2]}"/><path d="M62 100 84 66H88L92 100Z" fill="${m.land[1]}" opacity=".5"/>`,
  bog: (m) => `<path d="${hill(64, 6, 1.5, 2)}" fill="${m.land[0]}"/><path d="M0 72H160V100H0Z" fill="${m.sky[1]}"/><path d="M0 72C40 69 60 78 104 74S150 70 160 73V80C120 78 110 86 70 83S20 84 0 80Z" fill="${m.land[1]}"/><path d="M0 100V92C30 88 60 95 96 93S140 88 160 90V100Z" fill="${m.land[2]}"/><path d="M30 92V52M30 62l-7-6M30 68l8-7M124 90V60M124 68l6-5" stroke="${m.land[2]}" stroke-width="1.6" fill="none"/>`,
  seals: (m) => `<path d="M0 49H160V100H0Z" fill="#5389a7"/><path d="M0 66Q85 43 152 67Q133 81 0 84Z" fill="${m.land[1]}"/><path d="M22 68l-7 -4 3 6q28 8 39 -5l4 -6q0 -9 -9 -4l-5 7q-14 -3 -25 6M82 67l-5 -3 2 5q22 5 35 -2l-4 -4q-14 -5 -28 4" fill="#344853"/><path d="M19 90l49 -2 -12 3zM106 80l49 -1 -26 3z" fill="${m.sky[2]}"/>`,
  beach: (m) => `<path d="M0 60H160V100H0Z" fill="${m.land[1]}"/><path d="M40 60H64L74 100H22Z" fill="${m.light?.[3]}" opacity=".5"/><path d="M0 76C40 72 90 82 160 70V100H0Z" fill="${m.land[0]}"/><path d="M0 84C30 80 60 88 110 83S150 80 160 82V88C120 87 100 92 60 90S20 90 0 90Z" fill="${m.sky[2]}" opacity=".7"/><path d="M160 60C140 62 128 70 118 100H160Z" fill="${m.land[2]}"/>`,
  harbour: (m) => `<path d="M0 62H160V100H0Z" fill="${m.land[1]}"/><path d="${houses(64, 7, 0.8)}" fill="${m.land[0]}"/><path d="M0 66H160V100H0Z" fill="${m.land[1]}"/>${m.clouds ? '' : windows(62, 3, 16, m.accent)}<path d="M74 66 78 76H128L134 66H122V60H92V66Z" fill="${m.land[2]}"/><path d="M96 60V50M118 60V54" stroke="${m.land[2]}" stroke-width="1.4"/><path d="M0 84C20 78 34 90 54 84S90 78 108 84 144 90 160 83V100H0Z" fill="${m.land[2]}"/><path d="M4 82C20 77 34 88 52 83M108 83C122 88 140 88 156 82" stroke="${m.accent}" stroke-width="1.2" fill="none" opacity=".8"/>`,
  heath: (m) => `<path d="${hill(66, 8, 1)}" fill="${m.land[0]}"/><path d="${hill(82, 16, 2.8)}" fill="${m.land[1]}"/><path d="${hill(100, 20, 5)}" fill="${m.land[2]}"/>`,
  lanes: (m) => {
    const cottage = (x, y, s, wall, roof) => `<g transform="translate(${x} ${y}) scale(${s})"><path d="M0 0V-13H50V0Z" fill="${wall}"/><path d="M-3 -12C2 -26 10 -28 25 -28S48 -26 53 -12Z" fill="${roof}"/><path d="M8 0V-9H13V0ZM22 -9H27V-4H22ZM36 -9H41V-4H36Z" fill="#f6efe0"/></g>`;
    return `<path d="${hill(70, 8, 1)}" fill="${m.land[0]}"/>${cottage(8, 78, 0.9, m.accent, '#6d5f4c')}${cottage(92, 82, 1.2, '#a8432f', '#5d5040')}<path d="M0 100V80H160V100Z" fill="${m.land[1]}"/><path d="M58 100C66 90 78 86 82 79H88C88 88 92 94 100 100Z" fill="#e8d9b8"/>`;
  },
  mill: (m) => `<path d="${hill(78, 8, 2.4)}" fill="${m.land[0]}"/><g fill="${m.land[2]}" stroke="${m.land[2]}"><path d="M70 82 76 42H92L98 82Z" stroke="none"/><path d="M75 43C76 35 92 35 93 43Z" stroke="none"/><path d="M84 40 52 18M84 40 116 62M84 40 106 8M84 40 62 72" stroke-width="1.6"/><path d="M52 18l3-4.5 26 18-3 4.5ZM116 62l-3 4.5-26-18 3-4.5ZM106 8l4.5 3-18 26-4.5-3ZM62 72l-4.5-3 18-26 4.5 3Z" opacity=".55" stroke="none"/></g><path d="${hill(98, 14, 0.6)}" fill="${m.land[1]}"/>`,
  flats: (m) => `<path d="M0 46H160V100H0Z" fill="${m.land[0]}"/><path d="M12 62C40 52 96 54 128 62S150 82 104 84 40 86 22 76 4 66 12 62Z" fill="${m.land[2]}"/><path d="M30 66C56 60 92 62 112 68S108 78 84 78 44 78 34 74Z" fill="#f4ebcf"/><g fill="${m.accent}">${[[58, 69], [66, 71], [72, 68], [81, 71], [88, 69], [64, 74], [77, 75]].map(([x, y]) => `<ellipse cx="${x}" cy="${y}" rx="2.6" ry="1"/>`).join('')}</g><path d="M0 92C40 86 90 96 160 88V100H0Z" fill="#5f97ad"/>`,
};

let count = 0;
export function createScene(scene, mood) {
  const m = MOODS[mood];
  const id = `lp-earth-sky-${++count}`;
  const r = random(mood.length * 97 + scene.length);
  const dots = (n, radius, top) => Array.from({ length: n }, () => `<circle cx="${(r() * W).toFixed(1)}" cy="${(r() * top).toFixed(1)}" r="${(radius * (0.5 + r() * 0.8)).toFixed(2)}" fill="#fff" opacity="${(0.35 + r() * 0.65).toFixed(2)}"/>`).join('');
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('preserveAspectRatio', 'xMidYMid slice');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${m.sky[0]}"/><stop offset=".42" stop-color="${m.sky[1]}"/><stop offset=".68" stop-color="${m.sky[2]}"/></linearGradient>
    <radialGradient id="${id}-glow"><stop offset="0" stop-color="#fff3d6" stop-opacity=".85"/><stop offset="1" stop-color="#ffd9a0" stop-opacity="0"/></radialGradient>
    <linearGradient id="${id}-fog" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${m.accent}" stop-opacity="0"/><stop offset=".5" stop-color="${m.accent}"/><stop offset="1" stop-color="${m.accent}" stop-opacity="0"/></linearGradient></defs>
    <rect width="${W}" height="${H}" fill="url(#${id})"/>
    ${m.stars ? dots(46, 0.6, 62) : ''}
    ${m.clouds ? `<g fill="#1c242e" opacity=".5"><ellipse cx="34" cy="16" rx="46" ry="11"/><ellipse cx="112" cy="26" rx="52" ry="10"/><ellipse cx="70" cy="40" rx="60" ry="6"/></g>` : ''}
    ${m.light ? `<circle cx="${m.light[0]}" cy="${m.light[1]}" r="40" fill="url(#${id}-glow)"/><circle cx="${m.light[0]}" cy="${m.light[1]}" r="${m.light[2]}" fill="${m.light[3]}"/>` : ''}
    ${SCENES[scene](m)}
    ${m.fog ? `<rect y="58" width="${W}" height="30" fill="url(#${id}-fog)" opacity="${m.fog}"/>` : ''}
    ${m.flakes ? dots(60, 0.9, H) : ''}`;
  return svg;
}
