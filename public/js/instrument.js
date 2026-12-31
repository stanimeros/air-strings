// The instrument itself: drawing strings by pinching, detecting plucks, following
// the song. Pure logic on stage pixels; update() returns the events of that frame.

import { lengthForMidi, midiForLength, SONG, SONG_COLUMNS } from './notes.js';

const LOST_GAP_MS = 140; // after a longer tracking gap the first step is not trusted
const HELD_PINCH_MS = 150; // a pinch held this long is a drawing gesture, not a flick
const AFTER_DRAW_MS = 500; // fingers opening after a drawing must not pluck
const STRING_COOLDOWN_MS = 180;
const RELEASE_REWIND_MS = 100; // opening fingers drag the ends, so use where they were before
const TOGETHER = 0.11; // distance between two pinches that start a string, of the stage width
const FIRM_PINCH_MS = 350;
const FINALE_MS = 1200;
const SONG_REACH = 0.17; // in song mode every wanted note is reached by this length (of the stage width)

// Speeds are pixels per second for a hand of HAND_SIZE; smaller (more distant) hands need less.
// A stroke against the direction of the previous one is usually the finger travelling back:
// it is ignored for returnMs and has to be at least backSpeed fast after that.
// firstUpSpeed: hands rise into place before the song starts, which must not play its first note.
// newHandMs: a hand that just appeared cannot pluck yet.
// Song mode forgives more, because only the wanted string can answer.
const HAND_SIZE = 215;
const FREE = { speed: 420, firstUpSpeed: 420, backSpeed: 420, margin: 12, returnMs: 600, gapMs: 0, newHandMs: 120 };
const GUARDED = { speed: 260, firstUpSpeed: 1400, backSpeed: 700, margin: 45, returnMs: 1100, gapMs: 600, newHandMs: 50 };

const lerp = (a, b, k) => a + (b - a) * k;

// Where the step from -> to crosses the string, or null. `speed` is measured across the string.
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
    at: Math.min(1, Math.max(0, along / length)),
    direction: Math.sign(after - before),
    speed: Math.abs(after - before) / seconds,
  };
};

export const loudness = (speed) => Math.min(1, 0.45 + 0.55 * Math.sqrt(Math.max(0, speed - 250) / 3200));

let nextId = 1;

export class Instrument {
  constructor({ width, height }) {
    Object.assign(this, { width, height, strings: [], drawing: null, songMode: true, guard: true, position: 0 });
    this.quietUntil = 0;
    this.lastSongPluck = null;
  }

  // --- strings -----------------------------------------------------------------

  add({ midi, ax, ay, bx, by }, t, delay = 0) {
    if (ax > bx) [ax, ay, bx, by] = [bx, by, ax, ay];
    const string = { id: nextId++, midi, ax, ay, bx, by, readyAt: t + delay, bornAt: t + delay, plucks: new Map(), pluckedAt: -Infinity };
    this.strings.push(string);
    return string;
  }

  remove(string) {
    this.strings = this.strings.filter((s) => s !== string);
  }

  clear() {
    this.strings = [];
    this.drawing = null;
    this.restartSong();
  }

  layout() {
    return this.strings.map(({ midi, ax, ay, bx, by }) => ({ midi, ax, ay, bx, by }));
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

  // --- song --------------------------------------------------------------------

  get songReady() {
    return this.songMode && SONG.every((midi) => this.strings.some((s) => s.midi === midi));
  }

  // The string to pluck next, or null when there is no song to follow.
  get nextString() {
    if (!this.songReady || this.position >= SONG.length) return null;
    return this.strings.find((s) => s.midi === SONG[this.position]);
  }

  restartSong() {
    this.position = 0;
    this.lastSongPluck = null;
  }

  // The song string still missing on the side being drawn on (then on the other side).
  wantedMidi(centreX) {
    if (!this.songMode) return null;
    const { left, right } = SONG_COLUMNS;
    const order = centreX < this.width / 2 ? [...left, ...right] : [...right, ...left];
    return order.find((midi) => !this.strings.some((s) => s.midi === midi)) ?? null;
  }

  pitchFor(ax, ay, bx, by) {
    const length = Math.hypot(bx - ax, by - ay) / this.width;
    const wanted = this.wantedMidi((ax + bx) / 2);
    if (wanted === null) return midiForLength(length);
    // The pitch falls while stretching, reaches the wanted note soon and rests there.
    const stretch = Math.max(1, lengthForMidi(wanted) / SONG_REACH);
    return Math.max(wanted, midiForLength(length * stretch));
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
      const lost = owners.some((hand) => !hands.includes(hand));
      if (!lost && owners.every((hand) => hand.pinch)) {
        const [p, q] = owners.map((hand) => hand.pinchPoint);
        const midi = this.pitchFor(p.x, p.y, q.x, q.y);
        if (midi !== this.drawing.midi) events.push({ type: 'snap', midi });
        Object.assign(this.drawing, { ax: p.x, ay: p.y, bx: q.x, by: q.y, midi });
        trail.push({ t, ax: p.x, ay: p.y, bx: q.x, by: q.y });
        return;
      }
      this.finishDrawing(t, events);
      return;
    }
    if (hands.length < 2 || !a.pinch || !b.pinch) return;
    this.quietUntil = Math.max(this.quietUntil, t + 150);
    if (this.songReady || !a.seen || !b.seen) return; // all song strings are up: no new ones by accident
    const p = a.pinchPoint;
    const q = b.pinchPoint;
    // Normally the hands start together. If the camera missed that moment, two firm,
    // level pinches held for a little while count as well.
    const together = Math.hypot(p.x - q.x, p.y - q.y) < this.width * TOGETHER;
    const firm = [a, b].every((hand) => hand.tightSince !== null && t - hand.tightSince > FIRM_PINCH_MS);
    if (!together && !(firm && Math.abs(p.y - q.y) < 0.3 * Math.abs(p.x - q.x))) return;
    this.drawing = { hands: [a, b], trail: [], since: t, midi: this.pitchFor(p.x, p.y, q.x, q.y), ax: p.x, ay: p.y, bx: q.x, by: q.y };
  }

