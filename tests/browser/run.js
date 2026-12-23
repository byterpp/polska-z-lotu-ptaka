// Runs the real page in Chrome with an invented landscape instead of the internet.
//
//   npm run test:browser            (needs Google Chrome installed; an argument picks tests by name)
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import { MeshoptEncoder } from 'meshoptimizer';
import { createServer } from 'vite';
import { CENTRES } from '../../src/core/places.js';
import { packMesh } from '../../src/tiles/facades.js';

const server = await createServer({ server: { port: 0 }, logLevel: 'error' });
await server.listen();
const home = server.resolvedUrls.local[0];

/** Height of the invented land at a Web Mercator position: ranges of hills with sharp ridges. */
const land = (u, v) => {
  const [x, y] = [u * 40075016 * 0.65, v * 40075016 * 0.65];
  return 700 + 420 * Math.abs(Math.sin(x / 2300)) * (0.6 + 0.4 * Math.cos(y / 3100)) + 60 * Math.sin(x / 310 + y / 450);
};
const SIZE = 512;
async function heightTile(z, x, y) {
  const data = Buffer.alloc(SIZE * SIZE * 3);
  for (let j = 0, k = 0; j < SIZE; j++) for (let i = 0; i < SIZE; i++, k += 3) {
    const h = land((x + (i + 0.5) / SIZE) / 2 ** z, (y + (j + 0.5) / SIZE) / 2 ** z) + 32768;
    data[k] = h >> 8;
    data[k + 1] = h & 255;
    data[k + 2] = (h * 256) & 255;
  }
  return sharp(data, { raw: { width: SIZE, height: SIZE, channels: 3 } }).png({ compressionLevel: 1 }).toBuffer();
}
const flat = (size, r, g, b, type) => sharp({ create: { width: size, height: size, channels: 3, background: { r, g, b } } })[type]().toBuffer();
const [satellite, photo] = await Promise.all([flat(512, 70, 92, 60, 'png'), flat(256, 84, 98, 74, 'jpeg')]);

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=default'] });
const cors = { 'access-control-allow-origin': '*' };
let photos = 0;
async function open(path, viewport = { width: 1100, height: 700 }, prepare = null) {
  const page = await browser.newPage({ viewport });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.context().route((url) => url.origin !== new URL(home).origin, async (route) => {
    const url = route.request().url();
    const [, z, x, y] = /\/(\d+)\/(\d+)\/(\d+)\.webp/.exec(url) ?? [];
    try {
      if (url.includes('/imagery/')) await route.fulfill({ body: satellite, contentType: 'image/png', headers: cors });
      else if (z) await route.fulfill({ body: await heightTile(+z, +x, +y), contentType: 'image/png', headers: cors });
      // Every fifth photo is lost on the way, as in real life.
      else if (url.includes('geoportal')) await (++photos % 5 ? route.fulfill({ body: photo, contentType: 'image/jpeg', headers: cors }) : route.abort('connectionreset'));
      else await route.fulfill({ status: 404, headers: cors });
    } catch { /* the page went on without this tile */ }
  });
  await prepare?.(page);
  await page.goto(home + path);
  await page.waitForFunction(() => window.app?.flying, null, { timeout: 25000 });
  return { page, errors };
}
/** Mean brightness and spread of what is on the canvas. */
const picture = (page) => page.evaluate(() => {
  const c = Object.assign(document.createElement('canvas'), { width: 64, height: 40 });
  const g = c.getContext('2d');
  g.drawImage(document.getElementById('view'), 0, 0, 64, 40);
  const d = g.getImageData(0, 0, 64, 40).data;
  const v = Array.from({ length: 2560 }, (_, i) => (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3);
  const ground = v.slice(1700);
  const mean = v.reduce((a, b) => a + b) / v.length;
  return { mean, ground: ground.reduce((a, b) => a + b) / ground.length, spread: Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length) };
});

