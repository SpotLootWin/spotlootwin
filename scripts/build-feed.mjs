#!/usr/bin/env node
// Free Games Radar feed builder. No dependencies; needs Node 20+.
// Reads the previous feed.json, asks each source what is free now, enriches games with Steam store data
// (cover, trailer, developer, genres, reviews) and writes feed.json, feed.xml (RSS) and free-games.ics.
// A source that fails never wipes what it reported before: its old entries simply stay until they expire.
//
//   node scripts/build-feed.mjs                 normal run
//   node scripts/build-feed.mjs --no-steam      skip Steam enrichment
//   node scripts/build-feed.mjs --fixtures DIR  read sources from DIR/<name>.json instead of the network (tests)
//   node scripts/build-feed.mjs --announce      send the new games found by the last run to Discord / Telegram (the workflow runs it after publishing)
//
// Optional environment: DISCORD_WEBHOOK, TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID, NTFY_TOPIC (+ NTFY_SERVER) (announce new free games),
// SITE_URL (public address of the app, used in RSS and alerts).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = n => args.includes(n);
const opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : ""; };
const FIX = opt("--fixtures"), OUT = opt("--out") || ROOT;
const NOW = opt("--now") ? Date.parse(opt("--now")) : Date.now();
const SITE = process.env.SITE_URL ? process.env.SITE_URL.replace(/\/?$/, "/") : "";
const REPO = (() => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, "project.json"), "utf8")).repo || ""; } catch (e) { return ""; } })();
const UA = "FreeGamesRadar/1.0 (+https://github.com/" + REPO + "; open-source free games tracker)";

/* ---------- text helpers (title matching follows LootScraper's approach, MIT) ---------- */
export const slug = t => String(t).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "x";
export const ctitle = t => String(t).replace(/ - /g, ": ").replace(/ (Game of the Year|Definitive|Deluxe|Collectors|Complete|Standard) Edition.*$/i, "")
  .replace(/ \((Mobile|\d{4}|Steam key|\d+ games)\)$/i, "").toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/ +/g, " ").trim();
function lev(a, b) { let p = Array.from({ length: b.length + 1 }, (_, i) => i); for (let i = 1; i <= a.length; i++) { const c = [i]; for (let j = 1; j <= b.length; j++) c.push(Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] !== b[j - 1] ? 1 : 0))); p = c; } return p[b.length]; }
const ratio = (a, b) => { const n = Math.max(a.length, b.length); return n ? (n - lev(a, b)) / n : 1; };
// "Jedi Knight II" and "Jedi Knight III", "Pack 1" and "Pack 2" look almost the same letter by letter: their numbers must agree
const nums = t => (t.match(/\b(\d+|[ivx]{2,})\b/g) || []).join(" ");
export function matchScore(search, result) {
  const s = ctitle(search), r = ctitle(result); if (nums(s) !== nums(r)) return Math.min(ratio(s, r), 0.8);
  let sc = ratio(s, r);
  if (sc < 0.85) { const w = r.split(" "), n = s.split(" ").length; sc = Math.max(sc, ratio(s, w.slice(0, n).join(" ")), ratio(s, w.slice(-n).join(" "))) - 0.01; }
  return Math.max(sc, 0);
}
const strip = h => String(h || "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
const clip = (t, n) => { t = strip(t); if (t.length <= n) return t; const c = t.slice(0, n); const dot = c.lastIndexOf(". "); return dot > n * 0.5 ? c.slice(0, dot + 1) : c.replace(/\s+\S*$/, "") + "…"; };
const iso = d => { const t = typeof d === "number" ? d : Date.parse(d); return Number.isFinite(t) ? new Date(t).toISOString().replace(/\.\d{3}Z$/, "Z") : ""; };
const https = u => (/^https:\/\//i.test(u || "") ? u : "");
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function getJson(name, url, headers = {}) {
  if (FIX) { const f = path.join(FIX, name + ".json"); if (!fs.existsSync(f)) throw new Error("no fixture"); return JSON.parse(fs.readFileSync(f, "utf8")); }
  let last;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { headers: { "user-agent": UA, accept: "application/json", ...headers }, signal: AbortSignal.timeout(25000) });
      if (r.status === 201 && name === "gamerpower") return [];           // GamerPower answers 201 when nothing is live
      if (!r.ok) throw new Error("HTTP " + r.status);
      return await r.json();
    } catch (e) { last = e; await sleep(1500 * (i + 1)); }
  }
  throw last;
}

async function getText(name, url, headers = {}) {
  if (FIX) { const f = path.join(FIX, name + ".xml"); if (!fs.existsSync(f)) throw new Error("no fixture"); return fs.readFileSync(f, "utf8"); }
  let last;
  for (let i = 0; i < 3; i++) {
    try { const r = await fetch(url, { headers: { "user-agent": UA, ...headers }, signal: AbortSignal.timeout(30000) }); if (!r.ok) throw new Error("HTTP " + r.status); return await r.text(); }
    catch (e) { last = e; await sleep(1500 * (i + 1)); }
  }
  throw last;
}

/* ---------- source: LootScraper feed (open source, MIT): Steam, GOG, Amazon Prime, Humble, itch.io, Ubisoft, Apple, Google, Fab ---------- */
const LS_STORES = [[/epic/i, "Epic Games", "epic"], [/steam/i, "Steam", "steam"], [/gog/i, "GOG", "gog"], [/amazon|prime/i, "Amazon Prime", "amazon"], [/humble/i, "Humble", "humble"],
  [/itch/i, "itch.io", "itch"], [/ubisoft|uplay/i, "Ubisoft", "ubisoft"], [/apple|app store/i, "Apple App Store", "apple"], [/google|play store/i, "Google Play", "google"], [/fab|unreal/i, "Fab", "fab"]];
export function parseLootScraper(xml, now = NOW) {
  const un = s => String(s || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&amp;/g, "&");
  const out = [];
  for (const m of String(xml).matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/g)) {
    const e = m[1], head = /^(.+?) \(([^)]*)\) - ([\s\S]+)$/.exec(un((/<title[^>]*>([\s\S]*?)<\/title>/.exec(e) || [])[1]).trim());
    if (!head) continue;
    const [, src, info, rawTitle] = head, st = LS_STORES.find(([re]) => re.test(src));
    if (!st) continue;
    const body = un(un((/<content[^>]*>([\s\S]*?)<\/content>/.exec(e) || [])[1]));     // the content may be escaped once or twice
    const li = k => strip((new RegExp("<b>\\s*" + k + "[^<]*</b>([\\s\\S]*?)</li>", "i").exec(body) || [])[1]);
    const when = t => { const x = /(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/.exec(t || ""); return x ? x[1] + "T" + x[2] + ":00Z" : ""; };
    const to = when(li("Offer valid to")); if (to && Date.parse(to) <= now) continue;
    const title = rawTitle.trim(), kind = st[1] === "Fab" ? "asset" : /loot|dlc|add-?on/i.test(info) ? "loot" : "game";
    const platform = /android/i.test(info) ? "Android" : /ios|iphone/i.test(info) ? "iOS" : st[1] === "Apple App Store" ? "iOS" : st[1] === "Google Play" ? "Android" : "PC";
    const price = /([\d.]+)\s*EUR/.exec(li("Recommended price")), rate = /Metacritic\s*(\d{1,3})\s*%/i.exec(li("Ratings")), rel = /(\d{4}-\d{2}-\d{2})/.exec(li("Release date"));
    const o = {
      id: (kind === "loot" ? "loot" : st[2]) + "-" + slug(title) + (st[1] === "Epic Games" && platform !== "PC" ? "-" + platform.toLowerCase() : ""),
      title, store: st[1], platform, kind, url: https(un((/<link[^>]*href="([^"]+)"/.exec(e) || [])[1])),
      from: when(li("Offer valid from")) || iso(un((/<published>([^<]+)<\/published>/.exec(e) || [])[1])) || iso(now), to,
      price: price ? Number(price[1]) : 0, cur: price ? "€" : "", genres: li("Genres") ? li("Genres").split(/,\s*/).slice(0, 4) : [], rating: rate ? Number(rate[1]) : 0, ratingFrom: rate ? "Metacritic" : "",
      released: rel ? rel[1] : "", desc: clip(li("Description"), 260), img: https((/<img[^>]*src="([^"]+)"/.exec(body) || [])[1]),
      duration: /always/i.test(info) ? "always" : /temporar|trial|weekend/i.test(info) ? "trial" : "", needs: st[1] === "Amazon Prime" ? "Needs Prime" : "", via: "LootScraper",
    };
    if (!o.url) continue;
    for (const k of Object.keys(o)) if (o[k] === "" || o[k] === 0 || (Array.isArray(o[k]) && !o[k].length)) delete o[k];
    out.push(o);
  }
  return out;
}

