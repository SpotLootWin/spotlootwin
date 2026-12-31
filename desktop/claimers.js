// Autopilot's store steps: how SpotLootWin claims one free game on a store, in the app's own signed-in browser
// (the "persist:stores" session from store-host.js). Only stores whose claim is a short, known path are here.
// Stores where a free game is one button on its page (Steam, IndieGala, Stove, Meta, Xbox) are in claim-button.js.
// Steam was left out until 31 Dec 2026. Like the others it is off until switched on, and it has the strictest rule.
//
// Each step answers with one result:
//   pressed     the store accepted the claim; the library read that follows confirms it ("looted")
//   already     the store says it is already yours
//   needs-you   something only a person should do (a captcha, an age check, a page we do not recognise);
//               the game stays in the one-tap queue
//   signed-out  the store is not signed in inside SpotLootWin
//   ended       the store says the offer is over
//   failed      the store answered with an error
// "stuck: true" beside it means the page was not one the step knows: the user's own AI, if connected, may try (ai-help.js).
// Nothing here types a password, a card or a PIN. A step that meets anything it does not know stops and hands
// the game to the user.
"use strict";
const { createButtonStep, BUTTON_STORES } = require("./claim-button.js");

const wait = ms => new Promise(r => setTimeout(r, ms));

/* GOG: its giveaway has one claim address. Visiting it while signed in adds the current giveaway to your library and
   answers in JSON: {} when claimed, {"message":"Already claimed"}, {"message":"Unauthorized"}, {"message":"Giveaway has ended"}.
   It claims whatever GOG's giveaway is right now, so the library read afterwards decides which game it was. */
const GOG_CLAIM = "https://www.gog.com/giveaway/claim";
function gogResult(status, body) {
  let msg = "";
  const text = String(body || "").trim();
  if (status === 401 || status === 403) return { r: "signed-out" };
  try { const j = JSON.parse(text || "null"); if (j && typeof j === "object") { if (!Object.keys(j).length) return { r: "pressed" }; msg = String(j.message || j.error || ""); } } catch (e) { msg = ""; }
  if (/already/i.test(msg)) return { r: "already" };
  if (/unauthori[sz]ed|log ?in|sign ?in/i.test(msg)) return { r: "signed-out" };
  if (/ended|no (active )?giveaway|not found/i.test(msg) || status === 404) return { r: "ended", note: "GOG has no giveaway running for this game. Open it to check the store page" };
  if (status >= 200 && status < 300 && !msg) return { r: "needs-you", note: "GOG answered in a way SpotLootWin does not know" };
  return { r: "failed", note: msg ? "GOG said: " + msg.slice(0, 120) : "GOG answered " + status };
}
async function gog({ fetch }) {
  let res;
  try { res = await fetch(GOG_CLAIM, { credentials: "include", cache: "no-store", headers: { Accept: "application/json" } }); }
  catch (e) { return { r: "failed", note: "No connection to GOG" }; }
  let body = ""; try { body = await res.text(); } catch (e) {}
  return gogResult(res.status, body);
}

/* Epic: the game's store page has one purchase button ("Get" for a free game, "In Library" when owned). Pressing it opens
   Epic's checkout in a frame, where "Place Order" completes a 0.00 order. Some accounts are asked once for the
   licence agreement ("I Accept"); Epic sometimes shows a captcha, which only a person can answer. */
/* The game page's purchase button. Epic dropped its data-testid in December 2026 (the button now only has generated
   class names such as _sidebarBuyButton_…), so it is also found by what it says, preferring a button in the side
   panel or one whose class names say "buy". The one found is marked, so the click presses the same button. */
const EPIC_CTA = `
  const ctaRe = /^(get|free|get it free|claim|in library|owned|play|installed|buy now|add to cart|pre-purchase|coming soon|unavailable)$/i;
  const findCta = () => {
    const marked = document.querySelector("[data-slw-cta]"); if (marked && marked.isConnected) return marked;
    let b = document.querySelector('button[data-testid="purchase-cta-button"]');
    if (!b) {
      const all = [...document.querySelectorAll("aside button, button")].filter(x => ctaRe.test(text(x.innerText)) && x.offsetParent !== null);
      b = all.find(x => /buy|purchase|cta/i.test(String(x.className || ""))) || all.find(x => x.closest("aside")) || all[0] || null;
    }
    if (b) b.setAttribute("data-slw-cta", "1");
    return b;
  };`;
/* A captcha that is really asking something. Epic's pages also load hCaptcha's frames unseen, long before (or without) a
   challenge (31 Dec 2026: such frames on a game page with no answer to Get); those are no reason to stop. One that shows
   always is: only a person answers it. */
