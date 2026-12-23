import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { MODES, PLACES, customPlace, hashOf, parseHash } from '../src/core/places.js';
import { plain, readGazetteer, search } from '../src/core/search.js';
import { inPoland } from '../src/core/geo.js';

const names = readGazetteer(JSON.parse(fs.readFileSync(new URL('../src/data/gazetteer.json', import.meta.url), 'utf8')));

test('links lead back to the same flight', () => {
  for (const place of PLACES) for (const mode of MODES) assert.deepEqual(parseHash(hashOf(place, mode)), { place, mode });
  const spot = customPlace(20.0881, 49.1795, 'Rysy');
  const back = parseHash(hashOf(spot, MODES[2]));
  assert.deepEqual([back.place.lon, back.place.lat, back.mode.id], [20.0881, 49.1795, 'snieg']);
});

test('broken links open the default flight', () => {
  for (const hash of ['', '#', '#nie-ma/takiego', '#49.1/mgla', '#99,200/mgla', '#%E0%A4%A', '#<img src=x>']) assert.equal(parseHash(hash).place, PLACES[0], hash);
  assert.equal(parseHash('#krakow/burza').mode, MODES[0]);
});

test('ready flights are in Poland and have sensible sizes', () => {
  assert.equal(new Set(PLACES.map((p) => p.id)).size, PLACES.length);
  for (const p of PLACES) assert.ok(inPoland(p.lon, p.lat) && p.radius >= 500 && p.radius <= 5000 && p.clearance >= 80, p.id);
});

test('Polish letters do not matter in search', () => {
  assert.equal(plain('  Łódź-Żółć '), 'lodz zolc');
  assert.equal(search(names, 'lodz')[0].name, 'Łódź');
  assert.equal(search(names, 'ŚNIARDWY')[0].name, 'Jezioro Śniardwy');
});

test('whole names win, then bigger places', () => {
  assert.equal(search(names, 'rysy')[0].name, 'Rysy');
  assert.equal(search(names, 'krak')[0].name, 'Kraków');
  assert.equal(search(names, 'war')[0].name, 'Warszawa');
  assert.ok(search(names, 'a').length <= 7);
  assert.deepEqual(search(names, '  '), []);
  assert.deepEqual(search(names, 'xyzxyz'), []);
});

test('the list of places is clean', () => {
  assert.ok(names.length > 4000);
  for (const p of names) assert.ok(inPoland(p.lon, p.lat) && p.name.trim() === p.name && p.key && p.region, JSON.stringify(p));
});
