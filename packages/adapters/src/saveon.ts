import { parseSize, type Product, type StoreInfo } from "@app/shared";
import { StoreBlockedError, type StoreAdapter } from "./types.ts";

/**
 * Save-On-Foods. Its website calls a public JSON "storefront gateway" per store,
 * so a plain HTTPS fetch works; no browser or login needed.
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

  constructor(storeId: string, locationName?: string) {
    this.info = { id: "saveon", name: "Save-On-Foods", locationId: storeId, locationName };
  }

  async search(query: string, opts: { limit?: number } = {}): Promise<Product[]> {
    const url = `${BASE}/stores/${this.info.locationId}/search?q=${encodeURIComponent(query)}&take=${opts.limit ?? 30}`;
    const res = await fetch(url, { headers: { accept: "application/json" } });
    if (res.status === 403 || res.status === 429) {
      throw new StoreBlockedError("Save-On", `HTTP ${res.status}`);
    }
    if (!res.ok) throw new Error(`Save-On search failed: HTTP ${res.status}`);
    const body = (await res.json()) as { items?: SaveOnItem[] };
    const fetchedAt = new Date().toISOString();
    return (body.items ?? [])
      .filter((it) => it.isValid !== false)
      .map((it) => saveOnItemToProduct(it, this.info.locationId, fetchedAt));
  }

  async close(): Promise<void> {}
}
