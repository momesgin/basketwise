import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { confirmMatch, connect, runMigrations, type Sql } from "@app/db";
import { bearer, runTag, shopper, testApp } from "./helpers.ts";

/** Needs TEST_DATABASE_URL, like prices.test.ts. */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("matching with searches done in the browser", () => {
  let sql: Sql;
  let app: FastifyInstance;
  let mo: string;
  let other: string;
  const run = runTag();

  beforeAll(async () => {
    sql = connect(url);
    await runMigrations(sql);
    ({ app } = testApp(sql));
    mo = (await shopper(app, `mo-${run}@example.com`)).session;
    other = (await shopper(app, `other-${run}@example.com`)).session;
  });
  afterAll(async () => {
    await app?.close();
    await sql?.end();
  });

  const step = (body: object, token: string | null = mo) =>
    app.inject({ method: "POST", url: "/api/match/step", headers: token ? bearer(token) : {}, payload: body });
  const milk = {
    storeProductId: `milk-${run}`,
    name: "A2 Partly Skimmed Milk 2% M.F.",
    brand: "A2",
    sizeText: "2 l",
    price: 6.49,
    fetchedAt: new Date().toISOString(),
  };
  const ask = { text: "A2 2% milk", store: "saveon", locationId: "937" };

  it("serves the store configs and the stores to search", async () => {
    const configs = (await app.inject({ method: "GET", url: "/api/configs" })).json().configs;
    expect(configs.map((c: { store: string }) => c.store)).toContain("saveon");
    const loc = (await app.inject({ method: "GET", url: "/api/location" })).json();
    expect(loc.stores.length).toBeGreaterThan(0);
  });

  it("needs sign-in", async () => {
    expect((await step({ ...ask, queries: [], found: [] }, null)).statusCode).toBe(401);
    expect((await step({ ...ask, queries: [], found: [] }, "not-a-token")).statusCode).toBe(401);
  });

  it("asks for a phrasing first, then judges and saves what was found on the shopper's list", async () => {
    const first = (await step({ ...ask, queries: [], found: [] })).json();
    expect(first).toEqual({ next: "a2 2% milk" });

    const done = (await step({ ...ask, queries: [first.next], found: [milk] })).json();
    expect(done.userItemId).toBeGreaterThan(0);
    expect(done.result.verdict).toBe("choose"); // the rules judge never claims an exact match
    expect(done.result.matches[0]).toMatchObject({ name: milk.name, id: expect.any(Number) });
    const [saved] = await sql`
      SELECT m.verdict, m.status, u.email FROM item_matches m
      JOIN user_items i ON i.id = m.user_item_id JOIN users u ON u.id = i.user_id
      WHERE m.user_item_id = ${done.userItemId}`;
    expect(saved).toMatchObject({ verdict: "choose", status: "proposed", email: `mo-${run}@example.com` });

    // Only the owner can add to or confirm this line, and only with a product that was offered.
    const productId = done.result.matches[0].id;
    expect((await step({ ...ask, userItemId: done.userItemId, queries: [first.next], found: [milk] }, other)).statusCode).toBe(404);
    // /api/confirm lives in server.ts (it needs the queue); the function behind it is checked here.
    const { id: otherId } = (await sql<{ id: number }[]>`SELECT id FROM users WHERE email = ${`other-${run}@example.com`}`)[0]!;
    const { id: moId } = (await sql<{ id: number }[]>`SELECT id FROM users WHERE email = ${`mo-${run}@example.com`}`)[0]!;
    expect(await confirmMatch(sql, Number(otherId), done.userItemId, "saveon", productId)).toBe(false);
    expect(await confirmMatch(sql, Number(moId), done.userItemId, "saveon", 999_999_999)).toBe(false);
    expect(await confirmMatch(sql, Number(moId), done.userItemId, "saveon", productId)).toBe(true);
  });

  it("refuses too many phrasings and unknown fields", async () => {
    const tooMany = await step({ ...ask, text: "x milk", queries: ["a", "b", "c", "d"], found: [] });
    expect(tooMany.statusCode).toBe(400);
    const extra = await step({ ...ask, text: "x milk", queries: [], found: [{ ...milk, raw: {} }] });
    expect(extra.statusCode).toBe(400);
  });
});
