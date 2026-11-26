import type { StoreId } from "@app/shared";
import { BUILTIN_CONFIGS, StoreConfig } from "@app/store-config";

/**
 * Store configs: the ones built into this version, replaced by newer ones from
 * the API when they validate. A config is data only (see packages/store-config),
 * so a downloaded one can change endpoints and field paths, never add code.
 * A config naming a site outside this extension's permissions can't be used
 * either: fetchInStoreTab checks that before every request.
 */
const REFRESH_MS = 6 * 3600_000;

type ConfigSet = Record<StoreId, StoreConfig>;

export async function loadConfigs(apiBase: string): Promise<ConfigSet> {
  const { configs, configsAt } = await chrome.storage.local.get(["configs", "configsAt"]);
  const stored = { ...BUILTIN_CONFIGS, ...(configs as Partial<ConfigSet> | undefined) };
  if (typeof configsAt === "number" && Date.now() - configsAt < REFRESH_MS) return stored;
  try {
    const res = await fetch(`${apiBase}/api/configs`);
    if (!res.ok) return stored;
    const body = (await res.json()) as { configs?: unknown[] };
    const next: ConfigSet = { ...stored };
    for (const raw of body.configs ?? []) {
      const parsed = StoreConfig.safeParse(raw);
      if (!parsed.success) continue;
      const cfg = parsed.data;
      if (cfg.version >= (next[cfg.store]?.version ?? 0)) next[cfg.store] = cfg;
    }
    await chrome.storage.local.set({ configs: next, configsAt: Date.now() });
    return next;
  } catch {
    return stored; // API not running: the built-in configs still work
  }
}
