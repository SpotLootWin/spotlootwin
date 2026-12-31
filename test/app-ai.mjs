// The user's own AI (desktop/ai.js), against stand-in services: connecting each kind, what is saved, the day's limit,
// and what the user is told when something goes wrong.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const require = createRequire(import.meta.url);
const { createAi, readJson, readEvents, PER_DAY } = require("../desktop/ai.js");
const { aiHelp } = require("../desktop/ai-help.js");

const b64 = x => Buffer.from(typeof x === "string" ? x : JSON.stringify(x)).toString("base64url");
const reply = (body, status = 200) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
const word = text => /The word is (loot\d+)/.exec(text)?.[1];
const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });

/* A stand-in OpenAI, OpenRouter, Claude and Ollama. `with` changes one answer. */
function world(o = {}) {
  const seen = { auth: [], forms: [], asks: [], revoked: [] }; let nonce = "", n = 0;
  const events = t => ["response.created", "response.output_text.delta", "response.completed"].map(type => "event: " + type + "\ndata: " + JSON.stringify({ type, delta: type.endsWith("delta") ? t : undefined }) + "\n\n").join("");
  const token = client => { const p = b64({ alg: "RS256", kid: "k1" }) + "." + b64({ iss: "https://auth.openai.com", aud: client, exp: o.now ? o.now() / 1000 + 3600 : Date.now() / 1000 + 3600, nonce: o.nonce || nonce, sub: "me", email: "a@example.com" }); return p + "." + crypto.sign("sha256", Buffer.from(p), privateKey).toString("base64url"); };
  const fetch = async (url, init = {}) => {
    const body = init.body || "", auth = init.headers && (init.headers.Authorization || init.headers["x-api-key"]) || "";
    if (o.offline) throw new TypeError("fetch failed");
    if (url === "https://auth.openai.com/.well-known/openid-configuration") return reply({ jwks_uri: "https://auth.openai.com/jwks", revocation_endpoint: "https://auth.openai.com/revoke" });
    if (url === "https://auth.openai.com/jwks") return reply({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "k1" }] });
    if (url === "https://auth.openai.com/revoke") { seen.revoked.push(Object.fromEntries(new URLSearchParams(body))); return reply(""); }
    if (url === "https://auth.openai.com/api/accounts/oauth/token") {
      const f = Object.fromEntries(new URLSearchParams(body)); seen.forms.push(f);
      if (f.grant_type === "refresh_token") return o.dead ? reply({ error: "invalid_grant" }, 400) : reply({ access_token: "acc" + ++n, refresh_token: "ref" + n, expires_in: 3600 });
      return reply({ access_token: "acc0", refresh_token: "ref0", expires_in: 3600, scope: o.scope || "openid chatgpt.tokens.use.direct", id_token: token(f.client_id) });
    }
    if (url === "https://api.openai.com/v1/models") return reply({ models: [{ slug: "hidden", visibility: "hide" }, { slug: "m-one", display_name: "Model One", visibility: "list" }, { slug: "m-two", display_name: "Model Two", visibility: "list" }] });
    if (url === "https://openrouter.ai/api/v1/auth/keys") { seen.forms.push(JSON.parse(body)); return reply({ key: "or-key" }); }
    if (url === "http://127.0.0.1:11434/api/tags") return o.noOllama ? Promise.reject(new TypeError("refused")) : reply({ models: [{ name: "nomic-embed-text" }, { name: "small:4b" }] });
    const j = JSON.parse(body); seen.asks.push({ url, auth, j });
    const said = '{"word":"' + word(body) + '"}';
    if (url === "https://api.openai.com/v1/responses") return o.limit ? reply("data: " + JSON.stringify({ type: "response.failed", response: { error: { code: "subscription_sharing_usage_limit_exceeded" } } }) + "\n\n") : reply(events(said));
    if (url === "https://openrouter.ai/api/v1/chat/completions") return reply({ choices: [{ message: { content: "Sure!\n```json\n" + said + "\n```" } }] });
    if (url === "https://api.anthropic.com/v1/messages") return o.badKey ? reply({ error: {} }, 401) : reply({ stop_reason: "end_turn", content: [{ type: "thinking", thinking: "" }, { type: "text", text: said }] });
    if (url === "http://127.0.0.1:11434/api/chat") return reply({ message: { content: said } });
    throw new Error("unexpected " + url);
  };
  /* The browser: signs in and comes back to the app's address, after a stranger tried it with a wrong state. */
  const open = async address => {
    const u = new URL(address), q = u.searchParams; seen.auth.push(Object.fromEntries(q)); nonce = q.get("nonce") || "";
    if (o.never) return;
    const back = new URL(q.get("redirect_uri") || q.get("callback_url"));
    const go = async p => (await globalThis.fetch(back + "?" + new URLSearchParams(p))).status;
    setTimeout(async () => {
      assert.equal(await go({ code: "x", state: "wrong" }), 400, "an answer that is not ours is ignored");
      await go(o.deny ? { error: "access_denied", state: q.get("state") } : { code: "good", state: q.get("state"), ...(q.get("client_id") === "dynamic_agent_client" ? { client_id: "oaiapp_1" } : {}) });
    }, 5);
  };
  return { seen, fetch, open };
}
const lock = { canProtect: true, protect: s => Buffer.from(s).toString("hex"), unprotect: s => Buffer.from(s, "hex").toString() };
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "slw-ai-"));
const make = (w, more = {}) => { const d = more.dir || dir(); return { d, file: () => fs.readFileSync(path.join(d, "ai.json"), "utf8"), ai: createAi({ dir: d, fetch: w.fetch, open: w.open, ...lock, ...more }) }; };

