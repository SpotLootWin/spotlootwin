// Runs in SpotLootWin's sign-in windows (and their frames, since some stores sign in inside a frame, like GOG).
// SpotLootWin never reads, keeps or fills in a password (decided 30 Dec 2026). Chrome's password manager only fills in
// Chrome's own windows, so when a page shows a sign-in box this puts a small bar over it that says where the saved
// password is, with a button that opens the user's passwords in Chrome, to copy and paste once.
//
// It also runs in the hidden windows that check the stores, where it only does one thing: keeps store pages from
// opening Windows' "Choose a passkey" box by themselves (EA's sign-in page asks for a passkey as soon as it loads).
// In the hidden windows a passkey is never asked for. In a sign-in window it is asked for only right after the user
// presses something on the page (for example the store's own "Sign in with a passkey" button); otherwise the page is
// told "no passkey" and shows its email and password boxes instead.
"use strict";

/* Runs in the page's own world, before the page's scripts. mode: "reader" or "signin". */
function guardPasskeys(mode) {
  const nav = typeof navigator !== "undefined" ? navigator : null;
  const C = typeof CredentialsContainer !== "undefined" ? CredentialsContainer.prototype : null;
  if (!nav || !C || C.__slwGuard) return false;
  const no = () => Promise.reject(new DOMException("SpotLootWin: no passkey here, use the password", "NotAllowedError"));
  const pressed = () => !!(nav.userActivation && nav.userActivation.isActive);
  for (const name of ["get", "create"]) {
    const orig = C[name]; if (typeof orig !== "function") continue;
    Object.defineProperty(C, name, { configurable: true, writable: true, value: function (opts) {
      if (!opts || !opts.publicKey) return orig.apply(this, arguments);          // saved-password and other asks are left alone
      if (mode !== "signin" || opts.mediation === "conditional" || !pressed()) return no();
      return orig.apply(this, arguments);
    } });
  }
  // Pages that would offer passkeys in their email box first learn that this browser does not do that.
  if (typeof PublicKeyCredential !== "undefined" && PublicKeyCredential.isConditionalMediationAvailable)
    Object.defineProperty(PublicKeyCredential, "isConditionalMediationAvailable", { configurable: true, writable: true, value: () => Promise.resolve(false) });
  Object.defineProperty(C, "__slwGuard", { value: true });
  return true;
}

/* Is a sign-in box showing? Only whether one is there: what is typed in it is never looked at. */
function hasSignInBox(doc) {
  return [...doc.querySelectorAll('input[type="password"], input[type="email"], input[autocomplete~="username"]')].some(i => { const r = i.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
}

/* The bar, in its own closed shadow root so the store's page can't read or press it. */
function showBar(doc, ipc) {
  if (!doc.documentElement) return null;
  const host = doc.createElement("div"); host.style.cssText = "all:initial;position:fixed;left:0;right:0;top:0;z-index:2147483647;";
  const root = host.attachShadow({ mode: "closed" });
  const add = (tag, css, text, parent) => { const e = doc.createElement(tag); e.style.cssText = css; if (text) e.textContent = text; parent.appendChild(e); return e; };
  const bar = add("div", "font:14px/1.4 system-ui,Segoe UI,sans-serif;background:#16181f;color:#e8e8ee;padding:8px 12px;display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center;justify-content:center;box-shadow:0 2px 8px #0006", "", root);
  add("span", "", "Password saved in Chrome? Copy it there and paste it here. You sign in once, and SpotLootWin never keeps it.", bar);
  const open = add("button", "font:inherit;border:0;border-radius:6px;padding:4px 10px;background:#ff7a1a;color:#111;cursor:pointer", "Open my Chrome passwords", bar);
  const no = add("button", "font:inherit;border:0;background:none;color:#9aa;cursor:pointer", "Hide", bar);
  // only a real press by the user counts
  open.addEventListener("click", e => { if (e.isTrusted) ipc.send("signin:chrome-passwords"); });
  no.addEventListener("click", e => { if (e.isTrusted) { ipc.send("signin:hide-hint"); host.remove(); } });
  doc.documentElement.appendChild(host);
  return host;
}

function attach(win, ipc) {
  const doc = win.document;
  if (win.location.protocol !== "https:") return false;
  let told = false, bar = null;
  // The box can be in a frame; the bar belongs on the window's own page. The app passes the word on.
  if (win === win.top) ipc.on("signin:hint", () => { if (!bar || !bar.isConnected) bar = showBar(doc, ipc); });
  const look = () => { if (!told && hasSignInBox(doc)) { told = true; clearInterval(tick); ipc.send("signin:box"); } };
  const tick = setInterval(look, 700);
  setTimeout(() => clearInterval(tick), 5 * 60000);
  return true;
}

if (typeof window !== "undefined" && typeof require === "function") {
  const { ipcRenderer, contextBridge, webFrame } = require("electron");
  let mode = "reader";
  try { mode = ipcRenderer.sendSync("slw:window-kind") === "signin" ? "signin" : "reader"; } catch (e) {}
  try {
    if (contextBridge.executeInMainWorld) contextBridge.executeInMainWorld({ func: guardPasskeys, args: [mode] });
    else webFrame.executeJavaScript("(" + String(guardPasskeys) + ")(" + JSON.stringify(mode) + ")");
  } catch (e) {}
  if (mode === "signin") { try { attach(window, ipcRenderer); } catch (e) {} }
}
if (typeof module !== "undefined") module.exports = { guardPasskeys };
