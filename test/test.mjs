// Run with: node test/test.mjs
import assert from "node:assert/strict";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { execFileSync } from "node:child_process";
import { steamPrice, pacific, trustOf, parseXboxWire, parsePsBlog, namesIn, health, silent, WATCHED, isCollection, parseGog, parseMsStore, xboxIds, parseXboxCatalog, parsePsStore, dropGone, parseEvents, loosespan, msCasual, psTier, crossPop, popOf, STORE_LISTS, appId, parseLootScraper, pickXbox, partial, directUrl, pickApple, gpSlug, parseEpic, parseGamerPower, merge, matchScore, pickSteam, tierOf, rss, ics } from "../scripts/build-feed.mjs";
const here = path.dirname(new URL(import.meta.url).pathname), now = Date.parse("2026-11-13T17:00:00Z");
const fx = n => JSON.parse(fs.readFileSync(path.join(here, "fixtures", n + ".json"), "utf8"));

const e = parseEpic(fx("epic"), now);
assert.deepEqual(e.offers.map(o => o.id), ["epic-knightica"], "only the game that costs 0 now is live");
assert.deepEqual(e.upcoming.map(o => o.id), ["epic-alien-isolation"], "a 20% sale is not a giveaway");
assert.equal(e.upcoming[0].url, "https://store.epicgames.com/en-US/p/alien-isolation");
assert.equal(e.upcoming[0].price, 39.99); assert.equal(e.upcoming[0].cur, "$");
assert.deepEqual(e.upcoming[0].epic, { ns: "df37f065c3f14eadbf011177396e2966", id: "d37f3694e7a04edb8347f3cb6320f9d3" });
assert.equal(e.offers[0].to, "2026-11-19T16:00:00Z");

const g = parseGamerPower(fx("gamerpower"), now);
assert.deepEqual(g.map(o => o.id).sort(), ["epic-knightica", "indiegala-ancient-evil", "loot-portal-knights-starter-pack", "steam-brand-new-shooter"]);
const anc = g.find(o => o.id === "indiegala-ancient-evil"); assert.equal(anc.store, "IndieGala"); assert.equal(anc.title, "ANCIENT EVIL"); assert.equal(anc.to, undefined);
assert.equal(g.find(o => o.kind === "loot").price, undefined);

const prev = [{ id: "indiegala-ancient-evil", title: "ANCIENT EVIL", store: "IndieGala", platform: "PC", kind: "game", via: "GamerPower", tier: "Indie", desc: "Curated text", from: "2026-11-09T00:00:00Z" },
  { id: "indiegala-gone", title: "Gone Game", store: "IndieGala", platform: "PC", kind: "game", via: "GamerPower", from: "2026-11-01T00:00:00Z" },
  { id: "amazon-kept", title: "Kept", store: "Amazon Prime", platform: "PC", kind: "game", via: "", to: "2026-12-01T00:00:00Z" },
  { id: "gogfree-openttd", title: "OpenTTD", store: "GOG", platform: "PC", kind: "game", via: "GOG free collection", duration: "always" }];
