// When the stores put out new free games. The US stores work to US Pacific time, so these times are kept in Pacific time
// and turned into the PC's own: the US and other countries change their clocks on different dates, and a fixed local
// hour would be an hour off for a few weeks every year.
//
// Checked in December 2026 against the start times in our own feed and the stores' pages:
//   Epic Games    8:00, on Thursdays, and every day in the holiday giveaways. Always on the hour.
//   Steam         around 10:00, Steam's usual hour for offers and free weekends. The publisher can pick another.
//   GOG           no fixed hour. Its giveaways usually last days, so the hourly look and the catch-up are enough.
"use strict";

const ZONE = "America/Los_Angeles";
const TIMES = { "Epic Games": { h: 8, m: 0, sure: true }, "Steam": { h: 10, m: 0, sure: false }, "GOG": null };
// The daily catch-up: after Epic (8:00), Xbox (9:00), Steam (10:00) and Prime (11:00) have changed.
const DAILY = { h: 11, m: 30 };
// A store can be a little late to show its new game: look a few times after the hour.
// The first looks are quick: the page counts down to this moment and then shows the game with a button.
const LOOK_AFTER_MIN = [0.25, 1, 2, 6, 15, 30];

const parts = new Intl.DateTimeFormat("en-US", { timeZone: ZONE, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" });
const wall = t => Object.fromEntries(parts.formatToParts(t).map(x => [x.type, Number(x.value)]));

/* The moment it is h:m in Pacific time, on the Pacific day of t plus some days. */
function at(t, days, { h, m }) {
  const d = wall(t), want = Date.UTC(d.year, d.month - 1, d.day + days, h, m);
  const g = wall(want + 8 * 36e5), off = Date.UTC(g.year, g.month - 1, g.day, g.hour, g.minute) - (want + 8 * 36e5);
  return want - off;
}
const nextAt = (t, clock) => { const today = at(t, 0, clock); return today > t ? today : at(t, 1, clock); };
const nextDaily = t => nextAt(t, DAILY);
const lastDailyBefore = t => { const today = at(t, 0, DAILY); return today <= t ? today : at(t, -1, DAILY); };

/* For the page: each store's next usual moment, or no fixed hour. */
const storeTimes = t => Object.fromEntries(Object.entries(TIMES).map(([s, c]) => [s, c ? { at: nextAt(t, c), sure: c.sure } : { at: 0, sure: false }]));

/* The next extra look: shortly after Epic's hour, and shortly after any start time a store has announced. */
function nextLook(t, upcoming = []) {
  const starts = [at(t, -1, TIMES["Epic Games"]), at(t, 0, TIMES["Epic Games"]), at(t, 1, TIMES["Epic Games"]), ...(Array.isArray(upcoming) ? upcoming : []).map(u => Date.parse(u && u.from))];
  return Math.min(...starts.filter(Number.isFinite).flatMap(s => LOOK_AFTER_MIN.map(x => s + x * 60000)).filter(x => x > t));
}

/* Calls look() at each of those moments. Waits are capped, so a PC that slept, a changed clock or a newly announced
   start time is noticed within the hour. */
function createReleaseWatch({ look, upcoming, now = Date.now }) {
  let timer = null, stopped = false;
  const plan = () => {
    if (stopped) return;
    const t = now(), next = nextLook(t, upcoming());
    timer = setTimeout(() => {
      if (now() < next) return plan();
      Promise.resolve().then(look).catch(() => {}).finally(plan);
    }, Math.min(36e5, next - t));
    if (timer.unref) timer.unref();
  };
  plan();
  return { stop() { stopped = true; clearTimeout(timer); } };
}

module.exports = { nextDaily, lastDailyBefore, storeTimes, nextLook, createReleaseWatch, LOOK_AFTER_MIN };
