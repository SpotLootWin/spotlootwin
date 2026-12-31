// Autopilot's step for stores where a free game is one button on its page: Steam ("Add to Account"), IndieGala ("Add to
// Library"), Stove ("Buy Now" at $0.00), Meta ("Get") and the Xbox / Microsoft Store ("Get"). claimers.js holds the
// other stores and the answers a step can give.
//
// Money rules, the same for every store here:
//   - the button on the game's page is pressed only when the price beside it, crossed-out prices left out, is 0 or absent;
//   - in a checkout or dialog that follows, the last button is pressed only when its total reads 0, or, for a plain
//     "Get" or "Confirm", when no price is shown at all; and only once;
//   - card fields, a password, a PIN or a captcha end the step, and the game goes to the user.
//
// Pages read on 31 Dec 2026: Steam (signed in, a free add-on), IndieGala (signed in, one free game and six owned ones),
// Stove (signed out), Meta, Xbox (a game with a price). Nothing was pressed there: what comes after the button is not yet
// proven on a real account. A page that reads differently ends as "needs you".
"use strict";

/* ---------- these run inside the store's page ---------- */

/* Shared by both scripts below. money(body) is claimers.js' MONEY. */
function tools(money) {
  const text = s => String(s || "").replace(/\s+/g, " ").trim();
  const seen = e => !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden";
  const struck = (n, top) => { for (let e = n.parentElement; e; e = e.parentElement) { if (/^(S|DEL|STRIKE)$/.test(e.tagName) || /line-through/.test(getComputedStyle(e).textDecorationLine) || /original_price/.test(String(e.className))) return true; if (e === top) return false; } return false; };
  /* What an element says, without crossed-out prices. */
  const says = el => { if (!el) return ""; const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), out = []; for (let n; (n = w.nextNode());) if (!/^(SCRIPT|STYLE|NOSCRIPT)$/.test(n.parentElement.tagName) && seen(n.parentElement) && !struck(n, el)) out.push(n.nodeValue); return text(out.join(" ")); };
  const label = el => el.tagName === "INPUT" ? text(el.value) : says(el);
  const some = a => /[1-9]/.test(a);
  const buttons = root => [...root.querySelectorAll('button, [role="button"], input[type="submit"], a')].filter(seen);
  const off = b => !!b.disabled || b.getAttribute("aria-disabled") === "true";
  const captcha = () => [...document.querySelectorAll('iframe[src*="captcha"], iframe[src*="challenges.cloudflare.com"], .g-recaptcha, .h-captcha, .cf-turnstile')].some(f => seen(f) && f.getBoundingClientRect().width >= 100 && f.getBoundingClientRect().height >= 50) || /^just a moment/i.test(document.title);
  const secret = () => [...document.querySelectorAll('input[type="password"], [autocomplete^="cc-"], input[name*="cardnumber" i], input[id*="cardnumber" i]')].some(seen);
  return { text, seen, says, label, some, buttons, off, captcha, secret, money };
}

