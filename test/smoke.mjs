#!/usr/bin/env node
// Browser check: opens the built page with a stand-in Connector and stand-in store data, visits every tab, opens the
// main panels, and fails if the page throws an error or a tab comes up empty. No real store is contacted.
// Run: node test/smoke.mjs   (needs the "playwright" package; set CHROME to a browser path to use an installed one)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
let chromium;
try { ({ chromium } = await import("playwright")); }
catch (e) { ({ chromium } = await import(process.env.PLAYWRIGHT || "/opt/npm-tools/node_modules/playwright/index.mjs")); }
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const fails = [], check = (ok, what) => { if (!ok) fails.push(what); };
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".css": "text/css", ".png": "image/png", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json" };

for (const scheme of ["dark", "light", "phone"]) {
  const phone = scheme === "phone";
  const ctx = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: "block", colorScheme: "dark" } : { viewport: { width: 1440, height: 1000 }, serviceWorkers: "block", colorScheme: scheme });
  await ctx.route("**/*", r => {
    const u = new URL(r.request().url());
    if (u.host !== "localhost:8765") return r.abort();                       // nothing outside the page itself
    if (u.pathname === "/session.json") return r.fulfill({ status: 404, body: "" });
    const f = path.join(ROOT, u.pathname === "/" ? "index.html" : decodeURIComponent(u.pathname));
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return r.fulfill({ status: 404, body: "" });
    r.fulfill({ status: 200, body: fs.readFileSync(f), contentType: TYPES[path.extname(f)] || "application/octet-stream" });
  });
  const page = await ctx.newPage(), errs = [];
  page.on("pageerror", e => errs.push(e.message));
  await page.addInitScript(() => {
    localStorage.setItem("fgr-welcome", "1");
    const G = (t, id, tags) => ({ t, steam: id, kind: "game", tags, score: 88, rc: 4000 });
    const library = { Steam: { at: Date.now(), games: [G("Sample Quest", "11", ["RPG", "Indie"]), G("Sample Racer", "12", ["Racing"]), G("Sample Tactics", "13", ["Strategy", "Turn-Based"])], ids: [], total: 3, named: 3 }, "Epic Games": { at: Date.now(), games: [{ t: "Sample Quest", kind: "game" }], total: 1, named: 1 } };
    const status = {}; for (const k of ["Epic Games", "Steam", "GOG", "itch.io"]) status[k] = { state: k === "GOG" ? "out" : "in", user: "tester" };
    window.addEventListener("message", e => { const d = e.data; if (!d || d.fgrApp !== true) return;
      const reply = x => setTimeout(() => window.postMessage({ fgrExt: true, ...x }, location.origin), 50);
      if (d.ask === "status" || d.ask === "check") reply({ kind: d.ask, status }); if (d.ask === "library") reply({ kind: "library", library }); });
    document.addEventListener("DOMContentLoaded", () => window.postMessage({ fgrExt: true, kind: "hello", version: "9.9.9" }, location.origin));
  });
  await page.goto("http://localhost:8765/index.html");
  await page.waitForTimeout(2500);
  if (phone) {   // on a phone-sized screen nothing may stick out past the right edge
    for (const t of ["live", "play", "library", "releases", "deals", "sources", "stats", "devices", "clips"]) {
      await page.evaluate(t => { ui.tab = t; render(); }, t); await page.waitForTimeout(350);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      check(over <= 2, `phone: ${t} fits the screen (sticks out by ${over}px)`);
    }
    check(errs.length === 0, `phone: no page errors (${errs.slice(0, 3).join(" | ")})`);
    await ctx.close(); continue;
  }
  check(await page.evaluate(() => document.documentElement.dataset.theme) === scheme, `${scheme}: colours follow the device`);
  check(await page.evaluate(() => typeof offers !== "undefined" && offers.length > 0), `${scheme}: the free games list loaded`);
  const TABS = ["live", "library", "releases", "deals", "sources", "stats", "play", "clips", "devices"];
  for (let i = 0; i < TABS.length; i++) {
    await page.keyboard.press(String(i + 1)); await page.waitForTimeout(450);
    const v = await page.evaluate(t => { const el = document.getElementById("view-" + t); return { tab: ui.tab, shown: !!el && !el.hidden, text: el ? el.innerText.trim().length : 0 }; }, TABS[i]);
    check(v.tab === TABS[i] && v.shown && v.text > 40, `${scheme}: tab ${i + 1} (${TABS[i]}) opens with content`);
  }
  await page.keyboard.press("1"); await page.waitForTimeout(300);
  check(await page.$$eval("#live .card", l => l.length) > 0, `${scheme}: free games are listed`);
  await page.evaluate(() => { ui.run = true; render(); }); await page.waitForTimeout(300);
  await page.keyboard.press("Control+k"); await page.waitForTimeout(150);
  check(await page.$eval("#kveil", e => !e.hidden), `${scheme}: Ctrl K opens the search`);
  await page.keyboard.type("my lib"); await page.keyboard.press("Enter"); await page.waitForTimeout(250);
  check(await page.evaluate(() => ui.tab === "play" && $("kveil").hidden), `${scheme}: Ctrl K search goes to a section`);
  await page.keyboard.press("1"); await page.evaluate(() => { ui.run = true; render(); }); await page.waitForTimeout(300);
  check(await page.$eval("#run", e => !e.hidden && /Loot run/.test(e.textContent)), `${scheme}: the loot run opens`);
  { const t1 = await page.$eval(".onetap h3", e => e.textContent).catch(() => "");
    check(!!t1, `${scheme}: the one-tap queue shows a game`);
    if (await page.$('[data-act="ot-skip"]')) { await page.click('[data-act="ot-skip"]'); await page.waitForTimeout(200);
      check(await page.$eval(".onetap h3", e => e.textContent) !== t1, `${scheme}: Skip moves the one-tap queue on`); } }
  // "Loot all" only opens the run: the number to loot stays, no word says "in your library", and the details offer the store's page first.
  { const r = await page.evaluate(async () => { const n = () => collectTargets(Date.now()).filter(o => !gotIt(o)).length, was = n(); document.getElementById("collect").click(); await new Promise(f => setTimeout(f, 300));
      const hub = document.getElementById("homehub").textContent, o = collectTargets(Date.now()).find(o => !gotIt(o)); if (!o) return { none: true }; ui.open = o.id; renderDossier();
      const d = document.getElementById("veil"), out = { was, now: n(), toast: $("toast").textContent, hub, mine: /In your (library|account)/.test(d.textContent), first: (d.querySelector(".dbody .btn") || {}).textContent }; ui.open = null; renderDossier(); return out; });
    check(!r.none, `${scheme}: there is a game to loot`);
    check(r.was === r.now && new RegExp("Loot all " + r.was + "(?!\\d)").test(r.hub), `${scheme}: Loot all does not count games as looted (${r.was} → ${r.now})`);
    check(!/library/i.test(r.toast), `${scheme}: Loot all does not say the games are in your library ("${r.toast}")`);
    check(!r.mine && /^Loot it on /.test(r.first || ""), `${scheme}: a game that is not yours offers the store page first ("${r.first}")`); }
  { const g = await page.evaluate(() => [...document.getElementById("genre").options].map(o => o.value.toLowerCase())); check(new Set(g).size === g.length && !g.includes("role-playing"), `${scheme}: every genre is listed once`); }
  await page.evaluate(() => { ui.run = false; render(); });
  await page.click("#live .card .cover, #live .card"); await page.waitForTimeout(500);
  check(await page.$$eval(".x", l => l.some(e => e.offsetParent)), `${scheme}: a game's details open`);
  await page.keyboard.press("Escape"); await page.waitForTimeout(200);
  await page.keyboard.press("2"); await page.waitForTimeout(400);
  check(await page.$$eval("#pgrid .lcard", l => l.length) >= 3, `${scheme}: library games are shown`);
  check(await page.evaluate(() => playEntries().some(g => g.alts && g.alts.length)), `${scheme}: a game owned in two stores is one card`);
  await page.evaluate(() => { ui.tab = "play"; render(); }); await page.waitForTimeout(300); await page.click("#pgrid .lcard .cover"); await page.waitForTimeout(400);
  check(await page.evaluate(() => { const v = document.getElementById("gameveil"); return !v.hidden && /Where you own it/.test(v.textContent); }), `${scheme}: a library game opens its game page`);
  await page.keyboard.press("Escape"); await page.waitForTimeout(200);
  check(await page.evaluate(() => document.getElementById("gameveil").hidden), `${scheme}: Escape closes the game page`);
  const sizes = await page.evaluate(async () => { const r = document.getElementById("csize"), w = () => document.querySelector("#pgrid .lcard").getBoundingClientRect().width, out = [];
    for (const v of [150, 260]) { r.value = v; r.dispatchEvent(new Event("input", { bubbles: true })); await new Promise(f => setTimeout(f, 50)); out.push(Math.round(w())); } return out; });
  check(sizes[0] === 150 && sizes[1] === 260, `${scheme}: the cover size slider resizes the covers (${sizes.join(" → ")})`);
  // "Hidden" must mean hidden: a store switched off, a game marked "not for me" and one marked "not available" may not appear in any list.
  const leak = await page.evaluate(async () => {
    const now = Date.now(), t = collectTargets(now), a = t[0], b = t[1]; if (!a || !b) return ["no offers to test with"];
    const store = offers.find(o => isLive(o, now) && o.store !== a.store && o.store !== b.store && !gotIt(o) && !owned(o)).store;
    marks.off[store] = true; (marks.meta[a.id] = marks.meta[a.id] || {}).hide = true; (marks.meta[b.id] = marks.meta[b.id] || {}).na = true; const bad = [];
    const scan = where => { for (const el of document.querySelectorAll("[data-open],[data-claim],[data-gotit]")) { if (!el.offsetParent) continue; const id = el.dataset.open || el.dataset.claim || el.dataset.gotit, o = offers.find(x => x.id === id); if (!o) continue;
      if (o.store === store && !gotIt(o) && !owned(o)) bad.push(where + ": hidden store " + store); if (id === a.id) bad.push(where + ": game marked not for me"); if (id === b.id && where !== "all offers") bad.push(where + ": game marked not available"); } };
    for (const k of ["all", "game", "loot", "asset"]) { ui.tab = "live"; ui.kind = k; ui.run = false; render(); scan("live " + k); }
    ui.kind = "all"; ui.run = true; render(); scan("claim run"); ui.run = false; ui.tab = "library"; ui.state = "all"; render(); scan("all offers"); ui.tab = "play"; render(); scan("library");
    delete marks.off[store]; delete marks.meta[a.id].hide; delete marks.meta[b.id].na; ui.tab = "live"; render(); return [...new Set(bad)];
  });
  check(leak.length === 0, `${scheme}: nothing hidden leaks into a list (${leak.slice(0, 4).join(" | ")})`);
  // Every count on a filter button is what pressing it shows (27 Nov: "AAA 2" showed nothing, "AA 7" showed 2).
  const miscount = await page.evaluate(() => {
    const bad = [], c = el => +((el.querySelector(".c") || {}).textContent || NaN);
    const libN = () => { const all = document.querySelector('#lmore [data-act="lall"]'); return all ? +all.textContent.match(/\d+/)[0] : document.querySelectorAll("#library .card").length; };   // the library shows 120 at first, with "Show all N"
    ui.tab = "library"; ui.q = ""; ui.genre = ""; ui.state = "all"; ui.tier = "all"; render();
    for (const v of [...document.querySelectorAll("#tiers [data-tier]")].map(b => b.dataset.tier)) { ui.tier = v; render(); const btn = document.querySelector(`#tiers [data-tier="${v}"]`), n = libN(); if (btn && c(btn) !== n) bad.push(`class ${v}: says ${c(btn)}, shows ${n}`); }
    ui.tier = "all";
    for (const v of [...document.querySelectorAll("#states [data-state]")].map(b => b.dataset.state)) { ui.state = v; render(); const btn = document.querySelector(`#states [data-state="${v}"]`), n = libN(); if (btn && c(btn) !== n) bad.push(`status ${v}: says ${c(btn)}, shows ${n}`); }
    ui.state = "all"; ui.tab = "live"; ui.store = "all"; ui.plat = "all"; ui.dur = "all";
    for (const v of [...document.querySelectorAll("#kinds [data-kind]")].map(b => b.dataset.kind)) { ui.kind = v; render(); const btn = document.querySelector(`#kinds [data-kind="${v}"]`), n = document.querySelectorAll("#live .card").length; if (btn && c(btn) !== n) bad.push(`live ${v}: says ${c(btn)}, shows ${n}`); }
    ui.kind = "all"; render(); return bad;
  });
  check(miscount.length === 0, `${scheme}: filter counts match the cards shown (${miscount.slice(0, 4).join(" | ")})`);
  // Live drops: a game you got moves below the ones still to loot, at once, under "Already yours"; the two badges never overlap.
  const order = await page.evaluate(() => {
    const had = JSON.stringify(marks.meta), ids = () => [...document.querySelectorAll("#live .card")].map(c => c.dataset.open), was = { kind: ui.kind, dur: ui.dur };
    ui.tab = "live"; ui.kind = "game"; ui.dur = "limited"; render();
    const first = ids().find(id => !heldRank(offers.find(o => o.id === id))); if (!first) return ["no game to test with"];
    (marks.meta[first] = marks.meta[first] || {}).got = true; render();
    const ranks = ids().map(id => heldRank(offers.find(o => o.id === id))), bad = [];
    if (ranks.some((r, i) => i && r < ranks[i - 1])) bad.push("owned games mixed in: " + ranks.join(""));
    if (!ranks.includes(2)) bad.push("the marked game is gone");
    if (document.querySelectorAll("#live .heldhead").length !== 1) bad.push("no single Already yours heading");
    for (const b of document.querySelectorAll("#live .badges")) { const [x, y] = [...b.children].map(e => e.getBoundingClientRect()); if (x && y && x.right > y.left && x.bottom > y.top) { bad.push("badges overlap"); break; } }
    marks.meta = JSON.parse(had); Object.assign(ui, was); render(); return bad; });
  check(order.length === 0, `${scheme}: Live drops puts games still to loot first (${order.join(" | ")})`);
  // Coming up next: the clock runs, and at zero the same row is a Loot it button: first the store's page, then the real game.
  const cd = await page.evaluate(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms)), keepUp = upcoming, keepOf = offers, keepLoad = window.FGR_RELOAD, bad = [], q = s => document.querySelector("#upcoming " + s); window.FGR_RELOAD = () => {};
    if (cdText(5 * 36e5 - 1000) !== "04:59:59" || cdText(50 * 36e5) !== "2d 2h") bad.push("clock text " + cdText(5 * 36e5 - 1000) + " " + cdText(50 * 36e5));
    const from = new Date(Date.now() + 2500).toISOString(); ui.tab = "live"; upSeen = {};
    offers = offers.filter(o => o.store !== "Epic Games");   // a real Epic game that came out in the last half hour would take the mystery game's place
    upcoming = [{ id: "t-mystery", title: "Mystery Game", store: "Epic Games", platform: "PC", kind: "game", url: "https://store.epicgames.com/en-US/free-games", from }]; render();
    const t1 = q("[data-cd]").textContent; await wait(1200); if (q("[data-cd]").textContent === t1) bad.push("clock stands still"); if (q("a.btn:not(.ghost)")) bad.push("button too early");
    await wait(2300); if (q("[data-cd]") || !q('a.btn[href$="/free-games"]')) bad.push("no button at zero");
    upcoming = []; offers = offers.concat({ id: "t-real", title: "The Real Game", store: "Epic Games", platform: "PC", kind: "game", duration: "limited", url: "https://store.epicgames.com/en-US/p/real", from, to: new Date(Date.now() + 864e5).toISOString() }); render();
    if (!q('a[data-claim="t-real"]') || q("h3").textContent !== "The Real Game") bad.push("the real game did not take its place");
    (marks.meta["t-real"] = {}).got = true; render(); if (q(".relrow")) bad.push("still there after looting");
    delete marks.meta["t-real"]; upSeen = {}; upcoming = keepUp; offers = keepOf; window.FGR_RELOAD = keepLoad; render(); return bad; });
  check(cd.length === 0, `${scheme}: the countdown turns into a Loot it button (${cd.join(" | ")})`);
  // The Connector repeating an unchanged status must not redraw the cards (a redraw between press and release loses the click).
  const redraws = await page.evaluate(async () => {
    let n = 0; const mo = new MutationObserver(ms => { for (const m of ms) if ([...m.removedNodes].some(x => x.nodeType === 1 && x.querySelector && x.querySelector("[data-claim],[data-got]"))) n++; });
    mo.observe(document.body, { subtree: true, childList: true });
    for (let i = 0; i < 6; i++) { window.postMessage({ fgrExt: true, kind: "status", status: JSON.parse(JSON.stringify(extStatus)) }, location.origin); await new Promise(r => setTimeout(r, 120)); }
    await new Promise(r => setTimeout(r, 300)); mo.disconnect(); return n;
  });
  check(redraws === 0, `${scheme}: an unchanged store status does not redraw the cards (${redraws} redraws)`);
  // A store that comes back empty never wipes the list the page already has (28 Nov: Steam vanished after each update).
  const kept = await page.evaluate(async () => {
    const st = Object.keys(extLib).find(k => extLib[k] && Array.isArray(extLib[k].games) && extLib[k].games.length); if (!st) return "no store list to test with";
    const n = extLib[st].games.length;
    window.postMessage({ fgrExt: true, kind: "library", library: { [st]: { games: [], stale: true, note: "Could not read just now" } } }, location.origin);
    await new Promise(r => setTimeout(r, 300)); return extLib[st].games.length === n && extLib[st].stale ? "" : `${st}: ${n} became ${extLib[st].games.length}`;
  });
  check(kept === "", `${scheme}: an empty answer from a store keeps the games already shown (${kept})`);
  // Update notices: a fetched update offers Reload; an old list says why it is old and what to do.
  const upNote = await page.evaluate(() => {
    const out = []; ui.tab = "live";
    upd = { git: true, linked: false }; out.push(updSay()); updNew = true; render(); out.push(/SpotLootWin was updated/.test($("msg").textContent) ? "reload offered" : "no reload banner");
    updNew = false; upd = null; render(); return out;
  });
  check(/not set up/.test(upNote[0]) && upNote[1] === "reload offered", `${scheme}: update notices (${upNote.join(" | ")})`);
  const btn = await page.evaluate(() => location.hostname !== "localhost" || !!document.querySelector('#sweep [data-act="sweep-now"]'));
  check(btn, `${scheme}: the Update button sits next to "Last sweep"`);
  // One card per free game across stores; casino games after real games.
  const fold = await page.evaluate(() => {
    const base = { kind: "game", duration: "always", tier: "Free to play", from: "2026-12-01T00:00:00Z" };
    const add = [{ ...base, id: "t-x", store: "Xbox", platform: "Xbox", title: "Testfold Arena", url: "https://www.xbox.com/en-US/games/store/x/ABCDEFGHIJKL", via: "Xbox free-to-play page", pop: 90, alsoOn: ["PlayStation"] },
      { ...base, id: "t-p", store: "PlayStation", platform: "PlayStation", title: "Testfold Arena", url: "https://store.playstation.com/en-us/concept/1", via: "PlayStation Store free games", pop: 80, alsoOn: ["Xbox"] },
      { ...base, id: "t-c", store: "Microsoft Store", platform: "PC", title: "Testfold Slots", url: "https://apps.microsoft.com/detail/X", via: "Microsoft Store free games", tier: "Casual", casino: 1, pop: 100 }];
    const keep = offers; offers = offers.concat(add); ui.tab = "library"; ui.state = "all"; ui.tier = "all"; ui.q = "testfold"; render();
    const titles = [...document.querySelectorAll("#library .card")].map(c => c.getAttribute("aria-label").split(":")[0]);
    const link = !!document.querySelector('#library .card a[data-claim="t-p"]');
    offers = keep; ui.q = ""; render(); return { titles, link };
  });
  check(JSON.stringify(fold.titles) === JSON.stringify(["Testfold Arena", "Testfold Slots"]) && fold.link, `${scheme}: one card per game across stores, casino last (${JSON.stringify(fold)})`);
  await page.keyboard.press("7"); await page.waitForTimeout(600);
  check(await page.$eval("#stats", e => /Is everything working/.test(e.textContent)), `${scheme}: the health panel shows`);
  check(errs.length === 0, `${scheme}: no page errors (${errs.slice(0, 3).join(" | ")})`);
  await ctx.close();
}
/* The Windows app's autopilot panel, with a stand-in for desktop/preload.js: it shows in the loot run, a store asks for
   consent before switching on, Steam has no switch, and a captcha in the report comes with a Loot it button. */
{
  const ctx = await browser.newContext({ viewport: { width: 1300, height: 1000 }, serviceWorkers: "block", colorScheme: "dark" });
  await ctx.route("**/*", r => {
    const u = new URL(r.request().url());
    if (u.host !== "localhost:8765") return r.abort();
    if (u.pathname === "/session.json") return r.fulfill({ status: 404, body: "" });
    const f = path.join(ROOT, u.pathname === "/" ? "index.html" : decodeURIComponent(u.pathname));
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return r.fulfill({ status: 404, body: "" });
    r.fulfill({ status: 200, body: fs.readFileSync(f), contentType: TYPES[path.extname(f)] || "application/octet-stream" });
  });
  const page = await ctx.newPage(), errs = [];
  page.on("pageerror", e => errs.push(e.message));
  await page.addInitScript(() => {
    localStorage.setItem("fgr-welcome", "1");
    let st = { on: {}, can: ["GOG", "Epic Games", "IndieGala", "Steam"], never: [], rules: { "Epic Games": "Epic rule.", GOG: "GOG rule.", IndieGala: "Gala rule.", Steam: "Steam rule." }, running: false, next: 0, runs: [] };
    window.__ap = []; window.__done = [];
    window.slwDesktop = { lootDone(u) { window.__done.push(u); }, info: async () => ({ version: "0.0.0" }), update: async () => ({}), installUpdate() {}, onUpdate() {}, prefs: async p => ({ ...Object.assign(window.__prefs = window.__prefs || { lootHere: true }, p) }), onLootClosed() {}, onOpen() {},
      saves: { state: async () => ({ found: true, auto: false, running: false, last: { at: Date.now() - 2 * 36e5, games: 12, found: 14, bytes: 1, failed: [], someFailed: false } }), backup: async () => ({ ok: true, last: { games: 12 } }), auto: async on => ({ found: true, auto: on, last: null }), onState() {} },
      autopilot: { state: async () => st, run: async () => ({}), onState(f) { window.__push = s => { st = s; f(s); }; },
        set: async (s, on, agreed) => { window.__ap.push([s, on, agreed]); if (on && !agreed && !st.agreed) return { ok: false, error: "needs-consent" }; st = { ...st, agreed: true, on: { ...st.on, [s]: on } }; return { ok: true, state: st }; } } };
    window.addEventListener("message", e => { const d = e.data; if (!d || d.fgrApp !== true) return;
      const reply = x => setTimeout(() => window.postMessage({ fgrExt: true, ...x }, location.origin), 50);
      if (d.ask === "status" || d.ask === "check") reply({ kind: d.ask, status: {} }); if (d.ask === "library") reply({ kind: "library", library: {} }); });
    document.addEventListener("DOMContentLoaded", () => window.postMessage({ fgrExt: true, kind: "hello", version: "9.9.9", inApp: true }, location.origin));
  });
  await page.goto("http://localhost:8765/index.html");
  await page.waitForTimeout(2500);
  await page.evaluate(() => { ui.run = true; ui.tab = "live"; render(); });
  await page.waitForTimeout(300);
  check(!!(await page.$(".apbox")), "app: the autopilot panel shows in the loot run");
  check(!!(await page.$('[data-act="ap-toggle"][data-v="Steam"]')), "app: Steam has its own autopilot switch");
  check(/12 games backed up 2 h ago/.test(await page.$eval("#railstores", e => e.textContent).catch(() => "")), "app: the rail shows the last save backup");
  // The side list: stores to sign in to come first, stores sharing one account are one row, a store whose check failed says so.
  const rail = await page.evaluate(() => {
    const keep = extStatus; extStatus = { Steam: { state: "in", how: "" }, Xbox: { state: "unknown", how: "store did not answer (503)" }, "Microsoft Store": { state: "unknown", how: "same account as Xbox" }, Stove: { state: "out", how: "" } };
    renderRail(); const rows = [...document.querySelectorAll("#railstores .srow")].map(e => ({ name: e.querySelector(".sttl").firstChild.textContent, text: e.textContent, btn: !!e.querySelector('[data-act="ext-signin"]') }));
    const all = !!document.querySelector('#railstores [data-act="ext-connect"]'); extStatus = keep; renderRail(); return { rows, all }; });
  check(rail.rows.map(r => r.name).join() === "Stove,Xbox,Steam", "app: the side list puts stores to sign in to first (" + rail.rows.map(r => r.name).join() + ")");
  check(rail.all && rail.rows.length === 3 && rail.rows[0].btn && rail.rows[1].btn && !rail.rows[2].btn, "app: only stores that are not signed in have a Sign in button");
  check(/With Microsoft Store/.test((rail.rows[1] || {}).text) && /Could not check/.test((rail.rows[1] || {}).text), "app: Xbox and Microsoft Store share one row");
  // Every "Sign in" in the app goes through the app's own sign-in (it can't see a sign-in made in the browser).
  const sign = await page.evaluate(() => {
    const keep = extStatus, tab = ui.tab; extStatus = { Xbox: { state: "out", how: "", login: "https://x.example/" }, "Epic Games": { state: "out", how: "", login: "https://e.example/" } };
    ui.tab = "sources"; ui.run = true; render(); const plat = [...document.querySelectorAll("#view-sources .plat")].filter(e => /^(Xbox|Epic Games)/.test(e.querySelector("h3").textContent));
    const out = { n: plat.length, plat: plat.every(e => e.querySelector('[data-act="ext-signin"]')), table: !!document.querySelector('.apbox [data-act="ext-signin"][data-v="Epic Games"]') };
    extStatus = keep; ui.tab = tab; render(); return out; });
  check(sign.n > 0 && sign.plat && sign.table, "app: Sign in on Platforms and in the autopilot table opens that store in the app " + JSON.stringify(sign));
  // Alerts in the filters is the app's own notification switch: one setting, shown the same in both places.
  const al = await page.evaluate(async () => { const said = () => document.querySelector('#auto [data-act="alerts-on"]').getAttribute("aria-pressed"), out = []; ui.tab = "live"; render();
    for (const a of ["alerts-off", "alerts-on", "alerts-on"]) { document.querySelector(`#auto [data-act="${a}"]`).click(); await new Promise(r => setTimeout(r, 200)); out.push(freeNowOn + ":" + said()); } return out; });
  check(al.join() === "false:false,true:true,true:true", "app: the Alerts switch turns the app's own notifications on and off (" + al.join() + ")");
  // "I didn't play this" also covers a last-played time that came from the PC scan; a later play counts again.
  const np = await page.evaluate(() => { const t = Date.now() - 864e5, g = { id: "t-np", lp: t }, a = lpOf(g); unplay("t-np"); const b = lpOf(g), c = lpOf({ id: "t-np", lp: Date.now() + 1000 }); delete marks.meta["t-np"]; saveMarks(); return { first: a === t, cleared: b === 0, again: c > 0 }; });
  check(np.first && np.cleared && np.again, "app: \"I didn't play this\" clears a play the PC scan found " + JSON.stringify(np));
  await page.click('[data-act="ap-toggle"][data-v="Epic Games"]'); await page.waitForTimeout(250);
  check(!!(await page.$('[data-act="ap-agree"]')), "app: switching a store on asks for consent first");
  check(await page.$eval('[data-act="ap-agree"]', e => e.disabled), "app: autopilot stays off until the store's rule is ticked as read");
  await page.click("#apok"); await page.waitForTimeout(150); await page.click('[data-act="ap-agree"]'); await page.waitForTimeout(250);
  check(await page.$eval('.apseg [data-v="Epic Games"]:nth-child(2)', e => e.getAttribute("aria-pressed") === "true" && /Autopilot/.test(e.textContent)), "app: the store shows Autopilot after consent");
  // Every store at once: each rule is shown, one consent, and Steam only by its own switch.
  await page.click('[data-act="ap-all"]'); await page.waitForTimeout(150);
  const rules = await page.$eval(".aprules", e => e.textContent), locked = await page.$eval('[data-act="ap-agree-all"]', e => e.disabled);
  await page.click("#apok"); await page.waitForTimeout(150); await page.click('[data-act="ap-agree-all"]'); await page.waitForTimeout(400);
  const onNow = await page.evaluate(() => Object.keys(auto.on).filter(k => auto.on[k]).sort().join());
  check(/GOG rule.*Gala rule/.test(rules) && !/Steam rule|Epic rule/.test(rules) && locked && onNow === "Epic Games,GOG,IndieGala", "app: Turn on every store shows each rule and leaves Steam out (" + onNow + ")");
  const live = await page.evaluate(() => { const o = offers.find(x => x.kind === "game" && isLive(x, Date.now()) && !owned(x)); return o ? { id: o.id, title: o.title, store: o.store } : null; });
  if (live) {
    await page.evaluate(o => window.__push({ on: { "Epic Games": true }, can: ["GOG", "Epic Games"], never: ["Steam"], rules: {}, running: false, next: Date.now() + 36e5,
      runs: [{ at: Date.now(), why: "daily", items: [{ id: o.id, t: o.title, s: o.store, r: "needs-you", note: "Epic shows a captcha" }] }] }), live);
    await page.waitForTimeout(250);
    check(!!(await page.$(`.apbox a[data-claim="${live.id}"]`)), "app: a game that needs you has a Loot it button in the report");
    // Every card in the report can be clicked: the store while the game needs you, the game's own page once it is yours, also when the run itself saw it differently.
    const cards = await page.evaluate(async o => {
      const kind = () => { const c = document.querySelector(".apbox .runitem"); return { tag: c.tagName, claim: c.dataset.claim || "", open: c.dataset.open || "", text: c.textContent, head: document.querySelector(".apbox .aphead").textContent }; };
      const need = kind(); claims[o.id] = { status: "owned", via: "library" }; render(); const mine = kind(); document.querySelector(".apbox .runitem").click(); await new Promise(r => setTimeout(r, 200));
      const opened = ui.open; $("dossier-close").click(); delete claims[o.id]; render(); return { need, mine, opened }; }, live);
    check(cards.need.tag === "A" && cards.need.claim === live.id && /1 needs one tap/.test(cards.need.head), "app: the whole card of a game that needs you opens the store (" + JSON.stringify(cards.need) + ")");
    check(cards.mine.open === live.id && cards.opened === live.id && /Already yours/.test(cards.mine.text) && !/captcha/.test(cards.mine.text) && /1 already yours/.test(cards.mine.head) && !/one tap/.test(cards.mine.head), "app: a game your library lists is yours in the report and opens its page (" + JSON.stringify(cards) + ")");
  }
  // The moment a game is yours, the next one is in view; what is unfinished can be pressed. In Simple and in Detailed.
  for (const view of ["detailed", "simple"]) {
    const flow = await page.evaluate(async view => {
      const wait = ms => new Promise(r => setTimeout(r, ms)), bad = [], keep = { look: look.view, auto, lib: extLib, st: extStatus, claims, opened }, shown = e => !!e && !!e.offsetParent;
      const lib = games => window.postMessage({ fgrExt: true, kind: "library", library: { "Epic Games": { at: Date.now(), games } } }, location.origin);
      look.view = view; applyLook(); claims = {}; opened = {}; extStatus = { "Epic Games": { state: "in" } }; extLib = { "Epic Games": { at: 1, games: [{ t: "Some Old Game" }] } }; applyLib();
      const now = Date.now(), epic = offers.filter(o => o.store === "Epic Games" && o.platform === "PC" && o.kind === "game" && isLive(o, now) && collectTargets(now).includes(o));
      if (epic.length < 2) return ["not enough Epic games to test with"];
      const all = offers; offers = epic.slice(0, 2); const [a, b] = runOrder(offers, now); window.__done = []; ui.tab = "live"; ui.run = true; ui.kind = "all"; ui.dur = "limited"; ui.runList = false; otSkip.clear();
      // autopilot needs you: a row at the top that opens the store
      auto = { ...auto, mine: [], runs: [{ at: now, why: "daily", items: [{ id: a.id, t: a.title, s: a.store, r: "needs-you", note: "Epic shows a captcha" }] }] }; render();
      if (!shown(document.querySelector(`#inbox a.runitem[data-claim="${a.id}"]`))) bad.push("needs-you row");
      auto = { ...auto, runs: [] }; hubPick = a.id; hubPickOpen = true; render();
      if (document.querySelector(".onetap h3").textContent !== a.title) bad.push("queue starts with the first game");
      // both opened, neither confirmed: still in reach
      opened = { [a.id]: true, [b.id]: true }; render();
      if ([...document.querySelectorAll("#run .otwait a[data-claim]")].filter(shown).length !== 2) bad.push("opened games out of reach");
      // the store confirms one: window closes, list moves on, at once
      lib([{ t: a.title }]); await wait(250);
      if (!owned(a)) bad.push("not confirmed");
      if (window.__done.length !== 1) bad.push("store window told " + window.__done.length + " times");
      if (document.querySelector("#live .card").dataset.open !== b.id) bad.push("next game is not first");
      const hub = document.querySelector("#homehub .hhero h1"); if (hub && hub.textContent !== b.title) bad.push("big picture stayed on " + hub.textContent);
      if ([...document.querySelectorAll("#run .otwait a[data-claim]")].filter(shown).length !== 1) bad.push("the looted game still waits");
      // by hand, and by autopilot from the store's own page
      (marks.meta[b.id] = marks.meta[b.id] || {}).got = true; render(); if (heldRank(b) !== 2) bad.push("marked by hand"); delete marks.meta[b.id].got;
      window.__push({ ...auto, on: {}, can: [], never: [], rules: {}, runs: [], mine: [b.id] }); await wait(50); if (!owned(b) || document.querySelector("#live .heldhead + .card") === null) bad.push("autopilot's word");
      offers = all; look.view = keep.look; auto = keep.auto; extLib = keep.lib; extStatus = keep.st; claims = keep.claims; opened = keep.opened; saveOpened(); applyLook(); render(); return bad; }, view);
    check(flow.length === 0, `app ${view}: a looted game makes room for the next one (${flow.join(" | ")})`);
  }
  // "I don't use this store" from the side list: gone from the list, from "Sign in to all" and from the loot run, and its autopilot is switched off.
  const drop = await page.evaluate(async () => {
    const keep = extStatus, keepAuto = auto, asked = [], hear = e => { if (e.data && e.data.fgrApp === true) asked.push([e.data.ask, e.data.keys]); }; window.addEventListener("message", hear); window.__ap.length = 0;
    extStatus = { "Amazon Prime": { state: "out", how: "" }, Stove: { state: "out", how: "" }, "Epic Games": { state: "out", how: "" }, Xbox: { state: "out", how: "" }, "Microsoft Store": { state: "out", how: "same account as Xbox" } };
    auto = { ...auto, on: { "Epic Games": true } }; const now = Date.now(); marks.subs["Needs Prime"] = true; render();
    const inRun = () => ["Amazon Prime", "Epic Games"].map(s => collectTargets(now).filter(o => o.store === s).length), before = inRun();
    for (const n of ["Amazon Prime", "Epic Games", "Xbox"]) document.querySelector(`#railstores [data-act="store-drop"][data-v^="${n}"]`).click();   // read before the stand-in Connector answers with its own, empty status
    const rows = [...document.querySelectorAll("#railstores .srow .sttl")].map(e => e.firstChild.textContent), after = inRun(), foot = document.querySelector("#railstores").textContent;
    window.slwConnectAt = 0; appAct("ext-connect", {}); await new Promise(r => setTimeout(r, 600)); const connect = asked.filter(a => a[0] === "connect").pop()[1], ap = [...window.__ap], shown = [...document.querySelectorAll("#live [data-open]")].filter(e => { const o = offers.find(x => x.id === e.dataset.open); return o && marks.off[o.store]; }).length;
    window.removeEventListener("message", hear); for (const p of platforms) for (const s of p.stores || []) delete marks.off[s]; delete marks.subs["Needs Prime"]; saveMarks(); extStatus = keep; auto = keepAuto; window.__ap.length = 0; render(); return { rows, before, after, foot, connect, ap, shown }; });
  check(drop.rows.join() === "Stove" && drop.connect.join() === "Stove", "app: a store you don't use leaves the side list and Sign in to all (" + drop.rows.join() + " / " + drop.connect.join() + ")");
  check(drop.after.every(n => n === 0) && drop.shown === 0, "app: a store you don't use leaves the loot run and the lists (" + drop.before + " to " + drop.after + ")");
  check(/4 hidden/.test(drop.foot), "app: the side list says how many stores are hidden");
  check(JSON.stringify(drop.ap) === '[["Epic Games",false,null]]' || JSON.stringify(drop.ap) === '[["Epic Games",false]]', "app: hiding a store switches its autopilot off (" + JSON.stringify(drop.ap) + ")");
  const quiet = await page.evaluate(() => { const was = status.updatedAt; status.updatedAt = new Date(Date.now() - 10 * 36e5).toISOString(); ui.tab = "live"; render(); const t = (document.querySelector("#inbox .banner.quiet") || {}).textContent || ""; status.updatedAt = new Date().toISOString(); render(); const gone = !document.querySelector("#inbox .banner.quiet"); status.updatedAt = was; render(); return { t, gone }; });   // a new list of our own: the one in the repository can be hours old itself
  check(/10 hours/.test(quiet.t) && quiet.gone, `app: an old free-games list is flagged on the free games, and the flag goes with a new list (${JSON.stringify(quiet).slice(0, 120)})`);
  const recap = await page.evaluate(() => { marks.claimed["t-recap"] = { t: "Recap Quest", s: "GOG", p: 20, c: "€", at: Date.now() }; ui.tab = "stats"; render(); const r = recapData(Date.now()); return { card: !!document.querySelector("#stats .recap"), line: recapLine(r), png: recapPng(Date.now()).width }; });
  check(recap.card && /Recap Quest/.test(recap.line) && recap.png === 1200, `app: the year recap shows, copies and draws (${JSON.stringify(recap).slice(0, 160)})`);
  check(errs.length === 0, `app: no page errors (${errs.slice(0, 3).join(" | ")})`);
  await ctx.close();
}
for (const view of ["detailed", "simple"]) { // Install and Play in the app: the button's moments, the install panel, the downloads
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block", colorScheme: "dark" });
  await ctx.route("**/*", r => {
    const u = new URL(r.request().url()), f = path.join(ROOT, u.pathname === "/" ? "index.html" : decodeURIComponent(u.pathname));
    if (u.host !== "localhost:8765" || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return r.abort();
    r.fulfill({ status: 200, body: fs.readFileSync(f), contentType: TYPES[path.extname(f)] || "application/octet-stream" });
  });
  const page = await ctx.newPage(), errs = [];
  page.on("pageerror", e => errs.push(e.message));
  await page.addInitScript(view => {
    localStorage.setItem("fgr-welcome", "1"); localStorage.setItem("fgr-look-v3", "1"); localStorage.setItem("fgr-look-v2", "1"); localStorage.setItem("fgr-look", JSON.stringify({ skin: "cinema", theme: "dark", view }));
    const game = (key, title, store, more) => ({ key, title, page: title, store, path: "D:\\Games\\" + title, size: 6e9, auto: true, update: false, trouble: "", at: 1, ...more });
    let need = true; window.__do = [];
    const st = window.__st = { stores: ["Epic Games", "GOG"], os: "win32", speed: 3e7, setting: "", jobs: [], games: [game("gog:22", "Ready Quest", "GOG"), game("gog:23", "Patch Quest", "GOG", { update: true }), game("gog:24", "Broken Quest", "GOG", { trouble: "missing" })] };
    const push = window.__push = () => window.__on(JSON.parse(JSON.stringify(st)));
    const drives = [{ name: "C:", base: "C:\\Users\\x\\Games", free: 12e10, small: false }, { name: "D:", base: "D:\\Games", free: 14e11, small: false }, { name: "E:", base: "E:\\Games", free: 2e9, small: true }];
    window.slwDesktop = { info: async () => ({ version: "0.0.0" }), update: async () => ({}), installUpdate() {}, onUpdate() {}, prefs: async () => ({}), onLootClosed() {}, onOpen() {},
      games: { onState(f) { window.__on = f; }, onEngine() {}, do: async (op, a) => { window.__do.push([op, a]);
        if (op === "state") return JSON.parse(JSON.stringify(st));
        if (op === "plan") return a.title === "Locked Quest" ? { ok: false, code: "thirdparty", msg: "This game installs through Another App, not through Epic" } : need ? { ok: true, need: [{ id: "legendary", name: "Legendary", version: "0.21.1", size: 12e6, home: "https://github.com/legendary-gl/legendary" }] } : { ok: true, key: "epic:Vale", title: a.title, size: 38.2e9, disk: 41e9, drives, found: "", seconds: 1273, proton: false, installed: false };
        if (op === "engines") { need = false; return { ok: true }; }
        if (op === "install") { st.jobs = [{ key: a.key, kind: "install", title: "Iron Vale", page: "Iron Vale", store: "Epic Games", state: "running", pct: 41.7, eta: 720, got: 16e9, size: 38.2e9, speed: 3.1e7, checking: false, error: "", code: "" }]; push(); return { ok: true }; }
        if (op === "pause") { st.jobs[0].state = "paused"; push(); return st; }
        if (op === "cancel") { st.jobs = []; push(); return st; }
        return { ok: true }; } } };
    const library = { "Epic Games": { at: Date.now(), games: [{ t: "Iron Vale", kind: "game" }, { t: "Locked Quest", kind: "game" }] }, GOG: { at: Date.now(), games: ["Ready Quest", "Patch Quest", "Broken Quest"].map((t, i) => ({ t, kind: "game", gog: String(22000 + i) })) } };
    window.addEventListener("message", e => { const d = e.data; if (!d || d.fgrApp !== true) return; const reply = x => setTimeout(() => window.postMessage({ fgrExt: true, ...x }, location.origin), 50);
      if (d.ask === "status" || d.ask === "check") reply({ kind: d.ask, status: {} }); if (d.ask === "library") reply({ kind: "library", library }); });
    document.addEventListener("DOMContentLoaded", () => window.postMessage({ fgrExt: true, kind: "hello", version: "9.9.9", inApp: true }, location.origin));
  }, view);
  const V = "install (" + view + "): ", did = op => page.evaluate(op => window.__do.filter(x => x[0] === op).pop()?.[1] || null, op);
  const btn = t => page.evaluate(t => { const c = [...document.querySelectorAll("#pgrid .lcard")].find(c => c.querySelector(".ltitle").textContent === t); return c ? c.querySelector(".cact .play").textContent.trim() + (c.querySelector(".upd") ? "+Update" : "") : ""; }, t);
  await page.goto("http://localhost:8765/index.html"); await page.waitForTimeout(2000);
  await page.evaluate(() => { ui.tab = "play"; render(); }); await page.waitForTimeout(300);
  const seen = {}; for (const t of ["Iron Vale", "Ready Quest", "Patch Quest", "Broken Quest"]) seen[t] = await btn(t);
  check(JSON.stringify(seen) === '{"Iron Vale":"Install","Ready Quest":"Play","Patch Quest":"Play+Update","Broken Quest":"Repair"}', V + "each game's button says what it does " + JSON.stringify(seen));
  await page.click('.lcard:has-text("Iron Vale") .cact .play'); await page.waitForTimeout(200);
  check(/Get the Epic downloader\?/.test(await page.textContent("#instveil")), V + "the first install asks before it gets the downloader");
  check(!(await did("engines")), V + "nothing is fetched before the user agrees");
  await page.click('[data-inst="get"]'); await page.waitForTimeout(250);
  check(/Install · 38 GB/.test(await page.textContent("#instveil")) && /about 21 min/.test(await page.textContent("#instveil")), V + "the panel shows the size and the time");
  if (view === "simple") { check(!(await page.$(".drives")), V + "one line for the drive"); await page.click('[data-inst="more"]'); }
  check(await page.$$eval(".drives button", l => l.map(b => b.getAttribute("aria-checked") + b.disabled).join()) === "falsefalse,truefalse,falsetrue", V + "the roomiest drive is picked and a full one cannot be");
  for (let i = 0; i < 12; i++) await page.keyboard.press("Tab");
  check(await page.evaluate(() => document.getElementById("instveil").contains(document.activeElement)), V + "Tab stays in the panel");
  await page.click(".drives button"); await page.click('[data-inst="go"]'); await page.waitForTimeout(250);
  check(JSON.stringify(await did("install")) === JSON.stringify({ key: "epic:Vale", base: "C:\\Users\\x\\Games", auto: true, shortcut: false }), V + "Install sends the choices");
  check(await page.$eval("#instveil", e => e.hidden) && await btn("Iron Vale") === "41% · Pause" && /41%/.test(await page.textContent("#pdl")), V + "the download shows on the card and at the top of the library");
  await page.evaluate(() => { window.__card = document.querySelector("#pgrid .lcard"); window.__st.jobs[0].pct = 63.2; window.__push(); });
  check(await btn("Iron Vale") === "63% · Pause" && await page.evaluate(() => window.__card.isConnected), V + "progress moves without redrawing the library");
  await page.click('.lcard:has-text("Iron Vale") .cact .play'); await page.waitForTimeout(200);
  check(await btn("Iron Vale") === "63% · Go on", V + "a paused download can go on");
  await page.click('#pdl [data-launch^="slw:cancel"]'); await page.waitForTimeout(150); check(!(await did("cancel")), V + "Cancel asks once more");
  await page.click('#pdl [data-launch^="slw:cancel"]'); await page.waitForTimeout(200); check(!!(await did("cancel")) && await page.$eval("#pdl", e => e.hidden) && await btn("Iron Vale") === "Install", V + "a cancelled download is gone");
  await page.click('.lcard:has-text("Ready Quest") .cact .play'); await page.waitForTimeout(200);
  check((await did("play"))?.key === "gog:22" && await page.evaluate(() => Object.values(marks.meta).some(m => m.lp)), V + "Play starts the game and is remembered");
  await page.click('.lcard:has-text("Locked Quest") .cact .play'); await page.waitForTimeout(200);
  check(/Another App/.test(await page.textContent("#instveil")) && !!(await page.$('#instveil a[data-inst="out"]')), V + "a game that cannot be installed here offers the store's launcher");
  await page.keyboard.press("Escape"); check(await page.$eval("#instveil", e => e.hidden), V + "Escape closes the panel");
  await page.click('.lcard:has-text("Patch Quest") .cover'); await page.waitForTimeout(300);
  check(/Keep it up to date by itself/.test(await page.textContent("#slwbox")), V + "the game page can manage the game");
  await page.click('#slwbox [data-launch^="slw:uninstall"]'); await page.waitForTimeout(150); check(!(await did("uninstall")), V + "Remove asks once more");
  await page.click('#slwbox [data-launch^="slw:uninstall"]'); await page.waitForTimeout(150); check((await did("uninstall"))?.key === "gog:23", V + "Remove removes that game");
  await page.keyboard.press("Escape"); await page.setViewportSize({ width: 390, height: 844 }); await page.click('.lcard:has-text("Iron Vale") .cact .play'); await page.waitForTimeout(250);
  check(await page.evaluate(() => document.querySelector(".instp").getBoundingClientRect().right <= innerWidth), V + "the panel fits a narrow window");
  check(errs.length === 0, V + "no page errors (" + errs.slice(0, 3).join(" | ") + ")");
  await ctx.close();
}
{ // the big screen and the TV screen, moved through with arrow keys only, as a remote or a controller does
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block" }), page = await ctx.newPage(), errs = [];
  page.on("pageerror", e => errs.push(e.message));
  await ctx.route("**/*", r => {
    const u = new URL(r.request().url()), f = path.join(ROOT, u.pathname === "/" ? "index.html" : decodeURIComponent(u.pathname));
    if (u.host !== "localhost:8765" || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return r.abort();
    r.fulfill({ status: 200, body: fs.readFileSync(f), contentType: TYPES[path.extname(f)] || "application/octet-stream" });
  });
  await page.goto("http://localhost:8765/#big"); await page.waitForTimeout(1500);
  check(await page.evaluate(() => document.body.classList.contains("tv") && document.documentElement.dataset.theme === "dark"), "big screen: #big opens it, dark");
  await page.evaluate(() => document.getElementById("tvfree").focus()); await page.keyboard.press("Enter"); await page.waitForTimeout(1200);
  check(/\/tv\/index\.html$/.test(page.url()), "big screen: Free games now opens the TV screen");
  // The saved list may be old when the tests run: a game without an end date is always there to show.
  const n = await page.$$eval(".card", l => l.length); check(n > 0, "tv: games are listed");
  const first = await page.textContent("#title"); if (n > 1) { await page.keyboard.press("ArrowRight"); check(await page.textContent("#title") !== first, "tv: right moves to the next game"); }
  check(await page.$$eval("#qr svg", l => l.length) === 1, "tv: the game has a code for the phone");
  await page.keyboard.press("Enter"); check(await page.isVisible("#big"), "tv: OK shows the big code"); await page.keyboard.press("Escape"); check(!await page.isVisible("#big"), "tv: Back closes it");
  await page.keyboard.press("Escape"); await page.waitForTimeout(1200); check(await page.evaluate(() => document.body.classList.contains("tv")), "tv: Back again returns to the library on the big screen");
  check(errs.length === 0, "big screen and tv: no page errors (" + errs.slice(0, 3).join(" | ") + ")");
  await ctx.close();
}
/* PlayStation on a PC: a member's monthly games are listed without a setting, one already taken is ticked, the page opens in
   the member's own country's store, and always-free games stay out of the way. Without a membership nothing changes. */
for (const member of [true, false]) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block", colorScheme: "dark" });
  await ctx.route("**/*", r => { const u = new URL(r.request().url()), f = path.join(ROOT, u.pathname === "/" ? "index.html" : decodeURIComponent(u.pathname));
    if (u.host !== "localhost:8765" || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return r.abort();
    r.fulfill({ status: 200, body: fs.readFileSync(f), contentType: TYPES[path.extname(f)] || "application/octet-stream" }); });
  const page = await ctx.newPage(), errs = []; page.on("pageerror", e => errs.push(e.message));
  await page.addInitScript(member => {
    localStorage.setItem("fgr-welcome", "1"); localStorage.setItem("fgr-look-v3", "1"); localStorage.setItem("fgr-look-v2", "1"); localStorage.setItem("fgr-look", JSON.stringify({ skin: "cinema", theme: "dark", view: "simple" }));
    const library = { PlayStation: { at: Date.now(), games: [{ t: "Taken Quest PS4 & PS5", p: "PlayStation", link: "https://store.playstation.com/en-il/product/X" }] }, "PlayStation Plus": member ? { at: Date.now(), games: [{ t: "Older Quest", p: "PlayStation" }] } : { at: Date.now(), games: [], member: false } };
    window.addEventListener("message", e => { const d = e.data; if (!d || d.fgrApp !== true) return; const reply = x => setTimeout(() => window.postMessage({ fgrExt: true, ...x }, location.origin), 50);
      if (d.ask === "status" || d.ask === "check") reply({ kind: d.ask, status: { PlayStation: { state: "in" } } }); if (d.ask === "library") reply({ kind: "library", library }); });
    document.addEventListener("DOMContentLoaded", () => window.postMessage({ fgrExt: true, kind: "hello", version: "9.9.9", inApp: true }, location.origin));
  }, member);
  await page.goto("http://localhost:8765/index.html"); await page.waitForTimeout(1500);
  const got = await page.evaluate(() => { const now = Date.now(), base = { store: "PlayStation Plus", platform: "PlayStation", kind: "game", needs: "Needs PS Plus", from: new Date(now - 864e5).toISOString(), to: new Date(now + 864e5).toISOString() };
    offers.push({ ...base, id: "ps-a", title: "Fresh Quest", url: "https://store.playstation.com/en-us/search/Fresh%20Quest" }, { ...base, id: "ps-b", title: "Taken Quest", url: "https://store.playstation.com/en-us/search/Taken%20Quest" }, { ...base, id: "ps-c", store: "PlayStation", needs: undefined, to: undefined, duration: "always", title: "Forever Quest", url: "https://store.playstation.com/en-us/concept/1" });
    ui.tab = "live"; render(); const o = id => offers.find(x => x.id === id), run = collectTargets(now).map(x => x.id);
    return { run: run.includes("ps-a"), card: !!document.querySelector('#live [data-claim="ps-a"]'), mine: owned(o("ps-b")), forever: simpleKeep(o("ps-c")), url: o("ps-a").url }; });
  check(got.run === member && got.card === member, "playstation, member " + member + ": this month's games are " + (member ? "" : "not ") + "listed to loot " + JSON.stringify(got));
  check(got.mine && !got.forever && got.url === "https://store.playstation.com/en-il/search/Fresh%20Quest", "playstation, member " + member + ": taken games are ticked, always-free ones stay behind the button, the own country's store is used " + JSON.stringify(got));
  check(errs.length === 0, "playstation: no page errors (" + errs.slice(0, 3).join(" | ") + ")");
  await ctx.close();
}
await browser.close();
if (fails.length) { console.error("FAILED:\n- " + fails.join("\n- ")); process.exit(1); }
console.log("browser check: all passed");
