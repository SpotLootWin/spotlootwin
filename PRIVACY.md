# Privacy

*Draft of 25 November 2026. Not yet reviewed by a lawyer.*

SpotLootWin has no server of its own, no account and no analytics. The people who make SpotLootWin receive nothing about you.

## What is kept, and where

Everything SpotLootWin remembers is kept on your own device, in your browser:

- your choices in the app: games you marked, statuses, favourites, favourite genres, filters, look, price watches, stores you added, the 18+ PIN setting;
- in the SpotLootWin app for Windows, or in the Connector (the browser add-on) when you use SpotLootWin in a browser: for each store, whether you are signed in and the list of games you own there, plus the list of games waiting in your claim run;
- in the SpotLootWin app, once you install a game with it: which games it installed and where, and the sign-in keys the two downloaders (Legendary for Epic, gogdl for GOG) got from the store. They are made with a one-time code from the store's own sign-in page, never with your password, and stay in the `games` folder inside the app's own folder;
- if you connect your own AI: its sign-in or key, encrypted by your system, in `ai.json` in the app's own folder. Where the system cannot encrypt, it is kept only until the app closes. Disconnect removes it;
- if you connect OBS: the OBS WebSocket password, used only to talk to OBS on the same PC;

SpotLootWin never keeps a store password. (Versions up to 0.1.21 for Windows could, if you turned that on; newer versions delete anything they saved.)

You can remove all of it by clearing the site's data in your browser and removing the Connector. The Windows app keeps its store sign-ins in its own browser session (the ones a store only gives until the browser closes also in `store-sessions.bin`, encrypted by your system) and its results in `store-checks.json`, both in its own folder under `%APPDATA%`; deleting that folder removes them. "Back up" in the app writes a file that you keep yourself.

## What leaves your device

SpotLootWin contacts other sites only to do what you see on screen. Those sites then see what any site sees from a visitor (for example your IP address):

- **The stores** (Steam, Epic Games, GOG, itch.io, IndieGala, STOVE, Amazon, Ubisoft, EA, Meta, Xbox). The Windows app (in a hidden window of its own) or the Connector opens or asks the store's own pages, with your own sign-in, to learn whether you are signed in and which games you own. Pictures and small icons are loaded from the stores' sites.
- **CheapShark**, for prices, when you open the Deals tab, compare a game or watch a price. The request says which game.
- **Steam's public services**, for game facts and news.
- **The place SpotLootWin is served from**, for the app itself and the list of free games.
- **For games you install with the app**: Epic's and GOG's own download servers, with your sign-in; GitHub, once, for the downloaders; Legendary's own server (`api.legendary.gl`), which Legendary asks for its settings; and on Linux the open-source umu project, which is told the store's number for the game to find the right Proton fixes, and GitHub for Proton.
- **Your own AI, only if you connect one** (ChatGPT, OpenRouter, Ollama on your own PC, or Claude). When autopilot meets a store page it does not know, it sends that AI the game's name, the page's address and title, the text of the page (up to 2,500 characters, e-mail addresses removed) and the names of its buttons. It goes from your PC straight to the AI you chose, under that company's own terms; with Ollama it stays on your PC. SpotLootWin never sends it your store sign-ins, your library or a password.
- **Links you press** (store pages, YouTube, Reddit, upload pages) open those sites in a new tab.

## What SpotLootWin never does

- It never sends a password anywhere, and never reads the passwords of your browser. Sign-in happens on the store's own page; neither the Windows app nor the Android app saves or fills in a store password. The Android app keeps its store sign-ins (the stores' cookies), its autopilot settings and its reports on the phone, in the app's own storage; removing the app removes them.
- It never collects a game for you. You press the store's own button.
- It never uploads your clips or posts for you.
- It shows no ads and sells nothing.

## The Connector's permissions

- *Cookies*: to see whether a store's sign-in cookie exists. When you turned on "Sign in to stores through Chrome" in the SpotLootWin app and press Sign in there, also to hand each store's own sign-in cookies, once you are signed in to it in Chrome, to that app on the same PC (over 127.0.0.1, with a one-time key the app made), so the app is signed in too. They are not sent anywhere else, and no password is ever read: Chrome keeps your passwords.
- *Tabs and scripting*: to open a store page and read from it whether you are signed in and which games you own.
- *Storage*: to keep the results on your device.
- *Notifications and alarms*: to tell you about a new free game.
- *Access to the stores' sites and to localhost*: for the checks above and to talk to SpotLootWin on your PC.

## The PC helper (Windows)

The helper runs only on your PC and answers only your own browser. It reads your game launchers' own files to list installed games, and can start a game. For clips it reads one folder, "SpotLootWin Clips", and only after you create it in the app.

## Children

Games marked 18+ are hidden until a PIN is set and entered. SpotLootWin does not knowingly gather anything about anyone, of any age.

## Questions

Open an issue on the project's GitHub page.
