// The sheet with the map of Poland: ready flights, search and any point you click.
import { project, unproject } from '../core/geo.js';
import { CENTRES, PLACES, customPlace } from '../core/places.js';
import { findAddresses, readGazetteer, search } from '../core/search.js';
import MAP from '../data/map.json';

// Where a name goes so that neighbours in the south do not collide.
const SIDE = { tatry: 'left', 'morskie-oko': 'under', pieniny: 'up', krakow: 'left', ojcow: 'up', gdansk: 'left', bieszczady: 'corner', kazimierz: 'left', namyslow: 'up', karkonosze: 'up', sniezka: 'up', boguszow: 'under' };
const RADIUS = { szczyt: [2400, 210], 'przełęcz': [2200, 200], jezioro: [2400, 220], zamek: [600, 100], miejscowość: [900, 125], adres: [420, 75], wodospad: [1200, 170], wyspa: [1800, 180], latarnia: [1000, 130] };

const share = (lon, lat) => { const p = project(lon, lat); return { x: (p.u - MAP.u0) / (MAP.u1 - MAP.u0), y: (p.v - MAP.v0) / (MAP.v1 - MAP.v0) }; };
const $ = (id) => document.getElementById(id);

export class Atlas {
  constructor(onChoose) {
    this.onChoose = onChoose;
    this.sheet = $('atlas');
    this.input = $('query');
    this.list = $('found');
    this.results = [];
    this.active = -1;
    for (const place of [...PLACES, ...CENTRES]) {
      const centre = CENTRES.includes(place);
      const pin = this.pin(place);
      if (centre) pin.classList.add('small');
      $('pins').append(pin);
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.textContent = place.name;
      b.title = place.region;
      b.dataset.id = place.id;
      b.addEventListener('click', () => this.choose(place));
      li.append(b);
      $(centre ? 'centres' : 'flights').append(li);
    }
    this.spot = this.pin({ id: '', name: '', lon: 0, lat: 0 });
    this.spot.className = 'spot';
    this.spot.hidden = true;
    $('pins').append(this.spot);
    $('map').addEventListener('click', (e) => this.point(e));
    $('atlas-close').addEventListener('click', () => this.close());
    this.input.addEventListener('focus', () => this.loadNames());
    this.input.addEventListener('input', () => this.find());
    this.input.addEventListener('keydown', (e) => this.key(e));
    this.list.addEventListener('pointerdown', (e) => {
      const li = e.target.closest('li[data-i]');
      if (li) { e.preventDefault(); this.take(Number(li.dataset.i)); }
    });
    this.input.addEventListener('blur', () => this.showList(false));
  }

  pin(place) {
    const b = document.createElement('button');
    const at = share(place.lon, place.lat);
    b.style.left = `${at.x * 100}%`;
    b.style.top = `${at.y * 100}%`;
    b.className = SIDE[place.id] ?? '';
    b.dataset.id = place.id;
    const span = document.createElement('span');
    span.textContent = place.name;
    b.append(span);
    // The list under the map leads to the same places, so the keyboard need not go through both.
    b.tabIndex = -1;
    if (place.id) b.addEventListener('click', (e) => { e.stopPropagation(); this.choose(place); });
    return b;
  }

  /** Marks where the flight is. */
  mark(place) {
    for (const b of this.sheet.querySelectorAll('[data-id]')) b.setAttribute('aria-current', String(b.dataset.id === place.id));
    this.spot.hidden = !place.custom;
    if (!place.custom) return;
    const at = share(place.lon, place.lat);
    this.spot.style.left = `${at.x * 100}%`;
    this.spot.style.top = `${at.y * 100}%`;
    this.spot.firstChild.textContent = /°/.test(place.name) ? '' : place.name;
  }

  point(event) {
    const box = $('map').getBoundingClientRect();
    const u = MAP.u0 + ((event.clientX - box.left) / box.width) * (MAP.u1 - MAP.u0);
    const v = MAP.v0 + ((event.clientY - box.top) / box.height) * (MAP.v1 - MAP.v0);
    const { lon, lat } = unproject(u, v);
    this.choose(customPlace(lon, lat));
  }

  loadNames() {
    this.names ??= import('../data/gazetteer.json').then((m) => readGazetteer(m.default));
    return this.names;
  }

  async find() {
    const query = this.input.value;
    const names = await this.loadNames();
    if (query !== this.input.value) return;
    this.show(query, search(names, query));
    // Not a town: perhaps a street. The question goes to the state register of addresses, once typing stops.
    clearTimeout(this.wait);
    if (query.trim().length > 4 && (this.results.length < 3 || /[\d,]/.test(query))) {
      this.wait = setTimeout(async () => {
        const found = await findAddresses(query).catch(() => []);
        if (query === this.input.value && found.length) this.show(query, [...found, ...search(names, query, 3)]);
      }, 450);
    }
  }

  show(query, results) {
    this.results = results;
    this.active = this.results.length ? 0 : -1;
    this.list.replaceChildren(...this.results.map((p, i) => {
      const li = document.createElement('li');
      li.role = 'option';
      li.id = `found-${i}`;
      li.dataset.i = i;
      const small = document.createElement('span');
      small.textContent = `${p.kind}, ${p.region}`;
      li.append(p.name, small);
      return li;
    }));
    if (query.trim() && !this.results.length) {
      const li = document.createElement('li');
      li.className = 'none';
      li.textContent = 'Nie ma takiej nazwy w spisie. Spróbuj: miasto, ulica numer.';
      this.list.append(li);
    }
    this.showList(Boolean(query.trim()));
    this.highlight();
  }

  showList(on) {
    this.list.hidden = !on;
    this.input.setAttribute('aria-expanded', String(on));
  }

  highlight() {
    [...this.list.children].forEach((li, i) => li.setAttribute('aria-selected', String(i === this.active)));
    this.input.setAttribute('aria-activedescendant', this.active >= 0 ? `found-${this.active}` : '');
  }

  key(event) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const n = this.results.length;
      if (n) this.active = (this.active + (event.key === 'ArrowDown' ? 1 : n - 1)) % n;
      this.highlight();
    } else if (event.key === 'Enter' && this.active >= 0) this.take(this.active);
    else if (event.key === 'Escape') {
      event.stopPropagation();
      if (this.input.value) { this.input.value = ''; this.showList(false); } else this.close();
    }
  }

  take(i) {
    const p = this.results[i];
    this.input.value = '';
    this.input.blur();
    const near = [...CENTRES, ...PLACES].find((q) => q.name === p.name && Math.hypot(q.lon - p.lon, q.lat - p.lat) < 0.03);
    if (near) return this.choose(near);
    const [radius, clearance] = RADIUS[p.kind] ?? [2000, 200];
    this.choose({ ...customPlace(p.lon, p.lat, p.name, p.region), radius, clearance, after: ['miejscowość', 'adres', 'zamek'].includes(p.kind) ? 135 : undefined });
  }

  choose(place) {
    this.close();
    this.onChoose(place);
  }

  get isOpen() { return !this.sheet.classList.contains('closed'); }

  open() {
    this.sheet.classList.remove('closed');
    $('stage').classList.add('choosing');
  }

  close() {
    this.sheet.classList.add('closed');
    $('stage').classList.remove('choosing');
  }
}
