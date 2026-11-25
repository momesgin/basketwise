/**
 * Search one store and print what its adapter returns. Handy for checking an
 * adapter still works after a store changes its site.
 *
 *   pnpm store-search saveon "lavazza rossa"
 *   pnpm store-search superstore "a2 milk" --headed
 */
import { parseArgs } from "node:util";
import { createAdapters, SUPPORTED_STORES } from "@app/adapters";
import { formatSize, resolveLocation, type StoreId } from "@app/shared";
import { openTransport } from "../transport.ts";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    headed: { type: "boolean", default: false },
    "no-cache": { type: "boolean", default: false },
    limit: { type: "string", default: "15" },
  },
});
const [store, ...words] = positionals;
if (!store || !SUPPORTED_STORES.includes(store as StoreId) || words.length === 0) {
  console.error(`Usage: pnpm store-search <${SUPPORTED_STORES.join("|")}> <query> [--headed] [--no-cache]`);
  process.exit(1);
}

const transport = await openTransport({ headed: values.headed });
const [adapter] = createAdapters([store as StoreId], resolveLocation(), { ...transport.adapterOpts, noCache: values["no-cache"] });
if (!adapter) throw new Error(`No ${store} store configured for this location`);
try {
  const products = await adapter.search(words.join(" "), { limit: Number(values.limit) });
  for (const p of products) {
    const size = p.size ? formatSize(p.size) : (p.sizeText ?? "?");
    const sale = p.regularPrice ? ` (reg $${p.regularPrice.toFixed(2)})` : "";
    console.log(`${p.storeProductId.padEnd(16)} $${p.price.toFixed(2).padStart(6)}${sale.padEnd(14)} ${size.padEnd(12)} ${p.name}${p.sponsored ? " [sponsored]" : ""}`);
  }
  console.log(`\n${products.length} products from ${adapter.info.name} (${adapter.info.locationName ?? adapter.info.locationId})`);
} finally {
  await adapter.close();
  await transport.close();
}
