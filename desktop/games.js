// Install and Play: downloads, updates, repairs, starts and removes Epic and GOG games, without the stores' launchers.
// The work is done by Legendary (Epic) and gogdl (GOG), see engines.js; this file keeps the queue, asks them the right
// things, reads their progress, and decides what counts as done.
//
// Rules:
//  - Nothing is downloaded until the user presses Install. Updates come by themselves only for a game whose
//    "Keep it up to date by itself" box is ticked, and never while that game is running.
//  - A game counts as installed only when its files and the engine's own record are there. Legendary can end without an
//    error after a failed download, so its exit code alone is never believed.
//  - One download at a time. Pausing stops the engine; both engines go on from where they were.
//  - What a game needs from Windows (Visual C++ and the like) is set up at the first Play, when the user is there to
//    answer Windows's question, never during a download at night.
//
// The way gogdl's set-up instructions are carried out follows Heroic Games Launcher (GPL-3.0), src/backend/storeManagers/gog/setup.ts.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const STORES = { epic: { name: "Epic Games", engine: "legendary" }, gog: { name: "GOG", engine: "gogdl" } };
const keyOfStore = name => Object.keys(STORES).find(k => STORES[k].name === name) || "";
const RETRY = [30000, 2 * 60000, 10 * 60000];             // a dropped connection is tried again by itself this many times
const CHECK_EVERY = 12 * 36e5;
const MB = 1048576;

const norm = t => String(t || "").toLowerCase().replace(/[®™©]/g, "").replace(/&/g, "and").replace(/[^\p{L}\p{N}]+/gu, "");
/* The game with this title. Only a full match counts, with or without "Standard Edition": installing the wrong game is worse than none. */
function findTitle(list, title) {
  const plain = t => norm(String(t || "").replace(/[\s:–-]*\bstandard edition\b\s*$/i, "")), want = norm(title), loose = plain(title);
  return want ? list.find(g => norm(g.t) === want) || list.find(g => plain(g.t) === loose) || null : null;
}

/* What the engines print while they work. Both write the same lines (gogdl copied Legendary's). */
function readProgress(text) {
  const out = {}, last = re => { let m = null; for (const x of String(text).matchAll(re)) m = x; return m; };
  let m = last(/= Progress: (\d+(?:\.\d+)?)/g); if (m) out.pct = Math.min(100, Number(m[1]));
  m = last(/ETA: (\d+):(\d\d):(\d\d)/g); if (m) out.eta = +m[1] * 3600 + +m[2] * 60 + +m[3];
  m = last(/Downloaded: (\d+(?:\.\d+)?) MiB/g); if (m) out.got = Math.round(Number(m[1]) * MB);
  m = last(/\+ Download\s+- (\d+(?:\.\d+)?) MiB\/s/g); if (m) out.speed = Math.round(Number(m[1]) * MB);
  m = last(/Verification progress: \d+\/\d+ \((\d+(?:\.\d+)?)%\)/g); if (m) { out.pct = Number(m[1]); out.checking = true; }
  return out;
}

/* Why it stopped, in words a person can use. */
function whyFailed(text) {
  const t = String(text || "");
  if (/No saved credentials|Login failed|Log in failed|InvalidCredentials|invalid_grant|401 Client Error/i.test(t)) return { code: "signin", msg: "The store wants you to sign in again" };
  if (/not enough (available )?(free )?(disk )?space/i.test(t)) return { code: "space", msg: "There is not enough free space on that drive" };
  if (/third-party store/i.test(t)) return { code: "thirdparty", msg: "This game installs through another company's launcher" };
  if (/PermissionError|Access is denied|Permission denied/i.test(t)) return { code: "denied", msg: "A file could not be written. Close the game if it is open, then try again" };
  if (/ConnectionError|ProxyError|ConnectTimeout|ReadTimeout|Max retries exceeded|getaddrinfo|Failed to establish/i.test(t)) return { code: "offline", msg: "The connection to the store dropped" };
  const line = t.split(/\r?\n/).reverse().find(l => /\b(ERROR|CRITICAL|FATAL)\b|! Failure:/.test(l));
  return { code: "failed", msg: line ? line.replace(/^\[[^\]]*\]\s*/, "").replace(/^\s*(ERROR|CRITICAL|FATAL):\s*|^\s*! Failure:\s*/, "").slice(0, 160) : "The download stopped before it was done" };
}

