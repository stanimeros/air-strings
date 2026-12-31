// The instrument itself: drawing strings by pinching and detecting plucks.
// Pure logic on stage pixels; update() returns the events of that frame.

import { midiForLength } from './notes.js';

const LOST_GAP_MS = 220; // after a longer tracking gap the first step is not trusted
const HELD_PINCH_MS = 150; // a pinch held this long is a drawing gesture, not a flick
const AFTER_DRAW_MS = 500; // fingers opening after a drawing must not pluck
const STRING_COOLDOWN_MS = 180;
const RELEASE_REWIND_MS = 100; // opening fingers drag the ends, so use where they were before
const TOGETHER = 0.11; // distance between two pinches that start a string, of the stage width
const FIRM_PINCH_MS = 350;
const FIRM_REACH = 0.35; // and how far apart the hands may be then; playing hands are further apart
const STROKE_MS = 400; // one stroke of a hand plays one string: following through to the next one is silent
// With a setup, a string stays where the hands stop or turn back, so the pinch can be kept for the next one.
const SHORTEST_LOCK = 0.13; // of the stage width; more than TOGETHER
const STILL_MS = 260;
const STILL = 0.009; // hands moving less than this in STILL_MS have stopped
const TURNED = 0.025; // coming back by this much means the string was finished
const PLUCKERS = [0, 1, 2]; // thumb, index and middle finger; the rest only brush strings by accident

// Speeds are pixels per second for a hand of HAND_SIZE; smaller (more distant) hands need less.
const HAND_SIZE = 215;
const SLOWEST = 320;
const MARGIN = 30;
const RETURN_MS = 900; // a stroke back over the same string this soon is the finger travelling back
const NEW_HAND_MS = 120; // a hand that just appeared cannot pluck yet

const lerp = (a, b, k) => a + (b - a) * k;

// Where the step from -> to crosses the string, or null. `k` is how far along the step, `speed` is measured across the string.
export const crossing = (string, from, to, seconds, margin = 0) => {
  const dx = string.bx - string.ax;
  const dy = string.by - string.ay;
  const length = Math.hypot(dx, dy);
  const side = (p) => (dx * (p.y - string.ay) - dy * (p.x - string.ax)) / length;
  const before = side(from);
  const after = side(to);
  if (before === 0 || before * after > 0) return null;
  const k = before / (before - after);
  const x = lerp(from.x, to.x, k);
  const y = lerp(from.y, to.y, k);
  const along = ((x - string.ax) * dx + (y - string.ay) * dy) / length;
  if (along < -margin || along > length + margin) return null;
  return {
    x,
    y,
    k,
    at: Math.min(1, Math.max(0, along / length)),
    direction: Math.sign(after - before),
    speed: Math.abs(after - before) / seconds,
  };
};

export const loudness = (speed) => Math.min(1, 0.45 + 0.55 * Math.sqrt(Math.max(0, speed - 250) / 3200));

let nextId = 1;

export class Instrument {
  // setup: the pitches of the strings to put up, in this order; empty for free drawing.
  constructor({ width, height, setup = [] }) {
    Object.assign(this, { width, height, setup, strings: [], drawing: null, mustClose: false });
    this.quietUntil = 0;
  }

  // --- strings -----------------------------------------------------------------

  add({ midi, ax, ay, bx, by }, t) {
    if (ax > bx) [ax, ay, bx, by] = [bx, by, ax, ay];
    const string = { id: nextId++, midi, ax, ay, bx, by, bornAt: t, plucks: new Map(), pluckedAt: -Infinity };
    this.strings.push(string);
    return string;
  }

  remove(string) {
    this.strings = this.strings.filter((s) => s !== string);
  }

  clear() {
    this.strings = [];
    this.drawing = null;
  }

  // The string whose line passes closest to a point, within `reach` pixels.
  nearest(point, reach = 40) {
    let best = null;
    for (const s of this.strings) {
      const dx = s.bx - s.ax;
      const dy = s.by - s.ay;
      const k = Math.min(1, Math.max(0, ((point.x - s.ax) * dx + (point.y - s.ay) * dy) / (dx * dx + dy * dy)));
      const d = Math.hypot(point.x - s.ax - k * dx, point.y - s.ay - k * dy);
      if (d < reach) [best, reach] = [s, d];
    }
    return best;
  }

  // --- setup -------------------------------------------------------------------

  // Which string of the setup comes next: its index, or -1 when all are up (or there is no setup).
  get step() {
    return this.setup.findIndex((_, i) => !this.strings.some((string) => string.step === i));
  }

  // Where a pull has come to its end, or undefined while it is still going on.
  finished(trail, t) {
    const length = (p) => Math.hypot(p.bx - p.ax, p.by - p.ay) / this.width;
    const now = trail.at(-1);
    const longest = trail.reduce((a, b) => (length(b) > length(a) ? b : a));
    if (length(longest) < SHORTEST_LOCK) return undefined;
    if (length(longest) - length(now) > TURNED) return longest;
    const recent = trail.filter((p) => p.t >= t - STILL_MS);
    const moved = Math.max(...recent.flatMap((p) => [Math.hypot(p.ax - now.ax, p.ay - now.ay), Math.hypot(p.bx - now.bx, p.by - now.by)]));
    return trail[0].t < t - STILL_MS && length(now) >= SHORTEST_LOCK && moved < STILL * this.width ? now : undefined;
  }

