// Chooses which map tiles to draw: small ones near the camera, large ones towards the horizon.

export const nodeKey = (z, x, y) => `${z}/${x}/${y}`;
export const parentOf = (n) => ({ z: n.z - 1, x: n.x >> 1, y: n.y >> 1 });
export const childrenOf = (n) => [0, 1, 2, 3].map((i) => ({ z: n.z + 1, x: n.x * 2 + (i & 1), y: n.y * 2 + (i >> 1) }));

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
 *  - `used`: every tile the walk relied on, so a cache can keep them.
 *
 * A tile is split when it would be drawn larger than `tilePixels` on screen, but only once all
 * of its visible children are ready. Until then the coarser tile stays, so there are no holes.
 */
export function selectTiles({ frame, eye, pixelsPerRadian, tilePixels = 512, rootZoom = 8, maxZoom = 17, range = 80000, isReady, heights, isVisible }) {
  const draw = [];
  const want = new Map();
  const used = new Set();
  const covered = [0, 9000];

  const info = (n) => {
    const box = frame.tileBox(n.z, n.x, n.y);
    const [low, high] = heights(n) ?? covered;
    const distance = boxDistance(eye, box, low, high);
    return { ...n, key: nodeKey(n.z, n.x, n.y), box, low, high, distance, visible: isVisible(box, low, high), pixels: (box.size / Math.max(distance, 1)) * pixelsPerRadian };
  };
  const ask = (n, extra = 1) => {
    // Bigger on screen means more important; what is behind the camera can wait.
    const priority = n.pixels * (n.visible ? 1 : 0.08) * extra;
    if (priority > (want.get(n.key)?.priority ?? 0)) want.set(n.key, { z: n.z, x: n.x, y: n.y, key: n.key, priority });
  };

  // Orders a missing tile together with everything below it that this view will need in the end,
  // so that all levels of detail download side by side and not one after another.
  // Those that have already come are marked as used, or the cache would drop them before their turn.
  const order = (n, extra = 1) => {
    used.add(n.key);
    if (!isReady(n.key)) ask(n, extra);
    if (!n.visible || n.z >= maxZoom || n.pixels <= tilePixels) return;
    for (const c of childrenOf(n).map(info)) if (c.visible && c.distance < range) order(c);
  };

  const visit = (n) => {
    used.add(n.key);
    if (n.z < maxZoom && n.pixels > tilePixels) {
      const children = childrenOf(n).map(info).filter((c) => c.distance < range);
      const missing = children.filter((c) => !isReady(c.key));
      if (!missing.some((c) => c.visible)) {
        for (const c of children) if (isReady(c.key)) visit(c); else ask(c);
        return;
      }
      for (const c of children) order(c);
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
  return { draw, used, want: [...want.values()].sort((p, q) => q.priority - p.priority) };
}
