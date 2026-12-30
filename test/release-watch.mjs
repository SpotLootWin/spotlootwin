// The wait for the stores' release hours (scripts/release-watch.mjs).
import assert from "node:assert/strict";
import { nextLook, waitFor, RETRY, STEP } from "../scripts/release-watch.mjs";
const t = s => Date.parse(s), iso = n => new Date(n).toISOString().slice(0, 16);
assert.equal(iso(nextLook(t("2026-12-28T11:20:00Z"))), "2026-12-28T16:02", "Epic's hour in winter");
assert.equal(iso(nextLook(t("2027-07-01T11:20:00Z"))), "2027-07-01T15:02", "and in summer");
assert.equal(iso(nextLook(t("2026-12-28T16:03:00Z"))), "2026-12-28T16:20");
assert.equal(iso(nextLook(t("2026-12-28T19:06:00Z"))), "2026-12-29T16:02", "after the last hour comes tomorrow");
assert.equal(iso(nextLook(t("2026-12-28T20:00:00Z"), [{ from: "2026-12-28T22:00:00Z" }, { from: "bad" }, null])), "2026-12-28T22:02", "an announced start time counts too");
assert.equal(waitFor(t("2026-12-28T15:31:00Z"), t("2026-12-28T15:30:00Z")), 31 * 6e4, "waits for Epic's 16:02");
assert.equal(waitFor(t("2026-12-30T03:46:00Z"), t("2026-12-30T03:45:00Z")), STEP, "30 December: twelve hours to go, so an hour at a time and never a stop");
assert.equal(waitFor(t("2026-12-28T16:04:00Z"), t("2026-12-28T16:01:00Z")), RETRY, "a list built just before the hour is made again");
assert.equal(waitFor(t("2026-12-28T18:00:00Z"), t("2026-12-28T15:00:00Z")), STEP, "a list that will not refresh is tried once an hour, not chased");
assert.equal(waitFor(t("2026-12-28T18:00:00Z"), NaN), STEP);
// A whole day without one scheduled run: never much more than an hour between lists, and every release hour is met.
{
  const lists = []; let at = t("2026-12-30T03:45:00Z"); const end = at + 864e5;
  while (at < end) { lists.push(at); at += 6e4 + waitFor(at + 6e4, at); }
  assert.ok(lists.every((x, i) => !i || x - lists[i - 1] <= STEP + 2 * 6e4), "no gap over an hour");
  assert.ok(lists.some(x => iso(x) === "2026-12-30T16:02"), "Epic's hour is met");
}
console.log("release-watch: ok");