const EPIC_CAPTCHA = `
  const showing = f => {
    const r = f.getBoundingClientRect();
    if (r.width < 100 || r.height < 50 || r.bottom <= 0 || r.right <= 0) return false;
    for (let e = f; e && e.nodeType === 1; e = e.parentElement) { const c = getComputedStyle(e); if (c.display === "none" || c.visibility === "hidden" || Number(c.opacity) < 0.05) return false; }
    return true;
  };
  const captchaShown = () => [...document.querySelectorAll('#h_captcha_challenge_checkout_free_prod iframe, iframe[src*="hcaptcha.com"], iframe[src*="talon"], [class*="captcha" i] iframe')].some(showing);`;
const EPIC_PAGE = `(() => {
  const nav = document.querySelector("egs-navigation");
  const text = s => String(s || "").replace(/\\s+/g, " ").trim();${EPIC_CTA}${EPIC_CAPTCHA}
  const btn = findCta();
  const buttons = [...document.querySelectorAll("button")];
  const byText = re => buttons.find(b => re.test(text(b.innerText)) && !b.disabled);
  return {
    logged: nav ? String(nav.getAttribute("isloggedin")) : "",
    login: location.hostname === "www.epicgames.com" && /\\/id\\//.test(location.pathname),
    btn: btn ? text(btn.innerText).toLowerCase() : null,
    busy: !!btn && (btn.disabled || btn.getAttribute("aria-disabled") === "true"),
    age: !!document.querySelector('[data-testid="AgeSelect"]'),
    cont: !!byText(/^continue$/i),
    yes: !!byText(/^yes, buy now$/i),
    eula: !!document.querySelector("input#agree"),
    thanks: /thanks for your order|order (is )?confirmed/i.test(text(document.body && document.body.innerText).slice(0, 20000)),
    region: /unavailable in your (country|region)/i.test(text(document.body && document.body.innerText).slice(0, 20000)),
    purchase: /^\\/(store\\/)?purchase/.test(location.pathname),
    captcha: captchaShown(),
    at: location.pathname.slice(0, 80),
    asks: text((document.querySelector('[role="dialog"], [aria-modal="true"]') || {}).innerText).slice(0, 160),
  };
})()`;
const EPIC_CLICK = what => `(() => {
  const text = s => String(s || "").replace(/\\s+/g, " ").trim();${EPIC_CTA}
  const pick = ${JSON.stringify(what)};
  let el = null;
  if (pick === "get") el = findCta();
  else if (pick === "eula") { const box = document.querySelector("input#agree"); if (box && !box.checked) box.click(); el = [...document.querySelectorAll("button")].find(b => /^accept$/i.test(text(b.innerText))); }
  else { const re = pick === "yes" ? /^yes, buy now$/i : /^continue$/i; el = [...document.querySelectorAll("button")].find(b => re.test(text(b.innerText))); }
  if (!el || el.disabled) return false;
  el.click(); return true;
})()`;
/* The amounts on a page (body: its text), and the ones beside "Total". Also used by ai-help.js. */
const MONEY = `const plain = body.replace(/\\([^)]*\\)/g, " ");
  const amounts = s => s.match(/(?:\\p{Sc}|\\b[A-Z]{3})\\s?\\d[\\d.,]*|\\d[\\d.,]*\\s?(?:\\p{Sc}|zł|Kč|kr|USD|EUR|GBP|ILS|TL)|\\d+[.,]\\d{2}(?!\\d)/gu) || [];
  const some = a => /[1-9]/.test(a);
  const totals = [...plain.matchAll(/(^|[^a-z-])total(?! (?:discount|sav))(?![a-z])/gi)].filter(m => !/sub[ -]?$/i.test(plain.slice(0, m.index + m[1].length)))
    .map(m => amounts(plain.slice(m.index + m[0].length, m.index + m[0].length + 60))[0]).filter(Boolean);
  const all = amounts(plain);`;
/* Money safety: an order is placed only when the checkout's total reads 0. "paid" is a total above 0 (or prices with no
   zero among them): nothing is pressed. A total that cannot be read is not pressed either in a checkout for several
   games (strict); for one game, whose own page has just said "Get" or "Free", it is pressed after a few more looks. */
