import { describe, expect, it } from "vitest";
import { DAILY_CAP, decide, freshState, record } from "../src/limits.ts";

const T = new Date(2026, 10, 26, 9, 0, 0).getTime();

describe("extension request limits", () => {
  it("spaces requests by the config's interval, plus jitter", () => {
    const s = record(freshState(), false, T);
    expect(decide(s, 9000, T + 1000, 0)).toEqual({ kind: "wait", ms: 8000 });
    expect(decide(s, 9000, T + 1000, 1)).toEqual({ kind: "wait", ms: 9800 });
    expect(decide(s, 9000, T + 11_000, 1)).toEqual({ kind: "go" });
  });

  it("stops at the daily cap and starts again the next day", () => {
    let s = freshState();
    for (let i = 0; i < DAILY_CAP; i++) s = record(s, false, T + i * 10_000);
    expect(decide(s, 1500, T + 3600_000).kind).toBe("refuse");
    const tomorrow = new Date(2026, 10, 27, 9, 0, 0).getTime();
    expect(decide(s, 1500, tomorrow)).toEqual({ kind: "go" });
    expect(record(s, false, tomorrow).count).toBe(1);
  });

  it("pauses 12 hours after a refusal, 24 after a second, and forgives after a success", () => {
    const once = record(freshState(), true, T);
    expect(once.blockedUntil).toBe(T + 12 * 3600_000);
    expect(decide(once, 1500, T + 11 * 3600_000).kind).toBe("refuse");
    expect(decide(once, 1500, T + 12 * 3600_000 + 1).kind).toBe("go");
    const twice = record(once, true, T + 13 * 3600_000);
    expect(twice.blockedUntil).toBe(T + 37 * 3600_000);
    expect(record(twice, false, T + 40 * 3600_000).strikes).toBe(0);
  });
});
