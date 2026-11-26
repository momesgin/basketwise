/**
 * Talking to the Basketwise extension, when the shopper has it installed
 * (desktop Chrome). Without it, the app falls back to the collector queue,
 * and later to shared cached prices only.
 */
const EXTENSION_ID: string = import.meta.env.VITE_EXTENSION_ID ?? "goilamkabhminfgbopopbigbbmchbfkm";

interface ChromeRuntime {
  sendMessage(id: string, msg: unknown, cb: (reply: unknown) => void): void;
  lastError?: { message?: string };
}
const runtime = (): ChromeRuntime | undefined =>
  (globalThis as { chrome?: { runtime?: ChromeRuntime } }).chrome?.runtime;

function send<T>(msg: unknown, timeoutMs: number): Promise<T | null> {
  const rt = runtime();
  if (!rt?.sendMessage) return Promise.resolve(null);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), timeoutMs);
    try {
      rt.sendMessage(EXTENSION_ID, msg, (reply) => {
        clearTimeout(timer);
        resolve(rt.lastError ? null : ((reply as T) ?? null));
      });
    } catch {
      clearTimeout(timer);
      resolve(null);
    }
  });
}

export interface ExtensionInfo {
  version: string;
  /** Linked to an account, so it shares the prices it sees */
  linked: boolean;
  account: string;
  helpOthers: boolean;
}

/** The installed extension, or null when there isn't one. */
export async function extensionHello(): Promise<ExtensionInfo | null> {
  const r = await send<{ ok: boolean } & Partial<ExtensionInfo>>({ type: "hello" }, 1500);
  return r?.ok
    ? { version: r.version ?? "?", linked: Boolean(r.linked), account: r.account ?? "", helpOthers: Boolean(r.helpOthers) }
    : null;
}

/** Give the extension its device token, so it shares prices as this account. */
export async function extensionLink(token: string, account: string): Promise<boolean> {
  return Boolean((await send<{ ok: boolean }>({ type: "link", token, account }, 3000))?.ok);
}

export async function extensionUnlink(): Promise<boolean> {
  return Boolean((await send<{ ok: boolean }>({ type: "unlink" }, 3000))?.ok);
}

/**
 * After the shopper's own check: if they opted in, the extension refreshes a few
 * stale items other shoppers track. Nothing to wait for; it does nothing when off.
 */
export function extensionHelp(store: string, storeId: string): void {
  void send({ type: "help", store, storeId }, 300_000);
}

export interface ExtensionProduct {
  storeProductId: string;
  name: string;
  price: number;
  fetchedAt: string;
  [k: string]: unknown;
}

export interface ExtensionSearch {
  ok: boolean;
  products?: ExtensionProduct[];
  error?: string;
  blocked?: boolean;
}

/** One store search in the shopper's browser. Waits out the store's pacing, so it can take a while. */
export async function extensionSearch(store: string, storeId: string, query: string): Promise<ExtensionSearch> {
  const r = await send<ExtensionSearch>({ type: "search", store, storeId, query, limit: 24 }, 120_000);
  return r ?? { ok: false, error: "the extension didn't answer" };
}
