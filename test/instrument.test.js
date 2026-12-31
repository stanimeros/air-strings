import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HandTracker } from '../public/js/hands.js';
import { crossing, Instrument } from '../public/js/instrument.js';
import { lengthForMidi } from '../public/js/notes.js';
import { FPS, openHand, pinchingHand, pointingHand } from './fake-hands.js';

const STEP = 1000 / FPS;

const rig = () => {
  const stage = { width: 1920, height: 1080 };
  const instrument = new Instrument(stage);
  const tracker = new HandTracker(stage.width);
  let t = 1000;
  const feed = (...detections) => {
    t += STEP;
    return instrument.update(tracker.update(detections, t), t);
  };
  return { instrument, feed, wait: (ms) => (t += ms) };
};
const only = (events, type) => events.filter((e) => e.type === type);
const line = { midi: 76, ax: 500, ay: 400, bx: 900, by: 400 };

test('crossing: finds the point, direction and speed; misses beside the string', () => {
  const hit = crossing(line, { x: 600, y: 300 }, { x: 700, y: 500 }, 0.1);
  assert.deepEqual([hit.x, hit.y, hit.at, hit.direction, Math.round(hit.speed)], [650, 400, 0.375, 1, 2000]);
  assert.equal(crossing(line, { x: 600, y: 300 }, { x: 700, y: 390 }, 0.1), null);
  assert.equal(crossing(line, { x: 480, y: 300 }, { x: 480, y: 500 }, 0.1), null);
  assert.ok(crossing(line, { x: 480, y: 300 }, { x: 480, y: 500 }, 0.1, 45));
});

test('a very fast pluck that jumps across the string in one frame still sounds, once', () => {
  const { instrument, feed } = rig();
  instrument.add(line, 0);
  const events = [];
  for (let i = 0; i < 6; i++) events.push(...feed(pointingHand({ x: 700, y: 200 })));
  for (let i = 0; i < 6; i++) events.push(...feed(pointingHand({ x: 700, y: 620 }, 60)));
  assert.equal(only(events, 'pluck').length, 1);
  assert.ok(events[0].velocity > 0.9);
});

test('faster is louder; resting on a string is silent', () => {
  const play = (pixelsPerFrame) => {
    const { instrument, feed } = rig();
    instrument.add(line, 0);
    const events = [];
    for (let i = 0; i < 6; i++) events.push(...feed(pointingHand({ x: 700, y: 370 })));
    for (let y = 370; y < 440; y += pixelsPerFrame) events.push(...feed(pointingHand({ x: 700, y })));
    return only(events, 'pluck');
  };
  assert.equal(play(3).length, 0);
  assert.ok(play(60)[0].velocity > play(20)[0].velocity);
});

test('up, down and up again all sound, as fast as the finger moves', () => {
  const { instrument, feed } = rig();
  instrument.add(line, 0);
  const events = [];
  for (let i = 0; i < 6; i++) events.push(...feed(pointingHand({ x: 700, y: 350 })));
  for (const y of [450, 350, 450, 350]) events.push(...feed(pointingHand({ x: 700, y })));
  assert.deepEqual(only(events, 'pluck').map((e) => e.direction), [1, -1, 1, -1]);
});

test('a finger trembling on a string sounds once', () => {
  const { instrument, feed } = rig();
  instrument.add(line, 0);
  const events = [];
  for (let i = 0; i < 6; i++) events.push(...feed(pointingHand({ x: 700, y: 390 })));
  for (let i = 0; i < 20; i++) events.push(...feed(pointingHand({ x: 700, y: 400 + (i % 2 ? -7 : 7) })));
  assert.equal(only(events, 'pluck').length, 1);
});

test('a hand that appears, or returns after a gap on the other side, does not pluck', () => {
  const { instrument, feed, wait } = rig();
  instrument.add(line, 0);
  const events = [...feed(pointingHand({ x: 700, y: 390 })), ...feed(pointingHand({ x: 700, y: 440 }))];
  for (let i = 0; i < 6; i++) events.push(...feed(pointingHand({ x: 700, y: 440 })));
  wait(300);
  events.push(...feed(pointingHand({ x: 700, y: 300 })));
  assert.deepEqual(events, []);
});

