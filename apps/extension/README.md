# Basketwise extension (Chrome)

Store sites refuse automated clients but serve a normal browser. This extension
checks prices for a shopper's list inside their own Chrome, the way they would
browse the store: one request at a time, spaced out, at most 60 a day per store,
and nothing for 12 hours after a store refuses (24 after a second refusal).

It's a **generic engine**. Each store is a data-only JSON config
(`packages/store-config`) that it downloads from the Basketwise API, checks
against the schema, and falls back to the built-in copy. Manifest V3 forbids
running downloaded code, so a config can change endpoints and field paths but
never add code. A config can't reach a site outside this extension's
permissions either.

## Build and install

```bash
pnpm --filter @app/extension build      # -> apps/extension/dist
```

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and pick `apps/extension/dist`. After each rebuild, click the reload icon on the card.
3. Click the Basketwise icon to open its settings, status and request log.

The manifest has a fixed `key`, so the unpacked extension always gets the ID
`goilamkabhminfgbopopbigbbmchbfkm`. That's how the web app finds it
(`VITE_EXTENSION_ID` overrides it). The Chrome Web Store assigns its own key
when we publish.

## Who can talk to it

- **The web app** (`http://localhost:*` and `http://127.0.0.1:*` for now, through
  `externally_connectable`): `{type: "hello"}` and
  `{type: "search", store, storeId, query}`. The extension runs the search in a
  tab of that store, parses it with the store's config, and returns products.
- **The Basketwise API** (this computer only, for now): it downloads configs, and,
  if a contributor token is set in settings, sends the prices it saw to the
  shared cache. Without a token nothing is shared.
- **`pnpm try-list` / `pnpm collector`** (developers): open the developer
  collector tab from settings. It long-polls the local bridge on `127.0.0.1:3002`.
  Pacing for those runs happens on the Node side.

## What it never does

It doesn't sign in, solve or click through a check, or read pages behind a
store account. It doesn't change its identity. If a store shows a check, the
extension stops for that store, and the shopper can open the store's tab
themselves.

## Code

| File | What |
|---|---|
| `src/background.ts` | Service worker: messages from the web app |
| `src/engine.ts` | One search: limits, store tab, config parsing, sharing |
| `src/limits.ts` | Pacing, the daily cap, pauses after a refusal (pure, tested) |
| `src/store-tab.ts` | Runs a fetch inside a normal tab of the store |
| `src/configs.ts` | Downloads and validates store configs |
| `src/options.ts`, `static/options.html` | Settings, today's counts, last 100 requests |
| `src/collector.ts`, `static/collector.html` | Developer bridge to `pnpm try-list` |
