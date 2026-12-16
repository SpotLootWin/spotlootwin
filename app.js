/* SpotLootWin, standalone app shell.
   The page was written to talk to a small document database. Here that database is replaced by one
   static file, feed.json (rebuilt on a schedule by scripts/build-feed.mjs), plus the browser's own storage. */
window.FGR_APP = true;
window.FGR_HLS = "vendor/hls.light.min.js";
(function () {
  let feed = null, coll = [], last = 0;
  const subs = [];
  try { const c = JSON.parse(localStorage.getItem("fgr-feed") || "null"); if (c && Array.isArray(c.offers)) feed = c; } catch (e) {}
  try { localStorage.removeItem("fgr-coll"); } catch (e) {}   // the 1.2 MB collection used most of the browser's storage; the service worker keeps the offline copy
  // GOG's always-free collection comes in a second, larger file after the live list is on screen
  const listOf = name => { const l = (feed && Array.isArray(feed[name]) && feed[name]) || []; if (name !== "offers" || !coll.length) return l; const ids = new Set(l.map(o => o.id)); return [...l, ...coll.filter(o => !ids.has(o.id))]; };
  const snap = (list, cached) => ({ docs: list.map(d => ({ id: d.id, data: () => d })), metadata: { fromCache: !!cached } });
  const docSnap = v => ({ exists: !!v, data: () => v || {} });
  function emit(cached) { subs.forEach(s => { try { s.fn(s.make(cached)); } catch (e) { console.error(e); } }); }
  async function load() {
    last = Date.now();
    try {
      const r = await fetch("feed.json", { cache: "no-cache" });
      if (!r.ok) throw new Error("feed " + r.status);
      const j = await r.json();
      if (!j || !Array.isArray(j.offers)) throw new Error("feed shape");
      feed = j;
      try { localStorage.setItem("fgr-feed", JSON.stringify(j)); } catch (e) {}
      emit(false);
      if (j.collection) {
        try {
          const c = await fetch(j.collection, { cache: "no-cache" }).then(r => (r.ok ? r.json() : null));
          if (c && Array.isArray(c.offers)) { coll = c.offers; emit(false); }
        } catch (e) { /* keep the copy we had; the live list is already shown */ }
      }
    } catch (e) {
      if (!feed) subs.forEach(s => { try { s.err && s.err(e); } catch (x) {} });
    }
  }
  const sub = (fn, err, make) => { subs.push({ fn, err, make }); if (feed) { try { fn(make(true)); } catch (e) { console.error(e); } } };
  const db = {
    collection: name => ({ onSnapshot: (fn, err) => sub(fn, err, cached => snap(listOf(name), cached)) }),
    doc: path => ({
      onSnapshot: (fn, err) => sub(fn, err, () => docSnap(path === "meta/status" && feed ? feed.status : null)),
      get: async () => docSnap(null), set: async () => {}, update: async () => {}, delete: async () => {}
    })
  };
  window.claude = { use: async n => (n === "db" ? db : null) };
  window.FGR_RELOAD = load;
  load();
  setInterval(() => { if (!document.hidden) load(); }, 30 * 60 * 1000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && Date.now() - last > 10 * 60 * 1000) load(); });
  if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
    addEventListener("load", () => { navigator.serviceWorker.register("sw.js").catch(() => {}); });
  }
})();
