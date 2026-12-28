/**
 * The camera: one set of gestures from orbit down to walking through a street.
 *
 *  - drag: takes hold of the ground under the pointer, which then stays exactly there; above the horizon it turns the head
 *  - wheel, pinch: towards the point under the pointer; the view tilts up by itself on the way down
 *  - right button, Ctrl + drag, two fingers up or down: tilt and turn around the middle of the picture; twist to turn
 *  - double click or tap: fly there, near the ground land on it and walk
 *  - keys: W A S D or arrows to move, Q / E down and up, + / − zoom, Space to jump on foot, Shift to run or (with arrows) to turn and tilt
 *
 * The pose is geodetic (degrees, metres, heading and pitch against the plumb line of the place), written to `ctx.view` in the
 * area frame in double precision. Nothing goes below the ground, and at eye level the camera follows it.
 */
import * as THREE from 'three/webgpu';
import { createStride, EYE_HEIGHT, surfaceOf } from '../model/stride.js';
import { contact, walk } from '../model/contact.js';
import { carry } from '../model/passage.js';
import { createDrive } from '../drive/drive.js';
import { DEG } from '../model/geodesy.js';
import { createFlight, naturalPitch, offsetPlace, course, turn } from './flight.js';

export { EYE_HEIGHT };
const LOWEST = 1.5; // m above the ground
const HIGHEST = 2e7; // m
const RADIUS = 6371000;
const PITCH_LIMIT = 86 * DEG;
const CLICK_SLOP = 6; // px
const DOUBLE_MS = 320;
const GRAZING = Math.sin(4 * DEG); // flatter rays would fling the ground around

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const ease = (dt, seconds) => 1 - Math.exp(-dt / seconds);

/**
 * @param {object} ctx the engine
 * @param {{ reducedMotion?: () => boolean, onMode?: (mode: 'fly'|'walk'|'drive') => void, onInput?: () => void, sound?: object }} opts
 */
