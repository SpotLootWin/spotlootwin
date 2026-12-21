// The Windows app's store sign-in filling (desktop/passwords.js and desktop/signin-preload.js), against stand-ins.
// What the user would notice: Chrome's export brings in only the game-store sign-ins and is deleted afterwards, nothing
// is kept unencrypted, a page only ever gets its own site's sign-in, only sign-in windows get one at all, the boxes are
// filled and the store's own button is pressed once, never past a human check, and a typed sign-in is offered for saving.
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

/* ---------- Chrome's export ---------- */
const csv = "\uFEFFname,url,username,password,note\r\n" +
  "www.epicgames.com,https://www.epicgames.com/id/login,player@example.org,\"ep,ic\"\"pw\",\r\n" +
  "login.gog.com,https://login.gog.com/auth,gogger,goggpw,\"multi\nline note\"\r\n" +
  "mybank.com,https://mybank.com/login,me,bankpw,\r\n" +
  "accounts.google.com,https://accounts.google.com/,me@example.org,googlepw,\r\n" +
  "store.steampowered.com,https://store.steampowered.com/login/,steamer,,\r\n" +
  "store.steampowered.com,https://store.steampowered.com/login/,steamer2,steampw,\r\n";
const rows = P.storeRowsFromCsv(csv);
assert.ok(rows.ok); assert.equal(rows.total, 6);
assert.deepEqual(rows.rows.map(r => r.site + ":" + r.username + ":" + r.password).sort(),
  ["epicgames.com:player@example.org:ep,ic\"pw", "gog.com:gogger:goggpw", "steampowered.com:steamer2:steampw"], "only store rows with a password are kept");
assert.equal(P.storeRowsFromCsv("a,b\n1,2").ok, false, "a file that is not Chrome's export is refused");

/* ---------- the vault ---------- */
const enc = { ok: true, async available() { return this.ok; }, async encrypt(t) { return Buffer.from("X" + t).toString("base64"); }, async decrypt(b) { const s = Buffer.from(b, "base64").toString(); assert.ok(s.startsWith("X")); return s.slice(1); } };
const file = path.join(tmp, "sign-ins.json");
const exportFile = path.join(tmp, "Chrome Passwords.csv"); fs.writeFileSync(exportFile, csv);
const vault = P.createVault(file, enc);
const imp = await P.importFile(vault, exportFile);
assert.equal(imp.saved, 3); assert.deepEqual(imp.sites, ["epicgames.com", "gog.com", "steampowered.com"]);
assert.ok(imp.removed && !fs.existsSync(exportFile), "the plain-text export is deleted after the import");
const disk = fs.readFileSync(file, "utf8");
for (const secret of ["goggpw", "steampw", "bankpw", "googlepw", "mybank"]) assert.ok(!disk.includes(secret), "nothing readable on disk: " + secret);
assert.deepEqual((await vault.forSite("gog.com")).map(l => l.password), ["goggpw"]);
assert.deepEqual(await vault.forSite("mybank.com"), []);
assert.equal(await vault.compare("gog.com", "GOGGER", "goggpw"), "same");
assert.equal(await vault.compare("gog.com", "gogger", "new"), "update");
assert.equal(await vault.compare("itch.io", "a", "b"), "new");
assert.equal(P.createVault(file, enc).count(), 3, "kept between runs");
enc.ok = false;
assert.equal(await vault.save("itch.io", "a", "b"), false, "no Windows encryption: nothing is kept");
assert.match((await vault.importRows([{ site: "itch.io", username: "a", password: "b" }])).error, /encrypt/);
enc.ok = true;
const bad = path.join(tmp, "not.csv"); fs.writeFileSync(bad, "hello");
assert.match((await P.importFile(vault, bad)).error, /not a Chrome password export/);
assert.ok(fs.existsSync(bad), "a file that is not an export is left alone");

