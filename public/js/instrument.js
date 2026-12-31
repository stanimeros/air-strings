// The instrument itself: drawing strings by pinching and detecting plucks.
// Pure logic on stage pixels; update() returns the events of that frame.

import { midiForLength } from './notes.js';

const LOST_GAP_MS = 220; // after a longer tracking gap the first step is not trusted
const AFTER_DRAW_MS = 500; // fingers opening after a drawing must not pluck
const RELEASE_REWIND_MS = 100; // opening fingers drag the ends, so use where they were before
const TOGETHER = 0.24; // a string starts between two pinches this close, of the stage width
const MET_MS = 400; // or that were, this short ago: hands pull apart fast
const SURE_MS = 60; // a pinch, or a hand letting go, counts after this long
const SHORTEST = 0.09;
const PULLED = 0.04; // two pinches that only touched and let go are no string: it has to grow this much
const HELD_STILL_MS = 300; // hands that rest this long mean the note on screen: it gets harder to change
const HELD_STILL = 0.012; // resting: moving less than this, of the stage width
const OPENING = 0.05; // thumb and index this much further apart than before: letting go has begun
const HELD_PINCH_MS = 150; // fingers pinched this long are about to draw, not play
const NEW_HAND_MS = 80; // a hand that just appeared did not cross anything
const CLEAR = 10; // a finger trembling this close to a string it just played does not play it again
const INDEX = 1;

// Speeds are pixels per second for a hand of HAND_SIZE; smaller (more distant) hands need less.
const HAND_SIZE = 215;
const SLOWEST = 150; // slower than this is a finger resting, not touching
const MARGIN = 30;

const lerp = (a, b, k) => a + (b - a) * k;

// Distance from the string's line in pixels, with a sign for the side.
const sideOf = ({ ax, ay, bx, by }, p) => ((bx - ax) * (p.y - ay) - (by - ay) * (p.x - ax)) / Math.hypot(bx - ax, by - ay);

// Where the step from -> to crosses the string, or null. `speed` is measured across the string.
export const crossing = (string, from, to, seconds, margin = 0) => {
  const dx = string.bx - string.ax;
  const dy = string.by - string.ay;
  const length = Math.hypot(dx, dy);
  const before = sideOf(string, from);
  const after = sideOf(string, to);
  if (before === 0 || before * after > 0) return null;
  const k = before / (before - after);
  const x = lerp(from.x, to.x, k);
  const y = lerp(from.y, to.y, k);
  const along = ((x - string.ax) * dx + (y - string.ay) * dy) / length;
  if (along < -margin || along > length + margin) return null;
  return {
    x,
    y,
    at: Math.min(1, Math.max(0, along / length)),
    direction: Math.sign(after - before),
    speed: Math.abs(after - before) / seconds,
  };
};

export const loudness = (speed) => Math.min(1, 0.35 + 0.65 * Math.sqrt(Math.max(0, speed - 150) / 3200));

let nextId = 1;

export class Instrument {
  constructor({ width, height }) {
    Object.assign(this, { width, height, strings: [], drawing: null, mustOpen: false, opened: new Set(), metAt: -Infinity, closest: Infinity });
    this.quietUntil = 0;
  }

  // --- strings -----------------------------------------------------------------

  add({ midi, ax, ay, bx, by }, t) {
    if (ax > bx) [ax, ay, bx, by] = [bx, by, ax, ay];
    const string = { id: nextId++, midi, ax, ay, bx, by, bornAt: t, touching: new Set() };
    this.strings.push(string);
    return string;
  }

  remove(string) {
    this.strings = this.strings.filter((s) => s !== string);
  }