const epicCheckout = strict => `(() => {
  const text = s => String(s || "").replace(/\\s+/g, " ").trim();
  const body = text(document.body && document.body.innerText).slice(0, 20000);${EPIC_CAPTCHA}
  const captcha = captchaShown();
  const order = [...document.querySelectorAll("button")].find(b => /place order/i.test(text(b.innerText)));
  const accept = [...document.querySelectorAll("button")].find(b => /^i (accept|agree)$/i.test(text(b.innerText)));
  ${MONEY}
  const paid = !window.__slwOrdered && !!order && (totals.length ? some(totals[totals.length - 1]) : all.length > 0 && all.every(some));
  const free = !paid && totals.length > 0;
  if (order) window.__slwLooks = (window.__slwLooks || 0) + 1;
  const safe = !paid && (free || !!window.__slwOrdered || (!${!!strict} && window.__slwLooks > 6));
  const loading = !!(order && (order.disabled || order.querySelector(".payment-loading--loading")));
  const pin = !!document.querySelector(".payment-pin-code, input.payment-pin-code__input");
  let clicked = "";
  if (safe && !captcha && !pin && accept && !accept.disabled) { accept.click(); clicked = "accept"; }
  else if (safe && !captcha && !pin && order && !loading && !window.__slwOrdered) { window.__slwOrdered = true; order.click(); clicked = "order"; }
  return { captcha, pin, clicked, paid, order: !!order, login: /\\/id\\/login|\\/login(\\?|$)/i.test(location.href), thanks: /thanks for your order|order (is )?confirmed/i.test(body),
    region: /unavailable in your (country|region)/i.test(body), error: /failed to challenge captcha|something went wrong|try again later/i.test(body) };
})()`;
const EPIC_CHECKOUT = epicCheckout(false), EPIC_CHECKOUT_ALL = epicCheckout(true);
/* Epic's store page says "signed out" for a moment while it loads, and keeps saying it when only its own short sign-in has
   run out while the account's is still good (30 Dec 2026: The Survivalists, "signed out" while the account page opened
   fine). So one look is not believed. When it stays signed out, Epic's own sign-in address is opened once: with a good
   account sign-in it comes straight back to the game, signed in; otherwise it stays on the sign-in form. */
const OUT_LOOKS = 8, LOGIN_LOOKS = 40;                // 30 seconds: a PC that has just woken up is slow
const EPIC_RENEW = url => `(() => { location.href = ${JSON.stringify("https://www.epicgames.com/id/login?lang=en-US&noHostRedirect=true&redirectUrl=" + encodeURIComponent(url))}; return true; })()`;
const PRESS_AGAIN = 14;    // looks (about 10 seconds): a button pressed before the page was ready does nothing
const PAID_LOOKS = 4;      // a checkout can show the full price for a moment before the 100% discount is taken off

/**
 * @param {object} o
 * @param {(url: string) => Promise<{main: (js: string) => Promise<any>, frames: () => {url: string, run: (js: string) => Promise<any>}[], close: () => void}>} o.open
 * @param {string} o.url  the game's Epic store page
 * @param {number} [o.limit]  ms before the step gives up and hands the game to the user
 * @param {number} [o.tick]
 */
