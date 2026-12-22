// The Sunday summary (desktop/digest.js): what the user would read in the weekly notification, and when it comes.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { summary, text, due, lastSlot } = require("../desktop/digest.js");

const sun = new Date(2026, 11, 20, 18, 0, 0).getTime();            // Sunday 20 Dec 2026, 18:00 local
assert.equal(new Date(sun).getDay(), 0);
assert.equal(lastSlot(sun + 36e5), sun); assert.equal(lastSlot(sun - 1), sun - 7 * 864e5);
assert.equal(due(sun + 60000, 0), true, "due on Sunday evening");
assert.equal(due(sun + 60000, sun + 1000), false, "once a week");
assert.equal(due(sun + 2 * 864e5, 0), true, "a PC that was off on Sunday gets it later that week");
assert.equal(due(sun + 5 * 864e5, 0), false, "not days late: wait for the next Sunday");

const day = 864e5, iso = t => new Date(t).toISOString();
const offers = [
  { id: "a", kind: "game", title: "Iron Vale", from: iso(sun - 2 * day), price: "24.99", cur: "$" },
  { id: "b", kind: "game", title: "Lowtide", from: iso(sun - 3 * day), price: "15", cur: "$" },
  { id: "c", kind: "game", title: "Rimfall", from: iso(sun - day) },
  { id: "d", kind: "game", title: "Old One", from: iso(sun - 20 * day) },
  { id: "e", kind: "game", title: "Always Free", from: iso(sun - day), duration: "always" },
];
const runs = [
  { at: sun - day, items: [{ id: "b", t: "Lowtide", r: "looted" }, { id: "c", t: "Rimfall", r: "signed-out" }] },
  { at: sun - 2 * day, items: [{ id: "a", t: "Iron Vale", r: "looted" }, { id: "b", t: "Lowtide", r: "needs-you" }] },
  { at: sun - 30 * day, items: [{ id: "d", t: "Old One", r: "looted" }] },
];
const s = summary({ offers, runs, now: sun });
assert.deepEqual(s, { spotted: 3, looted: 2, value: 40, cur: "$", need: ["Rimfall"] }, "newest result per game; last 7 days only");
assert.deepEqual(text(s), { title: "This week: 2 looted · $40 of games", body: "3 spotted. Still need you: Rimfall." });
assert.deepEqual(text(summary({ offers, runs: [], now: sun })), { title: "This week: 3 free games spotted", body: "Open SpotLootWin to loot them." });
console.log("digest: all checks passed");
