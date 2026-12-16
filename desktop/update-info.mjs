// After the installer is signed its bytes change, so the update file (latest.yml) that installed copies read
// must carry the signed file's checksum and size, or they would refuse the update.
// Run from the desktop folder: node update-info.mjs dist/SpotLootWin-Setup-1.2.3.exe
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const exe = process.argv[2];
if (!exe || !fs.existsSync(exe)) { console.error("usage: node update-info.mjs <installer.exe>"); process.exit(1); }
const yml = path.join(path.dirname(exe), "latest.yml");
const data = fs.readFileSync(exe);
const sha512 = crypto.createHash("sha512").update(data).digest("base64");
let text = fs.readFileSync(yml, "utf8");
if (!text.includes(path.basename(exe))) { console.error("latest.yml does not describe " + path.basename(exe)); process.exit(1); }
text = text.replace(/^(\s*sha512:\s*).*$/gm, "$1" + sha512).replace(/^(\s*size:\s*)\d+$/gm, "$1" + data.length);
fs.writeFileSync(yml, text);
console.log("latest.yml now matches the signed installer: " + data.length + " bytes");
