// The programs that download and start Epic and GOG games: Legendary (Epic), gogdl (GOG) and, on Linux, umu (Proton).
// All three are free and open source (GPL-3.0) and stay separate programs; SpotLootWin runs them and reads what they say.
// None of them is in the installer. Each is fetched once, from its own project's GitHub release, when the first game
// needs it. The exact version and its SHA-256 are written here, and a file that does not match is never run.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const LEGENDARY = "https://github.com/legendary-gl/legendary/releases/download/0.21.1/";
const GOGDL = "https://github.com/Heroic-Games-Launcher/heroic-gogdl/releases/download/v1.4.1/";
const f = (base, file, size, sha256) => ({ url: base + file, size, sha256 });
const ENGINES = {
  legendary: { name: "Legendary", store: "Epic Games", version: "0.21.1", home: "https://github.com/legendary-gl/legendary", files: {
    "win32-x64": f(LEGENDARY, "legendary_windows_x64.exe", 17654404, "6be77857dc0a6dd33ea7442ce8b5291944ec6da53757f81ca95b57ce794baf5b"),
    "win32-arm64": f(LEGENDARY, "legendary_windows_arm64.exe", 17147114, "5ca178d75713cb92ee24daa5df1905c75f05b8b403383669ca7aa32a5809fba3"),
    "linux-x64": f(LEGENDARY, "legendary_linux_x64", 3093622, "dbed33bbe96031e65858233e4badf0a1d401bb6cb0cc995d1237cf3a0c826a45"),
    "linux-arm64": f(LEGENDARY, "legendary_linux_arm64", 2999455, "e901cb52ada10d5cef6ffb2a0985099958124457bfb455a571023d1e042143d9"),
    "darwin-x64": f(LEGENDARY, "legendary_macOS_x64", 15566864, "3dfab50277284b5bb0104f8710e4ff1d9ff00c992e44f5843fd0c977c5cc99c4"),
    "darwin-arm64": f(LEGENDARY, "legendary_macOS_arm64", 15275984, "d87978321dba9cb731fab40c72f0a30bed55baca8b5341ab21024c5733cd837e"),
  } },
  gogdl: { name: "gogdl", store: "GOG", version: "1.4.1", home: "https://github.com/Heroic-Games-Launcher/heroic-gogdl", files: {
    "win32-x64": f(GOGDL, "gogdl_windows_x86_64.exe", 12474370, "ae91ff7fd5dab8d1231b374cfe6f4c8802cee26a20016f2f34b527df033f1861"),
    "win32-arm64": f(GOGDL, "gogdl_windows_arm64.exe", 12299453, "b11daf5afc18cd4571a2b984c508f5ce98b1e3ad3b6053ccf794c2cce9b22a5b"),
    "linux-x64": f(GOGDL, "gogdl_linux_x86_64", 986614, "685d550ee0ccc509e368da375822a44226206ffe39c5ed1bb8967014aab3dd2c"),
    "linux-arm64": f(GOGDL, "gogdl_linux_arm64", 978508, "3c7cb0ebda58b1cd13797f422cfe5dcc058df72f5a0d5160ed6c9f9862758428"),
    "darwin-x64": f(GOGDL, "gogdl_macOS_x86_64", 11720496, "9119a5c938b0734f80cb51d6640bb8c158bcef67059a0445c82f8ade42ce48a2"),
    "darwin-arm64": f(GOGDL, "gogdl_macOS_arm64", 12098240, "5ddf2ae5382c8366ff97a48f7472bc3f60fe9cfb05cc9884282ca0e9bcfdd32f"),
  } },
  // Runs Windows games on Linux and the Steam Deck through Proton, which it fetches itself on the first start.
  umu: { name: "umu", store: "", version: "1.4.4", home: "https://github.com/Open-Wine-Components/umu-launcher", unpack: "umu/umu-run", files: {
    "linux-x64": f("https://github.com/Open-Wine-Components/umu-launcher/releases/download/1.4.4/", "umu-launcher-1.4.4-zipapp.tar", 430080, "eb590691841f7fad3fc3ad8fd5db4ccb87849fe7948e62b28ece7a4ee48cc851"),
  } },
};

/* One file out of a plain tar archive. */
function untar(buf, name) {
  for (let at = 0; at + 512 <= buf.length;) {
    const text = (from, len) => buf.toString("utf8", at + from, at + from + len).replace(/\0[\s\S]*$/, "");
    const n = text(0, 100); if (!n) return null;
    const size = parseInt(text(124, 12).trim(), 8) || 0;
    if (n.replace(/^\.\//, "") === name) return buf.subarray(at + 512, at + 512 + size);
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return null;
}

/**
 * @param {object} o
 * @param {string} o.dir        where the programs are kept
 * @param {(url: string) => Promise<Response>} o.fetch
 * @param {object} [o.list]     other programs (tests)
 */
function createEngines(o) {
  const platform = o.platform || process.platform, arch = o.arch || process.arch, list = o.list || ENGINES;
  const file = id => { const e = list[id]; return path.join(o.dir, id + "-" + e.version + (platform === "win32" ? ".exe" : "")); };
  const pick = id => (list[id] && list[id].files[platform + "-" + arch]) || null;
  const has = id => { try { return !!pick(id) && fs.statSync(file(id)).size > 0; } catch (e) { return false; } };
  const info = id => { const e = list[id], p = pick(id); return e && p ? { id, name: e.name, version: e.version, size: p.size, home: e.home } : null; };
  const busy = {};

  /* Fetch, check, and only then put it in place. */
  function get(id, onPercent = () => {}) {
    if (has(id)) return Promise.resolve(file(id));
    if (!busy[id]) busy[id] = (async () => {
      const e = list[id], want = pick(id);
      if (!want) throw new Error("There is no " + e.name + " for this computer");
      const r = await o.fetch(want.url);
      if (!r.ok || !r.body) throw new Error("GitHub did not send " + e.name + " (" + r.status + ")");
      const parts = []; let n = 0;
      for await (const c of r.body) { n += c.length; if (n > want.size) break; parts.push(c); onPercent(Math.floor(n / want.size * 100)); }
      let buf = Buffer.concat(parts);
      if (n !== want.size || crypto.createHash("sha256").update(buf).digest("hex") !== want.sha256) throw new Error(e.name + " did not match its checksum, so it was thrown away");
      if (e.unpack) { buf = untar(buf, e.unpack); if (!buf) throw new Error(e.name + " could not be unpacked"); }
      fs.mkdirSync(o.dir, { recursive: true });
      const to = file(id), tmp = to + ".new";
      fs.writeFileSync(tmp, buf, { mode: 0o755 }); fs.renameSync(tmp, to);
      for (const old of fs.readdirSync(o.dir)) if (old.startsWith(id + "-") && path.join(o.dir, old) !== to) fs.rmSync(path.join(o.dir, old), { force: true });
      return to;
    })().finally(() => { delete busy[id]; });
    return busy[id];
  }
  return { has, get, info, file };
}

module.exports = { createEngines, ENGINES, untar };
