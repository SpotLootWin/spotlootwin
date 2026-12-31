# SpotLootWin: roadmap

Updated 29 December 2026. Goal: one free, open-source home for PC games that spots every free game, loots it into your
store accounts, and puts every game you own on one screen with a Play button. *Spot it, Loot it, Win it!*

## Ground rules

1. Nothing needs an AI subscription or an account with us. No ads, no tracking, no server of ours.
2. Sign-in happens on each store's own page, and nothing about it leaves your PC.
3. A game counts as yours only when the store's own library lists it ("Looted"), or, for Meta and Xbox, which show no such list, when the game's own page says so. Your own "I got it" is shown apart.
4. One tap is the default on every store. Autopilot (SpotLootWin presses the claim button for you) is an opt-in switch
   per store, shown with that store's rule before it goes on. Steam has its own switch,
   apart from "Turn on every store", because Valve can close a whole account over it.
5. A source or store that breaks never empties anything; the last good copy stays.
6. Every change goes through a pull request with the tests passing.

## Where it stands

| Part | State |
|---|---|
| Free-games list | Built by GitHub Actions every few hours from Epic, GamerPower, LootScraper, GOG, Xbox Wire and the PlayStation Blog. Fails loudly if a source goes quiet for a day |
| Windows app | Installer from GitHub Releases, updates itself. Cinema look, Spot / Loot / Win menu, Simple and Detailed views, hover trailers |
| Background mode | Starts with Windows straight into the tray (switch in the tray menu). Looks at the free-games list every hour, right after the PC wakes, and when Epic changes its free games (8:00 US Pacific, asked from Epic directly); autopilot, store checks and save backups run from there with no window open |
| Store sign-in and libraries | Inside the app: a SpotLootWin window per store, libraries read in the background (Steam, GOG, Epic, itch.io, IndieGala, Stove and more) |
| One tap | Store pages open in a SpotLootWin window that is already signed in; the app re-reads that store and ticks the game |
| Autopilot | Epic, GOG and itch.io, and new, still to be proven on real accounts: PlayStation, Steam, IndieGala, Stove, Meta and Xbox / Microsoft Store. Every store is off until switched on. Runs when a new game is spotted and once a day at 11:30 US Pacific, after the US stores have changed their free games, then writes the loot report. Captchas come back as "Needs you" |
| Install and Play | Epic and GOG games download, update, repair and start from the app, without the stores' launchers. The downloaders ([Legendary](https://github.com/legendary-gl/legendary), [gogdl](https://github.com/Heroic-Games-Launcher/heroic-gogdl)) are fetched once, after you agree. On Linux games run through Proton ([umu](https://github.com/Open-Wine-Components/umu-launcher)). New: still to be proven on more PCs |
| Save-game backup | With Ludusavi, daily if you switch it on, shown on each game's page |
| Chrome Connector | Same store checks for people using SpotLootWin in Chrome instead of the app |
| Linux, Steam Deck and Mac | The same app, built with each release. Not yet tried on a real Steam Deck |
| Any browser and TV | https://spotlootwin.github.io/spotlootwin/ for iPhone, Android and any browser, and /tv/ for a TV or console |
| Android app | Test build: alerts, one checkout for all Epic games, one-tap claiming, and games the PC could not finish handed to the phone. Sharing one account with the PC waits on a Google Cloud project |

## Next

1. **Signed installer.** Apply to the SignPath Foundation (free for open-source projects) so Windows stops saying
   "Unknown publisher". Steps: [docs/code-signing.md](docs/code-signing.md).
2. **Autopilot, carefully wider.** Watch the Epic, GOG and itch.io steps on real accounts for a few weeks; then consider
   Amazon Prime codes (routed to Epic and GOG).
3. **Phone alerts without the phone app.** The free-games job posts each new game to a public ntfy topic.
4. **Install and Play, wider**: Amazon games (Nile), a speed limit, cloud saves.
5. **Android app** released, then the same account on the PC (already built, waiting on a Google Cloud project).
6. **Lite mode**: a tray-only edition.

## Not planned

- Clicking anything on Steam for you.
- Any server or account of ours.
- Paid keys, gambling-style "free" offers and casino apps in the free lists.
- Installing a game you did not ask for. A download starts only when you press Install; after that, a game updates by
  itself only while its "Keep it up to date by itself" box is ticked.
- A Windows service, or SpotLootWin running as administrator. It runs as you, in the tray. Only a game's own set-up
  (Visual C++ and the like) asks Windows for permission, once, the first time you play it.
- Captcha solving, or an AI that presses freely. The user's own AI, if they connect one, only picks from buttons the app
  allows, on stores where autopilot is on, and never on a checkout whose total is not 0 (`desktop/ai-help.js`).
