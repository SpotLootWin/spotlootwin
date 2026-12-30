#!/usr/bin/env node
// Keeps the free-games list on time. GitHub starts scheduled runs late and skips many of them (nothing ran from 11:20 to
// 21:11 UTC on 28 December 2026, so Epic's 16:00 game was five hours late). A run that has already started is not
// delayed, so the feed workflow starts this one when it is done, and this one waits for the next hour at which stores
// change their games, an hour at most, and then starts the feed workflow. That run starts the next wait, so the list
// keeps itself about an hour old at most and GitHub's schedule is only there to start the chain again if it breaks.
// (It used to stop when the next release hour was more than ten hours away: on 30 December 2026 the list then stood
// still from 03:45 UTC, because no scheduled run came either.)
//
//   node scripts/release-watch.mjs     waits, then ends: refresh the list now
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pacific } from "./build-feed.mjs";

// US Pacific: Epic at 8:00 (twice, in case it is late), Xbox at 9:00, Steam around 10:00, Prime around 11:00
export const LOOKS = [[8, 2], [8, 20], [9, 5], [10, 5], [11, 5]];
export const STEP = 36e5, TOO_LATE = 36e5, RETRY = 5 * 6e4;

/* The first release moment the list has not seen yet: a store's usual hour, or an announced start time. */
export function nextLook(listAt, upcoming = []) {
  const day = Math.floor(listAt / 864e5) * 864e5;
  const usual = [-1, 0, 1, 2].flatMap(d => LOOKS.map(([h, m]) => pacific(day + d * 864e5, h, m)));
  const announced = (Array.isArray(upcoming) ? upcoming : []).map(u => Date.parse(u && u.from) + 2 * 6e4);
  return Math.min(...[...usual, ...announced].filter(t => t > listAt));
}

/* How long to wait before refreshing: until the next release moment, STEP at most. A moment that passed while the list was
   being built is made up for after a few minutes. When the list is older than that, its refresh is failing: then once per
   STEP, so failing runs cannot chase each other but the list comes back by itself. */
export function waitFor(now, listAt, upcoming) {
  if (!Number.isFinite(listAt)) return STEP;
  const wait = nextLook(listAt, upcoming) - now;
  if (wait < -TOO_LATE) return STEP;
  return wait <= 0 ? RETRY : Math.min(wait, STEP);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const feed = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "feed.json"), "utf8"));
  const wait = waitFor(Date.now(), Date.parse(feed.status?.updatedAt), feed.upcoming);
  console.log("Refreshing at " + new Date(Date.now() + wait).toISOString());
  await new Promise(r => setTimeout(r, wait));
}
