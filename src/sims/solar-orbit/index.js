/**
 * Simulation: Earth's orbit & the habitable zone ("solar-orbit").
 *
 * The Sun, the eight planets and the Moon at the positions computed from the JPL approximate Keplerian
 * elements (1800–2050), turned the way their poles and prime meridians really stand, in front of the real
 * sky. Any body can be visited; the conservative habitable zone (0.95–1.68 au, from the habitable-zone
 * simulation's physics) glows on the plane of Earth's orbit, and a hypothetical eccentric Earth orbit
 * (e = 0.3) can be overlaid for comparison.
 *
 * Two drawings of the same system: the readable one enlarges the bodies by a law that keeps their order
 * (the Sun stays the largest), the true one has every size and distance on one scale. See `resize()`.
 *
 * Scene units: 1 au = AU. Ecliptic (x, y, z) → scene (x, z, −y), so the ecliptic north pole points up and
 * the planets move counter-clockwise seen from above.
 */
import * as THREE from 'three';
import { createScene } from '../../lib/scene.js';
import { markGuide } from '../../lib/pipeline.js';
import { addSky } from '../../lib/sky.js';
import { createStar } from '../../lib/sun.js';
import { createLabels } from '../../lib/labels.js';
import { createTrueScale, mixLog } from '../../lib/scale.js';
import { createObjectDrag } from '../../lib/gestures.js';
import { addCinema } from '../../lib/cinema.js';
import { isCompact, layoutMode, onLayoutChange } from '../../lib/device.js';
import { createGraphicsSection, createPanel, createPanelShift, createCollapsibleSection, createControlRow, createSlider, createViewToggles, createResetButton, createButton, createNotice, el } from '../../lib/ui.js';
import { createViewPrefs } from '../../lib/prefs.js';
import { t, bindText, bindAttr, onLanguageChange, formatNumber } from '../../lib/i18n.js';
import { planetPosition, orbitAxes, elementsAt, dateToJD, AU_KM, J2000_JD, VALID_RANGE } from './kepler.js';
import { SUN, PLANETS, MOON, HABITABLE_ZONE_AU, HYPOTHETICAL_ECCENTRICITY } from './planets.js';
import { bodyAxes, moonPosition, spinAngle } from './orientation.js';
import { createBeacons, createGlobes } from './globes.js';
import { createTrail, createZone, disposeOrbits } from './orbits.js';
import { createBelts } from './belts.js';
import { createJupiterMoons } from './moons.js';
import { planFlight } from './flight.js';
import { createPoses } from './poses.js';
import { createBodyCard, createDateControl, createLegend, createWorldPicker, formatDate, formatDistance } from './controls.js';

const AU = 1000; // scene units per astronomical unit
const EARTH_KM = 6378.1;
const KEYS = 'sims.solarOrbit';
const DEG = Math.PI / 180;
const UP = new THREE.Vector3(0, 1, 0);

/** Speed of time: slider 0 = paused, 1 … 100 = 1 hour/s … 1 year/s, logarithmic. */
const HOURS_PER_YEAR = 8766;
const sliderToDaysPerSecond = (v) => (v <= 0 ? 0 : HOURS_PER_YEAR ** ((v - 1) / 99) / 24);
const SPEEDS = Object.freeze({ system: 61, sun: 36, close: 1, outer: 90 }); // ≈ 10 days/s, 1 day/s, 1 hour/s, 150 days/s

const DEFAULTS = Object.freeze({ speed: SPEEDS.system });
const REST_SECONDS = 0.6; // without any motion, before a paused scene stops drawing

/** The camera views, in the order the panel's header button steps through them. */
const CAMERA_VIEWS = Object.freeze([
  { id: 'overview', labelKey: `${KEYS}.controls.overview` },
  { id: 'sun', labelKey: `${KEYS}.planets.sun` },
  { id: 'earth', labelKey: `${KEYS}.planets.earth` },
  { id: 'jupiter', labelKey: `${KEYS}.planets.jupiter` },
  { id: 'saturn', labelKey: `${KEYS}.planets.saturn` },
  { id: 'outerSystem', labelKey: `${KEYS}.controls.outerSystem` },
]);
const BODIES = [SUN, PLANETS[0], PLANETS[1], PLANETS[2], MOON, ...PLANETS.slice(3)];

/** Display settings – remembered per visitor, see ../../lib/prefs.js. */
const VIEW_DEFAULTS = Object.freeze({
  showZone: true,
  showOrbits: true,
  showLabels: true,
  trueScale: false,
  showEccentric: false,
});

/** ecliptic (au) → scene */
const toScene = (p, target = new THREE.Vector3()) => target.set(p.x * AU, p.z * AU, -p.y * AU);
const kmToUnits = (km) => (km / AU_KM) * AU;
/** Drawn radius in the readable picture: a power law that keeps the order of the sizes. */
const readableRadius = (km) => 40 * (km / EARTH_KM) ** 0.27;
const exaggeration = (km) => readableRadius(km) / kmToUnits(km);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const smooth = (a, b, v) => {
  const k = clamp((v - a) / (b - a), 0, 1);
  return k * k * (3 - 2 * k);
};
const easeInOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
const roundTo = (v, digits) => Number(v.toPrecision(digits));

