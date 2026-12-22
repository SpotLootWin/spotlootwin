// Runs only on the SpotLootWin app page served from this PC (localhost). Passes messages between the page and
// the Connector. The page can ask for store status, a re-check, to open sign-in pages, or to hand sign-ins to the Windows app, and it tells the Connector which games are waiting in the claim run; nothing else.
(function () {
  // Only the ports the SpotLootWin helper uses (serve.ps1: 8765 to 8768). Other local pages (dev servers, notebooks, saved web pages) get nothing.
  if (!["8765", "8766", "8767", "8768"].includes(location.port)) return;
  const ALLOWED = ["status", "check", "connect", "signedin", "forget", "library", "details", "news", "run", "art", "handoff"];
  const post = data => window.postMessage({ fgrExt: true, ...data }, location.origin);
  window.addEventListener("message", e => {
    if (e.source !== window || e.origin !== location.origin || !e.data || e.data.fgrApp !== true || !ALLOWED.includes(e.data.ask)) return;
    const { ask, keys, key, force, id, title, steam, ids, items, titles } = e.data;
    const run = ask === "run" && Array.isArray(items) ? items.slice(0, 60).filter(x => x && typeof x.id === "string" && typeof x.t === "string" && /^https:\/\//.test(String(x.u))).map(x => ({ id: x.id.slice(0, 200), t: x.t.slice(0, 200), s: String(x.s || "").slice(0, 60), u: String(x.u).slice(0, 600), to: String(x.to || "").slice(0, 40) })) : undefined;
    chrome.runtime.sendMessage({ fgr: ask, items: run, titles: ask === "art" && Array.isArray(titles) ? titles.filter(x => typeof x === "string").slice(0, 80).map(x => x.slice(0, 120)) : undefined, keys, key, force, id, ids: Array.isArray(ids) ? ids.filter(x => /^\d{1,10}$/.test(String(x))).slice(0, 12).map(String) : undefined, title: typeof title === "string" ? title.slice(0, 200) : "", steam: /^\d{1,10}$/.test(String(steam || "")) ? String(steam) : "" }, r => post({ kind: ask, ...(r || {}) }));
  });
  chrome.runtime.onMessage.addListener(m => { if (m && m.fgr === "status") post({ kind: "status", status: m.status }); if (m && m.fgr === "library") post({ kind: "library", library: m.library }); if (m && m.fgr === "opened" && Array.isArray(m.ids)) post({ kind: "opened", ids: m.ids.map(String).slice(0, 60) }); });
  const hello = () => post({ kind: "hello", version: chrome.runtime.getManifest().version });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", hello); else hello();
})();
