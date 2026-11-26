import type { Size, SizeUnit } from "./types.ts";

const UNIT_FACTORS: Record<string, { unit: SizeUnit; factor: number }> = {
  g: { unit: "g", factor: 1 },
  gr: { unit: "g", factor: 1 },
  gram: { unit: "g", factor: 1 },
  grams: { unit: "g", factor: 1 },
  kg: { unit: "g", factor: 1000 },
  lb: { unit: "g", factor: 453.592 },
  lbs: { unit: "g", factor: 453.592 },
  oz: { unit: "g", factor: 28.3495 },
  ml: { unit: "ml", factor: 1 },
  millilitre: { unit: "ml", factor: 1 },
  milliliter: { unit: "ml", factor: 1 },
  l: { unit: "ml", factor: 1000 },
  litre: { unit: "ml", factor: 1000 },
  litres: { unit: "ml", factor: 1000 },
  liters: { unit: "ml", factor: 1000 },
  liter: { unit: "ml", factor: 1000 },
  ea: { unit: "ea", factor: 1 },
  each: { unit: "ea", factor: 1 },
  ct: { unit: "ea", factor: 1 },
  count: { unit: "ea", factor: 1 },
  pk: { unit: "ea", factor: 1 },
  pack: { unit: "ea", factor: 1 },
};

const UNIT_RE = Object.keys(UNIT_FACTORS)
  .sort((a, b) => b.length - a.length)
  .join("|");

// "4 x 115 ml", "4x115ml", "12 x 355 mL"
const MULTI_RE = new RegExp(`(\\d+)\\s*[x×]\\s*(\\d+(?:[.,]\\d+)?)\\s*(${UNIT_RE})\\b`, "i");
// "260 g", "2L", "1.5 kg"
const SINGLE_RE = new RegExp(`(\\d+(?:[.,]\\d+)?)\\s*(${UNIT_RE})\\b`, "i");

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Find the first size in free text. Returns null when there isn't one. */
export function parseSize(text: string | null | undefined): Size | null {
  if (!text) return null;
  const multi = MULTI_RE.exec(text);
  if (multi) {
    const u = UNIT_FACTORS[multi[3]!.toLowerCase()]!;
    const count = Number(multi[1]);
    const each = round(Number(multi[2]!.replace(",", ".")) * u.factor);
    return { count, each, unit: u.unit, total: round(count * each) };
  }
  const single = SINGLE_RE.exec(text);
  if (single) {
    const u = UNIT_FACTORS[single[2]!.toLowerCase()]!;
    const each = round(Number(single[1]!.replace(",", ".")) * u.factor);
    return { count: 1, each, unit: u.unit, total: each };
  }
  return null;
}

/** Remove size expressions from text, for building search queries. */
export function stripSize(text: string): string {
  return text.replace(MULTI_RE, " ").replace(SINGLE_RE, " ").replace(/\s+/g, " ").trim();
}

/**
 * Same size? Allows 3% slack for rounding (454 g vs 1 lb) but never treats a
 * multipack as the single item or vice versa.
 */
export function sameSize(a: Size, b: Size): boolean {
  if (a.unit !== b.unit || a.count !== b.count) return false;
  return Math.abs(a.total - b.total) / Math.max(a.total, b.total) <= 0.03;
}

export function formatSize(s: Size): string {
  const fmt = (n: number, unit: SizeUnit) => {
    if (unit === "g" && n >= 1000) return `${round(n / 1000)} kg`;
    if (unit === "ml" && n >= 1000) return `${round(n / 1000)} L`;
    return `${n} ${unit}`;
  };
  return s.count > 1 ? `${s.count} x ${fmt(s.each, s.unit)}` : fmt(s.each, s.unit);
}