/* Nothing connected: nothing is asked. */
{ const w = world(), { ai } = make(w); assert.equal(ai.ready(), false); await assert.rejects(ai.choose("s", "u")); assert.equal(w.seen.asks.length, 0); }

/* ChatGPT: a new registration the first time, the plan's own first model, a real test question, and the sign-in survives a restart encrypted. */
{
  const w = world(), { ai, d, file } = make(w);
  const s = await ai.connect("chatgpt");
  assert.equal(s.error, ""); assert.equal(s.kind, "chatgpt"); assert.equal(s.model, "m-one"); assert.equal(s.who, "a@example.com");
  assert.deepEqual(s.models.map(m => m.id), ["m-one", "m-two"]);
  const a = w.seen.auth[0];
  assert.equal(a.client_id, "dynamic_agent_client"); assert.equal(a.agent_name_hint, "SpotLootWin"); assert.match(a.ext_agent_host_id, /^urn:uuid:[0-9a-f-]{36}$/); assert.match(a.redirect_uri, /^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/);
  assert.equal(w.seen.forms[0].client_id, "oaiapp_1"); assert.equal(w.seen.forms[0].redirect_uri, a.redirect_uri);
  assert.equal(crypto.createHash("sha256").update(w.seen.forms[0].code_verifier).digest("base64url"), a.code_challenge);
  const q = w.seen.asks[0]; assert.equal(q.auth, "Bearer acc0"); assert.equal(q.j.store, false); assert.equal(q.j.stream, true); assert.equal(q.j.model, "m-one");
  assert.ok(!/acc0|ref0/.test(file()), "no readable sign-in on disk"); assert.ok(!/acc0|ref0/.test(JSON.stringify(s)), "the page never gets it");
  const again = make(w, { dir: d }).ai; assert.equal(again.state().kind, "chatgpt");
  assert.equal(again.model("m-two").model, "m-two"); assert.equal(again.model("other").model, "m-two", "only a model from the list");
  await again.disconnect();
  assert.equal(w.seen.revoked[0].token, "ref0"); assert.equal(again.state().kind, ""); assert.equal(again.ready(), false);
  await again.connect("chatgpt"); assert.equal(w.seen.auth[1].client_id, "oaiapp_1", "the same registration the next time"); assert.equal(w.seen.auth[1].ext_agent_host_id, a.ext_agent_host_id);
}
/* Its sign-in is renewed once for questions asked together, and a dead one says what to do. */
{
  let t = Date.now(); const o = { now: () => t }, w = world(o), { ai } = make(w, { now: () => t });
  await ai.connect("chatgpt"); t += 2 * 36e5;
  await Promise.all([ai.choose("s", "The word is loot1"), ai.choose("s", "The word is loot2")]);
  assert.equal(w.seen.forms.filter(f => f.grant_type === "refresh_token").length, 1);
  assert.equal(w.seen.asks.at(-1).auth, "Bearer acc1");
  o.dead = true; t += 2 * 36e5; await assert.rejects(ai.choose("s", "x")); assert.match(ai.state().error, /sign in again/);
}
/* Not allowed to use the plan, a forged answer, denied, limit reached: nothing half connected. */
for (const [o, say] of [[{ scope: "openid" }, /did not allow/], [{ nonce: "forged" }, /could not be checked/], [{ deny: true }, /was not connected/]]) {
  const { ai } = make(world(o)); const s = await ai.connect("chatgpt"); assert.equal(s.kind, ""); assert.match(s.error, say); assert.equal(s.signing, "");
}
{ const { ai } = make(world({ limit: true })); const s = await ai.connect("chatgpt"); assert.equal(s.kind, "chatgpt"); assert.match(s.error, /limit is reached/); }
/* Cancelled while the browser is open. */
{ const { ai } = make(world({ never: true })); const p = ai.connect("chatgpt"); await new Promise(r => setTimeout(r, 30)); assert.equal(ai.state().signing, "chatgpt"); ai.cancel(); const s = await p; assert.equal(s.signing, ""); assert.equal(s.error, ""); assert.equal(s.kind, ""); }

