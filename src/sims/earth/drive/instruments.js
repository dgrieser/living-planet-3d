import * as THREE from 'three/webgpu';

// Recessed central TFT and adjacent navigation screen. Rasterise nearby
// roads infrequently, then pan and rotate the cached map under the arrow.
export function instruments({ terrain }, car) {
  const panel = document.createElement('canvas');
  panel.width = 1024;
  panel.height = 192;
  const g = panel.getContext('2d');
  const map = document.createElement('canvas');
  map.width = map.height = 80;
  const m = map.getContext('2d');
  const texture = new THREE.CanvasTexture(panel);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  let x = Infinity;
  let z = Infinity;
  let age = 1;
  let row = 0;
  let sampled = false;
  function refresh() {
    if (row === 0) {
      x = car.x;
      z = car.z;
      sampled = false;
    }
    for (let j = 0; j < 5; j++, row++) {
      for (let i = 0; i < 80; i++) {
        const c = terrain.coverAt(x + (i - 40) * 3, z + (row - 40) * 3);
        if (c >= 0) sampled = true;
        m.fillStyle = c >= 50 && c <= 52 ? '#579abe' : c > 0 && c < 10 ? '#fff1c6' : c >= 10 && c < 30 ? '#ad967f' : '#759363';
        m.fillRect(i, row, 1, 1);
      }
    }
    row %= 80;
  }
  function print(text, size, x, y, color = '#effaff') {
    g.fillStyle = color;
    g.font = 'bold ' + size + 'px sans-serif';
    g.textAlign = 'center';
    g.fillText(text, x, y);
  }
  function update(dt) {
    if (row || !sampled || Math.hypot(car.x - x, car.z - z) > 36) refresh();
    age += dt;
    if (age < 0.065) return;
    age = 0;
    g.fillStyle = '#060b11';
    g.fillRect(0, 0, 1024, 192);
    print(car.gear < 0 ? 'R' : 'D' + car.gear, 54, 72, 115, '#a3d8ff');
    print(Math.round(Math.abs(car.speed) * 3.6), 137, 256, 137);
    print('km/h', 22, 256, 171);
    g.save();
    g.translate(496, 130);
    for (let i = 0; i <= 50; i++) {
      g.save();
      g.rotate((i / 50 - 0.5) * 3.36);
      g.fillStyle = i > 42 ? '#ff503c' : i * 100 < car.rpm ? '#82dbff' : '#334566';
      g.fillRect(-2, -116, 5, i % 10 ? 13 : 25);
      if (i % 10 === 0) print(i / 10, 22, 0, -66);
      g.restore();
    }
    g.rotate((car.rpm / 5000 - 0.5) * 3.36);
    g.fillStyle = '#ff5c3c';
    g.fillRect(-3, -102, 6, 105);
    g.restore();
    print('×1000', 18, 496, 163);
    print('EDC', 27, 676, 77);
    print('1.5 dCi', 22, 676, 122, '#8eacc3');
    g.save();
    g.beginPath();
    g.rect(764, 8, 245, 176);
    g.clip();
    g.translate(886, 108);
    g.rotate(-car.yaw);
    g.scale(6, 6);
    g.drawImage(map, -40 - (car.x - x) / 3, -40 - (car.z - z) / 3);
    g.restore();
    g.fillStyle = '#0366ff';
    g.strokeStyle = '#fff';
    g.lineWidth = 3;
    g.fill(new Path2D('M886 85L904 126L886 118L868 126Z'));
    g.stroke(new Path2D('M886 85L904 126L886 118L868 126Z'));
    texture.needsUpdate = true;
  }
  return { texture, update };
}
