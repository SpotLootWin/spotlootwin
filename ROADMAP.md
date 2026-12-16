# Free Games Radar: roadmap

Written 14 November 2026. Goal: the best gaming hub available, finished as a stand-alone
product that needs no AI subscription.

Each step lists what gets built, what it depends on, what is needed from the maintainer, how we know it is done, and
the risks. Steps are ordered so that nothing is built on something unproven. Facts that the plan relies on
were checked on the date above and are listed at the end with their sources; anything not checked is
marked "to verify" inside the step that needs it.

## Ground rules

1. No feature of the finished product requires an AI subscription. AI is an optional extra (step 9).
2. The app never holds a password. Sign-in happens on the store's own page.
3. A source or store that breaks never empties anything; the last good copy stays.
4. Every change goes through the repository with tests passing.
5. Nothing becomes public until the maintainer says so (step 5).

## Where the project stands

Updated 14 November 2026, afternoon.

| Part | State |
|---|---|
| App (live drops, library, Play tab, alerts, My stores, add-ons for my games, backup) | Built. Audited: every control clicked in a test browser, all 187 game pages opened, every link checked, 48 feature checks pass |
| Feed job on GitHub, every 3 hours | Running unattended since 14 Nov, all sources answering on 22 Nov. Live sources verified: Epic, GamerPower, LootScraper, GOG, plus Steam, App Store and Xbox page lookups. Xbox Wire and PlayStation Blog readers added 22 Nov, to verify on the first live run |
| PC scan and local launcher | Run on the maintainer's PC: original readers work (GOG, Ubisoft found; "This PC" found a stand-alone game). Newer readers ran without error but found nothing to read yet |
| Trailers | Verified playing in the maintainer's Chrome |
| Play button opening the game's launcher | Confirmed on the maintainer's PC |
| System notifications; launch links opening GOG Galaxy / Ubisoft directly | Not yet confirmed on the PC |
| Claude page (a personal version) with nightly sweep and claim agent | Working; depends on Claude |
| Connector extension (sign-in status, libraries) | Verified 22 Nov in the maintainer's Chrome: all ten stores he uses confirmed signed in; libraries read from Steam (1001 app ids, names arriving), GOG (251), Epic (664), itch.io (3); Stove and IndieGala readers added (0.4.3, to run). A free game counts as collected only when it is in the store account. Details: project note connector-extension.md |
| Public site, native app, accounts | Not started |

