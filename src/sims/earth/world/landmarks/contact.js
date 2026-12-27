import { Vector3 } from 'three/webgpu';

// Only index a landmark when someone approaches it. Retain triangle
// offsets into its existing geometry, never a second set of vertices.
const CELL = 3;
function indexFaces({ attributes, index }) {
  const pos = attributes.position;
  const cells = new Map();
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i), b = index.getX(i + 1), c = index.getX(i + 2);
    const x0 = Math.floor(Math.min(pos.getX(a), pos.getX(b), pos.getX(c)) / CELL);
    const x1 = Math.floor(Math.max(pos.getX(a), pos.getX(b), pos.getX(c)) / CELL);
    const z0 = Math.floor(Math.min(pos.getZ(a), pos.getZ(b), pos.getZ(c)) / CELL);
    const z1 = Math.floor(Math.max(pos.getZ(a), pos.getZ(b), pos.getZ(c)) / CELL);
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const key = z * 65536 + x;
      let faces = cells.get(key);
      if (!faces) cells.set(key, faces = []);
      faces.push(i);
    }
  }
  return cells;
}

export function landmarkContact(places) {
  const a = new Vector3(), b = new Vector3(), c = new Vector3();
  return function obstacleAt(probe) {
    const { x, z, radius } = probe;
    for (const p of places) {
      if (!p.root?.visible) continue;
      const geometry = p.root.children[0].geometry;
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      const { min, max } = geometry.boundingBox;
      const co = Math.cos(p.rot ?? 0), si = Math.sin(p.rot ?? 0);
      const u = (x - p.x) * co + (z - p.z) * si;
      const v = (z - p.z) * co - (x - p.x) * si;
      if (u < min.x - radius || u > max.x + radius || v < min.z - radius || v > max.z + radius) continue;
      const y = p.y + (x * x + z * z) / 12742000;
      p.cells ??= indexFaces(geometry);
      const edge = (from, to, top) => {
        const du = to.x - from.x, dv = to.z - from.z;
        const t = Math.max(0, Math.min(1, ((u - from.x) * du + (v - from.z) * dv) / (du * du + dv * dv || 1)));
        const dx = u - from.x - t * du, dz = v - from.z - t * dv;
        if (dx * dx + dz * dz < radius * radius) probe.touch('wall', dx * co - dz * si, dz * co + dx * si, 0, top);
      };
      for (let iz = Math.floor((v - radius) / CELL); iz <= (v + radius) / CELL; iz++) {
        for (let ix = Math.floor((u - radius) / CELL); ix <= (u + radius) / CELL; ix++) {
          const faces = p.cells.get(iz * 65536 + ix);
          if (!faces) continue;
          const { index, attributes: { position } } = geometry;
          for (const i of faces) {
            a.fromBufferAttribute(position, index.getX(i));
            b.fromBufferAttribute(position, index.getX(i + 1));
            c.fromBufferAttribute(position, index.getX(i + 2));
            const top = y + Math.max(a.y, b.y, c.y);
            if (top < probe.base + 0.02 || y + Math.min(a.y, b.y, c.y) > probe.head) continue;
            const bx = b.x - a.x, bz = b.z - a.z, cx = c.x - a.x, cz = c.z - a.z;
            const det = bx * cz - cx * bz;
            const slope = Math.hypot((b.y - a.y) * cz - (c.y - a.y) * bz, (c.y - a.y) * bx - (b.y - a.y) * cx);
            if (Math.abs(det) > slope * 0.7) {
              // Tops of steps, benches, sloping walks and piers.
              const s = ((u - a.x) * cz - (v - a.z) * cx) / det;
              const t = ((v - a.z) * bx - (u - a.x) * bz) / det;
              if (s >= 0 && t >= 0 && s + t <= 1) {
                const h = y + a.y + s * (b.y - a.y) + t * (c.y - a.y);
                if (h <= probe.step) probe.floor = Math.max(probe.floor, h);
              }
            } else {
              edge(a, b, top);
              edge(b, c, top);
              edge(c, a, top);
            }
          }
        }
      }
    }
  };
}
