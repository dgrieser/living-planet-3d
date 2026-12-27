import * as THREE from 'three/webgpu';
import { texture, screenUV, vec3, mix, smoothstep } from 'three/tsl';

/** A film fixed to the sloping glass. RG encodes droplet normals, blue
 * distinguishes water and snow from rubber. Refract the resolved world,
 * including precipitation, before drawing the cabin. */
export function windshield(scene, env) {
  const film = document.createElement('canvas');
  film.width = 1200;
  film.height = 720;
  const g = film.getContext('2d');
  const map = new THREE.CanvasTexture(film);
  map.generateMipmaps = false;
  map.minFilter = THREE.LinearFilter;
  const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(1.74, 1.044), material);
  glass.rotation.x = 0.896;
  glass.position.set(0.36, 0.04, -0.91);
  glass.visible = false;
  scene.add(glass);
  let bound = false;
  function bind(under) {
    if (bound) return;
    bound = true;
    const bead = texture(map);
    const normal = bead.rg.sub(0.5);
    const refracted = under.sample(screenUV.add(normal.mul(0.023))).rgb;
    const wet = refracted.mul(normal.y.mul(0.78).add(0.86)).add(smoothstep(0.21, 0.45, normal.y).mul(0.33));
    const snow = mix(wet, vec3(0.72, 0.79, 0.86), smoothstep(0.76, 0.95, bead.b));
    material.colorNode = mix(vec3(0.012, 0.014, 0.018), snow, smoothstep(0.08, 0.43, bead.b));
    material.opacityNode = bead.a;
  }
  const drops = [];
  let age = 0;
  let amount = 0;
  let cycle = 0;
  let delay = 0;
  let last = 0;
  let dry = 0;
  const blades = [0, 1].map((side) => ({ x: side ? 1100 : 100, y: 712, sign: side ? -1 : 1 }));
  function point(blade, angle, r) {
    return [blade.x + blade.sign * r * Math.cos(angle), blade.y - r * Math.sin(angle)];
  }
  function line(a, b, width, color) {
    g.beginPath();
    g.moveTo(...a);
    g.lineTo(...b);
    g.strokeStyle = color;
    g.lineWidth = width;
    g.stroke();
  }
  function update(dt, speed) {
    const rain = env.rain.value;
    const snow = env.snowfall.value;
    const rate = rain + snow;
    dry = rate > 0.002 ? 0 : dry + dt;
    if (dry > 9 && !cycle) drops.length = 0;
    glass.visible = rate > 0.002 || drops.length > 0 || cycle > 0;
    if (!glass.visible) return;
    age += dt;
    if (age < 1 / 36) return;
    dt = age;
    age = 0;
    amount += dt * Math.min(850, 155 * Math.sqrt(rate) * (1 + Math.abs(speed) / 18));
    while (amount >= 1) {
      amount--;
      const ice = Math.random() * rate < snow;
      const r = 0.85 + Math.random() ** 3 * (ice ? 6 : 4.5);
      if (drops.length < 1900) drops.push({
        x: Math.random() * 1200, y: Math.random() * 720, r, ice,
        v: ice ? 0 : Math.max(0, r - 2.6) ** 2 * 13, life: 3 + Math.random() * 7,
      });
    }
    delay -= dt;
    if (cycle || (rate > 0.002 && delay <= 0)) {
      cycle += dt * Math.min(1.55, 0.89 + rate * 0.08);
      if (cycle >= 1) {
        cycle = 0;
        delay = Math.max(0.06, 1.2 / (rate + 0.23) - 0.25);
      }
    }
    const angle = 0.048 + 0.66 * (1 - Math.cos(cycle * Math.PI * 2));
    g.clearRect(0, 0, 1200, 720);
    let count = 0;
    for (const drop of drops) {
      drop.life -= dt;
      drop.y += drop.v * dt * (1 - Math.min(0.92, Math.abs(speed) / 42));
      drop.x += Math.sin(drop.y * 0.06) * drop.v * dt * 0.09;
      const { x, y, r, v, life, ice } = drop;
      if (y > 725 || life <= 0) continue;
      const wiped = blades.some((blade) => {
        const dx = (x - blade.x) * blade.sign;
        const dy = blade.y - y;
        const d = dx * dx + dy * dy;
        if (d < 115 ** 2 || d > 665 ** 2 || dx < 0) return false;
        const a = Math.atan2(dy, dx);
        return a >= Math.min(last, angle) - 0.02 && a <= Math.max(last, angle) + 0.02;
      });
      if (wiped) continue;
      drops[count++] = drop;
      g.globalAlpha = Math.min(0.93, life);
      if (v > 25) line([x, y], [x, y - v * 0.25], r * 0.59, 'rgba(86,125,155,.32)');
      g.beginPath();
      g.ellipse(x, y, r, r + v * 0.021, 0, 0, Math.PI * 2);
      g.fillStyle = ice ? '#8080ff' : '#593a98';
      g.fill();
      if (!ice) {
        g.beginPath();
        g.arc(x + 0.21 * r, y + 0.32 * r, 0.62 * r, 0, Math.PI * 2);
        g.fillStyle = '#b7cc98';
        g.fill();
        g.fillStyle = '#91f799';
        g.fillRect(x - r * 0.52, y - r * 0.61, r * 0.74, r * 0.43);
      }
    }
    g.globalAlpha = 1;
    drops.length = count;
    last = angle;
    for (const blade of blades) {
      const centre = point(blade, angle, 382);
      const joint = point(blade, angle - 0.15, 235);
      line([blade.x, blade.y], joint, 14, '#000');
      line(joint, centre, 9, '#000');
      line(point(blade, angle, 115), point(blade, angle, 665), 10, '#000');
      line(point(blade, angle, 290), point(blade, angle, 478), 16, '#000');
    }
    map.needsUpdate = true;
  }
  return { update, bind, map };
}
