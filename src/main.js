import '@fontsource-variable/archivo/standard.css';
import './ui/style.css';
import { Frame } from './core/geo.js';
import { sunrise, sunPosition, sunVector, clockText, dayText } from './core/sun.js';
import { MODES, hashOf, parseHash } from './core/places.js';
import { Pilot } from './core/pilot.js';
import { WorkerPool } from './tiles/pool.js';
import { CREDITS } from './tiles/sources.js';
import { View, QUALITY } from './render/view.js';
import { Atlas } from './ui/atlas.js';
import { Labels } from './ui/labels.js';

const $ = (id) => document.getElementById(id);
const stage = $('stage');
const canvas = $('view');
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const saved = (key, fallback) => { try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; } };
const save = (key, value) => { try { localStorage.setItem(key, value); } catch { /* private window */ } };

let view;
const pool = new WorkerPool(Math.min(6, Math.max(2, (navigator.hardwareConcurrency || 4) - 2)), () => new Worker(new URL('./tiles/tile.worker.js', import.meta.url), { type: 'module' }));
try {
  view = new View(canvas, pool, QUALITY.medium);
} catch {
  stage.innerHTML = '<p id="help" class="on" style="bottom:50%">Ta przeglądarka nie obsługuje WebGL 2 z teksturami zmiennoprzecinkowymi. Otwórz stronę w aktualnym Chrome, Edge, Firefoksie albo Safari.</p>';
  throw new Error('WebGL 2 with float targets is required');
}

const pilot = new Pilot();
const labels = new Labels($('labels'));
let { place, mode } = parseHash(location.hash);
let frame;
let minutes = mode.after; // since sunrise
let clockRuns = true;
let turn = 0;
let flying = false;
let waiting = false; // the view is loading behind the curtain

/* ---------- time and sun ---------- */

function setSun() {
  const time = sunrise(mode.date, place.lon, place.lat) + minutes * 60000;
  const at = sunPosition(time, place.lon, place.lat);
  const v = sunVector(at);
  view.sun.set(v.x, v.y, v.z);
  $('clock').textContent = clockText(time);
  $('minutes').value = Math.round(minutes);
  $('minutes').setAttribute('aria-valuetext', `${dayText(time)}, ${clockText(time)}`);
  return at;
}

/* ---------- choosing a flight ---------- */

function say(text, seconds = 5) {
  $('help').textContent = text;
  $('help').classList.add('on');
  clearTimeout(say.timer);
  say.timer = setTimeout(() => $('help').classList.remove('on'), seconds * 1000);
}

async function fly(next) {
  const mine = ++turn;
  place = next;
  frame = new Frame(place.lon, place.lat);
  atlas.mark(place);
  history.replaceState(null, '', hashOf(place, mode));
  document.title = `${place.name}: Polska z lotu ptaka`;
  $('place').textContent = place.name;
  $('facts').textContent = place.region;
  $('veil').classList.add('on');
  progress(0);
  flying = false;
  if (place.custom) say('Wczytuję teren…', 60);
  await new Promise((done) => setTimeout(done, calm ? 0 : 260));
  if (mine !== turn) return;
  view.region.close();
  labels.set([]);
  view.terrain.open(frame);
  minutes = mode.after;
  clockRuns = true;
  try {
    if (!(await view.region.open(frame, 0, 0)) || mine !== turn) return;
  } catch {
    if (mine === turn) say('Nie udało się pobrać terenu. Sprawdź połączenie i wybierz miejsce jeszcze raz.', 20);
    return;
  }
  $('help').classList.remove('on');
  const sun = setSun();
  pilot.start(place, sun.azimuth + (place.side ?? 35) + (mode.turn ?? 0), (x, z) => view.region.height(x, z));
  if (!pilot.paused && calm) setPaused(true);
  setManual(false);
  view.cut();
  flying = true;
  loadLabels(mine);
  // The curtain goes up when the view is mostly sharp, or after a few seconds on a slow connection.
  const since = performance.now();
  waiting = true;
  while (mine === turn && performance.now() - since < 7000 && view.terrain.progress < 0.72) await new Promise((done) => setTimeout(done, 100));
  if (mine !== turn) return;
  waiting = false;
  view.cut();
  $('veil').classList.remove('on');
}

