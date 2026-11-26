import { parseSize, type Product } from "@app/shared";

export function product(name: string, price: number, extra: Partial<Product> = {}): Product {
  const sizeText = extra.sizeText ?? null;
  return {
    store: "saveon",
    storeProductId: name,
    name,
    brand: name.split(" ")[0] ?? null,
    sizeText,
    size: parseSize(sizeText) ?? parseSize(name),
    category: null,
    price,
    regularPrice: null,
    unitPriceText: null,
    upc: null,
    inStock: true,
    sponsored: false,
    url: null,
    imageUrl: null,
    fetchedAt: "2026-11-25T00:00:00Z",
    raw: null,
    ...extra,
  };
}
