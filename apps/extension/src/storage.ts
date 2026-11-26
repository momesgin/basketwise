import { freshHelp, freshState, type HelpState, type StoreState } from "./limits.ts";

export interface Settings {
  /** Where the Basketwise API runs. Only this computer for now. */
  apiBase: string;
  /** Device token: set when the shopper links this browser from the web app; empty = don't share prices */
  token: string;
  /** The account it's linked to, for display; empty with a developer token */
  account: string;
  /** Opt-in: also refresh a few stale items other shoppers track (max 20 per store per day) */
  helpOthers: boolean;
}

export const DEFAULT_SETTINGS: Settings = { apiBase: "http://127.0.0.1:3001", token: "", account: "", helpOthers: false };

export interface LogEntry {
  at: number;
  store: string;
  what: string;
  outcome: string;
}

const LOG_MAX = 100;

export async function getSettings(): Promise<Settings> {
  const { settings } = await chrome.storage.local.get("settings");
  return { ...DEFAULT_SETTINGS, ...(settings as Partial<Settings> | undefined) };
}

export async function saveSettings(s: Settings): Promise<void> {
  await chrome.storage.local.set({ settings: s });
}

export async function getStoreState(store: string): Promise<StoreState> {
  const key = `state:${store}`;
  const got = await chrome.storage.local.get(key);
  return { ...freshState(), ...(got[key] as Partial<StoreState> | undefined) };
}

export async function setStoreState(store: string, s: StoreState): Promise<void> {
  await chrome.storage.local.set({ [`state:${store}`]: s });
}

export async function getHelpState(store: string): Promise<HelpState> {
  const key = `help:${store}`;
  const got = await chrome.storage.local.get(key);
  return { ...freshHelp(), ...(got[key] as Partial<HelpState> | undefined) };
}

export async function setHelpState(store: string, h: HelpState): Promise<void> {
  await chrome.storage.local.set({ [`help:${store}`]: h });
}

export async function getLog(): Promise<LogEntry[]> {
  const { log } = await chrome.storage.local.get("log");
  return (log as LogEntry[] | undefined) ?? [];
}

export async function addLog(e: Omit<LogEntry, "at">): Promise<void> {
  const log = await getLog();
  await chrome.storage.local.set({ log: [{ at: Date.now(), ...e }, ...log].slice(0, LOG_MAX) });
}
