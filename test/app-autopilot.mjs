// Autopilot (desktop/autopilot.js) and its store steps (desktop/claimers.js), run against stand-ins.
// What the user would notice: it is off until switched on with the store's rule agreed, touches only those stores, claims each
// new game once, calls a game "looted" only when the store's library lists it, hands captchas and odd pages to the user,
// and the daily catch-up runs once a day, late if the PC was off at its time.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const require = createRequire(import.meta.url);
const { createAutopilot, plan } = require("../desktop/autopilot.js");
const claimers = require("../desktop/claimers.js");
const { claimable, ownedIn } = await import("../extension/claims.js");

const T0 = Date.parse("2026-12-21T10:00:00");
const day = 864e5;
const offer = (id, store, title, extra = {}) => ({ id, store, title, kind: "game", url: store === "Epic Games" ? "https://store.epicgames.com/en-US/p/" + id : "https://www.gog.com/en/game/" + id, from: new Date(T0 - day).toISOString(), to: new Date(T0 + 5 * day).toISOString(), platform: "PC", ...extra });
const OFFERS = [offer("e1", "Epic Games", "Alpha Quest"), offer("e2", "Epic Games", "Beta Run"), offer("g1", "GOG", "Gamma Saga"), offer("s1", "Steam", "Delta Force Field", { url: "https://store.steampowered.com/app/1/" }), offer("i1", "itch.io", "Echo", { url: "https://x.itch.io/echo" })];
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "slw-ap-")), "autopilot.json");

function rig(steps, { lib = {}, after, early = false } = {}) {
  let library = JSON.parse(JSON.stringify(lib)), clock = T0;
  const calls = [], pushes = [], notes = [], reads = [];
  const wrap = Object.fromEntries(Object.entries(steps).map(([k, f]) => [k, async ctx => { calls.push([k, ctx.url]); return f(ctx); }]));
  const ap = createAutopilot({ file: tmp(), offers: async () => OFFERS, library: async () => library,
    readLibraries: async keys => { reads.push(keys); if (after && (calls.length || early)) library = after(library, keys); return library; },
    claimable: (o, now) => claimable(o, now), ownedIn, steps: wrap, push: s => pushes.push(s), notify: r => notes.push(r), now: () => clock, rereads: [] });
  return { ap, calls, pushes, notes, reads, tick: ms => { clock += ms; } };
}
const add = (lib, store, t) => ({ ...lib, [store]: { games: [...((lib[store] || {}).games || []), { t }] } });

/* Off until switched on, with the store's rule agreed first; never a store it cannot do. */
{
  const { ap, calls } = rig({ "Epic Games": async () => ({ r: "pressed" }), GOG: async () => ({ r: "pressed" }) });
  const r = await ap.run("spotted");
  assert.equal(r.off, true); assert.equal(calls.length, 0, "off for every store at first");
  const ask = ap.set("Epic Games", true);
  assert.equal(ask.ok, false); assert.equal(ask.error, "needs-consent"); assert.match(ask.rule, /Epic/);
  assert.equal(ap.set("Steam", true).error, "needs-consent"); assert.match(ap.set("Steam", true).rule, /close your whole Steam account/, "Steam says what is at stake");
  assert.equal(ap.set("Ubisoft", true, true).ok, false, "a store without a claim step cannot be switched on");
  assert.equal(ap.set("Epic Games", true, true).ok, true);
  assert.equal(ap.state().on["Epic Games"], true);
  assert.equal(ap.set("Epic Games", false).ok, true);
  assert.equal(ap.set("Epic Games", true).ok, true, "agreed once: switching back on needs no second consent");
  assert.ok(ap.state().can.includes("GOG") && !ap.state().on.Steam);
}

/* Looted only when the library lists it; each game once; Steam and other stores untouched. */
{
  const { ap, calls, notes, reads, tick } = rig(
    { "Epic Games": async ({ url }) => ({ r: "pressed" }), GOG: async () => ({ r: "pressed" }) },
    { after: (lib, keys) => keys.includes("Epic Games") ? add(lib, "Epic Games", "Alpha Quest") : lib });
  ap.set("Epic Games", true, true);
  const r = await ap.run("spotted");
  assert.deepEqual(calls.map(c => c[0]), ["Epic Games", "Epic Games"], "only Epic, one step per game");
  assert.ok(!calls.some(c => /steampowered|itch\.io/.test(c[1])));
  assert.deepEqual(reads, [["Epic Games"], ["Epic Games"]], "the library is read before claiming, and again after pressing");
  const by = Object.fromEntries(r.items.map(x => [x.id, x]));
  assert.equal(by.e1.r, "looted");
  assert.equal(by.e2.r, "pressed", "pressed but not in the library yet stays unconfirmed");
  assert.equal(notes.length, 1, "the user is told");
  const again = await ap.run("spotted");
  assert.equal(again.items.length, 0, "a looted game, or one just tried, is not tried again at once");
  tick(7 * 36e5);
  calls.length = 0;
  const later = await ap.run("manual");
  assert.deepEqual(later.items.map(x => x.id), [], "an unconfirmed press is not repeated within the retry time either");
  assert.equal(ap.state().runs[0].why, "manual");
}

/* A captcha hands the game, and the rest of that store, to the user; signed out does the same. */
{
  const { ap, calls } = rig({ "Epic Games": async () => ({ r: "needs-you", note: "Epic shows a captcha" }) });
  ap.set("Epic Games", true, true);
  const r = await ap.run("daily");
  assert.equal(calls.length, 1, "no second knock after a captcha");
  assert.deepEqual(r.items.map(x => x.r), ["needs-you", "needs-you"]);
  assert.match(r.items[1].note, /captcha/);
}

/* GOG: one visit to the giveaway address covers it; a GOG game that was not the giveaway goes back to the user. */
{
  const { ap, calls } = rig({ GOG: async () => ({ r: "pressed" }) }, { after: lib => lib });
  ap.set("GOG", true, true);
  const r = await ap.run("manual");
  assert.equal(calls.length, 1);
  assert.equal(r.items[0].r, "needs-you"); assert.match(r.items[0].note, /different game/);
}

