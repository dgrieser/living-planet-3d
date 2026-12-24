/**
 * The local frame everything is drawn in: a tangent plane at a geodetic origin in three.js axes
 * (+x east, +y up, +z south; metres). The hero products are baked in the frame of their area
 * (shared/areas.json, tools/earth-pipeline/lp/geo.py is the Python twin); the globe is moved into it per tile.
 * Heights are orthometric and used as if the geoid were the ellipsoid – all layers share that convention.
 */
import { WGS84, geodeticToEcef, ecefToGeodetic, enuBasis, DEG } from '../model/geodesy.js';

export function createFrame(latDeg, lonDeg) {
  const origin = geodeticToEcef(latDeg * DEG, lonDeg * DEG, 0);
  const { east, north, up } = enuBasis(latDeg * DEG, lonDeg * DEG);
  const south = north.map((v) => -v);
  const dot = (a, x, y, z) => a[0] * x + a[1] * y + a[2] * z;
  return {
    latDeg, lonDeg, origin, east, up, south,
    /** ECEF position → frame. */
    fromEcef(x, y, z, out = [0, 0, 0]) {
      const dx = x - origin[0], dy = y - origin[1], dz = z - origin[2];
      out[0] = dot(east, dx, dy, dz);
      out[1] = dot(up, dx, dy, dz);
      out[2] = dot(south, dx, dy, dz);
      return out;
    },
    /** ECEF direction → frame (no translation). */
    rotateEcef(x, y, z, out = [0, 0, 0]) {
      out[0] = dot(east, x, y, z);
      out[1] = dot(up, x, y, z);
      out[2] = dot(south, x, y, z);
      return out;
    },
    toEcef(x, y, z, out = [0, 0, 0]) {
      for (let i = 0; i < 3; i++) out[i] = origin[i] + east[i] * x + up[i] * y + south[i] * z;
      return out;
    },
    fromLonLat(lon, lat, h = 0, out = [0, 0, 0]) {
      geodeticToEcef(lat * DEG, lon * DEG, h, out);
      return this.fromEcef(out[0], out[1], out[2], out);
    },
    /** Frame position → { lon, lat, h } in degrees / metres. */
    toLonLat(x, y, z) {
      const e = this.toEcef(x, y, z);
      const g = ecefToGeodetic(e[0], e[1], e[2]);
      return { lon: g.lon / DEG, lat: g.lat / DEG, h: g.h };
    },
  };
}

/** Web-mercator tile coordinates (fractional) of a position in degrees. */
export function lonLatToTile(lon, lat, z) {
  const n = 2 ** z;
  return [((lon + 180) / 360) * n, ((1 - Math.asinh(Math.tan(lat * DEG)) / Math.PI) / 2) * n];
}

/** Longitude and latitude (degrees) of a tile corner; fractional coordinates allowed. */
export function tileToLonLat(x, y, z) {
  const n = 2 ** z;
  return [(x / n) * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) / DEG];
}

/** Edge length (m) of a tile on the ground at its centre latitude. */
export function tileSize(y, z) {
  const [, lat] = tileToLonLat(0, y + 0.5, z);
  return (2 * Math.PI * WGS84.a * Math.cos(lat * DEG)) / 2 ** z;
}
