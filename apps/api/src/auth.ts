/**
 * Who is calling. Shoppers sign in with a Supabase email magic link in the web
 * app; it sends the Supabase access token (a JWT) as `Authorization: Bearer …`,
 * and we check it here without calling Supabase:
 *
 *   SUPABASE_URL         -> the project's public signing keys (JWKS), cached
 *   SUPABASE_JWT_SECRET  -> projects still on the older shared-secret (HS256) keys
 *   AUTH_DEV=1           -> developer sign-in with no email, for testing on this
 *                           computer without a Supabase project. Never in production.
 *
 * Extensions don't use these tokens: they get their own device token when the
 * shopper links them (see accounts.ts).
 */
import { randomBytes } from "node:crypto";
import { createRemoteJWKSet, jwtVerify, SignJWT, type JWTPayload, type JWTVerifyGetKey } from "jose";

export interface Identity {
  /** The sign-in provider's user id */
  subject: string;
  email: string | null;
}

export interface Auth {
  /** The identity in a valid, unexpired token, or null */
  verify(token: string): Promise<Identity | null>;
  /** Only with AUTH_DEV=1: a token for this email, no email sent */
  devSignIn?: (email: string) => Promise<string>;
  /** What the web app needs to show the right sign-in */
  publicConfig: { supabase: { url: string; anonKey: string } | null; dev: boolean };
}

export interface AuthOptions {
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  supabaseJwtSecret?: string;
  dev?: boolean;
  /** For tests: signing keys instead of fetching the project's JWKS */
  jwks?: JWTVerifyGetKey;
}

const DEV_ISSUER = "basketwise-dev";
const DEV_TTL = "12h";

export function authFromEnv(env = process.env): Auth {
  const dev = env.AUTH_DEV === "1" || env.AUTH_DEV === "true";
  if (dev && env.NODE_ENV === "production") throw new Error("AUTH_DEV can't be used in production");
  return createAuth({
    supabaseUrl: env.SUPABASE_URL?.replace(/\/+$/, "") || undefined,
    supabaseAnonKey: env.SUPABASE_ANON_KEY || undefined,
    supabaseJwtSecret: env.SUPABASE_JWT_SECRET || undefined,
    dev,
  });
}

export function createAuth(o: AuthOptions): Auth {
  const issuer = o.supabaseUrl ? `${o.supabaseUrl}/auth/v1` : undefined;
  const jwks = o.jwks ?? (o.supabaseUrl ? createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`)) : undefined);
  const secret = o.supabaseJwtSecret ? new TextEncoder().encode(o.supabaseJwtSecret) : undefined;
  // A fresh key each run: developer sign-ins end when the API restarts.
  const devKey = o.dev ? new Uint8Array(randomBytes(32)) : undefined;

  const identity = (p: JWTPayload): Identity | null =>
    typeof p.sub === "string" && p.sub
      ? { subject: p.sub, email: typeof p.email === "string" ? p.email.toLowerCase() : null }
      : null;

  const attempts: ((t: string) => Promise<JWTPayload>)[] = [];
  if (jwks && issuer) {
    attempts.push(async (t) => (await jwtVerify(t, jwks, { issuer, audience: "authenticated" })).payload);
  }
  if (secret) {
    attempts.push(
      async (t) =>
        (await jwtVerify(t, secret, { algorithms: ["HS256"], audience: "authenticated", ...(issuer ? { issuer } : {}) }))
          .payload,
    );
  }
  if (devKey) {
    attempts.push(async (t) => (await jwtVerify(t, devKey, { algorithms: ["HS256"], issuer: DEV_ISSUER })).payload);
  }

  return {
    async verify(token) {
      for (const attempt of attempts) {
        try {
          const id = identity(await attempt(token));
          if (id) return id;
        } catch {
          // not this kind of token, or invalid: try the next
        }
      }
      return null;
    },
    devSignIn: devKey
      ? (email) =>
          new SignJWT({ email: email.toLowerCase() })
            .setProtectedHeader({ alg: "HS256" })
            .setSubject(`dev:${email.toLowerCase()}`)
            .setIssuer(DEV_ISSUER)
            .setIssuedAt()
            .setExpirationTime(DEV_TTL)
            .sign(devKey)
      : undefined,
    publicConfig: {
      supabase: o.supabaseUrl && o.supabaseAnonKey ? { url: o.supabaseUrl, anonKey: o.supabaseAnonKey } : null,
      dev: Boolean(devKey),
    },
  };
}
