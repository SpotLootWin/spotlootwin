// Store checks must not set themselves off again. Every ask makes a store renew its cookies; a cookie change starts a
// check; until 30 Dec 2026 that went round for ever, opening a hidden window each time. A stand-in browser with its own
// clock counts what the store checks do by themselves.
import assert from "node:assert/strict";
const START = Date.now(), realTimeout = globalThis.setTimeout; let t = START, nextId = 1; const timers = [];
globalThis.setTimeout = (f, ms = 0) => { const x = { id: nextId++, at: t + ms, f }; timers.push(x); return x.id; };
globalThis.clearTimeout = id => { const i = timers.findIndex(x => x.id === id); if (i >= 0) timers.splice(i, 1); };
Date.now = () => t;
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise(r => setImmediate(r)); };
async function run(ms) { const end = t + ms; for (;;) { await settle(); timers.sort((a, b) => a.at - b.at); if (!timers.length || timers[0].at > end) break; const x = timers.shift(); t = Math.max(t, x.at); x.f(); } t = end; }
const listeners = () => { const a = []; return { addListener: f => a.push(f), emit: (...x) => a.forEach(f => f(...x)) }; };
const store = { status: {}, lastTabRun: t }, changed = listeners(), tabs = new Map();
let nTab = 1, windows = 0, asks = {}, gogIn = true;
const cookie = (domain, name = "visit") => changed.emit({ cookie: { domain, name }, removed: false });
globalThis.chrome = {
  storage: { local: { get: async k => ({ [k]: structuredClone(store[k]) }), set: async o => { Object.assign(store, structuredClone(o)); } } },
  cookies: { getAll: async () => [], get: async () => ({ value: "v" }), onChanged: changed },
  windows: { create: async () => { windows++; return { id: 1, tabs: [{ id: 0 }] }; }, remove: async () => {}, update: async () => {} },
  tabs: { create: async o => { const x = { id: nTab++, url: o.url, status: "complete" }; tabs.set(x.id, x); cookie(new URL(o.url).hostname); return x; }, get: async id => tabs.get(id), remove: async id => { tabs.delete(id); }, query: async () => [], sendMessage: async () => {}, onUpdated: listeners(), onRemoved: listeners() },
  scripting: { executeScript: async () => [{ result: ["Just a moment...", ""] }] },
  alarms: { get: async () => null, create: async () => {}, onAlarm: listeners() }, notifications: { create() {}, clear() {}, onClicked: listeners() },
  runtime: { id: "x", onMessage: listeners(), onInstalled: listeners(), onStartup: listeners(), getManifest: () => ({ version: "0" }), getURL: x => x },
};
globalThis.fetch = async u => { const h = new URL(u).hostname; asks[h] = (asks[h] || 0) + 1; cookie(h);          // every answer renews a cookie
  if (/indiegala/.test(h)) return { ok: false, status: 403, type: "basic", headers: new Headers({ server: "cloudflare" }) };   // and IndieGala shows its human check
  return { ok: true, status: 200, type: "basic", headers: new Headers(), json: async () => ({ isLoggedIn: gogIn, username: "u" }), text: async () => "" }; };
await import("../extension/background.js");
const reset = () => { asks = {}; windows = 0; }, total = () => Object.values(asks).reduce((a, b) => a + b, 0);

// one change in each store, then nobody touches anything for an hour
for (const d of ["www.gog.com", "www.indiegala.com", ".epicgames.com", "itch.io"]) cookie(d, "first");
await run(3600e3);
assert.ok(asks["www.gog.com"] >= 1, "the change is looked at"); assert.ok(total() <= 12, "and then it stops: " + JSON.stringify(asks)); assert.ok(windows <= 2, windows + " windows");
reset(); await run(3600e3); assert.equal(total(), 0, "nothing at all in the next hour"); assert.equal(windows, 0);

// an IndieGala page left open, renewing its cookies every 10 seconds for an hour
reset(); for (let i = 0; i < 360; i++) { cookie("www.indiegala.com"); await run(10e3); }
assert.ok(windows <= 3, "at most a window every half hour: " + windows); assert.ok(asks["www.indiegala.com"] <= 40, "asked at most every 2 minutes: " + asks["www.indiegala.com"]);

// signing in and out still shows within seconds, also while another check has only just ended
await run(600e3); gogIn = false; cookie("www.gog.com"); await run(10e3); assert.equal(store.status.GOG.state, "out", "signed out");
gogIn = true; cookie("www.gog.com", "gog-al"); await run(130e3); assert.equal(store.status.GOG.state, "in", "signed in again right after a check: seen once its pause is over");
// Ubisoft shuts this PC out: seen once, then left alone for a day, unless you ask for that store yourself
{
  let shut = true; const opened = () => [...log].filter(u => /ubisoft/.test(u)).length, log = [], make = chrome.tabs.create;
  chrome.tabs.create = async o => { log.push(o.url); return make(o); };
  chrome.scripting.executeScript = async o => [{ result: o.target.allFrames ? shut : "" }];
  const B = await import("../extension/background.js"), go = async (...a) => { const p = B.checkAll(...a); await run(60e3); return p; };
  store.mine = ["Ubisoft"]; store.status = {};
  const st = await go(["Ubisoft"]); assert.match(st.Ubisoft.how, /shut this PC out/); assert.equal(st.Ubisoft.state, "unknown"); assert.equal(opened(), 1);
  await go(null); await go(["Ubisoft", "Meta"]); assert.equal(opened(), 1, "left alone");
  await run(12 * 3600e3); await go(null); assert.equal(opened(), 1, "still, half a day later");
  await run(13 * 3600e3); shut = false; await go(null); assert.equal(opened(), 2, "looked at again after a day"); assert.ok(!store.status.Ubisoft.blockedAt);
  await run(7 * 3600e3); await go(null); assert.equal(opened(), 2, "and at most once a day by itself");
}
realTimeout(() => process.exit(0), 0);
console.log("store checks do not set themselves off");
