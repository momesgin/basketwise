import { formatSize, type MatchResult, type Product, type StoreId } from "@app/shared";

export interface StoreError {
  store: StoreId;
  itemId: string;
  message: string;
}

export interface TryListRun {
  startedAt: string;
  finishedAt: string;
  location: string;
  judge: string;
  stores: { id: StoreId; name: string; locationName?: string }[];
  results: MatchResult[];
  errors: StoreError[];
}

const ICON: Record<MatchResult["verdict"], string> = {
  exact: "✅",
  choose: "🔀",
  alternatives: "≈",
  not_found: "❌",
};

const money = (n: number) => `$${n.toFixed(2)}`;

function productLine(p: Product): string {
  const size = p.size ? formatSize(p.size) : (p.sizeText ?? "");
  const sale = p.regularPrice ? ` (sale, reg ${money(p.regularPrice)})` : "";
  return `${p.name}${size ? `, ${size}` : ""}: ${money(p.price)}${sale}`;
}

function cell(r: MatchResult | undefined, err: StoreError | undefined): string {
  if (err) return "⚠️ error";
  if (!r) return "";
  if (r.verdict === "exact") return `✅ ${money(r.matches[0]!.price)}`;
  if (r.verdict === "choose") {
    const min = Math.min(...r.matches.map((p) => p.price));
    return `🔀 ${r.matches.length} options, from ${money(min)}`;
  }
  if (r.verdict === "alternatives") return `≈ ${r.alternatives.length} close, none exact`;
  return "❌";
}

/** Cheapest store per item, counting only exact matches (or the cheapest option the shopper could pick). */
function cheapest(results: MatchResult[], itemId: string) {
  let best: { store: StoreId; product: Product; needsPick: boolean } | null = null;
  for (const r of results.filter((x) => x.item.id === itemId)) {
    if (r.verdict !== "exact" && r.verdict !== "choose") continue;
    for (const p of r.matches) {
      if (!best || p.price < best.product.price) best = { store: r.store, product: p, needsPick: r.verdict === "choose" };
    }
  }
  return best;
}

export function renderMarkdown(run: TryListRun): string {
  const items = [...new Map(run.results.map((r) => [r.item.id, r.item])).values()];
  for (const e of run.errors) {
    if (!items.some((i) => i.id === e.itemId)) items.push({ id: e.itemId, text: e.itemId });
  }
  const storeName = (id: StoreId) => run.stores.find((s) => s.id === id)?.name ?? id;
  const out: string[] = [];

  out.push(`# Test list run, ${run.startedAt.slice(0, 16).replace("T", " ")} UTC`);
  out.push("");
  out.push(`Location: ${run.location}. Judge: \`${run.judge}\`. Stores: ${run.stores.map((s) => `${s.name}${s.locationName ? ` (${s.locationName})` : ""}`).join(", ")}.`);
  out.push("");
  out.push("✅ exact match · 🔀 several fit, you pick · ≈ only close alternatives · ❌ not found · ⚠️ store error");
  out.push("");
  out.push(`| Item | ${run.stores.map((s) => s.name).join(" | ")} | Cheapest |`);
  out.push(`|---|${run.stores.map(() => "---").join("|")}|---|`);
  let total = 0;
  let missing = 0;
  let unknown = 0;
  for (const item of items) {
    const cells = run.stores.map((s) =>
      cell(
        run.results.find((r) => r.item.id === item.id && r.store === s.id),
        run.errors.find((e) => e.itemId === item.id && e.store === s.id),
      ),
    );
    const best = cheapest(run.results, item.id);
    const errored = run.errors.some((e) => e.itemId === item.id);
    let bestCell: string;
    if (best) {
      total += best.product.price;
      bestCell = `${storeName(best.store)} ${money(best.product.price)}${best.needsPick ? " (if you pick it)" : ""}${errored ? ", other stores errored" : ""}`;
    } else if (errored) {
      unknown++;
      bestCell = "unknown (store error)";
    } else {
      missing++;
      bestCell = "not found online";
    }
    out.push(`| ${item.text} | ${cells.join(" | ")} | ${bestCell} |`);
  }
  out.push("");
  const found = items.length - missing - unknown;
  const notes = [
    missing ? `${missing} not found exactly anywhere` : null,
    unknown ? `${unknown} unknown because a store errored` : null,
  ].filter(Boolean);
  out.push(`Cheapest split basket: **${money(total)}** for ${found} of ${items.length} items${notes.length ? ` (${notes.join("; ")})` : ""}. Before delivery fees.`);
  out.push("");

  out.push("## Details");
  for (const item of items) {
    out.push("");
    out.push(`### ${item.text}`);
    for (const s of run.stores) {
      const r = run.results.find((x) => x.item.id === item.id && x.store === s.id);
      const err = run.errors.find((e) => e.itemId === item.id && e.store === s.id);
      out.push("");
      if (err) {
        out.push(`**${s.name}:** ⚠️ ${err.message}`);
        continue;
      }
      if (!r) continue;
      out.push(`**${s.name}:** ${ICON[r.verdict]} ${r.verdict.replace("_", " ")}. ${r.reason}`);
      for (const p of r.matches) out.push(`- match: ${productLine(p)}`);
      for (const p of r.alternatives) out.push(`- alternative: ${productLine(p)}`);
      out.push(`- searched: ${r.queries.map((q) => `"${q}"`).join(", ")} (${r.candidatesSeen} products seen)`);
      for (const w of r.warnings) out.push(`- ⚠️ safety check: ${w}`);
    }
  }
  out.push("");
  return out.join("\n");
}
