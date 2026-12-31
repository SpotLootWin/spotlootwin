// SpotLootWin for Windows, Linux (Steam Deck included) and Mac: one window around the same page the web version uses.
// It starts the PC helper (serve.ps1 on Windows, pc-helper.js elsewhere) hidden, shows the page in its own window, keeps the free-games list fresh,
// sits in the tray so new-game messages keep coming, and installs new versions from GitHub Releases.
// It also checks the store sign-ins and reads the store libraries itself, in a hidden browser of its own (store-host.js),
// so the Chrome Connector is no longer needed for that. It never reads, keeps or fills in a password.
"use strict";
const electron = require("electron");
const { app, BrowserWindow, Tray, Menu, shell, nativeImage, dialog, ipcMain } = electron;
const { spawn, execFile, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { createStoreHost, PARTITION } = require("./store-host.js");
const { createAutopilot } = require("./autopilot.js");
const { watchLoot } = require("./loot-watch.js");
const claimers = require("./claimers.js");
const { createSaves } = require("./saves.js");
const diagnostics = require("./diagnostics.js");
const { createSpotted } = require("./spotted.js");
const { createChromeSignIn, chromePath } = require("./chrome-signin.js");
const background = require("./background.js");
const os = require("node:os");
const { createAccount } = require("./account-sync.js");
const { createAi } = require("./ai.js");
const { aiHelp } = require("./ai-help.js");
const { createReleaseWatch } = require("./release-times.js");
const digest = require("./digest.js");
const plat = require("./platform.js");
const { createEngines } = require("./engines.js");
const { createGames } = require("./games.js");
const { storeCode } = require("./store-code.js");

const SMOKE = process.argv.includes("--smoke-test");
const WIN = process.platform === "win32", MAC = process.platform === "darwin", OS_NAME = plat.NAMES[process.platform] || process.platform;
const GAME_MODE = plat.inGameMode() || process.argv.includes("--big-screen");   // Steam Deck's Game Mode: full screen, controller first, no tray
let HIDDEN = false;                                  // started by Windows at sign-in: tray only, no window
let bg = null;                                       // "Start with Windows" (background.js)
const STARTED = Date.now();
let shownAt = 0;                                     // when the page had loaded: start-up time, checked by the smoke test
// GitHub's Windows machines are slower than a gaming PC: the smoke test fails if the page takes longer than this to load.
const START_LIMIT_MS = 30000;
// free-now.json (the TV screen's list) is made here from feed.json, so it is as new as the app's own list.
const LIVE = ["feed.json", "feed.xml", "free-games.ics", "collection.json", "releases.json", "links.json", "autopilot-rules.json"];
// Links the page may open outside the app: web pages in the normal browser, and the game launchers' own links.
const OUTSIDE = /^(https?|steam|com\.epicgames\.launcher|goggalaxy|uplay|ubisoft|origin2?|eadesktop|heroic|lutris|playnite|battlenet|itch|amazon-games|ms-windows-store|xbox|msxbox|obs):/i;

// Store pages where a free game is claimed. "Loot it" opens these in a SpotLootWin window that is signed in to the store
// (the same session as the store checks), unless the user chose their own browser.
const STORE_PAGE = /^https:\/\/([a-z0-9-]+\.)*(steampowered\.com|epicgames\.com|gog\.com|itch\.io|indiegala\.com|onstove\.com|amazon\.com|ubisoft\.com|ea\.com|playstation\.com|meta\.com|xbox\.com)(\/|$)/i;

let ai = null;                                       // the user's own AI, if connected (ai.js)
let account = null;                                  // the shared account file (account-sync.js)
let win = null, tray = null, helper = null, appUrl = "", quitting = false, toldTray = false, stores = null, storeChecks = null, autopilot = null, saves = null, viaChrome = null, releases = null, menuEntry = "", games = null;

const bundled = () => app.isPackaged ? path.join(process.resourcesPath, "app-files") : path.join(__dirname, "app-files");
const work = () => path.join(app.getPath("userData"), "app");

/* Copy the program files into the user's own folder (the helper writes its scan there). The user's own files
   (pc-library.json, pc-launch.json, session.json) are never in the installer, so they are never overwritten.
   The free-games lists are copied only on a new version or when missing, since the app refreshes them itself. */
function syncFiles() {
  const from = bundled(), to = work();
  const mark = path.join(to, ".version"), was = fs.existsSync(mark) ? fs.readFileSync(mark, "utf8") : "";
  const fresh = was !== app.getVersion();
  fs.mkdirSync(to, { recursive: true });
  for (const name of fs.readdirSync(from)) {
    const target = path.join(to, name);
    if ((LIVE.includes(name) || name === "free-now.json") && !fresh && fs.existsSync(target)) continue;
    fs.cpSync(path.join(from, name), target, { recursive: true, force: true });
  }
  fs.writeFileSync(mark, app.getVersion());
}

/* The helper on Linux and Mac runs inside the app (pc-helper.js); Windows starts serve.ps1. */
async function startOwnHelper() {
  const { createPcHelper } = require("./pc-helper.js"), { scan } = require("./scan-pc.js");
  const run = (file, args) => new Promise((resolve, reject) => execFile(file, args, { timeout: 15000, maxBuffer: 4 << 20 }, (err, out) => err ? reject(err) : resolve(String(out))));
  helper = createPcHelper({ root: work(), videos: app.getPath("videos"),
    scan: () => scan({ platform: process.platform, home: app.getPath("home"), plist: f => run("/usr/bin/plutil", ["-convert", "json", "-o", "-", f]).then(JSON.parse) }),
    start: target => run(...plat.startCommand(target)), open: f => shell.openPath(f), reveal: f => shell.showItemInFolder(f) });
  appUrl = await helper.start();
}

/* Start the PC helper hidden and wait for the address it serves. */
function startHelper() {
  if (!WIN) return startOwnHelper();
  return new Promise((resolve, reject) => {
    const ps = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    helper = spawn(ps, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", path.join(work(), "serve.ps1")],
      { cwd: work(), windowsHide: true, env: { ...process.env, SPOTLOOTWIN_DESKTOP: "1" } });
    let out = "";
    const timer = setTimeout(() => reject(new Error("The PC helper did not start within 60 seconds.\n\n" + out.slice(-800))), 60000);
    helper.stdout.on("data", d => {
      out += d.toString();
      const m = out.match(/running at (http:\/\/localhost:\d+\/)/);
      if (m && !appUrl) { appUrl = m[1]; clearTimeout(timer); resolve(appUrl); }
    });
    helper.stderr.on("data", d => { out += d.toString(); });
    helper.on("exit", code => { clearTimeout(timer); if (!appUrl) reject(new Error("The PC helper stopped (code " + code + ").\n\n" + out.slice(-800))); else if (!quitting) app.quit(); });
  });
}

function stopHelper() {
  if (!WIN) { if (helper) helper.stop(); return; }
  if (helper && helper.pid && !helper.killed) {
    try { execFileSync("taskkill", ["/pid", String(helper.pid), "/t", "/f"], { windowsHide: true, stdio: "ignore", timeout: 10000 }); } catch (e) { try { helper.kill(); } catch (x) {} }
  }
}

/* Keep the free-games lists fresh from the project's GitHub home (public files only, no sign-in). */
async function refreshLists() {
  const r = await refreshFiles();
  // Something new on the list: autopilot looks at once (it does nothing for stores where it is off).
  if (r.changed && autopilot) autopilot.run("spotted").catch(() => {});
  if (r.changed) tellPage("app:lists", {});         // an open window shows the new list at once
  if (r.changed) tellFresh().catch(() => {});
  return r;
}
/* "Free now": a Windows notification for a new free game in a store where autopilot is off (spotted.js). */
let spotted = null;
async function tellFresh() {
  if (getPrefs().freeNow === false) return;
  if (!spotted) spotted = createSpotted({ file: path.join(app.getPath("userData"), "spotted.json") });
  const claims = await import(require("node:url").pathToFileURL(path.join(bundled(), "extension", "claims.js")).href);
  let offers = []; try { offers = JSON.parse(fs.readFileSync(path.join(work(), "feed.json"), "utf8")).offers || []; } catch (e) { return; }
  let library = {}; try { library = stores ? ((await stores.storage.local.get("library")).library) || {} : {}; } catch (e) {}
  const a = autopilot ? autopilot.state() : {}, auto = a.pauseUntil ? [] : claimers.switched(Object.keys(a.on || {}).filter(k => a.on[k] && !(a.paused || {})[k]));
  const list = spotted.fresh(offers, { claimable: (x, now) => claims.claimable(x, now) || claims.psFree(x, now, library, true), ownedIn: claims.ownedIn, library, off: getPrefs().off || [], auto });
  const w = spotted.words(list);
  if (w) notice(w.title, w.body, () => { if (w.url && lootHere() && STORE_PAGE.test(w.url)) openLoot(w.url); else tellPage("app:open", { view: "run" }); });
}
/* Epic's own public file, asked directly: the list on GitHub can be hours behind it. When Epic does not answer, what it
   said last still counts, so a game found here does not vanish until the list on GitHub has it too. */
let epicSaid = null;
async function readEpic() {
  const { parseEpic, withEpic, EPIC_URL } = await import(require("node:url").pathToFileURL(path.join(bundled(), "scripts", "epic.mjs")).href);
  try {
    const r = await fetch(EPIC_URL, { cache: "no-store", signal: AbortSignal.timeout(20000) });
    const json = r.ok ? await r.json() : null, got = parseEpic(json);
    if (got.offers.length || got.upcoming.length) epicSaid = json;
  } catch (e) { /* offline, or Epic is busy */ }
  return epicSaid ? { over: feed => withEpic(feed, parseEpic(epicSaid)) } : null;
}
async function refreshFiles() {
  let repo = "";
  try { repo = JSON.parse(fs.readFileSync(path.join(work(), "project.json"), "utf8")).repo; } catch (e) { return { ok: false, changed: 0 }; }
  if (!/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(repo || "")) return { ok: false, changed: 0 };
  let ok = 0, changed = 0;
  const epic = await readEpic();
  for (const name of LIVE) {
    try {
      const r = await fetch(`https://raw.githubusercontent.com/${repo}/main/${name}`, { cache: "no-store" });
      if (!r.ok) continue;
      let text = await r.text();
      if (name === "feed.json") text = epic ? JSON.stringify(epic.over(JSON.parse(text))) : text;
      if (name.endsWith(".json")) JSON.parse(text);   // never replace a good list with a broken one
      else if (text.length < 20) continue;
      const target = path.join(work(), name), tmp = target + ".new";
      ok++;
      if (fs.existsSync(target) && fs.readFileSync(target, "utf8") === text) continue;
      fs.writeFileSync(tmp, text); fs.renameSync(tmp, target); changed++;
    } catch (e) { /* offline or not public yet: keep the list we have */ }
  }
  if (changed) try {
    const { freeNow } = await import(require("node:url").pathToFileURL(path.join(bundled(), "scripts", "free-now.mjs")).href);
    fs.writeFileSync(path.join(work(), "free-now.json"), JSON.stringify(freeNow(JSON.parse(fs.readFileSync(path.join(work(), "feed.json"), "utf8")))));
  } catch (e) { /* the TV screen keeps its last list */ }
  return { ok: ok > 0, changed };
}

/* Only the app's own page, in the app's own window, may ask the main process things. */
const fromApp = e => !!win && !win.isDestroyed() && e.sender === win.webContents && !!e.senderFrame && e.senderFrame === win.webContents.mainFrame && String(e.senderFrame.url).startsWith(appUrl);

/* One account for the PC and the phone (account-sync.js): the shared file in the user's own Google Drive app folder.
   The Google client of the project's "Desktop app" OAuth client sits in google-oauth.json; without it the page says
   sign-in is not set up in this build. The refresh token is encrypted by Windows (safeStorage) before it is saved. */
function startAccount() {
  let client = null;
  try { client = JSON.parse(fs.readFileSync(path.join(__dirname, "google-oauth.json"), "utf8")); } catch (e) { /* not set up */ }
  const { safeStorage } = electron, enc = safeStorage.isEncryptionAvailable();
  account = createAccount({
    dir: app.getPath("userData"), client, deviceName: os.hostname() || "PC",
    open: url => shell.openExternal(url),
    protect: s => enc ? safeStorage.encryptString(s).toString("base64") : s,
    unprotect: s => enc ? safeStorage.decryptString(Buffer.from(s, "base64")) : s,
  });
  ipcMain.handle("account:ask", (e, m) => fromApp(e) && !SMOKE ? account.ask(m) : null);
}

/* The user's own AI (ai.js), off until they connect one. Autopilot asks it only when a store's page is not one it knows. */
function startAi() {
  const { safeStorage } = electron;
  // On Linux without a keyring, Electron would "encrypt" with a password everyone knows: then nothing is saved.
  const enc = safeStorage.isEncryptionAvailable() && !(process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text");
  ai = createAi({ dir: app.getPath("userData"), open: url => shell.openExternal(url), canProtect: enc, push: s => tellPage("app:ai", s),
    protect: s => safeStorage.encryptString(s).toString("base64"), unprotect: s => safeStorage.decryptString(Buffer.from(s, "base64")) });
  const does = { state: () => ai.state(), connect: (kind, key) => ai.connect(kind, key), cancel: () => ai.cancel(), disconnect: () => ai.disconnect(), test: () => ai.test(), model: id => ai.model(id), seen: () => ai.seen() };
  ipcMain.handle("ai:do", (e, op, a, b) => fromApp(e) && !SMOKE && Object.hasOwn(does, op) ? does[op](String(a || ""), String(b || "")) : null);
}

/* The store checks: the Connector's own code, run in the app's hidden browser. Only the app's own page may ask it things. */
/* Start in the page: the stores that are not signed in yet open in the app's own windows, with no browser add-on needed.
   Through Chrome (its saved passwords, but the Connector must be in it) only when the user turned that on in the tray. */
const throughChrome = () => getPrefs().chromeSignIn === true;
async function connectStores(m) {
  const status = ((await stores.ask({ fgr: "status" })) || {}).status || {};
  const keys = (Array.isArray(m.keys) ? m.keys : []).filter(k => typeof k === "string" && !(status[k] && status[k].state === "in"));
  if (!keys.length) return { opened: 0 };
  if (!viaChrome || !throughChrome()) return stores.ask({ ...m, keys });
  // Chrome first. Only a store Chrome could not hand over before (or every store when Chrome has no Connector) opens
  // in the app's own window, and only now that the user pressed Start again.
  const missed = viaChrome.missed();
  const inApp = keys.filter(k => missed.includes(k)), inChrome = keys.filter(k => !inApp.includes(k));
  if (inChrome.length && await viaChrome.start(inChrome).catch(() => false)) {
    if (inApp.length) stores.ask({ ...m, keys: inApp }).catch(() => {});
    return { opened: keys.length, chrome: true, inApp: inApp.length };
  }
  return stores.ask({ ...m, keys });
}

/* Sign-ins a store only gives until the browser closes are kept over a restart, only where the system can encrypt them. */
function keepSignIns() {
  const { safeStorage } = electron, file = path.join(app.getPath("userData"), "store-sessions.bin");
  const enc = !SMOKE && safeStorage.isEncryptionAvailable() && !(process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text");
  return enc ? { file, protect: s => safeStorage.encryptString(s).toString("base64"), unprotect: s => safeStorage.decryptString(Buffer.from(s, "base64")) } : null;
}

async function startStores() {
  stores = createStoreHost({ electron, dataFile: path.join(app.getPath("userData"), "store-checks.json"), extensionDir: path.join(bundled(), "extension"),
    appUrl: () => appUrl, appWindow: () => win, icon: path.join(bundled(), "icons", "icon-512.png"), quiet: SMOKE,
    signinPreload: path.join(__dirname, "signin-preload.js"), keep: keepSignIns(), passwords: chromePasswords });
  // Store pages are told the browser name of the user's own Chrome once it handed a sign-in over (see chrome-signin.js),
  // and only while sign-in through Chrome is on: otherwise the name would not match this browser's real version.
  if (throughChrome() && typeof getPrefs().chromeUa === "string" && /^Mozilla\/5\.0 .{1,250} Chrome\/[\d.]+ /.test(getPrefs().chromeUa)) { try { stores.session.setUserAgent(getPrefs().chromeUa); } catch (e) {} }
  signInHelp();
  const fromApp = e => !!win && !win.isDestroyed() && e.sender === win.webContents && !!e.senderFrame && e.senderFrame === win.webContents.mainFrame && String(e.senderFrame.url).startsWith(appUrl);
  let ready = false;
  ipcMain.handle("store-host:hello", e => ready && fromApp(e) ? { version: stores.chrome.runtime.getManifest().version } : null);
  ipcMain.handle("store-host:ask", (e, m) => ready && fromApp(e) && m && typeof m.fgr === "string" && !SMOKE ? (m.fgr === "connect" ? connectStores(m) : stores.ask(m)) : null);
  // If the store checks cannot start, the rest of the app still does; the page then shows them as not set up.
  let B = null;
  try { B = await stores.start(); storeChecks = B; ready = true; } catch (e) { console.error("store checks did not start: " + String(e && e.message || e)); }
  /* Sign-in through the user's own Chrome and the Connector in it (chrome-signin.js), only when turned on in the tray. */
  viaChrome = createChromeSignIn({ http: require("node:http"), session: stores.session, jobFile: path.join(work(), "handoff.json"), folder: path.join(work(), "extension"),
    appUrl: () => appUrl, chrome: () => chromePath(), launch: (file, args) => spawn(file, args, { detached: true, stdio: "ignore", windowsHide: false }).unref(),
    sites: key => B && typeof B.handoffSites === "function" ? B.handoffSites(key) : [],
    check: async key => { const r = await stores.ask({ fgr: "check", keys: [key] }); return (r && r.status && r.status[key] && r.status[key].state) || "unknown"; },
    vouch: key => stores.ask({ fgr: "vouch", key }),
    userAgent: ua => { if (stores.session.getUserAgent() !== ua) { stores.session.setUserAgent(ua); setPrefs({ chromeUa: ua }); } },
    tell: e => { if (win && !win.isDestroyed()) win.webContents.send("store-host:push", { fgr: "chrome", ...e }); } });
}

/* The page's own buttons for the app itself: Update (new free-games list + new app version), Restart to update. */
function appIpc() {
  const fromApp = e => !!win && !win.isDestroyed() && e.sender === win.webContents && !!e.senderFrame && String(e.senderFrame.url).startsWith(appUrl);
  ipcMain.handle("app:info", e => fromApp(e) ? { version: app.getVersion(), update: updState, os: OS_NAME } : null);
  ipcMain.handle("app:update", async e => {
    if (!fromApp(e)) return null;
    const lists = await refreshLists();
    const upd = await checkUpdates(false);
    if (upd.page) openOutside(upd.page);              // a Mac gets the download page (see macUpdate)
    return { lists, update: upd, version: app.getVersion() };
  });
  ipcMain.handle("app:install-update", e => { if (fromApp(e)) installUpdate(); return null; });
  ipcMain.handle("app:loot-done", (e, url) => { if (fromApp(e)) lootDone(url); return null; });
  ipcMain.handle("app:prefs", (e, p) => {
    if (!fromApp(e)) return null;
    if (p && typeof p.lootHere === "boolean") setPrefs({ lootHere: p.lootHere });
    if (p && typeof p.freeNow === "boolean") setPrefs({ freeNow: p.freeNow });
    // The stores the person hid in the page: no "Free now" for them.
    if (p && Array.isArray(p.off)) setPrefs({ off: p.off.filter(x => typeof x === "string").slice(0, 60) });
    return { lootHere: lootHere(), freeNow: getPrefs().freeNow !== false };
  });
  ipcMain.handle("app:diagnostics", e => {
    if (!fromApp(e)) return null;
    const os = require("node:os"), read = f => { try { return fs.readFileSync(f, "utf8"); } catch (x) { return ""; } };
    let listAt = 0; try { listAt = Date.parse(JSON.parse(read(path.join(work(), "feed.json"))).status.updatedAt) || 0; } catch (x) {}
    let user = ""; try { user = os.userInfo().username; } catch (x) {}
    const log = read(path.join(app.getPath("userData"), "update-log.txt"));
    return diagnostics.report({ version: app.getVersion(), packaged: app.isPackaged, platform: process.platform, release: os.release(), arch: process.arch,
      uptimeS: process.uptime(), update: updState, autopilot: autopilot ? autopilot.state() : null, saves: saves ? saves.state() : null, listAt,
      log: log.slice(-20000), home: os.homedir(), user });
  });
  ipcMain.handle("saves:state", e => fromApp(e) && saves ? saves.state() : null);
  ipcMain.handle("saves:backup", async e => fromApp(e) && saves ? saves.backup("manual") : null);
  ipcMain.handle("saves:auto", (e, on) => fromApp(e) && saves ? saves.setAuto(on === true) : null);
  // Install and Play. The page names a game and one of the choices it was shown; folders and commands are decided here.
  const doGame = { state: () => games.state(), plan: a => games.plan({ store: String(a.store || ""), title: String(a.title || "").slice(0, 200), gog: String(a.gog || "") }),
    engines: a => games.getEngines(String(a.store || ""), pct => tellPage("app:games-engine", { pct })),
    install: a => games.install(a.key, { base: String(a.base || ""), auto: a.auto === true, shortcut: a.shortcut === true }),
    play: a => games.play(a.key), pause: a => games.pause(a.key), resume: a => games.resume(a.key), cancel: a => games.cancel(a.key), "pause-all": a => games.pauseAll(a.on === true),
    update: a => games.update(a.key), repair: a => games.repair(a.key), uninstall: a => games.uninstall(a.key), auto: a => games.setAuto(a.key, a.on === true), "take-over": a => games.takeOver(a.key, a.pick === true) };
  ipcMain.handle("games:do", (e, op, a) => {
    a = a && typeof a === "object" ? a : {};
    return fromApp(e) && games && Object.hasOwn(doGame, op) && (a.key === undefined || /^(epic|gog):[\w.-]{1,120}$/.test(String(a.key))) ? doGame[op](a) : null;
  });
  ipcMain.handle("autopilot:state", e => fromApp(e) && autopilot ? autopilot.state() : null);
  ipcMain.handle("autopilot:set", (e, store, on, agreed) => fromApp(e) && autopilot ? autopilot.set(String(store || ""), on === true, agreed === true) : null);
  ipcMain.handle("autopilot:run", async e => fromApp(e) && autopilot ? autopilot.run("manual") : null);
}

/* The user's choices for the Windows app itself (not the page's): where store pages open. */
const prefsFile = () => path.join(app.getPath("userData"), "app-prefs.json");
let prefs = null;
function getPrefs() { if (!prefs) { try { prefs = JSON.parse(fs.readFileSync(prefsFile(), "utf8")) || {}; } catch (e) { prefs = {}; } } return prefs; }
function setPrefs(p) { prefs = { ...getPrefs(), ...p }; try { fs.writeFileSync(prefsFile(), JSON.stringify(prefs)); } catch (e) {} return prefs; }
const lootHere = () => getPrefs().lootHere !== false;

/* One tap, inside the app: the store's page opens in a SpotLootWin window that is already signed in, you press the store's
   own button, close the window, and the page reads that store's library to confirm it. Several games open one after
   another: the next appears when you close the one before. The window never fills in anything. */
const lootQueue = [];
let lootWin = null;
function openLoot(url) {
  if (!lootQueue.includes(url) && !(lootWin && !lootWin.isDestroyed() && lootWin.loadingUrl === url)) lootQueue.push(url);
  if (!lootWin || lootWin.isDestroyed()) nextLoot();
  else { lootWin.show(); lootWin.focus(); }
}
function nextLoot() {
  const url = lootQueue.shift();
  if (!url) { lootWin = null; tellPage("app:loot-closed", {}); show(); return; }
  const w = new BrowserWindow({ width: 1180, height: 860, show: false, autoHideMenuBar: true, title: "SpotLootWin: loot it", icon: path.join(bundled(), "icons", "icon-512.png"),
    webPreferences: { partition: PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false } });
  w.setMenu(null);
  w.loadingUrl = url;
  const left = () => lootQueue.length ? " · " + lootQueue.length + " more after this" : "";
  w.webContents.on("page-title-updated", (e, t) => { e.preventDefault(); w.setTitle("Loot it · " + String(t || "").slice(0, 70) + left() + " · SpotLootWin"); });
  // The store's own sign-in pop-ups stay in the same signed-in session; launcher links go to the launcher.
  w.webContents.setWindowOpenHandler(({ url: u }) => /^https:\/\//i.test(u) ? { action: "allow", overrideBrowserWindowOptions: { autoHideMenuBar: true, width: 520, height: 760 } } : (openOutside(u), { action: "deny" }));
  w.webContents.on("will-navigate", (e, u) => { if (!/^https?:|^about:blank$/i.test(u)) { e.preventDefault(); openOutside(u); } });
  w.once("ready-to-show", () => { w.show(); w.focus(); });
  // The moment the store says the game is yours, the page reads your library; it asks for this window to close once the library agrees.
  const stopWatch = watchLoot(w.webContents, () => tellPage("app:loot-closed", { url }));
  w.on("closed", () => { stopWatch(); if (lootWin === w) { lootWin = null; tellPage("app:loot-closed", { url }); nextLoot(); } });
  lootWin = w;
  w.loadURL(url).catch(() => {});
}
/* The library lists the game: this window is done. Closing it opens the next one in the queue, or brings SpotLootWin back. */
function lootDone(url) {
  const w = lootWin; if (!w || w.isDestroyed()) return;
  try { if (new URL(w.loadingUrl).href !== new URL(String(url)).href) return; } catch (e) { return; }
  setTimeout(() => { if (!w.isDestroyed()) w.close(); }, 1200);
}
function openFromPage(url) {
  if (lootHere() && STORE_PAGE.test(url)) openLoot(url); else openOutside(url);
}

/* Install and Play (games.js): Epic and GOG games downloaded and started by the app itself. */
const gameToPlay = argv => (argv.find(a => /^--play=(epic|gog):[\w.-]{1,120}$/.test(a)) || "").slice(7);
function makeGames() {
  const dir = path.join(app.getPath("userData"), "games"), net = u => electron.net.fetch(u, { signal: AbortSignal.timeout(10 * 60000) });
  games = createGames({ dir, home: app.getPath("home"), spawn, fetch: net, engines: createEngines({ dir: path.join(dir, "engines"), fetch: net }), locale: app.getLocale(),
    signIn: (store, quiet) => storeCode({ BrowserWindow, partition: PARTITION, icon: path.join(bundled(), "icons", "icon-512.png"), store, quiet }),
    library: async () => ((await stores.storage.local.get("library")).library) || {},
    pickFolder: async () => { const r = await dialog.showOpenDialog(win, { title: "Where is the game?", properties: ["openDirectory"] }); return r.canceled ? "" : r.filePaths[0] || ""; },
    shortcut: g => gameShortcut(g), push: s => tellPage("app:games", s), notify: (title, body) => notice(title, body, () => tellPage("app:open", { view: "library" })) });
}
/* A shortcut on the desktop that opens SpotLootWin and starts the game. */
function gameShortcut(g) {
  const name = g.title.replace(/[\\/:*?"<>|\x00-\x1f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80), desk = app.getPath("desktop"), icon = path.join(bundled(), "icons", "icon-512.png");
  if (WIN) shell.writeShortcutLink(path.join(desk, name + ".lnk"), "create", { target: process.execPath, args: "--play=" + g.key, description: "Play " + name, icon: process.execPath, iconIndex: 0 });
  else if (!MAC) fs.writeFileSync(path.join(desk, name + ".desktop"), plat.entry({ exe: plat.linuxExe(), args: ["--play=" + g.key], icon, name }), { mode: 0o755 });
}
function playFromShortcut(argv) {
  const key = gameToPlay(argv); if (!key || !games) return false;
  games.play(key).then(r => { if (!r.ok) { show(); notice("The game did not start", r.msg); } }, () => {}); return true;
}

/* A hidden window in the signed-in store session, for autopilot. Drawn off screen (store pages built in the browser only
   finish when drawn), muted, no downloads; closed when the step ends. */
function storePage(url) {
  return new Promise((resolve, reject) => {
    const w = new BrowserWindow({ show: false, width: 1280, height: 900, skipTaskbar: true,
      webPreferences: { partition: PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false, offscreen: true, backgroundThrottling: false } });
    const wc = w.webContents;
    try { wc.setAudioMuted(true); wc.setFrameRate(4); } catch (e) {}
    wc.setWindowOpenHandler(() => ({ action: "deny" }));
    wc.on("will-navigate", (e, u) => { if (!/^https:/i.test(u)) e.preventDefault(); });
    const page = {
      main: js => w.isDestroyed() ? Promise.reject(new Error("closed")) : wc.executeJavaScript(js, true),
      frames: () => { try { return w.isDestroyed() ? [] : wc.mainFrame.framesInSubtree.filter(f => f !== wc.mainFrame).map(f => ({ url: f.url, run: js => f.executeJavaScript(js, true) })); } catch (e) { return []; } },
      close: () => { if (!w.isDestroyed()) w.destroy(); },
    };
    // A store page that keeps loading still gets looked at after 30 seconds; the step decides what it sees.
    let settled = false;
    const done = ok => { if (settled) return; settled = true; clearTimeout(t); if (ok) resolve(page); else { page.close(); reject(new Error("The store page did not open")); } };
    const t = setTimeout(() => done(!w.isDestroyed() && !!wc.getURL()), 30000);
    wc.loadURL(url).then(() => done(true), () => done(!w.isDestroyed() && !!wc.getURL()));
  });
}

/* Autopilot: off for every store until the user switches it on in the page. See autopilot.js. */
async function startAutopilot() {
  const claims = await import(require("node:url").pathToFileURL(path.join(bundled(), "extension", "claims.js")).href);
  const fetchIn = (u, init) => stores.fetch(u, init);
  autopilot = createAutopilot({
    file: path.join(app.getPath("userData"), "autopilot.json"), version: app.getVersion(),
    paused: async () => { try { const p = JSON.parse(fs.readFileSync(path.join(work(), "autopilot-rules.json"), "utf8")).paused; return p && typeof p === "object" ? p : {}; } catch (e) { return {}; } },
    offers: async () => { try { return JSON.parse(fs.readFileSync(path.join(work(), "feed.json"), "utf8")).offers || []; } catch (e) { return []; } },
    slow: async () => { try { return (JSON.parse(fs.readFileSync(path.join(work(), "collection.json"), "utf8")).offers || []).filter(claims.psAlways).sort((a, b) => (b.pop || 0) - (a.pop || 0)); } catch (e) { return []; } },
    library: async () => ((await stores.storage.local.get("library")).library) || {},
    readLibraries: async keys => storeChecks && storeChecks.readLibraries ? storeChecks.readLibraries(keys.some(k => claimers.switchOf(k) === "PlayStation") ? [...new Set([...keys, "PlayStation", "PlayStation Plus"])] : keys, true) : null,
    claimable: (x, now, lib) => claims.claimable(x, now) || claims.psFree(x, now, lib) || claims.storeFree(x, now), ownedIn: claims.ownedIn,
    steps: { "GOG": () => claimers.gog({ fetch: fetchIn }), "Epic Games": ({ url }) => claimers.epic({ open: storePage, url }),
      "itch.io": ({ url }) => claimers.itch({ open: storePage, url }),
      "PlayStation": async ({ url, title }) => claimers.playstation({ open: storePage, url: claims.psUrl(url, (await stores.storage.local.get("library")).library), title, same: (a, b) => !!claims.psKey(a) && claims.psKey(a) === claims.psKey(b) }),
      ...Object.fromEntries(["Steam", "IndieGala", "Stove", "Meta", "Xbox"].map(store => [store, ({ url }) => claimers.button.step({ store, open: storePage, url })])),
      "Epic Games:ai": aiHelp({ ai, open: storePage, store: "Epic Games" }), "itch.io:ai": aiHelp({ ai, open: storePage, store: "itch.io" }),
      "Epic Games:batch": ({ items }) => claimers.epicBatch({ open: storePage, items }) },
    push: s => { tellPage("app:autopilot", s); trayMenu(); },
    notify: report => {
      const got = report.items.filter(x => x.r === "looted"), you = report.items.filter(x => x.r === "needs-you" || x.r === "signed-out" || x.r === "paused" || x.r === "failed");
      // Hand what needs a person to the phone too (through the shared account file, once Google sign-in is set up):
      // it can open the same checkout, already signed in, and the person answers the store's check there.
      if (account) account.handOver(you.filter(x => x.r === "needs-you").map(x => ({ id: x.id, t: x.t, s: x.s, why: x.note || "" }))).catch(() => {});
      if (!electron.Notification || !electron.Notification.isSupported()) return;
      const n = new electron.Notification({ title: got.length ? "Looted: " + got.map(x => x.t).slice(0, 2).join(", ") + (got.length > 2 ? " and " + (got.length - 2) + " more" : "") : you.length + (you.length === 1 ? " free game needs you" : " free games need you"),
        body: (got.length && you.length ? you.length + " more need you. " : "") + (you.length ? (lootHere() && claimers.handOffUrls(report.items).length ? "Click to finish: the store opens signed in, at the step only you can do." : you.some(x => x.r === "signed-out") ? "Click to sign in again, then the next run loots it." : "Open the loot report to finish them with one tap.") : "Confirmed in your store accounts."), icon: path.join(bundled(), "icons", "icon-512.png") });
      // A click takes you straight to what only you can do: the checkout with the captcha, in the signed-in window.
      // The loot report stays open behind it, and closing the window checks your library again.
      const pages = lootHere() ? claimers.handOffUrls(report.items) : [];
      // A store that signed you out: the click starts its sign-in (as Start does), so the next run
      // can loot there again.
      const signIn = [...new Set(report.items.filter(x => x.r === "signed-out").map(x => x.s))];
      n.on("click", () => { show(); tellPage("app:open", { view: "run" }); for (const u of pages) if (STORE_PAGE.test(u)) openLoot(u);
        if (signIn.length && stores) connectStores({ fgr: "connect", keys: signIn }).then(() => watchSignIn(signIn)).catch(() => {}); });
      n.show();
    },
  });
  autopilot.schedule();
}

/* After a sign-in started from a notification: look every 30 seconds, for up to 15 minutes, and as soon as a store
   is signed in, autopilot loots what it could not before. */
function watchSignIn(keys) {
  let left = [...keys], tries = 0;
  const t = setInterval(async () => {
    tries++;
    try {
      const status = ((await stores.ask({ fgr: "status" })) || {}).status || {};
      for (const k of left.filter(k => status[k] && status[k].state === "in")) { left = left.filter(x => x !== k); if (autopilot) autopilot.signedIn(k).catch(() => {}); }
    } catch (e) {}
    if (!left.length || tries >= 30) clearInterval(t);
  }, 30000);
  if (t.unref) t.unref();
}

/* One look for every message the app shows on its own: a Windows notification with the sharp 512 px icon
   (the old tray balloon stretched the 16 px tray icon). Falls back to the balloon, with the big icon, where
   Windows notifications are off. */
function notice(title, body, onClick) {
  const icon = path.join(bundled(), "icons", "icon-512.png");
  if (electron.Notification && electron.Notification.isSupported()) {
    const n = new electron.Notification({ title, body, icon, silent: true });
    n.on("click", () => { show(); if (onClick) onClick(); });
    n.show(); return;
  }
  if (tray) tray.displayBalloon({ title, content: body, icon: nativeImage.createFromPath(icon), largeIcon: true, noSound: true });
}

function openOutside(url) {
  if (OUTSIDE.test(url)) shell.openExternal(url).catch(() => {});
}

function createWindow() {
  win = new BrowserWindow({
    width: 1400, height: 900, minWidth: 900, minHeight: 600, show: !SMOKE && !HIDDEN, backgroundColor: "#0b0c10", fullscreen: GAME_MODE && !SMOKE,
    title: "SpotLootWin", icon: path.join(bundled(), "icons", "icon-512.png"), autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, preload: path.join(__dirname, "preload.js") }
  });
  win.setMenu(null);
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(appUrl)) return { action: "allow" };
    openFromPage(url); return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => { if (!url.startsWith(appUrl)) { e.preventDefault(); openFromPage(url); } });
  win.on("close", e => {
    if (quitting || SMOKE) return;
    if (GAME_MODE) { quitting = true; app.quit(); return; }   // no tray there to come back from
    e.preventDefault(); win.hide();
    // Said once ever, not every time the window closes.
    const mark = path.join(app.getPath("userData"), "tray-hint-shown");
    if (tray && !toldTray && !fs.existsSync(mark)) { toldTray = true; try { fs.writeFileSync(mark, new Date().toISOString()); } catch (x) {}
      notice("SpotLootWin keeps watching for free games", MAC ? "Its icon stays in the menu bar. Click it to open SpotLootWin or to quit." : "It's in the tray by the clock. Click its icon to open it, or right-click it to quit."); }
  });
  return win.loadURL(appUrl + (GAME_MODE && !SMOKE ? "#big" : ""));
}

function show() { if (!win) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); }

function createTray() {
  // Sharp at every screen scale: 16 px plus 24 and 32 px versions that Windows picks on high-DPI screens.
  const big = nativeImage.createFromPath(path.join(bundled(), "icons", "icon-192.png")), trayIcon = nativeImage.createEmpty();
  for (const [scaleFactor, px] of [[1, 16], [1.5, 24], [2, 32]]) trayIcon.addRepresentation({ scaleFactor, buffer: big.resize({ width: px, height: px, quality: "best" }).toPNG() });
  tray = new Tray(trayIcon.isEmpty() ? big.resize({ width: 16, height: 16 }) : trayIcon);
  tray.setToolTip("SpotLootWin " + app.getVersion());
  trayMenu();
  if (!MAC) tray.on("click", show);                  // on a Mac a click opens the menu
}

/* The tray menu, from the design's "Lite" board: what SpotLootWin is doing first, then the few things you do from
   the tray, then settings. Rebuilt whenever autopilot reports, so the status line stays true. */
function trayMenu() {
  if (!tray) return;
  const st = autopilot ? autopilot.state() : null, on = st ? Object.keys(st.on).filter(k => st.on[k]) : [];
  const hhmm = t => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const last = st && st.runs && st.runs[0], need = last ? last.items.filter(x => ["needs-you", "signed-out", "paused"].includes(x.r)).length : 0;
  const status = !on.length ? "Watching for free games" : st.pauseUntil ? "Autopilot paused until " + new Date(st.pauseUntil).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" })
    : "Watching · loots on sight" + (st.daily ? " · catch-up " + hhmm(st.daily) : "");
  const openRun = () => { show(); tellPage("app:open", { view: "run" }); };
  tray.setToolTip("SpotLootWin " + app.getVersion() + "\n" + status);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "SpotLootWin", enabled: false },
    { label: status, enabled: false },
    ...(need ? [{ label: need + (need === 1 ? " game needs" : " games need") + " one tap · Open", click: openRun }] : []),
    { type: "separator" },
    { label: "Open SpotLootWin", click: show },
    ...(on.length ? [{ label: "Loot now", click: () => { if (autopilot) autopilot.run("manual"); } }] : [{ label: "Free games now", click: openRun }]),
    { label: "This week's summary", click: () => weeklySummary(true) },
    ...(on.length ? [st.pauseUntil ? { label: "Resume autopilot", click: () => autopilot.pauseFor(0) } : { label: "Pause autopilot for 24 h", click: () => autopilot.pauseFor(24 * 36e5) }] : []),
    { type: "separator" },
    { label: "Settings", submenu: [
      { label: "Sign in to stores through Chrome (needs the add-on)", type: "checkbox", checked: throughChrome(), click: item => { setPrefs({ chromeSignIn: item.checked }); } },
      { label: "Copy the set-up for an AI assistant", click: () => { electron.clipboard.writeText(plat.assistantSetup({ exe: WIN || MAC ? process.execPath : plat.linuxExe(), folder: work() }));
        notice("Copied", "Paste it into your assistant's MCP settings. It can then read the free games and your library, and nothing else."); } },
      ...(menuEntry ? [{ label: "Add SpotLootWin to Steam", click: addSelfToSteam }] : []),
      { label: WIN ? "Start with Windows (in the tray)" : "Start when I sign in (in the background)", type: "checkbox", checked: !!bg && bg.isOn(), click: item => { if (bg) item.checked = bg.set(item.checked); } },
      { label: "Check for a new version", click: () => { show(); checkUpdates(true); } },
    ] },
    { label: "Quit", click: () => { quitting = true; app.quit(); } }
  ]));
}

