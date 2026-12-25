// One account for the PC and the phone: the PC side of the shared account file (see docs/PHONE-APP.md).
//
// The file (spotlootwin-account.json) lives in the user's own Google Drive, in the hidden app folder: scope
// drive.appdata lets SpotLootWin see that one folder and nothing else in the Drive. There is no SpotLootWin server.
// Each app keeps its own copy and works from it alone; a sync merges the Drive copy in when Google can be reached.
// Merging is per entry, newest change wins, and matches android/core (Account.kt) so both apps agree.
//
// Sign-in uses the system browser (Google refuses its sign-in inside app windows) with a one-time address on this
// PC (127.0.0.1) and PKCE, as Google asks of desktop apps. Only the refresh token is kept, encrypted by Windows.
"use strict";
const crypto = require("node:crypto");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const KIND = "spotlootwin-account";
const FILE_NAME = "spotlootwin-account.json";
const SCOPES = "https://www.googleapis.com/auth/drive.appdata openid email";
const AUTH = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN = "https://oauth2.googleapis.com/token";
const DRIVE = "https://www.googleapis.com/drive/v3/files";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";

/* ---------- the file and its merge (same rules as android/core/Account.kt) ---------- */

const empty = () => ({ v: 1, kind: KIND, claimed: {}, off: {}, devices: {}, needs: {} });

function readAccount(text) {
  const f = JSON.parse(text);
  if (!f || f.kind !== KIND) throw new Error("not a SpotLootWin account file");
  if (f.v !== 1) throw new Error("account file version " + f.v + " is newer than this app");
  return { v: 1, kind: KIND, claimed: obj(f.claimed), off: obj(f.off), devices: obj(f.devices), needs: obj(f.needs) };
}
const obj = x => x && typeof x === "object" && !Array.isArray(x) ? x : {};
const sorted = o => Object.fromEntries(Object.keys(o).sort().map(k => [k, o[k]]));

/* One game's entry, the newest change wins; a tie keeps the game, and the store's word beats "marked by you". */
function newer(a, b) {
  const au = a.u ?? a.at, bu = b.u ?? b.at;
  if (au !== bu) return au > bu ? a : b;
  if (!!a.gone !== !!b.gone) return a.gone ? b : a;
  return a.confirmed || !b.confirmed ? a : b;
}

function merge(a, b) {
  const pick = (x, y, f) => { const out = {}; for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) out[k] = !(k in x) ? y[k] : !(k in y) ? x[k] : f(x[k], y[k]); return sorted(out); };
  return {
    v: 1, kind: KIND,
    claimed: pick(a.claimed, b.claimed, newer),
    off: pick(a.off, b.off, (x, y) => x.u !== y.u ? (x.u > y.u ? x : y) : { v: !!(x.v && y.v), u: x.u }),
    devices: pick(a.devices, b.devices, (x, y) => x.seen >= y.seen ? x : y),
    // Games one device could not finish (a captcha, a sign-in), for whichever device the user is at; newest wins.
    needs: pick(obj(a.needs), obj(b.needs), (x, y) => x.u !== y.u ? (x.u > y.u ? x : y) : (x.done ? x : y)),
  };
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const liveIds = f => Object.keys(f.claimed).filter(k => !f.claimed[k].gone);

/* ---------- the page's marks <-> the account file ---------- */

/*
 * Folds what the page holds now into the account copy. [base] is what the page held after the last sync, which tells
 * "removed here" (in base, gone from the page) from "added elsewhere" (not in base, new in the file).
 * page: { claimed: {id: {t,s,p,c,at}}, off: {store: true}, owned: [ids the stores confirmed] }
 */
