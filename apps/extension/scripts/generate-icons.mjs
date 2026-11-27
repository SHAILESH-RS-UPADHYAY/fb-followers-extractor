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
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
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

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const radius = size * 0.24;
  const pad = Math.max(1, size * 0.04);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const cx = x + 0.5;
      const cy = y + 0.5;

      // Signed distance to rounded rect
      const rx = Math.max(pad + radius - cx, 0, cx - (size - pad - radius));
      const ry = Math.max(pad + radius - cy, 0, cy - (size - pad - radius));
      const d = Math.hypot(rx, ry) - radius;

      if (d > 0.75) {
        rgba[idx + 3] = 0;
        continue;
      }

      const edgeAlpha = d > -0.75 ? Math.max(0, Math.min(1, 0.75 - d)) : 1;

      // Cobalt background gradient (#1D4ED8 -> #2563EB)
      const grad = (cx + cy) / (size * 2);
      let r = Math.round(29 + grad * 8);
      let g = Math.round(78 + grad * 21);
      let b = Math.round(216 + grad * 19);

      // Three-node follower graph glyph in crisp white
      const nx = cx / size;
      const ny = cy / size;
      const stroke = 0.068;

      const onLine1 = distToSegment(nx, ny, 0.34, 0.36, 0.68, 0.31) < stroke * 0.55;
      const onLine2 = distToSegment(nx, ny, 0.34, 0.36, 0.64, 0.68) < stroke * 0.55;
      const onMainNode = Math.hypot(nx - 0.34, ny - 0.36) < 0.135;
      const onTopNode = Math.hypot(nx - 0.68, ny - 0.31) < 0.105;
      const onBottomNode = Math.hypot(nx - 0.64, ny - 0.68) < 0.115;

      if (onLine1 || onLine2 || onMainNode || onTopNode || onBottomNode) {
        r = 255;
        g = 255;
        b = 255;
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
console.log("Generated PNG icons in", outDir);
