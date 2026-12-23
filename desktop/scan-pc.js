// Finds the games installed on a Linux PC, a Steam Deck or a Mac. The Windows app uses scan-pc.ps1 for the same job;
// both write the same pc-library.json, so the page needs no second code path.
//
// It only reads the launchers' own files, signs in to nothing and sends nothing anywhere. A store that is missing or
// cannot be read is reported as such and never stops the others.
//
// Linux: Steam (native, Flatpak and Snap), Heroic (Epic, GOG, Amazon and games added by hand), Lutris, itch.io, and
//        games in the desktop's own menu ("This PC").
// Mac:   Steam, Epic Games, GOG, Heroic, itch.io, and apps that say they are games ("This PC").
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const read = f => fs.readFileSync(f, "utf8");
const json = f => JSON.parse(read(f));
const isDir = p => { try { return fs.statSync(p).isDirectory(); } catch (e) { return false; } };
const isFile = p => { try { return fs.statSync(p).isFile(); } catch (e) { return false; } };
const list = p => { try { return fs.readdirSync(p); } catch (e) { return []; } };
const real = p => { try { return fs.realpathSync(p); } catch (e) { return p; } };
const norm = t => String(t || "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const gb = bytes => Number(bytes) > 0 ? Math.round(Number(bytes) / 2 ** 30 * 10) / 10 : undefined;
const shortId = t => "x" + crypto.createHash("sha256").update(String(t)).digest("hex").slice(0, 12);
const words = t => String(t).replace(/[-_]+/g, " ").replace(/\b\p{L}/gu, c => c.toUpperCase()).trim();

/* One value of Valve's text format: "name"  "Half-Life 2" */
function vdf(text, key) {
  const m = new RegExp('"' + key + '"\\s+"((?:[^"\\\\]|\\\\.)*)"', "i").exec(text);
  return m ? m[1].replace(/\\(.)/g, "$1") : "";
}

function places(platform, home) {
  const at = (...p) => path.join(home, ...p);
  if (platform === "darwin") {
    const lib = at("Library", "Application Support");
    return {
      steam: [path.join(lib, "Steam")],
      heroic: [path.join(lib, "heroic")], legendary: [at(".config", "legendary")], itch: [path.join(lib, "itch")], lutris: [],
      epic: path.join(lib, "Epic", "EpicGamesLauncher", "Data", "Manifests"),
      apps: ["/Applications", at("Applications")], menus: [],
    };
  }
  return {
    steam: [at(".local", "share", "Steam"), at(".steam", "steam"), at(".steam", "root"),
      at(".var", "app", "com.valvesoftware.Steam", ".local", "share", "Steam"), at(".var", "app", "com.valvesoftware.Steam", "data", "Steam"),
      at("snap", "steam", "common", ".local", "share", "Steam")],
    heroic: [at(".config", "heroic"), at(".var", "app", "com.heroicgameslauncher.hgl", "config", "heroic")],
    legendary: [at(".config", "legendary")],
    lutris: [at(".local", "share", "lutris", "pga.db"), at(".var", "app", "net.lutris.Lutris", "data", "lutris", "pga.db")],
    itch: [at(".config", "itch"), at(".var", "app", "io.itch.itch", "config", "itch")],
    epic: "", apps: [],
    menus: [at(".local", "share", "applications"), at(".local", "share", "flatpak", "exports", "share", "applications"),
      "/var/lib/flatpak/exports/share/applications", "/usr/local/share/applications", "/usr/share/applications"],
  };
}

const NOT_GAMES = /^(Steamworks Common Redistributables|Steam Linux Runtime|Proton\b|Steam Controller Configs)/;
function scanSteam(P, add) {
  const roots = [...new Set(P.steam.filter(isDir).map(real))];
  if (!roots.length) return false;
  const libs = new Set(roots);
  for (const r of roots) for (const f of [path.join(r, "steamapps", "libraryfolders.vdf"), path.join(r, "config", "libraryfolders.vdf")]) {
    if (!isFile(f)) continue;
    for (const m of read(f).matchAll(/"path"\s+"((?:[^"\\]|\\.)*)"/gi)) libs.add(real(m[1].replace(/\\(.)/g, "$1")));
  }
  const seen = new Set();
  for (const lib of libs) {
    const apps = path.join(lib, "steamapps");
    for (const name of list(apps)) {
      if (!/^appmanifest_\d+\.acf$/.test(name)) continue;
      try {
        const t = read(path.join(apps, name)), id = vdf(t, "appid"), title = vdf(t, "name"), last = Number(vdf(t, "LastPlayed"));
        if (!/^\d+$/.test(id) || !title || seen.has(id) || NOT_GAMES.test(title)) continue;
        seen.add(id);
        add("Steam", id, title, "steam://rungameid/" + id, { steam: id, lp: last ? last * 1000 : undefined, gb: gb(vdf(t, "SizeOnDisk")) });
      } catch (e) { /* one unreadable file */ }
    }
  }
}

