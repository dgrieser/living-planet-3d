/**
 * The state of the world every shader reads, as shared uniforms. The engine (light, frame), the clock (season) and the
 * weather write them once per frame; the modules only read. Directions and positions are in the drawing frame:
 * the area frame minus the floating anchor (core/engine.js).
 *
 * Light is pre-exposed: every radiance and irradiance below is klux-based and already multiplied by the camera's
 * exposure, so that the half-float buffers hold values around 1 by day and by night. Emitters of the modules
 * (lamps, windows) multiply their physical value by `exposure` themselves.
 */
import * as THREE from 'three/webgpu';
import { uniform, renderGroup, uniformArray } from 'three/tsl';
import { MAX_SEALS } from '../model/seals.js';

const shared = (value, type) => uniform(value, type).setGroup(renderGroup);

export function createEnv() {
  return {
    /** exposure factor (1 / klux); emitted radiance in kcd/m² × exposure = buffer value */
    exposure: shared(0.03),
    // --- frame
    /** the drawing frame's origin in the area frame, modulo 8192 m: positionWorld.xz + anchorXZ is a stable texture coordinate */
    anchorXZ: shared(new THREE.Vector2()),
    /** the drawing frame's origin in the area frame (float precision only) */
    anchor: shared(new THREE.Vector3()),
    earthCenter: shared(new THREE.Vector3(0, -6.365e6, 0)),
    earthAxis: shared(new THREE.Vector3(0, 0.8, -0.6)),
    /** camera height above the ground below it / above sea level (m) */
    cameraAgl: shared(1000),
    cameraHeight: shared(1000),
    // --- light
    sunDir: shared(new THREE.Vector3(0, 1, 0)),
    moonDir: shared(new THREE.Vector3(0, -1, 0)),
    /** irradiance outside the atmosphere, pre-exposed */
    sunE0: shared(4),
    moonE0: shared(0),
    /** direction, irradiance at the ground (through the air, the clouds' mean) of the light that casts the shadows */
    lightDir: shared(new THREE.Vector3(0, 1, 0)),
    lightColor: shared(new THREE.Color(3, 3, 3)),
    /** diffuse sky irradiance on level ground, pre-exposed */
    skyIrradiance: shared(new THREE.Color(0.5, 0.6, 0.8)),
    /** 0 by day … 1 when street lamps and windows are lit */
    night: shared(0),
    /** minutes after local midnight, for lights that go out */
    localMinutes: shared(720),
    /** radiance of the night sky at the zenith: airglow and the towns' glow, pre-exposed */
    nightSky: shared(new THREE.Color(0, 0, 0)),
    // --- time and season
    /** seconds, wrapped at 4096 s; for animation */
    time: shared(0),
    dayOfYear: shared(180),
    /** foliage of the deciduous trees: 0 bare … 1 full */
    leaves: shared(1),
    /** 0 green … 1 full autumn colour */
    autumn: shared(0),
    /** fresh spring green 0 … 1 */
    spring: shared(0),
    /** greenness of the grass 0 (straw / winter) … 1 */
    grass: shared(1),
    // --- weather
    /** wind velocity at 10 m (m/s, x east, y = z south) */
    wind: shared(new THREE.Vector2(3, 0)),
    /** displacement of the wind field since the start, wrapped at 8192 m */
    windOffset: shared(new THREE.Vector2()),
    /** 0 dry … 1 soaked surfaces with puddles */
    wetness: shared(0),
    /** snow depth on level ground (m) */
    snow: shared(0),
    /** rain / snowfall rate (mm/h) */
    rain: shared(0),
    snowfall: shared(0),
    /** cloud cover 0 … 1 (low, mid, high) and base / top of the low deck (m) */
    cloudCover: shared(new THREE.Vector3(0.3, 0, 0.1)),
    cloudBase: shared(1200),
    cloudTop: shared(2400),
    /** shape of the low deck: 0 layered (stratus, nimbostratus) … 1 heaped (cumulus) */
    cloudType: shared(1),
    /** aerosol amount relative to clean air (Mie scale) */
    haze: shared(1),
    /** ground fog: extinction at the ground (1/m), scale height (m), base height (m) */
    fogDensity: shared(0),
    fogHeight: shared(30),
    fogBase: shared(0),
    // --- water
    /** sea level (m, national height) including the tide and the water level control */
    seaLevel: shared(0),
    /** 1 while the sea is drawn as a surface; from high above (0) the satellite's picture shows it */
    seaShown: shared(1),
    /** Surface swimmers. Position and direction scaled by wake strength. */
    swimmers: uniformArray(Array.from({ length: MAX_SEALS }, () => new THREE.Vector4()), 'vec4').setGroup(renderGroup),
    swimmerCount: shared(0, 'int'),
    /** ships under way (world/landmarks.js): x, z of the middle in the area frame, share of the full speed, half length (m); 0 length = none */
    ships: uniformArray([new THREE.Vector4(), new THREE.Vector4()], 'vec4').setGroup(renderGroup),
    /** … and x, z of the direction they move in */
    shipCourses: uniformArray([new THREE.Vector4(1, 0, 0, 0), new THREE.Vector4(1, 0, 0, 0)], 'vec4').setGroup(renderGroup),
    /** significant wave height offshore (m), direction the waves run towards */
    waveHeight: shared(0.8),
    waveDir: shared(new THREE.Vector2(1, 0)),
    // --- post
    /** frame counter for temporal noise (0 … 63) */
    frame: shared(0),
  };
}
