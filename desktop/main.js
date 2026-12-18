// SpotLootWin for Windows: one window around the same page the web version uses.
// It starts the PC helper (serve.ps1) hidden, shows the page in its own window, keeps the free-games list fresh,
// sits in the tray so new-game messages keep coming, and installs new versions from GitHub Releases.
// It also checks the store sign-ins and reads the store libraries itself, in a hidden browser of its own (store-host.js),
// so the Chrome Connector is no longer needed for that. Nothing here reads or stores a password.
"use strict";
const electron = require("electron");
const { app, BrowserWindow, Tray, Menu, shell, nativeImage, dialog, ipcMain } = electron;
const { spawn, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { createStoreHost } = require("./store-host.js");
const { createAccount } = require("./account-sync.js");

const SMOKE = process.argv.includes("--smoke-test");
const LIVE = ["feed.json", "feed.xml", "free-games.ics", "collection.json", "releases.json", "links.json"];
// Links the page may open outside the app: web pages in the normal browser, and the game launchers' own links.
const OUTSIDE = /^(https?|steam|com\.epicgames\.launcher|goggalaxy|uplay|ubisoft|origin2?|eadesktop|heroic|playnite|battlenet|itch|amazon-games|ms-windows-store|xbox|msxbox|obs):/i;

let win = null, tray = null, helper = null, appUrl = "", quitting = false, toldTray = false, stores = null;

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
    if (LIVE.includes(name) && !fresh && fs.existsSync(target)) continue;
    fs.cpSync(path.join(from, name), target, { recursive: true, force: true });
  }
  fs.writeFileSync(mark, app.getVersion());
}

/* Start the PC helper hidden and wait for the address it serves. */
function startHelper() {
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
  if (helper && helper.pid && !helper.killed) {
    try { execFileSync("taskkill", ["/pid", String(helper.pid), "/t", "/f"], { windowsHide: true, stdio: "ignore", timeout: 10000 }); } catch (e) { try { helper.kill(); } catch (x) {} }
  }
}

/* Keep the free-games lists fresh from the project's GitHub home (public files only, no sign-in). */
async function refreshLists() {
  let repo = "";
  try { repo = JSON.parse(fs.readFileSync(path.join(work(), "project.json"), "utf8")).repo; } catch (e) { return; }
  if (!/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(repo || "")) return;
  for (const name of LIVE) {
    try {
      const r = await fetch(`https://raw.githubusercontent.com/${repo}/main/${name}`, { cache: "no-store" });
      if (!r.ok) continue;
      const text = await r.text();
      if (name.endsWith(".json")) JSON.parse(text);   // never replace a good list with a broken one
      else if (text.length < 20) continue;
      const target = path.join(work(), name), tmp = target + ".new";
      fs.writeFileSync(tmp, text); fs.renameSync(tmp, target);
    } catch (e) { /* offline or not public yet: keep the list we have */ }
  }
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
  const account = createAccount({
    dir: app.getPath("userData"), client, deviceName: os.hostname() || "PC",
    open: url => shell.openExternal(url),
    protect: s => enc ? safeStorage.encryptString(s).toString("base64") : s,
    unprotect: s => enc ? safeStorage.decryptString(Buffer.from(s, "base64")) : s,
  });
  ipcMain.handle("account:ask", (e, m) => fromApp(e) && !SMOKE ? account.ask(m) : null);
}

/* The store checks: the Connector's own code, run in the app's hidden browser. Only the app's own page may ask it things. */
async function startStores() {
  stores = createStoreHost({ electron, dataFile: path.join(app.getPath("userData"), "store-checks.json"), extensionDir: path.join(bundled(), "extension"),
    appUrl: () => appUrl, appWindow: () => win, icon: path.join(bundled(), "icons", "icon-512.png"), quiet: SMOKE });
  let ready = false;
  ipcMain.handle("store-host:hello", e => ready && fromApp(e) ? { version: stores.chrome.runtime.getManifest().version } : null);
  ipcMain.handle("store-host:ask", (e, m) => ready && fromApp(e) && m && typeof m.fgr === "string" && !SMOKE ? stores.ask(m) : null);
  // If the store checks cannot start, the rest of the app still does; the page then shows them as not set up.
  try { await stores.start(); ready = true; } catch (e) { console.error("store checks did not start: " + String(e && e.message || e)); }
}

