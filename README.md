# Air Strings

Pinch the air in front of your webcam, pull out a string of light, and pluck it with a fingertip.
A browser instrument built on hand tracking, WebGL and Web Audio. No build step, and nothing leaves your computer.

## Quick start

Needs Node 20.11+ and Chrome.

```sh
npm install   # once, needs the internet
npm start     # then open http://localhost:5177
```

Press **Start** and allow the camera. After the install it works offline.

## Playing

- **Draw**: bring both hands together, pinch thumb, index and middle finger of each, pull apart, let go.
  The note is shown while you pull: longer is lower, from G6 down to A4. Every semitone is the same distance.
  Rest a moment and the note holds. A pinch that is seen glows.
- **Play**: touch the strings. Every finger that crosses one plays it, up or down, and faster is louder.
- **Play with one finger**: curl the other fingers in and point. Only the index finger plays, and its tip lights up.
- **Remove**: `Space`, `Backspace` or `Z` the string you are pulling or the last one, `X` all of them, or click one.
  Open both hands before you pull the next string.

`C` switches the camera. The key bar disappears when the mouse rests.

Light from the front helps the tracking most.

## How it works

| File | |
| --- | --- |
| `public/js/tracker.worker.js` | MediaPipe hand landmarks in a worker |
| `public/js/hands.js` | Stable hand identity, smoothing, pinches |
| `public/js/instrument.js` | Drawing and pluck detection |
| `public/js/notes.js` | Length to pitch |
| `public/js/look.js`, `gl.js` | Strings, sparks and trails as HDR light with bloom, over the graded video |
| `public/js/audio.js` | Piano samples, hall, limiter |
| `server.mjs` | Local static server |

A pluck is a fingertip's step between two camera frames crossing a string, so fast flicks are not missed. The video
frame is shown together with its own tracking result, so the light stays on the fingers. The server's content security
policy blocks every outside connection, including MediaPipe's usage metrics.

```sh
npm test               # drawing, plucks, pitch
npm run test:browser   # the page in Chrome with a fake camera
```

## Credits

- Idea: the *Air String* reel by [alapan X art](https://www.instagram.com/alapanxart/), itself inspired by @yurii17k. All code here is our own.
- [MediaPipe](https://github.com/google-ai-edge/mediapipe) hand landmarker, model included in `public/models` (Apache 2.0)
- Piano: [Salamander Grand Piano](https://archive.org/details/SalamanderGrandPianoV3) by Alexander Holm ([CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)), a few notes as MP3 from [Tone.js](https://github.com/Tonejs/audio)
- Font: [Instrument Serif](https://github.com/Instrument/instrument-serif) (SIL OFL 1.1, `public/fonts/OFL.txt`)

Code: MIT, see [LICENSE](LICENSE).
