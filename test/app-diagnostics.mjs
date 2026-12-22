// The Windows app's diagnostics text (desktop/diagnostics.js): useful lines, nothing personal.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { report, scrub } = require("../desktop/diagnostics.js");
let bad = 0;
const check = (ok, what) => { console.log((ok ? "ok   " : "FAIL ") + what); if (!ok) bad++; };

const t = report({
  version: "0.1.16", packaged: true, platform: "win32", release: "10.0.26100", arch: "x64", uptimeS: 3700,
  update: { state: "error", version: "0.1.17", msg: "404 at C:\\Users\\Dana\\AppData\\Roaming\\SpotLootWin" },
  autopilot: { on: { GOG: true, "Epic Games": false }, paused: {}, runs: [{ at: Date.UTC(2026, 11, 22, 18, 43), why: "daily", items: [{ r: "looted", title: "Secret Game" }, { r: "needs-you", title: "Other Game" }] }] },
  saves: { found: true, auto: true, last: { at: Date.UTC(2026, 11, 22, 3), games: 12 } },
  listAt: Date.UTC(2026, 11, 22, 15, 17),
  log: "line one\nsigned in as dana@example.com token=abcdef123\nwrote C:/Users/Dana/x.txt\n" + "a1b2c3d4e5f60718293a4b5c6d7e8f90aa",
  home: "C:\\Users\\Dana", user: "Dana",
});
check(/SpotLootWin 0\.1\.16/.test(t) && /Running for: 62 min/.test(t), "version and running time");
check(/Updates: error 0\.1\.17/.test(t), "update state");
check(/Autopilot: on for GOG · last run 2026-12-22T18:43Z \(daily\): looted 1, needs-you 1/.test(t), "autopilot summary, with counts and no titles");
check(/Save backup: 12 games/.test(t) && /Free-games list on this PC: 2026-12-22T15:17Z/.test(t), "backup and list time");
check(!/Secret Game|Other Game/.test(t), "no game titles");
check(!/Dana/i.test(t) && /<home>/.test(t), "no Windows user name or home folder");
check(!/example\.com/.test(t) && /<email>/.test(t), "no e-mail addresses");
check(!/abcdef123/.test(t) && !/a1b2c3d4e5f6/.test(t), "no tokens or long ids");
check(/Update log, last 4 lines/.test(t), "update log tail");
check(scrub("x", {}) === "x" && report({}).includes("SpotLootWin ?"), "works with nothing known");
const long = report({ log: Array.from({ length: 80 }, (_, i) => "l" + i).join("\n") });
check(/last 30 lines/.test(long) && !/\bl49\b/.test(long) && /\bl79\b/.test(long), "keeps only the last 30 log lines");
if (bad) { console.log(bad + " failed"); process.exit(1); } console.log("diagnostics: all passed");