async function epic({ open, url, limit = 60000, tick = 750 }) {
  if (!/^https:\/\/store\.epicgames\.com\//i.test(String(url || ""))) return { r: "needs-you", note: "Not an Epic store page" };
  let page;
  try { page = await open(url); } catch (e) { return { r: "failed", note: "The Epic page did not open" }; }
  const end = Date.now() + limit;
  let pressed = false, ordered = false, seenCheckout = false, paid = 0, out = 0, renewed = false, since = 0, presses = 0, last = {}, cont = 0;
  try {
    while (Date.now() < end) {
      await wait(tick);
      let s = null;
      try { s = await page.main(EPIC_PAGE); } catch (e) { s = null; }
      if (!s) continue;
      last = s;
      if (!pressed && (s.login || s.logged === "false")) {
        if (++out < (renewed ? LOGIN_LOOKS : OUT_LOOKS)) continue;
        if (renewed) return { r: "signed-out" };
        renewed = true; out = 0;
        try { await within(page.main(EPIC_RENEW(url)), 5000); } catch (e) {}
        continue;
      }
      if (s.thanks && (ordered || pressed)) return { r: "pressed" };
      if (s.region) return { r: "ended", note: "Epic says it is not available in your region" };
      if (s.age) return { r: "needs-you", note: "Epic asks for your date of birth" };
      if (!pressed) {
        if (s.cont) { await page.main(EPIC_CLICK("continue")); continue; }            // "mature content" notice, shown before the page
        if (s.btn && /in library|owned|^play\b|installed/.test(s.btn)) return { r: "already" };   // a disabled "In Library" is owned, not loading
        if (s.btn == null || s.btn === "" || s.busy) continue;                        // still loading
        if (!/^get$|^free$|^get it free$|^claim/.test(s.btn)) return { r: "needs-you", soon: true, ...(/^(buy now|add to cart|pre-purchase|coming soon|unavailable)$/.test(s.btn) ? {} : { stuck: true }), note: "Epic's button says “" + s.btn.slice(0, 40) + "”" };
        if (await page.main(EPIC_CLICK("get"))) { pressed = true; presses = 1; }
        continue;
      }
      if (s.captcha) return { r: "needs-you", note: "Epic shows a captcha" };
      if (s.yes) { await page.main(EPIC_CLICK("yes")); continue; }                    // "contains something you already have"
      if (s.eula) { await page.main(EPIC_CLICK("eula")); continue; }                  // the licence agreement, once per account
      if (s.cont && cont < 2) { cont++; await page.main(EPIC_CLICK("continue")); continue; }   // a notice shown after Get ("device not supported")
      const frames = page.frames().filter(f => /epicgames\.com\/(store\/)?purchase|\/purchase\?/i.test(f.url));
      if (s.purchase) frames.push({ run: js => page.main(js) });                      // the checkout took over the whole page
      if (!frames.length && !seenCheckout && ++since >= PRESS_AGAIN && presses < 2 && /^get$|^free$|^get it free$|^claim/.test(s.btn || "") && !s.busy) { presses++; await page.main(EPIC_CLICK("get")); continue; }
      for (const f of frames) {
        let c = null;
        try { c = await f.run(EPIC_CHECKOUT); } catch (e) { c = null; }
        if (!c) continue;
        seenCheckout = true;
        if (c.captcha) return { r: "needs-you", note: "Epic shows a captcha" };
        if (c.pin) return { r: "needs-you", note: "Epic asks for your parental PIN" };
        if (c.region) return { r: "ended", note: "Epic says it is not available in your region" };
        if (c.thanks) return { r: "pressed" };
        if (c.paid && !ordered) { if (++paid >= PAID_LOOKS) return { r: "ended", soon: true, note: "Epic asks a price for it now, so nothing was ordered" }; }
        if (c.clicked === "order") ordered = true;
        if (c.error && ordered) return { r: "needs-you", note: "Epic's checkout showed an error" };
      }
    }
    // What was on the page, for finding out why (kept in autopilot.json on this PC): addresses go in without their queries.
    let saw = null;
    if (!seenCheckout) try { saw = { btn: last.btn, at: last.at, asks: last.asks, presses, frames: page.frames().map(f => { try { const u = new URL(f.url); return u.hostname + u.pathname.slice(0, 40); } catch (e) { return ""; } }).filter(Boolean).slice(0, 8) }; } catch (e) {}
    return { r: "needs-you", ...(ordered ? {} : { soon: true, stuck: true }), ...(pressed && !seenCheckout ? { unopened: true } : {}), ...(saw ? { saw } : {}), note: seenCheckout ? "Epic's checkout did not finish" : pressed ? "Epic's checkout did not open" : "The Epic page did not finish loading" };
  } finally { try { page.close(); } catch (e) {} }
}

/* Epic, several games at once: Epic's checkout takes a list of offers (namespace and offer id, both in the free-games
   list), the same address its cart uses. One Place Order claims them all. */
function epicCheckoutUrl(items) {
  const offers = (Array.isArray(items) ? items : []).filter(x => x && x.epic && /^[0-9a-f]{32}$/i.test(x.epic.ns) && /^[0-9a-f]{32}$/i.test(x.epic.id)).slice(0, 10);
  if (!offers.length) return "";
  return "https://store.epicgames.com/purchase?" + offers.map(x => "offers=1-" + x.epic.ns + "-" + x.epic.id).join("&") + "&showNavigation=true";
}
/* The hand-off: the pages to open for the games autopilot could not finish (a captcha, an age check, a checkout that did
   not complete), so the person lands where only they can act. Every Epic game with offer ids shares one checkout, which
   shows Epic's captcha once and one Place Order. The other games open on their own store page. A store that needs a
   sign-in is not here: the sign-in comes first. */
const HAND_OFF = ["needs-you", "failed", "pressed"];
function handOffUrls(items) {
  const left = (Array.isArray(items) ? items : []).filter(x => x && HAND_OFF.includes(x.r));
  const epic = left.filter(x => x.s === "Epic Games" && x.epic), checkout = epicCheckoutUrl(epic), inCheckout = new Set(checkout ? epic.slice(0, 10) : []);
  const urls = checkout ? [checkout] : [];
  for (const x of left) if (!inCheckout.has(x) && typeof x.u === "string" && /^https:\/\//.test(x.u) && !urls.includes(x.u)) urls.push(x.u);
  return urls;
}
async function epicBatch({ open, items, limit = 60000, tick = 750 }) {
  const url = epicCheckoutUrl(items);
  if (!url) return { r: "needs-you", note: "No Epic offer ids" };
  let page;
  try { page = await open(url); } catch (e) { return { r: "failed", note: "Epic's checkout did not open" }; }
  const end = Date.now() + limit;
  let ordered = false, seen = false, paid = 0, out = 0;
  try {
    while (Date.now() < end) {
      await wait(tick);
      const views = [{ run: js => page.main(js) }, ...page.frames().filter(f => /epicgames\.com/i.test(f.url))];
      for (const v of views) {
        let c = null;
        try { c = await v.run(EPIC_CHECKOUT_ALL); } catch (e) { c = null; }
        if (!c) continue;
        if (c.login) { if (++out >= LOGIN_LOOKS) return { r: "signed-out", ordered }; continue; }   // the sign-in address passes a good sign-in straight on
        if (c.captcha) return { r: "needs-you", note: "Epic shows a captcha", ordered };
        if (c.pin) return { r: "needs-you", note: "Epic asks for your parental PIN", ordered };
        if (c.thanks) return { r: "pressed", ordered: true };
        if (c.region && !ordered) return { r: "needs-you", note: "Epic says one of them is not available in your region", ordered };
        if (c.paid && !ordered && ++paid >= PAID_LOOKS) return { r: "needs-you", note: "Epic asks a price for one of them", ordered };
        if (c.order) seen = true;
        if (c.clicked === "order") ordered = true;
        if (c.error && ordered) return { r: "needs-you", note: "Epic's checkout showed an error", ordered };
      }
    }
    return { r: "needs-you", note: seen ? "Epic's checkout did not finish" : "Epic's checkout did not open", ordered };
  } finally { try { page.close(); } catch (e) {} }
}

/* itch.io: a game on a 100% off sale is yours after three pages, each with one button: the game page ("Download or claim"),
   its purchase box ("No thanks, just take me to the downloads") and the download page ("Claim"). A game that is always
   free has no Claim button: it cannot be added to an itch.io library, only downloaded. The price fields and the payment
   buttons in the purchase box are never touched, and a game whose price is not 0 is left alone.
   Pages read on 29 Dec 2026, signed out. After "Claim" the page says "You claimed this game" (seen signed in);
   the library read has the last word. */
const ITCH_URL = /^https:\/\/[a-z0-9-]+\.itch\.io\/[a-z0-9_-]+\/?(?:[?#].*)?$/i;
const ITCH_PAGE = `(() => {
  const text = s => String(s || "").replace(/\\s+/g, " ").trim();
  const body = text(document.body && document.body.innerText).slice(0, 20000);
  const price = /"actual_price":\\s*(\\d+)/.exec([...document.scripts].map(s => s.textContent).join("\\n"));
  const box = document.querySelector(".claim_to_download_box"), form = box && box.querySelector('form[action*="/claim-key"]');
  const btn = form && form.querySelector("button, input[type=submit]");
  const path = location.pathname.replace(/\\/+$/, "");
  return {
    ready: document.readyState !== "loading" && !!document.body,
    host: location.hostname,
    at: /\\/login$|\\/register$/.test(path) ? "login" : /\\/purchase$/.test(path) ? "purchase" : /\\/download(\\/|$)/.test(path) ? "download" : location.hostname === "itch.io" ? "site" : "game",
    price: price ? Number(price[1]) : null,
    buy: !!document.querySelector("a.buy_btn"),
    skip: !!document.querySelector("a.direct_download_btn"),
    claim: !!btn,
    account: !!box && /log in or create|create (an )?account to claim/i.test(text(box.innerText)),
    owned: /you (already )?own this/i.test(body),
    claimed: /you claimed this game|game is now linked to your account/i.test(body),
    files: !!document.querySelector(".upload_list_widget, a.download_btn"),
    captcha: !!document.querySelector('iframe[src*="captcha"], iframe[src*="challenges.cloudflare.com"], .g-recaptcha, .h-captcha, .cf-turnstile') || /^just a moment/i.test(document.title),
    missing: /^(404|not found)|page not found|couldn't find your page/i.test(text(document.title) + " " + body.slice(0, 300)),
  };
})()`;
const ITCH_CLICK = what => `(() => {
  const el = document.querySelector(${JSON.stringify({ buy: "a.buy_btn", skip: "a.direct_download_btn", claim: '.claim_to_download_box form[action*="/claim-key"] button, .claim_to_download_box form[action*="/claim-key"] input[type=submit]' }[what])});
  if (!el || el.disabled) return false;
  el.click(); return true;
})()`;
/* A click that opens the next page can leave its answer unsent: do not wait for it longer than this. */
const within = (p, ms) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error("no answer")), ms); })]).finally(() => clearTimeout(t)); };

