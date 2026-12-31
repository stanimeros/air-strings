// How everything looks: vibrating strings, sparks, fingertip trails, note labels.
// Turns the instrument's state into light shapes on the Stage.

import { noteName } from './notes.js';

const WHITE = [1, 0.96, 0.9];
const DIM = 0.5; // webcam brightness behind the strings
const TRAIL_MS = 420;
const EXPOSURES = 5; // sub-frame positions per string, so a fast vibration reads as a soft blur

// Low notes glow amber, high notes ice blue.
const PALETTE = [
  [69, [1, 0.5, 0.14]],
  [73, [1, 0.5, 0.16]],
  [76, [1, 0.3, 0.32]],
  [80, [0.86, 0.3, 0.9]],
  [82, [0.56, 0.36, 1]],
  [85, [0.25, 0.5, 1]],
  [88, [0.25, 0.8, 1]],
  [93, [0.5, 1, 0.95]],
];

const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
const clamp = (v) => Math.min(1, Math.max(0, v));
const ease = (k) => 1 - (1 - clamp(k)) ** 3;

export const colorOf = (midi) => {
  const upper = Math.max(1, PALETTE.findIndex(([m]) => m >= midi));
  const [m0, c0] = PALETTE[upper - 1];
  const [m1, c1] = PALETTE[upper];
  return mix(c0, c1, clamp((midi - m0) / (m1 - m0)));
};

