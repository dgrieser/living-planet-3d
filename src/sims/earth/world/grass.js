/**
 * What grows on the ground around the camera: grass blades at its feet, plant cards from the lawn daisy to the maize field out
 * to `quality.grassDistance`, and the tall crops beyond. Cells of the land around the camera are drawn as instances; the
 * vertex shader finds each plant's place, kind, height and colour from the land cover and the season (cover/table.js).
 */
import * as THREE from 'three/webgpu';
import { dayOfYear } from '../model/phenology.js';
import { createCoverTable, isField, rowOf, VARIANTS } from './cover/table.js';
import { bladeGeometry, cardGeometry, createCoverMaterials } from './cover/materials.js';

/** Height at which a card's plants end, as a share of the picture (measured). */
const TOPS = {
  lawn_0: 0.6, lawn_1: 0.66, meadow: 0.75, meadow_seeds: 0.9, withered: 0.6, marram_0: 0.86, marram_1: 0.82, marram_flower: 0.91, marram_winter: 0.82, reed_0: 0.93, reed_1: 0.92, reed_winter_0: 0.91,
  reed_winter_1: 0.92, heather_flower: 0.82, heather: 0.82, crowberry: 0.58, cotton_grass: 0.8, bracken: 0.95, bracken_dead: 0.97, male_fern: 0.63, bramble: 0.68, dandelion: 0.78, dandelion_clock: 0.82,
  daisy: 0.73, clover_white: 0.75, clover_red: 0.8, buttercup: 0.93, wood_anemone: 0.76, cow_parsley: 0.93, sea_lavender: 0.79, thrift: 0.7, sea_aster: 0.85, glasswort: 0.73, sea_purslane: 0.78, poppy: 0.93,
  cornflower: 0.92, nettle: 0.93, maize_0: 0.95, maize_1: 0.91, wheat_green: 0.9, wheat_ripe: 0.88, barley_green: 0.94, rapeseed: 0.91, wheat_young_0: 0.68, wheat_young_1: 0.6, beet_0: 0.6, beet_1: 0.58, stubble: 0.28,
};

const smallest = 0.45; // m: lower plants are not drawn in the outermost ring

