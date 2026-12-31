// Runs in the store pages SpotLootWin opens (sign-in windows, the hidden windows that check the stores, and their
// frames). SpotLootWin never reads, keeps or fills in a password (decided 30 Dec 2026), and this script does only one
// thing: it keeps store pages from opening Windows' "Choose a passkey" box by themselves (EA's sign-in page asks for a
// passkey as soon as it loads).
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

if (typeof window !== "undefined" && typeof require === "function") {
  const { ipcRenderer, contextBridge, webFrame } = require("electron");
  let mode = "reader";
  try { mode = ipcRenderer.sendSync("slw:window-kind") === "signin" ? "signin" : "reader"; } catch (e) {}
  try {
    if (contextBridge.executeInMainWorld) contextBridge.executeInMainWorld({ func: guardPasskeys, args: [mode] });
    else webFrame.executeJavaScript("(" + String(guardPasskeys) + ")(" + JSON.stringify(mode) + ")");
  } catch (e) {}
}
if (typeof module !== "undefined") module.exports = { guardPasskeys };
