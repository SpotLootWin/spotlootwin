// Signing in through the user's Chrome (desktop/chrome-signin.js), with a stand-in Chrome and session: the page opens in
// Chrome, only the Connector (with this run's token) can hand sign-ins over, only the store's own cookies are taken,
// nothing opens the app's own sign-in windows by itself; a store that did not come over (or every store, without the
// Connector) is reported and remembered, so the next Start sends only that store to the app's own window.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const require = createRequire(import.meta.url);
const { createChromeSignIn, chromePath, toElectron } = require("../desktop/chrome-signin.js");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "slw-cs-"));
const SITES = { "GOG": ["gog.com"], "Steam": ["steampowered.com", "steamcommunity.com"], "EA": ["ea.com"] };

/* cookies */
assert.deepEqual(toElectron({ name: "gog-al", value: "v", domain: ".gog.com", path: "/", secure: true, httpOnly: true, sameSite: "lax", expirationDate: 2e9 }, ["gog.com"]),
  { url: "https://gog.com/", name: "gog-al", value: "v", path: "/", secure: true, httpOnly: true, sameSite: "lax", domain: ".gog.com", expirationDate: 2e9 });
assert.equal(toElectron({ name: "x", value: "v", domain: "www.gog.com", hostOnly: true, secure: true, session: true, expirationDate: 5 }, ["gog.com"]).domain, undefined, "a host-only cookie stays host-only");
assert.equal(toElectron({ name: "x", value: "v", domain: "evilgog.com" }, ["gog.com"]), null, "a look-alike site is refused");
assert.equal(toElectron({ name: "x", value: "v", domain: ".google.com" }, ["gog.com"]), null, "another site is refused");
assert.equal(toElectron({ name: "a b", value: "v", domain: "gog.com" }, ["gog.com"]), null);
assert.equal(chromePath({ LOCALAPPDATA: "L" }, p => p.startsWith("L"), "win32"), path.join("L", "Google", "Chrome", "Application", "chrome.exe"));