function fromPage(acct, page, base, now, device) {
  const out = { ...acct, claimed: { ...acct.claimed }, off: { ...acct.off }, needs: { ...obj(acct.needs) } };
  const was = new Set(base.claimed || []), mine = obj(page.claimed);
  for (const [id, m] of Object.entries(mine)) {
    const cur = out.claimed[id];
    if (cur && !cur.gone) continue;
    if (cur && cur.gone && was.has(id)) continue;               // taken back on another device since the last sync
    out.claimed[id] = { t: String(m.t || id), s: String(m.s || ""), p: Number(m.p) || 0, c: String(m.c || "€"), at: Number(m.at) || now, u: now, by: device };
  }
  for (const id of was) if (!(id in mine) && out.claimed[id] && !out.claimed[id].gone) out.claimed[id] = { ...out.claimed[id], gone: true, u: now, by: device };
  for (const id of Object.keys(mine)) { const n = out.needs[id]; if (n && !n.done) out.needs[id] = { ...n, done: true, u: now, by: device }; }
  for (const id of page.owned || []) { const c = out.claimed[id]; if (c && !c.gone && !c.confirmed) out.claimed[id] = { ...c, confirmed: true, u: now, by: device }; }
  const baseOff = obj(base.off), pageOff = obj(page.off);
  for (const s of new Set([...Object.keys(baseOff), ...Object.keys(pageOff)])) {
    const v = !!pageOff[s];
    if (v !== !!baseOff[s]) out.off[s] = { v, u: now };       // switched on the PC since the last sync
  }
  return out;
}

/* What the page should hold: the PC's marks.claimed and marks.off. */
function toPage(acct) {
  const claimed = {};
  for (const id of liveIds(acct)) { const c = acct.claimed[id]; claimed[id] = { t: c.t, s: c.s, p: c.p || 0, c: c.c || "€", at: c.at }; }
  const off = {};
  for (const [s, x] of Object.entries(acct.off)) if (x.v) off[s] = true;
  return { claimed, off, confirmed: liveIds(acct).filter(id => acct.claimed[id].confirmed) };
}

/* ---------- Google: sign-in, tokens, the Drive app folder ---------- */

const b64url = buf => Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function postForm(fetch, url, form) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form).toString() });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error("Google answered " + r.status + (j.error ? " " + j.error : "")); e.code = j.error; throw e; }
  return j;
}

function emailOf(idToken) {
  try { return JSON.parse(Buffer.from(String(idToken).split(".")[1], "base64").toString("utf8")).email || ""; } catch (e) { return ""; }
}

