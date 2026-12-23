// Buildings from map outlines: walls, and a roof that fits the shape (gable, hipped or flat).
import earcut from 'earcut';
import { classifyRings } from '@mapbox/vector-tile';

/** Twice the signed area of a ring of [x, z]. */
export function area2(ring) {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) sum += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  return sum;
}

/** Drops repeated points and points lying on a straight wall. */
export function cleanRing(ring, tolerance = 0.25) {
  const out = ring.filter((p, i) => { const q = ring[(i + ring.length - 1) % ring.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.3; });
  for (let i = 0; i < out.length && out.length > 3;) {
    const a = out[(i + out.length - 1) % out.length];
    const b = out[i];
    const c = out[(i + 1) % out.length];
    const length = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1;
    if (Math.abs((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / length < tolerance) out.splice(i, 1);
    else i++;
  }
  return out;
}

/** Moves every wall inwards by d. Returns null when the shape is too narrow for that. */
export function insetRing(ring, d) {
  const n = ring.length;
  const sign = Math.sign(area2(ring));
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = ring[(i + n - 1) % n];
    const b = ring[i];
    const c = ring[(i + 1) % n];
    const l1 = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const l2 = Math.hypot(c[0] - b[0], c[1] - b[1]);
    const n1 = [(-(b[1] - a[1]) / l1) * sign, ((b[0] - a[0]) / l1) * sign];
    const n2 = [(-(c[1] - b[1]) / l2) * sign, ((c[0] - b[0]) / l2) * sign];
    const dot = 1 + n1[0] * n2[0] + n1[1] * n2[1];
    if (dot < 0.2) return null;
    out.push([b[0] + ((n1[0] + n2[0]) / dot) * d, b[1] + ((n1[1] + n2[1]) / dot) * d]);
  }
  // A wall that turned round means the roof planes met before reaching this height.
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const before = [ring[j][0] - ring[i][0], ring[j][1] - ring[i][1]];
    const after = [out[j][0] - out[i][0], out[j][1] - out[i][1]];
    if (before[0] * after[0] + before[1] * after[1] <= 0) return null;
  }
  return out;
}

/** Triangles being collected; `arrays` packs them for the GPU. */
export class Mesh {
  constructor() {
    this.position = [];
    this.normal = [];
    this.data = [];
  }

  /** Triangle with a flat normal; `data` is (u, v, kind, seed) per vertex. */
  triangle(a, b, c, da, db, dc) {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const length = Math.hypot(...n) || 1;
    n = n.map((x) => x / length);
    this.position.push(...a, ...b, ...c);
    this.normal.push(...n, ...n, ...n);
    this.data.push(...da, ...db, ...dc);
  }

  /** The same, turned so that the normal points along `out`. */
  facing(out, a, b, c, da, db, dc) {
    const n = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
    const m = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    const k = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (n * out[0] + m * out[1] + k * out[2] >= 0) this.triangle(a, b, c, da, db, dc);
    else this.triangle(a, c, b, da, dc, db);
  }

  arrays() {
    if (!this.position.length) return null;
    return { position: new Float32Array(this.position), normal: new Int8Array(this.normal.map((v) => Math.round(v * 127))), data: new Float32Array(this.data) };
  }
}

export const WALL = 0;
export const BRICK = 0.25;
export const ROOF = 1;

/**
 * One building. `rings[0]` is the outline, the rest are courtyards, in metres of the tile.
 * `size` is the side of the tile (roofs take their picture from the aerial photo), `pitched` allows a sloped roof.
 */
export function addBuilding(mesh, rings, base, height, size, seed, pitched, brick = false) {
  const wall = brick ? BRICK : WALL;
  const eaves = base + height;
  const roofData = (p) => [p[0] / size, p[2] / size, ROOF, seed];
  for (const ring of rings) {
    // Walls of a courtyard face the courtyard.
    const sign = Math.sign(area2(ring)) * (ring === rings[0] ? 1 : -1);
    let along = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const out = [((b[1] - a[1]) / length) * sign, 0, (-(b[0] - a[0]) / length) * sign];
      const [p, q, r, s] = [[a[0], base - 2, a[1]], [b[0], base - 2, b[1]], [b[0], eaves, b[1]], [a[0], eaves, a[1]]];
      const [dp, dq, dr, ds] = [[along, -2, wall, seed], [along + length, -2, wall, seed], [along + length, height, wall, seed], [along, height, wall, seed]];
      mesh.facing(out, p, q, r, dp, dq, dr);
      mesh.facing(out, p, r, s, dp, dr, ds);
      along += length;
    }
  }
  const up = [0, 1, 0];
  const roof = (a, b, c) => mesh.facing(up, a, b, c, roofData(a), roofData(b), roofData(c));
  const lift = (p, y) => [p[0], y, p[1]];

  if (pitched && rings.length === 1 && rings[0].length === 4) {
    let [a, b, c, d] = rings[0];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < Math.hypot(c[0] - b[0], c[1] - b[1])) [a, b, c, d] = [b, c, d, a];
    const span = Math.hypot(c[0] - b[0], c[1] - b[1]);
    if (span < 17) {
      const top = eaves + Math.min(span * 0.42, 7);
      const m = [(b[0] + c[0]) / 2, top, (b[1] + c[1]) / 2];
      const n = [(d[0] + a[0]) / 2, top, (d[1] + a[1]) / 2];
      const [A, B, C, D] = [a, b, c, d].map((p) => lift(p, eaves));
      roof(A, B, m); roof(A, m, n); roof(C, D, n); roof(C, n, m);
      const gable = (p, q, ridge, from) => mesh.facing([(p[0] + q[0]) / 2 - from[0], 0, (p[2] + q[2]) / 2 - from[2]], p, q, ridge, [0, height, wall, seed], [span, height, wall, seed], [span / 2, top - base, wall, seed]);
      gable(B, C, m, n);
      gable(D, A, n, m);
      return;
    }
  }

  let top = rings;
  let y = eaves;
  if (pitched) {
    for (const d of [6, 4.5, 3, 2]) {
      const inner = rings.map((ring, i) => (i === 0 ? insetRing(ring, d) : insetRing(ring, -d)));
      if (inner.some((ring) => !ring) || Math.abs(area2(inner[0])) - inner.slice(1).reduce((s, r) => s + Math.abs(area2(r)), 0) < 2) continue;
      y = eaves + d * 0.85;
      rings.forEach((ring, k) => ring.forEach((p, i) => {
        const j = (i + 1) % ring.length;
        const [A, B, C, D] = [lift(p, eaves), lift(ring[j], eaves), lift(inner[k][j], y), lift(inner[k][i], y)];
        roof(A, B, C); roof(A, C, D);
      }));
      top = inner;
      break;
    }
  }
  const flat = top.flat(2);
  const holes = [];
  let count = 0;
  for (const ring of top) { if (count) holes.push(count); count += ring.length; }
  const points = top.flat();
  const index = earcut(flat, holes.length ? holes : undefined);
  for (let i = 0; i < index.length; i += 3) roof(lift(points[index[i]], y), lift(points[index[i + 1]], y), lift(points[index[i + 2]], y));
}

