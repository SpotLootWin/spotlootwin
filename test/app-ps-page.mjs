// The PlayStation step (desktop/claimers.js) on stand-in store pages in a real browser: it follows only the search result
// with the game's own name, presses "Add to Library" and nothing that costs money, and knows a game that is already yours.
// Run: node test/app-ps-page.mjs   (needs the "playwright" package; set CHROME to use an installed browser)
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const c = require("../desktop/claimers.js");
const { psKey } = await import("../extension/claims.js");
let chromium;
try { ({ chromium } = await import("playwright")); }
catch (e) { ({ chromium } = await import(process.env.PLAYWRIGHT || "/opt/npm-tools/node_modules/playwright/index.mjs")); }
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
let bad = 0; const check = (ok, what) => { console.log((ok ? "ok   " : "FAIL ") + what); if (!ok) bad++; };
const same = (a, b) => !!psKey(a) && psKey(a) === psKey(b);
const HOST = "https://store.playstation.com";
const doc = (body, top = "") => `<html><title>x</title><body><header>${top}</header><main>${body}</main></body></html>`;
async function go(pages, { path = "/en-us/search/Dead%20Island%202", title = "Dead Island 2" } = {}) {
  const p = await browser.newPage(), pressed = [], opened = [];
  await p.exposeFunction("note", x => { pressed.push(x); });
  await p.addInitScript(() => document.addEventListener("click", e => { const b = e.target.closest("button, a, input"); if (b) window.note(b.innerText || b.id || "?"); }, true));
  await p.route("**/*", r => { const u = new URL(r.request().url()), k = u.host === "store.playstation.com" ? u.pathname : u.host; opened.push(k); return r.fulfill(pages[k] ? { contentType: "text/html", body: pages[k] } : { status: 404, contentType: "text/html", body: doc("Nothing") }); });
  const open = async url => { await p.goto(url); return { main: js => p.evaluate(js), frames: () => [], close: () => {} }; };
  const res = await c.playstation({ open, url: HOST + path, title, same, tick: 25, limit: 2500 });
  await p.close();
  return { ...res, pressed, opened };
}
const tile = (id, name, price) => `<div><a href="/en-us/concept/${id}"><span>PS5</span><br><span>${name}</span><br><span>${price}</span></a></div>`;
const SEARCH = doc(tile(1, "Dead Island 2 - SoLA", "$14.99") + tile(2, "Dead Island 2 Gold Edition", "$79.99") + tile(3, "Dead Island 2 PS4 &amp; PS5", "Included"));
const S = "/en-us/search/Dead%20Island%202", G = "/en-us/concept/3";
const box = (inner, rest = "") => doc(`<h1>Dead Island 2</h1><div data-qa="mfeCtaMain">${inner}</div>${rest}`);
const ADD = `<button onclick="setTimeout(()=>this.innerText='In library',60)">Add to Library</button>`, CART = `<button>Add to Cart</button>`;

let x = await go({ [S]: SEARCH, [G]: box(ADD, CART) });
check(x.r === "pressed" && x.pressed.join() === "Add to Library" && x.opened.includes(G), "the game itself is found, and Add to Library is pressed once");
x = await go({ [S]: doc(tile(1, "Dead Island 2 - SoLA", "Free") + tile(2, "Dead Island 2 Gold Edition", "Free")) });
check(x.r === "needs-you" && !x.pressed.length, "only other editions and add-ons: nothing is followed");
x = await go({ [S]: SEARCH, [G]: box(`<button disabled>In library</button>`) });
check(x.r === "already" && !x.pressed.length, "already in the library");
x = await go({ [S]: SEARCH, [G]: box(CART, `<div><button>Add to Library</button></div>`) });
check(x.r === "ended" && !x.pressed.length, "a price: nothing is pressed, not even another edition's button");
x = await go({ [S]: SEARCH, [G]: box(`<button>Subscribe</button>`) });
check(x.r === "needs-you" && /membership/.test(x.note) && !x.pressed.length, "no membership: Subscribe is never pressed");
x = await go({ [S]: SEARCH, [G]: box(`<label><input type="radio" name="o" id="plus" onclick="b.innerText='Add to Library'"> Included with PlayStation Plus</label><label><input type="radio" name="o" id="full" checked> $69.99</label><button id="b" onclick="if(this.innerText==='Add to Library')this.innerText='In library'">Add to Cart</button>`) });
check(x.r === "pressed" && x.pressed[0] === "plus" && x.pressed.length === 2 && !x.pressed.includes("Add to Cart"), "two offers: the included one is picked, then added");
// The box as the store wrote it on 31 Dec 2026: the radio sits in an empty label of its own, inside the offer's label.
const nested = (n, words, on = "") => `<label data-qa="mfeCtaMain#offer${n}">${words}<span data-qa="mfeCtaMain#offer${n}#offerSelector"><input type="radio" name="activeCta" id="r${n}" data-qa="mfeCtaMain#offer${n}#offerSelector#input" ${on}></span></label>`;
x = await go({ [S]: SEARCH, [G]: box(nested(0, "Included with PlayStation Plus", `onclick="b.innerText='Add to Library'"`) + nested(1, "$6.24 Save 75%", "checked") + `<div data-qa="mfeCtaMain#cta"><button id="b" data-qa="mfeCtaMain#cta#action" onclick="if(this.innerText==='Add to Library')this.innerText='Download to Console'">Add to Cart</button></div>`) });
check(x.r === "pressed" && x.pressed.includes("Add to Library") && !x.pressed.includes("Add to Cart"), "the store's own markup: the included offer is found " + x.pressed.join());
x = await go({ [S]: SEARCH, [G]: box(`<label><input type="radio" name="o" id="t"> Free trial of PlayStation Plus</label><label><input type="radio" name="o" checked> $69.99</label>${CART}`) });
check(x.r === "ended" && !x.pressed.length, "a free trial is not a free game");
x = await go({ [S]: SEARCH, [G]: box(`<button>Add to Library</button>`) });
check(x.r === "needs-you" && x.saw && x.saw.pressed && x.pressed.length === 1, "no answer to the press: pressed once, then left to you");
x = await go({ [S]: doc("", `<button onclick="location.href='https://my.account.sony.com/'">Sign In</button>`), "my.account.sony.com": doc("<input type=password>") });
check(x.r === "signed-out" && x.pressed.join() === "Sign In", "signed out: Sony's form is left alone");
x = await go({ [G]: box(ADD) }, { path: G, title: "" });
check(x.r === "pressed", "a game with its own address needs no search");
check((await c.playstation({ open: () => { throw new Error("opened"); }, url: "https://evil.example/en-us/product/1" })).r === "needs-you", "another site is never opened");
await browser.close();
if (bad) { console.error(bad + " checks failed"); process.exit(1); }
console.log("PlayStation page: all checks passed");