/* Paused for everyone (autopilot-rules.json): no step runs, the games come back to the user, and they are tried once the pause is lifted. */
{
  const calls = []; let pausedNow = { "Epic Games": "Epic changed its checkout; one tap for now" };
  const ap = createAutopilot({ file: tmp(), offers: async () => OFFERS, library: async () => ({}), readLibraries: async () => ({}), claimable: (o, n) => claimable(o, n), ownedIn,
    paused: async () => pausedNow, steps: { "Epic Games": async () => { calls.push(1); return { r: "already" }; } }, now: () => T0 });
  ap.set("Epic Games", true, true);
  const r = await ap.run("manual");
  assert.equal(calls.length, 0); assert.deepEqual(r.items.map(x => x.r), ["paused", "paused"]); assert.match(r.items[0].note, /checkout/);
  assert.match(ap.state().paused["Epic Games"], /checkout/);
  pausedNow = {};
  const again = await ap.run("manual");
  assert.equal(calls.length, 2, "tried as soon as the pause is lifted"); assert.deepEqual(ap.state().paused, {});
}

/* Already owned: not even tried. */
{
  const { ap, calls } = rig({ "Epic Games": async () => ({ r: "pressed" }) }, { lib: { "Epic Games": { games: [{ t: "Alpha Quest" }, { t: "Beta Run" }] } } });
  ap.set("Epic Games", true, true);
  const r = await ap.run("manual");
  assert.equal(calls.length, 0); assert.equal(r.items.length, 0);
}

/* plan(): ended, demo and old offers are left out. */
{
  const offers = [offer("a", "Epic Games", "A"), offer("b", "Epic Games", "B", { to: new Date(T0 - 1).toISOString() }), offer("c", "Epic Games", "C Demo"), offer("d", "Epic Games", "D", { platform: "Android" })];
  const p = plan({ offers, now: T0, library: {}, on: { "Epic Games": true, Steam: true }, tried: {}, claimable: (o, n) => claimable(o, n), ownedIn });
  assert.deepEqual(p.map(x => x.id), ["a"]);
}

/* The daily catch-up: once a day, at once when the PC was off at its time, and not right after switching on. */
{
  const real = [globalThis.setTimeout, globalThis.clearTimeout]; let wait = null, fn = null, clock = Date.parse("2026-12-22T10:00:00Z");
  globalThis.setTimeout = (f, ms) => { fn = f; wait = ms; return {}; }; globalThis.clearTimeout = () => {};
  try {
    const file = tmp(), opts = { file, offers: async () => [], library: async () => ({}), readLibraries: async () => ({}), claimable, ownedIn, steps: {}, now: () => clock };
    const a = createAutopilot(opts); a.set("Epic Games", true, true); a.schedule();
    assert.equal(wait, 36e5, "just switched on: nothing was missed");
    assert.equal(new Date(a.state().next).toISOString(), "2026-12-22T19:30:00.000Z");
    clock = Date.parse("2026-12-22T19:31:00Z"); a.schedule(); assert.equal(wait, 2 * 60000, "due");
    await a.run("daily"); a.schedule(); assert.equal(wait, 36e5, "done for today"); a.stop();
    clock = Date.parse("2026-12-24T06:00:00Z"); const b = createAutopilot(opts); b.schedule();
    assert.equal(wait, 2 * 60000, "the PC was off at the last one: catch up now"); b.stop();
    fs.writeFileSync(file, JSON.stringify({ on: { GOG: true }, lastDaily: "2026-12-23", runs: [{ at: Date.parse("2026-12-23T19:40:00Z"), why: "daily", items: [] }] }));
    const c = createAutopilot(opts); c.schedule(); assert.equal(wait, 36e5, "settings from an older version count their last report"); c.stop();
  } finally { [globalThis.setTimeout, globalThis.clearTimeout] = real; }
}

/* The settings survive a restart, and a broken file is kept aside. */
{
  const file = tmp();
  const a = createAutopilot({ file, offers: async () => [], library: async () => ({}), readLibraries: async () => ({}), claimable, ownedIn, steps: {} });
  a.set("GOG", true, true); a.stop();
  const b = createAutopilot({ file, offers: async () => [], library: async () => ({}), readLibraries: async () => ({}), claimable, ownedIn, steps: {} });
  assert.equal(b.state().on.GOG, true); b.stop();
  fs.writeFileSync(file, "{nope");
  const c = createAutopilot({ file, offers: async () => [], library: async () => ({}), readLibraries: async () => ({}), claimable, ownedIn, steps: {} });
  assert.deepEqual(c.state().on, {}); assert.ok(fs.existsSync(file + ".bad")); c.stop();
}

/* GOG's answers. */
{
  const g = claimers.gogResult;
  assert.equal(g(200, "{}").r, "pressed");
  assert.equal(g(200, '{"message":"Already claimed"}').r, "already");
  assert.equal(g(200, '{"message":"Unauthorized"}').r, "signed-out");
  assert.equal(g(401, "").r, "signed-out");
  assert.equal(g(200, '{"message":"Giveaway has ended"}').r, "ended");
  assert.equal(g(500, "oops").r, "failed");
  assert.equal(g(200, "<html>").r, "needs-you");
  const seen = [];
  const r = await claimers.gog({ fetch: async (u, init) => { seen.push([u, init.credentials]); return { status: 200, text: async () => "{}" }; } });
  assert.equal(r.r, "pressed"); assert.deepEqual(seen, [[claimers.GOG_CLAIM, "include"]]);
  assert.equal((await claimers.gog({ fetch: async () => { throw new Error("offline"); } })).r, "failed");
}