const m = merge(prev, [...e.offers, ...g.filter(o => o.id !== "epic-knightica")], ["Epic Games", "GamerPower"], now);
const by = Object.fromEntries(m.offers.map(o => [o.id, o]));
assert.equal(by["indiegala-ancient-evil"].desc, "Curated text", "hand-written text survives a refresh");
assert.equal(by["indiegala-ancient-evil"].from, "2026-11-09T00:00:00Z");
assert.equal(by["indiegala-gone"].to, undefined, "an open-ended giveaway its source skips once gets one more run");
const m1b = merge(m.offers, g.filter(o => o.id !== "epic-knightica"), ["Epic Games", "GamerPower"], now + 3 * 36e5);
assert.ok(m1b.offers.find(o => o.id === "indiegala-gone").to, "skipped twice: the giveaway is closed");
const back = merge(m1b.offers, [{ id: "indiegala-gone", title: "Gone Game", store: "IndieGala", platform: "PC", kind: "game", via: "GamerPower", url: "https://example.com/" }], ["GamerPower"], now + 6 * 36e5);
const gb = back.offers.find(o => o.id === "indiegala-gone"); assert.equal(gb.to, undefined, "listed again: it is live again"); assert.equal(gb.gone, undefined); assert.deepEqual(back.fresh, [], "and not announced a second time");
assert.ok(matchScore("Star Wars Jedi Knight II", "Star Wars Jedi Knight III") < 0.85, "sequels are different games");
assert.ok(matchScore("Starter Pack 1", "Starter Pack 2") < 0.85);
assert.equal(new Date(pacific(Date.UTC(2026, 6, 5), 23, 59)).toISOString(), "2026-07-06T06:59:00.000Z", "summer time: Pacific is 7 hours behind");
assert.equal(new Date(pacific(Date.UTC(2026, 11, 5), 23, 59)).toISOString(), "2026-12-06T07:59:00.000Z", "winter time: 8 hours");
const wire = `<rss><channel><item><title>Free Play Days – Long Game</title><link>https://news.xbox.com/x</link><pubDate>Fri, 02 Jan 2026 17:00:00 GMT</pubDate><description>Play from Thursday, December 30 until Sunday, January 4.</description></item></channel></rss>`;
const nw = parseXboxWire(wire, Date.parse("2026-01-02T18:00:00Z")); assert.equal(nw.length, 1); assert.ok(nw[0].from < nw[0].to && nw[0].from.startsWith("2025-12-30"), "a December date in a January post is last year's");
const cal = ics({ offers: [{ id: "x", title: "A very long title ".repeat(8), store: "Steam", kind: "game", to: "2026-11-20T00:00:00Z", url: "https://example.com/" }], upcoming: [] }, now);
assert.ok(cal.split("\r\n").every(l => Buffer.byteLength(l) <= 75), "calendar lines are folded at 75 bytes"); assert.ok(cal.includes("\r\n ")); assert.ok(matchScore("Portal", "Portal 2") < 0.85);
assert.equal(by["amazon-kept"].to, "2026-12-01T00:00:00Z"); assert.equal(by["gogfree-openttd"].to, undefined);
assert.deepEqual(m.fresh.sort(), ["epic-knightica", "loot-portal-knights-starter-pack", "steam-brand-new-shooter"]);
{ // Epic drops a game the minute it ends; GamerPower lists it until midnight. The exact end stays, and a later giveaway gets its own dates.
  const t = Date.parse("2026-12-31T16:02:00Z"), epic = { id: "epic-crab", title: "Crab", store: "Epic Games", platform: "PC", kind: "game", via: "Epic Games", url: "https://store.epicgames.com/p/crab", from: "2026-12-30T16:00:00Z", to: "2026-12-31T16:00:00Z" };
  const gp = { ...epic, via: "GamerPower", url: "https://www.gamerpower.com/open/crab", from: "2026-12-30T17:00:00Z", to: "2026-12-31T23:59:00Z" };
  const one = merge([epic], [gp], ["Epic Games", "GamerPower"], t).offers, two = merge(one, [gp], ["Epic Games", "GamerPower"], t + 36e5).offers;
  for (const l of [one, two]) assert.equal(l.find(o => o.id === "epic-crab").to, "2026-12-31T16:00:00Z", "a finished Epic game does not come back until midnight");
  assert.equal(merge([epic], [{ ...gp, from: "2027-01-01T16:00:00Z", to: "2027-01-02T16:00:00Z" }], ["GamerPower"], t + 864e5).offers.find(o => o.id === "epic-crab").to, "2027-01-02T16:00:00Z", "a new giveaway of the same game is live again");
}
const m2 = merge(prev, [], [], now); assert.equal(m2.offers.find(o => o.id === "indiegala-gone").to, undefined, "a failed source closes nothing");

assert.ok(matchScore("Alien: Isolation", "Alien Isolation") >= 0.85); assert.ok(matchScore("Betrayer", "Betrayal at Club Low") < 0.85);
assert.equal(pickSteam("WRC Generations", [{ type: "app", id: 1, name: "WRC Generations - Fully Loaded DLC Pack" }, { type: "app", id: 2, name: "WRC Generations – The FIA WRC Official Game" }]).id, 2);
assert.equal(pickSteam("Betrayer", [{ type: "app", id: 1, name: "Betrayer Demo" }, { type: "app", id: 2, name: "Betrayer: Curse of the Spine - Prologue" }, { type: "app", id: 3, name: "Betrayer: Curse of the Spine" }]), null);
assert.equal(pickSteam("Sharknado VR", [{ type: "app", id: 7, name: "Sharknado VR: Eye of the Storm" }]).id, 7);
const old = merge([{ id: "apple-x", title: "X", store: "Apple App Store", platform: "iOS", kind: "game", via: "", from: "2026-08-01T00:00:00Z" }], [], ["Epic Games", "GamerPower"], now);
assert.equal(old.offers[0].to, undefined, "hand-kept entries are never closed by the builder");
assert.equal(tierOf({ kind: "game", platform: "PC", price: 59.99 }), "AAA"); assert.equal(tierOf({ kind: "game", platform: "iOS" }), "Mobile"); assert.equal(tierOf({ kind: "game", platform: "PC", released: "1997-01-01" }), "Retro");

// Epic's holiday games have no price of their own: Steam's full dollar price stands in, never over a price the store gave
{
  const p = { price_overview: { currency: "USD", initial: 3999, final: 799 } }, o = { kind: "game", platform: "PC", tier: "Indie" };
  assert.equal(steamPrice(o, p), true); assert.deepEqual([o.price, o.cur, o.tier], [39.99, "$", undefined]); assert.equal(tierOf(o), "AA");
  assert.equal(steamPrice({ price: 5 }, p), false); assert.equal(steamPrice({}, { price_overview: { currency: "EUR", initial: 3999 } }), false); assert.equal(steamPrice({}, {}), false);
}

