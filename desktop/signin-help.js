// What a SpotLootWin sign-in window says and offers, store by store (signin-bar.html, driven by store-host.js).
//
// Google turns its sign-in away in every window that belongs to an app (its rule since 30 Sep 2021), and SpotLootWin
// does not try to look like something else. Instead, each store with a Google button gets its own other way in, one the
// store itself offers: a password set through the store's "Forgot password" page (Epic and EA say in so many words that
// this is how an account made with Google gets one), or a code from the store's phone app (Stove, which gives
// Google-made accounts no password). It is done once; after that the store's session stays in SpotLootWin.
//
// Every address and button here was looked at on the real page on 31 Dec 2026, except Ubisoft's (it had shut the PC out).
"use strict";

// how:   what to do, in one or two short sentences
// url:   the store's own page for it, or
// press: the store's own link for it on its sign-in page (its address changes with every visit)
// go:    the button's words; without one there is nothing to open, the words are the whole answer
const RESET = "Get a password by email";
const WAYS = {
  "Epic Games": { url: "https://www.epicgames.com/id/login/forgot-password", go: RESET, how: "Type the email of your Epic account. Epic emails you a code, you choose a password here, and sign in with it." },
  "GOG": { url: "https://login.gog.com/password/request", go: RESET, how: "Type the email of your GOG account. GOG emails you a link to choose a password. Then come back here and sign in with it." },
  "EA": { press: "#forget-password", go: RESET, how: "Type the email of your EA account. EA helps you create a password, also when you never had one. Then sign in with it." },
  "IndieGala": { press: "#login-tab-form-reset-btn", go: RESET, how: "Type the email of your IndieGala account. IndieGala emails you a link to choose a password. Then come back here and sign in with it." },
  "Xbox": { url: "https://account.live.com/password/reset", go: RESET, how: "Type the email of your Microsoft account. Microsoft emails you a code, and you choose a password here." },
  "Stove": { how: "Use the STOVE app on your phone: sign in there with Google, then scan the QR code on this page, or type the code from See More, One Time Login." },
  "Ubisoft": { how: "Press \"Forgot your password?\" on this page and type the email of your Ubisoft account. Then sign in with the password you choose." },
};
WAYS["Microsoft Store"] = WAYS.Xbox;

// One line for a store that needs it, next to "Sign in once".
const TIPS = {
  "Stove": "Turn on \"Auto-login\" so Stove remembers you.",
  "Steam": "Quickest: scan the QR code with the Steam app on your phone.",
  "itch.io": "Tick \"Verify you are human\" if itch.io asks.",
};

// Boxes a store lays over its sign-in form. They are only hidden, never answered: nothing is agreed to for the user.
const COVERS = { "IndieGala": ".sp-prompt,.sp-prompt-backdrop,#cookie-policy-popup{display:none!important}" };

/* Google's own sign-in page (not its captcha, which stores use and which works). */
function isGoogle(url) { try { const u = new URL(url); return u.protocol === "https:" && u.hostname === "accounts.google.com"; } catch (e) { return false; } }

/* What the bar in a sign-in window shows. step: "start", "google" (Google was pressed: the other way is open,
   and the bar says why) or "way" (the other way was asked for). */
function words(store, step, at, of) {
  const w = WAYS[store], way = w && w.go ? w.go : "";
  const where = store + (of > 1 ? " (" + at + " of " + of + ")" : "");
  const out = { step, skip: of > at, way: "", back: false, chrome: false, title: where, text: "" };
  if (step === "google") return { ...out, title: "Google blocks its sign-in inside apps", back: !!way, text: !w ? "Sign in with your " + store + " email and password instead. No password? Use \"Forgot password\" on this page with your Google email."
    : way ? "Set a password for " + store + " here instead, once: type your Google email." + w.how.slice(w.how.indexOf(". ") + 1) : w.how };
  if (step === "way" && w) return { ...out, back: !!way, text: w.how };
  return { ...out, chrome: true, way: way ? "No password, or used Google?" : w ? "Used Google?" : "", text: "Sign in once. This window closes by itself." + (TIPS[store] ? " " + TIPS[store] : "") };
}

module.exports = { WAYS, TIPS, COVERS, isGoogle, words };
