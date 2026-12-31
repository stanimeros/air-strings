// Wires camera -> tracker -> instrument -> sound and picture, plus keys and page chrome.

import { Piano } from './audio.js';
import { HandTracker } from './hands.js';
import { Instrument } from './instrument.js';
import { Look } from './look.js';
import { noteName, presetStrings, SONG, STAGES } from './notes.js';
import { Recorder } from './recorder.js';
import { Stage } from './gl.js';

const $ = (id) => document.getElementById(id);
const TRACK_SIZE = 640; // longer side of the picture handed to the tracker
const BUILT_IN = /facetime|macbook|built-in|integrated/i;

const stage = new Stage($('stage'));
const look = new Look(stage);
const recorder = new Recorder();
const video = Object.assign(document.createElement('video'), { muted: true, playsInline: true });

let framing = localStorage.framing in STAGES ? localStorage.framing : '16:9';
let instrument;
let tracker;
let context;
let piano;
let sink; // instrument audio (and mic) on its way to the recorder
let mic;
let camera;
let started = false;
let handsSeenAt = 0;
const parked = {}; // strings of the framing that is not on screen
const stats = { track: [], latency: [], frames: [], camera: [] };

// --- small page helpers ------------------------------------------------------------

let noticeTimer;
const notice = (text, ms = 1800) => {
  $('notice').textContent = text;
  $('notice').classList.add('on');
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => $('notice').classList.remove('on'), ms);
};

const sample = (list, value, keep = 120) => {
  list.push(value);
  if (list.length > keep) list.shift();
};
const median = (list) => (list.length ? [...list].sort((a, b) => a - b)[list.length >> 1] : 0);

const refreshBar = () => {
  const next = instrument.nextString;
  const flag = (on, text) => (on ? `<b>${text}</b>` : `${text} off`);
  $('state').innerHTML = [
    `<b>${framing}</b>`,
    instrument.songMode ? `<b>song</b> ${next ? `${instrument.position + 1}/${SONG.length}, next ${noteName(next.midi)}` : instrument.songReady ? 'finished' : `${instrument.strings.length}/8 strings`}` : '<b>free</b>',
    flag(instrument.guard, 'guard'),
    flag(look.highlight, 'highlight'),
    flag(look.labels, 'labels'),
    mic ? '<b>mic on</b>' : '',
  ].filter(Boolean).join(' · ');
};
$('keys').innerHTML = [
  ['Space', 'record'], ['1', 'strings'], ['2', 'strings, animated'], ['Z', 'undo'], ['⌫', 'clear'], ['click', 'delete one'], ['R', 'restart song'],
  ['A', 'highlight'], ['G', 'guard'], ['M', 'song / free'], ['L', 'labels'], ['S', 'save'], ['O', 'restore'], ['V', '16:9 / 9:16'], ['C', 'camera'], ['N', 'mic'], ['P', 'stats'], ['H', 'hide this'],
].map(([key, what]) => `<b>${key}</b> ${what}`).join(' &nbsp; ');

// --- framing and strings -------------------------------------------------------------

const useFraming = (name) => {
  if (instrument) parked[framing] = instrument.layout();
  framing = localStorage.framing = name;
  const { width, height } = STAGES[name];
  stage.resize(width, height);
  document.body.style.setProperty('--ratio', width / height);
  const { songMode = true, guard = true } = instrument ?? {};
  instrument = Object.assign(new Instrument({ width, height }), { songMode, guard });
  tracker = new HandTracker(Math.max(width, height));
  look.trails.clear();
  place(parked[name] ?? []);
};

const place = (strings, stagger = 0) => {
  instrument.clear();
  const now = performance.now();
  strings.forEach((string, i) => {
    const added = instrument.add(string, now, i * stagger);
    recorder.event('string', now + i * stagger, describe(added));
    if (stagger) setTimeout(() => instrument.strings.includes(added) && look.born(added), i * stagger);
  });
  refreshBar();
};

const describe = ({ id, midi, ax, ay, bx, by }) => ({ id, note: noteName(midi), midi, from: [ax, ay].map(Math.round), to: [bx, by].map(Math.round) });

const remove = (string) => {
  if (!string) return;
  instrument.remove(string);
  recorder.event('remove', performance.now(), { id: string.id });
  refreshBar();
};