/** The same contract as epic(). */
async function itch({ open, url, limit = 60000, tick = 1000 }) {
  if (!ITCH_URL.test(String(url || ""))) return { r: "needs-you", note: "Not an itch.io game page" };
  const home = new URL(url).hostname.toLowerCase();
  let page;
  try { page = await open(url); } catch (e) { return { r: "failed", note: "The itch.io page did not open" }; }
  const end = Date.now() + limit, did = {};
  const press = async what => { did[what] = true; try { return await within(page.main(ITCH_CLICK(what)), 5000); } catch (e) { return null; } };
  let empty = 0, owns = false;
  try {
    while (Date.now() < end) {
      await wait(tick);
      let s = null;
      try { s = await within(page.main(ITCH_PAGE), 5000); } catch (e) { s = null; }
      if (!s || !s.ready) continue;
      if (s.captcha) return { r: "needs-you", note: "itch.io shows a captcha" };
      if (s.at === "login") return { r: "signed-out" };
      // After Claim, itch.io shows the download page without the claim box, or its own front page. The library decides.
      if (did.claim) { if (s.claimed || s.at === "site" || (s.at === "download" && !s.claim)) return { r: "pressed" }; continue; }
      if (s.at === "site" || String(s.host).toLowerCase() !== home) return { r: "needs-you", note: "itch.io opened a different page" };
      if (s.missing) return { r: "ended", note: "itch.io no longer has this page" };
      if (s.at === "download") {
        if (s.account) return { r: "signed-out" };
        if (s.claim) { if (await press("claim") === false) did.claim = false; continue; }
        if (s.owned || s.claimed || owns) return { r: "already" };                      // "You own this" on the game page, and nothing left to claim here
        if (s.files && ++empty >= 3) return { r: "needs-you", note: "itch.io gives this one as a plain download, with nothing to claim" };
        continue;
      }
      if (s.owned) owns = true;
      if (s.owned && !s.buy && !s.skip) return { r: "already" };                        // words like these in a description do not count while a button is there
      if (s.price > 0) return { r: "ended", note: "itch.io asks a price for it now" };
      if (s.price !== 0) continue;                                                      // still loading, or a page we do not know
      const next = s.skip || s.at === "purchase" ? "skip" : "buy";                      // the purchase box opens on top of the game page, or as a page of its own
      if (s[next] && !did[next]) { if (await press(next) === false) did[next] = false; }
    }
    return { r: "needs-you", ...(did.claim ? {} : { stuck: true }), note: did.claim ? "itch.io did not answer the claim" : "The itch.io page was not the one SpotLootWin knows" };
  } finally { try { page.close(); } catch (e) {} }
}

