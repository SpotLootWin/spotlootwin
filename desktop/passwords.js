// Saved store sign-ins, filled in for the user the way Chrome's password manager fills them in Chrome.
//
// The app's sign-in windows are its own browser, which Chrome's password manager cannot reach. So, if the user turns
// it on, the app keeps the store sign-ins typed into its own sign-in windows and fills them in next time:
//  - it is OFF until the user turns it on ("Remember store passwords" in the tray menu); turning it off forgets them;
//  - only a sign-in typed into a SpotLootWin sign-in window on a game store's own site is ever offered for saving;
//  - Windows Hello (PIN, fingerprint or face) is asked before a saved password is filled into a sign-in window;
//  - each password is encrypted by Windows for this Windows account (Electron safeStorage, which is DPAPI on Windows),
//    nothing is kept when that is not available, nothing leaves the PC, and a page gets only its own site's sign-in.
"use strict";
const fs = require("node:fs");
const path = require("node:path");

/* The sites the stores sign in on (their own pages and the sign-in services they send people to). A sign-in typed on
   any other site is never offered for saving. */
const STORE_SITES = ["epicgames.com", "gog.com", "steampowered.com", "steamcommunity.com", "itch.io", "indiegala.com",
  "onstove.com", "amazon.com", "ubisoft.com", "ubi.com", "ea.com", "meta.com", "oculus.com", "playstation.com", "sony.com",
  "sonyentertainmentnetwork.com", "xbox.com", "live.com", "microsoft.com", "microsoftonline.com", "humblebundle.com",
  "fanatical.com", "alienwarearena.com", "legacygames.com", "battle.net", "blizzard.com", "rockstargames.com"];
const SECOND = new Set(["co", "com", "net", "org", "ac", "gov", "edu"]);   // amazon.co.uk, amazon.com.au
const HELLO_FOR = 2 * 60000;          // one Windows Hello check covers one sign-in window for two minutes (Epic's two steps)

/* The site a host belongs to: login.gog.com and www.gog.com are both gog.com. */
function siteOf(host) {
  const parts = String(host || "").toLowerCase().replace(/\.$/, "").split(".").filter(Boolean);
  if (parts.length < 2 || parts.every(p => /^\d+$/.test(p))) return "";
  const n = parts.length >= 3 && SECOND.has(parts[parts.length - 2]) && parts[parts.length - 1].length === 2 ? 3 : 2;
  return parts.slice(-n).join(".");
}
/* amazon.co.uk counts as a store site like amazon.com, but its sign-in is kept and filled only on amazon.co.uk itself. */
const isStoreSite = site => !!site && STORE_SITES.some(s => site === s || /^amazon\./.test(site) && s === "amazon.com");
function siteOfUrl(url) { try { const u = new URL(url); return u.protocol === "https:" ? siteOf(u.hostname) : ""; } catch (e) { return ""; } }

/**
 * The saved sign-ins. crypto: { available(): Promise<boolean>, encrypt(text): Promise<string>, decrypt(b64): Promise<string> }
 * File shape: { v: 2, on: bool, logins: [{ site, username, secret, used }], never: [site] }
 */
function createVault(file, crypto) {
  let data = { v: 2, on: false, logins: [], never: [] };
  try { const d = JSON.parse(fs.readFileSync(file, "utf8")); if (d && Array.isArray(d.logins)) data = { ...data, ...d, on: d.on === true }; } catch (e) {}
  const write = () => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file + ".new", JSON.stringify(data)); fs.renameSync(file + ".new", file); };
  const same = (a, b) => String(a || "").toLowerCase() === String(b || "").toLowerCase();
  const vault = {
    isOn: () => data.on === true,
    /* Turning it off forgets every saved sign-in. */
    setOn(v) { data.on = !!v; if (!data.on) { data.logins = []; data.never = []; } write(); },
    count: () => data.logins.length,
    sites: () => [...new Set(data.logins.map(l => l.site))].sort(),
    has: site => data.logins.some(l => l.site === site),
    isNever: site => data.never.includes(site),
    never(site) { if (site && !data.never.includes(site)) { data.never.push(site); write(); } },
    /* The sign-ins for one site, newest used first, passwords decrypted. Nothing while it is off. */
    async forSite(site) {
      if (!vault.isOn()) return [];
      const list = data.logins.filter(l => l.site === site).sort((a, b) => (b.used || 0) - (a.used || 0));
      const out = [];
      for (const l of list) { try { out.push({ site: l.site, username: l.username, password: await crypto.decrypt(l.secret) }); } catch (e) {} }
      return out;
    },
    /* What saving would do: "same" (nothing), "update" (new password for a known user) or "new". */
    async compare(site, username, password) {
      const known = (await vault.forSite(site)).find(l => same(l.username, username));
      return !known ? "new" : known.password === password ? "same" : "update";
    },
    async save(site, username, password) {
      if (!vault.isOn() || !isStoreSite(site) || !password || !(await crypto.available())) return false;
      const secret = await crypto.encrypt(password);
      const old = data.logins.find(l => l.site === site && same(l.username, username));
      if (old) Object.assign(old, { username, secret, used: Date.now() });
      else data.logins.push({ site, username, secret, used: Date.now() });
      data.never = data.never.filter(s => s !== site);
      write(); return true;
    },
    used(site, username) { const l = data.logins.find(x => x.site === site && same(x.username, username)); if (l) { l.used = Date.now(); write(); } },
    forgetAll() { data.logins = []; data.never = []; write(); },
    _data: () => data,
  };
  return vault;
}

