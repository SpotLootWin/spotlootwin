// The app's sign-in windows (desktop/signin-preload.js): SpotLootWin never reads, keeps or fills in a password, deletes
// what earlier versions kept, and store pages can't open Windows' passkey box by themselves.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
const require = createRequire(import.meta.url);
const F = require("../desktop/signin-preload.js");

/* ---------- no passwords, anywhere in the app ---------- */
assert.ok(!fs.existsSync(new URL("../desktop/passwords.js", import.meta.url)));
const read = f => fs.readFileSync(new URL("../desktop/" + f, import.meta.url), "utf8");
const pre = read("signin-preload.js"), bar = read("signin-bar.js"), html = read("signin-bar.html"), main = read("main.js");
for (const f of [pre, bar]) assert.doesNotMatch(f, /\.value\b|keydown|keypress|"input"|"submit"/, "no script here looks at what is typed");
assert.doesNotMatch(html, /<input|<form/, "and SpotLootWin's own bar has nothing to type in");
assert.doesNotMatch(pre, /ipcRenderer\.(send|invoke)\(/, "the script in the store's page sends the app nothing");
assert.match(main, /"sign-ins\.json", "sign-ins\.json\.new"\]\) \{ try \{ fs\.rmSync/, "what earlier versions saved is deleted at start");
assert.doesNotMatch(main, /Remember store passwords|createVault/);

/* ---------- passkeys ---------- */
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

/* ---------- the other way in, for a store where Google was used ---------- */
{
  const H = require("../desktop/signin-help.js"), { STORES } = await import("../extension/background.js").catch(() => ({ STORES: null }));
  assert.equal(H.isGoogle("https://accounts.google.com/v3/signin"), true);
  for (const u of ["https://www.google.com/recaptcha/api2", "https://accounts.google.com.evil.test/", "http://accounts.google.com/", "about:blank", ""]) assert.equal(H.isGoogle(u), false, u);
  for (const [k, w] of Object.entries(H.WAYS)) {
    if (STORES) assert.ok(STORES.some(s => s.key === k), k + " is a store of ours");
    assert.ok(w.how); assert.equal(!!w.go, !!(w.url || w.press), k + ": a button only when it opens something");
    const g = H.words(k, "google", 1, 1); assert.ok(g.text.endsWith(w.how.slice(w.how.indexOf(". ") + 2))); assert.equal(g.back, !!w.go); assert.equal(g.skip, false);
  }
  assert.equal(H.words("GOG", "start", 2, 4).title, "GOG (2 of 4)"); assert.equal(H.words("GOG", "start", 2, 4).skip, true); assert.equal(H.words("GOG", "start", 4, 4).skip, false);
  assert.match(H.words("Meta", "google", 1, 1).text, /Forgot password/);
  const files = JSON.parse(read("package.json")).build.files;
  for (const f of ["signin-help.js", "signin-bar.js", "signin-bar.html", "signin-preload.js"]) assert.ok(files.includes(f), f + " is in the installer");
}

console.log("app sign-in window: all checks passed");
