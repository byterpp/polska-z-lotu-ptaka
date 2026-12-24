import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Mesh, addBuilding, addRoofThings, area2, cleanRing, insetRing, placeSeed, wallCode } from '../src/tiles/buildings.js';
import { COVER, ROOF, STYLE, roofLook } from '../src/tiles/style.js';
import { cityMesh, packCity, polygonNormal, unpackCity } from '../src/tiles/city.js';
import { chooseSpecies, looksLikeCrown, plantTrees } from '../src/tiles/trees.js';
import { seeded } from '../src/core/random.js';
import CITIES from '../src/data/cities.json' with { type: 'json' };

const square = (s, x = 0, z = 0) => [[x, z], [x + s, z], [x + s, z + s], [x, z + s]];

/** Volume enclosed by the triangles (divergence theorem): right only if every face points outwards. */
function volume({ position }) {
  let sum = 0;
  for (let i = 0; i < position.length; i += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = position.slice(i, i + 9);
    sum += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
  }
  return sum / 6;
}
/** The bottom is left open, so it is added here before measuring; walls start 2 m under the ground. */
function closed(rings, base, mesh) {
  const bottom = new Mesh();
  const [a, b, c, d] = rings[0].map((p) => [p[0], base - 2, p[1]]);
  bottom.facing([0, -1, 0], a, b, c, [], [], []);
  bottom.facing([0, -1, 0], a, c, d, [], [], []);
  return { position: [...mesh.position, ...bottom.position] };
}

test('outlines are cleaned of repeated and needless points', () => {
  const ring = cleanRing([[0, 0], [5, 0], [5.01, 0], [10, 0], [10, 10], [0, 10], [0, 5]]);
  assert.equal(ring.length, 4);
  assert.equal(Math.abs(area2(ring)) / 2, 100);
});

test('walls move inwards by an even distance, for both directions of drawing', () => {
  for (const ring of [square(20), square(20).reverse()]) {
    const inner = insetRing(ring, 3);
    assert.ok(Math.abs(Math.abs(area2(inner)) / 2 - 14 * 14) < 1e-9);
  }
  assert.equal(insetRing(square(5), 3), null, 'too narrow');
});

test('a flat house is a closed box facing outwards', () => {
  for (const ring of [square(10), square(10).reverse()]) {
    const mesh = new Mesh();
    addBuilding(mesh, [ring], 100, 8, 400, { seed: 0.5 });
    assert.ok(Math.abs(volume(closed([ring], 100, mesh)) - 10 * 10 * 10) < 1e-6);
  }
});

test('a small house gets a gable roof', () => {
  const ring = [[0, 0], [12, 0], [12, 8], [0, 8]];
  const mesh = new Mesh();
  addBuilding(mesh, [ring], 0, 5, 400, { seed: 0.5 }, {});
  const ridge = 8 * 0.42;
  assert.ok(Math.abs(Math.max(...mesh.position.filter((_, i) => i % 3 === 1)) - (5 + ridge)) < 1e-9);
  assert.ok(Math.abs(volume(closed([ring], 0, mesh)) - (12 * 8 * 7 + (12 * 8 * ridge) / 2)) < 1e-6);
});

test('a courtyard stays open to the sky', () => {
  const rings = [square(40), square(16, 12, 12).reverse()];
  const mesh = new Mesh();
  addBuilding(mesh, rings, 0, 10, 400, { seed: 0.5 });
  let roof = 0;
  for (let i = 0; i < mesh.position.length; i += 9) {
    if (mesh.data[(i / 3) * 4 + 2] % 10 !== ROOF) continue;
    const [ax, , az, bx, , bz, cx, , cz] = mesh.position.slice(i, i + 9);
    roof += Math.abs((bx - ax) * (cz - az) - (bz - az) * (cx - ax)) / 2;
  }
  assert.ok(Math.abs(roof - (1600 - 256)) < 1e-6);
});

