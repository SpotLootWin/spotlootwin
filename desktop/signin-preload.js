// Runs in SpotLootWin's sign-in windows (and their frames, since some stores sign in inside a frame, like GOG).
// When the user has turned on "Remember store passwords", it does what Chrome's password manager does in Chrome: finds
// the store's own email and password boxes, fills in the sign-in the app keeps for this site (passwords.js, after a
// Windows Hello check), and presses the store's own button once. It also tells the app what was typed when the user
// signs in by hand, so the app can offer to keep it. While that is off, it fills nothing and tells the app nothing.
// The app decides which site's sign-in to give from its own record of the frame, never from what this script says.
// It never presses a button while a human check (Cloudflare, hCaptcha, reCAPTCHA, Arkose) is on the page.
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

const USERISH = /e-?mail|user|login|account|identifier|phone|^id$|signin/i;
const CAPTCHA = /turnstile|challenges\.cloudflare|hcaptcha|recaptcha|arkoselabs|funcaptcha|captcha/i;
const SUBMITISH = /^(continue|next|sign ?in|log ?in|login|log in now|sign in now|submit|weiter|anmelden|continuer|connexion|siguiente|iniciar sesi[oó]n|avanti|accedi)$/i;
const NOT_SUBMIT = /google|steam|discord|xbox|apple|facebook|playstation|nintendo|lego|create|sign ?up|register|forgot|reset|passkey|qr/i;

function shown(el, win) {
  if (!el || el.disabled || el.readOnly) return false;
  const r = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 1, height: 1 };
  if (!(r.width > 0 && r.height > 0)) return false;
  const st = win && win.getComputedStyle ? win.getComputedStyle(el) : null;
  return !st || (st.visibility !== "hidden" && st.display !== "none" && st.opacity !== "0");
}

/* The email or user name box and the password box on the page, as Chrome would pick them. */
function findFields(doc, win) {
  const inputs = [...doc.querySelectorAll("input")].filter(i => shown(i, win));
  const pw = inputs.find(i => (i.type || "").toLowerCase() === "password" && !/new-password/i.test(i.autocomplete || ""));
  const scope = pw && pw.form ? inputs.filter(i => i.form === pw.form) : inputs;
  const userLike = i => {
    const t = (i.type || "text").toLowerCase();
    if (!["text", "email", "tel", ""].includes(t)) return false;
    const ac = (i.autocomplete || "").toLowerCase();
    if (/username|email/.test(ac)) return true;
    return t === "email" || USERISH.test([i.name, i.id, i.placeholder, i.getAttribute && i.getAttribute("aria-label")].filter(Boolean).join(" "));
  };
  let user = scope.filter(userLike);
  if (pw) user = user.filter(i => before(i, pw));          // the user box comes before the password box
  return { user: user[user.length - 1] || null, pw: pw || null };
}
function before(a, b) { return !a.compareDocumentPosition || !!(a.compareDocumentPosition(b) & 4); }

/* Set a box's value so the store's own page code sees it as typed (React, Vue and plain pages alike). */
function setValue(el, value, win) {
  if (!el || el.value === value) return;
  el.focus && el.focus();
  const proto = win && win.HTMLInputElement ? win.HTMLInputElement.prototype : null;
  const desc = proto && Object.getOwnPropertyDescriptor(proto, "value");
  if (desc && desc.set) desc.set.call(el, value); else el.value = value;
  const Ev = win && win.Event ? win.Event : null;
  for (const type of ["input", "change"]) el.dispatchEvent(Ev ? new Ev(type, { bubbles: true }) : { type, bubbles: true });
}

const hasCaptcha = doc => [...doc.querySelectorAll("iframe, div[class], div[id]")].some(f => CAPTCHA.test((f.src || "") + " " + (f.className || "") + " " + (f.id || "")));

/* The store's own button for this step: the form's submit button, or a button that says Continue / Sign in. */
function findSubmit(doc, field, win) {
  const form = field && field.form;
  const pool = [...(form || doc).querySelectorAll("button, input[type=submit]")].filter(b => shown(b, win));
  const label = b => String(b.innerText || b.textContent || b.value || "").replace(/\s+/g, " ").trim();
  return pool.find(b => (b.type || "").toLowerCase() === "submit" && !NOT_SUBMIT.test(label(b))) || pool.find(b => SUBMITISH.test(label(b))) || null;
}

/**
 * One look at the page: fill what is empty and press the step's button once.
 * state: { login, pressed: Set } kept per frame. Returns what it did, for the tests.
 */
