// The user's own AI, if they connect one. SpotLootWin works without it, pays for none and has none of its own.
//
// Four ways to connect, all from this PC straight to the AI (there is no SpotLootWin server):
//   chatgpt     "Continue with ChatGPT": the user's own ChatGPT plan answers, through OpenAI's sign-in for open-source
//               apps that run on the user's own computer (developers.openai.com/siwc/token-sharing-open-source)
//   openrouter  one sign-in at OpenRouter, which has free models
//   ollama      a model running on this PC: nothing leaves it
//   claude      a Claude API key (a Claude plan cannot be used by other apps, so it has to be a key)
//
// Sign-ins and keys are encrypted by the system (safeStorage) before they are saved. Where the system cannot encrypt,
// they are kept only until the app closes. The page is told which AI is connected, never the key.
"use strict";
const crypto = require("node:crypto");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const APP = "SpotLootWin";
const PER_DAY = 40;                    // questions a day at most, so nothing here can use up a plan or run up a bill
const ANSWER_MS = 60000, LOCAL_MS = 180000, SIGN_IN_MS = 5 * 60000;
const OPENAI = "https://auth.openai.com", OPENAI_TOKEN = OPENAI + "/api/accounts/oauth/token", OPENAI_API = "https://api.openai.com/v1", NEW_CLIENT = "dynamic_agent_client";
const OPENAI_SCOPES = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct", PLAN_SCOPE = "chatgpt.tokens.use.direct";
const DEAD_REFRESH = ["invalid_grant", "invalid_refresh_token", "token_expired", "refresh_token_expired", "refresh_token_invalidated", "refresh_token_reused"];
const OLLAMA = "http://127.0.0.1:11434";
const NAMES = { chatgpt: "ChatGPT", openrouter: "OpenRouter", ollama: "Ollama on this PC", claude: "Claude" };

const b64url = b => Buffer.from(b).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fail = (msg, code) => Object.assign(new Error(msg), { say: msg, code: code || "" });
const pkce = () => { const verifier = b64url(crypto.randomBytes(48)); return { verifier, challenge: b64url(crypto.createHash("sha256").update(verifier).digest()) }; };

/* The browser comes back to a one-time address on this PC. check() reads the answer; whatever it throws is what the user is told. */
function browserSignIn({ open, path: at, address, check, signal, timeoutMs = SIGN_IN_MS }) {
  return new Promise((resolve, reject) => {
    let done = false, redirect = "";
    const finish = (err, v) => { if (done) return; done = true; clearTimeout(timer); server.close(); if (err) reject(err); else resolve(v); };
    const server = http.createServer((req, res) => {
      let u; try { u = new URL(req.url, redirect); } catch (e) { res.writeHead(400); res.end(); return; }
      if (u.pathname !== at) { res.writeHead(404); res.end(); return; }
      let v = null, err = null; try { v = check(u.searchParams); } catch (e) { err = e; }
      if (err && err.code === "not-ours") { res.writeHead(400); res.end(); return; }      // someone else's request: keep waiting for the real one
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", Connection: "close" });
      res.end(`<!doctype html><meta charset="utf-8"><title>SpotLootWin</title><body style="font:16px system-ui;background:#0e1116;color:#e9edf2;display:grid;place-items:center;height:90vh"><p>${err ? "That did not finish. Go back to SpotLootWin and try again." : "Done. You can close this tab and go back to SpotLootWin."}</p>`);
      finish(err, { ...v, redirect });
    });
    const timer = setTimeout(() => finish(fail("The sign-in was not finished in time")), timeoutMs);
    if (signal) signal.addEventListener("abort", () => finish(fail("Cancelled", "cancelled")), { once: true });
    server.on("error", finish);
    server.listen(0, "127.0.0.1", () => { redirect = "http://127.0.0.1:" + server.address().port + at; Promise.resolve().then(() => open(address(redirect))).catch(finish); });
  });
}

/* The first {...} in an answer: small models like to wrap it in words or code fences. */
function readJson(text) {
  const t = String(text || "");
  for (let i = t.indexOf("{"); i >= 0; i = t.indexOf("{", i + 1)) {
    for (let j = t.indexOf("}", i); j >= 0; j = t.indexOf("}", j + 1)) { try { const v = JSON.parse(t.slice(i, j + 1)); if (v && typeof v === "object") return v; } catch (e) {} }
  }
  throw fail("The AI's answer could not be read", "unreadable");
}

