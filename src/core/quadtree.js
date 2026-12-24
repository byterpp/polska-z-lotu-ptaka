// Chooses which map tiles to draw: small ones near the camera, large ones towards the horizon.

export const nodeKey = (z, x, y) => `${z}/${x}/${y}`;
export const parentOf = (n) => ({ z: n.z - 1, x: n.x >> 1, y: n.y >> 1 });
export const childrenOf = (n) => [0, 1, 2, 3].map((i) => ({ z: n.z + 1, x: n.x * 2 + (i & 1), y: n.y * 2 + (i >> 1) }));

/**
 * Lowest and highest ground of every tile seen so far, also of those thrown out since. A tile that lost its own
 * range would borrow the wider one of its parent, seem to be in view, load, turn out not to be, and so on in a circle.
 */
export class Ranges {
  constructor() { this.known = new Map(); }

  set(key, low, high) { this.known.set(key, [low, high]); }

  /** Range of a tile, or of its nearest known ancestor. */
  of(n) {
    for (let q = n; q.z >= 0; q = parentOf(q)) {
      const range = this.known.get(nodeKey(q.z, q.x, q.y));
      if (range) return range;
    }
    return null;
  }
}

/**
 * Which tiles to throw out of a cache that holds more than `limit`: first those no longer used, the oldest first,
 * then spare ones. What is in view always stays. `tiles` have `key` and `lastUsed`; `held(tile)` protects some.
 */
export function chooseEvicted(tiles, limit, used, spare, held = () => false) {
  const over = tiles.length - limit;
  if (over <= 0) return [];
  const old = tiles.filter((t) => !used.has(t.key) && !held(t)).sort((a, b) => a.lastUsed - b.lastUsed);
  const idle = old.length >= over ? [] : tiles.filter((t) => spare.has(t.key) && !held(t)).sort((a, b) => spare.get(a.key) - spare.get(b.key));
  return [...old, ...idle].slice(0, over);
}

/**
 * Leaves out spare tiles there is no room for. They stop a little below the limit, so that what comes into view
 * later pushes out old tiles and not spare ones, and nothing is loaded only to be thrown out again.
 */
export function affordable(want, limit, kept, isLoading = () => false) {
  let room = Math.floor(limit * 0.9) - kept - want.filter((n) => n.visible || isLoading(n.key)).length;
  return want.filter((n) => n.visible || isLoading(n.key) || room-- > 0);
}

/** Distance from a point to a box given by its corner, side and height range. */
export function boxDistance(eye, box, low, high) {
  const dx = Math.max(box.x0 - eye.x, 0, eye.x - box.x0 - box.size);
  const dz = Math.max(box.z0 - eye.z, 0, eye.z - box.z0 - box.size);
  const dy = Math.max(low - eye.y, 0, eye.y - high);
  return Math.hypot(dx, dy, dz);
}

/**
 * Walks the tree from tiles of `rootZoom` and returns
 *  - `draw`: ready tiles that together cover everything visible, without overlaps,
 *  - `want`: tiles still to be loaded, the most useful first,
 *  - `used`: every tile the walk relied on, so a cache can keep them,
 *  - `spare`: those of them outside the view, with a weight: they only wait for a turn of the camera, so a full
 *    cache gives up the lightest first. Around the whole horizon there are several times more of them than in view.
 *
 * A tile is split when it would be drawn larger than `tilePixels` on screen, but only once all
 * of its visible children are ready. Until then the coarser tile stays, so there are no holes.
 */
export function selectTiles({ frame, eye, pixelsPerRadian, tilePixels = 512, rootZoom = 8, maxZoom = 17, range = 80000, isReady, heights, isVisible }) {
  const draw = [];
  const want = new Map();
  const used = new Set();
  const spare = new Map();
  const covered = [0, 9000];

  const info = (n) => {
    const box = frame.tileBox(n.z, n.x, n.y);
    const [low, high] = heights(n) ?? covered;
    const distance = boxDistance(eye, box, low, high);
    return { ...n, key: nodeKey(n.z, n.x, n.y), box, low, high, distance, visible: isVisible(box, low, high), pixels: (box.size / Math.max(distance, 1)) * pixelsPerRadian };
  };
  // Next to something in view: missing there, it would bring back the coarse tile above both at the first turn.
  const weight = (n, beside) => n.pixels * (beside ? 8 : 1);
  const ask = (n, extra = 1, beside = false) => {
    // Bigger on screen means more important; what is behind the camera can wait.
    const priority = (n.visible ? n.pixels : weight(n, beside) * 0.01) * extra;
    if (priority > (want.get(n.key)?.priority ?? 0)) want.set(n.key, { z: n.z, x: n.x, y: n.y, key: n.key, priority, visible: n.visible });
  };

  // Orders a missing tile together with everything below it that this view will need in the end,
  // so that all levels of detail download side by side and not one after another.
  // Those that have already come are marked as used, or the cache would drop them before their turn.
  // Outside the view one level less is enough: a turn of the camera then finds something, and soon the rest.
  const small = (n) => n.z >= maxZoom || n.pixels <= tilePixels * (n.visible ? 1 : 2);
  const keep = (n, beside) => {
    used.add(n.key);
    if (!n.visible && n.z > rootZoom) spare.set(n.key, weight(n, beside));
  };
  const order = (n, extra = 1, beside = false) => {
    keep(n, beside);
    if (!isReady(n.key)) ask(n, extra, beside);
    if (!n.visible || small(n)) return;
    for (const c of childrenOf(n).map(info)) if (c.visible && c.distance < range) order(c);
  };

  const visit = (n, beside = false) => {
    keep(n, beside);
    if (!small(n)) {
      const children = childrenOf(n).map(info).filter((c) => c.distance < range);
      const missing = children.filter((c) => !isReady(c.key));
      if (!missing.some((c) => c.visible)) {
        for (const c of children) if (isReady(c.key)) visit(c, n.visible); else ask(c, 1, n.visible);
        return;
      }
      for (const c of children) order(c, 1, n.visible);
    }
    if (n.visible) draw.push(n);
  };

  const a = frame.tileAt(eye.x - range, eye.z - range, rootZoom);
  const b = frame.tileAt(eye.x + range, eye.z + range, rootZoom);
  for (let y = Math.floor(a.y); y <= Math.floor(b.y); y++) {
    for (let x = Math.floor(a.x); x <= Math.floor(b.x); x++) {
      const root = info({ z: rootZoom, x, y });
      if (root.distance >= range) continue;
      if (isReady(root.key)) visit(root);
      else order(root, 50);
    }
  }
  return { draw, used, spare, want: [...want.values()].sort((p, q) => q.priority - p.priority) };
}
