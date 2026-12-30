import assert from 'node:assert/strict';
import { FloatType, GreaterEqualCompare, UnsignedIntType, WebGPUCoordinateSystem, WGSLNodeBuilder } from 'three/webgpu';
import { createFrameGate, graphicsBudget, sceneScale } from '../src/lib/graphics.js';
import { createGovernor } from '../src/lib/pipeline.js';
import { disposeResources } from '../src/sims/earth/core/engine.js';
import { QUALITY, QUALITY_IDS, autoQuality, createResolutionControl, detailTier, tierOf } from '../src/sims/earth/core/quality.js';
import { coverClass, packCover } from '../src/sims/earth/data/cover.js';
import { createLayerPool } from '../src/sims/earth/core/layers.js';
import { createSunLight } from '../src/sims/earth/sky/shadows.js';

for (const [coarse, memory, cores, astronomy, earth] of [
  [true, 2, 8, 'eco', 'eco'], [true, 4, 4, 'eco', 'eco'], [false, 8, 2, 'eco', 'eco'],
  [true, 4, 8, 'medium', 'low'], [true, 8, 8, 'medium', 'medium'], [false, 8, 8, 'high', 'high'],
]) {
  const hints = { coarse, memory, cores };
  assert.equal(graphicsBudget('auto', hints), graphicsBudget(astronomy));
  assert.equal(autoQuality(hints), earth);
  assert.equal(graphicsBudget('high', hints).samples, 4);
}
assert.equal(autoQuality({ coarse: true, cores: 6 }), 'low');
for (const id of QUALITY_IDS.slice(1)) {
  const tier = tierOf(id);
  assert.equal(tier.id, id);
  assert.ok(['low', 'medium', 'high', 'ultra'].includes(detailTier(tier)));
  assert.ok(Number.isInteger(Math.log2(tier.photoSize ?? 512)));
}
assert.ok(QUALITY.eco.plantSize < QUALITY.high.plantSize);
for (const tier of Object.values(QUALITY)) {
  assert.ok(tier.geoLayers <= 128 && tier.orthoLayers <= 128);
  assert.equal(tier.photoSize, tier.id === 'eco' ? 128 : 256);
}
for (const id of ['eco', 'medium', 'high']) {
  const budget = graphicsBudget(id);
  assert.equal(sceneScale(budget, 480, 320), 1);
  const scale = sceneScale(budget, 2048, 1536);
  assert.ok(scale <= 1 && scale ** 2 * 2048 * 1536 <= budget.pixels + 1);
}
console.log('✔ Device budgets, manual overrides and pixel ceilings');

// Exercise the real shadow target and Three's sampler decision without a GPU.
for (const [webgpu, filterable, type] of [[true, false, UnsignedIntType], [true, true, FloatType], [false, false, FloatType]]) {
  const renderer = {
    backend: { isWebGPUBackend: webgpu, utils: { getTextureSampleData: () => ({ primarySamples: 1 }) } },
    coordinateSystem: WebGPUCoordinateSystem, reversedDepthBuffer: true,
    hasFeature: (name) => name === 'float32-filterable' && filterable, hasCompatibility: () => true,
  };
  const { light, shadow } = createSunLight({ quality: QUALITY.low, renderer });
  const builder = new WGSLNodeBuilder(null, renderer);
  const { shadowMap, depthTexture } = shadow.setupRenderTarget(light.shadow, builder);
  assert.equal(depthTexture.type, type);
  assert.equal(depthTexture.image.depth, QUALITY.low.cascades);
  assert.equal(depthTexture.compareFunction, GreaterEqualCompare);
  if (webgpu && !filterable) assert.equal(builder.isUnfilterable(depthTexture), false, 'Comparison sampler must be declared');
  shadowMap.dispose();
  light.dispose();
}
console.log('✔ Shadow comparisons retain their sampler without float32 filtering');

const cleanup = [];
const warn = console.warn;
try {
  console.warn = () => {};
  disposeResources([
    { dispose() { throw new TypeError('incomplete attribute'); } },
    { dispose() { cleanup.push('released'); } },
  ], (source, error) => cleanup.push(source, error.message));
} finally {
  console.warn = warn;
}
assert.deepEqual(cleanup, ['Dispose', 'incomplete attribute', 'released']);
console.log('✔ An incomplete GPU resource cannot block cleanup of the remaining session');

