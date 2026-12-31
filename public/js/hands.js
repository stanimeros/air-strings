// Turns raw per-frame detections into hands with a stable identity, smoothed
// fingertips and a pinch state. Pure logic, coordinates are stage pixels.

export const TIPS = [4, 8, 12, 16, 20];

const KEEP_LOST_MS = 400; // a hand may vanish this long (blur, overlap) and still be the same hand
const PINCH_ON = 0.36; // thumb-index and thumb-middle distance / hand size
const PINCH_OFF = 0.52;
const PINCH_TIGHT = 0.3; // clearly deliberate

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const mean = (points) => ({
  x: points.reduce((sum, p) => sum + p.x, 0) / points.length,
  y: points.reduce((sum, p) => sum + p.y, 0) / points.length,
});

// One Euro filter for a 2D point: steady when slow, immediate when fast.
class PointFilter {
  constructor(minCutoff = 2.5, beta = 0.015) {
    Object.assign(this, { minCutoff, beta, speed: 0, value: null });
  }

  next(point, dt) {
    if (!this.value) return (this.value = { ...point });
    const alpha = (cutoff) => 1 / (1 + 1 / (2 * Math.PI * cutoff * dt));
    this.speed += alpha(2) * (dist(point, this.value) / dt - this.speed);
    const a = alpha(this.minCutoff + this.beta * this.speed);
    this.value = { x: this.value.x + a * (point.x - this.value.x), y: this.value.y + a * (point.y - this.value.y) };
    return this.value;
  }
}

let nextId = 1;

class Hand {
  constructor(points, t) {
    this.id = nextId++;
    this.since = t;
    this.pinch = false;
    this.filters = TIPS.map(() => new PointFilter());
    this.pinchFilter = new PointFilter(4, 0.02);
    this.t = t - 33;
    this.update(points, t);
    this.rawBefore = this.rawEarlier = this.raw;
    this.tEarlier = this.tBefore;
  }

  update(points, t) {
    const dt = Math.max(t - this.t, 1) / 1000;
    this.tEarlier = this.tBefore;
    this.tBefore = this.t;
    this.t = t;
    this.seen = true;
    this.points = points;
    this.palm = mean([points[0], points[5], points[17]]);
    // Raw tips drive pluck detection (no filter lag); smoothed tips are for drawing.
    this.rawEarlier = this.rawBefore;
    this.rawBefore = this.raw;
    this.raw = TIPS.map((i) => points[i]);
    this.tips = this.raw.map((p, i) => this.filters[i].next(p, dt));

    const size = Math.max(dist(points[0], points[9]), 1.5 * dist(points[5], points[17]));
    this.size = size;
    const gaps = [dist(points[4], points[8]) / size, dist(points[4], points[12]) / size];
    // Three fingers must meet to start, but it takes both gaps opening to let go,
    // so one mistracked finger never drops the string.
    const pinch = this.pinch ? Math.min(...gaps) < PINCH_OFF : Math.max(...gaps) < PINCH_ON;
    if (pinch && !this.pinch) this.pinchSince = t;
    this.pinch = pinch;
    this.tightSince = Math.max(...gaps) < PINCH_TIGHT ? (this.tightSince ?? t) : null;
    this.pinchPoint = this.pinchFilter.next(mean([points[4], points[8], points[12]]), dt);
  }
}

export class HandTracker {
  constructor(stageSize) {
    this.reach = stageSize * 0.3; // how far a palm may travel between two detections
    this.hands = [];
  }

  // detections: array of 21-point arrays. Returns the live hands; `seen` is false for held ones.
  update(detections, t) {
    const free = new Set(detections);
    const pairs = this.hands
      .flatMap((hand) => detections.map((points) => ({ hand, points, d: dist(hand.palm, mean([points[0], points[5], points[17]])) })))
      .sort((a, b) => a.d - b.d);
    for (const hand of this.hands) hand.seen = false;
    for (const { hand, points, d } of pairs) {
      if (hand.seen || !free.has(points) || d > this.reach) continue;
      hand.update(points, t);
      free.delete(points);
    }
    this.hands = this.hands.filter((hand) => hand.seen || t - hand.t < KEEP_LOST_MS);
    for (const points of free) if (this.hands.length < 2) this.hands.push(new Hand(points, t));
    return this.hands;
  }
}
