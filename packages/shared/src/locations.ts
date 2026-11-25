import type { StoreId } from "./types.ts";

/**
 * Where we shop. Nothing in the app is tied to one city: a location is just a
 * postal code plus the store-location id each retailer uses near it.
 * Add a new entry (or set the env overrides) to shop somewhere else.
 *
 * Later this can be filled automatically from a postal code (Save-On has a
 * "stores near lat/lng" endpoint; PC Express has a store locator).
 */
export interface StoreLocation {
  /** The retailer's own store id */
  storeId: string;
  name: string;
}

export interface ShoppingLocation {
  id: string;
  name: string;
  postalCode: string;
  stores: Partial<Record<StoreId, StoreLocation>>;
}

export const LOCATIONS: Record<string, ShoppingLocation> = {
  vancouver: {
    id: "vancouver",
    name: "Vancouver, BC",
    postalCode: "V5Y 1V4",
    stores: {
      saveon: { storeId: "937", name: "Cambie (delivers)" },
      superstore: { storeId: "1517", name: "Marine Drive" },
      loblaws: { storeId: "9687", name: "City Market Broadway" },
    },
  },
};

const ENV_OVERRIDES: Record<StoreId, string> = {
  saveon: "SAVEON_STORE_ID",
  superstore: "SUPERSTORE_STORE_ID",
  loblaws: "LOBLAWS_STORE_ID",
};

/** Resolve the active location: LOCATION env (default "vancouver") plus per-store id overrides. */
export function resolveLocation(env: Record<string, string | undefined> = process.env): ShoppingLocation {
  const id = env.LOCATION ?? "vancouver";
  const base = LOCATIONS[id];
  if (!base) {
    throw new Error(`Unknown LOCATION "${id}". Known: ${Object.keys(LOCATIONS).join(", ")}`);
  }
  const stores = { ...base.stores };
  for (const [store, key] of Object.entries(ENV_OVERRIDES) as [StoreId, string][]) {
    const override = env[key];
    if (override) stores[store] = { storeId: override, name: `store ${override}` };
  }
  return { ...base, postalCode: env.POSTAL_CODE ?? base.postalCode, stores };
}
