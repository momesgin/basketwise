/**
 * The extension's service worker. The Basketwise web app talks to it with
 * chrome.runtime.sendMessage(EXTENSION_ID, …); only the sites listed under
 * externally_connectable in the manifest can.
 *
 *   { type: "hello" }                                   -> { ok, version, sharing }
 *   { type: "search", store, storeId, query, limit? }   -> SearchOutcome
 */
import type { StoreId } from "@app/shared";
import { search } from "./engine.ts";
import { getSettings } from "./storage.ts";

const STORES: StoreId[] = ["saveon", "superstore", "loblaws"];

chrome.action.onClicked.addListener(() => void chrome.runtime.openOptionsPage());

type Msg =
  | { type: "hello" }
  | { type: "search"; store: StoreId; storeId: string; query: string; limit?: number };

function valid(m: unknown): m is Msg {
  if (!m || typeof m !== "object") return false;
  const x = m as Record<string, unknown>;
  if (x.type === "hello") return true;
  return (
    x.type === "search" &&
    STORES.includes(x.store as StoreId) &&
    typeof x.storeId === "string" &&
    /^[\w-]{1,40}$/.test(x.storeId) &&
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
  const work =
    msg.type === "hello"
      ? getSettings().then((s) => ({ ok: true, version: chrome.runtime.getManifest().version, sharing: Boolean(s.token) }))
      : search(msg.store, msg.storeId, msg.query, msg.limit);
  work.then(reply, (e: unknown) => reply({ ok: false, error: String(e) }));
  return true; // answer asynchronously
});
