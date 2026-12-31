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
  Recognized pinches glow. The note name follows the length: longer is lower.
- **Pluck**: flick a fingertip across a string. Faster is louder. Downward flicks are the most reliable;
  the finger travelling back up stays silent.
- **Song mode** (default) knows a 16-note melody on 8 strings. Each string you draw gets the next note that side
  still needs (high notes left, low notes right, top to bottom). Once all 8 are up, drawing is off, the next
  string glows softly, and with the *guard* on only that string sounds.

```
E6 E6 E6 E5 | D#6 D#6 D#6 D#5 | C#6 C#6 C#6 C#5 | A5 A5 G#5 E6
```

Leave at least 0.6 s between notes with the guard on (about 1.3 s sounds right).

## Keys

| Key | |
| --- | --- |
| `Space` | Record: 3-2-1, then again to stop and save |
| `1` / `2` | Place all 8 song strings at once / with an animation |
| `Z`, `Backspace`, click | Undo the last string, clear all, delete the clicked one |
| `R` | Song from the start (recording does this too) |
| `A` / `G` | Highlight of the next string / guard against wrong strings |
| `M` | Song mode or free mode (chromatic, A4 to A6) |
| `S` / `O` | Save / restore the layout of this framing |
| `V` | 16:9 or 9:16 |
| `C` / `N` | Next camera / microphone in the recording (off by default) |
| `L`, `P`, `H` | Note labels, performance numbers, hide the key bar |

## Recording

Takes go to `recordings/`. Page chrome is never in the picture.

- `take-….mp4`: the finished picture, 1920×1080 or 1080×1920 at 60 fps, with the instrument's sound
- `take-…-webcam.mp4`: the untouched camera picture (not mirrored), to redo the effect later
- `take-….json`: strings, plucks and all hand points in stage pixels, in seconds from the start of the take.
  `rawOffset` is where the webcam file starts on that clock.

The browser writes the sound about 50 ms late and with a slightly variable frame rate. To fix both before editing:

```sh
ffmpeg -i take.mp4 -itsoffset -0.05 -i take.mp4 -map 0:v -map 1:a -r 60 -c:v libx264 -crf 14 -pix_fmt yuv420p -c:a aac -b:a 256k take-edit.mp4
```

In 9:16 the app asks for a native 1080×1920 camera format, which recent MacBook cameras have. Other cameras are
cropped from landscape, which is softer and much narrower. Sit back until both hands fit beside you, with light from the front.

## How it works

| File | |
| --- | --- |
| `public/js/tracker.worker.js` | MediaPipe hand landmarks in a worker |
| `public/js/hands.js` | Stable hand identity, smoothing, pinches |
| `public/js/instrument.js` | Drawing, pluck detection, following the song |
| `public/js/notes.js` | Pitch mapping, the song, preset layouts |
| `public/js/look.js`, `gl.js` | Strings, sparks and trails as HDR light with bloom, over the graded video |
| `public/js/audio.js` | Piano samples, hall, limiter |
| `public/js/recorder.js`, `server.mjs` | Recording and saving |

A pluck is a fingertip's step between two camera frames crossing a string, so fast flicks are not missed. The video
frame is shown together with its own tracking result, so the light stays on the fingers. The server's content security
policy blocks every outside connection, including MediaPipe's usage metrics.

```sh
npm test               # logic: plucks, cooldowns, pitch, the whole song with scripted fingers
npm run test:browser   # the whole app in Chrome with a fake camera, including a recording
```

If Chrome quits in the middle of the browser test, point `CHROME` at a Chrome for Testing binary.

## Credits

- Idea: the *Air String* reel by [alapan X art](https://www.instagram.com/alapanxart/), itself inspired by @yurii17k. All code here is our own.
- [MediaPipe](https://github.com/google-ai-edge/mediapipe) hand landmarker, model included in `public/models` (Apache 2.0)
- Piano: [Salamander Grand Piano](https://archive.org/details/SalamanderGrandPianoV3) by Alexander Holm ([CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)), a few notes as MP3 from [Tone.js](https://github.com/Tonejs/audio)
- Font: [Instrument Serif](https://github.com/Instrument/instrument-serif) (SIL OFL 1.1, `public/fonts/OFL.txt`)

Code: MIT, see [LICENSE](LICENSE).
