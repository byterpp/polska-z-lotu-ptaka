import test from 'node:test';
import assert from 'node:assert/strict';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { chooseLevels, covered, packMesh, unpackMesh } from '../src/tiles/facades.js';
import { coarsest, deviation } from '../src/core/relief.js';
import { nearest, readAddresses } from '../src/core/search.js';
import { fromPl1992, fromPl2000 } from '../narzedzia/pl1992.js';
import { capHoles, lighter, readObj, shadowOf, simplifyTogether, tidy } from '../narzedzia/sciany.js';
import { CENTRES, PLACES, parseHash } from '../src/core/places.js';

test('a model of walls survives packing and loses unused vertices', async () => {
  await MeshoptEncoder.ready;
  const part = { position: new Float32Array([0, 200, 0, 99, 99, 99, 100, 210, 0, 0, 200, -50]), uv: new Float32Array([0, 0, 9, 9, 1, 0, 0, 1]), index: new Uint32Array([0, 2, 3]) };
  const { buffer, box } = packMesh([part, part], MeshoptEncoder);
  assert.deepEqual(box, [0, 200, -50, 100, 10, 50]);
  const back = await unpackMesh(buffer.buffer);
  assert.equal(back.parts.length, 2);
  for (const p of back.parts) {
    assert.equal(p.position.length, 9);
    const at = (i) => [...[0, 1, 2].map((k) => Math.round(back.box[k] + (p.position[i * 3 + k] / 65535) * back.box[3 + k])), Math.round(p.uv[i * 2] / 65535), Math.round(p.uv[i * 2 + 1] / 65535)].join();
    const seen = [...p.index].map(at);
    // The same triangle facing the same way; which corner comes first does not matter.
    const turn = seen.indexOf('0,200,0,0,0');
    assert.deepEqual([0, 1, 2].map((k) => seen[(turn + k) % 3]), ['0,200,0,0,0', '100,210,0,1,0', '0,200,-50,0,1']);
  }
});

test('OBJ files are read with negative and scientific numbers, materials and quads', () => {
  const o = readObj(Buffer.from('v 1.5 -2 3e-1\nv 0 0 0\nv 1 0 0\nv 1 1 0\nvt 0.25 0.75\nvn 0 0 1\nusemtl tex-0\nf 1/1 2/1 3/1\nusemtl tex-1\nf 1/1/1 2/1/1 3/1/1 4/1/1\n'));
  assert.deepEqual(o.position.slice(0, 3).map((v) => Math.round(v * 1e6) / 1e6), [1.5, -2, 0.3]);
  assert.deepEqual(o.uv, [0.25, 0.75]);
  assert.deepEqual(o.parts.get('tex-0'), [0, 0, 1, 0, 2, 0]);
  assert.deepEqual(o.parts.get('tex-1'), [0, 0, 1, 0, 2, 0, 0, 0, 2, 0, 3, 0]);
});

test('both Polish grids point to the same spot', () => {
  // Corner of a sheet near the market square in Kraków, in both systems.
  const a = fromPl2000(7423847, 5547804);
  assert.ok(Math.abs(a.lon - 19.937) < 0.02 && Math.abs(a.lat - 50.062) < 0.02, JSON.stringify(a));
  const middle = fromPl2000(7500000, 5700000);
  assert.ok(Math.abs(middle.lon - 21) < 1e-9);
  assert.ok(Math.abs(fromPl1992(500000, 300000).lon - 19) < 1e-9);
});

test('flat ground gets a coarse grid, broken ground a full one', () => {
  const make = (f) => Float32Array.from({ length: 129 * 129 }, (_, i) => f(i % 129, Math.floor(i / 129)));
  const steps = [1, 2, 4, 8];
  assert.equal(coarsest(make((x, y) => 100 + x * 0.5 - y * 0.2), 129, 1000, steps), 8);
  assert.equal(coarsest(make((x) => (x % 2) * 30), 129, 1000, steps), 1);
  assert.ok(Math.abs(deviation(make((x) => (x === 65 ? 4 : 0)), 129, 2) - 4) < 1e-6);
});

test('addresses of the state register become places', () => {
  const found = readAddresses({ results: { 1: { city: 'Namysłów', street: 'Rynek', number: '1', jednostka: '{Polska,opolskie,namysłowski,Namysłów}', x: '17.718', y: '51.0769' }, 2: { city: 'Nigdzie', x: '0', y: '0' } } });
  assert.deepEqual(found.map((f) => [f.name, f.region, f.kind]), [['Rynek 1, Namysłów', 'opolskie', 'adres']]);
  assert.deepEqual(readAddresses({ results: null }), []);
});

test('the nearest town names a point', () => {
  const [p, km] = nearest([{ name: 'Opole', lon: 17.92, lat: 50.67 }, { name: 'Tychy', lon: 18.98, lat: 50.12 }], 18.9, 50.1);
  assert.equal(p.name, 'Tychy');
  assert.ok(km > 5 && km < 7);
});

