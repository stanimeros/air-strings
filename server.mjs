// Tiny local server: static files, and the MediaPipe runtime from node_modules.

import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { pipeline } from 'node:stream/promises';

const here = import.meta.dirname;
const port = Number(process.env.PORT) || 5177;
const origin = `http://localhost:${port}`;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg',
  '.woff2': 'font/woff2',
};

const HEADERS = {
  'Cache-Control': 'no-cache',
  // Nothing may leave this machine. This also blocks MediaPipe's usage metrics.
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; worker-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:",
};

const serve = async (response, pathname) => {
  const path = normalize(pathname === '/' ? '/index.html' : pathname);
  const vendor = '/vendor/tasks-vision/';
  const file = path.startsWith(vendor)
    ? join(here, 'node_modules/@mediapipe/tasks-vision', path.slice(vendor.length))
    : join(here, 'public', path);
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) return response.writeHead(404).end('Not found');
  response.writeHead(200, { ...HEADERS, 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Content-Length': info.size });
  await pipeline(createReadStream(file), response);
};

createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, origin).pathname);
    await serve(response, pathname);
  } catch (error) {
    if (!response.headersSent) response.writeHead(500);
    response.end();
    if (error.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error(error.message);
  }
}).listen(port, '127.0.0.1', () => console.log(`air-strings is ready: ${origin}`));
