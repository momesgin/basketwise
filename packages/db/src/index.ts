import postgres from "postgres";
import type { MatchResult, Product, StoreInfo } from "@app/shared";

export * from "./checks.ts";
export * from "./prices.ts";
export * from "./migrations.ts";

export type Sql = postgres.Sql;

export function connect(url = process.env.DATABASE_URL ?? "postgres://app:app@localhost:5433/groceries"): Sql {
  return postgres(url, { onnotice: () => {} });
}

export async function upsertStoreLocation(sql: Sql, store: StoreInfo, postalCode?: string): Promise<number> {
  const [row] = await sql<{ id: number }[]>`
    INSERT INTO store_locations (store_id, location_id, name, postal_code)
    VALUES (${store.id}, ${store.locationId}, ${store.locationName ?? null}, ${postalCode ?? null})
    ON CONFLICT (store_id, location_id) DO UPDATE SET name = COALESCE(EXCLUDED.name, store_locations.name)
    RETURNING id`;
  return Number(row!.id); // bigserial comes back as a string
}

export async function createUserItem(sql: Sql, item: { text: string; brand?: string; notes?: string }): Promise<number> {
  const [row] = await sql<{ id: number }[]>`
    INSERT INTO user_items (text, brand, notes) VALUES (${item.text}, ${item.brand ?? null}, ${item.notes ?? null})
    RETURNING id`;
  return Number(row!.id);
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
