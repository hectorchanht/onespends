// Rebuilds the app icons from the master, icons/icon-512.png: `node scripts/build-icons.mjs`.
// The master is a white receipt on one flat green. The green reaches every edge and has no rounded corners:
// the launcher cuts the shape itself (often a circle), so a corner drawn here shows as another colour.
import { deflateSync, inflateSync } from "node:zlib";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const FIELD = [13, 58, 31]; // #0d3a1f: the brand green #14532d, darkened to pass the dark-field icon rule
export const ICONS = [
  { file: "apple-touch-icon.png", size: 180, scale: 1, safe: 0.46 },
  { file: "icon-192.png", size: 192, scale: 1, safe: 0.46 },
  { file: "icon-512.png", size: 512, scale: 1, safe: 0.46 },
  // W3C maskable safe zone: a circle of 40% radius
  { file: "icon-512-maskable.png", size: 512, scale: 0.85, safe: 0.4 },
];
export const iconPath = (file) => fileURLToPath(new URL(`../icons/${file}`, import.meta.url));

// 8-bit RGB, non-interlaced only: the format encode() writes. Anything else (alpha included) throws.
export function decode(buf) {
  const width = buf.readUInt32BE(16), height = buf.readUInt32BE(20);
  if (buf[24] !== 8 || buf[25] !== 2 || buf[28] !== 0) throw new Error("not an opaque 8-bit RGB PNG");
  const idat = [];
  for (let o = 8; o < buf.length; o += 12 + buf.readUInt32BE(o)) {
    if (buf.toString("latin1", o + 4, o + 8) === "IDAT") idat.push(buf.subarray(o + 8, o + 8 + buf.readUInt32BE(o)));
  }
  const raw = inflateSync(Buffer.concat(idat)), stride = width * 3, rgb = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    if (raw[y * (stride + 1)] !== 0) throw new Error("filtered PNG: write it with encode()");
    raw.copy(rgb, y * stride, y * (stride + 1) + 1, (y + 1) * (stride + 1));
  }
  return { width, height, rgb };
}

function crc32(buf) {
  let c = ~0;
  for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
  return ~c >>> 0;
}
export function encode({ width, height, rgb }) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]), out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 2;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) rgb.copy(raw, y * (width * 3 + 1) + 1, y * width * 3, (y + 1) * width * 3);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", head), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0)),
  ]);
}

// Which master pixels each output pixel covers, with weights that add up to 1 (box average).
function spans(from, to, scale) {
  const step = from / (to * scale), start = (from - to * step) / 2;
  return Array.from({ length: to }, (_, i) => {
    const a = start + i * step, b = a + step, out = [];
    for (let p = Math.floor(a); p < b; p++) out.push([p, (Math.min(b, p + 1) - Math.max(a, p)) / step]);
    return out;
  });
}
export function render(master, { size, scale }) {
  const { width: w, rgb } = master;
  const white = (x, y) => (x < 0 || y < 0 || x >= w || y >= w ? 0 : (rgb[(y * w + x) * 3] - FIELD[0]) / (255 - FIELD[0]));
  const span = spans(w, size, scale), out = Buffer.alloc(size * size * 3);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let t = 0;
    for (const [sy, wy] of span[y]) for (const [sx, wx] of span[x]) t += wy * wx * white(sx, sy);
    FIELD.forEach((c, k) => { out[(y * size + x) * 3 + k] = Math.round(c + (255 - c) * t); });
  }
  return { width: size, height: size, rgb: out };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const master = decode(readFileSync(iconPath("icon-512.png")));
  for (const icon of ICONS) writeFileSync(iconPath(icon.file), encode(render(master, icon)));
}
