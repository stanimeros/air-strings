// Note names and pitch. Pure functions.

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export const noteName = (midi) => NAMES[midi % 12] + (Math.floor(midi / 12) - 1);

export const midiOf = (name) => {
  const [, pitch, octave] = /^([A-G]#?)(\d)$/.exec(name);
  return NAMES.indexOf(pitch) + (Number(octave) + 1) * 12;
};

export const LOWEST = midiOf('A4');
export const HIGHEST = midiOf('G6');

// String length -> pitch. Longer is lower, and every semitone is the same distance, so the
// short high strings are as easy to hit as the long low ones. Fractions of the stage width.
const SHORTEST = 0.099;
const STEP = 0.0145;
const STICK = 0.7; // a note stays until the length is this many steps away, so it does not flicker
const HELD_STICK = 1.8; // the same once the hands have rested on it

export const midiForLength = (fraction, current = null, held = false) => {
  const exact = HIGHEST - (fraction - SHORTEST) / STEP;
  if (current !== null && Math.abs(exact - current) < (held ? HELD_STICK : STICK)) return current;
  return Math.min(HIGHEST, Math.max(LOWEST, Math.round(exact)));
};

export const lengthForMidi = (midi) => SHORTEST + (HIGHEST - midi) * STEP;
