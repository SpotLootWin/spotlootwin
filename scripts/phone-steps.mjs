// The Android app uses the same page scripts and store rules as the PC app's autopilot (desktop/claimers.js), so a fix
// for a changed store page reaches both. This writes them to the file the phone app ships.
// Run: node scripts/phone-steps.mjs          write the file
//      node scripts/phone-steps.mjs --check  fail when it is out of date (test.yml)
import fs from "node:fs";
import { createRequire } from "node:module";
const c = createRequire(import.meta.url)("../desktop/claimers.js");
const file = new URL("../android/core/src/main/resources/store-steps.json", import.meta.url);
const text = JSON.stringify({
  note: "Written by scripts/phone-steps.mjs from desktop/claimers.js. Do not edit by hand.",
  js: {
    epicPage: c.EPIC_PAGE, epicGet: c.EPIC_CLICK("get"), epicContinue: c.EPIC_CLICK("continue"), epicYes: c.EPIC_CLICK("yes"), epicEula: c.EPIC_CLICK("eula"),
    epicCheckout: c.EPIC_CHECKOUT_ALL,
    itchPage: c.ITCH_PAGE, itchBuy: c.ITCH_CLICK("buy"), itchSkip: c.ITCH_CLICK("skip"), itchClaim: c.ITCH_CLICK("claim"),
  },
  rules: Object.fromEntries(["GOG", "Epic Games", "itch.io"].map(s => [s, c.RULES[s]])),
}, null, 1) + "\n";
if (process.argv.includes("--check")) {
  if (!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== text) { console.error("store-steps.json is out of date: run node scripts/phone-steps.mjs and commit it"); process.exit(1); }
  console.log("phone steps: up to date");
} else { fs.mkdirSync(new URL(".", file), { recursive: true }); fs.writeFileSync(file, text); }
