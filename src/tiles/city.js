// Cities with surveyed 3D models: a compact file of buildings and turning it into meshes.
import earcut from 'earcut';
import { addBuilding, addRoofThings, addTower, cleanRing, area2, placeSeed, roofOver, wallCode } from './buildings.js';
import { COVER, ROOF, STYLE, chooseStyle, roofLook } from './style.js';

// Everything is 16-bit integers; coordinates are decimetres from the middle of the city, heights above sea level.
//   file:     number of buildings (two values: low 15 bits, rest), buildings
//   surveyed: number of surfaces, then for each: rings * 2 + (1 = roof), rings
//   block:    -rings, height of the top, height of the ground, rings (x, z only)
//   tower:    -100 - rings, then top, eaves and bottom above the ground, rings (x, z only); a spire from eaves to top
//   ring:     number of points, points

const dm = (v) => Math.max(-32768, Math.min(32767, Math.round(v * 10)));

export function packCity(buildings) {
  const out = [buildings.length & 0x7fff, buildings.length >> 15];
  for (const b of buildings) {
    if (b.tower) {
      out.push(-100 - b.tower.length, dm(b.top), dm(b.eaves), dm(b.bottom));
      for (const ring of b.tower) out.push(ring.length, ...ring.flatMap((p) => p.map(dm)));
    } else if (b.outline) {
      out.push(-b.outline.length, dm(b.top), dm(b.outline[0][0][1]));
      for (const ring of b.outline) out.push(ring.length, ...ring.flatMap((p) => [dm(p[0]), dm(p[2])]));
    } else {
      out.push(b.surfaces.length);
      for (const s of b.surfaces) {
        out.push(s.rings.length * 2 + (s.roof ? 1 : 0));
        for (const ring of s.rings) out.push(ring.length, ...ring.flatMap((p) => p.map(dm)));
      }
    }
  }
  return new Int16Array(out);
}

export function unpackCity(data) {
  let at = 0;
  const next = () => data[at++];
  const metres = () => data[at++] / 10;
  const count = next() + next() * 32768;
  const buildings = [];
  for (let i = 0; i < count; i++) {
    const n = next();
    if (n <= -100) {
      const [top, eaves, bottom] = [metres(), metres(), metres()];
      const tower = Array.from({ length: -100 - n }, () => Array.from({ length: next() }, () => [metres(), metres()]));
      buildings.push({ tower, top, eaves, bottom, x: tower[0][0][0], z: tower[0][0][1] });
    } else if (n < 0) {
      const [top, base] = [metres(), metres()];
      const outline = Array.from({ length: -n }, () => Array.from({ length: next() }, () => [metres(), metres()]));
      buildings.push({ outline, top, base, x: outline[0][0][0], z: outline[0][0][1] });
    } else {
      const surfaces = Array.from({ length: n }, () => {
        const head = next();
        return { roof: (head & 1) === 1, rings: Array.from({ length: head >> 1 }, () => Array.from({ length: next() }, () => [metres(), metres(), metres()])) };
      });
      const first = surfaces[0]?.rings[0][0] ?? [0, 0, 0];
      buildings.push({ surfaces, x: first[0], z: first[2] });
    }
  }
  return buildings;
}

/** Normal of a polygon in space (Newell's method), not normalised. */
export function polygonNormal(ring) {
  const n = [0, 0, 0];
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = [ring[j], ring[i]];
    n[0] += (a[1] - b[1]) * (a[2] + b[2]);
    n[1] += (a[2] - b[2]) * (a[0] + b[0]);
    n[2] += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return n;
}