/* Electron's safeStorage behind the vault's crypto shape (the async calls where this Electron has them). */
function electronCrypto(safeStorage) {
  const asyncOk = typeof safeStorage.encryptStringAsync === "function";
  return {
    async available() { try { return asyncOk && safeStorage.isAsyncEncryptionAvailable ? await safeStorage.isAsyncEncryptionAvailable() : safeStorage.isEncryptionAvailable(); } catch (e) { return false; } },
    async encrypt(text) { return (asyncOk ? await safeStorage.encryptStringAsync(text) : safeStorage.encryptString(text)).toString("base64"); },
    async decrypt(b64) { const buf = Buffer.from(b64, "base64"); return asyncOk ? (await safeStorage.decryptStringAsync(buf)).result : safeStorage.decryptString(buf); },
  };
}

/* Windows Hello through Windows' own UserConsentVerifier, asked from Windows PowerShell (no extra native module).
   The message comes in through an environment variable, so nothing in it is ever read as a command. */
const HELLO_PS = `$ErrorActionPreference = 'Stop'
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $null = [Windows.Security.Credentials.UI.UserConsentVerifier, Windows.Security.Credentials.UI, ContentType = WindowsRuntime]
  $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' } | Select-Object -First 1
  function Await($op, [Type]$t) { $task = $asTask.MakeGenericMethod($t).Invoke($null, @($op)); $null = $task.Wait(-1); $task.Result }
  $a = Await ([Windows.Security.Credentials.UI.UserConsentVerifier]::CheckAvailabilityAsync()) ([Windows.Security.Credentials.UI.UserConsentVerifierAvailability])
  if ("$a" -ne 'Available') { Write-Output "hello:unavailable:$a"; exit 0 }
  $r = Await ([Windows.Security.Credentials.UI.UserConsentVerifier]::RequestVerificationAsync($env:SLW_HELLO_MESSAGE)) ([Windows.Security.Credentials.UI.UserConsentVerificationResult])
  Write-Output "hello:result:$r"
} catch { Write-Output "hello:error" }`;

/* Read the helper's answer: "ok", "unavailable" (no PIN or Hello set up, or turned off by policy) or "no". */
function helloAnswer(out) {
  const m = String(out || "").match(/hello:(result|unavailable|error):?(\w*)/);
  if (!m) return "no";
  if (m[1] === "result") return m[2] === "Verified" ? "ok" : "no";
  return m[1] === "unavailable" ? "unavailable" : "no";
}

/** Ask Windows Hello. run(file, args, env) resolves to the program's output. */
function createHello(run, env = process.env) {
  const ps = path.join(env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const encoded = Buffer.from(HELLO_PS, "utf16le").toString("base64");
  return async message => {
    try { return helloAnswer(await run(ps, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded], { ...env, SLW_HELLO_MESSAGE: String(message).slice(0, 200) })); }
    catch (e) { return "no"; }
  };
}

/**
 * The main-process side: answers the sign-in windows' asks for a saved sign-in (after Windows Hello), and offers to
 * save what was typed, only while "Remember store passwords" is on.
 * @param {object} o
 * @param {object} o.ipcMain
 * @param {object} o.dialog
 * @param {object} o.vault           from createVault
 * @param {(wc) => boolean} o.isSignIn   true only for a webContents that is a visible SpotLootWin sign-in window
 * @param {(message: string) => Promise<"ok"|"no"|"unavailable">} o.hello   Windows Hello
 */