/* ---------- sources: Xbox Wire and the PlayStation Blog (both WordPress RSS), for the console lists that used to be hand-kept ---------- */
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const rssItems = xml => [...String(xml).matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/g)].map(m => {
  const un = s => String(s || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&#8211;|&#x2013;|&ndash;/g, "–").replace(/&#8217;|&rsquo;/g, "'").replace(/&#038;|&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;|&#8220;|&#8221;/g, '"').replace(/&#0?39;/g, "'");
  const tag = t => un((new RegExp("<" + t + "\\b[^>]*>([\\s\\S]*?)</" + t + ">").exec(m[1]) || [])[1]).trim();
  return { title: tag("title"), link: tag("link"), pub: Date.parse(tag("pubDate")), text: strip(un(tag("content:encoded") || tag("description"))) };
});
// US Pacific clock time on a given day (that day's midnight UTC), as a moment: summer time is -7 hours, winter time -8
const LA = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
const laOff = ms => { const p = Object.fromEntries(LA.formatToParts(ms).map(x => [x.type, +x.value])); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(ms / 6e4) * 6e4; };
export const pacific = (day, h, m = 0) => { const wall = day + h * 36e5 + m * 6e4; return wall - laOff(wall + 8 * 36e5); };
// "November 12" in the year of the post; a January date in a December post belongs to the next year
const dayOf = (s, pub) => { const m = /([a-z]+)\.? (\d{1,2})/i.exec(s || ""); if (!m) return NaN; const mo = MONTHS.findIndex(x => x.startsWith(m[1].toLowerCase().slice(0, 3)));
  if (mo < 0) return NaN; const p = new Date(Number.isFinite(pub) ? pub : NOW); let y = p.getUTCFullYear(); if (mo < p.getUTCMonth() - 6) y++; else if (mo > p.getUTCMonth() + 6) y--; return Date.UTC(y, mo, +m[2]); };   // and a December date in a January post to the year before
const DAY = "(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day,? )?";
const span = (text, pub) => { const m = new RegExp("(?:from|on|starting) " + DAY + "([A-Z][a-z]+\\.? \\d{1,2})(?:,? \\d{4})?,? (?:until|through|to|–|-) " + DAY + "([A-Z][a-z]+\\.? \\d{1,2})", "i").exec(text);
  return m ? [dayOf(m[1], pub), dayOf(m[2], pub)] : []; };
export const namesIn = s => String(s || "").replace(/\s*\([^)]*\)/g, "").replace(/,?\s+and\s+(?:more|others|much more)\.?$/i, "").split(/\s*,\s*/).flatMap((x, i, all) => i === all.length - 1 ? x.split(/\s+and\s+/) : [x]).map(x => x.trim().replace(/^and\s+/i, "")).filter(x => x && !/^(?:more|others)$/i.test(x));
export function parseXboxWire(xml, now = NOW) {
  const out = [];
  for (const it of rssItems(xml)) {
    const t = /^Free Play Days\s*[–—-]\s*(.+)$/i.exec(it.title); if (!t) continue;
    const [a, b] = span(it.text, it.pub); if (!Number.isFinite(b)) continue;
    const to = pacific(b, 23, 59);                                                  // the last day, 11:59 pm US Pacific
    if (to <= now) continue;
    for (const title of namesIn(t[1])) out.push({ id: "xbox-" + slug(title), title, store: "Xbox Free Play Days", platform: "Xbox", kind: "game", url: "https://www.xbox.com/en-US/games/free-to-play",
      from: iso(Number.isFinite(a) ? a + 17 * 36e5 : it.pub), to: iso(to), needs: "Needs Game Pass (a few are free for every Xbox member)", duration: "trial",
      desc: "A free trial weekend, not a game to keep. Announced on Xbox Wire: " + (https(it.link) || "news.xbox.com") + ".", via: "Xbox Free Play Days" });
  }
  return out;
}
export function parsePsBlog(xml, now = NOW) {
  const out = [];
  for (const it of rssItems(xml)) {
    const t = /PlayStation Plus (?:Essential )?Monthly Games(?: lineup)? for ([A-Z][a-z]+)\s*:\s*(.+)$/i.exec(it.title); if (!t) continue;
    const mo = MONTHS.indexOf(t[1].toLowerCase()); if (mo < 0) continue;
    let [a, b] = span(it.text, it.pub);
    if (!Number.isFinite(a) || !Number.isFinite(b)) {                                // Sony's pattern: the first Tuesday of the month until the first Tuesday of the next
      const p = new Date(Number.isFinite(it.pub) ? it.pub : now), y = p.getUTCFullYear() + (mo < p.getUTCMonth() - 6 ? 1 : 0);
      const tue = (yy, mm) => { const d = new Date(Date.UTC(yy, mm, 1)); return Date.UTC(yy, mm, 1 + ((9 - d.getUTCDay()) % 7)); };
      a = tue(y, mo); b = tue(mo === 11 ? y + 1 : y, (mo + 1) % 12) - 864e5;
    }
    const to = pacific(b, 23, 59);                                                  // end of the last day, US Pacific
    if (to <= now) continue;
    for (const title of namesIn(t[2])) out.push({ id: "psplus-" + slug(title), title, store: "PlayStation Plus", platform: "PlayStation", kind: "game", url: "https://www.playstation.com/en-us/ps-plus/whats-new/",
      from: iso(a + 10 * 36e5), to: iso(to), needs: "Needs PS Plus", desc: "This month's PlayStation Plus game, yours to keep while you stay subscribed. Announced on the PlayStation Blog: " + (https(it.link) || "blog.playstation.com") + ".",
      via: "PlayStation Plus monthly games" });
  }
  return out;
}

/* ---------- free online-play weekends: PlayStation and Xbox sometimes open online multiplayer to everyone for a few days,
   for games you already have. Not games to collect, so they are kept apart as "events" and shown as a notice. ---------- */
export const loosespan = (text, pub) => {
  const m = /([A-Z][a-z]{2,8}\.? \d{1,2})(?:st|nd|rd|th)?[^.]{0,60}?(?:until|through|to|–|-)\s*(?:[a-z]+day,? )?([A-Z][a-z]{2,8}\.? \d{1,2}|\d{1,2})\b/.exec(text || "");
  if (!m) return [];
  const a = dayOf(m[1], pub), b = /^\d/.test(m[2]) ? dayOf(m[1].replace(/\d{1,2}$/, m[2]), pub) : dayOf(m[2], pub);
  return Number.isFinite(a) && Number.isFinite(b) && b >= a && b - a < 15 * 864e5 ? [a, b] : [];
};
export function parseEvents(xml, store, now = NOW) {
  const out = [];
  for (const it of rssItems(xml)) {
    if (!/free (?:online )?multiplayer (?:weekend|days?)|multiplayer (?:is )?free (?:this|for the) weekend|free online play/i.test(it.title + " " + it.text.slice(0, 400))) continue;
    if (!/multiplayer|online play/i.test(it.title)) continue;
    let [a, b] = loosespan(it.title + ". " + it.text, it.pub);
    if (!Number.isFinite(a)) { a = it.pub; b = it.pub + 3 * 864e5; }
    const to = pacific(b + 864e5, 0);                                               // end of the last day, US Pacific
    if (!Number.isFinite(to) || to <= now) continue;
    out.push({ id: (store === "PlayStation" ? "psmp-" : "xboxmp-") + new Date(a).toISOString().slice(0, 10), store, title: store === "PlayStation" ? "Free online multiplayer weekend on PS5 and PS4" : "Free online multiplayer on Xbox",
      from: iso(a), to: iso(to), url: https(it.link) || (store === "PlayStation" ? "https://blog.playstation.com/" : "https://news.xbox.com/"),
      desc: (store === "PlayStation" ? "Online play is open without PS Plus, for games you already have. It does not give you new games." : "Online multiplayer is open without a Game Pass membership, for games you already have.") + " Announced: " + clip(it.title, 120) });
  }
  return out;
}

/* ---------- source: GOG's own catalogue, games priced at zero (the permanently free collection, with covers) ---------- */
export function parseGog(json) {
  const out = [];
  for (const p of json?.products || []) {
    const amount = p?.price?.finalMoney?.amount ?? p?.price?.final ?? "";
    if (!p || !p.title || !p.slug || !/^(0|0\.0+|\$?0\.00)$/.test(String(amount).trim())) continue;
    if (p.productType && !/game|pack/i.test(p.productType)) continue;
    const img = https(p.coverHorizontal) || https(p.coverVertical);
    const o = { id: "gogfree-" + slug(String(p.slug).replace(/_/g, "-")), title: p.title, store: "GOG", platform: "PC", kind: "game", duration: "always",
      url: https(p.storeLink) || "https://www.gog.com/en/game/" + p.slug, via: "GOG free collection", genres: (p.genres || []).map(g => g.name).filter(Boolean).slice(0, 3),
      developer: (p.developers || [])[0] || "", publisher: (p.publishers || [])[0] || "", released: /^\d{4}[.-]\d{2}[.-]\d{2}/.test(p.releaseDate || "") ? p.releaseDate.slice(0, 10).replace(/\./g, "-") : "",
      rating: p.reviewsRating ? Math.round(p.reviewsRating * 2) : 0, ratingFrom: p.reviewsRating ? "GOG" : "", img, imgL: img, shots: (p.screenshots || []).slice(0, 5).map(x => https(String(x).replace("{formatter}", "ggvgm"))).filter(Boolean) };
    for (const k of Object.keys(o)) if (o[k] === "" || o[k] === 0 || (Array.isArray(o[k]) && !o[k].length)) delete o[k];
    out.push(o);
  }
  return out;
}

/* ---------- sources: the stores' own lists of games priced at zero. Nothing here is typed in by hand: a game is listed because the store says its price is zero today,
   and it leaves the list on the first run where the store no longer says so. ---------- */
const tidyO = o => { for (const k of Object.keys(o)) if (o[k] === "" || o[k] === 0 || o[k] == null || (Array.isArray(o[k]) && !o[k].length)) delete o[k]; return o; };
// Microsoft Store (Windows): the store's "top free games" list
/* Casual and casino games: the store's own categories decide. A game is "Casual" when every category it has is one of
   these, or when it is a casino game. Shooters, racers, role-playing and strategy games stay "Free to play". */
const MS_CASUAL = new Set(["Puzzle & trivia", "Card & board", "Classics", "Family & kids", "Word", "Educational", "Casino", "Kids & family"]);
export const msCasual = (cats, title) => (cats || []).includes("Casino") || /\b(casino|slots?|jackpot|bingo|solitaire|mahjong|sudoku|jigsaw|crossword|hidden objects?|match[- ]?3|seekers notes)\b/i.test(title || "")
  || ((cats || []).length > 0 && (cats || []).filter(c => !/^games?$/i.test(c)).every(c => MS_CASUAL.has(c)));
