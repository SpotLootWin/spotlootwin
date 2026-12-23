// The short public list (scripts/free-now.mjs) and the TV screen that shows it (tv/index.html).
// What the user would notice: only games that are really free to keep, soonest to end first; and the screen's script
// uses nothing a TV browser from 2017 does not know.
import assert from "node:assert/strict";
import fs from "node:fs";
import { freeNow } from "../scripts/free-now.mjs";
const now = Date.parse("2026-12-23T12:00:00Z"), G = (id, x = {}) => ({ id, title: "Game " + id, store: "Epic Games", platform: "PC", kind: "game", trust: "official", url: "https://store.epicgames.com/p/" + id, from: "2026-12-20T00:00:00Z", ...x });
const feed = { status: { updatedAt: "2026-12-23T11:00:00Z" }, offers: [
  G("open", { from: "2026-12-01T00:00:00Z" }), G("late", { to: "2027-01-05T00:00:00Z", price: 9.99, cur: "$", img: "https://i/x.jpg" }), G("soon", { to: "2026-12-24T00:00:00Z" }),
  G("over", { to: "2026-12-23T11:59:00Z" }), G("early", { from: "2026-12-24T00:00:00Z" }), G("prime", { needs: "Needs Prime" }), G("trial", { duration: "trial" }), G("always", { duration: "always" }),
  G("demo", { title: "Thing Demo" }), G("lewd", { genres: ["Hentai"] }), G("dlc", { kind: "loot" }), G("unknown", { trust: "third" }), G("plain", { url: "http://a.example/" }), G("stale", { from: "2026-01-01T00:00:00Z" }) ],
  upcoming: [G("n2", { from: "2026-12-26T16:00:00Z" }), G("n1", { from: "2026-12-24T16:00:00Z" }), G("past", {})] };
const out = freeNow(feed, now);
assert.deepEqual(out.games.map(g => g.id), ["soon", "late", "open"]);
assert.deepEqual(out.next.map(g => g.id), ["n1", "n2"]);
assert.deepEqual([out.v, out.updatedAt], [1, "2026-12-23T11:00:00Z"]);
assert.deepEqual(out.games[1], { id: "late", title: "Game late", store: "Epic Games", platform: "PC", url: "https://store.epicgames.com/p/late", since: "2026-12-20T00:00:00Z", ends: "2027-01-05T00:00:00Z", image: "https://i/x.jpg", wide: "https://i/x.jpg", price: 9.99, currency: "$" });
assert.deepEqual(freeNow({}, now).games, []);

const html = fs.readFileSync(new URL("../tv/index.html", import.meta.url), "utf8"), js = html.split("<script>")[1].split("</script>")[0], css = html.split("<style>")[1].split("</style>")[0];
new Function(js);
for (const [what, re] of Object.entries({ "arrow function": /=>/, "let or const": /\b(let|const)\s+[\w{[]/, "optional chaining": /\?\./, "??": /\?\?/, "template string": /`/, "async": /\basync\b|\bawait\b/, "spread": /\.\.\./, "replaceAll or flat": /\.(replaceAll|flat|flatMap|at|matchAll)\(/ })) assert.ok(!re.test(js), "the TV script uses " + what);
for (const [what, re] of Object.entries({ inset: /[{;]inset:/, gap: /[{;]gap:/, clamp: /clamp\(|min\(|max\(/, "aspect-ratio": /[{;]aspect-ratio:/ })) assert.ok(!re.test(css), "the TV style uses " + what);
console.log("tv: ok");
