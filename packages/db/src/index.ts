import postgres from "postgres";
import type { MatchResult, Product, StoreInfo } from "@app/shared";

export type Sql = postgres.Sql;

export function connect(url = process.env.DATABASE_URL ?? "postgres://app:app@localhost:5433/groceries"): Sql {
  return postgres(url, { onnotice: () => {} });
}

export async function upsertStoreLocation(sql: Sql, store: StoreInfo, postalCode?: string): Promise<number> {
  const [row] = await sql<{ id: number }[]>`
    INSERT INTO store_locations (store_id, location_id, name, postal_code)
    VALUES (${store.id}, ${store.locationId}, ${store.locationName ?? null}, ${postalCode ?? null})
    ON CONFLICT (store_id, location_id) DO UPDATE SET name = EXCLUDED.name
    RETURNING id`;
  return row!.id;
}

/** Save products and a price snapshot for each. Returns product ids keyed by "store:storeProductId". */
export async function saveProducts(sql: Sql, locationRowId: number, products: Product[]): Promise<Map<string, number>> {
  const ids = new Map<string, number>();
  for (const p of products) {
    const [row] = await sql<{ id: number }[]>`
      INSERT INTO products (store_id, store_product_id, name, brand, size_text, size_unit, size_total, size_count, upc, url, image_url, raw, updated_at)
      VALUES (${p.store}, ${p.storeProductId}, ${p.name}, ${p.brand}, ${p.sizeText}, ${p.size?.unit ?? null},
              ${p.size?.total ?? null}, ${p.size?.count ?? null}, ${p.upc}, ${p.url}, ${p.imageUrl}, ${sql.json(p.raw as never)}, now())
      ON CONFLICT (store_id, store_product_id) DO UPDATE SET
        name = EXCLUDED.name, brand = EXCLUDED.brand, size_text = EXCLUDED.size_text, size_unit = EXCLUDED.size_unit,
        size_total = EXCLUDED.size_total, size_count = EXCLUDED.size_count, upc = COALESCE(EXCLUDED.upc, products.upc),
        url = EXCLUDED.url, image_url = EXCLUDED.image_url, raw = EXCLUDED.raw, updated_at = now()
      RETURNING id`;
    await sql`
      INSERT INTO price_snapshots (product_id, store_location_id, price, regular_price, unit_price_text, in_stock, fetched_at)
      VALUES (${row!.id}, ${locationRowId}, ${p.price}, ${p.regularPrice}, ${p.unitPriceText}, ${p.inStock}, ${p.fetchedAt})`;
    ids.set(`${p.store}:${p.storeProductId}`, row!.id);
  }
  return ids;
}

export async function createUserItem(sql: Sql, item: { text: string; brand?: string; notes?: string }): Promise<number> {
  const [row] = await sql<{ id: number }[]>`
    INSERT INTO user_items (text, brand, notes) VALUES (${item.text}, ${item.brand ?? null}, ${item.notes ?? null})
    RETURNING id`;
  return row!.id;
}

export async function saveMatch(sql: Sql, userItemId: number, r: MatchResult, ids: Map<string, number>): Promise<void> {
  const key = (p: Product) => ids.get(`${p.store}:${p.storeProductId}`)!;
  await sql`
    INSERT INTO item_matches (user_item_id, store_id, verdict, reason, judge, proposed, alternatives)
    VALUES (${userItemId}, ${r.store}, ${r.verdict}, ${r.reason}, ${r.judge},
            ${r.matches.map(key)}, ${r.alternatives.map(key)})
    ON CONFLICT (user_item_id, store_id) DO UPDATE SET
      verdict = EXCLUDED.verdict, reason = EXCLUDED.reason, judge = EXCLUDED.judge,
      proposed = EXCLUDED.proposed, alternatives = EXCLUDED.alternatives,
      status = 'proposed', confirmed_product_id = NULL, confirmed_at = NULL`;
}

/** The user picked a product (or said none of them). Never set by the matcher itself. */
export async function confirmMatch(sql: Sql, userItemId: number, storeId: string, productId: number | null): Promise<void> {
  await sql`
    UPDATE item_matches
    SET status = ${productId ? "confirmed" : "rejected"}, confirmed_product_id = ${productId}, confirmed_at = now()
    WHERE user_item_id = ${userItemId} AND store_id = ${storeId}`;
}
