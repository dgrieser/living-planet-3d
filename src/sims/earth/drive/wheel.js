import * as THREE from 'three/webgpu';

// Unwrap the rim once: two perforated hand grips, four joints and a
// herringbone seam on the inside. Mips keep the holes stable at a distance.
function rim() {
  const c = document.createElement('canvas');
  c.width = 2048;
  c.height = 256;
  const g = c.getContext('2d');
  const hide = g.createLinearGradient(0, 0, 0, 256);
  for (const [t, c] of [[0, '#221f1c'], [0.19, '#3d3836'], [0.46, '#211e1d'], [0.7, '#171515'], [1, '#221f1c']]) hide.addColorStop(t, c);
  g.fillStyle = hide;
  g.fillRect(0, 0, c.width, c.height);
  for (const x of [0, 1024, 2048]) {
    g.fillStyle = '#201e1e';
    g.fillRect(x - 240, 0, 480, 256);
    for (let i = -29; i <= 29; i++) {
      for (let j = 0; j < 32; j++) {
        const u = x + i * 8 + (j % 2) * 4;
        const v = 4 + j * 8;
        g.fillStyle = '#887462';
        g.fillRect(u - 1, v, 2.4, 2.4);
        g.fillStyle = '#040303';
        g.fillRect(u - 1.5, v - 1.5, 3, 3);
      }
    }
    for (const offset of [-240, 240]) {
      g.fillStyle = '#090808';
      g.fillRect(x + offset - 3, 0, 6, 256);
      g.fillStyle = '#635750';
      g.fillRect(x + offset + 3, 0, 1, 256);
    }
  }
  g.fillStyle = '#0a0909';
  g.fillRect(0, 130, 2048, 8);
  g.lineWidth = 2;
  g.strokeStyle = '#dfccad';
  g.beginPath();
  for (let i = 0; i < 2048; i += 8) {
    g.moveTo(i, 129);
    g.lineTo(i + 6, 136);
    g.lineTo(i + 4, 140);
  }
  g.stroke();
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 4;
  return new THREE.MeshPhongMaterial({ map, bumpMap: map, bumpScale: 0.48, shininess: 82, specular: 0x574e46 });
}

function diamond({ surface, chrome, black, plate }) {
  // Folded facets around a recessed open centre.
  const contour = [[-0.18, 1], [0.26, 1], [1, 0], [0.18, -1], [-0.26, -1], [-1, 0], [-0.18, 1]];
  plate(black, contour.slice(0, 6).map(([x, y]) => [19 * x, 22 * y]), 1, 0, 2);
  const rings = [[18, 21, 0], [17, 20, 2], [12, 19, 5], [6.8, 12, 1], [6.8, 12, 0]];
  for (let j = 0; j < rings.length - 1; j++) {
    for (let i = 0; i < contour.length - 1; i++) {
      surface(chrome, 1, 1, (u, v) => {
        const [x, y] = contour[i + u];
        const [w, h, z] = rings[j + 1 - v];
        return [x * w, y * h, z];
      });
    }
  }
}

export function steeringWheel(p) {
  const { add, plate, box, at, black, rubber, leather, piano, silver, chrome, label } = p;
  const grip = rim();
  const torus = new THREE.TorusGeometry(171, 20.5, 28, 112);
  const pos = torus.attributes.position;
  // Thicken the inner contour by the thumb rests.
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const inner = Math.max(0, 171 - Math.hypot(x, y));
    pos.setX(i, x - Math.sign(x) * inner * 0.57 * Math.exp(-(((y - 38) / 22) ** 2)));
  }
  torus.computeVertexNormals();
  add(torus, grip);
  for (const side of [-1, 1]) {
    const points = (list) => list.map(([x, y]) => [x * side, y]);
    plate(leather, points([[76, 33], [141, 14], [166, 53], [166, -41], [143, -25], [78, -23]]), 11, 12, 20, 6);
    const keys = points([[94, 24], [138, 4], [138, -21], [94, -21]]);
    plate(piano, keys, 8, 14, 6, 3);
    plate(silver, keys, 8, 15, 4, 1.6);
    plate(black, keys, 8, 16, 2, 0.25);
    plate(rubber, points([[107, 15], [130, 2], [130, -16], [107, -16]]), 4, 17, 2);
    label(side < 0 ? '+' : 'R', side * 116, side < 0 ? 6 : 3, 17.5, 20, 10);
    if (side < 0) label('◴', -116, -2, 17.5, 17, 9);
    label(side < 0 ? '−' : 'O', side * 116, -10, 17.5, 20, 10);
  }
  plate(leather, [[-58, -58], [58, -58], [25, -173], [-25, -173]], 12, 10, 22, 8);
  plate(chrome, [[-38, -79], [38, -79], [22, -157], [-22, -157]], 16, 16, 7, 4);
  plate(piano, [[-30, -85], [30, -85], [19, -143], [0, -149], [-19, -143]], 14, 18, 4, 2);
  plate(chrome, [[-21, -93], [21, -93], [13, -138], [-13, -138]], 13, 19, 3, 2);
  plate(black, [[-17, -95], [17, -95], [10, -134], [-10, -134]], 12, 20, 2);
  box(silver, 0, -149, 19, 23, 1, 1);
  // Tapered pad with a parting line across its lower third.
  plate(rubber, [[-91, 47], [91, 47], [62, -82], [43, -90], [-43, -90], [-62, -82]], 22, 27, 38, 9);
  // Crown the horn pad. Flat extrusions gave the leather a single
  // highlight across its full width, even as the driver looked around.
  const pad = plate(leather, [[-90, 43], [-57, 55], [57, 55], [90, 43], [80, -26], [0, -30], [-80, -26]], 26, 35, 18, 9);
  const surface = pad.geometry.attributes;
  for (let i = 0; i < surface.position.count; i++) {
    const x = surface.position.getX(i), y = surface.position.getY(i);
    const { normal } = surface;
    const nx = normal.getX(i) + normal.getZ(i) * x * 0.0025;
    const ny = normal.getY(i) + normal.getZ(i) * (y - 9) * 0.003;
    const nz = normal.getZ(i);
    const length = Math.hypot(nx, ny, nz);
    normal.setXYZ(i, nx / length, ny / length, nz / length);
  }
  label('SRS', 0, -71, 27.5, 13, 6, '#807b71');
  label('AIRBAG', 0, -76, 27.5, 18, 6, '#807b71');
  for (const x of [-70, 70]) label('◁)', x, 27, 35.4, 12, 6, '#6d665e');
  diamond(at(0, 8, 35.4));
  return grip.map;
}

export function steeringColumn({ at, box, rubber, black, leather }) {
  box(rubber, 0, -509, -543, 143, 118, 205, 42, -0.5);
  for (const side of [-1, 1]) {
    const stalk = at(0, -497, -540, -0.45, 0, side * 0.15);
    stalk.box(black, 96 * side, 0, 0, 182, 20, 20, 10);
    for (const x of [118, 144, 170]) {
      stalk.at(x * side, 0, 0, 0, Math.PI / 2).disc(x === 144 ? rubber : leather, 0, 0, 0, 16, 25);
    }
    stalk.label(side < 0 ? '☼  AUTO' : '▱  AUTO', 144 * side, 0, 16.3, 44, 9);
  }
}