/** Adds one surveyed building, moved by (dx, dz) into the tile. */
function addSurveyed(mesh, building, dx, dz, size, seed, brick, colorAt) {
  let base = Infinity;
  let top = -Infinity;
  let area = 0;
  let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity];
  let sloped = 0;
  const samples = [];
  for (const s of building.surfaces) {
    if (!s.roof) { for (const p of s.rings[0]) base = Math.min(base, p[1]); continue; }
    const n = polygonNormal(s.rings[0]);
    area += Math.abs(n[1]) / 2;
    if (Math.hypot(n[0], n[2]) > Math.abs(n[1]) * 0.2) sloped += Math.abs(n[1]) / 2;
    const ring = s.rings[0];
    if (Math.abs(n[1]) > 12) for (const t of [0.25, 0.5, 0.75]) { const [a, b] = [ring[0], ring[ring.length >> 1]]; samples.push(colorAt(a[0] + (b[0] - a[0]) * t + dx, a[2] + (b[2] - a[2]) * t + dz)); }
    for (const p of ring) { top = Math.max(top, p[1]); x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[2]); z1 = Math.max(z1, p[2]); }
  }
  const half = [Math.max(x1 - x0, z1 - z0) / 2, Math.min(x1 - x0, z1 - z0) / 2];
  const { style: wall, color } = chooseStyle({ height: (top - base) * 0.85, area, half, pitched: sloped > area * 0.4, tower: top - base > 32 && area < 3000 && half[0] < half[1] * 4 && sloped > area * 0.3, brick, seed });
  const cover = samples.length ? roofLook(samples, seed) : { color: [120, 112, 104], cover: COVER.dark };
  for (const s of building.surfaces) {
    const outer = s.rings[0];
    let n = polygonNormal(outer);
    const length = Math.hypot(...n);
    if (length < 0.02) continue;
    n = n.map((v) => v / length);
    // Triangulate on the plane the polygon faces most.
    const [u, v] = Math.abs(n[1]) > 0.5 ? [0, 2] : Math.abs(n[0]) > Math.abs(n[2]) ? [2, 1] : [0, 1];
    const points = s.rings.flat();
    const holes = [];
    let count = 0;
    for (const ring of s.rings) { if (count) holes.push(count); count += ring.length; }
    const index = earcut(points.flatMap((p) => [p[u], p[v]]), holes.length ? holes : undefined);
    const roof = s.roof;
    // Roofs always face up; walls keep the direction given by the survey (counter-clockwise from outside).
    // Local z points south, so the survey's order of points is mirrored: hence the minus.
    const out = roof ? (n[1] < 0 ? n.map((q) => -q) : n) : n.map((q) => -q);
    mesh.paint = roof ? cover.color : color;
    const flat = Math.hypot(n[0], n[2]) || 1;
    const along = (p) => (p[0] * -n[2] + p[2] * n[0]) / flat;
    const ends = outer.map(along);
    const from = Math.min(...ends);
    const long = Math.max(...ends) - from;
    // Floors end at the lowest upper corner: above it lies a gable.
    const [low, high] = [Math.min(...outer.map((p) => p[1])), Math.max(...outer.map((p) => p[1]))];
    const eaves = Math.min(...outer.map((p) => p[1]).filter((y) => y > low + (high - low) * 0.4));
    const code = wallCode(wall, eaves - base, long, seed, long < 1.6 || (wall === STYLE.tenement && high > eaves + 1 && seed < 0.6));
    const data = (p) => (roof ? [(p[0] + dx) / size, (p[2] + dz) / size, ROOF + 10 * cover.cover, seed] : [along(p) - from, p[1] - base, ...code]);
    const move = (p) => [p[0] + dx, p[1], p[2] + dz];
    for (let i = 0; i < index.length; i += 3) {
      const [a, b, c] = [points[index[i]], points[index[i + 1]], points[index[i + 2]]];
      mesh.facing(out, move(a), move(b), move(c), data(a), data(b), data(c));
    }
  }
}

/**
 * Buildings of a city that start inside a tile. `offset` is the middle of the city in the tile, in metres.
 * `brick` lists circles [x, z, radius] around the middle where walls are of brick.
 */
export function cityMesh(mesh, buildings, { offset, scale, size, colorAt, ground, brick = [], fine = false }) {
  for (const b of buildings) {
    const x = b.x * scale + offset.x;
    const z = b.z * scale + offset.z;
    if (x < 0 || z < 0 || x >= size || z >= size) continue;
    const seed = placeSeed(b.x, b.z);
    const isBrick = brick.some(([bx, bz, r]) => Math.hypot(b.x - bx, b.z - bz) < r);
    if (b.surfaces) { addSurveyed(mesh, b, offset.x, offset.z, size, seed, isBrick, colorAt); continue; }
    if (b.tower) {
      const ring = cleanRing(b.tower[0].map((p) => [p[0] * scale + offset.x, p[1] * scale + offset.z]), 0.05);
      if (ring.length >= 3) addTower(mesh, ring, ground(x, z) + b.bottom, b.eaves - b.bottom, b.top - b.eaves, size, { seed, ...chooseStyle({ height: b.top, area: 100, half: [5, 5], pitched: true, tower: true, brick: isBrick, seed }) });
      continue;
    }
    const rings = b.outline.map((ring) => cleanRing(ring.map((p) => [p[0] * scale + offset.x, p[1] * scale + offset.z]))).filter((ring) => ring.length >= 3 && Math.abs(area2(ring)) > 16);
    if (!rings.length) continue;
    const footprint = Math.abs(area2(rings[0])) / 2;
    const height = Math.max(2.4, b.top - b.base);
    const roof = roofOver(rings, colorAt, seed);
    const pitched = footprint < 220 || (roof.cover === COVER.clay && footprint < 9000);
    // The survey gives the middle of the roof, so the eaves lie lower and the ridge higher.
    const look = { seed, ...chooseStyle({ height, area: footprint, half: [Math.sqrt(footprint) / 2, Math.sqrt(footprint) / 2], pitched, brick: isBrick, seed }), roof };
    const top = addBuilding(mesh, rings, b.base, pitched ? Math.max(2.2, height - Math.min(2.2, height * 0.2)) : height, size, look, pitched ? {} : null);
    if (fine) addRoofThings(mesh, rings, top, size, look, footprint);
  }
}
