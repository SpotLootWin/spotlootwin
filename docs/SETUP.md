# Setting up and hosting SpotLootWin

An installable app (phone, tablet, PC) that lists every game the stores are giving away right now,
collects them with you in one guided run, and keeps a searchable library of everything you picked up.
No account, no server, no AI needed: it is a static site plus one scheduled job.

## Quick start on a Windows PC

1. **Put the SpotLootWin folder somewhere it can stay**, for example `Documents\SpotLootWin`. Chrome remembers the Connector by its folder, so keep the same place when you update.
2. **Double-click "Try it on this PC.bat".** A small window opens (the PC helper) and SpotLootWin opens in your browser at `http://localhost:8765/`. Leave the small window open while you use SpotLootWin.
3. **Add the Connector to Chrome**, once:
   1. Open `chrome://extensions` in Chrome.
   2. Switch on **Developer mode** (top right).
   3. Press **Load unpacked** and choose the `extension` folder inside the SpotLootWin folder.
   4. Reload the SpotLootWin page. The side list "Your stores" now shows where you are signed in.
   **Firefox:** open `about:debugging#/runtime/this-firefox`, press **Load Temporary Add-on** and choose `manifest.json` in the `extension` folder. Firefox removes it when it closes: it keeps only add-ons signed by Mozilla, and this one is not signed yet.
4. **Sign in to your stores** with the "Sign in" buttons. Each opens the store's own page. SpotLootWin never sees a password.

**Using the SpotLootWin app for Windows instead?** It does steps 3 and 4 itself: it checks the stores in a hidden browser of its own, and "Sign in" opens each store's own page in a SpotLootWin window, one store at a time. You sign in there once per store. Chrome fills in saved passwords only in its own windows, so copy the password from Chrome (the bar in the sign-in window opens your passwords there) and paste it. SpotLootWin never keeps it. Google does not allow its sign-in inside apps, so a store you sign in to only with Google needs its own password: use "Forgot password" there with your Google email address. The app does not need the Connector: if you have it from before, remove it in `chrome://extensions`. (To sign in through Chrome and its saved passwords anyway, keep the Connector and turn on **Sign in to stores through Chrome** in the tray menu's Settings.)

Without the Connector (or the app) SpotLootWin still lists free games and deals, but it cannot confirm what you own or read your libraries. Without the helper it cannot start installed games, scan the PC or show clips.

## Linux, Steam Deck and Mac

