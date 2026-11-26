// Bundles the extension into dist/ (load that folder unpacked in Chrome).
// Everything the extension runs is in this bundle: Manifest V3 forbids code
// downloaded at runtime, which is why store configs are data only.
import { build, context } from "esbuild";
import { cp, mkdir } from "node:fs/promises";

const opts = {
  entryPoints: ["src/background.ts", "src/collector.ts", "src/options.ts"],
  outdir: "dist",
  bundle: true,
  format: "esm",
  target: "chrome120",
  minify: true,
  logLevel: "info",
};

await mkdir("dist", { recursive: true });
await cp("static", "dist", { recursive: true });
if (process.argv.includes("--watch")) await (await context(opts)).watch();
else await build(opts);
