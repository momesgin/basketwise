import type { Product, StoreInfo } from "@app/shared";

/**
 * Every store implements the same small interface. The matcher only ever
 * talks to this, so adding T&T or Costco later doesn't touch matching code.
 */
export interface StoreAdapter {
  info: StoreInfo;
  search(query: string, opts?: { limit?: number }): Promise<Product[]>;
  /** Release browsers or sockets. Safe to call more than once. */
  close(): Promise<void>;
}

export class StoreBlockedError extends Error {
  constructor(store: string, detail: string) {
    super(`${store} blocked the request: ${detail}`);
    this.name = "StoreBlockedError";
  }
}