/** Adds all buildings from the map whose first corner lies in a tile, except where `skip(x, z)` says there is a better model. */
export function mapBuildings(mesh, tile, { region, size, ground, colorAt, random, skip }) {
  const layer = tile?.layers.building;
  if (!layer) return;
  const scale = size / region.side / layer.extent;
  const ox = (region.px / region.side) * size;
  const oz = (region.py / region.side) * size;
  for (let f = 0; f < layer.length; f++) {
    const feature = layer.feature(f);
    if (feature.type !== 3 || feature.properties.hide_3d) continue;
    const low = Number(feature.properties.render_min_height) || 0;
    const tagged = Number(feature.properties.render_height) || 0;
    for (const polygon of classifyRings(feature.loadGeometry())) {
      const first = polygon[0][0];
      const x = first.x * scale - ox;
      const z = first.y * scale - oz;
      if (x < 0 || z < 0 || x >= size || z >= size || skip?.(x, z)) continue;
      const rings = polygon.map((ring) => cleanRing(ring.map((p) => [p.x * scale - ox, p.y * scale - oz]))).filter((ring, i) => ring.length >= 3 && Math.abs(area2(ring)) > (i ? 30 : 24));
      if (!rings.length || Math.abs(area2(rings[0])) < 24) continue;
      const footprint = Math.abs(area2(rings[0])) / 2;
      const middle = rings[0].reduce((s, p) => [s[0] + p[0] / rings[0].length, s[1] + p[1] / rings[0].length], [0, 0]);
      // The map marks unknown heights as 5 m.
      const height = Math.max(2.5, (tagged > 0 && tagged !== 5 ? Math.min(tagged, 240) : footprint > 600 ? 7 + random() * 5 : 3.6 + random() * 3) - low);
      const base = Math.min(...rings[0].map((p) => ground(p[0], p[1]))) + low;
      const [r, , b] = colorAt(middle[0], middle[1]);
      const pitched = footprint < 220 || (r > b * 1.18 && footprint < 9000);
      const roofRise = pitched && tagged > 9 ? Math.min(3.5, tagged * 0.2) : 0;
      addBuilding(mesh, rings, base, height - roofRise, size, Math.floor(random() * 255) / 255, pitched);
    }
  }
}
