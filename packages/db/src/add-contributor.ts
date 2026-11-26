/**
 * Make a contributor token, for a collector or an extension to send prices with.
 *   pnpm contributor:add "Mo's Mac" [collector|extension]
 * The token is printed once. Only its hash is stored.
 */
import { connect, createContributor } from "./index.ts";

const [label, kind = "extension"] = process.argv.slice(2);
if (!label || (kind !== "collector" && kind !== "extension")) {
  console.error('Usage: pnpm contributor:add "<label>" [collector|extension]');
  process.exit(1);
}
const sql = connect();
try {
  const { id, token } = await createContributor(sql, kind, label);
  console.log(`Contributor ${id} (${label}). Token, shown once:\n${token}`);
} finally {
  await sql.end();
}
