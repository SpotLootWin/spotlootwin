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
- The code and its tests: `android/core` (`Account.kt`, `CloudSync.kt`). It is plain Kotlin with no Android, so the
  PC side can follow the same tests.

## Claiming on the phone

"Loot it" opens the store's own page inside SpotLootWin, with the store sign-ins kept in the app's own browser
storage. The user presses the store's button; the app presses nothing. "I got it" records the game as marked by
you. PC games looted on the phone land in the store account and are ready on the PC. Android games open in the Play
Store app. Google refuses its own sign-in inside app browsers, so "Browser" opens the same page in the phone's
browser.

## Building

- Shared core, anywhere with a JDK: `cd android && ./gradlew -PcoreOnly :core:test`
- The app needs the Android SDK; the "Android app" workflow builds it on every pull request and keeps the APK as a
  download on the run.

## One-time Google set-up (for the maintainer)

Google sign-in in the phone app needs an OAuth client for the app. Free, done once:

1. In Google Cloud Console, create a project "SpotLootWin" and enable the **Google Drive API**.
2. OAuth consent screen: External, app name SpotLootWin, scope `.../auth/drive.appdata` only (non-sensitive, so no
   paid review).
3. Credentials → Create OAuth client → **Android**: package `io.github.spotlootwin`, SHA-1 of the signing key
   (`keytool -list -v -keystore <key>`; the debug key for test builds, the release key for releases).
4. The PC app will need a **Desktop** OAuth client from the same project (sign-in in the system browser with a
   loopback address, because Google refuses sign-in inside app windows).

No client id goes into the Android code: Google matches the package name and signing key.

## Next

- PC app: Google sign-in (system browser) and the same sync, mapping the file to `marks`.
- Store confirmation on the phone: read the library in the app's browser storage, like the PC's store checks.
- Release key, signed release builds, and a download on the Releases page.
- Cover art on the cards, and the per-store one-tap/autopilot switch decided on 16 Dec.