/* Epic's steps against a stand-in page: the page answers what EPIC_PAGE / EPIC_CHECKOUT would read. */
function epicPage(script) {
  let i = 0, closed = false;
  const clicks = [];
  const page = {
    main: async js => { if (js === claimers.EPIC_PAGE) return script.main(i++); clicks.push(js.includes("/id/login?") ? "renew" : (/pick = "(\w+)"/.exec(js) || [])[1] || "checkout"); return true; },
    frames: () => script.frames ? script.frames(i).map(f => ({ url: f.url, run: async () => f.state })) : [],
    close: () => { closed = true; },
  };
  return { open: async () => page, clicks, closed: () => closed };
}
const base = { logged: "true", btn: "get", busy: false, age: false, cont: false, yes: false, eula: false, thanks: false, region: false };
{
  const p = epicPage({ main: () => ({ ...base, btn: "in library" }) });
  assert.equal((await claimers.epic({ open: p.open, url: "https://store.epicgames.com/en-US/p/x", tick: 1 })).r, "already"); assert.ok(p.closed(), "the hidden window is closed");
}
{
  const url = "https://store.epicgames.com/en-US/p/x", out = { ...base, logged: "false" }, form = { ...base, logged: "", btn: null, login: true };
  const p = epicPage({ main: () => p.clicks.length ? form : out });
  assert.equal((await claimers.epic({ open: p.open, url, tick: 1 })).r, "signed-out");
  assert.deepEqual(p.clicks, ["renew"], "Epic's own sign-in address is tried once first; no form is filled in");
  // "signed out" for a moment while the page loads: nothing to renew
  const q = epicPage({ main: i => i < 3 ? out : { ...base, btn: "in library" } });
  assert.equal((await claimers.epic({ open: q.open, url, tick: 1 })).r, "already"); assert.deepEqual(q.clicks, []);
  // the store's short sign-in had run out, the account's is good: the sign-in address brings it back signed in
  let after = 0; const z = epicPage({ main: () => !z.clicks.length ? out : after++ < 4 ? form : { ...base, btn: "in library" } });
  assert.equal((await claimers.epic({ open: z.open, url, tick: 1 })).r, "already"); assert.deepEqual(z.clicks, ["renew"]);
}
{
  let ordered = false;
  const p = epicPage({ main: i => ({ ...base, btn: i === 0 ? "" : "get" }), frames: i => i > 2 ? [{ url: "https://www.epicgames.com/purchase?offers=1", state: ordered ? { thanks: true } : (ordered = true, { clicked: "order", order: true }) }] : [] });
  const r = await claimers.epic({ open: p.open, url: "https://store.epicgames.com/en-US/p/x", tick: 1 });
  assert.equal(r.r, "pressed"); assert.deepEqual(p.clicks, ["get"], "Get pressed once, after the button loaded");
}
{
  const p = epicPage({ main: () => base, frames: () => [{ url: "https://www.epicgames.com/purchase?x", state: { captcha: true } }] });
  const r = await claimers.epic({ open: p.open, url: "https://store.epicgames.com/en-US/p/x", tick: 1 });
  assert.equal(r.r, "needs-you"); assert.match(r.note, /captcha/);
}
{
  const p = epicPage({ main: () => ({ ...base, age: true }) });
  assert.equal((await claimers.epic({ open: p.open, url: "https://store.epicgames.com/en-US/p/x", tick: 1 })).r, "needs-you");
}
{
  const p = epicPage({ main: () => ({ ...base, btn: "buy now" }) });
  const r = await claimers.epic({ open: p.open, url: "https://store.epicgames.com/en-US/p/x", tick: 1 });
  assert.equal(r.r, "needs-you", "a paid button is never pressed"); assert.deepEqual(p.clicks, []);
}
{
  const p = epicPage({ main: () => ({ ...base, btn: "" }) });
  const r = await claimers.epic({ open: p.open, url: "https://store.epicgames.com/en-US/p/x", tick: 1, limit: 30 });
  assert.equal(r.r, "needs-you"); assert.match(r.note, /did not finish loading/);
}
{
  // Get does nothing: pressed once more, then the step says the checkout never opened and what was on the page
  const p = epicPage({ main: () => ({ ...base, at: "/en-US/p/x" }) });
  const r = await claimers.epic({ open: p.open, url: "https://store.epicgames.com/en-US/p/x", tick: 1, limit: 200 });
  assert.equal(r.unopened, true); assert.deepEqual(p.clicks, ["get", "get"]); assert.equal(r.saw.presses, 2); assert.equal(r.saw.btn, "get");
  const c = epicPage({ main: () => ({ ...base, captcha: c.clicks.length > 0 }) }), rc = await claimers.epic({ open: c.open, url: "https://store.epicgames.com/en-US/p/x", tick: 1 });
  assert.match(rc.note, /captcha/, "a captcha on the game page is said as such"); assert.ok(!rc.unopened, "and the checkout is not knocked on after it"); assert.deepEqual(c.clicks, ["get"]);
  // a notice after Get is passed, and a checkout that takes over the whole page is worked there
  let n = 0; const z = epicPage({ main: () => z.clicks.length === 1 ? { ...base, cont: true } : z.clicks.length > 1 ? { ...base, btn: null, purchase: true, thanks: ++n > 2 } : base });
  assert.equal((await claimers.epic({ open: z.open, url: "https://store.epicgames.com/en-US/p/x", tick: 1 })).r, "pressed"); assert.deepEqual(z.clicks.slice(0, 2), ["get", "continue"]);
}
assert.equal((await claimers.epic({ open: async () => { throw new Error("x"); }, url: "https://evil.example/p", tick: 1 })).r, "needs-you", "only Epic store pages");
for (const s of Object.keys(claimers.CLAIMERS)) assert.ok(claimers.RULES[s], s + " shows its rule");

