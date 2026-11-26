import { AnthropicJudge } from "./anthropic.ts";
import { ClaudeCliJudge } from "./claude-cli.ts";
import { RulesJudge } from "./rules.ts";
import type { Judge } from "./types.ts";

export * from "./types.ts";
export * from "./prompt.ts";
export { AnthropicJudge, ClaudeCliJudge, RulesJudge };

/** JUDGE=claude-cli | anthropic | none (default claude-cli) */
export function createJudge(env: Record<string, string | undefined> = process.env): Judge {
  const model = env.JUDGE_MODEL ?? "claude-haiku-5-5";
  switch (env.JUDGE ?? "claude-cli") {
    case "anthropic":
      return new AnthropicJudge(model);
    case "claude-cli":
      return new ClaudeCliJudge(model);
    case "none":
    case "rules":
      return new RulesJudge();
    default:
      throw new Error(`Unknown JUDGE "${env.JUDGE}". Use claude-cli, anthropic or none.`);
  }
}
