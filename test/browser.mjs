// The whole page in real Chrome with a fake camera: scripted hands draw a string and pluck it.
//   npm run test:browser            [CHROME=/path/to/chrome] [SHOT=picture.png]

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { openHand, pinchingHand, pointingHand } from './fake-hands.js';

const port = 5190 + Math.floor(Math.random() * 400);
const server = spawn(process.execPath, [join(import.meta.dirname, '../server.mjs')], { env: { ...process.env, PORT: port }, stdio: ['ignore', 'pipe', 'inherit'] });
process.on('exit', () => server.kill());
await new Promise((resolve) => server.stdout.once('data', resolve));

const browser = await chromium.launch({
  ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' }),
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--mute-audio'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
await page.goto(`http://localhost:${port}`);
await page.waitForFunction(() => !document.querySelector('#start').disabled);
await page.click('#start');
await page.waitForFunction(() => document.querySelector('#intro').hidden);

const pull = (half, hand) => [hand({ x: 700 - half, y: 400 }), hand({ x: 700 + half, y: 400 })];
const draw = [];
for (let half = 40; half <= 200; half += 10) draw.push(pull(half, pinchingHand));
for (let i = 0; i < 12; i++) draw.push(pull(200, pinchingHand));
for (let i = 0; i < 24; i++) draw.push(pull(230, openHand)); // let go and wait
const pluck = [330, 330, 330, 330, 330, 330, 390, 450, 510].map((y) => [pointingHand({ x: 700, y })]);

const play = (frames) =>
  page.evaluate(async (frames) => {
    const plucked = [];
    const { pluck } = airStrings.look;
    airStrings.look.pluck = function (event, t) {
      plucked.push(event.midi);
      pluck.call(this, event, t);
    };
    for (const hands of frames) {
      airStrings.onHands(hands, performance.now());
      await new Promise((resolve) => setTimeout(resolve, 33));
    }
    airStrings.look.pluck = pluck;
    return { plucked, strings: airStrings.instrument.strings.map((s) => s.midi) };
  }, frames);

// The real tracker finds no hands in the fake camera picture; keep it from interrupting.
await page.evaluate(() => {
  const { update } = airStrings.tracker;
  airStrings.tracker.update = function (hands, t) {
    if (hands.length) return update.call(this, hands, t);
    for (const hand of this.hands) hand.seen = false;
    return this.hands;
  };
});
const drawn = await play(draw);
assert.equal(drawn.strings.length, 1);
assert.deepEqual(drawn.plucked, []);
await page.waitForTimeout(600);
const played = await play(pluck);
if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
assert.deepEqual(played.plucked, drawn.strings);

await page.keyboard.press('z');
assert.equal(await page.evaluate(() => airStrings.instrument.strings.length), 0);
assert.deepEqual(errors, []);
console.log('ok: drew a string, plucked it, removed it');
await browser.close();
process.exit(0);
