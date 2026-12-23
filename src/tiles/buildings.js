// Buildings from map outlines: walls, and a roof that fits the shape (gable, hipped or flat).
import earcut from 'earcut';
import { classifyRings } from '@mapbox/vector-tile';
import { KIND } from './survey.js';
import { ROOF, STYLE, chooseStyle, readColor } from './style.js';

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
    this.color = [];
    this.paint = [200, 190, 175]; // colour of the walls being added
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
    this.color.push(...this.paint, ...this.paint, ...this.paint);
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
    return { position: new Float32Array(this.position), normal: new Int8Array(this.normal.map((v) => Math.round(v * 127))), data: new Float32Array(this.data), color: new Uint8Array(this.color) };
  }
}

/**
 * One building. `rings[0]` is the outline, the rest are courtyards, in metres of the tile.
 * `size` is the side of the tile: roofs take their picture from the aerial photo.
 * `look`: { seed, style, color }. `roof`: null for a flat one, or { rise, across, hip }; without `rise`
 * the slope is typical, `across` turns the ridge to the short side, `hip` slopes all four sides.
 */
export function addBuilding(mesh, rings, base, height, size, look, roof = null) {
  const { seed, style: wall = STYLE.house } = look;
  if (look.color) mesh.paint = look.color;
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
  const slab = (a, b, c) => mesh.facing(up, a, b, c, roofData(a), roofData(b), roofData(c));
  const lift = (p, y) => [p[0], y, p[1]];

  if (roof && !roof.hip && rings.length === 1 && rings[0].length === 4) {
    let [a, b, c, d] = rings[0];
    const wide = Math.hypot(b[0] - a[0], b[1] - a[1]) < Math.hypot(c[0] - b[0], c[1] - b[1]);
    if (wide !== Boolean(roof.across)) [a, b, c, d] = [b, c, d, a];
    const span = Math.hypot(c[0] - b[0], c[1] - b[1]);
    if (span < 17 || roof.rise) {
      const top = eaves + (roof.rise ?? Math.min(span * 0.42, 7));
      const m = [(b[0] + c[0]) / 2, top, (b[1] + c[1]) / 2];
      const n = [(d[0] + a[0]) / 2, top, (d[1] + a[1]) / 2];
      const [A, B, C, D] = [a, b, c, d].map((p) => lift(p, eaves));
      slab(A, B, m); slab(A, m, n); slab(C, D, n); slab(C, n, m);
      const gable = (p, q, ridge, from) => mesh.facing([(p[0] + q[0]) / 2 - from[0], 0, (p[2] + q[2]) / 2 - from[2]], p, q, ridge, [0, height, wall, seed], [span, height, wall, seed], [span / 2, top - base, wall, seed]);
      gable(B, C, m, n);
      gable(D, A, n, m);
      return;
    }
  }

  let top = rings;
  let y = eaves;
  if (roof) {
    for (const d of [9, 7.5, 6, 4.5, 3.4, 2.4, 1.6]) {
      const inner = rings.map((ring, i) => insetRing(ring, i === 0 ? d : -d));
      if (inner.some((ring) => !ring) || Math.abs(area2(inner[0])) - inner.slice(1).reduce((s, r) => s + Math.abs(area2(r)), 0) < 2) continue;
      y = eaves + (roof.rise ?? Math.min(d, 6) * 0.85);
      rings.forEach((ring, k) => ring.forEach((p, i) => {
        const j = (i + 1) % ring.length;
        const [A, B, C, D] = [lift(p, eaves), lift(ring[j], eaves), lift(inner[k][j], y), lift(inner[k][i], y)];
        slab(A, B, C); slab(A, C, D);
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
  for (let i = 0; i < index.length; i += 3) slab(lift(points[index[i]], y), lift(points[index[i + 1]], y), lift(points[index[i + 2]], y));
}

/** Walls up to the eaves and a spire above them. */
export function addTower(mesh, ring, base, height, rise, size, look) {
  addBuilding(mesh, [ring], base, height, size, look);
  if (rise < 0.5) return;
  const top = base + height;
  const tip = [ring.reduce((s, p) => s + p[0], 0) / ring.length, top + rise, ring.reduce((s, p) => s + p[1], 0) / ring.length];
  const data = (p) => [p[0] / size, p[2] / size, ROOF, look.seed];
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length];
    const [a, c] = [[p[0], top, p[1]], [q[0], top, q[1]]];
    mesh.facing([(a[0] + c[0]) / 2 - tip[0], 0.1, (a[2] + c[2]) / 2 - tip[2]], a, c, tip, data(a), data(c), data(tip));
  });
}

/** Is a point inside a ring of [x, z]? */
export function insideRing(ring, x, z) {
  let odd = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [[ax, az], [bx, bz]] = [ring[i], ring[j]];
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) odd = !odd;
  }
  return odd;
}

/** Corners of a measured building. */
export function corners({ x, z, half, turn }) {
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  return [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([a, b]) => [x + a * half[0] * c - b * half[1] * s, z + a * half[0] * s + b * half[1] * c]);
}

