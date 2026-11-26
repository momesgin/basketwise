import { z } from "zod";

/**
 * A store config is DATA ONLY: it says where to fetch and where each field sits
 * in the store's response. It never carries code, because Chrome extensions
 * (Manifest V3) may not run code downloaded at runtime. Every transform is
 * one of the fixed steps below, run by the interpreter in interpret.ts.
 */

/** A fixed transform applied to a value, in order. */
export const Step = z.union([
  z.enum(["trim", "lower", "slug", "money", "number", "url", "boolean", "isTrue"]),
  z.object({ replace: z.string(), with: z.string(), flags: z.string().optional() }).strict(),
  /** Keep the value only if the pattern matches it, else null */
  z.object({ match: z.string(), flags: z.string().optional() }).strict(),
  /** True or false from a pattern test (negate flips it); null stays null */
  z.object({ test: z.string(), flags: z.string().optional(), negate: z.boolean().optional() }).strict(),
  /** Split on a separator, trim the parts, take the first part or rejoin the rest */
  z.object({ split: z.string(), take: z.enum(["first", "rest"]), joinWith: z.string().optional() }).strict(),
]);
export type Step = z.infer<typeof Step>;

export type Value =
  | { path: string; pipe?: Step[] }
  | { template: string; pipe?: Step[] }
  | { first: Value[]; pipe?: Step[] }
  | { join: Value[]; sep?: string; pipe?: Step[] }
  | { const: string | number | boolean | null };

/**
 * path: dotted path into the item, "a.b[0].c".
 * template: "{a.b} {c}" with optional named steps "{name|slug}"; "{$storeId}" and
 *   "{$origin}" are variables. Null if any placeholder is empty.
 * first: the first value that isn't null. join: non-null values joined by sep (" ").
 */
export const Value: z.ZodType<Value> = z.lazy(() =>
  z.union([
    z.object({ path: z.string(), pipe: z.array(Step).optional() }).strict(),
    z.object({ template: z.string(), pipe: z.array(Step).optional() }).strict(),
    z.object({ first: z.array(Value).min(1), pipe: z.array(Step).optional() }).strict(),
    z.object({ join: z.array(Value).min(1), sep: z.string().optional(), pipe: z.array(Step).optional() }).strict(),
    z.object({ const: z.union([z.string(), z.number(), z.boolean(), z.null()]) }).strict(),
  ]),
);

export const StoreConfig = z
  .object({
    /** Bumped on every change; the extension keeps the newest it has verified */
    version: z.number().int().positive(),
    store: z.enum(["saveon", "superstore", "loblaws"]),
    name: z.string(),
    /** The store's website: fetches run in a normal tab of this origin */
    origin: z.url(),
    search: z
      .object({
        /** json: the response body is JSON. next-data: the page's __NEXT_DATA__ script. */
        kind: z.enum(["json", "next-data"]),
        /** Placeholders {$query} {$limit} {$storeId} {$origin}, URI-encoded */
        url: z.string(),
      })
      .strict(),
    /** Statuses that mean the store refused us; we stop, never retry around them */
    blockedStatuses: z.array(z.number().int()).default([403, 429]),
    /** Pacing the extension and collector must keep, at least */
    minIntervalMs: z.number().int().nonnegative(),
    items: z
      .object({
        /** Where the result list is ... */
        path: z.string().optional(),
        /** ... or every array under this key, anywhere in the response */
        deep: z.string().optional(),
        /** Drop repeats with the same value here */
        unique: z.string().optional(),
        /** Skip an item when a field equals a value */
        skipIf: z.array(z.object({ path: z.string(), equals: z.union([z.string(), z.number(), z.boolean(), z.null()]) }).strict()).default([]),
      })
      .strict()
      .refine((i) => (i.path == null) !== (i.deep == null), "give exactly one of items.path or items.deep"),
    fields: z
      .object({
        storeProductId: Value,
        name: Value,
        price: Value,
        brand: Value.optional(),
        sizeText: Value.optional(),
        /** Parsed for a size when sizeText gives none (often the raw title) */
        sizeFallback: Value.optional(),
        category: Value.optional(),
        regularPrice: Value.optional(),
        unitPriceText: Value.optional(),
        upc: Value.optional(),
        inStock: Value.optional(),
        sponsored: Value.optional(),
        url: Value.optional(),
        imageUrl: Value.optional(),
      })
      .strict(),
  })
  .strict();
export type StoreConfig = z.infer<typeof StoreConfig>;
