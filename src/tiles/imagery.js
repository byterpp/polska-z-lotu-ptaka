// Colour of the ground. The aerial photo (GUGiK, down to 25 cm) gives detail, the satellite mosaic
// (Sentinel-2, 10 m) gives colour: photo sheets come from different days and have deep morning shadows
// burnt in, the satellite mosaic is even. See `gainMap`.

export const CELLS = 64;

/** Cells of a photo tile with no data: outside the country the service sends pure black (or a plain white tile). */
export function emptyCells(rgba, size, cell) {
  const n = size / cell;
  const empty = new Uint8Array(n * n);
  let darkest = 765;
  for (let cy = 0; cy < n; cy++) {
    for (let cx = 0; cx < n; cx++) {
      let brightest = 0;
      for (let y = cy * cell; y < (cy + 1) * cell; y++) {
        for (let x = cx * cell; x < (cx + 1) * cell; x++) {
          const k = (y * size + x) * 4;
          const sum = rgba[k] + rgba[k + 1] + rgba[k + 2];
          if (sum > brightest) brightest = sum;
          if (sum < darkest) darkest = sum;
        }
      }
      if (brightest < 24) empty[cy * n + cx] = 1;
    }
  }
  if (darkest > 755) empty.fill(1);
  return empty;
}

/** Grows the empty area by one cell, because JPEG smears its edge. */
export function growCells(empty, n) {
  const out = empty.slice();
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (!empty[y * n + x]) continue;
      for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) if (x + a >= 0 && y + b >= 0 && x + a < n && y + b < n) out[(y + b) * n + x + a] = 1;
    }
  }
  return out;
}

/** Average colour (linear light would be nicer, but gains cancel out) in CELLS x CELLS cells; NaN where nothing is valid. */
export function cellMeans(rgba, size, cells = CELLS) {
  const sum = new Float32Array(cells * cells * 4);
  const cell = size / cells;
  for (let y = 0, k = 0; y < size; y++) {
    const row = Math.floor(y / cell) * cells;
    for (let x = 0; x < size; x++, k += 4) {
      if (rgba[k + 3] < 128) continue;
      const c = (row + Math.floor(x / cell)) * 4;
      sum[c] += rgba[k];
      sum[c + 1] += rgba[k + 1];
      sum[c + 2] += rgba[k + 2];
      sum[c + 3]++;
    }
  }
  const out = new Float32Array(cells * cells * 3);
  for (let c = 0; c < cells * cells; c++) for (let q = 0; q < 3; q++) out[c * 3 + q] = sum[c * 4 + 3] > cell * cell * 0.5 ? sum[c * 4 + q] / sum[c * 4 + 3] : NaN;
  return out;
}

/** Per-channel correction that brings the photo to the colours of the satellite image, smoothed over 3 x 3 cells. */
export function gainMap(satellite, photo, cells = CELLS, low = 0.6, high = 2.6) {
  const raw = new Float32Array(cells * cells * 3);
  for (let i = 0; i < raw.length; i++) raw[i] = Number.isNaN(photo[i]) ? NaN : Math.min(high, Math.max(low, (satellite[i] + 6) / (photo[i] + 6)));
  const out = new Float32Array(raw.length);
  for (let y = 0; y < cells; y++) {
    for (let x = 0; x < cells; x++) {
      for (let q = 0; q < 3; q++) {
        let sum = 0;
        let count = 0;
        for (let b = -1; b <= 1; b++) {
          for (let a = -1; a <= 1; a++) {
            if (x + a < 0 || y + b < 0 || x + a >= cells || y + b >= cells) continue;
            const v = raw[((y + b) * cells + x + a) * 3 + q];
            if (!Number.isNaN(v)) { sum += v; count++; }
          }
        }
        out[(y * cells + x) * 3 + q] = count ? sum / count : 1;
      }
    }
  }
  return out;
}

/** Multiplies a region of pixels by the gain map. `region` is in cells of the map. */
export function applyGain(rgba, size, gain, region, cells = CELLS) {
  const step = region.side / size;
  const last = cells - 1.001;
  for (let y = 0, k = 0; y < size; y++) {
    const v = Math.min(last, Math.max(0, region.py + (y + 0.5) * step - 0.5));
    const j = Math.floor(v);
    const b = v - j;
    for (let x = 0; x < size; x++, k += 4) {
      const u = Math.min(last, Math.max(0, region.px + (x + 0.5) * step - 0.5));
      const i = Math.floor(u);
      const a = u - i;
      const c = (j * cells + i) * 3;
      const w = cells * 3;
      for (let q = 0; q < 3; q++) {
        const g = (gain[c + q] * (1 - a) + gain[c + 3 + q] * a) * (1 - b) + (gain[c + w + q] * (1 - a) + gain[c + w + 3 + q] * a) * b;
        rgba[k + q] *= g;
      }
    }
  }
}