// whole run against fixtures, into a scratch folder
const out = fs.mkdtempSync(path.join(os.tmpdir(), "fgr-"));
fs.writeFileSync(path.join(out, "feed.json"), JSON.stringify({ offers: prev, upcoming: [] }));
const log = execFileSync("node", [path.join(here, "../scripts/build-feed.mjs"), "--fixtures", path.join(here, "fixtures"), "--out", out, "--no-steam", "--now", "2026-11-13T17:00:00Z"], { encoding: "utf8" });
const feed = JSON.parse(fs.readFileSync(path.join(out, "feed.json"), "utf8"));
assert.equal(feed.offers.filter(o => o.id === "epic-knightica").length, 1, "Epic and GamerPower reporting the same game make one entry");
assert.deepEqual(feed.upcoming.map(o => o.id).sort(), ["epic-alien-isolation", "psplus-neon-racer", "psplus-ratchet-clank"], "announced PS Plus games wait in upcoming until their day");
assert.ok(feed.offers.some(o => o.id === "xbox-sunderfolk" && o.store === "Xbox Free Play Days"), "Xbox Wire's current weekend is read");
assert.equal(feed.offers.filter(o => o.id === "psplus-dead-island-2").length, 1, "a hand-kept console game and the blog's copy are one entry");
const coll = JSON.parse(fs.readFileSync(path.join(out, "collection.json"), "utf8"));
assert.ok(coll.offers.length >= 1 && coll.offers.every(isCollection), "GOG's always-free games are in collection.json"); assert.ok(!feed.offers.some(isCollection), "and not in feed.json"); assert.equal(feed.collection, "collection.json");
assert.equal(feed.status.sources["Xbox Wire"].ok, true); assert.equal(feed.status.sources["PlayStation Blog"].ok, true);
// the stores' own free lists: Microsoft Store, Xbox, PlayStation Store. Nothing is hand-typed; price zero is the store's word.
const mss = parseMsStore(fx("ms-free-1"));
assert.deepEqual(mss.map(o => o.id), ["msfree-9nblggh4r32n", "msfree-9wzdncrfhwd2"], "paid games and broken product numbers are left out"); assert.equal(mss[0].url, "https://apps.microsoft.com/detail/9NBLGGH4R32N");
assert.equal(mss[0].rating, 88); assert.equal(mss[0].released, "2018-07-25"); assert.ok(!/</.test(mss[0].desc)); assert.equal(mss[1].rating, undefined); assert.deepEqual(mss[0].genres, ["Racing & flying"]);
assert.deepEqual(xboxIds(fs.readFileSync(path.join(here, "fixtures", "xboxf2p.xml"), "utf8")), ["BT5P2X999VH2", "C0N5X8G4Q1ZZ", "9CURRENCYPCK"], "product numbers on Xbox's page, once each; the excluded list is not read");
const xb = parseXboxCatalog(fx("xbox-catalog-1"));
assert.deepEqual(xb.map(o => o.id), ["xboxfree-bt5p2x999vh2"], "only games priced at zero: no paid games, no coin packs"); assert.equal(xb[0].url, "https://www.xbox.com/en-US/games/store/fortnite/BT5P2X999VH2"); assert.equal(xb[0].img, "https://store-images.s-microsoft.com/image/hero.fn");
const pss = parsePsStore(fx("ps-free-0"));
assert.deepEqual(pss.map(o => o.id), ["psfree-228748", "psfree-223118"], "paid games and games tied to PS Plus are left out"); assert.equal(pss[0].url, "https://store.playstation.com/en-us/concept/228748"); assert.equal(pss[0].img, "https://image.api.playstation.com/vulcan/wide228748.jpg");
for (const o of [...mss, ...xb, ...pss]) { assert.equal(o.duration, "always"); assert.ok(STORE_LISTS.includes(o.via)); assert.ok(isCollection(o)); assert.equal(trustOf(o.url), "official", o.url); }
{ const gone = { id: "psfree-1", via: "PlayStation Store free games" }, kept = { id: "psfree-2", via: "PlayStation Store free games" }, other = { id: "gogfree-x", via: "GOG free collection" };
  assert.deepEqual(dropGone([gone, kept, other], ["PlayStation Store free games"], new Set(["psfree-2"])).map(o => o.id), ["psfree-2", "gogfree-x"], "a game the store no longer lists as free leaves");
  assert.equal(dropGone([gone, kept], [], new Set()).length, 2, "but nothing leaves on a run where the store did not answer"); }
