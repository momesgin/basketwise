import { resolveLocation, type ShoppingLocation, type StoreId } from "@app/shared";
import { BUILTIN_CONFIGS } from "@app/store-config";
import type { ExtensionBridge } from "./bridge.ts";
import { ConfigAdapter } from "./config-adapter.ts";
import { PoliteAdapter } from "./polite.ts";
import type { StoreAdapter } from "./types.ts";

export * from "./types.ts";
export * from "./bridge.ts";
export * from "./polite.ts";
export * from "./config-adapter.ts";

export const SUPPORTED_STORES: StoreId[] = ["saveon", "superstore", "loblaws"];

/** Build adapters for the given stores at a location. Stores the location doesn't cover are skipped. */
export function createAdapters(
  stores: StoreId[],
  location: ShoppingLocation = resolveLocation(),
  opts: { bridge?: ExtensionBridge; noCache?: boolean } = {},
): StoreAdapter[] {
  const env = process.env;
  // Superstore/Loblaws blocked us after ~25 quick searches, so they get much wider spacing.
  // The config sets each store's minimum gap; env can only widen it.
  const interval = (id: StoreId) =>
    Math.max(
      BUILTIN_CONFIGS[id].minIntervalMs,
      Number((id === "saveon" ? env.SAVEON_MIN_INTERVAL_MS : env.PCX_MIN_INTERVAL_MS) ?? 0),
    );
  const cacheTtlMs = opts.noCache ? 0 : Number(env.SEARCH_CACHE_TTL_MS ?? 24 * 3600_000);
  const out: StoreAdapter[] = [];
  for (const id of stores) {
    const loc = location.stores[id];
    if (!loc) continue;
    const inner = new ConfigAdapter(BUILTIN_CONFIGS[id], loc.storeId, loc.name, opts.bridge);
    const blockCooldownMs = Number(env.STORE_BLOCK_COOLDOWN_MS ?? 12 * 3600_000);
    out.push(new PoliteAdapter(inner, { minIntervalMs: interval(id), cacheTtlMs, blockCooldownMs }));
  }
  return out;
}
