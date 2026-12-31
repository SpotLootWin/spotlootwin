import { noteApp, cleanItems, runList, openApp, openRun, pollFeed, appUrl, onNotificationClick } from "./claims.js";
// SpotLootWin Connector: tells the app which stores this browser (Chrome, Edge or Firefox) is signed in to.
// It never sees, reads, fills or stores a password. Signing in happens on each store's own page, where Chrome's
// password manager fills in what you saved. This worker only checks the result:
//  - "json":   the store's own signed-in check (GOG's userData.json says isLoggedIn and the user name)
//  - "cookie": a session cookie the store is known to set only while you are signed in (Steam: steamLoginSecure)
//  - "page":   an account page: the store answers it only when you are signed in, otherwise it sends you to sign in
//              (Epic does this even when it remembers your account but the session has expired)
//  - "tab":    for stores whose pages are built in the browser (Ubisoft, EA, Stove, Meta, Xbox): their account page is
//              opened in a minimized window, where they settle on the account or on sign-in; we read where it landed
//              (and, for a few, whether "log out" or "sign in" is written on it), then close it. Nothing is typed or clicked.
//  - "learn":  for other stores, the names (never the values) of the cookies that appeared when you signed in
//              through the Connector; while they exist you are signed in, when they go you are signed out.
export const STORES = [
  { key: "Steam", login: "https://store.steampowered.com/login/", domains: ["store.steampowered.com"], check: { cookie: "steamLoginSecure", domain: "store.steampowered.com" }, library: "https://store.steampowered.com/account/licenses/" },
  { key: "GOG", login: "https://login.gog.com/auth?client_id=46755278331571209&response_type=code&redirect_uri=https%3A%2F%2Fwww.gog.com%2Fon_login_success%3FreturnTo%3D%2Fen", domains: ["gog.com"], check: { json: "https://www.gog.com/userData.json", flag: "isLoggedIn", user: "username" }, library: "https://www.gog.com/en/account" },
  { key: "Epic Games", login: "https://www.epicgames.com/id/login", domains: ["epicgames.com"], check: { page: "https://accounts.epicgames.com/account/personal" }, library: "https://accounts.epicgames.com/account/transactions" },
  { key: "itch.io", login: "https://itch.io/login", domains: ["itch.io"], check: { page: "https://itch.io/my-purchases" }, library: "https://itch.io/my-purchases" },
  { key: "IndieGala", login: "https://www.indiegala.com/login", domains: ["indiegala.com"], check: { page: "https://www.indiegala.com/library", outIf: "name=\"password\"|login-form" }, library: "https://www.indiegala.com/library" },
  { key: "Stove", login: "https://profile.onstove.com/", domains: ["onstove.com"], check: { tab: "https://profile.onstove.com/", inUrl: "profile\\.onstove\\.com/[a-z]{2}(-[a-z]{2})?/\\d{5,}", outUrl: "accounts\\.onstove\\.com|/login" }, library: "https://profile.onstove.com/" },
  { key: "Amazon Prime", login: "https://luna.amazon.com/claims", domains: ["amazon.com"], check: { learn: true }, library: "https://luna.amazon.com/claims" },
  { key: "Ubisoft", login: "https://www.ubisoft.com/en-gb/account/login", domains: ["ubisoft.com"], check: { tab: "https://account.ubisoft.com/en-GB/account-information", outUrl: "/account/login|/login", inUrl: "/account/account-information", inText: "log in information", every: 24 }, library: "https://store.ubisoft.com/" },
  { key: "EA", login: "https://myaccount.ea.com/am/ui/account-information", domains: ["ea.com"], check: { tab: "https://myaccount.ea.com/am/ui/account-information", inUrl: "myaccount\\.ea\\.com/am/", inText: "EA ID", outUrl: "signin\\.ea\\.com|/login" }, library: "https://www.ea.com/games/library" },
  { key: "Meta", login: "https://auth.meta.com/", domains: ["meta.com"], check: { tab: "https://auth.meta.com/settings/", outUrl: "/login|signin", inText: "log out" }, library: "https://www.meta.com/experiences/" },
  // PlayStation: the Game Library page answers with your purchases only when you are signed in to Sony; otherwise it sends you to Sony's sign-in.
  { key: "PlayStation", login: "https://library.playstation.com/recently-purchased", domains: ["library.playstation.com"], check: { tab: "https://library.playstation.com/recently-purchased", outUrl: "my\\.account\\.sony\\.com|account\\.sonyentertainmentnetwork|/signin", inUrl: "library\\.playstation\\.com/recently-purchased", inText: "Purchased \\(\\d" }, library: "https://library.playstation.com/recently-purchased" },
  // PS Plus and the Microsoft Store use the same account as PlayStation and Xbox: their sign-in follows that one, their games are listed apart.
  { key: "PlayStation Plus", login: "https://library.playstation.com/ps-plus", domains: [], check: { same: "PlayStation" }, library: "https://library.playstation.com/ps-plus" },
  { key: "Xbox", login: "https://www.xbox.com/en-US/auth/msa?action=logIn", domains: ["xbox.com"], check: { tab: "https://account.xbox.com/en-US/Profile", outUrl: "login\\.live\\.com|login\\.microsoftonline", outText: "sign in to view profiles|sign in or sign up", inUrl: "play\\.xbox\\.com/user/([^/?#]+)", userFromUrl: true }, library: "https://www.xbox.com/en-US/play" },
  { key: "Microsoft Store", login: "https://www.xbox.com/en-US/auth/msa?action=logIn", domains: [], check: { same: "Xbox" }, library: "https://apps.microsoft.com/" },
];
const LOGINISH = /login|signin|sign-in|sign_in|\/id\/|auth\.|\/ap\/|openlogin|accounts\./i;
const MARKER = /sess|auth|login|token|sso|sid|remember|jwt|user|uid|ubi|at-main|x-main|epic_/i;
const byKey = k => STORES.find(s => s.key === k);
const now = () => Date.now();
const get = async k => (await chrome.storage.local.get(k))[k];
const put = (k, v) => chrome.storage.local.set({ [k]: v });

/* Firefox on Android has tabs but no windows: there the work happens in a background tab instead of a minimized window. */
async function openWin(o) {
  if (chrome.windows) return chrome.windows.create(o);
  return { tabs: [await chrome.tabs.create({ url: o.url, active: !!o.focused })] };
}
const closeWin = w => (chrome.windows ? chrome.windows.remove(w.id) : chrome.tabs.remove(w.tabs[0].id)).catch(() => {});

async function cookieNames(domains) {
  const all = [];
  for (const d of domains) all.push(...(await chrome.cookies.getAll({ domain: d })));
  return all.filter(c => !c.expirationDate || c.expirationDate * 1000 > now());
}

/* A "page" store behind a human check: open its account page in the minimized window and look at what it settles on. */
export async function pageInTab(s, run) {
  if (!run.win) run.win = await openWin({ url: "about:blank", state: "minimized", focused: false });
  const tab = await chrome.tabs.create({ windowId: run.win.id, url: s.check.page, active: false });
  try {
    for (let i = 0; i < 40; i++) {
      await new Promise(r => setTimeout(r, 500));
      const t = await chrome.tabs.get(tab.id).catch(() => null); if (!t) break;
      const url = t.url || "";
      if (!/^https:/.test(url) || t.status !== "complete") continue;
      if (LOGINISH.test(new URL(url).pathname)) return { state: "out", how: "the store sent its account page to sign-in" };
      let html = "";
      try { const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => [document.title, document.documentElement ? document.documentElement.outerHTML.slice(0, 400000) : ""] }); const [title, h] = (r && r.result) || []; if (/just a moment|attention required|checking your browser/i.test(title || "")) continue; html = h || ""; } catch (e) { continue; }
      if (!html) continue;
      if (s.check.outIf && new RegExp(s.check.outIf, "i").test(html)) return { state: "out", how: "the store showed its sign-in form" };
      return { state: "in", how: "the store opened your account page" };
    }
    return { state: "unknown", how: "the store's human check did not let its page open in time" };
  } finally { chrome.tabs.remove(tab.id).catch(() => {}); }
}

/* A store that has shut this PC out for a while ("Access is temporarily restricted", Ubisoft, 31 Dec 2026) is left
   alone: no check by itself for a day, so SpotLootWin does not add to what the store counts. Nothing tries to get
   round it. The message can be in a frame inside the store's sign-in form, so every readable frame is looked at. */
const REST = 24 * 36e5;
const BLOCKED_HOW = "the store has shut this PC out for a while";
const resting = st => !!(st && st.blockedAt && now() - st.blockedAt < REST);
async function isBlocked(tabId) {
  try {
    const all = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: () => {
      const t = document.body ? document.body.innerText.slice(0, 5000) : "";
      return (/access is temporarily (restricted|blocked)/i.test(t) && /unusual activity|automated/i.test(t)) || [...document.querySelectorAll('iframe[src*="captcha-delivery.com"]')].some(f => /[?&]t=bv(&|$)/.test(f.src)); } });
    return (all || []).some(r => r && r.result === true);
  } catch (e) { return false; }
}

