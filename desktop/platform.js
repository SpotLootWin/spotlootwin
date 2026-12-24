// What differs between Windows, Linux (Steam Deck included) and Mac, in one place: starting games and opening files,
// the menu entry and start-at-sign-in on Linux, "Add to Steam", and the new-version check on a Mac.
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const APP_ID = "io.github.spotlootwin.spotlootwin";   // the Linux name: app stores want owner, then repository
const NAMES = { win32: "Windows", darwin: "macOS", linux: "Linux" };

/* Steam's full-screen Game Mode (Steam Deck and other SteamOS handhelds): one app at a time, no tray, controller first. */
const inGameMode = (env = process.env, platform = process.platform) => platform === "linux" && (/gamescope/i.test(env.XDG_CURRENT_DESKTOP || "") || env.SteamGamepadUI === "1");

/* The program Linux should start: the AppImage file itself, not the temporary folder it unpacks to. */
const linuxExe = (env = process.env, exec = process.execPath) => env.APPIMAGE || exec;

/* A path inside an Exec= line of a .desktop file (freedesktop.org's quoting rules). */
const quote = p => '"' + String(p).replace(/(["`$\\])/g, "\\$1").replace(/\\/g, "\\\\").replace(/%/g, "%%") + '"';
function entry({ exe, args = [], icon, hidden = false, name = "SpotLootWin" }) {
  return ["[Desktop Entry]", "Type=Application", "Name=" + name, "Comment=" + (name === "SpotLootWin" ? "Every free game, every game you own, one place" : "Play it with SpotLootWin"),
    "Exec=" + [quote(exe), ...args].join(" "), "Icon=" + icon, "Terminal=false", "Categories=Game;", ...(name === "SpotLootWin" ? ["StartupWMClass=" + APP_ID] : []), ...(hidden ? ["X-GNOME-Autostart-enabled=true"] : []), ""].join("\n");
}
function writeIfNew(file, text) {
  try { if (fs.readFileSync(file, "utf8") === text) return false; } catch (e) {}
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text, { mode: 0o755 }); return true;
}

/* An AppImage installs nothing, so the app puts itself in the menu, and corrects the entry when the file was moved. */
function linuxMenu({ home, exe, iconFrom, env = process.env }) {
  const data = env.XDG_DATA_HOME || path.join(home, ".local", "share");
  const icon = path.join(data, "icons", "hicolor", "512x512", "apps", APP_ID + ".png"), file = path.join(data, "applications", APP_ID + ".desktop");
  fs.mkdirSync(path.dirname(icon), { recursive: true }); fs.copyFileSync(iconFrom, icon);
  writeIfNew(file, entry({ exe, icon }));
  return file;
}

/* Electron can register start-at-sign-in on Windows and Mac only; on Linux it is a file in the autostart folder.
   Same call as app.setLoginItemSettings, so background.js needs to know nothing about it. */
function linuxLogin({ home, exe, icon, env = process.env }) {
  const file = path.join(env.XDG_CONFIG_HOME || path.join(home, ".config"), "autostart", APP_ID + ".desktop");
  return { setLoginItemSettings({ openAtLogin, args }) { if (openAtLogin) writeIfNew(file, entry({ exe, args, icon, hidden: true })); else fs.rmSync(file, { force: true }); }, file };
}

/* "Add to Steam": Steam's own link for adding a program, the one SteamOS uses for its right-click "Add to Steam".
   Steam shows the new entry itself; nothing in Steam's files is changed by us. */
async function addToSteam({ file, run, openLink, exists = fs.existsSync }) {
  const helper = "/usr/bin/steamos-add-to-steam";
  if (exists(helper)) return run(helper, [file]);
  fs.writeFileSync("/tmp/addnonsteamgamefile", "");                  // Steam only accepts the link while this file is there
  return openLink("steam://addnonsteamgame/" + encodeURIComponent(file));
}

/* Start a game the scan found: a menu entry on Linux, an app on a Mac. */
const startCommand = (target, platform = process.platform) => platform === "darwin" ? ["/usr/bin/open", [target]] : ["gio", ["launch", target]];

/* What an AI assistant that speaks MCP needs to start scripts/mcp.mjs: this app's own program, run as plain Node, so
   nothing else has to be installed. Pasted into the assistant's settings by the user. */
const assistantSetup = ({ exe, folder }) => JSON.stringify({ mcpServers: { spotlootwin: { command: exe, args: [path.join(folder, "scripts", "mcp.mjs"), folder], env: { ELECTRON_RUN_AS_NODE: "1" } } } }, null, 2);

/* Newer than this version? Both "0.1.15"-like. */
function newer(a, b) {
  const n = v => String(v).replace(/^v/, "").split(".").map(Number), x = n(a), y = n(b);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}
/* The newest release that has a file for this system, or null. For a Mac, where an app without a paid Apple certificate
   may not replace itself: the page then says where to get the new version. */
function newestRelease(list, current, file) {
  let best = null;
  for (const r of Array.isArray(list) ? list : []) {
    if (!r || r.draft || !/^v\d+\.\d+\.\d+$/.test(r.tag_name || "") || !(r.assets || []).some(a => file.test(a.name || ""))) continue;
    if (newer(r.tag_name, best ? best.version : current)) best = { version: r.tag_name.slice(1), url: r.html_url };
  }
  return best;
}

module.exports = { APP_ID, NAMES, inGameMode, linuxExe, entry, linuxMenu, linuxLogin, addToSteam, startCommand, assistantSetup, newer, newestRelease };
