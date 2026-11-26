/**
 * The collector worker. Runs where store sites answer normally (your Mac), takes
 * "match-item" jobs from the Postgres queue (pg-boss, no Redis), searches each
 * store, asks the judge, and saves the products and the proposal. Prices go into
 * the shared cache as contributions from "local collector", checked like any other.
 * It never confirms a match: only the user does that, through the API.
 *
 *   pnpm collector
 */
import { createAdapters } from "@app/adapters";
import { connect, contributePrices, createUserItem, ensureContributor, saveMatch, upsertStoreLocation } from "@app/db";
import { createJudge, matchItemAtStore } from "@app/matcher";
import { resolveLocation, type ListItem, type MatchResult, type Product, type StoreId } from "@app/shared";
import { PgBoss } from "pg-boss";
import { openTransport } from "./transport.ts";

export const MATCH_QUEUE = "match-item";

export interface MatchJob {
  text: string;
  brand?: string;
  notes?: string;
  stores?: StoreId[];
  /** The signed-in account that asked (set by the API) */
  userId?: number;
}

const url = process.env.DATABASE_URL ?? "postgres://app:app@localhost:5433/groceries";
const sql = connect(url);
const boss = new PgBoss(url);
boss.on("error", (e) => console.error("queue error:", e));
await boss.start();
await boss.createQueue(MATCH_QUEUE);

const location = resolveLocation();
const contributorId = await ensureContributor(sql, "collector", "local collector");
const judge = createJudge();
const defaultStores = (process.env.STORES ?? "saveon,superstore").split(",") as StoreId[];
// One set of adapters for the worker's lifetime, so the browser profile stays warm.
const transport = await openTransport();
const adapters = createAdapters(defaultStores, location, transport.adapterOpts);

type SlimProduct = Omit<Product, "raw"> & { id: number };
type SlimResult = Omit<MatchResult, "matches" | "alternatives"> & { matches: SlimProduct[]; alternatives: SlimProduct[] };

await boss.work<MatchJob, { userItemId: number; results: SlimResult[] }>(MATCH_QUEUE, async ([job]) => {
  const data = job!.data;
  const userItemId = await createUserItem(sql, data, data.userId ?? null);
  const item: ListItem = { id: String(userItemId), text: data.text, brand: data.brand, notes: data.notes };
  const wanted = data.stores ?? defaultStores;
  const results: SlimResult[] = [];
  for (const adapter of adapters.filter((a) => wanted.includes(a.info.id))) {
    const r = await matchItemAtStore(item, adapter, judge);
    const locId = await upsertStoreLocation(sql, adapter.info, location.postalCode);
    const { ids } = await contributePrices(sql, contributorId, locId, [...r.matches, ...r.alternatives]);
    await saveMatch(sql, userItemId, r, ids);
    // Raw store payloads stay in the database; the job output carries product ids for confirming.
    const slim = (p: Product): SlimProduct => {
      const { raw: _raw, ...rest } = p;
      return { ...rest, id: ids.get(`${p.store}:${p.storeProductId}`)! };
    };
    results.push({ ...r, matches: r.matches.map(slim), alternatives: r.alternatives.map(slim) });
    console.log(`${adapter.info.name}: "${item.text}" -> ${r.verdict}`);
  }
  return { userItemId, results };
});

console.log(`collector ready: ${adapters.map((a) => a.info.name).join(", ")} near ${location.name}, judge ${judge.name}`);

const shutdown = async () => {
  await boss.stop();
  await Promise.all(adapters.map((a) => a.close()));
  await transport.close();
  await sql.end();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
