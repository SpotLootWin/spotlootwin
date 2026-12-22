// Draws the installer pictures from installer-art.html:
//  - art/installer/<card>@<scale>.png, one per card and Windows display scale, so the installer never has
//    Windows stretch (and blur) them, and art/installer/layout.json: card size and where each button and
//    progress bar sits. make-installer-art.mjs turns these into the BMP files and slw-art.nsh at build time.
//  - build/icon.ico (every size Windows asks for) from icons/icon.svg.
// Only needed when the art changes; the results are committed. Needs Playwright and ImageMagick.
// Run: node desktop/art/render-art.mjs [scratch folder, default: your temp folder]
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const { chromium } = createRequire(import.meta.url)("playwright");   // require() also finds a global install via NODE_PATH
const here = path.dirname(new URL(import.meta.url).pathname);
const build = path.resolve(here, "../build");
const out = path.join(here, "installer");
const tmp = fs.mkdtempSync(path.join(process.argv[2] || os.tmpdir(), "slw-art-"));
const SCALES = [100, 125, 150, 200];   // 175% screens get the 150% set (a little smaller, still sharp)

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
let cards = null;
for (const scale of SCALES) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 1400 }, deviceScaleFactor: scale / 100 });
  await page.goto("file://" + path.join(here, "installer-art.html"));
  await page.evaluate(() => document.fonts.ready);
  if (!cards) {
    // Card size and every button / bar rectangle as [x, y, w, h] in 100% pixels, relative to its card.
    cards = await page.$$eval("[data-page]", (els) => els.map((c) => {
      const r = c.getBoundingClientRect();
      const rect = (e) => { const b = e.getBoundingClientRect(); return [b.left - r.left, b.top - r.top, b.width, b.height]; };
      const bar = c.querySelector("[data-bar]");
      return { name: c.dataset.page, size: [r.width, r.height], ...(bar ? { bar: rect(bar) } : {}),
        buttons: Object.fromEntries([...c.querySelectorAll("[data-btn]")].map((e) => [e.dataset.btn, rect(e)])) };
    }));
    // The bar is drawn by Windows, so it may round; buttons are cut out of the card and must line up exactly.
    for (const c of cards) for (const n of [...c.size, ...Object.values(c.buttons).flat()])
      if (n % 4) throw new Error(`${c.name}: ${n} is not a multiple of 4, so it would not line up at every scale`);
  }
  for (const c of cards) {
    const png = path.join(out, `${c.name}@${scale}.png`);
    await page.locator(`[data-page="${c.name}"]`).screenshot({ path: png });
    execFileSync("convert", [png, "-alpha", "off", "-define", "png:compression-level=9", png]);
  }
  await page.close();
}
fs.writeFileSync(path.join(out, "layout.json"), JSON.stringify({ scales: SCALES, cards }, null, 1) + "\n");

// Program icon
const page = await browser.newPage({ deviceScaleFactor: 1 });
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
execFileSync("convert", [...pngs, path.join(build, "icon.ico")]);
await browser.close();
console.log("installer art written to " + out + " (scratch files in " + tmp + ")");
