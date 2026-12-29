#!/usr/bin/env node
// Keeps the free-games list on time. GitHub starts scheduled runs late and skips many of them (nothing ran from 11:20 to
// 21:11 UTC on 28 December 2026, so Epic's 16:00 game was five hours late). A run that has already started is not
// delayed, so the feed workflow starts this one when it is done, and this one waits for the next hour at which stores
// change their games and then starts the feed workflow. A job may run for six hours at most, so when that hour is
// further away (up to ten hours) it waits five, refreshes the list, and the run started after that refresh waits for
// the rest. Further than that it stops, and a later scheduled run picks it up.
// (On 29 December 2026 it stopped at six and a half hours, and no scheduled run came for the next five hours.)
//
//   node scripts/release-watch.mjs     exit code 0: refresh the list now; 78: nothing to wait for
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pacific } from "./build-feed.mjs";

// US Pacific: Epic at 8:00 (twice, in case it is late), Xbox at 9:00, Steam around 10:00, Prime around 11:00
export const LOOKS = [[8, 2], [8, 20], [9, 5], [10, 5], [11, 5]];
export const MAX_WAIT = 5 * 36e5, CHAIN = 10 * 36e5, TOO_LATE = 36e5, RETRY = 5 * 6e4;

/* The first release moment the list has not seen yet: a store's usual hour, or an announced start time. */
export function nextLook(listAt, upcoming = []) {
  const day = Math.floor(listAt / 864e5) * 864e5;
  const usual = [-1, 0, 1, 2].flatMap(d => LOOKS.map(([h, m]) => pacific(day + d * 864e5, h, m)));
  const announced = (Array.isArray(upcoming) ? upcoming : []).map(u => Date.parse(u && u.from) + 2 * 6e4);
  return Math.min(...[...usual, ...announced].filter(t => t > listAt));
}

/* How long to wait before refreshing (never more than MAX_WAIT), or -1 for not at all. A moment that passed while the list was being built is
   made up for after a few minutes; one that is long gone is left to the schedule, so failing runs cannot chase each other. */
export function waitFor(now, listAt, upcoming) {
  if (!Number.isFinite(listAt)) return -1;
  const wait = nextLook(listAt, upcoming) - now;
  if (wait > CHAIN || wait < -TOO_LATE) return -1;
  return Math.max(Math.min(wait, MAX_WAIT), wait <= 0 ? RETRY : 0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const feed = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "feed.json"), "utf8"));
  const wait = waitFor(Date.now(), Date.parse(feed.status?.updatedAt), feed.upcoming);
  if (wait < 0) { console.log("No release hour to wait for now. The schedule takes it from here."); process.exitCode = 78; }
  else { console.log("Refreshing at " + new Date(Date.now() + wait).toISOString()); await new Promise(r => setTimeout(r, wait)); }
}
