/**
 * Signing in. The API says which kind it accepts (GET /api/auth/config):
 *  - Supabase: we email a magic link; clicking it comes back here signed in.
 *  - Developer sign-in (AUTH_DEV=1 on the API): type an email, no email is sent.
 * Every API call then carries the session's access token.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { ref } from "vue";

interface AuthConfig {
  supabase: { url: string; anonKey: string } | null;
  dev: boolean;
}

const DEV_KEY = "basketwise-dev-session";

export const authMode = ref<"loading" | "supabase" | "dev" | "none">("loading");
export const email = ref<string | null>(null);

let supabase: SupabaseClient | null = null;
let devToken: string | null = null;

export async function initAuth(): Promise<void> {
  const cfg = (await (await fetch("/api/auth/config")).json()) as AuthConfig;
  if (cfg.supabase) {
    authMode.value = "supabase";
    supabase = createClient(cfg.supabase.url, cfg.supabase.anonKey, {
      auth: { flowType: "pkce", persistSession: true, detectSessionInUrl: true },
    });
    const { data } = await supabase.auth.getSession();
    email.value = data.session?.user.email ?? null;
    supabase.auth.onAuthStateChange((_event, session) => {
      email.value = session?.user.email ?? null;
    });
  } else if (cfg.dev) {
    authMode.value = "dev";
    try {
      const saved = JSON.parse(localStorage.getItem(DEV_KEY) ?? "null") as { token: string; email: string } | null;
      if (saved) ({ token: devToken, email: email.value } = saved);
    } catch {
      // no saved session
    }
  } else {
    authMode.value = "none";
  }
}

/** Supabase: sends the magic link. Developer mode: signs in at once. */
export async function signIn(address: string): Promise<"sent" | "signed-in"> {
  if (supabase) {
    const { error } = await supabase.auth.signInWithOtp({
      email: address,
      options: { emailRedirectTo: window.location.origin },
    });
    if (error) throw new Error(error.message);
    return "sent";
  }
  const res = await fetch("/api/auth/dev", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: address }),
  });
  if (!res.ok) throw new Error("developer sign-in failed");
  devToken = ((await res.json()) as { accessToken: string }).accessToken;
  email.value = address.toLowerCase();
  try {
    localStorage.setItem(DEV_KEY, JSON.stringify({ token: devToken, email: email.value }));
  } catch {
    // private window: the session lasts until reload
  }
  return "signed-in";
}

export async function signOut(): Promise<void> {
  if (supabase) await supabase.auth.signOut();
  devToken = null;
  email.value = null;
  try {
    localStorage.removeItem(DEV_KEY);
  } catch {
    // nothing saved
  }
}

async function accessToken(): Promise<string | null> {
  if (supabase) return (await supabase.auth.getSession()).data.session?.access_token ?? null;
  return devToken;
}

/** fetch() for the API, signed in. A 401 means the session ended: we sign out so the page asks again. */
export async function api(path: string, init: RequestInit = {}): Promise<Response> {
  const token = await accessToken();
  const headers = new Headers(init.headers);
  if (token) headers.set("authorization", `Bearer ${token}`);
  if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  const res = await fetch(path, { ...init, headers });
  if (res.status === 401 && path !== "/api/auth/dev") await signOut();
  return res;
}
