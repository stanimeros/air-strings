// Wires camera -> tracker -> instrument -> sound and picture, plus keys and page chrome.

import { Piano } from './audio.js';
import { HandTracker } from './hands.js';
import { Instrument } from './instrument.js';
import { Look } from './look.js';
import { slotsFor } from './notes.js';
import { Stage } from './gl.js';

const $ = (id) => document.getElementById(id);
const problem = (text) => ($('problem').textContent = text);
const [WIDTH, HEIGHT] = [1920, 1080];
const TRACK_SIZE = 640; // longer side of the picture handed to the tracker
const BUILT_IN = /facetime|macbook|built-in|integrated/i;

const stage = new Stage($('stage'));
const look = new Look(stage);

// ?left=E6,Ds6&right=E5,Ds5 asks for these strings, one after the other.
const setup = () => {
  const query = new URLSearchParams(location.search);
  try {
    return slotsFor(query.get('left'), query.get('right')).map(({ midi, y, a, b }) => ({ midi, ax: a * WIDTH, ay: y * HEIGHT, bx: b * WIDTH, by: y * HEIGHT }));
  } catch (error) {
    problem(error.message);
    return [];
  }
};
const instrument = new Instrument({ width: WIDTH, height: HEIGHT, slots: setup() });
const tracker = new HandTracker(WIDTH);
const video = Object.assign(document.createElement('video'), { muted: true, playsInline: true });

let context;
let piano;
let camera;
let started = false;
let handsSeenAt = 0;

// --- small page helpers ------------------------------------------------------------

let noticeTimer;
const notice = (text, ms = 1800) => {
  $('notice').textContent = text;
  $('notice').classList.add('on');
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => $('notice').classList.remove('on'), ms);
};

const remove = (string) => string && instrument.remove(string);

// --- camera ----------------------------------------------------------------------------

const cameraProblem = (error) =>
  ({
    NotAllowedError: 'The camera is blocked. Allow it with the camera icon in the address bar\n(or System Settings > Privacy & Security > Camera), then press Start again.',
    NotFoundError: 'No camera found. Connect one and press Start again.',
    NotReadableError: 'The camera is busy. Close other apps that use it and press Start again.',
  })[error.name] ?? `The camera did not start: ${error.message}`;

const openCamera = async (deviceId) => {
  camera?.getTracks().forEach((track) => track.stop());
  const constraints = { width: { ideal: WIDTH }, height: { ideal: HEIGHT }, frameRate: { ideal: 60 }, resizeMode: { ideal: 'none' } };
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

const analyse = async (shot) => {
  busy = shot;
  stage.uploadVideo(video);
  const { videoWidth, videoHeight } = video;
  const scale = Math.min(1, TRACK_SIZE / Math.max(videoWidth, videoHeight));
  const size = { resizeWidth: Math.round(videoWidth * scale), resizeHeight: Math.round(videoHeight * scale), resizeQuality: 'low' };
  const bitmap = await createImageBitmap(video, size);
  worker.postMessage({ bitmap, t: shot.t }, [bitmap]);
};

const onCameraFrame = (now, { captureTime }) => {
  video.requestVideoFrameCallback(onCameraFrame);
  const shot = { t: captureTime ?? now };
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
    return readyToStart();
  }
  const [cropX, cropY] = stage.crop(stage.backAspect);
  const { width, height } = stage.canvas;
  const toStage = ({ x, y }) => ({ x: ((0.5 - x) / cropX + 0.5) * width, y: ((y - 0.5) / cropY + 0.5) * height });
  stage.showVideo();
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
  for (const event of instrument.update(hands, t)) {
    const now = performance.now();
    if (event.type === 'pluck') {
      piano?.play(event.midi, event.velocity, (event.x / WIDTH) * 2 - 1);
      look.pluck(event, now);
    } else {
      const { string } = event;
      piano?.play(string.midi, 0.42, (string.ax + string.bx) / WIDTH - 1);
      look.born(string);
    }
  }
};

// --- keys (by position, so any keyboard language works) -----------------------------------------

const keys = {
  KeyZ: () => remove(instrument.strings.at(-1)),
  Backspace: () => instrument.clear(),
  KeyC: nextCamera,
};

addEventListener('keydown', async (event) => {
  if (!started || event.repeat || event.metaKey || event.ctrlKey || event.altKey || !keys[event.code]) return;
  event.preventDefault();
  try {
    await keys[event.code]();
  } catch (error) {
    notice(error.message, 5000);
  }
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
  look.frame(instrument, now);
};

// Once a second: a hint when the hands are lost.
const luma = Object.assign(document.createElement('canvas'), { width: 16, height: 16 }).getContext('2d', { willReadFrequently: true });
const tick = () => {
  const now = performance.now();
  if (started && now - handsSeenAt > 5000 && video.videoWidth) {
    luma.drawImage(video, 0, 0, 16, 16);
    const { data } = luma.getImageData(0, 0, 16, 16);
    const brightness = data.reduce((sum, v, i) => sum + (i % 4 < 3 ? v : 0), 0) / 768;
    notice(brightness < 50 ? 'It is dark: turn on a light in front of you' : 'Show your hands to the camera', 1500);
  }
};
setInterval(tick, 1000);

stage.resize(WIDTH, HEIGHT);
await document.fonts.load('italic 40px "Instrument Serif"');
paint();
startTracker('GPU');

// For tests and the console.
window.airStrings = { instrument, tracker, look, stage, onHands };
