// Save-game backup through Ludusavi (desktop/saves.js), with a stand-in for running Ludusavi.
// What the user would notice: nothing runs without Ludusavi, Back up runs Ludusavi's own backup and reports how many
// games it saved, a failed run says why, two presses run once, and the daily backup only runs when switched on.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const require = createRequire(import.meta.url);
const { createSaves, summarize, candidates } = require("../desktop/saves.js");
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "slw-saves-")), "saves.json");
const env = { LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local", USERPROFILE: "C:\\Users\\u", PATH: "" };
const EXE = path.join(env.LOCALAPPDATA, "Microsoft", "WinGet", "Links", "ludusavi.exe");
const OUT = JSON.stringify({ errors: {}, overall: { totalGames: 3, totalBytes: 300, processedGames: 2, processedBytes: 200 },
  games: { "Game 1": { decision: "Processed", change: "New", files: { "a": { bytes: 100, change: "New" } }, registry: {} }, "Game 2": { decision: "Processed", change: "Same", files: {}, registry: {} } } });

assert.ok(candidates(env, "win32").includes(EXE), "winget's place is looked at");
assert.equal(summarize(""), null); assert.equal(summarize("not json"), null);
assert.deepEqual(summarize(OUT), { games: 2, found: 3, bytes: 200, changed: 1, failed: [], someFailed: false });
const bad = JSON.parse(OUT); bad.errors.someGamesFailed = true; bad.games["Game 2"].files = { b: { failed: true } };
assert.deepEqual(summarize(JSON.stringify(bad)).failed, ["Game 2"]);

{ // not installed: nothing runs
  const runs = [];
  const s = createSaves({ file: tmp(), env, platform: "win32", exists: () => false, run: async (...a) => { runs.push(a); return { stdout: OUT }; } });
  assert.equal(s.state().found, false);
  assert.deepEqual(await s.backup(), { ok: false, error: "not-found" }); assert.equal(runs.length, 0); s.stop();
}
{ // installed: one run for two presses, Ludusavi's own backup, result kept
  const runs = [], file = tmp(); let release;
  const s = createSaves({ file, env, platform: "win32", exists: p => p === EXE, now: () => 1000, run: (exe, args) => { runs.push([exe, args]); return new Promise(r => { release = () => r({ stdout: OUT, stderr: "" }); }); } });
  assert.equal(s.state().found, true);
  const a = s.backup(), b = s.backup();
  assert.equal(s.state().running, true);
  release();
  const [ra, rb] = await Promise.all([a, b]);
  assert.equal(runs.length, 1); assert.deepEqual(runs[0], [EXE, ["backup", "--force", "--api"]]);
  assert.equal(ra.ok, true); assert.equal(ra.last.games, 2); assert.equal(rb, ra);
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).last.games, 2, "the result survives a restart"); s.stop();
}
{ // a failed run says why
  const s = createSaves({ file: tmp(), env, platform: "win32", exists: p => p === EXE, run: async () => { throw Object.assign(new Error("exit 1"), { stdout: "", stderr: "Unable to read config\nmore" }); } });
  const r = await s.backup();
  assert.equal(r.ok, false); assert.equal(r.last.error, "Unable to read config"); s.stop();
}
{ // daily: off by default, on when switched on, kept
  const file = tmp();
  const s = createSaves({ file, env, platform: "win32", exists: p => p === EXE, run: async () => ({ stdout: OUT }) });
  assert.equal(s.state().auto, false);
  assert.equal(s.setAuto(true).auto, true); s.stop();
  const t = createSaves({ file, env, platform: "win32", exists: p => p === EXE, run: async () => ({ stdout: OUT }) });
  assert.equal(t.state().auto, true); t.stop();
}
console.log("saves: all checks passed");
