<script setup lang="ts">
/**
 * First, deliberately plain UI: type one list item, see what each store has,
 * and confirm the exact product yourself. Nothing is ever picked for you.
 */
import { onMounted, ref } from "vue";
import { api, authMode, email, initAuth, signIn, signOut } from "./auth.ts";
import {
  extensionHello,
  extensionHelp,
  extensionLink,
  extensionSearch,
  type ExtensionInfo,
  type ExtensionProduct,
} from "./extension.ts";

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

const signInEmail = ref("");
const signInState = ref<"idle" | "sending" | "sent" | "error">("idle");
const signInError = ref("");
const linkState = ref<"idle" | "linking" | "error">("idle");

onMounted(async () => {
  await initAuth();
  extension.value = await extensionHello();
});

async function submitSignIn() {
  signInState.value = "sending";
  try {
    signInState.value = (await signIn(signInEmail.value.trim())) === "sent" ? "sent" : "idle";
  } catch (e) {
    signInError.value = (e as Error).message;
    signInState.value = "error";
  }
}

/** Make a device token for this browser's extension and hand it over. */
async function linkExtension() {
  linkState.value = "linking";
  try {
    const platform = (navigator as { userAgentData?: { platform?: string } }).userAgentData?.platform || "computer";
    const res = await api("/api/devices", { method: "POST", body: JSON.stringify({ name: `Chrome on ${platform}` }) });
    if (!res.ok) throw new Error(((await res.json()) as { error?: string }).error ?? "couldn't link");
    const { token } = (await res.json()) as { token: string };
    if (!(await extensionLink(token, email.value ?? ""))) throw new Error("the extension didn't answer");
    extension.value = await extensionHello();
    linkState.value = "idle";
  } catch {
    linkState.value = "error";
  }
}

const linkedHere = () => Boolean(extension.value?.linked && extension.value.account === email.value);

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
    const res = await api("/api/match", { method: "POST", body: JSON.stringify({ text: text.value.trim() }) });
    if (!res.ok) throw new Error(((await res.json()) as { error?: string }).error ?? "the check failed");
    const { jobId } = (await res.json()) as { jobId: string };
    for (;;) {
      await new Promise((r) => setTimeout(r, 1500));
      const job = await (await api(`/api/match/${jobId}`)).json();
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
        await api("/api/match/step", {
          method: "POST",
          body: JSON.stringify({
            text: itemText,
            store,
            locationId: storeId,
            queries,
            found,
            ...(userItemId.value != null ? { userItemId: userItemId.value } : {}),
          }),
        })
      ).json()) as { next?: string; userItemId?: number; result?: StoreResult; message?: string; error?: string };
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
      if (!step.result) throw new Error(step.error ?? step.message ?? "the server couldn't judge this item");
      userItemId.value = step.userItemId ?? null;
      results.value.push(step.result);
      break;
    }
  }
  progress.value = "";
  status.value = "done";
  // If the shopper opted in, their extension now refreshes a few items others track (it checks the setting).
  if (extension.value?.helpOthers) for (const { store, storeId } of location.stores) extensionHelp(store, storeId);
}

async function confirm(store: string, productId: number | null) {
  confirmed.value[store] = productId;
  await api("/api/confirm", {
    method: "POST",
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
    <header>
      <h1>Basketwise</h1>
      <span v-if="email" class="muted">{{ email }} · <button class="link" @click="signOut">Sign out</button></span>
    </header>

    <p v-if="authMode === 'loading'" class="muted">Loading…</p>
    <p v-else-if="authMode === 'none'" class="error">
      Sign-in isn't set up on the server. Set SUPABASE_URL and SUPABASE_ANON_KEY, or AUTH_DEV=1 on this computer.
    </p>

    <section v-else-if="!email" class="store">
      <h2>Sign in</h2>
      <p class="muted" v-if="authMode === 'supabase'">We'll email you a link. No password.</p>
      <p class="muted" v-else>Developer sign-in: no email is sent. For testing on this computer.</p>
      <form v-if="signInState !== 'sent'" @submit.prevent="submitSignIn">
        <input v-model="signInEmail" type="email" placeholder="you@example.com" required />
        <button :disabled="signInState === 'sending'">{{ authMode === "supabase" ? "Send link" : "Sign in" }}</button>
      </form>
      <p v-else>Check your email for the sign-in link, then come back to this page.</p>
      <p v-if="signInState === 'error'" class="error">{{ signInError }}</p>
    </section>

    <template v-else>
    <section v-if="extension && !linkedHere()" class="store">
      <p>
        The Basketwise extension is installed in this browser.
        <template v-if="extension.linked">It's linked to {{ extension.account || "a developer token" }}.</template>
        Link it to your account so the prices it finds are shared with other shoppers.
      </p>
      <button :disabled="linkState === 'linking'" @click="linkExtension">Link this browser</button>
      <span v-if="linkState === 'error'" class="error"> Couldn't link. Is the extension up to date?</span>
    </section>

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
    </template>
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
header { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; flex-wrap: wrap; }
form { display: flex; gap: 8px; margin-top: 16px; }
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