/* Opens Google's sign-in in the system browser and waits for the answer on a one-time address on this PC. */
function signIn({ client, open, fetch, timeoutMs = 5 * 60 * 1000 }) {
  const verifier = b64url(crypto.randomBytes(48)), state = b64url(crypto.randomBytes(16));
  const challenge = b64url(crypto.createHash("sha256").update(verifier).digest());
  return new Promise((resolve, reject) => {
    let done = false, redirect = "";
    const finish = (err, val) => { if (done) return; done = true; clearTimeout(timer); server.close(); err ? reject(err) : resolve(val); };
    const server = http.createServer((req, res) => {
      const u = new URL(req.url, redirect);
      if (u.pathname !== "/") { res.writeHead(404); res.end(); return; }
      const ok = u.searchParams.get("state") === state && u.searchParams.get("code");
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><meta charset="utf-8"><title>SpotLootWin</title><body style="font:16px system-ui;background:#0e1116;color:#e9edf2;display:grid;place-items:center;height:90vh"><p>${ok ? "Signed in. You can close this tab and go back to SpotLootWin." : "Sign-in did not finish. Go back to SpotLootWin and try again."}</p>`);
      if (!ok) return finish(new Error(u.searchParams.get("error") === "access_denied" ? "Google sign-in was cancelled" : "Google sign-in did not finish"));
      postForm(fetch, TOKEN, { code: u.searchParams.get("code"), client_id: client.client_id, client_secret: client.client_secret || "", redirect_uri: redirect, grant_type: "authorization_code", code_verifier: verifier })
        .then(t => t.refresh_token ? finish(null, { refresh: t.refresh_token, access: t.access_token, expires: Date.now() + (t.expires_in || 3000) * 1000, email: emailOf(t.id_token) }) : finish(new Error("Google gave no lasting sign-in")))
        .catch(finish);
    });
    const timer = setTimeout(() => finish(new Error("Google sign-in timed out")), timeoutMs);
    server.on("error", finish);
    server.listen(0, "127.0.0.1", () => {
      redirect = "http://127.0.0.1:" + server.address().port;
      const q = new URLSearchParams({ client_id: client.client_id, redirect_uri: redirect, response_type: "code", scope: SCOPES, code_challenge: challenge, code_challenge_method: "S256", state, access_type: "offline", prompt: "consent" });
      Promise.resolve(open(AUTH + "?" + q)).catch(finish);
    });
  });
}

function driveFolder({ token, fetch }) {
  const call = async (method, url, body, type) => {
    const headers = { Authorization: "Bearer " + await token() };
    if (type) headers["Content-Type"] = type;
    const r = await fetch(url, { method, headers, body });
    const text = await r.text();
    if (r.status === 401) { const e = new Error("Google sign-in needs renewing"); e.code = "auth"; throw e; }
    if (!r.ok) throw new Error("Google Drive answered " + r.status);
    return text;
  };
  const find = async () => {
    const q = encodeURIComponent(`name = '${FILE_NAME}' and trashed = false`);
    const j = JSON.parse(await call("GET", `${DRIVE}?spaces=appDataFolder&q=${q}&fields=files(id,version)&orderBy=modifiedTime%20desc`));
    return (j.files || [])[0] || null;
  };
  return {
    async read() { const f = await find(); return f ? { text: await call("GET", `${DRIVE}/${f.id}?alt=media`), id: f.id } : null; },
    async write(text, id) {
      id = id || (await find() || {}).id;
      if (id) return void await call("PATCH", `${UPLOAD}/${id}?uploadType=media`, text, "application/json");
      const boundary = "slw" + crypto.randomBytes(8).toString("hex");
      const meta = JSON.stringify({ name: FILE_NAME, parents: ["appDataFolder"], mimeType: "application/json" });
      await call("POST", `${UPLOAD}?uploadType=multipart`, `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n${text}\r\n--${boundary}--\r\n`, "multipart/related; boundary=" + boundary);
    },
  };
}

/* Pull, merge, push; writes only when the merge changed the Drive copy. */
async function syncWith(local, folder) {
  const remote = await folder.read();
  const theirs = remote ? readAccount(remote.text) : null;
  const merged = theirs ? merge(local, theirs) : local;
  if (!theirs || !same(merged, theirs)) await folder.write(JSON.stringify(merged), remote && remote.id);
  return merged;
}

/* ---------- the service the app's main process runs ---------- */

/*
 * createAccount({ dir, client, open, fetch, protect, unprotect, deviceName })
 *  - dir: the app's data folder; client: { client_id, client_secret } of a Google "Desktop app" OAuth client, or null
 *  - protect/unprotect: encrypt the refresh token (Electron's safeStorage on Windows)
 * ask(m) answers the page: m.op is status | sync | signin | signout.
 */
function createAccount({ dir, client, open, fetch = globalThis.fetch, protect = s => s, unprotect = s => s, deviceName = "PC", now = () => Date.now() }) {
  const file = path.join(dir, "account-sync.json");
  let st = { device: "", account: empty(), base: { claimed: [], off: {} }, token: "", email: "", syncedAt: 0, problem: "" };
  try { st = { ...st, ...JSON.parse(fs.readFileSync(file, "utf8")) }; st.account = readAccount(JSON.stringify(st.account)); } catch (e) { /* first run */ }
  if (!st.device) st.device = "pc-" + crypto.randomBytes(8).toString("hex");
  let access = { token: "", until: 0 }, busy = Promise.resolve();
  const save = () => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file + ".new", JSON.stringify(st)); fs.renameSync(file + ".new", file); };
  const configured = () => !!(client && client.client_id);
  const state = () => ({ configured: configured(), on: !!st.token, email: st.email, syncedAt: st.syncedAt, problem: st.problem,
    devices: Object.entries(st.account.devices).filter(([k]) => k !== st.device).map(([, d]) => ({ name: d.name, kind: d.kind, seen: d.seen })) });

  async function token() {
    if (access.token && access.until > now() + 60000) return access.token;
    try {
      const t = await postForm(fetch, TOKEN, { client_id: client.client_id, client_secret: client.client_secret || "", refresh_token: unprotect(st.token), grant_type: "refresh_token" });
      access = { token: t.access_token, until: now() + (t.expires_in || 3000) * 1000 };
      return access.token;
    } catch (e) {
      if (e.code === "invalid_grant") { st.token = ""; save(); const x = new Error("Google sign-in ended"); x.code = "auth"; throw x; }
      throw e;
    }
  }

  async function sync(page) {
    const t = now();
    let acct = st.account;
    if (page) acct = fromPage(acct, page, st.base, t, st.device);
    acct = { ...acct, devices: { ...acct.devices, [st.device]: { name: deviceName, kind: "pc", seen: t } } };
    try {
      acct = await syncWith(acct, driveFolder({ token, fetch }));
      st.syncedAt = t; st.problem = "";
    } catch (e) {
      st.problem = e.code === "auth" ? "Sign in to Google again to keep the PC and phone in step" : "Could not reach Google Drive; will try again";
    }
    st.account = acct;
    const view = toPage(acct);
    st.base = { claimed: Object.keys(view.claimed), off: view.off };
    save();
    return { state: state(), ...view };
  }

  /* Hand games to the phone: autopilot stopped at something only a person can do. Sent with the next sync, at once
     when signed in. items: [{ id, t, s, why }] */
  function handOver(items) {
    const t = now(); let changed = false;
    const needs = { ...obj(st.account.needs) };
    for (const x of Array.isArray(items) ? items.slice(0, 30) : []) {
      if (!x || typeof x.id !== "string" || (st.account.claimed[x.id] && !st.account.claimed[x.id].gone)) continue;
      const n = needs[x.id];
      if (n && !n.done && n.why === String(x.why || "")) continue;
      needs[x.id] = { t: String(x.t || x.id).slice(0, 200), s: String(x.s || "").slice(0, 60), why: String(x.why || "").slice(0, 120), u: t, by: st.device };
      changed = true;
    }
    // Forget finished hand-overs after a month, so the file stays small.
    for (const [k, n] of Object.entries(needs)) if (n.done && t - n.u > 30 * 864e5) { delete needs[k]; changed = true; }
    if (!changed) return Promise.resolve({ state: state() });
    st.account = { ...st.account, needs };
    save();
    return ask({ op: "sync" });
  }

  async function ask(m) {
    const op = m && m.op;
    const run = async () => {
      if (op === "signin") {
        if (!configured()) return { state: state() };
        try {
          const r = await signIn({ client, open, fetch });
          st.token = protect(r.refresh); st.email = r.email; st.problem = ""; access = { token: r.access, until: r.expires };
          // The page's marks become the starting point, as if they had always been synced.
          st.base = { claimed: [], off: {} };
          save();
        } catch (e) { st.problem = String(e.message || e); save(); return { state: state() }; }
        return sync(m.page);
      }
      if (op === "signout") { st.token = ""; st.email = ""; st.problem = ""; access = { token: "", until: 0 }; save(); return { state: state() }; }
      if (op === "sync" && st.token && configured()) return sync(m.page);
      return { state: state() };
    };
    const p = busy.then(run, run); busy = p.catch(() => {}); return p;
  }

  return { ask, handOver, state, _st: () => st };
}

module.exports = { createAccount, merge, readAccount, fromPage, toPage, signIn, driveFolder, syncWith, empty, FILE_NAME };
