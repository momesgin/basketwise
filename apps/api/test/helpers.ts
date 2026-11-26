import Fastify, { type FastifyInstance } from "fastify";
import { RulesJudge } from "@app/matcher";
import type { Sql } from "@app/db";
import { registerAccountRoutes } from "../src/accounts.ts";
import { createAuth, type Auth } from "../src/auth.ts";
import { registerMatchStepRoutes } from "../src/match-step.ts";
import { fastifyOptions } from "../src/options.ts";
import { registerPriceRoutes } from "../src/prices.ts";

/** The API's routes with developer sign-in and the rules judge, for tests against a real database. */
export function testApp(sql: Sql): { app: FastifyInstance; auth: Auth } {
  const auth = createAuth({ dev: true });
  const app = Fastify(fastifyOptions);
  registerAccountRoutes(app, sql, auth);
  registerPriceRoutes(app, sql);
  registerMatchStepRoutes(app, sql, new RulesJudge(), auth);
  return { app, auth };
}

/** A unique tag per test run, so runs against the same database don't see each other. */
export const runTag = () => `${Date.now()}${Math.floor(Math.random() * 1000)}`;

/** Sign in as this email and link one extension. Returns both tokens. */
export async function shopper(app: FastifyInstance, email: string): Promise<{ session: string; device: string; deviceId: number }> {
  const session = (await app.inject({ method: "POST", url: "/api/auth/dev", payload: { email } })).json().accessToken;
  const linked = (
    await app.inject({ method: "POST", url: "/api/devices", headers: { authorization: `Bearer ${session}` }, payload: { name: "Chrome" } })
  ).json();
  return { session, device: linked.token, deviceId: linked.id };
}

export const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
