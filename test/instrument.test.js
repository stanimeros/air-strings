import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HandTracker } from '../public/js/hands.js';
import { crossing, Instrument } from '../public/js/instrument.js';
import { midiOf, noteName, presetStrings, SONG, STAGES } from '../public/js/notes.js';
import { FPS, openHand, pinchingHand, pluckPath } from './fake-hands.js';

const STEP = 1000 / FPS;

const rig = (framing = '16:9', options = {}) => {
  const stage = STAGES[framing];
  const instrument = Object.assign(new Instrument(stage), options);
  const tracker = new HandTracker(Math.max(stage.width, stage.height));
  let t = 1000;
  const feed = (...detections) => {
    t += STEP;
    return instrument.update(tracker.update(detections, t), t);
  };
  return { instrument, stage, feed, wait: (ms) => (t += ms), now: () => t };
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
  const { instrument, feed } = rig('16:9', { songMode: false });
  instrument.add(line, 0);
  const events = [];
  for (let i = 0; i < 6; i++) events.push(...feed(openHand({ x: 700, y: 200 })));
  for (let i = 0; i < 6; i++) events.push(...feed(openHand({ x: 700, y: 620 }, 60)));
  assert.equal(only(events, 'pluck').length, 1);
  assert.ok(events[0].velocity > 0.9);
});

test('faster is louder; drifting slowly over a string is silent', () => {
  const play = (pixelsPerFrame) => {
    const { instrument, feed } = rig('16:9', { songMode: false });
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
  const { instrument, feed } = rig('16:9', { songMode: false });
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
  const { instrument, feed, wait } = rig('16:9', { songMode: false });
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
  assert.ok(instrument.drawing);
  for (let i = 0; i < 20; i++) pull(500, 300, 130 + i * 4, openHand);
  const [{ string }] = only(events, 'string');
  assert.equal(noteName(string.midi), 'E6'); // first song string on the left side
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

test('song mode hands out the eight strings in order on each side, whatever the length', () => {
  const { instrument, stage, feed, wait } = rig();
  for (let row = 0; row < 4; row++) {
    for (const x of [500, 1400]) {
      const y = stage.height * (0.15 + row * 0.13);
      for (let half = 40; half <= 150; half += 10) feed(pinchingHand({ x: x - half, y }), pinchingHand({ x: x + half, y }));
      for (let i = 0; i < 3; i++) feed(openHand({ x: x - 150, y }), openHand({ x: x + 150, y }));
      wait(1000);
    }
  }
  assert.deepEqual(instrument.strings.map((s) => noteName(s.midi)), ['E6', 'E5', 'D#6', 'D#5', 'C#6', 'C#5', 'A5', 'G#5']);
  assert.ok(instrument.songReady);
});

for (const framing of ['16:9', '9:16'])
  for (const guard of [true, false])
    test(`the whole song plays exactly, ${framing}, guard ${guard ? 'on' : 'off'}`, () => {
      const { instrument, stage, feed } = rig(framing, { guard });
      for (const string of presetStrings(framing)) instrument.add(string, 0);
      let seed = 1;
      const jitter = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 6;
      const rest = { left: { x: 20, y: stage.height * 0.4 }, right: { x: stage.width - 20, y: stage.height * 0.4 } };
      // Unguarded, a real hand would brush other strings too; here only the index finger plays.
      const size = guard ? 70 : 10;
      const played = [];
      for (const midi of SONG) {
        const string = instrument.strings.find((s) => s.midi === midi);
        const side = string.ax < stage.width / 2 ? 'left' : 'right';
        // Without the guard, wait beside the string's own row so the way there is clear.
        const start = guard ? rest[side] : { x: rest[side].x, y: string.ay - 60 };
        for (const tip of pluckPath(string, start, { jitter })) {
          const still = openHand(side === 'left' ? rest.right : rest.left, size);
          for (const e of only(feed(openHand(tip, size), still), 'pluck')) played.push(noteName(e.midi));
        }
      }
      assert.deepEqual(played, SONG.map(noteName));
      assert.equal(instrument.position, SONG.length);
    });

test('guard: wrong strings stay silent, the right one advances the song', () => {
  const { instrument, feed } = rig();
  for (const string of presetStrings('16:9')) instrument.add(string, 0);
  const pluck = (name) => {
    const string = instrument.strings.find((s) => s.midi === midiOf(name));
    const events = [];
    for (const tip of pluckPath(string, { x: string.bx + 90, y: string.ay })) events.push(...feed(openHand(tip, 40)));
    return only(events, 'pluck').map((e) => noteName(e.midi));
  };
  assert.deepEqual(pluck('A5'), []);
  assert.deepEqual(pluck('E6'), ['E6']);
  assert.equal(instrument.position, 1);
});
