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
await browser.close();
if (bad) { console.log(bad + " failed"); process.exit(1); } console.log("epic page: all passed");
