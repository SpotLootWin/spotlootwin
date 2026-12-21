// The Windows app's store sign-in filling (desktop/passwords.js and desktop/signin-preload.js), against stand-ins.
// What the user would notice: it is off until turned on and turning it off forgets everything, Windows Hello is asked
// before a saved password is filled, nothing is kept unencrypted, a page only ever gets its own site's sign-in, only
// sign-in windows get one at all, the boxes are filled and the store's own button is pressed once, never past a human
// check, and a sign-in typed on a store's page is offered for saving.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const require = createRequire(import.meta.url);
const P = require("../desktop/passwords.js");
const F = require("../desktop/signin-preload.js");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "slw-pw-"));

/* ---------- sites ---------- */
assert.equal(P.siteOf("login.gog.com"), "gog.com");
assert.equal(P.siteOf("www.amazon.co.uk"), "amazon.co.uk");
assert.equal(P.siteOf("store.steampowered.com"), "steampowered.com");
assert.equal(P.siteOf("127.0.0.1"), "");
assert.equal(P.siteOfUrl("http://www.epicgames.com/id/login"), "", "only https pages count");
assert.ok(P.isStoreSite("epicgames.com") && P.isStoreSite("live.com") && P.isStoreSite("amazon.co.uk"));
assert.ok(!P.isStoreSite("mybank.com") && !P.isStoreSite("gmail.com") && !P.isStoreSite("google.com"));

/* ---------- the vault: off until turned on ---------- */
const enc = { ok: true, async available() { return this.ok; }, async encrypt(t) { return Buffer.from("X" + t).toString("base64"); }, async decrypt(b) { const s = Buffer.from(b, "base64").toString(); assert.ok(s.startsWith("X")); return s.slice(1); } };
const file = path.join(tmp, "sign-ins.json");
const vault = P.createVault(file, enc);
assert.equal(vault.isOn(), false, "off by default");
assert.equal(await vault.save("gog.com", "gogger", "goggpw"), false, "nothing is saved while it is off");
vault.setOn(true);
assert.ok(await vault.save("gog.com", "gogger", "goggpw"));
assert.ok(await vault.save("steampowered.com", "steamer2", "steampw"));
assert.equal(await vault.save("mybank.com", "me", "bankpw"), false, "only game-store sites are kept");
const disk = fs.readFileSync(file, "utf8");
for (const secret of ["goggpw", "steampw", "bankpw"]) assert.ok(!disk.includes(secret), "nothing readable on disk: " + secret);
assert.deepEqual((await vault.forSite("gog.com")).map(l => l.password), ["goggpw"]);
assert.equal(await vault.compare("gog.com", "GOGGER", "goggpw"), "same");
assert.equal(await vault.compare("gog.com", "gogger", "new"), "update");
assert.equal(await vault.compare("itch.io", "a", "b"), "new");
assert.ok(P.createVault(file, enc).isOn() && P.createVault(file, enc).count() === 2, "kept between runs");
enc.ok = false;
assert.equal(await vault.save("itch.io", "a", "b"), false, "no Windows encryption: nothing is kept");
enc.ok = true;
{ const v2 = P.createVault(path.join(tmp, "off.json"), enc); v2.setOn(true); await v2.save("gog.com", "a", "b"); v2.setOn(false);
  assert.equal(v2.count(), 0, "turning it off forgets them"); assert.deepEqual(await v2.forSite("gog.com"), []); }