test('photographed centres have links of their own', () => {
  assert.ok(CENTRES.length >= 1);
  const ids = [...PLACES, ...CENTRES].map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(parseHash(`#${CENTRES[0].id}/wschod`).place.id, CENTRES[0].id);
});

/** A bumpy square of n x n fields of a metre, seen from above; `keep` picks fields. */
const field = (n, keep = () => true, bump = 0.05) => {
  const part = { position: [], uv: [], index: [] };
  for (let z = 0; z <= n; z++) for (let x = 0; x <= n; x++) { part.position.push(x, bump * Math.sin(x * 3 + z * 5), z); part.uv.push(x / n, z / n); }
  for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) if (keep(x, z)) { const a = z * (n + 1) + x; part.index.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2); }
  return tidy({ position: new Float32Array(part.position), uv: new Float32Array(part.uv), index: new Uint32Array(part.index) });
};
/** Area seen from above, and the number of edges with one side only, over all parts. */
const survey = (parts) => {
  const edges = new Map();
  let area = 0;
  for (const { position: p, index } of parts) for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => index[t + k] * 3);
    area += ((p[b + 2] - p[a + 2]) * (p[c] - p[a]) - (p[b] - p[a]) * (p[c + 2] - p[a + 2])) / 2;
    const names = [a, b, c].map((i) => `${p[i]},${p[i + 2]}`);
    for (let k = 0; k < 3; k++) { const e = [names[k], names[(k + 1) % 3]].sort().join('|'); edges.set(e, (edges.get(e) ?? 0) + 1); }
  }
  return { area, open: [...edges.keys()].filter((e) => edges.get(e) === 1) };
};

test('a small patch with another picture leaves no hole when a sheet is simplified', async () => {
  await MeshoptSimplifier.ready;
  const patch = (x, z) => x >= 9 && x < 11 && z >= 9 && z < 11;
  const parts = [field(20, (x, z) => !patch(x, z)), field(20, patch)];
  const check = (flags) => {
    const left = simplifyTogether(parts, 0.05, 0.6, 1.2, flags);
    const now = parts.map((p, k) => ({ ...p, index: left[k] }));
    assert.ok(left[0].length < parts[0].index.length / 3, `${left[0].length} left`);
    const { area, open } = survey(now);
    assert.ok(Math.abs(area - 400) < 1, `area ${area}`);
    const inside = open.filter((e) => e.split('|').every((v) => v.split(',').every((c) => c > 1 && c < 19)));
    assert.deepEqual(inside, []);
  };
  check(['Prune']);
  check(['Prune', 'Permissive']);
});

test('holes get a cap just below the surface, outlines and loose scraps do not', () => {
  const holed = field(20, (x, z) => !(x >= 5 && x < 8 && z >= 5 && z < 7), 0);
  const capped = capHoles(holed);
  assert.ok(Math.abs(survey([capped]).area - 400) < 1e-3, `area ${survey([capped]).area}`);
  const added = capped.position.slice(holed.position.length);
  for (let i = 1; i < added.length; i += 3) assert.ok(Math.abs(added[i] + 0.12) < 1e-6);
  const whole = field(8, undefined, 0);
  assert.equal(capHoles(whole).index.length, whole.index.length);
  // Two holes that touch in a corner are closed as well.
  const two = field(20, (x, z) => !((x === 5 && z === 5) || (x === 6 && z === 6)), 0);
  assert.ok(Math.abs(survey([capHoles(two)]).area - 400) < 1e-3);
});

test('the shape for shadows and the light level are much lighter', () => {
  const near = [field(40)];
  const { far, shadow } = lighter(near);
  assert.ok(shadow[0].index.length < near[0].index.length / 10);
  assert.ok(far[0].index.length < near[0].index.length / 4);
  assert.ok(Math.abs(survey([shadowOf(near)]).area - 1600) < 20);
});

test('fine sheets go to what is in view, the sharpest only to strong devices', () => {
  const sheet = (distance, visible) => ({ distance, visible });
  const sheets = [sheet(0, true), sheet(30, false), sheet(200, true), sheet(100, true), sheet(600, true)];
  const levels = (sharp, detail) => { const m = chooseLevels(sheets, sharp, detail); return sheets.map((s) => m.get(s)).join(''); };
  assert.equal(levels(12, false), 'aaaab');
  assert.equal(levels(12, true), 'caacb');
  assert.equal(levels(5, true), 'caaab');
  assert.equal(levels(2, true), 'abbab');
  assert.equal(levels(0, true), 'bbbbb');
});

test('the map of models has no free strips between neighbouring sheets', () => {
  const area = { x0: -10, z0: -10, side: 420 };
  const [, right] = covered([0, 0, 0], [99.3, 9, 100], area, 256);
  const [left] = covered([99.1, 0, 0], [100, 9, 100], area, 256);
  assert.ok(left <= right);
  assert.deepEqual(covered([-50, 0, -50], [900, 9, 900], area, 256), [0, 256, 0, 256]);
});
