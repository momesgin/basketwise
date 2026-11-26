import { normalize, parseSize, sameSize, stripSize, tokens, type ListItem, type Product, type Size } from "@app/shared";

export interface Candidate {
  /** Short id the judge refers to ("c3"), so it can't invent store ids */
  ref: string;
  product: Product;
  brandMatch: boolean | null;
  sizeMatch: boolean | null;
  /** Share of the item's words found in the product name, 0..1 */
  overlap: number;
  score: number;
}

const STOP = new Set(["the", "and", "of", "with", "a", "an", "in", "for"]);

export function requestedSize(item: ListItem): Size | null {
  return parseSize(item.text);
}

export function scoreCandidates(item: ListItem, products: Product[]): Candidate[] {
  const want = tokens(stripSize(item.text)).filter((t) => !STOP.has(t));
  const size = requestedSize(item);
  const brand = item.brand ? normalize(item.brand) : null;

  return products.map((p, i) => {
    const hay = normalize(`${p.brand ?? ""} ${p.name} ${p.category ?? ""}`);
    const hayTokens = new Set(hay.split(" "));
    const hits = want.filter((w) => hayTokens.has(w) || hay.includes(w)).length;
    const overlap = want.length ? hits / want.length : 0;
    const brandMatch = brand ? hay.includes(brand) : null;
    const sizeMatch = size && p.size ? sameSize(size, p.size) : size ? false : null;
    const score =
      overlap +
      (brandMatch === true ? 0.5 : brandMatch === false ? -0.5 : 0) +
      (sizeMatch === true ? 0.3 : 0) -
      (p.sponsored ? 0.1 : 0);
    return { ref: `c${i + 1}`, product: p, brandMatch, sizeMatch, overlap, score };
  });
}

/** Merge results from several searches, dropping repeats of the same store product. */
export function dedupe(products: Product[]): Product[] {
  const seen = new Set<string>();
  return products.filter((p) => {
    const k = `${p.store}:${p.storeProductId}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Keep the most promising candidates for the judge, re-numbered c1..cN. */
export function shortlist(cands: Candidate[], max = 12): Candidate[] {
  return [...cands]
    .sort((a, b) => b.score - a.score)
    .filter((c) => c.overlap > 0 || c.brandMatch === true)
    .slice(0, max)
    .map((c, i) => ({ ...c, ref: `c${i + 1}` }));
}
