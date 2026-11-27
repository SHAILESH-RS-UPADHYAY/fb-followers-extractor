import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(__dirname, "../public/icons");
fs.mkdirSync(outDir, { recursive: true });

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makeChunk("IHDR", ihdr),
    makeChunk("IDAT", idat),
    makeChunk("IEND", Buffer.alloc(0)),
  ]);
}

function inRoundedRect(nx, ny, x1, y1, x2, y2, r) {
  const cx = Math.max(x1 + r, Math.min(x2 - r, nx));
  const cy = Math.max(y1 + r, Math.min(y2 - r, ny));
  return Math.hypot(nx - cx, ny - cy) <= r;
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const radius = size * 0.22;
  const pad = Math.max(1, size * 0.04);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const cx = x + 0.5;
      const cy = y + 0.5;

      const rx = Math.max(pad + radius - cx, 0, cx - (size - pad - radius));
      const ry = Math.max(pad + radius - cy, 0, cy - (size - pad - radius));
      const d = Math.hypot(rx, ry) - radius;

      if (d > 0.75) {
        rgba[idx + 3] = 0;
        continue;
      }

      const edgeAlpha = d > -0.75 ? Math.max(0, Math.min(1, 0.75 - d)) : 1;

      // Warm charcoal obsidian tile (#18181B) with crisp inner hairline
      const isBorder = d > -Math.max(1.2, size * 0.03);
      let r = isBorder ? 48 : 24;
      let g = isBorder ? 47 : 24;
      let b = isBorder ? 44 : 27;

      // Editorial ledger stack glyph: 3 staggered bone (#F7F6F3) rows + warm terracotta (#C2410C) index marker
      const nx = cx / size;
      const ny = cy / size;

      const row1 = inRoundedRect(nx, ny, 0.23, 0.27, 0.77, 0.37, 0.045);
      const row2 = inRoundedRect(nx, ny, 0.23, 0.45, 0.67, 0.55, 0.045);
      const row3 = inRoundedRect(nx, ny, 0.23, 0.63, 0.55, 0.73, 0.045);
      const dot = Math.hypot(nx - 0.71, ny - 0.68) <= 0.068;

      if (row1 || row2 || row3) {
        r = 247;
        g = 246;
        b = 243;
      } else if (dot) {
        r = 194;
        g = 65;
        b = 12;
      }

      rgba[idx] = r;
      rgba[idx + 1] = g;
      rgba[idx + 2] = b;
      rgba[idx + 3] = Math.round(edgeAlpha * 255);
    }
  }

  return encodePng(size, size, rgba);
}

for (const size of [16, 48, 128]) {
  const target = path.join(outDir, `icon-${size}.png`);
  fs.writeFileSync(target, renderIcon(size));
}
console.log("Generated editorial PNG icons in", outDir);
