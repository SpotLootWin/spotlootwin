// Wraps the Radar page (one HTML fragment, shared with the Claude version) into the standalone app's index.html.
import fs from "node:fs";
const src = process.argv[2] || new URL("../src/radar.html", import.meta.url).pathname;
const out = new URL("../index.html", import.meta.url).pathname;
const faces = [["Barlow", "barlow", [400, 500, 600]], ["Chakra Petch", "chakra-petch", [500, 600, 700]], ["JetBrains Mono", "jetbrains-mono", [500, 700]]]
  .flatMap(([fam, file, ws]) => ws.map(w => `@font-face{font-family:"${fam}";font-style:normal;font-weight:${w};font-display:swap;src:url(fonts/${file}-latin-${w}-normal.woff2) format("woff2")}`)).join("\n");
// The app ships its own fonts (SIL Open Font License) so it works offline and asks nothing of Google.
const page = fs.readFileSync(src, "utf8").replace(/<meta name="claude:[^>]*>\n?/g, "")
  .replace(/<link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com[^>]*>/, `<style>\n${faces}\n</style>`);
if (page.includes("fonts.googleapis.com")) throw new Error("font link not replaced");
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#090b10">
<meta name="description" content="Every game the stores are giving away right now, one button to collect them, and a library of everything you picked up.">
<link rel="manifest" href="manifest.webmanifest">
<link rel="icon" type="image/png" href="icons/icon-192.png">
<link rel="apple-touch-icon" href="icons/icon-180.png">
<meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent"><meta name="apple-mobile-web-app-title" content="SpotLootWin">
<style>:root{color-scheme:dark;padding:env(safe-area-inset-top,0px) 0 env(safe-area-inset-bottom,0px)}body{margin:0;font:14px system-ui,sans-serif}img{max-width:100%}[hidden]{display:none!important}</style>
<script src="app.js"></script>
</head><body>
${page}
</body></html>
`;
fs.writeFileSync(out, html);
console.log("index.html", html.length, "bytes");
