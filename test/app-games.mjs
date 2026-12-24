// Install and Play (desktop/games.js, engines.js, store-code.js), with a stand-in for Legendary and gogdl.
// What the user would notice: a downloader that was tampered with never runs, the sheet knows size and drives, a download
// can be paused and goes on, a dropped connection is tried again, a silent failure is not called installed, Play starts
// the right thing, updates come only where they were allowed, and removing deletes that game's folder and nothing else.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const require = createRequire(import.meta.url);
const { createGames, readProgress, whyFailed, setupScript, findTitle, drives } = require("../desktop/games.js");
const { createEngines, ENGINES, untar } = require("../desktop/engines.js");
const { codeIn, codeInText } = require("../desktop/store-code.js");
const FAKE = fileURLToPath(new URL("./fixtures/fake-engine.mjs", import.meta.url));
const until = async (f, what) => { for (let i = 0; i < 600; i++) { if (f()) return; await new Promise(r => setTimeout(r, 10)); } assert.fail("never happened: " + what); };

{ // reading what the engines print, exactly as Legendary 0.21.1 and gogdl 1.4.1 write it
  assert.deepEqual(readProgress("[DLManager] INFO: = Progress: 42.10% (421/1000), Running for 00:10:00, ETA: 00:12:05\n[DLManager] INFO:  - Downloaded: 1024.00 MiB, Written: 2000.00 MiB\n[DLManager] INFO:  + Download\t- 31.00 MiB/s (raw) / 40.00 MiB/s (decompressed)"),
    { pct: 42.1, eta: 725, got: 1024 * 1048576, speed: 31 * 1048576 });
  assert.equal(readProgress("[PROGRESS] INFO: = Progress: 7.50 750/10000, Running for: 00:00:09, ETA: 01:00:00").pct, 7.5);
  assert.deepEqual(readProgress("Verification progress: 5/10 (50.0%) [99.0 MiB/s]\t\r"), { pct: 50, checking: true });
  assert.deepEqual(readProgress("hello"), {});
  assert.equal(whyFailed("ValueError: No saved credentials").code, "signin");
  assert.equal(whyFailed("Unable to proceed, Not enough disk space").code, "space");
  assert.equal(whyFailed("urllib3.exceptions.MaxRetryError: Max retries exceeded with url").code, "offline");
  assert.equal(whyFailed("[cli] ERROR: Something odd").msg, "Something odd");
}
{ // titles: only the same game, never a similar one
  const l = [{ t: "Iron Vale II" }, { t: "Iron Vale™ Standard Edition" }];
  assert.equal(findTitle(l, "Iron Vale"), l[1]); assert.equal(findTitle(l, "Iron"), null); assert.equal(findTitle(l, ""), null);
}
{ // one-time codes are taken only from the store's own answer address
  assert.equal(codeIn("GOG", "https://embed.gog.com/on_login_success?origin=client&code=abcdefgh12"), "abcdefgh12");
  assert.equal(codeIn("GOG", "https://evil.example/on_login_success?code=abcdefgh12"), "");
  assert.equal(codeIn("GOG", "https://auth.gog.com/auth?response_type=code"), "");
  assert.equal(codeInText('{"redirectUrl":"x","authorizationCode":"0123456789abcdef"}'), "0123456789abcdef");
  assert.equal(codeInText('{"authorizationCode":null}'), ""); assert.equal(codeInText("<html>"), "");
}
{ // the set-up script: quotes in a folder name cannot end the text
  const s = setupScript([{ exe: "D:\\Games\\It's ’odd\\a.exe", args: '/VERYSILENT "/DIR=D:\\Games\\It\'s"', cwd: "D:\\Games" }]);
  assert.ok(s.includes("-FilePath 'D:\\Games\\It''s ’’odd\\a.exe'")); assert.ok(s.startsWith("\ufeff"));
}
{ // drives: Windows letters, the user's own folder on the system drive, unreadable ones left out
  const d = drives({ platform: "win32", home: "C:\\Users\\u", statfs: p => { if (p === "C:\\") return { bavail: 10, bsize: 100, blocks: 50 }; if (p === "D:\\") return { bavail: 99, bsize: 100, blocks: 500 }; throw new Error("no"); } });
  assert.deepEqual(d, [{ name: "C:", base: "C:\\Users\\u\\Games", free: 1000 }, { name: "D:", base: "D:\\Games", free: 9900 }]);
}
{ // every engine is pinned to an https release file with a full checksum
  for (const e of Object.values(ENGINES)) for (const f of Object.values(e.files)) { assert.match(f.url, /^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/download\//); assert.match(f.sha256, /^[0-9a-f]{64}$/); assert.ok(f.size > 1e5); }
}
{ // an engine is fetched once, checked, and a changed file is never kept
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "slw-eng-")), body = Buffer.from("program"), sha = b => crypto.createHash("sha256").update(b).digest("hex");
  const list = sha256 => ({ legendary: { name: "Legendary", version: "1", home: "", files: { "linux-x64": { url: "https://x/y", size: body.length, sha256 } } } });
  let asked = 0; const fetch = async () => { asked++; return new Response(body); };
  const bad = createEngines({ dir, fetch, platform: "linux", arch: "x64", list: list("0".repeat(64)) });
  await assert.rejects(bad.get("legendary"), /checksum/); assert.equal(bad.has("legendary"), false); assert.ok(!fs.existsSync(dir) || !fs.readdirSync(dir).length);
  fs.writeFileSync(path.join(dir, "legendary-0"), "old");
  const good = createEngines({ dir, fetch, platform: "linux", arch: "x64", list: list(sha(body)) }); asked = 0;
  await Promise.all([good.get("legendary"), good.get("legendary")]); await good.get("legendary");
  assert.equal(asked, 1); assert.equal(good.has("legendary"), true); assert.deepEqual(fs.readdirSync(dir), ["legendary-1"]);
  assert.equal(createEngines({ dir, fetch, platform: "linux", arch: "mips", list: list("") }).info("legendary"), null);
  const h = Buffer.alloc(1536); h.write("umu/umu-run", 0); h.write("00000000005", 124); h.write("hello", 512); assert.equal(String(untar(h, "umu/umu-run")), "hello"); assert.equal(untar(h, "x"), null);
}

