// The wait for the stores' release hours (scripts/release-watch.mjs).
import assert from "node:assert/strict";
import { nextLook, waitFor, RETRY, MAX_WAIT } from "../scripts/release-watch.mjs";
const t = s => Date.parse(s), iso = n => new Date(n).toISOString().slice(0, 16);
assert.equal(iso(nextLook(t("2026-12-28T11:20:00Z"))), "2026-12-28T16:02", "Epic's hour in winter");
assert.equal(iso(nextLook(t("2027-07-01T11:20:00Z"))), "2027-07-01T15:02", "and in summer");
assert.equal(iso(nextLook(t("2026-12-28T16:03:00Z"))), "2026-12-28T16:20");
assert.equal(iso(nextLook(t("2026-12-28T19:06:00Z"))), "2026-12-29T16:02", "after the last hour comes tomorrow");
assert.equal(iso(nextLook(t("2026-12-28T20:00:00Z"), [{ from: "2026-12-28T22:00:00Z" }, { from: "bad" }, null])), "2026-12-28T22:02", "an announced start time counts too");
assert.equal(waitFor(t("2026-12-28T11:21:00Z"), t("2026-12-28T11:20:00Z")), (4 * 60 + 41) * 6e4, "28 December: waits for 16:02 instead of 21:11");
assert.equal(waitFor(t("2026-12-29T09:44:00Z"), t("2026-12-29T09:43:00Z")), MAX_WAIT, "29 December: too far for one job, so it refreshes on the way and the next run waits for the rest");
assert.equal(waitFor(t("2026-12-28T20:01:00Z"), t("2026-12-28T20:00:00Z")), -1, "too far away: no waiting");
assert.equal(waitFor(t("2026-12-28T16:04:00Z"), t("2026-12-28T16:01:00Z")), RETRY, "a list built just before the hour is made again");
assert.equal(waitFor(t("2026-12-28T18:00:00Z"), t("2026-12-28T15:00:00Z")), -1, "a list that will not refresh is not chased");
assert.equal(waitFor(t("2026-12-28T18:00:00Z"), NaN), -1);
console.log("release-watch: ok");
