# Air Strings

Pinch the air, pull out a string of light, and play it with your fingers. In the browser, with just a webcam.

![Playing strings of light in the air](docs/strings.jpg)

## Run it

Node 20.11+ and Chrome.

```sh
npm install
npm start     # http://localhost:5177
```

- **Draw:** pinch with both hands together, pull apart, let go. Longer is lower.
- **Play:** touch the strings. Faster is louder.
- **Remove:** `Space` the last one, `X` all.

## How it works

- **Hands:** MediaPipe finds the fingers in every camera frame. A fingertip crossing a string is a note.
- **Light:** WebGL strings, sparks and glow over the video.
- **Sound:** piano samples with Web Audio.

Plain JavaScript, no build step. The video never leaves your computer.

## Credits

Idea: [alapan X art](https://www.instagram.com/alapanxart/), inspired by @yurii17k. Hands: [MediaPipe](https://github.com/google-ai-edge/mediapipe) (Apache 2.0).
Piano: [Salamander Grand Piano](https://archive.org/details/SalamanderGrandPianoV3) by Alexander Holm ([CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)), MP3s from [Tone.js](https://github.com/Tonejs/audio). Font: Instrument Serif (OFL).

[MIT](LICENSE)
