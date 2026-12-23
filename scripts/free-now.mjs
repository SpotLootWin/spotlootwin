// free-now.json: a short, steady list of what is free to keep right now, for TV screens, widgets and other people's
// programs. feed.json is the app's own file and changes with the app; this one keeps its shape (docs/CONNECT.md).
// Only games with a direct link to the store, that need no paid subscription, and nothing for adults.
const DEMO = /\b(demo|démo|demoversion|prolog|prologue|prólogo|prologo|prelude|playable teaser|teaser|first chapter|chapter (1|one)|trial version)\b/i;
export const ADULT = /\b(hentai|nsfw|18\+|r18|porn|porno|erotic|erotica|sex|nude|nudity|nudes|lewd|ecchi|uncensored|waifu|succubus|strip ?poker|adult only|adults only|sexual|bdsm|futa|oppai)\b/i;
const https = u => { try { return new URL(u).protocol === "https:"; } catch (e) { return false; } };
const drop = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== "" && v !== null && !(Array.isArray(v) && !v.length)));
const adult = o => !!o.adult || !!o.nsfw || ADULT.test([o.title, ...(o.genres || []), ...(o.tags || [])].join(" "));

export function freeNow(feed, now = Date.now(), home = "") {
  const good = o => o && o.title && o.store && o.kind === "game" && !adult(o);
  const live = (feed.offers || []).filter(o => good(o) && !o.needs && o.duration !== "always" && o.duration !== "trial" && o.flag !== "demo" && !DEMO.test(o.title)
    && o.trust === "official" && https(o.url) && (!o.to || Date.parse(o.to) > now) && (!o.from || Date.parse(o.from) <= now)
    && (o.to || !o.from || now - Date.parse(o.from) < 90 * 864e5));
  // What ends soonest comes first; offers with no end date after those, newest first.
  live.sort((a, b) => (Date.parse(a.to) || Infinity) - (Date.parse(b.to) || Infinity) || (Date.parse(b.from) || 0) - (Date.parse(a.from) || 0) || a.id.localeCompare(b.id));
  return {
    v: 1, updatedAt: (feed.status && feed.status.updatedAt) || new Date(now).toISOString(), ...(home ? { home } : {}),
    games: live.map(o => drop({ id: o.id, title: o.title, store: o.store, platform: o.platform || "PC", url: o.url, since: o.from, ends: o.to, image: o.img || o.imgL, wide: o.imgL || o.img,
      price: o.price > 0 ? o.price : undefined, currency: o.price > 0 ? o.cur : undefined, genres: (o.genres || []).slice(0, 4), description: o.desc ? String(o.desc).slice(0, 280) : undefined })),
    next: (feed.upcoming || []).filter(o => good(o) && Date.parse(o.from) > now).sort((a, b) => Date.parse(a.from) - Date.parse(b.from)).slice(0, 12)
      .map(o => drop({ id: o.id, title: o.title, store: o.store, starts: o.from, ends: o.to, image: o.img || o.imgL, wide: o.imgL || o.img })),
  };
}
