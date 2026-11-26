import { createHash, randomBytes } from "node:crypto";
import type { Product, StoreId } from "@app/shared";
import { checkPrice, MAX_AGE_MS, type PriceCheck } from "./checks.ts";
import type { Sql } from "./index.ts";

/** A price older than this is shown as "may be out of date" and isn't counted in the cheapest basket. */
export const STALE_AFTER_MS = MAX_AGE_MS;

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export interface Contributor {
  id: number;
  label: string;
  kind: "collector" | "extension";
  /** The account an extension is linked to; null for developer collectors */
  userId: number | null;
}

/** Most products one account (or collector) may send in 24 hours. Far above what the extension's limits allow. */
export const CONTRIBUTIONS_PER_DAY = 3000;

/** A new contributor with a bearer token. The token is shown once; only its hash is stored. */
export async function createContributor(
  sql: Sql,
  kind: "collector" | "extension",
  label: string,
  userId: number | null = null,
): Promise<{ id: number; token: string }> {
  const token = `bw_${randomBytes(24).toString("base64url")}`;
  const [row] = await sql<{ id: number }[]>`
    INSERT INTO contributors (kind, label, token_hash, user_id) VALUES (${kind}, ${label}, ${hashToken(token)}, ${userId})
    RETURNING id`;
  return { id: Number(row!.id), token };
}

/** The contributor a bearer token belongs to, unless it, or its account, is unknown or disabled. */
export async function contributorByToken(sql: Sql, token: string): Promise<Contributor | null> {
  const [row] = await sql<{ id: number; label: string; kind: Contributor["kind"]; user_id: number | null }[]>`
    UPDATE contributors c SET last_used_at = now()
    WHERE c.token_hash = ${hashToken(token)} AND NOT c.disabled
      AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = c.user_id AND u.disabled)
    RETURNING c.id, c.label, c.kind, c.user_id`;
  return row ? { id: Number(row.id), label: row.label, kind: row.kind, userId: row.user_id == null ? null : Number(row.user_id) } : null;
}

/** A contributor for code in the same process (the collector worker), with no token. */
export async function ensureContributor(sql: Sql, kind: "collector" | "extension", label: string): Promise<number> {
  const [row] = await sql<{ id: number }[]>`
    INSERT INTO contributors (kind, label) VALUES (${kind}, ${label})
    ON CONFLICT (label) DO UPDATE SET kind = EXCLUDED.kind
    RETURNING id`;
  return Number(row!.id);
}

/** One source per account, so two extensions of one person can't confirm each other's prices. */
const SOURCE_SQL = (sql: Sql) => sql`COALESCE('user:' || c.user_id, 'contributor:' || c.id)`;

/**
 * Save a product's name, size and links. With overwrite (developer collectors), what the
 * store showed replaces what we had. Without it (shoppers' extensions), it only fills in
 * what's missing, so one contributor can't rename or resize a product for everyone.
 */
async function upsertProduct(sql: Sql, p: Product, overwrite: boolean): Promise<number> {
  const raw = sql.json((p.raw ?? null) as never);
  const [row] = overwrite
    ? await sql<{ id: number }[]>`
    INSERT INTO products (store_id, store_product_id, name, brand, size_text, size_unit, size_total, size_count, upc, url, image_url, raw, updated_at)
    VALUES (${p.store}, ${p.storeProductId}, ${p.name}, ${p.brand}, ${p.sizeText}, ${p.size?.unit ?? null},
            ${p.size?.total ?? null}, ${p.size?.count ?? null}, ${p.upc}, ${p.url}, ${p.imageUrl}, ${raw}, now())
    ON CONFLICT (store_id, store_product_id) DO UPDATE SET
      name = EXCLUDED.name, brand = EXCLUDED.brand, size_text = EXCLUDED.size_text, size_unit = EXCLUDED.size_unit,
      size_total = EXCLUDED.size_total, size_count = EXCLUDED.size_count, upc = COALESCE(EXCLUDED.upc, products.upc),
      url = EXCLUDED.url, image_url = EXCLUDED.image_url, raw = EXCLUDED.raw, updated_at = now()
    RETURNING id`
    : await sql<{ id: number }[]>`
    INSERT INTO products (store_id, store_product_id, name, brand, size_text, size_unit, size_total, size_count, upc, url, image_url, raw, updated_at)
    VALUES (${p.store}, ${p.storeProductId}, ${p.name}, ${p.brand}, ${p.sizeText}, ${p.size?.unit ?? null},
            ${p.size?.total ?? null}, ${p.size?.count ?? null}, ${p.upc}, ${p.url}, ${p.imageUrl}, ${raw}, now())
    ON CONFLICT (store_id, store_product_id) DO UPDATE SET
      brand = COALESCE(products.brand, EXCLUDED.brand), size_text = COALESCE(products.size_text, EXCLUDED.size_text),
      size_unit = COALESCE(products.size_unit, EXCLUDED.size_unit), size_total = COALESCE(products.size_total, EXCLUDED.size_total),
      size_count = COALESCE(products.size_count, EXCLUDED.size_count), upc = COALESCE(products.upc, EXCLUDED.upc),
      url = COALESCE(products.url, EXCLUDED.url), image_url = COALESCE(products.image_url, EXCLUDED.image_url)
    RETURNING id`;
  return Number(row!.id);
}

