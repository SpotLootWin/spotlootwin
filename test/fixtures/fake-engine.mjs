// Stands in for Legendary and gogdl in test/app-games.mjs: takes the same commands, prints the same lines and keeps the
// same files (installed.json, goggame-<id>.info), without a store or a network. "mode" files in its folder steer it.
import fs from "node:fs";
import path from "node:path";
const [engine, ...argv] = process.argv.slice(2), dir = process.env.GOGDL_CONFIG_PATH.replace(/[\\/]gogdl$/, ""), L = process.env.LEGENDARY_CONFIG_PATH;
const mode = n => fs.existsSync(path.join(dir, "mode-" + n)), say = t => process.stderr.write(t + "\n"), opt = n => argv[argv.indexOf(n) + 1];
fs.appendFileSync(path.join(dir, "calls.log"), JSON.stringify([engine, ...argv]) + "\n");
const write = (f, d) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof d === "string" ? d : JSON.stringify(d)); };
const read = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return d; } };
const wait = ms => new Promise(r => setTimeout(r, ms));
async function progress(total) {
  for (let i = 1; i <= 10; i++) {
    say(`[DLManager] INFO: = Progress: ${(i * 10).toFixed(2)}% (${i}/10), Running for 00:00:0${i % 10}, ETA: 00:01:${String(60 - i * 5).padStart(2, "0")}`);
    say(`[DLManager] INFO:  - Downloaded: ${(total * i / 10).toFixed(2)} MiB, Written: ${(total * i / 10).toFixed(2)} MiB`);
    say(`[DLManager] INFO:  + Download\t- 25.50 MiB/s (raw) / 30.00 MiB/s (decompressed)`);
    if (mode("drop") && i === 3) { fs.rmSync(path.join(dir, "mode-drop")); say("requests.exceptions.ConnectionError: Max retries exceeded with url"); process.exit(1); }
    await wait(mode("slow") ? 200 : 5);
  }
}
if (engine === "legendary") {
  const inst = path.join(L, "installed.json"), args = argv.filter(a => a !== "-y"), cmd = args[0], id = args[1];
  if (cmd === "auth") { if (args[2] === "good-code") write(path.join(L, "user.json"), { access_token: "x" }); else say("[cli] ERROR: Login attempt failed"); process.exit(0); }
  if (!fs.existsSync(path.join(L, "user.json")) || mode("expired")) { fs.rmSync(path.join(dir, "mode-expired"), { force: true }); say("ValueError: No saved credentials"); process.exit(1); }
  const G = (app_name, app_title, custom = {}) => ({ app_name, app_title, asset_infos: { Windows: {} }, metadata: { customAttributes: custom } });
  const games = [G("Vale", "Iron Vale", { FolderName: { value: "IronVale" } }), G("EaGame", "Borrowed Game", { ThirdPartyManagedApp: { value: "The EA App" } })];
  if (cmd === "list") { for (const g of games) write(path.join(L, "metadata", g.app_name + ".json"), g); console.log(JSON.stringify(games)); }
  if (cmd === "info") console.log(JSON.stringify({ game: {}, install: {}, manifest: { download_size: 104857600, disk_size: 209715200 } }));
  if (["install", "update", "repair"].includes(cmd)) {
    const all = read(inst, {}), was = all[id], to = was ? was.install_path : path.join(opt("--base-path"), "IronVale");
    write(path.join(to, "part.tmp"), "x"); await progress(100);
    if (mode("silent-fail")) { fs.rmSync(path.join(dir, "mode-silent-fail")); say("[cli] WARNING: The following exception occurred while waiting for the downloader to finish: X"); process.exit(0); }
    write(path.join(to, "bin", "vale.sh"), "#!/bin/sh\n"); write(path.join(to, "redist", "setup.exe"), "x");
    all[id] = { app_name: id, title: "Iron Vale", install_path: to, version: cmd === "update" ? "2.0" : was ? was.version : "1.0", executable: "bin/vale.sh", install_size: 209715200, prereq_info: { path: "redist/setup.exe", args: "/quiet", installed: false } }; write(inst, all);
  }
  if (cmd === "uninstall") { const all = read(inst, {}); fs.rmSync(all[id].install_path, { recursive: true, force: true }); delete all[id]; write(inst, all); }
  if (cmd === "import") { if (!fs.existsSync(path.join(args[2], "bin", "vale.sh"))) { say("[cli] ERROR: No files belonging to Game"); process.exit(0); } const all = read(inst, {}); all[id] = { app_name: id, install_path: args[2], version: "1.0", executable: "bin/vale.sh" }; write(inst, all); }
  if (cmd === "list-installed") { const all = read(inst, {}); console.log("App name\tApp title\tInstalled version\tAvailable version\tUpdate available\tInstall size\tInstall path\tPlatform"); for (const g of Object.values(all)) console.log([g.app_name, g.title, g.version, "2.0", g.version === "2.0" ? "False" : "True", 1, g.install_path, "Windows"].join("\t")); }
  if (cmd === "launch" && mode("offline") && !args.includes("--offline")) { say("requests.exceptions.ConnectionError"); process.exit(1); }
} else {
  const auth = argv[1], a = argv.slice(2), cmd = a[0], id = a[1];
  if (cmd === "auth") { if (a[2] === "good-code") { write(auth, { x: 1 }); console.log(JSON.stringify({ access_token: "x" })); } else console.log(JSON.stringify({ error: true })); process.exit(0); }
  if (cmd === "info") console.log(JSON.stringify({ size: { "*": { download_size: 50e6, disk_size: 90e6 }, "en-US": { download_size: 1e6, disk_size: 2e6 }, "de-DE": { download_size: 9e6, disk_size: 9e6 } }, dlcs: [{ id: "555", size: { "*": { download_size: 1e6, disk_size: 1e6 } } }], languages: ["de-DE", "en-US"], folder_name: "Neon Tithe", buildId: "77", dependencies: ["MSVC2017"] }));
  if (["download", "update", "repair"].includes(cmd)) { const to = cmd === "download" ? path.join(opt("--path"), "Neon Tithe") : opt("--path"); write(path.join(to, "part"), "x"); await progress(50);
    write(path.join(to, `goggame-${id}.info`), { gameId: id, name: "Neon Tithe", buildId: cmd === "update" ? "78" : "77", playTasks: [{ isPrimary: true, path: "neon.exe" }] }); write(path.join(to, "neon.exe"), "x");
    write(path.join(dir, "gogdl", "heroic_gogdl", "manifests", id), { version: 2, dependencies: ["MSVC2017"], scriptInterpreter: true, products: [{ productId: id }, { productId: "999" }] }); }
  if (cmd === "redist") { write(path.join(opt("--path"), "__redist/ISI/scriptinterpreter.exe"), "x"); write(path.join(opt("--path"), "__redist/MSVC2017/vc.exe"), "x"); write(path.join(opt("--path"), ".gogdl-redist-manifest"), { depots: [{ dependencyId: "MSVC2017", executable: { path: "__redist/MSVC2017/vc.exe", arguments: "/q" } }] }); }
}