/* OpenRouter, Claude, Ollama. */
{ const w = world(), { ai, file } = make(w), s = await ai.connect("openrouter"); assert.equal(s.error, ""); assert.equal(s.model, "openrouter/free"); assert.equal(w.seen.asks[0].auth, "Bearer or-key"); assert.ok(!file().includes("or-key")); }
{ const w = world(), { ai } = make(w); assert.match((await ai.connect("claude", "hello")).error, /sk-ant-/); assert.equal(w.seen.asks.length, 0);
  const s = await ai.connect("claude", " sk-ant-api03-" + "a".repeat(40) + " "); assert.equal(s.error, ""); assert.equal(s.kind, "claude"); }
{ const { ai } = make(world({ badKey: true })), s = await ai.connect("claude", "sk-ant-api03-" + "a".repeat(40)); assert.match(s.error, /did not accept/); }
{ const w = world(), { ai } = make(w), s = await ai.connect("ollama"); assert.equal(s.error, ""); assert.equal(s.model, "small:4b", "not the embedding model"); assert.ok(w.seen.asks[0].j.format); }
{ const { ai } = make(world({ noOllama: true })), s = await ai.connect("ollama"); assert.equal(s.kind, ""); assert.match(s.error, /not running/); }
/* A failed switch keeps the AI that worked. Switching away from ChatGPT signs out there. */
{ const o = {}, w = world(o), { ai } = make(w); await ai.connect("chatgpt"); o.noOllama = true; await ai.connect("ollama"); assert.equal(ai.state().kind, "chatgpt"); o.noOllama = false; await ai.connect("ollama"); await new Promise(r => setTimeout(r, 10)); assert.equal(w.seen.revoked.length, 1); }

/* No encryption on this system: it works now, and is gone after a restart. */
{ const w = world(), { ai, d, file } = make(w, { canProtect: false }); const s = await ai.connect("openrouter"); assert.equal(s.keeps, false); assert.ok(!file().includes("or-key")); assert.equal(make(w, { dir: d, canProtect: false }).ai.ready(), false); }

/* The day's limit, and a new day. */
{ let t = Date.parse("2026-12-31T10:00:00Z"); const w = world(), { ai } = make(w, { now: () => t }); await ai.connect("ollama");
  for (let i = 1; i < PER_DAY; i++) await ai.choose("s", "The word is loot1"); await assert.rejects(ai.choose("s", "u"), /own limit/); assert.equal(ai.state().left, 0); assert.equal(w.seen.asks.length, PER_DAY);
  t += 864e5; await ai.choose("s", "The word is loot1"); }

assert.deepEqual(readJson('I think {this} is it: {"action":"press","button":2} ok'), { action: "press", button: 2 });
assert.throws(() => readJson("no")); assert.throws(() => readEvents('data: {"type":"response.output_text.delta","delta":"x"}\n\n'), /did not finish/);

/* The AI comes last: only for a page the steps did not know, and after Epic's checkout was tried by its own address. */
{
  const { createAutopilot } = require("../desktop/autopilot.js"), order = [];
  let answer; const id = "a".repeat(32), at = Date.now();
  const run = async (first, byAddress) => { order.length = 0;
    const ap = createAutopilot({ file: path.join(dir(), "a.json"), offers: async () => [{ id: "x", store: "Epic Games", title: "X", url: "https://store.epicgames.com/en-US/p/x", epic: { ns: id, id } }], library: async () => ({}), readLibraries: async () => ({}), claimable: () => true, ownedIn: () => false, now: () => at,
      steps: { "Epic Games": async () => { order.push("page"); return first; }, "Epic Games:batch": async () => { order.push("address"); return byAddress; }, "Epic Games:ai": async ({ title, res }) => { order.push("ai " + title); return answer || res; } } });
    ap.set("Epic Games", true, true); return (await ap.run("manual")).items[0]; };
  for (const r of [{ r: "needs-you", note: "Epic shows a captcha" }, { r: "ended" }, { r: "pressed" }, { r: "failed" }]) { await run(r); assert.deepEqual(order, ["page"], r.r); }
  await run({ r: "needs-you", stuck: true, unopened: true }, { r: "pressed" }); assert.deepEqual(order, ["page", "address"], "the address worked: no AI");
  answer = { r: "pressed", note: "", ai: true };
  const x = await run({ r: "needs-you", stuck: true, unopened: true }, { r: "needs-you", note: "no" }); assert.deepEqual(order, ["page", "address", "ai X"]); assert.equal(x.ai, true); assert.equal(x.r, "pressed", "not looted: the library does not have it");
}
{
  let asked = 0; const ai = { ready: () => asked >= 0, choose: async () => { asked++; return { action: "stop", button: -1, why: "" }; } }, res = { r: "needs-you", soon: true, stuck: true, note: "Odd page" };
  const page = { main: async () => ({ ready: true, host: "store.epicgames.com", path: "/p/x", title: "", says: "", buttons: ["Go"] }), frames: () => [], close() {} };
  const ask = aiHelp({ ai, open: async () => page, store: "Epic Games" }), ctx = { url: "https://store.epicgames.com/en-US/p/x", title: "X", res };
  const r = await ask(ctx); assert.equal(asked, 1); assert.equal(r.r, "needs-you"); assert.match(r.note, /Odd page.*AI could not/);
  asked = -1; assert.deepEqual(await ask(ctx), res, "no AI connected: nothing changes");
}
console.log("app ai: all passed");
