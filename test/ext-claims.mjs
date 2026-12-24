import assert from "node:assert/strict";
const store={}, tabs=[], notes=[], sent=[]; let appTabs=[], feed=null, up=true;
globalThis.chrome={ storage:{local:{ get:async k=>({[k]:store[k]}), set:async o=>{Object.assign(store,JSON.parse(JSON.stringify(o)));} }},
  tabs:{ query:async()=>appTabs, create:async o=>{tabs.push(o);}, update:async(id,o)=>{tabs.push({update:id,...o});}, sendMessage:(id,m)=>{sent.push(m); return Promise.resolve();} },
  windows:{update:()=>Promise.resolve()}, notifications:{ create:(id,o)=>notes.push(o), clear:()=>{} } };
let online=null;
globalThis.fetch=async u=>{ if(u.startsWith("https://raw.githubusercontent.com/")){ if(!online) throw new Error("offline"); return {ok:true,json:async()=>online}; } if(!up) throw new Error("down"); if(u.endsWith("feed.json")) return {ok:!!feed,json:async()=>feed}; return {ok:true}; };
const C=await import("../extension/claims.js");
const now=Date.now(), iso=d=>new Date(now+d*864e5).toISOString();
const G=(id,title,x={})=>({id,title,store:"Epic Games",platform:"PC",kind:"game",url:"https://store.epicgames.com/p/"+id,from:iso(-3),to:iso(5),trust:"official",...x});
assert.equal(C.nameKey("Contractor: The Clean Up Part II"),C.nameKey("Contractor: The Clean Up Part 2"));
assert.ok(C.claimable(G("a","A"),now)); assert.ok(!C.claimable(G("a","A Demo"),now)); assert.ok(!C.claimable(G("a","A",{from:iso(-200)}),now)); assert.ok(!C.claimable(G("a","A",{to:iso(-1)}),now));
assert.ok(!C.claimable(G("a","A",{kind:"loot"}),now)); assert.ok(!C.claimable(G("a","A",{platform:"iOS"}),now)); assert.ok(!C.claimable(G("a","A",{url:"javascript:alert(1)"}),now)); assert.ok(!C.claimable(G("a","A",{trust:"third"}),now));
assert.ok(!C.claimable(G("a","A"),now,["Steam"])); assert.ok(C.claimable(G("a","A"),now,["Epic Games"]));
// first look seeds without a message
feed={offers:[G("a","Alpha"),G("b","Contractor: The Clean Up Part 2")]}; store.library={"Epic Games":{games:[{t:"Contractor: The Clean Up Part II"}]}};
let r=await C.pollFeed(); assert.deepEqual(r,{ok:true,fresh:0}); assert.equal(notes.length,0); assert.deepEqual(store.feedRun.items.map(x=>x.id),["a"]);
// a new game: one message; the same game again: none
feed.offers.push(G("c","Gamma")); r=await C.pollFeed(); assert.equal(r.fresh,1); assert.equal(notes.length,1); assert.match(notes[0].title,/New free game: Gamma/);
await C.pollFeed(); assert.equal(notes.length,1);
// switched off: remembered, no message
store.alertsOff=true; feed.offers.push(G("d","Delta")); r=await C.pollFeed(); assert.equal(r.quiet,true); assert.equal(notes.length,1); store.alertsOff=false;
// run list: feed first, then the app's list wins; owned games drop out
r=await C.runList(); assert.equal(r.src,"feed"); assert.deepEqual(r.items.map(x=>x.id),["a","c","d"]);
store.run={at:now,items:C.cleanItems([{id:"a",t:"Alpha",s:"Epic Games",u:"https://store.epicgames.com/p/a",to:iso(5)},{id:"x",t:"Bad",u:"http://evil.example"},{id:"b",t:"Contractor: The Clean Up Part 2",s:"Epic Games",u:"https://store.epicgames.com/p/b"}])};
r=await C.runList(); assert.equal(r.src,"app"); assert.deepEqual(r.items.map(x=>x.id),["a"]);
appTabs=[{id:7,url:"http://localhost:8765/index.html",windowId:1}];
const o=await C.openRun(null); assert.equal(o.n,1); assert.deepEqual(tabs.at(-1),{url:"https://store.epicgames.com/p/a",active:false}); assert.deepEqual(sent.at(-1),{fgr:"opened",ids:["a"]});
r=await C.runList(); assert.equal(r.items[0].opened,true);
// open the app: existing tab is focused; no tab and helper down says so; helper up opens it
r=await C.openApp("#run"); assert.ok(r.ok); assert.equal(tabs.at(-1).url,"http://localhost:8765/index.html#run");
appTabs=[]; up=false; r=await C.openApp(""); assert.equal(r.ok,false); up=true; r=await C.openApp(""); assert.ok(r.ok); assert.equal(tabs.at(-1).url,"http://localhost:8765/");
console.log("extension claims: all checks passed");
// SpotLootWin is not running: the public list is read instead; with no connection either, nothing breaks
up=false; assert.deepEqual(await C.pollFeed(),{ok:false}); online={offers:[G("z","Zeta")]}; r=await C.pollFeed(); assert.ok(r.ok); assert.equal(r.fresh,1); assert.deepEqual(store.feedRun.items.map(x=>x.id),["z"]); up=true;
// the manifest suits Chrome and Firefox: both kinds of background, no ports in match patterns (Firefox refuses them)
{ const m=JSON.parse((await import("node:fs")).readFileSync(new URL("../extension/manifest.json",import.meta.url),"utf8"));
  assert.equal(m.background.service_worker,"background.js"); assert.deepEqual(m.background.scripts,["background.js"]); assert.ok(m.browser_specific_settings.gecko.id);
  for(const p of [...m.host_permissions,...m.content_scripts.flatMap(c=>c.matches)]) assert.ok(!/:(\*|\d+)\//.test(p),p); }