export async function create(ctx) {
  const { terrain, sources } = ctx;
  const set = ctx.materials.get('plants');
  if (!set || !sources.cover) return null;

  // --- tables -------------------------------------------------------------------------------------------------------------
  const cards = new Map();
  const cardRows = [];
  set.info.forEach((material, layer) => {
    for (const c of material.cells) {
      cards.set(c.id, { index: cardRows.length, top: c.size[1] * (TOPS[c.id] ?? 0.9) });
      cardRows.push([...c.rect, c.size[0], c.size[1], c.pivot[0], layer, ...(c.albedo ?? material.albedo), c.id === 'bracken_dead' ? 1 : 0]);
    }
  });
  const floats = (data, width, height, name) => {
    const t = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
    t.name = name;
    t.needsUpdate = true;
    return t;
  };
  const cardTexture = floats(new Float32Array(cardRows.flat()), 3, cardRows.length, 'plant cards');
  const table = createCoverTable(cards);
  const tableTexture = floats(table.data, table.width, table.rows, 'ground cover');
  /** height of the plants by class, the tallest variant */
  const tall = new Float32Array(64);

  const materials = createCoverMaterials(ctx, { table: tableTexture, cards: cardTexture, set, tint: ctx.modules.ground.tint });

  // --- rings around the camera ---------------------------------------------------------------------------------------------
  const group = new THREE.Group();
  group.name = 'ground cover';
  ctx.scene.add(group);
  const RINGS = [
    { name: 'blades', cell: 2, per: 340, rows: 4, most: 260, range: [4, 9] },
    { name: 'near', cell: 4, per: 25, rows: 2, most: 320, range: [-1, 0, 17, 24], least: 0, wide: 1, salt: 21 },
    { name: 'middle', cell: 8, per: 7, rows: 1, most: 640, range: [15, 24, 58, 80], least: 0.1, wide: 1.38, salt: 43 },
    { name: 'far', cell: 16, per: 1.7, rows: 1, most: 900, range: [58, 80, 190, 230], least: smallest, wide: 1.95, salt: 67 },
  ];
  const rings = RINGS.map((ring) => {
    const count = Math.round(ring.per * ring.cell * ring.cell);
    const blades = ring.name === 'blades';
    const geometry = blades ? bladeGeometry(count, ring.rows) : cardGeometry(count, ring.rows, ring.name !== 'far');
    const cells = new THREE.InstancedBufferAttribute(new Float32Array(ring.most * 4), 4);
    cells.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('iCell', cells);
    geometry.instanceCount = 0;
    const { material, range } = blades ? materials.bladeMaterial(ring) : materials.cardMaterial(ring);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `cover ${ring.name}`;
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    mesh.renderOrder = 2;
    mesh.visible = false;
    group.add(mesh);
    return { ...ring, count, mesh, geometry, cells, uniform: range, reach: 0, perPart: geometry.index.count / count };
  });

  const { quality } = ctx;
  function setRanges() {
    const reach = quality.grassDistance / 80;
    const near = Math.min(1.25, Math.max(0.55, reach));
    rings[0].uniform.value.set(3.6 * near, 8.5 * near);
    rings[1].uniform.value.set(-1, 0, 16 * near, 24 * near);
    rings[2].uniform.value.set(15 * near, 24 * near, 56 * reach, 80 * reach);
    rings[3].uniform.value.set(56 * reach, 80 * reach, 180 * reach, 230 * reach);
    for (const r of rings) {
      const u = r.uniform.value;
      r.reach = u.w ?? u.y;
      r.from = r === rings[0] || r === rings[1] ? 0 : u.x;
      const part = Math.max(0.2, Math.min(1, quality.grass * (r === rings[0] ? 0.9 : 1)));
      r.geometry.setDrawRange(0, Math.floor(r.count * part) * r.perPart);
    }
  }
  setRanges();

  // --- which cells have plants -----------------------------------------------------------------------------------------------
  /** cell key → height of the tallest plants (m), 0 none; −1 not known yet */
  const known = rings.map(() => new Map());
  let tableVersion = 0;
  let selectedRevision = -1;
  function growth(ring, k, ix, iz) {
    const memory = known[k];
    const key = ix * 65536 + iz;
    let value = memory.get(key);
    if (value !== undefined && value >= 0) return value;
    // Keep vegetation clear of the play equipment and the paved
    // terrace at Kirkevejen 75 where the cover map includes dunes.
    if (ctx.areaId === 'fanoe') {
      const x = (ix + 0.5) * ring.cell, z = (iz + 0.5) * ring.cell;
      if ((x > 1273 && x < 1307 && z > 2095 && z < 2130) ||
          (x > 1193 && x < 1203 && z > 2140 && z < 2147) ||
          (x > 1230 && x < 1256 && z > 2092 && z < 2122) ||
          (x > 1238 && x < 1273 && z > 2138 && z < 2166) ||
          (x > 1296 && x < 1336 && z > 2019 && z < 2065) ||
          (x > -939 && x < -900 && z > -4380 && z < -4345) ||
          (x > -825 && x < -771 && z > -3404 && z < -3364) ||
          (x > -2590 && x < -2550 && z > -3831 && z < -3786) ||
          (x > 92 && x < 124 && z > -5023 && z < -4962) ||
          (Math.abs(x - 131.1) < 3.2 + ring.cell / 2 && Math.abs(z + 4955.7) < 2.8 + ring.cell / 2) ||
          (x > -1722 && x < -1696 && z > -2320 && z < -2298)) {
        memory.set(key, 0);
        return 0;
      }
    }
    value = 0;
    const n = ring.cell > 4 ? 4 : 3;
    for (let a = 0; a < n; a++) {
      for (let b = 0; b < n; b++) {
        const cls = terrain.coverAt((ix + (a + 0.5) / n) * ring.cell, (iz + (b + 0.5) / n) * ring.cell);
        if (cls < 0) { memory.set(key, -1); return 0; }
        value = Math.max(value, tall[cls] ?? 0);
      }
    }
    if (memory.size > 6000) memory.clear();
    memory.set(key, value);
    return value;
  }

  const matrix = new THREE.Matrix4();
  const frustum = new THREE.Frustum();
  const sphere = new THREE.Sphere();

  function select({ eye, anchor, camera, ground, height }) {
    matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(matrix, camera.coordinateSystem, camera.reversedDepth);
    frustum.planes[5].constant = Infinity;
    const above = height - ground;
    rings.forEach((ring, k) => {
      let n = 0;
      if (above < ring.reach) {
        const out = ring.cells.array;
        const flat = Math.sqrt(ring.reach ** 2 - Math.max(0, above) ** 2);
        const c = ring.cell;
        const [x0, x1, z0, z1] = [eye.x - flat, eye.x + flat, eye.z - flat, eye.z + flat].map((v) => Math.floor(v / c));
        const inner = Math.max(0, ring.from - c * 0.75);
        for (let iz = z0; iz <= z1 && n < ring.most; iz++) {
          for (let ix = x0; ix <= x1 && n < ring.most; ix++) {
            const x = (ix + 0.5) * c;
            const z = (iz + 0.5) * c;
            const d = Math.hypot(x - eye.x, z - eye.z);
            if (d > flat + c * 0.71 || Math.hypot(d + c * 0.71, above) < inner) continue;
            // coarse height is enough to see whether the cell is in view
            sphere.center.set(x - anchor.x, camera.position.y - above, z - anchor.z);
            sphere.radius = c * 0.75 + 1.5 + d * 0.12;
            if (!frustum.intersectsSphere(sphere)) continue;
            const top = growth(ring, k, ix, iz);
            if (top <= 0 || top < (ring.least ?? 0)) continue;
            out[n * 4] = ix * c - anchor.x;
            out[n * 4 + 1] = iz * c - anchor.z;
            out[n * 4 + 2] = c;
            out[n * 4 + 3] = ((ix & 2047) * 2048 + (iz & 2047)) % 1048576;
            n++;
          }
        }
        if (n) {
          ring.cells.clearUpdateRanges();
          ring.cells.addUpdateRange(0, n * 4);
          ring.cells.needsUpdate = true;
        }
      }
      ring.geometry.instanceCount = n;
      ring.mesh.visible = n > 0;
      ring.drawn = n;
    });
  }

  return {
    stats: { get cells() { return rings.map((r) => r.drawn ?? 0); }, get version() { return tableVersion; } },
    update(tick) {
      const status = ctx.modules.weather?.status;
      if (table.update(dayOfYear(tick.date), status?.shift)) {
        tableTexture.needsUpdate = true;
        tableVersion++;
        selectedRevision = -1;
        for (let cls = 0; cls < 64; cls++) {
          tall[cls] = 0;
          for (let v = 0; v < (isField(cls) ? VARIANTS : 1); v++) tall[cls] = Math.max(tall[cls], table.tall[rowOf(cls, v)]);
        }
        for (const m of known) m.clear();
      }
      if (!ctx.state.hero || tick.agl > 260) {
        group.visible = false;
        return;
      }
      group.visible = true;
      materials.pixel.value = (2 * Math.tan((tick.camera.fov * Math.PI) / 360)) / Math.max(1, ctx.renderer.domElement.height);
      // Wind is applied by the shader. Reuse the instance buffer while the same cells are in view.
      if (tick.moved || selectedRevision !== terrain.revision) {
        select(tick);
        selectedRevision = terrain.revision;
      }
    },
    dispose() {
      group.removeFromParent();
      for (const r of rings) { r.geometry.dispose(); r.mesh.material.dispose(); }
      cardTexture.dispose();
      tableTexture.dispose();
    },
  };
}