for (const n of STORE_LISTS) assert.equal(feed.status.sources[n].ok, true, n + " ran against its fixture");
assert.ok(["msfree-9nblggh4r32n", "xboxfree-bt5p2x999vh2", "psfree-228748"].every(id => coll.offers.some(o => o.id === id)), "the store lists land in collection.json");
assert.ok(!feed.offers.some(o => /^(xboxf2p|psf2p)-/.test(o.id)) && !coll.offers.some(o => /^(xboxf2p|psf2p)-/.test(o.id)), "no hand-kept console free-to-play entries remain");
// free online-play weekends become notices, not games
{ const xml = `<rss><channel><item><title>Free Online Multiplayer Weekend on PS5 and PS4 This Weekend</title><link>https://blog.playstation.com/2026/12/01/free-mp/</link><pubDate>Tue, 01 Dec 2026 16:00:00 GMT</pubDate><description>Play online without PS Plus from December 5 at 12:00am until December 7 at 11:59pm local time.</description></item>
  <item><title>PlayStation Plus Monthly Games for December: A, B</title><link>https://blog.playstation.com/x/</link><pubDate>Tue, 01 Dec 2026 16:00:00 GMT</pubDate><description>Nothing here.</description></item></channel></rss>`;
  const ev = parseEvents(xml, "PlayStation", Date.parse("2026-12-02T00:00:00Z"));
  assert.equal(ev.length, 1); assert.equal(ev[0].id, "psmp-2026-12-05"); assert.equal(ev[0].from, "2026-12-05T00:00:00Z"); assert.ok(Date.parse(ev[0].to) > Date.parse("2026-12-07T23:00:00Z")); assert.ok(/does not give you new games/.test(ev[0].desc));
  assert.equal(parseEvents(xml, "PlayStation", Date.parse("2026-12-20T00:00:00Z")).length, 0, "a weekend that is over is dropped");
  const pub = Date.parse("2026-12-01T00:00:00Z"); assert.deepEqual(loosespan("Join us Dec 6 – 8 for free online play", pub), [Date.UTC(2026, 11, 6), Date.UTC(2026, 11, 8)]); assert.deepEqual(loosespan("no dates here", pub), []); }
// classes and popularity in the stores' own free lists
assert.equal(mss.find(o => /Asphalt/.test(o.title)).tier, "Free to play"); assert.equal(mss.find(o => /Solitaire/.test(o.title)).tier, "Casual", "a card game is Casual");
assert.ok(msCasual(["Casino"], "Royal Lounge")); assert.ok(msCasual([], "Jackpot Madness Slots")); assert.ok(!msCasual(["Shooter", "Puzzle & trivia"], "Halo")); assert.ok(msCasual(["Puzzle & trivia", "Card & board"], "x"));
assert.equal(psTier(["Action", "Shooter"]), "Free to play"); assert.equal(psTier(["Casual", "Party"]), "Casual"); assert.equal(psTier([], "Share Factory Studio"), "Other", "an app by name"); assert.equal(psTier([], "Roblox"), "Free to play", "a game the store gives no genre stays a game");
assert.ok(msCasual(["Simulation"], "Hidden City: Hidden Object Adventure"));
assert.equal(popOf(0, 100), 100); assert.ok(popOf(99, 100) <= 1);
{ const xs = crossPop([{ id: "a", via: "Xbox free-to-play page", store: "Xbox", title: "Destiny 2", pop: 70 }, { id: "b", via: "PlayStation Store free games", store: "PlayStation", title: "Destiny 2\u2122", pop: 90 }, { id: "c", via: "Microsoft Store free games", store: "Microsoft Store", title: "Solo Game", pop: 40 }]);
  assert.equal(xs[0].pop, 98, "best store rank plus 8 for the second store"); assert.deepEqual(xs[0].alsoOn, ["PlayStation"]); assert.deepEqual(xs[1].alsoOn, ["Xbox"]); assert.equal(xs[2].pop, 40); assert.equal(xs[2].alsoOn, undefined); }
{ const fn = coll.offers.find(o => o.id === "psfree-228748"), rb = coll.offers.find(o => o.id === "psfree-223118");
  assert.deepEqual(fn.genres, ["Action", "Shooter"]); assert.equal(fn.tier, "Free to play"); assert.equal(rb.tier, "Casual", "PlayStation genres decide the class");
  assert.ok(fn.pop > rb.pop, "the store's most-downloaded order is kept"); assert.ok(coll.offers.some(o => o.id === "xboxfree-bt5p2x999vh2" && o.alsoOn && o.alsoOn.includes("PlayStation")), "Fortnite on Xbox knows it is also on PlayStation"); }
