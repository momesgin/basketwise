import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connect, createContributor, runMigrations, type Sql } from "@app/db";
import { bearer, runTag, shopper, testApp } from "./helpers.ts";

/**
 * Runs against a real, empty Postgres. Set TEST_DATABASE_URL to run it, e.g.
 *   docker compose up -d db && createdb -h localhost -p 5433 -U app bwtest
 *   TEST_DATABASE_URL=postgres://app:app@localhost:5433/bwtest pnpm test
 * Each run uses its own store location and accounts, so runs don't see each other.
 * Never point it at real data.
 */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("shared price cache API", () => {
  let sql: Sql;
  let app: FastifyInstance;
  let alice: string;
  let alicesLaptop: string;
  let bob: string;
  const now = () => new Date().toISOString();
  const run = runTag();
  const loc = `t${run}`;

  beforeAll(async () => {
    sql = connect(url);
    await runMigrations(sql);
    ({ app } = testApp(sql));
    alice = (await shopper(app, `alice-${run}@example.com`)).device;
    alicesLaptop = (await shopper(app, `alice-${run}@example.com`)).device;
    bob = (await shopper(app, `bob-${run}@example.com`)).device;
  });

  afterAll(async () => {
    await app?.close();
    await sql?.end();
  });

  const send = (token: string | null, price: number, fetchedAt = now(), name = "A2 Partly Skimmed Milk 2%") =>
    app.inject({
      method: "POST",
      url: "/api/prices",
      headers: token ? bearer(token) : {},
      payload: {
        store: "saveon",
        locationId: loc,
        locationName: "test",
        products: [{ storeProductId: `milk-${run}`, name, sizeText: "2 l", price, fetchedAt }],
      },
    });
  const read = async () =>
    (await app.inject({ method: "GET", url: `/api/prices?store=saveon&locationId=${loc}&ids=milk-${run},unknown` })).json()
      .prices;

  it("refuses contributions without a valid token, or from an extension with no account", async () => {
    expect((await send(null, 6.49)).statusCode).toBe(401);
    expect((await send("bw_nope", 6.49)).statusCode).toBe(401);
    const unlinked = (await createContributor(sql, "extension", `unlinked-${run}`)).token;
    expect((await send(unlinked, 6.49)).statusCode).toBe(401);
  });

  it("accepts a first price and serves it with its time", async () => {
    const r = await send(alice, 6.49);
    expect(r.json()).toMatchObject({ accepted: 1, held: 0, rejected: 0 });
    const prices = await read();
    expect(prices).toHaveLength(1);
    expect(prices[0]).toMatchObject({ storeProductId: `milk-${run}`, price: 6.49, sizeText: "2 l", stale: false });
  });

  it("holds a big jump until a second account sees the same price", async () => {
    expect((await send(alice, 0.65)).json()).toMatchObject({ held: 1 });
    expect((await read())[0].price).toBe(6.49);
    // The same account saying it again, even from another browser, isn't a second source.
    expect((await send(alice, 0.65)).json()).toMatchObject({ held: 1 });
    expect((await send(alicesLaptop, 0.65)).json()).toMatchObject({ held: 1 });
    expect((await send(bob, 0.66)).json()).toMatchObject({ accepted: 1 });
    expect((await read())[0].price).toBe(0.66);
  });

  it("doesn't let an extension rename a product everyone shares", async () => {
    await send(bob, 0.66, now(), "Totally Different Product");
    expect((await read())[0].name).toBe("A2 Partly Skimmed Milk 2%");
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
      headers: bearer(alice),
      payload: { store: "walmart", locationId: "1", products: [] },
    });
    expect(r.statusCode).toBe(400);
  });
});
