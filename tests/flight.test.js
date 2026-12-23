import test from 'node:test';
import assert from 'node:assert/strict';
import { START, altitudeAt, cruise, loopPoint, loopVelocity, planAltitudes, turnFor, viewHeading } from '../src/core/flight.js';
import { Pilot, angleTo } from '../src/core/pilot.js';
import { PLACES } from '../src/core/places.js';

const place = PLACES[0];
// A landscape with sharp summits, harsher than the Tatras.
const alps = (x, z) => 1000 + 700 * Math.max(0, Math.sin(x / 420) * Math.cos(z / 510)) ** 3 + 200 * Math.sin(x / 130);

test('the loop is closed and passes over the place', () => {
  const [a, b] = [loopPoint(place, 0.3), loopPoint(place, 0.3 + Math.PI * 2)];
  assert.ok(Math.hypot(a.x - b.x, a.z - b.z) < 1e-6);
  assert.ok(Math.hypot(...Object.values(loopPoint(place, Math.PI))) < 1e-6);
});

test('the first view faces the wanted direction for every place', () => {
  for (const p of PLACES) for (const wanted of [0, 95, 181, 300]) assert.ok(Math.abs(angleTo(viewHeading(p, START, turnFor(p, wanted)), wanted)) < 1e-6);
});

test('the chosen place is in the first view', () => {
  for (const p of PLACES) {
    const at = loopPoint(p, START);
    const towards = (Math.atan2(-at.x, at.z) * 180) / Math.PI;
    assert.ok(Math.abs(angleTo(viewHeading(p, START), towards)) < 14, p.id);
  }
});

test('the view turns smoothly along the whole loop', () => {
  let last = viewHeading(place, 0);
  for (let t = 0; t < Math.PI * 2; t += 0.01) {
    const now = viewHeading(place, t);
    assert.ok(Math.abs(angleTo(last, now)) < 4, `jump at ${t}`);
    last = now;
  }
});

test('the planned path never comes near the ground', () => {
  for (const turn of [0, 1, 2.5]) {
    const path = planAltitudes(place, alps, turn);
    for (let t = 0; t < Math.PI * 2; t += 0.003) {
      const p = loopPoint(place, t, turn);
      assert.ok(altitudeAt(path, t) - alps(p.x, p.z) > place.clearance * 0.3, `too low at ${t}`);
    }
  }
});

test('the path climbs gently', () => {
  const path = planAltitudes(place, alps);
  for (let t = 0; t < Math.PI * 2; t += 0.01) {
    const climb = Math.abs(altitudeAt(path, t + 0.01) - altitudeAt(path, t));
    assert.ok(climb / (loopVelocity(place, t).speed * 0.01) < 0.35, `steep at ${t}`);
  }
});

test('the pilot keeps an even speed and height above ground', () => {
  const pilot = new Pilot();
  pilot.start(place, 120, alps);
  assert.ok(Math.abs(angleTo(pilot.view.heading, 120)) < 1);
  let before = { ...pilot.eye };
  for (let i = 0; i < 3000; i++) {
    pilot.update(0.1);
    const step = Math.hypot(pilot.eye.x - before.x, pilot.eye.z - before.z);
    assert.ok(Math.abs(step - pilot.velocity * 0.1) < pilot.velocity * 0.02, `speed ${step * 10}`);
    assert.ok(pilot.eye.y > alps(pilot.eye.x, pilot.eye.z) + 25);
    before = { ...pilot.eye };
  }
});

test('flying by hand: steering, ground, and the way back to the loop', () => {
  const pilot = new Pilot();
  pilot.start(place, 0, alps);
  pilot.setManual(true);
  pilot.keys.add('KeyD');
  const heading = pilot.heading;
  for (let i = 0; i < 10; i++) pilot.update(0.1);
  assert.ok(Math.abs(pilot.heading - heading - 38) < 0.01, 'turns right');
  pilot.keys.clear();
  pilot.drag(0, -200); // nose down
  for (let i = 0; i < 600; i++) { pilot.update(0.1); assert.ok(pilot.eye.y >= alps(pilot.eye.x, pilot.eye.z) + 13.9); }
  const left = { ...pilot.eye };
  pilot.setManual(false);
  pilot.update(1 / 60);
  assert.ok(Math.hypot(pilot.eye.x - left.x, pilot.eye.z - left.z) < 60, 'no jump');
  for (let i = 0; i < 300; i++) pilot.update(1 / 60);
  const p = loopPoint(place, pilot.t, pilot.turn);
  assert.ok(Math.hypot(pilot.eye.x - p.x, pilot.eye.z - p.z) < 1e-6, 'back on the loop');
});

test('tight routes are flown slowly, wide ones as before', () => {
  assert.ok(cruise({ radius: 130 }) < 18);
  assert.equal(cruise({ radius: 2000 }), 46);
});
