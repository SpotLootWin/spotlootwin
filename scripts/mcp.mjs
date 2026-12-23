#!/usr/bin/env node
// Lets an AI assistant on this computer (Claude Desktop and others that speak MCP) look at the free games and at your
// own library, so "which free game this week would I like?" can be answered. It only reads: it claims nothing, starts
// nothing and changes nothing. It talks to the assistant that started it over its own input and output, not over the
// network. What the assistant asks for goes to that assistant, like anything else you show it. See docs/CONNECT.md.
//
// Run: node scripts/mcp.mjs [data folder]   (the app's tray menu has "Copy the set-up for an AI assistant")
// Speaks MCP 2026-07-28 (each request on its own) and the older versions that begin with "initialize".
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { nameKey } from "../extension/claims.js";
import { freeNow } from "./free-now.mjs";

const MODERN = "2026-07-28", LEGACY = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const INFO = { name: "spotlootwin", title: "SpotLootWin", version: "1.0.0" }, META = "io.modelcontextprotocol/";
const RAW = "https://raw.githubusercontent.com/SpotLootWin/spotlootwin/main/feed.json";
const HELP = "SpotLootWin lists PC games that stores are giving away now, and the user's own game library. Read only. To claim a game, give the user its store link; they press the store's own button.";
const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const obj = (properties = {}) => ({ type: "object", properties, additionalProperties: false });
const TOOLS = [
  { name: "free_games", title: "Free games right now", description: "Games that stores are giving away to keep right now, soonest to end first, with the store link, when each ends, and whether the user already owns it.", annotations: readOnly,
    inputSchema: obj({ store: { type: "string", description: "Only this store, for example Epic Games, GOG, Steam" }, platform: { type: "string", description: "PC, Android, iOS, Xbox ..." }, not_owned: { type: "boolean", description: "Leave out games the user already owns" } }) },
  { name: "coming_free_games", title: "Free games coming next", description: "Giveaways the stores have already announced, with when they start.", annotations: readOnly, inputSchema: obj() },
  { name: "my_library", title: "Search my library", description: "The user's own games across stores: title, stores, whether it is installed, genres and last played. Filter, or leave everything out for the first games by name.", annotations: readOnly,
    inputSchema: obj({ query: { type: "string", description: "Part of a title or a genre" }, store: { type: "string" }, installed: { type: "boolean" }, limit: { type: "integer", minimum: 1, maximum: 200, description: "Default 50" } }) },
];

/* What the app keeps on this PC: its own folder holds the lists and the PC scan, the folder above it the store libraries. */
export function createData(dir, { get = fetch } = {}) {
  const read = f => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return null; } };
  let web = null;
  return {
    async feed() {
      const own = read(path.join(dir, "feed.json"));
      if (own && Array.isArray(own.offers) && Date.now() - Date.parse(own.status && own.status.updatedAt) < 12 * 36e5) return own;
      if (!web || Date.now() - web.at > 36e5) try { const r = await get(RAW, { signal: AbortSignal.timeout(15000) }); if (r.ok) web = { at: Date.now(), feed: await r.json() }; } catch (e) { /* offline: the list we have */ }
      return (web && web.feed) || own || { offers: [] };
    },
    library() {
      const games = new Map(), put = (title, store, x) => {
        const k = nameKey(title) || String(title || "").trim().toLowerCase(); if (!k) return;
        const g = games.get(k) || { title: String(title), stores: [], installed: false }; games.set(k, g);
        if (!g.stores.includes(store)) g.stores.push(store);
        if (x.installed) g.installed = true;
        if (x.tags && x.tags.length && !g.genres) g.genres = x.tags.slice(0, 6);
        if (x.lp > (Date.parse(g.lastPlayed) || 0)) g.lastPlayed = new Date(x.lp).toISOString().slice(0, 10);
      };
      const lib = (read(path.join(dir, "..", "store-checks.json")) || {}).library || {}, pc = read(path.join(dir, "pc-library.json")) || {};
      for (const [store, l] of Object.entries(lib)) if (l && Array.isArray(l.games)) for (const g of l.games) if (g && g.t) put(g.t, store, { tags: Array.isArray(g.tags) ? g.tags : [] });
      for (const g of Array.isArray(pc.games) ? pc.games : []) if (g && g.t) put(g.t, g.s || "This PC", { installed: g.installed !== false, lp: Number(g.lp) || 0 });
      return games;
    },
  };
}

