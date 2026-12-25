/**
 * The camera views of the Moon & tides simulation, as poses for rig.js. Every pose is worked out for the
 * moment – the distance and the size of the drawn bodies change with the sliders and the scale switch – and
 * for the part of the canvas that is free, so Earth and Moon are always both in the picture.
 */
import * as THREE from 'three';
import { layoutMode } from '../../lib/device.js';
import { mixLog } from '../../lib/scale.js';
import { fitPair } from './rig.js';

const RAD = Math.PI / 180;
const wrap = (a) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
const lerp = THREE.MathUtils.lerp;

const OUTER_LABEL = 92; // CSS pixels beside Earth for "High water" at the bulge that points away from the Moon
const PHONE = 440; // px – narrower pictures have those labels below the bulges instead
const CAPTION = 20; // … by which a tall picture is raised, half of what the caption above the sheet covers

/** Per view: share of the canvas height the picture needs (see createPanelShift). */
const SPANS = { side: 0.66, earth: 0.78, moon: 0.8, top: 0.86, 'axis:side': 0.84, 'axis:pole': 0.9, 'axis:top': 0.74 };
export const spanOf = (story, view) => SPANS[story === 'axis' ? `axis:${view}` : view] ?? 0.66;

/** Where the camera may stand, as angles from the Moon's direction. */
const PLACES = {
  profile: [80, -80], // both bulges at the limb
  beside: [121, -121], // the Moon a little further away than Earth: that brings them closer together
  along: [152, -152, 30, -30], // one above the other, for tall screens
};

/** Room for a composition around the middle of the canvas, in CSS pixels. */
export function measureRoom(viewport, free) {
  const width = viewport.clientWidth || 1;
  const height = viewport.clientHeight || 1;
  const mode = layoutMode();
  let across = width;
  if (mode === 'float') across = free.width < 480 ? Math.max(free.width, 0.8 * width) : free.width;
  else if (mode === 'side' && free.width < 0.9 * width) across = 0.66 * width;
  // the text keeps its size when the picture shrinks to fit beside the panel
  const beside = OUTER_LABEL * Math.max(1, across / Math.max(1, free.width));
  return { width, height, top: free.top, across, beside, tall: across < 0.9 * height };
}

/** Distance from which a sphere of this radius fills `half` pixels around the centre of the picture. */
const sphereDistance = (radius, half, fov, height) => radius / Math.sin(Math.atan((half / (height / 2)) * Math.tan((fov * RAD) / 2)));

/** The place beside or behind Earth from which most of the daylight is seen without looking flat. */
export function bestOffset(room, view, moonAngle, current = null) {
  if (view === 'moon') return 0;
  const places = PLACES[view !== 'side' ? 'profile' : room.tall ? 'along' : 'beside'];
  const score = (offset) => -Math.abs(Math.abs(wrap(-moonAngle + offset * RAD)) / RAD - 52);
  const best = places.reduce((a, b) => (score(b) > score(a) ? b : a));
  // stay where we are until the other side is clearly better: no swinging to and fro
  return current !== null && places.includes(current) && score(current) > -68 ? current : best;
}

/**
 * Move the picture by so many CSS pixels to the right and up. The camera travels sideways; with `pan` it
 * stays where it is and only aims elsewhere, for places where something stands right in front of it.
 */
function shiftPicture(out, right, up, height, pan = false) {
  const unit = (out.distance * Math.tan((out.fov * RAD) / 2)) / (height / 2);
  const x = right * unit;
  const y = up * unit;
  const sa = Math.sin(out.azimuth);
  const ca = Math.cos(out.azimuth);
  const se = Math.sin(out.elevation);
  const ce = Math.cos(out.elevation);
  const by = [ca * se * y - sa * x, -ce * y, ca * x + sa * se * y];
  if (pan) {
    const [ex, ey, ez] = [ce * ca * out.distance - by[0], se * out.distance - by[1], ce * sa * out.distance - by[2]];
    out.distance = Math.hypot(ex, ey, ez);
    out.azimuth = Math.atan2(ez, ex);
    out.elevation = Math.asin(ey / out.distance);
  }
  out.target.x += by[0];
  out.target.y += by[1];
  out.target.z += by[2];
}

let memo = '';
const fitted = { distance: 10, along: 0.5 };
function fit(view) {
  const key = Object.values(view).map((v) => v.toPrecision(5)).join();
  if (key !== memo) {
    memo = key;
    Object.assign(fitted, fitPair(view));
  }
  return fitted;
}

/**
 * @param {ReturnType<import('./rig.js').createPose>} out
 * @param {{ story: 'tides'|'axis', view: string, room: object, offset: number, moonAngle: number, gap: number,
 *           reach: number, moonRadius: number, moonPresent: boolean, k: number }} now
 *   moonAngle counter-clockwise seen from the north, gap = distance of the Moon, reach = largest radius of the
 *   drawn Earth, k = 0 readable … 1 true to scale
 */
