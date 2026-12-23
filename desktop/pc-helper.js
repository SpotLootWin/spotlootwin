// The PC helper for Linux, Steam Deck and Mac: the same small local server the Windows app gets from serve.ps1, inside
// the app itself. It serves the page on this computer only, finds installed games (scan-pc.js), starts the ones that
// have no launcher, and lists the videos in one folder, "SpotLootWin Clips".
//
// The rules are serve.ps1's: only this computer can reach it, only the page it serves may ask it to do anything (a
// one-time token from session.json), only games from its own scan can be started, and it never reads or moves anything
// outside its own folder and the clips folder.
"use strict";
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const PORTS = [8765, 8766, 8767, 8768];              // the ports the page and the Connector know
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json", ".png": "image/png", ".woff2": "font/woff2", ".xml": "application/xml", ".ics": "text/calendar", ".css": "text/css", ".svg": "image/svg+xml", ".md": "text/plain; charset=utf-8" };
const CLIPS = new Set([".mp4", ".mkv", ".mov", ".webm", ".flv", ".m4v"]);
// Never served: where games start, the Windows scripts, anything hidden.
const PRIVATE = /(^|\/)(pc-launch\.json$|\.)|\.(ps1|bat)$/i;

/**
 * @param {object} o
 * @param {string} o.root       the folder holding the page
 * @param {string} o.videos     the user's Videos folder
 * @param {() => Promise<{library: object, launch: object}>} o.scan
 * @param {(target: string) => Promise<any>} o.start   starts a game the scan found
 * @param {(file: string) => any} o.open               opens a video or a folder
 * @param {(file: string) => any} o.reveal             shows a file in its folder
 * @param {number[]} [o.ports]
 */
