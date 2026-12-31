// Hand tracking off the main thread. In: { bitmap, region, t }, where region is the part of
// the camera picture (as fractions) shown in bitmap. Out: { t, ms, hands } with hands as
// arrays of 21 { x, y } points, normalized to the whole camera picture.

import { FilesetResolver, HandLandmarker } from '/vendor/tasks-vision/vision_bundle.mjs';

let landmarker;

// Worker name = delegate. MediaPipe can only be set up once per worker, so the page
// starts a new one on the CPU if the GPU is refused.
const load = async () => {
  const fileset = await FilesetResolver.forVisionTasks('/vendor/tasks-vision/wasm', true);
  landmarker = await HandLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: '/models/hand_landmarker.task', delegate: self.name },
    runningMode: 'VIDEO',
    numHands: 2,
    // Low on purpose: blurred, fast hands must not get lost.
    minHandDetectionConfidence: 0.25,
    minHandPresenceConfidence: 0.25,
    minTrackingConfidence: 0.25,
  });
  // The first inference compiles shaders; do it now instead of on the first real frame.
  const blank = new OffscreenCanvas(640, 360);
  blank.getContext('2d').fillRect(0, 0, 640, 360);
  landmarker.detectForVideo(blank.transferToImageBitmap(), 1);
  postMessage({ ready: self.name });
};

onmessage = ({ data: { bitmap, region, t } }) => {
  const started = performance.now();
  let hands = [];
  try {
    hands = landmarker.detectForVideo(bitmap, t).landmarks.map((points) => points.map(({ x, y }) => ({ x: region.x + x * region.width, y: region.y + y * region.height })));
  } finally {
    bitmap.close();
    postMessage({ t, ms: performance.now() - started, hands });
  }
};

load().catch((error) => postMessage({ error: String(error) }));
