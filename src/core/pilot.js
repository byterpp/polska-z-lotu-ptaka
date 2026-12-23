// Moves the camera: by itself along the loop, or as the person steers. Knows nothing about drawing.
import { START, altitudeAt, cruise, loopPoint, loopVelocity, planAltitudes, turnFor, viewHeading } from './flight.js';

const RAD = Math.PI / 180;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
/** Shortest way from one heading to another, degrees. */
export const angleTo = (from, to) => ((((to - from) % 360) + 540) % 360) - 180;
/** Share of the remaining way covered in dt, independent of frame rate. */
const ease = (dt, rate) => 1 - Math.exp(-dt * rate);

export class Pilot {
  constructor() {
    this.eye = { x: 0, y: 1000, z: 0 };
    this.heading = 0;
    this.pitch = -8;
    this.roll = 0;
    this.speed = 1;
    this.manual = false;
    this.paused = false;
    this.lift = 1;      // height above the planned path, as a multiple of clearance
    this.look = { x: 0, y: 0, rest: 0 };
    this.keys = new Set();
  }

  /** Prepares a flight whose first view faces `heading`. `ground(x, z)` gives heights. */
  start(place, heading, ground) {
    this.place = place;
    this.ground = ground;
    this.turn = turnFor(place, heading);
    this.path = planAltitudes(place, ground, this.turn);
    this.t = START;
    this.manual = false;
    this.lift = 1;
    this.velocity = cruise(place);
    this.look = { x: 0, y: 0, rest: 0 };
    this.follow(1000);
  }

  setManual(on) {
    if (on === this.manual) return;
    this.manual = on;
    if (on) {
      this.heading += this.look.x;
      this.pitch = clamp(this.pitch + this.look.y, -60, 40);
      this.look = { x: 0, y: 0, rest: 0 };
      this.throttle = cruise(this.place);
      return;
    }
    // Back to the loop at its nearest point; the camera glides there instead of jumping.
    let best = Infinity;
    for (let i = 0; i < 360; i++) {
      const p = loopPoint(this.place, i * RAD, this.turn);
      const d = Math.hypot(p.x - this.eye.x, p.z - this.eye.z);
      if (d < best) { best = d; this.t = i * RAD; }
    }
    this.returning = 1;
    this.from = { ...this.eye };
  }

  /** Dragging looks around during the automatic flight and steers when flying by hand. */
  drag(dx, dy) {
    if (this.manual) {
      this.heading += dx;
      this.pitch = clamp(this.pitch + dy, -70, 50);
    } else {
      this.look.x = clamp(this.look.x + dx, -170, 170);
      this.look.y = clamp(this.look.y + dy, -55, 40);
      this.look.rest = 2.5;
    }
  }

  /** Mouse wheel: higher or lower on the loop, faster or slower by hand. */
  wheel(amount) {
    if (this.manual) this.throttle = clamp(this.throttle * Math.exp(-amount * 0.15), 4, 900);
    else this.lift = clamp(this.lift * Math.exp(amount * 0.12), 0.45, 8);
  }

  update(dt) {
    if (!this.place) return;
    if (this.manual) this.steer(dt);
    else {
      if (!this.paused) this.t += (dt * this.velocity * this.speed) / loopVelocity(this.place, this.t, this.turn).speed;
      this.follow(dt);
    }
  }

  follow(dt) {
    const p = loopPoint(this.place, this.t, this.turn);
    const y = altitudeAt(this.path, this.t) + (this.lift - 1) * this.place.clearance;
    const target = { x: p.x, y: Math.max(y, this.ground(p.x, p.z) + 30), z: p.z };
    if (this.returning > 0) {
      this.returning = Math.max(0, this.returning - dt / 4);
      const s = this.returning ** 2 * (3 - 2 * this.returning);
      for (const k of ['x', 'y', 'z']) this.eye[k] = target[k] + (this.from[k] - target[k]) * s;
      this.eye.y = Math.max(this.eye.y, this.ground(this.eye.x, this.eye.z) + 40);
    } else Object.assign(this.eye, target);

    const heading = viewHeading(this.place, this.t, this.turn);
    const change = angleTo(viewHeading(this.place, this.t - 0.02, this.turn), heading) / 0.02;
    // Look a little down, and further down when the place is close below.
    const distance = Math.hypot(p.x, p.z);
    const down = Math.atan2(this.eye.y - this.ground(0, 0), Math.max(distance, this.place.radius * 0.45)) / RAD;
    const pitch = -clamp(4 + down * 0.55, 4, 20);
    const k = dt >= 100 ? 1 : ease(dt, 1.6);
    this.heading += angleTo(this.heading, heading) * k;
    this.pitch += (pitch - this.pitch) * k;
    this.roll += (clamp(-change * 0.05, -9, 9) - this.roll) * k;
    if (this.look.rest > 0) this.look.rest -= dt;
    else { this.look.x -= this.look.x * ease(dt, 1.2); this.look.y -= this.look.y * ease(dt, 1.2); }
  }

  steer(dt) {
    const has = (...codes) => codes.some((c) => this.keys.has(c));
    const side = (has('KeyD', 'ArrowRight') ? 1 : 0) - (has('KeyA', 'ArrowLeft') ? 1 : 0);
    const rise = (has('ArrowUp') ? 1 : 0) - (has('ArrowDown') ? 1 : 0);
    const gas = (has('KeyW') ? 1 : 0) - (has('KeyS') ? 1 : 0);
    this.heading += side * 38 * dt;
    this.pitch = clamp(this.pitch + rise * 26 * dt, -70, 50);
    this.throttle = clamp(this.throttle * Math.exp(gas * dt * 1.1), 4, 900);
    this.roll += (-side * 14 - this.roll) * ease(dt, 3);
    if (this.paused) return;
    const step = this.throttle * this.speed * dt;
    const flat = Math.cos(this.pitch * RAD) * step;
    this.eye.x += Math.sin(this.heading * RAD) * flat;
    this.eye.z -= Math.cos(this.heading * RAD) * flat;
    this.eye.y = Math.min(12000, this.eye.y + Math.sin(this.pitch * RAD) * step);
    // The ground pushes the bird up gently before it touches it.
    const floor = this.ground(this.eye.x, this.eye.z) + 14;
    if (this.eye.y < floor) { this.eye.y = floor; if (this.pitch < 0) this.pitch += -this.pitch * ease(dt, 3); }
  }

  /** Final angles of the camera in degrees. */
  get view() {
    return { heading: this.heading + (this.manual ? 0 : this.look.x), pitch: clamp(this.pitch + (this.manual ? 0 : this.look.y), -85, 80), roll: this.roll };
  }
}
