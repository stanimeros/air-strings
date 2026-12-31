import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HandTracker } from '../public/js/hands.js';
import { crossing, Instrument } from '../public/js/instrument.js';
import { FPS, openHand, pinchingHand } from './fake-hands.js';

const STEP = 1000 / FPS;

const rig = (options) => {
  const stage = { width: 1920, height: 1080, ...options };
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
  for (let i = 0; i < 6; i++) events.push(...feed(openHand({ x: 700, y: 200 })));
  for (let i = 0; i < 6; i++) events.push(...feed(openHand({ x: 700, y: 620 }, 60)));
  assert.equal(only(events, 'pluck').length, 1);
  assert.ok(events[0].velocity > 0.9);
});

test('faster is louder; drifting slowly over a string is silent', () => {
  const play = (pixelsPerFrame) => {
    const { instrument, feed } = rig();
    instrument.add(line, 0);
    const events = [];
    for (let i = 0; i < 6; i++) events.push(...feed(openHand({ x: 700, y: 370 })));
    for (let y = 370; y < 440; y += pixelsPerFrame) events.push(...feed(openHand({ x: 700, y })));
    return only(events, 'pluck');
  };
  assert.equal(play(6).length, 0);
  assert.ok(play(60)[0].velocity > play(20)[0].velocity);
});

test('several fingers and the way back do not trigger again; a later pluck does', () => {
  const { instrument, feed } = rig();
  instrument.add(line, 0);
  const events = [];
  const go = (from, to, frames) => {
    for (let i = 1; i <= frames; i++) events.push(...feed(openHand({ x: 700, y: from + ((to - from) * i) / frames }, 60)));
  };
  go(200, 200, 6);
  go(200, 520, 5); // index first, the other fingers just behind it are already below
  go(520, 200, 5); // straight back up
  assert.equal(only(events, 'pluck').length, 1);
  go(200, 200, 15);
  go(200, 520, 5);
  assert.equal(only(events, 'pluck').length, 2);
});

test('a hand that appears, or returns after a gap on the other side, does not pluck', () => {
  const { instrument, feed, wait } = rig();
  instrument.add(line, 0);
  const events = [...feed(openHand({ x: 700, y: 390 })), ...feed(openHand({ x: 700, y: 440 }))];
  for (let i = 0; i < 6; i++) events.push(...feed(openHand({ x: 700, y: 440 })));
  wait(300);
  events.push(...feed(openHand({ x: 700, y: 300 })));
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

test('one stroke plays one string, the first on its way, even when it follows through', () => {
  const { instrument, feed } = rig();
  for (const y of [400, 500, 600]) instrument.add({ ...line, ay: y, by: y }, 0);
  const events = [];
  for (let i = 0; i < 6; i++) events.push(...feed(openHand({ x: 700, y: 330 }, 60)));
  for (let y = 330; y <= 660; y += 55) events.push(...feed(openHand({ x: 700, y }, 60)));
  assert.deepEqual(only(events, 'pluck').map((e) => [e.string.ay, e.finger]), [[400, 1]]);
});

test('a setup: opening and closing pinched hands locks each string in its place, in order', () => {
  const slots = [{ midi: 88, ay: 216 }, { midi: 87, ay: 362 }, { midi: 76, ay: 216, x: 1200 }].map(({ midi, ay, x = 450 }) => ({ midi, ax: x, ay, bx: x + 300, by: ay }));
  const { instrument, feed } = rig({ slots });
  const events = [];
  const hands = (slot, half, off = 0) => {
    const x = (slot.ax + slot.bx) / 2 + off;
    events.push(...feed(pinchingHand({ x: x - half, y: slot.ay + 25 }), pinchingHand({ x: x + half, y: slot.ay + 25 })));
  };
  for (const slot of slots) {
    for (let i = 0; i < 8; i++) hands(slot, 50); // closed, still pinching
    for (let half = 50; half <= 170; half += 10) hands(slot, half);
    for (let i = 0; i < 20; i++) hands(slot, 170); // held open: no second string
    for (let half = 170; half >= 50; half -= 20) hands(slot, half);
  }
  assert.deepEqual(only(events, 'string').map(({ string: s }) => [s.midi, s.ax, s.ay]), slots.map((s) => [s.midi, s.ax, s.ay]));
  assert.equal(only(events, 'pluck').length, 0);
  assert.equal(instrument.nextSlot, undefined);
  for (let half = 50; half <= 200; half += 10) hands(slots[0], half);
  assert.equal(instrument.strings.length, 3); // finished: no more strings by accident
  instrument.remove(instrument.strings[1]);
  assert.equal(instrument.nextSlot, slots[1]); // a removed one is asked for again
});

test('a setup string let go somewhere else still finds its place', () => {
  const slot = { midi: 88, ax: 450, ay: 216, bx: 750, by: 216 };
  const { instrument, feed } = rig({ slots: [slot] });
  for (let half = 40; half <= 180; half += 10) feed(pinchingHand({ x: 1300 - half, y: 700 }), pinchingHand({ x: 1300 + half, y: 700 }));
  assert.equal(instrument.strings.length, 0);
  for (let i = 0; i < 4; i++) feed(openHand({ x: 1100, y: 700 }), openHand({ x: 1500, y: 700 }));
  assert.deepEqual(instrument.strings.map((s) => [s.ax, s.ay]), [[450, 216]]);
});