/* Epic, several games: one checkout for all of them; if it does not open, each game on its own page. */
{
  const NS = "a".repeat(32), ID1 = "b".repeat(32), ID2 = "c".repeat(32);
  const withIds = [offer("e1", "Epic Games", "Alpha Quest", { epic: { ns: NS, id: ID1 } }), offer("e2", "Epic Games", "Beta Run", { epic: { ns: NS, id: ID2 } })];
  const mk = (batchRes) => { const calls = [];
    const ap = createAutopilot({ file: tmp(), offers: async () => withIds, library: async () => ({}), readLibraries: async () => calls.length ? { "Epic Games": { games: [{ t: "Alpha Quest" }, { t: "Beta Run" }] } } : {},
      claimable: (o, n) => claimable(o, n), ownedIn, now: () => T0,
      steps: { "Epic Games": async ({ url }) => { calls.push(["one", url]); return { r: "pressed" }; }, "Epic Games:batch": async ({ items }) => { calls.push(["batch", items.map(x => x.id)]); return batchRes; } } });
    ap.set("Epic Games", true, true); return { ap, calls }; };
  { const { ap, calls } = mk({ r: "pressed", ordered: true }); const r = await ap.run("manual");
    assert.deepEqual(calls, [["batch", ["e1", "e2"]]], "one checkout for both"); assert.deepEqual(r.items.map(x => x.r), ["looted", "looted"]); }
  { const { ap, calls } = mk({ r: "needs-you", note: "Epic's checkout did not open", ordered: false }); const r = await ap.run("manual");
    assert.deepEqual(calls.map(c => c[0]), ["batch", "one", "one"], "falls back to one page per game"); assert.deepEqual(r.items.map(x => x.r), ["looted", "looted"]); }
  { const { ap, calls } = mk({ r: "needs-you", note: "Epic shows a captcha", ordered: false }); const r = await ap.run("manual");
    assert.deepEqual(calls.map(c => c[0]), ["batch"], "no second knock after a captcha"); assert.deepEqual(r.items.map(x => x.r), ["needs-you", "needs-you"]); }
  { const { ap, calls } = mk({ r: "needs-you", note: "Epic's checkout showed an error", ordered: true }); await ap.run("manual");
    assert.deepEqual(calls.map(c => c[0]), ["batch"], "an order was placed: no second order, the library decides"); }
  assert.equal(claimers.epicCheckoutUrl(withIds.map(o => ({ epic: o.epic }))), `https://store.epicgames.com/purchase?offers=1-${NS}-${ID1}&offers=1-${NS}-${ID2}&showNavigation=true`);
  assert.equal(claimers.epicCheckoutUrl([{ epic: { ns: "x", id: "y" } }]), "", "only real Epic ids");
  const page = (states, frames = []) => { let i = 0; return { open: async () => ({ main: async () => states[Math.min(i++, states.length - 1)], frames: () => frames, close() {} }) }; };
  const items = withIds.map(o => ({ epic: o.epic }));
  assert.deepEqual(await claimers.epicBatch({ ...page([{ order: true, clicked: "order" }, { thanks: true }]), items, tick: 1 }), { r: "pressed", ordered: true });
  assert.equal((await claimers.epicBatch({ ...page([{ login: true }]), items, tick: 1 })).r, "signed-out");
  assert.equal((await claimers.epicBatch({ ...page([{ login: true }, { login: true }, { thanks: true }]), items, tick: 1 })).r, "pressed", "a good sign-in passes the sign-in address by itself");
  assert.equal((await claimers.epicBatch({ ...page([{ captcha: true }]), items, tick: 1 })).note, "Epic shows a captcha");
  const slow = await claimers.epicBatch({ ...page([{}]), items, tick: 1, limit: 20 });
  assert.equal(slow.r, "needs-you"); assert.equal(slow.ordered, false);
}

/* Pause for 24 h from the tray: no runs on their own (spotted or daily) until then; Loot now still runs; resume clears it. */
{
  const { ap, calls, tick } = rig({ "Epic Games": async () => ({ r: "pressed" }), GOG: async () => ({ r: "pressed" }) });
  ap.set("Epic Games", true, true);
  const st = ap.pauseFor(24 * 36e5); assert.equal(st.pauseUntil, T0 + 24 * 36e5);
  const r = await ap.run("spotted"); assert.equal(r.paused, true); assert.equal(calls.length, 0, "paused: nothing runs on its own");
  await ap.run("manual"); assert.ok(calls.length > 0, "Loot now still runs while paused");
  tick(25 * 36e5); assert.equal(ap.state().pauseUntil, 0, "the pause ends by itself");
  ap.pauseFor(36e5); assert.ok(ap.state().pauseUntil > 0); ap.pauseFor(0); assert.equal(ap.state().pauseUntil, 0, "resume");
  ap.stop();
}

// The hand-off after a stuck run: one Epic checkout for the Epic games with ids, then the other games' own pages.
{
  const ns = "a".repeat(32), id = n => String(n).repeat(32).slice(0, 32);
  const items = [
    { s: "Epic Games", r: "needs-you", u: "https://store.epicgames.com/p/one", epic: { ns, id: id(1) } },
    { s: "Epic Games", r: "pressed", u: "https://store.epicgames.com/p/two", epic: { ns, id: id(2) } },
    { s: "Epic Games", r: "needs-you", u: "https://store.epicgames.com/p/three" },
    { s: "GOG", r: "failed", u: "https://www.gog.com/en/game/four" },
    { s: "Epic Games", r: "looted", u: "https://store.epicgames.com/p/five", epic: { ns, id: id(5) } },
    { s: "GOG", r: "signed-out", u: "https://www.gog.com/en/game/six" },
  ];
  assert.deepEqual(claimers.handOffUrls(items), [
    "https://store.epicgames.com/purchase?offers=1-" + ns + "-" + id(1) + "&offers=1-" + ns + "-" + id(2) + "&showNavigation=true",
    "https://store.epicgames.com/p/three", "https://www.gog.com/en/game/four"], "hand-off pages");
  assert.deepEqual(claimers.handOffUrls([]), []); assert.deepEqual(claimers.handOffUrls(null), []);
}

