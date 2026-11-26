import { normalize, stripSize, tokens, type ListItem } from "@app/shared";

/**
 * Store search engines are fussy: Superstore hid the 250 g Lavazza for
 * "lavazza qualita rossa" but showed it for "lavazza rossa ground". So we try a
 * few phrasings per item and merge the results, rather than trusting one search.
 */
export function buildQueries(item: ListItem, max = 3): string[] {
  const base = normalize(stripSize(item.text));
  const brand = item.brand ? normalize(item.brand) : null;
  const words = tokens(base);
  const nonBrand = brand ? words.filter((w) => !brand.split(" ").includes(w)) : words;

  const out: string[] = [];
  const add = (q: string | null | undefined) => {
    const v = q?.replace(/\s+/g, " ").trim();
    if (v && !out.includes(v)) out.push(v);
  };

  for (const q of item.searches ?? []) add(normalize(q));
  add(base);
  // Drop the first non-brand word ("lavazza qualita rossa ground" -> "lavazza rossa ground")
  if (nonBrand.length >= 3) add([brand, ...nonBrand.slice(1)].filter(Boolean).join(" "));
  // Brand plus the most specific word, which often reaches products the full phrase misses
  const keyword = nonBrand.find((w) => /^[a-z]{3,}$/.test(w));
  if (brand && keyword) add(`${brand} ${keyword}`);
  if (brand) add(brand);
  // Hand-written searches come first and always run, plus the item text itself.
  return out.slice(0, Math.max(max, (item.searches?.length ?? 0) + 1));
}
