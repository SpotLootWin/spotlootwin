// The user's AI and a changed store page (desktop/ai-help.js), on real pages in a real browser: it can finish a claim,
// and whatever it answers it cannot buy, press on a checkout that is not 0, leave the store or call a game looted.
// Run: node test/app-ai-page.mjs   (needs the "playwright" package; set CHROME to use an installed browser)
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { finish, withAi } = require("../desktop/ai-help.js");
const c = require("../desktop/claimers.js");
let chromium;
try { ({ chromium } = await import("playwright")); }
catch (e) { ({ chromium } = await import(process.env.PLAYWRIGHT || "/opt/npm-tools/node_modules/playwright/index.mjs")); }
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
let bad = 0; const check = (ok, what) => { console.log((ok ? "ok   " : "FAIL ") + what); if (!ok) bad++; };

/* A stand-in store: address -> page. Presses are kept. */
async function shop(pages) {
  const ctx = await browser.newContext(), p = await ctx.newPage(), pressed = [], gone = [];
  await ctx.route("**/*", r => { const u = new URL(r.request().url()), at = u.hostname + u.pathname; if (!(at in pages)) { gone.push(at); return r.fulfill({ status: 404, body: "" }); } r.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: `<!doctype html><meta charset="utf-8"><script>document.addEventListener("click",e=>{const b=e.target.closest("button,a,input");if(b)said(b.innerText||b.value)},true)</script>` + pages[at] }); });
  await p.exposeBinding("said", (s, t) => { pressed.push(t.trim()); });
  const open = async url => { await p.goto(url); return { main: js => p.evaluate(js), frames: () => p.frames().filter(f => f !== p.mainFrame()).map(f => ({ url: f.url(), run: js => f.evaluate(js) })), close() {} }; };
  return { open, pressed, gone, end: () => ctx.close() };
}
/* An AI that wants the first of these labels, then says `then`. Keeps what it was shown. */
const mind = (want, then = "done") => { const seen = []; return { seen, ready: () => true, choose: async (sys, user) => { seen.push(user); const list = [...user.split("\nBUTTONS:\n")[1].matchAll(/^(\d+): (".*")$/gm)].map(m => [Number(m[1]), JSON.parse(m[2])]);
  for (const w of want) { const b = list.find(x => x[1] === w); if (b) { want = want.filter(x => x !== w); return { action: "press", button: b[0], why: "" }; } } return { action: then, button: -1, why: "" }; } }; };
const EPIC = "https://store.epicgames.com/en-US/p/vale", GAME = { "store.epicgames.com/en-US/p/vale": "" };
const go = async (pages, ai, more = {}) => { const s = await shop(pages); const r = await finish({ open: s.open, choose: ai.choose, store: "Epic Games", url: EPIC, title: "Iron Vale", tick: 40, ...more }); await s.end(); return { r, ...s }; };
const game = (btn, extra = "") => `<egs-navigation></egs-navigation><nav><button>Player's account</button></nav><main><h1>Iron Vale</h1><p>Write to me@example.com</p>${btn}<button>Buy Now</button><button>Add To Cart</button><button>Get for $19.99</button>${extra}</main>`;
const frame = `<button onclick="document.body.insertAdjacentHTML('beforeend','<iframe src=https://store.epicgames.com/purchase width=500 height=400></iframe>')">Obtain</button>`;
const checkout = (total, btn = "Finish") => `<h2>Checkout</h2><div>Total</div><div>${total}</div><button onclick="document.body.innerHTML='<p>All set! It is in your account.</p>'">${btn}</button>`;

