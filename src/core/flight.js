// The automatic flight: a figure of eight that passes over the place twice, at a height that clears
// the ground and changes gently.

const TAU = Math.PI * 2;
const RAD = Math.PI / 180;

/** Point of the loop in the local frame at parameter t; `turn` rotates the whole figure (radians, clockwise). */
export function loopPoint(place, t, turn = 0) {
  const x = place.radius * Math.sin(t);
  const z = place.radius * 0.95 * Math.sin(t) * Math.cos(t);
  return { x: x * Math.cos(turn) - z * Math.sin(turn), z: x * Math.sin(turn) + z * Math.cos(turn) };
}

/** Direction of flight (not normalised) and its length: metres travelled per unit of t. */
export function loopVelocity(place, t, turn = 0) {
  const a = loopPoint(place, t - 0.002, turn);
  const b = loopPoint(place, t + 0.002, turn);
  const x = (b.x - a.x) / 0.004;
  const z = (b.z - a.z) / 0.004;
  return { x, z, speed: Math.hypot(x, z) };
}

/** Where the camera looks (degrees clockwise from north): along the flight, leaning towards the place when it lies ahead. */
export function viewHeading(place, t, turn = 0) {
  const p = loopPoint(place, t, turn);
  const v = loopVelocity(place, t, turn);
  const distance = Math.hypot(p.x, p.z) || 1;
  const [vx, vz] = [v.x / v.speed, v.z / v.speed];
  const [cx, cz] = [-p.x / distance, -p.z / distance];
  const ahead = Math.max(0, vx * cx + vz * cz + 0.35);
  const pull = Math.min(1, distance / (place.radius * 0.45)) * Math.min(1, ahead) * 0.9;
  return (Math.atan2(vx + cx * pull, -(vz + cz * pull)) / RAD + 360) % 360;
}

/** The flight begins on the way back towards the place, with the place a little off the middle of the view. */
export const START = Math.PI * 0.78;

/** Rotation of the figure for which the flight starts with a view towards `heading`. */
export const turnFor = (place, heading) => (heading - viewHeading(place, START, 0)) * RAD;

/**
 * Heights along the loop. First the least allowed height at each point (the highest ground nearby
 * plus clearance), then a smoothing that only ever lifts the path, so it never dips into a slope.
 */
export function planAltitudes(place, ground, turn = 0, count = 360) {
  const points = Array.from({ length: count }, (_, i) => loopPoint(place, (i / count) * TAU, turn));
  const floor = points.map((p) => ground(p.x, p.z));
  const window = Math.round(count / 40);
  const need = floor.map((_, i) => {
    let high = -Infinity;
    for (let k = -window; k <= window; k++) high = Math.max(high, floor[(i + k + count) % count]);
    return high + place.clearance;
  });
  let path = need.slice();
  const reach = Math.round(count / 24);
  for (let pass = 0; pass < 3; pass++) {
    path = path.map((_, i) => {
      let sum = 0;
      for (let k = -reach; k <= reach; k++) sum += path[(i + k + count) % count];
      return sum / (2 * reach + 1);
    });
  }
  // The smooth path may cut a corner off a summit; raise all of it by the worst miss.
  const lift = Math.max(0, ...path.map((h, i) => floor[i] + place.clearance * 0.5 - h));
  return path.map((h) => h + lift);
}

/** Smooth periodic interpolation (Catmull-Rom) of the planned heights. */
export function altitudeAt(path, t) {
  const n = path.length;
  const f = ((((t / TAU) % 1) + 1) % 1) * n;
  const i = Math.floor(f);
  const a = f - i;
  const [p0, p1, p2, p3] = [-1, 0, 1, 2].map((k) => path[(i + k + n) % n]);
  return p1 + 0.5 * a * (p2 - p0 + a * (2 * p0 - 5 * p1 + 4 * p2 - p3 + a * (3 * (p1 - p2) + p3 - p0)));
}

/** Cruising speed in metres per second: slower over a town than over a mountain range. */
export const cruise = (place) => Math.min(24 + place.radius * 0.011, 8 + place.radius * 0.075); // slower on tight routes
