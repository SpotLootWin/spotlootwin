// Guard: the project must not name its maintainer or their accounts. The words are kept only as short fingerprints,
// so this file does not itself say them. Scans every tracked file except store data and private notes.
// Run: node test/no-personal.mjs [folder]   (also used by scripts/make-public.mjs on the public copy)
import { createHash } from "node:crypto";
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
const FP = new Set(['27037fccea3062ee', '2d8bc47a563c245f', '77173ace11f118f4', '8d9ad25b56290bd4', 'ba5b3abb626e7c38', 'f118151e775a6f9a', 'f1cef927e5f88286']);
const SKIP = /^(project\.json|feed\.json|free-now\.json|collection\.json|links\.json|releases\.json|feed\.xml|free-games\.ics|data\/cache\.json|docs\/reports\/|test\/fixtures\/)|\.(png|jpg|jpeg|gif|ico|webp|zip)$/;
const root = path.resolve(process.argv[2] || ".");
const files = fs.existsSync(path.join(root, ".git")) ? execSync("git ls-files", { cwd: root }).toString().split("\n").filter(Boolean)
  : (function walk(d, out = []) { for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) { const r = d ? d + "/" + e.name : e.name; if (e.isDirectory()) walk(r, out); else out.push(r); } return out; })("");
const hits = [];
for (const f of files) {
  if (SKIP.test(f)) continue;
  const text = fs.readFileSync(path.join(root, f), "utf8");
  text.split("\n").forEach((line, i) => { if (/\btrig_[A-Za-z0-9]{12,}|@gmail\.com|-----BEGIN [A-Z ]*PRIVATE KEY|gh[pousr]_[A-Za-z0-9]{20,}/.test(line)) hits.push(f + ":" + (i + 1) + " (account link or key)"); for (const w of line.toLowerCase().split(/[^a-z0-9]+/)) if (w && FP.has(createHash("sha256").update(w).digest("hex").slice(0, 16))) hits.push(f + ":" + (i + 1)); });
}
if (hits.length) { console.error("personal details found:\n  " + [...new Set(hits)].slice(0, 30).join("\n  ")); process.exit(1); }
console.log("no personal details: " + files.filter(f => !SKIP.test(f)).length + " files checked");