test('drawing: pinch together, pull apart, release leaves the string where the fingers were', () => {
  const { instrument, feed } = rig();
  const events = [];
  const pull = (centre, y, half, hand = pinchingHand) => events.push(...feed(hand({ x: centre - half, y }), hand({ x: centre + half, y })));
  for (let half = 40; half <= 110; half += 5) pull(500, 300, half);
  for (let i = 0; i < 12; i++) pull(500, 300, 110);
  assert.equal(only(events, 'string').length, 0);
  const shown = instrument.drawing.midi;
  for (let i = 0; i < 20; i++) pull(500, 300, 130 + i * 4, openHand);
  const [{ string }] = only(events, 'string');
  assert.equal(string.midi, shown); // the note that was on screen
  assert.ok(Math.abs(string.ax - 390) < 8 && Math.abs(string.bx - 610) < 8 && Math.abs(string.ay - 300) < 4);
  assert.equal(only(events, 'pluck').length, 0);
});

test('drawing survives a hand that disappears for a moment', () => {
  const { instrument, feed } = rig();
  const at = (half) => [pinchingHand({ x: 500 - half, y: 300 }), pinchingHand({ x: 500 + half, y: 300 })];
  for (let half = 40; half <= 100; half += 10) feed(...at(half));
  for (let i = 0; i < 6; i++) feed(at(100)[0]);
  feed(...at(110));
  assert.ok(instrument.drawing);
  assert.equal(instrument.strings.length, 0);
});

test('one sweep plays every string on its way', () => {
  const { instrument, feed } = rig();
  for (const y of [400, 500, 600]) instrument.add({ ...line, ay: y, by: y }, 0);
  const events = [];
  for (let i = 0; i < 6; i++) events.push(...feed(pointingHand({ x: 700, y: 330 })));
  for (const y of [450, 550, 650]) events.push(...feed(pointingHand({ x: 700, y })));
  assert.deepEqual(only(events, 'pluck').map((e) => e.string.ay), [400, 500, 600]);
});

test('an open hand plays with every finger, a pointing one with the index only, a pinching one not at all', () => {
  const play = (shape) => {
    const { instrument, feed } = rig();
    instrument.add(line, 0);
    const events = [];
    for (let i = 0; i < 8; i++) events.push(...feed(shape({ x: 700, y: 438 }, 240)));
    for (let y = 438; y >= 90; y -= 10) events.push(...feed(shape({ x: 700, y }, 240))); // the whole hand moves up through the string
    return only(events, 'pluck').map((e) => e.finger);
  };
  assert.deepEqual(play(openHand), [2, 1, 3, 4, 0]);
  assert.deepEqual(play(pointingHand), [1]);
  assert.deepEqual(play(pinchingHand), []);
});

test('letting go slowly keeps the note and place that were held', () => {
  const { feed } = rig();
  const events = [];
  const pull = (half, gap = 0) => {
    const hand = (x, away) => {
      const points = pinchingHand({ x, y: 400 });
      points[4] = { x: x + away * gap, y: 400 + gap };
      return points;
    };
    events.push(...feed(hand(700 - half, -1), hand(700 + half, 1)));
  };
  const held = (lengthForMidi(84) * 1920) / 2;
  for (let half = 40; half <= held; half += 10) pull(half);
  for (let i = 0; i < 30; i++) pull(held + 5 * Math.sin(i)); // a second of trembling
  for (let i = 0; i < 25; i++) pull(held + i * 4, i * 5); // fingers open while the hands drift
  const [{ string }] = only(events, 'string');
  assert.equal(string.midi, 84);
  assert.ok(Math.abs(string.bx - string.ax - 2 * held) < 40, `${string.bx - string.ax}`);
});

