/**
 * Names on the landscape: villages and landmarks from the air, and from high above the two areas as doors to fly through.
 * Plain page elements that follow the camera; near the ground nothing covers the view.
 */
import { PLACES } from '../model/moments.js';
import { el } from '../../../lib/ui.js';
import { bindText, getLanguage, onLanguageChange, t } from '../../../lib/i18n.js';

/** Proper names, the same in every language. Coordinates: OpenStreetMap. `from` … `to`: heights of the camera (m) that show the name. */
const NAMES = {
  luebbecke: [
    { name: 'Lübbecke', lat: 52.3064, lon: 8.6185, from: 700, to: 45000, large: true },
    { name: 'Gehlenbeck', lat: 52.3089, lon: 8.65, to: 16000 },
    { name: 'Blasheim', lat: 52.3047, lon: 8.5678, to: 16000 },
    { name: 'Nettelstedt', lat: 52.3024, lon: 8.6962, to: 16000 },
    { name: 'Stockhausen', lat: 52.3221, lon: 8.586, to: 11000 },
    { name: 'Isenstedt', lat: 52.3473, lon: 8.6371, to: 11000 },
    { name: 'Eilhausen', lat: 52.3106, lon: 8.6673, to: 9000 },
    { name: 'Obermehnen', lat: 52.2823, lon: 8.5807, to: 9000 },
    { name: 'Ahlsen', lat: 52.2883, lon: 8.6567, to: 9000 },
    { name: 'Hüllhorst', lat: 52.2738, lon: 8.6704, to: 20000 },
    { name: 'Hille', lat: 52.336, lon: 8.7453, to: 20000 },
    { name: 'Alswede', lat: 52.3384, lon: 8.5629, to: 14000 },
    { name: 'Großes Torfmoor', lat: 52.323, lon: 8.688, to: 16000, nature: true },
    { name: 'Wurzelbrink', lat: 52.2832, lon: 8.6152, to: 11000, nature: true },
    { name: 'Reineberg', lat: 52.2905, lon: 8.629, to: 8000, nature: true },
  ],
  fanoe: [
    { name: 'Nordby', lat: 55.4454, lon: 8.3985, to: 26000, large: true },
    { name: 'Sønderho', lat: 55.3486, lon: 8.469, to: 26000, large: true },
    { name: 'Fanø', lat: 55.402, lon: 8.41, from: 16000, to: 90000, large: true },
    { name: 'Rindby', lat: 55.4268, lon: 8.3955, to: 11000 },
    { name: 'Fanø Bad', lat: 55.435, lon: 8.3732, to: 11000 },
    { name: 'Esbjerg', lat: 55.4665, lon: 8.4521, to: 60000 },
    { name: 'Pælebjerg', lat: 55.3878, lon: 8.4104, to: 11000, nature: true },
    { name: 'Fanø Klitplantage', lat: 55.3967, lon: 8.4285, to: 14000, nature: true },
    { name: 'Skallingen', lat: 55.5104, lon: 8.2556, to: 40000, nature: true },
    { name: 'Langli', lat: 55.5121, lon: 8.3134, to: 24000, nature: true },
  ],
};
const LOWEST = 130; // m above the ground
const DOORS_FROM = 60000;
/** m – landmarks carry their name when the camera is this near and looks from above the roofs */
const LANDMARKS = { reach: 5200, from: 45, to: 2600 };

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** @param {{ areas: Record<string, { origin: { lat: number, lon: number } }>, onArea: (id: string) => void }} opts */
export function createLabels(container, { areas, onArea }) {
  const root = el('div', 'lp-earth-labels');
  container.append(root);
  let list = [];
  let doors = [];
  let landmarks = [];
  let shown = true;
  const position = [0, 0, 0];

  function build(area) {
    list.forEach((l) => l.el.remove());
    list = NAMES[area].map((n) => {
      const node = el('span', `lp-earth-label${n.large ? ' lp-earth-label--large' : ''}${n.nature ? ' lp-earth-label--nature' : ''}`, { hidden: true });
      node.textContent = n.name;
      return { ...n, from: n.from ?? LOWEST, el: node };
    });
    for (const [id, { origin }] of Object.entries(areas)) {
      const node = bindText(el('button', 'lp-earth-label lp-earth-label--door', { type: 'button', hidden: true }), `sims.earth.areas.${id}.name`);
      node.addEventListener('click', () => onArea(id));
      list.push({ lat: origin.lat, lon: origin.lon, from: DOORS_FROM, to: 1e12, door: true, el: node });
    }
    doors = list.filter((l) => l.door);
    landmarks = [];
    root.append(...list.map((l) => l.el));
  }

  function write() {
    for (const label of landmarks) {
      const { place, key } = label;
      label.el.textContent = key ? t(key) : place.name[getLanguage()] ?? place.name.en;
    }
    for (const label of list) label.half = undefined;
  }
  const stopLanguage = onLanguageChange(write);

  return {
    setArea: build,
    /** The landmarks of the area: { name: { en, de }, x, y, z, top }, after setArea(). */
    setPlaces(places = [], area) {
      const named = places.filter(({ model }) => model !== 'nordby' && model !== 'sonderho').map((place) => ({ place }));
      if (area === 'fanoe') {
        for (const { id, lat, lon } of PLACES.fanoe) {
          if (['kikkebjerg', 'temposkoven', 'vesterhavet', 'piratgolf', 'skovlegeplads', 'spar', 'stoppestedet', 'letkob', 'nyform', 'superbrugsen', 'lookout'].includes(id)) {
            named.push({ lat, lon, key: `sims.earth.places.${id}` });
          }
        }
      }
      landmarks = named.map((label) => ({ ...label, ...LANDMARKS, el: el('span', 'lp-earth-label lp-earth-label--landmark', { hidden: true }) }));
      list.push(...landmarks);
      write();
      root.append(...landmarks.map((l) => l.el));
    },
    set visible(v) {
      shown = v;
      root.hidden = !v;
    },
    /** After the engine has set the camera of the frame; width and height of the picture in CSS pixels. */
    update({ frame, terrain, camera, view, tick }, width, height) {
      if (!shown) return;
      const { anchor, agl } = tick;
      const c = camera.position;
      const m = camera.matrixWorldInverse.elements;
      const p = camera.projectionMatrix.elements;
      const { center } = view;
      const boxes = [];
      for (const label of list) {
        const { place } = label;
        let strength = smooth(label.from, label.from * 1.35, agl) * (1 - smooth(label.to * 0.75, label.to, agl));
        let visible = strength > 0.02;
        if (visible) {
          if (place) {
            position[0] = place.x;
            position[1] = place.y + place.top + 3;
            position[2] = place.z;
          } else {
            const ground = label.door ? 0 : terrain.heightAtLonLat(label.lon, label.lat);
            frame.fromLonLat(label.lon, label.lat, ground + (label.door ? 0 : 14), position);
          }
          if (label.reach) {
            const distance = Math.hypot(position[0] - tick.eye.x, position[1] - tick.eye.y, position[2] - tick.eye.z);
            strength *= 1 - smooth(label.reach * 0.7, label.reach, distance);
          }
          const [x, y, z] = [position[0] - anchor.x, position[1] - anchor.y, position[2] - anchor.z];
          const depth = -(m[2] * x + m[6] * y + m[10] * z + m[14]);
          // beyond the limb of the globe the surface faces away from the camera
          const [nx, ny, nz] = [position[0] - center.x, position[1] - center.y, position[2] - center.z];
          const facing = nx * (c.x - x) + ny * (c.y - y) + nz * (c.z - z) > 0;
          visible = strength > 0.02 && depth > 1 && facing;
          if (visible) {
            const vx = m[0] * x + m[4] * y + m[8] * z + m[12];
            const vy = m[1] * x + m[5] * y + m[9] * z + m[13];
            const sx = (((p[0] * vx - p[8] * depth) / depth) * 0.5 + 0.5) * width;
            const sy = (0.5 - ((p[5] * vy - p[9] * depth) / depth) * 0.5) * height;
            const half = (label.half ??= (label.el.textContent.length * (label.large ? 9.5 : 7.5)) / 2 + 8);
            visible = sx > half && sx < width - half && sy > 24 && sy < height - 30
              // the list is sorted by importance: what comes later gives way
              && !boxes.some((b) => Math.abs(b.x - sx) < b.half + half && Math.abs(b.y - sy) < 24);
            if (visible) {
              if (!label.door) boxes.push({ x: sx, y: sy, half });
              label.y = sy;
              label.el.style.transform = `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px) translate(-50%, ${label.below ? 0 : -100}%)`;
              label.el.style.opacity = strength.toFixed(2);
            }
          }
        }
        if (label.el.hidden === visible) label.el.hidden = !visible;
      }
      // from space the two doors are only a few pixels apart: the upper one has its name above, the lower one below
      const [first, second] = doors;
      const both = !first.el.hidden && !second.el.hidden;
      for (const [door, other] of [[first, second], [second, first]]) {
        const below = both && door.y > other.y;
        if (door.below === below) continue;
        door.below = below;
        door.el.classList.toggle('is-below', below);
      }
    },
    dispose() {
      stopLanguage();
      root.remove();
    },
  };
}
