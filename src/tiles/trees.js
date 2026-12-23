// Plants trees: in forests from the map, and wherever the aerial photo shows a tree crown.

/** Does a pixel of the photo look like a crown? Crowns are green and dark, meadows green and bright. */
export function looksLikeCrown(r, g, b) {
  return g > r * 1.04 && g > b * 1.12 && g > 28 && r + g + b < 265;
}

/**
 * Jittered grid of candidates over a square tile. Returns conifers and broadleaf trees separately,
 * each as two arrays with four numbers a tree: position (x, y, z in metres of the tile) with height,
 * and colour with a random byte.
 */
export function plantTrees({ size, spacing, forestAt, waterAt, photoAt, colorAt, ground, random, takenAt = () => false }) {
  const kinds = { conifer: { place: [], look: [] }, broadleaf: { place: [], look: [] } };
  let count = 0;
  const n = Math.floor(size / spacing);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = (i + 0.1 + random() * 0.8) * spacing;
      const z = (j + 0.1 + random() * 0.8) * spacing;
      const roll = random();
      const tall = random();
      const photo = photoAt(x, z);
      const crown = looksLikeCrown(...photo);
      const forest = forestAt(x, z) > 0.5;
      if (waterAt(x, z) > 0.2 || takenAt(x, z) || !(forest ? crown || roll < 0.55 : crown && roll < 0.38)) continue;
      const y = ground(x, z);
      const [r, g, b] = colorAt(x, z);
      // Up in the mountains spruce rules; lower down broadleaf trees do, except where crowns look dark and bluish.
      const bluish = b > g * 0.74 && r < g * 0.88;
      const share = Math.min(1, 0.06 + (bluish ? 0.3 : 0) + Math.max(0, y - 350) / 750);
      const conifer = (roll * 997) % 1 < share;
      const treeline = Math.min(1, Math.max(0.3, (1620 - y) / 350));
      const height = (forest ? 11 + tall * 11 : 4.5 + tall * 6) * treeline;
      const kind = conifer ? kinds.conifer : kinds.broadleaf;
      kind.place.push(x, y, z, height);
      kind.look.push(r, g, b, Math.floor(roll * 997) % 256);
      count++;
    }
  }
  const pack = ({ place, look }) => (place.length ? { place: new Float32Array(place), look: new Uint8Array(look) } : null);
  return count ? { conifer: pack(kinds.conifer), broadleaf: pack(kinds.broadleaf) } : null;
}
