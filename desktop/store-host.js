// The store checks inside the SpotLootWin app: the same code as the Chrome Connector (extension/background.js), run in
// the app's own hidden browser instead of in the user's Chrome. Nothing opens in Chrome, no window or tab appears while
// stores are checked or libraries are read, and the user signs in to each store once, in a SpotLootWin window.
//
// How: the Connector is written against a few chrome.* calls (storage, cookies, tabs, windows, scripting, alarms).
// This file gives it the same calls, built on Electron:
//  - one persistent browser session ("persist:stores") holds the store sign-ins, separate from the app page;
//  - a "tab" is a hidden window in that session; Xbox, whose page draws only when seen, gets an offscreen window that
//    draws without ever being shown;
//  - "fetch" with credentials goes through that session, so it carries the store sign-ins like the Connector's did;
//  - storage is one JSON file in the app's data folder;
//  - the app window itself plays the part of "the SpotLootWin tab", so the Connector's messages reach the page.
// Signing in happens on each store's own page in a visible SpotLootWin window, one store at a time; the session keeps
// the cookie the store sets. Nothing here reads, keeps or fills in a password: a bar above the store's page (signin-bar.html) says what to do,
// and where the user's own saved passwords are.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const PARTITION = "persist:stores";
const APP_TAB = 1;                                   // the SpotLootWin window, as the Connector sees it
const PICTURES_EVERY = 24 * 60;                      // minutes: picture lookups once a day (the Connector does it every 5 minutes)
const PICTURES_FIRST = 5;                            // minutes after start
const SCRIPT_TIMEOUT = 8000;                         // a page that does not answer a read in time counts as "not yet"
const HOST_ALARMS = { steamNames: true };            // alarms the app runs its own way (see pictures below)
const { WAYS, COVERS, isGoogle, words } = require("./signin-help.js");
const KEEP_DAYS = 30;                                // a sign-in not used for this long is not brought back

/* Storage: chrome.storage.local over one JSON file, written a moment after the last change and when the app quits. */
function createStorage(file) {
  let data = {};
  try { data = JSON.parse(fs.readFileSync(file, "utf8")) || {}; }
  catch (e) { if (fs.existsSync(file)) try { fs.copyFileSync(file, file + ".bad"); } catch (x) {} data = {}; }   // a broken file is kept aside, never lost silently
  let timer = null;
  const clone = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
  const flush = () => {
    clearTimeout(timer); timer = null;
    try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file + ".new", JSON.stringify(data)); fs.renameSync(file + ".new", file); } catch (e) {}
  };
  const later = () => { clearTimeout(timer); timer = setTimeout(flush, 1500); if (timer.unref) timer.unref(); };
  return {
    local: {
      async get(keys) {
        const list = keys == null ? Object.keys(data) : typeof keys === "string" ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
        const out = {}; for (const k of list) if (k in data) out[k] = clone(data[k]); return out;
      },
      async set(obj) { for (const [k, v] of Object.entries(obj || {})) data[k] = clone(v); later(); },
      async remove(keys) { for (const k of [].concat(keys)) delete data[k]; later(); },
    },
    flush, peek: () => data,
  };
}

function listeners() {
  const list = [];
  return { addListener(f) { list.push(f); }, removeListener(f) { const i = list.indexOf(f); if (i >= 0) list.splice(i, 1); }, hasListener: f => list.includes(f), emit: (...a) => list.map(f => { try { return f(...a); } catch (e) { return undefined; } }), list };
}

/* A user agent without "Electron" and the app's name: some stores turn embedded browsers away, and the Connector read
   these pages as plain Chrome. */
function cleanAgent(ua) { return String(ua || "").replace(/\s(?:Electron|spotlootwin[\w-]*|SpotLootWin)\/\S+/gi, "").replace(/\s{2,}/g, " ").trim(); }

