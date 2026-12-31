import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HIGHEST, lengthForMidi, LOWEST, midiForLength, midiOf, noteName, slotsFor } from '../public/js/notes.js';

test('note names round-trip', () => {
  assert.equal(midiOf('A4'), 69);
  for (let midi = 60; midi < 96; midi++) assert.equal(midiOf(noteName(midi)), midi);
});

test('longer is lower, and every note has its own length', () => {
  for (let midi = LOWEST; midi <= HIGHEST; midi++) assert.equal(midiForLength(lengthForMidi(midi)), midi);
  assert.ok(lengthForMidi(LOWEST) > lengthForMidi(HIGHEST));
  assert.equal(midiForLength(0), HIGHEST);
  assert.equal(midiForLength(1), LOWEST);
});

test('a shown note holds against a trembling hand', () => {
  const between = (lengthForMidi(80) + lengthForMidi(81)) / 2;
  assert.equal(midiForLength(between + 0.001, 80), 80);
  assert.equal(midiForLength(between - 0.001, 80), 80);
  assert.equal(midiForLength(lengthForMidi(82), 80), 82);
});

test('a setup fills the left column, then the right, inside the picture', () => {
  const slots = slotsFor('E6,Ds6,Cs6,A5', 'E5,D#5,Cs5,Gs5');
  assert.deepEqual(slots.map((s) => noteName(s.midi)), ['E6', 'D#6', 'C#6', 'A5', 'E5', 'D#5', 'C#5', 'G#5']);
  for (const [i, { y, a, b }] of slots.entries()) assert.ok(a > 0.02 && b < 0.98 && y < 0.8 && (i < 4 ? b < 0.4 : a > 0.6));
  assert.deepEqual(slotsFor(null, null), []);
  assert.throws(() => slotsFor('H6', ''), /not a note/);
});
