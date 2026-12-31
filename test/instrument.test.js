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

test('a setup: strings stay where pinched hands stop or turn back, with the listed notes', () => {
  const setup = [88, 87, 88, 76];
  const { instrument, feed } = rig({ setup });
  const events = [];
  const hands = (x, y, half, hand = pinchingHand) => events.push(...feed(hand({ x: x - half, y }), hand({ x: x + half, y: y + 12 })));
  const spots = [[430, 200, 150], [400, 330, 190], [470, 600, 170], [1300, 240, 260]];
  let [x, y] = spots[0];
  spots.forEach(([nx, ny, half], n) => {
    for (let i = 1; i <= 16; i++) hands(x + ((nx - x) * i) / 16, y + ((ny - y) * i) / 16, 60);
    [x, y] = [nx, ny];
    for (let h = 60; h <= half; h += 10) hands(x, y, h);
    if (n % 2) for (let i = 0; i < 25; i++) hands(x, y, half); // stop there, or turn back at once
    for (let h = half; h >= 60; h -= 15) hands(x, y, h);
  });
  const placed = only(events, 'string').map(({ string }) => string);
  assert.deepEqual(placed.map((s) => s.midi), setup);
  placed.forEach((s, i) => assert.ok(Math.abs(s.bx - s.ax - spots[i][2] * 2) < 45 && Math.abs(s.ay - spots[i][1]) < 15, JSON.stringify(s)));
  assert.equal(only(events, 'pluck').length, 0);
  for (let h = 60; h <= 200; h += 10) hands(900, 800, h);
  assert.equal(instrument.strings.length, 4); // finished: no more strings by accident
  instrument.remove(instrument.strings[1]);
  assert.equal(instrument.step, 1); // a removed one is asked for again
});

test('a finished setup also hears a hand whose thumb and fingers are close together', () => {
  const { instrument, feed } = rig({ setup: [76] });
  Object.assign(instrument.add(line, 0), { step: 0 });
  const events = [];
  for (let i = 0; i < 12; i++) events.push(...feed(pinchingHand({ x: 700, y: 330 })));
  for (let y = 330; y <= 500; y += 40) events.push(...feed(pinchingHand({ x: 700, y })));
  assert.equal(only(events, 'pluck').length, 1);
});
