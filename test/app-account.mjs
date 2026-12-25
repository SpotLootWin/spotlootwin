// The shared account file on the PC side (desktop/account-sync.js): the same merge rules as the phone
// (android/core), the page's marks folded in and out, the Drive app folder, and Google's desktop sign-in.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const A = require("../desktop/account-sync.js");

const claim = (t, at, x = {}) => ({ t, s: "Epic Games", p: 9.99, c: "€", at, u: at, by: "x", ...x });
const withC = (f, id, c) => ({ ...f, claimed: { ...f.claimed, [id]: c } });

// merge: both sides kept, newest wins, order does not matter, merging twice changes nothing
{
  let phone = withC(withC(A.empty(), "a", claim("A", 10)), "b", claim("B", 20)); phone.off = { Steam: { v: true, u: 5 } };
  let pc = withC(withC(A.empty(), "b", claim("B", 20, { u: 30, gone: true })), "c", claim("C", 25)); pc.off = { Steam: { v: false, u: 7 } };
  const m = A.merge(phone, pc);
  assert.deepEqual(Object.keys(m.claimed).filter(k => !m.claimed[k].gone), ["a", "c"]);
  assert.equal(m.off.Steam.v, false);
  assert.deepEqual(m, A.merge(pc, phone));
  assert.deepEqual(m, A.merge(m, pc));
  // a tie keeps the game, and the store's word
  const t = A.merge(withC(A.empty(), "x", claim("X", 1, { u: 5, gone: true })), withC(A.empty(), "x", claim("X", 1, { u: 5, confirmed: true })));
  assert.ok(!t.claimed.x.gone && t.claimed.x.confirmed);
  assert.throws(() => A.readAccount('{"v":1,"kind":"other"}'));
  assert.throws(() => A.readAccount('{"v":2,"kind":"spotlootwin-account"}'));
}

// the phone writes a file the PC reads (the Kotlin side writes the same shape)
{
  const fromPhone = '{"v":1,"kind":"spotlootwin-account","claimed":{"epic-a":{"t":"Game A","s":"Epic Games","p":19.99,"c":"€","at":100,"u":100,"by":"d1"}},"devices":{"d1":{"name":"Pixel","kind":"phone","seen":100}}}';
  const f = A.readAccount(fromPhone);
  assert.deepEqual(A.toPage(f).claimed, { "epic-a": { t: "Game A", s: "Epic Games", p: 19.99, c: "€", at: 100 } });
}

// the page's marks: added here, removed here, added on the phone, removed on the phone, a store switched, a store's word
{
  const acct = withC(withC(withC(A.empty(), "kept", claim("Kept", 1)), "phoneAdded", claim("P", 2)), "phoneGone", claim("G", 1, { u: 9, gone: true }));
  const base = { claimed: ["kept", "pcRemoved", "phoneGone"], off: {} };
  acct.claimed.pcRemoved = claim("R", 1);
  const page = { claimed: { kept: { t: "Kept", s: "Epic Games", at: 1 }, phoneGone: { t: "G", at: 1 }, pcAdded: { t: "New", s: "GOG", p: 5, c: "$", at: 50 } }, off: { Steam: true }, owned: ["kept"] };
  const out = A.fromPage(acct, page, base, 100, "pc1");
  const live = Object.keys(out.claimed).filter(k => !out.claimed[k].gone).sort();
  assert.deepEqual(live, ["kept", "pcAdded", "phoneAdded"]);
  assert.equal(out.claimed.pcRemoved.gone, true); assert.equal(out.claimed.pcRemoved.u, 100);
  assert.equal(out.claimed.phoneGone.gone, true, "a removal on the phone wins over the PC's old copy");
  assert.equal(out.claimed.kept.confirmed, true);
  assert.deepEqual(out.off.Steam, { v: true, u: 100 });
  assert.deepEqual(Object.keys(A.toPage(out).claimed).sort(), ["kept", "pcAdded", "phoneAdded"]);
  assert.deepEqual(A.toPage(out).off, { Steam: true });
  // nothing changed on the PC: the file is left as it is
  const again = A.fromPage(out, A.toPage(out), { claimed: Object.keys(A.toPage(out).claimed), off: A.toPage(out).off }, 200, "pc1");
  assert.deepEqual(again.claimed, out.claimed); assert.deepEqual(again.off, out.off);
}

