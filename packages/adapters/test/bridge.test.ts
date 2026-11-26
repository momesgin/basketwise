import { afterEach, describe, expect, it } from "vitest";
import { ExtensionBridge } from "../src/bridge.ts";
import { BUILTIN_CONFIGS } from "@app/store-config";
import { ConfigAdapter } from "../src/config-adapter.ts";

const EXT = { origin: "chrome-extension://abc", "x-basketwise": "1" };
let bridge: ExtensionBridge | null = null;
afterEach(async () => {
  await bridge?.stop();
  bridge = null;
});

/** Plays the extension's part: take one task, answer it. */
async function fakeExtension(port: number, answer: (task: { id: string; url: string }) => object) {
  const res = await fetch(`http://127.0.0.1:${port}/bridge/next`, { method: "POST", headers: EXT });
  const task = await res.json();
  await fetch(`http://127.0.0.1:${port}/bridge/result`, {
    method: "POST",
    headers: { ...EXT, "content-type": "application/json" },
    body: JSON.stringify({ id: task.id, ...answer(task) }),
  });
  return task;
}

describe("ExtensionBridge", () => {
  it("rejects callers that aren't the extension", async () => {
    bridge = new ExtensionBridge(3912);
    await bridge.start();
    const res = await fetch("http://127.0.0.1:3912/bridge/next", { method: "POST", headers: { origin: "https://evil.example" } });
    expect(res.status).toBe(403);
  });

  it("runs a Save-On search through the extension", async () => {
    bridge = new ExtensionBridge(3913);
    await bridge.start();
    const adapter = new ConfigAdapter(BUILTIN_CONFIGS.saveon, "937", "Cambie", bridge);
    const [products, task] = await Promise.all([
      adapter.search("lavazza rossa"),
      fakeExtension(3913, () => ({
        ok: true,
        status: 200,
        body: { items: [{ productId: "00041953004752", name: "LAVAZZA - Qualita Rossa", brand: "LAVAZZA", priceNumeric: 11.49, unitOfSize: { abbreviation: "g", size: 250 } }] },
      })),
    ]);
    expect(task.url).toContain("/api/stores/937/search?q=lavazza%20rossa");
    expect(products[0]).toMatchObject({ name: "LAVAZZA Qualita Rossa", price: 11.49, size: { total: 250 } });
    expect(bridge.connected).toBe(true);
  });

  it("reports a block seen in the browser", async () => {
    bridge = new ExtensionBridge(3914);
    await bridge.start();
    const adapter = new ConfigAdapter(BUILTIN_CONFIGS.saveon, "937", undefined, bridge);
    const [result] = await Promise.allSettled([
      adapter.search("x"),
      fakeExtension(3914, () => ({ ok: false, status: 403, error: "HTTP 403" })),
    ]);
    expect(result.status).toBe("rejected");
    expect(String((result as PromiseRejectedResult).reason)).toMatch(/blocked/);
  });
});
