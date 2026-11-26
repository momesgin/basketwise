import { resolveLocation, type ShoppingLocation, type StoreId } from "@app/shared";
import type { ExtensionBridge } from "./bridge.ts";
import { PCX_SITES, PcExpressAdapter } from "./pcexpress.ts";
import { PoliteAdapter } from "./polite.ts";
import { SaveOnAdapter } from "./saveon.ts";
import type { StoreAdapter } from "./types.ts";

export * from "./types.ts";
export * from "./saveon.ts";
export * from "./pcexpress.ts";
export * from "./bridge.ts";
export * from "./polite.ts";

export const SUPPORTED_STORES: StoreId[] = ["saveon", "superstore", "loblaws"];

/** Build adapters for the given stores at a location. Stores the location doesn't cover are skipped. */
export function createAdapters(
  stores: StoreId[],
  location: ShoppingLocation = resolveLocation(),
  opts: { headless?: boolean; bridge?: ExtensionBridge; noCache?: boolean } = {},
): StoreAdapter[] {
  const env = process.env;
  // Superstore/Loblaws blocked us after ~25 quick searches, so they get much wider spacing.
  const interval = (id: StoreId) =>
    id === "saveon" ? Number(env.SAVEON_MIN_INTERVAL_MS ?? 1500) : Number(env.PCX_MIN_INTERVAL_MS ?? 9000);
  const cacheTtlMs = opts.noCache ? 0 : Number(env.SEARCH_CACHE_TTL_MS ?? 24 * 3600_000);
  const out: StoreAdapter[] = [];
  for (const id of stores) {
    const loc = location.stores[id];
    if (!loc) continue;
    const inner =
      id === "saveon"
        ? new SaveOnAdapter(loc.storeId, loc.name, opts.bridge)
        : new PcExpressAdapter(PCX_SITES[id], loc.storeId, loc.name, opts);
    const blockCooldownMs = Number(env.STORE_BLOCK_COOLDOWN_MS ?? 12 * 3600_000);
    out.push(new PoliteAdapter(inner, { minIntervalMs: interval(id), cacheTtlMs, blockCooldownMs }));
  }
  return out;
}