async function tabCheck(s, run) {
  if (!run.win) run.win = await openWin({ url: "about:blank", state: "minimized", focused: false });
  const tab = await chrome.tabs.create({ windowId: run.win.id, url: s.check.tab, active: false });
  const c = s.check, rx = x => x && new RegExp(x, "i");
  try {
    // Watch the page for up to 20 seconds. Signed in only on a positive sign of the account; signed out on a sign-in page.
    let url = "";
    for (let i = 0; i < 40; i++) {
      await new Promise(r => setTimeout(r, 500));
      const t = await chrome.tabs.get(tab.id).catch(() => null); if (!t) break;
      url = t.url || t.pendingUrl || "";
      if (!/^https:/.test(url)) continue;
      if (rx(c.outUrl) && rx(c.outUrl).test(url)) return { state: "out", how: "the store sent its account page to sign-in" };
      let text = "";
      if (c.inText || c.outText) { try { const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => document.body ? document.body.innerText.slice(0, 30000) : "" }); text = (r && r.result) || ""; } catch (e) {} }
      if (rx(c.outText) && rx(c.outText).test(text)) return { state: "out", how: "the store's page asks you to sign in" };
      const urlOk = !c.inUrl || rx(c.inUrl).test(url), textOk = !c.inText || rx(c.inText).test(text);
      if (urlOk && textOk && (c.inUrl || c.inText)) return { state: "in", how: "the store showed your account", user: c.userFromUrl ? decodeURIComponent((rx(c.inUrl).exec(url) || [])[1] || "") : "" };
      if (i % 4 === 3 && await isBlocked(tab.id)) return { state: "unknown", how: BLOCKED_HOW, blockedAt: now() };
    }
    return { state: "unknown", how: "the store's page did not show your account or a sign-in page in time" };
  } finally { chrome.tabs.remove(tab.id).catch(() => {}); }
}

export async function check(s, run = {}) {
  const own = !run.win;                       // a window this check opens for itself is closed when it is done
  try { return await checkOnce(s, run); } finally { if (own && run.win && !run.keepWin) { closeWin(run.win); run.win = null; } }
}
async function checkOnce(s, run) {
  try {
    if (s.check.same) { const r = run.done && run.done[s.check.same] || await check(byKey(s.check.same), run); return { ...r, how: "same account as " + s.check.same }; }
    if (s.check.cookie) {
      const c = await chrome.cookies.get({ url: "https://" + s.check.domain + "/", name: s.check.cookie });
      return { state: c && c.value ? "in" : "out", how: "Steam session cookie" };
    }
    if (s.check.json) {
      const r = await fetch(s.check.json, { credentials: "include", cache: "no-store" });
      if (!r.ok) return { state: "unknown", how: "store did not answer (" + r.status + ")" };
      const j = await r.json();
      return { state: j[s.check.flag] ? "in" : "out", user: j[s.check.flag] ? String(j[s.check.user] || "") : "", how: "store's own sign-in check" };
    }
    if (s.check.tab) return await tabCheck(s, run);
    if (s.check.page) {
      const r = await fetch(s.check.page, { credentials: "include", redirect: "manual", cache: "no-store" });
      // A human check in front of the store (Cloudflare answers a script's ask with 403 or 503) says nothing about the
      // sign-in: read the page in a minimized window instead, where the browser passes the check as it does for you.
      if ((r.status === 403 || r.status === 503 || r.status === 429) && (r.headers.get("cf-mitigated") || /cloudflare/i.test(r.headers.get("server") || ""))) {
        // the frequent quick checks keep the last answer instead of opening a window each time
        const last = ((await get("status")) || {})[s.key];
        if (run.quick && last && last.state !== "unknown") return { state: last.state, how: last.how };
        if (run.noWindow) return { state: "unknown", how: "the store asked for a human check" };
        const t = await pageInTab(s, run);
        // the human check kept the page shut: an earlier "signed in" (often confirmed in Chrome, which passes it) still stands
        return t.state === "unknown" && last && last.state === "in" ? { ...last, how: last.how || t.how } : t;
      }
      if (r.type === "opaqueredirect" || (r.status >= 300 && r.status < 400) || r.status === 401 || r.status === 403) return { state: "out", how: "the store sent its account page to sign-in" };
      if (!r.ok) return { state: "unknown", how: "store did not answer (" + r.status + ")" };
      if (s.check.outIf && new RegExp(s.check.outIf, "i").test(await r.text())) return { state: "out", how: "the store showed its sign-in form" };
      return { state: "in", how: "the store opened your account page" };
    }
    const learned = (await get("learned")) || {}, marks = learned[s.key];
    if (!marks || !marks.length) return { state: "unknown", how: "sign in once through the Connector so it can learn this store" };
    const have = new Set((await cookieNames(s.domains)).map(c => c.name));
    return { state: marks.some(n => have.has(n)) ? "in" : "out", how: "sign-in cookies learned on " + new Date(learned[s.key + "@"] || now()).toLocaleDateString() };
  } catch (e) { return { state: "unknown", how: "check failed: " + String(e.message || e).slice(0, 80) }; }
}

// Checks run one after another (two at once would share and close each other's window).
let queue = Promise.resolve();
export function checkAll(keys, opts = {}) { const job = queue.then(() => ownWork(() => runChecks(keys, opts))); queue = job.catch(() => {}); return job; }
async function runChecks(keys, opts) {
  const status = (await get("status")) || {}, mine = await get("mine"), last = (await get("lastTabRun")) || 0;
  const quick = opts.quick && now() - last < 6 * 36e5;                               // the windowed checks run on request, or at most every 6 hours
  const run = { quick: !!opts.quick, noWindow: !!opts.noWindow, keepWin: true };   // one minimized window for the whole round, closed at its end
  try {
    for (const s of STORES) {
      if (keys ? !keys.includes(s.key) : (mine && !mine.includes(s.key))) continue;
      if ((s.check.tab || (s.check.same && byKey(s.check.same).check.tab)) && quick) continue;
      const was = status[s.key];
      // by itself: never a store that shut this PC out, and Ubisoft at most once a day
      if (!(keys && keys.length === 1) && resting(was)) continue;
      if (!keys && s.check.every && was && now() - (was.at || 0) < s.check.every * 36e5) continue;
      const r = await check(s, run); (run.done = run.done || {})[s.key] = r;
      status[s.key] = { ...r, at: now(), login: s.login, library: s.library };
    }
    if (!quick && STORES.some(s => s.check.tab && (!keys || keys.includes(s.key)))) await put("lastTabRun", now());
  } finally { if (run.win) closeWin(run.win); }
  await put("status", status); await broadcast(status); return status;
}

// Connect: open the sign-in pages of the stores that are not signed in yet, one window, one tab each.
// Before opening we note the cookie names already there; once the tab leaves the sign-in page we compare.
async function connect(keys, force) {
  // The last saved check decides which stores to open, so the first sign-in page opens at once (a fresh check of every
  // store first took up to a minute, and a Start pressed again meanwhile opened a second set of windows).
  // force: open these stores' sign-in pages whatever the saved check says (the app could not confirm them).
  const saved = (await get("status")) || {};
  const status = force ? {} : keys.some(k => !saved[k]) ? await checkAll(keys.filter(k => !saved[k])).then(st => ({ ...saved, ...st })) : saved;
  const todo = STORES.filter(s => keys.includes(s.key) && status[s.key]?.state !== "in" && !(keys.length > 1 && resting(saved[s.key])));
  if (!todo.length) return { opened: 0 };
  const pending = (await get("pending")) || {};
  let win = null;
  for (const s of todo) {
    const before = (await cookieNames(s.domains)).map(c => c.name);
    const tab = win ? await chrome.tabs.create({ windowId: win.id, url: s.login, active: false }) : (win = await openWin(todo.length === 1 ? { url: s.login, type: "popup", width: 540, height: 780, focused: true } : { url: s.login, focused: true })).tabs[0];
    pending[tab.id] = { key: s.key, before, seenLogin: false, at: now() };
  }
  await put("pending", pending);
  return { opened: todo.length, tabs: Object.keys(pending).map(Number).filter(id => todo.some(s => pending[id].key === s.key && now() - pending[id].at < 5000)) };
}

async function learnFrom(key, before) {
  const s = byKey(key); if (!s || !s.check.learn) return false;
  const after = await cookieNames(s.domains), old = new Set(before || []);
  const fresh = after.filter(c => !old.has(c.name));
  let marks = fresh.filter(c => MARKER.test(c.name)).map(c => c.name);
  if (!marks.length) marks = fresh.filter(c => c.httpOnly).map(c => c.name);
  if (!marks.length) return false;
  const learned = (await get("learned")) || {};
  learned[key] = [...new Set(marks)].slice(0, 6); learned[key + "@"] = now();
  await put("learned", learned); return true;
}

chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (info.status !== "complete" || !tab.url) return;
  const pending = (await get("pending")) || {}, p = pending[tabId]; if (!p) return;
  const s = byKey(p.key), onSite = s.domains.some(d => new URL(tab.url).hostname.endsWith(d));
  const blocked = async () => {
    // Its own page says it: the window stays open for you to read, and no check is sent after it.
    if (!(await isBlocked(tabId))) return false;
    const st = (await get("status")) || {}; st[p.key] = { ...(st[p.key] || {}), state: "unknown", how: BLOCKED_HOW, user: "", blockedAt: now(), at: now(), login: s.login, library: s.library };
    await put("status", st); await broadcast(st); return true;
  };
  if (s.check.tab && onSite) { if (await blocked()) return; setTimeout(() => { blocked().catch(() => {}); }, 5000); }   // the message can come a moment after the page
  // GOG's "you are signed in" step has "login" in its address too
  if (LOGINISH.test(tab.url) && !/^https:\/\/www\.gog\.com\/on_login_success/.test(tab.url)) { p.seenLogin = true; await put("pending", pending); return; }
  let r = s.check.tab ? (await checkAll([p.key]))[p.key] : await check(s);
  if (r.state !== "in" && s.check.learn && p.seenLogin && onSite) { if (await learnFrom(p.key, p.before)) r = await check(s); }
  if (r.state === "in") {
    delete pending[tabId]; await put("pending", pending);
    // Saved straight away (a full round of checks can be queued behind slow ones), then the tab we opened closes.
    const st = (await get("status")) || {}; st[p.key] = { ...(st[p.key] || {}), ...r, at: now(), login: s.login, library: s.library }; await put("status", st); await broadcast(st);
    chrome.tabs.remove(tabId).catch(() => {});                                      // done: close the tab we opened
    checkAll([p.key]).catch(() => {});
  }
});
// Tab numbers are only good until the browser closes: a sign-in left open then is forgotten at the next start.
chrome.runtime.onStartup.addListener(() => put("pending", {}));
chrome.tabs.onRemoved.addListener(async tabId => { const pending = (await get("pending")) || {}; if (pending[tabId]) { delete pending[tabId]; await put("pending", pending); } });

