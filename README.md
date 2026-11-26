# Basketwise

Find the cheapest way to buy **exactly** what's on your grocery list across the online stores near you. It never swaps in a substitute without asking. When a store doesn't have the exact item, Basketwise says so.

Status: milestone 4 of the [plan](docs/decisions.md). Save-On-Foods, Real Canadian Superstore and Loblaws configs, the matcher, the shared price cache, the Chrome extension, and accounts with magic-link sign-in.

## How it works

```
web (Vue PWA) ──► api (Fastify) ──► Postgres ◄── collector (your machine)
                    │  queue (pg-boss)  ▲            ├─ store adapters
                    └───────────────────┘            └─ matcher ─► judge (Claude)
```

1. **Search**: each store adapter queries the store's own search with a few phrasings per item (store search engines are fussy).
2. **Parse and score**: brand and size are parsed from each result (`250 g`, `4 x 115 ml`, `1 lb` ≈ `454 g`).
3. **Judge**: Claude reads the list item and the top ~12 results. It answers `exact` (one product), `choose` (several fit, so you pick), `alternatives` (close but not the same), or `not_found`.
4. **Safety net in code**: a product with the wrong brand or the wrong stated size is never offered as a match, whatever the judge says. It's moved to alternatives and logged.
5. **You confirm**: the app pre-selects nothing silently. A confirmed match is remembered, so pricing that item again is a lookup.

Store sites refuse automated clients (Save-On's data service sits behind a Cloudflare bot check; PC Express returns "Access Denied" even to a scripted Chrome), but they serve an ordinary browser. So no server contacts a store. The **Basketwise Chrome extension** (`apps/extension`) does the searching in the shopper's own Chrome, one request at a time and spaced out. When the web app finds the extension, it asks the server which phrasing to search (`POST /api/match/step`), has the extension search it, and sends back what was found for judging. Without the extension, the web app falls back to the collector queue. For developers, `pnpm try-list` and `pnpm collector` reach the same extension through a local bridge on `127.0.0.1`.

## Run it locally (free)

You need Node 22+, pnpm, Google Chrome, and Docker (only for the full app's Postgres).

```bash
pnpm install
cp .env.example .env

# Once: build and load the extension. chrome://extensions -> Developer mode -> Load unpacked -> apps/extension/dist
pnpm --filter @app/extension build
# For try-list: click the Basketwise icon, then "Open the developer collector tab", and leave that tab open.

# Try your list against the stores. Needs no database.
pnpm try-list                          # data/test-list.json -> reports/try-list-*.md
pnpm try-list --only lavazza           # one item
pnpm store-search saveon "lavazza rossa"     # raw adapter output

# The full app
pnpm db:up && pnpm db:migrate
pnpm collector    # terminal 1: does the store searches
pnpm api          # terminal 2: http://127.0.0.1:3001
pnpm web          # terminal 3: http://localhost:5173

# Sign in at http://localhost:5173. With AUTH_DEV=1 (the default in .env.example) you type
# any email and you're in; set SUPABASE_URL and SUPABASE_ANON_KEY for real magic links.
# Then click "Link this browser" so the extension shares prices as your account.

# A developer token, only for scripts that send prices over HTTP (POST /api/prices) without an account.
# The collector worker doesn't need one: it writes as "local collector".
pnpm contributor:add "Mo's Mac"

# Database tests run against a throwaway database, which they empty first:
createdb -h localhost -p 5433 -U app bwtest
TEST_DATABASE_URL=postgres://app:app@localhost:5433/bwtest pnpm test
```

### The shared price cache

Every price enters the cache as a **contribution**: from a shopper's extension linked to their account, or from the local collector. A contribution is checked before it becomes a price (`packages/db/src/checks.ts`):
- it must be positive, under $2,000, fetched in the last 48 hours, and not in the future;
- a change of more than 50% from the last price is held until a *different account* sends the same price, within 2%;
- an account can send at most 3,000 products a day, and an extension can't rename or resize a product.

Shoppers who turn on "help others" in the extension also refresh a few stale items other people confirmed: at most 20 per store per day, only after their own check (`GET /api/tasks`).

`GET /api/prices` returns the latest accepted price with its time. Prices older than 48 hours come back marked `stale`, and the app shows them as "may be out of date".

### The judge, and what it costs

| `JUDGE=` | What it uses | Cost |
|---|---|---|
| `claude-cli` (default) | The `claude` CLI (Claude Code) on your machine | Covered by your Claude subscription, no API key |
| `anthropic` | Claude API, `JUDGE_MODEL` (default `claude-haiku-5-5`) | A small fraction of a cent per new item; needs `ANTHROPIC_API_KEY` |
| `none` | Word, brand and size rules only | Free; never claims an exact match, so you confirm every item |

### Location

Nothing is tied to one city. A location is a postal code plus each retailer's store id near it, in `packages/shared/src/locations.ts`. Vancouver is the default (`LOCATION=vancouver`). Add an entry, or override single stores with `SAVEON_STORE_ID`, `SUPERSTORE_STORE_ID` and `LOBLAWS_STORE_ID`. Pick which stores to check with `STORES=saveon,superstore,loblaws`.

## Layout

| Path | What |
|---|---|
| `packages/shared` | Types (`Product`, `ListItem`, `MatchResult`), size parsing, locations, app name |
| `packages/store-config` | One JSON config per store (where to fetch, where each field sits) and the interpreter that reads it. Data only, so the extension can download configs without a store review |
| `packages/adapters` | `ConfigAdapter` (runs any store config), the polite wrapper (cache, pacing, block pause), and the local bridge to the extension |
| `packages/matcher` | Query building, candidate scoring, the judges, and the code-level guards |
| `packages/db` | Plain-SQL migrations and small query helpers (postgres.js) |
| `apps/collector` | `try-list` and `store-search` CLIs, plus the queue worker |
| `apps/extension` | Chrome extension: the engine that runs store configs in the shopper's browser, with pacing, daily caps and a request log (built with esbuild into `dist/`) |
| `apps/api` | Fastify API: sign-in checks, linked extensions, matching steps, confirming, the shared price cache, help tasks |
| `apps/web` | Vue 3 + Vite PWA: type an item, confirm the exact product per store |
| `data/test-list.json` | The test list the matcher must get right |
| `docs/decisions.md` | Design choices and the open questions |

## Notes

- Store sites' terms generally don't allow automated collection. This is for personal use at a gentle pace (one search at a time per store). We don't solve CAPTCHAs or hide automation. If a store blocks us, the adapter reports it.
- The app name lives in `packages/shared/src/config.ts`, the root `package.json`, this README and `apps/web` (title and manifest).
