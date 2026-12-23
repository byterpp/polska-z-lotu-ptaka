import test from 'node:test';
import assert from 'node:assert/strict';
import { clockText, dayText, sunPosition, sunrise, sunVector } from '../src/core/sun.js';

const minutesApart = (a, b) => Math.abs(a - Date.parse(b)) / 60000;

test('sunrise in Warsaw on the longest and the shortest day', () => {
  // Almanac: 4:14 CEST on 21 June, 7:43 CET on 21 December.
  assert.ok(minutesApart(sunrise('2026-06-21', 21.01, 52.23), '2026-06-21T04:14:00+02:00') < 2);
  assert.ok(minutesApart(sunrise('2026-12-21', 21.01, 52.23), '2026-12-21T07:43:00+01:00') < 2);
});

test('at the equinox the sun rises in the east everywhere', () => {
  for (const [lon, lat] of [[19.9, 49.2], [18.6, 54.4]]) {
    const at = sunPosition(sunrise('2026-03-20', lon, lat), lon, lat);
    assert.ok(Math.abs(at.azimuth - 90) < 1.6, `azimuth ${at.azimuth}`);
    assert.ok(Math.abs(at.elevation + 0.27) < 0.02);
  }
});

test('height of the sun at noon', () => {
  // 90 - latitude + declination (23.44 degrees at the solstice)
  let best = -90;
  for (let m = 0; m < 1440; m += 2) best = Math.max(best, sunPosition(Date.parse('2026-06-21T00:00:00Z') + m * 60000, 19.93, 49.25).elevation);
  assert.ok(Math.abs(best - (90 - 49.25 + 23.44)) < 0.05, `noon ${best}`);
});

test('the sun vector points where it should', () => {
  const v = sunVector({ azimuth: 90, elevation: 0 });
  assert.ok(v.x > 0.999 && Math.abs(v.z) < 1e-9);
  const n = sunVector({ azimuth: 0, elevation: 30 });
  assert.ok(n.z < -0.86 && Math.abs(n.y - 0.5) < 1e-9);
  assert.ok(Math.abs(Math.hypot(n.x, n.y, n.z) - 1) < 1e-12);
});

test('times are shown in Polish and for Poland', () => {
  const t = Date.parse('2026-01-18T06:35:00Z');
  assert.equal(clockText(t), '7:35');
  assert.equal(dayText(t), '18 stycznia');
});
