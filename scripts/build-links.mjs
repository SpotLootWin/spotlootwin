#!/usr/bin/env node
// Builds links.json: for each Steam game, its official subreddit, Discord invite, HowLongToBeat page and website,
// taken from Wikidata (public domain, CC0). One small query per kind of link. No key, no dependencies.
// Run by .github/workflows/links.yml once a week; the app loads the file only when a "Guides and community" panel opens.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const EP = "https://query.wikidata.org/sparql";
import { readFileSync as readProject } from "node:fs";
const HOME = (() => { try { return JSON.parse(readProject(new URL("../project.json", import.meta.url), "utf8")).repo; } catch (e) { return "spotlootwin"; } })();
const UA = "SpotLootWinLinks/1.0 (https://github.com/" + HOME + "; open-source game launcher; weekly)";
const STEAM = { p: "P1733", label: "steam application id" };
export const FIELDS = [
  { k: "r", p: "P3984", label: "subreddit", ok: v => /^[A-Za-z0-9_]{2,21}$/.test(v), q: "SELECT ?s ?v WHERE { ?i wdt:P1733 ?s ; wdt:P3984 ?v }" },
  { k: "h", p: "P2816", label: "howlongtobeat id", ok: v => /^\d{1,9}$/.test(v), q: "SELECT ?s ?v WHERE { ?i wdt:P1733 ?s ; wdt:P2816 ?v }" },
  { k: "d", p: "P9078", label: "discord invite id", ok: v => /^[A-Za-z0-9][A-Za-z0-9-]{0,30}[A-Za-z0-9]$/.test(v), q: "SELECT ?s ?v WHERE { ?i wdt:P1733 ?s ; p:P9345 ?st . ?st pq:P9078 ?v }" },
  { k: "w", p: "P856", label: "official website", ok: v => /^https:\/\/[^\s"'<>\\]{4,180}$/.test(v), q: "SELECT ?s ?v WHERE { ?i wdt:P1733 ?s ; wdt:P856 ?v }" },
];

// rows: { r: [[steamId, value], ...], h: [...], ... } -> { "620": { r: "Portal", h: "7231" }, ... }. First valid value wins.
export function buildLinks(rows) {
  const g = {};
  for (const f of FIELDS) for (const [s, v] of rows[f.k] || []) {
    const id = String(s || ""), val = String(v || "").trim();
    if (!/^\d{1,9}$/.test(id) || !f.ok(val)) continue;
    const e = g[id] || (g[id] = {});
    if (!(f.k in e)) e[f.k] = val;
  }
  return g;
}

async function sparql(q, tries = 3) {
  for (let i = 0; i < tries; i++) {
    const r = await fetch(EP + "?format=json&query=" + encodeURIComponent(q), { headers: { "User-Agent": UA, Accept: "application/sparql-results+json" } });
    if (r.ok) return (await r.json()).results.bindings;
    if (i === tries - 1 || ![429, 500, 502, 503, 504].includes(r.status)) throw new Error("Wikidata answered " + r.status);
    await new Promise(res => setTimeout(res, 20000 * (i + 1)));
  }
}

async function main() {
  const out = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "links.json");
  // Make sure each property still means what we think it means before trusting its values.
  const all = [STEAM, ...FIELDS];
  const labels = Object.fromEntries((await sparql(`SELECT ?p ?l WHERE { VALUES ?p { ${all.map(f => "wd:" + f.p).join(" ")} } ?p rdfs:label ?l FILTER(LANG(?l)="en") }`))
    .map(b => [b.p.value.split("/").pop(), b.l.value.toLowerCase()]));
  if (labels[STEAM.p] !== STEAM.label) throw new Error(`Wikidata ${STEAM.p} is "${labels[STEAM.p]}", expected "${STEAM.label}"`);
  const rows = {};
  for (const f of FIELDS) {
    if (labels[f.p] !== f.label) { console.log(`skipped ${f.k}: ${f.p} is "${labels[f.p]}", expected "${f.label}"`); continue; }
    try { rows[f.k] = (await sparql(f.q)).map(b => [b.s.value, b.v.value]); console.log(`${f.label}: ${rows[f.k].length} rows`); }
    catch (e) { console.log(`skipped ${f.k}: ${e.message}`); }
    await new Promise(res => setTimeout(res, 3000));
  }
  let g = buildLinks(rows), json = () => JSON.stringify({ v: 1, at: new Date().toISOString(), source: "Wikidata (CC0)", n: Object.keys(g).length, g });
  if (json().length > 4e6) { for (const id of Object.keys(g)) { delete g[id].w; if (!Object.keys(g[id]).length) delete g[id]; } console.log("file too large: left the websites out"); }
  if (Object.keys(g).length < 500) { console.log(`only ${Object.keys(g).length} games: kept the previous file`); return; }
  fs.writeFileSync(out, json());
  console.log(`links.json: ${Object.keys(g).length} games, ${Math.round(json().length / 1024)} KB`);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(e => { console.error(e.message); process.exit(1); });
