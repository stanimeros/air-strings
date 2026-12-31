import assert from 'node:assert/strict';
import { test } from 'node:test';
import { midiForLength, midiOf, noteName, presetStrings, SONG, STAGES } from '../public/js/notes.js';

test('note names round-trip', () => {
  assert.equal(midiOf('A4'), 69);
  for (let midi = 60; midi < 96; midi++) assert.equal(midiOf(noteName(midi)), midi);
});

test('longer strings are lower, in semitone steps, over the whole range', () => {
  const pitches = Array.from({ length: 200 }, (_, i) => midiForLength(0.04 + i * 0.003));
  pitches.reduce((before, midi) => (assert.ok(midi <= before && before - midi <= 2), midi));
  assert.equal(midiForLength(0.3), midiOf('E5'));
  assert.equal(midiForLength(0.3 / 2.9), midiOf('E6'));
});

test('presets hold exactly the song strings, inside the stage, well apart', () => {
  for (const [framing, { width, height }] of Object.entries(STAGES)) {
    const strings = presetStrings(framing);
    assert.deepEqual(new Set(strings.map((s) => s.midi)), new Set(SONG));
    assert.equal(strings.length, 8);
    for (const s of strings) assert.ok(s.ax > width * 0.04 && s.bx < width * 0.96 && s.ay > height * 0.1 && s.ay < height * 0.8);
    for (const column of [0, 1]) {
      const rows = strings.filter((_, i) => i % 2 === column).map((s) => s.ay);
      rows.reduce((above, y) => (assert.ok(y - above > 120), y));
    }
  }
});
