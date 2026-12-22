/* The Sunday summary: one Windows notification a week, made on this PC from the autopilot's reports and the
   free-games list. Nothing is sent anywhere. Sunday 18:00 local time; a PC that was off then gets it on its
   next start in the same week. */
"use strict";
const WEEK = 7 * 864e5;

/* Last Sunday 18:00 (local) at or before t. */
function lastSlot(t) {
  const d = new Date(t); d.setHours(18, 0, 0, 0); d.setDate(d.getDate() - d.getDay());
  if (d.getTime() > t) d.setDate(d.getDate() - 7);
  return d.getTime();
}
const due = (t, lastAt) => (lastAt || 0) < lastSlot(t) && t - lastSlot(t) < 4 * 864e5;

/* What the week brought. offers: the feed's offers; runs: autopilot reports, newest first. */
function summary({ offers = [], runs = [], now }) {
  const from = now - WEEK, at = o => Date.parse(o.from || "") || 0;
  const spotted = offers.filter(o => o && o.kind === "game" && o.duration !== "always" && at(o) >= from && at(o) <= now);
  const recent = runs.filter(r => r && r.at >= from && r.at <= now), last = {};
  for (const r of recent.slice().reverse()) for (const x of r.items || []) last[x.id] = x;    // newest result per game wins
  const items = Object.values(last), looted = items.filter(x => x.r === "looted" || x.r === "already");
  const need = items.filter(x => ["needs-you", "signed-out", "paused", "failed"].includes(x.r));
  const byId = new Map(offers.map(o => [o.id, o])), price = x => { const o = byId.get(x.id); return o && Number(o.price) > 0 ? Number(o.price) : 0; };
  const value = Math.round(looted.reduce((n, x) => n + price(x), 0)), cur = (looted.map(x => byId.get(x.id)).find(o => o && o.cur) || {}).cur || "$";
  return { spotted: spotted.length, looted: looted.length, value, cur, need: need.map(x => x.t).filter(Boolean) };
}

function text(s) {
  const title = s.looted ? `This week: ${s.looted} looted` + (s.value ? ` · ${s.cur}${s.value} of games` : "") : `This week: ${s.spotted} free ${s.spotted === 1 ? "game" : "games"} spotted`;
  const parts = [];
  if (s.looted && s.spotted) parts.push(`${s.spotted} spotted.`);
  if (s.need.length) parts.push(`Still need you: ${s.need.slice(0, 3).join(", ")}${s.need.length > 3 ? ` and ${s.need.length - 3} more` : ""}.`);
  else parts.push(s.looted ? "Nothing missed." : "Open SpotLootWin to loot them.");
  return { title, body: parts.join(" ") };
}

module.exports = { summary, text, due, lastSlot, WEEK };
