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

  it("drops the percent sign that some store searches choke on", () => {
    expect(buildQueries({ id: "x", text: "A2 2% milk", brand: "a2" })[0]).toBe("a2 2 milk");
  });
});
