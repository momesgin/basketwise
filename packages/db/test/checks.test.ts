import { describe, expect, it } from "vitest";
import { checkPrice } from "../src/checks.ts";

const now = new Date("2026-11-26T12:00:00Z");
const base = { price: 6.49, fetchedAt: now, now, source: "user:1", last: 6.99, held: [] };

describe("checkPrice", () => {
  it("accepts a first price and ordinary changes, sales included", () => {
    expect(checkPrice({ ...base, last: null }).status).toBe("accepted");
    expect(checkPrice({ ...base, price: 3.6 }).status).toBe("accepted");
  });

  it("holds a change over 50% until a different contributor agrees within 2%", () => {
    expect(checkPrice({ ...base, price: 0.65 }).status).toBe("held");
    expect(checkPrice({ ...base, price: 0.65, held: [{ source: "user:1", price: 0.65 }] }).status).toBe("held");
    expect(checkPrice({ ...base, price: 0.65, held: [{ source: "user:2", price: 0.7 }] }).status).toBe("held");
    expect(checkPrice({ ...base, price: 0.65, held: [{ source: "user:2", price: 0.66 }] }).status).toBe("accepted");
  });

  it("rejects impossible, future and old prices", () => {
    expect(checkPrice({ ...base, price: 0 }).status).toBe("rejected");
    expect(checkPrice({ ...base, price: Number.NaN }).status).toBe("rejected");
    expect(checkPrice({ ...base, price: 2500 }).status).toBe("rejected");
    expect(checkPrice({ ...base, fetchedAt: new Date("2026-11-26T13:00:00Z") }).status).toBe("rejected");
    expect(checkPrice({ ...base, fetchedAt: new Date("2026-11-24T11:00:00Z") }).status).toBe("rejected");
    expect(checkPrice({ ...base, fetchedAt: new Date("invalid") }).status).toBe("rejected");
  });
});