// --- camera ----------------------------------------------------------------------------

const cameraProblem = (error) =>
  ({
    NotAllowedError: 'The camera is blocked. Allow it with the camera icon in the address bar\n(or System Settings > Privacy & Security > Camera), then press Start again.',
    NotFoundError: 'No camera found. Connect one and press Start again.',
    NotReadableError: 'The camera is busy. Close other apps that use it and press Start again.',
  })[error.name] ?? `The camera did not start: ${error.message}`;

const openCamera = async (deviceId) => {
  camera?.getTracks().forEach((track) => track.stop());
  // Recent Mac cameras also have a native portrait format, which keeps 9:16 sharp.
  const { width, height } = STAGES[framing];
  const constraints = { width: { ideal: width }, height: { ideal: height }, frameRate: { ideal: 60 }, resizeMode: { ideal: 'none' } };
  if (deviceId) constraints.deviceId = { exact: deviceId };
  camera = await navigator.mediaDevices.getUserMedia({ video: constraints });
  const [track] = camera.getVideoTracks();
  if (!deviceId && !BUILT_IN.test(track.label)) {
    // Do not start on a virtual or phone camera when the Mac has its own.
    const own = (await cameras()).find((device) => BUILT_IN.test(device.label));
    if (own) return openCamera(own.deviceId);
  }
  track.onended = () => notice('The camera was disconnected. Press C to pick another one.', 8000);
  video.srcObject = camera;
  await video.play();
  handsSeenAt = performance.now();
};

const cameras = async () => (await navigator.mediaDevices.enumerateDevices()).filter((device) => device.kind === 'videoinput');

const nextCamera = async () => {
  const list = await cameras();
  const current = camera?.getVideoTracks()[0].getSettings().deviceId;
  const next = list[(list.findIndex((device) => device.deviceId === current) + 1) % list.length];
  if (!next) return notice('No camera found');
  localStorage.camera = next.deviceId;
  await openCamera(next.deviceId);
  notice(`${next.label}, ${video.videoWidth}×${video.videoHeight}`);
};

// --- tracking ----------------------------------------------------------------------------

let worker;
let trackerReady = false;
let busy = null; // the camera frame being analysed
let waiting = null; // a newer one that arrived meanwhile

// The part of the camera picture to search for hands. The model looks at a square, so in a
// tall picture hands get too small for it: there, only a square around the strings is used.
const trackedRegion = () => {
  const [cropX, cropY] = stage.crop(stage.backAspect);
  const width = Math.min(1, cropX * 1.3); // hands may reach out of the visible part
  const height = Math.min(cropY, width * stage.backAspect);
  return { x: (1 - width) / 2, y: (1 - cropY) / 2 + (cropY - height) * 0.55, width, height };
};

const analyse = async (shot) => {
  busy = shot;
  stage.uploadVideo(video);
  const { videoWidth, videoHeight } = video;
  const region = trackedRegion();
  const [width, height] = [region.width * videoWidth, region.height * videoHeight];
  const scale = Math.min(1, TRACK_SIZE / Math.max(width, height));
  const size = { resizeWidth: Math.round(width * scale), resizeHeight: Math.round(height * scale), resizeQuality: 'low' };
  const bitmap = await createImageBitmap(video, region.x * videoWidth, region.y * videoHeight, width, height, size);
  worker.postMessage({ bitmap, region, t: shot.t }, [bitmap]);
};

const onCameraFrame = (now, { captureTime }) => {
  video.requestVideoFrameCallback(onCameraFrame);
  const shot = { t: captureTime ?? now };
  sample(stats.camera, shot.t);
  if (!trackerReady) {
    stage.uploadVideo(video);
    stage.showVideo();
  } else if (busy) waiting = shot;
  else analyse(shot);
};
video.requestVideoFrameCallback(onCameraFrame);

const startTracker = (delegate) => {
  worker = new Worker('/js/tracker.worker.js', { type: 'module', name: delegate });
  worker.onmessage = (message) => onTracker(message, delegate);
};

