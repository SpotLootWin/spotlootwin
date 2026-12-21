// Store sign-ins filled in for the user, the way Chrome's password manager fills them in Chrome.
//
// The app's sign-in windows are its own browser, which Chrome's password manager cannot reach. So the app keeps the
// store sign-ins itself and fills them into the store's own sign-in page:
//  - once, it can take them from Chrome: Chrome exports its passwords to a file (Password Manager > Settings > Export),
//    the app keeps only the game-store rows, and deletes the file again;
//  - after that, a sign-in typed into a SpotLootWin sign-in window can be saved, as Chrome offers to.
// What is kept: one file in the app's data folder, each password encrypted by Windows for this Windows account
// (Electron safeStorage, which is DPAPI on Windows). Nothing is kept when Windows encryption is not available, nothing
// leaves the PC, and a page gets only the sign-in for its own site.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

/* The sites the stores sign in on (their own pages and the sign-in services they send people to). A Chrome row for
   any other site is never kept. */
const STORE_SITES = ["epicgames.com", "gog.com", "steampowered.com", "steamcommunity.com", "itch.io", "indiegala.com",
  "onstove.com", "amazon.com", "ubisoft.com", "ubi.com", "ea.com", "meta.com", "oculus.com", "playstation.com", "sony.com",
  "sonyentertainmentnetwork.com", "xbox.com", "live.com", "microsoft.com", "microsoftonline.com", "humblebundle.com",
  "fanatical.com", "alienwarearena.com", "legacygames.com", "battle.net", "blizzard.com", "rockstargames.com"];
const SECOND = new Set(["co", "com", "net", "org", "ac", "gov", "edu"]);   // amazon.co.uk, amazon.com.au

/* The site a host belongs to: login.gog.com and www.gog.com are both gog.com. */
function siteOf(host) {
  const parts = String(host || "").toLowerCase().replace(/\.$/, "").split(".").filter(Boolean);
  if (parts.length < 2 || parts.every(p => /^\d+$/.test(p))) return "";
  const n = parts.length >= 3 && SECOND.has(parts[parts.length - 2]) && parts[parts.length - 1].length === 2 ? 3 : 2;
  return parts.slice(-n).join(".");
}
/* amazon.co.uk counts as amazon.com's family for keeping, but is filled only on amazon.co.uk itself. */
const isStoreSite = site => !!site && STORE_SITES.some(s => site === s || site.split(".")[0] === s.split(".")[0] && /^amazon\./.test(site));
function siteOfUrl(url) { try { const u = new URL(url); return u.protocol === "https:" ? siteOf(u.hostname) : ""; } catch (e) { return ""; } }

/* Chrome's export: name,url,username,password,note (older versions: no note). Quoted fields may hold commas, quotes
   and line breaks. */
function parseCsv(text) {
  const rows = []; let row = [], cell = "", q = false;
  const s = String(text || "").replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; continue; }
    if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && s[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(x => x !== ""));
}

/* The game-store sign-ins in a Chrome export, one per site and user name (the last row wins, as in Chrome). */
function storeRowsFromCsv(text) {
  const rows = parseCsv(text); if (!rows.length) return { rows: [], total: 0, ok: false };
  const head = rows[0].map(h => h.trim().toLowerCase());
  const col = n => head.indexOf(n);
  if (col("url") < 0 || col("password") < 0 || col("username") < 0) return { rows: [], total: 0, ok: false };
  const out = new Map();
  for (const r of rows.slice(1)) {
    const site = siteOfUrl(r[col("url")]), username = String(r[col("username")] || "").trim(), password = String(r[col("password")] || "");
    if (!isStoreSite(site) || !password) continue;
    out.set(site + "\n" + username.toLowerCase(), { site, username, password });
  }
  return { rows: [...out.values()], total: rows.length - 1, ok: true };
}

/**
 * The saved sign-ins. crypto: { available(): Promise<boolean>, encrypt(text): Promise<string>, decrypt(b64): Promise<string> }
 * File shape: { v: 1, logins: [{ site, username, secret, used, from }], never: [site], noImport: bool }
 */
