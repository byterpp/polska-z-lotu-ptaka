import test from 'node:test';
import assert from 'node:assert/strict';
import { MeshoptEncoder } from 'meshoptimizer';
import { packMesh, unpackMesh } from '../src/tiles/facades.js';
import { coarsest, deviation } from '../src/core/relief.js';
import { nearest, readAddresses } from '../src/core/search.js';
import { fromPl1992, fromPl2000 } from '../narzedzia/pl1992.js';
import { readObj } from '../narzedzia/sciany.js';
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