/* ---------- Signing in through Chrome for the SpotLootWin app for Windows ----------
   The app's own sign-in windows cannot use Chrome's saved passwords. So when the app asks, its Start opens the
   SpotLootWin page in this Chrome (handoff.html); the page asks for "handoff"; the Connector signs in here as usual
   (connect: Chrome fills in the password, or the store already knows you), and as each store shows the account it
   gives that store's sign-in cookies to the app on this PC, which keeps them in its own browser.
   Where and what: the app's address comes from handoff.json, which the app writes next to the page in its own folder
   (never from the page or the web); only the app's ports on this PC; only that store's own cookies; nothing else. */
// The sites whose cookies make up each store's sign-in (only sites this Connector may read).
const HANDOFF_SITES = { "Steam": ["steampowered.com", "steamcommunity.com"], "PlayStation Plus": ["playstation.com", "sony.com"], "PlayStation": ["playstation.com", "sony.com"],
  "Xbox": ["xbox.com", "live.com"], "Microsoft Store": ["xbox.com", "live.com"], "Ubisoft": ["ubisoft.com"], "Amazon Prime": ["amazon.com"] };
export const handoffSites = key => HANDOFF_SITES[key] || (byKey(key) ? byKey(key).domains : []);
export async function handoffCookies(key) {
  const out = new Map();
  for (const d of handoffSites(key)) for (const c of await chrome.cookies.getAll({ domain: d })) {
    if (c.partitionKey || (c.expirationDate && c.expirationDate * 1000 < now())) continue;
    out.set(c.name + "|" + c.domain + "|" + c.path, { name: c.name, value: c.value, domain: c.domain, hostOnly: !!c.hostOnly, path: c.path || "/", secure: !!c.secure, httpOnly: !!c.httpOnly, sameSite: c.sameSite || "unspecified", session: !!c.session, expirationDate: c.expirationDate });
  }
  return [...out.values()].slice(0, 400);
}
const handoffRuns = new Map();   // the app's run token -> the stores still to hand over in it
export async function handoff(sender, wait = 3000) {
  let origin = ""; try { const u = new URL(sender.tab.url); if ((u.hostname === "localhost" || u.hostname === "127.0.0.1") && ["8765", "8766", "8767", "8768"].includes(u.port)) origin = u.origin; } catch (e) {}
  if (!origin) return { ok: false, why: "not the SpotLootWin page" };
  const job = await fetch(origin + "/handoff.json", { cache: "no-store" }).then(r => r.ok ? r.json() : null).catch(() => null);
  if (!job || !/^\d{2,5}$/.test(String(job.port)) || !/^[A-Za-z0-9_-]{32,128}$/.test(String(job.token)) || !(job.until > now()) || !Array.isArray(job.keys)) return { ok: false, why: "the app is not asking for a sign-in" };
  const keys = job.keys.filter(k => byKey(k)), base = "http://127.0.0.1:" + job.port + "/";
  const windowed = k => { const s = byKey(k); return !!(s.check.tab || (s.check.same && byKey(s.check.same).check.tab)); };
  // Stores that need a page opened to tell (a "page" or "tab" check) are checked live once at the start. After that they
  // go by the saved status, which the sign-in window's own watcher updates when the store leaves its sign-in page.
  // Checking them live every 3 seconds loaded the store's pages again and again in the background while the user was
  // on its sign-in form (IndieGala: "please answer the captcha" right after ticking it, and new background windows).
  const quick = k => { const c = byKey(k).check; return !!(c.cookie || c.json); };
  const saved1 = async k => (((await get("status")) || {})[k] || {}).state;
  const state = async k => windowed(k) ? saved1(k) : (await check(byKey(k))).state;
  const later = async k => quick(k) ? (await check(byKey(k))).state : saved1(k);
  // Start pressed again while a run is going (the app keeps the same run and adds stores to it): take the new stores
  // into the run, and open again the sign-in pages of every store not handed over yet. The user asked again because
  // they saw nothing; answering "already running" and doing nothing left them with an empty page.
  // One store at a time: its sign-in window opens, and the next one opens when that store is signed in or its window is
  // closed (closing it skips the store). Four windows at once were too much to take in.
  const openNext = async run => {
    if (run.tab && await chrome.tabs.get(run.tab).then(() => true, () => false)) return run.current;
    run.tab = 0; run.current = "";
    while (run.queue.length) {
      const k = run.queue.shift(); if (!run.left.has(k)) continue;
      const r = await connect([k], true).catch(() => ({ opened: 0 }));
      if (r.opened) { run.tab = (r.tabs || [])[0] || 0; run.current = k; return k; }
    }
    return "";
  };
  const running = handoffRuns.get(job.token);
  if (running) {
    for (const k of keys) if (!running.all.has(k)) { running.all.add(k); running.left.add(k); }
    // the open store's window comes to the front; a store skipped earlier (its window closed) is offered again
    if (running.tab) await chrome.tabs.update(running.tab, { active: true }).then(t => chrome.windows.update(t.windowId, { focused: true }), () => { running.tab = 0; running.current = ""; });
    running.queue = [...running.left].filter(k => k !== running.current);
    const now1 = await openNext(running);
    return { ok: true, keys, opened: now1 ? 1 : 0, current: now1, next: running.queue.filter(k => running.left.has(k)), waiting: [...running.left], inChrome: [] };
  }
  const run = { all: new Set(keys), left: new Set(keys), queue: [], tab: 0, current: "" };
  handoffRuns.set(job.token, run);
  const send = (path, body) => fetch(base + path, { method: "POST", headers: { "content-type": "application/json", "x-slw-token": job.token }, body: JSON.stringify(body) }).then(r => r.ok ? r.json().catch(() => ({})) : null).catch(() => null);
  await send("hello", { version: chrome.runtime.getManifest().version, keys });
  // Stores with a quick check are asked directly (not behind other checks that may be running); the ones that need a
  // page opened go by the Connector's saved checks, which its sign-in tabs update.
  const first = {};
  for (const k of keys) first[k] = await state(k);
  const saved = (await get("status")) || {};
  for (const k of keys) if (!windowed(k) && first[k]) saved[k] = { ...(saved[k] || {}), state: first[k], at: now(), login: byKey(k).login, library: byKey(k).library };
  await put("status", saved);
  run.queue = keys.filter(k => first[k] !== "in");                 // this Chrome's sign-in pages, for the stores not signed in here
  const current = await openNext(run), opened = current ? 1 : 0;
  const inChrome = keys.filter(k => first[k] === "in");
  (async () => {
    const gave = new Set();
    while (run.left.size && now() < job.until) {
      for (const k of [...run.left]) {
        if ((first[k] === "in" ? (first[k] = "", "in") : await later(k)) !== "in") continue;
        run.left.delete(k);
        const r = await send("cookies", { key: k, state: "in", ua: navigator.userAgent, cookies: await handoffCookies(k) });
        // The app could not confirm it (Chrome's saved check may be old): show this store's sign-in page here once,
        // instead of nothing, and keep waiting for it.
        if (r && r.ok === false && !gave.has(k)) { gave.add(k); run.left.add(k); await put("status", { ...((await get("status")) || {}), [k]: { ...(((await get("status")) || {})[k] || {}), state: "unknown", at: now() } }); run.queue.push(k); }
      }
      if (run.left.size) { await openNext(run); await new Promise(r => setTimeout(r, wait)); }
    }
    await send("done", { left: [...run.left] });
    handoffRuns.delete(job.token);
  })();
  return { ok: true, keys, opened, current, next: run.queue.filter(k => run.left.has(k)), inChrome, waiting: keys.filter(k => !inChrome.includes(k)) };
}
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (!m || m.fgr !== "handoff") return;
  handoff(sender).then(reply, () => reply({ ok: false }));
  return true;
});

