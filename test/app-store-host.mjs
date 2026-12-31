// The store checks inside the Windows app (desktop/store-host.js), run against a stand-in Electron.
// It runs the Connector's own code (extension/background.js) and checks what the user would notice: no window shows
// while stores are checked or read, every window it opens is closed again, sign-in opens one store at a time, the
// store sign-ins travel only where the Connector sent them, and the picture lookups no longer run every minute.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
const require = createRequire(import.meta.url);
const { createStoreHost, createStorage, cleanAgent, PARTITION, APP_TAB, PICTURES_EVERY } = require("../desktop/store-host.js");
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const until = async (ok, what, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await ok()) return; await new Promise(r => setTimeout(r, 25)); } assert.fail("timed out waiting for: " + what); };

/* ---------- a stand-in Electron ---------- */
const redirects = [[/^https:\/\/account\.ubisoft\.com\//, "https://www.ubisoft.com/en-gb/account/login"]];
const titles = [[/xbox\.com/, "Xbox"], [/localhost/, "SpotLootWin"]];
const evt = () => { const e = { prevented: false, preventDefault() { e.prevented = true; } }; return e; };
class FakeContents extends EventEmitter {
  constructor(win, prefs) { super(); this.win = win; this.prefs = prefs || {}; this.url = ""; this.sent = []; this.fps = 60; this.muted = false; this.loads = []; this.openHandler = null; }
  getURL() { return this.url; }
  isDestroyed() { return this.win.destroyed; }
  close() {} focus() {}
  loadURL(url) {
    this.loads.push(url);
    return new Promise(resolve => setImmediate(() => {
      if (this.win.destroyed) return resolve();
      const hit = redirects.find(([re]) => re.test(url)); const final = hit ? hit[1] : url;
      this.emit("did-start-loading"); this.url = final;
      this.emit("did-navigate", evt(), final); this.emit("did-finish-load"); resolve();
    }));
  }
  executeJavaScript(code) {
    const t = titles.find(([re]) => re.test(this.url));
    return Promise.resolve(vm.runInNewContext(code, { document: { title: t ? t[1] : "", body: { innerText: "" } }, location: { href: this.url } }));
  }
  setWindowOpenHandler(h) { this.openHandler = h; }
  send(channel, msg) { this.sent.push([channel, JSON.parse(JSON.stringify(msg))]); }
  setAudioMuted(v) { this.muted = v; }
  setFrameRate(n) { this.fps = n; }
}
const made = [];
class FakeWindow extends EventEmitter {
  constructor(opts = {}) { super(); this.opts = opts; this.visible = !!opts.show; this.everShown = this.visible; this.destroyed = false; this.title = "";
    this.bar = this.webContents = new FakeContents(this, opts.webPreferences); this.view = null; made.push(this);
    this.contentView = { addChildView: v => { this.view = v; v.webContents.win = this; } }; }
  // a sign-in window holds SpotLootWin's own bar, with the store's page in a view below it
  get store() { return this.view ? this.view.webContents : this.webContents; }
  getContentSize() { return [this.opts.width, this.opts.height]; }
  loadFile(f) { this.file = f; return Promise.resolve(); }
  show() { this.visible = true; this.everShown = true; }
  focus() {} restore() {} isMinimized() { return false; }
  isVisible() { return this.visible && !this.destroyed; }
  isDestroyed() { return this.destroyed; }
  setTitle(t) { this.title = t; }
  loadURL(u) { return this.webContents.loadURL(u); }
  destroy() { if (this.destroyed) return; this.destroyed = true; this.visible = false; this.emit("closed"); }
  close() { this.destroy(); }                            // the user closes the window
}
class FakeView { constructor(opts) { this.webContents = new FakeContents({ destroyed: false }, opts.webPreferences); } setBounds(b) { this.bounds = b; } }
const ipcMain = new EventEmitter();
const fetches = [], opened = [];
let epicIn = false, userAgent = "", permAnswer = null;
const jar = [{ name: "steamLoginSecure", value: "x", domain: "store.steampowered.com", path: "/", httpOnly: true }];
const ses = {
  getUserAgent: () => "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) spotlootwin-desktop/0.1.0 Chrome/140.0.0.0 Electron/45.7.0 Safari/537.36",
  setUserAgent(u) { userAgent = u; },
  setPermissionRequestHandler(h) { h(null, "geolocation", v => { permAnswer = v; }); },
  setPermissionCheckHandler() {},
  on() {},
  cookies: Object.assign(new EventEmitter(), {
    async get(q = {}) { return jar.filter(c => (!q.name || c.name === q.name) && (!q.url || new URL(q.url).hostname.endsWith(c.domain.replace(/^\./, ""))) && (!q.domain || c.domain.replace(/^\./, "").endsWith(q.domain))); },
  }),
  async fetch(url, init = {}) {
    fetches.push({ url, credentials: init.credentials });
    const signedIn = init.credentials === "include";
    if (/gog\.com\/userData\.json/.test(url)) return new Response(JSON.stringify({ isLoggedIn: signedIn, username: signedIn ? "tester" : "" }), { status: 200 });
    if (/accounts\.epicgames\.com\/account\/personal/.test(url)) return signedIn && epicIn ? new Response("<html>account</html>", { status: 200 }) : new Response(null, { status: 302, headers: { location: "https://www.epicgames.com/id/login" } });
    if (/itch\.io\/my-purchases/.test(url)) return new Response(null, { status: 302, headers: { location: "https://itch.io/login" } });
    // Electron's fetch throws on a redirect when redirect is "manual", where a browser answers "opaqueredirect"
    if (/example-store\.test\/account/.test(url)) { if (init.redirect === "manual") throw new TypeError("Redirect was cancelled"); return new Response("login", { status: 200 }); }
    if (/example-store\.test\/broken/.test(url)) throw new TypeError("net::ERR_CONNECTION_RESET");
    return new Response("", { status: 404 });
  },
};
const electron = {
  BrowserWindow: FakeWindow,
  session: { fromPartition: p => { assert.equal(p, PARTITION); return ses; } },
  shell: { openExternal: async u => { opened.push(u); } },
  WebContentsView: FakeView, ipcMain,
};

/* ---------- the parts that need no Electron ---------- */
assert.equal(cleanAgent(ses.getUserAgent()), "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36", "stores see plain Chrome");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "slw-stores-"));
{ const file = path.join(tmp, "a", "store-checks.json");
  const s1 = createStorage(file); await s1.local.set({ status: { GOG: { state: "in" } }, mine: ["GOG"] }); s1.flush();
  const s2 = createStorage(file); assert.deepEqual(await s2.local.get("status"), { status: { GOG: { state: "in" } } }, "saved data survives a restart");
  await s2.local.remove("mine"); assert.deepEqual(await s2.local.get(["mine", "status"]), { status: { GOG: { state: "in" } } });
  const got = await s2.local.get("status"); got.status.GOG.state = "changed"; assert.equal((await s2.local.get("status")).status.GOG.state, "in", "callers get copies, as from Chrome");
  fs.writeFileSync(file, "{ broken"); const s3 = createStorage(file); assert.deepEqual(await s3.local.get(null), {}); assert.ok(fs.existsSync(file + ".bad"), "a broken file is kept aside, not lost"); }

