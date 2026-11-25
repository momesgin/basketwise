import { ExtensionBridge } from "@app/adapters";

/**
 * How adapters reach the stores. COLLECT_VIA=extension (default) runs every
 * store request inside your own Chrome through the Basketwise extension;
 * COLLECT_VIA=direct uses plain fetch / Playwright, which the stores currently block.
 */
export async function openTransport(opts: { headed?: boolean } = {}) {
  const via = process.env.COLLECT_VIA ?? "extension";
  const headless = opts.headed ? false : process.env.PCX_HEADLESS !== "false";
  if (via === "direct") {
    return { adapterOpts: { headless }, close: async () => {} };
  }
  if (via !== "extension") throw new Error(`Unknown COLLECT_VIA "${via}". Use extension or direct.`);

  const bridge = new ExtensionBridge();
  await bridge.start();
  console.log(`Waiting for the Basketwise extension on 127.0.0.1:${bridge.port}...`);
  console.log("  In Chrome: click the Basketwise icon to open its collector tab, and leave it open.\n");
  await bridge.waitForExtension();
  console.log("Extension connected.\n");
  return { adapterOpts: { headless, bridge }, close: () => bridge.stop() };
}