async function loadLabels(mine) {
  const tiles = [];
  for (const [zoom, reach] of [[12, 1], [10, 1]]) {
    const at = frame.tileAt(0, 0, zoom);
    for (let b = -reach; b <= reach; b++) for (let a = -reach; a <= reach; a++) tiles.push({ z: zoom, x: Math.floor(at.x) + a, y: Math.floor(at.y) + b });
  }
  const { labels: found } = await pool.run({ type: 'labels', tiles, lon: place.lon, lat: place.lat }).catch(() => ({ labels: [] }));
  if (mine !== turn) return;
  // The place you came for is always named, also when the map calls it a little differently.
  const known = found.find((l) => Math.hypot(l.x, l.z) < 700 && (l.name.includes(place.name) || place.name.includes(l.name)));
  if (known) known.weight = 400;
  else if (!/°/.test(place.name)) found.push({ kind: 'place', name: place.name, x: 0, z: 0, weight: 400 });
  labels.set(found);
}

function progress(share) {
  const bar = $('progress');
  bar.style.transform = `scaleX(${share})`;
  bar.classList.toggle('done', share >= 1);
}

function setMode(next, instant = false) {
  mode = next;
  for (const b of $('modes').children) {
    b.setAttribute('aria-checked', String(b.dataset.id === mode.id));
    b.tabIndex = b.dataset.id === mode.id ? 0 : -1;
  }
  view.setLook(mode.id, instant);
  if (instant) return;
  minutes = mode.after;
  clockRuns = true;
  history.replaceState(null, '', hashOf(place, mode));
  setSun();
}

/* ---------- controls ---------- */

function setPaused(on) {
  pilot.paused = on;
  $('play').textContent = on ? 'Leć' : 'Zatrzymaj';
  $('play').setAttribute('aria-pressed', String(on));
}

function setManual(on) {
  pilot.setManual(on);
  $('steer').setAttribute('aria-pressed', String(on));
  if (on) {
    setPaused(false);
    say(matchMedia('(pointer: coarse)').matches ? 'Przeciągaj palcem, żeby skręcać' : 'Myszka lub strzałki: kierunek. W i S: szybciej i wolniej. Esc: powrót na trasę', 8);
    canvas.focus();
  }
}

for (const m of MODES) {
  const b = document.createElement('button');
  b.role = 'radio';
  b.dataset.id = m.id;
  b.textContent = m.name;
  b.addEventListener('click', () => setMode(m));
  $('modes').append(b);
}
$('modes').addEventListener('keydown', (e) => {
  const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
  if (!step) return;
  e.stopPropagation();
  const next = MODES[(MODES.indexOf(mode) + step + MODES.length) % MODES.length];
  setMode(next);
  $('modes').children[MODES.indexOf(next)].focus();
});

