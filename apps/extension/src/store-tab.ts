/**
 * Runs one request inside a normal tab of a store, exactly as the store's own
 * page would fetch it. One background tab per store, reused.
 */
export type FetchKind = "json" | "next-data";

export interface FetchResult {
  ok: boolean;
  status: number;
  body?: unknown;
  error?: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitForLoad(tabId: number) {
  for (let i = 0; i < 60; i++) {
    const tab = await chrome.tabs.get(tabId);
    if (tab.status === "complete") return;
    await sleep(500);
  }
}

const tabs = new Map<string, number>();

async function storeTab(origin: string): Promise<number> {
  const known = tabs.get(origin);
  if (known != null) {
    try {
      await chrome.tabs.get(known);
      return known;
    } catch {
      tabs.delete(origin);
    }
  }
  const [open] = await chrome.tabs.query({ url: `${origin}/*` });
  const tab = open ?? (await chrome.tabs.create({ url: `${origin}/`, active: false }));
  tabs.set(origin, tab.id!);
  await waitForLoad(tab.id!);
  if (!open) await sleep(4000); // first visit: let the store's own scripts finish setting up
  return tab.id!;
}

/** Runs in the store's page (MAIN world). Must be self-contained: Chrome serialises it. */
async function fetchInPage(kind: FetchKind, url: string): Promise<FetchResult> {
  try {
    const res = await fetch(url, kind === "json" ? { headers: { accept: "application/json" } } : {});
    if (!res.ok) return { ok: false, status: res.status, error: `HTTP ${res.status}` };
    if (kind === "json") return { ok: true, status: res.status, body: await res.json() };
    const html = await res.text();
    const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    if (!m) return { ok: false, status: res.status, error: "the page had no product data (a check page?)" };
    return { ok: true, status: res.status, body: JSON.parse(m[1]!) };
  } catch (e) {
    return { ok: false, status: 0, error: String(e) };
  }
}

export async function fetchInStoreTab(kind: FetchKind, origin: string, url: string, log?: (s: string) => void): Promise<FetchResult> {
  if (!(await chrome.permissions.contains({ origins: [new URL(url).origin + "/*", origin + "/*"] }))) {
    return { ok: false, status: 0, error: `Basketwise isn't allowed to read ${new URL(url).host}` };
  }
  const tabId = await storeTab(origin);
  const exec = async (): Promise<FetchResult> => {
    const [frame] = await chrome.scripting.executeScript({
      target: { tabId },
      world: "MAIN",
      func: fetchInPage,
      args: [kind, url],
    });
    return (frame?.result as FetchResult | undefined) ?? { ok: false, status: 0, error: "no result from the page" };
  };
  // A tab opened moments ago may still be settling (cookies, the site's own
  // check). Retry with growing pauses, reloading once; never retry a refusal.
  let result = await exec();
  for (let attempt = 1; attempt <= 3 && !result.ok && result.status !== 403 && result.status !== 429; attempt++) {
    log?.(`retrying ${new URL(origin).hostname} (${result.error})`);
    if (attempt === 2) {
      await chrome.tabs.reload(tabId);
      await waitForLoad(tabId);
    }
    await sleep(3000 * attempt);
    result = await exec();
  }
  return result;
}
