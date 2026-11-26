/**
 * The API the web app talks to. It never fetches store sites itself: it queues
 * work for the collector (which runs where stores answer) and reads results.
 *
 * Everything about a shopper's list needs sign-in (see auth.ts and accounts.ts).
 *
 *   POST /api/match            signed in, { text, brand?, notes?, stores? } -> { jobId }
 *   GET  /api/match/:jobId     signed in -> { state, result? }
 *   POST /api/confirm          signed in, { userItemId, storeId, productId | null }
 *   /api/auth/*, /api/me, /api/devices, /api/tasks: accounts and linked extensions (see accounts.ts)
 *   POST /api/prices, GET /api/prices: the shared price cache (see prices.ts)
 *   GET /api/configs, POST /api/match/step: matching when the extension searches (see match-step.ts)
 */
import Fastify from "fastify";
import { PgBoss } from "pg-boss";
import { confirmMatch, connect } from "@app/db";
import { APP_NAME } from "@app/shared";
import { createJudge } from "@app/matcher";
import { registerAccountRoutes, requireUser } from "./accounts.ts";
import { authFromEnv } from "./auth.ts";
import { registerMatchStepRoutes } from "./match-step.ts";
import { fastifyOptions } from "./options.ts";
import { registerPriceRoutes } from "./prices.ts";
import { STORES } from "./product-in.ts";

const MATCH_QUEUE = "match-item"; // keep in sync with apps/collector/src/worker.ts

const url = process.env.DATABASE_URL ?? "postgres://app:app@localhost:5433/groceries";
const sql = connect(url);
const boss = new PgBoss(url);
boss.on("error", (e) => console.error("queue error:", e));
await boss.start();
await boss.createQueue(MATCH_QUEUE);

const app = Fastify({ logger: true, ...fastifyOptions });

const auth = authFromEnv();
const signedIn = requireUser(sql, auth);

app.get("/health", async () => ({ ok: true, app: APP_NAME }));
registerAccountRoutes(app, sql, auth);
registerPriceRoutes(app, sql);
registerMatchStepRoutes(app, sql, createJudge(), auth);

app.post<{ Body: { text: string; brand?: string; notes?: string; stores?: string[] } }>(
  "/api/match",
  {
    schema: {
      body: {
        type: "object",
        required: ["text"],
        additionalProperties: false,
        properties: {
          text: { type: "string", minLength: 2, maxLength: 200 },
          brand: { type: "string", maxLength: 80 },
          notes: { type: "string", maxLength: 300 },
          stores: { type: "array", maxItems: 5, items: { type: "string", enum: STORES } },
        },
      },
    },
  },
  async (req, reply) => {
    const user = await signedIn(req, reply);
    if (!user) return reply;
    const jobId = await boss.send(MATCH_QUEUE, { ...req.body, userId: user.id }, { retryLimit: 1, expireInSeconds: 300 });
    return { jobId };
  },
);

app.get<{ Params: { jobId: string } }>("/api/match/:jobId", async (req, reply) => {
  const user = await signedIn(req, reply);
  if (!user) return reply;
  const job = await boss.getJobById<{ userId?: number }>(MATCH_QUEUE, req.params.jobId);
  if (!job || job.data.userId !== user.id) return reply.code(404).send({ error: "no such job" });
  return { state: job.state, result: job.state === "completed" ? job.output : undefined, error: job.state === "failed" ? job.output : undefined };
});

app.post<{ Body: { userItemId: number; storeId: string; productId: number | null } }>(
  "/api/confirm",
  {
    schema: {
      body: {
        type: "object",
        required: ["userItemId", "storeId", "productId"],
        additionalProperties: false,
        properties: {
          userItemId: { type: "integer" },
          storeId: { type: "string" },
          productId: { type: ["integer", "null"] },
        },
      },
    },
  },
  async (req, reply) => {
    const user = await signedIn(req, reply);
    if (!user) return reply;
    const ok = await confirmMatch(sql, user.id, req.body.userItemId, req.body.storeId, req.body.productId);
    if (!ok) return reply.code(404).send({ error: "nothing to confirm: not your item, or not a product we offered" });
    return { ok: true };
  },
);

const port = Number(process.env.PORT ?? 3001);
await app.listen({ port, host: "127.0.0.1" });

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, async () => {
    await app.close();
    await boss.stop();
    await sql.end();
    process.exit(0);
  });
}