/* ---------- Windows Hello ---------- */
assert.equal(P.helloAnswer("hello:result:Verified\r\n"), "ok");
assert.equal(P.helloAnswer("hello:result:Canceled"), "no");
assert.equal(P.helloAnswer("hello:unavailable:NotConfiguredForUser"), "unavailable");
assert.equal(P.helloAnswer("hello:error"), "no");
assert.equal(P.helloAnswer(""), "no");
{ let got = null; const h = P.createHello(async (f, args, env) => { got = { f, args, env }; return "hello:result:Verified"; }, { SystemRoot: "C:\\Windows" });
  assert.equal(await h("Fill for gog.com; Remove-Item x"), "ok");
  assert.match(got.f, /powershell\.exe$/); assert.ok(got.args.includes("-EncodedCommand"));
  assert.equal(got.env.SLW_HELLO_MESSAGE, "Fill for gog.com; Remove-Item x", "the message travels as data, not in the command");
  assert.equal(Buffer.from(got.args.at(-1), "base64").toString("utf16le"), P.HELLO_PS);
  assert.equal(await P.createHello(async () => { throw new Error("no powershell"); })("x"), "no"); }

/* ---------- the main-process side ---------- */
class FakeWc extends EventEmitter { constructor(id) { super(); this.id = id; } isDestroyed() { return false; } }
const handlers = {}, ons = {}, asked = [];
const ipcMain = { handle: (c, f) => { handlers[c] = f; }, on: (c, f) => { ons[c] = f; } };
let answer = 0, helloSays = "ok", hellos = 0;
const dialog = { showMessageBox: async (...a) => { asked.push(a[a.length - 1]); return { response: answer }; } };
const signin = new FakeWc(1), reader = new FakeWc(2), popup = new FakeWc(3);
const allowed = new Set([signin, popup]);
const af = P.attachAutofill({ ipcMain, dialog, vault, isSignIn: wc => allowed.has(wc), hello: async () => { hellos++; await new Promise(r => setTimeout(r, 5)); return helloSays; } });
const ask = (wc, url) => handlers["signin:fill"]({ sender: wc, senderFrame: { url } });
const [a1, a2] = await Promise.all([ask(signin, "https://login.gog.com/auth?x=1"), ask(signin, "https://www.gog.com/")]);
assert.deepEqual(a1, { username: "gogger", password: "goggpw" }, "a GOG frame gets the GOG sign-in");
assert.deepEqual(a2, a1); assert.equal(hellos, 1, "one Windows Hello check for the window, even when two frames ask");
assert.equal(await ask(reader, "https://login.gog.com/auth"), null, "a hidden reader window never gets one");
assert.equal(await ask(signin, "http://login.gog.com/auth"), null, "nor a page that is not https");
assert.equal(await ask(signin, "https://evil-gog.com/"), null, "nor a look-alike site");
assert.equal(hellos, 1, "no Windows Hello when there is nothing to fill");
helloSays = "no";
assert.deepEqual(await ask(popup, "https://store.steampowered.com/login/"), { stop: true }, "Windows Hello said no: nothing is filled");
assert.equal(await ask(popup, "https://store.steampowered.com/login/").then(r => r.stop), true);
assert.equal(hellos, 2, "and it is not asked again and again for that window");
helloSays = "unavailable"; const p2 = new FakeWc(7); allowed.add(p2);
assert.deepEqual(await ask(p2, "https://store.steampowered.com/login/"), { stop: true });
await new Promise(r => setTimeout(r, 10));
assert.match(asked.at(-1).message, /Windows Hello PIN/, "no Windows Hello on the PC: say how to set it up, fill nothing");
helloSays = "ok";

