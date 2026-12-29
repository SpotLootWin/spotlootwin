# Keeping SpotLootWin running

This page is for whoever looks after SpotLootWin. It says what runs by itself, what a person still has to do, and where to look when something stops. No tool or person outside this repository is needed.

## What runs by itself

| What | How often | Where | If it fails |
|---|---|---|---|
| The free-games list (`feed.json`) | Every few hours | `.github/workflows/feed.yml` runs `scripts/build-feed.mjs` | GitHub emails the repository owner. The app's health panel shows the list as old. The last good list stays in place. |
| A refresh at the stores' release hours (Epic 8:00, Xbox 9:00, Steam 10:00 and Prime 11:00, US Pacific) | Daily | Each list refresh starts `.github/workflows/release-watch.yml`, which waits for the next of these hours if it is less than ten hours away (in steps of five hours at most) | The ordinary schedule still runs, but GitHub can be hours late. |
| A check that every source of offers answered within a day | With each list refresh | Same workflow, last step | The run turns red and names the silent source. |
| Community links (`links.json`) and upcoming releases (`releases.json`) | Mondays | `.github/workflows/links.yml` | The older files stay in place. |
| Tests | On every change | `.github/workflows/test.yml` | The change is marked red. Do not merge a red change. |

GitHub can run scheduled jobs late, and it switches them off in a repository with no activity for 60 days. If the list is old and no run failed, open the Actions tab and press "Enable workflow".

## What a person still has to do

- **Read red runs.** The Actions tab shows them, and the email from GitHub says which step failed.
- **Fix a store reader when a store changes its site.** Each store has one reader in `extension/background.js` (`READERS`) and one sign-in check (`STORES`). The symptom: the health panel says a library "could not be read just now" for days, or a store shows "can't tell" for everyone. Then raise the version in `extension/manifest.json` and `EXT_WANT` in `src/radar.html`.
- **Keep the hand-made lists fresh.** They are in `data/static.json`: `releases` (big launches, with descriptions), `platforms`, and a few always-free games. The automatic releases list fills gaps, but it is thin, so add the big games by hand a few times a year.
- **Answer issues and review changes.** See `CONTRIBUTING.md`.

## Where things are

- `src/radar.html` is the whole app. After any change run `node scripts/build-app.mjs`, which writes `index.html`, and raise `SHELL` in `sw.js` so browsers fetch the new page.
- `extension/` is the Connector (a Chrome add-on). `serve.ps1` and `scan-pc.ps1` are the Windows helper.
- `scripts/` holds the jobs. `test/` holds the tests. `data/` holds hand-made lists and the feed's memory.

## Before you publish a change

```
node test/test.mjs
node test/ext-claims.mjs
node test/smoke.mjs        # opens every tab in a real browser; needs the "playwright" package
```

All three must pass. The browser check uses stand-in stores and contacts nothing outside the page.

## When something looks wrong

Open the **Stats** tab in the app. "Is everything working?" lists every part SpotLootWin depends on and says what to do. "Copy report" gives a text without names, game titles or accounts, for pasting into an issue.

| Symptom | Likely cause | What to do |
|---|---|---|
| No new free games for a day or more | The list job stopped, or a source changed | Actions tab, newest "Refresh free games feed" run |
| A game you own shows as not collected | The store names it differently | `ctitle` in `src/radar.html` decides when two titles are the same game |
| Library far smaller than it should be | One store's reader failed | Press Refresh; if it stays, fix that reader |
| Prices or price watch empty | CheapShark did not answer | Wait; it is outside the project |
| Clips tab says the helper is old | The SpotLootWin folder on the PC is old | Download the folder again and restart the helper |

## Outside services, and what breaks without each

| Service | Used for | Without it |
|---|---|---|
| LootScraper, GamerPower, the stores' own pages | The free-games list | Fewer offers; the rest still shows |
| The stores' sites, through the Connector | Sign-in state and libraries | "Marked by you" still works; nothing is confirmed |
| CheapShark | Deals, comparison, price watch | The Deals tab is empty |
| Wikidata, PCGamingWiki | Community links, upcoming releases | Search links instead of exact ones |
| Steam's public services | Pictures, facts, trailers, news | Cards without pictures |
| OBS Studio on the user's PC | Recording | The Clips shelf still lists the folder |

## Not done yet

- Users update by downloading the folder again. There is no "new version" notice.
- The Connector is loaded by hand ("Load unpacked"). It is not in the Chrome Web Store.
- The Windows helper code has no automatic test.
- Prices are in US dollars only.

## Free games read from the stores themselves

Three sources read each store's own list of games priced at zero, on every feed run. Nobody types these lists.

| Source name in the feed | Where it reads | What can break |
|---|---|---|
| Microsoft Store free games | The store's "top free games" list (`apps.microsoft.com/api/Reco/GetComputedProductsList`, `listName=topFree`, `mediaType=games`) | Microsoft renames the list or the address |
| Xbox free-to-play page | Product numbers found in `xbox.com/en-US/games/free-to-play`, then Microsoft's catalogue (`displaycatalog.mp.microsoft.com`) for kind and price. Only games priced at zero are kept | Xbox redesigns the page, or blocks the job |
| PlayStation Store free games | The store's games list with its own "Free" price filter (`categoryGridRetrieve`, filter `webBasePrice:0-0`). Games tied to PS Plus are left out | Sony changes the query's fingerprint (`PS_HASH` in `scripts/build-feed.mjs`) |

Rules the builder follows:

- A game is listed only while the store says its price is zero. When a store's list answers and a game is no longer on it, the game leaves.
- When a store does not answer, its last good list stays. After 24 hours without an answer the job fails and GitHub emails the owner.
- To fix the PlayStation fingerprint: open `store.playstation.com/en-us/pages/browse` in a browser, open the Network panel, find the request named `categoryGridRetrieve`, and copy the `sha256Hash` value into `PS_HASH` (or set the `PS_GRID_HASH` variable for the job).

Known limits: the Xbox page shows a short list (about 15 games). The Microsoft list is the store's own "top free" chart, so it includes casual and casino-style games. The PlayStation list includes a few free apps the store files under games.
