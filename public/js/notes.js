// Pitch helpers, the song, and the preset layouts. Pure data and functions.

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export const noteName = (midi) => NAMES[midi % 12] + (Math.floor(midi / 12) - 1);

export const midiOf = (name) => {
  const [, pitch, octave] = /^([A-G]#?)(\d)$/.exec(name);
  return NAMES.indexOf(pitch) + (Number(octave) + 1) * 12;
};

export const LOWEST = midiOf('A4');
export const HIGHEST = midiOf('A6');

// String length -> pitch. Longer is lower; an octave is a length ratio of OCTAVE_RATIO.
// Lengths are fractions of the stage width, so both framings share the same feel.
const E5_LENGTH = 0.3;
const OCTAVE_RATIO = 2.9;

export const midiForLength = (fraction) => {
  const semitones = (12 * Math.log(E5_LENGTH / Math.max(fraction, 1e-4))) / Math.log(OCTAVE_RATIO);
  return Math.min(HIGHEST, Math.max(LOWEST, Math.round(midiOf('E5') + semitones)));
};

export const lengthForMidi = (midi) => E5_LENGTH / OCTAVE_RATIO ** ((midi - midiOf('E5')) / 12);

export const SONG = 'E6 E6 E6 E5 D#6 D#6 D#6 D#5 C#6 C#6 C#6 C#5 A5 A5 G#5 E6'.split(' ').map(midiOf);

// The strings the song needs, top to bottom on each side of the player.
export const SONG_COLUMNS = {
  left: ['E6', 'D#6', 'C#6', 'A5'].map(midiOf),
  right: ['E5', 'D#5', 'C#5', 'G#5'].map(midiOf),
};

export const STAGES = {
  '16:9': { width: 1920, height: 1080 },
  '9:16': { width: 1080, height: 1920 },
};

// `inner` is the end next to the player, `lengths` go outwards from it. All stage fractions.
const PRESETS = {
  '16:9': {
    rows: [0.2, 0.335, 0.47, 0.605],
    left: { inner: 0.385, lengths: [0.12, 0.145, 0.17, 0.21] },
    right: { inner: 0.615, lengths: [0.27, 0.29, 0.31, 0.24] },
  },
  '9:16': {
    rows: [0.45, 0.535, 0.62, 0.705],
    left: { inner: 0.45, lengths: [0.2, 0.24, 0.28, 0.34] },
    right: { inner: 0.55, lengths: [0.36, 0.38, 0.4, 0.34] },
  },
};

// The eight song strings in stage pixels, in the order they would be drawn by hand.
export const presetStrings = (framing) => {
  const { width, height } = STAGES[framing];
  const { rows, left, right } = PRESETS[framing];
  return rows.flatMap((row, i) => {
    const y = row * height;
    return [
      { midi: SONG_COLUMNS.left[i], ax: (left.inner - left.lengths[i]) * width, ay: y, bx: left.inner * width, by: y },
      { midi: SONG_COLUMNS.right[i], ax: right.inner * width, ay: y, bx: (right.inner + right.lengths[i]) * width, by: y },
    ];
  });
};
