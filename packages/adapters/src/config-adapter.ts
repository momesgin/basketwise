import type { Product, StoreInfo } from "@app/shared";
import { parseSearch, searchUrl, type StoreConfig } from "@app/store-config";
import type { ExtensionBridge } from "./bridge.ts";
import { StoreBlockedError, type StoreAdapter } from "./types.ts";

/**
 * One adapter for every store: the store's config says where to fetch and how
 * to read the answer. The extension runs the same interpreter, so a config that
 * works here works in the shopper's browser.
 *
 * With a bridge, the fetch runs in a normal tab of the store through the
 * Basketwise extension. Without one it's a plain fetch, which most stores now
 * refuse (Cloudflare or Akamai); that path is kept for tests and debugging.
 */
export class ConfigAdapter implements StoreAdapter {
  info: StoreInfo;

  constructor(
    readonly config: StoreConfig,
    storeId: string,
    locationName?: string,
    private bridge?: ExtensionBridge,
  ) {
    this.info = { id: config.store, name: config.name, locationId: storeId, locationName };
  }

  async search(query: string, opts: { limit?: number } = {}): Promise<Product[]> {
    const vars = { storeId: this.info.locationId, origin: this.config.origin, query, limit: opts.limit ?? 30 };
    const body = await this.fetchBody(searchUrl(this.config, vars));
    return parseSearch(this.config, body, vars);
  }

  private blocked(status: number, where: string): never {
    throw new StoreBlockedError(this.config.name, `HTTP ${status} ${where}`);
  }

  private async fetchBody(url: string): Promise<unknown> {
    const { kind } = this.config.search;
    const isBlocked = (s: number) => this.config.blockedStatuses.includes(s);
    if (this.bridge) {
      const r = await this.bridge.run({ kind, origin: this.config.origin, url });
      if (isBlocked(r.status)) this.blocked(r.status, "in the browser");
      if (!r.ok || r.body == null) {
        throw new Error(`${this.config.name} search failed in the browser: ${r.error ?? `HTTP ${r.status}`}`);
      }
      return r.body;
    }
    const res = await fetch(url, { headers: { accept: kind === "json" ? "application/json" : "text/html" } });
    if (isBlocked(res.status)) {
      const challenge = res.headers.get("cf-mitigated") === "challenge" ? " (Cloudflare bot check)" : "";
      this.blocked(res.status, `from a plain fetch${challenge}`);
    }
    if (!res.ok) throw new Error(`${this.config.name} search failed: HTTP ${res.status}`);
    if (kind === "json") return res.json();
    const m = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(await res.text());
    if (!m) throw new StoreBlockedError(this.config.name, "the page had no product data (bot check?)");
    return JSON.parse(m[1]!) as unknown;
  }

  async close(): Promise<void> {}
}
