// While a store page is open in a "Loot it" window, notice when the store says the game is yours, so SpotLootWin can read
// your library at that moment instead of when you close the window. It only looks at the words on the page: it presses
// nothing, types nothing, and what it sees goes no further than "look now". The library still decides what is looted.
"use strict";
const EVERY_MS = 1500;

/* Runs inside the store page (and its frames, where Epic's checkout lives). */
function saysYours() {
  const text = s => String(s || "").replace(/\s+/g, " ").trim(), body = text(document.body && document.body.innerText).slice(0, 20000);
  return /thanks for your order|order (is )?confirmed|you claimed this game|game is now linked to your account/i.test(body)
    || [...document.querySelectorAll("button, .game_area_already_owned")].some(b => b.offsetParent !== null && /^(in library|purchased)$|already in your steam library/i.test(text(b.innerText)));
}

/* contents: the window's webContents. seen() is called once each time the words appear. Returns stop(). */
function watchLoot(contents, seen, every = EVERY_MS) {
  let was = false, busy = false, stopped = false;
  const timer = setInterval(async () => {
    if (busy || stopped) return;
    if (contents.isDestroyed()) { stop(); return; }
    busy = true;
    try {
      const frames = contents.mainFrame ? contents.mainFrame.framesInSubtree : [];
      const got = await Promise.all(frames.map(f => Promise.race([f.executeJavaScript(`(${saysYours})()`).catch(() => false), new Promise(r => { const t = setTimeout(() => r(false), 4000); if (t.unref) t.unref(); })])));
      const yes = got.some(x => x === true);
      if (yes && !was && !stopped) seen();
      was = yes;
    } catch (e) { /* the page is between two addresses */ }
    busy = false;
  }, every);
  if (timer.unref) timer.unref();
  function stop() { stopped = true; clearInterval(timer); }
  return stop;
}
module.exports = { watchLoot, saysYours, EVERY_MS };
