// Save-game backup through Ludusavi (https://github.com/mtkennerly/ludusavi, MIT), a free tool that knows where
// thousands of PC games keep their saves. SpotLootWin does not copy saves itself: it finds Ludusavi on this PC, runs
// its backup (to the folder set in Ludusavi, by default "ludusavi-backup" in the user's home folder), and shows the
// result. Restoring is done in Ludusavi, which shows every backup it has.
//
// Backups run when the user presses Back up, and once a day when they switch that on. Nothing runs if Ludusavi is
// not installed.
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const DAY = 864e5;
const TIMEOUT = 30 * 60000;                 // a first backup of a big library can take minutes

/* Where Ludusavi usually is. Windows: winget's links folder, Scoop, a Program Files install, or on PATH. Linux and Mac: on
   PATH, the Flatpak's own starter (the usual way on a Steam Deck), Homebrew or Cargo. */
function candidates(env = process.env, platform = process.platform) {
  const out = [];
  const add = p => { if (p && !out.includes(p)) out.push(p); };
  if (platform !== "win32") {
    const flat = path.join("flatpak", "exports", "bin", "com.github.mtkennerly.ludusavi");
    for (const dir of String(env.PATH || "").split(":").filter(Boolean)) add(path.join(dir, "ludusavi"));
    if (env.HOME) { add(path.join(env.HOME, ".local", "share", flat)); add(path.join(env.HOME, ".cargo", "bin", "ludusavi")); }
    add(path.join("/var/lib", flat)); add("/opt/homebrew/bin/ludusavi"); add("/usr/local/bin/ludusavi");
    return out;
  }
  if (env.LOCALAPPDATA) {
    add(path.join(env.LOCALAPPDATA, "Microsoft", "WinGet", "Links", "ludusavi.exe"));
    add(path.join(env.LOCALAPPDATA, "Programs", "ludusavi", "ludusavi.exe"));
  }
  if (env.USERPROFILE) add(path.join(env.USERPROFILE, "scoop", "shims", "ludusavi.exe"));
  if (env.ProgramFiles) add(path.join(env.ProgramFiles, "ludusavi", "ludusavi.exe"));
  for (const dir of String(env.PATH || env.Path || "").split(path.delimiter).filter(Boolean)) add(path.join(dir, "ludusavi.exe"));
  return out;
}

/* Ludusavi's `backup --api` answer, in a few numbers. Its stdout can be empty after some errors. */
function summarize(stdout) {
  let j = null;
  try { j = JSON.parse(String(stdout || "").trim() || "null"); } catch (e) { j = null; }
  if (!j || typeof j !== "object" || !j.overall) return null;
  const games = j.games && typeof j.games === "object" ? j.games : {};
  const failed = Object.entries(games).filter(([, g]) => g && (Object.values(g.files || {}).some(f => f && f.failed) || Object.values(g.registry || {}).some(r => r && r.failed))).map(([n]) => n);
  return {
    games: Number(j.overall.processedGames) || 0, found: Number(j.overall.totalGames) || 0,
    bytes: Number(j.overall.processedBytes) || 0, changed: Object.values(games).filter(g => g && g.change && g.change !== "Same").length,
    failed: failed.slice(0, 10), someFailed: !!(j.errors && j.errors.someGamesFailed) || failed.length > 0,
  };
}

/**
 * @param {object} o
 * @param {string} o.file   settings and the last result
 * @param {(exe: string, args: string[], opts: object) => Promise<{stdout: string, stderr: string}>} o.run
 * @param {(p: string) => boolean} [o.exists]
 * @param {object} [o.env]
 * @param {string} [o.platform]
 * @param {(s: object) => void} [o.push]
 * @param {() => number} [o.now]
 */
function createSaves(o) {
  const now = o.now || Date.now, exists = o.exists || (p => { try { return fs.statSync(p).isFile(); } catch (e) { return false; } });
  let data = { exe: "", auto: false, last: null };
  try { data = { ...data, ...JSON.parse(fs.readFileSync(o.file, "utf8")) }; } catch (e) {}
  let running = null, timer = null, stopped = false;
  const save = () => { try { fs.mkdirSync(path.dirname(o.file), { recursive: true }); fs.writeFileSync(o.file + ".new", JSON.stringify(data)); fs.renameSync(o.file + ".new", o.file); } catch (e) {} };
  const find = () => { if (data.exe && exists(data.exe)) return data.exe; const hit = candidates(o.env, o.platform).find(exists) || ""; if (hit !== data.exe) { data.exe = hit; save(); } return hit; };
  const state = () => ({ found: !!find(), auto: !!data.auto, running: !!running, last: data.last });
  const tell = () => { if (o.push) try { o.push(state()); } catch (e) {} };

  function backup(why = "manual") {
    if (running) return running;
    const exe = find();
    if (!exe) return Promise.resolve({ ok: false, error: "not-found" });
    running = o.run(exe, ["backup", "--force", "--api"], { timeout: TIMEOUT, windowsHide: true, maxBuffer: 64 * 1024 * 1024 })
      .then(r => ({ out: r && r.stdout, err: r && r.stderr }), e => ({ out: e && e.stdout, err: (e && (e.stderr || e.message)) || "" }))
      .then(({ out, err }) => {
        const s = summarize(out);
        data.last = s ? { at: now(), why, ...s } : { at: now(), why, error: String(err || "Ludusavi gave no answer").split("\n")[0].slice(0, 200) };
        save();
        return { ok: !!s, last: data.last };
      })
      .finally(() => { running = null; tell(); });
    tell();
    return running;
  }

  function setAuto(on) { data.auto = !!on; save(); schedule(); tell(); return state(); }

  /* Once a day while switched on; a PC that was off catches up ten minutes after the app starts. */
  function schedule() {
    clearTimeout(timer);
    if (stopped || !data.auto) return;
    const since = data.last && data.last.at ? now() - data.last.at : Infinity;
    const wait = since >= DAY ? 10 * 60000 : Math.min(DAY - since + 60000, 6 * 36e5);
    timer = setTimeout(() => { const s = data.last && data.last.at ? now() - data.last.at : Infinity; (s >= DAY ? backup("daily") : Promise.resolve()).finally(schedule); }, wait);
    if (timer.unref) timer.unref();
  }

  function stop() { stopped = true; clearTimeout(timer); }

  return { state, backup, setAuto, schedule, stop, find };
}

module.exports = { createSaves, summarize, candidates };
