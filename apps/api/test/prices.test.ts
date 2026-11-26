import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connect, createContributor, runMigrations, type Sql } from "@app/db";
import { fastifyOptions } from "../src/options.ts";
import { registerPriceRoutes } from "../src/prices.ts";

/**
 * Runs against a real, empty Postgres. Set TEST_DATABASE_URL to run it, e.g.
 *   docker compose up -d db && createdb -h localhost -p 5433 -U app bwtest
 *   TEST_DATABASE_URL=postgres://app:app@localhost:5433/bwtest pnpm test
 * Each run uses its own store location and contributors, so runs don't see each other.
 * Never point it at real data.
 */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("shared price cache API", () => {
  let sql: Sql;
  let app: FastifyInstance;
  let alice: string;
  let bob: string;
  const now = () => new Date().toISOString();
  const run = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const loc = `t${run}`;

  beforeAll(async () => {
    sql = connect(url);
    await runMigrations(sql);
    alice = (await createContributor(sql, "extension", `alice-${run}`)).token;
    bob = (await createContributor(sql, "extension", `bob-${run}`)).token;
    app = Fastify(fastifyOptions);
    registerPriceRoutes(app, sql);
  });

  afterAll(async () => {
    await app?.close();
    await sql?.end();
  });

  const send = (token: string | null, price: number, fetchedAt = now()) =>
    app.inject({
      method: "POST",
      url: "/api/prices",
      headers: token ? { authorization: `Bearer ${token}` } : {},
      payload: {
        store: "saveon",
        locationId: loc,
        locationName: "test",
        products: [{ storeProductId: "00628011256225", name: "A2 Partly Skimmed Milk 2%", sizeText: "2 l", price, fetchedAt }],
      },
    });
  const read = async () =>
    (await app.inject({ method: "GET", url: `/api/prices?store=saveon&locationId=${loc}&ids=00628011256225,unknown` })).json()
      .prices;

  it("refuses contributions without a valid token", async () => {
    expect((await send(null, 6.49)).statusCode).toBe(401);
    expect((await send("bw_nope", 6.49)).statusCode).toBe(401);
  });

  it("accepts a first price and serves it with its time", async () => {
    const r = await send(alice, 6.49);
    expect(r.json()).toMatchObject({ accepted: 1, held: 0, rejected: 0 });
    const prices = await read();
    expect(prices).toHaveLength(1);
    expect(prices[0]).toMatchObject({ storeProductId: "00628011256225", price: 6.49, sizeText: "2 l", stale: false });
  });

  it("holds a big jump until a second contributor sees the same price", async () => {
    expect((await send(alice, 0.65)).json()).toMatchObject({ held: 1 });
    expect((await read())[0].price).toBe(6.49);
    // The same contributor saying it again doesn't count as a second source.
    expect((await send(alice, 0.65)).json()).toMatchObject({ held: 1 });
    expect((await send(bob, 0.66)).json()).toMatchObject({ accepted: 1 });
    expect((await read())[0].price).toBe(0.66);
  });

  it("rejects old, future and impossible prices", async () => {
    const old = new Date(Date.now() - 3 * 24 * 3600_000).toISOString();
    const future = new Date(Date.now() + 3600_000).toISOString();
    for (const r of [await send(bob, 0.7, old), await send(bob, 0.7, future), await send(bob, -1), await send(bob, 5000)]) {
      expect(r.json()).toMatchObject({ accepted: 0, rejected: 1 });
    }
  });

  it("rejects malformed bodies before touching the database", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/api/prices",
      headers: { authorization: `Bearer ${alice}` },
      payload: { store: "walmart", locationId: "1", products: [] },
    });
    expect(r.statusCode).toBe(400);
  });
});
