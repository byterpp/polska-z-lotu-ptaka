// Levels of quality and choosing between them. `ratio` limits pixels per CSS pixel on computers;
// touch screens are small and very dense, so there the limit is the number of pixels, `megapixels`.
// `memory` is the number of tiles kept, about 2.8 MB each on the graphics card. `relief` says how fine the shadows
// of hills are and how far (radians) the sun moves between two maps; the clock moves it by 7e-4 in a second.

export const QUALITY = {
  low: { name: 'Niska', ratio: 0.7, megapixels: 0.75, grid: 64, tilePixels: 620, maxZoom: 16, downloads: 10, memory: 200, trees: 0.5, leaves: { frame: 64, near: 70, most: 150, blend: false }, fogScale: 3, fogSteps: 28, samples: 0, shadows: 1024, relief: { half: true, step: 6e-4 }, uploads: 1, sharp: 1 },
  medium: { name: 'Średnia', ratio: 1, megapixels: 1.3, grid: 64, tilePixels: 540, maxZoom: 18, downloads: 12, memory: 300, trees: 0.8, leaves: { frame: 128, near: 150, most: 700, blend: true }, fogScale: 2, fogSteps: 36, samples: 4, shadows: 2048, relief: { half: false, step: 2.5e-4 }, uploads: 2, sharp: 5 },
  high: { name: 'Wysoka', ratio: 1.5, megapixels: 2.2, grid: 128, tilePixels: 480, maxZoom: 18, downloads: 14, memory: 420, trees: 1, leaves: { frame: 128, near: 190, most: 1200, blend: true }, fogScale: 2, fogSteps: 52, samples: 4, shadows: 2048, relief: { half: false, step: 2.5e-4 }, uploads: 2, sharp: 12 },
};

/** The same level for a phone or tablet: a sharper picture, paid for with less mist detail, fewer trees and tiles, coarser shadows. */
export function forTouch(quality, scale = 1) {
  return {
    ...quality, touch: true, megapixels: quality.megapixels * scale, grid: 64, memory: Math.round(quality.memory * 0.5), shadows: 1024, relief: QUALITY.low.relief,
    // Leaves need some smoothing, but every sample costs a phone twice: when drawn and when copied.
    samples: Math.min(2, quality.samples), uploads: 1,
    tilePixels: quality.tilePixels * 1.35, trees: quality.trees * 0.75, maxZoom: Math.min(17, quality.maxZoom), leaves: { frame: quality.leaves.frame === 128 ? 96 : 64, near: quality.leaves.near * 0.6, most: Math.round(quality.leaves.most / 4), blend: false }, fogScale: 3, sharp: Math.ceil(quality.sharp / 3),
  };
}

/** Tiles to keep: a larger picture shows more of them. For touch the limit is what the device can bear. */
export const tileLimit = (quality, pixels) => (quality.touch ? quality.memory : Math.round(quality.memory * Math.min(1.6, Math.max(1, Math.sqrt(pixels / 1.44e6)))));

/** Where to start: `before` is the level this device had to go down to on an earlier visit, `memory` is in GB. */
export function startLevel({ touch, before, cores = 8, memory = 8 }) {
  if (before === 'low') return 'low';
  return touch && (cores <= 4 || memory <= 3) ? 'low' : 'medium';
}

/** Pixels to draw per CSS pixel. */
export function renderRatio(quality, width, height, density) {
  if (quality.touch) return Math.min(density, Math.sqrt((quality.megapixels * 1e6) / (width * height)));
  return Math.min(density * Math.min(1, quality.ratio), quality.ratio);
}

const ORDER = ['low', 'medium', 'high'];

/**
 * Picks the level by itself: down after two slow seconds or one very slow, up when there is plenty of room, and not up
 * again once it had to go down. Hitches while the land is loading say nothing about the device,
 * so then only really slow frames count. On touch screens the lowest level can shrink the picture too.
 */
export class Tuner {
  constructor(touch, level = 'medium') {
    this.touch = touch;
    this.level = level;
    this.reset();
  }

  reset() {
    Object.assign(this, { slow: 0, fast: 0, settled: false, scale: 1, gap: false });
  }

  /** Feeds the time of one frame in seconds; returns true when level or scale changed. */
  frame(dt, loaded) {
    // A single long gap is a hidden tab or a hitch; one after another they mean that the device cannot cope.
    const gap = this.gap;
    this.gap = dt > 0.25;
    if (this.gap && !gap) return false;
    dt = Math.min(dt, 0.25);
    // Phones saving power run at a steady 30 frames a second, which is not a sign of trouble.
    const limit = loaded ? (this.touch ? 1 / 26 : 1 / 32) : 1 / 15;
    if (dt > limit) { this.slow += loaded && dt > 1 / 15 ? dt * 2 : dt; this.fast = 0; } else { this.slow = Math.max(0, this.slow - dt * 0.5); this.fast += loaded && dt < 1 / 50 ? dt : 0; }
    const at = ORDER.indexOf(this.level);
    if (this.slow > 2) {
      Object.assign(this, { slow: 0, settled: true });
      if (at > 0) this.level = ORDER[at - 1];
      else if (this.touch && this.scale > 0.5) this.scale *= 0.7;
      else return false;
      return true;
    }
    if (this.fast > 3 && at < 2 && !this.settled) {
      this.fast = 0;
      this.settled = at === 1;
      this.level = ORDER[at + 1];
      return true;
    }
    return false;
  }
}