/* ---------- finding Chrome and its export ---------- */
assert.equal(P.chromePath({ ProgramFiles: "C:\\PF" }, p => /PF/.test(p)), path.join("C:\\PF", "Google", "Chrome", "Application", "chrome.exe"));
assert.equal(P.chromePath({}, () => true), "");
fs.mkdirSync(path.join(tmp, "Downloads"));
fs.writeFileSync(path.join(tmp, "Downloads", "Chrome Passwords (1).csv"), csv);
fs.writeFileSync(path.join(tmp, "Downloads", "other.csv"), csv);
assert.deepEqual(P.findExport(tmp, Date.now() - 60000).map(f => path.basename(f)), ["Chrome Passwords (1).csv"]);
assert.deepEqual(P.findExport(tmp, Date.now() + 60000), [], "an old export is not picked up");

/* ---------- the main-process side ---------- */
class FakeWc extends EventEmitter { constructor(id) { super(); this.id = id; } isDestroyed() { return false; } }
const handlers = {}, ons = {}, asked = [];
const ipcMain = { handle: (c, f) => { handlers[c] = f; }, on: (c, f) => { ons[c] = f; } };
let answer = 0;
const dialog = { showMessageBox: async (...a) => { asked.push(a[a.length - 1]); return { response: typeof answer === "function" ? answer(a[a.length - 1]) : answer }; }, showOpenDialog: async () => ({ canceled: true }) };
const signin = new FakeWc(1), reader = new FakeWc(2), popup = new FakeWc(3);
const allowed = new Set([signin, popup]);
const af = P.attachAutofill({ ipcMain, dialog, vault, isSignIn: wc => allowed.has(wc), home: tmp });
const ask = (wc, url) => handlers["signin:fill"]({ sender: wc, senderFrame: { url } });
assert.deepEqual(await ask(signin, "https://login.gog.com/auth?x=1"), { username: "gogger", password: "goggpw" }, "a GOG frame gets the GOG sign-in");
assert.equal(await ask(reader, "https://login.gog.com/auth"), null, "a hidden reader window never gets one");
assert.equal(await ask(signin, "http://login.gog.com/auth"), null, "nor a page that is not https");
assert.equal(await ask(signin, "https://evil-gog.com/"), null, "nor a look-alike site");
assert.deepEqual(await ask(popup, "https://store.steampowered.com/login/"), { username: "steamer2", password: "steampw" }, "the Steam pop-up from Epic gets the Steam sign-in");
assert.equal(asked.length, 0, "no import offer while sign-ins are saved");

// typed in two steps (Epic: email, then password), then the window closes: offered for saving
answer = 0;
ons["signin:typed"]({ sender: signin, senderFrame: { url: "https://www.epicgames.com/id/login" } }, { username: "new@example.org" });
ons["signin:typed"]({ sender: signin, senderFrame: { url: "https://www.epicgames.com/id/login/password" } }, { password: "fresh" });
signin.emit("destroyed"); await new Promise(r => setTimeout(r, 10));
assert.match(asked.at(-1).message, /Save this sign-in for epicgames\.com/);
assert.ok((await vault.forSite("epicgames.com")).some(l => l.username === "new@example.org" && l.password === "fresh"));
// the same again: no question
const before = asked.length;
const s2 = new FakeWc(4); allowed.add(s2);
ons["signin:typed"]({ sender: s2, senderFrame: { url: "https://www.epicgames.com/id/login" } }, { username: "new@example.org", password: "fresh" });
s2.emit("destroyed"); await new Promise(r => setTimeout(r, 10));
assert.equal(asked.length, before, "a sign-in already saved is not asked about again");
// "Never for this site"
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

// with nothing saved, the first sign-in page offers Chrome's passwords; "Don't ask again" sticks
const empty = P.createVault(path.join(tmp, "empty.json"), enc);
const h2 = {}, asked2 = [];
P.attachAutofill({ ipcMain: { handle: (c, f) => { h2[c] = f; }, on() {} }, dialog: { showMessageBox: async o => { asked2.push(o); return { response: 2 }; } }, vault: empty, isSignIn: () => true, home: tmp });
assert.equal(await h2["signin:fill"]({ sender: new FakeWc(9), senderFrame: { url: "https://www.gog.com/" } }), null);
await new Promise(r => setTimeout(r, 10));
assert.match(asked2[0].message, /Chrome's passwords/);
assert.ok(empty.noImport());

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

fs.rmSync(tmp, { recursive: true, force: true });
console.log("app sign-in filling: all checks passed");