function createPcHelper(o) {
  const token = crypto.randomBytes(16).toString("hex"), root = path.resolve(o.root), clipDir = path.join(o.videos, "SpotLootWin Clips");
  let server = null, port = 0, launch = {}, clips = {}, scanning = null;

  /* Find the installed games and write pc-library.json. A scan that fails keeps the last good list. */
  function rescan() {
    if (!scanning) scanning = (async () => {
      const r = await o.scan(), file = path.join(root, "pc-library.json");
      fs.writeFileSync(file + ".new", JSON.stringify(r.library)); fs.renameSync(file + ".new", file);
      launch = r.launch;
    })().finally(() => { scanning = null; });
    return scanning;
  }

  function findClips() {
    const found = [];
    const look = (dir, depth) => {
      let l = []; try { l = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
      for (const e of l) {
        const p = path.join(dir, e.name);
        if (e.isDirectory() && depth < 2) look(p, depth + 1);
        else if (e.isFile() && CLIPS.has(path.extname(e.name).toLowerCase())) { try { const s = fs.statSync(p); found.push({ p, n: e.name, d: path.relative(clipDir, dir), s: s.size, m: Math.round(s.mtimeMs) }); } catch (x) {} }
      }
    };
    const exists = fs.existsSync(clipDir);
    if (exists) look(clipDir, 0);
    const top = found.sort((a, b) => b.m - a.m).slice(0, 400).map((c, i) => ({ ...c, i: "c" + (i + 1) }));
    clips = Object.fromEntries(top.map(c => [c.i, c.p]));
    return { clips: top, dir: clipDir, exists };
  }

  /* Put one clip into the folder named after its game, inside the clips folder. Returns the answer's status. */
  function moveClip(id, game) {
    const name = String(game || "").replace(/[\\/:*?"<>|\x00-\x1f]/g, " ").replace(/\s+/g, " ").trim().replace(/^[.\s]+|[.\s]+$/g, "").slice(0, 80).trim(), from = clips[id];
    if (!name || !from || !fs.existsSync(from)) return 404;
    const to = path.join(clipDir, name, path.basename(from));
    if (fs.existsSync(to)) return 409;
    try { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.renameSync(from, to); clips[id] = to; return 204; } catch (e) { return 409; }
  }

  async function handle(req, res) {
    const send = (code, body, type) => { res.writeHead(code, { "cache-control": "no-store", "x-content-type-options": "nosniff", ...(type ? { "content-type": type } : {}) }); res.end(body); };
    const answer = (code, data) => data === undefined ? send(code) : send(code, JSON.stringify(data), TYPES[".json"]);
    const own = "http://localhost:" + port, origin = req.headers.origin;
    // Another site that points its own name at this computer is turned away by the Host line.
    if (!["localhost:" + port, "127.0.0.1:" + port].includes(req.headers.host)) return answer(403);
    const url = new URL(req.url, own), rel = decodeURIComponent(url.pathname).replace(/\\/g, "/").replace(/^\/+/, "").replace(/(^|\/)$/, "$1index.html"), q = url.searchParams;
    const foreign = !!origin && origin !== own;
    if (rel === "session.json") return foreign ? answer(403) : answer(200, { token, launch: true, rescan: true, clips: 2, update: false });
    if (["launch", "rescan", "clips", "clipsdir", "clip", "clipmove"].includes(rel)) {
      if (foreign || req.method !== "POST" || req.headers["x-fgr-token"] !== token) return answer(403);
      const id = String(q.get("id") || "");
      if (rel === "rescan") { await rescan(); return answer(204); }
      if (rel === "launch") { if (!Object.hasOwn(launch, id) || !fs.existsSync(launch[id])) return answer(404); await o.start(launch[id]); return answer(204); }
      if (rel === "clip") {
        if (id === "dir") { if (!fs.existsSync(clipDir)) return answer(404); await o.open(clipDir); return answer(204); }
        if (!Object.hasOwn(clips, id) || !fs.existsSync(clips[id])) return answer(404);
        await (q.get("do") === "open" ? o.open : o.reveal)(clips[id]); return answer(204);
      }
      if (rel === "clipmove") return answer(moveClip(id, q.get("game")));
      if (rel === "clipsdir") fs.mkdirSync(clipDir, { recursive: true });
      return answer(200, findClips());
    }
    if (req.method !== "GET" && req.method !== "HEAD") return answer(405);
    const file = path.resolve(root, rel);
    if (PRIVATE.test(rel) || !file.startsWith(root + path.sep)) return answer(404);
    let body; try { body = await fs.promises.readFile(file); } catch (e) { return answer(404); }
    res.writeHead(200, { "content-type": TYPES[path.extname(file).toLowerCase()] || "application/octet-stream", "cache-control": "no-cache", "content-length": body.length });
    res.end(req.method === "HEAD" ? undefined : body);
  }

  const listen = p => new Promise((resolve, reject) => {
    const s = http.createServer((req, res) => handle(req, res).catch(() => { if (!res.headersSent) res.writeHead(500); res.end(); }));
    s.once("error", reject);
    s.listen(p, "127.0.0.1", () => { s.removeListener("error", reject); resolve(s); });
  });

  /* Start serving; answers the page's address. The first scan is waited for, but never for long, so a slow disk does
     not hold the window back: "Scan again" and the next start bring what came late. */
  async function start(waitMs = 4000) {
    for (const p of o.ports || PORTS) { try { server = await listen(p); port = server.address().port; break; } catch (e) { if (e.code !== "EADDRINUSE") throw e; } }
    if (!server) throw new Error("Ports 8765 to 8768 are all in use. Close other SpotLootWin windows and try again.");
    let t; await Promise.race([rescan().catch(e => console.error("scan did not finish: " + (e && e.message || e))), new Promise(r => { t = setTimeout(r, waitMs); })]); clearTimeout(t);
    return "http://localhost:" + port + "/";
  }
  function stop() { if (server) { server.close(); server.closeAllConnections(); server = null; } }
  return { start, stop, rescan };
}

module.exports = { createPcHelper, PORTS };
