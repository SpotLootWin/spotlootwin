// Autopilot: SpotLootWin claims new free games for you on the stores where you switched it on, in the app's own
// signed-in browser, and writes a loot report. It is off for every store until you switch it on, one store at a time,
// after reading that store's rule.
//
// When it runs (decided 17 Dec 2026): as soon as a new free game is spotted (each time the free-games list comes in with
// something new), plus one daily catch-up that takes anything missed and writes the report. The catch-up follows US Pacific
// time, after the US stores have changed their free games for the day (release-times.js). A run can also be started by hand.
//
// Every claim is checked against the store's own library afterwards: a game shows as "looted" only when the store lists
// it, or, where a store has no library to read, when the game's own page says it is yours. Anything only a person should do (a captcha, an age check) is handed to you as "needs you", with a Loot it button.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { CLAIMERS, NEVER, RULES, switchOf } = require("./claimers.js");
const { nextDaily, lastDailyBefore, storeTimes } = require("./release-times.js");

const KEEP_RUNS = 30;
const SOON = 2 * 36e5;          // the store had not finished changing its games, or its page did not load: the daily catch-up tries again
const RETRY_AFTER = { pressed: 20 * 36e5, failed: SOON, "needs-you": 20 * 36e5, "signed-out": 6 * 36e5, ended: 7 * 864e5 };   // a game is tried again after this long
const DONE = new Set(["looted", "already"]);
/* A try that failed for a reason that may be gone in a moment (31 Dec 2026: half a minute after the laptop woke up, Epic
   looked signed out; ten minutes later it was signed in, and the game waited for hours). Tried again 15 minutes later,
   three times, and at once by "Loot now". */
const SLOW_A_DAY = 10;
const RETRY_IN = 15 * 60000, RETRIES = 3;
const mayPass = t => !!t && (t.r === "signed-out" || t.r === "failed" || !!t.soon);
/* The store's library was read after this moment: only a signed-in store answers that. */
const readSince = (library, store, at) => { const l = library && library[store]; return !!l && !l.stale && (l.at || 0) > at; };

/* A free game this PC can loot on its own: the same rule as the claim run (extension/claims.js), applied by the caller. */
function plan({ offers, now, library, on, tried, claimable, ownedIn, signedInAt = {}, again = false, asked = false }) {
  const out = [];
  for (const o of Array.isArray(offers) ? offers : []) {
    if (!o || !on[switchOf(o.store)] || !CLAIMERS[switchOf(o.store)] || NEVER.includes(o.store)) continue;
    if (!claimable(o, now, library)) continue;
    if (ownedIn(library, o)) continue;
    const t = tried[String(o.id)];
    // A game that failed only because the store had signed you out is tried again as soon as you have signed back in.
    const back = t && (again && mayPass(t) || asked && t.r === "needs-you" || t.r === "signed-out" && ((signedInAt[switchOf(o.store)] || 0) > t.at || readSince(library, o.store, t.at)));
    if (t && !back && (DONE.has(t.r) || (RETRY_AFTER[t.r] && now - t.at < (t.slow && t.r !== "signed-out" ? 30 * 864e5 : t.soon ? SOON : RETRY_AFTER[t.r])))) continue;
    const ep = o.epic && /^[0-9a-f]{32}$/i.test(String(o.epic.ns)) && /^[0-9a-f]{32}$/i.test(String(o.epic.id)) ? { epic: { ns: String(o.epic.ns), id: String(o.epic.id) } } : {};
    out.push({ id: String(o.id), t: String(o.title || ""), s: String(o.store), u: String(o.url || ""), ...ep });
  }
  return out;
}

/**
 * @param {object} o
 * @param {string} o.file                  where settings, tries and reports are kept
 * @param {() => Promise<object[]>} o.offers   the free-games list
 * @param {() => Promise<object>} o.library    the store libraries as last read
 * @param {(stores: string[]) => Promise<object>} o.readLibraries   read these stores' libraries again, now
 * @param {(o: object) => boolean} o.claimable
 * @param {(lib: object, x: object) => boolean} o.ownedIn
 * @param {object} o.steps                 { store: (ctx) => Promise<{r, note}> } (claimers.js, given fetch/open by the app)
 * @param {(state: object) => void} [o.push]   tell the page
 * @param {(report: object) => void} [o.notify]  tell the user (tray message)
 * @param {() => number} [o.now]
 * @param {string} [o.version]   the app's version: a new one gives games it could not finish a fresh set of tries
 * @param {number[]} [o.rereads]  waits (ms) before a library that does not show a claim yet is read again
 */
