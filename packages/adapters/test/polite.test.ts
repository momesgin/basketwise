import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Product } from "@app/shared";
import { PoliteAdapter, StoreBlockedError, type StoreAdapter } from "../src/index.ts";

function fakeStore() {
  const calls: { q: string; at: number }[] = [];
  const adapter: StoreAdapter = {
    info: { id: "saveon", name: "Save-On", locationId: "1" } as StoreAdapter["info"],
    async search(q) {
      calls.push({ q, at: Date.now() });
      return [{ id: q, name: q, price: 1 } as unknown as Product];
    },
    async close() {},
  };
  return { adapter, calls };
}

describe("PoliteAdapter", () => {
  it("answers a repeated search from the disk cache", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bw-"));
    const cacheFile = join(dir, "cache.json");
    const { adapter, calls } = fakeStore();
    const p = new PoliteAdapter(adapter, { minIntervalMs: 0, cacheFile });
    await p.search("Milk");
    const again = await p.search("milk");
    expect(calls).toHaveLength(1);
    expect(again[0]!.name).toBe("Milk");
    expect(Object.keys(JSON.parse(await readFile(cacheFile, "utf8")))).toHaveLength(1);
  });

  it("spaces out searches and skips the cache when ttl is 0", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bw-"));
    const { adapter, calls } = fakeStore();
    const p = new PoliteAdapter(adapter, { minIntervalMs: 100, cacheTtlMs: 0, cacheFile: join(dir, "c.json") });
    await Promise.all([p.search("a"), p.search("b"), p.search("a")]);
    expect(calls).toHaveLength(3);
    expect(calls[1]!.at - calls[0]!.at).toBeGreaterThanOrEqual(75);
    expect(calls[2]!.at - calls[1]!.at).toBeGreaterThanOrEqual(75);
  });
});

describe("PoliteAdapter block cooldown", () => {
  it("pauses the whole PC Express platform after one block, across restarts", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bw-"));
    const cacheFile = join(dir, "c.json");
    let calls = 0;
    const store = (id: "superstore" | "loblaws", blocked: boolean): StoreAdapter => ({
      info: { id, name: id, locationId: "1" },
      async search() {
        calls++;
        if (blocked) throw new StoreBlockedError(id, "HTTP 403 in the browser");
        return [];
      },
      async close() {},
    });
    const superstore = new PoliteAdapter(store("superstore", true), { minIntervalMs: 0, cacheFile });
    await expect(superstore.search("milk")).rejects.toThrow(/403/);
    await expect(superstore.search("eggs")).rejects.toThrow(/paused until/);
    const loblaws = new PoliteAdapter(store("loblaws", false), { minIntervalMs: 0, cacheFile });
    await expect(loblaws.search("eggs")).rejects.toThrow(/paused until/);
    expect(calls).toBe(1);
    const saved = JSON.parse(await readFile(cacheFile, "utf8"));
    expect(saved._blocked.pcexpress.until).toBeGreaterThan(Date.now());
  });
});
