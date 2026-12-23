// The assistant connection (scripts/mcp.mjs): run as an assistant runs it, over its input and output.
// What the user would notice: the assistant sees the free games and which ones are already owned, can search the
// library, and has nothing it could press.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
const top = fs.mkdtempSync(path.join(os.tmpdir(), "slw-mcp-")), dir = path.join(top, "app"), at = new Date().toISOString(); fs.mkdirSync(dir);
const G = (id, title, x = {}) => ({ id, title, store: "Epic Games", platform: "PC", kind: "game", trust: "official", url: "https://store.epicgames.com/p/" + id, from: at, ...x });
fs.writeFileSync(path.join(dir, "feed.json"), JSON.stringify({ status: { updatedAt: at }, offers: [G("a", "Owned Quest II"), G("b", "New One", { store: "GOG" })], upcoming: [G("c", "Soon", { from: new Date(Date.now() + 864e5).toISOString() })] }));
fs.writeFileSync(path.join(dir, "pc-library.json"), JSON.stringify({ games: [{ t: "Owned Quest 2", s: "Steam", installed: true, lp: 1700000000000 }] }));
fs.writeFileSync(path.join(top, "store-checks.json"), JSON.stringify({ status: { Steam: { user: "secret-name" } }, library: { GOG: { games: [{ t: "Owned Quest II", tags: ["RPG"] }, { t: "Zed" }] } } }));
const p = spawn(process.execPath, [fileURLToPath(new URL("../scripts/mcp.mjs", import.meta.url)), dir], { stdio: ["pipe", "pipe", "inherit"] });
let buf = "", n = 0, all = ""; const waiting = new Map();
p.stdout.on("data", d => { all += d; buf += d; for (let i; (i = buf.indexOf("\n")) >= 0; buf = buf.slice(i + 1)) { const m = JSON.parse(buf.slice(0, i)); waiting.get(m.id)(m); } });
const ask = (method, params) => new Promise(r => { const id = ++n; waiting.set(id, r); p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); });
const V = "io.modelcontextprotocol/", now = { _meta: { [V + "protocolVersion"]: "2026-07-28", [V + "clientCapabilities"]: {} } };
// today's protocol
const d = (await ask("server/discover", now)).result; assert.deepEqual([d.supportedVersions, d.resultType, d.cacheScope], [["2026-07-28"], "complete", "public"]); assert.equal(d._meta[V + "serverInfo"].name, "spotlootwin");
const list = (await ask("tools/list", now)).result; assert.equal(list.tools.length, 3); assert.ok(list.tools.every(t => t.annotations.readOnlyHint)); assert.ok(list.ttlMs > 0);
assert.equal((await ask("tools/list", { _meta: { [V + "protocolVersion"]: "2099-01-01" } })).error.code, -32022);
const free = (await ask("tools/call", { ...now, name: "free_games", arguments: {} })).result.structuredContent;
assert.deepEqual(free.games.map(g => [g.title, g.owned]).sort(), [["New One", false], ["Owned Quest II", true]]);
// assistants that still begin with initialize
assert.ok((await ask("server/discover")).error, "without a version this is an old-style client");
const i = (await ask("initialize", { protocolVersion: "2025-06-18", capabilities: {} })).result; assert.deepEqual([i.protocolVersion, i.serverInfo.name, i.resultType], ["2025-06-18", "spotlootwin", undefined]);
p.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
const tool = async (name, a) => (await ask("tools/call", { name, arguments: a })).result.structuredContent;
assert.deepEqual((await tool("free_games", { not_owned: true })).games.map(g => g.title), ["New One"]);
assert.deepEqual((await tool("coming_free_games")).games.map(g => g.title), ["Soon"]);
const lib = await tool("my_library", {}); assert.equal(lib.found, 2, "one game in two stores is one game"); assert.deepEqual(lib.games[0].stores.sort(), ["GOG", "Steam"]); assert.equal(lib.games[0].installed, true); assert.equal(lib.games[0].lastPlayed, "2023-11-14");
assert.deepEqual((await tool("my_library", { query: "rpg" })).games.map(g => g.title), ["Owned Quest II"]); assert.equal((await tool("my_library", { limit: 1 })).games.length, 1);
assert.equal((await ask("tools/call", { name: "claim" })).error.code, -32602); assert.equal((await ask("nope")).error.code, -32601);
assert.ok(!all.includes("secret-name"), "account names are never sent");
p.stdin.end(); await new Promise(r => p.on("exit", r));
console.log("mcp: ok");