// A sign-in or sign-out anywhere in the browser updates the app within seconds.
// The checks themselves make the stores renew their cookies, and so does an open store page. Answering every one of those
// with another check went round for ever (30 Dec 2026: a request to every store every half minute and a hidden window
// each time, which slowed the whole PC). So a cookie that changes while a check or a library read runs, or just after, only
// counts when the store never set one by that name before (signing in adds some); and a store is asked again at most
// every 2 minutes, or every 30 when that takes a window. The times are kept in storage: the browser stops this worker often.
const SETTLE = 8000, QUICK_GAP = 2 * 60000, WINDOW_GAP = 30 * 60000;
let busy = 0, quietUntil = 0, timer = null, timerAt = 0;
async function ownWork(fn) { busy++; try { return await fn(); } finally { busy--; quietUntil = now() + SETTLE; } }
const touched = new Set(), namesSeen = new Set();
function lookIn(ms) { const at = now() + ms; if (timer && timerAt >= at) return; clearTimeout(timer); timerAt = at; timer = setTimeout(cookieCheck, ms); }
async function cookieCheck() {
  timer = null;
  const mine = await get("mine"), asked = (await get("cookieAsked")) || {}, quickAt = asked.quick || {}, windowAt = asked.window || {}, keys = [...touched].filter(k => !mine || mine.includes(k)); touched.clear();
  const due = keys.filter(k => now() - (quickAt[k] || 0) >= QUICK_GAP), wait = keys.filter(k => !due.includes(k));
  if (due.length) {
    for (const k of due) quickAt[k] = now();
    await put("cookieAsked", { quick: quickAt, window: windowAt });
    await checkAll(due, { quick: true, noWindow: true });
    // A store behind a human check (quick checks keep its last answer) is read properly once its cookies changed, but
    // never while one of its pages is on the sign-in form: loading its pages then could spoil the form (captcha).
    const st = (await get("status")) || {}, tabs = await chrome.tabs.query({}).catch(() => []);
    const onForm = s => tabs.some(t => { try { const u = new URL(t.url || ""); return s.domains.some(d => u.hostname.endsWith(d)) && LOGINISH.test(u.href); } catch (e) { return false; } });
    const proper = due.filter(k => byKey(k).check.page && (st[k] || {}).state !== "in" && !onForm(byKey(k)) && now() - (windowAt[k] || 0) >= WINDOW_GAP);
    if (proper.length) { for (const k of proper) windowAt[k] = now(); await put("cookieAsked", { quick: quickAt, window: windowAt }); await checkAll(proper); }
  }
  // asked a moment ago: look once more when its pause is over
  if (wait.length) { for (const k of wait) touched.add(k); lookIn(Math.max(5000, Math.min(...wait.map(k => quickAt[k] + QUICK_GAP - now())))); }
}
chrome.cookies.onChanged.addListener(({ cookie, removed }) => {
  // The stores that need a page opened to be checked (Ubisoft, EA, Xbox...) are left to the round every 6 hours and the sign-in windows.
  const hit = STORES.filter(s => !s.check.tab && s.domains.some(d => cookie.domain.replace(/^\./, "").endsWith(d))); if (!hit.length) return;
  const id = cookie.domain + "|" + cookie.name, fresh = !removed && !namesSeen.has(id); if (!removed) namesSeen.add(id);
  if ((busy || now() < quietUntil) && !fresh) return;
  for (const s of hit) touched.add(s.key);
  lookIn(5000);   // sites change cookies in bursts: wait for the burst to end
});
// Creating an alarm that exists restarts its countdown, and this file runs again every time Chrome wakes the worker
// (the five-minute art alarm wakes it often), so an hourly alarm made here unconditionally would never fire. Make each one only once.
export async function ensureAlarm(name, periodInMinutes) {
  const a = await chrome.alarms.get(name).catch(() => null);
  if (!a || a.periodInMinutes !== periodInMinutes) await chrome.alarms.create(name, { periodInMinutes });
}
ensureAlarm("recheck", 60);
chrome.alarms.onAlarm.addListener(a => { if (a.name === "recheck") checkAll(null, { quick: true }); });

let lastSent = "";
async function broadcast(status, force) {
  const key = JSON.stringify(Object.keys(status || {}).sort().map(k => [k, status[k] && status[k].state, status[k] && status[k].user || ""]));
  if (!force && key === lastSent) return;                                            // nothing changed: the app is not woken for nothing
  lastSent = key;
  const tabs = await chrome.tabs.query({ url: ["http://localhost/*", "http://127.0.0.1/*"] }).catch(() => []);
  for (const t of tabs) chrome.tabs.sendMessage(t.id, { fgr: "status", status }).catch(() => {});
}

const LATER = ["library", "details", "news", "run", "art", "popup", "openapp", "openrun", "alerts", "handoff"];   // answered by the listeners further down
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  (async () => {
    if (m.keys && (m.fgr === "status" || m.fgr === "check")) await put("mine", m.keys);          // the stores the user uses, as set in the app
    if (m.fgr === "status") return reply({ status: (await get("status")) || (await checkAll(null, { quick: true })), stores: STORES.map(s => s.key) });
    if (m.fgr === "check") return reply({ status: await checkAll(m.keys) });
    if (m.fgr === "connect") return reply(await connect((m.keys || []).filter(k => byKey(k))));
    if (m.fgr === "signedin") {                                                     // "I'm signed in now" pressed for a store the Connector could not tell
      const pending = (await get("pending")) || {}, entry = Object.entries(pending).find(([, p]) => p.key === m.key);
      if (entry) await learnFrom(m.key, entry[1].before);
      return reply({ status: await checkAll([m.key]) });
    }
    if (m.fgr === "vouch" && sender.id === chrome.runtime.id && byKey(m.key)) {    // the app: Chrome confirmed this sign-in and handed it over
      const st = (await get("status")) || {}, cur = st[m.key] || {};
      if (cur.state !== "out") { st[m.key] = { ...cur, state: "in", at: now(), how: "confirmed in your Chrome", login: byKey(m.key).login, library: byKey(m.key).library }; await put("status", st); await broadcast(st); }
      return reply({ status: st });
    }
    if (m.fgr === "forget") { const l = (await get("learned")) || {}; delete l[m.key]; delete l[m.key + "@"]; await put("learned", l); return reply({ status: await checkAll([m.key]) }); }
    if (!LATER.includes(m.fgr)) reply({});
  })();
  return !LATER.includes(m.fgr);
});
chrome.runtime.onInstalled.addListener(() => checkAll(null, { quick: true }));

/* ---------- Library reading: the games you own, read from the stores' own pages in this signed-in Chrome ----------
   Only titles, ids and public game pages are kept (never download links, orders' prices or account details).
   Verified on real accounts, 22 Nov 2026: GOG 251 games, Steam 1001 app ids, Epic order history, itch.io purchases. */
