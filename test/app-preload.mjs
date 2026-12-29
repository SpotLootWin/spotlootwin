// The app window's message bridge (desktop/preload.js) must pass the page exactly what the Chrome Connector's
// bridge.js passes, so the SpotLootWin page works the same with either. Both run here against stand-ins.
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
const src = f => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");

function page(port) {
  const listeners = [], posted = [];
  const win = {
    location: { protocol: "http:", hostname: "localhost", port, origin: "http://localhost:" + port },
    document: { readyState: "complete", addEventListener() {} },
    addEventListener: (t, f) => { if (t === "message") listeners.push(f); },
    postMessage: (data, origin) => posted.push({ data: JSON.parse(JSON.stringify(data)), origin }),
  };
  const say = (data, from = win, origin = win.location.origin) => listeners.forEach(f => f({ data, source: from, origin }));
  return { win, posted, say };
}

// bridge.js inside a stand-in Chrome: what it sends on, and what the page gets back
function bridge(port, answer) {
  const p = page(port), sent = [], onMsg = [];
  const chrome = { runtime: { sendMessage: (m, cb) => { sent.push(JSON.parse(JSON.stringify(m))); cb(answer(m)); }, onMessage: { addListener: f => onMsg.push(f) }, getManifest: () => ({ version: "0.9.9" }) } };
  vm.runInNewContext(src("extension/bridge.js"), { window: p.win, location: p.win.location, document: p.win.document, chrome });
  return { ...p, sent, push: m => onMsg.forEach(f => f(m)) };
}
// preload.js with a stand-in ipcRenderer
async function preload(port, answer) {
  const p = page(port), sent = [], pushes = [];
  const ipcRenderer = { invoke: async (ch, m) => { if (ch === "store-host:hello") return { version: "0.9.9" }; sent.push(JSON.parse(JSON.stringify(m))); return answer(m); }, on: (ch, f) => { if (ch === "store-host:push") pushes.push(f); } };
  const ctx = { require: n => { assert.equal(n, "electron"); return { ipcRenderer }; }, module: { exports: {} } };
  vm.runInNewContext(src("desktop/preload.js"), ctx);
  const attached = ctx.module.exports.attach(p.win);
  await new Promise(r => setImmediate(r));
  return { ...p, sent, attached, push: m => pushes.forEach(f => f({}, m)) };
}

const answer = m => m.fgr === "status" ? { status: { GOG: { state: "in" } }, stores: ["GOG"] } : { ok: true, fgr: m.fgr };
const asks = [
  { fgrApp: true, ask: "status", keys: ["GOG", "Steam"] },
  { fgrApp: true, ask: "connect", keys: ["Epic Games"] },
  { fgrApp: true, ask: "signedin", key: "Amazon Prime" },
  { fgrApp: true, ask: "details", id: "g1", title: "x".repeat(500), steam: "570" },
  { fgrApp: true, ask: "details", id: "g2", title: 5, steam: "not-a-number" },
  { fgrApp: true, ask: "news", ids: ["10", "abc", 20, ...Array(20).fill("1")] },
  { fgrApp: true, ask: "art", titles: ["A", 3, "y".repeat(300), ...Array(100).fill("B")] },
  { fgrApp: true, ask: "run", items: [{ id: "a", t: "Game", u: "https://store.example/a", s: "GOG" }, { id: "b", t: "Bad", u: "javascript:alert(1)" }, { id: 3, t: "No id" }] },
  { fgrApp: true, ask: "library", force: true },
];
const b = bridge("8765", answer), a = await preload("8765", answer);
assert.equal(a.attached, true);
for (const m of asks) { b.say(m); a.say(m); }
await new Promise(r => setTimeout(r, 20));
assert.deepEqual(a.sent, b.sent, "the app passes on the same asks, cut the same way");
// The Connector's hello says its version; the app's adds that the checks run inside the app.
const hello = x => x.posted.find(p => p.data.kind === "hello").data;
assert.deepEqual(hello(b), { fgrExt: true, kind: "hello", version: "0.9.9" });
assert.deepEqual(hello(a), { fgrExt: true, kind: "hello", version: "0.9.9", inApp: true });
const rest = x => x.posted.filter(p => p.data.kind !== "hello");
assert.deepEqual(rest(a), rest(b), "the page gets the same answers");
assert.ok(rest(a).every(p => p.origin === "http://localhost:8765"), "answers go only to the page's own address");

