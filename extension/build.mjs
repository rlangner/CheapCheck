import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import * as esbuild from 'esbuild';

const extDir = path.resolve(import.meta.dirname);
const distDir = path.join(extDir, 'dist');
const iconsDir = path.join(distDir, 'icons');

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(iconsDir, { recursive: true });

// Copy manifest and popup HTML/CSS
fs.copyFileSync(path.join(extDir, 'manifest.json'), path.join(distDir, 'manifest.json'));
fs.copyFileSync(path.join(extDir, 'src/popup.html'), path.join(distDir, 'popup.html'));
fs.copyFileSync(path.join(extDir, 'src/popup.css'), path.join(distDir, 'popup.css'));

// Generate crisp solid PNG icons (green badge with white check mark) without external image deps
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function createCheckIconPng(size) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  const cx = size / 2;
  const cy = size / 2;
  const r = size * 0.45;

  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0; // filter: None
    for (let x = 0; x < size; x++) {
      const idx = rowStart + 1 + x * 4;
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const dist = Math.hypot(dx, dy);

      if (dist > r) {
        raw[idx] = 0;
        raw[idx + 1] = 0;
        raw[idx + 2] = 0;
        raw[idx + 3] = 0;
        continue;
      }

      // Draw crisp checkmark inside circle
      const nx = x / size;
      const ny = y / size;
      // Segment 1: (0.28, 0.52) -> (0.44, 0.68)
      // Segment 2: (0.44, 0.68) -> (0.74, 0.34)
      const distSeg = (px, py, x1, y1, x2, y2) => {
        const l2 = (x2 - x1) ** 2 + (y2 - y1) ** 2;
        const t = Math.max(0, Math.min(1, ((px - x1) * (x2 - x1) + (py - y1) * (y2 - y1)) / l2));
        return Math.hypot(px - (x1 + t * (x2 - x1)), py - (y1 + t * (y2 - y1)));
      };
      const d1 = distSeg(nx, ny, 0.28, 0.52, 0.44, 0.68);
      const d2 = distSeg(nx, ny, 0.44, 0.68, 0.74, 0.34);
      const stroke = 0.085;

      if (Math.min(d1, d2) <= stroke) {
        // White check
        raw[idx] = 255;
        raw[idx + 1] = 255;
        raw[idx + 2] = 255;
        raw[idx + 3] = 255;
      } else {
        // Emerald green badge (#16a34a -> #22c55e subtle gradient)
        const shade = Math.max(0, Math.min(1, y / size));
        raw[idx] = Math.round(34 - shade * 12);
        raw[idx + 1] = Math.round(197 - shade * 34);
        raw[idx + 2] = Math.round(94 - shade * 20);
        raw[idx + 3] = 255;
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

for (const size of [16, 48, 128]) {
  fs.writeFileSync(path.join(iconsDir, `icon${size}.png`), createCheckIconPng(size));
}

const common = {
  bundle: true,
  sourcemap: false,
  target: ['chrome120'],
  minify: false,
};

await Promise.all([
  // Background service worker (ESM)
  esbuild.build({
    ...common,
    entryPoints: [path.join(extDir, 'src/background.ts')],
    outfile: path.join(distDir, 'background.js'),
    format: 'esm',
  }),
  // Search-page content script (classic IIFE)
  esbuild.build({
    ...common,
    entryPoints: [path.join(extDir, 'src/content-search.ts')],
    outfile: path.join(distDir, 'content-search.js'),
    format: 'iife',
  }),
  // Popup script (classic IIFE)
  esbuild.build({
    ...common,
    entryPoints: [path.join(extDir, 'src/popup.ts')],
    outfile: path.join(distDir, 'popup.js'),
    format: 'iife',
  }),
]);

console.log('[extension] Built unpacked Chrome MV3 extension to extension/dist');
