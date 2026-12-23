// The app on Linux, Steam Deck and Mac (desktop/scan-pc.js, pc-helper.js, platform.js).
// What the user would notice: games installed through Steam, Heroic, Lutris and on their own all show up once; only the
// app's own page can start one; clips stay inside their folder; the menu entry and start-at-sign-in follow the switch.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
const require = createRequire(import.meta.url);
const { scan, desktopEntry } = require("../desktop/scan-pc.js");
const { createPcHelper } = require("../desktop/pc-helper.js");
const plat = require("../desktop/platform.js");
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "slw-unix-"));
const put = (root, file, text) => { const f = path.join(root, file); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof text === "string" ? text : JSON.stringify(text)); return f; };
const acf = (id, name, extra = "") => `"AppState"\n{\n\t"appid"\t\t"${id}"\n\t"name"\t\t"${name}"\n${extra}}\n`;
const by = (lib, s) => lib.games.filter(g => g.s === s).map(g => g.t).sort();

{ // Linux
  const home = tmp(), card = tmp(), menus = path.join(home, "menus");
  put(home, ".local/share/Steam/steamapps/libraryfolders.vdf", `"libraryfolders"\n{\n"0"\n{\n"path"\t\t"${home}/.local/share/Steam"\n}\n"1"\n{\n"path"\t\t"${card}"\n}\n}`);
  put(home, ".local/share/Steam/steamapps/appmanifest_11.acf", acf(11, "Sample \\\"Quest\\\"", '\t"LastPlayed"\t\t"1700000000"\n\t"SizeOnDisk"\t\t"2147483648"\n'));
  put(home, ".local/share/Steam/steamapps/appmanifest_12.acf", acf(12, "Proton 9.0"));
  put(card, "steamapps/appmanifest_13.acf", acf(13, "On The Card"));
  fs.mkdirSync(path.join(home, ".steam")); fs.symlinkSync(path.join(home, ".local/share/Steam"), path.join(home, ".steam/steam"));   // the usual second name for the same folder
  const H = ".var/app/com.heroicgameslauncher.hgl/config/heroic/";
  put(home, H + "legendaryConfig/legendary/installed.json", { Fern: { title: "Epic Freebie", install_size: 1073741824 }, FernDlc: { title: "Epic Extra", is_dlc: true } });
  put(home, H + "store_cache/gog_library.json", { games: [{ app_name: "77", title: "GOG Gift" }] });
  put(home, H + "gog_store/installed.json", { installed: [{ appName: "77" }, { appName: "78" }] });
  put(home, H + "nile_config/nile/installed.json", "{broken");
  put(menus, "tux.desktop", "[Desktop Entry]\nType=Application\nName=Tux Racer\nName[de]=Tux\nExec=tux\nCategories=Game;ArcadeGame;\n[Desktop Action x]\nName=Other\n");
  put(menus, "steam.desktop", "[Desktop Entry]\nType=Application\nName=Steam\nExec=steam\nCategories=Game;\n");
  put(menus, "Sample.desktop", "[Desktop Entry]\nType=Application\nName=Anything\nExec=steam steam://rungameid/11\nCategories=Game;\n");
  put(menus, "gift.desktop", "[Desktop Entry]\nType=Application\nName=GOG Gift\nExec=gift\nCategories=Game;\n");
  put(menus, "edit.desktop", "[Desktop Entry]\nType=Application\nName=Editor\nExec=edit\nCategories=Utility;\n");
  put(home, ".local/share/lutris/pga.db", "");
  const rows = [{ id: 5, name: "Lutris Game", lastplayed: 1700000000, service: null }, { id: 6, name: "Sample Quest", lastplayed: 0, service: "steam" }];
  const sqlite = { DatabaseSync: class { constructor(f, x) { assert.equal(x.readOnly, true); } prepare() { return { all: () => rows }; } close() {} } };
  const { library, launch } = await scan({ platform: "linux", home, places: { menus: [menus] }, sqlite });
  assert.equal(library.app, "free-games-radar-scan");
  assert.deepEqual(by(library, "Steam"), ["On The Card", 'Sample "Quest"']);
  const q = library.games.find(g => g.id === "11"); assert.deepEqual([q.link, q.lp, q.gb], ["steam://rungameid/11", 1700000000000, 2]);
  assert.deepEqual(by(library, "Heroic"), ["Epic Freebie", "GOG Gift"]);
  assert.equal(library.games.find(g => g.t === "GOG Gift").link, "heroic://launch/gog/77");
  assert.deepEqual(by(library, "Lutris"), ["Lutris Game"]);
  assert.deepEqual(by(library, "This PC"), ["Tux Racer"]);
  assert.deepEqual(Object.values(launch), [path.join(menus, "tux.desktop")]);
  assert.equal(library.stores["itch.io"].found, false);
  // a store that cannot be read says so and takes nothing else down
  const bad = await scan({ platform: "linux", home, places: { menus: [menus] }, sqlite: { DatabaseSync: class { constructor() { throw new Error("locked"); } } } });
  assert.deepEqual([bad.library.stores.Lutris.ok, bad.library.stores.Lutris.error, bad.library.stores.Steam.n], [false, "locked", 2]);
  // nothing installed at all
  const none = await scan({ platform: "linux", home: tmp(), places: { menus: [] } });
  assert.equal(none.library.games.length, 0); assert.ok(Object.values(none.library.stores).every(s => !s.found));
}
{ // the database Lutris really uses, where this Node has SQLite
  let S = null; try { S = require("node:sqlite"); } catch (e) {}
  if (S) { const home = tmp(), f = path.join(home, ".local/share/lutris/pga.db"); fs.mkdirSync(path.dirname(f), { recursive: true });
    const db = new S.DatabaseSync(f); db.exec("CREATE TABLE games(id INTEGER PRIMARY KEY, name TEXT, installed INTEGER, lastplayed INTEGER, service TEXT); INSERT INTO games VALUES(1,'Yes',1,0,NULL),(2,'No',0,0,NULL)"); db.close();
    assert.deepEqual(by((await scan({ platform: "linux", home, places: { menus: [] } })).library, "Lutris"), ["Yes"]); }
}
{ // Mac
  const home = tmp(), apps = tmp(), lib = "Library/Application Support/";
  put(home, lib + "Steam/steamapps/appmanifest_21.acf", acf(21, "Mac Steam Game"));
  put(home, lib + "Epic/EpicGamesLauncher/Data/Manifests/a.item", { DisplayName: "Mac Epic Game", AppName: "Hawk", CatalogNamespace: "n", CatalogItemId: "c", AppCategories: ["public", "games"] });
  put(home, lib + "Epic/EpicGamesLauncher/Data/Manifests/b.item", { DisplayName: "Engine", AppName: "UE", AppCategories: ["engines"] });
  put(apps, "Gog Thing.app/Contents/Resources/goggame-99.info", { gameId: "99", name: "Mac GOG Game" });
  for (const [n, c] of [["Chess", "public.app-category.board-games"], ["Arcade", "public.app-category.games"], ["Notes", "public.app-category.productivity"], ["Steam", "public.app-category.games"]]) put(apps, n + ".app/Contents/Info.plist", { CFBundleName: n, LSApplicationCategoryType: c });
  const { library, launch } = await scan({ platform: "darwin", home, places: { apps: [apps] }, plist: async f => JSON.parse(fs.readFileSync(f, "utf8")) });
  assert.deepEqual(by(library, "Steam"), ["Mac Steam Game"]); assert.deepEqual(by(library, "GOG"), ["Mac GOG Game"]);
  assert.equal(library.games.find(g => g.s === "Epic Games").link, "com.epicgames.launcher://apps/n%3Ac%3AHawk?action=launch&silent=true"); assert.deepEqual(by(library, "Epic Games"), ["Mac Epic Game"]);
  assert.deepEqual(by(library, "This PC"), ["Arcade", "Chess"]); assert.equal(Object.keys(launch).length, 2);
}
{ // the local server
  const root = tmp(), videos = tmp(), started = [], opened = [], game = put(tmp(), "g.desktop", "x");
  put(root, "index.html", "<title>hi</title>"); put(root, "serve.ps1", "x"); put(root, ".version", "1"); put(root, "pc-launch.json", "{}"); put(path.dirname(root), "outside-" + path.basename(root) + ".txt", "secret");
  let scans = 0;
  const h = createPcHelper({ root, videos, ports: [0], scan: async () => { scans++; return { library: { games: [], n: scans }, launch: { x1: game } }; }, start: async t => { started.push(t); }, open: f => opened.push(f), reveal: f => opened.push("show " + f) });
  const base = await h.start(), port = new URL(base).port;
  const ask = (p, { method = "GET", headers = {} } = {}) => new Promise((ok, no) => http.request({ host: "127.0.0.1", port, path: p, method, headers: { host: "localhost:" + port, ...headers } }, r => { let b = ""; r.on("data", d => b += d); r.on("end", () => ok({ s: r.statusCode, b, j: () => JSON.parse(b) })); }).on("error", no).end());
  assert.equal((await ask("/")).b, "<title>hi</title>"); assert.equal((await ask("/pc-library.json")).j().n, 1); put(root, "tv/index.html", "tv"); assert.equal((await ask("/tv/")).b, "tv");
  for (const p of ["/serve.ps1", "/.version", "/pc-launch.json", "/PC-LAUNCH.JSON", "/..%2foutside-" + path.basename(root) + ".txt", "/..%5coutside-" + path.basename(root) + ".txt", "/%2e%2e/%2e%2e/etc/passwd", "/nothing"]) assert.equal((await ask(p)).s, 404, p + " is not served");
  assert.equal((await ask("/", { headers: { host: "evil.example:" + port } })).s, 403, "another name for this computer is turned away");
  assert.equal((await ask("/session.json", { headers: { origin: "https://evil.example" } })).s, 403);
  const s = (await ask("/session.json")).j(), T = { "x-fgr-token": s.token }, post = (p, headers = T) => ask(p, { method: "POST", headers });
  assert.deepEqual([s.launch, s.rescan, s.clips], [true, true, 2]);
  assert.equal((await post("/launch?id=x1", {})).s, 403, "no token, no start"); assert.equal((await ask("/launch?id=x1", { headers: T })).s, 403);
  assert.equal((await post("/launch?id=x1", { ...T, origin: "https://evil.example" })).s, 403); assert.equal((await post("/launch?id=constructor")).s, 404);
  assert.deepEqual(started, []); assert.equal((await post("/launch?id=x1")).s, 204); assert.deepEqual(started, [game]);
  assert.equal((await post("/rescan")).s, 204); assert.equal((await ask("/pc-library.json")).j().n, 2);
  // clips
  assert.deepEqual((await post("/clips")).j().exists, false); assert.equal((await post("/clipsdir")).j().exists, true);
  const dir = path.join(videos, "SpotLootWin Clips"); put(dir, "win.mp4", "v"); put(dir, "notes.txt", "n");
  const c = (await post("/clips")).j().clips; assert.deepEqual(c.map(x => x.n), ["win.mp4"]);
  assert.equal((await post("/clipmove?id=c1&game=" + encodeURIComponent("../../Half: Life"))).s, 204);
  const moved = (await post("/clips")).j().clips[0]; assert.ok(moved.p.startsWith(dir + path.sep) && !moved.d.includes(".."), "a clip never leaves the clips folder");
  assert.equal((await post("/clip?id=c1&do=open")).s, 204); assert.equal((await post("/clip?id=c9&do=open")).s, 404); assert.deepEqual(opened, [moved.p]);
  h.stop();
}
{ // the menu entry, start at sign-in, Game Mode, Add to Steam
  const home = tmp(), icon = put(home, "i.png", "png"), exe = '/home/u/My "Apps"/SpotLootWin.AppImage';
  const file = plat.linuxMenu({ home, exe, iconFrom: icon, env: {} }), e = desktopEntry(fs.readFileSync(file, "utf8"));
  assert.equal(file, path.join(home, ".local/share/applications/io.github.spotlootwin.spotlootwin.desktop")); assert.equal(JSON.parse(fs.readFileSync("desktop/package.json","utf8")).desktopName, plat.APP_ID + ".desktop"); assert.ok(fs.readFileSync("desktop/linux/" + plat.APP_ID + ".metainfo.xml","utf8").includes("<id>" + plat.APP_ID + "</id>")); assert.equal(e.Name, "SpotLootWin"); assert.ok(e.Exec.startsWith('"/home/u/My \\\\"Apps')); assert.ok(fs.existsSync(e.Icon));
  const login = plat.linuxLogin({ home, exe, icon: "x", env: {} });
  login.setLoginItemSettings({ openAtLogin: true, args: ["--hidden"] }); assert.match(fs.readFileSync(login.file, "utf8"), /AppImage" --hidden\n/);
  login.setLoginItemSettings({ openAtLogin: false }); login.setLoginItemSettings({ openAtLogin: false }); assert.equal(fs.existsSync(login.file), false);
  assert.equal(plat.inGameMode({ XDG_CURRENT_DESKTOP: "gamescope" }, "linux"), true); assert.equal(plat.inGameMode({ XDG_CURRENT_DESKTOP: "KDE" }, "linux"), false);
  assert.equal(plat.linuxExe({ APPIMAGE: "/a.AppImage" }, "/tmp/.mount/x"), "/a.AppImage");
  const ran = []; await plat.addToSteam({ file: "/x y.desktop", exists: () => true, run: async (f, a) => ran.push([f, a]), openLink: () => assert.fail() }); assert.deepEqual(ran, [["/usr/bin/steamos-add-to-steam", ["/x y.desktop"]]]);
}
{ // new versions on a Mac
  const R = (tag, files, x = {}) => ({ tag_name: tag, html_url: "https://github.com/x/" + tag, assets: files.map(name => ({ name })), ...x });
  const l = [R("v0.1.20", ["a.exe"]), R("v0.1.19", ["SpotLootWin-Mac-arm64.dmg"]), R("v0.1.9", ["a.dmg"]), R("v0.2.0", ["a.dmg"], { draft: true }), R("android-test", ["a.dmg"])];
  assert.equal(plat.newestRelease(l, "0.1.10", /\.dmg$/).version, "0.1.19"); assert.equal(plat.newestRelease(l, "0.1.19", /\.dmg$/), null); assert.equal(plat.newestRelease({ message: "limit" }, "0.1.1", /\.dmg$/), null);
}
console.log("app-linux-mac: ok");