/* PlayStation: a free game is yours after one press on its store page, "Add to Library". That is the only button this step
   ever presses in the buy box: "Add to Cart", "Buy Now", "Pre-Order" and "Subscribe" are never pressed. A PS Plus game can
   have two offers in the box (with the membership, or at its price): the free one is picked first. The list of PS Plus
   games has no page addresses, so the store's own search is opened and only a result with exactly the game's name is followed.
   Pages read signed out on 31 Dec 2026; NOT yet seen working on a real account: a page that reads differently ends as "needs you". */
const PS_URL = /^https:\/\/store\.playstation\.com\/[a-z-]+\/(search|product|concept)\//i;
const PS_DOM = `
  const text = s => String(s || "").replace(/\\s+/g, " ").trim();
  const seen = e => !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden";
  const free = s => /\\b(included|free)\\b/i.test(s) && !/trial|subscribe/i.test(s);
  const known = /^(add to library|in library|purchased|owned|download|download to .*|play|add to cart|in cart|view cart|buy now|buy|pre-?order|subscribe.*|join .*|upgrade.*|unavailable|not available.*|announced)$/i;
  const main = [...document.querySelectorAll('[data-qa^="mfeCtaMain"]')];
  const inMain = sel => [...new Set(main.flatMap(m => [...(m.matches(sel) ? [m] : []), ...m.querySelectorAll(sel)]))].filter(seen);
  const cta = () => (main.length ? inMain("button, a[role=button]") : [...document.querySelectorAll("main button, button")].filter(seen)).find(b => known.test(text(b.innerText)));
  const signIn = () => [...document.querySelectorAll("header button, header a, button, a")].filter(seen).find(b => /^sign in$/i.test(text(b.innerText)));
  const offerOf = i => { const o = i.closest('[data-qa*="#offer"]'); let e = o; while (e && !/#offer\\d+$/.test(e.getAttribute("data-qa") || "")) e = e.parentElement; return e || i.closest("label") || i.parentElement || i; };
  const freeOffer = () => inMain("input[type=radio]").find(i => !i.checked && free(text(offerOf(i).innerText)));`;