/**
 * @param {object} o
 * @param {object} o.electron   the electron module (BrowserWindow, session, shell, dialog, Notification)
 * @param {string} o.dataFile   where the Connector's saved data lives
 * @param {string} o.extensionDir  folder holding the Connector (background.js, claims.js, manifest.json)
 * @param {() => string} o.appUrl   the page's address (http://localhost:PORT/)
 * @param {() => object} o.appWindow  the main SpotLootWin window, or null
 * @param {string} [o.icon]     window icon for sign-in windows
 * @param {boolean} [o.quiet]   start without the first checks (the app's smoke test)
 * @param {{file: string, protect: (s: string) => string, unprotect: (s: string) => string}} [o.keep]  keeps session-only sign-ins over a restart
 * @param {string} [o.signinPreload]  script for store pages and their frames (passkeys)
 * @param {() => void} [o.passwords]   opens the user's saved passwords in their browser
 */
function createStoreHost(o) {
  const { BrowserWindow, WebContentsView, session, shell } = o.electron;
  const ses = session.fromPartition(PARTITION);
  const storage = createStorage(o.dataFile);
  const manifest = JSON.parse(fs.readFileSync(path.join(o.extensionDir, "manifest.json"), "utf8"));
  const ev = { msg: listeners(), installed: listeners(), startup: listeners(), alarm: listeners(), updated: listeners(), removed: listeners(), cookie: listeners(), note: listeners() };
  const tabs = new Map(), windows = new Map(), timers = new Map(), alarms = {};
  let nextTab = 100, nextWin = 10, B = null, pictureTimer = null, stopped = false;
  const signInContents = new WeakSet();               // the visible sign-in windows and the store pop-ups they open
  const signInPrefs = () => ({ partition: PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false,
    ...(o.signinPreload ? { preload: o.signinPreload, nodeIntegrationInSubFrames: true } : {}) });
  const popupPrefs = () => { const p = signInPrefs(); delete p.partition; return p; };   // a pop-up keeps its opener's session
  /* What a sign-in window tells the user (signin-help.js, shown in signin-bar.html above the store's page). */
  const say = (t, step) => {
    if (!t || !t.bw || t.bw.isDestroyed()) return;
    if (step) t.step = step;
    const g = windows.get(t.windowId) || {}, waiting = [...tabs.values()].filter(x => x.windowId === t.windowId && !x.shown).length;
    t.bw.webContents.send("signin:say", words(t.store, t.step || "start", g.shown || 1, (g.shown || 1) + waiting));
  };
  /* Google's sign-in is turned away inside apps: it is never opened. Pressing a store's Google button goes straight to
     the store's other way in, with the bar saying why; a store without a page for it only gets the words. */
  const usedGoogle = t => { if (t.view) signInDo.way(t, "google").catch(() => {}); };
  const noGoogle = (wc, t, popup) => {
    const stop = (e, url, inPlace, isMain) => { if (isMain === false || !isGoogle(url)) return; e.preventDefault(); if (popup) popup.close(); usedGoogle(t); };
    wc.on("will-navigate", stop); wc.on("will-redirect", stop);
    // a page that got there another way
    wc.on("did-navigate", (e, url) => { if (!isGoogle(url)) return; if (popup) popup.close(); else if (t.bw) load(t, signInPage(t)); usedGoogle(t); });
  };
  const signInPage = t => t.login || t.url;
  /* A store's own sign-in pop-up (for example "Sign in with Steam" on Epic): a SpotLootWin window in the same session,
     and the same rules for its own pop-ups. */
  const popupRules = (wc, t) => {
    wc.setWindowOpenHandler(({ url }) => {
      if (isGoogle(url)) { usedGoogle(t); return { action: "deny" }; }
      // some stores open an empty window first and send it on afterwards
      return /^https:\/\/|^about:blank$|^$/i.test(url) ? { action: "allow", overrideBrowserWindowOptions: { autoHideMenuBar: true, icon: o.icon, width: 520, height: 760, webPreferences: popupPrefs() } } : { action: "deny" };
    });
    if (wc.on) wc.on("did-create-window", child => { if (child && child.webContents) { signInContents.add(child.webContents); noGoogle(child.webContents, t, child); popupRules(child.webContents, t); } });
  };
  const signInTab = bar => [...tabs.values()].find(t => t.view && t.bw && !t.bw.isDestroyed() && t.bw.webContents === bar) || null;
  const page = t => (t.view || t.bw).webContents;       // the store's page: a sign-in window shows it below the bar
  /* The bar's buttons. Each opens or presses the store's own page or link; nothing is typed for the user. */
  const signInDo = {
    ready: t => say(t),
    async way(t, step = "way") {
      const w = WAYS[t.store];
      if (!w || !w.go) return say(t, step === "google" ? step : t.step === "way" ? "start" : "way");
      const run = t.run = (t.run || 0) + 1;            // a newer press takes over
      say(t, step);
      if (step === "google") await new Promise(r => setImmediate(r));    // let the stopped page load end first
      if (w.url) return load(t, w.url);
      const press = () => page(t).executeJavaScript("(() => { const e = document.querySelector(" + JSON.stringify(w.press) + "); if (!e) return false; e.click(); return true; })()").catch(() => false);
      if (await press()) return;
      load(t, signInPage(t));                          // the link is on the store's sign-in page: go there first
      for (let i = 0; i < 20; i++) { await new Promise(r => setTimeout(r, 500)); if (!tabs.has(t.id) || t.run !== run) return; if (!t.loading && await press()) return; }
    },
    back(t) { t.run = (t.run || 0) + 1; say(t, "start"); load(t, signInPage(t)); },
    skip(t) { closeTab(t, false); },
    chrome() { if (o.passwords) o.passwords(); },
  };

  /* The session that holds the sign-ins: plain Chrome to the stores, no permissions, no downloads. */
  try { ses.setUserAgent(cleanAgent(ses.getUserAgent ? ses.getUserAgent() : "")); } catch (e) {}
  try { ses.setPermissionRequestHandler((wc, perm, cb) => cb(false)); ses.setPermissionCheckHandler(() => false); } catch (e) {}
  try { ses.on("will-download", e => e.preventDefault()); } catch (e) {}
  try { ses.cookies.on("changed", (e, cookie, cause, removed) => ev.cookie.emit({ cookie, cause, removed })); } catch (e) {}

  const appTab = () => { const w = o.appWindow(); if (!w || w.isDestroyed()) return null; return { id: APP_TAB, windowId: 1, url: w.webContents.getURL() || o.appUrl(), active: true, status: "complete" }; };
  const tabInfo = t => {
    const url = t.bw && !t.bw.isDestroyed() ? page(t).getURL() : "";
    // As in Chrome: url is the page that is showing, pendingUrl the one still on its way.
    return { id: t.id, windowId: t.windowId, url: t.bw ? (url === "about:blank" && t.pending ? "" : url) : t.url, pendingUrl: t.pending || "", active: !!t.shown, status: t.loading ? "loading" : "complete" };
  };

  /* A hidden window for reading a store page, or a visible one for signing in. */
  function makeWindow(t, group) {
    const signIn = group.kind === "signin";
    let room = 900; try { room = o.electron.screen.getPrimaryDisplay().workAreaSize.height; } catch (e) {}
    const bw = new BrowserWindow({
      show: false, width: signIn ? group.width || 520 : 1280, height: signIn ? Math.min((group.height || 760) + 100, room) : 900, skipTaskbar: !signIn,
      autoHideMenuBar: true, title: "SpotLootWin: sign in", icon: o.icon,
      webPreferences: signIn ? { sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false, preload: path.join(__dirname, "signin-bar.js") } : { partition: PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false,
        backgroundThrottling: false, offscreen: group.kind === "offscreen",
        // the same script, which in a reader only keeps store pages from asking for a passkey (see signin-preload.js)
        ...(o.signinPreload ? { preload: o.signinPreload, nodeIntegrationInSubFrames: true } : {}) }
    });
    let wc = bw.webContents;
    if (signIn) {
      // The window itself holds only the bar; the store's page is a view of its own below it.
      t.view = new WebContentsView({ webPreferences: { ...signInPrefs(), backgroundThrottling: false } });
      wc = t.view.webContents; t.barHeight = 96;
      const fit = () => { if (bw.isDestroyed()) return; const [w, h] = bw.getContentSize(); t.view.setBounds({ x: 0, y: t.barHeight, width: w, height: Math.max(0, h - t.barHeight) }); };
      t.fit = fit; bw.contentView.addChildView(t.view); fit(); bw.on("resize", fit);
      bw.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      bw.webContents.on("will-navigate", e => e.preventDefault());
      bw.on("focus", () => { if (!wc.isDestroyed()) wc.focus(); });          // typing goes to the store's page
      bw.webContents.on("page-title-updated", e => e.preventDefault());
      bw.loadFile(path.join(__dirname, "signin-bar.html")).catch(() => {});
      wc.once("destroyed", () => { if (!bw.isDestroyed()) bw.close(); });   // a page that closes itself closes its window
    }
    try { wc.setAudioMuted(true); } catch (e) {}
    if (group.kind === "offscreen") { try { wc.setFrameRate(4); } catch (e) {} }        // draws (so the page renders its list), but slowly
    // Readers never open more windows. On a sign-in page, the store's own sign-in pop-ups open as
    // SpotLootWin windows in the same session (popupRules); app links such as steam:// are not followed.
    if (signIn) {
      signInContents.add(wc); popupRules(wc, t); noGoogle(wc, t);
      if (COVERS[t.store]) wc.on("dom-ready", () => { wc.insertCSS(COVERS[t.store]).catch(() => {}); });
    } else wc.setWindowOpenHandler(() => ({ action: "deny" }));
    wc.on("will-navigate", (e, url) => { if (!/^https?:|^about:blank$/i.test(url)) e.preventDefault(); });
    const done = () => { t.loading = false; t.loaded = true; t.pending = ""; ev.updated.emit(t.id, { status: "complete" }, tabInfo(t)); };
    wc.on("did-start-loading", () => { t.loading = true; });
    wc.on("did-finish-load", done);
    wc.on("did-fail-load", (e, code, desc, url, isMain) => { if (isMain !== false && code !== -3) done(); });   // -3: replaced by another navigation
    wc.on("did-navigate-in-page", (e, url, isMain) => { if (isMain !== false) done(); });
    wc.on("did-navigate", () => { t.pending = ""; });
    if (signIn) {
      wc.on("page-title-updated", (e, title) => { e.preventDefault(); bw.setTitle("Sign in · " + String(title || "").slice(0, 80) + " · SpotLootWin"); });
      bw.on("closed", () => { if (!wc.isDestroyed()) wc.close(); if (tabs.has(t.id)) closeTab(t, true); });
    }
    return bw;
  }

  function load(t, url) {
    t.url = url; t.pending = url; t.loading = true;
    if (!t.bw) return;
    page(t).loadURL(url).catch(() => {});     // redirects and stopped loads reject; the events above say how it went
  }

  /* A sign-in group shows one store at a time; the next appears when the one before closes. */
  function showNext(group) {
    if (group.kind !== "signin" || stopped) return;
    if ([...tabs.values()].some(t => t.windowId === group.id && t.shown)) return;
    const t = [...tabs.values()].find(x => x.windowId === group.id && !x.shown);
    if (!t) { windows.delete(group.id); return; }
    t.shown = true; group.shown = (group.shown || 0) + 1;
    if (!t.store) { t.login = t.url; t.store = ((B && B.STORES || []).find(s => s.login === t.url) || {}).key || ""; }
    if (!t.bw) { t.bw = makeWindow(t, group); load(t, t.url); }
    t.bw.show(); t.bw.focus();
  }

  function addTab(group, url, active) {
    // A store's sign-in page that is already open or waiting its turn is never opened a second time (Start pressed twice,
    // or a store's own sign-in asked for again): the one there is brought to the front instead.
    if (group.kind === "signin" && url && url !== "about:blank") {
      const same = [...tabs.values()].find(x => (x.login || x.url) === url && (windows.get(x.windowId) || {}).kind === "signin");
      if (same) { if (same.shown && same.bw && !same.bw.isDestroyed()) { if (same.bw.isMinimized && same.bw.isMinimized()) same.bw.restore(); same.bw.show(); same.bw.focus(); } return same; }
    }
    const t = { id: nextTab++, windowId: group.id, url: url || "about:blank", bw: null, shown: false, loading: false };
    tabs.set(t.id, t);
    if (group.kind !== "signin") {
      if (url && url !== "about:blank") { t.bw = makeWindow(t, group); load(t, url); }
    } else if (!url || url === "about:blank") { /* nothing to show */ }
    if (group.kind === "signin") showNext(group);
    return t;
  }

  /* "Tab closed" messages go out one after another: the Connector's listener reads and rewrites its saved list, so two
     at once would undo each other. */
  let removals = Promise.resolve();
  const removed = (id, info) => { removals = removals.then(() => Promise.all(ev.removed.emit(id, info))).catch(() => {}); };

  function closeTab(t, byUser) {
    if (!tabs.has(t.id)) return;
    tabs.delete(t.id);
    if (!byUser && t.bw && !t.bw.isDestroyed()) { try { t.bw.destroy(); } catch (e) {} }
    removed(t.id, { windowId: t.windowId, isWindowClosing: false });
    const group = windows.get(t.windowId);
    // The user closed a sign-in window: the walk stops there, and the stores still waiting do not pop up by themselves.
    // (A window the store checks close after a finished sign-in goes on to the next store.)
    if (group && group.kind === "signin" && byUser) {
      for (const x of [...tabs.values()]) if (x.windowId === group.id && !x.shown) { tabs.delete(x.id); removed(x.id, { windowId: group.id, isWindowClosing: true }); }
    }
    if (group) { if (group.kind === "signin") showNext(group); else if (![...tabs.values()].some(x => x.windowId === group.id)) { /* keep the group until it is removed */ } }
  }

  const getTab = id => { const t = tabs.get(id); if (!t) throw new Error("No tab with id: " + id); return t; };

  const chrome = {
    storage: { local: storage.local },
    runtime: {
      id: "spotlootwin-app",
      onMessage: ev.msg, onInstalled: ev.installed, onStartup: ev.startup,
      getManifest: () => JSON.parse(JSON.stringify(manifest)),
      getURL: x => x,
      reload() { /* the app updates itself through its installer */ },
      lastError: undefined,
    },
    cookies: {
      async get({ url, name }) { const list = await ses.cookies.get({ url, name }); return list && list[0] ? list[0] : null; },
      async getAll({ domain, url, name } = {}) { return ses.cookies.get(Object.fromEntries(Object.entries({ domain, url, name }).filter(([, v]) => v != null))); },
      onChanged: ev.cookie,
    },
    windows: {
      async create(opts = {}) {
        // focused: a window the user should see (sign-in). state "normal" without focus: Xbox's reader, which must draw.
        const kind = opts.focused === true ? "signin" : opts.state === "normal" ? "offscreen" : "hidden";
        // One sign-in walk at a time: a second one joins the walk that is open instead of opening windows of its own.
        const open = kind === "signin" && [...windows.values()].find(g => g.kind === "signin" && [...tabs.values()].some(x => x.windowId === g.id));
        if (open) { const t = addTab(open, opts.url, true); return { id: open.id, focused: true, state: "normal", tabs: [tabInfo(t)] }; }
        const group = { id: nextWin++, kind, width: opts.width, height: opts.height };
        windows.set(group.id, group);
        const first = addTab(group, opts.url, true);
        return { id: group.id, focused: kind === "signin", state: kind === "signin" ? "normal" : "minimized", tabs: [tabInfo(first)] };
      },
      async remove(id) {
        const group = windows.get(id); windows.delete(id);
        for (const t of [...tabs.values()]) if (t.windowId === id) closeTab(t, false);
        if (!group) throw new Error("No window with id: " + id);
      },
      async update(id, info = {}) {
        if (id === 1) { const w = o.appWindow(); if (w && !w.isDestroyed() && info.focused) { if (w.isMinimized()) w.restore(); w.show(); w.focus(); } return {}; }
        for (const t of tabs.values()) if (t.windowId === id && t.shown && t.bw && info.focused) t.bw.focus();
        return {};
      },
    },
    tabs: {
      async create({ windowId, url, active } = {}) {
        const group = windows.get(windowId);
        if (!group) {
          // A tab with no window of ours: a store page the user asked to open (the claim run). It opens in their own browser.
          if (url && /^https:\/\//i.test(url)) await shell.openExternal(url).catch(() => {});
          return { id: 0, windowId: 0, url: url || "" };
        }
        return tabInfo(addTab(group, url, active));
      },
      async get(id) { if (id === APP_TAB) { const a = appTab(); if (a) return a; } return tabInfo(getTab(id)); },
      async update(id, info = {}) {
        if (id === APP_TAB) {
          const w = o.appWindow();
          if (w && !w.isDestroyed()) {
            if (info.url && String(info.url).startsWith(o.appUrl())) w.loadURL(info.url).catch(() => {});
            if (info.active) { if (w.isMinimized()) w.restore(); w.show(); w.focus(); }
          }
          return appTab() || {};
        }
        const t = getTab(id);
        if (info.url) load(t, info.url);
        return tabInfo(t);
      },
      async remove(ids) { for (const id of [].concat(ids)) { const t = tabs.get(id); if (t) closeTab(t, false); } },
      async query(q = {}) {
        // The Connector looks for "the SpotLootWin tab" on localhost: that is the app window.
        const urls = [].concat(q.url || []);
        if (urls.some(u => /localhost|127\.0\.0\.1/.test(u))) { const a = appTab(); return a ? [a] : []; }
        return [];
      },
      async sendMessage(id, msg) {
        if (id !== APP_TAB) return undefined;
        const w = o.appWindow(); if (w && !w.isDestroyed()) w.webContents.send("store-host:push", msg);
        return undefined;
      },
      onUpdated: ev.updated, onRemoved: ev.removed,
    },
    scripting: {
      async executeScript({ target, func, args } = {}) {
        const t = getTab(target && target.tabId);
        if (!t.bw || t.bw.isDestroyed()) throw new Error("Cannot access contents of the page");
        const wc = page(t), code = "(" + String(func) + ")(..." + JSON.stringify(args || []) + ")";
        let timer;
        if (target.allFrames) {
          const frames = wc.mainFrame ? wc.mainFrame.framesInSubtree : [];
          const each = frames.map(f => Promise.resolve().then(() => f.executeJavaScript(code)).then(r => ({ result: r === undefined ? null : r }), () => ({ result: null })));
          const late = new Promise(r => { timer = setTimeout(() => r({ result: null }), SCRIPT_TIMEOUT); });
          return Promise.all(each.map(p => Promise.race([p, late]))).finally(() => clearTimeout(timer));
        }
        // Run in the page itself, so a read that asks the store (Steam's "what do I own") goes out from the store's own address.
        const run = wc.executeJavaScript(code);
        const out = await Promise.race([run, new Promise((_, no) => { timer = setTimeout(() => no(new Error("The page did not answer")), SCRIPT_TIMEOUT); })]).finally(() => clearTimeout(timer));
        return [{ result: out === undefined ? null : out, frameId: 0 }];
      },
    },
    alarms: {
      async get(name) { return alarms[name] ? { ...alarms[name] } : undefined; },
      async getAll() { return Object.values(alarms).map(a => ({ ...a })); },
      async create(name, info = {}) {
        const periodInMinutes = info.periodInMinutes || 0;
        alarms[name] = { name, periodInMinutes, scheduledTime: Date.now() + (info.delayInMinutes || periodInMinutes) * 60000 };
        clearInterval(timers.get(name)); timers.delete(name);
        if (HOST_ALARMS[name] || !periodInMinutes || stopped) return;
        const timer = setInterval(() => ev.alarm.emit({ name, scheduledTime: Date.now(), periodInMinutes }), periodInMinutes * 60000);
        if (timer.unref) timer.unref();
        timers.set(name, timer);
      },
      async clear(name) { clearInterval(timers.get(name)); timers.delete(name); delete alarms[name]; return true; },
      onAlarm: ev.alarm,
    },
    // New-game messages come from the SpotLootWin page itself (its own alerts setting), so the app shows none of its own.
    notifications: { create() {}, clear() {}, onClicked: ev.note },
    action: { setBadgeText() {}, setBadgeBackgroundColor() {}, setTitle() {} },
  };

  /* fetch as the Connector used it: with credentials "include" the request carries the store sign-ins from the session;
     otherwise it carries none. Both go through Chromium's network stack (the PC's proxy and certificates). */
  const hostFetch = (input, init = {}) => {
    const url = typeof input === "string" ? input : String(input && input.url || input);
    const go = ses.fetch(url, { ...init, credentials: init && init.credentials === "include" ? "include" : "omit" });
    if (!init || init.redirect !== "manual") return go;
    // In a browser, redirect "manual" answers a redirect with an "opaqueredirect" response (how the Connector sees that
    // a store sent its account page to sign-in). Electron's fetch throws "Redirect was cancelled" instead: answer as the
    // browser does, so a signed-out store is read as signed out, not as "could not check".
    return go.catch(e => {
      if (!/redirect/i.test(String(e && e.message || e))) throw e;
      return { type: "opaqueredirect", status: 0, ok: false, redirected: false, url, headers: new Headers(), text: async () => "", json: async () => { throw new Error("opaque"); } };
    });
  };

  /* Messages from the page (through preload.js), answered by the Connector's own listeners, as Chrome would. */
  function ask(m) {
    return new Promise(resolve => {
      let done = false, keep = false;
      const reply = r => { if (!done) { done = true; resolve(r); } };
      const sender = { id: chrome.runtime.id, tab: appTab() || { id: APP_TAB, url: o.appUrl() }, url: o.appUrl() };
      for (const r of ev.msg.emit(m, sender, reply)) if (r === true) keep = true;
      if (!keep) setTimeout(() => reply(undefined), 0);
    });
  }

  /* Pictures for games without one: a batch soon after start, then once a day, until every game has had its look. */
  async function pictures() {
    if (!B || typeof B.artLookup !== "function") return;
    let left = ((await storage.local.get("library")).library || {}).artLeft;
    for (let i = 0; i < 40 && !stopped; i++) {
      await B.artLookup(30).catch(() => {});
      const now = ((await storage.local.get("library")).library || {}).artLeft;
      if (!now || now === left) break;                   // all looked up, or nothing moved (Steam asked to slow down): wait for tomorrow
      left = now;
    }
  }

  /* Some stores only give a sign-in that ends when the browser closes, so each restart or update of the app signed the
     user out. Those are kept the way a browser that "continues where you left off" does: in one file, encrypted by the
     system (never kept where it can't be), for the stores' own sites only, and brought back at the next start. */
  const keepSites = () => [...new Set((B && B.STORES || []).flatMap(s => [...s.domains, ...(B.handoffSites ? B.handoffSites(s.key) : [])]))];
  let keepTimer = null, keepBusy = Promise.resolve();
  function keepSoon() { if (!o.keep || stopped || keepTimer) return; keepTimer = setTimeout(() => { keepTimer = null; keepBusy = keepBusy.then(keepNow).catch(() => {}); }, 5000); if (keepTimer.unref) keepTimer.unref(); }
  async function keepNow() {
    const sites = keepSites();
    const list = (await ses.cookies.get({})).filter(c => c.session && sites.some(d => { const h = String(c.domain || "").replace(/^\./, ""); return h === d || h.endsWith("." + d); }));
    const text = o.keep.protect(JSON.stringify({ at: Date.now(), list }));
    if (stopped) return;
    fs.writeFileSync(o.keep.file + ".new", text, { mode: 0o600 }); fs.renameSync(o.keep.file + ".new", o.keep.file);
  }
  async function bringBack() {
    if (!o.keep || !fs.existsSync(o.keep.file)) return;
    let saved = null; try { saved = JSON.parse(o.keep.unprotect(fs.readFileSync(o.keep.file, "utf8"))); } catch (e) {}
    if (!saved || !Array.isArray(saved.list) || !(Date.now() - saved.at < KEEP_DAYS * 864e5)) { try { fs.rmSync(o.keep.file, { force: true }); } catch (e) {} return; }
    for (const c of saved.list) {
      const url = (c.secure ? "https://" : "http://") + String(c.domain).replace(/^\./, "") + (c.path || "/");
      try {
        if ((await ses.cookies.get({ url, name: c.name })).length) continue;       // a newer one is there
        await ses.cookies.set({ url, name: c.name, value: c.value, path: c.path || "/", secure: !!c.secure, httpOnly: !!c.httpOnly, sameSite: c.sameSite || "unspecified", ...(c.hostOnly ? {} : { domain: c.domain }) });
      } catch (e) {}
    }
  }

  async function start() {
    globalThis.chrome = chrome;
    globalThis.fetch = hostFetch;
    const first = !Object.keys(storage.peek()).length;
    // Tab numbers start again with the app: a sign-in left open when it closed must not be taken for one of today's tabs.
    await storage.local.set({ pending: {} });
    await bringBack();
    await storage.local.set({ app: o.appUrl() });
    B = await import(pathToFileURL(path.join(o.extensionDir, "background.js")).href);
    if (o.keep && !o.quiet) { ev.cookie.addListener(({ cookie }) => { if (cookie && cookie.session) keepSoon(); }); }
    if (o.quiet) return B;                               // the smoke test: no store is contacted
    if (first) ev.installed.emit({ reason: "install" });
    ev.startup.emit();
    const run = () => { pictures().catch(() => {}); };
    pictureTimer = setTimeout(function again() { run(); pictureTimer = setTimeout(again, PICTURES_EVERY * 60000); if (pictureTimer.unref) pictureTimer.unref(); }, PICTURES_FIRST * 60000);
    if (pictureTimer.unref) pictureTimer.unref();
    return B;
  }

  function stop() {
    stopped = true;
    clearTimeout(pictureTimer); clearTimeout(keepTimer);
    for (const t of timers.values()) clearInterval(t); timers.clear();
    for (const t of [...tabs.values()]) { try { if (t.bw && !t.bw.isDestroyed()) t.bw.destroy(); } catch (e) {} }
    tabs.clear(); windows.clear();
    storage.flush();
  }

  /* Used by the app's --smoke-test on GitHub's Windows machines: a hidden and an offscreen read of the app's own page. */
  async function selfTest() {
    const out = {}, mine = [];
    for (const kind of ["hidden", "offscreen"]) {
      const w = await chrome.windows.create(kind === "hidden" ? { url: "about:blank", state: "minimized", focused: false } : { url: "about:blank", state: "normal", focused: false, width: 560, height: 480 });
      try {
        const tab = await chrome.tabs.create({ windowId: w.id, url: o.appUrl(), active: false });
        mine.push(tab.id, ...w.tabs.map(x => x.id));
        let title = "";
        for (let i = 0; i < 40 && !title; i++) {
          await new Promise(r => setTimeout(r, 500));
          try { const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => document.title }); title = (r && r.result) || ""; } catch (e) {}
        }
        const t = tabs.get(tab.id);
        out[kind] = { title, shown: !!(t && t.bw && t.bw.isVisible()) };
      } finally { await chrome.windows.remove(w.id).catch(() => {}); }
    }
    out.left = mine.filter(id => tabs.has(id)).length;
    return out;
  }

  /* True only for a visible sign-in window or a pop-up it opened: where a passkey may be asked for after a press. */
  const isSignIn = wc => !!wc && signInContents.has(wc) && !(wc.isDestroyed && wc.isDestroyed()) && (!wc.session || wc.session === ses);
  if (o.electron.ipcMain) { try { o.electron.ipcMain.on("signin:do", (e, what) => {
    const t = signInTab(e.sender); if (t && Object.hasOwn(signInDo, what)) (async () => signInDo[what](t))().catch(() => {}); });
  o.electron.ipcMain.on("signin:height", (e, h) => { const t = signInTab(e.sender); if (t && h > 0 && h < 400) { t.barHeight = Math.round(h); t.fit(); } }); } catch (e) {} }
  /* A store window that is not a sign-in window (a game's page, a downloader's sign-in): Google is not opened there
     either. Returns what to tell the user. */
  const storeAt = url => { try { const h = new URL(url).hostname; return ((B && B.STORES || []).find(s => s.domains.some(d => h === d || h.endsWith("." + d))) || {}).key || ""; } catch (e) { return ""; } };
  const googleWords = url => { const s = storeAt(url); return { title: "Google blocks its sign-in inside apps", text: s ? "Press Sign in next to " + s + " in SpotLootWin instead. Its window shows the way in without Google." : "Sign in with your email and password for this store instead. No password? Use \"Forgot password\" on its page." }; };
  /* Tells signin-preload.js which kind of window it is in: "signin", or "reader" for everything else. */
  if (o.electron.ipcMain) { try { o.electron.ipcMain.on("slw:window-kind", e => { e.returnValue = isSignIn(e.sender) ? "signin" : "reader"; }); } catch (e) {} }

  return { chrome, fetch: hostFetch, ask, start, stop, selfTest, pictures, isSignIn, isGoogle, googleWords, keepNow, session: ses, storage, _tabs: tabs, _windows: windows, _timers: timers };
}

module.exports = { createStoreHost, createStorage, cleanAgent, PARTITION, APP_TAB, PICTURES_EVERY };