/* Heroic keeps what is installed per store; GOG and Amazon list only ids there, their titles are in its library caches. */
function scanHeroic(P, add) {
  const roots = P.heroic.filter(isDir);
  if (!roots.length && !P.legendary.some(isDir)) return false;
  const seen = new Set();
  const put = (runner, id, title, extra) => { id = String(id || ""); const k = runner + ":" + id; if (!id || !title || seen.has(k)) return; seen.add(k); add("Heroic", id, title, "heroic://launch/" + runner + "/" + encodeURIComponent(id), extra); };
  const each = (file, take) => { if (isFile(file)) try { take(json(file)); } catch (e) {} };
  const epic = j => { for (const [id, g] of Object.entries(j || {})) if (g && g.title && !g.is_dlc) put("legendary", id, g.title, { gb: gb(g.install_size) }); };
  for (const r of roots) {
    each(path.join(r, "legendaryConfig", "legendary", "installed.json"), epic);
    const titles = {};
    for (const [f, k] of [["gog_library.json", "games"], ["nile_library.json", "library"]]) each(path.join(r, "store_cache", f), j => {
      const l = Array.isArray(j[k]) ? j[k] : j[k] && j[k].value;
      for (const g of Array.isArray(l) ? l : []) if (g && g.app_name && g.title) titles[k + g.app_name] = g.title;
    });
    each(path.join(r, "gog_store", "installed.json"), j => { for (const g of j.installed || []) if (g && !g.is_dlc) put("gog", g.appName, titles["games" + g.appName]); });
    each(path.join(r, "nile_config", "nile", "installed.json"), j => { for (const g of Array.isArray(j) ? j : []) if (g) put("nile", g.id, titles["library" + g.id]); });
    each(path.join(r, "sideload_apps", "library.json"), j => { for (const g of j.games || []) if (g && g.is_installed !== false) put("sideload", g.app_name, g.title); });
  }
  // The older shared place of Heroic's Epic part, also used by Legendary on its own
  if (roots.length) for (const d of P.legendary) each(path.join(d, "installed.json"), epic);
}

function scanLutris(P, add, o) {
  const dbs = P.lutris.filter(isFile);
  if (!dbs.length) return false;
  const { DatabaseSync } = o.sqlite || require("node:sqlite");
  for (const f of dbs) {
    const db = new DatabaseSync(f, { readOnly: true });
    try {
      for (const g of db.prepare("SELECT id, name, lastplayed, service FROM games WHERE installed = 1 AND name IS NOT NULL").all()) {
        if (g.service === "steam") continue;                       // Steam itself already lists these
        add("Lutris", g.id, g.name, "lutris:rungameid/" + g.id, { lp: Number(g.lastplayed) ? Number(g.lastplayed) * 1000 : undefined });
      }
    } finally { db.close(); }
  }
}

function scanItch(P, add) {
  const roots = P.itch.filter(isDir);
  if (!roots.length) return false;
  for (const r of roots) for (const n of list(path.join(r, "apps"))) if (!/^(downloads|\.)/.test(n) && isDir(path.join(r, "apps", n))) add("itch.io", n, words(n), "");
}

function scanEpicMac(P, add) {
  if (!P.epic || !isDir(P.epic)) return false;
  for (const n of list(P.epic)) {
    if (!n.endsWith(".item")) continue;
    try {
      const j = json(path.join(P.epic, n));
      if (!j.DisplayName || !j.AppName || (j.MainGameAppName && j.MainGameAppName !== j.AppName)) continue;       // add-ons
      if (Array.isArray(j.AppCategories) && !j.AppCategories.includes("games")) continue;                          // engines, tools
      const id = j.CatalogNamespace && j.CatalogItemId ? `${j.CatalogNamespace}:${j.CatalogItemId}:${j.AppName}` : j.AppName;
      add("Epic Games", j.AppName, j.DisplayName, "com.epicgames.launcher://apps/" + encodeURIComponent(id) + "?action=launch&silent=true", { gb: gb(j.InstallSize) });
    } catch (e) {}
  }
}

/* The Linux desktop's menu: programs filed under Games. Launchers, and shortcuts that only start a launcher's game
   (already listed above), are left out. */