// a second run reads the collection back, so nothing is lost or duplicated (in its own folder, so the checks below on the first run still hold)
const out2 = fs.mkdtempSync(path.join(os.tmpdir(), "fgr-")); for (const f of ["feed.json", "collection.json"]) fs.copyFileSync(path.join(out, f), path.join(out2, f));
execFileSync("node", [path.join(here, "../scripts/build-feed.mjs"), "--fixtures", path.join(here, "fixtures"), "--out", out2, "--no-steam", "--now", "2026-11-13T20:00:00Z"], { encoding: "utf8" });
const coll2 = JSON.parse(fs.readFileSync(path.join(out2, "collection.json"), "utf8")); assert.deepEqual(coll2.offers.map(o => o.id), coll.offers.map(o => o.id));
// on 1 December the announced PS Plus games move to live even when the blog no longer lists the post
const fx2 = fs.mkdtempSync(path.join(os.tmpdir(), "fgr-fx-")); for (const f of fs.readdirSync(path.join(here, "fixtures"))) if (f !== "psblog.xml") fs.copyFileSync(path.join(here, "fixtures", f), path.join(fx2, f));
execFileSync("node", [path.join(here, "../scripts/build-feed.mjs"), "--fixtures", fx2, "--out", out2, "--no-steam", "--now", "2026-12-01T12:00:00Z"], { encoding: "utf8" });
const dec = JSON.parse(fs.readFileSync(path.join(out2, "feed.json"), "utf8"));
assert.ok(dec.offers.some(o => o.id === "psplus-neon-racer" && Date.parse(o.to) > Date.parse("2026-12-01T12:00:00Z")), "a started console game is live"); assert.ok(!dec.upcoming.some(o => o.id === "psplus-neon-racer"));
assert.equal(dec.status.sources["PlayStation Blog"].ok, false, "a missing feed is reported, not hidden");
const h1 = JSON.parse(fs.readFileSync(path.join(out2, "data", "cache.json"), "utf8")).health;
assert.equal(h1["PlayStation Blog"], "2026-11-13T20:00:00Z", "the last good answer is remembered");
assert.ok(silent(h1, Date.parse("2026-12-01T12:00:00Z")).includes("PlayStation Blog"), "silent for more than a day raises the alarm"); assert.ok(feed.offers.some(o => o.store === "PlayStation Plus"), "curated console entries are merged in"); assert.equal(feed.status.sources["Curated list"].ok, true); assert.ok(feed.platforms.length > 10); assert.equal(feed.status.updatedAt, "2026-11-13T17:00:00Z");
assert.ok(feed.offers.every(o => o.kind && o.id && o.title && o.store));
assert.match(fs.readFileSync(path.join(out, "feed.xml"), "utf8"), /Knightica is free on Epic Games/);
assert.match(fs.readFileSync(path.join(out, "free-games.ics"), "utf8"), /Free from today: Alien: Isolation/);
assert.match(rss({ offers: [] }, now), /<rss/); assert.match(ics({ offers: [], upcoming: [] }, now), /END:VCALENDAR/);
const ap = pickApple("Camping With Grandpa (iOS)", [{ trackName: "Camping Simulator", artworkUrl512: "https://is1.mzstatic.com/a/512.jpg" },
  { trackName: "Camping With Grandpa - Kids Game", artworkUrl512: "https://is1-ssl.mzstatic.com/b/512x512bb.jpg", screenshotUrls: ["https://is1-ssl.mzstatic.com/s1.jpg"], sellerName: "Fairlady Media", primaryGenreName: "Games", genres: ["Games", "Education", "Family"], averageUserRating: 4.4, userRatingCount: 300 }]);
assert.equal(ap.img, "https://is1-ssl.mzstatic.com/b/512x512bb.jpg"); assert.equal(ap.rating, 88); assert.deepEqual(ap.genres, ["Education", "Family"]); assert.equal(ap.shots.length, 1);
assert.equal(pickApple("Truck World 2", [{ trackName: "Truck Simulator World", artworkUrl512: "https://x/y.jpg" }]), null);
assert.equal(directUrl({ title: "Sumerian Six", url: "https://www.xbox.com/en-US/games/free-to-play" }), "https://www.xbox.com/en-US/Search/Results?q=Sumerian%20Six");
assert.equal(directUrl({ title: "Dead Island 2", url: "https://www.playstation.com/en-us/ps-plus/whats-new/" }), "https://store.playstation.com/en-us/search/Dead%20Island%202");
assert.equal(directUrl({ title: "X", url: "https://store.epicgames.com/en-US/p/x" }), "https://store.epicgames.com/en-US/p/x");
assert.deepEqual(partial({ title: "Hello Neighbor Demo" }), { flag: "demo" }); assert.deepEqual(partial({ title: "Urbek City Builder: Prologue" }), { flag: "demo" });
assert.deepEqual(partial({ title: "Rainbow Six Siege Free Weekend" }), { duration: "trial" }); assert.equal(partial({ title: "Demon Slayer" }), null); assert.equal(partial({ title: "Trials of Mana" }), null);
assert.equal(pickXbox("Hypnospace Outlaw", { ResultSets: [{ Suggests: [{ Title: "Hypnospace Outlaw Demo", Url: "//www.microsoft.com/en-us/p/x/9NDEMO000001", Metas: [{ Key: "BigCatalogId", Value: "9NDEMO000001" }] },
  { Title: "Hypnospace Outlaw", Url: "//www.microsoft.com/en-us/p/hypnospace-outlaw/9PM3NVB3PXG0", Metas: [{ Key: "BigCatalogId", Value: "9PM3NVB3PXG0" }] }] }] }), "https://www.xbox.com/en-US/games/store/hypnospace-outlaw/9pm3nvb3pxg0");
