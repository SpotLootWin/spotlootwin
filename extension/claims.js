// Claim run from the Connector's own window, a button to open SpotLootWin, and a message when a new free game appears.
// The Connector only opens store pages in tabs. It never presses a store's button for you.
const get = async k => (await chrome.storage.local.get(k))[k];
const put = (k, v) => chrome.storage.local.set({ [k]: v });
const APP_DEFAULT = "http://localhost:8765/";
const FEED_ONLINE = "https://raw.githubusercontent.com/SpotLootWin/spotlootwin/main/feed.json";   // the same public list, for when SpotLootWin is not running here (or on a phone)
const APP_TABS = ["http://localhost/*", "http://127.0.0.1/*"];
const DEMO = /\b(demo|démo|demoversion|prolog|prologue|prólogo|prologo|prelude|playable teaser|teaser|first chapter|chapter (1|one)|trial version)\b/i;
const ROMAN = { ii: 2, iii: 3, iv: 4, vi: 6, vii: 7, viii: 8, ix: 9, xi: 11, xii: 12, xiii: 13, xiv: 14, xv: 15, xvi: 16 };
export const nameKey = t => String(t || "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9 ]/g, "").replace(/ +/g, " ").trim().replace(/\b(ii|iii|iv|vi|vii|viii|ix|xi|xii|xiii|xiv|xv|xvi)\b/g, m => ROMAN[m]);
export const okUrl = u => { try { return new URL(u).protocol === "https:"; } catch (e) { return false; } };
export const cleanItems = items => (Array.isArray(items) ? items : []).filter(x => x && typeof x.id === "string" && typeof x.t === "string" && okUrl(x.u)).slice(0, 60)
  .map(x => ({ id: x.id.slice(0, 200), t: x.t.slice(0, 200), s: String(x.s || "").slice(0, 60), u: String(x.u), to: typeof x.to === "string" ? x.to.slice(0, 40) : "" }));

/* New and collectable on this PC: a full game, free for a limited time, first listed in the last 30 days (90 with an end date). */
export function claimable(o, now, mine) {
  return !!o && o.kind === "game" && o.flag !== "demo" && !DEMO.test(String(o.title)) && o.duration !== "always" && o.duration !== "trial" && !o.needs
    && (!o.platform || o.platform === "PC") && (!o.to || Date.parse(o.to) > now) && (!o.from || now - Date.parse(o.from) < (o.to ? 90 : 30) * 864e5)
    && okUrl(o.url) && o.trust !== "third" && o.trust !== "via" && (!Array.isArray(mine) || !mine.length || mine.includes(o.store));
}
/* An itch.io game's own page, the same in the free-games list and in your purchases, where the titles can differ. */
export const itchPage = u => (/^https:\/\/([a-z0-9-]+\.itch\.io\/[a-z0-9_-]+)/i.exec(String(u || "")) || ["", ""])[1].toLowerCase();
/* The same for the other stores: a game's own page says which game it is, also when a title is written differently. */
export const gamePage = u => { const m = /^https:\/\/(?:store\.(steam)powered\.com\/app\/(\d+)|freebies\.(indiegala)\.com\/([a-z0-9-]+)|store\.(onstove)\.com\/(?:[a-z-]+\/)?games\/(\d+))/i.exec(String(u || "")); return m ? (m[1] || m[3] || m[5]).toLowerCase() + "|" + (m[2] || m[4] || m[6]).toLowerCase() : ""; };
/* A VR or Xbox game that is free to keep for a limited time, on its own store page. Free weekends and always-free games are not. */
export function storeFree(o, now) {
  return !!o && /^(Meta|Xbox|Microsoft Store)$/.test(String(o.store)) && o.kind === "game" && o.flag !== "demo" && !DEMO.test(String(o.title)) && o.duration !== "always" && o.duration !== "trial" && !o.needs && o.trust !== "third" && o.trust !== "via"
    && /^https:\/\/(www\.meta\.com\/([a-z-]+\/)?experiences\/|www\.xbox\.com\/([a-z-]+\/)?games\/store\/|apps\.microsoft\.com\/detail\/)/i.test(String(o.url || ""))
    && (!o.to || Date.parse(o.to) > now) && !!o.from && Date.parse(o.from) <= now && now - Date.parse(o.from) < (o.to ? 90 : 30) * 864e5;
}
/* PlayStation: one account and one switch for two lists, "PlayStation" (free for everyone) and "PlayStation Plus" (the
   monthly games). Sony writes the same game as "Dead Island 2 PS4 & PS5" or "Tony Hawk's™ Pro Skater™ 3 + 4". */
export const isPs = o => !!o && /^PlayStation( Plus)?$/.test(String(o.s || o.store));
export const psKey = t => nameKey(String(t || "").replace(/[™®©]/g, "").replace(/[\s([–-]*(?:for\s+)?\bPS[45]\b(?:\s*(?:&|and|\/|,)\s*PS[45]\b)*[\s)\]]*$/i, "").replace(/[+–—-]/g, " "));
/* A PlayStation game that is free to keep right now: this month's PS Plus games for a member, or one free for everyone for
   a limited time. sure: only when the library has shown that this account is a member. */
export function psAlways(o) { return !!o && o.store === "PlayStation" && o.kind === "game" && o.duration === "always" && !o.needs && o.flag !== "demo" && !DEMO.test(String(o.title)) && o.trust === "official" && /^https:\/\/store\.playstation\.com\//i.test(String(o.url || "")); }
export function psFree(o, now, library, sure) {
  if (!isPs(o) || o.kind !== "game" || o.flag === "demo" || DEMO.test(String(o.title)) || o.duration === "always" || o.duration === "trial" || o.trust === "third" || o.trust === "via") return false;
  if (!/^https:\/\/store\.playstation\.com\//i.test(String(o.url || "")) || (o.to && Date.parse(o.to) <= now) || (o.from && (Date.parse(o.from) > now || now - Date.parse(o.from) > (o.to ? 90 : 30) * 864e5))) return false;
  if (o.store === "PlayStation") return !o.needs;
  const plus = library && library["PlayStation Plus"];
  return plus && plus.member === false ? false : !sure || !!(plus && Array.isArray(plus.games) && plus.games.length);
}
/* The same page in your own country's PlayStation Store, read from the links in your library: Sony sells to an account only
   in its own country's store. */
export function psUrl(url, library) {
  const g = ((library && library.PlayStation && library.PlayStation.games) || []).find(g => g && /^https:\/\/store\.playstation\.com\/[a-z]{2}-[a-z]{2,4}(-[a-z]{2})?\//i.test(String(g.link)));
  return g ? String(url).replace(/^(https:\/\/store\.playstation\.com\/)[a-z-]+(?=\/)/i, "$1" + new URL(g.link).pathname.split("/")[1]) : String(url);
}
export function ownedIn(library, o) {
  if (isPs(o)) { const k = psKey(o.t || o.title); return !!k && ["PlayStation", "PlayStation Plus"].some(s => { const L = library && library[s]; return !!L && Array.isArray(L.games) && L.games.some(g => g && psKey(g.t) === k); }); }
  const L = library && library[o.s || o.store]; if (!L || !Array.isArray(L.games)) return false;
  const k = nameKey(o.t || o.title), at = itchPage(o.u || o.url), pg = gamePage(o.u || o.url); return L.games.some(g => g && (nameKey(g.t) === k || (!!at && itchPage(g.link) === at) || (!!pg && (g.steam ? "steam|" + g.steam : gamePage(g.link)) === pg)));
}
export async function appUrl() { return (await get("app")) || APP_DEFAULT; }
export const APP_PORTS = ["8765", "8766", "8767", "8768"];                 // serve.ps1 takes the first free one
export async function noteApp(sender) { try { const u = new URL(sender.tab.url); if ((u.hostname === "localhost" || u.hostname === "127.0.0.1") && APP_PORTS.includes(u.port)) await put("app", u.origin + "/"); } catch (e) { } }
async function appTabs() { return await chrome.tabs.query({ url: APP_TABS }).catch(() => []); }

/* Bring SpotLootWin to the front, or open it. Says so when the PC helper is not running. */
export async function openApp(hash) {
  const tabs = await appTabs(), t = tabs[0];
  if (t) {
    await chrome.tabs.update(t.id, hash ? { active: true, url: new URL(hash, t.url).href } : { active: true });
    if (t.windowId != null && chrome.windows) chrome.windows.update(t.windowId, { focused: true }).catch(() => { });
    return { ok: true };
  }
  const base = await appUrl(); let up = false;
  try { up = (await fetch(base + "manifest.webmanifest", { cache: "no-store" })).ok; } catch (e) { }
  if (!up) return { ok: false };
  await chrome.tabs.create({ url: base + (hash || "") }); return { ok: true };
}

/* The list for the quick claim run: what SpotLootWin last sent (it knows what you own), or else the feed minus what your libraries hold. */
export async function runList() {
  const run = await get("run"), feed = await get("feedRun"), library = (await get("library")) || {}, now = Date.now();
  const src = run && now - run.at < 12 * 36e5 ? "app" : feed ? "feed" : "";
  const base = src === "app" ? run.items : src === "feed" ? feed.items : [];
  const opened = (await get("ropened")) || {};
  const items = cleanItems(base).filter(x => (!x.to || Date.parse(x.to) > now) && !ownedIn(library, x)).map(x => ({ ...x, opened: !!opened[x.id] }));
  return { items, src, at: src === "app" ? run.at : src === "feed" ? feed.at : 0 };
}
export async function openRun(ids) {
  const { items } = await runList(), want = items.filter(x => !Array.isArray(ids) || ids.includes(x.id)), opened = (await get("ropened")) || {}, now = Date.now();
  for (const k of Object.keys(opened)) if (now - opened[k] > 14 * 864e5) delete opened[k];
  let n = 0;
  for (const x of want) { try { await chrome.tabs.create({ url: x.u, active: false }); opened[x.id] = now; n++; } catch (e) { } }
  await put("ropened", opened);
  for (const t of await appTabs()) chrome.tabs.sendMessage(t.id, { fgr: "opened", ids: want.map(x => x.id) }).catch(() => { });
  return { n };
}

/* Look at the feed and tell the user once about each new free game they do not have yet. */
export async function pollFeed() {
  let offers;
  for (const u of [(await appUrl()) + "feed.json", FEED_ONLINE]) {
    try { const r = await fetch(u, { cache: "no-store" }); if (r.ok) offers = (await r.json()).offers; } catch (e) { }
    if (Array.isArray(offers)) break;
  }
  if (!Array.isArray(offers)) return { ok: false };
  const now = Date.now(), mine = await get("mine"), library = (await get("library")) || {};
  const list = offers.filter(o => claimable(o, now, mine) && !ownedIn(library, o));
  await put("feedRun", { at: now, items: cleanItems(list.map(o => ({ id: String(o.id), t: String(o.title), s: String(o.store || ""), u: o.url, to: o.to || "" }))) });
  const told = await get("told"), ids = list.map(o => String(o.id));
  if (!Array.isArray(told)) { await put("told", ids); return { ok: true, fresh: 0 }; }             // first look: nothing is "new" yet
  const fresh = list.filter(o => !told.includes(String(o.id)));
  if (!fresh.length) return { ok: true, fresh: 0 };
  await put("told", [...new Set([...told, ...ids])].slice(-800));
  if ((await get("alertsOff")) === true) return { ok: true, fresh: fresh.length, quiet: true };
  const one = fresh.length === 1, f = fresh[0];
  chrome.notifications.create("pg-new-" + now, { type: "basic", iconUrl: "icon.png", priority: 1,
    title: one ? "New free game: " + f.title : fresh.length + " new free games to collect",
    message: (one ? (f.store || "") + (f.to ? " · free until " + new Date(f.to).toLocaleDateString() : "") : fresh.slice(0, 4).map(o => o.title).join(", ")) + ". Click to open the claim run." });
  return { ok: true, fresh: fresh.length };
}
export async function onNotificationClick(id) {
  if (!String(id).startsWith("pg-new-")) return;
  chrome.notifications.clear(id);
  const r = await openApp("#run");
  if (!r.ok) { const { items } = await runList(); if (items[0]) chrome.tabs.create({ url: items[0].u }); }
}
