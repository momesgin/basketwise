import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import { authFromEnv, createAuth } from "../src/auth.ts";

const SUPABASE = "https://example-project.supabase.co";

describe("checking sign-in tokens", () => {
  it("accepts a Supabase token signed with the project's keys, and nothing else", async () => {
    const { publicKey, privateKey } = await generateKeyPair("ES256");
    const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "ES256" };
    const auth = createAuth({ supabaseUrl: SUPABASE, supabaseAnonKey: "anon", jwks: createLocalJWKSet({ keys: [jwk] }) });
    const sign = (claims: { iss?: string; aud?: string; exp?: string }) =>
      new SignJWT({ email: "Mo@Example.com" })
        .setProtectedHeader({ alg: "ES256", kid: "k1" })
        .setSubject("6f1c-user")
        .setIssuer(claims.iss ?? `${SUPABASE}/auth/v1`)
        .setAudience(claims.aud ?? "authenticated")
        .setExpirationTime(claims.exp ?? "1h")
        .sign(privateKey);

    expect(await auth.verify(await sign({}))).toEqual({ subject: "6f1c-user", email: "mo@example.com" });
    expect(await auth.verify(await sign({ iss: "https://evil.example/auth/v1" }))).toBeNull();
    expect(await auth.verify(await sign({ aud: "anon" }))).toBeNull();
    expect(await auth.verify(await sign({ exp: "-1m" }))).toBeNull();
    expect(await auth.verify("not.a.token")).toBeNull();
    expect(auth.publicConfig).toEqual({ supabase: { url: SUPABASE, anonKey: "anon" }, dev: false });
    expect(auth.devSignIn).toBeUndefined();
  });

  it("accepts tokens from projects on the older shared secret", async () => {
    const secret = "super-secret-jwt-token-with-at-least-32-characters";
    const auth = createAuth({ supabaseUrl: SUPABASE, supabaseJwtSecret: secret });
    const token = await new SignJWT({ email: "a@b.c" })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject("u1")
      .setIssuer(`${SUPABASE}/auth/v1`)
      .setAudience("authenticated")
      .setExpirationTime("1h")
      .sign(new TextEncoder().encode(secret));
    expect(await auth.verify(token)).toEqual({ subject: "u1", email: "a@b.c" });
    const forged = await new SignJWT({}).setProtectedHeader({ alg: "HS256" }).setSubject("u1")
      .setIssuer(`${SUPABASE}/auth/v1`).setAudience("authenticated").setExpirationTime("1h")
      .sign(new TextEncoder().encode("a-different-secret-of-at-least-32-chars!!"));
    expect(await auth.verify(forged)).toBeNull();
  });

  it("developer sign-in works only for this API run, and never in production", async () => {
    const auth = createAuth({ dev: true });
    const token = await auth.devSignIn!("Dev@Example.com");
    expect(await auth.verify(token)).toEqual({ subject: "dev:dev@example.com", email: "dev@example.com" });
    expect(await createAuth({ dev: true }).verify(token)).toBeNull(); // another run, another key
    expect(createAuth({}).devSignIn).toBeUndefined();
    expect(() => authFromEnv({ AUTH_DEV: "1", NODE_ENV: "production" })).toThrow();
  });
});
