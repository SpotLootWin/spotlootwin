<p align="center"><img src="docs/media/banner.png" alt="SpotLootWin. Spot it, Loot it, Win it! Every free game, every game you own, one open launcher." width="100%"></p>

<p align="center">
<b>A free, open-source home for PC games.</b><br>
It finds every game the stores are giving away, helps you collect them, has the store confirm they reached your account,<br>
and puts every game you own, from every store, on one screen with a Play button.
</p>

<p align="center">Your passwords stay on your PC · No account with us · No ads · No tracking · GPL-3.0 licence</p>

---

## What it does

**Free now.** Every game being given away today on Steam, Epic, GOG, itch.io and more, with the time left. One slot per game; a slot turns solid green only when the store itself confirms the game is in your account.

![The free games screen: a count, a countdown, a row of slots and the game cards](docs/media/free-now.png)

**Your library, from every store.** One card per game even if you own it in three places. Filter by genre, co-op, controller, size of game or your own status (backlog, playing, finished). "What to play next" picks three for tonight.

![The library: side rail with number keys, quick filters, three numbered picks](docs/media/library.png)

**Deals with a price comparison.** Current sales, and for any game the price in every store, lowest first.

![The deals screen: one game with its price in three stores](docs/media/deals.png)

**And more.**

- **Loot run.** Only new offers, each with its picture and description. In the Windows app the store's page opens in a SpotLootWin window that is already signed in; you press the store's own button, close it, and the store confirms.
- **Autopilot (Windows app, opt-in per store).** On Epic, GOG and itch.io, and on PlayStation, Steam, IndieGala, Stove, Meta and Xbox / Microsoft Store (new, still to be proven on real accounts), SpotLootWin can claim new free games for you as soon as they appear and once a day, then shows a loot report. It is off until you switch it on for a store and read that store's rule. Captchas and anything else only you should do come back as "Needs you".
- **The Connector** (a small add-on for Chrome and Edge, and for trying out in Firefox) opens SpotLootWin, runs a quick claim run from its own window and tells you when a new free game appears.
- **Price watch.** Name your price for a game and get told when it drops.
- **For you.** Choose favourite genres, mark favourite games, and get suggestions with the reason shown.
- **Guides and community.** For each game: Steam guides, PCGamingWiki, its subreddit and Discord, time-to-beat page, videos.
- **New releases.** What just came out, newest first, and the games players are waiting for.
- **Clips.** Control OBS from SpotLootWin (record, instant replay, go live) and keep your clips in one folder, sorted by game.
- **Light and dark.** Follows your device, or pick one.

<sub>Screenshots use invented games and stores for the library and deals. They show the dark colours and are a little behind the app.</sub>

## What makes it different

| | |
|---|---|
| **Honest status** | "Confirmed" means the store said so. Anything you ticked yourself is shown as "marked by you". You press the store's own button, unless you switched on Autopilot for that store. |
| **Your passwords stay yours** | Sign-in happens on the store's own page. SpotLootWin never reads, keeps or fills in a password; it only stays signed in, like a browser does. The checks only ask each store "is this person signed in?" and "which games do they own?". |
| **No server, no account** | It is a web page plus a small file of offers that rebuilds itself about every hour. Your library is saved on your own device. |
| **Built for players** | Side rail with number keys, big-screen mode for a controller, five looks in light or dark, 18+ content behind a PIN. |
| **Careful with your files** | The PC helper reads your game launchers to find installed games, and one clips folder that you create yourself. Nothing else. |

## Try it