The same app, from the same [Releases](https://github.com/SpotLootWin/spotlootwin/releases) page. It finds the games you
have installed through Steam, Heroic, Lutris and itch.io (on a Mac: Steam, Epic, GOG, Heroic and itch.io) and games
installed on their own, checks your stores and has the same autopilot switches as on Windows.

**Linux.** Download `SpotLootWin-x86_64.AppImage` (`arm64` for ARM machines), make it runnable (right-click →
Properties → Permissions, or `chmod +x`), and open it. Keep it somewhere it can stay: it adds itself to the menu, starts
with your desktop session (switch in the tray menu, under Settings) and updates itself.

**Steam Deck.** In Desktop Mode, do the same as on Linux. Then right-click the SpotLootWin icon in the tray →
Settings → **Add SpotLootWin to Steam**. From Game Mode it opens full screen, ready for the controller.

**Mac.** Download the `Mac` file (`arm64` for Apple chips, `x64` for Intel), open it and drag SpotLootWin to
Applications. The app has no paid Apple certificate, so the first time macOS refuses to open it: go to System Settings →
Privacy & Security, scroll down and press **Open Anyway**. For the same reason it cannot replace itself: Update tells you
when a new version is out and opens its page.


## Updating

**Automatic (set up once).** Double-click **Set up automatic updates.bat** in the SpotLootWin folder.
- If Git for Windows is missing, it offers to install it with Windows' own installer.
- GitHub opens a sign-in page in your browser the first time. You sign in there; Windows keeps the sign-in. The script never sees a password.
- Then, in `chrome://extensions`, press the round **Reload** arrow on "SpotLootWin Connector" one last time.

From then on, while "Try it on this PC" is running, the helper fetches the newest free-games list and program files from GitHub when it starts and every 3 hours. The page reloads itself when you leave it alone for two minutes, and the Connector reloads itself within half an hour. A file you changed by hand in the folder is never overwritten; the Stats tab says so instead.

**By hand.** Download the new folder over the old one (same place), restart "Try it on this PC", reload the Connector in `chrome://extensions`, and press Ctrl+F5 on the SpotLootWin page.

The **Stats** tab has "Is everything working?". It tells you when the Connector or the helper is older than the page.

## Recording with OBS (optional)

The **Clips** tab controls OBS Studio, the free recorder, and keeps your clips sorted by game. The tab shows the five set-up steps. In short: open OBS, then Tools, WebSocket Server Settings, tick "Enable WebSocket server", press Apply, copy the password from "Show Connect Info" into SpotLootWin.

SpotLootWin reads one folder only, "SpotLootWin Clips" inside your Videos folder, and only after you press "Create my clips folder".

## What is in this folder

| Path | What it is |
|---|---|
| `extension/` | The Connector, a browser add-on (Chrome, Edge, Firefox) that checks sign-ins and reads your store libraries. |
| `serve.ps1`, `scan-pc.ps1`, the two `.bat` files | The PC helper for Windows. |
| `index.html`, `app.js`, `sw.js`, `manifest.webmanifest`, `icons/`, `fonts/`, `vendor/` | The app. Open `index.html` from any web server and it can be installed. |
| `feed.json` | The list of offers the app reads. Rebuilt automatically. |
| `feed.xml`, `free-games.ics` | The same list as an RSS feed and as a calendar people can subscribe to. |
| `scripts/build-feed.mjs` | Collects offers from the Epic Games Store promotions file and the GamerPower API, then adds covers, trailers, genres and reviews from the Steam store. No dependencies. |
| `free-now.json`, `tv/`, `scripts/mcp.mjs` | What is free right now for other programs, the TV screen, and the connection for AI assistants: [CONNECT.md](CONNECT.md). |
| `scripts/build-app.mjs` | Rebuilds `index.html` from `src/radar.html` (the page shared with the Claude version). |
| `data/curated.json` | Hand-kept offers with no machine-readable source: PlayStation Plus monthly games and Xbox Free Play Days. Edit it on GitHub; the next feed run picks it up. |
| `data/static.json` | Hand-kept lists: platforms, device/streaming routes, upcoming big releases. |
| `.github/workflows/feed.yml` | Asks for a feed build every 20 minutes (GitHub runs only some of them, so in practice about hourly), and twice an hour in the US Pacific morning when the stores change their free games, and commits the result. |
| `.github/workflows/release-watch.yml` | Started by the feed workflow. Waits for the next hour at which stores change their free games, then refreshes the list, because GitHub skips many scheduled runs. |
| `test/` | `node test/test.mjs` checks the parsers and the merge rules against saved samples. |

## Try it on a Windows PC first

Unzip the folder and double-click **Try it on this PC.bat**. It serves the folder at `http://localhost:8765/`
with Windows' built-in PowerShell and opens it in your browser; the Install button works from there. The game
list is the snapshot in `feed.json` until the app is online (or you run `node scripts/build-feed.mjs`).
On macOS or Linux use the app above, or `python3 -m http.server 8765` in this folder.

## Put it online (about five minutes, free)

1. Create a GitHub repository and upload this folder's contents to it.
2. Repository **Settings → Pages → Build and deployment**: source "Deploy from a branch", branch `main`, folder `/ (root)`.
3. Repository **Settings → Actions → General → Workflow permissions**: "Read and write permissions".
4. Optional, **Settings → Secrets and variables → Actions**: variable `SITE_URL` (the Pages address), secrets
   `DISCORD_WEBHOOK` or `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` to have new free games announced in a channel.
5. Open the Pages address. In Chrome or Edge press **Install app**; on iPhone use Share → Add to Home Screen.

Any static host works the same way (Cloudflare Pages, Netlify, your own server); the feed job only needs
Node 20+ and a scheduler.

## How collecting works without an assistant

"Collect all" saves every live game to your library and starts a claim run: one button opens the next
store page, soonest-to-expire first; you press the store's own free "Get" button while signed in, and come
back for the next. The app never sees a password. Stores require a person for sign-in, captchas and the
final confirmation, so this is the fastest honest route without automating someone's account.

After each store visit the app asks "Did you get it?"; "Not yet" keeps the game on the to-collect list.
Run progress is remembered between visits, games for the device in your hand come first, and "Not for me"
on any game removes it from live drops and from Collect all.

## Launcher (the Play tab)

Every collected game, plus any game you add by hand, sits on one screen with a Play button that takes the
most direct route available on the device: `steam://` for Steam games, the Epic launcher, Xbox Cloud Gaming,
PS Remote Play, Luna, or any launch link you save for a game (Heroic, Playnite, GOG Galaxy, a desktop
shortcut's address). It keeps "Continue playing", last-played times and favourites, and works with a
controller (D-pad to move, A to play). A web page cannot scan the PC or start a program by itself; the PC helper
("Try it on this PC") does both.

## Scan this PC (no sign-in)

**Scan this PC.bat** runs `scan-pc.ps1`, which only reads launcher files and registry entries and writes
`pc-library.json` in this folder. It covers Steam, Epic Games, GOG, Ubisoft Connect, EA, Amazon Games, Rockstar,
Battle.net, Riot Games, itch.io, Legacy Games and Xbox / Microsoft Store. Steam, Epic and Amazon games get a direct
Play link. "Try it on this PC.bat" runs the scan first, and the app
loads the result by itself; anywhere else, use **Import a PC scan** in the Play tab.

The scan also lists games installed on their own, with no launcher, using the list Windows keeps of programs it has
recognised as games ("This PC"). Those start from the Play button while the app runs through "Try it on this PC":
the local launcher starts only games from its own scan, and only for the page it serves. Where each game file sits
is kept in `pc-launch.json`, which never leaves the PC.

Each store is merged on its own. A store that was read replaces its installed set, and games that are gone stay
on the launcher marked "Not installed now". A store that could not be read keeps everything from its last good
scan, so one broken launcher never empties the library.

## Alerts

Turn on **Alerts → New free games**. In an installed app on Chrome, Edge or Android the service worker
checks the feed in the background and shows a notification when something new appears, when a game you follow goes free, and once on the last day of a giveaway you have not collected yet. Browsers that do not allow background checks (Safari, Firefox) flag new games when the
app is opened; the RSS, calendar, Discord and Telegram routes cover those.

**Phone alerts without an app of ours.** The free-games job can push each new game to a public [ntfy](https://ntfy.sh)
topic. To turn it on, add a repository variable `NTFY_TOPIC` (Settings → Secrets and variables → Actions → Variables),
6 to 64 letters, digits, `-` or `_`, for example `spotlootwin-free-games`. Then install the free ntfy app (Android or
iPhone) and subscribe to that topic. Each new giveaway arrives as one push; tapping it opens the game. Anyone who knows
the topic name can subscribe, which is fine for public giveaways. `NTFY_SERVER` (optional) points it at your own ntfy server.

## Releases without pressing a button

Every night at 02:23 UTC, the "Windows app" workflow can publish the next version by itself. It does so only when main has changes for the app since the last release (the free-games list files don't count) and the Tests run on the newest of those changes passed. To turn it on, open Settings → Secrets and variables → Actions → Variables and add a repository variable `AUTO_RELEASE` with the value `true`. Delete the variable to turn it off again. "Run workflow" still makes a release at any time.

## Credits

Offer discovery ideas from [LootScraper](https://github.com/eikowagenknecht/lootscraper) (MIT) and
[epicgames-freegames-node](https://github.com/claabs/epicgames-freegames-node) (MIT). Giveaway data from the
[GamerPower API](https://www.gamerpower.com/api-read); game details from the Steam store. Trailers play
through [hls.js](https://github.com/video-dev/hls.js) (Apache-2.0). Fonts: Barlow, Chakra Petch and
JetBrains Mono (SIL Open Font License). This project is not affiliated with any store.