function attachAutofill(o) {
  const { ipcMain, dialog, vault } = o;
  const typed = new Map();          // webContents id -> { site, username, password }
  const checked = new Map();        // webContents id -> { ok, at }: this window's Windows Hello answer
  const waiting = new Map();        // webContents id -> the Windows Hello question in progress
  let toldNoHello = 0;

  /* The site of the frame that asks, from Electron's own record of it, never from what the page says. */
  const askerSite = e => {
    if (!e || !e.sender || !o.isSignIn(e.sender)) return "";
    const f = e.senderFrame; return siteOfUrl(f && f.url);
  };

  /* One Windows Hello check per sign-in window; asked once even when several frames ask together. */
  async function helloFor(wc, site) {
    const c = checked.get(wc.id);
    if (c && (!c.ok || Date.now() - c.at < HELLO_FOR)) return c.ok;
    if (!waiting.has(wc.id)) {
      waiting.set(wc.id, (async () => {
        const r = await o.hello(`SpotLootWin wants to fill in your saved password for ${site}.`);
        if (r === "unavailable" && Date.now() - toldNoHello > 10 * 60000) {
          toldNoHello = Date.now();
          dialog.showMessageBox({ type: "info", title: "SpotLootWin", message: "Set up a Windows Hello PIN to fill saved passwords",
            detail: "SpotLootWin asks Windows Hello (PIN, fingerprint or face) before it fills in a saved password, and Windows Hello is not set up on this PC. Set it up in Windows Settings > Accounts > Sign-in options, or type the password yourself.",
            buttons: ["OK"], noLink: true }).catch(() => {});
        }
        const ok = r === "ok";
        checked.set(wc.id, { ok, at: Date.now() });
        if (!wc.__slwHello) { wc.__slwHello = true; wc.once("destroyed", () => { checked.delete(wc.id); waiting.delete(wc.id); }); }
        return ok;
      })().finally(() => waiting.delete(wc.id)));
    }
    return waiting.get(wc.id);
  }

  // Answers: { off: true } (the feature is off: the page keeps typed passwords to itself), null (nothing saved here,
  // ask again later), { stop: true } (Windows Hello said no: do not fill on this page), or the sign-in.
  ipcMain.handle("signin:fill", async e => {
    const site = askerSite(e); if (!site) return null;
    if (!vault.isOn()) return { off: true };
    const list = await vault.forSite(site);
    if (!list.length) return null;
    if (!(await helloFor(e.sender, site))) return { stop: true };
    const t = typed.get(e.sender.id);
    const pick = (t && t.username && list.find(l => l.username.toLowerCase() === t.username.toLowerCase())) || list[0];
    vault.used(site, pick.username);
    return { username: pick.username, password: pick.password };
  });

  ipcMain.on("signin:typed", (e, m) => {
    const site = askerSite(e); if (!site || !vault.isOn() || !isStoreSite(site) || !m || typeof m !== "object") return;
    const username = typeof m.username === "string" ? m.username.trim().slice(0, 200) : "";
    const password = typeof m.password === "string" ? m.password.slice(0, 500) : "";
    const id = e.sender.id, was = typed.get(id) || {};
    // A store that asks for the email first and the password on the next page (Epic) sends them one at a time.
    const next = was.site === site ? { ...was } : { site };
    if (username) next.username = username;
    if (password) next.password = password;
    typed.set(id, next);
    if (!e.sender.__slwWatched) { e.sender.__slwWatched = true; e.sender.once("destroyed", () => offerSave(id)); }
  });

  /* When the sign-in window closes: offer to keep what was typed in it, as Chrome does after a sign-in. */
  async function offerSave(id) {
    const t = typed.get(id); typed.delete(id);
    if (!vault.isOn() || !t || !t.password || !t.site || vault.isNever(t.site)) return;
    const what = await vault.compare(t.site, t.username, t.password);
    if (what === "same") return;
    const r = await dialog.showMessageBox({ type: "question", title: "SpotLootWin",
      message: what === "update" ? `Update the saved password for ${t.site}?` : `Save this sign-in for ${t.site}?`,
      detail: (t.username ? t.username + "\n\n" : "") + "SpotLootWin will fill it in next time, after a Windows Hello check. It stays on this PC, encrypted by Windows for your Windows account, and is only ever filled into " + t.site + "'s own page.",
      buttons: [what === "update" ? "Update" : "Save", "Not now", "Never for this site"], defaultId: 0, cancelId: 1, noLink: true }).catch(() => ({ response: 1 }));
    if (r.response === 0) await vault.save(t.site, t.username, t.password);
    else if (r.response === 2) vault.never(t.site);
  }

  return { _typed: typed, _checked: checked, _offerSave: offerSave };
}

module.exports = { STORE_SITES, siteOf, siteOfUrl, isStoreSite, createVault, electronCrypto, createHello, helloAnswer, attachAutofill, HELLO_PS };