function openOutside(url) {
  if (OUTSIDE.test(url)) shell.openExternal(url).catch(() => {});
}

function createWindow() {
  win = new BrowserWindow({
    width: 1400, height: 900, minWidth: 900, minHeight: 600, show: !SMOKE, backgroundColor: "#0b0c10",
    title: "SpotLootWin", icon: path.join(bundled(), "icons", "icon-512.png"), autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, preload: path.join(__dirname, "preload.js") }
  });
  win.setMenu(null);
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(appUrl)) return { action: "allow" };
    openOutside(url); return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => { if (!url.startsWith(appUrl)) { e.preventDefault(); openOutside(url); } });
  win.on("close", e => {
    if (quitting || SMOKE) return;
    e.preventDefault(); win.hide();
    if (tray && !toldTray) { toldTray = true; tray.displayBalloon({ title: "SpotLootWin is still running", content: "It stays here to tell you about new free games. Right-click this icon to quit." }); }
  });
  return win.loadURL(appUrl);
}

function show() { if (!win) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); }

function createTray() {
  tray = new Tray(nativeImage.createFromPath(path.join(bundled(), "icons", "icon-192.png")).resize({ width: 16, height: 16 }));
  tray.setToolTip("SpotLootWin");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Open SpotLootWin", click: show },
    { label: "Check for a new version", click: () => checkUpdates(true) },
    { type: "separator" },
    { label: "Quit", click: () => { quitting = true; app.quit(); } }
  ]));
  tray.on("click", show);
}

function checkUpdates(asked) {
  if (!app.isPackaged) return;
  try {
    const { autoUpdater } = require("electron-updater");
    autoUpdater.allowPrerelease = true;
    autoUpdater.checkForUpdatesAndNotify().catch(e => { if (asked) dialog.showMessageBox({ message: "Could not check for a new version.", detail: String(e && e.message || e).slice(0, 300) }); });
  } catch (e) { /* updater missing: nothing to do */ }
}

/* --smoke-test: start everything, load the page, check it, quit. Used by the release job on GitHub's Windows machines.
   It also checks the store checks: the page found them (the page's own "ext" record says inApp), and a hidden and an
   offscreen reader window each read the app's page without ever being shown, and were closed again. */
async function smoke() {
  const t = await win.webContents.executeJavaScript("new Promise(r => setTimeout(() => r({ title: document.title, text: document.body.innerText.length, inApp: typeof ext !== 'undefined' && !!ext && ext.inApp === true }), 5000))");
  let s = {};
  try { s = await stores.selfTest(); } catch (e) { s = { error: String(e && e.message || e) }; }
  const read = k => s[k] && /SpotLootWin/.test(s[k].title) && !s[k].shown;
  const ok = /SpotLootWin/.test(t.title) && t.text > 200 && t.inApp && read("hidden") && read("offscreen") && s.left === 0 && BrowserWindow.getAllWindows().filter(w => w.isVisible()).length === 0;
  console.log("smoke test: " + (ok ? "passed" : "FAILED") + " " + JSON.stringify(t) + " stores " + JSON.stringify(s) + " at " + appUrl);
  quitting = true; if (stores) stores.stop(); stopHelper(); app.exit(ok ? 0 : 1);
}

if (!app.requestSingleInstanceLock()) { app.quit(); }
else {
  app.on("second-instance", show);
  app.setAppUserModelId("io.github.spotlootwin");   // needed for Windows notifications
  app.whenReady().then(async () => {
    try {
      syncFiles();
      await startHelper();
      await startStores();
      startAccount();
      await createWindow();
      if (SMOKE) return smoke();
      createTray();
      refreshLists();
      setInterval(refreshLists, 3 * 3600 * 1000);
      setTimeout(() => checkUpdates(false), 15000);
    } catch (e) {
      console.error(String(e && e.message || e));
      if (!SMOKE) dialog.showErrorBox("SpotLootWin could not start", String(e && e.message || e));
      if (stores) stores.stop(); stopHelper(); app.exit(1);
    }
  });
  app.on("before-quit", () => { quitting = true; if (stores) stores.stop(); stopHelper(); });
  app.on("window-all-closed", () => { /* stays in the tray */ });
}
