// Shadow of the terrain as a height: below `S(p)` a point is in shade, above it the sun shines.
//
//   S(p) = max over t > 0 of  h(p + t * d) - t * tan(elevation),   d = horizontal direction to the sun
//
// Marching every ray would take thousands of steps for a sun one degree up. Doubling needs log2 of
// that: once S covers a distance of L, S(p) = max(S(p), S(p + L * d) - L * tan) covers 2L.
// The GPU version in render/shadows.js runs the same recurrence; tests compare it with this one.

export const shadowPasses = (texels) => Math.ceil(Math.log2(texels));

const JUMP = 1e-3; // radians between two frames: more than the clock does, so someone moved the sun

/**
 * Decides when the shadow maps are made again. The sun creeps, so the work is spread over many frames and the old
 * maps stay on show until the new ones are complete; only after a jump of the sun everything is done at once.
 * `make(sun)` starts the work and returns an iterator over the texels each pass draws; `done()` puts the result on show.
 */
export class ShadowSchedule {
  constructor(make, done) {
    Object.assign(this, { make, done, job: null, from: null, last: null });
  }

  /** Forgets everything: the next frame computes maps at once. */
  reset() { Object.assign(this, { job: null, from: null, last: null }); }

  /** `step`: how far (radians) the sun moves between two maps; `budget`: texels to draw in one frame. */
  frame(sun, step, budget) {
    const away = (v) => (v ? Math.hypot(sun.x - v.x, sun.y - v.y, sun.z - v.z) : Infinity);
    const jumped = away(this.last) > JUMP;
    this.last = { x: sun.x, y: sun.y, z: sun.z };
    if (jumped || (!this.job && away(this.from) > step)) {
      this.from = this.last;
      this.job = this.make(this.from);
    }
    for (let left = jumped ? Infinity : budget; this.job && left > 0;) {
      const { value, done } = this.job.next();
      if (done) { this.job = null; this.done(); } else left -= value;
    }
  }
}

/** Reference version on a CPU grid with nearest sampling along x or z. Used in tests. */
export function shadowHeights(heights, n, dx, dz, tan, texel) {
  let s = new Float32Array(n * n);
  const read = (src, i, j) => (i < 0 || j < 0 || i >= n || j >= n ? -Infinity : src[j * n + i]);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) s[j * n + i] = read(heights, i + dx, j + dz) - texel * tan;
  for (let step = 1; step < n; step *= 2) {
    const next = new Float32Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) next[j * n + i] = Math.max(s[j * n + i], read(s, i + dx * step, j + dz * step) - step * texel * tan);
    s = next;
  }
  return s;
}
