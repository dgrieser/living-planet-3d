import * as THREE from 'three/webgpu';

// Recessed central TFT and adjacent navigation screen. Rasterise nearby
// roads infrequently, then pan and rotate the cached map under the arrow.
export function instruments({ terrain, env, modules, i18n }, car) {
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
  let tripSeconds = 0;
  // Keep the full trip including stops. Refresh this figure at five-second
  // intervals independently of the instantaneous speed and rev counter.
  let nextAverage = 5;
  let kmh;
  let previous;
  const two = (n) => String(Math.floor(n)).padStart(2, '0');
  function update(dt) {
    if (car.travel > 0) tripSeconds += dt;
    if (tripSeconds >= nextAverage) {
      kmh = 3.6 * car.travel / tripSeconds;
      nextAverage += 5;
    }
    const moving = Math.abs(car.speed) > 0.1;
    if (row || !sampled || Math.hypot(car.x - x, car.z - z) > 36) refresh();
    age += dt;
    if (age < 0.065) return;
    age = 0;
    const minute = Math.floor(env.localMinutes.value);
    const temp = Math.round(modules.weather?.values.temperature);
    const average = kmh == null ? '–' : i18n.formatNumber(kmh, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    const title = i18n.t('sims.earth.tools.averageSpeed');
    const key = [minute, temp, Math.round(car.rpm / 10), average, title].join('/');
    if (!moving && previous === key) return;
    previous = moving ? null : key;

    // Long cyan TFT to the left, speed at left and the rev counter at centre.
    g.fillStyle = '#081523';
    g.fillRect(0, 0, 1024, 192);
    const glow = g.createLinearGradient(0, 0, 0, 128);
    glow.addColorStop(0, '#0f3243');
    glow.addColorStop(0.1, '#176e85');
    glow.addColorStop(0.7, '#0b3045');
    glow.addColorStop(1, '#092837');
    g.fillStyle = glow;
    g.fillRect(0, 0, 690, 128);
    g.fillStyle = '#6dedff';
    g.fillRect(8, 8, 674, 2);
    // Coolant scale on the left, fuel ribbon across the trip computer.
    g.fillStyle = '#6dedff';
    g.fillRect(434, 18, 223, 2);
    g.fillRect(434, 27, 223, 2);
    for (let i = 0; i <= 8; i++) g.fillRect(434 + i * 27.5, 18, 2, i % 4 ? 4 : 11);
    g.fillStyle = '#54e2ff';
    g.fillRect(15, 17, 3, 100);
    for (let i = 0; i <= 8; i++) g.fillRect(22, 18 + i * 12, i % 4 ? 6 : 12, 3);
    print(Math.round(Math.abs(car.speed) * 3.6), 78, 111, 85);
    print('km/h', 20, 111, 112, '#a7faff');
    g.fillStyle = '#061827';
    g.beginPath();
    g.arc(315, 124, 114, Math.PI, 2 * Math.PI);
    g.fill();
    g.lineWidth = 13;
    g.strokeStyle = '#2193ad';
    g.stroke();
    g.lineWidth = 6;
    g.strokeStyle = '#65edff';
    g.stroke();
    g.save();
    g.translate(315, 124);
    g.lineWidth = 7;
    g.strokeStyle = '#bdffff';
    g.beginPath();
    g.arc(0, 0, 87, Math.PI, Math.PI + Math.PI * Math.min(1, car.rpm / 5000));
    g.stroke();
    for (let i = 0; i <= 50; i++) {
      g.save();
      g.rotate((i / 50 - 0.5) * 3);
      g.fillStyle = i > 42 ? '#ff503c' : i * 100 < car.rpm ? '#daffff' : '#318aab';
      g.fillRect(-2, -105, 4, i % 10 ? 11 : 18);
      g.restore();
    }
    g.restore();
    print(Math.round(car.rpm / 10) * 10, 48, 315, 94);
    print('rpm', 19, 315, 117, '#a7faff');
    print(title, 23, 560, 60, '#a7faff');
    print(average + ' km/h', 27, 560, 96);

    // The adjacent display idles on the local clock and outside air temperature.
    if (!moving) {
      print(two(minute / 60) + ':' + two(minute % 60), 38, 864, 110, '#b9faff');
      if (Number.isFinite(temp)) print(temp + '°C', 19, 981, 27, '#77ccee');
    } else {
      g.save();
      g.beginPath();
      g.rect(704, 0, 320, 192);
      g.clip();
      g.translate(864, 112);
      g.rotate(-car.yaw);
      g.scale(7, 7);
      g.drawImage(map, -40 - (car.x - x) / 3, -40 - (car.z - z) / 3);
      g.restore();
      g.fillStyle = '#0366ff';
      g.strokeStyle = '#fff';
      g.lineWidth = 3;
      const arrow = new Path2D('M864 85L882 126L864 118L846 126Z');
      g.fill(arrow);
      g.stroke(arrow);
    }
    texture.needsUpdate = true;
  }
  return { texture, update };
}