test('a string can be dropped while it is pulled, and does not come back until the hands open', () => {
  const { instrument, feed } = rig();
  const at = (half) => [pinchingHand({ x: 700 - half, y: 400 }), pinchingHand({ x: 700 + half, y: 400 })];
  for (let half = 40; half <= 150; half += 10) feed(...at(half));
  assert.ok(instrument.cancelDrawing());
  for (let i = 0; i < 30; i++) feed(...at(100));
  for (let i = 0; i < 5; i++) feed(...at(50));
  assert.equal(instrument.drawing, null);
  assert.equal(instrument.strings.length, 0);
  for (let i = 0; i < 12; i++) feed(openHand({ x: 600, y: 400 }), openHand({ x: 800, y: 400 }));
  for (let i = 0; i < 5; i++) feed(...at(50));
  assert.ok(instrument.drawing);
});

test('one pull never leaves two strings, however unclear the letting go', () => {
  const { instrument, feed } = rig();
  const hands = (half, left, right = left) => feed(left({ x: 700 - half, y: 400 }), right({ x: 700 + half, y: 400 }));
  for (let half = 40; half <= 180; half += 10) hands(half, pinchingHand);
  for (let i = 0; i < 12; i++) hands(180, pinchingHand);
  for (let i = 0; i < 6; i++) hands(180, openHand, pinchingHand); // one hand lets go first
  for (let i = 0; i < 6; i++) hands(170, pinchingHand); // and closes again
  for (let half = 170; half >= 50; half -= 10) hands(half, pinchingHand); // on the way back together
  for (let half = 50; half <= 180; half += 10) hands(half, pinchingHand);
  for (let i = 0; i < 12; i++) hands(180, openHand);
  assert.equal(instrument.strings.length, 1);
});

test('one or two bad pictures do not end a pull; a hand that is gone leaves no string', () => {
  const { instrument, feed, wait } = rig();
  const hands = (half, shape = pinchingHand) => feed(shape({ x: 700 - half, y: 400 }), pinchingHand({ x: 700 + half, y: 400 }));
  for (let half = 40; half <= 180; half += 10) hands(half);
  hands(180, openHand);
  hands(180);
  assert.ok(instrument.drawing);
  wait(600);
  feed(pinchingHand({ x: 880, y: 400 }));
  assert.deepEqual([instrument.drawing, instrument.strings.length], [null, 0]);
});

test('pinches far apart do not start a string', () => {
  const { instrument, feed } = rig();
  for (let i = 0; i < 40; i++) feed(pinchingHand({ x: 500, y: 400 }), pinchingHand({ x: 1000, y: 400 }));
  assert.equal(instrument.drawing, null);
});

test('two pinches that touch and let go without a pull leave no string', () => {
  const { instrument, feed } = rig();
  for (let i = 0; i < 20; i++) feed(pinchingHand({ x: 600, y: 400 }), pinchingHand({ x: 800, y: 400 }));
  for (let i = 0; i < 10; i++) feed(openHand({ x: 600, y: 400 }), openHand({ x: 800, y: 400 }));
  assert.equal(instrument.strings.length, 0);
});

test('a fast pull counts, and the next string starts right after both hands let go', () => {
  const { instrument, feed } = rig();
  const hands = (half, shape, y) => feed(shape({ x: 700 - half, y }), shape({ x: 700 + half, y }));
  for (const y of [300, 450, 600]) {
    for (let i = 0; i < 2; i++) hands(60, pinchingHand, y);
    for (const half of [110, 170, 220, 220, 220, 220, 220, 220, 220]) hands(half, pinchingHand, y);
    for (let i = 0; i < 6; i++) hands(220, openHand, y);
    for (const half of [180, 120, 60]) hands(half, openHand, y + 75);
  }
  assert.deepEqual(instrument.strings.map((s) => [Math.round(s.ay / 10), Math.round((s.bx - s.ax) / 20)]), [[30, 22], [45, 22], [60, 22]]);
});