$('minutes').addEventListener('input', (e) => { minutes = Number(e.target.value); clockRuns = false; setSun(); });
$('play').addEventListener('click', () => setPaused(!pilot.paused));
$('steer').addEventListener('click', () => setManual(!pilot.manual));
const setNames = (on) => { labels.on = on; $('names').setAttribute('aria-pressed', String(on)); save('nazwy', on ? '1' : '0'); };
$('names').addEventListener('click', () => setNames(!labels.on));
const setMenu = (on) => { $('menu').hidden = !on; $('more').setAttribute('aria-expanded', String(on)); };
$('more').addEventListener('click', () => setMenu($('menu').hidden));
document.addEventListener('pointerdown', (e) => { if (!$('menu').hidden && !e.target.closest('#menu, #more')) setMenu(false); });
$('open-atlas').addEventListener('click', () => atlas.open());
$('speed').addEventListener('change', (e) => { pilot.speed = Number(e.target.value); });
$('hide').addEventListener('click', () => { setMenu(false); hidePanels(true); });
$('link').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(location.href); say('Link skopiowany'); } catch { say(location.href, 12); }
});
$('photo').addEventListener('click', () => {
  setMenu(false);
  view.render(0);
  canvas.toBlob((blob) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${place.name} ${$('clock').textContent.replace(':', '.')}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  });
});
for (const [what, who, url] of CREDITS) {
  const dt = document.createElement('dt');
  dt.textContent = what;
  const dd = document.createElement('dd');
  const a = document.createElement('a');
  Object.assign(a, { href: url, target: '_blank', rel: 'noopener', textContent: who });
  dd.append(a);
  const row = document.createElement('div');
  row.append(dt, dd);
  $('credits').append(row);
}

function hidePanels(on) {
  stage.classList.toggle('bare', on);
  if (on) say('H pokazuje panele z powrotem', 3);
}

/* ---------- mouse, touch and keyboard on the view ---------- */

canvas.tabIndex = 0;
let held = null;
canvas.addEventListener('pointerdown', (e) => {
  if (stage.classList.contains('bare') && e.pointerType === 'touch') hidePanels(false);
  if (atlas.isOpen) atlas.close();
  held = { id: e.pointerId, x: e.clientX, y: e.clientY };
  canvas.setPointerCapture(e.pointerId);
  canvas.classList.add('held');
});
canvas.addEventListener('pointermove', (e) => {
  if (held?.id !== e.pointerId) return;
  const k = view.camera.fov / canvas.clientHeight;
  const sign = pilot.manual ? 1 : -1;
  pilot.drag((e.clientX - held.x) * k * sign, -(e.clientY - held.y) * k * sign);
  held.x = e.clientX;
  held.y = e.clientY;
});
for (const end of ['pointerup', 'pointercancel']) canvas.addEventListener(end, () => { held = null; canvas.classList.remove('held'); });
canvas.addEventListener('wheel', (e) => { e.preventDefault(); pilot.wheel(Math.sign(e.deltaY)); }, { passive: false });

const typing = (e) => e.target.closest?.('input, select, textarea');
addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || (typing(e) && e.target.type !== 'range')) return;
  if (e.key === 'Escape') {
    if (!$('menu').hidden) setMenu(false);
    else if (stage.classList.contains('bare')) hidePanels(false);
    else if (atlas.isOpen) atlas.close();
    else if (pilot.manual) setManual(false);
    return;
  }
  const flight = /^(Arrow|Key[WASD])/.test(e.code);
  if (flight && pilot.manual && !typing(e)) { pilot.keys.add(e.code); e.preventDefault(); return; }
  if (e.repeat) return;
  if (e.code === 'Space' && !e.target.closest('button')) { e.preventDefault(); setPaused(!pilot.paused); }
  else if (e.code === 'KeyH') hidePanels(!stage.classList.contains('bare'));
  else if (e.code === 'KeyN') setNames(!labels.on);
  else if (e.code === 'KeyM') atlas.isOpen ? atlas.close() : atlas.open();
  else if (/^Digit[123]$/.test(e.code)) setMode(MODES[Number(e.code.slice(5)) - 1]);
});
addEventListener('keyup', (e) => pilot.keys.delete(e.code));
addEventListener('blur', () => pilot.keys.clear());
addEventListener('resize', () => view.resize());
addEventListener('hashchange', () => {
  const next = parseHash(location.hash);
  if (next.mode !== mode) setMode(next.mode);
  if (next.place.id !== place.id) fly(next.place);
});

/* ---------- quality ---------- */

