import { parseSize, type Product } from "@app/shared";
import type { Step, StoreConfig, Value } from "./schema.ts";

/**
 * Runs a store config against a store's response. Pure and dependency-light
 * so the same code runs in Node and, bundled, inside the extension.
 */

export interface Vars {
  storeId: string;
  origin: string;
  query?: string;
  limit?: number;
}

type Scalar = string | number | boolean | null;

/** Read "a.b[0].c" from an object. Missing anywhere along the way is null. */
export function getPath(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const part of path.match(/[^.[\]]+/g) ?? []) {
    if (cur == null || typeof cur !== "object") return null;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur ?? null;
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

function applyStep(v: Scalar, step: Step, vars: Vars): Scalar {
  if (typeof step === "string") {
    switch (step) {
      case "isTrue":
        return v === true;
      case "boolean":
        return typeof v === "boolean" ? v : null;
    }
    if (v == null) return null;
    switch (step) {
      case "trim":
        return String(v).trim() || null;
      case "lower":
        return String(v).toLowerCase();
      case "slug":
        return slug(String(v)) || null;
      case "number": {
        const n = typeof v === "number" ? v : Number(v);
        return Number.isFinite(n) ? n : null;
      }
      case "money": {
        const n = typeof v === "number" ? v : Number(String(v).replace(/[^0-9.]/g, ""));
        return Number.isFinite(n) && n > 0 ? n : null;
      }
      case "url":
        try {
          return new URL(String(v), vars.origin).toString();
        } catch {
          return null;
        }
    }
  }
  if (typeof step === "string" || v == null) return null;
  if ("replace" in step) return String(v).replace(new RegExp(step.replace, step.flags), step.with);
  if ("match" in step) return new RegExp(step.match, step.flags).test(String(v)) ? v : null;
  if ("test" in step) {
    const hit = new RegExp(step.test, step.flags).test(String(v));
    return step.negate ? !hit : hit;
  }
  const parts = String(v)
    .split(step.split)
    .map((s) => s.trim());
  const out = step.take === "first" ? parts[0] : parts.slice(1).join(step.joinWith ?? step.split);
  return out || null;
}

function toScalar(v: unknown): Scalar {
  if (v == null) return null;
  if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return v;
  return null;
}

function fill(template: string, item: unknown, vars: Vars, encode: boolean): string | null {
  let missing = false;
  const out = template.replace(/\{([^}]+)\}/g, (_, spec: string) => {
    const [name, ...steps] = spec.split("|");
    let v: Scalar;
    if (name!.startsWith("$")) {
      const key = name!.slice(1) as keyof Vars;
      v = toScalar(vars[key]);
    } else {
      v = toScalar(getPath(item, name!));
    }
    for (const s of steps) v = applyStep(v, s as Step, vars);
    if (v == null || v === "") {
      missing = true;
      return "";
    }
    return encode ? encodeURIComponent(String(v)) : String(v);
  });
  return missing ? null : out;
}

export function evalValue(val: Value, item: unknown, vars: Vars): Scalar {
  let v: Scalar;
  if ("const" in val) return val.const;
  if ("path" in val) v = toScalar(getPath(item, val.path));
  else if ("template" in val) v = fill(val.template, item, vars, false);
  else if ("first" in val) {
    v = null;
    for (const f of val.first) {
      v = evalValue(f, item, vars);
      if (v != null) break;
    }
  } else {
    const parts = val.join.map((j) => evalValue(j, item, vars)).filter((x) => x != null && x !== "");
    v = parts.length ? parts.join(val.sep ?? " ") : null;
  }
  for (const s of val.pipe ?? []) v = applyStep(v, s, vars);
  return v;
}

export function searchUrl(cfg: StoreConfig, vars: Vars): string {
  const url = fill(cfg.search.url, {}, vars, true);
  if (!url) throw new Error(`${cfg.name}: search URL needs a value it wasn't given`);
  return url;
}

/** The raw result items from a response, after skipIf and unique. */
export function selectItems(cfg: StoreConfig, body: unknown): unknown[] {
  let items: unknown[] = [];
  const { path, deep, unique, skipIf } = cfg.items;
  if (path != null) {
    const v = getPath(body, path);
    items = Array.isArray(v) ? v : [];
  } else {
    const walk = (o: unknown): void => {
      if (Array.isArray(o)) return o.forEach(walk);
      if (!o || typeof o !== "object") return;
      for (const [k, v] of Object.entries(o)) {
        if (k === deep && Array.isArray(v)) items.push(...v);
        else walk(v);
      }
    };
    walk(body);
  }
  items = items.filter((it) => it && typeof it === "object" && !skipIf.some((s) => getPath(it, s.path) === s.equals));
  if (unique) {
    const seen = new Set<unknown>();
    items = items.filter((it) => {
      const k = getPath(it, unique);
      if (k == null || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }
  return items;
}

const str = (v: Scalar) => (v == null ? null : String(v));
const num = (v: Scalar) => (typeof v === "number" ? v : null);
const bool = (v: Scalar) => (typeof v === "boolean" ? v : null);

/** One raw item to a Product, or null when it has no id, name or price. */
export function toProduct(cfg: StoreConfig, item: unknown, vars: Vars, fetchedAt: string): Product | null {
  const f = cfg.fields;
  const get = (v: Value | undefined) => (v ? evalValue(v, item, vars) : null);
  const id = str(get(f.storeProductId));
  const name = str(get(f.name));
  const price = num(get(f.price));
  if (!id || !name || price == null) return null;
  const regular = num(get(f.regularPrice));
  const sizeText = str(get(f.sizeText));
  return {
    store: cfg.store,
    storeProductId: id,
    name,
    brand: str(get(f.brand)),
    sizeText,
    size: parseSize(sizeText) ?? parseSize(str(get(f.sizeFallback))),
    category: str(get(f.category)),
    price,
    regularPrice: regular != null && regular > price ? regular : null,
    unitPriceText: str(get(f.unitPriceText)),
    upc: str(get(f.upc)),
    inStock: bool(get(f.inStock)),
    sponsored: get(f.sponsored) === true,
    url: str(get(f.url)),
    imageUrl: str(get(f.imageUrl)),
    fetchedAt,
    raw: item,
  };
}

/** A whole search response to products, in the store's order. */
export function parseSearch(cfg: StoreConfig, body: unknown, vars: Vars, fetchedAt = new Date().toISOString()): Product[] {
  const out = selectItems(cfg, body)
    .map((it) => toProduct(cfg, it, vars, fetchedAt))
    .filter((p): p is Product => p !== null);
  return vars.limit ? out.slice(0, vars.limit) : out;
}