const onTracker = ({ data }, delegate) => {
  if (data.error) {
    console.warn(data.error);
    if (delegate === 'CPU') return problem(`Hand tracking did not load: ${data.error}`);
    worker.terminate();
    return startTracker('CPU');
  }
  if (data.ready) {
    trackerReady = true;
    stats.delegate = data.ready;
    return readyToStart();
  }
  const [cropX, cropY] = stage.crop(stage.backAspect);
  const { width, height } = stage.canvas;
  const toStage = ({ x, y }) => ({ x: ((0.5 - x) / cropX + 0.5) * width, y: ((y - 0.5) / cropY + 0.5) * height });
  stage.showVideo();
  sample(stats.track, data.ms);
  onHands(data.hands.map((points) => points.map(toStage)), busy.t);
  busy = null;
  if (waiting) {
    analyse(waiting);
    waiting = null;
  }
};

// Everything the instrument does starts here, once per camera frame.
const onHands = (detections, t) => {
  const hands = tracker.update(detections, t);
  if (detections.length) handsSeenAt = performance.now();
  look.fingers(hands, t);
  recorder.frame(hands, performance.now());
  for (const event of instrument.update(hands, t)) {
    const now = performance.now();
    const { type, string } = event;
    if (type === 'pluck') {
      piano?.play(event.midi, event.velocity, (event.x / instrument.width) * 2 - 1);
      look.pluck(event, now);
      sample(stats.latency, now - t);
      recorder.event('pluck', now, { id: string.id, note: noteName(event.midi), midi: event.midi, velocity: event.velocity, x: Math.round(event.x), y: Math.round(event.y), hand: event.hand, finger: event.finger, songIndex: event.songIndex });
    } else if (type === 'string') {
      piano?.play(string.midi, 0.42, (string.ax + string.bx) / instrument.width - 1);
      look.born(string);
      recorder.event('string', now, describe(string));
    } else if (type === 'ignored') {
      notice(`Next is ${noteName(event.wanted.midi)}`, 900);
      continue;
    }
    refreshBar();
  }
};

// --- recording ------------------------------------------------------------------------------

let counting = false;
const toggleRecording = async () => {
  if (counting || !started) return;
  if (recorder.active) {
    $('recording').classList.remove('on');
    notice('Saving…', 60000);
    try {
      const files = await recorder.stop();
      notice(`Saved ${files[0]}`, 6000);
    } catch (error) {
      notice(error.message, 10000);
    }
    return;
  }
  counting = true;
  for (const n of [3, 2, 1]) {
    $('countdown').textContent = n;
    await new Promise((resolve) => setTimeout(resolve, 800));
  }
  $('countdown').textContent = '';
  instrument.restartSong();
  refreshBar();
  await recorder.start({
    canvas: stage.canvas,
    camera,
    audio: sink.stream,
    details: { framing, stage: STAGES[framing], camera: { width: video.videoWidth, height: video.videoHeight, mirrored: false }, strings: instrument.strings.map(describe) },
  });
  counting = false;
  $('recording').classList.add('on');
};

const toggleMic = async () => {
  if (mic) {
    mic.source.disconnect();
    mic.stream.getTracks().forEach((track) => track.stop());
    mic = null;
  } else {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    const source = context.createMediaStreamSource(stream);
    source.connect(sink);
    mic = { stream, source };
  }
  refreshBar();
};

// --- keys (by position, so any keyboard language works) -----------------------------------------

const keys = {
  Space: toggleRecording,
  Digit1: () => place(presetStrings(framing)),
  Digit2: () => place(presetStrings(framing), 220),
  KeyZ: () => remove(instrument.strings.at(-1)),
  Backspace: () => place([]),
  KeyR: () => (instrument.restartSong(), notice('Song from the start')),
  KeyA: () => (look.highlight = !look.highlight),
  KeyG: () => (instrument.guard = !instrument.guard),
  KeyM: () => (instrument.songMode = !instrument.songMode),
  KeyL: () => (look.labels = !look.labels),
  KeyS: () => {
    localStorage[`layout ${framing}`] = JSON.stringify(instrument.layout());
    notice('Layout saved');
  },
  KeyO: () => {
    const saved = localStorage[`layout ${framing}`];
    if (saved) place(JSON.parse(saved));
    else notice('No saved layout for this framing');
  },
  KeyV: async () => {
    if (recorder.active || counting) return notice('Stop the recording first');
    useFraming(framing === '16:9' ? '9:16' : '16:9');
    if (started) await openCamera(localStorage.camera);
  },
  KeyC: () => (recorder.active || counting ? notice('Stop the recording first') : nextCamera()),
  KeyN: toggleMic,
  KeyP: () => ($('stats').textContent = $('stats').textContent ? '' : ' '),
  KeyH: () => ($('bar').hidden = !$('bar').hidden),
};

