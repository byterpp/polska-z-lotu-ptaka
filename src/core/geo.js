// Web Mercator and the local frame of a flight: metres, x to the east, y up, z to the south.
export const EARTH = 40075016.686;
const RAD = Math.PI / 180;

/** Web Mercator position as a share of the whole map: (0, 0) is the north-west corner. */
export function project(lon, lat) {
  const s = Math.sin(lat * RAD);
  return { u: (lon + 180) / 360, v: 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI) };
}

export function unproject(u, v) {
  return { lon: u * 360 - 180, lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * v))) / RAD };
}

/**
 * Local metres around one point. Mercator stretches distances by 1/cos(latitude);
 * the frame undoes that for its own latitude, which stays within 1% for 70 km around.
 */
export class Frame {
  constructor(lon, lat) {
    this.lon = lon;
    this.lat = lat;
    this.origin = project(lon, lat);
    this.scale = EARTH * Math.cos(lat * RAD);
  }

  toLocal(lon, lat) {
    const { u, v } = project(lon, lat);
    return { x: (u - this.origin.u) * this.scale, z: (v - this.origin.v) * this.scale };
  }

  toLonLat(x, z) {
    return unproject(this.origin.u + x / this.scale, this.origin.v + z / this.scale);
  }

  /** North-west corner and side of a tile. */
  tileBox(z, x, y) {
    const n = 2 ** z;
    return { x0: (x / n - this.origin.u) * this.scale, z0: (y / n - this.origin.v) * this.scale, size: this.scale / n };
  }

  /** Fractional tile coordinates of a point. */
  tileAt(x, z, zoom) {
    const n = 2 ** zoom;
    return { x: (this.origin.u + x / this.scale) * n, y: (this.origin.v + z / this.scale) * n };
  }
}

/** Rough outline of the country plus a margin; good enough to answer "is this in Poland". */
export const inPoland = (lon, lat) => lon >= 14.05 && lon <= 24.2 && lat >= 48.95 && lat <= 54.9;
