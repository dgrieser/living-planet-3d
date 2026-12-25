/**
 * The numbers that belong to a place on the globe, written beside it.
 *
 * Text on sunlit cloud cannot be read, whatever its colour. So a thin mast stands on the place, upright like
 * the axis and the ray of the Sun, just long enough to end outside the disc, and carries the number there on
 * the dark sky. Where the place faces the camera no mast of a sensible length gets that far; the number then
 * floats over its place on a dark plate.
 */
import * as THREE from 'three';
import { createTrail } from '../../lib/lines.js';
import { markGuide } from '../../lib/pipeline.js';

const CLEARANCE = 1.09; // where a mast ends, in radii of the disc on screen
const LONGEST = 1.62; // a mast that would have to be longer (radii from the centre) is not drawn
const BEHIND = 0.75; // cosine: how far behind the limb a place may lie while the tip of its mast still shows
const STEADY = 0.05; // a label that is on keeps its side this much longer, so it does not flicker at the limit
const X = new THREE.Vector3(1, 0, 0);

/** A dark plate under a label that has to stand on the globe. */
export function setPlate(tag, on) {
  Object.assign(tag.el.style, on
    ? { background: 'rgba(4, 8, 20, 0.62)', borderRadius: '7px', padding: '2px 7px' }
    : { background: '', borderRadius: '', padding: '' });
}

/**
 * @param {{ labels: object, parent: THREE.Object3D, centre: THREE.Vector3 }} scene  `parent` sits at Earth's centre, unturned
 * @param {{ direction: THREE.Vector3, color: number, priority: number, mast?: () => boolean }} place
 *   `direction`: live unit vector from Earth's centre · `mast`: false while something else already marks the line
 */
export function createCallout({ labels, parent, centre }, { direction, color, priority, mast = () => true }) {
  let height = 1.03; // of the mast's end
  let side = 'none'; // where the number is: 'beside' the globe, 'over' its place, 'none'
  const surface = (target) => target.copy(centre).addScaledVector(direction, 1.002);
  const shift = new THREE.Vector3(); // moves the text off a line that runs through it
  const tip = (target) => target.copy(centre).addScaledVector(direction, height).add(shift);
  const line = createTrail([0, 0, 0, 1, 0, 0], { color, width: 1.2, intensity: 0.9, opacity: 0.8 });
  markGuide(line);
  parent.add(line);
  const dot = labels.add({ text: '', position: surface, dot: true, color, visible: false });
  const beside = labels.add({ text: '', position: tip, color, priority, gap: 6, anchor: ['left', 'right', 'topLeft', 'topRight', 'bottomLeft', 'bottomRight'], strong: true, visible: false });
  const over = labels.add({ text: '', position: surface, color, priority, gap: 9, anchor: ['top', 'bottom'], strong: true, visible: false });
  setPlate(over, true);

  return {
    shift,
    /** Where the mast ends, relative to Earth's centre. */
    end: (target) => target.copy(direction).multiplyScalar(height),
    /** Every frame. `eye`: unit vector from Earth's centre to the camera, `distance` of the camera in radii. */
    update(visible, eye, distance) {
      const cos = direction.dot(eye);
      const sin = Math.sqrt(Math.max(0, 1 - cos * cos));
      // height at which the upright through the place leaves the disc as the camera sees it
      const needed = (CLEARANCE * distance) / Math.max(1e-3, Math.sqrt(distance * distance - 1) * sin + CLEARANCE * cos);
      const seen = cos > 1 / distance - BEHIND - (side === 'beside' ? STEADY : 0);
      if (!visible || !seen) side = 'none';
      else side = needed > 1 && needed < LONGEST + (side === 'beside' ? STEADY : 0) ? 'beside' : 'over';
      beside.visible = side === 'beside';
      over.visible = side === 'over' && cos > 1 / distance;
      dot.visible = side !== 'none' && cos > 1 / distance;
      line.visible = side === 'beside' && mast();
      if (side !== 'beside') return;
      height = needed;
      line.position.copy(direction).multiplyScalar(1.001);
      line.quaternion.setFromUnitVectors(X, direction);
      line.scale.setScalar(height - 1.001);
    },
    set(text, detail) {
      for (const tag of [beside, over]) {
        tag.text = text;
        tag.detail = detail;
      }
    },
  };
}
