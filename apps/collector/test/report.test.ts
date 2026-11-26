import { describe, expect, it } from "vitest";
import type { MatchResult } from "@app/shared";
import { renderMarkdown, type TryListRun } from "../src/report.ts";
import { product } from "../../../packages/matcher/test/helpers.ts";

const item = { id: "lav", text: "Lavazza Rossa 250g" };
const base = { item, judge: "t", queries: [], candidatesSeen: 1, warnings: [], alternatives: [], reason: "" };

function run(results: MatchResult[], errors: TryListRun["errors"] = []): string {
  return renderMarkdown({
    startedAt: "2026-11-25T00:00:00Z",
    finishedAt: "",
    location: "Test",
    judge: "t",
    stores: [
      { id: "saveon", name: "Save-On" },
      { id: "superstore", name: "Superstore" },
    ],
    results,
    errors,
  });
}

describe("report", () => {
  it("prices only exact matches", () => {
    const md = run([
      { ...base, store: "saveon", verdict: "exact", matches: [product("Lavazza Rossa", 11.49)] },
      { ...base, store: "superstore", verdict: "choose", matches: [product("Lavazza Rossa", 6.99), product("Lavazza Oro", 5)] },
    ]);
    expect(md).toContain("| Save-On $11.49 |");
    expect(md).toContain("🔀 2 options, from $5.00");
    expect(md).toContain("**$11.49** for 1 of 1 items");
  });

  it("asks for a pick instead of guessing a price", () => {
    const md = run([{ ...base, store: "saveon", verdict: "choose", matches: [product("Lavazza Rossa", 6.99)] }]);
    expect(md).toContain("pick a product first");
    expect(md).toContain("1 option, from");
    expect(md).toContain("1 waiting for you to pick a product");
  });

  it("says unknown, not 'not found', when a store errored", () => {
    const md = run([{ ...base, store: "saveon", verdict: "not_found", matches: [] }], [{ store: "superstore", itemId: "lav", message: "blocked" }]);
    expect(md).toContain("unknown (store error)");
    expect(md).not.toContain("not found exactly anywhere");
  });
});
