/**
 * Whether a contributed price can go into the shared cache. Pure, so it's easy
 * to test and the same rule can run anywhere.
 *
 *  - Prices must be positive and under $2,000, fetched in the last 48 hours and not in the future.
 *  - A price more than 50% away from the last accepted one is held, unless a different
 *    source sent nearly the same price (within 2%) in the last 48 hours. A source is an
 *    account: two extensions linked to one account count as one source.
 *    One bad source can't move the cheapest basket on its own.
 */
export const MAX_AGE_MS = 48 * 3600_000;
export const BIG_CHANGE = 0.5;
export const SAME_PRICE = 0.02;

export interface PriceCheckInput {
  price: number;
  fetchedAt: Date;
  now: Date;
  /** Who sent it: "user:<id>" for an account, "contributor:<id>" for a developer collector */
  source: string;
  /** The latest accepted price for this product at this location, if any */
  last: number | null;
  /** Held contributions for this product at this location from the last 48 h */
  held: { source: string; price: number }[];
}

export type PriceCheck =
  | { status: "accepted"; reason?: string }
  | { status: "held"; reason: string }
  | { status: "rejected"; reason: string };

export function checkPrice(i: PriceCheckInput): PriceCheck {
  if (!Number.isFinite(i.price) || i.price <= 0 || i.price >= 2000) {
    return { status: "rejected", reason: `price ${i.price} is out of range` };
  }
  const age = i.now.getTime() - i.fetchedAt.getTime();
  if (Number.isNaN(age) || age < -5 * 60_000) return { status: "rejected", reason: "fetched in the future" };
  if (age > MAX_AGE_MS) return { status: "rejected", reason: "fetched more than 48 hours ago" };
  if (i.last == null || Math.abs(i.price - i.last) / i.last <= BIG_CHANGE) return { status: "accepted" };
  const agrees = i.held.some((h) => h.source !== i.source && Math.abs(h.price - i.price) / i.price <= SAME_PRICE);
  if (agrees) return { status: "accepted", reason: "big change confirmed by a second contributor" };
  return {
    status: "held",
    reason: `changed more than 50% from $${i.last.toFixed(2)}; waiting for a second contributor`,
  };
}
