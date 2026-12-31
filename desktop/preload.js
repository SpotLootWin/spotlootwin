// The app window's side of the store checks: the same messages the Chrome Connector's bridge.js passes between the
// SpotLootWin page and the Connector, passed here to the store checks inside the app (store-host.js) instead.
// The page talks to it exactly as it talks to the Connector, so the page needs no second code path.
// Only the asks the Connector accepts get through, cut to the same sizes as bridge.js does.
"use strict";
const { ipcRenderer, contextBridge } = require("electron");

const ALLOWED = ["status", "check", "connect", "signedin", "forget", "library", "details", "news", "run", "art"];
const PORTS = ["8765", "8766", "8767", "8768"];

/* The message the Connector would get from bridge.js for this ask, or null when bridge.js would drop it. */
function clean(d) {
  if (!d || d.fgrApp !== true || !ALLOWED.includes(d.ask)) return null;
  const { ask, keys, key, force, id, title, steam, ids, items, titles } = d;
  const run = ask === "run" && Array.isArray(items) ? items.slice(0, 60).filter(x => x && typeof x.id === "string" && typeof x.t === "string" && /^https:\/\//.test(String(x.u))).map(x => ({ id: x.id.slice(0, 200), t: x.t.slice(0, 200), s: String(x.s || "").slice(0, 60), u: String(x.u).slice(0, 600), to: String(x.to || "").slice(0, 40) })) : undefined;
  // Structured cloning (the app's message channel) keeps only plain data, as Chrome's messaging does.
  return JSON.parse(JSON.stringify({ fgr: ask, items: run, titles: ask === "art" && Array.isArray(titles) ? titles.filter(x => typeof x === "string").slice(0, 80).map(x => x.slice(0, 120)) : undefined, keys, key, force, id, ids: Array.isArray(ids) ? ids.filter(x => /^\d{1,10}$/.test(String(x))).slice(0, 12).map(String) : undefined, title: typeof title === "string" ? title.slice(0, 200) : "", steam: /^\d{1,10}$/.test(String(steam || "")) ? String(steam) : "" }));
}

/* The shared account (account-sync.js): the page sends its looted games and switched-off stores, and gets the merged
   ones back. Only plain, size-capped data gets through. */
const ACCOUNT_OPS = ["status", "sync", "signin", "signout"];
function cleanAccount(d) {
  if (!d || d.fgrApp !== true || d.ask !== "account" || !ACCOUNT_OPS.includes(d.op)) return null;
  const s = (v, n) => String(v == null ? "" : v).slice(0, n);
  const page = d.page && typeof d.page === "object" ? (() => {
    const claimed = {};
    for (const [id, m] of Object.entries(d.page.claimed || {}).slice(0, 5000)) if (m && typeof m === "object") claimed[s(id, 200)] = { t: s(m.t, 200), s: s(m.s, 60), p: Number(m.p) || 0, c: s(m.c || "€", 4), at: Number(m.at) || 0 };
    const off = {};
    for (const [k, v] of Object.entries(d.page.off || {}).slice(0, 200)) if (v === true) off[s(k, 60)] = true;
    const owned = Array.isArray(d.page.owned) ? d.page.owned.filter(x => typeof x === "string").slice(0, 5000).map(x => x.slice(0, 200)) : [];
    return { claimed, off, owned };
  })() : undefined;
  return { op: d.op, page };
}

/* What the page gets for a message the store checks push by themselves (status, library, games opened). */
function pushed(m) {
  if (m && m.fgr === "status") return { kind: "status", status: m.status };
  if (m && m.fgr === "library") return { kind: "library", library: m.library };
  if (m && m.fgr === "opened" && Array.isArray(m.ids)) return { kind: "opened", ids: m.ids.map(String).slice(0, 60) };
  if (m && m.fgr === "chrome" && typeof m.step === "string") return { kind: "chrome", step: m.step.slice(0, 20), key: typeof m.key === "string" ? m.key.slice(0, 40) : "", keys: Array.isArray(m.keys) ? m.keys.filter(k => typeof k === "string").slice(0, 20).map(k => k.slice(0, 40)) : [] };
  return null;
}

function attach(win) {
  if (!/^http:$/.test(win.location.protocol) || !["localhost", "127.0.0.1"].includes(win.location.hostname) || !PORTS.includes(win.location.port)) return false;
  const post = data => win.postMessage({ fgrExt: true, ...data }, win.location.origin);
  win.addEventListener("message", e => {
    if (e.source !== win || e.origin !== win.location.origin) return;
    const a = cleanAccount(e.data);
    if (a) { ipcRenderer.invoke("account:ask", a).then(r => post({ kind: "account", ...(r || {}) }), () => post({ kind: "account" })); return; }
    const m = clean(e.data); if (!m) return;
    ipcRenderer.invoke("store-host:ask", m).then(r => post({ kind: m.fgr, ...(r || {}) }), () => post({ kind: m.fgr }));
  });
  ipcRenderer.on("store-host:push", (e, m) => { const p = pushed(m); if (p) post(p); });
  const hello = () => ipcRenderer.invoke("store-host:hello").then(h => { if (h && h.version) post({ kind: "hello", version: h.version, inApp: true }); }, () => {});
  if (win.document.readyState === "loading") win.document.addEventListener("DOMContentLoaded", hello); else hello();
  return true;
}

/* The page's app settings: where store pages open, the "Free now" notifications, and the stores hidden in the page
   (which get no such notification). Asking without a setting only reads them. */
function cleanPrefs(p) {
  if (!p || typeof p !== "object") return null;
  const out = {};
  for (const k of ["lootHere", "freeNow"]) if (typeof p[k] === "boolean") out[k] = p[k];
  if (Array.isArray(p.off)) out.off = p.off.filter(x => typeof x === "string").slice(0, 60).map(x => x.slice(0, 60));
  return Object.keys(out).length ? out : null;
}

/* The app's own controls for the page: its version, the Update button (new free-games list + new app version),
   and Restart to update. Only on the app's own page. */
function exposeApp(win) {
  if (!/^http:$/.test(win.location.protocol) || !["localhost", "127.0.0.1"].includes(win.location.hostname) || !PORTS.includes(win.location.port)) return false;
  const api = {
    info: () => ipcRenderer.invoke("app:info"),
    update: () => ipcRenderer.invoke("app:update"),
    installUpdate: () => ipcRenderer.invoke("app:install-update"),
    onUpdate: fn => { if (typeof fn === "function") ipcRenderer.on("app:update-status", (e, s) => fn(JSON.parse(JSON.stringify(s || {})))); },
    // Where store pages open: in a SpotLootWin window signed in to the store (default), or in the user's browser.
    prefs: p => ipcRenderer.invoke("app:prefs", cleanPrefs(p)),
    onLootClosed: fn => { if (typeof fn === "function") ipcRenderer.on("app:loot-closed", () => fn()); },
    // A game the library now lists: its store window can close.
    lootDone: url => ipcRenderer.invoke("app:loot-done", String(url || "").slice(0, 600)),
    onLists: fn => { if (typeof fn === "function") ipcRenderer.on("app:lists", () => fn()); },
    onOpen: fn => { if (typeof fn === "function") ipcRenderer.on("app:open", (e, v) => fn(String(v && v.view || ""))); },
    // The app's part of "Copy report" (desktop/diagnostics.js): versions, update, autopilot and backup state, the update
    // log's last lines, with nothing personal in it.
    diagnostics: () => ipcRenderer.invoke("app:diagnostics"),
    // Save-game backup through Ludusavi (desktop/saves.js).
    saves: {
      state: () => ipcRenderer.invoke("saves:state"),
      backup: () => ipcRenderer.invoke("saves:backup"),
      auto: on => ipcRenderer.invoke("saves:auto", on === true),
      onState: fn => { if (typeof fn === "function") ipcRenderer.on("app:saves", (e, s) => fn(JSON.parse(JSON.stringify(s || {})))); },
    },
    // Install and Play (desktop/games.js): Epic and GOG games downloaded, updated, started and removed by the app.
    games: {
      do: (op, a) => { a = a && typeof a === "object" ? a : {}; const out = {};
        for (const k of ["key", "store", "title", "gog", "base"]) if (typeof a[k] === "string") out[k] = a[k].slice(0, 400);
        for (const k of ["auto", "shortcut", "on", "pick"]) if (typeof a[k] === "boolean") out[k] = a[k];
        return ipcRenderer.invoke("games:do", String(op || ""), out); },
      onState: fn => { if (typeof fn === "function") ipcRenderer.on("app:games", (e, s) => fn(JSON.parse(JSON.stringify(s || {})))); },
      onEngine: fn => { if (typeof fn === "function") ipcRenderer.on("app:games-engine", (e, s) => fn(Number(s && s.pct) || 0)); },
    },
    // The user's own AI (desktop/ai.js): connecting it, and its state. A key goes in once and never comes back.
    ai: {
      state: () => ipcRenderer.invoke("ai:do", "state"),
      connect: (kind, key) => ipcRenderer.invoke("ai:do", "connect", String(kind || "").slice(0, 20), String(key || "").slice(0, 400)),
      cancel: () => ipcRenderer.invoke("ai:do", "cancel"),
      disconnect: () => ipcRenderer.invoke("ai:do", "disconnect"),
      test: () => ipcRenderer.invoke("ai:do", "test"),
      model: id => ipcRenderer.invoke("ai:do", "model", String(id || "").slice(0, 200)),
      seen: () => ipcRenderer.invoke("ai:do", "seen"),
      onState: fn => { if (typeof fn === "function") ipcRenderer.on("app:ai", (e, s) => fn(JSON.parse(JSON.stringify(s || {})))); },
    },
    // Autopilot (desktop/autopilot.js): its state and loot reports, switching it per store, and a run now.
    autopilot: {
      state: () => ipcRenderer.invoke("autopilot:state"),
      set: (store, on, agreed) => ipcRenderer.invoke("autopilot:set", String(store || ""), on === true, agreed === true),
      run: () => ipcRenderer.invoke("autopilot:run"),
      onState: fn => { if (typeof fn === "function") ipcRenderer.on("app:autopilot", (e, s) => fn(JSON.parse(JSON.stringify(s || {})))); },
    },
  };
  if (contextBridge && process.contextIsolated) contextBridge.exposeInMainWorld("slwDesktop", api); else win.slwDesktop = api;
  return true;
}

if (typeof window !== "undefined") { attach(window); exposeApp(window); }
if (typeof module !== "undefined") module.exports = { clean, cleanAccount, cleanPrefs, pushed, attach, exposeApp, ALLOWED };