assert.equal(pickXbox("Sunderfolk", { anything: [{ title: "Sunderfolk", url: "https://www.xbox.com/en-us/games/store/sunderfolk/9n1abcdefgh2" }] }), "https://www.xbox.com/en-US/games/store/sunderfolk/9n1abcdefgh2");
assert.equal(pickXbox("Sunderfolk", { error: "nope" }), "");
const ls = parseLootScraper(fs.readFileSync(path.join(here, "fixtures", "lootscraper.xml"), "utf8"), now);
assert.deepEqual(ls.map(o => o.id), ["amazon-ad-infinitum", "loot-world-of-tanks-starter-pack", "epic-chants-of-sennaar-android", "steam-free-forever-game"], "ended entries are dropped");
assert.deepEqual({ ...ls[0], desc: undefined }, { id: "amazon-ad-infinitum", title: "Ad Infinitum", store: "Amazon Prime", platform: "PC", kind: "game", url: "https://luna.amazon.com/claims/ad-infinitum", from: "2026-11-06T17:00:00Z", to: "2026-12-10T17:00:00Z",
  price: 34.99, cur: "€", genres: ["Action", "Adventure", "Indie"], rating: 71, ratingFrom: "Metacritic", released: "2023-09-14", desc: undefined, img: "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1/header.jpg", needs: "Needs Prime", via: "LootScraper" });
assert.match(ls[0].desc, /Great War & after/); assert.equal(ls[1].kind, "loot"); assert.equal(ls[1].from, "2026-11-10T10:00:00Z"); assert.equal(ls[2].platform, "Android"); assert.equal(ls[3].duration, "always");
assert.equal(appId("https://apps.apple.com/us/app/meter-maid-city-ticket-tow/id828661351?uo=4"), "828661351");
const am = merge([{ id: "apple-meter-maid-city", title: "Meter Maid City!", store: "Apple App Store", platform: "iOS", kind: "game", url: "https://apps.apple.com/us/app/meter-maid-city-ticket-tow/id828661351?uo=4" }],
  [{ id: "apple-meter-maid-city-ticket-tow", title: "Meter Maid City: Ticket & Tow", store: "Apple App Store", platform: "iOS", kind: "game", url: "https://appraven.net/app/1306194", via: "LootScraper" }], ["LootScraper"], now);
assert.equal(am.offers.length, 1); assert.equal(am.offers[0].id, "apple-meter-maid-city");
const gg = parseGog(fx("gog-1"));
assert.deepEqual(gg.map(o => o.id), ["gogfree-beneath-a-steel-sky", "gogfree-hello-neighbor-demo"]); assert.equal(gg[0].duration, "always"); assert.equal(gg[0].rating, 88); assert.equal(gg[0].released, "1994-03-01");
assert.equal(gg[0].shots[0], "https://images.gog-statics.com/s1_ggvgm.jpg");
const gm = merge([{ id: "gogfree-beneath-a-steel-sky", title: "Beneath a Steel Sky", store: "GOG", platform: "PC", kind: "game", duration: "always", desc: "Hand-written.", tier: "Retro" }], gg, ["GOG free collection"], now);
assert.equal(gm.offers.find(o => o.id === "gogfree-beneath-a-steel-sky").img, "https://images.gog-statics.com/abc.png"); assert.equal(gm.offers.find(o => o.id === "gogfree-beneath-a-steel-sky").desc, "Hand-written.");
// a hand-kept entry and GamerPower's own naming of the same giveaway are one entry, and the curated wording wins
assert.equal(gpSlug("https://www.gamerpower.com/open/runz-playtest-steam-key-giveaway"), gpSlug("https://www.gamerpower.com/runz-playtest-steam-key-giveaway"));
const seed = [{ id: "beta-runz-playtest", title: "RUNZ Playtest", store: "Open beta", platform: "PC", kind: "beta", via: "GamerPower", url: "https://www.gamerpower.com/runz-playtest-steam-key-giveaway", from: "2026-11-10T00:00:00Z" }];
const gpNew = parseGamerPower([{ id: 9, title: "RUNZ Playtest Steam Key Giveaway", worth: "N/A", description: "x", open_giveaway_url: "https://www.gamerpower.com/open/runz-playtest-steam-key-giveaway", published_date: "2026-11-10 10:00:00", type: "Early Access", platforms: "PC, Steam", end_date: "2026-11-17 23:59:00", status: "Active" },
  { id: 10, title: "GamerPower Mobile App", description: "x", open_giveaway_url: "https://www.gamerpower.com/open/gamerpower-mobile-app", published_date: "2026-01-01 10:00:00", type: "Early Access", platforms: "Android", end_date: "N/A", status: "Active" }], now);