const PS_PAGE = `(() => {${PS_DOM}
  const b = cta(), path = location.pathname, body = text(document.body && document.body.innerText).slice(0, 5000);
  return {
    ready: document.readyState !== "loading" && !!document.body,
    store: location.hostname === "store.playstation.com",
    form: /(^|\\.)sony\\.com$/i.test(location.hostname),
    at: /\\/search\\//.test(path) ? "search" : /\\/(product|concept)\\//.test(path) ? "game" : path.slice(0, 80),
    out: !!signIn(),
    btn: b ? text(b.innerText).toLowerCase() : null,
    busy: !!b && (b.disabled || b.getAttribute("aria-disabled") === "true"),
    pick: !!freeOffer(),
    denied: /^access denied/i.test(text(document.title)) || /^access denied/i.test(body),
    missing: /page not found|can.t find (the|that) page/i.test(body),
    asks: text((document.querySelector('[role="dialog"], [aria-modal="true"]') || {}).innerText).slice(0, 160),
    links: /\\/search\\//.test(path) ? [...document.querySelectorAll('a[href*="/concept/"], a[href*="/product/"]')].slice(0, 60).map(a => ({ u: a.href, lines: String(a.innerText || "").split("\\n").map(text).filter(Boolean).slice(0, 8) })) : [],
  };
})()`;
const PS_CLICK = what => `(() => {${PS_DOM}
  const what = ${JSON.stringify(what)}, b = what === "add" ? cta() : what === "pick" ? freeOffer() : signIn();
  if (!b || b.disabled || (what === "add" && !/^add to library$/i.test(text(b.innerText)))) return false;
  b.click(); return true;
})()`;
const PS_OPEN = url => `(() => { location.href = ${JSON.stringify(url)}; return true; })()`;

