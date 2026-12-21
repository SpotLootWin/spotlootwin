// Background mode (desktop/background.js): SpotLootWin starts with Windows into the tray.
// What the user would notice: after the first start it is on and registered with "--hidden"; turning it off sticks
// across starts; a copy run from source never registers itself; Windows' own start opens no window; and waking the
// PC looks for new games once, a little later, however many wake events arrive.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const require = createRequire(import.meta.url);
const { createBackground, startedHidden, onWake, readChoice, HIDDEN_ARG, WAKE_DELAY_MS } = require("../desktop/background.js");
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "slw-bg-")), "background.json");
const fakeApp = () => { const calls = []; return { calls, setLoginItemSettings: s => calls.push(s) }; };

{ // first start: on, registered to start hidden, said once
  const file = tmp(), app = fakeApp();
  const bg = createBackground({ app, file, packaged: true });
  assert.equal(bg.firstTime, true); assert.equal(bg.isOn(), true);
  assert.deepEqual(app.calls.at(-1), { openAtLogin: true, args: [HIDDEN_ARG] });
  // turned off: unregistered, and still off on the next start, with no first-time notice
  assert.equal(bg.set(false), false);
  assert.deepEqual(app.calls.at(-1), { openAtLogin: false, args: [HIDDEN_ARG] });
  const app2 = fakeApp(), again = createBackground({ app: app2, file, packaged: true });
  assert.equal(again.firstTime, false); assert.equal(again.isOn(), false);
  assert.equal(app2.calls.at(-1).openAtLogin, false);
}
{ // run from source: the choice is kept but nothing is registered with Windows
  const app = fakeApp(), bg = createBackground({ app, file: tmp(), packaged: false });
  bg.set(true); assert.equal(app.calls.length, 0);
}
{ // a broken file counts as not decided
  const file = tmp(); fs.writeFileSync(file, "{oops");
  assert.equal(readChoice(file), null);
  assert.equal(createBackground({ app: fakeApp(), file, packaged: true }).firstTime, true);
}
// Windows' start at sign-in opens no window; a normal start does
assert.equal(startedHidden(["SpotLootWin.exe", HIDDEN_ARG], {}), true);
assert.equal(startedHidden(["SpotLootWin.exe"], { wasOpenedAtLogin: true }), true);
assert.equal(startedHidden(["SpotLootWin.exe"], { wasOpenedAtLogin: false }), false);
assert.equal(startedHidden(undefined, undefined), false);

{ // waking: one look, after the delay, for a burst of resume and unlock events
  const pm = new EventEmitter(); let looks = 0;
  const realSet = globalThis.setTimeout, realClear = globalThis.clearTimeout, timers = new Map(); let id = 0;
  globalThis.setTimeout = (fn, ms) => { const t = { id: ++id, fn, ms }; timers.set(t.id, t); return t; };
  globalThis.clearTimeout = t => { if (t) timers.delete(t.id); };
  try {
    const stop = onWake(pm, () => looks++);
    pm.emit("resume"); pm.emit("unlock-screen"); pm.emit("resume");
    assert.equal(timers.size, 1); const [t] = timers.values(); assert.equal(t.ms, WAKE_DELAY_MS);
    t.fn(); assert.equal(looks, 1);
    pm.emit("resume"); stop(); assert.equal(timers.size, 0, "stopping cancels a pending look");
  } finally { globalThis.setTimeout = realSet; globalThis.clearTimeout = realClear; }
}
console.log("app-background: ok");
