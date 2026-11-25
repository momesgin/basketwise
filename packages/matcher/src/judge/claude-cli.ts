import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { z } from "zod";
import { buildUserPrompt, SYSTEM_PROMPT } from "./prompt.ts";
import { JudgeOutput, type Judge, type JudgeInput } from "./types.ts";

/**
 * Runs the judge through the `claude` command-line tool (Claude Code) on this
 * machine, so it uses whatever account Claude Code is signed in with: no API
 * key and no extra bill on a Claude subscription. Each call takes a few
 * seconds to start, which is fine for testing.
 */
export class ClaudeCliJudge implements Judge {
  name: string;

  constructor(
    private model = "claude-haiku-5-5",
    private bin = process.env.CLAUDE_BIN ?? "claude",
  ) {
    this.name = `claude-cli:${model}`;
  }

  judge(input: JudgeInput): Promise<JudgeOutput> {
    // The CLI's validator doesn't load the draft-2020-12 meta-schema, so drop the $schema key.
    const { $schema: _meta, ...schemaBody } = z.toJSONSchema(JudgeOutput);
    const schema = JSON.stringify(schemaBody);
    const args = [
      "-p",
      "--output-format",
      "json",
      "--model",
      this.model,
      "--json-schema",
      schema,
      "--system-prompt",
      SYSTEM_PROMPT,
      "--tools",
      "",
      "--strict-mcp-config",
      "--no-session-persistence",
    ];
    return new Promise((resolve, reject) => {
      // Run from a temp dir so the CLI doesn't pick up this repo's CLAUDE.md or settings.
      const child = spawn(this.bin, args, { cwd: tmpdir(), stdio: ["pipe", "pipe", "pipe"] });
      let out = "";
      let err = "";
      child.stdout.on("data", (d) => (out += d));
      child.stderr.on("data", (d) => (err += d));
      child.on("error", (e) =>
        reject(new Error(`Could not run "${this.bin}". Is Claude Code installed and signed in? ${e.message}`)),
      );
      child.on("close", (code) => {
        try {
          const body = JSON.parse(out) as { is_error?: boolean; result?: string; structured_output?: unknown };
          if (code !== 0 || body.is_error) throw new Error(body.result || err || `exit ${code}`);
          const raw = body.structured_output ?? JSON.parse(body.result ?? "null");
          resolve(JudgeOutput.parse(raw));
        } catch (e) {
          reject(new Error(`claude CLI judge failed: ${(e as Error).message}\n${err.slice(0, 500)}`));
        }
      });
      child.stdin.end(buildUserPrompt(input));
    });
  }
}
