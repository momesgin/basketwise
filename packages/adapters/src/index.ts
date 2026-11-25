import { resolveLocation, type ShoppingLocation, type StoreId } from "@app/shared";
import { PCX_SITES, PcExpressAdapter } from "./pcexpress.ts";
import { SaveOnAdapter } from "./saveon.ts";
import type { StoreAdapter } from "./types.ts";

export * from "./types.ts";
export * from "./saveon.ts";
export * from "./pcexpress.ts";

export const SUPPORTED_STORES: StoreId[] = ["saveon", "superstore", "loblaws"];

/** Build adapters for the given stores at a location. Stores the location doesn't cover are skipped. */
export function createAdapters(
  stores: StoreId[],
  location: ShoppingLocation = resolveLocation(),
  opts: { headless?: boolean } = {},
): StoreAdapter[] {
  const out: StoreAdapter[] = [];
  for (const id of stores) {
    const loc = location.stores[id];
    if (!loc) continue;
    if (id === "saveon") out.push(new SaveOnAdapter(loc.storeId, loc.name));
    else out.push(new PcExpressAdapter(PCX_SITES[id], loc.storeId, loc.name, opts));
  }
  return out;
}