addEventListener('keydown', async (event) => {
  if (!started || event.repeat || event.metaKey || event.ctrlKey || event.altKey || !keys[event.code]) return;
  event.preventDefault();
  try {
    await keys[event.code]();
  } catch (error) {
    counting = false;
    notice(error.name === 'NotAllowedError' ? 'Permission was denied' : error.message, 5000);
  }
  refreshBar();
});

stage.canvas.addEventListener('click', ({ offsetX, offsetY }) => {
  const scale = stage.canvas.width / stage.canvas.clientWidth;
  remove(instrument.nearest({ x: offsetX * scale, y: offsetY * scale }));
});

let idleTimer;
addEventListener('mousemove', () => {
  document.body.classList.remove('idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => document.body.classList.toggle('idle', started), 1500);
});

// --- start ------------------------------------------------------------------------------------------

const problem = (text) => {
  $('problem').textContent = text;
};

const readyToStart = () => {
  $('start').textContent = 'Start';
  $('start').disabled = false;
  $('start').focus();
};

$('start').onclick = async () => {
  $('start').disabled = true;
  problem('');
  try {
    if (!context) {
      context = new AudioContext({ latencyHint: 'interactive' });
      piano = new Piano(context);
      sink = context.createMediaStreamDestination();
      piano.output.connect(sink);
    }
    await Promise.all([context.resume(), piano.samples ?? piano.load()]);
    // A remembered camera may be gone; fall back to the default one.
    await openCamera(localStorage.camera).catch((error) => {
      if (!localStorage.camera || error.name === 'NotAllowedError') throw error;
      delete localStorage.camera;
      return openCamera();
    });
    started = true;
    $('intro').hidden = true;
  } catch (error) {
    problem(cameraProblem(error));
    readyToStart();
  }
};

// 60 pictures a second are enough; on a 120 Hz screen every other one is skipped.
let painted = 0;
const paint = () => {
  requestAnimationFrame(paint);
  const now = performance.now();
  if (now - painted < 13) return;
  painted = now;
  sample(stats.frames, now);
  look.frame(instrument, now);
  recorder.picture();
};

// Once a second: recording clock, stats, and a hint when the hands are lost.
const luma = Object.assign(document.createElement('canvas'), { width: 16, height: 16 }).getContext('2d', { willReadFrequently: true });
const tick = () => {
  const now = performance.now();
  if (recorder.active) $('recording').lastElementChild.textContent = `${recorder.time(now).toFixed(0)} s`;
  if ($('stats').textContent) $('stats').textContent = JSON.stringify(readStats(), null, 1).replace(/[{}",]/g, '').trim();
  if (started && now - handsSeenAt > 5000 && video.videoWidth) {
    luma.drawImage(video, 0, 0, 16, 16);
    const { data } = luma.getImageData(0, 0, 16, 16);
    const brightness = data.reduce((sum, v, i) => sum + (i % 4 < 3 ? v : 0), 0) / 768;
    notice(brightness < 50 ? 'It is dark: turn on a light in front of you' : 'Show your hands to the camera', 1500);
  }
};
setInterval(tick, 1000);

const rate = (times) => (times.length > 1 ? Math.round(((times.length - 1) * 10000) / (times.at(-1) - times[0])) / 10 : 0);
const readStats = () => ({
  'picture fps': rate(stats.frames),
  'camera fps': rate(stats.camera),
  camera: `${video.videoWidth}×${video.videoHeight}`,
  tracking: `${median(stats.track).toFixed(1)} ms on ${stats.delegate}`,
  'camera to sound': `${median(stats.latency).toFixed(0)} ms + ${context ? ((context.baseLatency + context.outputLatency) * 1000).toFixed(0) : 0} ms output`,
});

useFraming(framing);
await document.fonts.load('italic 40px "Instrument Serif"');
paint();
startTracker('GPU');

// For tests and the console.
window.airStrings = { get instrument() { return instrument; }, get piano() { return piano; }, look, stage, recorder, onHands, readStats, place, video };