// typed in two steps (Epic: email, then password), then the window closes: offered for saving
answer = 0; const s1 = new FakeWc(10); allowed.add(s1);
ons["signin:typed"]({ sender: s1, senderFrame: { url: "https://www.epicgames.com/id/login" } }, { username: "new@example.org" });
ons["signin:typed"]({ sender: s1, senderFrame: { url: "https://www.epicgames.com/id/login/password" } }, { password: "fresh" });
s1.emit("destroyed"); await new Promise(r => setTimeout(r, 10));
assert.match(asked.at(-1).message, /Save this sign-in for epicgames\.com/);
assert.ok((await vault.forSite("epicgames.com")).some(l => l.username === "new@example.org" && l.password === "fresh"));
const before = asked.length;
const s2 = new FakeWc(4); allowed.add(s2);
ons["signin:typed"]({ sender: s2, senderFrame: { url: "https://www.epicgames.com/id/login" } }, { username: "new@example.org", password: "fresh" });
s2.emit("destroyed"); await new Promise(r => setTimeout(r, 10));
assert.equal(asked.length, before, "a sign-in already saved is not asked about again");
answer = 2; const s3 = new FakeWc(5); allowed.add(s3);
ons["signin:typed"]({ sender: s3, senderFrame: { url: "https://itch.io/login" } }, { username: "i", password: "p" });
s3.emit("destroyed"); await new Promise(r => setTimeout(r, 10));
assert.ok(vault.isNever("itch.io") && !vault.has("itch.io"));
const s4 = new FakeWc(6); allowed.add(s4); const n4 = asked.length;
ons["signin:typed"]({ sender: s4, senderFrame: { url: "https://itch.io/login" } }, { username: "i", password: "p" });
s4.emit("destroyed"); await new Promise(r => setTimeout(r, 10));
assert.equal(asked.length, n4, "never asked again for that site");
ons["signin:typed"]({ sender: reader, senderFrame: { url: "https://itch.io/login" } }, { username: "i", password: "p" });
assert.ok(!af._typed.has(reader.id), "a reader window cannot hand in sign-ins");
const s5 = new FakeWc(11); allowed.add(s5);
ons["signin:typed"]({ sender: s5, senderFrame: { url: "https://mybank.com/login" } }, { username: "i", password: "p" });
assert.ok(!af._typed.has(s5.id), "a sign-in typed on a site that is not a store is not even held");

// switched off: nothing is filled, nothing typed is held, nothing is offered
vault.setOn(false);
assert.deepEqual(await ask(signin, "https://login.gog.com/auth"), { off: true });
const s6 = new FakeWc(12); allowed.add(s6); const n6 = asked.length;
ons["signin:typed"]({ sender: s6, senderFrame: { url: "https://www.gog.com/" } }, { username: "g", password: "p" });
assert.ok(!af._typed.has(s6.id)); s6.emit("destroyed"); await new Promise(r => setTimeout(r, 10));
assert.equal(asked.length, n6, "no save offer while it is off");
assert.equal(hellos, 3);

