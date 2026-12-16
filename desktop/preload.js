// The app window's side of the store checks: the same messages the Chrome Connector's bridge.js passes between the
// SpotLootWin page and the Connector, passed here to the store checks inside the app (store-host.js) instead.
// The page talks to it exactly as it talks to the Connector, so the page needs no second code path.
// Only the asks the Connector accepts get through, cut to the same sizes as bridge.js does.
"use strict";
const { ipcRenderer } = require("electron");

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

/* What the page gets for a message the store checks push by themselves (status, library, games opened). */
function pushed(m) {
  if (m && m.fgr === "status") return { kind: "status", status: m.status };
  if (m && m.fgr === "library") return { kind: "library", library: m.library };
  if (m && m.fgr === "opened" && Array.isArray(m.ids)) return { kind: "opened", ids: m.ids.map(String).slice(0, 60) };
  return null;
}

function attach(win) {
  if (!/^http:$/.test(win.location.protocol) || !["localhost", "127.0.0.1"].includes(win.location.hostname) || !PORTS.includes(win.location.port)) return false;
  const post = data => win.postMessage({ fgrExt: true, ...data }, win.location.origin);
  win.addEventListener("message", e => {
    if (e.source !== win || e.origin !== win.location.origin) return;
    const m = clean(e.data); if (!m) return;
    ipcRenderer.invoke("store-host:ask", m).then(r => post({ kind: m.fgr, ...(r || {}) }), () => post({ kind: m.fgr }));
  });
  ipcRenderer.on("store-host:push", (e, m) => { const p = pushed(m); if (p) post(p); });
  const hello = () => ipcRenderer.invoke("store-host:hello").then(h => { if (h && h.version) post({ kind: "hello", version: h.version, inApp: true }); }, () => {});
  if (win.document.readyState === "loading") win.document.addEventListener("DOMContentLoaded", hello); else hello();
  return true;
}

if (typeof window !== "undefined") attach(window);
if (typeof module !== "undefined") module.exports = { clean, pushed, attach, ALLOWED };
