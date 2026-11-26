/**
 * The API the web app talks to. It never fetches store sites itself: it queues
 * work for the collector (which runs where stores answer) and reads results.
 *
 *   POST /api/match            { text, brand?, notes?, stores? } -> { jobId }
 *   GET  /api/match/:jobId     -> { state, result? }
 *   POST /api/confirm          { userItemId, storeId, productId | null }
 *   POST /api/prices, GET /api/prices: the shared price cache (see prices.ts)
 *   GET /api/configs, POST /api/match/step: matching when the extension searches (see match-step.ts)
 */
import Fastify from "fastify";
import { PgBoss } from "pg-boss";
import { confirmMatch, connect } from "@app/db";
import { APP_NAME } from "@app/shared";
import { createJudge } from "@app/matcher";
import { registerMatchStepRoutes } from "./match-step.ts";
import { fastifyOptions } from "./options.ts";
import { registerPriceRoutes } from "./prices.ts";

const MATCH_QUEUE = "match-item"; // keep in sync with apps/collector/src/worker.ts

const url = process.env.DATABASE_URL ?? "postgres://app:app@localhost:5433/groceries";
const sql = connect(url);
const boss = new PgBoss(url);
boss.on("error", (e) => console.error("queue error:", e));
await boss.start();
await boss.createQueue(MATCH_QUEUE);

const app = Fastify({ logger: true, ...fastifyOptions });

app.get("/health", async () => ({ ok: true, app: APP_NAME }));
registerPriceRoutes(app, sql);
registerMatchStepRoutes(app, sql, createJudge());

app.post<{ Body: { text: string; brand?: string; notes?: string; stores?: string[] } }>(
  "/api/match",
  {
    schema: {
      body: {
        type: "object",
        required: ["text"],
        properties: {
          text: { type: "string", minLength: 2, maxLength: 200 },
          brand: { type: "string", maxLength: 80 },
          notes: { type: "string", maxLength: 300 },
          stores: { type: "array", items: { type: "string" } },
        },
      },
    },
  },
  async (req) => {
    const jobId = await boss.send(MATCH_QUEUE, req.body, { retryLimit: 1, expireInSeconds: 300 });
    return { jobId };
  },
);

app.get<{ Params: { jobId: string } }>("/api/match/:jobId", async (req, reply) => {
  const job = await boss.getJobById(MATCH_QUEUE, req.params.jobId);
  if (!job) return reply.code(404).send({ error: "no such job" });
  return { state: job.state, result: job.state === "completed" ? job.output : undefined, error: job.state === "failed" ? job.output : undefined };
});

app.post<{ Body: { userItemId: number; storeId: string; productId: number | null } }>(
  "/api/confirm",
  {
    schema: {
      body: {
        type: "object",
        required: ["userItemId", "storeId", "productId"],
        properties: {
          userItemId: { type: "integer" },
          storeId: { type: "string" },
          productId: { type: ["integer", "null"] },
        },
      },
    },
  },
  async (req) => {
    await confirmMatch(sql, req.body.userItemId, req.body.storeId, req.body.productId);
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
