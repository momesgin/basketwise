// Long-polls the Basketwise bridge on this computer for store requests, runs
// each one inside a normal tab of that store, and posts the response back.
const BRIDGE = "http://127.0.0.1:3002";
const HEADERS = { "x-basketwise": "1" };
const PAUSE_BETWEEN_TASKS_MS = 800;

const statusEl = document.getElementById("status");
const logEl = document.getElementById("log");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function status(text) {
  statusEl.textContent = text;
}
function log(text) {
  const line = `${new Date().toLocaleTimeString()}  ${text}\n`;
  logEl.textContent = (line + logEl.textContent).slice(0, 20000);
}

async function waitForLoad(tabId) {
  for (let i = 0; i < 60; i++) {
    const tab = await chrome.tabs.get(tabId);
    if (tab.status === "complete") return;
    await sleep(500);
  }
}

// One background tab per store origin, reused across searches.
const tabs = new Map();
async function storeTab(origin) {
  const known = tabs.get(origin);
  if (known) {
    try {
      await chrome.tabs.get(known);
      return known;
    } catch {
      tabs.delete(origin);
    }
  }
  const [open] = await chrome.tabs.query({ url: `${origin}/*` });
  const tab = open ?? (await chrome.tabs.create({ url: `${origin}/`, active: false }));
  tabs.set(origin, tab.id);
  await waitForLoad(tab.id);
  if (!open) await sleep(4000); // first visit: let the store's own scripts finish setting up
  return tab.id;
}

// Runs in the store's page, exactly like the page's own scripts would fetch.
async function fetchInPage(task) {
  try {
    const res = await fetch(task.url, task.kind === "json" ? { headers: { accept: "application/json" } } : {});
    if (!res.ok) return { ok: false, status: res.status, error: `HTTP ${res.status}` };
    if (task.kind === "json") return { ok: true, status: res.status, body: await res.json() };
    const html = await res.text();
    const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    if (!m) return { ok: false, status: res.status, error: "the page had no product data (bot check page?)" };
    // Send back only the product tiles, not the whole page.
    const tiles = [];
    const walk = (o) => {
      if (Array.isArray(o)) return o.forEach(walk);
      if (!o || typeof o !== "object") return;
      for (const [k, v] of Object.entries(o)) {
        if (k === "productTiles" && Array.isArray(v)) tiles.push(...v);
        else walk(v);
      }
    };
    walk(JSON.parse(m[1]));
    return { ok: true, status: res.status, body: { productTiles: tiles } };
  } catch (e) {
    return { ok: false, status: 0, error: String(e) };
  }
}

async function runTask(task) {
  const tabId = await storeTab(task.origin);
  const exec = async () => {
    const [frame] = await chrome.scripting.executeScript({
      target: { tabId },
      world: "MAIN",
      func: fetchInPage,
      args: [task],
    });
    return frame?.result ?? { ok: false, status: 0, error: "no result from the page" };
  };
  // A store tab opened moments ago may still be settling (cookies, the site's
  // own bot check). Retry with growing pauses, reloading the tab once.
  let result = await exec();
  for (let attempt = 1; attempt <= 3 && !result.ok && result.status !== 403; attempt++) {
    log(`retrying ${new URL(task.origin).hostname} (${result.error})`);
    if (attempt === 2) {
      await chrome.tabs.reload(tabId);
      await waitForLoad(tabId);
    }
    await sleep(3000 * attempt);
    result = await exec();
  }
  return { id: task.id, ...result };
}

async function loop() {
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
      const task = await res.json();
      status(`Searching ${new URL(task.origin).hostname}…`);
      const result = await runTask(task).catch((e) => ({ id: task.id, ok: false, status: 0, error: String(e) }));
      log(`${result.ok ? "ok " : "ERR"} ${new URL(task.url).host} ${decodeURIComponent(task.url.split(/[?&](?:q|search-bar)=/)[1]?.split("&")[0] ?? "")}${result.ok ? "" : `  ${result.error}`}`);
      await fetch(`${BRIDGE}/bridge/result`, {
        method: "POST",
        headers: { ...HEADERS, "content-type": "application/json" },
        body: JSON.stringify(result),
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

loop();
