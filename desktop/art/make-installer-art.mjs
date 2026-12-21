// Build step (no extra packages): turns the committed installer pictures in art/installer (PNG, made by
// render-art.mjs) into what the Windows installer loads: build/installer/*.bmp (24-bit, one per card and
// button, per display scale) and build/installer/slw-art.nsh (button places and the File lines that unpack
// the set matching the screen). installer.nsh includes slw-art.nsh. Run from anywhere: node make-installer-art.mjs
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const src = path.join(here, "installer");
const out = path.resolve(here, "../build/installer");
const { scales, cards } = JSON.parse(fs.readFileSync(path.join(src, "layout.json"), "utf8"));
const UNINSTALLER = (name) => name.startsWith("un");

// Minimal PNG reader for what Chromium writes: 8-bit RGB or RGBA, not interlaced.
function readPng(file) {
  const buf = fs.readFileSync(file);
  let pos = 8, width = 0, height = 0, type = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos), kind = buf.toString("ascii", pos + 4, pos + 8), data = buf.subarray(pos + 8, pos + 8 + len);
    if (kind === "IHDR") {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4); type = data[9];
      if (data[8] !== 8 || (type !== 2 && type !== 6) || data[12] !== 0) throw new Error(file + ": only 8-bit RGB(A), non-interlaced PNG is supported");
    } else if (kind === "IDAT") idat.push(data);
    pos += 12 + len;
  }
  const bpp = type === 6 ? 4 : 3, stride = width * bpp, raw = zlib.inflateSync(Buffer.concat(idat));
  const px = Buffer.alloc(width * height * 3);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)], line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? line[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      let p = 0;
      if (f === 1) p = a; else if (f === 2) p = b; else if (f === 3) p = (a + b) >> 1;
      else if (f === 4) { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      line[i] = (line[i] + p) & 255;
    }
    for (let x = 0; x < width; x++) line.copy(px, (y * width + x) * 3, x * bpp, x * bpp + 3);
    prev = line;
  }
  return { width, height, px };
}

// 24-bit bottom-up BMP of the [x, y, w, h] part of an image.
function writeBmp(file, img, [x0, y0, w, h]) {
  const row = Math.ceil(w * 3 / 4) * 4, size = 54 + row * h, b = Buffer.alloc(size);
  b.write("BM"); b.writeUInt32LE(size, 2); b.writeUInt32LE(54, 10);
  b.writeUInt32LE(40, 14); b.writeInt32LE(w, 18); b.writeInt32LE(h, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28);
  b.writeUInt32LE(row * h, 34); b.writeInt32LE(3780, 38); b.writeInt32LE(3780, 42);
  for (let y = 0; y < h; y++) {
    const o = 54 + (h - 1 - y) * row;
    for (let x = 0; x < w; x++) {
      const s = ((y0 + y) * img.width + x0 + x) * 3;
      b[o + x * 3] = img.px[s + 2]; b[o + x * 3 + 1] = img.px[s + 1]; b[o + x * 3 + 2] = img.px[s];
    }
  }
  fs.writeFileSync(file, b);
}

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const scale of scales) for (const c of cards) {
  const img = readPng(path.join(src, `${c.name}@${scale}.png`));
  const k = scale / 100;
  if (img.width !== Math.round(c.size[0] * k) || img.height !== Math.round(c.size[1] * k)) throw new Error(`${c.name}@${scale}: unexpected size`);
  writeBmp(path.join(out, `${c.name}@${scale}.bmp`), img, [0, 0, img.width, img.height]);
  for (const [name, rect] of Object.entries(c.buttons)) writeBmp(path.join(out, `${c.name}-${name}@${scale}.bmp`), img, rect.map((n) => n * k));
}

// slw-art.nsh: rectangles as "x y w h" in 100% pixels, and the unpack macro.
let nsh = "; Made by desktop/art/make-installer-art.mjs from art/installer. Do not edit.\n";
nsh += `!define SLW_W ${cards[0].size[0]}\n!define SLW_H ${cards[0].size[1]}\n`;
for (const c of cards) {
  for (const [name, rect] of Object.entries(c.buttons)) nsh += `!define SLW_${c.name}_${name} "${rect.join(" ")}"\n`;
  if (c.bar) nsh += `!define SLW_${c.name}_bar "${c.bar.join(" ")}"\n`;
}
nsh += `!define SLW_SCALES "${scales.join(" ")}"\n`;
const files = (un, scale) => cards.filter((c) => UNINSTALLER(c.name) === un)
  .flatMap((c) => [c.name, ...Object.keys(c.buttons).map((b) => `${c.name}-${b}`)])
  .map((f) => `    File "/oname=$PLUGINSDIR\\${f}.bmp" "\${BUILD_RESOURCES_DIR}\\installer\\${f}@${scale}.bmp"\n`).join("");
nsh += "\n; Unpacks the pictures drawn for display scale $slwScale into $PLUGINSDIR.\n!macro slwUnpackArt\n";
for (const un of [false, true]) {
  nsh += un ? "!else\n" : "!ifndef BUILD_UNINSTALLER\n";
  scales.forEach((s, i) => { nsh += `  ${i ? "${ElseIf}" : "${If}"} $slwScale == ${s}\n${files(un, s)}`; });
  nsh += "  ${EndIf}\n";
}
nsh += "!endif\n!macroend\n";
fs.writeFileSync(path.join(out, "slw-art.nsh"), nsh);
console.log("installer art ready in " + out);
