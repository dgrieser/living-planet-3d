"""Coordinates. The area frame is the one every baked product uses:

    three.js axes, metres, origin at (lat0, lon0, H = 0): +x east, +y up, +z south.

Heights are the national orthometric heights (DHHN2016 / DVR90) used as if the geoid were the WGS84 ellipsoid
(every layer shares that convention, so they agree with each other). The frame is a true tangent plane: the
Earth's curvature is in the coordinates (y drops by d²/2R, 5 m at 8 km). The JS twin is core/frame.js.
"""
from __future__ import annotations

import numpy as np
from pyproj import Transformer

A = 6378137.0
F = 1 / 298.257223563
E2 = F * (2 - F)


def ecef(lon, lat, h=0.0):
    lon, lat = np.radians(lon), np.radians(lat)
    s, c = np.sin(lat), np.cos(lat)
    n = A / np.sqrt(1 - E2 * s * s)
    return (n + h) * c * np.cos(lon), (n + h) * c * np.sin(lon), (n * (1 - E2) + h) * s


class Frame:
    """Area frame ↔ lon/lat/H and UTM."""

    def __init__(self, area):
        self.area = area
        la, lo = np.radians(area.lat0), np.radians(area.lon0)
        self.o = np.array(ecef(area.lon0, area.lat0, 0.0))
        sl, cl, so, co = np.sin(la), np.cos(la), np.sin(lo), np.cos(lo)
        self.east = np.array([-so, co, 0.0])
        self.north = np.array([-sl * co, -sl * so, cl])
        self.up = np.array([cl * co, cl * so, sl])
        self._to_ll = Transformer.from_crs(area.epsg, 4326, always_xy=True)
        self._to_utm = Transformer.from_crs(4326, area.epsg, always_xy=True)

    def from_lonlat(self, lon, lat, h=0.0):
        """→ (x, y, z) area-frame arrays."""
        x, y, z = ecef(np.asarray(lon, float), np.asarray(lat, float), np.asarray(h, float))
        d = (x - self.o[0], y - self.o[1], z - self.o[2])
        dot = lambda v: d[0] * v[0] + d[1] * v[1] + d[2] * v[2]
        return dot(self.east), dot(self.up), -dot(self.north)

    def from_utm(self, e, n, h=0.0):
        lon, lat = self._to_ll.transform(e, n)
        return self.from_lonlat(lon, lat, h)

    def utm_to_lonlat(self, e, n):
        return self._to_ll.transform(e, n)

    def lonlat_to_utm(self, lon, lat):
        return self._to_utm.transform(lon, lat)

    def to_lonlat(self, x, z):
        """Area-frame ground position → lon, lat (degrees); height ignored (error < 1 cm inside the hero boxes)."""
        x, z = np.asarray(x, float), np.asarray(z, float)
        lon = np.full(np.broadcast(x, z).shape, self.area.lon0)
        lat = np.full(np.broadcast(x, z).shape, self.area.lat0)
        for _ in range(4):
            px, _, pz = self.from_lonlat(lon, lat, 0.0)
            s = np.sin(np.radians(lat))
            w = np.sqrt(1 - E2 * s * s)
            n, m = A / w, A * (1 - E2) / w**3
            lon = lon + np.degrees((x - px) / (n * np.cos(np.radians(lat))))
            lat = lat - np.degrees((z - pz) / m)
        return lon, lat


def tile_lonlat(x, y, z):
    """North-west corner of a web-mercator tile (fractional tiles allowed) → lon, lat in degrees."""
    n = 2.0**z
    lon = np.asarray(x, float) / n * 360 - 180
    lat = np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * np.asarray(y, float) / n))))
    return lon, lat


def lonlat_tile(lon, lat, z):
    """lon, lat → fractional web-mercator tile coordinates."""
    n = 2.0**z
    x = (np.asarray(lon, float) + 180) / 360 * n
    y = (1 - np.arcsinh(np.tan(np.radians(np.asarray(lat, float)))) / np.pi) / 2 * n
    return x, y


def chunk_of(x, z, size=1024):
    """Object chunk indices (cx, cz) of area-frame positions."""
    return np.floor(np.asarray(x) / size).astype(int), np.floor(np.asarray(z) / size).astype(int)
