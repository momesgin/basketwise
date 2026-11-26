import type { ListItem, MatchResult, Product, StoreInfo, Verdict } from "@app/shared";
import type { StoreAdapter } from "@app/adapters";
import { normalize, stripSize, tokens } from "@app/shared";
import { dedupe, requestedSize, scoreCandidates, shortlist, type Candidate } from "./candidates.ts";
import type { Judge, JudgeOutput } from "./judge/index.ts";
import { buildQueries } from "./queries.ts";

const FILLER = new Set(["the", "and", "of", "with", "a", "an", "in", "for"]);

/** Every word of the item appears as a whole word in the product (no "shell" inside "shelled"). */
function hasEveryWord(item: ListItem, p: Product): boolean {
  const have = new Set(tokens(`${p.brand ?? ""} ${p.name} ${p.category ?? ""}`));
  return tokens(stripSize(item.text)).every((w) => FILLER.has(w) || have.has(normalize(w)));
}

const singular = (w: string) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w);
const productWords = (p: Product) =>
  new Set(tokens(`${p.brand ?? ""} ${p.name} ${p.category ?? ""}`).map(singular));

/**
 * Orders alternatives by how much of the item they share, weighting each item
 * word by how many of the store's results contain it. The word most results
 * share is what the search was about ("walnut"), so "Walnut Halves" ranks above
 * "Pistachios in Shell" for "walnuts in the shell". Ties keep the judge's order.
 */
export function rankAlternatives(item: ListItem, cands: Candidate[], alts: Candidate[]): Candidate[] {
  const want = [...new Set(tokens(stripSize(item.text)).filter((w) => !FILLER.has(w)).map(singular))];
  const sets = new Map(cands.map((c) => [c, productWords(c.product)]));
  const weight = new Map(want.map((w) => [w, cands.filter((c) => sets.get(c)!.has(w)).length / (cands.length || 1)]));
  const score = (c: Candidate) => {
    const have = sets.get(c) ?? productWords(c.product);
    return want.reduce((n, w) => n + (have.has(w) ? weight.get(w)! : 0), 0);
  };
  return alts
    .map((c, i) => ({ c, i, s: score(c) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.c);
}

export interface MatchOptions {
  /** Max searches per item per store */
  maxQueries?: number;
  /** Results per search */
  perQuery?: number;
  /** How many candidates the judge sees */
  shortlist?: number;
}

/**
 * The code-level safety net around the judge. Whatever the model says, a
 * product with the wrong brand or the wrong stated size is never offered as a
 * match: it is moved to alternatives and the change is recorded in warnings.
 */
export function applyGuards(
  item: ListItem,
  cands: Candidate[],
  out: JudgeOutput,
): { verdict: Verdict; matches: Candidate[]; alternatives: Candidate[]; warnings: string[] } {
  const warnings: string[] = [];
  const byRef = new Map(cands.map((c) => [c.ref, c]));
  const pick = (refs: string[]) =>
    refs.flatMap((r) => {
      const c = byRef.get(r);
      if (!c) warnings.push(`judge referred to unknown candidate ${r}`);
      return c ? [c] : [];
    });

  let matches = out.verdict === "exact" || out.verdict === "choose" ? pick(out.match_refs) : [];
  const alternatives = pick(out.alternative_refs).filter((c) => !matches.includes(c));

  const hasSize = requestedSize(item) != null;
  matches = matches.filter((c) => {
    const bad =
      c.brandMatch === false ? "brand differs" : hasSize && c.sizeMatch === false ? "size differs" : null;
    if (bad) {
      warnings.push(`moved "${c.product.name}" from matches to alternatives: ${bad}`);
      alternatives.unshift(c);
    }
    return !bad;
  });

  let verdict: Verdict = out.verdict;
  if (verdict === "exact" && matches.length > 1) {
    verdict = "choose";
    warnings.push("judge said exact but named several products; asking the shopper to choose");
  }
  if ((verdict === "exact" || verdict === "choose") && matches.length === 0) {
    verdict = alternatives.length ? "alternatives" : "not_found";
  }
  if (verdict === "alternatives" && alternatives.length === 0) verdict = "not_found";
  const ranked = rankAlternatives(item, cands, alternatives);
  return { verdict, matches, alternatives: ranked.slice(0, 5), warnings };
}

/**
 * The next phrasing to search for, or null when searching should stop: every
 * planned phrasing is done, or a result already names every word of the item
 * (right brand, right size if given), so further phrasings rarely add anything.
 * Split out so a search can run elsewhere (the shopper's extension) while this
 * logic stays on the server.
 */
export function nextQuery(item: ListItem, done: string[], found: Product[], opts: MatchOptions = {}): string | null {
  if (
    done.length > 0 &&
    scoreCandidates(item, found).some((c) => hasEveryWord(item, c.product) && c.brandMatch !== false && c.sizeMatch !== false)
  ) {
    return null;
  }
  return buildQueries(item, opts.maxQueries ?? 3).find((q) => !done.includes(q)) ?? null;
}

/** Shortlist what the searches found, ask the judge, and apply the guards. */
export async function judgeFound(
  item: ListItem,
  store: StoreInfo,
  queries: string[],
  found: Product[],
  judge: Judge,
  opts: MatchOptions = {},
): Promise<MatchResult> {
  const all = dedupe(found);
  const cands = shortlist(scoreCandidates(item, all), opts.shortlist ?? 12);

  const base = { item, store: store.id, judge: judge.name, queries, candidatesSeen: all.length };
  if (cands.length === 0) {
    return { ...base, verdict: "not_found", matches: [], alternatives: [], reason: "The store's search returned nothing similar.", warnings: [] };
  }

  const out = await judge.judge({ item, store, candidates: cands });
  const g = applyGuards(item, cands, out);
  return {
    ...base,
    verdict: g.verdict,
    matches: g.matches.map((c) => c.product),
    alternatives: g.alternatives.map((c) => c.product),
    reason: out.reason,
    warnings: g.warnings,
  };
}

export async function matchItemAtStore(
  item: ListItem,
  adapter: StoreAdapter,
  judge: Judge,
  opts: MatchOptions = {},
): Promise<MatchResult> {
  const queries: string[] = [];
  const found: Product[] = [];
  for (let q = nextQuery(item, queries, found, opts); q != null; q = nextQuery(item, queries, found, opts)) {
    queries.push(q);
    found.push(...(await adapter.search(q, { limit: opts.perQuery ?? 24 })));
  }
  return judgeFound(item, adapter.info, queries, found, judge, opts);
}
