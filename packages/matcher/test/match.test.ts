import { describe, expect, it } from "vitest";
import type { StoreAdapter } from "@app/adapters";
import type { ListItem, Product } from "@app/shared";
import { applyGuards, matchItemAtStore, rankAlternatives, RulesJudge, scoreCandidates, shortlist, type Judge } from "../src/index.ts";
import { product } from "./helpers.ts";

const lavazza: ListItem = { id: "lavazza", text: "Lavazza Qualità Rossa ground coffee 250g", brand: "Lavazza" };

function fakeStore(products: Product[]): StoreAdapter {
  return {
    info: { id: "saveon", name: "Test store", locationId: "1" },
    search: async () => products,
    close: async () => {},
  };
}

function fixedJudge(out: Awaited<ReturnType<Judge["judge"]>>): Judge {
  return { name: "fixed", judge: async () => out };
}

const shelf = [
  product("LAVAZZA Qualita Rossa", 11.49, { brand: "LAVAZZA", sizeText: "250 g" }),
  product("LAVAZZA Qualita Rossa", 24.99, { storeProductId: "1kg", brand: "LAVAZZA", sizeText: "1 kg" }),
  product("Starbucks Rossa ground coffee", 12.99, { brand: "Starbucks", sizeText: "250 g" }),
];

describe("applyGuards", () => {
  const cands = shortlist(scoreCandidates(lavazza, shelf));
  const ref = (name: string, size: string) => cands.find((c) => c.product.name.startsWith(name) && c.product.sizeText === size)!.ref;

  it("keeps a correct exact match", () => {
    const g = applyGuards(lavazza, cands, { verdict: "exact", match_refs: [ref("LAVAZZA", "250 g")], alternative_refs: [], reason: "" });
    expect(g.verdict).toBe("exact");
    expect(g.matches.map((c) => c.product.price)).toEqual([11.49]);
  });

  it("moves a wrong-size 'exact' answer to alternatives", () => {
    const g = applyGuards(lavazza, cands, { verdict: "exact", match_refs: [ref("LAVAZZA", "1 kg")], alternative_refs: [], reason: "" });
    expect(g.verdict).toBe("alternatives");
    expect(g.matches).toHaveLength(0);
    expect(g.warnings.join()).toMatch(/size differs/);
  });

  it("moves a wrong-brand answer to alternatives", () => {
    const g = applyGuards(lavazza, cands, { verdict: "exact", match_refs: [ref("Starbucks", "250 g")], alternative_refs: [], reason: "" });
    expect(g.verdict).toBe("alternatives");
    expect(g.warnings.join()).toMatch(/brand differs/);
  });

  it("turns 'exact' with two products into 'choose'", () => {
    const item: ListItem = { id: "l", text: "Lavazza Qualità Rossa ground coffee", brand: "Lavazza" };
    const c2 = shortlist(scoreCandidates(item, shelf));
    const refs = c2.filter((c) => c.product.brand === "LAVAZZA").map((c) => c.ref);
    const g = applyGuards(item, c2, { verdict: "exact", match_refs: refs, alternative_refs: [], reason: "" });
    expect(g.verdict).toBe("choose");
    expect(g.matches).toHaveLength(2);
  });

  it("ignores refs the judge made up", () => {
    const g = applyGuards(lavazza, cands, { verdict: "exact", match_refs: ["c99"], alternative_refs: [], reason: "" });
    expect(g.verdict).toBe("not_found");
    expect(g.warnings.join()).toMatch(/unknown candidate c99/);
  });
});

describe("matchItemAtStore", () => {
  it("reports not found without calling the judge when search is empty", async () => {
    let called = false;
    const judge: Judge = { name: "spy", judge: async () => ((called = true), { verdict: "exact", match_refs: [], alternative_refs: [], reason: "" }) };
    const r = await matchItemAtStore(lavazza, fakeStore([]), judge);
    expect(r.verdict).toBe("not_found");
    expect(called).toBe(false);
  });

  it("returns the judged product", async () => {
    const r = await matchItemAtStore(lavazza, fakeStore(shelf), fixedJudge({ verdict: "exact", match_refs: ["c1"], alternative_refs: [], reason: "same" }));
    expect(r.verdict).toBe("exact");
    expect(r.matches[0]!.price).toBe(11.49);
  });

  it("rules judge never claims an exact match", async () => {
    const r = await matchItemAtStore(lavazza, fakeStore(shelf), new RulesJudge());
    expect(r.verdict).toBe("choose");
    expect(r.matches.map((p) => p.price)).toEqual([11.49]);
  });
});

describe("rankAlternatives", () => {
  it("puts the searched-for product ahead of things that only share a describing word", () => {
    const item: ListItem = { id: "w", text: "Walnuts in the shell" };
    const cands = scoreCandidates(item, [
      product("Western Family Sea Salted Pistachios in Shell", 9.99),
      product("Western Family Walnut Halves", 7.99),
      product("Kirkland Walnut Pieces", 6.99),
      product("Planters Walnuts Chopped", 5.99),
    ]);
    const pistachio = cands.find((c) => c.product.name.includes("Pistachios"))!;
    const halves = cands.find((c) => c.product.name.includes("Halves"))!;
    const ranked = rankAlternatives(item, cands, [pistachio, halves]);
    expect(ranked[0]!.product.name).toContain("Walnut Halves");
  });
});
