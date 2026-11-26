/**
 * The extension's service worker. The Basketwise web app talks to it with
 * chrome.runtime.sendMessage(EXTENSION_ID, …); only the sites listed under
 * externally_connectable in the manifest can.
 *
 *   { type: "hello" }                                   -> { ok, version, linked, account, helpOthers }
 *   { type: "search", store, storeId, query, limit? }   -> SearchOutcome
 *   { type: "link", token, account }                    -> { ok }   the web app linked this browser to an account
 *   { type: "unlink" }                                  -> { ok }
 *   { type: "help", store, storeId }                    -> { ok, refreshed, skipped? }   only if the shopper opted in
 */
import type { StoreId } from "@app/shared";
import { helpOthers, search } from "./engine.ts";
import { getSettings, saveSettings } from "./storage.ts";

const STORES: StoreId[] = ["saveon", "superstore", "loblaws"];

chrome.action.onClicked.addListener(() => void chrome.runtime.openOptionsPage());

type Msg =
  | { type: "hello" }
  | { type: "search"; store: StoreId; storeId: string; query: string; limit?: number }
  | { type: "link"; token: string; account: string }
  | { type: "unlink" }
  | { type: "help"; store: StoreId; storeId: string };

const storeOk = (x: Record<string, unknown>) =>
  STORES.includes(x.store as StoreId) && typeof x.storeId === "string" && /^[\w-]{1,40}$/.test(x.storeId);

function valid(m: unknown): m is Msg {
  if (!m || typeof m !== "object") return false;
  const x = m as Record<string, unknown>;
  if (x.type === "hello" || x.type === "unlink") return true;
  if (x.type === "link") {
    return typeof x.token === "string" && /^bw_[\w-]{20,64}$/.test(x.token) && typeof x.account === "string" && x.account.length <= 200;
  }
  if (x.type === "help") return storeOk(x);
  return (
    x.type === "search" &&
    storeOk(x) &&
    typeof x.query === "string" &&
    x.query.length > 0 &&
    x.query.length <= 200 &&
    (x.limit === undefined || (typeof x.limit === "number" && x.limit > 0 && x.limit <= 48))
  );
}

chrome.runtime.onMessageExternal.addListener((msg: unknown, _sender, reply) => {
  if (!valid(msg)) {
    reply({ ok: false, error: "unknown request" });
    return false;
  }
  handle(msg).then(reply, (e: unknown) => reply({ ok: false, error: String(e) }));
  return true; // answer asynchronously
});

async function handle(msg: Msg): Promise<unknown> {
  switch (msg.type) {
    case "hello": {
      const s = await getSettings();
      return { ok: true, version: chrome.runtime.getManifest().version, linked: Boolean(s.token), account: s.account, helpOthers: s.helpOthers };
    }
    case "search":
      return search(msg.store, msg.storeId, msg.query, msg.limit);
    case "link":
      await saveSettings({ ...(await getSettings()), token: msg.token, account: msg.account });
      return { ok: true };
    case "unlink":
      await saveSettings({ ...(await getSettings()), token: "", account: "" });
      return { ok: true };
    case "help":
      return { ok: true, ...(await helpOthers(msg.store, msg.storeId)) };
  }
}
