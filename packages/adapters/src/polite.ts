import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { APP_SLUG, type Product, type StoreInfo } from "@app/shared";
import { StoreBlockedError, type StoreAdapter } from "./types.ts";

/**
 * Wraps a store adapter so we ask each store as little and as slowly as we can:
 *  - results are cached on disk (default 24 h), so re-running a list doesn't search again;
 *  - searches to one store are spaced at least `minIntervalMs` apart, with a little jitter.
 *
 *  - once a store blocks us, every search to that platform is paused for
 *    `blockCooldownMs` (default 12 h), and the pause survives restarts.
 *
 * Superstore started answering HTTP 403 after ~25 searches in 20 minutes, and
 * then blocked the whole site for that network in ordinary Chrome too. So its
 * default spacing is much longer than Save-On's, and we stop at the first 403
 * instead of retrying into a longer ban.
 */
export interface PoliteOptions {
  minIntervalMs: number;
  cacheTtlMs?: number;
  cacheFile?: string;
  blockCooldownMs?: number;
}

type CacheEntry = { at: number; products: Product[] };
type CacheFile = Record<string, CacheEntry> & { _blocked?: Record<string, { until: number; reason: string }> };

/** Superstore and Loblaws share one PC Express platform and bot defence, so a block on one pauses both. */
export function blockGroup(storeId: string): string {
  return storeId === "superstore" || storeId === "loblaws" ? "pcexpress" : storeId;
}

const DEFAULT_CACHE = join(homedir(), ".cache", APP_SLUG, "search-cache.json");

// One cache file shared by every adapter in the process, written after each change.
let cache: CacheFile | null = null;
let cachePath = DEFAULT_CACHE;
let writing: Promise<void> = Promise.resolve();

async function loadCache(path: string): Promise<CacheFile> {
  if (cache && cachePath === path) return cache;
  cachePath = path;
  cache = await readFile(path, "utf8")
    .then((s) => JSON.parse(s) as CacheFile)
    .catch(() => ({}));
  return cache;
}

function saveCache(): Promise<void> {
  const snapshot = JSON.stringify(cache ?? {});
  writing = writing.then(async () => {
    await mkdir(dirname(cachePath), { recursive: true });
    await writeFile(cachePath, snapshot);
  });
  return writing;
}

export class PoliteAdapter implements StoreAdapter {
  info: StoreInfo;
  private last = 0;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    private inner: StoreAdapter,
    private opts: PoliteOptions,
  ) {
    this.info = inner.info;
  }

  async search(query: string, o: { limit?: number } = {}): Promise<Product[]> {
    const ttl = this.opts.cacheTtlMs ?? 24 * 3600_000;
    const key = `${this.info.id}:${this.info.locationId}:${query.toLowerCase()}:${o.limit ?? ""}`;
    const c = await loadCache(this.opts.cacheFile ?? DEFAULT_CACHE);
    const hit = c[key];
    if (ttl > 0 && hit && Date.now() - hit.at < ttl) return hit.products;

    const group = blockGroup(this.info.id);
    const checkBlock = () => {
      const block = c._blocked?.[group];
      if (block && block.until > Date.now()) {
        const until = new Date(block.until).toLocaleString();
        throw new StoreBlockedError(this.info.name, `searches paused until ${until} after: ${block.reason}`);
      }
    };
    checkBlock();

    // Serialise searches to this store and keep them spaced out.
    const run = this.chain.then(async () => {
      checkBlock(); // a search queued behind the one that got blocked
      const wait = this.last + this.opts.minIntervalMs * (0.8 + Math.random() * 0.4) - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      try {
        return await this.inner.search(query, o);
      } finally {
        this.last = Date.now();
      }
    });
    this.chain = run.catch(() => {});
    let products: Product[];
    try {
      products = await run;
    } catch (e) {
      if (e instanceof StoreBlockedError) {
        const until = Date.now() + (this.opts.blockCooldownMs ?? 12 * 3600_000);
        c._blocked = { ...c._blocked, [group]: { until, reason: e.message } };
        await saveCache();
      }
      throw e;
    }
    c[key] = { at: Date.now(), products };
    await saveCache();
    return products;
  }

  close(): Promise<void> {
    return this.inner.close();
  }
}