**In any browser, on a phone, or on a TV:** [spotlootwin.github.io/spotlootwin](https://spotlootwin.github.io/spotlootwin/), and [spotlootwin.github.io/spotlootwin/tv](https://spotlootwin.github.io/spotlootwin/tv/) for the big screen. It lists the free games; the apps below also check your stores and show your library.

On a Windows PC: download this repository as a ZIP, unzip it, and double-click **Try it on this PC**. It opens in your browser, scans the PC for installed games and can be installed as an app from there. Full instructions, other systems and free hosting are in [docs/SETUP.md](docs/SETUP.md).

The **SpotLootWin app for Windows** ([download](https://github.com/SpotLootWin/spotlootwin/releases)) checks your store sign-ins and reads your libraries itself, in a hidden browser of its own: you sign in to each store once, in a SpotLootWin window, and nothing opens in Chrome. In the browser version, add the Connector for the same: Chrome → Extensions → Developer mode → "Load unpacked" → the `extension` folder.

The same app also runs on **Linux, the Steam Deck and Mac**: how to start it on each is in [docs/SETUP.md](docs/SETUP.md#linux-steam-deck-and-mac).

## Where it stands

| Works today | In progress |
|---|---|
| Free-games feed from open sources, refreshed about every hour | Libraries for Ubisoft, EA, Xbox and Meta (sign-in is already confirmed) |
| Sign-in confirmed on ten stores | Install and Play for Epic and GOG on more PCs |
| Library read from Steam, GOG, Epic, itch.io, IndieGala and Stove | Autopilot proven on more accounts |
| One card per game, filters, saved filters, statuses, picks | The Android app, from test build to release |
| Deals and price comparison from well-known stores (US dollars), price watch | Prices in local currencies |
| Big-screen mode, alerts with a Collect button, watch list | The Connector in the Firefox add-on store |
| Claim run with Open all; Connector with quick claim run and new-game messages | Clips: play and trim inside SpotLootWin, direct upload |
| Clips tab with OBS remote; favourite genres and "For you" | A signed Windows installer |

The full plan is in [ROADMAP.md](ROADMAP.md).

## Help build it

SpotLootWin is small enough to understand in an afternoon: one page (`src/radar.html`), one feed script, one browser add-on, no framework and no dependencies to install. Good places to start:

- **Add a store.** Each store reader is one short function in `extension/background.js`. Ubisoft, EA, Xbox and Meta are waiting.
- **Add a language.** All the text is in one file. Hebrew is first on the list.
- **Add a look.** A look is about thirty lines of CSS. Five exist; show us a sixth.
- **Add a source.** Know a reliable list of giveaways or game facts with terms that allow it? The feed script takes new sources.
- **Break it.** Open the app on your setup and report what is wrong, ugly or confusing.

Read [CONTRIBUTING.md](CONTRIBUTING.md) first; it is short, and it lists the five rules a change may never break.

## Thanks

Offers come from [LootScraper](https://github.com/eikowagenknecht/lootscraper), [GamerPower](https://www.gamerpower.com/) and the stores' own announcements. Prices come from [CheapShark](https://www.cheapshark.com/). Game facts come from the stores' public pages. Fonts: Chakra Petch, Barlow and JetBrains Mono, all under open licences.

SpotLootWin is not affiliated with any store. Store names and icons are used only to say where a game is. See [NOTICE.md](NOTICE.md).

## Privacy and safety

SpotLootWin has no server, no account and no tracking. What it keeps stays on your device. The details are in [PRIVACY.md](PRIVACY.md). To report a security problem, see [SECURITY.md](SECURITY.md).

### Code signing policy

Windows builds are to be signed through the SignPath Foundation's free programme for open-source projects, only from this repository's own build on GitHub and only after a maintainer approves each release. Until that is in place Windows shows "Unknown publisher" when you run the installer. Who signs what, and why: [docs/code-signing.md](docs/code-signing.md).

## Looking after it

SpotLootWin is built to keep going without its first authors: the lists refresh by themselves, the tests run on every change, and the app has its own "Is everything working?" panel. [docs/MAINTAINING.md](docs/MAINTAINING.md) says what runs by itself and what a person still has to do.

## Licence

[GPL-3.0](LICENSE). Use it, change it, share it. Copies and changed versions you share must stay open source under the same licence.