// 31 Dec 2026: woken up, Epic looked signed out and the game waited for hours. Now: the checkout is asked too, a sign-in
// that is there is not asked for again, the game is tried again after 15 minutes, and "Loot now" tries at once.
{
  const EP = { ns: "a".repeat(32), id: "b".repeat(32) };
  const mk = ({ batch, lib }) => { let clock = T0, page = { r: "signed-out" }; const calls = [], notes = [];
    const ap = createAutopilot({ file: tmp(), offers: async () => [offer("e1", "Epic Games", "Alpha Quest", { epic: EP })], library: async () => lib(clock), readLibraries: async () => lib(clock),
      claimable: (o, n) => claimable(o, n), ownedIn, now: () => clock, rereads: [], notify: r => notes.push(r),
      steps: { "Epic Games": async () => { calls.push("page"); return page; }, "Epic Games:batch": async () => { calls.push("checkout"); return batch; } } });
    ap.set("Epic Games", true, true); ap._data().lastDailyAt = T0 + 9e9;
    return { ap, calls, notes, tick: ms => { clock += ms; }, page: p => { page = p; } }; };
  const inNow = c => ({ "Epic Games": { at: c, games: [] } }), out = () => ({ "Epic Games": { at: 5, stale: true, games: [] } });

  { const { ap, calls } = mk({ batch: { r: "pressed", ordered: true }, lib: inNow });
    const x = (await ap.run("spotted")).items[0]; assert.deepEqual(calls, ["page", "checkout"]); assert.equal(x.r, "pressed", "the checkout had the sign-in"); ap.stop(); }

  { const { ap, calls, page } = mk({ batch: { r: "pressed", ordered: true }, lib: inNow });
    page({ r: "needs-you", soon: true, unopened: true, saw: { btn: "get" }, note: "Epic's checkout did not open" });
    const x = (await ap.run("spotted")).items[0]; assert.deepEqual(calls, ["page", "checkout"], "the button did nothing: the checkout is opened by its address"); assert.equal(x.r, "pressed"); assert.equal(x.saw.btn, "get"); ap.stop(); }

  { const { ap, calls, notes, tick, page } = mk({ batch: { r: "signed-out" }, lib: inNow });
    const x = (await ap.run("spotted")).items[0]; assert.equal(x.r, "failed"); assert.match(x.note, /did not pick up your sign-in/); assert.equal(notes.length, 0, "it tries again before it bothers you");
    calls.length = 0; tick(10 * 60000); await ap.look(); assert.deepEqual(calls, [], "not before 15 minutes");
    tick(5 * 60000); await ap.look(); assert.equal(calls.length, 2, "tried again");
    for (let i = 0; i < 6; i++) { tick(16 * 60000); await ap.look(); }
    assert.equal(calls.length, 6, "three retries, no more"); assert.equal(notes.length, 1, "told once, when the retries are used up");
    page({ r: "pressed" }); await ap.run("manual"); assert.equal(calls.length, 7, "Loot now tries at once"); ap.stop(); }

  { let signed = false; const { ap, calls, notes, tick } = mk({ batch: { r: "signed-out" }, lib: c => signed ? inNow(c) : out() });
    assert.equal((await ap.run("spotted")).items[0].r, "signed-out", "really signed out"); assert.equal(notes.length, 1);
    for (let i = 0; i < 5; i++) { tick(16 * 60000); await ap.look(); }
    assert.equal(notes.length, 2, "once more at the end, not every time");
    calls.length = 0; tick(60000); await ap.look(); assert.equal(calls.length, 0);
    signed = true; tick(60000); await ap.look(); assert.ok(calls.length > 0, "signed in on the store's own page: tried again without being told"); ap.stop(); }

  { const { ap, tick, calls } = mk({ batch: { r: "signed-out" }, lib: inNow });
    await ap.run("spotted"); ap.pauseFor(36e5); calls.length = 0; tick(20 * 60000); await ap.look(); assert.equal(calls.length, 0, "paused is paused"); ap.stop(); }
}

// Signed out: the games wait until the store is signed in again, then go straight away, not hours later.
{
  let out = true;
  const { ap, calls, tick } = rig({ GOG: async () => out ? { r: "signed-out" } : { r: "pressed" } });
  ap.set("GOG", true, true);
  await ap.run("spotted"); assert.equal(calls.length, 1);
  tick(60000); await ap.run("spotted"); assert.equal(calls.length, 1, "a signed-out game waits");
  out = false; tick(60000); await ap.signedIn("GOG"); assert.equal(calls.length, 2, "signed in again: tried at once");
  assert.equal(await ap.signedIn("Epic Games"), null, "a store with autopilot off is left alone");
  ap.stop();
}

/* itch.io against stand-in pages: game page, purchase page, download page, one press on each. */
const HOME = "x.itch.io", ECHO = "https://x.itch.io/echo";
const itchBase = { ready: true, host: HOME, at: "game", price: 0, buy: false, skip: false, claim: false, account: false, owned: false, files: false, captcha: false, missing: false };
const GAME = { ...itchBase, buy: true }, BUY = { ...itchBase, at: "purchase", skip: true }, CLAIM = { ...itchBase, at: "download", price: null, claim: true, files: true }, MINE = { ...CLAIM, claim: false };
function itchRun(pages, opts = {}) {
  let at = 0, closed = false; const clicks = [];
  const page = { main: async js => { if (js === claimers.ITCH_PAGE) return pages[at]; clicks.push(["buy", "skip", "claim"].find(k => claimers.ITCH_CLICK(k) === js)); if (at < pages.length - 1) at++; return true; }, frames: () => [], close: () => { closed = true; } };
  return claimers.itch({ open: async () => page, url: ECHO, tick: 1, limit: 60, ...opts }).then(r => ({ ...r, clicks, closed }));
}
{
  const r = await itchRun([GAME, BUY, CLAIM, MINE]);
  assert.equal(r.r, "pressed"); assert.deepEqual(r.clicks, ["buy", "skip", "claim"], "each button once"); assert.ok(r.closed);
  assert.equal((await itchRun([GAME, BUY, CLAIM, { ...itchBase, host: "itch.io", at: "site", price: null }])).r, "pressed", "itch.io's front page after Claim: the library decides");
  assert.equal((await itchRun([GAME, BUY, CLAIM, { ...itchBase, claimed: true }])).r, "pressed", "You claimed this game, on whichever page it is said");
  assert.equal((await itchRun([GAME, BUY, { ...MINE, claimed: true }])).r, "already", "claimed before: nothing to press");
  assert.equal((await itchRun([{ ...GAME, owned: true }, BUY, MINE])).r, "already", "owned, on a game page that still offers the download button");
  assert.deepEqual((await itchRun([GAME, { ...GAME, skip: true }, CLAIM, MINE])).clicks, ["buy", "skip", "claim"], "the purchase box on top of the game page");
  const out = await itchRun([GAME, BUY, { ...CLAIM, account: true }]);
  assert.equal(out.r, "signed-out"); assert.deepEqual(out.clicks, ["buy", "skip"], "Create account is never pressed");
  assert.equal((await itchRun([{ ...GAME, buy: false, owned: true }])).r, "already");
  assert.equal((await itchRun([{ ...GAME, owned: true }, BUY, CLAIM, MINE])).r, "pressed", "a description that says you own this is not ownership");
  const paid = await itchRun([{ ...GAME, price: 499 }]);
  assert.equal(paid.r, "ended"); assert.deepEqual(paid.clicks, [], "a game with a price is left alone");
  const paidLater = await itchRun([GAME, { ...BUY, price: 499 }]);
  assert.equal(paidLater.r, "ended"); assert.deepEqual(paidLater.clicks, ["buy"], "also when the sale ends on the way");
  assert.deepEqual((await itchRun([{ ...GAME, price: null }])).clicks, [], "no price read: nothing is pressed");
  assert.match((await itchRun([GAME, BUY, MINE])).note, /nothing to claim/);
  assert.match((await itchRun([{ ...GAME, captcha: true }])).note, /captcha/);
  assert.equal((await itchRun([GAME, BUY, CLAIM])).r, "needs-you", "Claim pressed but the page never changed");
  assert.equal((await itchRun([{ ...GAME, host: "evil.example" }])).r, "needs-you");
  for (const u of ["https://evil.example/echo", "https://itch.io/b/1/bundle", "http://x.itch.io/echo", ""]) assert.equal((await claimers.itch({ open: async () => { throw new Error("opened"); }, url: u, tick: 1 })).note, "Not an itch.io game page");
}
/* An itch.io game counts as looted by its page address, also when the store writes its title differently. */
{
  const lib = { "itch.io": { games: [{ t: "ECHO: the full game", link: "https://X.itch.io/echo" }] } };
  const { ap, calls } = rig({ "itch.io": async () => ({ r: "pressed" }) }, { after: () => lib });
  ap.set("itch.io", true, true);
  assert.equal((await ap.run("manual")).items[0].r, "looted"); assert.equal(calls.length, 1);
  assert.equal(ownedIn(lib, { s: "itch.io", t: "Echo", u: "https://x.itch.io/echo-2" }), false, "another page of the same maker is another game");
  assert.equal(ownedIn({ "itch.io": { games: [{ t: "A" }] } }, { s: "itch.io", t: "B", u: "" }), false, "no address never matches");
  ap.stop();
}

