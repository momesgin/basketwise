import { parseSize, type Product, type StoreInfo } from "@app/shared";
import type { ExtensionBridge } from "./bridge.ts";
import { StoreBlockedError, type StoreAdapter } from "./types.ts";

/**
 * Save-On-Foods. Its website calls a public JSON "storefront gateway" per store,
 * The gateway now sits behind a Cloudflare bot check, so by default the fetch
 * runs inside a saveonfoods.com tab through the Chrome extension (bridge).
 * Without a bridge it falls back to a plain fetch, which may get HTTP 403.
 *   GET https://storefrontgateway.saveonfoods.com/api/stores/{storeId}/search?q=...&take=N
 */
const BASE = "https://storefrontgateway.saveonfoods.com/api";

/** The fields we read from a Save-On search item (the response has many more). */
export interface SaveOnItem {
  productId: string;
  sku?: string;
  name: string;
  brand?: string | null;
  priceNumeric: number;
  wasPriceNumeric?: number | null;
  pricePerUnit?: string | null;
  unitOfSize?: { abbreviation?: string; size?: number } | null;
  available?: boolean;
  isValid?: boolean;
  image?: { default?: string } | null;
  priceSource?: string;
  defaultCategory?: { category?: string }[] | null;
}

function saveOnProductUrl(storeId: string, it: SaveOnItem): string {
  const slug = it.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `https://www.saveonfoods.com/sm/delivery/rsid/${storeId}/product/${slug}-id-${it.productId}`;
}

export function saveOnItemToProduct(
  it: SaveOnItem,
  storeId: string,
  fetchedAt = new Date().toISOString(),
): Product {
  const sizeText =
    it.unitOfSize?.size != null && it.unitOfSize.abbreviation
      ? `${it.unitOfSize.size} ${it.unitOfSize.abbreviation}`
      : null;
  // Save-On names look like "LAVAZZA - Qualita Rossa"; brand is separate.
  const name = it.name.replace(/\s+-\s+/, " ").trim();
  const onSale = it.wasPriceNumeric != null && it.wasPriceNumeric > it.priceNumeric;
  // productId is a zero-padded 14-digit GTIN; trimmed it's the UPC/EAN on the package.
  const upc = /^\d{8,14}$/.test(it.productId) ? it.productId.replace(/^0+(?=\d{8,})/, "") : null;
  return {
    store: "saveon",
    storeProductId: it.productId,
    name,
    brand: it.brand ?? null,
    sizeText,
    size: parseSize(sizeText) ?? parseSize(it.name),
    category: it.defaultCategory?.[0]?.category ?? null,
    price: it.priceNumeric,
    regularPrice: onSale ? it.wasPriceNumeric! : null,
    unitPriceText: it.pricePerUnit ?? null,
    upc,
    inStock: it.available ?? null,
    sponsored: false,
    url: saveOnProductUrl(storeId, it),
    imageUrl: it.image?.default ?? null,
    fetchedAt,
    raw: it,
  };
}

export class SaveOnAdapter implements StoreAdapter {
  info: StoreInfo;

  constructor(
    storeId: string,
    locationName?: string,
    private bridge?: ExtensionBridge,
  ) {
    this.info = { id: "saveon", name: "Save-On-Foods", locationId: storeId, locationName };
  }

  private async getJson(url: string): Promise<{ items?: SaveOnItem[] }> {
    if (this.bridge) {
      const r = await this.bridge.run({ kind: "json", origin: "https://www.saveonfoods.com", url });
      if (r.status === 403 || r.status === 429) throw new StoreBlockedError("Save-On", `HTTP ${r.status} in the browser`);
      if (!r.ok) throw new Error(`Save-On search failed in the browser: ${r.error ?? `HTTP ${r.status}`}`);
      return r.body as { items?: SaveOnItem[] };
    }
    const res = await fetch(url, { headers: { accept: "application/json" } });
    if (res.status === 403 || res.status === 429) {
      const challenge = res.headers.get("cf-mitigated") === "challenge" ? " (Cloudflare bot check)" : "";
      throw new StoreBlockedError("Save-On", `HTTP ${res.status}${challenge}`);
    }
    if (!res.ok) throw new Error(`Save-On search failed: HTTP ${res.status}`);
    return (await res.json()) as { items?: SaveOnItem[] };
  }

  async search(query: string, opts: { limit?: number } = {}): Promise<Product[]> {
    const url = `${BASE}/stores/${this.info.locationId}/search?q=${encodeURIComponent(query)}&take=${opts.limit ?? 30}`;
    const body = await this.getJson(url);
    const fetchedAt = new Date().toISOString();
    return (body.items ?? [])
      .filter((it) => it.isValid !== false)
      .map((it) => saveOnItemToProduct(it, this.info.locationId, fetchedAt));
  }

  async close(): Promise<void> {}
}
