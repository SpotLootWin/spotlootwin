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
    this.webContents = new FakeContents(this, opts.webPreferences); made.push(this); }
  show() { this.visible = true; this.everShown = true; }
  focus() {} restore() {} isMinimized() { return false; }
  isVisible() { return this.visible && !this.destroyed; }
  isDestroyed() { return this.destroyed; }
  setTitle(t) { this.title = t; }
  loadURL(u) { return this.webContents.loadURL(u); }
  destroy() { if (this.destroyed) return; this.destroyed = true; this.visible = false; this.emit("closed"); }
  close() { this.destroy(); }                            // the user closes the window
}
const fetches = [], opened = [], dialogs = [];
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
  dialog: { showMessageBox: async (w, o) => { dialogs.push(o.message); return { response: 0 }; } },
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
assert.equal((await host.chrome.alarms.get("steamNames")).periodInMinutes, 1, "the Connector still asks for its alarm");
assert.equal(host._timers.has("steamNames"), false, "but the app runs no one-minute timer for it");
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
  await until(() => signins().length === 1 && signins()[0].webContents.url === "https://www.epicgames.com/id/login", "the Epic sign-in window");
  const epic = signins()[0];
  assert.equal(epic.isVisible(), true, "the sign-in window is shown"); assert.equal(made.filter(w => w !== appWin && w.isVisible()).length, 1, "only one at a time");
  assert.equal(epic.webContents.openHandler({ url: "https://www.epicgames.com/id/login/steam" }).action, "allow", "the store's own sign-in pop-ups open");
  assert.equal(epic.webContents.openHandler({ url: "steam://open" }).action, "deny");
  epic.webContents.emit("page-title-updated", evt(), "Sign in to Epic Games"); assert.equal(epic.title, "Sign in · Sign in to Epic Games · SpotLootWin");
  // the user signs in on Epic's own page; Epic moves on to the store
  epicIn = true; await epic.webContents.loadURL("https://store.epicgames.com/en-US/");
  await until(() => epic.destroyed && signins().length === 2 && signins()[1].isVisible(), "Epic closed and itch.io shown");
  const itch = signins()[1]; await until(() => itch.webContents.url === "https://itch.io/login", "itch.io sign-in page");
  // Google turns its sign-in away inside apps: the user is told so instead of meeting a dead end
  await itch.webContents.loadURL("https://accounts.google.com/o/oauth2/v2/auth?x=1"); assert.equal(dialogs.length, 1); assert.match(dialogs[0], /Google/);
  itch.close();                                          // the user closes the window
  await until(async () => !Object.keys((await host.chrome.storage.local.get("pending")).pending || {}).length, "pending sign-ins cleared");
  assert.equal(made.filter(w => w !== appWin && w.isVisible()).length, 0, "nothing left open");
  await until(() => appPushes().some(m => m.fgr === "status" && m.status["Epic Games"] && m.status["Epic Games"].state === "in"), "Epic shown as signed in"); }

// Start pressed twice opens nothing twice; closing a sign-in window yourself ends the walk: nothing pops up after it.
{ epicIn = false; await host.ask({ fgr: "check", keys: ["Epic Games"] }); const before = made.length;
  const signins = () => made.slice(before).filter(w => w.opts.skipTaskbar === false);
  await host.ask({ fgr: "connect", keys: ["Epic Games", "itch.io"] });
  await until(() => signins().length === 1 && signins()[0].webContents.url === "https://www.epicgames.com/id/login", "the Epic sign-in window");
  await host.ask({ fgr: "connect", keys: ["Epic Games", "itch.io"] });
  await new Promise(r => setTimeout(r, 100));
  assert.equal(signins().length, 1, "Start again: no second Epic window");
  assert.equal([...host._tabs.values()].filter(t => /epicgames|itch\.io/.test(t.url)).length, 2, "each store waits once");
  signins()[0].close();
  await new Promise(r => setTimeout(r, 150));
  assert.equal(signins().length, 1, "after the user closes it, itch.io does not open by itself");
  assert.equal(made.filter(w => w !== appWin && w.isVisible()).length, 0, "nothing left open");
  await until(async () => !Object.keys((await host.chrome.storage.local.get("pending")).pending || {}).length, "pending sign-ins cleared"); }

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