export async function call(data, name, a = {}) {
  const same = (x, want) => !want || String(x || "").toLowerCase().includes(String(want).toLowerCase());
  if (name === "free_games") {
    const lib = data.library(), now = freeNow(await data.feed());
    const games = now.games.map(({ image, wide, id, ...g }) => ({ ...g, owned: lib.has(nameKey(g.title)) })).filter(g => same(g.store, a.store) && same(g.platform, a.platform) && !(a.not_owned === true && g.owned));
    return { updatedAt: now.updatedAt, libraryKnown: lib.size > 0, count: games.length, games };
  }
  if (name === "coming_free_games") return { games: freeNow(await data.feed()).next.map(({ image, wide, id, ...g }) => g) };
  if (name === "my_library") {
    const all = [...data.library().values()].filter(g => (same(g.title, a.query) || (g.genres || []).some(t => same(t, a.query))) && (!a.store || g.stores.some(s => same(s, a.store))) && (typeof a.installed !== "boolean" || g.installed === a.installed)).sort((x, y) => x.title.localeCompare(y.title));
    return { found: all.length, games: all.slice(0, Math.min(200, Math.max(1, Math.trunc(Number(a.limit)) || 50))) };
  }
  return null;
}

/* One message in, one answer out (or null for a notification). */
export async function answer(data, m) {
  if (!m || typeof m !== "object" || Array.isArray(m) || typeof m.method !== "string") return { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Not a request" } };
  if (m.id === undefined || m.id === null) return null;
  const fail = (code, message, d) => ({ jsonrpc: "2.0", id: m.id, error: { code, message, ...(d ? { data: d } : {}) } });
  const p = m.params && typeof m.params === "object" ? m.params : {}, version = p._meta && p._meta[META + "protocolVersion"];
  if (version !== undefined && version !== MODERN) return fail(-32022, "Unsupported protocol version", { supported: [MODERN], requested: version });
  const ok = (result, cache) => ({ jsonrpc: "2.0", id: m.id, result: version ? { resultType: "complete", ...result, ...(cache ? { ttlMs: 3600000, cacheScope: "public" } : {}), _meta: { [META + "serverInfo"]: INFO } } : result });
  if (m.method === "server/discover" && version) return ok({ supportedVersions: [MODERN], capabilities: { tools: {} }, instructions: HELP }, true);
  if (m.method === "initialize" && !version) return ok({ protocolVersion: LEGACY.includes(p.protocolVersion) ? p.protocolVersion : LEGACY[0], capabilities: { tools: {} }, serverInfo: INFO, instructions: HELP });
  if (m.method === "ping" && !version) return ok({});
  if (m.method === "tools/list") return ok({ tools: TOOLS }, true);
  if (m.method === "tools/call") {
    if (!TOOLS.some(t => t.name === p.name)) return fail(-32602, "Unknown tool: " + String(p.name).slice(0, 60));
    try { const r = await call(data, p.name, p.arguments || {}); return ok({ content: [{ type: "text", text: JSON.stringify(r) }], structuredContent: r }); }
    catch (e) { return ok({ content: [{ type: "text", text: "SpotLootWin could not read that: " + String(e && e.message || e).slice(0, 200) }], isError: true }); }
  }
  return fail(-32601, "Unknown method");
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const data = createData(path.resolve(process.argv[2] || path.join(path.dirname(fileURLToPath(import.meta.url)), "..")));
  const say = r => { if (r) process.stdout.write(JSON.stringify(r) + "\n"); };
  readline.createInterface({ input: process.stdin }).on("line", line => {
    if (!line.trim()) return;
    let m; try { m = JSON.parse(line); } catch (e) { return say({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Not JSON" } }); }
    answer(data, m).then(say);
  });
}