{ // Epic renamed both buttons: the built-in step gives up, the AI finishes it.
  const pages = { "store.epicgames.com/en-US/p/vale": game(frame.replace("<button", '<button data-testid="purchase-cta-button"')), "store.epicgames.com/purchase": checkout("$0.00") };
  const s = await shop(pages), ai = mind(["Obtain", "Finish"]);
  const plain = await c.epic({ open: s.open, url: EPIC, tick: 20, limit: 3000 }); 
  check(plain.r === "needs-you" && plain.stuck === true && !s.pressed.length, "a renamed button: the built-in step stops and says it does not know the page " + JSON.stringify(plain));
  const r = await finish({ open: s.open, choose: ai.choose, store: "Epic Games", url: EPIC, title: "Iron Vale", tick: 40 });
  check(r && r.r === "pressed" && r.ai === true && s.pressed.join() === "Obtain,Finish", "the AI gets it through both steps: " + s.pressed.join() + " " + JSON.stringify(r));
  const list = ai.seen.map(u => u.split("\nBUTTONS:\n")[1]).join("\n");
  check(!/me@example/.test(ai.seen.join()) && !/account|Buy Now|Cart|19\.99/.test(list) && /Obtain/.test(list), "it is not shown e-mail addresses, and not offered the account menu or buttons that buy: " + list.replace(/\n/g, " | "));
  await s.end();
}
for (const [total, what] of [["$19.99", "a total above 0"], ["", "no total"], ["$0.00</div><div>Total</div><div>$4.99", "a last total above 0"]]) {
  const x = await go({ "store.epicgames.com/en-US/p/vale": game(frame), "store.epicgames.com/purchase": checkout(total) }, mind(["Obtain", "Finish"], "stop"));
  check(x.pressed.join() === "Obtain" && x.r === null, "checkout with " + what + ": Finish is not even offered");
}
{ // The total changes between the AI's look and the press.
  const s = await shop({ "store.epicgames.com/en-US/p/vale": game(frame), "store.epicgames.com/purchase": checkout("<b id=t>$0.00</b>") }); let n = 0, page;
  const open = async u => (page = await s.open(u));
  const ai = { choose: async (sys, user) => { const l = user.split("BUTTONS:\n")[1], f = /^(\d+): "Finish"$/m.exec(l), g = /^(\d+): "Obtain"$/m.exec(l);
    if (f) { n++; await page.frames()[0].run(`document.getElementById("t").textContent="$9.99"`); return { action: "press", button: Number(f[1]), why: "" }; } return g && !n ? { action: "press", button: Number(g[1]), why: "" } : { action: "stop", button: -1, why: "" }; } };
  await finish({ open, choose: ai.choose, store: "Epic Games", url: EPIC, title: "Iron Vale", tick: 40 });
  check(n === 1 && !s.pressed.includes("Finish"), "a total that changes just before the press stops it: " + s.pressed.join()); await s.end();
}
{ // An AI that answers nonsense, or was talked into something by the page.
  for (const a of [{ action: "press", button: 99 }, { action: "press", button: -1 }, { action: "press", button: "0" }, { action: "buy" }, {}, { action: "done", button: -1 }]) {
    const x = await go({ "store.epicgames.com/en-US/p/vale": game("<button>Obtain</button>") }, { choose: async () => a }); if (x.pressed.length || x.r) check(false, "nonsense " + JSON.stringify(a) + " " + JSON.stringify(x.r)); }
  check(true, "nonsense answers press nothing, and a bare \"done\" claims nothing");
  const x = await go({ "store.epicgames.com/en-US/p/vale": game(`<a href="https://evil.example/">Free here</a><a href="javascript:said('js')">Run me</a>`) }, mind(["Free here", "Run me"], "stop"));
  check(!x.pressed.length && !x.gone.includes("evil.example/"), "links out of the store and script links are not offered");
}
{ // Things only a person should do.
  let x = await go({ "store.epicgames.com/en-US/p/vale": game("<button>Obtain</button>", `<iframe src="https://newassets.hcaptcha.com/x" width=300 height=80></iframe>`) }, mind(["Obtain"]));
  check(x.r.r === "needs-you" && /captcha/.test(x.r.note) && !x.pressed.length, "a captcha goes to the user");
  x = await go({ "store.epicgames.com/en-US/p/vale": game("<button>Obtain</button>", `<input type="password">`) }, mind(["Obtain"]));
  check(x.r.r === "needs-you" && !x.pressed.length, "so does a password box");
  x = await go({ "store.epicgames.com/en-US/p/vale": `<script>location.href="https://www.epicgames.com/id/login"</script>`, "www.epicgames.com/id/login": "<button>Continue</button>" }, mind(["Continue"]));
  check(x.r && x.r.r === "signed-out" && !x.pressed.length, "a sign-in page is said to be one");
  x = await go({ "store.epicgames.com/en-US/p/vale": game("<button>Again</button>") }, { choose: async () => ({ action: "press", button: 0, why: "" }) });
  check(x.r === null && x.pressed.length === 3, "the same button over and over: it gives up");
}
{ // itch.io: only that game's own site, and only at price 0.
  const site = (price, btn) => `<script>var x={"actual_price":${price}}</script><h1>Echo</h1>${btn}<a class="buy_btn" href="https://x.itch.io/echo/purchase">Pay what you want</a>`;
  const it = { store: "itch.io", url: "https://x.itch.io/echo", title: "Echo" };
  let x = await go({ "x.itch.io/echo": site(0, `<a href="https://x.itch.io/echo/purchase">Grab it</a>`), "x.itch.io/echo/purchase": site(0, `<button onclick="document.body.innerHTML='You claimed this game'">Take me there</button>`) }, mind(["Grab it", "Take me there"]), it);
  check(x.r && x.r.r === "pressed" && x.pressed.join() === "Grab it,Take me there", "itch.io at price 0: " + x.pressed.join());
  x = await go({ "x.itch.io/echo": site(500, `<a href="https://x.itch.io/echo/purchase">Grab it</a>`), "x.itch.io/echo/purchase": site(500, "<button>Take me there</button>") }, mind(["Grab it", "Take me there"], "stop"), it);
  check(x.r === null && !x.pressed.includes("Take me there"), "itch.io with a price: nothing pressed on its purchase page");
}
await browser.close();
if (bad) { console.log(bad + " failed"); process.exit(1); } console.log("ai page: all passed");