const quality = { choice: saved('jakosc', 'auto'), level: 'medium', slow: 0, fast: 0 };
function setQuality(level) {
  if (level === quality.level) return;
  quality.level = level;
  view.setQuality(QUALITY[level]);
}
$('quality').value = quality.choice in QUALITY ? quality.choice : 'auto';
$('quality').addEventListener('change', (e) => {
  quality.choice = e.target.value;
  save('jakosc', quality.choice);
  Object.assign(quality, { slow: 0, fast: 0, settled: false });
  if (quality.choice !== 'auto') setQuality(quality.choice);
});
if (quality.choice in QUALITY) setQuality(quality.choice);

/** In automatic mode: down after two slow seconds, up once if there is plenty of room. */
function tuneQuality(dt) {
  if (quality.choice !== 'auto' || document.hidden || dt > 0.25) return;
  const loaded = view.terrain.progress > 0.9;
  if (dt > 1 / 32) { quality.slow += dt; quality.fast = 0; } else { quality.slow = Math.max(0, quality.slow - dt * 0.5); quality.fast += loaded && dt < 1 / 50 ? dt : 0; }
  const order = ['low', 'medium', 'high'];
  const at = order.indexOf(quality.level);
  if (quality.slow > 2 && at > 0) { quality.settled = true; quality.slow = 0; setQuality(order[at - 1]); }
  else if (quality.fast > 3 && at < 2 && !quality.settled) { quality.fast = 0; quality.settled = at === 1; setQuality(order[at + 1]); }
}

/* ---------- frame ---------- */

const RAD = Math.PI / 180;
const compass = ['północ', 'północny wschód', 'wschód', 'południowy wschód', 'południe', 'południowy zachód', 'zachód', 'północny zachód'];
let last = performance.now();
let shown = 0;

function step(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  tuneQuality((now - last) / 1000);
  last = now;
  if (flying) {
    // Time runs ten times faster than on a clock, until the morning is well under way.
    if (clockRuns && !waiting && !pilot.paused && minutes < mode.after + 75) { minutes += (dt * 10) / 60; setSun(); }
    if (!waiting) pilot.update(dt);
    view.eye.set(pilot.eye.x, pilot.eye.y, pilot.eye.z);
    const { heading, pitch, roll } = pilot.view;
    view.camera.rotation.set(pitch * RAD, -heading * RAD, roll * RAD);
    if (pilot.manual) view.region.follow(view.eye);
    view.render(dt);
    const [w, h] = [canvas.clientWidth, canvas.clientHeight];
    labels.update(dt, {
      eye: view.eye, width: w, height: h, ground: (x, z) => view.region.height(x, z), sees: (a, b) => view.region.sees(a, b),
      toScreen: (x, y, z) => { const p = view.project(x, y, z); return p && [(p.x * 0.5 + 0.5) * w, (0.5 - p.y * 0.5) * h]; },
    });
    if (now - shown > 250) {
      shown = now;
      const share = view.terrain.progress;
      progress(share > 0.97 ? 1 : 0.15 + share * 0.8);
      const direction = compass[Math.round((((heading % 360) + 360) % 360) / 45) % 8];
      $('facts').textContent = [place.region, `${Math.round(pilot.eye.y)} m n.p.m.`, `patrzysz na ${direction}`].filter(Boolean).join(' · ');
    }
  }
  requestAnimationFrame(step);
}

const atlas = new Atlas(fly);
stage.insertAdjacentHTML('beforeend', '<div id="progress" aria-hidden="true"></div>');
setNames(saved('nazwy', '1') === '1');
setPaused(false);
setMode(mode, true);
if (location.hash) atlas.close(); else atlas.open();
fly(place);
requestAnimationFrame(step);
if (import.meta.env.DEV) window.app = { view, pilot, labels, atlas, fly, setMode, setSun, set minutes(v) { minutes = v; clockRuns = false; setSun(); }, get flying() { return flying && !waiting; } };
