import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Sql } from "./index.ts";

const dir = join(dirname(fileURLToPath(import.meta.url)), "../migrations");

/** Apply migrations/*.sql in order, once each, all in one transaction. Returns the files applied. */
export async function runMigrations(sql: Sql): Promise<string[]> {
  // One runner at a time (two API processes, or parallel test files, starting together).
  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext('basketwise migrations'))`;
    return apply(tx as unknown as Sql);
  });
}

async function apply(sql: Sql): Promise<string[]> {
  await sql`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`;
  const done = new Set((await sql<{ name: string }[]>`SELECT name FROM schema_migrations`).map((r) => r.name));
  const applied: string[] = [];
  for (const file of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort()) {
    if (done.has(file)) continue;
    const body = await readFile(join(dir, file), "utf8");
    await sql.unsafe(body);
    await sql`INSERT INTO schema_migrations (name) VALUES (${file})`;
    applied.push(file);
  }
  return applied;
}
