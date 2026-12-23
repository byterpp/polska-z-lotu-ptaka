import test from 'node:test';
import assert from 'node:assert/strict';
import { Frame, inPoland, project, unproject } from '../src/core/geo.js';
import { fromPl1992 } from '../narzedzia/pl1992.js';

const REFERENCE = [
  [19.934, 49.251, 567950.3383, 154141.2020],
  [14.25, 53.9, 188096.9385, 681059.8486],
  [23.9, 50.8, 845118.8045, 337344.3933],
  [18.6535, 54.3495, 477484.5632, 720656.2133],
];

const close = (a, b, eps) => assert.ok(Math.abs(a - b) <= eps, `${a} should be within ${eps} of ${b}`);

test('projection there and back', () => {
  for (const [lon, lat] of [[14.1, 49], [19.93, 50.06], [24.1, 54.8], [-70, -33]]) {
    const { u, v } = project(lon, lat);
    const back = unproject(u, v);
    close(back.lon, lon, 1e-9);
    close(back.lat, lat, 1e-9);
  }
});

test('the frame measures real metres', () => {
  // Giewont to Rysy is 12.75 km along the great circle.
  const frame = new Frame(19.934, 49.251);
  const p = frame.toLocal(20.0881, 49.1795);
  const R = 6371000;
  const rad = Math.PI / 180;
  const h = Math.sin(((49.1795 - 49.251) * rad) / 2) ** 2 + Math.cos(49.251 * rad) * Math.cos(49.1795 * rad) * Math.sin(((20.0881 - 19.934) * rad) / 2) ** 2;
  close(Math.hypot(p.x, p.z), 2 * R * Math.asin(Math.sqrt(h)), 60);
  assert.ok(p.x > 0 && p.z > 0, 'east is +x, south is +z');
  const back = frame.toLonLat(p.x, p.z);
  close(back.lon, 20.0881, 1e-9);
  close(back.lat, 49.1795, 1e-9);
});

test('tiles tile the frame without gaps', () => {
  const frame = new Frame(19, 52);
  const at = frame.tileAt(0, 0, 14);
  const [x, y] = [Math.floor(at.x), Math.floor(at.y)];
  const a = frame.tileBox(14, x, y);
  const b = frame.tileBox(14, x + 1, y + 1);
  close(a.x0 + a.size, b.x0, 1e-6);
  close(a.z0 + a.size, b.z0, 1e-6);
  assert.ok(a.x0 <= 0 && a.x0 + a.size > 0 && a.z0 <= 0 && a.z0 + a.size > 0);
  const child = frame.tileBox(15, x * 2, y * 2);
  close(child.x0, a.x0, 1e-6);
  close(child.size * 2, a.size, 1e-6);
});

test('the Polish grid agrees with PROJ', () => {
  // Reference values from pyproj, EPSG:4326 to EPSG:2180.
  for (const [lon, lat, e, n] of REFERENCE) {
    const p = fromPl1992(e, n);
    close(p.lon, lon, 2e-8);
    close(p.lat, lat, 2e-8);
  }
});

test('which points are in Poland, roughly', () => {
  assert.ok(inPoland(19.9, 50));
  assert.ok(!inPoland(13.4, 52.5), 'Berlin');
  assert.ok(!inPoland(19, 47.5), 'Budapest');
});