/* OpenAI answers as a stream of events; only "response.completed" means it worked. */
function readEvents(text) {
  let out = "", ok = false;
  for (const block of String(text).split(/\r?\n\r?\n/)) {
    const data = block.split(/\r?\n/).filter(l => l.startsWith("data:")).map(l => l.slice(5).trim()).join("\n");
    if (!data || data === "[DONE]") continue;
    let e; try { e = JSON.parse(data); } catch (x) { continue; }
    if (e.type === "response.output_text.delta") out += e.delta || "";
    else if (e.type === "response.completed") ok = true;
    else if (e.type === "response.failed" || e.type === "response.incomplete" || e.type === "error") throw openAiError(((e.response || {}).error || e.error || e).code, 0);
  }
  if (!ok) throw fail("ChatGPT did not finish its answer");
  return out;
}
function openAiError(code, status) {
  code = String(code || "");
  if (code === "subscription_sharing_usage_limit_exceeded") return fail("Your ChatGPT plan's limit is reached for now", "limit");
  if (code === "subscription_sharing_user_not_eligible") return fail("Your ChatGPT account cannot be used in other apps", "plan");
  if (code === "subscription_sharing_invalid_user" || status === 401) return fail("ChatGPT needs you to sign in again", "sign-in");
  return fail("ChatGPT did not answer" + (status ? " (" + status + ")" : ""), code);
}

/**
 * @param {object} o
 * @param {string} o.dir                          the app's own folder
 * @param {(url: string) => any} o.open           opens the system browser
 * @param {typeof fetch} [o.fetch]
 * @param {boolean} [o.canProtect]                the system can encrypt
 * @param {(s: string) => string} [o.protect]
 * @param {(s: string) => string} [o.unprotect]
 * @param {(state: object) => void} [o.push]      tell the page
 * @param {() => number} [o.now]
 */
