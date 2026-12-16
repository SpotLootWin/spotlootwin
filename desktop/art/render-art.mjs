// Draws the installer pictures from installer-art.html and writes them into desktop/build: 24-bit BMP files
// (the format the Windows installer needs) and icon.ico (every size Windows asks for) from icons/icon.svg.
// Only needed when the art changes; the results are committed. Needs Playwright and ImageMagick.
// Run: node desktop/art/render-art.mjs [scratch folder, default: your temp folder]
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const { chromium } = createRequire(import.meta.url)("playwright");   // require() also finds a global install via NODE_PATH
const here = path.dirname(new URL(import.meta.url).pathname);
const out = path.resolve(here, "../build");
const tmp = fs.mkdtempSync(path.join(process.argv[2] || os.tmpdir(), "slw-art-"));
const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
await page.goto("file://" + path.join(here, "installer-art.html"));
await page.evaluate(() => document.fonts.ready);
for (const el of await page.$$("[data-out]")) {
  const name = await el.getAttribute("data-out"), png = path.join(tmp, name + ".png");
  await el.screenshot({ path: png });
  // Drawn at 2x, then shrunk with a good filter to the size Windows expects (164x314 and 150x57). Windows' own
  // scaling is rough (fine detail and smooth gradients turn into rings), so the installer shows these unscaled.
  execFileSync("convert", [png, "-filter", "Lanczos", "-resize", "50%", "-alpha", "off", "-type", "TrueColor", "BMP3:" + path.join(out, name + ".bmp")]);
}
const svg = fs.readFileSync(path.resolve(here, "../../icons/icon.svg"), "utf8").replace("<svg ", '<svg id="i" ');
await page.setContent(`<body style="margin:0;background:transparent">${svg}</body>`);
const pngs = [];
for (const s of [16, 20, 24, 32, 40, 48, 64, 128, 256]) {
  await page.setViewportSize({ width: s, height: s });
  await page.$eval("#i", (e, s) => { e.setAttribute("width", s); e.setAttribute("height", s); e.style.display = "block"; }, s);
  const p = path.join(tmp, `icon-${s}.png`);
  await page.locator("#i").screenshot({ path: p, omitBackground: true });
  pngs.push(p);
}
execFileSync("convert", [...pngs, path.join(out, "icon.ico")]);
await browser.close();
console.log("installer art written to " + out + " (scratch files in " + tmp + ")");
