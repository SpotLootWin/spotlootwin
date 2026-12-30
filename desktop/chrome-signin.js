// Signing in to the stores through the user's own Chrome, for the app's store checks.
// Off unless the user turns on "Sign in to stores through Chrome" in the tray (since 30 Dec 2026): the app needs no
// browser add-on, and signs in in its own windows.
//
// The app's own sign-in windows cannot use Chrome's saved passwords, passkeys or "Sign in with Google". So Start opens
// the stores' sign-ins in the user's Chrome instead, where Chrome fills everything in (or the store already knows the
// user), and the SpotLootWin Connector in that Chrome hands each finished sign-in to the app:
//  1. the app listens on 127.0.0.1 (this PC only, a free port) and writes handoff.json next to its page: the port, a
//     fresh random token, the stores asked for and until when (20 minutes);
//  2. it opens handoff.html (its own page, served on this PC) in Chrome; the page asks the Connector for "handoff";
//  3. the Connector reads handoff.json itself, signs in there as usual, and POSTs each signed-in store's own cookies;
//  4. the app checks the token and that every cookie belongs to that store's sites, puts them in its own browser
//     session, and checks the store again.
// While it is on, Chrome is the one sign-in path: the app never opens its own sign-in windows by itself next to it. A store that did
// not come over yet is reported (tell), and pressing Sign in again opens Chrome again. Only when Chrome has no
// Connector (nothing heard in 45 seconds) are the stores remembered (missed), so the next Start opens them in the
// app's own window instead. When Chrome saw a store signed in but the app's own check can't tell (a human check in
// front of the page), Chrome's word is taken (vouch), and the app's store pages use Chrome's browser name (userAgent).
// Nothing here is a password: Chrome keeps the passwords; only the stores' sign-in cookies move, on this PC only.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const VALID_FOR = 20 * 60000;
const NO_WORD = 45000;
const SAME_SITE = new Set(["unspecified", "no_restriction", "lax", "strict"]);

