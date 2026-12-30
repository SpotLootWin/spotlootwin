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
const pre = read("signin-preload.js"), main = read("main.js");
assert.doesNotMatch(pre, /\.value\b|keydown|keypress|"input"|"submit"/, "the sign-in window's script never looks at what is typed");
assert.deepEqual([...pre.matchAll(/ipc\.(?:send|invoke)\(([^)]*)\)/g)].map(m => m[1]).sort(), ['"signin:box"', '"signin:chrome-passwords"', '"signin:hide-hint"'], "and sends the app no data at all");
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

console.log("app sign-in window: all checks passed");