export function poseFor(out, { story, view, room, offset, moonAngle, gap, reach, moonRadius, moonPresent, k }) {
  const { width, height, across, tall } = room;
  const span = spanOf(story, view);
  const low = height < 500; // a phone held sideways: header and caption take their share
  const halfHeight = (low ? 0.46 : 0.5) * span * height;
  const halfWidth = 0.465 * across;
  const small = Math.min(halfWidth, halfHeight);
  out.along = out.anchor = 0;
  out.target.set(0, 0, 0);

  if (story === 'axis') {
    if (view === 'top') {
      out.fov = 30;
      out.azimuth = 90 * RAD;
      out.elevation = 88.5 * RAD;
      out.distance = sphereDistance(1.32, small, out.fov, height) + 1.9;
    } else if (view === 'pole') {
      // from below the south pole: Earth stands in the middle of the sky clock its axis is the hand of
      const reachOut = 33 * RAD; // half the angle the dial and its star names take up
      out.fov = (2 * Math.atan((height / 2 / small) * Math.tan(reachOut))) / RAD;
      out.fov = Math.min(out.fov, 92);
      out.azimuth = 90 * RAD;
      out.elevation = -80 * RAD;
      out.distance = 5.6;
    } else {
      out.fov = 30;
      out.azimuth = 58 * RAD;
      out.elevation = 15 * RAD;
      out.distance = Math.max(sphereDistance(2.28, halfHeight, out.fov, height), sphereDistance(1.45, halfWidth, out.fov, height));
    }
    return out;
  }

  if (view === 'top') {
    out.fov = 30;
    out.azimuth = 90 * RAD;
    out.elevation = 88.5 * RAD;
    out.distance = sphereDistance(gap + 1.6 * moonRadius, Math.min(0.96 * small, 0.5 * width), out.fov, height);
    out.along = 0;
    return out;
  }

  const moonAzimuth = -moonAngle;
  if (view === 'earth' || !moonPresent) {
    out.fov = 28;
    out.azimuth = moonAzimuth + offset * RAD;
    out.elevation = 10 * RAD;
    const beside = across < PHONE ? halfWidth / 1.03 : halfWidth - room.beside;
    // the text over the pole needs its place too, on a low screen just below the header
    out.distance = Math.max(sphereDistance(reach, beside, out.fov, height), sphereDistance(low ? 1.32 : 1.06, halfHeight, out.fov, height));
    if (tall || low) shiftPicture(out, 0, low ? -CAPTION / 2 : CAPTION, height);
    return out;
  }

  if (view === 'moon') {
    // over the Moon's shoulder, from its sunlit side
    const side = Math.sin(moonAzimuth) > 0 ? -1 : 1;
    const away = lerp(1.9, 1.45, k);
    const beside = lerp(tall ? 0.42 : 1, tall ? 0.2 : 0.36, k) * side;
    const above = lerp(tall ? 0.95 : 0.55, tall ? 0.42 : 0.27, k);
    out.along = lerp(0.66, 0, k);
    out.anchor = 1;
    const forward = gap + away - out.along * gap;
    const flat = Math.hypot(forward, beside);
    out.azimuth = moonAzimuth + Math.atan2(beside, forward);
    out.elevation = Math.atan2(above, flat);
    out.distance = Math.hypot(flat, above);
    out.fov = mixLog(tall ? 52 : 40, tall ? 22 : 14, k);
    placeOnLine(out, moonAngle, gap);
    // true to scale only a slice of the Moon fits in, at the edge of the picture: bring it clear of the panel
    if (!tall) shiftPicture(out, -side * 0.15 * across * k, 0, height, true);
    return out;
  }

  out.fov = 30;
  out.azimuth = moonAzimuth + offset * RAD;
  out.elevation = (tall ? 40 : 12) * RAD;
  const outer = tall ? 0 : lerp(OUTER_LABEL, 0, k);
  const { distance, along } = fit({
    azimuth: offset * RAD, elevation: out.elevation, fov: out.fov, gap, a: reach, b: moonRadius, height, halfWidth: halfWidth - outer / 2, halfHeight,
  });
  out.distance = distance;
  out.along = along;
  placeOnLine(out, moonAngle, gap);
  // the Moon is to the right of Earth when the camera has it on its left hand side of the line, and vice versa
  shiftPicture(out, (Math.sin(offset * RAD) > 0 ? 1 : -1) * (outer / 2), low ? CAPTION / 2 : tall ? CAPTION : 0, height);
  return out;
}

function placeOnLine(out, moonAngle, gap) {
  const r = out.along * gap;
  out.target.set(Math.cos(moonAngle) * r, 0, -Math.sin(moonAngle) * r);
}
