import type { StoreId } from "@app/shared";
import loblaws from "../configs/loblaws.json" with { type: "json" };
import saveon from "../configs/saveon.json" with { type: "json" };
import superstore from "../configs/superstore.json" with { type: "json" };
import { StoreConfig } from "./schema.ts";

export * from "./schema.ts";
export * from "./interpret.ts";

/** The configs shipped with the app, validated at load. The API serves these to the extension. */
export const BUILTIN_CONFIGS: Record<StoreId, StoreConfig> = {
  saveon: StoreConfig.parse(saveon),
  superstore: StoreConfig.parse(superstore),
  loblaws: StoreConfig.parse(loblaws),
};
