import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

/**
 * The local bridge between Node and the Basketwise Chrome extension.
 *
 * Store sites refuse automated clients, but they serve an ordinary browser.
 * So Node never fetches a store itself: it posts a task ("fetch this URL in a
 * saveonfoods.com tab") to this bridge, the extension picks it up, runs the
 * fetch inside a normal tab of that store, and posts back the response.
 *
 * Listens on 127.0.0.1 only. Requests must come from a chrome-extension://
 * origin and carry the x-basketwise header, so ordinary web pages can't use it.
 */

export type BridgeTask =
  | { id: string; kind: "json"; origin: string; url: string }
  | { id: string; kind: "next-data"; origin: string; url: string };

export interface BridgeResult {
  id: string;
  ok: boolean;
  status: number;
  /** Parsed JSON body (json) or the page's __NEXT_DATA__ object (next-data) */
  body?: unknown;
  error?: string;
}

interface Pending {
  task: BridgeTask;
  resolve: (r: BridgeResult) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
}

export class ExtensionBridge {
  private queue: BridgeTask[] = [];
  private pending = new Map<string, Pending>();
  private waiters: ((t: BridgeTask | null) => void)[] = [];
  private server: Server | null = null;
  private seq = 0;
  private lastSeen = 0;

  constructor(
    readonly port = Number(process.env.BRIDGE_PORT ?? 3002),
    private taskTimeoutMs = 60_000,
  ) {}

  /** True when the extension has polled in the last few seconds. */
  get connected(): boolean {
    return Date.now() - this.lastSeen < 35_000;
  }

  async start(): Promise<void> {
    if (this.server) return;
    this.server = createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((resolve, reject) => {
      this.server!.once("error", reject);
      this.server!.listen(this.port, "127.0.0.1", resolve);
    });
  }

  async stop(): Promise<void> {
    for (const w of this.waiters.splice(0)) w(null);
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error("bridge stopped"));
    }
    this.pending.clear();
    // close() alone waits for open sockets, and the extension's keep-alive
    // long-poll never goes idle, so drop the connections too.
    const server = this.server;
    await new Promise<void>((r) => {
      if (!server) return r();
      server.close(() => r());
      server.closeAllConnections();
    });
    this.server = null;
  }

  /** Resolves once the extension is polling, or rejects after timeoutMs. */
  async waitForExtension(timeoutMs = 120_000): Promise<void> {
    const start = Date.now();
    while (!this.connected) {
      if (Date.now() - start > timeoutMs) {
        throw new Error(
          "The Basketwise extension isn't connected. Open Chrome, click the Basketwise icon, and keep the collector tab open.",
        );
      }
      await new Promise((r) => setTimeout(r, 500));
    }
  }

  /** Ask the extension to run one fetch in a tab of `origin`. */
  run(task: Omit<BridgeTask, "id">): Promise<BridgeResult> {
    const full = { ...task, id: `t${++this.seq}` } as BridgeTask;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(full.id);
        this.queue = this.queue.filter((t) => t.id !== full.id);
        reject(new Error(`extension did not answer within ${this.taskTimeoutMs / 1000}s`));
      }, this.taskTimeoutMs);
      this.pending.set(full.id, { task: full, resolve, reject, timer });
      const waiter = this.waiters.shift();
      if (waiter) waiter(full);
      else this.queue.push(full);
    });
  }

  private nextTask(waitMs: number): Promise<BridgeTask | null> {
    const t = this.queue.shift();
    if (t) return Promise.resolve(t);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== done);
        resolve(null);
      }, waitMs);
      const done = (task: BridgeTask | null) => {
        clearTimeout(timer);
        resolve(task);
      };
      this.waiters.push(done);
    });
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const origin = req.headers.origin ?? "";
    const allowed = origin.startsWith("chrome-extension://");
    if (allowed) {
      res.setHeader("access-control-allow-origin", origin);
      res.setHeader("access-control-allow-headers", "content-type, x-basketwise");
      res.setHeader("access-control-allow-methods", "POST, OPTIONS");
    }
    if (req.method === "OPTIONS") return void res.writeHead(allowed ? 204 : 403).end();
    if (!allowed || req.headers["x-basketwise"] !== "1" || req.method !== "POST") {
      return void res.writeHead(403).end();
    }
    this.lastSeen = Date.now();

    if (req.url === "/bridge/next") {
      const task = await this.nextTask(25_000);
      this.lastSeen = Date.now();
      if (!task) return void res.writeHead(204).end();
      res.writeHead(200, { "content-type": "application/json" });
      return void res.end(JSON.stringify(task));
    }

    if (req.url === "/bridge/result") {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      try {
        const result = JSON.parse(Buffer.concat(chunks).toString("utf8")) as BridgeResult;
        const p = this.pending.get(result.id);
        if (p) {
          clearTimeout(p.timer);
          this.pending.delete(result.id);
          p.resolve(result);
        }
        return void res.writeHead(204).end();
      } catch {
        return void res.writeHead(400).end();
      }
    }

    res.writeHead(404).end();
  }
}