/* The list was read before you took the games yourself in the browser: they are neither tried nor handed back as "needs you". */
{
  const both = lib => add(add(lib, "Epic Games", "Alpha Quest"), "Epic Games", "Beta Run");
  const { ap, calls } = rig({ "Epic Games": async () => ({ r: "needs-you", note: "x" }) }, { after: both, early: true });
  ap.set("Epic Games", true, true);
  const r = await ap.run("manual");
  assert.equal(calls.length, 0, "a fresh read first"); assert.equal(r.items.length, 0); ap.stop();
}
/* The step did not recognise the page, but the library read after the run lists the game: yours. */
{
  const { ap } = rig({ "Epic Games": async ({ url }) => /e1$/.test(url) ? { r: "needs-you", note: "nothing to claim" } : { r: "pressed" } }, { after: lib => add(add(lib, "Epic Games", "Alpha Quest"), "Epic Games", "Beta Run") });
  ap.set("Epic Games", true, true);
  assert.deepEqual((await ap.run("manual")).items.map(x => [x.r, x.note]), [["already", ""], ["looted", ""]]); ap.stop();
}

/* Two stores in one run: the first store's library is read, and the page told, before the second store starts. A GOG visit
   that covers several games never makes a game yours by itself; a game's own page does. */
{
  const seen = [];
  const { ap, reads, pushes } = rig({ "Epic Games": async () => { seen.push(["epic", reads.length]); return { r: "already" }; }, GOG: async () => { seen.push(["gog", reads.length, pushes[pushes.length - 1].mine.join()]); return { r: "already" }; } }, { after: lib => lib });
  ap.set("Epic Games", true, true); ap.set("GOG", true, true);
  await ap.run("manual");
  assert.equal(seen[seen.length - 1][0], "gog"); assert.equal(seen[seen.length - 1][1], 2, "Epic was read again before GOG began"); assert.equal(seen[seen.length - 1][2], "e1,e2");
  assert.deepEqual(ap.state().mine, ["e1", "e2"]); ap.stop();
}

/* The scripts put into the stores' pages are text here, so a slip in one shows only when a page runs it. Until 29 Dec 2026
   Epic's checkout script had such a slip (a lost backslash) and never ran: no Epic game was ever claimed. */
{
  const vm = await import("node:vm"), all = [claimers.EPIC_PAGE, claimers.EPIC_CHECKOUT, claimers.EPIC_CHECKOUT_ALL, claimers.EPIC_RENEW("https://store.epicgames.com/en-US/p/x"), claimers.ITCH_PAGE, claimers.PS_PAGE, claimers.PS_OPEN("https://store.playstation.com/"), ...["add", "pick", "signin"].map(claimers.PS_CLICK), ...["get", "eula", "yes", "continue"].map(claimers.EPIC_CLICK), ...["buy", "skip", "claim"].map(claimers.ITCH_CLICK)];
  for (const js of all) assert.doesNotThrow(() => new vm.Script(js), js.slice(0, 200));
}
/* Epic asks money: nothing is ordered, and the daily catch-up looks again. A price shown for a moment does not stop it. */
{
  const buy = [{ url: "https://www.epicgames.com/purchase?x", state: { order: true, paid: true } }];
  const p = epicPage({ main: () => base, frames: () => buy });
  const r = await claimers.epic({ open: p.open, url: "https://store.epicgames.com/en-US/p/x", tick: 1 });
  assert.equal(r.r, "ended"); assert.equal(r.soon, true); assert.match(r.note, /nothing was ordered/);
  let n = 0;
  const q = epicPage({ main: () => base, frames: () => [{ url: buy[0].url, state: ++n < 3 ? { order: true, paid: true } : n === 3 ? { order: true, clicked: "order" } : { thanks: true } }] });
  assert.equal((await claimers.epic({ open: q.open, url: "https://store.epicgames.com/en-US/p/x", tick: 1 })).r, "pressed");
  const items = [{ epic: { ns: "a".repeat(32), id: "b".repeat(32) } }];
  const b = await claimers.epicBatch({ open: async () => ({ main: async () => ({ order: true, paid: true }), frames: () => [], close() {} }), items, tick: 1 });
  assert.equal(b.ordered, false); assert.equal(b.r, "needs-you"); assert.match(b.note, /price/);
}
/* A page that did not load at 8:00 is tried again by the catch-up at 11:30; a captcha is not. */
{
  for (const [soon, again] of [[true, 1], [undefined, 0]]) {
    const e = rig({ "Epic Games": async () => ({ r: "needs-you", note: "x", soon }) });
    e.ap.set("Epic Games", true, true); await e.ap.run("spotted"); const first = e.calls.length;
    e.tick(3 * 36e5); await e.ap.run("daily"); assert.equal(e.calls.length > first ? 1 : 0, again); e.ap.stop();
  }
}
/* "Already claimed" from GOG is about its giveaway of the moment: a game that is not in the library is handed over. */
{
  const { ap } = rig({ GOG: async () => ({ r: "already" }) }, { after: lib => lib });
  ap.set("GOG", true, true);
  const x = (await ap.run("manual")).items[0]; assert.equal(x.r, "needs-you"); assert.match(x.note, /not in your GOG library/); ap.stop();
}
/* A game spotted while a run is going gets a run of its own right after. */
{
  let list = [OFFERS[0]], go; const gate = new Promise(r => { go = r; }), calls = [];
  const ap = createAutopilot({ file: tmp(), offers: async () => list, library: async () => ({}), readLibraries: async () => ({}), claimable: (o, n) => claimable(o, n), ownedIn, now: () => T0,
    steps: { "Epic Games": async ({ url }) => { calls.push(url.slice(-2)); if (calls.length === 1) await gate; return { r: "needs-you", note: "x" }; } } });
  ap.set("Epic Games", true, true);
  const first = ap.run("spotted"); await new Promise(r => setTimeout(r, 10));
  list = OFFERS.slice(0, 2); assert.equal(ap.run("spotted"), first); go(); await first; await new Promise(r => setTimeout(r, 30));
  assert.deepEqual(calls, ["e1", "e2"]); ap.stop();
}

