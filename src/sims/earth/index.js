/** Living Earth – mount point of the simulation. */
import * as THREE from 'three/webgpu';
import { el } from '../../lib/ui.js';
import { createEngine } from './core/engine.js';

/** The parts of the world in the order they are created and updated. Each file exports `create(ctx)`. */
const MODULES = {
  ground: () => import('./world/ground.js'),
  water: () => import('./world/water.js'),
  buildings: () => import('./world/buildings.js'),
  roads: () => import('./world/roads.js'),
  props: () => import('./world/props.js'),
  landmarks: () => import('./world/landmarks.js'),
  trees: () => import('./world/trees.js'),
  grass: () => import('./world/grass.js'),
  celestial: () => import('./sky/celestial.js'),
  weather: () => import('./sky/weather.js'),
  clouds: () => import('./sky/clouds.js'),
  precipitation: () => import('./sky/precipitation.js'),
};

export default async function mount(container) {
  const viewport = el('div', 'lp-sim__viewport');
  container.append(viewport);
  const query = new URLSearchParams(location.search);
  const engine = await createEngine({
    container: viewport, area: query.get('area') ?? 'luebbecke', quality: query.get('quality') ?? 'auto', forceWebGL: query.get('renderer') === 'webgl',
  });
  const only = query.get('only')?.split(',');
  const without = query.get('without')?.split(',') ?? [];
  const modules = {};
  engine.modules = modules;
  for (const [name, load] of Object.entries(MODULES)) {
    if ((only && !only.includes(name)) || without.includes(name)) continue;
    try {
      modules[name] = await engine.add((await load()).create);
    } catch (error) {
      console.error(`earth module ${name}:`, error);
    }
  }

  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  /** Development hook: stand at a place and look. heading 0 = north, clockwise; pitch in degrees, down negative. */
  let last = null;
  const look = (options) => {
    last = options;
    place(options);
    engine.cut();
  };
  const place = ({ lat, lon, agl = 1.7, height, heading = 0, pitch = 0, fov = 60, date }) => {
    const h = height ?? engine.terrain.heightAtLonLat(lon, lat) + agl;
    const p = engine.frame.fromLonLat(lon, lat, h);
    engine.view.position.set(...p);
    engine.view.quaternion.setFromEuler(euler.set((pitch * Math.PI) / 180, (-heading * Math.PI) / 180, 0));
    if (Math.abs(p[0]) > 60000 || Math.abs(p[2]) > 60000 || h > 60000) {
      const up = new THREE.Vector3(...p).sub(engine.view.center).normalize();
      engine.view.quaternion.premultiply(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), up));
    }
    engine.view.fov = fov;
    if (date) engine.state.date = new Date(date);
  };
  look({ lat: 52.29, lon: 8.6183, agl: 300, pitch: -20, date: '2026-07-10T15:00:00Z' });
  engine.start();
  if (import.meta.env.DEV) {
    const idle = () => {
      place(last); // the ground may have come up in finer detail
      return engine.terrain.idle && engine.materials.idle && Object.values(modules).every((m) => m?.idle !== false);
    };
    window.__lpEarth = { engine, modules, look, idle, THREE, ready: true };
  }
  return () => {
    delete window.__lpEarth;
    engine.dispose();
    viewport.remove();
  };
}