test('a packed city comes back the same to a decimetre', () => {
  const surveyed = { surfaces: [{ roof: true, rings: [[[0, 212.3, 0], [9.9, 212.3, 0], [9.9, 215, 8]]] }, { roof: false, rings: [[[0, 200, 0], [9.9, 200, 0], [9.9, 212.3, 0], [0, 212.3, 0]]] }] };
  const block = { outline: [square(20, -500, 300).map(([x, z]) => [x, 3.1, z])], top: 17.4 };
  const tower = { tower: [square(6, 40, 40)], top: 82, eaves: 77, bottom: 20 };
  const [a, b, c] = unpackCity(packCity([surveyed, block, tower]));
  assert.deepEqual(a.surfaces, surveyed.surfaces);
  assert.deepEqual([b.top, b.base, b.outline[0]], [17.4, 3.1, square(20, -500, 300)]);
  assert.deepEqual([c.top, c.eaves, c.bottom, c.tower[0]], [82, 77, 20, square(6, 40, 40)]);
});

test('each building of a city lands in exactly one tile', () => {
  const buildings = unpackCity(packCity(Array.from({ length: 50 }, (_, i) => ({ outline: [square(12, i * 37 - 900, (i * 91) % 1500 - 700).map(([x, z]) => [x, 0, z])], top: 9 }))));
  const count = (offset) => { const mesh = new Mesh(); cityMesh(mesh, buildings, { offset, scale: 1, size: 1000, colorAt: () => [90, 90, 90], random: seeded(1), ground: () => 0 }); return mesh.position.length; };
  const whole = new Mesh();
  cityMesh(whole, buildings, { offset: { x: 1000, z: 1000 }, scale: 1, size: 2000, colorAt: () => [90, 90, 90], random: seeded(1), ground: () => 0 });
  assert.equal(count({ x: 1000, z: 1000 }) + count({ x: 0, z: 1000 }) + count({ x: 1000, z: 0 }) + count({ x: 0, z: 0 }), whole.position.length);
});

test('city files: Wawel and Malbork castle are really there', () => {
  const tallest = {};
  for (const city of CITIES) {
    const file = fs.readFileSync(new URL(`../public/budynki/${city.id}.bin`, import.meta.url));
    const buildings = unpackCity(new Int16Array(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength)));
    assert.ok(buildings.length > 500, city.id);
    assert.ok(buildings.every((b) => Math.hypot(b.x, b.z) < city.radius + 60), city.id);
    tallest[city.id] = Math.max(...buildings.map((b) => b.tower ? b.top : b.outline ? b.top - b.base : (() => { const ys = b.surfaces.flatMap((s) => s.rings[0].map((p) => p[1])); return Math.max(...ys) - Math.min(...ys); })()));
    const mesh = new Mesh();
    cityMesh(mesh, buildings, { offset: { x: 200, z: 200 }, scale: 1, size: 400, colorAt: () => [150, 90, 70], random: seeded(1), ground: () => 0, brick: city.brick });
    assert.ok(mesh.position.length > 3000 && mesh.position.every(Number.isFinite), city.id);
    if (city.id === 'malbork') assert.ok(mesh.data.filter((v, i) => i % 4 === 2 && v % 10 === STYLE.brick).length > 500, 'the castle is of brick');
  }
  assert.ok(tallest.krakow > 60 && tallest.gdansk > 80 && tallest.malbork > 60, JSON.stringify(tallest));
});

test('a wall tells the shader its kind, height, length and whether it is blank', () => {
  for (const seed of [0, 0.5, 250 / 255]) {
    const [z, w] = wallCode(STYLE.tenement, 17.3, 84.26, seed);
    assert.equal(z % 10, STYLE.tenement);
    assert.ok(Math.abs(Math.floor(z / 10) / 4 - 17.3) <= 0.125);
    assert.equal(Math.floor(Math.fround(w)), 843);
    assert.ok(Math.abs(((Math.fround(w) % 1) - 0.02) / 0.96 - seed) < 1e-3);
    assert.equal(wallCode(STYLE.tenement, 17.3, 84.26, seed, true)[1], -w);
  }
});