**Step 1** is mostly done; the two unconfirmed items above remain. **Step 2** is nearly done (22 Nov): LootScraper, GOG's free
collection, Xbox Free Play Days (from Xbox Wire's feed), PlayStation Plus monthly games (from the PlayStation Blog's feed; announced
games wait in "upcoming" until their day) and the hand-editable list (`data/curated.json`, now only for corrections) are in the feed job.
The feed is split: `feed.json` (live list, about 160 KB) loads first and `collection.json` (GOG's always-free games, about 480 KB) after it.
The job now fails, so GitHub emails the owner, if a source has not answered for 24 hours. Left for step 2: the seven-day comparison
with Claude's sweep. Upcoming releases wait for IGDB in step 4.
**Step 3** has started: My library has shelves and a "Playing now" view, and a Stats tab (22 Nov: store libraries, free games verified in your accounts and their value, by store and year); the TV layout, accessibility and Hebrew remain.

---

**Interface round (23 Nov):** the app has a "Look" button with five button-and-card styles in the same colours (Console, Strike, Neon, Keycap, HUD) and ten try-out icons for the header; the choice is remembered per device. A first-run welcome guide shows three steps and can be reopened at the foot of the page. On touch screens every button, chip, tab and field is at least 44 px high; long chips wrap instead of sticking out; on phones the filters fold behind one "Filters" button and the first game is under one screen down (was 2.8). Keyboard: cards open with Enter, focus stays where it was after a press, game details keep focus inside and hand it back on close, arrow keys move between tabs, and there is a "Skip to the games" link. Still open and waiting for the maintainer: which look, which icon, which name (candidates and quick search results are in `docs/reports/stage-c.md`; none has had a trademark, domain or app-store check).

## Step 1. Prove what exists on a real PC

**Why first:** five pieces of the app have only ever run in a test browser. Everything later builds on them.

- **Build:** nothing new. Fix whatever the test shows.
- **Needs from the maintainer (about 15 minutes):** download the repository as a zip, unzip, double-click
  "Try it on this PC.bat", then report: (a) what the black window printed, (b) whether the Play tab lists
  installed games, (c) whether Play starts a Steam game and an Epic game, (d) whether a trailer plays when
  hovering a game, (e) whether "Alerts: New free games" shows a permission prompt.
- **Done when:** all five work, or each failure has a fix pushed and re-tested.
- **Risks:** PowerShell script errors (never executed); the launcher .bat bypasses PowerShell's script
  policy for that one run, which some antivirus tools flag.

## Step 2. Make game-finding independent of Claude

**Why:** Claude's nightly sweep still supplies sources the feed job does not have. This is the largest
remaining dependence on an AI subscription.

- **Build, in the feed job:**
  1. LootScraper feed reader (adds Steam, GOG, Amazon Prime, Humble, itch.io, Ubisoft, Apple, Google, Fab giveaways).
  2. GOG permanently-free collection.
  3. A hand-editable file for things with no clean source: PlayStation Plus monthly games, Xbox Free Play Days.
     GamerPower already carries some console items; the file fills the rest.
  4. Rules that replace hand-written fields: tier from price, age and review count; description from store data.
  5. Feed size control: split "live" from "archive" so the app's first load stays small as the library grows.
  6. A failure alarm: the job fails loudly (GitHub emails the owner) if a source returns nothing for 24 hours.
- **Depends on:** nothing.
- **Needs from the maintainer:** nothing.
- **Done when:** for seven consecutive days the feed job alone lists every claim-and-keep PC game that
  Claude's sweep lists. After that the sweep is no longer needed for the product.
- **To verify inside this step:** whether GOG's catalogue address answers GitHub's servers (it does not
  answer this workspace); LootScraper's feed terms for reuse (its code is MIT).
- **Risks:** "New releases" has no free keyless source; it moves to step 4 (IGDB).

## Step 3. Hub basics that need no keys

- **Build:**
  1. Shelves (user-made collections) and wishlist groups.
  2. "Currently playing" row with a progress note per game.
  3. Stats page: games collected, value collected, hours (from the PC scan), finished count, by store and by year.
  4. TV / controller layout for the whole app (controller navigation exists only on the Play tab today).
  5. Accessibility pass: keyboard reach for every control, contrast, reduced motion.
  6. Text prepared for translation, with Hebrew and right-to-left layout as the first added language.
- **Depends on:** step 1 (hours and installed state come from the PC scan).
- **Needs from the maintainer:** nothing; feedback on the look.
- **Done when:** each item has a browser test, and the app passes an automated accessibility check with no serious findings.

## Step 4. Game knowledge and deals

- **Build:**
  1. **IGDB** in the feed job: covers and details for games Steam does not list, time-to-beat, upcoming releases
     (this replaces Claude's "new releases" search).
  2. **IsThereAnyDeal** in the feed job: historical low and price history for games in the feed, and which
     subscription (Game Pass, PS Plus) includes a game.
  3. **CheapShark** called from the app: a Deals tab (90%+ off, historical lows) and price watch for the user's own wishlist.
- **Depends on:** step 2 (feed structure).
- **Needs from the maintainer:** two free registrations, with the keys stored as GitHub repository secrets (never in the app):
  a Twitch developer application for IGDB, and an IsThereAnyDeal app key. I cannot create these accounts.
- **Done when:** every live game shows a cover and at least genre and release year; games with data show time-to-beat
  and lowest-ever price; the Deals tab loads with no key.
- **Constraints already known:** keys must stay server-side, so anything keyed runs in the feed job and covers only
  games in the feed. Per-user lookups can only use keyless services (CheapShark). CheapShark's free use requires
  sending users through its links. IGDB staff describe a single free tier and said commercial use "should be fine",
  with details promised later, so read its current agreement before launch.
- **Risks:** time-to-beat coverage in IGDB is partial; HowLongToBeat has no official service.

## Step 5. Go public

- **Decision for the maintainer:** where it is hosted.
  - Make the repository public: GitHub Pages is free. The code becomes visible to everyone.
  - Keep it private: GitHub Pages then requires a paid GitHub plan, or use another free static host (for example
    Cloudflare Pages; to verify its current free terms).
- **Build / prepare:**
  1. Privacy page (required by Steam's API terms if Steam user data is ever shown; good practice anyway). The app
     stores everything on the user's device and has no tracking; say so plainly.
  2. Credits and notices: data sources, "not affiliated with Valve, Epic or any store", licences of bundled fonts and libraries.
  3. Review of store names, logos and cover art use (the app links covers from the stores' own servers; to verify each store's rules).
  4. Optional custom address (a domain name; yearly cost, to price when chosen).
  5. Listing in the Microsoft Store as a web app, and Google Play as a wrapped web app (to verify Google's one-time fee).
- **Depends on:** steps 1 to 3 at least; step 4 preferred.
- **Done when:** a stranger can open the address on Windows, Android and iPhone, install it, and collect a game with no help.
- **Risks:** public launch is when store terms and trademark questions start to matter.

## Step 6. Browser extension (replaces Claude's claim agent and library reading)

- **Build:** one extension for Chrome, Edge and Firefox that works only inside the user's own signed-in browser.
  1. **Library reading:** when the user opens their library page on a store, the extension reads the list and hands it
     to the app. No sign-in handled by us; nothing stored outside the browser.
  2. **Assisted claiming (default):** the claim run opens each checkout and the extension scrolls to and highlights the
     free "Get" button; the user clicks.
  3. **Automatic claiming (opt-in, per store, off by default):** the extension presses the button on zero-total orders only,
     and stops at sign-in, captcha or any agreement.
- **Depends on:** step 5 (extension stores expect a public home page and privacy policy).
- **Needs from the maintainer:** a developer registration for the Chrome Web Store (one-time fee, to verify) and for Firefox add-ons.
- **Done when:** library reading works on Steam, Epic and GOG; assisted claiming works on Epic, GOG, Steam, itch.io, IndieGala,
  Amazon and Stove; each store has a recorded test.
- **Terms risk, checked:** Steam's Subscriber Agreement prohibits "any form of scripts, bots, macros, or other
  non-human-controlled systems" on Steam. Epic's terms prohibit bot software that automates use of "Licensed Products"
  (scope unclear from the text read). Therefore automatic mode will not be offered for Steam at all, is off by default
  elsewhere with a plain warning, and assisted mode (a human clicks) is the product's standard route.
- **Risks:** store page changes break selectors; rules are delivered through the feed so fixes need no extension update.

## Step 7. Complete libraries (owned, not only installed)

- **Build:**
  1. Steam: the full owned list with hours. Steam's official service needs a key that is personal and may not be shared,
     so the app cannot ship one. Routes: the extension reads the user's own games page (step 6), or the native app
     accepts the user's own key (step 8).
  2. GOG and Epic: through the extension's library reading; GOG Galaxy's local database through the native app.
  3. Consoles: PlayStation and Xbox libraries have no official public service; unofficial routes only, marked experimental.
- **Depends on:** step 6, partly step 8.
- **Done when:** a user with Steam, Epic and GOG sees every owned game in the Play tab, with a "last synced" time per store.

## Step 8. Native Windows app

- **Build:** a small desktop shell around the same app (Tauri is the planned tool; to verify at start) adding what a web page cannot do:
  automatic PC scan on start, starting any game file, real play time, uninstall shortcuts, tray icon with alerts, console imports.
- **Distribution:** Microsoft Store (free registration for individuals since September 2025), which also avoids the
  "unknown publisher" warning that unsigned downloads get. A signing certificate is the paid alternative.
- **Depends on:** steps 1 and 5.
- **Needs from the maintainer:** a Microsoft developer registration; a Windows PC for testing each release.
- **Done when:** installed from the Store, it shows the full library with no manual scan and records play time for a session.
- **Risks:** this is the largest single piece of work; Windows builds cannot be produced or tested in my workspace, so they
  must be built by GitHub's Windows machines and tried on the maintainer's PC.

## Step 9. Optional AI help (no subscription)

- **Build:** "Ask the Radar" in plain language, short descriptions, recommendations, shelf suggestions. Three tiers:
  1. Chrome's built-in on-device model when present.
  2. The user's own free AI key (for example Google's Gemini free tier), pasted into settings.
  3. Today's keyword picker for everyone else.
- **Checked limits of tier 1:** desktop Chrome only (no phones); needs roughly 22 GB free disk and either a graphics card
  with more than 4 GB memory or 16 GB RAM with 4 cores; languages are English, Japanese and Spanish, so no Hebrew.
  Many users will not qualify, which is why tier 3 must stay good.
- **Depends on:** step 3.
- **Never does:** claiming, sign-in, or anything touching accounts.

## Step 10. Accounts, sync and social

- **Build, in this order:** (a) sync between a user's devices through a file in the user's own cloud storage, which needs no
  server of ours; (b) only if wanted later: accounts, friends, shared lists and reviews, which need a server, moderation
  and ongoing cost.
- **Depends on:** step 5.
- **Decision for the maintainer at that point:** whether social features are worth running a server for.

---

## Running alongside every step

- **Tests:** every parser and merge rule has a test; the feed job runs them before each refresh.
- **Monitoring:** a failed feed job emails the repository owner; step 2 adds the "source silent for 24 hours" alarm.
- **Security:** launch links and scan files are sanitised (in place); add a content security policy to the app in step 5.
- **Privacy:** no analytics, no tracking, user data stays on the device unless the user exports it.
- **Housekeeping:** update the two GitHub job components that warn about an old Node version; changelog per release.

## Costs known today

| Item | Cost |
|---|---|
| GitHub private repository and feed job | Free allowance; to confirm real usage after one week of runs (each run takes about 20 seconds, 8 a day) |
| GitHub Pages from a private repository | Needs a paid GitHub plan; free from a public repository |
| Microsoft Store registration (individual) | Free |
| IGDB, IsThereAnyDeal, CheapShark, GamerPower, Steam data | Free within their terms |
| Chrome Web Store and Google Play registrations | One-time fees, to verify |
| Domain name, signing certificate, server for social features | Optional, paid |

## What is needed from the maintainer, in order

1. The 15-minute PC test (step 1).
2. Twitch developer and IsThereAnyDeal registrations (step 4).
3. Hosting decision: public repository, paid plan, or another host (step 5).
4. Developer registrations: Chrome Web Store, Firefox, Microsoft, Google Play (steps 5, 6, 8).
5. A Windows PC for release testing (step 8).

## Facts checked on 14 November 2026

| Fact | Source |
|---|---|
| GitHub Pages: public repositories on GitHub Free; private repositories need Pro, Team or Enterprise | docs.github.com, "What is GitHub Pages?" |
| Steam Web API: 100,000 calls a day; key is personal and confidential; privacy policy required; must not appear endorsed by Valve; terms page dated July 2010 | steamcommunity.com/dev/apiterms |
| Steam Subscriber Agreement prohibits scripts, bots and macros on Steam | conductatlas.com provision record (secondary source; the agreement itself not opened) |
| Epic terms prohibit bot software automating "Licensed Products"; scope not defined in the excerpt | conductatlas.com provision record (secondary source) |
| Chrome built-in AI requirements and languages | developer.chrome.com, "The Prompt API" |
| IGDB: single free tier; commercial use "should be fine", details pending | Twitch developer forum, staff reply |
| Microsoft Store registration free for individual developers | Windows Developer Blog headline, 10 Sept 2025 (page not opened) |
| Epic promotions file and GamerPower API work from GitHub's servers | Two live feed-job runs in this repository |
| IsThereAnyDeal needs an app key; CheapShark needs no key and requires its links | Read on 13 Nov 2026 (see project notes on related projects) |

Not checked and marked "to verify" above: Cloudflare Pages terms, Chrome Web Store and Google Play fees, GOG catalogue
access from GitHub, store rules on cover art, LootScraper feed reuse terms, the exact GitHub Actions allowance.