const tests = {
  async 'draws a landscape in every mode without errors'() {
    const { page, errors } = await open('#tatry/wschod');
    const seen = {};
    for (const mode of ['Wschód słońca', 'Mgła', 'Śnieg']) {
      await page.getByRole('radio', { name: mode }).click();
      await page.waitForTimeout(2600);
      seen[mode] = await picture(page);
      assert.ok(seen[mode].mean > 25 && seen[mode].mean < 225 && seen[mode].spread > 12, `${mode}: ${JSON.stringify(seen[mode])}`);
    }
    assert.ok(seen['Śnieg'].ground > seen['Wschód słońca'].ground * 1.2, `snow is brighter: ${JSON.stringify(seen)}`);
    assert.deepEqual(errors, []);
  },

  async 'shadows from the graphics card match a slow calculation'() {
    const { page, errors } = await open('#tatry/wschod');
    const worst = await page.evaluate(async () => {
      const { view } = window.app;
      const { near, far, nearShadow } = view.region.current;
      const n = near.n;
      const out = new Float32Array(n * n * 2); // height of the shade and distance to what casts it
      view.renderer.readRenderTargetPixels(nearShadow.pair[0], 0, 0, n, n, out);
      const flat = Math.hypot(view.sun.x, view.sun.z);
      const [dx, dz, tan] = [view.sun.x / flat, view.sun.z / flat, view.sun.y / flat];
      const height = (x, z) => (near.contains(x, z, near.texel) ? near.sample(x, z) : far.contains(x, z, far.texel) ? far.sample(x, z) : -1e5);
      const wrong = [];
      for (let k = 0; k < 400; k++) {
        const [i, j] = [40 + ((k * 7919) % (n - 80)), 40 + ((k * 104729) % (n - 80))];
        const [x, z] = [near.x0 + (i + 0.5) * near.texel, near.z0 + (j + 0.5) * near.texel];
        let slow = -Infinity;
        for (let t = near.texel; t < 45000; t += near.texel * (t < 6000 ? 0.5 : 3)) slow = Math.max(slow, height(x + dx * t, z + dz * t) - t * tan);
        wrong.push(Math.abs(slow - out[(j * n + i) * 2]));
      }
      wrong.sort((a, b) => a - b);
      return { half: wrong[200], most: wrong[380], tan };
    });
    assert.ok(worst.half < 1 && worst.most < 4, `metres off: ${JSON.stringify(worst)}`);
    assert.deepEqual(errors, []);
  },

  async 'choosing a place by search and by link'() {
    const { page, errors } = await open('');
    assert.ok(await page.getByRole('heading', { name: 'Polska z lotu ptaka' }).isVisible(), 'starts with the map');
    await page.getByRole('combobox', { name: 'Szukaj miejsca' }).fill('sniezka');
    await page.getByRole('option').first().waitFor();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => location.hash.startsWith('#sniezka/') && window.app.flying, null, { timeout: 20000 });
    assert.equal(await page.locator('#place').textContent(), 'Śnieżka');
    await page.getByRole('button', { name: 'Zmień miejsce' }).click();
    const map = await page.locator('#map').boundingBox();
    await page.mouse.click(map.x + map.width * 0.5, map.y + map.height * 0.42);
    await page.waitForFunction(() => /^#5\d\.\d+,1\d\.\d+\//.test(location.hash), null, { timeout: 5000 });
    assert.deepEqual(errors, []);
  },

  async 'photographed walls take the place of guessed houses'() {
    // A block of 200 by 40 by 200 metres with a plain picture, served instead of the files made by narzedzia/sciany.js.
    const [x0, z0, y0] = [-100, -100, 600];
    const corner = (i) => [x0 + (i & 1) * 200, y0 + ((i >> 1) & 1) * 400, z0 + ((i >> 2) & 1) * 200];
    const position = new Float32Array(Array.from({ length: 8 }, (_, i) => corner(i)).flat());
    const index = new Uint32Array([0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6, 2, 6, 3, 3, 6, 7, 0, 4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5]);
    await MeshoptEncoder.ready;
    const { buffer, box } = packMesh([{ position, uv: new Float32Array(16).fill(0.5), index }], MeshoptEncoder);
    const wall = await flat(64, 200, 60, 40, 'webp');
    const serve = (page) => page.context().route(/\/sciany\//, (route) => {
      const url = route.request().url();
      if (url.endsWith('spis.json')) return route.fulfill({ json: { lon: CENTRES[0].lon, lat: CENTRES[0].lat, sheets: [{ box, parts: 1 }] } });
      return route.fulfill(url.endsWith('.bin') ? { body: Buffer.from(buffer), contentType: 'application/octet-stream' } : { body: wall, contentType: 'image/webp' });
    });
    const { page, errors } = await open(`#${CENTRES[0].id}/wschod`, undefined, serve);
    await page.waitForFunction(() => window.app.view.facades.sheets[0]?.state === 'ready', null, { timeout: 15000 });
    const seen = await page.evaluate(() => {
      const f = window.app.view.facades;
      return { marked: f.data.some((v) => v === 255), inScene: f.sheets[0].meshes.length };
    });
    assert.deepEqual(seen, { marked: true, inScene: 1 });
    await page.evaluate(() => window.app.fly({ id: 'tatry', name: 'Tatry', lon: 19.93, lat: 49.25, radius: 2000, clearance: 300 }));
    await page.waitForFunction(() => window.app.view.facades.sheets.length === 0, null, { timeout: 15000 });
    assert.deepEqual(errors, []);
  },

  async 'steering by hand and back'() {
    const { page, errors } = await open('#pieniny/wschod');
    await page.getByRole('button', { name: 'Steruj sam' }).click();
    const before = await page.evaluate(() => window.app.pilot.heading);
    await page.keyboard.down('ArrowRight');
    await page.waitForTimeout(500);
    await page.keyboard.up('ArrowRight');
    const after = await page.evaluate(() => window.app.pilot.heading);
    assert.ok(after - before > 5, `turned by ${after - before}`);
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => window.app.pilot.manual), false);
    assert.deepEqual(errors, []);
  },

  async 'fits a phone'() {
    const { page, errors } = await open('#gdansk/mgla', { width: 375, height: 720 });
    const outside = await page.evaluate(() => [...document.querySelectorAll('#deck button, #deck input, #where')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.left < 0 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5); }).map((e) => e.id || e.textContent));
    assert.deepEqual(outside, []);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375);
    assert.deepEqual(errors, []);
  },
};

const only = process.argv[2] ?? '';
let failed = 0;
await Promise.all(Object.entries(tests).filter(([name]) => name.includes(only)).map(async ([name, run]) => {
  const start = Date.now();
  try { await run(); console.log(`ok      ${name} (${((Date.now() - start) / 1000).toFixed(1)} s)`); } catch (error) { failed++; console.log(`FAILED  ${name}\n${error.message}`); }
}));
await browser.close();
await server.close();
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