assert.deepEqual(gpNew.map(o => o.title), ["RUNZ Playtest"], "key suffix is trimmed and the site's own promo is skipped");
const mm = merge(seed, gpNew, ["GamerPower"], now);
assert.equal(mm.offers.length, 1); assert.equal(mm.offers[0].id, "beta-runz-playtest"); assert.equal(mm.offers[0].store, "Open beta"); assert.equal(mm.offers[0].to, "2026-11-17T23:59:00Z"); assert.equal(mm.fresh.length, 0);
const xw = parseXboxWire(fs.readFileSync(path.join(here, "fixtures", "xboxwire.xml"), "utf8"), now);
assert.deepEqual(xw.map(o => o.title), ["Hypnospace Outlaw", "STUFFED", "Sumerian Six", "Sunderfolk"], "only the weekend still running; other posts ignored");
assert.equal(xw[0].to, "2026-11-16T07:59:00Z"); assert.equal(xw[0].duration, "trial"); assert.equal(xw[0].id, "xbox-hypnospace-outlaw");
const ps = parsePsBlog(fs.readFileSync(path.join(here, "fixtures", "psblog.xml"), "utf8"), now);
assert.deepEqual(ps.map(o => o.id), ["psplus-dead-island-2", "psplus-monster-train-2", "psplus-tomb-raider-iv-vi-remastered", "psplus-neon-racer", "psplus-ratchet-clank"]);
assert.equal(ps[0].from, "2026-11-03T10:00:00Z"); assert.equal(ps[0].to, "2026-12-01T07:59:00Z", "dates read from the post");
assert.equal(ps[3].from, "2026-12-01T10:00:00Z"); assert.equal(ps[3].to, "2027-01-05T07:59:00Z", "no dates in the post: first Tuesday to first Tuesday, across the new year");
assert.deepEqual(namesIn("Marathon (Server Slam), Atari 50: Anniversary Celebration, The Sinking City Remastered and More"), ["Marathon", "Atari 50: Anniversary Celebration", "The Sinking City Remastered"]);
assert.deepEqual(namesIn("Ori and the Will of the Wisps, Halo"), ["Ori and the Will of the Wisps", "Halo"], "'and' inside an earlier title is kept");
const hh = health({}, { "Epic Games": { ok: true, n: 2 }, GamerPower: { ok: false } }, now);
assert.equal(hh["Epic Games"], "2026-11-13T17:00:00Z"); assert.equal(hh.GamerPower, "2026-11-13T17:00:00Z", "a source never seen gets a day's grace");
assert.deepEqual(silent(hh, now + 23 * 36e5), []); assert.equal(silent(health(hh, { "Epic Games": { ok: true } }, now + 25 * 36e5), now + 25 * 36e5).includes("GamerPower"), true);
assert.deepEqual(namesIn("Deadlink, Slayers X, and Polterguys: Possession Party"), ["Deadlink", "Slayers X", "Polterguys: Possession Party"], "a comma before 'and' is handled");
const kept = merge([{ id: "xbox-deadlink", title: "Deadlink", store: "Xbox Free Play Days", platform: "Xbox", kind: "game", url: "https://www.xbox.com/en-US/games/store/deadlink/9mx7952w6psq", via: "Xbox Free Play Days", to: "2026-11-23T07:59:00Z" }],
  [{ id: "xbox-deadlink", title: "Deadlink", store: "Xbox Free Play Days", platform: "Xbox", kind: "game", url: "https://www.xbox.com/en-US/games/free-to-play", via: "Xbox Free Play Days", to: "2026-11-23T07:59:00Z" }], ["Xbox Wire"], now);
