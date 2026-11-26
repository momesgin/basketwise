/**
 * Accounts, linking extensions, and "help others" tasks.
 *
 *   GET    /api/auth/config         -> { supabase: { url, anonKey } | null, dev }
 *   POST   /api/auth/dev            { email } -> { accessToken }        (AUTH_DEV=1 only)
 *   GET    /api/me                  signed in -> { email, devices: [...] }
 *   POST   /api/devices             signed in, { name } -> { id, label, token }
 *          The web app hands the token to the extension, which sends prices with it.
 *   DELETE /api/devices/:id         signed in -> { ok }                 unlink an extension
 *   GET    /api/tasks?store&locationId&limit   extension token -> { tasks: [{ storeProductId, query }], leftToday }
 *          Stale items other shoppers confirmed, for an extension whose shopper opted in to help.
 */
import { randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  contributorByToken,
  createContributor,
  disableDevice,
  HELP_PER_DAY,
  leaseHelpTasks,
  listDevices,
  upsertUser,
  type Contributor,
  type Sql,
  type User,
} from "@app/db";
import type { StoreId } from "@app/shared";
import type { Auth } from "./auth.ts";
import { STORES } from "./product-in.ts";

const MAX_DEVICES = 10;

const bearer = (req: FastifyRequest) => /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1];

/** The signed-in account, or null after answering 401. */
export function requireUser(sql: Sql, auth: Auth) {
  return async (req: FastifyRequest, reply: FastifyReply): Promise<User | null> => {
    const token = bearer(req);
    const id = token ? await auth.verify(token) : null;
    const user = id ? await upsertUser(sql, id.subject, id.email) : null;
    if (!user) {
      void reply.code(401).send({ error: "please sign in" });
      return null;
    }
    return user;
  };
}

/**
 * The contributor behind a device token, or null after answering 401. An
 * extension's token only works while it's linked to an account; developer
 * collector tokens (pnpm contributor:add) have no account.
 */
export function requireContributor(sql: Sql) {
  return async (req: FastifyRequest, reply: FastifyReply): Promise<Contributor | null> => {
    const token = bearer(req);
    const who = token ? await contributorByToken(sql, token) : null;
    if (!who || (who.kind === "extension" && who.userId == null)) {
      void reply.code(401).send({ error: "link this extension to your Basketwise account first" });
      return null;
    }
    return who;
  };
}

export function registerAccountRoutes(app: FastifyInstance, sql: Sql, auth: Auth): void {
  const signedIn = requireUser(sql, auth);
  const device = requireContributor(sql);

  app.get("/api/auth/config", async () => auth.publicConfig);

  if (auth.devSignIn) {
    const devSignIn = auth.devSignIn;
    app.post<{ Body: { email: string } }>(
      "/api/auth/dev",
      {
        schema: {
          body: {
            type: "object",
            required: ["email"],
            additionalProperties: false,
            properties: { email: { type: "string", minLength: 3, maxLength: 200, pattern: "^[^@\\s]+@[^@\\s]+$" } },
          },
        },
      },
      async (req) => ({ accessToken: await devSignIn(req.body.email) }),
    );
  }

  app.get("/api/me", async (req, reply) => {
    const user = await signedIn(req, reply);
    if (!user) return reply;
    return { email: user.email, devices: await listDevices(sql, user.id) };
  });

  app.post<{ Body: { name: string } }>(
    "/api/devices",
    {
      schema: {
        body: {
          type: "object",
          required: ["name"],
          additionalProperties: false,
          properties: { name: { type: "string", minLength: 1, maxLength: 60 } },
        },
      },
    },
    async (req, reply) => {
      const user = await signedIn(req, reply);
      if (!user) return reply;
      if ((await listDevices(sql, user.id)).length >= MAX_DEVICES) {
        return reply.code(409).send({ error: `at most ${MAX_DEVICES} linked browsers; unlink one first` });
      }
      // Labels are unique across everyone; the suffix keeps two "Chrome on Mac" apart.
      const label = `${req.body.name} · ${user.email ?? `account ${user.id}`} · ${randomBytes(3).toString("hex")}`;
      const { id, token } = await createContributor(sql, "extension", label, user.id);
      return { id, label, token };
    },
  );

  app.delete<{ Params: { id: string } }>("/api/devices/:id", async (req, reply) => {
    const user = await signedIn(req, reply);
    if (!user) return reply;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || !(await disableDevice(sql, user.id, id))) {
      return reply.code(404).send({ error: "no such linked browser" });
    }
    return { ok: true };
  });

  app.get<{ Querystring: { store: StoreId; locationId: string; limit?: number } }>(
    "/api/tasks",
    {
      schema: {
        querystring: {
          type: "object",
          required: ["store", "locationId"],
          additionalProperties: false,
          properties: {
            store: { type: "string", enum: STORES },
            locationId: { type: "string", minLength: 1, maxLength: 40 },
            limit: { type: "integer", minimum: 1, maximum: HELP_PER_DAY },
          },
        },
      },
    },
    async (req, reply) => {
      const who = await device(req, reply);
      if (!who) return reply;
      const { store, locationId, limit = 5 } = req.query;
      return leaseHelpTasks(sql, who, store, locationId, limit);
    },
  );
}
