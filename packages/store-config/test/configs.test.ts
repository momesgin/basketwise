import { describe, expect, it } from "vitest";
import { BUILTIN_CONFIGS, parseSearch, searchUrl, StoreConfig } from "../src/index.ts";

// Shapes copied from real responses on 2026-11-25 (trimmed). These are the
// same cases the hand-written parsers were tested with, now run through the configs.

describe("Save-On config", () => {
  const cfg = BUILTIN_CONFIGS.saveon;
  const vars = { storeId: "937", origin: cfg.origin, query: "a2 milk", limit: 30 };

  it("builds the search URL", () => {
    expect(searchUrl(cfg, vars)).toBe(
      "https://storefrontgateway.saveonfoods.com/api/stores/937/search?q=a2%20milk&take=30",
    );
  });

  it("maps a sale item and skips invalid ones", () => {
    const [p, ...rest] = parseSearch(cfg, {
      items: [
        {
          productId: "00628011256225",
          name: "A2 - Partly Skimmed Milk 2% M.F.",
          brand: "A2",
          priceNumeric: 6.49,
          wasPriceNumeric: 7.99,
          pricePerUnit: "$0.32/100ml",
          unitOfSize: { abbreviation: "l", size: 2 },
          available: true,
          defaultCategory: [{ category: "Milk" }],
          image: { default: "https://img.example/a2.jpg" },
        },
        { productId: "1", name: "Broken", priceNumeric: 1, isValid: false },
      ],
    }, vars);
    expect(rest).toHaveLength(0);
    expect(p).toMatchObject({
      store: "saveon",
      name: "A2 Partly Skimmed Milk 2% M.F.",
      brand: "A2",
      price: 6.49,
      regularPrice: 7.99,
      sizeText: "2 l",
      size: { total: 2000, unit: "ml" },
      category: "Milk",
      unitPriceText: "$0.32/100ml",
      upc: "628011256225",
      inStock: true,
      sponsored: false,
      url: "https://www.saveonfoods.com/sm/delivery/rsid/937/product/a2-partly-skimmed-milk-2-m-f-id-00628011256225",
      imageUrl: "https://img.example/a2.jpg",
    });
  });

  it("drops a 'was' price that isn't higher, and reads size from the name when missing", () => {
    const [p] = parseSearch(cfg, {
      items: [{ productId: "X1", name: "Maldon - Sea Salt Flakes 250 g", priceNumeric: 12.99, wasPriceNumeric: 12.99 }],
    }, vars);
    expect(p).toMatchObject({ regularPrice: null, sizeText: null, size: { total: 250 }, upc: null, inStock: null });
  });
});

describe("PC Express configs", () => {
  const cfg = BUILTIN_CONFIGS.superstore;
  const vars = { storeId: "1517", origin: cfg.origin, query: "cheetos puffs", limit: 30 };
  const nextData = {
    props: {
      pageProps: {
        initialSearchData: {
          layout: {
            sections: {
              mainContentCollection: {
                components: [
                  {
                    data: {
                      productTiles: [
                        {
                          productId: "21370169_EA",
                          brand: "Cheetos",
                          title: "Puffs Cheese flavoured Snacks",
                          packageSizing: "260 g, $1.73/100g",
                          pricing: { price: "$4.49", wasPrice: "$5.29" },
                          inventoryIndicator: { indicatorId: "OUT_OF_STOCK" },
                          link: "/en/puffs-cheese-flavoured-snacks/p/21370169_EA",
                          isSponsored: true,
                          productImage: [{ thumbnailUrl: "https://img.example/t.jpg" }],
                        },
                        { productId: "NOPRICE", title: "No price", pricing: { price: null } },
                      ],
                    },
                  },
                  { data: { productTiles: [{ productId: "21370169_EA", title: "dupe", pricing: { price: "1" } }] } },
                ],
              },
            },
          },
        },
      },
    },
  };

  it("builds the search URL", () => {
    expect(searchUrl(cfg, vars)).toBe(
      "https://www.realcanadiansuperstore.ca/en/search?search-bar=cheetos%20puffs&storeId=1517",
    );
  });

  it("finds tiles anywhere in the page data, once each, and skips ones without a price", () => {
    const ps = parseSearch(cfg, nextData, vars);
    expect(ps.map((p) => p.storeProductId)).toEqual(["21370169_EA"]);
    expect(ps[0]).toMatchObject({
      store: "superstore",
      name: "Cheetos Puffs Cheese flavoured Snacks",
      price: 4.49,
      regularPrice: 5.29,
      sizeText: "260 g",
      size: { total: 260 },
      unitPriceText: "$1.73/100g",
      inStock: false,
      sponsored: true,
      url: "https://www.realcanadiansuperstore.ca/en/puffs-cheese-flavoured-snacks/p/21370169_EA",
      imageUrl: "https://img.example/t.jpg",
    });
  });

  it("Loblaws uses the same mapping on its own site", () => {
    const [p] = parseSearch(BUILTIN_CONFIGS.loblaws, nextData, { ...vars, origin: BUILTIN_CONFIGS.loblaws.origin });
    expect(p).toMatchObject({ store: "loblaws", url: expect.stringMatching(/^https:\/\/www\.loblaws\.ca\//) });
  });
});

describe("config validation", () => {
  it("refuses anything that isn't plain data in the known shape", () => {
    const bad = { ...BUILTIN_CONFIGS.saveon, fields: { ...BUILTIN_CONFIGS.saveon.fields, price: { code: "return 1" } } };
    expect(StoreConfig.safeParse(bad).success).toBe(false);
    expect(StoreConfig.safeParse({ ...BUILTIN_CONFIGS.saveon, extra: true }).success).toBe(false);
    const bothItems = { ...BUILTIN_CONFIGS.saveon, items: { path: "items", deep: "tiles" } };
    expect(StoreConfig.safeParse(bothItems).success).toBe(false);
  });
});
