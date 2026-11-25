import { z } from "zod";
import type { ListItem, StoreInfo } from "@app/shared";
import type { Candidate } from "../candidates.ts";

export const JudgeOutput = z.object({
  verdict: z.enum(["exact", "choose", "alternatives", "not_found"]),
  /** exact: one ref; choose: every candidate that fits the request */
  match_refs: z.array(z.string()),
  /** close but not the same product; shown as suggestions only */
  alternative_refs: z.array(z.string()),
  reason: z.string(),
});
export type JudgeOutput = z.infer<typeof JudgeOutput>;

export interface JudgeInput {
  item: ListItem;
  store: StoreInfo;
  candidates: Candidate[];
}

export interface Judge {
  name: string;
  judge(input: JudgeInput): Promise<JudgeOutput>;
}