/** Roof from a measurement: null when flat, undefined when the survey does not say. */
function surveyedRoof({ kind, rise }) {
  if (kind === KIND.block) return undefined;
  if (kind === KIND.flat || rise < 0.8) return null;
  return { rise, across: kind === KIND.gableAcross, hip: kind === KIND.hip || kind === KIND.mixed };
}

/**
 * Buildings whose first corner lies in a tile. Outlines come from the map, heights, roofs and towers from the
 * national survey (`survey`: records with x, z in metres of the tile, also from around it), and what the
 * survey does not know is guessed. `skip(x, z)` says where there is a better model.
 */
export function mapBuildings(mesh, tile, { region, size, ground, colorAt, random, skip, survey = [] }) {
  const layer = tile?.layers.building;
  const scale = size / region.side / (layer?.extent ?? 4096);
  const ox = (region.px / region.side) * size;
  const oz = (region.py / region.side) * size;
  const mine = (x, z) => x >= 0 && z >= 0 && x < size && z < size && !skip?.(x, z);
  const cells = new Map();
  const CELL = 40;
  for (const r of survey) { const k = `${Math.floor(r.x / CELL)},${Math.floor(r.z / CELL)}`; if (!cells.has(k)) cells.set(k, []); cells.get(k).push(r); }
  const known = new Set(); // measurements that belong to an outline, also of a neighbouring tile
  const within = (ring) => {
    const [xs, zs] = [ring.map((p) => p[0]), ring.map((p) => p[1])];
    const found = [];
    for (let i = Math.floor(Math.min(...xs) / CELL); i <= Math.floor(Math.max(...xs) / CELL); i++) {
      for (let j = Math.floor(Math.min(...zs) / CELL); j <= Math.floor(Math.max(...zs) / CELL); j++) for (const r of cells.get(`${i},${j}`) ?? []) if (insideRing(ring, r.x, r.z)) found.push(r);
    }
    return found;
  };

  for (let f = 0; layer && f < layer.length; f++) {
    const feature = layer.feature(f);
    if (feature.type !== 3 || feature.properties.hide_3d) continue;
    const low = Number(feature.properties.render_min_height) || 0;
    const tagged = Number(feature.properties.render_height) || 0;
    for (const polygon of classifyRings(feature.loadGeometry())) {
      const outline = polygon[0].map((p) => [p.x * scale - ox, p.y * scale - oz]);
      const measured = survey.length ? within(outline) : [];
      for (const r of measured) known.add(r);
      if (!mine(...outline[0])) continue;
      const rings = polygon.map((ring) => cleanRing(ring.map((p) => [p.x * scale - ox, p.y * scale - oz]))).filter((ring, i) => ring.length >= 3 && Math.abs(area2(ring)) > (i ? 30 : 24));
      if (!rings.length || Math.abs(area2(rings[0])) < 24) continue;
      const area = Math.abs(area2(rings[0])) / 2;
      const middle = rings[0].reduce((s, p) => [s[0] + p[0] / rings[0].length, s[1] + p[1] / rings[0].length], [0, 0]);
      const main = measured.filter((r) => r.kind !== KIND.tower).sort((a, b) => b.half[0] * b.half[1] - a.half[0] * a.half[1])[0];
      const tower = measured.some((r) => r.kind === KIND.tower);
      const base = Math.min(...rings[0].map((p) => ground(p[0], p[1]))) + low;
      const [r, , b] = colorAt(middle[0], middle[1]);
      let roof = main && !low ? surveyedRoof(main) : undefined;
      const guessed = roof === undefined;
      if (guessed) roof = area < 220 || (r > b * 1.18 && area < 9000) ? {} : null;
      // The map marks unknown heights as 5 m.
      const noted = tagged > 0 && tagged !== 5 ? Math.min(tagged, 240) : area > 600 ? 7 + random() * 5 : 3.6 + random() * 3;
      let height = main && !low ? main.height : noted - low;
      if (guessed && roof && height > 6) height -= Math.min(3, height * 0.2); // the number means the top or the middle of the roof
      height = Math.max(2.3, height);
      const seed = Math.floor(random() * 255) / 255;
      const half = main?.half ?? [Math.sqrt(area) / 2, Math.sqrt(area) / 2];
      const look = { seed, ...chooseStyle({ height: height + (roof?.rise ?? 0) / 2, area, half, pitched: Boolean(roof), tower, color: readColor(feature.properties.colour), seed }) };
      addBuilding(mesh, rings, base, height, size, look, roof);
      for (const t of measured) if (t.kind === KIND.tower) addTower(mesh, corners(t), base, t.height, t.rise, size, look);
    }
  }
  // Surveyed, but nobody has drawn them on the map.
  for (const r of survey) {
    if (known.has(r) || r.kind === KIND.tower || !mine(r.x, r.z)) continue;
    const seed = Math.floor(random() * 255) / 255;
    const area = r.half[0] * r.half[1] * 4;
    const roof = surveyedRoof(r) ?? (r.kind === KIND.block && area < 200 ? {} : null);
    addBuilding(mesh, [corners(r)], ground(r.x, r.z), r.height, size, { seed, ...chooseStyle({ height: r.height, area, half: r.half, pitched: Boolean(roof), seed }) }, roof);
  }
}
