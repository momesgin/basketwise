<script setup lang="ts">
/**
 * First, deliberately plain UI: type one list item, see what each store has,
 * and confirm the exact product yourself. Nothing is ever picked for you.
 */
import { ref } from "vue";
import { extensionHello, extensionSearch, type ExtensionInfo, type ExtensionProduct } from "./extension.ts";

interface Product {
  id: number;
  name: string;
  sizeText: string | null;
  price: number;
  regularPrice: number | null;
  url: string | null;
  imageUrl: string | null;
  /** When the price was read from the store */
  fetchedAt: string;
}
interface StoreResult {
  store: string;
  verdict: "exact" | "choose" | "alternatives" | "not_found";
  reason: string;
  matches: Product[];
  alternatives: Product[];
}

const STORE_NAMES: Record<string, string> = {
  saveon: "Save-On-Foods",
  superstore: "Superstore",
  loblaws: "Loblaws",
};
const VERDICT_LABEL: Record<StoreResult["verdict"], string> = {
  exact: "Exact match",
  choose: "Pick one",
  alternatives: "Not found exactly",
  not_found: "Not found",
};

const text = ref("");
const status = ref<"idle" | "waiting" | "done" | "error">("idle");
const error = ref("");
const userItemId = ref<number | null>(null);
const results = ref<StoreResult[]>([]);
const confirmed = ref<Record<string, number | null>>({});
const extension = ref<ExtensionInfo | null>(null);
const progress = ref("");
const storeErrors = ref<Record<string, string>>({});

async function check() {
  if (text.value.trim().length < 2) return;
  status.value = "waiting";
  results.value = [];
  confirmed.value = {};
  storeErrors.value = {};
  userItemId.value = null;
  try {
    extension.value = await extensionHello();
    if (extension.value) return await checkWithExtension(text.value.trim());
    const res = await fetch("/api/match", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: text.value.trim() }),
    });
    const { jobId } = (await res.json()) as { jobId: string };
    for (;;) {
      await new Promise((r) => setTimeout(r, 1500));
      const job = await (await fetch(`/api/match/${jobId}`)).json();
      if (job.state === "completed") {
        userItemId.value = job.result.userItemId;
        results.value = job.result.results;
        status.value = "done";
        return;
      }
      if (job.state === "failed" || job.state === "cancelled") throw new Error(JSON.stringify(job.error));
    }
  } catch (e) {
    error.value = (e as Error).message;
    status.value = "error";
  }
}

/**
 * The extension searches each store in this browser; the server picks the
 * phrasings, judges what was found, and saves the proposal.
 */
async function checkWithExtension(itemText: string) {
  const location = (await (await fetch("/api/location")).json()) as {
    stores: { store: string; storeId: string; name: string }[];
  };
  for (const { store, storeId } of location.stores) {
    progress.value = `Searching ${STORE_NAMES[store] ?? store} in your browser…`;
    const queries: string[] = [];
    const found: ExtensionProduct[] = [];
    for (;;) {
      const step = (await (
        await fetch("/api/match/step", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            text: itemText,
            store,
            locationId: storeId,
            queries,
            found,
            ...(userItemId.value != null ? { userItemId: userItemId.value } : {}),
          }),
        })
      ).json()) as { next?: string; userItemId?: number; result?: StoreResult; message?: string };
      if (step.next) {
        const r = await extensionSearch(store, storeId, step.next);
        if (!r.ok) {
          storeErrors.value[store] = r.error ?? "the search failed";
          break;
        }
        queries.push(step.next);
        found.push(...(r.products ?? []));
        continue;
      }
      if (!step.result) throw new Error(step.message ?? "the server couldn't judge this item");
      userItemId.value = step.userItemId ?? null;
      results.value.push(step.result);
      break;
    }
  }
  progress.value = "";
  status.value = "done";
}

async function confirm(store: string, productId: number | null) {
  confirmed.value[store] = productId;
  await fetch("/api/confirm", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ userItemId: userItemId.value, storeId: store, productId }),
  });
}

