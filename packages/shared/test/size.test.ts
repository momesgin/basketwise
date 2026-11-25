import { describe, expect, it } from "vitest";
import { parseSize, sameSize, stripSize } from "../src/size.ts";
import { normalize } from "../src/text.ts";

describe("parseSize", () => {
  it.each([
    ["Lavazza Qualità Rossa ground coffee 250g", { count: 1, each: 250, unit: "g", total: 250 }],
    ["260 g, $1.73/100g", { count: 1, each: 260, unit: "g", total: 260 }],
    ["2 l", { count: 1, each: 2000, unit: "ml", total: 2000 }],
    ["1.5 kg", { count: 1, each: 1500, unit: "g", total: 1500 }],
    ["4 x 115 ml", { count: 4, each: 115, unit: "ml", total: 460 }],
    ["12x355mL", { count: 12, each: 355, unit: "ml", total: 4260 }],
    ["30 ea, $1.07/1ea", { count: 1, each: 30, unit: "ea", total: 30 }],
  ])("%s", (text, want) => {
    expect(parseSize(text)).toEqual(want);
  });

  it("ignores percentages and brand digits", () => {
    expect(parseSize("A2 2% milk")).toBeNull();
    expect(parseSize("A2 - Partly Skimmed Milk 2% M.F.")).toBeNull();
  });
});

describe("sameSize", () => {
  it("treats 1 lb and 454 g as the same", () => {
    expect(sameSize(parseSize("1 lb")!, parseSize("454 g")!)).toBe(true);
  });
  it("never treats a multipack as the single item", () => {
    expect(sameSize(parseSize("4 x 115 ml")!, parseSize("460 ml")!)).toBe(false);
  });
  it("rejects different sizes", () => {
    expect(sameSize(parseSize("250 g")!, parseSize("1 kg")!)).toBe(false);
  });
});

describe("text helpers", () => {
  it("strips sizes and accents", () => {
    expect(normalize(stripSize("Lavazza Qualità Rossa® 250g"))).toBe("lavazza qualita rossa");
  });
});