function fillOnce(doc, win, state) {
  const { user, pw } = findFields(doc, win);
  const login = state.login; const did = { user: false, pw: false, pressed: false };
  if (!login || (!user && !pw)) return did;
  if (user && !user.value && login.username) { setValue(user, login.username, win); did.user = true; }
  if (pw && !pw.value && login.password) { setValue(pw, login.password, win); did.pw = true; }
  const step = (pw ? "pw" : "user") + "@" + (win && win.location ? win.location.pathname : "");
  const ready = pw ? !!pw.value && (!user || !!user.value) : !!(user && user.value === login.username);
  if ((did.user || did.pw) && ready && !state.pressed.has(step) && !hasCaptcha(doc)) {
    const b = findSubmit(doc, pw || user, win);
    if (b) { state.pressed.add(step); state.filled = true; did.pressed = true; setTimeout(() => b.click(), 350); }
  }
  return did;
}

/* What the user typed, when they press the store's button or Enter themselves. */
function readTyped(doc, win) {
  const { user, pw } = findFields(doc, win);
  return { username: user ? String(user.value || "") : "", password: pw ? String(pw.value || "") : "" };
}

function attach(win, ipc) {
  const doc = win.document;
  if (!/^https:$/.test(win.location.protocol)) return false;
  const state = { login: undefined, pressed: new Set(), asking: false, lastAsk: 0, filled: false, off: false, stop: false };
  const started = Date.now();
  const look = async () => {
    if (Date.now() - started > 5 * 60000) return stop();
    if (state.off || state.stop) return;
    const f = findFields(doc, win); if (!f.user && !f.pw) return;
    // Ask the app at most every 3 seconds while nothing is saved yet (the user may be bringing Chrome's passwords in).
    if (state.login === undefined || (!state.login && Date.now() - state.lastAsk > 3000)) {
      if (state.asking) return;
      state.asking = true; state.lastAsk = Date.now();
      let r = null;
      try { r = await ipc.invoke("signin:fill") || null; } catch (e) {} finally { state.asking = false; }
      if (r && r.off) { state.off = true; offer(); return; }  // "Remember store passwords" is off: offer it, once, on this page
      if (r && r.stop) { state.stop = true; return; }        // Windows Hello said no: leave this page to the user
      state.login = r;
    }
    fillOnce(doc, win, state);
  };
  // A small bar at the top of the store's own page (top frame only, in its own shadow root so the page can't read it):
  // "SpotLootWin can fill this in for you next time." Pressing it asks the app, which asks the user; nothing is kept
  // until they agree, and then the sign-in they type here is offered for saving as usual.
  function offer() {
    if (win !== win.top || state.offered || !doc.body) return;
    state.offered = true;
    const host = doc.createElement("div"); host.style.cssText = "all:initial;position:fixed;left:0;right:0;top:0;z-index:2147483647;";
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = '<div style="font:14px/1.4 system-ui,Segoe UI,sans-serif;background:#16181f;color:#e8e8ee;padding:8px 12px;display:flex;gap:10px;align-items:center;justify-content:center;box-shadow:0 2px 8px #0006">'
      + '<span>SpotLootWin can fill this sign-in in for you next time.</span><button id="on" style="font:inherit;border:0;border-radius:6px;padding:4px 10px;background:#ff7a1a;color:#111;cursor:pointer">Remember my store passwords</button><button id="no" style="font:inherit;border:0;background:none;color:#9aa;cursor:pointer">Not now</button></div>';
    root.getElementById("no").addEventListener("click", () => host.remove());
    root.getElementById("on").addEventListener("click", async () => {
      let ok = false; try { ok = await ipc.invoke("signin:enable"); } catch (e) {}
      if (!ok) return;
      host.remove(); state.off = false; state.login = undefined; soon();
    });
    doc.documentElement.appendChild(host);
  }
  let timer = null;
  const soon = () => { clearTimeout(timer); timer = setTimeout(look, 250); };
  const mo = new win.MutationObserver(soon);
  const tick = setInterval(soon, 3000);
  function stop() { mo.disconnect(); clearInterval(tick); }
  const start = () => { mo.observe(doc.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["type", "style", "class", "hidden"] }); soon(); };
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", start); else start();

  const tell = () => { if (state.off) return; const t = readTyped(doc, win); if (t.username || t.password) ipc.send("signin:typed", t); };
  doc.addEventListener("submit", tell, true);
  doc.addEventListener("click", e => { const b = e.target && e.target.closest && e.target.closest("button, input[type=submit]"); if (b) tell(); }, true);
  doc.addEventListener("keydown", e => { if (e.key === "Enter" && e.target && e.target.tagName === "INPUT") tell(); }, true);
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
if (typeof module !== "undefined") module.exports = { findFields, fillOnce, readTyped, setValue, findSubmit, hasCaptcha, attach, guardPasskeys };