// A pretend Google: token endpoint and the Drive app folder
function fakeGoogle() {
  const g = { file: null, version: 0, calls: [], refresh: "r1" };
  g.fetch = async (url, opt = {}) => {
    const method = opt.method || "GET"; g.calls.push(method + " " + url.split("?")[0]);
    const res = (status, body) => ({ ok: status < 300, status, text: async () => typeof body === "string" ? body : JSON.stringify(body), json: async () => body });
    if (url.startsWith("https://oauth2.googleapis.com/token")) {
      const f = new URLSearchParams(opt.body);
      if (f.get("grant_type") === "authorization_code") { assert.ok(f.get("code_verifier")); assert.equal(f.get("code"), "the-code"); return res(200, { access_token: "tok", refresh_token: g.refresh, expires_in: 3600, id_token: "x." + Buffer.from(JSON.stringify({ email: "player@example.com" })).toString("base64") + ".y" }); }
      if (f.get("grant_type") === "refresh_token") return f.get("refresh_token") === g.refresh ? res(200, { access_token: "tok", expires_in: 3600 }) : res(400, { error: "invalid_grant" });
    }
    if (opt.headers && opt.headers.Authorization !== "Bearer tok") return res(401, "");
    if (method === "GET" && url.includes("spaces=appDataFolder")) return res(200, { files: g.file ? [{ id: "f1", version: String(g.version) }] : [] });
    if (method === "GET" && url.endsWith("/f1?alt=media")) return res(200, g.file);
    if (method === "POST" && url.includes("uploadType=multipart")) { assert.ok(opt.body.includes('"appDataFolder"')); g.file = opt.body.split("\r\n")[7]; g.version++; return res(200, {}); }
    if (method === "PATCH" && url.includes("/f1?uploadType=media")) { g.file = opt.body; g.version++; return res(200, {}); }
    return res(404, "");
  };
  return g;
}

