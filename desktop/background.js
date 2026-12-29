// Background mode: SpotLootWin starts with Windows, straight into the tray, and keeps watching for free games
// without a window. The choice is the user's: "Start with Windows" in the tray menu. It is on after the first
// start, because watching in the background is what the app is for, and the first notice says how to turn it off.
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const HIDDEN_ARG = "--hidden";
// The free-games lists are tiny files on GitHub, rebuilt about every hour; looking every 20 minutes picks up a new list
// soon after it is built (a file that has not changed is not written again). The stores' own release times get extra
// looks (release-times.js).
const REFRESH_MS = 20 * 60 * 1000;
// After the PC wakes, wait for the network to come back before looking.
const WAKE_DELAY_MS = 20 * 1000;

/* Read the saved choice. Missing or broken file: not decided yet. */
function readChoice(file) {
  try { const d = JSON.parse(fs.readFileSync(file, "utf8")); if (typeof d.startWithWindows === "boolean") return d; } catch (e) {}
  return null;
}
function writeChoice(file, on) {
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify({ startWithWindows: !!on, at: new Date().toISOString() })); } catch (e) {}
}

/* Did Windows start us at sign-in (then no window, only the tray)? */
function startedHidden(argv, loginSettings) {
  return (argv || []).includes(HIDDEN_ARG) || !!(loginSettings && loginSettings.wasOpenedAtLogin);
}

/* o: { app, file, packaged }. Returns { on, set(on), firstTime }. Only an installed copy registers itself:
   a copy run from source would register electron.exe. */
function createBackground(o) {
  const saved = readChoice(o.file);
  const firstTime = !saved;
  let on = saved ? saved.startWithWindows : true;
  const apply = () => {
    if (!o.packaged) return;
    try { o.app.setLoginItemSettings({ openAtLogin: on, args: [HIDDEN_ARG] }); } catch (e) {}
  };
  if (firstTime) writeChoice(o.file, on);
  apply();
  return {
    firstTime,
    isOn: () => on,
    set(v) { on = !!v; writeChoice(o.file, on); apply(); return on; }
  };
}

/* Look again when the PC wakes or the screen is unlocked, at most once per WAKE_DELAY_MS. */
function onWake(powerMonitor, look) {
  let timer = null;
  const soon = () => { clearTimeout(timer); timer = setTimeout(look, WAKE_DELAY_MS); if (timer.unref) timer.unref(); };
  for (const ev of ["resume", "unlock-screen"]) try { powerMonitor.on(ev, soon); } catch (e) {}
  return () => clearTimeout(timer);
}

module.exports = { createBackground, startedHidden, onWake, readChoice, HIDDEN_ARG, REFRESH_MS, WAKE_DELAY_MS };
