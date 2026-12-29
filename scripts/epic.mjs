// Epic's free games, read from the Epic Games Store's own public promotions file. No sign-in and no dependencies.
// Used twice: by the feed job (build-feed.mjs), and by the Windows app (desktop/main.js), which asks Epic itself at the
// moment Epic changes its free games, because the feed job can run hours late.
export const EPIC_URL = "https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions?locale=en-US&country=US&allowCountries=US";

/* ---------- text helpers, shared with build-feed.mjs ---------- */
export const slug = t => String(t).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "x";
export const strip = h => String(h || "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
export const clip = (t, n) => { t = strip(t); if (t.length <= n) return t; const c = t.slice(0, n); const dot = c.lastIndexOf(". "); return dot > n * 0.5 ? c.slice(0, dot + 1) : c.replace(/\s+\S*$/, "") + "…"; };
export const iso = d => { const t = typeof d === "number" ? d : Date.parse(d); return Number.isFinite(t) ? new Date(t).toISOString().replace(/\.\d{3}Z$/, "Z") : ""; };
export const https = u => (/^https:\/\//i.test(u || "") ? u : "");

/* ---------- source: Epic Games Store weekly giveaways (the store's own public promotions file) ---------- */
export function parseEpic(json, now = Date.now()) {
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
      epic: { ns: e.namespace, id: e.id }, developer: attr("developerName"), publisher: attr("publisherName") || (/^epic dev test/i.test(e.seller?.name || "") ? "" : e.seller?.name || ""),
    };
    if (wide) o.img = o.imgL = wide;
    for (const k of Object.keys(o)) if (o[k] === "" || o[k] === 0) delete o[k];
    (cur ? offers : upcoming).push(o);
  }
  return { offers, upcoming };
}

/* What Epic says now, laid over a feed that may be older. Games the feed already has keep their extra details
   (trailer, reviews); the dates, price and link are Epic's. Returns a new feed. */
export function withEpic(feed, epic) {
  const old = new Map([...(feed.upcoming || []), ...(feed.offers || [])].map(o => [o.id, o]));
  const lay = o => ({ ...old.get(o.id), ...o, trust: "official" });
  const live = new Set(epic.offers.map(o => o.id));
  const offers = [...(feed.offers || []).filter(o => !live.has(o.id)), ...epic.offers.map(lay)].sort((a, b) => a.id.localeCompare(b.id));
  return { ...feed, offers, upcoming: [...epic.upcoming.map(lay), ...(feed.upcoming || []).filter(u => u.store !== "Epic Games")] };
}
