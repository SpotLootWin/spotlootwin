# SpotLootWin for Android

The phone app does the same job as the PC app, Spot it, Loot it, Win it, on its own. It never waits for the PC:
it fetches the free-games list itself, raises its own alerts and opens the store pages itself. The PC and the phone
share one user account, so a game looted on one shows as looted on the other.

## How it fits together

```
                 GitHub Actions (every 3 h)
                         │ builds
                         ▼
                 feed.json on main  ◄──────── both apps read it directly
                 ┌───────┴────────┐
                 ▼                ▼
          PC app (Electron)   Phone app (Android)
                 │                │   each: own schedule, own alerts, own store sign-ins
                 └──────┬─────────┘
                        ▼
      spotlootwin-account.json in the user's own Google Drive
      (hidden app folder, scope drive.appdata: the apps see only this file)
```

- **No SpotLootWin server.** The list comes from the public feed; the account file sits in the user's own Drive.
- **Independent.** Android's WorkManager runs the phone's check about every 30 minutes with the app closed and the
  PC off. If Google Drive is unreachable, the phone keeps working from its own copy and merges later.
- **One account.** The user signs in with the same Google account in both apps. "Account" means that Google
  account; SpotLootWin keeps no user list.

## The account file (format v1)

```json
{ "v": 1, "kind": "spotlootwin-account",
  "claimed": { "<offer id>": { "t": "Title", "s": "Epic Games", "p": 19.99, "c": "€", "at": 1766040000000,
                               "u": 1766040000000, "by": "<device id>", "confirmed": false, "gone": false } },
  "off":     { "Steam": { "v": true, "u": 1766040000000 } },
  "devices": { "<device id>": { "name": "Pixel 9", "kind": "phone", "seen": 1766040000000 } } }
```

- `claimed` uses the PC app's `marks.claimed` fields (`t s p c at`), so the PC maps entries one to one.
  `confirmed` is true only when a store confirmed the game; otherwise it is "marked by you".
- `off` is the PC app's `marks.off` (stores switched off).
- Merge: per entry, newest `u` wins. A removal is kept as `gone: true` so it reaches the other devices. On a tie the
  game is kept, and the store's word beats "marked by you". `merge(a, b) == merge(b, a)`, and merging twice changes
  nothing, so two devices writing at once lose nothing: the next sync of either puts it back.
- The code and its tests: `android/core` (`Account.kt`, `CloudSync.kt`) on the phone, `desktop/account-sync.js`
  (`test/app-account.mjs`) on the PC. Both follow the same merge rules and read each other's files.
- Where the file is kept is one small piece in each app (`AccountStore` on the phone, the `{ read, write }` folder on
  the PC), so another place for people without a Google account can be added later beside Google Drive.

## The PC side

- Platforms tab → "One account for PC and phone" → **Sign in with Google**. Google's page opens in the normal browser
  (Google refuses sign-in inside app windows) and answers on a one-time address on the PC (`127.0.0.1`, with PKCE).
- Only the refresh token is kept, encrypted by Windows (Electron `safeStorage`), in the app's data folder.
- The page sends its looted games, switched-off stores and the games the stores confirmed; the app merges them with
  the Drive copy and sends the result back. It syncs on start, 4 seconds after a change, and every 15 minutes.
- A "last synced" list tells a game taken back on the PC from a game looted on the phone, so neither is lost.

## Claiming on the phone

**Simple** (the default) shows big picture cards and one button, **Loot them all**: it opens each store page in
turn, and "I got it" or "Skip" goes straight on to the next. Leaving a page without an answer asks "Did you get it?"
once. A notification about several new games has the same "Loot them all" button. **Detailed** (Settings) adds
platform, genres and description on each card, and the extra settings. The first start asks which stores you use.

**The list.** Tapping a game opens its own page: pictures, price, rating, end date, share, add to calendar, "I have it
already", "Not interested" and "Something is wrong" (a filled-in GitHub issue). The list has search, sorting, a store
and a genre filter (`Browse.kt`), and "Coming next". A game put away with "Not interested" is not listed, not
announced and not looted by autopilot. Games that need a paid subscription are off until switched on in Settings.

**Around it.** A home screen widget (`FreeWidget.kt`) redrawn after each check and loot, light and dark colours, totals
on the Looted tab, and quiet nights: between 23:00 and 8:00 new games are held back and told in the morning.

**Languages.** English and Hebrew, right to left; Settings has the switch, and the phone's own language is the default.
Texts are written in English in the code as `tr("...")`; `he.json` has the Hebrew. `LangTest` fails when one is missing.