test('the colour of a roof ignores shade and leans towards real materials', () => {
  const tiles = [[150, 90, 70], [146, 88, 72], [152, 95, 74], [20, 30, 45], [22, 30, 40], [250, 250, 250]];
  const clay = roofLook(tiles);
  assert.equal(clay.cover, COVER.clay);
  assert.ok(clay.color[0] > clay.color[1] * 1.2 && clay.color[0] > 90);
  const felt = roofLook([[90, 104, 84], [88, 100, 82], [92, 104, 86]]);
  assert.notEqual(felt.cover, COVER.clay);
  assert.ok(Math.max(...felt.color) - Math.min(...felt.color) < 14, 'green of the trees around is taken out');
});

test('chimneys stand on the ridge, and houses look the same every time', () => {
  const ring = [[0, 0], [24, 0], [24, 10], [0, 10]];
  const build = () => {
    const mesh = new Mesh();
    const look = { seed: placeSeed(12, 34), style: STYLE.tenement };
    const top = addBuilding(mesh, [ring], 0, 9, 400, look, {});
    const before = mesh.position.length;
    addRoofThings(mesh, [ring], top, 400, look, 240);
    return { mesh, top, before };
  };
  const { mesh, top, before } = build();
  assert.deepEqual(mesh.position, build().mesh.position);
  const added = mesh.position.slice(before);
  assert.ok(added.length > 0);
  for (let i = 0; i < added.length; i += 3) assert.ok(added[i] > -1 && added[i] < 25 && Math.abs(added[i + 2] - 5) < 2 && added[i + 1] > top.y - 2 && added[i + 1] < top.y + 2);
  for (let i = 0; i < 100; i++) assert.ok(placeSeed(i * 7, i * 13) >= 0 && placeSeed(i * 7, i * 13) < 1);
});

test('surveyed roofs face up', () => {
  assert.ok(polygonNormal([[0, 0, 0], [0, 0, 5], [5, 0, 5], [5, 0, 0]])[1] > 0);
  assert.ok(polygonNormal([[0, 0, 0], [5, 0, 0], [5, 0, 5], [0, 0, 5]])[1] < 0);
});

test('trees grow in forests, not in water, and always in the same places', () => {
  assert.ok(looksLikeCrown(48, 66, 40));
  assert.ok(!looksLikeCrown(110, 135, 80), 'a meadow');
  assert.ok(!looksLikeCrown(120, 118, 115), 'a street');
  const plant = () => plantTrees({
    size: 400, spacing: 8, random: seeded(9), ground: () => 600, forestAt: (x) => (x < 200 ? 1 : 0), waterAt: (x, z) => (z > 300 ? 1 : 0),
    photoAt: () => [120, 120, 120], colorAt: () => [50, 70, 45],
  });
  const all = plant();
  assert.deepEqual(all, plant());
  const { place, kind } = all;
  for (let i = 0; i < place.length; i += 4) assert.ok(place[i] < 210 && place[i + 2] <= 300 && place[i + 3] > 2 && place[i + 3] < 30);
  const density = kind.length / (200 * 300 / 64);
  assert.ok(density > 0.5 && density < 0.75, `density ${density}`);
  // Any first part is an even, thinner wood, not one half of it.
  const half = Array.from({ length: kind.length >> 1 }, (_, i) => place[i * 4 + 2]);
  assert.ok(Math.abs(half.reduce((a, b) => a + b) / half.length - 150) < 15);
});

test('mountains grow spruce, lowlands pine and broadleaf trees', () => {
  const count = (y) => {
    const out = {};
    const random = seeded(3);
    for (let i = 0; i < 4000; i++) { const name = chooseSpecies({ y, forest: true, dark: false, kind: random(), roll: random() }); out[name] = (out[name] ?? 0) + 1 / 4000; }
    return out;
  };
  const [low, high] = [count(120), count(1100)];
  assert.ok(high.spruce > 0.9 && low.spruce < 0.1, JSON.stringify({ low, high }));
  assert.ok(low.pine > 0.25 && low.broad > 0.25 && low.birch > 0.05, JSON.stringify(low));
});
