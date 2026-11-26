/**
 * Matching when the shopper's extension does the searching.
 *
 *   GET  /api/configs      -> { configs: StoreConfig[] }   (the extension downloads these)
 *   GET  /api/location     -> { name, stores: [{ store, storeId, name }] }   (which stores to search)
 *   POST /api/match/step   signed in, { text, brand?, notes?, userItemId?, store, locationId, queries, found }
 *        -> { next: "<phrasing to search>" }                       search this, then call again
 *        -> { userItemId, result }                                  done: judged and saved
 *
 * The web app loops: ask for the next phrasing, have the extension search it,
 * send back everything found so far. The phrasings, the early stop, the judge
 * and the guards are the same code the collector uses (packages/matcher).
 */
import type { FastifyInstance } from "fastify";
import { createUserItem, saveMatch, upsertProducts, userItemOwner, type Sql } from "@app/db";
import { judgeFound, nextQuery, type Judge } from "@app/matcher";
import { resolveLocation, type ListItem, type Product, type StoreId } from "@app/shared";
import { BUILTIN_CONFIGS } from "@app/store-config";
import { requireUser } from "./accounts.ts";
import type { Auth } from "./auth.ts";
import { PRODUCT_IN_SCHEMA, STORES, toProduct, type ProductIn } from "./product-in.ts";

const MAX_QUERIES = 3;

interface StepBody {
  text: string;
  brand?: string;
  notes?: string;
  userItemId?: number;
  store: StoreId;
  locationId: string;
  queries: string[];
  found: ProductIn[];
}

export function registerMatchStepRoutes(app: FastifyInstance, sql: Sql, judge: Judge, auth: Auth): void {
  const signedIn = requireUser(sql, auth);
  app.get("/api/configs", async () => ({ configs: Object.values(BUILTIN_CONFIGS) }));

  const location = resolveLocation();
  const wanted = (process.env.STORES ?? "saveon,superstore").split(",") as StoreId[];
  app.get("/api/location", async () => ({
    name: location.name,
    stores: wanted.flatMap((store) => {
      const s = location.stores[store];
      return s ? [{ store, storeId: s.storeId, name: BUILTIN_CONFIGS[store].name }] : [];
    }),
  }));

  app.post<{ Body: StepBody }>(
    "/api/match/step",
    {
      bodyLimit: 1024 * 1024,
      schema: {
        body: {
          type: "object",
          required: ["text", "store", "locationId", "queries", "found"],
          additionalProperties: false,
          properties: {
            text: { type: "string", minLength: 2, maxLength: 200 },
            brand: { type: "string", maxLength: 80 },
            notes: { type: "string", maxLength: 300 },
            userItemId: { type: "integer" },
            store: { type: "string", enum: STORES },
            locationId: { type: "string", minLength: 1, maxLength: 40 },
            queries: { type: "array", maxItems: MAX_QUERIES, items: { type: "string", maxLength: 200 } },
            found: { type: "array", maxItems: 200, items: PRODUCT_IN_SCHEMA },
          },
        },
      },
    },
    async (req, reply) => {
      const user = await signedIn(req, reply);
      if (!user) return reply;
      const b = req.body;
      if (b.userItemId != null && (await userItemOwner(sql, b.userItemId)) !== user.id) {
        return reply.code(404).send({ error: "no such list item" });
      }
      const item: ListItem = { id: "pending", text: b.text, brand: b.brand, notes: b.notes };
      const found: Product[] = b.found.map((p) => toProduct(b.store, p));
      const next = nextQuery(item, b.queries, found, { maxQueries: MAX_QUERIES });
      if (next != null) return { next };

      const cfg = BUILTIN_CONFIGS[b.store];
      const result = await judgeFound(item, { id: b.store, name: cfg.name, locationId: b.locationId }, b.queries, found, judge);
      const userItemId = b.userItemId ?? (await createUserItem(sql, b, user.id));
      const ids = await upsertProducts(sql, [...result.matches, ...result.alternatives]);
      await saveMatch(sql, userItemId, { ...result, item: { ...item, id: String(userItemId) } }, ids);
      const slim = (p: Product) => {
        const { raw: _raw, ...rest } = p;
        return { ...rest, id: ids.get(`${p.store}:${p.storeProductId}`)! };
      };
      return {
        userItemId,
        result: { ...result, item: { ...item, id: String(userItemId) }, matches: result.matches.map(slim), alternatives: result.alternatives.map(slim) },
      };
    },
  );
}