const LIB_EVERY = 6 * 36e5;
const strip = s => String(s || "").replace(/&amp;/g, "&").replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
// Some stores show your games only on their own pages. Open the page in a minimized window, read what the page shows
// (titles, dates, links; never a password or a sign-in key), close it. Nothing is typed or bought; only "next page" addresses are opened.
export async function withTab(startUrl, fn, opts = {}) {
  // Minimized unless the site only draws its list in a window that can be seen (Xbox): then a small window that does not take focus.
  const win = await openWin(opts.visible ? { url: "about:blank", state: "normal", focused: false, width: 560, height: 480 } : { url: "about:blank", state: "minimized", focused: false });
  try {
    const tab = await chrome.tabs.create({ windowId: win.id, url: startUrl, active: false });
    const go = async u => { await chrome.tabs.update(tab.id, { url: u }); await new Promise(r => setTimeout(r, 800)); };
    const read = async (func, args = []) => { try { const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func, args }); return r ? r.result : null; } catch (e) { return null; } };
    const wait = async (func, ok, tries = 40, args = []) => { let v = null; for (let i = 0; i < tries; i++) { await new Promise(r => setTimeout(r, 500)); v = await read(func, args); if (ok(v)) return v; } return v; };
    const here = async () => { const x = await chrome.tabs.get(tab.id).catch(() => null); return x ? x.url || x.pendingUrl || "" : ""; };
    return await fn({ tab, go, read, wait, url: here });
  } finally { closeWin(win); }
}
export const READERS = {
  async GOG() {
    const out = [];
    for (let page = 1; page <= 60; page++) {
      const d = await fetch(`https://www.gog.com/account/getFilteredProducts?mediaType=1&page=${page}&sortBy=title`, { credentials: "include" }).then(r => r.json());
      for (const p of d.products || []) { const rd = p.releaseDate && (p.releaseDate.date || p.releaseDate), y = typeof rd === "number" ? new Date(rd * 1000).getUTCFullYear() : /^\d{4}/.test(String(rd || "")) ? +String(rd).slice(0, 4) : 0;
        out.push({ t: p.title, id: String(p.id), link: p.url ? "https://www.gog.com" + p.url : "", img: p.image ? "https:" + p.image + "_392.jpg" : "", tags: p.category ? [String(p.category)] : [], score: p.rating > 0 ? Math.round(p.rating * 2) : 0, year: y > 1970 ? y : 0 }); }
      if (page >= (d.totalPages || 1)) break;
    }
    return out;
  },
  // The order history is newest first. Within a day of a full read, reading stops at the first page with nothing new on it
  // (one or two requests instead of one for every ten games), so the app can look often for a game taken elsewhere.
  async "Epic Games"(prev) {
    const known = prev && Array.isArray(prev.games) && now() - (prev.fullAt || 0) < 864e5 ? new Map(prev.games.map(g => [g.t, g])) : null;
    const out = [], seen = new Set(); let token = "", short = false;
    for (let i = 0; i < 100; i++) {
      const d = await fetch("https://accounts.epicgames.com/account/v2/payment/ajaxGetOrderHistory?sortDir=DESC&sortBy=DATE&locale=en-US" + (token ? "&nextPageToken=" + encodeURIComponent(token) : ""), { credentials: "include" }).then(r => r.json());
      let fresh = 0;
      for (const o of d.orders || []) for (const it of o.items || []) {
        const t = strip(it.description); if (!t || seen.has(t)) continue; seen.add(t);
        if (known && known.has(t)) continue; fresh++;
        out.push({ t, at: o.createdAtMillis ? new Date(o.createdAtMillis).toISOString() : "", ns: it.namespace || "", oid: it.offerId || "" });
      }
      if (known && (d.orders || []).length && !fresh) { short = true; break; }
      if (!d.nextPageToken || d.nextPageToken === token) break; token = d.nextPageToken;
    }
    await epicDetails(out);
    const games = out.map(({ ns, oid, ...g }) => g);
    if (!known) return games;
    if (!short && !seen.size) return [];                                            // no answer: the caller keeps the last list
    return Object.assign([...games, ...prev.games], { fullAt: prev.fullAt });
  },
  async "itch.io"() {
    const out = [], seen = new Set();
    for (let page = 1; page <= 100; page++) {
      const html = await fetch("https://itch.io/my-purchases" + (page > 1 ? "?page=" + page : ""), { credentials: "include" }).then(r => r.text());
      const cells = html.split(/class="game_cell\b/).slice(1); let added = 0;
      for (const c of cells) {
        const id = (/data-game_id="(\d+)"/.exec(c) || [])[1], title = strip((/class="[^"]*\bgame_title\b[^"]*"[^>]*>\s*<a[^>]*>([^<]+)</.exec(c) || /class="title game_link"[^>]*>([^<]+)</.exec(c) || [])[1]);
        const href = (/href="(https:\/\/[^"/]+\.itch\.io\/[^"/]+)/.exec(c) || [])[1] || "";       // the game's public page; download links are dropped
        if (!title || seen.has(id || title)) continue; seen.add(id || title); added++;
        out.push({ t: title, id: id || "", link: href });
      }
      if (!added) break;                                                              // a page with nothing new is the end
    }
    return out;
  },
  // Stove builds its product list inside the page: open the profile in a minimized window, follow it to your member page,
  // open its Products tab and read the store links once they appear.
  async Stove() {
    const win = await openWin({ url: "about:blank", state: "minimized", focused: false });
    try {
      const tab = await chrome.tabs.create({ windowId: win.id, url: "https://profile.onstove.com/", active: false });
      let base = "";
      for (let i = 0; i < 30 && !base; i++) { await new Promise(r => setTimeout(r, 500)); const t = await chrome.tabs.get(tab.id); base = (/^(https:\/\/profile\.onstove\.com\/[a-z]{2}(?:-[a-z]{2})?\/\d{5,})/i.exec(t.url || "") || [])[1] || ""; }
      if (!base) throw new Error("not signed in to Stove");
      await chrome.tabs.update(tab.id, { url: base + "/products" });
      let games = [];
      for (let i = 0; i < 30; i++) {
        await new Promise(r => setTimeout(r, 500));
        try {
          const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => { const g = {}; for (const a of document.querySelectorAll("a[href*='store.onstove.com']")) { const m = /\/games\/(\d+)/.exec(a.href), t = a.textContent.trim(); if (m && t && !g[m[1]]) g[m[1]] = t; } return { url: location.pathname, g, done: /Store Product/i.test(document.body.innerText) }; } });
          const v = r && r.result; if (v && v.url.endsWith("/products") && v.done) { games = Object.entries(v.g).map(([id, t]) => ({ t, id, link: "https://store.onstove.com/en/games/" + id })); if (games.length || i > 12) break; }
        } catch (e) {}
      }
      return games;
    } finally { closeWin(win); }
  },
  // IndieGala: claimed freebies are listed in Library → Showcase as links to freebies.indiegala.com/<game> (seen on a real account's
  // account, 22 Nov). Read them from the library page; if the page builds them in the browser, open it in a minimized window.
  async IndieGala() {
    const pick = list => { const g = {}; for (const [href, t] of list) { const m = /^https:\/\/freebies\.indiegala\.com\/([a-z0-9-]+)\/?$/i.exec(href); if (m && t && !g[m[1]]) g[m[1]] = strip(t); } return Object.entries(g).map(([id, t]) => ({ t, id, link: "https://freebies.indiegala.com/" + id })); };
    const res = await fetch("https://www.indiegala.com/library", { credentials: "include" }), html = await res.text();
    // Signed out, IndieGala shows its sign-in form here: that is not an empty library (it made a fresh claim look
    // "not in your account yet"). Fail the read, so the last list is kept and the store is marked to sign in again.
    if (/\/login/i.test(res.url || "") || /name="password"|login-form/i.test(html)) throw new Error("IndieGala showed its sign-in form");
    let games = pick([...html.matchAll(/href="(https:\/\/freebies\.indiegala\.com\/[^"?#]+)"[^>]*>\s*([^<]+?)\s*</g)].map(m => [m[1], m[2]]));
    if (games.length) return games;
    const win = await openWin({ url: "about:blank", state: "minimized", focused: false });
    try {
      const tab = await chrome.tabs.create({ windowId: win.id, url: "https://www.indiegala.com/library", active: false });
      for (let i = 0; i < 30; i++) {
        await new Promise(r => setTimeout(r, 500));
        try {
          const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => [...document.querySelectorAll("a[href^='https://freebies.indiegala.com/']")].map(a => [a.href, a.textContent.trim()]) });
          games = pick((r && r.result) || []); if (games.length || i > 16) break;
        } catch (e) {}
      }
      return games;
    } finally { closeWin(win); }
  },
  async Steam(prev) {
    // a broken or empty answer here is not the end: Steam's own page is asked next
    const d = await fetch("https://store.steampowered.com/dynamicstore/userdata/?t=" + now(), { credentials: "include" }).then(r => r.json()).catch(() => ({}));
    const ids = ((d && d.rgOwnedApps) || []).map(String);
    // Steam sometimes answers with an empty list (for example right after the browser or the Connector starts). That is "no answer", not "no games".
    if (!ids.length) {   // since 27 Nov Steam often answers the Connector itself with an empty list; the same question asked from Steam's own page still answers
      const viaPage = await withTab("https://store.steampowered.com/account/", ({ wait }) => wait(async () => { try { const r = await fetch("/dynamicstore/userdata/?t=" + Date.now(), { credentials: "include" }); const d = await r.json(); return (d.rgOwnedApps || []).map(String); } catch (e) { return null; } }, v => Array.isArray(v) && v.length > 0, 12));
      if (Array.isArray(viaPage) && viaPage.length) ids.push(...viaPage);
    }
    if (!ids.length) throw new Error("Steam gave an empty list");
    await put("steamOwned", ids);
    const info = await steamDetails(ids);
    return ids.filter(id => info[id] && info[id].n).map(id => { const x = info[id]; return { t: x.n, steam: id, img: x.img || "", kind: x.kind, adult: !!x.adult, tags: x.tags || [], modes: x.modes || [], ctrl: !!x.ctrl, score: x.score || 0, rc: x.rc || 0, year: x.year || 0 }; });
  },
  // Xbox shows no list of owned games on the web. Two things it does show, both read here:
  //  1. play.xbox.com/library lists the games you have played, with the day and the device (checked on a real account, 27 Nov).
  //  2. Each game's store page says "You own this" when it is yours. That is checked, at most once a day, for the games on
  //     Xbox's free-to-play list, so SpotLootWin can tell which of them you already have.
  async Xbox() {
    // play.xbox.com/library directly: the www.xbox.com address lands on the Play home page, which has no list (29 Nov, 0 games read)
    // The page shows its "start playing" empty state for a moment before the list arrives (9 Dec: 0 games read):
    // "empty" is believed only after it has stayed that way for 8 seconds.
    let emptyFor = 0;
    const played = await withTab("https://play.xbox.com/library", ({ wait }) => wait(() => {
      const out = [];
      for (const b of document.querySelectorAll("button[aria-label]")) { const m = /^(.+), (\d{1,2}\/\d{1,2}\/\d{2,4}), (.+)$/.exec(b.getAttribute("aria-label")); if (m) out.push([m[1], m[2], m[3]]); }
      return { out, empty: /\/library/.test(location.pathname) && /start playing|play your first|\u05d4\u05ea\u05d7\u05dc \u05dc\u05e9\u05d7\u05e7/i.test(document.body ? document.body.innerText : ""), signin: /login\.live\.com|login\.microsoftonline/.test(location.href) };
    }, v => v && (v.out.length || v.signin || (v.empty ? ++emptyFor >= 16 : (emptyFor = 0, false))), 60), { visible: true });
    if (!played || played.signin) throw new Error("not signed in to Xbox");
    const day = s => { const [m, d, y] = s.split("/").map(Number); const t = Date.UTC(y < 100 ? 2000 + y : y, m - 1, d); return Number.isFinite(t) ? new Date(t).toISOString() : ""; };
    const games = [], pc = [];
    for (const [title, d, dev] of played.out) { const g = { t: title.trim(), played: day(d), p: /\bPC\b|Windows/i.test(dev) ? "PC" : "Xbox" }; (g.p === "PC" ? pc : games).push(g); }
    await put("msPlayed", pc);
    const own = (await get("xboxOwn")) || {}, nowT = now();
    let list = [];
    try { const c = await fetch((await appUrl()) + "collection.json", { cache: "no-store" }).then(r => r.json()); list = (c.offers || []).filter(o => o && o.via === "Xbox free-to-play page" && /^https:\/\/www\.xbox\.com\/en-US\/games\/store\//.test(String(o.url || ""))); } catch (e) {}
    const due = list.filter(o => !own[o.id] || nowT - own[o.id].at > 864e5).slice(0, 20);
    if (due.length) await withTab("about:blank", async ({ go, wait }) => {
      for (const o of due) {
        await go(o.url);
        const v = await wait(() => { const tx = ((document.querySelector("main") || document.body || {}).innerText || ""); return { own: /you own this/i.test(tx), ready: tx.length > 400 && /\b(get|install|play|buy|free)\b/i.test(tx) }; }, v => v && (v.own || v.ready), 24);
        // "You own this" arrives a few seconds after the rest of the page: look for up to 6 more seconds
        if (v && (v.own || v.ready)) { const v2 = v.own ? v : await wait(() => /you own this/i.test(((document.querySelector("main") || document.body || {}).innerText || "")), x => x === true, 12);
          own[o.id] = { at: now(), own: !!(v.own || v2 === true), t: o.title, u: o.url }; }
      }
    }, { visible: true });
    for (const k of Object.keys(own)) if (!list.some(o => o.id === k) && nowT - own[k].at > 30 * 864e5) delete own[k];
    await put("xboxOwn", own);
    const have = new Set(games.map(g => normT(g.t)));
    for (const o of Object.values(own)) if (o.own && !have.has(normT(o.t))) { games.push({ t: o.t, link: o.u, p: "Xbox", owned: true }); have.add(normT(o.t)); }
    return games;
  },
  // Games played on a Windows PC, from the same Xbox page (one Microsoft account). Read together with Xbox.
  async "Microsoft Store"() { return ((await get("msPlayed")) || []).map(g => ({ ...g, p: "PC" })); },
  // PlayStation: Game Library, Purchased lists every game on the account, free-to-play ones included, 24 to a page
  // (checked on a real account, 27 Nov: 160 items on 7 pages). Titles, store links and pictures are read; nothing else.
  async PlayStation() {
    return withTab("https://library.playstation.com/recently-purchased", async ({ read, wait, url }) => {
      const page = () => { const rows = [...document.querySelectorAll('[data-qa="collection-game-list-product"]')].map(r => { const a = r.querySelector('[data-qa="collection-game-list-product#store-link"]'), im = r.querySelector('[data-qa="collection-game-list-product#game-art#image#image"]');
          return { t: ((r.querySelector('[data-qa="collection-game-list-product#title"]') || {}).innerText || "").trim(), link: a ? a.href.split("?")[0] : "", img: im ? String(im.src || "").split("?")[0] : "", plat: [...r.querySelectorAll('[data-qa^="collection-game-list-product#platform-tags#tag"]')].map(x => x.innerText.trim()).join(",") }; });
        const h = ((document.querySelector('[data-qa="collection-game-list-header"]') || {}).innerText || ""), m = /(\d+)\s*-\s*(\d+)\s+of\s+(\d+)/i.exec(h);
        return { rows, from: m ? +m[1] : 0, to: m ? +m[2] : 0, total: m ? +m[3] : 0, path: location.pathname, empty: !rows.length && /no games|nothing here|haven't purchased/i.test(document.body ? document.body.innerText : "") }; };
      const out = new Map(); let lastTo = 0;
      for (let p = 1; p <= 40; p++) {
        // Next page: press the page's own "next" button. Opening ".../recently-purchased/2" directly sends you back to page 1
        // (found on a real account, 9 Dec: that is why only 22 games were read).
        if (p > 1) { const moved = await read(() => { const b = document.querySelector('[data-qa="pagination#next"]'); if (!b || b.disabled || b.getAttribute("aria-disabled") === "true") return false; b.click(); return true; }); if (!moved) break; }
        // Wait for THIS page: its "25 - 48 of 160" heading must start right after the last page read.
        const want = lastTo + 1;
        const v = await wait(page, v => v && ((v.rows.length && v.total && v.from === want) || (p === 1 && v.empty)), 50);
        if (v && v.rows.length && v.total && v.from !== want) break;                 // the next page never came: keep what was read
        if (/sony\.com|signin/i.test(await url())) throw new Error("not signed in to PlayStation");
        if (!v || !v.rows.length) break;
        const before = out.size;
        for (const r of v.rows) if (r.t && !out.has(r.t)) out.set(r.t, { t: r.t, link: /^https:\/\/store\.playstation\.com\//.test(r.link) ? r.link : "", img: /^https:\/\/image\.api\.playstation\.com\//.test(r.img) ? r.img : "", p: "PlayStation", tags: r.plat ? [r.plat] : [] });
        lastTo = v.to;
        if (v.total ? v.to >= v.total : out.size === before) break;
      }
      return [...out.values()];
    });
  },
  // PS Plus: the Game Library's PlayStation Plus page. Without a membership Sony shows "join" there instead of games.
  async "PlayStation Plus"() {
    return withTab("https://library.playstation.com/ps-plus", async ({ wait }) => {
      const v = await wait(() => ({ rows: [...document.querySelectorAll('[data-qa="collection-game-list-product#title"]')].map(x => x.innerText.trim()).filter(Boolean), join: /discover more games when you join|join playstation plus/i.test(document.body ? document.body.innerText : "") }), v => v && (v.rows.length || v.join), 40);
      const games = ((v && v.rows) || []).map(t => ({ t, p: "PlayStation" }));
      if (v && v.join && !games.length) games.member = false;
      return games;
    });
  },
};
// Steam's public store service (IStoreBrowseService/GetItems, no key): names, type (0 = game), cover, and content
// descriptors (3 = adult only sexual content, 4 = frequent nudity or sexual content). Checked on a real PC, 22 Nov.
// Steam's tag names (IStoreService/GetTagList, no key), refreshed weekly.
async function steamTagNames() {
  const c = (await get("steamTags")) || {};
  if (c.map && now() - c.at < 7 * 864e5) return c.map;
  try { const d = await fetch("https://api.steampowered.com/IStoreService/GetTagList/v1/?language=english").then(r => r.json());
    const map = {}; for (const t of (d.response || {}).tags || []) map[t.tagid] = t.name;
    if (Object.keys(map).length) { await put("steamTags", { map, at: now() }); return map; } } catch (e) {}
  return c.map || {};
}
// Game facts used for filtering and picking: tags (genres), play modes, review score, release year. Steam category ids,
// checked on Portal 2 (23 Nov 2026): 2 single-player, 1 multi-player, 9/38/39 co-op, 49/36/37 PvP, 28 full controller support.
async function steamDetails(ids) {
  const info = (await get("steamInfo3")) || {}, todo = ids.filter(id => !info[id]), tagName = todo.length ? await steamTagNames() : {};
  for (let i = 0; i < todo.length; i += 100) {
    const part = todo.slice(i, i + 100);
    const input = { ids: part.map(a => ({ appid: Number(a) })), context: { language: "english", country_code: "US" }, data_request: { include_basic_info: true, include_assets: true, include_tag_count: 8, include_reviews: true, include_release: true } };
    try {
      const r = await fetch("https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=" + encodeURIComponent(JSON.stringify(input)));
      if (!r.ok) break;
      const items = (((await r.json()) || {}).response || {}).store_items || [];
      const got = {}; for (const it of items) if (it && it.appid) got[it.appid] = it;
      for (const id of part) {
        const it = got[id];
        if (!it || !it.name) { info[id] = { n: "", kind: "other" }; continue; }
        const a = it.assets || {}, file = a.header || a.main_capsule || "";
        const cat = it.categories || {}, pl = cat.supported_player_categoryids || [], rv = (it.reviews || {}).summary_filtered || {}, rel = (it.release || {}).steam_release_date;
        const modes = [pl.includes(2) && "Single-player", pl.some(x => x === 9 || x === 38 || x === 39) && "Co-op", pl.some(x => x === 1 || x === 49 || x === 36 || x === 37) && "Multiplayer"].filter(Boolean);
        info[id] = { n: strip(it.name), kind: it.type === 0 ? "game" : it.type === 4 ? "dlc" : "other", adult: (it.content_descriptorids || []).some(x => x === 3 || x === 4),
          tags: (it.tagids || []).map(t => tagName[t]).filter(Boolean).slice(0, 6), modes, ctrl: (cat.controller_categoryids || []).includes(28), score: rv.review_count >= 10 ? rv.percent_positive : 0, rc: rv.review_count || 0, year: rel ? new Date(rel * 1000).getUTCFullYear() : 0,
          img: file && a.asset_url_format ? "https://shared.akamai.steamstatic.com/store_item_assets/" + a.asset_url_format.replace("${FILENAME}", file) : "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/" + id + "/header.jpg" };
      }
    } catch (e) { break; }
    await new Promise(r => setTimeout(r, 400));
  }
  await put("steamInfo3", info); return info;
}
// Epic's public store catalogue (store.epicgames.com/graphql): picture, base game or add-on, tags. 25 offers per request.
const EPIC_NOISE = /^(windows|mac os|linux|recommend this game|amazing .*|diverse characters|extremely fun|challenging combat|easy combat|great boss battles|.* visuals|quickly understand the controls|great for beginners|cloud saves|achievements|cross platform|gift a game|.*community)$/i;
async function epicDetails(list) {
  const info = (await get("epicInfo3")) || {}, todo = list.filter(g => g.ns && g.oid && !info[g.ns + ":" + g.oid]);
  for (let i = 0; i < todo.length; i += 25) {
    const part = todo.slice(i, i + 25);
    const q = "query{Catalog{" + part.map((g, j) => `o${j}:catalogOffer(namespace:${JSON.stringify(g.ns)},id:${JSON.stringify(g.oid)}){offerType description keyImages{type url} tags{name}}`).join(" ") + "}}";
    try {
      const r = await fetch("https://store.epicgames.com/graphql", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ query: q }) });
      if (!r.ok) break;
      const cat = (((await r.json()) || {}).data || {}).Catalog || {};
      part.forEach((g, j) => { const o = cat["o" + j];
        if (!o) { info[g.ns + ":" + g.oid] = { kind: "other" }; return; }
        const pick = t => ((o.keyImages || []).find(k => k.type === t) || {}).url || "";
        const img = pick("OfferImageWide") || pick("DieselStoreFrontWide") || pick("Thumbnail") || pick("OfferImageTall");
        info[g.ns + ":" + g.oid] = { img: img ? img + (img.includes("?") ? "&" : "?") + "h=270&w=480&resize=1&quality=medium" : "", desc: strip(o.description || "").slice(0, 240), kind: /BASE_GAME|BUNDLE|EDITION/.test(o.offerType || "") ? "game" : /ADD_?ON|DLC/.test(o.offerType || "") ? "dlc" : "other", tags: (o.tags || []).map(t => t.name).filter(Boolean).sort((a, b) => (EPIC_NOISE.test(a) ? 1 : 0) - (EPIC_NOISE.test(b) ? 1 : 0)).slice(0, 14) };
      });
    } catch (e) { break; }
    await new Promise(r => setTimeout(r, 600));
  }
  await put("epicInfo3", info);
  for (const g of list) { const x = info[g.ns + ":" + g.oid]; if (x) { if (x.img) g.img = x.img; g.kind = x.kind; if (x.tags && x.tags.length) g.tags = x.tags; if (x.desc) g.desc = x.desc; } }
}
// (Older route, kept for stores whose ids Steam's service does not know.) Steam's owned list has ids only; names (and whether it is a game, not DLC or a soundtrack) come from Steam's public
// store data, a few at a time so Steam is not flooded. Kept for good, so this happens once per game.
async function steamNames(batch = 20) {
  const ids = (await get("steamOwned")) || [], names = (await get("steamNames")) || {};
  const todo = ids.filter(id => !names[id]).slice(0, batch);
  for (const id of todo) {
    try {
      const r = await fetch(`https://store.steampowered.com/api/appdetails?appids=${id}&filters=basic&l=english`);
      if (r.status === 429) break;
      const d = (await r.json())[id];
      names[id] = d && d.success ? { n: strip(d.data.name), g: d.data.type === "game" } : { n: "", g: false };
    } catch (e) { break; }
    await new Promise(r => setTimeout(r, 1500));
  }
  await put("steamNames", names);
  if (todo.length) { const lib = (await get("library")) || {}; if (lib.Steam) { lib.Steam.games = await READERS.Steam(); lib.Steam.named = ids.filter(id => names[id]).length; lib.Steam.total = ids.length; await put("library", lib); broadcastLib(lib); } }
  return ids.filter(id => !names[id]).length;
}
// Pictures for games whose store list has none (Epic, itch.io, IndieGala, Stove): find the same game in Steam's public
// store search and use its header picture. Only an exact title match counts. 10 a minute, kept for good.
const normT = t => String(t || "").toLowerCase().replace(/[®™©]/g, "").replace(/&/g, "and").replace(/[^a-z0-9]+/g, " ").trim();
// A looser match for the second try: "DeltaForce" is "Delta Force", and "X: Game of the Year Edition" is "X".
const squash = t => normT(t).replace(/ /g, "");
const EDITION = / (game of the year|goty|definitive|deluxe|complete|enhanced|ultimate|gold|premium|standard|digital deluxe|anniversary|directors cut|director s cut|remastered|special)( edition)?$| edition$/;
const baseT = t => { let k = normT(t), prev; do { prev = k; k = k.replace(EDITION, "").trim(); } while (k && k !== prev); return k; };
export function artPick(k, items) {
  const list = (items || []).filter(i => i && i.name);
  return list.find(i => normT(i.name) === k) || list.find(i => squash(i.name) === squash(k)) || (baseT(k) !== k || list.some(i => baseT(i.name) !== normT(i.name)) ? list.find(i => squash(baseT(i.name)) === squash(baseT(k))) : null) || null;
}
// A picture from GOG's public catalogue, for games Steam's search does not show.
async function gogArt(k) {
  try {
    const r = await fetch("https://catalog.gog.com/v1/catalog?limit=6&order=desc:score&productType=in:game,pack&query=like:" + encodeURIComponent(k), { credentials: "omit" });
    if (!r.ok) return "";
    const hit = artPick(k, (((await r.json()) || {}).products || []).map(p => ({ name: p.title, img: p.coverHorizontal })));
    return hit && /^https:\/\/images(-\d)?\.gog(-statics)?\.com\//.test(String(hit.img || "")) ? String(hit.img) : "";
  } catch (e) { return ""; }
}
// A picture from Microsoft's public catalogue (the Microsoft Store and Xbox): search by name, then the product's wide art.
async function msArt(k) {
  try {
    const s = await fetch("https://displaycatalog.mp.microsoft.com/v7.0/productFamilies/autosuggest?market=US&languages=en-us&productFamilyNames=Games&query=" + encodeURIComponent(k), { credentials: "omit" });
    if (!s.ok) return "";
    const hit = artPick(k, (((await s.json()) || {}).Results || []).flatMap(r => r.Products || []).map(p => ({ name: p.Title, id: p.ProductId })));
    if (!hit || !/^[A-Z0-9]{12}$/i.test(String(hit.id))) return "";
    const d = await fetch("https://displaycatalog.mp.microsoft.com/v7.0/products?bigIds=" + hit.id + "&market=US&languages=en-us", { credentials: "omit" }).then(r => r.json());
    const imgs = ((((d.Products || [])[0] || {}).LocalizedProperties || [])[0] || {}).Images || [];
    const wide = i => (i.Width || 0) >= (i.Height || 0) * 1.2;
    const pick = ["SuperHeroArt", "TitledHeroArt", "BrandedKeyArt", "Hero", "Screenshot"].map(want => imgs.filter(i => i.ImagePurpose === want && wide(i)).sort((a, b) => (b.Width || 0) - (a.Width || 0))[0]).find(Boolean) || imgs.filter(wide).sort((a, b) => (b.Width || 0) - (a.Width || 0))[0];
    const u = pick ? String(pick.Uri || "").replace(/^\/\//, "https://") : "";
    return /^https:\/\/store-images\.s-microsoft\.com\//.test(u) ? u : "";
  } catch (e) { return ""; }
}
// Last try: Apple's public App Store search, for games that are also on phones (The Division Resurgence, 27 Nov).
async function appleArt(k) {
  try {
    const r = await fetch("https://itunes.apple.com/search?entity=software&limit=6&country=us&term=" + encodeURIComponent(k), { credentials: "omit" });
    if (!r.ok) return "";
    const hit = artPick(k, (((await r.json()) || {}).results || []).filter(x => /games/i.test((x.genres || []).join(" ") + " " + (x.primaryGenreName || ""))).map(x => ({ name: x.trackName, img: (x.ipadScreenshotUrls || [])[0] || x.artworkUrl512 || "" })));
    return hit && /^https:\/\/is\d+-ssl\.mzstatic\.com\//.test(String(hit.img || "")) ? String(hit.img) : "";
  } catch (e) { return ""; }
}
export async function artLookup(batch = 30) {
  const lib = (await get("library")) || {}, art = (await get("art")) || {}, tried = (await get("artTried")) || {};
  if ((await get("artV")) !== 3) { for (const k of Object.keys(art)) if (!art[k]) delete art[k]; await put("artV", 3); }   // two more picture sources: look again for every game without one
  // A game with no picture found is tried again after a week: stores add pictures, and new sources are added here.
  for (const k of Object.keys(art)) if (!art[k] && now() - (tried[k] || 0) > 7 * 864e5) delete art[k];   // the matching got better: look again for the ones not found before
  const want = [];
  for (const st of Object.keys(lib)) if (st !== "Steam" && lib[st] && Array.isArray(lib[st].games)) for (const g of lib[st].games) { const k = normT(g.t); if (k && !g.img && (g.kind || "game") === "game" && !(k in art) && !want.includes(k)) want.push(k); }
  const spaced = {};   // "DeltaForce" (a PC folder name) is searched again as "delta force": Steam's search needs the space
  for (const t of (await get("artWant")) || []) { const k = normT(t); if (k && !(k in art) && !want.includes(k)) want.unshift(k); const sp = normT(String(t).replace(/([a-z])([A-Z])/g, "$1 $2")); if (k && sp !== k) spaced[k] = sp; }   // games SpotLootWin found installed on the PC come first
  let n = 0;
  for (const k of want.slice(0, batch)) {
    try {
      const r = await fetch("https://store.steampowered.com/api/storesearch/?l=english&cc=US&term=" + encodeURIComponent(k));
      if (r.status === 429) break;
      const items = ((await r.json()) || {}).items || [];
      let hit = artPick(k, items);
      if (!hit && spaced[k]) { const r3 = await fetch("https://store.steampowered.com/api/storesearch/?l=english&cc=US&term=" + encodeURIComponent(spaced[k])); if (r3.ok) hit = artPick(k, ((await r3.json()) || {}).items || []); }
      if (!hit && baseT(k) !== k) { const r2 = await fetch("https://store.steampowered.com/api/storesearch/?l=english&cc=US&term=" + encodeURIComponent(baseT(k))); if (r2.ok) hit = artPick(k, ((await r2.json()) || {}).items || []); }
      art[k] = hit ? String(hit.id) : (await gogArt(k)) || (await msArt(k)) || (await appleArt(k)) || 0; if (!art[k]) tried[k] = now(); n++;
    } catch (e) { break; }
    await new Promise(r => setTimeout(r, 1500));
  }
  if (n) { await put("art", art); await put("artTried", tried); const cur = (await get("library")) || lib;   // the store lists may have been re-read while the lookups ran: write onto the newest copy
    cur.art = art; cur.artLeft = Math.max(0, want.length - n); cur.facts = await matchedFacts(art); await put("library", cur); broadcastLib(cur); }
}
// Facts from Steam for games owned in other stores (how widely played, score, play modes, year), keyed by Steam id.
async function matchedFacts(art) {
  const ids = [...new Set(Object.values(art || {}).filter(v => v && /^\d+$/.test(String(v))).map(String))];
  if (!ids.length) return {};
  const info = await steamDetails(ids), out = {};
  for (const id of ids) { const x = info[id]; if (x && x.n) out[id] = { rc: x.rc || 0, score: x.score || 0, modes: x.modes || [], ctrl: !!x.ctrl, year: x.year || 0, tags: (x.tags || []).slice(0, 4), adult: !!x.adult }; }
  return out;
}
// Details for the hover preview, fetched when asked and kept: short description and trailer from Steam's public
// store page data (the same source the free-games feed uses). A game from another store is matched to Steam by exact title.
async function gameDetails(m) {
  const cache = (await get("details")) || {}; let sid = /^\d+$/.test(String(m.steam || "")) ? String(m.steam) : "";
  const k = normT(m.title);
  if (!sid && k) { const art = (await get("art")) || {};
    if (!(k in art)) { try { const items = ((await (await fetch("https://store.steampowered.com/api/storesearch/?l=english&cc=US&term=" + encodeURIComponent(k))).json()) || {}).items || []; const hit = items.find(i => normT(i.name) === k); art[k] = hit ? String(hit.id) : 0; await put("art", art); } catch (e) {} }
    sid = art[k] ? String(art[k]) : ""; }
  if (!sid) return { id: m.id, none: true };
  if (!cache[sid] || now() - cache[sid].at > 30 * 864e5) {
    try { const d = ((await (await fetch("https://store.steampowered.com/api/appdetails?appids=" + sid + "&l=english&cc=US")).json()) || {})[sid];
      if (d && d.success) { const mv = (d.data.movies || [])[0] || {};
        cache[sid] = { at: now(), desc: strip(d.data.short_description).slice(0, 320), vid: /^https:\/\//.test(mv.hls_h264 || "") ? mv.hls_h264 : "", dev: strip((d.data.developers || [])[0] || ""), shot: ((d.data.screenshots || [])[0] || {}).path_thumbnail || "" };
        const keys = Object.keys(cache); if (keys.length > 800) keys.sort((a, b) => cache[a].at - cache[b].at).slice(0, 200).forEach(x => delete cache[x]);
        await put("details", cache); }
    } catch (e) {}
  }
  const c = cache[sid]; return c ? { id: m.id, steam: sid, desc: c.desc, vid: c.vid, dev: c.dev } : { id: m.id, steam: sid, none: true };
}
export function readLibraries(keys, force) { return ownWork(() => readLibrariesNow(keys, force)); }
async function readLibrariesNow(keys, force) {
  let lib = (await get("library")) || {}; const status = (await get("status")) || {}, touched = [];
  for (const key of Object.keys(READERS)) {
    if (keys && !keys.includes(key)) continue;
    if (status[key] && status[key].state === "out") { lib[key] = { ...(lib[key] || {}), stale: true, note: "Not signed in; kept from the last read" }; continue; }
    if (!force && lib[key] && now() - lib[key].at < LIB_EVERY) continue;
    touched.push(key);
    try {
      const games = await READERS[key](lib[key]), had = lib[key] && Array.isArray(lib[key].games) ? lib[key].games.length : 0;
      // A store that had games and now shows none almost always means the read failed. Keep the last good list and try again on the next read.
      if (!games.length && had && games.member !== false) lib[key] = { ...lib[key], at: now() - LIB_EVERY + 10 * 60000, stale: true, note: "The store showed no games just now; kept from the last read" };
      else lib[key] = { at: now(), fullAt: games.fullAt || now(), games: [...games], stale: false, fails: 0, note: games.member === false ? "No PS Plus membership on this account" : "", ...(games.member === false ? { member: false } : {}) };
    }
    catch (e) { const fails = ((lib[key] || {}).fails || 0) + 1;   // after two failed reads in a row the likeliest cause is the store wanting the sign-in confirmed (Epic, 5 to 9 Dec)
      const wait = Math.min(2 ** (fails - 1), 24) * 3600e3;          // automatic reads back off: 1, 2, 4 ... up to 24 hours (Read again in the app still reads at once)
      lib[key] = { ...(lib[key] || { games: [] }), at: now() - LIB_EVERY + wait, stale: true, fails, note: (fails >= 2 ? "Could not read. " + key + " may want you to confirm your sign-in: press Sign in next to it, then Read again" : "Could not read just now") + "; kept from the last read" }; }   // never empties a library
  }
  { const cur = (await get("library")) || {};   // another job may have saved meanwhile: keep its stores, put ours on top, never drop one
    for (const k of Object.keys(lib)) if (touched.includes(k) || !(k in cur)) cur[k] = lib[k];
    lib = cur; }
  if (lib.Steam) { const ids = (await get("steamOwned")) || [], info = (await get("steamInfo3")) || {}; lib.Steam.total = ids.length; lib.Steam.named = ids.filter(id => info[id]).length; lib.Steam.ids = ids; }   // ids verify Steam offers before their names arrive
  lib.art = (await get("art")) || {}; lib.facts = await matchedFacts(lib.art).catch(() => ({}));
  await put("library", lib); broadcastLib(lib); return lib;
}
// Latest announcements and patch notes for a few games, from Steam's public news service (no key, no sign-in). Kept for six hours.
export async function steamNews(ids) {
  const cache = (await get("news")) || {}, out = {};
  for (const id of [...new Set((Array.isArray(ids) ? ids : []).map(String).filter(x => /^\d{1,10}$/.test(x)))].slice(0, 12)) {
    const c = cache[id];
    if (c && now() - c.at < 6 * 3600e3) { out[id] = c.items; continue; }
    try {
      const j = await (await fetch(`https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=${id}&count=3&maxlength=1&format=json`, { credentials: "omit" })).json();
      const items = ((j.appnews && j.appnews.newsitems) || []).filter(n => n && n.title && /^https:\/\//.test(n.url || "")).slice(0, 3)
        .map(n => ({ t: String(n.title).slice(0, 160), u: String(n.url).slice(0, 300), d: (+n.date || 0) * 1000, f: String(n.feedlabel || "").slice(0, 40) }));
      cache[id] = { at: now(), items }; out[id] = items;
    } catch (e) { if (c) out[id] = c.items; }
  }
  for (const k of Object.keys(cache)) if (now() - cache[k].at > 7 * 86400e3) delete cache[k];
  await put("news", cache); return { news: out };
}
async function broadcastLib(lib) {
  const tabs = await chrome.tabs.query({ url: ["http://localhost/*", "http://127.0.0.1/*"] }).catch(() => []);
  for (const t of tabs) chrome.tabs.sendMessage(t.id, { fgr: "library", library: lib }).catch(() => {});
}
ensureAlarm("steamNames", 5);
// The hourly library read covers only the stores the user said they use and is signed in to; a store they don't use never opens a window.
async function readMine() { const mine = await get("mine"), status = (await get("status")) || {};
  const keys = Object.keys(READERS).filter(k => (!mine || mine.includes(k)) && status[k] && status[k].state === "in"); if (keys.length) return readLibraries(keys); }
chrome.alarms.onAlarm.addListener(a => { if (a.name === "steamNames") artLookup(); if (a.name === "recheck") readMine(); });
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (m.fgr === "details") { gameDetails(m).then(reply, () => reply({ id: m.id, none: true })); return true; }
  if (m.fgr === "news") { steamNews(m.ids).then(reply, () => reply({ news: {} })); return true; }
  if (m.fgr === "art") { (async () => { const t = (Array.isArray(m.titles) ? m.titles : []).filter(x => typeof x === "string" && x.trim()).map(x => x.slice(0, 120)).slice(0, 80); await put("artWant", t); reply({}); artLookup(12); })(); return true; }
  if (m.fgr === "run") { (async () => { await noteApp(sender); await put("run", { at: now(), items: cleanItems(m.items) }); reply({}); })(); return true; }
  if (m.fgr === "popup") { (async () => { const r = await runList(); reply({ run: r, app: await appUrl(), alerts: (await get("alertsOff")) !== true }); pollFeed(); })(); return true; }
  if (m.fgr === "openapp") { openApp(m.hash === "#run" ? "#run" : "").then(reply, () => reply({ ok: false })); return true; }
  if (m.fgr === "openrun") { openRun(Array.isArray(m.ids) ? m.ids.map(String) : null).then(reply, () => reply({ n: 0 })); return true; }
  if (m.fgr === "alerts") { put("alertsOff", m.on === false).then(() => reply({})); return true; }
  if (m.fgr !== "library") return;
  (async () => { await noteApp(sender); const lib = (await get("library")) || {}; reply({ library: lib }); readLibraries(m.keys, !!m.force); })();
  return true;
});
// New free games: look at the feed every half hour and tell the user once about each new one.
ensureAlarm("feed", 30);
// When the PC helper has fetched a newer Connector into the SpotLootWin folder, reload from that folder (no need to press
// reload in chrome://extensions). Only a higher version number triggers it, read from the folder the helper serves.
export const newer = (a, b) => { const x = String(a).split(".").map(Number), y = String(b).split(".").map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
export async function selfUpdate() {
  try {
    // The folder Chrome loaded the Connector from is updated in place by the app: its own manifest on disk shows a newer
    // version before Chrome runs it. Otherwise ask the app page's copy.
    const disk = await fetch(chrome.runtime.getURL("manifest.json"), { cache: "no-store" }).then(r => r.ok ? r.json() : null).catch(() => null);
    const m = disk && newer(disk.version, chrome.runtime.getManifest().version) ? disk : await fetch((await appUrl()) + "extension/manifest.json", { cache: "no-store" }).then(r => r.ok ? r.json() : null);
    // Reload once per version: if the folder Chrome loaded from is not the one the helper serves, reloading cannot bring the new version, and would loop
    if (m && /^\d+\.\d+\.\d+$/.test(String(m.version)) && newer(m.version, chrome.runtime.getManifest().version) && (await get("reloadedFor")) !== m.version) { await put("reloadedFor", m.version); chrome.runtime.reload(); return true; }
  } catch (e) {}
  return false;
}
chrome.alarms.onAlarm.addListener(a => { if (a.name === "feed") { pollFeed(); selfUpdate(); } });
chrome.runtime.onStartup.addListener(() => { pollFeed(); selfUpdate(); });
chrome.runtime.onInstalled.addListener(() => pollFeed());
chrome.notifications.onClicked.addListener(id => onNotificationClick(id));
