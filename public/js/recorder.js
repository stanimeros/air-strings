// Records the canvas with the instrument audio, the untouched webcam picture, and a
// JSON log precise enough to redo the effect later. Files go to the local server.

const pick = (types) => types.find((type) => MediaRecorder.isTypeSupported(type));

const FINISHED = ['video/mp4;codecs=avc1.64002A,mp4a.40.2', 'video/mp4;codecs=avc1.640033,mp4a.40.2', 'video/mp4;codecs=avc1.64002A,opus', 'video/webm;codecs=vp9,opus'];
const RAW = ['video/mp4;codecs=avc1.64002A', 'video/mp4;codecs=avc1.640033', 'video/webm;codecs=vp8'];

const start = (stream, types, bits) => {
  const recorder = new MediaRecorder(stream, { mimeType: pick(types), videoBitsPerSecond: bits, audioBitsPerSecond: 256000 });
  const chunks = [];
  recorder.ondataavailable = ({ data }) => chunks.push(data);
  const started = new Promise((resolve) => (recorder.onstart = resolve));
  const blob = new Promise((resolve) => (recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType }))));
  const zero = performance.now(); // the file starts here; the start event comes ~0.2 s later
  recorder.start();
  return { recorder, zero, started, blob };
};

const upload = async (name, body) => {
  const response = await fetch(`/recordings/${name}`, { method: 'PUT', body });
  if (!response.ok) throw new Error(`Could not save ${name}`);
  return response.text();
};

export class Recorder {
  constructor() {
    this.active = false;
  }

  async start({ canvas, camera, audio, details }) {
    this.log = { version: 1, ...details, events: [], frames: [] };
    this.stream = canvas.captureStream(0); // pictures are handed over one by one, see picture()
    this.main = start(new MediaStream([...this.stream.getVideoTracks(), ...audio.getAudioTracks()]), FINISHED, 30e6);
    this.raw = camera && start(new MediaStream(camera.getVideoTracks()), RAW, 20e6);
    await Promise.all([this.main.started, this.raw?.started]);
    this.zero = this.main.zero;
    this.log.rawOffset = this.raw ? this.time(this.raw.zero) : null;
    this.active = true;
  }

  // Call right after each painted picture.
  picture() {
    this.stream?.getVideoTracks()[0].requestFrame();
  }

  // Seconds since the first recorded frame.
  time(t) {
    return Math.round(t - this.zero) / 1000;
  }

  event(type, t, data) {
    if (this.active) this.log.events.push({ t: this.time(t), type, ...data });
  }

  frame(hands, t) {
    if (!this.active) return;
    this.log.frames.push({
      t: this.time(t),
      hands: hands.filter((h) => h.seen).map((h) => ({ id: h.id, pinch: h.pinch, points: h.points.map((p) => [Math.round(p.x), Math.round(p.y)]) })),
    });
  }

  async stop() {
    this.active = false;
    this.log.duration = this.time(performance.now());
    for (const part of [this.main, this.raw]) part?.recorder.stop();
    this.stream.getTracks().forEach((track) => track.stop());
    const pad = (n) => String(n).padStart(2, '0');
    const d = new Date();
    const name = `take-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
    const extension = (blob) => (blob.type.includes('mp4') ? 'mp4' : 'webm');
    const [main, raw] = await Promise.all([this.main.blob, this.raw?.blob]);
    const files = [upload(`${name}.${extension(main)}`, main), upload(`${name}.json`, JSON.stringify(this.log))];
    if (raw) files.push(upload(`${name}-webcam.${extension(raw)}`, raw));
    return Promise.all(files);
  }
}