/* a run */
function setup(opts = {}) {
  const set = [], launched = [], fellBack = [], told = [], vouched = [], uas = [];
  const signedIn = new Set(opts.signedIn || []), unsure = new Set(opts.unsure || []);
  const cs = createChromeSignIn({ http, session: { cookies: { set: async c => { set.push(c); } } }, jobFile: path.join(tmp, "handoff.json"), folder: "C:\\SLW\\extension",
    appUrl: () => "http://localhost:8765/", chrome: () => opts.noChrome ? "" : "C:\\chrome.exe", launch: (f, a) => launched.push([f, ...a]),
    sites: k => SITES[k] || [], check: async k => signedIn.has(k) ? "in" : unsure.has(k) ? "unknown" : "out", tell: e => told.push(e),
    vouch: async k => { vouched.push(k); }, userAgent: ua => uas.push(ua) });
  return { cs, set, launched, fellBack, told, signedIn, vouched, uas };
}
const post = (port, what, body, headers = {}) => new Promise((resolve, reject) => {
  const data = JSON.stringify(body);
  const req = http.request({ host: "127.0.0.1", port, path: "/" + what, method: "POST", headers: { "content-type": "application/json", "content-length": Buffer.byteLength(data), ...headers } },
    res => { let t = ""; res.on("data", d => t += d); res.on("end", () => resolve({ code: res.statusCode, body: t ? JSON.parse(t) : null })); });
  req.on("error", reject); req.end(data);
});
{
  const r = setup({ signedIn: ["GOG"] });
  assert.equal(await r.cs.start(["GOG", "Steam", "Nope"]), true);
  assert.deepEqual(r.launched, [["C:\\chrome.exe", "http://localhost:8765/handoff.html"]], "the page opens in Chrome, with no secret in its address");
  const job = JSON.parse(fs.readFileSync(path.join(tmp, "handoff.json"), "utf8"));
  assert.deepEqual(job.keys, ["GOG", "Steam"]); assert.equal(job.folder, "C:\\SLW\\extension"); assert.ok(job.token.length >= 32 && job.until > Date.now());
  const ext = { origin: "chrome-extension://abcdefghijklmnop", "x-slw-token": job.token };
  assert.equal((await post(job.port, "hello", {}, { ...ext, origin: "http://localhost:8765" })).code, 403, "a web page cannot hand over sign-ins");
  assert.equal((await post(job.port, "hello", {}, { ...ext, "x-slw-token": "x".repeat(32) })).code, 403, "nor anything without this run's token");
  assert.equal((await post(job.port, "hello", { version: "0.9.11" }, ext)).code, 200);
  const gog = await post(job.port, "cookies", { key: "GOG", cookies: [
    { name: "gog-al", value: "v", domain: ".gog.com", path: "/", secure: true, httpOnly: true, sameSite: "lax", expirationDate: 2e9 },
    { name: "SID", value: "google", domain: ".google.com", path: "/", secure: true }] }, ext);
  assert.deepEqual(gog.body, { ok: true, set: 1 }); assert.deepEqual(r.set.map(c => c.name), ["gog-al"], "only GOG's own cookie is taken");
  assert.equal((await post(job.port, "cookies", { key: "EA", cookies: [] }, ext)).code, 400, "a store the app did not ask for is refused");
  const steam = await post(job.port, "cookies", { key: "Steam", cookies: [{ name: "steamLoginSecure", value: "v", domain: "store.steampowered.com", hostOnly: true, path: "/", secure: true }] }, ext);
  assert.equal(steam.body.ok, false); assert.deepEqual(r.fellBack, [], "Steam still not signed in: no app window opens by itself");
  assert.ok(r.told.some(e => e.step === "not-in" && e.key === "Steam"), "the page is told"); assert.deepEqual(r.cs.missed(), [], "and the next Sign in goes to Chrome again, not to an app window");
  assert.equal(fs.existsSync(path.join(tmp, "handoff.json")), false, "all stores answered: the run ends and its file is gone");
  assert.equal((await post(job.port, "hello", {}, ext)).code, 403, "an ended run takes nothing more");
  r.cs.stop();
}
{
  // IndieGala behind Cloudflare: Chrome saw it signed in, the app's own check can't tell. Chrome's word is taken,
  // and the app's store pages get Chrome's browser name. A store the app sees signed out is not overruled.
  const r = setup({ unsure: ["GOG"] });
  await r.cs.start(["GOG", "Steam"]);
  const job = JSON.parse(fs.readFileSync(path.join(tmp, "handoff.json"), "utf8")), ext = { origin: "chrome-extension://abcdefghijklmnop", "x-slw-token": job.token };
  const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";
  const gog = await post(job.port, "cookies", { key: "GOG", state: "in", ua: UA, cookies: [{ name: "cf_clearance", value: "v", domain: ".gog.com", path: "/", secure: true }] }, ext);
  assert.equal(gog.body.ok, true); assert.deepEqual(r.vouched, ["GOG"]); assert.deepEqual(r.uas, [UA]);
  const steam = await post(job.port, "cookies", { key: "Steam", state: "in", ua: "Evil<script>", cookies: [{ name: "steamLoginSecure", value: "v", domain: "store.steampowered.com", path: "/", secure: true }] }, ext);
  assert.equal(steam.body.ok, false, "the app saw Steam signed out: Chrome's word does not overrule it"); assert.deepEqual(r.vouched, ["GOG"]);
  assert.deepEqual(r.uas, [UA], "an odd browser name is ignored");
  r.cs.stop();
}
{ const r = setup({ noChrome: true }); assert.equal(await r.cs.start(["GOG"]), false, "no Chrome: the app's own windows"); r.cs.stop(); }
{
  // no Connector in Chrome: nothing is heard, so after a while the app's own windows open
  const r = setup(); const real = global.setTimeout;
  global.setTimeout = (f, ms) => real(f, ms === 45000 ? 20 : ms);
  try { await r.cs.start(["GOG", "EA"]); await new Promise(res => real(res, 80)); } finally { global.setTimeout = real; }
  assert.deepEqual(r.fellBack, [], "no app windows by themselves"); assert.ok(r.told.some(e => e.step === "no-connector"));
  assert.deepEqual(r.cs.missed().sort(), ["EA", "GOG"]);
  // the Connector added later: the next run hears it, and no store is sent to the app's window any more
  await r.cs.start(["GOG"]);
  const job = JSON.parse(fs.readFileSync(path.join(tmp, "handoff.json"), "utf8"));
  await post(job.port, "hello", {}, { origin: "chrome-extension://abcdefghijklmnop", "x-slw-token": job.token });
  assert.deepEqual(r.cs.missed(), [], "Chrome has the Connector now");
  r.cs.stop();
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log("app sign-in through Chrome: all checks passed");
