/** Trace the queuing lanes, bays and refuges from the April orthophoto.
 * Rasterise once in metres. The road shader applies this to its own sloping
 * surface, with the same weather, wear and depth as other road paint. */
import * as THREE from 'three/webgpu';

export const PAINT_AREA = [63, -5592, 180, 720];

export function nordbyPaint() {
  const [x0, z0, w] = PAINT_AREA;
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 4096;
  const c = canvas.getContext('2d');
  const scale = canvas.width / w;
  c.scale(scale, scale);
  c.translate(-x0, -z0);
  c.strokeStyle = c.fillStyle = '#fff';
  c.lineJoin = 'round';
  function line(points, width = 0.145, dash = []) {
    c.beginPath();
    for (const [x, z] of points) c.lineTo(x, z);
    c.setLineDash(dash);
    c.lineWidth = width;
    c.stroke();
  }
  function bays(x, z, angle, count, spacing, slant = 0) {
    c.save();
    c.translate(x, z);
    c.rotate(angle);
    const end = count * spacing;
    line([[0, 0], [end, 0]]);
    for (let i = 0; i <= count; i++) line([[i * spacing, 0], [i * spacing + slant, 4.85]]);
    c.restore();
  }
  function hatch(points, slope) {
    line([...points, points[0]]);
    c.save();
    c.clip();
    for (let i = -10; i < 53; i += 0.96) {
      const [x, z] = points[0];
      line([[x - 5, z + i - slope * 4], [x + 5, z + i + slope * 4]], 0.37);
    }
    c.restore();
  }

  // Bus loop, ferry holding lanes, zebra crossings and diagonal short stays.
  for (const s of [0, 3.17, 6.34]) {
    line([[138 + s, -5415], [144.3 + s, -5433], [148.6 + s, -5453], [152.6 + s, -5467], [158.1 + s, -5483],
      [162.3 + s, -5495], [168.5 + s, -5507], [176.1 + s, -5518], [185.8 + s, -5533], [191 + s, -5542]]);
  }
  bays(151, -5561.1, 0.24, 4, 2.6);
  bays(163.9, -5557.7, 0.76, 4, 2.6);
  bays(138.9, -5464.5, 1.65, 10, 3.09, -3.1);
  line([[133.7, -5485.1], [147.1, -5508.4], [160, -5526.7], [179.6, -5548.1], [195.7, -5562.6]], 0.14, [2.4, 4.2]);
  line([[136.3, -5472], [141.4, -5482.9], [146.6, -5490.2]], 0.23, [0.45, 0.49]);
  for (let i = 0; i < 6; i++) line([[124 + i * 0.77, -5475], [123.6 + i * 0.77, -5469.6]], 0.38);
  for (let i = 0; i < 21; i++) line([[127.9 + i * 0.42, -5471.3 - i * 0.79], [130.9 + i * 0.42, -5469.8 - i * 0.79]], 0.43);

  // Langelinie bends at the museum and becomes Postvejen.
  const quay = [[134.6, -5415], [125.2, -5390], [115.6, -5362], [109, -5332], [103.9, -5305], [98, -5278],
    [92.4, -5251], [86.4, -5220], [82.7, -5190], [81.9, -5150], [83.8, -5118], [88.1, -5080], [92.2, -5047], [94.2, -5027]];
  for (const dx of [0, 3.23, 6.46]) line(quay.map(([x, z]) => [x + dx, z]), 0.14, dx ? [3, 5] : []);
  // The crossing at Svenskeren splits around a central island.
  hatch([[94.8, -5027], [97.8, -5000], [100.7, -5002], [97.1, -5020]], -1);
  hatch([[103, -5027], [100.9, -5018], [104.6, -4999], [105.2, -5002]], 1);
  hatch([[98, -4985], [100.7, -4987], [99.2, -4970], [96.4, -4956]], -1);
  hatch([[104.5, -4984], [104.9, -4967], [101.4, -4945], [99.2, -4946]], 1);
  for (const x of [95.3, 101.6]) for (let i = 0; i < 4; i++) line([[x + i * 0.87, -4992.4], [x + i * 0.87, -4989.2]], 0.44);
  line([[98, -4960], [95.1, -4942], [91, -4923], [85.2, -4902], [77.1, -4880]], 0.15, [2, 3]);
  bays(125.7, -4962.3, 0.69, 13, 2.63);
  bays(154.2, -4938.8, 0.67, 13, 2.63);
  bays(121.5, -4940.8, 0.23, 17, 2.63);
  bays(166.2, -4924.4, Math.PI + 0.23, 17, 2.63);

  const data = c.getImageData(0, 0, canvas.width, canvas.height).data;
  const coverage = new Uint8Array(canvas.width * canvas.height);
  for (let i = 0; i < coverage.length; i++) coverage[i] = data[4 * i + 3];
  const map = new THREE.DataTexture(coverage, canvas.width, canvas.height, THREE.RedFormat);
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}