/* A PC with nothing on it. platform "win32" is used on any machine: only the names of programs differ. */
function pc(over = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "slw-games-"))), dir = path.join(root, "app"), home = path.join(root, "home"); fs.mkdirSync(dir); fs.mkdirSync(home);
  const have = new Set(["legendary", "gogdl", "umu"]), started = [], told = [], signs = []; let code = "good-code", tasks = "";
  const opts = { dir, home, platform: "linux", retry: [20, 20], startMs: 300, env: {},
    engines: { has: e => have.has(e), info: e => ({ id: e, name: e, size: 5 }), get: async e => { have.add(e); }, file: e => "ENGINE:" + e },
    spawn: (exe, args, so) => { started.push([exe, ...args]);
      if (exe === "ps") return spawn(process.execPath, ["-e", "console.log(" + JSON.stringify(tasks) + ")"], so);
      if (exe === "ENGINE:umu") return spawn(process.execPath, ["-e", ""], so);
      return spawn(process.execPath, [FAKE, exe.replace("ENGINE:", ""), ...args], so); },
    signIn: async (s, quiet) => { signs.push([s, quiet]); return code; }, library: async () => ({ GOG: { games: [{ t: "Neon Tithe", gog: "1234567" }] } }),
    fetch: async u => /umu_api/.test(u) ? Response.json([{ umu_id: "umu-vale" }]) : Response.json({ items: [{ branch: "beta", build_id: "99" }, { branch: null, build_id: "78" }] }),
    push: s => told.push(s), notify: (t, b) => told.push([t, b]), ...over };
  const g = createGames(opts);
  return { g, opts, dir, home, have, started, told, signs, base: path.join(home, "Games"), set code(v) { code = v; }, set tasks(v) { tasks = v; }, mode: n => fs.writeFileSync(path.join(dir, "mode-" + n), ""),
    calls: () => { try { return fs.readFileSync(path.join(dir, "calls.log"), "utf8").trim().split("\n").map(l => JSON.parse(l)); } catch (e) { return []; } } };
}
const EPIC = { store: "Epic Games", title: "Iron Vale" }, GOG = { store: "GOG", title: "Neon Tithe" };
const job = (p, k) => p.g.state().jobs.find(j => j.key === k), game = (p, k) => p.g.state().games.find(x => x.key === k);