/* Steam Deck: SpotLootWin in the Steam library, so it opens in Game Mode too. */
function addSelfToSteam() {
  plat.addToSteam({ file: menuEntry, openLink: u => shell.openExternal(u), run: (file, args) => new Promise((ok, no) => execFile(file, args, { timeout: 15000 }, e => e ? no(e) : ok())) })
    .then(() => notice("SpotLootWin is on its way to Steam", "Steam shows it in your library under Non-Steam. Open it from there in Game Mode."),
      () => notice("Steam did not answer", "Open Steam first, then choose Add SpotLootWin to Steam again."));
}

/* The Sunday summary (digest.js): a notification on Sunday evening, or from the tray at any time. */
function weeklySummary(asked) {
  const mark = path.join(app.getPath("userData"), "digest.json"), now = Date.now();
  let lastAt = 0; try { lastAt = JSON.parse(fs.readFileSync(mark, "utf8")).at || 0; } catch (e) {}
  if (!asked && !digest.due(now, lastAt)) return;
  let offers = []; try { offers = JSON.parse(fs.readFileSync(path.join(work(), "feed.json"), "utf8")).offers || []; } catch (e) {}
  const runs = autopilot ? autopilot._data().runs : [], t = digest.text(digest.summary({ offers, runs, now }));
  if (!asked) try { fs.writeFileSync(mark, JSON.stringify({ at: now })); } catch (e) {}
  notice(t.title, t.body, () => tellPage("app:open", { view: "run" }));
}

