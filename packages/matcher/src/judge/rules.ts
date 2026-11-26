import type { Judge, JudgeInput, JudgeOutput } from "./types.ts";

/**
 * No-LLM fallback. It can't tell "Puffs" from "Crunchy" the way a reader can,
 * so it never claims an exact match: strong candidates come back as "choose"
 * and the shopper confirms every item.
 */
export class RulesJudge implements Judge {
  name = "rules";

  async judge({ candidates }: JudgeInput): Promise<JudgeOutput> {
    const strong = candidates.filter((c) => c.overlap >= 0.6 && c.brandMatch !== false && c.sizeMatch !== false);
    const near = candidates.filter((c) => !strong.includes(c) && c.overlap >= 0.4).slice(0, 5);
    if (strong.length) {
      return {
        verdict: "choose",
        match_refs: strong.slice(0, 6).map((c) => c.ref),
        alternative_refs: near.map((c) => c.ref),
        reason: "Matched on words, brand and size only. Please confirm which one you want.",
      };
    }
    if (near.length) {
      return {
        verdict: "alternatives",
        match_refs: [],
        alternative_refs: near.map((c) => c.ref),
        reason: "Nothing matched every word of the item; these are the closest.",
      };
    }
    return { verdict: "not_found", match_refs: [], alternative_refs: [], reason: "No similar products." };
  }
}