/* Where Chrome is, to open the page in it. */
function chromePath(env = process.env, exists = fs.existsSync, platform = process.platform) {
  if (platform === "darwin") return ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", path.join(env.HOME || "/", "Applications/Google Chrome.app/Contents/MacOS/Google Chrome")].find(p => exists(p)) || "";
  if (platform !== "win32") return ["/opt/google/chrome/chrome", "/usr/bin/google-chrome-stable", "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find(p => exists(p)) || "";
  for (const r of [env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA].filter(Boolean)) {
    const p = path.join(r, "Google", "Chrome", "Application", "chrome.exe"); if (exists(p)) return p;
  }
  return "";
}

/* A cookie the Connector sent, as Electron's cookies.set wants it, or null when it does not belong to the store. */
function toElectron(c, sites) {
  if (!c || typeof c.name !== "string" || typeof c.value !== "string" || typeof c.domain !== "string") return null;
  if (c.name.length > 256 || c.value.length > 8192 || /[\s;,]/.test(c.name)) return null;
  const host = c.domain.replace(/^\./, "").toLowerCase();
  if (!/^[a-z0-9.-]+$/.test(host) || !sites.some(s => host === s || host.endsWith("." + s))) return null;
  const p = typeof c.path === "string" && c.path.startsWith("/") ? c.path : "/";
  const out = { url: (c.secure ? "https://" : "http://") + host + p, name: c.name, value: c.value, path: p, secure: !!c.secure, httpOnly: !!c.httpOnly,
    sameSite: SAME_SITE.has(c.sameSite) ? c.sameSite : "unspecified" };
  if (!c.hostOnly) out.domain = c.domain;
  if (!c.session && typeof c.expirationDate === "number" && c.expirationDate > 0) out.expirationDate = c.expirationDate;
  return out;
}

/**
 * @param {object} o
 * @param {object} o.http            node:http
 * @param {object} o.session         the stores' Electron session (cookies.set)
 * @param {string} o.jobFile         handoff.json in the folder the page is served from
 * @param {string} [o.folder]        the Connector's folder, shown on the page when Chrome does not have it yet
 * @param {() => string} o.appUrl    the page's address
 * @param {() => string} o.chrome    Chrome's path, or ""
 * @param {(file, args) => void} o.launch
 * @param {(key) => string[]} o.sites   the sites of a store's sign-in (from the Connector's own list)
 * @param {(key) => Promise<boolean>} o.check   checks one store again in the app; true when signed in
 * @param {(event: object) => void} [o.tell]     progress, for the page
 */
function createChromeSignIn(o) {
  let server = null, port = 0, job = null, timer = null;
  const missed = new Set();                               // stores asked for while Chrome had no Connector: the next Start uses the app's window
  const now = () => Date.now();

  function end(left) {
    clearTimeout(timer); timer = null;
    const was = job; job = null;
    try { fs.unlinkSync(o.jobFile); } catch (e) {}
    if (was && left && left.length) tell({ kind: "chrome", step: "left", keys: left });   // Chrome stays the way in: pressing Sign in again opens Chrome again
  }

  async function listen() {
    if (server) return port;
    server = o.http.createServer((req, res) => handle(req, res).catch(() => answer(res, 500, {})));
    await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
    port = server.address().port;
    if (server.unref) server.unref();
    return port;
  }
  const answer = (res, code, body) => { res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(body)); };
  const read = req => new Promise((resolve, reject) => {
    let size = 0; const parts = [];
    req.on("data", d => { size += d.length; if (size > 1 << 20) { reject(new Error("too big")); req.destroy(); } else parts.push(d); });
    req.on("end", () => { try { resolve(JSON.parse(Buffer.concat(parts).toString("utf8") || "{}")); } catch (e) { reject(e); } });
    req.on("error", reject);
  });
  const same = (a, b) => { const x = Buffer.from(String(a || "")), y = Buffer.from(String(b || "")); return x.length === y.length && crypto.timingSafeEqual(x, y); };

  async function handle(req, res) {
    // Only the Connector: a POST from a Chrome extension, with this run's token, while the run lasts.
    if (req.method !== "POST" || !/^chrome-extension:\/\//.test(String(req.headers.origin || "")) || !job || job.until < now() || !same(req.headers["x-slw-token"], job.token)) return answer(res, 403, {});
    const what = String(req.url || "").replace(/^\//, "").replace(/\?.*$/, "");
    const body = await read(req);
    if (what === "hello") { job.heard = true; missed.clear(); /* Chrome has the Connector now: no store goes to the app's window any more */ clearTimeout(timer); timer = setTimeout(() => end(job ? job.keys.filter(k => !job.done.has(k)) : []), job.until - now()); tell({ kind: "chrome", step: "connected" }); return answer(res, 200, { ok: true }); }
    if (what === "cookies") {
      const key = String(body.key || "");
      if (!job.keys.includes(key) || !Array.isArray(body.cookies)) return answer(res, 400, {});
      const sites = o.sites(key); let set = 0;
      for (const c of body.cookies.slice(0, 400)) { const e = toElectron(c, sites); if (!e) continue; try { await o.session.cookies.set(e); set++; } catch (x) {} }
      job.done.add(key);
      // Chrome's own browser name, so a store's human check (Cloudflare) accepts the handed-over pass in the app too
      const ua = String(body.ua || "");
      if (set > 0 && o.userAgent && /^Mozilla\/5\.0 \([^()]{1,120}\) AppleWebKit\/[\d.]+ \(KHTML, like Gecko\) Chrome\/[\d.]+ (Mobile )?Safari\/[\d.]+$/.test(ua) && ua.length < 300) { try { o.userAgent(ua); } catch (x) {} }
      const state = set > 0 ? await o.check(key).catch(() => "unknown") : "none";
      // Chrome saw this store signed in and the app could not tell either way (its human check kept the page shut): take Chrome's word.
      let ok = state === "in" || state === true;
      if (!ok && body.state === "in" && (state === "unknown" || state === false) && o.vouch) ok = await o.vouch(key).then(() => true, () => false);
      if (ok) missed.delete(key);
      tell({ kind: "chrome", step: ok ? "in" : "not-in", key });
      if (job && job.keys.every(k => job.done.has(k))) end([]);
      return answer(res, 200, { ok, set });
    }
    if (what === "done") { const left = job.keys.filter(k => !job.done.has(k)); end(left); return answer(res, 200, { ok: true }); }
    return answer(res, 404, {});
  }
  const tell = e => { try { if (o.tell) o.tell(e); } catch (x) {} };

  /* Start: true when the sign-ins went to Chrome, false when the app's own windows should be used instead. */
  async function start(keys) {
    keys = [...new Set(keys || [])].filter(k => o.sites(k).length);
    const chrome = o.chrome();
    if (!keys.length || !chrome) return false;
    if (job && job.until > now()) {                       // a run already going: add the stores, open the page again
      for (const k of keys) if (!job.keys.includes(k)) job.keys.push(k);
    } else {
      await listen();
      job = { token: crypto.randomBytes(24).toString("base64url"), keys, until: now() + VALID_FOR, done: new Set(), heard: false };
    }
    fs.writeFileSync(o.jobFile, JSON.stringify({ port, token: job.token, keys: job.keys, until: job.until, folder: o.folder || "" }));
    clearTimeout(timer);
    // No word from the Connector: Chrome has none (or an old one). The app's own windows take over.
    if (!job.heard) timer = setTimeout(() => { if (job && !job.heard) { const keys = job.keys; for (const k of keys) missed.add(k); tell({ kind: "chrome", step: "no-connector", keys }); end([]); } }, NO_WORD);
    else timer = setTimeout(() => end(job ? job.keys.filter(k => !job.done.has(k)) : []), job.until - now());
    try { o.launch(chrome, [o.appUrl() + "handoff.html"]); } catch (e) { end([]); return false; }
    return true;
  }

  function stop() { clearTimeout(timer); try { fs.unlinkSync(o.jobFile); } catch (e) {} job = null; if (server) { try { server.close(); } catch (e) {} server = null; } }

  return { start, stop, missed: () => [...missed], _job: () => job, _port: () => port };
}

module.exports = { createChromeSignIn, chromePath, toElectron };