/* Passwords: SpotLootWin keeps none. Versions up to 0.1.21 could, when asked to; whatever they saved is deleted at
   start. In a sign-in window a button opens the user's own passwords in Chrome (signin-bar.html), and every store window
   has a right-click menu to paste with. */
const CHROME_PASSWORDS = "https://passwords.google.com/";    // Chrome does not let another program open its chrome:// pages
function chromePasswords() {
  const chrome = chromePath();
  if (!chrome) return void shell.openExternal(CHROME_PASSWORDS).catch(() => {});
  try { spawn(chrome, [CHROME_PASSWORDS], { detached: true, stdio: "ignore" }).on("error", () => {}).unref(); } catch (e) {}
}
function signInHelp() {
  for (const f of ["sign-ins.json", "sign-ins.json.new"]) { try { fs.rmSync(path.join(app.getPath("userData"), f), { force: true }); } catch (e) {} }
  app.on("web-contents-created", (e, wc) => wc.on("context-menu", (ev, m) => {
    if (wc.session !== stores.session || !(m.isEditable || m.selectionText)) return;
    Menu.buildFromTemplate(m.isEditable ? [{ role: "cut" }, { role: "copy" }, { role: "paste" }] : [{ role: "copy" }]).popup({ window: BrowserWindow.fromWebContents(wc) || undefined });
  }));
  // Google turns its sign-in away inside apps. The sign-in windows say so in their bar (store-host.js); in the other
  // store windows (a game's page, a downloader's sign-in) a message does, instead of Google's dead end.
  let told = 0;
  app.on("web-contents-created", (e, wc) => {
    let from = "";                                     // the store's page before Google's
    wc.on("did-navigate", (ev, url) => { if (!stores.isGoogle(url)) from = url; });
    const stop = (ev, url, inPlace, isMain) => {
      if (isMain === false || !stores.isGoogle(url) || wc.session !== stores.session || stores.isSignIn(wc)) return;
      ev.preventDefault();
      const w = BrowserWindow.fromWebContents(wc), opener = wc.opener && wc.opener.url, t = stores.googleWords(from && from !== "about:blank" ? from : opener || "");
      if (Date.now() - told > 3000) { told = Date.now(); dialog.showMessageBox({ type: "info", message: t.title, detail: t.text }).catch(() => {}); }
      if (w && (!from || from === "about:blank")) w.close();   // an empty pop-up made only for Google
    };
    wc.on("will-navigate", stop); wc.on("will-redirect", stop);
  });
}