// sign-in through the system browser: a one-time address on this PC, PKCE, then the first sync
{
  const g = fakeGoogle(), dir = fs.mkdtempSync(path.join(os.tmpdir(), "slw-acct-"));
  const open = async url => {
    const u = new URL(url);
    assert.equal(u.origin + u.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
    assert.equal(u.searchParams.get("code_challenge_method"), "S256");
    assert.match(u.searchParams.get("scope"), /drive\.appdata/);
    assert.match(u.searchParams.get("redirect_uri"), /^http:\/\/127\.0\.0\.1:\d+$/);
    const r = await fetch(u.searchParams.get("redirect_uri") + "/?state=" + u.searchParams.get("state") + "&code=the-code");
    assert.match(await r.text(), /Signed in/);
  };
  const enc = s => "enc:" + s, dec = s => s.replace(/^enc:/, "");
  const acc = A.createAccount({ dir, client: { client_id: "cid", client_secret: "cs" }, open, fetch: g.fetch, protect: enc, unprotect: dec, deviceName: "Test PC" });
  assert.deepEqual((await acc.ask({ op: "status" })).state.on, false);
  const r = await acc.ask({ op: "signin", page: { claimed: { a: { t: "A", s: "GOG", at: 5 } }, off: {} } });
  assert.equal(r.state.on, true); assert.equal(r.state.email, "player@example.com"); assert.equal(r.state.problem, "");
  assert.deepEqual(Object.keys(r.claimed), ["a"]);
  assert.equal(g.version, 1);
  assert.equal(acc._st().token, "enc:r1", "only the encrypted refresh token is kept");
  // the phone loots a game while the PC is off
  const f = A.readAccount(g.file); f.claimed.p = claim("Phone game", 60); g.file = JSON.stringify(f); g.version++;
  const r2 = await acc.ask({ op: "sync", page: { claimed: r.claimed, off: {} } });
  assert.deepEqual(Object.keys(r2.claimed).sort(), ["a", "p"]);
  // a second app start reads the saved state
  const acc2 = A.createAccount({ dir, client: { client_id: "cid" }, open, fetch: g.fetch, protect: enc, unprotect: dec });
  assert.equal(acc2.state().on, true);
  // Google ends the sign-in: the app says so and keeps its own copy
  g.refresh = "other";
  const r3 = await acc2.ask({ op: "sync", page: { claimed: r2.claimed, off: {} } });
  assert.equal(r3.state.on, false); assert.match(r3.state.problem, /Sign in to Google again/);
  assert.deepEqual(Object.keys(r3.claimed).sort(), ["a", "p"]);
  // not set up (no Google client in this build): says so, does nothing
  const none = A.createAccount({ dir: fs.mkdtempSync(path.join(os.tmpdir(), "slw-acct-")), client: null, open: () => assert.fail("must not open"), fetch: g.fetch });
  assert.equal((await none.ask({ op: "signin" })).state.configured, false);
  // a cancelled sign-in
  const cancel = A.createAccount({ dir: fs.mkdtempSync(path.join(os.tmpdir(), "slw-acct-")), client: { client_id: "cid" }, fetch: g.fetch,
    open: async url => { const u = new URL(url); await fetch(u.searchParams.get("redirect_uri") + "/?state=" + u.searchParams.get("state") + "&error=access_denied"); } });
  const c = await cancel.ask({ op: "signin" });
  assert.equal(c.state.on, false); assert.match(c.state.problem, /cancelled/);
}

// Hand-overs: the PC's autopilot stopped at a captcha; the phone finishes it and the hand-over closes.
{
  const g = fakeGoogle(), dir = fs.mkdtempSync(path.join(os.tmpdir(), "slw-acct-"));
  const open = async url => { const u = new URL(url); await fetch(u.searchParams.get("redirect_uri") + "/?state=" + u.searchParams.get("state") + "&code=the-code"); };
  const acc = A.createAccount({ dir, client: { client_id: "cid" }, open, fetch: g.fetch });
  await acc.ask({ op: "signin", page: { claimed: {}, off: {} } });
  await acc.handOver([{ id: "sea", t: "Sea of Stars", s: "Epic Games", why: "Epic shows a captcha" }, { id: 5 }]);
  let f = A.readAccount(g.file);
  assert.deepEqual(Object.keys(f.needs), ["sea"]);
  assert.equal(f.needs.sea.why, "Epic shows a captcha");
  const v = g.version;
  await acc.handOver([{ id: "sea", t: "Sea of Stars", s: "Epic Games", why: "Epic shows a captcha" }]);
  assert.equal(g.version, v, "the same hand-over twice writes nothing");
  // the phone (Kotlin writes the same fields) finishes it: looted and the hand-over done
  f.claimed.sea = claim("Sea of Stars", 500); f.needs.sea = { ...f.needs.sea, done: true, u: f.needs.sea.u + 1 }; g.file = JSON.stringify(f); g.version++;
  const r = await acc.ask({ op: "sync", page: { claimed: {}, off: {} } });
  assert.ok(r.claimed.sea, "looted on the phone, so looted on the PC");
  assert.equal(acc._st().account.needs.sea.done, true);
  // a game already looted is not handed over
  const before = g.version; await acc.handOver([{ id: "sea", t: "Sea of Stars", s: "Epic Games", why: "again" }]);
  assert.equal(g.version, before);
  // looted on the PC page closes an open hand-over
  const m = A.fromPage({ ...A.empty(), needs: { x: { t: "X", s: "Epic Games", why: "captcha", u: 1 } } }, { claimed: { x: { t: "X", s: "Epic Games", at: 2 } } }, { claimed: [], off: {} }, 9, "pc");
  assert.equal(m.needs.x.done, true);
}

console.log("account sync: all checks passed");