assert.equal(kept.offers[0].url, "https://www.xbox.com/en-US/games/store/deadlink/9mx7952w6psq", "a store page found before is kept");
assert.equal(WATCHED.length, 9);
assert.equal(trustOf("https://store.steampowered.com/app/70/"), "official"); assert.equal(trustOf("https://www.gamerpower.com/open/x"), "via"); assert.equal(trustOf("https://freekeys.example/win"), "third");
assert.equal(trustOf("http://store.steampowered.com/app/70/"), "third", "not https is never official"); assert.equal(trustOf("https://steampowered.com.evil.example/x"), "third", "look-alike hosts are not stores");
assert.equal(trustOf("https://play.google.com/store/apps/x"), "official"); assert.equal(trustOf("https://freebundle.bethesda.net/x"), "official", "a publisher's own site is trusted"); assert.equal(trustOf("https://na.alienwarearena.com/ucf/show/1"), "third", "a key-giveaway site is not"); assert.equal(trustOf("https://sites.google.com/x"), "third");
assert.ok(feed.offers.every(o => ["official", "via", "third"].includes(o.trust)), "every offer says where its link goes");
{ const { buildReleases } = await import("../scripts/build-releases.mjs"); const now = Date.parse("2026-11-26T00:00:00Z");
  const r = buildReleases([{ name: "Persona 4 Revival", first: "2027-02-18T00:00:00Z", links: "10", plats: "Xbox Series X and Series S|Microsoft Windows|PlayStation 5", genres: "Japanese role-playing video game" },
    { name: "Q102290641", first: "2027-03-18T00:00:00Z", links: "23" }, { name: "Old Port", first: "2025-01-01T00:00:00Z", links: "30" }, { name: "Nobody Knows", first: "2027-01-01T00:00:00Z", links: "0" },
    { name: "Far Future", first: "2029-01-01T00:00:00Z", links: "9" }, { name: "Football Manager 27", first: "2026-11-10T00:00:00Z", links: "3", plats: "macOS|Microsoft Windows", genres: "" }, { name: "Bad <b>", first: "2027-01-05T00:00:00Z", links: "2" }], now);
  assert.deepEqual(r.map(x => x.title), ["Football Manager 27", "Bad b", "Persona 4 Revival"], "releases: only first releases in the window, with a name and an article, oldest first");
  assert.deepEqual(r[2], { title: "Persona 4 Revival", date: "2027-02-18", platforms: "PC, PS5, Xbox Series X/S", genre: "Japanese role-playing", awaited: true, auto: true }, "releases: tidy platforms and genre");
  assert.equal(r[0].awaited, false); assert.equal(r[0].platforms, "PC, Mac"); }
{ const { buildLinks } = await import("../scripts/build-links.mjs");
  const g = buildLinks({ r: [["620", "Portal"], ["620", "Other"], ["x1", "Bad"], ["70", "bad name!"]], h: [["620", "7231"], ["70", "abc"]], d: [["70", "half-life"]], w: [["620", "https://example.com/portal"], ["70", "http://insecure.example"], ["80", "https://ok.example/\"><script>"]] });
  assert.deepEqual(g, { "620": { r: "Portal", h: "7231", w: "https://example.com/portal" }, "70": { d: "half-life" } }, "community links: first valid value wins, bad ids and values dropped"); }
{ const { ntfyMessages } = await import("../scripts/build-feed.mjs");
  const list = [{ id: "epic-1", title: "Alpha", store: "Epic Games", to: "2026-12-25T16:00:00Z", url: "https://store.epicgames.com/p/alpha" }, { id: "x", title: "Beta", store: "GOG", url: "javascript:alert(1)" }];
  assert.deepEqual(ntfyMessages(list, { topic: "" }), [], "ntfy: no topic, no pushes");
  assert.deepEqual(ntfyMessages(list, { topic: "bad topic!" }), [], "ntfy: a topic with spaces or symbols is refused");
  const m = ntfyMessages(list, { topic: "slw-free-games" });
  assert.equal(m.length, 2); assert.equal(m[0].title, "Free on Epic Games: Alpha"); assert.match(m[0].message, /until 25 Dec 2026 16:00 UTC/); assert.equal(m[0].click, "https://store.epicgames.com/p/alpha");
  assert.ok(!("click" in m[1]), "ntfy: only https links are tappable"); assert.match(m[1].message, /No end date/);
  assert.equal(ntfyMessages(list, { topic: "slw-free-games", site: "https://x.example/" })[0].click, "https://x.example/#g-epic-1", "ntfy: opens the game in SpotLootWin when the site is known");
  assert.equal(ntfyMessages(Array.from({ length: 30 }, (_, i) => ({ id: "g" + i, title: "G" + i, store: "GOG" })), { topic: "slw-free-games" }).length, 10, "ntfy: at most ten pushes a run"); }
{ const it = parseGamerPower([{ title: "Sleep Demon (Itchio) Giveaway", type: "Game", platforms: "PC, Itch.io", status: "Active", published_date: "2026-07-01 20:24:19", end_date: "2027-01-01 23:59:00", open_giveaway_url: "https://www.gamerpower.com/open/sleep-demon" }], Date.parse("2026-12-29T00:00:00Z"));
  assert.equal(it[0].title, "Sleep Demon", "the store's name is cut from the title, also written without a dot");
  const r = merge([{ id: "itch-sleep-demon-itchio", title: "Sleep Demon", store: "itch.io", platform: "PC", kind: "game", url: "https://ravenhome.itch.io/sleep-demon", via: "GamerPower", to: "2027-01-01T23:59:00Z" }], it, ["GamerPower"], Date.parse("2026-12-29T00:00:00Z"));
  assert.deepEqual([r.offers.length, r.offers[0].id, r.fresh.length], [1, "itch-sleep-demon-itchio", 0], "the entry saved under the old title is the same giveaway"); }
console.log("all tests passed\n" + log.trim());
