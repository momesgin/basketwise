/**
 * The shared price cache.
 *
 *   POST /api/prices   Authorization: Bearer <contributor token>
 *        { store, locationId, locationName?, products: [{ storeProductId, name, price, fetchedAt, ... }] }
 *        -> { accepted, held, rejected, results: [{ storeProductId, status, reason? }] }
 *   GET  /api/prices?store=saveon&locationId=937&ids=a,b,c
 *        -> { prices: [{ storeProductId, price, fetchedAt, stale, ... }] }
 *
 * Contributions are checked (packages/db/src/checks.ts) before they become prices.
 */
import type { FastifyInstance } from "fastify";
import { contributePrices, contributorByToken, latestPrices, upsertStoreLocation, type Sql } from "@app/db";
import { parseSize, type Product, type StoreId } from "@app/shared";

const STORES: StoreId[] = ["saveon", "superstore", "loblaws"];
const MAX_PRODUCTS = 100;

interface ProductIn {
  storeProductId: string;
  name: string;
  price: number;
  fetchedAt: string;
  brand?: string | null;
  sizeText?: string | null;
  category?: string | null;
  regularPrice?: number | null;
  unitPriceText?: string | null;
  upc?: string | null;
  inStock?: boolean | null;
  sponsored?: boolean;
  url?: string | null;
  imageUrl?: string | null;
}

interface PricesBody {
  store: StoreId;
  locationId: string;
  locationName?: string;
  products: ProductIn[];
}

const str = (max: number) => ({ type: ["string", "null"], maxLength: max });

export function registerPriceRoutes(app: FastifyInstance, sql: Sql): void {
  app.post<{ Body: PricesBody }>(
    "/api/prices",
    {
      bodyLimit: 512 * 1024,
      schema: {
        body: {
          type: "object",
          required: ["store", "locationId", "products"],
          additionalProperties: false,
          properties: {
            store: { type: "string", enum: STORES },
            locationId: { type: "string", minLength: 1, maxLength: 40 },
            locationName: { type: "string", maxLength: 120 },
            products: {
              type: "array",
              maxItems: MAX_PRODUCTS,
              items: {
                type: "object",
                required: ["storeProductId", "name", "price", "fetchedAt"],
                additionalProperties: false,
                properties: {
                  storeProductId: { type: "string", minLength: 1, maxLength: 80 },
                  name: { type: "string", minLength: 1, maxLength: 300 },
                  price: { type: "number" },
                  fetchedAt: { type: "string", maxLength: 40 },
                  brand: str(120),
                  sizeText: str(80),
                  category: str(120),
                  regularPrice: { type: ["number", "null"] },
                  unitPriceText: str(80),
                  upc: str(20),
                  inStock: { type: ["boolean", "null"] },
                  sponsored: { type: "boolean" },
                  url: str(500),
                  imageUrl: str(500),
                },
              },
            },
          },
        },
      },
    },
    async (req, reply) => {
      const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1];
      const who = token ? await contributorByToken(sql, token) : null;
      if (!who) return reply.code(401).send({ error: "a valid contributor token is required" });

      const { store, locationId, locationName } = req.body;
      const products: Product[] = req.body.products.map((p) => ({
        store,
        storeProductId: p.storeProductId,
        name: p.name,
        brand: p.brand ?? null,
        sizeText: p.sizeText ?? null,
        size: parseSize(p.sizeText) ?? parseSize(p.name),
        category: p.category ?? null,
        price: p.price,
        regularPrice: p.regularPrice ?? null,
        unitPriceText: p.unitPriceText ?? null,
        upc: p.upc ?? null,
        inStock: p.inStock ?? null,
        sponsored: p.sponsored ?? false,
        url: p.url ?? null,
        imageUrl: p.imageUrl ?? null,
        fetchedAt: p.fetchedAt,
        raw: null,
      }));
      const locRow = await upsertStoreLocation(sql, { id: store, name: store, locationId, locationName });
      const { results } = await contributePrices(sql, who.id, locRow, products);
      const count = (s: string) => results.filter((r) => r.check.status === s).length;
      return {
        accepted: count("accepted"),
        held: count("held"),
        rejected: count("rejected"),
        results: results.map((r) => ({ storeProductId: r.storeProductId, status: r.check.status, reason: r.check.reason })),
      };
    },
  );

  app.get<{ Querystring: { store: StoreId; locationId: string; ids: string } }>(
    "/api/prices",
    {
      schema: {
        querystring: {
          type: "object",
          required: ["store", "locationId", "ids"],
          properties: {
            store: { type: "string", enum: STORES },
            locationId: { type: "string", minLength: 1, maxLength: 40 },
            ids: { type: "string", minLength: 1, maxLength: 8000 },
          },
        },
      },
    },
    async (req) => {
      const ids = req.query.ids.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 200);
      return { prices: await latestPrices(sql, req.query.store, req.query.locationId, ids) };
    },
  );
}
