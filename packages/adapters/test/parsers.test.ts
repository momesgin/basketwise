import { describe, expect, it } from "vitest";
import { PCX_SITES, pcxTileToProduct, saveOnItemToProduct, tilesFromNextData } from "../src/index.ts";

// Shapes copied from real responses on 2026-11-25 (trimmed).
describe("Save-On", () => {
  it("maps a sale item", () => {
    const p = saveOnItemToProduct(
      {
        productId: "00628011256225",
        name: "A2 - Partly Skimmed Milk 2% M.F.",
        brand: "A2",
        priceNumeric: 6.49,
        wasPriceNumeric: 7.99,
        pricePerUnit: "$0.32/100ml",
        unitOfSize: { abbreviation: "l", size: 2 },
        available: true,
      },
      "937",
    );
    expect(p).toMatchObject({
      name: "A2 Partly Skimmed Milk 2% M.F.",
      price: 6.49,
      regularPrice: 7.99,
      sizeText: "2 l",
      size: { total: 2000, unit: "ml" },
      upc: "628011256225",
      inStock: true,
    });
  });
});

describe("PC Express", () => {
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
                          pricing: { price: "4.49", wasPrice: null },
                          link: "/en/puffs-cheese-flavoured-snacks/p/21370169_EA",
                          isSponsored: false,
                        },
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

  it("finds tiles anywhere in the page data, once each", () => {
    expect(tilesFromNextData(nextData).map((t) => t.productId)).toEqual(["21370169_EA"]);
  });

  it("maps a tile", () => {
    const p = pcxTileToProduct(PCX_SITES.superstore, tilesFromNextData(nextData)[0]!);
    expect(p).toMatchObject({
      store: "superstore",
      name: "Cheetos Puffs Cheese flavoured Snacks",
      price: 4.49,
      regularPrice: null,
      sizeText: "260 g",
      unitPriceText: "$1.73/100g",
      url: "https://www.realcanadiansuperstore.ca/en/puffs-cheese-flavoured-snacks/p/21370169_EA",
    });
  });
});
