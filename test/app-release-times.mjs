// Release times (desktop/release-times.js) and Epic read directly (scripts/epic.mjs).
// What the user would notice: the app looks minutes after Epic changes its free games, in winter and in summer time and
// in the weeks when only the US has changed its clocks; and an Epic game missing from an old list still shows up.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
import { parseEpic, withEpic } from "../scripts/epic.mjs";
const require = createRequire(import.meta.url);
const { nextDaily, lastDailyBefore, storeTimes, nextLook, createReleaseWatch } = require("../desktop/release-times.js");
const T = s => Date.parse(s), Z = t => new Date(t).toISOString().slice(0, 16) + "Z";

{ // Epic's hour is 8:00 Pacific: 16:00 UTC in winter, 15:00 in summer, and right on the days the US clocks change
  const epic = s => Z(storeTimes(T(s))["Epic Games"].at);
  assert.equal(epic("2026-12-22T10:43:00Z"), "2026-12-22T16:00Z");
  assert.equal(epic("2026-07-01T10:00:00Z"), "2026-07-01T15:00Z");
  assert.equal(epic("2027-03-13T17:00:00Z"), "2027-03-14T15:00Z", "the US goes to summer time that night; other countries do so weeks later");
  assert.equal(epic("2026-10-31T16:00:00Z"), "2026-11-01T16:00Z", "and back to winter time");
  assert.equal(epic("2026-12-22T16:00:00Z"), "2026-12-23T16:00Z", "once it has passed, the next day's");
  assert.equal(epic("2026-12-31T20:00:00Z"), "2027-01-01T16:00Z");
  assert.equal(storeTimes(T("2026-12-22T10:43:00Z")).GOG.at, 0, "GOG has no fixed hour");
}
{ // the daily catch-up, 11:30 Pacific
  const t = T("2026-12-22T10:43:00Z");
  assert.equal(Z(nextDaily(t)), "2026-12-22T19:30Z"); assert.equal(Z(lastDailyBefore(t)), "2026-12-21T19:30Z");
  assert.equal(Z(lastDailyBefore(T("2026-12-22T19:30:00Z"))), "2026-12-22T19:30Z");
  assert.equal(Z(nextDaily(T("2026-12-23T03:00:00Z"))), "2026-12-23T19:30Z", "evening in the US is already the next day in UTC");
}
{ // extra looks: a few minutes after the hour, then again; and after a start time a store announced
  assert.equal(Z(nextLook(T("2026-12-22T10:43:00Z"))), "2026-12-22T16:02Z");
  assert.equal(Z(nextLook(T("2026-12-22T16:02:00Z"))), "2026-12-22T16:06Z");
  assert.equal(Z(nextLook(T("2026-12-22T16:30:00Z"))), "2026-12-23T16:02Z");
  assert.equal(Z(nextLook(T("2026-12-22T17:00:00Z"), [{ from: "2026-12-22T18:00:00Z" }, { from: "soon" }, null])), "2026-12-22T18:02Z");
}
{ // the watch: capped waits, one look per moment, a failed look does not end it, and stop means stop
  const real = [globalThis.setTimeout, globalThis.clearTimeout], timers = []; let clock = T("2026-12-22T14:30:00Z"), looks = 0;
  globalThis.setTimeout = (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; }; globalThis.clearTimeout = t => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); };
  const fire = async () => { const t = timers.shift(); clock += t.ms; t.fn(); for (let i = 0; i < 8; i++) await null; };
  try {
    const w = createReleaseWatch({ look: () => { looks++; throw new Error("offline"); }, upcoming: () => [], now: () => clock });
    assert.equal(timers[0].ms, 36e5); await fire(); assert.equal(looks, 0, "an hour on: not time yet");
    await fire(); assert.equal(Z(clock), "2026-12-22T16:02Z"); assert.equal(looks, 1);
    await fire(); assert.equal(Z(clock), "2026-12-22T16:06Z"); assert.equal(looks, 2);
    w.stop(); assert.equal(timers.length, 0);
  } finally { [globalThis.setTimeout, globalThis.clearTimeout] = real; }
}
{ // Epic over an older list
  const epic = parseEpic(JSON.parse(fs.readFileSync(new URL("./fixtures/epic.json", import.meta.url), "utf8")), T("2026-11-13T17:00:00Z"));
  const feed = { v: 1, offers: [{ id: "steam-x", store: "Steam", title: "X" }], collection: "collection.json",
    upcoming: [{ id: "epic-knightica", store: "Epic Games", title: "Knightica", steam: 7 }, { id: "psplus-y", store: "PlayStation Plus", title: "Y" }] };
  const got = withEpic(feed, epic), k = got.offers.find(o => o.id === "epic-knightica");
  assert.deepEqual(got.offers.map(o => o.id), ["epic-knightica", "steam-x"]);
  assert.equal(k.to, "2026-11-19T16:00:00Z"); assert.equal(k.steam, 7, "details the list already had are kept"); assert.equal(k.trust, "official");
  assert.deepEqual(got.upcoming.map(o => o.id), ["epic-alien-isolation", "psplus-y"], "what has started is no longer coming");
  assert.equal(got.collection, "collection.json"); assert.equal(feed.offers.length, 1, "the list passed in is not changed");
  assert.equal(JSON.stringify(withEpic(got, epic)), JSON.stringify(got), "laying it over twice changes nothing");
}
console.log("app-release-times: ok");
