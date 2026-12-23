// Cities with surveyed 3D models: a compact file of buildings and turning it into meshes.
import earcut from 'earcut';
import { WALL, BRICK, ROOF, addBuilding, cleanRing, area2 } from './buildings.js';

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
function addSurveyed(mesh, building, dx, dz, size, seed, brick) {
  const wall = brick ? BRICK : WALL;
  let base = Infinity;
  for (const s of building.surfaces) if (!s.roof) for (const p of s.rings[0]) base = Math.min(base, p[1]);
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
    const along = Math.hypot(n[0], n[2]) || 1;
    const data = (p) => (roof ? [(p[0] + dx) / size, (p[2] + dz) / size, ROOF, seed] : [(p[0] * -n[2] + p[2] * n[0]) / along, p[1] - base, wall, seed]);
    const move = (p) => [p[0] + dx, p[1], p[2] + dz];
    for (let i = 0; i < index.length; i += 3) {
      const [a, b, c] = [points[index[i]], points[index[i + 1]], points[index[i + 2]]];
      mesh.facing(out, move(a), move(b), move(c), data(a), data(b), data(c));
    }
  }
}

/** Walls up to the eaves and a spire above them. */
function addTower(mesh, ring, ground, b, size, seed, brick) {
  addBuilding(mesh, [ring], ground + b.bottom, b.eaves - b.bottom, size, seed, false, brick);
  if (b.top - b.eaves < 0.5) return;
  const tip = [ring.reduce((s, p) => s + p[0], 0) / ring.length, ground + b.top, ring.reduce((s, p) => s + p[1], 0) / ring.length];
  const data = (p) => [p[0] / size, p[2] / size, ROOF, seed];
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length];
    const [a, c] = [[p[0], ground + b.eaves, p[1]], [q[0], ground + b.eaves, q[1]]];
    mesh.facing([(a[0] + c[0]) / 2 - tip[0], 0.1, (a[2] + c[2]) / 2 - tip[2]], a, c, tip, data(a), data(c), data(tip));
  });
}

/**
 * Buildings of a city that start inside a tile. `offset` is the middle of the city in the tile, in metres.
 * `brick` lists circles [x, z, radius] around the middle where walls are of brick.
 */
export function cityMesh(mesh, buildings, { offset, scale, size, colorAt, random, ground, brick = [] }) {
  for (const b of buildings) {
    const x = b.x * scale + offset.x;
    const z = b.z * scale + offset.z;
    if (x < 0 || z < 0 || x >= size || z >= size) continue;
    const seed = Math.floor(random() * 255) / 255;
    const isBrick = brick.some(([bx, bz, r]) => Math.hypot(b.x - bx, b.z - bz) < r);
    if (b.surfaces) { addSurveyed(mesh, b, offset.x, offset.z, size, seed, isBrick); continue; }
    if (b.tower) {
      const ring = cleanRing(b.tower[0].map((p) => [p[0] * scale + offset.x, p[1] * scale + offset.z]), 0.05);
      if (ring.length >= 3) addTower(mesh, ring, ground(x, z), b, size, seed, isBrick);
      continue;
    }
    const rings = b.outline.map((ring) => cleanRing(ring.map((p) => [p[0] * scale + offset.x, p[1] * scale + offset.z]))).filter((ring) => ring.length >= 3 && Math.abs(area2(ring)) > 16);
    if (!rings.length) continue;
    const footprint = Math.abs(area2(rings[0])) / 2;
    const height = Math.max(2.4, b.top - b.base);
    const middle = rings[0].reduce((s, p) => [s[0] + p[0] / rings[0].length, s[1] + p[1] / rings[0].length], [0, 0]);
    const [r, , blue] = colorAt(...middle);
    const pitched = footprint < 220 || (r > blue * 1.18 && footprint < 9000);
    // The survey gives the middle of the roof, so the eaves lie lower and the ridge higher.
    addBuilding(mesh, rings, b.base, pitched ? Math.max(2.2, height - Math.min(2.2, height * 0.2)) : height, size, seed, pitched, isBrick);
  }
}
