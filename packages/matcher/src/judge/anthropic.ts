import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { buildUserPrompt, SYSTEM_PROMPT } from "./prompt.ts";
import { JudgeOutput, type Judge, type JudgeInput } from "./types.ts";

/**
 * Claude API judge. Needs ANTHROPIC_API_KEY. Haiku is plenty for this decision
 * over ~12 short lines; a new item costs a small fraction of a cent.
 */
export class AnthropicJudge implements Judge {
  name: string;
  private client = new Anthropic();

  constructor(private model = "claude-haiku-5-5") {
    this.name = `anthropic:${model}`;
  }

  async judge(input: JudgeInput): Promise<JudgeOutput> {
    const res = await this.client.messages.parse({
      model: this.model,
      max_tokens: 4000,
      system: SYSTEM_PROMPT,
      messages: [{ role: "user", content: buildUserPrompt(input) }],
      output_config: { format: zodOutputFormat(JudgeOutput) },
    });
    if (res.stop_reason === "refusal" || !res.parsed_output) {
      throw new Error(`Judge returned no usable answer (stop_reason: ${res.stop_reason})`);
    }
    return res.parsed_output;
  }
}