const LAUNCHERS = /(^|[./-])(steam|heroic|heroicgameslauncher|lutris|itch|bottles|protonup|protonplus|protontricks|gamemode|gamehub|minigalaxy|playonlinux|retrodeck|spotlootwin|mangohud|goverlay|antimicrox|sc-controller|discover)\b/i;
function desktopEntry(text) {
  const out = {}; let on = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*\[/.test(line)) { on = line.trim() === "[Desktop Entry]"; continue; }
    const m = on && /^([A-Za-z-]+)\s*=\s*(.*)$/.exec(line); if (m && !(m[1] in out)) out[m[1]] = m[2].trim();
  }
  return out;
}
function scanMenus(P, add, o) {
  const dirs = P.menus.filter(isDir);
  if (!dirs.length) return false;
  const seen = new Set();
  for (const d of dirs) for (const n of list(d)) {
    if (!n.endsWith(".desktop") || seen.has(n)) continue;
    seen.add(n);                                                    // the user's own copy of an entry comes first and wins
    try {
      const e = desktopEntry(read(path.join(d, n)));
      if (e.Type !== "Application" || !e.Name || !e.Exec || e.NoDisplay === "true" || e.Hidden === "true") continue;
      if (!String(e.Categories || "").split(";").includes("Game") || /\b(steam|heroic|lutris):/i.test(e.Exec) || LAUNCHERS.test(n)) continue;
      if (o.have.has(norm(e.Name))) continue;
      const file = path.join(d, n), id = shortId(file);
      add("This PC", id, e.Name, "", { local: true }); o.launch[id] = file;
    } catch (x) {}
  }
}

/* Mac apps: a GOG game carries goggame-<id>.info inside; other games name a games category in their Info.plist. */
async function scanMacApps(P, addGog, add, o) {
  let any = false;
  for (const d of P.apps) for (const n of list(d)) {
    if (!n.endsWith(".app")) continue;
    const app = path.join(d, n), res = path.join(app, "Contents", "Resources");
    const gog = list(res).find(x => /^goggame-\d+\.info$/.test(x));
    if (gog) { try { const j = json(path.join(res, gog)); any = true; if (j.name) addGog("GOG", j.gameId || gog.slice(8, -5), j.name, "goggalaxy://openGameView/" + (j.gameId || gog.slice(8, -5))); } catch (e) {} continue; }
    if (LAUNCHERS.test(n) || !isFile(path.join(app, "Contents", "Info.plist"))) continue;
    let p = null; try { p = await o.plist(path.join(app, "Contents", "Info.plist")); } catch (e) { continue; }
    if (!p || !/^public\.app-category\.([a-z-]+-)?games$/.test(String(p.LSApplicationCategoryType || ""))) continue;
    const title = p.CFBundleDisplayName || p.CFBundleName || n.slice(0, -4);
    if (o.have.has(norm(title))) continue;
    const id = shortId(app); add("This PC", id, title, "", { local: true }); o.launch[id] = app;
  }
  return any;
}

/**
 * @param {object} o
 * @param {string} o.platform   "linux" or "darwin"
 * @param {string} o.home       the user's home folder
 * @param {object} [o.places]   other places to look (tests)
 * @param {(file: string) => Promise<object>} [o.plist]   reads a Mac Info.plist
 * @returns {Promise<{library: object, launch: object}>}  pc-library.json, and where each stand-alone game starts (stays on this PC)
 */
async function scan(o) {
  const P = { ...places(o.platform, o.home), ...(o.places || {}) };
  const games = [], stores = {}, launch = {}, have = new Set();
  const add = (s, id, t, link, extra) => {
    const g = { t: String(t).trim(), s, id: String(id), link: link || "", installed: true };
    for (const [k, v] of Object.entries(extra || {})) if (v !== undefined && v !== "") g[k] = v;
    if (g.t) { games.push(g); have.add(norm(g.t)); }
  };
  const run = async (name, fn) => {
    const before = games.length;
    try { const r = await fn(); stores[name] = r === false ? { ok: false, found: false, n: 0 } : { ok: true, found: true, n: games.length - before }; }
    catch (e) { games.length = before; stores[name] = { ok: false, found: true, n: 0, error: String(e && e.message || e).slice(0, 160) }; }
  };
  await run("Steam", () => scanSteam(P, add));
  await run("Heroic", () => scanHeroic(P, add));
  await run("itch.io", () => scanItch(P, add));
  if (o.platform === "darwin") {
    await run("Epic Games", () => scanEpicMac(P, add));
    let gog = false; const gogGames = [];
    await run("This PC", async () => { gog = await scanMacApps(P, (...a) => gogGames.push(a), add, { have, launch, plist: o.plist || (async () => null) }); });
    await run("GOG", () => { if (!gog) return false; gogGames.forEach(a => add(...a)); });
  } else {
    await run("Lutris", () => scanLutris(P, add, o));
    await run("This PC", () => scanMenus(P, add, { have, launch }));
  }
  return { library: { app: "free-games-radar-scan", v: 1, at: (o.now || Date.now)(), stores, tools: [], games }, launch };
}

module.exports = { scan, places, vdf, desktopEntry };