/* ---------- the store checks ---------- */
const appWin = new FakeWindow({ show: true }); appWin.webContents.url = "http://localhost:8765/";
const appPushes = () => appWin.webContents.sent.filter(([c]) => c === "store-host:push").map(([, m]) => m);
const host = createStoreHost({ electron, dataFile: path.join(tmp, "store-checks.json"), extensionDir: path.join(root, "extension"),
  appUrl: () => "http://localhost:8765/", appWindow: () => appWin, quiet: true });
const B = await host.start();
const readers = () => made.filter(w => w !== appWin && !(w.opts.webPreferences && w.opts.webPreferences.partition !== PARTITION));
assert.equal(userAgent.includes("Electron"), false, "the store session hides that it is an app"); assert.equal(permAnswer, false, "store pages get no permissions");
assert.equal(typeof B.checkAll, "function", "the Connector's own code runs in the app");

// No alarm every minute: the Connector's picture lookups wake Chrome every minute; the app does them once a day instead.
assert.equal(PICTURES_EVERY, 24 * 60);
assert.equal((await host.chrome.alarms.get("steamNames")).periodInMinutes, 5, "the Connector still asks for its alarm");
assert.equal(host._timers.has("steamNames"), false, "but the app runs no such timer for it");
assert.ok(host._timers.has("recheck") && host._timers.has("feed"), "the hourly re-check and the feed still run");
await host.pictures();