  finishDrawing(t, events) {
    const { trail } = this.drawing;
    this.drawing = null;
    this.quietUntil = t + AFTER_DRAW_MS;
    const end = trail.findLast((p) => p.t <= t - RELEASE_REWIND_MS) ?? trail[0];
    if (!end || Math.hypot(end.bx - end.ax, end.by - end.ay) < this.width * 0.06) return;
    const midi = this.wantedMidi((end.ax + end.bx) / 2) ?? this.pitchFor(end.ax, end.ay, end.bx, end.by);
    events.push({ type: 'string', string: this.add({ ...end, midi }, t) });
  }

  pluck(hand, t, events) {
    if (!hand.seen || t < this.quietUntil || hand.t - hand.tBefore > LOST_GAP_MS) return;
    if (!this.songReady && hand.pinch && t - hand.pinchSince > HELD_PINCH_MS) return;
    const next = this.guard ? this.nextString : null;
    // The guard outlives the last note a little, so its follow-through stays clean.
    if (this.guard && !next && this.lastSongPluck && t - this.lastSongPluck.t < FINALE_MS) return;
    const rules = next ? GUARDED : FREE;
    if (t - hand.since < rules.newHandMs) return;

    const scale = Math.min(1.4, Math.max(0.7, hand.size / HAND_SIZE));
    const steps = [[hand.rawBefore, hand.tBefore]];
    // On the wanted string, also look two frames back: motion blur can throw one frame far off.
    if (next && hand.t - hand.tEarlier < LOST_GAP_MS) steps.push([hand.rawEarlier, hand.tEarlier]);

    for (const string of this.strings) {
      if (t < string.readyAt || t - string.pluckedAt < STRING_COOLDOWN_MS) continue;
      // With the guard on, the song's last note counts, whichever hand and string it was.
      const last = next ? this.lastSongPluck : string.plucks.get(hand.id);
      let hit = null;
      for (const [from, since] of string === next ? steps : steps.slice(0, 1)) {
        hand.raw.forEach((tip, finger) => {
          const c = crossing(string, from[finger], tip, (hand.t - since) / 1000, rules.margin);
          if (!c) return;
          const back = last && last.direction !== c.direction;
          if (back && t - last.t < rules.returnMs) return;
          const rising = !last && c.direction < 0;
          const least = back ? rules.backSpeed : rising ? rules.firstUpSpeed : rules.speed;
          if (c.speed >= scale * least && (!hit || c.speed > hit.speed)) hit = { ...c, finger };
        });
      }
      if (!hit) continue;
      if (next && (string !== next || (last && t - last.t < rules.gapMs))) {
        if (string !== next) events.push({ type: 'ignored', string, wanted: next });
        continue;
      }
      string.plucks.set(hand.id, { t, direction: hit.direction });
      string.pluckedAt = t;
      const velocity = loudness(hit.speed / scale);
      const event = { type: 'pluck', string, midi: string.midi, velocity, ...hit, hand: hand.id };
      if (string === this.nextString) {
        event.songIndex = this.position++;
        this.lastSongPluck = { t, direction: hit.direction };
      }
      events.push(event);
    }
  }
}