const money = (n: number) => `$${n.toFixed(2)}`;
// Same threshold as the server (STALE_AFTER_MS): older prices are shown, flagged, and not counted.
const STALE_AFTER_MS = 48 * 3600_000;
const isStale = (p: Product) => Date.now() - Date.parse(p.fetchedAt) > STALE_AFTER_MS;
const asOf = (p: Product) =>
  new Date(p.fetchedAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
</script>

<template>
  <main>
    <h1>Basketwise</h1>
    <form @submit.prevent="check">
      <input v-model="text" placeholder="e.g. Lavazza Qualità Rossa ground 250g" autofocus />
      <button :disabled="status === 'waiting'">{{ status === "waiting" ? "Checking stores…" : "Check" }}</button>
    </form>
    <p v-if="status === 'waiting' && extension" class="muted">
      {{ progress || "Checking stores in your browser…" }} Searches are spaced out, so this takes a little while.
    </p>
    <p v-else-if="status === 'waiting'" class="muted">
      The collector is searching each store. Make sure <code>pnpm collector</code> is running, or install the
      Basketwise extension to search from this browser.
    </p>
    <p v-if="status === 'error'" class="error">{{ error }}</p>
    <p v-for="(msg, store) in storeErrors" :key="store" class="error">
      {{ STORE_NAMES[store] ?? store }}: {{ msg }}
    </p>

    <section v-for="r in results" :key="r.store" class="store">
      <h2>
        {{ STORE_NAMES[r.store] ?? r.store }}
        <span :class="['badge', r.verdict]">{{ VERDICT_LABEL[r.verdict] }}</span>
      </h2>
      <p class="muted">{{ r.reason }}</p>
      <ul>
        <li v-for="p in r.matches" :key="p.id" :class="{ picked: confirmed[r.store] === p.id }">
          <img v-if="p.imageUrl" :src="p.imageUrl" alt="" />
          <span class="name">{{ p.name }} <small>{{ p.sizeText }}</small></span>
          <span class="price">
            {{ money(p.price) }}<s v-if="p.regularPrice"> {{ money(p.regularPrice) }}</s>
            <small :class="['asof', { stale: isStale(p) }]">
              {{ isStale(p) ? "may be out of date, " : "" }}as of {{ asOf(p) }}
            </small>
          </span>
          <button @click="confirm(r.store, p.id)">{{ confirmed[r.store] === p.id ? "Confirmed" : "This one" }}</button>
        </li>
      </ul>
      <details v-if="r.alternatives.length">
        <summary>{{ r.alternatives.length }} close alternatives (not the same product)</summary>
        <ul>
          <li v-for="p in r.alternatives" :key="p.id" :class="{ picked: confirmed[r.store] === p.id }">
            <span class="name">{{ p.name }} <small>{{ p.sizeText }}</small></span>
            <span class="price">
              {{ money(p.price) }}
              <small :class="['asof', { stale: isStale(p) }]">
                {{ isStale(p) ? "may be out of date, " : "" }}as of {{ asOf(p) }}
              </small>
            </span>
            <button @click="confirm(r.store, p.id)">Use instead</button>
          </li>
        </ul>
      </details>
      <button v-if="r.matches.length" class="link" @click="confirm(r.store, null)">None of these</button>
    </section>
  </main>
</template>

<style>
:root {
  --fg: #1b1f1d;
  --muted: #5d6763;
  --bg: #ffffff;
  --card: #f4f6f5;
  --accent: #1f7a4d;
  --warn: #9a5b00;
  --bad: #a3262a;
  font-family: system-ui, -apple-system, sans-serif;
  color: var(--fg);
  background: var(--bg);
}
@media (prefers-color-scheme: dark) {
  :root {
    --fg: #e8ecea;
    --muted: #9aa5a0;
    --bg: #121514;
    --card: #1c211f;
    --accent: #4cc38a;
    --warn: #e0a24a;
    --bad: #f07a7d;
  }
}
body { margin: 0; background: var(--bg); }
main { max-width: 640px; margin: 0 auto; padding: 16px; }
form { display: flex; gap: 8px; }
input { flex: 1; padding: 10px; font-size: 16px; border-radius: 8px; border: 1px solid var(--muted); background: var(--bg); color: var(--fg); }
button { padding: 8px 12px; border-radius: 8px; border: 0; background: var(--accent); color: var(--bg); font-weight: 600; cursor: pointer; }
button.link { background: none; color: var(--muted); text-decoration: underline; padding: 4px 0; }
.store { background: var(--card); border-radius: 12px; padding: 12px 16px; margin-top: 16px; }
.store h2 { font-size: 18px; display: flex; gap: 8px; align-items: center; margin: 0 0 4px; }
.badge { font-size: 12px; padding: 2px 8px; border-radius: 99px; border: 1px solid currentColor; }
.badge.exact { color: var(--accent); }
.badge.choose { color: var(--warn); }
.badge.alternatives, .badge.not_found { color: var(--bad); }
ul { list-style: none; padding: 0; margin: 8px 0; }
li { display: flex; gap: 8px; align-items: center; padding: 6px 0; }
li.picked { outline: 2px solid var(--accent); border-radius: 8px; }
li img { width: 40px; height: 40px; object-fit: contain; background: #fff; border-radius: 6px; }
.name { flex: 1; }
.price { font-variant-numeric: tabular-nums; }
.price s { color: var(--muted); font-size: 12px; }
.asof { display: block; color: var(--muted); font-size: 11px; }
.asof.stale { color: var(--warn); }
.muted { color: var(--muted); font-size: 14px; }
.error { color: var(--bad); }
</style>
