import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connect, runMigrations, type Sql } from "@app/db";
import { RulesJudge } from "@app/matcher";
import { registerMatchStepRoutes } from "../src/match-step.ts";
import { fastifyOptions } from "../src/options.ts";

/** Needs TEST_DATABASE_URL, like prices.test.ts. */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("matching with searches done in the browser", () => {
  let sql: Sql;
  let app: FastifyInstance;

  beforeAll(async () => {
    sql = connect(url);
    await runMigrations(sql);
    app = Fastify(fastifyOptions);
    registerMatchStepRoutes(app, sql, new RulesJudge());
  });
  afterAll(async () => {
    await app?.close();
    await sql?.end();
  });

  const step = (body: object) => app.inject({ method: "POST", url: "/api/match/step", payload: body });
  const milk = {
    storeProductId: "00628011256225",
    name: "A2 Partly Skimmed Milk 2% M.F.",
    brand: "A2",
    sizeText: "2 l",
    price: 6.49,
    fetchedAt: new Date().toISOString(),
  };

  it("serves the store configs and the stores to search", async () => {
    const configs = (await app.inject({ method: "GET", url: "/api/configs" })).json().configs;
    expect(configs.map((c: { store: string }) => c.store)).toContain("saveon");
    const loc = (await app.inject({ method: "GET", url: "/api/location" })).json();
    expect(loc.stores.length).toBeGreaterThan(0);
  });

  it("asks for a phrasing first, then judges and saves what was found", async () => {
    const first = (await step({ text: "A2 2% milk", store: "saveon", locationId: "937", queries: [], found: [] })).json();
    expect(first).toEqual({ next: "a2 2% milk" });

    const done = (
      await step({ text: "A2 2% milk", store: "saveon", locationId: "937", queries: [first.next], found: [milk] })
    ).json();
    expect(done.userItemId).toBeGreaterThan(0);
    expect(done.result.verdict).toBe("choose"); // the rules judge never claims an exact match
    expect(done.result.matches[0]).toMatchObject({ name: milk.name, id: expect.any(Number) });
    const [saved] = await sql`SELECT verdict, status FROM item_matches WHERE user_item_id = ${done.userItemId}`;
    expect(saved).toMatchObject({ verdict: "choose", status: "proposed" });
  });

  it("refuses too many phrasings and unknown fields", async () => {
    const tooMany = await step({ text: "x milk", store: "saveon", locationId: "937", queries: ["a", "b", "c", "d"], found: [] });
    expect(tooMany.statusCode).toBe(400);
    const extra = await step({ text: "x milk", store: "saveon", locationId: "937", queries: [], found: [{ ...milk, raw: {} }] });
    expect(extra.statusCode).toBe(400);
  });
});
