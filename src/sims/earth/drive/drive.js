import { createCar } from '../model/car.js';
import { surfaceOf } from '../model/stride.js';
import { createCabin } from './cockpit.js';

// Local metres east and south. Start on a street if entering from the
// globe, deep water or an obstructed spot. Otherwise keep the visitor's view.
const starts = { fanoe: [122, -5351, 0.255], luebbecke: [154.8, 180, 0.29] };

export function createDrive(ctx, sound, { lon, lat, heading, agl }) {
  const { terrain, frame, modules, env, areaId } = ctx;
  const { heightAt, coverAt } = terrain;
  function obstacle(x, z, radius) {
    if (modules.buildings?.insideBuilding(x, z) || modules.buildings?.nearestFacade(x, z, radius)) return 'wall';
    const prop = modules.props?.obstacleAt(x, z, radius);
    if (prop) return prop;
    if (modules.trees?.treesNear(x, z, radius + 0.18).some((t) => t.height > 3)) return 'bump';
    const h = heightAt(x, z);
    if (areaId === 'fanoe' && h < env.seaLevel.value - 0.24) return 'bump';
    const cover = coverAt(x, z);
    if (cover >= 50 && cover <= 52) {
      const pool = modules.water?.inland?.at(x, z);
      if (pool && pool.depth > 0.24 && h < pool.level + 0.15) return 'bump';
    }
    return null;
  }

  let [x, , z] = frame.fromLonLat(lon, lat, 0);
  if (agl > 5 || Math.hypot(x, z) > 16000 || obstacle(x, z, 2.2)) {
    [x, z, heading] = starts[areaId] ?? starts.luebbecke;
  }
  const { car, step } = createCar(x, z, heading, heightAt(x, z));
  const cabin = createCabin(ctx, car);
  ctx.post.setCabin(cabin);
  sound?.driving(true);
  function hit(x, z, yaw, direction) {
    const bx = x + Math.sin(yaw) * direction * 1.36;
    const bz = z - Math.cos(yaw) * direction * 1.36;
    if (heightAt(bx, bz) - car.height > 0.84) return 'wall';
    return obstacle(bx, bz, 0.91);
  }
  const impact = (kind, force) => sound?.impact(kind, force);
  function update(dt, input, yaw, pitch) {
    // Limit the distance between successive bumper probes even at 180 km/h.
    const n = Math.ceil(dt * 90);
    let rough;
    for (let i = 0; i < n; i++) {
      const { x, z, speed } = car;
      const s = Math.sin(car.yaw);
      const c = Math.cos(car.yaw);
      const front = heightAt(x + s * 1.35, z - c * 1.35);
      const back = heightAt(x - s * 1.35, z + c * 1.35);
      const left = heightAt(x - c * 0.79, z - s * 0.79);
      const right = heightAt(x + c * 0.79, z + s * 0.79);
      const surface = surfaceOf(coverAt(x, z));
      rough = surface === 'paving' ? 0 : surface === 'gravel' ? 0.72 : 1;
      const height = (front + back + left + right) / 4;
      // Streaming in a finer terrain tile shouldn't launch a stationary car.
      if (Math.abs(speed) < 0.15 && Math.abs(height - car.height) > 0.25) {
        car.height = height;
        car.vertical = 0;
      }
      step(dt / n, input, {
        height, vertical: speed * (front - back) / 2.7,
        slope: Math.atan2(front - back, 2.7), bank: Math.atan2(right - left, 1.58),
        drag: rough * (0.32 + Math.abs(speed) * 0.043),
        grip: 1 - rough * 0.33 - Math.min(0.35, env.rain.value * 0.023 + env.snowfall.value * 0.07),
      }, hit, impact);
    }
    sound?.update(car, rough);
    cabin.update(dt, yaw, pitch);
  }
  return {
    car, update,
    dispose() {
      ctx.post.setCabin(null);
      cabin.dispose();
      sound?.driving(false);
    },
  };
}