function createAi(o) {
  const get = o.fetch || fetch, now = o.now || Date.now, file = path.join(o.dir, "ai.json");
  // host: this PC's name for OpenAI, a random number. clients: the number OpenAI gave this app for each account. Neither is a secret.
  let data = { kind: "", model: "", models: [], who: "", seen: false, host: "", client: "", day: "", asked: 0 }, secret = null, error = "", signing = "", abort = null, refreshing = null;
  try {
    const saved = JSON.parse(fs.readFileSync(file, "utf8")); data = { ...data, ...saved.data };
    if (saved.secret && o.canProtect) secret = JSON.parse(o.unprotect(saved.secret));
  } catch (e) { secret = null; }
  if (data.kind && data.kind !== "ollama" && !secret) data.kind = "";
  const save = () => { try {
    fs.mkdirSync(o.dir, { recursive: true });
    const keep = secret && o.canProtect ? o.protect(JSON.stringify(secret)) : "";
    fs.writeFileSync(file + ".new", JSON.stringify({ data, secret: keep }), { mode: 0o600 }); fs.renameSync(file + ".new", file);
  } catch (e) {} };
  const state = () => ({ kind: data.kind, name: NAMES[data.kind] || "", who: data.who, model: data.model, models: data.models.map(m => ({ ...m })), seen: data.seen, error, signing, keeps: !!o.canProtect, left: Math.max(0, PER_DAY - (data.day === today() ? data.asked : 0)), perDay: PER_DAY });
  const today = () => new Date(now()).toISOString().slice(0, 10);
  const tell = () => { if (o.push) try { o.push(state()); } catch (e) {} };

  async function ask(url, init = {}, ms = ANSWER_MS) {
    try { return await get(url, { ...init, signal: AbortSignal.timeout(ms) }); }
    catch (e) { throw fail(e && e.name === "TimeoutError" ? "The AI took too long to answer" : "No connection to the AI", "offline"); }
  }
  const post = (url, body, headers = {}, ms) => ask(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) }, ms);
  const json = async r => { try { return await r.json(); } catch (e) { return {}; } };

  /* ---------- ChatGPT ---------- */
  const openAiForm = async form => {
    const r = await ask(OPENAI_TOKEN, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form).toString() }), j = await json(r);
    if (!r.ok) { const code = typeof j.error === "string" ? j.error : j.error && j.error.code; throw fail("ChatGPT's sign-in answered " + r.status, String(code || "")); }
    return j;
  };
  const openAiFacts = async () => { const r = await ask(OPENAI + "/.well-known/openid-configuration"); if (!r.ok) throw fail("ChatGPT's sign-in did not answer"); return json(r); };
  async function readIdToken(token, client, nonce) {
    const bad = () => fail("ChatGPT's sign-in could not be checked");
    const [h, p, s] = String(token || "").split("."); let head, body;
    try { head = JSON.parse(Buffer.from(h, "base64url")); body = JSON.parse(Buffer.from(p, "base64url")); } catch (e) { throw bad(); }
    const facts = await openAiFacts(), keys = /^https:\/\/([a-z0-9-]+\.)*openai\.com\//.test(String(facts.jwks_uri)) ? (await json(await ask(facts.jwks_uri))).keys || [] : [];
    const jwk = keys.find(k => k.kid === head.kid); if (!jwk) throw bad();
    const key = crypto.createPublicKey({ key: jwk, format: "jwk" }), said = Buffer.from(h + "." + p), sig = Buffer.from(s || "", "base64url");
    const ok = head.alg === "RS256" && key.asymmetricKeyType === "rsa" ? crypto.verify("sha256", said, key, sig)
      : head.alg === "ES256" && key.asymmetricKeyType === "ec" ? crypto.verify("sha256", said, { key, dsaEncoding: "ieee-p1363" }, sig) : false;
    const aud = [].concat(body.aud || []);
    if (!ok || body.iss !== OPENAI || !aud.includes(client) || !(body.exp * 1000 > now() - 60000) || body.nonce !== nonce || !body.sub) throw bad();
    return body;
  }
  const tokens = (t, was = {}) => ({ ...was, access: t.access_token, refresh: t.refresh_token || was.refresh, until: now() + (Number(t.expires_in) || 3600) * 1000 });
  async function connectChatGpt(signal) {
    if (!data.host) { data.host = "urn:uuid:" + crypto.randomUUID(); save(); }
    const { verifier, challenge } = pkce(), state = b64url(crypto.randomBytes(16)), nonce = b64url(crypto.randomBytes(16)), had = data.client;
    let back;
    try {
      back = await browserSignIn({ open: o.open, path: "/auth/callback", signal,
        address: redirect_uri => OPENAI + "/api/accounts/authorize?" + new URLSearchParams({ client_id: had || NEW_CLIENT, ...(had ? {} : { agent_name_hint: APP }), ext_agent_host_id: data.host, response_type: "code", redirect_uri, scope: OPENAI_SCOPES, resource: OPENAI_API, state, nonce, code_challenge_method: "S256", code_challenge: challenge }),
        check: q => {
          if (q.get("state") !== state) throw fail("", "not-ours");
          if (q.get("error")) throw fail(q.get("error") === "access_denied" ? "ChatGPT was not connected" : "ChatGPT's sign-in did not finish", q.get("error"));
          const client = q.get("client_id") || had;
          if (!q.get("code") || !client || client === NEW_CLIENT || (had && client !== had)) throw fail("ChatGPT's sign-in did not finish", "client");
          return { code: q.get("code"), client };
        } });
      const t = await openAiForm({ grant_type: "authorization_code", client_id: back.client, code: back.code, code_verifier: verifier, redirect_uri: back.redirect, resource: OPENAI_API });
      const me = await readIdToken(t.id_token, back.client, nonce);
      if (!String(t.scope || "").split(/\s+/).includes(PLAN_SCOPE)) throw fail("ChatGPT did not allow SpotLootWin to use your plan", "plan");
      data.client = back.client;
      return { secret: tokens(t, { client: back.client }), who: String(me.email || me.name || "").slice(0, 120) };
    } catch (e) {
      // The number OpenAI gave this app belongs to one account. Another account, or a removed app, needs a new one: the next try asks for it.
      if (had && !["cancelled", "access_denied", "offline"].includes(e.code)) { data.client = ""; save(); }
      throw e;
    }
  }
  /* One renewal at a time: each one replaces the token the next one needs. */
  function openAiAccess() {
    if (secret.until - now() > 2 * 60000) return Promise.resolve(secret.access);
    if (!refreshing) { const mine = secret; refreshing = openAiForm({ grant_type: "refresh_token", client_id: mine.client, refresh_token: mine.refresh, resource: OPENAI_API })
      .then(t => { const next = tokens(t, mine); if (secret === mine) { secret = next; save(); } return next.access; }, e => { throw DEAD_REFRESH.includes(e.code) ? fail("ChatGPT needs you to sign in again", "sign-in") : e; })
      .finally(() => { refreshing = null; }); }
    return refreshing;
  }
  async function openAiModels() {
    const r = await ask(OPENAI_API + "/models", { headers: { Authorization: "Bearer " + await openAiAccess() } }), j = await json(r);
    if (!r.ok) throw openAiError(j.error && j.error.code, r.status);
    return (Array.isArray(j.models) ? j.models : []).filter(m => m && m.visibility === "list" && typeof m.slug === "string").map(m => ({ id: m.slug, name: String(m.display_name || m.slug) }));
  }
  async function askChatGpt(system, user) {
    const r = await ask(OPENAI_API + "/responses", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + await openAiAccess() },
      body: JSON.stringify({ model: data.model, instructions: system, input: [{ role: "user", content: user }], store: false, stream: true }) });
    if (!r.ok) { const j = await json(r); throw openAiError(j.error && j.error.code, r.status); }
    let text; try { text = await r.text(); } catch (e) { throw fail("The AI took too long to answer", "offline"); }
    return readEvents(text);
  }
  async function leaveChatGpt(was) {
    try { const end = (await openAiFacts()).revocation_endpoint;
      if (/^https:\/\/([a-z0-9-]+\.)*openai\.com\//.test(String(end))) return (await ask(end, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: was.refresh, token_type_hint: "refresh_token", client_id: was.client }).toString() })).ok;
    } catch (e) {} return false;
  }

  /* ---------- OpenRouter, Claude, Ollama ---------- */
  async function connectOpenRouter(signal) {
    const { verifier, challenge } = pkce(), state = b64url(crypto.randomBytes(16));
    const back = await browserSignIn({ open: o.open, path: "/openrouter", signal,
      address: cb => "https://openrouter.ai/auth?" + new URLSearchParams({ callback_url: cb, code_challenge: challenge, code_challenge_method: "S256", key_label: APP, state }),
      check: q => { if (q.get("error")) throw fail("OpenRouter was not connected"); if (q.get("state") !== state || !q.get("code")) throw fail("", "not-ours"); return { code: q.get("code") }; } });
    const r = await post("https://openrouter.ai/api/v1/auth/keys", { code: back.code, code_verifier: verifier, code_challenge_method: "S256" }), j = await json(r);
    if (!r.ok || typeof j.key !== "string") throw fail("OpenRouter's sign-in did not finish");
    return { secret: { key: j.key } };
  }
  async function askOpenRouter(system, user) {
    const r = await post("https://openrouter.ai/api/v1/chat/completions", { model: data.model, messages: [{ role: "system", content: system }, { role: "user", content: user }] }, { Authorization: "Bearer " + secret.key }), j = await json(r);
    if (r.status === 401) throw fail("OpenRouter needs you to connect again", "sign-in");
    if (r.status === 429) throw fail("OpenRouter's free limit is reached for now", "limit");
    if (!r.ok || j.error) throw fail("OpenRouter did not answer (" + ((j.error && j.error.code) || r.status) + ")");
    return ((j.choices || [])[0] || { message: {} }).message.content;
  }
  async function askClaude(system, user) {
    const r = await post("https://api.anthropic.com/v1/messages", { model: data.model, max_tokens: 4000, output_config: { effort: "low" }, system, messages: [{ role: "user", content: user }] }, { "x-api-key": secret.key, "anthropic-version": "2026-10-21" }), j = await json(r);
    if (r.status === 401 || r.status === 403) throw fail("Claude did not accept this key", "sign-in");
    if (r.status === 429) throw fail("Claude's limit is reached for now", "limit");
    if (!r.ok) throw fail(/credit balance/i.test(String((j.error || {}).message)) ? "Your Claude API account has no credit" : "Claude did not answer (" + r.status + ")");
    if (j.stop_reason !== "end_turn") throw fail("Claude did not finish its answer", "unreadable");
    return (j.content || []).filter(c => c && c.type === "text").map(c => c.text).join("");
  }
  async function ollamaModels() {
    let r; try { r = await ask(OLLAMA + "/api/tags", {}, 5000); } catch (e) { throw fail("Ollama is not running on this PC", "offline"); }
    return ((await json(r)).models || []).filter(m => m && typeof m.name === "string" && !/embed/i.test(m.name)).map(m => ({ id: m.name, name: m.name }));
  }
  async function askOllama(system, user, schema) {
    const r = await post(OLLAMA + "/api/chat", { model: data.model, stream: false, ...(schema ? { format: schema } : {}), options: { num_ctx: 8192 }, messages: [{ role: "system", content: system }, { role: "user", content: user }] }, {}, LOCAL_MS), j = await json(r);
    if (!r.ok) throw fail("Ollama did not answer: " + String(j.error || r.status).slice(0, 100));
    return (j.message || {}).content;
  }
  const ASK = { chatgpt: askChatGpt, openrouter: askOpenRouter, claude: askClaude, ollama: askOllama };

  /* One question, one JSON answer. Counts against the day's limit; the page sees a failure the user can do something about. */
  async function choose(system, user, schema) {
    if (!data.kind) throw fail("No AI is connected", "off");
    const day = today(); if (data.day !== day) { data.day = day; data.asked = 0; }
    if (data.asked >= PER_DAY) throw fail("Your AI has been asked " + PER_DAY + " times today, which is SpotLootWin's own limit", "day");
    data.asked++; save();
    const kind = data.kind;
    try { const v = readJson(await ASK[kind](system, user, schema)); if (kind === data.kind) error = ""; return v; }
    catch (e) { if (kind === data.kind && e.code !== "unreadable") error = e.say || "The AI did not answer"; throw e; }
    finally { tell(); }
  }
  async function test() {
    if (!data.kind) return state();
    const word = "loot" + crypto.randomInt(1000, 9999);
    const schema = { type: "object", properties: { word: { type: "string" } }, required: ["word"] };
    try { const v = await choose('Answer with JSON only, in the form {"word":"..."}.', "The word is " + word + ". Repeat it.", schema); if (v.word !== word) throw fail("The AI answered, but not with what was asked"); }
    catch (e) { error = e.say || "The AI did not answer"; }
    tell(); return state();
  }

  async function connect(kind, key) {
    if (!Object.hasOwn(ASK, kind)) return state();
    if (abort) abort.abort();
    const mine = abort = new AbortController(); signing = kind; error = ""; tell();
    try {
      let got = { secret: null }, models = [];
      if (kind === "chatgpt") got = await connectChatGpt(mine.signal);
      else if (kind === "openrouter") { got = await connectOpenRouter(mine.signal); models = [{ id: "openrouter/free", name: "A free model" }]; }
      else if (kind === "claude") { key = String(key || "").trim(); if (!/^sk-ant-[\w-]{20,300}$/.test(key)) throw fail("That is not a Claude API key. It starts with sk-ant-"); got = { secret: { key } }; models = [{ id: "claude-opus-5-6", name: "Claude Opus 5.6" }]; }
      else { models = await ollamaModels(); if (!models.length) throw fail("Ollama has no model yet. Get one in Ollama first"); }
      if (mine.signal.aborted) throw fail("", "cancelled");
      const before = { kind: data.kind, model: data.model, models: data.models, who: data.who, seen: data.seen, secret };
      secret = got.secret;
      Object.assign(data, { kind, who: got.who || "", models, model: (models[0] || {}).id || "", seen: false });
      try {
        if (kind === "chatgpt") { data.models = await openAiModels(); if (!data.models.length) throw fail("ChatGPT offered no model for your plan", "plan"); data.model = data.models[0].id; }
      } catch (e) { const { secret: old, ...rest } = before; secret = old; Object.assign(data, rest); throw e; }
      save(); signing = ""; abort = null;
      if (before.kind === "chatgpt" && kind !== "chatgpt" && before.secret) leaveChatGpt(before.secret).catch(() => {});   // the old sign-in is not left open
      return await test();
    } catch (e) { if (abort === mine) { signing = ""; abort = null; error = e.code === "cancelled" ? "" : e.say || "That did not work"; save(); tell(); } return state(); }
  }
  function cancel() { if (abort) abort.abort(); return state(); }
  async function disconnect() {
    if (abort) abort.abort();
    const was = secret, kind = data.kind; secret = null; error = "";
    Object.assign(data, { kind: "", who: "", model: "", models: [], seen: false }); save(); tell();
    if (kind === "chatgpt" && was && !(await leaveChatGpt(was))) { error = "Signed out here. OpenAI did not confirm it: you can also remove SpotLootWin in ChatGPT's settings"; tell(); }
    return state();
  }
  function model(id) { if (data.models.some(m => m.id === id)) { data.model = id; save(); tell(); } return state(); }
  function seen() { data.seen = true; save(); tell(); return state(); }
  return { state, connect, cancel, disconnect, test, model, seen, choose, ready: () => !!data.kind };
}

module.exports = { createAi, readJson, readEvents, PER_DAY };
