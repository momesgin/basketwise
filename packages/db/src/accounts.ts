/**
 * Accounts, the extensions linked to them, and "help others" tasks.
 */
import type { StoreId } from "@app/shared";
import type { Contributor } from "./prices.ts";
import type { Sql } from "./index.ts";

export interface User {
  id: number;
  email: string | null;
}

/** The account for a signed-in identity, created on first sight. Null when the account is disabled. */
export async function upsertUser(sql: Sql, authSubject: string, email: string | null): Promise<User | null> {
  const [row] = await sql<{ id: number; email: string | null; disabled: boolean }[]>`
    INSERT INTO users (auth_subject, email) VALUES (${authSubject}, ${email})
    ON CONFLICT (auth_subject) DO UPDATE SET email = COALESCE(EXCLUDED.email, users.email)
    RETURNING id, email, disabled`;
  return row && !row.disabled ? { id: Number(row.id), email: row.email } : null;
}

export interface Device {
  id: number;
  label: string;
  createdAt: string;
  lastUsedAt: string | null;
}

/** The extensions linked to an account that still work. */
export async function listDevices(sql: Sql, userId: number): Promise<Device[]> {
  const rows = await sql<{ id: number; label: string; created_at: Date; last_used_at: Date | null }[]>`
    SELECT id, label, created_at, last_used_at FROM contributors
    WHERE user_id = ${userId} AND kind = 'extension' AND NOT disabled ORDER BY created_at`;
  return rows.map((r) => ({
    id: Number(r.id),
    label: r.label,
    createdAt: r.created_at.toISOString(),
    lastUsedAt: r.last_used_at?.toISOString() ?? null,
  }));
}

/** Unlink an extension: its token stops working. Its past contributions stay, credited to it. */
export async function disableDevice(sql: Sql, userId: number, deviceId: number): Promise<boolean> {
  const rows = await sql`
    UPDATE contributors SET disabled = true, token_hash = NULL
    WHERE id = ${deviceId} AND user_id = ${userId} AND kind = 'extension' AND NOT disabled`;
  return rows.count > 0;
}

/** Whose list a line is on (null for lines saved before accounts), or undefined if there's no such line. */
export async function userItemOwner(sql: Sql, userItemId: number): Promise<number | null | undefined> {
  const [row] = await sql<{ user_id: number | null }[]>`SELECT user_id FROM user_items WHERE id = ${userItemId}`;
  if (!row) return undefined;
  return row.user_id == null ? null : Number(row.user_id);
}

/** Most shared items one account refreshes per store per day (Mo's decision, 2026-11-26). */
export const HELP_PER_DAY = 20;
/** An item priced, or handed to a helper, in the last 12 hours isn't handed out again. */
export const FRESH_FOR_MS = 12 * 3600_000;

export interface HelpTask {
  storeProductId: string;
  /** What to type into the store's search to find it */
  query: string;
}

/**
 * Stale products someone has confirmed on their list, for an opted-in helper to
 * refresh at one store location: ones priced there before, more than 12 hours
 * ago. Oldest prices first. Each is handed to one
 * helper at a time, and each account gets at most HELP_PER_DAY per store per day.
 */
export async function leaseHelpTasks(
  sql: Sql,
  helper: Contributor,
  store: StoreId,
  locationId: string,
  want: number,
  now = new Date(),
): Promise<{ tasks: HelpTask[]; leftToday: number }> {
  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext('help_tasks'))`;
    const dayAgo = new Date(now.getTime() - 24 * 3600_000);
    const [{ n: usedToday } = { n: 0 }] = await tx<{ n: number }[]>`
      SELECT count(*)::int AS n FROM help_tasks h
      JOIN contributors c ON c.id = h.contributor_id
      JOIN products p ON p.id = h.product_id
      WHERE ${helper.userId == null ? tx`c.id = ${helper.id}` : tx`c.user_id = ${helper.userId}`}
        AND p.store_id = ${store} AND h.leased_at > ${dayAgo}`;
    const left = Math.max(0, HELP_PER_DAY - usedToday);
    const n = Math.min(left, Math.max(0, want));
    if (n === 0) return { tasks: [], leftToday: left };

    const [loc] = await tx<{ id: number }[]>`
      SELECT id FROM store_locations WHERE store_id = ${store} AND location_id = ${locationId}`;
    if (!loc) return { tasks: [], leftToday: left };
    const fresh = new Date(now.getTime() - FRESH_FOR_MS);
    const rows = await tx<{ id: number; store_product_id: string; name: string }[]>`
      SELECT p.id, p.store_product_id, p.name
      FROM (SELECT DISTINCT confirmed_product_id AS id FROM item_matches
            WHERE status = 'confirmed' AND store_id = ${store} AND confirmed_product_id IS NOT NULL) t
      JOIN products p ON p.id = t.id
      JOIN LATERAL (
        SELECT fetched_at FROM price_snapshots s
        WHERE s.product_id = p.id AND s.store_location_id = ${loc.id}
        ORDER BY fetched_at DESC LIMIT 1) last ON true
      WHERE last.fetched_at < ${fresh}
        AND NOT EXISTS (SELECT 1 FROM help_tasks h
                        WHERE h.product_id = p.id AND h.store_location_id = ${loc.id} AND h.leased_at > ${fresh})
      ORDER BY last.fetched_at, p.id
      LIMIT ${n}`;
    for (const r of rows) {
      await tx`INSERT INTO help_tasks (product_id, store_location_id, contributor_id, leased_at)
               VALUES (${r.id}, ${loc.id}, ${helper.id}, ${now})`;
    }
    return {
      tasks: rows.map((r) => ({ storeProductId: r.store_product_id, query: r.name })),
      leftToday: left - rows.length,
    };
  });
}
