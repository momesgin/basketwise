/**
 * How often this browser may ask one store for anything. Pure functions, so
 * they're tested in Node; the state lives in chrome.storage.
 *
 *  - at least the config's minIntervalMs between requests, plus up to 20% jitter;
 *  - at most DAILY_CAP requests per store per day (the shopper's own items plus,
 *    if they opt in, at most 20 shared ones);
 *  - after a block (403/429 or a challenge page), nothing for 12 hours, then 24
 *    hours if it happens again before a request succeeds.
 *
 * Helping others (opt-in) has its own, smaller budget: at most HELP_DAILY_CAP
 * shared items per store per day, at most HELP_PER_ROUND at a time and one round
 * an hour, and never the last OWN_RESERVE requests of the day, which stay for
 * the shopper's own list.
 */
export const DAILY_CAP = 60;
const HOUR = 3600_000;

export interface StoreState {
  lastAt: number;
  /** Local date the count belongs to, "2026-11-26" */
  day: string;
  count: number;
  blockedUntil: number;
  strikes: number;
}

export const freshState = (): StoreState => ({ lastAt: 0, day: "", count: 0, blockedUntil: 0, strikes: 0 });

export type Decision =
  | { kind: "go" }
  | { kind: "wait"; ms: number }
  | { kind: "refuse"; reason: string };

export const dayOf = (now: number) => {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export function decide(s: StoreState, minIntervalMs: number, now: number, jitter = Math.random()): Decision {
  if (s.blockedUntil > now) {
    return { kind: "refuse", reason: `the store refused us; paused until ${new Date(s.blockedUntil).toLocaleString()}` };
  }
  if (s.day === dayOf(now) && s.count >= DAILY_CAP) {
    return { kind: "refuse", reason: `reached today's limit of ${DAILY_CAP} requests to this store` };
  }
  const wait = s.lastAt + minIntervalMs * (1 + 0.2 * jitter) - now;
  return wait > 0 ? { kind: "wait", ms: Math.ceil(wait) } : { kind: "go" };
}

/** The state after a request finished with this outcome. */
export function record(s: StoreState, blocked: boolean, now: number): StoreState {
  const day = dayOf(now);
  const count = (s.day === day ? s.count : 0) + 1;
  if (!blocked) return { ...s, lastAt: now, day, count, strikes: 0 };
  const strikes = s.strikes + 1;
  return { lastAt: now, day, count, strikes, blockedUntil: now + (strikes >= 2 ? 24 : 12) * HOUR };
}

export const HELP_DAILY_CAP = 20;
export const HELP_PER_ROUND = 5;
export const HELP_EVERY_MS = HOUR;
export const OWN_RESERVE = 20;

export interface HelpState {
  day: string;
  count: number;
  lastRunAt: number;
}

export const freshHelp = (): HelpState => ({ day: "", count: 0, lastRunAt: 0 });

/** How many shared items this browser may refresh at a store right now. */
export function helpBudget(h: HelpState, s: StoreState, now: number): number {
  if (s.blockedUntil > now || now - h.lastRunAt < HELP_EVERY_MS) return 0;
  const today = dayOf(now);
  const helped = h.day === today ? h.count : 0;
  const used = s.day === today ? s.count : 0;
  return Math.max(0, Math.min(HELP_PER_ROUND, HELP_DAILY_CAP - helped, DAILY_CAP - OWN_RESERVE - used));
}

/** The help state after a round that refreshed `done` items. */
export function recordHelp(h: HelpState, done: number, now: number): HelpState {
  const day = dayOf(now);
  return { day, count: (h.day === day ? h.count : 0) + done, lastRunAt: now };
}