function createVault(file, crypto) {
  let data = { v: 1, logins: [], never: [], noImport: false };
  try { const d = JSON.parse(fs.readFileSync(file, "utf8")); if (d && Array.isArray(d.logins)) data = { ...data, ...d }; } catch (e) {}
  const write = () => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file + ".new", JSON.stringify(data)); fs.renameSync(file + ".new", file); };
  const same = (a, b) => String(a || "").toLowerCase() === String(b || "").toLowerCase();
  const vault = {
    count: () => data.logins.length,
    sites: () => [...new Set(data.logins.map(l => l.site))].sort(),
    has: site => data.logins.some(l => l.site === site),
    isNever: site => data.never.includes(site),
    noImport: () => !!data.noImport,
    setNoImport(v) { data.noImport = !!v; write(); },
    never(site) { if (site && !data.never.includes(site)) { data.never.push(site); write(); } },
    /* The sign-ins for one site, newest used first, passwords decrypted. */
    async forSite(site) {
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
    async save(site, username, password, from = "typed") {
      if (!site || !password || !(await crypto.available())) return false;
      const secret = await crypto.encrypt(password);
      const old = data.logins.find(l => l.site === site && same(l.username, username));
      if (old) Object.assign(old, { username, secret, used: Date.now(), from });
      else data.logins.push({ site, username, secret, used: Date.now(), from });
      data.never = data.never.filter(s => s !== site);
      write(); return true;
    },
    used(site, username) { const l = data.logins.find(x => x.site === site && same(x.username, username)); if (l) { l.used = Date.now(); write(); } },
    async importRows(rows) {
      if (!(await crypto.available())) return { saved: 0, sites: [], error: "Windows could not encrypt the passwords on this PC, so none were kept." };
      let saved = 0;
      for (const r of rows) if (await vault.save(r.site, r.username, r.password, "chrome")) saved++;
      return { saved, sites: [...new Set(rows.map(r => r.site))].sort() };
    },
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

/* Where Chrome is, to open its password settings for the export. */
function chromePath(env = process.env, exists = fs.existsSync) {
  const roots = [env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA].filter(Boolean);
  for (const r of roots) { const p = path.join(r, "Google", "Chrome", "Application", "chrome.exe"); if (exists(p)) return p; }
  return "";
}

/* A Chrome export saved in the last 30 minutes in Downloads, Documents or the Desktop, newest first. */
function findExport(home = os.homedir(), since = Date.now() - 30 * 60000) {
  const found = [];
  for (const d of ["Downloads", "Documents", "Desktop", path.join("OneDrive", "Documents"), path.join("OneDrive", "Desktop")]) {
    const dir = path.join(home, d);
    let names = []; try { names = fs.readdirSync(dir); } catch (e) { continue; }
    for (const n of names) {
      if (!/^Chrome Passwords.*\.csv$/i.test(n)) continue;
      try { const st = fs.statSync(path.join(dir, n)); if (st.mtimeMs >= since) found.push({ file: path.join(dir, n), at: st.mtimeMs }); } catch (e) {}
    }
  }
  return found.sort((a, b) => b.at - a.at).map(f => f.file);
}

/* Read a Chrome export, keep its store rows, and delete the file (it holds every password in plain text). */
async function importFile(vault, file, { remove = true } = {}) {
  let text = "";
  try { text = fs.readFileSync(file, "utf8"); } catch (e) { return { saved: 0, sites: [], error: "SpotLootWin could not read that file." }; }
  const r = storeRowsFromCsv(text);
  if (!r.ok) return { saved: 0, sites: [], error: "That file is not a Chrome password export." };
  const out = await vault.importRows(r.rows);
  out.total = r.total;
  if (remove) { try { fs.unlinkSync(file); out.removed = true; } catch (e) { out.removed = false; } }
  return out;
}

/**
 * The main-process side: answers the sign-in windows' asks for a sign-in, offers to save what was typed, and offers the
 * one-time import from Chrome.
 * @param {object} o
 * @param {object} o.ipcMain
 * @param {object} o.dialog
 * @param {object} o.vault           from createVault
 * @param {(wc) => boolean} o.isSignIn   true only for a webContents that is a visible SpotLootWin sign-in window
 * @param {(file: string, args: string[]) => void} [o.launch]  starts a program (Chrome)
 * @param {object} [o.env]
 */
function attachAutofill(o) {
  const { ipcMain, dialog, vault } = o;
  const typed = new Map();          // webContents id -> { site, username, password, at }
  let importOpen = false, offeredAt = 0;

  /* The site of the frame that asks, from Electron's own record of it, never from what the page says. */
  const askerSite = e => {
    if (!e || !e.sender || !o.isSignIn(e.sender)) return "";
    const f = e.senderFrame; const url = f && f.url;
    return siteOfUrl(url);
  };

  ipcMain.handle("signin:fill", async e => {
    const site = askerSite(e); if (!site) return null;
    const list = await vault.forSite(site);
    if (!list.length) { maybeOfferImport(e.sender); return null; }
    const t = typed.get(e.sender.id);
    const pick = (t && t.username && list.find(l => l.username.toLowerCase() === t.username.toLowerCase())) || list[0];
    vault.used(site, pick.username);
    return { username: pick.username, password: pick.password };
  });

  ipcMain.on("signin:typed", (e, m) => {
    const site = askerSite(e); if (!site || !m || typeof m !== "object") return;
    const username = typeof m.username === "string" ? m.username.trim().slice(0, 200) : "";
    const password = typeof m.password === "string" ? m.password.slice(0, 500) : "";
    const id = e.sender.id, was = typed.get(id) || {};
    // A store that asks for the email first and the password on the next page (Epic) sends them one at a time.
    const next = was.site === site ? { ...was } : { site };
    if (username) next.username = username;
    if (password) next.password = password;
    next.at = Date.now();
    typed.set(id, next);
    if (!e.sender.__slwWatched) { e.sender.__slwWatched = true; e.sender.once("destroyed", () => offerSave(id)); }
  });

  /* When the sign-in window closes: offer to keep what was typed in it, as Chrome does after a sign-in. */
  async function offerSave(id) {
    const t = typed.get(id); typed.delete(id);
    if (!t || !t.password || !t.site || vault.isNever(t.site)) return;
    const what = await vault.compare(t.site, t.username, t.password);
    if (what === "same") return;
    const r = await dialog.showMessageBox({ type: "question", title: "SpotLootWin",
      message: what === "update" ? `Update the saved password for ${t.site}?` : `Save this sign-in for ${t.site}?`,
      detail: (t.username ? t.username + "\n\n" : "") + "SpotLootWin will fill it in next time, like Chrome does. It stays on this PC, encrypted by Windows for your Windows account, and is only ever filled into " + t.site + "'s own page.",
      buttons: [what === "update" ? "Update" : "Save", "Not now", "Never for this site"], defaultId: 0, cancelId: 1, noLink: true }).catch(() => ({ response: 1 }));
    if (r.response === 0) await vault.save(t.site, t.username, t.password);
    else if (r.response === 2) vault.never(t.site);
  }

  /* The first sign-in page with nothing saved: offer Chrome's passwords, once per app run unless asked again. */
  function maybeOfferImport(wc) {
    if (importOpen || vault.count() || vault.noImport() || Date.now() - offeredAt < 10 * 60000) return;
    offeredAt = Date.now();
    importFromChrome({ parent: wc, offered: true }).catch(() => {});
  }

  async function importFromChrome({ parent, offered } = {}) {
    if (importOpen) return null;
    importOpen = true;
    try {
      const owner = parent && o.windowOf ? o.windowOf(parent) : undefined;
      const show = opts => (owner ? dialog.showMessageBox(owner, opts) : dialog.showMessageBox(opts)).catch(() => ({ response: -1 }));
      const chrome = chromePath(o.env);
      if (offered) {
        const r = await show({ type: "question", title: "SpotLootWin", message: "Fill store sign-ins from Chrome's passwords?",
          detail: "SpotLootWin can take your game-store passwords from Chrome once, then fill them in here by itself, like Chrome does.\n\nChrome does this by saving its passwords to a file. SpotLootWin keeps only the game-store sign-ins from it, encrypted by Windows on this PC, and then deletes the file.",
          buttons: ["Use Chrome's passwords", "Not now", "Don't ask again"], defaultId: 0, cancelId: 1, noLink: true });
        if (r.response === 2) { vault.setNoImport(true); return null; }
        if (r.response !== 0) return null;
      }
      const started = Date.now() - 60000;
      if (chrome && o.launch) { try { o.launch(chrome, ["chrome://password-manager/settings"]); } catch (e) {} }
      const step = await show({ type: "info", title: "SpotLootWin", message: "Export your passwords from Chrome",
        detail: (chrome ? "Chrome should now show its password settings. If it does not: in Chrome, open the menu (three dots) > Passwords and autofill > Google Password Manager > Settings." : "In Chrome, open the menu (three dots) > Passwords and autofill > Google Password Manager > Settings.") +
          "\n\n1. Next to \"Export passwords\", press Download file.\n2. Confirm with your Windows PIN or password if Chrome asks.\n3. Save the file (Chrome calls it \"Chrome Passwords.csv\").\n\nThen come back here and press Done.",
        buttons: ["Done", "Cancel"], defaultId: 0, cancelId: 1, noLink: true });
      if (step.response !== 0) return null;
      let file = findExport(o.home, started)[0];
      if (!file) {
        const pick = await (owner ? dialog.showOpenDialog(owner, pickOpts()) : dialog.showOpenDialog(pickOpts())).catch(() => ({ canceled: true }));
        if (pick.canceled || !pick.filePaths || !pick.filePaths[0]) return null;
        file = pick.filePaths[0];
      }
      const r = await importFile(vault, file);
      if (r.error) { await show({ type: "warning", title: "SpotLootWin", message: "No sign-ins were taken", detail: r.error, buttons: ["OK"], noLink: true }); return r; }
      await show({ type: "info", title: "SpotLootWin",
        message: r.saved ? `SpotLootWin will now fill ${r.saved} store sign-in${r.saved === 1 ? "" : "s"} by itself` : "Chrome had no game-store passwords",
        detail: (r.saved ? "For: " + r.sites.join(", ") + ".\n\n" : "") + (r.removed ? "The exported file has been deleted." : "Please delete the exported file yourself: it holds your passwords in plain text.\n" + file),
        buttons: ["OK"], noLink: true });
      return r;
    } finally { importOpen = false; }
  }
  const pickOpts = () => ({ title: "Choose the file Chrome saved", defaultPath: path.join(o.home || os.homedir(), "Downloads"), filters: [{ name: "Chrome password export", extensions: ["csv"] }], properties: ["openFile"] });

  return { importFromChrome, _typed: typed, _offerSave: offerSave };
}

module.exports = { STORE_SITES, siteOf, siteOfUrl, isStoreSite, parseCsv, storeRowsFromCsv, createVault, electronCrypto, chromePath, findExport, importFile, attachAutofill };