{ // nothing is fetched or asked before the user agrees to the downloader
  const p = pc(); p.have.clear(); const r = await p.g.plan(EPIC);
  assert.deepEqual(r.need.map(e => e.name), ["legendary", "umu"]); assert.equal(p.started.length + p.signs.length, 0);
  assert.equal((await p.g.plan({ store: "Steam", title: "x" })).ok, false); p.g.stop();
}
{ // Epic: sheet, install, pause and go on, play, update, remove
  const p = pc(), s = await p.g.plan(EPIC);
  assert.equal(s.ok, true); assert.equal(s.key, "epic:Vale"); assert.equal(s.size, 104857600); assert.equal(s.disk, 209715200); assert.equal(s.drives[0].base, p.base); assert.deepEqual(p.signs, [["Epic Games", false]]);
  assert.equal(p.g.install(s.key, { base: "/etc" }).ok, false, "only a folder the sheet offered");
  p.mode("slow"); assert.equal(p.g.install(s.key, { base: p.base, auto: true }).ok, true);
  await until(() => (job(p, s.key) || {}).pct >= 20, "progress is shown"); assert.equal(job(p, s.key).speed, Math.round(25.5 * 1048576));
  await p.g.pause(s.key); assert.equal(job(p, s.key).state, "paused"); assert.equal(game(p, s.key), undefined);
  await new Promise(r => setTimeout(r, 60)); const n = p.calls().length; await new Promise(r => setTimeout(r, 60)); assert.equal(p.calls().length, n, "paused means nothing runs");
  fs.rmSync(path.join(p.dir, "mode-slow")); p.mode("drop"); await p.g.resume(s.key);
  await until(() => game(p, s.key), "installed after a dropped connection"); assert.equal(job(p, s.key).state, "done"); assert.ok(p.told.some(t => Array.isArray(t) && /ready to play/.test(t[0])));
  assert.equal(p.calls().filter(c => c.includes("install")).length, 3, "first try, the resumed one, and one more after the drop");
  // Play: the set-up once, through Proton, then the game
  const r = await p.g.play(s.key); assert.equal(r.ok, true);
  assert.ok(p.started.some(c => c[0] === "ENGINE:umu" && /redist\/setup\.exe$/.test(c[1]) && c[2] === "/quiet"));
  const l = p.calls().find(c => c[1] === "launch"); assert.ok(l.includes("--no-wine") && l[l.indexOf("--wrapper") + 1] === "'ENGINE:umu'");
  const umus = p.started.filter(c => c[0] === "ENGINE:umu").length; p.mode("offline"); assert.equal((await p.g.play(s.key)).ok, true, "no connection: starts offline");
  assert.equal(p.started.filter(c => c[0] === "ENGINE:umu").length, umus, "set up only once"); assert.ok(p.calls().at(-1).includes("--offline"));
  // Update: not while it runs; by itself because the box was ticked
  p.tasks = path.join(game(p, s.key).path, "bin", "vale.sh"); await p.g.checkUpdates(); assert.equal(game(p, s.key).update, true); assert.equal((job(p, s.key) || {}).kind, "install");
  assert.deepEqual(await p.g.uninstall(s.key), { ok: false, msg: "Close the game first" });
  p.tasks = ""; await p.g.checkUpdates(); await until(() => game(p, s.key).update === false && job(p, s.key).state === "done", "updated by itself"); assert.ok(p.calls().some(c => c.includes("update")));
  // Files gone: says so, and Repair brings them back
  const at = game(p, s.key).path; fs.rmSync(at, { recursive: true }); assert.equal(game(p, s.key).trouble, "missing"); assert.equal((await p.g.play(s.key)).ok, false);
  await p.g.repair(s.key); await until(() => game(p, s.key).trouble === "" && job(p, s.key).state === "done", "repaired");
  assert.equal((await p.g.uninstall(s.key)).ok, true); assert.equal(fs.existsSync(at), false); assert.equal(fs.existsSync(p.base), true); assert.equal(game(p, s.key), undefined); p.g.stop();
}
{ // a failed download that ends without an error is not an installed game
  const p = pc({ retry: [] }), s = await p.g.plan(EPIC); p.mode("silent-fail"); p.g.install(s.key, { base: p.base });
  await until(() => job(p, s.key).state === "failed", "failed"); assert.equal(game(p, s.key), undefined); assert.ok(job(p, s.key).error);
  await p.g.resume(s.key); await until(() => game(p, s.key), "Try again works"); assert.equal(game(p, s.key).auto, false);
  await p.g.checkUpdates(); await new Promise(r => setTimeout(r, 50)); assert.equal(game(p, s.key).update, true); assert.ok(!p.calls().some(c => c.includes("update")), "no update by itself without the tick"); p.g.stop();
}
{ // a sign-in the store forgot is renewed; a refused one is said
  const p = pc(); await p.g.plan(EPIC); p.mode("expired"); assert.equal((await p.g.plan(EPIC)).ok, true); assert.equal(p.signs.length, 2);
  const q = pc(); q.code = ""; const r = await q.g.plan(EPIC); assert.equal(r.code, "signin"); q.code = "wrong"; assert.equal((await q.g.plan(GOG)).code, "signin");
  assert.equal((await p.g.plan({ store: "Epic Games", title: "Borrowed Game" })).code, "thirdparty"); assert.equal((await p.g.plan({ store: "Epic Games", title: "Not Mine" })).code, "notfound"); p.g.stop(); q.g.stop();
}
{ // GOG: id from the library, language, add-ons; closing the app keeps the download for next time
  const p = pc({ locale: "de" }), s = await p.g.plan(GOG); assert.equal(s.key, "gog:1234567"); assert.equal(s.size, 50e6 + 9e6 + 1e6); p.mode("slow"); p.g.install(s.key, { base: p.base });
  await until(() => job(p, s.key).pct >= 10, "started"); p.g.stop(); fs.rmSync(path.join(p.dir, "mode-slow")); await new Promise(r => setTimeout(r, 100));
  const g2 = createGames(p.opts); p.g = g2; g2.start(); await until(() => game(p, s.key), "goes on after a restart");
  const c = p.calls().find(x => x.includes("download")); assert.equal(c[c.indexOf("--lang") + 1], "de-DE"); assert.equal(c[c.indexOf("--dlcs") + 1], "555");
  await p.g.play(s.key); const steps = p.started.filter(x => x[0] === "ENGINE:umu"); assert.equal(steps.length, 2); assert.match(steps[0][1], /scriptinterpreter\.exe$/); assert.ok(steps[0].some(a => a.startsWith("/DIR=Z:\\") && a.endsWith("Neon Tithe"))); assert.equal(steps[1][2], "/q");
  await p.g.checkUpdates(); assert.equal(game(p, s.key).update, true, "the newest normal build counts, not a beta");
  // Removing refuses a folder that is no longer this game
  const at = game(p, s.key).path, info = path.join(at, "goggame-1234567.info"), keep = fs.readFileSync(info); fs.rmSync(info); fs.writeFileSync(path.join(at, "holiday.jpg"), "x");
  assert.equal((await p.g.uninstall(s.key)).ok, false); assert.ok(fs.existsSync(path.join(at, "holiday.jpg"))); fs.writeFileSync(info, keep); assert.equal((await p.g.uninstall(s.key)).ok, true); assert.equal(fs.existsSync(at), false); g2.stop();
}
{ // cancel removes what this download made, but never a folder that was there before
  const p = pc(), s = await p.g.plan(GOG); p.mode("slow"); p.g.install(s.key, { base: p.base }); const at = path.join(p.base, "Neon Tithe");
  await until(() => fs.existsSync(at), "folder"); await p.g.cancel(s.key); assert.equal(fs.existsSync(at), false); assert.equal(job(p, s.key), undefined);
  fs.mkdirSync(at); fs.writeFileSync(path.join(at, "mine.txt"), "x"); p.g.install(s.key, { base: p.base }); await until(() => job(p, s.key).pct >= 10, "again"); await p.g.cancel(s.key); assert.ok(fs.existsSync(path.join(at, "mine.txt"))); p.g.stop();
}
{ // one at a time, pause all, and a copy that is already there
  const p = pc(); let folder = ""; p.opts.pickFolder = async () => folder; const g = p.g = createGames(p.opts);
  const a = await g.plan(EPIC), b = await g.plan(GOG); p.mode("slow"); g.install(a.key, { base: p.base }); g.install(b.key, { base: p.base });
  await until(() => job(p, a.key).pct > 0, "first runs"); assert.equal(job(p, b.key).state, "queued"); await g.pauseAll(true); assert.deepEqual(g.state().jobs.map(j => j.state), ["paused", "paused"]);
  await g.cancel(a.key); await g.cancel(b.key); folder = path.join(p.home, "elsewhere"); fs.mkdirSync(folder); assert.equal((await g.takeOver(a.key, true)).msg, "That folder does not hold this game");
  fs.mkdirSync(path.join(folder, "bin")); fs.writeFileSync(path.join(folder, "bin", "vale.sh"), ""); assert.equal((await g.takeOver(a.key, true)).ok, true); assert.equal(game(p, a.key).path, folder); g.stop();
}
console.log("install and play: all checks passed");
