// Piano samples with a little glass on top, a generated hall and a limiter.
// Works on any BaseAudioContext, so tests can render it offline.

import { midiOf } from './notes.js';

const SAMPLES = ['A4', 'C5', 'D#5', 'F#5', 'A5', 'C6', 'D#6', 'F#6', 'A6'];

// MP3 encoders put silence in front; skip it so a pluck sounds at once.
const onsetOf = (buffer) => {
  const data = buffer.getChannelData(0);
  let peak = 0;
  for (const v of data) peak = Math.max(peak, Math.abs(v));
  const first = data.findIndex((v) => Math.abs(v) > peak * 0.02);
  return Math.max(0, first / buffer.sampleRate - 0.001);
};

const hall = (context, seconds = 2.8) => {
  const length = Math.round(seconds * context.sampleRate);
  const buffer = context.createBuffer(2, length, context.sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    let smooth = 0;
    for (let i = 0; i < length; i++) {
      const k = i / length;
      smooth += (0.75 - 0.6 * k) * (Math.random() * 2 - 1 - smooth); // the tail gets darker
      data[i] = smooth * (1 - k) ** 3.2;
    }
  }
  return buffer;
};

export class Piano {
  constructor(context) {
    this.context = context;
    this.input = context.createGain();
    const wet = context.createGain();
    wet.gain.value = 0.32;
    const reverb = context.createConvolver();
    reverb.buffer = hall(context);
    this.output = context.createDynamicsCompressor();
    Object.assign(this.output.threshold, { value: -6 });
    Object.assign(this.output.ratio, { value: 12 });
    Object.assign(this.output.knee, { value: 6 });
    Object.assign(this.output.attack, { value: 0.002 });
    this.input.connect(this.output);
    this.input.connect(reverb).connect(wet).connect(this.output);
    this.output.connect(context.destination);
  }

  async load() {
    this.samples = await Promise.all(
      SAMPLES.map(async (name) => {
        const response = await fetch(`/piano/${name.replace('#', 's')}.mp3`);
        const buffer = await this.context.decodeAudioData(await response.arrayBuffer());
        return { midi: midiOf(name), buffer, onset: onsetOf(buffer) };
      }),
    );
  }

  play(midi, velocity = 0.7, pan = 0, when = this.context.currentTime) {
    const { context } = this;
    const sample = this.samples.reduce((a, b) => (Math.abs(b.midi - midi) < Math.abs(a.midi - midi) ? b : a));
    const source = context.createBufferSource();
    source.buffer = sample.buffer;
    source.playbackRate.value = 2 ** ((midi - sample.midi) / 12);
    const tone = context.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 2500 + 9000 * velocity ** 2;
    const level = context.createGain();
    level.gain.value = 2.3 * velocity ** 1.4;
    const panner = context.createStereoPanner();
    panner.pan.value = pan * 0.45;
    source.connect(tone).connect(level).connect(panner).connect(this.input);
    source.start(when, sample.onset);

    // A soft sine with a slow bloom keeps short high notes singing.
    const glass = context.createOscillator();
    glass.frequency.value = 440 * 2 ** ((midi - 69) / 12);
    const glassLevel = context.createGain();
    glassLevel.gain.setValueAtTime(0, when);
    glassLevel.gain.linearRampToValueAtTime(0.055 * velocity, when + 0.03);
    glassLevel.gain.exponentialRampToValueAtTime(0.0001, when + 2.6);
    glass.connect(glassLevel).connect(panner);
    glass.start(when);
    glass.stop(when + 2.7);
  }
}
