// The "Loot it" window's watcher (desktop/loot-watch.js): one signal each time the store's words appear, none after the window closed.
import assert from "node:assert/strict";
import vm from "node:vm";
import { createRequire } from "node:module";
const { watchLoot, saysYours } = createRequire(import.meta.url)("../desktop/loot-watch.js");
const wait = ms => new Promise(r => setTimeout(r, ms));
const page = (body, buttons = []) => vm.runInNewContext(`(${saysYours})()`, { document: { body: { innerText: body }, querySelectorAll: () => buttons.map(t => ({ innerText: t, offsetParent: {} })) } });
assert.equal(page("Get Alpha Quest for free", ["Get"]), false);
assert.equal(page("Thanks for your order!"), true);
assert.equal(page("You claimed this game"), true);
assert.equal(page("Alpha Quest", ["In Library"]), true);
assert.equal(page("Read more in library news", ["Library"]), false);

let yours = [false, false], gone = false, n = 0;
const frame = i => ({ executeJavaScript: async () => { if (yours[i] === "throws") throw new Error("frame gone"); return yours[i]; } });
const contents = { isDestroyed: () => gone, mainFrame: { framesInSubtree: [frame(0), frame(1)] } };
const stop = watchLoot(contents, () => n++, 5);
await wait(40); assert.equal(n, 0, "nothing said yet");
yours = ["throws", true]; await wait(40); assert.equal(n, 1, "said once, in the checkout frame, though another frame broke");
yours = [false, false]; await wait(40); yours = [true, false]; await wait(40); assert.equal(n, 2, "the next game counts again");
yours = [false, false]; await wait(40); stop(); yours = [true, true]; await wait(40); assert.equal(n, 2, "nothing after the window closed");
gone = true; watchLoot(contents, () => n++, 5); await wait(40); assert.equal(n, 2);
console.log("loot watch: all checks passed");
