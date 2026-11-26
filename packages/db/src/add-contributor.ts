/**
 * Make a developer collector token, for a script on your own computer to send
 * prices with (POST /api/prices).
 *   pnpm contributor:add "Mo's Mac"
 * The token is printed once. Only its hash is stored. Shoppers' extensions don't
 * need this: they get a token when linked from the web app, tied to an account.
 */
import { connect, createContributor } from "./index.ts";

const [label] = process.argv.slice(2);
if (!label) {
  console.error('Usage: pnpm contributor:add "<label>"');
  process.exit(1);
}
const sql = connect();
try {
  const { id, token } = await createContributor(sql, "collector", label);
  console.log(`Contributor ${id} (${label}). Token, shown once:\n${token}`);
} finally {
  await sql.end();
}