// The page asks for its status: cookie, own sign-in check and account page, all without opening a window.
{ const r = await host.ask({ fgr: "status", keys: ["Steam", "GOG", "Epic Games"] });
  assert.equal(r.status.Steam.state, "in"); assert.equal(r.status.GOG.state, "in"); assert.equal(r.status.GOG.user, "tester"); assert.equal(r.status["Epic Games"].state, "out");
  assert.ok(r.stores.includes("Xbox"));
  assert.equal(readers().length, 0, "no window for these checks");
  for (const f of fetches.filter(f => /gog\.com|epicgames\.com/.test(f.url))) assert.equal(f.credentials, "include", "a store check carries the store sign-in");
  await until(() => appPushes().some(m => m.fgr === "status" && m.status.GOG), "the status pushed to the app window"); }
// Calls made without credentials (Steam's public store search, feed, pictures) carry no sign-in.
{ await globalThis.fetch("https://store.steampowered.com/api/storesearch/?term=x"); assert.equal(fetches.at(-1).credentials, "omit"); }
{
  const r = await host.fetch("https://example-store.test/account", { credentials: "include", redirect: "manual" });
  assert.equal(r.type, "opaqueredirect", "a redirect with redirect: manual answers as a browser does, not with an error");
  assert.equal(r.ok, false); assert.equal(r.headers.get("server"), null);
  await assert.rejects(host.fetch("https://example-store.test/broken", { redirect: "manual" }), /CONNECTION_RESET/, "other network errors still fail");
}
// An ask the Connector does not know gets an empty answer, not a hang.
assert.deepEqual(await host.ask({ fgr: "nothing-here" }), {});

// A store checked on its own page (Ubisoft): a hidden window in the store session, never shown, closed afterwards.
{ const r = await host.ask({ fgr: "check", keys: ["Ubisoft"] });
  assert.equal(r.status.Ubisoft.state, "out", "the account page went to sign-in");
  const w = readers(); assert.ok(w.length >= 1, "a reading window was used");
  for (const x of w) { assert.equal(x.everShown, false, "never shown"); assert.equal(x.destroyed, true, "closed again"); assert.equal(x.opts.skipTaskbar, true);
    assert.equal(x.opts.webPreferences.partition, PARTITION); assert.equal(x.opts.webPreferences.sandbox, true); assert.equal(x.opts.webPreferences.contextIsolation, true); assert.equal(x.opts.webPreferences.offscreen, false);
    assert.equal(x.webContents.muted, true);
    assert.equal(x.webContents.openHandler({ url: "https://example.com/" }).action, "deny", "a reading window opens nothing more");
    const e = evt(); x.webContents.emit("will-navigate", e, "steam://run/10"); assert.equal(e.prevented, true, "app links are not followed"); }
  assert.equal(host._tabs.size, 0); assert.equal(host._windows.size, 0); }

// Xbox draws its list only when seen: an offscreen window that draws without being shown. Reads run the function with its arguments.
{ const before = made.length;
  const r = await B.withTab("https://www.xbox.com/play", ({ wait }) => wait((a, b) => document.title + a + b, v => v === "Xbox-1", 10, ["-", 1]), { visible: true });
  assert.equal(r, "Xbox-1");
  const w = made.slice(before); assert.equal(w.length, 1);
  assert.equal(w[0].opts.webPreferences.offscreen, true); assert.equal(w[0].webContents.fps, 4); assert.equal(w[0].everShown, false); assert.equal(w[0].destroyed, true); }
// A read that throws comes back empty, as in Chrome, and the window still closes.
{ const before = made.length;
  const r = await B.withTab("https://www.xbox.com/play", ({ read }) => read(() => { throw new Error("page changed"); }));
  assert.equal(r, null); assert.ok(made.slice(before).every(w => w.destroyed)); }

