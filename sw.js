/* SpotLootWin service worker: offline shell, fresh feed, and background alerts for new free games. */
const SHELL = "fgr-shell-v104";
const DATA = "fgr-data";                                                           // last good lists: kept across app versions, so the first offline start after an update still has games
const FILES = ["./", "index.html", "app.js", "manifest.webmanifest", "vendor/hls.light.min.js", "icons/icon-192.png", "icons/icon-512.png",
  ...["barlow-latin-400", "barlow-latin-500", "barlow-latin-600", "chakra-petch-latin-500", "chakra-petch-latin-600", "chakra-petch-latin-700", "jetbrains-mono-latin-500", "jetbrains-mono-latin-700"].map(f => "fonts/" + f + "-normal.woff2")];
self.addEventListener("install", e => { e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("fgr-shell-") && k !== SHELL).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;           // store art and trailers go straight to the network
  if (/\/(pc-library|session)\.json$|\/update$/.test(u.pathname)) return;                       // the PC scan and the helper's one-time token are always read fresh, never cached: a saved token would make a stopped helper look alive
  const data = /\/([\w-]+\.json)$/.exec(u.pathname);
  if (data) {                                                                          // every list (feed, collection, releases, links ...): newest first, last good copy when offline
    const key = data[1];
    e.respondWith(fetch(e.request).then(r => { if (r.ok) { const c = r.clone(); caches.open(DATA).then(x => x.put(key, c)); } return r; })
      .catch(() => caches.open(DATA).then(x => x.match(key)).then(r => r || caches.match(key)).then(r => r || Response.error())));
    return;
  }
  if (e.request.mode === "navigate" || /\/(index\.html|app\.js)?$/.test(u.pathname)) {   // the page itself: newest first, so an update shows at once; cache only when offline
    e.respondWith(fetch(e.request, { cache: "no-cache" }).then(r => { if (r.ok) { const c = r.clone(); caches.open(SHELL).then(x => x.put(e.request, c)); } return r; })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match("index.html")).then(r => r || Response.error())));
    return;
  }
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(hit => {      // other files: instant from cache, refreshed behind
    const net = fetch(e.request).then(r => { if (r.ok) { const c = r.clone(); caches.open(SHELL).then(x => x.put(e.request, c)); } return r; }).catch(() => hit || Response.error());
    return hit || net;
  }));
});
const state = async k => { try { const c = await caches.open("fgr-state"), r = await c.match(k); return r ? await r.json() : null; } catch (e) { return null; } };
const setState = async (k, v) => { const c = await caches.open("fgr-state"); await c.put(k, new Response(JSON.stringify(v), { headers: { "content-type": "application/json" } })); };
const ADULT = /\b(hentai|nsfw|18\+|r18|porn|porno|erotic|erotica|sex|nude|nudity|nudes|lewd|ecchi|uncensored|waifu|succubus|strip ?poker|adult only|adults only|sexual|bdsm|futa|oppai)\b/i;
const clean = t => String(t).toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/ +/g, " ").trim();
async function checkNew() {
  if (!(await state("alerts"))) return 0;
  const r = await fetch("feed.json", { cache: "no-cache" }); if (!r.ok) return 0;
  const feed = await r.json(), now = Date.now(), seen = await state("seen"), off = (await state("off")) || [];
  const noAdult = (await state("noadult")) !== false, owns = new Set((await state("own")) || []);
  feed.offers = (feed.offers || []).filter(o => !off.includes(o.store)                  // stores the user switched off never raise an alert
    && !(noAdult && (o.adult || o.nsfw || ADULT.test([o.title, (o.genres || []).join(" "), (o.tags || []).join(" ")].join(" "))))   // nor does 18+ content while it is locked
    && !(o.kind === "game" && owns.has(clean(o.title))));                               // nor a game already in one of the user's libraries
  const ids = [...new Set([...(Array.isArray(seen) ? seen : []), ...feed.offers.map(o => o.id)])].slice(-4000);
  if (!Array.isArray(seen)) { await setState("seen", ids); return 0; }
  const fresh = (feed.offers || []).filter(o => o.kind === "game" && o.duration !== "always" && o.duration !== "trial" && o.flag !== "demo" && (!o.to || Date.parse(o.to) > now) && !seen.includes(o.id));
  await setState("seen", ids);
  // last-day reminder, once per game, for limited giveaways the user has not collected or hidden
  const mine = (await state("mine")) || [], warned = (await state("warned")) || [];
  const ending = (feed.offers || []).filter(o => o.kind === "game" && o.duration !== "always" && o.duration !== "trial" && o.flag !== "demo" && o.to && Date.parse(o.to) > now && Date.parse(o.to) - now < 24 * 36e5
    && !mine.includes(o.id) && !warned.includes(o.id) && !fresh.includes(o));
  if (ending.length) {
    await setState("warned", [...warned, ...ending.map(o => o.id)].slice(-300));
    try { await self.registration.showNotification(ending.length === 1 ? "Last day: " + ending[0].title + " is still free" : ending.length + " free games end within a day",
      { body: ending.slice(0, 4).map(o => o.title + " · " + o.store).join("\n"), icon: "icons/icon-192.png", badge: "icons/badge-96.png", tag: "fgr-ending", data: { id: ending.length === 1 ? ending[0].id : "", url: ending.length === 1 ? ending[0].url : "" }, actions: [{ action: "collect", title: ending.length === 1 ? "Collect" : "Open claim run" }] }); } catch (e) {}
  }
  // free add-ons for games the user holds or plays
  const own = (await state("own")) || [], seenSet = new Set(seen);
  const addons = feed.offers.filter(o => o.kind === "loot" && (!o.to || Date.parse(o.to) > now) && !seenSet.has(o.id) && own.some(g => clean(o.title) === g || clean(o.title).startsWith(g + " ")));
  if (addons.length) { try { await self.registration.showNotification(addons.length === 1 ? "Free add-on for a game you have" : addons.length + " free add-ons for your games",
    { body: addons.slice(0, 4).map(o => o.title + " · " + o.store).join("\n"), icon: "icons/icon-192.png", badge: "icons/badge-96.png", tag: "fgr-addons", data: { id: addons.length === 1 ? addons[0].id : "" } }); } catch (e) {} }
  if (!fresh.length) return ending.length + addons.length;
  const wish = ((await state("wish")) || []).map(clean).filter(Boolean);
  const hit = fresh.find(o => wish.some(w => clean(o.title).includes(w)));
  const first = hit || fresh[0];
  try { await self.registration.showNotification(
    hit ? "On your watchlist: " + hit.title + " is free" : fresh.length === 1 ? fresh[0].title + " is free now" : fresh.length + " new free games",
    { body: fresh.slice(0, 4).map(o => o.title + " · " + o.store).join("\n"), icon: "icons/icon-192.png", badge: "icons/badge-96.png", tag: "fgr-new", data: { id: fresh.length === 1 || hit ? first.id : "", url: fresh.length === 1 || hit ? first.url : "" }, actions: [{ action: "collect", title: fresh.length === 1 || hit ? "Collect" : "Open claim run" }] }); } catch (e) { /* permission was withdrawn; the app flags new games on next open */ }
  return fresh.length;
}
self.addEventListener("periodicsync", e => { if (e.tag === "fgr-feed") e.waitUntil(checkNew()); });
self.addEventListener("message", e => { if (e.data === "check") e.waitUntil(checkNew().then(n => e.source && e.source.postMessage({ checked: n }))); });
self.addEventListener("notificationclick", e => {
  e.notification.close();
  const d = e.notification.data || {};
  if (e.action === "collect" && d.id && /^https:\/\//i.test(d.url || "")) {            // straight to the store page; the app confirms it from the store afterwards
    e.waitUntil((async () => { const o = (await state("opened")) || []; await setState("opened", [...new Set([...o, d.id])].slice(-50)); await self.clients.openWindow(d.url); })()); return; }
  const url = !d.id && typeof d.url === "string" && /^\.\/#[a-z]+$/.test(d.url) ? new URL(d.url, self.registration.scope).href : e.action === "collect" && !d.id ? new URL("./#run", self.registration.scope).href : new URL("./" + (e.notification.data && e.notification.data.id ? "#g-" + encodeURIComponent(e.notification.data.id) : ""), self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: "window" }).then(cs => { const c = cs[0]; return c ? c.navigate(url).then(x => (x || c).focus()) : self.clients.openWindow(url); }));
});
