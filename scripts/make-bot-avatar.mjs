#!/usr/bin/env node
/**
 * Generate the VERANTH bot avatar PNG (Built with Muse).
 *
 * Discord only accepts PNG/JPG/GIF for bot avatars and app icons, but the
 * project logo ships as SVG (assets/logo-mark.svg). This zero-dependency
 * script renders the same mark — white on black, 1024x1024 — to
 * assets/bot-avatar.png so an admin can upload it in the Developer Portal.
 *
 * Usage: node scripts/make-bot-avatar.mjs [output-path]
 */
import { writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const SIZE = 1024;          // output pixels (Discord crops to a circle)
const SS = 2;               // supersampling for smooth edges
const N = SIZE * SS;
const BG = [10, 10, 10];    // #0a0a0a, matches assets/logo.svg
const FG = [244, 244, 244]; // #f4f4f4

// Logo geometry in the 64x64 viewBox of assets/logo-mark.svg.
const SEGMENTS = [
  { a: [10, 12], b: [32, 54], w: 5 },   // V left stroke
  { a: [32, 54], b: [54, 12], w: 5 }    // V right stroke
];
// Shoulder arc: quadratic bezier (22.5,43) Q(32,35) (41.5,43), width 3.6.
for (let i = 0; i < 40; i++) {
  const p = t => [
    (1 - t) ** 2 * 22.5 + 2 * (1 - t) * t * 32 + t * t * 41.5,
    (1 - t) ** 2 * 43 + 2 * (1 - t) * t * 35 + t * t * 43
  ];
  SEGMENTS.push({ a: p(i / 40), b: p((i + 1) / 40), w: 3.6 });
}
const DOTS = [[10, 12], [54, 12], [32, 54]]; // solid nodes, r=4.6
const RING = { c: [32, 26], r: 5.2, w: 3.6 }; // hollow node (the person)

function distToSegment(px, py, { a, b }) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1,
    ((px - a[0]) * dx + (py - a[1]) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (a[0] + t * dx), py - (a[1] + t * dy));
}

function inside(x, y) { // x,y in viewBox units
  for (const s of SEGMENTS) if (distToSegment(x, y, s) <= s.w / 2) return true;
  for (const [cx, cy] of DOTS) if (Math.hypot(x - cx, y - cy) <= 4.6) return true;
  const d = Math.hypot(x - RING.c[0], y - RING.c[1]);
  return Math.abs(d - RING.r) <= RING.w / 2;
}

// Render with supersampling, then box-downsample.
const raw = Buffer.alloc(SIZE * (1 + SIZE * 3));
for (let y = 0; y < SIZE; y++) {
  const row = y * (1 + SIZE * 3);
  raw[row] = 0; // PNG filter: none
  for (let x = 0; x < SIZE; x++) {
    let hits = 0;
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
      if (inside((x * SS + sx + 0.5) / N * 64, (y * SS + sy + 0.5) / N * 64)) hits++;
    }
    const f = hits / (SS * SS);
    const o = row + 1 + x * 3;
    for (let c = 0; c < 3; c++) raw[o + c] = Math.round(BG[c] + (FG[c] - BG[c]) * f);
  }
}

// Minimal PNG encoder (CRC32 + zlib from Node built-ins).
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0); ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0))
]);

const out = process.argv[2]
  ? resolve(process.argv[2])
  : join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'bot-avatar.png');
writeFileSync(out, png);
console.log(`Wrote ${out} (${SIZE}x${SIZE} PNG, ${png.length} bytes). ` +
  'Upload it as the bot avatar (Developer Portal -> Bot) and app icon ' +
  '(General Information). Built with Muse.');
