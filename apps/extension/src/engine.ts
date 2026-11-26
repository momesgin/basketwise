import type { Product, StoreId } from "@app/shared";
import { parseSearch, searchUrl } from "@app/store-config";
import { loadConfigs } from "./configs.ts";
import { decide, record } from "./limits.ts";
import { addLog, getSettings, getStoreState, setStoreState } from "./storage.ts";
import { fetchInStoreTab } from "./store-tab.ts";

/** What the web app and the API get: no raw store record, no parsed size (the server parses sizes itself). */
export type ProductOut = Omit<Product, "raw" | "size" | "store">;

export interface SearchOutcome {
  ok: boolean;
  products?: ProductOut[];
  contributed?: { accepted: number; held: number; rejected: number } | null;
  error?: string;
  blocked?: boolean;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// One request at a time per store, across every caller.
const chains = new Map<string, Promise<unknown>>();
function serial<T>(store: string, fn: () => Promise<T>): Promise<T> {
  const run = (chains.get(store) ?? Promise.resolve()).then(fn, fn);
  chains.set(store, run.catch(() => {}));
  return run;
}

export function search(store: StoreId, storeId: string, query: string, limit = 24): Promise<SearchOutcome> {
  return serial(store, async () => {
    const settings = await getSettings();
    const cfg = (await loadConfigs(settings.apiBase))[store];
    if (!cfg) return { ok: false, error: `no config for ${store}` };

    // Wait our turn, or refuse when paused or over today's limit.
    for (;;) {
      const d = decide(await getStoreState(store), cfg.minIntervalMs, Date.now());
      if (d.kind === "go") break;
      if (d.kind === "refuse") {
        await addLog({ store, what: query, outcome: `skipped: ${d.reason}` });
        return { ok: false, error: d.reason, blocked: true };
      }
      await sleep(d.ms);
    }

    const vars = { storeId, origin: cfg.origin, query, limit };
    const r = await fetchInStoreTab(cfg.search.kind, cfg.origin, searchUrl(cfg, vars));
    const blocked = cfg.blockedStatuses.includes(r.status);
    await setStoreState(store, record(await getStoreState(store), blocked, Date.now()));
    if (!r.ok) {
      await addLog({ store, what: query, outcome: blocked ? `refused (HTTP ${r.status}), pausing this store` : `failed: ${r.error}` });
      return { ok: false, error: r.error, blocked };
    }

    const products: ProductOut[] = parseSearch(cfg, r.body, vars).map(({ raw: _r, size: _s, store: _st, ...p }) => p);
    const contributed = await contribute(settings.apiBase, settings.token, store, storeId, products);
    await addLog({
      store,
      what: query,
      outcome: `${products.length} products${contributed ? `, shared ${contributed.accepted} prices` : ""}`,
    });
    return { ok: true, products, contributed };
  });
}

/** Send what the store showed to the shared cache. Only with a token: sharing is the shopper's choice. */
async function contribute(apiBase: string, token: string, store: StoreId, locationId: string, products: ProductOut[]) {
  if (!token || products.length === 0) return null;
  try {
    const res = await fetch(`${apiBase}/api/prices`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ store, locationId, products: products.slice(0, 100) }),
    });
    if (!res.ok) return null;
    return (await res.json()) as { accepted: number; held: number; rejected: number };
  } catch {
    return null;
  }
}
