/** Apply migrations/*.sql in order, once each. Plain SQL on purpose: easy to read and to swap for a tool later. */
import { connect, runMigrations } from "./index.ts";

const sql = connect();
try {
  for (const file of await runMigrations(sql)) console.log(`applied ${file}`);
  console.log("database is up to date");
} finally {
  await sql.end();
}
