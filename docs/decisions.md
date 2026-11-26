# Design decisions

Decided with Mo on 2026-11-25 (see the architecture proposal doc):

- **Collection**: search each store on demand and cache the results, not a full catalogue crawl.
- **Matching**: store search, then parse brand and size, then a Claude judge, then the user confirms. Never substitute silently.
- **Stack**: TypeScript pnpm monorepo. Fastify API, separate collector worker, Postgres, Vue 3 + Vite PWA.
- **Hosting**: the collector runs on Mo's Mac, and everything runs locally for free while testing.

Made in this milestone. Each is easy to change, so push back on any of them:

| Choice | Why | Alternative |
|---|---|---|
| Store requests run in Mo's own Chrome through an extension (decided by Mo, 2026-11-25) | First live run: Save-On's gateway answered plain fetch with a Cloudflare challenge, and PC Express returned "Access Denied" to Playwright Chrome, even headed. An ordinary browser session got real data from both. Reading pages the user could open anyway is also the lowest terms-of-service risk | Paid data service (Apify, ~US$45 per 1,000 searches); `COLLECT_VIA=direct` stays for testing |
| Extension talks to a local bridge (127.0.0.1:3002), long-polling for tasks | Matching, the judge and the database stay in Node; the extension only fetches. Only chrome-extension:// origins with an `x-basketwise` header are accepted | Native messaging (needs an installed host manifest) |
| Judge default `claude-cli` | Free to test on an existing Claude subscription | `anthropic` (API, Haiku) once hosted; `none` for no LLM |
| Judge verdicts: `exact` / `choose` / `alternatives` / `not_found` | "Sensodyne Pronamel" is several products; `choose` makes the user pick once instead of the model guessing | — |
| Brand and size guards in code after the judge | A model mistake can't put a wrong-size or wrong-brand item in the basket | — |
| Plain SQL migrations + postgres.js | Small and readable, no ORM to learn | Drizzle or Kysely if typed queries become worth it |
| pg-boss for the job queue | Runs on Postgres, so there's no Redis to host | BullMQ + Redis |
| Location = postal code + per-retailer store ids in a config file | Not tied to Vancouver | Look stores up from a postal code (Save-On has a nearby-stores endpoint) |

Open questions for later:

- Should a confirmed match at one store seed matching at the others (same UPC, or same brand and size)?
- Delivery fees and minimums per store for the basket optimizer.
- Next adapters: T&T (GraphQL), Costco (rendered page), Walmart (paid data service).

## Store blocks (2026-11-25)

After about 25 searches in 20 minutes, Superstore blocked our network: realcanadiansuperstore.ca shows "Access Denied" even in Mo's normal Chrome. This is an IP-level block from the site's bot defence, so the extension can't get round it, and we won't try to.

What we do about it:
- Search results are cached for 24 h, searches are spaced out (Save-On 1.5 s, PC Express 9 s), and matching stops once a good match turns up.
- At the first 403/429 from a store, every search to that platform pauses for 12 h, and the pause survives restarts. Superstore and Loblaws pause together.
- Open question: keep search volume per store far below what one shopper browsing would do. This means one run of a list per day at most, plus sharing cached prices across users when there are several.

## Shopper-powered collection (decided by Mo, 2026-11-26)

The long-term plan is in the [plan doc](https://claude.ai/artifact/HQhJ5SHDgJSjqwuMwMqd8E):
- The PWA is the app.
- Shoppers' own Chrome extensions fetch prices into a shared cache, and phone users read it.
- The Claude judge stays on the server.

Milestone 1 (this branch) makes stores data, not code:
- Each store is a JSON config in `packages/store-config/configs`: its search URL template, where the result list is, and a path plus fixed transform steps for each field.
- One interpreter (`parseSearch`) runs any config. `ConfigAdapter` uses it in Node, and the extension will bundle the same file. Manifest V3 forbids running downloaded code, so configs can only name steps from a fixed list, and the schema rejects anything else.
- The hand-written Save-On and PC Express parsers, and the Playwright fallback (which the stores blocked anyway), are removed. Their tests now run against the configs.
- A store's `minIntervalMs` in its config is a floor: env settings can widen the gap but not shrink it.
- Helping refresh other people's items is opt-in, capped at 20 items per store per day (decided by Mo, 2026-11-26).

## Milestone 2: shared price cache (2026-11-26)

- **Prices arrive as contributions.** New tables: `contributors` (a label and a hashed bearer token) and `contributions` (every price anyone sent, with its status: accepted, held or rejected, and why). `price_snapshots.contribution_id` records where each price came from.
- **The checks are one pure function** (`checkPrice`), tested on its own and through the API:
  - it rejects prices that are out of range, too old, or in the future;
  - it holds a change of more than 50% until a different contributor sends the same price.
- **No accounts yet.** Contributors use tokens made with `pnpm contributor:add`. Supabase magic-link sign-in (milestone 4) will issue them per shopper.
- **The collector worker writes through the same path**, as "local collector", so its prices are checked like anyone else's.
- **Stale means older than 48 hours.** A stale price is still shown, marked "may be out of date", and isn't counted in the cheapest basket.
- **Open:** a contributor can also update a product's name and size. That's fine while every contributor is trusted. Before strangers contribute, name and size changes should go through the same hold.

## Milestone 3: the extension as a generic engine (2026-11-26)

- **The extension is built from TypeScript** with esbuild into `apps/extension/dist`. It bundles the same `parseSearch` interpreter the server uses.
- **Configs.** It downloads store configs from `GET /api/configs` every 6 hours and validates them with the same zod schema; the newest version wins and the built-in configs are the fallback. Before every request it checks that the target site is within its manifest permissions.
- **Limits per browser, per store** (`src/limits.ts`, pure and tested):
  - the config's `minIntervalMs` plus up to 20% jitter between requests;
  - 60 requests a day;
  - a 12-hour pause after a refusal, 24 hours after a second one.

  The settings page shows today's counts and the last 100 requests.
- **Web app ↔ extension** through `externally_connectable`, limited to localhost for now. A fixed manifest `key` gives the unpacked extension a stable ID.
- **Matching with the extension.** The server still decides the phrasings and the early stop, then judges and saves (`POST /api/match/step`). The web app just carries searches between the server and the extension. Without the extension it uses the collector queue as before.
- **Sharing.** Prices are sent to the shared cache only when a contributor token is set in settings. The "help others" setting is saved but does nothing until shared tasks exist (milestone 4).
- **Fixes found on the way:**
  - Fastify silently dropped unknown fields; it now refuses them.
  - `bigserial` ids came back as strings from `createUserItem` and `upsertStoreLocation`; they're numbers now.
