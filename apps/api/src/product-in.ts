import { parseSize, type Product, type StoreId } from "@app/shared";

/** The stores the API accepts data for. */
export const STORES: StoreId[] = ["saveon", "superstore", "loblaws"];

/** A product as a client sends it: what a store showed, without the store's raw record. */
export interface ProductIn {
  storeProductId: string;
  name: string;
  price: number;
  fetchedAt: string;
  brand?: string | null;
  sizeText?: string | null;
  category?: string | null;
  regularPrice?: number | null;
  unitPriceText?: string | null;
  upc?: string | null;
  inStock?: boolean | null;
  sponsored?: boolean;
  url?: string | null;
  imageUrl?: string | null;
}

const str = (max: number) => ({ type: ["string", "null"], maxLength: max });

export const PRODUCT_IN_SCHEMA = {
  type: "object",
  required: ["storeProductId", "name", "price", "fetchedAt"],
  additionalProperties: false,
  properties: {
    storeProductId: { type: "string", minLength: 1, maxLength: 80 },
    name: { type: "string", minLength: 1, maxLength: 300 },
    price: { type: "number" },
    fetchedAt: { type: "string", maxLength: 40 },
    brand: str(120),
    sizeText: str(80),
    category: str(120),
    regularPrice: { type: ["number", "null"] },
    unitPriceText: str(80),
    upc: str(20),
    inStock: { type: ["boolean", "null"] },
    sponsored: { type: "boolean" },
    url: str(500),
    imageUrl: str(500),
  },
} as const;

/** Rebuild a full Product on the server. Sizes are parsed here, never trusted from the client. */
export function toProduct(store: StoreId, p: ProductIn): Product {
  return {
    store,
    storeProductId: p.storeProductId,
    name: p.name,
    brand: p.brand ?? null,
    sizeText: p.sizeText ?? null,
    size: parseSize(p.sizeText) ?? parseSize(p.name),
    category: p.category ?? null,
    price: p.price,
    regularPrice: p.regularPrice ?? null,
    unitPriceText: p.unitPriceText ?? null,
    upc: p.upc ?? null,
    inStock: p.inStock ?? null,
    sponsored: p.sponsored ?? false,
    url: p.url ?? null,
    imageUrl: p.imageUrl ?? null,
    fetchedAt: p.fetchedAt,
    raw: null,
  };
}