function createAutopilot(o) {
  const now = o.now || Date.now;
  let data = { on: {}, agreed: {}, tried: {}, runs: [], lastDailyAt: 0, pauseUntil: 0, signedInAt: {} };
  try { data = { ...data, ...JSON.parse(fs.readFileSync(o.file, "utf8")) }; } catch (e) { if (fs.existsSync(o.file)) try { fs.copyFileSync(o.file, o.file + ".bad"); } catch (x) {} }
  for (const s of NEVER) delete data.on[s];
  // Older settings kept the day as text: take the moment from the reports, or start counting from now.
  if (!data.lastDailyAt) { const d = data.runs.find(r => r.why === "daily"); data.lastDailyAt = d ? d.at : now(); }
  delete data.lastDaily;
  // An update may hold the fix: games given up on by the last version are tried again soon (31 Dec 2026: 0.1.24 had the
  // fix for a game whose tries 0.1.23 had used up, and would have let it run out).
  if (o.version && data.version !== o.version) { data.version = o.version; 
    // A game left to you (a captcha, a page it did not know) gets one more try: the update may know better (31 Dec 2026:
    // 0.1.24 took a hidden captcha frame for a captcha, and the fixed versions left the game alone for 20 hours).
    for (const t of Object.values(data.tried)) if (mayPass(t)) t.n = 0; else if (t.r === "needs-you") { t.soon = true; t.n = RETRIES; } }
  let running = null, again = false, timer = null, stopped = false, scheduled = false;

  const save = () => { try { fs.mkdirSync(path.dirname(o.file), { recursive: true }); fs.writeFileSync(o.file + ".new", JSON.stringify(data)); fs.renameSync(o.file + ".new", o.file); } catch (e) {} };
  const anyOn = () => Object.keys(data.on).some(s => data.on[s]);
  let paused = {};
  const pausedFor = store => paused[store] || paused[switchOf(store)];
  const loadPaused = async () => { try { const p = o.paused ? await o.paused() : {}; paused = {}; for (const [k, v] of Object.entries(p || {})) if (typeof k === "string") paused[k] = String(v || "Paused by SpotLootWin for now").slice(0, 200); } catch (e) {} return paused; };
  const state = () => ({
    on: { ...data.on }, paused: { ...paused }, can: Object.keys(CLAIMERS), never: [...NEVER], rules: { ...RULES },
    running: !!running, pauseUntil: data.pauseUntil > now() ? data.pauseUntil : 0, next: anyOn() ? nextDaily(now()) : 0, daily: nextDaily(now()), times: storeTimes(now()), runs: data.runs.slice(0, 10),
    mine: Object.keys(data.tried).filter(id => DONE.has(data.tried[id].r) && data.tried[id].sure),   // yours by the library, or by the game's own store page when the library names it differently
  });
  const tell = () => { if (o.push) try { o.push(state()); } catch (e) {} };

  function set(store, on, agreed) {
    if (typeof store !== "string" || !CLAIMERS[store] || NEVER.includes(store)) return { ok: false, error: "Autopilot is not available for " + store };
    if (on && agreed !== true && !data.agreed[store]) return { ok: false, error: "needs-consent", rule: RULES[store] };
    if (on) { if (!anyOn()) data.lastDailyAt = Math.max(data.lastDailyAt, now()); data.on[store] = true; if (agreed === true) data.agreed[store] = now(); } else delete data.on[store];
    save(); tell(); return { ok: true, state: state() };
  }

  /* "Pause autopilot for 24 h" in the tray: no runs on their own until then. Loot now still runs. 0 resumes. */
  function pauseFor(ms) { data.pauseUntil = ms > 0 ? now() + Math.min(ms, 7 * 864e5) : 0; save(); tell(); return state(); }
  const pausedNow = () => data.pauseUntil > now();

  async function runOnce(why) {
    const started = now();
    let [offers, library] = await Promise.all([o.offers(), o.library(), loadPaused()]);
    /* Always-free games (PlayStation) do not run out: they are taken a few a day, in the daily catch-up or by "Loot now",
       the most popular first, after everything that has an end. */
    const slow = why === "daily" || why === "manual" ? (o.slow ? (await o.slow().catch(() => [])) || [] : []) : [];
    const today = Object.values(data.tried).filter(t => t.slow && started - t.at < 20 * 36e5).length;
    const args = () => ({ now: started, library, on: data.on, tried: data.tried, ownedIn: o.ownedIn, signedInAt: data.signedInAt || {}, again: why === "manual" || why === "retry", asked: why === "manual" });
    const planned = () => [...planNow(), ...plan({ ...args(), offers: slow, claimable: () => true }).slice(0, Math.max(0, SLOW_A_DAY - today)).map(x => ({ ...x, slow: true }))];
    const planNow = () => plan({ offers, now: started, library, on: data.on, tried: data.tried, claimable: o.claimable, ownedIn: o.ownedIn, signedInAt: data.signedInAt || {}, again: why === "manual" || why === "retry", asked: why === "manual" });
    let todo = planned();
    // The library list can be hours old. Read it again before claiming, so a game you took yourself meanwhile (in the
    // browser, on the phone) is not tried, and not handed back to you as one that needs you.
    const ask = [...new Set(todo.map(x => x.s))].filter(s => !pausedFor(s));
    if (ask.length) { try { library = (await o.readLibraries(ask)) || library; todo = planned(); } catch (e) {} }
    const items = [], own = new Set();                   // own: the answer came from that one game's own page, not from a visit for several
    const byStore = {};
    for (const x of todo) (byStore[x.s] = byStore[x.s] || []).push(x);
    const lootStore = async (store, list) => {
      if (pausedFor(store)) {
        // Paused for everyone (autopilot-rules.json in the SpotLootWin repository): hand the games to the user, try again later.
        for (const x of list) items.push({ ...x, r: "paused", note: pausedFor(store) });
        return;
      }
      const step = o.steps[switchOf(store)];
      if (store === "GOG") {
        // One claim address for GOG's giveaway: one visit covers it; the library read below says which game it was.
        const res = await step({ url: list[0].u }).catch(() => ({ r: "failed", note: "The claim did not run" }));
        for (const x of list) items.push({ ...x, r: res.r, note: res.note || "" });
        return;
      }
      // Epic: several new games go through one checkout (fewer orders, fewer captchas). If that checkout does not open,
      // each game is tried on its own page below; once an order was placed, the library read decides.
      const batch = o.steps[store + ":batch"];
      if (batch && list.length > 1 && list.every(x => x.epic)) {
        const res = await batch({ items: list }).catch(() => ({ r: "failed", note: "The claim did not run" }));
        if (res.ordered || ["pressed", "already", "signed-out", "ended"].includes(res.r) || (res.r === "needs-you" && /captcha/i.test(res.note || ""))) {
          for (const x of list) items.push({ ...x, r: res.r, note: res.note || "" });
          return;
        }
      }
      let misses = 0;                                       // always-free games are in no hurry: two that did not work end them for today
      for (const x of list) {
        if (stopped) break;
        if (x.slow && misses >= 2) continue;
        let res = await step({ url: x.u, title: x.t }).catch(() => ({ r: "failed", note: "The claim did not run" }));
        // The game's page says signed out (Epic's checkout asks Epic's sign-in by itself, so it has a say too), or its
        // button did not open the checkout (31 Dec 2026, Another Crab's Treasure): open the checkout by its own address.
        const saw = res.saw;
        if ((res.r === "signed-out" || res.unopened) && batch && x.epic) {
          const at = await batch({ items: [x] }).catch(() => null);
          if (at && (at.ordered || at.r !== "needs-you" || /captcha|PIN/i.test(at.note || ""))) res = at;
        }
        // Still a page nobody knows: the user's own AI, if connected, may find the button (ai-help.js).
        const ask = o.steps[store + ":ai"];
        if (res.stuck && ask) res = await ask({ url: x.u, title: x.t, res }).catch(() => res);
        items.push({ ...x, r: res.r, note: res.note || "", ...(res.soon ? { soon: true } : {}), ...(res.ai ? { ai: true } : {}), ...(saw ? { saw } : {}), ...(res.page ? { page: true } : {}) }); own.add(x.id);
        if (x.slow && !["pressed", "already"].includes(res.r)) misses++;
        if (res.r === "signed-out" || (res.r === "needs-you" && /captcha/i.test(res.note || ""))) {
          // Signed out, or the store is asking for captchas: leave the rest of this store for you, do not keep knocking.
          for (const y of list.slice(list.indexOf(x) + 1)) if (!y.slow) items.push({ ...y, r: res.r, note: res.r === "signed-out" ? "" : "Left for you after a captcha" });
          break;
        }
      }
    };
    // The store has the last word: read its library where something was pressed, and only then call it looted. Store by
    // store, so an open window shows each game as yours the moment it is, not when the whole run is over.
    const confirm = async part => {
      let lib = library;
      const check = [...new Set(part.filter(x => x.r === "pressed" || x.r === "already").map(x => x.s))];
      if (check.length) { try { lib = (await o.readLibraries(check)) || library; } catch (e) { lib = library; } }
      // A store can take a moment to list a new game (GOG, 31 Dec 2026: claimed, and in the library minutes later).
      for (const ms of o.rereads || [15000, 45000]) {
        const slow = [...new Set(part.filter(x => x.r === "pressed" && !x.page && !o.ownedIn(lib, { s: x.s, t: x.t, store: x.s, title: x.t, url: x.u })).map(x => x.s))];
        if (!slow.length || stopped) break;
        await new Promise(r => setTimeout(r, ms));
        try { lib = (await o.readLibraries(slow)) || lib; } catch (e) {}
      }
      for (const x of part) {
        if (x.r === "paused") continue;                    // not a try: autopilot picks it up again once the pause is lifted
        const mine = o.ownedIn(lib, { s: x.s, t: x.t, store: x.s, title: x.t, url: x.u });
        if (x.r === "pressed") { if (mine || x.page) x.r = "looted"; else if (x.s === "GOG") { x.r = "needs-you"; x.note = "GOG's giveaway was a different game: open this one yourself"; } else x.note = "The store took the order; it is not in your library list yet"; }
        else if (mine) { x.r = "already"; x.note = ""; }                       // whatever the page said, the library has it
        // GOG's claim address answers for its giveaway of the moment, which need not be this game.
        if (x.r === "already" && !mine && x.s === "GOG") { x.r = "needs-you"; x.note = "You have GOG's giveaway already, and this game is not in your GOG library: open it yourself"; }
        if (x.r === "already" && !mine) x.note = "The store says it is yours";
        const was = data.tried[x.id], t = { r: x.r, at: started, sure: mine || own.has(x.id), ...(x.soon ? { soon: true } : {}), ...(x.slow ? { slow: true } : {}) };
        if (mayPass(t)) t.n = why === "retry" && mayPass(was) ? (was.n || 1) + 1 : 1;
        data.tried[x.id] = t;
      }
      save(); tell();
    };
    for (const [store, list] of Object.entries(byStore)) {
      if (stopped) break;
      const from = items.length;
      await lootStore(store, list);
      // Its library was read a moment ago, so the account is signed in: do not send the user to a sign-in they have.
      if (readSince(library, store, started - 1)) for (const x of items.slice(from)) if (x.r === "signed-out") { x.r = "failed"; x.soon = true; x.note = store + " did not pick up your sign-in"; }
      await confirm(items.slice(from));
    }
    for (const id of Object.keys(data.tried)) if (started - data.tried[id].at > 60 * 864e5) delete data.tried[id];
    // Over, or taken meanwhile: nothing left to try again.
    if (why === "retry") for (const t of Object.values(data.tried)) if (mayPass(t) && t.at < started) t.n = RETRIES + 1;
    const report = { at: started, why, items };
    if (items.length || (why !== "spotted" && why !== "retry")) { data.runs.unshift(report); data.runs = data.runs.slice(0, KEEP_RUNS); }
    if (why === "daily") data.lastDailyAt = started;
    save();
    // The user hears about good news at once, about a problem once, and about a passing one only when the retries are used up.
    const last = x => mayPass(data.tried[x.id]) && data.tried[x.id].n > RETRIES;
    if (o.notify && items.some(x => x.r === "looted" || x.r === "pressed" || last(x) || (why !== "retry" && (x.r === "needs-you" || x.r === "signed-out" || x.r === "paused")) || (why === "retry" && x.r === "needs-you" && !x.soon))) try { o.notify(report); } catch (e) {}
    return report;
  }

  /* One run at a time; a second ask while one runs waits for it and gets its report. A game spotted meanwhile is not in
     that run, so one more follows it. */
  function run(why = "manual") {
    if (stopped) return Promise.resolve(null);
    if (!anyOn()) return Promise.resolve({ at: now(), why, items: [], off: true });
    if (why !== "manual" && pausedNow()) return Promise.resolve({ at: now(), why, items: [], paused: true });
    if (running) { if (why === "spotted") again = true; return running; }
    running = runOnce(why).catch(e => ({ at: now(), why, items: [], error: String(e && e.message || e) })).finally(() => { running = null; tell(); if (scheduled) schedule(); if (again) { again = false; run("spotted"); } });
    tell();
    return running;
  }

  /* The daily catch-up, and a missed one when the PC was off at that time. */
  loadPaused().then(tell, () => {});
  const waiting = () => Object.values(data.tried).filter(t => mayPass(t) && (t.n || 1) <= RETRIES);
  const retryAt = () => pausedNow() || !anyOn() ? Infinity : Math.min(Infinity, ...waiting().map(t => t.at + RETRY_IN));
  /* A store that signed you out answers again: you signed in, in the app or by its own page. */
  async function signedBackIn() {
    if (pausedNow() || !anyOn()) return false;
    const lib = await o.library();
    return plan({ offers: await o.offers(), now: now(), library: lib, on: data.on, tried: data.tried, claimable: o.claimable, ownedIn: o.ownedIn, signedInAt: data.signedInAt || {} }).some(x => data.tried[x.id]);
  }
  function schedule() {
    scheduled = true;
    clearTimeout(timer);
    if (stopped) return;
    const t = now();
    // Waits are capped, so a PC that slept or changed its clock looks again within the hour.
    const wait = due(t) ? 2 * 60000 : Math.min(waiting().length ? 5 * 60000 : 36e5, Math.max(30000, Math.min(nextDaily(t), retryAt()) - t));
    timer = setTimeout(look, wait);
    if (timer.unref) timer.unref();
  }
  /* A game a report left open that is in your library now (listed late, or you took it yourself) is not left as "needs you". */
  async function tidy() {
    if (running) return;
    const lib = await o.library(); let changed = false;
    if (running) return;
    for (const run of data.runs.slice(0, 10)) for (const x of run.items) {
      if (DONE.has(x.r) || !o.ownedIn(lib, { s: x.s, t: x.t, store: x.s, title: x.t, url: x.u })) continue;
      x.r = x.r === "pressed" ? "looted" : "already"; x.note = ""; changed = true;
      data.tried[x.id] = { r: x.r, at: (data.tried[x.id] || {}).at || run.at, sure: true };
    }
    if (changed) { save(); tell(); }
  }
  async function look() {
    try {
      await tidy().catch(() => {});
      if (due(now())) await run("daily");
      else if (retryAt() <= now() || await signedBackIn()) await run("retry");
    } catch (e) {} finally { schedule(); }
  }
  function due(t) { return anyOn() && !pausedNow() && data.lastDailyAt < lastDailyBefore(t); }

  function stop() { stopped = true; clearTimeout(timer); save(); }

  /* The store is signed in again: the games it signed you out of are looted now, not hours later. */
  function signedIn(store) {
    if (typeof store !== "string" || !data.on[store]) return Promise.resolve(null);
    data.signedInAt = { ...(data.signedInAt || {}), [store]: now() }; save();
    return run("spotted");
  }
  return { state, set, run, schedule, look, stop, pauseFor, signedIn, _data: () => data };
}

module.exports = { createAutopilot, plan, RETRY_AFTER };
