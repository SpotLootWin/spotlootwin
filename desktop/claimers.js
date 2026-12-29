// Autopilot's store steps: how SpotLootWin claims one free game on a store, in the app's own signed-in browser
// (the "persist:stores" session from store-host.js). Only stores whose claim is a short, known path are here.
// Steam is never here: SpotLootWin never claims on Steam for you.
//
// Each step answers with one result:
//   pressed     the store accepted the claim; the library read that follows confirms it ("looted")
//   already     the store says it is already yours
//   needs-you   something only a person should do (a captcha, an age check, a page we do not recognise);
//               the game stays in the one-tap queue
//   signed-out  the store is not signed in inside SpotLootWin
//   ended       the store says the offer is over
//   failed      the store answered with an error
// Nothing here types a password, a card or a PIN. A step that meets anything it does not know stops and hands
// the game to the user.
"use strict";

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
const EPIC_PAGE = `(() => {
  const nav = document.querySelector("egs-navigation");
  const text = s => String(s || "").replace(/\\s+/g, " ").trim();${EPIC_CTA}
  const btn = findCta();
  const buttons = [...document.querySelectorAll("button")];
  const byText = re => buttons.find(b => re.test(text(b.innerText)) && !b.disabled);
  return {
    logged: nav ? String(nav.getAttribute("isloggedin")) : "",
    btn: btn ? text(btn.innerText).toLowerCase() : null,
    busy: !!btn && (btn.disabled || btn.getAttribute("aria-disabled") === "true"),
    age: !!document.querySelector('[data-testid="AgeSelect"]'),
    cont: !!byText(/^continue$/i),
    yes: !!byText(/^yes, buy now$/i),
    eula: !!document.querySelector("input#agree"),
    thanks: /thanks for your order|order (is )?confirmed/i.test(text(document.body && document.body.innerText).slice(0, 20000)),
    region: /unavailable in your (country|region)/i.test(text(document.body && document.body.innerText).slice(0, 20000)),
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
const EPIC_CHECKOUT = `(() => {
  const text = s => String(s || "").replace(/\\s+/g, " ").trim();
  const body = text(document.body && document.body.innerText).slice(0, 20000);
  const captcha = !!document.querySelector('#h_captcha_challenge_checkout_free_prod iframe, iframe[src*="hcaptcha.com"], iframe[src*="talon"], [class*="captcha" i] iframe');
  const order = [...document.querySelectorAll("button")].find(b => /place order/i.test(text(b.innerText)));
  const accept = [...document.querySelectorAll("button")].find(b => /^i (accept|agree)$/i.test(text(b.innerText)));
  const loading = !!(order && (order.disabled || order.querySelector(".payment-loading--loading")));
  const pin = !!document.querySelector(".payment-pin-code, input.payment-pin-code__input");
  let clicked = "";
  if (!captcha && !pin && accept && !accept.disabled) { accept.click(); clicked = "accept"; }
  else if (!captcha && !pin && order && !loading && !window.__slwOrdered) { window.__slwOrdered = true; order.click(); clicked = "order"; }
  return { captcha, pin, clicked, order: !!order, login: /\/id\/login|\/login(\?|$)/i.test(location.href), thanks: /thanks for your order|order (is )?confirmed/i.test(body),
    region: /unavailable in your (country|region)/i.test(body), error: /failed to challenge captcha|something went wrong|try again later/i.test(body) };
})()`;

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
  let pressed = false, ordered = false, seenCheckout = false;
  try {
    while (Date.now() < end) {
      await wait(tick);
      let s = null;
      try { s = await page.main(EPIC_PAGE); } catch (e) { s = null; }
      if (!s) continue;
      if (s.logged === "false") return { r: "signed-out" };
      if (s.thanks && (ordered || pressed)) return { r: "pressed" };
      if (s.region) return { r: "ended", note: "Epic says it is not available in your region" };
      if (s.age) return { r: "needs-you", note: "Epic asks for your date of birth" };
      if (!pressed) {
        if (s.cont) { await page.main(EPIC_CLICK("continue")); continue; }            // "mature content" notice, shown before the page
        if (s.btn && /in library|owned|^play\b|installed/.test(s.btn)) return { r: "already" };   // a disabled "In Library" is owned, not loading
        if (s.btn == null || s.btn === "" || s.busy) continue;                        // still loading
        if (!/^get$|^free$|^get it free$|^claim/.test(s.btn)) return { r: "needs-you", note: "Epic's button says “" + s.btn.slice(0, 40) + "”" };
        if (await page.main(EPIC_CLICK("get"))) pressed = true;
        continue;
      }
      if (s.yes) { await page.main(EPIC_CLICK("yes")); continue; }                    // "contains something you already have"
      if (s.eula) { await page.main(EPIC_CLICK("eula")); continue; }                  // the licence agreement, once per account
      const frames = page.frames().filter(f => /epicgames\.com\/(store\/)?purchase|\/purchase\?/i.test(f.url));
      for (const f of frames) {
        let c = null;
        try { c = await f.run(EPIC_CHECKOUT); } catch (e) { c = null; }
        if (!c) continue;
        seenCheckout = true;
        if (c.captcha) return { r: "needs-you", note: "Epic shows a captcha" };
        if (c.pin) return { r: "needs-you", note: "Epic asks for your parental PIN" };
        if (c.region) return { r: "ended", note: "Epic says it is not available in your region" };
        if (c.thanks) return { r: "pressed" };
        if (c.clicked === "order") ordered = true;
        if (c.error && ordered) return { r: "needs-you", note: "Epic's checkout showed an error" };
      }
    }
    return { r: "needs-you", note: seenCheckout ? "Epic's checkout did not finish" : pressed ? "Epic's checkout did not open" : "The Epic page did not finish loading" };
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
  let ordered = false, seen = false;
  try {
    while (Date.now() < end) {
      await wait(tick);
      const views = [{ run: js => page.main(js) }, ...page.frames().filter(f => /epicgames\.com/i.test(f.url))];
      for (const v of views) {
        let c = null;
        try { c = await v.run(EPIC_CHECKOUT); } catch (e) { c = null; }
        if (!c) continue;
        if (c.login) return { r: "signed-out", ordered };
        if (c.captcha) return { r: "needs-you", note: "Epic shows a captcha", ordered };
        if (c.pin) return { r: "needs-you", note: "Epic asks for your parental PIN", ordered };
        if (c.thanks) return { r: "pressed", ordered: true };
        if (c.region && !ordered) return { r: "needs-you", note: "Epic says one of them is not available in your region", ordered };
        if (c.order) seen = true;
        if (c.clicked === "order") ordered = true;
        if (c.error && ordered) return { r: "needs-you", note: "Epic's checkout showed an error", ordered };
      }
    }
    return { r: "needs-you", note: seen ? "Epic's checkout did not finish" : "Epic's checkout did not open", ordered };
  } finally { try { page.close(); } catch (e) {} }
}

/* Which stores autopilot can do, and the one line about each store's rules that the user sees before switching it on.
   Store terms read on 16 Dec 2026; this is a summary for the user, not legal advice. */
const CLAIMERS = { "GOG": gog, "Epic Games": epic };
const NEVER = ["Steam"];
const RULES = {
  "Epic Games": "Epic's terms (section 4) do not allow bots or automated use of its store. Epic can show captchas or pause free claims for a day; SpotLootWin then hands the game to you.",
  "GOG": "GOG's terms (section 11.1e) do not allow automated access. SpotLootWin only opens GOG's own giveaway claim address while you are signed in.",
  "Steam": "Steam's terms forbid automation, and Steam is quick to act on accounts. SpotLootWin never claims on Steam for you: it stays one tap.",
};

module.exports = { gog, gogResult, epic, epicBatch, epicCheckoutUrl, handOffUrls, CLAIMERS, NEVER, RULES, GOG_CLAIM, EPIC_PAGE, EPIC_CHECKOUT, EPIC_CLICK };