// 31 Dec 2026: an update tries again what the last version gave up on, and a library that lists a game late is read again.
{
  const file = tmp(), offers = async () => [offer("e1", "Epic Games", "Alpha Quest")]; let clock = T0, calls = 0, answer = { r: "needs-you", soon: true, note: "x" }, lib = {};
  const make = version => { const ap = createAutopilot({ file, version, offers, library: async () => lib, readLibraries: async () => lib, claimable: (x, n) => claimable(x, n), ownedIn, now: () => clock, rereads: [], steps: { "Epic Games": async () => { calls++; return answer; } } }); ap._data().lastDailyAt = T0 + 9e9; return ap; };
  let ap = make("1"); ap.set("Epic Games", true, true); await ap.run("spotted");
  for (let i = 0; i < 6; i++) { clock += 16 * 60000; await ap.look(); }
  assert.equal(calls, 4, "one try and three retries"); ap.stop();
  ap = make("1"); await ap.look(); assert.equal(calls, 4, "the same version stays with that"); ap.stop();
  ap = make("2"); await ap.look(); assert.equal(calls, 5, "a new version tries again"); 
  lib = add({}, "Epic Games", "Alpha Quest"); clock += 60000; await ap.look();
  const x = ap.state().runs[0].items[0]; assert.equal(x.r, "already", "taken meanwhile: no longer waiting for you"); assert.equal(calls, 5); ap.stop();
}
{
  let reads = 0; const ap = createAutopilot({ file: tmp(), offers: async () => [offer("g1", "GOG", "Late Quest")], library: async () => ({}), readLibraries: async () => ++reads < 3 ? {} : add({}, "GOG", "Late Quest"),
    claimable: (x, n) => claimable(x, n), ownedIn, now: () => T0, rereads: [1, 1], steps: { GOG: async () => ({ r: "pressed" }) } });
  ap.set("GOG", true, true); assert.equal((await ap.run("spotted")).items[0].r, "looted", "listed a moment later: looted, not a different game"); ap.stop();
}
// "Loot now" also tries a game that was left to you (a captcha that may be gone); the runs by themselves do not.
{
  const { ap, calls, tick } = rig({ GOG: async () => ({ r: "needs-you", note: "a captcha" }) });
  ap.set("GOG", true, true); await ap.run("spotted"); const n = calls.length;
  tick(60000); await ap.run("spotted"); assert.equal(calls.length, n); await ap.run("manual"); assert.ok(calls.length > n); ap.stop();
}
// A game left to you is tried once more by a new version, by itself, and then left to you again.
{
  const file = tmp(); let clock = T0, calls = 0;
  const make = version => { const ap = createAutopilot({ file, version, offers: async () => [offer("e1", "Epic Games", "Alpha Quest")], library: async () => ({}), readLibraries: async () => ({}), claimable: (x, n) => claimable(x, n), ownedIn, now: () => clock, rereads: [], steps: { "Epic Games": async () => { calls++; return { r: "needs-you", note: "Epic shows a captcha" }; } } }); ap._data().lastDailyAt = T0 + 9e9; return ap; };
  let ap = make("1"); ap.set("Epic Games", true, true); await ap.run("spotted"); clock += 36e5; await ap.look(); assert.equal(calls, 1); ap.stop();
  ap = make("2"); await ap.look(); assert.equal(calls, 2, "once more after the update");
  for (let i = 0; i < 3; i++) { clock += 36e5; await ap.look(); } assert.equal(calls, 2, "and no more than that"); ap.stop();
}
/* PlayStation: one switch for both lists, only what is free to keep, and never without a membership once that is known. */
{
  const { psFree, psKey, psUrl } = await import("../extension/claims.js");
  const ps = (id, title, extra = {}) => ({ id, store: "PlayStation Plus", title, kind: "game", platform: "PlayStation", needs: "Needs PS Plus", url: "https://store.playstation.com/en-us/search/" + id, from: new Date(T0 - day).toISOString(), to: new Date(T0 + day).toISOString(), ...extra });
  const LIST = [ps("p1", "Tony Hawk’s Pro Skater 3+4"), ps("p2", "Dead Island 2"), ps("p3", "Later", { from: new Date(T0 + day / 2).toISOString() }), ps("p4", "Open Game", { store: "PlayStation", needs: undefined }), ps("p5", "Always Free", { store: "PlayStation", needs: undefined, duration: "always", to: undefined })];
  let library = { PlayStation: { at: T0, games: [{ t: "Dead Island 2 PS4 & PS5", link: "https://store.playstation.com/en-il/product/X1" }] }, "PlayStation Plus": { at: T0, games: [{ t: "Old One" }] } };
  const calls = [], ap = createAutopilot({ file: tmp(), offers: async () => LIST, library: async () => library, claimable: (o, now, lib) => claimable(o, now) || psFree(o, now, lib), ownedIn, now: () => T0, rereads: [],
    readLibraries: async () => { if (calls.length) library = { ...library, PlayStation: { at: T0, games: [...library.PlayStation.games, { t: "Tony Hawk's™ Pro Skater™ 3 + 4" }] } }; return library; },
    steps: { PlayStation: async x => { calls.push(x.title); return { r: "pressed" }; } } });
  assert.equal(ap.set("PlayStation Plus", true, true).ok, false, "PS Plus has no switch of its own");
  assert.equal(ap.set("PlayStation", true).error, "needs-consent"); ap.set("PlayStation", true, true);
  const r = await ap.run("manual"); ap.stop();
  assert.deepEqual(calls, ["Tony Hawk’s Pro Skater 3+4", "Open Game"], "owned, not started and always-free games are left out");
  assert.deepEqual(r.items.map(x => x.r), ["looted", "pressed"], "looted only when the library lists it, also under Sony's spelling");
  assert.equal(psFree(LIST[0], T0, { "PlayStation Plus": { games: [], member: false } }), false, "not a member");
  assert.equal(psFree(LIST[0], T0, {}, true), false, "no notification before the membership is known");
  assert.equal(psKey("Ghost of Yōtei Legends (PS5)"), psKey("Ghost of Yōtei Legends")); assert.notEqual(psKey("Dead Island 2 Gold Edition"), psKey("Dead Island 2"));
  assert.equal(psUrl(LIST[1].url, library), "https://store.playstation.com/en-il/search/p2", "your own country's store"); assert.equal(psUrl(LIST[1].url, {}), LIST[1].url);
}
/* The one-button stores: what is looted there, the Microsoft Store under Xbox's switch, and Meta, whose own page has the last word. */
{
  const { storeFree } = await import("../extension/claims.js");
  const vr = offer("m1", "Meta", "Shark VR", { platform: "VR", url: "https://www.meta.com/en-gb/experiences/pcvr/x/1/" }), ms = offer("x1", "Microsoft Store", "Box", { url: "https://www.xbox.com/en-US/games/store/box/9NMSM9FHGQX4" });
  const LIST = [vr, ms, offer("s1", "Steam", "Delta: The Game", { url: "https://store.steampowered.com/app/77/D/" }), offer("w1", "Xbox Free Play Days", "Weekend", { platform: "Xbox", url: ms.url }), offer("m2", "Meta", "Old", { platform: "VR", url: vr.url, from: "2025-08-12T00:00:00Z", to: undefined })];
  const calls = [], step = page => async x => { calls.push(x.title); return { r: "pressed", ...(page ? { page } : {}) }; };
  const ap = createAutopilot({ file: tmp(), offers: async () => LIST, library: async () => ({}), claimable: (o, now) => claimable(o, now) || storeFree(o, now), ownedIn, now: () => T0, rereads: [],
    readLibraries: async () => calls.length ? { Steam: { games: [{ t: "Delta", steam: "77" }] } } : {}, steps: { Meta: step(true), Xbox: step(false), Steam: step(false) } });
  for (const s of ["Meta", "Xbox", "Steam"]) ap.set(s, true, true);
  assert.equal(ap.set("Microsoft Store", true, true).ok, false, "it follows Xbox");
  const r = await ap.run("manual"); ap.stop();
  assert.deepEqual(calls.sort(), ["Box", "Delta: The Game", "Shark VR"], "no free weekend, nothing from long ago");
  assert.deepEqual(Object.fromEntries(r.items.map(x => [x.id, x.r])), { m1: "looted", x1: "pressed", s1: "looted" }, "Meta by its page, Steam by the app number in the library, the rest waits");
  assert.deepEqual(claimers.switched(["Xbox", "GOG"]), ["Xbox", "GOG", "Microsoft Store"]);
  for (const s of ["Steam", "IndieGala", "Stove", "Meta", "Xbox"]) for (const js of [claimers.button.LOOK(s), claimers.button.PRESS(s, "get"), claimers.button.FINISH(s, true)]) new Function("return " + js);
}
/* Always-free PlayStation games: ten a day after everything that ends, only in the daily catch-up or by hand, and two that
   do not work end them for the day, so a changed page never leaves a pile of games for the user. */
{
  const { psAlways } = await import("../extension/claims.js");
  const free = Array.from({ length: 25 }, (_, i) => ({ id: "f" + i, store: "PlayStation", title: "Free Game " + i, kind: "game", platform: "PlayStation", duration: "always", trust: "official", url: "https://store.playstation.com/en-us/concept/" + (i + 1) }));
  assert.equal(psAlways(free[0]), true); assert.equal(psAlways({ ...free[0], needs: "Needs PS Plus" }), false); assert.equal(psAlways({ ...free[0], url: "https://evil.example/" }), false);
  let clock = T0, answer = "pressed", got = []; const calls = [];
  const ap = createAutopilot({ file: tmp(), offers: async () => [], slow: async () => free, library: async () => ({ PlayStation: { games: got } }), readLibraries: async () => ({ PlayStation: { games: got } }), claimable, ownedIn, now: () => clock, rereads: [],
    steps: { PlayStation: async x => { calls.push(x.title); if (answer === "pressed") got = [...got, { t: x.title }]; return { r: answer }; } } });
  await ap.run("manual"); assert.equal(calls.length, 0, "off: nothing"); ap.set("PlayStation", true, true);
  await ap.run("spotted"); assert.equal(calls.length, 0, "a new list does not start them");
  assert.equal((await ap.run("manual")).items.filter(x => x.r === "looted").length, 10); assert.equal(calls[0], "Free Game 0");
  await ap.run("manual"); assert.equal(calls.length, 10, "ten a day, also by hand");
  clock += day; answer = "needs-you"; assert.equal((await ap.run("daily")).items.length, 2); assert.equal(calls.length, 12);
  clock += day; answer = "signed-out"; assert.equal((await ap.run("daily")).items.length, 1, "signed out is said once"); assert.equal(calls[12], "Free Game 12", "the two that did not work wait");
  clock += day; answer = "pressed"; await ap.run("daily"); assert.equal(calls.length, 23); ap.stop();
}
console.log("autopilot: all checks passed");
