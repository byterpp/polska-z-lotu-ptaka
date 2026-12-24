// Work on height tiles: decoding, resampling to a mesh, normals and queries.

export const DEM_SIZE = 512;

/** Terrarium encoding: metres = R * 256 + G + B / 256 - 32768. */
export const decodeTerrarium = (r, g, b) => r * 256 + g + b / 256 - 32768;

/** RGBA bytes to metres. Nothing in Poland lies below -5 m, so the sea floor is cut off there. */
export function decodeTile(rgba, count = rgba.length / 4) {
  const out = new Float32Array(count);
  for (let i = 0, k = 0; i < count; i++, k += 4) out[i] = Math.max(-5, decodeTerrarium(rgba[k], rgba[k + 1], rgba[k + 2]));
  return out;
}

/** Square grid of heights; sample (i, j) sits in the middle of pixel (i, j). */
export class Grid {
  constructor(data, n) {
    this.data = data;
    this.n = n;
  }

  /** Bilinear value at pixel coordinates; beyond the outermost samples the slope continues. */
  at(px, py) {
    const n = this.n;
    const u = px - 0.5;
    const v = py - 0.5;
    const i = Math.min(n - 2, Math.max(0, Math.floor(u)));
    const j = Math.min(n - 2, Math.max(0, Math.floor(v)));
    const a = Math.min(1.5, Math.max(-0.5, u - i));
    const b = Math.min(1.5, Math.max(-0.5, v - j));
    const k = j * n + i;
    const d = this.data;
    return (d[k] * (1 - a) + d[k + 1] * a) * (1 - b) + (d[k + n] * (1 - a) + d[k + n + 1] * a) * b;
  }
}

/** Part of a tile seen by a deeper tile: offset and side in pixels of the ancestor. */
export function subRegion(z, x, y, sourceZoom, size = DEM_SIZE) {
  const shift = Math.max(0, z - sourceZoom);
  const side = size / 2 ** shift;
  return { zoom: z - shift, x: x >> shift, y: y >> shift, px: (x - ((x >> shift) << shift)) * side, py: (y - ((y >> shift) << shift)) * side, side };
}

/** Heights at the (n + 1)^2 corners of a mesh over a region of a grid. */
export function meshHeights(grid, region, n) {
  const out = new Float32Array((n + 1) * (n + 1));
  let low = Infinity;
  let high = -Infinity;
  for (let j = 0, k = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++, k++) {
      const h = grid.at(region.px + (i / n) * region.side, region.py + (j / n) * region.side);
      out[k] = h;
      if (h < low) low = h;
      if (h > high) high = h;
    }
  }
  return { data: out, low, high };
}

/**
 * Surface texture, 4 bytes a pixel: normal x, normal z, a gap for the water mask, and hollowness
 * (128 = even ground, less in gullies, more on ridges).
 */
export function surfaceTexture(grid, region, size, metresPerPixel) {
  const out = new Uint8Array(size * size * 4);
  const step = region.side / size;
  const width = size + 2;
  const h = new Float32Array(width * width);
  for (let j = 0, k = 0; j < width; j++) {
    for (let i = 0; i < width; i++, k++) h[k] = grid.at(region.px + (i - 0.5) * step, region.py + (j - 0.5) * step);
  }
  const d = 2 * metresPerPixel;
  const reach = Math.max(1, Math.round(6 / metresPerPixel));
  const sample = (i, j) => h[Math.min(width - 1, Math.max(0, j)) * width + Math.min(width - 1, Math.max(0, i))];
  for (let j = 0, k = 0; j < size; j++) {
    for (let i = 0; i < size; i++, k += 4) {
      const c = (j + 1) * width + i + 1;
      const nx = (h[c - 1] - h[c + 1]) / d;
      const nz = (h[c - width] - h[c + width]) / d;
      const len = Math.hypot(nx, 1, nz);
      const around = (sample(i + 1 - reach, j + 1) + sample(i + 1 + reach, j + 1) + sample(i + 1, j + 1 - reach) + sample(i + 1, j + 1 + reach)) / 4;
      out[k] = Math.round((nx / len) * 127 + 128);
      out[k + 1] = Math.round((nz / len) * 127 + 128);
      out[k + 3] = Math.min(255, Math.max(0, Math.round(128 + ((h[c] - around) / (reach * metresPerPixel)) * 260)));
    }
  }
  return out;
}

/** Square mosaic of tiles in the local frame, for questions like "how high is the ground here". */
export class HeightField {
  constructor(data, n, x0, z0, texel) {
    this.grid = new Grid(data, n);
    this.data = data;
    this.n = n;
    this.x0 = x0;
    this.z0 = z0;
    this.texel = texel;
    this.size = n * texel;
  }

  contains(x, z, margin = 0) {
    return x >= this.x0 + margin && z >= this.z0 + margin && x <= this.x0 + this.size - margin && z <= this.z0 + this.size - margin;
  }

  sample(x, z) {
    return this.grid.at((x - this.x0) / this.texel, (z - this.z0) / this.texel);
  }

  /** Is the straight line between two points clear of the ground? */
  sees(from, to, steps = 48) {
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const y = from.y + (to.y - from.y) * t;
      if (this.sample(from.x + (to.x - from.x) * t, from.z + (to.z - from.z) * t) > y) return false;
    }
    return true;
  }
}

/** The same area with half as many samples along a side, each the mean of four. */
export function halfField({ data, n, x0, z0, texel }) {
  const m = n >> 1;
  const out = new Float32Array(m * m);
  for (let j = 0, k = 0; j < m; j++) {
    for (let i = 0, a = j * 2 * n; i < m; i++, k++, a += 2) out[k] = (data[a] + data[a + 1] + data[a + n] + data[a + n + 1]) / 4;
  }
  return new HeightField(out, m, x0, z0, texel * 2);
}

/**
 * Level of the valley floors on a coarse grid: the lowest ground within `reach` cells, smoothed.
 * The mist lies on this surface, so it fills valleys and leaves peaks above it.
 */
export function valleyFloor(field, n, reach) {
  const step = field.size / n;
  const coarse = new Float32Array(n * n);
  for (let j = 0, k = 0; j < n; j++) {
    for (let i = 0; i < n; i++, k++) {
      let low = Infinity;
      for (let b = 0.125; b < 1; b += 0.25) for (let a = 0.125; a < 1; a += 0.25) low = Math.min(low, field.sample(field.x0 + (i + a) * step, field.z0 + (j + b) * step));
      coarse[k] = low;
    }
  }
  const sweep = (source, pick) => {
    const pass = (src, di, dj) => {
      const out = new Float32Array(n * n);
      for (let j = 0, k = 0; j < n; j++) {
        for (let i = 0; i < n; i++, k++) {
          let value = pick.start;
          for (let r = -reach; r <= reach; r++) value = pick.step(value, src[Math.min(n - 1, Math.max(0, j + r * dj)) * n + Math.min(n - 1, Math.max(0, i + r * di))]);
          out[k] = pick.end ? pick.end(value) : value;
        }
      }
      return out;
    };
    return pass(pass(source, 1, 0), 0, 1);
  };
  const mean = { start: 0, step: (a, b) => a + b, end: (v) => v / (2 * reach + 1) };
  return sweep(sweep(sweep(coarse, { start: Infinity, step: Math.min }), mean), mean);
}
