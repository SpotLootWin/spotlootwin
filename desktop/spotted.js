// "Free now" notifications from the Windows app itself, so a new free game reaches you even with the app in the tray and
// autopilot off. Stores with autopilot on are left out (autopilot tells you what it looted), and so are stores you hid,
// games already in your library, and games you were told about before. The first look after install only remembers what
// is there: it never announces the whole list at once.
"use strict";

const fs = require("node:fs");
const KEEP = 400;

function createSpotted({ file, now = Date.now }) {
  let seen = null;
  const load = () => { if (seen) return seen; try { const j = JSON.parse(fs.readFileSync(file, "utf8")); seen = Array.isArray(j.seen) ? j.seen : null; } catch (e) { seen = null; } return seen; };
  const save = () => { try { fs.writeFileSync(file, JSON.stringify({ seen: seen.slice(-KEEP) })); } catch (e) {} };

  /**
   * The games to announce now, and remembers them.
   * @param {object[]} offers   the free-games list
   * @param {object}   o
   * @param {(x:object, now:number)=>boolean} o.claimable
   * @param {(library:object, x:object)=>boolean} o.ownedIn
   * @param {object}   [o.library]   the store libraries read so far
   * @param {string[]} [o.off]       stores the person hid
   * @param {string[]} [o.auto]      stores autopilot loots
   */
  function fresh(offers, { claimable, ownedIn, library = {}, off = [], auto = [] }) {
    const t = now(), first = load() === null;
    const live = (Array.isArray(offers) ? offers : []).filter(x => x && x.id && claimable(x, t) && (!x.from || Date.parse(x.from) <= t));
    if (first) { seen = live.map(x => x.id); save(); return []; }
    const known = new Set(seen), out = [];
    for (const x of live) {
      if (known.has(x.id)) continue;
      seen.push(x.id);
      if (off.includes(x.store) || auto.includes(x.store) || ownedIn(library, x)) continue;
      out.push(x);
    }
    save();
    return out;
  }

  /* The notification's words for a list of new games. */
  function words(list, fmtEnd = iso => new Date(iso).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" })) {
    if (!list.length) return null;
    if (list.length === 1) { const x = list[0]; return { title: "Free now: " + x.title, body: x.store + (x.to ? ", free until " + fmtEnd(x.to) : "") + ". Click to loot it with one tap.", url: x.url }; }
    return { title: list.length + " new free games", body: list.slice(0, 3).map(x => x.title + " (" + x.store + ")").join(", ") + (list.length > 3 ? " and more" : "") + ". Click to loot them.", url: "" };
  }
  return { fresh, words };
}

module.exports = { createSpotted };
