// Signs a downloader (engines.js) in to Epic or GOG: the store's own page gives a one-time code, and the downloader
// swaps it for its own sign-in. No password passes through SpotLootWin.
//
// The app is usually signed in to the store already, so the page answers at once and nothing is shown. Only when the
// store wants something from the user does its window appear.
//
// Epic's page is the one Legendary names for this; GOG's follows Heroic Games Launcher (GPL-3.0), src/frontend/screens/WebView.
"use strict";
const EPIC_API = "https://www.epicgames.com/id/api/redirect?clientId=34a02cf8f4414e29b15921876da36f9a&responseType=code";
const START = {
  "Epic Games": "https://www.epicgames.com/id/login?redirectUrl=" + encodeURIComponent(EPIC_API),
  "GOG": "https://auth.gog.com/auth?client_id=46899977096215655&redirect_uri=https%3A%2F%2Fembed.gog.com%2Fon_login_success%3Forigin%3Dclient&response_type=code&layout=galaxy",
};
const CODE = /^[\w.~-]{8,2000}$/;

/* The one-time code in the address the store sends the window to, or "". */
function codeIn(store, url) {
  let u; try { u = new URL(url); } catch (e) { return ""; }
  const c = u.searchParams.get("code") || "", mine = store === "GOG" ? u.hostname === "embed.gog.com" && u.pathname === "/on_login_success" : u.hostname === "localhost" || u.hostname === "127.0.0.1";
  return mine && CODE.test(c) ? c : "";
}
/* Epic's other way: a page that is only the code. */
function codeInText(text) { try { const c = JSON.parse(text).authorizationCode; return typeof c === "string" && CODE.test(c) ? c : ""; } catch (e) { return ""; } }

/**
 * @param {object} o
 * @param {string} o.store
 * @param {boolean} o.quiet       never show a window: give up when the store wants the user
 * @param {number} [o.showAfter]  how long the page may take to answer by itself
 * @returns {Promise<string>}
 */
function storeCode(o) {
  const url = START[o.store]; if (!url) return Promise.resolve("");
  return new Promise(resolve => {
    const w = new o.BrowserWindow({ show: false, width: 520, height: 760, autoHideMenuBar: true, title: "Sign in to " + o.store, icon: o.icon, webPreferences: { partition: o.partition, sandbox: true, contextIsolation: true, nodeIntegration: false } });
    const wc = w.webContents; let settled = false, asked = 0;
    const done = c => { if (settled) return; settled = true; clearTimeout(t); resolve(c); setImmediate(() => { if (!w.isDestroyed()) w.destroy(); }); };
    const look = (e, u) => { const c = codeIn(o.store, typeof u === "string" ? u : (e && e.url) || ""); if (c) { if (e && e.preventDefault) e.preventDefault(); done(c); } };
    for (const ev of ["will-redirect", "will-navigate", "did-navigate", "did-navigate-in-page"]) wc.on(ev, look);
    wc.on("did-fail-load", (e, code, desc, u) => look(null, u));
    wc.on("did-finish-load", async () => {
      if (settled || o.store !== "Epic Games" || !wc.getURL().startsWith("https://www.epicgames.com/id/api/redirect")) return;
      const c = codeInText(await wc.executeJavaScript("document.body.innerText").catch(() => "")); if (c) done(c); else if (!settled && ++asked < 4) wc.loadURL(url).catch(() => {});
    });
    wc.setWindowOpenHandler(({ url: u }) => /^https:\/\//i.test(u) ? { action: "allow", overrideBrowserWindowOptions: { autoHideMenuBar: true, width: 520, height: 760 } } : { action: "deny" });
    w.on("page-title-updated", e => e.preventDefault());
    w.on("closed", () => done(""));
    const t = setTimeout(() => { if (o.quiet) done(""); else if (!w.isDestroyed()) { w.show(); w.focus(); } }, o.showAfter || 6000);
    wc.loadURL(o.store === "Epic Games" ? EPIC_API : url).catch(() => {});
  });
}

module.exports = { storeCode, codeIn, codeInText };
