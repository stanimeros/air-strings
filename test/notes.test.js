import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HIGHEST, lengthForMidi, LOWEST, midiForLength, midiOf, noteName, notesFrom } from '../public/js/notes.js';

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

test('notes from a link', () => {
  assert.deepEqual(notesFrom('E6,Ds6, C#6').map(noteName), ['E6', 'D#6', 'C#6']);
  assert.deepEqual(notesFrom(null), []);
  assert.throws(() => notesFrom('H6'), /not a note/);
});
