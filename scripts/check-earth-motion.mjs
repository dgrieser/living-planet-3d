import assert from 'node:assert/strict';
import { Quaternion, Vector3 } from 'three/webgpu';
import { createControls } from '../src/sims/earth/core/controls.js';
import { createFrame } from '../src/sims/earth/core/frame.js';
import { contact, walk as moveOnFoot } from '../src/sims/earth/model/contact.js';
import { passage, carry } from '../src/sims/earth/model/passage.js';
import { landmarkContact } from '../src/sims/earth/world/landmarks/contact.js';
import { Model } from '../src/sims/earth/world/landmarks/kit.js';
import { createCar } from '../src/sims/earth/model/car.js';
import { createStride, EYE_HEIGHT, surfaceOf } from '../src/sims/earth/model/stride.js';

const steps = [];
const feet = createStride((kind, force, side) => steps.push({ kind, force, side }));
const advance = (speed, water = -Infinity, reduce = false) => feet.advance(0.01, speed, 0, water, reduce);
assert.deepEqual([1, 6, 43, 30].map(surfaceOf), ['paving', 'gravel', 'sand', 'grass']);
assert.equal(advance(0), EYE_HEIGHT);
const walk = feet.speed(false, 0);
const sprint = feet.speed(true, 0);
assert.ok(sprint > 5 * walk);
for (let i = 0; i < 200; i++) {
  advance(walk);
  assert.ok(Math.abs(feet.view.bob) <= 0.01);
}
assert.equal(steps.length, 4);
assert.ok(steps.every((s, i) => s.kind === 'step' && (!i || s.side !== steps[i - 1].side)));
feet.jump();
let peak = 0;
for (let i = 0; i < 80; i++) {
  peak = Math.max(peak, advance(sprint));
  if (i === 34) feet.jump();
}
assert.ok(!feet.airborne && peak > 2.97 && peak < 2.99);
assert.equal(steps.length, 6, 'Only takeoff and landing during jump');
for (let i = 0; i < 150; i++) advance(0.9, 0.6);
assert.equal(steps.at(-1).kind, 'wade');
for (let i = 0; i < 200; i++) advance(0.9, 2.4);
assert.ok(Math.abs(advance(0, 2.4) - 2.72) < 0.01);
assert.equal(steps.at(-1).kind, 'swim');
feet.jump();
advance(1, 1.3, true);
assert.ok(feet.swimming && !feet.airborne);
assert.ok(Object.values(feet.view).every((v) => v === 0));
advance(1, 1.1);
assert.ok(!feet.swimming);
feet.reset();
assert.equal(advance(0, 0), EYE_HEIGHT);
steps.length = 0;
for (let i = 0; i < 200; i++) {
  advance(sprint);
  const { bob, sway, roll } = feet.view;
  assert.ok(Math.abs(bob) <= 0.015 && Math.abs(sway) <= 0.01 && Math.abs(roll) <= 0.0015);
}
assert.equal(steps.length, 8, 'Sprint at about four footfalls per second');
console.log('✔ Footfall timing, sprint, jump, wading, swimming, reduced motion');

// Land via a preset before the inland mesh streams in. No keypress
// should be needed to leave the bank or to follow a changing tide.
{
  const events = {};
  const target = { addEventListener(type, fn) { events[type] = fn; }, removeEventListener() {} };
  globalThis.window = target;
  const inland = { at: () => null };
  const ctx = {
    areaId: 'luebbecke', frame: createFrame(52, 8),
    view: { position: new Vector3(), quaternion: new Quaternion() },
    state: { viewShift: { x: 0, y: 0 } },
    renderer: { domElement: {
      ...target, clientWidth: 800, clientHeight: 600, classList: { add() {}, remove() {} },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    } },
    env: { seaLevel: { value: -60 } },
    terrain: { heightAtLonLat: () => 0, coverAt: () => 50 },
    modules: { water: { inland } },
  };
  const c = createControls(ctx);
  c.setMode('walk', { move: false });
  c.place({ lat: 52, lon: 8, agl: 1.95 });
  c.before({ dt: 0.016 });
  assert.equal(c.pose.height, 1.95);
  inland.at = () => ({ level: 3, depth: 3 });
  c.before({ dt: 0.016 });
  assert.ok(c.swimming && Math.abs(c.pose.height - 3.32) < 0.001);
  const p = { pointerId: 1, button: 0, clientX: 400, clientY: 300 };
  events.pointerdown(p);
  events.pointermove({ ...p, clientX: 460 });
  c.before({ dt: 0.016 });
  events.pointerup(p);
  const turned = c.pose.heading;
  assert.ok(turned > 300 && turned < 359);
  events.wheel({ ...p, deltaY: 1, preventDefault() {} });
  c.before({ dt: 0.016 });
  assert.equal(c.mode, 'fly');
  assert.ok(Math.abs(c.pose.heading - turned) < 0.01, 'Taking off cannot resume a walking drag');
  c.dispose();
  delete globalThis.window;
}

