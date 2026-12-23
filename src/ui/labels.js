// Names of peaks, lakes and towns over the landscape.

const LIMIT = 16;

export class Labels {
  constructor(box) {
    this.box = box;
    this.items = [];
    this.on = true;
    this.clock = 0;
  }

  set(items) {
    this.box.replaceChildren();
    const seen = new Set();
    // The same lake or town can come from two tiles.
    this.items = items.filter((l) => {
      const key = `${l.kind}|${l.name}|${Math.round(l.x / 3000)}|${Math.round(l.z / 3000)}`;
      return !seen.has(key) && seen.add(key);
    }).map((l) => ({ ...l, node: null, shown: false }));
  }

  make(item) {
    const node = document.createElement('div');
    node.className = `label ${item.kind}`;
    const inner = document.createElement('div');
    inner.append(item.name);
    if (item.ele) {
      const small = document.createElement('small');
      small.textContent = `${Math.round(item.ele)} m`;
      inner.append(small);
    }
    node.append(inner);
    this.box.append(node);
    return node;
  }

  /**
   * `toScreen` turns a point of the frame into [x, y, distance] or null when it is behind the camera;
   * `height` and `sees` ask the terrain. Which names to show is decided twice a second, positions every frame.
   */
  update(dt, { eye, toScreen, height, sees, width, height: screenHeight, ground, title }) {
    this.box.hidden = !this.on;
    if (!this.on) return;
    this.clock -= dt;
    if (this.clock <= 0) {
      this.clock = 0.4;
      const candidates = [];
      for (const item of this.items) {
        const distance = Math.hypot(item.x - eye.x, item.z - eye.z);
        const range = item.kind === 'peak' ? 26000 : item.kind === 'place' ? 5000 + item.weight * 170 : item.kind === 'street' ? 900 : item.kind === 'landmark' ? 1500 : 9000;
        if (distance > range || distance < (item.kind === 'street' || item.kind === 'landmark' ? 40 : 250)) continue;
        item.y ??= ground(item.x, item.z);
        const at = toScreen(item.x, item.y + 8, item.z);
        const half = 14 + item.name.length * 4;
        if (!at || at[0] < half || at[0] > width - half || at[1] < 90 || at[1] > screenHeight - 90) continue;
        if (title && at[1] - 48 < title.bottom && at[0] - half < title.right) continue; // names stand above their point
        candidates.push({ item, at, half, score: item.weight - distance / (item.kind === 'street' ? 60 : 320) + (item.shown ? 9 : 0) });
      }
      candidates.sort((a, b) => b.score - a.score);
      const taken = [];
      const chosen = new Set();
      for (const { item, at, half } of candidates.slice(0, 70)) {
        if (chosen.size >= LIMIT) break;
        if (taken.some((t) => Math.abs(t.x - at[0]) < t.half + half && Math.abs(t.y - at[1]) < 44)) continue;
        if (!sees(eye, { x: item.x, y: item.y + 25, z: item.z })) continue;
        taken.push({ x: at[0], y: at[1], half });
        chosen.add(item);
      }
      for (const item of this.items) {
        const on = chosen.has(item);
        if (on && !item.node) item.node = this.make(item);
        if (item.node && item.shown !== on) { item.shown = on; const { node } = item; requestAnimationFrame(() => node.classList.toggle('on', on)); }
      }
    }
    for (const item of this.items) {
      if (!item.node) continue;
      const at = toScreen(item.x, item.y + 8, item.z);
      if (at) item.node.style.transform = `translate(${at[0].toFixed(1)}px, ${at[1].toFixed(1)}px)`;
      else item.node.classList.remove('on');
    }
  }
}