/* Each store's page: b, the button; price, what stands beside it; owned, out (signed out), gone (offer over), age. */
const FIND = {
  "Steam": t => {
    const box = [...document.querySelectorAll(".game_area_purchase_game")].filter(g => t.seen(g) && !g.closest(".demo_above_purchase"));
    const free = box.map(g => ({ g, b: t.buttons(g).find(x => /^add to account$/i.test(t.label(x))) })).find(x => x.b);
    return { b: free && free.b, price: free ? t.says(free.g.querySelector(".game_purchase_action") || free.g) : "", priced: !free && box.length > 0,
      owned: !!document.querySelector(".game_area_already_owned"), out: !document.querySelector("#account_pulldown") && !!document.querySelector('a[href*="/login"]'),
      age: /^\/agecheck\//.test(location.pathname), gone: location.hostname === "store.steampowered.com" && location.pathname === "/",
      done: /\/addfreelicense/.test(location.pathname) && /success|has been (added|registered)/i.test(t.text(document.body.innerText).slice(0, 5000)) };
  },
  "IndieGala": t => {
    const box = document.querySelector(".developer-product-download-button-cont"), all = document.querySelector(".developer-product-download"), said = t.text(all && all.innerText);
    const b = box && t.buttons(box).find(x => /^add to (your )?library$/i.test(t.label(x)));
    return { b, price: "", owned: !b && /to download the game just go to your library/i.test(said), gone: /product not available/i.test(said), out: !!box && !document.querySelector(".header-top-userlogged") };
  },
  "Stove": t => {
    const main = t.buttons(document).filter(x => !x.closest("li, header, footer, nav"));
    const b = main.find(x => /^(buy now|add to library|get|free)$/i.test(t.label(x)));
    let e = b, price = ""; for (let i = 0; e && i < 5 && !t.money(price).all.length; i++) { e = e.parentElement; price = t.says(e).slice(0, 400); }
    return { b, price, needsPrice: true, coupon: /after coupon/i.test(price) && e ? t.buttons(e).find(x => /^receive coupon$/i.test(t.label(x))) : null,
      owned: !b && main.some(x => /^(play|in library|owned|purchased|download|install|play now)$/i.test(t.label(x))), out: t.buttons(document).some(x => /^log ?in$/i.test(t.label(x))) };
  },
  "Meta": t => {
    const main = t.buttons(document).filter(x => !x.closest("header, footer, nav")), l = x => t.label(x).replace(/[^a-z ]/gi, "").trim().toLowerCase();
    const b = main.find(x => /^(get|free|get for free|buy)$/.test(l(x)));
    return { b, price: b ? t.says(b) : "", owned: !b && main.some(x => /^(owned|purchased|in (your )?library|installed|install( on .*)?|send to .*)$/i.test(t.label(x))) };
  },
  "Xbox": t => {
    const main = t.buttons(document).filter(x => !x.closest("header, footer, nav") && x.tagName === "BUTTON");
    const b = main.find(x => /^(get|free|get it free|buy)\b/i.test(t.label(x)) && !/game pass|trial/i.test(t.label(x) + " " + (x.getAttribute("aria-label") || "")));
    return { b: b && (/^(get|free|get it free)$/i.test(t.label(b)) || t.money(t.label(b)).all.length) ? b : null, price: b ? t.says(b) : "", owned: /\byou own this\b/i.test(t.text((document.querySelector("main") || document.body).innerText)) };
  },
};

