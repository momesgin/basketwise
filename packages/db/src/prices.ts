import { createHash, randomBytes } from "node:crypto";
import type { Product, StoreId } from "@app/shared";
import { checkPrice, MAX_AGE_MS, type PriceCheck } from "./checks.ts";
import type { Sql } from "./index.ts";

/** A price older than this is shown as "may be out of date" and isn't counted in the cheapest basket. */
export const STALE_AFTER_MS = MAX_AGE_MS;

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** A new contributor with a bearer token. The token is shown once; only its hash is stored. */
export async function createContributor(
  sql: Sql,
  kind: "collector" | "extension",
  label: string,
): Promise<{ id: number; token: string }> {
  const token = `bw_${randomBytes(24).toString("base64url")}`;
  const [row] = await sql<{ id: number }[]>`
    INSERT INTO contributors (kind, label, token_hash) VALUES (${kind}, ${label}, ${hashToken(token)})
    RETURNING id`;
  return { id: Number(row!.id), token };
}

/** The contributor a bearer token belongs to, unless it's unknown or disabled. */
export async function contributorByToken(sql: Sql, token: string): Promise<{ id: number; label: string } | null> {
  const [row] = await sql<{ id: number; label: string }[]>`
    SELECT id, label FROM contributors WHERE token_hash = ${hashToken(token)} AND NOT disabled`;
  return row ? { id: Number(row.id), label: row.label } : null;
}

/** A contributor for code in the same process (the collector worker), with no token. */
export async function ensureContributor(sql: Sql, kind: "collector" | "extension", label: string): Promise<number> {
  const [row] = await sql<{ id: number }[]>`
    INSERT INTO contributors (kind, label) VALUES (${kind}, ${label})
    ON CONFLICT (label) DO UPDATE SET kind = EXCLUDED.kind
    RETURNING id`;
  return Number(row!.id);
}

async function upsertProduct(sql: Sql, p: Product): Promise<number> {
  const [row] = await sql<{ id: number }[]>`
    INSERT INTO products (store_id, store_product_id, name, brand, size_text, size_unit, size_total, size_count, upc, url, image_url, raw, updated_at)
    VALUES (${p.store}, ${p.storeProductId}, ${p.name}, ${p.brand}, ${p.sizeText}, ${p.size?.unit ?? null},
            ${p.size?.total ?? null}, ${p.size?.count ?? null}, ${p.upc}, ${p.url}, ${p.imageUrl}, ${sql.json((p.raw ?? null) as never)}, now())
    ON CONFLICT (store_id, store_product_id) DO UPDATE SET
      name = EXCLUDED.name, brand = EXCLUDED.brand, size_text = EXCLUDED.size_text, size_unit = EXCLUDED.size_unit,
      size_total = EXCLUDED.size_total, size_count = EXCLUDED.size_count, upc = COALESCE(EXCLUDED.upc, products.upc),
      url = EXCLUDED.url, image_url = EXCLUDED.image_url, raw = EXCLUDED.raw, updated_at = now()
    RETURNING id`;
  return Number(row!.id);
}

/** Save products (names, sizes, links) without prices. Returns ids keyed by "store:storeProductId". */
export async function upsertProducts(sql: Sql, products: Product[]): Promise<Map<string, number>> {
  const ids = new Map<string, number>();
  for (const p of products) ids.set(`${p.store}:${p.storeProductId}`, await upsertProduct(sql, p));
  return ids;
}

export interface ContributionResult {
  storeProductId: string;
  productId: number;
  check: PriceCheck;
}

/**
 * Record what a contributor saw at one store location. Every product is kept
 * (names and sizes help matching), but a price only enters the shared cache
 * when checkPrice accepts it. Returns product ids keyed by "store:storeProductId".
 */