// Signing in: one SpotLootWin window per store, one at a time; when the store shows the account, the next one opens.
{ const before = made.length;
  const r = await host.ask({ fgr: "connect", keys: ["Epic Games", "itch.io"] });
  assert.equal(r.opened, 2);
  const signins = () => made.slice(before).filter(w => w.opts.skipTaskbar === false);
  await until(() => signins().length === 1 && signins()[0].store.url === "https://www.epicgames.com/id/login", "the Epic sign-in window");
  const epic = signins()[0];
  assert.equal(epic.isVisible(), true, "the sign-in window is shown"); assert.equal(made.filter(w => w !== appWin && w.isVisible()).length, 1, "only one at a time");
  assert.equal(epic.store.openHandler({ url: "https://www.epicgames.com/id/login/steam" }).action, "allow", "the store's own sign-in pop-ups open");
  assert.equal(epic.store.openHandler({ url: "steam://open" }).action, "deny");
  epic.store.emit("page-title-updated", evt(), "Sign in to Epic Games"); assert.equal(epic.title, "Sign in · Sign in to Epic Games · SpotLootWin");
  // the user signs in on Epic's own page; Epic moves on to the store
  epicIn = true; await epic.store.loadURL("https://store.epicgames.com/en-US/");
  await until(() => epic.destroyed && signins().length === 2 && signins()[1].isVisible(), "Epic closed and itch.io shown");
  const itch = signins()[1]; await until(() => itch.store.url === "https://itch.io/login", "itch.io sign-in page");
  // Google turns its sign-in away inside apps: it is never opened, and the bar offers the store's other way in
  const said = w => w.bar.sent.filter(([c]) => c === "signin:say").at(-1)[1];
  const google = "https://accounts.google.com/o/oauth2/v2/auth?x=1";
  for (const how of ["will-navigate", "will-redirect"]) { const e = evt(); itch.store.emit(how, e, google, false, true); assert.equal(e.prevented, true, how); assert.equal(said(itch).step, "google"); }
  { const e = evt(); itch.store.emit("will-redirect", e, google, false, false); assert.equal(e.prevented, false, "a frame inside the page is left alone"); }
  assert.equal(itch.store.openHandler({ url: google }).action, "deny");
  assert.equal(itch.store.openHandler({ url: "https://www.google.com/recaptcha/x" }).action, "allow");
  itch.close();                                          // the user closes the window
  await until(async () => !Object.keys((await host.chrome.storage.local.get("pending")).pending || {}).length, "pending sign-ins cleared");
  assert.equal(made.filter(w => w !== appWin && w.isVisible()).length, 0, "nothing left open");
  await until(() => appPushes().some(m => m.fgr === "status" && m.status["Epic Games"] && m.status["Epic Games"].state === "in"), "Epic shown as signed in"); }

// Start pressed twice opens nothing twice; closing a sign-in window yourself ends the walk: nothing pops up after it.
{ epicIn = false; await host.ask({ fgr: "check", keys: ["Epic Games"] }); const before = made.length;
  const signins = () => made.slice(before).filter(w => w.opts.skipTaskbar === false);
  await host.ask({ fgr: "connect", keys: ["Epic Games", "itch.io"] });
  await until(() => signins().length === 1 && signins()[0].store.url === "https://www.epicgames.com/id/login", "the Epic sign-in window");
  await host.ask({ fgr: "connect", keys: ["Epic Games", "itch.io"] });
  await new Promise(r => setTimeout(r, 100));
  assert.equal(signins().length, 1, "Start again: no second Epic window");
  { // the bar: how many stores follow, the store's own password page, and back
    const w = signins()[0], said = () => w.bar.sent.filter(([c]) => c === "signin:say").at(-1)[1], press = what => ipcMain.emit("signin:do", { sender: w.bar }, what);
    assert.match(w.file, /signin-bar\.html$/); press("ready"); assert.equal(said().title, "Epic Games (1 of 2)"); assert.equal(said().skip, true);
    ipcMain.emit("signin:do", { sender: w.store }, "way"); assert.equal(said().step, "start", "the store's page can't press the bar's buttons");
    ipcMain.emit("signin:height", { sender: w.bar }, 120); assert.equal(w.view.bounds.y, 120); assert.equal(w.view.bounds.height, w.opts.height - 120);
    // the store's Google button leads to the store's password page by itself
    w.store.emit("will-redirect", evt(), "https://accounts.google.com/o/oauth2/auth", false, true);
    await until(() => /forgot-password$/.test(w.store.url), "the password page after Google"); assert.equal(said().step, "google"); assert.equal(said().back, true);
    press("back"); await until(() => /id\/login$/.test(w.store.url), "back from it");
    press("way"); await until(() => /id\/login\/forgot-password$/.test(w.store.url), "Epic's password page"); assert.equal(said().back, true);
    await host.ask({ fgr: "connect", keys: ["Epic Games", "itch.io"] }); assert.equal(signins().length, 1, "still the same window");
    press("back"); await until(() => /id\/login$/.test(w.store.url), "back at the sign-in"); assert.equal(said().step, "start"); }
  assert.equal([...host._tabs.values()].filter(t => /epicgames|itch\.io/.test(t.url)).length, 2, "each store waits once");
  signins()[0].close();
  await new Promise(r => setTimeout(r, 150));
  assert.equal(signins().length, 1, "after the user closes it, itch.io does not open by itself");
  assert.equal(made.filter(w => w !== appWin && w.isVisible()).length, 0, "nothing left open");
  await until(async () => !Object.keys((await host.chrome.storage.local.get("pending")).pending || {}).length, "pending sign-ins cleared"); }

