/** Ship wakes, from churned water to Kelvin waves, and the bow ripples of swimming seals. */
import { If, Loop, abs, dot, exp, float, int, length, log2, max, min, mix, saturate, sign, sin, smoothstep, sqrt, vec2 } from 'three/tsl';
import { BANK } from '../../model/seals.js';

/** speed of the ferries at full speed (m/s), half their beam (m) */
const FULL_SPEED = 5.2;
const HALF_BEAM = 6.7;
/** the churned water has settled after this many metres, the waves have spread out */
const TRAIL = 260;
const FAN = 220;

/**
 * @param {object} ctx @param {Node<vec2>} xz drawing frame @param {Node<float>} footprint size of a pixel on the water (m)
 * @returns {{ slope: Node<vec2>, foam: Node<float>, churned: Node<float> }} churned: bubbles below the surface, 0 … 1
 */
export function wakeAt({ env, surfaces: kit }, xz, footprint) {
  const slope = vec2(0).toVar();
  const foam = float(0).toVar();
  const churned = float(0).toVar();
  for (let i = 0; i < 2; i++) {
    const ship = env.ships.element(i);
    If(ship.z.mul(ship.w).greaterThan(0.05), () => {
      const course = env.shipCourses.element(i).xy.toVar();
      const from = xz.add(env.anchor.xz).sub(ship.xy).toVar();
      const x = ship.w.sub(dot(from, course)).toVar(); // behind the bow
      const across = vec2(course.y.negate(), course.x).toVar();
      const side = dot(from, across).toVar();
      const y = abs(side).toVar();
      If(x.greaterThan(-3).and(x.lessThan(ship.w.mul(2).add(TRAIL))).and(y.lessThan(x.mul(0.36).add(14))), () => {
        const speed = saturate(ship.z).toVar();
        const noise = kit.noiseAt(xz.add(env.anchorXZ), 64).level(log2(max(footprint.mul(8), 1))).toVar();
        const ragged = noise.g.mul(0.6).add(noise.a.mul(0.4)).toVar();
        const behind = x.sub(ship.w.mul(2)).toVar(); // the stern
        const age = saturate(behind.div(speed.mul(TRAIL))).toVar();
        const width = behind.max(0).mul(0.03).add(HALF_BEAM).add(ragged.sub(0.5).mul(behind.max(0).mul(0.07).add(3))).toVar();
        const inside = float(1).sub(smoothstep(width.mul(0.55), width.mul(1.1), y)).mul(smoothstep(-2, 1, behind)).toVar();
        churned.assign(max(churned, inside.mul(age.oneMinus()).mul(speed)));
        // solid white at the propellers, then lace that thins out, longest along the seams where the water sinks again
        const seam = smoothstep(width.mul(0.35), width.mul(0.8), y);
        const white = exp(behind.div(speed.mul(20).add(2)).negate()).mul(0.65).add(age.oneMinus().pow(1.8).mul(seam.mul(0.2).add(0.42)))
          .mul(smoothstep(0.2, 0.75, ragged).mul(0.9).add(0.4));
        foam.assign(max(foam, inside.mul(white).mul(speed.mul(0.8).add(0.2))));

        // the bow wave slides along the hull and away from it
        const crest = sqrt(saturate(x.add(2.5).div(8))).mul(HALF_BEAM).add(max(x, 0).mul(0.15)).add(0.2);
        const thick = max(x, 0).mul(0.025).add(0.7).toVar();
        const line = exp(y.sub(crest).div(thick).pow2().negate()).mul(exp(max(x, 0).div(-38))).mul(smoothstep(-3, 0, x));
        foam.assign(max(foam, line.mul(speed).mul(ragged.mul(0.5).add(0.8))));

        // Kelvin's fan: every place sees one wave that follows the ship and one that runs away sideways, both at rest relative to it
        const k0 = float(9.81 / (FULL_SPEED * FULL_SPEED)).div(speed.mul(speed)).toVar();
        const root = sqrt(max(x.mul(x).sub(y.mul(y).mul(8)), 0)).toVar();
        const rim = y.sub(x.mul(0.3536)).toVar();
        const strength = speed.mul(speed).mul(smoothstep(3, 30, x)).mul(float(1).sub(smoothstep(FAN * 0.35, FAN, x)))
          .mul(float(1).sub(smoothstep(0, x.mul(0.03).add(1), rim)))
          .mul(mix(float(0.4), float(1), exp(min(rim, 0).div(x.mul(0.05).add(2))))).mul(churned.oneMinus()).toVar();
        for (const t of [y.mul(-2).div(max(x.add(root), 0.1)), x.add(root).div(max(y, 0.05).mul(-4))]) {
          const secant = sqrt(t.mul(t).add(1)).toVar();
          const k = k0.mul(secant).mul(secant).toVar();
          const drawn = float(1).sub(smoothstep(1.2, 3.5, k)).mul(exp(footprint.mul(k).mul(0.8).pow2().negate()));
          const steep = sin(k0.mul(secant).mul(x.add(y.mul(t)))).mul(min(k.mul(0.13), 0.085)).mul(strength).mul(drawn).div(secant).toVar();
          slope.addAssign(across.mul(sign(side)).mul(t).sub(course).mul(steep));
        }
      });
    });
  }
  // A pair of fine bow ripples part around a swimming seal's head.
  // Limit the loop to the water immediately around the Nordby bank.
  const at = xz.add(env.anchor.xz);
  If(env.swimmerCount.greaterThan(0).and(length(at.sub(vec2(BANK.x, BANK.z))).lessThan(45)), () => {
    Loop({ start: int(0), end: env.swimmerCount, type: 'int' }, ({ i }) => {
      const seal = env.swimmers.element(i);
      const from = at.sub(seal.xy).toVar();
      If(dot(from, from).lessThan(9), () => {
        const strength = length(seal.zw).toVar();
        const course = seal.zw.div(max(strength, 0.01)).toVar();
        const across = vec2(course.y.negate(), course.x);
        const side = dot(from, across).toVar();
        const aft = float(0.7).sub(dot(from, course)).toVar();
        const offset = abs(side).sub(aft.mul(0.32)).toVar();
        const envelope = smoothstep(0, 0.22, aft).mul(smoothstep(3, 0.4, aft)).mul(smoothstep(0.1, 0.02, footprint));
        const wave = sin(offset.mul(25)).mul(exp(offset.pow2().mul(-20))).mul(envelope).mul(strength).mul(0.12);
        slope.addAssign(across.mul(sign(side)).add(course.mul(0.32)).mul(wave));
      });
    });
  });
  return { slope, foam, churned };
}