export async function contributePrices(
  sql: Sql,
  contributorId: number,
  locationRowId: number,
  products: Product[],
  now = new Date(),
): Promise<{ ids: Map<string, number>; results: ContributionResult[] }> {
  const ids = new Map<string, number>();
  const results: ContributionResult[] = [];
  for (const p of products) {
    const productId = await upsertProduct(sql, p);
    ids.set(`${p.store}:${p.storeProductId}`, productId);
    const [last] = await sql<{ price: string }[]>`
      SELECT price FROM price_snapshots
      WHERE product_id = ${productId} AND store_location_id = ${locationRowId}
      ORDER BY fetched_at DESC LIMIT 1`;
    const held = await sql<{ contributor_id: number; price: string }[]>`
      SELECT contributor_id, price FROM contributions
      WHERE product_id = ${productId} AND store_location_id = ${locationRowId}
        AND status = 'held' AND received_at > ${new Date(now.getTime() - MAX_AGE_MS)}`;
    const check = checkPrice({
      price: p.price,
      fetchedAt: new Date(p.fetchedAt),
      now,
      contributorId,
      last: last ? Number(last.price) : null,
      held: held.map((h) => ({ contributorId: Number(h.contributor_id), price: Number(h.price) })),
    });
    const fetchedAt = Number.isNaN(Date.parse(p.fetchedAt)) ? now : new Date(p.fetchedAt);
    const [c] = await sql<{ id: number }[]>`
      INSERT INTO contributions (contributor_id, store_location_id, product_id, price, regular_price, unit_price_text, in_stock, fetched_at, status, reason)
      VALUES (${contributorId}, ${locationRowId}, ${productId}, ${Number.isFinite(p.price) ? p.price : 0}, ${p.regularPrice},
              ${p.unitPriceText}, ${p.inStock}, ${fetchedAt}, ${check.status}, ${check.reason ?? null})
      RETURNING id`;
    if (check.status === "accepted") {
      await sql`
        INSERT INTO price_snapshots (product_id, store_location_id, price, regular_price, unit_price_text, in_stock, fetched_at, contribution_id)
        VALUES (${productId}, ${locationRowId}, ${p.price}, ${p.regularPrice}, ${p.unitPriceText}, ${p.inStock}, ${fetchedAt}, ${c!.id})`;
    }
    results.push({ storeProductId: p.storeProductId, productId, check });
  }
  return { ids, results };
}

export interface CachedPrice {
  storeProductId: string;
  name: string;
  brand: string | null;
  sizeText: string | null;
  url: string | null;
  price: number;
  regularPrice: number | null;
  inStock: boolean | null;
  fetchedAt: string;
  /** Older than 48 hours: show it, flagged "may be out of date", but don't count it */
  stale: boolean;
}

/** The latest accepted price for each product at one store location. Products never priced are left out. */
export async function latestPrices(
  sql: Sql,
  store: StoreId,
  locationId: string,
  storeProductIds: string[],
  now = new Date(),
): Promise<CachedPrice[]> {
  if (storeProductIds.length === 0) return [];
  const rows = await sql<
    {
      store_product_id: string;
      name: string;
      brand: string | null;
      size_text: string | null;
      url: string | null;
      price: string;
      regular_price: string | null;
      in_stock: boolean | null;
      fetched_at: Date;
    }[]
  >`
    SELECT DISTINCT ON (p.id) p.store_product_id, p.name, p.brand, p.size_text, p.url,
           s.price, s.regular_price, s.in_stock, s.fetched_at
    FROM products p
    JOIN price_snapshots s ON s.product_id = p.id
    JOIN store_locations l ON l.id = s.store_location_id
    WHERE p.store_id = ${store} AND l.store_id = ${store} AND l.location_id = ${locationId}
      AND p.store_product_id = ANY(${storeProductIds})
    ORDER BY p.id, s.fetched_at DESC`;
  return rows.map((r) => ({
    storeProductId: r.store_product_id,
    name: r.name,
    brand: r.brand,
    sizeText: r.size_text,
    url: r.url,
    price: Number(r.price),
    regularPrice: r.regular_price == null ? null : Number(r.regular_price),
    inStock: r.in_stock,
    fetchedAt: r.fetched_at.toISOString(),
    stale: now.getTime() - r.fetched_at.getTime() > STALE_AFTER_MS,
  }));
}