// "Skip this store" goes on to the next one; closing the window (above) stops.
{ const before = made.length, signins = () => made.slice(before).filter(w => w.opts.skipTaskbar === false);
  await host.ask({ fgr: "connect", keys: ["Epic Games", "itch.io"] }); await until(() => signins().length === 1, "Epic");
  ipcMain.emit("signin:do", { sender: signins()[0].bar }, "skip");
  await until(() => signins().length === 2 && signins()[1].isVisible(), "itch.io after the skip"); assert.equal(signins()[0].destroyed, true);
  signins()[1].close(); await until(async () => !Object.keys((await host.chrome.storage.local.get("pending")).pending || {}).length, "pending sign-ins cleared"); }

// A sign-in the store only gives until the browser closes is there again after a restart; other sites' cookies are not kept.
{ const jars = [[{ name: "sid", value: "v", domain: ".epicgames.com", path: "/", secure: true, session: true }, { name: "x", value: "v", domain: "other.example", session: true }, { name: "long", value: "v", domain: ".gog.com", session: false }], []];
  const file = path.join(tmp, "keep.bin"), keep = { file, protect: t => Buffer.from(t).toString("hex"), unprotect: t => Buffer.from(t, "hex").toString() };
  const run = async (list, at) => { const s = { ...ses, cookies: { on() {}, get: async q => q.name ? list.filter(c => c.name === q.name) : list, set: async c => { list.push(c); } } };
    const h = createStoreHost({ electron: { ...electron, ipcMain: null, session: { fromPartition: () => s } }, dataFile: path.join(tmp, "k.json"), extensionDir: path.join(root, "extension"), appUrl: () => "http://localhost:8765/", appWindow: () => appWin, quiet: true, keep });
    await h.storage.local.set({ pending: { 100: { key: "GOG" } } }); await h.start(); assert.deepEqual(h.storage.peek().pending, {}, "a sign-in left open last time is forgotten"); if (at) await h.keepNow(); h.stop(); };
  await run(jars[0], true); assert.ok(fs.existsSync(file)); assert.doesNotMatch(fs.readFileSync(file, "utf8"), /epicgames/, "only the protected form is written");
  await run(jars[1]); assert.deepEqual(jars[1].map(c => [c.name, c.domain]), [["sid", ".epicgames.com"]]);
  const old = JSON.parse(keep.unprotect(fs.readFileSync(file, "utf8"))); old.at -= 31 * 864e5; fs.writeFileSync(file, keep.protect(JSON.stringify(old)));
  const none = []; await run(none); assert.equal(none.length, 0, "too old: not brought back"); assert.equal(fs.existsSync(file), false); }

// The app window is "the SpotLootWin tab"; a store page with no window of ours opens in the user's own browser.
{ assert.deepEqual((await host.chrome.tabs.query({ url: ["http://localhost/*"] })).map(t => t.id), [APP_TAB]);
  await host.chrome.tabs.create({ url: "https://store.example.com/claim" }); await host.chrome.tabs.create({ url: "file:///C:/x" });
  assert.deepEqual(opened, ["https://store.example.com/claim"]); }

// The smoke test's own check on the reading windows.
{ const r = await host.selfTest(); assert.equal(r.hidden.title, "SpotLootWin"); assert.equal(r.offscreen.title, "SpotLootWin"); assert.equal(r.hidden.shown, false); assert.equal(r.offscreen.shown, false); assert.equal(r.left, 0); }

host.stop();
assert.ok(made.filter(w => w !== appWin).every(w => w.destroyed), "every window closed on quit");
assert.equal(host._timers.size, 0, "no timers left");
assert.equal(JSON.parse(fs.readFileSync(path.join(tmp, "store-checks.json"), "utf8")).app, "http://localhost:8765/", "saved on quit");
fs.rmSync(tmp, { recursive: true, force: true });
console.log("app store host: all checks passed");
process.exit(0);
