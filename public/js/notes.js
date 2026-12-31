// Note names and pitch. Pure functions.

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export const noteName = (midi) => NAMES[midi % 12] + (Math.floor(midi / 12) - 1);

export const midiOf = (name) => {
  const [, pitch, octave] = /^([A-G]#?)(\d)$/.exec(name) ?? [];
  if (!pitch) throw new Error(`"${name}" is not a note. Write notes like E6 or Ds6.`);
  return NAMES.indexOf(pitch) + (Number(octave) + 1) * 12;
};

// 'E6,Ds6,Cs6' -> pitches. 's' may stand for '#', which has a meaning of its own in links.
export const notesFrom = (list) => (list ?? '').split(',').filter(Boolean).map((name) => midiOf(name.trim().replace('s', '#')));

export const LOWEST = midiOf('A4');
export const HIGHEST = midiOf('A6');

// String length -> pitch. Longer is lower, and every semitone is the same distance, so the
// short high strings are as easy to hit as the long low ones. Fractions of the stage width.
const SHORTEST = 0.07;
const STEP = 0.0145;
const STICK = 0.7; // a note holds until the length is this many steps away, so it does not flicker

export const midiForLength = (fraction, current = null) => {
  const exact = HIGHEST - (fraction - SHORTEST) / STEP;
  if (current !== null && Math.abs(exact - current) < STICK) return current;
  return Math.min(HIGHEST, Math.max(LOWEST, Math.round(exact)));
};

export const lengthForMidi = (midi) => SHORTEST + (HIGHEST - midi) * STEP;