/* ---------- the page side: a stand-in page ---------- */
function el(tag, attrs = {}, form = null) {
  const e = { tagName: tag.toUpperCase(), value: "", type: "", name: "", id: "", placeholder: "", autocomplete: "", disabled: false, readOnly: false, form, events: [], clicks: 0, ...attrs };
  e.getAttribute = n => e[n] ?? null;
  e.getBoundingClientRect = () => e.hidden ? { width: 0, height: 0 } : { width: 100, height: 30 };
  e.dispatchEvent = ev => e.events.push(ev.type);
  e.focus = () => {}; e.click = () => { e.clicks++; };
  return e;
}
function page(list, extra = []) {
  list.forEach((e, i) => { e._i = i; e.compareDocumentPosition = o => o._i > e._i ? 4 : 2; });
  const doc = { querySelectorAll: sel => sel === "input" ? list.filter(e => e.tagName === "INPUT") : /button/.test(sel) ? list.filter(e => e.tagName === "BUTTON" || e.type === "submit" && e.tagName === "INPUT") : extra };
  const win = { location: { pathname: "/id/login" }, getComputedStyle: () => ({ visibility: "visible", display: "block", opacity: "1" }) };
  return { doc, win };
}
const wait = ms => new Promise(r => setTimeout(r, ms));
// Epic, step one: email only, then Continue
{
  const email = el("input", { type: "email", name: "email" }), cont = el("button", { type: "submit", innerText: "Continue" }), google = el("button", { innerText: "Google" });
  const { doc, win } = page([email, google, cont]);
  const st = { login: { username: "player@example.org", password: "pw" }, pressed: new Set() };
  const d = F.fillOnce(doc, win, st);
  assert.ok(d.user && !d.pw && d.pressed); assert.equal(email.value, "player@example.org"); assert.deepEqual(email.events, ["input", "change"]);
  await wait(400); assert.equal(cont.clicks, 1); assert.equal(google.clicks, 0, "never the 'sign in with' buttons");
  email.value = ""; F.fillOnce(doc, win, st); await wait(400);
  assert.equal(cont.clicks, 1, "pressed only once per step, so a wrong password is never retried");
}
// GOG: email and password in a form with a Cloudflare check: filled, not pressed
{
  const form = {};
  const user = el("input", { type: "text", name: "login[username]" }, form), pw = el("input", { type: "password", name: "login[password]" }, form), go = el("button", { type: "submit", innerText: "Log in now" }, form);
  const { doc, win } = page([user, pw, go], [{ src: "https://challenges.cloudflare.com/turnstile/v0/x", className: "" }]);
  doc.querySelectorAll = (orig => sel => /button/.test(sel) ? [go] : orig(sel))(doc.querySelectorAll);
  const d = F.fillOnce(doc, win, { login: { username: "gogger", password: "goggpw" }, pressed: new Set() });
  assert.ok(d.user && d.pw && !d.pressed, "filled, but the human check is left to the user");
  assert.equal(user.value, "gogger"); assert.equal(pw.value, "goggpw");
  assert.deepEqual(F.readTyped(doc, win), { username: "gogger", password: "goggpw" });
}
// boxes the user already typed in are left alone; a sign-up "new password" box is never filled
{
  const user = el("input", { type: "email", value: "mine@example.org" }), pw = el("input", { type: "password", autocomplete: "new-password" });
  const { doc, win } = page([user, pw]);
  const d = F.fillOnce(doc, win, { login: { username: "other@example.org", password: "pw" }, pressed: new Set() });
  assert.ok(!d.user && !d.pw && !d.pressed); assert.equal(user.value, "mine@example.org"); assert.equal(pw.value, "");
}
// a hidden password box (a page that has not reached that step yet) is not filled
{
  const user = el("input", { type: "email" }), pw = el("input", { type: "password", hidden: true });
  const { doc, win } = page([user, pw]);
  assert.equal(F.findFields(doc, win).pw, null);
}

// passkeys: store pages may not open Windows' passkey box by themselves (EA did, as its sign-in page loaded)
{
  const vm = await import("node:vm");
  const make = (mode, active) => {
    const calls = [];
    class CredentialsContainer { get(o) { calls.push(o); return Promise.resolve("real"); } create(o) { calls.push(o); return Promise.resolve("real"); } }
    const ctx = { CredentialsContainer, DOMException: class extends Error { constructor(m, n) { super(m); this.name = n; } }, Promise,
      PublicKeyCredential: { isConditionalMediationAvailable: () => Promise.resolve(true) }, navigator: { userActivation: { isActive: active } } };
    ctx.navigator.credentials = new CredentialsContainer();
    vm.runInNewContext("(" + String(F.guardPasskeys) + ")(" + JSON.stringify(mode) + ")", ctx);
    return { ctx, calls };
  };
  const pk = { publicKey: { challenge: [1] } };
  for (const [mode, active, want] of [["reader", true, "no"], ["signin", false, "no"], ["signin", true, "real"]]) {
    const { ctx, calls } = make(mode, active);
    const r = await ctx.navigator.credentials.get(pk).then(v => v, e => (assert.equal(e.name, "NotAllowedError"), "no"));
    assert.equal(r, want, mode + (active ? " after a click" : " on its own"));
    assert.equal(calls.length, want === "real" ? 1 : 0, "Windows is only asked when allowed");
    assert.equal(await ctx.PublicKeyCredential.isConditionalMediationAvailable(), false);
    assert.equal(await ctx.navigator.credentials.get({ password: true }), "real", "other credential asks are left alone");
  }
  const { ctx } = make("signin", true);
  assert.equal(await ctx.navigator.credentials.get({ ...pk, mediation: "conditional" }).catch(() => "no"), "no", "no passkey offers in the email box");
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log("app sign-in filling: all checks passed");
