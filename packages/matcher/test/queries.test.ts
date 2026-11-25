import { describe, expect, it } from "vitest";
import { buildQueries } from "../src/queries.ts";

describe("buildQueries", () => {
  it("tries the phrase Superstore needed for Lavazza", () => {
    const q = buildQueries({ id: "x", text: "Lavazza Qualità Rossa ground coffee 250g", brand: "Lavazza" });
    expect(q[0]).toBe("lavazza qualita rossa ground coffee");
    expect(q).toContain("lavazza rossa ground coffee");
    expect(q.length).toBeLessThanOrEqual(3);
  });

  it("runs hand-written searches first, plus the item text", () => {
    const q = buildQueries({ id: "x", text: "Walnuts in the shell", searches: ["walnuts in shell", "inshell walnuts", "walnuts"] });
    expect(q).toEqual(["walnuts in shell", "inshell walnuts", "walnuts", "walnuts in the shell"]);
  });

  it("keeps fat % in the full search and builds a brand + word search", () => {
    expect(buildQueries({ id: "x", text: "A2 2% milk", brand: "a2" })).toEqual(["a2 2% milk", "a2 milk", "a2"]);
  });
});
