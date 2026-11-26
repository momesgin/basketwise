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

## Milestone 4: accounts and opt-in help (2026-11-26)

- **Sign-in is Supabase email magic links** (Mo's choice in the plan). The web app gets its Supabase settings from `GET /api/auth/config`, so they live in one `.env`. The API checks Supabase access tokens itself against the project's public keys (JWKS), with no call to Supabase per request. Projects on the older shared secret work too (`SUPABASE_JWT_SECRET`).
- **Developer sign-in** (`AUTH_DEV=1`): type an email, no email is sent. The signing key is new on every API start, and the API refuses to start with it when `NODE_ENV=production`. It keeps testing free and offline.
- **A shopper's list is theirs.** `user_items.user_id`; matching, confirming and reading a queued job all need sign-in and the owner. Confirming also has to name a product that was actually offered.
- **Extensions are linked, not configured.** The signed-in web app asks `POST /api/devices` for a device token and hands it to the extension (`{type: "link"}`). Tokens are hashed, at most 10 per account, and unlinking (`DELETE /api/devices/:id`) revokes one. An extension token without an account is refused; `pnpm contributor:add` now makes developer collector tokens only.
- **Checks per account, not per token:**
  - the second source that confirms a big price change has to be a different account, so two browsers of one person don't count twice;
  - at most 3,000 products per account per 24 hours;
  - an extension can fill in a product's missing brand, size or links, but can't rename or resize a product. Only developer collectors overwrite. This closes the open item from milestone 2.
- **Help others** (opt-in, Mo's choice: at most 20 items per store per day):
  - `GET /api/tasks` hands an opted-in helper stale items: products someone confirmed, last priced at that store location more than 12 hours ago, oldest first. Each goes to one helper at a time for 12 hours. The 20-a-day cap is per account per store, enforced on the server.
  - The extension asks only after the shopper's own check (on demand, as the plan recommends): at most 5 items a round, one round an hour, and never the last 20 of the day's 60 requests. Those are kept for the shopper's own list. The request log marks these searches "for other shoppers".
  - Sending the price marks the task done.
- **Migrations run under an advisory lock** in one transaction, so two processes starting together (or parallel test files) don't race.
- **Not yet:** a store location per list (tasks use the helper's own location), and the server-side count of blocks across shoppers.
