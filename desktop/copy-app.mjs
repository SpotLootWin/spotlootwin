// Copies the app's own files (the same page the web version uses, plus the PC helper) into desktop/app-files,
// which the installer carries. Run from the desktop folder: node copy-app.mjs
import fs from "node:fs";
import path from "node:path";
const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const root = path.resolve(here, "..");
const out = path.join(here, "app-files");
const KEEP = ["index.html", "handoff.html", "tv", "free-now.json", "app.js", "sw.js", "manifest.webmanifest", "feed.json", "feed.xml", "free-games.ics", "collection.json",
  "releases.json", "links.json", "autopilot-rules.json", "project.json", "serve.ps1", "scan-pc.ps1", "LICENSE", "NOTICE.md", "PRIVACY.md", "fonts", "icons", "vendor", "data", "extension", "scripts/epic.mjs", "scripts/free-now.mjs", "scripts/mcp.mjs"];
fs.rmSync(out, { recursive: true, force: true });
for (const f of KEEP) {
  const from = path.join(root, f);
  if (!fs.existsSync(from)) { console.error("missing: " + f); process.exit(1); }
  fs.cpSync(from, path.join(out, f), { recursive: true });
}
// The app runs the Connector's own store checks itself (store-host.js), so it carries the extension folder.
// Its background.js is an ES module; this marker lets Electron's main process import it as one.
fs.writeFileSync(path.join(out, "extension", "package.json"), JSON.stringify({ type: "module" }) + "\n");
console.log("app files ready: " + KEEP.length + " entries in " + out);
