import test from 'node:test';
import assert from 'node:assert/strict';
import { wetGeometry } from '../src/render/terrain.js';
import { groundGeometry } from '../src/render/surface.js';
import { BALL, growPlants } from '../src/render/flora.js';
import { groundPatterns } from '../src/render/detail.js';
import { SPECIES, SPECIES_COUNT, plantTrees, stand } from '../src/tiles/trees.js';
import { seeded } from '../src/core/random.js';

test('every kind of plant has a model that fits into its picture', () => {
  const models = growPlants();
  assert.equal(models.length, SPECIES_COUNT);
  models.forEach((g, n) => {
    const p = g.attributes.position.array;
    const triangles = g.index.count / 3;
    assert.ok(triangles > 10 && triangles < 700, `${n}: ${triangles} triangles`);
    for (let i = 0; i < p.length; i += 3) assert.ok(Math.hypot(p[i], p[i + 1] - 0.5, p[i + 2]) < BALL, `${n} sticks out`);
    const normals = g.attributes.normal.array;
    for (let i = 0; i < normals.length; i += 3) assert.ok(Math.abs(Math.hypot(normals[i], normals[i + 1], normals[i + 2]) - 1) < 1e-3);
    if (n < SPECIES.bush[0]) assert.ok(Math.max(...p.filter((_, i) => i % 3 === 1)) > 0.85, `${n} is too low`);
  });
});

test('ground patterns are grey on average and repeat without a seam', () => {
  const n = 64;
  const d = groundPatterns(n);
  for (let c = 0; c < 4; c++) {
    let [sum, seam, inside] = [0, 0, 0];
    for (let j = 0; j < n; j++) {
      const at = (i) => d[(j * n + ((i + n) % n)) * 4 + c];
      for (let i = 0; i < n; i++) sum += at(i);
      seam += Math.abs(at(0) - at(-1));
      inside += Math.abs(at(n / 2) - at(n / 2 - 1));
    }
    assert.ok(Math.abs(sum / n / n - 128) < 4, `channel ${c}`);
    assert.ok(seam < inside * 1.8 + n * 4, `channel ${c}: seam ${seam}, inside ${inside}`);
  }
});

test('bushes and tall grass grow along the edge of a wood only', () => {
  const { place, kind } = plantTrees({
    size: 400, spacing: 5, random: seeded(4), ground: () => 200, forestAt: (x) => (x < 200 ? 1 : 0), waterAt: () => 0,
    photoAt: () => [120, 140, 90], colorAt: () => [120, 140, 90],
  });
  const low = [...kind].flatMap((k, i) => (k >= SPECIES.bush[0] ? [place[i * 4]] : []));
  assert.ok(low.length > 40);
  assert.ok(low.every((x) => Math.abs(x - 200) < 10));
});

test('stands of trees do not break at borders of tiles', () => {
  for (let i = 0; i < 50; i++) assert.ok(Math.abs(stand(i * 1.37, 5.2) - stand(i * 1.37 + 0.002, 5.2)) < 0.01);
});

test('water is drawn only where the tile has any', () => {
  const ground = groundGeometry(128, 2);
  const wet = new Uint8Array(256);
  wet[5 * 16 + 3] = 1; // the square from (24, 40) to (32, 48)
  const { index, attributes } = wetGeometry(ground, wet);
  const p = attributes.position.array;
  let area = 0;
  for (let t = 0; t < index.count; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => index.array[t + k] * 3);
    area += Math.abs((p[b] - p[a]) * (p[c + 1] - p[a + 1]) - (p[c] - p[a]) * (p[b + 1] - p[a + 1])) / 2;
    for (const v of [a, b, c]) assert.ok(p[v] >= 22 && p[v] <= 34 && p[v + 1] >= 38 && p[v + 1] <= 50);
  }
  assert.ok(area >= 64, `${area}`);
});