const pictures = new Map();
const labelPicture = (midi, size) => {
  const key = `${midi}/${size}`;
  if (!pictures.has(key)) {
    const canvas = document.createElement('canvas');
    const pad = size * 0.4;
    Object.assign(canvas, { width: size * 2.6, height: size * 1.7 });
    const c = canvas.getContext('2d');
    c.shadowColor = 'rgba(0, 0, 0, 0.6)';
    c.shadowBlur = size * 0.22;
    c.fillStyle = 'rgb(255, 250, 242)';
    const [, letter, sharp, octave] = /^([A-G])(#?)(\d)$/.exec(noteName(midi));
    let x = pad;
    for (const [text, scale, lift] of [[letter, 1, 0], [sharp && '♯', 0.62, 0.3], [octave, 0.62, -0.06]]) {
      if (!text) continue;
      c.font = `italic ${size * scale}px "Instrument Serif", "Times New Roman", serif`;
      c.fillText(text, x, size * (1.15 - lift));
      x += c.measureText(text).width + size * 0.03;
    }
    canvas.textWidth = x - pad;
    canvas.pad = pad;
    pictures.set(key, canvas);
  }
  return { key, picture: pictures.get(key) };
};

export class Look {
  constructor(stage) {
    Object.assign(this, { stage, sparks: [], trails: new Map(), hands: [], vibrations: new Map(), last: 0 });
  }

  // --- what just happened ------------------------------------------------------------

  pluck({ string, at, x, y, velocity, direction }, t) {
    const { a = 0, t: before = t } = this.vibrations.get(string.id) ?? {};
    const left = a * Math.exp(-(t - before) / 700);
    this.vibrations.set(string.id, { t, at, velocity, sign: direction, a: Math.min(1.2, velocity + left * 0.4) });
    const color = colorOf(string.midi);
    for (let i = 0; i < 26 + 60 * velocity; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = (60 + 620 * Math.random() ** 2.2) * (0.5 + velocity);
      this.spark(x, y, Math.cos(angle) * speed, Math.sin(angle) * speed * 0.8 + direction * 160 * velocity, color, 0.35 + Math.random() * 0.8);
    }
  }

  born(string) {
    const color = colorOf(string.midi);
    for (const [x, y] of [[string.ax, string.ay], [string.bx, string.by]]) {
      for (let i = 0; i < 16; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 40 + 220 * Math.random();
        this.spark(x, y, Math.cos(angle) * speed, Math.sin(angle) * speed, color, 0.3 + Math.random() * 0.5);
      }
    }
  }

  spark(x, y, vx, vy, color, life) {
    if (this.sparks.length < 700) this.sparks.push({ x, y, vx, vy, color: mix(color, WHITE, Math.random() * 0.5), life, age: 0 });
  }

  fingers(hands, t) {
    this.hands = hands;
    for (const hand of hands) {
      if (!hand.seen) continue;
      hand.tips.forEach((tip, finger) => {
        const key = `${hand.id}/${finger}`;
        if (!this.trails.has(key)) this.trails.set(key, []);
        const trail = this.trails.get(key);
        const jump = trail.length && Math.hypot(tip.x - trail.at(-1).x, tip.y - trail.at(-1).y);
        if (jump > hand.size * 0.9) trail.length = 0; // a tracking slip, not a movement
        trail.push({ x: tip.x, y: tip.y, t });
      });
    }
  }

  // --- drawing -------------------------------------------------------------------------

  frame(instrument, t) {
    const dt = Math.min(0.05, (t - this.last) / 1000);
    this.last = t;
    const labels = [];
    for (const string of instrument.strings) this.string(string, t, labels);
    if (instrument.nextSlot) this.guide(instrument.nextSlot, t, labels);
    if (instrument.drawing) this.drawing(instrument.drawing, t, labels);
    else this.drawPinches(t);
    this.drawTrails(t);
    this.drawSparks(dt);
    this.stage.render(labels, DIM);
  }

  // Where the next string of a setup goes: a faint line, brighter where the hands meet.
  guide({ midi, ax, ay, bx, by }, t, labels) {
    const color = colorOf(midi);
    this.stage.ribbon([{ x: ax, y: ay }, { x: bx, y: by }], color, 0.22, 5, 5);
    this.stage.dot((ax + bx) / 2, (ay + by) / 2, 46, color, 0.35 + 0.15 * Math.sin(t / 260), 5);
    labels.push(this.label(midi, 46, ax + 14, ay - 14, 0.45));
  }

  string(string, t, labels) {
    const age = t - string.bornAt;
    const color = colorOf(string.midi);
    const grow = ease(age / 450);
    // A new string grows from its left end, or glides from the fingers into its place.
    const from = string.from ?? { ax: string.ax, ay: string.ay, bx: string.ax, by: string.ay };
    const [ax, ay, bx, by] = ['ax', 'ay', 'bx', 'by'].map((k) => from[k] + (string[k] - from[k]) * grow);
    const vibration = this.vibrations.get(string.id);
    const since = vibration ? (t - vibration.t) / 1000 : 99;
    const energy = vibration ? vibration.a * Math.exp(-since / 0.75) : 0;
    const flash = vibration ? Math.exp(-since / 0.12) * vibration.velocity : 0;

    // Rest state: a thin bright line in a soft halo.
    const gain = 0.8 + 0.7 * energy + 0.7 * flash;
    const exposures = energy > 0.012 ? EXPOSURES : 1;
    for (let i = 0; i < exposures; i++) {
      const shape = this.shape({ ax, ay, bx, by }, vibration, energy, since - (i / exposures) * 0.022);
      this.stage.ribbon(shape, mix(color, WHITE, 0.45), (gain * (1 + (exposures - 1) * 0.3)) / exposures, 4.6, 5);
      this.stage.ribbon(shape, color, (gain * 0.32) / exposures, 24, 5);
    }
    this.pulses({ ax, ay, bx, by }, color, vibration, since, energy);
    for (const [x, y] of [[ax, ay], [bx, by]]) {
      this.stage.dot(x, y, 11, mix(color, WHITE, 0.7), 1.3 + 0.6 * energy, 4);
      this.stage.dot(x, y, 38, color, 0.28 + 0.3 * energy, 5);
    }
    labels.push(this.label(string.midi, 46, ax + 14, ay - 14, 0.86 * grow));
  }

  // The string's shape: a plucked string is a triangle, i.e. a sum of harmonics that ring out.
  shape({ ax, ay, bx, by }, vibration, energy, since) {
    const length = Math.hypot(bx - ax, by - ay) || 1;
    const steps = energy > 0.012 ? 48 : 1;
    const [nx, ny] = [-(by - ay) / length, (bx - ax) / length];
    const swing = Math.min(46, 16 + length * 0.06) * energy;
    const at = vibration ? Math.min(0.9, Math.max(0.1, vibration.at)) : 0.5;
    const points = [];
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      let offset = 0;
      if (steps > 1) {
        for (let n = 1; n <= 5; n++) {
          const ring = Math.exp(-since * n * 1.1);
          offset += (Math.sin(n * Math.PI * at) / (n * n)) * Math.sin(n * Math.PI * u) * Math.cos(2 * Math.PI * 11 * n * since) * ring;
        }
        offset *= swing * vibration.sign;
      }
      points.push({ x: ax + (bx - ax) * u + nx * offset, y: ay + (by - ay) * u + ny * offset });
    }
    return points;
  }

  // Light running from the plucked point to both ends and back.
  pulses({ ax, ay, bx, by }, color, vibration, since, energy) {
    if (energy < 0.03 || since > 1.4) return;
    for (const direction of [-1, 1]) {
      let u = vibration.at + direction * since * 2.2;
      u = Math.abs(((u % 2) + 2) % 2);
      if (u > 1) u = 2 - u;
      const x = ax + (bx - ax) * u;
      const y = ay + (by - ay) * u;
      this.stage.dot(x, y, 26, mix(color, WHITE, 0.5), 0.9 * energy, 6);
    }
    const flash = Math.exp(-since / 0.09) * vibration.velocity;
    this.stage.dot(ax + (bx - ax) * vibration.at, ay + (by - ay) * vibration.at, 150, color, 0.4 * flash, 6);
    this.stage.dot(ax + (bx - ax) * vibration.at, ay + (by - ay) * vibration.at, 34, WHITE, 1.3 * flash, 5);
  }

  drawing({ ax, ay, bx, by, midi }, t, labels) {
    const color = colorOf(midi);
    const length = Math.hypot(bx - ax, by - ay);
    const tension = Math.min(1, length / 300);
    const points = Array.from({ length: 41 }, (_, i) => {
      const u = i / 40;
      const tremble = Math.sin(Math.PI * u) * (Math.sin(u * 17 + t / 23) + Math.sin(u * 29 - t / 17)) * 2.2 * tension;
      return { x: ax + (bx - ax) * u, y: ay + (by - ay) * u + tremble };
    });
    this.stage.ribbon(points, mix(color, WHITE, 0.6), 1.9, 7, 5);
    this.stage.ribbon(points, color, 0.8, 34, 5);
    for (const [x, y] of [[ax, ay], [bx, by]]) {
      this.stage.dot(x, y, 24, WHITE, 2.4, 5);
      this.stage.dot(x, y, 110, color, 0.7 + 0.1 * Math.sin(t / 40), 6);
      const angle = Math.random() * Math.PI * 2;
      this.spark(x, y, Math.cos(angle) * 130, Math.sin(angle) * 130 - 40, color, 0.2 + Math.random() * 0.4);
    }
    if (length > 60) {
      const label = this.label(midi, 78, (ax + bx) / 2, (ay + by) / 2 - 34, 1);
      label.x -= label.picture.textWidth / 2;
      labels.push(label);
    }
  }

  // A pinch that is recognized glows, so it is clear when to pull.
  drawPinches(t) {
    for (const { pinch, seen, pinchPoint } of this.hands) {
      if (!pinch || !seen) continue;
      this.stage.dot(pinchPoint.x, pinchPoint.y, 20, WHITE, 1.6, 5);
      this.stage.dot(pinchPoint.x, pinchPoint.y, 80, [1, 0.62, 0.3], 0.5 + 0.12 * Math.sin(t / 90), 6);
    }
  }

  drawTrails(t) {
    for (const [key, trail] of this.trails) {
      while (trail.length && t - trail[0].t > TRAIL_MS) trail.shift();
      if (!trail.length) {
        this.trails.delete(key);
        continue;
      }
      const tip = trail.at(-1);
      this.stage.dot(tip.x, tip.y, 26, WHITE, 0.55 * (1 - (t - tip.t) / TRAIL_MS), 6);
      if (trail.length < 3) continue;
      // Catmull-Rom between detections: smooth curves from 30 points a second.
      const points = [];
      for (let i = 0; i + 1 < trail.length; i++) {
        const [p0, p1, p2, p3] = [trail[Math.max(0, i - 1)], trail[i], trail[i + 1], trail[Math.min(trail.length - 1, i + 2)]];
        const speed = Math.hypot(p2.x - p1.x, p2.y - p1.y) / Math.max(1, p2.t - p1.t); // px per ms
        for (let k = 0; k < 6; k++) {
          const u = k / 6;
          const curve = (axis) =>
            0.5 * (2 * p1[axis] + (p2[axis] - p0[axis]) * u + (2 * p0[axis] - 5 * p1[axis] + 4 * p2[axis] - p3[axis]) * u * u + (3 * p1[axis] - p0[axis] - 3 * p2[axis] + p3[axis]) * u ** 3);
          const life = 1 - (t - (p1.t + (p2.t - p1.t) * u)) / TRAIL_MS;
          points.push({ x: curve('x'), y: curve('y'), gain: life ** 2 * clamp((speed - 0.12) / 0.9), width: 0.3 + 0.7 * life });
        }
      }
      this.stage.ribbon(points, [1, 0.86, 0.62], 1.3, 5, 5);
      this.stage.ribbon(points, [1, 0.55, 0.22], 0.35, 20, 5);
    }
  }

  drawSparks(dt) {
    for (const s of this.sparks) {
      s.age += dt;
      const drag = Math.exp(-2.6 * dt);
      s.vx *= drag;
      s.vy = s.vy * drag + 420 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      const life = 1 - s.age / s.life;
      if (life <= 0) continue;
      const tail = 0.022;
      this.stage.ribbon([{ x: s.x - s.vx * tail, y: s.y - s.vy * tail, gain: 0.1 }, { x: s.x + 1.5, y: s.y }], s.color, 2.4 * life, 3.2, 4);
    }
    this.sparks = this.sparks.filter((s) => s.age < s.life);
  }

  // x, y is where the text's baseline starts.
  label(midi, size, x, y, alpha) {
    const { key, picture } = labelPicture(midi, size);
    return { key, picture, x: x - picture.pad, y: y - size * 1.15, alpha };
  }
}
