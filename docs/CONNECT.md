# Connecting other things to SpotLootWin

Everything here is free, needs no account with us, and only reads. The one exception is the last part, your own AI for autopilot.

## The free-games list, for your own program

`https://raw.githubusercontent.com/SpotLootWin/spotlootwin/main/free-now.json`

What is free to keep right now, rebuilt every few hours: direct store links only, no paid subscription needed, no demos,
nothing for adults. The one that ends soonest comes first.

```json
{ "v": 1, "updatedAt": "2026-12-23T07:54:44Z",
  "games": [{ "id": "…", "title": "…", "store": "Epic Games", "platform": "PC", "url": "https://…",
              "since": "…", "ends": "…", "image": "https://…", "wide": "https://…",
              "price": 14.99, "currency": "$", "genres": ["…"], "description": "…" }],
  "next":  [{ "id": "…", "title": "…", "store": "…", "starts": "…", "ends": "…" }] }
```

`ends`, `price`, `genres`, `image` and `description` are left out when nobody has said. New fields may be added; the ones
above keep their names while `v` is 1. Please ask for it at most a few times an hour, and link to the store or to
SpotLootWin. Some offers come from GamerPower and LootScraper (see [NOTICE.md](../NOTICE.md)).

**Home Assistant**, for example, in `configuration.yaml`:

```yaml
rest:
  - resource: https://raw.githubusercontent.com/SpotLootWin/spotlootwin/main/free-now.json
    scan_interval: 3600
    sensor:
      - name: Free games
        value_template: "{{ value_json.games | count }}"
        json_attributes: [games]
```

## Readers, calendars and chat

| What | Address or setting |
|---|---|
| RSS reader | `https://raw.githubusercontent.com/SpotLootWin/spotlootwin/main/feed.xml` |
| Calendar (subscribe by address) | `https://raw.githubusercontent.com/SpotLootWin/spotlootwin/main/free-games.ics` |
| Phone pushes, Discord, Telegram | For your own copy of the project: [SETUP.md](SETUP.md#alerts) |

## A TV, a console, or a spare screen

The page `tv/` shows what is free now on the whole screen, moves with a remote or a controller, and has a code to claim
the game on your phone. In the app: My library → **Big screen** → **Free games now**. On a TV or a
console, open **https://spotlootwin.github.io/spotlootwin/tv/** in its browser.
It also works as a browser source in OBS.

## A phone

Open **https://spotlootwin.github.io/spotlootwin/**. On iPhone: Share → **Add to Home Screen**. On Android: the browser menu → **Add to
Home screen**. It opens in the Simple view.

## An AI assistant

SpotLootWin can let an assistant on your computer, such as Claude Desktop, read the free-games list and your library, so
you can ask "which of this week's free games would I like?". It cannot claim, start or change anything. What it reads
goes to that assistant, like anything else you show it.

1. In the SpotLootWin app: right-click the tray icon → Settings → **Copy the set-up for an AI assistant**.
2. Paste it into the assistant's MCP settings. In Claude Desktop: Settings → Developer → Edit Config, then restart it.

Without the app, with Node 20 or newer: `node scripts/mcp.mjs` in this folder. It gives the assistant three things:
`free_games`, `coming_free_games` and `my_library`.

## Your own AI, for autopilot

Optional: autopilot works without it. When a store has changed its page and autopilot no longer finds the button, your AI
is shown the page's text and its buttons and picks the next one. In the app: Loot settings → Autopilot → **Connect your AI**.

| Choice | What it needs |
|---|---|
| ChatGPT | A ChatGPT plan that OpenAI lets other apps use. You sign in on OpenAI's page; there is no key and no extra bill |
| OpenRouter | A free account. SpotLootWin uses its free models |
| On this PC | [Ollama](https://ollama.com) with a model. Nothing leaves your PC |
| Claude | An API key from the Claude Console, paid separately. A Claude plan cannot be used by other apps |

It only picks from buttons SpotLootWin allows. Buttons that buy, pay or subscribe are never on the list, nothing is
pressed on a checkout unless its total reads 0, nothing is typed, and a captcha, password or card field goes to you. A game
counts as looted only when the store's library lists it. At most 40 questions a day are asked.