/** The same contract as epic(), and: title, the game's name; same(a, b), whether two names are one game (claims.js). */
async function playstation({ open, url, title = "", same = (a, b) => a === b, limit = 90000, tick = 1000 }) {
  if (!PS_URL.test(String(url || ""))) return { r: "needs-you", note: "Not a PlayStation Store page" };
  let page;
  try { page = await open(url); } catch (e) { return { r: "failed", note: "The PlayStation Store did not open" }; }
  const end = Date.now() + limit, act = async js => { try { return await within(page.main(js), 5000); } catch (e) { return null; } };
  let pressed = false, picked = false, renewed = false, went = false, out = 0, paid = 0, none = 0, last = {};
  try {
    while (Date.now() < end) {
      await wait(tick);
      const s = await act(PS_PAGE);
      if (!s || !s.ready) continue;
      last = s;
      if (s.denied) return { r: "needs-you", note: "PlayStation did not let SpotLootWin open this page" };
      // Signed out: the page's own Sign In is pressed once. A good account sign-in comes straight back; otherwise Sony's form stays.
      if (s.form || s.out) {
        if (++out < (renewed || s.form ? LOGIN_LOOKS : OUT_LOOKS)) continue;
        if (renewed || s.form) return { r: "signed-out" };
        renewed = true; out = 0; await act(PS_CLICK("signin")); continue;
      }
      if (!s.store) continue;
      if (s.missing) return { r: "needs-you", note: "PlayStation has no page for this game in your country's store" };
      if (s.at === "search") {
        if (went) continue;
        const hits = s.links.filter(l => PS_URL.test(l.u) && !/\/search\//.test(l.u) && l.lines.some(x => same(x, title)));
        const hit = hits.find(l => l.lines.some(x => /\b(included|free)\b/i.test(x))) || hits[0];
        if (hit) { went = true; await act(PS_OPEN(hit.u)); }
        else if (s.links.length && ++none >= 5) return { r: "needs-you", note: "PlayStation's search did not show this game" };
        continue;
      }
      if (s.at !== "game" || s.btn == null) continue;
      if (/^(in library|purchased|owned|download|download to .*|play)$/.test(s.btn)) return { r: pressed ? "pressed" : "already" };
      if (pressed || s.busy) continue;                                                  // waiting for the button to change
      if (s.btn === "add to library") { if (await act(PS_CLICK("add")) !== false) pressed = true; continue; }
      if (s.pick && !picked) { picked = true; await act(PS_CLICK("pick")); continue; }   // the free offer, beside the one with a price
      if (++paid < PAID_LOOKS) continue;                                                // the box can change once your membership is known
      if (/^(subscribe|join|upgrade)/.test(s.btn)) return { r: "needs-you", note: "PlayStation asks for a PS Plus membership" };
      if (/^(unavailable|not available|announced)/.test(s.btn)) return { r: "ended", soon: true, note: "PlayStation does not offer it right now" };
      return { r: "ended", soon: true, note: "PlayStation asks a price for it now, so nothing was bought" };
    }
    const saw = { btn: last.btn, at: last.at, asks: last.asks, pressed };               // for finding out why (autopilot.json on this PC)
    return { r: "needs-you", soon: true, saw, note: pressed ? "PlayStation did not confirm the claim" : "The PlayStation page was not the one SpotLootWin knows" };
  } finally { try { page.close(); } catch (e) {} }
}

/* Steam, IndieGala, Stove, Meta and the Xbox / Microsoft Store: one button on the game's page. */
const button = createButtonStep({ MONEY, wait, within, OUT_LOOKS, LOGIN_LOOKS, PAID_LOOKS });

/* Which stores autopilot can do, and the one line about each store's rules that the user sees before switching it on.
   Store terms read on 16 Dec 2026 (itch.io again on 29 Dec); this is a summary for the user, not legal advice. */
const CLAIMERS = { "GOG": gog, "Epic Games": epic, "itch.io": itch, "PlayStation": playstation, ...Object.fromEntries(BUTTON_STORES.map(s => [s, o => button.step({ ...o, store: s })])) };
/* One switch, one account: the PS Plus games follow PlayStation, the Microsoft Store follows Xbox. */
const SHARED = { "PlayStation Plus": "PlayStation", "Microsoft Store": "Xbox" };
const switchOf = store => Object.hasOwn(SHARED, store) ? SHARED[store] : store;
const switched = on => [...on, ...Object.keys(SHARED).filter(s => on.includes(SHARED[s]))];      // the switches that are on, and the stores that follow them
const NEVER = [];
const RULES = {
  "Epic Games": "Epic's terms (section 4) do not allow bots or automated use of its store. Epic can show captchas or pause free claims for a day; SpotLootWin then hands the game to you.",
  "GOG": "GOG's terms (section 11.1e) do not allow automated access. SpotLootWin only opens GOG's own giveaway claim address while you are signed in.",
  "itch.io": "itch.io's terms say nothing about bots or automated claiming, so they neither allow nor forbid it. SpotLootWin claims only games on a 100% off sale, one at a time.",
  "PlayStation": "PlayStation's terms do not allow bots or automated use of its store, and Sony can suspend an account. SpotLootWin only presses “Add to Library” on free games: this month's PS Plus games if you are a member, and games free for everyone, at most 10 of the always-free ones a day. It never presses a button that costs money. New: not yet proven on a real account.",
  "IndieGala": "IndieGala's terms do not allow bots. SpotLootWin only presses “Add to Library” on a free game's page. New: not yet proven on a real account.",
  "Stove": "Stove's terms do not mention automated claiming, but let it act on accounts using “illegal programs”. SpotLootWin orders a game only when the price and the order's total read 0. New: not yet proven on a real account.",
  "Meta": "Meta's terms on this could not be read, so expect that automated use is not allowed. SpotLootWin only presses “Get” on a VR game that is free for a limited time. New: not yet proven on a real account.",
  "Xbox": "Microsoft's terms forbid automating “inauthentic activity”; they do not name claiming free games. SpotLootWin only presses “Get” on a game that is free to keep for a limited time, also for the Microsoft Store. New: not yet proven on a real account.",
  "Steam": "Steam's terms (section 4) forbid scripts and bots of any kind, and Valve can close your whole Steam account for it, with every game in it, without warning. SpotLootWin only presses “Add to Account” on a game that is free to keep. New: not yet proven on a real account.",
};

module.exports = { button, switched, MONEY, gog, gogResult, epic, epicBatch, epicCheckoutUrl, handOffUrls, itch, playstation, switchOf, PS_PAGE, PS_CLICK, PS_OPEN, CLAIMERS, NEVER, RULES, GOG_CLAIM, EPIC_PAGE, EPIC_CHECKOUT, EPIC_CHECKOUT_ALL, EPIC_CLICK, EPIC_RENEW, ITCH_PAGE, ITCH_CLICK };