/* App updates from GitHub Releases. The page's Update button, the tray menu and a check every 6 hours all come here.
   The page is told each step (checking, newest, downloading, ready, error), so the button always answers. */
let updater = null, updState = { state: "idle", version: "", current: "", percent: 0, msg: "" };
function tellPage(channel, data) { if (win && !win.isDestroyed()) win.webContents.send(channel, data); }
function setUpd(next) { updState = { ...updState, ...next, current: app.getVersion() }; tellPage("app:update-status", updState); return updState; }
function getUpdater() {
  if (updater || !app.isPackaged) return updater;
  try {
    const { autoUpdater } = require("electron-updater");
    autoUpdater.allowPrerelease = true;            // releases are marked "pre-release" until the installer is signed
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    const log = path.join(app.getPath("userData"), "update-log.txt");
    const write = (lvl, a) => { try { fs.appendFileSync(log, new Date().toISOString() + " " + lvl + " " + a.map(String).join(" ").slice(0, 600) + "\n"); } catch (e) {} };
    autoUpdater.logger = { info: (...a) => write("info", a), warn: (...a) => write("warn", a), error: (...a) => write("error", a), debug: () => {} };
    autoUpdater.on("checking-for-update", () => setUpd({ state: "checking", msg: "" }));
    autoUpdater.on("update-not-available", () => setUpd({ state: "newest", version: app.getVersion(), msg: "" }));
    autoUpdater.on("update-available", i => setUpd({ state: "downloading", version: i && i.version || "", percent: 0, msg: "" }));
    autoUpdater.on("download-progress", p => setUpd({ state: "downloading", percent: Math.round(p && p.percent || 0) }));
    autoUpdater.on("update-downloaded", i => {
      setUpd({ state: "ready", version: i && i.version || updState.version, percent: 100, msg: "" });
      notice("SpotLootWin " + updState.version + " is ready", "Restart SpotLootWin to use it, or it installs by itself when you quit.");
    });
    autoUpdater.on("error", e => setUpd({ state: "error", msg: friendly(e) }));
    updater = autoUpdater;
  } catch (e) { /* updater missing: nothing to do */ }
  return updater;
}
function friendly(e) {
  const m = String(e && e.message || e || "");
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|net::ERR/i.test(m)) return "No connection to GitHub just now. Try again in a minute.";
  // The newest release is still being built (its files come about 5 minutes after it is published): say so plainly.
  const tag = (m.match(/releases\/download\/(v[\d.]+)\//) || [])[1];
  if (/Cannot find latest|404/i.test(m) && tag) return "SpotLootWin " + tag.slice(1) + " is still being prepared on GitHub. Try Update again in a few minutes.";
  if (/404|Cannot find latest|No published versions/i.test(m)) return "GitHub has no SpotLootWin release this app can install yet.";
  return m.split("\n")[0].slice(0, 200) || "The update check did not work.";
}
/* An app without a paid Apple certificate may not replace itself on a Mac, so there it says a new version is out and
   opens its download page when asked. */
async function macUpdate() {
  setUpd({ state: "checking", msg: "", page: "" });
  try {
    const r = await fetch("https://api.github.com/repos/SpotLootWin/spotlootwin/releases?per_page=20", { headers: { accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error("GitHub answered " + r.status);
    const best = plat.newestRelease(await r.json(), app.getVersion(), /\.dmg$/);
    return best ? setUpd({ state: "off", version: best.version, page: best.url, msg: "SpotLootWin " + best.version + " is out. Download it from its GitHub page and drag it over the old one" }) : setUpd({ state: "newest", version: app.getVersion() });
  } catch (e) { return setUpd({ state: "error", msg: friendly(e) }); }
}
async function checkUpdates(asked) {
  if (MAC && app.isPackaged) { const s = await macUpdate(); if (asked && s.page) openOutside(s.page); return s; }
  const u = getUpdater();
  if (!u) return setUpd({ state: "off", msg: app.isPackaged ? "The updater is missing from this copy." : "Updates only work in the installed app." });
  if (updState.state === "downloading" || updState.state === "ready") return updState;   // already on its way
  try { await u.checkForUpdates(); } catch (e) { setUpd({ state: "error", msg: friendly(e) }); }
  if (asked && updState.state === "newest") notice("SpotLootWin is up to date", "You have the newest version, " + app.getVersion() + ".");
  if (asked && updState.state === "error") notice("The update check did not work", updState.msg);
  return updState;
}
function installUpdate() { if (updater && updState.state === "ready") { quitting = true; if (autopilot) autopilot.stop(); if (games) games.stop(); if (stores) stores.stop(); stopHelper(); updater.quitAndInstall(false, true); } }

/* --smoke-test: start everything, load the page, check it, quit. Used by the release job on GitHub's Windows machines.
   It also checks the store checks: the page found them (the page's own "ext" record says inApp), and a hidden and an
   offscreen reader window each read the app's page without ever being shown, and were closed again. */
async function smoke() {
  const t = await win.webContents.executeJavaScript("new Promise(r => setTimeout(() => r({ title: document.title, text: document.body.innerText.length, inApp: typeof ext !== 'undefined' && !!ext && ext.inApp === true }), 5000))");
  let s = {};
  try { s = await stores.selfTest(); } catch (e) { s = { error: String(e && e.message || e) }; }
  const read = k => s[k] && /SpotLootWin/.test(s[k].title) && !s[k].shown;
  // Autopilot loads (its store steps and the claim rules from the Connector), and is off for every store on a new install.
  let ap = null;
  try { await startAutopilot(); const st = autopilot.state(); ap = { can: st.can, on: Object.keys(st.on).length }; autopilot.stop(); } catch (e) { ap = { error: String(e && e.message || e) }; }
  t.startMs = shownAt - STARTED;
  const ok = t.startMs > 0 && t.startMs < START_LIMIT_MS && /SpotLootWin/.test(t.title) && t.text > 200 && t.inApp && read("hidden") && read("offscreen") && s.left === 0 && !!ap && Array.isArray(ap.can) && ap.can.length > 0 && ap.on === 0 && BrowserWindow.getAllWindows().filter(w => w.isVisible()).length === 0;
  console.log("smoke test: " + (ok ? "passed" : "FAILED") + " " + JSON.stringify(t) + " stores " + JSON.stringify(s) + " autopilot " + JSON.stringify(ap) + " at " + appUrl);
  quitting = true; if (stores) stores.stop(); stopHelper(); app.exit(ok ? 0 : 1);
}

if (!app.requestSingleInstanceLock()) { app.quit(); }
else {
  app.on("second-instance", (e, argv) => { if (!playFromShortcut(argv)) show(); });
  app.setAppUserModelId("io.github.spotlootwin");   // needed for Windows notifications
  app.whenReady().then(async () => {
    try {
      HIDDEN = !SMOKE && background.startedHidden(process.argv, app.getLoginItemSettings({ args: [background.HIDDEN_ARG] }));
      syncFiles();
      await startHelper();
      await startStores();
      startAccount();
      startAi();
      // Ready before the window: the page asks for their state once, as soon as it loads.
      saves = createSaves({ file: path.join(app.getPath("userData"), "saves.json"), push: s => tellPage("app:saves", s),
        run: (exe, args, opts) => new Promise((resolve, reject) => execFile(exe, args, opts, (err, stdout, stderr) => err ? reject(Object.assign(err, { stdout, stderr })) : resolve({ stdout, stderr }))) });
      makeGames();
      appIpc();
      await createWindow();
      shownAt = Date.now();
      if (SMOKE) return smoke();
      // Linux: an entry in the menu (an AppImage installs none), and start-at-sign-in as a file (Electron has no call for it).
      let login = app;
      if (process.platform === "linux" && app.isPackaged) try {
        const home = app.getPath("home"), exe = plat.linuxExe(), icon = path.join(bundled(), "icons", "icon-512.png");
        menuEntry = plat.linuxMenu({ home, exe, iconFrom: icon }); login = plat.linuxLogin({ home, exe, icon: plat.APP_ID });
      } catch (e) { console.error("menu entry not written: " + (e && e.message || e)); }
      bg = background.createBackground({ app: login, packaged: app.isPackaged, file: path.join(app.getPath("userData"), "background.json") });
      if (!GAME_MODE) createTray();
      if (bg.firstTime && app.isPackaged && !GAME_MODE) notice(WIN ? "SpotLootWin starts with Windows" : "SpotLootWin starts when you sign in", "It waits in the tray and looks for free games in the background. To stop that, right-click its tray icon and untick " + (WIN ? "Start with Windows." : "Start when I sign in, under Settings."));
      saves.schedule();
      games.start(); playFromShortcut(process.argv);
      await startAutopilot().catch(e => console.error("autopilot did not start: " + String(e && e.message || e)));
      trayMenu();
      // Sunday summary: looked for twice an hour, and two minutes after start for a PC that was off on Sunday.
      { const t1 = setTimeout(() => weeklySummary(false), 2 * 60000), t2 = setInterval(() => weeklySummary(false), 30 * 60000); if (t1.unref) t1.unref(); if (t2.unref) t2.unref(); }
      refreshLists();
      setInterval(refreshLists, background.REFRESH_MS);
      // And at the moments new free games come out, in US time (release-times.js).
      releases = createReleaseWatch({ look: refreshLists, upcoming: () => { try { return JSON.parse(fs.readFileSync(path.join(work(), "feed.json"), "utf8")).upcoming || []; } catch (e) { return []; } } });
      // After sleep: fresh lists, the daily catch-up if it was missed, and a new-version check.
      background.onWake(electron.powerMonitor, () => { refreshLists(); if (autopilot) autopilot.schedule(); checkUpdates(false); });
      setTimeout(() => checkUpdates(false), 15000);
      setInterval(() => checkUpdates(false), 6 * 3600 * 1000);
    } catch (e) {
      console.error(String(e && e.message || e));
      if (!SMOKE) dialog.showErrorBox("SpotLootWin could not start", String(e && e.message || e));
      if (stores) stores.stop(); stopHelper(); app.exit(1);
    }
  });
  app.on("before-quit", () => { quitting = true; if (releases) releases.stop(); if (autopilot) autopilot.stop(); if (saves) saves.stop(); if (games) games.stop(); if (viaChrome) viaChrome.stop(); if (stores) stores.stop(); stopHelper(); });
  app.on("activate", show);                          // a click on the Dock icon (Mac)
  app.on("window-all-closed", () => { /* stays in the tray */ });
}
