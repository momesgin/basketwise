import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { APP_SLUG, type Product, type StoreInfo } from "@app/shared";
import type { StoreAdapter } from "./types.ts";

/**
 * Wraps a store adapter so we ask each store as little and as slowly as we can:
 *  - results are cached on disk (default 24 h), so re-running a list doesn't search again;
 *  - searches to one store are spaced at least `minIntervalMs` apart, with a little jitter.
 *
 * Superstore started answering HTTP 403 after ~25 searches in 20 minutes, so its
 * default spacing is much longer than Save-On's.
 */
export interface PoliteOptions {
  minIntervalMs: number;
  cacheTtlMs?: number;
  cacheFile?: string;
}

type CacheEntry = { at: number; products: Product[] };
type CacheFile = Record<string, CacheEntry>;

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

    // Serialise searches to this store and keep them spaced out.
    const run = this.chain.then(async () => {
      const wait = this.last + this.opts.minIntervalMs * (0.8 + Math.random() * 0.4) - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      try {
        return await this.inner.search(query, o);
      } finally {
        this.last = Date.now();
      }
    });
    this.chain = run.catch(() => {});
    const products = await run;
    c[key] = { at: Date.now(), products };
    await saveCache();
    return products;
  }

  close(): Promise<void> {
    return this.inner.close();
  }
}