/* A Windows command line made of several words. */
const winArg = a => /[\s"]/.test(a) ? '"' + String(a).replace(/"/g, '\\"') + '"' : String(a);
/* A PowerShell text in single quotes; PowerShell also takes the curly ones as quotes. */
const psText = s => "'" + String(s).replace(/['\u2018\u2019\u201a\u201b]/g, "$&$&") + "'";
/* All set-up steps in one script, so Windows asks for permission once and not once per step. */
function setupScript(steps) {
  return "\ufeff$ErrorActionPreference = 'Continue'\r\n" + steps.map(s => "Start-Process -Wait -FilePath " + psText(s.exe) + (s.args ? " -ArgumentList " + psText(s.args) : "") + (s.cwd ? " -WorkingDirectory " + psText(s.cwd) : "")).join("\r\n") + "\r\n";
}

const isFile = p => { try { return fs.statSync(p).isFile(); } catch (e) { return false; } };
const isDir = p => { try { return fs.statSync(p).isDirectory(); } catch (e) { return false; } };
const readJson = p => { try { return JSON.parse(fs.readFileSync(p, "utf8").replace(/^\ufeff/, "")); } catch (e) { return null; } };

/* The drives a game can go on, each with the folder games are put in there. */
function drives({ platform = process.platform, home, statfs = fs.statfsSync, list = fs.readdirSync } = {}) {
  const out = [], free = p => { try { const s = statfs(p); return { free: Number(s.bavail) * Number(s.bsize), total: Number(s.blocks) * Number(s.bsize) }; } catch (e) { return null; } };
  const add = (name, root, base) => { const s = free(root); if (s && s.total > 0) out.push({ name, base, free: s.free }); };
  if (platform === "win32") {
    const own = path.win32.parse(home).root.toUpperCase();
    for (const l of "CDEFGHIJKLMNOPQRSTUVWXYZ") { const root = l + ":\\"; add(l + ":", root, root === own ? path.win32.join(home, "Games") : root + "Games"); }
    return out;
  }
  add(platform === "darwin" ? "This Mac" : "This computer", home, path.join(home, "Games"));
  const under = platform === "darwin" ? ["/Volumes"] : ["/run/media", ...((() => { try { return list("/run/media").map(u => "/run/media/" + u); } catch (e) { return []; } })()), "/media/" + path.basename(home)];
  for (const d of under) { let l = []; try { l = list(d); } catch (e) { continue; }
    for (const n of l) { const p = path.join(d, n); if (under.includes(p) || !isDir(p)) continue; try { fs.accessSync(p, fs.constants.W_OK); } catch (e) { continue; } if (platform === "darwin" && fs.realpathSync(p) === "/") continue; add(n, p, path.join(p, "Games")); } }
  return out;
}

/**
 * @param {object} o
 * @param {string} o.dir             the app's folder for games: engines, their sign-ins, records
 * @param {string} o.home
 * @param {object} o.engines         see engines.js
 * @param {(exe: string, args: string[], opts: object) => import("node:child_process").ChildProcess} o.spawn
 * @param {(store: string, quiet: boolean) => Promise<string>} o.signIn   a one-time code from the store's own sign-in, or ""
 * @param {(url: string) => Promise<Response>} o.fetch
 * @param {() => Promise<object>} o.library       the store lists the app has read
 * @param {() => Promise<string>} [o.pickFolder]  asks the user for a folder
 * @param {(s: object) => void} [o.push]
 * @param {(title: string, body: string) => void} [o.notify]
 * @param {(game: object) => void} [o.shortcut]   puts a shortcut on the desktop
 */
function createGames(o) {
  const platform = o.platform || process.platform, WIN = platform === "win32", MAC = platform === "darwin", LINUX = platform === "linux";
  const now = o.now || Date.now, retry = o.retry || RETRY, file = path.join(o.dir, "games.json"), at = (...p) => path.join(o.dir, ...p);
  const P = { epic: MAC ? "Mac" : "Windows", gog: MAC ? "osx" : "windows" };
  let data = { games: {}, jobs: [], speed: 0, checked: 0 }; { const j = readJson(file); if (j && j.games && Array.isArray(j.jobs)) data = { ...data, ...j }; }
  for (const j of data.jobs) if (j.state === "running" || j.state === "waiting") j.state = "queued";
  let active = null, timer = null, checkTimer = null, stopped = false, lastPush = 0, pushTimer = null, setting = "";
  const plans = new Map();                              // what the open install sheet was told: page can only choose from it

  const save = () => { try { fs.mkdirSync(o.dir, { recursive: true }); fs.writeFileSync(file + ".new", JSON.stringify(data)); fs.renameSync(file + ".new", file); } catch (e) { console.error("games.json not written: " + e.message); } };
  const epicInstalled = () => readJson(at("legendary", "installed.json")) || {};

  const exeOf = g => {
    if (g.store === "epic") { const e = epicInstalled()[g.id]; return e && e.executable ? path.join(g.path, ...String(e.executable).split(/[\\/]+/)) : ""; }
    const info = gogInfo(g.path, g.id), task = info && (info.playTasks || []).find(t => t.isPrimary);
    return task && task.path ? path.join(g.path, ...String(task.path).split(/[\\/]+/)) : "";
  };
  function gogInfo(dir, id) { return readJson(path.join(dir, ...(MAC ? ["Contents", "Resources"] : []), "goggame-" + id + ".info")); }
  /* Is it really there? "away" when its drive is not connected, "missing" when files are gone. */
  function health(g) {
    if (!isDir(g.path)) { const base = path.dirname(g.path); return isDir(path.dirname(base)) || isDir(base) ? "missing" : "away"; }
    if (g.store === "gog" ? !gogInfo(g.path, g.id) : !epicInstalled()[g.id]) return "missing";
    const exe = WIN ? exeOf(g) : ""; return exe && !isFile(exe) ? "missing" : "";
  }
  const publicJob = j => ({ key: j.key, kind: j.kind, title: j.title, page: j.page, store: STORES[j.store].name, state: j.state, pct: j.pct || 0, eta: j.eta || 0, got: j.got || 0, size: j.size || 0, speed: j.speed || 0, checking: !!j.checking, error: j.error || "", code: j.code || "" });
  const state = () => ({ stores: Object.values(STORES).map(s => s.name), os: platform, speed: data.speed, setting,
    games: Object.values(data.games).map(g => ({ key: g.key, title: g.title, page: g.page, store: STORES[g.store].name, path: g.path, size: g.size || 0, auto: !!g.auto, update: !!g.update, trouble: health(g) || g.trouble || "", at: g.at })),
    jobs: data.jobs.map(publicJob) });
  function tell(soon) {
    if (!o.push) return;
    const wait = soon ? lastPush + 900 - now() : 0; if (soon && wait > 0) { if (!pushTimer) { pushTimer = setTimeout(() => tell(), wait); if (pushTimer.unref) pushTimer.unref(); } return; }
    clearTimeout(pushTimer); pushTimer = null; lastPush = now(); try { o.push(state()); } catch (e) {}
  }

  /* ---- Running the engines ---- */
  function env(extra) {
    const e = { ...process.env, ...(o.env || {}), LEGENDARY_CONFIG_PATH: at("legendary"), GOGDL_CONFIG_PATH: at("gogdl"), PYTHONUNBUFFERED: "1", ...extra };
    // An AppImage points programs at its own libraries; games and engines need the system's.
    if (LINUX && e.APPDIR) for (const k of ["LD_LIBRARY_PATH", "APPDIR", "APPIMAGE", "ARGV0", "PYTHONHOME", "PYTHONPATH", "GSETTINGS_SCHEMA_DIR"]) delete e[k];
    return e;
  }
  /* Runs an engine to its end. The last part of what it said is kept for the reason of a failure, never written to disk:
     some answers hold sign-in tokens. */
  function run(engine, args, { onText, extra, keep = 1 << 28, hold } = {}) {
    return new Promise((resolve, reject) => {
      const full = engine === "gogdl" ? ["--auth-config-path", at("gog-auth.json"), ...args] : args;
      const child = o.spawn(o.engines.file(engine), full, { env: env(extra), cwd: o.dir, windowsHide: true, detached: !WIN, stdio: ["ignore", "pipe", "pipe"] });
      let out = "", all = "";
      if (hold) hold(child);
      child.stdout.setEncoding("utf8"); child.stderr.setEncoding("utf8");
      child.stdout.on("data", d => { if (out.length < keep) out += d; all = (all + d).slice(-20000); if (onText) onText(String(d)); });
      child.stderr.on("data", d => { all = (all + d).slice(-20000); if (onText) onText(String(d)); });
      child.on("error", reject);
      child.on("close", code => resolve({ code, out, all }));
    });
  }
  function kill(child) {
    if (!child || child.exitCode !== null || !child.pid) return;
    if (WIN) { try { o.spawn(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "taskkill.exe"), ["/pid", String(child.pid), "/t", "/f"], { windowsHide: true, stdio: "ignore" }).on("error", () => {}); } catch (e) {} return; }
    const sig = s => { try { process.kill(-child.pid, s); } catch (e) {} };
    sig("SIGINT"); const t = setTimeout(() => { if (child.exitCode === null) sig("SIGKILL"); }, 5000); if (t.unref) t.unref();
  }
  const jsonOf = text => { const t = String(text), i = t.search(/[[{]/); try { return i < 0 ? null : JSON.parse(t.slice(i)); } catch (e) { return null; } };
  const fail = (code, msg) => Object.assign(new Error(msg), { code });

  /* ---- Signing the engines in: with a one-time code from the store's own page, never with a password ---- */
  const signedIn = store => store === "epic" ? isFile(at("legendary", "user.json")) : !!readJson(at("gog-auth.json"));
  async function auth(store, quiet) {
    if (signedIn(store)) return;
    const code = await o.signIn(STORES[store].name, !!quiet);
    if (!code) throw fail("signin", "Sign in to " + STORES[store].name + " to install its games");
    if (store === "epic") {
      const ini = at("legendary", "config.ini");
      if (!isFile(ini)) { fs.mkdirSync(at("legendary"), { recursive: true }); fs.writeFileSync(ini, "[Legendary]\ndisable_update_check = true\ndisable_update_notice = true\n"); }
      await run("legendary", ["auth", "--code", code]);
    } else {
      fs.mkdirSync(o.dir, { recursive: true });
      await run("gogdl", ["auth", "--code", code]);
    }
    if (!signedIn(store)) throw fail("signin", STORES[store].name + " did not accept the sign-in. Try again");
  }
  function forgetAuth(store) { fs.rmSync(store === "epic" ? at("legendary", "user.json") : at("gog-auth.json"), { force: true }); }
  /* Ask an engine something; when the store has forgotten the sign-in, sign in once more and ask again. */
  async function ask(store, args, quiet) {
    for (let again = false; ; again = true) {
      await auth(store, quiet);
      const r = await run(STORES[store].engine, args), j = r.code === 0 ? jsonOf(r.out) : null;
      if (j) return j;
      const why = whyFailed(r.all);
      if (why.code !== "signin" || again) throw fail(why.code, why.msg);
      forgetAuth(store);
    }
  }

  /* ---- Which game is it ---- */
  async function epicList(fresh) {
    const f = at("epic-library.json"), had = readJson(f);
    if (had && !fresh) return had;
    const l = await ask("epic", ["list", "--json", "--platform", P.epic]);
    const list = (Array.isArray(l) ? l : []).map(g => { const a = (g.metadata && g.metadata.customAttributes) || {}, v = k => (a[k] && a[k].value) || "";
      return { id: g.app_name, t: g.app_title, third: v("ThirdPartyManagedApp") || v("ThirdPartyManagedProvider"), here: !!(g.asset_infos && g.asset_infos[P.epic]) }; }).filter(g => g.id && g.t);
    fs.writeFileSync(f, JSON.stringify(list)); return list;
  }
  async function find(store, title, gog) {
    if (store === "gog") {
      if (/^\d{4,}$/.test(String(gog || ""))) return { id: String(gog), t: title };
      const lib = (await o.library()).GOG, hit = findTitle(((lib && lib.games) || []).filter(g => /^\d{4,}$/.test(String(g.gog || ""))), title);
      if (!hit) throw fail("notfound", "SpotLootWin has not found this game in your GOG library yet. Refresh your library, then try again");
      return { id: String(hit.gog), t: hit.t };
    }
    const hit = findTitle(await epicList(false), title) || findTitle(await epicList(true), title);
    if (!hit) throw fail("notfound", "Epic does not list this game for download on your account");
    if (hit.third) throw fail("thirdparty", "This game installs through " + hit.third + ", not through Epic");
    if (!hit.here) throw fail("platform", MAC ? "Epic has no Mac version of this game" : "Epic has no Windows version of this game");
    return hit;
  }
  /* The same game, already put on this PC by the store's own launcher. */
  async function foundCopy(store, id) {
    if (!WIN) return "";
    if (store === "epic") {
      const dir = path.join(process.env.ProgramData || "C:\\ProgramData", "Epic", "EpicGamesLauncher", "Data", "Manifests"); let l = []; try { l = fs.readdirSync(o.epicManifests || dir); } catch (e) { return ""; }
      for (const n of l) if (n.endsWith(".item")) { const j = readJson(path.join(o.epicManifests || dir, n)); if (j && j.AppName === id && isDir(j.InstallLocation || "")) return j.InstallLocation; }
      return "";
    }
    const text = await new Promise(done => { let t = ""; try { const c = o.spawn("reg.exe", ["query", "HKLM\\SOFTWARE\\WOW6432Node\\GOG.com\\Games\\" + id, "/v", "path"], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }); c.stdout.on("data", d => { t += d; }); c.on("error", () => done("")); c.on("close", () => done(t)); } catch (e) { done(""); } });
    const m = /\bpath\s+REG_SZ\s+(.+)/i.exec(text), p = m ? m[1].trim() : ""; return p && gogInfo(p, id) ? p : "";
  }

  /* ---- The install sheet ---- */
  /* Everything the sheet shows. Without the engine it only says which one is needed: nothing is fetched before the user agrees. */
  async function plan({ store: name, title, gog }) {
    const store = keyOfStore(name); if (!store) return { ok: false, code: "store", msg: "Only Epic and GOG games install here" };
    const need = [STORES[store].engine, ...(LINUX ? ["umu"] : [])], lacking = need.filter(e => !o.engines.has(e));
    if (lacking.length) { const l = lacking.map(e => o.engines.info(e)); return l.some(x => !x) ? { ok: false, code: "platform", msg: "There is no downloader for this kind of computer yet" } : { ok: true, need: l }; }
    try {
      const hit = await find(store, title, gog), key = store + ":" + hit.id;
      let size = 0, disk = 0, extra = {};
      if (store === "epic") { const j = await ask("epic", ["info", hit.id, "--json", "--platform", P.epic]), m = j.manifest || {}; size = Number(m.download_size) || 0; disk = Number(m.disk_size) || 0; }
      else {
        const j = await ask("gog", ["info", hit.id, "--platform", P.gog, "--with-dlcs"]), codes = Array.isArray(j.languages) ? j.languages.map(String) : [];
        const lang = codes.find(c => c === o.locale) || codes.find(c => c.slice(0, 2) === String(o.locale || "").slice(0, 2)) || codes.find(c => /^en/.test(c)) || codes[0] || "en-US";
        for (const s of [j.size, ...(j.dlcs || []).map(d => d.size)]) for (const k of new Set(["*", lang])) if (s && s[k]) { size += Number(s[k].download_size) || 0; disk += Number(s[k].disk_size) || 0; }
        const folder = path.basename(String(j.folder_name || "").replace(/[\\/]+$/, "")); if (!folder || folder === "." || folder === "..") throw fail("failed", "GOG gave no folder name for this game");
        extra = { lang, folder, build: String(j.buildId || ""), dlcs: (j.dlcs || []).map(d => String(d.id)).filter(x => /^\d+$/.test(x)), deps: (j.dependencies || []).map(String) };
      }
      const list = drives({ platform, home: o.home, ...(o.disk || {}) }).map(d => ({ ...d, small: disk > 0 && d.free < disk * 1.03 }));
      const p = { key, store, id: hit.id, title: hit.t, page: title, size, disk, extra, drives: list, found: await foundCopy(store, hit.id) };
      plans.set(key, p);
      return { ok: true, key, title: hit.t, size, disk, drives: list.map(d => ({ ...d })), found: p.found, seconds: data.speed ? Math.round(size / data.speed) : 0, proton: LINUX, installed: !!data.games[key] };
    } catch (e) { return { ok: false, code: e.code || "failed", msg: e.code ? e.message : "Something went wrong while asking " + STORES[store].name }; }
  }
  async function getEngines(name, onPercent) {
    const store = keyOfStore(name); if (!store) return { ok: false, msg: "Only Epic and GOG games install here" };
    try { for (const e of [STORES[store].engine, ...(LINUX ? ["umu"] : [])]) await o.engines.get(e, onPercent); return { ok: true }; }
    catch (e) { return { ok: false, msg: e.message }; }
  }

  /* ---- The queue ---- */
  const busyWith = key => data.jobs.some(j => j.key === key && j.state !== "done");
  const jobOf = key => data.jobs.find(j => j.key === key);
  function addJob(job) { if (jobOf(job.key)) return; data.jobs = data.jobs.filter(j => j.state !== "done"); data.jobs.push({ state: "queued", pct: 0, tries: 0, at: now(), ...job }); save(); tell(); next(); }
  function install(key, { base, auto, shortcut } = {}) {
    const p = plans.get(key), d = p && p.drives.find(x => x.base === base);
    if (!d || d.small || data.games[key]) return { ok: false, msg: !p ? "Open the game again and press Install" : data.games[key] ? "It is already installed" : "Pick a drive with enough space" };
    const j = jobOf(key); if (j && ["failed", "done"].includes(j.state)) data.jobs = data.jobs.filter(x => x !== j);
    addJob({ key, kind: "install", store: p.store, id: p.id, title: p.title, page: p.page, base, size: p.size, disk: p.disk, extra: p.extra, auto: auto === true, shortcut: shortcut === true });
    return { ok: true };
  }
  function commandFor(j) {
    const g = data.games[j.key];
    if (j.store === "epic") {
      if (j.kind === "install") return ["-y", "install", j.id, "--base-path", j.base, "--platform", P.epic, "--skip-sdl", "--with-dlcs"];
      if (j.kind === "repair") return ["-y", "repair", j.id, "--repair-and-update", "--skip-sdl"];
      return ["-y", "update", j.id, "--update-only", "--skip-sdl", "--with-dlcs"];
    }
    const x = j.extra || g.extra || {}, dlcs = x.dlcs && x.dlcs.length ? ["--with-dlcs", "--dlcs", x.dlcs.join(",")] : ["--skip-dlcs"];
    // A copy taken over from elsewhere has no file list yet: "update" checks it against the store's newest one.
    const how = j.kind === "repair" && !isFile(at("gogdl", "heroic_gogdl", "manifests", j.id)) ? "update" : j.kind === "install" ? "download" : j.kind;
    return [how, j.id, "--platform", P.gog, "--path", j.kind === "install" ? j.base : g.path, "--support", at("support", j.id), ...dlcs, "--lang", x.lang || "en-US"];
  }
  /* Did it really arrive? The engine's own record and the files decide, not the exit code. */
  function arrived(j, code) {
    const g = data.games[j.key];
    if (j.store === "epic") { const e = epicInstalled()[j.id]; return e && isDir(e.install_path) ? { path: e.install_path, version: String(e.version || ""), size: Number(e.install_size) || j.disk || 0, setup: !!(e.prereq_info && e.prereq_info.path && !e.prereq_info.installed) } : null; }
    const dir = j.kind === "install" ? path.join(j.base, j.extra.folder) : g.path, info = code === 0 && gogInfo(dir, j.id);
    return info ? { path: dir, version: String((readJson(path.join(dir, "goggame-" + j.id + ".id")) || {}).buildId || info.buildId || j.build || (j.extra && j.extra.build) || ""), size: j.disk || (g && g.size) || 0, setup: true } : null;
  }

  async function work(j) {
    j.state = "running"; j.error = j.code = ""; delete j.after; active = { key: j.key, child: null, stop: "" }; const me = active; save(); tell();
    const finish = (s, why) => { j.state = s; j.checking = false; j.speed = j.eta = 0; j.error = why ? why.msg : ""; j.code = why ? why.code : ""; };
    try {
      await auth(j.store, true);
      if (me.stop) throw fail("stopped", "");
      if (j.kind === "install") { fs.mkdirSync(j.base, { recursive: true }); if (j.made === undefined) { const f = folderOf(j); j.made = f && !fs.existsSync(f) ? f : ""; save(); } }
      let tail = "", ok = false, before = j.kind === "install" ? "" : String((epicInstalled()[j.id] || {}).version || "");
      const r = await run(STORES[j.store].engine, commandFor(j), { keep: 0, hold: c => { me.child = c; if (me.stop) kill(c); }, onText: d => {
        tail = (tail + d).slice(-3000); const p = readProgress(tail); if (p.pct === undefined) return;
        ok = true; Object.assign(j, { checking: false }, p); if (p.speed) data.speed = Math.round(data.speed ? data.speed * .9 + p.speed * .1 : p.speed); tell(true); } });
      if (me.stop) throw fail("stopped", "");
      if (ok) j.tries = 0;
      const got = arrived(j, r.code), why = whyFailed(r.all);
      // For an update or repair of an Epic game the record was there before, so look at what Legendary said as well.
      const bad = r.code !== 0 || !got || (j.store === "epic" && j.kind !== "install" && /exception occurred while waiting|cannot proceed|\bCRITICAL\b|Login failed/i.test(r.all) && got.version === before);
      if (bad) { if (why.code === "signin") forgetAuth(j.store); throw fail(why.code, why.msg); }
      const old = data.games[j.key] || {};
      data.games[j.key] = { ...old, key: j.key, store: j.store, id: j.id, title: j.title, page: j.page || old.page || j.title, extra: j.extra || old.extra, auto: j.kind === "install" ? !!j.auto : !!old.auto, at: old.at || now(), ...got, setup: j.kind === "update" && old.setup === false ? false : got.setup, update: false, trouble: "" };
      finish("done"); j.pct = 100; j.doneAt = now();
      if (j.shortcut && o.shortcut) try { o.shortcut(data.games[j.key]); } catch (e) {}
      if (j.kind === "install" && o.notify) o.notify(j.title + " is ready to play", "Installed from " + STORES[j.store].name + ". Click to open your library.");
    } catch (e) {
      if (me.stop === "cancel") data.jobs = data.jobs.filter(x => x !== j);
      else if (me.stop) finish(me.stop === "quit" ? "queued" : "paused");
      else {
        const why = e.code && /^[a-z]+$/.test(e.code) ? { code: e.code, msg: e.message } : { code: "failed", msg: String(e.message || e).slice(0, 160) };
        if (["offline", "failed"].includes(why.code) && (j.tries || 0) < retry.length) { finish("waiting", why); j.after = now() + retry[j.tries || 0]; j.tries = (j.tries || 0) + 1; }
        else { finish("failed", why); if (o.notify && j.kind === "install") o.notify(j.title + " did not finish", why.msg); }
      }
    } finally { active = null; save(); tell(); if (me.done) me.done(); if (!stopped) next(); }
  }
  function next() {
    clearTimeout(timer); if (stopped || active) return;
    const j = data.jobs.find(x => x.state === "queued") || data.jobs.find(x => x.state === "waiting" && x.after <= now());
    if (j) { work(j); return; }
    const w = data.jobs.filter(x => x.state === "waiting").map(x => x.after); if (!w.length) return;
    timer = setTimeout(next, Math.max(50, Math.min(...w) - now())); if (timer.unref) timer.unref();
  }
  /* Ends the running engine and waits until it is gone. */
  function halt(why) { if (!active) return Promise.resolve(); const a = active; a.stop = why; return new Promise(r => { a.done = r; kill(a.child); }); }
  async function pause(key) { const j = jobOf(key); if (!j || !["running", "queued", "waiting"].includes(j.state)) return state(); if (active && active.key === key) await halt("pause"); else { j.state = "paused"; save(); tell(); } return state(); }
  async function resume(key) { const j = jobOf(key); if (j && ["paused", "failed", "waiting"].includes(j.state)) {
      if (j.code === "signin") try { await auth(j.store, false); } catch (e) { j.error = e.message; tell(); return state(); }
      j.state = "queued"; j.tries = 0; j.error = j.code = ""; save(); tell(); next(); } return state(); }
  /* The folder an install makes, as each engine names it. */
  function folderOf(j) {
    if (j.store === "gog") return path.join(j.base, j.extra.folder);
    const m = readJson(at("legendary", "metadata", j.id + ".json")), a = m && m.metadata && m.metadata.customAttributes, name = path.basename(String((a && a.FolderName && a.FolderName.value) || j.id).trim());
    return name && name !== "." && name !== ".." ? path.join(j.base, name) : "";
  }
  /* Takes a download off the list. What it had already fetched is removed too, but only a folder this download made. */
  async function cancel(key) {
    const j = jobOf(key); if (!j) return state();
    if (active && active.key === key) await halt("cancel"); else data.jobs = data.jobs.filter(x => x !== j);
    if (j.kind === "install" && j.made && !data.games[key]) { await removeFolder(j.made, j.id, j.base).catch(() => {}); fs.rmSync(at("legendary", "tmp", j.id + ".resume"), { force: true }); }
    save(); tell(); next(); return state();
  }
  async function pauseAll(on) { for (const j of data.jobs) if (on ? ["queued", "waiting"].includes(j.state) : j.state === "paused") j.state = on ? "paused" : "queued"; if (on) await halt("pause"); save(); tell(); next(); return state(); }

  /* ---- Play ---- */
  async function running(g) {
    const exe = exeOf(g); if (WIN && !exe) return false;
    const [cmd, args] = WIN ? ["tasklist.exe", ["/fo", "csv", "/nh", "/fi", "IMAGENAME eq " + path.basename(exe)]] : ["ps", ["-A", "-o", "args="]];
    const text = await new Promise(done => { let t = ""; try { const c = o.spawn(cmd, args, { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }); c.stdout.on("data", d => { t += d; }); c.on("error", () => done("")); c.on("close", () => done(t)); } catch (e) { done(""); } });
    return WIN ? text.toLowerCase().includes('"' + path.basename(exe).toLowerCase() + '"') : text.split("\n").some(l => l.includes(g.path + "/") || (LINUX && l.includes(g.path.replace(/\//g, "\\") + "\\")));
  }
  /* What the game wants set up once: Epic names one installer; GOG has its own set-up program and a list of parts. */
  async function setupSteps(g) {
    const dir = g.path, w = p => WIN ? p : "Z:" + p.replace(/\//g, "\\"), steps = [];
    if (g.store === "epic") { const p = (epicInstalled()[g.id] || {}).prereq_info; if (p && p.path && !p.installed) { const exe = path.resolve(dir, ...String(p.path).split(/[\\/]+/)); if (exe.startsWith(path.resolve(dir) + path.sep) && isFile(exe)) steps.push({ exe, args: String(p.args || ""), cwd: dir }); } return steps; }
    const m = readJson(at("gogdl", "heroic_gogdl", "manifests", g.id)); if (!m) return steps;
    const x = g.extra || {}, have = new Set([g.id, ...(x.dlcs || [])]), redist = at("redist"), support = at("support", g.id), code = x.lang || "en-US";
    let language = "English"; try { language = new Intl.DisplayNames(["en"], { type: "language" }).of(code.split("-")[0]) || language; } catch (e) {}
    const deps = [...new Set(Number(m.version) === 1 ? ((m.product && m.product.depots) || []).map(d => d.redist).filter(Boolean) : m.dependencies || [])].map(String).filter(d => /^[\w.-]+$/.test(d));
    const inside = (base, ...p) => { const f = path.resolve(base, ...p.map(s => String(s).replace(/\\/g, "/"))); return f.startsWith(path.resolve(base) + path.sep) && isFile(f) ? f : ""; };
    const args = (id, more = []) => ["/VERYSILENT", "/DIR=" + w(dir), "/Language=" + language, "/LANG=" + language, "/ProductId=" + id, "/galaxyclient", "/buildId=" + g.version, "/versionName=" + g.version, "/lang-code=" + code, ...more, "/nodesktopshorctut", "/nodesktopshortcut"].map(winArg).join(" ");
    const want = [...(m.scriptInterpreter ? ["ISI"] : []), ...deps];
    if (want.length) { const r = await run("gogdl", ["redist", "--ids", want.join(","), "--path", redist]); if (r.code !== 0) throw fail("offline", "The parts this game needs could not be fetched"); }
    if (Number(m.version) === 1) { for (const c of (m.product && m.product.support_commands) || []) { const exe = inside(support, c.gameID, c.executable); if (exe && (c.languages || []).some(l => l === language || l === "Neutral")) steps.push({ exe, args: args(c.gameID), cwd: dir }); } }
    else for (const p of m.products || []) { const id = String(p.productId); if (!have.has(id)) continue;
      const exe = m.scriptInterpreter ? inside(redist, "__redist/ISI/scriptinterpreter.exe") : p.temp_executable ? inside(support, id, p.temp_executable) : "";
      if (exe) steps.push({ exe, args: args(id, m.scriptInterpreter ? ["/supportDir=" + w(support)] : []), cwd: dir }); }
    for (const dep of deps) { const d = ((readJson(path.join(redist, ".gogdl-redist-manifest")) || {}).depots || []).find(y => y.dependencyId === dep), e = d && d.executable, exe = e && e.path ? inside(redist, e.path) : ""; if (!exe) continue;
      steps.push(/\.msi$/i.test(exe) ? { exe: "msiexec.exe", args: "/i " + winArg(w(exe)) + " " + (e.arguments || "") + " /qb", cwd: redist } : { exe, args: String(e.arguments || ""), cwd: redist }); }
    return steps;
  }
  async function umuEnv(g) {
    if (!g.umu) { g.umu = "umu-default"; try { const r = await o.fetch("https://umu.openwinecomponents.org/umu_api.php?store=" + (g.store === "epic" ? "egs" : "gog") + "&codename=" + encodeURIComponent(g.id.toLowerCase())), j = r.ok ? await r.json() : null; if (Array.isArray(j) && j[0] && /^umu-[\w-]+$/.test(j[0].umu_id)) g.umu = j[0].umu_id; } catch (e) { delete g.umu; } }
    return { WINEPREFIX: at("prefixes", g.key.replace(/\W/g, "_")), GAMEID: g.umu || "umu-default", STORE: g.store === "epic" ? "egs" : "gog", PROTONPATH: "GE-Proton" };
  }
  async function firstStart(g, extra) {
    if (!g.setup || MAC) return true;
    setting = g.key; tell();
    try {
      const steps = await setupSteps(g); if (!steps.length) { g.setup = false; save(); return true; }
      if (WIN) {
        const script = at("setup-" + g.key.replace(/\W/g, "_") + ".ps1"); fs.writeFileSync(script, setupScript(steps));
        const inner = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File " + winArg(script);
        const code = await new Promise(done => { const c = o.spawn(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"), ["-NoProfile", "-Command", "$ErrorActionPreference='Stop'; Start-Process powershell.exe -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList " + psText(inner)], { windowsHide: true, stdio: "ignore" }); c.on("error", () => done(1)); c.on("close", done); });
        fs.rmSync(script, { force: true });
        if (code !== 0) return false;                       // the user said no to Windows: asked again at the next start
      } else for (const s of steps) await new Promise(done => { const c = o.spawn(o.engines.file("umu"), [s.exe, ...(s.args.match(/"[^"]*"|\S+/g) || []).map(a => a.replace(/^"|"$/g, ""))], { env: env(extra), cwd: s.cwd, stdio: "ignore" }); c.on("error", done); c.on("close", done); });
      g.setup = false; save(); return true;
    } catch (e) { return false; }
    finally { setting = ""; tell(); }
  }
  async function play(key) {
    const g = data.games[key]; if (!g) return { ok: false, msg: "That game is not installed any more" };
    if (setting) return { ok: false, msg: "Still getting it ready. Windows may be asking for permission" };
    const bad = health(g); if (bad) return { ok: false, msg: bad === "away" ? "The drive with this game is not connected" : "Some of its files are missing. Press Repair" };
    const j = jobOf(key); if (j && j.state === "running") return { ok: false, msg: "It is being updated. Play when that is done" };
    const engine = STORES[g.store].engine;
    if (!o.engines.has(engine) || (LINUX && !o.engines.has("umu"))) { const r = await getEngines(STORES[g.store].name); if (!r.ok) return r; }
    const extra = LINUX ? await umuEnv(g) : {}; if (LINUX) fs.mkdirSync(extra.WINEPREFIX, { recursive: true });
    const firstProton = LINUX && !g.played, ready = await firstStart(g, extra), via = LINUX ? ["--no-wine", "--wrapper", "'" + o.engines.file("umu").replace(/'/g, "'\"'\"'") + "'"] : [];
    const args = g.store === "epic" ? ["launch", g.id, "--skip-version-check", ...via] : ["launch", g.path, g.id, "--platform", P.gog, ...via];
    const go = a => new Promise(done => { let t = null; const end = r => { clearTimeout(t); done(r); };
      // gogdl stays until the game ends; Legendary leaves once it has started it. Alive after 8 seconds counts as started.
      run(engine, a, { extra, keep: 0 }).then(r => end(r), e => end({ code: 1, all: String(e.message) })); t = setTimeout(() => done({ code: 0, all: "" }), o.startMs || 8000); });
    let r = await go(args);
    // No connection, or Epic wants a new sign-in: most games still start offline.
    if (r.code !== 0 && g.store === "epic" && ["offline", "signin"].includes(whyFailed(r.all).code)) r = await go([...args, "--offline"]);
    g.trouble = r.code === 0 ? "" : "start"; g.played = now(); save(); tell();
    return r.code === 0 ? { ok: true, note: firstProton ? "The first start fetches Proton, which can take a few minutes" : ready ? "" : "Its set-up was skipped. SpotLootWin asks again next time" } : { ok: false, msg: "It did not start. Try Repair" };
  }

  /* ---- Keeping, repairing, taking over, removing ---- */
  function redo(key, kind) { const g = data.games[key]; if (!g) return { ok: false }; if (health(g) === "away") return { ok: false, msg: "The drive with this game is not connected" };
    const old = jobOf(key); if (old && ["done", "failed"].includes(old.state)) data.jobs = data.jobs.filter(x => x !== old);
    addJob({ key, kind, store: g.store, id: g.id, title: g.title, page: g.page, base: path.dirname(g.path), disk: g.size, build: kind === "update" ? g.latest : "" }); return { ok: true }; }
  const ifClosed = async (key, fn) => data.games[key] && await running(data.games[key]) ? { ok: false, msg: "Close the game first" } : fn();
  const update = key => ifClosed(key, () => redo(key, "update"));
  const repair = key => ifClosed(key, () => redo(key, "repair"));
  function setAuto(key, on) { const g = data.games[key]; if (g) { g.auto = !!on; save(); tell(); if (on && g.update) update(key); } return state(); }

  async function takeOver(key, pick) {
    const p = plans.get(key); if (!p || data.games[key]) return { ok: false, msg: "Open the game again" };
    const dir = pick ? await o.pickFolder() : p.found; if (!dir) return { ok: false, msg: "" };
    if (active) return { ok: false, msg: "Wait until the download that is running is done, or pause it" };
    if (p.store === "epic") { const r = await run("legendary", ["-y", "import", p.id, dir, "--platform", P.epic]), e = epicInstalled()[p.id]; if (!e) return { ok: false, msg: /No files belonging|executable could not be found/.test(r.all) ? "That folder does not hold this game" : whyFailed(r.all).msg }; }
    else if (!gogInfo(dir, p.id)) return { ok: false, msg: "That folder does not hold this game" };
    const j = { key, kind: "install", store: p.store, id: p.id, base: path.dirname(dir), extra: { ...p.extra, folder: path.basename(dir), build: "" }, disk: p.disk }, got = arrived(j, 0);
    if (!got) return { ok: false, msg: "That folder does not hold this game" };
    data.games[key] = { key, store: p.store, id: p.id, title: p.title, page: p.page, extra: { ...p.extra, folder: path.basename(dir) }, auto: false, at: now(), taken: true, update: false, trouble: "", ...got, setup: false };
    save(); tell(); return { ok: true };
  }

  /* Deletes a game's folder, only when it is that game's: it holds the game's own GOG file, or this download made it. */
  async function removeFolder(dir, id, madeIn) {
    const full = path.resolve(dir), root = path.parse(full).root;
    if (full === root || path.dirname(full) === root || full === path.resolve(o.home) || !isDir(full)) return false;
    if (madeIn ? path.dirname(full) !== path.resolve(madeIn) : !gogInfo(full, id)) return false;
    await fs.promises.rm(full, { recursive: true, force: true, maxRetries: 3 }); return true;
  }
  const uninstall = key => ifClosed(key, async () => {
    const g = data.games[key]; if (!g) return { ok: false }; if (active) return { ok: false, msg: "Wait until the download that is running is done, or pause it" };
    if (health(g) === "away") return { ok: false, msg: "The drive with this game is not connected" };
    if (g.store === "epic") { const r = await run("legendary", ["-y", "uninstall", g.id]); if (epicInstalled()[g.id]) return { ok: false, msg: whyFailed(r.all).msg }; }
    else {
      try { if (isDir(g.path) && !await removeFolder(g.path, g.id)) return { ok: false, msg: "That folder no longer looks like this game, so nothing was deleted" }; } catch (e) { return { ok: false, msg: "Some files could not be deleted. Close the game and try again" }; }
      fs.rmSync(at("gogdl", "heroic_gogdl", "manifests", g.id), { force: true }); fs.rmSync(at("support", g.id), { recursive: true, force: true });
    }
    delete data.games[key]; data.jobs = data.jobs.filter(j => j.key !== key); save(); tell(); return { ok: true, saves: LINUX };
  });

  /* Looks for new versions: twice a day, and an hour later again for a game that was being played. */
  async function checkUpdates() {
    const l = Object.values(data.games); if (!l.length || active || stopped) return;
    if (l.some(g => g.store === "epic") && signedIn("epic") && o.engines.has("legendary")) {
      const r = await run("legendary", ["list-installed", "--check-updates", "--tsv"]).catch(() => null);
      if (r && r.code === 0) for (const line of r.out.split(/\r?\n/)) { const c = line.split("\t"), g = data.games["epic:" + c[0]]; if (g && c.length >= 8) g.update = c[c.length - 4] === "True"; }
    }
    for (const g of l) if (g.store === "gog") try {
      const r = await o.fetch("https://content-system.gog.com/products/" + g.id + "/os/" + P.gog + "/builds?generation=2"), b = r.ok ? ((await r.json()).items || []).find(x => x.branch === null || x.branch === undefined) : null;
      if (b && g.version) { g.latest = String(b.build_id); g.update = g.latest !== g.version; }
    } catch (e) { /* offline: next time */ }
    data.checked = now(); save(); tell();
    for (const g of l) if (g.update && g.auto && !health(g) && !busyWith(g.key) && !await running(g)) redo(g.key, "update");
  }
  function schedule() {
    clearTimeout(checkTimer); if (stopped) return;
    const due = Object.values(data.games).some(g => g.update && g.auto) ? 36e5 : CHECK_EVERY, wait = Math.max(60000, data.checked + due - now());
    checkTimer = setTimeout(() => checkUpdates().catch(() => {}).finally(() => { if (data.checked + 60000 < now()) data.checked = now() - CHECK_EVERY + 36e5; schedule(); }), Math.min(wait, CHECK_EVERY)); if (checkTimer.unref) checkTimer.unref();
  }

  function start() { next(); schedule(); }
  function stop() { stopped = true; clearTimeout(timer); clearTimeout(checkTimer); clearTimeout(pushTimer); if (active) { active.stop = "quit"; const j = jobOf(active.key); if (j) j.state = "queued"; save(); kill(active.child); } }

  return { state, plan, getEngines, install, pause, resume, cancel, pauseAll, play, update, repair, setAuto, takeOver, uninstall, checkUpdates, start, stop, _data: () => data };
}

module.exports = { createGames, readProgress, whyFailed, setupScript, findTitle, drives, STORES };
