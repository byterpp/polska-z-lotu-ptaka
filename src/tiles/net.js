// Downloads with retries and a small memory, so neighbouring tiles share what they have in common.

export class Missing extends Error {}

const WAITS = [150, 400, 1000, 2500];

export async function fetchRetry(url, { signal, waits = WAITS, fetcher = fetch } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetcher(url, { signal });
      if (res.status === 404 || res.status === 204) throw new Missing(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`);
      return res;
    } catch (error) {
      if (error instanceof Missing || signal?.aborted || attempt >= waits.length) throw error;
      await new Promise((done) => setTimeout(done, waits[attempt]));
    }
  }
}

/** Promise cache with a size limit; the least recently used entries go first, failures are not kept. */
export class Memory {
  constructor(limit) {
    this.limit = limit;
    this.map = new Map();
  }

  get(key, make) {
    let hit = this.map.get(key);
    if (hit) this.map.delete(key);
    else {
      hit = make();
      hit.catch(() => { if (this.map.get(key) === hit) this.map.delete(key); });
    }
    this.map.set(key, hit);
    if (this.map.size > this.limit) this.map.delete(this.map.keys().next().value);
    return hit;
  }
}