const adapt = createResolutionControl();
const run = (n, ms) => {
  let scale;
  for (let i = 0; i < n; i++) scale = adapt(ms, true);
  return scale;
};
assert.equal(run(59, 50), 1);
assert.equal(run(1, 2000), 1); // background tab
assert.equal(run(60, 50), 0.86);
assert.equal(run(120, 50), 0.72);
assert.equal(run(599, 20), 0.72);
assert.equal(run(1, 20), 0.86);
assert.equal(adapt(100, false), 1);
const capped = createResolutionControl(true);
for (let i = 0; i < 60; i++) capped(50, true);
assert.equal(capped(34, true), 0.86);
for (let i = 0; i < 360; i++) capped(34, true);
assert.equal(capped(34, true), 1);
console.log('✔ Sustained pressure lowers resolution, recovery waits for headroom');

const pipeline = { scale: 1 };
const governor = createGovernor({
  getContext: () => ({ getExtension: () => null }),
  getDrawingBufferSize: (size) => size.set(1800, 1200),
  getPixelRatio: () => 2,
}, pipeline);
for (let i = 0; i < 135; i++) {
  governor.setCeiling(1);
  governor.frame(() => {}, 30);
}
assert.equal(governor.step, 1);
governor.setCeiling(0.8);
assert.equal(governor.step, 1);
assert.equal(pipeline.scale, 0.8 * 0.87);
governor.setCeiling(1, true);
assert.equal(governor.step, 0);
assert.equal(pipeline.scale, 1);
console.log('✔ Viewport resizes keep the adaptive step and manual preset changes reset it');

for (const hz of [60, 90, 120, 144]) {
  for (const id of ['auto', 'medium', 'eco', 'high']) {
    const gate = createFrameGate();
    const budget = graphicsBudget(id, { coarse: true, memory: 4, cores: 8 });
    governor.setCeiling(sceneScale(budget, 1800, 1200), true);
    for (let frame = 1; frame <= 900; frame++) {
      const sample = gate(frame * 1000 / hz, budget, false);
      if (sample >= 0) governor.frame(() => {}, sample);
    }
    assert.equal(governor.step, 0, `${id} at ${hz} Hz`);
  }
}
const gate = createFrameGate();
const medium = graphicsBudget('medium');
assert.equal(gate(10, medium, false), -1);
assert.equal(gate(42, medium, false), 32);
assert.equal(gate(52, medium, true), 10);
assert.equal(gate(500, medium, false), 0);
governor.dispose();
console.log('✔ Frame caps preserve sharpness on 60–144 Hz screens and report real stalls');

const rgba = new Uint8Array(64 * 256 * 4);
for (let i = 0; i < rgba.length / 4; i++) rgba.set([i >> 8, i & 255, 255 - (i & 255), 255], i * 4);
const packed = packCover(rgba);
assert.equal(packed.length, rgba.length / 2);
for (let i = 0; i < packed.length / 2; i++) {
  const cls = i >> 8;
  const code = packed[i * 2];
  const field = cls === 11 || cls === 12 || (cls >= 20 && cls <= 27);
  assert.equal(coverClass(code), cls);
  assert.equal(code >= 96, field);
  assert.equal(field ? code % 16 : packed[i * 2 + 1], i % 16);
  if (field) assert.equal(packed[i * 2 + 1], 255 - (i & 255));
}
console.log('✔ Two-byte land cover preserves classes, seasonal variants and field angles');

let allocations = 0;
const renderer = {
  initTexture(t) {
    allocations++;
    assert.equal(t.mipmapsAutoUpdate, false);
    assert.equal(t.image.data.length, 32);
  },
  backend: { isWebGPUBackend: true, get: () => ({}), device: { queue: { writeTexture() {} } } },
};
const pool = createLayerPool(renderer, { name: 'test', size: 4, layers: 2, format: 'rg', deferred: true, mips: 3 });
assert.equal(allocations, 0);
for (let i = 0; i < 2; i++) pool.put([new Uint8Array(32)], i, () => {});
assert.equal(allocations, 1);
assert.equal(pool.texture.image.data, null);
pool.dispose();
console.log('✔ Deferred texture pools allocate once and release staging memory');
