import test from 'node:test';
import assert from 'node:assert/strict';
import { QUALITY, Tuner, forTouch, renderRatio } from '../src/core/quality.js';

const run = (tuner, dt, seconds, loaded = true) => { for (let t = 0; t < seconds; t += dt) tuner.frame(dt, loaded); return tuner; };

test('computers get exactly the resolution they always had', () => {
  const expected = { low: [0.7, 0.7], medium: [1, 1], high: [1, 1.5] };
  for (const [level, [plain, dense]] of Object.entries(expected)) {
    assert.equal(renderRatio(QUALITY[level], 1920, 1080, 1), plain, level);
    assert.equal(renderRatio(QUALITY[level], 1440, 900, 2), dense, level);
  }
});

test('a phone gets a sharp picture, never more pixels than it has', () => {
  const ratio = (level) => renderRatio(forTouch(QUALITY[level]), 390, 844, 3);
  assert.ok(ratio('low') >= 1.4 && ratio('medium') > 1.9 && ratio('high') > 2.5 && ratio('high') <= 3);
  assert.equal(renderRatio(forTouch(QUALITY.high), 360, 640, 1.5), 1.5);
  // All of it stays below the work of a full HD monitor, give or take.
  for (const level in QUALITY) assert.ok(390 * 844 * ratio(level) ** 2 < 1920 * 1080 * 1.1);
});

test('fast devices go up, slow ones go down and stay there', () => {
  assert.equal(run(new Tuner(false), 1 / 60, 10).level, 'high');
  const slow = run(new Tuner(false), 1 / 20, 10);
  assert.equal(slow.level, 'low');
  assert.equal(slow.scale, 1, 'the picture of a computer is never shrunk');
  assert.equal(run(slow, 1 / 60, 30).level, 'low');
});

test('hitches while loading do not lower the quality for good', () => {
  assert.equal(run(new Tuner(true), 1 / 22, 10, false).level, 'medium');
  assert.equal(run(new Tuner(true), 1 / 10, 10, false).level, 'low', 'a really slow device does not wait');
});

test('a phone saving power at 30 frames a second keeps its quality', () => {
  assert.equal(run(new Tuner(true), 1 / 30, 20).level, 'medium');
});

test('a very slow phone gets a smaller picture, down to a limit', () => {
  const tuner = run(new Tuner(true), 1 / 15, 60);
  assert.equal(tuner.level, 'low');
  assert.ok(tuner.scale < 0.5 && tuner.scale > 0.3);
});