// What is not an ask gets nothing through: other kinds, other windows, other addresses.
{ const n = a.sent.length;
  a.say({ fgrApp: true, ask: "forgetEverything" }); a.say({ ask: "status" }); a.say({ fgrApp: true, ask: "status" }, {}); a.say({ fgrApp: true, ask: "status" }, a.win, "https://evil.example");
  await new Promise(r => setTimeout(r, 10)); assert.equal(a.sent.length, n); }

// Messages pushed by the store checks reach the page the same way.
for (const m of [{ fgr: "status", status: { Steam: { state: "out" } } }, { fgr: "library", library: { GOG: { games: [] } } }, { fgr: "opened", ids: [1, 2] }, { fgr: "secret", x: 1 }]) { a.push(m); b.push(m); }
assert.deepEqual(rest(a), rest(b));

// Other local pages get nothing: only the SpotLootWin helper's ports.
{ const other = await preload("3000", answer); assert.equal(other.attached, false); other.say(asks[0]); await new Promise(r => setTimeout(r, 10)); assert.equal(other.sent.length, 0); assert.equal(other.posted.length, 0); }
// The shared account goes on its own channel, cut to plain data; anything else about it is dropped.
{ const p = page("8765"), calls = [];
  const ipcRenderer = { invoke: async (ch, m) => { if (ch === "store-host:hello") return null; calls.push([ch, JSON.parse(JSON.stringify(m))]); return { state: { on: true } }; }, on() {} };
  const ctx = { require: () => ({ ipcRenderer }), module: { exports: {} } };
  vm.runInNewContext(src("desktop/preload.js"), ctx); ctx.module.exports.attach(p.win);
  p.say({ fgrApp: true, ask: "account", op: "sync", page: { claimed: { a: { t: "A", s: "GOG", at: 1, evil: "x" } }, off: { Steam: true, GOG: "yes" }, owned: ["a", 5] } });
  p.say({ fgrApp: true, ask: "account", op: "deleteDrive" });
  await new Promise(r => setTimeout(r, 10));
  assert.deepEqual(calls, [["account:ask", { op: "sync", page: { claimed: { a: { t: "A", s: "GOG", p: 0, c: "€", at: 1 } }, off: { Steam: true }, owned: ["a"] } }]]);
  assert.deepEqual(p.posted.map(x => x.data), [{ fgrExt: true, kind: "account", state: { on: true } }]); }
console.log("app preload: all checks passed");

// The page's switches must reach the app: the free-game notices switch and the stores you hid used to be dropped here.
{
  const ctx = { require: () => ({ ipcRenderer: { invoke: async () => null, on() {} } }), module: { exports: {} } };
  vm.runInNewContext(src("desktop/preload.js"), ctx);
  const clean = p => JSON.parse(JSON.stringify(ctx.module.exports.cleanPrefs(p)));
  assert.deepEqual(clean({ freeNow: false }), { freeNow: false }, "the free-game notices switch reaches the app");
  assert.deepEqual(clean({ off: ["Steam", 5, "x".repeat(99)] }), { off: ["Steam", "x".repeat(60)] }, "hidden stores reach the app");
  assert.deepEqual(clean({ lootHere: true, other: 1 }), { lootHere: true }, "only known switches are passed on");
  assert.equal(clean({ freeNow: "no" }), null);
  // Every switch the app reads must be one the page can send.
  const main = src("desktop/main.js").match(/ipcMain\.handle\("app:prefs"[\s\S]{0,900}/)[0];
  for (const k of ["lootHere", "freeNow", "off"]) assert.ok(main.includes(k), "the app reads " + k);
}
