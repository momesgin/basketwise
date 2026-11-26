import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connect, HELP_PER_DAY, runMigrations, type Sql } from "@app/db";
import { bearer, runTag, shopper, testApp } from "./helpers.ts";

/** Needs TEST_DATABASE_URL, like prices.test.ts. */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("accounts, linked extensions and help-others tasks", () => {
  let sql: Sql;
  let app: FastifyInstance;
  const run = runTag();
  const loc = `t${run}`;

  beforeAll(async () => {
    sql = connect(url);
    await runMigrations(sql);
    ({ app } = testApp(sql));
  });
  afterAll(async () => {
    await app?.close();
    await sql?.end();
  });

  it("links and unlinks an extension", async () => {
    const mo = await shopper(app, `mo-${run}@example.com`);
    const me = (await app.inject({ method: "GET", url: "/api/me", headers: bearer(mo.session) })).json();
    expect(me.email).toBe(`mo-${run}@example.com`);
    expect(me.devices).toHaveLength(1);
    expect(me.devices[0].label).toContain("Chrome");

    const sendWith = (token: string) =>
      app.inject({
        method: "POST",
        url: "/api/prices",
        headers: bearer(token),
        payload: { store: "saveon", locationId: loc, products: [{ storeProductId: `x-${run}`, name: "X", price: 1, fetchedAt: new Date().toISOString() }] },
      });
    expect((await sendWith(mo.device)).statusCode).toBe(200);

    // Someone else can't unlink it, and the device token isn't a sign-in.
    const eve = await shopper(app, `eve-${run}@example.com`);
    expect((await app.inject({ method: "DELETE", url: `/api/devices/${mo.deviceId}`, headers: bearer(eve.session) })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/api/me", headers: bearer(mo.device) })).statusCode).toBe(401);

    expect((await app.inject({ method: "DELETE", url: `/api/devices/${mo.deviceId}`, headers: bearer(mo.session) })).json()).toEqual({ ok: true });
    expect((await sendWith(mo.device)).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/api/me", headers: bearer(mo.session) })).json().devices).toHaveLength(0);
  });

  it("hands stale confirmed items to one helper at a time, at most 20 a day per account per store", async () => {
    // Someone's list has 25 confirmed Save-On products at this location, priced 2 days ago.
    const { id: locId } = (await sql<{ id: number }[]>`
      INSERT INTO store_locations (store_id, location_id, name) VALUES ('saveon', ${`${loc}h`}, 'test') RETURNING id`)[0]!;
    const { id: itemId } = (await sql<{ id: number }[]>`INSERT INTO user_items (text) VALUES ('stuff') RETURNING id`)[0]!;
    const old = new Date(Date.now() - 2 * 24 * 3600_000);
    for (let i = 0; i < 25; i++) {
      const { id: pid } = (await sql<{ id: number }[]>`
        INSERT INTO products (store_id, store_product_id, name) VALUES ('saveon', ${`p${i}-${run}`}, ${`Product ${i}`}) RETURNING id`)[0]!;
      await sql`INSERT INTO price_snapshots (product_id, store_location_id, price, fetched_at) VALUES (${pid}, ${locId}, 2.5, ${old})`;
      const { id: ui } = i === 0 ? { id: itemId } : (await sql<{ id: number }[]>`INSERT INTO user_items (text) VALUES ('stuff') RETURNING id`)[0]!;
      await sql`
        INSERT INTO item_matches (user_item_id, store_id, verdict, proposed, confirmed_product_id, status)
        VALUES (${ui}, 'saveon', 'exact', ${[pid]}, ${pid}, 'confirmed')`;
    }
    const tasks = (token: string, limit = 20) =>
      app.inject({ method: "GET", url: `/api/tasks?store=saveon&locationId=${loc}h&limit=${limit}`, headers: bearer(token) });

    const helper = await shopper(app, `helper-${run}@example.com`);
    const helpersOtherBrowser = await shopper(app, `helper-${run}@example.com`);
    const second = await shopper(app, `second-${run}@example.com`);

    const a = (await tasks(helper.device, 12)).json();
    expect(a.tasks).toHaveLength(12);
    expect(a.tasks[0]).toEqual({ storeProductId: expect.stringContaining(run), query: expect.stringContaining("Product") });
    expect(a.leftToday).toBe(HELP_PER_DAY - 12);

    // The same account from another browser shares the daily cap, and never gets the same items.
    const b = (await tasks(helpersOtherBrowser.device, 20)).json();
    expect(b.tasks).toHaveLength(8);
    expect(b.leftToday).toBe(0);
    const given = new Set([...a.tasks, ...b.tasks].map((t: { storeProductId: string }) => t.storeProductId));
    expect(given.size).toBe(20);

    // A second helper gets what's left; then nothing is stale and unassigned.
    const c = (await tasks(second.device, 20)).json();
    expect(c.tasks).toHaveLength(5);
    expect(c.tasks.every((t: { storeProductId: string }) => !given.has(t.storeProductId))).toBe(true);
    expect((await tasks(second.device, 20)).json().tasks).toHaveLength(0);

    // Sending the price marks the task done.
    const t = c.tasks[0];
    const sent = await app.inject({
      method: "POST",
      url: "/api/prices",
      headers: bearer(second.device),
      payload: { store: "saveon", locationId: `${loc}h`, products: [{ storeProductId: t.storeProductId, name: t.query, price: 2.59, fetchedAt: new Date().toISOString() }] },
    });
    expect(sent.json().accepted).toBe(1);
    const [done] = await sql`
      SELECT h.done_at FROM help_tasks h JOIN products p ON p.id = h.product_id WHERE p.store_product_id = ${t.storeProductId}`;
    expect(done!.done_at).not.toBeNull();

    // Without a device token there are no tasks.
    expect((await tasks(helper.session)).statusCode).toBe(401);
  });
});
