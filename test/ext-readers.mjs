// The Connector's readers that work inside a store's own page (Steam fallback, Xbox, PlayStation, PS Plus), run against a
// stand-in Chrome. The page itself cannot run here, so each page answers with what the real page showed when checked by hand.
// 28 Nov: a naming slip made every one of these readers fail at once; no test ran them. This one does.
import assert from "node:assert/strict";
const store = {}, opened = [];
let lastWin = null, tabUrl = "", winOpen = 0, reloaded = 0, diskVersion = "0.9.8";
const noop = { addListener() {} };
const pages = [];                                   // [regex on the tab's address, answer]
globalThis.chrome = {
  storage: { local: { get: async k => ({ [k]: store[k] }), set: async o => { Object.assign(store, JSON.parse(JSON.stringify(o))); } } },
  tabs: { create: async o => { tabUrl = o.url || ""; opened.push(tabUrl); return { id: 5 }; }, update: async (id, o) => { if (o.url) { tabUrl = o.url; opened.push(tabUrl); } return {}; },
    get: async () => ({ url: tabUrl }), query: async () => [], sendMessage: () => Promise.resolve(), onUpdated: noop, onRemoved: noop },
  windows: { create: async o => { winOpen++; lastWin = o; return { id: 1 }; }, remove: async () => { winOpen--; }, update: async () => {} },
  scripting: { executeScript: async ({ func }) => { if (/pagination#next/.test(String(func))) return [{ result: psNext() }]; const hit = pages.find(([re]) => re.test(tabUrl)); return [{ result: hit ? (typeof hit[1] === "function" ? hit[1](func) : hit[1]) : null }]; } },
  cookies: { onChanged: noop, getAll: async () => [] }, alarms: { list: {}, created: 0, async get(n) { return this.list[n]; }, async create(n, o) { this.created++; this.list[n] = { name: n, ...o }; }, onAlarm: noop }, runtime: { onMessage: noop, onInstalled: noop, onStartup: noop, getURL: x => x, getManifest: () => ({ version: "0.9.8" }), reload: () => { reloaded++; } },
  notifications: { create() {}, clear() {}, onClicked: noop }, action: { setBadgeText() {}, setBadgeBackgroundColor() {} },
};
globalThis.fetch = async u => {
  u = String(u);
  if (/dynamicstore\/userdata/.test(u)) return { ok: true, json: async () => { throw new Error("not JSON"); } };   // the broken answer seen from the Connector
  if (/extension\/manifest\.json/.test(u)) return { ok: true, json: async () => ({ version: diskVersion }) };
  if (/collection\.json/.test(u)) return { ok: true, json: async () => ({ offers: [{ id: "xboxfree-a", via: "Xbox free-to-play page", title: "Fortnite", url: "https://www.xbox.com/en-US/games/store/fortnite/BT5P2X999VH2" }] }) };
  return { ok: false, json: async () => ({}), text: async () => "" };
};
const B = await import("../extension/background.js");

// the hidden-window helper opens, reads, and always closes its window
{ const r = await B.withTab("https://example.com/a", async ({ go, url, tab }) => { await go("https://example.com/b"); return [tab.id, await url()]; });
  assert.deepEqual(r, [5, "https://example.com/b"]); assert.equal(winOpen, 0, "the window is closed again");
  await assert.rejects(B.withTab("https://example.com/", async () => { throw new Error("boom"); })); assert.equal(winOpen, 0, "closed even when the read fails"); }

// Steam: the Connector's own question gets a broken answer, Steam's page answers
store.steamInfo3 = { 10: { n: "Counter-Strike" }, 20: { n: "Team Fortress Classic" } };
pages.push([/store\.steampowered\.com\/account/, ["10", "20"]]);
{ const g = await B.READERS.Steam(); assert.deepEqual(g.map(x => x.t), ["Counter-Strike", "Team Fortress Classic"]); assert.deepEqual(store.steamOwned, ["10", "20"]); assert.equal(winOpen, 0); }

// PlayStation: two pages of 24 and 1, read until "of N" is reached
const row = i => ({ t: "Game " + i, link: "https://store.playstation.com/en-us/product/X" + i, img: "https://image.api.playstation.com/i" + i, plat: "PS5" });
// PlayStation, as on a real account: the address of page 2 leads back to page 1, only the "next" button moves on,
// and right after the press the old page is still on screen for a moment.
let psAt = 1, psLag = 0;
const psNext = () => { if (psAt >= 2) return false; psAt++; psLag = 2; return true; };
const psPage = n => n === 1 ? { rows: Array.from({ length: 24 }, (_, i) => row(i + 1)), from: 1, to: 24, total: 25, path: "/recently-purchased", empty: false } : { rows: [row(25)], from: 25, to: 25, total: 25, path: "/recently-purchased/1", empty: false };
let firstLook = 0;
pages.push([/recently-purchased/, () => { if (firstLook++ === 0) return { ...psPage(1), from: 0, to: 0, total: 0 }; if (psLag > 0) { psLag--; return psPage(psAt - 1); } return psPage(psAt); }]);
{ const g = await B.READERS.PlayStation(); assert.equal(g.length, 25, "all pages read"); assert.equal(g[24].t, "Game 25"); assert.equal(g[0].p, "PlayStation"); assert.equal(g[0].link, "https://store.playstation.com/en-us/product/X1"); assert.equal(winOpen, 0); assert.equal(lastWin.state, "minimized"); }

// PS Plus without a membership: no games, and it says so
pages.push([/ps-plus/, { rows: [], join: true }]);
{ const g = await B.READERS["PlayStation Plus"](); assert.equal(g.length, 0); assert.equal(g.member, false); }

// Xbox: played games split into console and PC; a free game whose page says "You own this" is added
let xLook = 0;       // the empty state flashes before the list arrives
pages.push([/^https:\/\/play\.xbox\.com\/library$/, () => xLook++ < 3 ? { out: [], empty: true, signin: false } : { out: [["Minecraft", "10/18/26", "XBOX Series X|S"], ["Forza Horizon 5", "3/2/26", "PC"]], empty: false, signin: false }]);
let oLook = 0;       // "You own this" arrives after the rest of the page
pages.push([/games\/store\/fortnite/, () => oLook++ < 1 ? { own: false, ready: true } : true]);
{ const g = await B.READERS.Xbox(); assert.notEqual(lastWin.state, "minimized", "Xbox reads in a window that can be seen"); assert.deepEqual(g.map(x => x.t), ["Minecraft", "Fortnite"]); assert.equal(g[0].played, "2026-10-18T00:00:00.000Z");
  const pc = await B.READERS["Microsoft Store"](); assert.deepEqual(pc.map(x => [x.t, x.p]), [["Forza Horizon 5", "PC"]]); assert.equal(winOpen, 0); }

// Epic: a full read once a day; in between only the newest orders, so a game taken in another browser shows up quickly
{ const orders = Array.from({ length: 35 }, (_, i) => ({ createdAtMillis: 1e12 - i, items: [{ description: "Epic Game " + i }] })); let pages = 0, quiet = false;
  const was = globalThis.fetch;
  globalThis.fetch = async u => { const m = /ajaxGetOrderHistory/.test(u) && /nextPageToken=(\d+)/.exec(u); if (!/ajaxGetOrderHistory/.test(u)) return was(u); pages++; const at = m ? +m[1] : 0;
    return { ok: true, json: async () => quiet ? {} : { orders: orders.slice(at, at + 10), nextPageToken: at + 10 < orders.length ? String(at + 10) : "" } }; };
  store.library = {}; store.status = { "Epic Games": { state: "in" } };
  await B.readLibraries(["Epic Games"], true); assert.equal(pages, 4, "the first read takes every page"); assert.equal(store.library["Epic Games"].games.length, 35);
  orders.unshift({ createdAtMillis: 2e12, items: [{ description: "The Survivalists" }] }); pages = 0;
  await B.readLibraries(["Epic Games"], true); assert.ok(pages <= 2, "then only the newest orders: " + pages);
  assert.equal(store.library["Epic Games"].games.length, 36); assert.equal(store.library["Epic Games"].games[0].t, "The Survivalists"); assert.equal(new Set(store.library["Epic Games"].games.map(g => g.t)).size, 36);
  quiet = true; await B.readLibraries(["Epic Games"], true); assert.equal(store.library["Epic Games"].games.length, 36, "an empty answer never empties the list"); assert.equal(store.library["Epic Games"].stale, true); quiet = false;
  store.library["Epic Games"].fullAt = Date.now() - 25 * 36e5; pages = 0; await B.readLibraries(["Epic Games"], true); assert.equal(pages, 4, "a day later every page again");
  globalThis.fetch = was; }

// the Connector reloads itself only when the folder holds a higher version
assert.ok(B.newer("0.10.0", "0.9.8")); assert.ok(!B.newer("0.9.6", "0.9.6")); assert.ok(!B.newer("0.9.5", "0.9.6"));
assert.equal(await B.selfUpdate(), false); assert.equal(reloaded, 0);
diskVersion = "0.9.9"; assert.equal(await B.selfUpdate(), true); assert.equal(reloaded, 1);
diskVersion = "x"; assert.equal(await B.selfUpdate(), false); assert.equal(reloaded, 1, "a garbled version number never reloads");
diskVersion = "0.9.9"; assert.equal(await B.selfUpdate(), false); assert.equal(reloaded, 1, "never reloads twice for the same version (Chrome may load from another folder)");
{ const n = chrome.alarms.created; await B.ensureAlarm("recheck", 60); await B.ensureAlarm("feed", 30); assert.equal(chrome.alarms.created, n, "waking the worker again does not restart the hourly countdown");
  await B.ensureAlarm("recheck", 15); assert.equal(chrome.alarms.created, n + 1, "a changed period is applied"); }

console.log("connector readers: all checks passed (" + opened.length + " pages opened)");