"Loot it" opens the store's own page inside SpotLootWin, with the store sign-ins kept in the app's own browser
storage. The user presses the store's button; on this screen the app presses nothing. "I got it" records the game as marked by
you. PC games looted on the phone land in the store account and are ready on the PC. Android games open in the Play
Store app. Google refuses its own sign-in inside app browsers, so "Browser" opens the same page in the phone's
browser.

## Autopilot: looting with the app closed and the PC off

Settings → Autopilot, one switch per store (Epic Games, GOG, itch.io), each off until the user has read that store's
rule and pressed "Turn on". Steam is never there. It follows the PC's autopilot:

- After each of the phone's own checks (about every 30 minutes, the app closed) it takes the new games. With nothing
  new it opens no page. A run stops starting new games after 5 minutes, because Android ends background work at 10.
- It reads the store's library first and leaves games already in it alone. After an order it reads the library again:
  a game counts as looted only when the store lists it.
- The store pages run in the app's own browser part, on a display that exists only in memory (`OffscreenPage.kt`),
  with the sign-ins the user made in SpotLootWin on the phone (`SignInActivity.kt`). No password is saved by the app;
  the phone's own password manager (Google, Edge or another, chosen in Android's settings) fills the store's form.
  The screen names that password manager, or says there is none, and links to the setting.
- An order is placed only when the checkout's total reads 0. A captcha, a PIN or an unknown page stops the run and
  becomes a "Finish ..." notification that opens the page.
- The page scripts are the PC's. `scripts/phone-steps.mjs` writes them from `desktop/claimers.js` to
  `store-steps.json`; the tests fail when that file is out of date. The shared pause switch
  (`autopilot-rules.json`) works on the phone too.
- Tests: `AutopilotTest.kt` (rules, no Android) and `AutopilotOnPhoneTest.kt` (a real Android system on an emulator,
  with stand-in store pages; `android.yml`).

## When a store asks "are you a person?"

SpotLootWin never answers a captcha, on autopilot or by hand. It makes the part that is yours one tap:

- **Epic opens at the checkout.** "Loot it" on an Epic game goes straight to Epic's checkout, and a loot run puts
  all of Epic's free games in one checkout (one order, at most one check).
- **The app reads the page.** When the store shows a check, a bar says what to do ("answer its check, then press
  Place order"). When the store says it took the order, the game is marked Looted by itself and the run goes on.
- **The PC hands games over.** When the PC's autopilot stops at a captcha, it writes the game to the shared account
  file (`needs`). The phone shows "Epic needs you for …" with one tap to finish it, already signed in. That needs
  the Google sign-in on both. Without it, the phone still alerts you to every new Epic game with a one-tap checkout.
- `needs` entries: `{ "t", "s", "why", "u", "by", "done" }`, newest `u` wins; looting the game on any device closes it.

## Building

- Shared core, anywhere with a JDK: `cd android && ./gradlew -PcoreOnly :core:test`
- The app needs the Android SDK; the "Android app" workflow builds it on every pull request and keeps the APK as a
  download on the run.

## One-time set-up (for the maintainer)

**Test-build key (2 minutes).** Repository → Settings → Secrets and variables → Actions → New repository secret,
twice: `ANDROID_TEST_KEYSTORE` (a base64 key file) and `ANDROID_TEST_KEYSTORE_PASSWORD`. With them every test build
has the same signature, so it installs over the last one and Google sign-in can match it. The key is kept out of the
repository. Its SHA-1 is `1E:97:AD:E8:94:8C:A2:04:6C:43:80:18:9A:ED:7F:AA:C7:AB:E1:1E`.

The phone shows no Google button until this is done: then set `GoogleSync.READY` to true.

**Google (about 10 minutes, free)** at console.cloud.google.com, with any Google account:

1. New project "SpotLootWin". Search "Google Drive API", press Enable.
2. Google Auth Platform: app name SpotLootWin, External. Data access: add the scope `.../auth/drive.appdata`
   (non-sensitive, no review). Audience: Publish app, or add yourself as a test user.
3. Clients → Create client → **Android**: package `io.github.spotlootwin`, SHA-1 as above. Nothing to copy back:
   Google matches the package and the key.
4. Clients → Create client → **Desktop app**, for the PC. Save its id and secret in the repository as
   `desktop/google-oauth.json`: `{ "client_id": "…", "client_secret": "…" }`. Google treats a desktop app's
   secret as not secret (it ships inside every copy).

Releases on Google Play will need their own private key, and its SHA-1 added as a second Android client.

## Next

- Another place for the account file for people without a Google account.
- Store confirmation for games looted by hand on the phone (autopilot already reads the store's library).
- Release key, signed release builds, and a download on the Releases page.
- More languages, and a backup of the looted list.
