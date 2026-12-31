// End-to-end check in real Chrome with a fake camera: scripted fingertips play the whole
// song while the app records. Also renders the song offline and checks pitch and level.
//   npm run test:browser            [CHROME=/path/to/chrome] [OUT=dir to keep the take] [FRAMING=9:16]

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { noteName, presetStrings, SONG, STAGES } from '../public/js/notes.js';
import { openHand, pluckPath } from './fake-hands.js';

const port = 5190 + Math.floor(Math.random() * 400);
const out = process.env.OUT ?? (await mkdtemp(join(tmpdir(), 'air-strings-')));
const framing = process.env.FRAMING ?? '16:9';
const { width, height } = STAGES[framing];

const server = spawn(process.execPath, [join(import.meta.dirname, '../server.mjs')], { env: { ...process.env, PORT: port, RECORDINGS: out }, stdio: ['ignore', 'pipe', 'inherit'] });
process.on('exit', () => server.kill());
await new Promise((resolve) => server.stdout.once('data', resolve));

const browser = await chromium.launch({
  ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' }),
  headless: !process.env.HEADED,
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--mute-audio'],
});
const page = await browser.newPage({ viewport: framing === '9:16' ? { width: 540, height: 960 } : { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));

// The fingertips, one entry per camera frame, 1.3 s per note like the real thing.
const rest = { left: { x: 60, y: height * 0.42 }, right: { x: width - 60, y: height * 0.42 } };
const frames = SONG.flatMap((midi) => {
  const string = presetStrings(framing).find((s) => s.midi === midi);
  const left = string.ax < width / 2;
  const still = openHand(left ? rest.right : rest.left, 70);
  return pluckPath(string, left ? rest.left : rest.right, { frames: 39 }).map((tip) => [openHand(tip, 70), still]);
});

await page.addInitScript(
  ({ framing, frames, width, height }) => {
    localStorage.framing = framing;
    // Swap what the tracker saw for the scripted hands (camera coordinates are mirrored).
    const { set } = Object.getOwnPropertyDescriptor(Worker.prototype, 'onmessage');
    Object.defineProperty(Worker.prototype, 'onmessage', {
      set(handler) {
        set.call(this, (message) => {
          const { data } = message;
          if (!data.hands) return handler(message);
          const [cropX, cropY] = airStrings.stage.crop(airStrings.stage.backAspect);
          const hands = window.playing ? (frames.shift() ?? []) : frames[0];
          const toCamera = ({ x, y }) => ({ x: 0.5 - (x / width - 0.5) * cropX, y: 0.5 + (y / height - 0.5) * cropY });
          handler({ data: { ...data, hands: hands.map((points) => points.map(toCamera)) } });
        });
      },
    });
    window.framesLeft = () => frames.length;
  },
  { framing, frames, width, height },
);

await page.goto(`http://localhost:${port}`);
await page.waitForFunction(() => !document.querySelector('#start').disabled);
await page.click('#start');
await page.waitForFunction(() => document.querySelector('#intro').hidden);

// --- the sound, rendered offline ---
const RATE = 48000;
const audio = Buffer.from(
  await page.evaluate(
    async ({ song, rate }) => {
      const { Piano } = await import('/js/audio.js');
      const context = new OfflineAudioContext(2, rate * (song.length * 1.3 + 3), rate);
      const piano = new Piano(context);
      await piano.load();
      song.forEach((midi, i) => piano.play(midi, 0.9, i % 4 === 3 ? 0.6 : -0.6, 0.5 + i * 1.3));
      const buffer = await context.startRendering();
      const mono = buffer.getChannelData(0).map((v, i) => (v + buffer.getChannelData(1)[i]) / 2);
      const bytes = new Uint8Array(mono.buffer);
      let text = '';
      for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
      return btoa(text);
    },
    { song: SONG, rate: RATE },
  ),
  'base64',
);
const samples = new Float32Array(audio.buffer, audio.byteOffset, audio.length / 4);
if (process.env.OUT) await writeFile(join(out, 'song.f32'), audio);
const peak = samples.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
const loudnessAt = (hz, from, length) => {
  let [re, im] = [0, 0];
  for (let i = 0; i < length; i++) {
    const window = Math.sin((Math.PI * i) / length) ** 2;
    re += samples[from + i] * window * Math.cos((2 * Math.PI * hz * i) / RATE);
    im += samples[from + i] * window * Math.sin((2 * Math.PI * hz * i) / RATE);
  }
  return Math.hypot(re, im);
};
SONG.forEach((midi, i) => {
  const from = Math.round((0.55 + i * 1.3) * RATE);
  const candidates = Array.from({ length: 25 }, (_, k) => midi - 12 + k);
  // The new note against what was ringing just before it.
  const rise = (m) => loudnessAt(440 * 2 ** ((m - 69) / 12), from, 12000) - 0.8 * loudnessAt(440 * 2 ** ((m - 69) / 12), from - 15000, 12000);
  const loudest = candidates.reduce((a, b) => (rise(b) > rise(a) ? b : a));
  assert.equal(noteName(loudest), noteName(midi), `offline note ${i + 1}`);
});
assert.ok(peak > 0.2 && peak < 0.99, `peak ${peak}`);

// --- the take ---
await page.keyboard.press('1');
await page.keyboard.press('Space');
await page.waitForFunction(() => airStrings.recorder.active);
await page.evaluate(() => (window.playing = true));
if (process.env.OUT) {
  await page.waitForTimeout(2500);
  await page.screenshot({ path: join(out, 'page.png') });
}
await page.waitForFunction(() => framesLeft() === 0, null, { timeout: 40000 });
await page.waitForTimeout(600);
const stats = await page.evaluate(() => airStrings.readStats());
await page.keyboard.press('Space');
await page.waitForFunction(() => document.querySelector('#notice').textContent.startsWith('Saved'));

const files = await readdir(out);
const log = JSON.parse(await readFile(join(out, files.filter((f) => f.startsWith('take') && f.endsWith('.json')).sort().at(-1)), 'utf8'));
const plucks = log.events.filter((e) => e.type === 'pluck');
assert.deepEqual(plucks.map((e) => e.note), SONG.map(noteName));
assert.deepEqual(plucks.map((e) => e.songIndex), SONG.map((_, i) => i));
assert.equal(log.strings.length, 8);
assert.ok(log.frames.length > log.duration * 15);
const videos = files.filter((f) => /\.(mp4|webm)$/.test(f));
assert.ok(videos.length >= 2);
for (const file of videos) assert.ok((await stat(join(out, file))).size > 100000, file);
assert.deepEqual(errors, []);

console.log('ok: 16 notes played and recorded', { peak: peak.toFixed(2), ...stats, out, files });
await browser.close();
process.exit(0);
