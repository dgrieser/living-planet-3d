/** Scénic III dCi 110 Auto, SI units. Renault's 2015 brochure gives
 * 240 Nm at 1750 rpm, 81 kW and 13.4 s to 100 km/h. The torque curve,
 * total ratios, tyre grip and spring rates below are approximations. */
const ratios = [14.2, 8.38, 5.19, 3.78, 2.98, 2.42];
const wheel = 0.319;
const mass = 1530;
const wheelbase = 2.702;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const ease = (dt, tau) => 1 - Math.exp(-dt / tau);
const torque = (rpm) => Math.min(240, 104 + (rpm - 800) * 0.146, 773500 / rpm) * clamp((4900 - rpm) / 800, 0, 1);

export function createCar(x, z, yaw, ground) {
  const car = {
    x, z, yaw, speed: 0, steer: 0, rpm: 820, gear: 1, load: 0, shift: 0,
    height: ground, vertical: 0, pitch: 0, roll: 0, jolt: 0, travel: 0,
  };
  let brakeHeld = 0;
  let cooldown = 0;
  let grounded = true;

  // W/S or the two pedals. Braking to a halt and holding selects reverse.
  function step(dt, input, road, hit, impact) {
    const { throttle, steer, brake } = input;
    if (dt <= 0) return;
    const speed = Math.abs(car.speed);
    const direction = car.gear === -1 ? -1 : 1;
    const stop = throttle * direction < 0 || brake;
    if (stop && speed < 0.1 && !brake && throttle) {
      brakeHeld += dt;
      if (brakeHeld > (direction > 0 ? 0.35 : 0.12)) {
        car.gear = direction > 0 ? -1 : 1;
        car.shift = 0.18;
        brakeHeld = 0;
      }
    } else brakeHeld = 0;

    const ratio = ratios[Math.max(0, car.gear - 1)];
    const rpm = speed * 60 * ratio / (2 * Math.PI * wheel);
    car.shift = Math.max(0, car.shift - dt);
    if (!car.shift && car.gear > 0) {
      const up = throttle > 0 ? 3990 : 2800;
      if (rpm > up && car.gear < 6) { car.gear++; car.shift = 0.24; }
      else if (rpm < 1420 && car.gear > 1) { car.gear--; car.shift = 0.19; }
    }
    const gas = stop ? 0 : Math.abs(throttle);
    car.load += (gas - car.load) * ease(dt, 0.12);
    car.rpm += (Math.max(820 + gas * 760, rpm) - car.rpm) * ease(dt, 0.09);
    const drive = gas * torque(car.rpm) * ratio * 0.748 / (mass * wheel) * (car.shift > 0.09 ? 0.37 : 1);
    const drag = 0.16 + 0.00032 * speed ** 2 + road.drag + (gas ? 0 : 0.38);
    const limit = 8.3 * road.grip;
    const power = clamp(drive, 0, limit * 0.63) * direction - 9.81 * Math.sin(road.slope);
    const resistance = (stop ? limit : 0) + drag;
    const before = car.speed;
    if (grounded) {
      const v = before + power * dt;
      car.speed = Math.sign(v) * Math.max(0, Math.abs(v) - resistance * dt);
      if (!gas && !stop && speed < 0.1) car.speed = 0;
      car.speed = clamp(car.speed, -7, 50);
    }
    // A bicycle model with speed-sensitive steering and a tyre grip limit.
    const maxAngle = Math.min(0.55, Math.atan(7.7 * wheelbase / (speed * speed + 1)));
    car.steer += (steer * maxAngle - car.steer) * ease(dt, steer ? 0.18 : 0.11);
    const curvature = Math.tan(car.steer) / wheelbase;
    const rate = grounded ? clamp(curvature * car.speed, -limit / (speed + 0.01), limit / (speed + 0.01)) : 0;
    const heading = car.yaw + rate * dt;
    const distance = car.speed * dt;
    const nx = car.x + Math.sin(heading) * distance;
    const nz = car.z - Math.cos(heading) * distance;
    const obstacle = distance && hit(nx, nz, heading, Math.sign(distance));
    cooldown -= dt;
    if (obstacle) {
      if (cooldown <= 0 && speed > 0.65) {
        impact(obstacle, Math.min(1, speed / 8 + 0.23));
        car.jolt = Math.min(0.095, speed * 0.011);
        cooldown = 0.48;
      }
      car.speed = 0;
    } else {
      car.x = nx;
      car.z = nz;
      car.yaw = heading;
      car.travel += Math.abs(distance);
    }

    // Sprung mass. Compression and rebound can push the tyres free of
    // a crest. Beyond full extension follow gravity until contact.
    const compression = road.height - car.height;
    const spring = 9.81 + 175 * compression + 16 * (road.vertical - car.vertical);
    const load = compression < -0.15 ? 0 : clamp(spring, 0, 46);
    if (!grounded && load && car.vertical < -1.6 && cooldown <= 0) {
      impact('bump', Math.min(1, -car.vertical / 5));
      cooldown = 0.35;
    }
    grounded = load > 0;
    car.vertical += (load - 9.81) * dt;
    car.height = Math.max(road.height - 0.18, car.height + car.vertical * dt);
    car.jolt *= Math.exp(-dt * 8);
    const accel = clamp((car.speed - before) / dt, -9, 6);
    car.pitch += (road.slope + accel * 0.004 - car.jolt - car.pitch) * ease(dt, 0.14);
    car.roll += (road.bank + rate * car.speed * 0.006 - car.roll) * ease(dt, 0.18);
  }
  return { car, step };
}
