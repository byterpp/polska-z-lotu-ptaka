// Plants trees: in forests from the map, and wherever the aerial photo shows a tree crown. Bushes and tall
// grass grow along the edges of woods, as they do where nobody mows.

/** Numbers of the models; each kind has a few, so that neighbours differ. */
export const SPECIES = { spruce: [0, 1], pine: [2, 3], broad: [4, 5, 6], birch: [7], bush: [8], grass: [9] };
export const SPECIES_COUNT = 10;

/** Does a pixel of the photo look like a crown? Crowns are green and dark, meadows green and bright. */
export function looksLikeCrown(r, g, b) {
  const sum = r + g + b;
  // In the shade the sky adds blue, so there a weaker green is enough.
  return g > r * 1.04 && g > 28 && ((g > b * 1.12 && sum < 265) || (g > b * 1.04 && g > r * 1.1 && sum < 190));
}

/** A crown in deep shade is as blue as a shaded lawn, but rough: brightness changes from step to step. */
function shadedCrown(photoAt, x, z) {
  const [r, g, b] = photoAt(x, z);
  if (r + g + b > 215 || g < r * 1.06 || g < b * 0.78) return false;
  const around = [[1.2, 0], [-1.2, 0], [0, 1.2], [0, -1.2], [2, 2], [-2, 2]].map(([a, c]) => photoAt(x + a, z + c)[1]);
  return Math.max(g, ...around) - Math.min(g, ...around) > 13;
}

/** Smooth noise from 0 to 1 over the plane, the same in every tile: woods consist of stands of one kind. */
export function stand(x, y) {
  const hash = (i, j) => { const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return s - Math.floor(s); };
  const [i, j] = [Math.floor(x), Math.floor(y)];
  const smooth = (t) => t * t * (3 - 2 * t);
  const [u, v] = [smooth(x - i), smooth(y - j)];
  return (hash(i, j) * (1 - u) + hash(i + 1, j) * u) * (1 - v) + (hash(i, j + 1) * (1 - u) + hash(i + 1, j + 1) * u) * v;
}

/** What grows here. `roll` is a random number, `kind` says which stand this is, `dark` a bluish dark crown. */
export function chooseSpecies({ y, forest, dark, kind, roll }) {
  const spruce = Math.min(0.96, Math.max(0, y - 380) / 620) + (dark ? 0.12 : 0.02);
  // Lowland woods are mostly pine; in gardens and along roads it is rare.
  const pine = (1 - Math.min(1, spruce)) * (forest ? Math.min(0.92, Math.max(0.04, (kind - 0.36) * 4 + (dark ? 0.35 : 0))) : dark ? 0.12 : 0.03);
  if (roll < spruce) return 'spruce';
  if (roll < spruce + pine) return 'pine';
  return roll > 1 - (1 - spruce - pine) * (forest ? 0.22 : 0.16) ? 'birch' : 'broad';
}

/**
 * Jittered grid of candidates over a square tile. Returns three arrays in random order, so that any first part
 * of them is an even, thinner wood: `place` (x, y, z in metres of the tile, height), `look` (colour, random byte)
 * and `kind` (number from SPECIES). `origin` is the corner of the tile in metres of the whole map.
 */
export function plantTrees({ size, spacing, forestAt, waterAt, photoAt, colorAt, ground, random, takenAt = () => false, origin = [0, 0], edges = true }) {
  const found = [];
  const n = Math.floor(size / spacing);
  const add = (name, x, z, height, color, roll) => {
    const numbers = SPECIES[name];
    found.push([x, ground(x, z), z, height, ...color, Math.floor(roll * 997) % 256, numbers[Math.floor(roll * 7919) % numbers.length]]);
  };
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = (i + 0.1 + random() * 0.8) * spacing;
      const z = (j + 0.1 + random() * 0.8) * spacing;
      const roll = random();
      const tall = random();
      const photo = photoAt(x, z);
      const crown = looksLikeCrown(...photo) || shadedCrown(photoAt, x, z);
      const forest = forestAt(x, z) > 0.5;
      if (waterAt(x, z) > 0.2 || takenAt(x, z)) continue;
      if (!(forest ? crown || roll < 0.62 : crown && roll < 0.5)) {
        // Not a tree. At the edge of a wood: a bush or tall grass.
        const rim = 9;
        if (!edges || roll > 0.8) continue;
        const near = [[rim, 0], [-rim, 0], [0, rim], [0, -rim]].filter(([a, b]) => forestAt(x + a, z + b) > 0.5).length;
        if (forest ? near === 4 : near === 0) continue;
        const [r, g, b] = photo;
        if (g < r * 0.98 || g < b) continue; // a road or bare soil
        const bush = tall < 0.45;
        add(bush ? 'bush' : 'grass', x, z, bush ? 5 + tall * 8 : 4.4 + tall * 2.6, colorAt(x, z), roll);
        continue;
      }
      const y = ground(x, z);
      const color = colorAt(x, z);
      const [r, g, b] = color;
      const dark = b > g * 0.74 && r < g * 0.88;
      const kind = stand((origin[0] + x) / 260, (origin[1] + z) / 260);
      const name = chooseSpecies({ y, forest, dark, kind, roll: (roll * 997) % 1 });
      const treeline = Math.min(1, Math.max(0.3, (1620 - y) / 350));
      const height = (forest ? 11 + tall * 13 : 4.5 + tall ** 1.4 * 10) * treeline * (name === 'spruce' || name === 'pine' ? 1.12 : 1);
      add(y > 1480 && name === 'spruce' && tall < 0.6 ? 'bush' : name, x, z, height, color, roll); // dwarf pine above the wood
    }
  }
  if (!found.length) return null;
  for (let i = found.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [found[i], found[j]] = [found[j], found[i]]; }
  const out = { place: new Float32Array(found.length * 4), look: new Uint8Array(found.length * 4), kind: new Uint8Array(found.length) };
  found.forEach((t, i) => { out.place.set(t.slice(0, 4), i * 4); out.look.set(t.slice(4, 8), i * 4); out.kind[i] = t[8]; });
  return out;
}