export function createControls(ctx, { reducedMotion = () => false, onMode, onInput, sound } = {}) {
  const { view, frame, terrain, env } = ctx;
  const dom = ctx.renderer.domElement;

  const stride = createStride((kind, force, side) => {
    if (kind === 'step') {
      kind = ride ? 'deck' : ctx.modules.landmarks?.footing?.(triple[0], triple[2]) ?? surfaceOf(cover);
    }
    sound?.play(kind, force, side);
  });
  let cover = -1;
  let depth = 0;

  // --- pose ---------------------------------------------------------------------------------------------------------
  let lon = 0;
  let lat = 0;
  let height = 0;
  let heading = 0;
  let pitch = 0;
  let ground = 0; // m, smoothed ground below the camera
  /** height above the ground kept while the visitor does nothing: finer terrain may still arrive */
  let resting = null;
  let mode = 'fly';
  let drive = null;
  let ride = null;
  let walkingSpeed = 0;
  let glance = 0;
  const rotation = new THREE.Euler();
  const pedals = new Set();
  /** field of view (degrees) of a landscape picture; portrait pictures get more height. `fixedFov` overrides both. */
  let fov = 55;
  let fixedFov = null;

  const up = new THREE.Vector3();
  const north = new THREE.Vector3();
  const east = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const right = new THREE.Vector3();
  const cameraUp = new THREE.Vector3();
  const matrix = new THREE.Matrix4();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const triple = [0, 0, 0];

  function basis() {
    const [p, l] = [lat * DEG, lon * DEG];
    const [sp, cp, sl, cl] = [Math.sin(p), Math.cos(p), Math.sin(l), Math.cos(l)];
    up.fromArray(frame.rotateEcef(cp * cl, cp * sl, sp, triple));
    north.fromArray(frame.rotateEcef(-sp * cl, -sp * sl, cp, triple));
    east.fromArray(frame.rotateEcef(-sl, cl, 0, triple));
  }
  /** Surface one stands on: ground or, where it is deeper, the sea. */
  const floorAt = (lonDeg, latDeg) => Math.max(terrain.heightAtLonLat(lonDeg, latDeg), env.seaLevel.value);
  /** On foot one can wade in as far as the chest. */
  const footingAt = (lonDeg, latDeg) => Math.max(terrain.heightAtLonLat(lonDeg, latDeg), env.seaLevel.value - 1.1);
  const standAt = (lonDeg, latDeg) => (mode === 'walk' ? footingAt(lonDeg, latDeg) : floorAt(lonDeg, latDeg));

  /** Reads the pose back from the camera after a gesture moved it as a rigid body; the horizon stays level. */
  function read(keepHeight) {
    const p = view.position;
    const g = frame.toLonLat(p.x, p.y, p.z);
    lon = g.lon;
    lat = g.lat;
    height = keepHeight ?? g.h;
    basis();
    forward.set(0, 0, -1).applyQuaternion(view.quaternion);
    right.set(1, 0, 0).applyQuaternion(view.quaternion);
    pitch = Math.asin(clamp(forward.dot(up), -1, 1));
    heading = Math.atan2(-right.dot(north), right.dot(east));
  }
  function write() {
    basis();
    frame.fromLonLat(lon, lat, height, triple);
    view.position.fromArray(triple);
    const yaw = drive ? drive.car.yaw : heading;
    const tilt = drive ? 0 : pitch;
    const [sh, ch, sp, cp] = [Math.sin(yaw), Math.cos(yaw), Math.sin(tilt), Math.cos(tilt)];
    a.copy(north).multiplyScalar(ch).addScaledVector(east, sh); // level direction of view
    right.copy(east).multiplyScalar(ch).addScaledVector(north, -sh);
    forward.copy(a).multiplyScalar(cp).addScaledVector(up, sp);
    cameraUp.copy(up).multiplyScalar(cp).addScaledVector(a, -sp);
    view.quaternion.setFromRotationMatrix(matrix.makeBasis(right, cameraUp, b.copy(forward).negate()));
    if (drive) {
      const { car } = drive;
      view.position.addScaledVector(right, -0.36);
      view.quaternion.multiply(quaternion.setFromEuler(rotation.set(car.pitch, 0, reducedMotion() ? 0 : car.roll, 'ZXY')));
      view.quaternion.multiply(quaternion.setFromEuler(rotation.set(pitch, -glance, 0, 'YXZ')));
      view.fov = 58 + 19 * Math.max(0, 1 - aspect());
      return;
    }
    if (mode === 'walk' && !flight) {
      const { bob, sway, roll } = stride.view;
      view.position.addScaledVector(up, bob).addScaledVector(right, sway);
      view.quaternion.multiply(quaternion.setFromAxisAngle(b.set(0, 0, 1), roll));
    }
    view.fov = fixedFov ?? pictureFov();
  }
  const aspect = () => Math.max(0.2, dom.clientWidth / Math.max(1, dom.clientHeight));
  const pictureFov = () => (Math.atan(Math.tan((fov * DEG) / 2) * (1 + 0.8 * Math.max(0, 1 - aspect()))) * 2) / DEG;

  // --- picking --------------------------------------------------------------------------------------------------------
  /** Direction (area frame) through a point of the page. */
  function rayAt(clientX, clientY, out) {
    const box = dom.getBoundingClientRect();
    const tan = Math.tan((view.fov * DEG) / 2);
    const x = ((clientX - box.left + ctx.state.viewShift.x) / box.width) * 2 - 1;
    const y = 1 - ((clientY - box.top + ctx.state.viewShift.y) / box.height) * 2;
    return out.set(x * tan * aspect(), y * tan, -1).normalize().applyQuaternion(view.quaternion);
  }
  const middle = (out) => {
    const box = dom.getBoundingClientRect();
    return rayAt(box.left + box.width / 2 - ctx.state.viewShift.x, box.top + box.height / 2 - ctx.state.viewShift.y, out);
  };
  const probe = new THREE.Vector3();
  /** Distance (m) along a ray to a sphere around a centre; null when it misses. */
  function toSphere(origin, dir, centre, radius) {
    probe.copy(origin).sub(centre);
    const along = probe.dot(dir);
    const c = probe.lengthSq() - radius * radius;
    const d = along * along - c;
    if (d < 0) return null;
    const near = -along - Math.sqrt(d);
    return near > 0 ? near : null;
  }
  /** First point of the ground (or the sea) along a ray from the camera; null in the sky. */
  function pick(dir) {
    const origin = view.position;
    const above = (t) => {
      const g = frame.toLonLat(origin.x + dir.x * t, origin.y + dir.y * t, origin.z + dir.z * t);
      return g.h - floorAt(g.lon, g.lat);
    };
    const agl = height - floorAt(lon, lat);
    let t = 0;
    let gap = agl;
    if (agl > 40000) {
      // from afar the ellipsoid is the ground
      let radius = 6378137 - 21385 * up.dot(view.axis) ** 2;
      for (let i = 0; i < 3; i++) {
        if (t) radius = b.copy(origin).addScaledVector(dir, t).sub(view.center).length() - above(t);
        const hit = toSphere(origin, dir, view.center, radius);
        if (hit === null) return null;
        t = hit;
      }
      return new THREE.Vector3().copy(origin).addScaledVector(dir, t);
    }
    const slope = dir.dot(up);
    if (slope > 0.25) return null;
    const far = Math.sqrt(2 * RADIUS * Math.max(2, agl)) * 1.3 + 4000;
    for (let i = 0; i < 220 && t < far; i++) {
      const last = t;
      t += clamp(gap * 0.8, 0.25 + t * 0.012, 1500);
      gap = above(t);
      if (gap <= 0) {
        let [lo, hi] = [last, t];
        for (let k = 0; k < 14; k++) {
          const mid = (lo + hi) / 2;
          if (above(mid) > 0) lo = mid;
          else hi = mid;
        }
        return new THREE.Vector3().copy(origin).addScaledVector(dir, hi);
      }
    }
    return null;
  }
  /** What a gesture works on where there is no ground under the pointer. */
  function pickOrAhead(dir) {
    const hit = pick(dir);
    if (hit) return hit;
    const reach = clamp((height - floorAt(lon, lat)) * 5, 25, 4e6);
    return new THREE.Vector3().copy(view.position).addScaledVector(dir, reach);
  }

  // --- rigid motions ----------------------------------------------------------------------------------------------------
  /** Centre of the local curvature: turning around it slides the camera level over the ground. */
  const centreOf = (out) => (height > 200000 ? out.copy(view.center) : out.copy(view.position).addScaledVector(up, -(RADIUS + height)));
  const centre = new THREE.Vector3();
  /** Turns the camera around a point. */
  function turnAround(point, q) {
    view.position.sub(point).applyQuaternion(q).add(point);
    view.quaternion.premultiply(q);
  }
  function slide(q) {
    const h = height;
    centreOf(centre);
    turnAround(centre, q);
    read(h);
  }
  /** Moves the camera so that `held` (a point of the ground) lies under the ray again. @returns the rotation used */
  function hold(held, dir) {
    centreOf(centre);
    const radius = a.copy(held).sub(centre).length();
    // keep the ray off the horizon
    const slope = dir.dot(up);
    const limit = height > 200000 ? 0 : GRAZING;
    if (slope > -limit) dir.addScaledVector(up, -limit - slope - 1e-4).normalize();
    let t = toSphere(view.position, dir, centre, radius);
    if (t === null) {
      // off the limb of the globe: the nearest point of it
      if (height < 200000) return null;
      t = Math.max(0, -probe.copy(view.position).sub(centre).dot(dir));
    }
    const from = b.copy(view.position).addScaledVector(dir, t).sub(centre).normalize();
    quaternion.setFromUnitVectors(from, a.normalize());
    slide(quaternion);
    return quaternion;
  }

  function zoom(logScale, target) {
    const s = Math.exp(logScale);
    const distance = a.copy(view.position).sub(target).length();
    if (s < 1 && distance * s < 2.2) return false;
    view.position.sub(target).multiplyScalar(s).add(target);
    read();
    if (height > ceiling()) {
      height = ceiling();
      write();
    }
    // the view follows its natural tilt: up on the way down, down on the way up
    const agl = height - floorAt(lon, lat);
    const wanted = naturalPitch(agl);
    if (agl > 80000 || (s < 1 ? pitch < wanted : pitch > wanted)) tilt((wanted - pitch) * (1 - Math.exp(-Math.abs(logScale) * 1.15)), target);
    return true;
  }
  /** Tilts by an angle around a point of the ground, which keeps its place in the picture. */
  function tilt(angle, target) {
    const next = clamp(pitch + angle, -Math.PI / 2, PITCH_LIMIT);
    write();
    turnAround(target, quaternion.setFromAxisAngle(right, next - pitch));
    const wanted = heading;
    read();
    pitch = next;
    if (next < -89 * DEG) heading = wanted; // straight down the heading is only known from before
    write();
  }
  function rotate(angle, target) {
    write();
    turnAround(target, quaternion.setFromAxisAngle(up, -angle));
    read();
    write();
  }
  /** Height (m) from which the whole globe fits into the picture. */
  function globeHeight() {
    const half = Math.atan(Math.tan((pictureFov() * DEG) / 2) * Math.min(1, aspect()));
    return RADIUS / Math.sin(half * 0.88) - RADIUS;
  }
  const ceiling = () => Math.max(HIGHEST, globeHeight() * 1.05);

  // --- gestures ----------------------------------------------------------------------------------------------------------
  const pointers = new Map();
  /** { kind: 'pan' | 'look' | 'orbit' | 'pinch' | 'tilt' | 'wait', … } */
  let gesture = null;
  /** motion left over after a gesture ends */
  const inertia = { slide: new THREE.Vector3(), heading: 0, pitch: 0, kind: null, target: new THREE.Vector3(), turns: false };
  const wheel = { rest: 0, target: null, x: 0, y: 0 };
  const held = new Set();
  const stick = { x: 0, y: 0 };
  const pace = new THREE.Vector2(); // smoothed walking / flying velocity (right, forward) in m/s
  let flight = null;
  let lastTap = null;

  function stop() {
    inertia.slide.set(0, 0, 0);
    inertia.heading = inertia.pitch = 0;
    wheel.rest = 0;
  }
  function touched() {
    if (flight) land(false);
    resting = null;
    onInput?.();
  }
  function begin(kind, extra = {}) {
    stop();
    gesture = { kind, ...extra };
  }
  const pointerList = () => [...pointers.values()];
  function beginOne(p) {
    const dir = rayAt(p.x, p.y, new THREE.Vector3());
    if (p.orbit && mode === 'fly') {
      begin('orbit', { x: p.x, y: p.y, target: pick(middle(new THREE.Vector3())) });
      return;
    }
    const point = mode === 'fly' ? pick(dir) : null;
    const flat = point && height < 200000 && dir.dot(up) > -GRAZING;
    if (point && !flat) begin('pan', { held: point });
    else begin('look', { x: p.x, y: p.y });
  }
  const between = () => {
    const [p, q] = pointerList();
    return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, distance: Math.max(20, Math.hypot(p.x - q.x, p.y - q.y)), angle: Math.atan2(q.y - p.y, q.x - p.x) };
  };

  function onPointerDown(e) {
    if (e.pointerType === 'mouse' && e.button > 2) return;
    dom.setPointerCapture?.(e.pointerId);
    dom.focus?.({ preventScroll: true });
    if (mode === 'walk') sound?.unlock();
    touched();
    const p = { x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY, moved: false, time: e.timeStamp, orbit: e.button !== 0 || e.ctrlKey || e.shiftKey, touch: e.pointerType !== 'mouse' };
    pointers.set(e.pointerId, p);
    if (pointers.size === 1) beginOne(p);
    else if (pointers.size === 2) {
      pointerList().forEach((q) => { q.moved = true; });
      begin('wait', { start: between(), last: between() });
    }
    dom.classList.add('is-dragging');
  }
  function onPointerMove(e) {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    p.x = e.clientX;
    p.y = e.clientY;
    if (!p.moved && Math.hypot(p.x - p.startX, p.y - p.startY) > CLICK_SLOP) p.moved = true;
  }
  function onPointerUp(e) {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    pointers.delete(e.pointerId);
    if (pointers.size === 1) {
      const [rest] = pointerList();
      beginOne(rest);
      return;
    }
    if (pointers.size) return;
    dom.classList.remove('is-dragging');
    const kind = gesture?.kind;
    gesture = null;
    inertia.kind = kind;
    if (e.type === 'pointercancel' || p.moved || p.orbit) {
      lastTap = null;
      return;
    }
    if (lastTap && e.timeStamp - lastTap.time < DOUBLE_MS && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < 28) {
      lastTap = null;
      if (drive) recenter();
      else goTo(p.x, p.y);
    } else lastTap = { time: e.timeStamp, x: p.x, y: p.y };
  }
  function onWheel(e) {
    e.preventDefault();
    touched();
    if (drive) return;
    const pixels = e.deltaY * (e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? 600 : 1) * (e.ctrlKey ? 5 : 1);
    if (mode === 'walk') {
      if (pixels < 0) return; // on foot there is nothing to zoom into
      setMode('fly', { move: false });
    }
    if (!wheel.target || Math.hypot(e.clientX - wheel.x, e.clientY - wheel.y) > 3 || Math.abs(wheel.rest) < 0.01) {
      Object.assign(wheel, { x: e.clientX, y: e.clientY, target: pickOrAhead(rayAt(e.clientX, e.clientY, new THREE.Vector3())) });
    }
    // the last metres to and from the ground would take forever at the pace of the globe
    const pace = 0.0019 * (1.7 - 0.7 * smooth(30, 400, height - ground));
    wheel.rest = clamp(wheel.rest + pixels * pace, -2.6, 2.6);
  }
  const onContextMenu = (e) => e.preventDefault();

  const MOVES = {
    KeyW: [0, 1], ArrowUp: [0, 1], KeyS: [0, -1], ArrowDown: [0, -1], KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0],
  };
  const OTHERS = new Set(['KeyQ', 'KeyE', 'NumpadAdd', 'NumpadSubtract', 'Equal', 'BracketRight', 'Minus', 'Slash']);
  const typing = (t) => t instanceof Element && (t.matches('textarea, select, input:not([type=range]):not([type=checkbox])') || t.isContentEditable);
  function jump() {
    if (mode !== 'walk' || flight) return;
    touched();
    sound?.unlock();
    stride.jump();
  }
  function onKeyDown(e) {
    if (e.ctrlKey || e.metaKey || e.altKey || typing(e.target)) return;
    if (drive && e.code === 'KeyR') recenter();
    if (e.code === 'Space' && mode !== 'fly') {
      if (e.target instanceof Element && e.target.closest('button, input, summary, a, [role="button"]')) return;
      e.preventDefault();
      if (drive) held.add('Space');
      else if (!e.repeat) jump();
      return;
    }
    if (mode === 'walk' && MOVES[e.code] && !e.repeat) sound?.unlock();
    const arrow = e.code.startsWith('Arrow');
    if (arrow && e.target instanceof Element && e.target.matches('input, summary')) return;
    if (e.key === 'Shift') held.add('Shift');
    if (!MOVES[e.code] && !OTHERS.has(e.code) && e.key !== '+' && e.key !== '-') return;
    const code = e.key === '+' ? 'Plus' : e.key === '-' ? 'Dash' : e.code;
    if (!held.has(code)) touched();
    held.add(code);
    if (arrow) e.preventDefault();
  }
  function onKeyUp(e) {
    held.delete(e.code);
    if (e.key === 'Shift') held.delete('Shift');
    held.delete('Plus');
    held.delete('Dash');
  }
  const onBlur = () => {
    held.clear();
    pedals.clear();
    stick.x = stick.y = 0;
    pace.set(0, 0);
  };

  dom.addEventListener('pointerdown', onPointerDown);
  dom.addEventListener('pointermove', onPointerMove);
  dom.addEventListener('pointerup', onPointerUp);
  dom.addEventListener('pointercancel', onPointerUp);
  dom.addEventListener('wheel', onWheel, { passive: false });
  dom.addEventListener('contextmenu', onContextMenu);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);

  // --- one frame of a gesture ----------------------------------------------------------------------------------------------
  const ray = new THREE.Vector3();
  function applyGesture(dt) {
    const perPixel = (view.fov * DEG) / Math.max(1, dom.clientHeight);
    const track = ease(dt, 0.05);
    if (gesture.kind === 'pan') {
      const [p] = pointerList();
      const q = hold(gesture.held, rayAt(p.x, p.y, ray));
      if (!q) return;
      write();
      a.set(q.x, q.y, q.z).multiplyScalar(2 / dt); // small turn → angular velocity
      inertia.slide.lerp(a, track);
      return;
    }
    if (gesture.kind === 'look' || gesture.kind === 'orbit') {
      const [p] = pointerList();
      const [dx, dy] = [p.x - gesture.x, p.y - gesture.y];
      gesture.x = p.x;
      gesture.y = p.y;
      let dh;
      let dp;
      if (gesture.kind === 'look') {
        // the sky (or the street) follows the finger; on touch screens a little faster, the picture is small
        const k = perPixel * (p.touch ? 1.45 : 1.1);
        dh = (-dx * k) / Math.max(0.45, Math.cos(pitch));
        dp = dy * k;
      } else {
        dh = dx * 0.0052;
        dp = -dy * 0.0046;
      }
      steer(dh, dp, gesture.target);
      inertia.heading += (dh / dt - inertia.heading) * track;
      inertia.pitch += (dp / dt - inertia.pitch) * track;
      if (gesture.target) inertia.target.copy(gesture.target);
      inertia.turns = !!gesture.target;
      return;
    }
    // two fingers: first see what they are up to
    if (drive) return;
    const now = between();
    if (gesture.kind === 'wait') {
      const { start } = gesture;
      const pull = Math.abs(now.distance - start.distance);
      const twist = Math.abs(turn(start.angle, now.angle)) * start.distance * 0.5;
      const move = Math.abs(now.y - start.y);
      if (Math.max(pull, twist, move) < 9) return;
      const point = pickOrAhead(rayAt(start.x, start.y, ray));
      if (mode === 'walk' && pull > move && now.distance < start.distance) setMode('fly', { move: false });
      gesture = move > 1.3 * Math.max(pull, twist) || mode === 'walk'
        ? { kind: 'tilt', last: now, target: mode === 'walk' ? null : pick(middle(new THREE.Vector3())) }
        : { kind: 'pinch', last: now, target: point };
    }
    const { last } = gesture;
    if (gesture.kind === 'tilt') {
      const dh = (now.x - last.x) * 0.0052;
      const dp = -(now.y - last.y) * 0.0056;
      steer(dh, dp, gesture.target);
      inertia.heading += (dh / dt - inertia.heading) * track;
      inertia.pitch += (dp / dt - inertia.pitch) * track;
      if (gesture.target) inertia.target.copy(gesture.target);
      inertia.turns = !!gesture.target;
    } else {
      zoom(Math.log(last.distance / now.distance) * 1.15, gesture.target);
      rotate(-turn(last.angle, now.angle), gesture.target);
      hold(gesture.target, rayAt(now.x, now.y, ray));
      write();
    }
    gesture.last = now;
  }

  /** Turns and tilts – around a point of the ground, or the head when there is none. */
  function steer(dh, dp, target) {
    if (drive) {
      glance += dh;
      pitch = clamp(pitch + dp, -72 * DEG, 52 * DEG);
      return;
    }
    if (!target) {
      heading += dh;
      pitch = clamp(pitch + dp, -Math.PI / 2, PITCH_LIMIT);
      return;
    }
    rotate(dh, target);
    // near the ground the camera stays where it is and looks up instead of digging in
    const agl = height - floorAt(lon, lat);
    if (dp > 0 && (agl < 3 || pitch > -3 * DEG)) pitch = clamp(pitch + dp, -Math.PI / 2, PITCH_LIMIT);
    else if (dp < 0 && pitch > -3 * DEG) pitch += dp;
    else tilt(dp, target);
    write();
  }

  function coast(dt) {
    const fade = Math.exp(-dt / 0.32);
    const speed = inertia.slide.length();
    if (speed * RADIUS > Math.max(0.05, (height - ground) * 0.01)) {
      quaternion.setFromAxisAngle(a.copy(inertia.slide).divideScalar(speed), speed * dt);
      slide(quaternion);
      write();
      inertia.slide.multiplyScalar(fade);
    } else inertia.slide.set(0, 0, 0);
    if (Math.abs(inertia.heading) + Math.abs(inertia.pitch) > 0.004) {
      steer(inertia.heading * dt, inertia.pitch * dt, inertia.turns ? inertia.target : null);
      const quick = Math.exp(-dt / (inertia.kind === 'look' ? 0.14 : 0.24));
      inertia.heading *= quick;
      inertia.pitch *= quick;
    }
  }

  function applyKeys(dt) {
    walkingSpeed = 0;
    const run = held.has('Shift');
    let [x, y] = [stick.x, stick.y];
    let [dh, dp] = [0, 0];
    for (const [code, move] of Object.entries(MOVES)) {
      if (!held.has(code)) continue;
      const arrow = code.startsWith('Arrow');
      if (arrow && (mode === 'fly' || move[0])) {
        dh += move[0];
        dp += mode === 'walk' ? 0 : move[1];
      } else {
        x += move[0];
        y += move[1];
      }
    }
    const lift = (held.has('KeyE') ? 1 : 0) - (held.has('KeyQ') ? 1 : 0);
    const size = Math.hypot(x, y);
    const agl = Math.max(LOWEST, height - ground);
    let top = 0;
    if (size > 0.02) {
      if (mode === 'walk') top = stride.speed(run || Math.hypot(stick.x, stick.y) > 0.94, depth);
      else top = Math.min(4e6, 3 + agl * 1.1) * (run ? 3 : 1);
      top *= Math.min(1, size) / size;
    }
    const k = ease(dt, mode === 'fly' ? 0.22 : stride.airborne ? 0.18 : stride.swimming ? 0.36 : 0.065);
    pace.x += (x * top - pace.x) * k;
    pace.y += (y * top - pace.y) * k;
    const speed = pace.length();
    let moved = false;
    if (speed > 0.02) {
      const to = offsetPlace({ lat, lon }, speed * dt, heading + Math.atan2(pace.x, pace.y));
      // the heading follows the meridians, so that one keeps going straight on
      const { bearing } = course(to, { lat, lon });
      if (height > 50000) heading += turn(heading + Math.atan2(pace.x, pace.y) + Math.PI, bearing);
      if (mode === 'walk' && terrain.heightAt && course({ lat, lon }, { lat: frame.latDeg, lon: frame.lonDeg }).distance < 25000) {
        const [x, , z] = frame.fromLonLat(lon, lat, 0, triple);
        const [tx, , tz] = frame.fromLonLat(to.lon, to.lat, 0, triple);
        const feet = stride.swimming ? height - 0.32 : stride.foot ?? ground;
        const result = walk(ctx, x, z, tx - x, tz - z, feet, stride.airborne);
        walkingSpeed = result.travelled / dt;
        // Project back onto the ellipsoid, keeping the camera stable at rest.
        if (result.travelled > 0) ({ lat, lon } = frame.toLonLat(result.x, triple[1], result.z));
      } else {
        lat = to.lat;
        lon = to.lon;
        walkingSpeed = speed;
      }
      moved = true;
    } else pace.set(0, 0);
    if (lift && mode === 'fly') {
      height = Math.min(ceiling(), height + lift * dt * (2 + agl * 0.9) * (run ? 2.5 : 1));
      moved = true;
    }
    if (dh || dp) {
      heading += dh * dt * 1.5;
      pitch = clamp(pitch + dp * dt * 0.9, -Math.PI / 2, PITCH_LIMIT);
      moved = true;
    }
    const zoomKey = (held.has('Dash') || held.has('Minus') || held.has('Slash') || held.has('NumpadSubtract') ? 1 : 0) - (held.has('Plus') || held.has('Equal') || held.has('BracketRight') || held.has('NumpadAdd') ? 1 : 0);
    if (zoomKey && mode === 'fly') {
      write();
      wheel.target ??= pickOrAhead(middle(new THREE.Vector3()));
      wheel.rest = clamp(wheel.rest + zoomKey * dt * 1.6, -0.5, 0.5);
    }
    return moved;
  }

  // --- flights ---------------------------------------------------------------------------------------------------------------
  /**
   * Flies to a pose. Degrees and metres; heading clockwise from north. Resolves to true on arrival, false when interrupted.
   * @param {{ lat: number, lon: number, agl?: number, height?: number, heading?: number, pitch?: number, duration?: number }} pose
   */
  function flyTo(pose) {
    if (drive) setMode('fly', { move: false });
    if (flight) land(false);
    stop();
    gesture = null;
    pace.set(0, 0);
    ride = null;
    stride.reset();
    const from = { lat, lon, agl: Math.max(0.1, height - floorAt(lon, lat)), heading, pitch };
    const agl = pose.agl ?? Math.max(EYE_HEIGHT, (pose.height ?? 100) - floorAt(pose.lon, pose.lat));
    const to = { lat: pose.lat, lon: pose.lon, agl, heading: (pose.heading ?? heading / DEG) * DEG, pitch: pose.pitch === undefined ? naturalPitch(agl) : pose.pitch * DEG };
    if (reducedMotion()) {
      put(to);
      ctx.cut();
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      flight = { path: createFlight(from, to, pose.duration), to, from: floorAt(lon, lat), time: 0, lift: 0, resolve };
    });
  }
  function land(arrived) {
    const { resolve } = flight;
    flight = null;
    fixedFov = null;
    ground = standAt(lon, lat);
    resolve(arrived);
  }
  function applyFlight(dt) {
    flight.time += dt;
    const t = Math.min(1, flight.time / flight.path.duration);
    const p = flight.path.at(t);
    ({ lat, lon, heading, pitch } = p);
    const here = floorAt(lon, lat);
    const base = flight.from + (standAt(flight.to.lon, flight.to.lat) - flight.from) * p.blend;
    const want = here + clamp(p.agl * 0.45, 1.2, 60);
    flight.lift += (Math.max(0, want - base - p.agl) - flight.lift) * ease(dt, 0.25);
    height = Math.max(here + 1.2, base + p.agl + flight.lift * (1 - smooth(0.9, 1, t)));
    if (t < 1) return;
    put(flight.to);
    land(true);
  }
  /** Takes a pose (angles in rad) at once. */
  function put(pose) {
    ride = null;
    ({ lat, lon, heading, pitch } = pose);
    stride.reset();
    pace.set(0, 0);
    ground = standAt(lon, lat);
    height = ground + pose.agl;
    resting = pose.agl < 20000 ? pose.agl : null;
  }

  /** Double click or tap: closer to that point; near the ground stand there. */
  function goTo(clientX, clientY) {
    const point = pick(rayAt(clientX, clientY, ray));
    if (!point) return;
    const target = frame.toLonLat(point.x, point.y, point.z);
    const agl = height - floorAt(lon, lat);
    const { bearing } = course({ lat, lon }, target);
    const facing = pitch < -80 * DEG ? heading : bearing;
    if (mode === 'walk' || agl < 70) {
      setMode('walk', { move: false });
      flyTo({ lat: target.lat, lon: target.lon, agl: EYE_HEIGHT, heading: facing / DEG, pitch: -1 });
      return;
    }
    const next = agl * 0.27;
    const down = naturalPitch(next);
    const stand = down < -85 * DEG ? target : offsetPlace(target, next / Math.tan(-down), facing + Math.PI);
    flyTo({ ...stand, agl: next, heading: facing / DEG, pitch: down / DEG });
  }

  function recenter() {
    stop();
    glance = 0;
    pitch = -5 * DEG;
  }
  function driveFrame(dt) {
    // Consume drags while the accelerator is held, including their inertia.
    const down = (key, arrow) => Number(held.has(key) || held.has(arrow) || pedals.has(key));
    const forward = down('KeyW', 'ArrowUp');
    if (forward) recenter();
    drive.update(dt, {
      throttle: forward - down('KeyS', 'ArrowDown'),
      steer: down('KeyD', 'ArrowRight') - down('KeyA', 'ArrowLeft'),
      brake: held.has('Space'),
    }, glance, pitch);
    const { car } = drive;
    ({ lat, lon } = frame.toLonLat(car.x, 0, car.z));
    heading = car.yaw + glance;
    ground = car.height;
    height = ground + 1.32;
    write();
  }

  /** On foot, driving or in the air. With `move` the camera goes down to the street ahead or takes off again. */
  function setMode(next, { move = true } = {}) {
    if (drive && next === mode) return;
    const onBoard = drive?.onBoard || ride;
    ride = null;
    if (drive) {
      drive.dispose();
      drive = null;
      resting = null;
      stop();
      gesture = null;
      ctx.cut();
    }
    if (next === 'drive') {
      touched();
      gesture = null;
      fixedFov = null;
      recenter();
      drive = createDrive(ctx, sound, { lon, lat, heading, agl: onBoard ? EYE_HEIGHT : height - floorAt(lon, lat) });
      ctx.cut();
    }
    if (next !== mode) {
      stop(); // A previous look drag must not start coasting on takeoff.
      mode = next;
      onMode?.(mode);
    }
    onBlur();
    stride.reset();
    depth = 0;
    if (drive) return driveFrame(0.001);
    if (!move) return;
    write();
    const agl = height - floorAt(lon, lat);
    if (mode === 'walk' && !onBoard && agl > 2.5) {
      const ahead = pick(middle(ray));
      const spot = ahead ? frame.toLonLat(ahead.x, ahead.y, ahead.z) : { lat, lon };
      const near = course({ lat, lon }, spot).distance < Math.max(600, agl * 8) ? spot : { lat, lon };
      flyTo({ lat: near.lat, lon: near.lon, agl: EYE_HEIGHT, pitch: -1 });
    } else if (mode === 'fly' && agl < 6) flyTo({ ...offsetPlace({ lat, lon }, 42, heading + Math.PI), agl: 24, pitch: -16 });
  }

  // --- per frame ---------------------------------------------------------------------------------------------------------------
  function before(tick) {
    const dt = clamp(tick.dt, 0.001, 0.1);
    if (flight) {
      applyFlight(dt);
      write();
      return;
    }
    const oldGround = ground;
    if (gesture) applyGesture(dt);
    else if (mode === 'fly') coast(dt);
    if (drive) return driveFrame(dt);
    if (wheel.rest) {
      const part = Math.abs(wheel.rest) < 0.002 ? wheel.rest : wheel.rest * ease(dt, 0.09);
      wheel.rest -= part;
      if (!zoom(part, wheel.target)) wheel.rest = 0;
      if (!wheel.rest) wheel.target = null;
    }
    const decks = ctx.modules.landmarks?.decks;
    const carried = carry(decks, ride);
    if (carried) {
      ({ lat, lon } = frame.toLonLat(carried.x, -(carried.x ** 2 + carried.z ** 2) / 12742000, carried.z));
      heading += carried.turn;
      stride.lift(carried.lift);
    }
    const moved = applyKeys(dt);
    if (moved) resting = null;

    // stand on the ground, follow it closely when low, never dig in
    const now = mode === 'walk' ? null : standAt(lon, lat);
    if (mode === 'walk') {
      frame.fromLonLat(lon, lat, 0, triple);
      cover = terrain.coverAt(triple[0], triple[2]);
      const [x, , z] = triple;
      const local = terrain.heightAt && Math.hypot(x, z) < 25000 && Math.abs(triple[1]) < 200;
      const support = local && contact(ctx, x, z, 0.29, stride.foot);
      ride = support && !support.hit ? support.ride : null;
      let floor = support ? support.floor : terrain.heightAtLonLat(lon, lat);
      if (ride) cover = 1;
      let water = ctx.areaId === 'fanoe' ? env.seaLevel.value : -Infinity;
      // The inland water mesh carries its own water level and depth.
      if (cover >= 50 && cover <= 52) {
        const pool = ctx.modules.water?.inland?.at(triple[0], triple[2]);
        if (pool && floor < pool.level + 0.15 && pool.level > water) {
          water = pool.level;
          floor = Math.min(floor, water - pool.depth);
        }
      }
      depth = water - floor;
      ground = Math.max(floor, water - 1.1);
      // Preserve a preset's eye height on dry ground. A landing in water
      // or a rising tide must engage buoyancy even without another input.
      if (depth > 0.04) resting = null;
      height = resting !== null ? ground + resting : stride.advance(dt, walkingSpeed, floor, water, reducedMotion());
    } else if (resting !== null) {
      ground = now;
      height = now + resting;
    } else {
      ground += (now - ground) * ease(dt, 0.12);
      const follow = 1 - smooth(8, 90, height - ground);
      height = Math.max(now + LOWEST, height + (ground - oldGround) * follow);
    }
    write();
  }

  return {
    before,
    flyTo,
    setMode,
    jump, pedals, recenter,
    get car() { return drive?.car; },
    get swimming() { return stride.swimming; },
    stick,
    get mode() { return mode; },
    get flying() { return flight !== null; },
    /** The pose in degrees and metres. */
    get pose() {
      return {
        lat, lon, height, agl: height - floorAt(lon, lat), heading: (((heading / DEG) % 360) + 360) % 360, pitch: pitch / DEG,
      };
    },
    /** Jumps to a pose; `fov` fixes the vertical field of view (captures). */
    place({ lat: toLat, lon: toLon, agl = EYE_HEIGHT, height: absolute, heading: h = 0, pitch: p = 0, fov: exact }) {
      if (flight) land(false);
      stop();
      gesture = null;
      if (drive) setMode('fly', { move: false });
      put({ lat: toLat, lon: toLon, agl, heading: h * DEG, pitch: p * DEG });
      if (absolute !== undefined) {
        height = absolute;
        resting = null;
      }
      fixedFov = exact ?? null;
      write();
    },
    globeHeight,
    // Apply the idle orbit before the usual frame update. Placing the camera
    // here would cancel a gesture or a flight on every frame.
    orbitTo(longitude) { lon = longitude; },
    get fov() { return fov; },
    set fov(v) {
      fov = v;
      fixedFov = null;
    },
    /** One zoom step around the middle of the picture (buttons). */
    zoomBy(step) {
      if (drive) return;
      touched();
      if (mode === 'walk') setMode('fly', { move: false });
      wheel.target = pickOrAhead(middle(new THREE.Vector3()));
      wheel.rest = clamp(wheel.rest + step, -2.6, 2.6);
    },
    /** Ends a flight where it is. */
    cancel() {
      if (flight) land(false);
    },
    dispose() {
      drive?.dispose();
      if (flight) land(false);
      dom.removeEventListener('pointerdown', onPointerDown);
      dom.removeEventListener('pointermove', onPointerMove);
      dom.removeEventListener('pointerup', onPointerUp);
      dom.removeEventListener('pointercancel', onPointerUp);
      dom.removeEventListener('wheel', onWheel);
      dom.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    },
  };
}