  clear() {
    this.strings = [];
    this.cancelDrawing();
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

  // Drops the string between the hands. Returns whether there was one.
  cancelDrawing() {
    if (!this.drawing) return false;
    this.drawing = null;
    this.mustOpen = true;
    this.opened.clear();
    this.metAt = -Infinity;
    return true;
  }

  // --- per frame ---------------------------------------------------------------

  update(hands, t) {
    const events = [];
    this.draw(hands, t, events);
    if (!this.drawing) for (const hand of hands) this.pluck(hand, t, events);
    return events;
  }

  draw(hands, t, events) {
    const [a, b] = hands;
    if (this.drawing) {
      const { trail, hands: owners } = this.drawing;
      if (owners.some((hand) => !hands.includes(hand))) return void this.cancelDrawing(); // a hand is gone: better no string than a wrong one
      if (owners.every((hand) => hand.pinch)) {
        const [p, q] = owners.map((hand) => hand.pinchPoint);
        const before = trail.findLast((s) => s.t <= t - HELD_STILL_MS);
        const near = (s) => Math.hypot(s.ax - p.x, s.ay - p.y) < HELD_STILL * this.width && Math.hypot(s.bx - q.x, s.by - q.y) < HELD_STILL * this.width;
        if (before && near(before)) this.drawing.held = true;
        const midi = this.pitchFor(p, q, this.drawing.midi, this.drawing.held);
        if (midi !== this.drawing.midi) this.drawing.held = false;
        Object.assign(this.drawing, { ax: p.x, ay: p.y, bx: q.x, by: q.y, midi });
        trail.push({ t, ax: p.x, ay: p.y, bx: q.x, by: q.y, midi, open: Math.max(...owners.map((hand) => hand.pinchGap)) });
        return;
      }
      this.finishDrawing(t, events);
      return;
    }
    if (this.mustOpen) {
      // Each hand has to let go once before the next string, so one pull never leaves two.
      for (const hand of hands) if (hand.seen && !hand.pinch && t - hand.openSince >= SURE_MS) this.opened.add(hand.id);
      if (hands.length < 2 || !hands.every((hand) => this.opened.has(hand.id))) return;
      this.mustOpen = false;
    }
    if (hands.length < 2 || !a.pinch || !b.pinch) {
      this.closest = Infinity;
      return;
    }
    this.quietUntil = Math.max(this.quietUntil, t + 150);
    if (!a.seen || !b.seen) return;
    const p = a.pinchPoint;
    const q = b.pinchPoint;
    const apart = Math.hypot(p.x - q.x, p.y - q.y) / this.width;
    this.closest = Math.min(this.closest, apart);
    if (apart < TOGETHER) this.metAt = t;
    if (t - this.metAt > MET_MS || t - Math.max(a.pinchSince, b.pinchSince) < SURE_MS) return;
    this.drawing = { hands: [a, b], trail: [], closest: this.closest, midi: this.pitchFor(p, q), ax: p.x, ay: p.y, bx: q.x, by: q.y };
  }

  finishDrawing(t, events) {
    const { trail, closest } = this.drawing;
    this.cancelDrawing();
    this.quietUntil = t + AFTER_DRAW_MS;
    // The string as it was before the fingers began to open.
    const closed = Math.min(...trail.filter((p) => p.t > t - 600).map((p) => p.open)) + OPENING;
    const end = trail.findLast((p) => p.t <= t - RELEASE_REWIND_MS && p.open <= closed) ?? trail[0];
    const length = (p) => Math.hypot(p.bx - p.ax, p.by - p.ay) / this.width;
    if (!end || length(end) < Math.max(SHORTEST, Math.min(closest, ...trail.map(length)) + PULLED)) return;
    events.push({ type: 'string', string: this.add(end, t) }); // with the note that was on screen
  }

  pitchFor(p, q, current, held) {
    return midiForLength(Math.hypot(q.x - p.x, q.y - p.y) / this.width, current, held);
  }

  // Like real strings: every finger that crosses one plays it, in both directions, as often as it likes.
  // Pointing with the index finger alone makes it the only one that plays.
  pluck(hand, t, events) {
    if (!hand.seen || t < this.quietUntil || t - hand.since < NEW_HAND_MS || hand.t - hand.tBefore > LOST_GAP_MS) return;
    if (hand.tightSince !== null && t - hand.tightSince > HELD_PINCH_MS) return;
    const scale = Math.min(1.4, Math.max(0.7, hand.size / HAND_SIZE));
    const seconds = (hand.t - hand.tBefore) / 1000;
    for (const string of this.strings) {
      let hit = null; // fingers that cross in the same picture make one sound
      hand.raw.forEach((tip, finger) => {
        const key = `${hand.id}/${finger}`;
        if (string.touching.has(key)) {
          if (Math.abs(sideOf(string, tip)) > CLEAR) string.touching.delete(key);
          return;
        }
        if (hand.pointing && finger !== INDEX) return;
        const c = crossing(string, hand.rawBefore[finger], tip, seconds, MARGIN);
        if (!c || c.speed < scale * SLOWEST) return;
        if (Math.abs(sideOf(string, tip)) <= CLEAR) string.touching.add(key);
        if (!hit || c.speed > hit.speed) hit = { ...c, finger };
      });
      if (hit) events.push({ type: 'pluck', string, ...hit, midi: string.midi, velocity: loudness(hit.speed / scale), hand: hand.id });
    }
  }
}
