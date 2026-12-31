// Turns raw per-frame detections into hands with a stable identity, smoothed
// fingertips and two gestures: pinching (drawing) and pointing (playing with one finger). Pure logic, coordinates are stage pixels.

export const TIPS = [4, 8, 12, 16, 20];

const KEEP_LOST_MS = 400; // a hand may vanish this long (blur, overlap) and still be the same hand
const PINCH_ON = 0.36; // thumb-index distance / hand size
const PINCH_ON_MIDDLE = 0.42; // thumb-middle: often half hidden, so less strict
const PINCH_OFF = 0.5;
const LET_GO_FRAMES = 4; // thumb and index must stay open this long, so a mistracked picture never drops a string
const LET_GO_ALL_FRAMES = 2; // enough when the middle finger is open too

// Pointing: the index fingertip far from the other three, which are close to each other.
// Measured in 3D: pointing hands reach 1.1 and 6 times the spread, open hands 0.6 and under 2.
const POINT_ON = [0.65, 2.2];
const POINT_OFF = [0.58, 2]; // still more than an open hand, or the mode would stick
const POINT_HOLD_MS = 200; // a flick bends the finger for a moment
const PINCH_TIGHT = 0.3; // clearly deliberate

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const mean = (points) => ({
  x: points.reduce((sum, p) => sum + p.x, 0) / points.length,
  y: points.reduce((sum, p) => sum + p.y, 0) / points.length,
});

// Distance of the index fingertip from the middle, ring and little one, and how spread those are.
const pointingShape = (points) => {
  const p = points.map(({ x, y, world }) => world ?? { x, y, z: 0 });
  const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
  const rest = [p[12], p[16], p[20]];
  const middle = { ...mean(rest), z: (p[12].z + p[16].z + p[20].z) / 3 };
  const size = Math.max(d(p[0], p[9]), 1.5 * d(p[5], p[17]));
  const reach = d(p[8], middle) / size;
  return [reach, (reach * size) / Math.max(1e-6, ...rest.map((tip) => d(tip, middle)))];
};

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
    Object.assign(this, { pinch: false, pinchSince: t, openFrames: 0, openSince: t, pointing: false, pointedAt: -Infinity });
    this.filters = TIPS.map(() => new PointFilter());
    this.pinchFilter = new PointFilter(4, 0.02);
    this.t = t - 33;
    this.update(points, t);
    this.rawBefore = this.raw;
  }

  update(points, t) {
    const dt = Math.max(t - this.t, 1) / 1000;
    this.tBefore = this.t;
    this.t = t;
    this.seen = true;
    this.points = points;
    this.palm = mean([points[0], points[5], points[17]]);
    // Raw tips drive pluck detection (no filter lag); smoothed tips are for drawing.
    this.rawBefore = this.raw;
    this.raw = TIPS.map((i) => points[i]);
    this.tips = this.raw.map((p, i) => this.filters[i].next(p, dt));

    const size = Math.max(dist(points[0], points[9]), 1.5 * dist(points[5], points[17]));
    this.size = size;
    const gaps = [dist(points[4], points[8]) / size, dist(points[4], points[12]) / size];
    const shape = pointingShape(points);
    if (shape.every((v, i) => v > (this.pointing ? POINT_OFF : POINT_ON)[i])) this.pointedAt = t;
    const pointing = t - this.pointedAt < (this.pointing ? POINT_HOLD_MS : 1);
    this.pointing = pointing;

    this.pinchGap = gaps[0];
    this.openFrames = gaps[0] > PINCH_OFF ? this.openFrames + 1 : 0;
    const before = this.pinch;
    this.pinch = before ? this.openFrames < (gaps[1] > PINCH_OFF ? LET_GO_ALL_FRAMES : LET_GO_FRAMES) : !pointing && gaps[0] < PINCH_ON && gaps[1] < PINCH_ON_MIDDLE;
    if (this.pinch !== before) this[this.pinch ? 'pinchSince' : 'openSince'] = t;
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
