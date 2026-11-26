export type StoreId = "saveon" | "superstore" | "loblaws";

export interface StoreInfo {
  id: StoreId;
  name: string;
  /** The retailer's own location id (Save-On "937", PC Express "1517") */
  locationId: string;
  locationName?: string;
}

export type SizeUnit = "g" | "ml" | "ea";

/** A size normalised to grams, millilitres or a count. "4 x 115 ml" -> { count: 4, each: 115, unit: "ml", total: 460 } */
export interface Size {
  count: number;
  each: number;
  unit: SizeUnit;
  total: number;
}

/** One product as a store returns it, normalised. */
export interface Product {
  store: StoreId;
  storeProductId: string;
  /** Full display name, brand included */
  name: string;
  brand: string | null;
  sizeText: string | null;
  size: Size | null;
  /** The store's own category ("Ground Coffee"), when it gives one */
  category: string | null;
  /** Current price the shopper pays (sale price when on sale) */
  price: number;
  /** Regular price when the item is on sale, otherwise null */
  regularPrice: number | null;
  unitPriceText: string | null;
  upc: string | null;
  inStock: boolean | null;
  sponsored: boolean;
  url: string | null;
  imageUrl: string | null;
  fetchedAt: string;
  /** The store's own record, kept so we can re-parse without re-fetching */
  raw: unknown;
}

/** A line on the user's grocery list. */
export interface ListItem {
  id: string;
  /** What the user typed */
  text: string;
  brand?: string;
  /** Extra intent the judge should respect ("in the shell, not shelled") */
  notes?: string;
  /** Optional hand-written searches to try in addition to the generated ones */
  searches?: string[];
}

/**
 * The judge's answer for one item at one store.
 *  exact        – exactly one product is what the user asked for (still shown for confirmation)
 *  choose       – several products fit equally well (variants or sizes the user didn't specify); the user must pick
 *  alternatives – nothing is the same product, but these are close; never added unless the user picks one
 *  not_found    – nothing relevant
 */
export type Verdict = "exact" | "choose" | "alternatives" | "not_found";

export interface MatchResult {
  item: ListItem;
  store: StoreId;
  verdict: Verdict;
  /** exact: one product; choose: the products the user picks from */
  matches: Product[];
  alternatives: Product[];
  reason: string;
  judge: string;
  queries: string[];
  candidatesSeen: number;
  /** Things the code-level checks changed in the judge's answer */
  warnings: string[];
}
