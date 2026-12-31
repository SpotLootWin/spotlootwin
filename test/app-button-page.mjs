// The one-button stores (desktop/claim-button.js) on stand-in pages in a real browser, built from what the real pages showed
// on 31 Dec 2026: the free game's button is pressed once, a price is never accepted, and what only a person can do is left.
// Run: node test/app-button-page.mjs   (needs the "playwright" package; set CHROME to use an installed browser)
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { button } = require("../desktop/claimers.js");
let chromium;
try { ({ chromium } = await import("playwright")); }
catch (e) { ({ chromium } = await import(process.env.PLAYWRIGHT || "/opt/node-tools/node_modules/playwright/index.mjs")); }
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
let bad = 0; const check = (ok, what, got) => { console.log((ok ? "ok   " : "FAIL ") + what + (ok ? "" : " " + JSON.stringify(got))); if (!ok) bad++; };
async function go(store, url, pages) {
  const p = await browser.newPage(), pressed = [], opened = [];
  await p.exposeFunction("note", x => { pressed.push(x); });
  await p.addInitScript(() => document.addEventListener("click", e => { const b = e.target.closest("button, a, [role=button]"); if (b) window.note(b.innerText.replace(/\s+/g, " ").trim()); }, true));
  await p.route("**/*", r => { const u = new URL(r.request().url()), k = u.host + u.pathname; opened.push(k); const b = pages[k]; return r.fulfill({ status: b ? 200 : 404, contentType: "text/html", body: `<html><title>x</title><body>${b || "Nothing"}</body></html>` }); });
  const open = async u => { await p.goto(u); return { main: js => p.evaluate(js), frames: () => p.frames().filter(f => f !== p.mainFrame()).map(f => ({ url: f.url(), run: js => f.evaluate(js) })), close: () => {} }; };
  const res = await button.step({ store, open, url, tick: 20, limit: 1500 });
  await p.close();
  return { ...res, pressed, opened };
}
const one = (store, url) => (body, more = {}) => go(store, url, { [new URL(url).host + new URL(url).pathname]: body, ...more });

/* Steam */
const steam = one("Steam", "https://store.steampowered.com/app/222621/X/"), IN = `<button id="account_pulldown">me</button>`;
const buy = (act, title = "Get X") => `<div class="game_area_purchase_game"><h1>${title}</h1><div class="game_purchase_action">${act}</div></div>`;
const add = (price = "₪0.00") => `<div class="discount_original_price" style="text-decoration:line-through">₪25.95</div><div class="discount_final_price">${price}</div><a href="#" onclick="document.body.insertAdjacentHTML('beforeend','<div class=game_area_already_owned>X is already in your Steam library</div>')"><span>Add to Account</span></a>`;
const cart = `<div>₪10.00</div><a href="#">Add to Cart</a>`;
let x = await steam(IN + `<div class="demo_above_purchase">${buy(`<a href="#">Add to Account</a>`, "Demo")}</div>` + buy(cart, "Buy Deluxe") + buy(add()));
check(x.r === "pressed" && x.page && x.pressed.join() === "Add to Account", "Steam: the free game is added, not the demo or the paid edition", x);
x = await steam(IN + buy(cart)); check(x.r === "ended" && !x.pressed.length, "Steam: a price, nothing pressed", x);
x = await steam(IN + buy(add("₪12.00"))); check(x.r === "ended" && !x.pressed.length, "Steam: Add to Account beside a price is not pressed", x);
x = await steam(IN + `<div class="game_area_already_owned">already in your Steam library</div>` + buy(add())); check(x.r === "already" && !x.pressed.length, "Steam: already owned", x);
x = await steam(`<a href="https://store.steampowered.com/login/">login</a>` + buy(add())); check(x.r === "signed-out" && !x.pressed.length, "Steam: signed out", x);
x = await steam(IN + buy(`<div>₪0.00</div><a href="#">Add to Account</a>`)); check(x.r === "pressed" && !x.page && x.pressed.length === 1, "Steam: no answer on the page, pressed once, the library decides", x);
x = await go("Steam", "https://www.fanatical.com/en/game/breathedge", {}); check(x.r === "needs-you" && !x.opened.length, "Steam: a key from another site is never opened", x);

/* IndieGala */
const gala = one("IndieGala", "https://freebies.indiegala.com/exit-limbo"), ME = `<div class="header-top-userlogged">me</div>`;
const dl = (btn, said) => `<div class="developer-product-download"><div class="developer-product-download-button-cont">${btn}</div><p>${said}</p></div>`;
const GO = `To download the game just go to your Library in the "Showcase" section.`;
x = await gala(ME + `<a href="#">Scroll down to claim this product</a>` + dl(`<button id="b" onclick="this.innerText='';document.querySelector('p').innerText='${GO.replace(/"/g, "")}'">ADD TO LIBRARY</button>`, "To download the game you have to click the button above"));
check(x.r === "pressed" && x.page && x.pressed.join() === "ADD TO LIBRARY", "IndieGala: added", x);
x = await gala(ME + dl(`<button id="b"></button>`, GO)); check(x.r === "already" && !x.pressed.length, "IndieGala: already yours", x);
x = await gala(ME + dl("Product not available", "Unfortunately this product is not currently available.")); check(x.r === "ended", "IndieGala: over", x);
x = await gala(dl(`<button>ADD TO LIBRARY</button>`, "")); check(x.r === "signed-out" && !x.pressed.length, "IndieGala: signed out", x);

