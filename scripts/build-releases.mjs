#!/usr/bin/env node
// Builds releases.json: games that came out in the last month or are due in the next year, taken from Wikidata
// (public domain, CC0). Only games whose FIRST release falls in that window, with a day-exact date and at least one
// Wikipedia article. Run weekly by .github/workflows/links.yml. The app adds these to the hand-kept list in
// data/static.json; a hand-kept entry with the same title always wins. No key, no dependencies.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const EP = "https://query.wikidata.org/sparql";
import { readFileSync as readProject } from "node:fs";
const HOME = (() => { try { return JSON.parse(readProject(new URL("../project.json", import.meta.url), "utf8")).repo; } catch (e) { return "spotlootwin"; } })();
const UA = "SpotLootWinReleases/1.0 (https://github.com/" + HOME + "; open-source game launcher; weekly)";
const PLAT = [[/windows/i, "PC"], [/playstation 5/i, "PS5"], [/playstation 4/i, "PS4"], [/xbox series/i, "Xbox Series X/S"], [/xbox one/i, "Xbox One"],
  [/switch 2/i, "Switch 2"], [/nintendo switch/i, "Switch"], [/^macos$/i, "Mac"], [/^linux$/i, "Linux"], [/^ios$/i, "iOS"], [/^android$/i, "Android"]];
const ORDER = ["PC", "PS5", "Xbox Series X/S", "Switch 2", "Switch", "PS4", "Xbox One", "Mac", "Linux", "iOS", "Android"];
const clean = s => String(s || "").replace(/[<>"\u0000-\u001f]/g, "").trim();

// rows: [{ name, first, links, plats: "a|b", genres: "x|y" }] -> [{ title, date, platforms, genre, awaited, auto }]
export function buildReleases(rows, now = Date.now()) {
  const out = new Map();
  for (const r of rows || []) {
    const title = clean(r.name).slice(0, 120), date = String(r.first || "").slice(0, 10), t = Date.parse(date), links = Number(r.links) || 0;
    if (!title || /^Q\d+$/.test(title) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !t) continue;
    if (t < now - 45 * 864e5 || t > now + 400 * 864e5 || links < 1) continue;
    const plats = [...new Set(String(r.plats || "").split("|").map(p => { const m = PLAT.find(x => x[0].test(p)); return m ? m[1] : ""; }).filter(Boolean))].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
    let genre = clean(String(r.genres || "").split("|")[0]).replace(/\s*video game$/i, "").replace(/\s+game$/i, "").slice(0, 40);
    genre = genre ? genre[0].toUpperCase() + genre.slice(1) : "";
    const key = title.toLowerCase();
    if (out.has(key) && out.get(key).links >= links) continue;
    out.set(key, { title, date, platforms: plats.join(", "), genre, awaited: links >= 5, auto: true, links });
  }
  return [...out.values()].sort((a, b) => b.links - a.links).slice(0, 80).map(({ links, ...r }) => r).sort((a, b) => a.date.localeCompare(b.date));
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
  const out = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "releases.json");
  const day = d => new Date(d).toISOString().slice(0, 10) + "T00:00:00Z", from = day(Date.now() - 45 * 864e5), to = day(Date.now() + 400 * 864e5);
  const rows = (await sparql(`SELECT ?g ?name (MIN(?d) AS ?first) ?links (GROUP_CONCAT(DISTINCT ?pl; separator="|") AS ?plats) (GROUP_CONCAT(DISTINCT ?genreL; separator="|") AS ?genres) WHERE {
    ?g wdt:P31 wd:Q7889; p:P577 ?st. ?st ps:P577 ?d; psv:P577 ?dv. ?dv wikibase:timePrecision ?prec. FILTER(?prec>=11)
    FILTER(?d >= "${from}"^^xsd:dateTime && ?d <= "${to}"^^xsd:dateTime)
    FILTER NOT EXISTS { ?g wdt:P577 ?e. FILTER(?e < "${from}"^^xsd:dateTime) }
    ?g wikibase:sitelinks ?links; rdfs:label ?name. FILTER(LANG(?name)="en")
    OPTIONAL { ?g wdt:P400 ?pf. ?pf rdfs:label ?pl. FILTER(LANG(?pl)="en") }
    OPTIONAL { ?g wdt:P136 ?ge. ?ge rdfs:label ?genreL. FILTER(LANG(?genreL)="en") }
  } GROUP BY ?g ?name ?links ORDER BY DESC(?links) LIMIT 300`)).map(b => ({ name: b.name && b.name.value, first: b.first && b.first.value, links: b.links && b.links.value, plats: b.plats && b.plats.value, genres: b.genres && b.genres.value }));
  const releases = buildReleases(rows);
  if (releases.length < 3) { console.log(`only ${releases.length} releases: kept the previous file`); return; }
  fs.writeFileSync(out, JSON.stringify({ v: 1, at: new Date().toISOString(), source: "Wikidata (CC0)", releases }));
  console.log(`releases.json: ${releases.length} games`);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(e => { console.error(e.message); process.exit(1); });
