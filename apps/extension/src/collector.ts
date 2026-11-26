/**
 * Developer tool: lets `pnpm try-list` and `pnpm collector` on this computer use
 * the browser. Long-polls the local bridge (127.0.0.1:3002), runs each request in
 * a store tab, and posts the response back. Pacing for these runs is done on the
 * Node side (PoliteAdapter); shoppers never need this page.
 */
import { fetchInStoreTab, type FetchKind } from "./store-tab.ts";

const BRIDGE = "http://127.0.0.1:3002";
const HEADERS = { "x-basketwise": "1" };
const PAUSE_BETWEEN_TASKS_MS = 800;

interface Task {
  id: string;
  kind: FetchKind;
  origin: string;
  url: string;
}

const statusEl = document.getElementById("status")!;
const logEl = document.getElementById("log")!;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const status = (t: string) => (statusEl.textContent = t);
const log = (t: string) => {
  logEl.textContent = (`${new Date().toLocaleTimeString()}  ${t}\n` + logEl.textContent).slice(0, 20000);
};

async function loop(): Promise<never> {
  let connected = false;
  for (;;) {
    try {
      const res = await fetch(`${BRIDGE}/bridge/next`, { method: "POST", headers: HEADERS });
      if (!connected) {
        connected = true;
        status("Connected to Basketwise. Waiting for searches…");
      }
      if (res.status === 204) continue;
      if (res.status !== 200) throw new Error(`bridge answered HTTP ${res.status}`);
      const task = (await res.json()) as Task;
      status(`Searching ${new URL(task.origin).hostname}…`);
      const result = await fetchInStoreTab(task.kind, task.origin, task.url, log).catch((e: unknown) => ({
        ok: false,
        status: 0,
        error: String(e),
      }));
      const q = decodeURIComponent(task.url.split(/[?&](?:q|search-bar)=/)[1]?.split("&")[0] ?? "");
      log(`${result.ok ? "ok " : "ERR"} ${new URL(task.url).host} ${q}${result.ok ? "" : `  ${"error" in result ? result.error : ""}`}`);
      await fetch(`${BRIDGE}/bridge/result`, {
        method: "POST",
        headers: { ...HEADERS, "content-type": "application/json" },
        body: JSON.stringify({ id: task.id, ...result }),
      });
      status("Connected to Basketwise. Waiting for searches…");
      await sleep(PAUSE_BETWEEN_TASKS_MS);
    } catch {
      connected = false;
      status("Waiting for Basketwise on this computer (run pnpm try-list or pnpm collector)…");
      await sleep(3000);
    }
  }
}

void loop();
