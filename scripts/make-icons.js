// Erzeugt die App-Icons (Home-Bildschirm, Manifest) ohne Abhängigkeiten: grüne Fläche, weißer Ball wie im Favicon.
// Aufruf: node scripts/make-icons.js – schreibt nach web/appicons/.
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

const GREEN = [0x1d, 0x6a, 0x4b], WHITE = [0xff, 0xff, 0xff];
const SS = 4; // Kantenglättung durch Überabtastung

// Farbe an einer Stelle (0–1); maskable: Motiv kleiner, damit es im sicheren Bereich bleibt
function colorAt(x, y, scale) {
  const d = Math.hypot(x - 0.5, y - 0.5) / scale;
  if (d <= 0.15) return WHITE;                 // Kern
  if (d >= 0.33 && d <= 0.39) return WHITE;    // Ring
  return GREEN;
}

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = buf => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
}
function png(size, scale) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const sum = [0, 0, 0];
      for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
        const c = colorAt((x + (sx + 0.5) / SS) / size, (y + (sy + 0.5) / SS) / size, scale);
        sum[0] += c[0]; sum[1] += c[1]; sum[2] += c[2];
      }
      const o = y * (size * 3 + 1) + 1 + x * 3;
      for (let i = 0; i < 3; i++) raw[o + i] = Math.round(sum[i] / (SS * SS));
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8 Bit, RGB
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const dir = new URL('../web/appicons/', import.meta.url);
mkdirSync(dir, { recursive: true });
for (const [name, size, scale] of [['apple-touch-icon.png', 180, 1], ['icon-192.png', 192, 1], ['icon-512.png', 512, 1], ['icon-maskable-512.png', 512, 0.8]]) {
  writeFileSync(new URL(name, dir), png(size, scale));
  console.log(`web/appicons/${name}`);
}