/** Save products (names, sizes, links) without prices. Returns ids keyed by "store:storeProductId". */
export async function upsertProducts(
  sql: Sql,
  products: Product[],
  { overwrite = false }: { overwrite?: boolean } = {},
): Promise<Map<string, number>> {
  const ids = new Map<string, number>();
  for (const p of products) ids.set(`${p.store}:${p.storeProductId}`, await upsertProduct(sql, p, overwrite));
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
 * when checkPrice accepts it. Developer collectors may update product names and
 * sizes; extensions only fill in what's missing. Returns product ids keyed by
 * "store:storeProductId".
 */
export async function contributePrices(
  sql: Sql,
  contributorId: number,
  locationRowId: number,
  products: Product[],
  now = new Date(),
): Promise<{ ids: Map<string, number>; results: ContributionResult[] }> {
  const [who] = await sql<{ source: string; kind: string; user_id: number | null }[]>`
    SELECT ${SOURCE_SQL(sql)} AS source, c.kind, c.user_id FROM contributors c WHERE c.id = ${contributorId}`;
  if (!who) throw new Error(`no contributor ${contributorId}`);
  const overwrite = who.kind === "collector";
  const [{ n: sentToday } = { n: 0 }] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM contributions k JOIN contributors c ON c.id = k.contributor_id
    WHERE ${who.user_id == null ? sql`c.id = ${contributorId}` : sql`c.user_id = ${who.user_id}`}
      AND k.received_at > ${new Date(now.getTime() - 24 * 3600_000)}`;
  let budget = CONTRIBUTIONS_PER_DAY - sentToday;

  const ids = new Map<string, number>();
  const results: ContributionResult[] = [];
  for (const p of products) {
    const productId = await upsertProduct(sql, p, overwrite);
    ids.set(`${p.store}:${p.storeProductId}`, productId);
    if (budget <= 0) {
      results.push({ storeProductId: p.storeProductId, productId, check: { status: "rejected", reason: "over today's contribution limit" } });
      continue;
    }
    budget--;
    const [last] = await sql<{ price: string }[]>`
      SELECT price FROM price_snapshots
      WHERE product_id = ${productId} AND store_location_id = ${locationRowId}
      ORDER BY fetched_at DESC LIMIT 1`;
    const held = await sql<{ source: string; price: string }[]>`
      SELECT ${SOURCE_SQL(sql)} AS source, k.price FROM contributions k JOIN contributors c ON c.id = k.contributor_id
      WHERE k.product_id = ${productId} AND k.store_location_id = ${locationRowId}
        AND k.status = 'held' AND k.received_at > ${new Date(now.getTime() - MAX_AGE_MS)}`;
    const check = checkPrice({
      price: p.price,
      fetchedAt: new Date(p.fetchedAt),
      now,
      source: who.source,
      last: last ? Number(last.price) : null,
      held: held.map((h) => ({ source: h.source, price: Number(h.price) })),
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
    if (check.status !== "rejected") {
      await sql`
        UPDATE help_tasks SET done_at = now()
        WHERE contributor_id = ${contributorId} AND product_id = ${productId}
          AND store_location_id = ${locationRowId} AND done_at IS NULL`;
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