const flat = { height: 0, slope: 0, bank: 0, vertical: 0, grip: 1, drag: 0 };
const motor = createCar(0, 0, 0, 0);
const { car } = motor;
const impacts = [];
const gas = { throttle: 1, steer: 0 };
function drive(input, road = flat, hit = () => null) {
  motor.step(0.01, input, road, hit, (material) => impacts.push(material));
}
let t = 0;
while (t < 16 && car.speed * 3.6 < 100) {
  drive(gas);
  t += 0.01;
}
assert.ok(Math.abs(t - 13.4) < 0.3);
assert.ok(car.gear >= 4 && car.z < -100);
for (let i = 0; i < 50; i++) drive({ ...gas, steer: 1 });
assert.ok(car.yaw > 0 && car.yaw < 0.16 && car.x > 0);
for (let i = 0; i < 100; i++) drive(gas, flat, () => 'metal');
assert.equal(car.speed, 0);
assert.deepEqual(impacts, ['metal']);
for (let i = 0; i < 160; i++) drive({ throttle: -1, steer: 0 });
assert.ok(car.speed < -2 && car.gear === -1);
for (let i = 0; i < 150; i++) drive({ throttle: 0, steer: 0, brake: true });
assert.equal(Math.abs(car.speed), 0);
for (let i = 0; i < 200; i++) drive(gas);
assert.ok(car.speed > 5 && car.gear === 1);
for (let i = 0; i < 21; i++) drive(gas, { ...flat, height: i * 0.023, vertical: 2.3 });
for (let i = 0; i < 10; i++) drive(gas);
assert.ok(car.height > 0.48);
for (let i = 0; i < 150; i++) drive(gas);
assert.ok(Math.abs(car.height) < 0.01);
assert.deepEqual(impacts, ['metal', 'bump']);
console.log('✔ Automatic shifts, acceleration, steering, impact, reverse, braking, crest and landing');

// A late jump works on leaving a ledge, a slightly early one on landing.
feet.reset();
feet.advance(0.016, walk, 1, 0, true);
feet.advance(0.05, walk, 0, 0, true);
assert.ok(feet.airborne);
feet.jump();
assert.ok(advance(walk) > EYE_HEIGHT + 1);
feet.reset();
advance(0);
feet.jump();
for (let i = 0; i < 73; i++) advance(walk);
feet.jump();
for (let i = 0; i < 11; i++) advance(walk);
assert.ok(feet.airborne && advance(walk) > EYE_HEIGHT + 0.1);

{
  const ctx = { terrain: { heightAt: () => 0 }, modules: {} };
  const walk = (x, z, dx, dz, feet = 0) => moveOnFoot(ctx, x, z, dx, dz, feet, feet > 0);
  ctx.modules.props = { obstacleAt: (p) => p.touch('metal', p.x, 0, 0.04, 1.1) };
  const slide = walk(-0.7, 0, 1.6, 1.2);
  assert.ok(slide.x <= -0.33 && slide.z > 1.1, 'Slide along a fence, never tunnel through');
  assert.ok(walk(-0.7, 0, 1.6, 0, 1.14).x > 0.7, 'Jump over pickets');
  delete ctx.modules.props;
  ctx.modules.trees = { treesNear: () => [{ x: 0, z: 0, height: 7 }] };
  assert.ok(walk(-1, 0, 2, 0).x < -0.3);
  delete ctx.modules.trees;

  const model = new Model(() => 0);
  model.box([-2, 0, -0.4], [2, 0.48, 0.4], { color: [1, 1, 1] }, '');
  model.box([-2, 0, 1.5], [2, 3, 1.6], { color: [1, 1, 1] }, '');
  const root = { visible: true, children: [{ geometry: model.geometry() }] };
  ctx.modules.landmarks = { obstacleAt: landmarkContact([{ x: 0, y: 0, z: 0, rot: Math.PI / 2, root }]) };
  assert.ok(Math.abs(walk(1, 0, -1, 0).floor - 0.48) < 0.01, 'Step onto a low rotated bench');
  assert.equal(contact(ctx, 0.6, 0, 0.91, 0, true).hit, 'wall', 'A car cannot step onto it');
  assert.ok(walk(1, 0, -3, 0).x > -1.5, 'Stop at a tall wall');
}

{
  const docked = { x: 0, z: 0, dx: 0, dz: -1, height: 2, end: -1, reach: 30, shore: 1.4 };
  const decks = [docked];
  assert.ok(passage(decks, 0, -24, 0.91).blocked, 'Seaward gate stays up');
  assert.ok(!passage(decks, 0, 24, 0.91).blocked);
  const ramp = passage(decks, -2, 27);
  assert.ok(ramp.height > 1.4 && ramp.height < 2);
  assert.ok(passage(decks, -4.5, 5, 0.29).blocked);
  const seated = passage(decks, -1, 5);
  const atGate = passage(decks, 0, 24.55);
  const closed = [{ ...docked, end: 0 }];
  const ctx = { terrain: { heightAt: () => -3 }, modules: { landmarks: { decks: closed } } };
  assert.ok(carry(closed, atGate).z < 24.41);
  assert.ok(moveOnFoot(ctx, 0, 24.55, 0, -0.05, 2, false).z < 24.55, 'A closing gate allows retreat');
  assert.equal(contact(ctx, 0, 0, 0.29, -1.38).floor, -3, 'No automatic boarding for swimmers');
  decks[0] = { x: 10, z: 30, dx: 1, dz: 0, height: 2.5, end: 0 };
  assert.deepEqual(carry(decks, seated), { x: 5, z: 29, turn: Math.PI / 2, lift: 0.5 });
  assert.equal(carry(decks, ramp), null);
  for (const x of [-14, 34]) assert.ok(passage(decks, x, 30, 0.91).blocked);
}
console.log('✔ Jump timing, collision, step-up, ferry gates, tide and passenger transport');