function look(t, find) {
  if (document.readyState === "loading" || !document.body) return { ready: false };
  const f = find(t), m = t.money(f.price || ""), last = m.all[m.all.length - 1];
  const zero = m.all.length ? !t.some(last) : !f.needsPrice, word = f.b ? t.label(f.b) : "";
  // "Buy" is a button for money unless the price beside it reads 0.
  const free = !!f.b && zero && (!/^buy/i.test(word) || m.all.length > 0);
  return { ready: true, host: location.hostname, at: location.pathname.slice(0, 80), btn: word.slice(0, 60), free, priced: (!!f.b && !free) || !!f.priced, busy: !!f.b && t.off(f.b),
    coupon: !!f.coupon, owned: !!f.owned, out: !!f.out, age: !!f.age, gone: !!f.gone, done: !!f.done, captcha: t.captcha() };
}
/* The same look again at the moment of the press: a price that changed meanwhile stops it. */
function press(t, find, what) {
  const f = find(t), s = look(t, find), b = what === "coupon" ? f.coupon : f.b;
  if (!b || t.off(b) || (what !== "coupon" && !s.free)) return false;
  b.click(); return true;
}
/* After the button: a checkout page, a dialog on the page, or a frame. */
function finish(t, isFrame, gamePage) {
  const dialogs = [...document.querySelectorAll('[role="dialog"], [aria-modal="true"], dialog[open]')].filter(t.seen), onGame = !isFrame && new RegExp(gamePage, "i").test(location.pathname);
  const root = dialogs[dialogs.length - 1] || (onGame ? null : document.body);
  const body = t.text(document.body && document.body.innerText).slice(0, 20000);
  const thanks = /thank(s| you) for your (order|purchase)|(order|payment|purchase) (is |has been )?(complete|completed|confirmed|successful)\b/i.test(root ? t.says(root) : body.slice(0, 5000));
  if (!root) return { open: false, thanks, captcha: t.captcha() };
  const said = t.says(root), m = t.money(said), total = m.totals[m.totals.length - 1], prices = m.all.some(t.some);
  const paid = total ? t.some(total) : prices, zero = !!total && !paid;
  const b = t.buttons(root).find(x => { const l = t.label(x).replace(/\s*[^a-z]*0([.,]0+)?[^a-z]*$/i, ""); return zero ? /^(get|confirm|continue|place order|order|order now|pay|pay now|purchase|buy now|checkout|complete (order|purchase|payment)|add to library)$/i.test(l) : !prices && /^(get|confirm|add to library)$/i.test(l); });
  let clicked = false;
  if (b && !t.off(b) && !paid && !thanks && !t.captcha() && !t.secret()) { const k = location.pathname + "|" + t.label(b); window.__slwDid = window.__slwDid || {}; if (!window.__slwDid[k]) { window.__slwDid[k] = true; b.click(); clicked = true; } }
  return { open: true, thanks, paid, secret: t.secret(), captcha: t.captcha(), clicked, asks: said.slice(0, 160) };
}

