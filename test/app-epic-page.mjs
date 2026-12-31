// The Windows app's Epic step (desktop/claimers.js) finds the game page's purchase button with or without Epic's old
// data-testid, tells "In Library" from "still loading", and never mistakes another button (a trailer's Play) for it.
// Run: node test/app-epic-page.mjs   (needs the "playwright" package; set CHROME to use an installed browser)
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const c = require("../desktop/claimers.js");
let chromium;
try { ({ chromium } = await import("playwright")); }
catch (e) { ({ chromium } = await import(process.env.PLAYWRIGHT || "/opt/npm-tools/node_modules/playwright/index.mjs")); }
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const p = await browser.newPage();
let bad = 0; const check = (ok, what) => { console.log((ok ? "ok   " : "FAIL ") + what); if (!ok) bad++; };
const page = side => `<html><body><egs-navigation isloggedin="true"></egs-navigation><nav><button>Wishlist</button></nav><main><button>Play</button><button>Play trailer</button></main><aside>${side}</aside></body></html>`;
async function look(html) {
  await p.setContent(html);
  await p.evaluate(() => { window.clicked = ""; document.addEventListener("click", e => { window.clicked = e.target.innerText; }, true); });
  const s = await p.evaluate(c.EPIC_PAGE), pressed = await p.evaluate(c.EPIC_CLICK("get"));
  return { ...s, pressed, clicked: await p.evaluate(() => window.clicked) };
}
let s = await look(page(`<button class="_sidebarBuyButton_i0oc6_33">Get</button><button class="_sidebarCart_x">Add To Cart</button>`));
check(s.btn === "get" && !s.busy && s.clicked === "Get", "Get without a data-testid: found in the side panel and pressed");
s = await look(page(`<button class="_sidebarBuyButton_i0oc6_33" disabled>In Library</button>`));
check(s.btn === "in library" && !s.pressed, "a disabled In Library is read as owned");
s = await look(page(`<button class="_sidebarBuyButton_i0oc6_33">Buy Now</button><button>Add To Cart</button>`));
check(s.btn === "buy now", "a paid game says Buy Now");
s = await look(page(`<button data-testid="purchase-cta-button">Get</button>`));
check(s.btn === "get" && s.clicked === "Get", "the old data-testid still works");
s = await look(`<html><body><egs-navigation isloggedin="true"></egs-navigation><main><button>Play trailer</button><button>Wishlist</button></main></body></html>`);
check(s.btn === null && !s.pressed, "still loading: no other button is taken for it");
s = await look(page(``).replace("<aside></aside>", "<aside></aside><button>Continue</button>"));
check(s.cont === true, "the mature-content Continue is seen before the purchase button appears");
/* Money safety: the checkout is read on a real page, and Place Order is pressed only when the total is 0. */
async function checkout(summary, js, looks = 10, extra = "") {
  await p.setContent(`<html><body><h1>Checkout</h1>${summary}<button id="o">Place Order</button>${extra}</body></html>`);
  await p.evaluate(() => { window.__slwOrdered = false; window.__slwLooks = 0; window.presses = 0; document.addEventListener("click", () => { window.presses++; }, true); });
  let r; const paid = []; for (let i = 0; i < looks; i++) { r = await p.evaluate(js); paid.push(r.paid); }
  return { ...r, paid: paid.includes(true), presses: await p.evaluate(() => window.presses) };
}
/* hCaptcha's frames are on the page unseen before any challenge: only one that shows stops the claim, and nothing is pressed then. */
const cap = (style, size = "width:400px;height:600px") => `<div style="${style}"><iframe src="about:blank#hcaptcha.com" style="${size}"></iframe></div>`;
for (const [style, size, shown] of [["visibility:hidden;opacity:0;position:absolute;top:-10000px", undefined, false], ["opacity:0", undefined, false], ["display:none", undefined, false], ["", "width:0;height:0", false], ["", undefined, true], ["", "width:302px;height:76px", true]]) {
  const r = await checkout("<div><span>Total</span><span>$0.00</span></div>", c.EPIC_CHECKOUT, 3, cap(style, size));
  check(r.captcha === shown && r.presses === (shown ? 0 : 1), `checkout, captcha frame "${style || size || "plain"}": ${shown ? "stops" : "goes on"}`);
  await p.setContent(page(`<button class="_sidebarBuyButton_x">Get</button>`) + cap(style, size)); check((await p.evaluate(c.EPIC_PAGE)).captcha === shown, "the game page sees the same");
}
const row = (a, b) => `<div><span>${a}</span><span>${b}</span></div>`;
/* Epic's checkout since late 2026: "Add to library" instead of Place Order, drawn only for an order priced at zero. */
async function newCheckout(html, js, looks = 10) {
  await p.setContent(`<html><body>${html}</body></html>`);
  await p.evaluate(() => { window.__slwOrdered = false; window.__slwLooks = 0; window.pressed = []; document.addEventListener("click", e => { window.pressed.push(e.target.closest("button")?.innerText); }, true); });
  let r; for (let i = 0; i < looks; i++) r = await p.evaluate(js); return { ...r, pressed: await p.evaluate(() => window.pressed) };
}
for (const js of [c.EPIC_CHECKOUT, c.EPIC_CHECKOUT_ALL]) {
  let r = await newCheckout(`<h1>PAYDAY 3</h1><s>$29.99</s><button><span>Add to library</span></button>`, js);
  check(r.pressed.join() === "Add to library" && r.order && r.says.includes("Add to library"), "new checkout: Add to library is pressed once");
  r = await newCheckout(`<h1>PAYDAY 3</h1><div><span>Total</span><span>$29.99</span></div><button>Add to library</button>`, js);
  check(!r.pressed.length && r.paid, "new checkout: never with a total above 0");
  r = await newCheckout(`<h1>PAYDAY 3</h1><s>$29.99</s><button>Pay Now</button>`, js);
  check(!r.pressed.length, "new checkout: Pay Now is never pressed");
  r = await newCheckout(`<button>Add to library</button><button>Pay Now</button>`, js);
  check(!r.pressed.length, "new checkout: nor Add to library next to a Pay Now");
}
for (const [name, js] of [["one game", c.EPIC_CHECKOUT], ["several games", c.EPIC_CHECKOUT_ALL]]) {
  const say = (r, press, what) => check(press ? r.presses === 1 && !r.paid : r.presses === 0 && r.paid, name + ": " + what);
  say(await checkout(row("Price", "$39.99") + row("Sale Discount", "-$39.99") + row("Total", "$0.00"), js), true, "total 0.00 is ordered, once");
  say(await checkout(row("Price", "$39.99") + row("Total", "$39.99"), js), false, "a total above 0 is never ordered");
  say(await checkout(row("Subtotal", "$0.00") + row("Total", "$5.99"), js), false, "a zero subtotal does not count");
  say(await checkout(row("Total", "$9.99") + row("Total Discount", "-$0.00"), js), false, "nor does a zero discount");
  say(await checkout(row("Total (2 items)", "₪0.00") + row("Earn", "5% back"), js), true, "shekels, and a count beside the total");
  say(await checkout(row("Total", "0,00 €"), js), true, "euros with a comma");
  say(await checkout(row("Total", "1.299,00 €"), js), false, "a large euro total");
  say(await checkout(row("Total", "ILS 129.90"), js), false, "a currency code");
  say(await checkout(row("Price", "$12.00"), js), false, "a price and no total");
  check((await checkout(row("Total", "$39.99"), js, 3, "<button>I Accept</button>")).presses === 0, name + ": I Accept is not pressed either when it costs money");
}
check((await checkout("", c.EPIC_CHECKOUT, 3)).presses === 0, "one game, no total to read yet: it waits");
check((await checkout("", c.EPIC_CHECKOUT, 10)).presses === 1, "one game, still no total: its own page said Get, so it is ordered");
check((await checkout("", c.EPIC_CHECKOUT_ALL, 20)).presses === 0, "several games, no total: never ordered");
await browser.close();
if (bad) { console.log(bad + " failed"); process.exit(1); } console.log("epic page: all passed");
