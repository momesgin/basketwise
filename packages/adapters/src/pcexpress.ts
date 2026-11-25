import { homedir } from "node:os";
import { join } from "node:path";
import { parseSize, APP_SLUG, type Product, type StoreId, type StoreInfo } from "@app/shared";
import type { ExtensionBridge } from "./bridge.ts";
import { StoreBlockedError, type StoreAdapter } from "./types.ts";

/**
 * PC Express sites (Real Canadian Superstore, Loblaws, No Frills...). The
 * search page embeds its product data in a __NEXT_DATA__ script, but the site
 * sits behind bot protection: plain HTTP clients get a challenge page, and
 * automated browsers (Playwright, even headed) get "Access Denied". So by
 * default the page is fetched inside a normal tab of the user's own Chrome
 * through the Basketwise extension (bridge), and we read the data the page
 * already contains. Without a bridge, Playwright is used (likely blocked).
 *
 * We do not solve CAPTCHAs or hide automation. If the site shows a challenge
 * we can't pass as a normal browser, we report the store as blocked.
 */

export interface PcxSite {
  store: StoreId;
  name: string;
  origin: string;
}

export const PCX_SITES = {
  superstore: { store: "superstore", name: "Real Canadian Superstore", origin: "https://www.realcanadiansuperstore.ca" },
  loblaws: { store: "loblaws", name: "Loblaws", origin: "https://www.loblaws.ca" },
} satisfies Record<string, PcxSite>;

/** The fields we read from a PC Express product tile. */
export interface PcxTile {
  productId: string;
  brand?: string | null;
  title: string;
  packageSizing?: string | null;
  pricing?: { price?: string | null; wasPrice?: string | null; memberOnlyPrice?: string | null } | null;
  inventoryIndicator?: { indicatorId?: string; text?: string } | null;
  link?: string | null;
  isSponsored?: boolean;
  productImage?: { thumbnailUrl?: string; smallUrl?: string }[] | null;
}

function money(s: string | null | undefined): number | null {
  if (s == null) return null;
  const n = Number(String(s).replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function pcxTileToProduct(site: PcxSite, t: PcxTile, fetchedAt = new Date().toISOString()): Product | null {
  const price = money(t.pricing?.price);
  if (price == null) return null;
  const was = money(t.pricing?.wasPrice);
  // "260 g, $1.73/100g" -> size "260 g", unit price "$1.73/100g"
  const [sizeText, ...rest] = (t.packageSizing ?? "").split(",").map((s) => s.trim());
  const name = [t.brand, t.title].filter(Boolean).join(" ");
  const inv = t.inventoryIndicator?.indicatorId ?? t.inventoryIndicator?.text ?? null;
  return {
    store: site.store,
    storeProductId: t.productId,
    name,
    brand: t.brand ?? null,
    sizeText: sizeText || null,
    size: parseSize(sizeText) ?? parseSize(t.title),
    category: null,
    price,
    regularPrice: was != null && was > price ? was : null,
    unitPriceText: rest.join(", ") || null,
    upc: null,
    inStock: inv == null ? null : !/out/i.test(inv),
    sponsored: t.isSponsored === true,
    url: t.link ? new URL(t.link, site.origin).toString() : null,
    imageUrl: t.productImage?.[0]?.smallUrl ?? t.productImage?.[0]?.thumbnailUrl ?? null,
    fetchedAt,
    raw: t,
  };
}

/** Pull every product tile out of a search page's __NEXT_DATA__ JSON. */
export function tilesFromNextData(nextData: unknown): PcxTile[] {
  const out: PcxTile[] = [];
  const seen = new Set<string>();
  const walk = (o: unknown) => {
    if (Array.isArray(o)) return o.forEach(walk);
    if (!o || typeof o !== "object") return;
    for (const [k, v] of Object.entries(o)) {
      if (k === "productTiles" && Array.isArray(v)) {
        for (const t of v as PcxTile[]) {
          if (t?.productId && !seen.has(t.productId)) {
            seen.add(t.productId);
            out.push(t);
          }
        }
      } else {
        walk(v);
      }
    }
  };
  walk(nextData);
  return out;
}

type Browser = import("playwright").BrowserContext;

export interface PcxOptions {
  bridge?: ExtensionBridge;
  headless?: boolean;
  /** Where the browser profile lives so cookies survive between runs */
  profileDir?: string;
}

export class PcExpressAdapter implements StoreAdapter {
  info: StoreInfo;
  private ctx: Browser | null = null;

  constructor(
    private site: PcxSite,
    storeId: string,
    locationName?: string,
    private opts: PcxOptions = {},
  ) {
    this.info = { id: site.store, name: site.name, locationId: storeId, locationName };
  }

  private async context(): Promise<Browser> {
    if (this.ctx) return this.ctx;
    const { chromium } = await import("playwright");
    const userDataDir =
      this.opts.profileDir ?? join(homedir(), ".cache", APP_SLUG, `browser-${this.site.store}`);
    const launch = (channel?: string) =>
      chromium.launchPersistentContext(userDataDir, {
        headless: this.opts.headless ?? true,
        channel,
        locale: "en-CA",
        timezoneId: "America/Vancouver",
        viewport: { width: 1280, height: 900 },
      });
    // Prefer the user's installed Chrome; fall back to Playwright's Chromium.
    this.ctx = await launch("chrome").catch(() => launch());
    return this.ctx;
  }

  async search(query: string, opts: { limit?: number } = {}): Promise<Product[]> {
    const url = `${this.site.origin}/en/search?search-bar=${encodeURIComponent(query)}&storeId=${this.info.locationId}`;
    const nextData = this.opts.bridge ? await this.viaBridge(this.opts.bridge, url) : await this.viaPlaywright(url);
    const fetchedAt = new Date().toISOString();
    return tilesFromNextData(nextData)
      .map((t) => pcxTileToProduct(this.site, t, fetchedAt))
      .filter((p): p is Product => p !== null)
      .slice(0, opts.limit ?? 30);
  }

  private async viaBridge(bridge: ExtensionBridge, url: string): Promise<unknown> {
    const r = await bridge.run({ kind: "next-data", origin: this.site.origin, url });
    if (r.status === 403 || r.status === 429) throw new StoreBlockedError(this.site.name, `HTTP ${r.status} in the browser`);
    if (!r.ok || r.body == null) {
      throw new Error(`${this.site.name} search failed in the browser: ${r.error ?? `HTTP ${r.status}`}`);
    }
    return r.body;
  }

  private async viaPlaywright(url: string): Promise<unknown> {
    const ctx = await this.context();
    const page = ctx.pages()[0] ?? (await ctx.newPage());
    const res = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 });
    // An edge "Access Denied" is a refusal, not a challenge to wait out: say so at once.
    if (res && (res.status() === 403 || res.status() === 429)) {
      const title = await page.title().catch(() => "");
      throw new StoreBlockedError(this.site.name, `HTTP ${res.status()}${title ? ` (${title})` : ""}`);
    }
    // The first visit may run the site's bot check, which reloads into the real page.
    const raw = await page
      .waitForSelector("#__NEXT_DATA__", { state: "attached", timeout: 30_000 })
      .then(() => page.textContent("#__NEXT_DATA__"))
      .catch(() => null);
    if (!raw) {
      throw new StoreBlockedError(this.site.name, "the search page never loaded its product data (bot check?)");
    }
    return JSON.parse(raw) as unknown;
  }

  async close(): Promise<void> {
    await this.ctx?.close().catch(() => {});
    this.ctx = null;
  }
}