// Popularity from a store's own chart: first place 100, last place near 1.
export const popOf = (i, n) => Math.max(1, Math.round(100 * (1 - i / Math.max(n, 1))));
export function parseMsStore(json, start = 0, total = 0) {
  const out = []; let i = start - 1;
  for (const p of json?.productsList || []) { i++;
    if (!p || !p.productId || !p.title || !/^[A-Za-z0-9]{9,16}$/.test(p.productId)) continue;
    if (p.price !== 0 && !/^free/i.test(String(p.displayPrice || ""))) continue;
    const img = https(p.posterArtUrl) || https(p.boxArtUrl) || https(p.iconUrl), r = +p.averageRating || 0;
    out.push(tidyO({ id: "msfree-" + p.productId.toLowerCase(), title: strip(p.title), store: "Microsoft Store", platform: "PC", kind: "game", duration: "always", tier: msCasual(p.categories, p.title) ? "Casual" : "Free to play",
      chart: i, casino: (p.categories || []).includes("Casino") || /\b(casino|slots?|jackpot)\b/i.test(p.title || "") ? 1 : 0,
      url: "https://apps.microsoft.com/detail/" + p.productId, via: "Microsoft Store free games", desc: clip(p.description || "", 300), publisher: strip(p.publisherName || ""),
      genres: (p.categories || []).filter(c => typeof c === "string" && !/^games?$/i.test(c)).slice(0, 3), released: /^\d{4}-\d{2}-\d{2}/.test(p.releaseDateUtc || "") ? p.releaseDateUtc.slice(0, 10) : "",
      rating: r > 0 && r <= 5 ? Math.round(r * 20) : 0, ratingFrom: r > 0 && r <= 5 ? "Microsoft Store" : "", img, imgL: img }));
  }
  return out;
}
// Xbox: the product numbers on Xbox's own free-to-play page, then Microsoft's catalogue for each one's kind and price
export const xboxIds = html => [...new Set([...String(html || "").matchAll(/"productId"\s*:\s*"([A-Z0-9]{12})"/gi)].map(m => m[1].toUpperCase()))];
export function parseXboxCatalog(json) {
  const out = [];
  for (const p of json?.Products || []) {
    const lp = (p?.LocalizedProperties || [])[0] || {};
    if (!p || !p.ProductId || !lp.ProductTitle || p.ProductKind !== "Game") continue;
    const prices = (p.DisplaySkuAvailabilities || []).flatMap(s => s.Availabilities || []).filter(a => (a.Actions || []).includes("Purchase") || !a.Actions).map(a => a?.OrderManagementData?.Price?.ListPrice).filter(x => typeof x === "number");
    if (!prices.length || Math.min(...prices) !== 0) continue;
    const pic = want => { const i = (lp.Images || []).find(x => x.ImagePurpose === want); return i ? https(String(i.Uri).replace(/^\/\//, "https://")) : ""; };
    const wide = (lp.Images || []).filter(x => (x.Width || 0) >= (x.Height || 0) * 1.2 && x.Uri).sort((a, b) => (b.Width || 0) - (a.Width || 0));
    const img = pic("SuperHeroArt") || pic("TitledHeroArt") || pic("BrandedKeyArt") || (wide.find(x => /hero/i.test(x.ImagePurpose)) ? https(String(wide.find(x => /hero/i.test(x.ImagePurpose)).Uri).replace(/^\/\//, "https://")) : "")
      || (wide.find(x => /screenshot/i.test(x.ImagePurpose)) ? https(String(wide.find(x => /screenshot/i.test(x.ImagePurpose)).Uri).replace(/^\/\//, "https://")) : "") || pic("Poster") || pic("BoxArt") || (wide[0] ? https(String(wide[0].Uri).replace(/^\/\//, "https://")) : "");
    const shots = (lp.Images || []).filter(x => /screenshot/i.test(x.ImagePurpose) && (x.Width || 0) > (x.Height || 0)).slice(0, 5).map(x => https(String(x.Uri).replace(/^\/\//, "https://"))).filter(Boolean);
    out.push(tidyO({ id: "xboxfree-" + p.ProductId.toLowerCase(), title: strip(lp.ProductTitle), store: "Xbox", platform: "Xbox", kind: "game", duration: "always", tier: "Free to play",
      url: "https://www.xbox.com/en-US/games/store/" + slug(lp.ProductTitle) + "/" + p.ProductId, via: "Xbox free-to-play page", desc: clip(lp.ShortDescription || lp.ProductDescription || "", 300),
      developer: strip(lp.DeveloperName || ""), publisher: strip(lp.PublisherName || ""), img, imgL: img, shots }));
  }
  return out;
}
// PlayStation Store: the store's whole games list with its own "Free" price filter on
export const PS_BROWSE = "28c9c2b2-cecc-415c-9a08-482a605cb104", PS_HASH = process.env.PS_GRID_HASH || "88c0b9a1273c6d320c51cd73e390924e21ae28bf09f01cde8b84b1034b16cd03";
const PS_GENRES = { ACTION: "Action", ADVENTURE: "Adventure", SHOOTER: "Shooter", ROLE_PLAYING_GAMES: "Role-playing", STRATEGY: "Strategy", SIMULATION: "Simulation", RACING: "Racing", SPORTS: "Sports",
  FIGHTING: "Fighting", PLATFORMER: "Platformer", HORROR: "Horror", PARTY: "Party", PUZZLE: "Puzzle", CASUAL: "Casual", FAMILY: "Family", CARD_GAME: "Card game", BRAIN_TRAINING: "Brain training", EDUCATIONAL: "Educational", ARCADE: "Arcade" };
export const PS_GENRE_KEYS = Object.keys(PS_GENRES);
const PS_CASUALISH = new Set(["Puzzle", "Casual", "Family", "Card game", "Brain training", "Educational", "Arcade", "Party"]);
// Casual on PlayStation: only light genres. Some games have no genre in the store (Roblox, Vigor): those stay "Free to play",
// except apps, recognised by name (Share Factory Studio, an exhibition, a music player): "Other".
const PS_APP = /share ?factory|\bexhibition\b|\bmedia player\b|\bplayer\b|\btheme\b|\bavatar\b|\bstudio\b$/i;
export const psTier = (genres, title) => (!genres || !genres.length) ? (PS_APP.test(title || "") ? "Other" : "Free to play") : genres.every(g => PS_CASUALISH.has(g)) ? "Casual" : "Free to play";
export function parsePsStore(json) {
  const out = [];
  for (const c of json?.data?.categoryGridRetrieve?.concepts || []) {
    if (!c || !c.id || !c.name || !c.price || c.price.isFree !== true || c.price.isTiedToSubscription === true) continue;
    const pic = want => { const m = (c.media || []).find(x => x.type === "IMAGE" && x.role === want); return m ? https(m.url) : ""; };
    const img = pic("SIXTEEN_BY_NINE_BANNER") || pic("GAMEHUB_COVER_ART") || pic("MASTER");
    out.push(tidyO({ id: "psfree-" + slug(String(c.id)), title: strip(c.name), store: "PlayStation", platform: "PlayStation", kind: "game", duration: "always", tier: "Free to play",
      url: "https://store.playstation.com/en-us/concept/" + encodeURIComponent(c.id), via: "PlayStation Store free games", img, imgL: img }));
  }
  return out;
}
/* The same free game in several stores (Destiny 2 on Xbox, PlayStation and the Microsoft Store) is a widely played game:
   each copy gets the best of its stores' ranks plus 8 for every other store that lists it, and the names of those stores. */
export function crossPop(offers) {
  const key = t => String(t || "").toLowerCase().replace(/[\u2122\u00ae\u00a9]/g, "").replace(/&/g, "and").replace(/[^a-z0-9]+/g, "");
  const groups = {};
  for (const o of offers) if (STORE_LISTS.includes(o.via) && o.title) (groups[key(o.title)] ||= []).push(o);
  for (const g of Object.values(groups)) { const stores = [...new Set(g.map(o => o.store))], best = Math.max(...g.map(o => o.pop || 0));
    for (const o of g) { o.pop = Math.min(100, best + 8 * (stores.length - 1)); if (stores.length > 1) o.alsoOn = stores.filter(s => s !== o.store); else delete o.alsoOn; } }
  return offers;
}
export const STORE_LISTS = ["Microsoft Store free games", "Xbox free-to-play page", "PlayStation Store free games"];

/* ---------- source: Epic Games Store weekly giveaways (the store's own public promotions file) ---------- */
export function parseEpic(json, now = NOW) {
  const els = json?.data?.Catalog?.searchStore?.elements || [], offers = [], upcoming = [];
  for (const e of els) {
    const groups = g => (g || []).flatMap(x => x.promotionalOffers || []);
    const free = p => p?.discountSetting?.discountPercentage === 0;          // 0 means "pay 0%"; anything else is a sale
    const cur = groups(e.promotions?.promotionalOffers).find(p => free(p) && Date.parse(p.startDate) <= now && Date.parse(p.endDate) > now);
    const next = groups(e.promotions?.upcomingPromotionalOffers).find(p => free(p) && Date.parse(p.startDate) > now);
    if (!cur && !next) continue;
    const tp = e.price?.totalPrice || {};
    if (cur && tp.discountPrice !== 0) continue;
    const attr = k => (e.customAttributes || []).find(a => a.key === k)?.value || "";
    const page = [...(e.catalogNs?.mappings || []), ...(e.offerMappings || [])].find(m => m.pageSlug && (!m.pageType || m.pageType === "productHome"))?.pageSlug
      || (e.productSlug && e.productSlug !== "[]" ? e.productSlug.replace(/\/home$/, "") : "");
    const img = t => https((e.keyImages || []).find(k => k.type === t)?.url);
    const wide = img("OfferImageWide") || img("DieselStoreFrontWide") || img("featuredMedia") || img("Thumbnail");
    const dec = tp.currencyInfo?.decimals ?? 2, price = tp.originalPrice ? tp.originalPrice / 10 ** dec : 0;
    const sym = (tp.fmtPrice?.originalPrice || "").replace(/[\d.,\s]/g, "") || (tp.currencyCode === "EUR" ? "€" : "$");
    const p = cur || next;
    const o = {
      id: "epic-" + slug(e.title), title: e.title, store: "Epic Games", platform: "PC",
      kind: e.offerType === "ADD_ON" || e.offerType === "DLC" ? "loot" : "game",
      url: page ? "https://store.epicgames.com/en-US/p/" + page : "https://store.epicgames.com/en-US/free-games",
      from: iso(p.startDate), to: iso(p.endDate), price, cur: sym, desc: clip(e.description, 260), via: "Epic Games",
      epic: { ns: e.namespace, id: e.id }, developer: attr("developerName"), publisher: attr("publisherName") || e.seller?.name || "",
    };
    if (wide) o.img = o.imgL = wide;
    for (const k of Object.keys(o)) if (o[k] === "" || o[k] === 0) delete o[k];
    (cur ? offers : upcoming).push(o);
  }
  return { offers, upcoming };
}

/* ---------- source: GamerPower public API (giveaways, loot, betas across many stores) ---------- */
const GP_STORES = [[/indiegala/i, "IndieGala", "indiegala"], [/stove/i, "Stove", "stove"], [/prime gaming|amazon/i, "Amazon Prime", "amazon"], [/fanatical/i, "Fanatical", "fanatical"],
  [/ubisoft/i, "Ubisoft", "ubisoft"], [/microsoft store/i, "Microsoft Store", "msstore"], [/\bgog\b/i, "GOG", "gog"], [/itch\.?io/i, "itch.io", "itch"], [/epic games/i, "Epic Games", "epic"], [/steam/i, "Steam", "steam"]];
export function parseGamerPower(list, now = NOW) {
  const out = [];
  for (const g of Array.isArray(list) ? list : []) {
    if (!g || !g.title || (g.status && g.status !== "Active") || /gamerpower/i.test(g.title)) continue;
    const kind = /^game$/i.test(g.type) ? "game" : /early access|beta/i.test(g.type) ? "beta" : "loot";
    const plats = String(g.platforms || "");
    const hay = plats + " " + g.title + " " + (g.description || "");
    const hit = GP_STORES.find(([re]) => re.test(plats)) || GP_STORES.find(([re]) => re.test(g.title + " " + (g.description || "")));
    const platform = /android/i.test(plats) && !/pc/i.test(plats) ? "Android" : /ios/i.test(plats) && !/pc/i.test(plats) ? "iOS" : /playstation/i.test(plats) && !/pc/i.test(plats) ? "PlayStation"
      : /xbox/i.test(plats) && !/pc/i.test(plats) ? "Xbox" : /switch/i.test(plats) && !/pc/i.test(plats) ? "Switch" : /\bvr\b|oculus|meta quest/i.test(hay) && !/pc/i.test(plats) ? "VR" : "PC";
    let store = hit ? hit[1] : kind === "beta" ? "Open beta" : kind === "loot" ? "In-game loot" : platform === "PC" ? "Key giveaway" : platform, pre = kind !== "game" ? kind : hit ? hit[2] : slug(store);
    const title = g.title.replace(/\s*\((Steam|Epic Games|Epic|GOG|IndieGala|Itch\.io|PC|Xbox|PS[45]|Stove|Amazon|Prime Gaming|Microsoft Store|Ubisoft)\)\s*(Giveaway)?$/i, "").replace(/\s+Giveaway$/i, "")
      .replace(/\s*\((Steam|Epic Games|Epic|GOG|PC|Xbox|PS[45])\)(?=\s+Key$)/i, "").replace(/\s+(Steam\s+|Epic\s+|GOG\s+)?Key$/i, "").trim();
    const worth = /([$€£])\s*([\d.]+)/.exec(g.worth || "");
    const end = g.end_date && g.end_date !== "N/A" ? Date.parse(g.end_date.replace(" ", "T") + "Z") : NaN;
    if (Number.isFinite(end) && end <= now) continue;
    const o = {
      id: pre + "-" + slug(title), title, store, platform, kind, url: https(g.open_giveaway_url) || https(g.gamerpower_url),
      from: iso((g.published_date || "").replace(" ", "T") + "Z") || iso(now), to: Number.isFinite(end) ? iso(end) : "",
      price: worth ? Number(worth[2]) : 0, cur: worth ? worth[1] : "", desc: clip(g.description, 260), via: "GamerPower",
      needs: store === "Amazon Prime" ? "Needs Prime" : "", img: https(g.image) || https(g.thumbnail),
    };
    if (!o.url) continue;
    for (const k of Object.keys(o)) if (o[k] === "" || o[k] === 0) delete o[k];
    out.push(o);
  }
  return out;
}

/* ---------- Steam store data: cover, trailer, developer, genres, reviews ---------- */
export function pickSteam(title, items) {
  let best = null;
  for (const it of items || []) {
    if (it.type !== "app") continue;
    const sc = matchScore(title, it.name), nm = String(it.name);
    if (sc < 1) {                                                              // only accept "Title: Subtitle" style near-misses
      const rest = nm.toLowerCase().startsWith(title.toLowerCase()) ? nm.slice(title.length) : null;
      if (rest === null || !/^\s*[:\-–—(]/.test(rest) || /demo|pack|dlc|soundtrack|artbook|bundle|upgrade|expansion|prologue|playtest|\bbeta\b|chapter|episode/i.test(nm)) continue;
      if (ctitle(title).split(" ").length < 2) continue;                       // a one-word title is too easy to confuse ("Betrayer" is not "Betrayer: Curse of the Spine")
    }
    if (/\bdemo\b|soundtrack/i.test(nm) && !/demo/i.test(title)) continue;
    if (sc >= 0.85 && (!best || sc > best.sc)) best = { sc, id: it.id, name: nm };
  }
  return best;
}
export function steamFields(d) {
  const cats = (d.categories || []).map(c => c.description);
  const modes = ["Single-player", "Multi-player", "Co-op", "Online Co-op", "PvP", "Shared/Split Screen", "Cross-Platform Multiplayer", "MMO"].filter(m => cats.includes(m)).join(", ");
  const rel = Date.parse((d.release_date?.date || "").replace(/(\d+) (\w+),/, "$2 $1,"));
  const f = {
    steam: d.steam_appid, developer: (d.developers || []).slice(0, 2).join(", "), publisher: (d.publishers || []).slice(0, 2).join(", "),
    genres: (d.genres || []).map(g => g.description).filter(g => !/^(Free To Play|Early Access)$/i.test(g)).slice(0, 4), modes,
    released: Number.isFinite(rel) ? new Date(rel).toISOString().slice(0, 10) : "", recs: d.recommendations?.total || 0,
    age: d.required_age && String(d.required_age) !== "0" ? String(d.required_age) + "+" : "",
    img: https(d.header_image), vid: https(d.movies?.[0]?.hls_h264), desc: clip(d.short_description, 260),
    shots: (d.screenshots || []).slice(0, 5).map(x => https(x.path_thumbnail)).filter(Boolean),
  };
  if (d.metacritic?.score) { f.rating = d.metacritic.score; f.ratingFrom = "Metacritic"; }
  for (const k of Object.keys(f)) if (f[k] === "" || f[k] === 0 || (Array.isArray(f[k]) && !f[k].length)) delete f[k];
  return f;
}
async function enrichSteam(list, cache, max = 40) {
  let done = 0;
  for (const o of list) {                                                       // games already matched to Steam but missing newer fields
    if (done >= max) break;
    if (!/^\d+$/.test(String(o.steam || "")) || (o.shots && (o.vid || cache.noVid?.[o.steam]))) continue;
    done++;
    try {
      const d = (await getJson("steam-app-" + o.steam, "https://store.steampowered.com/api/appdetails?appids=" + o.steam + "&l=english&cc=us"))?.[o.steam]?.data;
      await sleep(FIX ? 0 : 1300);
      const f = d ? steamFields(d) : {};
      o.shots = f.shots || []; if (!o.vid && f.vid) o.vid = f.vid; if (!o.vid) (cache.noVid ||= {})[o.steam] = 1; if (!o.img && f.img) o.img = o.imgL = f.img;
    } catch (e) { console.warn("steam:", o.title, String(e.message || e)); }
  }
  for (const o of list) {
    if (done >= max) break;
    if (o.kind !== "game" || o.steam || ["Android", "iOS"].includes(o.platform)) continue;
    const key = ctitle(o.title); if (!key || (cache.steam[key] && NOW - cache.steam[key].at < 14 * 864e5 && !cache.steam[key].id)) continue;
    done++;
    try {
      let id = cache.steam[key]?.id;
      if (!id) {
        const title = o.title.replace(/ \((Steam key|\d+ games)\)$/i, "");
        const s = await getJson("steam-search-" + slug(title), "https://store.steampowered.com/api/storesearch/?term=" + encodeURIComponent(title) + "&l=english&cc=US");
        id = pickSteam(title, s.items)?.id || 0; cache.steam[key] = { id, at: NOW }; await sleep(FIX ? 0 : 1300);
      }
      if (!id) continue;
      const d = (await getJson("steam-app-" + id, "https://store.steampowered.com/api/appdetails?appids=" + id + "&l=english&cc=us"))?.[id]?.data;
      await sleep(FIX ? 0 : 1300);
      if (!d || d.type !== "game") { cache.steam[key] = { id: 0, at: NOW }; continue; }
      const f = steamFields(d);
      for (const [k, v] of Object.entries(f)) if (o[k] == null || o[k] === "" || (k === "img" && !/steamstatic|epicgames|unrealengine/.test(o.img || ""))) o[k] = v;
      if (!o.imgL) o.imgL = o.img;
    } catch (e) { console.warn("steam:", o.title, String(e.message || e)); }
  }
  return done;
}
/* ---------- App Store data for iPhone/iPad games: icon, screenshots, developer, rating (Apple's public search) ---------- */
export function pickApple(title, results) {
  const want = ctitle(title.replace(/\s*\((iOS|iPhone|iPad|Mobile)\)$/i, ""));
  let best = null;
  for (const r of results || []) {
    if (!r || !r.trackName || !r.artworkUrl512) continue;
    const name = String(r.trackName), head = ctitle(name.split(/\s[-\u2013\u2014:|]\s|:\s/)[0]);
    const sc = Math.max(ratio(want, ctitle(name)), ratio(want, head));
    if (sc >= 0.9 && (!best || sc > best.sc)) best = { sc, r };
  }
  if (!best) return null;
  const r = best.r, f = { store_url: https(r.trackViewUrl), img: https(r.artworkUrl512), shots: (r.screenshotUrls || []).slice(0, 5).map(https).filter(Boolean), developer: r.sellerName || r.artistName || "",
    genres: [r.primaryGenreName, ...(r.genres || [])].filter(g => g && g !== "Games").filter((g, i, a) => a.indexOf(g) === i).slice(0, 3) };
  if (r.averageUserRating && r.userRatingCount > 20) { f.rating = Math.round(r.averageUserRating * 20); f.ratingFrom = "App Store"; }
  return f;
}
async function enrichApple(list, cache, max = 30) {
  let done = 0; cache.apple ||= {};
  for (const o of list) {
    if (done >= max) break;
    if (o.kind !== "game" || o.img || !/apple|ios/i.test(o.store + " " + o.platform)) continue;
    const key = ctitle(o.title); if (!key || (cache.apple[key] && NOW - cache.apple[key] < 14 * 864e5)) continue;
    done++; cache.apple[key] = NOW;
    try {
      const term = o.title.replace(/\s*\((iOS|iPhone|iPad|Mobile)\)$/i, "");
      const j = await getJson("apple-" + slug(term), "https://itunes.apple.com/search?term=" + encodeURIComponent(term) + "&entity=software&limit=8&country=us");
      await sleep(FIX ? 0 : 3200);                                             // Apple allows roughly 20 searches a minute
      const f = pickApple(term, j.results);
      if (f) { const page = f.store_url; delete f.store_url; if (page && !/apps\.apple\.com/.test(o.url || "")) o.url = page;      // the App Store page itself, not a tracker's page
        for (const [k, v] of Object.entries(f)) if (o[k] == null || o[k] === "" || (Array.isArray(o[k]) && !o[k].length)) o[k] = v; }
      if (f && !o.imgL) o.imgL = o.img;
    } catch (e) { console.warn("apple:", o.title, String(e.message || e)); }
  }
  return done;
}
/* Some sources only give a store's general page. Point those at the game itself (the store's own search for its title). */
export function directUrl(o) {
  const u = o.url || "", q = encodeURIComponent(String(o.title).replace(/\s*\((iOS|Android|Mobile|Xbox|PS[45])\)$/i, ""));
  if (/xbox\.com\/[^/]+\/games\/free-to-play\/?$/i.test(u) || /xbox\.com\/[^/]+\/?$/i.test(u)) return "https://www.xbox.com/en-US/Search/Results?q=" + q;
  if (/playstation\.com\/[^/]+\/ps-plus(\/whats-new)?\/?$/i.test(u)) return "https://store.playstation.com/en-us/search/" + q;
  return u;
}
/* Where a link really goes. "official": a store's own site. "via": a forwarding page of one of our sources (GamerPower,
   AppRaven) that we could not follow to its end. "third": any other site (key giveaways and the like), never checked by us. */
const STORE_HOSTS = ["steampowered.com", "steamcommunity.com", "epicgames.com", "gog.com", "itch.io", "indiegala.com", "onstove.com", "amazon.com", "ubisoft.com", "ubi.com", "ea.com", "xbox.com", "microsoft.com",
  "playstation.com", "apple.com", "play.google.com", "meta.com", "oculus.com", "fab.com", "humblebundle.com", "fanatical.com", "gamejolt.com", "nintendo.com", "battle.net", "blizzard.com", "rockstargames.com"];
// Game publishers' and developers' own sites count as official (project rule, 23 Nov 2026). Key-giveaway sites do not.
const PUBLISHER_HOSTS = ["bethesda.net", "paradoxinteractive.com", "paradoxplaza.com", "bungie.net", "minecraft.net", "rocketleague.com", "farming-simulator.com", "overkillsoftware.com", "amplitude-studios.com",
  "riotgames.com", "warframe.com", "digitalextremes.com", "wargaming.net", "worldoftanks.com", "worldofwarships.com", "warthunder.com", "gaijin.net", "pathofexile.com", "square-enix.com", "square-enix-games.com", "sega.com",
  "bandainamcoent.com", "capcom.com", "2k.com", "cdprojektred.com", "cdprojekt.com", "hoyoverse.com", "nexon.com", "ncsoft.com", "plarium.com", "innersloth.com", "mojang.com", "505games.com", "devolverdigital.com",
  "thqnordic.com", "focus-entmt.com", "kochmedia.com", "plaion.com", "konami.com", "koeitecmo.com", "warnerbros.com", "wbgames.com", "activision.com", "callofduty.com", "ncsoft.com", "pearlabyss.com", "krafton.com", "pubg.com", "eveonline.com", "ccpgames.com", "trackmania.com", "nadeo.com"];
const SOURCE_HOSTS = ["gamerpower.com", "appraven.net"];
const hostOf = u => { try { const x = new URL(u); return x.protocol === "https:" ? x.hostname.toLowerCase() : ""; } catch (e) { return ""; } };
const inList = (h, list) => list.some(d => h === d || h.endsWith("." + d));
export function trustOf(url) { const h = hostOf(url); return !h ? "third" : inList(h, STORE_HOSTS) || inList(h, PUBLISHER_HOSTS) ? "official" : inList(h, SOURCE_HOSTS) ? "via" : "third"; }
const tidy = u => { try { const x = new URL(u); for (const k of [...x.searchParams.keys()]) if (/^(utm_|ref$|refid$|affiliate|aff_|partner|epic_affiliate|clickid|irclickid|mtm_)/i.test(k)) x.searchParams.delete(k); return x.href; } catch (e) { return u; } };
/* Follow our sources' forwarding links to the page they end on (HTTP redirects and "refresh" pages, at most 4 steps),
   so the app can send people straight to the store. Results are kept; a link that would not resolve is tried again a day later. */
async function resolveLinks(list, cache, max = 80) {
  cache.links ||= {}; let n = 0, done = 0;
  for (const o of list) {
    if (trustOf(o.url) !== "via") continue;
    let c = cache.links[o.url];
    if ((!c || (!c.to && NOW - c.at > 864e5)) && n < max && !FIX) {
      n++; let u = o.url, end = "";
      try {
        for (let hop = 0; hop < 4; hop++) {
          const r = await fetch(u, { redirect: "manual", headers: { "user-agent": UA, accept: "text/html" }, signal: AbortSignal.timeout(12000) });
          let next = r.status >= 300 && r.status < 400 ? r.headers.get("location") : "";
          if (!next && r.ok) { const m = /<meta[^>]+http-equiv=["']?refresh["']?[^>]+content=["'][^"']*url=([^"'>]+)/i.exec((await r.text()).slice(0, 20000)); next = m ? m[1].replace(/&amp;/g, "&") : ""; }
          if (!next) break;
          u = new URL(next, u).href; if (trustOf(u) !== "via") { end = u; break; }
        }
      } catch (e) { /* tried again tomorrow */ }
      c = cache.links[o.url] = { to: end && hostOf(end) ? tidy(end) : "", at: NOW }; await sleep(400);
    }
    if (c && c.to) { o.url = c.to; done++; }
  }
  for (const k of Object.keys(cache.links)) if (NOW - cache.links[k].at > 60 * 864e5) delete cache.links[k];
  return done;
}
/* Things that are free but not a full game to keep: demos, prologues, teasers (flag "demo") and free weekends or trials (duration "trial"). */
export function partial(o) {
  const t = String(o.title);
  if (/\b(free weekend|free play days|free trial|trial weekend)\b/i.test(t) || /\btrial\)?$/i.test(t)) return { duration: "trial" };
  if (/\b(demo|d\u00e9mo|demoversion|prolog|prologue|pr\u00f3logo|prologo|prelude|playable teaser|teaser|first chapter|chapter (1|one)|trial version)\b/i.test(t) || /(\u043f\u0440\u043e\u043b\u043e\u0433|\u0434\u0435\u043c\u043e|\u4f53\u9a13\u7248|\u8bd5\u73a9|\u8a66\u73a9|\u30c7\u30e2|\ub370\ubaa8)/i.test(t)) return { flag: "demo" };
  return null;
}
/* Xbox: find the game's own store page (the announcement only links the general page). Uses the Microsoft Store's
   public search suggestions; the reply's shape is read loosely, and anything unexpected leaves the search link in place. */
export function pickXbox(title, json) {
  const found = [];
  (function walk(n) { if (!n || typeof n !== "object") return; if (Array.isArray(n)) return n.forEach(walk);
    const t = n.Title || n.title, u = n.Url || n.url, metas = n.Metas || n.metas;
    let id = Array.isArray(metas) ? (metas.find(m => /BigCatalogId|ProductId/i.test(m.Key || m.key || "")) || {}).Value : n.BigCatalogId || n.ProductId || n.productId;
    if (!id && typeof u === "string") id = (/\/([0-9a-z]{12})(?:[/?#]|$)/i.exec(u) || [])[1];
    if (typeof t === "string" && typeof id === "string" && /^[0-9a-z]{12}$/i.test(id)) found.push({ t, id });
    Object.values(n).forEach(walk); })(json);
  let best = null;
  for (const f of found) { if (/\bdemo\b|bundle|soundtrack|add-?on/i.test(f.t) && !/demo|bundle/i.test(title)) continue; const sc = ratio(ctitle(title), ctitle(f.t)); if (sc >= 0.9 && (!best || sc > best.sc)) best = { sc, ...f }; }
  return best ? "https://www.xbox.com/en-US/games/store/" + slug(best.t) + "/" + best.id.toLowerCase() : "";
}
async function enrichXbox(list, cache, max = 15) {
  let done = 0; cache.xbox ||= {};
  for (const o of list) {
    if (done >= max) break;
    if (!/xbox\.com\/[^/]+\/Search\/Results/i.test(o.url || "")) continue;
    const key = ctitle(o.title); if (!key || (cache.xbox[key] && NOW - cache.xbox[key] < 3 * 864e5)) continue;
    done++; cache.xbox[key] = NOW;
    try {
      const j = await getJson("xbox-" + slug(o.title), "https://www.microsoft.com/msstoreapiprod/api/autosuggest?market=en-us&clientId=7F27B536-CF6B-4C65-8638-A0F8CBDFCA65&sources=xSearch-Products&filter=%2BClientType%3AStoreWeb&counts=8&query=" + encodeURIComponent(o.title));
      await sleep(FIX ? 0 : 800);
      const u = pickXbox(o.title, j); if (u) o.url = u; else console.warn("xbox: no page found for", o.title, JSON.stringify(j).slice(0, 300));
    } catch (e) { console.warn("xbox:", o.title, String(e.message || e)); }
  }
  return done;
}
export function tierOf(o) {
  if (o.kind !== "game") return undefined;
  if (["Android", "iOS"].includes(o.platform)) return "Mobile";
  const y = o.released ? +String(o.released).slice(0, 4) : 0;
  if (y && y < 2006) return "Retro";
  if (o.price >= 40) return "AAA";
  if (o.price >= 20 || o.recs > 20000) return "AA";
  if ((o.genres || []).includes("Casual") && !(o.price >= 10)) return "Casual";
  return "Indie";
}

/* ---------- merge with what we already knew ---------- */
const MANAGED = ["Epic Games", "GamerPower", "LootScraper"];                                 // entries from anywhere else are hand-kept and only end by their own date
// GamerPower gives every giveaway one page name, shared by its page link and its "open" link.
export const gpSlug = u => (/gamerpower\.com\/(?:open\/)?([a-z0-9-]{4,})\/?$/i.exec(u || "") || [])[1]?.toLowerCase().replace(/-giveaway$/, "") || "";
export const appId = u => (/apps\.apple\.com\/.*\/id(\d{6,})/i.exec(u || "") || [])[1] || "";
const appSlug = u => (/apps\.apple\.com\/[a-z-]+\/app\/([^/]+)\/id/i.exec(u || "") || [])[1] || "";   // the App Store's own name for the app
export function merge(prev, found, okSources, now = NOW) {
  const byId = new Map((prev || []).map(o => [o.id, { ...o }]));
  const live = o => !o.to || Date.parse(o.to) > now;
  const fresh = [];
  for (const n of found) {
    let cur = byId.get(n.id);
    const gs = gpSlug(n.url);
    const ai = appId(n.url);
    if (!cur && ai) cur = [...byId.values()].find(o => live(o) && appId(o.url) === ai);                                         // same App Store app under another title
    if (!cur && /apple/i.test(n.store)) cur = [...byId.values()].find(o => live(o) && o.store === n.store && appSlug(o.url) && appSlug(o.url) === slug(n.title));
    if (!cur && gs) cur = [...byId.values()].find(o => live(o) && gpSlug(o.url) === gs);                                       // same GamerPower page, hand-kept under another id or store name
    if (!cur) cur = [...byId.values()].find(o => o.store === n.store && o.platform === n.platform && live(o) && matchScore(n.title, o.title) >= 0.92);   // same giveaway under another id
    if (cur && !live(cur) && now - Date.parse(cur.to) > 3 * 864e5) {            // an old giveaway of the same game: start a new record
      byId.set(cur.id + "-" + String(cur.from || cur.to).slice(0, 10), { ...cur, id: cur.id + "-" + String(cur.from || cur.to).slice(0, 10) }); byId.delete(cur.id); cur = null;
    }
    if (cur) {
      const keep = {}; for (const k of ["tier", "genres", "desc", "rating", "ratingFrom", "needs", "duration", "flag", "from", "title", "store", "platform", "kind"]) if (cur[k] != null && cur[k] !== "" && !(STORE_LISTS.includes(n.via) && (k === "tier" || k === "genres") && n[k] != null && !(k === "genres" && !n.genres.length))) keep[k] = cur[k];   // a store's own list says its class and genres anew each run
      const generic = /xbox\.com\/[^/]+\/(games\/free-to-play|Search\/Results)|playstation\.com\/[^/]+\/(ps-plus\/whats-new|search)/i;
      if (cur.url && !generic.test(cur.url) && generic.test(n.url || "")) keep.url = cur.url;   // a store page found on an earlier run beats a general listing
      const o = { ...cur, ...n, ...keep, id: cur.id, seenAt: iso(now) };
      if (cur.gone && !n.to) delete o.to;                                          // it was ended only because a source skipped it once: it is back
      delete o.gone; delete o.miss;
      byId.set(cur.id, o);
      if (cur.img && /steamstatic/.test(cur.img)) Object.assign(byId.get(cur.id), { img: cur.img, imgL: cur.imgL || cur.img, ...(cur.shots ? { shots: cur.shots } : {}) });   // a Steam cover already there stays
    } else { byId.set(n.id, { ...n, seenAt: iso(now) }); fresh.push(n.id); }
  }
  const foundIds = new Set([...byId.values()].filter(o => o.seenAt === iso(now)).map(o => o.id));
  for (const o of byId.values()) {
    if (foundIds.has(o.id) || !live(o) || o.duration === "always") continue;
    if (okSources.includes(o.via)) {                                             // its source answered and no longer lists it: the giveaway is over,
      if (!o.to && !o.miss) o.miss = 1;                                          // but an open-ended one gets one more run, since sources drop entries for a run now and then
      else { o.to = iso(now); o.gone = 1; delete o.miss; }
    }
    else if (MANAGED.includes(o.via) && !o.to && o.from && now - Date.parse(o.from) > 45 * 864e5) o.to = iso(now);   // nobody has confirmed it for six weeks
  }
  let all = [...byId.values()].filter(o => live(o) || o.duration === "always" || now - Date.parse(o.to) < 60 * 864e5);   // ended giveaways leave after 60 days
  if (all.length > 1500) all = all.sort((a, b) => Date.parse(b.to || b.from || 0) - Date.parse(a.to || a.from || 0)).filter((o, i) => i < 1500 || live(o));
  return { offers: all, fresh };
}

/* ---------- extra outputs ---------- */
const xml = s => String(s ?? "").replace(/[<>&"']/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" }[c]));
export function rss(feed, now = NOW) {
  const items = feed.offers.filter(o => o.kind === "game" && o.duration !== "always" && o.duration !== "trial" && o.flag !== "demo" && (!o.to || Date.parse(o.to) > now)).sort((a, b) => Date.parse(b.from || 0) - Date.parse(a.from || 0)).slice(0, 50);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>Free Games Radar</title><link>${xml(SITE || "https://example.invalid/")}</link><description>Games the stores are giving away right now</description><lastBuildDate>${new Date(now).toUTCString()}</lastBuildDate>\n`
    + items.map(o => `<item><title>${xml(o.title + " is free on " + o.store)}</title><link>${xml(SITE ? SITE + "#g-" + encodeURIComponent(o.id) : o.url)}</link><guid isPermaLink="false">${xml(o.id + "@" + (o.from || ""))}</guid>${o.from ? `<pubDate>${new Date(o.from).toUTCString()}</pubDate>` : ""}<description>${xml((o.to ? "Free until " + new Date(o.to).toUTCString() + ". " : "") + (o.desc || "") + " " + o.url)}</description></item>`).join("\n")
    + `\n</channel></rss>\n`;
}
export function ics(feed, now = NOW) {
  const st = t => new Date(t).toISOString().replace(/[-:]|\.\d{3}/g, ""), esc = s => String(s || "").replace(/([,;\\])/g, "\\$1").replace(/\n/g, "\\n");
  const ev = (uid, start, title, desc, url) => ["BEGIN:VEVENT", "UID:" + uid + "@free-games-radar", "DTSTAMP:" + st(now), "DTSTART:" + st(start), "DTEND:" + st(Date.parse(start) + 18e5), "SUMMARY:" + esc(title), "DESCRIPTION:" + esc(desc), url ? "URL:" + url : "", "END:VEVENT"].filter(Boolean).join("\r\n");
  const evs = [
    ...(feed.upcoming || []).filter(u => Date.parse(u.from) > now).map(u => ev("start-" + u.id, u.from, "Free from today: " + u.title + " (" + u.store + ")", (u.to ? "Free until " + new Date(u.to).toUTCString() + ". " : "") + (u.url || ""), u.url)),
    ...feed.offers.filter(o => o.kind === "game" && o.duration !== "always" && o.duration !== "trial" && o.to && Date.parse(o.to) > now && Date.parse(o.to) - now < 60 * 864e5)
      .map(o => ev("end-" + o.id, iso(Date.parse(o.to) - 6 * 36e5), "Last hours: " + o.title + " free on " + o.store, o.url || "", o.url)),
  ];
  // calendar lines longer than 75 bytes are folded onto continuation lines that start with a space (RFC 5545)
  const fold = line => { const b = Buffer.from(line); if (b.length <= 75) return line; const out = []; let i = 0, w = 75;
    while (i < b.length) { let j = Math.min(i + w, b.length); while (j < b.length && (b[j] & 0xc0) === 0x80) j--; out.push(b.subarray(i, j).toString()); i = j; w = 74; } return out.join("\r\n "); };
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Free Games Radar//EN", "CALSCALE:GREGORIAN", "X-WR-CALNAME:Free Games Radar", ...evs, "END:VCALENDAR"].join("\r\n").split("\r\n").map(fold).join("\r\n") + "\r\n";
}
/* Phone alerts through ntfy (https://ntfy.sh): one push per new game, which opens the game when tapped. The topic is public
   (anyone who knows its name can subscribe), which suits a list of public giveaways. Topic names: letters, digits, - and _. */
export const NTFY_TOPIC = /^[A-Za-z0-9_-]{6,64}$/;
export function ntfyMessages(list, { topic, site } = {}) {
  if (!NTFY_TOPIC.test(String(topic || ""))) return [];
  return (Array.isArray(list) ? list : []).slice(0, 10).filter(o => o && o.title && o.store).map(o => {
    const end = o.to ? Date.parse(o.to) : NaN;
    const click = site ? site + "#g-" + encodeURIComponent(o.id) : /^https:\/\//.test(String(o.url || "")) ? String(o.url) : "";
    return { topic, title: ("Free on " + o.store + ": " + o.title).slice(0, 200),
      message: (isNaN(end) ? "Free to keep. No end date given." : "Free to keep until " + new Date(end).toUTCString().slice(5, 22) + " UTC.") + " Tap to open it.",
      tags: ["video_game"], ...(click ? { click } : {}) };
  });
}

// Sent by a separate step after the new feed is published (--announce), so a failed publish never makes the next run repeat the messages.
async function announce(list) {
  if (!list.length || FIX) return;
  const lines = list.slice(0, 10).map(o => `${o.title} is free on ${o.store}${o.to ? " until " + new Date(o.to).toUTCString().slice(5, 22) + " UTC" : ""}\n${SITE ? SITE + "#g-" + encodeURIComponent(o.id) : o.url}`);
  const post = (url, body) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) })
    .then(r => { if (!r.ok) console.warn("announce: HTTP " + r.status); }).catch(e => console.warn("announce:", e.message));
  if (process.env.DISCORD_WEBHOOK) await post(process.env.DISCORD_WEBHOOK, { content: lines.join("\n\n").slice(0, 1900) });
  if (process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID) await post(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, { chat_id: process.env.TELEGRAM_CHAT_ID, text: lines.join("\n\n").slice(0, 3900) });
  const server = /^https:\/\/[^\s/]+\/?$/.test(process.env.NTFY_SERVER || "") ? process.env.NTFY_SERVER.replace(/\/$/, "") : "https://ntfy.sh";
  for (const m of ntfyMessages(list, { topic: process.env.NTFY_TOPIC, site: SITE })) await post(server, m);
}

/* ---------- health: a source that has not answered for a day fails the job, so GitHub emails the owner ---------- */
export const WATCHED = ["Epic Games", "GamerPower", "LootScraper", "GOG free collection", "Xbox Wire", "PlayStation Blog", "Microsoft Store free games", "Xbox free-to-play page", "PlayStation Store free games"];
export function health(prev, sources, now = NOW) {
  const h = { ...(prev || {}) };
  for (const n of WATCHED) if (sources[n]?.ok || !h[n]) h[n] = sources[n]?.ok ? iso(now) : h[n] || iso(now);   // a new source gets a day's grace
  return h;
}
export const silent = (h, now = NOW, hours = 24) => WATCHED.filter(n => h?.[n] && now - Date.parse(h[n]) > hours * 36e5);
// GOG's permanently free collection is most of the data and changes slowly; it goes in its own file so the app's first load stays small
export const isCollection = o => o.duration === "always" && (o.via === "GOG free collection" || STORE_LISTS.includes(o.via));
// a game the store's own free list no longer shows is not free any more: it leaves, as long as that list answered on this run
export const dropGone = (offers, okSources, foundIds, lists = STORE_LISTS) => offers.filter(o => !(lists.includes(o.via) && okSources.includes(o.via) && !foundIds.has(o.id)));

/* ---------- main ---------- */
async function main() {
  const read = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return d; } };
  if (flag("--check")) {                                                          // run by the workflow after publishing
    const h = read(path.join(OUT, "data", "cache.json"), {}).health || {}, quiet = silent(h);
    for (const n of WATCHED) console.log(n.padEnd(22), h[n] ? "last answered " + h[n] : "no record yet");
    if (quiet.length) { console.log("::error::No answer for more than 24 hours from: " + quiet.join(", ") + ". Their last good entries are kept; the reader probably needs a fix."); process.exitCode = 1; }
    return;
  }
  const pending = path.join(OUT, "data", "announce.json");
  if (flag("--announce")) { const list = read(pending, []); await announce(list); fs.rmSync(pending, { force: true }); console.log("announced", list.length); return; }
  const prev = read(path.join(OUT, "feed.json"), null) || read(path.join(ROOT, "feed.json"), { offers: [], upcoming: [] });
  const prevColl = read(path.join(OUT, "collection.json"), null);
  prev.offers = (prev.offers || []).filter(o => !/^(xboxf2p|psf2p)-/.test(o.id));    // the earlier hand-kept console lists; the stores' own lists replaced them
  if (prevColl && Array.isArray(prevColl.offers)) prev.offers = [...(prev.offers || []).filter(o => !prevColl.offers.some(c => c.id === o.id)), ...prevColl.offers];
  const fixed = read(path.join(ROOT, "data", "static.json"), {});
  const cachePath = path.join(OUT, "data", "cache.json"), cache = read(cachePath, { steam: {} }); cache.steam ||= {};
  const sources = {}, found = [], soon = []; let upcoming = null;
  const add = list => { for (const o of list) if (!found.some(f => f.id === o.id) && !soon.some(f => f.id === o.id)) (Date.parse(o.from) > NOW ? soon : found).push(o); return list.length; };   // announced but not started yet: "coming"
  const run = async (name, fn) => { try { const n = await fn(); sources[name] = { ok: true, n }; } catch (e) { sources[name] = { ok: false, error: String(e.message || e).slice(0, 140) }; console.warn(name + " failed:", e.message || e); } };
  await run("Epic Games", async () => { const r = parseEpic(await getJson("epic", "https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions?locale=en-US&country=US&allowCountries=US"));
    if (!r.offers.length && !r.upcoming.length) throw new Error("no promotions in the reply"); found.push(...r.offers); upcoming = r.upcoming; return r.offers.length + r.upcoming.length; });
  await run("GamerPower", async () => { const raw = await getJson("gamerpower", "https://www.gamerpower.com/api/giveaways");
    if (!Array.isArray(raw)) throw new Error("the reply was not a list of giveaways");
    const r = parseGamerPower(raw);
    if (!r.length && (prev.offers || []).filter(o => o.via === "GamerPower" && (!o.to || Date.parse(o.to) > NOW)).length > 10) throw new Error("an empty list, while many of its giveaways were live on the last run");
    const epicNow = found.filter(o => o.store === "Epic Games"); const keep = r.filter(o => !(o.store === "Epic Games" && epicNow.some(e => matchScore(o.title, e.title) >= 0.85))); found.push(...keep); return keep.length; });
  await run("LootScraper", async () => { const r = parseLootScraper(await getText("lootscraper", "https://feed.eikowagenknecht.com/lootscraper.xml"));
    if (!r.length) throw new Error("no entries read from the feed");
    const keep = r.filter(o => !found.some(f => f.store === o.store && f.platform === o.platform && matchScore(o.title, f.title) >= 0.9)); found.push(...keep); return keep.length; });
  await run("Curated list", async () => { const c = read(path.join(ROOT, "data", "curated.json"), { offers: [] });
    const list = (c.offers || []).filter(o => o && o.id && o.title && o.store && /^https:\/\//.test(o.url || "") && (!o.to || Date.parse(o.to) > NOW)).map(o => ({ kind: "game", platform: "PC", ...o }));
    return add(list); });
  const events = [];
  await run("Xbox Wire", async () => { const x = await getText("xboxwire", "https://news.xbox.com/en-us/feed/"); events.push(...parseEvents(x, "Xbox")); return add(parseXboxWire(x)); });
  await run("PlayStation Blog", async () => { const x = await getText("psblog", "https://blog.playstation.com/feed/"); events.push(...parseEvents(x, "PlayStation")); return add(parsePsBlog(x)); });
  let gogWhole = false;                                                          // every page of GOG's free list was read: games missing from it are no longer free
  await run("GOG free collection", async () => { let all = [], pages = 1, read = 0;
    for (let pg = 1; pg <= Math.min(pages, 20); pg++) { const j = await getJson("gog-" + pg, "https://catalog.gog.com/v1/catalog?limit=48&price=between%3A0%2C0&order=desc%3Atrending&productType=in%3Agame%2Cpack&page=" + pg + "&countryCode=US&locale=en-US&currencyCode=USD");
      pages = j.pages || 1; read = pg; all.push(...parseGog(j)); if (!FIX) await sleep(700); }
    if (!all.length) throw new Error("no free games read from the catalogue");
    gogWhole = read >= pages && all.length > 50;
    found.push(...all); return all.length; });
  await run("Microsoft Store free games", async () => { const all = [];
    for (let pg = 1, more = true; more && pg <= 6; pg++) { const j = await getJson("ms-free-" + pg, "https://apps.microsoft.com/api/Reco/GetComputedProductsList?listName=topFree&pgNo=" + pg + "&noItems=50&filteredCategories=all&mediaType=games&gl=US&hl=en-US");
      const got = parseMsStore(j, (pg - 1) * 50); all.push(...got.filter(o => !all.some(a => a.id === o.id))); more = !!j.hasMorePages && got.length > 0 && !FIX; if (more) await sleep(600); }
    if (!all.length) throw new Error("no free games read from the store's list");
    for (const o of all) { o.pop = popOf(o.chart, all.length + 10); delete o.chart; }   // the "top free" chart is the store's own popularity order
    found.push(...all); return all.length; });
  await run("Xbox free-to-play page", async () => { const ids = xboxIds(await getText("xboxf2p", "https://www.xbox.com/en-US/games/free-to-play", { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36", "accept-language": "en-US,en;q=0.9" }));
    if (!ids.length) throw new Error("no product numbers on Xbox's page");
    const all = [];
    for (let i = 0; i < Math.min(ids.length, 200); i += 20) { all.push(...parseXboxCatalog(await getJson("xbox-catalog-" + (i / 20 + 1), "https://displaycatalog.mp.microsoft.com/v7.0/products?bigIds=" + ids.slice(i, i + 20).join(",") + "&market=US&languages=en-us"))); if (FIX) break; await sleep(500); }
    if (!all.length) throw new Error("none of the " + ids.length + " products on Xbox's page is a game priced at zero");
    all.sort((a, b) => ids.indexOf(a.id.slice(9).toUpperCase()) - ids.indexOf(b.id.slice(9).toUpperCase()));
    all.forEach((o, i) => { o.pop = Math.max(50, 100 - i * 3); });   // Xbox's own picks of its top free games, in its order
    found.push(...all); return all.length; });
  const psAsk = (name, filterBy, off) => getJson(name, "https://web.np.playstation.com/api/graphql/v1/op?operationName=categoryGridRetrieve&variables=" + encodeURIComponent(JSON.stringify({ id: PS_BROWSE, pageArgs: { size: 100, offset: off }, sortBy: { name: "downloads30", isAscending: false }, filterBy, facetOptions: [], maxResults: null }))
        + "&extensions=" + encodeURIComponent(JSON.stringify({ persistedQuery: { version: 1, sha256Hash: PS_HASH } })), { "content-type": "application/json", "x-psn-store-locale-override": "en-US", "x-apollo-operation-name": "categoryGridRetrieve" });
  await run("PlayStation Store free games", async () => { const all = []; let total = 1;
    for (let off = 0; off < Math.min(total, 600); off += 100) {
      // sorted by the store's "Most downloaded" (last 30 days): the order is the popularity
      const j = await getJson("ps-free-" + off, "https://web.np.playstation.com/api/graphql/v1/op?operationName=categoryGridRetrieve&variables=" + encodeURIComponent(JSON.stringify({ id: PS_BROWSE, pageArgs: { size: 100, offset: off }, sortBy: { name: "downloads30", isAscending: false }, filterBy: ["webBasePrice:0-0"], facetOptions: [], maxResults: null }))
        + "&extensions=" + encodeURIComponent(JSON.stringify({ persistedQuery: { version: 1, sha256Hash: PS_HASH } })), { "content-type": "application/json", "x-psn-store-locale-override": "en-US", "x-apollo-operation-name": "categoryGridRetrieve" });
      if (j.errors && !j.data) throw new Error("the store refused: " + String(j.errors[0]?.message || "").slice(0, 80));
      const got = parsePsStore(j); all.push(...got.filter(o => !all.some(a => a.id === o.id))); total = FIX ? 0 : j?.data?.categoryGridRetrieve?.pageInfo?.totalCount || 0; if (!got.length) break; if (off + 100 < total) await sleep(600); }
    if (!all.length) throw new Error("no free games read from the store");
    all.forEach((o, i) => { o.pop = popOf(i, all.length + 10); });
    // Genres: the store gives them only as a filter, so ask once per genre which free games have it (about 19 small requests).
    const gen = {}; let gOk = 0;
    for (const k of PS_GENRE_KEYS) { try { const j = await psAsk("ps-genre-" + k, ["webBasePrice:0-0", "conceptGenres:" + k], 0); for (const c of j?.data?.categoryGridRetrieve?.concepts || []) (gen["psfree-" + slug(String(c.id))] ||= []).push(PS_GENRES[k]); gOk++; if (!FIX) await sleep(300); } catch (e) { } }
    if (gOk >= PS_GENRE_KEYS.length / 2) for (const o of all) { o.genres = gen[o.id] || []; o.tier = psTier(o.genres, o.title); }
    found.push(...all); return all.length; });
  add((prev.upcoming || []).filter(u => u.store !== "Epic Games" && Date.parse(u.from) <= NOW && (!u.to || Date.parse(u.to) > NOW)));   // an announced console game whose day has come, even if its post has left the feed
  const ok = Object.entries(sources).filter(([, s]) => s.ok).map(([n]) => n);
  const merged = merge(prev.offers, found, ok), fresh = merged.fresh;
  const offers = dropGone(merged.offers, ok, new Set(merged.offers.filter(o => o.seenAt === iso(NOW)).map(o => o.id)), gogWhole ? [...STORE_LISTS, "GOG free collection"] : STORE_LISTS);
  crossPop(offers);
  const up = [...(upcoming || (prev.upcoming || []).filter(u => u.store === "Epic Games")), ...soon, ...(prev.upcoming || []).filter(u => u.store !== "Epic Games" && !soon.some(s => s.id === u.id))]
    .filter((u, i, all) => Date.parse(u.from) > NOW && all.findIndex(x => x.id === u.id) === i).map(u => ({ ...(prev.upcoming || []).find(p => p.id === u.id), ...u }));
  const liveFirst = [...up, ...offers.filter(o => !o.to || Date.parse(o.to) > NOW), ...offers];
  for (const o of [...offers, ...up]) o.url = directUrl(o);
  if (!flag("--no-steam")) sources["Direct links"] = { ok: true, n: await resolveLinks(liveFirst.filter((o, i, a) => a.indexOf(o) === i && (!o.to || Date.parse(o.to) > NOW)), cache) };
  if (!flag("--no-steam")) sources["Xbox pages"] = { ok: true, n: await enrichXbox(liveFirst, cache) };
  if (!flag("--no-steam")) sources["App Store"] = { ok: true, n: await enrichApple(liveFirst, cache) };
  if (!flag("--no-steam")) sources.Steam = { ok: true, n: await enrichSteam(liveFirst, cache, +opt("--max") || 40) };
  for (const o of [...offers, ...up]) { o.url = directUrl(o); if (o.kind === "game" && !o.flag) { const pt = partial(o); if (pt && pt.flag) o.flag = pt.flag; else if (pt && !o.duration) o.duration = pt.duration; } if (o.kind === "game" && !o.tier) o.tier = tierOf(o); if (!o.kind) o.kind = "game"; delete o.seenAt;
    o.trust = trustOf(o.url); if (o.trust === "third") o.host = hostOf(o.url) || "unknown site"; else delete o.host; }
  cache.health = health(cache.health, sources);
  const quiet = silent(cache.health); if (quiet.length) console.warn("silent for over a day:", quiet.join(", "));
  const feed = { v: 1, status: { updatedAt: ok.length ? iso(NOW) : prev.status?.updatedAt || iso(NOW), source: "Epic Games, GamerPower, LootScraper, GOG, Microsoft Store, Xbox, PlayStation Store, Xbox Wire, PlayStation Blog, Steam and App Store data", sources },
    offers: offers.filter(o => !isCollection(o)).sort((a, b) => a.id.localeCompare(b.id)), upcoming: up, collection: "collection.json",
    events: [...events, ...(prev.events || []).filter(e => !events.some(x => x.id === e.id) && Date.parse(e.to) > NOW && !sources[e.store === "PlayStation" ? "PlayStation Blog" : "Xbox Wire"]?.ok)].filter(e => Date.parse(e.to) > NOW),
    releases: fixed.releases || prev.releases || [], platforms: fixed.platforms || prev.platforms || [], routes: fixed.routes || prev.routes || [] };
  fs.mkdirSync(path.join(OUT, "data"), { recursive: true });
  fs.writeFileSync(path.join(OUT, "feed.json"), JSON.stringify(feed));
  fs.writeFileSync(path.join(OUT, "collection.json"), JSON.stringify({ v: 1, updatedAt: feed.status.updatedAt, offers: offers.filter(isCollection).sort((a, b) => a.id.localeCompare(b.id)) }));
  fs.writeFileSync(path.join(OUT, "feed.xml"), rss(feed));
  fs.writeFileSync(path.join(OUT, "free-games.ics"), ics(feed));
  cache.announced ||= {};
  for (const k of Object.keys(cache.announced)) if (NOW - Date.parse(cache.announced[k]) > 30 * 864e5) delete cache.announced[k];
  const news = offers.filter(o => fresh.includes(o.id) && o.kind === "game" && o.duration !== "always" && !cache.announced[o.id]);
  for (const k of Object.keys(cache.steam)) if (NOW - (cache.steam[k].at || 0) > 180 * 864e5) delete cache.steam[k];    // throttles and look-ups that are long stale
  for (const c of [cache.apple, cache.xbox]) for (const k of Object.keys(c || {})) if (NOW - c[k] > 30 * 864e5) delete c[k];
  if ((prev.offers || []).length && news.length) { for (const o of news) cache.announced[o.id] = iso(NOW); fs.writeFileSync(pending, JSON.stringify(news.map(o => ({ id: o.id, title: o.title, store: o.store, to: o.to, url: o.url })))); }
  fs.writeFileSync(cachePath, JSON.stringify(cache));
  console.log(`feed: ${offers.length} offers (${offers.filter(o => !o.to || Date.parse(o.to) > NOW).length} live), ${up.length} upcoming, ${fresh.length} new`, JSON.stringify(sources));
  if (!ok.length) process.exitCode = 2;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
