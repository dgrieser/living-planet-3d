import assert from 'node:assert/strict';
import { Quaternion, Vector3 } from 'three/webgpu';
import { createControls } from '../src/sims/earth/core/controls.js';
import { createFrame } from '../src/sims/earth/core/frame.js';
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
assert.ok(!feet.airborne && peak > 2.4 && peak < 2.43);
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
  const target = { addEventListener() {}, removeEventListener() {} };
  globalThis.window = target;
  const inland = { at: () => null };
  const ctx = {
    areaId: 'luebbecke', frame: createFrame(52, 8),
    view: { position: new Vector3(), quaternion: new Quaternion() },
    renderer: { domElement: { ...target, clientWidth: 800, clientHeight: 600 } },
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
