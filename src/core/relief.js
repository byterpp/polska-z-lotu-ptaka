// How coarse a grid may be before the shape of the land visibly changes.

const PIXELS = 960; // a tile is not drawn much larger than this
const ERROR = 2.5; // pixels at the worst point of a tile; the average is about ten times less

/**
 * The largest of `steps` with which straight triangle edges stay within a few pixels of the full grid.
 * `heights` has n by n points over a square of `size` metres.
 */
export function coarsest(heights, n, size, steps) {
  const allowed = (size / PIXELS) * ERROR;
  let best = steps[0];
  for (const step of steps) {
    if (step === 1) continue;
    if (deviation(heights, n, step, allowed) > allowed) break;
    best = step;
  }
  return best;
}

/** Greatest distance between the grid and the one with every `step`-th point; stops early above `enough`. */
export function deviation(heights, n, step, enough = Infinity) {
  let worst = 0;
  const last = n - 1;
  for (let j = 0; j < n; j++) {
    const j0 = Math.min(last - (last % step || step), j - (j % step));
    const v = (j - j0) / step;
    for (let i = 0; i < n; i++) {
      if (i % step === 0 && j % step === 0) continue;
      const i0 = Math.min(last - (last % step || step), i - (i % step));
      const u = (i - i0) / step;
      const [a, b] = [heights[j0 * n + i0], heights[j0 * n + i0 + step]];
      const [c, d] = [heights[(j0 + step) * n + i0], heights[(j0 + step) * n + i0 + step]];
      const flat = (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
      const e = Math.abs(heights[j * n + i] - flat);
      if (e > worst) { worst = e; if (worst > enough) return worst; }
    }
  }
  return worst;
}