/* Stove */
const U = "https://store.onstove.com/en/games/3515", stove = one("Stove", U), ORDER = "store.onstove.com/en/order";
const box = (price, extra = "") => `<ul><li>DLC Free <button>Add to Library</button></li></ul><section><div><h2>G</h2><div>${price}${extra}</div><button onclick="location.href='/en/order'">Buy Now</button><button>Wishlist</button><button>Cart</button></div></section>`;
const zero = `<span style="text-decoration:line-through">$9.99</span> <span>100% $0.00</span>`;
x = await stove(box(zero), { [ORDER]: `<div>Price $9.99 Discount $9.99 Total $0.00</div><button onclick="document.body.innerText='Payment completed'">Pay $0.00</button>` });
check(x.r === "pressed" && x.page && x.pressed.join() === "Buy Now,Pay $0.00", "Stove: ordered at a total of 0", x);
x = await stove(box(zero), { [ORDER]: `<div>Total $9.99</div><button>Pay $9.99</button>` }); check(x.r === "ended" && x.pressed.join() === "Buy Now", "Stove: an order with a price is not paid", x);
x = await stove(box(zero), { [ORDER]: `<div>Your order</div><button>Pay</button>` }); check(x.r === "needs-you" && x.pressed.join() === "Buy Now", "Stove: no readable total, not paid", x);
x = await stove(box(zero), { [ORDER]: `<div>Total $0.00</div><input name="cardNumber"><button>Pay</button>` }); check(x.r === "needs-you" && x.pressed.join() === "Buy Now", "Stove: card fields end it", x);
x = await stove(box("$2.99 $2.63 Price after coupon", `<button>Receive Coupon</button>`)); check(x.r === "ended" && !x.pressed.length, "Stove: a price, nothing pressed, and not the free add-on either", x);
x = await stove(box("$2.99 $0.00 Price after coupon", `<button>Receive Coupon</button>`), { [ORDER]: `<div>Total $0.00</div><button onclick="document.body.innerText='Order complete'">Place order</button>` });
check(x.r === "pressed" && x.pressed[0] === "Receive Coupon" && x.pressed.length === 3, "Stove: the coupon first", x);
x = await stove(`<header><button>Log In</button></header>` + box(zero)); check(x.r === "signed-out" && !x.pressed.length, "Stove: signed out", x);

/* Meta */
const M = "https://www.meta.com/en-gb/experiences/pcvr/x/1/", meta = one("Meta", M);
const get = (inner, on = "") => `<div role="button" onclick="${on}">${inner}</div><div id="d"></div>`, dialog = html => `document.getElementById('d').innerHTML='<div role=dialog>${html}</div>'`;
x = await meta(get("Get <s>$1.99</s>", dialog(`Get X? <button onclick=document.querySelector(&quot;[role=button]&quot;).innerText=&quot;Owned&quot;>Confirm</button>`)));
check(x.r === "pressed" && x.page && x.pressed.length === 2, "Meta: Get, then Confirm", x);
x = await meta(get("Get $1.99")); check(x.r === "ended" && !x.pressed.length, "Meta: a price that is not crossed out", x);
x = await meta(get("Get <s>$1.99</s>", dialog(`Total $1.99 <button>Confirm</button>`))); check(x.r === "ended" && x.pressed.length === 1, "Meta: a dialog with a price is not confirmed", x);
x = await meta(get("Get <s>$1.99</s>", "location.href='https://auth.meta.com/login/'"), { "auth.meta.com/login/": "<input type=password>" }); check(x.r === "signed-out", "Meta: sent to sign in", x);

/* Xbox and the Microsoft Store */
const X = "https://www.xbox.com/en-US/games/store/x/9NMSM9FHGQX4", xbox = one("Xbox", X);
x = await xbox(`<header><a href="#">Play</a></header><main><button aria-label="Get X with Game Pass">GET</button><button aria-label="Get X" onclick="${dialog(`X Free <button onclick=document.querySelector(&quot;main&quot;).innerText=&quot;You\\u00a0own\\u00a0this&quot;>GET</button>`)}">GET</button><div id="d"></div></main>`);
check(x.r === "pressed" && x.page && x.pressed.join() === "GET,GET", "Xbox: Get, then Get in the dialog", x);
x = await xbox(`<main><button aria-label="Buy X"><span>BUY</span> <s>$4.49</s> <span>$1.34</span></button></main>`); check(x.r === "ended" && !x.pressed.length, "Xbox: a price", x);
x = await xbox(`<main>You own this</main>`); check(x.r === "already", "Xbox: already yours", x);
x = await go("Xbox", "https://apps.microsoft.com/detail/9nmsm9fhgqx4", {}); check(x.opened[0] === "www.xbox.com/en-US/games/store/game/9NMSM9FHGQX4", "Microsoft Store: its page on xbox.com is used", x);
await browser.close();
if (bad) { console.error(bad + " checks failed"); process.exit(1); }
console.log("one-button stores: all checks passed");
