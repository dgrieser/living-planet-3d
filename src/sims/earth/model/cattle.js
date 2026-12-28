/** Hønen pasture. The reclining animals chew cud while the standing
 * ones crop a small patch, walking a few steps between mouthfuls. */
const homes = [
  [4030, 6452, 1.65, 1, true], [4032, 6469, -1.16, 0.96, false],
  [4028.6, 6480, -2.37, 1.04, true], [4030, 6485, 1.15, 0.9, true],
  [4046, 6478, -0.5, 1.08, false], [4035, 6498, -2.4, 1.02, false],
  [4038, 6521, 0.53, 0.98, true], [4031, 6535, -1.56, 1, false],
];

export function createHerd() {
  const cows = homes.map(([x, z, yaw, scale, lying], i) => ({
    kind: 'cow', x, z, hx: x, hz: z, bearing: yaw, yaw, scale, lying, phase: 3.71 * i, stride: 0, gait: 0, clock: 0, attention: 0, glance: 0,
  }));
  return function graze(animals, eye, dt, height, water) {
    if (eye.y > 110 || Math.abs(eye.x - 4030) > 210 || Math.abs(eye.z - 6490) > 245) return;
    for (const a of cows) {
      const dx = eye.x - a.x, dz = eye.z - a.z;
      const distance = Math.hypot(dx, dz, eye.y);
      if (distance > 160) continue;
      const level = height(a.x, a.z);
      if (!Number.isFinite(level) || level < water + 0.1) continue;
      const alert = distance < 8;
      a.attention += (Number(alert) - a.attention) * (1 - Math.exp(-2 * dt));
      const look = Math.atan2(dx, dz) - a.yaw;
      a.glance = a.attention * Math.sin(look);
      a.y = level;
      if (!a.lying) {
        // Follow a small grazing circuit, returning to it after a pause.
        a.clock += dt;
        const speed = alert ? 0 : 0.24 * Math.max(0, Math.sin(a.clock * 0.47 + a.phase) + 0.42);
        a.gait += (speed - a.gait) * (1 - Math.exp(-dt * 3));
        const turn = a.gait * dt / 2.4;
        const x = a.hx + 2.4 * Math.cos(a.bearing) - 2.4 * Math.cos(a.yaw + turn);
        const z = a.hz - 2.4 * Math.sin(a.bearing) + 2.4 * Math.sin(a.yaw + turn);
        const y = height(x, z);
        if (Number.isFinite(y) && y > water + 0.1) {
          a.x = x;
          a.y = y;
          a.z = z;
          a.yaw += turn;
          a.stride += turn * 2.4 * 5.2;
        }
      }
      animals.push(a);
    }
  };
}
