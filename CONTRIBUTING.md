# Contributing to SpotLootWin

Thank you for looking. Small fixes are as welcome as big features.

## Five rules a change may never break

1. **Never say "collected" or "signed in" unless the store confirmed it.** Anything the user ticked is "marked by you".
2. **Never touch passwords.** No password fields, no reading or filling sign-in forms, no showing a store's sign-in inside our page.
3. **Never collect a game automatically.** The user presses the store's own button. We notify, open the right page and confirm.
4. **No account with us, no tracking, no ads.** Nothing about the user leaves their device except requests they start themselves (store pages, prices).
5. **It must work with no paid service and no AI subscription.**

A change that needs to bend one of these should be opened as a discussion first.

## Run it

- Windows: double-click `Try it on this PC.bat`. Other systems: `python3 -m http.server 8765` in the folder, then open `http://localhost:8765/`.
- The page you edit is `src/radar.html` (markup, styles and script in one file). Run `node scripts/build-app.mjs` to rebuild `index.html` from it.
- The Connector is the `extension` folder: Chrome → Extensions → Developer mode → Load unpacked. Press reload on it after each change.
- Tests: `node test/test.mjs` (Node 20 or newer, nothing to install). It must end with "all tests passed".

## Where things are

| You want to change | Look in |
|---|---|
| Anything you see in the app | `src/radar.html` |
| Which offers are found, and from where | `scripts/build-feed.mjs` (tests in `test/`) |
| Sign-in checks and library reading per store | `extension/background.js` (the `STORES` table and `READERS`) |
| Scanning a Windows PC for installed games | `scan-pc.ps1`, `serve.ps1` |
| Alerts | `sw.js` |

## Adding a store reader

A reader is one function that, with the user already signed in, fetches the store's own "my games" page or data and returns a list of `{ t: "Title", id: "store id" }`. It must not need a password or a key, must only read, and must return nothing (not a guess) when the store's answer is unclear. Add the store to `LIBSTORES` in `src/radar.html` only after it works on a real account.

## Style

- Plain words in everything the user reads. Short sentences. Name the store.
- Buttons are real `<button>` or `<a>` elements, at least 44 px high on touch screens, and reachable by keyboard.
- No new dependencies and no build step beyond the one script.
- One change per pull request, with a line on how you checked it.

## Reporting a problem

Say what you did, what you expected and what happened, plus your browser and system. Never paste account names, tokens or cookies into an issue.
