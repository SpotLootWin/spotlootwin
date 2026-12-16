// Makes the clean public copy of SpotLootWin: every tracked file except the private planning notes (docs/reports),
// the project's home set to the public repository, and a brand-new history with one starting commit, so no earlier
// commit, author or message comes along. Stops if any personal detail is found in the copy.
// Run: node scripts/make-public.mjs <empty folder> <owner/repo>
import fs from "node:fs";
import path from "node:path";
import { execSync, execFileSync } from "node:child_process";
const [out, repo] = process.argv.slice(2);
if (!out || !/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(repo || "")) { console.error("usage: node scripts/make-public.mjs <empty folder> <owner/repo>"); process.exit(2); }
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const PRIVATE = /^docs\/reports\//;
if (fs.existsSync(out) && fs.readdirSync(out).length) { console.error(out + " is not empty"); process.exit(2); }
fs.mkdirSync(out, { recursive: true });
const files = execSync("git ls-files", { cwd: root }).toString().split("\n").filter(f => f && !PRIVATE.test(f));
for (const f of files) { const to = path.join(out, f); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(path.join(root, f), to); }
fs.writeFileSync(path.join(out, "project.json"), JSON.stringify({ repo, note: "Where SpotLootWin lives on GitHub. Updates and the Update button use it." }, null, 2) + "\n");
execFileSync(process.execPath, [path.join(root, "test", "no-personal.mjs"), out], { stdio: "inherit" });   // stops here if anything personal is left
const git = (...a) => execFileSync("git", a, { cwd: out, stdio: "pipe" }).toString();
git("init", "-q", "-b", "main");
git("add", "-A");
git("-c", "user.name=SpotLootWin", "-c", "user.email=spotlootwin@users.noreply.github.com", "commit", "-q", "-m", "SpotLootWin: first public version");
console.log("public copy ready in " + out + ": " + files.length + " files, one commit, home " + repo);