export default function mount(container, meta) {
  const viewPrefs = createViewPrefs(meta.id, VIEW_DEFAULTS);
  const state = {
    ...DEFAULTS,
    ...viewPrefs.values,
    jd: clamp(dateToJD(new Date()), VALID_RANGE.minJD, VALID_RANGE.maxJD),
    view: 'overview',
    focus: 'sun', // the body the camera looks at
    selected: null, // the body on the card
    playing: true,
  };
  const disposers = [];
  const compact = isCompact();

  const viewport = el('div', 'lp-sim__viewport');
  container.append(viewport);

  const sim = createScene({
    container: viewport,
    cameraPosition: [0, 2000, 4000],
    near: 1,
    far: 4e5,
    background: 0x000000,
    hdr: { glare: 0.06, spread: 0.72, exposure: 1, vignette: 0.12 },
  });
  const { scene, camera, renderer, controls } = sim;
  const sky = addSky(sim, { frame: 'ecliptic', brightness: 1 });

  // --- bodies ------------------------------------------------------------------------
  const globes = createGlobes(sim, { compact });
  const star = createStar(scene);
  star.starMaterial.uniforms.uSpots.value = 0.3;
  const sunAxes = bodyAxes(SUN);

  /**
   * `position` and `radius` are live and shared with labels, star and picking. `radius` is the drawn
   * equatorial radius, `px` its size on screen, `near` how much the camera is at home there (0 … 1).
   */
  const bodies = BODIES.map((def) => {
    const globe = def.kind === 'star' ? null : globes.create(def);
    if (globe) scene.add(globe.group);
    return {
      def, globe, id: def.id,
      position: new THREE.Vector3(),
      trueRadius: kmToUnits(def.equatorKm),
      readable: readableRadius(def.equatorKm),
      radius: 1, px: 0, near: 0, spin: 0,
      p: new THREE.Vector3(), q: new THREE.Vector3(), anomaly: 0, distanceAU: 0,
    };
  });
  const byId = new Map(bodies.map((b) => [b.id, b]));
  const sun = byId.get('sun');
  const earth = byId.get('earth');
  const moon = byId.get('moon');
  const planets = bodies.filter((b) => b.def.pole && b !== sun);
  moon.readable = earth.readable * (MOON.radiusKm / EARTH_KM); // true to Earth in both drawings
  star.setOccluders(bodies.filter((b) => b !== sun));

  const beacons = createBeacons(planets.length, sim.pixels);
  scene.add(beacons.points);

  const jupiterElements = elementsAt('jupiter', 0);
  const belts = createBelts({ unit: AU, pixels: sim.pixels, jupiter: { a: jupiterElements.a, L: jupiterElements.L * DEG }, compact });
  scene.add(belts.group);

  // --- orbits and zone ----------------------------------------------------------------
  const guides = new THREE.Group();
  scene.add(guides);
  for (const body of planets) {
    const isEarth = body === earth;
    body.trail = createTrail({ color: body.def.orbitColor, width: isEarth ? 2.1 : 1.5 });
    body.trail.mesh.renderOrder = isEarth ? 2 : 1;
    guides.add(body.trail.mesh);
  }
  const zone = createZone({ inner: HABITABLE_ZONE_AU.inner * AU, outer: HABITABLE_ZONE_AU.outer * AU, pixels: sim.pixels });
  const eccentric = createTrail({ color: 0xff6a50, width: 1.9, dashes: 110 });
  const ghost = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.1, 0.24, 0.14) }));
  const ghostPosition = new THREE.Vector3();
  let ghostDistanceAU = 1;
  let ghostRadius = 1;
  guides.add(zone.mesh, eccentric.mesh, ghost);
  markGuide(guides);

  // --- time → places --------------------------------------------------------------------
  const tmp = new THREE.Vector3();
  const tmp2 = new THREE.Vector3();
  const offset = new THREE.Vector3();
  const moonOffset = new THREE.Vector3(); // from Earth, true to scale

  function moveBodies() {
    const { jd } = state;
    for (const body of planets) {
      const p = planetPosition(body.id, jd);
      const axes = orbitAxes(p.elements);
      toScene(p, body.position);
      toScene(axes.p, body.p);
      toScene(axes.q, body.q);
      body.anomaly = (p.E % 360) * DEG;
      body.distanceAU = p.r;
      body.trail.setEllipse(body.p, body.q, body.anomaly);
      body.trail.mesh.position.copy(body.position);
    }
    const m = moonPosition(jd);
    moonOffset.set(kmToUnits(m.x), kmToUnits(m.y), kmToUnits(m.z));
    moon.distanceKm = m.distance;
    if (state.showEccentric) {
      const p = planetPosition('earth', jd, { e: HYPOTHETICAL_ECCENTRICITY });
      const axes = orbitAxes(p.elements);
      ghostDistanceAU = p.r;
      toScene(p, ghostPosition);
      eccentric.setEllipse(toScene(axes.p, tmp), toScene(axes.q, tmp2), (p.E % 360) * DEG);
      eccentric.mesh.position.copy(ghostPosition);
      ghost.position.copy(ghostPosition);
    }
  }

  // --- how large everything is drawn ------------------------------------------------------
  let scaleK = 0; // 0 = readable … 1 = true to scale
  /** Radius of a body when the camera is close to it – what poses and zoom limits are measured in. */
  const homeRadius = (body) => mixLog(body.readable, body.trueRadius, scaleK);
  const floorPx = (body) => 3 + 2.2 * (body.def.radiusKm / EARTH_KM) ** 0.4;

  let pixel = 1e-3; // size of a CSS pixel at distance 1
  let sunFocus = 1; // follows whether the camera is looking at the Sun

  /** Everything that depends on where the camera stands: sizes, near plane, light, orbit lines. */
  function resize() {
    const eye = camera.position;
    const height = renderer.domElement.clientHeight || 1;
    pixel = 2 / (camera.projectionMatrix.elements[5] * height);

    // the camera is at home with at most one planet; the others step back there, or Venus would look like
    // a moon of Earth
    let home = null;
    let least = Infinity;
    for (const body of planets) {
      const d = eye.distanceTo(body.position) / homeRadius(body);
      body.near = 1 - smooth(Math.log(13), Math.log(42), Math.log(d));
      // enlarged as they are, Earth and Venus can both be near by: the one we look at comes first, and Earth
      // for its Moon – otherwise the Moon would jump to and fro with the size of Earth
      const rank = body.id === state.focus || (body === earth && state.focus === 'moon') ? 0.2 * d : d;
      if (rank < least) {
        least = rank;
        home = body;
      }
    }
    const moonD = eye.distanceTo(moon.position) / homeRadius(moon);
    moon.near = 1 - smooth(Math.log(13), Math.log(42), Math.log(moonD));
    if (moon.near > 0 && state.focus === 'moon') {
      earth.near = Math.max(earth.near, moon.near);
      home = earth;
    }
    const sunDistance = Math.max(1, eye.length());
    sun.near = sunFocus * (1 - smooth(Math.log(8), Math.log(16), Math.log(sunDistance / homeRadius(sun))));
    home.near *= 1 - sun.near;
    const solitude = Math.max(home.near, sun.near);

    {
      const floor = 4.5 * pixel * sunDistance;
      const read = sun.readable * mixLog(1, 0.2, home.near);
      sun.radius = mixLog((read ** 4 + floor ** 4) ** 0.25, sun.trueRadius, scaleK);
      sun.px = sun.radius / (pixel * sunDistance);
    }
    for (const body of planets) {
      const d = Math.max(1e-6, eye.distanceTo(body.position));
      const read = body.readable * (body === home ? 1 : mixLog(1, 0.15, solitude));
      // nothing drowns in the outer view – unless its orbit is lost in the glare of the Sun anyway
      const orbitPx = (body.distanceAU * AU) / (pixel * sunDistance);
      const floor = floorPx(body) * (compact ? 1.2 : 1) * (1 - 0.45 * solitude) * smooth(16, 34, orbitPx) * pixel * d;
      body.radius = mixLog((read ** 4 + floor ** 4) ** 0.25, body.trueRadius, scaleK);
      body.px = body.radius / (pixel * d);
    }

    // the Moon: right direction always, its distance shortened to seven Earth radii while sizes are enlarged
    const moonTrue = moonOffset.length();
    const shown = mixLog(7 * (moon.distanceKm / 385000) * Math.max(earth.radius, 1e-6), moonTrue, scaleK);
    moon.position.copy(moonOffset).multiplyScalar(shown / moonTrue).add(earth.position);
    const presence = Math.max(earth.near, scaleK);
    moon.radius = mixLog(earth.radius * (moon.readable / earth.readable), moon.trueRadius, scaleK) * presence;
    moon.px = moon.radius / (pixel * Math.max(1e-6, eye.distanceTo(moon.position)));

    ghostRadius = mixLog(earth.readable * 0.6 * mixLog(1, 0.15, solitude), earth.trueRadius, scaleK);
    ghostRadius = Math.max(ghostRadius, 3 * pixel * eye.distanceTo(ghostPosition));
    return home;
  }

  const beaconColors = planets.map((b) => new THREE.Color(b.def.color));
  const eyeDirection = new THREE.Vector3();

  /** Called before every drawn frame, also when only the camera moved. */
  function place() {
    const home = resize();
    const eye = camera.position;

    let gap = Infinity; // to the nearest surface
    for (const body of bodies) {
      const reach = body.radius * (body.def.ring ? 2.34 : 1.03);
      gap = Math.min(gap, eye.distanceTo(body.position) - reach);
    }
    gap = Math.min(gap, jupiterMoons.gap(eye));
    const near = clamp(gap * 0.3, camera.position.length() * 1e-9 + 2e-4, 60);
    if (Math.abs(camera.near / near - 1) > 0.1) {
      camera.near = near;
      camera.updateProjectionMatrix();
    }

    // the Sun: its shader turns the surface by itself, the mesh adds what is missing to the real angle
    star.starMesh.scale.setScalar(sun.radius);
    globes.orient(star.starMesh, sunAxes, spinAngle(SUN, state.jd) + sun.spin - 0.02 * star.starMaterial.uniforms.uTime.value);

    for (let i = 0; i < planets.length; i++) {
      const body = planets[i];
      body.globe.group.visible = body.px > 0.25;
      if (body.globe.group.visible) body.globe.place(body.position, body.radius, state.jd, body.spin, eye, body.px);
      // too small for a disc: a point with the brightness it really has from here
      const small = 1 - smooth(0.7, 1.6, body.px);
      let light = 0;
      if (small > 0) {
        const away = eye.distanceTo(body.position) / AU;
        const phase = eyeDirection.copy(eye).sub(body.position).angleTo(tmp.copy(body.position).negate()) / DEG;
        const magnitude = body.def.magnitude + 5 * Math.log10(Math.max(1e-6, body.distanceAU * away)) + 0.012 * phase;
        light = clamp(1.1 * 10 ** (-0.4 * (magnitude + 1)), 0.05, 5) * small;
      }
      beacons.set(i, body.position, eye, beaconColors[i], light);
    }
    beacons.moveTo(eye);
    // when days fly past, the moons would only flicker
    const calm = 1 - smooth(4, 12, rate());
    // a visitor of Jupiter sees them from as far away as a phone needs to show the orbit of Callisto
    const visiting = state.focus === 'jupiter' || flight?.start === jupiter;
    const hosted = visiting ? 1 - smooth(110, 190, eye.distanceTo(jupiter.position) / homeRadius(jupiter)) : 0;
    jupiterMoons.update({ jd: state.jd, eye, pixel, presence: smooth(0.02, 0.3, Math.max(hosted, jupiter.near, jupiter.px > 1.2 ? scaleK : 0)) * calm });
    moon.globe.group.visible = moon.px > 0.25 && moon.near + earth.near + scaleK > 0;
    if (moon.globe.group.visible) moon.globe.place(moon.position, moon.radius, earth.position);

    placeGuides(home);
    const cinema = !camera.layers.isEnabled(guides.children[0].layers.mask === 0 ? 0 : 2);
    placeLabels(home, cinema);
  }

  function placeGuides(home) {
    const eye = camera.position;
    const close = home.near;
    const away = eye.length() / AU;
    for (const body of planets) {
      const { uniforms } = body.trail;
      body.trail.mesh.visible = state.showOrbits;
      if (!state.showOrbits) continue;
      uniforms.uPixel.value = pixel;
      // the line stops short of a globe that fills the view, but runs right up to a small one
      const clear = smooth(14, 70, body.px);
      uniforms.uClear.value.set(body.radius * (1.02 + 0.5 * clear), body.radius * (1.25 + 3.2 * clear));
      if (scaleK > 0.5 && body.px < 8) uniforms.uClear.value.set(0, 9 * pixel * eye.distanceTo(body.position)); // up to the marker ring
      let strength = body === earth ? 0.62 : 0.3;
      // edge-on, all orbits lie on top of each other: only the one we are at keeps its strength
      const facing = smooth(0.015, 0.2, body.trail.tilt(eye));
      strength *= body === home ? 1 - 0.55 * close : (0.25 + 0.75 * facing) * (1 - 0.8 * close);
      // from the inner system the far orbits are only hinted at
      strength *= mixLog(1, 0.35, smooth(1, 6, body.distanceAU / away));
      uniforms.uStrength.value = strength;
    }
    zone.mesh.visible = state.showZone;
    zone.uniforms.uFade.value = (1 - close) * (1 - 0.6 * smooth(8, 25, away));
    eccentric.mesh.visible = ghost.visible = state.showEccentric;
    eccentric.uniforms.uPixel.value = pixel;
    eccentric.uniforms.uClear.value.set(ghostRadius, ghostRadius * 1.3);
    eccentric.uniforms.uStrength.value = 0.75 * (1 - 0.8 * close);
    ghost.scale.setScalar(ghostRadius);
    belts.update(state.jd - J2000_JD, 0.34 * (1 - 0.7 * scaleK) * (1 - 0.75 * close) * (1 - 0.75 * smooth(9, 30, away)), 0.5 * smooth(9, 30, away));
  }

  // --- labels ----------------------------------------------------------------------------
  const labels = createLabels(sim, viewport, { occluders: bodies.map((b) => ({ position: b.position, radius: () => b.radius })) });
  for (const body of bodies) {
    const own = { position: body.position, radius: () => body.radius };
    body.label = labels.add({
      textKey: `${KEYS}.planets.${body.id}`, body: own,
      ring: body === sun ? false : { size: 17, minPixels: 5, dot: false },
      anchor: body === sun ? ['bottom', 'top'] : ['right', 'left'],
      gap: body === sun ? 18 : 7, // below its glare
      color: new THREE.Color(body.def.orbitColor ?? body.def.color).lerp(new THREE.Color(0xffffff), 0.45),
      priority: body === earth ? 2 : body === sun ? 1 : 0,
      onClick: () => visit(body.id),
    });
  }
  const jupiter = byId.get('jupiter');
  const jupiterMoons = createJupiterMoons(sim, { globes, labels, jupiter, labelKey: (id) => `${KEYS}.planets.${id}` });
  const innerLabel = labels.add({ textKey: `${KEYS}.planets.inner`, body: { position: sun.position, radius: () => sun.radius * 2 }, anchor: ['bottom', 'top'], gap: 20, color: 0xc8d2e6 });
  const zonePlace = new THREE.Vector3();
  const zoneLabel = labels.add({ textKey: `${KEYS}.controls.habitableZone`, position: zonePlace, color: 0x9fe8bd, muted: true, priority: -1 });
  const ghostLabel = labels.add({ textKey: `${KEYS}.legend.ghost`, body: { position: ghostPosition, radius: () => ghostRadius }, anchor: ['right', 'left'], color: 0xffa08c, priority: 1 });

  function placeLabels(home) {
    const eye = camera.position;
    const away = eye.length() / AU;
    const crowded = (AU * 1.5) / (pixel * Math.max(1, eye.length())) < 46; // the inner planets share a few pixels
    for (const body of bodies) {
      const inner = body !== sun && body.distanceAU < 2 && body !== moon;
      let shown = !(crowded && inner);
      if (body === sun) shown = !crowded && sun.px < 14; // a blazing Sun needs no name, and none can be read in its glare
      if (body === moon) shown = earth.near > 0.5;
      // up close the globe needs no name of its own, and distant ones only where they can be told apart
      if (body.px > 60) shown = false;
      body.label.visible = shown;
      body.label.opacity = body === home || body === sun || body === moon ? 1 : 1 - 0.2 * home.near;
    }
    innerLabel.visible = crowded;
    zoneLabel.visible = state.showZone && home.near < 0.4 && away < 9;
    if (zoneLabel.visible) {
      const angle = Math.atan2(eye.z, eye.x) + 0.62;
      zonePlace.set(Math.cos(angle), 0, Math.sin(angle)).multiplyScalar(AU * (HABITABLE_ZONE_AU.inner + HABITABLE_ZONE_AU.outer) / 2);
    }
    ghostLabel.visible = state.showEccentric && !crowded;
  }

  // --- the camera ---------------------------------------------------------------------------
  let flight = null;
  const shifted = { x: 0, y: 0, scale: 1 }; // how the picture is moved and shrunk to stand clear of the panel, see viewShift
  let untouched = true; // nobody has moved the camera since the last view was set: it may be reframed

  /** Tangents of half the picture that nothing covers. Phones shrink the whole picture instead, see viewShift. */
  function lens() {
    const half = Math.tan((camera.fov * DEG) / 2);
    const width = viewport.clientWidth || 1;
    const usable = layoutMode() === 'float' ? (viewShift.free().width - cardSpace()) / width : 1;
    return { x: half * camera.aspect * usable, y: half };
  }
  const poseFor = createPoses({
    byId, unit: AU, lens, covered, mode: layoutMode, camera, moons: () => jupiterMoons.offsets(state.jd), radius: (id) => homeRadius(byId.get(id)),
    companion: (id, target) => {
      const inEarths = mixLog(7 * (moon.distanceKm / 385000), moonOffset.length() / earth.trueRadius, scaleK);
      target.copy(moonOffset).setLength(inEarths);
      return id === 'earth' ? target : target.multiplyScalar(-EARTH_KM / MOON.radiusKm);
    },
  });

  const arrival = new THREE.Vector3(); // direction of the camera at the end of a flight
  const departure = new THREE.Vector3();

  /** Everything that lies over the canvas, as [left, right, bottom, top] in the units of `project` in poses.js. */
  function covered() {
    const canvas = viewport.getBoundingClientRect();
    const { x, y } = lens();
    const pixels = (canvas.height / 2 / Math.tan((camera.fov * DEG) / 2)) * shifted.scale;
    const column = (px) => (px - canvas.left - canvas.width / 2 + shifted.x) / (pixels * x);
    const row = (px) => (canvas.top + canvas.height / 2 - shifted.y - px) / (pixels * y);
    return [panel.el, card.el, card.el.closest('.lp-sim')?.querySelector('.lp-sim__foot'), document.querySelector('.lp-header')]
      .map((el) => el?.getBoundingClientRect())
      .filter((rect) => rect?.width && rect.height)
      .map((rect) => [column(rect.left), column(rect.right), row(rect.bottom), row(rect.top)]);
  }
  /** Go to a view: a flight, or at once with `animate: false`. */
  function flyTo(id, { animate = true, from = 1 } = {}) {
    const start = byId.get(state.focus);
    const pose = poseFor(id, arrival);
    departure.copy(camera.position).sub(controls.target);
    flight = {
      start, startTarget: controls.target.clone().sub(start.position), startDistance: departure.length() * from,
      direction: departure.clone().normalize(), pose, to: byId.get(pose.focus), arrival: arrival.clone(), k: 0, seconds: 1,
      longitude: longitudeOf(byId.get(pose.focus)), placed: departure.clone(), grabbed: false, steered: false, zoom: 1,
    };
    state.view = id;
    state.focus = pose.focus;
    if (lift !== (pose.lift ?? 0)) {
      lift = pose.lift ?? 0;
      viewShift.sync({ animate });
    }
    untouched = true;
    if (!animate || sim.reducedMotion) {
      sunFocus = state.focus === 'sun' ? 1 : 0;
      stepFlight(Infinity);
      for (let i = 0; i < 3; i++) stayWithMoon();
      limitZoom();
      controls.update();
      sim.requestRender();
      return;
    }
    const plan = planFlight(
      tmp.copy(flight.to.position).sub(controls.target).length(), flight.startDistance, flightEnd(),
    );
    flight.seconds = clamp(0.9 + 0.17 * plan.length, 1.3, 3.4);
    wake();
  }
  const flightEnd = () => (flight.pose.absolute ? flight.pose.distance : flight.pose.distance * homeRadius(flight.to));
  const turned = new THREE.Vector3();
  const here = new THREE.Vector3();

  /**
   * The controls stay switched on during a flight. A hand on them takes over at once: a view around the same
   * body ends right there; on the way to another one the hand turns and zooms while the flight brings it over.
   */
  function yieldToHand(f) {
    offset.copy(camera.position).sub(controls.target);
    if (!f.grabbed || offset.distanceTo(f.placed) < 1e-4 * f.placed.length()) return false;
    if (f.start === f.to) {
      land();
      return true;
    }
    f.steered = true;
    f.direction.copy(offset).normalize();
    f.zoom *= offset.length() / f.placed.length();
    return false;
  }
  function land() {
    flight = null;
    if (state.focus !== 'sun') lastLongitude = longitudeOf(byId.get(state.focus));
  }

  function stepFlight(dt) {
    if (!flight || yieldToHand(flight)) return;
    const f = flight;
    f.k = Math.min(1, f.k + dt / f.seconds);
    const k = easeInOut(f.k);
    here.copy(f.start.position).add(f.startTarget);
    const gapVector = tmp2.copy(f.to.position).sub(here);
    const plan = planFlight(gapVector.length(), f.startDistance, flightEnd());
    const { along, distance } = plan.at(k);
    controls.target.copy(here).addScaledVector(gapVector, along);
    // the arrival keeps its angle to the Sun while the planet moves on
    turned.copy(f.arrival);
    if (!f.pose.absolute) turned.applyAxisAngle(UP, longitudeOf(f.to) - f.longitude);
    offset.copy(f.direction);
    if (!f.steered) offset.lerp(turned, k);
    if (offset.lengthSq() < 0.05) offset.addScaledVector(UP, 0.4);
    camera.position.copy(controls.target).addScaledVector(offset.normalize(), distance * f.zoom);
    // never through the Sun
    const least = sun.radius * 1.6;
    if (f.to !== sun && camera.position.lengthSq() < least * least) camera.position.setLength(least);
    f.placed.copy(camera.position).sub(controls.target);
    if (f.k >= 1) land();
  }

  /** Heliocentric longitude; for the Moon the direction from Earth, so that Earth stays in the picture. */
  function longitudeOf(body) {
    if (body === sun) return 0;
    const p = body === moon ? moonOffset : body.position;
    return Math.atan2(-p.z, p.x);
  }
  let lastLongitude = 0;

  /** The camera travels with the body it looks at and keeps its angle to the Sun. */
  function follow() {
    if (flight) return;
    const body = byId.get(state.focus);
    if (body === sun) {
      controls.target.set(0, 0, 0);
      return;
    }
    const longitude = longitudeOf(body);
    offset.copy(camera.position).sub(controls.target).applyAxisAngle(UP, longitude - lastLongitude);
    lastLongitude = longitude;
    controls.target.copy(body.position);
    camera.position.copy(body.position).add(offset);
  }

  /** How far from Earth the Moon is drawn depends on the sizes, and they on the camera: keep the two together. */
  function stayWithMoon() {
    if (flight || state.focus !== 'moon') return;
    resize();
    follow();
  }

  function limitZoom() {
    if (flight) {
      controls.minDistance = 0;
      controls.maxDistance = Infinity;
      return;
    }
    const body = byId.get(state.focus);
    controls.minDistance = homeRadius(body) * (body === sun ? 1.35 : 1.28);
    controls.maxDistance = 240 * AU;
  }

  // --- true scale -----------------------------------------------------------------------------
  /** Sizes glide to k; a globe the camera stands close to keeps its place on the screen meanwhile. */
  function applyScale(k) {
    const body = byId.get(state.focus);
    const before = homeRadius(body);
    scaleK = k;
    if (flight) return;
    offset.copy(camera.position).sub(controls.target);
    if (offset.length() < before * (body === sun ? 9 : body === jupiter ? 190 : 40)) {
      camera.position.copy(controls.target).add(offset.multiplyScalar(homeRadius(body) / before));
      if (body === moon) { // its place depends on the scale as well
        resize();
        offset.copy(camera.position).sub(controls.target);
        controls.target.copy(moon.position);
        camera.position.copy(moon.position).add(offset);
      }
    }
    limitZoom();
  }
  const times = (km) => formatNumber(roundTo(exaggeration(km), 2), { maximumFractionDigits: 0 });
  const trueScale = createTrueScale({
    sim, viewport, active: state.trueScale, apply: applyScale,
    caption: (on) => t(`${KEYS}.scale.${on ? 'true' : 'readable'}`, { sun: times(SUN.equatorKm), jupiter: times(71492), earth: times(EARTH_KM) }),
  });
  disposers.push(() => trueScale.dispose());
  function setTrueScale(on, { animate = true } = {}) {
    state.trueScale = on;
    viewPrefs.set('trueScale', on);
    panel.setTrueScale(on);
    trueScale.set(on, { animate });
    renderInfo();
  }

  // --- time -------------------------------------------------------------------------------------
  let daysPerSecond = sliderToDaysPerSecond(state.speed);
  let speedIsMine = false; // the visitor has chosen a speed: views no longer bring their own
  const rate = () => (state.playing ? daysPerSecond : 0);

  function setJD(jd, { fromInput = false } = {}) {
    const next = clamp(jd, VALID_RANGE.minJD, VALID_RANGE.maxJD);
    const beyond = next !== jd;
    state.jd = next;
    if (beyond && !fromInput) setPlaying(false); // stop at the limit of the elements
    dateControl.setOutOfRange(beyond);
    moveBodies();
    resize();
    follow();
    dateControl.sync(true);
    updateFacts(true);
    sim.requestRender();
  }

  /**
   * At ten days a second Earth would turn half around from one frame to the next and only flicker. Above a
   * comfortable speed the drawn globe therefore turns at that speed; when time slows down it glides back to
   * the angle it really has.
   */
  function turnGlobes(dt) {
    for (const body of bodies) {
      if (body === moon) continue; // locked to Earth
      const days = Math.abs(body.def.rotationDays);
      const wanted = (2 * Math.PI * rate()) / days;
      const limit = (body === sun ? 0.35 : 1.1) * clamp(days ** -0.3, 0.4, 1.35);
      if (wanted > limit) body.spin -= Math.sign(body.def.rotationDays) * (wanted - limit) * dt;
      else body.spin *= Math.exp(-dt * 4);
      body.spin -= 2 * Math.PI * Math.round(body.spin / (2 * Math.PI));
    }
  }

  let stillFor = 0; // seconds without any motion
  /** Time stands still, and every glide has arrived. */
  const resting = () => rate() === 0 && !flight && Math.abs((state.focus === 'sun' ? 1 : 0) - sunFocus) < 0.002
    && bodies.every((body) => Math.abs(body.spin) < 0.002);
  function wake() {
    stillFor = 0;
    if (sim.paused) sim.setPaused(false);
  }

  function frame(dt) {
    star.starMaterial.uniforms.uTime.value += dt;
    earth.globe.uniforms.uTime.value += dt;
    if (rate() > 0) {
      const next = state.jd + dt * rate();
      if (next > VALID_RANGE.maxJD) setJD(next);
      else {
        state.jd = next;
        moveBodies();
      }
    }
    turnGlobes(dt);
    sunFocus += ((state.focus === 'sun' ? 1 : 0) - sunFocus) * (1 - Math.exp(-4 * dt));
    if (state.focus === 'moon' || flight?.start === moon) resize(); // its place depends on the drawn sizes
    if (flight) stepFlight(dt);
    else follow();
    limitZoom();
    dateControl.sync(false);
    updateFacts();
    stillFor = resting() ? stillFor + dt : 0;
    if (stillFor > REST_SECONDS) sim.setPaused(true); // from here on only the camera makes new frames
  }
  sim.onFrame(frame);
  sim.onRender(() => {
    stayWithMoon(); // also in a paused scene, where only the camera moves
    limitZoom();
    place();
  });

  // --- picking ------------------------------------------------------------------------------------
  const onScreen = new THREE.Vector3();
  /** The body under the pointer: at least a fingertip around small ones, the nearest one wins. */
  function pick(e) {
    const rect = renderer.domElement.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    let found = null;
    let least = Infinity;
    for (const body of bodies) {
      if (!body.label.visible && body.px < 20) continue;
      onScreen.copy(body.position).project(camera);
      if (onScreen.z > 1 || onScreen.z < -1) continue;
      const away = Math.hypot((onScreen.x * 0.5 + 0.5) * rect.width - x, (0.5 - onScreen.y * 0.5) * rect.height - y);
      if (away > Math.max(e.pointerType === 'mouse' ? 14 : 24, body.px + 6)) continue;
      // inside a large disc a small one in front of it is still the better guess
      const score = away / Math.max(12, body.px) + (body.px > 60 ? 0.5 : 0);
      if (score < least) {
        least = score;
        found = body.id;
      }
    }
    return found;
  }
  const gestures = createObjectDrag({
    canvas: renderer.domElement, controls, pick,
    onTap: (e, id) => {
      if (id && id !== state.focus) visit(id);
      else select(id && id !== state.selected ? id : null);
    },
    onHover: (id) => renderer.domElement.classList.toggle('is-pin', !!id),
  });
  disposers.push(gestures.dispose);
  const onGrab = () => {
    untouched = false;
    if (flight) flight.grabbed = true;
  };
  controls.addEventListener('start', onGrab);
  renderer.domElement.addEventListener('pointerdown', onGrab);
  renderer.domElement.addEventListener('wheel', onGrab, { passive: true });

  // --- panel -----------------------------------------------------------------------------------------
  const card = createBodyCard({
    getState: () => {
      const body = state.selected && byId.get(state.selected);
      return body ? { def: body.def, jd: state.jd, distanceAU: body.distanceAU, earthDistanceKm: moon.distanceKm } : null;
    },
    onClose: () => select(null),
  });
  // the picture moves out from under the panel or the sheet; `span` is the share of the height a view needs
  let lift = 0; // share of the height by which the picture is raised, see the poses
  const viewShift = createPanelShift({
    // on wide screens the card takes its share as well: the picture stands in the middle of what is left
    sim: {
      setViewShift(x, opts) {
        Object.assign(shifted, { x: x - cardSpace() / 2, y: opts.y ?? 0, scale: opts.scale ?? 1 });
        sim.setViewShift(shifted.x, { ...opts, y: shifted.y + lift * viewport.clientHeight * shifted.scale });
      },
    },
    viewport, span: () => (layoutMode() === 'side' ? 0.72 : 0.52),
  });
  function cardSpace() {
    const width = layoutMode() === 'float' ? card.el.offsetWidth : 0; // 0 as long as it is hidden
    return width && viewShift.free().width - width > 480 ? width + 16 : 0;
  }
  const panel = createPanel({
    onToggle: () => viewShift.sync(),
    onReset: resetAll,
    camera: { views: CAMERA_VIEWS, onSelect: (id) => setCamera(id) },
    scale: { active: state.trueScale, onChange: (on) => setTrueScale(on) },
  });

  function speedText(v) {
    const days = sliderToDaysPerSecond(v);
    if (!days) return t(`${KEYS}.controls.paused`);
    if (days < 1.5) return `${formatNumber(days * 24, { maximumFractionDigits: 0 })} ${t('units.hoursPerSecond')}`;
    if (days > 364) return `1 ${t('units.yearPerSecond')}`;
    return `${formatNumber(roundTo(days, 2), { maximumFractionDigits: days < 10 ? 1 : 0 })} ${t('units.daysPerSecond')}`;
  }
  const speedControl = createSlider({
    labelKey: `${KEYS}.controls.speed`, min: 0, max: 100, step: 1, value: state.speed, format: speedText,
    onChange: (v) => {
      speedIsMine = true;
      applySpeed(v);
      setPlaying(v > 0);
    },
  });
  const playButton = createButton({ labelKey: 'motion.pause', iconName: 'pause', compact: true, onClick: () => {
    if (!state.playing && daysPerSecond === 0) speedControl.setValue(SPEEDS.system, { silent: true });
    if (daysPerSecond === 0) applySpeed(speedControl.value);
    setPlaying(!state.playing);
  } });
  function applySpeed(v) {
    state.speed = v;
    daysPerSecond = sliderToDaysPerSecond(v);
    if (v > 0) dateControl.setOutOfRange(false);
    updateFacts(true);
  }
  function setPlaying(on) {
    state.playing = on;
    wake();
    renderPlay();
    updateFacts(true);
    sim.requestRender();
  }
  function renderPlay() {
    playButton.setLabel(state.playing ? 'motion.pause' : 'motion.play');
    playButton.setIcon(state.playing ? 'pause' : 'play');
  }
  const speedRow = createControlRow(speedControl, playButton, createResetButton({
    onClick: () => {
      speedIsMine = false;
      speedControl.setValue(viewSpeed(state.view), { silent: true });
      applySpeed(speedControl.value);
      setPlaying(true);
    },
  }));
  const viewSpeed = (id) => ({ overview: SPEEDS.system, sun: SPEEDS.sun, outerSystem: SPEEDS.outer })[id] ?? SPEEDS.close;

  const dateControl = createDateControl({ getJD: () => state.jd, onChange: (jd) => setJD(jd, { fromInput: true }) });

  const systemRow = el('div', 'lp-presets lp-presets--2 lp-presets--compact', { role: 'group' });
  bindAttr(systemRow, { 'aria-label': `${KEYS}.sections.camera` });
  const systemButtons = ['overview', 'outerSystem'].map((id) => {
    const button = createButton({ labelKey: `${KEYS}.controls.${id}`, onClick: () => setCamera(id) });
    button.el.classList.add('lp-presets__btn');
    systemRow.append(button.el);
    return { id, button: button.el };
  });
  const picker = createWorldPicker({ bodies: BODIES, onSelect: (id) => visit(id) });
  const travel = el('div', 'so-travel');
  travel.append(bindText(el('p', 'lp-subheading so-travel__title'), `${KEYS}.sections.worlds`), picker.el, systemRow);

  const moreControls = createCollapsibleSection({ titleKey: `${KEYS}.sections.more`, open: false });
  const view = createViewToggles({ state, prefs: viewPrefs, defaults: VIEW_DEFAULTS, onChange: () => applyView() });
  const toggles = [
    view.toggle('showZone', `${KEYS}.controls.habitableZone`),
    view.toggle('showOrbits', `${KEYS}.controls.orbits`),
    view.toggle('showLabels', `${KEYS}.controls.labels`),
    view.toggle('showEccentric', `${KEYS}.controls.eccentricOrbit`),
  ];
  if (sim.reducedMotion) moreControls.add(createNotice({ textKey: 'motion.reducedNotice' }));
  moreControls.add(...toggles);
  const legend = createLegend();
  moreControls.add(legend);

  function applyView() {
    labels.visible = state.showLabels;
    legend.sync(state);
    moveBodies();
    renderInfo();
    sim.requestRender();
  }

  // --- views and selection -----------------------------------------------------------------------------
  /** Go to a camera view and keep the panel – its buttons and the header's cycle – in step. */
  function setCamera(id, { announce = false, animate = true } = {}) {
    select(byId.has(id) ? id : null); // first the card: it takes a part of the canvas
    flyTo(id, { animate });
    if (!speedIsMine) {
      speedControl.setValue(viewSpeed(id), { silent: true });
      applySpeed(speedControl.value);
    }
    syncViews({ announce });
  }
  function visit(id) {
    setCamera(id, { announce: false });
  }
  function syncViews({ announce = false } = {}) {
    for (const { id, button } of systemButtons) button.setAttribute('aria-pressed', String(state.view === id));
    picker.setActive(byId.has(state.view) ? state.view : null);
    panel.setCameraView(state.view, { announce });
  }
  function select(id) {
    state.selected = id;
    card.render();
    viewShift.sync();
  }

  /** The header's reset: time, view and display settings alike. Returns the way back. */
  function resetAll() {
    const before = {
      jd: state.jd, speed: state.speed, mine: speedIsMine, playing: state.playing, view: state.view, trueScale: state.trueScale,
      shown: Object.fromEntries(Object.keys(VIEW_DEFAULTS).map((key) => [key, state[key]])),
    };
    speedIsMine = false;
    view.reset();
    setTrueScale(VIEW_DEFAULTS.trueScale);
    setPlaying(true);
    setJD(dateToJD(new Date()), { fromInput: true });
    applyView();
    setCamera('overview');
    return () => {
      Object.entries(before.shown).forEach(([key, value]) => viewPrefs.set(key, value));
      Object.assign(state, before.shown);
      ['showZone', 'showOrbits', 'showLabels', 'showEccentric'].forEach((key, i) => toggles[i].setChecked(state[key], { silent: true }));
      speedIsMine = before.mine;
      speedControl.setValue(before.speed, { silent: true });
      applySpeed(before.speed);
      setPlaying(before.playing);
      setTrueScale(before.trueScale);
      setJD(before.jd, { fromInput: true });
      applyView();
      setCamera(before.view);
    };
  }

  // --- info ----------------------------------------------------------------------------------------------
  const info = el('details', 'lp-info');
  info.open = !compact;
  const infoSummary = el('summary', 'lp-info__summary');
  infoSummary.append(bindText(el('span', 'lp-info__title'), `${KEYS}.info.title`));
  const infoBody = el('div', 'lp-info__body');
  info.append(infoSummary, infoBody);
  let earthCell = null;
  let ghostCell = null;
  function renderInfo() {
    const paragraph = (key) => {
      const p = el('p');
      p.textContent = t(key);
      return p;
    };
    const pair = (list, key, value) => {
      const cell = el('dd');
      cell.textContent = value;
      list.append(bindText(el('dt'), key), cell);
      return cell;
    };
    infoBody.replaceChildren();
    const live = el('dl', 'lp-facts lp-facts--accent');
    earthCell = pair(live, `${KEYS}.info.earthNow`, '');
    ghostCell = state.showEccentric ? pair(live, `${KEYS}.legend.eccentricOrbit`, '') : null;
    if (ghostCell) ghostCell.style.color = 'var(--lp-danger)';
    const facts = el('dl', 'lp-facts');
    for (const key of ['earthSun', 'eccentricity', 'range']) pair(facts, `${KEYS}.info.${key}`, t(`${KEYS}.info.${key}Value`));
    infoBody.append(live, facts, paragraph(`${KEYS}.info.note`), paragraph(`${KEYS}.info.zoneNote`));
    if (state.showEccentric) infoBody.append(paragraph(`${KEYS}.info.eccentricNote`));
    infoBody.append(paragraph(`${KEYS}.info.${state.trueScale ? 'trueScaleNote' : 'scaleNote'}`), paragraph(`${KEYS}.info.beltNote`), paragraph(`${KEYS}.info.lightNote`));
    updateFacts(true);
  }
  let shownDistance = '';
  function updateFacts(force = false) {
    const text = formatDistance(earth.distanceAU);
    if (earthCell && (force || text !== shownDistance)) {
      shownDistance = text;
      earthCell.textContent = text;
      if (ghostCell) ghostCell.textContent = formatDistance(ghostDistanceAU);
    }
    panel.setStatus({ value: formatDate(state.jd), note: speedText(state.playing ? state.speed : 0) });
    if (force) card.render();
    else card.tick();
  }

  panel.add(speedRow, travel, dateControl, moreControls, createGraphicsSection(sim), { el: info });
  panel.setHeadline(picker.el); // phones: speed and the row of globes stay in reach under the picture
  container.append(panel.el);

  const hint = el('div', 'lp-sim__hint', { 'aria-hidden': 'true' });
  hint.append(bindText(el('span'), 'panel.hint'), document.createTextNode(' · '), bindText(el('span'), `${KEYS}.card.clickHint`));
  const credit = el('div', 'lp-sim__credit');
  const creditLink = el('a', '', { href: 'https://www.solarsystemscope.com/textures/', target: '_blank', rel: 'noopener noreferrer license' });
  bindText(creditLink, `${KEYS}.credit`);
  credit.append(creditLink);
  container.append(hint, credit);
  /** The card floats on wide screens; phones have it in the sheet, right under the globes. */
  function placeCard() {
    const floats = layoutMode() === 'float';
    if (floats) container.append(card.el);
    else travel.after(card.el);
    card.el.classList.toggle('is-docked', !floats);
  }
  placeCard();
  disposers.push(onLayoutChange(placeCard));
  viewShift.attach(panel);
  disposers.push(viewShift.dispose, addCinema(sim, panel, viewShift, [guides]));

  disposers.push(onLanguageChange(() => {
    renderInfo();
    card.render();
    dateControl.sync(true);
    sim.requestRender();
  }));

  // a turned phone or a resized window gets the view composed anew, unless somebody has already moved it
  const reframe = new ResizeObserver(() => {
    if (untouched && !flight) flyTo(state.view, { animate: false });
  });
  reframe.observe(viewport);
  disposers.push(() => reframe.disconnect());

  // --- go ---------------------------------------------------------------------------------------------------
  moveBodies();
  renderPlay();
  applyView();
  dateControl.sync(true);
  flyTo('overview', { animate: false });
  syncViews();
  if (!sim.reducedMotion) flyTo('overview', { from: 1.5 }); // a slow approach to begin with
  if (flight) flight.seconds = 2.6;
  sim.start();
  // the view of Jupiter is composed around its moons: know where they are before anybody goes there
  const lesson = setTimeout(jupiterMoons.learn, 4000);
  disposers.push(() => clearTimeout(lesson));

  // dev-only hook for automated checks (positions, render timing); stripped from production builds
  if (import.meta.env.DEV) {
    window.__lpSolarOrbit = {
      sim, state, bodies, star, sky, jupiterMoons, setJD, setCamera, setTrueScale, selectBody: select, setPlaying,
      positions: new Map(bodies.map((b) => [b.id, b.position])),
      frame: (dt) => {
        frame(dt);
        controls.update();
        place();
      },
    };
  }

  return () => {
    if (import.meta.env.DEV) delete window.__lpSolarOrbit;
    disposers.forEach((dispose) => dispose());
    renderer.domElement.removeEventListener('pointerdown', onGrab);
    renderer.domElement.removeEventListener('wheel', onGrab);
    labels.dispose();
    card.dispose();
    panel.dispose();
    picker.dispose();
    hint.remove();
    credit.remove();
    globes.dispose();
    disposeOrbits();
    sim.dispose();
    viewport.remove();
  };
}