  place(end, t, events) {
    const { step } = this;
    this.drawing = null;
    this.quietUntil = t + AFTER_DRAW_MS;
    const string = this.add({ ...end, midi: this.setup[step] ?? end.midi }, t);
    if (step >= 0) Object.assign(string, { step });
    events.push({ type: 'string', string });
  }

  // --- per frame ---------------------------------------------------------------

  update(hands, t) {
    const events = [];
    this.draw(hands, t, events);
    // While a setup is being put up, moving hands stay silent.
    if (!this.drawing && this.step < 0) for (const hand of hands) this.pluck(hand, t, events);
    return events;
  }

  draw(hands, t, events) {
    if (this.setup.length && this.step < 0) return; // a finished setup takes no more strings
    const [a, b] = hands;
    if (this.drawing) {
      const { trail, hands: owners } = this.drawing;
      const lost = owners.some((hand) => !hands.includes(hand));
      if (!lost && owners.every((hand) => hand.pinch)) {
        const [p, q] = owners.map((hand) => hand.pinchPoint);
        const midi = this.pitchFor(p, q, this.drawing.midi);
        Object.assign(this.drawing, { ax: p.x, ay: p.y, bx: q.x, by: q.y, midi });
        trail.push({ t, ax: p.x, ay: p.y, bx: q.x, by: q.y, midi });
        const end = this.step >= 0 && this.finished(trail, t);
        if (end) {
          this.mustClose = true;
          this.place(end, t, events);
        }
        return;
      }
      this.finishDrawing(t, events);
      return;
    }
    if (hands.length < 2 || !a.pinch || !b.pinch) {
      if (hands.some((hand) => hand.seen && !hand.pinch)) this.mustClose = false;
      return;
    }
    this.quietUntil = Math.max(this.quietUntil, t + 150);
    if (!a.seen || !b.seen) return;
    const p = a.pinchPoint;
    const q = b.pinchPoint;
    // Normally the hands start together. If the camera missed that moment, two firm,
    // level pinches held for a little while count as well.
    const apart = Math.hypot(p.x - q.x, p.y - q.y) / this.width;
    const firm = [a, b].every((hand) => hand.tightSince !== null && t - hand.tightSince > FIRM_PINCH_MS);
    if (apart <= TOGETHER) this.mustClose = false;
    if (this.mustClose) return;
    if (apart > TOGETHER && !(firm && apart < FIRM_REACH && Math.abs(p.y - q.y) < 0.3 * Math.abs(p.x - q.x))) return;
    this.drawing = { hands: [a, b], trail: [], since: t, midi: this.pitchFor(p, q), ax: p.x, ay: p.y, bx: q.x, by: q.y };
  }

  finishDrawing(t, events) {
    const { trail } = this.drawing;
    this.drawing = null;
    this.quietUntil = t + AFTER_DRAW_MS;
    const end = trail.findLast((p) => p.t <= t - RELEASE_REWIND_MS) ?? trail[0];
    if (!end || Math.hypot(end.bx - end.ax, end.by - end.ay) < this.width * 0.06) return;
    this.place(end, t, events); // with the note that was on screen
  }

  pitchFor(p, q, current) {
    if (this.step >= 0) return this.setup[this.step];
    return midiForLength(Math.hypot(q.x - p.x, q.y - p.y) / this.width, current);
  }

  pluck(hand, t, events) {
    if (!hand.seen || t < this.quietUntil || hand.t - hand.tBefore > LOST_GAP_MS || t - hand.since < NEW_HAND_MS) return;
    // Once a setup is up nothing can be drawn, so fingers close together are just fingers.
    if (!this.setup.length && hand.pinch && t - hand.pinchSince > HELD_PINCH_MS) return;
    const scale = Math.min(1.4, Math.max(0.7, hand.size / HAND_SIZE));
    const seconds = (hand.t - hand.tBefore) / 1000;
    if (t - (hand.pluckedAt ?? -Infinity) < STROKE_MS) return;
    let hit = null;
    for (const string of this.strings) {
      if (t - string.pluckedAt < STRING_COOLDOWN_MS) continue;
      const last = string.plucks.get(hand.id);
      for (const finger of PLUCKERS) {
        const c = crossing(string, hand.rawBefore[finger], hand.raw[finger], seconds, MARGIN);
        if (!c || c.speed < scale * SLOWEST) continue;
        if (last && last.direction !== c.direction && t - last.t < RETURN_MS) continue;
        if (!hit || c.k < hit.k) hit = { ...c, finger, string }; // the first one on the way
      }
    }
    if (!hit) return;
    const { string, direction, speed } = hit;
    hand.pluckedAt = t;
    string.plucks.set(hand.id, { t, direction });
    string.pluckedAt = t;
    events.push({ type: 'pluck', ...hit, midi: string.midi, velocity: loudness(speed / scale), hand: hand.id });
  }
}