/* ---------- the stores ---------- */
const STORES = {
  "Steam": { url: /^https:\/\/store\.steampowered\.com\/app\/\d+/i, page: "^/(app|agecheck)/", login: /^\/login/i, hosts: /(^|\.)steampowered\.com$/i, oneStep: true },
  "IndieGala": { url: /^https:\/\/freebies\.indiegala\.com\/[a-z0-9-]+/i, page: "^/", login: /^\/login/i, hosts: /(^|\.)indiegala\.com$/i, oneStep: true },
  "Stove": { url: /^https:\/\/store\.onstove\.com\/([a-z-]+\/)?games\/\d+/i, page: "/games/\\d+", loginHost: /^accounts\.onstove\.com$/i, hosts: /(^|\.)onstove\.com$/i },
  "Meta": { url: /^https:\/\/www\.meta\.com\/([a-z-]+\/)?experiences\//i, page: "/experiences/", loginHost: /^auth\.meta\.com$/i, login: /\/login/i, hosts: /(^|\.)(meta|oculus)\.com$/i },
  "Xbox": { url: /^https:\/\/(www\.xbox\.com\/([a-z-]+\/)?games\/store\/|apps\.microsoft\.com\/detail\/[a-z0-9]{12})/i, page: "/games/store/", loginHost: /^login\.(live|microsoftonline)\.com$/i, hosts: /(^|\.)(xbox|microsoft)\.com$/i },
};
/* The Microsoft Store's own page only opens the Store app; the same game on xbox.com has the button. */
const pageOf = url => { const m = /^https:\/\/apps\.microsoft\.com\/detail\/([a-z0-9]{12})/i.exec(url); return m ? "https://www.xbox.com/en-US/games/store/game/" + m[1].toUpperCase() : url; };

/* money: claimers.js' MONEY, code that needs "body" and leaves all, totals. */
function createButtonStep({ MONEY, wait, within, OUT_LOOKS, LOGIN_LOOKS, PAID_LOOKS }) {
  const js = (store, call) => `(() => { const t = (${tools})(body => { ${MONEY} return { all, totals }; }); const find = ${FIND[store]}; const look = ${look}; const press = ${press}; const finish = ${finish}; return ${call}; })()`;
  const LOOK = s => js(s, "look(t, find)"), PRESS = (s, what) => js(s, `press(t, find, ${JSON.stringify(what)})`), FINISH = (s, frame) => js(s, `finish(t, ${!!frame}, ${JSON.stringify(STORES[s].page)})`);
  const SETTLE = 12;                                                   // looks after the press on a store with nothing more to press

  /** The same contract as epic() in claimers.js. "page: true" beside "pressed": the game's own page says it is yours now. */
  async function step({ store, open, url, limit = 75000, tick = 1000 }) {
    const S = STORES[store];
    if (!S || !S.url.test(String(url || ""))) return { r: "needs-you", note: "This one is given away on another site, not in the store" };
    let page;
    try { page = await open(pageOf(String(url))); } catch (e) { return { r: "failed", note: "The " + store + " page did not open" }; }
    const end = Date.now() + limit, act = async (run, code) => { try { return await within(run(code), 5000); } catch (e) { return null; } };
    let pressed = false, coupon = false, out = 0, paid = 0, after = 0, late = 0, last = {}, asks = "";
    try {
      while (Date.now() < end) {
        await wait(tick);
        const s = await act(page.main, LOOK(store));
        if (!s || !s.ready) continue;
        last = s;
        if (s.captcha) return { r: "needs-you", note: store + " shows a captcha" };
        // A good account sign-in passes the sign-in address by itself; otherwise the form stays, and it is left alone.
        if ((S.loginHost && S.loginHost.test(s.host)) || (S.login && S.login.test(s.at))) { if (++out >= LOGIN_LOOKS) return { r: "signed-out" }; continue; }
        if (!S.hosts.test(s.host)) { if (++late >= OUT_LOOKS) return { r: "needs-you", note: store + " opened a different page" }; continue; }
        if (!pressed) {
          if (s.age) return { r: "needs-you", note: store + " asks for your date of birth" };
          if (s.out) { if (++out >= OUT_LOOKS) return { r: "signed-out" }; continue; }
          if (s.owned) return { r: "already" };
          if (s.gone) return { r: "ended", note: store + " no longer offers it" };
          if (s.free && !s.busy) {
            if (s.coupon && !coupon) { coupon = true; await act(page.main, PRESS(store, "coupon")); continue; }
            if (await act(page.main, PRESS(store, "get")) !== false) pressed = true;
            continue;
          }
          if (s.priced && ++paid >= PAID_LOOKS) return { r: "ended", soon: true, note: store + " asks a price for it now, so nothing was bought" };
          continue;
        }
        after++;
        if (s.owned || s.done) return { r: "pressed", page: true };
        if (S.oneStep) { if (after >= SETTLE) return { r: "pressed" }; continue; }      // the library read that follows decides
        const views = [{ run: page.main, code: FINISH(store, false) }, ...page.frames().filter(f => { try { return S.hosts.test(new URL(f.url).hostname); } catch (e) { return false; } }).map(f => ({ run: f.run, code: FINISH(store, true) }))];
        for (const v of views) {
          const c = await act(v.run, v.code);
          if (!c) continue;
          if (c.thanks) return { r: "pressed", page: true };
          if (c.asks) asks = c.asks;
          if (c.captcha) return { r: "needs-you", note: store + " shows a captcha" };
          if (c.secret) return { r: "needs-you", note: store + " asks for a password or payment details" };
          if (c.open && c.paid && ++paid >= PAID_LOOKS) return { r: "ended", soon: true, note: store + "'s checkout asks a price, so nothing was bought" };
        }
      }
      const saw = { btn: last.btn, at: last.at, asks, pressed };         // for finding out why (autopilot.json on this PC)
      return { r: "needs-you", ...(pressed ? {} : { soon: true }), saw, note: pressed ? store + " did not confirm the claim" : "The " + store + " page was not the one SpotLootWin knows" };
    } finally { try { page.close(); } catch (e) {} }
  }
  return { step, LOOK, PRESS, FINISH };
}

module.exports = { createButtonStep, BUTTON_STORES: Object.keys(STORES), pageOf };
