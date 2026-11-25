/**
 * Run a grocery list through the matcher at every configured store and write a
 * report. This is how we check the matcher against Mo's test list.
 *
 *   pnpm try-list                       # data/test-list.json, stores from STORES
 *   pnpm try-list --stores saveon       # one store
 *   pnpm try-list --only lavazza,a2milk # some items
 *   JUDGE=none pnpm try-list            # no LLM, rules only
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createAdapters, SUPPORTED_STORES } from "@app/adapters";
import { createJudge, matchItemAtStore } from "@app/matcher";
import { resolveLocation, type ListItem, type MatchResult, type StoreId } from "@app/shared";
import { renderMarkdown, type StoreError, type TryListRun } from "../report.ts";
import { openTransport } from "../transport.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");

const { values } = parseArgs({
  options: {
    list: { type: "string", default: join(ROOT, "data/test-list.json") },
    stores: { type: "string", default: process.env.STORES ?? "saveon,superstore" },
    only: { type: "string" },
    out: { type: "string", default: join(ROOT, "reports") },
    headed: { type: "boolean", default: false },
    "no-cache": { type: "boolean", default: false },
  },
});

const stores = values.stores!.split(",").map((s) => s.trim()) as StoreId[];
for (const s of stores) {
  if (!SUPPORTED_STORES.includes(s)) throw new Error(`Unknown store "${s}". Supported: ${SUPPORTED_STORES.join(", ")}`);
}
const list = JSON.parse(await readFile(values.list!, "utf8")) as { items: ListItem[] };
const only = values.only?.split(",");
const items = only ? list.items.filter((i) => only.includes(i.id)) : list.items;

const location = resolveLocation();
const judge = createJudge();
const transport = await openTransport({ headed: values.headed });
const adapters = createAdapters(stores, location, { ...transport.adapterOpts, noCache: values["no-cache"] });

const run: TryListRun = {
  startedAt: new Date().toISOString(),
  finishedAt: "",
  location: location.name,
  judge: judge.name,
  stores: adapters.map((a) => ({ id: a.info.id, name: a.info.name, locationName: a.info.locationName })),
  results: [],
  errors: [],
};

console.log(`Checking ${items.length} items at ${adapters.map((a) => a.info.name).join(", ")} (${location.name}), judge ${judge.name}\n`);

// Stores run in parallel; items within a store run one at a time to stay polite.
await Promise.all(
  adapters.map(async (adapter) => {
    try {
      for (const item of items) {
        try {
          const r: MatchResult = await matchItemAtStore(item, adapter, judge);
          run.results.push(r);
          const first = r.matches[0] ?? r.alternatives[0];
          console.log(`${adapter.info.name.padEnd(26)} ${item.id.padEnd(11)} ${r.verdict.padEnd(12)} ${first ? `${first.name} $${first.price.toFixed(2)}` : ""}`);
        } catch (e) {
          const err: StoreError = { store: adapter.info.id, itemId: item.id, message: (e as Error).message };
          run.errors.push(err);
          console.log(`${adapter.info.name.padEnd(26)} ${item.id.padEnd(11)} ERROR        ${err.message.split("\n")[0]}`);
        }
      }
    } finally {
      await adapter.close();
    }
  }),
);

await transport.close();
run.finishedAt = new Date().toISOString();
await mkdir(values.out!, { recursive: true });
const stamp = run.startedAt.replace(/[:.]/g, "-").slice(0, 19);
const md = join(values.out!, `try-list-${stamp}.md`);
await writeFile(md, renderMarkdown(run));
await writeFile(join(values.out!, `try-list-${stamp}.json`), JSON.stringify(run, null, 2));
console.log(`\nReport: ${md}`);
